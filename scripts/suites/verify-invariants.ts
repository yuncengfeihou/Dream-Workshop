/**
 * DreamForge v0.4.8 上下文生命周期与世界包契约不变量对抗测试套件（零作品硬编码）
 * 覆盖 T1–T11：A1–A5、B1–B4、C1/C4/D1 与 WorldPack Linter
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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
  TurnRecord,
  WorldPackEntity,
  WorldPackMeta,
  WorldPackOpening,
  WorldPackRelation,
} from '../../src/shared/types.js';
import { lintWorldPack } from '../../src/shared/worldpack-linter.js';
import { WORLDPACKS_DIR } from '../../src/server/config.js';
import { SaveStore } from '../../src/server/db/save-store.js';
import { WorldPackStore } from '../../src/server/db/worldpack.js';
import { assembleCopilotPrompt } from '../../src/server/engine/copilot-context.js';
import {
  resolveStickyCurrentRegion,
  runPass0Compiler,
  supplementLiveEntitiesForPresentNames,
} from '../../src/server/engine/pass0-compiler.js';
import {
  clampDirectorTargetMinChars,
  normalizeDirectorBeats,
  normalizeStringArray,
} from '../../src/server/engine/pass1-director.js';
import { assemblePass2WriterPrompt } from '../../src/server/engine/pass2-writer.js';
import { buildL2SliceDigest } from '../../src/server/engine/pass3-aftermath.js';
import { projectWorldState } from '../../src/server/engine/state-projector.js';
import { cosineSimilarity } from '../../src/server/llm/embedding.js';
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

function seedWorldPack(fp: string, meta: WorldPackMeta, initState: LiveWorldState, entities: WorldPackEntity[], relations: WorldPackRelation[], openings: WorldPackOpening[]): WorldPackStore {
  const wp = new WorldPackStore(fp);
  wp.writeBundle({ meta, initialState: initState, entities, relations, openings });
  return wp;
}

async function runTests() {
  const tmpDir = createTempDir();
  try {
    console.log('🛡️ 启动 DreamForge v0.4.8 不变量与资产契约对抗测试（T1–T11）...\n');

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
          parentId: rootTurn.id, branchId: 'main', userInput: '试探提问', actionIntent: null,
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
        console.log('✅ T1 (A1) 清洗空正文规则 + 11字放行 + 历史空串安全占位 PASSED');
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
          parentId: rootTurn.id, branchId: 'main', userInput: '翻暗格', actionIntent: null,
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
        // 主分支 200 回全含 "玄铁密档"
        let mainParent = rootTurn.id;
        for (let i = 1; i <= 200; i += 1) {
          const t = s.appendTurn({
            parentId: mainParent, branchId: 'main', userInput: `主支${i}`, actionIntent: null,
            proseText: `第${i}回主分支正文：清点玄铁密档第${i}箱卷宗。`, directorSheet: null, activatedLoreIds: [], metrics: {},
          });
          mainParent = t.id;
          s.upsertFloorMemory({
            turnId: t.id, turnIndex: i, eraDate: '元年', elapsedDays: i, location: '北境',
            summary: `主支第${i}回玄铁密档记录。`, presentEntities: ['沈砚'],
            mentionedEntities: [], locations: [], keyActions: [], exactQuotes: [], commitments: [], infoTransfers: [],
          });
        }
        // 侧分支 B 从序幕分叉 20 回，仅第 1 回含 "玄铁密档"
        s.forkFromTurn(rootTurn.id, 'BranchB');
        let bParent = rootTurn.id;
        let bHead = rootTurn.id;
        for (let i = 1; i <= 20; i += 1) {
          const t = s.appendTurn({
            parentId: bParent, branchId: s.getMeta().activeBranchId, userInput: `侧支${i}`, actionIntent: null,
            proseText: i === 1 ? '侧分支第1回关键正文：陆青偷偷交来玄铁密档半枚铜钥。' : `侧支第${i}回普通赶路。`,
            directorSheet: null, activatedLoreIds: [], metrics: {},
          });
          bParent = t.id;
          bHead = t.id;
          s.upsertFloorMemory({
            turnId: t.id, turnIndex: i, eraDate: '元年', elapsedDays: i, location: '北境',
            summary: i === 1 ? '陆青交来玄铁密档铜钥。' : `侧支第${i}回赶路。`, presentEntities: ['沈砚'],
            mentionedEntities: [], locations: [], keyActions: [], exactQuotes: [], commitments: [], infoTransfers: [],
          });
        }
        const excludeRecent = new Set(s.getLineageTurnIds(bHead).slice(-6).map((x) => x.id));
        const p0Hits = s.searchLineageMemoriesBatch({
          targetTurnId: bHead,
          excludeRecentTurnIds: excludeRecent,
          queries: [{ queryText: '玄铁密档', ftsPriorityText: '玄铁密档', queryEmbedding: null, limit: 8 }],
          finalLimit: 8,
        });
        assert.equal(
          p0Hits.some((h) => h.record.turnIndex === 1 && h.record.summary.includes('铜钥')),
          true,
          'T3: Pass 0 searchLineageMemoriesBatch 必须召回当前分支第 1 回玄铁密档（不被 200 旁支挤出）',
        );
        const proseSearch = s.searchProse({ q: '玄铁密档', scope: 'lineage', limit: 30, targetTurnId: bHead });
        assert.equal(proseSearch.hits.length, 1, 'T3: searchProse(lineage) 命中当前分支 1 条');
        assert.equal(proseSearch.hits[0].turnIndex, 1);
        console.log('✅ T3 (A3) SQL CTE 血统前置 FTS 彻底消灭 200 旁支挤出假阴性 PASSED');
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
            parentId: turns[turns.length - 1].id, branchId: 'main', userInput: `行动${i}`, actionIntent: null,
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
          id: `t_${i}`, parentId: i === 0 ? null : `t_${i - 1}`, branchId: 'main', turnIndex: i,
          proseVersion: 1, userInput: `u${i}`, actionIntent: null, proseText: `第${i}回正文`,
          directorSheet: null, options: [], guardrailAlerts: [], activatedLoreIds: [], metrics: {}, createdAt: i,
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

    // ==================== T8 (B3): 深谋导演输出归一化 + 合法 hidden 补全档案 ====================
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

      const supp = supplementLiveEntitiesForPresentNames({
        presentList: ['沈砚', '星尘'],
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
        allEntities: baseEntities,
        state: initState,
        meta,
      });
      assert.equal(supp.activatedEntityIds.includes('ent_shadow_star'), true, 'T8: 深谋引入合法阶段 hidden 角色不应拦截');
      assert.equal(supp.liveEntitiesText.includes('星尘详卡正文'), true, 'T8: 应自动补齐档案卡');
      console.log('✅ T8 (B3) 深谋导演归一化 + hidden 合法入场补全档案 PASSED');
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

    console.log('\n🎉 DreamForge v0.4.8 不变量与契约对抗套件（T1–T11）全部通过！');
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
