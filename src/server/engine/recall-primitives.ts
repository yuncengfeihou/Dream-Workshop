import { extractContentBigrams, toChineseBigrams } from '../../shared/calendar.js';
import type { LiveWorldState, WorldPackEntity } from '../../shared/types.js';
import { cleanEntityDisplayName } from '../../shared/world-capabilities.js';

export interface AliasGroupIndex {
  termToGroup: Map<string, string[]>;
  entitySurfaceSpans: string[];
  canonicalByTerm: Map<string, string>;
}

export function buildAliasGroups(entities: WorldPackEntity[], state?: LiveWorldState): AliasGroupIndex {
  const pending = entities.map((entity) => {
    const canonical = entity.mvuNames[0] || cleanEntityDisplayName(entity);
    const terms = [...new Set([canonical, ...entity.mvuNames, ...entity.aliases]
      .map((term) => term.trim())
      .filter((term) => term.length >= 2))];
    return { canonical, terms, bucket: entity.category === 'character' ? 'character' : 'other' };
  });

  const merged: typeof pending = [];
  while (pending.length > 0) {
    const group = pending.shift()!;
    let mergedAny = true;
    while (mergedAny) {
      mergedAny = false;
      for (let i = pending.length - 1; i >= 0; i -= 1) {
        const candidate = pending[i];
        if (candidate.bucket !== group.bucket) continue;
        if (!group.terms.some((term) => candidate.terms.includes(term))) continue;
        group.terms = [...new Set([...group.terms, ...candidate.terms])];
        pending.splice(i, 1);
        mergedAny = true;
      }
    }
    merged.push({ ...group, terms: group.terms.slice(0, 8) });
  }

  const termToGroup = new Map<string, string[]>();
  const canonicalByTerm = new Map<string, string>();
  const surfaces = new Set<string>();
  for (const group of merged) {
    for (const term of group.terms) {
      const key = term.toLowerCase();
      surfaces.add(term);
      if (!termToGroup.has(key)) termToGroup.set(key, [...group.terms]);
      if (!canonicalByTerm.has(key)) canonicalByTerm.set(key, group.canonical);
    }
  }

  const registerLiveName = (rawName: string) => {
    const name = rawName.trim();
    if (name.length < 2) return;
    const key = name.toLowerCase();
    surfaces.add(name);
    if (!termToGroup.has(key)) termToGroup.set(key, [name]);
    if (!canonicalByTerm.has(key)) canonicalByTerm.set(key, name);
  };
  for (const [name, character] of Object.entries(state?.characters || {})) {
    if (character.status !== '已故') registerLiveName(name);
  }
  for (const entity of Object.values(state?.worldEntities || {})) {
    if (entity.status === 'active') registerLiveName(entity.name);
  }

  return {
    termToGroup,
    canonicalByTerm,
    entitySurfaceSpans: [...surfaces].sort((a, b) => b.length - a.length || a.localeCompare(b)),
  };
}

export function toFtsPhrase(term: string): string | null {
  const cleaned = term.trim();
  if (cleaned.length < 2) return null;
  const tokens = toChineseBigrams(cleaned)
    .split(/\s+/)
    .map((token) => token.replace(/"/g, '').trim())
    .filter((token) => token.length > 0)
    .filter((token) => !/^(and|or|not|near)$/i.test(token))
    .filter((token) => !/^[\u4e00-\u9fa5]$/.test(token));
  return tokens.length > 0 ? `"${tokens.join(' ')}"` : null;
}

export function stripEntitySpans(text: string, entitySurfaceSpans: string[]): string {
  const spans = [...new Set(entitySurfaceSpans)]
    .map((span) => span.trim())
    .filter((span) => span.length >= 2)
    .sort((a, b) => b.length - a.length);
  let stripped = text;
  for (const span of spans) {
    const escaped = span.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    stripped = stripped.replace(new RegExp(escaped, 'gi'), ' ');
  }
  return stripped;
}

const CONTENT_SPLIT_RE = /[\s\p{P}\p{S}]+|的|了|在|与|和|将|把|给|向|对|从|被|让|叫|请|去|来|到|说|问|拿|看|找|查|那|这|什么|怎么|是否|有关|关于|事情|东西/u;

function phraseGroup(phrases: string[]): string | null {
  const unique = [...new Set(phrases.filter(Boolean))];
  if (unique.length === 0) return null;
  return unique.length === 1 ? unique[0] : `(${unique.join(' OR ')})`;
}

export function buildConjunctiveFtsQueries(params: {
  text: string;
  focusEntities?: string[];
  aliasGroups?: AliasGroupIndex;
  protagonistName?: string;
  maxGroups?: number;
  maxAliasesPerGroup?: number;
}): { primaryQuery: string | null; fallbackTwoGroupQuery: string | null; groupCount: number } {
  const aliases = params.aliasGroups;
  const protagonistKey = params.protagonistName?.trim().toLowerCase() || '';
  const protagonistGroup = protagonistKey ? aliases?.termToGroup.get(protagonistKey) : undefined;
  const excluded = new Set((protagonistGroup || (protagonistKey ? [protagonistKey] : []))
    .map((term) => term.toLowerCase()));
  const textLower = params.text.toLowerCase();
  const matchedKeys: string[] = [];
  const addGroupKey = (rawTerm: string) => {
    const key = rawTerm.trim().toLowerCase();
    if (!key || excluded.has(key) || !aliases?.termToGroup.has(key)) return;
    if (!matchedKeys.includes(key)) matchedKeys.push(key);
  };
  for (const entity of params.focusEntities || []) addGroupKey(entity);
  for (const term of aliases?.termToGroup.keys() || []) {
    if (term.length >= 2 && textLower.includes(term)) addGroupKey(term);
  }

  const groups: string[] = [];
  const seenGroups = new Set<string>();
  const addGroup = (group: string | null) => {
    if (!group || seenGroups.has(group)) return;
    seenGroups.add(group);
    groups.push(group);
  };
  const aliasLimit = params.maxAliasesPerGroup ?? 6;
  for (const key of matchedKeys) {
    const terms = aliases!.termToGroup.get(key)!;
    const phrases = terms.slice(0, aliasLimit)
      .map(toFtsPhrase)
      .filter((phrase): phrase is string => phrase !== null);
    addGroup(phraseGroup(phrases));
  }

  const spans = [...(aliases?.entitySurfaceSpans || [])];
  if (params.protagonistName?.trim()) spans.push(params.protagonistName.trim());
  const stripped = stripEntitySpans(params.text, spans);
  for (const rawSpan of stripped.split(CONTENT_SPLIT_RE)) {
    const span = rawSpan.trim();
    if (span.length < 2 || extractContentBigrams(span, 16).length === 0) continue;
    const full = toFtsPhrase(span);
    if (!full) continue;
    const short = span.length >= 4
      ? toFtsPhrase(extractContentBigrams(span, 16)[0])
      : null;
    addGroup(phraseGroup(short && short !== full ? [full, short] : [full]));
  }

  const selected = groups.slice(0, Math.max(0, params.maxGroups ?? 3));
  if (selected.length < 2) {
    return { primaryQuery: null, fallbackTwoGroupQuery: null, groupCount: selected.length };
  }
  return {
    primaryQuery: selected.join(' AND '),
    fallbackTwoGroupQuery: selected.length === 3 ? selected.slice(0, 2).join(' AND ') : null,
    groupCount: selected.length,
  };
}

export function selectTimeBucketDiverse<T extends { turnIndex: number }>(
  items: T[],
  limit: number,
  bucketCount?: number,
): T[] {
  if (items.length === 0 || limit <= 0) return [];
  const bucketTotal = Math.max(1, Math.min(
    items.length,
    bucketCount ?? Math.min(8, Math.max(5, limit)),
  ));
  let minTurn = Infinity;
  let maxTurn = -Infinity;
  for (const item of items) {
    minTurn = Math.min(minTurn, item.turnIndex);
    maxTurn = Math.max(maxTurn, item.turnIndex);
  }
  const buckets: T[][] = Array.from({ length: bucketTotal }, () => []);
  for (const item of items) {
    const bucket = maxTurn === minTurn
      ? 0
      : Math.min(bucketTotal - 1, Math.floor(((item.turnIndex - minTurn) / (maxTurn - minTurn)) * bucketTotal));
    buckets[bucket].push(item);
  }
  const selected: T[] = [];
  for (let round = 0; selected.length < limit; round += 1) {
    let added = false;
    for (const bucket of buckets) {
      if (round >= bucket.length || selected.length >= limit) continue;
      selected.push(bucket[round]);
      added = true;
    }
    if (!added) break;
  }
  return selected;
}

export function extractFocusedLineSnippets(
  prose: string,
  terms: string[],
  options?: { contextLines?: number; maxChars?: number; maxSnippets?: number },
): string[] {
  const validTerms = terms.map((term) => term.trim()).filter((term) => term.length >= 2);
  if (!prose || validTerms.length === 0) return [];
  const maxChars = Math.max(1, options?.maxChars ?? 420);
  const maxSnippets = Math.max(0, options?.maxSnippets ?? 2);
  const findMatch = (text: string) => {
    const lower = text.toLowerCase();
    let best = -1;
    for (const term of validTerms) {
      const index = lower.indexOf(term.toLowerCase());
      if (index >= 0 && (best < 0 || index < best)) best = index;
    }
    return best;
  };
  if (!prose.includes('\n')) {
    const match = findMatch(prose);
    if (match < 0) return [];
    const start = Math.max(0, match - Math.floor(maxChars / 2));
    return [prose.slice(start, start + maxChars)];
  }

  const contextLines = Math.max(0, options?.contextLines ?? 3);
  const lines = prose.split(/\r?\n/);
  const windows: Array<{ start: number; end: number }> = [];
  lines.forEach((line, index) => {
    if (findMatch(line) < 0) return;
    windows.push({
      start: Math.max(0, index - contextLines),
      end: Math.min(lines.length, index + contextLines + 1),
    });
  });
  windows.sort((a, b) => a.start - b.start);
  const merged: Array<{ start: number; end: number }> = [];
  for (const window of windows) {
    const previous = merged[merged.length - 1];
    if (previous && window.start <= previous.end) previous.end = Math.max(previous.end, window.end);
    else merged.push({ ...window });
  }
  return merged.slice(0, maxSnippets)
    .map((window) => lines.slice(window.start, window.end).join('\n').slice(0, maxChars))
    .filter(Boolean);
}

export function detectPrecisionRecallCue(text: string): boolean {
  if (!text.trim()) return false;
  const timeCue = /(?:第\s*\d+\s*(?:回|轮|天|日|年|月|卷|章|期)|[一二三四五六七八九十百千万]+\s*(?:回|轮|天|日|年)(?:前|时|那|之)|几(?:年|个月|天|日)前|多日前|当初|上次|上回|那回|那天|那日|那晚|那夜|早先|最早|第一次|头一回|哪一回|什么时候|何时)/i;
  const exactCue = /(?:原话|原文|那句|怎么说的|说过什么|谁说过|谁知道|暗号|密码|密语|口令|代号|暗记|信物|字据|凭证|契约|约定|承诺|答应过|伏笔|线索|旧账|旧事|旧案|时间线)/;
  return timeCue.test(text) || exactCue.test(text);
}
