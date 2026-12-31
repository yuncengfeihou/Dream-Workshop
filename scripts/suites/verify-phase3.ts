import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Hono } from 'hono';
import { resolveUiTheme, THEME_PRESETS } from '../../src/shared/themes.js';
import { buildWorldPackBundleFromTemplate } from '../../src/shared/worldpack-templates.js';
import type {
  LiveWorldState,
  PlayerPersona,
  SaveMeta,
  TurnRecord,
  WorldPackEntity,
  WorldPackMeta,
  WorldPackOpening,
} from '../../src/shared/types.js';
import { ENGINE_SETTINGS_PATH, PRESETS_DIR, PROJECT_ROOT, SAVES_DIR, UI_STATE_PATH, WORLDPACKS_DIR } from '../../src/server/config.js';
import { SaveStore } from '../../src/server/db/save-store.js';
import { getSaveMediaDir } from '../../src/server/db/save-media.js';
import { WorldPackStore } from '../../src/server/db/worldpack.js';
import { AftermathQueueManager } from '../../src/server/engine/aftermath-queue.js';
import { SaveMutationCoordinator } from '../../src/server/engine/orchestrator.js';
import { DEFAULT_NATIVE_PRESET_ID, PresetEngine } from '../../src/server/preset/preset-engine.js';
import { createAppContext } from '../../src/server/index.js';
import { loadLogSettings, queryLogs, updateLogSettings } from '../../src/server/logger.js';
import { dropUiStateForWorldPack } from '../../src/server/ui-state.js';

// M1-0a: independent pre-refactor inventory. Never derive expectations from app.routes.
const EXPECTED_API_ROUTES = [
  ['POST', '/api/logs/client'],
  ['GET', '/api/logs/settings'],
  ['PATCH', '/api/logs/settings'],
  ['POST', '/api/logs/settings/reset'],
  ['GET', '/api/logs/files'],
  ['GET', '/api/logs/stats'],
  ['GET', '/api/logs/tail'],
  ['GET', '/api/logs/export'],
  ['GET', '/api/logs/diagnostic'],
  ['DELETE', '/api/logs'],
  ['GET', '/api/health'],
  ['GET', '/api/settings'],
  ['PATCH', '/api/settings'],
  ['POST', '/api/settings/test-models'],
  ['GET', '/api/ui-state'],
  ['PUT', '/api/ui-state'],
  ['GET', '/api/assets/:scope/:file'],
  ['POST', '/api/assets/:scope'],
  ['DELETE', '/api/assets/:scope/:file'],
  ['GET', '/api/personas'],
  ['POST', '/api/personas'],
  ['PUT', '/api/personas/:id'],
  ['DELETE', '/api/personas/:id'],
  ['GET', '/api/worldpacks/templates'],
  ['POST', '/api/worldpacks'],
  ['DELETE', '/api/worldpacks/:id'],
  ['GET', '/api/worldpacks/:id/export-json'],
  ['POST', '/api/worldpacks/import-json'],
  ['GET', '/api/worldpacks/:id/export'],
  ['POST', '/api/worldpacks/import'],
  ['GET', '/api/worldpacks'],
  ['GET', '/api/worldpacks/:id'],
  ['GET', '/api/worldpacks/:id/lint'],
  ['POST', '/api/worldpacks/:id/lint'],
  ['GET', '/api/worldpacks/:id/meta'],
  ['PATCH', '/api/worldpacks/:id/meta'],
  ['GET', '/api/worldpacks/:id/scenarios'],
  ['PUT', '/api/worldpacks/:id/scenarios/reorder'],
  ['POST', '/api/worldpacks/:id/scenarios'],
  ['POST', '/api/worldpacks/:id/scenarios/:scenarioId/clone'],
  ['PATCH', '/api/worldpacks/:id/scenarios/:scenarioId'],
  ['DELETE', '/api/worldpacks/:id/scenarios/:scenarioId'],
  ['GET', '/api/worldpacks/:id/scenarios/:scenarioId/initial-state'],
  ['GET', '/api/worldpacks/:id/entities'],
  ['PUT', '/api/worldpacks/:id/entities/reorder'],
  ['POST', '/api/worldpacks/:id/entities'],
  ['PUT', '/api/worldpacks/:id/entities/:entityId'],
  ['DELETE', '/api/worldpacks/:id/entities/:entityId'],
  ['GET', '/api/worldpacks/:id/relations'],
  ['POST', '/api/worldpacks/:id/relations'],
  ['PUT', '/api/worldpacks/:id/relations/:relationId'],
  ['DELETE', '/api/worldpacks/:id/relations/:relationId'],
  ['GET', '/api/worldpacks/:id/openings'],
  ['PUT', '/api/worldpacks/:id/openings/reorder'],
  ['POST', '/api/worldpacks/:id/openings'],
  ['PUT', '/api/worldpacks/:id/openings/:openingId'],
  ['DELETE', '/api/worldpacks/:id/openings/:openingId'],
  ['POST', '/api/worldpacks/:id/simulate'],
  ['GET', '/api/presets'],
  ['PUT', '/api/presets/:id/default'],
  ['POST', '/api/presets'],
  ['POST', '/api/presets/import'],
  ['GET', '/api/presets/:id'],
  ['POST', '/api/presets/:id/sync-builtin-modules'],
  ['GET', '/api/presets/:id/export'],
  ['PATCH', '/api/presets/:id'],
  ['DELETE', '/api/presets/:id'],
  ['GET', '/api/presets/:id/preview'],
  ['POST', '/api/presets/:id/modules'],
  ['POST', '/api/presets/:id/modules/reorder'],
  ['POST', '/api/presets/:id/modules/copy-from'],
  ['PATCH', '/api/presets/:id/modules/:moduleId'],
  ['DELETE', '/api/presets/:id/modules/:moduleId'],
  ['PATCH', '/api/presets/:id/spec'],
  ['GET', '/api/saves'],
  ['POST', '/api/saves'],
  ['GET', '/api/saves/:id'],
  ['GET', '/api/saves/:id/turns'],
  ['GET', '/api/saves/:id/tree'],
  ['GET', '/api/saves/:id/events'],
  ['GET', '/api/saves/:id/search'],
  ['GET', '/api/saves/:id/bookmarks'],
  ['GET', '/api/saves/:id/bookmarks/export'],
  ['POST', '/api/saves/:id/bookmarks'],
  ['PATCH', '/api/saves/:id/bookmarks/:bookmarkId'],
  ['DELETE', '/api/saves/:id/bookmarks/by-turn/:turnId'],
  ['DELETE', '/api/saves/:id/bookmarks/:bookmarkId'],
  ['GET', '/api/saves/:id/copilot/topics'],
  ['POST', '/api/saves/:id/copilot/topics'],
  ['PATCH', '/api/saves/:id/copilot/topics/:topicId'],
  ['DELETE', '/api/saves/:id/copilot/topics/:topicId'],
  ['DELETE', '/api/saves/:id/copilot/topics/:topicId/messages'],
  ['GET', '/api/saves/:id/copilot/topics/:topicId/messages'],
  ['DELETE', '/api/saves/:id/copilot/messages/:messageId'],
  ['POST', '/api/saves/:id/copilot/chat'],
  ['POST', '/api/saves/:id/copilot/messages/:messageId/retry'],
  ['POST', '/api/saves/:id/copilot/messages/:messageId/edit-resend'],
  ['GET', '/api/saves/:id/ui-state'],
  ['PATCH', '/api/saves/:id/ui-state'],
  ['PATCH', '/api/saves/:id'],
  ['PATCH', '/api/saves/:id/opening'],
  ['DELETE', '/api/saves/:id'],
  ['GET', '/api/saves/:id/memories'],
  ['PATCH', '/api/saves/:id/memories/:memoryId'],
  ['DELETE', '/api/saves/:id/memories/:memoryId'],
  ['POST', '/api/saves/:id/open-loops'],
  ['PATCH', '/api/saves/:id/open-loops/:loopId'],
  ['GET', '/api/saves/:id/inspect/list'],
  ['POST', '/api/saves/:id/preset'],
  ['DELETE', '/api/saves/:id/turns/:turnId'],
  ['POST', '/api/saves/:id/fork'],
  ['GET', '/api/saves/:id/turns/:turnId/inspect'],
  ['GET', '/api/saves/:id/aftermath-status'],
  ['PATCH', '/api/saves/:id/turns/:turnId'],
  ['POST', '/api/saves/:id/turns/:turnId/resync-aftermath'],
  ['PATCH', '/api/saves/:id/volumes/:volumeId'],
  ['POST', '/api/saves/:id/volumes/:volumeId/rebuild'],
  ['GET', '/api/saves/:id/export'],
  ['GET', '/api/saves/:id/backup'],
  ['POST', '/api/saves/import'],
  ['POST', '/api/saves/:id/manual-event'],
  ['POST', '/api/saves/:id/director-sparks'],
  ['POST', '/api/saves/:id/state-events'],
  ['POST', '/api/saves/:id/promote-entity'],
  ['GET', '/api/canon/search'],
  ['PATCH', '/api/saves/:id/events/:eventId'],
  ['POST', '/api/saves/:id/turns/stream'],
  ['POST', '/api/saves/:id/regenerate/stream'],
  ['POST', '/api/saves/:id/turns/:turnId/repair'],
  // v0.16 应用插件系统（+18，总 142；后续预设默认与词条重排 +2 路由，总计 144）
  ['GET', '/api/events/stream'],
  ['GET', '/api/plugins'],
  ['POST', '/api/plugins/rescan'],
  ['POST', '/api/plugins/host/restart'],
  ['POST', '/api/plugins/:pluginId/enable'],
  ['POST', '/api/plugins/:pluginId/disable'],
  ['POST', '/api/plugins/:pluginId/reload'],
  ['PUT', '/api/plugins/:pluginId/settings'],
  ['POST', '/api/plugins/:pluginId/actions/:actionName'],
  ['GET', '/api/plugins/:pluginId/client'],
  ['GET', '/api/plugins/:pluginId/client-asset'],
  ['GET', '/api/saves/:id/attachments'],
  ['DELETE', '/api/saves/:id/attachments/:attachmentId'],
  ['GET', '/api/saves/:id/media/:file'],
  ['GET', '/api/saves/:id/plugin-states'],
  ['POST', '/api/saves/:id/plugins/:pluginId/state-ops'],
  ['GET', '/api/saves/:id/plugins/:pluginId/kv'],
  ['PUT', '/api/saves/:id/plugins/:pluginId/kv/:key'],
  ['GET', '/api/auth/session'],
  ['POST', '/api/auth/session'],
  ['DELETE', '/api/auth/session'],
] as const satisfies ReadonlyArray<readonly [string, string]>;

function assertRouteInventory(app: Hono): void {
  assert.equal(EXPECTED_API_ROUTES.length, 150, '静态预期表必须固定为 150 条');
  const expectedKeys = EXPECTED_API_ROUTES.map(([method, routePath]) => `${method} ${routePath}`);
  assert.equal(new Set(expectedKeys).size, expectedKeys.length, '静态预期表自身不得重复');
  const businessRoutes = app.routes.filter(
    (route) => route.method !== 'ALL' && route.path.startsWith('/api/') && !route.path.includes('*'),
  );
  assert.equal(businessRoutes.length, 150, 'Hono 业务路由总数必须严格等于 150');
  const actualKeys = businessRoutes.map((route) => `${route.method} ${route.path}`);
  assert.equal(new Set(actualKeys).size, 150, 'Hono 业务路由不得重复');
  const expectedCounts = new Map<string, number>();
  const actualCounts = new Map<string, number>();
  for (const key of expectedKeys) expectedCounts.set(key, (expectedCounts.get(key) || 0) + 1);
  for (const key of actualKeys) actualCounts.set(key, (actualCounts.get(key) || 0) + 1);
  const missing = expectedKeys.filter((key) => !actualCounts.has(key));
  const extra = actualKeys.filter((key) => !expectedCounts.has(key));
  assert.deepEqual(missing, [], `缺失业务路由：${missing.join(', ')}`);
  assert.deepEqual(extra, [], `多出业务路由：${extra.join(', ')}`);
  for (const key of expectedKeys) {
    assert.equal(actualCounts.get(key), expectedCounts.get(key), `路由出现次数不一致：${key}`);
  }

  const routeIndex = (method: string, routePath: string): number =>
    app.routes.findIndex((route) => route.method === method && route.path === routePath);
  assert.ok(
    routeIndex('PUT', '/api/worldpacks/:id/openings/reorder') < routeIndex('PUT', '/api/worldpacks/:id/openings/:openingId'),
    '开场 reorder 必须注册在单条开场编辑之前',
  );
  assert.ok(
    routeIndex('PUT', '/api/worldpacks/:id/scenarios/reorder') <
      routeIndex('PATCH', '/api/worldpacks/:id/scenarios/:scenarioId'),
    'v0.17: /scenarios/reorder 必须注册在 /scenarios/:scenarioId 之前',
  );
  assert.ok(
    routeIndex('POST', '/api/plugins/rescan') < routeIndex('POST', '/api/plugins/:pluginId/enable'),
    'v0.16: /api/plugins/rescan 必须注册在 /:pluginId/* 之前',
  );
  assert.ok(
    routeIndex('POST', '/api/plugins/host/restart') < routeIndex('POST', '/api/plugins/:pluginId/enable'),
    'v0.16: /api/plugins/host/restart 必须注册在 /:pluginId/* 之前',
  );
  const staticFallbacks = app.routes.filter(
    (route) => route.method === 'ALL' && !route.path.startsWith('/api/') && route.path.includes('*'),
  );
  for (const fallback of staticFallbacks) {
    const fallbackIndex = app.routes.indexOf(fallback);
    assert.ok(
      app.routes.slice(fallbackIndex + 1).every((route) => !route.path.startsWith('/api/')),
      `静态托管兜底必须位于全部 API 路由之后：${fallback.path}`,
    );
  }
}

const M1_TEST_TOKEN = 'm1-route-baseline-token';

async function requestJson<T>(
  app: Hono,
  routePath: string,
  init: RequestInit = {},
  authenticated = true,
): Promise<{ response: Response; body: T }> {
  const response = await app.request(`http://localhost${routePath}`, {
    ...init,
    headers: {
      ...(init.body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(authenticated ? { authorization: `Bearer ${M1_TEST_TOKEN}` } : {}),
      ...(init.headers || {}),
    },
  });
  return { response, body: (await response.json()) as T };
}

function createIsolatedFixture(root: string, name: string) {
  const directories = {
    savesDir: path.join(root, name, 'saves'),
    worldPacksDir: path.join(root, name, 'worldpacks'),
    presetsDir: path.join(root, name, 'presets'),
    assetsDir: path.join(root, name, 'assets'),
    tmpDir: path.join(root, name, 'tmp'),
    personasPath: path.join(root, name, 'personas.json'),
  };
  for (const [key, directory] of Object.entries(directories)) {
    if (key === 'personasPath') continue;
    fs.mkdirSync(directory, { recursive: true });
  }
  const worldPackId = 'shared_worldpack';
  const presetId = DEFAULT_NATIVE_PRESET_ID;
  const saveId = 'shared_save';
  const bundle = buildWorldPackBundleFromTemplate({
    templateId: 'blank',
    id: worldPackId,
    title: `${name} worldpack`,
    protagonistName: `${name} protagonist`,
  });
  bundle.scenarios[0].initialState.world.location = `${name} location`;
  bundle.openings.push({
    scenarioId: bundle.scenarios[0].id,
    id: 'opening_second',
    title: `${name} second opening`,
    description: 'M1 isolation fixture',
    content: `${name} second opening prose`,
  });
  const worldPackStore = new WorldPackStore(path.join(directories.worldPacksDir, `${worldPackId}.worldpack.sqlite`));
  try {
    worldPackStore.writeBundle(bundle);
  } finally {
    worldPackStore.close();
  }
  const presetEngine = new PresetEngine(directories.presetsDir);
  const preset = presetEngine.ensureDefaultPreset();
  presetEngine.save({ ...preset, name: `${name} preset`, description: `${name} preset description` });
  const saveStore = new SaveStore(path.join(directories.savesDir, `${saveId}.sqlite`));
  try {
    saveStore.initNewSave({
      id: saveId,
      title: `${name} save`,
      worldPackId,
      presetId,
      openingId: bundle.openings[0].id,
      openingProse: bundle.openings[0].content,
      initialState: bundle.scenarios[0].initialState,
    });
  } finally {
    saveStore.close();
  }
  fs.writeFileSync(path.join(directories.assetsDir, `${name}.marker`), name);
  fs.writeFileSync(path.join(directories.tmpDir, `${name}.marker`), name);
  const aftermathQueue = new AftermathQueueManager();
  const coordinator = new SaveMutationCoordinator();
  const ctx = createAppContext({
    ...directories,
    aftermathQueue,
    coordinator,
    skipProcessHooks: true,
  });
  return { ctx, ...directories, worldPackId, presetId, saveId, bundle, aftermathQueue, coordinator };
}

async function verifyM1RouteBaseline(): Promise<void> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dreamforge-m1-0-'));
  const previousToken = process.env.DF_ACCESS_TOKEN;
  process.env.DF_ACCESS_TOKEN = M1_TEST_TOKEN;
  let fixtureA: ReturnType<typeof createIsolatedFixture> | undefined;
  let fixtureB: ReturnType<typeof createIsolatedFixture> | undefined;
  let releaseTask: (() => void) | undefined;
  let pendingTask: Promise<unknown> | undefined;
  try {
    fixtureA = createIsolatedFixture(root, 'instance_a');
    fixtureB = createIsolatedFixture(root, 'instance_b');
    const { ctx: ctxA, worldPackId, saveId, presetId } = fixtureA;
    const { ctx: ctxB } = fixtureB;
    assertRouteInventory(ctxA.app);
    assertRouteInventory(ctxB.app);

    const templates = await requestJson<{ templates: unknown[] }>(ctxA.app, '/api/worldpacks/templates');
    assert.equal(templates.response.status, 200);
    assert.ok(Array.isArray(templates.body.templates) && templates.body.templates.length > 0);
    const detail = await requestJson<{ meta: WorldPackMeta }>(ctxA.app, `/api/worldpacks/${worldPackId}`);
    assert.equal(detail.response.status, 200);
    assert.equal(detail.body.meta.id, worldPackId, '静态 templates 路由不得遮蔽动态作品详情');
    const invalidJsonImport = await requestJson<{ error: string }>(ctxA.app, '/api/worldpacks/import-json', {
      method: 'POST',
      body: JSON.stringify({}),
    });
    assert.equal(invalidJsonImport.response.status, 400);
    assert.equal(typeof invalidJsonImport.body.error, 'string');
    const invalidNativeImport = await ctxA.app.request('http://localhost/api/worldpacks/import', {
      method: 'POST',
      headers: { authorization: `Bearer ${M1_TEST_TOKEN}` },
      body: new FormData(),
    });
    assert.equal(invalidNativeImport.status, 400);
    assert.equal(typeof ((await invalidNativeImport.json()) as { error?: unknown }).error, 'string');

    const beforeReorder = await requestJson<{ openings: WorldPackOpening[] }>(
      ctxA.app,
      `/api/worldpacks/${worldPackId}/openings`,
    );
    assert.equal(beforeReorder.body.openings.length, 2);
    const originalIds = beforeReorder.body.openings.map((opening) => opening.id);
    const reorderedIds = [...originalIds].reverse();
    const reordered = await requestJson<{ openings: WorldPackOpening[] }>(
      ctxA.app,
      `/api/worldpacks/${worldPackId}/openings/reorder`,
      { method: 'PUT', body: JSON.stringify({ orderedIds: reorderedIds }) },
    );
    assert.equal(reordered.response.status, 200);
    assert.deepEqual(reordered.body.openings.map((opening) => opening.id), reorderedIds);
    const editedOpeningId = reorderedIds[0];
    const editedOpening = reordered.body.openings[0];
    const edited = await requestJson<{ opening: WorldPackOpening }>(
      ctxA.app,
      `/api/worldpacks/${worldPackId}/openings/${editedOpeningId}`,
      {
        method: 'PUT',
        body: JSON.stringify({
          scenarioId: editedOpening.scenarioId,
          title: editedOpening.title,
          description: editedOpening.description,
          content: 'M1 edited opening prose',
        }),
      },
    );
    assert.equal(edited.response.status, 200);
    assert.equal(edited.body.opening.content, 'M1 edited opening prose');
    const afterEdit = await requestJson<{ openings: WorldPackOpening[] }>(
      ctxA.app,
      `/api/worldpacks/${worldPackId}/openings`,
    );
    assert.deepEqual(afterEdit.body.openings.map((opening) => opening.id), reorderedIds);
    assert.equal(afterEdit.body.openings[0].content, 'M1 edited opening prose');

    const preflight = await ctxA.app.request('http://localhost/api/worldpacks', {
      method: 'OPTIONS',
      headers: { origin: 'http://127.0.0.1:3799', 'access-control-request-method': 'GET' },
    });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('access-control-allow-origin'), 'http://127.0.0.1:3799');
    const unauthorized = await requestJson<{ error: string }>(ctxA.app, '/api/worldpacks', {}, false);
    assert.equal(unauthorized.response.status, 401);
    assert.equal(typeof unauthorized.body.error, 'string');
    const health = await requestJson<{ ok: boolean }>(ctxA.app, '/api/health', {}, false);
    assert.equal(health.response.status, 200);
    assert.equal(health.body.ok, true, '健康检查必须保留免鉴权例外');
    const onError = await requestJson<{ error: string }>(ctxA.app, '/api/worldpacks/missing_worldpack');
    assert.equal(onError.response.status, 404);
    assert.equal(typeof onError.body.error, 'string', 'onError 必须返回 JSON 错误');
    const notFound = await requestJson<{ error: string }>(ctxA.app, '/api/m1-unknown-route');
    assert.equal(notFound.response.status, 404);
    assert.match(notFound.body.error, /API route not found/);
    if (fs.existsSync(path.join(PROJECT_ROOT, 'dist', 'web', 'index.html'))) {
      const homepage = await ctxA.app.request('http://localhost/');
      assert.equal(homepage.status, 200, '构建后首页必须返回 200');
      assert.match(homepage.headers.get('content-type') || '', /text\/html/i);
      assert.match(await homepage.text(), /<html\b/i, '首页响应必须包含 HTML');
    }

    const assetDir = path.join(fixtureA.assetsDir, worldPackId);
    fs.mkdirSync(assetDir, { recursive: true });
    fs.writeFileSync(path.join(assetDir, 'shared.png'), Buffer.from('instance-a-asset'));
    const assetA = await ctxA.app.request(`http://localhost/api/assets/${worldPackId}/shared.png`, {
      headers: { authorization: `Bearer ${M1_TEST_TOKEN}` },
    });
    assert.equal(assetA.status, 200);
    assert.equal(await assetA.text(), 'instance-a-asset');
    const assetBBefore = await requestJson<{ error: string }>(ctxB.app, `/api/assets/${worldPackId}/shared.png`);
    assert.equal(assetBBefore.response.status, 404, '同名资产不得跨实例串线');

    // ==================== v0.15 全局面具库 CRUD、双实例隔离、头像保留与 JSON 版本拒收 ====================
    const emptyListA = await requestJson<{ personas: PlayerPersona[] }>(ctxA.app, '/api/personas');
    assert.equal(emptyListA.response.status, 200);
    assert.deepEqual(emptyListA.body.personas, []);
    const emptyListB = await requestJson<{ personas: PlayerPersona[] }>(ctxB.app, '/api/personas');
    assert.deepEqual(emptyListB.body.personas, []);
    const badPersonaName = await requestJson<{ error: string }>(ctxA.app, '/api/personas', {
      method: 'POST',
      body: JSON.stringify({ name: '   ' }),
    });
    assert.equal(badPersonaName.response.status, 400);
    const badPersonaAvatar = await requestJson<{ error: string }>(ctxA.app, '/api/personas', {
      method: 'POST',
      body: JSON.stringify({ name: '非法头像', avatarAsset: 'worldpacks/bad.png' }),
    });
    assert.equal(badPersonaAvatar.response.status, 400, '面具头像必须限定 personas 作用域');
    const avatarForm = new FormData();
    avatarForm.append(
      'file',
      new Blob([Buffer.from('v015-avatar-bytes')], { type: 'image/png' }),
      'v015-avatar.png',
    );
    const avatarUploadRes = await ctxA.app.request('http://localhost/api/assets/personas', {
      method: 'POST',
      headers: { authorization: `Bearer ${M1_TEST_TOKEN}` },
      body: avatarForm,
    });
    assert.equal(avatarUploadRes.status, 200, 'POST /api/assets/personas 头像上传必须成功');
    const avatarUpload = (await avatarUploadRes.json()) as { asset: { id: string } };
    assert.match(avatarUpload.asset.id, /^personas\//);
    const personaCreated = await requestJson<{ persona: PlayerPersona }>(ctxA.app, '/api/personas', {
      method: 'POST',
      body: JSON.stringify({ name: ' 旅人 ', profile: ' 来自远方 ', avatarAsset: avatarUpload.asset.id }),
    });
    assert.equal(personaCreated.response.status, 201);
    const personaId = personaCreated.body.persona.id;
    assert.equal(personaCreated.body.persona.name, '旅人');
    assert.equal(personaCreated.body.persona.profile, '来自远方');
    assert.equal(personaCreated.body.persona.avatarAsset, avatarUpload.asset.id);
    const listA = await requestJson<{ personas: PlayerPersona[] }>(ctxA.app, '/api/personas');
    assert.equal(listA.body.personas.length, 1);
    const listB = await requestJson<{ personas: PlayerPersona[] }>(ctxB.app, '/api/personas');
    assert.equal(listB.body.personas.length, 0, 'personasPath 必须同进程双实例严格隔离');
    assert.ok(fs.existsSync(fixtureA.personasPath));
    assert.equal(fs.existsSync(fixtureB.personasPath), false);

    const saveWithPersona = await requestJson<{ meta: SaveMeta; turns: TurnRecord[] }>(ctxA.app, '/api/saves', {
      method: 'POST',
      body: JSON.stringify({
        worldPackId,
        openingId: 'opening_1',
        persona: { mode: 'global_persona', personaId },
      }),
    });
    assert.equal(saveWithPersona.response.status, 200);
    const frozenSaveId = saveWithPersona.body.meta.id;
    assert.equal(saveWithPersona.body.meta.persona.source, 'global_persona');
    assert.equal(saveWithPersona.body.meta.persona.name, '旅人');
    assert.equal(saveWithPersona.body.meta.persona.avatarAsset, avatarUpload.asset.id);
    assert.equal(saveWithPersona.body.meta.persona.personaId, personaId);
    assert.equal(saveWithPersona.body.turns[0].proseText.includes('{{user}}'), false);

    const personaCleared = await requestJson<{ persona: PlayerPersona }>(ctxA.app, `/api/personas/${personaId}`, {
      method: 'PUT',
      body: JSON.stringify({ profile: '更新后的设定', avatarAsset: null }),
    });
    assert.equal(personaCleared.response.status, 200);
    assert.equal(personaCleared.body.persona.profile, '更新后的设定');
    assert.equal(Object.hasOwn(personaCleared.body.persona, 'avatarAsset'), false);
    const avatarPath = path.join(fixtureA.assetsDir, ...avatarUpload.asset.id.split('/'));
    assert.equal(fs.existsSync(avatarPath), true, '清空面具头像不得删除磁盘图片');
    const detailFrozen = await requestJson<{ meta: SaveMeta }>(ctxA.app, `/api/saves/${frozenSaveId}`);
    assert.equal(detailFrozen.body.meta.persona.avatarAsset, avatarUpload.asset.id, '旧档冻结头像不得随全局库修改而丢失');
    assert.equal(detailFrozen.body.meta.persona.profile, '来自远方', '修改全局面具不得改写旧档快照');
    const avatarGet = await ctxA.app.request(`http://localhost/api/assets/${avatarUpload.asset.id}`, {
      headers: { authorization: `Bearer ${M1_TEST_TOKEN}` },
    });
    assert.equal(avatarGet.status, 200, '旧档头像 URL 必须仍可正常读取');
    const badPersonaUpdate = await requestJson<{ error: string }>(ctxA.app, `/api/personas/${personaId}`, {
      method: 'PUT',
      body: JSON.stringify({ avatarAsset: 'personas/../evil.png' }),
    });
    assert.equal(badPersonaUpdate.response.status, 400);
    const malformedPersonaUpdate = await ctxA.app.request(`http://localhost/api/personas/${personaId}`, {
      method: 'PUT',
      headers: {
        authorization: `Bearer ${M1_TEST_TOKEN}`,
        'content-type': 'application/json',
      },
      body: 'not-valid-json',
    });
    assert.equal(malformedPersonaUpdate.status, 400, 'PUT /api/personas/:id 非法非 JSON 请求体必须返回 HTTP 400');
    const missingPersonaUpdate = await requestJson<{ error: string }>(ctxA.app, '/api/personas/persona_missing', {
      method: 'PUT',
      body: JSON.stringify({ name: '不存在' }),
    });
    assert.equal(missingPersonaUpdate.response.status, 404);
    const personaDeleted = await requestJson<{ ok: boolean }>(ctxA.app, `/api/personas/${personaId}`, {
      method: 'DELETE',
    });
    assert.equal(personaDeleted.response.status, 200);
    assert.equal(personaDeleted.body.ok, true);
    assert.equal(fs.existsSync(avatarPath), true, '删除面具不得删除磁盘头像文件');
    const detailAfterDelete = await requestJson<{ meta: SaveMeta }>(ctxA.app, `/api/saves/${frozenSaveId}`);
    assert.equal(detailAfterDelete.body.meta.persona.name, '旅人');
    assert.equal(detailAfterDelete.body.meta.persona.avatarAsset, avatarUpload.asset.id);
    const missingPersonaDelete = await requestJson<{ error: string }>(ctxA.app, `/api/personas/${personaId}`, {
      method: 'DELETE',
    });
    assert.equal(missingPersonaDelete.response.status, 404);

    await requestJson(ctxA.app, `/api/worldpacks/${worldPackId}/meta`, {
      method: 'PATCH',
      body: JSON.stringify({ title: 'Instance A changed worldpack' }),
    });
    await requestJson(ctxA.app, `/api/presets/${presetId}`, {
      method: 'PATCH',
      body: JSON.stringify({ description: 'Instance A changed preset' }),
    });
    await requestJson(ctxA.app, `/api/saves/${saveId}`, {
      method: 'PATCH',
      body: JSON.stringify({ title: 'Instance A changed save' }),
    });
    const bWorldPack = await requestJson<{ meta: WorldPackMeta }>(ctxB.app, `/api/worldpacks/${worldPackId}`);
    const bPreset = await requestJson<{ preset: { description: string } }>(ctxB.app, `/api/presets/${presetId}`);
    const bSave = await requestJson<{ meta: { title: string }; state: LiveWorldState }>(ctxB.app, `/api/saves/${saveId}`);
    assert.equal(bWorldPack.body.meta.title, 'instance_b worldpack');
    assert.equal(bPreset.body.preset.description, 'instance_b preset description');
    assert.equal(bSave.body.meta.title, 'instance_b save');
    assert.equal(bSave.body.state.world.location, 'instance_b location');
    assert.notEqual(fixtureA.worldPacksDir, fixtureB.worldPacksDir);
    assert.notEqual(fixtureA.presetsDir, fixtureB.presetsDir);
    assert.notEqual(fixtureA.savesDir, fixtureB.savesDir);
    assert.notEqual(fixtureA.assetsDir, fixtureB.assetsDir);
    assert.notEqual(fixtureA.tmpDir, fixtureB.tmpDir);

    pendingTask = fixtureA.aftermathQueue.enqueue({
      saveId,
      turnId: 'controlled_pending_turn',
      turnIndex: 1,
      proseVersion: 1,
      task: (signal) =>
        new Promise<void>((resolve) => {
          const finish = (): void => {
            signal.removeEventListener('abort', finish);
            resolve();
          };
          releaseTask = finish;
          signal.addEventListener('abort', finish, { once: true });
        }),
    });
    await Promise.resolve();
    const busyA = await requestJson<{ aftermathStatus: { busy: boolean } }>(ctxA.app, `/api/saves/${saveId}/aftermath-status`);
    assert.equal(busyA.body.aftermathStatus.busy, true, 'A 的受控未决任务必须可见');
    const busyB = await requestJson<{ aftermathStatus: { busy: boolean } }>(ctxB.app, `/api/saves/${saveId}/aftermath-status`);
    assert.equal(busyB.body.aftermathStatus.busy, false, 'B 不得看到 A 的同名存档队列');
    const writableB = await requestJson<{ meta: { title: string } }>(ctxB.app, `/api/saves/${saveId}`, {
      method: 'PATCH',
      body: JSON.stringify({ title: 'Instance B writable while A busy' }),
    });
    assert.equal(writableB.response.status, 200);
    assert.equal(writableB.body.meta.title, 'Instance B writable while A busy');

    let releaseLock: (() => void) | undefined;
    const lockedTask = fixtureA.coordinator.runExclusive(
      saveId,
      'm1_controlled_lock',
      undefined,
      () =>
        new Promise<void>((resolve) => {
          releaseLock = resolve;
        }),
    );
    try {
      await Promise.resolve();
      assert.equal(fixtureA.coordinator.isBusy(saveId), true, 'A 的受控协调器锁必须生效');
      assert.equal(fixtureB.coordinator.isBusy(saveId), false, 'B 不得看到 A 的同名存档锁');
      const writableDuringLock = await requestJson<{ meta: { title: string } }>(ctxB.app, `/api/saves/${saveId}`, {
        method: 'PATCH',
        body: JSON.stringify({ title: 'Instance B writable while A locked' }),
      });
      assert.equal(writableDuringLock.response.status, 200);
      assert.equal(writableDuringLock.body.meta.title, 'Instance B writable while A locked');
    } finally {
      releaseLock?.();
      await lockedTask;
    }

    ctxA.closeAll();
    const afterCloseWorldPack = await requestJson<{ meta: WorldPackMeta }>(ctxB.app, `/api/worldpacks/${worldPackId}`);
    const afterCloseSave = await requestJson<{ meta: { title: string } }>(ctxB.app, `/api/saves/${saveId}`);
    const afterClosePreset = await requestJson<{ preset: { description: string } }>(ctxB.app, `/api/presets/${presetId}`);
    assert.equal(afterCloseWorldPack.response.status, 200);
    assert.equal(afterCloseWorldPack.body.meta.title, 'instance_b worldpack');
    assert.equal(afterCloseSave.response.status, 200);
    assert.equal(afterCloseSave.body.meta.title, 'Instance B writable while A locked');
    assert.equal(afterClosePreset.response.status, 200);
    assert.equal(afterClosePreset.body.preset.description, 'instance_b preset description');

    releaseTask?.();
    releaseTask = undefined;
    assert.ok(pendingTask);
    await pendingTask;
    pendingTask = undefined;
    await fixtureA.aftermathQueue.waitForSaveIdle(saveId);
    console.log('✅ M1-0a/b：150 条独立静态路由基线、高风险真实命中与同进程双实例隔离全部通过！\n');
  } finally {
    releaseTask?.();
    if (pendingTask) await pendingTask;
    fixtureA?.ctx.closeAll();
    fixtureB?.ctx.closeAll();
    if (previousToken === undefined) delete process.env.DF_ACCESS_TOKEN;
    else process.env.DF_ACCESS_TOKEN = previousToken;
    fs.rmSync(root, { recursive: true, force: true });
  }
}

async function verifyR1Hardening(): Promise<void> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dreamforge-r1-'));
  const previousToken = process.env.DF_ACCESS_TOKEN;
  process.env.DF_ACCESS_TOKEN = M1_TEST_TOKEN;
  let fixture: ReturnType<typeof createIsolatedFixture> | undefined;
  try {
    fixture = createIsolatedFixture(root, 'r1_instance');
    const { ctx, worldPackId, saveId, presetId } = fixture;
    const app = ctx.app;
    const auth = (extra: Record<string, string> = {}): Record<string, string> => ({
      authorization: `Bearer ${M1_TEST_TOKEN}`,
      ...extra,
    });
    const jsonReq = (method: string, routePath: string, body?: unknown, extraHeaders: Record<string, string> = {}) =>
      app.request(`http://localhost${routePath}`, {
        method,
        headers: {
          ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
          ...auth(),
          ...extraHeaders,
        },
        ...(body !== undefined ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
      });

    // 1) 已删除的 3 条冗余路由必须 404
    const deletedGet = await app.request('http://localhost/api/settings/retrieval', { headers: auth() });
    assert.equal(deletedGet.status, 404, 'R1: GET /api/settings/retrieval 必须已删除并返回 404');
    const deletedPatch = await jsonReq('PATCH', '/api/settings/retrieval', {});
    assert.equal(deletedPatch.status, 404, 'R1: PATCH /api/settings/retrieval 必须已删除并返回 404');
    const deletedPutMeta = await jsonReq('PUT', `/api/worldpacks/${worldPackId}/meta`, { title: '旧入口' });
    assert.equal(deletedPutMeta.status, 404, 'R1: PUT /api/worldpacks/:id/meta 必须已删除并返回 404');

    // 2) 局域网无状态 Cookie 鉴权闭环 + Bearer 兼容
    const sessionAnon = await app.request('http://localhost/api/auth/session');
    assert.equal(sessionAnon.status, 200);
    assert.equal(sessionAnon.headers.get('cache-control'), 'no-store');
    const sessionAnonBody = (await sessionAnon.json()) as { authRequired: boolean; authenticated: boolean };
    assert.deepEqual(sessionAnonBody, { authRequired: true, authenticated: false }, 'R1: 未登录会话探测必须返回 authRequired=true/authenticated=false');

    const lockIp = '198.51.100.77';
    let wrongLast: Response | undefined;
    for (let attempt = 1; attempt <= 10; attempt += 1) {
      wrongLast = await app.request('http://localhost/api/auth/session', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': lockIp },
        body: JSON.stringify({ token: 'wrong-r1-token' }),
      });
      if (attempt < 10) {
        assert.equal(wrongLast.status, 401, `R1: 第 ${attempt} 次错口令必须 401`);
        const wrongBody = (await wrongLast.json()) as { code?: string };
        assert.equal(wrongBody.code, 'INVALID_ACCESS_TOKEN');
      }
    }
    assert.equal(wrongLast?.status, 429, 'R1: 连续第 10 次错口令必须触发 429 防爆破冷却');
    assert.equal(wrongLast?.headers.get('retry-after'), '60');
    const lockBody = (await wrongLast!.json()) as { code?: string; retryAfterSeconds?: number };
    assert.equal(lockBody.code, 'TOO_MANY_ATTEMPTS');
    assert.equal(lockBody.retryAfterSeconds, 60);
    const lockedCorrect = await app.request('http://localhost/api/auth/session', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': lockIp },
      body: JSON.stringify({ token: M1_TEST_TOKEN }),
    });
    assert.equal(lockedCorrect.status, 429, 'R1: 冷却期内同来源正确口令也必须 429');

    const loginRes = await app.request('http://localhost/api/auth/session', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '198.51.100.78' },
      body: JSON.stringify({ token: M1_TEST_TOKEN }),
    });
    assert.equal(loginRes.status, 200);
    const loginBody = (await loginRes.json()) as { ok: boolean; authRequired: boolean; authenticated: boolean };
    assert.deepEqual(loginBody, { ok: true, authRequired: true, authenticated: true });
    const loginSetCookie = loginRes.headers.get('set-cookie') || '';
    assert.match(loginSetCookie, /^df_session=[0-9a-f]{64};/, 'R1: 登录必须下发 HMAC 派生 df_session Cookie');
    assert.match(loginSetCookie, /HttpOnly/i, 'R1: df_session 必须带 HttpOnly');
    assert.match(loginSetCookie, /SameSite=Lax/i, 'R1: df_session 必须带 SameSite=Lax');
    assert.match(loginSetCookie, /Max-Age=2592000/i, 'R1: df_session 必须带 30 天 Max-Age');
    assert.equal(/;\s*Secure\b/i.test(loginSetCookie), false, 'R1: 局域网 HTTP 登录不得带 Secure');
    const cookie = loginSetCookie.split(';')[0];

    const httpsLoginRes = await app.request('http://localhost/api/auth/session', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-forwarded-for': '198.51.100.79',
        'x-forwarded-proto': 'https',
      },
      body: JSON.stringify({ token: M1_TEST_TOKEN }),
    });
    assert.equal(httpsLoginRes.status, 200);
    const httpsSetCookie = httpsLoginRes.headers.get('set-cookie') || '';
    assert.match(httpsSetCookie, /;\s*Secure\b/i, 'R1: HTTPS / x-forwarded-proto=https 登录必须带 Secure');

    const bearerSaves = await app.request('http://localhost/api/saves', { headers: auth() });
    assert.equal(bearerSaves.status, 200, 'R1: 原有 Authorization: Bearer 必须继续兼容');
    const sessionBearerRes = await app.request('http://localhost/api/auth/session', { headers: auth() });
    const sessionBearerBody = (await sessionBearerRes.json()) as { authenticated: boolean };
    assert.equal(sessionBearerBody.authenticated, true);
    const cookieSaves = await app.request('http://localhost/api/saves', { headers: { cookie } });
    assert.equal(cookieSaves.status, 200, 'R1: Cookie 访问受保护业务接口必须放行');
    const cookieSaveDetail = await app.request(`http://localhost/api/saves/${saveId}`, { headers: { cookie } });
    assert.equal(cookieSaveDetail.status, 200);

    const sseAbort = new AbortController();
    const sseRes = await app.request('http://localhost/api/events/stream', {
      headers: { cookie },
      signal: sseAbort.signal,
    });
    assert.equal(sseRes.status, 200, 'R1: Cookie 访问 /api/events/stream 必须放行');
    sseAbort.abort();
    await sseRes.body?.cancel().catch(() => undefined);

    const mediaDir = getSaveMediaDir(fixture.savesDir, saveId);
    const probeMediaFile = 'cookie_probe.png';
    const probeMediaBytes = Buffer.from('cookie-media-bytes');
    fs.mkdirSync(mediaDir, { recursive: true });
    fs.writeFileSync(path.join(mediaDir, probeMediaFile), probeMediaBytes);
    const probeStore = new SaveStore(path.join(fixture.savesDir, `${saveId}.sqlite`));
    try {
      const probeMeta = probeStore.getMeta();
      probeStore.upsertTurnAttachment({
        turnId: probeMeta.headTurnId,
        pluginId: 'r1_probe_plugin',
        slotKey: 'r1_cookie_media',
        kind: 'image',
        title: 'R1 Cookie 媒体',
        mimeType: 'image/png',
        mediaFile: probeMediaFile,
        mediaBytes: probeMediaBytes.byteLength,
      });
    } finally {
      probeStore.close();
    }
    const mediaCookieRes = await app.request(`http://localhost/api/saves/${saveId}/media/${probeMediaFile}`, {
      headers: { cookie },
    });
    assert.equal(mediaCookieRes.status, 200, 'R1: Cookie 访问媒体接口必须放行');
    assert.equal(Buffer.from(await mediaCookieRes.arrayBuffer()).toString('utf8'), 'cookie-media-bytes');
    const mediaAnonRes = await app.request(`http://localhost/api/saves/${saveId}/media/${probeMediaFile}`);
    assert.equal(mediaAnonRes.status, 401, 'R1: 未鉴权媒体访问必须 401');

    const pluginClientCookie = await app.request('http://localhost/api/plugins/r1_probe_plugin/client', {
      headers: { cookie },
    });
    assert.notEqual(pluginClientCookie.status, 401, 'R1: Cookie 访问 /api/plugins/:id/client 必须放行');
    const anonSseAbort = new AbortController();
    const anonSseRes = await app.request('http://localhost/api/events/stream', { signal: anonSseAbort.signal });
    anonSseAbort.abort();
    await anonSseRes.body?.cancel().catch(() => undefined);
    assert.equal(anonSseRes.status, 401, 'R1: 匿名访问 /api/events/stream 必须 401');
    const anonPluginClient = await app.request('http://localhost/api/plugins/r1_probe_plugin/client');
    assert.equal(anonPluginClient.status, 401, 'R1: 匿名访问 /api/plugins/:id/client 必须 401');

    // 2b) 双实例限流隔离：另一独立实例不被 lockIp 的 429 跨实例污染
    let fixtureIsolatedAuth: ReturnType<typeof createIsolatedFixture> | undefined;
    try {
      fixtureIsolatedAuth = createIsolatedFixture(root, 'r1_auth_isolated_b');
      const otherLogin = await fixtureIsolatedAuth.ctx.app.request('http://localhost/api/auth/session', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': lockIp },
        body: JSON.stringify({ token: M1_TEST_TOKEN }),
      });
      assert.equal(otherLogin.status, 200, 'R1: 限流 Map 必须按实例隔离，不得跨实例误锁');
    } finally {
      fixtureIsolatedAuth?.ctx.closeAll();
    }

    // 2c) 未配置 DF_ACCESS_TOKEN 模式：authRequired=false / authenticated=true 且 POST 不种 Cookie
    const noAuthApp = createAppContext({
      savesDir: path.join(root, 'noauth', 'saves'),
      worldPacksDir: path.join(root, 'noauth', 'worldpacks'),
      presetsDir: path.join(root, 'noauth', 'presets'),
      assetsDir: path.join(root, 'noauth', 'assets'),
      tmpDir: path.join(root, 'noauth', 'tmp'),
      personasPath: path.join(root, 'noauth', 'personas.json'),
      skipProcessHooks: true,
      accessToken: '',
    });
    try {
      const noAuthSession = await noAuthApp.app.request('http://localhost/api/auth/session');
      assert.equal(noAuthSession.status, 200);
      assert.deepEqual(await noAuthSession.json(), { authRequired: false, authenticated: true });
      const noAuthPost = await noAuthApp.app.request('http://localhost/api/auth/session', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token: 'anything' }),
      });
      assert.equal(noAuthPost.status, 200);
      assert.deepEqual(await noAuthPost.json(), { ok: true, authRequired: false, authenticated: true });
      assert.equal(noAuthPost.headers.get('set-cookie'), null, 'R1: 未配置口令时 POST /api/auth/session 不得种 Cookie');
    } finally {
      await noAuthApp.closeAll();
    }

    // 2d) verbose 日志模式下 /api/auth/session 严禁采集 reqBody（防止短口令/符号口令明文落盘）
    const logSettingsPath = path.join(PROJECT_ROOT, 'data', 'log-settings.json');
    const hadLogSettings = fs.existsSync(logSettingsPath);
    const prevLogSettingsRaw = hadLogSettings ? fs.readFileSync(logSettingsPath, 'utf8') : '';
    const secretProbeToken = 's!t@9';
    const verboseStartedAt = Date.now() - 10;
    try {
      updateLogSettings({ verbosity: 'verbose', level: 'info' });
      const verboseAuthRes = await app.request('http://localhost/api/auth/session', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '198.51.100.88' },
        body: JSON.stringify({ token: secretProbeToken }),
      });
      assert.equal(verboseAuthRes.status, 401);
      const authLogs = queryLogs({
        lines: 20,
        src: 'server',
        category: 'http',
        since: verboseStartedAt,
      }).entries.filter((e) => e.msg.includes('/api/auth/session'));
      assert.ok(authLogs.length > 0, 'R1: verbose 校验应检索到 /api/auth/session 请求日志');
      for (const entry of authLogs) {
        const serialized = JSON.stringify(entry);
        assert.equal(serialized.includes(secretProbeToken), false, 'R1: verbose 日志严禁落盘访问口令明文');
        assert.equal(
          (entry.data as Record<string, unknown> | undefined)?.reqBody,
          undefined,
          'R1: /api/auth/* 请求日志严禁包含 reqBody',
        );
      }
    } finally {
      if (hadLogSettings) fs.writeFileSync(logSettingsPath, prevLogSettingsRaw, 'utf8');
      else if (fs.existsSync(logSettingsPath)) fs.unlinkSync(logSettingsPath);
      loadLogSettings();
    }

    const logoutRes = await app.request('http://localhost/api/auth/session', {
      method: 'DELETE',
      headers: { cookie },
    });
    assert.equal(logoutRes.status, 200);
    const clearSetCookie = logoutRes.headers.get('set-cookie') || '';
    assert.match(clearSetCookie, /df_session=;/, 'R1: 退出登录必须清除 df_session Cookie');
    assert.match(clearSetCookie, /Max-Age=0/i, 'R1: 退出登录 Cookie 必须立即过期');
    const afterLogoutNoCookie = await app.request('http://localhost/api/saves');
    assert.equal(afterLogoutNoCookie.status, 401, 'R1: 退出后无 Cookie 请求必须 401');
    const emptyCookieRes = await app.request('http://localhost/api/saves', {
      headers: { cookie: 'df_session=' },
    });
    assert.equal(emptyCookieRes.status, 401, 'R1: 空 df_session Cookie 必须 401');

    // 3) POST /api/saves 缺失 presetId 404 + 强删绑定预设后的 resolvedPresetId / presetFallback
    const missingPresetSave = await jsonReq('POST', '/api/saves', {
      worldPackId,
      openingId: 'opening_1',
      presetId: 'r1_missing_preset',
    });
    assert.equal(missingPresetSave.status, 404, 'R1: POST /api/saves 不存在 presetId 必须 404');
    const missingPresetBody = (await missingPresetSave.json()) as { error: string };
    assert.match(missingPresetBody.error, /Preset not found/i);

    const patchSaveMissingPreset = await jsonReq('PATCH', `/api/saves/${saveId}`, { presetId: 'r1_missing_patch_preset' });
    assert.equal(patchSaveMissingPreset.status, 404, 'R1: PATCH /api/saves/:id 不存在 presetId 必须 404');

    const customPresetRes = await jsonReq('POST', '/api/presets', { name: `R1 强删预设 ${Date.now()}` });
    assert.equal(customPresetRes.status, 201);
    const customPreset = ((await customPresetRes.json()) as { preset: { id: string } }).preset;
    const boundSaveRes = await jsonReq('POST', '/api/saves', {
      worldPackId,
      openingId: 'opening_1',
      presetId: customPreset.id,
      title: 'R1 强删绑定预设存档',
    });
    assert.equal(boundSaveRes.status, 200);
    const boundSaveId = ((await boundSaveRes.json()) as { meta: { id: string } }).meta.id;
    const forceDeletePreset = await jsonReq('DELETE', `/api/presets/${customPreset.id}?force=true`);
    assert.equal(forceDeletePreset.status, 200, 'R1: force 强删绑定预设必须成功');
    const fallbackDetail = await jsonReq('GET', `/api/saves/${boundSaveId}`);
    assert.equal(fallbackDetail.status, 200);
    const fallbackBody = (await fallbackDetail.json()) as {
      resolvedPresetId?: string | null;
      presetFallback?: { missingPresetId: string; resolvedPresetId: string; resolvedPresetName: string };
    };
    assert.ok(fallbackBody.resolvedPresetId, 'R1: 强删绑定预设后 GET /api/saves/:id 必须返回有效 resolvedPresetId');
    assert.equal(fallbackBody.presetFallback?.missingPresetId, customPreset.id);
    assert.equal(fallbackBody.presetFallback?.resolvedPresetId, fallbackBody.resolvedPresetId);
    assert.ok(fallbackBody.presetFallback?.resolvedPresetName);

    // 4) GET /api/saves 损坏存档可观测性
    const corruptPath = path.join(fixture.savesDir, 'corrupt_r1_probe.sqlite');
    fs.writeFileSync(corruptPath, Buffer.from('not a valid sqlite database file'));
    try {
      const listRes = await app.request('http://localhost/api/saves', { headers: auth() });
      assert.equal(listRes.status, 200, 'R1: 存在损坏存档时 GET /api/saves 不得崩溃');
      const listBody = (await listRes.json()) as {
        saves: Array<{ id: string }>;
        unreadableSaves: Array<{ id: string; reason: string }>;
      };
      assert.ok(Array.isArray(listBody.unreadableSaves), 'R1: GET /api/saves 必须恒返回 unreadableSaves 数组');
      assert.ok(
        listBody.unreadableSaves.some((entry) => entry.id === 'corrupt_r1_probe' && typeof entry.reason === 'string'),
        'R1: 损坏存档必须进入 unreadableSaves 并附 reason',
      );
      assert.ok(listBody.saves.some((entry) => entry.id === saveId), 'R1: 正常存档仍须返回');
    } finally {
      for (const suffix of ['', '-wal', '-shm']) fs.rmSync(`${corruptPath}${suffix}`, { force: true });
    }

    // 5) 严格 Zod 校验（结构化 400）
    const assertStructured400 = async (label: string, resPromise: Response | Promise<Response>): Promise<void> => {
      const res = await resPromise;
      assert.equal(res.status, 400, `R1: ${label} 必须返回 400`);
      const body = (await res.json()) as { error?: unknown; issues?: unknown };
      assert.equal(typeof body.error, 'string', `R1: ${label} 必须含 error`);
      assert.ok(Array.isArray(body.issues) && body.issues.length > 0, `R1: ${label} 必须含 issues 数组`);
    };
    await assertStructured400(
      'POST /api/saves/:id/open-loops 未知字段',
      jsonReq('POST', `/api/saves/${saveId}/open-loops`, { title: '合法标题', unknownField: 1 }),
    );
    await assertStructured400(
      'PATCH /api/saves/:id/open-loops/:loopId 非法 title 类型',
      jsonReq('PATCH', `/api/saves/${saveId}/open-loops/loop_r1_missing`, { title: 123 }),
    );
    await assertStructured400(
      'PATCH /api/saves/:id/memories/:memoryId 非法 summary 类型',
      jsonReq('PATCH', `/api/saves/${saveId}/memories/mem_r1_missing`, { summary: 123 }),
    );
    await assertStructured400(
      'POST /api/saves/:id/promote-entity 未知字段',
      jsonReq('POST', `/api/saves/${saveId}/promote-entity`, {
        targetType: 'character',
        name: '测试角色',
        unknownField: true,
      }),
    );
    await assertStructured400(
      'PATCH /api/saves/:id 非法 title 类型',
      jsonReq('PATCH', `/api/saves/${saveId}`, { title: 123 }),
    );
    await assertStructured400(
      'PATCH /api/settings 非法 routerProvider 枚举',
      jsonReq('PATCH', '/api/settings', { retrieval: { routerProvider: 'bad' } }),
    );
    await assertStructured400(
      'PATCH /api/settings 非法 models.writer 字段',
      jsonReq('PATCH', '/api/settings', { models: { writer: { unknownModelField: true } } }),
    );
    const badChannelRes = await jsonReq('PATCH', '/api/settings', {
      models: { logic: { contextWindowTokens: 8192 } },
    });
    assert.equal(badChannelRes.status, 400, 'R1: contextWindowTokens 仅限 writer 通道');
    const badChannelBody = (await badChannelRes.json()) as { error: string };
    assert.match(badChannelBody.error, /writer/);

    // 6) 畸形 JSON 统一 400
    const malformedRoutes: Array<[string, string]> = [
      ['POST', '/api/saves'],
      ['PATCH', `/api/saves/${saveId}`],
      ['POST', `/api/saves/${saveId}/preset`],
      ['PATCH', `/api/saves/${saveId}/memories/mem_probe`],
      ['POST', `/api/saves/${saveId}/open-loops`],
      ['PATCH', `/api/saves/${saveId}/open-loops/loop_probe`],
      ['POST', `/api/saves/${saveId}/promote-entity`],
      ['PATCH', `/api/saves/${saveId}/turns/turn_probe`],
      ['POST', `/api/saves/${saveId}/manual-event`],
      ['PATCH', `/api/saves/${saveId}/events/ev_probe`],
      ['PATCH', '/api/settings'],
    ];
    for (const [method, routePath] of malformedRoutes) {
      const res = await jsonReq(method, routePath, '{');
      assert.equal(res.status, 400, `R1: ${method} ${routePath} 畸形 JSON 必须返回 400`);
      const body = (await res.json()) as { error: string };
      assert.equal(body.error, '请求体不是合法的 JSON 格式', `R1: ${method} ${routePath} 必须返回统一 JSON 格式错误`);
    }

    // 6b) 合法 JSON null 与非字符串参数必须 400（不得退化为 TypeError 500）
    const nullTurnPatch = await jsonReq('PATCH', `/api/saves/${saveId}/turns/turn_probe`, 'null');
    assert.equal(nullTurnPatch.status, 400, 'R1: PATCH turn 收到 null 必须 400');
    const nullManualEvent = await jsonReq('POST', `/api/saves/${saveId}/manual-event`, 'null');
    assert.equal(nullManualEvent.status, 400, 'R1: POST manual-event 收到 null 必须 400');
    const badManualEvent = await jsonReq('POST', `/api/saves/${saveId}/manual-event`, { instruction: 123 });
    assert.equal(badManualEvent.status, 400, 'R1: POST manual-event 非字符串 instruction 必须 400');
    const badCreateSavePreset = await jsonReq('POST', '/api/saves', { worldPackId, presetId: 123 });
    assert.equal(badCreateSavePreset.status, 400, 'R1: POST /api/saves 非字符串 presetId 必须 400');

    // 7) PATCH events 404 不递增 contentRevision + 空对象 400
    const beforeEventsDetail = await jsonReq('GET', `/api/saves/${saveId}`);
    const beforeRevision = ((await beforeEventsDetail.json()) as { meta: { contentRevision: number } }).meta.contentRevision;
    const missingEventRes = await jsonReq('PATCH', `/api/saves/${saveId}/events/event_r1_missing`, { enabled: false });
    assert.equal(missingEventRes.status, 404, 'R1: PATCH 不存在事件必须 404');
    const afterMissingEventDetail = await jsonReq('GET', `/api/saves/${saveId}`);
    const afterMissingRevision = ((await afterMissingEventDetail.json()) as { meta: { contentRevision: number } }).meta.contentRevision;
    assert.equal(afterMissingRevision, beforeRevision, 'R1: 事件不存在 404 绝不能递增 contentRevision');
    await assertStructured400(
      'PATCH /api/saves/:id/events/:eventId 空对象',
      jsonReq('PATCH', `/api/saves/${saveId}/events/event_r1_missing`, {}),
    );

    // 8) 预设模块 reorder / copy-from / delete 语义
    await assertStructured400(
      'POST /api/presets/:id/modules/reorder 空数组',
      jsonReq('POST', `/api/presets/${presetId}/modules/reorder`, { orderedModuleIds: [] }),
    );
    const copyMissingTarget = await jsonReq('POST', '/api/presets/r1_missing_target/modules/copy-from', {
      sourcePresetId: presetId,
      moduleIds: ['x'],
    });
    assert.equal(copyMissingTarget.status, 404, 'R1: copy-from 目标预设不存在必须 404');
    const copyMissingSource = await jsonReq('POST', `/api/presets/${presetId}/modules/copy-from`, {
      sourcePresetId: 'r1_missing_source',
      moduleIds: ['x'],
    });
    assert.equal(copyMissingSource.status, 404, 'R1: copy-from 源预设不存在必须 404');
    const deleteMissingModule = await jsonReq('DELETE', `/api/presets/${presetId}/modules/module_r1_missing`);
    assert.equal(deleteMissingModule.status, 404, 'R1: DELETE 不存在模块必须 404');

    // 9) 仅剩 1 条开场白时删不存在 ID 必须 404 而非 400
    const openingsRes = await jsonReq('GET', `/api/worldpacks/${worldPackId}/openings`);
    const openingsBody = (await openingsRes.json()) as { openings: Array<{ id: string }> };
    assert.ok(openingsBody.openings.length >= 2);
    const deleteOneOpening = await jsonReq(
      'DELETE',
      `/api/worldpacks/${worldPackId}/openings/${openingsBody.openings[openingsBody.openings.length - 1].id}`,
    );
    assert.equal(deleteOneOpening.status, 200);
    const deleteMissingLastOpening = await jsonReq(
      'DELETE',
      `/api/worldpacks/${worldPackId}/openings/opening_r1_missing`,
    );
    assert.equal(deleteMissingLastOpening.status, 404, 'R1: 仅剩 1 条开场白时删不存在 ID 必须 404');
    const deleteMissingLastBody = (await deleteMissingLastOpening.json()) as { error: string };
    assert.match(deleteMissingLastBody.error, /Opening not found/);

    // 10) 词条创建/编辑/JSON 导入仅认 activationPolicy，输出不得含 constant
    const createAlwaysRes = await jsonReq('POST', `/api/worldpacks/${worldPackId}/entities`, {
      id: 'r1_ent_always',
      comment: 'R1 常驻词条',
      category: 'item',
      entityScope: 'single',
      minPhase: 1,
      maxPhase: null,
      mvuNames: [],
      aliases: [],
      keywords: [],
      card: '常驻摘要',
      content: '常驻正文',
      activationPolicy: 'always',
      priority: 50,
    });
    assert.equal(createAlwaysRes.status, 201);
    const createdAlways = ((await createAlwaysRes.json()) as { entity: Record<string, unknown> }).entity;
    assert.equal(createdAlways.activationPolicy, 'always');
    assert.equal(Object.hasOwn(createdAlways, 'constant'), false, 'R1: 创建词条输出不得含 constant');

    const createLegacyConstantRes = await jsonReq('POST', `/api/worldpacks/${worldPackId}/entities`, {
      id: 'r1_ent_legacy_constant',
      comment: 'R1 旧 constant 字段词条',
      category: 'item',
      entityScope: 'single',
      minPhase: 1,
      maxPhase: null,
      mvuNames: [],
      aliases: [],
      keywords: [],
      card: '旧字段摘要',
      content: '旧字段正文',
      constant: true,
      priority: 40,
    });
    assert.equal(createLegacyConstantRes.status, 201);
    const createdLegacy = ((await createLegacyConstantRes.json()) as { entity: Record<string, unknown> }).entity;
    assert.equal(createdLegacy.activationPolicy, 'semantic', 'R1: 旧 constant 字段不得被识别为常驻');
    assert.equal(Object.hasOwn(createdLegacy, 'constant'), false);

    const editEntityRes = await jsonReq('PUT', `/api/worldpacks/${worldPackId}/entities/r1_ent_always`, {
      activationPolicy: 'semantic',
      content: '更新后的正文',
    });
    assert.equal(editEntityRes.status, 200);
    const editedEntity = ((await editEntityRes.json()) as { entity: Record<string, unknown> }).entity;
    assert.equal(editedEntity.activationPolicy, 'semantic');
    assert.equal(Object.hasOwn(editedEntity, 'constant'), false, 'R1: 编辑词条输出不得含 constant');

    const entitiesRes = await jsonReq('GET', `/api/worldpacks/${worldPackId}/entities`);
    const entitiesBody = (await entitiesRes.json()) as { entities: Array<Record<string, unknown>> };
    assert.ok(entitiesBody.entities.length >= 2);
    assert.ok(
      entitiesBody.entities.every((entity) => !Object.hasOwn(entity, 'constant')),
      'R1: 词条列表输出不得含 constant',
    );

    const exportJsonRes = await app.request(`http://localhost/api/worldpacks/${worldPackId}/export-json`, {
      headers: auth(),
    });
    assert.equal(exportJsonRes.status, 200);
    const exported = (await exportJsonRes.json()) as {
      meta: Record<string, unknown>;
      entities: Array<Record<string, unknown>>;
    };
    const importedId = `${worldPackId}_r1_import`;
    const importPayload = {
      ...exported,
      meta: {
        ...exported.meta,
        id: importedId,
        title: 'R1 导入测试作品',
      },
      entities: [
        ...exported.entities.filter((entity) => entity.id !== 'r1_ent_always' && entity.id !== 'r1_ent_legacy_constant'),
        {
          id: 'r1_import_always',
          comment: '导入常驻词条',
          category: 'item',
          entityScope: 'single',
          minPhase: 1,
          maxPhase: null,
          mvuNames: [],
          aliases: [],
          keywords: [],
          card: '导入常驻摘要',
          content: '导入常驻正文',
          activationPolicy: 'always',
          priority: 50,
        },
        {
          id: 'r1_import_legacy',
          comment: '导入旧字段词条',
          category: 'item',
          entityScope: 'single',
          minPhase: 1,
          maxPhase: null,
          mvuNames: [],
          aliases: [],
          keywords: [],
          card: '导入旧字段摘要',
          content: '导入旧字段正文',
          priority: 40,
        },
      ],
    };
    for (const constant of [true, false]) {
      const rejected = await jsonReq('POST', '/api/worldpacks/import-json', {
        ...importPayload, entities: importPayload.entities.map(entity => ({ ...entity, constant })),
      });
      assert.equal(rejected.status, 400, 'R1: 正式 JSON 不得夹带开发期 constant 字段');
    }
    const importJsonRes = await jsonReq('POST', '/api/worldpacks/import-json', importPayload);
    const importJsonText = await importJsonRes.text();
    assert.equal(importJsonRes.status, 201, `R1: JSON 导入合法作品必须成功：${importJsonText.slice(0, 300)}`);
    const imported = JSON.parse(importJsonText) as { id: string };
    assert.equal(imported.id, importedId);
    const importedEntitiesRes = await jsonReq('GET', `/api/worldpacks/${importedId}/entities`);
    const importedEntitiesBody = (await importedEntitiesRes.json()) as {
      entities: Array<Record<string, unknown>>;
    };
    assert.ok(
      importedEntitiesBody.entities.every((entity) => !Object.hasOwn(entity, 'constant')),
      'R1: JSON 导入后词条输出不得含 constant',
    );
    const importedAlways = importedEntitiesBody.entities.find((entity) => entity.id === 'r1_import_always');
    const importedLegacy = importedEntitiesBody.entities.find((entity) => entity.id === 'r1_import_legacy');
    assert.equal(importedAlways?.activationPolicy, 'always');
    assert.equal(importedLegacy?.activationPolicy, 'semantic', 'R1: JSON 导入仅认 activationPolicy，未声明时默认 semantic');

    // 11) 未分类内部异常 500 脱敏 + requestId
    const originalPresetList = ctx.presetEngine.list;
    ctx.presetEngine.list = () => {
      throw new Error('R1_SECRET_INTERNAL_STACK_DETAIL');
    };
    let boomRes: Response;
    try {
      boomRes = await app.request('http://localhost/api/presets', { headers: auth() });
    } finally {
      ctx.presetEngine.list = originalPresetList;
    }
    assert.equal(boomRes.status, 500);
    const boomText = await boomRes.text();
    const boomBody = JSON.parse(boomText) as { error: string; code: string; requestId: string };
    assert.equal(boomBody.code, 'INTERNAL_SERVER_ERROR');
    assert.equal(boomBody.error, '服务器内部错误，请查看系统诊断日志');
    assert.match(boomBody.requestId, /^req_/);
    assert.equal(boomText.includes('R1_SECRET_INTERNAL_STACK_DETAIL'), false, 'R1: 500 响应不得泄露内部异常明细');

    // 12) DELETE /api/saves/:id 与 DELETE /api/worldpacks/:id 必须返回真实 deleted 布尔值
    const tempSaveRes = await jsonReq('POST', '/api/saves', { worldPackId, title: 'R1 删除测试档' });
    assert.equal(tempSaveRes.status, 200);
    const tempSaveId = ((await tempSaveRes.json()) as { meta: { id: string } }).meta.id;
    const delSave1 = await jsonReq('DELETE', `/api/saves/${tempSaveId}`);
    assert.equal(delSave1.status, 200);
    assert.deepEqual(await delSave1.json(), { ok: true, deleted: true }, 'R1: 首次删除存档应返回 deleted: true');
    const delSave2 = await jsonReq('DELETE', `/api/saves/${tempSaveId}`);
    assert.equal(delSave2.status, 200);
    assert.deepEqual(await delSave2.json(), { ok: true, deleted: false }, 'R1: 重复删除存档应返回 deleted: false');

    const tempWpRes = await jsonReq('POST', '/api/worldpacks', { title: 'R1 删除测试作品' });
    assert.equal(tempWpRes.status, 201);
    const tempWpId = ((await tempWpRes.json()) as { id: string }).id;
    const delWp1 = await jsonReq('DELETE', `/api/worldpacks/${tempWpId}`);
    assert.equal(delWp1.status, 200);
    const delWp1Body = (await delWp1.json()) as { ok: boolean; deleted: boolean };
    assert.equal(delWp1Body.ok, true);
    assert.equal(delWp1Body.deleted, true, 'R1: 首次删除作品应返回 deleted: true');
    const delWp2 = await jsonReq('DELETE', `/api/worldpacks/${tempWpId}`);
    assert.equal(delWp2.status, 200);
    const delWp2Body = (await delWp2.json()) as { ok: boolean; deleted: boolean };
    assert.equal(delWp2Body.ok, true);
    assert.equal(delWp2Body.deleted, false, 'R1: 重复删除作品应返回 deleted: false');

    console.log('✅ R1-a：鉴权闭环 / 预设回退 / 损坏存档 / 严格 Zod / 畸形 JSON / 500 脱敏 / 词条 single-truth 全部通过！\n');
  } finally {
    fixture?.ctx.closeAll();
    if (previousToken === undefined) delete process.env.DF_ACCESS_TOKEN;
    else process.env.DF_ACCESS_TOKEN = previousToken;
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 80 });
  }
}

function walkTsFiles(dir: string, ignoreSubdirs: string[] = []): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (ignoreSubdirs.includes(entry.name)) continue;
      out.push(...walkTsFiles(full, ignoreSubdirs));
    } else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

async function waitForHealth(baseUrl: string, timeoutMs = 15000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Server at ${baseUrl} did not become healthy within ${timeoutMs}ms`);
}

async function reqJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'content-type': 'application/json', ...(init?.headers || {}) },
    ...init,
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} on ${init?.method || 'GET'} ${url}: ${text}`);
  }
  return JSON.parse(text) as T;
}

async function main() {
  console.log('🧪 启动造梦工坊 v0.4 Phase 3 全栈验收套件（P3.1 CRUD + P3.2/P3.3 主题与通用性）...\n');

  await verifyM1RouteBaseline();
  await verifyR1Hardening();

  // ==================== 1. 全源码（含前端）零具体作品硬编码审计 ====================
  console.log('--- [1/4] 验证全源码（shared + server + web）零作品专名硬编码 ---');
  const allSrcFiles = [
    ...walkTsFiles(path.join(PROJECT_ROOT, 'src', 'shared')),
    ...walkTsFiles(path.join(PROJECT_ROOT, 'src', 'server'), ['importers']),
    ...walkTsFiles(path.join(PROJECT_ROOT, 'src', 'web')),
  ];
  const scannedRelativeFiles = new Set(
    allSrcFiles.map((fp) => path.relative(PROJECT_ROOT, fp).replace(/\\/g, '/')),
  );
  assert.ok(
    scannedRelativeFiles.has('src/shared/cache-diff.ts'),
    'Phase 3 回归：零作品硬编码扫描必须覆盖新增 src/shared/cache-diff.ts',
  );
  assert.ok(
    scannedRelativeFiles.has('src/server/engine/copilot-deep-probe.ts'),
    'Phase 3 回归：零作品硬编码扫描必须覆盖新增 src/server/engine/copilot-deep-probe.ts',
  );
  const forbiddenRegex = /顾清晏|纪铮|姜念之|李昭|松筠阁|文州林氏|2500–4000|6–18 字/;
  const violations: string[] = [];
  for (const fp of allSrcFiles) {
    const content = fs.readFileSync(fp, 'utf8');
    const m = content.match(forbiddenRegex);
    if (m) violations.push(`${path.relative(PROJECT_ROOT, fp)}: 命中「${m[0]}」`);
  }
  assert.equal(violations.length, 0, `发现作品硬编码：\n${violations.join('\n')}`);
  console.log(`✅ [1/4] 扫描 ${allSrcFiles.length} 个前后端源码文件：0 处作品硬编码！\n`);

  // ==================== 2. P3.3 声明式题材皮肤验证 ====================
  console.log('--- [2/4] 验证 P3.3 通用中性默认 UI 与声明式题材皮肤切换 ---');
  assert.equal(Object.keys(THEME_PRESETS).length, 3, '应内置 3 套核心主题预设');

  // 2a. 无 uiConfig 的现代/原创卡 → 默认 modern_neutral
  const neutralTheme = resolveUiTheme(undefined);
  assert.equal(neutralTheme.presetId, 'modern_neutral');

  // 2b. 作品切换配色皮肤
  const jdWp = new WorldPackStore(path.join(WORLDPACKS_DIR, 'jiang_daren.worldpack.sqlite'));
  const jdMeta = jdWp.getMeta();
  jdWp.close();
  const jdTheme = resolveUiTheme(jdMeta.uiConfig);
  assert.equal(jdTheme.presetId, 'classic_ink', '《姜大人》应自动加载 classic_ink 皮肤');

  // 2c. 赛博测试卡 + 用户手动覆写测试
  const cyberTheme = resolveUiTheme({
    themePreset: 'cyber_terminal',
  });
  assert.equal(cyberTheme.presetId, 'cyber_terminal');

  const userForcedTheme = resolveUiTheme(jdMeta.uiConfig, {
    themePreset: 'modern_neutral',
    colorMode: 'light',
  });
  assert.equal(userForcedTheme.presetId, 'modern_neutral');
  assert.equal(userForcedTheme.colorMode, 'light');
  console.log('✅ [2/4] 3 套主题预设 + 《姜大人》自动换肤 + 赛博/覆写全部通过！\n');

  // ==================== 3. 启动临时测试服务端，端到端压测全部 P3.1 CRUD API ====================
  console.log('--- [3/4] 启动独立测试端口验证全部 P3.1 后端全透视与资产 CRUD API ---');
  const testPort = 3799;
  const baseUrl = `http://127.0.0.1:${testPort}`;
  const settingsBackup = fs.existsSync(ENGINE_SETTINGS_PATH)
    ? fs.readFileSync(ENGINE_SETTINGS_PATH, 'utf8')
    : null;
  const uiStateBackup = fs.existsSync(UI_STATE_PATH)
    ? fs.readFileSync(UI_STATE_PATH, 'utf8')
    : null;

  // 创建临时赛博 WorldPack（验证多题材皮肤 + 全套 WorldPack CRUD）
  const tempWpId = `_verify_p3_cyber_${Date.now()}`;
  const tempWpPath = path.join(WORLDPACKS_DIR, `${tempWpId}.worldpack.sqlite`);
  const tempWpStore = new WorldPackStore(tempWpPath);
  const tempMeta: WorldPackMeta = {
    schemaVersion: 1,
    protagonistMode: 'customizable',
    id: tempWpId,
    title: '霓虹终端 · Phase3 验证卡',
    description: '用于自动化检验 P3.1 CRUD 与赛博主题皮肤',
    author: 'Phase3 Suite',
    workKind: 'original',
    protagonistName: '林栖',
    calendarConfig: { daysPerYear: 365, benchmarks: [{ name: 'K-09', baseAge: 24 }], generationMilestones: [] },
    capabilities: {
      storyPhases: true,
      calendarAging: true,
      regions: true,
      entityMetrics: { protagonist: true },
      worldEntities: { enabled: true, kinds: ['place', 'faction', 'item'] },
    },
    meters: [{ key: 'credits', label: '信用点', unit: 'CR', min: 0, max: 9999, color: 'gold' }],
    buckets: [{ key: 'clues', label: '线索板', section: 'overview', isPlotLedger: true }],
    regions: [{ id: 'r1', name: '下城九区' }, { id: 'r2', name: '浮空塔' }],
    explicitSkills: [],
    uiConfig: {
      themePreset: 'cyber_terminal',
      defaultColorMode: 'dark',
    },
    narrativeGuidance: {
    },
    phaseNames: { 1: '第一阶段·雾夜' },
    sceneChoicesByPhase: {},
    guardrailRules: [],
  };
  const tempInitState: LiveWorldState = {
    world: {
      phase: 1,
      phaseName: '第一阶段·雾夜',
      scriptState: '自由调查',
      eraDate: '2099-11-04',
      elapsedDays: 0,
      elapsedYears: 0,
      location: '下城九区·旧港酒馆',
      weather: '酸雨',
    },
    protagonist: {
      name: '林栖',
      baseAge: 26,
      age: 26,
      meters: { credits: 500 },
      currentFocus: '核查失窃核心芯片线索',
    },
    characters: {},
    buckets: { clues: {} },
    worldEntities: {},
    modules: {},
    directiveStates: {},
    openLoops: [],
    tombstones: [],
    historyDeviations: [],
    epistemicFacts: [],
      };
  const tempOpenings: WorldPackOpening[] = [
    { scenarioId: 'scenario_default',
      id: 'op_1',
      title: '酸雨旧港',
      description: '赛博开局',
      content: '〔2099-11-04 · 下城九区·旧港酒馆 · 酸雨〕\n全息招牌在雨幕里滋滋作响。',
      initialLocation: '下城九区·旧港酒馆',
    },
  ];
  const tempEntities: WorldPackEntity[] = [
    {
      id: 'ent_base',
      comment: '旧港酒保阿凯',
      category: 'character',
      entityScope: 'single',
      minPhase: 1,
      maxPhase: null,
      mvuNames: ['阿凯'],
      aliases: ['酒保'],
      keywords: ['酒馆', '阿凯'],
      card: '旧港酒馆老板，消息灵通',
      content: '下城九区旧港酒馆的义臂酒保，只认信用点。',
      activationPolicy: 'semantic',
      directoryVisibility: 'auto',
      shortHook: '旧港义臂酒保，买卖下城情报',
      region: '下城九区',
      attachedLocations: ['旧港酒馆'],
      priority: 50,
    },
  ];
  tempWpStore.writeBundle({
    meta: tempMeta,
    scenarios: [{ id: 'scenario_default', title: '默认场景', description: '', initialState: tempInitState }],
    openings: tempOpenings,
    entities: tempEntities,
    relations: [],
  });
  tempWpStore.close();

  const tsxCli = path.join(PROJECT_ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
  const serverProc = spawn(process.execPath, [tsxCli, 'src/server/index.ts'], {
    cwd: PROJECT_ROOT,
    env: { ...process.env, PORT: String(testPort) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let createdSaveId = '';
  let createdPresetId = '';
  let createdImportedWpId = '';

  try {
    await waitForHealth(baseUrl);

    // 3.1 GET / PATCH /api/settings + Key masking + Real lightweight model probe
    const initSettings = await reqJson<{
      retrieval: Record<string, unknown>;
      models: Record<string, { maskedKey: string; configured: boolean }>;
      globalTextRules: unknown[];
    }>(`${baseUrl}/api/settings`);
    assert.ok(initSettings.retrieval && Array.isArray(initSettings.globalTextRules));
    for (const m of Object.values(initSettings.models)) {
      if (m.configured) assert.ok(m.maskedKey.includes('••••'), 'API Key 必须脱敏展示');
    }
    assert.equal('enableOptions' in initSettings.retrieval, false, '旧 enableOptions 不得出现在设置响应中');
    const patchedSettings = await reqJson<{ retrieval: { windowMinTurns: number } }>(
      `${baseUrl}/api/settings`,
      {
        method: 'PATCH',
        body: JSON.stringify({ retrieval: { windowMinTurns: 6 } }),
      },
    );
    assert.equal(patchedSettings.retrieval.windowMinTurns, 6);
    assert.equal('enableOptions' in patchedSettings.retrieval, false, '旧 enableOptions 不得出现在设置响应中');
    const legacyRetrievalRes = await fetch(`${baseUrl}/api/settings`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ retrieval: { enableOptions: false } }),
    });
    assert.equal(legacyRetrievalRes.status, 400, '严格 Zod 校验必须拒绝未知 enableOptions 字段');
    const legacyRetrievalBody = (await legacyRetrievalRes.json()) as { issues?: unknown[] };
    assert.ok(Array.isArray(legacyRetrievalBody.issues) && legacyRetrievalBody.issues.length > 0);
    const persistedAfterLegacyRetrieval = JSON.parse(fs.readFileSync(ENGINE_SETTINGS_PATH, 'utf8')) as {
      retrieval?: Record<string, unknown>;
    };
    assert.equal(
      'enableOptions' in (persistedAfterLegacyRetrieval.retrieval || {}),
      false,
      '旧 enableOptions 不得落盘',
    );

    const writerEffortSettings = await reqJson<{ models: { writer: { effort?: string } } }>(
      `${baseUrl}/api/settings`,
      {
        method: 'PATCH',
        body: JSON.stringify({ models: { writer: { effort: 'high' } } }),
      },
    );
    assert.equal(writerEffortSettings.models.writer.effort, 'high', 'writer effort 必须可设置');
    const writerEffortHealth = await reqJson<{ models: { writer: { effort?: string } } }>(`${baseUrl}/api/health`);
    assert.equal(writerEffortHealth.models.writer.effort, 'high', 'health 必须暴露已设置的 writer effort');
    const persistedWriterEffort = JSON.parse(fs.readFileSync(ENGINE_SETTINGS_PATH, 'utf8')) as {
      models?: { writer?: { effort?: string } };
    };
    assert.equal(persistedWriterEffort.models?.writer?.effort, 'high', 'writer effort 必须持久化');

    const invalidWriterEffortRes = await fetch(`${baseUrl}/api/settings`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ models: { writer: { effort: 'ultra' } } }),
    });
    assert.equal(invalidWriterEffortRes.status, 400, '严格 Zod 校验必须拒绝非法 writer effort 枚举');
    const invalidWriterEffortBody = (await invalidWriterEffortRes.json()) as { issues?: unknown[] };
    assert.ok(Array.isArray(invalidWriterEffortBody.issues) && invalidWriterEffortBody.issues.length > 0);
    const afterInvalidWriterEffortHealth = await reqJson<{ models: { writer: { effort?: string } } }>(
      `${baseUrl}/api/health`,
    );
    assert.equal(afterInvalidWriterEffortHealth.models.writer.effort, 'high', '非法 writer effort 不得覆盖旧值');

    const clearedWriterEffort = await reqJson<{ models: { writer: { effort?: string } } }>(
      `${baseUrl}/api/settings`,
      {
        method: 'PATCH',
        body: JSON.stringify({ models: { writer: { clearEffort: true } } }),
      },
    );
    assert.equal('effort' in clearedWriterEffort.models.writer, false, 'clearEffort 后响应不得包含 effort');
    const clearedWriterEffortHealth = await reqJson<{ models: { writer: { effort?: string } } }>(`${baseUrl}/api/health`);
    assert.equal('effort' in clearedWriterEffortHealth.models.writer, false, 'clearEffort 后 health 不得包含 effort');
    const persistedClearedWriterEffort = JSON.parse(fs.readFileSync(ENGINE_SETTINGS_PATH, 'utf8')) as {
      models?: { writer?: { effort?: string } };
    };
    assert.equal('effort' in (persistedClearedWriterEffort.models?.writer || {}), false, 'clearEffort 必须删除持久化字段');

    await reqJson(`${baseUrl}/api/settings`, {
      method: 'PATCH',
      body: JSON.stringify({ models: { writer: { apiKey: 'sk-test-new' }, logic: { copyKeyFrom: 'writer' } } }),
    });
    const persistedAfterCopy = JSON.parse(fs.readFileSync(ENGINE_SETTINGS_PATH, 'utf8')) as {
      models?: { logic?: { apiKey?: string } };
    };
    assert.equal(persistedAfterCopy.models?.logic?.apiKey, 'sk-test-new', '同批次 copyKeyFrom 必须继承刚写入的新密钥');

    const sanitizedUiState = await reqJson<{
      shelf: { desktopViewMode: string; sortBy: string; pinnedWorldPackIds: string[] };
    }>(`${baseUrl}/api/ui-state`, {
      method: 'PUT',
      body: JSON.stringify({ shelf: { desktopViewMode: 'list', sortBy: 'title', pinnedWorldPackIds: [tempWpId, tempWpId, 'invalid id'] } }),
    });
    assert.equal(sanitizedUiState.shelf.desktopViewMode, 'list');
    assert.equal(sanitizedUiState.shelf.sortBy, 'title');
    assert.deepEqual(sanitizedUiState.shelf.pinnedWorldPackIds, [tempWpId], '置顶 ID 必须去重并过滤非法值');
    const invalidUiState = await reqJson<{ shelf: { desktopViewMode: string; sortBy: string; pinnedWorldPackIds: string[] } }>(
      `${baseUrl}/api/ui-state`,
      { method: 'PUT', body: JSON.stringify({ shelf: { desktopViewMode: 'invalid', sortBy: 'invalid', pinnedWorldPackIds: Array.from({ length: 65 }, (_, index) => `wp_${index}`) } }) },
    );
    assert.equal(invalidUiState.shelf.desktopViewMode, 'grid');
    assert.equal(invalidUiState.shelf.sortBy, 'recent');
    assert.equal(invalidUiState.shelf.pinnedWorldPackIds.length, 60);
    const uiStateDefaultOff = await reqJson<{ input: { sidebarDefaultOpen: boolean } }>(`${baseUrl}/api/ui-state`, {
      method: 'PUT',
      body: JSON.stringify({ input: { sidebarDefaultOpen: false } }),
    });
    assert.equal(uiStateDefaultOff.input.sidebarDefaultOpen, false, 'v0.14: sidebarDefaultOpen=false 必须落盘并返回');
    const uiStateDefaultRead = await reqJson<{ input: { sidebarDefaultOpen: boolean } }>(`${baseUrl}/api/ui-state`);
    assert.equal(uiStateDefaultRead.input.sidebarDefaultOpen, false, 'v0.14: sidebarDefaultOpen 偏好必须可重读');
    const uiStateDefaultOn = await reqJson<{ input: { sidebarDefaultOpen: boolean } }>(`${baseUrl}/api/ui-state`, {
      method: 'PUT',
      body: JSON.stringify({ input: { sidebarDefaultOpen: true } }),
    });
    assert.equal(uiStateDefaultOn.input.sidebarDefaultOpen, true, 'v0.14: sidebarDefaultOpen=true 必须往返持久化');

    // 3.2 WorldPack CRUD (meta, entities, relations, openings, directory-preview)
    const wpDetail = await reqJson<{ meta: WorldPackMeta; entities: WorldPackEntity[] }>(
      `${baseUrl}/api/worldpacks/${tempWpId}`,
    );
    assert.equal(wpDetail.entities.length, 1);

    // v0.10：JSON 导出/导入链路必须保留 v2 传输格式并生成新 ID，绝不覆盖源作品。
    const exportedForImport = await reqJson<{
      format: string;
      version: number;
      meta: WorldPackMeta;
      scenarios: Array<{ id: string; title: string; description?: string; initialState: LiveWorldState }>;
      openings: WorldPackOpening[];
      entities: WorldPackEntity[];
    }>(`${baseUrl}/api/worldpacks/${tempWpId}/export-json`);
    assert.equal(exportedForImport.format, 'dreamforge.worldpack');
    assert.equal(exportedForImport.version, 1, 'v0.17: WorldPack JSON 导出必须为 version 1');
    assert.equal(exportedForImport.meta.schemaVersion, 1, 'v0.17: 导出 meta.schemaVersion 必须为 1');
    assert.equal(exportedForImport.scenarios.length, 1, 'v0.17: 导出必须包含 scenarios 数组');
    assert.equal(exportedForImport.scenarios[0].id, 'scenario_default');
    assert.equal(Object.hasOwn(exportedForImport as object, 'initialState'), false, 'v0.17: 导出不得保留顶层 initialState');
    assert.equal(Object.hasOwn(exportedForImport.meta, 'subtitle'), false);
    assert.equal(Object.hasOwn(exportedForImport.meta, 'genre'), false);
    const rejectedThemeRes = await fetch(`${baseUrl}/api/worldpacks/${tempWpId}/meta`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ uiConfig: { themePreset: 'parchment_fantasy' } }),
    });
    assert.equal(rejectedThemeRes.status, 400, '已淘汰主题 parchment_fantasy 必须返回 400');
    const jsonImportRes = await fetch(`${baseUrl}/api/worldpacks/import-json`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(exportedForImport),
    });
    assert.equal(jsonImportRes.status, 201, 'POST /api/worldpacks/import-json 合法包必须返回 201');
    const jsonImported = (await jsonImportRes.json()) as { id: string; stats: { entities: number } };
    createdImportedWpId = jsonImported.id;
    assert.notEqual(createdImportedWpId, tempWpId, '同 ID JSON 导入不得覆盖源作品');
    assert.equal(jsonImported.stats.entities, exportedForImport.entities.length);
    await reqJson(`${baseUrl}/api/worldpacks/${createdImportedWpId}`, { method: 'DELETE' });
    createdImportedWpId = '';
    const oldV3ImportRes = await fetch(`${baseUrl}/api/worldpacks/import-json`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...exportedForImport, version: 3 }),
    });
    assert.equal(oldV3ImportRes.status, 400, 'v0.14: version=3 旧作品包导入必须返回 400');
    const oldSchemaV4ImportRes = await fetch(`${baseUrl}/api/worldpacks/import-json`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...exportedForImport, meta: { ...exportedForImport.meta, schemaVersion: 4 } }),
    });
    assert.equal(oldSchemaV4ImportRes.status, 400, 'v0.15: schemaVersion=4 旧作品包导入必须返回 400');
    const oldJsonVersion4ImportRes = await fetch(`${baseUrl}/api/worldpacks/import-json`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...exportedForImport, version: 4 }),
    });
    assert.equal(oldJsonVersion4ImportRes.status, 400, 'v0.15: JSON version=4 旧作品包导入必须返回 400');
    const oldJsonVersion5ImportRes = await fetch(`${baseUrl}/api/worldpacks/import-json`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...exportedForImport, version: 5 }),
    });
    assert.equal(oldJsonVersion5ImportRes.status, 400, 'v0.17: JSON version=5 旧作品包导入必须返回 400');

    const updatedMeta = await reqJson<{ meta: WorldPackMeta }>(`${baseUrl}/api/worldpacks/${tempWpId}/meta`, {
      method: 'PATCH',
      body: JSON.stringify({ description: '已通过 P3.1 API 修改作品简介' }),
    });
    assert.equal(updatedMeta.meta.description, '已通过 P3.1 API 修改作品简介');

    await reqJson(`${baseUrl}/api/worldpacks/${tempWpId}/meta`, {
      method: 'PATCH',
      body: JSON.stringify({ tags: [] }),
    });
    const worldPackList = await reqJson<{ worldpacks: Array<{ id: string; tags: string[]; tagsExplicit?: boolean }> }>(`${baseUrl}/api/worldpacks`);
    const clearedTagsItem = worldPackList.worldpacks.find((item) => item.id === tempWpId);
    assert.ok(clearedTagsItem);
    assert.deepEqual(clearedTagsItem.tags, []);
    assert.equal(clearedTagsItem.tagsExplicit, true, '显式清空标签后必须保持 tagsExplicit=true');

    const newEnt = await reqJson<{ entity: WorldPackEntity }>(`${baseUrl}/api/worldpacks/${tempWpId}/entities`, {
      method: 'POST',
      body: JSON.stringify({
        comment: '黑市黑客零号',
        category: 'character',
        mvuNames: ['零号'],
        aliases: ['Zero'],
        region: '下城九区',
        shortHook: '匿迹于旧港地下机房的传奇黑客',
        card: '掌握加密通道的黑客',
        content: '零号常年躲在旧港地下服务器室。',
      }),
    });
    assert.equal(newEnt.entity.comment, '黑市黑客零号');

    const putEnt = await reqJson<{ entity: WorldPackEntity }>(
      `${baseUrl}/api/worldpacks/${tempWpId}/entities/${newEnt.entity.id}`,
      {
        method: 'PUT',
        body: JSON.stringify({ ...newEnt.entity, shortHook: '已更新的单行钩子' }),
      },
    );
    assert.equal(putEnt.entity.shortHook, '已更新的单行钩子');

    const newRel = await reqJson<{ relation: { id: string; autoPull: boolean } }>(
      `${baseUrl}/api/worldpacks/${tempWpId}/relations`,
      {
        method: 'POST',
        body: JSON.stringify({
          fromName: '阿凯',
          toName: '零号',
          relationType: '接头线人',
          description: '阿凯替零号中转离线数据包',
          autoPull: true,
        }),
      },
    );
    assert.equal(newRel.relation.autoPull, true);

    const newOp = await reqJson<{ opening: WorldPackOpening }>(`${baseUrl}/api/worldpacks/${tempWpId}/openings`, {
      method: 'POST',
      body: JSON.stringify({
        scenarioId: 'scenario_default',
        title: '第二开场：浮空塔渗透',
        description: '夜潜浮空塔',
        content: '〔2099-11-05 · 浮空塔停机坪 · 狂风〕\n探照灯扫过停机坪。',
      }),
    });
    assert.equal(newOp.opening.title, '第二开场：浮空塔渗透');

    const reordered = await reqJson<{ openings: WorldPackOpening[] }>(
      `${baseUrl}/api/worldpacks/${tempWpId}/openings/reorder`,
      {
        method: 'PUT',
        body: JSON.stringify({ orderedIds: [newOp.opening.id, 'op_1'] }),
      },
    );
    assert.deepEqual(
      reordered.openings.map((opening) => opening.id),
      [newOp.opening.id, 'op_1'],
      '开场白排序必须按 orderedIds 持久化',
    );
    await reqJson(`${baseUrl}/api/worldpacks/${tempWpId}/openings/reorder`, {
      method: 'PUT',
      body: JSON.stringify({ orderedIds: ['op_1', newOp.opening.id] }),
    });

    // v0.17: 场景列表 / 新建（原子绑定首条开场白）/ 复制 / 初始态局部 PATCH / 删除
    const scenariosList = await reqJson<{ scenarios: Array<{ id: string; title: string }> }>(
      `${baseUrl}/api/worldpacks/${tempWpId}/scenarios`,
    );
    assert.equal(scenariosList.scenarios.length, 1, '初始包必须恰有 1 个默认场景');
    assert.equal(scenariosList.scenarios[0].id, 'scenario_default');

    const baseScenarioState = await reqJson<{ scenarioId: string; initialState: LiveWorldState }>(
      `${baseUrl}/api/worldpacks/${tempWpId}/scenarios/scenario_default/initial-state`,
    );
    assert.equal(baseScenarioState.scenarioId, 'scenario_default');

    const createdScenarioRes = await reqJson<{
      scenario: { id: string; title: string; initialState: LiveWorldState };
      opening: WorldPackOpening;
    }>(`${baseUrl}/api/worldpacks/${tempWpId}/scenarios`, {
      method: 'POST',
      body: JSON.stringify({
        id: 'scenario_second',
        title: '第二场景',
        description: '用于测试新建场景',
        initialState: baseScenarioState.initialState,
        firstOpening: { title: '第二场景开场', content: '第二场景正文。' },
      }),
    });
    assert.equal(createdScenarioRes.scenario.id, 'scenario_second');
    assert.equal(createdScenarioRes.opening.scenarioId, 'scenario_second', '新建场景首条开场白必须绑定新场景');
    const createdScenarioOpeningId = createdScenarioRes.opening.id;

    const clonedScenarioRes = await reqJson<{
      scenario: { id: string; title: string };
      openings: WorldPackOpening[];
    }>(`${baseUrl}/api/worldpacks/${tempWpId}/scenarios/scenario_second/clone`, {
      method: 'POST',
      body: JSON.stringify({ id: 'scenario_cloned', title: '复制场景' }),
    });
    assert.equal(clonedScenarioRes.scenario.id, 'scenario_cloned');
    assert.equal(clonedScenarioRes.openings.length, 1, '复制场景默认复制其开场白');
    assert.equal(clonedScenarioRes.openings[0].scenarioId, 'scenario_cloned');

    const reorderedScenarios = await reqJson<{ scenarios: Array<{ id: string }> }>(
      `${baseUrl}/api/worldpacks/${tempWpId}/scenarios/reorder`,
      {
        method: 'PUT',
        body: JSON.stringify({ orderedIds: ['scenario_cloned', 'scenario_second', 'scenario_default'] }),
      },
    );
    assert.deepEqual(
      reorderedScenarios.scenarios.map((sc) => sc.id),
      ['scenario_cloned', 'scenario_second', 'scenario_default'],
      '场景排序必须按 orderedIds 持久化（反转序）',
    );
    const reorderedPersisted = await reqJson<{ scenarios: Array<{ id: string }> }>(
      `${baseUrl}/api/worldpacks/${tempWpId}/scenarios`,
    );
    assert.deepEqual(
      reorderedPersisted.scenarios.map((sc) => sc.id),
      ['scenario_cloned', 'scenario_second', 'scenario_default'],
      'GET /scenarios 必须返回反转后持久化顺序',
    );

    const deletedClonedScenario = await reqJson<{ ok: boolean; removedOpenings: number }>(
      `${baseUrl}/api/worldpacks/${tempWpId}/scenarios/scenario_cloned`,
      { method: 'DELETE' },
    );
    assert.equal(deletedClonedScenario.ok, true);
    assert.equal(deletedClonedScenario.removedOpenings, 1, '删除场景必须级联删除其开场白');

    const deletedScenarioRes = await reqJson<{ ok: boolean; removedOpenings: number }>(
      `${baseUrl}/api/worldpacks/${tempWpId}/scenarios/scenario_second`,
      { method: 'DELETE' },
    );
    assert.equal(deletedScenarioRes.removedOpenings, 1);
    assert.ok(createdScenarioOpeningId, '新建场景开场白 ID 必须已生成');

    // v0.17: 场景初始态局部 PATCH、清空可空字段与非法值 400
    const patchedInitialState = await reqJson<{
      scenario: { initialState: LiveWorldState };
      meta: WorldPackMeta;
    }>(`${baseUrl}/api/worldpacks/${tempWpId}/scenarios/scenario_default`, {
      method: 'PATCH',
      body: JSON.stringify({
        initialStatePatch: {
          protagonist: {
            health: '轻度疲劳',
            currentFocus: '核查失窃核心芯片线索与浮空塔停机坪的入侵记录',
          },
        },
      }),
    });
    assert.equal(patchedInitialState.scenario.initialState.protagonist.currentFocus, '核查失窃核心芯片线索与浮空塔停机坪的入侵记录');

    const invalidInitialStateRes = await fetch(`${baseUrl}/api/worldpacks/${tempWpId}/scenarios/scenario_default`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ initialStatePatch: { world: { phase: 0 } } }),
    });
    assert.equal(invalidInitialStateRes.status, 400, '非法初始状态必须被 Zod 校验拦截');

    const clearedInitialState = await reqJson<{ scenario: { initialState: LiveWorldState } }>(
      `${baseUrl}/api/worldpacks/${tempWpId}/scenarios/scenario_default`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          initialStatePatch: {
            world: { region: null },
            protagonist: { age: 25, baseAge: 25, rankTitle: null, health: null },
          },
        }),
      },
    );
    assert.equal(clearedInitialState.scenario.initialState.world.region, undefined);
    assert.equal(clearedInitialState.scenario.initialState.protagonist.rankTitle, undefined);
    assert.equal(clearedInitialState.scenario.initialState.protagonist.health, undefined);
    assert.equal(clearedInitialState.scenario.initialState.protagonist.age, 25);
    assert.equal(clearedInitialState.scenario.initialState.protagonist.baseAge, 25);

    const setNullableMeta = await reqJson<{ meta: WorldPackMeta }>(
      `${baseUrl}/api/worldpacks/${tempWpId}/meta`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          calendarConfig: {
            fallbackRuleText: '测试',
            childTracker: { characterName: '零号', label: '幼体' },
          },
        }),
      },
    );
    assert.equal(setNullableMeta.meta.calendarConfig.fallbackRuleText, '测试');
    assert.equal(setNullableMeta.meta.calendarConfig.childTracker?.characterName, '零号');

    const clearedNullableMeta = await reqJson<{ meta: WorldPackMeta }>(
      `${baseUrl}/api/worldpacks/${tempWpId}/meta`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          calendarConfig: {
            fallbackRuleText: null,
            childTracker: null,
          },
        }),
      },
    );
    assert.equal(clearedNullableMeta.meta.calendarConfig.fallbackRuleText, undefined);
    assert.equal(clearedNullableMeta.meta.calendarConfig.childTracker, undefined);
    const rereadAfterClear = await reqJson<{
      meta: WorldPackMeta;
      scenarios: Array<{ id: string; initialState: LiveWorldState }>;
    }>(`${baseUrl}/api/worldpacks/${tempWpId}`);
    assert.equal(rereadAfterClear.meta.calendarConfig.fallbackRuleText, undefined);
    assert.equal(rereadAfterClear.meta.calendarConfig.childTracker, undefined);
    const rereadDefaultScenario = rereadAfterClear.scenarios.find((sc) => sc.id === 'scenario_default');
    assert.ok(rereadDefaultScenario);
    assert.equal(rereadDefaultScenario.initialState.world.region, undefined);
    assert.equal(rereadDefaultScenario.initialState.protagonist.rankTitle, undefined);
    assert.equal(rereadDefaultScenario.initialState.protagonist.health, undefined);

    const simRes = await reqJson<{
      scenarioId: string;
      openingId: string;
      currentRegion: string;
      directoryText: string;
      estTokens: number;
      entities: { alwaysAndAuto: unknown[]; semantic: unknown[] };
      customModules: unknown[];
      storyDirectives: unknown[];
    }>(`${baseUrl}/api/worldpacks/${tempWpId}/simulate`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
    assert.equal(simRes.scenarioId, 'scenario_default', 'simulate 省略场景时必须默认首场景');
    assert.equal(simRes.openingId, 'op_1', 'simulate 省略开场白时必须默认首条开场白');
    assert.equal(simRes.currentRegion, '下城九区');
    assert.ok(simRes.directoryText.includes('零号') && simRes.directoryText.includes('已更新的单行钩子'));
    assert.equal(simRes.directoryText.includes('{{user}}'), false, 'simulate directoryText 不得残留未展开的 {{user}}');
    assert.ok(Array.isArray(simRes.entities.alwaysAndAuto) && Array.isArray(simRes.entities.semantic));

    const patchedInitialCharacters = await reqJson<{ scenario: { initialState: LiveWorldState } }>(
      `${baseUrl}/api/worldpacks/${tempWpId}/scenarios/scenario_default`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          initialStatePatch: {
            characters: {
              零号: {
                status: '活跃',
                role: '黑市黑客',
                attitude: '审慎观望',
                delta: '正在旧港地下机房活动',
                location: '下城九区·旧港地下机房',
                region: '下城九区',
                tier: 'vip',
                cse: { core: '谨慎', adaptive: '保持距离', situational: '等待交易' },
                directedStances: {},
                cseHistory: [],
              },
            },
          },
        }),
      },
    );
    assert.equal(patchedInitialCharacters.scenario.initialState.characters['零号'].role, '黑市黑客');

    // 常驻词条 priority DESC 排序与 PUT /api/worldpacks/:id/entities/reorder 验证
    const entReorderA = await reqJson<{ entity: WorldPackEntity }>(`${baseUrl}/api/worldpacks/${tempWpId}/entities`, {
      method: 'POST',
      body: JSON.stringify({
        comment: '重排常驻甲',
        category: 'rule',
        activationPolicy: 'always',
        content: '常驻内容甲',
        priority: 120,
      }),
    });
    const entReorderB = await reqJson<{ entity: WorldPackEntity }>(`${baseUrl}/api/worldpacks/${tempWpId}/entities`, {
      method: 'POST',
      body: JSON.stringify({
        comment: '重排常驻乙',
        category: 'rule',
        activationPolicy: 'always',
        content: '常驻内容乙',
        priority: 150,
      }),
    });
    const wpBeforeReorder = await reqJson<{ entities: WorldPackEntity[] }>(`${baseUrl}/api/worldpacks/${tempWpId}`);
    const idxABefore = wpBeforeReorder.entities.findIndex((e) => e.id === entReorderA.entity.id);
    const idxBBefore = wpBeforeReorder.entities.findIndex((e) => e.id === entReorderB.entity.id);
    assert.ok(idxBBefore < idxABefore, 'listEntities 必须按 priority DESC 返回（高权重在前）');

    const badReorderEmpty = await fetch(`${baseUrl}/api/worldpacks/${tempWpId}/entities/reorder`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ orderedIds: [] }),
    });
    assert.equal(badReorderEmpty.status, 400, '空 orderedIds 必须返回 400');
    const badReorderDup = await fetch(`${baseUrl}/api/worldpacks/${tempWpId}/entities/reorder`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ orderedIds: [entReorderA.entity.id, entReorderA.entity.id] }),
    });
    assert.equal(badReorderDup.status, 400, '重复 orderedIds 必须返回 400');
    const badReorderUnknown = await fetch(`${baseUrl}/api/worldpacks/${tempWpId}/entities/reorder`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ orderedIds: ['ent_missing_xyz'] }),
    });
    assert.equal(badReorderUnknown.status, 400, '未知词条 ID 必须返回 400');

    const reorderedRes = await reqJson<{ entities: WorldPackEntity[] }>(
      `${baseUrl}/api/worldpacks/${tempWpId}/entities/reorder`,
      {
        method: 'PUT',
        body: JSON.stringify({ orderedIds: [entReorderA.entity.id, entReorderB.entity.id] }),
      },
    );
    const idxAAfter = reorderedRes.entities.findIndex((e) => e.id === entReorderA.entity.id);
    const idxBAfter = reorderedRes.entities.findIndex((e) => e.id === entReorderB.entity.id);
    assert.ok(idxAAfter < idxBAfter, '重排后列表顺序必须按新 priority DESC 对齐');
    assert.ok(
      reorderedRes.entities[idxAAfter].priority > reorderedRes.entities[idxBAfter].priority,
      '重排后首项 priority 必须严格大于次项',
    );
    await reqJson(`${baseUrl}/api/worldpacks/${tempWpId}/entities/${entReorderA.entity.id}`, { method: 'DELETE' });
    await reqJson(`${baseUrl}/api/worldpacks/${tempWpId}/entities/${entReorderB.entity.id}`, { method: 'DELETE' });

    await reqJson(`${baseUrl}/api/worldpacks/${tempWpId}/openings/${newOp.opening.id}`, { method: 'DELETE' });
    await reqJson(`${baseUrl}/api/worldpacks/${tempWpId}/relations/${newRel.relation.id}`, { method: 'DELETE' });
    await reqJson(`${baseUrl}/api/worldpacks/${tempWpId}/entities/${newEnt.entity.id}`, { method: 'DELETE' });

    // 3.3 Presets CRUD + 通用/专属彻底分离 + 默认通用预设切换/防删/唯一性/跨作品拦截 + v1 便携闭环
    const runTag = Date.now().toString(36);
    const tempWpInitialMeta = (await reqJson<{ meta: WorldPackMeta }>(`${baseUrl}/api/worldpacks/${tempWpId}`)).meta;
    const newPreset = await reqJson<{ preset: { id: string; name: string; schemaVersion: number; ownerWorldPackId?: string } }>(`${baseUrl}/api/presets`, {
      method: 'POST',
      body: JSON.stringify({ name: '会被标题覆盖的自定义名', ownerWorldPackId: tempWpId }),
    });
    createdPresetId = newPreset.preset.id;
    assert.equal(newPreset.preset.schemaVersion, 1, '新建预设必须为 Preset v1');
    assert.equal(newPreset.preset.ownerWorldPackId, tempWpId);
    assert.equal(newPreset.preset.name, tempWpInitialMeta.title.trim(), '作品专属预设名称必须强制等于所属作品标题');

    // 每部作品最多 1 套专属预设：重复创建返回 409 EXCLUSIVE_PRESET_EXISTS
    const dupExclusiveRes = await fetch(`${baseUrl}/api/presets`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ownerWorldPackId: tempWpId }),
    });
    assert.equal(dupExclusiveRes.status, 409, '同作品重复创建专属预设必须返回 409');
    assert.equal(((await dupExclusiveRes.json()) as { code?: string }).code, 'EXCLUSIVE_PRESET_EXISTS');

    // 专属预设不可改名（400 EXCLUSIVE_PRESET_RENAME_FORBIDDEN）
    const renameExclusiveRes = await fetch(`${baseUrl}/api/presets/${createdPresetId}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: '试图私自改名' }),
    });
    assert.equal(renameExclusiveRes.status, 400, '专属预设改名必须返回 400');
    assert.equal(((await renameExclusiveRes.json()) as { code?: string }).code, 'EXCLUSIVE_PRESET_RENAME_FORBIDDEN');

    // 专属预设不可设为默认通用预设（400）
    const exclusiveAsDefaultRes = await fetch(`${baseUrl}/api/presets/${createdPresetId}/default`, {
      method: 'PUT',
    });
    assert.equal(exclusiveAsDefaultRes.status, 400, '专属预设不可设为默认通用预设');

    // 作品标题修改后自动同步专属预设名称
    const renamedTitle = `P3 同步标题_${runTag}`;
    await reqJson(`${baseUrl}/api/worldpacks/${tempWpId}/meta`, {
      method: 'PATCH',
      body: JSON.stringify({ title: renamedTitle }),
    });
    const syncedExclusive = await reqJson<{ preset: { name: string } }>(`${baseUrl}/api/presets/${createdPresetId}`);
    assert.equal(syncedExclusive.preset.name, renamedTitle, '作品标题修改后专属预设名必须自动同步');

    // 还原标题
    await reqJson(`${baseUrl}/api/worldpacks/${tempWpId}/meta`, {
      method: 'PATCH',
      body: JSON.stringify({ title: tempWpInitialMeta.title }),
    });

    await reqJson(`${baseUrl}/api/presets/${createdPresetId}/spec`, {
      method: 'PATCH',
      body: JSON.stringify({ targetMinChars: 1100, narrativeCadence: 'novel', actionRepeatBlacklist: ['挑眉冷笑'] }),
    });
    const listPresetsRes = await reqJson<{
      presets: Array<{ id: string }>;
      usage: Record<string, { worldPackIds: string[]; worldPackTitles: string[]; saveCount: number }>;
      defaultGeneralPresetId: string | null;
    }>(`${baseUrl}/api/presets`);
    assert.ok(listPresetsRes.defaultGeneralPresetId, 'GET /api/presets 必须返回 defaultGeneralPresetId');
    const originalDefaultGeneralPresetId = listPresetsRes.defaultGeneralPresetId!;
    assert.equal(listPresetsRes.usage[createdPresetId]?.worldPackIds.length, 1);
    assert.ok(listPresetsRes.usage[createdPresetId]?.worldPackIds.includes(tempWpId));

    // 默认预设建档自动绑定作品专属预设 + 409 引用防护 + force 删除
    const autoBoundSave = await reqJson<{ meta: { id: string; presetId: string } }>(`${baseUrl}/api/saves`, {
      method: 'POST',
      body: JSON.stringify({ worldPackId: tempWpId, openingId: 'op_1', title: 'R2 自动预设测试档' }),
    });
    assert.equal(autoBoundSave.meta.presetId, createdPresetId, '创建存档未传 presetId 时必须自动绑定本作品专属预设');

    const conflictDelRes = await fetch(`${baseUrl}/api/presets/${createdPresetId}`, { method: 'DELETE' });
    assert.equal(conflictDelRes.status, 409, '被存档引用的预设直接删除必须返回 409');
    const conflictDelBody = (await conflictDelRes.json()) as { code?: string };
    assert.equal(conflictDelBody.code, 'PRESET_IN_USE');

    // 复制专属预设为通用预设：剥离 ownerWorldPackId
    const clonedGeneralName = `P3 复制通用预设_${runTag}`;
    const clonedGeneralRes = await reqJson<{ preset: { id: string; name: string; ownerWorldPackId?: string } }>(
      `${baseUrl}/api/presets`,
      {
        method: 'POST',
        body: JSON.stringify({ name: clonedGeneralName, cloneFromId: createdPresetId }),
      },
    );
    assert.equal(clonedGeneralRes.preset.ownerWorldPackId, undefined, '专属预设复制为通用预设必须剥离 ownerWorldPackId');

    // 通用预设名称唯一性：新建、改名、导入重名均返回 400 PRESET_NAME_DUPLICATE
    const dupCreateGeneral = await fetch(`${baseUrl}/api/presets`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: `  ${clonedGeneralName.toLowerCase()}  ` }),
    });
    assert.equal(dupCreateGeneral.status, 400, '同名通用预设创建必须返回 400');
    assert.equal(((await dupCreateGeneral.json()) as { code?: string }).code, 'PRESET_NAME_DUPLICATE');

    const exportedGeneralJson = await reqJson<Record<string, unknown>>(
      `${baseUrl}/api/presets/${clonedGeneralRes.preset.id}/export`,
    );
    const dupImportGeneral = await fetch(`${baseUrl}/api/presets/import`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ rawJson: exportedGeneralJson }),
    });
    assert.equal(dupImportGeneral.status, 400, '同名通用预设导入必须返回 400');
    assert.equal(((await dupImportGeneral.json()) as { code?: string }).code, 'PRESET_NAME_DUPLICATE');

    const secondGeneralName = `P3 第二通用预设_${runTag}`;
    const secondGeneralRes = await reqJson<{ preset: { id: string } }>(`${baseUrl}/api/presets`, {
      method: 'POST',
      body: JSON.stringify({ name: secondGeneralName }),
    });
    const dupRenameGeneral = await fetch(`${baseUrl}/api/presets/${secondGeneralRes.preset.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: clonedGeneralName }),
    });
    assert.equal(dupRenameGeneral.status, 400, '通用预设改名撞名必须返回 400');
    assert.equal(((await dupRenameGeneral.json()) as { code?: string }).code, 'PRESET_NAME_DUPLICATE');

    // 切换全局默认通用预设：不可删除当前默认通用预设，且无专属作品建档自动使用新默认
    await reqJson(`${baseUrl}/api/presets/${clonedGeneralRes.preset.id}/default`, { method: 'PUT' });
    const delDefaultRes = await fetch(`${baseUrl}/api/presets/${clonedGeneralRes.preset.id}`, { method: 'DELETE' });
    assert.equal(delDefaultRes.status, 400, '默认通用预设不可删除');
    assert.equal(((await delDefaultRes.json()) as { code?: string }).code, 'DEFAULT_PRESET_PROTECTED');

    // JSON v1 打包专属预设导出 + 导入重建 + 跨作品绑定拦截 + 异常失败原子回滚
    const formalExport = await reqJson<{
      version: number;
      entities: WorldPackEntity[];
      bundledPreset?: { id: string; name: string; ownerWorldPackId?: string };
    }>(`${baseUrl}/api/worldpacks/${tempWpId}/export-json`);
    assert.equal(formalExport.version, 1);
    assert.equal(formalExport.bundledPreset?.id, createdPresetId, '正式 JSON 导出必须随包打包专属预设');

    const formalImportRes = await reqJson<{ id: string; bundledPresetId?: string }>(`${baseUrl}/api/worldpacks/import-json`, {
      method: 'POST',
      body: JSON.stringify(formalExport),
    });
    assert.ok(formalImportRes.id && formalImportRes.id !== tempWpId);
    const clonedPresetId = formalImportRes.bundledPresetId;
    assert.ok(clonedPresetId && clonedPresetId !== createdPresetId, 'v1 导入必须为新作品重建独立专属预设');

    // 跨作品绑定专属预设拦截：POST /api/saves 与 POST /api/saves/:id/preset 必须返回 400
    const crossWorkSaveRes = await fetch(`${baseUrl}/api/saves`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        worldPackId: tempWpId,
        openingId: 'op_1',
        presetId: clonedPresetId,
        title: 'R2 跨作品绑定非法档',
      }),
    });
    assert.equal(crossWorkSaveRes.status, 400, '新建存档严禁绑定其他作品专属预设');
    const crossWorkPatchRes = await fetch(`${baseUrl}/api/saves/${autoBoundSave.meta.id}/preset`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ presetId: clonedPresetId }),
    });
    assert.equal(crossWorkPatchRes.status, 400, '切换存档预设严禁绑定其他作品专属预设');

    // 删作品级联清理未使用专属预设
    await reqJson(`${baseUrl}/api/worldpacks/${formalImportRes.id}`, { method: 'DELETE' });
    const afterCascadeDel = await fetch(`${baseUrl}/api/presets/${clonedPresetId}`);
    assert.equal(afterCascadeDel.status, 404, '删除作品时未被引用的专属预设必须级联清理');

    // 恢复原默认通用预设并清理临时通用预设
    await reqJson(`${baseUrl}/api/presets/${originalDefaultGeneralPresetId}/default`, { method: 'PUT' });
    await reqJson(`${baseUrl}/api/presets/${secondGeneralRes.preset.id}`, { method: 'DELETE' });

    // v1 导入因实体主键冲突（写库阶段抛错）或坏包失败时必须原子清理预设、不得留下孤立预设
    const presetsCountBeforeBadImport = (await reqJson<{ presets: unknown[] }>(`${baseUrl}/api/presets`)).presets.length;
    const dupEntityPayload =
      formalExport.entities.length > 0
        ? { ...formalExport, entities: [formalExport.entities[0], formalExport.entities[0]] }
        : { ...formalExport, entities: null };
    const dupImportRes = await fetch(`${baseUrl}/api/worldpacks/import-json`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(dupEntityPayload),
    });
    assert.equal(dupImportRes.status, 400);
    const badImportRes = await fetch(`${baseUrl}/api/worldpacks/import-json`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...formalExport, entities: null }),
    });
    assert.equal(badImportRes.status, 400);
    const presetsCountAfterBadImport = (await reqJson<{ presets: unknown[] }>(`${baseUrl}/api/presets`)).presets.length;
    assert.equal(presetsCountAfterBadImport, presetsCountBeforeBadImport, 'v1 JSON 导入失败必须回滚/不遗留预设');

    // ?force=true 强删预设应保留存档 presetId 且导演灵感仍可回退运行（P1-06）
    const deletedOwnedPresetId = createdPresetId;
    await reqJson(`${baseUrl}/api/presets/${deletedOwnedPresetId}?force=true`, { method: 'DELETE' });
    createdPresetId = '';
    const saveAfterPresetForceDel = await reqJson<{ meta: { presetId: string } }>(
      `${baseUrl}/api/saves/${autoBoundSave.meta.id}`,
    );
    assert.equal(saveAfterPresetForceDel.meta.presetId, deletedOwnedPresetId, '强删预设必须保留原存档 presetId');

    const sparksAfterDelRes = await fetch(`${baseUrl}/api/saves/${autoBoundSave.meta.id}/director-sparks`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.notEqual(
      sparksAfterDelRes.status,
      404,
      'P1-06：强删预设后调用 director-sparks 不得再返回 404 Preset not found',
    );

    // P1-05：同库重导 SQLite 不得让新作品继承原作的专属预设，且无专属作品建档继承最新 defaultGeneralPresetId
    await reqJson(`${baseUrl}/api/presets/${clonedGeneralRes.preset.id}/default`, { method: 'PUT' });
    const exclusiveForSqlite = await reqJson<{ preset: { id: string } }>(`${baseUrl}/api/presets`, {
      method: 'POST',
      body: JSON.stringify({ ownerWorldPackId: tempWpId }),
    });
    const exportSqliteRes = await fetch(`${baseUrl}/api/worldpacks/${tempWpId}/export`);
    assert.equal(exportSqliteRes.status, 200);
    const sqliteBuf = await exportSqliteRes.arrayBuffer();
    const sqliteForm = new FormData();
    sqliteForm.append('file', new Blob([sqliteBuf], { type: 'application/x-sqlite3' }), 'reimport.worldpack.sqlite');
    const reimportSqliteRes = await fetch(`${baseUrl}/api/worldpacks/import`, {
      method: 'POST',
      body: sqliteForm,
    });
    assert.equal(reimportSqliteRes.status, 201);
    const reimportedSqliteWp = (await reimportSqliteRes.json()) as { id: string; meta: WorldPackMeta };
    const implicitSaveOnReimport = await reqJson<{ meta: { id: string; presetId: string } }>(`${baseUrl}/api/saves`, {
      method: 'POST',
      body: JSON.stringify({ worldPackId: reimportedSqliteWp.id, openingId: 'op_1', title: 'P1-05 隐式预设档' }),
    });
    assert.notEqual(
      implicitSaveOnReimport.meta.presetId,
      exclusiveForSqlite.preset.id,
      'P1-05：重导作品省略 presetId 建档不得继承原作专属预设',
    );
    assert.equal(
      implicitSaveOnReimport.meta.presetId,
      clonedGeneralRes.preset.id,
      '无专属预设作品建档必须自动继承当前全局 defaultGeneralPresetId',
    );
    await reqJson(`${baseUrl}/api/presets/${originalDefaultGeneralPresetId}/default`, { method: 'PUT' });
    await reqJson(`${baseUrl}/api/saves/${implicitSaveOnReimport.meta.id}`, { method: 'DELETE' });
    await reqJson(`${baseUrl}/api/worldpacks/${reimportedSqliteWp.id}`, { method: 'DELETE' });
    await reqJson(`${baseUrl}/api/presets/${exclusiveForSqlite.preset.id}?force=true`, { method: 'DELETE' });
    await reqJson(`${baseUrl}/api/presets/${clonedGeneralRes.preset.id}`, { method: 'DELETE' });

    await reqJson(`${baseUrl}/api/saves/${autoBoundSave.meta.id}`, { method: 'DELETE' });

    // 重新创建一个常规临时预设验证模块编译预览后删除
    const tempPreviewPreset = await reqJson<{ preset: { id: string } }>(`${baseUrl}/api/presets`, {
      method: 'POST',
      body: JSON.stringify({ name: `P3 模块预览预设_${runTag}` }),
    });
    createdPresetId = tempPreviewPreset.preset.id;
    await reqJson(`${baseUrl}/api/presets/${createdPresetId}/spec`, {
      method: 'PATCH',
      body: JSON.stringify({ targetMinChars: 300, targetMaxChars: 450 }),
    });
    const invalidMinOnlyRes = await fetch(`${baseUrl}/api/presets/${createdPresetId}/spec`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ targetMinChars: 800 }),
    });
    assert.equal(invalidMinOnlyRes.status, 400, 'P2-5：仅提交高于现有上限的 targetMinChars 必须返回 400');
    const rereadSpecAfter400 = await reqJson<{ preset: { spec?: { targetMinChars?: number; targetMaxChars?: number } } }>(
      `${baseUrl}/api/presets/${createdPresetId}`,
    );
    assert.equal(rereadSpecAfter400.preset.spec?.targetMinChars, 300);
    assert.equal(rereadSpecAfter400.preset.spec?.targetMaxChars, 450);

    await reqJson(`${baseUrl}/api/presets/${createdPresetId}/spec`, {
      method: 'PATCH',
      body: JSON.stringify({ targetMinChars: 1100, targetMaxChars: null }),
    });
    const addModRes = await reqJson<{ preset: { modules: Array<{ id: string; name: string; slot: string }> } }>(
      `${baseUrl}/api/presets/${createdPresetId}/modules`,
      {
        method: 'POST',
        body: JSON.stringify({
          name: '赛博冷硬旁白',
          group: '主文风与体裁',
          slot: 'before_history',
          content: '保持 {{protagonist}} 的干脆冷幽默。',
        }),
      },
    );
    const addedMod = addModRes.preset.modules.find((m) => m.name === '赛博冷硬旁白')!;
    assert.ok(addedMod);
    assert.equal(addedMod.slot, 'before_history', 'v1 模块必须使用一维 slot');
    const previewRes = await reqJson<{
      effectiveCadence: string;
      cadencePromptInjected: boolean;
      injectCadencePrompt: boolean;
      cadenceReason: string;
      directorSummary: string;
      lengthVars: { lengthRangeText: string };
      slots: Record<string, string>;
      agents: {
        writer: { beforeHistoryText: string; slotTexts: Record<string, string> };
        options: { beforeHistoryText: string };
        critic: { beforeHistoryText: string };
      };
    }>(
      `${baseUrl}/api/presets/${createdPresetId}/preview?protagonist=${encodeURIComponent('林栖')}`,
    );
    assert.equal(previewRes.cadencePromptInjected, false, '未设显式形态且无自定义文案时 preview 必须标记 cadencePromptInjected=false');
    assert.equal(previewRes.injectCadencePrompt, false, 'v0.14: preview 必须返回 injectCadencePrompt=false');
    assert.ok(previewRes.cadenceReason.includes('自动判断'), 'v0.14: preview 必须返回 narrative 判定依据 cadenceReason');
    assert.ok(previewRes.directorSummary.includes('导演节奏'), 'v0.14: preview 必须返回 directorSummary 导演节奏摘要');
    assert.ok(
      previewRes.agents.writer.beforeHistoryText.includes('林栖') &&
        !previewRes.agents.writer.beforeHistoryText.includes('{{protagonist}}'),
    );
    assert.ok(previewRes.slots.before_history.includes('赛博冷硬旁白'), 'preview 必须暴露 v1 五槽编译结果');
    assert.equal(previewRes.agents.writer.slotTexts.options, '', 'writer 不得编译 options 后台槽');
    assert.equal(typeof previewRes.agents.options.beforeHistoryText, 'string');
    assert.equal(typeof previewRes.agents.critic.beforeHistoryText, 'string');
    assert.ok(previewRes.lengthVars.lengthRangeText.includes('1100'), 'preview 必须返回动态篇幅宏结果');
    await reqJson(`${baseUrl}/api/presets/${createdPresetId}/modules/${addedMod.id}`, { method: 'DELETE' });
    await reqJson(`${baseUrl}/api/presets/${createdPresetId}`, { method: 'DELETE' });
    createdPresetId = '';

    // v0.13：PATCH /api/presets/:id 批量草稿、cadencePrompts 与 400/404 负例
    const batchPresetRes = await reqJson<{ preset: { id: string } }>(`${baseUrl}/api/presets`, {
      method: 'POST',
      body: JSON.stringify({ name: `P3 批量草稿预设_${runTag}` }),
    });
    const batchPresetId = batchPresetRes.preset.id;
    const batchPatchRes = await reqJson<{
      preset: {
        spec?: {
          targetMinChars?: number;
          targetMaxChars?: number;
          narrativeCadence?: string;
          cadencePrompts?: { novel?: string; dialogue?: string };
          actionRepeatBlacklist?: string[];
        };
      };
    }>(`${baseUrl}/api/presets/${batchPresetId}`, {
      method: 'PATCH',
      body: JSON.stringify({
        name: `P3 批量草稿预设（改）_${runTag}`,
        spec: {
          targetMinChars: 600,
          targetMaxChars: null,
          narrativeCadence: 'auto',
          cadencePrompts: { novel: 'P3 批量叙事形态' },
          actionRepeatBlacklist: ['旧动作'],
        },
        moduleStates: [],
        orderedModuleIds: [],
      }),
    });
    assert.equal(batchPatchRes.preset.spec?.targetMinChars, 600, 'PATCH 批量 spec.targetMinChars 必须生效');
    assert.equal(
      Object.prototype.hasOwnProperty.call(batchPatchRes.preset.spec || {}, 'targetMaxChars'),
      false,
      'PATCH 批量 targetMaxChars=null 必须删键',
    );
    assert.equal(batchPatchRes.preset.spec?.narrativeCadence, undefined, 'PATCH 批量 narrativeCadence=auto 必须删键');
    assert.equal(batchPatchRes.preset.spec?.cadencePrompts?.novel, 'P3 批量叙事形态');
    assert.deepEqual(batchPatchRes.preset.spec?.actionRepeatBlacklist, ['旧动作']);
    const batchPreviewRes = await reqJson<{ effectiveCadence: string; cadencePromptInjected: boolean; cadencePromptText: string }>(
      `${baseUrl}/api/presets/${batchPresetId}/preview?protagonist=${encodeURIComponent('林栖')}`,
    );
    assert.equal(batchPreviewRes.effectiveCadence, 'novel', 'preview 必须透出有效叙事形态');
    assert.equal(batchPreviewRes.cadencePromptInjected, true, '自定义形态提示词存在时 preview 必须标记 cadencePromptInjected=true');
    assert.equal(batchPreviewRes.cadencePromptText, 'P3 批量叙事形态', 'preview 必须透出形态提示词正文');
    const injectTrueRes = await reqJson<{ preset: { spec?: { injectCadencePrompt?: boolean } } }>(
      `${baseUrl}/api/presets/${batchPresetId}/spec`,
      { method: 'PATCH', body: JSON.stringify({ injectCadencePrompt: true }) },
    );
    assert.equal(injectTrueRes.preset.spec?.injectCadencePrompt, true, 'v0.14: PATCH /spec injectCadencePrompt=true 必须落盘');
    const injectFalseRes = await reqJson<{ preset: { spec?: { injectCadencePrompt?: boolean } } }>(
      `${baseUrl}/api/presets/${batchPresetId}/spec`,
      { method: 'PATCH', body: JSON.stringify({ injectCadencePrompt: false }) },
    );
    assert.equal(injectFalseRes.preset.spec?.injectCadencePrompt, false, 'v0.14: PATCH /spec injectCadencePrompt=false 必须落盘');
    const injectPreviewFalse = await reqJson<{ injectCadencePrompt: boolean; cadenceReason: string; directorSummary: string; cadencePromptInjected: boolean }>(
      `${baseUrl}/api/presets/${batchPresetId}/preview?protagonist=${encodeURIComponent('林栖')}`,
    );
    assert.equal(injectPreviewFalse.injectCadencePrompt, false, 'v0.14: 显式关闭后 preview injectCadencePrompt 必须为 false');
    assert.equal(injectPreviewFalse.cadencePromptInjected, false, 'v0.14: 显式关闭后 cadencePromptInjected 必须为 false');
    assert.ok(injectPreviewFalse.cadenceReason.length > 0 && injectPreviewFalse.directorSummary.includes('导演节奏'));
    const injectClearedRes = await reqJson<{ preset: { spec?: Record<string, unknown> } }>(
      `${baseUrl}/api/presets/${batchPresetId}/spec`,
      { method: 'PATCH', body: JSON.stringify({ injectCadencePrompt: null }) },
    );
    assert.equal(
      Object.prototype.hasOwnProperty.call(injectClearedRes.preset.spec || {}, 'injectCadencePrompt'),
      false,
      'v0.14: PATCH /spec injectCadencePrompt=null 必须删键',
    );
    const badInjectRes = await fetch(`${baseUrl}/api/presets/${batchPresetId}/spec`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ injectCadencePrompt: 'yes' }),
    });
    assert.equal(badInjectRes.status, 400, 'v0.14: 非法 injectCadencePrompt 类型必须返回 400');
    const badBatchSpecRes = await fetch(`${baseUrl}/api/presets/${batchPresetId}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ spec: { targetMinChars: 900, targetMaxChars: 100 } }),
    });
    assert.equal(badBatchSpecRes.status, 400, 'PATCH 批量非法 spec 必须返回 400');
    const badBatchFieldRes = await fetch(`${baseUrl}/api/presets/${batchPresetId}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ unknownField: true }),
    });
    assert.equal(badBatchFieldRes.status, 400, 'PATCH 批量非法字段必须返回 400');
    const missingBatchRes = await fetch(`${baseUrl}/api/presets/no_such_p3_batch_preset`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: '不存在' }),
    });
    assert.equal(missingBatchRes.status, 404, 'PATCH 批量不存在预设必须返回 404');
    const rereadBatchPreset = await reqJson<{ preset: { spec?: { targetMinChars?: number } } }>(
      `${baseUrl}/api/presets/${batchPresetId}`,
    );
    assert.equal(rereadBatchPreset.preset.spec?.targetMinChars, 600, '批量非法请求不得留下半写盘');
    await reqJson(`${baseUrl}/api/presets/${batchPresetId}`, { method: 'DELETE' });

    // 3.4 Saves CRUD (Create, Rename, OpenLoops Create & Patch, FloorMemory CRUD, Inspect List, Delete)
    const createdSave = await reqJson<{
      meta: { id: string; headTurnId: string };
      state: LiveWorldState;
    }>(`${baseUrl}/api/saves`, {
      method: 'POST',
      body: JSON.stringify({ worldPackId: tempWpId, openingId: 'op_1', title: 'P3 初始测试档' }),
    });
    createdSaveId = createdSave.meta.id;
    assert.equal(createdSave.state.protagonist.currentFocus, '核查失窃核心芯片线索与浮空塔停机坪的入侵记录');
    assert.equal(createdSave.state.characters['零号'].role, '黑市黑客');

    const renamed = await reqJson<{ meta: { title: string } }>(`${baseUrl}/api/saves/${createdSaveId}`, {
      method: 'PATCH',
      body: JSON.stringify({ title: 'P3 重命名后测试档' }),
    });
    assert.equal(renamed.meta.title, 'P3 重命名后测试档');

    // OpenLoop create & one-click resolve (Event-Sourced)
    const createdLoop = await reqJson<{ openLoops: Array<{ loopId: string; status: string }> }>(
      `${baseUrl}/api/saves/${createdSaveId}/open-loops`,
      {
        method: 'POST',
        body: JSON.stringify({
          kind: 'promise',
          title: '午夜交付神经芯片',
          detail: '在旧港四号泊位与零号交接',
          owner: '林栖',
          counterparty: '零号',
          triggerAfterDay: 3,
        }),
      },
    );
    assert.equal(createdLoop.openLoops.length, 1);
    const loopId = createdLoop.openLoops[0].loopId;
    const resolvedLoop = await reqJson<{ openLoops: Array<{ loopId: string; status: string }> }>(
      `${baseUrl}/api/saves/${createdSaveId}/open-loops/${loopId}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ status: 'resolved', resolutionNote: '已在雨夜顺利交接' }),
      },
    );
    assert.equal(resolvedLoop.openLoops.find((l) => l.loopId === loopId)?.status, 'resolved');

    const clearedLoop = await reqJson<{ state: LiveWorldState }>(
      `${baseUrl}/api/saves/${createdSaveId}/open-loops/${loopId}`,
      { method: 'PATCH', body: JSON.stringify({ counterparty: null, dueHint: '', triggerAfterDay: null }) },
    );
    const clearedLoopItem = clearedLoop.state.openLoops.find((item) => item.loopId === loopId);
    assert.equal(clearedLoopItem?.counterparty, undefined);
    assert.equal(clearedLoopItem?.dueHint, undefined);
    assert.equal(clearedLoopItem?.triggerAfterDay, undefined);

    const factState = await reqJson<{ state: LiveWorldState }>(`${baseUrl}/api/saves/${createdSaveId}/state-events`, {
      method: 'POST',
      body: JSON.stringify({ events: [{ type: 'FACT_LEARNED', factId: 'fact_p3', summary: '零号持有神经芯片钥匙', visibility: 'local', knownBy: ['林栖', '零号', '阿凯'], replaceKnowers: true }] }),
    });
    assert.deepEqual(factState.state.epistemicFacts.find((fact) => fact.factId === 'fact_p3')?.knownBy, ['林栖', '零号', '阿凯']);
    const replacedFactState = await reqJson<{ state: LiveWorldState }>(`${baseUrl}/api/saves/${createdSaveId}/state-events`, {
      method: 'POST',
      body: JSON.stringify({ events: [{ type: 'FACT_LEARNED', factId: 'fact_p3', summary: '零号持有神经芯片钥匙', visibility: 'local', knownBy: ['林栖', '零号'], replaceKnowers: true }] }),
    });
    assert.deepEqual(replacedFactState.state.epistemicFacts.find((fact) => fact.factId === 'fact_p3')?.knownBy, ['林栖', '零号']);
    const privateFactState = await reqJson<{ state: LiveWorldState }>(`${baseUrl}/api/saves/${createdSaveId}/state-events`, {
      method: 'POST',
      body: JSON.stringify({ events: [{ type: 'FACT_LEARNED', factId: 'fact_p3', summary: '零号持有神经芯片钥匙', visibility: 'private', knownBy: ['林栖', '零号'], replaceKnowers: true }] }),
    });
    assert.deepEqual(privateFactState.state.epistemicFacts.find((fact) => fact.factId === 'fact_p3')?.knownBy, ['林栖']);

    // Seed a synthetic turn + FloorMemory directly in sqlite to verify Memory GET/PATCH/DELETE APIs
    const directStore = new SaveStore(path.join(SAVES_DIR, `${createdSaveId}.sqlite`));
    const t1 = directStore.appendTurn({
      parentId: createdSave.meta.headTurnId,
      userInput: '测试查询旧港账本',
      actionIntent: { text: '测试查询旧港账本' },
      proseText: '林栖翻开了旧港酒馆的加密账本。',
      directorSheet: null,
      activatedLoreIds: ['ent_base'],
      metrics: { proseChars: 16 },
    });
    const fm = directStore.upsertFloorMemory({
      turnId: t1.id,
      turnIndex: 1,
      eraDate: '2099-11-04',
      location: '下城九区·旧港酒馆',
      summary: '林栖从阿凯手中拿到旧港加密账本',
      arcTag: '芯片失窃案',
      presentEntities: ['林栖', '阿凯'],
      mentionedEntities: ['零号'],
      locations: ['旧港酒馆'],
      keyActions: [],
      exactQuotes: [],
      commitments: ['明晚结清尾款'],
      infoTransfers: [],
    });
    const seededVolume = directStore.appendL2Volume({
      volumeIndex: 1,
      fromTurnIndex: 0,
      toTurnIndex: 1,
      toTurnId: t1.id,
      title: '旧港开局卷',
      summaryText: '林栖在旧港酒馆取得加密账本，并准备与零号交接神经芯片。',
    });
    directStore.close();

    const patchedVolume = await reqJson<{ ok: boolean; volume: { id: string; title: string; summaryText: string } }>(
      `${baseUrl}/api/saves/${createdSaveId}/volumes/${seededVolume.id}`,
      { method: 'PATCH', body: JSON.stringify({ title: '旧港开局卷（修订）', summaryText: '林栖在旧港酒馆取得加密账本，确认账本遭到篡改，并准备与零号交接神经芯片。' }) },
    );
    assert.equal(patchedVolume.ok, true);
    assert.equal(patchedVolume.volume.title, '旧港开局卷（修订）');
    const invalidVolumeTitle = await fetch(`${baseUrl}/api/saves/${createdSaveId}/volumes/${seededVolume.id}`, {
      method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: '', summaryText: '这是一段足够长的卷宗摘要内容用于校验空标题场景。' }),
    });
    assert.equal(invalidVolumeTitle.status, 400);
    const invalidVolumeSummary = await fetch(`${baseUrl}/api/saves/${createdSaveId}/volumes/${seededVolume.id}`, {
      method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: '短摘要', summaryText: '太短' }),
    });
    assert.equal(invalidVolumeSummary.status, 400);
    const missingVolume = await fetch(`${baseUrl}/api/saves/${createdSaveId}/volumes/vol_missing`, {
      method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: '不存在', summaryText: '这是一段足够长的卷宗摘要内容用于校验不存在场景。' }),
    });
    assert.equal(missingVolume.status, 404);

    const memList = await reqJson<{ memories: Array<{ id: string; summary: string }>; arcTags: string[] }>(
      `${baseUrl}/api/saves/${createdSaveId}/memories?arcTag=${encodeURIComponent('芯片失窃案')}`,
    );
    assert.equal(memList.memories.length, 1);
    assert.ok(memList.arcTags.includes('芯片失窃案'));

    const patchedMem = await reqJson<{ memory: { summary: string; arcTag: string } }>(
      `${baseUrl}/api/saves/${createdSaveId}/memories/${fm.id}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ summary: '【人工纠错】林栖确认账本已被篡改', arcTag: '账本篡改线' }),
      },
    );
    assert.equal(patchedMem.memory.summary, '【人工纠错】林栖确认账本已被篡改');
    assert.equal(patchedMem.memory.arcTag, '账本篡改线');

    const inspectList = await reqJson<{ turns: Array<{ turnId: string; turnIndex: number }> }>(
      `${baseUrl}/api/saves/${createdSaveId}/inspect/list`,
    );
    assert.equal(inspectList.turns.length, 1);

    // 3.5 Batch 3 分页与懒加载分支树/事件审计 API 验证
    const pagedDetail = await reqJson<{
      turns: Array<{ turnIndex: number }>;
      totalTurns: number;
      hasMoreBefore: boolean;
      oldestLoadedTurnIndex: number;
      newestLoadedTurnIndex: number;
      tree?: unknown[];
    }>(`${baseUrl}/api/saves/${createdSaveId}?limit=1`);
    assert.equal(pagedDetail.turns.length, 1, 'limit=1 时应仅返回最新 1 回');
    assert.equal(pagedDetail.turns[0].turnIndex, 1);
    assert.equal(pagedDetail.totalTurns, 1);
    assert.equal(pagedDetail.hasMoreBefore, true);
    assert.equal(pagedDetail.oldestLoadedTurnIndex, 1);
    assert.equal(pagedDetail.newestLoadedTurnIndex, 1);
    assert.equal(pagedDetail.tree, undefined, '默认详情接口不应返回完整 tree');

    const olderPage = await reqJson<{
      turns: Array<{ turnIndex: number }>;
      hasMoreBefore: boolean;
      hasMoreAfter: boolean;
    }>(`${baseUrl}/api/saves/${createdSaveId}/turns?beforeTurnIndex=1&limit=10`);
    assert.equal(olderPage.turns.length, 1);
    assert.equal(olderPage.turns[0].turnIndex, 0);
    assert.equal(olderPage.hasMoreBefore, false);
    assert.equal(olderPage.hasMoreAfter, true);

    const treeRes = await reqJson<{ tree: unknown[]; totalNodes: number }>(
      `${baseUrl}/api/saves/${createdSaveId}/tree`,
    );
    assert.equal(treeRes.totalNodes, 2);
    const treeTocRes = await reqJson<{
      tocItems: Array<{ turnId: string; turnIndex: number; bookmarked: boolean; prosePreview: string }>;
    }>(`${baseUrl}/api/saves/${createdSaveId}/tree?toc=1`);
    assert.equal(treeTocRes.tocItems.length, treeRes.totalNodes, 'GET /tree?toc=1 必须返回完整血统目录条目');
    assert.ok(treeTocRes.tocItems.some((item) => item.turnId === t1.id), '目录必须覆盖真实血统回合');
    const searchProseRes = await reqJson<{ hits: Array<{ turnId: string; matchSource: string }> }>(
      `${baseUrl}/api/saves/${createdSaveId}/search?q=${encodeURIComponent('加密账本')}&matchIn=prose`,
    );
    assert.ok(searchProseRes.hits.length >= 1 && searchProseRes.hits.every((hit) => hit.matchSource === 'prose'), 'GET /search matchIn=prose 必须只匹配正文');
    const searchUserRes = await reqJson<{ hits: Array<{ turnId: string; matchSource: string }> }>(
      `${baseUrl}/api/saves/${createdSaveId}/search?q=${encodeURIComponent('加密账本')}&matchIn=user`,
    );
    assert.equal(searchUserRes.hits.length, 0, 'GET /search matchIn=user 不得命中仅存在于正文的关键词');
    const invalidMatchIn = await fetch(
      `${baseUrl}/api/saves/${createdSaveId}/search?q=${encodeURIComponent('加密账本')}&matchIn=bogus`,
    );
    assert.equal(invalidMatchIn.status, 400, 'GET /search 非法 matchIn 必须返回 400');
    const createdBookmark = await reqJson<{ bookmark: { id: string; turnId: string } }>(
      `${baseUrl}/api/saves/${createdSaveId}/bookmarks`,
      {
        method: 'POST',
        body: JSON.stringify({ turnId: t1.id, note: 'TOC 收藏验证', tags: ['P3'] }),
      },
    );
    assert.ok(createdBookmark.bookmark.id);
    const searchBookmarkRes = await reqJson<{ hits: Array<{ turnId: string }> }>(
      `${baseUrl}/api/saves/${createdSaveId}/search?q=${encodeURIComponent('加密账本')}&matchIn=prose&bookmarkedOnly=1`,
    );
    assert.ok(searchBookmarkRes.hits.some((hit) => hit.turnId === t1.id), 'GET /search bookmarkedOnly=1 必须只返回已收藏回合');
    const treeTocAfterBookmark = await reqJson<{ tocItems: Array<{ turnId: string; bookmarked: boolean }> }>(
      `${baseUrl}/api/saves/${createdSaveId}/tree?toc=1`,
    );
    assert.equal(
      treeTocAfterBookmark.tocItems.find((item) => item.turnId === t1.id)?.bookmarked,
      true,
      '目录 toc 条目必须同步收藏态',
    );

    const eventsRes = await reqJson<{ events: unknown[]; total: number; hasMore: boolean }>(
      `${baseUrl}/api/saves/${createdSaveId}/events?limit=10&offset=0`,
    );
    assert.ok(eventsRes.total >= 2 && eventsRes.events.length >= 2);

    await reqJson(`${baseUrl}/api/saves/${createdSaveId}/memories/${fm.id}`, { method: 'DELETE' });
    const afterDelMem = await reqJson<{ memories: unknown[] }>(`${baseUrl}/api/saves/${createdSaveId}/memories`);
    assert.equal(afterDelMem.memories.length, 0);

    await reqJson(`${baseUrl}/api/saves/${createdSaveId}`, { method: 'DELETE' });
    createdSaveId = '';

    // ==================== 3.6 v0.16 缺陷修复回归断言（meta/uiConfig、秘密词条默认、最后模块、存档预设校验、lint 差量、超时边界、UI 状态清理） ====================
    console.log('--- [3.6] 验证 v0.16 缺陷修复回归断言 ---');
    // 3.6.1 PATCH meta 支持 uiConfig:null 清空与 coverAsset 空串删键
    const clearedUiConfigRes = await reqJson<{ meta: WorldPackMeta }>(
      `${baseUrl}/api/worldpacks/${tempWpId}/meta`,
      { method: 'PATCH', body: JSON.stringify({ uiConfig: null }) },
    );
    assert.equal(Object.hasOwn(clearedUiConfigRes.meta, 'uiConfig'), false, 'PATCH meta uiConfig:null 必须删除 uiConfig 键');
    const setCoverRes = await reqJson<{ meta: WorldPackMeta }>(
      `${baseUrl}/api/worldpacks/${tempWpId}/meta`,
      { method: 'PATCH', body: JSON.stringify({ uiConfig: { coverAsset: 'covers/verify-cover.png' } }) },
    );
    assert.equal(setCoverRes.meta.uiConfig?.coverAsset, 'covers/verify-cover.png', 'uiConfig coverAsset 必须可写入');
    const clearedCoverRes = await reqJson<{ meta: WorldPackMeta }>(
      `${baseUrl}/api/worldpacks/${tempWpId}/meta`,
      { method: 'PATCH', body: JSON.stringify({ uiConfig: { coverAsset: '' } }) },
    );
    assert.equal(
      Boolean(clearedCoverRes.meta.uiConfig && 'coverAsset' in clearedCoverRes.meta.uiConfig),
      false,
      'uiConfig coverAsset 空串必须删除 coverAsset 键',
    );
    await reqJson<{ meta: WorldPackMeta }>(
      `${baseUrl}/api/worldpacks/${tempWpId}/meta`,
      { method: 'PATCH', body: JSON.stringify({ uiConfig: { coverAsset: 'covers/verify-cover.png' } }) },
    );
    const clearedCoverNullRes = await reqJson<{ meta: WorldPackMeta }>(
      `${baseUrl}/api/worldpacks/${tempWpId}/meta`,
      { method: 'PATCH', body: JSON.stringify({ uiConfig: { coverAsset: null } }) },
    );
    assert.equal(
      Boolean(clearedCoverNullRes.meta.uiConfig && 'coverAsset' in clearedCoverNullRes.meta.uiConfig),
      false,
      'uiConfig coverAsset null 必须返回 200 并删除 coverAsset 键',
    );

    // 3.6.2 secret 词条未传 directoryVisibility 时默认 hidden
    const secretVerifyEnt = await reqJson<{ entity: WorldPackEntity }>(
      `${baseUrl}/api/worldpacks/${tempWpId}/entities`,
      {
        method: 'POST',
        body: JSON.stringify({
          comment: '临时秘密词条',
          category: 'secret',
          card: '秘密摘要',
          content: '秘密正文',
          keywords: ['临时秘密'],
        }),
      },
    );
    assert.equal(secretVerifyEnt.entity.directoryVisibility, 'hidden', 'secret 词条未传 directoryVisibility 时默认必须为 hidden');
    await reqJson(`${baseUrl}/api/worldpacks/${tempWpId}/entities/${secretVerifyEnt.entity.id}`, { method: 'DELETE' });

    // 3.6.3 最后 1 条预设模块不可删除
    const lastModPreset = await reqJson<{ preset: { id: string } }>(`${baseUrl}/api/presets`, {
      method: 'POST',
      body: JSON.stringify({ name: `P3 最后模块保护_${runTag}` }),
    });
    createdPresetId = lastModPreset.preset.id;
    const lastModDetail = await reqJson<{ preset: { modules: Array<{ id: string }> } }>(
      `${baseUrl}/api/presets/${createdPresetId}`,
    );
    assert.ok(lastModDetail.preset.modules.length >= 1, '新建预设必须至少包含 1 条模块');
    for (let i = 0; i < lastModDetail.preset.modules.length - 1; i += 1) {
      await reqJson(`${baseUrl}/api/presets/${createdPresetId}/modules/${lastModDetail.preset.modules[i].id}`, {
        method: 'DELETE',
      });
    }
    const lastModuleId = lastModDetail.preset.modules[lastModDetail.preset.modules.length - 1].id;
    const lastModuleDeleteRes = await fetch(`${baseUrl}/api/presets/${createdPresetId}/modules/${lastModuleId}`, {
      method: 'DELETE',
    });
    assert.equal(lastModuleDeleteRes.status, 400, '删除最后 1 条预设模块必须返回 400');
    assert.equal(
      ((await lastModuleDeleteRes.json()) as { code?: string }).code,
      'LAST_MODULE_PROTECTED',
      '删除最后 1 条预设模块必须返回 LAST_MODULE_PROTECTED',
    );
    await reqJson(`${baseUrl}/api/presets/${createdPresetId}`, { method: 'DELETE' });
    createdPresetId = '';

    // 3.6.4 PATCH /api/saves/:id presetId 404 / 跨作品 400 校验
    const crossImportRes = await reqJson<{ id: string; bundledPresetId?: string }>(
      `${baseUrl}/api/worldpacks/import-json`,
      { method: 'POST', body: JSON.stringify(formalExport) },
    );
    createdImportedWpId = crossImportRes.id;
    const crossOwnedPresetId = crossImportRes.bundledPresetId;
    assert.ok(crossOwnedPresetId, '跨作品校验夹具必须生成专属预设');
    const presetPatchSave = await reqJson<{ meta: { id: string } }>(`${baseUrl}/api/saves`, {
      method: 'POST',
      body: JSON.stringify({ worldPackId: tempWpId, openingId: 'op_1', title: 'P3 预设校验临时档' }),
    });
    createdSaveId = presetPatchSave.meta.id;
    const missingPresetPatchRes = await fetch(`${baseUrl}/api/saves/${createdSaveId}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ presetId: `preset_missing_${Date.now()}` }),
    });
    assert.equal(missingPresetPatchRes.status, 404, 'PATCH 存档传入不存在的 presetId 必须返回 404');
    const crossPresetPatchRes = await fetch(`${baseUrl}/api/saves/${createdSaveId}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ presetId: crossOwnedPresetId }),
    });
    assert.equal(crossPresetPatchRes.status, 400, 'PATCH 存档传入他作专属 presetId 必须返回 400');
    await reqJson(`${baseUrl}/api/saves/${createdSaveId}`, { method: 'DELETE' });
    createdSaveId = '';
    await reqJson(`${baseUrl}/api/worldpacks/${createdImportedWpId}`, { method: 'DELETE' });
    createdImportedWpId = '';

    // 3.6.5 POST lint 基线无关 error 不得进入 blockingErrors
    const baselineBadEnt = await reqJson<{ entity: WorldPackEntity }>(
      `${baseUrl}/api/worldpacks/${tempWpId}/entities`,
      {
        method: 'POST',
        body: JSON.stringify({
          id: `ent_verify_baseline_bad_${runTag}`,
          comment: '基线坏区词条',
          category: 'item',
          card: '基线错误夹具',
          content: '用于触发无关基线 error 的临时词条。',
          region: '不存在的验证大区',
        }),
      },
    );
    const lintTargetEnt = await reqJson<{ entity: WorldPackEntity }>(
      `${baseUrl}/api/worldpacks/${tempWpId}/entities`,
      {
        method: 'POST',
        body: JSON.stringify({
          id: `ent_verify_lint_target_${runTag}`,
          comment: '差量检查目标词条',
          category: 'item',
          card: '目标词条',
          content: '用于验证差量 blockingErrors 的目标词条。',
          region: '下城九区',
        }),
      },
    );
    const baselineLint = await reqJson<{ report: { errors: Array<{ code: string; targetId: string }> } }>(
      `${baseUrl}/api/worldpacks/${tempWpId}/lint`,
    );
    assert.ok(
      baselineLint.report.errors.some((issue) => issue.code === 'UNKNOWN_REGION' && issue.targetId === baselineBadEnt.entity.id),
      '基线体检必须包含无关词条的 UNKNOWN_REGION error',
    );
    const deltaLint = await reqJson<{ blockingErrors: Array<{ code: string; targetId: string }> }>(
      `${baseUrl}/api/worldpacks/${tempWpId}/lint`,
      {
        method: 'POST',
        body: JSON.stringify({ entity: { ...lintTargetEnt.entity, shortHook: '仅更新无害短钩子' } }),
      },
    );
    assert.equal(deltaLint.blockingErrors.length, 0, '修改另一实体时不得因无关基线 error 产生 blockingErrors');
    // 负例 1：提交自身含 error 的实体时，blockingErrors 必须非空
    const selfErrorLint = await reqJson<{ blockingErrors: Array<{ code: string; targetId: string }> }>(
      `${baseUrl}/api/worldpacks/${tempWpId}/lint`,
      {
        method: 'POST',
        body: JSON.stringify({ entity: baselineBadEnt.entity }),
      },
    );
    assert.ok(
      selfErrorLint.blockingErrors.some((issue) => issue.targetId === baselineBadEnt.entity.id),
      '提交自身含 error 的实体时必须进入 blockingErrors',
    );
    // 负例 2：实体已有某 code 的基线 error 时，修改 meta 新增同 code::targetId 但不同 message 的 error 也必须被 blockingErrors 捕获
    const wpBeforeMultiErr = await reqJson<{ meta: WorldPackMeta }>(`${baseUrl}/api/worldpacks/${tempWpId}`);
    const multiErrEnt = await reqJson<{ entity: WorldPackEntity }>(
      `${baseUrl}/api/worldpacks/${tempWpId}/entities`,
      {
        method: 'POST',
        body: JSON.stringify({
          id: `ent_verify_multi_err_${runTag}`,
          comment: '双引用数值词条',
          category: 'rule',
          card: '双引用',
          content: '测试同 code 不同 message 的差量拦截。',
          activationPolicy: 'auto',
          triggers: {
            metricChecks: [
              { scope: 'protagonist', key: 'missing_baseline_meter', op: 'gte', value: 1 },
              { scope: 'protagonist', key: 'verify_good_meter', op: 'gte', value: 1 },
            ],
          },
        }),
      },
    );
    const savedMeters = wpBeforeMultiErr.meta.meters || [];
    const savedCaps = wpBeforeMultiErr.meta.capabilities;
    await reqJson(`${baseUrl}/api/worldpacks/${tempWpId}/meta`, {
      method: 'PATCH',
      body: JSON.stringify({
        meters: [...savedMeters, { key: 'verify_good_meter', label: '测试数值', defaultValue: 0 }],
        capabilities: { ...(savedCaps || {}), entityMetrics: { ...(savedCaps?.entityMetrics || {}), protagonist: true } },
      }),
    });
    const dropMeterLint = await reqJson<{ blockingErrors: Array<{ code: string; targetId: string; message: string }> }>(
      `${baseUrl}/api/worldpacks/${tempWpId}/lint`,
      {
        method: 'POST',
        body: JSON.stringify({
          meta: {
            meters: savedMeters,
          },
        }),
      },
    );
    assert.ok(
      dropMeterLint.blockingErrors.some(
        (issue) =>
          issue.code === 'DANGLING_METRIC_KEY' &&
          issue.targetId === multiErrEnt.entity.id &&
          issue.message.includes('verify_good_meter'),
      ),
      '实体已有同 code 基线 error 时，删除其引用的合法数值仍必须触发 blockingErrors',
    );
    await reqJson(`${baseUrl}/api/worldpacks/${tempWpId}/entities/${multiErrEnt.entity.id}`, { method: 'DELETE' });
    await reqJson(`${baseUrl}/api/worldpacks/${tempWpId}/meta`, {
      method: 'PATCH',
      body: JSON.stringify({ meters: savedMeters, capabilities: savedCaps }),
    });
    await reqJson(`${baseUrl}/api/worldpacks/${tempWpId}/entities/${baselineBadEnt.entity.id}`, { method: 'DELETE' });
    await reqJson(`${baseUrl}/api/worldpacks/${tempWpId}/entities/${lintTargetEnt.entity.id}`, { method: 'DELETE' });

    // 3.6.6 PATCH /api/settings 各通道超时上下限校验返回 400
    for (const [channel, badTimeout] of [
      ['writer', 5000],
      ['logic', 700000],
      ['fastRewrite', 2000],
      ['embedding', 200000],
      ['rerank', 200000],
      ['jev', 1000],
    ] as const) {
      const timeoutRes = await fetch(`${baseUrl}/api/settings`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ models: { [channel]: { timeoutMs: badTimeout } } }),
      });
      assert.equal(timeoutRes.status, 400, `${channel} 通道超时越界必须返回 400`);
      const timeoutBody = (await timeoutRes.json()) as { code?: string };
      assert.equal(timeoutBody.code, 'INVALID_TIMEOUT_MS', `${channel} 通道超时越界必须返回 INVALID_TIMEOUT_MS`);
    }

    // 3.6.7 dropUiStateForWorldPack 同步清理 pinnedWorldPackIds
    await reqJson(`${baseUrl}/api/ui-state`, {
      method: 'PUT',
      body: JSON.stringify({ shelf: { pinnedWorldPackIds: [tempWpId] } }),
    });
    dropUiStateForWorldPack(tempWpId);
    const uiAfterDrop = await reqJson<{ shelf: { pinnedWorldPackIds: string[] } }>(`${baseUrl}/api/ui-state`);
    assert.equal(
      uiAfterDrop.shelf.pinnedWorldPackIds.includes(tempWpId),
      false,
      'dropUiStateForWorldPack 必须同步移除 shelf.pinnedWorldPackIds 中的作品 ID',
    );
    // 3.6.8 HTTP 端到端验证 POST state-events 清空动态实体 owner/region/count 与 promote-entity 角色清空 region
    const clearSaveRes = await reqJson<{ meta: { id: string } }>(`${baseUrl}/api/saves`, {
      method: 'POST',
      body: JSON.stringify({ worldPackId: tempWpId, openingId: 'op_1', title: 'P3 清空语义临时档' }),
    });
    createdSaveId = clearSaveRes.meta.id;
    await reqJson(`${baseUrl}/api/saves/${createdSaveId}/state-events`, {
      method: 'POST',
      body: JSON.stringify({
        events: [
          {
            type: 'WORLD_ENTITY_UPSERTED',
            kind: 'item',
            name: '验收信物',
            status: 'active',
            region: '下城九区',
            owner: '林晚',
            count: 3,
            summary: '初始信物',
          },
          {
            type: 'NPC_CREATED',
            name: '验收NPC',
            tier: 'promoted',
            role: '路人',
            attitude: '平淡',
            delta: '初见',
            region: '下城九区',
          },
        ],
      }),
    });
    const afterClearEv = await reqJson<{ state: { worldEntities?: Record<string, Record<string, unknown>> } }>(
      `${baseUrl}/api/saves/${createdSaveId}/state-events`,
      {
        method: 'POST',
        body: JSON.stringify({
          events: [
            {
              type: 'WORLD_ENTITY_UPSERTED',
              kind: 'item',
              name: '验收信物',
              count: null,
              owner: '',
              region: '',
              summary: '清空数量物主大区',
            },
          ],
        }),
      },
    );
    const clearedItem = Object.values(afterClearEv.state.worldEntities || {}).find((e) =>
      String(e.name || '').includes('验收信物'),
    );
    assert.ok(clearedItem, '清空后应仍保留验收信物');
    assert.equal(Object.hasOwn(clearedItem!, 'count'), false, 'HTTP state-events count:null 必须删除 count');
    assert.equal(Object.hasOwn(clearedItem!, 'owner'), false, 'HTTP state-events owner:"" 必须删除 owner');
    assert.equal(Object.hasOwn(clearedItem!, 'region'), false, 'HTTP state-events region:"" 必须删除 region');
    const promoteCharClearRes = await reqJson<{
      persistedEntity?: { id: string; region?: string };
      state: { characters: Record<string, { region?: string }> };
    }>(`${baseUrl}/api/saves/${createdSaveId}/promote-entity`, {
      method: 'POST',
      body: JSON.stringify({
        targetType: 'character',
        mode: 'worldpack',
        name: '验收NPC',
        region: '',
        card: '测试角色摘要',
        content: '测试角色详情',
      }),
    });
    assert.equal(promoteCharClearRes.persistedEntity?.region, undefined, 'promote-entity 角色 region:"" 必须清空静态词条 region');
    assert.equal(
      Object.hasOwn(promoteCharClearRes.state.characters['验收NPC'] || {}, 'region'),
      false,
      'promote-entity 角色 region:"" 必须清空运行态角色 region',
    );
    if (promoteCharClearRes.persistedEntity?.id) {
      await reqJson(`${baseUrl}/api/worldpacks/${tempWpId}/entities/${promoteCharClearRes.persistedEntity.id}`, {
        method: 'DELETE',
      });
    }
    await reqJson(`${baseUrl}/api/saves/${createdSaveId}`, { method: 'DELETE' });
    createdSaveId = '';
    console.log('✅ [3.6] v0.16 缺陷修复回归断言全部通过！\n');

    console.log('✅ [3/4] 全部 P3.1 REST CRUD 端点（WorldPack/Presets/Saves/Memories/OpenLoops/Settings/Inspect）实测 100% 通过！\n');

    // ==================== 4. 轻量模型连通体检实测 ====================
    console.log('--- [4/4] 验证多模型连通体检端点（POST /api/settings/test-models） ---');
    const probeRes = await reqJson<{ results: Array<{ key: string; ok: boolean; latencyMs: number; message: string }> }>(
      `${baseUrl}/api/settings/test-models`,
      {
        method: 'POST',
        body: JSON.stringify({ target: 'jev' }),
      },
    );
    assert.equal(probeRes.results.length, 1);
    console.log(
      `   [probe jev] ok=${probeRes.results[0].ok} | latency=${probeRes.results[0].latencyMs}ms | msg=${probeRes.results[0].message}`,
    );
    console.log('✅ [4/4] 模型连通体检链路验证通过！\n');
  } finally {
    serverProc.kill();
    await new Promise((r) => setTimeout(r, 400));

    // 还原 settings 文件并清理所有临时测试产物，保证磁盘零残留
    if (settingsBackup !== null) {
      fs.writeFileSync(ENGINE_SETTINGS_PATH, settingsBackup, 'utf8');
    } else if (fs.existsSync(ENGINE_SETTINGS_PATH)) {
      fs.unlinkSync(ENGINE_SETTINGS_PATH);
    }
    if (uiStateBackup !== null) {
      fs.writeFileSync(UI_STATE_PATH, uiStateBackup, 'utf8');
    } else if (fs.existsSync(UI_STATE_PATH)) {
      fs.unlinkSync(UI_STATE_PATH);
    }

    for (const ext of ['', '-wal', '-shm']) {
      if (fs.existsSync(tempWpPath + ext)) fs.unlinkSync(tempWpPath + ext);
    }
    if (createdImportedWpId) {
      const importedPath = path.join(WORLDPACKS_DIR, `${createdImportedWpId}.worldpack.sqlite`);
      for (const ext of ['', '-wal', '-shm']) {
        if (fs.existsSync(importedPath + ext)) fs.unlinkSync(importedPath + ext);
      }
    }
    if (createdSaveId) {
      const sp = path.join(SAVES_DIR, `${createdSaveId}.sqlite`);
      for (const ext of ['', '-wal', '-shm']) {
        if (fs.existsSync(sp + ext)) fs.unlinkSync(sp + ext);
      }
    }
    if (createdPresetId) {
      const pp = path.join(PRESETS_DIR, `${createdPresetId}.preset.json`);
      if (fs.existsSync(pp)) fs.unlinkSync(pp);
    }
  }

  console.log('🎉 Phase 3 全栈自动化验收套件（4/4）100% 通过！');
}

main().catch((err) => {
  console.error('❌ Phase 3 验收失败:', err);
  process.exit(1);
});
