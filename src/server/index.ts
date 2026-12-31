import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { z } from 'zod';
import {
  hasAnyCondition,
  resolveWorldCapabilities,
} from '../shared/world-capabilities.js';
import {
  type DomainEventPayload,
  type LiveWorldState,
  type WorldPackEntity,
  type WorldPackMeta,
} from '../shared/types.js';
import {
  ASSETS_DIR,
  getEngineConfig,
  getEnvValue,
  PERSONAS_PATH,
  PLUGIN_DATA_DIR,
  PLUGINS_DIR,
  PRESETS_DIR,
  PROJECT_ROOT,
  SAVES_DIR,
  SettingsValidationError,
  TMP_DIR,
  WORLDPACKS_DIR,
} from './config.js';
import {
  ASSET_EXT_MIME,
  ASSET_FILE_RE,
  ASSET_SCOPE_RE,
} from '../shared/ui-state.js';
import { dropUiStateForSave } from './ui-state.js';
import { CanonRagStore } from './db/canon-rag.js';
import { RevisionConflictError, SaveStore } from './db/save-store.js';
import { SchemaVersionError } from './db/schema-version.js';
import { mergeWorldPackMetaPatch, WorldPackStore } from './db/worldpack.js';
import { aftermathQueue, type AftermathQueueManager } from './engine/aftermath-queue.js';
import { projectSaveStateWithIdentity } from './engine/opening-state.js';
import { filterWorldPackForScenario } from '../shared/opening-state.js';
import { evaluateConditionSpec } from './engine/context/condition-evaluator.js';
import { computeSaveLiveDiagnostics } from './engine/context/live-diagnostics.js';
import { EntityCanonicalizer, WorldEntityCanonicalizer } from './engine/entity-canonicalizer.js';
import {
  SaveBusyError,
  saveMutationCoordinator,
  type SaveMutationCoordinator,
} from './engine/orchestrator.js';
import { resolveStickyCurrentRegion } from './engine/pass0-compiler.js';
import { SaveLifecycleHttpError, SaveLifecycleService } from './engine/save-lifecycle.js';
import {
  getLogSettings,
  installProcessHooks,
  log,
  LOG_DIR,
  pruneOldLogs,
  writeLog,
} from './logger.js';
import { PresetEngine, PresetImportValidationError } from './preset/preset-engine.js';
import { PersonaStore, PersonaValidationError } from './personas.js';
import type { WorldPackEntityInput } from './routes/route-deps.js';
import { registerLogRoutes } from './routes/logs.js';
import { isRequestAuthenticated, registerAuthRoutes } from './routes/auth.js';
import { HttpValidationError } from './routes/http-utils.js';
import { registerPersonaRoutes } from './routes/personas.js';
import { registerSystemRoutes } from './routes/system.js';
import { registerPresetRoutes } from './routes/presets.js';
import { registerWorldPackLintRoutes, registerWorldPackSimulateRoutes } from './routes/worldpacks-preview.js';
import { registerWorldPackRoutes } from './routes/worldpacks.js';
import { registerWorldPackEditorRoutes } from './routes/worldpacks-editor.js';
import { registerCopilotRoutes } from './routes/copilot.js';
import { registerSaveStreamRoutes } from './routes/saves-stream.js';
import { registerSaveRoutes } from './routes/saves.js';
import { registerSaveMemoryRoutes } from './routes/saves-memory.js';
import { registerSaveTurnRoutes } from './routes/saves-turns.js';
import { registerSavePromoteRoutes } from './routes/saves-promote.js';
import { registerEventRoutes } from './routes/events.js';
import { registerPluginRoutes } from './routes/plugins.js';
import { registerSavePluginRoutes } from './routes/saves-plugins.js';
import { EngineEventBus } from './plugins/event-bus.js';
import { PluginTaskEpochManager } from './plugins/task-epoch.js';
import { RELEASE_VERSION } from '../shared/version.js';
import { PluginRegistry } from './plugins/plugin-registry.js';
import { PluginManager, PluginManagerError } from './plugins/plugin-manager.js';
import type { PluginHostMode } from '../shared/plugin-types.js';

export const ENGINE_VERSION = `v${RELEASE_VERSION}`;

export interface CreateAppOptions {
  savesDir?: string;
  worldPacksDir?: string;
  presetsDir?: string;
  assetsDir?: string;
  tmpDir?: string;
  personasPath?: string;
  /** 隔离插件目录（不传且自定义 savesDir 时默认禁用真实 plugins/ 自动扫描） */
  pluginsDir?: string;
  pluginDataDir?: string;
  pluginsRegistryPath?: string;
  pluginRuntimeMode?: PluginHostMode;
  aftermathQueue?: AftermathQueueManager;
  coordinator?: SaveMutationCoordinator;
  skipProcessHooks?: boolean;
  /** 显式注入局域网 Web UI 访问口令（隔离测试用；不传时按 env / .env 规则解析） */
  accessToken?: string;
}

export function createAppContext(options: CreateAppOptions = {}) {
  const savesDir = options.savesDir ?? SAVES_DIR;
  const worldPacksDir = options.worldPacksDir ?? WORLDPACKS_DIR;
  const presetsDir = options.presetsDir ?? PRESETS_DIR;
  const assetsDir = options.assetsDir ?? ASSETS_DIR;
  const tmpDir = options.tmpDir ?? TMP_DIR;
  const personasPath = options.personasPath ?? PERSONAS_PATH;
  const queue = options.aftermathQueue ?? aftermathQueue;
  const coordinator = options.coordinator ?? saveMutationCoordinator;
  const hasCustomSavesDir =
    options.savesDir !== undefined && path.resolve(options.savesDir) !== path.resolve(SAVES_DIR);
  const pluginsScanEnabled = options.pluginsDir !== undefined || !hasCustomSavesDir;
  const pluginsDir = pluginsScanEnabled ? (options.pluginsDir ?? PLUGINS_DIR) : null;
  const pluginDataDir =
    options.pluginDataDir ??
    (hasCustomSavesDir ? path.join(savesDir, '.plugin-data') : PLUGIN_DATA_DIR);
  const pluginsRegistryPath =
    options.pluginsRegistryPath ?? path.join(pluginDataDir, '_registry.json');

  if (!options.skipProcessHooks) {
    installProcessHooks();
    pruneOldLogs();
  }

  const app = new Hono();
const dfAllowedOrigins = (process.env.DF_CORS_ORIGIN || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
const dfAccessToken =
  options.accessToken !== undefined
    ? options.accessToken.trim()
    : process.env.DF_ACCESS_TOKEN !== undefined
      ? process.env.DF_ACCESS_TOKEN.trim()
      : hasCustomSavesDir
        ? ''
        : getEnvValue('DF_ACCESS_TOKEN');

app.use(
  '/api/*',
  cors({
    origin: (origin) => {
      if (!origin) return '*';
      if (dfAllowedOrigins.includes('*') || dfAllowedOrigins.includes(origin)) return origin;
      try {
        const u = new URL(origin);
        if (u.hostname === '127.0.0.1' || u.hostname === 'localhost' || u.hostname === '[::1]') {
          return origin;
        }
      } catch {
        // invalid origin header
      }
      return null;
    },
  }),
);

if (dfAccessToken) {
  app.use('/api/*', async (c, next) => {
    if (
      c.req.method === 'OPTIONS' ||
      c.req.path === '/api/health' ||
      c.req.path === '/api/auth/session'
    ) {
      return next();
    }
    if (!isRequestAuthenticated(c, dfAccessToken)) {
      return c.json({ error: 'Unauthorized: missing or invalid DF_ACCESS_TOKEN' }, 401);
    }
    return next();
  });
}

// 统一请求日志：每个 /api 请求记录 方法/路径/状态码/耗时；>=400 记 warn，>=500 记 error，超过慢请求阈值记 warn；
// verbose 档额外记录请求体（已脱敏、截断）与响应大小
app.use('/api/*', async (c, next) => {
  const started = Date.now();
  const url = new URL(c.req.url);
  const isNoise = url.pathname.startsWith('/api/logs');
  const s = getLogSettings();
  let reqBody: string | undefined;
  if (
    !isNoise &&
    !url.pathname.startsWith('/api/auth/') &&
    s.verbosity === 'verbose' &&
    c.req.method !== 'GET' &&
    (c.req.header('content-type') || '').includes('json')
  ) {
    try {
      reqBody = (await c.req.raw.clone().text()).slice(0, 3000);
    } catch {
      /* ignore */
    }
  }
  await next();
  if (isNoise) return;
  const ms = Date.now() - started;
  const status = c.res.status;
  const quiet = /\/aftermath-status$/.test(url.pathname) || url.pathname === '/api/health';
  const slow = ms > s.slowMs;
  const level = status >= 500 ? 'error' : status >= 400 ? 'warn' : slow ? 'warn' : quiet ? 'debug' : 'info';
  writeLog(level, 'server', 'http', `${c.req.method} ${url.pathname}${url.search} → ${status} (${ms}ms)${slow ? ' 慢请求' : ''}`, {
    method: c.req.method,
    path: url.pathname,
    query: url.search || undefined,
    status,
    ms,
    session: c.req.header('x-df-session') || undefined,
    slow: slow || undefined,
    reqBody,
    respBytes: s.verbosity === 'verbose' ? c.res.headers.get('content-length') || undefined : undefined,
  });
});

app.onError((err, c) => {
  const message = err instanceof Error ? err.message : String(err);
  if (err instanceof SaveLifecycleHttpError) {
    return c.json(
      {
        error: message,
        ...(err.code ? { code: err.code } : {}),
        ...(err.currentRevision !== undefined ? { currentRevision: err.currentRevision } : {}),
      },
      err.status,
    );
  }
  if (err instanceof SchemaVersionError) {
    log.error('db.schema_mismatch', message, { filePath: err.filePath, found: err.found, expected: err.expected });
    return c.json({ error: message, code: 'SCHEMA_VERSION_MISMATCH', filePath: err.filePath }, 409);
  }
  if (err instanceof SaveBusyError) {
    return c.json({ error: message, code: 'SAVE_BUSY', operation: err.operation }, 409);
  }
  if (err instanceof RevisionConflictError) {
    return c.json({ error: message, code: 'REVISION_CONFLICT', currentRevision: err.currentRevision }, 409);
  }
  if (err instanceof PluginManagerError) {
    return c.json({ error: message, code: err.code }, err.status);
  }
  if (err instanceof HttpValidationError) {
    return c.json(
      {
        error: message,
        ...(err.code ? { code: err.code } : {}),
        ...(err.issues ? { issues: err.issues } : {}),
      },
      err.status,
    );
  }
  if (err instanceof SettingsValidationError) {
    return c.json({ error: message, code: err.code }, 400);
  }
  if (err instanceof PersonaValidationError) {
    return c.json({ error: message }, 400);
  }
  if (err instanceof PresetImportValidationError) {
    return c.json({ error: message }, 400);
  }
  if (err instanceof SyntaxError) {
    return c.json({ error: '请求体 JSON 格式不正确' }, 400);
  }
  if (/^(Save|WorldPack|Preset|Source preset|Module|Turn) not found\b/i.test(message)) {
    return c.json({ error: message }, 404);
  }
  const requestId = `req_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
  log.error('http.exception', `${c.req.method} ${new URL(c.req.url).pathname} [${requestId}]：${message}`, err);
  return c.json(
    {
      error: '服务器内部错误，请查看系统诊断日志',
      code: 'INTERNAL_SERVER_ERROR',
      requestId,
    },
    500,
  );
});

app.notFound((c) => {
  const p = new URL(c.req.url).pathname;
  if (p.startsWith('/api/')) return c.json({ error: `API route not found: ${c.req.method} ${p}` }, 404);
  return c.text('404 Not Found', 404);
});

registerLogRoutes({ app });
registerAuthRoutes({ app, accessToken: dfAccessToken, formatZodIssues });

const presetEngine = new PresetEngine(presetsDir);
const personaStore = new PersonaStore(personasPath);
const worldPackCache = new Map<string, WorldPackStore>();
const canonRagCache = new Map<string, CanonRagStore | null>();
const saveStoreCache = new Map<string, SaveStore>();

function ensureDirectories(): void {
  fs.mkdirSync(worldPacksDir, { recursive: true });
  fs.mkdirSync(savesDir, { recursive: true });
  fs.mkdirSync(assetsDir, { recursive: true });
  fs.mkdirSync(tmpDir, { recursive: true });
}

function safeWorldPackKey(id: string): string {
  return id.replace(/[^a-zA-Z0-9_\-\u4e00-\u9fa5]/g, '_');
}

function safeSaveKey(id: string): string {
  return id.replace(/[^a-zA-Z0-9_\-]/g, '_');
}

function makeLocalId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
}

function sanitizeAssetScope(raw: string): string {
  const s = raw.replace(/[^a-zA-Z0-9_\-\u4e00-\u9fa5]/g, '_').slice(0, 64);
  return ASSET_SCOPE_RE.test(s) ? s : 'global';
}

function resolveAssetPath(scope: string, file: string): string | null {
  if (!ASSET_SCOPE_RE.test(scope) || !ASSET_FILE_RE.test(file)) return null;
  const fp = path.join(assetsDir, scope, file);
  if (!fp.startsWith(assetsDir)) return null;
  return fp;
}

function assetExt(file: string): string {
  return path.extname(file).slice(1).toLowerCase();
}

function assetMime(file: string): string {
  return ASSET_EXT_MIME[assetExt(file)] || 'application/octet-stream';
}

function normalizeWorldPackEntityInput<T extends WorldPackEntityInput>(raw: T): T {
  const out = { ...raw };
  if ('region' in out) {
    const r = out.region as string | null | undefined;
    out.region = typeof r === 'string' && r.trim() ? r.trim() : undefined;
  }
  if ('physiologyAnchor' in out) {
    const pa = out.physiologyAnchor as string | null | undefined;
    out.physiologyAnchor = typeof pa === 'string' && pa.trim() ? pa.trim() : undefined;
  }
  if ('triggers' in out && (out.triggers as unknown) === null) {
    out.triggers = undefined;
  }
  if ('maxPhase' in out) {
    const mp = out.maxPhase as number | string | null | undefined;
    out.maxPhase = mp === null || mp === '' || mp === undefined ? null : Number(mp);
  }
  return out;
}

function vacuumInto(sourceFile: string, targetFile: string): void {
  fs.mkdirSync(path.dirname(targetFile), { recursive: true });
  if (fs.existsSync(targetFile)) fs.unlinkSync(targetFile);
  const db = new DatabaseSync(sourceFile);
  try {
    db.exec('PRAGMA busy_timeout = 5000');
    db.exec(`VACUUM INTO '${targetFile.replace(/'/g, "''")}'`);
  } finally {
    db.close();
  }
}

async function unlinkWithRetry(fp: string): Promise<void> {
  if (!fs.existsSync(fp)) return;
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      fs.unlinkSync(fp);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if ((code === 'EBUSY' || code === 'EPERM' || code === 'EACCES') && attempt < 5) {
        await new Promise((r) => setTimeout(r, 60));
        continue;
      }
      throw err;
    }
  }
}

function closeWorldPackCaches(id: string): void {
  const safe = safeWorldPackKey(id);
  const wp = worldPackCache.get(safe);
  if (wp) {
    try {
      wp.close();
    } catch {
      // ignore close failure during deletion
    }
    worldPackCache.delete(safe);
  }
  const canon = canonRagCache.get(safe);
  if (canon) {
    try {
      canon.close();
    } catch {
      // ignore close failure during deletion
    }
  }
  canonRagCache.delete(safe);
}

function formatZodIssues(error: z.ZodError): Array<{ path: string; message: string }> {
  return error.issues.map((issue) => ({
    path: issue.path.join('.'),
    message: issue.message,
  }));
}

function listAvailableWorldPackIds(): string[] {
  if (!fs.existsSync(worldPacksDir)) return [];
  return fs
    .readdirSync(worldPacksDir)
    .filter((f) => f.endsWith('.worldpack.sqlite'))
    .map((f) => f.replace(/\.worldpack\.sqlite$/, ''));
}

function listSaveFiles(): string[] {
  if (!fs.existsSync(savesDir)) return [];
  return fs
    .readdirSync(savesDir)
    .filter((f) => f.endsWith('.sqlite'))
    .map((f) => f.replace(/\.sqlite$/, ''));
}

function openWorldPack(id: string): WorldPackStore {
  const safe = safeWorldPackKey(id);
  if (!worldPackCache.has(safe)) {
    const fp = path.join(worldPacksDir, `${safe}.worldpack.sqlite`);
    if (!fs.existsSync(fp)) throw new Error(`WorldPack not found: ${id}`);
    worldPackCache.set(safe, new WorldPackStore(fp));
  }
  return worldPackCache.get(safe)!;
}

/**
 * 仅用于人工手动查参考典籍（绝不介入运行时自动 RAG 生成管线！）
 */
function openOptionalReferenceCanon(worldPackId: string): CanonRagStore | null {
  const safe = safeWorldPackKey(worldPackId);
  if (!canonRagCache.has(safe)) {
    const fp = path.join(worldPacksDir, `${safe}.canon.sqlite`);
    canonRagCache.set(safe, fs.existsSync(fp) ? new CanonRagStore(fp) : null);
  }
  return canonRagCache.get(safe) || null;
}

function openSave(id: string): SaveStore {
  const safe = safeSaveKey(id);
  if (!saveStoreCache.has(safe)) {
    const fp = path.join(savesDir, `${safe}.sqlite`);
    if (!fs.existsSync(fp)) throw new Error(`Save not found: ${id}`);
    saveStoreCache.set(safe, new SaveStore(fp));
  }
  return saveStoreCache.get(safe)!;
}

function closeAndEvictSave(id: string): void {
  const safe = safeSaveKey(id);
  const existing = saveStoreCache.get(safe);
  if (existing) {
    try {
      existing.close();
    } catch {
      // ignore close failure
    }
    saveStoreCache.delete(safe);
  }
}

const eventBus = new EngineEventBus();
const taskEpoch = new PluginTaskEpochManager();
const pluginRegistry = new PluginRegistry({
  pluginsDir,
  pluginDataDir,
  registryPath: pluginsRegistryPath,
  onWarn: (message) => {
    try {
      log.warn('plugins.registry', message);
    } catch {
      // ignore logger failure
    }
  },
});
const lifecycle = new SaveLifecycleService({
  openSave,
  closeAndEvictSave,
  getSavesDir: () => savesDir,
  unlinkWithRetry,
  coordinator,
  aftermathQueue: queue,
  onSaveDeleted: dropUiStateForSave,
  eventBus,
  taskEpoch,
});
const pluginManager = new PluginManager({
  registry: pluginRegistry,
  taskEpoch,
  eventBus,
  openSave,
  listSaveIds: () => listSaveFiles(),
  openWorldPack,
  listWorldPackIds: listAvailableWorldPackIds,
  lifecycle,
  runtimeMode: options.pluginRuntimeMode,
});

function projectCanonicalState(store: SaveStore, wp: WorldPackStore, targetTurnId?: string) {
  const scenarioId = store.getMeta().scenarioId;
  const scoped = filterWorldPackForScenario(
    { meta: wp.getMeta(), entities: wp.listEntities() },
    scenarioId,
  );
  return projectSaveStateWithIdentity({
    saveStore: store,
    meta: scoped.meta,
    allEntities: scoped.entities,
    targetTurnId,
  }).state;
}

function appendAutoResolvedDirectivesAfterUserEdit(params: {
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
}) {
  const { store, wp, headTurnId, prevState, wpMeta, allEntities, charCanonicalizer, worldEntityCanonicalizer, note } =
    params;
  let nextState = params.state;
  const caps = resolveWorldCapabilities(wpMeta);
  if (!caps.directives || (wpMeta.storyDirectives?.length ?? 0) === 0) {
    return { extraEvents: [], state: nextState };
  }
  const postRegion = caps.regions
    ? resolveStickyCurrentRegion({
        currentLocation: nextState.world.location,
        currentWorldRegion: nextState.world.region,
        worldEntities: nextState.worldEntities,
        meta: wpMeta,
        allEntities,
      }).region
    : '';
  const prevRegion =
    prevState && caps.regions
      ? resolveStickyCurrentRegion({
          currentLocation: prevState.world.location,
          currentWorldRegion: prevState.world.region,
          worldEntities: prevState.worldEntities,
          meta: wpMeta,
          allEntities,
        }).region
      : '';
  const extraResolved: Array<{ payload: DomainEventPayload; source: 'user_edit' }> = [];
  for (const d of wpMeta.storyDirectives || []) {
    if (d.lifecycle !== 'until_resolved' || !hasAnyCondition(d.resolvedCondition)) continue;
    if (nextState.directiveStates?.[d.id]?.status === 'resolved') continue;
    const evalArgs = {
      state: nextState,
      currentRegion: postRegion,
      meta: wpMeta,
      allEntities,
      charCanonicalizer,
      worldEntityCanonicalizer,
    };
    const wasActiveBefore = prevState
      ? evaluateConditionSpec(d.condition, {
          state: prevState,
          currentRegion: prevRegion,
          meta: wpMeta,
          allEntities,
          charCanonicalizer,
          worldEntityCanonicalizer,
        }).matched
      : false;
    const isActiveOrFired =
      nextState.directiveStates?.[d.id]?.status === 'fired' ||
      wasActiveBefore ||
      evaluateConditionSpec(d.condition, evalArgs).matched;
    if (isActiveOrFired && evaluateConditionSpec(d.resolvedCondition, evalArgs).matched) {
      extraResolved.push({
        source: 'user_edit',
        payload: {
          type: 'DIRECTIVE_STATE_CHANGED',
          directiveId: d.id,
          status: 'resolved',
          note,
        },
      });
    }
  }
  if (extraResolved.length === 0) {
    return { extraEvents: [], state: nextState };
  }
  const extraEvents = store.appendDomainEvents(headTurnId, extraResolved);
  nextState = projectCanonicalState(store, wp, headTurnId);
  return { extraEvents, state: nextState };
}

function buildSaveDetailResponse(
  store: SaveStore,
  options?: { limit?: number; includeTree?: boolean },
) {
  const meta = store.getMeta();
  const wp = openWorldPack(meta.worldPackId);
  const scopedPack = filterWorldPackForScenario(
    { meta: wp.getMeta(), entities: wp.listEntities() },
    meta.scenarioId,
  );
  const allEntities = scopedPack.entities;
  const projected = projectSaveStateWithIdentity({
    saveStore: store,
    meta: scopedPack.meta,
    allEntities,
    targetTurnId: meta.headTurnId,
  });
  const { state, wpMeta } = projected;
  const lineageIds = store.getLineageTurnIds(meta.headTurnId);
  const totalNodes = lineageIds.length;
  const totalTurns = Math.max(0, totalNodes - 1);
  const limit = options?.limit ?? 30;
  const sliceStart = limit > 0 && totalNodes > limit ? totalNodes - limit : 0;
  const targetIds = lineageIds.slice(sliceStart).map((n) => n.id);
  const turns = store.getTurnsByIds(targetIds);
  const eventsByTurn = store.getTurnEventsBatch(turns.map((t) => t.id));
  const aftermathStatus = lifecycle.getAftermathStatus(meta.id);
  const degradedMemoryTurnIds = store.getDegradedOrMissingMemoryTurnIds(
    meta.headTurnId,
    new Set(aftermathStatus.pendingTurnIds),
  );
  const oldestLoadedTurnIndex = turns.length > 0 ? turns[0].turnIndex : 0;
  const newestLoadedTurnIndex = turns.length > 0 ? turns[turns.length - 1].turnIndex : 0;
  const initSt = store.getInitialState();
  const currentRegion = resolveStickyCurrentRegion({
    currentLocation: state.world.location,
    currentWorldRegion: state.world.region,
    worldEntities: state.worldEntities,
    meta: wpMeta,
    allEntities,
    locationHistory: store.getLineageLocationHistory(meta.headTurnId),
    initialLocation: initSt.world.location,
    initialRegion: initSt.world.region,
  }).region;
  const liveDiag = computeSaveLiveDiagnostics({
    state,
    wpMeta,
    allEntities,
    currentRegion,
  });
  const resolvedPreset = presetEngine.resolveForSave(meta.presetId, {
    worldPackId: meta.worldPackId,
  });
  const resolvedPresetId = resolvedPreset?.preset.id ?? null;
  const presetFallback = resolvedPreset?.fallbackFromPresetId
    ? {
        missingPresetId: resolvedPreset.fallbackFromPresetId,
        resolvedPresetId: resolvedPreset.preset.id,
        resolvedPresetName: resolvedPreset.preset.name,
      }
    : undefined;
  return {
    meta,
    resolvedPresetId,
    ...(presetFallback ? { presetFallback } : {}),
    worldPackMeta: wpMeta,
    worldPackOpenings: wp.listOpenings(),
    worldPackScenarios: wp.listScenarios(),
    hasReferenceCanon: openOptionalReferenceCanon(meta.worldPackId) !== null,
    turns,
    eventsByTurn,
    totalTurns,
    hasMoreBefore: sliceStart > 0,
    hasMoreAfter: false,
    oldestLoadedTurnIndex,
    newestLoadedTurnIndex,
    currentRegion,
    state,
    directiveEvaluations: liveDiag.directiveEvaluations,
    activeModuleIds: liveDiag.activeModuleIds,
    staticEntityKeys: liveDiag.staticEntityKeys,
    uiState: store.getSaveUiState(),
    ...(options?.includeTree ? { tree: store.getAllTurnsTree() } : {}),
    l2Volumes: store.getLineageL2Volumes(meta.headTurnId),
    recentFloorMemories: store.getLineageFloorMemories(meta.headTurnId, 30),
    aftermathStatus,
    degradedMemoryTurnIds,
    attachments: store.listTurnAttachments(),
    pluginStates: (() => {
      const headTurn = store.getTurn(meta.headTurnId);
      return headTurn
        ? store.projectPluginStatesAt(headTurn.id, headTurn.turnIndex, {
            enabledPluginIds: pluginManager.getEnabledPluginIds(),
          })
        : [];
    })(),
  };
}

// ==================== Batch 6C 外置大脑（单向只读陪聊搭子） ====================

const copilotInFlight = new Set<string>();

ensureDirectories();
presetEngine.ensureDefaultPreset();

registerSystemRoutes({
  app,
  engineVersion: ENGINE_VERSION,
  assetsDir,
  listAvailableWorldPackIds,
  openOptionalReferenceCanon,
  sanitizeAssetScope,
  resolveAssetPath,
  assetExt,
  assetMime,
  formatZodIssues,
});

registerPersonaRoutes({ app, personaStore });

// ==================== WorldPacks & Studio CRUD (P3.1 + Batch D) ====================

registerWorldPackRoutes({
  app,
  savesDir,
  worldPacksDir,
  assetsDir,
  tmpDir,
  openSave,
  openWorldPack,
  openOptionalReferenceCanon,
  closeWorldPackCaches,
  listAvailableWorldPackIds,
  lifecycle,
  presetEngine,
  safeWorldPackKey,
  makeLocalId,
  sanitizeAssetScope,
  resolveAssetPath,
  assetExt,
  vacuumInto,
  unlinkWithRetry,
  formatZodIssues,
});

function mergeDraftWorldPackMeta(
  curMeta: WorldPackMeta,
  patch?: Partial<WorldPackMeta>,
): WorldPackMeta {
  return mergeWorldPackMetaPatch(curMeta, patch);
}

registerWorldPackLintRoutes({
  app,
  openWorldPack,
  mergeDraftWorldPackMeta,
  normalizeWorldPackEntityInput,
  isPlainObject,
});

registerWorldPackEditorRoutes({
  app,
  openWorldPack,
  savesDir,
  openSave,
  presetEngine,
  normalizeWorldPackEntityInput,
  formatZodIssues,
});

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

registerWorldPackSimulateRoutes({ app, openWorldPack, openSave, mergeDraftWorldPackMeta, isPlainObject });

registerPresetRoutes({
  app,
  presetEngine,
  savesDir,
  openSave,
  openWorldPack,
  listAvailableWorldPackIds,
  safeWorldPackKey,
  formatZodIssues,
});

// ==================== Saves & Git-like Branches ====================

registerSaveRoutes({
  app,
  savesDir,
  worldPacksDir,
  tmpDir,
  saveStoreCache,
  openSave,
  openWorldPack,
  listAvailableWorldPackIds,
  presetEngine,
  lifecycle,
  projectCanonicalState,
  buildSaveDetailResponse,
  safeSaveKey,
  safeWorldPackKey,
  makeLocalId,
  personaStore,
});

registerCopilotRoutes({
  app,
  openSave,
  openWorldPack,
  presetEngine,
  lifecycle,
  aftermathQueue: queue,
  coordinator,
  copilotInFlight,
});

// ==================== FloorMemory & OpenLoops CRUD (P3.1) ====================

registerSaveMemoryRoutes({ app, openSave, openWorldPack, lifecycle, presetEngine, projectCanonicalState });

registerSaveTurnRoutes({
  app,
  worldPacksDir,
  openSave,
  openWorldPack,
  lifecycle,
  presetEngine,
  projectCanonicalState,
  buildSaveDetailResponse,
  appendAutoResolvedDirectivesAfterUserEdit,
  safeWorldPackKey,
  eventBus,
  taskEpoch,
});

// ==================== Batch D-3: 动态实体与野生 NPC 一键固化升格 ====================

registerSavePromoteRoutes({ app, openWorldPack, lifecycle, projectCanonicalState });

// ==================== Event Toggle ("上帝微调胶囊") ====================

registerSaveStreamRoutes({
  app,
  lifecycle,
  presetEngine,
  openWorldPack,
  pluginManager,
  taskEpoch,
  eventBus,
});

// ==================== v0.16 应用插件系统（18 条静态路由） ====================

registerEventRoutes({ app, eventBus });
registerPluginRoutes({ app, pluginManager, pluginRegistry });
registerSavePluginRoutes({ app, savesDir, openSave, lifecycle, pluginManager, eventBus });

// ==================== Production Static Web Serving ====================

const distWebDir = path.join(PROJECT_ROOT, 'dist', 'web');
if (fs.existsSync(distWebDir)) {
  // 用相对 cwd 的路径，避免从其它目录启动时静态资源 404
  const rel = path.relative(process.cwd(), distWebDir).split(path.sep).join('/') || '.';
  app.use('/*', serveStatic({ root: rel }));
}

const closeAll = () => {
  for (const s of saveStoreCache.values()) {
    try {
      s.close();
    } catch {
      // ignore
    }
  }
  saveStoreCache.clear();
  for (const wp of worldPackCache.values()) {
    try {
      wp.close();
    } catch {
      // ignore
    }
  }
  worldPackCache.clear();
  for (const canon of canonRagCache.values()) {
    if (!canon) continue;
    try {
      canon.close();
    } catch {
      // ignore
    }
  }
  canonRagCache.clear();
  const shutdownPromise = pluginManager.shutdown().catch(() => undefined);
  return shutdownPromise;
};

return {
  app,
  lifecycle,
  presetEngine,
  personaStore,
  eventBus,
  taskEpoch,
  pluginRegistry,
  pluginManager,
  closeAll,
  listAvailableWorldPackIds,
};
}

export function createApp(options: CreateAppOptions = {}): Hono {
  return createAppContext(options).app;
}

export function startServer(options: CreateAppOptions = {}) {
  const { app, listAvailableWorldPackIds } = createAppContext(options);
  const cfg = getEngineConfig();
  const port = cfg.port;
  // 自用引擎：仅监听本机回环，避免局域网内任何人无鉴权访问 /api/settings 与消耗模型额度。
  // 如需局域网访问请显式设置环境变量 DF_HOST。
  const bindHost = process.env.DF_HOST || '127.0.0.1';
  console.log(`🏮 造梦工坊 DreamForge ${ENGINE_VERSION} 引擎启动于 http://${bindHost}:${port}`);
  console.log(`   - 默认管线: 极速两段式 (Pass 0 ${cfg.retrieval.routerProvider} → Pass 2 ${cfg.writer.model} → 串行队列 Pass 3 ${cfg.logic.model})`);
  console.log(`   - 记忆精排: ${cfg.retrieval.memoryRerankMode} | Query改写: ${cfg.retrieval.queryRewriteMode}`);
  const httpServer = serve({ fetch: app.fetch, port, hostname: bindHost });
  httpServer.on('error', (err: Error) => {
    log.error('server.listen_error', `监听端口 ${port} 失败：${err.message}`, err);
    console.error(`监听端口 ${port} 失败：${err.message}（端口可能已被旧进程占用）`);
    process.exit(1);
  });
  log.info('server.start', `造梦工坊引擎启动 port=${port}`, {
    pid: process.pid,
    node: process.version,
    cwd: process.cwd(),
    distWeb: fs.existsSync(path.join(PROJECT_ROOT, 'dist', 'web')),
    logDir: LOG_DIR,
    worldpacks: listAvailableWorldPackIds(),
  });
  return { app, httpServer };
}

const isMainModule =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]).toLowerCase() === path.resolve(fileURLToPath(import.meta.url)).toLowerCase();

if (isMainModule) {
  startServer();
}
