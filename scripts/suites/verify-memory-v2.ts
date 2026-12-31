/**
 * DreamForge v0.4.4 上下文与记忆架构＋Batch 6A/6B/6C 拓展 · 零外网确定性回归测试套件
 * 覆盖：Schema v1 守卫、#1–#9、源码深挖 A–E、降级/报错弹窗数据通道、聊天检索、档内收藏、外置大脑
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { computeAgeReport, detectOverusedMotifs, toChineseBigrams } from '../../src/shared/calendar.js';
import { filterL2VolumesBeforeWindow } from '../../src/shared/memory-partition.js';
import {
  applyTextRules,
  compileRegexSafe,
  createStreamingControlTagFilter,
  DEFAULT_GLOBAL_TEXT_RULES,
  degradeProseToMarkdown,
  sanitizeProseForPrompt,
  sanitizeStreamingProse,
} from '../../src/shared/text-rules.js';
import { mergeUiStatePatch, sanitizeUiState } from '../../src/shared/ui-state.js';
import { resolveUiTheme } from '../../src/shared/themes.js';
import { buildWidgetSnapshot, compileSandboxWidgetSrcDoc } from '../../src/shared/widget-sdk.js';
import type {
  CopilotMessageRecord,
  DirectorBeatSheet,
  FloorMemoryRecord,
  LiveWorldState,
  PipelineNotice,
  StoredDomainEvent,
  TurnInspectMemoryDetail,
  TurnInspectSnapshot,
  TurnSSEEvent,
  TextTransformRule,
  WorldPackEntity,
  WorldPackMeta,
} from '../../src/shared/types.js';
import { runSchemaInitWithVersionGuard, SAVE_APPLICATION_ID, SAVE_SCHEMA_VERSION, SchemaVersionError } from '../../src/server/db/schema-version.js';
import { SaveStore } from '../../src/server/db/save-store.js';
import { WorldPackStore } from '../../src/server/db/worldpack.js';
import { R2_REALISTIC_DB_PATH } from '../benchmarks/lib/p5-r2-dataset-lib.js';
import { aftermathQueue } from '../../src/server/engine/aftermath-queue.js';
import { EntityCanonicalizer } from '../../src/server/engine/entity-canonicalizer.js';
import { buildSharedContextFrame } from '../../src/server/engine/context/context-frame.js';
import { buildTurnInspectSnapshot, SaveBusyError, turnPipelineGate } from '../../src/server/engine/orchestrator.js';
import { buildLiveScopedDirectory, runPass0Compiler, type CompiledTurnContext } from '../../src/server/engine/pass0-compiler.js';
import { assembleCopilotPrompt, buildCopilotRolePrompt } from '../../src/server/engine/copilot-context.js';
import { assemblePass2WriterPrompt } from '../../src/server/engine/pass2-writer.js';
import { runPass1Director } from '../../src/server/engine/pass1-director.js';
import { buildChroniclerPromptInputs, buildL2SliceDigest, maybeCompressL2Volume, rebuildL2VolumeById } from '../../src/server/engine/pass3-aftermath.js';
import { projectWorldState } from '../../src/server/engine/state-projector.js';
import { TurnTrace } from '../../src/server/engine/turn-trace.js';
import { streamAnthropicText } from '../../src/server/llm/anthropic.js';
import { shouldTriggerAdaptiveRewrite } from '../../src/server/llm/query-rewrite.js';
import { formatRecalledMemoriesWithBudget, formatRecalledMemoriesWithBudgetDetailed, formatWindowBridgeSummary } from '../../src/server/llm/retrieval.js';
import { partitionInspectMemories } from '../../src/web/components/TurnInspectContent.js';
import { extractFocusedLineSnippets, selectTimeBucketDiverse, toFtsPhrase } from '../../src/server/engine/recall-primitives.js';
import { RecallGraphCache } from '../../src/server/engine/recall-graph.js';
import {
  buildDefaultNativePreset,
  interpolatePresetText,
  parseImportedNativePreset,
  PresetEngine,
  PresetImportValidationError,
} from '../../src/server/preset/preset-engine.js';

function createTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'df-v2-test-'));
}

function makeTestMeta(): WorldPackMeta {
  return {
    schemaVersion: 1,
    protagonistMode: 'customizable',
    id: 'test_wp_v2',
    title: '苍穹测试世界包',
    description: '通用奇幻测试',
    author: 'Tester',
    workKind: 'original',
    protagonistName: '沈砚',
    calendarConfig: {
      daysPerYear: 365,
      benchmarks: [{ name: '陆青', baseAge: 24 }],
      generationMilestones: [],
    },
    meters: [{ key: 'focus', label: '精力', min: 0, max: 100 }],
    buckets: [{ key: 'plot', label: '主线账本', isPlotLedger: true }],
    capabilities: { storyPhases: true, regions: true, entityMetrics: { protagonist: true } },
    regions: [
      { id: 'r_north', name: '北境' },
      { id: 'r_capital', name: '王都' },
    ],
    explicitSkills: [],
    narrativeGuidance: {
    },
    phaseNames: { 1: '第一阶段' },
    sceneChoicesByPhase: {},
    guardrailRules: [],
  };
}

function makeInitialState(): LiveWorldState {
  return {
    world: {
      phase: 1,
      phaseName: '第一阶段',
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
      meters: { focus: 80 },
      currentFocus: '追查失踪线人',
    },
    characters: {
      陆青: {
        status: '活跃',
        role: '核心搭档',
        attitude: '信任',
        delta: '暂无偏离',
        location: '王都·东街',
        tier: 'core',
        cse: { core: '外冷内热', adaptive: '与沈砚共历生死', situational: '常态' },
        directedStances: {},
        cseHistory: [],
      },
      白鸦: {
        status: '活跃',
        role: '线人',
        attitude: '警惕',
        delta: '暂无偏离',
        location: '王都·西市',
        tier: 'vip',
        cse: { core: '市井机警', adaptive: '看重真金白银', situational: '在等接风暗号' },
        directedStances: {},
        cseHistory: [],
      },
      常驻长老: {
        status: '活跃',
        role: '机关守门人',
        attitude: '中立',
        delta: '暂无偏离',
        tier: 'vip',
        cse: { core: '古板恪守规矩', adaptive: '暗中观察年轻人', situational: '常态' },
        directedStances: {},
        cseHistory: [],
      },
    },
    buckets: { plot: {} },
    worldEntities: {},
    modules: {},
    directiveStates: {},
    openLoops: [],
    tombstones: [],
    historyDeviations: [],
    epistemicFacts: [],
  };
}

function makeTestEntities(): WorldPackEntity[] {
  return [
    {
      id: 'ent_always_elder',
      comment: '常驻机关守门人',
      category: 'character',
      entityScope: 'single',
      minPhase: 1,
      maxPhase: null,
      mvuNames: ['常驻长老'],
      aliases: ['守门老者'],
      keywords: ['长老'],
      card: '机关馆守门人，掌管档案库钥匙',
      content: '常驻长老在机关馆值守三十年，最恨他人欺瞒。',
      activationPolicy: 'always',
      directoryVisibility: 'always',
      shortHook: '机关馆守门人',
      region: '王都',
      attachedLocations: [],
      priority: 90,
    },
    {
      id: 'ent_baiya',
      comment: '西市线人白鸦',
      category: 'character',
      entityScope: 'single',
      minPhase: 1,
      maxPhase: null,
      mvuNames: ['白鸦'],
      aliases: ['黑羽探子'],
      keywords: ['白鸦'],
      card: '西市情报贩子',
      content: '白鸦极擅打探消息。',
      activationPolicy: 'semantic',
      directoryVisibility: 'auto',
      shortHook: '西市线人',
      region: '王都',
      attachedLocations: [],
      priority: 60,
    },
    {
      id: 'ent_loc_camp',
      comment: '北境·寒铁军营',
      category: 'scene_geo',
      entityScope: 'single',
      minPhase: 1,
      maxPhase: null,
      mvuNames: [],
      aliases: ['寒铁军营'],
      keywords: ['军营'],
      card: '北境前线大营',
      content: '驻扎在雪线之外的重甲兵营。',
      activationPolicy: 'semantic',
      directoryVisibility: 'auto',
      shortHook: '北境重甲军营',
      region: '北境',
      attachedLocations: ['寒铁军营'],
      priority: 50,
    },
    {
      id: 'ent_event_fake',
      comment: '事件·黑铁私锻案',
      category: 'event',
      entityScope: 'single',
      minPhase: 1,
      maxPhase: null,
      mvuNames: [],
      aliases: ['黑铁私锻案'],
      keywords: ['黑铁'],
      card: '边镇私锻军械案',
      content: '涉及边境走私的案子。',
      activationPolicy: 'semantic',
      directoryVisibility: 'auto',
      shortHook: '边镇私锻军械案',
      region: '北境',
      attachedLocations: [],
      priority: 40,
    },
  ];
}

async function main() {
  console.log('🧪 启动造梦工坊 v0.6.0 记忆架构与线性时间线回归套件...\n');
  assert.equal(SAVE_SCHEMA_VERSION, 1, '正式存档起始版本必须为 1');
  const tmpDir = createTempDir();
  let wp: WorldPackStore | undefined;
  let store: SaveStore | undefined;

  try {
    // ==================== 1. Schema 版本守卫测试 ====================
    console.log('--- [1/14] Schema v1 守卫（拒绝旧版本存档，仅放行正式 v1） ---');
    const v1Path = path.join(tmpDir, 'legacy_v1.sqlite');
    const rawDb = new DatabaseSync(v1Path);
    rawDb.exec('CREATE TABLE save_meta (id TEXT PRIMARY KEY); PRAGMA user_version = 1;');
    rawDb.close();
    assert.throws(() => new SaveStore(v1Path), SchemaVersionError, '旧 v1 库必须被强守卫拒绝');
    const v5Path = path.join(tmpDir, 'legacy_v5.sqlite');
    const rawV5 = new DatabaseSync(v5Path);
    rawV5.exec('CREATE TABLE save_meta (id TEXT PRIMARY KEY); PRAGMA user_version = 5;');
    rawV5.close();
    assert.throws(() => new SaveStore(v5Path), SchemaVersionError, '旧 v5 库必须被强守卫拒绝');
    const v6Path = path.join(tmpDir, 'legacy_v6.sqlite');
    const rawV6 = new DatabaseSync(v6Path);
    rawV6.exec('CREATE TABLE save_meta (id TEXT PRIMARY KEY); PRAGMA user_version = 6;');
    rawV6.close();
    assert.throws(() => new SaveStore(v6Path), SchemaVersionError, '旧 v6 库必须被强守卫拒绝');

    const savePath = path.join(tmpDir, 'test_v2.sqlite');
    const wpPath = path.join(tmpDir, 'test.worldpack.sqlite');
    wp = new WorldPackStore(wpPath);
    const meta = makeTestMeta();
    const initState = makeInitialState();
    const entities = makeTestEntities();
    wp.writeBundle({
      meta,
      scenarios: [{ id: 'scenario_default', title: '默认开局', initialState: initState }],
      openings: [{ scenarioId: 'scenario_default', id: 'op1', title: '开篇', description: 'desc', content: '序幕正文：王都雪落。' }],
      entities,
      relations: [],
    });

    store = new SaveStore(savePath);
    const { rootTurn } = store.initNewSave({
      id: 'sv_v2',
      title: 'v2 测试档',
      worldPackId: meta.id,
      presetId: 'default',
      openingId: 'op1',
      openingProse: '序幕正文：王都雪落。',
      initialState: initState,
    });
    console.log('✅ [1/13] Schema v1 守卫测试通过');

    // ==================== 2. #1 + 新漏洞 D：视野对齐、秘密分层保活、防死人复活 ====================
    console.log('--- [2/13] #1 与投影器硬不变量（秘密保活 / 防复活 / 视野对齐） ---');
    const evList: StoredDomainEvent[] = [];
    let seq = 0;
    const pushEv = (payload: StoredDomainEvent['payload'], source: StoredDomainEvent['source'] = 'chronicler') => {
      seq += 1;
      evList.push({
        id: `ev_${seq}`,
        turnId: 't_1',
        seq,
        payload,
        enabled: true,
        source,
        createdAt: Date.now(),
      });
    };

    // 45 条活跃 Open Loops
    for (let i = 1; i <= 45; i += 1) {
      pushEv({
        type: 'OPEN_LOOP_UPSERTED',
        loopId: `loop_${i}`,
        kind: 'clue',
        title: `伏笔线索${i}`,
        detail: `第${i}条未决线索详情`,
        status: 'open',
      });
    }
    // Turn 1 核心 private 秘密 + 含外部知情者的 private（应自动升格为 local）+ 300 条混合 local/public
    pushEv({
      type: 'FACT_LEARNED',
      factId: 'fact_core_secret_1',
      summary: '主角脑海里藏着穿越前的高维密钥',
      visibility: 'private',
      knownBy: ['沈砚'],
    });
    pushEv({
      type: 'FACT_LEARNED',
      factId: 'fact_contradict_priv',
      summary: '地窖密码是七星连珠',
      visibility: 'private',
      knownBy: ['沈砚', '陆青'],
    });
    for (let i = 1; i <= 280; i += 1) {
      pushEv({
        type: 'FACT_LEARNED',
        factId: `fact_mix_${i}`,
        summary: `混杂事实_${i}`,
        visibility: i % 2 === 0 ? 'public' : 'local',
        knownBy: ['沈砚'],
      });
    }
    // 尝试将 public 降级回 local（非 user_edit 应被禁止倒退）
    pushEv({
      type: 'FACT_LEARNED',
      factId: 'fact_monotonic',
      summary: '城门悬赏告示',
      visibility: 'public',
      knownBy: ['沈砚'],
    });
    pushEv({
      type: 'FACT_LEARNED',
      factId: 'fact_monotonic',
      summary: '城门悬赏告示',
      visibility: 'local',
      knownBy: ['沈砚', '白鸦'],
    });
    // 100 个墓碑 + 尝试用 chronicler 复活第 1 个死人
    for (let i = 1; i <= 100; i += 1) {
      pushEv({
        type: 'ENTITY_DIED',
        name: `路人甲${i}`,
        tombstone: `路人甲${i}（第${i}回阵亡）`,
        cause: `第${i}回阵亡`,
      });
    }
    pushEv(
      {
        type: 'ENTITY_UPDATED',
        name: '路人甲1',
        status: '活跃',
        cseSituational: '突然诈尸站起来',
      },
      'chronicler',
    );

    const state1 = projectWorldState(initState, evList, meta);
    assert.equal(state1.tombstones.length, 100, '100 条墓碑应 100% 留存，不可被 80 上限截断');
    assert.equal(state1.characters['路人甲1']?.status, '已故', 'chronicler 绝不可复活已故人物');
    assert.ok(
      state1.epistemicFacts.some((f) => f.factId === 'fact_core_secret_1'),
      '第 1 条核心 private 秘密必须 100% 留存',
    );
    assert.equal(
      state1.epistemicFacts.find((f) => f.factId === 'fact_contradict_priv')?.visibility,
      'local',
      '含外部知情者的 private 必须自动升格为 local',
    );
    assert.equal(
      state1.epistemicFacts.find((f) => f.factId === 'fact_monotonic')?.visibility,
      'public',
      '非 user_edit 更新旧 factId 时可见性必须单调不倒退',
    );

    // 验证 Pass 3 场记快照（新漏洞 B：正文临时推门角色「白鸦」被 0ms 扫出，且 loop_1 与 fact_core_secret_1 均可见）
    const p3Snap = buildChroniclerPromptInputs({
      meta,
      state: state1,
      actionIntent: { text: '我去茶肆坐坐', directorMode: 'turbo' },
      directorSheet: {
        generatedBy: 'turbo_deterministic',
        sceneSummary: '茶肆小坐',
        presentCharacters: ['沈砚'],
        beats: [],
        skillDecision: { allowed: false, skillId: null, cost: 0 },
        antiComplianceNotes: [],
        safetyNails: [],
        handoffHook: '',
        targetMinChars: 1500,
      },
      proseText: '茶肆门帘一掀，白鸦悄然坐到了角落里，与沈砚对了个眼色。',
      presentHints: ['沈砚'],
    });
    assert.ok(p3Snap.activeLoopsDigest.includes('loop_1:'), 'Pass 3 必须看见早期 loop_1');
    assert.ok(p3Snap.factsSnap.includes('fact_core_secret_1'), 'Pass 3 必须看见早期 private 秘密 ID');
    assert.ok(p3Snap.focusCharNames.includes('白鸦'), 'Pass 3 必须扫出正文中临时出场的角色白鸦');
    console.log('✅ [2/13] #1 与投影器硬不变量测试通过');

    // ==================== 3. #2 + 新漏洞 E：L0 前缀缓存逐字节相等 ====================
    console.log('--- [3/13] #2 turbo/deep 切换下 L0 前缀缓存逐字节不变 ---');
    const presetEngine = new PresetEngine(path.join(tmpDir, 'presets'));
    const preset = buildDefaultNativePreset();
    const turboSheet: DirectorBeatSheet = {
      generatedBy: 'turbo_deterministic',
      sceneSummary: 'test',
      presentCharacters: ['沈砚', '陆青'],
      beats: [{ act: 1, goal: 'g', tensionOrTwist: 't', characterAgendas: [] }],
      skillDecision: { allowed: false, skillId: null, cost: 0 },
      antiComplianceNotes: [],
      safetyNails: [],
      handoffHook: 'h',
      targetMinChars: 1500,
    };
    const deepSheet: DirectorBeatSheet = {
      ...turboSheet,
      generatedBy: 'deep_director',
      targetMinChars: 2800,
    };
    const dummyCompiled = {
      ageReport: computeAgeReport(initState, meta.calendarConfig),
      overusedMotifs: [],
      activatedEntities: [],
      activatedEntityIds: [],
      entityDetailLevels: {},
      presentCharacterHints: ['沈砚', '陆青'],
      activeRelations: [],
      activeOpenLoops: [],
      dueOpenLoops: [],
      querySurface: '第5回行动',
      activeDirectives: [],
      triggeredOnceDirectiveIds: [],
      preTurnResolvedDirectiveIds: [],
      directiveEvaluations: [],
      storyDirectivesText: '',
      customModulesText: '',
      activeCustomModuleIds: [],
      recalledMemories: [],
      fullProseByTurnId: new Map(),
      proseSnippetsByTurnId: new Map(),
      memoryMethod: 'none_needed',
      memoryRerankMode: 'tiered_auto' as const,
      queryRewriteMode: 'adaptive' as const,
      routerProvider: 'local_graph_fts' as const,
      currentRegion: '王都',
      epistemicMatrixText: '【信息差】无',
      liveRosterText: '【活体目录】无',
      liveEntitiesText: '（无）',
      relationsText: '',
      openLoopsText: '',
      routingScores: {},
      routingMode: 'local_graph_fts' as const,
      entityDiagnostics: [],
      memoryDiagnostics: [],
      latencyMs: 1,
    };
    const winTurn5 = { ...rootTurn, id: 't_win_5', turnIndex: 5, userInput: '第5回行动' };
    const p2Turbo = assemblePass2WriterPrompt({
      meta,
      constantEntities: entities.filter((e) => e.activationPolicy === 'always'),
      preset,
      presetEngine,
      state: initState,
      l2Volumes: [{ id: 'v1', toTurnId: rootTurn.id, volumeIndex: 1, fromTurnIndex: 0, toTurnIndex: 4, title: '第一卷', summaryText: '卷宗摘要', createdAt: Date.now() }],
      windowTurns: [winTurn5],
      compiled: dummyCompiled,
      directorSheet: turboSheet,
      actionIntent: { text: '行动', directorMode: 'turbo' },
    });
    const p2Deep = assemblePass2WriterPrompt({
      meta,
      constantEntities: entities.filter((e) => e.activationPolicy === 'always'),
      preset,
      presetEngine,
      state: initState,
      l2Volumes: [{ id: 'v1', toTurnId: rootTurn.id, volumeIndex: 1, fromTurnIndex: 0, toTurnIndex: 4, title: '第一卷', summaryText: '卷宗摘要', createdAt: Date.now() }],
      windowTurns: [winTurn5],
      compiled: dummyCompiled,
      directorSheet: deepSheet,
      actionIntent: { text: '行动', directorMode: 'deep' },
    });
    assert.equal(p2Turbo.systemBlocks[0].text, p2Deep.systemBlocks[0].text, 'L0_cold 在 turbo 与 deep 下必须逐字节相同');
    assert.equal(p2Turbo.systemBlocks[1].text, p2Deep.systemBlocks[1].text, 'L0 卷宗在 turbo 与 deep 下必须逐字节相同');
    assert.ok(p2Deep.messages[p2Deep.messages.length - 1].content.toString().includes('2800'), 'deep 动态字数标尺应仍在热尾生效');
    assert.ok(
      p2Turbo.systemBlocks[0].text.includes('<writer_rules>') &&
        p2Turbo.systemBlocks[0].text.includes('<constant_lore>') &&
        p2Turbo.systemBlocks[1].text.includes('<story_volumes>') &&
        p2Turbo.systemBlocks[1].text.includes('<volume '),
      'B4: L0 与 L1 卷宗必须使用粗粒度 XML 外壳',
    );
    const hotMsgDeep = String(p2Deep.messages[p2Deep.messages.length - 1].content);
    assert.ok(
      hotMsgDeep.includes('<turn_context>') &&
        hotMsgDeep.includes('<live_directory>') &&
        hotMsgDeep.includes('<epistemic_firewall>') &&
        hotMsgDeep.includes('<entity_profiles>') &&
        hotMsgDeep.includes('<director_beats mode="deep">') &&
        hotMsgDeep.includes('<player_action ') &&
        hotMsgDeep.includes('<pre_write_checklist>'),
      'B4: L2 热尾必须具备完整粗粒度 XML 分段结构',
    );
    assert.ok(
      !String(p2Turbo.messages[0].content).includes('<turn_context>'),
      'B4: L1 滑窗对话不得额外包裹 XML',
    );
    const presetWithHotDir = {
      ...preset,
      modules: [
        ...preset.modules,
        {
          id: 'test_hot_dir',
          name: '测试热区导演扰动',
          group: 'test',
          kind: 'toggle' as const,
          enabled: true,
          slot: 'after_history' as const,
          syncToDirector: true,
          order: 99,
          content: '__UNIQUE_HOT_DIRECTOR_SEED__',
        },
      ],
    };
    const p2TurboHot = assemblePass2WriterPrompt({
      meta,
      constantEntities: entities.filter((e) => e.activationPolicy === 'always'),
      preset: presetWithHotDir,
      presetEngine,
      state: initState,
      l2Volumes: [],
      windowTurns: [rootTurn],
      compiled: dummyCompiled,
      directorSheet: turboSheet,
      actionIntent: { text: '行动', directorMode: 'turbo' },
    });
    const p2DeepHot = assemblePass2WriterPrompt({
      meta,
      constantEntities: entities.filter((e) => e.activationPolicy === 'always'),
      preset: presetWithHotDir,
      presetEngine,
      state: initState,
      l2Volumes: [],
      windowTurns: [rootTurn],
      compiled: dummyCompiled,
      directorSheet: deepSheet,
      actionIntent: { text: '行动', directorMode: 'deep' },
    });
    const turboHotText = String(p2TurboHot.messages[p2TurboHot.messages.length - 1].content);
    const deepHotText = String(p2DeepHot.messages[p2DeepHot.messages.length - 1].content);
    assert.equal(turboHotText.split('__UNIQUE_HOT_DIRECTOR_SEED__').length - 1, 1, 'turbo 模式应且仅应注入一次热区同步模块');
    assert.equal(deepHotText.split('__UNIQUE_HOT_DIRECTOR_SEED__').length - 1, 1, 'deep 模式应且仅应注入一次热区同步模块');
    console.log('✅ [3/13] #2 L0 前缀缓存逐字节相等与 Batch 4 XML 分段验证通过');

    // ==================== 4. #4 CSE 多对象 stances[]、50条历史、situational 衰减 ====================
    console.log('--- [4/13] #4 多对象 stances[]、50条历史与 situational 衰减 ---');
    const canon = new EntityCanonicalizer({ entities, state: initState });
    const cseEvents: StoredDomainEvent[] = [
      {
        id: 'c1',
        turnId: 't1',
        seq: 1,
        enabled: true,
        source: 'chronicler',
        createdAt: 1,
        payload: { type: 'CLOCK_ADVANCED', daysDelta: 3, newYearCrossed: false },
      },
      {
        id: 'c2',
        turnId: 't1',
        seq: 2,
        enabled: true,
        source: 'chronicler',
        createdAt: 2,
        payload: canon.canonicalizeEvent({
          type: 'ENTITY_UPDATED',
          name: '黑羽探子',
          location: '北境·寒铁军营',
          cseSituational: '正被巡逻兵盘查',
          stances: [
            { toward: '沈砚', stance: '暗中忌惮又想借势', visibility: 'private' },
            { toward: '陆青', stance: '表面恭顺实则防备', visibility: 'observable' },
          ],
        }),
      },
    ];
    for (let k = 0; k < 45; k += 1) {
      cseEvents.push({
        id: `ch_${k}`,
        turnId: `tk_${k}`,
        seq: 10 + k,
        enabled: true,
        source: 'chronicler',
        createdAt: 10 + k,
        payload: {
          type: 'ENTITY_UPDATED',
          name: '白鸦',
          cseSituational: `动态心境_${k}`,
        },
      });
    }
    const stateCse = projectWorldState(initState, cseEvents, meta, (n) => canon.canonicalizeName(n));
    assert.ok(stateCse.characters['白鸦'].directedStances['沈砚'], '应写入对沈砚单向态度');
    assert.ok(stateCse.characters['白鸦'].directedStances['陆青'], '应写入对陆青单向态度');
    assert.equal(stateCse.characters['白鸦'].cseHistory.length, 48, 'cseHistory 应留存 >20 条（上限50）');
    assert.equal(stateCse.characters['白鸦'].cse.situationalUpdatedDay, 3);

    // 验证 0-6 日 / 7-29 日 / >=30 日 衰减
    const dirDay5 = buildLiveScopedDirectory({
      state: { ...stateCse, world: { ...stateCse.world, elapsedDays: 5, location: '北境·寒铁军营' } },
      meta,
      ageReport: computeAgeReport(stateCse, meta.calendarConfig),
      allEntities: entities,
      currentRegion: '北境',
    });
    assert.ok(dirDay5.includes('白鸦') && dirDay5.includes('当下:动态心境_44'), '5-3=2日应原样展示当下情境');

    const dirDay15 = buildLiveScopedDirectory({
      state: { ...stateCse, world: { ...stateCse.world, elapsedDays: 15, location: '北境·寒铁军营' } },
      meta,
      ageReport: computeAgeReport(stateCse, meta.calendarConfig),
      allEntities: entities,
      currentRegion: '北境',
    });
    assert.ok(dirDay15.includes('[12日前旧况] 动态心境_44'), '15-3=12日应标旧况');

    const dirDay40 = buildLiveScopedDirectory({
      state: { ...stateCse, world: { ...stateCse.world, elapsedDays: 40, location: '北境·寒铁军营' } },
      meta,
      ageReport: computeAgeReport(stateCse, meta.calendarConfig),
      allEntities: entities,
      currentRegion: '北境',
    });
    assert.ok(!dirDay40.includes('动态心境_44'), '>=30日旧况应从单行目录移出');
    console.log('✅ [4/13] #4 测试通过');

    // ==================== 5. #5 动态位置/跨区过滤 ====================
    console.log('--- [5/13] #5 动态 location 覆写静态 region ---');
    const dirCapital = buildLiveScopedDirectory({
      state: { ...stateCse, world: { ...stateCse.world, elapsedDays: 5, location: '王都·东街' } },
      meta,
      ageReport: computeAgeReport(stateCse, meta.calendarConfig),
      allEntities: entities,
      currentRegion: '王都',
    });
    assert.ok(!dirCapital.includes('- 白鸦'), '白鸦动态迁往北境后，王都活体目录不得再列出白鸦');
    assert.ok(dirCapital.includes('常驻长老'), 'directoryVisibility=always 跨区仍常显');
    assert.ok(dirDay5.includes('- 白鸦｜线人｜所在:北境·寒铁军营'), '北境目录必须列出迁入的白鸦并标所在');
    console.log('✅ [5/13] #5 动态位置/跨区过滤通过');

    // ==================== 6. #3 + #6 + #7 + 新漏洞 A/C/E：存储、批量检索、单篇原稿护栏与 CSE 覆盖 ====================
    console.log('--- [6/13] #3 / #6 / #7 / 新漏洞 A/C/E 集成验证 ---');
    const turnsCreated = [rootTurn];
    for (let i = 1; i <= 8; i += 1) {
      const t = store.appendTurn({
        parentId: turnsCreated[turnsCreated.length - 1].id,
        userInput: `第${i}轮行动`,
        actionIntent: { text: `第${i}轮行动`, directorMode: 'turbo' },
        proseText: `这是第${i}轮的完整小说正文，主角在寒铁军营与黑铁私锻案线人碰头。`,
        directorSheet: null,
        activatedLoreIds: [],
        metrics: {},
      });
      turnsCreated.push(t);
      const fakeVec = new Float32Array(8).fill(i === 2 ? 0.9 : 0.1);
      store.upsertFloorMemory({
        turnId: t.id,
        turnIndex: t.turnIndex,
        eraDate: `新历元年一月初${i + 1}`,
        elapsedDays: i * 10,
        location: i === 2 ? '北境·寒铁军营' : '王都·东街',
        summary: i === 2 ? '第2回曾被降级占位摘要' : `第${i}回常规调查摘要`,
        arcTag: i === 2 ? '黑铁私锻案' : undefined,
        source: i === 2 ? 'fallback_degraded' : 'ai',
        presentEntities: i === 2 ? ['沈砚', '陆青'] : ['沈砚'],
        mentionedEntities: i === 2 ? ['白鸦'] : [],
        locations: i === 2 ? ['寒铁军营'] : ['王都·东街'],
        keyActions: [],
        exactQuotes: [],
        commitments: [],
        infoTransfers: [],
        embedding: fakeVec,
      });
    }
    const headTurn = turnsCreated[turnsCreated.length - 1];
    // 删除第3回 memory_l1 模拟后台重启导致的记忆缺失
    const m3 = store.getFloorMemoryByTurnId(turnsCreated[3].id)!;
    store.deleteFloorMemory(m3.id, 'purge');

    const degOrMissing = store.getDegradedOrMissingMemoryTurnIds(headTurn.id, new Set());
    assert.ok(degOrMissing.includes(turnsCreated[2].id), '应识别 fallback_degraded 回合');
    assert.ok(degOrMissing.includes(turnsCreated[3].id), '应识别缺失 memory_l1 的回合');

    // 验证 buildL2SliceDigest 跳过 fallback_degraded 回退原文
    const sliceFms = new Map(
      store.getFloorMemoriesByTurnIds([turnsCreated[1].id, turnsCreated[2].id]).map((m) => [m.turnId, m]),
    );
    const l2Digest = buildL2SliceDigest([turnsCreated[1], turnsCreated[2]], sliceFms);
    assert.ok(!l2Digest.includes('第2回曾被降级占位摘要'), 'L2 压缩绝不可采信 fallback_degraded 空壳');
    assert.ok(l2Digest.includes('这是第2轮的完整小说正文'), 'L2 压缩遇到降级回合必须回退原文');

    // 验证 patchFloorMemory 人工锁定与保留向量
    const m1 = store.getFloorMemoryByTurnId(turnsCreated[1].id)!;
    const m1Updated = store.patchFloorMemory(m1.id, { summary: '人工精修后的第1回摘要' })!;
    assert.equal(m1Updated.source, 'user', '人工纠错后 source 必须标为 user');

    // 验证 #7 批量扫库与单篇原稿知情护栏 + 相对时间差
    const batchRes = store.searchLineageMemoriesBatch({
      targetTurnId: headTurn.id,
      excludeRecentTurnIds: new Set([headTurn.id]),
      queries: [
        {
          queryText: '寒铁军营 黑铁私锻案',
          ftsPriorityText: '寒铁军营 黑铁私锻案',
          queryEmbedding: new Float32Array(8).fill(0.9),
          limit: 10,
        },
        {
          queryText: '常规调查',
          ftsPriorityText: '常规调查',
          queryEmbedding: null,
          limit: 10,
          rankOffset: 2,
          weightScale: 0.9,
        },
      ],
      focusEntities: ['陆青', '白鸦'],
      finalLimit: 6,
    });
    assert.ok(batchRes.length > 0, '#7 批量检索应召回有效记录');
    const singleFormatted = formatRecalledMemoriesWithBudget(
      [batchRes[0].record],
      50_000,
      undefined,
      new Map([[batchRes[0].record.turnId, { userInput: '查军营', proseText: '正文原稿内容' }]]),
      { currentElapsedDays: 400, daysPerYear: 365 },
    );
    assert.ok(singleFormatted.includes('〔知情防穿帮铁律'), '即使仅召回 1 篇原稿也必须带知情防穿帮声明');
    assert.ok(singleFormatted.includes('距今') && singleFormatted.includes('年前'), '应标注距今相对天数与年数');

    // 验证新漏洞 A：Pass 0 生产编译下，companion(陆青)、always(常驻长老) 与 promoted(野生小弟) 均注入实时 CSE 覆盖，且 locations/arcTag 反哺生效
    const stateWithWild: LiveWorldState = {
      ...stateCse,
      characters: {
        ...stateCse.characters,
        野生小弟: {
          status: '活跃',
          role: '新收编跑腿',
          attitude: '忠心',
          delta: '刚立功',
          location: '王都·东街',
          tier: 'promoted',
          cse: { core: '机灵胆大', adaptive: '死心塌地跟着沈砚', situational: '正打听消息' },
          directedStances: { 白鸦: { toward: '白鸦', stance: '提防其两面三刀', visibility: 'private', updatedTurnId: 't1' } },
          cseHistory: [],
        },
      },
    };
    const compiledP0 = await runPass0Compiler({
      worldPack: wp,
      meta,
      saveStore: store,
      state: stateWithWild,
      lineageTurns: [rootTurn, turnsCreated[1], headTurn],
      actionIntent: { text: '让野生小弟和常驻长老一起查一下他之前提过的寒铁军营和白鸦', directorMode: 'turbo' },
      l1WindowTurnIds: new Set([headTurn.id]),
      routerProviderOverride: 'local_graph_fts',
    });
    assert.ok(compiledP0.presentCharacterHints.includes('野生小弟'), '野生晋升 NPC 必须纳入在场提示');
    assert.ok(compiledP0.presentCharacterHints.includes('常驻长老'), 'always 常驻人物必须纳入在场提示');
    assert.ok(compiledP0.liveEntitiesText.includes('死心塌地跟着沈砚'), '野生晋升 NPC 必须注入 CSE 覆盖');
    assert.ok(compiledP0.liveEntitiesText.includes('提防其两面三刀'), 'directedStances 必须覆盖本轮提及的缺席人物');
    assert.ok(compiledP0.liveEntitiesText.includes('暗中观察年轻人'), 'always 常驻人物必须注入 CSE 覆盖');
    console.log('✅ [6/13] #3 / #6 / #7 / 新漏洞 A/C/E 集成验证通过');

    // ==================== 7. #8 泛化闲聊正则 ====================
    console.log('--- [7/13] #8 泛化闲聊闸门正则 ---');
    assert.equal(shouldTriggerAdaptiveRewrite('今天在家里喝咖啡刷手机放松一下，不聊工作。', 200, 36), false, '现代纯闲聊应被 0ms 拦截');
    assert.equal(shouldTriggerAdaptiveRewrite('去咖啡馆逛逛，顺便查一下之前她提过的那桩旧账？', 200, 36), true, '含指代词或问号的请求绝不可误拦截');
    console.log('✅ [7/13] #8 闲聊正则测试通过');

    // ==================== 8. #9 L2 卷宗更新 & 降级/报错弹窗信道 ====================
    console.log('--- [8/13] #9 L2 卷宗 CRUD 与 TurnTrace/AftermathQueue 告警通知通道 ---');
    const v1 = store.appendL2Volume({
      toTurnId: turnsCreated[4].id,
      volumeIndex: 1,
      fromTurnIndex: 0,
      toTurnIndex: 4,
      title: '旧卷宗标题',
      summaryText: '旧卷宗内容',
    });
    const v1Updated = store.updateL2Volume(v1.id, { title: '重压后标题', summaryText: '重压后内容' })!;
    assert.equal(v1Updated.title, '重压后标题');

    const emitted: TurnSSEEvent[] = [];
    const trace = new TurnTrace((ev) => emitted.push(ev), { saveId: 'sv_v2' });
    const h = trace.begin('p0.route', 'pass0', '档案语义路由', '测试中…');
    h.degraded('路由超时已降级本地 FTS', 'Request timeout after 20000ms');
    const stepEv = emitted.find((e) => e.event === 'step' && e.data.status === 'degraded');
    const noticeEv = emitted.find((e) => e.event === 'notice') as { event: 'notice'; data: PipelineNotice } | undefined;
    assert.ok(stepEv, 'TurnTrace.degraded 必须推送信道状态 degraded');
    assert.ok(noticeEv && noticeEv.data.level === 'warn' && noticeEv.data.detail?.includes('20000ms'), '必须实时推送 PipelineNotice 告警');

    await aftermathQueue.enqueue({
      saveId: 'sv_notice_test',
      turnId: 't_notice',
      proseVersion: 1,
      task: async () => {
        aftermathQueue.addNotice('sv_notice_test', 't_notice', {
          id: 'ntc_test_1',
          level: 'warn',
          stage: 'Pass 3 · 场记抽取',
          title: '测试降级通知',
          detail: 'HTTP 503',
          turnId: 't_notice',
          turnIndex: 1,
          createdAt: Date.now(),
        });
      },
    });
    const amStatus = aftermathQueue.getSaveStatus('sv_notice_test');
    assert.equal(amStatus.latest?.notices?.length, 1, 'AftermathQueue 必须保留供前端轮询的 notices');
    console.log('✅ [8/13] #9 与降级/报错告警通道测试通过');

    // ==================== 9. v0.4.4 Batch 1 & Batch 2 专项回归断言 ====================
    console.log('--- [9/13] B1-1..B1-10 & B2-4 专项断言 ---');

    // B1-1: streamAnthropicText SSE error / missing message_stop / refusal / max_tokens
    const mockEndpoint = {
      baseUrl: 'https://mock.local',
      apiKey: 'mock-key',
      model: 'mock-model',
      maxTokens: 1024,
      thinkingBudget: 0,
      timeoutMs: 5000,
    };
    const makeSseResponse = (chunks: string[]) => {
      const encoder = new TextEncoder();
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          for (const ch of chunks) controller.enqueue(encoder.encode(ch));
          controller.close();
        },
      });
      return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
    };
    const origFetch = globalThis.fetch;
    try {
      globalThis.fetch = async () =>
        makeSseResponse([
          'data: {"type":"message_start","message":{"usage":{"input_tokens":10}}}\n\n',
          'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"半截正文"}}\n\n',
          'data: {"type":"error","error":{"type":"overloaded_error","message":"upstream overloaded"}}\n\n',
        ]);
      await assert.rejects(
        () =>
          streamAnthropicText({
            endpoint: mockEndpoint,
            system: [{ text: 'sys' }],
            messages: [{ role: 'user', content: 'hi' }],
            onTextDelta: () => {},
          }),
        /overloaded/i,
        'B1-1: SSE error 事件必须抛出异常而不是静默吞掉',
      );

      globalThis.fetch = async () =>
        makeSseResponse([
          'data: {"type":"message_start","message":{"usage":{"input_tokens":10}}}\n\n',
          'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"断尾正文"}}\n\n',
        ]);
      await assert.rejects(
        () =>
          streamAnthropicText({
            endpoint: mockEndpoint,
            system: [{ text: 'sys' }],
            messages: [{ role: 'user', content: 'hi' }],
            onTextDelta: () => {},
          }),
        'B1-1: 缺失 message_stop 的残流必须拒绝返回',
      );

      globalThis.fetch = async () =>
        makeSseResponse([
          'data: {"type":"message_start","message":{"usage":{"input_tokens":10}}}\n\n',
          'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"拒绝内容"}}\n\n',
          'data: {"type":"message_delta","delta":{"stop_reason":"refusal"},"usage":{"output_tokens":5}}\n\n',
          'data: {"type":"message_stop"}\n\n',
        ]);
      await assert.rejects(
        () =>
          streamAnthropicText({
            endpoint: mockEndpoint,
            system: [{ text: 'sys' }],
            messages: [{ role: 'user', content: 'hi' }],
            onTextDelta: () => {},
          }),
        'B1-1: stop_reason=refusal 必须拒绝返回',
      );

      globalThis.fetch = async () =>
        makeSseResponse([
          'data: {"type":"message_start","message":{"usage":{"input_tokens":10}}}\n\n',
          'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"超限正文"}}\n\n',
          'data: {"type":"message_delta","delta":{"stop_reason":"max_tokens"},"usage":{"output_tokens":1024}}\n\n',
          'data: {"type":"message_stop"}\n\n',
        ]);
      const maxTokRes = await streamAnthropicText({
        endpoint: mockEndpoint,
        system: [{ text: 'sys' }],
        messages: [{ role: 'user', content: 'hi' }],
        onTextDelta: () => {},
      });
      assert.equal(maxTokRes.truncatedByMaxTokens, true, 'B1-1: max_tokens 应标注 truncatedByMaxTokens');
      assert.equal(maxTokRes.stopReason, 'max_tokens');
    } finally {
      globalThis.fetch = origFetch;
    }

    // B1-2: 思考/控制标签清洗、流式过滤器与 ReDoS 防护
    const dirtySample =
      '前导废话</think>\n<thinking>密谋</thinking>\n正当正文<df-ornament>分割</df-ornament>\n<mirror_options>选项</mirror_options>\n<thought>未闭合尾巴';
    const storedClean = applyTextRules(dirtySample, DEFAULT_GLOBAL_TEXT_RULES, 'on_store');
    assert.ok(!storedClean.includes('密谋') && !storedClean.includes('未闭合尾巴') && !storedClean.includes('前导废话'));
    assert.ok(storedClean.includes('正当正文'));
    const promptClean = sanitizeProseForPrompt(storedClean, DEFAULT_GLOBAL_TEXT_RULES);
    assert.ok(promptClean.includes('<df-ornament>') && promptClean.includes('正当正文'), 'B1-2: 默认空规则不得擅自隐藏展示组件');
    const hideOrnament: TextTransformRule[] = [{
      id: 'test_hide_ornament',
      name: '隐藏装饰条',
      enabled: true,
      scope: 'for_prompt',
      pattern: '<df-ornament>[\\s\\S]*?<\\/df-ornament>',
      flags: 'gi',
      replacement: '',
      order: 1,
    }];
    assert.ok(!sanitizeProseForPrompt(storedClean, hideOrnament).includes('<df-ornament>'), 'B1-2: 显式 for_prompt 规则应隐藏展示组件');
    assert.equal(sanitizeStreamingProse('<think>内部推理'), '', 'B1-2: 流式未闭合 <think> 不得漏出正文');
    const sFilter = createStreamingControlTagFilter();
    let streamedVisible = '';
    for (const ch of ['<thi', 'nk>私密思', '考</th', 'ink>可见正文']) {
      streamedVisible += sFilter.push(ch);
    }
    streamedVisible += sFilter.flush();
    assert.equal(streamedVisible, '可见正文', 'B1-2: 分片流式标签过滤不得泄露任何思考片段');
    const dirtyDigest = buildL2SliceDigest(
      [{ ...headTurn, turnIndex: 1, proseText: '<thinking>泄露</thinking>真剧情<df-ornament>饰</df-ornament>' }],
      new Map(),
      hideOrnament,
    );
    assert.ok(!dirtyDigest.includes('泄露') && !dirtyDigest.includes('<df-ornament>') && dirtyDigest.includes('真剧情'));
    assert.equal(compileRegexSafe('(a+)+$', 'gi'), null, 'B1-2/B1-10: 灾难性回溯正则应被安全拒绝');
    const cachedRe = compileRegexSafe('剑[气光]', 'g');
    assert.ok(cachedRe && cachedRe.test('剑气') && compileRegexSafe('剑[气光]', 'g')?.test('剑光'));

    // B1-3: turnPipelineGate (SaveMutationCoordinator) 互斥锁与中止等待
    const gateLog: string[] = [];
    const ctrl1 = new AbortController();
    const unreg1 = turnPipelineGate.registerController('gate_save_1', ctrl1);
    const pGate1 = turnPipelineGate.run('gate_save_1', ctrl1.signal, async () => {
      gateLog.push('start1');
      await new Promise<void>((resolve) => {
        if (ctrl1.signal.aborted) {
          resolve();
          return;
        }
        ctrl1.signal.addEventListener('abort', () => resolve(), { once: true });
      });
      gateLog.push('end1');
    });
    await new Promise((r) => setTimeout(r, 10));
    await assert.rejects(
      () =>
        turnPipelineGate.run('gate_save_1', undefined, async () => {
          gateLog.push('overlap2');
        }),
      (err) => err instanceof SaveBusyError,
      'B1-3: 同存档并发互斥锁必须立即以 SaveBusyError 拦截抢占',
    );
    await turnPipelineGate.abortAndWaitForSave('gate_save_1');
    unreg1();
    await pGate1;
    await turnPipelineGate.run('gate_save_1', undefined, async () => {
      gateLog.push('start2');
      gateLog.push('end2');
    });
    assert.deepEqual(gateLog, ['start1', 'end1', 'start2', 'end2'], 'B1-3: 中止等待收敛后才允许下一轮进入同存档互斥锁');

    // B1-4 & B1-5: Pass 3 原子乐观锁防写脏 + domain_events seq 唯一递增
    const lockTurn = store.appendTurn({
      parentId: headTurn.id,
      userInput: '测试并发修改',
      actionIntent: { text: '测试并发修改', directorMode: 'turbo' },
      proseText: '初始生成正文内容。',
      directorSheet: null,
      activatedLoreIds: [],
      metrics: { directorMode: 'turbo' },
    });
    assert.equal(lockTurn.proseVersion, 1);
    const updatedProseTurn = store.updateTurnProse(lockTurn.id, '玩家润色后的正文。');
    assert.equal(updatedProseTurn?.proseVersion, 2);

    const staleCommit = store.commitTurnAftermathAtomic({
      turnId: lockTurn.id,
      expectedProseVersion: 1,
      replaceExisting: false,
      events: [{ source: 'chronicler', payload: { type: 'METER_CHANGED', meterKey: 'focus', delta: -5, reason: '旧版本遗留' } }],
      options: [{ id: 'opt_old', dimension: '测试', label: '旧选项', actionText: '旧行动' }],
      guardrailAlerts: [],
      floorMemory: {
        turnId: lockTurn.id,
        turnIndex: lockTurn.turnIndex,
        eraDate: '新历元年第1日',
        elapsedDays: 1,
        location: '测试地点',
        summary: '旧版本记忆',
        presentEntities: [],
        mentionedEntities: [],
        locations: [],
        keyActions: [],
        exactQuotes: [],
        commitments: [],
        infoTransfers: [],
        notableDetails: [],
      },
    });
    assert.equal(staleCommit.committed, false, 'B1-4: proseVersion 过期时原子提交必须拒绝且回滚');
    assert.equal(store.getTurnEvents(lockTurn.id).length, 0, 'B1-4: 过期提交后 domain_events 必须零写入');
    assert.equal(store.getTurn(lockTurn.id)!.options.length, 0, 'B1-4: 过期提交后 options 必须零写入');
    assert.equal(store.getFloorMemoryByTurnId(lockTurn.id), null, 'B1-4: 过期提交后 FloorMemory 必须零写入');

    const freshCommit = store.commitTurnAftermathAtomic({
      turnId: lockTurn.id,
      expectedProseVersion: 2,
      replaceExisting: false,
      events: [{ source: 'chronicler', payload: { type: 'METER_CHANGED', meterKey: 'focus', delta: 3, reason: '新版事件' } }],
      options: [{ id: 'opt_new', dimension: '测试', label: '新选项', actionText: '新行动' }],
      guardrailAlerts: [],
      floorMemory: {
        turnId: lockTurn.id,
        turnIndex: lockTurn.turnIndex,
        eraDate: '新历元年第1日',
        elapsedDays: 1,
        location: '测试地点',
        summary: '新版记忆',
        presentEntities: [],
        mentionedEntities: [],
        locations: [],
        keyActions: [],
        exactQuotes: [],
        commitments: [],
        infoTransfers: [],
        notableDetails: [],
      },
    });
    assert.equal(freshCommit.committed, true, 'B1-4: 版本匹配时必须原子落盘');

    // B1-5 seq/layer 分层防碰撞回归：append -> replace -> append
    store.appendDomainEvents(lockTurn.id, [
      { source: 'user_edit', payload: { type: 'METER_CHANGED', meterKey: 'focus', delta: 1, reason: '手工修正1' } },
    ]);
    store.replaceTurnAftermathEvents(lockTurn.id, [
      { source: 'chronicler', payload: { type: 'METER_CHANGED', meterKey: 'focus', delta: 2, reason: '重抽事件' } },
    ]);
    store.appendDomainEvents(lockTurn.id, [
      { source: 'user_edit', payload: { type: 'METER_CHANGED', meterKey: 'focus', delta: 0, setValue: 42, reason: '手工修正2' } },
    ]);
    const evAfterSeq = store.getTurnEvents(lockTurn.id);
    const layerSeqKeys = new Set(evAfterSeq.map((e) => `${e.layer ?? 1}:${e.seq}`));
    assert.equal(layerSeqKeys.size, evAfterSeq.length, 'B1-5: domain_events (layer, seq) 组合必须严格唯一');
    for (let i = 1; i < evAfterSeq.length; i++) {
      const prevLayer = evAfterSeq[i - 1].layer ?? 1;
      const curLayer = evAfterSeq[i].layer ?? 1;
      assert.ok(
        curLayer > prevLayer || (curLayer === prevLayer && evAfterSeq[i].seq > evAfterSeq[i - 1].seq),
        'B1-5: 必须严格按 (layer ASC, seq ASC) 排序且同层 seq 严格递增',
      );
    }
    const projAfterLayerEdit = store.projectStateAt(lockTurn.id, meta);
    assert.equal(projAfterLayerEdit.protagonist.meters.focus, 42, 'B1-5: 重抽 layer=1 事件不得覆盖 layer=2 的 user_edit');

    // B1-6: 状态投影器 4 处边界修复
    const baseProjState = store.getInitialState();
    const emptyPhaseState = projectWorldState(
      baseProjState,
      [
        {
          id: 'ev_clk_empty',
          turnId: lockTurn.id,
          seq: 1,
          source: 'chronicler',
          enabled: true,
          createdAt: Date.now(),
          payload: { type: 'CLOCK_ADVANCED', daysDelta: 1, newYearCrossed: false, phase: 4 },
        },
      ],
      { phaseNames: {}, meters: meta.meters, calendarConfig: meta.calendarConfig, protagonistName: meta.protagonistName },
    );
    assert.equal(emptyPhaseState.world.phase, 4, 'B1-6: 空 phaseNames 时合法 phase 不应被误压成 1');

    const clampedPhaseState = projectWorldState(
      baseProjState,
      [
        {
          id: 'ev_clk_clamp',
          turnId: lockTurn.id,
          seq: 1,
          source: 'chronicler',
          enabled: true,
          createdAt: Date.now(),
          payload: { type: 'CLOCK_ADVANCED', daysDelta: 1, newYearCrossed: false, phase: 99 },
        },
        {
          id: 'ev_meter_nan',
          turnId: lockTurn.id,
          seq: 2,
          source: 'chronicler',
          enabled: true,
          createdAt: Date.now(),
          payload: { type: 'METER_CHANGED', meterKey: 'focus', delta: Number.NaN, reason: 'test' },
        },
        {
          id: 'ev_die_1',
          turnId: lockTurn.id,
          seq: 3,
          source: 'chronicler',
          enabled: true,
          createdAt: Date.now(),
          payload: { type: 'ENTITY_DIED', name: '张三丰', tombstone: '张三丰（陨落）' },
        },
        {
          id: 'ev_die_2',
          turnId: lockTurn.id,
          seq: 4,
          source: 'chronicler',
          enabled: true,
          createdAt: Date.now(),
          payload: { type: 'ENTITY_DIED', name: '张三', tombstone: '张三（卒）' },
        },
        {
          id: 'ev_fact_missing',
          turnId: lockTurn.id,
          seq: 5,
          source: 'chronicler',
          enabled: true,
          createdAt: Date.now(),
          payload: { factId: 'f_missing', type: 'FACT_LEARNED', fact: '秘密情报' } as unknown as StoredDomainEvent['payload'],
        },
      ],
      { phaseNames: { 1: '阶段一', 2: '阶段二' }, meters: meta.meters, calendarConfig: meta.calendarConfig, protagonistName: meta.protagonistName },
    );
    assert.equal(clampedPhaseState.world.phase, 2, 'B1-6: 越界 phase 应钳制到已定义最大阶段');
    assert.ok(Number.isFinite(clampedPhaseState.protagonist.meters.focus), 'B1-6: NaN meter 变动必须被忽略');
    assert.ok(
      clampedPhaseState.tombstones.some((t) => t.startsWith('张三丰（')) &&
        clampedPhaseState.tombstones.some((t) => t.startsWith('张三（')),
      'B1-6: 张三丰墓碑不得误拦张三写入墓碑',
    );
    const addedFact = clampedPhaseState.epistemicFacts.find((f) => f.factId === 'f_missing');
    assert.ok(addedFact && addedFact.visibility === 'local', 'B1-6: FACT_LEARNED 缺省字段与 visibility 应兜底 local');

    // B1-7: 序幕 FTS 索引 + updateTurnProse 空/序幕 + schema guard 事务回滚
    const checkFtsStmt = (bgText: string): string[] => {
      const roDb = new DatabaseSync(savePath, { readOnly: true });
      try {
        const q = toChineseBigrams(bgText)
          .split(/\s+/)
          .filter(Boolean)
          .map((t) => `"${t}"`)
          .join(' AND ');
        const rows = roDb.prepare('SELECT turn_id FROM turns_prose_fts WHERE turns_prose_fts MATCH ?').all(q) as Array<{
          turn_id: string;
        }>;
        return rows.map((r) => r.turn_id);
      } finally {
        roDb.close();
      }
    };
    assert.ok(checkFtsStmt('王都雪落').includes(rootTurn.id), 'B1-7: initNewSave 后序幕必须立即可全文检索');
    store.updateTurnProse(rootTurn.id, '修订后的开场白剑雨倾盆');
    assert.ok(checkFtsStmt('剑雨倾盆').includes(rootTurn.id), 'B1-7: 润色序幕后 FTS5 索引必须同步刷新');
    assert.equal(store.updateTurnProse('not_exist_turn', 'noop'), null, 'B1-7: 不存在的 turnId 应返回 null');

    const txTestDb = new DatabaseSync(':memory:');
    assert.throws(() => {
      runSchemaInitWithVersionGuard(txTestDb, { applicationId: SAVE_APPLICATION_ID, expected: 2, filePath: ':memory:', label: 'TestDB' }, () => {
        txTestDb.exec('CREATE TABLE should_rollback (id TEXT PRIMARY KEY)');
        throw new Error('simulated init crash');
      });
    }, /simulated init crash/);
    const leftover = txTestDb
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='should_rollback'")
      .get();
    assert.equal(leftover, undefined, 'B1-7: 建表失败必须整体回滚，不得留下残表');
    assert.equal(txTestDb.prepare('PRAGMA user_version').get()?.user_version, 0);
    assert.equal(txTestDb.prepare('PRAGMA application_id').get()?.application_id, 0);

    txTestDb.close();

    // B1-9 & B1-10: PresetEngine 容错/安全插值 + ST 校验 + detectOverusedMotifs
    const corruptPresetDir = path.join(tmpDir, 'presets');
    fs.mkdirSync(corruptPresetDir, { recursive: true });
    const presetEng = new PresetEngine(corruptPresetDir);
    const defaultDoc = buildDefaultNativePreset();
    const stalePreset = path.join(corruptPresetDir, `${defaultDoc.id}.preset.json`);
    const legacyJson = JSON.stringify({ ...defaultDoc, format: undefined, schemaVersion: 5 });
    fs.writeFileSync(stalePreset, legacyJson);
    assert.throws(() => presetEng.ensureDefaultPreset(), /格式不符/);
    assert.equal(fs.readFileSync(stalePreset, 'utf8'), legacyJson);
    fs.unlinkSync(stalePreset);
    presetEng.ensureDefaultPreset();
    fs.writeFileSync(path.join(corruptPresetDir, 'broken.json'), '{not-valid-json', 'utf8');
    const loadedPresets = presetEng.list();
    assert.ok(loadedPresets.length >= 1, 'B1-9: 单份损坏预设 JSON 不得拖垮全部预设列表');
    assert.equal(
      interpolatePresetText('主角={{protagonist}}', { protagonist: '$&{{companion}}_1' }),
      '主角=$&{{companion}}_1',
      'B1-10: 占位符替换不得触发 $& 或二次递归展开',
    );
    assert.throws(
      () => parseImportedNativePreset({ prompts: [] }),
      PresetImportValidationError,
      'B1-9: 非原生预设或空模块预设必须拒绝导入',
    );
    assert.deepEqual(detectOverusedMotifs(['他负手立于阶前'], ['负手']), [], 'B1-10: 仅出现 1 次不应触发黑名单禁用');
    assert.ok(
      detectOverusedMotifs(['他负手立于阶前', '他再次负手望月'], ['负手']).length === 1,
      'B1-10: 出现 2 次应触发动作黑名单提醒',
    );

    // B2-4: 微件 CSP 与 SDK 编译安全断言
    const inlineFixtureHtml = `<div id="root"></div><script>
const s = window.DreamForgeUI.getSnapshot();
document.getElementById('root').textContent = s.saveTitle;
</script>`;
    const compiledWidget = compileSandboxWidgetSrcDoc({
      htmlBundle: inlineFixtureHtml,
      channelId: 'ch_sec_test',
      initialSnapshot: buildWidgetSnapshot({
        saveId: 'sv',
        saveTitle: 't',
        headTurnId: 'h',
        streaming: false,
        worldPackMeta: meta,
        state: baseProjState,
        latestTurn: null,
        latestEvents: [],
        formatEventBadge: () => '',
        theme: resolveUiTheme(meta.uiConfig, {}),
      }),
      slot: 'action_popover',
    });
    assert.ok(compiledWidget.includes("Content-Security-Policy") && compiledWidget.includes("connect-src 'none'"));
    assert.ok(
      compiledWidget.includes('emitStateEvents') &&
        compiledWidget.includes('stageTurnPayload') &&
        compiledWidget.includes('closePopover') &&
        compiledWidget.includes('df:visibility_shown'),
      'B2-4: 编译后 SDK 必须内置 v0.8 读写状态/暂存/关浮层与显隐重测协议',
    );
    console.log('✅ [9/13] v0.4.4 Batch 1 & Batch 2 专项回归断言全部通过');

    // ==================== 10. Batch 3 长档递归 CTE / 批量去 N+1 / 分页 与 Batch 4 XML 专项断言 ====================
    console.log('--- [10/13] B3-1 递归 CTE / 批量去 N+1 / 千轮查询耗时 & B4-1 XML 容器标签断言 ---');
    const b3SavePath = path.join(tmpDir, 'b3_paging.sqlite');
    const b3Store = new SaveStore(b3SavePath);
    const { rootTurn: b3Root } = b3Store.initNewSave({
      id: 'sv_b3',
      title: 'B3 分页测试档',
      worldPackId: meta.id,
      presetId: 'default',
      openingId: 'op1',
      openingProse: '序幕正文',
      initialState: initState,
    });
    let prevB3Id = b3Root.id;
    let forkAnchorId = b3Root.id;
    for (let i = 1; i <= 45; i += 1) {
      const t = b3Store.appendTurn({
        parentId: prevB3Id,
        userInput: `第${i}回动作`,
        actionIntent: { text: `第${i}回动作`, directorMode: 'turbo' },
        proseText: `第${i}回正文内容：王都夜雪未歇。`,
        directorSheet: null,
        activatedLoreIds: [],
        metrics: { proseChars: 16 },
      });
      b3Store.appendDomainEvents(t.id, [
        { source: 'chronicler', payload: { type: 'METER_CHANGED', meterKey: 'focus', delta: -1, reason: `t${i}` } },
      ]);
      b3Store.upsertFloorMemory({
        turnId: t.id,
        turnIndex: t.turnIndex,
        eraDate: `新历元年第${i}日`,
        elapsedDays: i,
        location: '王都',
        summary: `第${i}回摘要`,
        presentEntities: ['沈砚'],
        mentionedEntities: [],
        locations: ['王都'],
        keyActions: [],
        exactQuotes: [],
        commitments: [],
        infoTransfers: [],
      });
      if (i === 20) forkAnchorId = t.id;
      prevB3Id = t.id;
    }
    // 使用 v0.5.0 物理独立副本分叉（VACUUM INTO + configureForkedClone），验证完全隔离的平行存档与前缀检索
    const b3ForkPath = path.join(tmpDir, 'b3_fork_isolated.sqlite');
    b3Store.vacuumInto(b3ForkPath);
    const b3ForkStore = new SaveStore(b3ForkPath);
    b3ForkStore.configureForkedClone({
      newSaveId: 'sv_b3_fork',
      title: 'B3 分页测试档 · 测试平行线',
      targetTurnId: forkAnchorId,
      sourceSaveId: b3Store.getMeta().id,
      sourceTitle: b3Store.getMeta().title,
    });
    const altTurn21 = b3ForkStore.appendTurn({
      parentId: forkAnchorId,
      userInput: '分支第21回',
      actionIntent: { text: '分支第21回', directorMode: 'turbo' },
      proseText: '平行线分支正文',
      directorSheet: null,
      activatedLoreIds: [],
      metrics: { proseChars: 8 },
    });

    const limitedIds = b3Store.getLineageTurnIds(prevB3Id, 30);
    assert.equal(limitedIds.length, 30, 'B3-1: getLineageTurnIds(limit=30) 必须精确返回最近 30 个节点');
    assert.equal(limitedIds[0].turnIndex, 16, 'B3-1: ORDER BY d DESC 必须保证最旧在首');
    assert.equal(limitedIds[29].turnIndex, 45, 'B3-1: ORDER BY d DESC 必须保证最新在尾');

    const limitedTurns = b3Store.getLineageTurns(prevB3Id, 30);
    assert.equal(limitedTurns.length, 30);
    assert.equal(limitedTurns[0].turnIndex, 16);
    assert.equal(limitedTurns[29].turnIndex, 45);

    const eventsBatch = b3Store.getTurnEventsBatch(limitedTurns.map((t) => t.id));
    assert.equal(Object.keys(eventsBatch).length, 30);
    assert.equal(eventsBatch[limitedTurns[0].id]?.length, 1);

    const recentFms = b3Store.getLineageFloorMemories(prevB3Id, 10);
    assert.equal(recentFms.length, 10);
    assert.equal(recentFms[0].turnIndex, 36);
    assert.equal(recentFms[9].turnIndex, 45);

    const treeNodes = b3Store.getAllTurnsTree();
    assert.equal(treeNodes.length, 46);
    assert.equal(b3ForkStore.getAllTurnsTree().length, 22);

    const pagedEvents = b3Store.listLineageEvents(prevB3Id, { limit: 15, offset: 0, order: 'desc' });
    assert.equal(pagedEvents.total, 45);
    assert.equal(pagedEvents.events.length, 15);
    assert.equal(pagedEvents.hasMore, true);
    assert.equal(pagedEvents.events[0].turnIndex, 45);

    const projected45 = b3Store.projectStateAt(prevB3Id, meta);
    assert.equal(projected45.protagonist.meters.focus, 35, 'B3-1: 批量事件投影必须保持 100% 精确');

    // B6A: 线性存档检索前缀边界隔离 + 物理分叉互不污染
    const mainSearch = b3Store.searchProse({ q: '平行线分支', limit: 10 });
    assert.equal(mainSearch.hits.length, 0, 'B6A: 分叉平行线正文绝不得污染主线存档检索');
    const forkPrefixSearch = b3ForkStore.searchProse({ q: '平行线分支', targetTurnId: forkAnchorId, limit: 10 });
    assert.equal(forkPrefixSearch.hits.length, 0, 'B6A: 传入 targetTurnId 前缀时不得命中目标节点之后的回合');
    const forkAllSearch = b3ForkStore.searchProse({ q: '平行线分支', limit: 10 });
    const altHit = forkAllSearch.hits.find((h) => h.turnId === altTurn21.id);
    assert.ok(altHit && altHit.snippet.includes('平行线分支') && altHit.highlightRanges.length > 0);
    b3ForkStore.close();
    b3Store.close();

    // 验证递归 CTE 查询计划走索引而非全表 SCAN turns
    const planDb = new DatabaseSync(b3SavePath, { readOnly: true });
    const planRows = planDb
      .prepare(
        `EXPLAIN QUERY PLAN
         WITH RECURSIVE chain(id, parent_id, turn_index, d) AS (
           SELECT id, parent_id, turn_index, 0 FROM turns WHERE id = ?
           UNION ALL
           SELECT t.id, t.parent_id, t.turn_index, chain.d + 1
           FROM turns t JOIN chain ON t.id = chain.parent_id
           WHERE chain.parent_id IS NOT NULL AND chain.d + 1 < 30
         )
         SELECT id, parent_id, turn_index FROM chain ORDER BY d DESC`,
      )
      .all(prevB3Id) as Array<{ detail: string }>;
    planDb.close();
    const planSummary = planRows.map((r) => r.detail).join(' | ');
    assert.ok(!/SCAN\s+turns\b/i.test(planSummary), `B3-1: 递归 CTE 不得触发 SCAN turns，实际计划：${planSummary}`);

    // 若千轮基准库存在，实测最近 30 回与状态投影冷读耗时
    // （零向后兼容：旧 schema 版本基准库跳过并提示重建，绝不修改该本地归档文件）
    let r2BenchmarkUsable = fs.existsSync(R2_REALISTIC_DB_PATH);
    if (r2BenchmarkUsable) {
      try {
        const probeDb = new DatabaseSync(R2_REALISTIC_DB_PATH, { readOnly: true });
        const probeRow = probeDb.prepare('PRAGMA user_version').get() as { user_version?: number } | undefined;
        const appId = probeDb.prepare('PRAGMA application_id').get()?.application_id;
        probeDb.close();
        if (appId !== SAVE_APPLICATION_ID || Number(probeRow?.user_version ?? 0) !== SAVE_SCHEMA_VERSION) {
          r2BenchmarkUsable = false;
          console.log(`   ⚠️ 千轮基准库 schema v${Number(probeRow?.user_version ?? 0)} 与当前 v${SAVE_SCHEMA_VERSION} 不一致，已跳过实测（零向后兼容；可用 pnpm run bench:build 重建）`);
        }
      } catch {
        r2BenchmarkUsable = false;
      }
    }
    if (r2BenchmarkUsable) {
      const r2Store = new SaveStore(R2_REALISTIC_DB_PATH);
      const t0 = performance.now();
      const head = r2Store.getMeta().headTurnId;
      const latest30 = r2Store.getLineageTurns(head, 30);
      const evMap = r2Store.getTurnEventsBatch(latest30.map((t) => t.id));
      const fms30 = r2Store.getLineageFloorMemories(head, 30);
      const st = r2Store.projectStateAt(head, meta);
      const elapsedMs = performance.now() - t0;
      r2Store.close();
      assert.equal(latest30.length, 30);
      assert.equal(Object.keys(evMap).length, 30);
      assert.equal(fms30.length, 30);
      assert.ok(st.world.phase >= 1);
      assert.ok(elapsedMs < 1000, `B3-1: 千轮基准库分页加载耗时异常过高：${elapsedMs.toFixed(1)}ms`);
      console.log(`   ⏱️ 千轮基准库 30 回分页+状态投影耗时：${elapsedMs.toFixed(1)}ms`);
    }

    // B4: formatRecalledMemoriesWithBudget XML 结构验证
    const recalledXml = formatRecalledMemoriesWithBudget(
      [
        {
          id: 'fm_x1',
          turnId: 't_x1',
          turnIndex: 12,
          eraDate: '新历元年二月',
          elapsedDays: 35,
          location: '王都',
          summary: '密约摘要',
          arcTag: '暗线',
          source: 'ai',
          presentEntities: ['沈砚'],
          mentionedEntities: [],
          locations: ['王都'],
          keyActions: [],
          exactQuotes: [],
          commitments: [],
          infoTransfers: [],
          createdAt: 1,
        },
      ],
      50_000,
      undefined,
      new Map([['t_x1', { userInput: '夜访', proseText: '正文原文' }]]),
      { currentElapsedDays: 100, daysPerYear: 365 },
    );
    assert.ok(
      recalledXml.includes('<memory_turn index="12" date="新历元年二月" days_ago="65" location="王都" arc="暗线" mode="full_prose">'),
      'B4-2: recalled_history 必须渲染标准 <memory_turn> 属性',
    );
    assert.ok(!/^\s*<\/?(?:content|story|response|prose)(?:\s|>)/im.test(recalledXml), 'B4-1: 禁止输出型容器标签');
    console.log('✅ [10/13] B3-1/B3-2 分页去 N+1 与 B4-1/B4-2 XML 结构断言通过');

    // ==================== 11. Batch 6A 全文检索 & Batch 6B 档内收藏 ====================
    console.log('--- [11/13] B6A 全文检索与 B6B 收藏（Schema v1） ---');
    if (!store) throw new Error('SaveStore 未初始化');
    const b6Store = store;
    const multiSearch = b6Store.searchProse({ q: '寒铁军营', limit: 30 });
    assert.ok(multiSearch.total > 0, 'B6A: 多字检索必须命中');
    assert.ok(
      multiSearch.hits.some((h) => h.matchSource !== 'user' && h.snippet.includes('寒铁军营')),
      'B6A: 正文命中必须回表生成原文片段与高亮',
    );
    const singleCharSearch = b6Store.searchProse({ q: '剑', limit: 10 });
    assert.ok(
      singleCharSearch.hits.some((h) => h.turnId === rootTurn.id),
      'B6A: 单字查询必须回表 instr 兜底命中序幕正文',
    );
    const orFallbackSearch = b6Store.searchProse({
      q: '寒铁 绝对不存在的词XYZ',
      limit: 10,
    });
    assert.ok(orFallbackSearch.total > 0, 'B6A: AND 粗筛零命中必须回退 OR 散词命中');
    assert.ok(
      !orFallbackSearch.hits.some((h) => h.snippet.includes('绝对不存在的词XYZ')),
      'B6A: 片段高亮不得凭空拼出未命中的词',
    );

    // 6B/6C/7: v2、v3、v4 存档必须被正式双标识守卫拒绝
    const legacyV2Path = path.join(tmpDir, 'legacy_v2.sqlite');
    const rawV2 = new DatabaseSync(legacyV2Path);
    rawV2.exec('CREATE TABLE save_meta (id TEXT PRIMARY KEY); PRAGMA user_version = 2;');
    rawV2.close();
    assert.throws(
      () => new SaveStore(legacyV2Path),
      SchemaVersionError,
      'B7: 正式格式拒收旧 v2 存档必须被强守卫拒绝',
    );
    const legacyV3Path = path.join(tmpDir, 'legacy_v3.sqlite');
    const rawV3 = new DatabaseSync(legacyV3Path);
    rawV3.exec('CREATE TABLE save_meta (id TEXT PRIMARY KEY); PRAGMA user_version = 3;');
    rawV3.close();
    assert.throws(
      () => new SaveStore(legacyV3Path),
      SchemaVersionError,
      'B7: 正式格式拒收旧 v3 存档必须被强守卫拒绝',
    );
    const legacyV4Path = path.join(tmpDir, 'legacy_v4.sqlite');
    const rawV4 = new DatabaseSync(legacyV4Path);
    rawV4.exec('CREATE TABLE save_meta (id TEXT PRIMARY KEY); PRAGMA user_version = 4;');
    rawV4.close();
    assert.throws(
      () => new SaveStore(legacyV4Path),
      SchemaVersionError,
      'B7: 正式格式拒收旧 v4 存档必须被强守卫拒绝',
    );

    const metaDb = new DatabaseSync(savePath, { readOnly: true });
    const b6Tables = metaDb
      .prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('bookmarks','copilot_topics','copilot_messages')",
      )
      .all() as Array<{ name: string }>;
    const copilotCols = metaDb
      .prepare("PRAGMA table_info('copilot_messages')")
      .all() as Array<{ name: string }>;
    const turnCols = metaDb
      .prepare("PRAGMA table_info('turns')")
      .all() as Array<{ name: string }>;
    metaDb.close();
    assert.equal(b6Tables.length, 3, 'B6B: bookmarks 与 6C 两张 copilot 表必须一次性预建');
    assert.ok(
      copilotCols.some((c) => c.name === 'meta_json'),
      'B6C: copilot_messages 必须包含 meta_json 持久化透视明细',
    );
    assert.ok(
      copilotCols.some((c) => c.name === 'thinking_text') &&
        copilotCols.some((c) => c.name === 'thinking_ms'),
      'B7: copilot_messages 必须包含 thinking_text 与 thinking_ms',
    );
    assert.ok(
      turnCols.some((c) => c.name === 'thinking_text') &&
        turnCols.some((c) => c.name === 'thinking_ms'),
      'B7: turns 必须包含 thinking_text 与 thinking_ms',
    );

    const bmTurn = turnsCreated[4];
    const bm = b6Store.createBookmark(bmTurn.id, '  名场面  ', ['伏笔', '名场面', '伏笔']);
    assert.equal(bm.note, '名场面', 'B6B: 收藏备注应去除首尾空白');
    assert.deepEqual(bm.tags, ['伏笔', '名场面'], 'B6B: 收藏标签应去重并限长');
    assert.throws(() => b6Store.createBookmark(bmTurn.id), /已收藏/, 'B6B: 同一回只允许一条收藏');

    const bmUpdated = b6Store.updateBookmark(bm.id, { note: '改后的备注', tags: ['伏笔'] })!;
    assert.equal(bmUpdated.note, '改后的备注');
    assert.deepEqual(bmUpdated.tags, ['伏笔']);
    const bmList = b6Store.listBookmarksWithTurn(headTurn.id);
    assert.equal(bmList.length, 1);
    assert.equal(bmList[0].turnIndex, bmTurn.turnIndex);
    const bmMarkdown = b6Store.exportBookmarksMarkdown('测试书', headTurn.id, meta);
    assert.ok(bmMarkdown.includes('改后的备注'), 'B6B: Markdown 导出必须包含备注');
    assert.ok(bmMarkdown.includes(`第 ${bmTurn.turnIndex} 回`), 'B6B: Markdown 导出必须包含回合号');
    assert.ok(bmMarkdown.includes('寒铁军营'), 'B6B: Markdown 导出必须包含整回正文摘录');
    assert.ok(b6Store.deleteBookmarkByTurnId(bmTurn.id), 'B6B: 按 turnId 删除收藏必须成功');
    assert.equal(b6Store.listBookmarksWithTurn(headTurn.id).length, 0, 'B6B: 删除后收藏列表必须清空');
    console.log('✅ [11/13] B6A 全文检索与 B6B 收藏（Schema v1）通过');

    // ==================== 12. Batch 6C 外置大脑 ====================
    console.log('--- [12/13] B6C 外置大脑（Schema v1 / CRUD / 同源异壳装配） ---');
    const b6cStore = store;
    const lineageBefore = b6cStore.getLineageTurnIds(headTurn.id).length;
    const eventsBefore = b6cStore.listLineageEvents(headTurn.id, { limit: 1 }).total;
    const floorBefore = b6cStore.listAllLineageFloorMemories(headTurn.id).totalInLineage;

    const tA = b6cStore.createCopilotTopic({
      title: '  破局方案  ',
      anchorTurnId: headTurn.id,
    });
    assert.equal(tA.title, '破局方案', 'B6C: 话题标题必须去首尾空白');
    assert.equal(tA.anchorTurnId, headTurn.id);
    assert.equal(tA.anchorTurnIndex, headTurn.turnIndex, 'B6C: 话题必须回填建立时的回合号');
    const tB = b6cStore.createCopilotTopic({ title: '', anchorTurnId: headTurn.id });
    assert.equal(tB.title, '新话题', 'B6C: 空标题必须回退为「新话题」');
    assert.equal(b6cStore.listCopilotTopics()[0].id, tB.id, 'B6C: 话题列表必须按 updated_at/rowid 倒序');

    const usage = { inputTokens: 123, outputTokens: 45, cacheReadTokens: 678, cacheCreateTokens: 90 };
    const layerSummary = {
      l0Chars: 1,
      l0EstTokens: 1,
      volumesChars: 2,
      volumesEstTokens: 2,
      windowTurns: 3,
      windowChars: 3,
      windowEstTokens: 3,
      evidenceChars: 4,
      evidenceEstTokens: 4,
      totalChars: 10,
      totalEstTokens: 10,
    };
    const contextSummary = {
      activatedEntities: 1,
      recalledMemories: 2,
      openLoops: 3,
      currentRegion: '王都',
      routingMode: 'local_graph_fts',
      memoryMethod: 'test',
      queryRewriteMode: 'rule_0ms',
      pass0Ms: 12,
    };
    const mUser = b6cStore.appendCopilotMessage({
      topicId: tA.id,
      anchorTurnId: headTurn.id,
      role: 'user',
      content: '接下来怎么破局？',
    });
    const mAsst = b6cStore.appendCopilotMessage({
      topicId: tA.id,
      anchorTurnId: headTurn.id,
      role: 'assistant',
      content: '三条路线……',
      meta: {
        persona: 'companion',
        unlockHiddenLore: true,
        deepPass0: true,
        model: 'step-5',
        latencyMs: 1000,
        firstTextMs: 300,
        usage,
        layerSummary,
        context: contextSummary,
      },
    });
    const mErr = b6cStore.appendCopilotMessage({
      topicId: tA.id,
      anchorTurnId: headTurn.id,
      role: 'error',
      content: '',
      meta: { error: '上游超时' },
    });
    assert.deepEqual(
      b6cStore.listCopilotMessages(tA.id).map((m) => m.role),
      ['user', 'assistant', 'error'],
      'B6C: 消息必须按写入顺序排列',
    );
    const roundTrip = b6cStore.getCopilotMessage(mAsst.id)!;
    assert.equal(roundTrip.meta?.usage?.inputTokens, 123, 'B6C: meta_json 必须跨读写保留真实 tokens');
    assert.equal(roundTrip.meta?.layerSummary?.totalChars, 10, 'B6C: meta_json 必须保留层统计');
    assert.equal(roundTrip.meta?.context?.pass0Ms, 12, 'B6C: meta_json 必须保留 Pass 0 摘要');
    assert.equal(roundTrip.meta?.unlockHiddenLore, true);
    assert.equal(b6cStore.getCopilotMessage(mErr.id)?.role, 'error', 'B6C: 失败消息必须以 role=error 落库');

    // 同毫秒撞车：强制 created_at 相同，仍必须按 rowid 稳定升序
    const rawCp = new DatabaseSync(savePath);
    rawCp.prepare('UPDATE copilot_messages SET created_at = 1 WHERE topic_id = ?').run(tA.id);
    rawCp.close();
    assert.deepEqual(
      b6cStore.listCopilotMessages(tA.id).map((m) => m.role),
      ['user', 'assistant', 'error'],
      'B6C: 同毫秒消息必须按 created_at ASC, rowid ASC 稳定排序',
    );

    // 话题隔离与错误消息过滤
    b6cStore.appendCopilotMessage({ topicId: tB.id, role: 'user', content: '别的话题' });
    assert.equal(b6cStore.listCopilotMessages(tA.id).length, 3);
    assert.equal(b6cStore.listCopilotMessages(tB.id).length, 1);
    assert.ok(
      b6cStore
        .listCopilotMessages(tA.id)
        .filter((m) => m.role !== 'error')
        .every((m) => !m.content.includes('上游超时')),
      'B6C: 拼装历史必须能过滤 role=error',
    );

    // 重命名 / 编辑重发截断
    assert.equal(b6cStore.renameCopilotTopic(tA.id, '改后话题')!.title, '改后话题');
    const edited = b6cStore.updateCopilotMessage(mUser.id, {
      content: '换个问法：怎么借力反将？',
      meta: null,
    })!;
    assert.equal(edited.content, '换个问法：怎么借力反将？');
    assert.ok(!edited.meta, 'B6C: 编辑重发必须清除旧透明明细');
    const truncated = b6cStore.truncateCopilotMessagesAfter(tA.id, mUser.id);
    assert.equal(truncated, 2, 'B6C: 编辑重发必须截断该条之后的全部消息');
    assert.deepEqual(
      b6cStore.listCopilotMessages(tA.id).map((m) => m.content),
      ['换个问法：怎么借力反将？'],
    );

    // 同源异壳上下文装配
    const lineageForCopilot = b6cStore.getLineageTurns(headTurn.id);
    const copilotWindow = lineageForCopilot.slice(-6);
    const stateForCopilot = makeInitialState();
    const compiledForCopilot: CompiledTurnContext = {
      ageReport: computeAgeReport(stateForCopilot, meta.calendarConfig),
      overusedMotifs: [],
      activatedEntities: [],
      activatedEntityIds: [],
      entityDetailLevels: {},
      presentCharacterHints: ['沈砚'],
      activeRelations: [],
      activeOpenLoops: [],
      dueOpenLoops: [],
      querySurface: '接下来怎么破局？给我三条路线。',
      activeDirectives: [],
      triggeredOnceDirectiveIds: [],
      preTurnResolvedDirectiveIds: [],
      directiveEvaluations: [],
      storyDirectivesText: '',
      customModulesText: '',
      activeCustomModuleIds: [],
      recalledMemories: [],
      fullProseByTurnId: new Map(),
      proseSnippetsByTurnId: new Map(),
      memoryMethod: 'test',
      memoryRerankMode: 'rrf_jev',
      queryRewriteMode: 'rule_0ms',
      routerProvider: 'local_graph_fts',
      currentRegion: '王都',
      epistemicMatrixText: '【信息差防火墙】陆青不知道暗号',
      liveRosterText: '【分域活体目录】沈砚 / 陆青',
      liveEntitiesText: '【实体档案】沈砚：调查员',
      relationsText: '【关系网】沈砚 ↔ 陆青：搭档',
      openLoopsText: '【未决事项】赴约寒铁军营',
      routingScores: {},
      routingMode: 'local_graph_fts',
      entityDiagnostics: [],
      memoryDiagnostics: [],
      latencyMs: 0,
    };
    const historyForCopilot: CopilotMessageRecord[] = Array.from({ length: 20 }, (_, i) => ({
      id: `hist_${i}`,
      topicId: tA.id,
      anchorTurnId: headTurn.id,
      role: (i % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
      content: i % 2 === 0 ? `问题${i + 1}` : `回答${i + 1}`,
      createdAt: i,
    }));
    historyForCopilot.push({
      id: 'hist_err',
      topicId: tA.id,
      anchorTurnId: headTurn.id,
      role: 'error',
      content: '上游超时',
      createdAt: 21,
    });
    const fakeVolumes = [
      {
        id: 'vol_test_1',
        toTurnId: headTurn.id,
        volumeIndex: 1,
        fromTurnIndex: 0,
        toTurnIndex: 2,
        title: '第一卷',
        summaryText: '卷宗摘要：寒铁军营旧案。',
        createdAt: 1,
      },
    ];
    const copilotPrompt = assembleCopilotPrompt({
      meta,
      constantEntities: entities.filter((e) => e.activationPolicy === 'always'),
      preset: { name: '测试预设' },
      state: stateForCopilot,
      l2Volumes: fakeVolumes,
      windowTurns: copilotWindow,
      compiled: compiledForCopilot,
      history: historyForCopilot,
      question: '接下来怎么破局？给我三条路线。',
      persona: 'companion',
      unlockHiddenLore: false,
      textRules: DEFAULT_GLOBAL_TEXT_RULES,
    });
    assert.equal(copilotPrompt.systemBlocks.length, 3, 'B6C: 三块只读系统上下文必须齐备');
    assert.ok(
      copilotPrompt.systemBlocks.every((b) => b.cache === true),
      'B6C: systemBlocks[0..2] 必须全部 cache=true',
    );
    const joinedSystem = copilotPrompt.systemBlocks.map((b) => b.text).join('\n');
    assert.ok(joinedSystem.includes('<copilot_role>'), 'B6C: 必须注入陪聊搭子角色提示词');
    assert.ok(joinedSystem.includes('测试预设'), 'B6C: 必须附 1 行只读预设元信息');
    assert.ok(joinedSystem.includes('<story_volumes>'), 'B6C: 卷宗必须进入 systemBlocks[1]');
    assert.ok(joinedSystem.includes('<recent_story_window>'), 'B6C: 滑窗正文必须进入 systemBlocks[2]');
    assert.ok(joinedSystem.includes('这是第8轮的完整小说正文'), 'B6C: 滑窗档案必须包含主线正文');
    for (const forbidden of [
      '<writer_rules>',
      '<narrative_spec_and_style>',
      '<drama_principles>',
      '<hot_perturbations>',
      '<director_beats>',
      '<pre_write_checklist>',
    ]) {
      assert.ok(!joinedSystem.includes(forbidden), `B6C: 严禁复用主笔写作外壳 ${forbidden}`);
    }
    assert.equal(copilotPrompt.messages.length, 17, 'B6C: 历史必须截断为最近 16 条 + 本轮提问');
    assert.equal(copilotPrompt.messages[0].content, '问题5', 'B6C: 侧聊历史必须按最近 16 条滑窗');
    const assistantMessages = copilotPrompt.messages.filter((m) => m.role === 'assistant');
    assert.ok(
      assistantMessages.every((m) => !String(m.content).includes('这是第8轮的完整小说正文')),
      'B6C: 严禁把小说正文放进 assistant 对话轮次',
    );
    const finalQuestion = String(copilotPrompt.messages[copilotPrompt.messages.length - 1].content);
    assert.ok(finalQuestion.includes('<copilot_reference_context>'), 'B6C: 本轮提问必须附带证据包');
    assert.ok(finalQuestion.includes('<live_directory>'));
    assert.ok(finalQuestion.includes('<epistemic_firewall>'));
    assert.ok(!finalQuestion.includes('<recalled_history>'), 'B6C: 无召回记忆时不应输出空 recalled_history');
    assert.ok(finalQuestion.includes('<player_question>'));
    assert.ok(!finalQuestion.includes('上游超时'), 'B6C: 失败消息不得混入提问历史');
    assert.equal(
      copilotPrompt.layerSummary.totalChars,
      copilotPrompt.layerSummary.l0Chars +
        copilotPrompt.layerSummary.volumesChars +
        copilotPrompt.layerSummary.windowChars +
        copilotPrompt.layerSummary.evidenceChars,
      'B6C: 层统计必须自洽',
    );

    const eyePrompt = assembleCopilotPrompt({
      meta,
      constantEntities: entities.filter((e) => e.activationPolicy === 'always'),
      preset: { name: '测试预设' },
      state: stateForCopilot,
      l2Volumes: [],
      windowTurns: copilotWindow,
      compiled: compiledForCopilot,
      history: [],
      question: '原著里这件事原本怎么收场？',
      persona: 'archivist',
      unlockHiddenLore: true,
      textRules: DEFAULT_GLOBAL_TEXT_RULES,
    });
    assert.ok(eyePrompt.systemBlocks[0].text.includes('考据审校'), 'B6C: 必须支持考据审校副视角');
    assert.ok(eyePrompt.systemBlocks[0].text.includes('考据天眼已开启'), 'B6C: 天眼开关必须注入显式标注红线');
    assert.ok(eyePrompt.systemBlocks[0].text.includes('[未解锁设定]'));
    assert.ok(buildCopilotRolePrompt('companion', false).includes('陪聊搭子'));

    // 零污染主线：话题/消息 CRUD 与上下文装配不得改动主线三表
    assert.equal(b6cStore.getLineageTurnIds(headTurn.id).length, lineageBefore, 'B6C: turns 必须零变化');
    assert.equal(
      b6cStore.listLineageEvents(headTurn.id, { limit: 1 }).total,
      eventsBefore,
      'B6C: domain_events 必须零变化',
    );
    assert.equal(
      b6cStore.listAllLineageFloorMemories(headTurn.id).totalInLineage,
      floorBefore,
      'B6C: memory_l1 必须零变化',
    );

    // 清空 / 级联删除 / 跨存档隔离
    b6cStore.appendCopilotMessage({ topicId: tA.id, role: 'user', content: '清空前消息' });
    assert.ok(b6cStore.clearCopilotMessages(tA.id) >= 1);
    assert.equal(b6cStore.listCopilotMessages(tA.id).length, 0);
    assert.equal(b6cStore.clearCopilotMessages(tA.id), 0);
    b6cStore.appendCopilotMessage({ topicId: tB.id, role: 'user', content: '另一条' });
    assert.ok(b6cStore.deleteCopilotTopic(tB.id), 'B6C: 删除话题必须成功');
    assert.equal(b6cStore.getCopilotTopic(tB.id), null);
    const rawCp2 = new DatabaseSync(savePath, { readOnly: true });
    const remain = rawCp2
      .prepare('SELECT COUNT(*) AS c FROM copilot_messages WHERE topic_id = ?')
      .get(tB.id) as { c: number };
    rawCp2.close();
    assert.equal(Number(remain.c), 0, 'B6C: 删除话题必须级联删除消息');

    const secondPath = path.join(tmpDir, 'test_v4_second.sqlite');
    const secondStore = new SaveStore(secondPath);
    secondStore.initNewSave({
      id: 'sv_second',
      title: '第二档',
      worldPackId: meta.id,
      presetId: 'default',
      openingId: 'op1',
      openingProse: '另一档序幕。',
      initialState: makeInitialState(),
    });
    const secondTopic = secondStore.createCopilotTopic({ title: '另一档话题' });
    assert.equal(secondStore.listCopilotTopics().length, 1);
    assert.equal(b6cStore.getCopilotTopic(secondTopic.id), null, 'B6C: 话题必须按存档隔离');
    secondStore.close();

    console.log('✅ [12/14] B6C 外置大脑（Schema v1 / CRUD / 同源异壳装配）通过');

    // ==================== 13. Batch 7 思维链物理隔离 / 第0回切开场白 / scrollMode ====================
    console.log('--- [13/14] B7 思维链隔离 / 第 0 回切换开场白 / UiState scrollMode ---');
    const b7Path = path.join(tmpDir, 'test_v5_b7.sqlite');
    const b7Store = new SaveStore(b7Path);
    b7Store.initNewSave({
      id: 'sv_b7',
      title: '苍穹测试 · 开篇A',
      worldPackId: meta.id,
      presetId: 'default',
      openingId: 'op1',
      openingProse: '开篇A：初雪降临东街。',
      initialState: makeInitialState(),
    });
    const switched = b7Store.switchOpening({
      openingId: 'op2',
      openingProse: '开篇B：暮色压低西市。',
      initialState: {
        ...makeInitialState(),
        world: { ...makeInitialState().world, location: '王都·西市', weather: '阴' },
      },
      title: '苍穹测试 · 开篇B',
    });
    assert.equal(switched.meta.openingId, 'op2', 'B7: 第 0 回必须允许切换开场白');
    assert.equal(switched.meta.title, '苍穹测试 · 开篇B');
    assert.equal(switched.rootTurn.proseText, '开篇B：暮色压低西市。');
    assert.equal(b7Store.getInitialState().world.location, '王都·西市');

    const mainThinkingMarker = 'SECRET_MAIN_COT_TOKEN_XYZ_991';
    const b7Turn1 = b7Store.appendTurn({
      parentId: switched.rootTurn.id,
      userInput: '推门走入西市',
      actionIntent: { text: '推门走入西市', directorMode: 'turbo' },
      proseText: '西市灯火初明，风里飘着淡淡烟火味。',
      thinkingText: `内部构思：${mainThinkingMarker}，这里先埋伏笔。`,
      thinkingMs: 4321,
      directorSheet: null,
      activatedLoreIds: [],
      metrics: {},
    });
    const roundTurn = b7Store.getTurn(b7Turn1.id)!;
    assert.ok(roundTurn.thinkingText?.includes(mainThinkingMarker), 'B7: turns 必须持久化 thinkingText');
    assert.equal(roundTurn.thinkingMs, 4321, 'B7: turns 必须持久化 thinkingMs');
    assert.throws(
      () =>
        b7Store.switchOpening({
          openingId: 'op1',
          openingProse: '不应允许',
          initialState: makeInitialState(),
        }),
      /序幕阶段/,
      'B7: 推进到第 1 回合后必须禁止再切换开场白',
    );
    const cotSearchHit = b7Store.searchProse({ q: mainThinkingMarker, limit: 10 });
    assert.equal(cotSearchHit.total, 0, 'B7: 思维链绝对不可进入 turns_prose_fts 检索');

    const b7PresetEngine = new PresetEngine(path.join(tmpDir, 'presets_b7'));
    const defaultPreset = buildDefaultNativePreset();
    const pass2WithCotHistory = assemblePass2WriterPrompt({
      meta,
      constantEntities: entities.filter((e) => e.activationPolicy === 'always'),
      preset: defaultPreset,
      presetEngine: b7PresetEngine,
      state: makeInitialState(),
      l2Volumes: [],
      windowTurns: [switched.rootTurn, roundTurn],
      compiled: compiledForCopilot,
      directorSheet: {
        generatedBy: 'turbo_deterministic',
        sceneSummary: 'test',
        presentCharacters: [],
        beats: [],
        skillDecision: { allowed: false, skillId: null, cost: 0 },
        antiComplianceNotes: [],
        safetyNails: [],
        handoffHook: '',
        targetMinChars: 1200,
      },
      actionIntent: { text: '继续前行', directorMode: 'turbo' },
    });
    const pass2Text =
      pass2WithCotHistory.systemBlocks.map((b) => b.text).join('\n') +
      '\n' +
      pass2WithCotHistory.messages.map((m) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content))).join('\n');
    assert.ok(!pass2Text.includes(mainThinkingMarker), 'B7: 主笔思维链绝对不可进入下一轮 Prompt 上下文');

    const b7Topic = b7Store.createCopilotTopic({ title: 'B7 思维链测试' });
    const copilotCotMarker = 'SECRET_COPILOT_COT_TOKEN_ABC_772';
    const cmUser = b7Store.appendCopilotMessage({
      topicId: b7Topic.id,
      anchorTurnId: roundTurn.id,
      role: 'user',
      content: '帮我分析刚才这一步。',
    });
    const cmAsst = b7Store.appendCopilotMessage({
      topicId: b7Topic.id,
      anchorTurnId: roundTurn.id,
      role: 'assistant',
      content: '这一步稳妥且留有余地。',
      thinkingText: `参谋内心推演：${copilotCotMarker}`,
      thinkingMs: 2560,
    });
    const cmRead = b7Store.getCopilotMessage(cmAsst.id)!;
    assert.ok(cmRead.thinkingText?.includes(copilotCotMarker), 'B7: copilot_messages 必须持久化 thinkingText');
    assert.equal(cmRead.thinkingMs, 2560, 'B7: copilot_messages 必须持久化 thinkingMs');

    const copilotPromptNoCot = assembleCopilotPrompt({
      meta,
      constantEntities: entities.filter((e) => e.activationPolicy === 'always'),
      preset: { name: '测试预设' },
      state: stateForCopilot,
      l2Volumes: [],
      windowTurns: [switched.rootTurn, roundTurn],
      compiled: compiledForCopilot,
      history: [cmUser, cmRead],
      question: '下一步怎么走？',
      persona: 'companion',
      unlockHiddenLore: false,
      textRules: DEFAULT_GLOBAL_TEXT_RULES,
    });
    const cpJoined =
      copilotPromptNoCot.systemBlocks.map((b) => b.text).join('\n') +
      '\n' +
      copilotPromptNoCot.messages.map((m) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content))).join('\n');
    assert.ok(!cpJoined.includes(copilotCotMarker), 'B7: 外置大脑思维链绝对不可作为上下文发送');
    assert.ok(!cpJoined.includes(mainThinkingMarker), 'B7: 主笔思维链绝对不可混入外置大脑上下文');

    const uiDefault = sanitizeUiState({
      features: { search: false, bookmarks: false, copilot: false },
      ambience: { quoteHighlight: false },
    });
    assert.equal(uiDefault.version, 2, 'B7: UiState 文档版本必须为 v2');
    assert.equal('features' in uiDefault, false, 'B7: 旧 features 字段必须被丢弃');
    assert.equal('quoteHighlight' in uiDefault.ambience, false, 'B7: 旧 quoteHighlight 字段必须被丢弃');
    assert.equal(uiDefault.input.scrollMode, 'lock_turn_start', 'B7: 默认滚动模式必须为 lock_turn_start');
    assert.equal(uiDefault.activeSaveId, null, 'B7: 未选择过存档时 activeSaveId 必须为空');
    assert.equal(uiDefault.ambience.transparentBubble, false, 'B7: 透明气泡框默认必须关闭');
    const uiTransparentBubble = mergeUiStatePatch(uiDefault, { ambience: { transparentBubble: true } });
    assert.equal(uiTransparentBubble.ambience.transparentBubble, true, 'B7: 透明气泡框偏好必须可持久化');
    assert.equal(
      sanitizeUiState({ ambience: { transparentBubble: true } }).ambience.transparentBubble,
      true,
      'B7: 服务端读取 ui-state 时必须恢复透明气泡框偏好',
    );
    assert.equal(
      sanitizeUiState({ ambience: { transparentBubble: 'yes' } }).ambience.transparentBubble,
      false,
      'B7: 非法透明气泡框值必须回退为关闭',
    );
    const uiLegacyPatch = mergeUiStatePatch(uiDefault, {
      features: { search: false },
      ambience: { quoteHighlight: false },
    });
    assert.equal('features' in uiLegacyPatch, false, 'B7: 旧 features 补丁必须被忽略');
    assert.equal('quoteHighlight' in uiLegacyPatch.ambience, false, 'B7: 旧 quoteHighlight 补丁必须被忽略');
    const uiSelectedSave = mergeUiStatePatch(uiDefault, { activeSaveId: 'save_test_123abc' });
    assert.equal(uiSelectedSave.activeSaveId, 'save_test_123abc', 'B7: 上次打开的存档必须可持久化');
    assert.equal(
      mergeUiStatePatch(uiSelectedSave, { activeSaveId: '../invalid' }).activeSaveId,
      'save_test_123abc',
      'B7: 非法存档 ID 不得覆盖已保存选择',
    );
    assert.equal(
      mergeUiStatePatch(uiSelectedSave, { activeSaveId: null }).activeSaveId,
      null,
      'B7: activeSaveId 必须支持显式清空',
    );
    assert.equal(
      sanitizeUiState({ activeSaveId: 'save_test_456def' }).activeSaveId,
      'save_test_456def',
      'B7: 服务端读取 ui-state 时必须恢复合法存档选择',
    );
    const uiPatched = mergeUiStatePatch(uiDefault, { input: { scrollMode: 'snap_start_on_done', enterToSend: true } });
    assert.equal(uiPatched.input.scrollMode, 'snap_start_on_done');
    assert.equal(uiPatched.input.enterToSend, true);
    const uiInvalid = mergeUiStatePatch(uiPatched, { input: { scrollMode: 'invalid_mode' } });
    assert.equal(uiInvalid.input.scrollMode, 'snap_start_on_done', 'B7: 非法 scrollMode 补丁必须被白名单拦截');
    b7Store.close();
    console.log('✅ [13/18] B7 思维链隔离 / 第 0 回切换开场白 / UiState scrollMode 通过');

    // ==================== 14. v0.4.7 Fix-1：在场与关联分离 & 防 turbo 雪球 ====================
    console.log('--- [14/18] v0.4.7 Fix-1：在场与关联分离 & 防 turbo 单调雪球 ---');
    const fix1State: LiveWorldState = {
      ...makeInitialState(),
      world: { ...makeInitialState().world, location: '王都·东街' },
      characters: {
        ...makeInitialState().characters,
        王都账房: {
          status: '活跃',
          role: '钱庄掌柜',
          attitude: '客气',
          delta: '暂无偏离',
          location: '王都·东街',
          tier: 'promoted',
          cse: { core: '精明算计', adaptive: '配合调查账册', situational: '在柜台核对银票' },
          directedStances: {},
          cseHistory: [],
        },
        北境校尉: {
          status: '活跃',
          role: '边防校尉',
          attitude: '警戒',
          delta: '暂无偏离',
          location: '北境·寒铁军营',
          tier: 'core',
          cse: { core: '铁血刚硬', adaptive: '严防边关军械外流', situational: '正在北境巡营' },
          directedStances: {},
          cseHistory: [],
        },
      },
      epistemicFacts: [
        {
          factId: 'fact_fix1_secret',
          summary: '密库暗门钥匙藏在账房砚台下',
          visibility: 'local',
          knownBy: ['沈砚'],
          turnId: 't_fix1_init',
        },
      ],
    };
    const fix1Lineage = [
      rootTurn,
      {
        ...turnsCreated[1],
        proseText: '沈砚独自走在王都长街上，夜风微凉，街角只有打更人的梆子声。',
        directorSheet: {
          ...turboSheet,
          presentCharacters: ['沈砚', '王都账房', '北境校尉'],
        },
      },
    ];
    const fix1CompiledA = await runPass0Compiler({
      worldPack: wp,
      meta,
      saveStore: store,
      state: fix1State,
      lineageTurns: fix1Lineage,
      actionIntent: { text: '我去查一下之前北境校尉来信提到的寒铁军营旧案', directorMode: 'turbo' },
      l1WindowTurnIds: new Set([fix1Lineage[1].id]),
      routerProviderOverride: 'local_graph_fts',
    });
    assert.ok(
      !fix1CompiledA.presentCharacterHints.includes('北境校尉'),
      'Fix-1: 远域人物仅被行动提及或历史召回时，绝不能进入 presentCharacterHints',
    );
    assert.ok(
      !fix1CompiledA.epistemicMatrixText.includes('在场不知情：北境校尉') &&
        !fix1CompiledA.epistemicMatrixText.includes('在场知情：北境校尉'),
      'Fix-1: 远域人物绝不能污染信息差矩阵的在场知情/不知情列表',
    );
    assert.ok(
      fix1CompiledA.liveEntitiesText.includes('严防边关军械外流'),
      'Fix-1: 远域关联人物仍必须进入热区实时 CSE 覆盖块',
    );
    assert.ok(
      !fix1CompiledA.presentCharacterHints.includes('王都账房'),
      'Fix-1: 最近1回正文与本轮行动均未提及的旧在场人物不应滚雪球留存',
    );

    // 连续两轮模拟 turbo：第1轮传上轮 presentCharacterHints 作第2轮 prevPresentEntities，验证不再累积
    const fix1Turn1WithAccountant = {
      ...fix1Lineage[1],
      proseText: '沈砚走进东街钱庄，王都账房正低头拨着算盘迎了出来。',
      directorSheet: { ...turboSheet, presentCharacters: ['沈砚', '王都账房'] },
    };
    const fix1Round1 = await runPass0Compiler({
      worldPack: wp,
      meta,
      saveStore: store,
      state: fix1State,
      lineageTurns: [rootTurn, fix1Turn1WithAccountant],
      actionIntent: { text: '请王都账房把上月流水拿来核对', directorMode: 'turbo' },
      l1WindowTurnIds: new Set([fix1Turn1WithAccountant.id]),
      routerProviderOverride: 'local_graph_fts',
    });
    assert.ok(fix1Round1.presentCharacterHints.includes('王都账房'), 'Fix-1: 同域直呼人物本轮应在场');
    const fix1Turn2Solo = {
      ...turnsCreated[2],
      proseText: '沈砚离开钱庄回到独院书房，关上门独自研读卷宗。',
      directorSheet: { ...turboSheet, presentCharacters: fix1Round1.presentCharacterHints },
    };
    const fix1Round2 = await runPass0Compiler({
      worldPack: wp,
      meta,
      saveStore: store,
      state: fix1State,
      lineageTurns: [rootTurn, fix1Turn1WithAccountant, fix1Turn2Solo],
      actionIntent: { text: '在书房静坐复盘全部线索', directorMode: 'turbo' },
      l1WindowTurnIds: new Set([fix1Turn2Solo.id]),
      routerProviderOverride: 'local_graph_fts',
    });
    assert.ok(
      !fix1Round2.presentCharacterHints.includes('王都账房') &&
        !fix1Round2.presentCharacterHints.includes('北境校尉'),
      'Fix-1: 连续 2 轮 turbo 切换独处场景后，已离场人物必须从 presentCharacterHints 退出，禁止雪球累积',
    );
    console.log('✅ [14/18] Fix-1 在场与关联分离及防 turbo 雪球通过');

    // ==================== 15. v0.4.7 Fix-2：Pass 3 local 事实优先保留相关项 ====================
    console.log('--- [15/18] v0.4.7 Fix-2：Pass 3 local 事实截断优先级 ---');
    const fix2State: LiveWorldState = {
      ...makeInitialState(),
      epistemicFacts: [
        ...Array.from({ length: 5 }, (_, idx) => ({
          factId: `fact_rel_${idx + 1}`,
          summary: `关于陆青的早期核心秘密_${idx + 1}`,
          visibility: 'local' as const,
          knownBy: ['沈砚', '陆青'],
          turnId: `t_rel_${idx + 1}`,
        })),
        ...Array.from({ length: 95 }, (_, idx) => ({
          factId: `fact_bg_${idx + 1}`,
          summary: `无关路人甲的日常琐事_${idx + 1}`,
          visibility: 'local' as const,
          knownBy: ['沈砚'],
          turnId: `t_bg_${idx + 1}`,
        })),
      ],
    };
    const fix2Inputs = buildChroniclerPromptInputs({
      meta,
      state: fix2State,
      actionIntent: { text: '与陆青低声商议', directorMode: 'turbo' },
      directorSheet: turboSheet,
      proseText: '沈砚与陆青交换了一个眼神。',
      presentHints: ['沈砚', '陆青'],
    });
    for (let i = 1; i <= 5; i += 1) {
      assert.ok(
        fix2Inputs.factsSnap.includes(`fact_rel_${i} `),
        `Fix-2: 超过 80 条 local 事实时必须 100% 保留相关项 fact_rel_${i}`,
      );
    }
    assert.ok(
      !fix2Inputs.factsSnap.includes('fact_bg_1 '),
      'Fix-2: 最早的无关背景事实应优先被淘汰，保持 local 上限 <= 80',
    );
    console.log('✅ [15/18] Fix-2 Pass 3 local 事实截断优先级通过');

    // ==================== 16. v0.4.7 Fix-3：跨窗口配置 L2/L1 零重叠 ====================
    console.log('--- [16/18] v0.4.7 Fix-3：跨窗口配置 L2/L1 零重叠过滤 ---');
    const fix3Turns = Array.from({ length: 21 }, (_, idx) => ({
      ...rootTurn,
      id: `t_fix3_${idx}`,
      turnIndex: idx,
      userInput: idx === 0 ? '' : `第${idx}回行动`,
      proseText: `第${idx}回正文。`,
    }));
    const fix3Volumes = [
      { id: 'fv1', toTurnId: 't_fix3_4', volumeIndex: 1, fromTurnIndex: 0, toTurnIndex: 4, title: '卷一', summaryText: '摘要一', createdAt: 1 },
      { id: 'fv2', toTurnId: 't_fix3_8', volumeIndex: 2, fromTurnIndex: 5, toTurnIndex: 8, title: '卷二', summaryText: '摘要二', createdAt: 2 },
      { id: 'fv3', toTurnId: 't_fix3_12', volumeIndex: 3, fromTurnIndex: 9, toTurnIndex: 12, title: '卷三', summaryText: '摘要三', createdAt: 3 },
      { id: 'fv4', toTurnId: 't_fix3_16', volumeIndex: 4, fromTurnIndex: 13, toTurnIndex: 16, title: '卷四', summaryText: '摘要四', createdAt: 4 },
    ];
    for (const [label, winStart] of [
      ['4/4->6/6', 15],
      ['6/6->8/8', 13],
      ['8/8->4/4', 17],
    ] as const) {
      const winSlice = fix3Turns.slice(winStart);
      const filteredVols = filterL2VolumesBeforeWindow(fix3Volumes, winSlice);
      assert.ok(
        filteredVols.every((v) => v.toTurnIndex < winSlice[0].turnIndex),
        `Fix-3 (${label}): 过滤后全部卷宗必须严格早于滑窗首回`,
      );
      const p2Res = assemblePass2WriterPrompt({
        meta,
        constantEntities: entities.filter((e) => e.activationPolicy === 'always'),
        preset,
        presetEngine,
        state: initState,
        l2Volumes: fix3Volumes,
        windowTurns: winSlice,
        compiled: dummyCompiled,
        directorSheet: turboSheet,
        actionIntent: { text: '继续', directorMode: 'turbo' },
      });
      const volBlock = p2Res.systemBlocks[1]?.text || '';
      for (const v of fix3Volumes) {
        if (v.toTurnIndex >= winSlice[0].turnIndex) {
          assert.ok(
            !volBlock.includes(`turns="${v.fromTurnIndex}-${v.toTurnIndex}"`),
            `Fix-3 (${label}): Pass 2 不得注入与 L1 重叠的卷宗 ${v.fromTurnIndex}-${v.toTurnIndex}`,
          );
        }
      }
      const cpRes = assembleCopilotPrompt({
        meta,
        constantEntities: entities.filter((e) => e.activationPolicy === 'always'),
        preset: { name: '测试预设' },
        state: stateForCopilot,
        l2Volumes: fix3Volumes,
        windowTurns: winSlice,
        compiled: compiledForCopilot,
        history: [],
        question: '盘点目前进度',
        persona: 'companion',
        unlockHiddenLore: false,
        textRules: DEFAULT_GLOBAL_TEXT_RULES,
      });
      const cpJoinedVols = cpRes.systemBlocks.map((b) => b.text).join('\n');
      for (const v of fix3Volumes) {
        if (v.toTurnIndex >= winSlice[0].turnIndex) {
          assert.ok(
            !cpJoinedVols.includes(`turns="${v.fromTurnIndex}-${v.toTurnIndex}"`),
            `Fix-3 (${label}): Copilot 不得注入与 L1 重叠的卷宗 ${v.fromTurnIndex}-${v.toTurnIndex}`,
          );
        }
      }
    }
    // 当全部卷宗都被更大 L1 滑窗覆盖时，Copilot volumesChars 必须精确为 0 且不产生空 <story_volumes>
    const cpAllFiltered = assembleCopilotPrompt({
      meta,
      constantEntities: entities.filter((e) => e.activationPolicy === 'always'),
      preset: { name: '测试预设' },
      state: stateForCopilot,
      l2Volumes: [fix3Volumes[0]],
      windowTurns: fix3Turns.slice(3),
      compiled: compiledForCopilot,
      history: [],
      question: '检查计数',
      persona: 'companion',
      unlockHiddenLore: false,
      textRules: DEFAULT_GLOBAL_TEXT_RULES,
    });
    assert.equal(cpAllFiltered.systemBlocks.length, 2, 'Fix-3: 全部卷宗被覆盖后不应生成空 story_volumes 块');
    assert.equal(cpAllFiltered.layerSummary.volumesChars, 0, 'Fix-3: 无有效卷宗时 volumesChars 必须为 0');
    console.log('✅ [16/18] Fix-3 跨窗口配置 L2/L1 零重叠过滤通过');

    // ==================== 17. v0.4.7 Fix-4 / Fix-6 / Fix-12 / Fix-13 细节回归 ====================
    console.log('--- [17/18] v0.4.7 Fix-4 / Fix-6 / Fix-12 / Fix-13 细节回归 ---');
    // Fix-4: updateTurnProse({ clearGuardrailAlerts: true }) 递增 proseVersion、清空 guardrailAlerts 并更新 FTS
    store.updateTurnAftermath(lockTurn.id, {
      guardrailAlerts: [{ key: 'r_test', label: '测试告警', score: 0.9, severity: 'warn' }],
    });
    const beforeVer = store.getTurn(lockTurn.id)!.proseVersion;
    const repairedTurn = store.updateTurnProse(lockTurn.id, '外科精修后的纯净正文锦绣山河', {
      clearGuardrailAlerts: true,
    })!;
    assert.equal(repairedTurn.proseVersion, beforeVer + 1, 'Fix-4: 精修落库必须递增 proseVersion');
    assert.equal(repairedTurn.guardrailAlerts.length, 0, 'Fix-4: clearGuardrailAlerts 必须清空告警');
    assert.ok(
      store.searchProse({ q: '锦绣山河', limit: 10 }).hits.some((h) => h.turnId === lockTurn.id),
      'Fix-4: 精修落库必须同步更新 FTS 索引',
    );

    // Fix-6: turnPipelineGate.isBusy 状态检查
    let busyObserved = false;
    await turnPipelineGate.run('busy_save_test', undefined, async () => {
      busyObserved = turnPipelineGate.isBusy('busy_save_test');
    });
    assert.equal(busyObserved, true, 'Fix-6: 管线运行期间 isBusy 必须返回 true');
    assert.equal(turnPipelineGate.isBusy('busy_save_test'), false, 'Fix-6: 管线结束后 isBusy 必须恢复 false');

    // Fix-12: L2 乱序/跳号卷宗取 max(volumeIndex)+1 与 max(toTurnIndex)
    const fix12Path = path.join(tmpDir, 'fix12_l2_max.sqlite');
    const fix12Store = new SaveStore(fix12Path);
    const { rootTurn: fix12Root } = fix12Store.initNewSave({
      id: 'sv_fix12',
      title: 'Fix-12 L2 乱序测试',
      worldPackId: meta.id,
      presetId: 'default',
      openingId: 'op1',
      openingProse: '序幕。',
      initialState: makeInitialState(),
    });
    const fix12Turns = [fix12Root];
    for (let i = 1; i <= 12; i += 1) {
      fix12Turns.push(
        fix12Store.appendTurn({
          parentId: fix12Turns[fix12Turns.length - 1].id,
          userInput: `行动${i}`,
          actionIntent: { text: `行动${i}`, directorMode: 'turbo' },
          proseText: `第${i}回正文。`,
          directorSheet: null,
          activatedLoreIds: [],
          metrics: {},
        }),
      );
    }
    const fix12Head = fix12Turns[fix12Turns.length - 1];
    fix12Store.appendL2Volume({
      toTurnId: fix12Turns[4].id,
      volumeIndex: 3,
      fromTurnIndex: 0,
      toTurnIndex: 4,
      title: '乱序卷3',
      summaryText: '摘要3',
    });
    fix12Store.appendL2Volume({
      toTurnId: fix12Turns[8].id,
      volumeIndex: 1,
      fromTurnIndex: 5,
      toTurnIndex: 8,
      title: '乱序卷1',
      summaryText: '摘要1',
    });
    const origFetchFix12 = globalThis.fetch;
    try {
      globalThis.fetch = async () =>
        new Response(
          JSON.stringify({
            type: 'message',
            stop_reason: 'end_turn',
            content: [{ type: 'text', text: '{"title":"第9–10回纪略","summaryText":"补齐第9至10回阶段里程碑摘要文本，记录关键局势与人物行动去向。"}' }],
            usage: { input_tokens: 10, output_tokens: 20 },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      const l2Created = await maybeCompressL2Volume({
        saveStore: fix12Store,
        lineageTurns: fix12Turns,
        latestTurnId: fix12Head.id,
        windowOptions: { minWindowTurns: 2, batchSize: 4 },
        force: true,
      });
      assert.equal(l2Created.created, true, 'Fix-12: 乱序卷宗后应成功生成新卷');
    } finally {
      globalThis.fetch = origFetchFix12;
    }
    const volsAfterFix12 = fix12Store.getLineageL2Volumes(fix12Head.id);
    const newestVol = volsAfterFix12.find((v) => v.fromTurnIndex === 9);
    assert.ok(newestVol, 'Fix-12: coveredUntil 必须取 max(toTurnIndex)=8，使新卷从第 9 回起');
    assert.equal(newestVol.volumeIndex, 4, 'Fix-12: 新卷号必须取 max(volumeIndex)+1=4');
    fix12Store.close();

    // Fix-13: 空 markdownFallback: '' 丢弃装饰块而非回退为引用块
    const dropRule = [
      {
        id: 'rule_drop_empty',
        name: '丢弃装饰块',
        enabled: true,
        scope: 'for_display' as const,
        pattern: '<orn>([\\s\\S]*?)</orn>',
        flags: 'gi',
        component: 'system_callout' as const,
        componentConfig: { markdownFallback: '' },
        source: 'global' as const,
      },
    ];
    const degradedEmptyFallback = degradeProseToMarkdown('正文前段<orn>纯装饰文字</orn>正文后段', dropRule);
    assert.equal(
      degradedEmptyFallback,
      '正文前段正文后段',
      'Fix-13: markdownFallback 为空串时必须丢弃匹配块，不可回退成 > 引用块',
    );
    console.log('✅ [17/19] Fix-4 / Fix-6 / Fix-12 / Fix-13 细节回归通过');

    // ==================== 18. v0.4.7 上下文生命周期收尾补丁回归 ====================
    console.log('--- [18/19] v0.4.7 上下文生命周期收尾补丁回归 ---');

    // 18a. Copilot 奇偶错位裁剪首条孤立 assistant 消息（杜绝 Anthropic 400）
    const skewedHistory: CopilotMessageRecord[] = [
      { id: 'sk_u0', topicId: tA.id, anchorTurnId: headTurn.id, role: 'user', content: '之前被中止的问题0', createdAt: 1 },
      { id: 'sk_u1', topicId: tA.id, anchorTurnId: headTurn.id, role: 'user', content: '问题1', createdAt: 2 },
      { id: 'sk_a1', topicId: tA.id, anchorTurnId: headTurn.id, role: 'assistant', content: '回答1', createdAt: 3 },
      ...Array.from({ length: 16 }, (_, idx) => ({
        id: `sk_pair_${idx}`,
        topicId: tA.id,
        anchorTurnId: headTurn.id,
        role: (idx % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
        content: idx % 2 === 0 ? `问题${idx + 2}` : `回答${idx + 2}`,
        createdAt: 4 + idx,
      })),
    ];
    // skew: 18 条消息中 .slice(-16) 从 idx=2 ('assistant' 回答1) 开始；裁剪后首条必须为 user 且无连续同角色
    const skewedPrompt = assembleCopilotPrompt({
      meta,
      constantEntities: entities.filter((e) => e.activationPolicy === 'always'),
      preset: { name: '测试预设' },
      state: stateForCopilot,
      l2Volumes: [],
      windowTurns: copilotWindow,
      compiled: compiledForCopilot,
      history: skewedHistory,
      question: '最后一问',
      persona: 'companion',
      unlockHiddenLore: false,
      textRules: DEFAULT_GLOBAL_TEXT_RULES,
    });
    assert.equal(skewedPrompt.messages[0].role, 'user', '收尾补丁1: 历史裁剪后首条消息必须为 user');
    for (let i = 1; i < skewedPrompt.messages.length; i += 1) {
      assert.notEqual(
        skewedPrompt.messages[i].role,
        skewedPrompt.messages[i - 1].role,
        '收尾补丁1: Copilot 消息必须严格 user/assistant 交替',
      );
    }

    // 18b. Pass 0 prevPresentEntities 优先读真实 FloorMemory.presentEntities（fallback_degraded 时回落）
    const p0MemPath = path.join(tmpDir, 'p0_prev_fm.sqlite');
    const p0MemStore = new SaveStore(p0MemPath);
    const { rootTurn: p0Root } = p0MemStore.initNewSave({
      id: 'sv_p0_fm',
      title: 'prevPresentEntities 真实记忆测试',
      worldPackId: meta.id,
      presetId: 'default',
      openingId: 'op1',
      openingProse: '序幕。',
      initialState: makeInitialState(),
    });
    const p0PrevTurn = p0MemStore.appendTurn({
      parentId: p0Root.id,
      userInput: '去茶肆坐坐',
      actionIntent: { text: '去茶肆坐坐', directorMode: 'turbo' },
      proseText: '茶肆里人声嘈杂，王都账房恰巧掀帘走来坐在对面。',
      directorSheet: { ...turboSheet, presentCharacters: ['沈砚'] },
      activatedLoreIds: [],
      metrics: {},
    });
    p0MemStore.upsertFloorMemory({
      turnId: p0PrevTurn.id,
      turnIndex: p0PrevTurn.turnIndex,
      eraDate: '新历元年一月初二',
      elapsedDays: 1,
      location: '王都·东街',
      summary: '沈砚在茶肆与王都账房碰面。',
      source: 'ai',
      presentEntities: ['沈砚', '王都账房'],
      mentionedEntities: [],
      locations: ['王都·东街'],
      keyActions: [],
      exactQuotes: [],
      commitments: [],
      infoTransfers: [],
    });
    const p0FmCompiled = await runPass0Compiler({
      worldPack: wp,
      meta,
      saveStore: p0MemStore,
      state: fix1State,
      lineageTurns: [p0Root, p0PrevTurn],
      actionIntent: { text: '我压低声音问他刚才那笔账怎么算', directorMode: 'turbo' },
      l1WindowTurnIds: new Set([p0PrevTurn.id]),
      routerProviderOverride: 'local_graph_fts',
    });
    assert.ok(
      p0FmCompiled.presentCharacterHints.includes('王都账房'),
      '收尾补丁2: 上一回非降级 FloorMemory.presentEntities 里的临时进场人物必须延续进本轮在场提示',
    );
    // 切换为 fallback_degraded 时，应安全回落到 directorSheet.presentCharacters（不含未在正文提及的旧猜测以外成员）
    p0MemStore.upsertFloorMemory({
      turnId: p0PrevTurn.id,
      turnIndex: p0PrevTurn.turnIndex,
      eraDate: '新历元年一月初二',
      elapsedDays: 1,
      location: '王都·东街',
      summary: '降级占位',
      source: 'fallback_degraded',
      presentEntities: ['沈砚', '路人甲2'],
      mentionedEntities: [],
      locations: ['王都·东街'],
      keyActions: [],
      exactQuotes: [],
      commitments: [],
      infoTransfers: [],
    });
    const p0DegCompiled = await runPass0Compiler({
      worldPack: wp,
      meta,
      saveStore: p0MemStore,
      state: {
        ...fix1State,
        characters: {
          ...fix1State.characters,
          路人甲2: {
            status: '活跃',
            role: '路人',
            attitude: '中立',
            delta: '暂无',
            location: '王都·东街',
            tier: 'promoted',
            cse: { core: 'c', adaptive: 'a', situational: 's' },
            directedStances: {},
            cseHistory: [],
          },
        },
      },
      lineageTurns: [p0Root, { ...p0PrevTurn, proseText: '沈砚独自坐在茶肆喝茶。' }],
      actionIntent: { text: '继续喝茶', directorMode: 'turbo' },
      l1WindowTurnIds: new Set([p0PrevTurn.id]),
      routerProviderOverride: 'local_graph_fts',
    });
    assert.ok(
      !p0DegCompiled.presentCharacterHints.includes('路人甲2'),
      '收尾补丁2: fallback_degraded 记忆不得替代 directorSheet.presentCharacters',
    );
    p0MemStore.close();

    // 18c. formatRecalledMemoriesWithBudget 超预算优先保最新并按回合升序输出
    const budgetMems = Array.from({ length: 8 }, (_, idx) => ({
      id: `bm_${idx + 1}`,
      turnId: `t_bm_${idx + 1}`,
      turnIndex: idx + 1,
      eraDate: `新历元年第${idx + 1}日`,
      elapsedDays: idx + 1,
      location: '王都',
      summary: `第${idx + 1}回关键记忆_${'详'.repeat(480)}`,
      source: 'ai' as const,
      presentEntities: ['沈砚'],
      mentionedEntities: [],
      locations: ['王都'],
      keyActions: [],
      exactQuotes: [],
      commitments: [],
      infoTransfers: [],
      createdAt: idx + 1,
    }));
    const budgetedText = formatRecalledMemoriesWithBudget(budgetMems, 2200);
    assert.ok(budgetedText.includes('index="8"') && budgetedText.includes('index="7"'), '收尾补丁3: 超预算时必须优先保留最新回合');
    assert.ok(!budgetedText.includes('index="1"'), '收尾补丁3: 超预算时应淘汰最早回合而非最新回合');
    assert.ok(
      budgetedText.indexOf('index="7"') < budgetedText.indexOf('index="8"'),
      '收尾补丁3: 淘汰旧记忆后输出顺序仍必须严格由早到晚升序',
    );

    // 18d. 深谋导演补强：注入 <entity_profiles>（含 CSE/单向态度）+ 规范名归一化 + 亡者过滤
    const deepCompiledForTest: CompiledTurnContext = {
      ...dummyCompiled,
      liveEntitiesText: '【本档实时状态】白鸦｜状态：活跃\n  · 单向态度：对沈砚[private]：暗中忌惮又想借势',
      presentCharacterHints: ['沈砚', '白鸦'],
    };
    const deepCanon = new EntityCanonicalizer({ entities, state: state1 });
    let capturedDeepReqBody = '';
    const origFetchDeep = globalThis.fetch;
    try {
      globalThis.fetch = async (_input, init) => {
        capturedDeepReqBody = String(init?.body || '');
        return new Response(
          JSON.stringify({
            type: 'message',
            stop_reason: 'end_turn',
            content: [
              {
                type: 'text',
                text: JSON.stringify({
                  sceneSummary: '茶肆暗流对峙',
                  presentCharacters: ['黑羽探子（门外）', '路人甲1', '  '],
                  beats: [{ act: 1, goal: '试探底细', tensionOrTwist: '各怀鬼胎', characterAgendas: ['白鸦：防备沈砚'] }],
                  antiComplianceNotes: ['白鸦保持戒心'],
                  safetyNails: ['严守信息差'],
                  handoffHook: '等主角开口试探',
                  targetMinChars: 1500,
                }),
              },
            ],
            usage: { input_tokens: 100, output_tokens: 80 },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      };
      const deepRes = await runPass1Director({
        meta,
        preset,
        presetEngine,
        state: state1,
        compiled: deepCompiledForTest,
        recentTurns: [rootTurn],
        actionIntent: { text: '试探对峙', directorMode: 'deep' },
        canonicalizeName: (n) => deepCanon.canonicalizeName(n),
      });
      assert.ok(
        capturedDeepReqBody.includes('<entity_profiles>') && capturedDeepReqBody.includes('暗中忌惮又想借势'),
        '收尾补丁4: 深谋导演必须收到实时 CSE 与单向态度 (<entity_profiles>)',
      );
      assert.deepEqual(
        deepRes.sheet.presentCharacters,
        ['沈砚', '白鸦'],
        '收尾补丁4: 深谋导演输出的 presentCharacters 必须经过别名归一化、主角补齐与已故人物过滤',
      );
    } finally {
      globalThis.fetch = origFetchDeep;
    }

    assert.equal(toFtsPhrase('通用信物'), '"通用 用信 信物"');
    assert.equal(toFtsPhrase('物'), null);
    assert.deepEqual(extractFocusedLineSnippets('甲\n乙\n目标\n丁', ['目标'], { contextLines: 1, maxChars: 20 }), ['乙\n目标\n丁']);
    assert.deepEqual(extractFocusedLineSnippets('前缀目标后缀', ['目标'], { maxChars: 5 }), ['前缀目标后']);
    assert.deepEqual(selectTimeBucketDiverse(Array.from({ length: 8 }, (_, index) => ({ turnIndex: index + 1 })), 4, 2).map((item) => item.turnIndex), [1, 5, 2, 6]);
    const graphCache = new RecallGraphCache(4);
    const cacheGraph = { nodeToNeighbors: new Map(), nodeIdf: new Map(), nodeToTurns: new Map(), turnToNodes: new Map(), turnDegree: new Map() };
    for (const key of ['a', 'b', 'c', 'd']) graphCache.set(key, cacheGraph);
    graphCache.get('a');
    graphCache.set('e', cacheGraph);
    assert.equal(graphCache.get('b'), undefined, 'RecallGraphCache 必须在容量 4 时淘汰最久未使用项');
    assert.equal(graphCache.size, 4);
    const graphStore = new SaveStore(path.join(tmpDir, 'recall_graph_unit.sqlite'));
    try {
      const { rootTurn } = graphStore.initNewSave({
        id: 'recall_graph_unit', title: 'graph', worldPackId: meta.id, presetId: preset.id,
        openingId: 'op_1', openingProse: '序幕。', initialState: initState,
      });
      let parentId = rootTurn.id;
      for (let index = 1; index <= 8; index += 1) {
        const turn = graphStore.appendTurn({
          parentId, userInput: '行动', actionIntent: null, proseText: index <= 2 ? '稀有角色交接关联物。' : '主角处理日常。',
          directorSheet: null, activatedLoreIds: [], metrics: {},
        });
        parentId = turn.id;
        graphStore.upsertFloorMemory({
          turnId: turn.id, turnIndex: index, eraDate: '元年', location: '常驻地点',
          summary: index <= 2 ? '稀有记录。' : '日常记录。', presentEntities: index <= 2 ? ['稀有角色', '关联物'] : ['沈砚', '常客'],
          mentionedEntities: [], locations: ['常驻地点'], keyActions: [], exactQuotes: [], commitments: [], infoTransfers: [],
        });
      }
      const baseQuery = {
        targetTurnId: parentId, excludeRecentTurnIds: new Set<string>(), focusEntities: ['稀有角色'], finalLimit: 8,
        queries: [{ queryText: '日常', limit: 8 }],
      };
      const withoutGraph = graphStore.searchLineageMemoriesBatch({ ...baseQuery, options: { enableGraphPpr: false, protagonistName: '沈砚' } });
      const withGraph = graphStore.searchLineageMemoriesBatch({ ...baseQuery, options: { enableGraphPpr: true, protagonistName: '沈砚' } });
      assert.ok(withoutGraph.every((item) => item.graphPprRank === undefined), '关闭图谱时不得产生 PPR 诊断');
      assert.ok(withGraph.some((item) => item.graphPprRank !== undefined), '开启图谱时焦点实体必须扩散出候选');
    } finally {
      graphStore.close();
    }

    console.log('✅ [18/19] v0.4.7 上下文生命周期收尾补丁回归通过');

    // ==================== 19. R3a / R3b 记忆校订、实际注入与序幕边界 ====================
    console.log('--- [19/20] R3a / R3b 记忆与序幕回归 ---');
    const countOccurrences = (text: string, needle: string) => text.split(needle).length - 1;
    const r3Memory = (
      turnIndex: number,
      summary: string,
      source: FloorMemoryRecord['source'] = 'ai',
      overrides: Partial<FloorMemoryRecord> = {},
    ): FloorMemoryRecord => ({
      id: `r3_mem_${turnIndex}`,
      turnId: `r3_turn_${turnIndex}`,
      turnIndex,
      eraDate: `新历元年${turnIndex + 1}月1日`,
      elapsedDays: turnIndex,
      location: '王都',
      summary,
      source,
      presentEntities: ['沈砚'],
      mentionedEntities: [],
      locations: ['王都'],
      keyActions: [{ actor: '沈砚', action: `R3_ACTION_${turnIndex}`, outcome: '完成' }],
      exactQuotes: [{ speaker: '陆青', quote: `R3_QUOTE_${turnIndex}`, context: '低声' }],
      commitments: [`R3_COMMIT_${turnIndex}`],
      infoTransfers: [{ from: '陆青', to: '沈砚', content: `R3_INFO_${turnIndex}` }],
      notableDetails: [`R3_DETAIL_${turnIndex}`],
      privateNotes: `R3_PRIVATE_${turnIndex}`,
      createdAt: turnIndex,
      ...overrides,
    });
    const revised = r3Memory(2, 'R3_SUMMARY_REVISED', 'user');
    const r3Markers = [
      revised.summary,
      revised.exactQuotes[0].quote,
      revised.keyActions[0].action,
      revised.commitments[0],
      revised.infoTransfers[0].content,
      revised.notableDetails![0],
      revised.privateNotes!,
    ];
    const r3FullMap = new Map([[revised.turnId, { userInput: 'R3_PLAYER_ACTION', proseText: 'R3_ORIGINAL_PROSE' }]]);
    const r3SnippetMap = new Map([[revised.turnId, ['R3_CLEAN_SNIPPET']]]);
    for (const mode of ['card', 'snippet', 'full_prose'] as const) {
      const rendered = formatRecalledMemoriesWithBudgetDetailed(
        [revised], 160_000,
        mode === 'snippet' ? r3SnippetMap : undefined,
        mode === 'full_prose' ? r3FullMap : undefined,
      );
      for (const marker of r3Markers) {
        assert.equal(countOccurrences(rendered.text, marker), 1, `R3a: ${mode} 人工校定字段 ${marker} 必须只出现一次`);
      }
      if (mode === 'full_prose') {
        for (const marker of r3Markers) assert.ok(rendered.text.indexOf(marker) < rendered.text.indexOf('R3_PLAYER_ACTION'), `R3a: ${marker} 必须位于当时行动前`);
        assert.ok(rendered.text.indexOf('R3_PLAYER_ACTION') < rendered.text.indexOf('R3_ORIGINAL_PROSE'));
      }
      assert.deepEqual(rendered.injectedItems[0], {
        memoryId: revised.id,
        turnId: revised.turnId,
        source: 'user',
        deliveryMode: mode === 'card' ? 'rich_card' : mode === 'snippet' ? 'snippet_card' : 'full_prose',
        ...(mode === 'snippet' ? { snippets: ['R3_CLEAN_SNIPPET'] } : {}),
      });
    }
    const older = r3Memory(1, 'R3_OLDER_SUMMARY', 'ai', { commitments: ['R3_OLD_PROMISE'] });
    const newer = r3Memory(3, 'R3_NEWER_SUMMARY', 'user', { commitments: ['R3_NEW_PROMISE'] });
    const orderedRecall = formatRecalledMemoriesWithBudget([newer, older]);
    assert.ok(orderedRecall.includes('较晚回合为最新有效事实'), 'R3a: 必须保留后约覆盖前约铁律');
    assert.ok(orderedRecall.indexOf('R3_OLD_PROMISE') < orderedRecall.indexOf('R3_NEW_PROMISE'));

    const r3Compiled: CompiledTurnContext = {
      ...dummyCompiled,
      ageReport: computeAgeReport(initState, meta.calendarConfig),
      recalledMemories: [revised],
      proseSnippetsByTurnId: new Map([[revised.turnId, ['<think>R3_REMOVED_THOUGHT</think>R3_CLEAN_SNIPPET']]]),
      memoryDiagnostics: [{ memoryId: revised.id, turnId: revised.turnId, turnIndex: 2, eraDate: revised.eraDate, location: revised.location, summary: revised.summary, selected: true, source: 'user', deliveryMode: 'snippet_card', reason: 'R3' }],
    };
    for (const mode of ['card', 'snippet', 'full_prose'] as const) {
      const assembled = assemblePass2WriterPrompt({
        meta, constantEntities: entities.filter((entity) => entity.activationPolicy === 'always'), preset, presetEngine,
        state: initState, l2Volumes: [], windowTurns: [rootTurn],
        compiled: {
          ...r3Compiled,
          proseSnippetsByTurnId: mode === 'card'
            ? new Map([[revised.turnId, ['<think>R3_REMOVED_THOUGHT</think>']]])
            : mode === 'snippet' ? r3Compiled.proseSnippetsByTurnId : new Map(),
          fullProseByTurnId: mode === 'full_prose' ? r3FullMap : new Map(),
        },
        directorSheet: turboSheet, actionIntent: { text: 'R3 行动', directorMode: 'turbo' },
      });
      const request = assembled.messages.map((message) => typeof message.content === 'string' ? message.content : JSON.stringify(message.content)).join('\n');
      for (const marker of r3Markers) assert.equal(countOccurrences(request, marker), 1, `R3a: Pass2 ${mode} 必须实际发送 ${marker} 一次`);
      assert.equal(assembled.injectedMemories[0].deliveryMode, mode === 'card' ? 'rich_card' : mode === 'snippet' ? 'snippet_card' : 'full_prose');
      if (mode === 'card') assert.ok(!request.includes('R3_REMOVED_THOUGHT') && !request.includes('原文上下文摘录'), 'R3a: 净化后空片段必须回退富卡');
      if (mode === 'snippet') {
        assert.ok(!request.includes('R3_REMOVED_THOUGHT'), 'R3a: 片段思考必须净化');
        assert.deepEqual(assembled.injectedMemories[0].snippets, ['R3_CLEAN_SNIPPET']);
      }
    }
    const r3DirectorJson = JSON.stringify({
      sceneSummary: 'R3 导演', presentCharacters: ['沈砚'], beats: [{ act: 1, goal: '推进', tensionOrTwist: '悬念', characterAgendas: [] }],
      antiComplianceNotes: [], safetyNails: [], handoffHook: '收束', targetMinChars: 1500,
    });
    const originalFetchR3 = globalThis.fetch;
    try {
      for (const mode of ['rich', 'snippet'] as const) {
        let captured = '';
        globalThis.fetch = async (_input, init) => {
          captured = String(init?.body || '');
          return new Response(JSON.stringify({ type: 'message', stop_reason: 'end_turn', content: [{ type: 'text', text: r3DirectorJson }], usage: { input_tokens: 10, output_tokens: 10 } }), { status: 200 });
        };
        await runPass1Director({
          meta, preset, presetEngine, state: initState, actionIntent: { text: 'R3', directorMode: 'deep' },
          recentTurns: [rootTurn], canonicalizeName: (name) => name,
          compiled: {
            ...r3Compiled,
            proseSnippetsByTurnId: mode === 'snippet' ? r3SnippetMap : new Map(),
          },
        });
        for (const marker of r3Markers) assert.equal(countOccurrences(captured, marker), 1, `R3a: Pass1 ${mode} 必须实际发送 ${marker} 一次`);
      }
    } finally {
      globalThis.fetch = originalFetchR3;
    }
    const copilot = assembleCopilotPrompt({
      meta, constantEntities: entities.filter((entity) => entity.activationPolicy === 'always'), preset: { name: 'R3' },
      state: initState, l2Volumes: [], windowTurns: [rootTurn], compiled: r3Compiled,
      history: [], question: 'R3', persona: 'companion', unlockHiddenLore: false, textRules: DEFAULT_GLOBAL_TEXT_RULES,
    });
    const copilotRequest = copilot.messages.map((message) => typeof message.content === 'string' ? message.content : JSON.stringify(message.content)).join('\n');
    for (const marker of r3Markers) assert.equal(countOccurrences(copilotRequest, marker), 1, `R3a: Copilot 必须实际发送 ${marker} 一次`);

    const selectedOld = r3Memory(5, `R3_BUDGET_OLD_${'旧'.repeat(900)}`);
    const selectedNew = r3Memory(6, `R3_BUDGET_NEW_${'新'.repeat(200)}`);
    const r3BudgetMemories = [selectedOld, selectedNew];
    const latestOnly = formatRecalledMemoriesWithBudgetDetailed([selectedNew]);
    const budget = latestOnly.text.length + 1;
    const r3Diagnostics: CompiledTurnContext['memoryDiagnostics'] = [
      ...[selectedOld, selectedNew].map((memory) => ({ memoryId: memory.id, turnId: memory.turnId, turnIndex: memory.turnIndex, eraDate: memory.eraDate, location: memory.location, summary: memory.summary, selected: true, source: memory.source, deliveryMode: 'rich_card' as const, reason: '初选' })),
      ...Array.from({ length: 30 }, (_, index) => {
        const memory = r3Memory(index + 10, `R3_CANDIDATE_${index}`);
        return { memoryId: memory.id, turnId: memory.turnId, turnIndex: memory.turnIndex, eraDate: memory.eraDate, location: memory.location, summary: memory.summary, selected: false, source: memory.source, reason: '候选' };
      }),
    ];
    const budgetCompiled: CompiledTurnContext = { ...r3Compiled, recalledMemories: r3BudgetMemories, memoryDiagnostics: r3Diagnostics, proseSnippetsByTurnId: new Map() };
    const budgetPass2 = assemblePass2WriterPrompt({
      meta, constantEntities: entities.filter((entity) => entity.activationPolicy === 'always'), preset, presetEngine,
      state: initState, l2Volumes: [], windowTurns: [rootTurn], compiled: budgetCompiled,
      directorSheet: turboSheet, actionIntent: { text: 'R3', directorMode: 'turbo' }, recalledMemoryBudgetChars: budget,
    });
    assert.equal(budgetPass2.injectedMemories.length, 1, 'R3a: 预算裁切后必须只记录 1 条实际注入');
    assert.equal(budgetPass2.injectedMemories[0].turnId, selectedNew.turnId, 'R3a: 超预算必须优先保留最新事实');
    const budgetRequest = String(budgetPass2.messages[budgetPass2.messages.length - 1].content);
    assert.ok(!budgetRequest.includes(selectedOld.summary));
    const makeR3Snapshot = (turnId: string, promptSegments: TurnInspectSnapshot['promptSegments'] = []): TurnInspectSnapshot => buildTurnInspectSnapshot({
      turnId, turnIndex: 7, createdAt: Date.now(), directorMode: 'turbo', compiled: budgetCompiled,
      pass1Ms: 0, pass2FirstTokenMs: 1, pass2TotalMs: 2, tokenUsage: { writerInputTokens: 0, writerCacheReadTokens: 0, writerCacheCreateTokens: 0, writerOutputTokens: 0 },
      layerSummary: budgetPass2.layerSummary, promptSegments, trace: TurnTrace.silent(), injectedMemories: budgetPass2.injectedMemories,
    });
    const liveR3Snapshot = makeR3Snapshot('streaming', budgetPass2.promptSegments);
    assert.equal(liveR3Snapshot.recalledMemories.length, 1);
    assert.equal(liveR3Snapshot.recalledMemories[0].injected, true);
    assert.equal(liveR3Snapshot.candidateMemories[0].turnId, selectedOld.turnId);
    assert.equal(liveR3Snapshot.candidateMemories[0].selected, true);
    assert.equal(liveR3Snapshot.candidateMemories[0].injected, false);
    assert.equal(liveR3Snapshot.candidateMemories.filter((memory) => !memory.selected).length, 24, 'R3a: 仅纯候选限量为 24 条');
    const r3PersistStore = new SaveStore(path.join(tmpDir, 'r3_snapshot.sqlite'));
    try {
      const { rootTurn: r3Root } = r3PersistStore.initNewSave({ id: 'sv_r3_snapshot', title: 'R3 快照', worldPackId: meta.id, presetId: 'default', openingId: 'op1', openingProse: 'R3 开场', initialState: initState });
      const persistedSnapshot = { ...makeR3Snapshot(r3Root.id, budgetPass2.promptSegments), turnIndex: 0 };
      r3PersistStore.saveTurnInspectSnapshot(r3Root.id, persistedSnapshot);
      r3PersistStore.upsertFloorMemory({ turnId: r3Root.id, turnIndex: 0, eraDate: '新历', location: '王都', summary: 'R3 事后修改不得影响历史快照', presentEntities: [], mentionedEntities: [], locations: [], keyActions: [], exactQuotes: [], commitments: [], infoTransfers: [] });
      const reread = r3PersistStore.getTurnInspectSnapshot(r3Root.id)!;
      assert.equal(reread.recalledMemories.length, 1);
      assert.equal(reread.recalledMemories[0].injected, true);
      assert.equal(reread.recalledMemories[0].turnId, selectedNew.turnId);
      assert.ok(!reread.recalledMemories.some((memory) => memory.summary.includes('事后修改')));
      const detail = (turnIndex: number, selected: boolean, injected?: boolean): TurnInspectMemoryDetail => ({ memoryId: `m${turnIndex}`, turnId: `t${turnIndex}`, turnIndex, eraDate: '元年', location: '王都', summary: 'R3', selected, injected, reason: 'R3' });
      const partitioned = partitionInspectMemories({ recalledMemories: [detail(1, true, true), detail(2, true), detail(3, true, false)], candidateMemories: [detail(4, false)] });
      assert.deepEqual(partitioned.injected.map((memory) => memory.turnIndex), [1]);
      assert.deepEqual(partitioned.historicalUnknown.map((memory) => memory.turnIndex), [2], 'R3a: 旧快照必须归类为本次未记录');
      assert.deepEqual(partitioned.selectedNotInjected.map((memory) => memory.turnIndex), [3]);
      assert.deepEqual(partitioned.candidates.map((memory) => memory.turnIndex), [4]);
    } finally {
      r3PersistStore.close();
    }
    const r3EntityStore = new SaveStore(path.join(tmpDir, 'r3_entity.sqlite'));
    try {
      const { rootTurn: entityRoot } = r3EntityStore.initNewSave({ id: 'sv_r3_entity', title: 'R3 人物筛选', worldPackId: meta.id, presetId: 'default', openingId: 'op1', openingProse: 'R3', initialState: initState });
      let parentId = entityRoot.id;
      for (let index = 1; index <= 3; index += 1) {
        const turn = r3EntityStore.appendTurn({ parentId, userInput: '行动', actionIntent: null, proseText: '正文', directorSheet: null, activatedLoreIds: [], metrics: {} });
        parentId = turn.id;
        r3EntityStore.upsertFloorMemory({ turnId: turn.id, turnIndex: index, eraDate: '元年', location: '王都', summary: index === 1 ? '林昭提起梧桐巷' : '其他记录', presentEntities: index === 1 ? ['  林昭  '] : [], mentionedEntities: index === 1 ? [] : index === 2 ? ['lIN zHAO'] : ['林'], locations: [], keyActions: [], exactQuotes: [], commitments: [], infoTransfers: [] });
      }
      assert.equal(r3EntityStore.listAllLineageFloorMemories(parentId, { entity: '林' }).memories.length, 1, 'R3a: 相似名不得命中林昭');
      assert.equal(r3EntityStore.listAllLineageFloorMemories(parentId, { entity: '  林昭  ' }).memories.length, 1, 'R3a: 完整名 trim 后精确命中');
      assert.equal(r3EntityStore.listAllLineageFloorMemories(parentId, { entity: 'lin zhao' }).memories.length, 1, 'R3a: 完整名大小写归一化命中');
      assert.equal(r3EntityStore.listAllLineageFloorMemories(parentId, { q: '梧桐巷' }).memories.length, 1, 'R3a: q 仍保留全文子串语义');
    } finally {
      r3EntityStore.close();
    }

    const makeR3Opening = (length: number) => {
      const points: string[] = Array.from({ length }, (_, index) => index % 11 === 0 ? '𠀀' : index % 7 === 0 ? '🧭' : '文');
      if (points.length > 100) points[100] = '中';
      return points.join('');
    };
    const markOpeningMiddle = (name: string, body: string) => {
      const marker = `R3_MIDDLE_${name.toUpperCase()}`;
      const middleAt = Math.floor(body.length / 2);
      return {
        prose: 'R3_OPEN_START' + body.slice(0, middleAt) + marker + body.slice(middleAt + marker.length) + 'R3_OPEN_END',
        middle: marker,
      };
    };
    const shortMarked = markOpeningMiddle('short', makeR3Opening(1076));
    const longMarked = markOpeningMiddle('long', makeR3Opening(3976));
    const longOpening = longMarked.prose;
    const openingCases = [
      { name: 'short', ...shortMarked },
      { name: 'long', ...longMarked },
    ];
    const validL2Json = JSON.stringify({ title: 'R3 重建卷', summaryText: '这是一份达到长度要求且用于验证重建保护的阶段卷宗摘要内容。' });
    const createR3OpeningStore = (name: string, prose: string, turnCount = 10) => {
      const openingStore = new SaveStore(path.join(tmpDir, `r3_opening_${name}.sqlite`));
      const { rootTurn: openingRoot } = openingStore.initNewSave({ id: `sv_r3_${name}`, title: `R3 ${name}`, worldPackId: meta.id, presetId: 'default', openingId: 'op1', openingProse: prose, initialState: initState });
      const openingTurns = [openingRoot];
      for (let index = 1; index <= turnCount; index += 1) {
        const turn = openingStore.appendTurn({ parentId: openingTurns[openingTurns.length - 1].id, userInput: `R3 行动${index}`, actionIntent: null, proseText: `R3 第${index}回正文`, directorSheet: null, activatedLoreIds: [], metrics: {} });
        openingTurns.push(turn);
        openingStore.upsertFloorMemory({ turnId: turn.id, turnIndex: index, eraDate: '元年', location: '王都', summary: `R3 第${index}回摘要`, presentEntities: [], mentionedEntities: [], locations: [], keyActions: [], exactQuotes: [], commitments: [], infoTransfers: [] });
      }
      return { openingStore, openingTurns };
    };
    for (const openingCase of openingCases) {
      const { openingStore, openingTurns } = createR3OpeningStore(openingCase.name, openingCase.prose);
      try {
        const bridge = formatWindowBridgeSummary([{ turn: openingTurns[0] }], DEFAULT_GLOBAL_TEXT_RULES);
        if (openingCase.name === 'short') {
          assert.ok(bridge.includes('R3_OPEN_START') && bridge.includes(openingCase.middle) && bridge.includes('R3_OPEN_END'), 'R3b: 短桥接必须保留首中尾');
        } else {
          assert.ok(bridge.includes('R3_OPEN_START') && bridge.includes('R3_OPEN_END') && !bridge.includes(openingCase.middle), 'R3b: 长桥接只保留首尾');
        }
        let captured = '';
        globalThis.fetch = async (_input, init) => {
          captured = String(init?.body || '');
          return new Response(JSON.stringify({ type: 'message', stop_reason: 'end_turn', content: [{ type: 'text', text: validL2Json }], usage: { input_tokens: 10, output_tokens: 10 } }), { status: 200 });
        };
        const compressed = await maybeCompressL2Volume({ saveStore: openingStore, lineageTurns: openingTurns, latestTurnId: openingTurns[openingTurns.length - 1].id, windowOptions: { minWindowTurns: 2, batchSize: 4 }, force: true });
        assert.equal(compressed.created, true, `R3b: ${openingCase.name} 自动压缩应成功`);
        assert.ok(captured.includes('R3_OPEN_START') && captured.includes(openingCase.middle) && captured.includes('R3_OPEN_END'), `R3b: ${openingCase.name} 自动压缩模型输入必须含首中尾`);
        const volume = openingStore.getLineageL2Volumes(openingTurns[openingTurns.length - 1].id).find((item) => item.fromTurnIndex === 0)!;
        captured = '';
        await rebuildL2VolumeById({ saveStore: openingStore, volumeId: volume.id });
        assert.ok(captured.includes('R3_OPEN_START') && captured.includes(openingCase.middle) && captured.includes('R3_OPEN_END'), `R3b: ${openingCase.name} 手动重建模型输入必须含首中尾`);
        const oldVolume = openingStore.getL2VolumeById(volume.id)!;
        globalThis.fetch = async () => { throw new Error('R3 overload'); };
        await assert.rejects(rebuildL2VolumeById({ saveStore: openingStore, volumeId: volume.id }), /R3 overload/);
        assert.deepEqual(openingStore.getL2VolumeById(volume.id), oldVolume, 'R3b: 重建超载必须保留旧卷');
        const failedCompression = await maybeCompressL2Volume({ saveStore: openingStore, lineageTurns: openingTurns, latestTurnId: openingTurns[openingTurns.length - 1].id, windowOptions: { minWindowTurns: 2, batchSize: 4 }, force: true });
        assert.equal(failedCompression.created, false);
        assert.deepEqual(openingStore.getL2VolumeById(volume.id), oldVolume, 'R3b: 自动压缩异常不得覆写旧卷');
        globalThis.fetch = async () => new Response(JSON.stringify({ type: 'message', content: [{ type: 'text', text: '{"title":"R3","summaryText":"过短"}' }], usage: { input_tokens: 1, output_tokens: 1 } }), { status: 200 });
        await assert.rejects(rebuildL2VolumeById({ saveStore: openingStore, volumeId: volume.id }), /L2_EMPTY_SUMMARY/);
        assert.deepEqual(openingStore.getL2VolumeById(volume.id), oldVolume, 'R3b: L2 校验失败必须保留旧卷');
      } finally {
        globalThis.fetch = originalFetchR3;
        openingStore.close();
      }
    }
    const boundaryOpening = makeR3Opening(1200);
    const exactBridge = formatWindowBridgeSummary([{ turn: { ...rootTurn, proseText: boundaryOpening } }], DEFAULT_GLOBAL_TEXT_RULES);
    assert.ok(exactBridge.includes(boundaryOpening) && !exactBridge.includes('中间已节选省略'), 'R3b: 1200 码点边界必须完整保留');
    const longPoints = Array.from('𠀀'.repeat(700) + '🧭'.repeat(500) + '文'.repeat(3000));
    const longBridge = formatWindowBridgeSummary([{ turn: { ...rootTurn, proseText: longPoints.join('') } }], DEFAULT_GLOBAL_TEXT_RULES);
    assert.ok(longBridge.includes(longPoints.slice(0, 600).join('')), 'R3b: 长桥接必须保留首 600 码点');
    assert.ok(longBridge.includes(longPoints.slice(-600).join('')), 'R3b: 长桥接必须保留尾 600 码点');
    assert.ok(longBridge.includes('……（中间已节选省略）……') && !longBridge.includes('𠀀'.repeat(601)), 'R3b: 长桥接必须按码点节选且不劈裂非 BMP 字符');
    const { openingStore: tombstoneStore, openingTurns: tombstoneTurns } = createR3OpeningStore('tombstone', longOpening, 24);
    try {
      const tombstone = tombstoneStore.upsertFloorMemory({ turnId: tombstoneTurns[0].id, turnIndex: 0, eraDate: '', location: '', summary: '', source: 'user_deleted', presentEntities: [], mentionedEntities: [], locations: [], keyActions: [], exactQuotes: [], commitments: [], infoTransfers: [] });
      assert.equal(formatWindowBridgeSummary([{ turn: tombstoneTurns[0], memory: tombstone }], DEFAULT_GLOBAL_TEXT_RULES), '', 'R3b: 序幕墓碑不得在桥接复活');
      assert.ok(!buildL2SliceDigest([tombstoneTurns[0]], new Map([[tombstone.turnId, tombstone]])).includes('R3_OPEN_START'), 'R3b: 序幕墓碑不得在压缩摘要输入复活');
      const tombstoneFrame = buildSharedContextFrame({
        saveStore: tombstoneStore,
        worldPack: wp,
        targetTurnId: tombstoneTurns[tombstoneTurns.length - 1].id,
      });
      assert.equal(
        tombstoneFrame.gapBridgeTurns.find((item) => item.turn.turnIndex === 0)?.memory?.source,
        'user_deleted',
        'R3b: 共享帧必须实际查出第 0 回墓碑',
      );
      let captured = '';
      globalThis.fetch = async (_input, init) => {
        captured = String(init?.body || '');
        return new Response(JSON.stringify({ type: 'message', stop_reason: 'end_turn', content: [{ type: 'text', text: validL2Json }], usage: { input_tokens: 1, output_tokens: 1 } }), { status: 200 });
      };
      await maybeCompressL2Volume({ saveStore: tombstoneStore, lineageTurns: tombstoneTurns, latestTurnId: tombstoneTurns[tombstoneTurns.length - 1].id, windowOptions: { minWindowTurns: 2, batchSize: 4 }, force: true });
      assert.ok(!captured.includes('R3_OPEN_START'), 'R3b: 自动压缩不得复活序幕墓碑');
      const tombstoneVolume = tombstoneStore.getLineageL2Volumes(tombstoneTurns[tombstoneTurns.length - 1].id).find((item) => item.fromTurnIndex === 0)!;
      captured = '';
      await rebuildL2VolumeById({ saveStore: tombstoneStore, volumeId: tombstoneVolume.id });
      assert.ok(!captured.includes('R3_OPEN_START'), 'R3b: 手动重建不得复活序幕墓碑');
    } finally {
      globalThis.fetch = originalFetchR3;
      tombstoneStore.close();
    }
    console.log('✅ [19/20] R3a / R3b 全部通过');

    // ==================== 20. 收尾清理 ====================
    console.log('--- [19/19] 资源释放 ---');
    store?.close();
    store = undefined;
    wp?.close();
    wp = undefined;
    console.log('🎉 造梦工坊 v0.4.7 记忆与全栈架构回归套件 19/19 全部通过！');
  } finally {
    try {
      store?.close();
    } catch {
      // ignore
    }
    try {
      wp?.close();
    } catch {
      // ignore
    }
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
}

main().catch((err) => {
  console.error('❌ verify-memory-v2-suite failed:', err);
  process.exit(1);
});
