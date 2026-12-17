import { filterL2VolumesBeforeWindow } from '../../shared/memory-partition.js';
import { buildCopilotSystemRolePrompt } from '../../shared/copilot-personas.js';
import { applyTextRules, mergeTextRules } from '../../shared/text-rules.js';
import { renderProtagonistPersonaSection } from '../../shared/protagonist-placeholders.js';
import { resolveWorldCapabilities } from '../../shared/world-capabilities.js';
import type {
  CopilotLayerSummary,
  CopilotMessageRecord,
  CopilotPersona,
  LiveWorldState,
  PresetDocument,
  SavePersonaSnapshot,
  TextTransformRule,
  TurnRecord,
  WorldPackEntity,
  WorldPackMeta,
} from '../../shared/types.js';
import { COPILOT_HISTORY_WINDOW } from '../../shared/types.js';
import { getGlobalTextRules } from '../config.js';
import type { MemoryL2Volume } from '../db/save-store.js';
import type { ChatMessageParam, SystemTextBlock } from '../llm/anthropic.js';
import {
  escapeXmlAttr,
  estimateTokens,
  formatRecalledMemoriesWithBudget,
  formatWindowBridgeSummary,
  wrapXmlSection,
  type FullProseTurnPayload,
  type GapBridgeTurnItem,
} from '../llm/retrieval.js';
import { evaluateEntityAccess, resolveCurrentRegion } from './context/entity-gate.js';
import { renderConstantLore, renderFullEntityCard } from './context/entity-renderer.js';
import type { CompiledTurnContext } from './pass0-compiler.js';
import { buildStoryArcCompassText } from './context/story-director.js';

/**
 * 外置大脑「同源异壳」上下文装配（纯函数，零写库）：
 * - systemBlocks[0] 角色提示词 + Layer 0 静态世界/角色设定 + 只读预设元信息（cache: true）
 * - systemBlocks[1] Layer 1 全量不可变 L2 阶段卷宗（cache: true）
 * - systemBlocks[2] Layer 2 同源 6→12 黄金滑窗正文只读档案块（cache: true）
 * - messages 仅「玩家 ↔ 陪聊搭子」OOC 问答历史 + 本轮提问前附 Layer 3–5 实时证据包
 * 绝不注入主笔写作外壳，也绝不把小说正文放进 assistant 对话轮次。
 */
export interface AssembleCopilotPromptParams {
  meta: WorldPackMeta;
  constantEntities: WorldPackEntity[];
  demotedAlwaysEntities?: WorldPackEntity[];
  allEntities?: WorldPackEntity[];
  protagonistPersona?: SavePersonaSnapshot;
  preset?: Pick<PresetDocument, 'name' | 'textRules'> | null;
  state: LiveWorldState;
  l2Volumes: MemoryL2Volume[];
  windowTurns: TurnRecord[];
  gapBridgeTurns?: GapBridgeTurnItem[];
  compiled: CompiledTurnContext;
  history: CopilotMessageRecord[];
  question: string;
  persona?: CopilotPersona;
  unlockHiddenLore?: boolean;
  customRolePrompt?: string;
  textRules?: TextTransformRule[];
}

export interface AssembledCopilotPrompt {
  systemBlocks: SystemTextBlock[];
  messages: ChatMessageParam[];
  layerSummary: CopilotLayerSummary;
  mergedRules: TextTransformRule[];
}

export function buildCopilotRolePrompt(
  persona: CopilotPersona = 'companion',
  unlockHiddenLore = false,
  customRolePrompt?: string,
): string {
  return buildCopilotSystemRolePrompt(persona, unlockHiddenLore, customRolePrompt);
}

function pushChatMessage(messages: ChatMessageParam[], role: 'user' | 'assistant', content: string): void {
  const clean = content.trim();
  if (!clean) return;
  const last = messages[messages.length - 1];
  if (last && last.role === role && typeof last.content === 'string') {
    last.content = `${last.content}\n\n${clean}`;
    return;
  }
  messages.push({ role, content: clean });
}

export function assembleCopilotPrompt(params: AssembleCopilotPromptParams): AssembledCopilotPrompt {
  const {
    meta,
    constantEntities,
    demotedAlwaysEntities = [],
    preset,
    state,
    l2Volumes,
    windowTurns,
    gapBridgeTurns,
    compiled,
    history,
    question,
    persona = 'companion',
    unlockHiddenLore = false,
    customRolePrompt,
  } = params;
  const caps = resolveWorldCapabilities(meta);
  const effectiveVolumes = filterL2VolumesBeforeWindow(l2Volumes, windowTurns);
  const mergedRules =
    params.textRules ?? mergeTextRules(getGlobalTextRules(), preset?.textRules, meta.textRules);
  const sanitize = (text: string): string => applyTextRules(text || '', mergedRules, 'for_prompt');

  // ==================== systemBlocks[0]：角色提示词 + Layer 0 静态设定 ====================
  const effectiveAllEntities = params.allEntities ?? [...constantEntities, ...demotedAlwaysEntities];
  const protagonistName = state.protagonist.name.trim() || meta.protagonistName;
  const protagonistPersona: SavePersonaSnapshot =
    params.protagonistPersona ?? { source: 'worldpack_default', name: protagonistName, profile: '' };
  const copilotRegion =
    compiled?.currentRegion || resolveCurrentRegion(state.world.location, meta, effectiveAllEntities);
  const constantLoreText = renderConstantLore(
    constantEntities.filter((e) =>
      evaluateEntityAccess(e, state, copilotRegion, {
        purpose: 'constant',
        meta,
        allEntities: effectiveAllEntities,
        unlockHiddenLore,
      }).allowed,
    ),
    protagonistName,
  );
  const coldSections: string[] = [
    wrapXmlSection('copilot_role', buildCopilotRolePrompt(persona, unlockHiddenLore, customRolePrompt)),
  ];
  coldSections.push(
    wrapXmlSection('protagonist_persona', renderProtagonistPersonaSection(protagonistPersona)),
  );
  if (constantLoreText) coldSections.push(wrapXmlSection('constant_lore', constantLoreText));
  if (preset?.name) {
    coldSections.push(
      wrapXmlSection(
        'preset_note',
        `当前叙事预设：${preset.name}（只读元信息；其写作、字数与文风指令不适用于戏外陪聊）`,
      ),
    );
  }
  const systemBlocks: SystemTextBlock[] = [{ text: coldSections.join('\n'), cache: true }];

  // ==================== systemBlocks[1]：Layer 1 全量不可变卷宗 ====================
  let volText = '';
  if (effectiveVolumes.length > 0) {
    volText = wrapXmlSection(
      'story_volumes',
      effectiveVolumes
        .map(
          (v) =>
            `<volume index="${v.volumeIndex}" turns="${v.fromTurnIndex}-${v.toTurnIndex}" title="${escapeXmlAttr(v.title)}">${sanitize(v.summaryText)}</volume>`,
        )
        .join('\n'),
    );
    systemBlocks.push({ text: volText, cache: true });
  }

  // ==================== systemBlocks[2]：Layer 2 同源滑窗正文只读档案 ====================
  const headTurn = windowTurns[windowTurns.length - 1];
  const progressLine = `当前主线进度：第 ${headTurn?.turnIndex ?? 0} 回｜时空：${state.world.eraDate}｜地点：${state.world.location}${
    caps.storyPhases && state.world.phaseName ? `｜${state.world.phaseName}` : ''
  }`;
  const windowParts: string[] = [
    progressLine,
    `以下为最近 ${windowTurns.length} 回正文只读档案（不是对话轮次，不要续写、不要模仿其文风）：`,
  ];
  for (const t of windowTurns) {
    const sanitizedProse = sanitize(t.proseText);
    const bodyText = !sanitizedProse.trim() ? '（本回正文为空）' : sanitizedProse;
    const innerParts: string[] = [];
    if (t.turnIndex > 0 && t.userInput.trim()) {
      innerParts.push(wrapXmlSection('player_input', sanitize(t.userInput)));
    }
    innerParts.push(wrapXmlSection('prose', bodyText));
    windowParts.push(
      wrapXmlSection('turn', innerParts.join('\n'), {
        index: t.turnIndex,
        type: t.turnIndex === 0 ? 'opening' : undefined,
      }),
    );
  }
  const windowText = wrapXmlSection('recent_story_window', windowParts.join('\n\n'));
  systemBlocks.push({ text: windowText, cache: true });

  // ==================== messages：OOC 问答历史（过滤 error；连续未答 user 只保留最新；剥除尾部悬空 user） ====================
  const messages: ChatMessageParam[] = [];
  const cleanHistory = history
    .filter((m) => m.role !== 'error' && m.content.trim())
    .slice(-COPILOT_HISTORY_WINDOW);
  for (const m of cleanHistory) {
    const role: 'user' | 'assistant' = m.role === 'assistant' ? 'assistant' : 'user';
    const clean = sanitize(m.content).trim();
    if (!clean) continue;
    const last = messages[messages.length - 1];
    if (role === 'user' && last?.role === 'user') {
      // 历史上连续中止/报错留下的悬空提问不拼接叠加，避免旧未答问题污染后续问答
      last.content = clean;
    } else {
      pushChatMessage(messages, role, clean);
    }
  }
  while (messages.length > 0 && messages[0].role === 'assistant') {
    messages.shift();
  }
  while (messages.length > 0 && messages[messages.length - 1].role === 'user') {
    messages.pop();
  }

  // ==================== 本轮提问前附 Layer 3–5 实时证据包 ====================
  const sanitizedFullProseMap = new Map<string, FullProseTurnPayload>();
  for (const [tid, payload] of compiled.fullProseByTurnId.entries()) {
    sanitizedFullProseMap.set(tid, {
      userInput: payload.userInput,
      proseText: sanitize(payload.proseText),
    });
  }
  const sanitizedSnippetsMap = new Map<string, string[]>();
  for (const [tid, list] of compiled.proseSnippetsByTurnId.entries()) {
    sanitizedSnippetsMap.set(
      tid,
      list.map((s) => sanitize(s)).filter((s) => s.trim()),
    );
  }
  const recalledFormatted = formatRecalledMemoriesWithBudget(
    compiled.recalledMemories,
    160_000,
    sanitizedSnippetsMap,
    sanitizedFullProseMap,
    { currentElapsedDays: state.world.elapsedDays, daysPerYear: meta.calendarConfig.daysPerYear },
  );

  const dueLines: string[] = [
    ...compiled.dueOpenLoops.map(
      (l) => `- [到期未决·第${l.triggerAfterDay}日] ${l.title}：${l.detail}`,
    ),
  ];

  const demotedAlwaysText = demotedAlwaysEntities
    .filter(
      (e) =>
        evaluateEntityAccess(e, state, copilotRegion, {
          purpose: 'constant',
          meta,
          allEntities: effectiveAllEntities,
          unlockHiddenLore,
        }).allowed,
    )
    .map((e) =>
      renderFullEntityCard(
        e,
        state,
        compiled.presentCharacterHints,
        compiled.mentionedContextNames || [],
        unlockHiddenLore,
        meta,
        protagonistName,
      ),
    )
    .join('\n\n');

  const evidenceSections: string[] = [
    wrapXmlSection('live_directory', sanitize(compiled.liveRosterText)),
    wrapXmlSection('epistemic_firewall', sanitize(compiled.epistemicMatrixText)),
  ];
  if (demotedAlwaysText) {
    evidenceSections.push(wrapXmlSection('dynamic_constant_entities', sanitize(demotedAlwaysText)));
  }
  if (compiled.customModulesText) {
    evidenceSections.push(wrapXmlSection('custom_modules', sanitize(compiled.customModulesText)));
  }
  if (compiled.storyDirectivesText) {
    evidenceSections.push(wrapXmlSection('story_directives', sanitize(compiled.storyDirectivesText)));
  }
  if (compiled.openLoopsText) {
    evidenceSections.push(wrapXmlSection('open_loops', sanitize(compiled.openLoopsText)));
  }
  const storyArcText = buildStoryArcCompassText(state.director?.arcCompass);
  if (storyArcText) evidenceSections.push(wrapXmlSection('story_arc_compass', sanitize(storyArcText)));
  if (compiled.timeLapseCatchupText) {
    evidenceSections.push(wrapXmlSection('time_lapse_catchup', sanitize(compiled.timeLapseCatchupText)));
  }
  if (compiled.relationsText) {
    evidenceSections.push(wrapXmlSection('active_relations', sanitize(compiled.relationsText)));
  }
  const bridgeSummary = formatWindowBridgeSummary(gapBridgeTurns || [], mergedRules);
  evidenceSections.push(wrapXmlSection('entity_profiles', sanitize(compiled.liveEntitiesText)));
  if (bridgeSummary) {
    evidenceSections.push(wrapXmlSection('window_bridge_summary', bridgeSummary));
  }
  if (recalledFormatted) {
    evidenceSections.push(wrapXmlSection('recalled_history', recalledFormatted));
  }
  if (dueLines.length > 0) {
    evidenceSections.push(wrapXmlSection('due_events', dueLines.join('\n')));
  }
  const evidenceBlock = wrapXmlSection('copilot_reference_context', evidenceSections.join('\n'));
  const currentUserContent = `${evidenceBlock}\n\n${wrapXmlSection('player_question', question.trim())}`;
  pushChatMessage(messages, 'user', currentUserContent);

  // ==================== 层统计（meta_json 透视明细） ====================
  const l0Text = systemBlocks[0].text;
  const volumesText = volText;
  const l0Chars = l0Text.length;
  const l0EstTokens = estimateTokens(l0Text);
  const volumesChars = volumesText.length;
  const volumesEstTokens = estimateTokens(volumesText);
  const windowChars = windowText.length;
  const windowEstTokens = estimateTokens(windowText);
  const evidenceChars = currentUserContent.length;
  const evidenceEstTokens = estimateTokens(currentUserContent);
  const layerSummary: CopilotLayerSummary = {
    l0Chars,
    l0EstTokens,
    volumesChars,
    volumesEstTokens,
    windowTurns: windowTurns.length,
    windowChars,
    windowEstTokens,
    evidenceChars,
    evidenceEstTokens,
    totalChars: l0Chars + volumesChars + windowChars + evidenceChars,
    totalEstTokens: l0EstTokens + volumesEstTokens + windowEstTokens + evidenceEstTokens,
  };

  return {
    systemBlocks,
    messages,
    layerSummary,
    mergedRules,
  };
}
