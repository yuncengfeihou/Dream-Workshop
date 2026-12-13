import type { LiveWorldState } from '../../../shared/types.js';
import type { TurnL1CatchupSnapshot, TurnL1CatchupSnapshots } from '../../db/save-store.js';

export function buildTimeLapseCatchupText(params: {
  state: LiveWorldState;
  initialWorld: Pick<LiveWorldState['world'], 'elapsedDays' | 'region'>;
  currentRegion?: string;
  currentTurnIndex: number;
  presentHints: string[];
  mentionedContextNames: string[];
  l1Snapshots: TurnL1CatchupSnapshots;
}): string {
  const { state, initialWorld, currentRegion, currentTurnIndex, presentHints, mentionedContextNames, l1Snapshots } = params;
  const latest = l1Snapshots.snapshots[l1Snapshots.snapshots.length - 1];
  const previousSnapshot = l1Snapshots.snapshots[l1Snapshots.snapshots.length - 2];
  const useInitialBaseline = !latest && currentTurnIndex <= 1;
  const previousDays = previousSnapshot?.elapsedDays ?? initialWorld.elapsedDays;
  const daysDelta = latest
    ? Math.max(0, latest.elapsedDays - previousDays)
    : useInitialBaseline ? Math.max(0, state.world.elapsedDays - previousDays) : 0;
  const previousRegion = previousSnapshot?.region || initialWorld.region || '';
  const latestRegion = latest?.region || (useInitialBaseline ? currentRegion || state.world.region || '' : '');
  const regionChanged = Boolean(previousRegion && latestRegion && previousRegion !== latestRegion);
  const reminders: string[] = [];
  if (daysDelta >= 5) reminders.push(`距上一份长期记忆已过 ${daysDelta} 日，只写必要过渡与生活惯性，不复述旧剧情。`);
  if (regionChanged) reminders.push(`场景已从「${previousRegion}」切换至「${latestRegion}」，先落地新环境再续旧悬事。`);

  const recentIds = new Set(l1Snapshots.recentWindow.map((item) => item.turnId));
  const freshWindow = Boolean(latest && latest.turnIndex >= currentTurnIndex - 2);
  if (freshWindow) {
    const candidates = Array.from(new Set([...presentHints, ...mentionedContextNames]))
      .filter((name) => name && name !== state.protagonist.name && state.characters[name]?.status === '活跃');
    const absent = candidates.flatMap((name) => {
      let lastSeen: TurnL1CatchupSnapshot | undefined;
      for (let i = l1Snapshots.snapshots.length - 1; i >= 0; i -= 1) {
        if (l1Snapshots.snapshots[i].presentEntities.includes(name)) {
          lastSeen = l1Snapshots.snapshots[i];
          break;
        }
      }
      if (!lastSeen || recentIds.has(lastSeen.turnId)) return [];
      const days = Math.max(0, state.world.elapsedDays - lastSeen.elapsedDays);
      const turns = Math.max(0, currentTurnIndex - lastSeen.turnIndex);
      return days >= 7 || turns >= 15 ? [{ name, days, turns }] : [];
    }).sort((a, b) => b.days - a.days || b.turns - a.turns).slice(0, 8);
    if (absent.length > 0) {
      reminders.push(`久未在场角色：${absent.map((item) => `${item.name}（${item.days}日/${item.turns}回）`).join('、')}。只表现合理生疏或惯性，不擅自补写其缺席经历。`);
    }
  }
  if (reminders.length === 0) return '';
  return `【惰性时间演化提醒】\n${reminders.join('\n')}`.slice(0, 600);
}
