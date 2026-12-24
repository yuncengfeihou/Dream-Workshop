import type {
  DirectedStance,
  LiveWorldState,
  WorldPackEntity,
  WorldPackMeta,
  WorldPackOpening,
  WorldPackRelation,
  WorldPackScenario,
} from './types.js';
import { isProtagonistPlaceholder } from './protagonist-placeholders.js';
import { resolveCurrentRegion, resolveWorldCapabilities } from './world-capabilities.js';

function collectPreviousProtagonistNames(
  initialState: LiveWorldState,
  protagonistName: string,
  previousOwnerNames: readonly string[],
): Set<string> {
  const names = new Set<string>();
  for (const raw of previousOwnerNames) {
    const clean = typeof raw === 'string' ? raw.trim() : '';
    if (clean && clean !== protagonistName) names.add(clean);
  }
  const current = initialState.protagonist?.name?.trim();
  if (current && current !== protagonistName) names.add(current);
  return names;
}

function matchesProtagonistReference(raw: unknown, previousNames: Set<string>): boolean {
  if (typeof raw !== 'string' || !raw) return false;
  return isProtagonistPlaceholder(raw) || previousNames.has(raw);
}

/**
 * 初始状态主角全量对齐：除 protagonist.name 外，同步 worldEntities.owner、characters[*].directedStances
 * （键与 toward）、openLoops.{owner, counterparty}、epistemicFacts.{knownBy（去重）, misconceptions[*].holder}。
 * 匹配规则同时识别 `{{user}}` / `{{protagonist}}` 占位符与 previousOwnerNames（及入参原 protagonist.name）。
 */
export function alignInitialStateProtagonist(
  initialState: LiveWorldState,
  protagonistName: string,
  previousOwnerNames: string[] = [],
): LiveWorldState {
  const next = structuredClone(initialState);
  const targetName = typeof protagonistName === 'string' ? protagonistName.trim() : '';
  if (!targetName) return next;
  const previousNames = collectPreviousProtagonistNames(initialState, targetName, previousOwnerNames);
  next.protagonist.name = targetName;

  for (const entity of Object.values(next.worldEntities || {})) {
    if (matchesProtagonistReference(entity.owner, previousNames)) entity.owner = targetName;
  }

  for (const character of Object.values(next.characters || {})) {
    const stances = character.directedStances;
    if (stances && typeof stances === 'object') {
      const rebuilt: Record<string, DirectedStance> = {};
      for (const [rawKey, stance] of Object.entries(stances)) {
        const nextKey = matchesProtagonistReference(rawKey, previousNames) ? targetName : rawKey;
        const nextStance: DirectedStance = { ...stance };
        if (matchesProtagonistReference(stance.toward, previousNames)) nextStance.toward = targetName;
        rebuilt[nextKey] = nextStance;
      }
      character.directedStances = rebuilt;
    }
  }

  for (const loop of next.openLoops || []) {
    if (matchesProtagonistReference(loop.owner, previousNames)) loop.owner = targetName;
    if (matchesProtagonistReference(loop.counterparty, previousNames)) loop.counterparty = targetName;
  }

  for (const fact of next.epistemicFacts || []) {
    if (Array.isArray(fact.knownBy)) {
      const mapped = fact.knownBy.map((name) =>
        matchesProtagonistReference(name, previousNames) ? targetName : name,
      );
      fact.knownBy = [...new Set(mapped)];
    }
    for (const misconception of fact.misconceptions || []) {
      if (matchesProtagonistReference(misconception.holder, previousNames)) misconception.holder = targetName;
    }
  }

  return next;
}

export function alignInitialStateWithMeta(
  initialState: LiveWorldState,
  meta: WorldPackMeta,
): LiveWorldState {
  const previousProtagonist = initialState.protagonist.name?.trim();
  const nextProtagonist = meta.protagonistName?.trim();
  const targetName = nextProtagonist || previousProtagonist || '';
  const next = targetName
    ? alignInitialStateProtagonist(initialState, targetName, previousProtagonist ? [previousProtagonist] : [])
    : structuredClone(initialState);
  const nextPhaseName = meta.phaseNames?.[next.world.phase]?.trim();
  if (nextPhaseName) next.world.phaseName = nextPhaseName;
  return next;
}

export function alignInitialStateRename(params: {
  previousInitialState: LiveWorldState;
  previousMeta: WorldPackMeta;
  initialState: LiveWorldState;
  meta: WorldPackMeta;
}): LiveWorldState {
  const oldName = params.previousMeta.protagonistName?.trim();
  const newName = params.meta.protagonistName?.trim();
  const currentName = params.initialState.protagonist.name;
  let next: LiveWorldState;
  if (
    oldName &&
    newName &&
    oldName !== newName &&
    params.previousInitialState.protagonist.name === oldName &&
    (currentName === oldName || currentName === newName)
  ) {
    next = alignInitialStateProtagonist(params.initialState, newName, [oldName]);
  } else {
    next = structuredClone(params.initialState);
  }
  const nextPhaseName = params.meta.phaseNames?.[next.world.phase]?.trim();
  if (nextPhaseName) next.world.phaseName = nextPhaseName;
  return next;
}

/**
 * 场景可见性统一判定：
 * - scenarioIds 省略或为空数组 [] → 全场景永久共享（含未来新建场景）
 * - scenarioIds 非空 → 仅限显式列出的场景可见
 */
export function isVisibleInScenario(
  item: { scenarioIds?: string[] } | null | undefined,
  scenarioId: string,
): boolean {
  const ids = item?.scenarioIds;
  if (!ids || ids.length === 0) return true;
  const target = typeof scenarioId === 'string' ? scenarioId.trim() : '';
  if (!target) return false;
  return ids.some((id) => typeof id === 'string' && id.trim() === target);
}

export interface ScenarioFilterableWorldPack {
  meta: WorldPackMeta;
  entities: WorldPackEntity[];
  relations?: WorldPackRelation[];
}

/** 按场景裁剪世界包共享资产（实体、关系、剧情指令），返回新对象不修改入参 */
export function filterWorldPackForScenario<T extends ScenarioFilterableWorldPack>(
  pack: T,
  scenarioId: string,
): T {
  const id = typeof scenarioId === 'string' ? scenarioId.trim() : '';
  const meta: WorldPackMeta = {
    ...pack.meta,
    ...(pack.meta.storyDirectives
      ? { storyDirectives: pack.meta.storyDirectives.filter((d) => isVisibleInScenario(d, id)) }
      : {}),
  };
  return {
    ...pack,
    meta,
    entities: pack.entities.filter((e) => isVisibleInScenario(e, id)),
    ...(pack.relations !== undefined
      ? { relations: pack.relations.filter((r) => isVisibleInScenario(r, id)) }
      : {}),
  };
}

/**
 * 唯一开局解析入口：由选定 Scenario 的完整 initialState + Opening 局部落点/天气 + meta 对齐组装。
 * 所有建档、第 0 回切换、试演与前端预览均必须同源调用本函数。
 */
export function resolveScenarioOpeningState(params: {
  scenario: WorldPackScenario;
  opening: WorldPackOpening;
  meta: WorldPackMeta;
  allEntities?: WorldPackEntity[];
}): LiveWorldState {
  const next = alignInitialStateWithMeta(params.scenario.initialState, params.meta);
  const scopedEntities = params.allEntities?.filter((e) => isVisibleInScenario(e, params.scenario.id));
  const location = params.opening.initialLocation?.trim();
  const weather = params.opening.initialWeather?.trim();
  if (location) {
    next.world.location = location;
    if (resolveWorldCapabilities(params.meta).regions) {
      const region = resolveCurrentRegion(location, params.meta, scopedEntities, next.worldEntities);
      if (region) next.world.region = region;
    }
  }
  if (weather) next.world.weather = weather;
  return next;
}

export interface EffectiveOpeningPreview {
  resolvedState: LiveWorldState;
  protagonistName: string;
  eraDate: string;
  phaseName: string;
  effectivePhase: number;
  effectiveEraDate: string;
  effectiveLocation: string;
  locationSource: 'override' | 'inherited';
  effectiveWeather: string;
  weatherSource: 'override' | 'inherited';
  regionsEnabled: boolean;
  resolvedRegion: string;
  regionMatched: boolean;
  initialCharacterNames: string[];
  scenarioId: string;
  scenarioTitle: string;
}

/**
 * 供前端开场白列表/抽屉实时预览与后端建档同源的开局有效状态解析器
 */
export function resolveEffectiveOpeningPreview(params: {
  meta: WorldPackMeta;
  scenario: WorldPackScenario;
  opening: WorldPackOpening;
  allEntities?: WorldPackEntity[];
}): EffectiveOpeningPreview {
  const scopedEntities = params.allEntities?.filter((e) => isVisibleInScenario(e, params.scenario.id));
  const resolvedState = resolveScenarioOpeningState({ ...params, allEntities: scopedEntities });
  const locationOverride = Boolean(params.opening.initialLocation?.trim());
  const weatherOverride = Boolean(params.opening.initialWeather?.trim());
  const regionsEnabled = resolveWorldCapabilities(params.meta).regions;
  const resolvedRegion = regionsEnabled
    ? resolveCurrentRegion(resolvedState.world.location, params.meta, scopedEntities, resolvedState.worldEntities) ||
      resolvedState.world.region?.trim() ||
      ''
    : '';
  return {
    resolvedState,
    protagonistName: resolvedState.protagonist.name,
    eraDate: resolvedState.world.eraDate,
    phaseName: resolvedState.world.phaseName,
    effectivePhase: resolvedState.world.phase,
    effectiveEraDate: resolvedState.world.eraDate,
    effectiveLocation: resolvedState.world.location,
    locationSource: locationOverride ? 'override' : 'inherited',
    effectiveWeather: resolvedState.world.weather,
    weatherSource: weatherOverride ? 'override' : 'inherited',
    regionsEnabled,
    resolvedRegion,
    regionMatched: !regionsEnabled || Boolean(resolvedRegion),
    initialCharacterNames: Object.keys(resolvedState.characters || {}),
    scenarioId: params.scenario.id,
    scenarioTitle: params.scenario.title,
  };
}
