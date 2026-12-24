/**
 * DreamForge v0.16 应用插件系统全生命周期对抗回归套件（PL-01 ~ PL-23）。
 * 全部用例在隔离临时目录与临时端口/内存 Hono 实例中运行，零真实存档写入。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import type {
  ActionIntent,
  LiveWorldState,
  TurnRecord,
  WorldPackMeta,
  WorldPackOpening,
} from '../../src/shared/types.js';
import type { EngineLifecycleEvent, PluginHostMode, TurnAttachmentRecord } from '../../src/shared/plugin-types.js';
import { createAppContext } from '../../src/server/index.js';
import {
  ENGINE_SETTINGS_PATH,
  getEngineConfig,
  invalidateEngineConfigCache,
} from '../../src/server/config.js';
import { SaveStore } from '../../src/server/db/save-store.js';
import { WorldPackStore } from '../../src/server/db/worldpack.js';
import {
  cleanupOrphanMediaFiles,
  getSaveMediaDir,
  linkOrCopyMediaFiles,
} from '../../src/server/db/save-media.js';
import { AftermathQueueManager } from '../../src/server/engine/aftermath-queue.js';
import { runPass3Aftermath } from '../../src/server/engine/pass3-aftermath.js';
import { SaveMutationCoordinator } from '../../src/server/engine/orchestrator.js';
import { PluginRegistry } from '../../src/server/plugins/plugin-registry.js';
import {
  buildWorldExtensionContextText,
  sanitizeInheritedActionIntent,
} from '../../src/server/engine/context/user-state-validation.js';
import {
  EntityCanonicalizer,
  WorldEntityCanonicalizer,
} from '../../src/server/engine/entity-canonicalizer.js';
import {
  buildHostEnv,
  HOST_ENV_WHITELIST,
  PluginManagerError,
} from '../../src/server/plugins/plugin-manager.js';
import { PresetEngine } from '../../src/server/preset/preset-engine.js';
import type { SaveDetailPayload } from '../../src/web/api.js';
import { reduceActiveSave } from '../../src/web/saveStateReducer.js';
import {
  buildPluginDirectIntent,
  buildPluginIntentFromSdkInput,
  buildWidgetDirectIntent,
  filterEnabledPluginStagedPayloads,
  stagedPayloadSlotKey,
} from '../../src/web/draft-submit.js';
import { PluginClientRuntime } from '../../src/web/plugins/plugin-runtime.js';
import { checkPluginDir } from './check-plugin.js';

const SUITE_DIR = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(SUITE_DIR, '..', '..');
const FIXTURE_DIR = path.join(SUITE_DIR, '..', 'fixtures', 'stress-test-plugin');
const PLUGIN_ID = 'stress-test-plugin';

// ==================== 通用辅助 ====================

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(
  predicate: () => boolean | Promise<boolean>,
  timeoutMs = 8000,
  intervalMs = 50,
  label = 'waitFor',
): Promise<void> {
  const start = Date.now();
  let lastErr: unknown = null;
  while (Date.now() - start < timeoutMs) {
    try {
      if (await predicate()) return;
    } catch (err) {
      lastErr = err;
    }
    await sleep(intervalMs);
  }
  throw new Error(`${label} 超时（${timeoutMs}ms）${lastErr ? `：${String(lastErr)}` : ''}`);
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} 超时（${timeoutMs}ms）`)), timeoutMs);
        if (typeof timer.unref === 'function') timer.unref();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function makeMeta(id = 'wp_plugin_suite'): WorldPackMeta {
  return {
    schemaVersion: 7,
    protagonistMode: 'customizable',
    id,
    title: '插件回归通用世界',
    description: '通用奇幻',
    author: 'PluginTester',
    workKind: 'original',
    protagonistName: '沈砚',
    calendarConfig: {
      daysPerYear: 365,
      benchmarks: [{ name: '陆青', baseAge: 24 }],
      generationMilestones: [],
    },
    meters: [
      { key: 'points', label: '积分', min: 0, max: 100, allowChroniclerDecrease: false },
      { key: 'focus', label: '精力', min: 0, max: 100, allowChroniclerDecrease: true },
    ],
    buckets: [{ key: 'plot', label: '线索账本', isPlotLedger: true }],
    capabilities: { storyPhases: true, regions: true, entityMetrics: { protagonist: true } },
    regions: [
      { id: 'r_capital', name: '王都' },
      { id: 'r_north', name: '北境' },
    ],
    explicitSkills: [],
    narrativeGuidance: {},
    phaseNames: { 1: '阶段一', 2: '阶段二' },
    sceneChoicesByPhase: {},
    guardrailRules: [],
  };
}

function makeInitialState(): LiveWorldState {
  return {
    world: {
      phase: 1,
      phaseName: '阶段一',
      scriptState: '探索',
      eraDate: '新历元年一月初一',
      elapsedDays: 0,
      elapsedYears: 0,
      location: '王都·东街',
      weather: '晴',
    },
    protagonist: {
      name: '沈砚',
      baseAge: 22,
      age: 22,
      meters: { points: 10, focus: 80 },
      currentFocus: '追查案卷',
    },
    characters: {
      陆青: {
        tier: 'core',
        role: '同伴',
        attitude: '信任',
        delta: '同在王都',
        status: '活跃',
        location: '王都·东街',
        cse: { core: '外冷内热', adaptive: '谨慎守信', situational: '观察中' },
        directedStances: {},
        cseHistory: [],
      },
    },
    tombstones: [],
    buckets: { plot: {} },
    worldEntities: {},
    modules: {},
    directiveStates: {},
    openLoops: [],
    historyDeviations: [],
    epistemicFacts: [],
  };
}

const OPENING: WorldPackOpening = { scenarioId: 'scenario_default',
  id: 'op_plugin_1',
  title: '雪夜抵达',
  description: '序幕描述',
  content: '〔新历元年 · 王都·东街 · 晴〕沈砚在长街尽头停下脚步。',
  initialLocation: '王都·东街',
};

function copyFixturePlugin(pluginsDir: string, id = PLUGIN_ID): void {
  const targetDir = path.join(pluginsDir, id);
  fs.cpSync(FIXTURE_DIR, targetDir, { recursive: true });
  if (id !== PLUGIN_ID) {
    const manifestPath = path.join(targetDir, 'manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as Record<string, unknown>;
    manifest.id = id;
    manifest.name = `${String(manifest.name || id)}-B`;
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');
  }
}

interface TestEnvOptions {
  pluginIds?: string[] | null;
  runtimeMode?: PluginHostMode;
  envOverrides?: Record<string, string>;
  queue?: AftermathQueueManager;
  coordinator?: SaveMutationCoordinator;
  withWorldPack?: boolean;
}

interface TestEnv {
  root: string;
  savesDir: string;
  worldPacksDir: string;
  presetsDir: string;
  assetsDir: string;
  tmpDir: string;
  pluginsDir: string;
  pluginDataDir: string;
  ctx: ReturnType<typeof createAppContext>;
  queue: AftermathQueueManager;
  coordinator: SaveMutationCoordinator;
  meta: WorldPackMeta;
  initState: LiveWorldState;
  presetId: string;
  cleanup: () => Promise<void>;
}

const activeEnvCleanups: Array<() => Promise<void>> = [];

async function createEnv(options: TestEnvOptions = {}): Promise<TestEnv> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'df-plugins-'));
  const savesDir = path.join(root, 'saves');
  const worldPacksDir = path.join(root, 'worldpacks');
  const presetsDir = path.join(root, 'presets');
  const assetsDir = path.join(root, 'assets');
  const tmpDir = path.join(root, 'tmp');
  const pluginsDir = path.join(root, 'plugins');
  const pluginDataDir = path.join(root, 'plugin-data');
  for (const dir of [savesDir, worldPacksDir, presetsDir, assetsDir, tmpDir, pluginsDir, pluginDataDir]) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const pluginIds = options.pluginIds === undefined ? [] : options.pluginIds;
  if (pluginIds !== null) {
    for (const id of pluginIds) copyFixturePlugin(pluginsDir, id);
  }

  const meta = makeMeta();
  const initState = makeInitialState();
  if (options.withWorldPack !== false) {
    const wp = new WorldPackStore(path.join(worldPacksDir, `${meta.id}.worldpack.sqlite`));
    wp.writeBundle({
      meta,
      scenarios: [{ id: 'scenario_default', title: '默认开局', initialState: initState }],
      entities: [],
      relations: [],
      openings: [OPENING],
    });
    wp.close();
  }
  const presetEngine = new PresetEngine(presetsDir);
  const preset = presetEngine.ensureDefaultPreset();

  const queue = options.queue ?? new AftermathQueueManager();
  const coordinator = options.coordinator ?? new SaveMutationCoordinator();
  const savedEnv = new Map<string, string | undefined>();
  if (options.envOverrides) {
    for (const [key, value] of Object.entries(options.envOverrides)) {
      savedEnv.set(key, process.env[key]);
      process.env[key] = value;
    }
  }

  const ctx = createAppContext({
    savesDir,
    worldPacksDir,
    presetsDir,
    assetsDir,
    tmpDir,
    personasPath: path.join(root, 'personas.json'),
    ...(pluginIds === null ? {} : { pluginsDir }),
    pluginDataDir,
    pluginsRegistryPath: path.join(pluginDataDir, '_registry.json'),
    pluginRuntimeMode: options.runtimeMode ?? 'in_process',
    aftermathQueue: queue,
    coordinator,
    skipProcessHooks: true,
  });

  let cleaned = false;
  const cleanup = async (): Promise<void> => {
    if (cleaned) return;
    cleaned = true;
    try {
      await ctx.closeAll();
    } catch {
      // ignore shutdown errors during cleanup
    }
    for (const [key, prev] of savedEnv.entries()) {
      if (prev === undefined) delete process.env[key];
      else process.env[key] = prev;
    }
    try {
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 80 });
    } catch {
      // ignore windows handle release delay
    }
  };
  activeEnvCleanups.push(cleanup);

  return {
    root,
    savesDir,
    worldPacksDir,
    presetsDir,
    assetsDir,
    tmpDir,
    pluginsDir,
    pluginDataDir,
    ctx,
    queue,
    coordinator,
    meta,
    initState,
    presetId: preset.id,
    cleanup,
  };
}

function savePathOf(env: TestEnv, saveId: string): string {
  return path.join(env.savesDir, `${saveId}.sqlite`);
}

function seedSaveTurns(
  env: TestEnv,
  saveId: string,
  turnsCount: number,
): { storePath: string; rootTurn: TurnRecord; turns: TurnRecord[] } {
  const storePath = savePathOf(env, saveId);
  const store = new SaveStore(storePath);
  try {
    const { rootTurn } = store.initNewSave({
      id: saveId,
      title: `插件测试_${saveId}`,
      worldPackId: env.meta.id,
      presetId: env.presetId,
      openingId: OPENING.id,
      openingProse: OPENING.content,
      initialState: env.initState,
    });
    const turns: TurnRecord[] = [rootTurn];
    let parentId = rootTurn.id;
    for (let i = 1; i <= turnsCount; i += 1) {
      const t = store.appendTurn({
        parentId,
        userInput: `第${i}回玩家行动`,
        actionIntent: null,
        proseText: `第${i}回小说正文内容足够完整。`,
        directorSheet: null,
        activatedLoreIds: [],
        metrics: {},
      });
      turns.push(t);
      parentId = t.id;
    }
    return { storePath, rootTurn, turns };
  } finally {
    store.close();
  }
}

function writeMediaFile(env: TestEnv, saveId: string, file: string, content = 'MEDIA-DATA'): string {
  const mediaDir = getSaveMediaDir(env.savesDir, saveId);
  fs.mkdirSync(mediaDir, { recursive: true });
  const fp = path.join(mediaDir, file);
  fs.writeFileSync(fp, Buffer.from(content));
  return fp;
}

async function jsonRequest(
  env: TestEnv,
  method: string,
  url: string,
  body?: unknown,
  extraHeaders?: Record<string, string>,
): Promise<Response> {
  return await env.ctx.app.request(url, {
    method,
    headers: { 'content-type': 'application/json', ...(extraHeaders || {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

async function callAction(
  env: TestEnv,
  pluginId: string,
  actionName: string,
  args: Record<string, unknown> = {},
): Promise<unknown> {
  const res = await jsonRequest(env, 'POST', `/api/plugins/${pluginId}/actions/${actionName}`, args);
  const json = (await res.json()) as { ok?: boolean; result?: unknown; error?: string; code?: string };
  assert.equal(res.status, 200, `action ${pluginId}/${actionName} 必须 200：${JSON.stringify(json)}`);
  return json.result;
}

function makeSseResponse(text: string): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(
        encoder.encode(
          `event: content_block_delta\ndata: ${JSON.stringify({
            type: 'content_block_delta',
            delta: { type: 'text_delta', text },
          })}\n\n`,
        ),
      );
      controller.enqueue(
        encoder.encode(`event: message_stop\ndata: ${JSON.stringify({ type: 'message_stop' })}\n\n`),
      );
      controller.close();
    },
  });
  return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

function makeLogicJsonResponse(summary = '沈砚继续核对线索并记录结果。'): Response {
  return new Response(
    JSON.stringify({
      content: [
        {
          type: 'text',
          text: JSON.stringify({ floorMemory: { summary }, events: [] }),
        },
      ],
      usage: { input_tokens: 1, output_tokens: 1 },
    }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  );
}

function urlOfFetchInput(input: string | URL | Request): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.toString();
  return input.url;
}

function makeDefaultMockFetch(writerText = '沈砚继续核对线索。'): typeof fetch {
  return (async (input: string | URL | Request) => {
    const url = urlOfFetchInput(input);
    if (url.includes('writer.invalid')) return makeSseResponse(writerText);
    if (url.includes('logic.invalid')) return makeLogicJsonResponse();
    if (url.includes('/embeddings')) return new Response(JSON.stringify({ data: [] }), { status: 200 });
    return new Response('{}', { status: 200 });
  }) as typeof fetch;
}

let currentMockFetch: typeof fetch = makeDefaultMockFetch();
function setMockFetch(fn: typeof fetch): () => void {
  const prev = currentMockFetch;
  currentMockFetch = fn;
  return () => {
    currentMockFetch = prev;
  };
}

async function streamTurn(
  env: TestEnv,
  saveId: string,
  body: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<{ status: number; text: string }> {
  const res = await env.ctx.app.request(`/api/saves/${saveId}/turns/stream`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    ...(signal ? { signal } : {}),
  });
  const text = await res.text();
  return { status: res.status, text };
}

async function regenerateTurn(
  env: TestEnv,
  saveId: string,
  body: Record<string, unknown>,
): Promise<{ status: number; text: string }> {
  const res = await env.ctx.app.request(`/api/saves/${saveId}/regenerate/stream`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, text };
}

function walkLineageTurns(store: SaveStore, headTurnId: string): TurnRecord[] {
  const out: TurnRecord[] = [];
  let curId: string | null = headTurnId;
  let guard = 0;
  while (curId && guard < 1000) {
    const turn = store.getTurn(curId);
    if (!turn) break;
    out.unshift(turn);
    curId = turn.parentId;
    guard += 1;
  }
  return out;
}

function rawCounts(storePath: string): { turns: number; pluginStates: number; attachments: number } {
  const db = new DatabaseSync(storePath, { readOnly: true });
  try {
    const turns = Number((db.prepare('SELECT COUNT(*) AS c FROM turns').get() as { c: number }).c);
    const pluginStates = Number(
      (db.prepare('SELECT COUNT(*) AS c FROM plugin_turn_states').get() as { c: number }).c,
    );
    const attachments = Number(
      (db.prepare('SELECT COUNT(*) AS c FROM turn_attachments').get() as { c: number }).c,
    );
    return { turns, pluginStates, attachments };
  } finally {
    db.close();
  }
}

// ==================== 全局 Mock LLM 配置 ====================

const LLM_ENV_KEYS = [
  'WRITER_API_KEY',
  'WRITER_BASE_URL',
  'WRITER_MODEL',
  'LOGIC_API_KEY',
  'LOGIC_BASE_URL',
  'LOGIC_MODEL',
  'ROUTER_PROVIDER',
  'QUERY_REWRITE_MODE',
] as const;

let restoreLlmEnv: (() => void) | null = null;

interface EngineSettingsDiskSnapshot {
  exists: boolean;
  mtimeMs: number | null;
  content: string | null;
}

function readEngineSettingsDiskSnapshot(): EngineSettingsDiskSnapshot {
  if (!fs.existsSync(ENGINE_SETTINGS_PATH)) {
    return { exists: false, mtimeMs: null, content: null };
  }
  const stat = fs.statSync(ENGINE_SETTINGS_PATH);
  return {
    exists: true,
    mtimeMs: stat.mtimeMs,
    content: fs.readFileSync(ENGINE_SETTINGS_PATH, 'utf8'),
  };
}

let initialEngineSettingsSnapshot: EngineSettingsDiskSnapshot = {
  exists: false,
  mtimeMs: null,
  content: null,
};

function installMockLlmGlobals(): void {
  initialEngineSettingsSnapshot = readEngineSettingsDiskSnapshot();
  const prevEnv = new Map<string, string | undefined>();
  for (const key of LLM_ENV_KEYS) prevEnv.set(key, process.env[key]);
  const prevFetch = globalThis.fetch;
  Object.assign(process.env, {
    WRITER_API_KEY: 'test-writer-key',
    WRITER_BASE_URL: 'https://writer.invalid/v1/messages',
    WRITER_MODEL: 'test-writer',
    LOGIC_API_KEY: 'test-logic-key',
    LOGIC_BASE_URL: 'https://logic.invalid/v1/messages',
    LOGIC_MODEL: 'test-logic',
    ROUTER_PROVIDER: 'local_graph_fts',
    QUERY_REWRITE_MODE: 'off',
  });
  invalidateEngineConfigCache();
  // 仅在内存中覆写 EngineConfig，绝不写入磁盘 data/engine-settings.json
  const cfg = getEngineConfig();
  cfg.retrieval.routerProvider = 'local_graph_fts';
  cfg.retrieval.queryRewriteMode = 'off';
  cfg.writer = {
    ...cfg.writer,
    apiKey: 'test-writer-key',
    baseUrl: 'https://writer.invalid/v1/messages',
    model: 'test-writer',
    protocol: 'anthropic_messages',
  };
  cfg.logic = {
    ...cfg.logic,
    apiKey: 'test-logic-key',
    baseUrl: 'https://logic.invalid/v1/messages',
    model: 'test-logic',
    protocol: 'anthropic_messages',
  };
  globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) =>
    currentMockFetch(input as RequestInfo, init)) as typeof fetch;
  restoreLlmEnv = () => {
    globalThis.fetch = prevFetch;
    for (const [key, value] of prevEnv.entries()) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    invalidateEngineConfigCache();
  };
}

// ==================== 主测试流程 ====================

async function main(): Promise<void> {
  console.log('🔌 启动 DreamForge v0.16 应用插件系统对抗测试（PL-01 ~ PL-23）...\n');
  installMockLlmGlobals();
  try {
    // ==================== PL-01 ====================
    {
      const env = await createEnv({ pluginIds: [PLUGIN_ID] });
      try {
        const saveId = 'sv_pl01';
        const { storePath, rootTurn } = seedSaveTurns(env, saveId, 0);
        const store = new SaveStore(storePath);
        const t1 = store.appendTurn({
          parentId: rootTurn.id,
          userInput: '原子提交行动',
          actionIntent: {
            text: '原子提交行动',
            pluginStateOps: [
              {
                pluginId: PLUGIN_ID,
                stateKey: 'flag',
                op: 'set',
                value: { a: 1 },
                promptText: '原子状态',
                expiresAfterTurnIndex: null,
              },
            ],
          },
          proseText: '第一回正文。',
          directorSheet: null,
          activatedLoreIds: [],
          metrics: {},
        });
        const projected = store.projectPluginStatesAt(t1.id, t1.turnIndex);
        assert.equal(projected.length, 1, 'PL-01: pluginStateOps 必须随事务 A 原子落盘');
        assert.equal(projected[0].stateKey, 'flag');
        assert.equal(projected[0].promptText, '原子状态');

        let conflictThrown = false;
        try {
          store.appendTurn({
            parentId: t1.id,
            userInput: '失败提交',
            actionIntent: {
              text: '失败提交',
              pluginStateOps: [{ pluginId: PLUGIN_ID, stateKey: 'orphan', op: 'set', value: 1 }],
            },
            proseText: '不应落盘',
            directorSheet: null,
            activatedLoreIds: [],
            metrics: {},
            expectedRevision: 99999,
          });
        } catch (err) {
          conflictThrown = err instanceof Error;
        }
        assert.equal(conflictThrown, true, 'PL-01: 事务 A 失败必须抛出版本冲突');
        store.close();
        const counts = rawCounts(storePath);
        assert.equal(counts.turns, 2, 'PL-01: 失败事务不得新增回合');
        assert.equal(counts.pluginStates, 1, 'PL-01: 失败事务不得残留孤儿状态行');
        const db = new DatabaseSync(storePath, { readOnly: true });
        const orphanRow = db
          .prepare("SELECT COUNT(*) AS c FROM plugin_turn_states WHERE state_key = 'orphan'")
          .get() as { c: number };
        db.close();
        assert.equal(Number(orphanRow.c), 0, 'PL-01: 不得存在 orphan 状态');

        // 生成前非法 pluginStateOps 必须 400 且零落盘
        const badRes = await jsonRequest(env, 'POST', `/api/saves/${saveId}/turns/stream`, {
          text: '非法插件态行动',
          pluginStateOps: [{ pluginId: 'BAD PLUGIN', stateKey: 'k', op: 'set', value: 1 }],
        });
        assert.equal(badRes.status, 400, 'PL-01: 非法 pluginStateOps 必须在生成前 400 拒绝');
        assert.equal(rawCounts(storePath).turns, 2);
        assert.equal(rawCounts(storePath).pluginStates, 1);

        // 生成前客户端中止：不得留下孤儿状态
        const ac = new AbortController();
        let startedResolve!: () => void;
        const started = new Promise<void>((resolve) => {
          startedResolve = resolve;
        });
        const restoreMock = setMockFetch((async (input: string | URL | Request, init?: RequestInit) => {
          const url = urlOfFetchInput(input);
          if (url.includes('writer.invalid')) {
            startedResolve();
            return new Promise<Response>((_resolve, reject) => {
              const rejectAbort = () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
              if (init?.signal?.aborted) rejectAbort();
              else init?.signal?.addEventListener('abort', rejectAbort, { once: true });
            });
          }
          return makeLogicJsonResponse();
        }) as typeof fetch);
        try {
          const pendingReq = Promise.resolve(
            env.ctx.app.request(`/api/saves/${saveId}/turns/stream`, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({
                text: '客户端将中断的行动',
                pluginStateOps: [
                  { pluginId: PLUGIN_ID, stateKey: 'aborted_only', op: 'set', value: 1 },
                ],
              }),
              signal: ac.signal,
            }),
          )
            .then((res) => res.text())
            .catch(() => undefined);
          await withTimeout(started, 5000, 'PL-01 mock writer 未启动');
          ac.abort();
          await pendingReq;
          await sleep(100);
        } finally {
          restoreMock();
        }
        const afterAbort = rawCounts(storePath);
        assert.equal(afterAbort.turns, 2, 'PL-01: 客户端生成前中止不得落盘新回合');
        assert.equal(afterAbort.pluginStates, 1, 'PL-01: 客户端生成前中止不得留下孤儿状态');
        console.log('✅ PL-01 ActionIntent.pluginStateOps 事务 A 原子落盘 + 生成前中止无孤儿状态 PASSED');
      } finally {
        await env.cleanup();
      }
    }

    // ==================== PL-02 ====================
    {
      const env = await createEnv({ pluginIds: [PLUGIN_ID] });
      try {
        await env.ctx.pluginManager.ensureSynced();
        const saveId = 'sv_pl02';
        const { storePath, rootTurn } = seedSaveTurns(env, saveId, 0);
        const store0 = new SaveStore(storePath);
        const meta0 = store0.getMeta();
        store0.close();
        assert.ok(rootTurn.id);
        const opsRes = await jsonRequest(
          env,
          'POST',
          `/api/saves/${saveId}/plugins/${PLUGIN_ID}/state-ops`,
          {
            expectedHeadTurnId: meta0.headTurnId,
            expectedTimelineRevision: meta0.timelineRevision,
            expectedContentRevision: meta0.contentRevision,
            ops: [
              {
                stateKey: 'blessing',
                op: 'set',
                value: { power: 3 },
                promptText: '【三回祝福】本轮战斗获得加护',
                expiresAfterTurnIndex: 3,
              },
            ],
          },
        );
        assert.equal(opsRes.status, 200, 'PL-02: state-ops 写入必须 200');
        assert.equal(
          env.ctx.pluginManager.getEnabledPluginIds().has(PLUGIN_ID),
          true,
          'PL-02: 插件必须处于启用集合',
        );
        for (let i = 1; i <= 4; i += 1) {
          const streamed = await streamTurn(env, saveId, { text: `第${i}回行动`, directorMode: 'turbo' });
          assert.equal(streamed.status, 200, `PL-02: 第 ${i} 回流式必须 200`);
          assert.ok(streamed.text.includes('event: prose_done'), `PL-02: 第 ${i} 回必须完成 prose_done`);
          await env.queue.waitForSaveIdle(saveId);
        }
        const store = new SaveStore(storePath);
        try {
          const head = store.getMeta().headTurnId;
          const lineage = walkLineageTurns(store, head);
          assert.equal(lineage.length, 5, 'PL-02: 应生成 4 个新回合');
          for (let idx = 1; idx <= 4; idx += 1) {
            const turn = lineage[idx];
            const snap = store.getTurnInspectSnapshot(turn.id);
            assert.ok(snap, `PL-02: 第 ${idx} 回必须落库透视快照`);
            const promptHits = (snap.promptSegments || []).filter((seg) =>
              seg.content.includes('【三回祝福】'),
            );
            if (idx <= 3) {
              assert.ok(
                snap.pluginContexts?.some(
                  (c) =>
                    c.pluginId === PLUGIN_ID &&
                    c.source === 'state' &&
                    c.content.includes('【三回祝福】'),
                ),
                `PL-02: 第 ${idx} 回透视镜必须含插件状态上下文`,
              );
              assert.ok(promptHits.length > 0, `PL-02: 第 ${idx} 回 Prompt 必须注入插件状态`);
              assert.ok(
                promptHits.every((seg) => seg.layer === 'L2_hot'),
                `PL-02: 第 ${idx} 回插件状态只允许出现在 L2_hot`,
              );
              assert.ok(
                promptHits.some((seg) => seg.content.includes('<world_extension_context>')),
                `PL-02: 第 ${idx} 回插件状态必须包裹在 <world_extension_context> 内`,
              );
              assert.equal(
                (snap.promptSegments || []).some(
                  (seg) => seg.layer !== 'L2_hot' && seg.content.includes('【三回祝福】'),
                ),
                false,
                `PL-02: 第 ${idx} 回 L0/L1 严禁出现插件状态`,
              );
            } else {
              assert.equal(
                snap.pluginContexts?.some((c) => c.pluginId === PLUGIN_ID) || false,
                false,
                'PL-02: 第 4 回透视镜不得再含过期插件状态',
              );
              assert.equal(promptHits.length, 0, 'PL-02: 第 4 回 Prompt 不得再注入过期插件状态');
            }
          }
          assert.equal(
            store.projectPluginStatesAt(store.getMeta().headTurnId).some((s) => s.stateKey === 'blessing'),
            false,
            'PL-02: 第 4 回投影中过期状态必须消失',
          );
        } finally {
          store.close();
        }
        console.log('✅ PL-02 三回合 Buff 前 3 回注入 L2/透视镜 + 第 4 回自动失效 PASSED');
      } finally {
        await env.cleanup();
      }
    }

    // ==================== PL-02b 补充：本回冻结 pluginStateOps 注入 + 注入预算裁剪 ====================
    {
      const env = await createEnv({ pluginIds: [PLUGIN_ID] });
      try {
        await env.ctx.pluginManager.ensureSynced();
        const saveId = 'sv_pl02b';
        const { storePath } = seedSaveTurns(env, saveId, 0);
        const turn1 = await streamTurn(env, saveId, {
          text: '第1回行动',
          directorMode: 'turbo',
          pluginStateOps: [
            {
              pluginId: PLUGIN_ID,
              stateKey: 'roll',
              op: 'set',
              value: { n: 6 },
              promptText: '【本回骰子】点数 6',
              expiresAfterTurnIndex: 1,
            },
          ],
        });
        assert.equal(turn1.status, 200, 'PL-02b: 第 1 回流式必须 200');
        assert.ok(turn1.text.includes('event: prose_done'), 'PL-02b: 第 1 回必须完成 prose_done');
        await env.queue.waitForSaveIdle(saveId);
        const store = new SaveStore(storePath);
        try {
          const head1 = store.getMeta().headTurnId;
          const snap1 = store.getTurnInspectSnapshot(head1);
          assert.ok(snap1, 'PL-02b: 第 1 回必须落库透视快照');
          assert.ok(
            snap1.pluginContexts?.some(
              (c) =>
                c.pluginId === PLUGIN_ID &&
                c.source === 'state' &&
                c.content.includes('【本回骰子】'),
            ),
            'PL-02b: 本回冻结 pluginStateOps 必须当回注入透视镜',
          );
          const promptHits = (snap1.promptSegments || []).filter((seg) =>
            seg.content.includes('【本回骰子】'),
          );
          assert.ok(promptHits.length > 0, 'PL-02b: 本回冻结 pluginStateOps 必须当回注入 Prompt');
          assert.ok(
            promptHits.every((seg) => seg.layer === 'L2_hot'),
            'PL-02b: 本回插件状态仅允许出现在 L2_hot',
          );
        } finally {
          store.close();
        }
        const turn2 = await streamTurn(env, saveId, { text: '第2回行动', directorMode: 'turbo' });
        assert.equal(turn2.status, 200, 'PL-02b: 第 2 回流式必须 200');
        assert.ok(turn2.text.includes('event: prose_done'), 'PL-02b: 第 2 回必须完成 prose_done');
        await env.queue.waitForSaveIdle(saveId);
        const store2 = new SaveStore(storePath);
        try {
          const snap2 = store2.getTurnInspectSnapshot(store2.getMeta().headTurnId);
          assert.equal(
            snap2?.pluginContexts?.some((c) => c.content.includes('【本回骰子】')) || false,
            false,
            'PL-02b: expiresAfterTurnIndex=1 的当回状态在下一回必须过期',
          );
        } finally {
          store2.close();
        }

        // 注入预算：20 条超长 promptText 不得突破 6000 总字符预算
        const metaStore = new SaveStore(storePath);
        const metaBudget = metaStore.getMeta();
        metaStore.close();
        const bigOps = Array.from({ length: 20 }, (_, i) => ({
          stateKey: `big_${i}`,
          op: 'set' as const,
          value: i,
          promptText: `【超长状态${i}】` + '甲'.repeat(1500),
        }));
        const opsRes = await jsonRequest(
          env,
          'POST',
          `/api/saves/${saveId}/plugins/${PLUGIN_ID}/state-ops`,
          {
            expectedHeadTurnId: metaBudget.headTurnId,
            expectedTimelineRevision: metaBudget.timelineRevision,
            expectedContentRevision: metaBudget.contentRevision,
            ops: bigOps,
          },
        );
        assert.equal(opsRes.status, 200, 'PL-02b: 预算测试 state-ops 写入必须 200');
        const turn3 = await streamTurn(env, saveId, { text: '第3回行动', directorMode: 'turbo' });
        assert.equal(turn3.status, 200, 'PL-02b: 第 3 回流式必须 200');
        assert.ok(turn3.text.includes('event: prose_done'));
        await env.queue.waitForSaveIdle(saveId);
        const store3 = new SaveStore(storePath);
        try {
          const snap3 = store3.getTurnInspectSnapshot(store3.getMeta().headTurnId);
          const injected = (snap3?.pluginContexts || []).filter((c) => c.source === 'state');
          assert.ok(injected.length > 0, 'PL-02b: 预算内仍应注入部分插件状态');
          assert.ok(injected.length < 20, 'PL-02b: 超长插件状态必须被预算裁剪');
          const totalChars = injected.reduce((sum, c) => sum + c.content.length, 0);
          assert.ok(
            totalChars <= 6000,
            `PL-02b: 插件状态注入总字符不得超过 6000，实际=${totalChars}`,
          );
          const l2Seg = (snap3?.promptSegments || []).find(
            (seg) => seg.layer === 'L2_hot' && seg.content.includes('<world_extension_context>'),
          );
          assert.ok(l2Seg, 'PL-02b: L2_hot 必须包含 world_extension_context');
          const extStart = l2Seg!.content.indexOf('<world_extension_context>');
          const extEnd = l2Seg!.content.indexOf('</world_extension_context>');
          assert.ok(extEnd > extStart, 'PL-02b: world_extension_context 必须闭合');
          assert.ok(
            extEnd - extStart <= 6000 + 200,
            `PL-02b: world_extension_context 主体不得超过总预算，实际=${extEnd - extStart}`,
          );
        } finally {
          store3.close();
        }
        console.log('✅ PL-02b 本回冻结 pluginStateOps 当回注入 + 过期失效 + 插件状态注入预算裁剪 PASSED');
      } finally {
        await env.cleanup();
      }
    }

    // ==================== PL-03 ====================
    {
      const env = await createEnv({ pluginIds: [] });
      try {
        const saveId = 'sv_pl03';
        const { storePath, rootTurn } = seedSaveTurns(env, saveId, 0);
        const store = new SaveStore(storePath);
        const t1 = store.appendTurn({
          parentId: rootTurn.id,
          userInput: '第一回',
          actionIntent: null,
          proseText: '第一回正文。',
          directorSheet: null,
          activatedLoreIds: [],
          metrics: {},
        });
        const t2 = store.appendTurn({
          parentId: t1.id,
          userInput: '第二回',
          actionIntent: {
            text: '第二回',
            pluginStateOps: [
              {
                pluginId: 'p_roll',
                stateKey: 'temp',
                op: 'set',
                value: { n: 2 },
                promptText: '回退测试态',
                expiresAfterTurnIndex: null,
              },
            ],
          },
          proseText: '第二回正文。',
          directorSheet: null,
          activatedLoreIds: [],
          metrics: {},
        });
        store.upsertTurnAttachment({
          turnId: t2.id,
          pluginId: 'p_roll',
          slotKey: 'a',
          kind: 'audio',
          invalidationPolicy: 'turn_bound',
          mediaFile: 't2_media.bin',
          mediaBytes: 4,
        });
        store.close();
        writeMediaFile(env, saveId, 't2_media.bin', 'DATA');
        const beforeRev = new SaveStore(storePath).getMeta().timelineRevision;
        const del = await env.ctx.lifecycle.deleteTurn({ rawSaveId: saveId, turnId: t2.id });
        const after = del.store;
        assert.equal(after.getMeta().headTurnId, t1.id, 'PL-03: HEAD 必须回退到 N-1');
        assert.equal(after.getMeta().timelineRevision, beforeRev + 1, 'PL-03: 回滚必须递增时间线版本');
        assert.equal(after.getTurn(t2.id), null, 'PL-03: 第 N 回必须被删除');
        assert.equal(after.listTurnAttachments().length, 0, 'PL-03: 第 N 回附件必须级联清除');
        assert.equal(
          after.projectPluginStatesAt(after.getMeta().headTurnId).some((s) => s.stateKey === 'temp'),
          false,
          'PL-03: HEAD 投影必须回退至不含被删回状态',
        );
        assert.equal(
          fs.existsSync(path.join(getSaveMediaDir(env.savesDir, saveId), 't2_media.bin')),
          false,
          'PL-03: 被回滚回合的媒体文件必须清理',
        );
        assert.deepEqual(after.checkForeignKeys(), [], 'PL-03: 回滚后外键必须整洁');
        console.log('✅ PL-03 删除/回滚第 N 回级联清除状态/附件/媒体且 HEAD 回退 PASSED');
      } finally {
        await env.cleanup();
      }
    }

    // ==================== PL-04 ====================
    {
      const env = await createEnv({ pluginIds: [PLUGIN_ID] });
      try {
        await env.ctx.pluginManager.ensureSynced();
        const saveId = 'sv_pl04';
        const { storePath, rootTurn } = seedSaveTurns(env, saveId, 0);
        const store = new SaveStore(storePath);
        const t1 = store.appendTurn({
          parentId: rootTurn.id,
          userInput: '第1回',
          actionIntent: null,
          proseText: '第1回正文。',
          directorSheet: null,
          activatedLoreIds: [],
          metrics: {},
        });
        const t2 = store.appendTurn({
          parentId: t1.id,
          userInput: '第2回',
          actionIntent: {
            text: '第2回',
            pluginStateOps: [
              {
                pluginId: PLUGIN_ID,
                stateKey: 'route',
                op: 'set',
                value: { step: 2 },
                promptText: '重续继承态',
                expiresAfterTurnIndex: null,
              },
            ],
          },
          proseText: '第2回旧正文。',
          directorSheet: null,
          activatedLoreIds: [],
          metrics: {},
        });
        const t3 = store.appendTurn({
          parentId: t2.id,
          userInput: '第3回',
          actionIntent: null,
          proseText: '第3回旧正文。',
          directorSheet: null,
          activatedLoreIds: [],
          metrics: {},
        });
        store.upsertTurnAttachment({
          turnId: t2.id,
          pluginId: PLUGIN_ID,
          slotKey: 'old2',
          kind: 'audio',
          invalidationPolicy: 'turn_bound',
          title: '旧2',
          mediaFile: 'old2.bin',
          mediaBytes: 4,
        });
        store.upsertTurnAttachment({
          turnId: t3.id,
          pluginId: PLUGIN_ID,
          slotKey: 'old3',
          kind: 'audio',
          invalidationPolicy: 'turn_bound',
          title: '旧3',
          mediaFile: 'old3.bin',
          mediaBytes: 4,
        });
        store.close();
        writeMediaFile(env, saveId, 'old2.bin', 'OLD2');
        writeMediaFile(env, saveId, 'old3.bin', 'OLD3');
        const oldTurnIds = [t2.id, t3.id];

        const regen = await regenerateTurn(env, saveId, { targetTurnId: t2.id });
        assert.equal(regen.status, 200, 'PL-04: 重续流式必须 200');
        assert.ok(regen.text.includes('event: prose_done'), 'PL-04: 重续必须完成 prose_done');
        await env.queue.waitForSaveIdle(saveId);

        const check = new SaveStore(storePath);
        try {
          const meta = check.getMeta();
          const head = check.getTurn(meta.headTurnId);
          assert.ok(head && head.turnIndex === 2, 'PL-04: 重续后 HEAD 必须为新第 2 回');
          assert.equal(head.parentId, t1.id);
          assert.equal(oldTurnIds.includes(head.id), false, 'PL-04: 重续必须生成新回合行');
          for (const oldId of oldTurnIds) {
            assert.equal(check.getTurn(oldId), null, 'PL-04: 旧 >= N 回合必须被截断');
          }
          assert.ok(
            head.actionIntent?.pluginStateOps?.some((op) => op.stateKey === 'route'),
            'PL-04: 重续必须继承/重放 pluginStateOps',
          );
          const projected = check.projectPluginStatesAt(head.id, head.turnIndex);
          assert.ok(
            projected.some((s) => s.pluginId === PLUGIN_ID && s.stateKey === 'route' && s.promptText === '重续继承态'),
            'PL-04: 重续后的状态投影必须包含继承状态',
          );
          assert.equal(check.listTurnAttachments().length, 0, 'PL-04: 旧 >= N 附件必须清理干净');
          const mediaDir = getSaveMediaDir(env.savesDir, saveId);
          assert.equal(fs.existsSync(path.join(mediaDir, 'old2.bin')), false, 'PL-04: 旧媒体 old2 必须删除');
          assert.equal(fs.existsSync(path.join(mediaDir, 'old3.bin')), false, 'PL-04: 旧媒体 old3 必须删除');

          // 失败时旧线无损：让 writer 接口返回 500
          check.upsertTurnAttachment({
            turnId: head.id,
            pluginId: PLUGIN_ID,
            slotKey: 'keep_fail',
            kind: 'markdown',
            invalidationPolicy: 'turn_bound',
            title: '失败保护',
            textContent: '保持',
          });
          const before2 = check.getMeta();
          const restoreMock = setMockFetch((async (input: string | URL | Request) => {
            const url = urlOfFetchInput(input);
            if (url.includes('writer.invalid')) return new Response('writer boom', { status: 500 });
            return makeLogicJsonResponse();
          }) as typeof fetch);
          let failText = '';
          try {
            const failed = await regenerateTurn(env, saveId, { targetTurnId: head.id });
            assert.equal(failed.status, 200, 'PL-04: 流式失败仍以 SSE 返回');
            failText = failed.text;
            await sleep(120);
          } finally {
            restoreMock();
          }
          assert.ok(failText.includes('event: error'), 'PL-04: writer 失败必须输出 error 事件');
          const afterFail = new SaveStore(storePath);
          try {
            assert.equal(afterFail.getMeta().headTurnId, before2.headTurnId, 'PL-04: 失败时旧线 HEAD 不得变化');
            assert.equal(afterFail.getMeta().timelineRevision, before2.timelineRevision, 'PL-04: 失败时旧线时间线不得变化');
            assert.equal(afterFail.getMeta().contentRevision, before2.contentRevision, 'PL-04: 失败时内容版本不得变化');
            assert.equal(afterFail.getTurn(head.id)?.proseText, head.proseText, 'PL-04: 失败时旧正文必须保留');
            assert.equal(afterFail.listTurnAttachments().length, 1, 'PL-04: 失败时旧附件必须保留');
          } finally {
            afterFail.close();
          }
        } finally {
          check.close();
        }
        console.log('✅ PL-04 覆盖重续继承 pluginStateOps + 旧附件/媒体清理 + 失败旧线无损 PASSED');
      } finally {
        await env.cleanup();
      }
    }

    // ==================== PL-05 ====================
    {
      const env = await createEnv({ pluginIds: [] });
      try {
        const saveId = 'sv_pl05';
        const { storePath, turns } = seedSaveTurns(env, saveId, 2);
        const t1 = turns[1];
        const t2 = turns[2];
        const setup = new SaveStore(storePath);
        setup.upsertTurnAttachment({
          turnId: t1.id,
          pluginId: PLUGIN_ID,
          slotKey: 'm1',
          kind: 'audio',
          invalidationPolicy: 'turn_bound',
          title: '第1回音频',
          mediaFile: 'f1.bin',
          mediaBytes: 4,
        });
        setup.upsertTurnAttachment({
          turnId: t2.id,
          pluginId: PLUGIN_ID,
          slotKey: 'm2',
          kind: 'audio',
          invalidationPolicy: 'turn_bound',
          title: '第2回音频',
          mediaFile: 'f2.bin',
          mediaBytes: 4,
        });
        setup.close();
        const srcDir = getSaveMediaDir(env.savesDir, saveId);
        writeMediaFile(env, saveId, 'f1.bin', 'F1F1');
        writeMediaFile(env, saveId, 'f2.bin', 'F2F2');

        const forkA = await env.ctx.lifecycle.forkSave({
          rawSaveId: saveId,
          turnId: t1.id,
          title: 'PL05-A',
        });
        const dirA = getSaveMediaDir(env.savesDir, forkA.newSaveId);
        const attsA = forkA.newStore.listTurnAttachments();
        assert.equal(attsA.length, 1, 'PL-05: 从第 1 回分叉只继承 <= 1 回附件');
        assert.equal(attsA[0].turnId, t1.id);
        assert.equal(fs.existsSync(path.join(dirA, 'f1.bin')), true, 'PL-05: 分叉档必须建立保留媒体文件');
        assert.equal(fs.existsSync(path.join(dirA, 'f2.bin')), false, 'PL-05: 第 2 回媒体不得继承');
        const srcStat = fs.statSync(path.join(srcDir, 'f1.bin'));
        const forkStat = fs.statSync(path.join(dirA, 'f1.bin'));
        assert.ok(srcStat.nlink >= 2 || srcStat.ino === forkStat.ino, 'PL-05: 同盘应优先硬链接建立媒体文件');
        fs.unlinkSync(path.join(dirA, 'f1.bin'));
        assert.equal(fs.readFileSync(path.join(srcDir, 'f1.bin'), 'utf8'), 'F1F1', 'PL-05: 删除分叉媒体不得影响源档');
        assert.equal(forkA.newStore.getMeta().id === saveId, false, 'PL-05: 分叉存档库必须物理隔离');

        const forkB = await env.ctx.lifecycle.forkSave({
          rawSaveId: saveId,
          turnId: t1.id,
          title: 'PL05-B',
        });
        const dirB = getSaveMediaDir(env.savesDir, forkB.newSaveId);
        fs.unlinkSync(path.join(srcDir, 'f1.bin'));
        assert.equal(fs.readFileSync(path.join(dirB, 'f1.bin'), 'utf8'), 'F1F1', 'PL-05: 删除源档媒体不得影响分叉档');
        console.log('✅ PL-05 分叉仅继承 <=1 回附件 + 硬链接优先 + 双侧删除互不影响 PASSED');
      } finally {
        await env.cleanup();
      }
    }

    // ==================== PL-06 ====================
    {
      const env = await createEnv({ pluginIds: [] });
      try {
        const saveId = 'sv_pl06';
        const { storePath, turns } = seedSaveTurns(env, saveId, 1);
        const t1 = turns[1];
        const setup = new SaveStore(storePath);
        setup.appendPluginStateOpsAtTurn({
          turnId: t1.id,
          pluginId: 'p_resync',
          ops: [
            {
              stateKey: 'anchor',
              op: 'set',
              value: { keep: true },
              promptText: '重抽保留态',
              expiresAfterTurnIndex: null,
            },
          ],
          bumpContentRevision: true,
        });
        setup.upsertTurnAttachment({
          turnId: t1.id,
          pluginId: 'p_resync',
          slotKey: 'markdown_keep',
          kind: 'markdown',
          invalidationPolicy: 'prose_bound',
          title: '保留附件',
          textContent: '# 保留',
        });
        setup.upsertTurnAttachment({
          turnId: t1.id,
          pluginId: 'p_resync',
          slotKey: 'media_keep',
          kind: 'audio',
          invalidationPolicy: 'turn_bound',
          title: '保留媒体',
          mediaFile: 'keep.bin',
          mediaBytes: 4,
        });
        setup.close();
        writeMediaFile(env, saveId, 'keep.bin', 'KEEP');

        const res = await jsonRequest(env, 'POST', `/api/saves/${saveId}/turns/${t1.id}/resync-aftermath`, {});
        const json = (await res.json()) as { ok?: boolean; error?: string };
        assert.equal(res.status, 200, `PL-06: 重抽场记必须 200：${JSON.stringify(json)}`);
        assert.equal(json.ok, true);

        const check = new SaveStore(storePath);
        try {
          const records = check.getPluginTurnStateRecords(t1.id);
          assert.equal(records.length, 1, 'PL-06: 重抽场记永久保留 plugin_turn_states');
          assert.equal(records[0].stateKey, 'anchor');
          const atts = check.listTurnAttachments({ turnId: t1.id });
          assert.equal(atts.length, 2, 'PL-06: 重抽场记永久保留 turn_attachments');
          assert.equal(
            fs.existsSync(path.join(getSaveMediaDir(env.savesDir, saveId), 'keep.bin')),
            true,
            'PL-06: 重抽场记必须保留 .media 文件',
          );
        } finally {
          check.close();
        }
        console.log('✅ PL-06 重抽场记完整保留插件状态与附件/媒体 PASSED');
      } finally {
        await env.cleanup();
      }
    }

    // ==================== PL-07 ====================
    {
      const env = await createEnv({ pluginIds: [PLUGIN_ID] });
      try {
        await env.ctx.pluginManager.ensureSynced();
        const saveId = 'sv_pl07';
        const { storePath, turns } = seedSaveTurns(env, saveId, 1);
        const t1 = turns[1];
        const pbTokenRes = (await callAction(env, PLUGIN_ID, 'createToken', {
          saveId,
          turnId: t1.id,
          slotKey: 'pb2',
          invalidationPolicy: 'prose_bound',
        })) as { token: string };
        const tbTokenRes = (await callAction(env, PLUGIN_ID, 'createToken', {
          saveId,
          turnId: t1.id,
          slotKey: 'tb2',
          invalidationPolicy: 'turn_bound',
        })) as { token: string };
        const attachPb = (await callAction(env, PLUGIN_ID, 'attachNote', {
          saveId,
          turnId: t1.id,
          slotKey: 'pb',
          invalidationPolicy: 'prose_bound',
          title: '正文绑定附件',
        })) as { ok: boolean; attachment?: TurnAttachmentRecord };
        assert.equal(attachPb.ok, true, 'PL-07: prose_bound 附件初始写入成功');
        const attachTb = (await callAction(env, PLUGIN_ID, 'attachNote', {
          saveId,
          turnId: t1.id,
          slotKey: 'tb',
          invalidationPolicy: 'turn_bound',
          title: '回合绑定附件',
        })) as { ok: boolean };
        assert.equal(attachTb.ok, true);

        const editStore = new SaveStore(storePath);
        const updated = editStore.updateTurnProse(t1.id, '原地润色后的正文。');
        editStore.close();
        assert.equal(updated?.proseVersion, 2);

        const attListRes = await env.ctx.app.request(`/api/saves/${saveId}/attachments?turnId=${t1.id}`);
        assert.equal(attListRes.status, 200);
        const attList = (await attListRes.json()) as { attachments: TurnAttachmentRecord[] };
        const pbAtt = attList.attachments.find((a) => a.slotKey === 'pb');
        const tbAtt = attList.attachments.find((a) => a.slotKey === 'tb');
        assert.equal(pbAtt?.stale, true, 'PL-07: 正文编辑后 prose_bound 附件必须 stale=true');
        assert.equal(tbAtt?.stale, false, 'PL-07: 正文编辑后 turn_bound 附件必须保持有效');

        const oldWrite = (await callAction(env, PLUGIN_ID, 'attach', {
          saveId,
          turnId: t1.id,
          taskToken: pbTokenRes.token,
          slotKey: 'pb2',
          kind: 'markdown',
          invalidationPolicy: 'prose_bound',
          title: '旧任务写回',
          textContent: '不应写入',
          expectedProseVersion: 1,
        })) as { ok: boolean; code?: string };
        assert.equal(oldWrite.ok, false, 'PL-07: 旧正文任务写回必须被拒绝');
        assert.equal(oldWrite.code, 'STALE_PROSE_VERSION', 'PL-07: 必须返回 STALE_PROSE_VERSION');

        // token 认领的 slotKey 与失效策略不可被请求参数绕过
        const crossSlotWrite = (await callAction(env, PLUGIN_ID, 'attach', {
          saveId,
          turnId: t1.id,
          taskToken: pbTokenRes.token,
          slotKey: 'pb2_other',
          kind: 'markdown',
          invalidationPolicy: 'prose_bound',
          title: '跨槽写回',
          textContent: '不应写入',
          expectedProseVersion: 1,
        })) as { ok: boolean; code?: string };
        assert.equal(crossSlotWrite.ok, false, 'PL-07: 跨 slotKey 写回必须被拒绝');
        assert.equal(crossSlotWrite.code, 'STALE_TASK_TOKEN', 'PL-07: 跨槽写回必须返回 STALE_TASK_TOKEN');
        const downgradeWrite = (await callAction(env, PLUGIN_ID, 'attach', {
          saveId,
          turnId: t1.id,
          taskToken: pbTokenRes.token,
          slotKey: 'pb2',
          kind: 'markdown',
          invalidationPolicy: 'turn_bound',
          title: '策略降级写回',
          textContent: '不应写入',
        })) as { ok: boolean; code?: string };
        assert.equal(downgradeWrite.ok, false, 'PL-07: prose_bound 令牌不得以 turn_bound 参数绕过校验');
        assert.equal(downgradeWrite.code, 'INVALID_ATTACHMENT', 'PL-07: 策略不一致必须返回 INVALID_ATTACHMENT');

        const tbWrite = (await callAction(env, PLUGIN_ID, 'attach', {
          saveId,
          turnId: t1.id,
          taskToken: tbTokenRes.token,
          slotKey: 'tb2',
          kind: 'markdown',
          invalidationPolicy: 'turn_bound',
          title: '回合绑定新任务',
          textContent: '允许写入',
        })) as { ok: boolean };
        assert.equal(tbWrite.ok, true, 'PL-07: turn_bound 旧任务在正文编辑后仍有效');
        console.log('✅ PL-07 prose_bound 标 stale + 旧任务 STALE_PROSE_VERSION + turn_bound 有效 PASSED');
      } finally {
        await env.cleanup();
      }
    }

    // ==================== PL-08 ====================
    {
      const env = await createEnv({ pluginIds: [] });
      try {
        const saveId = 'sv_pl08';
        const { storePath, rootTurn } = seedSaveTurns(env, saveId, 0);
        const setup = new SaveStore(storePath);
        setup.appendPluginStateOpsAtTurn({
          turnId: rootTurn.id,
          pluginId: 'p_opening',
          ops: [{ stateKey: 'op0', op: 'set', value: 1, promptText: '第0回插件态' }],
          bumpContentRevision: true,
        });
        setup.upsertTurnAttachment({
          turnId: rootTurn.id,
          pluginId: 'p_opening',
          slotKey: 'op0_media',
          kind: 'audio',
          invalidationPolicy: 'turn_bound',
          title: '第0回媒体',
          mediaFile: 'op0.bin',
          mediaBytes: 4,
        });
        setup.close();
        writeMediaFile(env, saveId, 'op0.bin', 'OP0');
        const token = env.ctx.taskEpoch.createToken({
          saveId,
          turnId: rootTurn.id,
          pluginId: 'p_opening',
          turnIndex: 0,
          proseVersion: rootTurn.proseVersion,
          invalidationPolicy: 'prose_bound',
          slotKey: 'op0_media',
        });

        const switched = await env.ctx.lifecycle.switchOpening({
          rawSaveId: saveId,
          prepare: () => ({
            openingId: OPENING.id,
            openingProse: '切换后的新开场白正文。',
            initialState: env.initState,
          }),
        });
        const counts = rawCounts(storePath);
        assert.equal(counts.pluginStates, 0, 'PL-08: switchOpening 必须同事务清空第 0 回 plugin_turn_states');
        assert.equal(counts.attachments, 0, 'PL-08: switchOpening 必须同事务清空第 0 回 turn_attachments');
        assert.equal(
          fs.existsSync(path.join(getSaveMediaDir(env.savesDir, saveId), 'op0.bin')),
          false,
          'PL-08: switchOpening 必须删除第 0 回旧媒体文件',
        );
        const validation = env.ctx.taskEpoch.validate({
          token,
          saveId,
          turnId: rootTurn.id,
          pluginId: 'p_opening',
        });
        assert.equal(validation.ok, false, 'PL-08: switchOpening 必须同步作废第 0 回 taskToken');
        assert.equal(validation.ok ? '' : validation.code, 'STALE_TASK_TOKEN');
        assert.equal(switched.switched.rootTurn.turnIndex, 0);
        console.log('✅ PL-08 切换开场白同事务清第 0 回插件两表 + 删媒体 + 作废 taskToken PASSED');
      } finally {
        await env.cleanup();
      }
    }

    // ==================== PL-09 ====================
    {
      const env = await createEnv({ pluginIds: [PLUGIN_ID] });
      try {
        await env.ctx.pluginManager.ensureSynced();
        const saveId = 'sv_pl09';
        const { storePath, turns } = seedSaveTurns(env, saveId, 1);
        const t1 = turns[1];
        const oldTok = (await callAction(env, PLUGIN_ID, 'createToken', {
          saveId,
          turnId: t1.id,
          slotKey: 'race',
          invalidationPolicy: 'prose_bound',
        })) as { token: string };
        const newTok = (await callAction(env, PLUGIN_ID, 'createToken', {
          saveId,
          turnId: t1.id,
          slotKey: 'race',
          invalidationPolicy: 'prose_bound',
        })) as { token: string };
        const mediaBase64 = Buffer.from('RACE-AUDIO-DATA').toString('base64');
        const [oldRes, newRes] = await Promise.all([
          callAction(env, PLUGIN_ID, 'attach', {
            saveId,
            turnId: t1.id,
            taskToken: oldTok.token,
            slotKey: 'race',
            kind: 'audio',
            invalidationPolicy: 'prose_bound',
            title: '旧慢任务',
            mimeType: 'audio/mpeg',
            mediaBase64,
            mediaExt: 'mp3',
          }) as Promise<{ ok: boolean; code?: string }>,
          callAction(env, PLUGIN_ID, 'attach', {
            saveId,
            turnId: t1.id,
            taskToken: newTok.token,
            slotKey: 'race',
            kind: 'audio',
            invalidationPolicy: 'prose_bound',
            title: '新任务',
            mimeType: 'audio/mpeg',
            mediaBase64,
            mediaExt: 'mp3',
          }) as Promise<{ ok: boolean }>,
        ]);
        assert.equal(oldRes.ok, false, 'PL-09: 同 slotKey 旧令牌慢任务必须被拒绝');
        assert.equal(oldRes.code, 'STALE_TASK_TOKEN', 'PL-09: 必须返回 STALE_TASK_TOKEN');
        assert.equal(newRes.ok, true, 'PL-09: 新令牌任务必须成功');
        const store = new SaveStore(storePath);
        try {
          const atts = store.listTurnAttachments({ turnId: t1.id, pluginId: PLUGIN_ID });
          assert.equal(atts.length, 1, 'PL-09: 同 slotKey 最终只允许保留一件附件');
          assert.equal(atts[0].title, '新任务');
        } finally {
          store.close();
        }
        const mediaDir = getSaveMediaDir(env.savesDir, saveId);
        const files = fs.readdirSync(mediaDir);
        assert.equal(files.length, 1, `PL-09: 慢任务临时/媒体文件必须自清理，实际=${files.join(',')}`);
        console.log('✅ PL-09 同 slotKey 并发 taskToken 抢占 STALE_TASK_TOKEN + 临时文件清理 PASSED');
      } finally {
        await env.cleanup();
      }
    }

    // ==================== PL-10 ====================
    {
      const env = await createEnv({ pluginIds: [PLUGIN_ID] });
      try {
        await env.ctx.pluginManager.ensureSynced();
        const saveId = 'sv_pl10';
        const { turns } = seedSaveTurns(env, saveId, 1);
        const t1 = turns[1];
        const attachRes = (await callAction(env, PLUGIN_ID, 'attachMedia', {
          saveId,
          turnId: t1.id,
          slotKey: 'media1',
          kind: 'audio',
          invalidationPolicy: 'turn_bound',
          title: 'Range 音频',
          mimeType: 'audio/mpeg',
          mediaExt: 'mp3',
          mediaText: '0123456789ABCDEF',
        })) as { ok: boolean; attachment?: TurnAttachmentRecord };
        assert.equal(attachRes.ok, true, 'PL-10: attachMedia 必须成功');
        const mediaFile = attachRes.attachment?.mediaFile;
        assert.ok(mediaFile, 'PL-10: 必须返回 mediaFile');

        const mediaUrl = `/api/saves/${saveId}/media/${mediaFile}`;
        const full = await env.ctx.app.request(mediaUrl);
        assert.equal(full.status, 200, 'PL-10: 已登记媒体必须 200');
        assert.equal(full.headers.get('accept-ranges'), 'bytes');
        assert.equal(full.headers.get('content-type'), 'audio/mpeg');
        assert.equal(full.headers.get('x-content-type-options'), 'nosniff', 'PL-10: 媒体 200 必须带 nosniff');
        assert.equal(Buffer.from(await full.arrayBuffer()).toString('utf8'), '0123456789ABCDEF');

        const partial = await env.ctx.app.request(mediaUrl, { headers: { range: 'bytes=0-9' } });
        assert.equal(partial.status, 206, 'PL-10: Range 必须返回 206 Partial Content');
        assert.equal(partial.headers.get('content-range'), 'bytes 0-9/16');
        assert.equal(partial.headers.get('content-length'), '10');
        assert.equal(partial.headers.get('x-content-type-options'), 'nosniff', 'PL-10: 媒体 206 必须带 nosniff');
        assert.equal(await partial.text(), '0123456789');

        const htmlAttachRes = (await callAction(env, PLUGIN_ID, 'attachMedia', {
          saveId,
          turnId: t1.id,
          slotKey: 'media_html',
          kind: 'image',
          invalidationPolicy: 'turn_bound',
          title: 'HTML 媒体附件',
          mimeType: 'text/html',
          mediaExt: 'html',
          mediaText: '<script>alert(1)</script>',
        })) as { ok: boolean; attachment?: TurnAttachmentRecord };
        assert.equal(htmlAttachRes.ok, true, 'PL-10: HTML 媒体附件必须创建成功');
        const htmlMediaFile = htmlAttachRes.attachment?.mediaFile;
        assert.ok(htmlMediaFile, 'PL-10: HTML 媒体附件必须返回 mediaFile');
        const htmlUrl = `/api/saves/${saveId}/media/${htmlMediaFile}`;
        const htmlFull = await env.ctx.app.request(htmlUrl);
        assert.equal(htmlFull.status, 200);
        assert.equal(htmlFull.headers.get('x-content-type-options'), 'nosniff');
        assert.ok(
          (htmlFull.headers.get('content-disposition') || '').startsWith('attachment'),
          'PL-10: HTML 媒体必须强制 attachment 下载',
        );
        assert.equal(htmlFull.headers.get('content-security-policy'), 'sandbox', 'PL-10: HTML 媒体必须带 CSP sandbox');
        const htmlRange = await env.ctx.app.request(htmlUrl, { headers: { range: 'bytes=0-7' } });
        assert.equal(htmlRange.status, 206);
        assert.equal(htmlRange.headers.get('x-content-type-options'), 'nosniff');
        assert.ok((htmlRange.headers.get('content-disposition') || '').startsWith('attachment'));
        assert.equal(htmlRange.headers.get('content-security-policy'), 'sandbox');

        const svgAttachRes = (await callAction(env, PLUGIN_ID, 'attachMedia', {
          saveId,
          turnId: t1.id,
          slotKey: 'media_svg',
          kind: 'image',
          invalidationPolicy: 'turn_bound',
          title: 'SVG 媒体附件',
          mimeType: 'image/svg+xml',
          mediaExt: 'svg',
          mediaText: '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
        })) as { ok: boolean; attachment?: TurnAttachmentRecord };
        assert.equal(svgAttachRes.ok, true);
        const svgMediaFile = svgAttachRes.attachment?.mediaFile;
        assert.ok(svgMediaFile);
        const svgFull = await env.ctx.app.request(`/api/saves/${saveId}/media/${svgMediaFile}`);
        assert.equal(svgFull.status, 200);
        assert.equal(svgFull.headers.get('x-content-type-options'), 'nosniff');
        assert.ok((svgFull.headers.get('content-disposition') || '').startsWith('attachment'));
        assert.equal(svgFull.headers.get('content-security-policy'), 'sandbox');
        const svgRange = await env.ctx.app.request(`/api/saves/${saveId}/media/${svgMediaFile}`, {
          headers: { range: 'bytes=0-9' },
        });
        assert.equal(svgRange.status, 206, 'PL-10: SVG 媒体 Range 必须返回 206');
        assert.equal(svgRange.headers.get('x-content-type-options'), 'nosniff');
        assert.ok((svgRange.headers.get('content-disposition') || '').startsWith('attachment'));
        assert.equal(svgRange.headers.get('content-security-policy'), 'sandbox');

        const badRange = await env.ctx.app.request(mediaUrl, { headers: { range: 'bytes=99-100' } });
        assert.equal(badRange.status, 416, 'PL-10: Range 越界必须 416');

        const mediaDir = getSaveMediaDir(env.savesDir, saveId);
        fs.writeFileSync(path.join(mediaDir, 'orphan_unregistered.bin'), Buffer.from('ORPHAN'));
        const orphanRes = await env.ctx.app.request(`/api/saves/${saveId}/media/orphan_unregistered.bin`);
        assert.equal(orphanRes.status, 404, 'PL-10: 未登记媒体必须 404');
        const orphanJson = (await orphanRes.json()) as { code?: string };
        assert.equal(orphanJson.code, 'MEDIA_MISSING');

        const badNameRes = await env.ctx.app.request(`/api/saves/${saveId}/media/bad!name`);
        assert.equal(badNameRes.status, 400, 'PL-10: 非法媒体文件名必须 400');
        console.log('✅ PL-10 媒体登记校验 + 完整 200 + Range 206 + 416/404/400 边界 PASSED');
      } finally {
        await env.cleanup();
      }
    }

    // ==================== PL-11 ====================
    {
      const env = await createEnv({ pluginIds: [PLUGIN_ID] });
      try {
        await env.ctx.pluginManager.ensureSynced();
        const saveId = 'sv_pl11';
        const { storePath, turns } = seedSaveTurns(env, saveId, 1);
        const t1 = turns[1];
        await callAction(env, PLUGIN_ID, 'resetState', {});
        const store0 = new SaveStore(storePath);
        const meta0 = store0.getMeta();
        store0.close();
        const stateRes = (await callAction(env, PLUGIN_ID, 'applyHeadStateOps', {
          saveId,
          expectedHeadTurnId: meta0.headTurnId,
          expectedTimelineRevision: meta0.timelineRevision,
          expectedContentRevision: meta0.contentRevision,
          ops: [
            {
              stateKey: 'keep',
              op: 'set',
              value: { alive: true },
              promptText: '禁用保留态',
              expiresAfterTurnIndex: null,
            },
          ],
        })) as { ok: boolean };
        assert.equal(stateRes.ok, true, 'PL-11: 头部状态写入成功');

        env.ctx.eventBus.publish({
          type: 'turn.committed',
          saveId,
          turnId: t1.id,
          turnIndex: 1,
          payload: {},
        });
        await waitFor(async () => {
          const st = (await callAction(env, PLUGIN_ID, 'getState', {})) as {
            events: Array<{ type: string }>;
          };
          return st.events.some((e) => e.type === 'on:turn.committed');
        }, 4000, 40, 'PL-11 插件未收到 turn.committed 事件');

        const disableRes = await jsonRequest(env, 'POST', `/api/plugins/${PLUGIN_ID}/disable`, {});
        assert.equal(disableRes.status, 200, 'PL-11: 停用插件必须 200');
        const disableJson = (await disableRes.json()) as { plugin?: { enabled?: boolean } };
        assert.equal(disableJson.plugin?.enabled, false);
        await waitFor(
          () => env.ctx.pluginManager.getActivePluginIds().length === 0,
          3000,
          40,
          'PL-11 插件停用后仍活跃',
        );
        assert.equal(env.ctx.pluginManager.getHostStatus().running, false, 'PL-11: 0 启用服务端插件必须停止宿主');

        env.ctx.eventBus.publish({
          type: 'turn.committed',
          saveId,
          turnId: t1.id,
          turnIndex: 1,
          payload: {},
        });
        await sleep(80);
        const disabledAction = await jsonRequest(
          env,
          'POST',
          `/api/plugins/${PLUGIN_ID}/actions/getState`,
          {},
        );
        assert.equal(disabledAction.status, 409, 'PL-11: 禁用后动作必须 409 PLUGIN_DISABLED');
        const disabledJson = (await disabledAction.json()) as { code?: string };
        assert.equal(disabledJson.code, 'PLUGIN_DISABLED');

        const check = new SaveStore(storePath);
        try {
          assert.equal(check.getPluginTurnStateRecords(t1.id).length, 1, 'PL-11: 禁用不得删除历史插件状态记录');
          const all = check.projectPluginStatesAt(check.getMeta().headTurnId);
          assert.ok(all.some((s) => s.stateKey === 'keep'), 'PL-11: 历史投影记录仍可查询');
          const enabled = check.projectPluginStatesAt(check.getMeta().headTurnId, undefined, {
            enabledPluginIds: env.ctx.pluginManager.getEnabledPluginIds(),
          });
          assert.equal(enabled.length, 0, 'PL-11: 禁用后 L2 注入过滤必须返回空');
          const extText = buildWorldExtensionContextText({
            actionIntent: { text: '继续' },
            stateBeforeStage4: env.initState,
            stagedEvents: [],
            wpMeta: env.meta,
            allEntities: [],
            charCanonicalizer: new EntityCanonicalizer({ entities: [], state: env.initState }),
            weCanonicalizer: new WorldEntityCanonicalizer({ entities: [], state: env.initState }),
            pluginStates: enabled,
          });
          assert.equal(extText.includes('禁用保留态'), false, 'PL-11: 禁用后 L2 文本严禁包含插件状态');
        } finally {
          check.close();
        }
        console.log('✅ PL-11 禁用插件即时停止 L2 注入与事件派发（P9）且历史记录保留 PASSED');
      } finally {
        await env.cleanup();
      }
    }

    // ==================== PL-12 ====================
    {
      const env = await createEnv({ pluginIds: [PLUGIN_ID] });
      try {
        await env.ctx.pluginManager.ensureSynced();
        const saveId = 'sv_pl12';
        const { storePath, turns } = seedSaveTurns(env, saveId, 0);
        const setup = new SaveStore(storePath);
        const t1 = setup.appendTurn({
          parentId: turns[0].id,
          userInput: '插件回合',
          actionIntent: {
            text: '插件回合',
            extensionContexts: [
              {
                extensionId: PLUGIN_ID,
                title: '插件提示',
                content: '插件上下文内容',
                source: 'application_plugin',
              },
            ],
            pluginStateOps: [
              {
                pluginId: PLUGIN_ID,
                stateKey: 's1',
                op: 'set',
                value: 1,
                promptText: '插件状态文本',
                expiresAfterTurnIndex: null,
              },
            ],
          },
          proseText: '第一回正文。',
          directorSheet: null,
          activatedLoreIds: [],
          metrics: {},
        });
        setup.upsertTurnAttachment({
          turnId: t1.id,
          pluginId: PLUGIN_ID,
          slotKey: 'md1',
          kind: 'markdown',
          invalidationPolicy: 'turn_bound',
          title: '旧插件附件',
          textContent: '# 保留附件',
        });
        setup.upsertTurnAttachment({
          turnId: t1.id,
          pluginId: PLUGIN_ID,
          slotKey: 'aud1',
          kind: 'audio',
          invalidationPolicy: 'turn_bound',
          title: '旧插件音频',
          mediaFile: 'pl12.bin',
          mediaBytes: 4,
        });
        setup.close();
        writeMediaFile(env, saveId, 'pl12.bin', 'PL12');

        fs.rmSync(path.join(env.pluginsDir, PLUGIN_ID), { recursive: true, force: true });
        const rescanRes = await jsonRequest(env, 'POST', '/api/plugins/rescan', {});
        assert.equal(rescanRes.status, 200, 'PL-12: 重扫必须 200');
        const rescanJson = (await rescanRes.json()) as { removedIds?: string[] };
        assert.ok(rescanJson.removedIds?.includes(PLUGIN_ID), 'PL-12: 删除目录后重扫必须报告 removedIds');
        const listRes = await env.ctx.app.request('/api/plugins');
        const listJson = (await listRes.json()) as { plugins: Array<{ id: string }> };
        assert.equal(listJson.plugins.some((p) => p.id === PLUGIN_ID), false);

        const detailRes = await env.ctx.app.request(`/api/saves/${saveId}`);
        assert.equal(detailRes.status, 200, 'PL-12: 插件删除后打开旧档必须 200');
        const detailJson = (await detailRes.json()) as { attachments?: TurnAttachmentRecord[] };
        assert.equal(detailJson.attachments?.length, 2, 'PL-12: 旧档附件记录必须可读');
        const mediaRes = await env.ctx.app.request(`/api/saves/${saveId}/media/pl12.bin`);
        assert.equal(mediaRes.status, 200, 'PL-12: 插件删除后已登记媒体仍可读取');
        assert.equal(await mediaRes.text(), 'PL12');

        const advance = await streamTurn(env, saveId, { text: '插件删除后继续推进', directorMode: 'turbo' });
        assert.equal(advance.status, 200, 'PL-12: 插件删除后仍可推进新回合');
        assert.ok(advance.text.includes('event: prose_done'));
        await env.queue.waitForSaveIdle(saveId);
        const s1 = new SaveStore(storePath);
        try {
          const headTurn = s1.getTurn(s1.getMeta().headTurnId);
          assert.ok(headTurn && headTurn.turnIndex === 2);
          const snap = s1.getTurnInspectSnapshot(headTurn.id);
          assert.equal(
            snap?.pluginContexts?.some((c) => c.pluginId === PLUGIN_ID) || false,
            false,
            'PL-12: 插件删除后新回合不得注入插件上下文/状态',
          );
          assert.equal(
            (snap?.promptSegments || []).some((seg) => seg.content.includes('插件状态文本')),
            false,
            'PL-12: 插件删除后 L2 不得出现插件状态文本',
          );
          assert.equal(
            headTurn.actionIntent?.extensionContexts?.some((c) => c.source === 'application_plugin') || false,
            false,
            'PL-12: 新回合不得继承插件上下文',
          );
        } finally {
          s1.close();
        }

        const s2 = new SaveStore(storePath);
        const metaDelete = s2.getMeta();
        const t2 = s2.getTurn(metaDelete.headTurnId)!;
        s2.close();
        const delRes = await jsonRequest(env, 'DELETE', `/api/saves/${saveId}/turns/${t2.id}`, {
          expectedRevision: metaDelete.timelineRevision,
        });
        assert.equal(delRes.status, 200, 'PL-12: 插件删除后删回必须 200');
        assert.equal(new SaveStore(storePath).getMeta().headTurnId, t1.id, 'PL-12: 删回后 HEAD 回到第 1 回');

        const forkRes = await jsonRequest(env, 'POST', `/api/saves/${saveId}/fork`, {
          turnId: t1.id,
          title: 'PL12无插件分叉',
        });
        assert.equal(forkRes.status, 200, 'PL-12: 插件删除后分叉必须 200');
        const forkJson = (await forkRes.json()) as { newSaveId: string };
        const forkAttRes = await env.ctx.app.request(`/api/saves/${forkJson.newSaveId}/attachments`);
        assert.equal(forkAttRes.status, 200);
        const forkAtt = (await forkAttRes.json()) as { attachments: TurnAttachmentRecord[] };
        assert.equal(forkAtt.attachments.length, 2, 'PL-12: 分叉档仍保留历史附件');

        const resyncRes = await jsonRequest(env, 'POST', `/api/saves/${saveId}/turns/${t1.id}/resync-aftermath`, {});
        const resyncJson = (await resyncRes.json()) as { ok?: boolean; error?: string };
        assert.equal(resyncRes.status, 200, `PL-12: 插件删除后重抽场记必须 200：${JSON.stringify(resyncJson)}`);
        assert.equal(resyncJson.ok, true);
        const finalStore = new SaveStore(storePath);
        try {
          assert.equal(finalStore.getPluginTurnStateRecords(t1.id).length, 1, 'PL-12: 重抽场记保留历史插件记录');
          assert.equal(finalStore.listTurnAttachments({ turnId: t1.id }).length, 2, 'PL-12: 重抽场记保留附件');
        } finally {
          finalStore.close();
        }
        console.log('✅ PL-12 彻底删除插件目录后旧档阅读/推进/删回/分叉/重抽场记全通（P10）PASSED');
      } finally {
        await env.cleanup();
      }
    }

    // ==================== PL-13 ====================
    {
      const env = await createEnv({
        pluginIds: [PLUGIN_ID],
        runtimeMode: 'host_process',
        envOverrides: {
          DF_PLUGIN_HEARTBEAT_TIMEOUT_MS: '150',
          DF_PLUGIN_HEARTBEAT_INTERVAL_MS: '120',
          DF_PLUGIN_HEARTBEAT_MAX_MISSES: '1',
          DF_PLUGIN_ACTION_TIMEOUT_MS: '15000',
        },
      });
      try {
        await env.ctx.pluginManager.ensureSynced();
        const ping0 = (await callAction(env, PLUGIN_ID, 'ping', {})) as { pong?: boolean };
        assert.equal(ping0.pong, true, 'PL-13: 宿主初始 ping 必须成功');
        const statusBefore = env.ctx.pluginManager.getHostStatus();
        assert.equal(statusBefore.running, true);
        assert.equal(statusBefore.mode, 'host_process');
        const pidBefore = statusBefore.pid;
        assert.ok(typeof pidBefore === 'number' && pidBefore > 0, 'PL-13: host_process 模式必须有子进程 pid');

        let firstErr: unknown = null;
        const dead1 = env.ctx.pluginManager
          .callAction(PLUGIN_ID, 'deadLoop', {})
          .catch((err) => {
            firstErr = err;
          });
        await sleep(80);
        const healthDuring = await env.ctx.app.request('/api/health');
        assert.equal(healthDuring.status, 200, 'PL-13: 插件死循环期间主服务必须保持响应');
        await withTimeout(dead1, 7000, 'PL-13 首次心跳超时强杀');
        assert.ok(firstErr, 'PL-13: 死循环动作必须因心跳超时被强杀拒绝');

        await waitFor(
          async () => {
            if (!env.ctx.pluginManager.getHostStatus().running) return false;
            try {
              const res = await env.ctx.app.request(`/api/plugins/${PLUGIN_ID}/actions/ping`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: '{}',
              });
              return res.status === 200;
            } catch {
              return false;
            }
          },
          8000,
          120,
          'PL-13 宿主重启后 ping 未恢复',
        );
        const statusAfterFirst = env.ctx.pluginManager.getHostStatus();
        assert.equal(statusAfterFirst.running, true, 'PL-13: 首次异常后宿主必须自动重启');
        assert.notEqual(statusAfterFirst.pid, pidBefore, 'PL-13: 强杀重启后必须为新子进程 pid');
        assert.ok(statusAfterFirst.restartCount >= 1, 'PL-13: 重启次数必须递增');

        let secondErr: unknown = null;
        await withTimeout(
          env.ctx.pluginManager.callAction(PLUGIN_ID, 'deadLoop', {}).catch((err) => {
            secondErr = err;
          }),
          7000,
          'PL-13 第二次心跳超时强杀',
        );
        assert.ok(secondErr, 'PL-13: 第二次死循环必须被强杀拒绝');
        await waitFor(
          () => {
            const s = env.ctx.pluginManager.listSummaries().find((p) => p.id === PLUGIN_ID);
            return s?.circuitBroken === true && env.ctx.pluginManager.getHostStatus().running === false;
          },
          4000,
          80,
          'PL-13 第二次异常后宿主未熔断停机',
        );
        const summary = env.ctx.pluginManager.listSummaries().find((p) => p.id === PLUGIN_ID);
        assert.equal(summary?.circuitBroken, true, 'PL-13: 30s 内连续 2 次异常必须熔断该插件');
        const blockedRes = await jsonRequest(env, 'POST', `/api/plugins/${PLUGIN_ID}/actions/ping`, {});
        assert.equal(blockedRes.status, 409, 'PL-13: 熔断插件动作必须 409 拒绝');

        const restartRes = await jsonRequest(env, 'POST', '/api/plugins/host/restart', {});
        assert.equal(restartRes.status, 200, 'PL-13: 手动重启宿主必须 200 清除熔断');
        await waitFor(
          async () => {
            try {
              const r = await callAction(env, PLUGIN_ID, 'ping', {});
              return (r as { pong?: boolean }).pong === true;
            } catch {
              return false;
            }
          },
          8000,
          120,
          'PL-13 手动重启后插件未恢复',
        );
        const summaryAfter = env.ctx.pluginManager.listSummaries().find((p) => p.id === PLUGIN_ID);
        assert.equal(summaryAfter?.circuitBroken, false, 'PL-13: 重启宿主后熔断状态必须清除');
        console.log('✅ PL-13 死循环心跳超时强杀重启 + 连续 2 次熔断 + 重启恢复 PASSED');
      } finally {
        await env.cleanup();
      }
    }

    // ==================== PL-14 ====================
    {
      const envEmpty = await createEnv({ pluginIds: [], runtimeMode: 'host_process' });
      try {
        await envEmpty.ctx.pluginManager.ensureSynced();
        const st = envEmpty.ctx.pluginManager.getHostStatus();
        assert.equal(st.running, false, 'PL-14: 0 启用服务端插件不得启动宿主子进程');
        assert.equal(st.pid, undefined, 'PL-14: 0 插件时不得存在子进程 pid');
      } finally {
        await envEmpty.cleanup();
      }

      const envIsolated = await createEnv({ pluginIds: null, runtimeMode: 'host_process' });
      try {
        const summaries = envIsolated.ctx.pluginRegistry.listSummaries();
        assert.equal(summaries.length, 0, 'PL-14: 自定义 savesDir 且未显式传 pluginsDir 时不得加载用户 plugins/');
        assert.equal(envIsolated.ctx.pluginManager.getHostStatus().running, false);
      } finally {
        await envIsolated.cleanup();
      }

      const envA = await createEnv({ pluginIds: [PLUGIN_ID], runtimeMode: 'host_process' });
      const envB = await createEnv({ pluginIds: [PLUGIN_ID], runtimeMode: 'host_process' });
      let pidA = 0;
      let pidB = 0;
      try {
        await envA.ctx.pluginManager.ensureSynced();
        await envB.ctx.pluginManager.ensureSynced();
        const pingA = (await callAction(envA, PLUGIN_ID, 'ping', {})) as { pong?: boolean };
        const pingB = (await callAction(envB, PLUGIN_ID, 'ping', {})) as { pong?: boolean };
        assert.equal(pingA.pong, true);
        assert.equal(pingB.pong, true);
        pidA = envA.ctx.pluginManager.getHostStatus().pid ?? 0;
        pidB = envB.ctx.pluginManager.getHostStatus().pid ?? 0;
        assert.ok(pidA > 0 && pidB > 0, 'PL-14: 双实例必须各自启动独立宿主子进程');
        assert.notEqual(pidA, pidB, 'PL-14: 双实例不得共享同一子进程');

        await envA.cleanup();
        await waitFor(() => !isPidAlive(pidA), 4000, 60, 'PL-14 实例 A 退出后子进程残留');
        const pingB2 = (await callAction(envB, PLUGIN_ID, 'ping', {})) as { pong?: boolean };
        assert.equal(pingB2.pong, true, 'PL-14: 实例 A 退出不得影响实例 B');
      } finally {
        await envA.cleanup();
        await envB.cleanup();
      }
      if (pidA > 0) {
        await waitFor(() => !isPidAlive(pidA), 4000, 60, 'PL-14 实例 A 子进程未清理');
      }
      if (pidB > 0) {
        await waitFor(() => !isPidAlive(pidB), 4000, 60, 'PL-14 实例 B 子进程未清理');
      }
      console.log('✅ PL-14 0 插件不启子进程 + 测试隔离不扫用户 plugins/ + 双实例退出无残留 PASSED');
    }

    // ==================== PL-15 ====================
    {
      const env = await createEnv({ pluginIds: [PLUGIN_ID] });
      try {
        await env.ctx.pluginManager.ensureSynced();
        const saveId = 'sv_pl15';
        const { storePath, turns } = seedSaveTurns(env, saveId, 1);
        const t1 = turns[1];

        const topicRes = await jsonRequest(env, 'POST', `/api/saves/${saveId}/copilot/topics`, {
          title: '并发讨论',
        });
        assert.equal(topicRes.status, 201, 'PL-15: 创建 Copilot 话题必须 201');
        const topicJson = (await topicRes.json()) as { topic: { id: string } };
        const topicId = topicJson.topic.id;

        let releaseStream!: () => void;
        const streamGate = new Promise<void>((resolve) => {
          releaseStream = resolve;
        });
        let firstChunkResolve!: () => void;
        const firstChunk = new Promise<void>((resolve) => {
          firstChunkResolve = resolve;
        });
        const restoreMock = setMockFetch((async (input: string | URL | Request) => {
          const url = urlOfFetchInput(input);
          if (url.includes('logic.invalid')) {
            const encoder = new TextEncoder();
            const stream = new ReadableStream({
              async start(controller) {
                controller.enqueue(
                  encoder.encode(
                    `event: content_block_delta\ndata: ${JSON.stringify({
                      type: 'content_block_delta',
                      delta: { type: 'text_delta', text: '外置大脑分析结果：局势稳定。' },
                    })}\n\n`,
                  ),
                );
                firstChunkResolve();
                await streamGate;
                controller.enqueue(
                  encoder.encode(`event: message_stop\ndata: ${JSON.stringify({ type: 'message_stop' })}\n\n`),
                );
                controller.close();
              },
            });
            return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
          }
          if (url.includes('writer.invalid')) return makeSseResponse('沈砚继续核对线索。');
          return new Response('{}', { status: 200 });
        }) as typeof fetch);
        try {
          const metaBefore = new SaveStore(storePath).getMeta();
          const chatPromise: Promise<{ status: number; text: string }> = Promise.resolve(
            env.ctx.app.request(`/api/saves/${saveId}/copilot/chat`, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ topicId, question: '请分析当前局势', expectedRevision: metaBefore.timelineRevision }),
            }),
          ).then(async (res) => ({ status: res.status, text: await res.text() }));
          await withTimeout(firstChunk, 6000, 'PL-15 Copilot 流式未开始');

          let jobStartedResolve!: () => void;
          const jobStarted = new Promise<void>((resolve) => {
            jobStartedResolve = resolve;
          });
          let releaseJob!: () => void;
          const jobGate = new Promise<void>((resolve) => {
            releaseJob = resolve;
          });
          let jobAborted = false;
          const jobPromise = env.queue.enqueue({
            saveId,
            turnId: t1.id,
            turnIndex: t1.turnIndex,
            proseVersion: t1.proseVersion,
            task: async (signal) => {
              jobStartedResolve();
              signal.addEventListener('abort', () => {
                jobAborted = true;
              });
              await jobGate;
              return undefined;
            },
          });
          await withTimeout(jobStarted, 2000, 'PL-15 后台场记任务未启动');

          const attachRes = (await callAction(env, PLUGIN_ID, 'attachNote', {
            saveId,
            turnId: t1.id,
            slotKey: 'copilot_note',
            invalidationPolicy: 'prose_bound',
            title: 'Copilot 期间附件',
            textContent: '流式生成期间后台写入',
          })) as { ok: boolean; attachment?: TurnAttachmentRecord };
          assert.equal(attachRes.ok, true, 'PL-15: Copilot 流式期间插件附件写入必须成功');
          const attachmentId = attachRes.attachment?.id;
          assert.ok(attachmentId);

          const delRes = await jsonRequest(
            env,
            'DELETE',
            `/api/saves/${saveId}/attachments/${attachmentId}`,
          );
          assert.equal(delRes.status, 200, 'PL-15: Copilot 流式期间删除附件必须 200');
          const midMeta = new SaveStore(storePath).getMeta();
          assert.equal(midMeta.contentRevision, metaBefore.contentRevision, 'PL-15: 附件写入/删除不得改动 contentRevision');
          assert.equal(midMeta.timelineRevision, metaBefore.timelineRevision, 'PL-15: 附件写入/删除不得改动 timelineRevision');
          assert.equal(jobAborted, false, 'PL-15: 删除附件不得中止后台场记任务');

          releaseJob();
          await jobPromise;
          releaseStream();
          const chatResult = await withTimeout(chatPromise, 6000, 'PL-15 Copilot 流式未完成');
          assert.equal(chatResult.status, 200, 'PL-15: Copilot 流必须 200');
          assert.ok(chatResult.text.includes('event: done'), 'PL-15: Copilot 必须正常完成 done');
          assert.equal(chatResult.text.includes('event: error'), false, 'PL-15: Copilot 不得出现 error 冲突');

          const finalStore = new SaveStore(storePath);
          try {
            const messages = finalStore.listCopilotMessages(topicId);
            assert.ok(
              messages.some((m: { role: string; content: string }) => m.role === 'assistant' && m.content.includes('外置大脑分析结果')),
              'PL-15: Copilot 回复必须完整落盘',
            );
            assert.equal(finalStore.listTurnAttachments({ turnId: t1.id }).length, 0, 'PL-15: 删除附件后记录清零');
          } finally {
            finalStore.close();
          }
        } finally {
          restoreMock();
        }
        console.log('✅ PL-15 Copilot 流式生成期间附件写入/删除不冲突且不中止场记 PASSED');
      } finally {
        await env.cleanup();
      }
    }

    // ==================== PL-16 ====================
    {
      const env = await createEnv({ pluginIds: [] });
      try {
        const saveId = 'sv_pl16';
        const { storePath, turns } = seedSaveTurns(env, saveId, 1);
        const store = new SaveStore(storePath);
        const meta0 = store.getMeta();
        const t2 = store.appendTurn({
          parentId: turns[1].id,
          userInput: '推进一回合',
          actionIntent: null,
          proseText: '新推进正文。',
          directorSheet: null,
          activatedLoreIds: [],
          metrics: {},
        });
        store.close();

        const staleRes = await jsonRequest(
          env,
          'POST',
          `/api/saves/${saveId}/plugins/p_state/state-ops`,
          {
            expectedHeadTurnId: meta0.headTurnId,
            expectedTimelineRevision: meta0.timelineRevision,
            expectedContentRevision: meta0.contentRevision,
            ops: [{ stateKey: 'x', op: 'set', value: 1, promptText: '错误HEAD状态' }],
          },
        );
        assert.equal(staleRes.status, 409, 'PL-16: 过期快照必须 409');
        const staleJson = (await staleRes.json()) as { code?: string };
        assert.equal(staleJson.code, 'REVISION_CONFLICT', 'PL-16: 时间线/HEAD 不匹配必须 REVISION_CONFLICT');
        assert.equal(rawCounts(storePath).pluginStates, 0, 'PL-16: 409 后不得写入错误新 HEAD');

        const store2 = new SaveStore(storePath);
        const metaNow = store2.getMeta();
        store2.close();
        let jobStartedResolve!: () => void;
        const jobStarted = new Promise<void>((resolve) => {
          jobStartedResolve = resolve;
        });
        let releaseJob!: () => void;
        const jobGate = new Promise<void>((resolve) => {
          releaseJob = resolve;
        });
        const jobPromise = env.queue.enqueue({
          saveId,
          turnId: t2.id,
          turnIndex: t2.turnIndex,
          proseVersion: t2.proseVersion,
          task: async () => {
            jobStartedResolve();
            await jobGate;
            return undefined;
          },
        });
        await withTimeout(jobStarted, 2000, 'PL-16 场记任务未启动');
        const busyRes = await jsonRequest(
          env,
          'POST',
          `/api/saves/${saveId}/plugins/p_state/state-ops`,
          {
            expectedHeadTurnId: metaNow.headTurnId,
            expectedTimelineRevision: metaNow.timelineRevision,
            expectedContentRevision: metaNow.contentRevision,
            ops: [{ stateKey: 'y', op: 'set', value: 2, promptText: '场记忙碌状态' }],
          },
        );
        const busyJson = (await busyRes.json()) as { code?: string; error?: string };
        assert.equal(busyRes.status, 409, `PL-16: Pass 3 忙碌必须 409：${JSON.stringify(busyJson)}`);
        assert.equal(busyJson.code, 'AFTERMATH_BUSY', 'PL-16: Pass 3 忙碌必须返回 AFTERMATH_BUSY');
        releaseJob();
        await jobPromise;
        assert.equal(rawCounts(storePath).pluginStates, 0, 'PL-16: 忙碌拒绝后不得落任何状态');
        console.log('✅ PL-16 回合间 state-ops 遇回滚/重续与场记忙碌 409 且不写错 HEAD PASSED');
      } finally {
        await env.cleanup();
      }
    }

    // ==================== PL-17 ====================
    {
      const env = await createEnv({ pluginIds: [] });
      try {
        let store17: SaveStore | null = null;
        let root17: TurnRecord | null = null;
        let t1_17: TurnRecord | null = null;
        let t2_17: TurnRecord | null = null;
        for (let attempt = 0; attempt < 12; attempt += 1) {
          const candidatePath = path.join(env.savesDir, `pl17_${attempt}.sqlite`);
          const cand = new SaveStore(candidatePath);
          const init = cand.initNewSave({
            id: `pl17_${attempt}`,
            title: 'PL17',
            worldPackId: env.meta.id,
            presetId: env.presetId,
            openingId: OPENING.id,
            openingProse: OPENING.content,
            initialState: env.initState,
          });
          const a1 = cand.appendTurn({
            parentId: init.rootTurn.id,
            userInput: '第1回',
            actionIntent: {
              text: '第1回',
              pluginStateOps: [
                {
                  pluginId: 'p_order',
                  stateKey: 'buff',
                  op: 'set',
                  value: { v: 1 },
                  promptText: '永久祝福',
                  expiresAfterTurnIndex: null,
                },
              ],
            },
            proseText: '第1回正文。',
            directorSheet: null,
            activatedLoreIds: [],
            metrics: {},
          });
          const a2 = cand.appendTurn({
            parentId: a1.id,
            userInput: '第2回',
            actionIntent: {
              text: '第2回',
              pluginStateOps: [
                {
                  pluginId: 'p_order',
                  stateKey: 'buff',
                  op: 'set',
                  value: { v: 2 },
                  promptText: '三回临时',
                  expiresAfterTurnIndex: 3,
                },
              ],
            },
            proseText: '第2回正文。',
            directorSheet: null,
            activatedLoreIds: [],
            metrics: {},
          });
          if (a1.id > a2.id) {
            store17 = cand;
            root17 = init.rootTurn;
            t1_17 = a1;
            t2_17 = a2;
            break;
          }
          cand.close();
          fs.rmSync(candidatePath, { force: true });
        }
        assert.ok(store17 && root17 && t1_17 && t2_17, 'PL-17: 必须构造出 turn_id 字典序与 turn_index 相反的存档');
        try {
          const at2 = store17!.projectPluginStatesAt(t2_17!.id, 2);
          assert.deepEqual(
            at2.find((s) => s.pluginId === 'p_order' && s.stateKey === 'buff')?.value,
            { v: 2 },
            'PL-17: 必须严格按 turn_index 重放（后写临时值覆盖永久值）而非按 turn_id 字典序',
          );
          assert.equal(
            store17!.projectPluginStatesAt(t2_17!.id, 3).find((s) => s.stateKey === 'buff')?.promptText,
            '三回临时',
            'PL-17: expiresAfterTurnIndex=3 第 3 回仍有效',
          );
          assert.equal(
            store17!.projectPluginStatesAt(t2_17!.id, 4).some((s) => s.stateKey === 'buff'),
            false,
            'PL-17: 临时值过期后绝不复活永久旧值',
          );
          const t3 = store17!.appendTurn({
            parentId: t2_17!.id,
            userInput: '第3回',
            actionIntent: {
              text: '第3回',
              pluginStateOps: [{ pluginId: 'p_order', stateKey: 'buff', op: 'remove' }],
            },
            proseText: '第3回正文。',
            directorSheet: null,
            activatedLoreIds: [],
            metrics: {},
          });
          assert.equal(
            store17!.projectPluginStatesAt(t3.id).some((s) => s.stateKey === 'buff'),
            false,
            'PL-17: remove 后必须消失且不复活旧值',
          );
          const t4 = store17!.appendTurn({
            parentId: t3.id,
            userInput: '第4回',
            actionIntent: {
              text: '第4回',
              pluginStateOps: [
                { pluginId: 'p_order', stateKey: 'buff', op: 'set', value: { v: 4 }, promptText: '新值', expiresAfterTurnIndex: null },
              ],
            },
            proseText: '第4回正文。',
            directorSheet: null,
            activatedLoreIds: [],
            metrics: {},
          });
          assert.deepEqual(
            store17!.projectPluginStatesAt(t4.id).find((s) => s.stateKey === 'buff')?.value,
            { v: 4 },
            'PL-17: remove 后重新 set 必须以新值生效',
          );
          assert.equal(
            store17!.projectPluginStatesAt(t4.id, 4, { enabledPluginIds: new Set(['other']) }).length,
            0,
            'PL-17: 非启用插件状态不得投影',
          );
        } finally {
          store17!.close();
        }
        console.log('✅ PL-17 随机 turn_id 乱序 + 按 turn_index 重放 + 到期不复活 + remove PASSED');
      } finally {
        await env.cleanup();
      }
    }

    // ==================== PL-18 ====================
    {
      const env = await createEnv({ pluginIds: [PLUGIN_ID] });
      try {
        await env.ctx.pluginManager.ensureSynced();
        const pluginIntent: ActionIntent = {
          text: '继续行动',
          extensionContexts: [
            {
              extensionId: PLUGIN_ID,
              title: '插件提示',
              content: '插件专属上下文内容',
              source: 'application_plugin',
            },
            { extensionId: 'w_widget', title: '微件', content: '微件正文' },
          ],
          extensionBadges: [
            { extensionId: PLUGIN_ID, text: '已判定成功', tone: 'success', source: 'application_plugin' },
            { extensionId: 'w_widget', text: '微件徽章' },
          ],
          pluginStateOps: [
            {
              pluginId: PLUGIN_ID,
              stateKey: 'buff',
              op: 'set',
              value: 1,
              promptText: '插件状态提示',
              expiresAfterTurnIndex: null,
            },
          ],
        };
        const canonC = new EntityCanonicalizer({ entities: [], state: env.initState });
        const canonW = new WorldEntityCanonicalizer({ entities: [], state: env.initState });
        const sanitized = sanitizeInheritedActionIntent({
          intent: pluginIntent,
          wpMeta: env.meta,
          charCanonicalizer: canonC,
          weCanonicalizer: canonW,
          enabledPluginIds: new Set(),
        });
        assert.equal(
          sanitized.extensionContexts?.some((c) => c.source === 'application_plugin') || false,
          false,
          'PL-18: 禁用/删除插件后插件 extensionContexts 必须过滤为 0',
        );
        assert.ok(
          sanitized.extensionContexts?.some((c) => c.extensionId === 'w_widget'),
          'PL-18: 世界包微件上下文必须保留',
        );
        assert.equal(sanitized.extensionBadges?.length, 2, 'PL-18: 已发生判定徽章必须保留');
        assert.equal(sanitized.pluginStateOps?.length ?? 0, 0, 'PL-18: 禁用插件的 stateOps 必须过滤');
        const extSanitized = buildWorldExtensionContextText({
          actionIntent: sanitized,
          stateBeforeStage4: env.initState,
          stagedEvents: [],
          wpMeta: env.meta,
          allEntities: [],
          charCanonicalizer: canonC,
          weCanonicalizer: canonW,
          pluginStates: [],
        });
        assert.equal(extSanitized.includes('插件专属上下文内容'), false, 'PL-18: Pass 0 L2 中插件上下文必须 0 字节');
        assert.equal(extSanitized.includes('插件状态提示'), false, 'PL-18: Pass 0 L2 中插件状态必须 0 字节');

        // 实际重续：禁用插件后重续曾使用过该插件的回合
        const saveId = 'sv_pl18';
        const { storePath, rootTurn } = seedSaveTurns(env, saveId, 0);
        const setup = new SaveStore(storePath);
        const t1 = setup.appendTurn({
          parentId: rootTurn.id,
          userInput: '插件回合行动',
          actionIntent: pluginIntent,
          proseText: '插件回合旧正文。',
          directorSheet: null,
          activatedLoreIds: [],
          metrics: {},
        });
        setup.close();
        const disableRes = await jsonRequest(env, 'POST', `/api/plugins/${PLUGIN_ID}/disable`, {});
        assert.equal(disableRes.status, 200);

        const regen = await regenerateTurn(env, saveId, { targetTurnId: t1.id });
        assert.equal(regen.status, 200, 'PL-18: 禁用插件后重续必须 200');
        assert.ok(regen.text.includes('event: prose_done'), 'PL-18: 重续必须完成 prose_done');
        await env.queue.waitForSaveIdle(saveId);
        const check = new SaveStore(storePath);
        try {
          const meta = check.getMeta();
          const head = check.getTurn(meta.headTurnId);
          assert.ok(head && head.turnIndex === 1);
          assert.equal(
            head.actionIntent?.extensionContexts?.some((c) => c.source === 'application_plugin') || false,
            false,
            'PL-18: 重续后新回合 actionIntent 不得继承禁用插件上下文',
          );
          assert.ok(
            head.actionIntent?.extensionBadges?.some((b) => b.extensionId === PLUGIN_ID && b.text === '已判定成功'),
            'PL-18: 重续已发生判定徽章必须保留',
          );
          assert.equal(
            head.actionIntent?.pluginStateOps?.some((op) => op.pluginId === PLUGIN_ID) || false,
            false,
            'PL-18: 重续后不得继承禁用插件 pluginStateOps',
          );
          const snap = check.getTurnInspectSnapshot(head.id);
          assert.equal(
            snap?.pluginContexts?.some((c) => c.pluginId === PLUGIN_ID) || false,
            false,
            'PL-18: 重续透视镜中禁用插件上下文必须为 0',
          );
          assert.equal(
            (snap?.promptSegments || []).some(
              (seg) =>
                seg.content.includes('插件专属上下文内容') || seg.content.includes('插件状态提示'),
            ),
            false,
            'PL-18: 重续 Prompt 中禁用插件内容必须严格 0 字节注入',
          );
        } finally {
          check.close();
        }
        console.log('✅ PL-18 禁用插件后重续保留已发生判定 + 插件上下文 0 字节注入 PASSED');
      } finally {
        await env.cleanup();
      }
    }

    // ==================== PL-19 ====================
    {
      const env = await createEnv({ pluginIds: [] });
      try {
        const saveId = 'sv_pl19';
        const { storePath, turns } = seedSaveTurns(env, saveId, 1);
        const t1 = turns[1];
        const store = new SaveStore(storePath);
        store.upsertTurnAttachment({
          turnId: t1.id,
          pluginId: PLUGIN_ID,
          slotKey: 'registered',
          kind: 'audio',
          invalidationPolicy: 'turn_bound',
          title: '已登记媒体',
          mediaFile: 'registered.bin',
          mediaBytes: 3,
        });
        store.upsertTurnAttachment({
          turnId: t1.id,
          pluginId: PLUGIN_ID,
          slotKey: 'missing',
          kind: 'audio',
          invalidationPolicy: 'turn_bound',
          title: '缺失媒体',
          mediaFile: 'missing.bin',
          mediaBytes: 3,
        });
        const mediaDir = getSaveMediaDir(env.savesDir, saveId);
        const regPath = writeMediaFile(env, saveId, 'registered.bin', 'REG');
        const orphanOld = writeMediaFile(env, saveId, 'orphan_old.bin', 'OLD');
        const tmpOld = writeMediaFile(env, saveId, '.tmp_dead_1.bin', 'TMP');
        const recentOrphan = writeMediaFile(env, saveId, 'orphan_recent.bin', 'NEW');
        const oldTime = new Date(Date.now() - 120_000);
        fs.utimesSync(regPath, oldTime, oldTime);
        fs.utimesSync(orphanOld, oldTime, oldTime);
        fs.utimesSync(tmpOld, oldTime, oldTime);

        const cleaned = cleanupOrphanMediaFiles(store, mediaDir, { now: Date.now(), minAgeMs: 60_000 });
        assert.deepEqual(
          cleaned.removed.slice().sort(),
          ['orphan_old.bin', '.tmp_dead_1.bin'].sort(),
          'PL-19: 必须清理过期孤儿与过期 .tmp_ 文件',
        );
        assert.ok(cleaned.skippedRecent.includes('orphan_recent.bin'), 'PL-19: 60s 内在途孤儿文件不得误删');
        assert.ok(cleaned.kept.includes('registered.bin'), 'PL-19: 已登记媒体必须保留');
        assert.equal(fs.existsSync(regPath), true);
        assert.equal(fs.existsSync(orphanOld), false);
        assert.equal(fs.existsSync(tmpOld), false);
        assert.equal(fs.existsSync(recentOrphan), true);
        store.close();

        const warns: string[] = [];
        const origWarn = console.warn;
        console.warn = (...args: unknown[]) => {
          warns.push(args.map((a) => String(a)).join(' '));
        };
        let forked: Awaited<ReturnType<typeof env.ctx.lifecycle.forkSave>> | null = null;
        try {
          forked = await env.ctx.lifecycle.forkSave({
            rawSaveId: saveId,
            turnId: t1.id,
            title: 'PL19轻备分叉',
          });
        } finally {
          console.warn = origWarn;
        }
        assert.ok(forked, 'PL-19: 轻备份缺失媒体后分叉仍必须成功');
        assert.ok(
          warns.some((w) => w.includes('missing.bin') && w.includes('缺失')),
          'PL-19: 缺失媒体必须记录 warn 并跳过',
        );
        const forkMediaDir = getSaveMediaDir(env.savesDir, forked.newSaveId);
        assert.equal(fs.existsSync(path.join(forkMediaDir, 'registered.bin')), true, 'PL-19: 现有媒体必须复制到分叉档');
        assert.equal(fs.existsSync(path.join(forkMediaDir, 'missing.bin')), false, 'PL-19: 缺失媒体不得阻断分叉');
        assert.ok(forked.newStore.listAllMediaFiles().includes('missing.bin'));
        console.log('✅ PL-19 孤儿媒体清理 60s 保护 + .tmp 清理 + 缺失媒体 fork 记 warn 成功 PASSED');
      } finally {
        await env.cleanup();
      }
    }

    // ==================== PL-20 ====================
    {
      const widgetIntent: ActionIntent = {
        text: '微件直发',
        extensionContexts: [
          { extensionId: 'same_plugin', title: '微件上下文', content: '来自世界包微件' },
          {
            extensionId: 'same_plugin',
            title: '插件上下文',
            content: '来自应用插件',
            source: 'application_plugin',
          },
        ],
        extensionBadges: [
          { extensionId: 'same_plugin', text: '微件徽章' },
          { extensionId: 'same_plugin', text: '插件徽章', source: 'application_plugin' },
        ],
        stagedStateEvents: [{ type: 'CLOCK_ADVANCED', daysDelta: 1, newYearCrossed: false }],
        pluginStateOps: [
          { pluginId: 'same_plugin', stateKey: 'k', op: 'set', value: 1, promptText: '插件态' },
        ],
      };
      const widgetDirect = buildWidgetDirectIntent(widgetIntent, 'sv_pl20', null);
      assert.deepEqual(
        widgetDirect.extensionContexts?.map((c) => c.content),
        ['来自世界包微件'],
        'PL-20: 微件直发只能携带 worldpack_widget 上下文',
      );
      assert.deepEqual(
        widgetDirect.extensionBadges?.map((b) => b.text),
        ['微件徽章'],
        'PL-20: 微件直发只能携带 worldpack_widget 徽章',
      );
      assert.equal('pluginStateOps' in widgetDirect, false, 'PL-20: 微件直发不得携带 pluginStateOps');
      assert.equal(widgetDirect.stagedStateEvents?.length, 1, 'PL-20: 微件直发保留 stagedStateEvents');

      const sdkIntent = buildPluginIntentFromSdkInput('same_plugin', {
        text: '插件直发',
        extensionContext: '插件上下文',
        extensionBadge: { text: '插件徽章', tone: 'warn' },
        pluginStateOps: [{ stateKey: 'k', op: 'set', value: 2 }],
      });
      const mixedIntent: ActionIntent = {
        ...widgetIntent,
        extensionContexts: [
          ...(sdkIntent.extensionContexts || []),
          ...(widgetIntent.extensionContexts || []),
        ],
        extensionBadges: [
          ...(sdkIntent.extensionBadges || []),
          ...(widgetIntent.extensionBadges || []),
        ],
        pluginStateOps: [
          ...(sdkIntent.pluginStateOps || []),
          { pluginId: 'other_plugin', stateKey: 'o', op: 'set', value: 9 },
        ],
      };
      const pluginDirect = buildPluginDirectIntent(mixedIntent, 'same_plugin', 'sv_pl20', null);
      assert.ok(
        (pluginDirect.extensionContexts?.length ?? 0) >= 1 &&
          pluginDirect.extensionContexts!.every(
            (c) => c.source === 'application_plugin' && c.extensionId === 'same_plugin',
          ),
        'PL-20: 插件直发只能携带 source=application_plugin 且 pluginId 匹配的上下文',
      );
      assert.equal(
        pluginDirect.extensionContexts?.some((c) => c.content === '来自世界包微件') || false,
        false,
        'PL-20: 插件直发绝不吞并同名世界包微件上下文',
      );
      assert.ok(
        (pluginDirect.extensionBadges?.length ?? 0) >= 1 &&
          pluginDirect.extensionBadges!.every(
            (b) => b.source === 'application_plugin' && b.extensionId === 'same_plugin',
          ),
        'PL-20: 插件直发只携带本插件徽章',
      );
      assert.equal(
        pluginDirect.extensionBadges?.some((b) => b.text === '微件徽章') || false,
        false,
        'PL-20: 插件直发绝不吞并同名世界包微件徽章',
      );
      assert.ok(
        (pluginDirect.pluginStateOps?.length ?? 0) >= 1 &&
          pluginDirect.pluginStateOps!.every((op) => op.pluginId === 'same_plugin'),
        'PL-20: 插件直发只携带自身 pluginStateOps',
      );
      assert.equal(
        pluginDirect.pluginStateOps?.some((op) => op.pluginId === 'other_plugin') || false,
        false,
        'PL-20: 插件直发绝不携带其它插件状态操作',
      );
      assert.equal('stagedStateEvents' in pluginDirect, false, 'PL-20: 插件直发不得携带微件 stagedStateEvents');

      const widgetKey = stagedPayloadSlotKey({ extensionId: 'same_plugin' });
      const pluginKey = stagedPayloadSlotKey({
        source: 'application_plugin',
        extensionId: 'same_plugin',
      });
      assert.equal(widgetKey, 'worldpack_widget:same_plugin');
      assert.equal(pluginKey, 'application_plugin:same_plugin');
      assert.notEqual(widgetKey, pluginKey, 'PL-20: 同名暂存槽必须按 source 隔离');

      const stagedRecord: Record<string, { source?: 'worldpack_widget' | 'application_plugin'; extensionId: string; tag: string }> = {
        [widgetKey]: { source: 'worldpack_widget', extensionId: 'same_plugin', tag: 'widget' },
        [pluginKey]: { source: 'application_plugin', extensionId: 'same_plugin', tag: 'plugin' },
        'application_plugin:other_plugin': {
          source: 'application_plugin',
          extensionId: 'other_plugin',
          tag: 'other',
        },
      };
      const filtered = filterEnabledPluginStagedPayloads(stagedRecord, new Set(['other_plugin']));
      assert.equal(filtered[widgetKey]?.tag, 'widget', 'PL-20: 禁用插件绝不删除同名世界包微件暂存');
      assert.equal(filtered[pluginKey], undefined, 'PL-20: 禁用插件必须清理自身未发暂存胶囊');
      assert.equal(filtered['application_plugin:other_plugin']?.tag, 'other', 'PL-20: 其它启用插件暂存不受影响');
      console.log('✅ PL-20 世界包微件与应用插件同名暂存/直发隔离且禁用不误删对方 PASSED');
    }

    // ==================== PL-21 ====================
    {
      const root21 = fs.mkdtempSync(path.join(os.tmpdir(), 'df-pl21-'));
      try {
        const srcDir = path.join(root21, 'media-src');
        fs.mkdirSync(srcDir, { recursive: true });
        fs.writeFileSync(path.join(srcDir, 'media.bin'), Buffer.from('TERMUX-MEDIA'));
        for (const code of ['EPERM', 'EACCES', 'EXDEV', 'ENOSYS', 'EOPNOTSUPP', 'EMLINK']) {
          const dstDir = path.join(root21, `media-dst-${code}`);
          const res = linkOrCopyMediaFiles(srcDir, dstDir, ['media.bin'], {
            linkSync: () => {
              throw Object.assign(new Error(`link denied ${code}`), { code });
            },
          });
          assert.deepEqual(res.linked, [], `PL-21: ${code} 时 linkSync 不得成功`);
          assert.deepEqual(res.copied, ['media.bin'], `PL-21: ${code} 必须自动降级 copyFileSync`);
          assert.equal(
            fs.readFileSync(path.join(dstDir, 'media.bin'), 'utf8'),
            'TERMUX-MEDIA',
            `PL-21: ${code} 降级复制内容必须一致`,
          );
        }

        const envInput: NodeJS.ProcessEnv = {
          PATH: '/usr/bin',
          HOME: '/home/u',
          PREFIX: '/data/data/com.termux/files/usr',
          TMPDIR: '/tmp',
          TERMUX_VERSION: '0.118.0',
          ANDROID_DATA: '/data',
          ANDROID_ROOT: '/system',
          LD_LIBRARY_PATH: '/lib',
          NODE_ENV: 'test',
          USERPROFILE: 'C:\\Users\\u',
          SystemRoot: 'C:\\Windows',
          TEMP: 'C:\\Temp',
          TMP: 'C:\\Temp',
          LANG: 'zh_CN.UTF-8',
          LC_ALL: 'C.UTF-8',
          TZ: 'UTC',
          WRITER_API_KEY: 'SECRET_WRITER',
          LOGIC_API_KEY: 'SECRET_LOGIC',
          EMBEDDING_API_KEY: 'SECRET_EMBED',
          DF_ACCESS_TOKEN: 'SECRET_TOKEN',
          RANDOM_SECRET: 'SECRET_RANDOM',
        };
        const hostEnv = buildHostEnv(envInput);
        for (const key of HOST_ENV_WHITELIST) {
          assert.equal(typeof hostEnv[key], 'string', `PL-21: 白名单变量 ${key} 必须保留`);
        }
        assert.equal(hostEnv.PATH, '/usr/bin');
        assert.equal(hostEnv.PREFIX, '/data/data/com.termux/files/usr');
        assert.equal(hostEnv.TMPDIR, '/tmp');
        assert.equal(hostEnv.TERMUX_VERSION, '0.118.0');
        for (const secretKey of ['WRITER_API_KEY', 'LOGIC_API_KEY', 'EMBEDDING_API_KEY', 'DF_ACCESS_TOKEN', 'RANDOM_SECRET']) {
          assert.equal(secretKey in hostEnv, false, `PL-21: 白名单 env 必须剔除 ${secretKey}`);
        }
        assert.equal(Object.values(hostEnv).some((v) => v.includes('SECRET')), false);

        // 安全模式仍须读取管理面插件列表（仅跳过 client.mjs 加载），以便用户在设置页禁用故障插件
        const { PluginClientRuntime } = await import('../../src/web/plugins/plugin-runtime.js');
        const origFetchForSafeMode = globalThis.fetch;
        let safeModeFetchCount = 0;
        try {
          globalThis.fetch = (async (input: RequestInfo | URL) => {
            safeModeFetchCount += 1;
            assert.ok(String(input).includes('/api/plugins'), 'PL-21: safeMode 管理面应请求 /api/plugins');
            return new Response(
              JSON.stringify({
                plugins: [
                  {
                    id: 'safe-mode-demo',
                    name: '安全模式演示插件',
                    version: '1.0.0',
                    enabled: true,
                    valid: true,
                    hasServerEntry: true,
                    hasClientEntry: true,
                    reloadNonce: 0,
                    loaded: true,
                    circuitBroken: false,
                  },
                ],
                hostStatus: { running: true, mode: 'host_process', restartCount: 0 },
              }),
              { status: 200, headers: { 'content-type': 'application/json' } },
            );
          }) as typeof fetch;
          const safeRuntime = new PluginClientRuntime({ safeMode: true });
          await safeRuntime.refreshPlugins();
          assert.equal(safeModeFetchCount > 0, true, 'PL-21: safeMode 必须仍读取插件列表');
          assert.equal(safeRuntime.getPlugins().length, 1, 'PL-21: safeMode 管理面必须展示插件用于启停');
          assert.equal(safeRuntime.getLoadedPluginIds().length, 0, 'PL-21: safeMode 绝不得加载任何 client.mjs');
          assert.equal(safeRuntime.getHostStatus()?.running, true, 'PL-21: safeMode 必须展示宿主状态');
          safeRuntime.dispose();
        } finally {
          globalThis.fetch = origFetchForSafeMode;
        }
        const managerPanelSrc = fs.readFileSync(
          path.join(PROJECT_ROOT, 'src', 'web', 'components', 'PluginManagerPanel.tsx'),
          'utf8',
        );
        assert.ok(
          managerPanelSrc.includes('void runtime.refreshPlugins();') &&
            !managerPanelSrc.includes('安全模式下不加载插件列表'),
          'PL-21: 插件管理面板在 safeMode 下必须仍读取列表并允许启停/重载',
        );
        const runtimeSrc = fs.readFileSync(
          path.join(PROJECT_ROOT, 'src', 'web', 'plugins', 'plugin-runtime.tsx'),
          'utf8',
        );
        assert.ok(runtimeSrc.includes('isSafeModeEnabled'), 'PL-21: 前端运行时必须实现 ?safeMode=1 检测');
        assert.ok(runtimeSrc.includes('this.safeMode'), 'PL-21: 前端运行时必须在加载插件前判断 safeMode');
        assert.ok(runtimeSrc.includes('data-df-safe-mode-banner'), 'PL-21: 安全模式必须提供顶部恢复横幅');
        assert.ok(
          /if \(this\.safeMode \|\| this\.disposed\) return;/.test(runtimeSrc),
          'PL-21: safeMode 必须在 syncClients 中短路跳过全部 client.mjs 动态 import',
        );
        const safeModeBlock = runtimeSrc.slice(
          runtimeSrc.indexOf('export function isSafeModeEnabled'),
          runtimeSrc.indexOf('export function buildSafeModeExitUrl'),
        );
        assert.ok(safeModeBlock.includes("val === '1'") && safeModeBlock.includes("val === 'true'"));
        assert.ok(
          runtimeSrc.includes("iframe.setAttribute('sandbox', 'allow-scripts')"),
          'PL-21: renderSandboxedHtml 必须仅允许 allow-scripts',
        );
        assert.ok(
          runtimeSrc.includes('allow-same-origin') === false ||
            !/setAttribute\('sandbox',[^)]*allow-same-origin/.test(runtimeSrc),
          'PL-21: renderSandboxedHtml 绝不得设置 allow-same-origin',
        );
        console.log('✅ PL-21 Termux 硬链接全错误码降级 + env 白名单剥离密钥 + safeMode 静态核验 PASSED');
      } finally {
        fs.rmSync(root21, { recursive: true, force: true, maxRetries: 3, retryDelay: 80 });
      }
    }

    // ==================== PL-22 主审核补测：激活/停用 RPC 守卫、注册表隔离与场记中止事件 ====================
    {
      const env = await createEnv({ pluginIds: [] });
      try {
        // 1) in_process 激活期间允许 SDK RPC，deactivate 内 SDK RPC 不死锁
        const rpcId = 'rpc_lifecycle_plugin';
        const rpcDir = path.join(env.pluginsDir, rpcId);
        fs.mkdirSync(rpcDir, { recursive: true });
        fs.writeFileSync(
          path.join(rpcDir, 'manifest.json'),
          JSON.stringify({ id: rpcId, name: 'RPC 生命周期插件', version: '1.0.0', serverEntry: 'server.mjs' }),
          'utf8',
        );
        fs.writeFileSync(
          path.join(rpcDir, 'server.mjs'),
          [
            'export async function activate(df) {',
            '  await df.saves.list();',
            '}',
            'export async function deactivate(df) {',
            '  await df.pushToClient({ bye: true });',
            '}',
          ].join('\n'),
          'utf8',
        );
        env.ctx.pluginRegistry.scan();
        const enabled = await withTimeout(
          env.ctx.pluginManager.enablePlugin(rpcId),
          5000,
          'RPC 插件激活',
        );
        assert.equal(enabled.loaded, true, 'PL-22: in_process 激活期间 SDK RPC 必须被允许');
        const disabled = await withTimeout(
          env.ctx.pluginManager.disablePlugin(rpcId),
          5000,
          'RPC 插件停用',
        );
        assert.equal(disabled.loaded, false, 'PL-22: in_process deactivate 内 SDK RPC 必须正常回包不死锁');

        // 2) 清单校验失败的插件不得通过 client-asset 读取 serverEntry（含 Windows 大小写绕过）
        const badId = 'bad_manifest_plugin';
        const badDir = path.join(env.pluginsDir, badId);
        fs.mkdirSync(badDir, { recursive: true });
        fs.writeFileSync(
          path.join(badDir, 'manifest.json'),
          JSON.stringify({
            id: badId,
            name: '坏清单插件',
            version: '1.0.0',
            serverEntry: 'server.mjs',
            clientEntry: 'missing.mjs',
          }),
          'utf8',
        );
        fs.writeFileSync(path.join(badDir, 'server.mjs'), 'export function activate() {}', 'utf8');
        env.ctx.pluginRegistry.scan();
        const badAsset = await env.ctx.app.request(
          `/api/plugins/${badId}/client-asset?path=server.mjs`,
        );
        assert.notEqual(badAsset.status, 200, 'PL-22: 清单校验失败时不得读取服务端入口');
        const badAssetUpper = await env.ctx.app.request(
          `/api/plugins/${badId}/client-asset?path=SERVER.MJS`,
        );
        assert.notEqual(badAssetUpper.status, 200, 'PL-22: 大小写变体同样不得绕过入口保护');

        // 3) 插件目录 readdir 非 ENOENT 错误不得清空 _registry.json 的启停状态
        const scanRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'df-plugin-scan-'));
        try {
          const scanPluginsDir = path.join(scanRoot, 'plugins');
          const scanPluginDir = path.join(scanPluginsDir, 'scan_guard_plugin');
          fs.mkdirSync(scanPluginDir, { recursive: true });
          fs.writeFileSync(
            path.join(scanPluginDir, 'manifest.json'),
            JSON.stringify({ id: 'scan_guard_plugin', name: '扫描守卫', version: '1.0.0' }),
            'utf8',
          );
          const registryPath = path.join(scanRoot, '_registry.json');
          const registry = new PluginRegistry({
            pluginsDir: scanPluginsDir,
            pluginDataDir: path.join(scanRoot, 'data'),
            registryPath,
            onWarn: () => {},
          });
          registry.scan();
          registry.setEnabled('scan_guard_plugin', false);
          const persistedBefore = JSON.parse(fs.readFileSync(registryPath, 'utf8')) as {
            plugins: Record<string, { enabled?: boolean }>;
          };
          assert.equal(persistedBefore.plugins.scan_guard_plugin?.enabled, false);
          // 把插件目录替换为同名普通文件，使 readdirSync 抛 ENOTDIR（非 ENOENT 瞬时错误）
          fs.rmSync(scanPluginsDir, { recursive: true, force: true });
          fs.writeFileSync(scanPluginsDir, 'not-a-dir', 'utf8');
          const degradedScan = registry.scan();
          assert.equal(
            degradedScan.plugins.some((p) => p.id === 'scan_guard_plugin' && p.enabled === false),
            true,
            'PL-22: 瞬时读取失败必须保留上次扫描条目与禁用状态',
          );
          const persistedAfter = JSON.parse(fs.readFileSync(registryPath, 'utf8')) as {
            plugins: Record<string, { enabled?: boolean }>;
          };
          assert.equal(
            persistedAfter.plugins.scan_guard_plugin?.enabled,
            false,
            'PL-22: 瞬时读取失败不得清空 _registry.json',
          );
        } finally {
          fs.rmSync(scanRoot, { recursive: true, force: true, maxRetries: 3, retryDelay: 80 });
        }

        // 4) 场记早期过期中止也必须发布 aftermath.aborted
        const saveId = 'sv_pl22_abort';
        const { storePath, turns } = seedSaveTurns(env, saveId, 1);
        const abortStore = new SaveStore(storePath);
        try {
          const t1 = turns[1];
          const preset = env.ctx.presetEngine.get(env.presetId);
          assert.ok(preset, 'PL-22: 默认预设必须存在');
          const events: EngineLifecycleEvent[] = [];
          const off = env.ctx.eventBus.subscribe((ev) => events.push(ev));
          try {
            const res = await runPass3Aftermath({
              meta: env.meta,
              worldPackEntities: [],
              preset,
              presetEngine: env.ctx.presetEngine,
              saveStore: abortStore,
              stateBeforeTurn: abortStore.projectStateAt(t1.parentId!, {
                meta: env.meta,
                allEntities: [],
              }),
              turn: t1,
              actionIntent: { text: t1.userInput, directorMode: 'turbo' },
              directorSheet: {
                generatedBy: 'turbo_deterministic',
                sceneSummary: '中止测试',
                presentCharacters: [],
                beats: [],
                skillDecision: { allowed: false, skillId: null, cost: 0 },
                antiComplianceNotes: [],
                safetyNails: [],
                handoffHook: '',
                targetMinChars: 100,
              },
              expectedProseVersion: t1.proseVersion + 99,
              eventBus: env.ctx.eventBus,
            });
            assert.equal(res.aborted, true, 'PL-22: 过期场记必须返回 aborted');
          } finally {
            off();
          }
          const abortedEvents = events.filter((ev) => ev.type === 'aftermath.aborted');
          assert.equal(abortedEvents.length, 1, 'PL-22: 早期过期中止必须发布一次 aftermath.aborted');
          assert.equal(abortedEvents[0].payload?.reason, 'stale_at_start');
        } finally {
          abortStore.close();
        }

        // 5) client-asset 安全响应头与未启用插件 409 拒绝
        const assetEnv = await createEnv({ pluginIds: [PLUGIN_ID] });
        try {
          await assetEnv.ctx.pluginManager.ensureSynced();
          const fixtureAssetsDir = path.join(assetEnv.pluginsDir, PLUGIN_ID, 'assets');
          fs.writeFileSync(path.join(fixtureAssetsDir, 'secure.html'), '<script>alert(1)</script>', 'utf8');
          fs.writeFileSync(
            path.join(fixtureAssetsDir, 'secure.svg'),
            '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
            'utf8',
          );
          const clientJs = await assetEnv.ctx.app.request(`/api/plugins/${PLUGIN_ID}/client`);
          assert.equal(clientJs.status, 200, 'PL-22: 启用插件 client 入口必须 200');
          assert.equal(clientJs.headers.get('x-content-type-options'), 'nosniff', 'PL-22: client 入口必须带 nosniff');
          const cssAsset = await assetEnv.ctx.app.request(
            `/api/plugins/${PLUGIN_ID}/client-asset?path=assets/panel.css`,
          );
          assert.equal(cssAsset.status, 200, 'PL-22: 启用插件 client-asset 必须 200');
          assert.equal(cssAsset.headers.get('x-content-type-options'), 'nosniff', 'PL-22: client-asset 必须带 nosniff');
          assert.match(cssAsset.headers.get('content-type') || '', /text\/css/i);
          const htmlAsset = await assetEnv.ctx.app.request(
            `/api/plugins/${PLUGIN_ID}/client-asset?path=assets/secure.html`,
          );
          assert.equal(htmlAsset.status, 200);
          assert.equal(htmlAsset.headers.get('x-content-type-options'), 'nosniff');
          assert.equal(htmlAsset.headers.get('content-security-policy'), 'sandbox', 'PL-22: HTML 客户端资源必须带 CSP sandbox');
          const svgAsset = await assetEnv.ctx.app.request(
            `/api/plugins/${PLUGIN_ID}/client-asset?path=assets/secure.svg`,
          );
          assert.equal(svgAsset.status, 200);
          assert.equal(svgAsset.headers.get('x-content-type-options'), 'nosniff');
          assert.equal(svgAsset.headers.get('content-security-policy'), 'sandbox', 'PL-22: SVG 客户端资源必须带 CSP sandbox');

          assetEnv.ctx.pluginRegistry.setEnabled(PLUGIN_ID, false);
          const disabledAsset = await assetEnv.ctx.app.request(
            `/api/plugins/${PLUGIN_ID}/client-asset?path=assets/panel.css`,
          );
          assert.equal(disabledAsset.status, 409, 'PL-22: 未启用插件 client-asset 必须 409');
          const disabledAssetBody = (await disabledAsset.json()) as { error?: string; code?: string };
          assert.equal(disabledAssetBody.code, 'PLUGIN_DISABLED');
          assert.equal(disabledAssetBody.error, '插件未启用');
        } finally {
          await assetEnv.cleanup();
        }
        console.log('✅ PL-22 激活/停用 RPC 守卫 + 静态资源隔离 + 扫描守卫 + 场记早期中止事件 + client-asset 安全头 PASSED');
      } finally {
        await env.cleanup();
      }
    }

    // ==================== PL-23 第二轮复核补测：磁盘设置隔离 + 前置校验 + 附件单调性 + 宿主边界 ====================
    {
      // 1. 磁盘 data/engine-settings.json 零污染断言（R-28）
      const afterSnapshot = readEngineSettingsDiskSnapshot();
      assert.deepEqual(
        afterSnapshot,
        initialEngineSettingsSnapshot,
        'PL-23: verify-plugins 全程不得修改、创建或覆盖磁盘 data/engine-settings.json',
      );

      // 2. rpcTurnAttach 前置校验、expectedProseVersion: null 解析与 reduceActiveSave 断言（R-30, R-31）
      const env = await createEnv({ pluginIds: [PLUGIN_ID] });
      try {
        await env.ctx.pluginManager.ensureSynced();
        const saveId = 'sv_pl23';
        const { turns } = seedSaveTurns(env, saveId, 1);
        const t1 = turns[1];

        const tokRes = (await callAction(env, PLUGIN_ID, 'createToken', {
          saveId,
          turnId: t1.id,
          slotKey: 'pl23_null_prose',
          invalidationPolicy: 'prose_bound',
        })) as { token: string };
        const attachWithNullProse = (await callAction(env, PLUGIN_ID, 'attach', {
          saveId,
          turnId: t1.id,
          taskToken: tokRes.token,
          slotKey: 'pl23_null_prose',
          kind: 'markdown',
          invalidationPolicy: 'prose_bound',
          title: 'null prose 版本测试',
          textContent: 'expectedProseVersion=null 不得被当成 0',
          expectedProseVersion: null,
        })) as { ok: boolean; attachmentRevision?: number };
        assert.equal(attachWithNullProse.ok, true, 'PL-23: expectedProseVersion=null 必须沿用 token 绑定版本成功写入');

        // 供 reduceActiveSave 断言使用真实 SaveDetailPayload
        const detailRes = await env.ctx.app.request(`/api/saves/${saveId}`);
        assert.equal(detailRes.status, 200);
        const baseDetail = (await detailRes.json()) as SaveDetailPayload;
        const pbAttId = baseDetail.attachments?.[0]?.id;
        assert.ok(pbAttId, 'PL-23: detail 必须包含已写入附件');
        const attRev2 = baseDetail.meta.attachmentRevision;
        const detailAtRev2: SaveDetailPayload = {
          ...baseDetail,
          attachments: [
            ...(baseDetail.attachments || []),
            {
              id: 'att_tb_local',
              turnId: t1.id,
              turnProseVersion: t1.proseVersion,
              pluginId: PLUGIN_ID,
              slotKey: 'tb_local',
              kind: 'markdown',
              invalidationPolicy: 'turn_bound',
              title: 'tb',
              mimeType: null,
              textContent: 'ok',
              jsonData: null,
              mediaFile: null,
              mediaBytes: null,
              meta: null,
              createdAt: Date.now(),
              stale: false,
            },
          ],
        };
        const staleDetail: SaveDetailPayload = {
          ...detailAtRev2,
          meta: { ...detailAtRev2.meta, attachmentRevision: Math.max(0, attRev2 - 1) },
          attachments: [],
        };
        const keptAfterStale = reduceActiveSave(detailAtRev2, {
          type: 'REPLACE_DETAIL',
          detail: staleDetail,
        });
        assert.equal(keptAfterStale?.meta.attachmentRevision, attRev2, 'PL-23: REPLACE_DETAIL 不得被更低 attachmentRevision 覆盖');
        assert.equal(keptAfterStale?.attachments?.length, 2, 'PL-23: 更低 attachmentRevision 不得清空新附件');

        const metaRejected = reduceActiveSave(detailAtRev2, {
          type: 'PATCH_META',
          saveId,
          meta: staleDetail.meta,
        });
        assert.equal(metaRejected?.meta.attachmentRevision, attRev2, 'PL-23: PATCH_META 不得被更低 attachmentRevision 覆盖');

        const newerDetail: SaveDetailPayload = {
          ...detailAtRev2,
          meta: { ...detailAtRev2.meta, attachmentRevision: attRev2 + 1 },
        };
        const acceptedNewer = reduceActiveSave(detailAtRev2, {
          type: 'REPLACE_DETAIL',
          detail: newerDetail,
        });
        assert.equal(acceptedNewer?.meta.attachmentRevision, attRev2 + 1, 'PL-23: 更高 attachmentRevision 必须允许覆盖');

        const afterProseUpdate = reduceActiveSave(detailAtRev2, {
          type: 'APPLY_TURN_UPDATE',
          saveId,
          turn: { ...t1, proseText: '本地编辑后正文', proseVersion: t1.proseVersion + 1 },
          contentRevision: detailAtRev2.meta.contentRevision + 1,
        });
        const updatedPb = afterProseUpdate?.attachments?.find((a) => a.id === pbAttId);
        const updatedTb = afterProseUpdate?.attachments?.find((a) => a.id === 'att_tb_local');
        assert.equal(updatedPb?.stale, true, 'PL-23: APPLY_TURN_UPDATE 后 prose_bound 附件必须即时 stale=true');
        assert.equal(updatedTb?.stale, false, 'PL-23: APPLY_TURN_UPDATE 后 turn_bound 附件必须保持 stale=false');

        // 失效 token + mediaBase64 绝不在删档后/写回前触碰磁盘 .media/
        const save2Id = 'sv_pl23_nomedia';
        const { turns: turns2 } = seedSaveTurns(env, save2Id, 1);
        const t2_1 = turns2[1];
        const staleTok = (await callAction(env, PLUGIN_ID, 'createToken', {
          saveId: save2Id,
          turnId: t2_1.id,
          slotKey: 'media_guard',
          invalidationPolicy: 'prose_bound',
        })) as { token: string };
        await env.ctx.lifecycle.deleteSaveCompletely(save2Id);
        const attachAfterDelete = (await callAction(env, PLUGIN_ID, 'attach', {
          saveId: save2Id,
          turnId: t2_1.id,
          taskToken: staleTok.token,
          slotKey: 'media_guard',
          kind: 'image',
          mediaBase64: Buffer.from('should-never-touch-disk').toString('base64'),
          mediaExt: '.png',
        })) as { ok: boolean; code?: string };
        assert.equal(attachAfterDelete.ok, false);
        assert.equal(attachAfterDelete.code, 'STALE_TASK_TOKEN', 'PL-23: 删档作废令牌必须前置拦截为 STALE_TASK_TOKEN');
        assert.equal(
          fs.existsSync(getSaveMediaDir(env.savesDir, save2Id)),
          false,
          'PL-23: 前置校验失败绝不得创建或写入 .media/ 目录',
        );
      } finally {
        await env.cleanup();
      }

      // 3. PluginRegistry 扫描期拒绝 serverEntry === clientEntry 同文件（R-35）
      {
        const dupRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'df-pl23-dup-'));
        try {
          const pDir = path.join(dupRoot, 'plugins', 'dup-entry-plugin');
          fs.mkdirSync(pDir, { recursive: true });
          fs.writeFileSync(path.join(pDir, 'shared.mjs'), 'export function activate() {}\n', 'utf8');
          fs.writeFileSync(
            path.join(pDir, 'manifest.json'),
            JSON.stringify({
              id: 'dup-entry-plugin',
              name: '同入口冲突插件',
              version: '1.0.0',
              serverEntry: 'shared.mjs',
              clientEntry: './shared.mjs',
            }),
            'utf8',
          );
          const reg = new PluginRegistry({
            pluginsDir: path.join(dupRoot, 'plugins'),
            pluginDataDir: path.join(dupRoot, 'plugin-data'),
            registryPath: path.join(dupRoot, 'plugin-data', '_registry.json'),
          });
          reg.scan();
          const summary = reg.listSummaries().find((p) => p.id === 'dup-entry-plugin');
          assert.equal(summary?.valid, false, 'PL-23: serverEntry 与 clientEntry 同文件必须在扫描期判非法');
          assert.ok(summary?.error?.includes('serverEntry'), 'PL-23: 必须给出入口同文件错误信息');
        } finally {
          fs.rmSync(dupRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 80 });
        }
      }

      // 4. PluginManager 宿主边界：归因熔断重置计数、失败 reload 停空闲宿主、hostSafeStopped 返回 409（R-34）
      {
        const SECOND_ID = 'stress-test-plugin-b';
        const env = await createEnv({
          pluginIds: [PLUGIN_ID, SECOND_ID],
          runtimeMode: 'host_process',
          envOverrides: {
            DF_PLUGIN_HEARTBEAT_TIMEOUT_MS: '150',
            DF_PLUGIN_HEARTBEAT_INTERVAL_MS: '120',
            DF_PLUGIN_HEARTBEAT_MAX_MISSES: '1',
            DF_PLUGIN_ACTION_TIMEOUT_MS: '15000',
          },
        });
        try {
          await env.ctx.pluginManager.ensureSynced();

          // 4a. 连续 2 次使 PLUGIN_ID 异常将其熔断，随后存活插件 SECOND_ID 首次异常不得被直接连坐熔断
          let err1: unknown = null;
          await withTimeout(
            env.ctx.pluginManager.callAction(PLUGIN_ID, 'deadLoop', {}).catch((e) => {
              err1 = e;
            }),
            7000,
            'PL-23-4a 第 1 次死循环',
          );
          assert.ok(err1);
          await waitFor(
            () => env.ctx.pluginManager.getHostStatus().running && env.ctx.pluginManager.listSummaries().find((p) => p.id === PLUGIN_ID)?.circuitBroken === false,
            6000,
            80,
            'PL-23-4a 首次异常未重启',
          );
          let err2: unknown = null;
          await withTimeout(
            env.ctx.pluginManager.callAction(PLUGIN_ID, 'deadLoop', {}).catch((e) => {
              err2 = e;
            }),
            7000,
            'PL-23-4a 第 2 次死循环',
          );
          assert.ok(err2);
          await waitFor(
            () => env.ctx.pluginManager.listSummaries().find((p) => p.id === PLUGIN_ID)?.circuitBroken === true,
            6000,
            80,
            'PL-23-4a 未熔断 PLUGIN_ID',
          );
          // 熔断后仅剩 SECOND_ID 时宿主会重启恢复 SECOND_ID
          await waitFor(
            async () => {
              if (!env.ctx.pluginManager.getHostStatus().running) return false;
              try {
                const res = (await callAction(env, SECOND_ID, 'ping', {})) as { pong?: boolean };
                return res.pong === true;
              } catch {
                return false;
              }
            },
            8000,
            100,
            'PL-23-4a 熔断 PLUGIN_ID 后存活插件未恢复',
          );

          let errOther1: unknown = null;
          await withTimeout(
            env.ctx.pluginManager.callAction(SECOND_ID, 'deadLoop', {}).catch((e) => {
              errOther1 = e;
            }),
            7000,
            'PL-23-4a 存活插件首次死循环',
          );
          assert.ok(errOther1);
          await waitFor(
            async () => {
              const sB = env.ctx.pluginManager.listSummaries().find((p) => p.id === SECOND_ID);
              if (sB?.circuitBroken) return true;
              if (!env.ctx.pluginManager.getHostStatus().running) return false;
              try {
                const res = (await callAction(env, SECOND_ID, 'ping', {})) as { pong?: boolean };
                return res.pong === true;
              } catch {
                return false;
              }
            },
            8000,
            100,
            'PL-23-4a 存活插件首次异常后未重启恢复',
          );
          const summaryB = env.ctx.pluginManager.listSummaries().find((p) => p.id === SECOND_ID);
          assert.equal(
            summaryB?.circuitBroken,
            false,
            'PL-23: 归因熔断一个插件后必须重置异常窗口计数，不得在另一个插件首次异常时立即连坐熔断',
          );

          // 4b. 使唯一剩余服务端插件 SECOND_ID 第二次异常被熔断（0 可运行插件），破坏入口后 reloadPlugin 失败必须关闭宿主子进程
          let errOther2: unknown = null;
          await withTimeout(
            env.ctx.pluginManager.callAction(SECOND_ID, 'deadLoop', {}).catch((e) => {
              errOther2 = e;
            }),
            7000,
            'PL-23-4b 第二次死循环',
          );
          assert.ok(errOther2);
          await waitFor(
            () =>
              env.ctx.pluginManager.listSummaries().find((p) => p.id === SECOND_ID)?.circuitBroken === true &&
              env.ctx.pluginManager.getHostStatus().running === false,
            6000,
            80,
            'PL-23-4b SECOND_ID 未进入熔断停机态',
          );
          fs.writeFileSync(
            path.join(env.pluginsDir, SECOND_ID, 'server.mjs'),
            'export function activate() { throw new Error("reload_fail_pl23"); }\n',
            'utf8',
          );
          await assert.rejects(
            () => env.ctx.pluginManager.reloadPlugin(SECOND_ID),
            (err: unknown) => err instanceof PluginManagerError && err.code === 'PLUGIN_RELOAD_FAILED',
            'PL-23: 损坏插件 reloadPlugin 必须抛出 PLUGIN_RELOAD_FAILED',
          );
          assert.equal(
            env.ctx.pluginManager.listSummaries().find((p) => p.id === SECOND_ID)?.circuitBroken,
            true,
            'PL-23: reloadPlugin 失败必须恢复原熔断标记',
          );
          assert.equal(
            env.ctx.pluginManager.getHostStatus().running,
            false,
            'PL-23: 0 可用服务端插件且 reloadPlugin 失败后不得残留空转宿主子进程',
          );
        } finally {
          await env.cleanup();
        }
      }

      // 4c. 无法归因并发异常进入 hostSafeStopped 后，callAction 必须返回 409 HOST_SAFE_STOPPED
      {
        const SECOND_ID = 'stress-test-plugin-b';
        const env = await createEnv({
          pluginIds: [PLUGIN_ID, SECOND_ID],
          runtimeMode: 'host_process',
          envOverrides: {
            DF_PLUGIN_HEARTBEAT_TIMEOUT_MS: '150',
            DF_PLUGIN_HEARTBEAT_INTERVAL_MS: '120',
            DF_PLUGIN_HEARTBEAT_MAX_MISSES: '1',
            DF_PLUGIN_ACTION_TIMEOUT_MS: '15000',
          },
        });
        try {
          await env.ctx.pluginManager.ensureSynced();
          await Promise.all([
            env.ctx.pluginManager.callAction(PLUGIN_ID, 'deadLoop', {}).catch(() => undefined),
            env.ctx.pluginManager.callAction(SECOND_ID, 'deadLoop', {}).catch(() => undefined),
          ]);
          await waitFor(
            async () => {
              if (!env.ctx.pluginManager.getHostStatus().running) return false;
              try {
                const r = (await callAction(env, PLUGIN_ID, 'ping', {})) as { pong?: boolean };
                return r.pong === true;
              } catch {
                return false;
              }
            },
            8000,
            100,
            'PL-23-4c 首次无法归因异常未自动重启',
          );
          await Promise.all([
            env.ctx.pluginManager.callAction(PLUGIN_ID, 'deadLoop', {}).catch(() => undefined),
            env.ctx.pluginManager.callAction(SECOND_ID, 'deadLoop', {}).catch(() => undefined),
          ]);
          await waitFor(
            () => env.ctx.pluginManager.getHostStatus().hostSafeStopped === true,
            6000,
            80,
            'PL-23-4c 二次无法归因异常未进入 hostSafeStopped',
          );
          await assert.rejects(
            () => env.ctx.pluginManager.callAction(PLUGIN_ID, 'ping', {}),
            (err: unknown) =>
              err instanceof PluginManagerError &&
              err.status === 409 &&
              err.code === 'HOST_SAFE_STOPPED',
            'PL-23: hostSafeStopped 状态下 callAction 必须返回 409 HOST_SAFE_STOPPED',
          );
        } finally {
          await env.cleanup();
        }
      }

      console.log('✅ PL-23 磁盘设置零污染 + 前置校验 + 附件单调性 + 扫描与宿主边界 PASSED');
    }

    // ==================== PL-24 ====================
    // 服务端 SDK 完备闭环 + plugin.state_updated + prose_done.pluginStates + GET plugin-states 启用过滤 + rescan 事件
    {
      const PLUGIN_A = 'sdk-loop-a';
      const PLUGIN_B = 'sdk-loop-b';
      const env = await createEnv({ pluginIds: [], runtimeMode: 'in_process' });
      const capturedEvents: EngineLifecycleEvent[] = [];
      const unsub = env.ctx.eventBus.subscribe((ev) => capturedEvents.push(ev));
      try {
        // 动态写入两个纯测试插件（检验 rescan 广播 + 跨插件隔离）
        const writeSdkPlugin = (id: string) => {
          const dir = path.join(env.pluginsDir, id);
          fs.mkdirSync(dir, { recursive: true });
          fs.writeFileSync(
            path.join(dir, 'manifest.json'),
            JSON.stringify({
              id,
              name: id,
              version: '1.0.0',
              serverEntry: 'server.mjs',
            }),
            'utf8',
          );
          fs.writeFileSync(
            path.join(dir, 'server.mjs'),
            `export async function activate(df) {
              df.actions.register('getTurn', async ({ saveId, turnId }) => df.saves.getTurn(saveId, turnId));
              df.actions.register('getPluginStates', async ({ saveId, turnId, allPlugins }) =>
                df.saves.getPluginStates(saveId, { ...(turnId ? { turnId } : {}), ...(allPlugins ? { allPlugins: true } : {}) })
              );
              df.actions.register('getAttachments', async ({ saveId, turnId, allPlugins }) =>
                df.saves.getAttachments(saveId, { ...(turnId ? { turnId } : {}), ...(allPlugins ? { allPlugins: true } : {}) })
              );
              df.actions.register('attachMedia', async ({ saveId, turnId, slotKey }) => {
                const issued = await df.tasks.createToken({ saveId, turnId, slotKey, invalidationPolicy: 'turn_bound' });
                const token = typeof issued === 'string' ? issued : issued.token;
                return df.turn.attach({
                  saveId,
                  turnId,
                  taskToken: token,
                  slotKey,
                  kind: 'markdown',
                  invalidationPolicy: 'turn_bound',
                  title: slotKey,
                  textContent: 'hello',
                  mediaBase64: Buffer.from('MEDIA_DATA_' + df.pluginId).toString('base64'),
                  mediaExt: '.txt',
                });
              });
              df.actions.register('deleteAttachment', async ({ saveId, attachmentId }) =>
                df.turn.deleteAttachment({ saveId, attachmentId })
              );
              df.actions.register('kvSet', async ({ saveId, key, value }) => df.saves.kv.set(saveId, key, value));
              df.actions.register('kvGet', async ({ saveId, key }) => df.saves.kv.get(saveId, key));
              df.actions.register('kvGetAll', async ({ saveId }) => df.saves.kv.getAll(saveId));
              df.actions.register('kvDelete', async ({ saveId, key }) => df.saves.kv.delete(saveId, key));
              df.actions.register('applyOps', async (args) => df.turn.applyHeadStateOps(args));
              df.actions.register('throwNotFound', async () => {
                throw Object.assign(new Error('目标不存在'), { status: 404, code: 'NOT_FOUND' });
              });
              df.actions.register('llmModelNotFound', async () =>
                df.llm.generate({
                  endpoint: 'fastRewrite',
                  messages: [{ role: 'user', content: 'ping' }],
                  maxTokens: 16,
                }),
              );
            }\n`,
            'utf8',
          );
        };
        writeSdkPlugin(PLUGIN_A);
        writeSdkPlugin(PLUGIN_B);

        const rescan1 = await env.ctx.pluginManager.rescanPlugins();
        assert.deepEqual(rescan1.addedIds.sort(), [PLUGIN_A, PLUGIN_B]);
        assert.ok(
          capturedEvents.some(
            (ev) =>
              ev.type === 'plugin.status_changed' &&
              (ev.payload as { rescanned?: boolean; addedIds?: string[] } | undefined)?.rescanned === true &&
              (ev.payload as { addedIds?: string[] } | undefined)?.addedIds?.includes(PLUGIN_A),
          ),
          'PL-24: rescan 新增插件必须发布 plugin.status_changed 事件',
        );

        const saveId = 'sv_pl24';
        const { storePath, turns } = seedSaveTurns(env, saveId, 3);
        const earlyTurn = turns[0];
        const headTurn = turns[turns.length - 1];

        // 1) df.saves.getTurn（读取早回合 & 缺失返回 null）+ HTTP 404/NOT_FOUND 透传
        const gotEarly = (await callAction(env, PLUGIN_A, 'getTurn', { saveId, turnId: earlyTurn.id })) as TurnRecord | null;
        assert.equal(gotEarly?.id, earlyTurn.id, 'PL-24: df.saves.getTurn 必须能读取任意早回合');
        const gotMissing = await callAction(env, PLUGIN_A, 'getTurn', { saveId, turnId: 'turn_not_exists' });
        assert.equal(gotMissing, null, 'PL-24: df.saves.getTurn 缺失回合必须返回 null');
        const httpNotFoundRes = await jsonRequest(
          env,
          'POST',
          `/api/plugins/${PLUGIN_A}/actions/throwNotFound`,
          {},
        );
        assert.equal(httpNotFoundRes.status, 404, 'PL-24: 插件抛出 status:404 必须透传为 HTTP 404');
        const httpNotFoundJson = (await httpNotFoundRes.json()) as { code?: string };
        assert.equal(httpNotFoundJson.code, 'NOT_FOUND', 'PL-24: 插件抛出 code:NOT_FOUND 必须透传');
        const httpMissingSaveRes = await jsonRequest(
          env,
          'POST',
          `/api/plugins/${PLUGIN_A}/actions/getTurn`,
          { saveId: 'sv_missing_pl24', turnId: earlyTurn.id },
        );
        assert.equal(httpMissingSaveRes.status, 404, 'PL-24: openSave 报 not found 必须映射为 HTTP 404');
        const httpMissingSaveJson = (await httpMissingSaveRes.json()) as { code?: string };
        assert.equal(httpMissingSaveJson.code, 'NOT_FOUND', 'PL-24: openSave 报 not found 必须映射为 code:NOT_FOUND');
        // 非 saves./worldpacks. RPC 的 "Model not found" 不得被误降级为 404
        const prevFetch = globalThis.fetch;
        globalThis.fetch = (async () =>
          new Response(JSON.stringify({ error: { message: 'Model test-x not found' } }), {
            status: 400,
            headers: { 'content-type': 'application/json' },
          })) as typeof fetch;
        let httpLlmNotFoundRes: Response;
        try {
          httpLlmNotFoundRes = await jsonRequest(
            env,
            'POST',
            `/api/plugins/${PLUGIN_A}/actions/llmModelNotFound`,
            {},
          );
        } finally {
          globalThis.fetch = prevFetch;
        }
        assert.equal(
          httpLlmNotFoundRes.status,
          502,
          'PL-24: 非 saves./worldpacks. RPC 报 Model not found 必须保持 HTTP 502，不得误降级为 404',
        );

        // 2) applyHeadStateOps 连续提交 + plugin.state_updated 广播
        const store0 = new SaveStore(storePath);
        const meta0 = store0.getMeta();
        store0.close();
        const opA1 = (await callAction(env, PLUGIN_A, 'applyOps', {
          saveId,
          expectedHeadTurnId: meta0.headTurnId,
          expectedTimelineRevision: meta0.timelineRevision,
          expectedContentRevision: meta0.contentRevision,
          ops: [{ stateKey: 's1', op: 'set', value: { v: 1 }, promptText: 'A状态一' }],
        })) as { ok: true; contentRevision: number; states: Array<{ pluginId: string; stateKey: string }> };
        assert.equal(opA1.ok, true);
        assert.ok(
          capturedEvents.some(
            (ev) =>
              ev.type === 'plugin.state_updated' &&
              ev.saveId === saveId &&
              ev.turnId === meta0.headTurnId &&
              ev.pluginId === PLUGIN_A &&
              (ev.payload as { contentRevision?: number } | undefined)?.contentRevision === opA1.contentRevision,
          ),
          'PL-24: applyHeadStateOps 必须发布 plugin.state_updated 全局事件',
        );
        const opB1 = (await callAction(env, PLUGIN_B, 'applyOps', {
          saveId,
          expectedHeadTurnId: meta0.headTurnId,
          expectedTimelineRevision: meta0.timelineRevision,
          expectedContentRevision: opA1.contentRevision,
          ops: [{ stateKey: 'b1', op: 'set', value: { v: 2 }, promptText: 'B状态一' }],
        })) as { ok: true; contentRevision: number };
        assert.equal(opB1.contentRevision, opA1.contentRevision + 1, 'PL-24: 连续 applyHeadStateOps 必须单调递增 contentRevision');

        // 3) df.saves.getPluginStates 隔离与 allPlugins
        const ownStates = (await callAction(env, PLUGIN_A, 'getPluginStates', { saveId })) as Array<{ pluginId: string }>;
        assert.equal(ownStates.length, 1);
        assert.equal(ownStates[0].pluginId, PLUGIN_A, 'PL-24: getPluginStates 默认只返回本插件状态');
        const allStates = (await callAction(env, PLUGIN_A, 'getPluginStates', { saveId, allPlugins: true })) as Array<{ pluginId: string }>;
        assert.equal(allStates.length, 2, 'PL-24: allPlugins=true 必须返回全部启用插件状态');

        // 4) 附件读取 + 跨插件禁止删除 + 删除本插件附件并清理媒体
        const attResA = (await callAction(env, PLUGIN_A, 'attachMedia', {
          saveId,
          turnId: headTurn.id,
          slotKey: 'slot-a',
        })) as { ok: true; attachment: TurnAttachmentRecord };
        assert.equal(attResA.ok, true);
        const mediaFileA = attResA.attachment.mediaFile!;
        const mediaDir = getSaveMediaDir(env.savesDir, saveId);
        assert.equal(fs.existsSync(path.join(mediaDir, mediaFileA)), true, 'PL-24: 附件媒体必须落盘');
        const attListB = (await callAction(env, PLUGIN_B, 'getAttachments', { saveId })) as TurnAttachmentRecord[];
        assert.equal(attListB.length, 0, 'PL-24: getAttachments 默认只返回本插件附件');
        const attListBAll = (await callAction(env, PLUGIN_B, 'getAttachments', { saveId, allPlugins: true })) as TurnAttachmentRecord[];
        assert.equal(attListBAll.length, 1, 'PL-24: getAttachments allPlugins=true 应返回全部附件');
        const forbidDel = (await callAction(env, PLUGIN_B, 'deleteAttachment', {
          saveId,
          attachmentId: attResA.attachment.id,
        })) as { ok: false; code: string };
        assert.equal(forbidDel.ok, false);
        assert.equal(forbidDel.code, 'FORBIDDEN', 'PL-24: 跨插件删除附件必须返回 FORBIDDEN');
        assert.equal(fs.existsSync(path.join(mediaDir, mediaFileA)), true, 'PL-24: 拒绝跨插件删除不得删盘');
        const delOk = (await callAction(env, PLUGIN_A, 'deleteAttachment', {
          saveId,
          attachmentId: attResA.attachment.id,
        })) as { ok: true; attachmentRevision: number };
        assert.equal(delOk.ok, true);
        assert.equal(fs.existsSync(path.join(mediaDir, mediaFileA)), false, 'PL-24: 删除本插件附件必须清理媒体文件');
        assert.ok(
          capturedEvents.some(
            (ev) =>
              ev.type === 'attachment.updated' &&
              ev.attachmentId === attResA.attachment.id &&
              (ev.payload as { operation?: string } | undefined)?.operation === 'delete',
          ),
          'PL-24: deleteAttachment 成功必须广播 attachment.updated(delete)',
        );

        // 5) df.saves.kv 与 REST /kv 同源互通且按插件隔离
        await callAction(env, PLUGIN_A, 'kvSet', { saveId, key: 'theme', value: { dark: true } });
        assert.deepEqual(await callAction(env, PLUGIN_A, 'kvGet', { saveId, key: 'theme' }), { dark: true });
        assert.equal(await callAction(env, PLUGIN_B, 'kvGet', { saveId, key: 'theme' }), null, 'PL-24: saves.kv 必须按插件隔离');
        const restKv = await env.ctx.app.request(`/api/saves/${saveId}/plugins/${PLUGIN_A}/kv`);
        assert.equal(restKv.status, 200);
        const restKvJson = (await restKv.json()) as { kv: Record<string, unknown> };
        assert.deepEqual(restKvJson.kv.theme, { dark: true }, 'PL-24: saves.kv 必须与前端 REST /kv 同源');
        assert.deepEqual(await callAction(env, PLUGIN_A, 'kvGetAll', { saveId }), { theme: { dark: true } });
        const delKvRes = (await callAction(env, PLUGIN_A, 'kvDelete', { saveId, key: 'theme' })) as { ok: true; deleted: boolean };
        assert.equal(delKvRes.deleted, true);
        assert.equal(await callAction(env, PLUGIN_A, 'kvGet', { saveId, key: 'theme' }), null);

        // 6) prose_done 随事件携带权威 pluginStates（新回合 & 覆盖重续）
        const parseLocalSse = (raw: string): Array<{ event: string; data: string }> => {
          const out: Array<{ event: string; data: string }> = [];
          for (const block of raw.split(/\r?\n\r?\n/)) {
            let event = 'message';
            const dataLines: string[] = [];
            for (const line of block.split(/\r?\n/)) {
              if (line.startsWith('event:')) event = line.slice(6).trim();
              else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
            }
            if (dataLines.length > 0) out.push({ event, data: dataLines.join('\n') });
          }
          return out;
        };

        const turnStream = await streamTurn(env, saveId, {
          text: '继续探索',
          pluginStateOps: [
            { pluginId: PLUGIN_A, stateKey: 'turn_flag', op: 'set', value: { active: true }, promptText: '本回新状态' },
          ],
        });
        assert.equal(turnStream.status, 200);
        const appendDone = parseLocalSse(turnStream.text).find((ev) => ev.event === 'prose_done');
        assert.ok(appendDone, 'PL-24: streamTurn 必须推送 prose_done');
        const appendData = JSON.parse(appendDone!.data) as {
          turn: TurnRecord;
          pluginStates?: Array<{ pluginId: string; stateKey: string }>;
        };
        assert.ok(
          Array.isArray(appendData.pluginStates) &&
            appendData.pluginStates.some((s) => s.pluginId === PLUGIN_A && s.stateKey === 'turn_flag'),
          'PL-24: 新回合 prose_done 必须携带含本回新状态的 pluginStates',
        );
        await env.queue.waitForSaveIdle(saveId);

        const regenStream = await regenerateTurn(env, saveId, { targetTurnId: appendData.turn.id });
        assert.equal(regenStream.status, 200);
        const regenDone = parseLocalSse(regenStream.text).find((ev) => ev.event === 'prose_done');
        assert.ok(regenDone, 'PL-24: regenerateTurn 必须推送 prose_done');
        const regenData = JSON.parse(regenDone!.data) as {
          pluginStates?: Array<{ pluginId: string; stateKey: string }>;
        };
        assert.ok(
          Array.isArray(regenData.pluginStates) &&
            regenData.pluginStates.some((s) => s.pluginId === PLUGIN_A && s.stateKey === 'turn_flag'),
          'PL-24: 覆盖重续 prose_done 必须携带权威 pluginStates',
        );
        await env.queue.waitForSaveIdle(saveId);

        // 7) 禁用插件后 GET /api/saves/:id 与 GET plugin-states 默认过滤，?includeDisabled=1 可审计
        await env.ctx.pluginManager.disablePlugin(PLUGIN_B);
        const saveDetail = await (await env.ctx.app.request(`/api/saves/${saveId}`)).json() as SaveDetailPayload;
        assert.equal(
          (saveDetail.pluginStates || []).some((s) => s.pluginId === PLUGIN_B),
          false,
          'PL-24: GET /api/saves/:id 默认不得返回已禁用插件状态',
        );
        const statesDefault = await (await env.ctx.app.request(`/api/saves/${saveId}/plugin-states`)).json() as {
          states: Array<{ pluginId: string }>;
        };
        assert.equal(statesDefault.states.some((s) => s.pluginId === PLUGIN_B), false);
        const statesFiltered = await (
          await env.ctx.app.request(`/api/saves/${saveId}/plugin-states?pluginId=${PLUGIN_A}`)
        ).json() as { states: Array<{ pluginId: string }> };
        assert.ok(statesFiltered.states.length > 0 && statesFiltered.states.every((s) => s.pluginId === PLUGIN_A));
        const statesAll = await (
          await env.ctx.app.request(`/api/saves/${saveId}/plugin-states?includeDisabled=1`)
        ).json() as { states: Array<{ pluginId: string }> };
        assert.equal(
          statesAll.states.some((s) => s.pluginId === PLUGIN_B),
          true,
          'PL-24: ?includeDisabled=1 必须允许审计历史禁用插件状态',
        );
        const badPluginQuery = await env.ctx.app.request(`/api/saves/${saveId}/plugin-states?pluginId=BAD!`);
        assert.equal(badPluginQuery.status, 400, 'PL-24: 非法 pluginId 查询参数必须返回 400');
        const disabledStates = (await callAction(env, PLUGIN_A, 'getPluginStates', { saveId, allPlugins: true })) as Array<{ pluginId: string }>;
        assert.equal(disabledStates.some((s) => s.pluginId === PLUGIN_B), false, 'PL-24: SDK getPluginStates 不得返回禁用插件状态');

        // 8) 删除插件目录后 rescan 发布 removedIds 事件
        fs.rmSync(path.join(env.pluginsDir, PLUGIN_B), { recursive: true, force: true });
        const rescan2 = await env.ctx.pluginManager.rescanPlugins();
        assert.deepEqual(rescan2.removedIds, [PLUGIN_B]);
        assert.ok(
          capturedEvents.some(
            (ev) =>
              ev.type === 'plugin.status_changed' &&
              (ev.payload as { removedIds?: string[] } | undefined)?.removedIds?.includes(PLUGIN_B),
          ),
          'PL-24: rescan 移除插件必须发布 plugin.status_changed 事件',
        );
        console.log('✅ PL-24 服务端 SDK 闭环 + plugin.state_updated + prose_done.pluginStates + 启用集过滤 PASSED');
      } finally {
        unsub();
        await env.cleanup();
      }
    }

    // ==================== PL-25 ====================
    // 前端 Runtime SDK + 持久化槽位句柄 + saveStateReducer + check-plugin 子模块语法检查
    {
      // 1) PluginClientRuntime 响应式订阅 / state / settings 掩码 / attachments / stagedPayload / assetUrl / floatingController
      const rt = new PluginClientRuntime({ safeMode: true });
      const snap0 = {
        saveId: 'sv_rt',
        saveTitle: '测试档',
        headTurnId: 't_1',
        headTurnIndex: 1,
        timelineRevision: 2,
        contentRevision: 3,
        attachmentRevision: 4,
        streaming: false,
        aftermathPending: false,
        worldPackMetaId: 'wp_rt',
        worldPackTitle: '测试作品',
        pluginStates: [
          { pluginId: 'p_alpha', stateKey: 'mode', value: { on: true }, promptText: 'A', expiresAfterTurnIndex: null, sourceTurnId: 't_1', seq: 1 },
          { pluginId: 'p_beta', stateKey: 'mode', value: { on: false }, promptText: 'B', expiresAfterTurnIndex: null, sourceTurnId: 't_1', seq: 1 },
        ],
        attachments: [
          { id: 'att_a', turnId: 't_1', turnProseVersion: 1, pluginId: 'p_alpha', slotKey: 's', kind: 'markdown' as const, invalidationPolicy: 'turn_bound' as const, title: 'A', mimeType: null, textContent: 'hi', jsonData: null, mediaFile: null, mediaBytes: null, meta: null, createdAt: 1, stale: false },
          { id: 'att_b', turnId: 't_1', turnProseVersion: 1, pluginId: 'p_beta', slotKey: 's', kind: 'markdown' as const, invalidationPolicy: 'turn_bound' as const, title: 'B', mimeType: null, textContent: 'hi', jsonData: null, mediaFile: null, mediaBytes: null, meta: null, createdAt: 1, stale: false },
        ],
      };
      (rt as unknown as { plugins: unknown[] }).plugins = [
        {
          id: 'p_alpha',
          name: 'Alpha',
          version: '1.0.0',
          enabled: true,
          valid: true,
          hasServerEntry: true,
          hasClientEntry: true,
          reloadNonce: 7,
          loaded: true,
          circuitBroken: false,
          settingsMasked: { apiKey: '********', label: 'ok' },
          hasSecret: { apiKey: true },
        },
      ];
      rt.setHooks({ snapshot: snap0 });
      const sdkAlpha = rt.createClientSdk('p_alpha', 'Alpha') as {
        subscribeSnapshot: (cb: (s: typeof snap0) => void) => () => void;
        state: {
          getAll: () => Array<{ pluginId: string; stateKey: string }>;
          get: (k: string) => { stateKey: string } | null;
        };
        settings: { get: () => { settings: Record<string, unknown>; hasSecret: Record<string, boolean> } };
        attachments: { list: () => Array<{ id: string }> };
        getStagedPayload: () => unknown;
        clearStagedPayload: () => Promise<{ ok: boolean }>;
        assetUrl: (rel: string) => string;
        mediaUrl: (file: string) => string;
        ui: {
          mountFloatingPanel: (id: string, r: unknown) => () => void;
          openFloatingPanel: (id: string) => boolean;
          closeFloatingPanel: (id: string) => boolean;
          toggleFloatingPanel: (id: string) => boolean;
        };
      };
      let snapCalls = 0;
      const offSnap = sdkAlpha.subscribeSnapshot(() => {
        snapCalls += 1;
      });
      assert.equal(sdkAlpha.state.getAll().length, 1);
      assert.equal(sdkAlpha.state.get('mode')?.stateKey, 'mode');
      assert.equal(sdkAlpha.settings.get().settings.apiKey, '********', 'PL-25: settings.get 不得暴露明文密钥');
      assert.equal(sdkAlpha.settings.get().hasSecret.apiKey, true);
      assert.deepEqual(sdkAlpha.attachments.list().map((a) => a.id), ['att_a']);
      assert.equal(sdkAlpha.assetUrl('assets/skin.json'), '/api/plugins/p_alpha/client-asset?path=assets%2Fskin.json&v=7');
      assert.equal(sdkAlpha.mediaUrl('f.png'), '/api/saves/sv_rt/media/f.png');

      rt.setStagedPayloads({ p_alpha: { extensionBadge: { text: '已挂起' } } });
      assert.equal(snapCalls, 1, 'PL-25: setStagedPayloads 变更必须通知 subscribeSnapshot');
      assert.deepEqual(sdkAlpha.getStagedPayload(), { extensionBadge: { text: '已挂起' } });
      rt.setStagedPayloads({ p_alpha: { extensionBadge: { text: '已挂起' } } });
      assert.equal(snapCalls, 1, 'PL-25: 相同暂存内容不得重复通知');
      let clearedPatch: unknown = null;
      rt.registerHostBridge({
        stageTurnPayload: async (_pid, _t, patch) => {
          clearedPatch = patch;
          return { ok: true };
        },
        submitAction: async () => ({ ok: true }),
        fillInput: () => ({ ok: true }),
      });
      await sdkAlpha.clearStagedPayload();
      assert.deepEqual(clearedPatch, { extensionContext: null, extensionBadge: null, pluginStateOps: null });
      offSnap();

      const opLog: string[] = [];
      rt.registerFloatingPanelController({
        open: (key) => {
          if (key !== 'p_alpha:main') return false;
          opLog.push(`open:${key}`);
          return true;
        },
        close: (key) => {
          if (key !== 'p_alpha:main') return false;
          opLog.push(`close:${key}`);
          return true;
        },
        toggle: (key) => {
          if (key !== 'p_alpha:main') return false;
          opLog.push(`toggle:${key}`);
          return true;
        },
      });
      assert.equal(sdkAlpha.ui.openFloatingPanel('main'), true);
      assert.equal(sdkAlpha.ui.closeFloatingPanel('main'), true);
      assert.equal(sdkAlpha.ui.toggleFloatingPanel('main'), true);
      assert.equal(sdkAlpha.ui.openFloatingPanel('other'), false, 'PL-25: 禁止打开未注册/跨插件面板');
      assert.deepEqual(opLog, ['open:p_alpha:main', 'close:p_alpha:main', 'toggle:p_alpha:main']);

      // 2) mountSlotInto 同时兼容 { update, unmount } 句柄与旧式 () => void
      const handleObj = { update: () => undefined, unmount: () => undefined };
      sdkAlpha.ui.mountFloatingPanel('h_obj', () => handleObj);
      const gotHandle = rt.mountSlotInto('p_alpha', 'floating_panel', 'h_obj', {} as ShadowRoot, {});
      assert.equal(gotHandle, handleObj, 'PL-25: mountSlotInto 必须原样返回 PluginSlotMountHandle');
      const legacyCleanup = () => undefined;
      sdkAlpha.ui.mountFloatingPanel('h_fn', () => legacyCleanup);
      const gotFn = rt.mountSlotInto('p_alpha', 'floating_panel', 'h_fn', {} as ShadowRoot, {});
      assert.equal(gotFn, legacyCleanup, 'PL-25: mountSlotInto 必须兼容旧式清理函数');

      // 3) reduceActiveSave APPLY_PROSE_DONE 写入权威 pluginStates（新增与重续）
      const baseDetail: SaveDetailPayload = {
        meta: { scenarioId: 'scenario_default',
          id: 'sv_red',
          title: 'R',
          worldPackId: 'wp_r',
          presetId: 'pre_r',
          openingId: 'op_r',
          headTurnId: 't_1',
          timelineRevision: 1,
          contentRevision: 1,
          attachmentRevision: 0,
          createdAt: 1,
          updatedAt: 1,
          persona: { source: 'worldpack_default', name: '沈砚', profile: '' },
        },
        worldPackMeta: makeMeta(),
        worldPackOpenings: [OPENING],
        hasReferenceCanon: false,
        turns: [],
        eventsByTurn: {},
        totalTurns: 1,
        hasMoreBefore: false,
        hasMoreAfter: false,
        oldestLoadedTurnIndex: 0,
        newestLoadedTurnIndex: 1,
        currentRegion: '王都',
        state: makeInitialState(),
        uiState: {
          readingTurnId: 't_1',
          readingOffset: 0,
          readingAtBottom: true,
          draftText: '',
          draftDirectorNote: '',
          timelineRevision: 1,
          updatedAt: 1,
        },
        l2Volumes: [],
        recentFloorMemories: [],
        aftermathStatus: { busy: false, pendingTurnIds: [], latest: null },
        attachments: [],
        pluginStates: [
          { pluginId: 'p_alpha', stateKey: 'old', value: 1, expiresAfterTurnIndex: null, sourceTurnId: 't_1', seq: 1 },
        ],
      };
      const newTurnRec: TurnRecord = {
        id: 't_2',
        parentId: 't_1',
        turnIndex: 2,
        userInput: 'x',
        actionIntent: null,
        proseText: 'y',
        proseVersion: 1,
        directorSheet: null,
        activatedLoreIds: [],
        metrics: {},
        options: [],
        guardrailAlerts: [],
        aftermathStatus: 'complete',
        createdAt: 2,
      };
      const nextStates = [
        { pluginId: 'p_alpha', stateKey: 'new_k', value: 2, expiresAfterTurnIndex: null, sourceTurnId: 't_2', seq: 1 },
      ];
      const mergedAppend = reduceActiveSave(baseDetail, {
        type: 'APPLY_PROSE_DONE',
        saveId: 'sv_red',
        turn: newTurnRec,
        timelineRevision: 2,
        contentRevision: 2,
        pluginStates: nextStates,
      });
      assert.deepEqual(mergedAppend?.pluginStates, nextStates, 'PL-25: APPLY_PROSE_DONE 必须写入权威 pluginStates');
      const mergedReplace = reduceActiveSave(baseDetail, {
        type: 'APPLY_PROSE_DONE',
        saveId: 'sv_red',
        turn: { ...newTurnRec, id: 't_1_new', turnIndex: 1 },
        isReplace: true,
        removedTurnIds: ['t_1'],
        timelineRevision: 3,
        contentRevision: 3,
        pluginStates: nextStates,
      });
      assert.deepEqual(mergedReplace?.pluginStates, nextStates, 'PL-25: 覆盖重续 APPLY_PROSE_DONE 必须写入权威 pluginStates');

      // 4) check-plugin 检查目录内全部 js/mjs/cjs 子模块语法错误
      const checkRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'df-pl25-check-'));
      try {
        const pDir = path.join(checkRoot, 'multi-mod-plugin');
        fs.mkdirSync(path.join(pDir, 'shared'), { recursive: true });
        fs.writeFileSync(
          path.join(pDir, 'manifest.json'),
          JSON.stringify({ id: 'multi-mod-plugin', name: '多模块测试', version: '1.0.0', serverEntry: 'server.mjs' }),
          'utf8',
        );
        fs.writeFileSync(path.join(pDir, 'server.mjs'), 'export function activate() {}\n', 'utf8');
        fs.writeFileSync(path.join(pDir, 'shared', 'broken.mjs'), 'export const bad = (\n', 'utf8');
        const checkRes = checkPluginDir(pDir);
        assert.equal(checkRes.ok, false, 'PL-25: checkPluginDir 必须拦截子模块语法错误');
        assert.ok(
          checkRes.errors.some((e) => e.includes('shared/broken.mjs') && e.includes('语法检查失败')),
          `PL-25: 错误信息必须指出子模块路径，实际=${JSON.stringify(checkRes.errors)}`,
        );
      } finally {
        fs.rmSync(checkRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 80 });
      }
      // 5) PluginMountSlot 函数型状态防回退断言（必须用函数式 updater 包装 renderer）
      const runtimeSrc = fs.readFileSync(
        path.join(PROJECT_ROOT, 'src', 'web', 'plugins', 'plugin-runtime.tsx'),
        'utf8',
      );
      const wrappedCount = (
        runtimeSrc.match(/setRenderer\(\(\)\s*=>\s*runtime\.getSlotRenderer\(/g) || []
      ).length;
      const rawCount = (
        runtimeSrc.match(/setRenderer\(runtime\.getSlotRenderer\(/g) || []
      ).length;
      assert.ok(
        wrappedCount >= 2 && rawCount === 0,
        `PL-25: PluginMountSlot 必须用 setRenderer(() => runtime.getSlotRenderer(...)) 包装函数型渲染器（wrapped=${wrappedCount}, raw=${rawCount}）`,
      );
      console.log('✅ PL-25 前端 Runtime SDK + 原地句柄 + APPLY_PROSE_DONE + check-plugin 子模块校验 PASSED');
    }

    console.log('\n🎉 DreamForge v0.16 应用插件系统对抗测试（PL-01 ~ PL-25）全部通过！');
  } finally {
    for (const cleanup of activeEnvCleanups) {
      try {
        await cleanup();
      } catch {
        // ignore cleanup errors
      }
    }
    restoreLlmEnv?.();
    restoreLlmEnv = null;
  }
}

main().catch((err) => {
  console.error('❌ 应用插件系统对抗测试失败：', err);
  process.exitCode = 1;
});
