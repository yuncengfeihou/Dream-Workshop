import type { CalendarConfig, LiveWorldState } from './types.js';

export interface AgeLineReport {
  elapsedYears: number;
  protagonistAge: number;
  protagonistAppearanceNote: string;
  benchmarksText: string;
  childAgeText: string;
  generationPrompt: string;
}

/**
 * 确定性通用历法与年龄标尺引擎（100% 声明式驱动，零具体作品硬编码，严禁 LLM 做算术）
 */
export function computeAgeReport(
  state: LiveWorldState,
  calendarConfig?: CalendarConfig,
): AgeLineReport {
  const elapsed = Math.max(
    0,
    Math.floor(state.world.elapsedYears || 0),
    Math.max(0, Math.floor((state.protagonist.age || state.protagonist.baseAge) - state.protagonist.baseAge)),
  );
  const protagonistAge = Math.max(state.protagonist.baseAge, state.protagonist.baseAge + elapsed);

  const appearanceCfg = calendarConfig?.protagonistAppearance;
  const protagonistAppearanceNote =
    appearanceCfg && protagonistAge >= appearanceCfg.minAge && appearanceCfg.note.trim()
      ? appearanceCfg.note.trim()
      : '';

  let childAgeText = '';
  const childCfg = calendarConfig?.childTracker;
  if (childCfg) {
    const parentChar = state.characters[childCfg.characterName];
    const childStr = String(parentChar?.children || '');
    const bornMatch = childStr.match(/生于第\s*(\d+)\s*年/);
    if (bornMatch) {
      const childAge = Math.max(0, elapsed - Number(bornMatch[1]));
      childAgeText = `、${childCfg.label}当前约 ${childAge} 岁`;
    }
  }

  const exactParts: string[] = [
    `${state.protagonist.name} ${protagonistAge} 岁${protagonistAppearanceNote}`,
  ];
  const rangeParts: string[] = [];

  for (const b of calendarConfig?.benchmarks || []) {
    const display = b.label || b.name;
    if (b.baseAgeHigh && b.baseAgeHigh > b.baseAge) {
      rangeParts.push(`${display}约 ${b.baseAge + elapsed}～${b.baseAgeHigh + elapsed} 岁`);
    } else {
      exactParts.push(`${display} ${b.baseAge + elapsed} 岁`);
    }
  }

  const sections: string[] = [`精确实龄：${exactParts.join('、')}${childAgeText}`];
  if (rangeParts.length > 0) {
    sections.push(`推算区间：${rangeParts.join('、')}`);
  }
  if (calendarConfig?.fallbackRuleText) {
    sections.push(calendarConfig.fallbackRuleText.replace(/\{elapsed\}/g, String(elapsed)));
  }

  const milestones = [...(calendarConfig?.generationMilestones || [])].sort(
    (a, b) => b.minElapsedYears - a.minElapsedYears,
  );
  const matchedMilestone = milestones.find((m) => elapsed >= m.minElapsedYears);
  const generationPrompt = matchedMilestone
    ? matchedMilestone.prompt.replace(/\{elapsed\}/g, String(elapsed))
    : '';

  return {
    elapsedYears: elapsed,
    protagonistAge,
    protagonistAppearanceNote,
    benchmarksText: `${sections.join('；')}。`,
    childAgeText,
    generationPrompt,
  };
}

/**
 * 扫描最近若干轮正文，自动找出过度重复的招牌动作与疲劳词，生成本轮动态黑名单
 */
export function detectOverusedMotifs(
  recentProseTexts: string[],
  watchList: string[] = [],
): string[] {
  const joined = recentProseTexts.slice(-4).join('\n');
  if (!joined || watchList.length === 0) return [];
  const hits: string[] = [];
  for (const phrase of watchList) {
    if (!phrase) continue;
    let count = 0;
    let idx = 0;
    while ((idx = joined.indexOf(phrase, idx)) !== -1) {
      count += 1;
      idx += phrase.length;
    }
    if (count >= 2) {
      hits.push(`${phrase}（近4轮已出现${count}次，本轮禁用）`);
    }
  }
  return hits;
}

/**
 * 将中文文本切分为 FTS5 友好的空格分隔 2-gram（Bigram），保证无需外置分词插件也能高速检索中文记忆
 */
export function toChineseBigrams(text: string): string {
  const cleaned = text.replace(/[^\u4e00-\u9fa5a-zA-Z0-9]+/g, ' ').trim();
  if (!cleaned) return '';
  const tokens: string[] = [];
  for (const part of cleaned.split(/\s+/)) {
    if (!part) continue;
    if (/^[a-zA-Z0-9]+$/.test(part)) {
      tokens.push(part.toLowerCase());
      continue;
    }
    if (part.length <= 2) {
      tokens.push(part);
      continue;
    }
    for (let i = 0; i < part.length - 1; i += 1) {
      tokens.push(part.slice(i, i + 2));
    }
  }
  return tokens.join(' ');
}

/**
 * 100% 跨题材中性的高频模板/叙事停用 2-gram，用于过滤 FTS5 检索噪音并防止有效关键词被挤出截断窗
 */
const NEUTRAL_FTS_STOP_BIGRAMS = new Set([
  '当前', '时空', '地点', '天气', '玩家', '本轮', '行动', '剧情', '最近', '近期',
  '关联', '人物', '别称', '线索', '相关', '未决', '以及', '同时', '一并', '顺便',
  '一个', '一下', '这个', '那个', '什么', '怎么', '如何', '是否', '可以', '已经',
  '就是', '还是', '但是', '如果', '因为', '所以', '自己', '我们', '你们', '他们',
  '她们', '现在', '此刻', '此时', '今日', '今天', '昨日', '昨天', '明日', '明天',
  '刚才', '先前', '之前', '之后', '时候', '地方', '事情', '东西', '问题', '没有',
  '不是', '不会', '不能', '不要', '起来', '出来', '进去', '回去', '过来', '过去',
  '知道', '觉得', '以为', '看到', '听到', '说道', '问道', '笑道', '点头', '摇头',
  '抬头', '低头', '目光', '脸色', '神色', '眼神', '声音', '语气', '心中', '心里',
  '眼里', '手里', '手中', '身上', '面前', '眼前', '旁边', '里面', '外面', '忽然',
  '微微', '轻轻', '缓缓', '片刻', '良久', '随即', '于是', '不过', '只是', '其实',
]);

/**
 * 优先级保序、去重、去停用词的 FTS5 Bigram 提取器：
 * 始终优先保留 `priorityText`（玩家本轮输入 + 改写子查询 + 焦点人名），再补充可选 `secondaryText`，
 * 彻底根治旧版 `slice(0, 32)` 把玩家输入挤在日期与近期剧情之后的严重漏召 Bug。
 */
export function extractFtsBigrams(
  priorityText: string,
  secondaryText = '',
  maxBigrams = 180,
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];

  const pushFrom = (raw: string, filterStops: boolean) => {
    if (!raw || out.length >= maxBigrams) return;
    const tokens = toChineseBigrams(raw).split(/\s+/);
    for (const tok of tokens) {
      if (tok.length < 2) continue;
      if (filterStops && NEUTRAL_FTS_STOP_BIGRAMS.has(tok)) continue;
      if (seen.has(tok)) continue;
      seen.add(tok);
      out.push(tok);
      if (out.length >= maxBigrams) break;
    }
  };

  pushFrom(priorityText, true);
  pushFrom(secondaryText, true);

  // 极短纯常用词输入兜底（避免过滤后为空）
  if (out.length === 0) {
    pushFrom(priorityText, false);
    pushFrom(secondaryText, false);
  }

  return out;
}

/**
 * 纯实词 2-gram 提取器（用于状态相关性匹配，不做停用词回灌兜底；纯停用词短句严格返回空数组）
 */
export function extractContentBigrams(text: string, maxBigrams = 160): string[] {
  if (!text) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  const tokens = toChineseBigrams(text).split(/\s+/);
  for (const tok of tokens) {
    if (tok.length < 2) continue;
    if (NEUTRAL_FTS_STOP_BIGRAMS.has(tok)) continue;
    if (seen.has(tok)) continue;
    seen.add(tok);
    out.push(tok);
    if (out.length >= maxBigrams) break;
  }
  return out;
}

/**
 * 统计正文质检指标（纯正文字数、台词中位数、去冒号率）
 */
export function analyzeProseMetrics(prose: string): {
  proseChars: number;
  dialogueCount: number;
  dialogueMedianChars: number;
  noColonRate: number;
} {
  const clean = prose.replace(/\s+/g, '');
  const proseChars = clean.length;
  const matches = [...prose.matchAll(/[“「]([^”」]{1,300})[”」]/g)];
  const lengths = matches.map((m) => m[1].trim().length).sort((a, b) => a - b);
  const dialogueCount = lengths.length;
  const dialogueMedianChars =
    dialogueCount === 0
      ? 0
      : dialogueCount % 2 === 1
        ? lengths[(dialogueCount - 1) / 2]
        : Math.round((lengths[dialogueCount / 2 - 1] + lengths[dialogueCount / 2]) / 2);

  let colonPreceded = 0;
  for (const m of matches) {
    const idx = m.index ?? 0;
    const before = prose.slice(Math.max(0, idx - 3), idx);
    if (/[：:]/.test(before)) colonPreceded += 1;
  }
  const noColonRate =
    dialogueCount === 0 ? 1 : Number(((dialogueCount - colonPreceded) / dialogueCount).toFixed(3));
  return { proseChars, dialogueCount, dialogueMedianChars, noColonRate };
}
