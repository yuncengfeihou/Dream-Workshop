import type {
  CacheBreakCategory,
  CacheBreakPoint,
  CacheDiffLine,
  CacheSlotStatus,
  CacheZeroReadReason,
  TextLlmProtocol,
  TurnCacheDiffReport,
  TurnInspectPromptSegment,
  TurnInspectSnapshot,
} from './types.js';
import { estimateTokens } from './tokens.js';

/** L0_cold 中可独立定位的顶层 XML 子段 */
export interface ParsedXmlBlock {
  tag: string;
  content: string;
  raw: string;
}

/** `<story_volumes>` 内的单卷条目 */
export interface ParsedStoryVolumeEntry {
  index: number;
  turns: string;
  title: string;
  content: string;
  raw: string;
  fromTurnIndex: number;
  toTurnIndex: number;
}

const LCS_CELL_LIMIT = 250_000;
const COMPACT_LINE_MAX_CHARS = 240;
const CACHE_PREFIX_MIN_TOKENS = 1024;
const ANTHROPIC_ARCHIVE_NOTE =
  'Anthropic Messages 的显式 cache_control 位于 </story_volumes> 尾部，归档当轮卷宗块会整体重算缓存；旧的 L1 消息也随前缀变化而级联失效。';

function decodeXmlAttr(value: string): string {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function collectBacktickSkipRanges(text: string): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  let i = 0;
  while (i < text.length) {
    if (text[i] !== '`') {
      i += 1;
      continue;
    }
    let run = 0;
    while (text[i + run] === '`') run += 1;
    const start = i;
    if (run >= 3) {
      let j = i + run;
      let closeEnd = -1;
      while (j < text.length) {
        if (text[j] === '`') {
          let closeRun = 0;
          while (text[j + closeRun] === '`') closeRun += 1;
          if (closeRun >= run) {
            closeEnd = j + closeRun;
            break;
          }
          j += closeRun;
        } else {
          j += 1;
        }
      }
      if (closeEnd >= 0) {
        ranges.push([start, closeEnd]);
        i = closeEnd;
      } else {
        i += run;
      }
    } else {
      let j = i + run;
      let closeEnd = -1;
      while (j < text.length && text[j] !== '\n') {
        if (text[j] === '`') {
          let closeRun = 0;
          while (text[j + closeRun] === '`') closeRun += 1;
          if (closeRun === run) {
            closeEnd = j + closeRun;
            break;
          }
          j += closeRun;
        } else {
          j += 1;
        }
      }
      if (closeEnd >= 0) {
        ranges.push([start, closeEnd]);
        i = closeEnd;
      } else {
        i += run;
      }
    }
  }
  return ranges;
}

/**
 * 拆分顶层 XML 区块（只收集深度 0 的完整区块）。
 * 加固规则：
 * 1. 跳过围栏代码块与行内反引号跨度内的示例标签；
 * 2. 进入顶层块后仅追踪与根标签同名的嵌套，内部异名标签一律视为正文（防真实主笔规则里
 *    反引号外的 `thinking`、`<status>` 等单边示例标签卡死栈深）；
 * 3. 顶层自闭合标签保留支持。
 * 零 Node 依赖，前后端及测试通用。
 */
export function parseTopLevelXmlBlocks(text: string): ParsedXmlBlock[] {
  const blocks: ParsedXmlBlock[] = [];
  const skipRanges = collectBacktickSkipRanges(text);
  let skipIndex = 0;
  const isSkipped = (index: number): boolean => {
    while (skipIndex < skipRanges.length && skipRanges[skipIndex][1] <= index) skipIndex += 1;
    return skipIndex < skipRanges.length &&
      skipRanges[skipIndex][0] <= index && index < skipRanges[skipIndex][1];
  };
  const tagRe = /<(\/?)([A-Za-z_][\w:.-]*)(?:\s[^<>]*?)?(\/?)>/g;
  let active: { tag: string; start: number; contentStart: number; depth: number } | null = null;
  let match: RegExpExecArray | null;
  while ((match = tagRe.exec(text)) !== null) {
    if (isSkipped(match.index)) continue;
    const full = match[0];
    const closing = match[1] === '/';
    const tag = match[2];
    const selfClosing = match[3] === '/';
    if (!active) {
      if (closing) continue;
      if (selfClosing) {
        blocks.push({ tag, content: '', raw: full });
        continue;
      }
      active = {
        tag,
        start: match.index,
        contentStart: match.index + full.length,
        depth: 1,
      };
      continue;
    }
    if (tag !== active.tag) continue;
    if (closing) {
      active.depth -= 1;
      if (active.depth === 0) {
        blocks.push({
          tag: active.tag,
          content: text.slice(active.contentStart, match.index),
          raw: text.slice(active.start, match.index + full.length),
        });
        active = null;
      }
    } else if (!selfClosing) {
      active.depth += 1;
    }
  }
  return blocks;
}

/**
 * 拆分 `<story_volumes>` 中的逐卷条目。
 * 对缺省属性保持宽松解析，用于只读差异诊断而非数据真源。
 */
export function parseStoryVolumeEntries(text: string): ParsedStoryVolumeEntry[] {
  const entries: ParsedStoryVolumeEntry[] = [];
  const volumeRe = /<volume\b([^>]*)>([\s\S]*?)<\/volume>/g;
  let match: RegExpExecArray | null;
  let fallbackIndex = 0;
  while ((match = volumeRe.exec(text)) !== null) {
    fallbackIndex += 1;
    const attrs = match[1];
    const rawIndex = attrs.match(/\bindex\s*=\s*"([^"]*)"/i)?.[1];
    const rawTurns = attrs.match(/\bturns\s*=\s*"([^"]*)"/i)?.[1] || '';
    const rawTitle = attrs.match(/\btitle\s*=\s*"([^"]*)"/i)?.[1] || '';
    const parsedIndex = Number(rawIndex);
    const range = rawTurns.match(/(\d+)\s*-\s*(\d+)/);
    entries.push({
      index: Number.isFinite(parsedIndex) && parsedIndex > 0 ? parsedIndex : fallbackIndex,
      turns: rawTurns,
      title: decodeXmlAttr(rawTitle),
      content: match[2],
      raw: match[0],
      fromTurnIndex: range ? Number(range[1]) : 0,
      toTurnIndex: range ? Number(range[2]) : 0,
    });
  }
  return entries;
}

function splitLines(text: string): string[] {
  if (!text) return [];
  return text.replace(/\r\n/g, '\n').split('\n');
}

function clampLine(text: string, maxChars: number): string {
  if (maxChars <= 0) return '';
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars - 1)}…`;
}

function makeDiffLine(
  type: CacheDiffLine['type'],
  text: string,
  oldLine?: number,
  newLine?: number,
): CacheDiffLine {
  return {
    type,
    text: clampLine(text, COMPACT_LINE_MAX_CHARS),
    ...(oldLine !== undefined ? { oldLine } : {}),
    ...(newLine !== undefined ? { newLine } : {}),
  };
}

function capDiffLines(lines: CacheDiffLine[], maxLines: number): CacheDiffLine[] {
  if (lines.length <= maxLines) return lines;
  if (maxLines <= 0) return [];
  if (maxLines === 1) return [makeDiffLine('same', '…（其余差异行已省略）…')];
  const headCount = Math.ceil((maxLines - 1) / 2);
  const tailCount = Math.max(0, maxLines - 1 - headCount);
  const omitted = lines.length - headCount - tailCount;
  return [
    ...lines.slice(0, headCount),
    makeDiffLine('same', `…（中间 ${omitted} 行差异已省略）…`),
    ...lines.slice(lines.length - tailCount),
  ];
}

/**
 * 紧凑行级 diff：
 * - 先剥离公共前后缀，只对中间变化区域做有界 LCS；
 * - LCS 单元超过 250k 时回退为大改头尾预览；
 * - 单行封顶 240 字，整体受 maxLines 限制。
 */
export function computeCompactLineDiff(
  before: string,
  after: string,
  maxLines = 24,
): CacheDiffLine[] {
  const limit = Math.max(1, Math.floor(Number.isFinite(maxLines) ? maxLines : 24));
  const oldLines = splitLines(before);
  const newLines = splitLines(after);
  let prefix = 0;
  while (prefix < oldLines.length && prefix < newLines.length && oldLines[prefix] === newLines[prefix]) {
    prefix += 1;
  }
  let suffix = 0;
  while (
    suffix < oldLines.length - prefix &&
    suffix < newLines.length - prefix &&
    oldLines[oldLines.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]
  ) {
    suffix += 1;
  }
  const oldMid = oldLines.slice(prefix, oldLines.length - suffix);
  const newMid = newLines.slice(prefix, newLines.length - suffix);
  if (oldMid.length === 0 && newMid.length === 0) return [];

  const result: CacheDiffLine[] = [];
  if (oldMid.length === 0 || newMid.length === 0) {
    oldMid.forEach((line, index) =>
      result.push(makeDiffLine('remove', line, prefix + index + 1)),
    );
    newMid.forEach((line, index) =>
      result.push(makeDiffLine('add', line, undefined, prefix + index + 1)),
    );
    return capDiffLines(result, limit);
  }

  const cells = oldMid.length * newMid.length;
  if (cells > LCS_CELL_LIMIT) {
    // 大改回退：保留旧/新两侧头部与尾部预览，中间明确标注省略。
    const previewBudget = Math.max(2, limit - 2);
    const oldBudget = Math.max(1, Math.floor(previewBudget / 2));
    const newBudget = Math.max(1, previewBudget - oldBudget);
    const oldHeadCount = Math.max(1, Math.floor(oldBudget / 2));
    const oldTailCount = Math.max(0, oldBudget - oldHeadCount);
    const newHeadCount = Math.max(1, Math.floor(newBudget / 2));
    const newTailCount = Math.max(0, newBudget - newHeadCount);
    oldMid.slice(0, oldHeadCount).forEach((line, index) =>
      result.push(makeDiffLine('remove', line, prefix + index + 1)),
    );
    newMid.slice(0, newHeadCount).forEach((line, index) =>
      result.push(makeDiffLine('add', line, undefined, prefix + index + 1)),
    );
    const omitted = Math.max(0, oldMid.length + newMid.length - oldHeadCount - oldTailCount - newHeadCount - newTailCount);
    if (omitted > 0) {
      result.push(makeDiffLine('same', `…（中间 ${omitted} 行差异已省略）…`));
    }
    if (oldTailCount > 0) {
      oldMid.slice(oldMid.length - oldTailCount).forEach((line, index) =>
        result.push(makeDiffLine('remove', line, prefix + oldMid.length - oldTailCount + index + 1)),
      );
    }
    if (newTailCount > 0) {
      newMid.slice(newMid.length - newTailCount).forEach((line, index) =>
        result.push(makeDiffLine('add', line, undefined, prefix + newMid.length - newTailCount + index + 1)),
      );
    }
    return capDiffLines(result, limit);
  }

  const rows = oldMid.length;
  const cols = newMid.length;
  const stride = cols + 1;
  const table = new Int32Array((rows + 1) * stride);
  for (let i = rows - 1; i >= 0; i -= 1) {
    for (let j = cols - 1; j >= 0; j -= 1) {
      table[i * stride + j] = oldMid[i] === newMid[j]
        ? table[(i + 1) * stride + j + 1] + 1
        : Math.max(table[(i + 1) * stride + j], table[i * stride + j + 1]);
    }
  }

  let i = 0;
  let j = 0;
  while (i < rows && j < cols) {
    if (oldMid[i] === newMid[j]) {
      result.push(makeDiffLine('same', oldMid[i], prefix + i + 1, prefix + j + 1));
      i += 1;
      j += 1;
    } else if (table[(i + 1) * stride + j] >= table[i * stride + j + 1]) {
      result.push(makeDiffLine('remove', oldMid[i], prefix + i + 1));
      i += 1;
    } else {
      result.push(makeDiffLine('add', newMid[j], undefined, prefix + j + 1));
      j += 1;
    }
  }
  while (i < rows) {
    result.push(makeDiffLine('remove', oldMid[i], prefix + i + 1));
    i += 1;
  }
  while (j < cols) {
    result.push(makeDiffLine('add', newMid[j], undefined, prefix + j + 1));
    j += 1;
  }
  return capDiffLines(result, limit);
}

function segmentTokens(segment: TurnInspectPromptSegment | undefined): number {
  if (!segment) return 0;
  return Math.max(0, Number.isFinite(segment.estimatedTokens) ? segment.estimatedTokens : estimateTokens(segment.content));
}

function sumSegmentTokens(segments: TurnInspectPromptSegment[], indexes: Iterable<number>): number {
  let total = 0;
  for (const index of indexes) total += segmentTokens(segments[index]);
  return total;
}

function sameSegment(a: TurnInspectPromptSegment, b: TurnInspectPromptSegment): boolean {
  return (
    a.layer === b.layer &&
    a.role === b.role &&
    a.turnIndex === b.turnIndex &&
    a.content === b.content
  );
}

function prefixMatches(
  current: TurnInspectPromptSegment[],
  previous: TurnInspectPromptSegment[],
  length: number,
): boolean {
  if (length < 0 || length > current.length || length > previous.length) return false;
  for (let i = 0; i < length; i += 1) {
    if (!sameSegment(current[i], previous[i])) return false;
  }
  return true;
}

function segmentIndexByLayer(
  segments: TurnInspectPromptSegment[],
  layer: TurnInspectPromptSegment['layer'],
): number {
  return segments.findIndex((segment) => segment.layer === layer);
}

function firstDifferenceBlock(
  beforeBlocks: ParsedXmlBlock[],
  afterBlocks: ParsedXmlBlock[],
): { subSection?: string; before: string; after: string } | null {
  const max = Math.max(beforeBlocks.length, afterBlocks.length);
  for (let i = 0; i < max; i += 1) {
    const before = beforeBlocks[i];
    const after = afterBlocks[i];
    if (!before && after) return { subSection: `<${after.tag}>`, before: '', after: after.content };
    if (before && !after) return { subSection: `<${before.tag}>`, before: before.content, after: '' };
    if (before && after && (before.tag !== after.tag || before.content !== after.content)) {
      if (before.tag !== after.tag) {
        // 顶层块增删时数组下标会错位：先判断是旧块被移除还是新块被插入，避免跨标签正文互比
        if (beforeBlocks.slice(i + 1).some((block) => block.tag === after.tag)) {
          return {
            subSection: `<${before.tag}>`,
            before: before.content,
            after: '',
          };
        }
        if (afterBlocks.slice(i + 1).some((block) => block.tag === before.tag)) {
          return {
            subSection: `<${after.tag}>`,
            before: '',
            after: after.content,
          };
        }
      }
      return {
        subSection: `<${after.tag}>`,
        before: before.content,
        after: after.content,
      };
    }
  }
  return null;
}

function getReportedUsage(snapshot: TurnInspectSnapshot): {
  totalInput: number;
  cacheRead: number;
  allZero: boolean;
} {
  const usage = snapshot.tokenUsage;
  const cacheRead = Math.max(0, usage.writerCacheReadTokens || 0);
  const input = Math.max(0, usage.writerInputTokens || 0);
  const cacheCreate = Math.max(0, usage.writerCacheCreateTokens || 0);
  const output = Math.max(0, usage.writerOutputTokens || 0);
  const totalInput = input + cacheRead + cacheCreate;
  return { totalInput, cacheRead, allZero: totalInput <= 0 && output <= 0 };
}

function classifyZeroRead(params: {
  category: CacheBreakCategory;
  breakPoint: CacheBreakPoint | null;
  hitTokens: number;
  usage: ReturnType<typeof getReportedUsage>;
}): CacheZeroReadReason | null {
  const { category, breakPoint, hitTokens, usage } = params;
  if (category === 'first_turn') return 'first_turn';
  // 无断层且已实报命中时，零读归因未触发：按接口合同显式返回 null
  if (usage.cacheRead > 0) return null;
  if (category === 'model_or_protocol_change') return 'model_changed';
  if (usage.allZero) return 'provider_no_stats';
  // 预期归档滚动：未变且超过 1024 tok 的 L0_cold 前缀已提供独立缓存锚点，实报零读属于 TTL/供应商未复用
  if (category === 'normal_archive_roll' && hitTokens >= CACHE_PREFIX_MIN_TOKENS) {
    return 'ttl_or_provider';
  }
  if (breakPoint) return 'prefix_broken';
  if (hitTokens < CACHE_PREFIX_MIN_TOKENS) return 'prefix_too_short';
  return 'ttl_or_provider';
}

function baseReport(
  current: TurnInspectSnapshot,
  previous: TurnInspectSnapshot | null,
  partial: {
    category: CacheBreakCategory;
    hitTokens: number;
    breakTokens: number;
    cascadeTokens: number;
    appendedTokens: number;
    segmentStatuses: CacheSlotStatus[];
    breakPoint: CacheBreakPoint | null;
    diffLines: CacheDiffLine[];
    protocolCacheNote?: string;
  },
): TurnCacheDiffReport {
  const totalEstimatedTokens = current.promptSegments.reduce(
    (sum, segment) => sum + segmentTokens(segment),
    0,
  );
  const currentUsage = getReportedUsage(current);
  const previousUsage = previous ? getReportedUsage(previous) : null;
  const reportedHitRate = currentUsage.totalInput > 0
    ? currentUsage.cacheRead / currentUsage.totalInput
    : null;
  const previousReportedHitRate = previousUsage && previousUsage.totalInput > 0
    ? previousUsage.cacheRead / previousUsage.totalInput
    : null;
  const hitRateDeltaPct = reportedHitRate !== null && previousReportedHitRate !== null
    ? Math.round((reportedHitRate - previousReportedHitRate) * 1000) / 10
    : null;
  const zeroReadReason = classifyZeroRead({
    category: partial.category,
    breakPoint: partial.breakPoint,
    hitTokens: partial.hitTokens,
    usage: currentUsage,
  });
  return {
    compareStatus: previous ? 'ok' : 'no_previous',
    category: partial.category,
    ...(previous
      ? { previousTurnId: previous.turnId, previousTurnIndex: previous.turnIndex }
      : {}),
    hitTokens: Math.max(0, Math.round(partial.hitTokens)),
    breakTokens: Math.max(0, Math.round(partial.breakTokens)),
    cascadeTokens: Math.max(0, Math.round(partial.cascadeTokens)),
    appendedTokens: Math.max(0, Math.round(partial.appendedTokens)),
    totalEstimatedTokens,
    estimatedHitRate: totalEstimatedTokens > 0
      ? Math.max(0, Math.min(1, partial.hitTokens / totalEstimatedTokens))
      : 0,
    reportedHitRate,
    hitRateDeltaPct,
    zeroReadReason,
    breakPoint: partial.breakPoint,
    segmentStatuses: partial.segmentStatuses,
    diffLines: partial.diffLines,
    ...(partial.protocolCacheNote ? { protocolCacheNote: partial.protocolCacheNote } : {}),
  };
}

function makeBreakPoint(params: {
  segmentIndex: number;
  segment: TurnInspectPromptSegment;
  subSection?: string;
  reason: string;
  breakTokens: number;
  cascadeTokens: number;
}): CacheBreakPoint {
  return {
    segmentIndex: params.segmentIndex,
    layer: params.segment.layer,
    label: params.segment.label,
    ...(params.subSection ? { subSection: params.subSection } : {}),
    reason: params.reason,
    breakTokens: Math.max(0, Math.round(params.breakTokens)),
    cascadeTokens: Math.max(0, Math.round(params.cascadeTokens)),
  };
}

function statusArray(length: number, fill: CacheSlotStatus): CacheSlotStatus[] {
  return Array.from({ length }, () => fill);
}

/**
 * 回合级缓存前缀诊断（纯函数，绝不修改入参快照）。
 *
 * 分类优先级：首回/模型切换 > L0 冷区变动 > 卷宗变动/归档滚动 > L1 既有正文变动 >
 * 正常续写（旧尾 L2_hot 被新 L1 接替） > 仅热区变动。
 */
export function computeTurnCacheDiff(
  current: TurnInspectSnapshot,
  previous: TurnInspectSnapshot | null,
): TurnCacheDiffReport {
  const currentSegments = current.promptSegments;
  const currentTotal = currentSegments.length;
  if (!previous) {
    const statuses = statusArray(currentTotal, 'appended');
    return baseReport(current, null, {
      category: 'first_turn',
      hitTokens: 0,
      breakTokens: 0,
      cascadeTokens: 0,
      appendedTokens: currentSegments.reduce((sum, segment) => sum + segmentTokens(segment), 0),
      segmentStatuses: statuses,
      breakPoint: null,
      diffLines: [],
    });
  }

  const previousSegments = previous.promptSegments;
  const prevLength = previousSegments.length;
  const prevLast = previousSegments[prevLength - 1];
  const curLast = currentSegments[currentTotal - 1];

  // ① 模型 / 协议切换：整条前缀不可复用
  const modelChanged =
    (current.writerModel || '') !== (previous.writerModel || '') ||
    (current.writerProtocol || '') !== (previous.writerProtocol || '');
  if (modelChanged) {
    const statuses = statusArray(currentTotal, 'cascade');
    if (currentTotal > 0) statuses[0] = 'break';
    const breakTokens = currentTotal > 0 ? segmentTokens(currentSegments[0]) : 0;
    const cascadeTokens = sumSegmentTokens(currentSegments, rangeIndexes(currentTotal).slice(1));
    const breakPoint = currentTotal > 0
      ? makeBreakPoint({
          segmentIndex: 0,
          segment: currentSegments[0],
          reason: `模型或协议切换（${previous.writerModel || '未知'} → ${current.writerModel || '未知'}），缓存前缀不可复用`,
          breakTokens,
          cascadeTokens,
        })
      : null;
    return baseReport(current, previous, {
      category: 'model_or_protocol_change',
      hitTokens: 0,
      breakTokens,
      cascadeTokens,
      appendedTokens: 0,
      segmentStatuses: statuses,
      breakPoint,
      diffLines: [],
    });
  }

  // ② 正常续写：上一回末尾 L2_hot 被上一回沉淀进 L1 的新 user/assistant 段接替
  const normalAppend =
    prevLast?.layer === 'L2_hot' &&
    currentTotal > prevLength &&
    prefixMatches(currentSegments, previousSegments, prevLength - 1) &&
    currentSegments[prevLength - 1]?.layer === 'L1_window';
  if (normalAppend) {
    const statuses = statusArray(currentTotal, 'appended');
    for (let i = 0; i < prevLength - 1; i += 1) statuses[i] = 'hit';
    return baseReport(current, previous, {
      category: 'normal_append',
      hitTokens: sumSegmentTokens(currentSegments, rangeIndexes(prevLength - 1)),
      breakTokens: 0,
      cascadeTokens: 0,
      appendedTokens: sumSegmentTokens(currentSegments, rangeIndexes(currentTotal).slice(prevLength - 1)),
      segmentStatuses: statuses,
      breakPoint: null,
      diffLines: [],
    });
  }

  // ③ 同长度、仅尾部 L2_hot 变化（同位重生成）
  const l2HotOnly =
    prevLast?.layer === 'L2_hot' &&
    curLast?.layer === 'L2_hot' &&
    currentTotal === prevLength &&
    prefixMatches(currentSegments, previousSegments, currentTotal - 1);
  if (l2HotOnly) {
    const statuses = statusArray(currentTotal, 'hit');
    if (currentTotal > 0) statuses[currentTotal - 1] = 'appended';
    return baseReport(current, previous, {
      category: 'l2_hot_only',
      hitTokens: sumSegmentTokens(currentSegments, rangeIndexes(Math.max(0, currentTotal - 1))),
      breakTokens: 0,
      cascadeTokens: 0,
      appendedTokens: currentTotal > 0 ? segmentTokens(currentSegments[currentTotal - 1]) : 0,
      segmentStatuses: statuses,
      breakPoint: null,
      diffLines: [],
    });
  }

  const curColdIndex = segmentIndexByLayer(currentSegments, 'L0_cold');
  const prevColdIndex = segmentIndexByLayer(previousSegments, 'L0_cold');
  const curVolumesIndex = segmentIndexByLayer(currentSegments, 'L0_l2_volumes');
  const prevVolumesIndex = segmentIndexByLayer(previousSegments, 'L0_l2_volumes');
  const curCold = curColdIndex >= 0 ? currentSegments[curColdIndex] : undefined;
  const prevCold = prevColdIndex >= 0 ? previousSegments[prevColdIndex] : undefined;
  const curVolumes = curVolumesIndex >= 0 ? currentSegments[curVolumesIndex] : undefined;
  const prevVolumes = prevVolumesIndex >= 0 ? previousSegments[prevVolumesIndex] : undefined;

  // ④ L0 极冷前缀变动（跨 XML 子段逐块定位）
  if ((curCold?.content || '') !== (prevCold?.content || '')) {
    const curContent = curCold?.content || '';
    const prevContent = prevCold?.content || '';
    const beforeBlocks = parseTopLevelXmlBlocks(prevContent);
    const afterBlocks = parseTopLevelXmlBlocks(curContent);
    const changed = firstDifferenceBlock(beforeBlocks, afterBlocks);
    let prefixChars = 0;
    while (
      prefixChars < prevContent.length &&
      prefixChars < curContent.length &&
      prevContent[prefixChars] === curContent[prefixChars]
    ) {
      prefixChars += 1;
    }
    const hitTokens = estimateTokens(curContent.slice(0, prefixChars));
    const curColdTokens = segmentTokens(curCold);
    const breakTokens = Math.max(0, curColdTokens - hitTokens);
    const statuses = statusArray(currentTotal, 'appended');
    const beforeColdIndexes: number[] = [];
    const afterColdIndexes: number[] = [];
    for (let i = 0; i < currentTotal; i += 1) {
      const segment = currentSegments[i];
      if (segment.layer === 'L2_hot') {
        statuses[i] = 'appended';
        continue;
      }
      if (curColdIndex >= 0 && i < curColdIndex) {
        statuses[i] = sameSegment(segment, previousSegments[i]) ? 'hit' : 'cascade';
        beforeColdIndexes.push(i);
      } else if (i === curColdIndex) {
        statuses[i] = 'break';
      } else {
        statuses[i] = 'cascade';
        afterColdIndexes.push(i);
      }
    }
    const cascadeTokens = sumSegmentTokens(currentSegments, afterColdIndexes);
    const appendedTokens = sumSegmentTokens(currentSegments, currentSegments
      .map((segment, index) => (statuses[index] === 'appended' ? index : -1))
      .filter((index) => index >= 0));
    const preHit = sumSegmentTokens(currentSegments, beforeColdIndexes);
    const breakPoint = curCold
      ? makeBreakPoint({
          segmentIndex: Math.max(0, curColdIndex),
          segment: curCold,
          subSection: changed?.subSection,
          reason: changed
            ? `L0 极冷前缀子段 ${changed.subSection} 发生变更，后续内容级联失效`
            : 'L0 极冷前缀发生变更，后续内容级联失效',
          breakTokens,
          cascadeTokens,
        })
      : null;
    return baseReport(current, previous, {
      category: 'l0_cold_mutation',
      hitTokens: preHit + hitTokens,
      breakTokens,
      cascadeTokens,
      appendedTokens,
      segmentStatuses: statuses,
      breakPoint,
      diffLines: computeCompactLineDiff(
        changed ? changed.before : prevContent,
        changed ? changed.after : curContent,
        24,
      ),
    });
  }

  // ⑤ L0 卷宗变更：仅末尾追加新卷 = 预期归档滚动；旧卷修改/删除 = 异常断层
  const curVolContent = curVolumes?.content || '';
  const prevVolContent = prevVolumes?.content || '';
  const volumesChanged = curVolContent !== prevVolContent;
  if (volumesChanged) {
    const curEntries = parseStoryVolumeEntries(curVolContent);
    const prevEntries = parseStoryVolumeEntries(prevVolContent);
    let commonPrefixEntries = 0;
    while (
      commonPrefixEntries < curEntries.length &&
      commonPrefixEntries < prevEntries.length &&
      curEntries[commonPrefixEntries].raw === prevEntries[commonPrefixEntries].raw
    ) {
      commonPrefixEntries += 1;
    }
    const appendedOnly =
      commonPrefixEntries === prevEntries.length &&
      curEntries.length > prevEntries.length &&
      prevVolumesIndex <= curVolumesIndex;
    const coldHitTokens = prevColdIndex === 0 && curColdIndex === 0 && prevCold && curCold &&
      prevCold.content === curCold.content
      ? segmentTokens(curCold)
      : 0;
    if (appendedOnly) {
      const protocol: TextLlmProtocol = current.writerProtocol || 'anthropic_messages';
      const oldVolumeTokens = prevEntries.reduce((sum, entry) => sum + estimateTokens(entry.raw), 0);
      const curVolumeTokens = segmentTokens(curVolumes);
      const sharedHit = protocol === 'anthropic_messages' ? 0 : Math.min(oldVolumeTokens, curVolumeTokens);
      const volumeBreak = Math.max(0, curVolumeTokens - sharedHit);
      const statuses = statusArray(currentTotal, 'appended');
      const cascadeIndexes: number[] = [];
      const appendedIndexes: number[] = [];
      for (let i = 0; i < currentTotal; i += 1) {
        const segment = currentSegments[i];
        if (curColdIndex >= 0 && i <= curColdIndex) {
          statuses[i] = 'hit';
          continue;
        }
        if (i === curVolumesIndex) {
          statuses[i] = protocol === 'anthropic_messages' ? 'break' : 'appended';
          continue;
        }
        if (segment.layer === 'L2_hot') {
          statuses[i] = 'appended';
          appendedIndexes.push(i);
          continue;
        }
        if (i > curVolumesIndex) {
          const existsBefore = previousSegments.some((prevSegment) => sameSegment(segment, prevSegment));
          statuses[i] = existsBefore ? 'cascade' : 'appended';
          if (existsBefore) cascadeIndexes.push(i);
          else appendedIndexes.push(i);
        }
      }
      const cascadeTokens = sumSegmentTokens(currentSegments, cascadeIndexes);
      const appendedTokens = sumSegmentTokens(currentSegments, appendedIndexes);
      const breakPoint = curVolumes
        ? makeBreakPoint({
            segmentIndex: Math.max(0, curVolumesIndex),
            segment: curVolumes,
            subSection: `<volume index="${curEntries[prevEntries.length]?.index ?? curEntries.length}">`,
            reason: `预期归档滚动：新增 ${curEntries.length - prevEntries.length} 卷，旧卷宗前缀保持完整`,
            breakTokens: volumeBreak,
            cascadeTokens,
          })
        : null;
      return baseReport(current, previous, {
        category: 'normal_archive_roll',
        hitTokens: coldHitTokens + sharedHit,
        breakTokens: volumeBreak,
        cascadeTokens,
        appendedTokens,
        segmentStatuses: statuses,
        breakPoint,
        diffLines: computeCompactLineDiff(prevVolContent, curVolContent, 24),
        ...(protocol === 'anthropic_messages' ? { protocolCacheNote: ANTHROPIC_ARCHIVE_NOTE } : {}),
      });
    }

    const firstChangedIndex = commonPrefixEntries;
    const changedEntry = curEntries[firstChangedIndex];
    const oldEntry = prevEntries[firstChangedIndex];
    const oldVolumeTokensCommon = prevEntries
      .slice(0, commonPrefixEntries)
      .reduce((sum, entry) => sum + estimateTokens(entry.raw), 0);
    const curVolumeTokens = segmentTokens(curVolumes);

    // 当前回合整个卷宗块消失（例如调大滑窗使旧卷回到窗口）：L0_cold 仍命中，后续 L1 前缀级联前移
    if (curVolumesIndex < 0) {
      const statuses = statusArray(currentTotal, 'appended');
      const hitIndexes: number[] = [];
      const cascadeIndexes: number[] = [];
      const appendedIndexes: number[] = [];
      for (let i = 0; i < currentTotal; i += 1) {
        const segment = currentSegments[i];
        if (i <= curColdIndex) {
          statuses[i] = 'hit';
          hitIndexes.push(i);
        } else if (segment.layer === 'L2_hot') {
          statuses[i] = 'appended';
          appendedIndexes.push(i);
        } else {
          statuses[i] = 'cascade';
          cascadeIndexes.push(i);
        }
      }
      const cascadeTokens = sumSegmentTokens(currentSegments, cascadeIndexes);
      const removedSegmentIndex = Math.max(
        0,
        prevVolumesIndex >= 0 ? prevVolumesIndex : curColdIndex + 1,
      );
      const breakSegment =
        currentSegments[removedSegmentIndex] ?? prevVolumes ?? curCold ?? currentSegments[0];
      const breakPoint = breakSegment
        ? makeBreakPoint({
            segmentIndex: removedSegmentIndex,
            segment: breakSegment,
            subSection: prevEntries[0]
              ? `<volume index="${prevEntries[0].index}">`
              : '<story_volumes>',
            reason: '阶段卷宗块整块移除（如调大滑窗使旧卷回窗），后续 L1 前缀前移导致缓存级联失效',
            breakTokens: 0,
            cascadeTokens,
          })
        : null;
      return baseReport(current, previous, {
        category: 'l0_volume_mutation',
        hitTokens: sumSegmentTokens(currentSegments, hitIndexes),
        breakTokens: 0,
        cascadeTokens,
        appendedTokens: sumSegmentTokens(currentSegments, appendedIndexes),
        segmentStatuses: statuses,
        breakPoint,
        diffLines: computeCompactLineDiff(prevVolContent, curVolContent, 24),
      });
    }

    const volumeHit = Math.min(oldVolumeTokensCommon, curVolumeTokens);
    const volumeBreak = Math.max(0, curVolumeTokens - volumeHit);
    const statuses = statusArray(currentTotal, 'appended');
    for (let i = 0; i < currentTotal; i += 1) {
      const segment = currentSegments[i];
      if (i === curVolumesIndex) statuses[i] = 'break';
      else if (segment.layer === 'L2_hot') statuses[i] = 'appended';
      else if (i < Math.max(0, curVolumesIndex)) statuses[i] = 'hit';
      else statuses[i] = 'cascade';
    }
    const cascadeTokens = sumSegmentTokens(currentSegments, currentSegments
      .map((segment, index) => (
        index > curVolumesIndex && segment.layer !== 'L2_hot' && index !== curVolumesIndex ? index : -1
      ))
      .filter((index) => index >= 0));
    const breakPoint = curVolumes
      ? makeBreakPoint({
          segmentIndex: Math.max(0, curVolumesIndex),
          segment: curVolumes,
          subSection: changedEntry
            ? `<volume index="${changedEntry.index}">`
            : oldEntry
              ? `<volume index="${oldEntry.index}">`
              : undefined,
          reason: changedEntry
            ? `旧卷宗 ${changedEntry.index} 被修改或删除，卷宗块缓存失效`
            : '旧卷宗被修改或删除，卷宗块缓存失效',
          breakTokens: volumeBreak,
          cascadeTokens,
        })
      : null;
    return baseReport(current, previous, {
      category: 'l0_volume_mutation',
      hitTokens: coldHitTokens + volumeHit,
      breakTokens: volumeBreak,
      cascadeTokens,
      appendedTokens: sumSegmentTokens(currentSegments, currentSegments
        .map((segment, index) => (statuses[index] === 'appended' ? index : -1))
        .filter((index) => index >= 0)),
      segmentStatuses: statuses,
      breakPoint,
      diffLines: computeCompactLineDiff(
        oldEntry?.raw || prevVolContent,
        changedEntry?.raw || curVolContent,
        24,
      ),
    });
  }

  // ⑥ L0 一致时比较 L1 既有窗口正文
  const curL1Indexes = currentSegments
    .map((segment, index) => (segment.layer === 'L1_window' ? index : -1))
    .filter((index) => index >= 0);
  const prevL1 = previousSegments.filter((segment) => segment.layer === 'L1_window');
  const curL1 = curL1Indexes.map((index) => currentSegments[index]);
  let l1Common = 0;
  while (l1Common < curL1.length && l1Common < prevL1.length && sameSegment(curL1[l1Common], prevL1[l1Common])) {
    l1Common += 1;
  }
  const l1Changed = l1Common < curL1.length || l1Common < prevL1.length;
  if (l1Changed) {
    const statuses = statusArray(currentTotal, 'appended');
    const hitIndexes: number[] = [];
    const cascadeIndexes: number[] = [];
    const appendedIndexes: number[] = [];
    for (let i = 0; i < currentTotal; i += 1) {
      const segment = currentSegments[i];
      if (i === curVolumesIndex || i === curColdIndex) {
        statuses[i] = 'hit';
        hitIndexes.push(i);
        continue;
      }
      if (segment.layer !== 'L1_window') {
        statuses[i] = 'appended';
        appendedIndexes.push(i);
        continue;
      }
      const l1Position = curL1Indexes.indexOf(i);
      if (l1Position < l1Common) {
        statuses[i] = 'hit';
        hitIndexes.push(i);
      } else if (l1Position === l1Common) {
        statuses[i] = 'break';
      } else {
        statuses[i] = 'cascade';
        cascadeIndexes.push(i);
      }
    }
    // 卷宗与冷区（若存在）始终是前缀命中
    for (let i = 0; i < currentTotal; i += 1) {
      if (i < (curL1Indexes[0] ?? currentTotal) && statuses[i] === 'appended') {
        statuses[i] = 'hit';
        hitIndexes.push(i);
      }
    }
    const breakTokens = curL1Indexes.length > l1Common ? segmentTokens(currentSegments[curL1Indexes[l1Common]]) : 0;
    const cascadeTokens = sumSegmentTokens(currentSegments, cascadeIndexes);
    const breakSegmentIndex = curL1Indexes[l1Common] ?? curL1Indexes[curL1Indexes.length - 1] ?? curColdIndex;
    const breakSegment = breakSegmentIndex !== undefined && breakSegmentIndex >= 0
      ? currentSegments[breakSegmentIndex]
      : prevL1[l1Common];
    const changedBefore = prevL1[l1Common]?.content || '';
    const changedAfter = curL1[l1Common]?.content || '';
    const breakPoint = breakSegment
      ? makeBreakPoint({
          segmentIndex: Math.max(0, breakSegmentIndex ?? 0),
          segment: breakSegment,
          reason: '既有 L1 滑窗正文被修改或顺序变化，窗口后段缓存级联失效',
          breakTokens,
          cascadeTokens,
        })
      : null;
    return baseReport(current, previous, {
      category: 'l1_window_mutation',
      hitTokens: sumSegmentTokens(currentSegments, hitIndexes),
      breakTokens,
      cascadeTokens,
      appendedTokens: sumSegmentTokens(currentSegments, appendedIndexes),
      segmentStatuses: statuses,
      breakPoint,
      diffLines: computeCompactLineDiff(changedBefore, changedAfter, 24),
    });
  }

  // ⑦ 兜底：仅尾部热区不同（含完全一致快照）
  const statuses = statusArray(currentTotal, 'hit');
  if (currentTotal > 0) statuses[currentTotal - 1] = 'appended';
  return baseReport(current, previous, {
    category: 'l2_hot_only',
    hitTokens: sumSegmentTokens(currentSegments, rangeIndexes(Math.max(0, currentTotal - 1))),
    breakTokens: 0,
    cascadeTokens: 0,
    appendedTokens: currentTotal > 0 ? segmentTokens(currentSegments[currentTotal - 1]) : 0,
    segmentStatuses: statuses,
    breakPoint: null,
    diffLines: [],
  });
}

function rangeIndexes(count: number): number[] {
  return Array.from({ length: Math.max(0, count) }, (_, index) => index);
}
