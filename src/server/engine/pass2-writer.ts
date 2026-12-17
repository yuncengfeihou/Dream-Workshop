import { computeMemoryPartition, filterL2VolumesBeforeWindow } from '../../shared/memory-partition.js';
import { resolveEffectiveCadencePrompt, shouldInjectCadencePrompt } from '../../shared/cadence-prompts.js';
import { resolveEffectiveNarrativeCadence } from './context/story-director.js';
import {
  applyTextRules,
  createStreamingControlTagFilter,
  mergeTextRules,
  sanitizeProseForPrompt,
} from '../../shared/text-rules.js';
import { resolveTargetCharBounds } from '../../shared/world-capabilities.js';
import { renderProtagonistPersonaSection } from '../../shared/protagonist-placeholders.js';
import type {
  ActionIntent,
  DirectorBeatSheet,
  LiveWorldState,
  PresetDocument,
  SavePersonaSnapshot,
  TextLlmProtocol,
  TurnInspectLayerSummary,
  TurnInspectPromptSegment,
  TurnRecord,
  WorldPackEntity,
  WorldPackMeta,
} from '../../shared/types.js';
import { getEngineConfig, getGlobalTextRules } from '../config.js';
import type { MemoryL2Volume } from '../db/save-store.js';
import { evaluateEntityAccess } from './context/entity-gate.js';
import { renderConstantLore, renderFullEntityCard } from './context/entity-renderer.js';
import { buildWorldExtensionContextText } from './context/user-state-validation.js';
import { EntityCanonicalizer, WorldEntityCanonicalizer } from './entity-canonicalizer.js';
import {
  streamTextLlm,
  type ChatMessageParam,
  type SystemTextBlock,
  type TextLlmUsage,
} from '../llm/text-llm.js';
import {
  escapeXmlAttr,
  estimateTokens,
  formatRecalledMemoriesWithBudgetDetailed,
  formatWindowBridgeSummary,
  wrapXmlSection,
  type FullProseTurnPayload,
  type GapBridgeTurnItem,
} from '../llm/retrieval.js';
import type { PresetEngine } from '../preset/preset-engine.js';
import type { CompiledTurnContext } from './pass0-compiler.js';
import { buildStoryArcCompassText, renderDirectorBeatsSection } from './context/story-director.js';

/**
 * 批处理滑窗计算器（底层严格委托单一真源 computeMemoryPartition）
 */
export function computeChunkedWindow(
  lineageTurns: TurnRecord[],
  options?: { minWindowTurns?: number; batchSize?: number },
): {
  windowTurns: TurnRecord[];
  windowTurnIds: Set<string>;
  startIndex: number;
} {
  const cfg = getEngineConfig().retrieval;
  const part = computeMemoryPartition(lineageTurns, {
    minWindowTurns: options?.minWindowTurns ?? cfg.windowMinTurns,
    batchSize: options?.batchSize ?? cfg.windowBatchSize,
  });
  return {
    windowTurns: part.windowTurns,
    windowTurnIds: part.windowTurnIds,
    startIndex: part.archivedTurns.length,
  };
}

/**
 * Pass 2：主笔纯写作 Agent（100% 纯文学流式输出，6 层无重复 Context Harness）
 * - P2.1：改为在 L2 热区顶注入「单一真源分域实时活体目录」；
 * - P2.2：彻底抽离写死的篇幅区间、短句中位数、去冒号比例，全部由预设 `spec` 或 WorldPack `styleFingerprint` 声明驱动；
 * - P2.3：动态插值 `{{protagonist}}` / `{{companion}}`，全部静态导演/心理公理归位 L0 极冷前缀；
 * - P2.4：L1 历史回灌应用 `for_prompt` 规则，落盘正文应用 `on_store` 净化规则。
 */
export interface AssemblePass2PromptParams {
  meta: WorldPackMeta;
  constantEntities: WorldPackEntity[];
  demotedAlwaysEntities?: WorldPackEntity[];
  allEntities?: WorldPackEntity[];
  protagonistPersona?: SavePersonaSnapshot;
  preset: PresetDocument;
  presetEngine: PresetEngine;
  state: LiveWorldState;
  l2Volumes: MemoryL2Volume[];
  windowTurns: TurnRecord[];
  gapBridgeTurns?: GapBridgeTurnItem[];
  compiled: CompiledTurnContext;
  directorSheet: DirectorBeatSheet;
  actionIntent: ActionIntent;
  worldExtensionContextText?: string;
  recalledMemoryBudgetChars?: number;
}

export interface AssembledPass2Prompt {
  systemBlocks: SystemTextBlock[];
  messages: ChatMessageParam[];
  layerSummary: TurnInspectLayerSummary;
  promptSegments: TurnInspectPromptSegment[];
  mergedRules: ReturnType<typeof mergeTextRules>;
  injectedMemories: ReturnType<typeof formatRecalledMemoriesWithBudgetDetailed>['injectedItems'];
}

export function buildPass2WriterRulesText(meta: Pick<WorldPackMeta, 'headerFormatHint'>): string {
  const writerRuleLines: string[] = [
    '1. 严格遵循下方世界观设定、写作预设与导演节拍完成本轮创作。',
    '2. 只输出纯净正文（除非下方临笔区显式要求特定思考协议标签），严禁输出 `<UpdateVariable>`、`<JSONPatch>`、`<mirror_options>`、`<mirror_status>`、`<content>` 或任何状态栏数据块（全部状态结算、记忆归档与行动选项均由后台独立引擎自动完成）。',
  ];
  if (meta.headerFormatHint) {
    writerRuleLines.push(
      `${writerRuleLines.length + 1}. 开篇定场条：第一行固定落极简定场条 \`${meta.headerFormatHint}\`（随最新实况落笔），随后直接切入正文。`,
    );
  }
  return writerRuleLines.join('\n');
}

/**
 * 纯函数式组装 Pass 2 主笔 6 层完整 Prompt 与分片遥测（供实时生成、透视镜与千轮 Token 曲线压测单一真源共用）
 */
export function assemblePass2WriterPrompt(params: AssemblePass2PromptParams): AssembledPass2Prompt {
  const {
    meta,
    constantEntities,
    demotedAlwaysEntities = [],
    preset,
    presetEngine,
    state,
    l2Volumes,
    windowTurns,
    gapBridgeTurns,
    compiled,
    directorSheet,
    actionIntent,
  } = params;
  const effectiveVolumes = filterL2VolumesBeforeWindow(l2Volumes, windowTurns);
  const charBounds = resolveTargetCharBounds({
    presetSpec: preset.spec,
    writerPresetMinChars: preset.spec?.targetMinChars ?? 1600,
    writerPresetMaxChars: preset.spec?.targetMaxChars,
  });
  const protagonistName = state.protagonist.name.trim() || meta.protagonistName;
  const protagonistPersona: SavePersonaSnapshot =
    params.protagonistPersona ?? { source: 'worldpack_default', name: protagonistName, profile: '' };
  const presetVars = {
    protagonist: protagonistName,
    targetMinCharsOverride: charBounds.minChars,
    targetMaxCharsOverride: charBounds.maxChars,
  };
  const coldWriterPreset = presetEngine.compileForAgent(preset, 'writer', presetVars);
  const isTurbo = directorSheet.generatedBy === 'turbo_deterministic';
  const hotMinChars = directorSheet.targetMinChars || charBounds.minChars;
  const hotWriterPreset = presetEngine.compileForAgent(preset, 'writer', {
    ...presetVars,
    targetMinCharsOverride: hotMinChars,
  });
  const writerPreset = {
    ...coldWriterPreset,
    afterHistoryText: hotWriterPreset.afterHistoryText,
    postActionText: hotWriterPreset.postActionText,
    slotTexts: {
      ...coldWriterPreset.slotTexts,
      after_history: hotWriterPreset.slotTexts.after_history,
      post_action: hotWriterPreset.slotTexts.post_action,
    },
    targetMinChars: hotWriterPreset.targetMinChars,
    ...(hotWriterPreset.targetMaxChars !== undefined ? { targetMaxChars: hotWriterPreset.targetMaxChars } : {}),
    lengthVars: hotWriterPreset.lengthVars,
  };
  const mergedRules = mergeTextRules(getGlobalTextRules(), preset.textRules, meta.textRules);

  // ==================== Layer 0：不可变极冷前缀（纯静态世界公理 + always 常驻静底卡 + 原生预设 L0） ====================
  const effectiveAllEntities = params.allEntities ?? [...constantEntities, ...demotedAlwaysEntities];
  const constantLoreText = renderConstantLore(
    constantEntities.filter((e) =>
      evaluateEntityAccess(e, state, compiled.currentRegion, {
        purpose: 'constant',
        meta,
        allEntities: effectiveAllEntities,
      }).allowed,
    ),
    protagonistName,
  );

  const coldSections: string[] = [wrapXmlSection('writer_rules', buildPass2WriterRulesText(meta))];

  if (writerPreset.systemTopText) {
    coldSections.push(wrapXmlSection('system_top_preset', writerPreset.systemTopText));
  }

  coldSections.push(
    wrapXmlSection('protagonist_persona', renderProtagonistPersonaSection(protagonistPersona)),
  );

  if (constantLoreText) coldSections.push(wrapXmlSection('constant_lore', constantLoreText));

  const effectiveCadence = resolveEffectiveNarrativeCadence(meta, preset);
  let beforeHistoryText = writerPreset.beforeHistoryText;
  if (shouldInjectCadencePrompt(preset.spec, effectiveCadence)) {
    const cadencePrompt = resolveEffectiveCadencePrompt(effectiveCadence, preset.spec);
    const cadenceModule = `<module name="叙事形态">\n${cadencePrompt}\n</module>`;
    beforeHistoryText = beforeHistoryText
      ? `${beforeHistoryText}\n${cadenceModule}`
      : cadenceModule;
  }

  if (beforeHistoryText) {
    coldSections.push(wrapXmlSection('narrative_spec_and_style', beforeHistoryText));
  }
  const systemBlocks: SystemTextBlock[] = [{ text: coldSections.join('\n'), cache: true }];

  // ==================== Layer 1：Append-Only 不可变 L2 阶段卷宗 ====================
  if (effectiveVolumes.length > 0) {
    const volText = wrapXmlSection(
      'story_volumes',
      effectiveVolumes
        .map(
          (v) =>
            `<volume index="${v.volumeIndex}" turns="${v.fromTurnIndex}-${v.toTurnIndex}" title="${escapeXmlAttr(v.title)}">${v.summaryText}</volume>`,
        )
        .join('\n'),
    );
    systemBlocks.push({ text: volText, cache: true });
  }

  // ==================== Layer 2：L1 温区近期高清窗（for_prompt 规则过滤纯装饰块，不改存储原稿） ====================
  const messages: ChatMessageParam[] = [];
  const l1WindowEntries: Array<{
    turnIndex: number;
    userLabel: string;
    userContent: string;
    assistantLabel: string;
    assistantContent: string;
    assistantCacheControl: boolean;
  }> = [];
  for (let i = 0; i < windowTurns.length; i += 1) {
    const t = windowTurns[i];
    const sanitizedProse = applyTextRules(t.proseText, mergedRules, 'for_prompt');
    const promptProse = !sanitizedProse.trim() ? '（本回正文为空）' : sanitizedProse;
    if (t.turnIndex === 0) {
      const startAnchor = '<session_start />';
      messages.push({ role: 'user', content: startAnchor });
      messages.push({ role: 'assistant', content: promptProse });
      l1WindowEntries.push({
        turnIndex: 0,
        userLabel: 'L1 滑窗 · 第 0 回 · 会话起始锚点',
        userContent: startAnchor,
        assistantLabel: 'L1 滑窗 · 第 0 回 · 开场正文',
        assistantContent: promptProse,
        assistantCacheControl: false,
      });
    } else {
      const wrappedUserInput = wrapXmlSection('player_action', t.userInput, { turn: t.turnIndex });
      messages.push({ role: 'user', content: wrappedUserInput });
      const isCacheAnchor = i === windowTurns.length - 1;
      if (isCacheAnchor) {
        messages.push({
          role: 'assistant',
          content: [{ type: 'text', text: promptProse, cache_control: { type: 'ephemeral' } }],
        });
      } else {
        messages.push({ role: 'assistant', content: promptProse });
      }
      l1WindowEntries.push({
        turnIndex: t.turnIndex,
        userLabel: `L1 滑窗 · 第 ${t.turnIndex} 回 · 玩家输入`,
        userContent: wrappedUserInput,
        assistantLabel: `L1 滑窗 · 第 ${t.turnIndex} 回 · 正文`,
        assistantContent: promptProse,
        assistantCacheControl: isCacheAnchor,
      });
    }
  }

  // ==================== Layer 3–5：L2 极热尾部（分域活体目录 + 二级展开实体/CSE + 信息差 + Open Loops + 核心无损原稿/富卡） ====================
  const sanitizedFullProseMap = new Map<string, FullProseTurnPayload>();
  if (compiled.fullProseByTurnId && compiled.fullProseByTurnId.size > 0) {
    for (const [tid, payload] of compiled.fullProseByTurnId.entries()) {
      sanitizedFullProseMap.set(tid, {
        userInput: payload.userInput,
        proseText: applyTextRules(payload.proseText, mergedRules, 'for_prompt'),
      });
    }
  }
  const sanitizedSnippetsMap = new Map<string, string[]>();
  if (compiled.proseSnippetsByTurnId && compiled.proseSnippetsByTurnId.size > 0) {
    for (const [tid, list] of compiled.proseSnippetsByTurnId.entries()) {
      sanitizedSnippetsMap.set(
        tid,
        list.map((s) => sanitizeProseForPrompt(s, mergedRules)).filter((s) => s.trim()),
      );
    }
  }
  const recalledFormatted = formatRecalledMemoriesWithBudgetDetailed(
    compiled.recalledMemories,
    params.recalledMemoryBudgetChars ?? 160_000,
    sanitizedSnippetsMap,
    sanitizedFullProseMap,
    { currentElapsedDays: state.world.elapsedDays, daysPerYear: meta.calendarConfig.daysPerYear },
  );
  const recalledMemoryBlock = recalledFormatted.text
    ? wrapXmlSection('recalled_history', recalledFormatted.text)
    : '';

  const scheduleLines: string[] = [
    ...compiled.dueOpenLoops.map(
      (l) => `- [到期未决·第${l.triggerAfterDay}日] ${l.title}：${l.detail}`,
    ),
  ];
  const dueEventsBlock =
    scheduleLines.length > 0 ? wrapXmlSection('due_events', scheduleLines.join('\n')) : '';

  const oocNoteBlock = actionIntent.directorNote?.trim()
    ? wrapXmlSection(
        'ooc_director_note',
        `（自然化入镜头节奏与细节，切勿以角色台词直白说出）\n${actionIntent.directorNote.trim()}`,
      )
    : '';
  const pinnedNoteBlock = actionIntent.pinnedDirectorNote?.trim()
    ? wrapXmlSection('pinned_director_note', `（常驻导演基调，与本轮纸条分栏，绝不让角色说出）\n${actionIntent.pinnedDirectorNote.trim()}`)
    : '';

  const showSkillDecisionLine = meta.explicitSkills.length > 0 || directorSheet.skillDecision.allowed;
  const forbidLines = meta.explicitSkills.map((s) => s.forbidInstruction).filter(Boolean);
  const skillInstructionLine = directorSheet.skillDecision.allowed
    ? directorSheet.skillDecision.writerInstruction || `已获准发动技能【${directorSheet.skillDecision.skillLabel}】`
    : forbidLines.join('；') || '本轮无付费技能授权，严禁擅自扣减受保护资源';

  const hotPerturbationParts: string[] = [];
  if (writerPreset.afterHistoryText) hotPerturbationParts.push(writerPreset.afterHistoryText);
  const hotPerturbationsBlock =
    hotPerturbationParts.length > 0
      ? wrapXmlSection('hot_perturbations', hotPerturbationParts.join('\n\n'))
      : '';

  const antiComplianceLine = directorSheet.antiComplianceNotes.join('；');
  const directorBlock = wrapXmlSection(
    'director_beats',
    renderDirectorBeatsSection(
      {
        ...directorSheet,
        antiComplianceNotes: antiComplianceLine ? [antiComplianceLine] : [],
        safetyNails: Array.from(new Set([...directorSheet.safetyNails, ...compiled.overusedMotifs])),
      },
      directorSheet.directorPacket,
      isTurbo ? 'turbo' : 'deep',
      showSkillDecisionLine ? skillInstructionLine : undefined,
    ),
    { mode: isTurbo ? 'turbo' : 'deep' },
  );

  const skillClickHint =
    directorSheet.skillDecision.allowed && actionIntent.explicitSkill
      ? `\n（玩家显式点击发动技能：【${directorSheet.skillDecision.skillLabel} -${directorSheet.skillDecision.cost}】${
          directorSheet.skillDecision.targetName ? `，锁定目标：${directorSheet.skillDecision.targetName}` : ''
        }）`
      : '';

  // 临笔区（L2 极热尾部）：预设 post_action 临笔锚定模块（含可编辑篇幅宏与写前自查）
  const postActionParts: string[] = [];
  if (meta.headerFormatHint) postActionParts.push(`首行落定场条 \`${meta.headerFormatHint}\`。`);
  if (writerPreset.postActionText) postActionParts.push(writerPreset.postActionText);
  const checklistContent = postActionParts.join('\n\n');

  const bridgeSummary = formatWindowBridgeSummary(gapBridgeTurns || [], mergedRules);
  const windowBridgeBlock = bridgeSummary
    ? wrapXmlSection('window_bridge_summary', bridgeSummary)
    : '';
  const demotedAlwaysText = demotedAlwaysEntities
    .filter(
      (e) =>
        evaluateEntityAccess(e, state, compiled.currentRegion, {
          purpose: 'constant',
          meta,
          allEntities: effectiveAllEntities,
        }).allowed,
    )
    .map((e) =>
      renderFullEntityCard(
        e,
        state,
        compiled.presentCharacterHints,
        compiled.mentionedContextNames || [],
        false,
        meta,
        protagonistName,
      ),
    )
    .join('\n\n');

  const hotContextSections: string[] = [
    wrapXmlSection('live_directory', compiled.liveRosterText),
    wrapXmlSection('epistemic_firewall', compiled.epistemicMatrixText),
  ];
  if (demotedAlwaysText) {
    hotContextSections.push(wrapXmlSection('dynamic_constant_entities', demotedAlwaysText));
  }
  if (compiled.customModulesText) {
    hotContextSections.push(wrapXmlSection('custom_modules', compiled.customModulesText));
  }
  if (compiled.storyDirectivesText) {
    hotContextSections.push(wrapXmlSection('story_directives', compiled.storyDirectivesText));
  }
  if (compiled.openLoopsText) {
    hotContextSections.push(wrapXmlSection('open_loops', compiled.openLoopsText));
  }
  const storyArcText = buildStoryArcCompassText(state.director?.arcCompass);
  if (storyArcText) hotContextSections.push(wrapXmlSection('story_arc_compass', storyArcText));
  if (compiled.timeLapseCatchupText) {
    hotContextSections.push(wrapXmlSection('time_lapse_catchup', compiled.timeLapseCatchupText));
  }
  if (compiled.relationsText) {
    hotContextSections.push(wrapXmlSection('active_relations', compiled.relationsText));
  }
  hotContextSections.push(wrapXmlSection('entity_profiles', compiled.liveEntitiesText));
  if (windowBridgeBlock) hotContextSections.push(windowBridgeBlock);
  if (recalledMemoryBlock) hotContextSections.push(recalledMemoryBlock);
  if (dueEventsBlock) hotContextSections.push(dueEventsBlock);
  const effectiveWorldExtText =
    params.worldExtensionContextText !== undefined
      ? params.worldExtensionContextText.trim()
      : (actionIntent.extensionContexts?.length || actionIntent.stagedStateEvents?.length)
        ? buildWorldExtensionContextText({
            actionIntent,
            stateBeforeStage4: state,
            stagedEvents: actionIntent.stagedStateEvents || [],
            wpMeta: meta,
            allEntities: [...constantEntities, ...(demotedAlwaysEntities || [])],
            charCanonicalizer: new EntityCanonicalizer({
              entities: [...constantEntities, ...(demotedAlwaysEntities || [])],
              state,
            }),
            weCanonicalizer: new WorldEntityCanonicalizer({
              entities: [...constantEntities, ...(demotedAlwaysEntities || [])],
              state,
            }),
          }).trim()
        : '';

  if (oocNoteBlock) hotContextSections.push(oocNoteBlock);
  if (pinnedNoteBlock) hotContextSections.push(pinnedNoteBlock);
  if (effectiveWorldExtText) {
    hotContextSections.push(wrapXmlSection('world_extension_context', effectiveWorldExtText));
  }
  if (hotPerturbationsBlock) hotContextSections.push(hotPerturbationsBlock);
  hotContextSections.push(directorBlock);

  const hotTurnMessage = `${wrapXmlSection('turn_context', hotContextSections.join('\n'))}

${wrapXmlSection('player_action', `${actionIntent.text}${skillClickHint}`, { actor: state.protagonist.name.trim() || meta.protagonistName })}

${wrapXmlSection('pre_write_checklist', checklistContent)}`;

  messages.push({ role: 'user', content: hotTurnMessage });

  // ==================== 装配回合透视镜 Prompt 分段诊断快照 ====================
  const promptSegments: TurnInspectPromptSegment[] = [];
  const l0ColdText = systemBlocks[0]?.text || '';
  promptSegments.push({
    layer: 'L0_cold',
    label: 'L0 极冷前缀（XML 基座：世界公理 + 主角档案 + always 底卡 + 原生预设 L0）',
    chars: l0ColdText.length,
    estimatedTokens: estimateTokens(l0ColdText),
    cacheControl: Boolean(systemBlocks[0]?.cache),
    role: 'system',
    content: l0ColdText,
  });

  let l0VolumesChars = 0;
  let l0VolumesEstTokens = 0;
  if (systemBlocks[1]?.text) {
    const volStr = systemBlocks[1].text;
    l0VolumesChars = volStr.length;
    l0VolumesEstTokens = estimateTokens(volStr);
    promptSegments.push({
      layer: 'L0_l2_volumes',
      label: `L0 追加 · <story_volumes>（${effectiveVolumes.length} 卷）`,
      chars: l0VolumesChars,
      estimatedTokens: l0VolumesEstTokens,
      cacheControl: Boolean(systemBlocks[1].cache),
      role: 'system',
      content: volStr,
    });
  }

  let l1WindowChars = 0;
  let l1WindowEstTokens = 0;
  for (const entry of l1WindowEntries) {
    const uChars = entry.userContent.length;
    const uEst = estimateTokens(entry.userContent);
    const aChars = entry.assistantContent.length;
    const aEst = estimateTokens(entry.assistantContent);
    l1WindowChars += uChars + aChars;
    l1WindowEstTokens += uEst + aEst;
    promptSegments.push({
      layer: 'L1_window',
      label: entry.userLabel,
      chars: uChars,
      estimatedTokens: uEst,
      cacheControl: false,
      role: 'user',
      turnIndex: entry.turnIndex,
      content: entry.userContent,
    });
    promptSegments.push({
      layer: 'L1_window',
      label: entry.assistantLabel,
      chars: aChars,
      estimatedTokens: aEst,
      cacheControl: entry.assistantCacheControl,
      role: 'assistant',
      turnIndex: entry.turnIndex,
      content: entry.assistantContent,
    });
  }

  const l2HotChars = hotTurnMessage.length;
  const l2HotEstTokens = estimateTokens(hotTurnMessage);
  promptSegments.push({
    layer: 'L2_hot',
    label: `L2 极热尾部（分域活体目录 + 二级展开实体 + 信息差 + Open Loops + 记忆 + 节拍）`,
    chars: l2HotChars,
    estimatedTokens: l2HotEstTokens,
    cacheControl: false,
    role: 'user',
    content: hotTurnMessage,
  });

  const l0ColdEstTokens = estimateTokens(l0ColdText);
  const layerSummary: TurnInspectLayerSummary = {
    l0ColdChars: l0ColdText.length,
    l0ColdEstTokens,
    l0VolumesChars,
    l0VolumesEstTokens,
    l1WindowTurns: windowTurns.length,
    l1WindowChars,
    l1WindowEstTokens,
    l2HotChars,
    l2HotEstTokens,
    totalChars: l0ColdText.length + l0VolumesChars + l1WindowChars + l2HotChars,
    totalEstTokens: l0ColdEstTokens + l0VolumesEstTokens + l1WindowEstTokens + l2HotEstTokens,
  };

  return {
    systemBlocks,
    messages,
    layerSummary,
    promptSegments,
    mergedRules,
    injectedMemories: recalledFormatted.injectedItems,
  };
}

export async function runPass2WriterStream(
  params: AssemblePass2PromptParams & {
    onThinkingStart?: () => void;
    onThinkingDelta?: (delta: string) => void;
    onTextDelta: (delta: string) => void;
    onPromptReady?: (diagnostics: {
      layerSummary: TurnInspectLayerSummary;
      promptSegmentsCount: number;
      promptSegments: TurnInspectPromptSegment[];
      injectedMemories: AssembledPass2Prompt['injectedMemories'];
      writerModel: string;
      writerProtocol: TextLlmProtocol;
    }) => void;
    onUsage?: (usage: TextLlmUsage, phase: 'start' | 'final') => void;
    signal?: AbortSignal;
  },
): Promise<{
  proseText: string;
  thinkingText: string;
  thinkingMs: number;
  usage: TextLlmUsage;
  latencyMs: number;
  firstTextMs: number;
  writerModel: string;
  writerProtocol: TextLlmProtocol;
  stopReason?: string;
  truncatedByMaxTokens?: boolean;
  promptDiagnostics: {
    layerSummary: TurnInspectLayerSummary;
    promptSegments: TurnInspectPromptSegment[];
    injectedMemories: AssembledPass2Prompt['injectedMemories'];
  };
}> {
  const cfg = getEngineConfig();
  const writerModel = cfg.writer.model;
  const writerProtocol = cfg.writer.protocol;
  const { systemBlocks, messages, layerSummary, promptSegments, mergedRules, injectedMemories } =
    assemblePass2WriterPrompt(params);

  params.onPromptReady?.({
    layerSummary,
    promptSegmentsCount: promptSegments.length,
    promptSegments,
    injectedMemories,
    writerModel,
    writerProtocol,
  });

  const streamStartedAt = Date.now();
  let thinkingStarted = false;
  let thinkingStartedAt = 0;
  let thinkingEndedAt = 0;
  let nativeThinkingLength = 0;
  let tagThinkingBuffer = '';
  let firstProseMs = 0;

  const emitThinkingStartOnce = () => {
    if (!thinkingStarted) {
      thinkingStarted = true;
      thinkingStartedAt = Date.now();
      params.onThinkingStart?.();
    }
  };

  const emitThinkingChunk = (delta: string, source: 'native' | 'tag') => {
    if (!delta) return;
    emitThinkingStartOnce();
    if (source === 'native') {
      nativeThinkingLength += delta.length;
      params.onThinkingDelta?.(delta);
    } else {
      const prefix = tagThinkingBuffer.length === 0 && nativeThinkingLength > 0 ? '\n\n---\n\n' : '';
      const out = prefix + delta;
      tagThinkingBuffer += out;
      params.onThinkingDelta?.(out);
    }
  };

  const emitProseDelta = (clean: string) => {
    if (!clean) return;
    if (!firstProseMs && clean.trim()) {
      firstProseMs = Date.now() - streamStartedAt;
      if (thinkingStartedAt > 0 && !thinkingEndedAt) {
        thinkingEndedAt = Date.now();
      }
    }
    params.onTextDelta(clean);
  };

  const streamFilter = createStreamingControlTagFilter({
    onThinkingDelta: (delta) => emitThinkingChunk(delta, 'tag'),
  });
  // 默认统一 max_tokens=128000 不截断输出与内置思考；默认超时 300s 适配 200K+ 丰满上下文
  const result = await streamTextLlm({
    endpoint: cfg.writer,
    system: systemBlocks,
    messages,
    timeoutMs: cfg.writer.timeoutMs || 300_000,
    effort: cfg.writer.effort,
    signal: params.signal,
    onThinkingStart: () => emitThinkingStartOnce(),
    onThinkingDelta: (delta) => emitThinkingChunk(delta, 'native'),
    onTextDelta: (delta) => {
      const clean = streamFilter.push(delta);
      if (clean) emitProseDelta(clean);
    },
    onUsage: params.onUsage,
  });
  const flushedDelta = streamFilter.flush();
  if (flushedDelta) emitProseDelta(flushedDelta);

  // P2.4 落盘前执行 on_store 三级规则净化（清除偶发 <think>/<Thoughtchain>/<content>/控制标签）
  const cleaned = applyTextRules(result.text, mergedRules, 'on_store');
  if (!cleaned.trim()) {
    const leakedControlTags = result.text.trim().length > 0;
    throw new Error(
      leakedControlTags
        ? '主笔输出经净化规则清洗后为空（模型疑似仅输出了思考链或控制标签），已拦截落库，请重骰本回合'
        : '主笔返回空正文，已拦截落库，请重骰本回合',
    );
  }

  const combinedThinking =
    result.thinking && tagThinkingBuffer
      ? `${result.thinking}${tagThinkingBuffer}`
      : result.thinking || tagThinkingBuffer.trim();
  const effectiveThinkingMs =
    thinkingStartedAt > 0
      ? Math.max(result.thinkingMs, Math.max(0, (thinkingEndedAt || Date.now()) - thinkingStartedAt))
      : result.thinkingMs;

  return {
    proseText: cleaned,
    thinkingText: combinedThinking,
    thinkingMs: effectiveThinkingMs,
    usage: result.usage,
    latencyMs: result.latencyMs,
    firstTextMs: firstProseMs || result.firstTextMs,
    writerModel,
    writerProtocol,
    stopReason: result.stopReason ?? undefined,
    truncatedByMaxTokens: result.truncatedByMaxTokens,
    promptDiagnostics: {
      layerSummary,
      promptSegments,
      injectedMemories,
    },
  };
}
