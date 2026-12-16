import { z } from 'zod';
import type { FloorMemoryRecord } from '../../shared/types.js';
import { getEngineConfig } from '../config.js';
import type { SaveStore } from '../db/save-store.js';
import { callJevBatch } from '../llm/jev.js';
import { callTextLlm } from '../llm/text-llm.js';
import {
  formatFloorMemoryForRerank,
  type FullProseTurnPayload,
} from '../llm/retrieval.js';
import {
  extractFocusedLineSnippets,
  selectTimeBucketDiverse,
  type AliasGroupIndex,
} from './recall-primitives.js';
import {
  buildIndexedVolumeDigest,
  filterQueryableL2Volumes,
  isHeavyThinkingModel,
  scoreL2VolumesForQuery,
} from './recall-escape-hatch.js';

export const MAX_HOPS = 3;
export const COPILOT_DEEP_PROBE_BUDGET_MS = 18_000;
export const MAX_DIRECT_READ_TURNS = 4;

const probeTurnRangeSchema = z
  .tuple([z.number().int().min(1), z.number().int().min(1)])
  .optional();

const probeDoneFields = {
  done: z.boolean().optional(),
  reason: z.string().max(300).optional(),
};

/**
 * Copilot 深度考据规划器的单步工具调用协议。
 * 规划器每轮只选择一个只读工具；done=true 表示证据已足够并提前终止。
 */
export const CopilotProbeStepSchema = z.discriminatedUnion('tool', [
  z.object({
    tool: z.literal('search_volumes'),
    query: z.string().trim().min(1).max(400),
    limit: z.number().int().min(1).max(6).optional(),
    ...probeDoneFields,
  }),
  z.object({
    tool: z.literal('grep_prose'),
    groups: z
      .array(z.array(z.string().trim().min(1).max(120)).min(1).max(6))
      .min(1)
      .max(4),
    turnRange: probeTurnRangeSchema,
    limit: z.number().int().min(1).max(8).optional(),
    ...probeDoneFields,
  }),
  z.object({
    tool: z.literal('list_character_timeline'),
    character: z.string().trim().min(1).max(120),
    turnRange: probeTurnRangeSchema,
    limit: z.number().int().min(1).max(8).optional(),
    ...probeDoneFields,
  }),
  z.object({
    tool: z.literal('read_turn_prose'),
    turnIndex: z.number().int().min(1),
    radius: z.number().int().min(0).max(1).optional(),
    ...probeDoneFields,
  }),
]);
export type CopilotProbeStep = z.infer<typeof CopilotProbeStepSchema>;

const CopilotPlannerDoneSchema = z.object({
  done: z.literal(true),
  note: z.string().max(300).optional(),
  reason: z.string().max(300).optional(),
});

type ProbeStore = Pick<
  SaveStore,
  'getArchivedMemoriesForProbe' | 'getLineageProseForTurns' | 'getLineageL2Volumes' | 'getDeletedTurnIndexes'
>;

export interface CopilotProbeToolExecutionContext {
  saveStore: ProbeStore;
  headTurnId: string;
  l1WindowTurnIds: Set<string>;
  aliasGroups: AliasGroupIndex;
  protagonistName?: string;
  sanitizeForPrompt: (text: string) => string;
  /** 当前 L1 滑窗最早回合号；仅用于过滤与滑窗重叠的 L2 卷宗 */
  windowStartTurnIndex?: number;
  /** 本次查证剩余可直接读取无损原稿的回合数（总上限 4） */
  directProseTurnLimit?: number;
  /** 此前已由 read_turn_prose 直读过的回合（用于避免重复占用剩余配额） */
  alreadyDirectReadTurnIds?: Set<string>;
}

export interface CopilotDirectProse {
  turnIndex: number;
  userInput: string;
  proseText: string;
  /** 原稿超过直读上限被截断时置真，并记录原始字数 */
  truncated?: boolean;
  originalLength?: number;
}

export interface CopilotProbeToolResult {
  tool: CopilotProbeStep['tool'];
  observation: string;
  candidateMemories: FloorMemoryRecord[];
  snippetsByTurnId: Map<string, string[]>;
  directProseByTurnId: Map<string, CopilotDirectProse>;
  visitedTurnIds: string[];
  anchors: number[];
}

function emptyToolResult(tool: CopilotProbeStep['tool'], observation: string): CopilotProbeToolResult {
  return {
    tool,
    observation,
    candidateMemories: [],
    snippetsByTurnId: new Map(),
    directProseByTurnId: new Map(),
    visitedTurnIds: [],
    anchors: [],
  };
}

function clip(text: string, maxChars: number): string {
  const cleaned = text.trim();
  if (cleaned.length <= maxChars) return cleaned;
  return `${cleaned.slice(0, Math.max(0, maxChars - 1))}…`;
}

function expandAliasTerms(terms: string[], aliasGroups: AliasGroupIndex): string[] {
  return [
    ...new Set(
      terms.flatMap((term) => {
        const clean = term.trim();
        if (!clean) return [];
        return aliasGroups.termToGroup.get(clean.toLowerCase()) || [clean];
      }),
    ),
  ].filter((term) => term.length >= 2);
}

function sortedRange(range: [number, number] | undefined): [number, number] | undefined {
  if (!range) return undefined;
  return [Math.min(range[0], range[1]), Math.max(range[0], range[1])];
}

/**
 * 只读工具执行器：基于 SaveStore 的父血统（排除第 0 回、L1 滑窗、未来与 user_deleted）；
 * 该函数自身不调用任何模型，也不写库。
 */
export function executeCopilotProbeTool(
  params: CopilotProbeToolExecutionContext & { step: CopilotProbeStep },
): CopilotProbeToolResult {
  const { step, saveStore, headTurnId, l1WindowTurnIds } = params;

  if (step.tool === 'search_volumes') {
    const allVolumes = saveStore.getLineageL2Volumes(headTurnId);
    const deletedTurnIndexes = saveStore.getDeletedTurnIndexes(headTurnId);
    const volumes = filterQueryableL2Volumes({
      volumes: allVolumes,
      windowStartTurnIndex: params.windowStartTurnIndex,
      deletedTurnIndexes,
    });
    const limit = Math.min(6, step.limit ?? 4);
    const scoring = scoreL2VolumesForQuery({
      volumes,
      userInput: step.query,
      focusEntities: [],
      aliasGroups: params.aliasGroups,
      protagonistName: params.protagonistName,
    });
    const top = scoring.hits.slice(0, limit);
    const anchors = [...new Set(top.flatMap((hit) => hit.anchors))].sort((a, b) => a - b);
    const observation = top.length === 0
      ? '卷宗索引无命中。可换用更具体的关键词，或调用 grep_prose 直接检索旧正文。'
      : top
          .map((hit, index) => {
            const sanitizedVolume = {
              ...hit.volume,
              title: params.sanitizeForPrompt(hit.volume.title),
              summaryText: params.sanitizeForPrompt(hit.volume.summaryText),
            };
            const digest = buildIndexedVolumeDigest({ ...hit, volume: sanitizedVolume }, 480);
            return `${index + 1}. ${digest}`;
          })
          .join('\n');
    return {
      ...emptyToolResult(step.tool, observation),
      anchors,
    };
  }

  const allowed = saveStore
    .getArchivedMemoriesForProbe(headTurnId, l1WindowTurnIds)
    .sort((a, b) => a.turnIndex - b.turnIndex);

  if (step.tool === 'grep_prose') {
    const range = sortedRange(step.turnRange);
    const pool = allowed.filter(
      (memory) => !range || (memory.turnIndex >= range[0] && memory.turnIndex <= range[1]),
    );
    if (pool.length === 0) {
      return emptyToolResult(step.tool, '该回合范围内没有可检索的已归档历史记忆。');
    }
    const groups = step.groups
      .map((group) => expandAliasTerms(group, params.aliasGroups))
      .filter((group) => group.length > 0);
    if (groups.length === 0) {
      return emptyToolResult(step.tool, '检索词组均为过短词或被过滤，请提供更具体的词或别名。');
    }
    const prose = saveStore.getLineageProseForTurns(
      headTurnId,
      pool.map((memory) => memory.turnId),
      l1WindowTurnIds,
    );
    const hits: Array<{
      memory: FloorMemoryRecord;
      count: number;
      fullAnd: boolean;
      snippets: string[];
    }> = [];
    for (const memory of pool) {
      const text = params.sanitizeForPrompt(prose.get(memory.turnId)?.proseText || '');
      if (!text) continue;
      const lower = text.toLowerCase();
      const matches = groups.map((group) => group.filter((term) => lower.includes(term.toLowerCase())));
      const fullAnd = matches.every((group) => group.length > 0);
      const anyOr = matches.some((group) => group.length > 0);
      if (!fullAnd && !anyOr) continue;
      const matchedTerms = [
        ...new Set(fullAnd ? matches.flat() : groups.flat().filter((term) => lower.includes(term.toLowerCase()))),
      ];
      hits.push({
        memory,
        count: matchedTerms.length,
        fullAnd,
        snippets: extractFocusedLineSnippets(text, matchedTerms, {
          contextLines: 3,
          maxChars: 420,
          maxSnippets: 2,
        }),
      });
    }
    if (hits.length === 0) {
      return emptyToolResult(step.tool, '旧正文中没有命中这些词组；可扩大回合范围或改用别名。');
    }
    const matched = hits.some((hit) => hit.fullAnd) ? hits.filter((hit) => hit.fullAnd) : hits;
    matched.sort((a, b) => b.count - a.count || b.memory.turnIndex - a.memory.turnIndex);
    const limit = Math.min(8, step.limit ?? 6);
    const limited = matched.slice(0, limit);
    const distribution = matched
      .slice(0, 24)
      .map((hit) => `T${hit.memory.turnIndex}(${hit.count})`)
      .join('、');
    const detail = limited.map((hit, index) => {
      const snippetText = hit.snippets.length > 0
        ? hit.snippets.map((snippet) => clip(snippet, 360)).join(' / ')
        : clip(params.sanitizeForPrompt(hit.memory.summary), 240);
      return `${index + 1}. [第${hit.memory.turnIndex}回] ${clip(params.sanitizeForPrompt(hit.memory.summary), 160)}｜${snippetText}`;
    }).join('\n');
    const result = emptyToolResult(
      step.tool,
      `命中轮次：${distribution}${matched.length > 24 ? ' …' : ''}\n${detail}`,
    );
    for (const hit of limited) {
      result.candidateMemories.push(hit.memory);
      result.visitedTurnIds.push(hit.memory.turnId);
      if (hit.snippets.length > 0) result.snippetsByTurnId.set(hit.memory.turnId, hit.snippets);
    }
    return result;
  }

  if (step.tool === 'list_character_timeline') {
    const range = sortedRange(step.turnRange);
    const terms = expandAliasTerms([step.character], params.aliasGroups).map((term) => term.toLowerCase());
    const matches = allowed.filter((memory) => {
      if (range && (memory.turnIndex < range[0] || memory.turnIndex > range[1])) return false;
      const names = [...memory.presentEntities, ...memory.mentionedEntities].map((name) => name.toLowerCase());
      return terms.some((term) => names.some((name) => name.includes(term)));
    });
    if (matches.length === 0) {
      return emptyToolResult(step.tool, '该人物的已归档时间线中没有命中回合。');
    }
    const limit = Math.min(8, step.limit ?? 6);
    const chosen = matches.length <= limit
      ? matches
      : selectTimeBucketDiverse(matches, limit).sort((a, b) => a.turnIndex - b.turnIndex);
    const result = emptyToolResult(
      step.tool,
      chosen
        .map(
          (memory, index) =>
            `${index + 1}. [第${memory.turnIndex}回] ${clip(params.sanitizeForPrompt(memory.eraDate), 16)} · ${clip(params.sanitizeForPrompt(memory.location), 24)} · ${clip(params.sanitizeForPrompt(memory.summary), 240)}`,
        )
        .join('\n'),
    );
    for (const memory of chosen) {
      result.candidateMemories.push(memory);
      result.visitedTurnIds.push(memory.turnId);
    }
    return result;
  }

  if (step.tool === 'read_turn_prose') {
    const target = allowed.find((memory) => memory.turnIndex === step.turnIndex);
    if (!target) {
      return emptyToolResult(
        step.tool,
        `第 ${step.turnIndex} 回不可读取：只能读取父血统中已归档、未抹除且不在 L1 滑窗内的回合；第 0 回、未来回合与 user_deleted 回合物理排除。`,
      );
    }
    const radius = step.radius ?? 0;
    const desiredTurnIndexes = radius === 1
      ? [step.turnIndex, step.turnIndex - 1, step.turnIndex + 1]
      : [step.turnIndex];
    const remainingSlots = Math.max(
      0,
      Math.min(MAX_DIRECT_READ_TURNS, params.directProseTurnLimit ?? MAX_DIRECT_READ_TURNS),
    );
    const desiredMemories = desiredTurnIndexes
      .map((turnIndex) => allowed.find((memory) => memory.turnIndex === turnIndex))
      .filter((memory): memory is FloorMemoryRecord => Boolean(memory));
    const unreadMemories = desiredMemories.filter(
      (memory) => !params.alreadyDirectReadTurnIds?.has(memory.turnId),
    );
    if (desiredMemories.length > 0 && unreadMemories.length === 0) {
      return emptyToolResult(step.tool, '目标及相邻回合已在先前回合读过无损原稿，无需重复读取。');
    }
    const selected = unreadMemories.slice(0, remainingSlots);
    if (selected.length === 0) {
      return emptyToolResult(step.tool, '本次查证的无损原稿直读配额已用尽（上限 4 回）。');
    }
    const prose = saveStore.getLineageProseForTurns(
      headTurnId,
      selected.map((memory) => memory.turnId),
      l1WindowTurnIds,
    );
    const result = emptyToolResult(step.tool, '');
    const observationLines: string[] = [];
    for (const memory of selected) {
      const rawProse = prose.get(memory.turnId)?.proseText || '';
      const cleanProse = params.sanitizeForPrompt(rawProse).trim();
      if (!cleanProse) {
        observationLines.push(`[第${memory.turnIndex}回] 正文为空，未提取原稿。`);
        continue;
      }
      const truncated = cleanProse.length > 6000;
      const capped = truncated ? cleanProse.slice(0, 6000) : cleanProse;
      result.candidateMemories.push(memory);
      result.visitedTurnIds.push(memory.turnId);
      result.directProseByTurnId.set(memory.turnId, {
        turnIndex: memory.turnIndex,
        userInput: prose.get(memory.turnId)?.userInput || '',
        proseText: capped,
        ...(truncated ? { truncated: true, originalLength: cleanProse.length } : {}),
      });
      observationLines.push(
        truncated
          ? `[第${memory.turnIndex}回] 已截取前 ${capped.length.toLocaleString()}/${cleanProse.length.toLocaleString()} 字（未含后半段）：${clip(capped, 700)}`
          : `[第${memory.turnIndex}回] 已读取无损原稿（${capped.length}字）：${clip(capped, 700)}`,
      );
    }
    result.observation = observationLines.join('\n') || '未取得可读正文。';
    return result;
  }

  const unreachable = step as CopilotProbeStep;
  return emptyToolResult(unreachable.tool, '未知的只读工具。');
}

function plannerResultKey(step: CopilotProbeStep): string {
  if (step.tool === 'search_volumes') {
    return `search_volumes|${step.query.trim().toLowerCase()}|${step.limit ?? 4}`;
  }
  if (step.tool === 'grep_prose') {
    const groups = step.groups
      .map((group) => group.map((term) => term.trim().toLowerCase()).sort())
      .map((group) => group.join('|'))
      .join('||');
    return `grep_prose|${groups}|${(step.turnRange || []).join('-')}|${step.limit ?? 6}`;
  }
  if (step.tool === 'list_character_timeline') {
    return `list_character_timeline|${step.character.trim().toLowerCase()}|${(step.turnRange || []).join('-')}|${step.limit ?? 6}`;
  }
  return `read_turn_prose|${step.turnIndex}|${step.radius ?? 0}`;
}

function extractJsonObject(raw: string): string | null {
  const cleaned = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  return cleaned.slice(start, end + 1);
}

function parsePlannerResponse(
  raw: string,
):
  | { kind: 'done' }
  | { kind: 'step'; step: CopilotProbeStep }
  | { kind: 'invalid' } {
  const jsonText = extractJsonObject(raw);
  if (!jsonText) return { kind: 'invalid' };
  try {
    const parsed: unknown = JSON.parse(jsonText);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { kind: 'invalid' };
    const cleaned = Object.fromEntries(
      Object.entries(parsed as Record<string, unknown>).filter(
        ([, value]) => value !== null && value !== undefined,
      ),
    );
    if (cleaned.tool === undefined && CopilotPlannerDoneSchema.safeParse(cleaned).success) return { kind: 'done' };
    if (typeof cleaned.limit === 'number' && Number.isFinite(cleaned.limit)) {
      const maxLimit = cleaned.tool === 'search_volumes' ? 6 : 8;
      cleaned.limit = Math.max(1, Math.min(maxLimit, Math.round(cleaned.limit)));
    }
    if (
      Array.isArray(cleaned.turnRange) &&
      cleaned.turnRange.length === 2 &&
      cleaned.turnRange.every((value) => typeof value === 'number' && Number.isFinite(value))
    ) {
      cleaned.turnRange = cleaned.turnRange
        .map((value) => Math.max(1, Math.round(value as number)))
        .sort((a, b) => (a as number) - (b as number));
    }
    if (typeof cleaned.radius === 'number' && Number.isFinite(cleaned.radius)) {
      cleaned.radius = Math.max(0, Math.min(1, Math.round(cleaned.radius)));
    }
    if (cleaned.tool === 'grep_prose' && Array.isArray(cleaned.groups)) {
      cleaned.groups = cleaned.groups
        .filter(Array.isArray)
        .map((group) =>
          (group as unknown[])
            .filter((term): term is string => typeof term === 'string')
            .map((term) => term.trim())
            .filter(Boolean)
            .slice(0, 6),
        )
        .filter((group) => group.length > 0)
        .slice(0, 4);
    }
    if (cleaned.tool === undefined && cleaned.done === true) {
      return CopilotPlannerDoneSchema.safeParse(cleaned).success
        ? { kind: 'done' }
        : { kind: 'invalid' };
    }
    const step = CopilotProbeStepSchema.safeParse(cleaned);
    if (step.success) return { kind: 'step', step: step.data };
    return { kind: 'invalid' };
  } catch {
    return { kind: 'invalid' };
  }
}

export interface CopilotMultiHopProbeParams extends CopilotProbeToolExecutionContext {
  question: string;
  focusEntities?: string[];
  signal: AbortSignal;
  maxHops?: number;
  timeBudgetMs?: number;
  jevCardMaxChars?: number;
  /** 防御性开关：非深度模式即使被误调用也保持零模型调用 */
  deepPass0?: boolean;
}

export interface CopilotMultiHopProbeResult {
  recovered: FloorMemoryRecord[];
  fullProseByTurnId: Map<string, FullProseTurnPayload>;
  proseSnippetsByTurnId: Map<string, string[]>;
  hops: number;
  degraded: boolean;
  error?: string;
  latencyMs: number;
}

/**
 * Copilot 深度考据专属有界多跳取证器（≤3 跳 / 18s / 仅 fastRewrite）：
 * 只读父血统中的已归档旧卷与旧正文；任一解析失败、超时或中止均降级保留已获证据。
 */
export async function runCopilotMultiHopProbe(
  params: CopilotMultiHopProbeParams,
): Promise<CopilotMultiHopProbeResult> {
  const startedAt = Date.now();
  const empty = (degraded: boolean, error?: string): CopilotMultiHopProbeResult => ({
    recovered: [],
    fullProseByTurnId: new Map<string, FullProseTurnPayload>(),
    proseSnippetsByTurnId: new Map<string, string[]>(),
    hops: 0,
    degraded,
    ...(error ? { error } : {}),
    latencyMs: Date.now() - startedAt,
  });

  if (params.deepPass0 === false) return empty(false);
  const cfg = getEngineConfig();
  const endpoint = cfg.fastRewrite;
  if (!endpoint.apiKey || isHeavyThinkingModel(endpoint)) {
    return empty(true, 'fast_rewrite_unavailable');
  }

  const budgetMs = Math.min(
    COPILOT_DEEP_PROBE_BUDGET_MS,
    Math.max(200, params.timeBudgetMs ?? COPILOT_DEEP_PROBE_BUDGET_MS),
  );
  const deadline = startedAt + budgetMs;
  const maxHops = Math.max(1, Math.min(MAX_HOPS, params.maxHops ?? MAX_HOPS));
  const guard = new AbortController();
  let timedOut = false;
  const abortGuard = () => {
    if (!guard.signal.aborted) guard.abort();
  };
  if (params.signal.aborted) abortGuard();
  else params.signal.addEventListener('abort', abortGuard, { once: true });
  const budgetTimer = setTimeout(() => {
    timedOut = true;
    abortGuard();
  }, budgetMs);
  const signal = guard.signal;

  const observations: string[] = [];
  const executedProbeKeys = new Set<string>();
  const visitedTurnIds = new Set<string>();
  const candidateById = new Map<string, FloorMemoryRecord>();
  const candidateSnippets = new Map<string, string[]>();
  const directById = new Map<string, CopilotDirectProse>();
  const directOrder: string[] = [];
  let hops = 0;
  let degraded = false;
  let error: string | undefined;

  try {
    for (let round = 0; round < maxHops; round += 1) {
      if (signal.aborted) {
        degraded = true;
        error = error || (timedOut ? 'timeout' : 'aborted');
        break;
      }
      const remainingMs = deadline - Date.now();
      if (remainingMs <= 500) {
        degraded = true;
        error = 'timeout';
        break;
      }
      const focusAliases = (params.focusEntities || [])
        .slice(0, 12)
        .map((name) => {
          const group = params.aliasGroups.termToGroup.get(name.toLowerCase()) || [name];
          return `${name}(${group.slice(0, 6).join('/')})`;
        })
        .join('；');
      const prompt = [
        `玩家戏外提问：${clip(params.question, 800)}`,
        `主角：${params.protagonistName || '未知'}`,
        `焦点人物/别名：${focusAliases || '无'}`,
        '可用只读工具（每轮只能选 1 个）：',
        '1. search_volumes：{"tool":"search_volumes","query":"关键词或实体","limit":4}，按卷宗标题/摘要与 [第N回] 锚点查找旧卷。',
        '2. grep_prose：{"tool":"grep_prose","groups":[["同义词A"],["词B"]],"turnRange":[1,999],"limit":6}，组内OR、组间AND，0命中时退化为OR，返回命中轮次分布与聚焦原文片段。',
        '3. list_character_timeline：{"tool":"list_character_timeline","character":"人物名或别名","turnRange":[1,999],"limit":6}。',
        '4. read_turn_prose：{"tool":"read_turn_prose","turnIndex":7,"radius":0}，按回号读取无损原稿，radius 可选 0 或 1，单次查证最多主动读取 4 回。',
        '优先依据卷宗索引中的 [第N回] 锚点直接 read_turn_prose；同一轮回合或同一工具请勿重复请求；证据足够时输出 {"done":true} 提前结束。',
        '你只能读取父血统中已归档且未抹除的旧回合；第 0 回、L1 滑窗与 user_deleted 回合不可读取，也不得编造。',
        `已执行只读观察：\n${observations.length > 0 ? observations.slice(-3).join('\n\n') : '（尚无）'}`,
        '下一轮只输出一个严格 JSON：一个工具调用，或 {"done":true}。不要输出解释文字或 Markdown。',
      ].join('\n');

      let parsedResponse: ReturnType<typeof parsePlannerResponse>;
      try {
        const response = await callTextLlm({
          endpoint,
          system: [
            {
              text: '你是外置大脑的深度考据多跳检索规划器。只做只读检索规划，绝不改写剧情、绝不猜测未读取的事实，只输出严格 JSON。',
            },
          ],
          messages: [{ role: 'user', content: prompt }],
          maxTokens: 600,
          temperature: 0.1,
          thinkingDisabled: endpoint.disableThinking,
          timeoutMs: Math.min(8000, Math.max(500, remainingMs)),
          signal,
          logScope: 'copilot_deep_probe',
        });
        if (signal.aborted) {
          degraded = true;
          error = error || (timedOut ? 'timeout' : 'aborted');
          break;
        }
        parsedResponse = parsePlannerResponse(response.text);
      } catch (err) {
        degraded = true;
        error = timedOut
          ? 'timeout'
          : err instanceof Error
            ? err.message
            : String(err);
        break;
      }
      if (parsedResponse.kind === 'done') break;
      if (parsedResponse.kind === 'invalid') {
        degraded = true;
        error = 'invalid_probe_plan';
        break;
      }
      const step = parsedResponse.step;
      const key = plannerResultKey(step);
      if (executedProbeKeys.has(key)) {
        observations.push(`重复探针已自动去重：${key}`);
        continue;
      }
      executedProbeKeys.add(key);
      hops += 1;

      let result: CopilotProbeToolResult;
      try {
        result = executeCopilotProbeTool({
          ...params,
          step,
          directProseTurnLimit: Math.max(0, MAX_DIRECT_READ_TURNS - directById.size),
          alreadyDirectReadTurnIds: new Set(directById.keys()),
        });
      } catch (err) {
        degraded = true;
        error = err instanceof Error ? err.message : String(err);
        break;
      }
      observations.push(clip(result.observation, 1800));
      for (const memory of result.candidateMemories) {
        if (!visitedTurnIds.has(memory.turnId)) {
          visitedTurnIds.add(memory.turnId);
          candidateById.set(memory.turnId, memory);
        }
      }
      for (const [turnId, snippets] of result.snippetsByTurnId.entries()) {
        const previous = candidateSnippets.get(turnId) || [];
        candidateSnippets.set(turnId, [...new Set([...previous, ...snippets])]);
      }
      for (const [turnId, payload] of result.directProseByTurnId.entries()) {
        if (directById.has(turnId)) continue;
        if (directById.size >= MAX_DIRECT_READ_TURNS) break;
        directById.set(turnId, payload);
        directOrder.push(turnId);
        visitedTurnIds.add(turnId);
      }
      if (step.done) break;
    }

    const recovered: FloorMemoryRecord[] = [];
    const fullProseByTurnId = new Map<string, FullProseTurnPayload>();
    const proseSnippetsByTurnId = new Map<string, string[]>();
    const recoveredIds = new Set<string>();
    for (const turnId of directOrder) {
      const memory = candidateById.get(turnId);
      const payload = directById.get(turnId);
      if (!memory || !payload) continue;
      recovered.push(memory);
      recoveredIds.add(turnId);
      if (payload.truncated) {
        // 超过 6,000 字的直读只保留前段摘录并显式标注截断，绝不伪装成完整无损全文
        const originalLength = payload.originalLength ?? payload.proseText.length;
        const previousSnippets = candidateSnippets.get(turnId) || [];
        proseSnippetsByTurnId.set(turnId, [
          ...new Set([
            ...previousSnippets,
            `${payload.proseText}\n……（正文共 ${originalLength.toLocaleString()} 字，直读工具仅截取前 ${payload.proseText.length.toLocaleString()} 字，未含后半段）`,
          ]),
        ]);
      } else {
        fullProseByTurnId.set(turnId, {
          userInput: payload.userInput,
          proseText: payload.proseText,
        });
      }
    }

    const candidatePool = [...candidateById.values()]
      .filter((memory) => !recoveredIds.has(memory.turnId))
      .sort((a, b) => a.turnIndex - b.turnIndex);
    const directIds = new Set(directById.keys());
    const jevCandidates = candidatePool.filter((memory) => !directIds.has(memory.turnId));

    if (jevCandidates.length > 0) {
      if (signal.aborted || deadline - Date.now() <= 500) {
        degraded = true;
        error = error || (timedOut ? 'timeout' : 'aborted');
      } else {
        const cardMax = params.jevCardMaxChars ?? 1200;
        const questions = Object.fromEntries(
          jevCandidates.map((memory, index) => [
            `m_${index}`,
            {
              type: 'noul' as const,
              instructions: `是否必须回溯这条历史记忆？${formatFloorMemoryForRerank(
                memory,
                candidateSnippets.get(memory.turnId)?.join('\n'),
              ).slice(0, cardMax)}`,
            },
          ]),
        );
        try {
          const response = await callJevBatch(clip(params.question, 3600), questions, {
            maxRetries: 1,
            signal,
          });
          if (!response.ok) {
            degraded = true;
            error = error || response.error || 'jev_failed';
          } else {
            for (let index = 0; index < jevCandidates.length; index += 1) {
              const memory = jevCandidates[index];
              const score = Number(response.answers[`m_${index}`]?.noul ?? 0);
              if (!Number.isFinite(score) || score < 0.55) continue;
              recovered.push(memory);
              recoveredIds.add(memory.turnId);
            }
          }
        } catch (err) {
          degraded = true;
          error = error || (err instanceof Error ? err.message : String(err));
        }
      }
    }

    for (const memory of recovered) {
      if (directById.has(memory.turnId)) continue;
      const snippets = candidateSnippets.get(memory.turnId);
      if (snippets && snippets.length > 0) {
        const previous = proseSnippetsByTurnId.get(memory.turnId) || [];
        proseSnippetsByTurnId.set(memory.turnId, [...new Set([...previous, ...snippets])]);
      }
    }

    if (signal.aborted && !error) {
      degraded = true;
      error = timedOut ? 'timeout' : 'aborted';
    }

    return {
      recovered,
      fullProseByTurnId,
      proseSnippetsByTurnId,
      hops,
      degraded,
      ...(error ? { error } : {}),
      latencyMs: Date.now() - startedAt,
    };
  } finally {
    clearTimeout(budgetTimer);
    params.signal.removeEventListener('abort', abortGuard);
  }
}
