import type {
  ExplicitSkillDef,
  TextRuleDisplayComponent,
  TextTransformRule,
  WorldPackUiExtension,
} from './types.js';

/**
 * 造梦工坊 P2.4 三作用域声明式文本转换与美化管线（升维替代 ST 正则）：
 * - on_store:    落盘前清洗模型偶发泄漏的思考标签、状态标签或尾注
 * - for_prompt:  回灌 L1 历史对话给 AI 前隐藏纯观赏块，不改动已存储正文
 * - for_display: 流式安全地将标签/模式映射为内置语义组件或样式隔离 sandbox_html 模板，导出 Markdown 自动降级
 */

export const SYSTEM_BUILTIN_CLEANUP_RULES: ReadonlyArray<TextTransformRule> = Object.freeze([
  {
    id: 'global_strip_think_tags',
    name: '清除模型泄漏思考块 (<think>/<thinking>/<thought>/<Thoughtchain>/<reasoning>)',
    enabled: true,
    scope: 'on_store',
    pattern:
      '<(?:think|thinking|thought|Thoughtchain|reasoning)(?:\\s[^>]*)?>[\\s\\S]*?<\\/(?:think|thinking|thought|Thoughtchain|reasoning)>',
    flags: 'gi',
    replacement: '',
    order: 10,
    source: 'global',
  },
  {
    id: 'global_strip_think_unclosed_head',
    name: '清除开头至孤立闭合思考标签 (</think> 等)',
    enabled: true,
    scope: 'on_store',
    pattern: '^[\\s\\S]*?<\\/(?:think|thinking|thought|Thoughtchain|reasoning)>',
    flags: 'gi',
    replacement: '',
    order: 12,
    source: 'global',
  },
  {
    id: 'global_strip_think_unclosed_tail',
    name: '清除尾部未闭合思考标签 (<think> 等至末尾)',
    enabled: true,
    scope: 'on_store',
    pattern: '<(?:think|thinking|thought|Thoughtchain|reasoning)(?:\\s[^>]*)?>[\\s\\S]*$',
    flags: 'gi',
    replacement: '',
    order: 14,
    source: 'global',
  },
  {
    id: 'global_strip_st_meta_tags',
    name: '清除单 Pass 遗留控制标签 (<UpdateVariable>/<mirror_options>/<content>)',
    enabled: true,
    scope: 'on_store',
    pattern:
      '<(?:UpdateVariable|JSONPatch|mirror_options|mirror_status)(?:\\s[^>]*)?>[\\s\\S]*?<\\/(?:UpdateVariable|JSONPatch|mirror_options|mirror_status)>',
    flags: 'gi',
    replacement: '',
    order: 20,
    source: 'global',
  },
  {
    id: 'global_strip_st_meta_unclosed_tail',
    name: '清除尾部未闭合控制标签 (<UpdateVariable>/<mirror_options> 等至末尾)',
    enabled: true,
    scope: 'on_store',
    pattern: '<(?:UpdateVariable|JSONPatch|mirror_options|mirror_status)(?:\\s[^>]*)?>[\\s\\S]*$',
    flags: 'gi',
    replacement: '',
    order: 22,
    source: 'global',
  },
  {
    id: 'global_strip_content_wrappers',
    name: '剥离孤立 <content> 与 <StatusPlaceHolderImpl/> 包装',
    enabled: true,
    scope: 'on_store',
    pattern: '<\\/?content>|<StatusPlaceHolderImpl\\s*\\/?>',
    flags: 'gi',
    replacement: '',
    order: 30,
    source: 'global',
  },
  {
    id: 'global_prompt_strip_think_tags',
    name: '回灌前纵深防御：清除思考块 (<think>/<thinking>/<reasoning>)',
    enabled: true,
    scope: 'for_prompt',
    pattern:
      '<(?:think|thinking|thought|Thoughtchain|reasoning)(?:\\s[^>]*)?>[\\s\\S]*?<\\/(?:think|thinking|thought|Thoughtchain|reasoning)>',
    flags: 'gi',
    replacement: '',
    order: 5,
    source: 'global',
  },
  {
    id: 'global_prompt_strip_think_unclosed_head',
    name: '回灌前纵深防御：清除开头至孤立闭合思考标签',
    enabled: true,
    scope: 'for_prompt',
    pattern: '^[\\s\\S]*?<\\/(?:think|thinking|thought|Thoughtchain|reasoning)>',
    flags: 'gi',
    replacement: '',
    order: 6,
    source: 'global',
  },
  {
    id: 'global_prompt_strip_think_unclosed_tail',
    name: '回灌前纵深防御：清除尾部未闭合思考标签',
    enabled: true,
    scope: 'for_prompt',
    pattern: '<(?:think|thinking|thought|Thoughtchain|reasoning)(?:\\s[^>]*)?>[\\s\\S]*$',
    flags: 'gi',
    replacement: '',
    order: 7,
    source: 'global',
  },
  {
    id: 'global_prompt_strip_st_meta_tags',
    name: '回灌前纵深防御：清除残留控制标签 (<UpdateVariable>/<mirror_options>)',
    enabled: true,
    scope: 'for_prompt',
    pattern:
      '<(?:UpdateVariable|JSONPatch|mirror_options|mirror_status)(?:\\s[^>]*)?>[\\s\\S]*?<\\/(?:UpdateVariable|JSONPatch|mirror_options|mirror_status)>',
    flags: 'gi',
    replacement: '',
    order: 8,
    source: 'global',
  },
  {
    id: 'global_prompt_strip_st_meta_unclosed_tail',
    name: '回灌前纵深防御：清除尾部未闭合控制标签',
    enabled: true,
    scope: 'for_prompt',
    pattern: '<(?:UpdateVariable|JSONPatch|mirror_options|mirror_status)(?:\\s[^>]*)?>[\\s\\S]*$',
    flags: 'gi',
    replacement: '',
    order: 8.5,
    source: 'global',
  },
  {
    id: 'global_prompt_strip_content_wrappers',
    name: '回灌前纵深防御：剥离 <content> 与 <StatusPlaceHolderImpl/>',
    enabled: true,
    scope: 'for_prompt',
    pattern: '<\\/?content>|<StatusPlaceHolderImpl\\s*\\/?>',
    flags: 'gi',
    replacement: '',
    order: 9,
    source: 'global',
  },
] as TextTransformRule[]).map((rule) => Object.freeze(rule));

export const DEFAULT_GLOBAL_TEXT_RULES: TextTransformRule[] = [];

export const TEXT_RULE_COMPONENT_TEMPLATES: TextTransformRule[] = [
  {
    id: 'global_prompt_hide_ornament',
    name: '回灌前隐藏纯装饰块 (<df-ornament>)',
    enabled: true,
    scope: 'for_prompt',
    pattern: '<df-ornament(?:\\s[^>]*)?>[\\s\\S]*?<\\/df-ornament>',
    flags: 'gi',
    replacement: '',
    order: 10,
    source: 'global',
  },
  {
    id: 'global_display_ornament_tag',
    name: '纯观赏装饰分隔条 (<df-ornament>)',
    enabled: true,
    scope: 'for_display',
    pattern: '<df-ornament(?:\\s[^>]*)?>([\\s\\S]*?)<\\/df-ornament>',
    flags: 'gi',
    component: 'scene_banner',
    componentConfig: {
      bodyTemplate: '$1',
      markdownFallback: '',
    },
    order: 15,
    source: 'global',
  },
  {
    id: 'global_display_letter_tag',
    name: '信笺语义块 (<letter>)',
    enabled: true,
    scope: 'for_display',
    pattern: '<letter(?:\\s+title="([^"]*)")?>([\\s\\S]*?)<\\/letter>',
    flags: 'gi',
    component: 'letter',
    componentConfig: {
      titleTemplate: '$1',
      bodyTemplate: '$2',
      markdownFallback: '> **【信笺 · $1】**\n> $2',
    },
    order: 20,
    source: 'global',
  },
  {
    id: 'global_display_chat_tag',
    name: '通讯/传讯气泡 (<chat>)',
    enabled: true,
    scope: 'for_display',
    pattern: '<chat(?:\\s+speaker="([^"]*)")?>([\\s\\S]*?)<\\/chat>',
    flags: 'gi',
    component: 'chat_bubble',
    componentConfig: {
      speakerTemplate: '$1',
      bodyTemplate: '$2',
      markdownFallback: '> **$1**：$2',
    },
    order: 30,
    source: 'global',
  },
  {
    id: 'global_display_info_card_tag',
    name: '情报/系统卡片 (<info_card>)',
    enabled: true,
    scope: 'for_display',
    pattern: '<info_card(?:\\s+title="([^"]*)")?(?:\\s+subtitle="([^"]*)")?>([\\s\\S]*?)<\\/info_card>',
    flags: 'gi',
    component: 'info_card',
    componentConfig: {
      titleTemplate: '$1',
      subtitleTemplate: '$2',
      bodyTemplate: '$3',
      markdownFallback: '> **✦ $1**（$2）\n> $3',
    },
    order: 40,
    source: 'global',
  },
  {
    id: 'global_display_collapsible_tag',
    name: '折叠附录 (<collapsible>)',
    enabled: true,
    scope: 'for_display',
    pattern: '<collapsible(?:\\s+title="([^"]*)")?>([\\s\\S]*?)<\\/collapsible>',
    flags: 'gi',
    component: 'collapsible',
    componentConfig: {
      titleTemplate: '$1',
      bodyTemplate: '$2',
      markdownFallback: '> **[$1]**\n> $2',
    },
    order: 50,
    source: 'global',
  },
];

/**
 * Global / Preset / WorldPack 三级叠加（同 id 由更具体层级覆盖，按 order 排序）
 */
export type MergedTextRuleTier = 'builtin' | 'global' | 'preset' | 'worldpack';

export interface InspectedTextRuleEntry {
  rule: TextTransformRule;
  tier: MergedTextRuleTier;
  status: 'active' | 'disabled' | 'overridden';
  overriddenByTier?: MergedTextRuleTier;
}

export interface InspectedMergedTextRulesResult {
  effectiveRules: TextTransformRule[];
  effectiveEnabledCount: number;
  tierEntries: InspectedTextRuleEntry[];
}

/**
 * 透视合并后全部规则来源与覆盖关系，确保计数口径与运行时 mergeTextRules 100% 一致
 */
export function inspectMergedTextRules(
  globalRules: TextTransformRule[] = DEFAULT_GLOBAL_TEXT_RULES,
  presetRules?: TextTransformRule[],
  worldPackRules?: TextTransformRule[],
): InspectedMergedTextRulesResult {
  const builtinIds = new Set(SYSTEM_BUILTIN_CLEANUP_RULES.map((rule) => rule.id));
  const winnerTierById = new Map<string, MergedTextRuleTier>();
  for (const r of globalRules || []) {
    if (r?.id && !builtinIds.has(r.id)) winnerTierById.set(r.id, 'global');
  }
  for (const r of presetRules || []) {
    if (r?.id && !builtinIds.has(r.id)) winnerTierById.set(r.id, 'preset');
  }
  for (const r of worldPackRules || []) {
    if (r?.id && !builtinIds.has(r.id)) winnerTierById.set(r.id, 'worldpack');
  }

  const tierEntries: InspectedTextRuleEntry[] = [];
  for (const rule of SYSTEM_BUILTIN_CLEANUP_RULES) {
    tierEntries.push({
      rule: { ...rule },
      tier: 'builtin',
      status: rule.enabled ? 'active' : 'disabled',
    });
  }
  const collectTier = (list: TextTransformRule[] | undefined, tier: 'global' | 'preset' | 'worldpack') => {
    for (const rule of list || []) {
      if (!rule || !rule.id) continue;
      if (builtinIds.has(rule.id)) {
        tierEntries.push({ rule: { ...rule, source: tier }, tier, status: 'overridden', overriddenByTier: 'builtin' });
        continue;
      }
      const winner = winnerTierById.get(rule.id);
      if (winner && winner !== tier) {
        tierEntries.push({ rule: { ...rule, source: tier }, tier, status: 'overridden', overriddenByTier: winner });
      } else {
        tierEntries.push({ rule: { ...rule, source: tier }, tier, status: rule.enabled ? 'active' : 'disabled' });
      }
    }
  };
  collectTier(globalRules, 'global');
  collectTier(presetRules, 'preset');
  collectTier(worldPackRules, 'worldpack');

  const effectiveRules = mergeTextRules(globalRules, presetRules, worldPackRules);
  const effectiveEnabledCount = effectiveRules.filter((rule) => rule.enabled).length;
  return { effectiveRules, effectiveEnabledCount, tierEntries };
}

export function upsertTextRuleInPlace(
  list: TextTransformRule[],
  rule: TextTransformRule,
): TextTransformRule[] {
  let replaced = false;
  const next = list.map((item) => {
    if (item.id !== rule.id) return item;
    replaced = true;
    return rule;
  });
  return replaced ? next : [...next, rule];
}

export function mergeTextRules(
  globalRules: TextTransformRule[] = DEFAULT_GLOBAL_TEXT_RULES,
  presetRules?: TextTransformRule[],
  worldPackRules?: TextTransformRule[],
): TextTransformRule[] {
  const builtinIds = new Set(SYSTEM_BUILTIN_CLEANUP_RULES.map((rule) => rule.id));
  const byId = new Map<string, TextTransformRule>();
  const feed = (list: TextTransformRule[] | undefined, source: 'global' | 'preset' | 'worldpack') => {
    for (const r of list || []) {
      if (!r || !r.id || builtinIds.has(r.id)) continue;
      byId.set(r.id, { ...r, source: r.source || source });
    }
  };
  feed(globalRules, 'global');
  feed(presetRules, 'preset');
  feed(worldPackRules, 'worldpack');
  return [
    ...SYSTEM_BUILTIN_CLEANUP_RULES.map((rule) => ({ ...rule })),
    ...[...byId.values()].sort((a, b) => (a.order ?? 100) - (b.order ?? 100)),
  ];
}

const REGEX_CACHE_MAX = 256;
const compiledRegexCache = new Map<string, RegExp>();
const REDOS_RISK_RE = /(?:\([^)]*[+*][^)]*\)|\[[^\]]*\][+*])[+*]|\([^)]*[+*][^)]*\)\{\d+,\}/;

export function compileRegexSafe(pattern: string, flags = 'gm'): RegExp | null {
  if (!pattern || pattern.length > 1000) return null;
  if (REDOS_RISK_RE.test(pattern)) return null;
  const normalizedFlags = flags.includes('g') ? flags : `${flags}g`;
  const cacheKey = `${normalizedFlags}\u0000${pattern}`;
  const cached = compiledRegexCache.get(cacheKey);
  if (cached) {
    // LRU：命中先删再插维持最新，并重置 lastIndex 防止跨调用游标残留
    compiledRegexCache.delete(cacheKey);
    compiledRegexCache.set(cacheKey, cached);
    cached.lastIndex = 0;
    return cached;
  }
  try {
    const re = new RegExp(pattern, normalizedFlags);
    if (compiledRegexCache.size >= REGEX_CACHE_MAX) {
      const oldestKey = compiledRegexCache.keys().next().value;
      if (oldestKey !== undefined) compiledRegexCache.delete(oldestKey);
    }
    compiledRegexCache.set(cacheKey, re);
    return re;
  } catch {
    return null;
  }
}

function interpolateGroups(template: string | undefined, match: RegExpMatchArray): string {
  if (!template) return '';
  return template.replace(/\$(\d+)/g, (_m, idxStr) => {
    const idx = Number(idxStr);
    return match[idx] !== undefined ? String(match[idx]).trim() : '';
  });
}

/**
 * 执行 on_store 或 for_prompt 作用域的文本清洗规则并记录实际命中规则（纯函数，不篡改入参）
 */
export function applyTextRulesDetailed(
  text: string,
  rules: TextTransformRule[],
  scope: 'on_store' | 'for_prompt',
): {
  text: string;
  matchedRuleIds: string[];
  matchedRuleNames: string[];
} {
  if (!text) return { text: '', matchedRuleIds: [], matchedRuleNames: [] };
  let out = text.replace(/\r\n/g, '\n');
  let firstClosedThinkIndex = -1;
  const matchedRuleIds: string[] = [];
  const matchedRuleNames: string[] = [];
  const active = mergeTextRules(rules).filter((r) => r.enabled && r.scope === scope);
  for (const r of active) {
    const re = compileRegexSafe(r.pattern, r.flags || 'gm');
    if (!re) continue;
    re.lastIndex = 0;
    const isUnclosedHeadRule =
      r.id === 'global_strip_think_unclosed_head' ||
      r.id === 'global_prompt_strip_think_unclosed_head' ||
      /^\^\[\\s\\S\]\*\?<\\\/\([^)]*(?:think|Thoughtchain)/i.test(r.pattern);
    if (isUnclosedHeadRule) {
      if (re.test(out)) {
        re.lastIndex = 0;
        STREAM_STRAY_THINK_CLOSE_RE.lastIndex = 0;
        const closeMatch = STREAM_STRAY_THINK_CLOSE_RE.exec(out);
        STREAM_STRAY_THINK_CLOSE_RE.lastIndex = 0;
        const strayCloseAfterClosedThink =
          firstClosedThinkIndex >= 0 && (!closeMatch || closeMatch.index >= firstClosedThinkIndex);
        const strippedHead = out.replace(re, r.replacement ?? '');
        const nextOut =
          strayCloseAfterClosedThink || !strippedHead.trim()
            ? out.replace(STREAM_STRAY_THINK_CLOSE_RE, '')
            : strippedHead.replace(STREAM_STRAY_THINK_CLOSE_RE, '');
        if (nextOut !== out) {
          matchedRuleIds.push(r.id);
          matchedRuleNames.push(r.name);
          out = nextOut;
        }
      }
      continue;
    }
    const isClosedThinkRule =
      r.id === 'global_strip_think_tags' ||
      r.id === 'global_prompt_strip_think_tags' ||
      (/<(?:\\?:)?(?:think|thinking|thought|Thoughtchain|reasoning)/i.test(r.pattern) &&
        /<\\\/(?:\\?:)?(?:think|thinking|thought|Thoughtchain|reasoning)/i.test(r.pattern));
    let matchedIdx = -1;
    if (isClosedThinkRule && firstClosedThinkIndex < 0) {
      re.lastIndex = 0;
      const closedMatch = re.exec(out);
      re.lastIndex = 0;
      matchedIdx = closedMatch ? closedMatch.index : -1;
    }
    re.lastIndex = 0;
    const didMatch = re.test(out);
    re.lastIndex = 0;
    const next = out.replace(re, r.replacement ?? '');
    if (didMatch || next !== out) {
      matchedRuleIds.push(r.id);
      matchedRuleNames.push(r.name);
    }
    if (isClosedThinkRule && next !== out && matchedIdx >= 0 && firstClosedThinkIndex < 0) {
      firstClosedThinkIndex = matchedIdx;
    }
    out = next;
  }
  return {
    text: out.replace(/\n{3,}/g, '\n\n').trim(),
    matchedRuleIds,
    matchedRuleNames,
  };
}

/**
 * 执行 on_store 或 for_prompt 作用域的文本清洗规则（纯函数，不篡改入参）
 */
export function applyTextRules(
  text: string,
  rules: TextTransformRule[],
  scope: 'on_store' | 'for_prompt',
): string {
  return applyTextRulesDetailed(text, rules, scope).text;
}

/**
 * 统一 Prompt 注入面与检索查询面净化器：在消费历史正文或片段前执行 for_prompt 规则过滤
 */
export function sanitizeProseForPrompt(
  prose: string,
  rules: TextTransformRule[] = DEFAULT_GLOBAL_TEXT_RULES,
): string {
  if (!prose) return '';
  return applyTextRules(prose, rules, 'for_prompt');
}

export const THINKING_BLOCK_TAGS = [
  'think',
  'thinking',
  'thought',
  'Thoughtchain',
  'reasoning',
] as const;

export const SILENT_CONTROL_TAGS = [
  'UpdateVariable',
  'JSONPatch',
  'mirror_options',
  'mirror_status',
] as const;

const STREAM_CONTROL_TAGS = [...THINKING_BLOCK_TAGS, ...SILENT_CONTROL_TAGS] as const;
const STREAM_TAG_UNION = STREAM_CONTROL_TAGS.join('|');
const STREAM_CLOSED_THINK_RE = new RegExp(
  `<(?:${THINKING_BLOCK_TAGS.join('|')})(?:\\s[^>]*)?>[\\s\\S]*?<\\/(?:${THINKING_BLOCK_TAGS.join('|')})>`,
  'gi',
);
const STREAM_CLOSED_CONTROL_RE = new RegExp(
  `<(?:${SILENT_CONTROL_TAGS.join('|')})(?:\\s[^>]*)?>[\\s\\S]*?<\\/(?:${SILENT_CONTROL_TAGS.join('|')})>`,
  'gi',
);
const STREAM_UNCLOSED_HEAD_RE = /^[\s\S]*?<\/(?:think|thinking|thought|Thoughtchain|reasoning)\s*>/i;
const STREAM_STRAY_THINK_CLOSE_RE = /<\/(?:think|thinking|thought|Thoughtchain|reasoning)\s*>/gi;
const THINKING_CLOSE_RE = new RegExp(`<\\/(?:${THINKING_BLOCK_TAGS.join('|')})\\s*>`, 'i');
const MAX_THINKING_CLOSE_TAIL = Math.max(...THINKING_BLOCK_TAGS.map((t) => t.length)) + 5;
const STREAM_UNCLOSED_TAIL_RE = new RegExp(`<(?:${STREAM_TAG_UNION})(?:\\s[^>]*)?>[\\s\\S]*$`, 'gi');
const STREAM_CONTENT_WRAPPER_RE = /<\/?content>|<StatusPlaceHolderImpl\s*\/?>/gi;
const STREAM_PARTIAL_OPEN_TAG_RE = /<\/?[a-zA-Z_-]{0,24}$/;

/**
 * 流式展示期控制/思考标签兜底清洗：清除已闭合、孤立闭合头、未闭合尾以及末尾残缺控制标签前缀
 */
export function sanitizeStreamingProse(prose: string): string {
  if (!prose) return '';
  let out = prose.replace(/\r\n/g, '\n');
  STREAM_CLOSED_THINK_RE.lastIndex = 0;
  const firstClosedMatch = STREAM_CLOSED_THINK_RE.exec(out);
  const firstClosedThinkIndex = firstClosedMatch ? firstClosedMatch.index : -1;
  STREAM_CLOSED_THINK_RE.lastIndex = 0;
  const afterThinkStrip = out.replace(STREAM_CLOSED_THINK_RE, '');
  out = afterThinkStrip.replace(STREAM_CLOSED_CONTROL_RE, '');
  if (STREAM_UNCLOSED_HEAD_RE.test(out)) {
    STREAM_STRAY_THINK_CLOSE_RE.lastIndex = 0;
    const closeMatch = STREAM_STRAY_THINK_CLOSE_RE.exec(out);
    STREAM_STRAY_THINK_CLOSE_RE.lastIndex = 0;
    const strayCloseAfterClosedThink =
      firstClosedThinkIndex >= 0 && (!closeMatch || closeMatch.index >= firstClosedThinkIndex);
    const strippedHead = out.replace(STREAM_UNCLOSED_HEAD_RE, '');
    if (strayCloseAfterClosedThink || !strippedHead.trim()) {
      out = out.replace(STREAM_STRAY_THINK_CLOSE_RE, '');
    } else {
      out = strippedHead.replace(STREAM_STRAY_THINK_CLOSE_RE, '');
    }
  }
  out = out.replace(STREAM_UNCLOSED_TAIL_RE, '');
  out = out.replace(STREAM_CONTENT_WRAPPER_RE, '');
  const partialMatch = out.match(STREAM_PARTIAL_OPEN_TAG_RE);
  if (partialMatch) {
    const partialLower = partialMatch[0].slice(1).replace(/^\//, '').toLowerCase();
    const candidates = [...STREAM_CONTROL_TAGS, 'content', 'StatusPlaceHolderImpl'];
    if (
      partialLower.length === 0 ||
      candidates.some((tag) => tag.toLowerCase().startsWith(partialLower))
    ) {
      out = out.slice(0, out.length - partialMatch[0].length);
    }
  }
  return out.replace(/^\n+/, '');
}

export interface StreamingControlTagFilterOptions {
  /** 命中 THINKING_BLOCK_TAGS（<think>/<Thoughtchain> 等）时实时分流思考增量 */
  onThinkingDelta?: (delta: string) => void;
}

/**
 * 服务端流式输出增量过滤器：
 * - 命中 THINKING_BLOCK_TAGS 时按安全尾缓冲实时将思考增量分流给 onThinkingDelta，并在闭合后清洗紧随前导空行；
 * - 命中 SILENT_CONTROL_TAGS 时静默吞掉；
 * - 仅在末尾可能出现潜在起始标签时短暂暂存（<=128 字符）；未闭合思考标签绝不吐入正文。
 */
export function createStreamingControlTagFilter(
  options?: StreamingControlTagFilterOptions,
): {
  push: (delta: string) => string;
  flush: () => string;
} {
  let pending = '';
  let insideBlockTag: string | null = null;
  let insideThinking = false;
  let thinkingStartedInBlock = false;
  let blockBuffer = '';
  let emittedAnyText = false;
  let seenClosedThinkingBlock = false;
  let trimLeadingNewlinesAfterBlock = false;

  const isKnownBlockTag = (name: string): string | null => {
    const lower = name.toLowerCase();
    return STREAM_CONTROL_TAGS.find((t) => t.toLowerCase() === lower) ?? null;
  };

  const isThinkingBlockTag = (name: string): boolean => {
    const lower = name.toLowerCase();
    return THINKING_BLOCK_TAGS.some((t) => t.toLowerCase() === lower);
  };

  const isPrefixOfKnownTag = (raw: string): boolean => {
    const allTags = [...STREAM_CONTROL_TAGS, 'content', 'StatusPlaceHolderImpl'];
    if (raw.startsWith('</')) {
      const rest = raw.slice(2);
      if (!rest) return true;
      const wsIdx = rest.search(/\s/);
      if (wsIdx < 0) {
        const lower = rest.toLowerCase();
        return allTags.some((t) => t.toLowerCase().startsWith(lower));
      }
      const tagName = rest.slice(0, wsIdx).toLowerCase();
      return allTags.some((t) => t.toLowerCase() === tagName) && /^\s*$/.test(rest.slice(wsIdx));
    }
    const rest = raw.slice(1);
    if (!rest) return true;
    const wsIdx = rest.search(/\s/);
    if (wsIdx < 0) {
      const lower = rest.toLowerCase();
      return allTags.some((t) => t.toLowerCase().startsWith(lower));
    }
    const tagName = rest.slice(0, wsIdx).toLowerCase();
    return allTags.some((t) => t.toLowerCase() === tagName);
  };

  const push = (delta: string): string => {
    if (!delta) return '';
    pending += delta;
    let out = '';

    while (pending.length > 0) {
      if (insideBlockTag) {
        blockBuffer += pending;
        pending = '';
        const sameCloseRe = new RegExp(`<\\/${insideBlockTag}\\s*>`, 'i');
        const m = sameCloseRe.exec(blockBuffer) ?? (insideThinking ? THINKING_CLOSE_RE.exec(blockBuffer) : null);
        if (m) {
          if (insideThinking) {
            seenClosedThinkingBlock = true;
            if (options?.onThinkingDelta) {
              let piece = blockBuffer.slice(0, m.index);
              if (!thinkingStartedInBlock) {
                piece = piece.replace(/^[\r\n]+/, '');
              }
              if (piece) {
                thinkingStartedInBlock = true;
                options.onThinkingDelta(piece);
              }
            }
          }
          const rest = blockBuffer.slice(m.index + m[0].length);
          insideBlockTag = null;
          insideThinking = false;
          thinkingStartedInBlock = false;
          blockBuffer = '';
          trimLeadingNewlinesAfterBlock = true;
          pending = rest;
          continue;
        }
        if (insideThinking && options?.onThinkingDelta) {
          // 保留足以容纳最长思考闭合标签的安全尾缓冲（支持跨标签名异名闭合），实时推送安全前缀
          const closeTagLen = MAX_THINKING_CLOSE_TAIL;
          if (blockBuffer.length > closeTagLen) {
            let emitPart = blockBuffer.slice(0, blockBuffer.length - closeTagLen);
            blockBuffer = blockBuffer.slice(blockBuffer.length - closeTagLen);
            if (!thinkingStartedInBlock) {
              emitPart = emitPart.replace(/^[\r\n]+/, '');
            }
            if (emitPart) {
              thinkingStartedInBlock = true;
              options.onThinkingDelta(emitPart);
            }
          }
        } else if (blockBuffer.length > 512) {
          // 静默控制标签防失控增长：保留末尾足以匹配闭合标签的窗口
          blockBuffer = blockBuffer.slice(-64);
        }
        break;
      }

      if (trimLeadingNewlinesAfterBlock) {
        const stripped = pending.replace(/^[\r\n]+/, '');
        if (!stripped) {
          pending = '';
          break;
        }
        pending = stripped;
        trimLeadingNewlinesAfterBlock = false;
      }

      const ltIdx = pending.indexOf('<');
      if (ltIdx < 0) {
        out += pending;
        pending = '';
        break;
      }

      if (ltIdx > 0) {
        const plain = pending.slice(0, ltIdx);
        out += plain;
        pending = pending.slice(ltIdx);
      }

      const gtIdx = pending.indexOf('>');
      if (gtIdx < 0) {
        if (pending.length <= 128 && isPrefixOfKnownTag(pending)) {
          break;
        }
        out += pending[0];
        pending = pending.slice(1);
        continue;
      }

      const tagExpr = pending.slice(0, gtIdx + 1);
      const openMatch = tagExpr.match(/^<([a-zA-Z_][a-zA-Z0-9_-]*)(?:\s[^>]*)?>$/);
      const closeMatch = tagExpr.match(/^<\/([a-zA-Z_][a-zA-Z0-9_-]*)\s*>$/);

      if (openMatch) {
        const known = isKnownBlockTag(openMatch[1]);
        if (known) {
          insideBlockTag = known;
          insideThinking = isThinkingBlockTag(known);
          thinkingStartedInBlock = false;
          blockBuffer = '';
          pending = pending.slice(gtIdx + 1);
          continue;
        }
        if (openMatch[1].toLowerCase() === 'content') {
          pending = pending.slice(gtIdx + 1);
          continue;
        }
      }

      if (closeMatch) {
        const knownClose = isKnownBlockTag(closeMatch[1]);
        if (knownClose) {
          // 遇到开头缺失起始标签的孤立 </think>：仅在尚未闭合真实思考块且尚未输出正文时吞掉前导并洗空行；
          // 若此前已闭合过思考块或已出正文（文末孤立 </think>），仅剥除标签本身，绝不误删正文
          if (!emittedAnyText && !seenClosedThinkingBlock) {
            if (isThinkingBlockTag(knownClose) && options?.onThinkingDelta && out.trim()) {
              options.onThinkingDelta(out.replace(/^[\r\n]+/, ''));
            }
            out = '';
            trimLeadingNewlinesAfterBlock = true;
          }
          pending = pending.slice(gtIdx + 1);
          continue;
        }
        if (closeMatch[1].toLowerCase() === 'content') {
          pending = pending.slice(gtIdx + 1);
          continue;
        }
      }

      if (/^<StatusPlaceHolderImpl\s*\/?>$/i.test(tagExpr)) {
        pending = pending.slice(gtIdx + 1);
        continue;
      }

      out += tagExpr;
      pending = pending.slice(gtIdx + 1);
    }

    if (out.trim()) emittedAnyText = true;
    return out;
  };

  const flush = (): string => {
    if (insideBlockTag) {
      // 未闭合思考标签：仅将已产出的思考文本分流给思考回调，绝不吐入正文（由上层 on_store 与非空拦截兜底）
      if (insideThinking && options?.onThinkingDelta && blockBuffer) {
        let remThinking = blockBuffer.replace(/<\/?[a-zA-Z_-]{0,24}$/, '');
        if (!thinkingStartedInBlock) {
          remThinking = remThinking.replace(/^[\r\n]+/, '');
        }
        if (remThinking) {
          options.onThinkingDelta(remThinking);
        }
      }
      insideBlockTag = null;
      insideThinking = false;
      thinkingStartedInBlock = false;
      blockBuffer = '';
      pending = '';
      return '';
    }
    const rem = pending;
    pending = '';
    if (!rem) return '';
    const cleaned = sanitizeStreamingProse(rem);
    return trimLeadingNewlinesAfterBlock ? cleaned.replace(/^[\r\n]+/, '') : cleaned;
  };

  return { push, flush };
}

export type DisplayBlock =
  | { type: 'scene_banner'; text: string }
  | { type: 'system_callout'; text: string }
  | { type: 'info_card'; title: string; subtitle?: string; body: string; line1?: string; line2?: string }
  | { type: 'chat_bubble'; speaker: string; body: string }
  | { type: 'letter'; title: string; body: string }
  | { type: 'collapsible'; title: string; body: string }
  | { type: 'sandbox_html'; title: string; html: string; rawText: string }
  | {
      type: 'inline_widget';
      extensionId: string;
      title: string;
      tag: string;
      attributes: Record<string, string>;
      innerText: string;
      rawText: string;
    }
  | { type: 'paragraph'; text: string };

function sanitizeWidgetTagName(raw: string | undefined): string {
  if (!raw) return '';
  const cleaned = raw.trim().replace(/^<|>$/g, '').replace(/[^a-zA-Z0-9_-]/g, '');
  return /^[a-zA-Z][a-zA-Z0-9_-]*$/.test(cleaned) ? cleaned : '';
}

function parseXmlAttributes(attrSource: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  if (!attrSource) return attrs;
  const re = /([a-zA-Z_][a-zA-Z0-9_-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(attrSource)) !== null) {
    attrs[m[1]] = (m[2] ?? m[3] ?? m[4] ?? '').trim();
  }
  return attrs;
}

function buildInlineWidgetTagRegex(tagName: string): RegExp {
  // 支持 <tag a="1">body</tag> 以及自闭合 <tag a="1" />（绝不跨正文吞掉后续同名标签）
  return new RegExp(
    `<${tagName}(\\s+(?:[^>"'/]|"[^"]*"|'[^']*'|\\/(?!>))*)?(?:\\s*\\/>|>([\\s\\S]*?)<\\/${tagName}>)`,
    'gi',
  );
}

interface MatchedSpan {
  start: number;
  end: number;
  block: DisplayBlock;
}

function buildDisplayBlockFromMatch(
  component: TextRuleDisplayComponent,
  rule: TextTransformRule,
  match: RegExpMatchArray,
): DisplayBlock {
  const cfg = rule.componentConfig || {};
  const fallbackBody = (match[2] ?? match[1] ?? match[0] ?? '').trim();
  const title = interpolateGroups(cfg.titleTemplate, match) || rule.name;
  const subtitle = interpolateGroups(cfg.subtitleTemplate, match) || undefined;
  const body = (cfg.bodyTemplate ? interpolateGroups(cfg.bodyTemplate, match) : fallbackBody).trim();
  const speaker = interpolateGroups(cfg.speakerTemplate, match) || '讯息';

  switch (component) {
    case 'scene_banner':
      return {
        type: 'scene_banner',
        text: (cfg.bodyTemplate ? body : (match[1] ?? body ?? match[0])).trim(),
      };
    case 'system_callout':
      return { type: 'system_callout', text: (body || match[0]).trim() };
    case 'info_card':
      return { type: 'info_card', title, subtitle, body };
    case 'chat_bubble':
      return { type: 'chat_bubble', speaker, body };
    case 'letter':
      return { type: 'letter', title: title || '书信', body };
    case 'collapsible':
      return { type: 'collapsible', title: title || '展开详情', body };
    case 'sandbox_html': {
      const html = cfg.htmlTemplate ? interpolateGroups(cfg.htmlTemplate, match) : match[0];
      return { type: 'sandbox_html', title: title || rule.name, html, rawText: match[0] };
    }
  }
}

function parsePlainLinesToBlocks(chunk: string, explicitSkills: ExplicitSkillDef[]): DisplayBlock[] {
  const rawLines = chunk.split('\n');
  const blocks: DisplayBlock[] = [];
  const cardPatterns = explicitSkills
    .map((s) => s.cardRenderPattern)
    .filter((p): p is NonNullable<ExplicitSkillDef['cardRenderPattern']> => Boolean(p?.headerPrefix));

  for (let i = 0; i < rawLines.length; i += 1) {
    const line = rawLines[i].trim();
    if (!line) continue;

    // 1. 通用时空定场条 〔...〕
    if (/^〔[^〕]+〕$/.test(line)) {
      blocks.push({ type: 'scene_banner', text: line.slice(1, -1).trim() });
      continue;
    }

    // 2. 声明式技能卡片（兼容 WorldPack explicitSkills.cardRenderPattern -> info_card）
    const matchedPattern = cardPatterns.find((p) => line.startsWith(p.headerPrefix));
    if (matchedPattern) {
      const next1 = (rawLines[i + 1] || '').trim();
      const next2 = (rawLines[i + 2] || '').trim();
      const l1Match = !matchedPattern.line1Prefix || next1.startsWith(matchedPattern.line1Prefix);
      const l2Match = !matchedPattern.line2Prefix || next2.startsWith(matchedPattern.line2Prefix);
      if (l1Match || l2Match) {
        blocks.push({
          type: 'info_card',
          title: matchedPattern.title,
          subtitle: next1 || undefined,
          body: next2 || '',
          line1: next1,
          line2: next2,
        });
        i += 2;
        continue;
      }
    }

    // 3. 系统提示 / 批注行 【...】
    if (/^【[^】]+】$/.test(line)) {
      blocks.push({ type: 'system_callout', text: line });
      continue;
    }

    blocks.push({ type: 'paragraph', text: line });
  }
  return blocks;
}

/**
 * 流式安全的展示块解析器：
 * - 优先匹配 WorldPack 声明的 `inline_widget` 沙盒微件标签（如 `<intel_phone ...>...</intel_phone>`）；
 * - 再按 order 扫描所有启用的 `for_display` 块级规则（跳过重叠区间）；
 * - 若 `isStreaming = true`，未闭合的自定义标签不会被吞掉，优雅退化为普通段落直出；
 * - 其余正文段再按行级规则解析为 scene_banner / info_card / system_callout / paragraph。
 */
export function parseDisplayBlocks(
  prose: string,
  rules: TextTransformRule[] = DEFAULT_GLOBAL_TEXT_RULES,
  explicitSkills: ExplicitSkillDef[] = [],
  isStreaming = false,
  uiExtensions: WorldPackUiExtension[] = [],
): DisplayBlock[] {
  if (!prose) return [];
  const rawNormalized = prose.replace(/\r\n/g, '\n');
  const normalized = isStreaming ? sanitizeStreamingProse(rawNormalized) : rawNormalized;
  if (!normalized) return [];
  const displayRules = rules.filter((r) => r.enabled && r.scope === 'for_display' && r.component);
  const inlineExtensions = (uiExtensions || []).filter(
    (ext) => ext && ext.enabled !== false && ext.slot === 'inline_widget' && sanitizeWidgetTagName(ext.matchTag),
  );

  const spans: MatchedSpan[] = [];

  // 1. 优先扫描 WorldPack 声明的 inline_widget 沙盒微件标签
  for (const ext of inlineExtensions) {
    const tag = sanitizeWidgetTagName(ext.matchTag);
    if (!tag) continue;
    const re = buildInlineWidgetTagRegex(tag);
    let m: RegExpExecArray | null;
    while ((m = re.exec(normalized)) !== null) {
      if (m[0].length === 0) {
        re.lastIndex += 1;
        continue;
      }
      const start = m.index;
      const end = start + m[0].length;
      const overlaps = spans.some((s) => !(end <= s.start || start >= s.end));
      if (!overlaps) {
        spans.push({
          start,
          end,
          block: {
            type: 'inline_widget',
            extensionId: ext.id,
            title: ext.title,
            tag,
            attributes: parseXmlAttributes(m[1] || ''),
            innerText: (m[2] || '').trim(),
            rawText: m[0],
          },
        });
      }
    }
  }

  // 2. 扫描声明式 for_display 语义组件与无脚本 sandbox_html 规则
  for (const rule of displayRules) {
    const re = compileRegexSafe(rule.pattern, rule.flags || 'gi');
    if (!re || !rule.component) continue;
    let m: RegExpExecArray | null;
    while ((m = re.exec(normalized)) !== null) {
      if (m[0].length === 0) {
        re.lastIndex += 1;
        continue;
      }
      const start = m.index;
      const end = start + m[0].length;
      const overlaps = spans.some((s) => !(end <= s.start || start >= s.end));
      if (!overlaps) {
        spans.push({
          start,
          end,
          block: buildDisplayBlockFromMatch(rule.component, rule, m),
        });
      }
    }
  }

  spans.sort((a, b) => a.start - b.start);

  const blocks: DisplayBlock[] = [];
  let cursor = 0;
  for (const span of spans) {
    if (span.start > cursor) {
      blocks.push(...parsePlainLinesToBlocks(normalized.slice(cursor, span.start), explicitSkills));
    }
    blocks.push(span.block);
    cursor = span.end;
  }

  if (cursor < normalized.length) {
    let tail = normalized.slice(cursor);
    // 流式阶段：若尾部出现尚未闭合的自定义语义标签或微件标签，剥除残缺起始尖括号避免丑陋闪烁
    if (isStreaming) {
      const extraTags = inlineExtensions
        .map((e) => sanitizeWidgetTagName(e.matchTag))
        .filter(Boolean);
      const tagUnion = ['letter', 'chat', 'info_card', 'collapsible', 'sandbox_html', 'df-ornament', ...extraTags].join(
        '|',
      );
      tail = tail.replace(new RegExp(`<(?:${tagUnion})(?:\\s[^>]*)?$`, 'i'), '');
    }
    blocks.push(...parsePlainLinesToBlocks(tail, explicitSkills));
  }

  return blocks;
}

/**
 * 导出 Markdown 自动优雅降级：将全部 `for_display` 自定义标签、沙盒 HTML 与 `inline_widget` 转为干净易读的纯 Markdown 排版
 */
export function degradeProseToMarkdown(
  prose: string,
  rules: TextTransformRule[] = DEFAULT_GLOBAL_TEXT_RULES,
  uiExtensions: WorldPackUiExtension[] = [],
): string {
  if (!prose) return '';
  // 先执行 on_store 净化，防旧档残留脏标签
  let out = applyTextRules(prose, rules, 'on_store');

  // 优雅降级 WorldPack inline_widget 标签为整洁 Markdown 引用块
  for (const ext of uiExtensions || []) {
    if (!ext || ext.enabled === false || ext.slot !== 'inline_widget') continue;
    const tag = sanitizeWidgetTagName(ext.matchTag);
    if (!tag) continue;
    const re = buildInlineWidgetTagRegex(tag);
    out = out.replace(re, (_full, attrRaw: string, inner: string) => {
      const attrs = parseXmlAttributes(attrRaw || '');
      const metaLabel = [attrs.title, attrs.sender, attrs.channel, attrs.status]
        .filter(Boolean)
        .join(' · ');
      const header = metaLabel ? `【${ext.title} · ${metaLabel}】` : `【${ext.title}】`;
      const body = String(inner || '').trim();
      if (!body) return `> **${header}**`;
      const quotedBody = body
        .split('\n')
        .map((line) => `> ${line}`)
        .join('\n');
      return `> **${header}**\n${quotedBody}`;
    });
  }

  const displayRules = rules.filter((r) => r.enabled && r.scope === 'for_display');

  for (const rule of displayRules) {
    const re = compileRegexSafe(rule.pattern, rule.flags || 'gi');
    if (!re) continue;
    out = out.replace(re, (...args) => {
      const hasGroupsObj =
        typeof args[args.length - 1] === 'object' && args[args.length - 1] !== null;
      const matchArr = args.slice(0, hasGroupsObj ? -3 : -2) as unknown as RegExpMatchArray;
      const cfg = rule.componentConfig || {};
      if (cfg.markdownFallback !== undefined) {
        const rendered = interpolateGroups(cfg.markdownFallback, matchArr);
        // 清理空括号与多余空白，确保多行引用块格式工整
        return rendered
          .replace(/（）|\(\)/g, '')
          .split('\n')
          .map((line, i) => (i > 0 && rendered.startsWith('>') && !line.startsWith('>') ? `> ${line}` : line))
          .join('\n')
          .trim();
      }
      if (rule.component === 'sandbox_html') {
        const plain = String(matchArr[0] || '')
          .replace(/<style[\s\S]*?<\/style>/gi, '')
          .replace(/<script[\s\S]*?<\/script>/gi, '')
          .replace(/<[^>]+>/g, ' ')
          .replace(/\s+/g, ' ')
          .trim();
        return plain ? `> ${plain}` : '';
      }
      const body = String(matchArr[2] ?? matchArr[1] ?? matchArr[0] ?? '').trim();
      return body ? `> ${body.replace(/\n/g, '\n> ')}` : '';
    });
  }

  // 清除任何未被规则覆盖的纯装饰块
  out = out.replace(/<df-ornament(?:\s[^>]*)?>[\s\S]*?<\/df-ornament>/gi, '');
  return out.replace(/\n{3,}/g, '\n\n').trim();
}
