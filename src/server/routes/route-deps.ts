import type { Hono } from 'hono';
import type { z } from 'zod';
import type {
  EntityTriggers,
  LiveWorldState,
  SaveMeta,
  WorldPackEntity,
  WorldPackMeta,
  WorldPackOpening,
  WorldPackScenario,
} from '../../shared/types.js';
import type { CanonRagStore } from '../db/canon-rag.js';
import type { SaveStore } from '../db/save-store.js';
import type { WorldPackStore } from '../db/worldpack.js';
import type { SaveLifecycleService } from '../engine/save-lifecycle.js';
import type { SaveMutationCoordinator } from '../engine/orchestrator.js';
import type { AftermathQueueManager } from '../engine/aftermath-queue.js';
import type { EntityCanonicalizer, WorldEntityCanonicalizer } from '../engine/entity-canonicalizer.js';
import type { SaveLiveDiagnostics } from '../engine/context/live-diagnostics.js';
import type { PresetEngine } from '../preset/preset-engine.js';
import type { PersonaStore } from '../personas.js';
import type { ProjectedPluginState, TurnAttachmentRecord } from '../../shared/plugin-types.js';
import type { EngineEventBus } from '../plugins/event-bus.js';
import type { PluginManager } from '../plugins/plugin-manager.js';
import type { PluginRegistry } from '../plugins/plugin-registry.js';
import type { PluginTaskEpochManager } from '../plugins/task-epoch.js';

export type WorldPackEntityInput = Omit<
  Partial<WorldPackEntity>,
  'region' | 'triggers' | 'maxPhase' | 'physiologyAnchor' | 'scenarioIds'
> & {
  region?: string | null;
  triggers?: EntityTriggers | null;
  maxPhase?: number | string | null;
  physiologyAnchor?: string | null;
  scenarioIds?: string[] | null;
};

export interface LogRouteDeps {
  app: Hono;
}

export interface SystemRouteDeps {
  app: Hono;
  engineVersion: string;
  assetsDir: string;
  listAvailableWorldPackIds: () => string[];
  openOptionalReferenceCanon: (worldPackId: string) => CanonRagStore | null;
  sanitizeAssetScope: (raw: string) => string;
  resolveAssetPath: (scope: string, file: string) => string | null;
  assetExt: (file: string) => string;
  assetMime: (file: string) => string;
  formatZodIssues: (error: z.ZodError) => Array<{ path: string; message: string }>;
}

export interface PresetRouteDeps {
  app: Hono;
  presetEngine: PresetEngine;
  savesDir: string;
  openSave: (rawId: string) => SaveStore;
  openWorldPack: (rawId: string) => WorldPackStore;
  listAvailableWorldPackIds: () => string[];
  safeWorldPackKey: (id: string) => string;
  formatZodIssues: (error: z.ZodError) => Array<{ path: string; message: string }>;
}

export interface WorldPackLintRouteDeps {
  app: Hono;
  openWorldPack: (rawId: string) => WorldPackStore;
  mergeDraftWorldPackMeta: (curMeta: WorldPackMeta, patch?: Partial<WorldPackMeta>) => WorldPackMeta;
  normalizeWorldPackEntityInput: <T extends WorldPackEntityInput>(raw: T) => T;
  isPlainObject: (value: unknown) => value is Record<string, unknown>;
}

export interface WorldPackSimulateRouteDeps {
  app: Hono;
  openWorldPack: (rawId: string) => WorldPackStore;
  openSave: (rawId: string) => SaveStore;
  mergeDraftWorldPackMeta: (curMeta: WorldPackMeta, patch?: Partial<WorldPackMeta>) => WorldPackMeta;
  isPlainObject: (value: unknown) => value is Record<string, unknown>;
}

export interface WorldPackCrudRouteDeps {
  app: Hono;
  savesDir: string;
  worldPacksDir: string;
  assetsDir: string;
  tmpDir: string;
  openSave: (rawId: string) => SaveStore;
  openWorldPack: (rawId: string) => WorldPackStore;
  openOptionalReferenceCanon: (worldPackId: string) => CanonRagStore | null;
  closeWorldPackCaches: (worldPackId: string) => void;
  listAvailableWorldPackIds: () => string[];
  lifecycle: SaveLifecycleService;
  presetEngine: PresetEngine;
  safeWorldPackKey: (id: string) => string;
  makeLocalId: (prefix: string) => string;
  sanitizeAssetScope: (raw: string) => string;
  resolveAssetPath: (scope: string, file: string) => string | null;
  assetExt: (file: string) => string;
  vacuumInto: (sourceFile: string, targetFile: string) => void;
  unlinkWithRetry: (filePath: string) => Promise<void>;
  formatZodIssues: (error: z.ZodError) => Array<{ path: string; message: string }>;
}

export interface WorldPackEditorRouteDeps {
  app: Hono;
  openWorldPack: (rawId: string) => WorldPackStore;
  savesDir: string;
  openSave: (rawId: string) => SaveStore;
  presetEngine: PresetEngine;
  normalizeWorldPackEntityInput: <T extends WorldPackEntityInput>(raw: T) => T;
  formatZodIssues: (error: z.ZodError) => Array<{ path: string; message: string }>;
}

export interface SaveDetailResponse {
  meta: SaveMeta;
  resolvedPresetId: string | null;
  presetFallback?: {
    missingPresetId: string;
    resolvedPresetId: string;
    resolvedPresetName: string;
  };
  worldPackMeta: WorldPackMeta;
  worldPackOpenings: WorldPackOpening[];
  worldPackScenarios?: WorldPackScenario[];
  hasReferenceCanon: boolean;
  turns: ReturnType<SaveStore['getTurnsByIds']>;
  eventsByTurn: ReturnType<SaveStore['getTurnEventsBatch']>;
  totalTurns: number;
  hasMoreBefore: boolean;
  hasMoreAfter: boolean;
  oldestLoadedTurnIndex: number;
  newestLoadedTurnIndex: number;
  currentRegion: string;
  state: LiveWorldState;
  directiveEvaluations: SaveLiveDiagnostics['directiveEvaluations'];
  activeModuleIds: string[];
  staticEntityKeys: SaveLiveDiagnostics['staticEntityKeys'];
  uiState: ReturnType<SaveStore['getSaveUiState']>;
  tree?: ReturnType<SaveStore['getAllTurnsTree']>;
  l2Volumes: ReturnType<SaveStore['getLineageL2Volumes']>;
  recentFloorMemories: ReturnType<SaveStore['getLineageFloorMemories']>;
  aftermathStatus: ReturnType<SaveLifecycleService['getAftermathStatus']>;
  degradedMemoryTurnIds: string[];
  attachments: TurnAttachmentRecord[];
  pluginStates: ProjectedPluginState[];
}

export interface AppendAutoResolvedDirectivesParams {
  store: SaveStore;
  wp: WorldPackStore;
  headTurnId: string;
  prevState?: LiveWorldState;
  state: LiveWorldState;
  wpMeta: WorldPackMeta;
  allEntities: WorldPackEntity[];
  charCanonicalizer: EntityCanonicalizer;
  worldEntityCanonicalizer: WorldEntityCanonicalizer;
  note: string;
}

export interface SaveStreamRouteDeps {
  app: Hono;
  lifecycle: SaveLifecycleService;
  presetEngine: PresetEngine;
  openWorldPack: (rawId: string) => WorldPackStore;
  pluginManager: PluginManager;
  taskEpoch: PluginTaskEpochManager;
  eventBus: EngineEventBus;
}

export interface SaveCoreRouteDeps {
  app: Hono;
  savesDir: string;
  worldPacksDir: string;
  tmpDir: string;
  saveStoreCache: Map<string, SaveStore>;
  openSave: (rawId: string) => SaveStore;
  openWorldPack: (rawId: string) => WorldPackStore;
  listAvailableWorldPackIds: () => string[];
  presetEngine: PresetEngine;
  lifecycle: SaveLifecycleService;
  projectCanonicalState: (store: SaveStore, wp: WorldPackStore, targetTurnId?: string) => LiveWorldState;
  buildSaveDetailResponse: (store: SaveStore, options?: { limit?: number; includeTree?: boolean }) => SaveDetailResponse;
  safeSaveKey: (id: string) => string;
  safeWorldPackKey: (id: string) => string;
  makeLocalId: (prefix: string) => string;
  personaStore: PersonaStore;
}

export interface SaveMemoryRouteDeps {
  app: Hono;
  openSave: (rawId: string) => SaveStore;
  openWorldPack: (rawId: string) => WorldPackStore;
  lifecycle: SaveLifecycleService;
  presetEngine: PresetEngine;
  projectCanonicalState: (store: SaveStore, wp: WorldPackStore, targetTurnId?: string) => LiveWorldState;
}

export interface SaveTurnRouteDeps {
  app: Hono;
  worldPacksDir: string;
  openSave: (rawId: string) => SaveStore;
  openWorldPack: (rawId: string) => WorldPackStore;
  lifecycle: SaveLifecycleService;
  presetEngine: PresetEngine;
  projectCanonicalState: (store: SaveStore, wp: WorldPackStore, targetTurnId?: string) => LiveWorldState;
  buildSaveDetailResponse: (store: SaveStore, options?: { limit?: number; includeTree?: boolean }) => SaveDetailResponse;
  appendAutoResolvedDirectivesAfterUserEdit: (params: AppendAutoResolvedDirectivesParams) => {
    extraEvents: ReturnType<SaveStore['appendDomainEvents']>;
    state: LiveWorldState;
  };
  safeWorldPackKey: (id: string) => string;
  eventBus: EngineEventBus;
  taskEpoch: PluginTaskEpochManager;
}

export interface PluginRouteDeps {
  app: Hono;
  pluginManager: PluginManager;
  pluginRegistry: PluginRegistry;
}

export interface SavePluginRouteDeps {
  app: Hono;
  savesDir: string;
  openSave: (rawId: string) => SaveStore;
  lifecycle: SaveLifecycleService;
  pluginManager: PluginManager;
  eventBus: EngineEventBus;
}

export interface SavePromoteRouteDeps {
  app: Hono;
  openWorldPack: (rawId: string) => WorldPackStore;
  lifecycle: SaveLifecycleService;
  projectCanonicalState: (store: SaveStore, wp: WorldPackStore, targetTurnId?: string) => LiveWorldState;
}

export interface CopilotRouteDeps {
  app: Hono;
  openSave: (rawId: string) => SaveStore;
  openWorldPack: (rawId: string) => WorldPackStore;
  presetEngine: PresetEngine;
  lifecycle: SaveLifecycleService;
  aftermathQueue: AftermathQueueManager;
  coordinator: SaveMutationCoordinator;
  copilotInFlight: Set<string>;
}
