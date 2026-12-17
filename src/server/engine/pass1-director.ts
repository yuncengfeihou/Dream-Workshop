import type {
  ActionIntent,
  DirectorBeatSheet,
  DirectorMode,
  DirectorPacket,
  LiveWorldState,
  PresetDocument,
  SavePersonaSnapshot,
  SkillExecutionDecision,
  StoredDomainEvent,
  TurnRecord,
  WorldPackEntity,
  WorldPackMeta,
} from '../../shared/types.js';
import { mergeTextRules, sanitizeProseForPrompt } from '../../shared/text-rules.js';
import { renderProtagonistPersonaSection } from '../../shared/protagonist-placeholders.js';
import { resolveMeterDefault, resolveTargetCharBounds } from '../../shared/world-capabilities.js';
import { getEngineConfig, getGlobalTextRules } from '../config.js';
import { callTextLlmJson } from '../llm/text-llm.js';
import { formatRecalledMemoriesWithBudget, wrapXmlSection } from '../llm/retrieval.js';
import type { PresetEngine } from '../preset/preset-engine.js';
import { evaluateCharacterPresence, evaluateEntityAccess } from './context/entity-gate.js';
import { renderConstantLore } from './context/entity-renderer.js';
import { stepDirectorOnTurn } from './context/story-director.js';
import type { CompiledTurnContext } from './pass0-compiler.js';

export function clampDirectorTargetMinChars(
  raw: unknown,
  baseMin: number,
  presetMax?: number,
): number {
  const floor = Math.max(50, Math.round(baseMin || 1200));
  const ceil = Math.max(floor, Math.min(6000, Math.round(presetMax || 6000)));
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return floor;
  return Math.min(ceil, Math.max(floor, Math.round(n)));
}

export function normalizeStringArray(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const s = item.trim();
    if (s) out.push(s);
  }
  return out;
}

export function normalizeDirectorBeats(rawBeats: unknown): DirectorBeatSheet['beats'] {
  if (Array.isArray(rawBeats)) {
    const valid: DirectorBeatSheet['beats'] = [];
    for (let i = 0; i < rawBeats.length; i += 1) {
      const raw = rawBeats[i];
      if (!raw || typeof raw !== 'object') continue;
      const obj = raw as Record<string, unknown>;
      const goal = typeof obj.goal === 'string' ? obj.goal.trim() : '';
      if (!goal) continue;
      const rawAct = Number(obj.act);
      const act = Number.isFinite(rawAct) && rawAct > 0 ? Math.round(rawAct) : valid.length + 1;
      const tensionOrTwist =
        typeof obj.tensionOrTwist === 'string' ? obj.tensionOrTwist.trim() : '';
      const characterAgendas = normalizeStringArray(obj.characterAgendas);
      valid.push({ act, goal, tensionOrTwist, characterAgendas });
    }
    if (valid.length > 0) return valid;
  }
  return [
    {
      act: 1,
      goal: '直接回应玩家行动并展开自然互动',
      tensionOrTwist: '各方立场暗涌试探',
      characterAgendas: [],
    },
  ];
}

/**
 * 100% 跨题材中性的兜底灵感扰动池（仅当 WorldPack 与预设均未声明热熵种子时使用）
 */
const NEUTRAL_FALLBACK_ENTROPY = [
  '细节偏差：某方原本笃定的计划在现实细节处露出微小缺口',
  '节奏停顿：人物嘴上说得轻描淡写，真正态度藏在短暂沉默或视线移开里',
  '现实约束：看似顺利的推进碰上时间、成本、规则或环境等客观阻力',
  '反常回应：对方没有按最套路的方式接话，而是换了一个出人意料的切入点',
  '旧线呼应：此前埋下的伏笔或未决事项在本场露出自然的细微涟漪',
];

export function normalizeDirectorMode(raw?: ActionIntent['directorMode']): DirectorMode {
  return raw === 'deep' ? 'deep' : 'turbo';
}

export function normalizeDeepDirectorPresentCharacters(params: {
  rawList: unknown;
  fallback: string[];
  state: LiveWorldState;
  currentRegion: string;
  meta: WorldPackMeta;
  allEntities: WorldPackEntity[];
  canonicalizeName?: (n: string) => string;
}): string[] {
  const { rawList, fallback, state, currentRegion, meta, allEntities, canonicalizeName } = params;
  if (!Array.isArray(rawList)) return fallback.slice(0, 16);

  const charEntByName = new Map<string, WorldPackEntity>();
  for (const e of allEntities) {
    if (e.category !== 'character') continue;
    for (const mn of e.mvuNames) {
      if (mn && !charEntByName.has(mn)) charEntByName.set(mn, e);
    }
  }

  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of rawList) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed) continue;
    const name = canonicalizeName ? canonicalizeName(trimmed) : trimmed;
    if (!name || seen.has(name)) continue;
    const access = evaluateCharacterPresence(name, state, currentRegion, {
      meta,
      allEntities,
      charEntityByName: charEntByName,
    });
    if (!access.allowed) continue;
    seen.add(name);
    out.push(name);
  }

  // 先判空再补主角，防止全无效/空数组被 unshift(protagonist) 洗白导致回退变成死代码
  if (out.length === 0) {
    return fallback.slice(0, 16);
  }
  const protagonistName = state.protagonist.name.trim() || meta.protagonistName;
  if (!seen.has(protagonistName)) {
    out.unshift(protagonistName);
  }
  return out.slice(0, 16);
}

/**
 * 100% 声明式显式技能确定性裁决器（彻底由 WorldPackMeta.explicitSkills 驱动，零硬编码）
 */
export function resolveExplicitSkillDecision(
  actionIntent: ActionIntent,
  state: LiveWorldState,
  meta: WorldPackMeta,
): SkillExecutionDecision {
  const skills = meta.explicitSkills || [];
  if (skills.length === 0) {
    return { allowed: false, skillId: null, cost: 0 };
  }

  const buildApproved = (
    skill: (typeof skills)[number],
    targetName?: string,
  ): SkillExecutionDecision => {
    const targetText = targetName || '在场目标';
    const writerInstruction = skill.writerInstruction
      .replace(/\{cost\}/g, String(skill.cost))
      .replace(/\{target\}/g, targetText);
    return {
      allowed: true,
      skillId: skill.id,
      skillLabel: skill.label,
      costMeterKey: skill.costMeterKey,
      cost: skill.cost,
      targetName,
      writerInstruction,
      proseMatchKeyword: skill.proseMatchKeyword,
    };
  };

  // 1. 前端显式点击发动技能按钮
  if (actionIntent.explicitSkill?.skillId) {
    const skill = skills.find((s) => s.id === actionIntent.explicitSkill?.skillId);
    if (skill) {
      const meterDef = meta.meters.find((m) => m.key === skill.costMeterKey);
      const currentVal = Number(state.protagonist.meters[skill.costMeterKey] ?? resolveMeterDefault(meterDef));
      if (currentVal >= skill.cost) {
        return buildApproved(skill, actionIntent.explicitSkill.targetName);
      }
    }
    return { allowed: false, skillId: null, cost: 0 };
  }

  // 2. 文本自然语言严格显式触发匹配
  const text = actionIntent.text;
  for (const skill of skills) {
    if (!skill.triggerRegex) continue;
    try {
      const re = new RegExp(skill.triggerRegex);
      if (re.test(text)) {
        const meterDef = meta.meters.find((m) => m.key === skill.costMeterKey);
        const currentVal = Number(state.protagonist.meters[skill.costMeterKey] ?? resolveMeterDefault(meterDef));
        if (currentVal >= skill.cost) {
          return buildApproved(skill);
        }
      }
    } catch {
      // ignore invalid regex
    }
  }

  return { allowed: false, skillId: null, cost: 0 };
}

/**
 * Pass 1：导演与规则裁判（P2.2 彻底去网文/古风硬编码，100% 由 Preset spec 与 WorldPack 驱动）
 * - 默认 `turbo`（极速两段式）：0ms 跳过同步逻辑模型，由确定性规则输出中性分镜，预设冷热积木直连 Pass 2；
 * - 高潮开关 `deep`（深谋导演）：调用逻辑模型输出完整三幕 JSON 分镜脚本。
 */
export async function runPass1Director(params: {
  meta: WorldPackMeta;
  preset: PresetDocument;
  presetEngine: PresetEngine;
  state: LiveWorldState;
  compiled: CompiledTurnContext;
  recentTurns: TurnRecord[];
  actionIntent: ActionIntent;
  allEntities?: WorldPackEntity[];
  constantEntities?: WorldPackEntity[];
  protagonistPersona?: SavePersonaSnapshot;
  currentRegion?: string;
  canonicalizeName?: (name: string) => string;
  worldExtensionContextText?: string;
  directorPacket?: DirectorPacket;
  parentTurnEvents?: StoredDomainEvent[];
  parentTurnId?: string;
  signal?: AbortSignal;
}): Promise<{
  sheet: DirectorBeatSheet;
  latencyMs: number;
  directorMode: DirectorMode;
  degraded?: boolean;
  degradedReason?: string;
}> {
  const { meta, preset, presetEngine, state, compiled, recentTurns, actionIntent } = params;
  const cfg = getEngineConfig();
  const directorMode = normalizeDirectorMode(actionIntent.directorMode);
  const charBounds = resolveTargetCharBounds({
    presetSpec: preset.spec,
    writerPresetMinChars: preset.spec?.targetMinChars ?? 1600,
    writerPresetMaxChars: preset.spec?.targetMaxChars,
  });
  const presetVars = {
    protagonist: state.protagonist.name.trim() || meta.protagonistName,
    targetMinCharsOverride: charBounds.minChars,
    targetMaxCharsOverride: charBounds.maxChars,
  };

  const directorPreset = presetEngine.compileForAgent(preset, 'director', presetVars);
  const directorHotCombined = [directorPreset.afterHistoryText, directorPreset.postActionText]
    .filter(Boolean)
    .join('\n\n');
  const skillDecision = resolveExplicitSkillDecision(actionIntent, state, meta);

  const entropyPool =
    meta.dramaticEntropyPool && meta.dramaticEntropyPool.length > 0
      ? meta.dramaticEntropyPool
      : NEUTRAL_FALLBACK_ENTROPY;
  const fallbackSeed = entropyPool[Math.floor(Math.random() * entropyPool.length)];
  const activeSeed = directorHotCombined ? '遵循预设热区动态扰动种子' : fallbackSeed;

  const targetMinChars = charBounds.minChars;
  const targetMaxChars = charBounds.maxChars;

  const defaultAntiCompliance: string[] = [];
  const defaultSafetyNails = [...compiled.overusedMotifs];
  const directorPacket = params.directorPacket || stepDirectorOnTurn({
    stateBefore: state,
    parentTurnEvents: params.parentTurnEvents || [],
    actionIntent,
    compiled,
    meta,
    preset,
    recentTurns,
    parentTurnId: params.parentTurnId || recentTurns[recentTurns.length - 1]?.id || '',
  }).directorPacket;

  // ==================== 默认模式：极速两段式（0ms 同步导演，预设导演积木交由 Pass 2 合流） ====================
  if (directorMode === 'turbo') {
    const noteSummary = [actionIntent.directorNote?.trim(), actionIntent.pinnedDirectorNote?.trim().slice(0, 120)].filter(Boolean).join('｜');
    return {
      directorMode: 'turbo',
      latencyMs: 0,
      sheet: {
        generatedBy: 'turbo_deterministic',
        sceneSummary: noteSummary
          ? `极速两段式（幕后纸条：${noteSummary}）`
          : directorPacket.guidance,
        presentCharacters: compiled.presentCharacterHints,
        beats: directorPacket.cadence === 'dialogue' ? [] : [{
          act: 1,
          goal: directorPacket.guidance,
          tensionOrTwist: directorPacket.focusKey || noteSummary || activeSeed,
          characterAgendas: [],
        }],
        skillDecision,
        triggeredOnceDirectiveIds: compiled.triggeredOnceDirectiveIds,
        resolvedDirectiveIds: compiled.preTurnResolvedDirectiveIds,
        antiComplianceNotes: defaultAntiCompliance,
        safetyNails: defaultSafetyNails,
        handoffHook: '在需要玩家定策、表态或行动的关键节点自然留白交权',
        targetMinChars,
        directorPacket,
      },
    };
  }

  // ==================== 高潮可选模式：深谋导演（逻辑模型深度策划三幕分镜） ====================
  const hasExplicitSkills = meta.explicitSkills.length > 0;
  const forbidSummary = meta.explicitSkills.map((s) => s.forbidInstruction).filter(Boolean).join('；');
  const directorRulesList: string[] = [
    '1. **绝不代写文学正文或完整对话**！只规划 2～3 个连续递进小幕的戏剧目标、冲突转折、人物隐藏算计、反顺从底线与留钩交权点。',
  ];
  const axiomRuleText = '以常驻词条区（constant_lore）中的世界公理、核心规则与角色底线为准。';
  if (hasExplicitSkills) {
    directorRulesList.push(
      `2. **硬核技能前置裁决**：严格遵守【确定性技能裁决结果】——allowed 为 false 时：${forbidSummary || '严禁触发任何付费技能或扣减受保护资源'}。`,
      `3. **世界公理与角色底线**：${axiomRuleText}`,
    );
  } else {
    directorRulesList.push(
      `2. **世界公理与角色底线**：${axiomRuleText}`,
    );
  }
  const staticSections: string[] = [
    wrapXmlSection(
      'director_rules',
      `你是「造梦工坊」长篇交互小说引擎的【首席总导演 & 规则裁判（Pass 1 Director · 深谋模式）】。
你的唯一任务是：**只做深度戏剧策划、因果推演、防 OOC 校验与规则裁决，输出严格 JSON 格式的《本场分镜脚本》**，交给下一棒的主笔小说家去流式写作。

【核心铁律】
${directorRulesList.join('\n')}`,
    ),
  ];
  if (directorPreset.systemTopText) {
    staticSections.push(wrapXmlSection('system_top_preset', directorPreset.systemTopText));
  }
  const protagonistName = state.protagonist.name.trim() || meta.protagonistName;
  const protagonistPersona: SavePersonaSnapshot =
    params.protagonistPersona ?? { source: 'worldpack_default', name: protagonistName, profile: '' };
  staticSections.push(
    wrapXmlSection('protagonist_persona', renderProtagonistPersonaSection(protagonistPersona)),
  );
  const directorRegion = params.currentRegion ?? compiled.currentRegion ?? '';
  const effectiveAllEntities = params.allEntities ?? params.constantEntities ?? [];
  const permittedConstantEntities = (params.constantEntities || []).filter(
    (e) =>
      evaluateEntityAccess(e, state, directorRegion, {
        purpose: 'constant',
        meta,
        allEntities: effectiveAllEntities,
      }).allowed,
  );
  const constantLoreText = renderConstantLore(permittedConstantEntities, protagonistName);
  if (constantLoreText) staticSections.push(wrapXmlSection('constant_lore', constantLoreText));
  if (directorPreset.beforeHistoryText) {
    staticSections.push(wrapXmlSection('director_principles', directorPreset.beforeHistoryText));
  }
  const systemStatic = staticSections.join('\n\n');

  const textRules = mergeTextRules(getGlobalTextRules(), preset.textRules, meta.textRules);
  const lastTwoTurns = recentTurns
    .slice(-2)
    .map((t) => {
      const cleanProse = sanitizeProseForPrompt(t.proseText, textRules);
      return `[第${t.turnIndex}回]\n${t.userInput ? `玩家：${t.userInput}\n` : ''}正文尾声：${cleanProse.slice(-900)}`;
    })
    .join('\n\n---\n\n');

  const scheduleLines: string[] = [
    ...compiled.dueOpenLoops.map(
      (l) => `- [到期未决·第${l.triggerAfterDay}日] ${l.title}：${l.detail}`,
    ),
  ];

  const sanitizedSnippets = new Map<string, string[]>();
  for (const [tid, list] of compiled.proseSnippetsByTurnId.entries()) {
    sanitizedSnippets.set(
      tid,
      list.map((s) => sanitizeProseForPrompt(s, textRules)).filter((s) => s.trim()),
    );
  }
  const recalledText = formatRecalledMemoriesWithBudget(
    compiled.recalledMemories,
    48_000,
    sanitizedSnippets,
    undefined,
    { currentElapsedDays: state.world.elapsedDays, daysPerYear: meta.calendarConfig.daysPerYear },
  );

  const dirContextSections: string[] = [
    wrapXmlSection('live_directory', compiled.liveRosterText),
    wrapXmlSection('epistemic_firewall', compiled.epistemicMatrixText),
  ];
  if (compiled.customModulesText) {
    dirContextSections.push(wrapXmlSection('custom_modules', compiled.customModulesText));
  }
  if (compiled.storyDirectivesText) {
    dirContextSections.push(wrapXmlSection('story_directives', compiled.storyDirectivesText));
  }
  if (compiled.openLoopsText) {
    dirContextSections.push(wrapXmlSection('open_loops', compiled.openLoopsText));
  }
  if (compiled.relationsText) {
    dirContextSections.push(wrapXmlSection('active_relations', compiled.relationsText));
  }
  dirContextSections.push(
    wrapXmlSection(
      'entity_profiles',
      sanitizeProseForPrompt(compiled.liveEntitiesText, textRules) || '（无额外召回）',
    ),
  );
  if (recalledText) {
    dirContextSections.push(wrapXmlSection('recalled_history', recalledText));
  }
  if (scheduleLines.length > 0) {
    dirContextSections.push(wrapXmlSection('due_events', scheduleLines.join('\n')));
  }
  if (lastTwoTurns) {
    dirContextSections.push(wrapXmlSection('recent_turns', lastTwoTurns));
  }
  if (hasExplicitSkills || skillDecision.allowed) {
    dirContextSections.push(wrapXmlSection('skill_decision', JSON.stringify(skillDecision)));
  }
  dirContextSections.push(
    wrapXmlSection('overused_motifs', compiled.overusedMotifs.join('；') || '（无）'),
  );
  dirContextSections.push(
    wrapXmlSection('hot_perturbations', directorHotCombined || fallbackSeed),
  );
  dirContextSections.push(wrapXmlSection('director_packet', JSON.stringify(directorPacket)));
  if (actionIntent.directorNote?.trim()) {
    dirContextSections.push(
      wrapXmlSection(
        'ooc_director_note',
        `（最高风味指引！自然融入分镜安排，绝不可让角色在对话里说出纸条本身）\n${actionIntent.directorNote.trim()}`,
      ),
    );
  }
  if (actionIntent.pinnedDirectorNote?.trim()) {
    dirContextSections.push(
      wrapXmlSection('pinned_director_note', `（常驻导演基调，与本轮纸条分栏，绝不让角色说出）\n${actionIntent.pinnedDirectorNote.trim()}`),
    );
  }
  if (params.worldExtensionContextText?.trim()) {
    dirContextSections.push(
      wrapXmlSection('world_extension_context', params.worldExtensionContextText.trim()),
    );
  }

  const userPrompt = `${wrapXmlSection('turn_context', dirContextSections.join('\n\n'))}

${wrapXmlSection('player_action', actionIntent.text, { actor: state.protagonist.name.trim() || meta.protagonistName })}

请仅输出合法 JSON（不要 Markdown 围栏以外的任何废话），严格符合以下 Schema：
{
  "sceneSummary": "一句话概括本轮时空推进与核心戏剧冲突",
  "presentCharacters": ["本场实际在场角色名列表"],
  "beats": [
    {
      "act": 1,
      "goal": "第一小幕推进目标（具体事件与互动，不是抽象形容）",
      "tensionOrTwist": "本幕摩擦/意外/信息博弈点",
      "characterAgendas": ["角色A：此刻隐藏算计与立场", "角色B：此刻真实反应与底线"]
    },
    {
      "act": 2,
      "goal": "第二小幕升级或转场",
      "tensionOrTwist": "外部阻力或新变量介入",
      "characterAgendas": ["..."]
    },
    {
      "act": 3,
      "goal": "第三小幕收束与交权",
      "tensionOrTwist": "落子前的悬念/抉择压力",
      "characterAgendas": ["..."]
    }
  ],
  "antiComplianceNotes": ["明确哪些角色本轮绝不可盲从主角，应如何反驳或反制"],
  "safetyNails": ["本场必须严守的设定/知情隔离与禁用高频动作"],
  "handoffHook": "正文结尾在哪里刹住，把决定权/表态权交还给玩家",
  "targetMinChars": ${targetMinChars}
}`;

  try {
    const res = await callTextLlmJson<{
      sceneSummary?: string;
      presentCharacters?: string[];
      beats?: DirectorBeatSheet['beats'];
      antiComplianceNotes?: string[];
      safetyNails?: string[];
      handoffHook?: string;
      targetMinChars?: number;
    }>({
      endpoint: cfg.logic,
      system: [{ text: systemStatic, cache: true }],
      messages: [{ role: 'user', content: userPrompt }],
      effort: cfg.logic.effort,
      timeoutMs: cfg.logic.timeoutMs || 180_000,
      signal: params.signal,
    });

    const activeRegion = params.currentRegion ?? compiled.currentRegion;
    const allEntities = params.allEntities || [];

    const normalizedAntiNotes = normalizeStringArray(res.data.antiComplianceNotes).slice(0, 8);
    const normalizedSafetyNails = normalizeStringArray(res.data.safetyNails).slice(0, 12);
    const sceneSummary =
      typeof res.data.sceneSummary === 'string' && res.data.sceneSummary.trim()
        ? res.data.sceneSummary.trim().slice(0, 400)
        : '承接上回推进剧情';
    const handoffHook =
      typeof res.data.handoffHook === 'string' && res.data.handoffHook.trim()
        ? res.data.handoffHook.trim().slice(0, 400)
        : '在关键定策或表态前自然留钩交权给玩家';

    return {
      directorMode: 'deep',
      latencyMs: res.latencyMs,
      sheet: {
        generatedBy: 'deep_director',
        sceneSummary,
        presentCharacters: normalizeDeepDirectorPresentCharacters({
          rawList: res.data.presentCharacters,
          fallback: compiled.presentCharacterHints,
          state,
          currentRegion: activeRegion,
          meta,
          allEntities,
          canonicalizeName: params.canonicalizeName,
        }),
        beats: normalizeDirectorBeats(res.data.beats).slice(0, 5),
        skillDecision,
        triggeredOnceDirectiveIds: compiled.triggeredOnceDirectiveIds,
        resolvedDirectiveIds: compiled.preTurnResolvedDirectiveIds,
        antiComplianceNotes:
          normalizedAntiNotes.length > 0 ? normalizedAntiNotes : defaultAntiCompliance.slice(0, 8),
        safetyNails:
          normalizedSafetyNails.length > 0 ? normalizedSafetyNails : defaultSafetyNails.slice(0, 12),
        handoffHook,
        targetMinChars: clampDirectorTargetMinChars(
          res.data.targetMinChars,
          targetMinChars,
          targetMaxChars,
        ),
        directorPacket,
      },
    };
  } catch (err) {
    const degradedReason = err instanceof Error ? err.message : String(err);
    console.warn('[Pass1 Deep Director fallback to turbo]', degradedReason);
    return {
      directorMode: 'deep',
      latencyMs: 0,
      degraded: true,
      degradedReason,
      sheet: {
        generatedBy: 'turbo_deterministic',
        sceneSummary: `承接玩家行动推进（${state.world.eraDate} · ${state.world.location}）`,
        presentCharacters: compiled.presentCharacterHints,
        beats: directorPacket.cadence === 'dialogue' ? [] : [{
          act: 1,
          goal: directorPacket.guidance,
          tensionOrTwist: directorPacket.focusKey || '现实阻力与人物私心',
          characterAgendas: [],
        }],
        skillDecision,
        triggeredOnceDirectiveIds: compiled.triggeredOnceDirectiveIds,
        resolvedDirectiveIds: compiled.preTurnResolvedDirectiveIds,
        antiComplianceNotes: defaultAntiCompliance,
        safetyNails: defaultSafetyNails,
        handoffHook: '在关键抉择前留钩交权',
        targetMinChars,
        directorPacket,
      },
    };
  }
}
