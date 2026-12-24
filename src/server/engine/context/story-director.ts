import { resolveTargetCharBounds } from '../../../shared/world-capabilities.js';
import type {
  ActionIntent,
  DirectorBeatSheet,
  DirectorPacket,
  DirectorPacingState,
  DirectorPendingCue,
  DomainEventPayload,
  LiveWorldState,
  PresetDocument,
  StoryArcCompass,
  StoredDomainEvent,
  TurnRecord,
  WorldPackMeta,
} from '../../../shared/types.js';
import type { CompiledTurnContext } from '../pass0-compiler.js';

export type { DirectorPacket } from '../../../shared/types.js';

const emptyPacing = (): DirectorPacingState => ({
  phase: 'idle',
  remainingTurns: 0,
  turnsSinceLastSpark: 0,
  recentHistory: [],
  recentFocusKeys: [],
});

export function resolveEffectiveNarrativeCadence(
  _meta: Pick<WorldPackMeta, 'narrativeGuidance'> | null | undefined,
  preset?: Pick<PresetDocument, 'spec'> | null,
): 'novel' | 'dialogue' {
  const explicit = preset?.spec?.narrativeCadence;
  if (explicit === 'dialogue') return 'dialogue';
  if (explicit === 'novel') return 'novel';
  const bounds = resolveTargetCharBounds({
    presetSpec: preset?.spec,
    writerPresetMinChars: preset?.spec?.targetMinChars ?? 1200,
    writerPresetMaxChars: preset?.spec?.targetMaxChars,
  });
  return (bounds.maxChars !== undefined && bounds.maxChars <= 600) || bounds.minChars < 500 ? 'dialogue' : 'novel';
}

function activateSpark(pacing: DirectorPacingState, spark: NonNullable<ActionIntent['manualSpark']>, turnIndex: number): void {
  pacing.phase = 'occupied';
  pacing.activeSpark = { ...structuredClone(spark), turnsLeft: Math.max(1, spark.occupyTurns), totalTurns: Math.max(1, spark.occupyTurns) };
  pacing.remainingTurns = pacing.activeSpark.turnsLeft;
  pacing.turnsSinceLastSpark = 0;
  pacing.recentHistory = [
    ...pacing.recentHistory.filter((item) => item.title !== spark.title),
    { title: spark.title, triggerSource: spark.triggerSource, turnIndex },
  ].slice(-15);
}

function deferPending(pending?: DirectorPendingCue): DirectorPendingCue | undefined {
  if (!pending) return undefined;
  const next = { ...pending, ageTurns: (pending.ageTurns ?? 0) + 1 };
  return next.ageTurns > 2 ? undefined : next;
}

const CLOSED_LOOP_STATUSES = new Set<string>(['resolved', 'broken', 'abandoned']);

function sanitizePendingCueForTurn(
  pending: DirectorPendingCue | undefined,
  stateBefore: LiveWorldState,
  parentTurnEvents: StoredDomainEvent[],
  parentTurnId: string,
): DirectorPendingCue | undefined {
  if (!pending) return undefined;
  if (pending.spotlightLoopIds?.length) {
    const closedLoopIds = new Set(
      stateBefore.openLoops.filter((loop) => CLOSED_LOOP_STATUSES.has(loop.status)).map((loop) => loop.loopId),
    );
    if (pending.spotlightLoopIds.some((id) => closedLoopIds.has(id))) {
      return undefined;
    }
  }
  if (pending.sourceTurnId !== parentTurnId) {
    const hasMajorJump = parentTurnEvents.some(
      (event) =>
        event.payload.type === 'CLOCK_ADVANCED' &&
        (event.payload.daysDelta >= 5 || event.payload.phase !== undefined),
    );
    if (hasMajorJump) return undefined;
    if (pending.spark) {
      const spark = pending.spark;
      const referencesDeadEntity = parentTurnEvents.some((event) => {
        if (event.payload.type !== 'ENTITY_DIED') return false;
        const name = event.payload.name;
        if (!name || name.length < 2) return false;
        return (
          spark.title.includes(name) ||
          spark.setup.includes(name) ||
          (Array.isArray(spark.reincorporates) && spark.reincorporates.some((item) => item.includes(name)))
        );
      });
      if (referencesDeadEntity) return undefined;
    }
  }
  if (pending.pace === 'breathe' && pending.spark) {
    delete pending.spark;
  }
  return pending;
}

export function buildStoryArcCompassText(arc?: StoryArcCompass): string {
  if (!arc) return '';
  const remaining = arc.milestones.filter((milestone) => !milestone.done);
  const lines = [`【篇章指南针】${arc.title}`];
  if (remaining.length === 1 && arc.costs.length > 0) lines.push(`【收束必兑现代价】${arc.costs.join('；')}`);
  lines.push(`目标：${arc.goal}`, `瓶颈：${arc.bottleneck}`);
  if (arc.milestones.length > 0) lines.push(`里程碑：${arc.milestones.map((milestone) => `[${milestone.done ? '√' : ' '}] ${milestone.text}`).join('｜')}`);
  if (arc.costs.length > 0 && remaining.length !== 1) lines.push(`因果代价：${arc.costs.join('；')}`);
  return lines.join('\n');
}

function pickFocus(state: LiveWorldState, compiled: CompiledTurnContext, pacing: DirectorPacingState): string | undefined {
  const presentSet = new Set(compiled.presentCharacterHints);
  const tensionRank = { imminent: 3, cracking: 2, hinted: 1, dormant: 0 } as const;
  const loops = Array.from(new Map([...compiled.dueOpenLoops, ...compiled.activeOpenLoops].map((loop) => [loop.loopId, loop])).values())
    .sort((a, b) => (tensionRank[b.tensionStage || 'dormant'] - tensionRank[a.tensionStage || 'dormant']))
    .slice(0, 4)
    .map((loop) => `${loop.loopId}:${loop.title}`);
  const stances = Object.entries(state.characters)
    .filter(([name, char]) => presentSet.has(name) && char.status !== '已故')
    .flatMap(([name, char]) => Object.entries(char.directedStances || {}).map(([toward, item]) => `${name}→${toward}：${item.stance}`));
  const misconceptions = state.epistemicFacts
    .flatMap((fact) => fact.misconceptions || [])
    .sort((a, b) => Number(presentSet.has(b.holder)) - Number(presentSet.has(a.holder)))
    .map((item) => `${item.holder}误判：${item.belief}`);
  const compass = state.director?.arcCompass;
  const nextMilestone = compass?.milestones.find((milestone) => !milestone.done);
  const candidates: string[] = [
    ...loops,
    ...stances,
    ...misconceptions,
    ...(compass && nextMilestone ? [`arc:${compass.arcId}:${nextMilestone.id}:${nextMilestone.text}`] : []),
    '轻视角推进：先回应玩家动作，再让环境或人物私心自然加压',
  ];
  const picked = candidates.find((item) => !pacing.recentFocusKeys.includes(item)) || candidates[0];
  if (picked) pacing.recentFocusKeys = [...pacing.recentFocusKeys, picked].slice(-3);
  return picked;
}

export function stepDirectorOnTurn(params: {
  stateBefore: LiveWorldState;
  parentTurnEvents: StoredDomainEvent[];
  actionIntent: ActionIntent;
  compiled: CompiledTurnContext;
  meta: WorldPackMeta;
  preset?: PresetDocument;
  recentTurns: TurnRecord[];
  parentTurnId: string;
}): { birthPacingEvent: DomainEventPayload; directorPacket: DirectorPacket } {
  const { stateBefore, parentTurnEvents, actionIntent, compiled, meta, preset, recentTurns } = params;
  const cadence = resolveEffectiveNarrativeCadence(meta, preset);
  const pacing = structuredClone(stateBefore.director?.pacing || emptyPacing());
  let pending = sanitizePendingCueForTurn(
    structuredClone(stateBefore.director?.pendingCue),
    stateBefore,
    parentTurnEvents,
    params.parentTurnId,
  );
  const turnIndex = (recentTurns[recentTurns.length - 1]?.turnIndex ?? 0) + 1;
  const intensity = actionIntent.directorIntensity ?? 'balanced';

  const manuallyReleased = Boolean(actionIntent.endActiveSpark && (pacing.phase === 'occupied' || pacing.phase === 'breathe'));
  if (manuallyReleased) {
    pacing.phase = 'idle';
    pacing.remainingTurns = 0;
    delete pacing.activeSpark;
  }
  let activatedThisTurn = false;
  if (actionIntent.manualSpark) {
    activateSpark(pacing, actionIntent.manualSpark, turnIndex);
    pending = undefined;
    activatedThisTurn = true;
  }

  if (!activatedThisTurn && pacing.phase === 'occupied' && pacing.activeSpark) {
    pacing.activeSpark.turnsLeft = Math.max(0, pacing.activeSpark.turnsLeft - 1);
    pacing.remainingTurns = pacing.activeSpark.turnsLeft;
    if (pacing.activeSpark.turnsLeft === 0) {
      if (pacing.activeSpark.severity === 'major') {
        pacing.phase = 'breathe';
        pacing.remainingTurns = 1;
      } else {
        pacing.phase = 'idle';
        pacing.remainingTurns = 0;
      }
      delete pacing.activeSpark;
    }
    pending = deferPending(pending);
  } else if (!activatedThisTurn && pacing.phase === 'breathe') {
    pacing.remainingTurns = Math.max(0, pacing.remainingTurns - 1);
    if (pacing.remainingTurns === 0) pacing.phase = 'idle';
    pending = deferPending(pending);
  } else if (!activatedThisTurn) {
    const strong = Boolean(
      actionIntent.directorNote?.trim() || actionIntent.explicitSkill || actionIntent.suppressSpark ||
      compiled.triggeredOnceDirectiveIds.length > 0 || actionIntent.directorMode === 'deep' ||
      actionIntent.text.trim().length >= 180 || /切景|揭秘|摊牌|摊开|开门见山|直入正题/.test(actionIntent.text),
    );
    const autoBreathe = !manuallyReleased && parentTurnEvents.some((event) => {
      const payload = event.payload;
      return payload.type === 'ENTITY_DIED' ||
        (payload.type === 'CLOCK_ADVANCED' && (payload.phase !== undefined || payload.daysDelta >= 5));
    });
    if (strong) {
      pending = deferPending(pending);
      pacing.turnsSinceLastSpark += 1;
    } else if (autoBreathe) {
      pacing.phase = 'breathe';
      pacing.remainingTurns = 1;
      pending = deferPending(pending);
    } else {
      const minGap = cadence === 'novel' ? (intensity === 'dramatic' ? 1 : 2) : (intensity === 'dramatic' ? 3 : 6);
      if (intensity !== 'off' && pending?.spark && (pending.ageTurns ?? 0) <= 2 && pacing.turnsSinceLastSpark >= minGap) {
        activateSpark(pacing, pending.spark, turnIndex);
        pending = undefined;
      } else {
        pacing.turnsSinceLastSpark += 1;
        pending = deferPending(pending);
      }
    }
  }

  let focusKey: string | undefined;
  let guidance = '承接玩家动作，保留信息差与人物自主边界，在关键抉择前交权。';
  if (pacing.phase === 'breathe') guidance = '留白消化上一轮后果，禁塞突发事件，只回应余波与人物余韵。';
  else if (pacing.activeSpark) {
    const total = pacing.activeSpark.totalTurns;
    const left = pacing.activeSpark.turnsLeft;
    guidance = total === 1 ? `单拍推进「${pacing.activeSpark.title}」：${pacing.activeSpark.setup}（落地起因与可观察异常，留下明确交权点）`
      : left === total ? `首拍悬置「${pacing.activeSpark.title}」，只落地起因与可观察异常。`
      : left === 1 ? `末拍收束「${pacing.activeSpark.title}」，兑现代价或留下明确交权点。`
      : `中段升级「${pacing.activeSpark.title}」，让旧选择产生新的阻力与信息。`;
    guidance += `\n核心局势：${pacing.activeSpark.setup}`;
  } else {
    focusKey = pickFocus(stateBefore, compiled, pacing);
    if (focusKey) guidance = `聚焦「${focusKey}」，从玩家当下行动自然切入，不机械复述旧剧情。`;
  }
  if (cadence === 'dialogue') {
    guidance = pacing.activeSpark
      ? `「${pacing.activeSpark.title}」${pacing.activeSpark.setup}`.slice(0, 80)
      : guidance.slice(0, 80);
  }
  const guardrails = pacing.activeSpark ? [
    '破壳取核允许换载体，但必须保留原 spark 的核心因果。',
    '禁无载体“突然/恰好”，每个转折都要有前置物件、话语或环境证据。',
    '多轮首轮悬置停笔交权，不一次写满整个事件。',
  ] : [];
  const packet: DirectorPacket = {
    cadence,
    pacing,
    pendingCue: pending,
    focusKey,
    guidance,
    guardrails,
    activatedSpark: Boolean(pacing.activeSpark),
  };
  return {
    birthPacingEvent: {
      type: 'DIRECTOR_PACING_STEPPED',
      pacing: structuredClone(pacing),
      pendingCue: pending ? structuredClone(pending) : null,
    },
    directorPacket: packet,
  };
}

export function renderDirectorBeatsSection(
  sheet: DirectorBeatSheet,
  packet?: DirectorPacket,
  mode: 'turbo' | 'deep' = 'turbo',
  skillInstructionLine?: string,
): string {
  const anti = sheet.antiComplianceNotes.join('；') || '';
  const lines = [`- 本轮总纲：${sheet.sceneSummary}`, `- 在场核心角色：${sheet.presentCharacters.join('、') || '按剧情自然衔接'}`];
  let guardrailsRendered = false;
  if (mode === 'deep' && sheet.beats.length > 0) {
    lines.push('- 递进小幕节拍：', ...sheet.beats.map((beat) => `  第${beat.act}幕：${beat.goal}\n    冲突/转折：${beat.tensionOrTwist}${beat.characterAgendas.length ? `\n    角色动机：${beat.characterAgendas.join('；')}` : ''}`));
    if (packet?.pacing.activeSpark || packet?.pacing.phase === 'breathe') {
      lines.push(`- 导演节奏约束：${packet.guidance}`);
      if (packet.guardrails.length) {
        lines.push(...packet.guardrails.map((line) => `- ${line}`));
        guardrailsRendered = true;
      }
    }
  } else if (packet) {
    if (packet.cadence === 'dialogue') lines.push(`- 微节拍：${packet.guidance.slice(0, 80)}`);
    else lines.push(`- 当下戏剧聚焦：${packet.focusKey || '玩家当下行动与人物私心'}`, `- 节拍推进：${packet.guidance}`);
  } else {
    lines.push('- 递进小幕节拍：', ...sheet.beats.map((beat) => `  第${beat.act}幕：${beat.goal}\n    冲突/转折：${beat.tensionOrTwist}${beat.characterAgendas.length ? `\n    角色动机：${beat.characterAgendas.join('；')}` : ''}`));
  }
  if (skillInstructionLine) lines.push(`- 显式技能与资源裁决：${skillInstructionLine}`);
  if (anti) lines.push(`- 反顺从独立意志提醒：${anti}`);
  lines.push(`- 必须严守的红线与禁词钉子：${Array.from(new Set(sheet.safetyNails)).join('；') || '严守世界公理与信息差隔离'}`);
  lines.push(`- 结尾收束交权点：${sheet.handoffHook}`);
  if (!guardrailsRendered && packet?.guardrails.length) lines.push(...packet.guardrails.map((line) => `- ${line}`));
  return lines.join('\n');
}
