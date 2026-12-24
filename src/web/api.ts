import type {
  ActionIntent,
  ActivationPolicy,
  AftermathJobStatus,
  BookmarkListEntry,
  BookmarkRecord,
  CanonExcerpt,
  CreateSavePersonaInput,
  CopilotMessageRecord,
  CopilotTopicRecord,
  DirectiveEvaluationDetail,
  DirectoryVisibility,
  DirectorMode,
  DomainEventPayload,
  EntityTriggers,
  FloorMemoryRecord,
  LifeStatus,
  LiveWorldState,
  MemoryRerankMode,
  OpenLoopItem,
  PipelineNotice,
  PlayerPersona,
  PresetDocument,
  PresetModule,
  PresetSlot,
  ProseDrillMode,
  ProseSearchResult,
  QueryRewriteMode,
  ReasoningEffort,
  RouterProviderKind,
  SaveMeta,
  SaveTocEntry,
  StorySpark,
  StoredDomainEvent,
  TextLlmProtocol,
  TextTransformRule,
  TurnAftermathStatus,
  TurnCacheDiffReport,
  TurnInspectSnapshot,
  TurnRecord,
  TurnSSEEvent,
  WorldEntityKind,
  WorldEntityStatus,
  WorldPackEntity,
  WorldPackMeta,
  WorldPackOpening,
  WorldPackProtagonistMode,
  WorldPackRelation,
  WorldPackScenario,
  WorldPackSimulateRequest,
  WorldPackSimulateResponse,
  WorldPackUiConfig,
} from '../shared/types.js';
import type { InitialStatePatch } from '../shared/worldpack-initial-state.js';
import type {
  ActionPluginStateOpCore,
  EngineLifecycleEvent,
  PluginHostStatus,
  PluginSummary,
  ProjectedPluginState,
  TurnAttachmentRecord,
} from '../shared/plugin-types.js';
import type { WorldPackLintIssue, WorldPackLintReport } from '../shared/worldpack-linter.js';
import type { WorldPackTemplateId } from '../shared/worldpack-templates.js';
import type { SaveUiStateRecord, UiStateDocument, UiStatePatch } from '../shared/ui-state.js';

export interface WorldPackListItem {
  id: string;
  title: string;
  description?: string;
  author: string;
  tags: string[];
  tagsExplicit?: boolean;
  createdAt: number;
  workKind: 'adaptation' | 'original';
  protagonistName: string;
  protagonistMode: WorldPackProtagonistMode;
  defaultProtagonistProfile?: string;
  calendarAgingEnabled: boolean;
  exclusivePresetId?: string;
  entityCount: number;
  relationCount: number;
  scenarioCount: number;
  scenarios: Array<{
    id: string;
    title: string;
    description?: string;
    openings: Array<{ id: string; title: string; description: string }>;
  }>;
  hasReferenceCanon: boolean;
  uiConfig?: WorldPackUiConfig;
  openings: Array<{
    id: string;
    scenarioId: string;
    title: string;
    description: string;
    content: string;
    initialLocation?: string;
    initialWeather?: string;
  }>;
}

export interface WorldPackDetailPayload {
  meta: WorldPackMeta;
  scenarios: WorldPackScenario[];
  openings: WorldPackOpening[];
  entities: WorldPackEntity[];
  relations: WorldPackRelation[];
}

export interface SaveListItem extends SaveMeta {
  turnCount: number;
  eraDate: string;
  location: string;
  phaseName: string;
}

export interface SaveTreeNode {
  id: string;
  parentId: string | null;
  turnIndex: number;
  aftermathStatus: TurnAftermathStatus;
  userInputPreview: string;
  prosePreview: string;
  createdAt: number;
}

export interface SaveTurnsPagePayload {
  turns: TurnRecord[];
  eventsByTurn: Record<string, StoredDomainEvent[]>;
  totalTurns: number;
  hasMoreBefore: boolean;
  hasMoreAfter: boolean;
  oldestLoadedTurnIndex: number;
  newestLoadedTurnIndex: number;
  timelineRevision: number;
  contentRevision: number;
}

export interface SaveAuditEventItem {
  turnIndex: number;
  turnId: string;
  ev: StoredDomainEvent;
}

export interface SaveDetailPayload {
  meta: SaveMeta;
  resolvedPresetId?: string | null;
  presetFallback?: {
    missingPresetId: string;
    resolvedPresetId: string;
    resolvedPresetName: string;
  };
  worldPackMeta: WorldPackMeta;
  worldPackOpenings?: WorldPackOpening[];
  worldPackScenarios?: WorldPackScenario[];
  hasReferenceCanon: boolean;
  turns: TurnRecord[];
  eventsByTurn: Record<string, StoredDomainEvent[]>;
  totalTurns: number;
  hasMoreBefore: boolean;
  hasMoreAfter: boolean;
  oldestLoadedTurnIndex: number;
  newestLoadedTurnIndex: number;
  currentRegion: string;
  state: LiveWorldState;
  directiveEvaluations?: DirectiveEvaluationDetail[];
  activeModuleIds?: string[];
  staticEntityKeys?: {
    characters: string[];
    worldEntities: string[];
  };
  uiState: SaveUiStateRecord;
  tree?: SaveTreeNode[];
  l2Volumes: Array<{
    id: string;
    toTurnId: string;
    volumeIndex: number;
    fromTurnIndex: number;
    toTurnIndex: number;
    title: string;
    summaryText: string;
  }>;
  recentFloorMemories: FloorMemoryRecord[];
  aftermathStatus?: {
    busy: boolean;
    pendingTurnIds: string[];
    latest: AftermathJobStatus | null;
  };
  degradedMemoryTurnIds?: string[];
  attachments?: TurnAttachmentRecord[];
  pluginStates?: ProjectedPluginState[];
}

export interface CopilotChatOptions {
  persona: 'companion' | 'playful' | 'archivist';
  unlockHiddenLore: boolean;
  deepPass0: boolean;
  customPersonaPrompt?: string;
}

export type CopilotSSEEvent =
  | { event: 'user'; data: { message: CopilotMessageRecord } }
  | {
      event: 'status';
      data: { stage: 'waiting_aftermath' | 'building_context' | 'deep_probing' | 'thinking' | 'streaming' };
    }
  | { event: 'thinking_delta'; data: { text: string } }
  | { event: 'delta'; data: { text: string } }
  | {
      event: 'usage';
      data: {
        inputTokens: number;
        outputTokens: number;
        cacheReadTokens: number;
        cacheCreateTokens: number;
        phase: 'start' | 'final';
      };
    }
  | { event: 'done'; data: { message: CopilotMessageRecord; topic: CopilotTopicRecord } }
  | {
      event: 'error';
      data: {
        message: string;
        errorMessage?: CopilotMessageRecord | null;
        code?: string;
        currentRevision?: number;
      };
    };

export interface RetrievalSettingsState {
  routerProvider: RouterProviderKind;
  memoryRerankMode: MemoryRerankMode;
  queryRewriteMode: QueryRewriteMode;
  smallPoolDirectJevLimit: number;
  wideRerankPoolThreshold: number;
  wideRerankCandidates: number;
  wideRerankTopN: number;
  rerankDocMaxChars: number;
  jevCardMaxChars: number;
  fullProseTopK: number;
  proseDrillMode: ProseDrillMode;
  windowMinTurns: number;
  windowBatchSize: number;
  enableProseDrill: boolean;
  enableGraphPpr: boolean;
  enableAgenticEscapeHatch: boolean;
}

export interface MaskedModelInfo {
  role: string;
  model: string;
  baseUrl: string;
  configured: boolean;
  maskedKey: string;
  timeoutMs: number;
  effort?: ReasoningEffort;
  fastEffort?: ReasoningEffort;
  protocol?: TextLlmProtocol;
  disableThinking?: boolean;
  contextWindowTokens?: number;
}

export type ModelEndpointKey = 'writer' | 'logic' | 'fastRewrite' | 'jev' | 'embedding' | 'rerank';

export interface ModelEndpointPatchPayload {
  baseUrl?: string;
  apiKey?: string;
  model?: string;
  timeoutMs?: number;
  effort?: ReasoningEffort;
  fastEffort?: ReasoningEffort;
  protocol?: TextLlmProtocol;
  disableThinking?: boolean;
  reuseSiliconFlowKey?: boolean;
  copyKeyFrom?: ModelEndpointKey;
  clearApiKey?: boolean;
  clearEffort?: boolean;
  contextWindowTokens?: number;
  clearContextWindowTokens?: boolean;
}

export interface EngineSettingsPayload {
  engine: string;
  retrieval: RetrievalSettingsState;
  models: Record<ModelEndpointKey, MaskedModelInfo>;
  globalTextRules: TextTransformRule[];
}

export interface ModelProbeCheck {
  ok: boolean;
  latencyMs: number;
  httpStatus?: number;
  message: string;
}

export interface ModelProbeResult {
  key: ModelEndpointKey;
  model: string;
  protocol?: TextLlmProtocol;
  ok: boolean;
  latencyMs: number;
  httpStatus?: number;
  message: string;
  checks?: {
    basic: ModelProbeCheck;
    stream?: ModelProbeCheck;
    json?: ModelProbeCheck;
  };
}

export type PresetPreviewAgent = 'writer' | 'director' | 'options' | 'critic';

export interface PresetLengthVars {
  targetMinChars: number;
  targetMaxChars?: number;
  lengthRangeText: string;
}

export interface PresetUsageInfo {
  worldPackIds: string[];
  worldPackTitles: string[];
  saveCount: number;
}

export interface PresetSlotModulePreview {
  id: string;
  name: string;
  group: string;
  slot: PresetSlot;
  enabled: boolean;
  syncToDirector?: boolean;
  estTokens: number;
  content: string;
}

export interface PresetAgentPreview {
  systemTopText: string;
  beforeHistoryText: string;
  afterHistoryText: string;
  postActionText: string;
  slotTexts: Record<PresetSlot, string>;
  activeCount: number;
  targetMinChars: number;
  targetMaxChars?: number;
  lengthVars: PresetLengthVars;
  systemTopEstTokens: number;
  beforeHistoryEstTokens: number;
  afterHistoryEstTokens: number;
  postActionEstTokens: number;
}

export interface InspectableTurnItem {
  turnId: string;
  turnIndex: number;
  userInputPreview: string;
  createdAt: number;
  hasFullSnapshot: boolean;
  directorMode: string;
  proseChars: number;
  activatedLoreCount: number;
  recalledMemoryCount: number;
}

export interface PromoteEntityConflictInfo {
  id: string;
  comment: string;
  canonicalName: string;
  category: string;
}

export interface PromoteEntityPayload {
  targetType: 'world_entity' | 'character';
  mode: 'save_only' | 'worldpack';
  onConflict?: 'reject' | 'merge';
  scenarioScope?: 'current_scenario' | 'all_scenarios';
  name: string;
  comment?: string;
  aliases?: string[];
  region?: string;
  shortHook?: string;
  card?: string;
  content?: string;
  activationPolicy?: ActivationPolicy;
  directoryVisibility?: DirectoryVisibility;
  kind?: WorldEntityKind;
  status?: WorldEntityStatus;
  owner?: string;
  count?: number;
  tag?: string;
  role?: string;
  tier?: 'core' | 'vip' | 'promoted' | 'minor';
  lifeStatus?: LifeStatus;
  location?: string;
  attitude?: string;
  physiologyAnchor?: string;
  cseCore?: string;
  cseAdaptive?: string;
  cseSituational?: string;
}

export interface AuthSessionState {
  authRequired: boolean;
  authenticated: boolean;
}

export function notifyAuthRequired(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new Event('df:auth-required'));
}

export class ApiHttpError extends Error {
  public readonly status: number;
  public readonly code?: string;
  public readonly currentRevision?: number;
  public readonly conflict?: PromoteEntityConflictInfo;
  public readonly data?: Record<string, unknown>;

  constructor(
    message: string,
    status: number,
    code?: string,
    currentRevision?: number,
    conflict?: PromoteEntityConflictInfo,
    data?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'ApiHttpError';
    this.status = status;
    this.code = code;
    this.currentRevision = currentRevision;
    this.conflict = conflict;
    this.data = data;
  }
}

async function req<T>(url: string, init?: RequestInit, options?: { signal?: AbortSignal; timeoutMs?: number }): Promise<T> {
  const headers = new Headers(init?.headers || {});
  if (!(init?.body instanceof FormData) && !headers.has('content-type')) {
    headers.set('content-type', 'application/json');
  }
  const externalSignal = options?.signal ?? init?.signal;
  if (externalSignal?.aborted) {
    throw new DOMException('请求已取消', 'AbortError');
  }
  const controller = new AbortController();
  let rejectAborted: (reason: Error) => void = () => undefined;
  const aborted = new Promise<never>((_resolve, reject) => { rejectAborted = reject; });
  const abort = (reason: Error) => {
    if (controller.signal.aborted) return;
    controller.abort(reason);
    rejectAborted(reason);
  };
  const onExternalAbort = () => abort(
    externalSignal?.reason instanceof DOMException && externalSignal.reason.name === 'AbortError'
      ? externalSignal.reason
      : new DOMException('请求已取消', 'AbortError'),
  );
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true });
  const timeoutMs = options?.timeoutMs;
  const timer = timeoutMs === undefined
    ? null
    : globalThis.setTimeout(() => abort(new DOMException('请求超时', 'TimeoutError')), timeoutMs);
  const send = async (): Promise<T> => {
    const res = await fetch(url, { ...init, headers, signal: controller.signal });
    if (!res.ok) {
      if (res.status === 401 && !url.startsWith('/api/auth/session')) notifyAuthRequired();
      const raw = await res.text().catch(() => '');
      let msg = `HTTP ${res.status}: ${raw.slice(0, 200)}`;
      let code: string | undefined;
      let currentRevision: number | undefined;
      let conflict: PromoteEntityConflictInfo | undefined;
      let extraData: Record<string, unknown> | undefined;
      try {
        const parsed = JSON.parse(raw) as Record<string, unknown> & {
          error?: string;
          code?: string;
          currentRevision?: number;
          conflict?: PromoteEntityConflictInfo;
        };
        if (parsed?.error) msg = parsed.error;
        if (parsed?.code) code = parsed.code;
        if (typeof parsed?.currentRevision === 'number') currentRevision = parsed.currentRevision;
        if (parsed?.conflict) conflict = parsed.conflict;
        extraData = parsed;
      } catch {
        // non-JSON error body
      }
      throw new ApiHttpError(msg, res.status, code, currentRevision, conflict, extraData);
    }
    return res.json() as Promise<T>;
  };
  try {
    const sendPromise = send();
    void sendPromise.catch(() => undefined);
    return await Promise.race([sendPromise, aborted]);
  } finally {
    if (timer !== null) globalThis.clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

export const api = {
  // ==================== Auth Session ====================
  getAuthSession: () => req<AuthSessionState>('/api/auth/session'),
  loginAuthSession: (token: string) =>
    req<{ ok: boolean; authRequired: boolean; authenticated: boolean }>('/api/auth/session', {
      method: 'POST',
      body: JSON.stringify({ token }),
    }),
  logoutAuthSession: () => req<{ ok: boolean }>('/api/auth/session', { method: 'DELETE' }),

  // ==================== Health & Settings ====================
  health: () =>
    req<{
      ok: boolean;
      engine: string;
      defaultPipeline: string;
      runtimeCanonRag: boolean;
      retrieval: RetrievalSettingsState;
      models: Record<string, { model: string; configured: boolean; effort?: ReasoningEffort }>;
    }>('/api/health'),
  getSettings: () => req<EngineSettingsPayload>('/api/settings'),
  updateSettings: (patch: {
    retrieval?: Partial<RetrievalSettingsState>;
    logicEffort?: ReasoningEffort;
    logicFastEffort?: ReasoningEffort;
    models?: Partial<Record<ModelEndpointKey, ModelEndpointPatchPayload>>;
    globalTextRules?: TextTransformRule[];
  }) =>
    req<EngineSettingsPayload>('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  testModels: (
    targetOrOptions:
      | 'all'
      | ModelEndpointKey
      | {
          target?: 'all' | ModelEndpointKey;
          draftModels?: Partial<Record<ModelEndpointKey, ModelEndpointPatchPayload>>;
          probeLevel?: 'basic' | 'full';
        } = 'all',
  ) =>
    req<{ results: ModelProbeResult[]; testedAt: number }>('/api/settings/test-models', {
      method: 'POST',
      body: JSON.stringify(
        typeof targetOrOptions === 'string' ? { target: targetOrOptions } : targetOrOptions,
      ),
    }),

  // ==================== WorldPack Studio CRUD ====================
  listWorldPacks: () => req<{ worldpacks: WorldPackListItem[] }>('/api/worldpacks'),
  getWorldPack: (id: string) => req<WorldPackDetailPayload>(`/api/worldpacks/${encodeURIComponent(id)}`),
  lintWorldPack: (
    id: string,
    draft?: {
      meta?: Partial<WorldPackMeta>;
      entity?: Omit<Partial<WorldPackEntity>, 'region' | 'triggers' | 'physiologyAnchor'> & {
        region?: string | null;
        triggers?: EntityTriggers | null;
        physiologyAnchor?: string | null;
      };
      opening?: WorldPackOpening;
      relation?: WorldPackRelation;
    },
  ) =>
    draft
      ? req<{ report: WorldPackLintReport; blockingErrors: WorldPackLintIssue[] }>(
          `/api/worldpacks/${encodeURIComponent(id)}/lint`,
          {
            method: 'POST',
            body: JSON.stringify(draft),
          },
        )
      : req<{ report: WorldPackLintReport }>(`/api/worldpacks/${encodeURIComponent(id)}/lint`),
  updateWorldPackMeta: (
    id: string,
    patch: Partial<WorldPackMeta> & {
      defaultProtagonistProfile?: string | null;
    },
  ) =>
    req<{ meta: WorldPackMeta }>(`/api/worldpacks/${encodeURIComponent(id)}/meta`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  listWorldPackScenarios: (id: string) =>
    req<{ scenarios: WorldPackScenario[] }>(`/api/worldpacks/${encodeURIComponent(id)}/scenarios`),
  createWorldPackScenario: (
    id: string,
    body: {
      id?: string;
      title: string;
      description?: string | null;
      initialState: LiveWorldState;
      firstOpening: {
        id?: string;
        title: string;
        description?: string;
        content: string;
        initialLocation?: string | null;
        initialWeather?: string | null;
      };
    },
  ) =>
    req<{ scenario: WorldPackScenario; opening: WorldPackOpening; report: WorldPackLintReport }>(
      `/api/worldpacks/${encodeURIComponent(id)}/scenarios`,
      { method: 'POST', body: JSON.stringify(body) },
    ),
  updateWorldPackScenario: (
    id: string,
    scenarioId: string,
    patch: {
      title?: string;
      description?: string | null;
      initialStatePatch?: InitialStatePatch;
      initialState?: LiveWorldState;
    },
  ) =>
    req<{ scenario: WorldPackScenario; meta: WorldPackMeta; report: WorldPackLintReport }>(
      `/api/worldpacks/${encodeURIComponent(id)}/scenarios/${encodeURIComponent(scenarioId)}`,
      { method: 'PATCH', body: JSON.stringify(patch) },
    ),
  cloneWorldPackScenario: (
    id: string,
    scenarioId: string,
    body: {
      id?: string;
      title: string;
      description?: string | null;
      copyOpenings?: boolean;
      firstOpening?: {
        id?: string;
        title: string;
        description?: string;
        content: string;
        initialLocation?: string | null;
        initialWeather?: string | null;
      };
    },
  ) =>
    req<{ scenario: WorldPackScenario; openings: WorldPackOpening[] }>(
      `/api/worldpacks/${encodeURIComponent(id)}/scenarios/${encodeURIComponent(scenarioId)}/clone`,
      { method: 'POST', body: JSON.stringify(body) },
    ),
  deleteWorldPackScenario: (id: string, scenarioId: string) =>
    req<{ ok: boolean; deletedScenarioId: string; removedOpenings: number; updatedSharedRefs: number }>(
      `/api/worldpacks/${encodeURIComponent(id)}/scenarios/${encodeURIComponent(scenarioId)}`,
      { method: 'DELETE' },
    ),
  reorderWorldPackScenarios: (id: string, orderedIds: string[]) =>
    req<{ scenarios: WorldPackScenario[] }>(
      `/api/worldpacks/${encodeURIComponent(id)}/scenarios/reorder`,
      { method: 'PUT', body: JSON.stringify({ orderedIds }) },
    ),
  getWorldPackScenarioInitialState: (id: string, scenarioId: string) =>
    req<{ scenarioId: string; initialState: LiveWorldState }>(
      `/api/worldpacks/${encodeURIComponent(id)}/scenarios/${encodeURIComponent(scenarioId)}/initial-state`,
    ),
  createWorldPackEntity: (
    id: string,
    entity: Omit<Partial<WorldPackEntity>, 'region' | 'triggers' | 'physiologyAnchor'> & {
      region?: string | null;
      triggers?: EntityTriggers | null;
      physiologyAnchor?: string | null;
    },
  ) =>
    req<{ entity: WorldPackEntity }>(`/api/worldpacks/${encodeURIComponent(id)}/entities`, {
      method: 'POST',
      body: JSON.stringify(entity),
    }),
  updateWorldPackEntity: (
    id: string,
    entityId: string,
    entity: Omit<Partial<WorldPackEntity>, 'region' | 'triggers' | 'physiologyAnchor'> & {
      region?: string | null;
      triggers?: EntityTriggers | null;
      physiologyAnchor?: string | null;
    },
  ) =>
    req<{ entity: WorldPackEntity }>(
      `/api/worldpacks/${encodeURIComponent(id)}/entities/${encodeURIComponent(entityId)}`,
      {
        method: 'PUT',
        body: JSON.stringify(entity),
      },
    ),
  deleteWorldPackEntity: (id: string, entityId: string) =>
    req<{ ok: boolean }>(
      `/api/worldpacks/${encodeURIComponent(id)}/entities/${encodeURIComponent(entityId)}`,
      { method: 'DELETE' },
    ),
  createWorldPackRelation: (id: string, relation: Partial<WorldPackRelation>) =>
    req<{ relation: WorldPackRelation }>(`/api/worldpacks/${encodeURIComponent(id)}/relations`, {
      method: 'POST',
      body: JSON.stringify(relation),
    }),
  updateWorldPackRelation: (id: string, relationId: string, relation: Partial<WorldPackRelation>) =>
    req<{ relation: WorldPackRelation }>(
      `/api/worldpacks/${encodeURIComponent(id)}/relations/${encodeURIComponent(relationId)}`,
      {
        method: 'PUT',
        body: JSON.stringify(relation),
      },
    ),
  deleteWorldPackRelation: (id: string, relationId: string) =>
    req<{ ok: boolean }>(
      `/api/worldpacks/${encodeURIComponent(id)}/relations/${encodeURIComponent(relationId)}`,
      { method: 'DELETE' },
    ),
  createWorldPackOpening: (
    id: string,
    opening: Partial<Omit<WorldPackOpening, 'initialLocation' | 'initialWeather'>> & {
      scenarioId: string;
      initialLocation?: string | null;
      initialWeather?: string | null;
    },
  ) =>
    req<{ opening: WorldPackOpening }>(`/api/worldpacks/${encodeURIComponent(id)}/openings`, {
      method: 'POST',
      body: JSON.stringify(opening),
    }),
  updateWorldPackOpening: (
    id: string,
    openingId: string,
    opening: Partial<Omit<WorldPackOpening, 'initialLocation' | 'initialWeather'>> & {
      scenarioId: string;
      initialLocation?: string | null;
      initialWeather?: string | null;
    },
  ) =>
    req<{ opening: WorldPackOpening }>(
      `/api/worldpacks/${encodeURIComponent(id)}/openings/${encodeURIComponent(openingId)}`,
      {
        method: 'PUT',
        body: JSON.stringify(opening),
      },
    ),
  deleteWorldPackOpening: (id: string, openingId: string) =>
    req<{ ok: boolean }>(
      `/api/worldpacks/${encodeURIComponent(id)}/openings/${encodeURIComponent(openingId)}`,
      { method: 'DELETE' },
    ),
  reorderWorldPackEntities: (id: string, orderedIds: string[]) =>
    req<{ entities: WorldPackEntity[] }>(`/api/worldpacks/${encodeURIComponent(id)}/entities/reorder`, {
      method: 'PUT',
      body: JSON.stringify({ orderedIds }),
    }),
  reorderWorldPackOpenings: (id: string, orderedIds: string[]) =>
    req<{ openings: WorldPackOpening[] }>(`/api/worldpacks/${encodeURIComponent(id)}/openings/reorder`, {
      method: 'PUT',
      body: JSON.stringify({ orderedIds }),
    }),
  simulateWorldPack: (id: string, body: WorldPackSimulateRequest = {}) =>
    req<WorldPackSimulateResponse>(`/api/worldpacks/${encodeURIComponent(id)}/simulate`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  createWorldPack: (body: {
    templateId?: WorldPackTemplateId;
    title?: string;
    description?: string;
    tags?: string[];
    protagonistName?: string;
    }) =>
    req<{ id: string; meta: WorldPackMeta; templateId?: WorldPackTemplateId }>('/api/worldpacks', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  deleteWorldPack: (id: string) =>
    req<{ ok: boolean; deleted?: boolean; deletedSaveIds: string[] }>(`/api/worldpacks/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  exportWorldPackUrl: (id: string) => `/api/worldpacks/${encodeURIComponent(id)}/export`,
  exportWorldPackJsonUrl: (id: string) => `/api/worldpacks/${encodeURIComponent(id)}/export-json`,
  importWorldPack: async (file: File) => {
    const form = new FormData();
    form.append('file', file);
    return req<{ id: string; meta: WorldPackMeta }>('/api/worldpacks/import', {
      method: 'POST',
      body: form,
      headers: {},
    });
  },
  importWorldPackJson: (rawJson: unknown) =>
    req<{
      id: string;
      meta: WorldPackMeta;
      bundledPresetId?: string;
      stats: { entities: number; openings: number; relations: number };
    }>('/api/worldpacks/import-json', {
      method: 'POST',
      body: JSON.stringify(rawJson),
    }),
  uploadAsset: async (scope: string, file: File) => {
    const form = new FormData();
    form.append('file', file);
    return req<{ asset: { id: string; url: string; size: number; mime: string } }>(
      `/api/assets/${encodeURIComponent(scope)}`,
      { method: 'POST', body: form, headers: {} },
    );
  },

  // ==================== Global Player Personas ====================
  listPersonas: () => req<{ personas: PlayerPersona[] }>('/api/personas'),
  createPersona: (body: { name: string; profile?: string; avatarAsset?: string | null }) =>
    req<{ persona: PlayerPersona }>('/api/personas', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updatePersona: (
    id: string,
    patch: { name?: string; profile?: string; avatarAsset?: string | null },
  ) =>
    req<{ persona: PlayerPersona }>(`/api/personas/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(patch),
    }),
  deletePersona: (id: string) =>
    req<{ ok: boolean }>(`/api/personas/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  // ==================== Presets & Rules ====================
  listPresets: () =>
    req<{
      presets: PresetDocument[];
      usage?: Record<string, PresetUsageInfo>;
      defaultGeneralPresetId?: string | null;
    }>('/api/presets'),
  setDefaultGeneralPreset: (presetId: string) =>
    req<{ ok: boolean; defaultGeneralPresetId: string }>(
      `/api/presets/${encodeURIComponent(presetId)}/default`,
      { method: 'PUT' },
    ),
  createPreset: (body: { name?: string; description?: string; cloneFromId?: string; ownerWorldPackId?: string }) =>
    req<{ preset: PresetDocument }>('/api/presets', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  patchPresetMeta: (
    presetId: string,
    patch: Partial<Pick<PresetDocument, 'name' | 'description' | 'textRules'>> & {
      spec?: {
        targetMinChars?: number;
        targetMaxChars?: number | null;
        narrativeCadence?: 'auto' | 'novel' | 'dialogue' | null;
        cadencePrompts?: {
          novel?: string | null;
          dialogue?: string | null;
        } | null;
        injectCadencePrompt?: boolean | null;
        actionRepeatBlacklist?: string[];
      };
      moduleStates?: Array<{
        id: string;
        enabled?: boolean;
        syncToDirector?: boolean;
      }>;
      orderedModuleIds?: string[];
    },
  ) =>
    req<{ preset: PresetDocument }>(`/api/presets/${encodeURIComponent(presetId)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  deletePreset: (presetId: string, opts?: { force?: boolean }) =>
    req<{ ok: boolean; clearedWorldPackIds?: string[] }>(
      `/api/presets/${encodeURIComponent(presetId)}${opts?.force ? '?force=true' : ''}`,
      { method: 'DELETE' },
    ),
  syncPresetBuiltinModules: (presetId: string) =>
    req<{ preset: PresetDocument; addedModuleIds: string[] }>(
      `/api/presets/${encodeURIComponent(presetId)}/sync-builtin-modules`,
      { method: 'POST' },
    ),
  patchPresetSpec: (
    presetId: string,
    spec: {
      targetMinChars?: number;
      targetMaxChars?: number | null;
      narrativeCadence?: 'auto' | 'novel' | 'dialogue' | null;
      cadencePrompts?: {
        novel?: string | null;
        dialogue?: string | null;
      } | null;
      injectCadencePrompt?: boolean | null;
      actionRepeatBlacklist?: string[];
    },
  ) =>
    req<{ preset: PresetDocument }>(`/api/presets/${encodeURIComponent(presetId)}/spec`, {
      method: 'PATCH',
      body: JSON.stringify(spec),
    }),
  addPresetModule: (presetId: string, mod: Partial<PresetModule>) =>
    req<{ preset: PresetDocument }>(`/api/presets/${encodeURIComponent(presetId)}/modules`, {
      method: 'POST',
      body: JSON.stringify(mod),
    }),
  patchPresetModule: (
    presetId: string,
    moduleId: string,
    patch: Partial<
      Pick<
        PresetModule,
        | 'enabled'
        | 'slot'
        | 'syncToDirector'
        | 'group'
        | 'kind'
        | 'radioGroup'
        | 'order'
        | 'content'
        | 'name'
      >
    >,
  ) =>
    req<{ preset: PresetDocument }>(
      `/api/presets/${encodeURIComponent(presetId)}/modules/${encodeURIComponent(moduleId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(patch),
      },
    ),
  deletePresetModule: (presetId: string, moduleId: string) =>
    req<{ preset: PresetDocument }>(
      `/api/presets/${encodeURIComponent(presetId)}/modules/${encodeURIComponent(moduleId)}`,
      { method: 'DELETE' },
    ),
  copyPresetModulesFrom: (
    presetId: string,
    body: {
      sourcePresetId: string;
      moduleIds: string[];
      targetGroup?: string;
      targetSlot?: PresetSlot;
    },
  ) =>
    req<{ preset: PresetDocument; copiedIds: string[] }>(
      `/api/presets/${encodeURIComponent(presetId)}/modules/copy-from`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
    ),
  previewPresetCompile: (presetId: string, vars?: { protagonist?: string; worldPackId?: string }) => {
    const qs = new URLSearchParams();
    if (vars?.protagonist) qs.set('protagonist', vars.protagonist);
    if (vars?.worldPackId) qs.set('worldPackId', vars.worldPackId);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return req<{
      presetId: string;
      vars: { protagonist: string };
      lengthVars: PresetLengthVars;
      effectiveCadence: 'novel' | 'dialogue';
      cadencePromptInjected?: boolean;
      injectCadencePrompt?: boolean;
      cadenceReason?: string;
      directorSummary?: string;
      cadencePromptText: string;
      cadencePrompts?: { novel?: string; dialogue?: string };
      modulesBySlot?: Record<PresetSlot, PresetSlotModulePreview[]>;
      slots: Record<PresetSlot, string>;
      agents: Record<PresetPreviewAgent, PresetAgentPreview>;
      worldContextPreview?: {
        worldPackId: string;
        worldPackTitle: string;
        protagonistName?: string;
        writerRulesText: string;
        writerRulesEstTokens: number;
        protagonistPersonaText?: string;
        protagonistPersonaEstTokens?: number;
        constantLoreText: string;
        constantLoreCount: number;
        constantLoreEstTokens: number;
        storyPhasesEnabled: boolean;
        constantEntities?: Array<{
          id: string;
          comment: string;
          category: string;
          priority: number;
          estTokens: number;
          preview: string;
        }>;
        backgroundRules?: {
          chroniclerExtraRules: string;
          guardrailEnabled: boolean;
          guardrailRulesCount: number;
        };
      } | null;
    }>(`/api/presets/${encodeURIComponent(presetId)}/preview${suffix}`);
  },
  exportPreset: (presetId: string) =>
    req<PresetDocument>(`/api/presets/${encodeURIComponent(presetId)}/export`),
  importNativePreset: (rawJson: unknown, name?: string) =>
    req<{ preset: PresetDocument }>('/api/presets/import', {
      method: 'POST',
      body: JSON.stringify({ name, rawJson }),
    }),

  // ==================== Saves, Timeline Rollback/Fork, Memories & Open Loops ====================
  listSaves: () => req<{ saves: SaveListItem[]; unreadableSaves?: Array<{ id: string; reason: string }> }>('/api/saves'),
  createSave: (body: {
    worldPackId?: string;
    openingId?: string;
    scenarioId?: string;
    presetId?: string;
    title?: string;
    persona?: CreateSavePersonaInput;
    initialBaseAge?: number | null;
    customOpening?: {
      title?: string;
      content: string;
      initialLocation?: string;
      initialWeather?: string;
    };
  }) =>
    req<{
      meta: SaveMeta;
      worldPackMeta: WorldPackMeta;
      turns: TurnRecord[];
      state: LiveWorldState;
      uiState: SaveUiStateRecord;
    }>('/api/saves', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  switchSaveOpening: (saveId: string, body: { openingId: string; updateTitle?: boolean }) =>
    req<SaveDetailPayload>(`/api/saves/${encodeURIComponent(saveId)}/opening`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  getSave: (id: string, options?: { limit?: number; all?: boolean; includeTree?: boolean }) => {
    const qs = new URLSearchParams();
    if (options?.all) qs.set('all', '1');
    else if (options?.limit !== undefined) qs.set('limit', String(options.limit));
    if (options?.includeTree) qs.set('includeTree', '1');
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return req<SaveDetailPayload>(`/api/saves/${encodeURIComponent(id)}${suffix}`);
  },
  getSaveTurns: (
    saveId: string,
    params?: {
      beforeTurnIndex?: number;
      afterTurnIndex?: number;
      aroundTurnIndex?: number;
      radius?: number;
      limit?: number;
    },
  ) => {
    const qs = new URLSearchParams();
    if (params?.limit !== undefined) qs.set('limit', String(params.limit));
    if (params?.beforeTurnIndex !== undefined) qs.set('beforeTurnIndex', String(params.beforeTurnIndex));
    if (params?.afterTurnIndex !== undefined) qs.set('afterTurnIndex', String(params.afterTurnIndex));
    if (params?.aroundTurnIndex !== undefined) qs.set('aroundTurnIndex', String(params.aroundTurnIndex));
    if (params?.radius !== undefined) qs.set('radius', String(params.radius));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return req<SaveTurnsPagePayload>(`/api/saves/${encodeURIComponent(saveId)}/turns${suffix}`);
  },
  getSaveTree: (saveId: string, params?: { toc?: boolean }) =>
    req<{ tree: SaveTreeNode[]; totalNodes: number; tocItems?: SaveTocEntry[] }>(
      `/api/saves/${encodeURIComponent(saveId)}/tree${params?.toc ? '?toc=1' : ''}`,
    ),
  listSaveEvents: (saveId: string, params?: { limit?: number; offset?: number; order?: 'asc' | 'desc' }) => {
    const qs = new URLSearchParams();
    if (params?.limit !== undefined) qs.set('limit', String(params.limit));
    if (params?.offset !== undefined) qs.set('offset', String(params.offset));
    if (params?.order) qs.set('order', params.order);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return req<{ events: SaveAuditEventItem[]; total: number; hasMore: boolean }>(
      `/api/saves/${encodeURIComponent(saveId)}/events${suffix}`,
    );
  },
  renameSave: (id: string, title: string) =>
    req<{ meta: SaveMeta }>(`/api/saves/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ title }),
    }),
  deleteSave: (id: string) => req<{ ok: boolean; deleted?: boolean }>(`/api/saves/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  setSavePreset: (saveId: string, presetId: string) =>
    req<{ meta: SaveMeta }>(`/api/saves/${encodeURIComponent(saveId)}/preset`, {
      method: 'POST',
      body: JSON.stringify({ presetId }),
    }),
  generateDirectorSparks: (saveId: string, focusHint?: string) =>
    req<{
      sparks: StorySpark[];
      cadence: 'novel' | 'dialogue';
      presetFallback?: {
        missingPresetId: string;
        resolvedPresetId: string;
        resolvedPresetName: string;
      };
    }>(
      `/api/saves/${encodeURIComponent(saveId)}/director-sparks`,
      { method: 'POST', body: JSON.stringify({ focusHint }) },
    ),
  deleteTurn: (saveId: string, turnId: string, expectedRevision?: number) =>
    req<{
      removedTurnIds: string[];
      removedCount: number;
      restoredDraft: { text: string; directorNote: string };
      timelineRevision: number;
      detail: SaveDetailPayload;
    }>(`/api/saves/${encodeURIComponent(saveId)}/turns/${encodeURIComponent(turnId)}`, {
      method: 'DELETE',
      body: JSON.stringify(expectedRevision !== undefined ? { expectedRevision } : {}),
    }),
  forkSave: (saveId: string, turnId: string, title?: string) =>
    req<{
      newSaveId: string;
      title: string;
      targetTurnId: string;
      detail: SaveDetailPayload;
    }>(`/api/saves/${encodeURIComponent(saveId)}/fork`, {
      method: 'POST',
      body: JSON.stringify({ turnId, ...(title?.trim() ? { title: title.trim() } : {}) }),
    }),
  listMemories: (saveId: string, filter?: { q?: string; arcTag?: string; entity?: string }) => {
    const qs = new URLSearchParams();
    if (filter?.q) qs.set('q', filter.q);
    if (filter?.arcTag) qs.set('arcTag', filter.arcTag);
    if (filter?.entity) qs.set('entity', filter.entity);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return req<{ memories: FloorMemoryRecord[]; arcTags: string[]; totalInLineage: number }>(
      `/api/saves/${encodeURIComponent(saveId)}/memories${suffix}`,
    );
  },
  patchMemory: (saveId: string, memoryId: string, patch: Partial<FloorMemoryRecord>) =>
    req<{ memory: FloorMemoryRecord; notice?: PipelineNotice }>(
      `/api/saves/${encodeURIComponent(saveId)}/memories/${encodeURIComponent(memoryId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(patch),
      },
    ),
  deleteMemory: (saveId: string, memoryId: string, mode: 'suppress' | 'purge' = 'suppress') =>
    req<{ ok: boolean; mode?: 'suppress' | 'purge' }>(
      `/api/saves/${encodeURIComponent(saveId)}/memories/${encodeURIComponent(memoryId)}?mode=${mode}`,
      { method: 'DELETE' },
    ),
  createOpenLoop: (saveId: string, loop: Partial<OpenLoopItem>) =>
    req<{ event: StoredDomainEvent; openLoops: OpenLoopItem[]; state: LiveWorldState }>(
      `/api/saves/${encodeURIComponent(saveId)}/open-loops`,
      {
        method: 'POST',
        body: JSON.stringify(loop),
      },
    ),
  patchOpenLoop: (
    saveId: string,
    loopId: string,
    patch: Partial<Omit<OpenLoopItem, 'owner' | 'counterparty' | 'dueHint' | 'resolutionNote' | 'triggerAfterDay' | 'tensionStage' | 'exactQuote'>> & {
      owner?: string | null;
      counterparty?: string | null;
      dueHint?: string | null;
      resolutionNote?: string | null;
      triggerAfterDay?: number | null;
      tensionStage?: OpenLoopItem['tensionStage'] | null;
      exactQuote?: string | null;
    },
  ) =>
    req<{ event: StoredDomainEvent; openLoops: OpenLoopItem[]; state: LiveWorldState }>(
      `/api/saves/${encodeURIComponent(saveId)}/open-loops/${encodeURIComponent(loopId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(patch),
      },
    ),
  toggleEvent: (saveId: string, eventId: string, enabled: boolean) =>
    req<{ ok: boolean; state: LiveWorldState }>(
      `/api/saves/${encodeURIComponent(saveId)}/events/${encodeURIComponent(eventId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ enabled }),
      },
    ),
  repairTurn: (saveId: string, turnId: string) =>
    req<{ turn: TurnRecord }>(
      `/api/saves/${encodeURIComponent(saveId)}/turns/${encodeURIComponent(turnId)}/repair`,
      { method: 'POST' },
    ),
  editTurnProse: (saveId: string, turnId: string, proseText: string) =>
    req<{ turn: TurnRecord; contentRevision?: number }>(
      `/api/saves/${encodeURIComponent(saveId)}/turns/${encodeURIComponent(turnId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ proseText }),
      },
    ),
  resyncTurnAftermath: (
    saveId: string,
    turnId: string,
    options?: { forceOverwriteUserMemory?: boolean },
  ) =>
    req<{
      ok: boolean;
      turn: TurnRecord;
      events: StoredDomainEvent[];
      state: LiveWorldState;
      contentRevision?: number;
      floorMemorySummary: string;
      l2VolumeCreated: boolean;
      preservedUserMemory?: boolean;
      degraded?: boolean;
      notices?: PipelineNotice[];
    }>(`/api/saves/${encodeURIComponent(saveId)}/turns/${encodeURIComponent(turnId)}/resync-aftermath`, {
      method: 'POST',
      body: JSON.stringify(options || {}),
    }),
  patchL2Volume: (saveId: string, volumeId: string, patch: { title: string; summaryText: string }) =>
    req<{
      ok: boolean;
      volume: {
        id: string;
        volumeIndex: number;
        fromTurnIndex: number;
        toTurnIndex: number;
        title: string;
        summaryText: string;
      };
    }>(`/api/saves/${encodeURIComponent(saveId)}/volumes/${encodeURIComponent(volumeId)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  rebuildL2Volume: (saveId: string, volumeId: string) =>
    req<{
      ok: boolean;
      volume: {
        id: string;
        volumeIndex: number;
        fromTurnIndex: number;
        toTurnIndex: number;
        title: string;
        summaryText: string;
      };
    }>(`/api/saves/${encodeURIComponent(saveId)}/volumes/${encodeURIComponent(volumeId)}/rebuild`, {
      method: 'POST',
    }),
  getAftermathStatus: (saveId: string, options?: { signal?: AbortSignal; timeoutMs?: number }) =>
    req<{
      aftermathStatus: {
        busy: boolean;
        pendingTurnIds: string[];
        latest: AftermathJobStatus | null;
      };
    }>(`/api/saves/${encodeURIComponent(saveId)}/aftermath-status`, undefined, {
      ...options,
      timeoutMs: options?.timeoutMs ?? 15_000,
    }),
  listInspectableTurns: (saveId: string) =>
    req<{ turns: InspectableTurnItem[] }>(`/api/saves/${encodeURIComponent(saveId)}/inspect/list`),
  inspectTurn: (saveId: string, turnId: string) =>
    req<{
      available: boolean;
      snapshot: TurnInspectSnapshot | null;
      cacheDiff: TurnCacheDiffReport | null;
      writerContextWindowTokens: number | null;
    }>(
      `/api/saves/${encodeURIComponent(saveId)}/turns/${encodeURIComponent(turnId)}/inspect`,
    ),
  manualStateEvent: (saveId: string, instruction: string) =>
    req<{ events: StoredDomainEvent[]; state: LiveWorldState }>(
      `/api/saves/${encodeURIComponent(saveId)}/manual-event`,
      {
        method: 'POST',
        body: JSON.stringify({ instruction }),
      },
    ),
  applyStateEvents: (
    saveId: string,
    events: DomainEventPayload[],
    options?: { rejectIfAftermathBusy?: boolean },
  ) =>
    req<{
      events: StoredDomainEvent[];
      state: LiveWorldState;
      directiveEvaluations: DirectiveEvaluationDetail[];
      activeModuleIds: string[];
    }>(`/api/saves/${encodeURIComponent(saveId)}/state-events`, {
      method: 'POST',
      body: JSON.stringify({
        events,
        ...(options?.rejectIfAftermathBusy ? { rejectIfAftermathBusy: true } : {}),
      }),
    }),
  postStateEvents: (saveId: string, events: DomainEventPayload[]) =>
    req<{ events: StoredDomainEvent[]; state: LiveWorldState }>(
      `/api/saves/${encodeURIComponent(saveId)}/state-events`,
      { method: 'POST', body: JSON.stringify({ events }) },
    ),
  promoteEntity: (saveId: string, body: PromoteEntityPayload) =>
    req<{
      ok: boolean;
      mode: 'save_only' | 'worldpack';
      targetType: 'world_entity' | 'character';
      persistedEntity: WorldPackEntity | null;
      lintReport: WorldPackLintReport | null;
      scopeWarning?: string;
      events: StoredDomainEvent[];
      state: LiveWorldState;
    }>(`/api/saves/${encodeURIComponent(saveId)}/promote-entity`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  searchCanon: (params: {
    worldPackId: string;
    q: string;
    maxPhase?: number;
    source?: 'all' | 'chapter' | 'wiki';
  }) => {
    const qs = new URLSearchParams({
      worldPackId: params.worldPackId,
      q: params.q,
      maxPhase: String(params.maxPhase ?? 99),
      source: params.source ?? 'all',
    });
    return req<{
      excerpts: CanonExcerpt[];
      available: boolean;
      stats?: { total: number; chapters: number; wikis: number; embedded: number };
    }>(`/api/canon/search?${qs.toString()}`);
  },
  searchSaveProse: (
    saveId: string,
    params: {
      q: string;
      limit?: number;
      matchIn?: 'all' | 'prose' | 'user';
      bookmarkedOnly?: boolean;
    },
  ) => {
    const qs = new URLSearchParams({ q: params.q });
    if (params.limit !== undefined) qs.set('limit', String(params.limit));
    if (params.matchIn && params.matchIn !== 'all') qs.set('matchIn', params.matchIn);
    if (params.bookmarkedOnly) qs.set('bookmarkedOnly', '1');
    return req<ProseSearchResult>(`/api/saves/${encodeURIComponent(saveId)}/search?${qs.toString()}`);
  },
  listBookmarks: (saveId: string) =>
    req<{ bookmarks: BookmarkListEntry[] }>(`/api/saves/${encodeURIComponent(saveId)}/bookmarks`),
  createBookmark: (saveId: string, body: { turnId: string; note?: string; tags?: string[] }) =>
    req<{ bookmark: BookmarkRecord }>(`/api/saves/${encodeURIComponent(saveId)}/bookmarks`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  patchBookmark: (
    saveId: string,
    bookmarkId: string,
    patch: { note?: string | null; tags?: string[] },
  ) =>
    req<{ bookmark: BookmarkRecord }>(
      `/api/saves/${encodeURIComponent(saveId)}/bookmarks/${encodeURIComponent(bookmarkId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(patch),
      },
    ),
  deleteBookmark: (saveId: string, bookmarkId: string) =>
    req<{ ok: boolean }>(
      `/api/saves/${encodeURIComponent(saveId)}/bookmarks/${encodeURIComponent(bookmarkId)}`,
      { method: 'DELETE' },
    ),
  deleteBookmarkByTurn: (saveId: string, turnId: string) =>
    req<{ ok: boolean; deleted: boolean }>(
      `/api/saves/${encodeURIComponent(saveId)}/bookmarks/by-turn/${encodeURIComponent(turnId)}`,
      { method: 'DELETE' },
    ),
  exportBookmarksUrl: (saveId: string) =>
    `/api/saves/${encodeURIComponent(saveId)}/bookmarks/export`,
  exportSaveUrl: (saveId: string) => `/api/saves/${encodeURIComponent(saveId)}/export`,
  backupSaveUrl: (saveId: string) => `/api/saves/${encodeURIComponent(saveId)}/backup`,

  // ==================== Batch 6C 外置大脑 ====================
  listCopilotTopics: (saveId: string) =>
    req<{ topics: CopilotTopicRecord[] }>(
      `/api/saves/${encodeURIComponent(saveId)}/copilot/topics`,
    ),
  createCopilotTopic: (saveId: string, title?: string) =>
    req<{ topic: CopilotTopicRecord }>(
      `/api/saves/${encodeURIComponent(saveId)}/copilot/topics`,
      { method: 'POST', body: JSON.stringify(title ? { title } : {}) },
    ),
  renameCopilotTopic: (saveId: string, topicId: string, title: string) =>
    req<{ topic: CopilotTopicRecord }>(
      `/api/saves/${encodeURIComponent(saveId)}/copilot/topics/${encodeURIComponent(topicId)}`,
      { method: 'PATCH', body: JSON.stringify({ title }) },
    ),
  deleteCopilotTopic: (saveId: string, topicId: string) =>
    req<{ ok: boolean }>(
      `/api/saves/${encodeURIComponent(saveId)}/copilot/topics/${encodeURIComponent(topicId)}`,
      { method: 'DELETE' },
    ),
  clearCopilotMessages: (saveId: string, topicId: string) =>
    req<{ ok: boolean; deleted: number }>(
      `/api/saves/${encodeURIComponent(saveId)}/copilot/topics/${encodeURIComponent(topicId)}/messages`,
      { method: 'DELETE' },
    ),
  listCopilotMessages: (saveId: string, topicId: string) =>
    req<{ topic: CopilotTopicRecord; messages: CopilotMessageRecord[] }>(
      `/api/saves/${encodeURIComponent(saveId)}/copilot/topics/${encodeURIComponent(topicId)}/messages`,
    ),
  deleteCopilotMessage: (saveId: string, messageId: string) =>
    req<{ ok: boolean; message: CopilotMessageRecord }>(
      `/api/saves/${encodeURIComponent(saveId)}/copilot/messages/${encodeURIComponent(messageId)}`,
      { method: 'DELETE' },
    ),
  importSave: async (file: File) => {
    const form = new FormData();
    form.append('file', file);
    return req<{ meta: SaveMeta }>('/api/saves/import', { method: 'POST', body: form, headers: {} });
  },

  // ==================== v0.16 应用插件系统（18 条路由封装） ====================
  listPlugins: () =>
    req<{ plugins: PluginSummary[]; hostStatus: PluginHostStatus }>('/api/plugins'),
  rescanPlugins: () =>
    req<{ plugins: PluginSummary[]; addedIds: string[]; removedIds: string[] }>(
      '/api/plugins/rescan',
      { method: 'POST' },
    ),
  restartPluginHost: () =>
    req<{ ok: true; hostStatus: PluginHostStatus }>('/api/plugins/host/restart', {
      method: 'POST',
    }),
  enablePlugin: (pluginId: string) =>
    req<{ plugin: PluginSummary }>(`/api/plugins/${encodeURIComponent(pluginId)}/enable`, {
      method: 'POST',
    }),
  disablePlugin: (pluginId: string) =>
    req<{ plugin: PluginSummary }>(`/api/plugins/${encodeURIComponent(pluginId)}/disable`, {
      method: 'POST',
    }),
  reloadPlugin: (pluginId: string) =>
    req<{ plugin: PluginSummary }>(`/api/plugins/${encodeURIComponent(pluginId)}/reload`, {
      method: 'POST',
    }),
  updatePluginSettings: (pluginId: string, settings: Record<string, unknown>) =>
    req<{
      settings: Record<string, unknown>;
      hasSecret: Record<string, boolean>;
      plugin: PluginSummary;
    }>(`/api/plugins/${encodeURIComponent(pluginId)}/settings`, {
      method: 'PUT',
      body: JSON.stringify({ settings }),
    }),
  invokePluginAction: (pluginId: string, actionName: string, args: unknown = {}) =>
    req<{ ok: true; result: unknown }>(
      `/api/plugins/${encodeURIComponent(pluginId)}/actions/${encodeURIComponent(actionName)}`,
      { method: 'POST', body: JSON.stringify(args ?? {}) },
    ),
  pluginClientUrl: (pluginId: string) =>
    `/api/plugins/${encodeURIComponent(pluginId)}/client`,
  pluginClientAssetUrl: (pluginId: string, relPath: string) =>
    `/api/plugins/${encodeURIComponent(pluginId)}/client-asset?path=${encodeURIComponent(relPath)}`,
  deleteAttachment: (saveId: string, attachmentId: string) =>
    req<{ ok: true; attachmentRevision: number }>(
      `/api/saves/${encodeURIComponent(saveId)}/attachments/${encodeURIComponent(attachmentId)}`,
      { method: 'DELETE' },
    ),
  mediaUrl: (saveId: string, file: string) =>
    `/api/saves/${encodeURIComponent(saveId)}/media/${encodeURIComponent(file)}`,
  listPluginStates: (
    saveId: string,
    options?: string | { turnId?: string; pluginId?: string; includeDisabled?: boolean },
  ) => {
    const params = new URLSearchParams();
    if (typeof options === 'string') {
      if (options.trim()) params.set('turnId', options.trim());
    } else if (options) {
      if (options.turnId?.trim()) params.set('turnId', options.turnId.trim());
      if (options.pluginId?.trim()) params.set('pluginId', options.pluginId.trim());
      if (options.includeDisabled) params.set('includeDisabled', '1');
    }
    const qs = params.toString() ? `?${params.toString()}` : '';
    return req<{ states: ProjectedPluginState[] }>(
      `/api/saves/${encodeURIComponent(saveId)}/plugin-states${qs}`,
    );
  },
  applyPluginStateOps: (
    saveId: string,
    pluginId: string,
    body: {
      expectedHeadTurnId: string;
      expectedTimelineRevision: number;
      expectedContentRevision: number;
      ops: ActionPluginStateOpCore[];
    },
  ) =>
    req<{ states: ProjectedPluginState[]; contentRevision: number }>(
      `/api/saves/${encodeURIComponent(saveId)}/plugins/${encodeURIComponent(pluginId)}/state-ops`,
      { method: 'POST', body: JSON.stringify(body) },
    ),
  getPluginKv: (saveId: string, pluginId: string) =>
    req<{ kv: Record<string, unknown> }>(
      `/api/saves/${encodeURIComponent(saveId)}/plugins/${encodeURIComponent(pluginId)}/kv`,
    ),
  setPluginKv: (saveId: string, pluginId: string, key: string, value: unknown) =>
    req<{ ok: true; deleted?: boolean }>(
      `/api/saves/${encodeURIComponent(saveId)}/plugins/${encodeURIComponent(pluginId)}/kv/${encodeURIComponent(key)}`,
      { method: 'PUT', body: JSON.stringify({ value }) },
    ),

  // ==================== Server-side UI State ====================
  getUiState: () => req<UiStateDocument>('/api/ui-state'),
  patchUiState: (patch: UiStatePatch) =>
    req<UiStateDocument>('/api/ui-state', {
      method: 'PUT',
      body: JSON.stringify(patch),
    }),
};

export function assetUrl(assetId: string): string {
  return `/api/assets/${assetId}`;
}

async function openSseResponse(
  url: string,
  body: unknown,
  signal: AbortSignal | undefined,
  label: string,
): Promise<Response> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });
  if (res.status === 401 && !url.startsWith('/api/auth/session')) notifyAuthRequired();
  if (!res.ok || !res.body) {
    const raw = await res.text().catch(() => '');
    let msg = `${label} HTTP ${res.status}`;
    let code: string | undefined;
    let currentRevision: number | undefined;
    try {
      const parsed = JSON.parse(raw) as {
        error?: string;
        code?: string;
        currentRevision?: number;
      };
      if (parsed?.error) msg = parsed.error;
      if (parsed?.code) code = parsed.code;
      if (typeof parsed?.currentRevision === 'number') currentRevision = parsed.currentRevision;
    } catch {
      if (raw.trim()) msg = `${msg}: ${raw.slice(0, 200)}`;
    }
    throw new ApiHttpError(msg, res.status, code, currentRevision);
  }
  return res;
}

async function readSseStream(
  res: Response,
  onEvent: (event: string, data: unknown) => void,
): Promise<void> {
  if (!res.body) return;
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const dispatch = (chunk: string): void => {
    let evName = 'message';
    const dataLines: string[] = [];
    for (const line of chunk.split('\n')) {
      if (line.startsWith('event:')) evName = line.slice(6).trim();
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
    }
    if (dataLines.length === 0) return;
    try {
      onEvent(evName, JSON.parse(dataLines.join('\n')));
    } catch {
      // ignore malformed event
    }
  };
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const chunks = buffer.split('\n\n');
      buffer = chunks.pop() || '';
      for (const chunk of chunks) dispatch(chunk);
    }
    buffer += decoder.decode();
    if (buffer.trim()) dispatch(buffer);
  } finally {
    await reader.cancel().catch(() => undefined);
    try {
      reader.releaseLock();
    } catch {
      // already released
    }
  }
}

/**
 * 订阅单回合全自动 SSE 流（默认极速两段式 / 可选深谋导演 → 流式正文 → 后台异步场记）
 */
export async function streamTurn(
  saveId: string,
  actionIntent: ActionIntent & { expectedRevision?: number; clearDraft?: boolean },
  onEvent: (ev: TurnSSEEvent) => void,
  signal?: AbortSignal,
  options?: { onOpen?: () => void },
): Promise<void> {
  const res = await openSseResponse(
    `/api/saves/${encodeURIComponent(saveId)}/turns/stream`,
    actionIntent,
    signal,
    '流式请求失败',
  );
  options?.onOpen?.();
  await readSseStream(res, (event, data) => onEvent({ event, data } as TurnSSEEvent));
}

/**
 * 订阅回合重续 SSE 流（基于父回合重新生成；成功后原子覆盖旧第 N..M 回）
 */
export async function streamRegenerateTurn(
  saveId: string,
  body: {
    targetTurnId: string;
    directorMode?: DirectorMode;
    directorNote?: string;
    expectedRevision?: number;
  },
  onEvent: (ev: TurnSSEEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const res = await openSseResponse(
    `/api/saves/${encodeURIComponent(saveId)}/regenerate/stream`,
    body,
    signal,
    '重新生成流式请求失败',
  );
  await readSseStream(res, (event, data) => onEvent({ event, data } as TurnSSEEvent));
}

/** 外置大脑：发起一轮戏外研讨（只读主线，SSE 流式） */
export async function streamCopilotChat(
  saveId: string,
  body: { topicId: string; question: string; expectedRevision?: number } & CopilotChatOptions,
  onEvent: (ev: CopilotSSEEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const res = await openSseResponse(
    `/api/saves/${encodeURIComponent(saveId)}/copilot/chat`,
    body,
    signal,
    '灵感助手请求失败',
  );
  await readSseStream(res, (event, data) => onEvent({ event, data } as CopilotSSEEvent));
}

/** 外置大脑：重试一条失败消息（复用其前一条玩家提问） */
export async function retryCopilotMessage(
  saveId: string,
  messageId: string,
  body: CopilotChatOptions & { expectedRevision?: number },
  onEvent: (ev: CopilotSSEEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const res = await openSseResponse(
    `/api/saves/${encodeURIComponent(saveId)}/copilot/messages/${encodeURIComponent(messageId)}/retry`,
    body,
    signal,
    '灵感助手重试失败',
  );
  await readSseStream(res, (event, data) => onEvent({ event, data } as CopilotSSEEvent));
}

/** 外置大脑：编辑玩家提问并重发（服务端先截断其后历史） */
export async function editResendCopilotMessage(
  saveId: string,
  messageId: string,
  body: { question: string; expectedRevision?: number } & CopilotChatOptions,
  onEvent: (ev: CopilotSSEEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const res = await openSseResponse(
    `/api/saves/${encodeURIComponent(saveId)}/copilot/messages/${encodeURIComponent(messageId)}/edit-resend`,
    body,
    signal,
    '灵感助手编辑重发失败',
  );
  await readSseStream(res, (event, data) => onEvent({ event, data } as CopilotSSEEvent));
}

// ==================== v0.16 应用插件全局 SSE（fetch + ReadableStream + HttpOnly Cookie 与退避重连） ====================

function abortableDelay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

export interface GlobalEventStreamOptions {
  signal?: AbortSignal;
  onStatus?: (status: 'connected' | 'reconnecting') => void;
  initialRetryMs?: number;
  maxRetryMs?: number;
}

/**
 * 订阅全局引擎生命周期 SSE（/api/events/stream）：
 * 使用 fetch + ReadableStream（可携带 Bearer Auth 头），断线按指数退避自动重连。
 * 返回关闭函数（幂等）。
 */
export function subscribeGlobalEvents(
  onEvent: (event: string, data: EngineLifecycleEvent) => void,
  options: GlobalEventStreamOptions = {},
): () => void {
  const controller = new AbortController();
  const external = options.signal;
  const onExternalAbort = () => controller.abort();
  if (external?.aborted) controller.abort();
  else external?.addEventListener('abort', onExternalAbort, { once: true });
  const initialRetry = Math.max(100, options.initialRetryMs ?? 1000);
  const maxRetry = Math.max(initialRetry, options.maxRetryMs ?? 30_000);
  void (async () => {
    let retry = initialRetry;
    while (!controller.signal.aborted) {
      try {
        const res = await fetch('/api/events/stream', {
          method: 'GET',
          headers: { accept: 'text/event-stream' },
          signal: controller.signal,
          cache: 'no-store',
        });
        if (res.status === 401) {
          notifyAuthRequired();
          break;
        }
        if (!res.ok || !res.body) {
          throw new Error(`SSE HTTP ${res.status}`);
        }
        retry = initialRetry;
        options.onStatus?.('connected');
        await readSseStream(res, (event, data) => {
          if (event === 'connected' || event === 'ping') return;
          onEvent(event, data as EngineLifecycleEvent);
        });
      } catch {
        if (controller.signal.aborted) break;
      }
      if (controller.signal.aborted) break;
      options.onStatus?.('reconnecting');
      await abortableDelay(retry, controller.signal);
      retry = Math.min(maxRetry, retry * 2);
    }
  })();
  return () => {
    external?.removeEventListener('abort', onExternalAbort);
    controller.abort();
  };
}
