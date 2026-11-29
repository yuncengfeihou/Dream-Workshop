import { computeMemoryPartition } from '../../shared/memory-partition.js';
import {
  DomainEventSchema,
  type ActionIntent,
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
import { applyTextRules, mergeTextRules, sanitizeProseForPrompt } from '../../shared/text-rules.js';
import { getEngineConfig, getGlobalTextRules } from '../config.js';
import { getDomainEventLayer, type MemoryL2Volume, type SaveStore } from '../db/save-store.js';
import { callAnthropicJson, callAnthropicText } from '../llm/anthropic.js';
import { embedSingle, getLastEmbeddingError } from '../llm/embedding.js';
import { callJevBatch, type JevQuestion } from '../llm/jev.js';
import type { PresetEngine } from '../preset/preset-engine.js';
import { EntityCanonicalizer } from './entity-canonicalizer.js';
import type { CompiledTurnContext } from './pass0-compiler.js';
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
  }>;
}

export interface DroppedEventInfo {
  type: string;
  reason: string;
}

/**
 * 清洗 LLM 产出的原始 DomainEvent：剔除 null/undefined 可选字段、做常见字段别名兜底映射并温和转换数字字符串，
 * 彻底防止 Zod safeParse 因 null 或轻微键名偏移静默丢弃合法事件。
 */
export function sanitizeRawDomainEvent(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const numericFields = new Set(['daysDelta', 'phase', 'delta', 'setValue', 'triggerAfterDay', 'delayDays', 'count']);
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
    if (typeof v === 'string' && v.trim() === '' && k !== 'reason') continue;
    out[k] = v;
  }

  const t = String(out.type || '');
  const validLifeStatuses = new Set(['未登场', '活跃', '外放退场', '已故']);
  const validLoopKinds = new Set(['promise', 'appointment', 'clue', 'threat', 'secret_code', 'task']);
  const validLoopStatuses = new Set(['open', 'progressed', 'resolved', 'broken', 'abandoned']);
  const validFactVis = new Set(['private', 'local', 'public']);
  const validCseVis = new Set(['private', 'observable', 'expressed']);

  if (t === 'ENTITY_UPDATED' || t === 'ENTITY_DIED' || t === 'NPC_CREATED') {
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
  } else if (t === 'FACT_LEARNED') {
    if (!out.summary) out.summary = out.fact || out.content || out.detail || out.description;
    if (!out.factId) out.factId = `fact_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    if (typeof out.visibility === 'string' && !validFactVis.has(out.visibility)) out.visibility = 'local';
  } else if (t === 'BUCKET_UPDATED') {
    if (!out.entryKey) out.entryKey = out.key || out.item || out.name || out.entry;
    if (!out.value && out.status) out.value = out.status;
  } else if (t === 'LIST_UPDATED') {
    if (!out.name) out.name = out.item || out.title || out.entryKey;
    if (!out.detail && out.description) out.detail = out.description;
    if (out.op !== 'remove') out.op = 'upsert';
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
  if (!meta.guardrailRules.length || cleanProse.length < 40) return { alerts: [] };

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
}) {
  const { meta, state, actionIntent, directorSheet, proseText, presentHints, recalledMemoryEntities = [] } = params;
  const meterSchemaDoc = meta.meters
    .map((m) => `${m.key}（${m.label}${m.allowChroniclerDecrease === false ? '，禁止输出负数delta' : ''}）`)
    .join('、');
  const bucketSchemaDoc = meta.buckets.map((b) => `${b.key}（${b.label}）`).join('、');
  const listSchemaDoc = (meta.lists || []).map((l) => `${l.key}（${l.label}）`).join('、');
  // #1 视野对齐：放宽至与 Pass 2 一致的 80 条活跃 Open Loops，确保早期伏笔闭环时可见原 loopId
  const activeLoopsDigest = state.openLoops
    .filter((l) => l.status === 'open' || l.status === 'progressed')
    .slice(-80)
    .map(
      (l) =>
        `${l.loopId}:${l.title}[${l.status}${l.triggerAfterDay !== undefined ? `·预计第${l.triggerAfterDay}日` : ''}]`,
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
      const locTag = c.location ? `｜所在：${c.location}` : '';
      return `- ${name}（${c.status}｜${c.role}${locTag}）：Core=${c.cse?.core || ''}｜Adaptive=${c.cse?.adaptive || ''}｜Situational=${c.cse?.situational || ''}${stances ? `｜单向态度：${stances}` : ''}`;
    })
    .join('\n');

  // #1 视野对齐：全量纳入 private 秘密 + 优先按在场/提及相关性纳入最多 80 条 local 事实，防重复造 ID
  const privateFacts = state.epistemicFacts.filter((f) => f.visibility === 'private');
  const localFacts = state.epistemicFacts.filter((f) => f.visibility === 'local');
  const matchedLocal = localFacts.filter((f) =>
    focusCharNames.some((n) => f.knownBy.includes(n) || f.summary.includes(n)),
  );
  const matchedIds = new Set(matchedLocal.map((f) => f.factId));
  const restLocal = localFacts.filter((f) => !matchedIds.has(f.factId));
  const keptMatched = matchedLocal.slice(-80);
  const remainBudget = Math.max(0, 80 - keptMatched.length);
  const keptRest = remainBudget > 0 ? restLocal.slice(-remainBudget) : [];
  const selectedLocal = [...keptRest, ...keptMatched];
  const relevantFacts = [...privateFacts, ...selectedLocal];
  const factsSnap = relevantFacts
    .map((f) => `- ${f.factId} [${f.visibility}] 已知:[${f.knownBy.join('、')}]：${f.summary}`)
    .join('\n');

  return {
    meterSchemaDoc,
    bucketSchemaDoc,
    listSchemaDoc,
    activeLoopsDigest,
    focusCharNames,
    presentCseSnap,
    factsSnap,
  };
}

export async function runChroniclerAndOptions(params: {
  meta: WorldPackMeta;
  preset: PresetDocument;
  presetEngine: PresetEngine;
  state: LiveWorldState;
  actionIntent: ActionIntent;
  directorSheet: DirectorBeatSheet;
  proseText: string;
  presentHints: string[];
  recalledMemoryEntities?: string[];
  recentArcTags: string[];
  enableOptions: boolean;
  textRules?: TextTransformRule[];
  currentMeters?: Record<string, number>;
  deps?: { callAnthropicJson?: typeof callAnthropicJson };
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
}> {
  const cfg = getEngineConfig();
  const callJsonFn = params.deps?.callAnthropicJson ?? callAnthropicJson;
  const {
    meta,
    preset,
    presetEngine,
    state,
    actionIntent,
    directorSheet,
    proseText,
    presentHints,
    recalledMemoryEntities = [],
    recentArcTags,
    enableOptions,
    textRules,
    currentMeters,
    signal,
  } = params;
  const cleanProseText = sanitizeProseForPrompt(proseText, textRules ?? getGlobalTextRules());
  const presetVars = { protagonist: meta.protagonistName, companion: meta.companionName };
  const optionsPreset = enableOptions ? presetEngine.compileForAgent(preset, 'options', presetVars) : null;
  const dims =
    meta.narrativeGuidance.optionDimensions.length > 0
      ? meta.narrativeGuidance.optionDimensions
      : ['积极破局', '情感互动', '暗中探查', '借势应对', '稳健蓄力'];

  const protectedMeterKeys = new Set(
    meta.meters.filter((m) => m.allowChroniclerDecrease === false).map((m) => m.key),
  );
  const {
    meterSchemaDoc,
    bucketSchemaDoc,
    listSchemaDoc,
    activeLoopsDigest,
    presentCseSnap,
    factsSnap,
  } = buildChroniclerPromptInputs({
    meta,
    state,
    actionIntent,
    directorSheet,
    proseText: cleanProseText,
    presentHints,
    recalledMemoryEntities,
  });

  const optionsIntro = enableOptions
    ? `\n三、**5 个差异化行动选项 nextOptions**（供玩家下一轮点选，参考维度：${dims.join('、')}）。`
    : '';
  const optionsSchemaBlock = enableOptions
    ? `,\n  "nextOptions": [\n    { "dimension": "${dims[0]}", "label": "8-15字标题", "actionText": "25-55字第一人称行动(不擅自触发扣分付费技能)" }\n  ]`
    : '';
  const optionsTailHint = enableOptions
    ? '，nextOptions 输出 5 个不同维度的精选行动选项。'
    : '（本档已关闭策略选项，切勿输出 nextOptions 字段）。';

  const system = `你是「造梦工坊」的【精密场记、证据化记忆编修官${enableOptions ? '与下一步选项策划师' : ''}（Pass 3 Chronicler）】。
请从刚刚生成的本轮小说正文中，一次输出合法严格的纯 JSON，包含以下部分：
一、**完整证据化 FloorMemory 档案卡**（含可选 \`arcTag\` 跨轮事件弧短标签，供千轮后精准回溯原话、行动、承诺与事件因果链）；
二、**严格符合 Schema 的 DomainEvent 数组**（供状态树、CSE 三层人物状态与未决事项表确定性重放）；${optionsIntro}

【八大铁律（防脏库、防人物分裂、防 JSON 报错、保千轮记忆）】
1. **严格 JSON 语法**：禁止输出任何注释（不要写 //），所有字符串值内部引用对白一律使用中文弯引号“”或「」，严禁在字符串内部出现未转义的英文双引号！
2. **严格使用规范人物名**：优先复用「已有档案人物」中的规范全名，严禁把已知人物改写成别称/官衔导致人物分裂；只记录正文里真实发生的变化，未变动的人物或账本绝不要重复发事件。
3. **受保护数值槽防越权**：可用数值槽 [${meterSchemaDoc || '无'}]。标注禁止负数 delta 的槽位，付费消耗已由确定性引擎自动入账，严禁输出负数 delta 或使用 \`setValue\` 向下覆写该槽位！${meta.narrativeGuidance.chroniclerExtraRules ? `补充：${meta.narrativeGuidance.chroniclerExtraRules}` : ''}
4. **CSE 三层职责分离与增量更新（严禁盲覆写）**：对照下方人物当前 CSE 快照，\`cseAdaptive\` **仅记录人物自身的长期底色/创伤/格局目标转变**（请在原有 \`Adaptive\` 基础上做增量精炼合并 ≤120 字，切勿遗失旧底色）；**凡对特定他人的信任/防备/好恶态度一律写入 \`stances\` 数组**（支持同事件多对象，严禁塞进 \`cseAdaptive\`）；人物明确跨城/跨驻地迁徙时填写 \`location\`（尽量带大区前缀，如「北境·云州大营」）。稳固的 \`cseCore\` 若无重大颠覆请勿改动。
5. **独立承诺与未决事项（OPEN_LOOP_UPSERTED）与事件弧（arcTag）**：新承诺/约定/暗号/伏笔/威胁发 \`open\`（若有明确未来触发天数可填 \`triggerAfterDay = 当前已历天数 + 延迟天数\`）；已有事项进展或完结务必沿用原 \`loopId\` 发 \`progressed/resolved/broken\`。若本回属于某条连续多轮事件线，请为 \`floorMemory.arcTag\` 复用或起一个 4–10 字简短事件弧标签（如「假银私铸案」），纯日常过渡留空串。
6. **严禁凭空生造远方危机**：仅当本轮发生大跨度跳日（\`daysDelta >= 15\`）或玩家主动打听外部风声时，才顺手在已有未决线索中推进合理进展。
7. **野生 NPC 两级漏斗 & 永久墓碑**：一次性路人 \`NPC_CREATED(tier:"minor")\`；收编或重要帮手 \`tier:"promoted"\`；死亡必发 \`ENTITY_DIED\`。
8. **知情隔离（FACT_LEARNED）与精确时间推进**：对照下方已有 \`epistemicFacts\`，若某条秘密被新角色知晓请**复用原 \`factId\`** 追加知情者，绝不重复造 ID；私密认知 \`visibility:"private"\`（仅当只有主角一人知晓时可用，\`knownBy=["${meta.protagonistName}"]\`）；仅真实跨日/换地/变天发 \`CLOCK_ADVANCED\`。

【events 各类型精确字段规范（严格按字段名输出，未用可选字段直接省略勿写 null）】
- CLOCK_ADVANCED: { "type":"CLOCK_ADVANCED", "daysDelta":整数, "newYearCrossed":布尔, "eraDate"?, "location"?, "weather"?, "phase"?, "scriptState"? }
- METER_CHANGED: { "type":"METER_CHANGED", "meterKey":"槽键", "delta":数值, "setValue"?, "reason":"说明" }
- PROTAGONIST_UPDATED: { "type":"PROTAGONIST_UPDATED", "health"?, "rankTitle"?, "currentFocus"? }
- ENTITY_UPDATED: { "type":"ENTITY_UPDATED", "name":"人物规范名", "status"?:"未登场|活跃|外放退场|已故", "role"?, "attitude"?, "delta"?, "location"?:"当前驻地/大区", "cseCore"?, "cseAdaptive"?:"仅自身长期底色(增量合并)", "cseSituational"?:"当下临场情绪", "stances"?:[{ "toward":"目标人物规范名", "stance":"单向态度描述", "visibility"?:"private|observable|expressed", "quote"?:"原话" }], "cseVisibility"?:"private|observable|expressed", "cseQuote"? }
- ENTITY_DIED: { "type":"ENTITY_DIED", "name":"人物规范名", "tombstone":"姓名（死因）", "cause"? }
- NPC_CREATED: { "type":"NPC_CREATED", "name":"人物名", "tier":"minor|promoted", "role":"身份", "attitude"?, "delta"?, "location"? }
- BUCKET_UPDATED: { "type":"BUCKET_UPDATED", "bucketKey":"桶键", "entryKey":"条目名", "value":"内容", "deviationNote"? }
- LIST_UPDATED: { "type":"LIST_UPDATED", "listKey":"列表键", "op":"upsert|remove", "name":"物件/条目名", "detail":"简述", "tag"?, "count"?:整数 }
- OPEN_LOOP_UPSERTED: { "type":"OPEN_LOOP_UPSERTED", "loopId":"loop_xxx", "kind":"promise|appointment|clue|threat|secret_code|task", "title":"简短标题", "detail":"详情", "owner"?, "counterparty"?, "dueHint"?, "triggerAfterDay"?:整数, "exactQuote"?, "status":"open|progressed|resolved|broken|abandoned", "resolutionNote"? }
- FACT_LEARNED: { "type":"FACT_LEARNED", "factId":"fact_xxx", "summary":"事实概要", "visibility":"private|local|public", "knownBy":["规范名"], "quote"? }
${optionsPreset?.coldText ? `\n【行动选项风味参考】\n${optionsPreset.coldText.slice(0, 800)}` : ''}`;

  const metersSnap = meta.meters
    .map((m) => `${m.label}(${m.key})=${state.protagonist.meters[m.key] ?? 0}${m.unit || ''}`)
    .join('｜');

  const bucketSnap = meta.buckets
    .map((b) => {
      const entries = Object.entries(state.buckets[b.key] || {});
      return `${b.label}(${b.key}): ${entries.map(([k, v]) => `${k}=${v}`).join('；') || '空'}`;
    })
    .join('\n');

  const listSnap = (meta.lists || [])
    .map((l) => {
      const items = (state.lists || {})[l.key] || [];
      return `${l.label}(${l.key}): ${items.map((it) => `${it.name}${it.count !== undefined ? `×${it.count}` : ''}(${it.detail})`).join('；') || '空'}`;
    })
    .join('\n');

  const user = `【本轮前的世界快照】
时空：${state.world.eraDate}（已历${state.world.elapsedYears}年/${state.world.elapsedDays}天）｜地点：${state.world.location}｜天气：${state.world.weather}｜阶段：${state.world.phase}（${state.world.phaseName}）
主角：${state.protagonist.name}｜${metersSnap || '无数值槽'}
已有档案人物（规范主键）：${Object.keys(state.characters).join('、')}
近期活跃事件弧标签（arcTag，同事件线请优先复用）：${recentArcTags.join('、') || '暂无'}
已有未决事项（Open Loops）：${activeLoopsDigest || '无'}
在场/关联人物当前 CSE 快照：
${presentCseSnap || '（无特定在场人物快照）'}
近期相关知情事实（已有 factId，变更知情名单请复用原 ID）：
${factsSnap || '（暂无）'}
可用账本桶 bucketKey：${bucketSchemaDoc || '无'}
当前账本：
${bucketSnap || '无'}${listSchemaDoc ? `\n可用轻量列表 listKey：${listSchemaDoc}\n当前列表：\n${listSnap}` : ''}

【玩家本轮输入】
${actionIntent.text}

【本轮新生成的小说正文】
${cleanProseText.slice(0, 16000)}

请仅输出严格合法的 JSON（无注释、无 Markdown 以外文字），结构如下：
{
  "floorMemory": {
    "summary": "200-350字高密度客观剧情摘要（不注水，仅作高纯度检索索引）",
    "arcTag": "4-10字连续事件弧短标签(纯日常留空串)",
    "presentEntities": ["在场人物规范名"],
    "mentionedEntities": ["被提及但未在场的人物或势力"],
    "locations": ["涉及地点"],
    "keyActions": [{ "actor": "施动者", "target": "对象", "action": "行动", "outcome": "须标明：已完成 / 尝试未果 / 被打断 / 仅口头打算，严禁把未遂写成已成" }],
    "exactQuotes": [{ "speaker": "说话人", "quote": "关键原话或承诺(用中文引号或无引号)", "context": "语境" }],
    "commitments": ["新立下的承诺、约定变更或悬念"],
    "infoTransfers": [{ "from": "告知者", "to": "听者", "content": "传递的信息" }],
    "notableDetails": ["外貌特征/物件暗记/精确数字/药性忌口/暗号细节/物理痕迹等易漏微锚点(无则空数组)"],
    "privateNotes": "私密算计或未宣之于口的底牌(涉及非主角私密请加「人物名：…」前缀；无则空串)"
  },
  "events": [
    { "type": "CLOCK_ADVANCED|METER_CHANGED|PROTAGONIST_UPDATED|ENTITY_UPDATED|ENTITY_DIED|NPC_CREATED|BUCKET_UPDATED|LIST_UPDATED|OPEN_LOOP_UPSERTED|FACT_LEARNED" }
  ]${optionsSchemaBlock}
}
注意：events 仅放本轮真实发生的 1-7 条有效事件（不要输出占位符模板）${optionsTailHint}`;

  try {
    const res = await callJsonFn<ChroniclerOutput>({
      endpoint: cfg.logic,
      system: [{ text: system, cache: true }],
      messages: [{ role: 'user', content: user }],
      effort: cfg.logic.effort,
      timeoutMs: cfg.logic.timeoutMs || 180_000,
      signal,
    });

    const validEvents: DomainEventPayload[] = [];
    const droppedEvents: DroppedEventInfo[] = [];
    const allRawEvents = Array.isArray(res.data.events) ? res.data.events : [];
    const rawEvents = allRawEvents.slice(0, 24);
    if (allRawEvents.length > 24) {
      droppedEvents.push({
        type: 'OVERFLOW',
        reason: `truncated_${allRawEvents.length - 24}_events_over_cap_24`,
      });
    }
    for (const rawEv of rawEvents) {
      const rawType =
        rawEv && typeof rawEv === 'object' && !Array.isArray(rawEv) && typeof (rawEv as Record<string, unknown>).type === 'string'
          ? String((rawEv as Record<string, unknown>).type)
          : 'unknown';
      const cleaned = sanitizeRawDomainEvent(rawEv);
      if (!cleaned) {
        droppedEvents.push({ type: rawType, reason: 'invalid_event_object' });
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
      if (
        parsed.data.type === 'METER_CHANGED' &&
        protectedMeterKeys.has(parsed.data.meterKey)
      ) {
        if (parsed.data.delta < 0) {
          parsed.data.delta = 0;
        }
        if (parsed.data.setValue !== undefined) {
          const curVal = Number(
            currentMeters?.[parsed.data.meterKey] ??
              state.protagonist.meters[parsed.data.meterKey] ??
              0,
          );
          if (!Number.isFinite(curVal) || parsed.data.setValue < curVal) {
            delete parsed.data.setValue;
          }
        }
      }
      validEvents.push(parsed.data);
    }

    const fm = res.data.floorMemory || {};
    const summary = (
      fm.summary ||
      res.data.l1Summary ||
      `${state.world.eraDate}于${state.world.location}：${directorSheet.sceneSummary}`
    )
      .trim()
      .slice(0, 4000);
    const arcTag = typeof fm.arcTag === 'string' && fm.arcTag.trim() ? fm.arcTag.trim().slice(0, 24) : undefined;
    const presentEntities = (
      Array.isArray(fm.presentEntities)
        ? fm.presentEntities.filter(Boolean)
        : Array.isArray(res.data.entitiesInvolved)
          ? res.data.entitiesInvolved.filter(Boolean)
          : directorSheet.presentCharacters
    ).slice(0, 24);
    const mentionedEntities = Array.isArray(fm.mentionedEntities) ? fm.mentionedEntities.filter(Boolean) : [];
    const locations =
      Array.isArray(fm.locations) && fm.locations.length > 0
        ? fm.locations.filter(Boolean)
        : [state.world.location];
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
      : res.data.keyQuote
        ? [{ speaker: '', quote: String(res.data.keyQuote), context: '关键原话' }]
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
      enableOptions && Array.isArray(res.data.nextOptions)
        ? res.data.nextOptions
            .filter((o) => o && (o.actionText || o.label))
            .slice(0, 6)
            .map((o, idx) => ({
              id: `opt_${idx + 1}`,
              dimension: String(o.dimension || dims[idx % dims.length] || '行动'),
              label: String(o.label || `选项 ${idx + 1}`),
              actionText: String(o.actionText || o.label || ''),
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
    };
  }
}

export function buildL2SliceDigest(
  sliceTurns: TurnRecord[],
  floorMemMap: Map<string, FloorMemoryRecord>,
  textRules?: TextTransformRule[],
): string {
  const effectiveRules = textRules ?? getGlobalTextRules();
  return sliceTurns
    .map((t) => {
      const cleanProse = sanitizeProseForPrompt(t.proseText, effectiveRules);
      if (t.turnIndex === 0) {
        return `[第0回 · 序幕开场背景锚点]\n${cleanProse.slice(0, 900)}`;
      }
      const fm = floorMemMap.get(t.id);
      if (fm?.source === 'user_deleted') {
        // 玩家显式以 suppress 模式抹除该回记忆：重建 L2 卷宗时绝不回退读取原正文复活已删剧情
        return '';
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
  deps?: { callAnthropicJson?: typeof callAnthropicJson };
  signal?: AbortSignal;
}): Promise<{ created: boolean; error?: string }> {
  const { saveStore, lineageTurns, latestTurnId, force, windowOptions, textRules, deps, signal } = params;
  const callJsonFn = deps?.callAnthropicJson ?? callAnthropicJson;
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
          text: '你是长篇交互小说卷宗编修官。请将这一批历史回合的证据档案凝练为一份高信息密度、轻骨架的不可变阶段里程碑史纲（450-600字，不写流水账），务必保留开场背景锚点、所有时间节点、人物生死/身份变动、立下或改写的约定与暗号、重大局势转折与未解伏笔。仅输出 JSON: { "title": "8-14字卷宗名", "summaryText": "..." }',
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
  deps?: { callAnthropicJson?: typeof callAnthropicJson };
  signal?: AbortSignal;
}): Promise<MemoryL2Volume> {
  const { saveStore, volumeId, textRules, deps, signal } = params;
  const callJsonFn = deps?.callAnthropicJson ?? callAnthropicJson;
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
        text: '你是长篇交互小说卷宗编修官。请将这一批历史回合的证据档案凝练为一份高信息密度、轻骨架的不可变阶段里程碑史纲（450-600字，不写流水账），务必保留开场背景锚点、所有时间节点、人物生死/身份变动、立下或改写的约定与暗号、重大局势转折与未解伏笔。仅输出 JSON: { "title": "8-14字卷宗名", "summaryText": "..." }',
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
  compiled?: Pick<CompiledTurnContext, 'presentCharacterHints' | 'recalledMemories'>;
  turn: TurnRecord;
  actionIntent: ActionIntent;
  directorSheet: DirectorBeatSheet;
  expectedProseVersion?: number;
  replaceExisting?: boolean;
  forceOverwriteUserMemory?: boolean;
  signal?: AbortSignal;
  /** 场记阶段回调（供前端显示具体阶段） */
  onStage?: (stage: string) => void;
  /** 报错或降级通知回调 */
  onNotice?: (notice: PipelineNotice) => void;
  /** 可选依赖注入（供离线测试模拟向量失败、畸形事件、L2异常或竞态中止） */
  deps?: { embedSingle?: typeof embedSingle; callAnthropicJson?: typeof callAnthropicJson };
}): Promise<{
  aborted?: boolean;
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
    meta,
    worldPackEntities = [],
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

  const expectedVersion = params.expectedProseVersion ?? turn.proseVersion ?? 1;
  const retrievalCfg = getEngineConfig().retrieval;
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

  if (isStale()) {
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

  onStage?.('场记抽取 + 护栏检查');
  // 仅并发 2 路（Jev 毫秒护栏 + step-5-preview 单次合并场记/CSE/OpenLoops/开关可控选项），杜绝并发争抢！
  const [guardrailRes, chronicler] = await Promise.all([
    runGuardrailCheck({ meta, actionIntent, directorSheet, proseText: turn.proseText, textRules, signal }),
    runChroniclerAndOptions({
      meta,
      preset,
      presetEngine,
      state: stateBeforeTurn,
      actionIntent,
      directorSheet,
      proseText: turn.proseText,
      presentHints,
      recalledMemoryEntities,
      recentArcTags,
      enableOptions: retrievalCfg.enableOptions,
      textRules,
      currentMeters: stateBeforeTurn.protagonist.meters,
      deps: callJsonFn ? { callAnthropicJson: callJsonFn } : undefined,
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
  if (chronicler.degraded) {
    emitNotice({
      level: 'warn',
      stage: 'Pass 3 · 场记抽取',
      title: `第 ${turn.turnIndex} 回场记模型调用失败，已写入原文摘录兜底（可在记忆卡片一键重抽）`,
      detail: chronicler.degradedReason,
    });
  }
  if (chronicler.droppedEvents.length > 0) {
    const sample = chronicler.droppedEvents
      .slice(0, 5)
      .map((d) => `${d.type}(${d.reason})`)
      .join('；');
    emitNotice({
      level: 'warn',
      stage: 'Pass 3 · 事件校验',
      title: `第 ${turn.turnIndex} 回有 ${chronicler.droppedEvents.length} 条畸形领域事件未通过 Schema 校验并已丢弃`,
      detail: sample,
    });
  }

  // 写盘前乐观锁终检：若正文已被润色或任务已被中止，立即放弃落盘绝不写脏库
  if (isStale()) {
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

  const options = chronicler.options;
  const toPersist: Array<{ payload: DomainEventPayload; source: StoredDomainEvent['source'] }> = [];

  // 1. 确定性技能资源扣减（100% 代码控制，绝不交由 LLM 算术决定）
  const sd = directorSheet.skillDecision;
  if (sd.allowed && sd.cost > 0 && sd.costMeterKey) {
    const matchedProse = !sd.proseMatchKeyword || turn.proseText.includes(sd.proseMatchKeyword);
    if (matchedProse || actionIntent.explicitSkill?.skillId === sd.skillId) {
      toPersist.push({
        source: 'system_rule',
        payload: {
          type: 'METER_CHANGED',
          meterKey: sd.costMeterKey,
          delta: -sd.cost,
          reason: `显式发动【${sd.skillLabel || sd.skillId}】${sd.targetName ? `（目标：${sd.targetName}）` : ''}`,
        },
      });
    }
  }

  // 2. 场记抽取的领域事件经 EntityCanonicalizer 别名归一化后落盘
  for (const ev of chronicler.events) {
    toPersist.push({
      source: 'chronicler',
      payload: canonicalizer.canonicalizeEvent(ev),
    });
  }

  const syntheticNewEvents: StoredDomainEvent[] = toPersist.map((ev, idx) => ({
    id: `preview_${idx}`,
    turnId: turn.id,
    layer: getDomainEventLayer(ev.source),
    seq: idx + 1,
    source: ev.source,
    enabled: true,
    payload: ev.payload,
    createdAt: Date.now(),
  }));
  const existingUserEdits = replaceExisting
    ? saveStore
        .getTurnEvents(turn.id)
        .filter((ev) => ev.enabled && (ev.layer ?? getDomainEventLayer(ev.source)) === 2)
    : [];
  const previewEvents = [...syntheticNewEvents, ...existingUserEdits].sort(
    (a, b) =>
      (a.layer ?? getDomainEventLayer(a.source)) - (b.layer ?? getDomainEventLayer(b.source)) ||
      a.seq - b.seq,
  );
  const previewState = projectWorldState(stateBeforeTurn, previewEvents, meta, (n) =>
    canonicalizer.canonicalizeName(n),
  );

  // #6 人工记忆锁：若存在用户手动编辑或抹除的 FloorMemory 且未显式要求覆盖，重同步时予以保留
  const existingFm = replaceExisting ? saveStore.getFloorMemoryByTurnId(turn.id, { includeDeleted: true }) : null;
  const preservedUserMemory = Boolean(
    replaceExisting &&
      (existingFm?.source === 'user' || existingFm?.source === 'user_deleted') &&
      !forceOverwriteUserMemory,
  );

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
    const rawFm = canonicalizer.canonicalizeFloorMemoryInput(chronicler.floorMemory);
    const fm = {
      ...rawFm,
      summary: sanitizeProseForPrompt(rawFm.summary, textRules),
      privateNotes: rawFm.privateNotes
        ? sanitizeProseForPrompt(rawFm.privateNotes, textRules)
        : rawFm.privateNotes,
      exactQuotes: rawFm.exactQuotes.map((q) => ({
        ...q,
        quote: sanitizeProseForPrompt(q.quote, textRules),
      })),
    };
    finalSummary = fm.summary;
    const memSurface = [
      `[第${turn.turnIndex}回·${previewState.world.eraDate}·${previewState.world.location}]${fm.arcTag ? ` 〔事件弧:${fm.arcTag}〕` : ''} ${fm.summary}`,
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
      summary: fm.summary,
      arcTag: fm.arcTag,
      source: chronicler.degraded ? 'fallback_degraded' : 'ai',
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
    options,
    guardrailAlerts,
    floorMemory: floorMemoryPayload,
  });
  if (!commitRes.committed) {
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
  const storedEvents = commitRes.events;
  const newState = saveStore.projectStateAt(turn.id, meta, (n) => canonicalizer.canonicalizeName(n));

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
  } = params;
  const turn = saveStore.getTurn(turnId);
  if (!turn || !turn.parentId) {
    throw new Error('无法对序幕或不存在的回合重同步场记');
  }

  const initialState = saveStore.getInitialState();
  const canonicalizer = new EntityCanonicalizer({ entities: worldPackEntities, state: initialState });
  const stateBeforeTurn = saveStore.projectStateAt(turn.parentId, meta, (n) =>
    canonicalizer.canonicalizeName(n),
  );
  const fallbackSheet: DirectorBeatSheet = turn.directorSheet || {
    generatedBy: 'turbo_deterministic',
    sceneSummary: `第 ${turn.turnIndex} 回润色后重同步`,
    presentCharacters: [meta.protagonistName],
    beats: [],
    skillDecision: { allowed: false, skillId: null, cost: 0 },
    freeSystemLines: [],
    antiComplianceNotes: [],
    safetyNails: [],
    handoffHook: '',
    targetMinChars: meta.styleFingerprint.targetMinChars || 2000,
  };

  const res = await runPass3Aftermath({
    meta,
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
  });

  return {
    ...res,
    turn: saveStore.getTurn(turnId)!,
  };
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
}): Promise<string> {
  const cfg = getEngineConfig();
  const criticPreset = params.presetEngine.compileForAgent(params.preset, 'critic', {
    protagonist: params.meta.protagonistName,
    companion: params.meta.companionName,
  });
  const alertText = params.alerts.map((a) => `- [${a.label}]（置信度 ${Math.round(a.score * 100)}%）`).join('\n');
  const nails = params.meta.narrativeGuidance.safetyNailsDefault.join('；');

  const res = await callAnthropicText({
    endpoint: cfg.logic,
    system: [
      {
        text: `你是「造梦工坊」的【外科手术级终审精修编辑（Critic）】。
你的任务是针对质检护栏抓出的极少数红线瑕疵，对原文做**最小侵入式精准修改**：
1. 完整保留原剧情走向、段落结构、文风与字数；
2. 彻底清除被标记的违规瑕疵（本世界观红线参考：${nails || '严守设定与知情隔离'}）；
3. 直接输出修正后的完整纯小说正文，不要加任何前言、说明或 XML 标签。
${criticPreset.coldText}
${criticPreset.hotText}`,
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
  return applyTextRules(res.text.trim() || params.proseText, textRules, 'on_store');
}

/**
 * 自然语言手写状态变更解析器（上帝指令，100% 声明式通用）
 */
export async function parseManualStateInstruction(params: {
  instruction: string;
  state: LiveWorldState;
  meta: WorldPackMeta;
  onNotice?: (notice: PipelineNotice) => void;
  deps?: { callAnthropicJson?: typeof callAnthropicJson };
}): Promise<DomainEventPayload[]> {
  const { instruction, state, meta, onNotice, deps } = params;
  const callJsonFn = deps?.callAnthropicJson ?? callAnthropicJson;
  const cfg = getEngineConfig();
  const daysPerYear = meta.calendarConfig.daysPerYear || 365;
  const meterKeys = meta.meters.map((m) => `${m.key}(${m.label})`).join('、');
  const bucketKeys = meta.buckets.map((b) => `${b.key}(${b.label})`).join('、');
  const listKeys = (meta.lists || []).map((l) => `${l.key}(${l.label})`).join('、');

  const res = await callJsonFn<{ events: unknown[] }>({
    endpoint: cfg.logic,
    system: [
      {
        text: `你是「造梦工坊」的【上帝指令状态编译器】。将玩家的一句自然语言状态修改指令，准确转换为标准 DomainEvent JSON 数组。
可用数值槽 meterKey：${meterKeys || '自定义'}
可用账本桶 bucketKey：${bucketKeys || '自定义'}
可用对象列表 listKey：${listKeys || '自定义'}
严格遵守以下事件 Schema：
- { "type": "CLOCK_ADVANCED", "daysDelta": 整数, "newYearCrossed": 布尔, "eraDate": "可选", "location": "可选", "weather": "可选", "phase": 整数可选, "scriptState": "可选" }
- { "type": "METER_CHANGED", "meterKey": "槽位键", "delta": 数值, "setValue": 可选直接覆写值, "reason": "说明", "health": "可选", "rankTitle": "可选", "currentFocus": "可选" }
- { "type": "PROTAGONIST_UPDATED", "health": "可选", "rankTitle": "可选", "currentFocus": "可选" }
- { "type": "ENTITY_UPDATED", "name": "人物名", "tier": "core|vip|promoted|minor", "status": "未登场|活跃|外放退场|已故", "role": "可选", "attitude": "可选", "delta": "可选", "location": "可选", "title": "可选", "children": "可选(如 某名（生于第2年）)", "cseAdaptive": "可选", "cseSituational": "可选", "stances": [{"toward": "目标人物", "stance": "态度"}] }
- { "type": "ENTITY_DIED", "name": "人物名", "tombstone": "姓名（死因）", "cause": "死因" }
- { "type": "NPC_CREATED", "name": "人物名", "tier": "minor|promoted", "role": "身份", "attitude": "态度", "delta": "简介", "location": "可选" }
- { "type": "BUCKET_UPDATED", "bucketKey": "桶键", "entryKey": "条目名", "value": "内容", "deviationNote": "可选" }
- { "type": "LIST_UPDATED", "listKey": "列表键", "op": "upsert|remove", "name": "名称", "detail": "详情", "tag": "可选", "count": 整数可选 }
- { "type": "OPEN_LOOP_UPSERTED", "loopId": "loop_manual_xxx", "kind": "promise|appointment|clue|threat|secret_code|task", "title": "标题", "detail": "详情", "status": "open|progressed|resolved|broken|abandoned" }
- { "type": "FACT_LEARNED", "factId": "fact_manual_xxx", "summary": "内容", "visibility": "private|local|public", "knownBy": ["人名"] }
注意：若玩家要求“跳过 N 年”，务必设 daysDelta = N * ${daysPerYear} 并相应顺延 eraDate（除非指令明确变更纪年名）。仅输出 JSON: { "events": [...] }`,
      },
    ],
    messages: [
      {
        role: 'user',
        content: `【当前世界状态】${state.world.eraDate}（已历${state.world.elapsedYears}年/${state.world.elapsedDays}天）｜阶段=${state.world.phase}｜地点=${state.world.location}｜数值槽=${JSON.stringify(state.protagonist.meters)}
【玩家手写指令】${instruction}`,
      },
    ],
    effort: cfg.logic.fastEffort,
    timeoutMs: Math.max(120_000, cfg.logic.timeoutMs || 180_000),
  });

  const out: DomainEventPayload[] = [];
  const droppedEvents: DroppedEventInfo[] = [];
  for (const raw of Array.isArray(res.data.events) ? res.data.events : []) {
    const rawType =
      raw && typeof raw === 'object' && !Array.isArray(raw) && typeof (raw as Record<string, unknown>).type === 'string'
        ? String((raw as Record<string, unknown>).type)
        : 'unknown';
    const cleaned = sanitizeRawDomainEvent(raw);
    if (!cleaned) {
      droppedEvents.push({ type: rawType, reason: 'invalid_event_object' });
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
