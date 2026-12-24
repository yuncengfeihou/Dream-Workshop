import {
  computeMemoryPartition,
  filterL2VolumesBeforeWindow,
  findUnarchivedGapTurns,
  type MemoryPartitionResult,
} from '../../../shared/memory-partition.js';
import { mergeTextRules } from '../../../shared/text-rules.js';
import { hasVolatileCondition } from '../../../shared/world-capabilities.js';
import type {
  LiveWorldState,
  SavePersonaSnapshot,
  TextTransformRule,
  TurnRecord,
  WorldPackEntity,
  WorldPackMeta,
} from '../../../shared/types.js';
import { getEngineConfig, getGlobalTextRules } from '../../config.js';
import type { MemoryL2Volume, SaveStore } from '../../db/save-store.js';
import type { WorldPackStore } from '../../db/worldpack.js';
import type { GapBridgeTurnItem } from '../../llm/retrieval.js';
import { EntityCanonicalizer, WorldEntityCanonicalizer } from '../entity-canonicalizer.js';
import { evaluateEntityAccess, resolveStickyCurrentRegion } from './entity-gate.js';
import { projectSaveStateWithIdentity } from '../opening-state.js';
import { filterWorldPackForScenario } from '../../../shared/opening-state.js';

export interface SharedContextFrame {
  wpMeta: WorldPackMeta;
  allWpEntities: WorldPackEntity[];
  lineageTurns: TurnRecord[];
  state: LiveWorldState;
  canonicalizer: EntityCanonicalizer;
  worldEntityCanonicalizer: WorldEntityCanonicalizer;
  currentRegion: string;
  stickyRegionFallback: boolean;
  partition: MemoryPartitionResult;
  windowTurns: TurnRecord[];
  windowTurnIds: Set<string>;
  l2Volumes: MemoryL2Volume[];
  effectiveVolumes: MemoryL2Volume[];
  gapBridgeTurns: GapBridgeTurnItem[];
  /** 仅含无易变动态条件的 always 实体（稳吃 L0_cold 前缀缓存） */
  constantEntities: WorldPackEntity[];
  /** 挂载易变动态条件的 always 实体（运行时统一降落 L2 热区，Pass 2 与 Copilot 同源） */
  demotedAlwaysEntities: WorldPackEntity[];
  textRules: TextTransformRule[];
  /** 存档冻结身份快照（来自 save_meta.persona_json；Pass 1 / Pass 2 / Copilot L0 同源渲染） */
  protagonistPersona: SavePersonaSnapshot;
}

/**
 * DreamForge 同源上下文帧构建器（Pass 2 主笔与 Copilot 外置大脑共享唯一真源）：
 * - 统一投影当前血统状态（全量传递 meta + allEntities）并构造双归一化器；
 * - 统一计算 6→12 黄金分区、L2 互斥卷宗与切档桥接回合；
 * - 统一经 evaluateEntityAccess(..., purpose='constant') 过滤常驻底卡，并将含易变条件的 always 统一降落 L2 热区。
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
  const scenarioId = saveStore.getMeta().scenarioId;
  const scopedPack = filterWorldPackForScenario(
    { meta: worldPack.getMeta(), entities: worldPack.listEntities() },
    scenarioId,
  );
  const baseWpMeta = scopedPack.meta;
  const allWpEntities = scopedPack.entities;
  const protagonistPersona = saveStore.getPersonaSnapshot();

  const lineageTurns = saveStore.getLineageTurns(targetTurnId);
  const projected = projectSaveStateWithIdentity({
    saveStore,
    meta: baseWpMeta,
    allEntities: allWpEntities,
    targetTurnId,
  });
  const { state, wpMeta } = projected;
  const canonicalizer = new EntityCanonicalizer({
    entities: allWpEntities,
    state,
  });
  const worldEntityCanonicalizer = new WorldEntityCanonicalizer({
    entities: allWpEntities,
    state,
  });

  const locationHistory = targetTurnId ? saveStore.getLineageLocationHistory(targetTurnId) : [];
  let initialLocation = '';
  let initialRegion = '';
  try {
    const initSt = saveStore.getInitialState();
    initialLocation = initSt?.world?.location || '';
    initialRegion = initSt?.world?.region || '';
  } catch {
    initialLocation = '';
    initialRegion = '';
  }
  const regionResolved = resolveStickyCurrentRegion({
    currentLocation: state.world.location,
    currentWorldRegion: state.world.region,
    meta: wpMeta,
    allEntities: allWpEntities,
    worldEntities: state.worldEntities,
    locationHistory,
    initialLocation,
    initialRegion,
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
              gapTurns.map((t) => t.id),
              { includeDeleted: true },
            )
            .map((m) => [m.turnId, m]),
        )
      : new Map();
  const gapBridgeTurns: GapBridgeTurnItem[] = gapTurns.map((turn) => ({
    turn,
    memory: gapMemMap.get(turn.id),
  }));

  const permittedAlways = allWpEntities
    .filter((e) => e.activationPolicy === 'always')
    .filter(
      (e) =>
        evaluateEntityAccess(e, state, regionResolved.region, {
          purpose: 'constant',
          meta: wpMeta,
          allEntities: allWpEntities,
          unlockHiddenLore,
          charCanonicalizer: canonicalizer,
          worldEntityCanonicalizer,
        }).allowed,
    );

  const constantEntities: WorldPackEntity[] = [];
  const demotedAlwaysEntities: WorldPackEntity[] = [];
  for (const e of permittedAlways) {
    if (hasVolatileCondition(e.triggers)) {
      demotedAlwaysEntities.push(e);
    } else {
      constantEntities.push(e);
    }
  }

  constantEntities.sort((a, b) => b.priority - a.priority || a.id.localeCompare(b.id));

  const textRules = mergeTextRules(getGlobalTextRules(), presetTextRules, wpMeta.textRules);

  return {
    wpMeta,
    allWpEntities,
    lineageTurns,
    state,
    canonicalizer,
    worldEntityCanonicalizer,
    currentRegion: regionResolved.region,
    stickyRegionFallback: regionResolved.stickyFallback,
    partition,
    windowTurns,
    windowTurnIds,
    l2Volumes,
    effectiveVolumes,
    gapBridgeTurns,
    constantEntities,
    demotedAlwaysEntities,
    textRules,
    protagonistPersona,
  };
}
