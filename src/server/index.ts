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
import { computeAgeReport } from '../shared/calendar.js';
import { lintWorldPack } from '../shared/worldpack-linter.js';
import { applyTextRules, mergeTextRules } from '../shared/text-rules.js';
import type {
  ActionIntent,
  CopilotMessageRecord,
  CopilotPersona,
  DirectorMode,
  FloorMemoryRecord,
  LiveWorldState,
  MemoryRerankMode,
  NarrativeSpec,
  OpenLoopItem,
  PipelineNotice,
  PresetModule,
  ProseDrillMode,
  QueryRewriteMode,
  ReasoningEffort,
  RouterProviderKind,
  TextTransformRule,
  TurnInspectSnapshot,
  WorldPackEntity,
  WorldPackMeta,
  WorldPackOpening,
  WorldPackRelation,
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
import { dropUiStateForWorldPack, patchUiState, readUiState } from './ui-state.js';
import { CanonRagStore } from './db/canon-rag.js';
import { RevisionConflictError, SaveStore } from './db/save-store.js';
import { SchemaVersionError } from './db/schema-version.js';
import { WorldPackStore } from './db/worldpack.js';
import { aftermathQueue, type AftermathQueueManager } from './engine/aftermath-queue.js';
import { runCopilotTurn } from './engine/copilot-chat.js';
import { EntityCanonicalizer } from './engine/entity-canonicalizer.js';
import {
  SaveBusyError,
  saveMutationCoordinator,
  type SaveMutationCoordinator,
  TurnAbortedError,
} from './engine/orchestrator.js';
import { buildLiveScopedDirectory, resolveCurrentRegion, resolveStickyCurrentRegion } from './engine/pass0-compiler.js';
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
import { buildDefaultNativePreset, PresetEngine } from './preset/preset-engine.js';
import { importSillyTavernPreset, StPresetValidationError, validateStPresetRaw } from './preset/st-importer.js';

export const ENGINE_VERSION = 'v0.6.0';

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

function buildBlankWorldPackBundle(params: {
  id: string;
  title: string;
  subtitle: string;
  genre: string;
  tags?: string[];
  protagonistName: string;
  companionName?: string;
}): {
  meta: WorldPackMeta;
  initialState: LiveWorldState;
  openings: WorldPackOpening[];
} {
  const nowTitle = params.title.trim() || '未命名作品';
  const protagonistName = params.protagonistName.trim() || '主角';
  const tags = sanitizeWorkTags(params.tags);
  const meta: WorldPackMeta = {
    schemaVersion: 3,
    id: params.id,
    title: nowTitle,
    subtitle: params.subtitle.trim() || '造梦工坊原生原创世界包',
    author: '',
    genre: params.genre.trim() || '未分类',
    ...(tags.length > 0 ? { tags } : {}),
    createdAt: Date.now(),
    workKind: 'original',
    protagonistName,
    ...(params.companionName?.trim() ? { companionName: params.companionName.trim() } : {}),
    headerFormatHint: '〔纪年 · 地点 · 天气〕',
    storyFramework: '',
    protagonistProfile: '',
    sandboxRules: '',
    calendarConfig: {
      daysPerYear: 365,
      benchmarks: [],
      generationMilestones: [],
    },
    meters: [],
    buckets: [],
    explicitSkills: [],
    narrativeGuidance: {
      antiComplianceDefault: '',
      safetyNailsDefault: [],
      optionDimensions: ['试探', '交涉', '行动', '旁观'],
      scriptStateLabels: ['剧情推进中'],
    },
    phaseNames: { 1: '第一卷' },
    sceneChoicesByPhase: {},
    guardrailRules: [],
    styleFingerprint: {
      targetMinChars: 2000,
      bannedClichés: [],
      actionRepeatBlacklist: [],
    },
    uiConfig: {
      themePreset: 'modern_neutral',
      defaultColorMode: 'dark',
    },
  };
  const initialState: LiveWorldState = {
    world: {
      phase: 1,
      phaseName: '第一卷',
      scriptState: '剧情推进中',
      eraDate: '元年一月',
      elapsedDays: 0,
      elapsedYears: 0,
      location: '未命名之地',
      weather: '晴',
    },
    protagonist: {
      name: protagonistName,
      baseAge: 18,
      age: 18,
      health: '安好',
      rankTitle: '',
      meters: {},
      currentFocus: '',
    },
    characters: {},
    buckets: {},
    openLoops: [],
    tombstones: [],
    historyDeviations: [],
    epistemicFacts: [],
  };
  const openings: WorldPackOpening[] = [
    {
      id: 'opening_1',
      title: '序章',
      description: '从空白世界启幕，随后在游玩台落笔第一回合',
      content: '〔元年一月 · 未命名之地 · 晴〕\n\n（在此撰写开场白，或直接在游玩台落笔第一回合。）',
      initialLocation: '未命名之地',
      initialWeather: '晴',
    },
  ];
  return { meta, initialState, openings };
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
});

function projectCanonicalState(store: SaveStore, wp: WorldPackStore, targetTurnId?: string) {
  const wpMeta = wp.getMeta();
  const canon = new EntityCanonicalizer({
    entities: wp.listEntities(),
    state: store.getInitialState(),
  });
  return store.projectStateAt(targetTurnId, wpMeta, (n) => canon.canonicalizeName(n));
}

function buildSaveDetailResponse(
  store: SaveStore,
  options?: { limit?: number; includeTree?: boolean },
) {
  const meta = store.getMeta();
  const wp = openWorldPack(meta.worldPackId);
  const wpMeta = wp.getMeta();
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
  const currentRegion = resolveStickyCurrentRegion({
    currentLocation: state.world.location,
    meta: wpMeta,
    allEntities: wp.listEntities(),
    locationHistory: store.getLineageLocationHistory(meta.headTurnId),
    initialLocation: store.getInitialState().world.location,
  }).region;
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
}

async function respondCopilotSse(c: Context, params: CopilotSseParams): Promise<Response> {
  const inFlightKey = `${params.saveId}::${params.topicId}`;
  if (copilotInFlight.has(inFlightKey)) {
    return c.json({ error: '该话题正在生成回复，请稍候或先中止上一条' }, 409);
  }
  copilotInFlight.add(inFlightKey);
  try {
    const store = openSave(params.saveId);
    const meta = store.getMeta();
    const wp = openWorldPack(meta.worldPackId);
    return await streamSSE(c, async (stream) => {
      const abortController = new AbortController();
      const streamEntry = registerCopilotStreamDone(meta.id, abortController);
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

        if (params.userMessage) emit('user', { message: params.userMessage });
        try {
          const result = await runCopilotTurn({
            saveStore: store,
            worldPack: wp,
            presetEngine,
            topicId: params.topicId,
            question: params.question,
            history: params.history,
            persona: params.persona,
            unlockHiddenLore: params.unlockHiddenLore,
            deepPass0: params.deepPass0,
            expectedRevision: params.expectedRevision,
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
    copilotInFlight.delete(inFlightKey);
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
      writer: { model: cfg.writer.model, configured: Boolean(cfg.writer.apiKey) },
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

app.patch('/api/settings', async (c) => {
  const body = (await c.req.json()) as {
    retrieval?: Partial<EngineRetrievalConfig>;
    logicEffort?: ReasoningEffort;
    logicFastEffort?: ReasoningEffort;
    models?: Partial<Record<ModelEndpointKey, ModelEndpointPatch>>;
    globalTextRules?: TextTransformRule[];
  };
  const updated = updateEngineSettings(
    {
      retrieval: body.retrieval,
      logicEffort: body.logicEffort,
      logicFastEffort: body.logicFastEffort,
      models: body.models,
      globalTextRules: body.globalTextRules,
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
  const body = (await c.req.json()) as Partial<EngineRetrievalConfig>;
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

// ==================== WorldPacks & Studio CRUD (P3.1) ====================

app.post('/api/worldpacks', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    title?: string;
    subtitle?: string;
    genre?: string;
    tags?: string[];
    protagonistName?: string;
    companionName?: string;
  };
  const id = makeLocalId('wp');
  const bundle = buildBlankWorldPackBundle({
    id,
    title: String(body.title || ''),
    subtitle: String(body.subtitle || ''),
    genre: String(body.genre || ''),
    tags: Array.isArray(body.tags) ? body.tags : undefined,
    protagonistName: String(body.protagonistName || ''),
    companionName: body.companionName ? String(body.companionName) : undefined,
  });
  const fp = path.join(worldPacksDir, `${id}.worldpack.sqlite`);
  const store = new WorldPackStore(fp);
  try {
    store.writeBundle({
      meta: bundle.meta,
      initialState: bundle.initialState,
      openings: bundle.openings,
      entities: [],
      relations: [],
    });
  } finally {
    store.close();
  }
  return c.json({ id, meta: bundle.meta }, 201);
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
    return c.body(ab, 200, {
      'content-type': 'application/x-sqlite3',
      'content-disposition': `attachment; filename="${encodeURIComponent(meta.title)}.worldpack.sqlite"`,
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
    probe.close();
    probe = null;
    const base = safeWorldPackKey(meta.id) || makeLocalId('wp');
    let id = base;
    if (fs.existsSync(path.join(worldPacksDir, `${id}.worldpack.sqlite`))) {
      id = `${base}_import_${Date.now().toString(36)}`;
    }
    const final = path.join(worldPacksDir, `${id}.worldpack.sqlite`);
    vacuumInto(tmp, final);
    let finalMeta: WorldPackMeta = {
      ...meta,
      id,
      ...(id !== meta.id ? { title: `${meta.title}（导入）`.slice(0, 120) } : {}),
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
          createdAt,
          workKind: meta.workKind,
          protagonistName: meta.protagonistName,
          companionName: meta.companionName,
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

app.get('/api/worldpacks/:id/meta', (c) => {
  const wp = openWorldPack(c.req.param('id'));
  return c.json({ meta: wp.getMeta() });
});

app.put('/api/worldpacks/:id/meta', async (c) => {
  const wp = openWorldPack(c.req.param('id'));
  const body = (await c.req.json()) as Partial<WorldPackMeta>;
  const meta = wp.updateMeta(body);
  return c.json({ meta });
});

app.patch('/api/worldpacks/:id/meta', async (c) => {
  const wp = openWorldPack(c.req.param('id'));
  const body = (await c.req.json()) as Partial<WorldPackMeta>;
  const meta = wp.updateMeta(body);
  return c.json({ meta });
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
  const body = (await c.req.json()) as Partial<WorldPackEntity>;
  if (!body.comment?.trim()) return c.json({ error: '实体标题 comment 不能为空' }, 400);
  const id = body.id?.trim() || `ent_${crypto.randomBytes(4).toString('hex')}`;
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
    content: body.content || '',
    canonArcHints: Array.isArray(body.canonArcHints) ? body.canonArcHints : [],
    constant: body.activationPolicy === 'always' || Boolean(body.constant),
    activationPolicy: body.activationPolicy || (body.constant ? 'always' : 'semantic'),
    directoryVisibility: body.directoryVisibility || 'auto',
    shortHook: body.shortHook || '',
    region: body.region || undefined,
    attachedLocations: Array.isArray(body.attachedLocations) ? body.attachedLocations : [],
    triggers: body.triggers,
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
  const body = (await c.req.json()) as Partial<WorldPackEntity>;
  const merged: WorldPackEntity = {
    ...(existing || {
      id: entityId,
      comment: '未命名实体',
      category: 'character',
      entityScope: 'single',
      minPhase: 1,
      maxPhase: null,
      mvuNames: [],
      aliases: [],
      keywords: [],
      card: '',
      content: '',
      canonArcHints: [],
      constant: false,
      activationPolicy: 'semantic',
      directoryVisibility: 'auto',
      shortHook: '',
      attachedLocations: [],
      priority: 100,
    }),
    ...body,
    id: entityId,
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
  const body = (await c.req.json()) as Partial<WorldPackRelation>;
  if (!body.fromName?.trim() || !body.toName?.trim()) {
    return c.json({ error: '关系双方 fromName / toName 不能为空' }, 400);
  }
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
  const body = (await c.req.json()) as Partial<WorldPackRelation>;
  if (!body.fromName?.trim() || !body.toName?.trim()) {
    return c.json({ error: '关系双方 fromName / toName 不能为空' }, 400);
  }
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

app.post('/api/worldpacks/:id/openings', async (c) => {
  const wp = openWorldPack(c.req.param('id'));
  const body = (await c.req.json()) as Partial<WorldPackOpening>;
  if (!body.title?.trim() || !body.content?.trim()) {
    return c.json({ error: '开场白标题与正文不能为空' }, 400);
  }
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
  const body = (await c.req.json()) as Partial<WorldPackOpening>;
  if (!body.title?.trim() || !body.content?.trim()) {
    return c.json({ error: '开场白标题与正文不能为空' }, 400);
  }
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

app.get('/api/worldpacks/:id/directory-preview', (c) => {
  const wp = openWorldPack(c.req.param('id'));
  const wpMeta = wp.getMeta();
  const allEntities = wp.listEntities();
  const saveId = c.req.query('saveId');
  const regionOverride = c.req.query('region');
  const phaseOverride = c.req.query('phase');

  let state = wp.getInitialState();
  let source: 'save_live' | 'initial_state' = 'initial_state';
  let locationHistory: string[] = [];
  let initialLocation = state.world.location;
  if (saveId) {
    try {
      const store = openSave(saveId);
      const saveMeta = store.getMeta();
      if (saveMeta.worldPackId === wpMeta.id) {
        state = projectCanonicalState(store, wp, saveMeta.headTurnId);
        locationHistory = store.getLineageLocationHistory(saveMeta.headTurnId);
        initialLocation = store.getInitialState().world.location;
        source = 'save_live';
      }
    } catch {
      // fallback to initialState
    }
  }
  if (phaseOverride && Number.isFinite(Number(phaseOverride))) {
    const p = Number(phaseOverride);
    state = {
      ...state,
      world: { ...state.world, phase: p, phaseName: wpMeta.phaseNames[p] || state.world.phaseName },
    };
  }
  const currentRegion =
    regionOverride !== undefined && regionOverride !== ''
      ? regionOverride === '__ALL__'
        ? ''
        : regionOverride
      : resolveStickyCurrentRegion({
          currentLocation: state.world.location,
          meta: wpMeta,
          allEntities,
          locationHistory,
          initialLocation,
        }).region;
  const ageReport = computeAgeReport(state, wpMeta.calendarConfig);
  const text = buildLiveScopedDirectory({
    state,
    meta: wpMeta,
    ageReport,
    allEntities,
    currentRegion,
  });
  return c.json({
    source,
    currentRegion,
    phase: state.world.phase,
    location: state.world.location,
    chars: text.length,
    estTokens: estimateTokens(text),
    text,
  });
});

// ==================== Multi-Agent Presets (原生四层预设与规则台) ====================

app.get('/api/presets', (c) => {
  return c.json({ presets: presetEngine.list() });
});

app.post('/api/presets', async (c) => {
  const body = (await c.req.json()) as {
    name?: string;
    description?: string;
    cloneFromId?: string;
  };
  const base =
    (body.cloneFromId ? presetEngine.get(body.cloneFromId) : null) || buildDefaultNativePreset();
  const cloned = structuredClone(base);
  cloned.id = `preset_${crypto.randomBytes(4).toString('hex')}`;
  cloned.name = body.name?.trim() || `${base.name}（副本）`;
  cloned.description = body.description !== undefined ? body.description : base.description;
  cloned.sourceFormat = 'dreamforge';
  cloned.schemaVersion = 2;
  const saved = presetEngine.save(cloned);
  return c.json({ preset: saved }, 201);
});

app.get('/api/presets/:id', (c) => {
  const doc = presetEngine.get(c.req.param('id'));
  if (!doc) return c.json({ error: 'Preset not found' }, 404);
  return c.json({ preset: doc });
});

app.patch('/api/presets/:id', async (c) => {
  const body = (await c.req.json()) as {
    name?: string;
    description?: string;
    textRules?: TextTransformRule[];
  };
  const updated = presetEngine.patchMeta(c.req.param('id'), body);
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
  const protagonist = c.req.query('protagonist') || '主角';
  const companion = c.req.query('companion') || '核心同伴';
  const compiled = presetEngine.compileAllAgentsPreview(doc, { protagonist, companion });
  return c.json({
    presetId: doc.id,
    vars: { protagonist, companion },
    agents: {
      writer: {
        ...compiled.writer,
        coldEstTokens: estimateTokens(compiled.writer.coldText),
        hotEstTokens: estimateTokens(compiled.writer.hotText),
      },
      director: {
        ...compiled.director,
        coldEstTokens: estimateTokens(compiled.director.coldText),
        hotEstTokens: estimateTokens(compiled.director.hotText),
      },
      options: {
        ...compiled.options,
        coldEstTokens: estimateTokens(compiled.options.coldText),
        hotEstTokens: estimateTokens(compiled.options.hotText),
      },
      critic: {
        ...compiled.critic,
        coldEstTokens: estimateTokens(compiled.critic.coldText),
        hotEstTokens: estimateTokens(compiled.critic.hotText),
      },
    },
  });
});

app.post('/api/presets/:id/modules', async (c) => {
  const body = (await c.req.json()) as Partial<PresetModule>;
  if (!body.name?.trim()) return c.json({ error: '模块名称不能为空' }, 400);
  const mod: PresetModule = {
    id: body.id?.trim() || `mod_${crypto.randomBytes(4).toString('hex')}`,
    name: body.name.trim(),
    group: body.group?.trim() || '自定义模块',
    kind: body.kind === 'radio' ? 'radio' : 'toggle',
    radioGroup: body.radioGroup?.trim() || undefined,
    enabled: body.enabled ?? true,
    targetAgent: body.targetAgent || 'writer',
    cacheTier: body.cacheTier === 'hot' ? 'hot' : 'cold',
    layer: body.layer || 'writerCraft',
    order: Number(body.order ?? 90),
    content: body.content || '',
  };
  const updated = presetEngine.addModule(c.req.param('id'), mod);
  return c.json({ preset: updated }, 201);
});

app.patch('/api/presets/:id/modules/:moduleId', async (c) => {
  const body = (await c.req.json()) as {
    enabled?: boolean;
    targetAgent?: 'director' | 'writer' | 'options' | 'critic';
    content?: string;
    name?: string;
    cacheTier?: 'cold' | 'hot';
    layer?: 'writerCraft' | 'dramaPrinciples' | 'hotEntropy' | 'backendGuidance';
  };
  const updated = presetEngine.patchModule(c.req.param('id'), c.req.param('moduleId'), body);
  return c.json({ preset: updated });
});

app.delete('/api/presets/:id/modules/:moduleId', (c) => {
  const updated = presetEngine.deleteModule(c.req.param('id'), c.req.param('moduleId'));
  return c.json({ preset: updated });
});

app.patch('/api/presets/:id/spec', async (c) => {
  const body = (await c.req.json()) as Partial<NarrativeSpec>;
  const updated = presetEngine.patchSpec(c.req.param('id'), body);
  return c.json({ preset: updated });
});

app.post('/api/presets/import-st', async (c) => {
  let body: {
    name?: string;
    protagonistName?: string;
    rawJson: unknown;
  };
  try {
    body = (await c.req.json()) as {
      name?: string;
      protagonistName?: string;
      rawJson: unknown;
    };
  } catch {
    return c.json({ error: '请求体 JSON 格式不合法' }, 400);
  }
  try {
    validateStPresetRaw(body?.rawJson);
    const id = `st_${crypto.randomBytes(4).toString('hex')}`;
    const doc = importSillyTavernPreset({
      rawJson: body.rawJson,
      id,
      name: body.name || `导入的 ST 预设 (${new Date().toLocaleDateString()})`,
      protagonistName: body.protagonistName || '主角',
    });
    presetEngine.save(doc);
    return c.json({ preset: doc });
  } catch (err) {
    if (err instanceof StPresetValidationError) {
      return c.json({ error: err.message }, 400);
    }
    throw err;
  }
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

  const initialState = wp.getInitialState();
  if (chosenOpening.initialLocation) initialState.world.location = chosenOpening.initialLocation;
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
    state: store.projectStateAt(rootTurn.id, wpMeta),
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
  const busy = rejectIfSaveBusy(c, store.getMeta().id);
  if (busy) return busy;
  const deleted = store.deleteCopilotMessage(c.req.param('messageId'));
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
  const all = store.listCopilotMessages(topicId);
  const history = all.filter((m) => m.role !== 'error');
  const userMessage = store.appendCopilotMessage({
    topicId,
    anchorTurnId: meta.headTurnId,
    role: 'user',
    content: question,
  });
  if (topic.title === '新话题' && !all.some((m) => m.role === 'user')) {
    store.renameCopilotTopic(topicId, question.slice(0, 24), meta.headTurnId);
  }
  return respondCopilotSse(c, {
    saveId: meta.id,
    topicId,
    question,
    history,
    persona: readCopilotPersona(body.persona),
    unlockHiddenLore: body.unlockHiddenLore === true,
    deepPass0: body.deepPass0 !== false,
    expectedRevision: meta.timelineRevision,
    userMessage,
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
  store.deleteCopilotMessage(message.id);
  const all = store.listCopilotMessages(message.topicId);
  let lastUserIdx = -1;
  for (let i = all.length - 1; i >= 0; i -= 1) {
    if (all[i].role === 'user') {
      lastUserIdx = i;
      break;
    }
  }
  if (lastUserIdx < 0) return c.json({ error: '没有可重试的问题' }, 400);
  const lastUser = store.updateCopilotMessage(all[lastUserIdx].id, {
    anchorTurnId: meta.headTurnId,
  }) || all[lastUserIdx];
  return respondCopilotSse(c, {
    saveId,
    topicId: message.topicId,
    question: lastUser.content,
    history: all.slice(0, lastUserIdx).filter((m) => m.role !== 'error'),
    persona: readCopilotPersona(body.persona),
    unlockHiddenLore: body.unlockHiddenLore === true,
    deepPass0: body.deepPass0 !== false,
    expectedRevision: meta.timelineRevision,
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
  const all = store.listCopilotMessages(message.topicId);
  const idx = all.findIndex((m) => m.id === message.id);
  const history = idx >= 0 ? all.slice(0, idx).filter((m) => m.role !== 'error') : [];
  const updated = store.updateCopilotMessage(message.id, {
    content: question,
    meta: null,
    anchorTurnId: meta.headTurnId,
  })!;
  store.truncateCopilotMessagesAfter(message.topicId, message.id);
  return respondCopilotSse(c, {
    saveId,
    topicId: message.topicId,
    question,
    history,
    persona: readCopilotPersona(body.persona),
    unlockHiddenLore: body.unlockHiddenLore === true,
    deepPass0: body.deepPass0 !== false,
    expectedRevision: meta.timelineRevision,
    userMessage: updated,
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

      const initialState = wp.getInitialState();
      if (chosenOpening.initialLocation) initialState.world.location = chosenOpening.initialLocation;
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
  const body = (await c.req.json()) as Partial<OpenLoopItem>;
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

      const inserted = store.appendDomainEvents(meta.headTurnId, [
        {
          source: 'user_edit',
          payload: {
            type: 'OPEN_LOOP_UPSERTED',
            loopId,
            kind: body.kind ?? existing.kind,
            title: body.title !== undefined ? body.title.trim() || existing.title : existing.title,
            detail: body.detail !== undefined ? body.detail.trim() || existing.detail : existing.detail,
            owner: body.owner !== undefined ? body.owner.trim() || undefined : existing.owner,
            counterparty:
              body.counterparty !== undefined ? body.counterparty.trim() || undefined : existing.counterparty,
            dueHint: body.dueHint !== undefined ? body.dueHint.trim() || undefined : existing.dueHint,
            triggerAfterDay:
              body.triggerAfterDay !== undefined
                ? typeof body.triggerAfterDay === 'number' && Number.isFinite(body.triggerAfterDay)
                  ? Math.max(0, Math.round(body.triggerAfterDay))
                  : undefined
                : existing.triggerAfterDay,
            exactQuote: body.exactQuote !== undefined ? body.exactQuote.trim() || undefined : existing.exactQuote,
            status: body.status ?? existing.status,
            resolutionNote:
              body.resolutionNote !== undefined ? body.resolutionNote.trim() || undefined : existing.resolutionNote,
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
        events: finalRes.events,
        state: projectCanonicalState(store, wp, meta.headTurnId),
        floorMemorySummary: finalRes.floorMemorySummary,
        l2VolumeCreated: finalRes.l2VolumeCreated,
        preservedUserMemory: finalRes.preservedUserMemory,
        degraded: finalRes.degraded,
        notices: finalRes.notices,
      });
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
  const wpMeta = openWorldPack(meta.worldPackId).getMeta();
  const preset = presetEngine.get(meta.presetId) || presetEngine.list()[0];
  const mergedRules = mergeTextRules(getGlobalTextRules(), preset?.textRules, wpMeta.textRules);
  const md = store.exportLineageMarkdown(wpMeta.title, meta.headTurnId, wpMeta, mergedRules);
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
      const curState = projectCanonicalState(store, wp, meta.headTurnId);
      const payloads = await parseManualStateInstruction({
        instruction: instruction.trim(),
        state: curState,
        meta: wpMeta,
      });
      if (payloads.length === 0) {
        return c.json({ error: '未能从指令中解析出有效状态变动，请写得更具体些' }, 400);
      }
      const canon = new EntityCanonicalizer({
        entities: wp.listEntities(),
        state: curState,
      });
      const inserted = store.appendDomainEvents(
        meta.headTurnId,
        payloads.map((p) => ({ payload: canon.canonicalizeEvent(p), source: 'user_edit' as const })),
      );
      return c.json({
        events: inserted,
        state: projectCanonicalState(store, wp, meta.headTurnId),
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
  const body = (await c.req.json()) as ActionIntent & { expectedRevision?: number };
  const { expectedRevision, ...actionIntent } = body || ({} as ActionIntent & { expectedRevision?: number });

  if (!actionIntent?.text?.trim()) {
    return c.json({ error: '请输入行动内容' }, 400);
  }
  const { store, meta } = lifecycle.prepareAppendStream({
    rawSaveId: c.req.param('id'),
    expectedRevision,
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
