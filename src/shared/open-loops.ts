import type { OpenLoopItem } from './types.js';

export const OPEN_LOOP_TENSION_LABELS: Record<NonNullable<OpenLoopItem['tensionStage']>, string> = {
  dormant: '潜伏',
  hinted: '留痕',
  cracking: '裂缝',
  imminent: '临界',
};

export interface ActiveOpenLoopsSelection {
  active: OpenLoopItem[];
  due: OpenLoopItem[];
  rescuedDueCount: number;
}

/**
 * 单一真源活跃 OpenLoops 选择器：
 * 1. 基于全量活跃（open / progressed）项计算所有到期倒计时（due），绝不在 .slice(-80) 截断后漏算远期伏笔；
 * 2. 超出 cap（默认 80）时优先保活全部 due 项，再以剩余额度保留最新非到期项，并严格维持原有时序。
 */
export function selectActiveOpenLoops(
  openLoops: OpenLoopItem[],
  currentElapsedDays = 0,
  cap = 80,
): ActiveOpenLoopsSelection {
  const allActive = openLoops.filter((l) => l.status === 'open' || l.status === 'progressed');
  const due = allActive.filter(
    (l) => l.triggerAfterDay !== undefined && currentElapsedDays >= l.triggerAfterDay,
  );
  if (cap <= 0) {
    return { active: [], due, rescuedDueCount: 0 };
  }
  if (allActive.length <= cap) {
    return { active: allActive, due, rescuedDueCount: 0 };
  }

  const keptDue = due.length > cap ? due.slice(-cap) : due;
  const dueIdSet = new Set(keptDue.map((l) => l.loopId));
  const remain = Math.max(0, cap - keptDue.length);
  const nonDue = allActive.filter((l) => !dueIdSet.has(l.loopId));
  const keptNonDue = remain > 0 ? nonDue.slice(-remain) : [];
  const keptIdSet = new Set([
    ...keptDue.map((l) => l.loopId),
    ...keptNonDue.map((l) => l.loopId),
  ]);
  const active = allActive.filter((l) => keptIdSet.has(l.loopId));
  const origTailIds = new Set(allActive.slice(-cap).map((l) => l.loopId));
  const rescuedDueCount = keptDue.filter((l) => !origTailIds.has(l.loopId)).length;

  return { active, due, rescuedDueCount };
}
