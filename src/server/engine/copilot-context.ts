import { filterL2VolumesBeforeWindow } from '../../shared/memory-partition.js';
import { applyTextRules, mergeTextRules } from '../../shared/text-rules.js';
import { resolveWorldCapabilities } from '../../shared/world-capabilities.js';
import type {
  CopilotLayerSummary,
  CopilotMessageRecord,
  CopilotPersona,
  LiveWorldState,
  PresetDocument,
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
import { renderFullEntityCard } from './context/entity-renderer.js';
import type { CompiledTurnContext } from './pass0-compiler.js';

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
): string {
  const personaLine =
    persona === 'archivist'
      ? '当前视角：考据审校（冷静抓虫）。优先核查时间线、人物知情差、伏笔回收与动机漏洞；发现问题先给结论，再列证据与修正建议，语气克制、不讲情面。'
      : '当前视角：陪聊搭子（敏锐洞察 + 参谋出招）。像一个从第 0 回一路追更到此刻的头号读者，兴奋、吐槽与偏爱都可以自然表达，但对事实保持敏锐与严谨。';
  const eyeBlock = unlockHiddenLore
    ? '\n【考据天眼已开启】本次允许读取尚未解锁的世界设定与原著旧轨线索。凡属未解锁设定或原著旧轨的内容，必须显式标注 [未解锁设定] 或 [原著旧轨]，绝不可与当前已发生正文事实混淆。'
    : '';
  return `你是「造梦工坊」的【外置大脑 · 戏外陪聊搭子 & 剧情参谋】。
你站在第四面墙之外，只服务玩家本人：一起追更、复盘剧情、拆解人物、讨论接下来怎么走。
你不是小说里的任何角色，绝不入戏续写正文、绝不替角色说话或做决定。

${personaLine}${eyeBlock}

交流原则：
1. 先接住玩家的问题，亮出明确判断，再按需展开依据与细节；说人话，像懂行的真朋友，拒绝 AI 客服腔与空洞夸赞。
2. 考据、复盘与人物分析时，尽量引用具体回合号或情节依据；重点拆解人物潜台词、真实动机，以及各方的信息差（谁知道、谁被蒙在鼓里）。
3. 当玩家讨论「接下来怎么走 / 怎么破局 / 下一步方案」时，主动给出 2–3 条差异化可选思路（如稳扎稳打 / 险中求胜 / 借力反将），逐条说明：切入点、相关人物在各自知情范围内的真实反应、潜在收益与风险/后遗症；最后把选择权留给玩家。
4. 默认不代写长篇正文；只有玩家明确要求「帮我想几句台词 / 怎么回」时，才给 2–3 个不同口吻的短句示范。
5. 事实红线：
   - <recent_story_window>、<story_volumes>、<recalled_history>、<live_directory> 是已发生事实真源；
   - <open_loops>、<due_events> 与你们此刻的推演属于未发生/待定计划（「约好了赴约」≠「已经赴约」）；
   - 文档与记录未记载的数值、姓名或细节，老实说明未记载，严禁凭空编造；
   - 除非玩家明确要求剧透推演，不要替玩家做决定，也不要把自己的猜测说成既定事实。
6. 当玩家点击「提炼成导演纸条」或明确要求时，在回复末尾附一行轻量标签：<copilot_director_note>1–3 句精炼幕后节奏指令</copilot_director_note>；平时绝不输出该标签。`;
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
  } = params;
  const caps = resolveWorldCapabilities(meta);
  const effectiveVolumes = filterL2VolumesBeforeWindow(l2Volumes, windowTurns);
  const mergedRules =
    params.textRules ?? mergeTextRules(getGlobalTextRules(), preset?.textRules, meta.textRules);
  const sanitize = (text: string): string => applyTextRules(text || '', mergedRules, 'for_prompt');

  // ==================== systemBlocks[0]：角色提示词 + Layer 0 静态设定 ====================
  const effectiveAllEntities = params.allEntities ?? [...constantEntities, ...demotedAlwaysEntities];
  const copilotRegion =
    compiled?.currentRegion || resolveCurrentRegion(state.world.location, meta, effectiveAllEntities);
  const constantLoreText = constantEntities
    .filter(
      (e) =>
        evaluateEntityAccess(e, state, copilotRegion, {
          purpose: 'constant',
          meta,
          allEntities: effectiveAllEntities,
          unlockHiddenLore,
        }).allowed,
    )
    .map((e) => `### ${e.comment}\n${e.content}`)
    .join('\n\n');
  const coldSections: string[] = [
    wrapXmlSection('copilot_role', buildCopilotRolePrompt(persona, unlockHiddenLore)),
  ];
  if (meta.systemRules) {
    coldSections.push(wrapXmlSection('system_rules', sanitize(meta.systemRules)));
  }
  if (meta.storyFramework) {
    coldSections.push(wrapXmlSection('story_framework', sanitize(meta.storyFramework)));
  }
  if (meta.protagonistProfile) {
    coldSections.push(
      wrapXmlSection('protagonist_blueprint', sanitize(meta.protagonistProfile), {
        name: meta.protagonistName,
      }),
    );
  }
  if (meta.companionProfile) {
    coldSections.push(
      wrapXmlSection('companion_blueprint', sanitize(meta.companionProfile), {
        name: meta.companionName || '重要同伴',
      }),
    );
  }
  const worldAxiomParts: string[] = [];
  if (meta.sandboxRules) worldAxiomParts.push(sanitize(meta.sandboxRules));
  if (meta.companionArcGuidance) worldAxiomParts.push(sanitize(meta.companionArcGuidance));
  if (constantLoreText) worldAxiomParts.push(`常驻底卡（always）：\n${sanitize(constantLoreText)}`);
  if (worldAxiomParts.length > 0) {
    coldSections.push(wrapXmlSection('world_axioms', worldAxiomParts.join('\n\n')));
  }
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
      list.map((s) => sanitize(s)),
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