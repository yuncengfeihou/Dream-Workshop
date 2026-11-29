/**
 * DreamForge v0.4.9 上下文生命周期与世界包契约不变量对抗测试套件（零作品硬编码）
 * 覆盖 T1–T14：A1–A5、B1–B4、C1/C4/D1、WorldPack Linter 与 v0.4.9 复审缺陷回归（R1–R4）
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { computeAgeReport } from '../../src/shared/calendar.js';
import {
  computeMemoryPartition,
  filterL2VolumesBeforeWindow,
  findUnarchivedGapTurns,
} from '../../src/shared/memory-partition.js';
import { applyTextRules, DEFAULT_GLOBAL_TEXT_RULES, mergeTextRules } from '../../src/shared/text-rules.js';
import type {
  ActionIntent,
  CopilotMessageRecord,
  DirectorBeatSheet,
  LiveWorldState,
  StoredDomainEvent,
  TurnRecord,
  TurnTraceStep,
  WorldPackEntity,
  WorldPackMeta,
  WorldPackOpening,
  WorldPackRelation,
} from '../../src/shared/types.js';
import { lintWorldPack } from '../../src/shared/worldpack-linter.js';
import { getEngineConfig, WORLDPACKS_DIR } from '../../src/server/config.js';
import { SaveStore } from '../../src/server/db/save-store.js';
import { WorldPackStore } from '../../src/server/db/worldpack.js';
import { AftermathQueueManager } from '../../src/server/engine/aftermath-queue.js';
import { assembleCopilotPrompt } from '../../src/server/engine/copilot-context.js';
import { reconcileDeepDirectorCast } from '../../src/server/engine/context/entity-renderer.js';
import {
  buildLiveScopedDirectory,
  resolveStickyCurrentRegion,
  runPass0Compiler,
  type CompiledTurnContext,
} from '../../src/server/engine/pass0-compiler.js';
import {
  clampDirectorTargetMinChars,
  normalizeDeepDirectorPresentCharacters,
  normalizeDirectorBeats,
  normalizeStringArray,
} from '../../src/server/engine/pass1-director.js';
import { assemblePass2WriterPrompt } from '../../src/server/engine/pass2-writer.js';
import { buildL2SliceDigest } from '../../src/server/engine/pass3-aftermath.js';
import { projectWorldState } from '../../src/server/engine/state-projector.js';
import { TurnTrace } from '../../src/server/engine/turn-trace.js';
import { cosineSimilarity } from '../../src/server/llm/embedding.js';
import { shouldTriggerAdaptiveRewrite } from '../../src/server/llm/query-rewrite.js';
import { formatWindowBridgeSummary } from '../../src/server/llm/retrieval.js';
import { LocalGraphFtsRouterProvider } from '../../src/server/llm/router-provider.js';
import { buildDefaultNativePreset, PresetEngine } from '../../src/server/preset/preset-engine.js';

function createTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'df-inv-test-'));
}

function makeGenericMeta(withRegions = true): WorldPackMeta {
  return {
    schemaVersion: 3,
    id: 'test_inv_wp',
    title: '星环测试世界',
    subtitle: '通用多区奇幻测试世界',
    author: 'InvariantSuite',
    genre: '奇幻',
    workKind: 'original',
    protagonistName: '沈砚',
    companionName: '陆青',
    headerFormatHint: '〔历法 · 地点 · 天气〕',
    storyFramework: '双主城悬疑主线测试框架',
    protagonistProfile: '沈砚，外派调查员。',
    companionProfile: '陆青，情报协理员。',
    sandboxRules: '严格遵守信息差与世界规则。',
    calendarConfig: {
      daysPerYear: 365,
      benchmarks: [{ name: '陆青', baseAge: 24 }],
      generationMilestones: [],
    },
    meters: [{ key: 'focus', label: '精力', min: 0, max: 100 }],
    buckets: [{ key: 'plot', label: '主线账本', isPlotLedger: true }],
    lists: [],
    regions: withRegions
      ? [
          { id: 'r_north', name: '北境', aliases: ['北境', '雪原驿'] },
          { id: 'r_capital', name: '王都', aliases: ['王都', '金钟巷'] },
        ]
      : [],
    explicitSkills: [],
    scheduledEvents: [],
    narrativeGuidance: {
      antiComplianceDefault: '保持角色独立意志',
      safetyNailsDefault: [],
      optionDimensions: ['调查', '交涉'],
      scriptStateLabels: ['探索'],
    },
    phaseNames: { 1: '第一阶段', 2: '第二阶段' },
    sceneChoicesByPhase: {},
    guardrailRules: [],
    styleFingerprint: { targetMinChars: 1200, bannedClichés: [], actionRepeatBlacklist: [] },
  };
}

function makeGenericState(location = '北境·雪原驿'): LiveWorldState {
  return {
    world: {
      phase: 1,
      phaseName: '第一阶段',
      scriptState: '探索',
      eraDate: '新历元年一月初一',
      elapsedDays: 0,
      elapsedYears: 0,
      location,
      weather: '晴',
    },
    protagonist: {
      name: '沈砚',
      baseAge: 22,
      age: 22,
      meters: { focus: 80 },
      currentFocus: '追查案卷线索',
    },
    characters: {
      陆青: {
        tier: 'core',
        role: '同伴协理员',
        attitude: '信任合作',
        delta: '一同赴北境查案',
        status: '活跃',
        location: '北境·雪原驿',
        cse: { core: '冷静机敏', adaptive: '谨慎留有余地', situational: '观察风雪动向' },
        directedStances: {},
        cseHistory: [],
      },
      白羽: {
        tier: 'vip',
        role: '王都档案官',
        attitude: '礼貌疏离',
        delta: '留守王都金钟巷',
        status: '活跃',
        location: '王都·金钟巷',
        cse: { core: '循规守矩', adaptive: '只认文书不认人', situational: '整理旧档' },
        directedStances: {},
        cseHistory: [],
      },
    },
    tombstones: [],
    buckets: { plot: {} },
    lists: {},
    openLoops: [],
    epistemicFacts: [],
    historyDeviations: [],
  };
}

/** 供 Copilot 只读提示组装用的最小 CompiledTurnContext 桩（不触发任何外部检索） */
function makeMinimalCompiled(): CompiledTurnContext {
  return {
    ageReport: {
      protagonistAge: 22,
      protagonistAppearanceNote: '',
      elapsedYears: 0,
      benchmarksText: '',
      childAgeText: '',
      generationPrompt: '',
    },
    overusedMotifs: [],
    activatedEntities: [],
    activatedEntityIds: [],
    entityDetailLevels: {},
    presentCharacterHints: ['沈砚'],
    activeRelations: [],
    activeOpenLoops: [],
    dueOpenLoops: [],
    dueScheduledEvents: [],
    recalledMemories: [],
    fullProseByTurnId: new Map(),
    proseSnippetsByTurnId: new Map(),
    memoryMethod: 'none',
    memoryRerankMode: 'tiered_auto',
    queryRewriteMode: 'off',
    routerProvider: 'local_graph_fts',
    currentRegion: '北境',
    epistemicMatrixText: '无',
    liveRosterText: '目录',
    liveEntitiesText: '档案',
    relationsText: '',
    openLoopsText: '',
    routingScores: {},
    routingMode: 'local_graph_fts',
    entityDiagnostics: [],
    memoryDiagnostics: [],
    latencyMs: 0,
  };
}

function seedWorldPack(fp: string, meta: WorldPackMeta, initState: LiveWorldState, entities: WorldPackEntity[], relations: WorldPackRelation[], openings: WorldPackOpening[]): WorldPackStore {
  const wp = new WorldPackStore(fp);
  wp.writeBundle({ meta, initialState: initState, entities, relations, openings });
  return wp;
}

async function runTests() {
  const tmpDir = createTempDir();
  try {
    console.log('🛡️ 启动 DreamForge v0.4.9 不变量与资产契约对抗测试（T1–T14）...\n');

    const baseEntities: WorldPackEntity[] = [
      {
        id: 'ent_luqing',
        comment: 'L1-【角色】陆青',
        category: 'character',
        entityScope: 'single',
        minPhase: 1,
        maxPhase: null,
        mvuNames: ['陆青'],
        aliases: ['陆协理'],
        keywords: ['陆青', '情报'],
        card: '陆青，北境协理员。',
        content: '陆青详卡正文：擅长盘账与线索交叉核验。',
        canonArcHints: [],
        constant: false,
        activationPolicy: 'semantic',
        directoryVisibility: 'auto',
        region: '北境',
        attachedLocations: [],
        priority: 100,
      },
      {
        id: 'ent_baiyu',
        comment: 'L1-【角色】白羽',
        category: 'character',
        entityScope: 'single',
        minPhase: 1,
        maxPhase: null,
        mvuNames: ['白羽'],
        aliases: ['档案官'],
        keywords: ['白羽', '档案'],
        card: '白羽，王都金钟巷档案官。',
        content: '白羽详卡正文：掌管王都密档库钥匙。',
        canonArcHints: [],
        constant: false,
        activationPolicy: 'semantic',
        directoryVisibility: 'auto',
        region: '王都',
        attachedLocations: [],
        priority: 95,
      },
      {
        id: 'ent_shadow_star',
        comment: 'L1-【角色】星尘',
        category: 'character',
        entityScope: 'single',
        minPhase: 1,
        maxPhase: null,
        mvuNames: ['星尘'],
        aliases: ['星尘', '密使三号'],
        keywords: ['星尘', '黑市暗桩'],
        card: '星尘，潜伏黑市暗桩的隐秘联络员。',
        content: '星尘详卡正文：仅在黑市暗桩接头的秘密使者。',
        canonArcHints: [],
        constant: false,
        activationPolicy: 'semantic',
        directoryVisibility: 'hidden',
        region: '北境',
        attachedLocations: ['黑市暗桩'],
        priority: 90,
      },
      {
        id: 'ent_secret_coup',
        comment: 'L3-【事件】王都钟楼兵变',
        category: 'event',
        entityScope: 'group',
        minPhase: 1,
        maxPhase: null,
        // 故意在非角色事件里填角色名，测试 A5 防提前剧透隔断
        mvuNames: ['陆青'],
        aliases: ['钟楼兵变'],
        keywords: ['钟楼', '兵变'],
        card: '未发生的高潮兵变事件摘要',
        content: '高潮剧透正文：钟楼敲响十三下后伏兵尽出。',
        canonArcHints: [],
        constant: false,
        activationPolicy: 'semantic',
        directoryVisibility: 'auto',
        region: '王都',
        attachedLocations: [],
        priority: 80,
      },
    ];
    // Fix shadow entity activationPolicy cleanly
    baseEntities[2].activationPolicy = 'semantic';

    const openStores: Array<{ close: () => void }> = [];
    const meta = makeGenericMeta(true);
    const initState = makeGenericState('北境·雪原驿');
    const wp = seedWorldPack(
      path.join(tmpDir, 'wp.sqlite'),
      meta,
      initState,
      baseEntities,
      [{ id: 'rel_1', fromName: '沈砚', toName: '陆青', relationType: '搭档', description: '同查北境旧案', minPhase: 1, autoPull: true }],
      [{ id: 'op_1', title: '雪夜抵驿', description: '序幕', content: '〔新历元年 · 北境·雪原驿 · 雪〕二人抵达驿站。', initialLocation: '北境·雪原驿' }],
    );
    openStores.push(wp);
    const presetEngine = new PresetEngine(path.join(tmpDir, 'presets'));
    presetEngine.ensureDefaultPreset();
    const preset = buildDefaultNativePreset();

    try {
    // ==================== T1 (A1): 空正文清洗规则与历史空正文占位 ====================
    {
      const rules = mergeTextRules(DEFAULT_GLOBAL_TEXT_RULES);
      assert.equal(applyTextRules('<Thoughtchain>纯思维链未闭合', rules, 'on_store').trim(), '');
      assert.equal(applyTextRules('<think>只有思考</think>', rules, 'on_store').trim(), '');
      assert.equal(applyTextRules('她冷笑一声，转身离去。', rules, 'on_store').trim(), '她冷笑一声，转身离去。');

      const s = new SaveStore(path.join(tmpDir, 't1.sqlite'));
      openStores.push(s);
      try {
        const { rootTurn } = s.initNewSave({
          id: 't1', title: 't1', worldPackId: meta.id, presetId: preset.id,
          openingId: 'op_1', openingProse: '序幕文本', initialState: initState,
        });
        const emptyTurn = s.appendTurn({
          parentId: rootTurn.id, userInput: '试探提问', actionIntent: null,
          proseText: '', directorSheet: null, activatedLoreIds: [], metrics: {},
        });
        const compiled = await runPass0Compiler({
          worldPack: wp, meta, saveStore: s, state: initState,
          lineageTurns: [rootTurn, emptyTurn], actionIntent: { text: '继续' },
          l1WindowTurnIds: new Set([rootTurn.id, emptyTurn.id]),
          routerProviderOverride: 'local_graph_fts', queryRewriteModeOverride: 'off',
        });
        const prompt = assemblePass2WriterPrompt({
          meta, constantEntities: [], preset, presetEngine, state: initState,
          l2Volumes: [], windowTurns: [rootTurn, emptyTurn], compiled,
          directorSheet: {
            generatedBy: 'turbo_deterministic', sceneSummary: 's', presentCharacters: ['沈砚'],
            beats: [{ act: 1, goal: 'g', tensionOrTwist: 't', characterAgendas: [] }],
            skillDecision: { allowed: false, skillId: null, cost: 0 },
            freeSystemLines: [], antiComplianceNotes: [], safetyNails: [], handoffHook: 'h', targetMinChars: 1200,
          },
          actionIntent: { text: '继续' },
        });
        const lastAssistant = prompt.messages.filter((m) => m.role === 'assistant').slice(-1)[0];
        assert(lastAssistant && Array.isArray(lastAssistant.content), '最后历史回回应带缓存锚点块');
        assert.equal(lastAssistant.content[0].text, '（本回正文为空）', 'T1: 历史空正文必须填充安全非空占位防 400');

        // v0.4.9 R3：第 0 回（序幕）空正文同样补安全占位，透视镜分段须与送模内容一致
        s.updateTurnProse(rootTurn.id, '');
        const emptyRoot = s.getTurn(rootTurn.id);
        assert(emptyRoot, 'T1: 第 0 回记录必须仍可读取');
        const prompt0 = assemblePass2WriterPrompt({
          meta, constantEntities: [], preset, presetEngine, state: initState,
          l2Volumes: [], windowTurns: [emptyRoot, emptyTurn], compiled,
          directorSheet: {
            generatedBy: 'turbo_deterministic', sceneSummary: 's', presentCharacters: ['沈砚'],
            beats: [{ act: 1, goal: 'g', tensionOrTwist: 't', characterAgendas: [] }],
            skillDecision: { allowed: false, skillId: null, cost: 0 },
            freeSystemLines: [], antiComplianceNotes: [], safetyNails: [], handoffHook: 'h', targetMinChars: 1200,
          },
          actionIntent: { text: '继续' },
        });
        const openingAssistant = prompt0.messages.find((m) => m.role === 'assistant');
        assert(openingAssistant && typeof openingAssistant.content === 'string');
        assert.equal(openingAssistant.content, '（本回正文为空）', 'T1: 第 0 回序幕空正文必须补安全占位防严格网关 400');
        const l1Seg0 = prompt0.promptSegments.find((seg) => seg.layer === 'L1_window' && seg.turnIndex === 0);
        assert(l1Seg0 && l1Seg0.content.includes('【正文】\n（本回正文为空）'), 'T1: 透视镜第 0 回分段必须与送模占位一致');

        const copilotPrompt = assembleCopilotPrompt({
          meta, constantEntities: [], preset, state: initState, l2Volumes: [],
          windowTurns: [emptyRoot], compiled: makeMinimalCompiled(), history: [], question: '回看序幕',
        });
        const copilotSystem = copilotPrompt.systemBlocks.map((b) => b.text).join('\n');
        assert(copilotSystem.includes('【第 0 回 · 序幕】\n（本回正文为空）'), 'T1: Copilot 第 0 回空序幕必须同源补安全占位');
        console.log('✅ T1 (A1) 清洗空正文规则 + 11字放行 + 历史空串安全占位 + 第0回序幕同源占位 PASSED');
      } finally {
        s.close();
      }
    }

    // ==================== T2 (A2): 删记忆 suppress 墓碑防复活 & purge 可重抽 ====================
    {
      const s = new SaveStore(path.join(tmpDir, 't2.sqlite'));
      openStores.push(s);
      try {
        const { rootTurn } = s.initNewSave({
          id: 't2', title: 't2', worldPackId: meta.id, presetId: preset.id,
          openingId: 'op_1', openingProse: '序幕', initialState: initState,
        });
        const t1 = s.appendTurn({
          parentId: rootTurn.id, userInput: '翻暗格', actionIntent: null,
          proseText: '第1回原正文：沈砚在暗格中发现了刻有特殊暗纹的旧玉玺印泥。',
          directorSheet: null, activatedLoreIds: [], metrics: {},
        });
        const fm1 = s.upsertFloorMemory({
          turnId: t1.id, turnIndex: 1, eraDate: '新历元年一月', elapsedDays: 1, location: '北境·雪原驿',
          summary: '发现特殊暗纹旧玉玺印泥。', presentEntities: ['沈砚', '陆青'],
          mentionedEntities: [], locations: ['雪原驿'], keyActions: [], exactQuotes: [],
          commitments: [], infoTransfers: [],
        });

        assert.equal(s.deleteFloorMemory(fm1.id, 'suppress'), true);
        assert.equal(s.listAllLineageFloorMemories(t1.id).memories.length, 0, 'T2: suppress 后列表不可见');
        assert.equal(s.getDegradedOrMissingMemoryTurnIds(t1.id).length, 0, 'T2: suppress 后不触发缺失标黄');
        assert.equal(s.countEligibleLineageFloorMemories(t1.id, new Set()), 0, 'T2: count 排除 user_deleted');

        const fmMap = new Map(
          s.getFloorMemoriesByTurnIds([t1.id], { includeDeleted: true }).map((m) => [m.turnId, m]),
        );
        const digest = buildL2SliceDigest([rootTurn, t1], fmMap);
        assert.equal(digest.includes('旧玉玺印泥'), false, 'T2: buildL2SliceDigest 绝不回退 turns.proseText 复活被删剧情');

        // purge 语义：物理清除且允许标红重抽
        const fm2 = s.upsertFloorMemory({
          turnId: t1.id, turnIndex: 1, eraDate: '新历元年一月', elapsedDays: 1, location: '北境·雪原驿',
          summary: '重新提取的记忆。', presentEntities: ['沈砚'],
          mentionedEntities: [], locations: [], keyActions: [], exactQuotes: [],
          commitments: [], infoTransfers: [],
        });
        assert.equal(s.deleteFloorMemory(fm2.id, 'purge'), true);
        assert.deepEqual(s.getDegradedOrMissingMemoryTurnIds(t1.id), [t1.id], 'T2: purge 后允许重新提取');
        console.log('✅ T2 (A2) user_deleted 墓碑防 L2 复活 + 双语义 suppress/purge PASSED');
      } finally {
        s.close();
      }
    }

    // ==================== T3 (A3): 多分支 SQL CTE 前置 FTS 检索（Pass 0 + searchProse） ====================
    {
      const s = new SaveStore(path.join(tmpDir, 't3.sqlite'));
      openStores.push(s);
      try {
        const { rootTurn } = s.initNewSave({
          id: 't3', title: 't3', worldPackId: meta.id, presetId: preset.id,
          openingId: 'op_1', openingProse: '序幕', initialState: initState,
        });
        // 先写入 20 回前缀，第 1 回含核心线索，再往后延伸 200 回含重名噪音（验证前缀目标过滤不被后续 200 回挤出）
        let parent = rootTurn.id;
        let head20 = rootTurn.id;
        for (let i = 1; i <= 20; i += 1) {
          const t = s.appendTurn({
            parentId: parent, userInput: `前缀${i}`, actionIntent: null,
            proseText: i === 1 ? '第1回关键正文：陆青偷偷交来玄铁密档半枚铜钥。' : `前缀第${i}回普通赶路。`,
            directorSheet: null, activatedLoreIds: [], metrics: {},
          });
          parent = t.id;
          if (i === 20) head20 = t.id;
          s.upsertFloorMemory({
            turnId: t.id, turnIndex: i, eraDate: '元年', elapsedDays: i, location: '北境',
            summary: i === 1 ? '陆青交来玄铁密档铜钥。' : `前缀第${i}回赶路。`, presentEntities: ['沈砚'],
            mentionedEntities: [], locations: [], keyActions: [], exactQuotes: [], commitments: [], infoTransfers: [],
          });
        }
        for (let i = 21; i <= 220; i += 1) {
          const t = s.appendTurn({
            parentId: parent, userInput: `后续${i}`, actionIntent: null,
            proseText: `第${i}回后续正文：清点玄铁密档第${i}箱卷宗。`, directorSheet: null, activatedLoreIds: [], metrics: {},
          });
          parent = t.id;
          s.upsertFloorMemory({
            turnId: t.id, turnIndex: i, eraDate: '元年', elapsedDays: i, location: '北境',
            summary: `后续第${i}回玄铁密档记录。`, presentEntities: ['沈砚'],
            mentionedEntities: [], locations: [], keyActions: [], exactQuotes: [], commitments: [], infoTransfers: [],
          });
        }
        const excludeRecent = new Set(s.getLineageTurnIds(head20).slice(-6).map((x) => x.id));
        const p0Hits = s.searchLineageMemoriesBatch({
          targetTurnId: head20,
          excludeRecentTurnIds: excludeRecent,
          queries: [{ queryText: '玄铁密档', ftsPriorityText: '玄铁密档', queryEmbedding: null, limit: 8 }],
          finalLimit: 8,
        });
        assert.equal(
          p0Hits.some((h) => h.record.turnIndex === 1 && h.record.summary.includes('铜钥')),
          true,
          'T3: Pass 0 searchLineageMemoriesBatch 必须召回第 1 回玄铁密档（不被后续 200 回挤出或泄露）',
        );
        const proseSearch = s.searchProse({ q: '玄铁密档', scope: 'lineage', limit: 30, targetTurnId: head20 });
        assert.equal(proseSearch.hits.length, 1, 'T3: searchProse(targetTurnId=20) 严格命中第 1 回 1 条，0 未来泄露');
        assert.equal(proseSearch.hits[0].turnIndex, 1);
        console.log('✅ T3 (A3) SQL CTE 血统前置 FTS 彻底消灭 200 未来噪音挤出与泄露 PASSED');
      } finally {
        s.close();
      }
    }

    // ==================== T4 (A4): Copilot 中止与报错悬空 user 隔离 ====================
    {
      const history: CopilotMessageRecord[] = [
        { id: 'c1', topicId: 'tp', anchorTurnId: 't0', role: 'user', content: '古老已答问题Q0', createdAt: 1 },
        { id: 'c2', topicId: 'tp', anchorTurnId: 't0', role: 'assistant', content: '古老回答A0', createdAt: 2 },
        { id: 'c3', topicId: 'tp', anchorTurnId: 't0', role: 'user', content: '曾报错悬空问题Q_ERR', createdAt: 3 },
        { id: 'c4', topicId: 'tp', anchorTurnId: 't0', role: 'error', content: '', createdAt: 4 },
        { id: 'c5', topicId: 'tp', anchorTurnId: 't0', role: 'user', content: '曾中止悬空问题Q_ABORT', createdAt: 5 },
      ];
      const prompt = assembleCopilotPrompt({
        meta,
        constantEntities: [],
        preset,
        state: initState,
        l2Volumes: [],
        windowTurns: [],
        compiled: {
          ageReport: { protagonistAge: 22, protagonistAppearanceNote: '', elapsedYears: 0, benchmarksText: '', childAgeText: '', generationPrompt: '' },
          overusedMotifs: [],
          activatedEntities: [],
          activatedEntityIds: [],
          entityDetailLevels: {},
          presentCharacterHints: ['沈砚'],
          activeRelations: [],
          activeOpenLoops: [],
          dueOpenLoops: [],
          dueScheduledEvents: [],
          recalledMemories: [],
          fullProseByTurnId: new Map(),
          proseSnippetsByTurnId: new Map(),
          memoryMethod: 'none',
          memoryRerankMode: 'tiered_auto',
          queryRewriteMode: 'off',
          routerProvider: 'local_graph_fts',
          currentRegion: '北境',
          epistemicMatrixText: '无',
          liveRosterText: '目录',
          liveEntitiesText: '档案',
          relationsText: '',
          openLoopsText: '',
          routingScores: {},
          routingMode: 'local_graph_fts',
          entityDiagnostics: [],
          memoryDiagnostics: [],
          latencyMs: 0,
        },
        history,
        question: '当前只看天气',
      });
      assert.equal(prompt.messages.length, 3, 'T4: 历史 Q0/A0 + 当前新问 Q2 = 3 条严格交替消息');
      const lastUserText = String(prompt.messages[2].content);
      assert.equal(lastUserText.includes('Q_ERR'), false, 'T4: 报错悬空提问不得并入新问');
      assert.equal(lastUserText.includes('Q_ABORT'), false, 'T4: 中止悬空提问不得并入新问');
      assert.equal(lastUserText.includes('当前只看天气'), true);
      console.log('✅ T4 (A4) Copilot 中止/报错悬空 user 隔离 PASSED');
    }

    // ==================== T5 (A5): memory_backfeed 不因事件误填 mvuNames 提前剧透 ====================
    {
      const s = new SaveStore(path.join(tmpDir, 't5.sqlite'));
      openStores.push(s);
      try {
        const { rootTurn } = s.initNewSave({
          id: 't5', title: 't5', worldPackId: meta.id, presetId: preset.id,
          openingId: 'op_1', openingProse: '序幕', initialState: initState,
        });
        const turns: TurnRecord[] = [rootTurn];
        for (let i = 1; i <= 8; i += 1) {
          const t = s.appendTurn({
            parentId: turns[turns.length - 1].id, userInput: `行动${i}`, actionIntent: null,
            proseText: `第${i}回：陆青在驿站核对账簿。`, directorSheet: null, activatedLoreIds: [], metrics: {},
          });
          turns.push(t);
          s.upsertFloorMemory({
            turnId: t.id, turnIndex: i, eraDate: '元年', elapsedDays: i, location: '北境·雪原驿',
            summary: `第${i}回陆青核对账簿。`, presentEntities: ['沈砚', '陆青'],
            mentionedEntities: [], locations: ['雪原驿'], keyActions: [], exactQuotes: [], commitments: [], infoTransfers: [],
          });
        }
        const part = computeMemoryPartition(turns, { minWindowTurns: 4, batchSize: 4 });
        const compiled = await runPass0Compiler({
          worldPack: wp,
          meta,
          saveStore: s,
          state: initState,
          lineageTurns: turns,
          actionIntent: { text: '回忆第一回陆青核对账簿时的细节' },
          l1WindowTurnIds: part.windowTurnIds,
          routerProviderOverride: 'local_graph_fts',
          queryRewriteModeOverride: 'off',
          memoryRerankModeOverride: 'rrf_jev',
        });
        assert.equal(
          compiled.activatedEntityIds.includes('ent_secret_coup'),
          false,
          'T5: 回忆仅提人物「陆青」，严禁反哺点亮误填了 mvuNames=["陆青"] 的高潮事件「王都钟楼兵变」',
        );
        console.log('✅ T5 (A5) memory_backfeed 限定 character 防止事件详卡提前剧透 PASSED');
      } finally {
        s.close();
      }
    }

    // ==================== T6 (B1): 滑窗切换全方向全周期 0 缺口不变量 ====================
    {
      const checkSchedule = (label: string, totalTurns: number, switchAtParent: number, fromOpt: { minWindowTurns: number; batchSize: number }, toOpt: { minWindowTurns: number; batchSize: number }) => {
        const turns: TurnRecord[] = Array.from({ length: totalTurns + 1 }, (_, i) => ({
          id: `t_${i}`, parentId: i === 0 ? null : `t_${i - 1}`, turnIndex: i,
          proseVersion: 1, userInput: `u${i}`, actionIntent: null, proseText: `第${i}回正文`,
          directorSheet: null, options: [], guardrailAlerts: [], activatedLoreIds: [], metrics: {}, aftermathStatus: 'complete', createdAt: i,
        }));
        const volumes: Array<{ volumeIndex: number; fromTurnIndex: number; toTurnIndex: number; summaryText: string }> = [];
        for (let genTurn = 1; genTurn <= totalTurns; genTurn += 1) {
          const parentCount = genTurn - 1;
          const opt = parentCount >= switchAtParent ? toOpt : fromOpt;
          const parentLineage = turns.slice(0, genTurn);
          const part = computeMemoryPartition(parentLineage, opt);
          const effVols = filterL2VolumesBeforeWindow(volumes, part.windowTurns);
          const gapTurns = findUnarchivedGapTurns(parentLineage, effVols, part.windowTurns);

          const covered: number[] = [];
          for (const v of effVols) for (let k = v.fromTurnIndex; k <= v.toTurnIndex; k += 1) covered.push(k);
          for (const g of gapTurns) covered.push(g.turnIndex);
          for (const w of part.windowTurns) covered.push(w.turnIndex);
          covered.sort((a, b) => a - b);
          const expected = Array.from({ length: genTurn }, (_, k) => k);
          assert.deepEqual(covered, expected, `${label} @genTurn=${genTurn}: 覆盖不完整或存在重复`);

          if (gapTurns.length > 0) {
            const bridgeTxt = formatWindowBridgeSummary(gapTurns.map((turn) => ({ turn })), DEFAULT_GLOBAL_TEXT_RULES);
            assert(bridgeTxt.length > 0, 'T6: bridge summary 非空');
          }

          // 模拟本回结束 Pass 3 自动归档
          const afterLineage = turns.slice(0, genTurn + 1);
          const optAfter = genTurn >= switchAtParent ? toOpt : fromOpt;
          const partAfter = computeMemoryPartition(afterLineage, optAfter);
          const coveredUntil = volumes.reduce((mx, v) => Math.max(mx, v.toTurnIndex), -1);
          const slice = partAfter.getPendingArchiveSlice(coveredUntil);
          if (slice.length > 0) {
            volumes.push({
              volumeIndex: volumes.length + 1,
              fromTurnIndex: slice[0].turnIndex,
              toTurnIndex: slice[slice.length - 1].turnIndex,
              summaryText: 'vol',
            });
          }
        }
      };

      checkSchedule('6->12 => 8->16 @20', 27, 20, { minWindowTurns: 6, batchSize: 6 }, { minWindowTurns: 8, batchSize: 8 });
      checkSchedule('4->8 => 6->12 @14', 22, 14, { minWindowTurns: 4, batchSize: 4 }, { minWindowTurns: 6, batchSize: 6 });
      checkSchedule('6->12 => 4->8 @20', 25, 20, { minWindowTurns: 6, batchSize: 6 }, { minWindowTurns: 4, batchSize: 4 });
      checkSchedule('8->16 => 6->12 @20', 25, 20, { minWindowTurns: 8, batchSize: 8 }, { minWindowTurns: 6, batchSize: 6 });
      console.log('✅ T6 (B1) 4 组滑窗双向/非公倍数切档全程 0 缺口 0 重复不变量 PASSED');
    }

    // ==================== T7 (B2): 多区粘性回退 & 单区全域可见 ====================
    {
      const sticky = resolveStickyCurrentRegion({
        currentLocation: '郊外十里野亭',
        meta,
        allEntities: baseEntities,
        locationHistory: ['王都·金钟巷', '北境·雪原驿'],
        initialLocation: '王都·金钟巷',
      });
      assert.deepEqual(sticky, { region: '北境', stickyFallback: true }, 'T7: 应粘性回退到上一已登记大区「北境」');

      const singleRegion = resolveStickyCurrentRegion({
        currentLocation: '任意荒岛',
        meta: makeGenericMeta(false),
        allEntities: baseEntities.map((e) => ({ ...e, region: undefined })),
        locationHistory: [],
      });
      assert.deepEqual(singleRegion, { region: '', stickyFallback: false }, 'T7: 纯单区卡保持全域可见');
      console.log('✅ T7 (B2) 多区自由地名粘性回退 + 单区全域放行 PASSED');
    }

    // ==================== T8 (B3): 深谋导演输出归一化 + reconcileDeepDirectorCast 同源同步 + trigger 门槛拦阻 ====================
    {
      const dirtyBeats = normalizeDirectorBeats([
        'bad_string',
        { act: 1, goal: '正当交锋', tensionOrTwist: 123, characterAgendas: [null, ' 陆青：暗查 ', ''] },
        { act: 2, goal: '' },
      ]);
      assert.equal(dirtyBeats.length, 1);
      assert.deepEqual(dirtyBeats[0].characterAgendas, ['陆青：暗查']);
      assert.equal(clampDirectorTargetMinChars(999999, 1200, undefined), 6000);
      assert.equal(clampDirectorTargetMinChars(10, 1200, undefined), 1200);
      assert.deepEqual(normalizeStringArray([1, ' 注意防备 ', null, '']), ['注意防备']);

      const triggerHiddenEntity: WorldPackEntity = {
        id: 'ent_trigger_blocked_star',
        comment: 'L1-【角色】霜刃',
        category: 'character',
        entityScope: 'single',
        minPhase: 1,
        maxPhase: null,
        mvuNames: ['霜刃'],
        aliases: ['霜刃'],
        keywords: ['霜刃'],
        card: '霜刃摘要',
        content: '霜刃详卡：需经过 99 天才能解锁。',
        constant: false,
        activationPolicy: 'semantic',
        directoryVisibility: 'hidden',
        region: '北境',
        attachedLocations: [],
        priority: 85,
        triggers: { minElapsedDays: 99 },
      };
      const extendedEntities = [...baseEntities, triggerHiddenEntity];

      const normalizedCast = normalizeDeepDirectorPresentCharacters({
        rawList: ['沈砚', '星尘', '霜刃'],
        fallback: ['沈砚'],
        state: initState,
        currentRegion: '北境',
        meta,
        allEntities: extendedEntities,
      });
      assert.deepEqual(
        normalizedCast,
        ['沈砚', '星尘'],
        'T8: triggers 未满足的 hidden 角色「霜刃」必须被深谋导演在场名单拒绝，合规「星尘」保留',
      );

      const supp = reconcileDeepDirectorCast({
        compiled: {
          ageReport: { protagonistAge: 22, protagonistAppearanceNote: '', elapsedYears: 0, benchmarksText: '', childAgeText: '', generationPrompt: '' },
          overusedMotifs: [],
          activatedEntities: [],
          activatedEntityIds: [],
          entityDetailLevels: {},
          presentCharacterHints: ['沈砚'],
          cseLinkedNames: [],
          activeRelations: [],
          activeOpenLoops: [],
          dueOpenLoops: [],
          dueScheduledEvents: [],
          recalledMemories: [],
          fullProseByTurnId: new Map(),
          proseSnippetsByTurnId: new Map(),
          memoryMethod: 'none',
          memoryRerankMode: 'tiered_auto',
          queryRewriteMode: 'off',
          routerProvider: 'local_graph_fts',
          currentRegion: '北境',
          epistemicMatrixText: '',
          liveRosterText: '',
          liveEntitiesText: '（本轮无额外动态档案展开）',
          relationsText: '',
          openLoopsText: '',
          routingScores: {},
          routingMode: 'local_graph_fts',
          entityDiagnostics: [],
          memoryDiagnostics: [],
          latencyMs: 0,
        },
        directorSheet: {
          generatedBy: 'deep_director',
          sceneSummary: '深谋测试分镜',
          presentCharacters: ['沈砚', '星尘', '霜刃'],
          beats: dirtyBeats,
          skillDecision: { allowed: false, skillId: null, cost: 0 },
          freeSystemLines: [],
          antiComplianceNotes: [],
          safetyNails: [],
          handoffHook: '交权留钩',
          targetMinChars: 1200,
        },
        worldPack: wp,
        allEntities: extendedEntities,
        state: initState,
        meta,
      });
      assert.equal(supp.activatedEntityIds.includes('ent_shadow_star'), true, 'T8: 深谋引入合法阶段 hidden 角色不应拦截');
      assert.equal(supp.activatedEntityIds.includes('ent_trigger_blocked_star'), false, 'T8: 深谋引入 triggers 未满足角色必须被统一裁判拒绝');
      assert.equal(supp.liveEntitiesText.includes('星尘详卡正文'), true, 'T8: 应自动补齐档案卡');
      console.log('✅ T8 (B3) 深谋导演归一化 + hidden 合法入场同步与 trigger 门槛拦阻 PASSED');
    }

    // ==================== T9 (B4): Embedding 异维严拒混算 ====================
    {
      const a = new Float32Array(4096).fill(1);
      const b = new Float32Array(1024).fill(1);
      assert.equal(cosineSimilarity(a, b), 0, 'T9: 4096 vs 1024 必须严格返回 0');
      assert(Math.abs(cosineSimilarity(new Float32Array([1, 0]), new Float32Array([1, 0])) - 1) < 1e-6);
      console.log('✅ T9 (B4) Embedding 跨维安全守卫返回严格 0 PASSED');
    }

    // ==================== T10 (C1/D1): OpenLoops LRU 保活 & 本地 FTS 短名成语防误触 ====================
    {
      const events: import('../../src/shared/types.js').StoredDomainEvent[] = Array.from({ length: 85 }, (_, i) => ({
        id: `e_${i}`,
        turnId: `t_${i}`,
        seq: 1,
        enabled: true,
        source: 'chronicler',
        createdAt: i,
        payload: {
          type: 'OPEN_LOOP_UPSERTED',
          loopId: `loop_${i}`,
          kind: 'clue',
          title: `线索${i}`,
          detail: `详情${i}`,
          status: 'open',
        },
      }));
      events.push({
        id: 'e_upd',
        turnId: 't_90',
        seq: 1,
        enabled: true,
        source: 'chronicler',
        createdAt: 90,
        payload: {
          type: 'OPEN_LOOP_UPSERTED',
          loopId: 'loop_0',
          kind: 'clue',
          title: '线索0',
          detail: '最新推进线索0',
          status: 'progressed',
        },
      });
      const projected = projectWorldState(initState, events, meta);
      const top80 = projected.openLoops.filter((l) => l.status === 'open' || l.status === 'progressed').slice(-80);
      assert.equal(top80.some((l) => l.loopId === 'loop_0' && l.status === 'progressed'), true, 'T10: 最近更新的 loop_0 必须在 Top-80 内');

      const localRouter = new LocalGraphFtsRouterProvider();
      const idiomRes = await localRouter.routeEntities({
        querySurface: '夜空星尘散落，众人只是静静喝酒赏月。',
        userInputText: '抬头看了看天上的星尘，坐下喝茶。',
        sceneMap: {},
        entities: baseEntities,
        state: initState,
        worldPack: wp,
      });
      assert((idiomRes.entityScores['ent_shadow_star'] ?? 0) <= 0.9, 'T10: 未登场 hidden 短名无佐证时本地路由必须封顶 <= 0.9');

      const locHitRes = await localRouter.routeEntities({
        querySurface: '沈砚独自走进黑市暗桩寻访接头人。',
        userInputText: '前往黑市暗桩打探消息。',
        sceneMap: {},
        entities: baseEntities,
        state: initState,
        worldPack: wp,
      });
      assert((locHitRes.entityScores['ent_shadow_star'] ?? 0) >= 2.25, 'T10: 命中驻地/关键词仍正常高分唤醒');
      console.log('✅ T10 (C1/D1) OpenLoops LRU 尾移保活 + 本地路由 hidden 短名成语防误触 PASSED');
    }

    // ==================== T11: WorldPack Linter 全规则校验 & 真实 WorldPack 只读无错校验 ====================
    {
      const badMeta: WorldPackMeta = {
        ...meta,
        sceneChoicesByPhase: { '1': { testScene: { desc: 'x', entries: ['不存在的实体'] } } },
      };
      const badEntities: WorldPackEntity[] = [
        ...baseEntities,
        {
          id: 'bad_empty', comment: '空卡', category: 'institution', entityScope: 'single',
          minPhase: 1, maxPhase: null, mvuNames: [], aliases: [], keywords: [],
          card: '', content: '', canonArcHints: [], constant: false, activationPolicy: 'semantic',
          directoryVisibility: 'auto', region: '不存在大区', attachedLocations: [], priority: 10,
        },
        {
          id: 'bad_dup_char', comment: 'L1-【角色】重复陆青', category: 'character', entityScope: 'single',
          minPhase: 1, maxPhase: null, mvuNames: ['陆青'], aliases: [], keywords: [],
          card: 'c', content: 'c', canonArcHints: [], constant: false, activationPolicy: 'semantic',
          directoryVisibility: 'auto', region: '北境', attachedLocations: [], priority: 10,
        },
        {
          id: 'bad_hidden_short', comment: 'L1-【角色】白雪', category: 'character', entityScope: 'single',
          minPhase: 1, maxPhase: null, mvuNames: ['白雪'], aliases: [], keywords: [],
          card: 'c', content: 'c', canonArcHints: [], constant: false, activationPolicy: 'semantic',
          directoryVisibility: 'hidden', region: '北境', attachedLocations: [], priority: 10,
        },
      ];
      const badReport = lintWorldPack({
        meta: badMeta,
        initialState: initState,
        entities: badEntities,
        relations: [{ id: 'bad_rel', fromName: '沈砚', toName: '空气人', relationType: 'r', description: 'd', minPhase: 1, autoPull: false }],
        openings: [{ id: 'op_bad', title: '未配区开局', description: 'd', content: 'c', initialLocation: '火星基地' }],
      });
      assert.equal(badReport.ok, false);
      const errCodes = new Set(badReport.errors.map((e) => e.code));
      const warnCodes = new Set(badReport.warnings.map((w) => w.code));
      const infoCodes = new Set(badReport.infos.map((i) => i.code));
      assert(errCodes.has('EMPTY_ENTITY_TEXT'));
      assert(errCodes.has('DUPLICATE_CHAR_MVU_NAME'));
      assert(errCodes.has('UNKNOWN_REGION'));
      assert(errCodes.has('DANGLING_SCENE_ENTRY'));
      assert(warnCodes.has('NON_CHAR_MVU_NAMES'));
      assert(warnCodes.has('DANGLING_RELATION_NAME'));
      assert(warnCodes.has('OPENING_REGION_UNMATCHED'));
      assert(infoCodes.has('HIDDEN_SHORT_NAME_RISK'));

      // 只读校验真实《姜大人》WorldPack 必须 ok=true (0 error)
      const realWpPath = path.join(WORLDPACKS_DIR, 'jiang_daren.worldpack.sqlite');
      if (fs.existsSync(realWpPath)) {
        const realWp = new WorldPackStore(realWpPath);
        try {
          const realReport = lintWorldPack({
            meta: realWp.getMeta(),
            initialState: realWp.getInitialState(),
            entities: realWp.listEntities(),
            relations: realWp.listRelations(),
            openings: realWp.listOpenings(),
          });
          assert.equal(realReport.ok, true, 'T11: 真实 WorldPack 不得有 error');
        } finally {
          realWp.close();
        }
      }
      console.log('✅ T11 (WorldPack Linter) 全 8 条契约检查精准捕获 + 真实 WorldPack 0 error PASSED');
    }

    // ==================== T12 (v0.4.9 R2): user_edit 复活清墓碑/死亡 CSE 与墓碑防复活 ====================
    {
      const base = makeGenericState('北境·雪原驿');
      const died: StoredDomainEvent = {
        id: 'd_died', turnId: 't_die', seq: 1, enabled: true, source: 'chronicler', createdAt: 1,
        payload: { type: 'ENTITY_DIED', name: '陆青', tombstone: '陆青（断后坠崖）', cause: '断后坠崖' },
      };
      const revive: StoredDomainEvent = {
        id: 'd_revive', turnId: 't_revive', seq: 1, enabled: true, source: 'user_edit', createdAt: 2,
        payload: { type: 'ENTITY_UPDATED', name: '陆青', status: '活跃' },
      };

      const revived = projectWorldState(base, [died, revive], meta);
      assert.equal(revived.characters['陆青']?.status, '活跃', 'T12: 玩家手动复活必须放行');
      assert.equal(revived.tombstones.some((t) => t.includes('陆青')), false, 'T12: 复活必须清理墓碑');
      assert.equal(revived.characters['陆青'].cse.situational, '常态', 'T12: 复活必须重置死亡 CSE 情境');
      assert.equal(revived.characters['陆青'].delta, '暂无偏离', 'T12: 复活必须重置死亡偏离');
      const reviveHist = revived.characters['陆青'].cseHistory;
      assert.equal(reviveHist[reviveHist.length - 1]?.layer, 'situational', 'T12: 复活必须留下 CSE 证据链');
      assert.equal(reviveHist[reviveHist.length - 1]?.before, '已故（断后坠崖）');
      assert.equal(reviveHist[reviveHist.length - 1]?.after, '常态');

      const revivedAge = computeAgeReport(revived, meta.calendarConfig);
      const liveDir = buildLiveScopedDirectory({
        state: revived, meta, ageReport: revivedAge, allEntities: baseEntities, currentRegion: '北境',
      });
      assert.equal(liveDir.includes('[永久退场] 陆青'), false, 'T12: 复活后活体目录不得残留永久墓碑行');
      assert.equal(liveDir.includes('- 陆青'), true, 'T12: 复活后活体目录必须重新收录陆青');

      // 非人工编辑复活墓碑必须被彻底拦截
      const blocked = projectWorldState(base, [died, { ...revive, id: 'd_revive_ai', source: 'chronicler' }], meta);
      assert.equal(blocked.characters['陆青']?.status, '已故', 'T12: 非 user_edit 的 ENTITY_UPDATED 不得复活已故人物');
      assert(blocked.tombstones.some((t) => t.includes('陆青')), 'T12: 被拦截时墓碑必须保留');
      const blockedAge = computeAgeReport(blocked, meta.calendarConfig);
      const blockedDir = buildLiveScopedDirectory({
        state: blocked, meta, ageReport: blockedAge, allEntities: baseEntities, currentRegion: '北境',
      });
      assert(blockedDir.includes('[永久退场] 陆青'), 'T12: 已故人物必须继续留在永久墓碑簿');

      // 场景 B：初始墓碑（尚未建档人物）非人工创建/更新一律拦截，user_edit 放行并清墓碑
      const baseTomb = { ...makeGenericState(), tombstones: ['顾槐（失踪判定亡）'] };
      const createdByAi: StoredDomainEvent = {
        id: 'd_ai_create', turnId: 't_ai', seq: 1, enabled: true, source: 'chronicler', createdAt: 3,
        payload: { type: 'NPC_CREATED', name: '顾槐', tier: 'minor', role: '镖师', attitude: '审慎观望', delta: '初登场' },
      };
      assert.equal(
        projectWorldState(baseTomb, [createdByAi], meta).characters['顾槐'], undefined,
        'T12: 非人工 NPC_CREATED 不得复活墓碑人物',
      );
      const aiUpdate: StoredDomainEvent = {
        ...createdByAi, id: 'd_ai_update',
        payload: { type: 'ENTITY_UPDATED', name: '顾槐', status: '活跃' },
      };
      assert.equal(
        projectWorldState(baseTomb, [aiUpdate], meta).characters['顾槐'], undefined,
        'T12: 非人工 ENTITY_UPDATED 不得凭空复活墓碑人物',
      );

      const manualCreate = projectWorldState(
        baseTomb, [{ ...createdByAi, id: 'd_manual_create', source: 'user_edit' }], meta,
      );
      assert(manualCreate.characters['顾槐'], 'T12: user_edit NPC_CREATED 应允许复活建档');
      assert.equal(manualCreate.tombstones.includes('顾槐（失踪判定亡）'), false, 'T12: 人工建档必须同步清墓碑');
      const manualUpdate = projectWorldState(
        baseTomb,
        [{ ...createdByAi, id: 'd_manual_update', source: 'user_edit', payload: { type: 'ENTITY_UPDATED', name: '顾槐', status: '活跃' } }],
        meta,
      );
      assert(manualUpdate.characters['顾槐'], 'T12: user_edit ENTITY_UPDATED 应允许墓碑人物复活');
      assert.equal(manualUpdate.tombstones.length, 0, 'T12: 人工复活必须清空匹配墓碑');
      console.log('✅ T12 (R2) user_edit 复活清墓碑/死亡 CSE + 非人工复活墓碑全面拦截 PASSED');
    }

    // ==================== T13 (v0.4.9 R1): 长档 adaptive 快模型改写回归防线 ====================
    {
      const limit = getEngineConfig().retrieval.smallPoolDirectJevLimit;
      const probeText = '按她上次说的办，还有那封信';
      assert.equal(shouldTriggerAdaptiveRewrite(probeText, limit + 1, limit), true, 'T13: 大池代词回溯必须触发自适应改写');
      assert.equal(shouldTriggerAdaptiveRewrite(probeText, 0, limit), false, 'T13: 小池/零池必须 0ms 直通不触发改写');

      const s = new SaveStore(path.join(tmpDir, 't13.sqlite'));
      openStores.push(s);
      try {
        const { rootTurn } = s.initNewSave({
          id: 't13', title: 't13', worldPackId: meta.id, presetId: preset.id,
          openingId: 'op_1', openingProse: '序幕', initialState: initState,
        });
        const turns: TurnRecord[] = [s.getTurn(rootTurn.id)!];
        let parentId = rootTurn.id;
        // 实际落库 limit+1 条可召回记忆，末回留给 L1 滑窗排除
        const totalTurns = limit + 2;
        for (let i = 1; i <= totalTurns; i += 1) {
          const t = s.appendTurn({
            parentId, userInput: `追问旧事${i}`, actionIntent: null,
            proseText: `第${i}回原正文：沈砚翻检旧档，提起第${i}桩旧约与暗格线索。`,
            directorSheet: null, activatedLoreIds: [], metrics: {},
          });
          s.upsertFloorMemory({
            turnId: t.id, turnIndex: i, eraDate: '新历元年一月', elapsedDays: i, location: '北境·雪原驿',
            summary: `第${i}桩旧事：暗格旧约与线索${i}。`, presentEntities: ['沈砚', '陆青'],
            mentionedEntities: [], locations: ['雪原驿'], keyActions: [], exactQuotes: [],
            commitments: [], infoTransfers: [],
          });
          turns.push(t);
          parentId = t.id;
        }
        const head = turns[turns.length - 1];
        const rewriteSteps: TurnTraceStep[] = [];
        const trace = new TurnTrace((ev) => {
          if (ev.event === 'step') rewriteSteps.push(ev.data as TurnTraceStep);
        });
        const originalFetch = globalThis.fetch;
        globalThis.fetch = (async () => {
          throw new Error('offline-invariant-stub');
        }) as unknown as typeof globalThis.fetch;
        try {
          await runPass0Compiler({
            worldPack: wp, meta, saveStore: s, state: initState,
            lineageTurns: turns,
            actionIntent: { text: probeText },
            l1WindowTurnIds: new Set([head.id]),
            routerProviderOverride: 'local_graph_fts',
            queryRewriteModeOverride: 'adaptive',
            trace,
          });
        } finally {
          globalThis.fetch = originalFetch;
        }
        const rewriteTrace = rewriteSteps.find((st) => st.id === 'p0.rewrite');
        assert(rewriteTrace, 'T13: 长档必须产生 p0.rewrite 步骤');
        assert(
          rewriteTrace.summary?.includes('快模型') === true,
          `T13: 长档 adaptive 必须进入快模型改写分支（实际摘要：${rewriteTrace.summary}）`,
        );
        console.log('✅ T13 (R1) 长档 >36 记忆时 adaptive 快模型改写真实触发（回归防线） PASSED');
      } finally {
        s.close();
      }
    }

    // ==================== T14 (v0.4.9 R4): 后台场记整档空闲等待与中止 ====================
    {
      const queue = new AftermathQueueManager();
      await queue.waitForSaveIdle('t14_empty');

      let release: (() => void) | null = null;
      const gate = new Promise<void>((resolve) => { release = resolve; });
      let taskFinished = false;
      const job = queue.enqueue({
        saveId: 't14', turnId: 't14_non_head', proseVersion: 1,
        task: async () => { await gate; taskFinished = true; },
      });
      let idleResolved = false;
      const idle = queue.waitForSaveIdle('t14').then(() => { idleResolved = true; });
      await new Promise((r) => setTimeout(r, 25));
      assert.equal(idleResolved, false, 'T14: 非头回合在途场记收敛前 waitForSaveIdle 不得提前 resolve');
      assert.equal(taskFinished, false, 'T14: 挂起任务此时不应完成');
      release!();
      await job;
      await idle;
      assert.equal(taskFinished, true, 'T14: 释放后任务必须完成');
      assert.equal(idleResolved, true, 'T14: 全档收敛后 waitForSaveIdle 必须 resolve');

      // 等待途中客户端断流：立即以 AbortError 拒绝且不挂死
      let releaseAbort: (() => void) | null = null;
      const gateAbort = new Promise<void>((resolve) => { releaseAbort = resolve; });
      const abortJob = queue.enqueue({
        saveId: 't14_abort', turnId: 't14_turn2', proseVersion: 1,
        task: async () => { await gateAbort; },
      });
      const ctrl = new AbortController();
      const waiting = queue.waitForSaveIdle('t14_abort', ctrl.signal);
      await new Promise((r) => setTimeout(r, 10));
      ctrl.abort();
      await assert.rejects(
        waiting,
        (err: unknown) => err instanceof DOMException && err.name === 'AbortError',
        'T14: 等待途中中止必须拒绝 AbortError',
      );
      releaseAbort!();
      await abortJob;

      const preAborted = new AbortController();
      preAborted.abort();
      await assert.rejects(
        queue.waitForSaveIdle('t14_any', preAborted.signal),
        (err: unknown) => err instanceof DOMException && err.name === 'AbortError',
        'T14: 已中止信号必须立即拒绝',
      );
      console.log('✅ T14 (R4) waitForSaveIdle 整档串行收敛与 AbortSignal 即时中止 PASSED');
    }

    console.log('\n🎉 DreamForge v0.4.9 不变量与契约对抗套件（T1–T14）全部通过！');
    } finally {
      for (const st of openStores) {
        try { st.close(); } catch { /* already closed */ }
      }
    }
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    } catch { /* ignore Windows handle release delay */ }
  }
}

runTests().catch((err) => {
  console.error('❌ 不变量对抗测试失败：', err);
  process.exit(1);
});
