import { z } from 'zod';
import type { FloorMemoryRecord } from '../../shared/types.js';
import { getEngineConfig } from '../config.js';
import type { MemoryL2Volume, SaveStore } from '../db/save-store.js';
import { callAnthropicJson } from '../llm/anthropic.js';
import { callJevBatch } from '../llm/jev.js';
import { formatFloorMemoryForRerank } from '../llm/retrieval.js';
import { loggedFetch } from '../logger.js';
import {
  extractFocusedLineSnippets,
  selectTimeBucketDiverse,
  type AliasGroupIndex,
  detectPrecisionRecallCue,
} from './recall-primitives.js';

export function isHeavyThinkingModel(ep: { model: string; disableThinking?: boolean }): boolean {
  return !ep.disableThinking && /(?:step-5|r1|qwq|thinking|reasoner|o1|o3)/i.test(ep.model);
}

export function shouldTriggerEscapeHatch(params: {
  enableAgenticEscapeHatch: boolean;
  eligibleMemoryCount: number;
  smallPoolDirectJevLimit: number;
  needsLongTermRecall: boolean;
  fastRewriteConfig: { apiKey: string; model: string; disableThinking?: boolean };
  jevFailed: boolean;
  baseSelectedCount: number;
  maxJevScore: number;
  mode: 'turn' | 'copilot';
  actionText: string;
}): boolean {
  if (!params.enableAgenticEscapeHatch || params.eligibleMemoryCount <= params.smallPoolDirectJevLimit ||
    !params.needsLongTermRecall || !params.fastRewriteConfig.apiKey ||
    isHeavyThinkingModel(params.fastRewriteConfig) || params.jevFailed) return false;
  const precise = detectPrecisionRecallCue(params.actionText);
  const signalA = params.baseSelectedCount === 0 && (params.mode === 'copilot' || precise);
  const signalB = (params.mode === 'copilot' && params.maxJevScore < 0.72) || (precise && params.maxJevScore < 0.68);
  return signalA || signalB;
}

const turnRangeSchema = z.tuple([z.number().int().min(1), z.number().int().min(1)]).optional();
const limitSchema = z.number().int().min(1).max(8).optional();
export const EscapeHatchProbeSchema = z.object({
  probes: z.array(z.discriminatedUnion('tool', [
    z.object({
      tool: z.literal('grep_prose'),
      groups: z.array(z.array(z.string().min(1)).min(1).max(6)).min(1).max(4),
      turnRange: turnRangeSchema,
      sortBy: z.enum(['relevance', 'diversity', 'cameo']).optional(),
      limit: limitSchema,
    }),
    z.object({
      tool: z.literal('list_character_timeline'),
      character: z.string().min(1),
      turnRange: turnRangeSchema,
      limit: limitSchema,
    }),
    z.object({
      tool: z.literal('inspect_turn_range'),
      fromTurn: z.number().int().min(1),
      toTurn: z.number().int().min(1),
      limit: limitSchema,
    }),
  ])).min(1).max(3),
});
export type EscapeHatchProbe = z.infer<typeof EscapeHatchProbeSchema>['probes'][number];

interface PlanParams {
  userInput: string;
  focusEntities: string[];
  aliasGroups: AliasGroupIndex;
  eraDate: string;
  location: string;
  headTurnIndex: number;
  l2Volumes: MemoryL2Volume[];
  round1Top5Failed: Array<{ summary: string }>;
  signal?: AbortSignal;
}

function buildTimeline(volumes: MemoryL2Volume[], query: string): string[] {
  const sorted = [...volumes].sort((a, b) => a.fromTurnIndex - b.fromTurnIndex);
  let sampled = sorted;
  if (sorted.length > 40) {
    const lower = query.toLowerCase();
    const relevant = sorted.filter((volume) => `${volume.title} ${volume.summaryText}`.toLowerCase().includes(lower)).slice(0, 24);
    sampled = [...new Map([...sorted.slice(0, 8), ...relevant, ...sorted.slice(-8)].map((volume) => [volume.id, volume])).values()]
      .sort((a, b) => a.fromTurnIndex - b.fromTurnIndex);
  }
  return sampled.slice(0, 40).map((volume) => `[T${volume.fromTurnIndex}-T${volume.toTurnIndex}] ${volume.title}`);
}

function parseProbes(raw: string) {
  const cleaned = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  const match = cleaned.match(/\{[\s\S]*\}/);
  const parsed: unknown = JSON.parse(match ? match[0] : cleaned);
  const isPlainObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
  if (isPlainObject(parsed) && Array.isArray(parsed.probes)) {
    parsed.probes = parsed.probes.map((probe) => {
      if (!isPlainObject(probe)) return probe;
      const item = Object.fromEntries(Object.entries(probe).filter(([, value]) => value !== null && value !== undefined));
      if (typeof item.limit === 'number' && Number.isFinite(item.limit)) {
        item.limit = Math.max(1, Math.min(8, Math.round(item.limit)));
      }
      if (Array.isArray(item.turnRange) && item.turnRange.length === 2 &&
        item.turnRange.every((value) => typeof value === 'number' && Number.isFinite(value))) {
        item.turnRange = item.turnRange.map((value) => Math.max(1, Math.round(value))).sort((a, b) => a - b);
      }
      if (item.tool === 'inspect_turn_range') {
        for (const key of ['fromTurn', 'toTurn']) {
          if (typeof item[key] === 'number' && Number.isFinite(item[key])) {
            item[key] = Math.max(1, Math.round(item[key]));
          }
        }
      }
      if (item.tool === 'grep_prose' && Array.isArray(item.groups)) {
        item.groups = item.groups.filter(Array.isArray)
          .map((group) => group.filter((term): term is string => typeof term === 'string')
            .map((term) => term.trim()).filter(Boolean).slice(0, 6))
          .filter((group) => group.length > 0).slice(0, 4);
      }
      return item;
    });
  }
  return EscapeHatchProbeSchema.safeParse(parsed);
}

export async function planEscapeHatchProbes(params: PlanParams): Promise<{
  probes: EscapeHatchProbe[];
  degraded: boolean;
  error?: string;
}> {
  const ep = getEngineConfig().fastRewrite;
  if (!ep.apiKey || isHeavyThinkingModel(ep)) {
    return { probes: [], degraded: true, error: 'fast_rewrite_unavailable' };
  }
  if (params.signal?.aborted) return { probes: [], degraded: true, error: 'aborted' };
  try {
    const aliases = params.focusEntities.slice(0, 12).map((name) => {
      const group = params.aliasGroups.termToGroup.get(name.toLowerCase()) || [name];
      return `${name}(${group.slice(0, 6).join('/')})`;
    }).join('；');
    const prompt = [
      `玩家查询：${params.userInput.slice(0, 400)}`,
      `焦点别名：${aliases || '无'}`,
      `当前时空：${params.eraDate}｜地点：${params.location}｜当前回合：T${params.headTurnIndex}`,
      `L2时间轴：\n${buildTimeline(params.l2Volumes, params.userInput).join('\n') || '无'}`,
      `首轮未入选摘要：\n${params.round1Top5Failed.slice(0, 5).map((item, index) => `${index + 1}. ${item.summary.slice(0, 180)}`).join('\n') || '无'}`,
      '只输出严格JSON：{"probes":[...]}。可选工具为grep_prose、list_character_timeline、inspect_turn_range，1-3条。',
      'grep_prose：{"tool":"grep_prose","groups":[["同义词A1","同义词A2"],["词B"]],"turnRange":[1,100],"sortBy":"relevance"|"diversity"|"cameo","limit":8}',
      'list_character_timeline：{"tool":"list_character_timeline","character":"人物名或别名","turnRange":[1,100],"limit":8}',
      'inspect_turn_range：{"tool":"inspect_turn_range","fromTurn":1,"toTurn":20,"limit":8}',
      'grep_prose的groups组内为OR同义/别名词，组间为AND，0命中时自动退化OR；不要编造上下文之外的人名、地点或事实。',
    ].join('\n');
    const timeoutMs = Math.min(12_000, ep.timeoutMs || 12_000);
    const signal = params.signal ? AbortSignal.any([AbortSignal.timeout(timeoutMs), params.signal]) : AbortSignal.timeout(timeoutMs);
    let raw = '';
    if (ep.protocol === 'openai') {
      const response = await loggedFetch('escape_hatch', ep.baseUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${ep.apiKey}` },
        body: JSON.stringify({
          model: ep.model,
          temperature: 0.1,
          max_tokens: 420,
          messages: [
            { role: 'system', content: '你是历史记忆检索规划器，只输出严格JSON，不调用任何工具。' },
            { role: 'user', content: prompt },
          ],
          ...(ep.disableThinking ? { enable_thinking: false } : {}),
        }),
        signal,
      });
      if (!response.ok) throw new Error(`escape_hatch HTTP ${response.status}`);
      const body = await response.json() as { choices?: Array<{ message?: { content?: string } }> };
      raw = body.choices?.[0]?.message?.content || '';
    } else if (ep.protocol === 'anthropic') {
      const response = await callAnthropicJson<unknown>({
        endpoint: ep,
        system: [{ text: '你是历史记忆检索规划器，只输出严格JSON，不调用任何工具。' }],
        messages: [{ role: 'user', content: prompt }],
        maxTokens: 420,
        thinkingDisabled: ep.disableThinking,
        timeoutMs,
        signal,
      });
      raw = response.rawText;
    } else {
      return { probes: [], degraded: true, error: 'unsupported_fast_rewrite_protocol' };
    }
    const parsed = parseProbes(raw);
    if (!parsed.success) return { probes: [], degraded: true, error: 'invalid_probe_plan' };
    return { probes: parsed.data.probes, degraded: false };
  } catch (error) {
    // Planning failures are intentionally silent and never block first-token delivery.
    return { probes: [], degraded: true, error: error instanceof Error ? error.message : String(error) };
  }
}

interface ExecuteParams {
  saveStore: Pick<SaveStore, 'getArchivedMemoriesForProbe' | 'getLineageProseForTurns'>;
  headTurnId: string;
  l1WindowTurnIds: Set<string>;
  probes: EscapeHatchProbe[];
  aliasGroups: AliasGroupIndex;
  baseSelectedTurnIds?: Set<string>;
  lowScoreTurnIds?: Set<string>;
  round1JevScores?: Map<string, number>;
  sanitizeForPrompt: (text: string) => string;
}

function expandTerms(terms: string[], aliasGroups: AliasGroupIndex): string[] {
  return [...new Set(terms.flatMap((term) => aliasGroups.termToGroup.get(term.trim().toLowerCase()) || [term.trim()]))]
    .filter((term) => term.length >= 2);
}

export function executeEscapeHatchProbes(params: ExecuteParams): {
  candidates: FloorMemoryRecord[];
  snippetsByTurnId: Map<string, string[]>;
} {
  const allowed = params.saveStore.getArchivedMemoriesForProbe(params.headTurnId, params.l1WindowTurnIds)
    .sort((a, b) => a.turnIndex - b.turnIndex);
  const byTurnId = new Map(allowed.map((memory) => [memory.turnId, memory]));
  const selected = new Set(params.baseSelectedTurnIds || []);
  const lowScore = new Set(params.lowScoreTurnIds ||
    [...(params.round1JevScores || [])].filter(([, score]) => score < 0.35).map(([turnId]) => turnId));
  const seen = new Set<string>();
  const candidates: FloorMemoryRecord[] = [];
  const snippetsByTurnId = new Map<string, string[]>();
  const add = (memory: FloorMemoryRecord, snippets: string[], freshProse = false) => {
    if (selected.has(memory.turnId) || (lowScore.has(memory.turnId) && !freshProse)) return;
    if (seen.has(memory.turnId) || candidates.length >= 18) {
      if (seen.has(memory.turnId) && snippets.length > 0) {
        const previous = snippetsByTurnId.get(memory.turnId) || [];
        snippetsByTurnId.set(memory.turnId, [...new Set([...previous, ...snippets])]);
      }
      return;
    }
    seen.add(memory.turnId);
    candidates.push(memory);
    if (snippets.length > 0) snippetsByTurnId.set(memory.turnId, snippets);
  };
  for (const probe of params.probes) {
    const limit = Math.min(8, probe.limit ?? 8);
    if (probe.tool === 'grep_prose') {
      const range = probe.turnRange;
      const pool = allowed.filter((memory) => !range || (memory.turnIndex >= range[0] && memory.turnIndex <= range[1]));
      const prose = params.saveStore.getLineageProseForTurns(params.headTurnId, pool.map((memory) => memory.turnId), params.l1WindowTurnIds);
      const hits: Array<{ memory: FloorMemoryRecord; turnIndex: number; fullAnd: boolean; count: number; cameo: boolean; terms: string[]; snippets: string[] }> = [];
      for (const memory of pool) {
        const text = params.sanitizeForPrompt(prose.get(memory.turnId)?.proseText || '');
        if (!text) continue;
        const lower = text.toLowerCase();
        const groups = probe.groups.map((group) => expandTerms(group, params.aliasGroups));
        const matches = groups.map((group) => group.filter((term) => lower.includes(term.toLowerCase())));
        const fullAnd = matches.every((group) => group.length > 0);
        const anyOr = matches.some((group) => group.length > 0);
        if (!fullAnd && !anyOr) continue;
        const terms = [...new Set((fullAnd ? matches.flat() : groups.flat().filter((term) => lower.includes(term.toLowerCase()))))];
        const present = memory.presentEntities.map((name) => name.toLowerCase());
        const cameo = terms.some((term) => {
          const checkTerms = params.aliasGroups.termToGroup.get(term.toLowerCase()) || [term];
          return !checkTerms.some((alias) => present.some((name) => name.includes(alias.toLowerCase())));
        });
        hits.push({
          memory,
          turnIndex: memory.turnIndex,
          fullAnd,
          count: terms.length,
          cameo,
          terms,
          snippets: extractFocusedLineSnippets(text, terms, { contextLines: 3, maxChars: 420, maxSnippets: 2 }),
        });
      }
      const matchedHits = hits.some((hit) => hit.fullAnd) ? hits.filter((hit) => hit.fullAnd) : hits;
      matchedHits.sort((a, b) => probe.sortBy === 'cameo'
        ? Number(b.cameo) - Number(a.cameo) || b.count - a.count
        : b.count - a.count || a.memory.turnIndex - b.memory.turnIndex);
      const limited = probe.sortBy === 'diversity' ? selectTimeBucketDiverse(matchedHits, limit) : matchedHits.slice(0, limit);
      for (const hit of limited) add(hit.memory, hit.snippets, hit.snippets.length > 0);
    } else if (probe.tool === 'list_character_timeline') {
      const terms = expandTerms([probe.character], params.aliasGroups).map((term) => term.toLowerCase());
      const matches = allowed.filter((memory) => {
        if (probe.turnRange && (memory.turnIndex < probe.turnRange[0] || memory.turnIndex > probe.turnRange[1])) return false;
        const names = [...memory.presentEntities, ...memory.mentionedEntities].map((name) => name.toLowerCase());
        return terms.some((term) => names.some((name) => name.includes(term)));
      });
      const chosen = selectTimeBucketDiverse(matches, limit);
      const prose = chosen.length > 0
        ? params.saveStore.getLineageProseForTurns(params.headTurnId, chosen.map((memory) => memory.turnId), params.l1WindowTurnIds)
        : new Map<string, { turnIndex: number; userInput: string; proseText: string }>();
      for (const memory of chosen) {
        const text = params.sanitizeForPrompt(prose.get(memory.turnId)?.proseText || '');
        const focused = extractFocusedLineSnippets(text, expandTerms([probe.character], params.aliasGroups), {
          contextLines: 3, maxChars: 420, maxSnippets: 2,
        });
        const snippets = focused.length > 0 ? focused : text ? [text.slice(0, 420)] : [];
        add(memory, snippets, snippets.length > 0);
      }
    } else {
      const from = Math.min(probe.fromTurn, probe.toTurn);
      const to = Math.max(probe.fromTurn, probe.toTurn);
      const matches = allowed.filter((memory) => memory.turnIndex >= from && memory.turnIndex <= to);
      const chosen = selectTimeBucketDiverse(matches, limit);
      const prose = chosen.length > 0
        ? params.saveStore.getLineageProseForTurns(params.headTurnId, chosen.map((memory) => memory.turnId), params.l1WindowTurnIds)
        : new Map<string, { turnIndex: number; userInput: string; proseText: string }>();
      for (const memory of chosen) {
        const text = params.sanitizeForPrompt(prose.get(memory.turnId)?.proseText || '');
        const snippets = !text ? [] : text.length <= 700 ? [text] : [text.slice(0, 350), text.slice(-350)];
        add(memory, snippets, snippets.length > 0);
      }
    }
  }
  return { candidates, snippetsByTurnId };
}

export async function runAgenticEscapeHatch(params: PlanParams & Omit<ExecuteParams, 'probes'> & {
  queryContext: string;
  jevCardMaxChars?: number;
}): Promise<{
  recovered: FloorMemoryRecord[];
  snippetsByTurnId: Map<string, string[]>;
  jevScores: Map<string, number>;
  probeCount: number;
  candidateCount: number;
  degraded: boolean;
  error?: string;
  latencyMs: number;
}> {
  const startedAt = Date.now();
  const empty = (probeCount = 0, candidateCount = 0, degraded = true, error = 'escape_hatch_failed') => ({
    recovered: [] as FloorMemoryRecord[],
    snippetsByTurnId: new Map<string, string[]>(),
    jevScores: new Map<string, number>(),
    probeCount,
    candidateCount,
    degraded,
    error,
    latencyMs: Date.now() - startedAt,
  });
  try {
    const plan = await planEscapeHatchProbes(params);
    if (plan.degraded || plan.probes.length === 0) return empty(0, 0, true, plan.error || 'empty_probes');
    const executed = executeEscapeHatchProbes({ ...params, probes: plan.probes });
    if (executed.candidates.length === 0) return empty(plan.probes.length, 0, false, 'no_candidates');
    const cardMax = params.jevCardMaxChars ?? 1200;
    const questions = Object.fromEntries(executed.candidates.map((memory, index) => [`m_${index}`, {
      type: 'noul' as const,
      instructions: `是否必须回溯这条历史记忆？${formatFloorMemoryForRerank(memory, executed.snippetsByTurnId.get(memory.turnId)?.join('\n')).slice(0, cardMax)}`,
    }]));
    const response = await callJevBatch(params.queryContext.slice(0, 3600), questions, {
      maxRetries: 1,
      signal: params.signal,
    });
    if (!response.ok) return empty(plan.probes.length, executed.candidates.length, true, response.error || 'jev_failed');
    const jevScores = new Map<string, number>();
    const recovered = executed.candidates.filter((memory, index) => {
      const score = Number(response.answers[`m_${index}`]?.noul ?? 0);
      jevScores.set(memory.turnId, score);
      return score >= 0.55;
    });
    return {
      recovered,
      snippetsByTurnId: executed.snippetsByTurnId,
      jevScores,
      probeCount: plan.probes.length,
      candidateCount: executed.candidates.length,
      degraded: false,
      latencyMs: Date.now() - startedAt,
    };
  } catch (error) {
    // The escape hatch is supplemental; any failure leaves the Round-1 result untouched.
    return empty(0, 0, true, error instanceof Error ? error.message : String(error));
  }
}
