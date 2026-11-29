import {
  computeMemoryPartition,
  filterL2VolumesBeforeWindow,
  findUnarchivedGapTurns,
  type MemoryPartitionResult,
} from '../../../shared/memory-partition.js';
import { mergeTextRules } from '../../../shared/text-rules.js';
import type {
  LiveWorldState,
  TextTransformRule,
  TurnRecord,
  WorldPackEntity,
  WorldPackMeta,
} from '../../../shared/types.js';
import { getEngineConfig, getGlobalTextRules } from '../../config.js';
import type { MemoryL2Volume, SaveStore } from '../../db/save-store.js';
import type { WorldPackStore } from '../../db/worldpack.js';
import type { GapBridgeTurnItem } from '../../llm/retrieval.js';
import { EntityCanonicalizer } from '../entity-canonicalizer.js';
import { evaluateEntityAccess, resolveStickyCurrentRegion } from './entity-gate.js';

export interface SharedContextFrame {
  wpMeta: WorldPackMeta;
  allWpEntities: WorldPackEntity[];
  lineageTurns: TurnRecord[];
  state: LiveWorldState;
  canonicalizer: EntityCanonicalizer;
  currentRegion: string;
  stickyRegionFallback: boolean;
  partition: MemoryPartitionResult;
  windowTurns: TurnRecord[];
  windowTurnIds: Set<string>;
  l2Volumes: MemoryL2Volume[];
  effectiveVolumes: MemoryL2Volume[];
  gapBridgeTurns: GapBridgeTurnItem[];
  constantEntities: WorldPackEntity[];
  textRules: TextTransformRule[];
}

/**
 * DreamForge v0.6 同源上下文帧构建器（Pass 2 主笔与 Copilot 外置大脑共享唯一真源）：
 * - 统一投影当前血统状态并构造运行时 EntityCanonicalizer；
 * - 统一计算 6→12 黄金分区、L2 互斥卷宗与切档桥接回合；
 * - 统一经 evaluateEntityAccess(..., purpose='constant') 双检 minPhase + maxPhase + triggers 过滤常驻底卡。
 */
export function buildSharedContextFrame(params: {
  saveStore: SaveStore;
  worldPack: WorldPackStore;
  targetTurnId: string;
  presetTextRules?: TextTransformRule[];
  unlockHiddenLore?: boolean;
}): SharedContextFrame {
  const { saveStore, worldPack, targetTurnId, presetTextRules, unlockHiddenLore = false } = params;
  const cfg = getEngineConfig();
  const wpMeta = worldPack.getMeta();
  const allWpEntities = worldPack.listEntities();

  const initCanonicalizer = new EntityCanonicalizer({
    entities: allWpEntities,
    state: saveStore.getInitialState(),
  });
  const lineageTurns = saveStore.getLineageTurns(targetTurnId);
  const state = saveStore.projectStateAt(targetTurnId, wpMeta, (n) =>
    initCanonicalizer.canonicalizeName(n),
  );
  const canonicalizer = new EntityCanonicalizer({
    entities: allWpEntities,
    state,
  });

  const locationHistory = targetTurnId ? saveStore.getLineageLocationHistory(targetTurnId) : [];
  let initialLocation = '';
  try {
    initialLocation = saveStore.getInitialState()?.world?.location || '';
  } catch {
    initialLocation = '';
  }
  const regionResolved = resolveStickyCurrentRegion({
    currentLocation: state.world.location,
    meta: wpMeta,
    allEntities: allWpEntities,
    locationHistory,
    initialLocation,
  });

  const partition = computeMemoryPartition(lineageTurns, {
    minWindowTurns: cfg.retrieval.windowMinTurns,
    batchSize: cfg.retrieval.windowBatchSize,
  });
  const { windowTurns, windowTurnIds } = partition;

  const l2Volumes = saveStore.getLineageL2Volumes(targetTurnId);
  const effectiveVolumes = filterL2VolumesBeforeWindow(l2Volumes, windowTurns);
  const gapTurns = findUnarchivedGapTurns(lineageTurns, effectiveVolumes, windowTurns);
  const gapMemMap =
    gapTurns.length > 0
      ? new Map(
          saveStore
            .getFloorMemoriesByTurnIds(
              gapTurns.filter((t) => t.turnIndex > 0).map((t) => t.id),
              { includeDeleted: true },
            )
            .map((m) => [m.turnId, m]),
        )
      : new Map();
  const gapBridgeTurns: GapBridgeTurnItem[] = gapTurns.map((turn) => ({
    turn,
    memory: gapMemMap.get(turn.id),
  }));

  const constantEntities = allWpEntities
    .filter((e) => e.constant || e.activationPolicy === 'always')
    .filter(
      (e) =>
        evaluateEntityAccess(e, state, regionResolved.region, {
          purpose: 'constant',
          meta: wpMeta,
          allEntities: allWpEntities,
          unlockHiddenLore,
        }).allowed,
    );

  const textRules = mergeTextRules(getGlobalTextRules(), presetTextRules, wpMeta.textRules);

  return {
    wpMeta,
    allWpEntities,
    lineageTurns,
    state,
    canonicalizer,
    currentRegion: regionResolved.region,
    stickyRegionFallback: regionResolved.stickyFallback,
    partition,
    windowTurns,
    windowTurnIds,
    l2Volumes,
    effectiveVolumes,
    gapBridgeTurns,
    constantEntities,
    textRules,
  };
}
