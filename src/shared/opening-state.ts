import type { LiveWorldState, WorldPackEntity, WorldPackMeta, WorldPackOpening } from './types.js';
import { resolveCurrentRegion, resolveWorldCapabilities } from './world-capabilities.js';

export function alignInitialStateProtagonist(
  initialState: LiveWorldState,
  protagonistName: string,
  previousOwnerNames: string[] = [],
): LiveWorldState {
  const next = structuredClone(initialState);
  const ownerNames = new Set(previousOwnerNames.filter(Boolean));
  next.protagonist.name = protagonistName;
  for (const entity of Object.values(next.worldEntities || {})) {
    if (entity.owner && ownerNames.has(entity.owner)) entity.owner = protagonistName;
  }
  return next;
}

export function alignInitialStateWithMeta(
  initialState: LiveWorldState,
  meta: WorldPackMeta,
): LiveWorldState {
  const next = structuredClone(initialState);
  const previousProtagonist = next.protagonist.name;
  const nextProtagonist = meta.protagonistName?.trim();
  if (nextProtagonist && nextProtagonist !== previousProtagonist) {
    next.protagonist.name = nextProtagonist;
    for (const entity of Object.values(next.worldEntities || {})) {
      if (entity.owner === previousProtagonist) entity.owner = nextProtagonist;
    }
  }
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
  const next = structuredClone(params.initialState);
  const oldName = params.previousMeta.protagonistName?.trim();
  const newName = params.meta.protagonistName?.trim();
  if (
    oldName &&
    newName &&
    oldName !== newName &&
    params.previousInitialState.protagonist.name === oldName
  ) {
    if (next.protagonist.name === oldName) next.protagonist.name = newName;
    if (next.protagonist.name === newName) {
      for (const entity of Object.values(next.worldEntities || {})) {
        if (entity.owner === oldName) entity.owner = newName;
      }
    }
  }
  const nextPhaseName = params.meta.phaseNames?.[next.world.phase]?.trim();
  if (nextPhaseName) next.world.phaseName = nextPhaseName;
  return next;
}

export function resolveOpeningState(params: {
  initialState: LiveWorldState;
  meta: WorldPackMeta;
  opening: WorldPackOpening;
  allEntities?: WorldPackEntity[];
}): LiveWorldState {
  const next = alignInitialStateWithMeta(params.initialState, params.meta);
  const location = params.opening.initialLocation?.trim();
  const weather = params.opening.initialWeather?.trim();
  if (location) {
    next.world.location = location;
    if (resolveWorldCapabilities(params.meta).regions) {
      const region = resolveCurrentRegion(location, params.meta, params.allEntities, next.worldEntities);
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
  effectiveLocation: string;
  locationSource: 'override' | 'inherited';
  effectiveWeather: string;
  weatherSource: 'override' | 'inherited';
  regionsEnabled: boolean;
  resolvedRegion: string;
  regionMatched: boolean;
  initialCharacterNames: string[];
}

/**
 * 供前端开场白列表/抽屉实时预览与后端建档同源的开局有效状态解析器
 */
export function resolveEffectiveOpeningPreview(params: {
  meta: WorldPackMeta;
  initialState: LiveWorldState;
  opening: WorldPackOpening;
  allEntities?: WorldPackEntity[];
}): EffectiveOpeningPreview {
  const resolvedState = resolveOpeningState(params);
  const locationOverride = Boolean(params.opening.initialLocation?.trim());
  const weatherOverride = Boolean(params.opening.initialWeather?.trim());
  const regionsEnabled = resolveWorldCapabilities(params.meta).regions;
  const resolvedRegion = regionsEnabled
    ? resolveCurrentRegion(resolvedState.world.location, params.meta, params.allEntities, resolvedState.worldEntities) ||
      resolvedState.world.region?.trim() ||
      ''
    : '';
  return {
    resolvedState,
    protagonistName: resolvedState.protagonist.name,
    eraDate: resolvedState.world.eraDate,
    phaseName: resolvedState.world.phaseName,
    effectiveLocation: resolvedState.world.location,
    locationSource: locationOverride ? 'override' : 'inherited',
    effectiveWeather: resolvedState.world.weather,
    weatherSource: weatherOverride ? 'override' : 'inherited',
    regionsEnabled,
    resolvedRegion,
    regionMatched: !regionsEnabled || Boolean(resolvedRegion),
    initialCharacterNames: Object.keys(resolvedState.characters || {}),
  };
}
