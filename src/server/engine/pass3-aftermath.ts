import { extractContentBigrams } from '../../shared/calendar.js';
import { computeMemoryPartition } from '../../shared/memory-partition.js';
import { OPEN_LOOP_TENSION_LABELS, selectActiveOpenLoops } from '../../shared/open-loops.js';
import {
  DomainEventSchema,
  StoryArcCompassSchema,
  StorySparkSchema,
  type ActionIntent,
  type CustomMeterDef,
  type DirectorBeatSheet,
  type DomainEventPayload,
  type FloorMemoryAction,
  type FloorMemoryInfoTransfer,
  type FloorMemoryQuote,
  type FloorMemoryRecord,
  type GuardrailAlert,
  type LiveWorldState,
  type PipelineNotice,
  type PresetDocument,
  type StoredDomainEvent,
  type TurnOptionsItem,
  type TurnRecord,
  type WorldPackEntity,
  type WorldPackMeta,
  type TextTransformRule,
} from '../../shared/types.js';
import {
  countActiveCapabilities,
  hasAnyCondition,
  makeWorldEntityKey,
  resolveMeterDefault,
  resolveTargetCharBounds,
  resolveWorldCapabilities,
} from '../../shared/world-capabilities.js';
import { applyTextRules, mergeTextRules, sanitizeProseForPrompt } from '../../shared/text-rules.js';
import type { EngineEventBus } from '../plugins/event-bus.js';
import { interpolateProtagonistPlaceholders } from '../../shared/protagonist-placeholders.js';
import { getEngineConfig, getGlobalTextRules } from '../config.js';
import { getDomainEventLayer, type MemoryL2Volume, type SaveStore } from '../db/save-store.js';
import { callTextLlm, callTextLlmJson } from '../llm/text-llm.js';
import { embedSingle, getLastEmbeddingError } from '../llm/embedding.js';
import { callJevBatch, type JevQuestion } from '../llm/jev.js';
import type { PresetEngine } from '../preset/preset-engine.js';
import {
  evaluateActiveCustomModules,
  evaluateConditionSpec,
} from './context/condition-evaluator.js';
import { normalizeRegionName, resolveCurrentRegion, resolveStickyCurrentRegion } from './context/entity-gate.js';
import { formatLayer0SettledReceipt } from './context/user-state-validation.js';
import { getSaveRuntimeWorldPackMeta } from './opening-state.js';
import { filterWorldPackForScenario } from '../../shared/opening-state.js';
import { EntityCanonicalizer, WorldEntityCanonicalizer } from './entity-canonicalizer.js';
import {
  matchesStrongRelevance,
  type CompiledTurnContext,
  type StateRelevanceTerms,
} from './pass0-compiler.js';
import { projectWorldState } from './state-projector.js';

interface ChroniclerFloorMemoryRaw {
  summary?: string;
  arcTag?: string;
  presentEntities?: string[];
  mentionedEntities?: string[];
  locations?: string[];
  keyActions?: FloorMemoryAction[];
  exactQuotes?: FloorMemoryQuote[];
  commitments?: string[];
  infoTransfers?: FloorMemoryInfoTransfer[];
  notableDetails?: string[];
  privateNotes?: string;
}

interface ChroniclerOutput {
  floorMemory?: ChroniclerFloorMemoryRaw;
  l1Summary?: string;
  entitiesInvolved?: string[];
  keyQuote?: string;
  events: unknown[];
  nextOptions?: Array<{
    dimension?: string;
    label?: string;
    actionText?: string;
    hint?: string;
  }>;
  nextDirectorCue?: unknown;
}

export interface DirectorCueContext {
  cadence: 'novel' | 'dialogue';
  shouldPlanCue: boolean;
  recentHistory: Array<{ title: string; triggerSource?: string }>;
}

export interface DirectorCueProvider {
  id: 'pass3_bundled';
  promptSuffix: (context: DirectorCueContext) => string;
  parse: (raw: unknown, sourceTurnId: string) => DomainEventPayload | null;
}

export const pass3BundledCueProvider: DirectorCueProvider = {
  id: 'pass3_bundled',
  promptSuffix: (context) => `\n【导演 cue 规划】${context.cadence === 'dialogue' ? '短句对话态只规划轻量钩子，节奏至少间隔 6 轮。' : '长篇小说态可规划多轮局势，但避免连续硬插事件。'}\n规划细则：仅在确实要预埋新局势火花时填写 spark；当 pace="breathe" 时必须省略 spark。spotlightLoopIds 仅填当前仍处于 open/progressed 且与本 cue 强相关的 loopId。\n最近已用火花（禁止重复）：${context.recentHistory.map((item) => item.title).join('、') || '无'}`,
  parse: (raw, sourceTurnId) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const rec = raw as Record<string, unknown>;
    if (rec.pace !== 'zoom_in' && rec.pace !== 'advance' && rec.pace !== 'breathe' && rec.pace !== 'spark') return null;
    const shouldStripSpark = rec.pace === 'breathe';
    const spark = !shouldStripSpark && rec.spark !== undefined ? StorySparkSchema.safeParse(rec.spark) : undefined;
    if (!shouldStripSpark && rec.spark !== undefined && !spark?.success) return null;
    const parsed = DomainEventSchema.safeParse({
      type: 'DIRECTOR_CUE_RECORDED',
      sourceTurnId,
      pace: rec.pace,
      ...(spark?.success ? { spark: spark.data } : {}),
      ...(Array.isArray(rec.spotlightLoopIds) ? { spotlightLoopIds: rec.spotlightLoopIds.filter((id): id is string => typeof id === 'string').slice(0, 8) } : {}),
      ...(typeof rec.note === 'string' && rec.note.trim() ? { note: rec.note.trim().slice(0, 200) } : {}),
    });
    return parsed.success ? parsed.data : null;
  },
};

function isRetryableChroniclerParseError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  if (err.name === 'AbortError' || err.name === 'TimeoutError') return false;
  if (/HTTP 4\d\d|refusal|timeout|aborted/i.test(err.message)) return false;
  return err instanceof SyntaxError || /Failed to parse JSON/i.test(err.message);
}

export interface DroppedEventInfo {
  type: string;
  reason: string;
}

export interface SanitizeEventHint {
  protagonistName?: string;
  charCanonicalizer?: EntityCanonicalizer;
  weCanonicalizer?: WorldEntityCanonicalizer;
}

/**
 * 清洗 LLM 产出的原始 DomainEvent：剔除 null/undefined 可选字段、做常见字段别名兜底映射并温和转换数字字符串，
 * 彻底防止 Zod safeParse 因 null 或轻微键名偏移静默丢弃合法事件。
 */
export function sanitizeRawDomainEvent(
  raw: unknown,
  hint?: SanitizeEventHint,
): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rawType = String((raw as Record<string, unknown>).type || '');
  const numericFields = new Set(['daysDelta', 'phase', 'delta', 'setValue', 'triggerAfterDay', 'delayDays', 'count', 'countDelta']);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (v === null || v === undefined) continue;
    if (numericFields.has(k)) {
      if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) {
        out[k] = Number(v);
      } else if (typeof v === 'number' && Number.isFinite(v)) {
        out[k] = v;
      }
      continue;
    }
    const allowEmptyString =
      k === 'reason' || (rawType === 'PROTAGONIST_UPDATED' && k === 'currentFocus');
    if (typeof v === 'string' && v.trim() === '' && !allowEmptyString) continue;
    out[k] = v;
  }

  const t = String(out.type || '');
  const validLifeStatuses = new Set(['未登场', '活跃', '外放退场', '已故']);
  const validLoopKinds = new Set(['promise', 'appointment', 'clue', 'threat', 'secret_code', 'task']);
  const validLoopStatuses = new Set(['open', 'progressed', 'resolved', 'broken', 'abandoned']);
  const validTensionStages = new Set(['dormant', 'hinted', 'cracking', 'imminent']);
  const validFactVis = new Set(['private', 'local', 'public']);
  const validCseVis = new Set(['private', 'observable', 'expressed']);

  if (t === 'METER_CHANGED') {
    const rawTarget = typeof out.target === 'string' ? out.target.trim() : '';
    const rawScope = typeof out.scope === 'string' ? out.scope.trim() : undefined;
    if (!rawScope && rawTarget) {
      if (hint?.protagonistName && rawTarget === hint.protagonistName) {
        out.scope = 'protagonist';
      } else if (hint?.charCanonicalizer?.hasKnownCharacter(rawTarget)) {
        out.scope = 'character';
      } else if (hint?.weCanonicalizer?.hasKnownEntity('faction', rawTarget)) {
        out.scope = 'faction';
      } else {
        // 严禁在缺少 scope 且带非主角 target 时静默回退扣到主角槽位
        return null;
      }
    }
    const effScope = typeof out.scope === 'string' ? out.scope : 'protagonist';
    if (effScope !== 'protagonist') {
      delete out.health;
      delete out.rankTitle;
      delete out.currentFocus;
    }
    if (out.delta === undefined && out.setValue !== undefined) {
      out.delta = 0;
    }
  } else if (t === 'ENTITY_UPDATED' || t === 'ENTITY_DIED' || t === 'NPC_CREATED') {
    if (!out.name) out.name = out.entityName || out.character || out.characterName || out.entity || out.target;
    if (t === 'ENTITY_UPDATED') {
      if (typeof out.status === 'string' && !validLifeStatuses.has(out.status)) {
        if (!out.cseSituational) out.cseSituational = out.status;
        if (!out.delta) out.delta = out.status;
        delete out.status;
      }
      if (typeof out.cseVisibility === 'string' && !validCseVis.has(out.cseVisibility)) {
        out.cseVisibility = 'observable';
      }
      // 规范化多对象 stances[]；若 LLM 偶发输出旧 cseToward/cseStance 也自动折叠吸收
      const normalizedStances: Array<{
        toward: string;
        stance: string;
        visibility?: string;
        quote?: string;
      }> = [];
      if (Array.isArray(out.stances)) {
        for (const item of out.stances) {
          if (!item || typeof item !== 'object') continue;
          const rec = item as Record<string, unknown>;
          const toward = String(rec.toward || '').trim();
          const stance = String(rec.stance || '').trim();
          if (!toward || !stance) continue;
          const vis =
            typeof rec.visibility === 'string' && validCseVis.has(rec.visibility)
              ? rec.visibility
              : undefined;
          const quote = typeof rec.quote === 'string' && rec.quote.trim() ? rec.quote.trim() : undefined;
          normalizedStances.push({ toward, stance, ...(vis ? { visibility: vis } : {}), ...(quote ? { quote } : {}) });
        }
      }
      if (typeof out.cseToward === 'string' && typeof out.cseStance === 'string') {
        const toward = out.cseToward.trim();
        const stance = out.cseStance.trim();
        if (toward && stance && !normalizedStances.some((s) => s.toward === toward)) {
          normalizedStances.push({ toward, stance });
        }
      }
      delete out.cseToward;
      delete out.cseStance;
      if (normalizedStances.length > 0) {
        out.stances = normalizedStances;
      } else {
        delete out.stances;
      }
    }
    if (t === 'ENTITY_DIED' && !out.tombstone && out.name) {
      out.tombstone = `${out.name}（${out.cause || '已故'}）`;
    }
  } else if (t === 'OPEN_LOOP_UPSERTED') {
    if (!out.detail) {
      out.detail =
        out.description || out.content || out.title || out.name || out.summary || out.topic;
    }
    if (!out.title) {
      const detailFallback =
        typeof out.detail === 'string' ? out.detail.trim().slice(0, 32) : '';
      out.title = out.name || out.summary || out.topic || detailFallback;
    }
    if (!out.detail && out.title) out.detail = out.title;
    if (!out.loopId) out.loopId = `loop_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    if (typeof out.kind === 'string' && !validLoopKinds.has(out.kind)) out.kind = 'clue';
    if (typeof out.status === 'string' && !validLoopStatuses.has(out.status)) out.status = 'open';
    if (typeof out.tensionStage !== 'string' || !validTensionStages.has(out.tensionStage)) delete out.tensionStage;
  } else if (t === 'FACT_LEARNED') {
    if (!out.summary) out.summary = out.fact || out.content || out.detail || out.description;
    if (!out.factId) out.factId = `fact_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    if (typeof out.visibility === 'string' && !validFactVis.has(out.visibility)) out.visibility = 'local';
    if (typeof out.visibleClue === 'string') {
      const clue = out.visibleClue.trim().slice(0, 120);
      if (clue) out.visibleClue = clue;
      else delete out.visibleClue;
    } else {
      delete out.visibleClue;
    }
    if (Array.isArray(out.misconceptions)) {
      const validSources = new Set(['hearsay', 'rumor', 'inferred']);
      const cleaned = out.misconceptions.flatMap((item) => {
        if (!item || typeof item !== 'object') return [];
        const rec = item as Record<string, unknown>;
        const holder = typeof rec.holder === 'string' ? rec.holder.trim() : '';
        const belief = typeof rec.belief === 'string' ? rec.belief.trim().slice(0, 160) : '';
        if (!holder || !belief || (rec.source !== undefined && !validSources.has(String(rec.source)))) return [];
        return [{ holder, belief, ...(rec.source ? { source: rec.source as 'hearsay' | 'rumor' | 'inferred' } : {}) }];
      }).slice(0, 8);
      if (cleaned.length > 0) out.misconceptions = cleaned;
      else delete out.misconceptions;
    } else {
      delete out.misconceptions;
    }
  } else if (t === 'BUCKET_UPDATED') {
    if (!out.entryKey) out.entryKey = out.key || out.item || out.name || out.entry;
    if (!out.value && out.status) out.value = out.status;
  } else if (t === 'WORLD_ENTITY_UPSERTED') {
    if (!out.name) out.name = out.item || out.entityName || out.title || out.target;
    if (!out.summary) out.summary = out.description || out.detail || out.name;
    if (!out.owner && out.holder) out.owner = out.holder;
    delete out.item;
    delete out.description;
    delete out.holder;
  } else if (t === 'MODULE_UPDATED') {
    if (!out.moduleId) out.moduleId = out.module || out.id;
    if (!out.key) out.key = out.entryKey || out.name || out.field;
    if (!out.op) out.op = 'set';
  } else if (t === 'DIRECTIVE_STATE_CHANGED') {
    if (!out.directiveId) out.directiveId = out.id;
    if (out.status !== 'fired' && out.status !== 'resolved') out.status = 'resolved';
  } else if (t === 'STORY_ARC_UPDATED') {
    if (Array.isArray(out.completedMilestoneIds)) {
      const completedIds = Array.from(new Set(out.completedMilestoneIds
        .filter((id): id is string => typeof id === 'string')
        .map((id) => id.trim())
        .filter(Boolean))).slice(0, 20);
      if (completedIds.length === 0) delete out.completedMilestoneIds;
      else out.completedMilestoneIds = completedIds;
    } else {
      delete out.completedMilestoneIds;
    }
    if (out.arcCompass !== undefined && out.arcCompass !== null) {
      const parsedArc = StoryArcCompassSchema.safeParse(out.arcCompass);
      if (parsedArc.success) out.arcCompass = parsedArc.data;
      else delete out.arcCompass;
    }
  }
  return out;
}

async function runGuardrailCheck(params: {
  meta: WorldPackMeta;
  actionIntent: ActionIntent;
  directorSheet: DirectorBeatSheet;
  proseText: string;
  textRules?: TextTransformRule[];
  signal?: AbortSignal;
}): Promise<{ alerts: GuardrailAlert[]; error?: string }> {
  const { meta, actionIntent, directorSheet, proseText, textRules, signal } = params;
  const cleanProse = sanitizeProseForPrompt(proseText, textRules ?? getGlobalTextRules());
  const guardrailEnabled = meta.guardrailEnabled ?? meta.guardrailRules.length > 0;
  if (!guardrailEnabled || !meta.guardrailRules.length || cleanProse.length < 40) return { alerts: [] };

  const trimmedProse =
    cleanProse.length > 6000
      ? `${cleanProse.slice(0, 3600)}\n…\n${cleanProse.slice(-2200)}`
      : cleanProse;

  const skillAuthText = directorSheet.skillDecision.allowed
    ? `是（已授权发动【${directorSheet.skillDecision.skillLabel || directorSheet.skillDecision.skillId}】，消耗 ${directorSheet.skillDecision.cost}）`
    : '否（未授权，禁止擅自触发付费技能或扣除受保护资源）';

  const state = [
    '【护栏质检任务】审查最新一轮小说正文是否触犯以下红线：',
    `【本轮是否已授权付费技能：${skillAuthText}】`,
    `【玩家本轮输入】\n${actionIntent.text.slice(-600)}`,
    `【AI 本轮小说正文】\n${trimmedProse}`,
  ].join('\n');

  const questions: Record<string, JevQuestion> = {};
  for (const r of meta.guardrailRules) {
    questions[r.key] = { type: 'noul', instructions: r.instructions };
  }

  const resp = await callJevBatch(state, questions, {
    timeoutMs: getEngineConfig().jev.timeoutMs || 20_000,
    maxRetries: 1,
    signal,
  });
  if (!resp.ok) {
    return { alerts: [], error: resp.error || '护栏质检服务调用失败' };
  }

  const alerts: GuardrailAlert[] = [];
  for (const r of meta.guardrailRules) {
    const score = Number(resp.answers[r.key]?.noul ?? 0);
    if (score >= 0.82) {
      alerts.push({
        key: r.key,
        label: r.label,
        score: Number(score.toFixed(3)),
        severity: r.severity,
      });
    }
  }
  return { alerts };
}

/**
 * 构造 Pass 3 场记所见的确定性状态快照（供 runChroniclerAndOptions 与回归测试共用）
 */
export function buildChroniclerPromptInputs(params: {
  meta: WorldPackMeta;
  state: LiveWorldState;
  actionIntent: ActionIntent;
  directorSheet: DirectorBeatSheet;
  proseText: string;
  presentHints: string[];
  recalledMemoryEntities?: string[];
  stateRelevanceTerms?: StateRelevanceTerms;
}) {
  const {
    meta,
    state,
    actionIntent,
    directorSheet,
    proseText,
    presentHints,
    recalledMemoryEntities = [],
    stateRelevanceTerms,
  } = params;
  const caps = resolveWorldCapabilities(meta);
  const formatMeterDef = (m: CustomMeterDef) =>
    `${m.key}(${m.label}${m.min !== undefined || m.max !== undefined ? `,${m.min ?? 0}~${m.max ?? '∞'}` : ''}${
      m.allowChroniclerDecrease === false ? ',禁止负数delta或向下setValue' : ''
    }${m.maxIncreasePerTurn !== undefined ? `,单轮增≤${m.maxIncreasePerTurn}` : ''}${
      m.maxDecreasePerTurn !== undefined ? `,单轮减≤${m.maxDecreasePerTurn}` : ''
    })`;
  const meterSchemaDoc = caps.protagonistMetrics ? meta.meters.map(formatMeterDef).join('、') : '';
  const charMeterSchemaDoc = caps.characterMetrics
    ? (meta.characterMetrics || []).map(formatMeterDef).join('、')
    : '';
  const factionMeterSchemaDoc = caps.factionMetrics
    ? (meta.factionMetrics || []).map(formatMeterDef).join('、')
    : '';
  const bucketSchemaDoc = meta.buckets.map((b) => `${b.key}（${b.label}）`).join('、');
  // #1 视野对齐：统一走 selectActiveOpenLoops 80 条窗（保活全部到期伏笔），确保早期伏笔闭环时可见原 loopId
  const activeLoopsDigest = selectActiveOpenLoops(
    state.openLoops,
    state.world.elapsedDays,
    80,
  )
    .active.map(
      (l) =>
        `${l.loopId}:${l.title}[${l.status}${l.tensionStage ? `·${OPEN_LOOP_TENSION_LABELS[l.tensionStage]}` : ''}${l.triggerAfterDay !== undefined ? `·预计第${l.triggerAfterDay}日` : ''}]`,
    )
    .join('；');

  // 补齐场记视力：合并写作前预测 + 本轮记忆召回实体 + 0ms 扫描正文/玩家输入实际出场角色（解决新推门角色盲覆写）
  const proseScanSurface = `${actionIntent.text}\n${proseText}`;
  const proseMatchedChars = Object.keys(state.characters).filter((name) => name && proseScanSurface.includes(name));
  const focusCharNames = Array.from(
    new Set(
      [
        ...presentHints,
        ...(directorSheet.presentCharacters || []),
        ...recalledMemoryEntities,
        ...proseMatchedChars,
      ].filter((n) => n && state.characters[n]),
    ),
  ).slice(0, 24);
  const presentCseSnap = focusCharNames
    .map((name) => {
      const c = state.characters[name];
      const stances = Object.values(c.directedStances || {})
        .slice(0, 8)
        .map((s) => `对${s.toward}[${s.visibility}]:${s.stance}`)
        .join('；');
      const locTag = c.location
        ? `｜所在：${c.location}${caps.regions && c.region ? `(${c.region})` : ''}`
        : caps.regions && c.region
          ? `｜大区：${c.region}`
          : '';
      const metricTag =
        caps.characterMetrics && (meta.characterMetrics?.length ?? 0) > 0
          ? `｜指标:[${(meta.characterMetrics || [])
              .map((m) => `${m.key}=${c.metrics?.[m.key] ?? resolveMeterDefault(m)}`)
              .join(',')}]`
          : '';
      return `- ${name}（${c.status}｜${c.role}${locTag}${metricTag}）：Core=${c.cse?.core || ''}｜Adaptive=${c.cse?.adaptive || ''}｜Situational=${c.cse?.situational || ''}${stances ? `｜单向态度：${stances}` : ''}`;
    })
    .join('\n');

  // 世界实体快照（≤ 40 条，按正文命中/主角持有/生效规则排序，保证长程场记对现有道具/地点/势力/规则可见）
  const worldEntitiesSnap = caps.worldEntitiesEnabled
    ? Object.values(state.worldEntities || {})
        .filter((we) => caps.worldEntityKinds.has(we.kind))
        .map((we, idx) => {
          let score = 0;
          if (we.name && proseScanSurface.includes(we.name)) score += 6;
          if (we.kind === 'item' && we.owner === state.protagonist.name && we.status === 'active') score += 4;
          if (we.kind === 'rule' && we.status === 'active') score += 3;
          if (we.status === 'active') score += 1;
          return { we, idx, score };
        })
        .sort((a, b) => b.score - a.score || b.idx - a.idx)
        .slice(0, 40)
        .map(({ we }) => {
          const tags: string[] = [we.kind, we.status];
          if (caps.regions && we.region) tags.push(`域:${we.region}`);
          if (we.owner) tags.push(`属:${we.owner}`);
          if (we.count !== undefined) tags.push(`×${we.count}`);
          if (we.kind === 'faction' && caps.factionMetrics && meta.factionMetrics?.length) {
            tags.push(
              ...meta.factionMetrics.map((m) => `${m.key}=${we.metrics?.[m.key] ?? resolveMeterDefault(m)}`),
            );
          }
          return `- [${tags.join('|')}] ${we.name}：${we.summary}`;
        })
        .join('\n')
    : '';

  // #1 视野对齐：全量纳入 private + 按人名/强相关词/高阈值正文扫描补齐 local(<=80) 与 public(top-12)，防重复造 ID
  const proseBigrams = new Set(extractContentBigrams(proseScanSurface, 260));
  const scoreFactForChronicler = (summary: string, knownBy: string[]): number => {
    let sc = 0;
    if (focusCharNames.some((n) => knownBy.includes(n) || summary.includes(n))) sc += 4;
    if (matchesStrongRelevance(summary, stateRelevanceTerms).matched) sc += 3;
    if (proseBigrams.size > 0) {
      let overlap = 0;
      for (const bg of extractContentBigrams(summary, 48)) {
        if (proseBigrams.has(bg)) {
          overlap += 1;
          if (overlap >= 3) break;
        }
      }
      if (overlap >= 3) sc += 2;
    }
    return sc;
  };

  const privateFacts = state.epistemicFacts.filter((f) => f.visibility === 'private');
  const localFacts = state.epistemicFacts.filter((f) => f.visibility === 'local');
  const scoredLocal = localFacts.map((f, idx) => ({
    fact: f,
    idx,
    score: scoreFactForChronicler(f.summary, f.knownBy),
  }));
  const matchedLocal = scoredLocal
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || b.idx - a.idx)
    .slice(0, 80);
  const matchedLocalIds = new Set(matchedLocal.map((x) => x.fact.factId));
  const remainBudget = Math.max(0, 80 - matchedLocal.length);
  const tailLocal =
    remainBudget > 0
      ? scoredLocal.filter((x) => !matchedLocalIds.has(x.fact.factId)).slice(-remainBudget)
      : [];
  const selectedLocal = [...matchedLocal, ...tailLocal]
    .sort((a, b) => a.idx - b.idx)
    .map((x) => x.fact);

  const publicFacts = state.epistemicFacts.filter((f) => f.visibility === 'public');
  const scoredPublic = publicFacts.map((f, idx) => ({
    fact: f,
    idx,
    score: scoreFactForChronicler(f.summary, f.knownBy),
  }));
  const matchedPublic = scoredPublic
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || b.idx - a.idx)
    .slice(0, 12);
  const matchedPubIds = new Set(matchedPublic.map((x) => x.fact.factId));
  const pubTailNeeded = Math.max(0, 6 - matchedPublic.length);
  const tailPublic =
    pubTailNeeded > 0
      ? scoredPublic.filter((x) => !matchedPubIds.has(x.fact.factId)).slice(-pubTailNeeded)
      : [];
  const selectedPublic = [...matchedPublic, ...tailPublic]
    .sort((a, b) => a.idx - b.idx)
    .map((x) => x.fact);

  const relevantFacts = [...privateFacts, ...selectedLocal, ...selectedPublic];
  const factsSnap = relevantFacts
    .map(
      (f) =>
        `- ${f.factId} [${f.visibility}] 已知:[${f.knownBy.length > 0 ? f.knownBy.join('、') : f.visibility === 'public' ? '公开' : ''}]：${f.summary}${f.visibleClue ? `｜物证:${f.visibleClue}` : ''}${f.misconceptions?.length ? `｜误解:${f.misconceptions.map((m) => `${m.holder}=${m.belief}`).join('；')}` : ''}`,
    )
    .join('\n');

  return {
    meterSchemaDoc,
    charMeterSchemaDoc,
    factionMeterSchemaDoc,
    bucketSchemaDoc,
    activeLoopsDigest,
    focusCharNames,
    presentCseSnap,
    worldEntitiesSnap,
    factsSnap,
  };
}

export async function runChroniclerAndOptions(params: {
  meta: WorldPackMeta;
  allEntities?: WorldPackEntity[];
  currentRegion?: string;
  preset: PresetDocument;
  presetEngine: PresetEngine;
  state: LiveWorldState;
  actionIntent: ActionIntent;
  directorSheet: DirectorBeatSheet;
  proseText: string;
  presentHints: string[];
  recalledMemoryEntities?: string[];
  recentArcTags: string[];
  textRules?: TextTransformRule[];
  currentMeters?: Record<string, number>;
  stateRelevanceTerms?: StateRelevanceTerms;
  layer0SettledText?: string;
  directorCueContext?: DirectorCueContext;
  sourceTurnId?: string;
  deps?: { callAnthropicJson?: typeof callTextLlmJson; directorCueProvider?: DirectorCueProvider };
  shouldContinue?: () => boolean;
  signal?: AbortSignal;
}): Promise<{
  floorMemory: {
    summary: string;
    arcTag?: string;
    presentEntities: string[];
    mentionedEntities: string[];
    locations: string[];
    keyActions: FloorMemoryAction[];
    exactQuotes: FloorMemoryQuote[];
    commitments: string[];
    infoTransfers: FloorMemoryInfoTransfer[];
    notableDetails: string[];
    privateNotes?: string;
  };
  events: DomainEventPayload[];
  droppedEvents: DroppedEventInfo[];
  options: TurnOptionsItem[];
  degraded?: boolean;
  degradedReason?: string;
  usedFallback: boolean;
}> {
  const cfg = getEngineConfig();
  const callJsonFn = params.deps?.callAnthropicJson ?? callTextLlmJson;
  const cueProvider = params.deps?.directorCueProvider ?? pass3BundledCueProvider;
  const {
    meta,
    allEntities = [],
    currentRegion = '',
    preset,
    presetEngine,
    state,
    actionIntent,
    directorSheet,
    proseText,
    presentHints,
    recalledMemoryEntities = [],
    recentArcTags,
    textRules,
    currentMeters,
    stateRelevanceTerms,
    layer0SettledText,
    signal,
  } = params;
  const protagonistName = state.protagonist.name.trim() || meta.protagonistName;
  const caps = resolveWorldCapabilities(meta);
  const charCanonicalizer = new EntityCanonicalizer({ entities: allEntities, state });
  const weCanonicalizer = new WorldEntityCanonicalizer({ entities: allEntities, state });
  const cleanProseText = sanitizeProseForPrompt(proseText, textRules ?? getGlobalTextRules());
  const presetVars = { protagonist: protagonistName };
  const optionsPreset = presetEngine.compileForAgent(preset, 'options', presetVars);
  const dims = ['积极破局', '情感互动', '暗中探查', '借势应对', '稳健蓄力'];

  const protectedProtMeters = new Map<string, CustomMeterDef>(
    meta.meters.filter((m) => m.allowChroniclerDecrease === false).map((m) => [m.key, m]),
  );
  const protectedCharMeters = new Map<string, CustomMeterDef>(
    (meta.characterMetrics || []).filter((m) => m.allowChroniclerDecrease === false).map((m) => [m.key, m]),
  );
  const protectedFactionMeters = new Map<string, CustomMeterDef>(
    (meta.factionMetrics || []).filter((m) => m.allowChroniclerDecrease === false).map((m) => [m.key, m]),
  );

  const {
    meterSchemaDoc,
    charMeterSchemaDoc,
    factionMeterSchemaDoc,
    bucketSchemaDoc,
    activeLoopsDigest,
    presentCseSnap,
    worldEntitiesSnap,
    factsSnap,
  } = buildChroniclerPromptInputs({
    meta,
    state,
    actionIntent,
    directorSheet,
    proseText: cleanProseText,
    presentHints,
    recalledMemoryEntities,
    stateRelevanceTerms,
  });

  const optionsIntro = `\n三、**5 个差异化行动选项 nextOptions**（供玩家下一轮点选，参考维度：${dims.join('、')}）。`;
  const optionsSchemaBlock = `,\n  "nextOptions": [\n    { "dimension": "${dims[0]}", "label": "8-15字标题", "actionText": "按<options_guidance>要求生成正文对应人称行动(不擅自触发扣分付费技能)", "hint": "可选，≤30字走向或风险提示" }\n  ]`;
  const optionsTailHint = '，nextOptions 输出 5 个不同维度的精选行动选项。';
  const cueSchemaBlock = params.directorCueContext?.shouldPlanCue
    ? `,\n  "nextDirectorCue": { "pace":"zoom_in|advance|breathe|spark", "spark":{ "id":"spark_xxx", "source":"context_director", "title":"短标题", "triggerSource":"open_loop|npc_agenda|epistemic|world|custom", "setup":"具体局势", "occupyTurns":2, "severity":"ordinary|major", "reincorporates":["旧细节"], "blind":false }, "spotlightLoopIds":["loop_xxx"], "note":"可选" }`
    : '';
  const cuePrompt = params.directorCueContext?.shouldPlanCue ? cueProvider.promptSuffix(params.directorCueContext) : '';

  const meterRulesSummary = [
    meterSchemaDoc ? `主角指标:[${meterSchemaDoc}]` : '',
    charMeterSchemaDoc ? `角色指标(scope="character",必填target):[${charMeterSchemaDoc}]` : '',
    factionMeterSchemaDoc ? `势力指标(scope="faction",必填target):[${factionMeterSchemaDoc}]` : '',
  ]
    .filter(Boolean)
    .join('；');

  const clockFieldsSpec = [
    caps.calendarAging
      ? '"daysDelta":整数, "newYearCrossed":布尔, "eraDate"?'
      : '"daysDelta":0, "newYearCrossed":false, "eraDate"?:"可选自由日期或倒计时标签"',
    '"location"?',
    caps.regions ? '"region"?' : '',
    '"weather"?',
    caps.storyPhases ? '"phase"?' : '',
    caps.referenceTimeline ? '"scriptState"?' : '',
  ]
    .filter(Boolean)
    .join(', ');

  const meterScopesList = [
    caps.protagonistMetrics ? '"protagonist"' : '',
    caps.characterMetrics ? '"character"' : '',
    caps.factionMetrics ? '"faction"' : '',
  ]
    .filter(Boolean)
    .join('|');
  const anyMetricsEnabled = caps.protagonistMetrics || caps.characterMetrics || caps.factionMetrics;
  const worldEntityKindsSpec = [...caps.worldEntityKinds].join('|');
  const hasCustomModules = (meta.customModules?.length ?? 0) > 0;

  const eventSpecs: string[] = [
    `- CLOCK_ADVANCED: { "type":"CLOCK_ADVANCED", ${clockFieldsSpec} }`,
    ...(anyMetricsEnabled
      ? [
          `- METER_CHANGED: { "type":"METER_CHANGED", "scope":"${meterScopesList}", ${
            caps.characterMetrics || caps.factionMetrics ? '"target"?:"角色或势力规范名(character/faction必填)", ' : ''
          }"meterKey":"槽键", "delta":数值, "setValue"?, "reason":"说明" }`,
        ]
      : []),
    '- PROTAGONIST_UPDATED: { "type":"PROTAGONIST_UPDATED", "health"?, "rankTitle"?, "currentFocus"?:"当下紧迫焦点(原焦点已完成/过时且无新焦点时传空串 \\"\\" 清空)" }',
    `- ENTITY_UPDATED: { "type":"ENTITY_UPDATED", "name":"人物规范名", "status"?:"未登场|活跃|外放退场|已故", "role"?, "attitude"?, "delta"?, "location"?:"当前地点"${
      caps.regions ? ', "region"?:"所属大区/副本"' : ''
    }${
      caps.calendarAging ? ', "title"?, "children"?' : ''
    }, "cseCore"?, "cseAdaptive"?:"仅自身长期底色(增量合并)", "cseSituational"?:"当下临场情绪", "stances"?:[{ "toward":"目标人物规范名", "stance":"单向态度描述", "visibility"?:"private|observable|expressed", "quote"?:"原话" }], "cseVisibility"?:"private|observable|expressed", "cseQuote"? }`,
    '- ENTITY_DIED: { "type":"ENTITY_DIED", "name":"人物规范名", "tombstone":"姓名（死因）", "cause"? }',
    `- NPC_CREATED: { "type":"NPC_CREATED", "name":"人物名", "tier":"minor|promoted", "role":"身份", "attitude"?, "delta"?, "location"?${
      caps.regions ? ', "region"?' : ''
    } }`,
    `- BUCKET_UPDATED: { "type":"BUCKET_UPDATED", "bucketKey":"桶键", "entryKey":"条目名", "value":"内容"${
      caps.referenceTimeline ? ', "deviationNote"?' : ''
    } }`,
    ...(caps.worldEntitiesEnabled && worldEntityKindsSpec
      ? [
          `- WORLD_ENTITY_UPSERTED: { "type":"WORLD_ENTITY_UPSERTED", "kind":"${worldEntityKindsSpec}", "name":"实体规范名", "status"?:"active|destroyed|consumed|lost|sealed|archived"${
            caps.regions ? ', "region"?:"大区/副本名(rule通用可略)"' : ''
          }, "owner"?:"归属人物名", "count"?:整数, "tag"?, "summary":"12-60字最新摘要", "detail"?:"细则" }`,
        ]
      : []),
    '- OPEN_LOOP_UPSERTED: { "type":"OPEN_LOOP_UPSERTED", "loopId":"loop_xxx", "kind":"promise|appointment|clue|threat|secret_code|task", "title":"简短标题", "detail":"详情", "owner"?, "counterparty"?, "dueHint"?, "triggerAfterDay"?:整数, "exactQuote"?, "status":"open|progressed|resolved|broken|abandoned", "tensionStage"?:"dormant|hinted|cracking|imminent", "resolutionNote"? }',
    '- FACT_LEARNED: { "type":"FACT_LEARNED", "factId":"fact_xxx", "summary":"事实概要", "visibility":"private|local|public", "knownBy":["规范名"], "quote"?, "visibleClue"?:"≤120字客观物理痕迹", "misconceptions"?:[{ "holder":"规范名", "belief":"≤160字误解", "source"?:"hearsay|rumor|inferred" }] }',
    ...(state.director?.arcCompass
      ? ['- STORY_ARC_UPDATED: { "type":"STORY_ARC_UPDATED", "completedMilestoneIds":["已完成里程碑id"] }（场记仅可单向标记完成，严禁新建、清空或改写篇章指南针）']
      : []),
  ];

  const optionsGuidance = optionsPreset
    ? [optionsPreset.beforeHistoryText, optionsPreset.afterHistoryText, optionsPreset.postActionText]
        .filter(Boolean)
        .join('\n\n')
    : '';

  const system = `你是「造梦工坊」的【精密场记、证据化记忆编修官与下一步选项策划师（Pass 3 Chronicler）】。
请从刚刚生成的本轮小说正文中，一次输出合法严格的纯 JSON，包含以下部分：
一、**完整证据化 FloorMemory 档案卡**（含可选 \`arcTag\` 跨轮事件弧短标签，供千轮后精准回溯原话、行动、承诺与事件因果链）；
二、**严格符合 Schema 的 DomainEvent 数组**（供状态树、CSE 三层人物状态与未决事项表确定性重放）；${optionsIntro}

【核心铁律（防脏库、防人物分裂、防 JSON 报错、保千轮记忆）】
1. **严格 JSON 语法**：禁止输出任何注释（不要写 //），所有字符串值内部引用对白一律使用中文弯引号“”或「」，严禁在字符串内部出现未转义的英文双引号！
2. **严格使用规范名**：优先复用「已有档案人物」与现有世界实体中的规范全名，严禁把已知角色/道具/势力改写成别称导致分裂；只记录正文里真实发生的变化，未变动的人物或账本绝不要重复发事件。
3. **受保护数值槽防越权**：${meterRulesSummary ? `可用指标：${meterRulesSummary}` : '当前世界无声明数值指标'}。标注禁止负数 delta 的槽位，严禁输出负数 delta 或向下 \`setValue\`；非主角指标必须填写精确 \`scope\` 与 \`target\`！${meta.narrativeGuidance.chroniclerExtraRules ? `补充：${interpolateProtagonistPlaceholders(meta.narrativeGuidance.chroniclerExtraRules, protagonistName)}` : ''}
4. **CSE 三层职责分离与增量更新（严禁盲覆写）**：对照下方人物当前 CSE 快照，\`cseAdaptive\` **仅记录人物自身的长期底色/创伤/格局目标转变**（请在原有 \`Adaptive\` 基础上做增量精炼合并 ≤120 字，切勿遗失旧底色）；**凡对特定他人的信任/防备/好恶态度一律写入 \`stances\` 数组**（支持同事件多对象，严禁塞进 \`cseAdaptive\`）；\`ENTITY_UPDATED.location\`${caps.regions ? ' / `region`' : ''} 仅用于本轮实际发生物理移动或明确随主角同行到新地点的人物，严禁把留守原地的旁观者或仅被提及者批量改写到主角新地点。稳固的 \`cseCore\` 若无重大颠覆请勿改动。
5. **独立承诺与未决事项（OPEN_LOOP_UPSERTED）与事件弧（arcTag）**：新承诺/约定/暗号/伏笔/威胁发 \`open\`（仅记录真正独立的未决事项，单回新增通常不超过 3 条，同主题细分变化合并至已有 \`loopId\`）${caps.calendarAging ? '（若有明确未来触发天数可填 `triggerAfterDay = 当前已历天数 + 延迟天数`）' : ''}；已有事项进展或完结务必沿用原 \`loopId\` 发 \`progressed/resolved/broken\`。若本回属于某条连续多轮事件线，请为 \`floorMemory.arcTag\` 复用或起一个 4–10 字简短事件弧标签，纯日常过渡留空串。
6. **严禁凭空生造远方危机**：仅当正文真实触发或玩家主动打听外部风声时，才在已有未决线索中推进合理进展。
7. **野生 NPC 两级漏斗 & 永久墓碑**：一次性路人 \`NPC_CREATED(tier:"minor")\`；重要同行或收编角色 \`tier:"promoted"\`；死亡必发 \`ENTITY_DIED\`。
8. **知情隔离（FACT_LEARNED）与精确时空推进**：对照下方已有 \`epistemicFacts\`，若某条秘密被新角色知晓请**复用原 \`factId\`** 追加知情者，绝不重复造 ID；私密认知 \`visibility:"private"\`（仅当只有主角一人知晓时可用，\`knownBy=["${protagonistName}"]\`）；仅真实${caps.calendarAging ? '跨日/' : ''}换地/变天发 \`CLOCK_ADVANCED\`——只要主角或当前场景发生换地${caps.regions ? '/跨区' : ''}（即使 \`daysDelta === 0\`），必须发 \`CLOCK_ADVANCED\` 写入新 \`location\`${caps.regions ? ' 与规范 `region`' : ''}，严禁只改人物坐标而漏掉 \`CLOCK_ADVANCED\`。

9. **物理在场 0 号铁律**：回忆、书信、通话或口头提及的人物一律只进 \`mentionedEntities\`，绝不进 \`presentEntities\`；只有此刻真实同处现场、可直接观察或互动的人物才能记为在场。

10. **主角当下焦点同步（PROTAGONIST_UPDATED）**：对照快照中的 \`当前焦点\`；当该任务/约定已完成、破裂，或因跨日切景已过时失效时，必须发 \`PROTAGONIST_UPDATED\` 更新为新的当下紧迫焦点，或传 \`"currentFocus": ""\` 清空，避免旧焦点残留在后续回合。

【events 各类型精确字段规范（严格按字段名输出，未用可选字段直接省略勿写 null）】
${eventSpecs.join('\n')}${optionsGuidance ? `\n\n<options_guidance>\n${optionsGuidance.slice(0, 3000)}\n</options_guidance>` : ''}`;

  const metersSnap = caps.protagonistMetrics
    ? meta.meters
        .map((m) => `${m.label}(${m.key})=${state.protagonist.meters[m.key] ?? resolveMeterDefault(m)}${m.unit || ''}`)
        .join('｜')
    : '';

  const bucketSnap = meta.buckets
    .map((b) => {
      const entries = Object.entries(state.buckets[b.key] || {});
      return `${b.label}(${b.key}): ${entries.map(([k, v]) => `${k}=${v}`).join('；') || '空'}`;
    })
    .join('\n');

  // 动态注入当前激活 CustomModules（schema / fields / chroniclerRule / 实时状态）与无条件自核销的活跃 until_resolved 指令
  const activeModulesRes = hasCustomModules
    ? evaluateActiveCustomModules({
        meta,
        state,
        currentRegion,
        allEntities,
        charCanonicalizer,
        worldEntityCanonicalizer: weCanonicalizer,
      })
    : { activeModules: [], activeModuleIds: [], customModulesText: '' };

  const customModulesUserBlock =
    activeModulesRes.activeModules.length > 0
      ? `\n可用自定义状态模块（仅写入下方活跃模块；遵守 readonly/increase_only 权限）：\n- 事件规范 MODULE_UPDATED: { "type":"MODULE_UPDATED", "moduleId":"模块ID", "op":"set|delta|upsert|remove", "key":"字段/条目标题", "value"?:字符串或数值, "delta"?:数值, "detail"?, "tag"?, "count"?:整数 }\n${activeModulesRes.activeModules
          .map((mod) => {
            const live = state.modules?.[mod.id];
            const fieldsDoc = (mod.fields || [])
              .map(
                (f) =>
                  `${f.key}(${f.label}${f.chroniclerWrite && f.chroniclerWrite !== 'full' ? `:${f.chroniclerWrite}` : ''})`,
              )
              .join('、');
            const liveStr =
              live?.kind === 'kv_map'
                ? JSON.stringify(live.entries)
                : live?.kind === 'metric_map'
                  ? JSON.stringify(live.values)
                  : live?.kind === 'item_list'
                    ? JSON.stringify(live.items)
                    : '空';
            return `- moduleId="${mod.id}" [${mod.schema}] ${mod.label}${fieldsDoc ? `｜字段:[${fieldsDoc}]` : ''}${
              mod.chroniclerRule ? `｜场记规则:${interpolateProtagonistPlaceholders(mod.chroniclerRule, protagonistName)}` : ''
            }\n  当前值:${liveStr}`;
          })
          .join('\n')}`
      : '';

  const openDirectivesToResolve = caps.directives
    ? (meta.storyDirectives || []).filter((d) => {
        if (d.lifecycle !== 'until_resolved' || hasAnyCondition(d.resolvedCondition)) return false;
        const st = state.directiveStates?.[d.id]?.status;
        if (st === 'resolved') return false;
        if (st === 'fired') return true;
        return evaluateConditionSpec(d.condition, {
          state,
          currentRegion,
          meta,
          allEntities,
          charCanonicalizer,
          worldEntityCanonicalizer: weCanonicalizer,
        }).matched;
      })
    : [];

  const directivesUserBlock =
    openDirectivesToResolve.length > 0
      ? `\n当前待核销剧情指令（仅当正文已明确完成/终结该阶段目标时发 DIRECTIVE_STATE_CHANGED(status:"resolved")）：\n- 事件规范 DIRECTIVE_STATE_CHANGED: { "type":"DIRECTIVE_STATE_CHANGED", "directiveId":"指令ID", "status":"resolved", "note"?:"完结说明" }\n${openDirectivesToResolve
          .map((d) => `- directiveId="${d.id}" 【${interpolateProtagonistPlaceholders(d.title, protagonistName)}】：${interpolateProtagonistPlaceholders(d.instruction, protagonistName)}`)
          .join('\n')}`
      : '';

  const arcCompass = state.director?.arcCompass;
  const arcUserBlock = arcCompass
    ? `\n【篇章指南针里程碑对照】${arcCompass.title}｜目标：${arcCompass.goal}\n${arcCompass.milestones.map((milestone) => `- [${milestone.done ? '√' : ' '}] ${milestone.id} ${milestone.text}`).join('\n')}\n仅当正文明确完成对应里程碑时，输出 STORY_ARC_UPDATED.completedMilestoneIds；不得改写目标、瓶颈或代价。`
    : '';

  const dueLoops = selectActiveOpenLoops(state.openLoops, state.world.elapsedDays, 80).due.slice(-8);
  const activeDirectives = caps.directives
    ? (meta.storyDirectives || []).filter((d) => {
        const status = state.directiveStates?.[d.id]?.status;
        if (status === 'resolved') return false;
        if (status === 'fired') return true;
        return d.lifecycle === 'persistent' && evaluateConditionSpec(d.condition, {
          state,
          currentRegion,
          meta,
          allEntities,
          charCanonicalizer,
          worldEntityCanonicalizer: weCanonicalizer,
        }).matched;
      })
    : [];
  const optionsStoryContext = [
    dueLoops.length > 0
      ? `到期伏笔：${dueLoops.map((loop) => `${loop.loopId} ${loop.title}${loop.tensionStage ? `[${OPEN_LOOP_TENSION_LABELS[loop.tensionStage]}]` : ''}（${loop.dueHint || loop.detail}）`).join('；')}`
      : '',
    activeDirectives.length > 0
      ? `活跃剧情指令：${activeDirectives.slice(0, 6).map((d) => `${d.id} ${d.title}：${d.instruction}`).join('；')}`
      : '',
  ].filter(Boolean).join('\n');

  const allowedEventTypesUnion = [
    'CLOCK_ADVANCED',
    ...(anyMetricsEnabled ? ['METER_CHANGED'] : []),
    'PROTAGONIST_UPDATED',
    'ENTITY_UPDATED',
    'ENTITY_DIED',
    'NPC_CREATED',
    'BUCKET_UPDATED',
    ...(caps.worldEntitiesEnabled && worldEntityKindsSpec ? ['WORLD_ENTITY_UPSERTED'] : []),
    ...(activeModulesRes.activeModules.length > 0 ? ['MODULE_UPDATED'] : []),
    ...(openDirectivesToResolve.length > 0 ? ['DIRECTIVE_STATE_CHANGED'] : []),
    'OPEN_LOOP_UPSERTED',
    'FACT_LEARNED',
    ...(arcCompass ? ['STORY_ARC_UPDATED'] : []),
  ].join('|');

  const headerTimeSeg = caps.calendarAging
    ? `${state.world.eraDate}（已历${state.world.elapsedYears}年/${state.world.elapsedDays}天）`
    : state.world.eraDate;
  const headerPhaseSeg = caps.storyPhases
    ? `｜阶段：${state.world.phase}${state.world.phaseName ? `（${state.world.phaseName}）` : ''}`
    : '';
  const headerRegionSeg = caps.regions && currentRegion ? `（大区：${currentRegion}）` : '';

  const capCount = countActiveCapabilities(meta);
  const eventHintUpper = capCount >= 4 ? 14 : capCount >= 2 ? 10 : 7;
  const hardEventCap = capCount >= 4 ? 36 : capCount >= 2 ? 30 : 24;

  const layer0SettledBlock = layer0SettledText?.trim()
    ? `\n\n<turn_layer0_settled>\n本回合已在系统层确定性结算以下状态变更（严禁重复扣发、回退阶段或再次发相同事件）：\n${layer0SettledText.trim()}\n</turn_layer0_settled>`
    : '';

  const registeredRegionsLine =
    caps.regions && (meta.regions?.length ?? 0) > 0
      ? `\n已注册大区（跨区迁移须使用规范大区名）：${meta.regions!.map((r) => r.name).join('、')}`
      : '';
  const protagonistLineParts = [
    `主角：${state.protagonist.name}`,
    state.protagonist.health ? `状态：${state.protagonist.health}` : '',
    state.protagonist.rankTitle ? `身份：${state.protagonist.rankTitle}` : '',
    metersSnap,
    `当前焦点：${state.protagonist.currentFocus || '（无）'}`,
  ].filter(Boolean);

  const user = `【本轮前的世界快照】
时空：${headerTimeSeg}｜地点：${state.world.location}${headerRegionSeg}｜天气：${state.world.weather}${headerPhaseSeg}${registeredRegionsLine}
${protagonistLineParts.join('｜')}
已有档案人物（规范主键）：${Object.keys(state.characters).join('、') || '暂无'}
近期活跃事件弧标签（arcTag，同事件线请优先复用）：${recentArcTags.join('、') || '暂无'}
已有未决事项（Open Loops）：${activeLoopsDigest || '无'}
在场/关联人物当前 CSE 快照：
${presentCseSnap || '（无特定在场人物快照）'}${
    caps.worldEntitiesEnabled
      ? `\n当前已知世界实体（place/faction/item/rule 规范名，更新请复用原名）：\n${worldEntitiesSnap || '（暂无）'}`
      : ''
  }
近期相关知情事实（已有 factId，变更知情名单请复用原 ID）：
${factsSnap || '（暂无）'}
可用账本桶 bucketKey：${bucketSchemaDoc || '无'}
当前账本：
${bucketSnap || '无'}${customModulesUserBlock}${directivesUserBlock}${arcUserBlock}${layer0SettledBlock}

【玩家本轮输入】
${actionIntent.text}

【本轮新生成的小说正文】
${cleanProseText.slice(0, 16000)}

${optionsStoryContext ? `【选项策划伏笔与指令】\n${optionsStoryContext}\n` : ''}${cuePrompt}

请仅输出严格合法的 JSON（无注释、无 Markdown 以外文字），结构如下：
{
  "floorMemory": {
    "summary": "200-350字高密度客观剧情摘要（不注水，仅作高纯度检索索引）",
    "arcTag": "4-10字连续事件弧短标签(纯日常留空串)",
    "presentEntities": ["在场人物规范名"],
    "mentionedEntities": ["被提及但未在场的人物、道具、规则或势力"],
    "locations": ["涉及地点"],
    "keyActions": [{ "actor": "施动者", "target": "对象", "action": "行动", "outcome": "须标明：已完成 / 尝试未果 / 被打断 / 仅口头打算，严禁把未遂写成已成" }],
    "exactQuotes": [{ "speaker": "说话人", "quote": "关键原话或承诺(用中文引号或无引号)", "context": "语境" }],
    "commitments": ["新立下的承诺、约定变更或悬念"],
    "infoTransfers": [{ "from": "告知者", "to": "听者", "content": "传递的信息" }],
    "notableDetails": ["外貌特征/物件暗记/精确数字/药性忌口/暗号细节/物理痕迹等易漏微锚点(无则空数组)"],
    "privateNotes": "私密算计或未宣之于口的底牌(涉及非主角私密请加「人物名：…」前缀；无则空串)"
  },
  "events": [
    { "type": "${allowedEventTypesUnion}" }
  ]${optionsSchemaBlock}${cueSchemaBlock}
}
注意：events 仅放本轮真实发生的 1-${eventHintUpper} 条有效事件（上限 ${hardEventCap} 条，不要输出占位符模板）${optionsTailHint}`;

  try {
    let res: Awaited<ReturnType<typeof callJsonFn<ChroniclerOutput>>>;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const attemptUser =
        attempt === 0
          ? user
          : `${user}\n\n【格式重试提醒】上一次输出 JSON 未完整闭合或解析失败。请保持 summary、events 与 nextOptions 精炼紧凑，确保输出完整闭合且严格合法的纯 JSON 对象。`;
      try {
        res = await callJsonFn<ChroniclerOutput>({
          endpoint: cfg.logic,
          system: [{ text: system, cache: true }],
          messages: [{ role: 'user', content: attemptUser }],
          effort: cfg.logic.effort,
          timeoutMs: cfg.logic.timeoutMs || 180_000,
          signal,
        });
        break;
      } catch (err) {
        const canRetry =
          attempt === 0 &&
          !signal?.aborted &&
          (params.shouldContinue ? params.shouldContinue() : true) &&
          isRetryableChroniclerParseError(err);
        if (!canRetry) throw err;
        console.warn('[Pass3 Chronicler parse retry]', err instanceof Error ? err.message : String(err));
      }
    }
    res = res!;

    const rawData: unknown = res.data;
    if (!rawData || typeof rawData !== 'object' || Array.isArray(rawData)) {
      throw new Error('场记顶层结果必须为非数组对象');
    }
    const data = rawData as ChroniclerOutput;
    const rawFloorMemory: unknown = data.floorMemory;
    if (!rawFloorMemory || typeof rawFloorMemory !== 'object' || Array.isArray(rawFloorMemory)) {
      throw new Error('场记 floorMemory 必须为非数组对象');
    }
    const rawSummary = (rawFloorMemory as Record<string, unknown>).summary;
    const validatedSummary = typeof rawSummary === 'string'
      ? sanitizeProseForPrompt(rawSummary, textRules).trim()
      : '';
    if (!validatedSummary) {
      throw new Error('场记 floorMemory.summary 经净化后必须为非空字符串');
    }
    if (!Array.isArray(data.events)) {
      throw new Error('场记 events 必须显式为数组');
    }

    const validEvents: DomainEventPayload[] = [];
    const droppedEvents: DroppedEventInfo[] = [];
    const allRawEvents = data.events;
    const rawEvents = allRawEvents.slice(0, hardEventCap);
    if (allRawEvents.length > hardEventCap) {
      droppedEvents.push({
        type: 'OVERFLOW',
        reason: `truncated_${allRawEvents.length - hardEventCap}_events_over_cap_${hardEventCap}`,
      });
    }
    const sanitizeHint: SanitizeEventHint = {
      protagonistName,
      charCanonicalizer,
      weCanonicalizer,
    };
    for (const rawEv of rawEvents) {
      const rawType =
        rawEv && typeof rawEv === 'object' && !Array.isArray(rawEv) && typeof (rawEv as Record<string, unknown>).type === 'string'
          ? String((rawEv as Record<string, unknown>).type)
          : 'unknown';
      if (rawType === 'DIRECTOR_PACING_STEPPED') {
        droppedEvents.push({ type: rawType, reason: 'system_rule_only_event' });
        continue;
      }
      if (rawType === 'DIRECTOR_CUE_RECORDED') {
        droppedEvents.push({ type: rawType, reason: 'use_nextDirectorCue_field' });
        continue;
      }
      const cleaned = sanitizeRawDomainEvent(rawEv, sanitizeHint);
      if (!cleaned) {
        droppedEvents.push({ type: rawType, reason: 'invalid_or_ambiguous_event_object' });
        continue;
      }
      const parsed = DomainEventSchema.safeParse(cleaned);
      if (!parsed.success) {
        const issueReason =
          parsed.error.issues.map((i) => `${i.path.join('.') || 'root'}:${i.message}`).join('; ') ||
          'schema_validation_failed';
        console.warn('[Pass3 dropped invalid event]', cleaned.type, parsed.error.issues[0]?.path, parsed.error.issues[0]?.message);
        droppedEvents.push({ type: String(cleaned.type || rawType), reason: issueReason });
        continue;
      }
      if (parsed.data.type === 'METER_CHANGED') {
        const scope = parsed.data.scope ?? 'protagonist';
        let def: CustomMeterDef | undefined;
        let curVal = 0;
        if (scope === 'protagonist') {
          def = protectedProtMeters.get(parsed.data.meterKey);
          if (def) {
            curVal = Number(
              currentMeters?.[parsed.data.meterKey] ??
                state.protagonist.meters[parsed.data.meterKey] ??
                resolveMeterDefault(def),
            );
          }
        } else if (scope === 'character') {
          def = protectedCharMeters.get(parsed.data.meterKey);
          if (def && parsed.data.target) {
            const cname = charCanonicalizer.canonicalizeName(parsed.data.target);
            curVal = Number(
              state.characters[cname]?.metrics?.[parsed.data.meterKey] ?? resolveMeterDefault(def),
            );
          }
        } else {
          def = protectedFactionMeters.get(parsed.data.meterKey);
          if (def && parsed.data.target) {
            const fname = weCanonicalizer.canonicalizeName('faction', parsed.data.target);
            curVal = Number(
              state.worldEntities?.[makeWorldEntityKey('faction', fname)]?.metrics?.[parsed.data.meterKey] ??
                resolveMeterDefault(def),
            );
          }
        }
        if (def) {
          if (parsed.data.delta < 0) parsed.data.delta = 0;
          if (parsed.data.setValue !== undefined) {
            if (!Number.isFinite(curVal) || parsed.data.setValue < curVal) {
              delete parsed.data.setValue;
            }
          }
        }
      }
      validEvents.push(parsed.data);
    }
    if (params.directorCueContext?.shouldPlanCue) {
      const cueEvent = cueProvider.parse(data.nextDirectorCue, params.sourceTurnId || 'pending');
      if (cueEvent) validEvents.push(cueEvent);
    }

    const fm = data.floorMemory || {};
    const summary = validatedSummary.slice(0, 4000);
    const arcTag = typeof fm.arcTag === 'string' && fm.arcTag.trim() ? fm.arcTag.trim().slice(0, 24) : undefined;
    const presentEntities = (
      Array.isArray(fm.presentEntities)
        ? fm.presentEntities.filter(Boolean)
        : Array.isArray(data.entitiesInvolved)
          ? data.entitiesInvolved.filter(Boolean)
          : directorSheet.presentCharacters
    ).slice(0, 24);
    const mentionedEntities = Array.isArray(fm.mentionedEntities) ? fm.mentionedEntities.filter(Boolean) : [];
    const locations =
      Array.isArray(fm.locations) && fm.locations.length > 0
        ? fm.locations.filter(Boolean)
        : [state.world.location];

    if (caps.regions && Array.isArray(data.floorMemory?.locations)) {
      const hasClockWithLocOrRegion = validEvents.some(
        (ev) =>
          ev.type === 'CLOCK_ADVANCED' &&
          (Boolean(ev.location?.trim()) || Boolean(ev.region?.trim())),
      );
      const rawExplicitLocs = data.floorMemory.locations
        .filter((loc): loc is string => typeof loc === 'string' && loc.trim().length > 0)
        .map((loc) => loc.trim());
      if (!hasClockWithLocOrRegion && rawExplicitLocs.length > 0) {
        const lastLoc = rawExplicitLocs[rawExplicitLocs.length - 1];
        const targetRegion = resolveCurrentRegion(lastLoc, meta, allEntities, state.worldEntities);
        if (targetRegion && targetRegion !== currentRegion) {
          const presentCanonSet = new Set(
            presentEntities
              .map((name) => charCanonicalizer.canonicalizeName(String(name)))
              .filter((name) => name && name !== protagonistName),
          );
          let matchedTargetCount = 0;
          let matchedCurrentCount = 0;
          for (const ev of validEvents) {
            if (ev.type !== 'ENTITY_UPDATED') continue;
            const charName = charCanonicalizer.canonicalizeName(ev.name);
            if (!presentCanonSet.has(charName)) continue;
            if (!ev.location?.trim() && !ev.region?.trim()) continue;
            const normExplicit = ev.region?.trim() ? normalizeRegionName(ev.region, meta) : '';
            const evRegion =
              (normExplicit && normExplicit !== '通用' ? normExplicit : '') ||
              (ev.location?.trim() ? resolveCurrentRegion(ev.location, meta, allEntities, state.worldEntities) : '');
            if (!evRegion) continue;
            if (evRegion === targetRegion) matchedTargetCount += 1;
            else if (currentRegion && evRegion === currentRegion) matchedCurrentCount += 1;
          }
          if (matchedTargetCount >= 1 && matchedCurrentCount === 0) {
            const existingClock = validEvents.find((ev) => ev.type === 'CLOCK_ADVANCED');
            if (existingClock && existingClock.type === 'CLOCK_ADVANCED') {
              existingClock.location = lastLoc;
              existingClock.region = targetRegion;
            } else {
              validEvents.unshift({
                type: 'CLOCK_ADVANCED',
                daysDelta: 0,
                newYearCrossed: false,
                location: lastLoc,
                region: targetRegion,
              });
            }
          }
        }
      }
    }
    const keyActions = Array.isArray(fm.keyActions)
      ? fm.keyActions
          .filter((a) => a && a.actor && a.action)
          .slice(0, 8)
          .map((a) => ({
            actor: String(a.actor),
            target: a.target ? String(a.target) : undefined,
            action: String(a.action),
            outcome: String(a.outcome || ''),
          }))
      : [];
    const exactQuotes: FloorMemoryQuote[] = Array.isArray(fm.exactQuotes)
      ? fm.exactQuotes
          .filter((q) => q && q.quote)
          .slice(0, 6)
          .map((q) => ({
            speaker: String(q.speaker || ''),
            quote: String(q.quote),
            context: String(q.context || ''),
          }))
      : data.keyQuote
        ? [{ speaker: '', quote: String(data.keyQuote), context: '关键原话' }]
        : [];
    const commitments = Array.isArray(fm.commitments) ? fm.commitments.filter(Boolean).slice(0, 8) : [];
    const infoTransfers = Array.isArray(fm.infoTransfers)
      ? fm.infoTransfers
          .filter((t) => t && t.from && t.to && t.content)
          .slice(0, 8)
          .map((t) => ({ from: String(t.from), to: String(t.to), content: String(t.content) }))
      : [];
    const notableDetails = Array.isArray(fm.notableDetails)
      ? fm.notableDetails.map((x) => String(x || '').trim()).filter(Boolean).slice(0, 10)
      : [];

    const options: TurnOptionsItem[] =
      Array.isArray(data.nextOptions)
        ? data.nextOptions
            .filter((o) => o && (o.actionText || o.label))
            .slice(0, 6)
            .map((o, idx) => ({
              id: `opt_${idx + 1}`,
              dimension: String(o.dimension || dims[idx % dims.length] || '行动'),
              label: String(o.label || `选项 ${idx + 1}`),
              actionText: String(o.actionText || o.label || ''),
              ...(typeof o.hint === 'string' && o.hint.trim() ? { hint: o.hint.trim().slice(0, 30) } : {}),
            }))
        : [];

    return {
      floorMemory: {
        summary,
        arcTag,
        presentEntities,
        mentionedEntities,
        locations,
        keyActions,
        exactQuotes,
        commitments,
        infoTransfers,
        notableDetails,
        privateNotes: fm.privateNotes?.trim() || undefined,
      },
      events: validEvents,
      droppedEvents,
      options,
      usedFallback: false,
      degraded: droppedEvents.length > 0,
      degradedReason: droppedEvents.length > 0
        ? droppedEvents.map((item) => `${item.type}(${item.reason})`).join('；')
        : undefined,
    };
  } catch (err) {
    const degradedReason = err instanceof Error ? err.message : String(err);
    console.warn('[Pass3 Chronicler fallback]', degradedReason);
    const cleanProse = cleanProseText.replace(/\s+/g, ' ').trim();
    const fallbackSummary = `[${state.world.eraDate}·${state.world.location}] 玩家：${actionIntent.text.trim().slice(0, 80)}｜正文摘录：${cleanProse.slice(0, 260)}`;
    return {
      degraded: true,
      degradedReason,
      floorMemory: {
        summary: fallbackSummary,
        presentEntities: directorSheet.presentCharacters,
        mentionedEntities: [],
        locations: [state.world.location],
        keyActions: [],
        exactQuotes: [],
        commitments: [],
        infoTransfers: [],
        notableDetails: [],
      },
      events: [],
      droppedEvents: [],
      options: [],
      usedFallback: true,
    };
  }
}

export const L2_VOLUME_COMPILER_SYSTEM_PROMPT =
  '你是长篇交互小说卷宗编修官。请将这一批历史回合的证据档案凝练为一份高信息密度、轻骨架的不可变阶段里程碑史纲（450–700字，事实密集可放宽至800字，不写流水账）。硬性要求：① 每条事件、关系转折、物品变动与未解伏笔都必须显式标注 [第N回] 出处锚点（含 [第0回] 开场锚点）；② 同一承诺、同一约定、同一数值多次变动时必须保留演变轨迹（旧 → 新）；③ 关键承诺、暗号与拒绝必须保留简短逐字原话；④ 一次性景物不得升级为永久设定，严禁编造或复活已剔除的回合；⑤ 按【剧情与转折】/【人物与关系变动】/【关键物品与规则变动】/【未解伏笔与约定】四节紧凑输出，空节省略。仅输出严格 JSON: { "title": "8-14字卷宗名", "summaryText": "..." }';

function buildL2ActionAndTransferLines(fm: FloorMemoryRecord): string[] {
  const lines: string[] = [];
  if (fm.infoTransfers && fm.infoTransfers.length > 0) {
    const infoLines = fm.infoTransfers
      .slice(0, 4)
      .map((it) => `信息传递：${it.from}→${it.to}：${it.content}`)
      .filter((line) => line.trim().length > 0);
    lines.push(...infoLines);
  }
  if (fm.keyActions && fm.keyActions.length > 0) {
    const actionLines = fm.keyActions
      .slice(0, 4)
      .map(
        (a) =>
          `关键行动：${a.actor}${a.target ? `→${a.target}` : ''}·${a.action}${a.outcome ? `（${a.outcome}）` : ''}`,
      )
      .filter((line) => line.trim().length > 0);
    lines.push(...actionLines);
  }
  return lines;
}

export function buildL2SliceDigest(
  sliceTurns: TurnRecord[],
  floorMemMap: Map<string, FloorMemoryRecord>,
  textRules?: TextTransformRule[],
): string {
  const effectiveRules = textRules ?? getGlobalTextRules();
  return sliceTurns
    .map((t) => {
      const fm = floorMemMap.get(t.id);
      if (fm?.source === 'user_deleted') {
        return '';
      }
      const cleanProse = sanitizeProseForPrompt(t.proseText, effectiveRules);
      if (t.turnIndex === 0) {
        const extra = fm && fm.source !== 'fallback_degraded'
          ? buildL2ActionAndTransferLines(fm)
          : [];
        return [
          `[第0回 · 序幕开场背景锚点]`,
          cleanProse.trim() || '（开场正文为空）',
          ...extra,
        ].join('\n');
      }
      // 跳过 fallback_degraded 降级空壳，回退使用真实正文确保不可变 L2 卷宗不被污染
      if (fm && fm.source !== 'fallback_degraded') {
        const quotes = fm.exactQuotes.map((q) => `${q.speaker}：“${q.quote}”`).join('；');
        const commits = fm.commitments.join('；');
        return [
          `[第${t.turnIndex}回 · ${fm.eraDate} · ${fm.location}]${fm.arcTag ? ` 〔事件弧:${fm.arcTag}〕` : ''}`,
          `玩家：${t.userInput}`,
          `证据摘要：${fm.summary}`,
          fm.presentEntities.length > 0 ? `在场人物：${fm.presentEntities.join('、')}` : '',
          quotes ? `关键原话：${quotes}` : '',
          commits ? `约定/悬念：${commits}` : '',
          fm.notableDetails && fm.notableDetails.length > 0 ? `微细节：${fm.notableDetails.join('；')}` : '',
          ...buildL2ActionAndTransferLines(fm),
        ]
          .filter(Boolean)
          .join('\n');
      }
      return `[第${t.turnIndex}回] 玩家：${t.userInput}\n剧情摘录：${cleanProse.slice(0, 600)}…${cleanProse.slice(-360)}`;
    })
    .filter(Boolean)
    .join('\n\n---\n\n') || '[本卷所含回合的剧情记忆均已被玩家手动剔除]';
}

export function normalizeAndValidateL2Output(
  raw: { title?: unknown; summaryText?: unknown },
  fallbackTitle: string,
  textRules?: TextTransformRule[],
): { title: string; summaryText: string } {
  const effectiveRules = textRules ?? getGlobalTextRules();
  const rawTitle = typeof raw.title === 'string' ? raw.title.trim() : '';
  const sanitizedTitle = rawTitle ? sanitizeProseForPrompt(rawTitle, effectiveRules).trim() : '';
  const title = (sanitizedTitle || fallbackTitle.trim() || '阶段纪略').slice(0, 80);

  const rawSummary = typeof raw.summaryText === 'string' ? raw.summaryText.trim() : '';
  const summaryText = rawSummary ? sanitizeProseForPrompt(rawSummary, effectiveRules).trim() : '';
  if (summaryText.length < 20) {
    throw new Error('L2_EMPTY_SUMMARY: 卷宗摘要为空或过短（<20字），已拒绝写入');
  }
  return { title, summaryText };
}

/**
 * P1.2 L2 不可变阶段卷宗归档器（单一真源 computeMemoryPartition 精确对齐 4→8 / 6→12 批处理滑窗）：
 * - 首次归档纳入 turnIndex=0 开场白背景锚点，彻底消灭 1 回错位与开场遗失；
 * - 跳过 fallback_degraded 空壳，回退读取真实正文压缩；
 * - 若历史某回压缩失败，下一回自动无缝补齐缺口。
 */
export async function maybeCompressL2Volume(params: {
  saveStore: SaveStore;
  lineageTurns: TurnRecord[];
  latestTurnId: string;
  force?: boolean;
  windowOptions?: { minWindowTurns?: number; batchSize?: number };
  textRules?: TextTransformRule[];
  deps?: { callAnthropicJson?: typeof callTextLlmJson };
  signal?: AbortSignal;
}): Promise<{ created: boolean; error?: string }> {
  const { saveStore, lineageTurns, latestTurnId, force, windowOptions, textRules, deps, signal } = params;
  const callJsonFn = deps?.callAnthropicJson ?? callTextLlmJson;
  const retrievalCfg = getEngineConfig().retrieval;
  const partition = computeMemoryPartition(lineageTurns, {
    minWindowTurns: windowOptions?.minWindowTurns ?? retrievalCfg.windowMinTurns,
    batchSize: windowOptions?.batchSize ?? retrievalCfg.windowBatchSize,
  });

  const existing = saveStore.getLineageL2Volumes(latestTurnId);
  const coveredUntil = existing.reduce((max, v) => Math.max(max, v.toTurnIndex), -1);
  const nextVolumeIndex = existing.reduce((max, v) => Math.max(max, v.volumeIndex), 0) + 1;

  let sliceTurns = partition.getPendingArchiveSlice(coveredUntil);
  if (sliceTurns.length === 0 && force && partition.playedTurnCount >= partition.minWindowTurns + 2) {
    const fallbackEnd = Math.max(0, partition.playedTurnCount - partition.minWindowTurns);
    sliceTurns = lineageTurns.filter((t) => t.turnIndex > coveredUntil && t.turnIndex <= fallbackEnd);
  }
  if (sliceTurns.length === 0) return { created: false };

  const floorMemMap = new Map(
    saveStore
      .getFloorMemoriesByTurnIds(sliceTurns.map((t) => t.id), { includeDeleted: true })
      .map((m) => [m.turnId, m]),
  );
  const digest = buildL2SliceDigest(sliceTurns, floorMemMap, textRules);

  const cfg = getEngineConfig();
  try {
    const res = await callJsonFn<{ title: string; summaryText: string }>({
      endpoint: cfg.logic,
      system: [
        {
          text: L2_VOLUME_COMPILER_SYSTEM_PROMPT,
        },
      ],
      messages: [{ role: 'user', content: digest }],
      effort: cfg.logic.effort,
      timeoutMs: Math.max(120_000, Math.round((cfg.logic.timeoutMs || 180_000) * 0.7)),
      signal,
    });
    if (signal?.aborted) {
      return { created: false };
    }
    const fallbackTitle = `第${sliceTurns[0].turnIndex}–${sliceTurns[sliceTurns.length - 1].turnIndex}回纪略`;
    const validated = normalizeAndValidateL2Output(res.data || {}, fallbackTitle, textRules);
    const targetToTurnId = sliceTurns[sliceTurns.length - 1].id;
    saveStore.appendL2Volume(
      {
        toTurnId: targetToTurnId,
        volumeIndex: nextVolumeIndex,
        fromTurnIndex: sliceTurns[0].turnIndex,
        toTurnIndex: sliceTurns[sliceTurns.length - 1].turnIndex,
        title: validated.title,
        summaryText: validated.summaryText,
      },
      { sourceTurnId: latestTurnId },
    );
    return { created: true };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    if (
      signal?.aborted ||
      errMsg.includes('L2_TURN_DELETED') ||
      errMsg.includes('L2_VOLUME_OVERLAP') ||
      errMsg.includes('FOREIGN KEY constraint failed') ||
      errMsg.includes('UNIQUE constraint failed')
    ) {
      return { created: false };
    }
    console.warn('[L2 Volume compression failed]', errMsg);
    return { created: false, error: errMsg };
  }
}

/**
 * #9 单卷手动重压接口：按对应回合范围的最新 FloorMemory 与正文重新凝练指定 L2 卷宗
 */
export async function rebuildL2VolumeById(params: {
  saveStore: SaveStore;
  volumeId: string;
  textRules?: TextTransformRule[];
  deps?: { callAnthropicJson?: typeof callTextLlmJson };
  signal?: AbortSignal;
}): Promise<MemoryL2Volume> {
  const { saveStore, volumeId, textRules, deps, signal } = params;
  const callJsonFn = deps?.callAnthropicJson ?? callTextLlmJson;
  const vol = saveStore.getL2VolumeById(volumeId);
  if (!vol) throw new Error(`L2 Volume not found: ${volumeId}`);

  const lineage = saveStore.getLineageTurns(vol.toTurnId);
  const sliceTurns = lineage.filter(
    (t) => t.turnIndex >= vol.fromTurnIndex && t.turnIndex <= vol.toTurnIndex,
  );
  if (sliceTurns.length === 0) {
    throw new Error(`卷宗第 ${vol.volumeIndex} 卷未匹配到任何有效回合`);
  }

  const floorMemMap = new Map(
    saveStore
      .getFloorMemoriesByTurnIds(sliceTurns.map((t) => t.id), { includeDeleted: true })
      .map((m) => [m.turnId, m]),
  );
  const digest = buildL2SliceDigest(sliceTurns, floorMemMap, textRules);

  const cfg = getEngineConfig();
  const res = await callJsonFn<{ title: string; summaryText: string }>({
    endpoint: cfg.logic,
    system: [
      {
        text: L2_VOLUME_COMPILER_SYSTEM_PROMPT,
      },
    ],
    messages: [{ role: 'user', content: digest }],
    effort: cfg.logic.effort,
    timeoutMs: Math.max(120_000, Math.round((cfg.logic.timeoutMs || 180_000) * 0.7)),
    signal,
  });
  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  const fallbackTitle = `第${sliceTurns[0].turnIndex}–${sliceTurns[sliceTurns.length - 1].turnIndex}回纪略`;
  const validated = normalizeAndValidateL2Output(res.data || {}, fallbackTitle, textRules);
  const updated = saveStore.updateL2Volume(volumeId, {
    title: validated.title,
    summaryText: validated.summaryText,
  });
  if (!updated) throw new Error(`更新 L2 卷宗失败: ${volumeId}`);
  return updated;
}

/**
 * Pass 3：完全异步后场分发器（P1.4 乐观锁 + EntityCanonicalizer + 开关合并选项；P1.5 已彻底移除随机 World Tick）
 */
export async function runPass3Aftermath(params: {
  meta: WorldPackMeta;
  worldPackEntities?: WorldPackEntity[];
  preset: PresetDocument;
  presetEngine: PresetEngine;
  saveStore: SaveStore;
  stateBeforeTurn: LiveWorldState;
  compiled?: Pick<CompiledTurnContext, 'presentCharacterHints' | 'recalledMemories' | 'stateRelevanceTerms'>;
  turn: TurnRecord;
  actionIntent: ActionIntent;
  directorSheet: DirectorBeatSheet;
  directorCueContext?: DirectorCueContext;
  sourceTurnId?: string;
  expectedProseVersion?: number;
  replaceExisting?: boolean;
  forceOverwriteUserMemory?: boolean;
  signal?: AbortSignal;
  /** 场记阶段回调（供前端显示具体阶段） */
  onStage?: (stage: string) => void;
  /** 报错或降级通知回调 */
  onNotice?: (notice: PipelineNotice) => void;
  /** 可选依赖注入（供离线测试模拟向量失败、畸形事件、L2异常或竞态中止） */
  deps?: { embedSingle?: typeof embedSingle; callAnthropicJson?: typeof callTextLlmJson; directorCueProvider?: DirectorCueProvider };
  /** 可选生命周期事件总线：仅在本函数 commitTurnAftermathAtomic 提交成功的唯一出口发射 aftermath.committed */
  eventBus?: EngineEventBus;
}): Promise<{
  aborted?: boolean;
  notApplied?: boolean;
  events: StoredDomainEvent[];
  droppedEvents: DroppedEventInfo[];
  options: TurnOptionsItem[];
  guardrailAlerts: GuardrailAlert[];
  newState: LiveWorldState;
  floorMemorySummary: string;
  l2VolumeCreated: boolean;
  preservedUserMemory?: boolean;
  degraded?: boolean;
  notices?: PipelineNotice[];
}> {
  const {
    preset,
    presetEngine,
    saveStore,
    stateBeforeTurn,
    compiled,
    turn,
    actionIntent,
    directorSheet,
    replaceExisting = false,
    forceOverwriteUserMemory = false,
    signal,
    onStage,
    onNotice,
  } = params;

  const scenarioId = saveStore.getMeta().scenarioId;
  const scopedPack = filterWorldPackForScenario(
    { meta: params.meta, entities: params.worldPackEntities ?? [] },
    scenarioId,
  );
  const meta = scopedPack.meta;
  const worldPackEntities = scopedPack.entities;

  const pass3StartedAt = Date.now();
  const expectedVersion = params.expectedProseVersion ?? turn.proseVersion ?? 1;
  const textRules = mergeTextRules(getGlobalTextRules(), preset.textRules, meta.textRules);
  const embedFn = params.deps?.embedSingle ?? embedSingle;
  const callJsonFn = params.deps?.callAnthropicJson;
  const canonicalizer = new EntityCanonicalizer({
    entities: worldPackEntities,
    state: stateBeforeTurn,
  });
  const notices: PipelineNotice[] = [];
  let noticeSeq = 0;
  const emitNotice = (n: Omit<PipelineNotice, 'id' | 'createdAt' | 'turnId' | 'turnIndex'>) => {
    noticeSeq += 1;
    const full: PipelineNotice = {
      ...n,
      id: `ntc_p3_${turn.turnIndex}_${Date.now().toString(36)}_${noticeSeq}`,
      turnId: turn.id,
      turnIndex: turn.turnIndex,
      createdAt: Date.now(),
    };
    notices.push(full);
    onNotice?.(full);
  };

  const isStale = (): boolean => {
    if (signal?.aborted) return true;
    const latestTurn = saveStore.getTurn(turn.id);
    if (!latestTurn) return true;
    return latestTurn.proseVersion !== expectedVersion;
  };

  const publishAborted = (reason: string): void => {
    try {
      params.eventBus?.publish({
        type: 'aftermath.aborted',
        saveId: saveStore.getMeta().id,
        turnId: turn.id,
        turnIndex: turn.turnIndex,
        payload: { operation: replaceExisting ? 'resync' : 'initial', reason },
      });
    } catch {
      // 存档已关闭/删除时忽略事件发布失败
    }
  };

  if (isStale()) {
    publishAborted('stale_at_start');
    return {
      aborted: true,
      events: [],
      droppedEvents: [],
      options: [],
      guardrailAlerts: [],
      newState: stateBeforeTurn,
      floorMemorySummary: '',
      l2VolumeCreated: false,
      notices,
    };
  }

  const caps = resolveWorldCapabilities(meta);
  const existingTurnEvents = saveStore.getTurnEvents(turn.id);
  const existingLayer0All = existingTurnEvents.filter(
    (ev) => (ev.layer ?? getDomainEventLayer(ev.source)) === 0,
  );
  const existingLayer0Enabled = existingLayer0All.filter((ev) => ev.enabled);
  const stateAfterLayer0 =
    existingLayer0Enabled.length > 0
      ? projectWorldState(stateBeforeTurn, existingLayer0Enabled, {
          meta,
          allEntities: worldPackEntities,
          canonicalizeName: (n) => canonicalizer.canonicalizeName(n),
        })
      : stateBeforeTurn;
  const weCanonicalizer = new WorldEntityCanonicalizer({
    entities: worldPackEntities,
    state: stateAfterLayer0,
  });
  const currentRegionAfterLayer0 = caps.regions
    ? resolveStickyCurrentRegion({
        currentLocation: stateAfterLayer0.world.location,
        currentWorldRegion: stateAfterLayer0.world.region,
        worldEntities: stateAfterLayer0.worldEntities,
        meta,
        allEntities: worldPackEntities,
      }).region
    : '';

  const recentArcTags = turn.parentId ? saveStore.getRecentArcTags(turn.parentId, 12) : [];
  const presentHints = compiled?.presentCharacterHints || directorSheet.presentCharacters || [];
  const recalledMemoryEntities = Array.from(
    new Set(
      (compiled?.recalledMemories || []).flatMap((m) => [
        ...(m.presentEntities || []),
        ...(m.mentionedEntities || []),
      ]),
    ),
  );

  const layer0SettledText = formatLayer0SettledReceipt(existingLayer0Enabled, meta);

  onStage?.('场记抽取 + 护栏检查');
  // 仅并发 2 路（Jev 毫秒护栏 + step-5 单次合并场记/CSE/OpenLoops/开关可控选项），杜绝并发争抢！
  const [guardrailRes, chronicler] = await Promise.all([
    runGuardrailCheck({ meta, actionIntent, directorSheet, proseText: turn.proseText, textRules, signal }),
    runChroniclerAndOptions({
      meta,
      allEntities: worldPackEntities,
      currentRegion: currentRegionAfterLayer0,
      preset,
      presetEngine,
      state: stateAfterLayer0,
      actionIntent,
      directorSheet,
      proseText: turn.proseText,
      presentHints,
      recalledMemoryEntities,
      recentArcTags,
      textRules,
      currentMeters: stateAfterLayer0.protagonist.meters,
      stateRelevanceTerms: compiled?.stateRelevanceTerms,
      layer0SettledText,
      directorCueContext: params.directorCueContext,
      sourceTurnId: params.sourceTurnId || turn.id,
      deps: callJsonFn || params.deps?.directorCueProvider
        ? { callAnthropicJson: callJsonFn, directorCueProvider: params.deps?.directorCueProvider }
        : undefined,
      shouldContinue: () => !isStale(),
      signal,
    }),
  ]);
  const guardrailAlerts = guardrailRes.alerts;
  if (guardrailRes.error) {
    emitNotice({
      level: 'warn',
      stage: 'Pass 3 · 护栏质检',
      title: `第 ${turn.turnIndex} 回护栏质检服务异常，已跳过本轮质检`,
      detail: guardrailRes.error,
    });
  }
  // 写盘前乐观锁终检：若正文已被润色或任务已被中止，立即放弃落盘绝不写脏库
  if (isStale()) {
    publishAborted('stale_after_extraction');
    return {
      aborted: true,
      events: [],
      droppedEvents: chronicler.droppedEvents,
      options: [],
      guardrailAlerts: [],
      newState: stateBeforeTurn,
      floorMemorySummary: '',
      l2VolumeCreated: false,
      notices,
    };
  }

  if (replaceExisting && (chronicler.degraded || chronicler.droppedEvents.length > 0)) {
    const droppedSample = chronicler.droppedEvents
      .slice(0, 5)
      .map((item) => `${item.type}(${item.reason})`)
      .join('；');
    emitNotice({
      level: 'warn',
      stage: 'Pass 3 · 场记重抽',
      title: `第 ${turn.turnIndex} 回场记重抽未应用：输出不完整或有事件被丢弃，原回合结算已完整保留`,
      detail: [chronicler.degradedReason, droppedSample].filter(Boolean).join('；') || undefined,
    });
    return {
      degraded: true,
      notApplied: true,
      events: [],
      droppedEvents: chronicler.droppedEvents,
      options: [],
      guardrailAlerts,
      newState: stateBeforeTurn,
      floorMemorySummary: '',
      l2VolumeCreated: false,
      notices,
    };
  }

  if (!replaceExisting && chronicler.usedFallback) {
    emitNotice({
      level: 'warn',
      stage: 'Pass 3 · 场记抽取',
      title: `第 ${turn.turnIndex} 回场记结果不完整，已写入净正文摘录兜底（可在记忆卡片一键重抽）`,
      detail: chronicler.degradedReason,
    });
  } else if (!replaceExisting && chronicler.droppedEvents.length > 0) {
    const sample = chronicler.droppedEvents
      .slice(0, 5)
      .map((item) => `${item.type}(${item.reason})`)
      .join('；');
    emitNotice({
      level: 'warn',
      stage: 'Pass 3 · 事件校验',
      title: `第 ${turn.turnIndex} 回已保留有效摘要与有效事件，但有 ${chronicler.droppedEvents.length} 条领域事件因校验失败或超限被丢弃`,
      detail: sample,
    });
  }

  const options = chronicler.options;
  const toPersist: Array<{ payload: DomainEventPayload; source: StoredDomainEvent['source'] }> = [];
  const layer0IdempotentEvents: Array<{ source: 'system_rule'; payload: DomainEventPayload }> = [];

  // 1. 正文正则匹配的技能资源扣减写入 layer=0（按钮触发已由回合诞生期写入；结构化 skillId 幂等防重与防误吞）
  const sd = directorSheet.skillDecision;
  if (sd.allowed && sd.skillId && sd.cost > 0 && sd.costMeterKey) {
    const matchedProse = Boolean(sd.proseMatchKeyword && turn.proseText.includes(sd.proseMatchKeyword));
    const alreadyHadLayer0Meter = existingLayer0All.some(
      (ev) =>
        ev.source === 'system_rule' &&
        ev.payload.type === 'METER_CHANGED' &&
        (ev.payload.scope ?? 'protagonist') === 'protagonist' &&
        (ev.payload.skillId === sd.skillId ||
          (!ev.payload.skillId &&
            ev.payload.meterKey === sd.costMeterKey &&
            (ev.payload.reason || '').includes(sd.skillLabel || sd.skillId!))),
    );
    if ((matchedProse || actionIntent.explicitSkill?.skillId === sd.skillId) && !alreadyHadLayer0Meter) {
      layer0IdempotentEvents.push({
        source: 'system_rule',
        payload: {
          type: 'METER_CHANGED',
          scope: 'protagonist',
          meterKey: sd.costMeterKey,
          delta: -sd.cost,
          skillId: sd.skillId,
          reason: `显式发动【${sd.skillLabel || sd.skillId}】${sd.targetName ? `（目标：${sd.targetName}）` : ''}`,
        },
      });
    }
  }

  // 2. 场记抽取的领域事件经双归并器（人物 + 世界实体）别名归一化后落盘 layer=1
  for (const ev of chronicler.events) {
    toPersist.push({
      source: 'chronicler',
      payload: weCanonicalizer.canonicalizeEvent(canonicalizer.canonicalizeEvent(ev)),
    });
  }

  const existingUserEdits = replaceExisting
    ? existingTurnEvents.filter((ev) => ev.enabled && (ev.layer ?? getDomainEventLayer(ev.source)) === 2)
    : [];
  const buildPreviewState = (): LiveWorldState => {
    const syntheticLayer0: StoredDomainEvent[] = layer0IdempotentEvents.map((ev, idx) => ({
      id: `preview_l0_${idx}`,
      turnId: turn.id,
      layer: 0,
      seq: 10_000 + idx,
      source: ev.source,
      enabled: true,
      payload: ev.payload,
      createdAt: Date.now(),
    }));
    const syntheticLayer1: StoredDomainEvent[] = toPersist.map((ev, idx) => ({
      id: `preview_l1_${idx}`,
      turnId: turn.id,
      layer: 1,
      seq: idx + 1,
      source: ev.source,
      enabled: true,
      payload: ev.payload,
      createdAt: Date.now(),
    }));
    const previewEvents = [
      ...existingLayer0Enabled,
      ...syntheticLayer0,
      ...syntheticLayer1,
      ...existingUserEdits,
    ].sort(
      (a, b) =>
        (a.layer ?? getDomainEventLayer(a.source)) - (b.layer ?? getDomainEventLayer(b.source)) ||
        a.seq - b.seq,
    );
    return projectWorldState(stateBeforeTurn, previewEvents, {
      meta,
      allEntities: worldPackEntities,
      canonicalizeName: (n) => canonicalizer.canonicalizeName(n),
      worldEntityCanonicalizer: weCanonicalizer,
    });
  };

  let previewState = buildPreviewState();

  // 3. Aftermath 后确定性检查 until_resolved.resolvedCondition（新满足条件写入 layer=1）
  if (caps.directives && (meta.storyDirectives?.length ?? 0) > 0) {
    const postRegion = caps.regions
      ? resolveStickyCurrentRegion({
          currentLocation: previewState.world.location,
          currentWorldRegion: previewState.world.region,
          worldEntities: previewState.worldEntities,
          meta,
          allEntities: worldPackEntities,
        }).region
      : '';
    let appendedResolved = false;
    for (const d of meta.storyDirectives || []) {
      if (d.lifecycle !== 'until_resolved' || !hasAnyCondition(d.resolvedCondition)) continue;
      if (stateAfterLayer0.directiveStates?.[d.id]?.status === 'resolved') continue;
      if (
        toPersist.some(
          (item) =>
            item.payload.type === 'DIRECTIVE_STATE_CHANGED' &&
            item.payload.directiveId === d.id &&
            item.payload.status === 'resolved',
        )
      ) {
        continue;
      }
      const evalArgs = {
        state: previewState,
        currentRegion: postRegion,
        meta,
        allEntities: worldPackEntities,
        charCanonicalizer: canonicalizer,
        worldEntityCanonicalizer: weCanonicalizer,
      };
      const isActiveOrFired =
        previewState.directiveStates?.[d.id]?.status === 'fired' ||
        evaluateConditionSpec(d.condition, evalArgs).matched;
      if (isActiveOrFired && evaluateConditionSpec(d.resolvedCondition, evalArgs).matched) {
        toPersist.push({
          source: 'chronicler',
          payload: {
            type: 'DIRECTIVE_STATE_CHANGED',
            directiveId: d.id,
            status: 'resolved',
            note: '确定性条件核销',
          },
        });
        appendedResolved = true;
      }
    }
    if (appendedResolved) {
      previewState = buildPreviewState();
    }
  }

  // #6 人工记忆锁：若存在用户手动编辑或抹除的 FloorMemory 且未显式要求覆盖，重同步时予以保留
  const existingFm = replaceExisting ? saveStore.getFloorMemoryByTurnId(turn.id, { includeDeleted: true }) : null;
  const preservedUserMemory = Boolean(
    replaceExisting &&
      (existingFm?.source === 'user' || existingFm?.source === 'user_deleted') &&
      !forceOverwriteUserMemory,
  );

  const resolvedPreviewRegion = caps.regions
    ? resolveStickyCurrentRegion({
        currentLocation: previewState.world.location,
        currentWorldRegion: previewState.world.region,
        worldEntities: previewState.worldEntities,
        meta,
        allEntities: worldPackEntities,
      }).region ||
      normalizeRegionName(previewState.world.region, meta) ||
      undefined
    : undefined;

  let finalSummary = existingFm?.summary || chronicler.floorMemory.summary;
  let floorMemoryPayload:
    | (Omit<FloorMemoryRecord, 'id' | 'createdAt' | 'elapsedDays' | 'source'> & {
        elapsedDays?: number;
        source?: FloorMemoryRecord['source'];
        embedding?: Float32Array | null;
      })
    | undefined;
  if (!preservedUserMemory) {
    // 4. 先完成记忆向量化（不提前落任何事件/状态），落盘前统一事务 + prose_version 乐观锁原子提交
    const charCanonFm = canonicalizer.canonicalizeFloorMemoryInput(chronicler.floorMemory);
    const rawFm = weCanonicalizer.canonicalizeFloorMemoryNonChar(charCanonFm, (n) =>
      canonicalizer.hasKnownCharacter(n),
    );
    const fm = {
      ...rawFm,
      summary: chronicler.usedFallback
        ? sanitizeProseForPrompt(rawFm.summary, textRules)
        : rawFm.summary.trim(),
      privateNotes: rawFm.privateNotes
        ? sanitizeProseForPrompt(rawFm.privateNotes, textRules)
        : rawFm.privateNotes,
      exactQuotes: rawFm.exactQuotes.map((q) => ({
        ...q,
        quote: sanitizeProseForPrompt(q.quote, textRules),
      })),
    };
    finalSummary = fm.summary;
    const regionTag =
      resolvedPreviewRegion && !previewState.world.location.includes(resolvedPreviewRegion)
        ? `${resolvedPreviewRegion}·`
        : '';
    const memSurface = [
      `[第${turn.turnIndex}回·${previewState.world.eraDate}·${regionTag}${previewState.world.location}]${fm.arcTag ? ` 〔事件弧:${fm.arcTag}〕` : ''} ${fm.summary}`,
      fm.presentEntities.length > 0 ? `在场：${fm.presentEntities.join('、')}` : '',
      fm.keyActions.length > 0
        ? `动作：${fm.keyActions.map((a) => `${a.actor}${a.target ? `→${a.target}` : ''}:${a.action}(${a.outcome})`).join('；')}`
        : '',
      fm.exactQuotes.length > 0
        ? `原话：${fm.exactQuotes.map((q) => `${q.speaker}“${q.quote}”`).join('；')}`
        : '',
      fm.commitments.length > 0 ? `承诺悬念：${fm.commitments.join('；')}` : '',
      fm.infoTransfers.length > 0
        ? `信息传递：${fm.infoTransfers.map((t) => `${t.from}→${t.to}:${t.content}`).join('；')}`
        : '',
      fm.notableDetails.length > 0 ? `微细节：${fm.notableDetails.join('；')}` : '',
      fm.privateNotes ? `私密算计：${fm.privateNotes}` : '',
    ]
      .filter(Boolean)
      .join(' ');
    onStage?.('记忆向量化');
    const memEmbedding = await embedFn(memSurface, { signal });
    if (!memEmbedding && getEngineConfig().embedding.apiKey) {
      emitNotice({
        level: 'warn',
        stage: 'Pass 3 · 记忆向量化',
        title: `第 ${turn.turnIndex} 回记忆向量生成失败，已降级保存为纯全文检索记忆`,
        detail: getLastEmbeddingError() || undefined,
      });
    }

    if (isStale()) {
      publishAborted('stale_after_memory');
      return {
        aborted: true,
        events: [],
        droppedEvents: chronicler.droppedEvents,
        options: [],
        guardrailAlerts: [],
        newState: stateBeforeTurn,
        floorMemorySummary: '',
        l2VolumeCreated: false,
        notices,
      };
    }

    floorMemoryPayload = {
      turnId: turn.id,
      turnIndex: turn.turnIndex,
      eraDate: previewState.world.eraDate,
      elapsedDays: previewState.world.elapsedDays,
      location: previewState.world.location,
      ...(resolvedPreviewRegion ? { region: resolvedPreviewRegion } : {}),
      summary: fm.summary,
      arcTag: fm.arcTag,
      source: chronicler.usedFallback ? 'fallback_degraded' : 'ai',
      presentEntities: fm.presentEntities,
      mentionedEntities: fm.mentionedEntities,
      locations: fm.locations,
      keyActions: fm.keyActions,
      exactQuotes: fm.exactQuotes,
      commitments: fm.commitments,
      infoTransfers: fm.infoTransfers,
      notableDetails: fm.notableDetails,
      privateNotes: fm.privateNotes,
      embedding: memEmbedding,
    };
  }

  if (isStale()) {
    publishAborted('stale_before_commit');
    return {
      aborted: true,
      events: [],
      droppedEvents: chronicler.droppedEvents,
      options: [],
      guardrailAlerts: [],
      newState: stateBeforeTurn,
      floorMemorySummary: '',
      l2VolumeCreated: false,
      notices,
    };
  }

  const commitRes = saveStore.commitTurnAftermathAtomic({
    turnId: turn.id,
    expectedProseVersion: expectedVersion,
    replaceExisting,
    forceOverwriteUserMemory,
    events: toPersist,
    layer0IdempotentEvents,
    options,
    guardrailAlerts,
    floorMemory: floorMemoryPayload,
    pass3Ms: Date.now() - pass3StartedAt,
  });
  if (!commitRes.committed) {
    publishAborted('commit_rejected_stale');
    return {
      aborted: true,
      events: [],
      droppedEvents: chronicler.droppedEvents,
      options: [],
      guardrailAlerts: [],
      newState: stateBeforeTurn,
      floorMemorySummary: '',
      l2VolumeCreated: false,
      notices,
    };
  }
  params.eventBus?.publish({
    type: 'aftermath.committed',
    saveId: saveStore.getMeta().id,
    turnId: turn.id,
    turnIndex: turn.turnIndex,
    payload: {
      operation: replaceExisting ? 'resync' : 'initial',
      contentRevision: saveStore.getMeta().contentRevision,
      preservedUserMemory: preservedUserMemory ? true : undefined,
    },
  });
  const storedEvents = commitRes.events;
  const newState = saveStore.projectStateAt(turn.id, {
    meta,
    allEntities: worldPackEntities,
  });

  // 5. 按单一真源分区触发 L2 不可变卷宗归档（已彻底移除随机 World Tick）；重同步历史旧回合不自动新建跨锚点卷宗
  let l2Res: { created: boolean; error?: string } = { created: false };
  const skipAutoL2ForNonHeadResync = replaceExisting && turn.id !== saveStore.getMeta().headTurnId;
  if (!isStale() && !skipAutoL2ForNonHeadResync) {
    onStage?.('L2 卷宗归档检查');
    const lineage = saveStore.getLineageTurns(turn.id);
    l2Res = await maybeCompressL2Volume({
      saveStore,
      lineageTurns: lineage,
      latestTurnId: turn.id,
      textRules,
      deps: callJsonFn ? { callAnthropicJson: callJsonFn } : undefined,
      signal,
    });
  }
  if (l2Res.error) {
    emitNotice({
      level: 'warn',
      stage: 'Pass 3 · L2 卷宗归档',
      title: `第 ${turn.turnIndex} 回触发 L2 卷宗归档压缩失败（将在后续回合自动补齐）`,
      detail: l2Res.error,
    });
  }

  return {
    events: storedEvents,
    droppedEvents: chronicler.droppedEvents,
    options,
    guardrailAlerts,
    newState,
    floorMemorySummary: finalSummary,
    l2VolumeCreated: l2Res.created,
    preservedUserMemory,
    degraded: chronicler.degraded,
    notices,
  };
}

/**
 * P1.4 润色正文后一键重同步本回场记（替换旧 chronicler 事件与 FloorMemory，保留玩家手写 user_edit 与用户手动锁定记忆）
 */
export async function resyncTurnAftermath(params: {
  meta: WorldPackMeta;
  worldPackEntities: WorldPackEntity[];
  preset: PresetDocument;
  presetEngine: PresetEngine;
  saveStore: SaveStore;
  turnId: string;
  forceOverwriteUserMemory?: boolean;
  onNotice?: (notice: PipelineNotice) => void;
  signal?: AbortSignal;
  eventBus?: EngineEventBus;
}) {
  const {
    meta,
    worldPackEntities,
    preset,
    presetEngine,
    saveStore,
    turnId,
    forceOverwriteUserMemory = false,
    onNotice,
    signal,
    eventBus,
  } = params;
  const turn = saveStore.getTurn(turnId);
  if (!turn || !turn.parentId) {
    throw new Error('无法对序幕或不存在的回合重同步场记');
  }
  const scenarioId = saveStore.getMeta().scenarioId;
  const scoped = filterWorldPackForScenario({ meta, entities: worldPackEntities }, scenarioId);
  const runtimeMeta = getSaveRuntimeWorldPackMeta(saveStore, scoped.meta, scoped.entities, turn.parentId);

  const stateBeforeTurn = saveStore.projectStateAt(turn.parentId, {
    meta: runtimeMeta,
    allEntities: scoped.entities,
  });
  const fallbackSheet: DirectorBeatSheet = turn.directorSheet || {
    generatedBy: 'turbo_deterministic',
    sceneSummary: `第 ${turn.turnIndex} 回润色后重同步`,
    presentCharacters: [stateBeforeTurn.protagonist.name.trim() || runtimeMeta.protagonistName],
    beats: [],
    skillDecision: { allowed: false, skillId: null, cost: 0 },
    antiComplianceNotes: [],
    safetyNails: [],
    handoffHook: '',
    targetMinChars: resolveTargetCharBounds({
      presetSpec: preset.spec,
      writerPresetMinChars: preset.spec?.targetMinChars ?? 1600,
      writerPresetMaxChars: preset.spec?.targetMaxChars,
    }).minChars,
  };

  const res = await runPass3Aftermath({
    meta: runtimeMeta,
    worldPackEntities,
    preset,
    presetEngine,
    saveStore,
    stateBeforeTurn,
    turn,
    actionIntent: turn.actionIntent || { text: turn.userInput, directorMode: 'turbo' },
    directorSheet: fallbackSheet,
    expectedProseVersion: turn.proseVersion,
    replaceExisting: true,
    forceOverwriteUserMemory,
    onNotice,
    signal,
    eventBus,
  });

  return {
    ...res,
    turn: saveStore.getTurn(turnId) ?? turn,
  };
}

const CRITIC_RULE_REFERENCE_MAX_CHARS = 1200;

/**
 * 从已准入的常驻词条中提取 Critic 红线参考：
 * 仅采纳 `always` 且 `category === 'rule'` 的词条，按 priority DESC, id ASC 排序，最多 1200 字。
 */
export function extractCriticRuleReference(constantEntities?: WorldPackEntity[], protagonistName?: string): string {
  if (!Array.isArray(constantEntities)) return '';
  const rules = constantEntities
    .filter(
      (entity) =>
        entity &&
        entity.category === 'rule' &&
        entity.activationPolicy === 'always',
    )
    .sort((a, b) => b.priority - a.priority || a.id.localeCompare(b.id));
  const parts: string[] = [];
  let total = 0;
  for (const entity of rules) {
    const rawBody = (entity.content || '').trim();
    const body = protagonistName ? interpolateProtagonistPlaceholders(rawBody, protagonistName) : rawBody;
    if (!body) continue;
    const title = (entity.comment || entity.id || '').trim();
    const piece = title ? `【${title}】${body}` : body;
    if (total >= CRITIC_RULE_REFERENCE_MAX_CHARS) break;
    const remaining = CRITIC_RULE_REFERENCE_MAX_CHARS - total;
    const slice = piece.length > remaining ? piece.slice(0, remaining) : piece;
    if (!slice) continue;
    parts.push(slice);
    total += slice.length + (parts.length > 1 ? 1 : 0);
    if (slice.length < piece.length) break;
  }
  return parts.join('\n').slice(0, CRITIC_RULE_REFERENCE_MAX_CHARS);
}

/**
 * 护栏告警一键外科手术精修：仅修正被 Jev 标出的瑕疵，完整保留原剧情、字数与文笔
 */
export async function repairProseWithCritic(params: {
  meta: WorldPackMeta;
  preset: PresetDocument;
  presetEngine: PresetEngine;
  proseText: string;
  alerts: GuardrailAlert[];
  constantEntities?: WorldPackEntity[];
}): Promise<string> {
  const cfg = getEngineConfig();
  const criticPreset = params.presetEngine.compileForAgent(params.preset, 'critic', {
    protagonist: params.meta.protagonistName,
  });
  const alertText = params.alerts.map((a) => `- [${a.label}]（置信度 ${Math.round(a.score * 100)}%）`).join('\n');
  const ruleReference = extractCriticRuleReference(params.constantEntities, params.meta.protagonistName);
  const nails = ruleReference || '严守设定与知情隔离';

  const criticGuidance = [
    criticPreset.beforeHistoryText,
    criticPreset.afterHistoryText,
    criticPreset.postActionText,
  ]
    .filter(Boolean)
    .join('\n\n');

  const res = await callTextLlm({
    endpoint: cfg.logic,
    system: [
      {
        text: `你是「造梦工坊」的【外科手术级终审精修编辑（Critic）】。
你的任务是针对质检护栏抓出的极少数红线瑕疵，对原文做**最小侵入式精准修改**：
1. 完整保留原剧情走向、段落结构、文风与字数；
2. 彻底清除被标记的违规瑕疵（本世界观红线参考：${nails}）；
3. 直接输出修正后的完整纯小说正文，不要加任何前言、说明或 XML 标签。${criticGuidance ? `\n\n${criticGuidance}` : ''}`,
      },
    ],
    messages: [
      {
        role: 'user',
        content: `【本次需要精准修复的告警】\n${alertText}\n\n【待精修正文】\n${params.proseText}`,
      },
    ],
    effort: cfg.logic.effort,
    timeoutMs: Math.max(120_000, cfg.logic.timeoutMs || 180_000),
  });

  const textRules = mergeTextRules(getGlobalTextRules(), params.preset.textRules, params.meta.textRules);
  return applyTextRules(res.text.trim(), textRules, 'on_store');
}

/**
 * 自然语言手写状态变更解析器（上帝指令，100% 声明式通用）
 */
export async function parseManualStateInstruction(params: {
  instruction: string;
  state: LiveWorldState;
  meta: WorldPackMeta;
  allEntities?: WorldPackEntity[];
  onNotice?: (notice: PipelineNotice) => void;
  deps?: { callAnthropicJson?: typeof callTextLlmJson };
}): Promise<DomainEventPayload[]> {
  const { instruction, state, meta, allEntities = [], onNotice, deps } = params;
  const protagonistName = state.protagonist.name.trim() || meta.protagonistName;
  const callJsonFn = deps?.callAnthropicJson ?? callTextLlmJson;
  const cfg = getEngineConfig();
  const caps = resolveWorldCapabilities(meta);
  const charCanonicalizer = new EntityCanonicalizer({ entities: allEntities, state });
  const weCanonicalizer = new WorldEntityCanonicalizer({ entities: allEntities, state });
  const daysPerYear = meta.calendarConfig.daysPerYear || 365;
  const meterKeys = [
    ...(caps.protagonistMetrics ? meta.meters.map((m) => `protagonist:${m.key}(${m.label})`) : []),
    ...(caps.characterMetrics ? (meta.characterMetrics || []).map((m) => `character:${m.key}(${m.label})`) : []),
    ...(caps.factionMetrics ? (meta.factionMetrics || []).map((m) => `faction:${m.key}(${m.label})`) : []),
  ].join('、');
  const bucketKeys = meta.buckets.map((b) => `${b.key}(${b.label})`).join('、');
  const moduleKeys = (meta.customModules || []).map((m) => `${m.id}[${m.schema}](${m.label})`).join('、');
  const directiveKeys = caps.directives
    ? (meta.storyDirectives || []).map((d) => `${d.id}(${d.title})`).join('、')
    : '';
  const hasAnyMeters = caps.protagonistMetrics || caps.characterMetrics || caps.factionMetrics;

  const schemaLines: string[] = [
    `- { "type": "CLOCK_ADVANCED", "daysDelta": 整数, "newYearCrossed": 布尔, "eraDate": "可选", "location": "可选"${
      caps.regions ? ', "region": "可选"' : ''
    }, "weather": "可选"${caps.storyPhases ? ', "phase": 整数可选' : ''}${
      caps.referenceTimeline ? ', "scriptState": "可选"' : ''
    } }`,
    ...(hasAnyMeters
      ? [
          `- { "type": "METER_CHANGED", "scope": "${
            [
              caps.protagonistMetrics ? 'protagonist' : '',
              caps.characterMetrics ? 'character' : '',
              caps.factionMetrics ? 'faction' : '',
            ]
              .filter(Boolean)
              .join('|') || 'protagonist'
          }", "target": "character/faction时必填规范名", "meterKey": "槽位键", "delta": 数值, "setValue": 可选直接覆写值, "reason": "说明", "health": "可选", "rankTitle": "可选", "currentFocus": "可选" }`,
        ]
      : []),
    '- { "type": "PROTAGONIST_UPDATED", "health": "可选", "rankTitle": "可选", "currentFocus": "可选" }',
    `- { "type": "ENTITY_UPDATED", "name": "人物名", "tier": "core|vip|promoted|minor", "status": "未登场|活跃|外放退场|已故", "role": "可选", "attitude": "可选", "delta": "可选", "location": "可选"${
      caps.regions ? ', "region": "可选"' : ''
    }${caps.calendarAging ? ', "title": "可选", "children": "可选"' : ''}, "cseAdaptive": "可选", "cseSituational": "可选", "stances": [{"toward": "目标人物", "stance": "态度"}] }`,
    '- { "type": "ENTITY_DIED", "name": "人物名", "tombstone": "姓名（死因）", "cause": "死因" }',
    `- { "type": "NPC_CREATED", "name": "人物名", "tier": "minor|promoted", "role": "身份", "attitude": "态度", "delta": "简介", "location": "可选"${
      caps.regions ? ', "region": "可选"' : ''
    } }`,
    '- { "type": "BUCKET_UPDATED", "bucketKey": "桶键", "entryKey": "条目名", "value": "内容", "deviationNote": "可选" }',
    ...(caps.worldEntitiesEnabled && caps.worldEntityKinds.size > 0
      ? [
          `- { "type": "WORLD_ENTITY_UPSERTED", "kind": "${[...caps.worldEntityKinds].join('|')}", "name": "实体名", "status": "active|destroyed|consumed|lost|sealed|archived"${
            caps.regions ? ', "region": "可选"' : ''
          }, "owner": "可选", "count": 整数可选, "tag": "可选", "summary": "摘要", "detail": "可选" }`,
        ]
      : []),
    ...(moduleKeys
      ? [
          '- { "type": "MODULE_UPDATED", "moduleId": "模块ID", "op": "set|delta|upsert|remove", "key": "键或条目名", "value": "字符串或数值可选", "delta": 数值可选, "detail": "可选", "tag": "可选", "count": 整数可选 }',
        ]
      : []),
    ...(caps.directives
      ? [
          '- { "type": "DIRECTIVE_STATE_CHANGED", "directiveId": "指令ID", "status": "fired|resolved", "note": "可选" }',
        ]
      : []),
    '- { "type": "OPEN_LOOP_UPSERTED", "loopId": "loop_manual_xxx", "kind": "promise|appointment|clue|threat|secret_code|task", "title": "标题", "detail": "详情", "status": "open|progressed|resolved|broken|abandoned" }',
    '- { "type": "FACT_LEARNED", "factId": "fact_manual_xxx", "summary": "内容", "visibility": "private|local|public", "knownBy": ["人名"] }',
  ];

  const res = await callJsonFn<{ events: unknown[] }>({
    endpoint: cfg.logic,
    system: [
      {
        text: `你是「造梦工坊」的【上帝指令状态编译器】。将玩家的一句自然语言状态修改指令，准确转换为标准 DomainEvent JSON 数组。
可用数值槽 meterKey：${meterKeys || '无'}
可用账本桶 bucketKey：${bucketKeys || '无'}${moduleKeys ? `\n可用自定义模块 moduleId：${moduleKeys}` : ''}${
          directiveKeys ? `\n可用剧情指令 directiveId：${directiveKeys}` : ''
        }
严格遵守以下事件 Schema：
${schemaLines.join('\n')}${
          caps.calendarAging
            ? `\n注意：若玩家要求“跳过 N 年”，务必设 daysDelta = N * ${daysPerYear} 并相应顺延 eraDate（除非指令明确变更纪年名）。`
            : ''
        }仅输出 JSON: { "events": [...] }`,
      },
    ],
    messages: [
      {
        role: 'user',
        content: `【当前世界状态】${state.world.eraDate}${
          caps.calendarAging ? `（已历${state.world.elapsedYears}年/${state.world.elapsedDays}天）` : ''
        }${caps.storyPhases ? `｜阶段=${state.world.phase}` : ''}｜地点=${state.world.location}${
          caps.regions && state.world.region ? `（大区=${state.world.region}）` : ''
        }${caps.protagonistMetrics ? `｜数值槽=${JSON.stringify(state.protagonist.meters)}` : ''}
【玩家手写指令】${instruction}`,
      },
    ],
    effort: cfg.logic.fastEffort,
    timeoutMs: Math.max(120_000, cfg.logic.timeoutMs || 180_000),
  });

  const out: DomainEventPayload[] = [];
  const droppedEvents: DroppedEventInfo[] = [];
  const sanitizeHint: SanitizeEventHint = {
    protagonistName,
    charCanonicalizer,
    weCanonicalizer,
  };
  for (const raw of Array.isArray(res.data.events) ? res.data.events : []) {
    const rawType =
      raw && typeof raw === 'object' && !Array.isArray(raw) && typeof (raw as Record<string, unknown>).type === 'string'
        ? String((raw as Record<string, unknown>).type)
        : 'unknown';
    if (rawType === 'DIRECTOR_PACING_STEPPED' || rawType === 'DIRECTOR_CUE_RECORDED') {
      droppedEvents.push({ type: rawType, reason: 'director_event_source_forbidden' });
      continue;
    }
    const cleaned = sanitizeRawDomainEvent(raw, sanitizeHint);
    if (!cleaned) {
      droppedEvents.push({ type: rawType, reason: 'invalid_or_ambiguous_event_object' });
      continue;
    }
    const parsed = DomainEventSchema.safeParse(cleaned);
    if (parsed.success) {
      out.push(parsed.data);
    } else {
      const reason =
        parsed.error.issues.map((i) => `${i.path.join('.') || 'root'}:${i.message}`).join('; ') ||
        'schema_validation_failed';
      console.warn('[ManualState dropped invalid event]', cleaned.type, parsed.error.issues[0]?.path, parsed.error.issues[0]?.message);
      droppedEvents.push({ type: String(cleaned.type || rawType), reason });
    }
  }
  if (droppedEvents.length > 0) {
    onNotice?.({
      id: `ntc_manual_${Date.now().toString(36)}`,
      level: 'warn',
      stage: '上帝指令 · 事件校验',
      title: `上帝指令解析中有 ${droppedEvents.length} 条畸形事件未通过校验并已丢弃`,
      detail: droppedEvents
        .slice(0, 5)
        .map((d) => `${d.type}(${d.reason})`)
        .join('；'),
      createdAt: Date.now(),
    });
  }
  return out;
}
