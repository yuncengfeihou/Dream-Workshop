import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import type { Context } from 'hono';
import { cors } from 'hono/cors';
import { streamSSE } from 'hono/streaming';
import { z } from 'zod';
import { computeAgeReport } from '../shared/calendar.js';
import { summarizeStateEffects } from '../shared/state-effects.js';
import { InitialStatePatchSchema, mergeInitialStatePatch } from '../shared/worldpack-initial-state.js';
import { lintWorldPack } from '../shared/worldpack-linter.js';
import {
  WorldPackEntityInputSchema,
  WorldPackEntityPatchSchema,
  WorldPackJsonImportSchema,
  WorldPackMetaPatchSchema,
  WorldPackOpeningInputSchema,
  WorldPackRelationInputSchema,
  TextTransformRuleSchema,
} from '../shared/worldpack-schemas.js';
import { applyTextRules, mergeTextRules } from '../shared/text-rules.js';
import {
  cleanEntityDisplayName,
  hasAnyCondition,
  hasVolatileCondition,
  makeWorldEntityKey,
  resolveWorldCapabilities,
  STATIC_TO_WORLD_ENTITY_KIND,
  WORLD_ENTITY_TO_STATIC_CATEGORY,
} from '../shared/world-capabilities.js';
import {
  buildWorldPackBundleFromTemplate,
  isWorldPackTemplateId,
  WORLDPACK_TEMPLATES,
  type WorldPackTemplateId,
} from '../shared/worldpack-templates.js';
import {
  DomainEventSchema,
  StorySparkSchema,
  type ActionIntent,
  type ActivationPolicy,
  type CharacterLiveState,
  type CopilotMessageRecord,
  type CopilotPersona,
  type CustomModuleLiveState,
  type DirectoryVisibility,
  type DirectiveStateEntry,
  type DirectorMode,
  type DomainEventPayload,
  type EntityTriggers,
  type FloorMemoryRecord,
  type LifeStatus,
  type LiveWorldState,
  type MemoryRerankMode,
  type NarrativeSpec,
  type OpenLoopItem,
  type PipelineNotice,
  type PresetModule,
  type PresetSlot,
  type ProseDrillMode,
  type QueryRewriteMode,
  type ReasoningEffort,
  type RouterProviderKind,
  type SaveMeta,
  type StorySpark,
  type TextTransformRule,
  type TurnInspectSnapshot,
  type WorldEntityKind,
  type WorldEntityLiveState,
  type WorldEntityStatus,
  type WorldPackEntity,
  type WorldPackMeta,
  type WorldPackOpening,
  type WorldPackRelation,
  type WorldPackSimulateEntityResult,
  type WorldPackSimulateRequest,
  type WorldPackSimulateResponse,
} from '../shared/types.js';
import {
  ASSETS_DIR,
  getEngineConfig,
  getGlobalTextRules,
  getMaskedModelsSummary,
  PRESETS_DIR,
  probeModelConnectivity,
  PROJECT_ROOT,
  SAVES_DIR,
  TMP_DIR,
  updateEngineSettings,
  updateRetrievalConfig,
  WORLDPACKS_DIR,
  type EngineRetrievalConfig,
  type ModelEndpointKey,
  type ModelEndpointPatch,
} from './config.js';
import {
  ASSET_EXT_MIME,
  ASSET_FILE_RE,
  ASSET_MAX_BYTES,
  ASSET_MIME_EXT,
  ASSET_SCOPE_RE,
  type SaveUiStatePatch,
} from '../shared/ui-state.js';
import { dropUiStateForSave, dropUiStateForWorldPack, patchUiState, readUiState } from './ui-state.js';
import { CanonRagStore } from './db/canon-rag.js';
import { RevisionConflictError, SaveStore } from './db/save-store.js';
import { SchemaVersionError } from './db/schema-version.js';
import { mergeWorldPackMetaPatch, WorldPackStore } from './db/worldpack.js';
import { aftermathQueue, type AftermathQueueManager } from './engine/aftermath-queue.js';
import {
  evaluateActiveCustomModules,
  evaluateConditionSpec,
  evaluateStoryDirectives,
} from './engine/context/condition-evaluator.js';
import {
  evaluateAutoEntityActivation,
  evaluateEntityAccess,
  normalizeRegionName,
} from './engine/context/entity-gate.js';
import { renderConstantLore } from './engine/context/entity-renderer.js';
import { buildSharedContextFrame } from './engine/context/context-frame.js';
import { resolveEffectiveNarrativeCadence } from './engine/context/story-director.js';
import { computeSaveLiveDiagnostics } from './engine/context/live-diagnostics.js';
import {
  validateAndNormalizeActionIntent,
  validateUserStateEventsAgainstMeta,
} from './engine/context/user-state-validation.js';
import { runCopilotTurn } from './engine/copilot-chat.js';
import { EntityCanonicalizer, WorldEntityCanonicalizer } from './engine/entity-canonicalizer.js';
import {
  SaveBusyError,
  saveMutationCoordinator,
  type SaveMutationCoordinator,
  TurnAbortedError,
} from './engine/orchestrator.js';
import { buildLiveScopedDirectory, resolveCurrentRegion, resolveStickyCurrentRegion } from './engine/pass0-compiler.js';
import { selectActiveOpenLoops } from '../shared/open-loops.js';
import { callAnthropicJson } from './llm/anthropic.js';
import { buildPass2WriterRulesText } from './engine/pass2-writer.js';
import {
  parseManualStateInstruction,
  rebuildL2VolumeById,
  repairProseWithCritic,
  resyncTurnAftermath,
} from './engine/pass3-aftermath.js';
import { SaveLifecycleHttpError, SaveLifecycleService } from './engine/save-lifecycle.js';
import { embedSingle, getLastEmbeddingError } from './llm/embedding.js';
import { estimateTokens } from './llm/retrieval.js';
import { buildDiagnosticReport } from './diagnostics.js';
import {
  clearLogs,
  exportLogsJsonl,
  exportLogsText,
  formatEntryText,
  getLogSettings,
  installProcessHooks,
  LEVELS,
  listLogFiles,
  log,
  LOG_DIR,
  pruneOldLogs,
  queryLogs,
  resetLogSettings,
  statsLogs,
  updateLogSettings,
  writeClientLogs,
  writeLog,
  type LogLevel,
  type LogSettings,
  type LogSource,
  type QueryOptions,
  type TextDetail,
} from './logger.js';
import {
  buildDefaultNativePreset,
  isMainPresetSlot,
  PRESET_SCHEMA_VERSION,
  PresetEngine,
  PresetImportValidationError,
} from './preset/preset-engine.js';

export const ENGINE_VERSION = 'v0.10.0';

export interface CreateAppOptions {
  savesDir?: string;
  worldPacksDir?: string;
  presetsDir?: string;
  assetsDir?: string;
  tmpDir?: string;
  aftermathQueue?: AftermathQueueManager;
  coordinator?: SaveMutationCoordinator;
  skipProcessHooks?: boolean;
}

export function createAppContext(options: CreateAppOptions = {}) {
  const savesDir = options.savesDir ?? SAVES_DIR;
  const worldPacksDir = options.worldPacksDir ?? WORLDPACKS_DIR;
  const presetsDir = options.presetsDir ?? PRESETS_DIR;
  const assetsDir = options.assetsDir ?? ASSETS_DIR;
  const tmpDir = options.tmpDir ?? TMP_DIR;
  const queue = options.aftermathQueue ?? aftermathQueue;
  const coordinator = options.coordinator ?? saveMutationCoordinator;

  if (!options.skipProcessHooks) {
    installProcessHooks();
    pruneOldLogs();
  }

  const app = new Hono();
const dfAllowedOrigins = (process.env.DF_CORS_ORIGIN || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
const dfAccessToken = (process.env.DF_ACCESS_TOKEN || '').trim();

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
  const expectedBuf = Buffer.from(`Bearer ${dfAccessToken}`, 'utf8');
  app.use('/api/*', async (c, next) => {
    if (c.req.method === 'OPTIONS' || c.req.path === '/api/health') {
      return next();
    }
    const authHeader = c.req.header('authorization') || '';
    const gotBuf = Buffer.from(authHeader, 'utf8');
    if (gotBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(gotBuf, expectedBuf)) {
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
  const status = /not found/i.test(message) ? 404 : 400;
  log.error('http.exception', `${c.req.method} ${new URL(c.req.url).pathname}：${message}`, err);
  return c.json({ error: message }, status);
});

app.notFound((c) => {
  const p = new URL(c.req.url).pathname;
  if (p.startsWith('/api/')) return c.json({ error: `API route not found: ${c.req.method} ${p}` }, 404);
  return c.text('404 Not Found', 404);
});

// ==================== Logging API（前端上报 / 查询 / 设置 / 导出 / 清理 / 诊断） ====================

function parseLogQuery(q: Record<string, string>): QueryOptions {
  const levels = (q.levels || '')
    .split(',')
    .map((s) => s.trim())
    .filter((s): s is LogLevel => (LEVELS as string[]).includes(s));
  let since: string | number | undefined = q.since || undefined;
  if (q.sinceMinutes && Number(q.sinceMinutes) > 0) since = Date.now() - Number(q.sinceMinutes) * 60_000;
  return {
    lines: q.lines ? Number(q.lines) : undefined,
    levels: levels.length ? levels : undefined,
    minLevel: (LEVELS as string[]).includes(q.level) ? (q.level as LogLevel) : undefined,
    src: q.src === 'server' || q.src === 'client' ? (q.src as LogSource) : undefined,
    category: q.category || undefined,
    event: q.event || undefined,
    q: q.q || undefined,
    since,
    until: q.until || undefined,
    file: q.file || undefined,
    maxFiles: q.maxFiles ? Number(q.maxFiles) : undefined,
  };
}

function exportStamp(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

app.post('/api/logs/client', async (c) => {
  const body = await c.req.json().catch(() => null);
  const n = writeClientLogs((body as { entries?: unknown } | null)?.entries);
  return c.json({ ok: true, written: n });
});

app.get('/api/logs/settings', (c) => c.json({ settings: getLogSettings() }));

app.patch('/api/logs/settings', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as Partial<LogSettings>;
  const next = updateLogSettings(body);
  pruneOldLogs();
  return c.json({ settings: next });
});

app.post('/api/logs/settings/reset', (c) => c.json({ settings: resetLogSettings() }));

app.get('/api/logs/files', (c) => c.json({ dir: LOG_DIR, files: listLogFiles() }));

app.get('/api/logs/stats', (c) => {
  const q = c.req.query();
  const since = q.sinceMinutes && Number(q.sinceMinutes) > 0 ? Date.now() - Number(q.sinceMinutes) * 60_000 : q.since;
  return c.json(statsLogs({ since, maxFiles: q.maxFiles ? Number(q.maxFiles) : undefined }));
});

app.get('/api/logs/tail', (c) => {
  const q = c.req.query();
  const opts = parseLogQuery(q);
  const { entries, truncated } = queryLogs({ lines: 200, ...opts });
  if (q.format === 'text') {
    const detail = (['none', 'brief', 'full'] as const).includes(q.detail as TextDetail) ? (q.detail as TextDetail) : 'brief';
    return c.text(entries.map((e) => formatEntryText(e, detail)).join('\n'));
  }
  return c.json({ dir: LOG_DIR, count: entries.length, truncated, entries });
});

app.get('/api/logs/export', (c) => {
  const q = c.req.query();
  const opts = parseLogQuery(q);
  const fmt = q.format === 'jsonl' ? 'jsonl' : 'txt';
  const detail = (['none', 'brief', 'full'] as const).includes(q.detail as TextDetail) ? (q.detail as TextDetail) : 'brief';
  const body =
    fmt === 'jsonl'
      ? exportLogsJsonl(opts)
      : exportLogsText(opts, detail, q.withDiagnostic === '1' ? buildDiagnosticReport() : undefined);
  return new Response(body, {
    headers: {
      'content-type': fmt === 'jsonl' ? 'application/x-ndjson; charset=utf-8' : 'text/plain; charset=utf-8',
      'content-disposition': `attachment; filename="dreamforge-logs-${exportStamp()}.${fmt === 'jsonl' ? 'jsonl' : 'txt'}"`,
      'cache-control': 'no-store',
    },
  });
});

app.get('/api/logs/diagnostic', (c) => {
  const text = buildDiagnosticReport();
  if (c.req.query('download') === '1') {
    return new Response(text, {
      headers: {
        'content-type': 'text/plain; charset=utf-8',
        'content-disposition': `attachment; filename="dreamforge-diagnostic-${exportStamp()}.txt"`,
      },
    });
  }
  return c.text(text);
});

app.delete('/api/logs', (c) => {
  const q = c.req.query();
  const res = clearLogs({
    file: q.file || undefined,
    olderThanDays: q.olderThanDays !== undefined && q.olderThanDays !== '' ? Number(q.olderThanDays) : undefined,
  });
  return c.json({ ok: true, ...res });
});

const presetEngine = new PresetEngine(presetsDir);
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

function alignInitialStateWithMeta(
  initialState: LiveWorldState,
  meta: WorldPackMeta,
): LiveWorldState {
  const prevProt = initialState.protagonist.name;
  const nextProt = meta.protagonistName?.trim();
  if (nextProt && nextProt !== prevProt) {
    initialState.protagonist = { ...initialState.protagonist, name: nextProt };
    if (initialState.worldEntities) {
      for (const we of Object.values(initialState.worldEntities)) {
        if (we.owner === prevProt) we.owner = nextProt;
      }
    }
  }
  const nextPhaseName = meta.phaseNames?.[initialState.world.phase]?.trim();
  if (nextPhaseName) {
    initialState.world = { ...initialState.world, phaseName: nextPhaseName };
  }
  return initialState;
}

type WorldPackEntityInput = Omit<Partial<WorldPackEntity>, 'region' | 'triggers' | 'maxPhase' | 'physiologyAnchor'> & {
  region?: string | null;
  triggers?: EntityTriggers | null;
  maxPhase?: number | string | null;
  physiologyAnchor?: string | null;
};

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

function sanitizeWorkTags(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const clean = item.trim().slice(0, 20);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= 20) break;
  }
  return out;
}

function listAvailableWorldPackIds(): string[] {
  if (!fs.existsSync(worldPacksDir)) return [];
  return fs
    .readdirSync(worldPacksDir)
    .filter((f) => f.endsWith('.worldpack.sqlite'))
    .map((f) => f.replace(/\.worldpack\.sqlite$/, ''));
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

const lifecycle = new SaveLifecycleService({
  openSave,
  closeAndEvictSave,
  getSavesDir: () => savesDir,
  unlinkWithRetry,
  coordinator,
  aftermathQueue: queue,
  onSaveDeleted: dropUiStateForSave,
});

function projectCanonicalState(store: SaveStore, wp: WorldPackStore, targetTurnId?: string) {
  return store.projectStateAt(targetTurnId, {
    meta: wp.getMeta(),
    allEntities: wp.listEntities(),
  });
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
  const wpMeta = wp.getMeta();
  const allEntities = wp.listEntities();
  const lineageIds = store.getLineageTurnIds(meta.headTurnId);
  const totalNodes = lineageIds.length;
  const totalTurns = Math.max(0, totalNodes - 1);
  const limit = options?.limit ?? 30;
  const sliceStart = limit > 0 && totalNodes > limit ? totalNodes - limit : 0;
  const targetIds = lineageIds.slice(sliceStart).map((n) => n.id);
  const turns = store.getTurnsByIds(targetIds);
  const state = projectCanonicalState(store, wp, meta.headTurnId);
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
  return {
    meta,
    worldPackMeta: wpMeta,
    worldPackOpenings: wp.listOpenings(),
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
  };
}

// ==================== Batch 6C 外置大脑（单向只读陪聊搭子） ====================

const copilotInFlight = new Set<string>();

function registerCopilotStreamDone(
  saveId: string,
  controller: AbortController,
): { finish: () => void; unregister: () => void } {
  let resolveDone!: () => void;
  const done = new Promise<void>((resolve) => {
    resolveDone = resolve;
  });
  const unregister = coordinator.registerCopilotAbort(saveId, controller, done);
  return {
    finish: () => {
      resolveDone();
      unregister();
    },
    unregister,
  };
}

function readCopilotPersona(raw: unknown): CopilotPersona {
  return raw === 'archivist' ? 'archivist' : 'companion';
}

function readCopilotQuestion(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim().slice(0, 4000) : '';
}

interface CopilotSseParams {
  saveId: string;
  topicId: string;
  question: string;
  history: CopilotMessageRecord[];
  persona: CopilotPersona;
  unlockHiddenLore: boolean;
  deepPass0: boolean;
  expectedRevision?: number;
  userMessage?: CopilotMessageRecord | null;
  beforeStream?: (ctx: {
    store: SaveStore;
    meta: SaveMeta;
  }) => {
    question?: string;
    history?: CopilotMessageRecord[];
    expectedRevision?: number;
    userMessage?: CopilotMessageRecord | null;
  } | void;
}

async function respondCopilotSse(c: Context, params: CopilotSseParams): Promise<Response> {
  const inFlightKey = `${params.saveId}::${params.topicId}`;
  if (copilotInFlight.has(inFlightKey)) {
    return c.json({ error: '该话题正在生成回复，请稍候或先中止上一条' }, 409);
  }
  copilotInFlight.add(inFlightKey);
  const abortController = new AbortController();
  const streamEntry = registerCopilotStreamDone(params.saveId, abortController);
  let streamStarted = false;
  try {
    const store = openSave(params.saveId);
    const meta = store.getMeta();
    const wp = openWorldPack(meta.worldPackId);
    const prepared = params.beforeStream?.({ store, meta }) || {};
    const effectiveQuestion = prepared.question ?? params.question;
    const effectiveHistory = prepared.history ?? params.history;
    const effectiveExpectedRevision = prepared.expectedRevision ?? params.expectedRevision;
    const effectiveUserMessage =
      prepared.userMessage !== undefined ? prepared.userMessage : params.userMessage;

    return await streamSSE(c, async (stream) => {
      streamStarted = true;
      try {
        const abortRun = () => abortController.abort();
        if (c.req.raw.signal.aborted) abortRun();
        else c.req.raw.signal.addEventListener('abort', abortRun, { once: true });
        stream.onAbort(abortRun);

        let lastWrite: Promise<unknown> = Promise.resolve();
        const emit = (event: string, data: unknown): void => {
          if (abortController.signal.aborted) return;
          lastWrite = stream.writeSSE({ event, data: JSON.stringify(data) }).catch(() => undefined);
        };

        if (effectiveUserMessage) emit('user', { message: effectiveUserMessage });
        try {
          const result = await runCopilotTurn({
            saveStore: store,
            worldPack: wp,
            presetEngine,
            topicId: params.topicId,
            question: effectiveQuestion,
            history: effectiveHistory,
            persona: params.persona,
            unlockHiddenLore: params.unlockHiddenLore,
            deepPass0: params.deepPass0,
            expectedRevision: effectiveExpectedRevision,
            signal: abortController.signal,
            coordinator,
            aftermathQueue: queue,
            onStatus: (stage) => emit('status', { stage }),
            onThinkingDelta: (text) => emit('thinking_delta', { text }),
            onDelta: (text) => emit('delta', { text }),
            onUsage: (usage, phase) => emit('usage', { ...usage, phase }),
          });
          emit('done', { message: result.assistantMessage, topic: result.topic });
          await lastWrite;
        } catch (err) {
          if (abortController.signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
            log.info('copilot.aborted', `外置大脑已中止 save=${params.saveId} topic=${params.topicId}`);
            return;
          }
          const message = err instanceof Error ? err.message : String(err);
          const errorMessage =
            (err as { copilotMessage?: CopilotMessageRecord | null }).copilotMessage || null;
          const isRevisionConflict = err instanceof RevisionConflictError;
          log.error('copilot.failed', `外置大脑回复失败 save=${params.saveId} topic=${params.topicId}：${message}`);
          emit('error', {
            message,
            errorMessage,
            ...(isRevisionConflict
              ? { code: 'REVISION_CONFLICT', currentRevision: err.currentRevision }
              : {}),
          });
          await lastWrite;
        }
      } finally {
        streamEntry.finish();
        copilotInFlight.delete(inFlightKey);
      }
    });
  } catch (err) {
    if (!streamStarted) {
      streamEntry.finish();
      copilotInFlight.delete(inFlightKey);
    }
    throw err;
  }
}

ensureDirectories();
presetEngine.ensureDefaultPreset();

// ==================== Health & Models Info ====================

app.get('/api/health', (c) => {
  const cfg = getEngineConfig();
  return c.json({
    ok: true,
    engine: `造梦工坊 DreamForge ${ENGINE_VERSION}`,
    defaultPipeline: 'turbo_two_pass',
    runtimeCanonRag: false,
    retrieval: cfg.retrieval,
    models: {
      writer: {
        model: cfg.writer.model,
        ...(cfg.writer.effort ? { effort: cfg.writer.effort } : {}),
        configured: Boolean(cfg.writer.apiKey),
      },
      logic: { model: cfg.logic.model, effort: cfg.logic.effort, fastEffort: cfg.logic.fastEffort, configured: Boolean(cfg.logic.apiKey) },
      fastRewrite: { model: cfg.fastRewrite.model, configured: Boolean(cfg.fastRewrite.apiKey) },
      jev: { model: cfg.jev.model, configured: Boolean(cfg.jev.apiKey) },
      embedding: { model: cfg.embedding.model, configured: Boolean(cfg.embedding.apiKey) },
      rerank: { model: cfg.rerank.model, configured: Boolean(cfg.rerank.apiKey) },
    },
  });
});

app.get('/api/settings', (c) => {
  const cfg = getEngineConfig();
  return c.json({
    engine: `造梦工坊 DreamForge ${ENGINE_VERSION}`,
    retrieval: cfg.retrieval,
    models: getMaskedModelsSummary(),
    globalTextRules: getGlobalTextRules(),
  });
});

function validateRetrievalPatch(raw: unknown): string | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return '检索配置必须是有效的 JSON 对象';
  }
  const patch = raw as Record<string, unknown>;
  for (const key of ['enableGraphPpr', 'enableAgenticEscapeHatch']) {
    if (patch[key] !== undefined && typeof patch[key] !== 'boolean') {
      return '检索布尔开关必须是 boolean';
    }
  }
  return null;
}

app.patch('/api/settings', async (c) => {
  const rawBody = await c.req.json().catch(() => null);
  if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
    return c.json({ error: '请求体必须是有效的 JSON 对象' }, 400);
  }
  const body = rawBody as {
    retrieval?: Partial<EngineRetrievalConfig>;
    logicEffort?: ReasoningEffort;
    logicFastEffort?: ReasoningEffort;
    models?: Partial<Record<ModelEndpointKey, ModelEndpointPatch>>;
    globalTextRules?: unknown;
  };
  if (body.retrieval !== undefined) {
    const retrievalError = validateRetrievalPatch(body.retrieval);
    if (retrievalError) return c.json({ error: retrievalError }, 400);
  }
  let validatedRules: TextTransformRule[] | undefined;
  if (body.globalTextRules !== undefined) {
    const parsedRules = z.array(TextTransformRuleSchema).safeParse(body.globalTextRules);
    if (!parsedRules.success) {
      return c.json(
        {
          error: '全局文本规则格式不正确',
          issues: formatZodIssues(parsedRules.error),
        },
        400,
      );
    }
    validatedRules = parsedRules.data;
  }
  const updated = updateEngineSettings(
    {
      retrieval: body.retrieval,
      logicEffort: body.logicEffort,
      logicFastEffort: body.logicFastEffort,
      models: body.models,
      globalTextRules: validatedRules,
    },
    true,
  );
  return c.json({
    engine: `造梦工坊 DreamForge ${ENGINE_VERSION}`,
    retrieval: updated.retrieval,
    models: getMaskedModelsSummary(),
    globalTextRules: updated.globalTextRules,
  });
});

app.post('/api/settings/test-models', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    target?: 'all' | ModelEndpointKey;
  };
  const results = await probeModelConnectivity(body.target || 'all');
  return c.json({ results, testedAt: Date.now() });
});

app.get('/api/settings/retrieval', (c) => {
  return c.json({ retrieval: getEngineConfig().retrieval });
});

app.patch('/api/settings/retrieval', async (c) => {
  const rawBody = await c.req.json().catch(() => null);
  const validationError = validateRetrievalPatch(rawBody);
  if (validationError) return c.json({ error: validationError }, 400);
  const body = rawBody as Partial<EngineRetrievalConfig>;
  const updated = updateRetrievalConfig(body, true);
  return c.json({ retrieval: updated });
});

// ==================== Server-side UI State & Local Assets ====================

app.get('/api/ui-state', (c) => {
  return c.json(readUiState());
});

app.put('/api/ui-state', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  return c.json(patchUiState(body));
});

app.get('/api/assets/:scope/:file', (c) => {
  const scope = c.req.param('scope');
  const file = c.req.param('file');
  const fp = resolveAssetPath(scope, file);
  if (!fp || !fs.existsSync(fp)) return c.json({ error: 'Asset not found' }, 404);
  const buf = fs.readFileSync(fp);
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
  return c.body(ab, 200, {
    'content-type': assetMime(file),
    'content-length': String(buf.byteLength),
    'cache-control': 'public, max-age=31536000, immutable',
    'x-content-type-options': 'nosniff',
  });
});

app.post('/api/assets/:scope', async (c) => {
  const scope = sanitizeAssetScope(c.req.param('scope'));
  const contentLength = Number(c.req.header('content-length') || 0);
  if (contentLength > ASSET_MAX_BYTES + 1024 * 1024) {
    return c.json({ error: `图片超过上限 ${Math.floor(ASSET_MAX_BYTES / 1024 / 1024)}MB` }, 413);
  }
  const form = await c.req.formData().catch(() => null);
  const file = form?.get('file');
  if (!file || typeof file === 'string' || typeof (file as File).arrayBuffer !== 'function') {
    return c.json({ error: '请以 multipart/form-data 上传 file 字段' }, 400);
  }
  const blob = file as File;
  if (blob.size <= 0) return c.json({ error: '文件为空' }, 400);
  if (blob.size > ASSET_MAX_BYTES) {
    return c.json({ error: `图片超过上限 ${Math.floor(ASSET_MAX_BYTES / 1024 / 1024)}MB` }, 413);
  }
  const extFromMime = ASSET_MIME_EXT[blob.type];
  const extFromName = assetExt(blob.name || '');
  const ext = extFromMime || (ASSET_EXT_MIME[extFromName] ? extFromName : '');
  if (!ext) {
    return c.json({ error: '仅支持 png / jpg / webp / avif / gif 图片' }, 400);
  }
  const name = `img_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}.${ext}`;
  const dir = path.join(assetsDir, scope);
  fs.mkdirSync(dir, { recursive: true });
  const fp = path.join(dir, name);
  fs.writeFileSync(fp, Buffer.from(await blob.arrayBuffer()));
  return c.json({ asset: { id: `${scope}/${name}`, url: `/api/assets/${scope}/${name}`, size: blob.size, mime: assetMime(name) } });
});

app.delete('/api/assets/:scope/:file', (c) => {
  const scope = c.req.param('scope');
  const file = c.req.param('file');
  const fp = resolveAssetPath(scope, file);
  if (!fp) return c.json({ error: 'Invalid asset id' }, 400);
  if (!fs.existsSync(fp)) return c.json({ ok: true });
  fs.unlinkSync(fp);
  return c.json({ ok: true });
});

// ==================== WorldPacks & Studio CRUD (P3.1 + Batch D) ====================

app.get('/api/worldpacks/templates', (c) => {
  return c.json({ templates: WORLDPACK_TEMPLATES });
});

app.post('/api/worldpacks', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    templateId?: WorldPackTemplateId;
    title?: string;
    subtitle?: string;
    genre?: string;
    tags?: string[];
    protagonistName?: string;
  };
  const id = makeLocalId('wp');
  const templateId: WorldPackTemplateId = isWorldPackTemplateId(body.templateId)
    ? body.templateId
    : 'blank';
  const bundle = buildWorldPackBundleFromTemplate({
    templateId,
    id,
    title: String(body.title || ''),
    subtitle: String(body.subtitle || ''),
    genre: String(body.genre || ''),
    tags: Array.isArray(body.tags) ? sanitizeWorkTags(body.tags) : undefined,
    protagonistName: String(body.protagonistName || ''),
  });
  const fp = path.join(worldPacksDir, `${id}.worldpack.sqlite`);
  const store = new WorldPackStore(fp);
  try {
    store.writeBundle({
      meta: bundle.meta,
      initialState: bundle.initialState,
      openings: bundle.openings,
      entities: bundle.entities,
      relations: bundle.relations,
    });
  } finally {
    store.close();
  }
  return c.json({ id, meta: bundle.meta, templateId }, 201);
});

app.delete('/api/worldpacks/:id', async (c) => {
  const id = safeWorldPackKey(c.req.param('id'));
  const deletedSaveIds: string[] = [];
  if (fs.existsSync(savesDir)) {
    for (const f of fs.readdirSync(savesDir).filter((x) => x.endsWith('.sqlite'))) {
      const saveId = f.replace(/\.sqlite$/, '');
      try {
        const meta = openSave(saveId).getMeta();
        if (meta.worldPackId === id || safeWorldPackKey(meta.worldPackId) === id) {
          deletedSaveIds.push(saveId);
        }
      } catch {
        // ignore unreadable save during cascade lookup
      }
    }
  }
  for (const saveId of deletedSaveIds) {
    await lifecycle.deleteSaveCompletely(saveId);
  }
  closeWorldPackCaches(id);
  for (const ext of [
    '.worldpack.sqlite',
    '.worldpack.sqlite-wal',
    '.worldpack.sqlite-shm',
    '.canon.sqlite',
    '.canon.sqlite-wal',
    '.canon.sqlite-shm',
  ]) {
    await unlinkWithRetry(path.join(worldPacksDir, `${id}${ext}`));
  }
  const assetDir = path.join(assetsDir, sanitizeAssetScope(id));
  if (fs.existsSync(assetDir)) {
    try {
      fs.rmSync(assetDir, { recursive: true, force: true });
    } catch {
      // ignore non-fatal asset dir cleanup failure
    }
  }
  dropUiStateForWorldPack(id);
  return c.json({ ok: true, deletedSaveIds });
});

app.get('/api/worldpacks/:id/export-json', (c) => {
  const id = safeWorldPackKey(c.req.param('id'));
  const wp = openWorldPack(id);
  const payload = {
    format: 'dreamforge-worldpack-json',
    version: 2,
    exportedAt: Date.now(),
    meta: wp.getMeta(),
    initialState: wp.getInitialState(),
    openings: wp.listOpenings(),
    entities: wp.listEntities(),
    relations: wp.listRelations(),
  };
  const safeAscii = id.replace(/[^a-zA-Z0-9_-]/g, '_') || 'worldpack';
  const utf8Name = encodeURIComponent(payload.meta.title || safeAscii);
  return c.body(JSON.stringify(payload, null, 2), 200, {
    'content-type': 'application/json; charset=utf-8',
    'content-disposition': `attachment; filename="${safeAscii}.worldpack.json"; filename*=UTF-8''${utf8Name}.worldpack.json`,
    'cache-control': 'no-store',
  });
});

function sanitizeJsonAssetRefInScope(raw: unknown, expectedScope: string): string | undefined {
  if (!expectedScope || typeof raw !== 'string') return undefined;
  const value = raw.trim();
  if (!value || value.includes('\\')) return undefined;
  const parts = value.split('/');
  if (parts.length !== 2) return undefined;
  const [scope, file] = parts;
  if (scope !== expectedScope || !ASSET_FILE_RE.test(file) || !ASSET_EXT_MIME[assetExt(file)]) {
    return undefined;
  }
  const fp = resolveAssetPath(scope, file);
  if (!fp || !fs.existsSync(fp)) return undefined;
  return `${scope}/${file}`;
}

function cloneJsonAssetRefToScope(raw: string, targetScope: string): string | undefined {
  const parts = raw.split('/');
  if (parts.length !== 2) return undefined;
  const [oldScope, file] = parts;
  const srcFp = resolveAssetPath(oldScope, file);
  if (!srcFp || !fs.existsSync(srcFp)) return undefined;
  if (oldScope === targetScope) return raw;
  const dstFp = resolveAssetPath(targetScope, file);
  if (!dstFp) return undefined;
  fs.mkdirSync(path.dirname(dstFp), { recursive: true });
  fs.copyFileSync(srcFp, dstFp);
  return `${targetScope}/${file}`;
}

app.post('/api/worldpacks/import-json', async (c) => {
  const rawBody = await c.req.json().catch(() => null);
  const parsed = WorldPackJsonImportSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json(
      {
        error: 'WorldPack JSON 格式不正确',
        issues: formatZodIssues(parsed.error),
      },
      400,
    );
  }

  const data = parsed.data;
  const requestedId = data.meta.id?.trim() || '';
  const sourceScope = requestedId ? sanitizeAssetScope(requestedId) : '';
  const baseId = safeWorldPackKey(requestedId) || makeLocalId('wp');
  let id = baseId;
  while (fs.existsSync(path.join(worldPacksDir, `${id}.worldpack.sqlite`))) {
    id = `${baseId}_import_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`;
  }

  const uiConfig = data.meta.uiConfig ? structuredClone(data.meta.uiConfig) : undefined;
  if (uiConfig) {
    const cover = sanitizeJsonAssetRefInScope(uiConfig.coverAsset, sourceScope);
    if (cover) uiConfig.coverAsset = cover;
    else delete uiConfig.coverAsset;
    const ambient = sanitizeJsonAssetRefInScope(uiConfig.ambientAsset, sourceScope);
    if (ambient) uiConfig.ambientAsset = ambient;
    else delete uiConfig.ambientAsset;
    if (uiConfig.regionAssets) {
      const regionAssets: Record<string, string> = {};
      for (const [region, asset] of Object.entries(uiConfig.regionAssets)) {
        const valid = sanitizeJsonAssetRefInScope(asset, sourceScope);
        if (valid) regionAssets[region] = valid;
      }
      if (Object.keys(regionAssets).length > 0) uiConfig.regionAssets = regionAssets;
      else delete uiConfig.regionAssets;
    }
  }

  const meta: WorldPackMeta = {
    ...data.meta,
    id,
    schemaVersion: 3,
    createdAt: Date.now(),
    ...(uiConfig ? { uiConfig } : {}),
  };
  const initialState = alignInitialStateWithMeta(structuredClone(data.initialState), meta);
  const entities: WorldPackEntity[] = data.entities.map((entity) => ({
    ...entity,
    constant: entity.constant ?? entity.activationPolicy === 'always',
    region: entity.region?.trim() || undefined,
    triggers: entity.triggers ?? undefined,
    physiologyAnchor: entity.physiologyAnchor?.trim() || undefined,
  }));
  const openings: WorldPackOpening[] = data.openings.map((opening) => ({
    ...opening,
    initialLocation: opening.initialLocation?.trim() || undefined,
    initialWeather: opening.initialWeather?.trim() || undefined,
  }));
  const report = lintWorldPack({
    meta,
    initialState,
    entities,
    relations: data.relations,
    openings,
  });
  if (!report.ok) {
    return c.json(
      {
        error: `WorldPack 未通过契约体检：${report.errors.map((issue) => issue.message).join('；')}`,
        issues: report.errors.map((issue) => ({ path: issue.targetId, message: issue.message })),
        report,
      },
      400,
    );
  }

  const targetScope = sanitizeAssetScope(id);
  if (meta.uiConfig && sourceScope && targetScope !== sourceScope) {
    if (meta.uiConfig.coverAsset) {
      const cloned = cloneJsonAssetRefToScope(meta.uiConfig.coverAsset, targetScope);
      if (cloned) meta.uiConfig.coverAsset = cloned;
      else delete meta.uiConfig.coverAsset;
    }
    if (meta.uiConfig.ambientAsset) {
      const cloned = cloneJsonAssetRefToScope(meta.uiConfig.ambientAsset, targetScope);
      if (cloned) meta.uiConfig.ambientAsset = cloned;
      else delete meta.uiConfig.ambientAsset;
    }
    if (meta.uiConfig.regionAssets) {
      const clonedRegions: Record<string, string> = {};
      for (const [region, asset] of Object.entries(meta.uiConfig.regionAssets)) {
        const cloned = cloneJsonAssetRefToScope(asset, targetScope);
        if (cloned) clonedRegions[region] = cloned;
      }
      if (Object.keys(clonedRegions).length > 0) meta.uiConfig.regionAssets = clonedRegions;
      else delete meta.uiConfig.regionAssets;
    }
  }

  const temp = path.join(tmpDir, `import-json-${Date.now()}-${crypto.randomBytes(3).toString('hex')}.worldpack.sqlite`);
  try {
    const store = new WorldPackStore(temp);
    try {
      store.writeBundle({
        meta,
        initialState,
        openings,
        entities,
        relations: data.relations,
      });
    } finally {
      store.close();
    }
    const finalPath = path.join(worldPacksDir, `${id}.worldpack.sqlite`);
    try {
      fs.copyFileSync(temp, finalPath, fs.constants.COPYFILE_EXCL);
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === 'EEXIST') {
        return c.json({ error: '目标作品 ID 已存在，请修改 meta.id 后重试' }, 409);
      }
      throw err;
    }
    return c.json(
      {
        id,
        meta,
        stats: {
          entities: entities.length,
          openings: openings.length,
          relations: data.relations.length,
        },
      },
      201,
    );
  } catch (err) {
    return c.json({ error: `导入失败：${err instanceof Error ? err.message : String(err)}` }, 400);
  } finally {
    for (const suffix of ['', '-wal', '-shm']) {
      const fp = `${temp}${suffix}`;
      if (fs.existsSync(fp)) {
        try {
          fs.unlinkSync(fp);
        } catch {
          // ignore temp cleanup failure
        }
      }
    }
  }
});

app.get('/api/worldpacks/:id/export', (c) => {
  const id = safeWorldPackKey(c.req.param('id'));
  const src = path.join(worldPacksDir, `${id}.worldpack.sqlite`);
  if (!fs.existsSync(src)) return c.json({ error: 'WorldPack not found' }, 404);
  const meta = openWorldPack(id).getMeta();
  const tmp = path.join(tmpDir, `${id}-${Date.now()}.worldpack.sqlite`);
  try {
    vacuumInto(src, tmp);
    const buf = fs.readFileSync(tmp);
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
    const safeAscii = id.replace(/[^a-zA-Z0-9_-]/g, '_') || 'worldpack';
    const utf8Name = encodeURIComponent(meta.title || safeAscii);
    return c.body(ab, 200, {
      'content-type': 'application/x-sqlite3',
      'content-disposition': `attachment; filename="${safeAscii}.worldpack.sqlite"; filename*=UTF-8''${utf8Name}.worldpack.sqlite`,
      'content-length': String(buf.byteLength),
      'cache-control': 'no-store',
    });
  } finally {
    if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
  }
});

app.post('/api/worldpacks/import', async (c) => {
  const form = await c.req.formData().catch(() => null);
  const file = form?.get('file');
  if (!file || typeof file === 'string' || typeof (file as File).arrayBuffer !== 'function') {
    return c.json({ error: '请上传原生 .worldpack.sqlite 文件' }, 400);
  }
  const blob = file as File;
  if (!blob.name.toLowerCase().endsWith('.sqlite')) {
    return c.json({ error: '仅支持导入原生 .worldpack.sqlite' }, 400);
  }
  if (blob.size > 512 * 1024 * 1024) return c.json({ error: '文件过大' }, 413);
  const tmp = path.join(tmpDir, `import-wp-${Date.now()}-${crypto.randomBytes(3).toString('hex')}.sqlite`);
  fs.writeFileSync(tmp, Buffer.from(await blob.arrayBuffer()));
  let probe: WorldPackStore | null = null;
  try {
    probe = new WorldPackStore(tmp);
    const meta = probe.getMeta();
    probe.getInitialState();
    probe.close();
    probe = null;
    const base = safeWorldPackKey(meta.id) || makeLocalId('wp');
    let id = base;
    if (fs.existsSync(path.join(worldPacksDir, `${id}.worldpack.sqlite`))) {
      id = `${base}_import_${Date.now().toString(36)}`;
    }
    const final = path.join(worldPacksDir, `${id}.worldpack.sqlite`);
    vacuumInto(tmp, final);

    const sanitizeOrCloneImportedAsset = (rawAsset: unknown): string | undefined => {
      if (typeof rawAsset !== 'string') return undefined;
      const trimmed = rawAsset.trim();
      if (!trimmed || trimmed.includes('\\')) return undefined;
      const parts = trimmed.split('/');
      if (parts.length !== 2) return undefined;
      const [oldScope, file] = parts;
      if (oldScope !== sanitizeAssetScope(meta.id)) return undefined;
      if (!ASSET_EXT_MIME[assetExt(file)]) return undefined;
      const srcFp = resolveAssetPath(oldScope, file);
      if (!srcFp || !fs.existsSync(srcFp)) return undefined;
      const newScope = sanitizeAssetScope(id);
      if (newScope !== oldScope) {
        const dstFp = resolveAssetPath(newScope, file);
        if (!dstFp) return undefined;
        fs.mkdirSync(path.dirname(dstFp), { recursive: true });
        fs.copyFileSync(srcFp, dstFp);
        return `${newScope}/${file}`;
      }
      return `${oldScope}/${file}`;
    };

    let nextUiConfig = meta.uiConfig ? structuredClone(meta.uiConfig) : undefined;
    if (nextUiConfig) {
      const nextCover = sanitizeOrCloneImportedAsset(nextUiConfig.coverAsset);
      if (nextCover) nextUiConfig.coverAsset = nextCover;
      else delete nextUiConfig.coverAsset;

      const nextAmbient = sanitizeOrCloneImportedAsset(nextUiConfig.ambientAsset);
      if (nextAmbient) nextUiConfig.ambientAsset = nextAmbient;
      else delete nextUiConfig.ambientAsset;

      if (nextUiConfig.regionAssets && typeof nextUiConfig.regionAssets === 'object') {
        const cleanedRegions: Record<string, string> = {};
        for (const [reg, assetPath] of Object.entries(nextUiConfig.regionAssets)) {
          const valid = sanitizeOrCloneImportedAsset(assetPath);
          if (valid) cleanedRegions[reg] = valid;
        }
        if (Object.keys(cleanedRegions).length > 0) {
          nextUiConfig.regionAssets = cleanedRegions;
        } else {
          delete nextUiConfig.regionAssets;
        }
      }
    }

    let finalMeta: WorldPackMeta = {
      ...meta,
      id,
      ...(id !== meta.id ? { title: `${meta.title}（导入）`.slice(0, 120) } : {}),
      ...(nextUiConfig ? { uiConfig: nextUiConfig } : {}),
      createdAt: Date.now(),
    };
    const wp = new WorldPackStore(final);
    try {
      wp.replaceMeta(finalMeta);
    } finally {
      wp.close();
    }
    return c.json({ id, meta: finalMeta }, 201);
  } catch (err) {
    if (err instanceof SchemaVersionError) {
      return c.json({ error: err.message }, 409);
    }
    return c.json({ error: `导入失败：${err instanceof Error ? err.message : String(err)}` }, 400);
  } finally {
    try {
      probe?.close();
    } catch {
      // ignore
    }
    for (const ext of ['', '-wal', '-shm']) {
      const fp = `${tmp}${ext}`;
      if (fs.existsSync(fp)) {
        try {
          fs.unlinkSync(fp);
        } catch {
          // ignore cleanup failure
        }
      }
    }
  }
});

app.get('/api/worldpacks', (c) => {
  const ids = listAvailableWorldPackIds();
  const items = ids.flatMap((id) => {
    try {
      const wp = openWorldPack(id);
      const meta = wp.getMeta();
      const openings = wp.listOpenings();
      const entities = wp.listEntities();
      const relations = wp.listRelations();
      let createdAt =
        typeof meta.createdAt === 'number' && Number.isFinite(meta.createdAt) && meta.createdAt > 0
          ? meta.createdAt
          : 0;
      if (!createdAt) {
        try {
          const st = fs.statSync(path.join(worldPacksDir, `${id}.worldpack.sqlite`));
          createdAt = Math.round(st.birthtimeMs || st.ctimeMs || st.mtimeMs || 0);
        } catch {
          createdAt = 0;
        }
      }
      return [
        {
          id: meta.id,
          title: meta.title,
          subtitle: meta.subtitle,
          author: meta.author,
          genre: meta.genre,
          tags: Array.isArray(meta.tags) ? meta.tags : [],
          tagsExplicit: Array.isArray(meta.tags),
          createdAt,
          workKind: meta.workKind,
          protagonistName: meta.protagonistName,
          entityCount: entities.length,
          relationCount: relations.length,
          hasReferenceCanon: openOptionalReferenceCanon(id) !== null,
          uiConfig: meta.uiConfig,
          openings: openings.map((o) => ({
            id: o.id,
            title: o.title,
            description: o.description,
            content: o.content,
            initialLocation: o.initialLocation,
            initialWeather: o.initialWeather,
          })),
        },
      ];
    } catch (err) {
      console.warn(
        `[WorldPack] 跳过无法读取的作品 ${id}: ${err instanceof Error ? err.message : String(err)}`,
      );
      return [];
    }
  });
  return c.json({ worldpacks: items });
});

app.get('/api/worldpacks/:id', (c) => {
  const wp = openWorldPack(c.req.param('id'));
  return c.json({
    meta: wp.getMeta(),
    openings: wp.listOpenings(),
    entities: wp.listEntities(),
    relations: wp.listRelations(),
    initialState: wp.getInitialState(),
  });
});

app.get('/api/worldpacks/:id/lint', (c) => {
  const wp = openWorldPack(c.req.param('id'));
  const report = lintWorldPack({
    meta: wp.getMeta(),
    initialState: wp.getInitialState(),
    entities: wp.listEntities(),
    relations: wp.listRelations(),
    openings: wp.listOpenings(),
  });
  return c.json({ report });
});

function mergeDraftWorldPackMeta(
  curMeta: WorldPackMeta,
  patch?: Partial<WorldPackMeta>,
): WorldPackMeta {
  return mergeWorldPackMetaPatch(curMeta, patch);
}

app.post('/api/worldpacks/:id/lint', async (c) => {
  const wp = openWorldPack(c.req.param('id'));
  const body = (await c.req.json().catch(() => ({}))) as {
    meta?: Partial<WorldPackMeta>;
    entity?: WorldPackEntity;
    opening?: WorldPackOpening;
    relation?: WorldPackRelation;
  };
  const curMeta = wp.getMeta();
  const draftMeta = mergeDraftWorldPackMeta(curMeta, body.meta);

  let draftEntities = wp.listEntities();
  if (body.entity && typeof body.entity === 'object' && body.entity.id) {
    const normEnt = normalizeWorldPackEntityInput(body.entity);
    const idx = draftEntities.findIndex((e) => e.id === normEnt.id);
    if (idx >= 0) {
      draftEntities = draftEntities.map((e, i) => (i === idx ? normEnt : e));
    } else {
      draftEntities = [...draftEntities, normEnt];
    }
  }
  let draftOpenings = wp.listOpenings();
  if (body.opening && typeof body.opening === 'object' && body.opening.id) {
    const idx = draftOpenings.findIndex((o) => o.id === body.opening!.id);
    if (idx >= 0) {
      draftOpenings = draftOpenings.map((o, i) => (i === idx ? body.opening! : o));
    } else {
      draftOpenings = [...draftOpenings, body.opening];
    }
  }
  let draftRelations = wp.listRelations();
  if (body.relation && typeof body.relation === 'object' && body.relation.id) {
    const idx = draftRelations.findIndex((r) => r.id === body.relation!.id);
    if (idx >= 0) {
      draftRelations = draftRelations.map((r, i) => (i === idx ? body.relation! : r));
    } else {
      draftRelations = [...draftRelations, body.relation];
    }
  }

  const report = lintWorldPack({
    meta: draftMeta,
    initialState: wp.getInitialState(),
    entities: draftEntities,
    relations: draftRelations,
    openings: draftOpenings,
  });
  return c.json({ report });
});

app.get('/api/worldpacks/:id/meta', (c) => {
  const wp = openWorldPack(c.req.param('id'));
  return c.json({ meta: wp.getMeta() });
});

app.put('/api/worldpacks/:id/meta', async (c) => {
  const wp = openWorldPack(c.req.param('id'));
  const parsed = WorldPackMetaPatchSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: '作品配置格式不正确', issues: formatZodIssues(parsed.error) }, 400);
  }
  const meta = wp.updateMeta(parsed.data as unknown as Partial<WorldPackMeta>);
  return c.json({ meta });
});

app.patch('/api/worldpacks/:id/meta', async (c) => {
  const wp = openWorldPack(c.req.param('id'));
  const parsed = WorldPackMetaPatchSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: '作品配置格式不正确', issues: formatZodIssues(parsed.error) }, 400);
  }
  const meta = wp.updateMeta(parsed.data as unknown as Partial<WorldPackMeta>);
  return c.json({ meta });
});

app.patch('/api/worldpacks/:id/initial-state', async (c) => {
  const rawBody = await c.req.json().catch(() => null);
  const parsed = InitialStatePatchSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json(
      {
        error: '开局初始状态格式不正确',
        issues: parsed.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      },
      400,
    );
  }

  const wp = openWorldPack(c.req.param('id'));
  const curMeta = wp.getMeta();
  const nextState = mergeInitialStatePatch(wp.getInitialState(), parsed.data);
  const nextMeta =
    nextState.protagonist.name !== curMeta.protagonistName
      ? mergeWorldPackMetaPatch(curMeta, { protagonistName: nextState.protagonist.name })
      : curMeta;
  const report = lintWorldPack({
    meta: nextMeta,
    initialState: nextState,
    entities: wp.listEntities(),
    relations: wp.listRelations(),
    openings: wp.listOpenings(),
  });
  if (!report.ok) {
    return c.json(
      {
        error: `开局初始状态未通过契约体检：${report.errors.map((issue) => issue.message).join('；')}`,
        report,
      },
      400,
    );
  }

  const initialState = wp.updateInitialState(nextState, true);
  return c.json({ initialState, meta: wp.getMeta(), report });
});

app.get('/api/worldpacks/:id/entities', (c) => {
  const wp = openWorldPack(c.req.param('id'));
  const category = c.req.query('category') || '';
  const q = (c.req.query('q') || '').trim().toLowerCase();
  const region = c.req.query('region') || '';
  let list = wp.listEntities();
  if (category && category !== 'all') list = list.filter((e) => e.category === category);
  if (region && region !== 'all') list = list.filter((e) => (e.region || '通用') === region);
  if (q) {
    list = list.filter((e) => {
      const hay = [
        e.id,
        e.comment,
        e.card,
        e.shortHook || '',
        e.region || '',
        ...e.mvuNames,
        ...e.aliases,
        ...(e.keywords || []),
        ...e.attachedLocations || [],
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }
  return c.json({ entities: list, total: wp.listEntities().length });
});

app.post('/api/worldpacks/:id/entities', async (c) => {
  const wp = openWorldPack(c.req.param('id'));
  const parsed = WorldPackEntityInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: '词条格式不正确', issues: formatZodIssues(parsed.error) }, 400);
  }
  const body = normalizeWorldPackEntityInput(parsed.data);
  const id = body.id?.trim() || `ent_${crypto.randomBytes(4).toString('hex')}`;
  const activationPolicy: ActivationPolicy = body.activationPolicy || (body.constant ? 'always' : 'semantic');
  const content = body.content || '';
  if (activationPolicy === 'always' && !content.trim()) {
    return c.json({ error: '常驻词条 content 不能为空' }, 400);
  }
  const entity: WorldPackEntity = {
    id,
    comment: body.comment.trim(),
    category: body.category || 'character',
    entityScope: body.entityScope || 'single',
    minPhase: Number(body.minPhase || 1),
    maxPhase: body.maxPhase ?? null,
    mvuNames: Array.isArray(body.mvuNames) ? body.mvuNames : [],
    aliases: Array.isArray(body.aliases) ? body.aliases : [],
    keywords: Array.isArray(body.keywords) ? body.keywords : [],
    card: body.card || '',
    content,
    canonArcHints: Array.isArray(body.canonArcHints) ? body.canonArcHints : [],
    constant: activationPolicy === 'always',
    activationPolicy,
    directoryVisibility: body.directoryVisibility || 'auto',
    shortHook: body.shortHook || '',
    region: body.region || undefined,
    attachedLocations: Array.isArray(body.attachedLocations) ? body.attachedLocations : [],
    triggers: body.triggers ?? undefined,
    priority: Number(body.priority ?? 100),
    physiologyAnchor: body.physiologyAnchor || undefined,
  };
  const saved = wp.upsertEntity(entity);
  return c.json({ entity: saved }, 201);
});

app.put('/api/worldpacks/:id/entities/:entityId', async (c) => {
  const wp = openWorldPack(c.req.param('id'));
  const entityId = c.req.param('entityId');
  const existing = wp.getEntity(entityId);
  if (!existing) return c.json({ error: 'Entity not found' }, 404);
  const parsed = WorldPackEntityPatchSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: '词条格式不正确', issues: formatZodIssues(parsed.error) }, 400);
  }
  const body = normalizeWorldPackEntityInput(parsed.data);
  const activationPolicy: ActivationPolicy = body.activationPolicy || existing.activationPolicy || (existing.constant ? 'always' : 'semantic');
  const content = body.content ?? existing.content;
  if (activationPolicy === 'always' && !content.trim()) {
    return c.json({ error: '常驻词条 content 不能为空' }, 400);
  }
  const merged: WorldPackEntity = {
    ...existing,
    ...body,
    id: entityId,
    comment: body.comment?.trim() || existing.comment,
    content,
    constant: activationPolicy === 'always',
    activationPolicy,
    maxPhase: 'maxPhase' in body ? (body.maxPhase ?? null) : existing.maxPhase,
    region: 'region' in body ? (body.region?.trim() ? body.region.trim() : undefined) : existing.region,
    physiologyAnchor: 'physiologyAnchor' in body
      ? (body.physiologyAnchor?.trim() ? body.physiologyAnchor.trim() : undefined)
      : existing.physiologyAnchor,
    triggers: 'triggers' in body ? (body.triggers ?? undefined) : existing.triggers,
  };
  const saved = wp.upsertEntity(merged);
  return c.json({ entity: saved });
});

app.delete('/api/worldpacks/:id/entities/:entityId', (c) => {
  const wp = openWorldPack(c.req.param('id'));
  const ok = wp.deleteEntity(c.req.param('entityId'));
  if (!ok) return c.json({ error: 'Entity not found' }, 404);
  return c.json({ ok: true });
});

app.get('/api/worldpacks/:id/relations', (c) => {
  const wp = openWorldPack(c.req.param('id'));
  return c.json({ relations: wp.listRelations() });
});

app.post('/api/worldpacks/:id/relations', async (c) => {
  const wp = openWorldPack(c.req.param('id'));
  const parsed = WorldPackRelationInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: '关系格式不正确', issues: formatZodIssues(parsed.error) }, 400);
  }
  const body = parsed.data;
  const rel: WorldPackRelation = {
    id: body.id?.trim() || `rel_${crypto.randomBytes(4).toString('hex')}`,
    fromName: body.fromName.trim(),
    toName: body.toName.trim(),
    relationType: body.relationType?.trim() || '关联',
    description: body.description?.trim() || '',
    minPhase: Number(body.minPhase || 1),
    autoPull: Boolean(body.autoPull),
  };
  return c.json({ relation: wp.upsertRelation(rel) }, 201);
});

app.put('/api/worldpacks/:id/relations/:relationId', async (c) => {
  const wp = openWorldPack(c.req.param('id'));
  const relationId = c.req.param('relationId');
  if (!wp.listRelations().some((relation) => relation.id === relationId)) {
    return c.json({ error: 'Relation not found' }, 404);
  }
  const parsed = WorldPackRelationInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: '关系格式不正确', issues: formatZodIssues(parsed.error) }, 400);
  }
  const body = parsed.data;
  const rel: WorldPackRelation = {
    id: relationId,
    fromName: body.fromName.trim(),
    toName: body.toName.trim(),
    relationType: body.relationType?.trim() || '关联',
    description: body.description?.trim() || '',
    minPhase: Number(body.minPhase || 1),
    autoPull: Boolean(body.autoPull),
  };
  return c.json({ relation: wp.upsertRelation(rel) });
});

app.delete('/api/worldpacks/:id/relations/:relationId', (c) => {
  const wp = openWorldPack(c.req.param('id'));
  const ok = wp.deleteRelation(c.req.param('relationId'));
  if (!ok) return c.json({ error: 'Relation not found' }, 404);
  return c.json({ ok: true });
});

app.get('/api/worldpacks/:id/openings', (c) => {
  const wp = openWorldPack(c.req.param('id'));
  return c.json({ openings: wp.listOpenings() });
});

app.put('/api/worldpacks/:id/openings/reorder', async (c) => {
  const body = (await c.req.json().catch(() => null)) as { orderedIds?: unknown } | null;
  const orderedIds = body?.orderedIds;
  if (
    !Array.isArray(orderedIds) ||
    orderedIds.some((id) => typeof id !== 'string' || !id.trim()) ||
    new Set(orderedIds).size !== orderedIds.length
  ) {
    return c.json({ error: 'orderedIds 必须是不重复的开场白 ID 数组' }, 400);
  }

  const wp = openWorldPack(c.req.param('id'));
  try {
    const openings = wp.reorderOpenings(orderedIds.map((id) => id.trim()));
    return c.json({ openings });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
  }
});

app.post('/api/worldpacks/:id/openings', async (c) => {
  const wp = openWorldPack(c.req.param('id'));
  const parsed = WorldPackOpeningInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: '开场白格式不正确', issues: formatZodIssues(parsed.error) }, 400);
  }
  const body = parsed.data;
  const opening: WorldPackOpening = {
    id: body.id?.trim() || `opening_${crypto.randomBytes(4).toString('hex')}`,
    title: body.title.trim(),
    description: body.description?.trim() || '',
    content: body.content,
    initialLocation: body.initialLocation?.trim() || undefined,
    initialWeather: body.initialWeather?.trim() || undefined,
  };
  return c.json({ opening: wp.upsertOpening(opening) }, 201);
});

app.put('/api/worldpacks/:id/openings/:openingId', async (c) => {
  const wp = openWorldPack(c.req.param('id'));
  const openingId = c.req.param('openingId');
  if (!wp.listOpenings().some((opening) => opening.id === openingId)) {
    return c.json({ error: 'Opening not found' }, 404);
  }
  const parsed = WorldPackOpeningInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: '开场白格式不正确', issues: formatZodIssues(parsed.error) }, 400);
  }
  const body = parsed.data;
  const opening: WorldPackOpening = {
    id: openingId,
    title: body.title.trim(),
    description: body.description?.trim() || '',
    content: body.content,
    initialLocation: body.initialLocation?.trim() || undefined,
    initialWeather: body.initialWeather?.trim() || undefined,
  };
  return c.json({ opening: wp.upsertOpening(opening) });
});

app.delete('/api/worldpacks/:id/openings/:openingId', (c) => {
  const wp = openWorldPack(c.req.param('id'));
  const list = wp.listOpenings();
  if (list.length <= 1) {
    return c.json({ error: '至少保留一条开场白，不可删除最后一条' }, 400);
  }
  const ok = wp.deleteOpening(c.req.param('openingId'));
  if (!ok) return c.json({ error: 'Opening not found' }, 404);
  return c.json({ ok: true });
});

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

app.post('/api/worldpacks/:id/simulate', async (c) => {
  const wp = openWorldPack(c.req.param('id'));
  const curMeta = wp.getMeta();
  const allEntities = wp.listEntities();

  const rawBody = await c.req.json().catch(() => null);
  if (rawBody !== null && !isPlainObject(rawBody)) {
    return c.json({ error: '请求体必须为 JSON 对象' }, 400);
  }
  const body = (rawBody || {}) as WorldPackSimulateRequest;

  if (body.draftMeta !== undefined && !isPlainObject(body.draftMeta)) {
    return c.json({ error: 'draftMeta 必须为合法对象' }, 400);
  }
  if (body.overrides !== undefined && !isPlainObject(body.overrides)) {
    return c.json({ error: 'overrides 必须为合法对象' }, 400);
  }

  let effectiveMeta: WorldPackMeta;
  try {
    effectiveMeta = mergeDraftWorldPackMeta(curMeta, body.draftMeta);
  } catch (err) {
    return c.json(
      { error: `草稿配置合并失败：${err instanceof Error ? err.message : String(err)}` },
      400,
    );
  }

  let state: LiveWorldState = alignInitialStateWithMeta(
    structuredClone(wp.getInitialState()),
    effectiveMeta,
  );
  let source: 'save_live' | 'initial_state' = 'initial_state';
  let resolvedBaseSaveId: string | null = null;
  let locationHistory: Array<{ location?: string; region?: string }> = [];
  let initialLocation = state.world.location;
  let initialRegion = state.world.region || '';

  if (typeof body.baseSaveId === 'string' && body.baseSaveId.trim()) {
    const baseSaveId = body.baseSaveId.trim();
    const store = openSave(baseSaveId);
    const saveMeta = store.getMeta();
    if (saveMeta.worldPackId !== curMeta.id) {
      return c.json({ error: '所选存档不属于当前世界包，拒绝跨作品试演' }, 400);
    }
    state = structuredClone(
      store.projectStateAt(saveMeta.headTurnId, {
        meta: effectiveMeta,
        allEntities,
      }),
    );
    locationHistory = store.getLineageLocationHistory(saveMeta.headTurnId);
    const initSt = store.getInitialState();
    initialLocation = initSt.world.location;
    initialRegion = initSt.world.region || '';
    source = 'save_live';
    resolvedBaseSaveId = saveMeta.id;
  }

  const overrides = body.overrides || {};
  let currentRegionOverride: string | undefined;

  try {
    if (overrides.phase !== undefined) {
      const p = Number(overrides.phase);
      if (!Number.isInteger(p) || p < 1 || p > 20) {
        return c.json({ error: 'overrides.phase 必须为 1–20 的整数' }, 400);
      }
      state.world = {
        ...state.world,
        phase: p,
        phaseName: effectiveMeta.phaseNames?.[p] || state.world.phaseName,
      };
    }

    if (overrides.elapsedDays !== undefined) {
      const d = Number(overrides.elapsedDays);
      if (!Number.isFinite(d) || d < 0 || d > 365000) {
        return c.json({ error: 'overrides.elapsedDays 必须为 0–365000 之间的有限数值' }, 400);
      }
      const daysPerYear = Math.max(1, effectiveMeta.calendarConfig?.daysPerYear || 365);
      const elapsedYears = Math.floor(d / daysPerYear);
      state.world = { ...state.world, elapsedDays: d, elapsedYears };
      state.protagonist = {
        ...state.protagonist,
        age: (state.protagonist.baseAge ?? 20) + elapsedYears,
      };
    }

    if (overrides.currentRegion !== undefined) {
      if (typeof overrides.currentRegion !== 'string') {
        return c.json({ error: 'overrides.currentRegion 必须为字符串' }, 400);
      }
      currentRegionOverride = overrides.currentRegion;
    }

    if (overrides.metrics !== undefined) {
      if (!isPlainObject(overrides.metrics)) {
        return c.json({ error: 'overrides.metrics 必须为键值数字映射' }, 400);
      }
      const nextMeters = { ...state.protagonist.meters };
      for (const [k, v] of Object.entries(overrides.metrics)) {
        if (typeof v !== 'number' || !Number.isFinite(v)) {
          return c.json({ error: `overrides.metrics.${k} 必须为有限数字` }, 400);
        }
        nextMeters[k] = v;
      }
      state.protagonist = { ...state.protagonist, meters: nextMeters };
    }

    if (overrides.modules !== undefined) {
      if (!isPlainObject(overrides.modules)) {
        return c.json({ error: 'overrides.modules 必须为对象' }, 400);
      }
      const nextMods = { ...(state.modules || {}) };
      for (const [modId, rawMod] of Object.entries(overrides.modules)) {
        if (!isPlainObject(rawMod)) {
          return c.json({ error: `overrides.modules.${modId} 格式非法` }, 400);
        }
        const kind = rawMod.kind;
        if (kind === 'kv_map' && isPlainObject(rawMod.entries)) {
          const entries: Record<string, string> = {};
          for (const [ek, ev] of Object.entries(rawMod.entries)) {
            entries[ek] = String(ev ?? '');
          }
          nextMods[modId] = { kind: 'kv_map', entries };
        } else if (kind === 'metric_map' && isPlainObject(rawMod.values)) {
          const values: Record<string, number> = {};
          for (const [mk, mv] of Object.entries(rawMod.values)) {
            if (typeof mv !== 'number' || !Number.isFinite(mv)) {
              return c.json({ error: `overrides.modules.${modId}.values.${mk} 必须为有限数字` }, 400);
            }
            values[mk] = mv;
          }
          nextMods[modId] = { kind: 'metric_map', values };
        } else if (kind === 'item_list' && Array.isArray(rawMod.items)) {
          const items: Array<{ name: string; detail: string; tag?: string; count?: number }> = [];
          for (const it of rawMod.items) {
            if (!isPlainObject(it) || typeof it.name !== 'string' || !it.name.trim()) {
              return c.json({ error: `overrides.modules.${modId}.items 元素缺少有效 name` }, 400);
            }
            items.push({
              name: it.name.trim(),
              detail: typeof it.detail === 'string' ? it.detail : '',
              ...(typeof it.tag === 'string' && it.tag ? { tag: it.tag } : {}),
              ...(typeof it.count === 'number' && Number.isFinite(it.count) ? { count: Math.round(it.count) } : {}),
            });
          }
          nextMods[modId] = { kind: 'item_list', items };
        } else {
          return c.json(
            { error: `overrides.modules.${modId} 必须符合 kv_map / metric_map / item_list 结构` },
            400,
          );
        }
      }
      state.modules = nextMods;
    }

    if (overrides.worldEntities !== undefined) {
      if (!isPlainObject(overrides.worldEntities)) {
        return c.json({ error: 'overrides.worldEntities 必须为对象' }, 400);
      }
      const validKinds = new Set<WorldEntityKind>(['place', 'faction', 'item', 'rule']);
      const validStatuses = new Set<WorldEntityStatus>([
        'active',
        'destroyed',
        'consumed',
        'lost',
        'sealed',
        'archived',
      ]);
      const nextWe: Record<string, WorldEntityLiveState> = { ...(state.worldEntities || {}) };
      for (const [k, rawEnt] of Object.entries(overrides.worldEntities)) {
        if (rawEnt === null) {
          delete nextWe[k];
          continue;
        }
        if (
          !isPlainObject(rawEnt) ||
          typeof rawEnt.name !== 'string' ||
          !rawEnt.name.trim() ||
          !validKinds.has(rawEnt.kind as WorldEntityKind) ||
          !validStatuses.has((rawEnt.status ?? 'active') as WorldEntityStatus)
        ) {
          return c.json(
            { error: `overrides.worldEntities.${k} 必须包含合法 name / kind / status` },
            400,
          );
        }
        const kind = rawEnt.kind as WorldEntityKind;
        const status = (rawEnt.status ?? 'active') as WorldEntityStatus;
        const key = makeWorldEntityKey(kind, rawEnt.name.trim());
        nextWe[key] = {
          ...(nextWe[key] || {}),
          key,
          name: rawEnt.name.trim(),
          kind,
          status,
          summary: typeof rawEnt.summary === 'string' ? rawEnt.summary : nextWe[key]?.summary || rawEnt.name.trim(),
          ...(typeof rawEnt.region === 'string' && rawEnt.region ? { region: rawEnt.region } : {}),
          ...(typeof rawEnt.owner === 'string' && rawEnt.owner ? { owner: rawEnt.owner } : {}),
          ...(typeof rawEnt.count === 'number' && Number.isFinite(rawEnt.count) ? { count: Math.round(rawEnt.count) } : {}),
          ...(typeof rawEnt.tag === 'string' && rawEnt.tag ? { tag: rawEnt.tag } : {}),
          ...(typeof rawEnt.detail === 'string' && rawEnt.detail ? { detail: rawEnt.detail } : {}),
          ...(isPlainObject(rawEnt.metrics)
            ? {
                metrics: Object.fromEntries(
                  Object.entries(rawEnt.metrics).filter(([, mv]) => typeof mv === 'number' && Number.isFinite(mv)) as Array<[string, number]>,
                ),
              }
            : {}),
          createdTurnId: nextWe[key]?.createdTurnId || 'sim',
          updatedTurnId: 'sim',
        };
      }
      state.worldEntities = nextWe;
    }

    if (overrides.characters !== undefined) {
      if (!isPlainObject(overrides.characters)) {
        return c.json({ error: 'overrides.characters 必须为对象' }, 400);
      }
      const nextChars: Record<string, CharacterLiveState> = { ...state.characters };
      for (const [cname, rawCh] of Object.entries(overrides.characters)) {
        if (!isPlainObject(rawCh)) {
          return c.json({ error: `overrides.characters.${cname} 必须为对象` }, 400);
        }
        const prevCh = nextChars[cname];
        const mergedMetrics = isPlainObject(rawCh.metrics)
          ? {
              ...(prevCh?.metrics || {}),
              ...(Object.fromEntries(
                Object.entries(rawCh.metrics).filter(([, mv]) => typeof mv === 'number' && Number.isFinite(mv)),
              ) as Record<string, number>),
            }
          : prevCh?.metrics;
        nextChars[cname] = {
          status: (rawCh.status as LifeStatus) || prevCh?.status || '活跃',
          role: typeof rawCh.role === 'string' ? rawCh.role : prevCh?.role || '角色',
          attitude: typeof rawCh.attitude === 'string' ? rawCh.attitude : prevCh?.attitude || '',
          delta: typeof rawCh.delta === 'string' ? rawCh.delta : prevCh?.delta || '',
          ...(typeof rawCh.location === 'string'
            ? { location: rawCh.location }
            : prevCh?.location
              ? { location: prevCh.location }
              : {}),
          ...(typeof rawCh.region === 'string'
            ? { region: rawCh.region }
            : prevCh?.region
              ? { region: prevCh.region }
              : {}),
          tier:
            rawCh.tier === 'core' || rawCh.tier === 'vip' || rawCh.tier === 'promoted' || rawCh.tier === 'minor'
              ? rawCh.tier
              : prevCh?.tier || 'vip',
          ...(mergedMetrics ? { metrics: mergedMetrics } : {}),
          cse: prevCh?.cse || { core: '', adaptive: '', situational: '' },
          directedStances: prevCh?.directedStances || {},
          cseHistory: prevCh?.cseHistory || [],
        };
      }
      state.characters = nextChars;
    }

    if (overrides.directiveStates !== undefined) {
      if (!isPlainObject(overrides.directiveStates)) {
        return c.json({ error: 'overrides.directiveStates 必须为对象' }, 400);
      }
      const nextDs: Record<string, DirectiveStateEntry> = { ...(state.directiveStates || {}) };
      for (const [did, rawDs] of Object.entries(overrides.directiveStates)) {
        if (rawDs === null) {
          delete nextDs[did];
          continue;
        }
        if (
          !isPlainObject(rawDs) ||
          (rawDs.status !== 'fired' && rawDs.status !== 'resolved')
        ) {
          return c.json(
            { error: `overrides.directiveStates.${did} 必须为 null 或 status='fired'|'resolved'` },
            400,
          );
        }
        nextDs[did] = {
          status: rawDs.status,
          turnId: typeof rawDs.turnId === 'string' && rawDs.turnId ? rawDs.turnId : 'sim',
          ...(typeof rawDs.note === 'string' && rawDs.note ? { note: rawDs.note } : {}),
        };
      }
      state.directiveStates = nextDs;
    }
  } catch (err) {
    return c.json(
      { error: `状态覆盖参数解析异常：${err instanceof Error ? err.message : String(err)}` },
      400,
    );
  }

  const caps = resolveWorldCapabilities(effectiveMeta);
  const currentRegion = !caps.regions
    ? ''
    : currentRegionOverride !== undefined && currentRegionOverride !== ''
      ? currentRegionOverride === '__ALL__'
        ? ''
        : currentRegionOverride
      : resolveStickyCurrentRegion({
          currentLocation: state.world.location,
          currentWorldRegion: state.world.region,
          worldEntities: state.worldEntities,
          meta: effectiveMeta,
          allEntities,
          locationHistory,
          initialLocation,
          initialRegion,
        }).region;
  if (caps.regions && currentRegionOverride !== undefined && currentRegionOverride !== '' && currentRegionOverride !== '__ALL__') {
    state.world = { ...state.world, region: currentRegion };
  }

  const charCanon = new EntityCanonicalizer({ entities: allEntities, state });
  const weCanon = new WorldEntityCanonicalizer({ entities: allEntities, state });

  const alwaysAndAuto: WorldPackSimulateEntityResult[] = [];
  const semantic: WorldPackSimulateEntityResult[] = [];
  for (const ent of allEntities) {
    const pol: ActivationPolicy = ent.activationPolicy || (ent.constant ? 'always' : 'semantic');
    if (pol === 'always') {
      const access = evaluateEntityAccess(ent, state, currentRegion, {
        purpose: 'constant',
        meta: effectiveMeta,
        allEntities,
      });
      alwaysAndAuto.push({
        id: ent.id,
        comment: ent.comment,
        category: ent.category,
        policy: 'always',
        status: !access.allowed
          ? 'blocked_by_gate'
          : hasVolatileCondition(ent.triggers)
            ? 'demoted_always'
            : 'always',
        reason: !access.allowed
          ? access.reason
          : hasVolatileCondition(ent.triggers)
            ? '含易变条件：运行时降落至 L2 热区'
            : undefined,
        region: ent.region,
      });
    } else if (pol === 'auto') {
      const autoEval = evaluateAutoEntityActivation(ent, state, currentRegion, {
        meta: effectiveMeta,
        allEntities,
      });
      alwaysAndAuto.push({
        id: ent.id,
        comment: ent.comment,
        category: ent.category,
        policy: 'auto',
        status: autoEval.active ? 'auto_active' : 'blocked_by_gate',
        reason: autoEval.active ? undefined : autoEval.reason,
        region: ent.region,
      });
    } else {
      const access = evaluateEntityAccess(ent, state, currentRegion, {
        purpose: 'semantic_pool',
        meta: effectiveMeta,
        allEntities,
      });
      semantic.push({
        id: ent.id,
        comment: ent.comment,
        category: ent.category,
        policy: 'semantic',
        status: access.allowed ? 'eligible' : 'blocked_by_gate',
        reason: access.allowed ? undefined : access.reason,
        region: ent.region,
      });
    }
  }

  const activeModsRes = evaluateActiveCustomModules({
    meta: effectiveMeta,
    state,
    currentRegion,
    allEntities,
    charCanonicalizer: charCanon,
    worldEntityCanonicalizer: weCanon,
  });
  const activeModIdSet = new Set(activeModsRes.activeModuleIds);
  const customModules = (effectiveMeta.customModules || []).map((m) => ({
    id: m.id,
    label: m.label,
    schema: m.schema,
    active: activeModIdSet.has(m.id),
    showInPrompt: m.showInPrompt !== false,
  }));

  const directiveEval = caps.directives
    ? evaluateStoryDirectives({
        meta: effectiveMeta,
        state,
        currentRegion,
        allEntities,
        charCanonicalizer: charCanon,
        worldEntityCanonicalizer: weCanon,
      })
    : null;

  const directiveById = new Map((effectiveMeta.storyDirectives || []).map((d) => [d.id, d]));
  const storyDirectives = (directiveEval?.evaluations || []).map((ev) => {
    const def = directiveById.get(ev.id);
    if (def && def.lifecycle !== 'persistent' && def.onFireEffects?.length) {
      const summary = summarizeStateEffects(def.onFireEffects, effectiveMeta);
      if (summary.length > 0) {
        return { ...ev, onFireEffectsSummary: summary };
      }
    }
    return ev;
  });

  const ageReport = computeAgeReport(state, effectiveMeta.calendarConfig);
  const directoryText = buildLiveScopedDirectory({
    state,
    meta: effectiveMeta,
    ageReport,
    allEntities,
    currentRegion,
  });

  const response: WorldPackSimulateResponse = {
    source,
    baseSaveId: resolvedBaseSaveId,
    currentRegion,
    phase: state.world.phase,
    phaseName: effectiveMeta.phaseNames?.[state.world.phase] || state.world.phaseName,
    elapsedDays: state.world.elapsedDays,
    location: state.world.location,
    effectiveState: state,
    entities: { alwaysAndAuto, semantic },
    customModules,
    storyDirectives,
    directoryText,
    chars: directoryText.length,
    estTokens: estimateTokens(directoryText),
  };

  return c.json(response);
});

// ==================== Multi-Agent Presets (PresetDocument v3 三段去固化写作预设与规则台) ====================

const PresetModuleInputSchema = z.object({
  id: z.string().min(1).optional(),
  name: z.string().trim().min(1, '模块名称不能为空'),
  group: z.string().trim().min(1).optional(),
  kind: z.enum(['toggle', 'radio']).optional(),
  radioGroup: z.string().trim().min(1).optional(),
  enabled: z.boolean().optional(),
  slot: z.enum(['system_top', 'before_history', 'after_history', 'post_action', 'director', 'options', 'critic']).optional(),
  syncToDirector: z.boolean().optional(),
  order: z.number().finite().optional(),
  content: z.string().optional(),
  sourceIdentifier: z.string().optional(),
});

const PresetModulePatchSchema = PresetModuleInputSchema.partial().extend({
  radioGroup: z.string().trim().nullable().optional(),
});
const PresetMetaPatchSchema = z.object({
  name: z.string().trim().min(1).optional(),
  description: z.string().optional(),
  textRules: z.array(TextTransformRuleSchema).optional(),
});
const PresetSpecPatchSchema = z.object({
  targetMinChars: z.number().finite().min(50).max(50000).optional(),
  targetMaxChars: z.number().finite().min(50).max(100000).nullable().optional(),
});
const PresetReorderSchema = z.object({ orderedModuleIds: z.array(z.string().min(1)) });
const PresetCopySchema = z.object({
  sourcePresetId: z.string().trim().min(1),
  moduleIds: z.array(z.string().min(1)).min(1),
  targetGroup: z.string().trim().min(1).optional(),
  targetSlot: z.enum(['system_top', 'before_history', 'after_history', 'post_action', 'director', 'options', 'critic']).optional(),
});

app.get('/api/presets', (c) => {
  return c.json({ presets: presetEngine.list() });
});

app.post('/api/presets', async (c) => {
  const parsed = z.object({
    name: z.string().trim().min(1).optional(),
    description: z.string().optional(),
    cloneFromId: z.string().trim().min(1).optional(),
  }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: '预设格式不正确', issues: formatZodIssues(parsed.error) }, 400);
  const body = parsed.data;
  const base =
    (body.cloneFromId ? presetEngine.get(body.cloneFromId) : null) || buildDefaultNativePreset();
  const cloned = structuredClone(base);
  cloned.id = `preset_${crypto.randomBytes(4).toString('hex')}`;
  cloned.name = body.name?.trim() || `${base.name}（副本）`;
  cloned.description = body.description !== undefined ? body.description : base.description;
  cloned.sourceFormat = 'dreamforge';
  cloned.schemaVersion = PRESET_SCHEMA_VERSION;
  const saved = presetEngine.save(cloned);
  return c.json({ preset: saved }, 201);
});

app.post('/api/presets/import', async (c) => {
  let body: { name?: string; rawJson?: unknown };
  try {
    body = (await c.req.json()) as { name?: string; rawJson?: unknown };
  } catch {
    return c.json({ error: '请求体 JSON 格式不合法' }, 400);
  }
  try {
    const raw = body && typeof body === 'object' && 'rawJson' in body ? body.rawJson : body;
    const saved = presetEngine.importNativePreset(raw, { name: body?.name });
    return c.json({ preset: saved }, 201);
  } catch (err) {
    if (err instanceof PresetImportValidationError) {
      return c.json({ error: err.message }, 400);
    }
    throw err;
  }
});

app.get('/api/presets/:id', (c) => {
  const doc = presetEngine.get(c.req.param('id'));
  if (!doc) return c.json({ error: 'Preset not found' }, 404);
  return c.json({ preset: doc });
});

app.post('/api/presets/:id/sync-builtin-modules', (c) => {
  try {
    return c.json(presetEngine.syncBuiltinModules(c.req.param('id')));
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('Preset not found:')) {
      return c.json({ error: 'Preset not found' }, 404);
    }
    throw err;
  }
});

app.get('/api/presets/:id/export', (c) => {
  const doc = presetEngine.get(c.req.param('id'));
  if (!doc) return c.json({ error: 'Preset not found' }, 404);
  const safeFileName = doc.id.replace(/[^a-zA-Z0-9_\-]/g, '_') || 'preset';
  c.header('Content-Disposition', `attachment; filename="${safeFileName}.preset.json"`);
  return c.json(doc);
});

app.patch('/api/presets/:id', async (c) => {
  const parsed = PresetMetaPatchSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: '预设格式不正确', issues: formatZodIssues(parsed.error) }, 400);
  const updated = presetEngine.patchMeta(c.req.param('id'), parsed.data);
  return c.json({ preset: updated });
});

app.delete('/api/presets/:id', (c) => {
  const list = presetEngine.list();
  if (list.length <= 1) return c.json({ error: '至少保留一套预设，不可删除最后一套' }, 400);
  const ok = presetEngine.delete(c.req.param('id'));
  if (!ok) return c.json({ error: 'Preset not found' }, 404);
  return c.json({ ok: true });
});

app.get('/api/presets/:id/preview', (c) => {
  const doc = presetEngine.get(c.req.param('id'));
  if (!doc) return c.json({ error: 'Preset not found' }, 404);
  const worldPackId = c.req.query('worldPackId')?.trim();
  let worldContextPreview: {
    worldPackId: string;
    worldPackTitle: string;
    protagonistName: string;
    writerRulesText: string;
    writerRulesEstTokens: number;
    constantLoreText: string;
    constantLoreCount: number;
    constantLoreEstTokens: number;
    antiComplianceDefault: string;
    storyPhasesEnabled: boolean;
    constantEntities: Array<{
      id: string;
      comment: string;
      category: string;
      priority: number;
      estTokens: number;
      preview: string;
    }>;
    safetyNailsDefault: string[];
  } | undefined;
  let protagonist = c.req.query('protagonist') || '主角';
  if (worldPackId) {
    try {
      const wp = openWorldPack(safeWorldPackKey(worldPackId));
      const meta = wp.getMeta();
      const entities = wp.listEntities();
      const constantList = entities
        .filter((e) => (e.constant || e.activationPolicy === 'always') && !hasVolatileCondition(e.triggers))
        .sort((a, b) => b.priority - a.priority || a.id.localeCompare(b.id));
      protagonist = c.req.query('protagonist') || meta.protagonistName || '主角';
      const writerRulesText = buildPass2WriterRulesText(meta);
      const constantLoreText = renderConstantLore(constantList);
      worldContextPreview = {
        worldPackId: meta.id,
        worldPackTitle: meta.title,
        protagonistName: meta.protagonistName,
        writerRulesText,
        writerRulesEstTokens: estimateTokens(writerRulesText),
        constantLoreText,
        constantLoreCount: constantList.length,
        constantLoreEstTokens: estimateTokens(constantLoreText),
        antiComplianceDefault: meta.narrativeGuidance?.antiComplianceDefault?.trim() || '',
        storyPhasesEnabled: resolveWorldCapabilities(meta).storyPhases,
        constantEntities: constantList.map((e) => ({
          id: e.id,
          comment: e.comment,
          category: e.category,
          priority: e.priority,
          estTokens: estimateTokens(`### ${e.comment}\n${e.content}`),
          preview: e.content.slice(0, 140),
        })),
        safetyNailsDefault: meta.narrativeGuidance?.safetyNailsDefault || [],
      };
    } catch {
      // optional preview enhancement; ignore missing worldpack
    }
  }
  const compiled = presetEngine.compileAllAgentsPreview(doc, { protagonist });
  const enrich = (item: (typeof compiled)['writer']) => ({
    ...item,
    systemTopEstTokens: estimateTokens(item.systemTopText),
    beforeHistoryEstTokens: estimateTokens(item.beforeHistoryText),
    afterHistoryEstTokens: estimateTokens(item.afterHistoryText),
    postActionEstTokens: estimateTokens(item.postActionText),
  });
  return c.json({
    presetId: doc.id,
    vars: { protagonist },
    lengthVars: compiled.writer.lengthVars,
    ...(worldContextPreview ? { worldContextPreview } : {}),
    slots: {
      system_top: compiled.writer.slotTexts.system_top,
      before_history: compiled.writer.slotTexts.before_history,
      after_history: compiled.writer.slotTexts.after_history,
      post_action: compiled.writer.slotTexts.post_action,
      director: compiled.director.slotTexts.director,
      options: compiled.options.slotTexts.options,
      critic: compiled.critic.slotTexts.critic,
    },
    agents: {
      writer: enrich(compiled.writer),
      director: enrich(compiled.director),
      options: enrich(compiled.options),
      critic: enrich(compiled.critic),
    },
  });
});

app.post('/api/presets/:id/modules', async (c) => {
  const parsed = PresetModuleInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: '预设模块格式不正确', issues: formatZodIssues(parsed.error) }, 400);
  const body = parsed.data;
  const slot: PresetSlot = body.slot || 'before_history';
  const kind = body.kind === 'radio' ? 'radio' : 'toggle';
  const mod: PresetModule = {
    id: body.id?.trim() || `mod_${crypto.randomBytes(4).toString('hex')}`,
    name: body.name.trim(),
    group: body.group?.trim() || '自定义模块',
    kind,
    ...(kind === 'radio' && body.radioGroup?.trim() ? { radioGroup: body.radioGroup.trim() } : {}),
    enabled: body.enabled ?? true,
    slot,
    ...(body.syncToDirector && isMainPresetSlot(slot) ? { syncToDirector: true } : {}),
    order: Number.isFinite(Number(body.order)) ? Number(body.order) : 900,
    content: body.content || '',
  };
  const updated = presetEngine.addModule(c.req.param('id'), mod);
  return c.json({ preset: updated }, 201);
});

app.post('/api/presets/:id/modules/reorder', async (c) => {
  const parsed = PresetReorderSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'orderedModuleIds 必须是非空字符串数组', issues: formatZodIssues(parsed.error) }, 400);
  const updated = presetEngine.reorderModules(c.req.param('id'), parsed.data.orderedModuleIds);
  return c.json({ preset: updated });
});

app.post('/api/presets/:id/modules/copy-from', async (c) => {
  const parsed = PresetCopySchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: '复制模块参数不正确', issues: formatZodIssues(parsed.error) }, 400);
  const body = parsed.data;
  try {
    const result = presetEngine.copyModulesFrom(c.req.param('id'), body.sourcePresetId.trim(), body.moduleIds, {
      targetGroup: body.targetGroup?.trim() || undefined,
      targetSlot: body.targetSlot,
    });
    return c.json(result);
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
  }
});

app.patch('/api/presets/:id/modules/:moduleId', async (c) => {
  const parsed = PresetModulePatchSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: '预设模块格式不正确', issues: formatZodIssues(parsed.error) }, 400);
  const { radioGroup, ...rest } = parsed.data;
  const patchPayload = {
    ...rest,
    ...(radioGroup !== undefined ? { radioGroup: radioGroup ?? '' } : {}),
  };
  const updated = presetEngine.patchModule(c.req.param('id'), c.req.param('moduleId'), patchPayload);
  return c.json({ preset: updated });
});

app.delete('/api/presets/:id/modules/:moduleId', (c) => {
  const updated = presetEngine.deleteModule(c.req.param('id'), c.req.param('moduleId'));
  return c.json({ preset: updated });
});

app.patch('/api/presets/:id/spec', async (c) => {
  const parsed = PresetSpecPatchSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: '篇幅规格格式不正确', issues: formatZodIssues(parsed.error) }, 400);
  const updated = presetEngine.patchSpec(c.req.param('id'), parsed.data);
  return c.json({ preset: updated });
});

// ==================== Saves & Git-like Branches ====================

app.get('/api/saves', (c) => {
  const files = fs.existsSync(savesDir)
    ? fs.readdirSync(savesDir).filter((f) => f.endsWith('.sqlite'))
    : [];
  const list = files
    .map((f) => {
      try {
        const id = f.replace(/\.sqlite$/, '');
        const store = openSave(id);
        const meta = store.getMeta();
        const wp = openWorldPack(meta.worldPackId);
        const state = projectCanonicalState(store, wp, meta.headTurnId);
        const lineage = store.getLineageTurnIds(meta.headTurnId);
        return {
          ...meta,
          turnCount: Math.max(0, lineage.length - 1),
          eraDate: state.world.eraDate,
          location: state.world.location,
          phaseName: state.world.phaseName,
        };
      } catch {
        return null;
      }
    })
    .filter(Boolean)
    .sort((a, b) => (b?.updatedAt || 0) - (a?.updatedAt || 0));
  return c.json({ saves: list });
});

app.post('/api/saves', async (c) => {
  const body = (await c.req.json()) as {
    worldPackId?: string;
    openingId?: string;
    presetId?: string;
    title?: string;
    customOpening?: {
      title?: string;
      content?: string;
      initialLocation?: string;
      initialWeather?: string;
    };
  };
  const availableIds = listAvailableWorldPackIds();
  const wpId = body.worldPackId || availableIds[0];
  if (!wpId) return c.json({ error: 'No WorldPack available in data/worldpacks' }, 400);

  const wp = openWorldPack(wpId);
  const wpMeta = wp.getMeta();
  const openings = wp.listOpenings();
  const customContent = body.customOpening?.content?.trim();
  const chosenOpening: WorldPackOpening = customContent
    ? {
        id: 'custom',
        title: body.customOpening?.title?.trim() || '自定义开局',
        description: '玩家自定义开场白',
        content: customContent,
        initialLocation: body.customOpening?.initialLocation?.trim() || undefined,
        initialWeather: body.customOpening?.initialWeather?.trim() || undefined,
      }
    : openings.find((o) => o.id === body.openingId) || openings[0];
  if (!chosenOpening) return c.json({ error: 'WorldPack has no openings' }, 400);

  const wpEntities = wp.listEntities();
  const initialState = alignInitialStateWithMeta(wp.getInitialState(), wpMeta);
  if (chosenOpening.initialLocation) {
    initialState.world.location = chosenOpening.initialLocation;
    if (resolveWorldCapabilities(wpMeta).regions) {
      const openingRegion = resolveCurrentRegion(chosenOpening.initialLocation, wpMeta, wpEntities);
      if (openingRegion) initialState.world.region = openingRegion;
    }
  }
  if (chosenOpening.initialWeather) initialState.world.weather = chosenOpening.initialWeather;

  const presetId = body.presetId || presetEngine.list()[0]?.id || 'default';
  const saveId = `save_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
  const fp = path.join(savesDir, `${saveId}.sqlite`);
  const store = new SaveStore(fp);
  saveStoreCache.set(saveId, store);

  const cleanTitlePrefix = wpMeta.title.split(/[（(]/)[0].trim().slice(0, 14) || wpMeta.title.slice(0, 14);
  const cleanOpeningPrefix = chosenOpening.title.split(/[（(]/)[0].trim().slice(0, 12) || chosenOpening.title.slice(0, 12);
  const { meta, rootTurn } = store.initNewSave({
    id: saveId,
    title: body.title?.trim() || `${cleanTitlePrefix} · ${cleanOpeningPrefix}`,
    worldPackId: wpId,
    presetId,
    openingId: chosenOpening.id,
    openingProse: chosenOpening.content,
    initialState,
  });

  return c.json({
    meta,
    worldPackMeta: wpMeta,
    turns: [rootTurn],
    state: store.projectStateAt(rootTurn.id, { meta: wpMeta, allEntities: wp.listEntities() }),
    uiState: store.getSaveUiState(),
  });
});

app.get('/api/saves/:id', (c) => {
  const store = openSave(c.req.param('id'));
  const all = c.req.query('all') === '1';
  const rawLimit = c.req.query('limit');
  let limit = 30;
  if (all || rawLimit === '0') {
    limit = 0;
  } else if (rawLimit !== undefined) {
    const parsed = Number(rawLimit);
    if (Number.isFinite(parsed) && parsed > 0) {
      limit = Math.min(5000, Math.floor(parsed));
    }
  }
  const includeTree = c.req.query('includeTree') === '1';
  return c.json(buildSaveDetailResponse(store, { limit, includeTree }));
});

app.get('/api/saves/:id/turns', (c) => {
  const store = openSave(c.req.param('id'));
  const meta = store.getMeta();
  const lineageIds = store.getLineageTurnIds(meta.headTurnId);
  const totalTurns = Math.max(0, lineageIds.length - 1);

  const rawLimit = Number(c.req.query('limit') ?? 30);
  const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(200, Math.floor(rawLimit)) : 30;
  const rawBefore = c.req.query('beforeTurnIndex');
  const rawAfter = c.req.query('afterTurnIndex');
  const rawAround = c.req.query('aroundTurnIndex');

  let sliceStart = 0;
  let sliceEnd = lineageIds.length;

  if (rawAround !== undefined && rawAround !== '' && Number.isFinite(Number(rawAround))) {
    const targetIdx = Math.floor(Number(rawAround));
    const rawRadius = Number(c.req.query('radius') ?? 15);
    const radius = Number.isFinite(rawRadius) && rawRadius >= 0 ? Math.min(100, Math.floor(rawRadius)) : 15;
    let centerPos = lineageIds.findIndex((n) => n.turnIndex === targetIdx);
    if (centerPos < 0) {
      centerPos = lineageIds.reduce(
        (best, n, i) =>
          Math.abs(n.turnIndex - targetIdx) < Math.abs(lineageIds[best].turnIndex - targetIdx) ? i : best,
        0,
      );
    }
    sliceStart = Math.max(0, centerPos - radius);
    sliceEnd = Math.min(lineageIds.length, centerPos + radius + 1);
  } else if (rawBefore !== undefined && rawBefore !== '' && Number.isFinite(Number(rawBefore))) {
    const beforeIdx = Math.floor(Number(rawBefore));
    const endPos = lineageIds.findIndex((n) => n.turnIndex >= beforeIdx);
    sliceEnd = endPos < 0 ? lineageIds.length : endPos;
    sliceStart = Math.max(0, sliceEnd - limit);
  } else if (rawAfter !== undefined && rawAfter !== '' && Number.isFinite(Number(rawAfter))) {
    const afterIdx = Math.floor(Number(rawAfter));
    const startPos = lineageIds.findIndex((n) => n.turnIndex > afterIdx);
    sliceStart = startPos < 0 ? lineageIds.length : startPos;
    sliceEnd = Math.min(lineageIds.length, sliceStart + limit);
  } else {
    sliceEnd = lineageIds.length;
    sliceStart = Math.max(0, sliceEnd - limit);
  }

  const targetSlice = lineageIds.slice(sliceStart, sliceEnd);
  const turns = store.getTurnsByIds(targetSlice.map((n) => n.id));
  const eventsByTurn = store.getTurnEventsBatch(turns.map((t) => t.id));
  const oldestLoadedTurnIndex = turns.length > 0 ? turns[0].turnIndex : 0;
  const newestLoadedTurnIndex = turns.length > 0 ? turns[turns.length - 1].turnIndex : 0;

  return c.json({
    turns,
    eventsByTurn,
    totalTurns,
    hasMoreBefore: sliceStart > 0,
    hasMoreAfter: sliceEnd < lineageIds.length,
    oldestLoadedTurnIndex,
    newestLoadedTurnIndex,
    timelineRevision: meta.timelineRevision,
    contentRevision: meta.contentRevision,
  });
});

app.get('/api/saves/:id/tree', (c) => {
  const store = openSave(c.req.param('id'));
  const tree = store.getAllTurnsTree();
  return c.json({ tree, totalNodes: tree.length });
});

app.get('/api/saves/:id/events', (c) => {
  const store = openSave(c.req.param('id'));
  const meta = store.getMeta();
  const rawLimit = Number(c.req.query('limit') ?? 100);
  const rawOffset = Number(c.req.query('offset') ?? 0);
  const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(500, Math.floor(rawLimit)) : 100;
  const offset = Number.isFinite(rawOffset) && rawOffset >= 0 ? Math.floor(rawOffset) : 0;
  const order = c.req.query('order') === 'asc' ? 'asc' : 'desc';
  return c.json(store.listLineageEvents(meta.headTurnId, { limit, offset, order }));
});

app.get('/api/saves/:id/search', (c) => {
  const store = openSave(c.req.param('id'));
  const q = (c.req.query('q') || '').trim();
  if (!q) return c.json({ error: '请输入检索关键词' }, 400);
  const scope = c.req.query('scope') === 'all' ? 'all' : 'lineage';
  const rawLimit = Number(c.req.query('limit') ?? 30);
  const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(100, Math.floor(rawLimit)) : 30;
  return c.json(store.searchProse({ q, scope, limit }));
});

app.get('/api/saves/:id/bookmarks', (c) => {
  const store = openSave(c.req.param('id'));
  return c.json({ bookmarks: store.listBookmarksWithTurn(store.getMeta().headTurnId) });
});

app.get('/api/saves/:id/bookmarks/export', (c) => {
  const store = openSave(c.req.param('id'));
  const meta = store.getMeta();
  const wpMeta = openWorldPack(meta.worldPackId).getMeta();
  const preset = presetEngine.get(meta.presetId) || presetEngine.list()[0];
  const mergedRules = mergeTextRules(getGlobalTextRules(), preset?.textRules, wpMeta.textRules);
  const md = store.exportBookmarksMarkdown(wpMeta.title, meta.headTurnId, wpMeta, mergedRules);
  return c.text(md, 200, {
    'content-type': 'text/markdown; charset=utf-8',
    'content-disposition': `attachment; filename="${encodeURIComponent(`${meta.title}-收藏`)}.md"`,
  });
});

app.post('/api/saves/:id/bookmarks', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    turnId?: string;
    note?: string;
    tags?: string[];
  };
  const turnId = String(body.turnId || '').trim();
  if (!turnId) return c.json({ error: '缺少 turnId' }, 400);
  return lifecycle.mutateContentInPlace({
    rawSaveId: c.req.param('id'),
    label: '创建收藏',
    drain: { kind: 'none' },
    abortCopilot: false,
    run: (store) => {
      if (!store.getTurn(turnId)) return c.json({ error: 'Turn not found' }, 404);
      if (store.getBookmarkByTurnId(turnId)) return c.json({ error: '该回已收藏' }, 409);
      const bookmark = store.createBookmark(turnId, body.note, body.tags);
      return c.json({ bookmark }, 201);
    },
  });
});

app.patch('/api/saves/:id/bookmarks/:bookmarkId', async (c) => {
  const bookmarkId = c.req.param('bookmarkId');
  const body = (await c.req.json().catch(() => ({}))) as { note?: string | null; tags?: string[] };
  return lifecycle.mutateContentInPlace({
    rawSaveId: c.req.param('id'),
    label: '修改收藏',
    drain: { kind: 'none' },
    abortCopilot: false,
    run: (store) => {
      const bookmark = store.updateBookmark(bookmarkId, {
        note: body.note,
        tags: body.tags,
      });
      if (!bookmark) return c.json({ error: 'Bookmark not found' }, 404);
      return c.json({ bookmark });
    },
  });
});

app.delete('/api/saves/:id/bookmarks/by-turn/:turnId', (c) => {
  const turnId = c.req.param('turnId');
  return lifecycle.mutateContentInPlace({
    rawSaveId: c.req.param('id'),
    label: '移除收藏',
    drain: { kind: 'none' },
    abortCopilot: false,
    run: (store) => {
      const deleted = store.deleteBookmarkByTurnId(turnId);
      return c.json({ ok: true, deleted });
    },
  });
});

app.delete('/api/saves/:id/bookmarks/:bookmarkId', (c) => {
  const bookmarkId = c.req.param('bookmarkId');
  return lifecycle.mutateContentInPlace({
    rawSaveId: c.req.param('id'),
    label: '删除收藏',
    drain: { kind: 'none' },
    abortCopilot: false,
    run: (store) => {
      const deleted = store.deleteBookmark(bookmarkId);
      if (!deleted) return c.json({ error: 'Bookmark not found' }, 404);
      return c.json({ ok: true });
    },
  });
});

// ==================== Batch 6C 外置大脑：话题 / 消息 / 只读研讨 ====================

function rejectIfSaveBusy(c: Context, saveId: string): Response | null {
  if (!lifecycle.isBusy(saveId)) return null;
  return c.json(
    {
      error: `存档正在执行「${lifecycle.getActiveOperation(saveId) || '操作'}」，请稍候再操作外置大脑`,
      code: 'SAVE_BUSY',
    },
    409,
  );
}

app.get('/api/saves/:id/copilot/topics', (c) => {
  const store = openSave(c.req.param('id'));
  return c.json({ topics: store.listCopilotTopics() });
});

app.post('/api/saves/:id/copilot/topics', async (c) => {
  const store = openSave(c.req.param('id'));
  const body = (await c.req.json().catch(() => ({}))) as { title?: unknown };
  const meta = store.getMeta();
  const busy = rejectIfSaveBusy(c, meta.id);
  if (busy) return busy;
  const topic = store.createCopilotTopic({
    title: body.title,
    anchorTurnId: meta.headTurnId,
  });
  return c.json({ topic }, 201);
});

app.patch('/api/saves/:id/copilot/topics/:topicId', async (c) => {
  const store = openSave(c.req.param('id'));
  const body = (await c.req.json().catch(() => ({}))) as { title?: unknown };
  const busy = rejectIfSaveBusy(c, store.getMeta().id);
  if (busy) return busy;
  const topic = store.renameCopilotTopic(c.req.param('topicId'), body.title);
  if (!topic) return c.json({ error: 'Topic not found' }, 404);
  return c.json({ topic });
});

app.delete('/api/saves/:id/copilot/topics/:topicId', (c) => {
  const store = openSave(c.req.param('id'));
  const meta = store.getMeta();
  const busy = rejectIfSaveBusy(c, meta.id);
  if (busy) return busy;
  const topicId = c.req.param('topicId');
  if (copilotInFlight.has(`${meta.id}::${topicId}`)) {
    return c.json({ error: '该话题正在生成回复，请先中止或等待完成' }, 409);
  }
  const deleted = store.deleteCopilotTopic(topicId);
  if (!deleted) return c.json({ error: 'Topic not found' }, 404);
  return c.json({ ok: true });
});

app.delete('/api/saves/:id/copilot/topics/:topicId/messages', (c) => {
  const store = openSave(c.req.param('id'));
  const meta = store.getMeta();
  const busy = rejectIfSaveBusy(c, meta.id);
  if (busy) return busy;
  const topicId = c.req.param('topicId');
  if (copilotInFlight.has(`${meta.id}::${topicId}`)) {
    return c.json({ error: '该话题正在生成回复，请先中止或等待完成' }, 409);
  }
  const deleted = store.clearCopilotMessages(topicId);
  return c.json({ ok: true, deleted });
});

app.get('/api/saves/:id/copilot/topics/:topicId/messages', (c) => {
  const store = openSave(c.req.param('id'));
  const topic = store.getCopilotTopic(c.req.param('topicId'));
  if (!topic) return c.json({ error: 'Topic not found' }, 404);
  return c.json({ topic, messages: store.listCopilotMessages(topic.id) });
});

app.delete('/api/saves/:id/copilot/messages/:messageId', (c) => {
  const store = openSave(c.req.param('id'));
  const meta = store.getMeta();
  const busy = rejectIfSaveBusy(c, meta.id);
  if (busy) return busy;
  const msg = store.getCopilotMessage(c.req.param('messageId'));
  if (!msg) return c.json({ error: 'Message not found' }, 404);
  if (copilotInFlight.has(`${meta.id}::${msg.topicId}`)) {
    return c.json({ error: '该话题正在生成回复，请先中止或等待完成' }, 409);
  }
  const deleted = store.deleteCopilotMessage(msg.id);
  if (!deleted) return c.json({ error: 'Message not found' }, 404);
  return c.json({ ok: true, message: deleted });
});

app.post('/api/saves/:id/copilot/chat', async (c) => {
  const store = openSave(c.req.param('id'));
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const topicId = String(body.topicId || '').trim();
  const topic = store.getCopilotTopic(topicId);
  if (!topic) return c.json({ error: 'Topic not found' }, 404);
  const question = readCopilotQuestion(body.question);
  if (!question) return c.json({ error: '请输入你的问题' }, 400);
  const meta = store.getMeta();
  const busy = rejectIfSaveBusy(c, meta.id);
  if (busy) return busy;
  const expectedRevision =
    typeof body.expectedRevision === 'number' && Number.isFinite(body.expectedRevision)
      ? Math.floor(body.expectedRevision)
      : undefined;
  if (expectedRevision !== undefined && meta.timelineRevision !== expectedRevision) {
    return c.json(
      {
        error: '时间线已变更，请先同步最新进度再提问',
        code: 'REVISION_CONFLICT',
        currentRevision: meta.timelineRevision,
      },
      409,
    );
  }
  if (copilotInFlight.has(`${meta.id}::${topicId}`)) {
    return c.json({ error: '该话题正在生成回复，请稍候或先中止上一条' }, 409);
  }
  return respondCopilotSse(c, {
    saveId: meta.id,
    topicId,
    question,
    history: [],
    persona: readCopilotPersona(body.persona),
    unlockHiddenLore: body.unlockHiddenLore === true,
    deepPass0: body.deepPass0 !== false,
    expectedRevision: meta.timelineRevision,
    beforeStream: ({ store: s, meta: latestMeta }) => {
      const all = s.listCopilotMessages(topicId);
      const history = all.filter((m) => m.role !== 'error');
      const userMessage = s.appendCopilotMessage({
        topicId,
        anchorTurnId: latestMeta.headTurnId,
        role: 'user',
        content: question,
      });
      if (topic.title === '新话题' && !all.some((m) => m.role === 'user')) {
        s.renameCopilotTopic(topicId, question.slice(0, 24), latestMeta.headTurnId);
      }
      return {
        history,
        expectedRevision: latestMeta.timelineRevision,
        userMessage,
      };
    },
  });
});

app.post('/api/saves/:id/copilot/messages/:messageId/retry', async (c) => {
  const store = openSave(c.req.param('id'));
  const message = store.getCopilotMessage(c.req.param('messageId'));
  if (!message) return c.json({ error: 'Message not found' }, 404);
  if (message.role !== 'error') return c.json({ error: '仅失败消息支持重试' }, 400);
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const topic = store.getCopilotTopic(message.topicId);
  if (!topic) return c.json({ error: 'Topic not found' }, 404);
  const meta = store.getMeta();
  const saveId = meta.id;
  const busy = rejectIfSaveBusy(c, saveId);
  if (busy) return busy;
  const expectedRevision =
    typeof body.expectedRevision === 'number' && Number.isFinite(body.expectedRevision)
      ? Math.floor(body.expectedRevision)
      : undefined;
  if (expectedRevision !== undefined && meta.timelineRevision !== expectedRevision) {
    return c.json(
      {
        error: '时间线已变更，请先同步最新进度再重试',
        code: 'REVISION_CONFLICT',
        currentRevision: meta.timelineRevision,
      },
      409,
    );
  }
  if (copilotInFlight.has(`${saveId}::${message.topicId}`)) {
    return c.json({ error: '该话题正在生成回复，请稍候或先中止上一条' }, 409);
  }
  const preCheckList = store.listCopilotMessages(message.topicId).filter((m) => m.id !== message.id);
  let preLastUserIdx = -1;
  for (let i = preCheckList.length - 1; i >= 0; i -= 1) {
    if (preCheckList[i].role === 'user') {
      preLastUserIdx = i;
      break;
    }
  }
  if (preLastUserIdx < 0) return c.json({ error: '没有可重试的问题' }, 400);

  return respondCopilotSse(c, {
    saveId,
    topicId: message.topicId,
    question: preCheckList[preLastUserIdx].content,
    history: preCheckList.slice(0, preLastUserIdx).filter((m) => m.role !== 'error'),
    persona: readCopilotPersona(body.persona),
    unlockHiddenLore: body.unlockHiddenLore === true,
    deepPass0: body.deepPass0 !== false,
    expectedRevision: meta.timelineRevision,
    beforeStream: ({ store: s, meta: latestMeta }) => {
      s.deleteCopilotMessage(message.id);
      const all = s.listCopilotMessages(message.topicId);
      let lastUserIdx = -1;
      for (let i = all.length - 1; i >= 0; i -= 1) {
        if (all[i].role === 'user') {
          lastUserIdx = i;
          break;
        }
      }
      if (lastUserIdx < 0) {
        throw new Error('没有可重试的问题');
      }
      const lastUser =
        s.updateCopilotMessage(all[lastUserIdx].id, {
          anchorTurnId: latestMeta.headTurnId,
        }) || all[lastUserIdx];
      return {
        question: lastUser.content,
        history: all.slice(0, lastUserIdx).filter((m) => m.role !== 'error'),
        expectedRevision: latestMeta.timelineRevision,
      };
    },
  });
});

app.post('/api/saves/:id/copilot/messages/:messageId/edit-resend', async (c) => {
  const store = openSave(c.req.param('id'));
  const message = store.getCopilotMessage(c.req.param('messageId'));
  if (!message) return c.json({ error: 'Message not found' }, 404);
  if (message.role !== 'user') return c.json({ error: '仅玩家提问支持编辑重发' }, 400);
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const question = readCopilotQuestion(body.question);
  if (!question) return c.json({ error: '请输入你的问题' }, 400);
  const meta = store.getMeta();
  const saveId = meta.id;
  const busy = rejectIfSaveBusy(c, saveId);
  if (busy) return busy;
  const expectedRevision =
    typeof body.expectedRevision === 'number' && Number.isFinite(body.expectedRevision)
      ? Math.floor(body.expectedRevision)
      : undefined;
  if (expectedRevision !== undefined && meta.timelineRevision !== expectedRevision) {
    return c.json(
      {
        error: '时间线已变更，请先同步最新进度再编辑重发',
        code: 'REVISION_CONFLICT',
        currentRevision: meta.timelineRevision,
      },
      409,
    );
  }
  if (copilotInFlight.has(`${saveId}::${message.topicId}`)) {
    return c.json({ error: '该话题正在生成回复，请稍候或先中止上一条' }, 409);
  }
  return respondCopilotSse(c, {
    saveId,
    topicId: message.topicId,
    question,
    history: [],
    persona: readCopilotPersona(body.persona),
    unlockHiddenLore: body.unlockHiddenLore === true,
    deepPass0: body.deepPass0 !== false,
    expectedRevision: meta.timelineRevision,
    beforeStream: ({ store: s, meta: latestMeta }) => {
      const all = s.listCopilotMessages(message.topicId);
      const idx = all.findIndex((m) => m.id === message.id);
      const history = idx >= 0 ? all.slice(0, idx).filter((m) => m.role !== 'error') : [];
      const updated = s.updateCopilotMessage(message.id, {
        content: question,
        meta: null,
        anchorTurnId: latestMeta.headTurnId,
      })!;
      s.truncateCopilotMessagesAfter(message.topicId, message.id);
      return {
        history,
        expectedRevision: latestMeta.timelineRevision,
        userMessage: updated,
      };
    },
  });
});

app.get('/api/saves/:id/ui-state', (c) => {
  const store = openSave(c.req.param('id'));
  return c.json({ uiState: store.getSaveUiState() });
});

app.patch('/api/saves/:id/ui-state', async (c) => {
  const store = openSave(c.req.param('id'));
  const patch = (await c.req.json().catch(() => ({}))) as SaveUiStatePatch;
  const uiState = store.patchSaveUiState(patch);
  return c.json({ uiState });
});

app.patch('/api/saves/:id', async (c) => {
  const body = (await c.req.json()) as { title?: string; presetId?: string };
  return lifecycle.mutateContentInPlace({
    rawSaveId: c.req.param('id'),
    label: '修改存档信息',
    drain: { kind: 'none' },
    abortCopilot: false,
    run: (store) => {
      if (body.title !== undefined) {
        store.renameSave(body.title);
      }
      if (body.presetId !== undefined) {
        store.updatePresetId(body.presetId);
      }
      return c.json({ meta: store.getMeta() });
    },
  });
});

app.patch('/api/saves/:id/opening', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    openingId?: string;
    updateTitle?: boolean;
    expectedRevision?: number;
  };
  const openingId = String(body.openingId || '').trim();
  if (!openingId) return c.json({ error: '请指定开场白 openingId' }, 400);
  const expectedRevision =
    typeof body.expectedRevision === 'number' && Number.isFinite(body.expectedRevision)
      ? Math.floor(body.expectedRevision)
      : undefined;

  const { store } = await lifecycle.switchOpening({
    rawSaveId: c.req.param('id'),
    expectedRevision,
    prepare: (_store, meta) => {
      const wp = openWorldPack(meta.worldPackId);
      const wpMeta = wp.getMeta();
      const chosenOpening = wp.listOpenings().find((o) => o.id === openingId);
      if (!chosenOpening) {
        throw new SaveLifecycleHttpError('未找到指定开场白', 404);
      }

      const initialState = alignInitialStateWithMeta(wp.getInitialState(), wpMeta);
      if (chosenOpening.initialLocation) {
        initialState.world.location = chosenOpening.initialLocation;
        if (resolveWorldCapabilities(wpMeta).regions) {
          const openingRegion = resolveCurrentRegion(
            chosenOpening.initialLocation,
            wpMeta,
            wp.listEntities(),
          );
          if (openingRegion) initialState.world.region = openingRegion;
        }
      }
      if (chosenOpening.initialWeather) initialState.world.weather = chosenOpening.initialWeather;

      const cleanTitlePrefix = wpMeta.title.split(/[（(]/)[0].trim().slice(0, 14) || wpMeta.title.slice(0, 14);
      const cleanOpeningPrefix =
        chosenOpening.title.split(/[（(]/)[0].trim().slice(0, 12) || chosenOpening.title.slice(0, 12);
      const shouldUpdateTitle =
        body.updateTitle !== false && meta.title.startsWith(`${cleanTitlePrefix} · `);

      return {
        openingId: chosenOpening.id,
        openingProse: chosenOpening.content,
        initialState,
        ...(shouldUpdateTitle ? { title: `${cleanTitlePrefix} · ${cleanOpeningPrefix}` } : {}),
      };
    },
  });
  return c.json(buildSaveDetailResponse(store));
});

app.delete('/api/saves/:id', async (c) => {
  const id = c.req.param('id').replace(/[^a-zA-Z0-9_\-]/g, '_');
  await lifecycle.deleteSaveCompletely(id);
  return c.json({ ok: true });
});

// ==================== FloorMemory & OpenLoops CRUD (P3.1) ====================

app.get('/api/saves/:id/memories', (c) => {
  const store = openSave(c.req.param('id'));
  const meta = store.getMeta();
  const q = c.req.query('q') || '';
  const arcTag = c.req.query('arcTag') || '';
  const entity = c.req.query('entity') || '';
  const res = store.listAllLineageFloorMemories(meta.headTurnId, { q, arcTag, entity });
  return c.json(res);
});

app.patch('/api/saves/:id/memories/:memoryId', async (c) => {
  const memoryId = c.req.param('memoryId');
  const body = (await c.req.json()) as Partial<FloorMemoryRecord>;
  return lifecycle.mutateContentInPlace({
    rawSaveId: c.req.param('id'),
    label: '修改记忆卡片',
    drain: { kind: 'save_idle' },
    abortCopilot: true,
    validate: (store) => {
      if (!store.getFloorMemoryById(memoryId)) {
        throw new SaveLifecycleHttpError('Memory not found', 404);
      }
    },
    run: async (store) => {
      const updated = store.patchFloorMemory(memoryId, body, { markAsUser: true });
      if (!updated) return c.json({ error: 'Memory not found' }, 404);

      const memSurface = [
        `[第${updated.turnIndex}回·${updated.eraDate}·${updated.location}]${updated.arcTag ? ` 〔事件弧:${updated.arcTag}〕` : ''} ${updated.summary}`,
        updated.presentEntities.length > 0 ? `在场：${updated.presentEntities.join('、')}` : '',
        updated.keyActions.length > 0
          ? `动作：${updated.keyActions.map((a) => `${a.actor}${a.target ? `→${a.target}` : ''}:${a.action}(${a.outcome})`).join('；')}`
          : '',
        updated.exactQuotes.length > 0
          ? `原话：${updated.exactQuotes.map((q) => `${q.speaker}“${q.quote}”`).join('；')}`
          : '',
        updated.commitments.length > 0 ? `承诺悬念：${updated.commitments.join('；')}` : '',
        updated.infoTransfers.length > 0
          ? `信息传递：${updated.infoTransfers.map((t) => `${t.from}→${t.to}:${t.content}`).join('；')}`
          : '',
        updated.notableDetails && updated.notableDetails.length > 0
          ? `微细节：${updated.notableDetails.join('；')}`
          : '',
        updated.privateNotes ? `私密算计：${updated.privateNotes}` : '',
      ]
        .filter(Boolean)
        .join(' ');

      const emb = await embedSingle(memSurface);
      if (emb) {
        if (!store.getFloorMemoryById(memoryId)) {
          return c.json({ error: 'Memory not found' }, 404);
        }
        const finalMem = store.patchFloorMemory(memoryId, {}, { embedding: emb, markAsUser: true }) || updated;
        return c.json({ memory: finalMem });
      }
      if (getEngineConfig().embedding.apiKey) {
        const notice: PipelineNotice = {
          id: `ntc_mem_${Date.now().toString(36)}`,
          level: 'warn',
          stage: '记忆纠错 · 向量更新',
          title: `第 ${updated.turnIndex} 回人工记忆已保存并锁定，但向量重算失败（暂保留旧向量）`,
          detail: getLastEmbeddingError() || undefined,
          turnId: updated.turnId,
          turnIndex: updated.turnIndex,
          createdAt: Date.now(),
        };
        return c.json({ memory: updated, notice });
      }
      return c.json({ memory: updated });
    },
  });
});

app.delete('/api/saves/:id/memories/:memoryId', (c) => {
  const memoryId = c.req.param('memoryId');
  const rawMode = c.req.query('mode');
  const mode: 'suppress' | 'purge' = rawMode === 'purge' ? 'purge' : 'suppress';
  return lifecycle.mutateContentInPlace({
    rawSaveId: c.req.param('id'),
    label: '删除记忆卡片',
    drain: { kind: 'save_idle' },
    abortCopilot: true,
    validate: (store) => {
      if (!store.getFloorMemoryById(memoryId)) {
        throw new SaveLifecycleHttpError('Memory not found', 404);
      }
    },
    run: (store) => {
      const ok = store.deleteFloorMemory(memoryId, mode);
      if (!ok) return c.json({ error: 'Memory not found' }, 404);
      return c.json({ ok: true, mode });
    },
  });
});

app.post('/api/saves/:id/open-loops', async (c) => {
  const body = (await c.req.json()) as Partial<OpenLoopItem>;
  if (!body.title?.trim()) return c.json({ error: '事项标题不能为空' }, 400);
  return lifecycle.mutateContentInPlace({
    rawSaveId: c.req.param('id'),
    label: '新增伏笔事项',
    drain: { kind: 'save_idle' },
    abortCopilot: true,
    run: (store, meta) => {
      const wp = openWorldPack(meta.worldPackId);
      const loopId = body.loopId?.trim() || `loop_${crypto.randomBytes(4).toString('hex')}`;
      const inserted = store.appendDomainEvents(meta.headTurnId, [
        {
          source: 'user_edit',
          payload: {
            type: 'OPEN_LOOP_UPSERTED',
            loopId,
            kind: body.kind || 'task',
            title: body.title!.trim(),
            detail: body.detail?.trim() || body.title!.trim(),
            owner: body.owner?.trim() || undefined,
            counterparty: body.counterparty?.trim() || undefined,
            dueHint: body.dueHint?.trim() || undefined,
            triggerAfterDay:
              typeof body.triggerAfterDay === 'number' && Number.isFinite(body.triggerAfterDay)
                ? Math.max(0, Math.round(body.triggerAfterDay))
                : undefined,
            exactQuote: body.exactQuote?.trim() || undefined,
            status: body.status || 'open',
            tensionStage: body.tensionStage,
            resolutionNote: body.resolutionNote?.trim() || undefined,
          },
        },
      ]);
      const state = projectCanonicalState(store, wp, meta.headTurnId);
      return c.json({ event: inserted[0], openLoops: state.openLoops, state }, 201);
    },
  });
});

app.patch('/api/saves/:id/open-loops/:loopId', async (c) => {
  const loopId = c.req.param('loopId');
  const body = (await c.req.json()) as Partial<Omit<OpenLoopItem, 'owner' | 'counterparty' | 'dueHint' | 'resolutionNote' | 'triggerAfterDay' | 'tensionStage'>> & {
    owner?: string | null;
    counterparty?: string | null;
    dueHint?: string | null;
    resolutionNote?: string | null;
    triggerAfterDay?: number | null;
    tensionStage?: OpenLoopItem['tensionStage'] | null;
  };
  return lifecycle.mutateContentInPlace({
    rawSaveId: c.req.param('id'),
    label: '更新伏笔事项',
    drain: { kind: 'save_idle' },
    abortCopilot: true,
    run: (store, meta) => {
      const wp = openWorldPack(meta.worldPackId);
      const curState = projectCanonicalState(store, wp, meta.headTurnId);
      const existing = curState.openLoops.find((l) => l.loopId === loopId);
      if (!existing) return c.json({ error: `OpenLoop not found: ${loopId}` }, 404);

      const clearFields: Array<'owner' | 'counterparty' | 'dueHint' | 'resolutionNote' | 'triggerAfterDay' | 'tensionStage'> = [];
      if (body.owner === null || body.owner?.trim() === '') clearFields.push('owner');
      if (body.counterparty === null || body.counterparty?.trim() === '') clearFields.push('counterparty');
      if (body.dueHint === null || body.dueHint?.trim() === '') clearFields.push('dueHint');
      if (body.resolutionNote === null || body.resolutionNote?.trim() === '') clearFields.push('resolutionNote');
      if (body.triggerAfterDay === null) clearFields.push('triggerAfterDay');
      if (body.tensionStage === null) clearFields.push('tensionStage');

      const inserted = store.appendDomainEvents(meta.headTurnId, [
        {
          source: 'user_edit',
          payload: {
            type: 'OPEN_LOOP_UPSERTED',
            loopId,
            kind: body.kind ?? existing.kind,
            title: body.title !== undefined ? body.title.trim() || existing.title : existing.title,
            detail: body.detail !== undefined ? body.detail.trim() || existing.detail : existing.detail,
            owner: body.owner !== undefined ? body.owner?.trim() || undefined : existing.owner,
            counterparty:
              body.counterparty !== undefined ? body.counterparty?.trim() || undefined : existing.counterparty,
            dueHint: body.dueHint !== undefined ? body.dueHint?.trim() || undefined : existing.dueHint,
            triggerAfterDay:
              body.triggerAfterDay !== undefined
                ? typeof body.triggerAfterDay === 'number' && Number.isFinite(body.triggerAfterDay)
                  ? Math.max(0, Math.round(body.triggerAfterDay))
                  : undefined
                : existing.triggerAfterDay,
            exactQuote: body.exactQuote !== undefined ? body.exactQuote.trim() || undefined : existing.exactQuote,
            status: body.status ?? existing.status,
            tensionStage: body.tensionStage === null ? undefined : body.tensionStage ?? existing.tensionStage,
            resolutionNote:
              body.resolutionNote !== undefined ? body.resolutionNote?.trim() || undefined : existing.resolutionNote,
            ...(clearFields.length > 0 ? { clearFields } : {}),
          },
        },
      ]);
      const state = projectCanonicalState(store, wp, meta.headTurnId);
      return c.json({ event: inserted[0], openLoops: state.openLoops, state });
    },
  });
});

app.get('/api/saves/:id/inspect/list', (c) => {
  const store = openSave(c.req.param('id'));
  const meta = store.getMeta();
  return c.json({ turns: store.listInspectableTurns(meta.headTurnId) });
});

app.post('/api/saves/:id/preset', async (c) => {
  const { presetId } = (await c.req.json()) as { presetId: string };
  return lifecycle.mutateContentInPlace({
    rawSaveId: c.req.param('id'),
    label: '切换叙事预设',
    drain: { kind: 'none' },
    abortCopilot: false,
    run: (store) => {
      store.updatePresetId(presetId);
      return c.json({ meta: store.getMeta() });
    },
  });
});

// ==================== 物理回滚 / 克隆分叉 / 原子重续 ====================

app.delete('/api/saves/:id/turns/:turnId', async (c) => {
  const rawSaveId = c.req.param('id');
  const turnId = c.req.param('turnId');
  const rawQueryRev = c.req.query('expectedRevision');
  const body = (await c.req.json().catch(() => ({}))) as { expectedRevision?: number };
  const expectedRevision =
    typeof body.expectedRevision === 'number' && Number.isFinite(body.expectedRevision)
      ? Math.floor(body.expectedRevision)
      : rawQueryRev !== undefined && rawQueryRev !== '' && Number.isFinite(Number(rawQueryRev))
        ? Math.floor(Number(rawQueryRev))
        : undefined;

  const { store, result } = await lifecycle.deleteTurn({
    rawSaveId,
    turnId,
    expectedRevision,
  });
  return c.json({
    removedTurnIds: result.removedTurnIds,
    removedCount: result.removedCount,
    restoredDraft: result.restoredDraft,
    timelineRevision: result.meta.timelineRevision,
    detail: buildSaveDetailResponse(store),
  });
});

app.post('/api/saves/:id/fork', async (c) => {
  const rawSaveId = c.req.param('id');
  const body = (await c.req.json().catch(() => ({}))) as { turnId?: string; title?: string };
  const turnId = String(body.turnId || '').trim();
  if (!turnId) return c.json({ error: '请指定分叉目标 turnId' }, 400);

  const forked = await lifecycle.forkSave({
    rawSaveId,
    turnId,
    title: body.title,
  });
  return c.json({
    newSaveId: forked.newSaveId,
    title: forked.title,
    targetTurnId: forked.targetTurnId,
    detail: buildSaveDetailResponse(forked.newStore),
  });
});

// ==================== Inline Prose Edit, Export Markdown, Manual State & Manual Dictionary ====================

app.get('/api/saves/:id/turns/:turnId/inspect', (c) => {
  const store = openSave(c.req.param('id'));
  const turnId = c.req.param('turnId');
  const turn = store.getTurn(turnId);
  if (!turn) return c.json({ error: 'Turn not found' }, 404);

  const saved = store.getTurnInspectSnapshot(turnId);
  if (saved) {
    return c.json({ available: true, snapshot: saved });
  }

  // 无完整快照（例如该回合在引擎出错时落库）则不伪造数据
  return c.json({ available: false, snapshot: null });
});

app.get('/api/saves/:id/aftermath-status', (c) => {
  const id = c.req.param('id').replace(/[^a-zA-Z0-9_\-]/g, '_');
  return c.json({ aftermathStatus: lifecycle.getAftermathStatus(id) });
});

app.patch('/api/saves/:id/turns/:turnId', async (c) => {
  const rawSaveId = c.req.param('id');
  const turnId = c.req.param('turnId');
  const { proseText } = (await c.req.json()) as { proseText: string };
  return lifecycle.mutateContentInPlace({
    rawSaveId,
    label: '编辑回合正文',
    drain: { kind: 'turn', turnId },
    abortCopilot: true,
    validate: (store, meta) => {
      if (!store.getTurn(turnId)) {
        throw new SaveLifecycleHttpError('Turn not found', 404);
      }
      const wpMeta = openWorldPack(meta.worldPackId).getMeta();
      const preset = presetEngine.get(meta.presetId) || presetEngine.list()[0];
      const textRules = mergeTextRules(getGlobalTextRules(), preset?.textRules, wpMeta.textRules);
      const cleaned = applyTextRules(String(proseText || ''), textRules, 'on_store');
      if (!cleaned.trim()) {
        throw new SaveLifecycleHttpError('正文经清洗后为空（不能只包含空白或控制标签）', 400);
      }
      return cleaned;
    },
    run: (store, _meta, cleaned) => {
      const updated = store.updateTurnProse(turnId, cleaned);
      if (!updated) return c.json({ error: 'Turn not found' }, 404);
      return c.json({ turn: updated });
    },
  });
});

app.post('/api/saves/:id/turns/:turnId/resync-aftermath', async (c) => {
  const rawSaveId = c.req.param('id');
  const turnId = c.req.param('turnId');
  const body = (await c.req.json().catch(() => ({}))) as { forceOverwriteUserMemory?: boolean };
  return lifecycle.mutateContentInPlace({
    rawSaveId,
    label: '重同步回合场记',
    drain: { kind: 'turn', turnId },
    abortCopilot: true,
    validate: (store, meta) => {
      const wp = openWorldPack(meta.worldPackId);
      const preset = presetEngine.get(meta.presetId) || presetEngine.list()[0];
      if (!preset) {
        throw new SaveLifecycleHttpError('Preset not found', 404);
      }
      const turn = store.getTurn(turnId);
      if (!turn || !turn.parentId) {
        throw new SaveLifecycleHttpError('Turn not found or cannot resync prologue', 404);
      }
      return { wp, preset, turn };
    },
    run: async (store, meta, validated) => {
      const saveId = meta.id;
      const { wp, preset, turn } = validated;
      const wpMeta = wp.getMeta();
      let resynced: Awaited<ReturnType<typeof resyncTurnAftermath>> | null = null;
      await lifecycle.enqueueAndWaitTurnResync({
        saveId,
        turnId,
        turnIndex: turn.turnIndex,
        proseVersion: turn.proseVersion,
        task: async (signal) => {
          resynced = await resyncTurnAftermath({
            meta: wpMeta,
            worldPackEntities: wp.listEntities(),
            preset,
            presetEngine,
            saveStore: store,
            turnId,
            forceOverwriteUserMemory: Boolean(body?.forceOverwriteUserMemory),
            onNotice: (n) => lifecycle.addNoticeForTurn(saveId, turnId, n),
            signal,
          });
          return resynced?.aborted ? { aborted: true } : undefined;
        },
        onTurnFailed: (tid) => {
          store.markTurnAftermathFailed(tid);
        },
      });

      if (!resynced || (resynced as { aborted?: boolean }).aborted) {
        return c.json({ error: '重同步期间正文再次发生变动，已自动取消过期写入' }, 409);
      }
      const finalRes = resynced as Awaited<ReturnType<typeof resyncTurnAftermath>>;
      return c.json({
        ok: true,
        turn: finalRes.turn,
        events: store.getTurnEvents(turnId),
        state: projectCanonicalState(store, wp, meta.headTurnId),
        contentRevision: store.getMeta().contentRevision,
        floorMemorySummary: finalRes.floorMemorySummary,
        l2VolumeCreated: finalRes.l2VolumeCreated,
        preservedUserMemory: finalRes.preservedUserMemory,
        degraded: finalRes.degraded,
        notices: finalRes.notices,
      });
    },
  });
});

app.patch('/api/saves/:id/volumes/:volumeId', async (c) => {
  const volumeId = c.req.param('volumeId');
  const parsed = z.object({
    title: z.string().trim().min(1, '卷宗标题不能为空').max(120),
    summaryText: z.string().trim().min(20, '卷宗摘要至少 20 字').max(20000),
  }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message || '卷宗参数无效' }, 400);
  }
  return lifecycle.mutateContentInPlace({
    rawSaveId: c.req.param('id'),
    label: '编辑阶段卷宗',
    drain: { kind: 'save_idle' },
    abortCopilot: true,
    validate: (store) => {
      if (!store.getL2VolumeById(volumeId)) {
        throw new SaveLifecycleHttpError(`L2 Volume not found: ${volumeId}`, 404);
      }
    },
    run: (store) => {
      const volume = store.updateL2Volume(volumeId, parsed.data);
      return c.json({ ok: true, volume });
    },
  });
});

app.post('/api/saves/:id/volumes/:volumeId/rebuild', async (c) => {
  const volumeId = c.req.param('volumeId');
  return lifecycle.mutateContentInPlace({
    rawSaveId: c.req.param('id'),
    label: '重建阶段卷宗',
    drain: { kind: 'save_idle' },
    abortCopilot: true,
    validate: (store) => {
      if (!store.getL2VolumeById(volumeId)) {
        throw new SaveLifecycleHttpError(`L2 Volume not found: ${volumeId}`, 404);
      }
    },
    run: async (store, meta) => {
      const wpMeta = openWorldPack(meta.worldPackId).getMeta();
      const preset = presetEngine.get(meta.presetId) || presetEngine.list()[0];
      const textRules = mergeTextRules(getGlobalTextRules(), preset?.textRules, wpMeta.textRules);
      const volume = await rebuildL2VolumeById({
        saveStore: store,
        volumeId,
        textRules,
        signal: c.req.raw.signal,
      });
      return c.json({ ok: true, volume });
    },
  });
});

app.get('/api/saves/:id/export', (c) => {
  const store = openSave(c.req.param('id'));
  const meta = store.getMeta();
  const wp = openWorldPack(meta.worldPackId);
  const wpMeta = wp.getMeta();
  const preset = presetEngine.get(meta.presetId) || presetEngine.list()[0];
  const mergedRules = mergeTextRules(getGlobalTextRules(), preset?.textRules, wpMeta.textRules);
  const md = store.exportLineageMarkdown(
    wpMeta.title,
    meta.headTurnId,
    { meta: wpMeta, allEntities: wp.listEntities() },
    mergedRules,
  );
  return c.text(md, 200, {
    'content-type': 'text/markdown; charset=utf-8',
    'content-disposition': `attachment; filename="${encodeURIComponent(meta.title)}.md"`,
  });
});

app.get('/api/saves/:id/backup', async (c) => {
  const id = safeSaveKey(c.req.param('id'));
  const tmp = path.join(tmpDir, `${id}-${Date.now()}.sqlite`);
  const { title, buffer: buf } = await lifecycle.backupSave({ rawSaveId: id, tmpPath: tmp });
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
  return c.body(ab, 200, {
    'content-type': 'application/x-sqlite3',
    'content-disposition': `attachment; filename="${encodeURIComponent(title)}.sqlite"`,
    'content-length': String(buf.byteLength),
    'cache-control': 'no-store',
  });
});

app.post('/api/saves/import', async (c) => {
  const form = await c.req.formData().catch(() => null);
  const file = form?.get('file');
  if (!file || typeof file === 'string' || typeof (file as File).arrayBuffer !== 'function') {
    return c.json({ error: '请上传 .sqlite 存档备份文件' }, 400);
  }
  const blob = file as File;
  if (!blob.name.toLowerCase().endsWith('.sqlite')) {
    return c.json({ error: '仅支持导入 .sqlite 存档备份' }, 400);
  }
  if (blob.size > 1024 * 1024 * 1024) return c.json({ error: '文件过大' }, 413);
  const tmp = path.join(tmpDir, `import-save-${Date.now()}-${crypto.randomBytes(3).toString('hex')}.sqlite`);
  fs.writeFileSync(tmp, Buffer.from(await blob.arrayBuffer()));
  let probe: SaveStore | null = null;
  try {
    probe = new SaveStore(tmp);
    const meta = probe.getMeta();
    if (!fs.existsSync(path.join(worldPacksDir, `${safeWorldPackKey(meta.worldPackId)}.worldpack.sqlite`))) {
      return c.json({ error: `该存档依赖的作品「${meta.worldPackId}」不存在，请先导入作品` }, 400);
    }
    const newId = makeLocalId('save');
    const nextMeta = probe.replaceMetaForImport({
      id: newId,
      title: `${meta.title}（导入）`.slice(0, 120),
    });
    probe.checkpointAndPrepareForMove();
    probe = null;
    const final = path.join(savesDir, `${newId}.sqlite`);
    fs.renameSync(tmp, final);
    for (const ext of ['-wal', '-shm']) {
      const fp = `${tmp}${ext}`;
      if (fs.existsSync(fp)) fs.unlinkSync(fp);
    }
    return c.json({ meta: nextMeta }, 201);
  } catch (err) {
    if (err instanceof SchemaVersionError) {
      return c.json({ error: err.message }, 409);
    }
    return c.json({ error: `导入失败：${err instanceof Error ? err.message : String(err)}` }, 400);
  } finally {
    try {
      probe?.close();
    } catch {
      // ignore
    }
    for (const ext of ['', '-wal', '-shm']) {
      const fp = `${tmp}${ext}`;
      if (fs.existsSync(fp)) {
        try {
          fs.unlinkSync(fp);
        } catch {
          // ignore cleanup failure
        }
      }
    }
  }
});

app.post('/api/saves/:id/manual-event', async (c) => {
  const { instruction } = (await c.req.json()) as { instruction: string };
  if (!instruction?.trim()) return c.json({ error: '请输入修改指令' }, 400);
  return lifecycle.mutateContentInPlace({
    rawSaveId: c.req.param('id'),
    label: '手工修正世界状态',
    drain: { kind: 'save_idle' },
    abortCopilot: true,
    run: async (store, meta) => {
      const wp = openWorldPack(meta.worldPackId);
      const wpMeta = wp.getMeta();
      const allEntities = wp.listEntities();
      const curState = projectCanonicalState(store, wp, meta.headTurnId);
      const payloads = await parseManualStateInstruction({
        instruction: instruction.trim(),
        state: curState,
        meta: wpMeta,
        allEntities,
      });
      if (payloads.length === 0) {
        return c.json({ error: '未能从指令中解析出有效状态变动，请写得更具体些' }, 400);
      }
      const canon = new EntityCanonicalizer({
        entities: allEntities,
        state: curState,
      });
      const weCanon = new WorldEntityCanonicalizer({
        entities: allEntities,
        state: curState,
      });
      const inserted = store.appendDomainEvents(
        meta.headTurnId,
        payloads.map((p) => ({
          payload: weCanon.canonicalizeEvent(canon.canonicalizeEvent(p)),
          source: 'user_edit' as const,
        })),
      );
      let nextState = projectCanonicalState(store, wp, meta.headTurnId);
      const autoRes = appendAutoResolvedDirectivesAfterUserEdit({
        store,
        wp,
        headTurnId: meta.headTurnId,
        prevState: curState,
        state: nextState,
        wpMeta,
        allEntities,
        charCanonicalizer: canon,
        worldEntityCanonicalizer: weCanon,
        note: '手动指令变更触发确定性条件核销',
      });
      if (autoRes.extraEvents.length > 0) {
        inserted.push(...autoRes.extraEvents);
        nextState = autoRes.state;
      }

      return c.json({
        events: inserted,
        state: nextState,
      });
    },
  });
});

// ==================== Batch D-2: 确定性手动微调与一键核销 (user_edit, layer = 2) ====================

app.post('/api/saves/:id/director-sparks', async (c) => {
  const parsedBody = z.object({ focusHint: z.string().trim().max(200).optional() }).safeParse(await c.req.json().catch(() => ({})));
  if (!parsedBody.success) return c.json({ error: 'focusHint 必须是不超过 200 字的字符串' }, 400);
  let store: SaveStore;
  let worldPack: WorldPackStore;
  try {
    store = openSave(c.req.param('id'));
    const saveMeta = store.getMeta();
    worldPack = openWorldPack(saveMeta.worldPackId);
    const preset = presetEngine.get(saveMeta.presetId);
    if (!preset) return c.json({ error: 'Preset not found' }, 404);
    const frame = buildSharedContextFrame({ saveStore: store, worldPack, targetTurnId: saveMeta.headTurnId, presetTextRules: preset.textRules });
    const state = frame.state;
    const cadence = resolveEffectiveNarrativeCadence(frame.wpMeta, preset);
    const latestTurn = frame.lineageTurns[frame.lineageTurns.length - 1];
    const presentCharacters = latestTurn?.directorSheet?.presentCharacters?.length
      ? latestTurn.directorSheet.presentCharacters
      : Object.entries(state.characters).filter(([, char]) => char.status === '活跃').map(([name]) => name);
    const loops = selectActiveOpenLoops(state.openLoops, state.world.elapsedDays, 80);
    const arcCompass = (state.director as (NonNullable<LiveWorldState['director']> & {
      arcCompass?: { goal?: string; milestones?: Array<{ text: string; done: boolean }> };
    }) | undefined)?.arcCompass;
    const context = {
      cadence,
      focusHint: parsedBody.data.focusHint,
      world: state.world,
      presentCharacters,
      activeLoops: loops.active.slice(-12).map((loop) => ({ id: loop.loopId, title: loop.title, detail: loop.detail, due: loop.triggerAfterDay !== undefined && state.world.elapsedDays >= loop.triggerAfterDay })),
      misconceptions: state.epistemicFacts.flatMap((fact) => fact.misconceptions || []).slice(0, 12),
      arcCompass,
      recentHistory: state.director?.pacing?.recentHistory.slice(-12) || [],
    };
    const cfg = getEngineConfig();
    try {
      const res = await callAnthropicJson<{ sparks?: unknown[] }>({
        endpoint: cfg.logic,
        system: [{ text: `你是造梦工坊的即时局势策划师。只输出严格 JSON：{"sparks":[{"id":"spark_1","title":"4-12字标题","triggerSource":"open_loop|epistemic|npc_agenda|world","setup":"30-100字纯局势起因骨架（只写客观变故/异常，禁止代写后续对话或结局）","occupyTurns":1,"severity":"ordinary|major","reincorporates":["关联伏笔或线索"]}]}。生成 3 条差异化 StorySpark：一条牵动旧伏笔或认知误解，一条来自在场角色私心，一条来自当地合理变故。不得复述 recentHistory，不得代写正文。` }],
        messages: [{ role: 'user', content: `${cadence === 'dialogue' ? '短句对话态：只给短小锐利的轻量钩子，occupyTurns 必须为 1。' : '长篇小说态：可给多段因果延展，occupyTurns 为 1 或 2。'}\n${JSON.stringify(context)}` }],
        effort: cfg.logic.fastEffort || 'low',
        timeoutMs: Math.min(60_000, cfg.logic.timeoutMs || 60_000),
      });
      const seenIds = new Set<string>();
      const sparks: StorySpark[] = [];
      for (const [index, raw] of (Array.isArray(res.data.sparks) ? res.data.sparks : []).entries()) {
        if (sparks.length >= 3) break;
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
        const rec = raw as Record<string, unknown>;
        const fallbackId = `spark_manual_${index + 1}_${Date.now().toString(36)}`;
        const title = typeof rec.title === 'string' && rec.title.trim()
          ? rec.title.trim()
          : typeof rec.name === 'string' ? rec.name.trim() : '';
        const setup = [rec.setup, rec.summary, rec.description, rec.premise, rec.hook]
          .find((value): value is string => typeof value === 'string' && value.trim().length > 0)?.trim() || '';
        const triggerSource = rec.triggerSource === 'open_loop' || rec.triggerSource === 'epistemic' ||
          rec.triggerSource === 'npc_agenda' || rec.triggerSource === 'world' || rec.triggerSource === 'custom'
          ? rec.triggerSource : 'custom';
        const rawOccupyTurns = Number(rec.occupyTurns);
        const occupyTurns = Number.isFinite(rawOccupyTurns) && rawOccupyTurns > 0
          ? cadence === 'dialogue' ? 1 : Math.min(2, Math.max(1, Math.round(rawOccupyTurns)))
          : 1;
        const severity = rec.severity === 'major' || rec.severity === 'ordinary' ? rec.severity : undefined;
        const reincorporates = Array.isArray(rec.reincorporates)
          ? Array.from(new Set(rec.reincorporates
            .filter((value): value is string => typeof value === 'string')
            .map((value) => value.trim())
            .filter(Boolean))).slice(0, 6)
          : undefined;
        const candidate = {
          ...rec,
          id: typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim() : fallbackId,
          source: 'manual_ai',
          title,
          setup,
          triggerSource,
          occupyTurns,
          ...(severity ? { severity } : {}),
          ...(reincorporates ? { reincorporates } : {}),
        };
        let parsed = StorySparkSchema.safeParse(candidate);
        if (parsed.success && seenIds.has(parsed.data.id)) {
          parsed = StorySparkSchema.safeParse({ ...candidate, id: fallbackId });
        }
        if (!parsed.success || seenIds.has(parsed.data.id)) continue;
        seenIds.add(parsed.data.id);
        sparks.push({ ...parsed.data, occupyTurns: cadence === 'dialogue' ? 1 : Math.min(2, Math.max(1, parsed.data.occupyTurns)) });
      }
      if (sparks.length === 0) return c.json({ error: '模型未返回有效的局势火花' }, 502);
      return c.json({ sparks, cadence });
    } catch (err) {
      return c.json({ error: `局势火花生成失败：${err instanceof Error ? err.message : String(err)}` }, 502);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (message.startsWith('Save not found:') || message.startsWith('WorldPack not found:')) {
      return c.json({ error: message }, 404);
    }
    throw err;
  }
});

app.post('/api/saves/:id/state-events', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    events?: unknown[];
    rejectIfAftermathBusy?: boolean;
  };
  if (!Array.isArray(body.events) || body.events.length === 0) {
    return c.json({ error: '请提供至少一条待写入的状态事件' }, 400);
  }
  if (body.events.length > 20) {
    return c.json({ error: '单次最多提交 20 条状态微调事件' }, 400);
  }
  const parsedPayloads: DomainEventPayload[] = [];
  for (let i = 0; i < body.events.length; i += 1) {
    const res = DomainEventSchema.safeParse(body.events[i]);
    if (!res.success) {
      return c.json(
        { error: `第 ${i + 1} 条事件格式非法：${res.error.issues.map((x) => x.message).join('；')}` },
        400,
      );
    }
    parsedPayloads.push(res.data);
  }

  return lifecycle.mutateContentInPlace({
    rawSaveId: c.req.param('id'),
    label: '手动微调状态',
    drain: { kind: 'save_idle' },
    abortCopilot: true,
    validate: (_store, meta) => {
      if (body.rejectIfAftermathBusy === true && lifecycle.getAftermathStatus(meta.id).busy) {
        throw new SaveLifecycleHttpError(
          '后台场记正在结算上一回合，请稍候片刻再写入状态',
          409,
          'AFTERMATH_BUSY',
        );
      }
      const wp = openWorldPack(meta.worldPackId);
      const wpMeta = wp.getMeta();
      const refCheck = validateUserStateEventsAgainstMeta(parsedPayloads, wpMeta);
      if (!refCheck.ok) {
        throw new SaveLifecycleHttpError(refCheck.error, 400, 'INVALID_STATE_EVENT_REF');
      }
      return { wp, wpMeta };
    },
    run: (store, meta, { wp, wpMeta }) => {
      const allEntities = wp.listEntities();
      const curState = projectCanonicalState(store, wp, meta.headTurnId);
      const canon = new EntityCanonicalizer({ entities: allEntities, state: curState });
      const weCanon = new WorldEntityCanonicalizer({ entities: allEntities, state: curState });

      const inserted = store.appendDomainEvents(
        meta.headTurnId,
        parsedPayloads.map((p) => ({
          payload: weCanon.canonicalizeEvent(canon.canonicalizeEvent(p)),
          source: 'user_edit' as const,
        })),
      );
      let nextState = projectCanonicalState(store, wp, meta.headTurnId);
      const autoRes = appendAutoResolvedDirectivesAfterUserEdit({
        store,
        wp,
        headTurnId: meta.headTurnId,
        prevState: curState,
        state: nextState,
        wpMeta,
        allEntities,
        charCanonicalizer: canon,
        worldEntityCanonicalizer: weCanon,
        note: '状态微调后满足确定性核销条件',
      });
      if (autoRes.extraEvents.length > 0) {
        inserted.push(...autoRes.extraEvents);
        nextState = autoRes.state;
      }

      const initSt = store.getInitialState();
      const currentRegion = resolveStickyCurrentRegion({
        currentLocation: nextState.world.location,
        currentWorldRegion: nextState.world.region,
        worldEntities: nextState.worldEntities,
        meta: wpMeta,
        allEntities,
        locationHistory: store.getLineageLocationHistory(meta.headTurnId),
        initialLocation: initSt.world.location,
        initialRegion: initSt.world.region,
      }).region;
      const liveDiag = computeSaveLiveDiagnostics({
        state: nextState,
        wpMeta,
        allEntities,
        currentRegion,
      });

      return c.json({
        events: inserted,
        state: nextState,
        directiveEvaluations: liveDiag.directiveEvaluations,
        activeModuleIds: liveDiag.activeModuleIds,
      });
    },
  });
});

// ==================== Batch D-3: 动态实体与野生 NPC 一键固化升格 ====================

app.post('/api/saves/:id/promote-entity', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    targetType?: 'world_entity' | 'character';
    mode?: 'save_only' | 'worldpack';
    onConflict?: 'reject' | 'merge';
    // 共同基础字段
    name?: string;
    comment?: string;
    aliases?: string[];
    region?: string;
    shortHook?: string;
    card?: string;
    content?: string;
    activationPolicy?: ActivationPolicy;
    directoryVisibility?: DirectoryVisibility;
    // world_entity 专用
    kind?: WorldEntityKind;
    status?: WorldEntityStatus;
    owner?: string;
    count?: number;
    tag?: string;
    // character 专用
    role?: string;
    tier?: 'core' | 'vip' | 'promoted' | 'minor';
    lifeStatus?: LifeStatus;
    location?: string;
    attitude?: string;
    cseCore?: string;
    cseAdaptive?: string;
    cseSituational?: string;
  };

  const targetType = body.targetType;
  const mode = body.mode === 'worldpack' ? 'worldpack' : 'save_only';
  const onConflict = body.onConflict === 'merge' ? 'merge' : 'reject';
  const rawName = String(body.name || '').trim();
  if ((targetType !== 'world_entity' && targetType !== 'character') || !rawName) {
    return c.json({ error: '请指定有效的固化目标类型与名称' }, 400);
  }

  return lifecycle.mutateContentInPlace({
    rawSaveId: c.req.param('id'),
    label: mode === 'worldpack' ? '固化实体并写回世界包' : '本档强化实体详卡',
    drain: { kind: 'save_idle' },
    abortCopilot: true,
    run: (store, meta) => {
      const wp = openWorldPack(meta.worldPackId);
      const wpMeta = wp.getMeta();
      const allEntities = wp.listEntities();
      const curState = projectCanonicalState(store, wp, meta.headTurnId);
      const aliases = Array.isArray(body.aliases)
        ? Array.from(new Set(body.aliases.map((x) => String(x || '').trim()).filter(Boolean)))
        : [];
      const cleanRegion = body.region?.trim() || undefined;
      const cleanCard = String(body.card || '').trim();
      const cleanContent = String(body.content || '').trim();
      const cleanShortHook = String(body.shortHook || '').trim();

      const resolveSafePromoteRegion = (
        rawReg: string | undefined,
        fallback?: string,
      ): string | undefined => {
        if (rawReg === undefined) return fallback;
        const trimmed = rawReg.trim();
        if (!trimmed || trimmed === '通用') return undefined;
        const norm = normalizeRegionName(trimmed, wpMeta);
        const declaredRegions = new Set((wpMeta.regions || []).map((r) => r.name).filter(Boolean));
        if (declaredRegions.size === 0 || declaredRegions.has(norm)) return norm;
        return undefined;
      };
      const validatePromoteDraftLint = (
        draftEntity: WorldPackEntity,
        hasExistingConflict: boolean,
      ): ReturnType<typeof lintWorldPack> | Response => {
        const lintSig = (issue: { code: string; targetId: string; message: string }) =>
          `${issue.code}::${issue.targetId}::${issue.message}`;
        const baseLint = lintWorldPack({
          meta: wpMeta,
          initialState: wp.getInitialState(),
          entities: allEntities,
          relations: wp.listRelations(),
          openings: wp.listOpenings(),
        });
        const baseSigs = new Set(baseLint.errors.map(lintSig));
        const draftEntities = hasExistingConflict
          ? allEntities.map((e) => (e.id === draftEntity.id ? draftEntity : e))
          : [...allEntities, draftEntity];
        const preLint = lintWorldPack({
          meta: wpMeta,
          initialState: wp.getInitialState(),
          entities: draftEntities,
          relations: wp.listRelations(),
          openings: wp.listOpenings(),
        });
        const blocking = preLint.errors.filter(
          (err) => err.targetId === draftEntity.id || !baseSigs.has(lintSig(err)),
        );
        if (blocking.length > 0) {
          return c.json(
            {
              error: `固化实体未通过世界包契约校验：${blocking.map((e) => e.message).join('；')}`,
              code: 'WORLDPACK_LINT_ERROR',
              lintReport: preLint,
            },
            400,
          );
        }
        return preLint;
      };

      if (targetType === 'world_entity') {
        const kind = body.kind;
        if (!kind || !['place', 'faction', 'item', 'rule'].includes(kind)) {
          return c.json({ error: '动态世界实体必须指定有效 kind（place/faction/item/rule）' }, 400);
        }
        const staticWeCanon = new WorldEntityCanonicalizer({ entities: allEntities });
        const weCanon = new WorldEntityCanonicalizer({ entities: allEntities, state: curState });
        const charCanon = new EntityCanonicalizer({ entities: allEntities, state: curState });
        const canonicalName = weCanon.canonicalizeName(kind, rawName) || rawName;
        const cleanComment = String(body.comment || '').trim() || canonicalName;
        const caps = resolveWorldCapabilities(wpMeta);

        let persistedEntity: WorldPackEntity | null = null;
        let lintReport: ReturnType<typeof lintWorldPack> | null = null;

        if (mode === 'worldpack') {
          if (!cleanCard || !cleanContent) {
            return c.json({ error: '写回 WorldPack 百科库时，摘要（card）与详卡正文（content）均不可为空' }, 400);
          }
          // 强制经 WorldEntityCanonicalizer 重名校验（含主名与全部别名）
          let conflictEntity =
            staticWeCanon.findStaticEntity(kind, canonicalName) ||
            staticWeCanon.findStaticEntity(kind, cleanComment);
          if (!conflictEntity) {
            for (const al of aliases) {
              const hit = staticWeCanon.findStaticEntity(kind, al);
              if (hit) {
                conflictEntity = hit;
                break;
              }
            }
          }
          if (conflictEntity && onConflict !== 'merge') {
            return c.json(
              {
                error: `WorldPack 中已存在同类型实体「${conflictEntity.comment}」，为防止重名分裂已拦截写入；可修改名称或选择合并更新`,
                code: 'ENTITY_CONFLICT',
                conflict: {
                  id: conflictEntity.id,
                  comment: conflictEntity.comment,
                  canonicalName: cleanEntityDisplayName(conflictEntity),
                  category: conflictEntity.category,
                },
              },
              409,
            );
          }

          const staticCategory = WORLD_ENTITY_TO_STATIC_CATEGORY[kind];
          const safeRegion = resolveSafePromoteRegion(body.region, conflictEntity?.region);
          const mergedAliases = Array.from(
            new Set([
              ...(conflictEntity?.aliases || []),
              ...aliases,
              ...(cleanComment !== canonicalName ? [canonicalName] : []),
            ]),
          ).filter((al) => al !== cleanComment);
          let activationPolicy: ActivationPolicy =
            body.activationPolicy === 'always' || body.activationPolicy === 'auto' || body.activationPolicy === 'semantic'
              ? body.activationPolicy
              : conflictEntity?.activationPolicy || (kind === 'rule' ? 'auto' : 'semantic');
          let nextTriggers = conflictEntity?.triggers;
          const nextAttachedLocations = conflictEntity?.attachedLocations || [];
          if (
            kind === 'rule' &&
            activationPolicy === 'auto' &&
            !hasAnyCondition(nextTriggers) &&
            nextAttachedLocations.length === 0
          ) {
            if (caps.regions && safeRegion) {
              nextTriggers = { requiredRegions: [safeRegion] };
            } else {
              activationPolicy = 'always';
            }
          }
          const directoryVisibility: DirectoryVisibility =
            body.directoryVisibility === 'always' || body.directoryVisibility === 'hidden' || body.directoryVisibility === 'auto'
              ? body.directoryVisibility
              : conflictEntity?.directoryVisibility || 'auto';

          const draftEntity: WorldPackEntity = {
            id: conflictEntity?.id || `ent_${kind}_${crypto.randomBytes(4).toString('hex')}`,
            comment: conflictEntity ? conflictEntity.comment : cleanComment,
            category: staticCategory,
            entityScope: conflictEntity?.entityScope || (kind === 'faction' ? 'group' : 'single'),
            minPhase: conflictEntity?.minPhase ?? 1,
            maxPhase: conflictEntity?.maxPhase ?? null,
            // 遵守契约 4.6：非角色实体严禁填人物主键入 mvuNames
            mvuNames: [],
            aliases: mergedAliases,
            keywords: Array.from(new Set([...(conflictEntity?.keywords || []), canonicalName, ...mergedAliases])),
            card: cleanCard,
            content: cleanContent,
            canonArcHints: conflictEntity?.canonArcHints || [],
            constant: activationPolicy === 'always',
            activationPolicy,
            directoryVisibility,
            shortHook: cleanShortHook || cleanCard.slice(0, 26),
            region: safeRegion,
            attachedLocations: nextAttachedLocations,
            triggers: nextTriggers,
            priority: conflictEntity?.priority ?? 60,
          };
          const lintOrResp = validatePromoteDraftLint(draftEntity, Boolean(conflictEntity));
          if (lintOrResp instanceof Response) return lintOrResp;
          persistedEntity = wp.upsertEntity(draftEntity);
          lintReport = lintOrResp;
        }

        const existingDyn = curState.worldEntities?.[makeWorldEntityKey(kind, canonicalName)];
        const upsertPayload: DomainEventPayload = {
          type: 'WORLD_ENTITY_UPSERTED',
          name: persistedEntity ? cleanEntityDisplayName(persistedEntity) : canonicalName,
          kind,
          status: body.status || existingDyn?.status || 'active',
          region: cleanRegion ?? existingDyn?.region,
          owner:
            body.owner !== undefined
              ? body.owner.trim()
                ? charCanon.canonicalizeName(body.owner.trim())
                : ''
              : existingDyn?.owner,
          count: body.count !== undefined ? body.count : existingDyn?.count,
          tag: body.tag !== undefined ? body.tag.trim() : existingDyn?.tag,
          summary: cleanCard || existingDyn?.summary || canonicalName,
          detail: cleanContent || existingDyn?.detail,
        };
        const inserted = store.appendDomainEvents(meta.headTurnId, [
          { source: 'user_edit', payload: upsertPayload },
        ]);
        const nextState = projectCanonicalState(store, wp, meta.headTurnId);
        return c.json({
          ok: true,
          mode,
          targetType,
          persistedEntity,
          lintReport,
          events: inserted,
          state: nextState,
        });
      }

      // targetType === 'character'
      const staticCharCanon = new EntityCanonicalizer({ entities: allEntities });
      const liveCharCanon = new EntityCanonicalizer({ entities: allEntities, state: curState });
      const canonicalName = liveCharCanon.canonicalizeName(rawName) || rawName;
      const existingChar = curState.characters[canonicalName];
      const cleanComment = String(body.comment || '').trim() || canonicalName;

      let persistedEntity: WorldPackEntity | null = null;
      let lintReport: ReturnType<typeof lintWorldPack> | null = null;

      if (mode === 'worldpack') {
        if (!cleanCard || !cleanContent) {
          return c.json({ error: '写回 WorldPack 百科库时，摘要（card）与详卡正文（content）均不可为空' }, 400);
        }
        const findStaticCharConflict = (candidate: string): WorldPackEntity | undefined => {
          if (!candidate.trim() || !staticCharCanon.hasKnownCharacter(candidate)) return undefined;
          const resolved = staticCharCanon.canonicalizeName(candidate);
          return allEntities.find(
            (e) =>
              e.category === 'character' &&
              (e.mvuNames.includes(resolved) ||
                e.aliases.includes(resolved) ||
                cleanEntityDisplayName(e) === resolved),
          );
        };
        let conflictEntity =
          findStaticCharConflict(canonicalName) || findStaticCharConflict(cleanComment);
        if (!conflictEntity) {
          for (const al of aliases) {
            const hit = findStaticCharConflict(al);
            if (hit) {
              conflictEntity = hit;
              break;
            }
          }
        }
        if (conflictEntity && onConflict !== 'merge') {
          return c.json(
            {
              error: `WorldPack 中已存在同名/同别名角色「${conflictEntity.comment}」，为防止主键重复已拦截写入；可修改名称或选择合并更新`,
              code: 'ENTITY_CONFLICT',
              conflict: {
                id: conflictEntity.id,
                comment: conflictEntity.comment,
                canonicalName: conflictEntity.mvuNames[0] || cleanEntityDisplayName(conflictEntity),
                category: conflictEntity.category,
              },
            },
            409,
          );
        }

        const safeRegion = resolveSafePromoteRegion(body.region, conflictEntity?.region);
        const primaryMvuName = conflictEntity?.mvuNames[0] || canonicalName;
        const mergedAliases = Array.from(
          new Set([
            ...(conflictEntity?.aliases || []),
            ...aliases,
            ...(canonicalName !== primaryMvuName ? [canonicalName] : []),
          ]),
        ).filter((al) => al !== primaryMvuName);
        const activationPolicy: ActivationPolicy =
          body.activationPolicy === 'always' || body.activationPolicy === 'auto' || body.activationPolicy === 'semantic'
            ? body.activationPolicy
            : conflictEntity?.activationPolicy || 'semantic';
        const directoryVisibility: DirectoryVisibility =
          body.directoryVisibility === 'always' || body.directoryVisibility === 'hidden' || body.directoryVisibility === 'auto'
            ? body.directoryVisibility
            : conflictEntity?.directoryVisibility || 'auto';

        const draftEntity: WorldPackEntity = {
          id: conflictEntity?.id || `ent_char_${crypto.randomBytes(4).toString('hex')}`,
          comment: conflictEntity ? conflictEntity.comment : cleanComment,
          category: 'character',
          entityScope: conflictEntity?.entityScope || 'single',
          minPhase: conflictEntity?.minPhase ?? 1,
          maxPhase: conflictEntity?.maxPhase ?? null,
          mvuNames: conflictEntity?.mvuNames.length ? conflictEntity.mvuNames : [primaryMvuName],
          aliases: mergedAliases,
          keywords: Array.from(new Set([...(conflictEntity?.keywords || []), primaryMvuName, ...mergedAliases])),
          card: cleanCard,
          content: cleanContent,
          canonArcHints: conflictEntity?.canonArcHints || [],
          constant: activationPolicy === 'always',
          activationPolicy,
          directoryVisibility,
          shortHook: cleanShortHook || cleanCard.slice(0, 26),
          region: safeRegion,
          attachedLocations: conflictEntity?.attachedLocations || [],
          triggers: conflictEntity?.triggers,
          priority: conflictEntity?.priority ?? 55,
          physiologyAnchor: conflictEntity?.physiologyAnchor,
        };
        const lintOrResp = validatePromoteDraftLint(draftEntity, Boolean(conflictEntity));
        if (lintOrResp instanceof Response) return lintOrResp;
        persistedEntity = wp.upsertEntity(draftEntity);
        lintReport = lintOrResp;
      }

      const nextTier =
        body.tier ||
        (existingChar?.tier === 'core' || existingChar?.tier === 'vip' ? existingChar.tier : 'promoted');
      const charEvent: DomainEventPayload = existingChar
        ? {
            type: 'ENTITY_UPDATED',
            name: canonicalName,
            tier: nextTier,
            status: body.lifeStatus || existingChar.status,
            role: body.role?.trim() || existingChar.role,
            attitude: body.attitude?.trim() || existingChar.attitude,
            location: body.location?.trim() || existingChar.location,
            ...(cleanRegion ? { region: cleanRegion } : {}),
            cseCore: body.cseCore?.trim() || existingChar.cse?.core || cleanCard || undefined,
            cseAdaptive: body.cseAdaptive?.trim() || existingChar.cse?.adaptive || undefined,
            cseSituational: body.cseSituational?.trim() || existingChar.cse?.situational || undefined,
            delta: cleanShortHook || existingChar.delta,
          }
        : {
            type: 'NPC_CREATED',
            name: canonicalName,
            tier: nextTier === 'minor' ? 'minor' : 'promoted',
            role: body.role?.trim() || '重要人物',
            attitude: body.attitude?.trim() || '审慎观望',
            delta: cleanShortHook || '已固化建档',
            location: body.location?.trim() || curState.world.location,
            ...(cleanRegion ? { region: cleanRegion } : {}),
            cseCore: body.cseCore?.trim() || cleanCard || undefined,
            cseAdaptive: body.cseAdaptive?.trim() || undefined,
            cseSituational: body.cseSituational?.trim() || undefined,
          };

      const inserted = store.appendDomainEvents(meta.headTurnId, [
        { source: 'user_edit', payload: charEvent },
      ]);
      const nextState = projectCanonicalState(store, wp, meta.headTurnId);
      return c.json({
        ok: true,
        mode,
        targetType,
        persistedEntity,
        lintReport,
        events: inserted,
        state: nextState,
      });
    },
  });
});

// 仅人工手动查参考典籍（完全不介入运行时自动 RAG）
app.get('/api/canon/search', async (c) => {
  const wpId = c.req.query('worldPackId') || listAvailableWorldPackIds()[0] || '';
  const query = c.req.query('q') || '';
  const maxPhase = Number(c.req.query('maxPhase') || 99);
  const sourceFilter = (c.req.query('source') || 'all') as 'all' | 'chapter' | 'wiki';
  const rag = wpId ? openOptionalReferenceCanon(wpId) : null;
  if (!rag) return c.json({ excerpts: [], available: false });
  const excerpts = await rag.search({ query, maxPhase, topK: 6, sourceFilter });
  return c.json({ excerpts, available: true, stats: rag.getStats() });
});

// ==================== Event Toggle ("上帝微调胶囊") ====================

app.patch('/api/saves/:id/events/:eventId', async (c) => {
  const eventId = c.req.param('eventId');
  const { enabled } = (await c.req.json()) as { enabled: boolean };
  return lifecycle.mutateContentInPlace({
    rawSaveId: c.req.param('id'),
    label: '切换事件开关',
    drain: { kind: 'save_idle' },
    abortCopilot: true,
    run: (store, meta) => {
      store.toggleEventEnabled(eventId, Boolean(enabled));
      const wp = openWorldPack(meta.worldPackId);
      return c.json({
        ok: true,
        state: projectCanonicalState(store, wp, meta.headTurnId),
      });
    },
  });
});

// ==================== Core Streaming Turn Execution & Atomic Regenerate (SSE) ====================

app.post('/api/saves/:id/turns/stream', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as ActionIntent & { expectedRevision?: number };
  const { expectedRevision, ...rawActionIntent } =
    body || ({} as ActionIntent & { expectedRevision?: number });

  if (!rawActionIntent?.text?.trim()) {
    return c.json({ error: '请输入行动内容' }, 400);
  }
  const { store, meta } = lifecycle.prepareAppendStream({
    rawSaveId: c.req.param('id'),
    expectedRevision,
  });
  const wp = openWorldPack(meta.worldPackId);
  const validatedIntent = validateAndNormalizeActionIntent(rawActionIntent, wp.getMeta());
  if (!validatedIntent.ok) {
    return c.json({ error: validatedIntent.error }, 400);
  }
  const actionIntent = validatedIntent.intent;

  return streamSSE(c, async (stream) => {
    const abortController = new AbortController();
    const abortPipeline = () => abortController.abort();
    if (c.req.raw.signal.aborted) {
      abortPipeline();
    } else {
      c.req.raw.signal.addEventListener('abort', abortPipeline, { once: true });
    }
    stream.onAbort(abortPipeline);

    let lastWrite: Promise<unknown> = Promise.resolve();
    const emitToStream = (event: string, data: unknown): void => {
      if (abortController.signal.aborted) return;
      lastWrite = stream.writeSSE({ event, data: JSON.stringify(data) }).catch(() => undefined);
    };

    try {
      await lifecycle.runAppendStream({
        worldPack: wp,
        store,
        presetEngine,
        actionIntent,
        expectedRevision,
        signal: abortController.signal,
        emit: (ev) => emitToStream(ev.event, ev.data),
      });
      await lastWrite;
    } catch (err) {
      if (err instanceof TurnAbortedError || abortController.signal.aborted) {
        log.info('turn.stream_aborted', `客户端已断开，中止本轮推演 save=${meta.id}`);
        return;
      }
      log.error('turn.stream_error', `回合推演失败 save=${meta.id}：${err instanceof Error ? err.message : String(err)}`, err);
      await lastWrite;
      await stream
        .writeSSE({
          event: 'error',
          data: JSON.stringify({
            message: err instanceof Error ? err.message : String(err),
            ...(err instanceof SaveBusyError
              ? { code: 'SAVE_BUSY' }
              : err instanceof RevisionConflictError
                ? { code: 'REVISION_CONFLICT', currentRevision: err.currentRevision }
                : {}),
            timelineRevision: store.getMeta().timelineRevision,
          }),
        })
        .catch(() => undefined);
    }
  });
});

app.post('/api/saves/:id/regenerate/stream', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    targetTurnId?: string;
    directorMode?: DirectorMode;
    directorNote?: string;
    expectedRevision?: number;
  };
  const targetTurnId = String(body.targetTurnId || '').trim();
  if (!targetTurnId) {
    return c.json({ error: '缺少重续目标 targetTurnId' }, 400);
  }
  const { store, meta } = lifecycle.prepareReplaceStream({
    rawSaveId: c.req.param('id'),
    targetTurnId,
    expectedRevision: body.expectedRevision,
  });
  const wp = openWorldPack(meta.worldPackId);

  return streamSSE(c, async (stream) => {
    const abortController = new AbortController();
    const abortPipeline = () => abortController.abort();
    if (c.req.raw.signal.aborted) {
      abortPipeline();
    } else {
      c.req.raw.signal.addEventListener('abort', abortPipeline, { once: true });
    }
    stream.onAbort(abortPipeline);

    let lastWrite: Promise<unknown> = Promise.resolve();
    const emitToStream = (event: string, data: unknown): void => {
      if (abortController.signal.aborted) return;
      lastWrite = stream.writeSSE({ event, data: JSON.stringify(data) }).catch(() => undefined);
    };

    try {
      await lifecycle.runReplaceStream({
        worldPack: wp,
        store,
        presetEngine,
        targetTurnId,
        directorMode: body.directorMode,
        directorNote: body.directorNote,
        expectedRevision: body.expectedRevision ?? meta.timelineRevision,
        signal: abortController.signal,
        emit: (ev) => emitToStream(ev.event, ev.data),
      });
      await lastWrite;
    } catch (err) {
      if (err instanceof TurnAbortedError || abortController.signal.aborted) {
        log.info('turn.regenerate_aborted', `客户端已断开，保留旧时间线 save=${meta.id} target=${targetTurnId}`);
        return;
      }
      log.error('turn.regenerate_error', `重续失败已保留旧时间线 save=${meta.id}：${err instanceof Error ? err.message : String(err)}`, err);
      await lastWrite;
      await stream
        .writeSSE({
          event: 'error',
          data: JSON.stringify({
            message: err instanceof Error ? err.message : String(err),
            preservedOldTimeline: true,
            ...(err instanceof SaveBusyError
              ? { code: 'SAVE_BUSY' }
              : err instanceof RevisionConflictError
                ? { code: 'REVISION_CONFLICT', currentRevision: err.currentRevision }
                : {}),
            timelineRevision: store.getMeta().timelineRevision,
          }),
        })
        .catch(() => undefined);
    }
  });
});

// ==================== One-Click Guardrail Repair ====================

app.post('/api/saves/:id/turns/:turnId/repair', async (c) => {
  const turnId = c.req.param('turnId');
  return lifecycle.mutateContentInPlace({
    rawSaveId: c.req.param('id'),
    label: '护栏精修正文',
    drain: { kind: 'none' },
    abortCopilot: false,
    validate: (store, meta) => {
      const turn = store.getTurn(turnId);
      if (!turn) throw new SaveLifecycleHttpError('Turn not found', 404);
      const preset = presetEngine.get(meta.presetId) || presetEngine.list()[0];
      if (!preset) throw new SaveLifecycleHttpError('Preset not found', 404);
      const wpMeta = openWorldPack(meta.worldPackId).getMeta();
      return { turn, preset, wpMeta };
    },
    run: async (store, meta, validated) => {
      const { turn, preset, wpMeta } = validated;
      const repaired = await repairProseWithCritic({
        meta: wpMeta,
        preset,
        presetEngine,
        proseText: turn.proseText,
        alerts: turn.guardrailAlerts,
      });
      const textRules = mergeTextRules(getGlobalTextRules(), preset.textRules, wpMeta.textRules);
      const cleanRepaired = applyTextRules(repaired, textRules, 'on_store');
      const origLen = turn.proseText.trim().length;
      const newLen = cleanRepaired.trim().length;
      if (newLen === 0) {
        return c.json({ error: '精修结果经净化后为空，已中止覆盖并完整保留原正文' }, 502);
      }
      if (origLen >= 300 && newLen < Math.max(80, Math.floor(origLen * 0.4))) {
        return c.json({ error: '精修返回正文疑似异常截断，已保留原正文与护栏告警' }, 502);
      }
      await lifecycle.drainTurnBeforeCommit(meta.id, turn.id);
      const updated = store.updateTurnProse(turn.id, cleanRepaired, { clearGuardrailAlerts: true });
      if (!updated) return c.json({ error: 'Turn not found' }, 404);
      return c.json({ turn: updated });
    },
  });
});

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
};

return {
  app,
  lifecycle,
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
