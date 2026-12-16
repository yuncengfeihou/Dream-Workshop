import { z } from 'zod';
import { extractContentBigrams } from '../../shared/calendar.js';
import { extractTurnAnchorsFromVolume } from '../../shared/memory-partition.js';
import type { FloorMemoryRecord } from '../../shared/types.js';
import { getEngineConfig } from '../config.js';
import type { MemoryL2Volume, SaveStore } from '../db/save-store.js';
import { callTextLlm } from '../llm/text-llm.js';
import { callJevBatch } from '../llm/jev.js';
import { formatFloorMemoryForRerank } from '../llm/retrieval.js';
import {
  extractFocusedLineSnippets,
  selectTimeBucketDiverse,
  stripEntitySpans,
  type AliasGroupIndex,
  detectPrecisionRecallCue,
} from './recall-primitives.js';

export function isHeavyThinkingModel(ep: { model: string; disableThinking?: boolean }): boolean {
  return !ep.disableThinking && /(?:step-5|r1|qwq|thinking|reasoner|o1|o3)/i.test(ep.model);
}

export interface ScoredL2Volume {
  volume: MemoryL2Volume;
  score: number;
  strongHit: boolean;
  matchedEntities: string[];
  matchedContentTerms: string[];
  anchors: number[];
}

export interface L2VolumeScoreResult {
  hits: ScoredL2Volume[];
  strongHit: boolean;
  anchorsByVolumeId: Map<string, number[]>;
}

const EMPTY_ALIAS_GROUPS: AliasGroupIndex = {
  termToGroup: new Map(),
  entitySurfaceSpans: [],
  canonicalByTerm: new Map(),
};

const CONTENT_TERM_SPLIT_RE =
  /[\s\p{P}\p{S}]+|(?:的|了|在|与|和|将|把|给|向|对|从|被|让|叫|请|去|来|到|说|问|拿|看|找|查|那|这|什么|怎么|怎样|如何|是否|有关|关于|事情|东西|当年|当初|后来|现在|之前|以后|以前|当时|那个|这个|那位|这位|记得|一下|是不是|为什么|为何|有没有|还有|然后|但是|因为|所以|如果|就是|还是|可以|已经|自己|我们|你们|他们|她们)/u;

const ANCHOR_LINE_RE = /(?:第\s*\d+\s*回|\bT\d+\b)/;

function uniqueCleanTerms(terms: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const term of terms) {
    const cleaned = term.trim();
    if (cleaned.length < 2) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
  }
  return out;
}

function buildNonProtagonistEntityGroups(params: {
  aliasGroups: AliasGroupIndex;
  focusEntities: string[];
  protagonistName?: string;
}): string[][] {
  const protagonist = (params.protagonistName || '').trim().toLowerCase();
  const protagonistTerms = new Set<string>();
  if (protagonist) {
    protagonistTerms.add(protagonist);
    for (const term of params.aliasGroups.termToGroup.get(protagonist) || []) {
      protagonistTerms.add(term.toLowerCase());
    }
    for (const [term, canonical] of params.aliasGroups.canonicalByTerm.entries()) {
      if (canonical.trim().toLowerCase() === protagonist) protagonistTerms.add(term.toLowerCase());
    }
  }
  const groups: string[][] = [];
  const seen = new Set<string>();
  const register = (rawTerms: string[]) => {
    const terms = uniqueCleanTerms(rawTerms);
    if (terms.length === 0) return;
    if (terms.some((term) => protagonistTerms.has(term.toLowerCase()))) return;
    const key = terms.map((term) => term.toLowerCase()).sort().join('\u0001');
    if (seen.has(key)) return;
    seen.add(key);
    groups.push(terms);
  };
  for (const [term, group] of params.aliasGroups.termToGroup.entries()) {
    register([term, ...(group || [])]);
  }
  for (const focus of params.focusEntities) {
    const cleaned = focus.trim();
    if (!cleaned) continue;
    register(params.aliasGroups.termToGroup.get(cleaned.toLowerCase()) || [cleaned]);
  }
  return groups;
}

function extractQueryContentTerms(text: string): string[] {
  const cleaned = text.replace(/[^\u4e00-\u9fa5a-zA-Z0-9]+/g, ' ').trim();
  if (!cleaned) return [];
  const terms = cleaned
    .split(CONTENT_TERM_SPLIT_RE)
    .map((term) => term.replace(/^[a-zA-Z0-9]+$/, (word) => word.toLowerCase()).trim())
    .filter((term) => term.length >= 2 && !/^\d+$/.test(term));
  return uniqueCleanTerms(terms).slice(0, 24);
}

/**
 * 卷宗索引本地 0ms 相关性打分（Pass 0 逃生舱 / Copilot 多跳共用同源）：
 * - 非主角实体/别名组精确命中 +4/组；
 * - 去实体内容词组精确命中 +3/词；
 * - 去实体内容 bigram 重叠 +1，最高 +6；
 * - 主角名不参与任何打分，避免污染全部卷宗。
 */
export function scoreL2VolumesForQuery(params: {
  volumes: MemoryL2Volume[];
  userInput: string;
  rewrittenQueries?: string[];
  focusEntities?: string[];
  aliasGroups: AliasGroupIndex;
  protagonistName?: string;
}): L2VolumeScoreResult {
  const aliasGroups = params.aliasGroups || EMPTY_ALIAS_GROUPS;
  const focusEntities = (params.focusEntities || []).map((item) => item.trim()).filter(Boolean);
  const queryText = [params.userInput || '', ...(params.rewrittenQueries || [])].join('\n').trim();
  const queryLower = queryText.toLowerCase();
  const protagonist = (params.protagonistName || '').trim();
  const entityGroups = buildNonProtagonistEntityGroups({
    aliasGroups,
    focusEntities,
    protagonistName: protagonist,
  });
  const removedEntitySpans = [
    ...new Set([
      ...aliasGroups.entitySurfaceSpans,
      ...focusEntities,
      ...(protagonist ? [protagonist] : []),
    ]),
  ];
  const contentQuery = stripEntitySpans(queryText, removedEntitySpans).trim();
  const contentTerms = extractQueryContentTerms(contentQuery);
  const queryBigrams = new Set(extractContentBigrams(contentQuery, 160));

  const hits: ScoredL2Volume[] = [];
  const anchorsByVolumeId = new Map<string, number[]>();
  for (const volume of params.volumes) {
    const anchors = extractTurnAnchorsFromVolume(
      volume.summaryText,
      volume.fromTurnIndex,
      volume.toTurnIndex,
    );
    if (anchors.length > 0) anchorsByVolumeId.set(volume.id, anchors);
    const volumeText = `${volume.title}\n${volume.summaryText}`;
    const volumeLower = volumeText.toLowerCase();
    let score = 0;
    const matchedEntities: string[] = [];
    for (const group of entityGroups) {
      const queryTerm = group.find((term) => queryLower.includes(term.toLowerCase()));
      if (!queryTerm) continue;
      const volumeTerm = group.find((term) => volumeLower.includes(term.toLowerCase()));
      if (!volumeTerm) continue;
      score += 4;
      matchedEntities.push(queryTerm);
    }
    const matchedContentTerms: string[] = [];
    for (const term of contentTerms) {
      if (volumeLower.includes(term.toLowerCase())) {
        score += 3;
        matchedContentTerms.push(term);
      }
    }
    const volumeBigrams = new Set(extractContentBigrams(volumeText, 240));
    let overlap = 0;
    for (const bigram of queryBigrams) {
      if (volumeBigrams.has(bigram)) overlap += 1;
    }
    score += Math.min(6, overlap);
    if (score <= 0) continue;
    const strongHit = matchedEntities.length > 0 || matchedContentTerms.length > 0;
    hits.push({
      volume,
      score,
      strongHit,
      matchedEntities,
      matchedContentTerms,
      anchors,
    });
  }
  hits.sort(
    (a, b) =>
      b.score - a.score ||
      Number(b.strongHit) - Number(a.strongHit) ||
      b.volume.fromTurnIndex - a.volume.fromTurnIndex,
  );
  return {
    hits,
    strongHit: hits.some((hit) => hit.strongHit),
    anchorsByVolumeId,
  };
}

const LEADING_TURN_ANCHOR_RE =
  /^\s*(?:[-*•]\s*)?(?:\[\s*第\s*(\d+)\s*回\s*\]|第\s*(\d+)\s*回|T(\d+)\b)/;
const ANY_TURN_ANCHOR_RE = /\[\s*第\s*(\d+)\s*回\s*\]|第\s*(\d+)\s*回|\bT(\d+)\b/g;

function getLeadingAnchorTurn(line: string): number | null {
  const match = LEADING_TURN_ANCHOR_RE.exec(line);
  if (!match) return null;
  const raw = match[1] ?? match[2] ?? match[3];
  const value = Number(raw);
  return Number.isInteger(value) ? value : null;
}

function collectLineAnchorTurns(line: string): number[] {
  const turns = new Set<number>();
  ANY_TURN_ANCHOR_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = ANY_TURN_ANCHOR_RE.exec(line)) !== null) {
    const raw = match[1] ?? match[2] ?? match[3];
    const value = Number(raw);
    if (Number.isInteger(value)) turns.add(value);
  }
  return [...turns];
}

function scrubDeletedAnchorsFromLine(line: string, deletedTurnIndexes: Set<number>): string {
  if (deletedTurnIndexes.size === 0) return line;
  return line
    .replace(/\[\s*第\s*(\d+)\s*回\s*\]/g, (raw, rawTurn: string) =>
      deletedTurnIndexes.has(Number(rawTurn)) ? '' : raw,
    )
    .replace(/(第\s*)(\d+)(\s*回)/g, (raw, prefix: string, rawTurn: string, suffix: string) =>
      deletedTurnIndexes.has(Number(rawTurn)) ? '' : raw,
    )
    .replace(/\bT(\d+)\b/g, (raw, rawTurn: string) =>
      deletedTurnIndexes.has(Number(rawTurn)) ? '' : raw,
    );
}

function sanitizeVolumeSummaryForDeletedTurns(
  summaryText: string,
  deletedTurnIndexes: Set<number>,
): string {
  if (deletedTurnIndexes.size === 0) return summaryText;
  const kept: string[] = [];
  for (const rawLine of summaryText.replace(/\r\n/g, '\n').split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;
    const leadingTurn = getLeadingAnchorTurn(line);
    if (leadingTurn !== null && deletedTurnIndexes.has(leadingTurn)) {
      const associatedTurns = collectLineAnchorTurns(line);
      const hasUndeletedAssociation = associatedTurns.some((turn) => !deletedTurnIndexes.has(turn));
      if (!hasUndeletedAssociation) continue;
    }
    const scrubbed = scrubDeletedAnchorsFromLine(line, deletedTurnIndexes).replace(/[ \t]{2,}/g, ' ').trim();
    if (scrubbed) kept.push(scrubbed);
  }
  return kept.join('\n');
}

/**
 * Pass 0 与 Copilot `search_volumes` 共用的「可检索 L2 卷宗过滤与行级脱敏」：
 * 1. 剔除与当前 L1 滑窗重叠/被滑窗覆盖的旧卷；
 * 2. 整卷所有非序幕回合均已被抹除（source='user_deleted'）时整卷排除；
 * 3. 部分抹除仅剔除明确以被抹回合领起且不关联未抹回合的条目行，并清洗被抹回合锚点；
 * 4. 过滤后无有效摘要正文的卷宗降级排除，避免产生空壳索引。
 */
export function filterQueryableL2Volumes(params: {
  volumes: MemoryL2Volume[];
  windowStartTurnIndex?: number;
  deletedTurnIndexes?: Set<number>;
}): MemoryL2Volume[] {
  const { windowStartTurnIndex, deletedTurnIndexes } = params;
  const deleted = deletedTurnIndexes ?? new Set<number>();
  const queryable: MemoryL2Volume[] = [];
  for (const volume of params.volumes) {
    if (windowStartTurnIndex !== undefined && volume.toTurnIndex >= windowStartTurnIndex) continue;
    if (deleted.size > 0) {
      const lower = Math.min(volume.fromTurnIndex, volume.toTurnIndex);
      const upper = Math.max(volume.fromTurnIndex, volume.toTurnIndex);
      let hasNonPrologueTurn = false;
      let hasUndeletedTurn = false;
      for (let turnIndex = Math.max(1, Math.ceil(lower)); turnIndex <= Math.floor(upper); turnIndex += 1) {
        hasNonPrologueTurn = true;
        if (!deleted.has(turnIndex)) {
          hasUndeletedTurn = true;
          break;
        }
      }
      if (hasNonPrologueTurn && !hasUndeletedTurn) continue;
      const summaryText = sanitizeVolumeSummaryForDeletedTurns(volume.summaryText, deleted).trim();
      if (!summaryText) continue;
      queryable.push(
        summaryText === volume.summaryText ? volume : { ...volume, summaryText },
      );
    } else {
      queryable.push(volume);
    }
  }
  return queryable;
}

function makeExcerptWindow(
  line: string,
  centerStart: number,
  centerLen: number,
  maxChars: number,
): string {
  if (maxChars <= 0) return '';
  if (line.length <= maxChars) return line;
  const contentChars = Math.max(1, maxChars > 2 ? maxChars - 2 : maxChars);
  const targetStart = Math.max(0, Math.min(centerStart, line.length - 1));
  const targetEnd = Math.min(line.length, targetStart + Math.max(1, centerLen));
  let start = Math.max(
    0,
    targetStart - Math.floor(Math.max(0, contentChars - (targetEnd - targetStart)) / 2),
  );
  let end = Math.min(line.length, start + contentChars);
  if (targetEnd > end) {
    end = targetEnd;
    start = Math.max(0, end - contentChars);
  }
  const prefix = start > 0 ? '…' : '';
  const suffix = end < line.length ? '…' : '';
  let out = `${prefix}${line.slice(start, end)}${suffix}`;
  if (out.length > maxChars) out = out.slice(0, maxChars - 1) + '…';
  return out;
}

function buildLongLineExcerpt(line: string, matchedTerms: string[], maxChars: number): string {
  if (maxChars <= 0) return '';
  if (line.length <= maxChars) return line;
  const lower = line.toLowerCase();
  const targets: Array<{ index: number; length: number }> = [];
  const firstTerm = matchedTerms.find((term) => lower.includes(term.toLowerCase()));
  if (firstTerm) {
    targets.push({ index: lower.indexOf(firstTerm.toLowerCase()), length: firstTerm.length });
  }
  const anchorMatch = /(?:第\s*\d+\s*回|\bT\d+\b)/.exec(line);
  if (anchorMatch) {
    targets.push({ index: anchorMatch.index, length: anchorMatch[0].length });
  }
  const uniqueTargets = targets
    .sort((a, b) => a.index - b.index)
    .filter((target, index, list) => index === 0 || target.index !== list[index - 1].index);
  if (uniqueTargets.length === 0) {
    return makeExcerptWindow(line, 0, 1, maxChars);
  }
  if (uniqueTargets.length === 1) {
    const only = uniqueTargets[0];
    return makeExcerptWindow(line, only.index, only.length, maxChars);
  }
  const first = uniqueTargets[0];
  const last = uniqueTargets[uniqueTargets.length - 1];
  const spanStart = first.index;
  const spanEnd = Math.max(...uniqueTargets.map((target) => target.index + target.length));
  if (spanEnd - spanStart <= Math.max(1, maxChars - 2)) {
    return makeExcerptWindow(line, spanStart, spanEnd - spanStart, maxChars);
  }
  const separator = '…';
  const remaining = Math.max(1, maxChars - separator.length);
  const firstBudget = Math.max(1, Math.floor(remaining / 2));
  const secondBudget = Math.max(1, remaining - firstBudget);
  const head = makeExcerptWindow(line, first.index, first.length, firstBudget);
  const tail = makeExcerptWindow(line, last.index, last.length, secondBudget);
  const combined = `${head}${separator}${tail}`;
  return combined.length <= maxChars ? combined : combined.slice(0, Math.max(0, maxChars - 1)) + '…';
}

export function buildIndexedVolumeDigest(hit: ScoredL2Volume, maxChars = 480): string {
  const volume = hit.volume;
  const anchorLabel = hit.anchors.length > 0
    ? `锚点：${hit.anchors.map((anchor) => `[第${anchor}回]`).join('')}`
    : '';
  const header = `[T${volume.fromTurnIndex}-T${volume.toTurnIndex}] ${volume.title}${anchorLabel ? ` · ${anchorLabel}` : ''}`;
  const budget = Math.max(0, maxChars - header.length - 1);
  const summary = volume.summaryText.trim();
  if (!summary || budget <= 0) return header.slice(0, maxChars);
  const lines = summary.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (lines.length === 0) return header;
  const matchedTerms = uniqueCleanTerms([
    ...hit.matchedEntities,
    ...hit.matchedContentTerms,
  ]).slice(0, 16);
  const rankedLines = lines.map((line, index) => {
    const lower = line.toLowerCase();
    let priority = 0;
    if (matchedTerms.some((term) => lower.includes(term.toLowerCase()))) priority += 3;
    if (ANCHOR_LINE_RE.test(line)) priority += 2;
    return { line, index, priority };
  });
  const ordered = [...rankedLines].sort((a, b) => b.priority - a.priority || a.index - b.index);
  const selectedParts = new Map<number, string>();
  let usedChars = 0;
  const trySelectLine = (item: { line: string; index: number; priority: number }) => {
    const separator = selectedParts.size > 0 ? 1 : 0;
    const remaining = budget - usedChars - separator;
    if (remaining <= 0) return false;
    let text = item.line;
    if (text.length > remaining) {
      text = buildLongLineExcerpt(item.line, matchedTerms, remaining);
    }
    if (!text) return false;
    selectedParts.set(item.index, text);
    usedChars += text.length + separator;
    return true;
  };
  for (const item of ordered) {
    if (item.priority <= 0) continue;
    if (usedChars >= budget) break;
    trySelectLine(item);
  }
  if (selectedParts.size === 0) {
    for (const item of rankedLines) {
      if (usedChars >= budget) break;
      if (!trySelectLine(item)) break;
    }
  }
  const body = [...selectedParts.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, text]) => text)
    .join('\n');
  const trimmedBody = body.length > budget ? `${body.slice(0, Math.max(0, budget - 1))}…` : body;
  return trimmedBody ? `${header}\n${trimmedBody}` : header;
}

/**
 * 供逃生舱规划器读取的索引化卷宗时间轴：
 * ① 命中卷宗索引（Top 6 完整标题 + 优先保留含命中词与 [第N回] 行的摘要正文，单卷 ≤ 480 字）；
 * ② 全局卷宗目录（最多 32 卷：前 6 + 全部命中 + 尾 6）。
 */
export function buildIndexedTimeline(params: {
  volumes: MemoryL2Volume[];
  userInput: string;
  rewrittenQueries?: string[];
  focusEntities?: string[];
  aliasGroups: AliasGroupIndex;
  protagonistName?: string;
}): {
  text: string;
  hitCount: number;
  strongHitCount: number;
  scoring: L2VolumeScoreResult;
} {
  const scoring = scoreL2VolumesForQuery({
    volumes: params.volumes,
    userInput: params.userInput,
    rewrittenQueries: params.rewrittenQueries,
    focusEntities: params.focusEntities,
    aliasGroups: params.aliasGroups,
    protagonistName: params.protagonistName,
  });
  const sortedVolumes = [...params.volumes].sort(
    (a, b) => a.fromTurnIndex - b.fromTurnIndex || a.volumeIndex - b.volumeIndex,
  );
  const topHits = scoring.hits.slice(0, 6);
  const hitIndexText = topHits.length > 0
    ? topHits.map((hit) => buildIndexedVolumeDigest(hit, 480)).join('\n\n')
    : '无命中卷宗';
  const directory = new Map<string, MemoryL2Volume>();
  const addDirectory = (volume: MemoryL2Volume) => {
    if (directory.size < 32) directory.set(volume.id, volume);
  };
  // 固定预留头尾各 6 卷，保证长档高命中密度下仍能感知最新卷宗边界
  sortedVolumes.slice(0, 6).forEach(addDirectory);
  sortedVolumes.slice(-6).forEach(addDirectory);
  topHits.forEach((hit) => addDirectory(hit.volume));
  scoring.hits.forEach((hit) => addDirectory(hit.volume));
  const directoryText = [...directory.values()]
    .sort((a, b) => a.fromTurnIndex - b.fromTurnIndex || a.volumeIndex - b.volumeIndex)
    .map((volume) => `[T${volume.fromTurnIndex}-T${volume.toTurnIndex}] ${volume.title}`)
    .join('\n') || '无';
  const text = [
    '【命中卷宗索引（Top 6）】',
    hitIndexText,
    '【全局卷宗目录（最多 32 卷）】',
    directoryText,
  ].join('\n');
  return {
    text,
    hitCount: scoring.hits.length,
    strongHitCount: scoring.hits.filter((hit) => hit.strongHit).length,
    scoring,
  };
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
  volumeIndexHitCount?: number;
  hasLaterMatchedVolume?: boolean;
}): boolean {
  if (!params.enableAgenticEscapeHatch || params.eligibleMemoryCount <= params.smallPoolDirectJevLimit ||
    !params.needsLongTermRecall || !params.fastRewriteConfig.apiKey ||
    isHeavyThinkingModel(params.fastRewriteConfig) || params.jevFailed) return false;
  const precise = detectPrecisionRecallCue(params.actionText);
  const signalA = params.baseSelectedCount === 0 &&
    (params.mode === 'copilot' || precise || (params.volumeIndexHitCount ?? 0) > 0);
  const signalB = (params.mode === 'copilot' && params.maxJevScore < 0.72) ||
    (precise && params.maxJevScore < 0.68);
  const signalC = params.baseSelectedCount > 0 &&
    params.hasLaterMatchedVolume === true &&
    (precise || params.maxJevScore < 0.86);
  return signalA || signalB || signalC;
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
  rewrittenQueries?: string[];
  protagonistName?: string;
  round1Top5Failed: Array<{ summary: string }>;
  signal?: AbortSignal;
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
    const indexedTimeline = buildIndexedTimeline({
      volumes: params.l2Volumes,
      userInput: params.userInput,
      rewrittenQueries: params.rewrittenQueries,
      focusEntities: params.focusEntities,
      aliasGroups: params.aliasGroups,
      protagonistName: params.protagonistName,
    });
    const prompt = [
      `玩家查询：${params.userInput.slice(0, 400)}`,
      `焦点别名：${aliases || '无'}`,
      `当前时空：${params.eraDate}｜地点：${params.location}｜当前回合：T${params.headTurnIndex}`,
      `卷宗索引与时间轴：\n${indexedTimeline.text}`,
      `首轮未入选摘要：\n${params.round1Top5Failed.slice(0, 5).map((item, index) => `${index + 1}. ${item.summary.slice(0, 180)}`).join('\n') || '无'}`,
      '只输出严格JSON：{"probes":[...]}。可选工具为grep_prose、list_character_timeline、inspect_turn_range，1-3条。',
      '优先根据【命中卷宗索引】中的 [第N回] 锚点直接调用 inspect_turn_range 核查原文；若同一约定/身份/数值存在多阶段改约，优先核查较晚回合。',
      'grep_prose：{"tool":"grep_prose","groups":[["同义词A1","同义词A2"],["词B"]],"turnRange":[1,100],"sortBy":"relevance"|"diversity"|"cameo","limit":8}',
      'list_character_timeline：{"tool":"list_character_timeline","character":"人物名或别名","turnRange":[1,100],"limit":8}',
      'inspect_turn_range：{"tool":"inspect_turn_range","fromTurn":1,"toTurn":20,"limit":8}',
      'grep_prose的groups组内为OR同义/别名词，组间为AND，0命中时自动退化OR；不要编造上下文之外的人名、地点或事实。',
    ].join('\n');
    const timeoutMs = Math.min(12_000, ep.timeoutMs || 12_000);
    const response = await callTextLlm({
      endpoint: ep,
      system: [{ text: '你是历史记忆检索规划器，只输出严格JSON，不调用任何工具。' }],
      messages: [{ role: 'user', content: prompt }],
      maxTokens: 420,
      temperature: 0.1,
      thinkingDisabled: ep.disableThinking,
      timeoutMs,
      signal: params.signal,
      logScope: 'escape_hatch',
    });
    const parsed = parseProbes(response.text);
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
  exactInspectTurnIds: Set<string>;
} {
  const allowed = params.saveStore.getArchivedMemoriesForProbe(params.headTurnId, params.l1WindowTurnIds)
    .sort((a, b) => a.turnIndex - b.turnIndex);
  const selected = new Set(params.baseSelectedTurnIds || []);
  const lowScore = new Set(params.lowScoreTurnIds ||
    [...(params.round1JevScores || [])].filter(([, score]) => score < 0.35).map(([turnId]) => turnId));
  const seen = new Set<string>();
  const candidates: FloorMemoryRecord[] = [];
  const snippetsByTurnId = new Map<string, string[]>();
  const exactInspectTurnIds = new Set<string>();
  const mergeSnippets = (turnId: string, snippets: string[]) => {
    if (snippets.length === 0) return;
    const previous = snippetsByTurnId.get(turnId) || [];
    snippetsByTurnId.set(turnId, [...new Set([...previous, ...snippets])]);
  };
  const add = (memory: FloorMemoryRecord, snippets: string[], freshProse = false): boolean => {
    if (selected.has(memory.turnId) || (lowScore.has(memory.turnId) && !freshProse)) return false;
    if (seen.has(memory.turnId) || candidates.length >= 18) {
      if (seen.has(memory.turnId)) {
        mergeSnippets(memory.turnId, snippets);
        return true;
      }
      return false;
    }
    seen.add(memory.turnId);
    candidates.push(memory);
    if (snippets.length > 0) snippetsByTurnId.set(memory.turnId, snippets);
    return true;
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
      const narrowRange = to - from <= 2;
      for (const memory of chosen) {
        const text = params.sanitizeForPrompt(prose.get(memory.turnId)?.proseText || '');
        const snippets = !text
          ? []
          : narrowRange
            ? text.length <= 1200
              ? [text]
              : [text.slice(0, 600), text.slice(-600)]
            : text.length <= 700
              ? [text]
              : [text.slice(0, 350), text.slice(-350)];
        if (narrowRange && selected.has(memory.turnId)) {
          // 首轮已过终审的回合：仅标记精确点读并保留兜底摘录，不重复推入二轮候选/不浪费 Jev 调用
          exactInspectTurnIds.add(memory.turnId);
          mergeSnippets(memory.turnId, snippets);
          continue;
        }
        const added = add(memory, snippets, snippets.length > 0);
        if (narrowRange && added) exactInspectTurnIds.add(memory.turnId);
      }
    }
  }
  return { candidates, snippetsByTurnId, exactInspectTurnIds };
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
  exactInspectTurnIds: Set<string>;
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
    exactInspectTurnIds: new Set<string>(),
  });
  try {
    const plan = await planEscapeHatchProbes(params);
    if (plan.degraded || plan.probes.length === 0) return empty(0, 0, true, plan.error || 'empty_probes');
    const executed = executeEscapeHatchProbes({ ...params, probes: plan.probes });
    if (executed.candidates.length === 0) {
      if (executed.exactInspectTurnIds.size === 0) {
        return empty(plan.probes.length, 0, false, 'no_candidates');
      }
      return {
        recovered: [],
        snippetsByTurnId: executed.snippetsByTurnId,
        jevScores: new Map<string, number>(),
        probeCount: plan.probes.length,
        candidateCount: 0,
        degraded: false,
        latencyMs: Date.now() - startedAt,
        exactInspectTurnIds: executed.exactInspectTurnIds,
      };
    }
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
    const selectedTurnIds = new Set([
      ...(params.baseSelectedTurnIds || []),
      ...recovered.map((memory) => memory.turnId),
    ]);
    const exactInspectTurnIds = new Set(
      [...executed.exactInspectTurnIds].filter((turnId) => selectedTurnIds.has(turnId)),
    );
    return {
      recovered,
      snippetsByTurnId: executed.snippetsByTurnId,
      jevScores,
      probeCount: plan.probes.length,
      candidateCount: executed.candidates.length,
      degraded: false,
      latencyMs: Date.now() - startedAt,
      exactInspectTurnIds,
    };
  } catch (error) {
    // The escape hatch is supplemental; any failure leaves the Round-1 result untouched.
    return empty(0, 0, true, error instanceof Error ? error.message : String(error));
  }
}
