import type { TurnRecord } from './types.js';

export interface MemoryPartitionOptions {
  /** L1 高清窗下限（默认 4 轮 AI 正文，完整覆盖一场连续大戏） */
  minWindowTurns?: number;
  /** 每次向前推进并归档至 L2 的批大小（默认 4 轮，即 4→8 批处理滑窗；可配 6→12） */
  batchSize?: number;
}

export interface MemoryPartitionResult {
  minWindowTurns: number;
  batchSize: number;
  maxWindowTurns: number;
  /** 血统内已游玩回合数（不含 turnIndex=0 开场白） */
  playedTurnCount: number;
  /** 应当已完成 L2 归档的批次数 */
  batchesArchived: number;
  /** 应归入不可变 L2 卷宗的最大 turnIndex（-1 表示尚未达到首次归档阈值） */
  archiveUpToTurnIndex: number;
  /** 位于 L2 归档区间的全部回合（含 turnIndex=0 开场白，保证开场背景锚点不丢失） */
  archivedTurns: TurnRecord[];
  /** 当前 L1 近期高清窗回合（严格与 archivedTurns 互斥无重叠，含每轮完整 userInput + AI 正文） */
  windowTurns: TurnRecord[];
  /** L1 滑窗内的 turnId 集合 */
  windowTurnIds: Set<string>;
  /** 可参与远期 FloorMemory 检索的 turnId 集合（严格排除 L1 滑窗与 turnIndex=0） */
  eligibleMemoryTurnIds: Set<string>;
  /** 给定当前已覆盖到的最大 L2 卷宗 toTurnIndex（无卷宗时传 -1），返回待新归档的连续回合切片 */
  getPendingArchiveSlice: (coveredUntilTurnIndex: number) => TurnRecord[];
}

/**
 * P1.2 单一真源分区纯函数（Single Source of Truth）：
 * 统一决定 L1 近期高清批处理滑窗 与 L2 不可变阶段卷宗的精确边界。
 *
 * 示例（默认 minWindowTurns=4, batchSize=4 → 4→8 滑窗）：
 * - 已玩 0..7 回：尚未触发归档，windowTurns = [0..played]，archivedTurns = []
 * - 已玩 8 回：batchesArchived=1, archiveUpToTurnIndex=4 → archived=[0..4]（含开场白），window=[5..8]（4 轮）
 * - 已玩 9..11 回：archiveUpToTurnIndex 保持 4，window 平滑追加至 [5..9]..[5..11]（连续 4 回命中前缀缓存）
 * - 已玩 12 回：batchesArchived=2, archiveUpToTurnIndex=8 → 新归档 [5..8]，window=[9..12]（4 轮）
 */
export function computeMemoryPartition(
  lineageTurns: TurnRecord[],
  options?: MemoryPartitionOptions,
): MemoryPartitionResult {
  const minWindowTurns = Math.max(2, Math.round(options?.minWindowTurns ?? 4));
  const batchSize = Math.max(2, Math.round(options?.batchSize ?? 4));
  const maxWindowTurns = minWindowTurns + batchSize;

  const sorted = [...lineageTurns].sort((a, b) => a.turnIndex - b.turnIndex);
  const nonRoot = sorted.filter((t) => t.turnIndex > 0);
  const playedTurnCount = nonRoot.length;

  const batchesArchived =
    playedTurnCount < maxWindowTurns
      ? 0
      : Math.floor((playedTurnCount - minWindowTurns) / batchSize);
  const archiveUpToTurnIndex = batchesArchived > 0 ? batchesArchived * batchSize : -1;

  const archivedTurns =
    archiveUpToTurnIndex >= 0
      ? sorted.filter((t) => t.turnIndex <= archiveUpToTurnIndex)
      : [];
  const windowTurns =
    archiveUpToTurnIndex >= 0
      ? sorted.filter((t) => t.turnIndex > archiveUpToTurnIndex)
      : sorted;

  const windowTurnIds = new Set(windowTurns.map((t) => t.id));
  const eligibleMemoryTurnIds = new Set(
    nonRoot.filter((t) => !windowTurnIds.has(t.id)).map((t) => t.id),
  );

  const getPendingArchiveSlice = (coveredUntilTurnIndex: number): TurnRecord[] => {
    if (archiveUpToTurnIndex < 0) return [];
    if (coveredUntilTurnIndex >= archiveUpToTurnIndex) return [];
    if (coveredUntilTurnIndex < 0) {
      // 首次归档纳入 turnIndex=0 开场白背景锚点
      return archivedTurns;
    }
    return archivedTurns.filter((t) => t.turnIndex > coveredUntilTurnIndex);
  };

  return {
    minWindowTurns,
    batchSize,
    maxWindowTurns,
    playedTurnCount,
    batchesArchived,
    archiveUpToTurnIndex,
    archivedTurns,
    windowTurns,
    windowTurnIds,
    eligibleMemoryTurnIds,
    getPendingArchiveSlice,
  };
}

/**
 * 过滤掉已被当前 L1 滑窗覆盖的旧 L2 卷宗，避免调大滑窗后同一批回合既作 L2 卷宗又作 L1 原稿重复注入。
 */
export function filterL2VolumesBeforeWindow<T extends { toTurnIndex: number }>(
  volumes: T[],
  windowTurns: Array<{ turnIndex: number }>,
): T[] {
  if (windowTurns.length === 0) return volumes;
  const windowStartTurnIndex = Math.min(...windowTurns.map((t) => t.turnIndex));
  return volumes.filter((v) => v.toTurnIndex < windowStartTurnIndex);
}

/**
 * 查找“当前有效 L2 卷宗”与“当前 L1 滑窗”之间的未归档过渡回合（常见于玩家中途调整滑窗档位后的 1–4 回合过渡期），
 * 供 Prompt 装配层在 L2 热区输出轻量桥接摘要，达成全切档方向 0 缺口且 0 击穿前缀缓存。
 */
export function findUnarchivedGapTurns<T extends { turnIndex: number }>(
  lineageTurns: T[],
  effectiveVolumes: Array<{ fromTurnIndex: number; toTurnIndex: number }>,
  windowTurns: Array<{ turnIndex: number }>,
): T[] {
  if (windowTurns.length === 0) return [];
  const windowStartTurnIndex = Math.min(...windowTurns.map((t) => t.turnIndex));
  const covered = new Set<number>();
  for (const v of effectiveVolumes) {
    for (let k = v.fromTurnIndex; k <= v.toTurnIndex; k += 1) {
      covered.add(k);
    }
  }
  return lineageTurns
    .filter((t) => t.turnIndex < windowStartTurnIndex && !covered.has(t.turnIndex))
    .sort((a, b) => a.turnIndex - b.turnIndex);
}

/**
 * 从卷宗摘要正文中提取可溯源回合锚点（`[第N回]` / `第N回` / `T{N}`），
 * 仅保留落在 `[fromTurnIndex, toTurnIndex]` 范围内的唯一回合号并升序返回。
 */
export function extractTurnAnchorsFromVolume(
  summaryText: string,
  fromTurnIndex: number,
  toTurnIndex: number,
): number[] {
  if (!summaryText || !Number.isFinite(fromTurnIndex) || !Number.isFinite(toTurnIndex)) return [];
  const lower = Math.ceil(Math.min(fromTurnIndex, toTurnIndex));
  const upper = Math.floor(Math.max(fromTurnIndex, toTurnIndex));
  const anchors = new Set<number>();
  const add = (raw: string): void => {
    const turnIndex = Number(raw);
    if (Number.isInteger(turnIndex) && turnIndex >= lower && turnIndex <= upper) {
      anchors.add(turnIndex);
    }
  };
  const turnRe = /第\s*(\d+)\s*回/g;
  let match: RegExpExecArray | null;
  while ((match = turnRe.exec(summaryText)) !== null) add(match[1]);
  const shortRe = /\bT(\d+)\b/g;
  while ((match = shortRe.exec(summaryText)) !== null) add(match[1]);
  return [...anchors].sort((a, b) => a - b);
}
