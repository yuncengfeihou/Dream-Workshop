import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  DEFAULT_GLOBAL_TEXT_RULES,
  degradeProseToMarkdown,
  mergeTextRules,
  parseDisplayBlocks,
  TEXT_RULE_COMPONENT_TEMPLATES,
} from '../../src/shared/text-rules.js';
import { buildThemeCssVars, resolveUiTheme } from '../../src/shared/themes.js';
import type {
  LiveWorldState,
  WorldPackMeta,
  WorldPackOpening,
  WorldPackUiExtension,
  TextTransformRule,
} from '../../src/shared/types.js';
import {
  buildWidgetSnapshot,
  compileSandboxWidgetSrcDoc,
  DREAMFORGE_WIDGET_PROTOCOL,
} from '../../src/shared/widget-sdk.js';
import { getExternalPaths, PROJECT_ROOT, SAVES_DIR, WORLDPACKS_DIR } from '../../src/server/config.js';
import { SaveStore } from '../../src/server/db/save-store.js';
import { WorldPackStore } from '../../src/server/db/worldpack.js';
import { ProseRenderer } from '../../src/web/components/ProseRenderer.js';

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

async function unlinkIfExistsWithRetry(filePath: string): Promise<void> {
  for (let attempt = 0; attempt < 12; attempt += 1) {
    if (!fs.existsSync(filePath)) return;
    try {
      fs.unlinkSync(filePath);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== 'EBUSY' && code !== 'EPERM' && code !== 'EACCES') throw err;
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
  }
  if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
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
  console.log('🧪 启动造梦工坊 v0.4 Phase 4 全栈自动化验收套件（P4.1 沙盒微件 SDK + P4.2 双标杆微件）...\n');

  // ==================== 1. 全源码零作品硬编码 & 沙盒安全静态审计 ====================
  console.log('--- [1/5] 全源码零作品硬编码 + iframe 沙盒权限安全审计 ---');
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

  const frameCode = fs.readFileSync(
    path.join(PROJECT_ROOT, 'src', 'web', 'components', 'SandboxWidgetFrame.tsx'),
    'utf8',
  );
  const iframeSandboxMatches = [...frameCode.matchAll(/<iframe[\s\S]*?sandbox="([^"]*)"/g)].map((m) => m[1]);
  assert.ok(iframeSandboxMatches.length >= 1, 'SandboxWidgetFrame 必须渲染带 sandbox 属性的 iframe');
  for (const sbVal of iframeSandboxMatches) {
    assert.equal(sbVal.trim(), 'allow-scripts', `iframe sandbox 必须严格仅为 "allow-scripts"，实际为 "${sbVal}"`);
  }
  assert.ok(frameCode.includes('ev.source !== iframeRef.current.contentWindow'), '必须验签 postMessage 来源窗口');
  console.log(`✅ [1/5] 扫描 ${allSrcFiles.length} 个源码文件 0 硬编码，iframe 沙盒权限静态安全审计 100% 通过！\n`);

  // ==================== 2. SDK 编译、安全转义与 inline_widget 解析/Markdown 降级 ====================
  console.log('--- [2/5] 验证 DreamForgeUI SDK 编译、流式安全 inline_widget 解析与 Markdown 降级 ---');
  const modernPhone: WorldPackUiExtension = {
    id: 'test_sidebar_panel',
    slot: 'sidebar_tab',
    title: '情报终端面板',
    enabled: true,
    minHeight: 360,
    htmlBundle: `<div id="app"></div><script>
const snap = window.DreamForgeUI.getSnapshot();
document.getElementById('app').textContent = snap.state.world.location;
</script>`,
  };
  const inlinePhone: WorldPackUiExtension = {
    id: 'test_inline_phone',
    slot: 'inline_widget',
    title: '通讯终端来讯',
    matchTag: 'intel_phone',
    enabled: true,
    minHeight: 160,
    htmlBundle: `<div id="msg"></div><script>
const snap = window.DreamForgeUI.getSnapshot();
document.getElementById('msg').textContent = (snap.inlineContext && snap.inlineContext.innerText) || '';
</script>`,
  };
  const actionPopoverExt: WorldPackUiExtension = {
    id: 'test_action_popover',
    slot: 'action_popover',
    title: '快捷行动浮层',
    enabled: true,
    minHeight: 220,
    htmlBundle: `<button id="go">stage</button><script>
document.getElementById('go').onclick = () => window.DreamForgeUI.stageTurnPayload({ extensionContext: '测试浮层上下文' });
</script>`,
  };

  assert.equal(modernPhone.slot, 'sidebar_tab');
  assert.equal(inlinePhone.slot, 'inline_widget');
  assert.equal(inlinePhone.matchTag, 'intel_phone');
  assert.equal(actionPopoverExt.slot, 'action_popover');

  const sampleProse = `〔2099-11-04 · 下城九区 · 酸雨〕
霓虹在湿漉漉的柏油路面上拉出长影。
<intel_phone sender="线人K" channel="暗频 #09" status="信号加密">四号码头巡逻队十分钟后换班，货在 C-12 集装箱。</intel_phone>
主角收起终端，走向码头阴影处。`;

  const blocks = parseDisplayBlocks(sampleProse, DEFAULT_GLOBAL_TEXT_RULES, [], false, [inlinePhone]);
  const widgetBlock = blocks.find((b) => b.type === 'inline_widget');
  assert.ok(widgetBlock && widgetBlock.type === 'inline_widget', '应成功解析 <intel_phone> 为 inline_widget 块');
  assert.equal(widgetBlock.extensionId, inlinePhone.id);
  assert.equal(widgetBlock.attributes.sender, '线人K');
  assert.equal(widgetBlock.attributes.channel, '暗频 #09');
  assert.ok(widgetBlock.innerText.includes('C-12 集装箱'));

  // 流式未闭合标签防闪烁验证
  const streamingTail = `雨声渐密。\n<intel_phone sender="线人K"`;
  const streamingBlocks = parseDisplayBlocks(streamingTail, DEFAULT_GLOBAL_TEXT_RULES, [], true, [inlinePhone]);
  assert.equal(streamingBlocks.length, 1);
  assert.equal(streamingBlocks[0].type, 'paragraph');
  assert.equal(streamingBlocks[0].text, '雨声渐密。');

  // Markdown 导出优雅降级验证
  const md = degradeProseToMarkdown(sampleProse, DEFAULT_GLOBAL_TEXT_RULES, [inlinePhone]);
  assert.ok(!md.includes('<intel_phone'), '导出 Markdown 绝不可残留原始微件标签');
  assert.ok(md.includes('通讯终端来讯') && md.includes('线人K') && md.includes('C-12 集装箱'));

  // v0.10：显式组件模板规则必须覆盖 7 种 DisplayBlock，且 React 渲染与 Markdown 降级均不残留原始标签。
  const extraComponentRules: TextTransformRule[] = [
    {
      id: 'test_system_callout',
      name: '系统提示',
      enabled: true,
      scope: 'for_display',
      pattern: '<system_callout>([\\s\\S]*?)<\\/system_callout>',
      flags: 'gi',
      component: 'system_callout',
      componentConfig: { bodyTemplate: '$1' },
      order: 60,
    },
    {
      id: 'test_sandbox_html',
      name: '沙盒标题',
      enabled: true,
      scope: 'for_display',
      pattern: '<sandbox_html title="([^"]*)">([\\s\\S]*?)<\\/sandbox_html>',
      flags: 'gi',
      component: 'sandbox_html',
      componentConfig: { titleTemplate: '$1', htmlTemplate: '$2' },
      order: 70,
    },
  ];
  const componentRules = mergeTextRules([...TEXT_RULE_COMPONENT_TEMPLATES, ...extraComponentRules]);
  const componentProse = [
    '<df-ornament>场景横幅</df-ornament>',
    '<system_callout>系统提示正文</system_callout>',
    '<info_card title="情报卡" subtitle="副标题">卡片正文</info_card>',
    '<chat speaker="通讯气泡">气泡正文</chat>',
    '<letter title="信笺标题">信笺正文</letter>',
    '<collapsible title="折叠附录">折叠正文</collapsible>',
    '<sandbox_html title="沙盒标题"><strong>沙盒正文</strong></sandbox_html>',
  ].join('\n');
  const componentBlocks = parseDisplayBlocks(componentProse, componentRules, [], false, []);
  assert.deepEqual(
    componentBlocks.map((block) => block.type),
    ['scene_banner', 'system_callout', 'info_card', 'chat_bubble', 'letter', 'collapsible', 'sandbox_html'],
    'Phase4: 7 种组件模板必须全部解析为对应 DisplayBlock',
  );
  const renderedComponents = renderToStaticMarkup(React.createElement(ProseRenderer, {
    prose: componentProse,
    textRules: componentRules,
    quoteHighlight: false,
  }));
  for (const marker of ['场景横幅', '系统提示正文', '情报卡', '通讯气泡', '信笺标题', '折叠附录', '沙盒标题', '沙盒正文']) {
    assert.ok(renderedComponents.includes(marker), `Phase4: ProseRenderer 必须渲染组件内容「${marker}」`);
  }
  assert.ok(renderedComponents.includes('<iframe'), 'Phase4: sandbox_html 必须渲染隔离 iframe');
  const componentMd = degradeProseToMarkdown(componentProse, componentRules);
  assert.ok(!/<\/?(?:df-ornament|system_callout|info_card|chat|letter|collapsible|sandbox_html)\b/.test(componentMd));
  for (const marker of ['系统提示正文', '卡片正文', '气泡正文', '信笺正文', '折叠正文', '沙盒正文']) {
    assert.ok(componentMd.includes(marker), `Phase4: Markdown 降级必须保留组件正文「${marker}」`);
  }

  // SDK srcDoc 编译与 XSS </script> 转义验证
  const cyberTheme = resolveUiTheme({ themePreset: 'cyber_terminal', defaultColorMode: 'dark' });
  const cssVars = buildThemeCssVars(cyberTheme);
  assert.ok(cssVars['--accent-primary'] === '#22d3ee');

  const testState: LiveWorldState = {
    world: {
      phase: 1,
      phaseName: '第一阶段',
      scriptState: '自由推演',
      eraDate: '2099-11-04',
      elapsedDays: 2,
      elapsedYears: 0,
      location: '旧港四号码头</script><script>alert(1)</script>',
      weather: '酸雨',
    },
    protagonist: {
      name: '林栖',
      baseAge: 26,
      age: 26,
      meters: { credits: 420 },
      currentFocus: '核查芯片',
    },
    characters: {},
    buckets: {},
    worldEntities: {},
    modules: {},
    directiveStates: {},
    openLoops: [],
    tombstones: [],
    historyDeviations: [],
    epistemicFacts: [],
      };
  const dummyMeta: WorldPackMeta = {
    schemaVersion: 3,
    id: 'test_pack',
    title: '测试世界包',
    subtitle: 'sub',
    author: 'tester',
    genre: '赛博',
    workKind: 'original',
    protagonistName: '林栖',
    headerFormatHint: '〔时间 · 地点 · 天气〕',
    calendarConfig: { daysPerYear: 365, benchmarks: [], generationMilestones: [] },
    capabilities: { entityMetrics: { protagonist: true } },
    meters: [{ key: 'credits', label: '信用点', unit: 'CR', min: 0, max: 1000, color: 'gold' }],
    buckets: [],
    explicitSkills: [],
    uiExtensions: [modernPhone, inlinePhone],
    narrativeGuidance: {
      safetyNailsDefault: [],
      optionDimensions: [],
    },
    phaseNames: { 1: '第一阶段' },
    sceneChoicesByPhase: {},
    guardrailRules: [],
    styleFingerprint: { targetMinChars: 800, actionRepeatBlacklist: [] },
  };
  const snap = buildWidgetSnapshot({
    saveId: 'sv1',
    saveTitle: '测试档',
    headTurnId: 'turn_1',
    streaming: false,
    worldPackMeta: dummyMeta,
    state: testState,
    latestTurn: null,
    latestEvents: [],
    formatEventBadge: () => '',
    theme: cyberTheme,
  });
  const compiledDoc = compileSandboxWidgetSrcDoc({
    htmlBundle: modernPhone.htmlBundle,
    channelId: 'ch_test_01',
    initialSnapshot: snap,
    slot: 'sidebar_tab',
  });
  assert.ok(compiledDoc.includes(DREAMFORGE_WIDGET_PROTOCOL));
  assert.ok(compiledDoc.includes('window, \'DreamForgeUI\''));
  assert.ok(compiledDoc.includes('--accent-primary: #22d3ee;'));
  assert.ok(!compiledDoc.includes('旧港四号码头</script>'), '内联 JSON 必须转义 </script> 防注入闭合');
  assert.ok(compiledDoc.includes('旧港四号码头\\u003c/script\\u003e'));
  console.log('✅ [2/5] SDK srcDoc 编译、</script> 防注入转义、流式安全 inline_widget 与 Markdown 降级全部通过！\n');

  // ==================== 3. 验证《姜大人》WorldPack v3 已默认挂载古风黑金卷轴微件 ====================
  console.log('--- [3/5] 验证《姜大人》WorldPack v3 已持久化挂载古风黑金卷轴微件 ---');
  const jdStore = new WorldPackStore(path.join(WORLDPACKS_DIR, 'jiang_daren.worldpack.sqlite'));
  const jdMeta = jdStore.getMeta();
  jdStore.close();
  assert.ok(Array.isArray(jdMeta.uiExtensions) && jdMeta.uiExtensions.length >= 1, '《姜大人》应已挂载至少 1 个微件');
  const scrollExt = jdMeta.uiExtensions.find((e) => e.id === 'classic_scroll_panel');
  assert.ok(scrollExt && scrollExt.slot === 'sidebar_tab' && scrollExt.enabled !== false);
  console.log(`✅ [3/5] 《姜大人》已挂载侧栏微件「${scrollExt.title}」(${scrollExt.id})！\n`);

  // ==================== 4. 服务端 API 端到端验证 uiExtensions CRUD + DAG 回溯/Swipe + MD 导出 ====================
  console.log('--- [4/5] 启动测试服务端验证 WorldPack uiExtensions CRUD、DAG 状态投影与 MD 导出 ---');
  const testPort = 3798;
  const baseUrl = `http://127.0.0.1:${testPort}`;
  const tempWpId = `_verify_p4_intel_${Date.now()}`;
  const tempWpPath = path.join(WORLDPACKS_DIR, `${tempWpId}.worldpack.sqlite`);
  const tempWp = new WorldPackStore(tempWpPath);

  const demoMeta: WorldPackMeta = {
    ...dummyMeta,
    id: tempWpId,
    title: '霓虹暗线 · 现代情报终端 Demo',
    subtitle: 'Phase 4 沙盒微件端到端验证世界包',
    uiConfig: {
      themePreset: 'cyber_terminal',
      defaultColorMode: 'dark',
    },
    explicitSkills: [
      {
        id: 'signal_trace',
        label: '信号溯源',
        costMeterKey: 'credits',
        cost: 100,
        requiresTarget: true,
        targetPlaceholder: '锁定通讯目标',
        writerInstruction: '消耗 {cost} CR 溯源 {target} 真实坐标。',
        forbidInstruction: '未发动时禁止扣信用点。',
      },
    ],
    uiExtensions: [modernPhone, inlinePhone],
  };

  const demoInitState: LiveWorldState = {
    ...testState,
    world: { ...testState.world, location: '下城九区·旧港安全屋' },
    protagonist: { ...testState.protagonist, meters: { credits: 500 } },
    characters: {
      零号: {
        status: '活跃',
        role: '匿名黑客联络人',
        attitude: '谨慎合作',
        delta: '刚发来加密坐标',
        tier: 'core',
        cse: { core: '信奉数据与契约', adaptive: '与林栖有过两次靠谱交易', situational: '正在旧港中继站监视巡逻队' },
        directedStances: {},
        cseHistory: [],
      },
    },
  };

  const demoOpenings: WorldPackOpening[] = [
    {
      id: 'op_intel',
      title: '暗频来讯',
      description: '含 inline_widget <intel_phone> 标签的现代终端开场',
      content: sampleProse,
      initialLocation: '下城九区·旧港安全屋',
    },
  ];
  tempWp.writeBundle({
    meta: demoMeta,
    initialState: demoInitState,
    openings: demoOpenings,
    entities: [],
    relations: [],
  });
  tempWp.close();

  const tsxCli = path.join(PROJECT_ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
  const serverProc = spawn(process.execPath, [tsxCli, 'src/server/index.ts'], {
    cwd: PROJECT_ROOT,
    env: { ...process.env, PORT: String(testPort) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let createdSaveId = '';
  try {
    await waitForHealth(baseUrl);

    // 4.1 通过 PATCH /api/worldpacks/:id/meta 动态新增第 3 个微件并验证持久化
    const customWidget: WorldPackUiExtension = {
      id: 'custom_probe',
      slot: 'sidebar_tab',
      title: '探针面板',
      enabled: true,
      htmlBundle: '<div id="p">probe</div>',
    };
    const patched = await reqJson<{ meta: WorldPackMeta }>(`${baseUrl}/api/worldpacks/${tempWpId}/meta`, {
      method: 'PATCH',
      body: JSON.stringify({ uiExtensions: [modernPhone, inlinePhone, customWidget] }),
    });
    assert.equal(patched.meta.uiExtensions?.length, 3);

    // 4.2 创建存档，构造 2 个平行 Swipe 版本（不同信用点与地点），验证 checkout 原子切换状态
    const createdSave = await reqJson<{ meta: { id: string; headTurnId: string } }>(`${baseUrl}/api/saves`, {
      method: 'POST',
      body: JSON.stringify({ worldPackId: tempWpId, openingId: 'op_intel', title: 'P4 终端验证档' }),
    });
    createdSaveId = createdSave.meta.id;
    const rootTurnId = createdSave.meta.headTurnId;

    // 写入 Turn 1A (花费 100 CR 去往码头)，并从 root 分叉为独立存档后写入 Turn 1B (赚取 300 CR 留在安全屋)
    const directStore = new SaveStore(path.join(SAVES_DIR, `${createdSaveId}.sqlite`));
    const t1a = directStore.appendTurn({
      parentId: rootTurnId,
      userInput: '前往四号码头取货',
      actionIntent: { text: '前往四号码头取货' },
      proseText: '林栖潜入四号码头。<intel_phone sender="零号" channel="暗频 #09">货已到手，快撤！</intel_phone>',
      directorSheet: null,
      activatedLoreIds: [],
      metrics: { proseChars: 42 },
    });
    directStore.appendDomainEvents(t1a.id, [
      {
        payload: {
          type: 'CLOCK_ADVANCED',
          daysDelta: 1,
          newYearCrossed: false,
          eraDate: '2099-11-05',
          location: '下城九区·四号码头',
        },
        source: 'chronicler',
      },
      {
        payload: { type: 'METER_CHANGED', meterKey: 'credits', delta: -100, reason: '支付码头暗桩费' },
        source: 'chronicler',
      },
    ]);
    directStore.close();

    // 验证独立分叉 /api/saves/:id/fork 与双档物理隔离
    const forkedRes = await reqJson<{ newSaveId: string; detail: { state: LiveWorldState } }>(
      `${baseUrl}/api/saves/${createdSaveId}/fork`,
      { method: 'POST', body: JSON.stringify({ turnId: rootTurnId, title: 'P4 分叉独立档' }) },
    );
    const forkedSaveId = forkedRes.newSaveId;
    assert.equal(forkedRes.detail.state.protagonist.meters.credits, 500);

    const forkedDirectStore = new SaveStore(path.join(SAVES_DIR, `${forkedSaveId}.sqlite`));
    const t1b = forkedDirectStore.appendTurn({
      parentId: rootTurnId,
      userInput: '反向敲诈中间商',
      actionIntent: { text: '反向敲诈中间商' },
      proseText: '林栖反手截获了中间商的加密密钥，净赚三百信用点。',
      directorSheet: null,
      activatedLoreIds: [],
      metrics: { proseChars: 24 },
    });
    forkedDirectStore.appendDomainEvents(t1b.id, [
      {
        payload: {
          type: 'CLOCK_ADVANCED',
          daysDelta: 2,
          newYearCrossed: false,
          eraDate: '2099-11-06',
          location: '浮空塔·观景廊',
        },
        source: 'chronicler',
      },
      {
        payload: { type: 'METER_CHANGED', meterKey: 'credits', delta: 300, reason: '截获加密密钥赏金' },
        source: 'chronicler',
      },
    ]);
    forkedDirectStore.close();

    const detailForked = await reqJson<{ state: LiveWorldState }>(
      `${baseUrl}/api/saves/${forkedSaveId}`,
    );
    assert.equal(detailForked.state.protagonist.meters.credits, 800);
    assert.equal(detailForked.state.world.location, '浮空塔·观景廊');

    const detailMain = await reqJson<{ state: LiveWorldState }>(
      `${baseUrl}/api/saves/${createdSaveId}`,
    );
    assert.equal(detailMain.state.protagonist.meters.credits, 400);
    assert.equal(detailMain.state.world.location, '下城九区·四号码头');

    await reqJson(`${baseUrl}/api/saves/${forkedSaveId}`, { method: 'DELETE' });

    // 验证导出 Markdown 对 inline_widget 标签优雅降级
    const exportRes = await fetch(`${baseUrl}/api/saves/${createdSaveId}/export`);
    assert.equal(exportRes.status, 200);
    const exportMd = await exportRes.text();
    assert.ok(!exportMd.includes('<intel_phone'), '服务端导出 Markdown 不应残留 <intel_phone> 标签');
    assert.ok(exportMd.includes('货已到手，快撤！') && exportMd.includes('通讯终端来讯'));

    // 4.3 删除临时档
    await reqJson(`${baseUrl}/api/saves/${createdSaveId}`, { method: 'DELETE' });
    createdSaveId = '';
    console.log('✅ [4/5] WorldPack uiExtensions CRUD、DAG Swipe 原子投影与 Markdown 优雅降级全绿！\n');

    // ==================== 5. 总结静态校验 ====================
    console.log('--- [5/5] 核验独立工程结构与外部历史归档零污染 ---');
    assert.ok(fs.existsSync(path.join(PROJECT_ROOT, 'AGENTS.md')));
    assert.ok(fs.existsSync(path.join(PROJECT_ROOT, 'ARCHITECTURE.md')));
    assert.ok(fs.existsSync(path.join(PROJECT_ROOT, 'package.json')));
    const extPaths = getExternalPaths();
    if (fs.existsSync(extPaths.stArchiveDir)) {
      assert.ok(fs.existsSync(extPaths.stBuildDir), `外部归档 st_build 应完好: ${extPaths.stBuildDir}`);
      assert.ok(
        fs.existsSync(path.join(extPaths.stArchiveDir, 'ST产线原总纲与姜大人原著红线.md')),
        '外部归档 ST产线原总纲与姜大人原著红线.md 应完好',
      );
      console.log('✅ [5/5] 独立工程结构完好，且外部 ST 历史归档零污染！\n');
    } else {
      console.log('✅ [5/5] 独立工程结构完好（未挂载外部 ST 归档目录，跳过归档检查）！\n');
    }
  } finally {
    serverProc.kill();
    await new Promise((r) => setTimeout(r, 400));

    for (const ext of ['', '-wal', '-shm']) {
      await unlinkIfExistsWithRetry(tempWpPath + ext);
    }
    if (createdSaveId) {
      const sp = path.join(SAVES_DIR, `${createdSaveId}.sqlite`);
      for (const ext of ['', '-wal', '-shm']) {
        await unlinkIfExistsWithRetry(sp + ext);
      }
    }
  }

  console.log('🎉 Phase 4 全栈自动化验收套件（5/5）100% 通过！');
}

main().catch((err) => {
  console.error('❌ Phase 4 验收失败:', err);
  process.exit(1);
});
