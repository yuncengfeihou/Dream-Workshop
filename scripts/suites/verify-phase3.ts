import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_TERMINOLOGY, resolveUiTheme, THEME_PRESETS } from '../../src/shared/themes.js';
import type { LiveWorldState, WorldPackEntity, WorldPackMeta, WorldPackOpening } from '../../src/shared/types.js';
import { ENGINE_SETTINGS_PATH, PRESETS_DIR, PROJECT_ROOT, SAVES_DIR, UI_STATE_PATH, WORLDPACKS_DIR } from '../../src/server/config.js';
import { SaveStore } from '../../src/server/db/save-store.js';
import { WorldPackStore } from '../../src/server/db/worldpack.js';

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

  // ==================== 1. 全源码（含前端）零具体作品硬编码审计 ====================
  console.log('--- [1/4] 验证全源码（shared + server + web）零作品专名硬编码 ---');
  const allSrcFiles = [
    ...walkTsFiles(path.join(PROJECT_ROOT, 'src', 'shared')),
    ...walkTsFiles(path.join(PROJECT_ROOT, 'src', 'server'), ['importers']),
    ...walkTsFiles(path.join(PROJECT_ROOT, 'src', 'web')),
  ];
  const forbiddenRegex = /顾清晏|纪铮|姜念之|李昭|松筠阁|文州林氏|2500–4000|6–18 字/;
  const violations: string[] = [];
  for (const fp of allSrcFiles) {
    const content = fs.readFileSync(fp, 'utf8');
    const m = content.match(forbiddenRegex);
    if (m) violations.push(`${path.relative(PROJECT_ROOT, fp)}: 命中「${m[0]}」`);
  }
  assert.equal(violations.length, 0, `发现作品硬编码：\n${violations.join('\n')}`);
  console.log(`✅ [1/4] 扫描 ${allSrcFiles.length} 个前后端源码文件：0 处作品硬编码！\n`);

  // ==================== 2. P3.3 声明式题材皮肤与术语词典验证 ====================
  console.log('--- [2/4] 验证 P3.3 通用中性默认 UI 与声明式题材皮肤/术语切换 ---');
  assert.equal(Object.keys(THEME_PRESETS).length, 4, '应内置 4 套主题预设');

  // 2a. 无 uiConfig 的现代/原创卡 → 默认 modern_neutral + 中性术语
  const neutralTheme = resolveUiTheme(undefined);
  assert.equal(neutralTheme.presetId, 'modern_neutral');
  assert.equal(neutralTheme.terminology.turnUnit, DEFAULT_TERMINOLOGY.turnUnit);
  assert.equal(neutralTheme.terminology.submitAction, '发送');
  assert.equal(neutralTheme.terminology.saveUnit, '存档');

  // 2b. 作品切换配色皮肤，并按需合并可选 terminology 称谓覆写
  const jdWp = new WorldPackStore(path.join(WORLDPACKS_DIR, 'jiang_daren.worldpack.sqlite'));
  const jdMeta = jdWp.getMeta();
  jdWp.close();
  const jdTheme = resolveUiTheme(jdMeta.uiConfig);
  assert.equal(jdTheme.presetId, 'classic_ink', '《姜大人》应自动加载 classic_ink 皮肤');
  assert.equal(jdTheme.terminology.turnUnit, jdMeta.uiConfig?.terminology?.turnUnit?.trim() || DEFAULT_TERMINOLOGY.turnUnit);
  assert.equal(jdTheme.terminology.submitAction, jdMeta.uiConfig?.terminology?.submitAction?.trim() || DEFAULT_TERMINOLOGY.submitAction);
  assert.equal(jdTheme.terminology.saveUnit, jdMeta.uiConfig?.terminology?.saveUnit?.trim() || DEFAULT_TERMINOLOGY.saveUnit);

  // 2c. 赛博测试卡（含部分自定义术语覆写）+ 用户手动覆写测试
  const cyberTheme = resolveUiTheme({
    themePreset: 'cyber_terminal',
    terminology: { turnUnit: '周期' },
  });
  assert.equal(cyberTheme.presetId, 'cyber_terminal');
  assert.equal(cyberTheme.terminology.turnUnit, '周期');
  assert.equal(cyberTheme.terminology.submitAction, DEFAULT_TERMINOLOGY.submitAction);
  assert.equal(cyberTheme.terminology.saveUnit, DEFAULT_TERMINOLOGY.saveUnit);

  const userForcedTheme = resolveUiTheme(jdMeta.uiConfig, {
    themePreset: 'parchment_fantasy',
    colorMode: 'light',
  });
  assert.equal(userForcedTheme.presetId, 'parchment_fantasy');
  assert.equal(userForcedTheme.colorMode, 'light');
  console.log('✅ [2/4] 4 套主题预设 + 中性默认术语 + 《姜大人》自动换肤 + 赛博/覆写全部通过！\n');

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
    schemaVersion: 3,
    id: tempWpId,
    title: '霓虹终端 · Phase3 验证卡',
    subtitle: '用于自动化检验 P3.1 CRUD 与赛博主题皮肤',
    author: 'Phase3 Suite',
    genre: '赛博朋克',
    workKind: 'original',
    protagonistName: '林栖',
    headerFormatHint: '〔2099-11-04 · 地点 · 天气〕',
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
      safetyNailsDefault: [],
      optionDimensions: ['调查', '交涉'],
    },
    phaseNames: { 1: '第一阶段·雾夜' },
    sceneChoicesByPhase: {},
    guardrailRules: [],
    styleFingerprint: { targetMinChars: 900, actionRepeatBlacklist: [] },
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
    {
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
      constant: false,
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
    initialState: tempInitState,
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
        body: JSON.stringify({ retrieval: { windowMinTurns: 6, enableOptions: false } }),
      },
    );
    assert.equal(patchedSettings.retrieval.windowMinTurns, 6);
    assert.equal('enableOptions' in patchedSettings.retrieval, false, '旧 enableOptions 必须被忽略');
    await reqJson(`${baseUrl}/api/settings`, {
      method: 'PATCH',
      body: JSON.stringify({ retrieval: { enableOptions: false } }),
    });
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

    const invalidWriterEffort = await reqJson<{ models: { writer: { effort?: string } } }>(
      `${baseUrl}/api/settings`,
      {
        method: 'PATCH',
        body: JSON.stringify({ models: { writer: { effort: 'ultra' } } }),
      },
    );
    assert.equal(invalidWriterEffort.models.writer.effort, 'high', '非法 writer effort 不得覆盖旧值');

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
      initialState: LiveWorldState;
      openings: WorldPackOpening[];
      entities: WorldPackEntity[];
    }>(`${baseUrl}/api/worldpacks/${tempWpId}/export-json`);
    assert.equal(exportedForImport.format, 'dreamforge-worldpack-json');
    assert.equal(exportedForImport.version, 2);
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

    const updatedMeta = await reqJson<{ meta: WorldPackMeta }>(`${baseUrl}/api/worldpacks/${tempWpId}/meta`, {
      method: 'PATCH',
      body: JSON.stringify({ subtitle: '已通过 P3.1 API 修改' }),
    });
    assert.equal(updatedMeta.meta.subtitle, '已通过 P3.1 API 修改');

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

    const patchedInitialState = await reqJson<{
      initialState: LiveWorldState;
      meta: WorldPackMeta;
    }>(`${baseUrl}/api/worldpacks/${tempWpId}/initial-state`, {
      method: 'PATCH',
      body: JSON.stringify({
        protagonist: {
          health: '轻度疲劳',
          currentFocus: '核查失窃核心芯片线索与浮空塔停机坪的入侵记录',
        },
      }),
    });
    assert.equal(patchedInitialState.initialState.protagonist.currentFocus, '核查失窃核心芯片线索与浮空塔停机坪的入侵记录');

    const invalidInitialStateRes = await fetch(`${baseUrl}/api/worldpacks/${tempWpId}/initial-state`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ world: { phase: 0 } }),
    });
    assert.equal(invalidInitialStateRes.status, 400, '非法初始状态必须被 Zod 校验拦截');

    const clearedInitialState = await reqJson<{ initialState: LiveWorldState }>(
      `${baseUrl}/api/worldpacks/${tempWpId}/initial-state`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          world: { region: null },
          protagonist: { age: 25, baseAge: 25, rankTitle: null, health: null },
        }),
      },
    );
    assert.equal(clearedInitialState.initialState.world.region, undefined);
    assert.equal(clearedInitialState.initialState.protagonist.rankTitle, undefined);
    assert.equal(clearedInitialState.initialState.protagonist.health, undefined);
    assert.equal(clearedInitialState.initialState.protagonist.age, 25);
    assert.equal(clearedInitialState.initialState.protagonist.baseAge, 25);

    const setNullableMeta = await reqJson<{ meta: WorldPackMeta }>(
      `${baseUrl}/api/worldpacks/${tempWpId}/meta`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          styleFingerprint: { targetMaxChars: 300 },
          calendarConfig: {
            fallbackRuleText: '测试',
            childTracker: { characterName: '零号', label: '幼体' },
          },
        }),
      },
    );
    assert.equal(setNullableMeta.meta.styleFingerprint.targetMaxChars, 300);
    assert.equal(setNullableMeta.meta.calendarConfig.fallbackRuleText, '测试');
    assert.equal(setNullableMeta.meta.calendarConfig.childTracker?.characterName, '零号');

    const clearedNullableMeta = await reqJson<{ meta: WorldPackMeta }>(
      `${baseUrl}/api/worldpacks/${tempWpId}/meta`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          styleFingerprint: { targetMaxChars: null },
          calendarConfig: {
            fallbackRuleText: null,
            childTracker: null,
          },
        }),
      },
    );
    assert.equal(clearedNullableMeta.meta.styleFingerprint.targetMaxChars, undefined);
    assert.equal(clearedNullableMeta.meta.calendarConfig.fallbackRuleText, undefined);
    assert.equal(clearedNullableMeta.meta.calendarConfig.childTracker, undefined);
    const rereadAfterClear = await reqJson<{ meta: WorldPackMeta; initialState: LiveWorldState }>(
      `${baseUrl}/api/worldpacks/${tempWpId}`,
    );
    assert.equal(rereadAfterClear.meta.styleFingerprint.targetMaxChars, undefined);
    assert.equal(rereadAfterClear.meta.calendarConfig.fallbackRuleText, undefined);
    assert.equal(rereadAfterClear.meta.calendarConfig.childTracker, undefined);
    assert.equal(rereadAfterClear.initialState.world.region, undefined);
    assert.equal(rereadAfterClear.initialState.protagonist.rankTitle, undefined);
    assert.equal(rereadAfterClear.initialState.protagonist.health, undefined);

    const simRes = await reqJson<{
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
    assert.equal(simRes.currentRegion, '下城九区');
    assert.ok(simRes.directoryText.includes('零号') && simRes.directoryText.includes('已更新的单行钩子'));
    assert.ok(Array.isArray(simRes.entities.alwaysAndAuto) && Array.isArray(simRes.entities.semantic));

    const patchedInitialCharacters = await reqJson<{ initialState: LiveWorldState }>(
      `${baseUrl}/api/worldpacks/${tempWpId}/initial-state`,
      {
        method: 'PATCH',
        body: JSON.stringify({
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
        }),
      },
    );
    assert.equal(patchedInitialCharacters.initialState.characters['零号'].role, '黑市黑客');

    await reqJson(`${baseUrl}/api/worldpacks/${tempWpId}/openings/${newOp.opening.id}`, { method: 'DELETE' });
    await reqJson(`${baseUrl}/api/worldpacks/${tempWpId}/relations/${newRel.relation.id}`, { method: 'DELETE' });
    await reqJson(`${baseUrl}/api/worldpacks/${tempWpId}/entities/${newEnt.entity.id}`, { method: 'DELETE' });

    // 3.3 Presets CRUD + Compile Preview
    const newPreset = await reqJson<{ preset: { id: string; name: string; schemaVersion: number } }>(`${baseUrl}/api/presets`, {
      method: 'POST',
      body: JSON.stringify({ name: 'P3 验证预设' }),
    });
    createdPresetId = newPreset.preset.id;
    assert.equal(newPreset.preset.schemaVersion, 4, '新建预设必须为 Preset v4');
    await reqJson(`${baseUrl}/api/presets/${createdPresetId}/spec`, {
      method: 'PATCH',
      body: JSON.stringify({ targetMinChars: 1100 }),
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
    assert.equal(addedMod.slot, 'before_history', 'v4 模块必须使用一维 slot');
    const previewRes = await reqJson<{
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
    assert.ok(
      previewRes.agents.writer.beforeHistoryText.includes('林栖') &&
        !previewRes.agents.writer.beforeHistoryText.includes('{{protagonist}}'),
    );
    assert.ok(previewRes.slots.before_history.includes('赛博冷硬旁白'), 'preview 必须暴露 v4 五槽编译结果');
    assert.equal(previewRes.agents.writer.slotTexts.options, '', 'writer 不得编译 options 后台槽');
    assert.equal(typeof previewRes.agents.options.beforeHistoryText, 'string');
    assert.equal(typeof previewRes.agents.critic.beforeHistoryText, 'string');
    assert.ok(previewRes.lengthVars.lengthRangeText.includes('1100'), 'preview 必须返回动态篇幅宏结果');
    await reqJson(`${baseUrl}/api/presets/${createdPresetId}/modules/${addedMod.id}`, { method: 'DELETE' });
    await reqJson(`${baseUrl}/api/presets/${createdPresetId}`, { method: 'DELETE' });
    createdPresetId = '';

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

    const eventsRes = await reqJson<{ events: unknown[]; total: number; hasMore: boolean }>(
      `${baseUrl}/api/saves/${createdSaveId}/events?limit=10&offset=0`,
    );
    assert.ok(eventsRes.total >= 2 && eventsRes.events.length >= 2);

    await reqJson(`${baseUrl}/api/saves/${createdSaveId}/memories/${fm.id}`, { method: 'DELETE' });
    const afterDelMem = await reqJson<{ memories: unknown[] }>(`${baseUrl}/api/saves/${createdSaveId}/memories`);
    assert.equal(afterDelMem.memories.length, 0);

    await reqJson(`${baseUrl}/api/saves/${createdSaveId}`, { method: 'DELETE' });
    createdSaveId = '';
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
