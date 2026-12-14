import type { LiveWorldState, WorldPackEntity, WorldPackMeta, WorldPackOpening } from '../../shared/types.js';
import { resolveWorldCapabilities } from '../../shared/world-capabilities.js';
import type { SaveStore } from '../db/save-store.js';
import { resolveCurrentRegion } from './context/entity-gate.js';

export function withProtagonistName(meta: WorldPackMeta, protagonistName: string): WorldPackMeta {
  return { ...meta, protagonistName };
}

export function resolveSaveProtagonistName(
  saveStore: Pick<SaveStore, 'getInitialState'>,
  fallback: string,
): string {
  return saveStore.getInitialState().protagonist.name.trim() || fallback;
}

export function projectSaveStateWithIdentity(params: {
  saveStore: Pick<SaveStore, 'getInitialState' | 'projectStateAt'>;
  meta: WorldPackMeta;
  allEntities: WorldPackEntity[];
  targetTurnId?: string;
}): { initialProtagonist: string; state: LiveWorldState; wpMeta: WorldPackMeta } {
  const initialProtagonist = resolveSaveProtagonistName(params.saveStore, params.meta.protagonistName);
  const projectionMeta = withProtagonistName(params.meta, initialProtagonist);
  const state = params.saveStore.projectStateAt(params.targetTurnId, {
    meta: projectionMeta,
    allEntities: params.allEntities,
  });
  const runtimeProtagonist = state.protagonist.name.trim() || initialProtagonist || params.meta.protagonistName;
  return {
    initialProtagonist,
    state,
    wpMeta: withProtagonistName(params.meta, runtimeProtagonist),
  };
}

export function getSaveRuntimeWorldPackMeta(
  saveStore: Pick<SaveStore, 'getInitialState' | 'projectStateAt'>,
  meta: WorldPackMeta,
  allEntities: WorldPackEntity[],
  targetTurnId?: string,
): WorldPackMeta {
  const initialProtagonist = resolveSaveProtagonistName(saveStore, meta.protagonistName);
  const state = saveStore.projectStateAt(targetTurnId, {
    meta: withProtagonistName(meta, initialProtagonist),
    allEntities,
  });
  return withProtagonistName(meta, state.protagonist.name.trim() || initialProtagonist || meta.protagonistName);
}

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
