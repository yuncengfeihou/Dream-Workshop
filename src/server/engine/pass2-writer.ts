import { computeMemoryPartition, filterL2VolumesBeforeWindow } from '../../shared/memory-partition.js';
import {
  applyTextRules,
  createStreamingControlTagFilter,
  mergeTextRules,
  sanitizeProseForPrompt,
} from '../../shared/text-rules.js';
import { resolveTargetCharBounds } from '../../shared/world-capabilities.js';
import type {
  ActionIntent,
  DirectorBeatSheet,
  LiveWorldState,
  PresetDocument,
  TurnInspectLayerSummary,
  TurnInspectPromptSegment,
  TurnRecord,
  WorldPackEntity,
  WorldPackMeta,
} from '../../shared/types.js';
import { getEngineConfig, getGlobalTextRules } from '../config.js';
import type { MemoryL2Volume } from '../db/save-store.js';
import { evaluateEntityAccess } from './context/entity-gate.js';
import { renderFullEntityCard } from './context/entity-renderer.js';
import { buildWorldExtensionContextText } from './context/user-state-validation.js';
import { EntityCanonicalizer, WorldEntityCanonicalizer } from './entity-canonicalizer.js';
import {
  streamAnthropicText,
  type AnthropicUsage,
  type ChatMessageParam,
  type SystemTextBlock,
} from '../llm/anthropic.js';
import {
  escapeXmlAttr,
  estimateTokens,
  formatRecalledMemoriesWithBudget,
  formatWindowBridgeSummary,
  wrapXmlSection,
  type FullProseTurnPayload,
  type GapBridgeTurnItem,
} from '../llm/retrieval.js';
import type { PresetEngine } from '../preset/preset-engine.js';
import type { CompiledTurnContext } from './pass0-compiler.js';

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
}

export interface AssembledPass2Prompt {
  systemBlocks: SystemTextBlock[];
  messages: ChatMessageParam[];
  layerSummary: TurnInspectLayerSummary;
  promptSegments: TurnInspectPromptSegment[];
  mergedRules: ReturnType<typeof mergeTextRules>;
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
    meta,
    presetSpec: preset.spec,
    writerPresetMinChars: preset.spec?.targetMinChars ?? 1600,
    writerPresetMaxChars: preset.spec?.targetMaxChars,
  });
  const presetVars = {
    protagonist: meta.protagonistName,
    companion: meta.companionName,
    targetMinCharsOverride: charBounds.minChars,
    targetMaxCharsOverride: charBounds.maxChars,
  };
  const writerPreset = presetEngine.compileForAgent(preset, 'writer', presetVars);
  const isTurbo = directorSheet.generatedBy === 'turbo_deterministic';
  // 无论 turbo 还是 deep，恒定编译 directorPreset 使 L0 coldText 永驻 systemBlocks[0]（杜绝切导演击穿 100K+ 前缀缓存）
  const directorPreset = presetEngine.compileForAgent(preset, 'director', presetVars);
  const mergedRules = mergeTextRules(getGlobalTextRules(), preset.textRules, meta.textRules);

  // ==================== Layer 0：不可变极冷前缀（纯静态世界公理 + always 常驻静底卡 + 原生预设 L0） ====================
  const constantLoreText = constantEntities
    .filter(
      (e) =>
        evaluateEntityAccess(e, state, compiled.currentRegion, {
          purpose: 'constant',
          meta,
          allEntities: constantEntities,
        }).allowed,
    )
    .map((e) => `### ${e.comment}\n${e.content}`)
    .join('\n\n');

  // L0 篇幅规则只读静态基准，绝不随单回合 directorSheet.targetMinChars 抖动；动态字数标尺仅放 L2 热尾校标
  const baseMinChars = charBounds.minChars;
  const maxChars = charBounds.maxChars;
  const formatLengthRule = (minC: number) =>
    maxChars
      ? `本轮正文控制在约 **${minC}–${maxChars} 汉字**，以实景细节与人物互动自然成篇，绝不注水。`
      : `本轮正文不少于 **${minC} 汉字**（上不封顶），通过扎实推进连续小幕与实景细节自然写厚，绝不靠空洞写景或长篇汇报独白凑字。`;
  const coldLengthInstruction = formatLengthRule(baseMinChars);
  const hotLengthInstruction = formatLengthRule(directorSheet.targetMinChars || baseMinChars);

  const dialogueMedian = writerPreset.spec?.dialogueMedianChars ?? meta.styleFingerprint.dialogueMedianChars;
  const noColonRatio = writerPreset.spec?.noColonRatioTarget ?? meta.styleFingerprint.noColonRatioTarget;
  const dialogueSpecParts: string[] = [];
  if (dialogueMedian) dialogueSpecParts.push(`人物台词简练有张力（单句中位约 ${dialogueMedian} 字）`);
  if (noColonRatio) {
    dialogueSpecParts.push(
      `${Math.round(noColonRatio * 100)}% 以上台词优先直接引号起句或极短动作加逗号衔接，避免连续冒号播音腔`,
    );
  }
  const dialogueSpecLine = dialogueSpecParts.length > 0 ? `\n3. **对白节奏**：${dialogueSpecParts.join('；')}。` : '';

  const headerRuleLine = meta.headerFormatHint
    ? `\n${dialogueSpecLine ? '4' : '3'}. **开篇定场条**：第一行固定落极简定场条 \`${meta.headerFormatHint}\`（随最新实况落笔），随后直接切入故事。`
    : '';

  const coldSections: string[] = [
    wrapXmlSection(
      'writer_rules',
      `你是「造梦工坊」的【长篇交互小说主笔（Pass 2 Writer）】。
你的唯一职责是：**写出令人沉浸、人物鲜活、细节扎实、逻辑自洽的高质量纯文学小说正文**。

纯净输出铁律：
1. **只输出纯小说正文**！绝对不要输出任何 \`<Thoughtchain>\`、\`<UpdateVariable>\`、\`<JSONPatch>\`、\`<mirror_options>\`、\`<content>\` XML 控制标签或底部纯文本属性面板（一切状态落库、记忆抽取、选项与护栏已由后台独立引擎自动接管）。
2. **篇幅要求**：${coldLengthInstruction}${dialogueSpecLine}${headerRuleLine}`,
    ),
  ];

  if (meta.systemRules) {
    coldSections.push(wrapXmlSection('system_rules', meta.systemRules));
  }
  if (meta.storyFramework) {
    coldSections.push(wrapXmlSection('story_framework', meta.storyFramework));
  }
  if (meta.protagonistProfile) {
    coldSections.push(
      wrapXmlSection('protagonist_blueprint', meta.protagonistProfile, { name: meta.protagonistName }),
    );
  }
  if (meta.companionProfile) {
    coldSections.push(
      wrapXmlSection('companion_blueprint', meta.companionProfile, {
        name: meta.companionName || '重要同伴',
      }),
    );
  }
  const worldAxiomParts: string[] = [];
  if (meta.sandboxRules) worldAxiomParts.push(meta.sandboxRules);
  if (meta.companionArcGuidance) worldAxiomParts.push(meta.companionArcGuidance);
  if (constantLoreText) worldAxiomParts.push(`常驻底卡（always）：\n${constantLoreText}`);
  if (worldAxiomParts.length > 0) {
    coldSections.push(wrapXmlSection('world_axioms', worldAxiomParts.join('\n\n')));
  }

  if (writerPreset.coldText) {
    coldSections.push(wrapXmlSection('narrative_spec_and_style', writerPreset.coldText));
  }
  // 全部静态导演与人物心理公理恒定合入 L0 极冷前缀，turbo/deep 切换 100% 稳吃前缀缓存
  if (directorPreset.coldText) {
    coldSections.push(
      wrapXmlSection(
        'drama_principles',
        `（内化为人物张力与博弈逻辑，切勿输出思考标签）\n${directorPreset.coldText}`,
      ),
    );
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
  for (let i = 0; i < windowTurns.length; i += 1) {
    const t = windowTurns[i];
    const sanitizedProse = applyTextRules(t.proseText, mergedRules, 'for_prompt');
    const promptProse = !sanitizedProse.trim() ? '（本回正文为空）' : sanitizedProse;
    if (t.turnIndex === 0) {
      messages.push({ role: 'user', content: '【序幕：开启故事第一章】' });
      messages.push({ role: 'assistant', content: promptProse });
    } else {
      messages.push({ role: 'user', content: t.userInput });
      const isCacheAnchor = i === windowTurns.length - 1;
      if (isCacheAnchor) {
        messages.push({
          role: 'assistant',
          content: [{ type: 'text', text: promptProse, cache_control: { type: 'ephemeral' } }],
        });
      } else {
        messages.push({ role: 'assistant', content: promptProse });
      }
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
        list.map((s) => sanitizeProseForPrompt(s, mergedRules)),
      );
    }
  }
  const recalledFormatted = formatRecalledMemoriesWithBudget(
    compiled.recalledMemories,
    160_000,
    sanitizedSnippetsMap,
    sanitizedFullProseMap,
    { currentElapsedDays: state.world.elapsedDays, daysPerYear: meta.calendarConfig.daysPerYear },
  );
  const recalledMemoryBlock = recalledFormatted
    ? wrapXmlSection('recalled_history', recalledFormatted)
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

  const showSkillDecisionLine = meta.explicitSkills.length > 0 || directorSheet.skillDecision.allowed;
  const forbidLines = meta.explicitSkills.map((s) => s.forbidInstruction).filter(Boolean);
  const skillInstructionLine = directorSheet.skillDecision.allowed
    ? directorSheet.skillDecision.writerInstruction || `已获准发动技能【${directorSheet.skillDecision.skillLabel}】`
    : forbidLines.join('；') || '本轮无付费技能授权，严禁擅自扣减受保护资源';

  const hotPerturbationParts: string[] = [];
  if (writerPreset.hotText) hotPerturbationParts.push(writerPreset.hotText);
  if (isTurbo && directorPreset.hotText) hotPerturbationParts.push(directorPreset.hotText);
  const hotPerturbationsBlock =
    hotPerturbationParts.length > 0
      ? wrapXmlSection('hot_perturbations', hotPerturbationParts.join('\n\n'))
      : '';

  const directorBlock = wrapXmlSection(
    'director_beats',
    `- 本轮总纲：${directorSheet.sceneSummary}
- 在场核心角色：${directorSheet.presentCharacters.join('、') || '按剧情自然衔接'}
- 递进小幕节拍：
${directorSheet.beats
  .map(
    (b) =>
      `  第${b.act}幕：${b.goal}\n    冲突/转折：${b.tensionOrTwist}${
        b.characterAgendas.length > 0 ? `\n    角色动机：${b.characterAgendas.join('；')}` : ''
      }`,
  )
  .join('\n')}${showSkillDecisionLine ? `\n- 显式技能与资源裁决：${skillInstructionLine}` : ''}
- 反顺从独立意志提醒：${directorSheet.antiComplianceNotes.join('；') || meta.narrativeGuidance.antiComplianceDefault}
- 必须严守的红线与禁词钉子：${Array.from(new Set([...directorSheet.safetyNails, ...compiled.overusedMotifs])).join('；') || '严守世界公理与信息差隔离'}
- 结尾收束交权点：${directorSheet.handoffHook}`,
    { mode: isTurbo ? 'turbo' : 'deep' },
  );

  const skillClickHint =
    directorSheet.skillDecision.allowed && actionIntent.explicitSkill
      ? `\n（玩家显式点击发动技能：【${directorSheet.skillDecision.skillLabel} -${directorSheet.skillDecision.cost}】${
          directorSheet.skillDecision.targetName ? `，锁定目标：${directorSheet.skillDecision.targetName}` : ''
        }）`
      : '';

  // 落笔前校标 100% 由当前预设 spec 与 WorldPack 配置动态生成，零网文硬编码
  const checklistLines: string[] = [
    `1. ${hotLengthInstruction}`,
    ...(dialogueSpecParts.length > 0 ? [`2. ${dialogueSpecParts.join('；')}。`] : []),
    `${dialogueSpecParts.length > 0 ? '3' : '2'}. ${
      meta.headerFormatHint ? `首行落极简定场条 \`${meta.headerFormatHint}\`，` : ''
    }绝对纯净输出小说正文，严禁任何 XML 控制标签，并避开本轮重复动作黑名单。`,
  ];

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
          allEntities: demotedAlwaysEntities,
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
  if (effectiveWorldExtText) {
    hotContextSections.push(wrapXmlSection('world_extension_context', effectiveWorldExtText));
  }
  if (hotPerturbationsBlock) hotContextSections.push(hotPerturbationsBlock);
  hotContextSections.push(directorBlock);

  const hotTurnMessage = `${wrapXmlSection('turn_context', hotContextSections.join('\n'))}

${wrapXmlSection('player_action', `${actionIntent.text}${skillClickHint}`, { actor: meta.protagonistName })}

${wrapXmlSection('pre_write_checklist', checklistLines.join('\n'))}`;

  messages.push({ role: 'user', content: hotTurnMessage });

  // ==================== 装配回合透视镜 Prompt 分段诊断快照 ====================
  const promptSegments: TurnInspectPromptSegment[] = [];
  const l0ColdText = systemBlocks[0]?.text || '';
  promptSegments.push({
    layer: 'L0_cold',
    label: 'L0 极冷前缀（XML 基座：世界公理 + always 底卡 + 原生预设 L0）',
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
  for (let i = 0; i < windowTurns.length; i += 1) {
    const t = windowTurns[i];
    const isCacheAnchor = i === windowTurns.length - 1 && t.turnIndex > 0;
    const uText = t.turnIndex === 0 ? '【序幕：开启故事第一章】' : t.userInput;
    const sanitizedProse = applyTextRules(t.proseText, mergedRules, 'for_prompt');
    const promptProse = !sanitizedProse.trim() ? '（本回正文为空）' : sanitizedProse;
    const combined = `【玩家输入】\n${uText}\n\n【正文】\n${promptProse}`;
    const est = estimateTokens(uText) + estimateTokens(promptProse);
    const ch = uText.length + promptProse.length;
    l1WindowChars += ch;
    l1WindowEstTokens += est;
    promptSegments.push({
      layer: 'L1_window',
      label: t.turnIndex === 0 ? 'L1 滑窗 · 第 0 回（序幕）' : `L1 滑窗 · 第 ${t.turnIndex} 回`,
      chars: ch,
      estimatedTokens: est,
      cacheControl: isCacheAnchor,
      role: 'assistant',
      turnIndex: t.turnIndex,
      content: combined,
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
    }) => void;
    onUsage?: (usage: AnthropicUsage, phase: 'start' | 'final') => void;
    signal?: AbortSignal;
  },
): Promise<{
  proseText: string;
  thinkingText: string;
  thinkingMs: number;
  usage: AnthropicUsage;
  latencyMs: number;
  firstTextMs: number;
  stopReason?: string;
  truncatedByMaxTokens?: boolean;
  promptDiagnostics: {
    layerSummary: TurnInspectLayerSummary;
    promptSegments: TurnInspectPromptSegment[];
  };
}> {
  const cfg = getEngineConfig();
  const { systemBlocks, messages, layerSummary, promptSegments, mergedRules } =
    assemblePass2WriterPrompt(params);

  params.onPromptReady?.({
    layerSummary,
    promptSegmentsCount: promptSegments.length,
    promptSegments,
  });

  const streamFilter = createStreamingControlTagFilter();
  // 默认统一 max_tokens=128000 不截断输出与内置思考；默认超时 300s 适配 200K+ 丰满上下文
  const result = await streamAnthropicText({
    endpoint: cfg.writer,
    system: systemBlocks,
    messages,
    timeoutMs: cfg.writer.timeoutMs || 300_000,
    signal: params.signal,
    onThinkingStart: params.onThinkingStart,
    onThinkingDelta: params.onThinkingDelta,
    onTextDelta: (delta) => {
      const clean = streamFilter.push(delta);
      if (clean) params.onTextDelta(clean);
    },
    onUsage: params.onUsage,
  });
  const flushedDelta = streamFilter.flush();
  if (flushedDelta) params.onTextDelta(flushedDelta);

  // P2.4 落盘前执行 on_store 三级规则净化（清除偶发 <think>/<content>/控制标签）
  const cleaned = applyTextRules(result.text, mergedRules, 'on_store');
  if (!cleaned.trim()) {
    const leakedControlTags = result.text.trim().length > 0;
    throw new Error(
      leakedControlTags
        ? '主笔输出经净化规则清洗后为空（模型疑似仅输出了思考链或控制标签），已拦截落库，请重骰本回合'
        : '主笔返回空正文，已拦截落库，请重骰本回合',
    );
  }

  return {
    proseText: cleaned,
    thinkingText: result.thinking,
    thinkingMs: result.thinkingMs,
    usage: result.usage,
    latencyMs: result.latencyMs,
    firstTextMs: result.firstTextMs,
    stopReason: result.stopReason ?? undefined,
    truncatedByMaxTokens: result.truncatedByMaxTokens,
    promptDiagnostics: {
      layerSummary,
      promptSegments,
    },
  };
}
