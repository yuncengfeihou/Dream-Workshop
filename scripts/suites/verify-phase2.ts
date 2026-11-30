import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { computeAgeReport } from '../../src/shared/calendar.js';
import {
  applyTextRules,
  DEFAULT_GLOBAL_TEXT_RULES,
  degradeProseToMarkdown,
  mergeTextRules,
  parseDisplayBlocks,
} from '../../src/shared/text-rules.js';
import type {
  LiveWorldState,
  TextTransformRule,
  TurnRecord,
  WorldPackEntity,
  WorldPackMeta,
  WorldPackOpening,
} from '../../src/shared/types.js';
import { PROJECT_ROOT, SAVES_DIR, WORLDPACKS_DIR } from '../../src/server/config.js';
import { SaveStore } from '../../src/server/db/save-store.js';
import { WorldPackStore } from '../../src/server/db/worldpack.js';
import { executeTurnPipeline } from '../../src/server/engine/orchestrator.js';
import {
  buildLiveScopedDirectory,
  evaluateEntityTriggers,
  resolveCurrentRegion,
  runPass0Compiler,
} from '../../src/server/engine/pass0-compiler.js';
import { projectWorldState } from '../../src/server/engine/state-projector.js';
import { createRouterProvider } from '../../src/server/llm/router-provider.js';
import { buildDefaultNativePreset, interpolatePresetText, PresetEngine } from '../../src/server/preset/preset-engine.js';
import { cleanStMacros, importSillyTavernPreset } from '../../src/server/preset/st-importer.js';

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

async function main() {
  console.log('🧪 启动造梦工坊 v0.4 Phase 2 全栈自动化验收套件（P2.1–P2.6）...\n');

  // ==================== 1. P2.1 WorldPack v3 结构、分域过滤、活体同步、3通道与2级展开 ====================
  console.log('--- [1/6] 验证 P2.1 WorldPack v3 与 L2 单一真源分域活体目录 ---');
  const wpPath = path.join(WORLDPACKS_DIR, 'jiang_daren.worldpack.sqlite');
  const wp = new WorldPackStore(wpPath);
  const meta = wp.getMeta();
  const allEntities = wp.listEntities();
  const allRelations = wp.listRelations();

  assert.equal(meta.schemaVersion, 3, 'WorldPack schemaVersion 应为 3');
  assert.ok((meta.regions?.length || 0) >= 5, '应声明完整大区清单');
  assert.ok((meta.storyDirectives?.length || 0) >= 4, '应包含既定日程 storyDirectives');
  assert.ok(meta.capabilities?.regions === true && meta.capabilities?.worldEntities?.enabled === true, '应开启对应 WorldPack 能力开关');
  assert.ok(meta.sandboxRules.includes('大安权谋因果边界'), '原 mod_6 权谋因果边界应已收归 WorldPack sandboxRules');

  const alwaysEntities = allEntities.filter((e) => e.activationPolicy === 'always');
  assert.ok(alwaysEntities.some((e) => e.id === 'wb_38362'), '大安女尊铁律应为 always');
  assert.ok(alwaysEntities.some((e) => e.id === 'wb_229554' && e.minPhase === 1), '主角档案应为 always 且 minPhase=1');
  assert.ok(alwaysEntities.some((e) => e.id === 'i_songyunge'), '核心据点松筠阁应为 always');
  assert.ok(allRelations.filter((r) => r.autoPull).length >= 10, '强绑定关系应设置 autoPull=true');

  // 验证大区解析 + 跨区隔离 + 秘密隐藏 + 墓碑移出 + 官职实时覆盖 + 野生 NPC 吸纳
  const baseState = wp.getInitialState();
  const regionWz = resolveCurrentRegion(baseState.world.location, meta, allEntities);
  assert.equal(regionWz, '文州', `文州地点应解析为 文州，实得 ${regionWz}`);

  const mutatedState = projectWorldState(
    baseState,
    [
      {
        id: 'ev_1',
        turnId: 't1',
        seq: 1,
        enabled: true,
        source: 'chronicler',
        createdAt: Date.now(),
        payload: {
          type: 'ENTITY_UPDATED',
          name: '陆荷',
          role: '文州知府（正五品·新升实权）',
          cseSituational: '刚接任知府大印，正在整顿府衙',
        },
      },
      {
        id: 'ev_2',
        turnId: 't1',
        seq: 2,
        enabled: true,
        source: 'chronicler',
        createdAt: Date.now(),
        payload: {
          type: 'ENTITY_DIED',
          name: '林观',
          tombstone: '林观（谋反伏诛）',
          cause: '谋反伏诛',
        },
      },
      {
        id: 'ev_3',
        turnId: 't1',
        seq: 3,
        enabled: true,
        source: 'chronicler',
        createdAt: Date.now(),
        payload: {
          type: 'NPC_CREATED',
          name: '赵三娘',
          tier: 'promoted',
          role: '松筠阁新收编干练总账房',
          attitude: '精明忠诚',
          delta: '刚接管书斋街总铺对账',
        },
      },
      {
        id: 'ev_4',
        turnId: 't1',
        seq: 4,
        enabled: true,
        source: 'chronicler',
        createdAt: Date.now(),
        payload: {
          type: 'WORLD_ENTITY_UPSERTED',
          kind: 'item',
          name: '凤山真种样本',
          owner: '顾清晏',
          summary: '谢思行托付的防调包原种样本',
          tag: '证物',
          count: 2,
        },
      },
    ],
    meta,
  );

  const dirText = buildLiveScopedDirectory({
    state: mutatedState,
    meta,
    ageReport: computeAgeReport(mutatedState, meta.calendarConfig),
    allEntities,
    currentRegion: regionWz,
  });

  // 断言 1：陆荷新官职覆盖生效，旧“文州通判”不出现在陆荷行
  const luheLine = dirText.split('\n').find((l) => l.startsWith('- 陆荷')) || '';
  assert.ok(luheLine.includes('文州知府（正五品'), `L2 目录应同步陆荷新官职，实得：${luheLine}`);
  assert.ok(!luheLine.includes('通判'), 'L2 目录不应残留陆荷旧官职');

  // 断言 2：林观已死移出活体人物段，仅存于永久墓碑段
  const livePart = dirText.split('【当前「文州」分域实时活体目录')[1] || '';
  assert.ok(dirText.includes('林观（谋反伏诛）'), '林观应在永久墓碑区');
  assert.ok(!livePart.includes('- 林观｜'), '已故林观绝不可出现在活体目录');

  // 断言 3：野生晋升 NPC 赵三娘自动吸纳进活体目录
  assert.ok(livePart.includes('赵三娘[野生晋升]'), '野生晋升 NPC 赵三娘应进入活体目录');

  // 断言 4：跨图隔离（文州目录绝不含京城人物与未登场李昭）& hidden 秘密隐藏（林因、长生蛊、林氏地道）
  assert.ok(!livePart.includes('- 李昭'), '未登场且在京城的李昭不应出现在文州目录');
  assert.ok(!livePart.includes('- 宋清'), '京城宋清不应出现在文州目录');
  assert.ok(!livePart.includes('- 萧然'), '京城萧然不应出现在文州目录');
  assert.ok(!livePart.includes('- 林因'), 'directoryVisibility=hidden 的林因应隐藏');
  assert.ok(!livePart.includes('林府地道'), '未满足 minElapsedDays=180 的事件应隐藏');

  // 断言 5：P2.2 动态世界实体(item)投影与渲染生效
  assert.ok(dirText.includes('凤山真种样本') && dirText.includes('×2'), '动态 item 应正确渲染到实时状态区');

  // 断言 6：4 项平铺 AND triggers 门控验证
  const tunnelEnt = allEntities.find((e) => e.id === 'e_lin_tunnel')!;
  assert.equal(evaluateEntityTriggers(tunnelEnt.triggers, mutatedState, '文州').matched, false, '第0天不应解锁林府地道');
  const day200State = structuredClone(mutatedState);
  day200State.world.elapsedDays = 200;
  assert.equal(evaluateEntityTriggers(tunnelEnt.triggers, day200State, '文州').matched, true, '第200天文州应解锁林府地道');
  assert.equal(evaluateEntityTriggers(tunnelEnt.triggers, day200State, '京城').matched, false, '第200天京城不应解锁文州限定事件');
  console.log('✅ [1/6] WorldPack v3 + L2 分域活体目录 + 4项触发器 + 第三原子 lists 全部通过！\n');

  // ==================== 2. P2.2 引擎去硬编码静态审计 ====================
  console.log('--- [2/6] 验证 P2.2 引擎 100% 通用化（去作品专名与网文硬编码审计） ---');
  const serverAndSharedFiles = [
    ...walkTsFiles(path.join(PROJECT_ROOT, 'src', 'shared')),
    ...walkTsFiles(path.join(PROJECT_ROOT, 'src', 'server'), ['importers']),
  ];
  const forbiddenEngineRegex = /顾清晏|纪铮|姜念之|李昭|松筠阁|文州林氏|2500–4000|6–18 字/;
  const violations: string[] = [];
  for (const fp of serverAndSharedFiles) {
    const text = fs.readFileSync(fp, 'utf8');
    const m = text.match(forbiddenEngineRegex);
    if (m) violations.push(`${path.relative(PROJECT_ROOT, fp)}: 命中「${m[0]}」`);
  }
  assert.equal(violations.length, 0, `引擎核心源码不得出现具体作品或网文硬编码：\n${violations.join('\n')}`);
  console.log(`✅ [2/6] 扫描 ${serverAndSharedFiles.length} 个引擎核心源码文件：0 处作品专名/网文硬编码！\n`);

  // ==================== 3. P2.3 栈平衡 ST 导入器 & NarrativeProfile v2 ====================
  console.log('--- [3/6] 验证 P2.3 栈平衡大括号解析器与 NarrativeProfile v2 ---');
  const nestedSample =
    '{{//外层注释{{嵌套无害}}}}{{setvar::叙事重心::- 【叙事重心：{{char}}】贴近 {{user}} 与 {{char}} 互动。}}{{getvar::foo}}';
  const cleanedSample = cleanStMacros(nestedSample);
  assert.equal(
    cleanedSample,
    '- 【叙事重心：{{companion}}】贴近 {{protagonist}} 与 {{companion}} 互动。',
    `栈平衡解析失败，实得：${cleanedSample}`,
  );
  assert.ok(!cleanedSample.includes('{{user'), '不应残余截断 {{user');
  assert.ok(!cleanedSample.includes('}}') || cleanedSample.includes('{{protagonist}}'), '不应残余孤立 }}');

  const presetEngine = new PresetEngine();
  const nativePreset = presetEngine.get('dreamforge-native-v2') || buildDefaultNativePreset();
  const mirrorPreset = presetEngine.get('mirror-daan');
  assert.equal(nativePreset.schemaVersion, 2);
  assert.ok(nativePreset.spec, '原生预设 v2 必须包含结构化 spec');

  for (const pDoc of [nativePreset, ...(mirrorPreset ? [mirrorPreset] : [])]) {
    const dirtyMods = pDoc.modules.filter((m) => /\{\{(?:user|char)(?!\}\})/.test(m.content) || m.content.includes('{{setvar'));
    assert.equal(dirtyMods.length, 0, `${pDoc.id} 存在截断脏宏: ${dirtyMods.map((m) => m.name).join(', ')}`);
    const wronglyHotStaticDir = pDoc.modules.filter(
      (m) => m.targetAgent === 'director' && m.cacheTier === 'hot' && !/\{\{(?:roll:|random::)/i.test(m.content) && !/随机熵源|随机种子/.test(m.name),
    );
    assert.equal(
      wronglyHotStaticDir.length,
      0,
      `${pDoc.id} 静态导演模块必须归位 cold: ${wronglyHotStaticDir.map((m) => m.name).join(', ')}`,
    );
  }
  // 原生预设零作品专名，且支持任意角色动态插值
  assert.ok(!JSON.stringify(nativePreset).includes('顾清晏'), '原生通用预设不得含顾清晏');
  const compiledCustom = presetEngine.compileForAgent(nativePreset, 'director', {
    protagonist: '林栖',
    companion: 'K-09',
  });
  assert.ok(compiledCustom.coldText.includes('林栖'), '运行时插值应替换为当前世界包主角名');
  assert.ok(compiledCustom.coldText.includes('即便是亲近之人'), 'G1 去偏置后导演冷区应为中性措辞（无 companion 空插值病句）');
  assert.ok(interpolatePresetText('锚定 {{companion}} 的微表情', { companion: 'K-09' }).includes('K-09'), 'companion 运行时插值机制应保留');
  assert.ok(!compiledCustom.coldText.includes('{{protagonist}}') && !compiledCustom.coldText.includes('{{companion}}'));
  assert.ok(compiledCustom.hotText.length > 0 && !compiledCustom.hotText.includes('{{random::'), '热区随机宏应正确展开');

  // 额外验证：用含嵌套 setvar 的 mock ST JSON 跑 importSillyTavernPreset
  const mockSt = importSillyTavernPreset({
    id: '_test_st',
    name: 'Test ST',
    rawJson: {
      prompts: [
        { identifier: 'p1', name: '本心洞察', content: '{{setvar::insight::洞察 {{user}} 的意图与 {{char}} 的棱角}}' },
        { identifier: 'p2', name: '随机熵源', content: '随机种子：{{random::A::B}}' },
      ],
      prompt_order: [{ character_id: 100001, order: [{ identifier: 'p1', enabled: true }, { identifier: 'p2', enabled: true }] }],
    },
  });
  assert.equal(mockSt.modules[0].cacheTier, 'cold', '静态本心洞察应归位 cold');
  assert.equal(mockSt.modules[0].layer, 'dramaPrinciples');
  assert.equal(mockSt.modules[1].cacheTier, 'hot', '真随机熵源应归位 hot');
  assert.equal(mockSt.modules[1].layer, 'hotEntropy');
  console.log('✅ [3/6] 栈平衡解析器 + NarrativeProfile v2 + L0 冷归位 + 动态插值全部通过！\n');

  // ==================== 4. P2.4 三作用域文本规则与美化管线 ====================
  console.log('--- [4/6] 验证 P2.4 三作用域文本转换与美化管线 ---');
  const customRules: TextTransformRule[] = [
    {
      id: 'test_terminal_sandbox',
      name: '终端回执',
      enabled: true,
      scope: 'for_display',
      pattern: '<terminal title="([^"]*)">([\\s\\S]*?)<\\/terminal>',
      flags: 'gi',
      component: 'sandbox_html',
      componentConfig: {
        titleTemplate: '$1',
        htmlTemplate: '<div style="font-family:monospace;color:#5eead4;">$2</div>',
        markdownFallback: '> **[$1]**\n> $2',
      },
      order: 60,
    },
  ];
  const mergedRules = mergeTextRules(DEFAULT_GLOBAL_TEXT_RULES, undefined, customRules);

  const dirtyProse = `<think>内部推理不应落盘</think><content>〔霓虹历2099 · 下城诊所 · 酸雨〕
<df-ornament>***装饰分割***</df-ornament>
普通段落正文。
<letter title="加密留言">午夜三点旧码头见。</letter>
<chat speaker="艾娃">门外有巡逻无人机。</chat>
<terminal title="义体自检">神经链路延迟 4ms</terminal>
<collapsible title="附录档案">三号港区货单编号 #409</collapsible></content><UpdateVariable>{"a":1}</UpdateVariable>`;

  const stored = applyTextRules(dirtyProse, mergedRules, 'on_store');
  assert.ok(!stored.includes('<think>') && !stored.includes('<UpdateVariable>') && !stored.includes('<content>'), 'on_store 应清除全部泄漏控制标签');
  assert.ok(stored.includes('<letter title="加密留言">'), 'on_store 应保留合法展示语义标签');

  const forPrompt = applyTextRules(stored, mergedRules, 'for_prompt');
  assert.ok(!forPrompt.includes('<df-ornament>'), 'for_prompt 应隐藏纯装饰块');
  assert.ok(stored.includes('<df-ornament>'), 'for_prompt 不得篡改原存储文本');

  const displayBlocks = parseDisplayBlocks(stored, mergedRules, [], false);
  const blockTypes = displayBlocks.map((b) => b.type);
  for (const expectedType of ['scene_banner', 'paragraph', 'letter', 'chat_bubble', 'sandbox_html', 'collapsible'] as const) {
    assert.ok(blockTypes.includes(expectedType), `for_display 缺少预期组件 ${expectedType}，实得 ${blockTypes.join(',')}`);
  }
  // 流式安全：半截未闭合标签不得崩或丢正文
  const streamingBlocks = parseDisplayBlocks('第一段。\n<letter title="半截">还没写完', mergedRules, [], true);
  assert.ok(streamingBlocks.length >= 1, '流式未闭合标签应安全降级');

  const exportedMd = degradeProseToMarkdown(stored, mergedRules);
  assert.ok(!/<(?:letter|chat|terminal|collapsible|df-ornament)/i.test(exportedMd), `导出 Markdown 不应残留自定义标签：\n${exportedMd}`);
  assert.ok(exportedMd.includes('午夜三点旧码头见') && exportedMd.includes('神经链路延迟 4ms'), '导出 Markdown 应保留完整语义文本');
  console.log('✅ [4/6] 三作用域 on_store / for_prompt / for_display / 流式安全 / Markdown 降级全部通过！\n');

  // ==================== 5. P2.5 可插拔 RouterProvider（local_graph_fts + jev + autoPull + 二级展开） ====================
  console.log('--- [5/6] 验证 P2.5 可插拔 RouterProvider 与二级展开/图谱联动 ---');
  const tempSaveId = `_verify_p2_jd_${Date.now()}`;
  const tempSavePath = path.join(SAVES_DIR, `${tempSaveId}.sqlite`);
  const jdSave = new SaveStore(tempSavePath);
  try {
    const openings = wp.listOpenings();
    const { rootTurn } = jdSave.initNewSave({
      id: tempSaveId,
      title: 'P2 路由检验档',
      worldPackId: meta.id,
      presetId: nativePreset.id,
      openingId: openings[0].id,
      openingProse: openings[0].content,
      initialState: baseState,
    });
    const lineage = jdSave.getLineageTurns(rootTurn.id);

    // 5a. 纯本地 0ms local_graph_fts 路由 + 驻地挂载 + autoPull 测试
    const stateAtAcademy = structuredClone(baseState);
    stateAtAcademy.world.location = '文州·集英书院正堂';
    const compiledLocal = await runPass0Compiler({
      worldPack: wp,
      meta,
      saveStore: jdSave,
      state: stateAtAcademy,
      lineageTurns: lineage,
      actionIntent: { text: '我随纪铮踏进集英书院拜会山长薛展，顺便留心林观一家最近的动静。' },
      l1WindowTurnIds: new Set([rootTurn.id]),
      routerProviderOverride: 'local_graph_fts',
    });
    assert.equal(compiledLocal.routingMode, 'local_graph_fts', 'local_graph_fts 应独立零外网运行');
    assert.ok(compiledLocal.activatedEntityIds.includes('c_xuezhan'), '集英书院驻地挂载应激活薛展');
    assert.ok(compiledLocal.activatedEntityIds.includes('c_linjinghe'), '激活林观后 autoPull 应自动拉起林惊鹤');
    const autoPullDiag = compiledLocal.entityDiagnostics.find((d) => d.id === 'c_linjinghe');
    console.log(
      `   [local_graph_fts] 耗时=${compiledLocal.latencyMs}ms | 激活=${compiledLocal.activatedEntities.length} 档 | 林惊鹤原因=${autoPullDiag?.reason} (${autoPullDiag?.detailLevel})`,
    );

    // 5b. 默认 Jev 路由 Provider 实测（含高/中分二级展开检查）
    const compiledJev = await runPass0Compiler({
      worldPack: wp,
      meta,
      saveStore: jdSave,
      state: baseState,
      lineageTurns: lineage,
      actionIntent: { text: '我问纪铮集英书院入学试准备得如何，顺口提了一句书斋街林观和通判署那边的风声。' },
      l1WindowTurnIds: new Set([rootTurn.id]),
      routerProviderOverride: 'jev',
    });
    const fullCount = Object.values(compiledJev.entityDetailLevels).filter((v) => v === 'full').length;
    const summaryCount = Object.values(compiledJev.entityDetailLevels).filter((v) => v === 'summary').length;
    console.log(
      `   [jev] mode=${compiledJev.routingMode} 耗时=${compiledJev.latencyMs}ms | 激活=${compiledJev.activatedEntities.length} (full=${fullCount}, summary=${summaryCount})`,
    );
    assert.ok(compiledJev.activatedEntities.length >= 2, 'Jev 路由应正常激活实体');

    // 5c. 验证 RouterProvider 工厂可构造全部 3 种 Provider
    for (const kind of ['jev', 'llm_fast', 'local_graph_fts'] as const) {
      assert.equal(createRouterProvider(kind).kind, kind);
    }
    console.log('✅ [5/6] 可插拔 RouterProvider + 驻地挂载 + autoPull + 二级展开验证通过！\n');
  } finally {
    jdSave.close();
    for (const ext of ['', '-wal', '-shm']) {
      if (fs.existsSync(tempSavePath + ext)) fs.unlinkSync(tempSavePath + ext);
    }
    wp.close();
  }

  // ==================== 6. P2.6 无分卷纯原创赛博/现代测试 WorldPack 零改码端到端实跑 ====================
  console.log('--- [6/6] 验证无分卷纯原创科幻测试 WorldPack 零引擎改码直跑（含真实主笔与场记） ---');
  const origWpId = `_test_orig_cyber_${Date.now()}`;
  const origWpPath = path.join(WORLDPACKS_DIR, `${origWpId}.worldpack.sqlite`);
  const origSaveId = `_test_orig_save_${Date.now()}`;
  const origSavePath = path.join(SAVES_DIR, `${origSaveId}.sqlite`);

  const origMeta: WorldPackMeta = {
    schemaVersion: 3,
    id: origWpId,
    title: '霓虹雨夜·义体侦探社（纯原创零分卷测试卡）',
    subtitle: '纯原创单区赛博侦探设定集 · 验证引擎零改码通用性',
    author: '造梦工坊 Phase 2 自动化验证',
    genre: '赛博朋克悬疑',
    workKind: 'original',
    protagonistName: '陈默',
    companionName: '艾娃',
    headerFormatHint: '〔2099-11-04 · 地点 · 天气〕',
    storyFramework:
      '近未来海港都市「雾城」，私家义体侦探陈默与退役战术义体搭档艾娃在霓虹雨夜追查一桩黑市神经芯片失窃案。无固定分卷、完全开放调查。',
    protagonistProfile: '陈默，28岁，雾城下城区独立侦探，左眼装有老式光学扫描义眼，冷静嘴毒但讲信用。',
    companionProfile: '艾娃，退役战术义体专家，直率强硬、有独立判断，绝不盲从陈默冒险。',
    sandboxRules: '严守现代赛博都市逻辑：所有线索靠实地调查、黑市交易或骇入获取；禁止出现古风称谓或魔法设定。',
    calendarConfig: {
      daysPerYear: 365,
      benchmarks: [{ name: '艾娃', baseAge: 26 }],
      generationMilestones: [],
    },
    meters: [
      { key: 'credits', label: '信用点', unit: 'CR', min: 0, max: 99999, color: 'gold', allowChroniclerDecrease: true },
      { key: 'sanity', label: '神经稳定度', unit: '%', min: 0, max: 100, color: 'jade', allowChroniclerDecrease: true },
    ],
    capabilities: {
      calendarAging: true,
      worldEntities: { enabled: true, kinds: ['place', 'faction', 'item'] },
      entityMetrics: { protagonist: true },
    },
    buckets: [{ key: 'caseClues', label: '失窃芯片线索板', section: 'overview', isPlotLedger: true }],
    explicitSkills: [],
    textRules: [
      {
        id: 'cyber_comm_display',
        name: '加密通讯气泡',
        enabled: true,
        scope: 'for_display',
        pattern: '<comm from="([^"]*)">([\\s\\S]*?)<\\/comm>',
        flags: 'gi',
        component: 'chat_bubble',
        componentConfig: { speakerTemplate: '$1', bodyTemplate: '$2', markdownFallback: '> **[$1]**：$2' },
        order: 35,
      },
    ],
    narrativeGuidance: {
      antiComplianceDefault: '艾娃与黑市线人各有立场与代价底线，绝不无脑顺从陈默。',
      safetyNailsDefault: ['保持赛博都市现代语言风格，绝不混入古代官职或古风措辞'],
      optionDimensions: ['现场勘查', '搭档商议', '黑市套话', '技术骇入', '暂避风头'],
      scriptStateLabels: ['自由调查中'],
    },
    phaseNames: { 1: '自由探索' },
    sceneChoicesByPhase: {},
    guardrailRules: [],
    styleFingerprint: {
      targetMinChars: 900,
      targetMaxChars: 1600,
      bannedClichés: ['眼底掠过', '指节泛白'],
      actionRepeatBlacklist: ['摸了摸义眼'],
    },
  };

  const origEntities: WorldPackEntity[] = [
    {
      id: 'cyber_rule_1',
      comment: '雾城底层规则',
      category: 'rule',
      entityScope: 'group',
      minPhase: 1,
      maxPhase: null,
      mvuNames: [],
      aliases: ['雾城', '义体'],
      keywords: ['雾城', '义体'],
      card: '雾城由三大财团与下城黑市并行掌控，枪械与军用芯片受公司巡逻队严格缉查。',
      content: '雾城由三大财团与下城黑市并行掌控；下城九号街区雨夜遍布义体诊所与匿名酒吧，信用点与人情同等重要。',
      constant: true,
      activationPolicy: 'always',
      directoryVisibility: 'hidden',
      shortHook: '雾城财团与黑市并存法则',
      priority: 10,
    },
    {
      id: 'cyber_npc_doc',
      comment: '老周（黑市义体医师）',
      category: 'character',
      entityScope: 'single',
      minPhase: 1,
      maxPhase: null,
      mvuNames: ['老周'],
      aliases: ['老周', '义体医师', '九号诊所'],
      keywords: ['老周', '诊所', '芯片'],
      card: '老周（九号街区地下义体医师，嗜喝廉价速溶咖啡，掌握黑市失窃神经芯片的买家风声，绝不赊账）',
      content: '九号街区地下义体诊所老板老周，五十岁独臂老匠人，嘴硬贪财却守江湖规矩，手里握着失窃芯片最近一次过手记录。',
      constant: false,
      activationPolicy: 'semantic',
      directoryVisibility: 'auto',
      shortHook: '九号地下义体医师，知晓芯片买家风声',
      attachedLocations: ['九号诊所', '地下诊所'],
      priority: 50,
    },
  ];

  const origInitialState: LiveWorldState = {
    world: {
      phase: 1,
      phaseName: '自由探索',
      scriptState: '自由调查中',
      eraDate: '2099-11-04 22:10',
      elapsedDays: 0,
      elapsedYears: 0,
      location: '雾城·九号诊所霓虹巷口',
      weather: '细雨',
    },
    protagonist: {
      name: '陈默',
      baseAge: 28,
      age: 28,
      meters: { credits: 1200, sanity: 92 },
      currentFocus: '向黑市义体医师老周打听失窃神经芯片的下落',
    },
    characters: {
      艾娃: {
        status: '活跃',
        role: '退役战术义体搭档',
        attitude: '干脆务实、提醒防备埋伏',
        delta: '与陈默并肩抵达九号诊所巷口',
        tier: 'core',
        cse: {
          core: '冷静硬派的退役战术专家，重视搭档性命胜过赏金',
          adaptive: '与陈默合作三年默契十足，但对黑市老狐狸始终保持戒心',
          situational: '手按脉冲短枪警戒巷口雨幕，催促陈默速战速决',
        },
        directedStances: {},
        cseHistory: [],
      },
    },
    buckets: { caseClues: { 失窃型号: 'K-7神经桥接芯片，最后信号出现在九号街区' } },
    worldEntities: {
      'item:加密便携终端': {
        key: 'item:加密便携终端',
        name: '加密便携终端',
        kind: 'item',
        status: 'active',
        owner: '陈默',
        count: 1,
        tag: '工具',
        summary: '可离线读取芯片日志',
        createdTurnId: 'root',
        updatedTurnId: 'root',
      },
    },
    openLoops: [],
    tombstones: [],
    historyDeviations: [],
    epistemicFacts: [],
      };

  const origOpenings: WorldPackOpening[] = [
    {
      id: 'cyber_open_1',
      title: '霓虹酸雨夜',
      description: '抵达九号地下诊所',
      content: '〔2099-11-04 22:10 · 雾城·九号诊所霓虹巷口 · 细雨〕\n酸雨顺着生锈的霓虹招牌往下淌，艾娃把兜帽拉低半寸，冲地下室铁门抬了抬下巴。“老周今晚亮着蓝灯，里头多半有货。别全信他的报价。”',
      initialLocation: '雾城·九号诊所霓虹巷口',
      initialWeather: '细雨',
    },
  ];

  // 为测试卡准备一套短篇原生预设（验证不再写死 2500-4000 字！）
  const cyberPreset = structuredClone(nativePreset);
  cyberPreset.id = '_test_cyber_preset';
  cyberPreset.spec = {
    ...cyberPreset.spec!,
    pov: 'third_limited',
    targetMinChars: 900,
    targetMaxChars: 1500,
    dialogueMedianChars: undefined,
    noColonRatioTarget: undefined,
  };
  presetEngine.save(cyberPreset);

  const origWp = new WorldPackStore(origWpPath);
  origWp.writeBundle({
    meta: origMeta,
    initialState: origInitialState,
    openings: origOpenings,
    entities: origEntities,
    relations: [],
  });
  const origSave = new SaveStore(origSavePath);
  try {
    origSave.initNewSave({
      id: origSaveId,
      title: '纯原创赛博零改码实测',
      worldPackId: origWpId,
      presetId: cyberPreset.id,
      openingId: origOpenings[0].id,
      openingProse: origOpenings[0].content,
      initialState: origInitialState,
    });

    let generatedProse = '';
    let generatedTurnId = '';
    let aftermathEventsCount = 0;

    await executeTurnPipeline({
      worldPack: origWp,
      saveStore: origSave,
      presetEngine,
      actionIntent: {
        text: '陈默推开九号诊所湿漉漉的铁门，掏出200信用点拍在操作台上，问老周昨晚是谁把K-7芯片脱手到下城的。',
        directorMode: 'turbo',
      },
      emit: (ev) => {
        if (ev.event === 'prose_done') {
          generatedProse = ev.data.turn.proseText;
          generatedTurnId = ev.data.turn.id;
        } else if (ev.event === 'aftermath_done') {
          aftermathEventsCount = ev.data.events.length;
        }
      },
    });

    const snap = origSave.getTurnInspectSnapshot(generatedTurnId)!;
    assert.ok(snap, '纯原创卡应落盘完整 TurnInspectSnapshot');
    const l0Segment = snap.promptSegments.find((s) => s.layer === 'L0_cold')?.content || '';
    const l2Segment = snap.promptSegments.find((s) => s.layer === 'L2_hot')?.content || '';
    assert.ok(!l0Segment.includes('2500–4000'), '纯原创短篇预设的 L0 不应出现硬编码 2500–4000');
    assert.ok(!l2Segment.includes('2500–4000'), '纯原创短篇预设的 L2 不应出现硬编码 2500–4000');
    assert.ok(l0Segment.includes('陈默') && l0Segment.includes('艾娃'), '原生预设应自动插值陈默/艾娃');
    assert.ok(l2Segment.includes('老周') && l2Segment.includes('加密便携终端'), 'L2 活体目录应含在域老周与第三原子战术装备栏');
    assert.ok(generatedProse.length >= 600, `纯原创卡生成正文过短: ${generatedProse.length}`);
    assert.ok(!/大安|朝堂|山长|女尊|顾清晏|纪铮/.test(generatedProse), '纯原创赛博正文绝不可串入任何古风残留');

    console.log(
      `✅ [6/6] 纯原创赛博卡零改码实跑通过！正文=${generatedProse.length}字 | 路由=${snap.routingMode} | 激活=${snap.activatedEntities.length}档 | 场记事件=${aftermathEventsCount}条 | L0/L2 0硬编码`,
    );
  } finally {
    origSave.close();
    origWp.close();
    for (const base of [origWpPath, origSavePath]) {
      for (const ext of ['', '-wal', '-shm']) {
        if (fs.existsSync(base + ext)) fs.unlinkSync(base + ext);
      }
    }
    const tmpPresetFile = path.join(PROJECT_ROOT, 'data', 'presets', '_test_cyber_preset.preset.json');
    if (fs.existsSync(tmpPresetFile)) fs.unlinkSync(tmpPresetFile);
  }

  console.log('\n🎉 Phase 2 全栈自动化验收套件（6/6）100% 通过！');
}

main().catch((err) => {
  console.error('❌ Phase 2 验收失败:', err);
  process.exit(1);
});
