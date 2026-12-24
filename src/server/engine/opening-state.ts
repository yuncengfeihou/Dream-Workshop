import type { LiveWorldState, WorldPackEntity, WorldPackMeta } from '../../shared/types.js';
import {
  alignInitialStateProtagonist,
  alignInitialStateRename,
  alignInitialStateWithMeta,
  filterWorldPackForScenario,
  isVisibleInScenario,
  resolveEffectiveOpeningPreview,
  resolveScenarioOpeningState,
  type EffectiveOpeningPreview,
} from '../../shared/opening-state.js';
import type { SaveStore } from '../db/save-store.js';

export {
  alignInitialStateProtagonist,
  alignInitialStateRename,
  alignInitialStateWithMeta,
  filterWorldPackForScenario,
  isVisibleInScenario,
  resolveEffectiveOpeningPreview,
  resolveScenarioOpeningState,
  type EffectiveOpeningPreview,
};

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
