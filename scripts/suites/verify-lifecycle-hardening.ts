/**
 * DreamForge v0.6.0 上下文生命周期原子化工程加固 · 零外网/零端口并发与负例对抗套件
 * 覆盖 H-1 至 H-12（NEW-1–5、P2-1–2、P3-1–7 全部 14 项问题闭环验证）：
 *   H-1 (NEW-1): 分叉期间不误杀原档在途 Pass 3（WAIT 非 CANCEL）
 *   H-2 (NEW-2a): 过期 expectedRevision 回滚触发 409 且绝不误杀在途 Pass 3
 *   H-3 (NEW-2b): 删除第 N 回仅中止 >=N 场记，保留并等待 <N 祖先场记完成
 *   H-4 (NEW-3): 受保护数值槽 allowChroniclerDecrease=false 拦阻 delta<0 与向下 setValue
 *   H-5 (P2-1 & P3-7): triggers/maxPhase/cross-region/tombstone 跨 7 处上下文入口 100% 拒绝
 *   H-6 (P3-3): Deep Cast 同步（summary→full 升级、移出清分、directedStances 重渲染、空回退与独角戏保留、长度钳制）
 *   H-7 (P2-2): domain_events.layer (0/1/2) 分层防重抽覆盖 user_edit，previewState 同步纳入 layer=2
 *   H-8 (P3-1): OPEN_LOOP_UPSERTED.title detail 兜底与畸形事件 droppedEvents 非静默 notice 上报
 *   H-9 (P3-2): L2 空/短摘要三层物理拒绝（CHECK/SaveStore/Pass3）+ rebuildL2VolumeById abort 后拦截
 *   H-10 (P3-6): switchOpening Turn-0 全清（事件/书签/Copilot/草稿）+ timelineRevision 递增
 *   H-11 (NEW-4 & NEW-5): Canonicalizer 仅限 character + cancelForTurn finally 闭环 + 原地编辑中止在途 Copilot
 *   H-12 (P3-4 & P3-5 & NEW-5b): /turns 返回 revision + reduceActiveSave 单调守卫 + uiState.ts 500 合并重试与续发
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  LiveWorldState,
  PipelineNotice,
  PresetDocument,
  TurnRecord,
  WorldPackEntity,
  WorldPackMeta,
  WorldPackOpening,
} from '../../src/shared/types.js';
import { createAppContext } from '../../src/server/index.js';
import { SaveStore } from '../../src/server/db/save-store.js';
import { WorldPackStore } from '../../src/server/db/worldpack.js';
import { AftermathQueueManager } from '../../src/server/engine/aftermath-queue.js';
import { assembleCopilotPrompt } from '../../src/server/engine/copilot-context.js';
import { buildSharedContextFrame } from '../../src/server/engine/context/context-frame.js';
import { reconcileDeepDirectorCast } from '../../src/server/engine/context/entity-renderer.js';
import { EntityCanonicalizer } from '../../src/server/engine/entity-canonicalizer.js';
import { SaveMutationCoordinator } from '../../src/server/engine/orchestrator.js';
import { runPass0Compiler } from '../../src/server/engine/pass0-compiler.js';
import { normalizeDeepDirectorPresentCharacters } from '../../src/server/engine/pass1-director.js';
import { assemblePass2WriterPrompt } from '../../src/server/engine/pass2-writer.js';
import {
  maybeCompressL2Volume,
  parseManualStateInstruction,
  rebuildL2VolumeById,
  runChroniclerAndOptions,
  runPass3Aftermath,
  sanitizeRawDomainEvent,
} from '../../src/server/engine/pass3-aftermath.js';
import { projectWorldState } from '../../src/server/engine/state-projector.js';
import { buildDefaultNativePreset, PresetEngine } from '../../src/server/preset/preset-engine.js';
import { createDefaultUiState } from '../../src/shared/ui-state.js';
import { reduceActiveSave } from '../../src/web/saveStateReducer.js';
import {
  __configureUiStateTimingsForTest,
  __resetUiStateForTest,
  getSaveUiStateCache,
  getUiStateCache,
  queueSaveUiStatePatch,
  queueUiStatePatch,
  setSaveUiStateCache,
  setUiStateCache,
} from '../../src/web/uiState.js';
import type { SaveDetailPayload, SaveTurnsPagePayload } from '../../src/web/api.js';

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function makeTempDirs() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'df-harden-'));
  const savesDir = path.join(root, 'saves');
  const worldPacksDir = path.join(root, 'worldpacks');
  const presetsDir = path.join(root, 'presets');
  const assetsDir = path.join(root, 'assets');
  const tmpDir = path.join(root, 'tmp');
  for (const d of [savesDir, worldPacksDir, presetsDir, assetsDir, tmpDir]) {
    fs.mkdirSync(d, { recursive: true });
  }
  return { root, savesDir, worldPacksDir, presetsDir, assetsDir, tmpDir };
}

function makeMeta(): WorldPackMeta {
  return {
    schemaVersion: 3,
    id: 'wp_harden_test',
    title: '生命周期加固通用世界',
    subtitle: '通用奇幻',
    author: 'HardeningTester',
    genre: '奇幻',
    workKind: 'original',
    protagonistName: '沈砚',
    companionName: '陆青',
    headerFormatHint: '〔日期 · 地点 · 天气〕',
    storyFramework: '通用全生命周期验证世界。',
    protagonistProfile: '沈砚，冷静干练的主角。',
    companionProfile: '陆青，核心同伴。',
    sandboxRules: '保持事件因果与时间线自洽。',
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
    narrativeGuidance: {
      antiComplianceDefault: '独立推动剧情',
      safetyNailsDefault: [],
      optionDimensions: ['探查'],
      scriptStateLabels: ['探索'],
    },
    phaseNames: { 1: '阶段一', 2: '阶段二' },
    sceneChoicesByPhase: {},
    guardrailRules: [],
    styleFingerprint: { targetMinChars: 1200, bannedClichés: [], actionRepeatBlacklist: [] },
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
        directedStances: {
          苏璃: { toward: '苏璃', stance: '暗中戒备其密信来意', visibility: 'private', updatedTurnId: 'root' },
        },
        cseHistory: [],
      },
      阿青: {
        tier: 'vip',
        role: '情报客',
        attitude: '中立',
        delta: '驻守茶坊',
        status: '活跃',
        location: '王都·茶坊',
        cse: { core: '消息灵通', adaptive: '利益为先', situational: '常态' },
        directedStances: {},
        cseHistory: [],
      },
      白羽: {
        tier: 'vip',
        role: '巡防校尉',
        attitude: '警惕',
        delta: '驻防北境',
        status: '活跃',
        location: '北境·雪营',
        cse: { core: '刚正不阿', adaptive: '远驻北疆', situational: '常态' },
        directedStances: {},
        cseHistory: [],
      },
      苏璃: {
        tier: 'vip',
        role: '暗线商贾',
        attitude: '合作',
        delta: '刚入王都',
        status: '活跃',
        location: '王都·西市',
        cse: { core: '长袖善舞', adaptive: '逐利而行', situational: '试探中' },
        directedStances: {},
        cseHistory: [],
      },
      墓碑旧人: {
        tier: 'minor',
        role: '旧友',
        attitude: '已故',
        delta: '早逝',
        status: '已故',
        location: '王都',
        cse: { core: '温和', adaptive: '已故', situational: '已故' },
        directedStances: {},
        cseHistory: [],
      },
    },
    tombstones: ['墓碑旧人（旧案遇害）'],
    buckets: { plot: {} },
    worldEntities: {},
    modules: {},
    directiveStates: {},
    openLoops: [],
    historyDeviations: [],
    epistemicFacts: [],
  };
}

function makeEntities(): WorldPackEntity[] {
  return [
    {
      id: 'ent_luqing',
      comment: 'L1-【角色】陆青',
      category: 'character',
      entityScope: 'single',
      minPhase: 1,
      maxPhase: null,
      mvuNames: ['陆青'],
      aliases: ['陆青'],
      keywords: ['陆青', '同伴'],
      card: '陆青，核心同伴，现居王都。',
      content: '陆青详卡正文：长期配合调查。',
      constant: false,
      activationPolicy: 'semantic',
      directoryVisibility: 'always',
      region: '王都',
      attachedLocations: [],
      priority: 100,
    },
    {
      id: 'ent_suli',
      comment: 'L1-【角色】苏璃',
      category: 'character',
      entityScope: 'single',
      minPhase: 1,
      maxPhase: null,
      mvuNames: ['苏璃'],
      aliases: ['苏璃'],
      keywords: ['苏璃', '暗线'],
      card: '苏璃，西市暗线商贾。',
      content: '苏璃详卡正文：掌握西市商路暗账。',
      constant: false,
      activationPolicy: 'semantic',
      directoryVisibility: 'auto',
      region: '王都',
      attachedLocations: [],
      priority: 80,
    },
    {
      id: 'ent_hidden_unmet',
      comment: 'L1-【角色】幽影密探',
      category: 'character',
      entityScope: 'single',
      minPhase: 1,
      maxPhase: null,
      mvuNames: ['幽影密探'],
      aliases: ['幽影密探'],
      keywords: ['幽影密探'],
      card: '幽影密探摘要（99天后才触发）。',
      content: '幽影密探详卡_TRIGGER_UNMET',
      constant: false,
      activationPolicy: 'semantic',
      directoryVisibility: 'hidden',
      region: '王都',
      attachedLocations: [],
      priority: 75,
      triggers: { minElapsedDays: 99 },
    },
    {
      id: 'ent_const_expired',
      comment: 'L0-【常驻过时设定】旧阶段法令',
      category: 'rule',
      entityScope: 'group',
      minPhase: 1,
      maxPhase: 1,
      mvuNames: [],
      aliases: [],
      keywords: ['旧阶段法令'],
      card: '第一阶段临时法令',
      content: 'EXPIRED_CONSTANT_MAXPHASE1_CONTENT',
      constant: true,
      activationPolicy: 'always',
      directoryVisibility: 'hidden',
      region: '通用',
      attachedLocations: [],
      priority: 95,
    },
    {
      id: 'ent_always_expired',
      comment: 'L1-【角色】旧部老周',
      category: 'character',
      entityScope: 'single',
      minPhase: 1,
      maxPhase: 1,
      mvuNames: ['旧部老周'],
      aliases: ['旧部老周'],
      keywords: ['旧部老周'],
      card: '第一阶段老周（阶段2应退场）。',
      content: 'EXPIRED_ALWAYS_CHAR_CONTENT',
      constant: false,
      activationPolicy: 'semantic',
      directoryVisibility: 'always',
      region: '王都',
      attachedLocations: [],
      priority: 70,
    },
    {
      id: 'ent_remote',
      comment: 'L1-【角色】白羽',
      category: 'character',
      entityScope: 'single',
      minPhase: 1,
      maxPhase: null,
      mvuNames: ['白羽'],
      aliases: ['白羽'],
      keywords: ['白羽', '雪营'],
      card: '白羽，北境校尉。',
      content: 'REMOTE_REGION_NORTH_BEIYU',
      constant: false,
      activationPolicy: 'semantic',
      directoryVisibility: 'auto',
      region: '北境',
      attachedLocations: [],
      priority: 70,
    },
    {
      id: 'ent_dead',
      comment: 'L1-【角色】墓碑旧人',
      category: 'character',
      entityScope: 'single',
      minPhase: 1,
      maxPhase: null,
      mvuNames: ['墓碑旧人'],
      aliases: ['墓碑旧人'],
      keywords: ['墓碑旧人'],
      card: '已故角色。',
      content: 'DEAD_TOMBSTONE_CHAR',
      constant: false,
      activationPolicy: 'semantic',
      directoryVisibility: 'auto',
      region: '王都',
      attachedLocations: [],
      priority: 60,
    },
    {
      id: 'ent_place_collision',
      comment: 'L1-【地点】城南茶坊',
      category: 'scene_geo',
      entityScope: 'single',
      minPhase: 1,
      maxPhase: null,
      mvuNames: [],
      aliases: ['阿青'], // 故意与角色「阿青」重名，验证 NEW-4 非角色不得污染人名归一化
      keywords: ['城南茶坊', '阿青'],
      card: '茶坊外号叫阿青。',
      content: '城南茶坊详卡：民间俗称阿青茶铺。',
      constant: false,
      activationPolicy: 'semantic',
      directoryVisibility: 'auto',
      region: '王都',
      attachedLocations: [],
      priority: 50,
    },
  ];
}

function makeOpenings(): WorldPackOpening[] {
  return [
    {
      id: 'op_1',
      title: '东街初晤',
      description: '开篇一',
      content: '〔新历元年一月初一 · 王都·东街 · 晴〕晨钟初响，沈砚推开卷房木门。',
      initialLocation: '王都·东街',
    },
    {
      id: 'op_2',
      title: '西市夜雨',
      description: '开篇二',
      content: '〔新历元年一月初一 · 王都·西市 · 雨〕细雨敲檐，沈砚立于长廊。',
      initialLocation: '王都·西市',
    },
  ];
}

function dummyMetrics() {
  return {
    directorMode: 'turbo' as const,
    pass0JevMs: 1,
    pass1DirectorMs: 0,
    pass2WriterMs: 5,
    pass2FirstTokenMs: 2,
    writerInputTokens: 100,
    writerCacheReadTokens: 0,
    writerCacheCreateTokens: 0,
    writerOutputTokens: 50,
    proseChars: 40,
    activatedLoreCount: 0,
    recalledMemoryCount: 0,
    activeOpenLoopsCount: 0,
    totalTurnMs: 10,
  };
}

function createDeferred<T = void>() {
  let resolve!: (val: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function seedSaveWithTurns(params: {
  savesDir: string;
  saveId: string;
  meta: WorldPackMeta;
  presetId: string;
  opening: WorldPackOpening;
  initState: LiveWorldState;
  turnsCount: number;
}): Promise<{ storePath: string; rootTurn: TurnRecord; turns: TurnRecord[] }> {
  const storePath = path.join(params.savesDir, `${params.saveId}.sqlite`);
  const store = new SaveStore(storePath);
  const { rootTurn } = store.initNewSave({
    id: params.saveId,
    title: `测试档_${params.saveId}`,
    worldPackId: params.meta.id,
    presetId: params.presetId,
    openingId: params.opening.id,
    openingProse: params.opening.content,
    initialState: params.initState,
  });
  const turns: TurnRecord[] = [rootTurn];
  let parentId = rootTurn.id;
  for (let i = 1; i <= params.turnsCount; i += 1) {
    const t = store.appendTurn({
      parentId,
      userInput: `第 ${i} 回玩家行动`,
      actionIntent: null,
      proseText: `第 ${i} 回小说正文内容足够完整。`,
      directorSheet: null,
      activatedLoreIds: [],
      metrics: dummyMetrics(),
    });
    turns.push(t);
    parentId = t.id;
  }
  store.close();
  return { storePath, rootTurn, turns };
}

function markTurnCompleteDirectly(storePath: string, turn: TurnRecord, note: string) {
  const s = new SaveStore(storePath);
  try {
    s.commitTurnAftermathAtomic({
      turnId: turn.id,
      expectedProseVersion: turn.proseVersion,
      replaceExisting: false,
      events: [
        {
          source: 'chronicler',
          payload: { type: 'METER_CHANGED', meterKey: 'focus', delta: 1, reason: note },
        },
      ],
      options: [],
      guardrailAlerts: [],
      floorMemory: {
        turnId: turn.id,
        turnIndex: turn.turnIndex,
        eraDate: '新历元年一月',
        elapsedDays: turn.turnIndex,
        location: '王都·东街',
        summary: `Turn ${turn.turnIndex} ${note}`,
        presentEntities: ['沈砚'],
        mentionedEntities: [],
        locations: ['王都·东街'],
        keyActions: [],
        exactQuotes: [],
        commitments: [],
        infoTransfers: [],
        notableDetails: [],
      },
    });
  } finally {
    s.close();
  }
}

async function main() {
  console.log('🛡️ 启动 DreamForge v0.6.0 上下文生命周期原子化工程加固对抗测试 (H-1–H-12)...\n');
  const dirs = makeTempDirs();
  const wpMeta = makeMeta();
  const initState = makeInitialState();
  const entities = makeEntities();
  const openings = makeOpenings();

  const wpPath = path.join(dirs.worldPacksDir, `${wpMeta.id}.worldpack.sqlite`);
  const wp = new WorldPackStore(wpPath);
  wp.writeBundle({
    meta: wpMeta,
    initialState: initState,
    entities,
    relations: [
      {
        id: 'rel_lu_su',
        fromName: '陆青',
        toName: '苏璃',
        relationType: '戒备',
        description: '暗中试探对方虚实',
        minPhase: 1,
        autoPull: true,
      },
    ],
    openings,
  });

  const presetEngine = new PresetEngine(dirs.presetsDir);
  const preset = presetEngine.ensureDefaultPreset();

  const queue = new AftermathQueueManager();
  const coordinator = new SaveMutationCoordinator();
  const ctx = createAppContext({
    savesDir: dirs.savesDir,
    worldPacksDir: dirs.worldPacksDir,
    presetsDir: dirs.presetsDir,
    assetsDir: dirs.assetsDir,
    tmpDir: dirs.tmpDir,
    aftermathQueue: queue,
    coordinator,
    skipProcessHooks: true,
  });

  const originalFetch = globalThis.fetch;

  try {
    // ==================== H-1 (NEW-1): 分叉不误杀原档在途 Pass 3 ====================
    {
      const saveId = 'sv_h1';
      const { storePath, turns } = await seedSaveWithTurns({
        savesDir: dirs.savesDir,
        saveId,
        meta: wpMeta,
        presetId: preset.id,
        opening: openings[0],
        initState,
        turnsCount: 1,
      });
      const t1 = turns[1];
      const gate = createDeferred<void>();
      let wasAborted = false;

      const jobPromise = queue.enqueue({
        saveId,
        turnId: t1.id,
        turnIndex: t1.turnIndex,
        proseVersion: t1.proseVersion,
        task: async (signal) => {
          signal.addEventListener('abort', () => {
            wasAborted = true;
          });
          await gate.promise;
          if (signal.aborted) return { aborted: true };
          markTurnCompleteDirectly(storePath, t1, 'H1正常落盘');
          return undefined;
        },
      });

      const forkPromise = ctx.app.request(`/api/saves/${saveId}/fork`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ turnId: t1.id, title: 'H1平行分叉' }),
      });

      await sleep(30);
      assert.equal(wasAborted, false, 'H-1: POST /fork 绝对不得中止原档在途 Pass 3');
      gate.resolve();
      const [forkRes] = await Promise.all([forkPromise, jobPromise]);
      assert.equal(forkRes.status, 200, 'H-1: POST /fork 必须成功返回 200');
      const forkJson = (await forkRes.json()) as { newSaveId: string };

      const srcCheck = new SaveStore(storePath);
      const forkCheck = new SaveStore(path.join(dirs.savesDir, `${forkJson.newSaveId}.sqlite`));
      try {
        assert.equal(srcCheck.getTurn(t1.id)?.aftermathStatus, 'complete', 'H-1: 原档在途 Pass 3 必须完整落盘为 complete');
        assert.equal(forkCheck.getTurn(t1.id)?.aftermathStatus, 'complete', 'H-1: waitForSaveIdle 后克隆的分叉档也必须为 complete');
        assert.deepEqual(srcCheck.checkForeignKeys(), []);
        assert.deepEqual(forkCheck.checkForeignKeys(), []);
      } finally {
        srcCheck.close();
        forkCheck.close();
      }
      console.log('✅ H-1 (NEW-1) 分叉不误杀原档在途 Pass 3 & 双方完整落盘 PASSED');
    }

    // ==================== H-2 (NEW-2a): 过期 expectedRevision 回滚触发 409 且绝不误杀在途 Pass 3 ====================
    {
      const saveId = 'sv_h2';
      const { storePath, turns } = await seedSaveWithTurns({
        savesDir: dirs.savesDir,
        saveId,
        meta: wpMeta,
        presetId: preset.id,
        opening: openings[0],
        initState,
        turnsCount: 1,
      });
      const t1 = turns[1];
      const gate = createDeferred<void>();
      let wasAborted = false;

      const jobPromise = queue.enqueue({
        saveId,
        turnId: t1.id,
        turnIndex: t1.turnIndex,
        proseVersion: t1.proseVersion,
        task: async (signal) => {
          signal.addEventListener('abort', () => {
            wasAborted = true;
          });
          await gate.promise;
          if (signal.aborted) return { aborted: true };
          markTurnCompleteDirectly(storePath, t1, 'H2正常落盘');
          return undefined;
        },
      });

      const delRes = await ctx.app.request(`/api/saves/${saveId}/turns/${t1.id}`, {
        method: 'DELETE',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ expectedRevision: 9999 }),
      });
      assert.equal(delRes.status, 409, 'H-2: 过期 expectedRevision 必须返回 409');
      const delErr = (await delRes.json()) as { code?: string };
      assert.equal(delErr.code, 'REVISION_CONFLICT');
      assert.equal(wasAborted, false, 'H-2: 校验失败前严禁误杀在途 Pass 3');

      gate.resolve();
      await jobPromise;
      const checkStore = new SaveStore(storePath);
      try {
        assert.equal(checkStore.getTurn(t1.id)?.aftermathStatus, 'complete', 'H-2: 409 后在途 Pass 3 仍须完整落盘');
        assert.deepEqual(checkStore.checkForeignKeys(), []);
      } finally {
        checkStore.close();
      }
      console.log('✅ H-2 (NEW-2a) 过期 Revision 删除返回 409 且绝不误杀在途 Pass 3 PASSED');
    }

    // ==================== H-3 (NEW-2b): 删除第 N 回仅中止 >=N，等待并保留 <N 祖先场记 ====================
    {
      const saveId = 'sv_h3';
      const { storePath, turns } = await seedSaveWithTurns({
        savesDir: dirs.savesDir,
        saveId,
        meta: wpMeta,
        presetId: preset.id,
        opening: openings[0],
        initState,
        turnsCount: 2,
      });
      const t1 = turns[1];
      const t2 = turns[2];
      const t1Gate = createDeferred<void>();
      let t1Aborted = false;
      let t2TaskStarted = false;

      const t1Job = queue.enqueue({
        saveId,
        turnId: t1.id,
        turnIndex: t1.turnIndex,
        proseVersion: t1.proseVersion,
        task: async (signal) => {
          signal.addEventListener('abort', () => {
            t1Aborted = true;
          });
          await t1Gate.promise;
          if (signal.aborted) return { aborted: true };
          markTurnCompleteDirectly(storePath, t1, 'H3祖先正常收敛');
          return undefined;
        },
      });
      const t2Job = queue.enqueue({
        saveId,
        turnId: t2.id,
        turnIndex: t2.turnIndex,
        proseVersion: t2.proseVersion,
        task: async () => {
          t2TaskStarted = true;
          await sleep(200);
          return undefined;
        },
      });

      const metaBefore = new SaveStore(storePath);
      const rev = metaBefore.getMeta().timelineRevision;
      metaBefore.close();

      let delFinished = false;
      const delPromise = Promise.resolve(
        ctx.app.request(`/api/saves/${saveId}/turns/${t2.id}`, {
          method: 'DELETE',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ expectedRevision: rev }),
        }),
      ).then((r) => {
        delFinished = true;
        return r;
      });

      await sleep(30);
      assert.equal(t1Aborted, false, 'H-3: 删除 Turn 2 不得中止 Turn 1 祖先场记');
      assert.equal(delFinished, false, 'H-3: 删除 Turn 2 期间须等待 Turn 1 祖先场记收敛后才截断');
      t1Gate.resolve();
      const [delRes] = await Promise.all([delPromise, t1Job, t2Job]);
      assert.equal(delRes.status, 200);
      assert.equal(t2TaskStarted, false, 'H-3: 排队中的 Turn >= N 场记在开跑前即被取消跳过');
      assert.equal(queue.hasActiveJobForTurn(saveId, t2.id), false, 'H-3: 被取消的排队任务退出后必须从 activeByTurn 清除');

      const checkStore = new SaveStore(storePath);
      try {
        assert.equal(checkStore.getTurn(t1.id)?.aftermathStatus, 'complete', 'H-3: 祖先 Turn 1 必须保持 complete');
        assert.equal(checkStore.getTurn(t2.id), null, 'H-3: Turn 2 已被物理删除');
        assert.deepEqual(checkStore.checkForeignKeys(), []);
      } finally {
        checkStore.close();
      }
      console.log('✅ H-3 (NEW-2b) 物理删除仅中止 >=N 并等待保护 <N 祖先场记 PASSED');
    }

    // ==================== H-4 (NEW-3): allowChroniclerDecrease=false 拦截 delta<0 与向下 setValue ====================
    {
      const chronRes = await runChroniclerAndOptions({
        meta: wpMeta,
        preset,
        presetEngine,
        state: initState,
        actionIntent: { text: '试探商行行情', directorMode: 'turbo' },
        directorSheet: {
          generatedBy: 'turbo_deterministic',
          sceneSummary: 'test',
          presentCharacters: ['沈砚'],
          beats: [{ act: 1, goal: 'g', tensionOrTwist: 't', characterAgendas: [] }],
          skillDecision: { allowed: false, skillId: null, cost: 0 },
          antiComplianceNotes: [],
          safetyNails: [],
          handoffHook: 'h',
          targetMinChars: 1200,
        },
        proseText: '沈砚在东街铺面查看账目，未耗费任何积分。',
        presentHints: ['沈砚'],
        recentArcTags: [],
        enableOptions: false,
        currentMeters: { points: 10, focus: 80 },
        deps: {
          callAnthropicJson: (async () => ({
            data: {
              floorMemory: { summary: '沈砚查看账目，场记企图非法篡改受保护积分。' },
              events: [
                { type: 'METER_CHANGED', meterKey: 'points', delta: -5, reason: '非法扣分' },
                { type: 'METER_CHANGED', meterKey: 'points', delta: 0, setValue: 0, reason: 'setValue绕过攻击' },
                { type: 'METER_CHANGED', meterKey: 'points', delta: 0, setValue: 15, reason: '合法上调' },
              ],
            },
            usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheCreateTokens: 0 },
            latencyMs: 1,
          })) as never,
        },
      });
      const mEvents = chronRes.events.filter((e) => e.type === 'METER_CHANGED');
      assert.equal(mEvents[0].type === 'METER_CHANGED' && mEvents[0].delta, 0, 'H-4: delta<0 必须归零');
      assert.equal(
        mEvents[1].type === 'METER_CHANGED' && mEvents[1].setValue,
        undefined,
        'H-4: Pass 3 必须剥除低于当前值的 setValue',
      );
      assert.equal(
        mEvents[2].type === 'METER_CHANGED' && mEvents[2].setValue,
        15,
        'H-4: 合法上调 setValue 允许放行',
      );

      const projectedByChron = projectWorldState(
        initState,
        [
          {
            id: 'e_chron_drop',
            turnId: 't1',
            layer: 1,
            seq: 1,
            source: 'chronicler',
            enabled: true,
            payload: { type: 'METER_CHANGED', meterKey: 'points', delta: 0, setValue: 2, reason: '绕过测试' },
            createdAt: 1,
          },
        ],
        wpMeta,
      );
      assert.equal(projectedByChron.protagonist.meters.points, 10, 'H-4: 投影器必须硬钳制 chronicler 向下 setValue');

      const projectedBySys = projectWorldState(
        initState,
        [
          {
            id: 'e_sys_drop',
            turnId: 't1',
            layer: 0,
            seq: 1,
            source: 'system_rule',
            enabled: true,
            payload: { type: 'METER_CHANGED', meterKey: 'points', delta: 0, setValue: 2, reason: '系统扣除' },
            createdAt: 1,
          },
        ],
        wpMeta,
      );
      assert.equal(projectedBySys.protagonist.meters.points, 2, 'H-4: system_rule/user_edit 不受限制');
      console.log('✅ H-4 (NEW-3) 受保护数值槽 Pass 3 + state-projector 双层防线 PASSED');
    }

    // ==================== H-5 (P2-1 & P3-7): 7 处上下文入口 100% 拒绝非法实体 ====================
    {
      const saveId = 'sv_h5';
      const phase2State: LiveWorldState = {
        ...initState,
        world: { ...initState.world, phase: 2, phaseName: '阶段二', elapsedDays: 2 },
      };
      const { storePath, turns } = await seedSaveWithTurns({
        savesDir: dirs.savesDir,
        saveId,
        meta: wpMeta,
        presetId: preset.id,
        opening: openings[0],
        initState: phase2State,
        turnsCount: 1,
      });
      const t1 = turns[1];
      const store = new SaveStore(storePath);
      try {
        // 先在 Turn 1 记忆中故意写入未满足 trigger / 跨区 / 已故 / 过时角色，校验 prevPresentEntities 续场不漏放
        store.commitTurnAftermathAtomic({
          turnId: t1.id,
          expectedProseVersion: t1.proseVersion,
          replaceExisting: false,
          events: [],
          options: [],
          guardrailAlerts: [],
          floorMemory: {
            turnId: t1.id,
            turnIndex: t1.turnIndex,
            eraDate: '新历元年一月',
            elapsedDays: 2,
            location: '王都·东街',
            summary: '此前有人提过幽影密探、白羽、墓碑旧人与旧部老周。',
            presentEntities: ['沈砚', '陆青', '幽影密探', '白羽', '墓碑旧人', '旧部老周'],
            mentionedEntities: [],
            locations: ['王都·东街'],
            keyActions: [],
            exactQuotes: [],
            commitments: [],
            infoTransfers: [],
            notableDetails: [],
          },
        });
        const lineage = store.getLineageTurns(t1.id);

        // 入口 1/2/3：Pass 0（eligible + prevPresent + always cue）
        const compiled = await runPass0Compiler({
          worldPack: wp,
          meta: wpMeta,
          saveStore: store,
          state: phase2State,
          lineageTurns: lineage,
          actionIntent: { text: '幽影密探 旧部老周 墓碑旧人 旧阶段法令', directorMode: 'turbo' },
          l1WindowTurnIds: new Set(lineage.map((t) => t.id)),
        });
        assert.equal(compiled.presentCharacterHints.includes('幽影密探'), false, 'H-5 Pass0: 拒绝未解锁 triggers hidden');
        assert.equal(compiled.presentCharacterHints.includes('白羽'), false, 'H-5 Pass0: 拒绝跨大区 prevPresent');
        assert.equal(compiled.presentCharacterHints.includes('墓碑旧人'), false, 'H-5 Pass0: 拒绝墓碑角色');
        assert.equal(compiled.presentCharacterHints.includes('旧部老周'), false, 'H-5 Pass0: 拒绝 maxPhase 已过期 always 角色');
        assert.equal(compiled.activatedEntityIds.includes('ent_hidden_unmet'), false);
        assert.equal(compiled.activatedEntityIds.includes('ent_const_expired'), false);
        assert.equal(compiled.activatedEntityIds.includes('ent_always_expired'), false);

        // 入口 4：Pass 1 Deep normalizeDeepDirectorPresentCharacters
        const deepCast = normalizeDeepDirectorPresentCharacters({
          rawList: ['沈砚', '陆青', '幽影密探', '白羽', '墓碑旧人', '旧部老周'],
          fallback: ['沈砚'],
          state: phase2State,
          currentRegion: '王都',
          meta: wpMeta,
          allEntities: entities,
        });
        assert.deepEqual(deepCast, ['沈砚', '陆青'], 'H-5 Pass1 Deep: 必须全量剔除 4 类非法在场角色');

        // 入口 5：Deep Cast Sync (reconcileDeepDirectorCast)
        const synced = reconcileDeepDirectorCast({
          compiled,
          directorSheet: {
            generatedBy: 'deep_director',
            sceneSummary: 's',
            presentCharacters: ['沈砚', '幽影密探', '白羽', '墓碑旧人', '旧部老周'],
            beats: [{ act: 1, goal: 'g', tensionOrTwist: 't', characterAgendas: [] }],
            skillDecision: { allowed: false, skillId: null, cost: 0 },
            antiComplianceNotes: [],
            safetyNails: [],
            handoffHook: 'h',
            targetMinChars: 1200,
          },
          worldPack: wp,
          allEntities: entities,
          state: phase2State,
          meta: wpMeta,
        });
        assert.equal(synced.activatedEntityIds.includes('ent_hidden_unmet'), false, 'H-5 DeepSync: 拒绝 unmet trigger');
        assert.equal(synced.activatedEntityIds.includes('ent_remote'), false, 'H-5 DeepSync: 拒绝跨大区');
        assert.equal(synced.activatedEntityIds.includes('ent_dead'), false, 'H-5 DeepSync: 拒绝已故墓碑');
        assert.equal(synced.activatedEntityIds.includes('ent_always_expired'), false, 'H-5 DeepSync: 拒绝超 maxPhase');

        // 入口 6：Pass 2 constantEntities（阶段2不得泄露 maxPhase=1 常驻设定）
        const frameNormal = buildSharedContextFrame({ saveStore: store, worldPack: wp, targetTurnId: t1.id });
        const p2 = assemblePass2WriterPrompt({
          meta: wpMeta,
          constantEntities: frameNormal.constantEntities,
          preset,
          presetEngine,
          state: phase2State,
          l2Volumes: [],
          windowTurns: frameNormal.windowTurns,
          gapBridgeTurns: [],
          compiled: synced,
          directorSheet: {
            generatedBy: 'turbo_deterministic',
            sceneSummary: 's',
            presentCharacters: ['沈砚'],
            beats: [{ act: 1, goal: 'g', tensionOrTwist: 't', characterAgendas: [] }],
            skillDecision: { allowed: false, skillId: null, cost: 0 },
            antiComplianceNotes: [],
            safetyNails: [],
            handoffHook: 'h',
            targetMinChars: 1200,
          },
          actionIntent: { text: '推进', directorMode: 'turbo' },
        });
        assert.equal(
          p2.systemBlocks[0].text.includes('EXPIRED_CONSTANT_MAXPHASE1_CONTENT'),
          false,
          'H-5 Pass2: 超 maxPhase 常驻实体绝不得进入 L0 静区',
        );

        // 入口 7：Copilot constantEntities（关闭天眼时同样拦阻；开启天眼时才放行）
        const copNormal = assembleCopilotPrompt({
          meta: wpMeta,
          constantEntities: frameNormal.constantEntities,
          state: phase2State,
          l2Volumes: [],
          windowTurns: frameNormal.windowTurns,
          gapBridgeTurns: [],
          compiled: synced,
          history: [],
          question: '旧阶段法令是什么？',
          unlockHiddenLore: false,
        });
        assert.equal(
          copNormal.systemBlocks[0].text.includes('EXPIRED_CONSTANT_MAXPHASE1_CONTENT'),
          false,
          'H-5 Copilot(常规): 超 maxPhase 常驻实体绝不得注入',
        );
        const frameEye = buildSharedContextFrame({
          saveStore: store,
          worldPack: wp,
          targetTurnId: t1.id,
          unlockHiddenLore: true,
        });
        const copEye = assembleCopilotPrompt({
          meta: wpMeta,
          constantEntities: frameEye.constantEntities,
          state: phase2State,
          l2Volumes: [],
          windowTurns: frameEye.windowTurns,
          gapBridgeTurns: [],
          compiled: synced,
          history: [],
          question: '考据旧阶段法令',
          unlockHiddenLore: true,
        });
        assert.equal(
          copEye.systemBlocks[0].text.includes('EXPIRED_CONSTANT_MAXPHASE1_CONTENT'),
          true,
          'H-5 Copilot(天眼): unlockHiddenLore=true 时按设计放行',
        );
      } finally {
        store.close();
      }
      console.log('✅ H-5 (P2-1 & P3-7) 7 处上下文入口实体准入 100% 一致拒斥 PASSED');
    }

    // ==================== H-6 (P3-3): Deep Cast 同步、空回退/独角戏与长度钳制 ====================
    {
      // 1. 先判空再补主角：空数组 / 全无效名字必须回退 fallback；合法单人 ["沈砚"] 必须保留
      const fallback = normalizeDeepDirectorPresentCharacters({
        rawList: [],
        fallback: ['沈砚', '陆青'],
        state: initState,
        currentRegion: '王都',
        meta: wpMeta,
        allEntities: entities,
      });
      assert.deepEqual(fallback, ['沈砚', '陆青'], 'H-6: 空 cast 必须回退 P0 presentCharacterHints');

      const allInvalidFallback = normalizeDeepDirectorPresentCharacters({
        rawList: ['幽影密探', '白羽', '墓碑旧人'],
        fallback: ['沈砚', '陆青'],
        state: initState,
        currentRegion: '王都',
        meta: wpMeta,
        allEntities: entities,
      });
      assert.deepEqual(allInvalidFallback, ['沈砚', '陆青'], 'H-6: 全无效 cast 必须回退 P0');

      const soloScene = normalizeDeepDirectorPresentCharacters({
        rawList: ['沈砚'],
        fallback: ['沈砚', '陆青'],
        state: initState,
        currentRegion: '王都',
        meta: wpMeta,
        allEntities: entities,
      });
      assert.deepEqual(soloScene, ['沈砚'], 'H-6: 合法显式主角独角戏必须保留');

      // 2. reconcileDeepDirectorCast：陆青 summary->full + 移出某 P0-only 角色并衰减分 + 新入场苏璃重渲染陆青对苏璃的 directedStances
      const entLu = entities.find((e) => e.id === 'ent_luqing')!;
      const entRemovable = entities.find((e) => e.id === 'ent_place_collision')!; // 用另一激活实体验证移出在场人物卡
      const entExtraChar: WorldPackEntity = {
        id: 'ent_temp_drop',
        comment: 'L1-【角色】临场路人乙',
        category: 'character',
        entityScope: 'single',
        minPhase: 1,
        maxPhase: null,
        mvuNames: ['临场路人乙'],
        aliases: ['临场路人乙'],
        keywords: ['临场路人乙'],
        card: '路人乙摘要',
        content: '路人乙详卡',
        constant: false,
        activationPolicy: 'semantic',
        directoryVisibility: 'auto',
        region: '王都',
        attachedLocations: [],
        priority: 40,
      };
      const allForH6 = [...entities, entExtraChar];
      const preCompiled = {
        ageReport: { protagonistAge: 22, protagonistAppearanceNote: '', elapsedYears: 0, benchmarksText: '', childAgeText: '', generationPrompt: '' },
        overusedMotifs: [],
        activatedEntities: [entLu, entExtraChar],
        activatedEntityIds: [entLu.id, entExtraChar.id],
        entityDetailLevels: { [entLu.id]: 'summary' as const, [entExtraChar.id]: 'full' as const },
        presentCharacterHints: ['沈砚', '陆青', '临场路人乙'],
        cseLinkedNames: [],
        activeRelations: [],
        activeOpenLoops: [],
        dueOpenLoops: [],
        querySurface: '幽影密探 旧部老周 墓碑旧人 旧阶段法令',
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
        memoryMethod: 'none' as const,
        memoryRerankMode: 'tiered_auto' as const,
        queryRewriteMode: 'off' as const,
        routerProvider: 'local_graph_fts' as const,
        currentRegion: '王都',
        epistemicMatrixText: '',
        liveRosterText: '',
        liveEntitiesText: 'old',
        relationsText: '',
        openLoopsText: '',
        routingScores: { [entLu.id]: 1.6, [entExtraChar.id]: 2.0 },
        routingMode: 'local_graph_fts' as const,
        entityDiagnostics: [
          { id: entLu.id, comment: entLu.comment, category: 'character' as const, activated: true, detailLevel: 'summary' as const, reason: 'semantic_summary', score: 1.6, cardPreview: entLu.card },
          { id: entExtraChar.id, comment: entExtraChar.comment, category: 'character' as const, activated: true, detailLevel: 'full' as const, reason: 'present_character_hint', score: 2.0, cardPreview: entExtraChar.card },
        ],
        memoryDiagnostics: [],
        latencyMs: 0,
      };
      const reconciled = reconcileDeepDirectorCast({
        compiled: preCompiled,
        directorSheet: {
          generatedBy: 'deep_director',
          sceneSummary: 's',
          presentCharacters: ['沈砚', '陆青', '苏璃'], // 移出临场路人乙，新增苏璃
          beats: [{ act: 1, goal: 'g', tensionOrTwist: 't', characterAgendas: [] }],
          skillDecision: { allowed: false, skillId: null, cost: 0 },
          antiComplianceNotes: [],
          safetyNails: [],
          handoffHook: 'h',
          targetMinChars: 1200,
        },
        worldPack: wp,
        allEntities: allForH6,
        state: initState,
        meta: wpMeta,
      });
      void entRemovable;
      assert.equal(reconciled.entityDetailLevels[entLu.id], 'full', 'H-6: 保留在场人物必须从 summary 升为 full');
      assert.equal(reconciled.activatedEntityIds.includes('ent_suli'), true, 'H-6: 新引入苏璃必须激活进卡片');
      assert.equal(reconciled.entityDetailLevels['ent_suli'], 'full', 'H-6: 新引入苏璃必须为 full');
      assert.equal(reconciled.activatedEntityIds.includes(entExtraChar.id), false, 'H-6: 被深谋移出的 P0-only 人物必须移除卡片');
      assert.ok((reconciled.routingScores[entExtraChar.id] ?? 0) < 0.5, 'H-6: 被移出人物 routingScore 必须衰减/清零');
      assert.equal(
        reconciled.liveEntitiesText.includes('暗中戒备其密信来意'),
        true,
        'H-6: 陆青对新入场苏璃的 directedStances 必须同步重渲染进档案块',
      );
      assert.equal(
        reconciled.entityDiagnostics.find((d) => d.id === entExtraChar.id)?.reason,
        'removed_by_deep_director',
        'H-6: Inspector 诊断快照必须同步标记 removed_by_deep_director',
      );
      console.log('✅ H-6 (P3-3) Deep Cast 同步（升级/裁剪/清分/directedStances/空回退） PASSED');
    }

    // ==================== H-7 (P2-2): domain_events.layer 分层防反序覆盖 + previewState ====================
    {
      const saveId = 'sv_h7';
      const { storePath, turns } = await seedSaveWithTurns({
        savesDir: dirs.savesDir,
        saveId,
        meta: wpMeta,
        presetId: preset.id,
        opening: openings[0],
        initState,
        turnsCount: 1,
      });
      const t1 = turns[1];
      const store = new SaveStore(storePath);
      try {
        store.appendDomainEvents(t1.id, [
          {
            source: 'user_edit',
            payload: {
              type: 'CLOCK_ADVANCED',
              daysDelta: 0,
              newYearCrossed: false,
              location: '人工修正密室',
            },
          },
          {
            source: 'user_edit',
            payload: { type: 'METER_CHANGED', meterKey: 'focus', delta: 0, setValue: 77, reason: '手动定焦' },
          },
        ]);

        const afterResync = await runPass3Aftermath({
          meta: wpMeta,
          worldPackEntities: entities,
          preset,
          presetEngine,
          saveStore: store,
          stateBeforeTurn: initState,
          turn: store.getTurn(t1.id)!,
          actionIntent: { text: '行动', directorMode: 'turbo' },
          directorSheet: {
            generatedBy: 'turbo_deterministic',
            sceneSummary: 's',
            presentCharacters: ['沈砚'],
            beats: [{ act: 1, goal: 'g', tensionOrTwist: 't', characterAgendas: [] }],
            skillDecision: { allowed: false, skillId: null, cost: 0 },
            antiComplianceNotes: [],
            safetyNails: [],
            handoffHook: 'h',
            targetMinChars: 1200,
          },
          replaceExisting: true,
          deps: {
            embedSingle: async () => null,
            callAnthropicJson: (async () => ({
              data: {
                floorMemory: { summary: '第 1 回完整场记重同步摘要，记录人物对话与时间点推进。' },
                events: [
                  { type: 'CLOCK_ADVANCED', daysDelta: 0, newYearCrossed: false, location: '场记旧厅' },
                  { type: 'METER_CHANGED', meterKey: 'focus', delta: 0, setValue: 10, reason: '场记重设' },
                ],
              },
              usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheCreateTokens: 0 },
              latencyMs: 1,
            })) as never,
          },
        });
        assert.equal(afterResync.newState.world.location, '人工修正密室', 'H-7: 重抽不得覆盖 user_edit 地点');
        assert.equal(afterResync.newState.protagonist.meters.focus, 77, 'H-7: 重抽不得覆盖 user_edit 数值');
        const dbEvents = store.getTurnEvents(t1.id);
        assert.equal(dbEvents[0].layer, 1, 'H-7: chronicler 事件应位于 layer=1');
        assert.equal(dbEvents[dbEvents.length - 1].layer, 2, 'H-7: user_edit 事件应恒定位于 layer=2 终审层');
        const fm = store.getFloorMemoryByTurnId(t1.id);
        assert.equal(fm?.location, '人工修正密室', 'H-7: FloorMemory.location 来自 previewState，必须同步包含 layer=2');
      } finally {
        store.close();
      }
      console.log('✅ H-7 (P2-2) domain_events.layer 分层防覆盖与 previewState 同步 PASSED');
    }

    // ==================== H-8 (P3-1): OPEN_LOOP 兜底 + 畸形事件非静默 notice ====================
    {
      const sanitizedLoop = sanitizeRawDomainEvent({
        type: 'OPEN_LOOP_UPSERTED',
        detail: '三日后亥时在西市铁匠铺核对暗账并交接密信',
        kind: 'promise',
        status: 'open',
      });
      assert.ok(sanitizedLoop && typeof sanitizedLoop.title === 'string' && sanitizedLoop.title.length > 0, 'H-8: OPEN_LOOP 缺 title 必须从 detail 截断兜底');

      const saveId = 'sv_h8';
      const { storePath, turns } = await seedSaveWithTurns({
        savesDir: dirs.savesDir,
        saveId,
        meta: wpMeta,
        presetId: preset.id,
        opening: openings[0],
        initState,
        turnsCount: 1,
      });
      const t1 = turns[1];
      const store = new SaveStore(storePath);
      const emittedNotices: PipelineNotice[] = [];
      try {
        const res = await runPass3Aftermath({
          meta: wpMeta,
          worldPackEntities: entities,
          preset,
          presetEngine,
          saveStore: store,
          stateBeforeTurn: initState,
          turn: t1,
          actionIntent: { text: '行动', directorMode: 'turbo' },
          directorSheet: {
            generatedBy: 'turbo_deterministic',
            sceneSummary: 's',
            presentCharacters: ['沈砚'],
            beats: [{ act: 1, goal: 'g', tensionOrTwist: 't', characterAgendas: [] }],
            skillDecision: { allowed: false, skillId: null, cost: 0 },
            antiComplianceNotes: [],
            safetyNails: [],
            handoffHook: 'h',
            targetMinChars: 1200,
          },
          onNotice: (n) => emittedNotices.push(n),
          deps: {
            embedSingle: async () => null,
            callAnthropicJson: (async () => ({
              data: {
                floorMemory: { summary: '第 1 回场记测试：包含 1 条可兜底线索与 2 条无法抢救的畸形事件。' },
                events: [
                  { type: 'OPEN_LOOP_UPSERTED', detail: '三日后亥时核对账簿约定', kind: 'promise', status: 'open' },
                  { type: 'UNKNOWN_BOGUS_EVENT', foo: 'bar' },
                  { type: 'METER_CHANGED', reason: '缺 meterKey 与 delta' },
                ],
              },
              usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheCreateTokens: 0 },
              latencyMs: 1,
            })) as never,
          },
        });
        assert.equal(res.droppedEvents.length, 2, 'H-8: 必须准确记录 2 条被丢弃畸形事件');
        assert.ok(
          emittedNotices.some((n) => n.title.includes('2') || n.stage.includes('事件校验')),
          'H-8: 存在 droppedEvents 时必须触发 onNotice 非静默告警',
        );
        assert.equal(
          res.events.some((e) => e.payload.type === 'OPEN_LOOP_UPSERTED'),
          true,
          'H-8: detail 兜底的 OPEN_LOOP_UPSERTED 必须成功入库',
        );

        const manualNotices: PipelineNotice[] = [];
        await parseManualStateInstruction({
          instruction: '调整状态',
          state: initState,
          meta: wpMeta,
          onNotice: (n) => manualNotices.push(n),
          deps: {
            callAnthropicJson: (async () => ({
              data: { events: [{ type: 'UNKNOWN_MANUAL_TYPE', bad: 1 }] },
              usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheCreateTokens: 0 },
              latencyMs: 1,
            })) as never,
          },
        });
        assert.equal(manualNotices.length, 1, 'H-8: parseManualStateInstruction 丢弃事件也必须触发 onNotice');
      } finally {
        store.close();
      }
      console.log('✅ H-8 (P3-1) OPEN_LOOP 兜底与 droppedEvents 非静默 notice PASSED');
    }

    // ==================== H-9 (P3-2): L2 空/短摘要三层拒绝 + rebuild abort 后拦截 ====================
    {
      const saveId = 'sv_h9';
      const { storePath, turns } = await seedSaveWithTurns({
        savesDir: dirs.savesDir,
        saveId,
        meta: wpMeta,
        presetId: preset.id,
        opening: openings[0],
        initState,
        turnsCount: 6,
      });
      const t3 = turns[3];
      const t6 = turns[6];
      const store = new SaveStore(storePath);
      try {
        // 层 1：SaveStore 断言拦截空标题与空摘要
        assert.throws(
          () =>
            store.appendL2Volume(
              { toTurnId: t3.id, volumeIndex: 1, fromTurnIndex: 0, toTurnIndex: 3, title: '  ', summaryText: '有效长摘要文本超过二十字以上的标准milestone概括' },
              { sourceTurnId: t6.id },
            ),
          /L2_EMPTY_TITLE/,
        );
        assert.throws(
          () =>
            store.appendL2Volume(
              { toTurnId: t3.id, volumeIndex: 1, fromTurnIndex: 0, toTurnIndex: 3, title: '第一卷', summaryText: '   \n ' },
              { sourceTurnId: t6.id },
            ),
          /L2_EMPTY_SUMMARY/,
        );
      } finally {
        store.close();
      }

      // 层 2：SQLite 物理 CHECK 约束验证
      const rawDb = new DatabaseSync(storePath);
      try {
        assert.throws(() =>
          rawDb
            .prepare(
              'INSERT INTO memory_l2_volumes (id, to_turn_id, volume_index, from_turn_index, to_turn_index, title, summary_text, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
            )
            .run('v_bad', t3.id, 1, 0, 3, '标题', '   ', Date.now()),
        );
      } finally {
        rawDb.close();
      }

      // 层 3：maybeCompressL2Volume 拒绝过短摘要 (<20字)，且不阻断下次有效重试；rebuild abort 后不写脏库
      const store2 = new SaveStore(storePath);
      try {
        const lineage = store2.getLineageTurns(t6.id);
        const badL2 = await maybeCompressL2Volume({
          saveStore: store2,
          lineageTurns: lineage,
          latestTurnId: t6.id,
          windowOptions: { minWindowTurns: 2, batchSize: 3 },
          deps: {
            callAnthropicJson: (async () => ({
              data: { title: '第一卷', summaryText: '   过短   ' },
              usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheCreateTokens: 0 },
              latencyMs: 1,
            })) as never,
          },
        });
        assert.equal(badL2.created, false, 'H-9: 过短 L2 摘要不得创建');
        assert.ok(String(badL2.error || '').includes('L2_EMPTY_SUMMARY'));
        assert.equal(store2.getLineageL2Volumes(t6.id).length, 0);

        const goodL2 = await maybeCompressL2Volume({
          saveStore: store2,
          lineageTurns: lineage,
          latestTurnId: t6.id,
          windowOptions: { minWindowTurns: 2, batchSize: 3 },
          deps: {
            callAnthropicJson: (async () => ({
              data: {
                title: '初入王都卷',
                summaryText: '新历元年正月初一沈砚入东街卷房查账，历经数日梳理旧卷与城南商路线索，形成第一阶段核心档纲。',
              },
              usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheCreateTokens: 0 },
              latencyMs: 1,
            })) as never,
          },
        });
        assert.equal(goodL2.created, true, 'H-9: 拒绝空摘要后下一轮仍可自动补压缩成功');
        const createdVol = store2.getLineageL2Volumes(t6.id)[0];
        assert.ok(createdVol);

        const rebuildAc = new AbortController();
        await assert.rejects(
          () =>
            rebuildL2VolumeById({
              saveStore: store2,
              volumeId: createdVol.id,
              signal: rebuildAc.signal,
              deps: {
                callAnthropicJson: (async () => {
                  rebuildAc.abort(); // 模型刚返回时即被中止
                  return {
                    data: {
                      title: '已被中止的篡改标题',
                      summaryText: '这条已中止的重压摘要即便超过二十字也绝对不允许写入数据库污染旧卷。',
                    },
                    usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheCreateTokens: 0 },
                    latencyMs: 1,
                  };
                }) as never,
              },
            }),
          (e: unknown) => e instanceof Error && e.name === 'AbortError',
        );
        const afterAbortVol = store2.getL2VolumeById(createdVol.id);
        assert.equal(afterAbortVol?.title, '初入王都卷', 'H-9: rebuild abort 后必须拦截写库');
      } finally {
        store2.close();
      }
      console.log('✅ H-9 (P3-2) L2 空摘要三层拒绝 + rebuild abort 后拦截 PASSED');
    }

    // ==================== H-10 (P3-6): switchOpening Turn-0 全清与 revision 递增 ====================
    {
      const saveId = 'sv_h10';
      const { storePath, rootTurn } = await seedSaveWithTurns({
        savesDir: dirs.savesDir,
        saveId,
        meta: wpMeta,
        presetId: preset.id,
        opening: openings[0],
        initState,
        turnsCount: 0,
      });
      const setupStore = new SaveStore(storePath);
      const revBefore = setupStore.getMeta().timelineRevision;
      const contentRevBefore = setupStore.getMeta().contentRevision;
      setupStore.appendDomainEvents(rootTurn.id, [
        { source: 'user_edit', payload: { type: 'METER_CHANGED', meterKey: 'focus', delta: 5, reason: '旧开篇事件' } },
      ]);
      setupStore.createBookmark(rootTurn.id, '旧开篇书签', ['书签']);
      const topic0 = setupStore.createCopilotTopic({ title: '旧开篇讨论', anchorTurnId: rootTurn.id });
      setupStore.appendCopilotMessage({ topicId: topic0.id, anchorTurnId: rootTurn.id, role: 'user', content: '问题' });
      setupStore.patchSaveUiState({ draftText: '未发送旧草稿', draftDirectorNote: '旧纸条' });
      setupStore.close();

      const switchRes = await ctx.app.request(`/api/saves/${saveId}/opening`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ openingId: 'op_2', updateTitle: true }),
      });
      assert.equal(switchRes.status, 200, 'H-10: PATCH /opening 必须返回 200');
      const switchDetail = (await switchRes.json()) as SaveDetailPayload;
      assert.equal(switchDetail.meta.timelineRevision, revBefore + 1, 'H-10: timelineRevision 必须递增');
      assert.ok(switchDetail.meta.contentRevision > contentRevBefore, 'H-10: contentRevision 必须递增');
      assert.equal(switchDetail.uiState.draftText, '', 'H-10: 切换开场白必须清空旧草稿');
      assert.equal((switchDetail.eventsByTurn[rootTurn.id] || []).length, 0, 'H-10: Turn 0 事件必须全清');

      const verifyStore = new SaveStore(storePath);
      try {
        assert.equal(verifyStore.getTurnEvents(rootTurn.id).length, 0);
        assert.equal(verifyStore.listBookmarksWithTurn().length, 0);
        assert.equal(verifyStore.listCopilotTopics().length, 0);
        assert.deepEqual(verifyStore.checkForeignKeys(), []);
      } finally {
        verifyStore.close();
      }
      console.log('✅ H-10 (P3-6) 切换开场白 Turn-0 级联清理与双 revision 递增 PASSED');
    }

    // ==================== H-11 (NEW-4 & NEW-5): Canonicalizer 限角 / cancelForTurn finally / 原地编辑中止 Copilot ====================
    {
      // 1. 非角色实体别名不得污染人名归一化
      const canon = new EntityCanonicalizer({ entities, state: initState });
      assert.equal(canon.canonicalizeName('阿青'), '阿青', 'H-11: place/event 别名不得篡改活跃角色「阿青」');

      // 2. cancelForTurn 保留 activeByTurn 直至 finally 退出
      const q = new AftermathQueueManager();
      const gate = createDeferred<void>();
      const job = q.enqueue({
        saveId: 'sv_h11_q',
        turnId: 't_h11',
        turnIndex: 1,
        proseVersion: 1,
        task: async () => {
          await gate.promise;
        },
      });
      assert.equal(q.cancelForTurn('sv_h11_q', 't_h11'), true);
      assert.equal(q.hasActiveJobForTurn('sv_h11_q', 't_h11'), true, 'H-11: 任务未退出 finally 前 activeByTurn 必须保持追踪');
      gate.resolve();
      await job;
      assert.equal(q.hasActiveJobForTurn('sv_h11_q', 't_h11'), false, 'H-11: finally 完成后清理 activeByTurn');

      // 3. 原地编辑正文同步中止并等待在途 Copilot 退出
      const saveId = 'sv_h11_http';
      const { turns } = await seedSaveWithTurns({
        savesDir: dirs.savesDir,
        saveId,
        meta: wpMeta,
        presetId: preset.id,
        opening: openings[0],
        initState,
        turnsCount: 1,
      });
      const t1 = turns[1];
      const copilotAc = new AbortController();
      const copilotDone = createDeferred<void>();
      const unregister = coordinator.registerCopilotAbort(saveId, copilotAc, copilotDone.promise);

      let patchFinished = false;
      const patchPromise = Promise.resolve(
        ctx.app.request(`/api/saves/${saveId}/turns/${t1.id}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ proseText: '沈砚润色后的新正文，确保大于十个字符以上。' }),
        }),
      ).then((r) => {
        patchFinished = true;
        return r;
      });

      await sleep(30);
      assert.equal(copilotAc.signal.aborted, true, 'H-11: 原地编辑正文必须中止在途 Copilot');
      assert.equal(patchFinished, false, 'H-11: 在途 Copilot 未退出前原地编辑必须等待其收敛');
      copilotDone.resolve();
      unregister();
      const patchRes = await patchPromise;
      assert.equal(patchRes.status, 200);
      console.log('✅ H-11 (NEW-4 & NEW-5) Canonicalizer 限角 + 队列 finally 闭环 + 原地编辑排空 Copilot PASSED');
    }

    // ==================== H-12 (P3-4 & P3-5 & NEW-5b): /turns revision + reduceActiveSave + uiState 无损单飞 ====================
    {
      const saveId = 'sv_h12';
      await seedSaveWithTurns({
        savesDir: dirs.savesDir,
        saveId,
        meta: wpMeta,
        presetId: preset.id,
        opening: openings[0],
        initState,
        turnsCount: 2,
      });
      const turnsPageRes = await ctx.app.request(`/api/saves/${saveId}/turns?limit=10`);
      assert.equal(turnsPageRes.status, 200);
      const turnsPage = (await turnsPageRes.json()) as SaveTurnsPagePayload;
      assert.equal(typeof turnsPage.timelineRevision, 'number', 'H-12: /turns 必须返回 timelineRevision');
      assert.equal(typeof turnsPage.contentRevision, 'number', 'H-12: /turns 必须返回 contentRevision');

      const detailRes = await ctx.app.request(`/api/saves/${saveId}`);
      const detail = (await detailRes.json()) as SaveDetailPayload;
      const curWithRev3: SaveDetailPayload = {
        ...detail,
        meta: { ...detail.meta, timelineRevision: 3, contentRevision: 5 },
      };
      const staleDetail: SaveDetailPayload = {
        ...detail,
        meta: { ...detail.meta, timelineRevision: 2, contentRevision: 9 },
      };
      assert.equal(
        reduceActiveSave(curWithRev3, { type: 'REPLACE_DETAIL', detail: staleDetail }),
        curWithRev3,
        'H-12: reduceActiveSave 必须丢弃低 timelineRevision 响应',
      );
      const stalePage = { ...turnsPage, timelineRevision: 2 };
      assert.equal(
        reduceActiveSave(curWithRev3, { type: 'MERGE_PAGE_BEFORE', saveId, page: stalePage }),
        curWithRev3,
        'H-12: reduceActiveSave 必须拒绝旧 timelineRevision 的历史分页',
      );

      // uiState.ts 模拟 fetch 500 保留补丁自动合并重试 + 飞行中新增输入不丢失 + 409 拉新同步
      __resetUiStateForTest();
      __configureUiStateTimingsForTest({ debounceMs: 10, retryBaseBackoffMs: 15, maxRetries: 3 });
      setSaveUiStateCache(saveId, detail.uiState);

      const sentBodies: Array<Record<string, unknown>> = [];
      let callNum = 0;
      const inflightGate = createDeferred<void>();

      globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url.endsWith('/ui-state') && (!init?.method || init.method === 'GET')) {
          return new Response(
            JSON.stringify({
              uiState: { ...detail.uiState, timelineRevision: 9, draftText: '服务端权威草稿' },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        callNum += 1;
        const parsedBody = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
        sentBodies.push(parsedBody);
        if (callNum === 1) {
          await inflightGate.promise;
          return new Response('server error', { status: 500 });
        }
        if (callNum === 2) {
          return new Response(
            JSON.stringify({
              uiState: {
                ...detail.uiState,
                draftText: String(parsedBody.draftText || ''),
                draftDirectorNote: String(parsedBody.draftDirectorNote || ''),
              },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        if (callNum === 3) {
          return new Response('revision conflict', { status: 409 });
        }
        return new Response('{}', { status: 200 });
      }) as typeof fetch;

      queueSaveUiStatePatch(saveId, { draftText: '第一段草稿', draftDirectorNote: '保留纸条' });
      await sleep(25); // 触发第 1 次 PATCH 进入飞行
      assert.equal(sentBodies.length, 1);
      // 飞行中追加更新 draftText（未改 draftDirectorNote）
      queueSaveUiStatePatch(saveId, { draftText: '第二段最新草稿' });
      inflightGate.resolve(); // 第 1 次返回 500
      await sleep(60); // 自动退避重试第 2 次 PATCH 应带回「保留纸条」与「第二段最新草稿」
      assert.ok(sentBodies.length >= 2, 'H-12: 500 失败后必须保留补丁并自动退避重试');
      assert.equal(sentBodies[1].draftText, '第二段最新草稿', 'H-12: 新输入必须覆盖旧值');
      assert.equal(sentBodies[1].draftDirectorNote, '保留纸条', 'H-12: 飞行中未重填的旧键必须无损合并回重试请求');

      // 第 3 次 PATCH 模拟 409 -> 自动 GET 拉回服务端权威状态
      queueSaveUiStatePatch(saveId, { draftText: '过期客户端草稿' });
      await sleep(45);
      assert.equal(
        getSaveUiStateCache(saveId)?.draftText,
        '服务端权威草稿',
        'H-12: HTTP 409 必须丢弃旧补丁并拉取最新 save_ui_state',
      );

      __resetUiStateForTest();
      __configureUiStateTimingsForTest({ debounceMs: 10, retryBaseBackoffMs: 15, maxRetries: 3 });
      setUiStateCache(createDefaultUiState());
      let persistedActiveSaveId: string | null = null;
      globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url.endsWith('/api/ui-state') && init?.method === 'PUT') {
          const patch = JSON.parse(String(init.body || '{}')) as { activeSaveId?: string | null };
          persistedActiveSaveId = patch.activeSaveId ?? null;
          return new Response(JSON.stringify({ ...createDefaultUiState(), activeSaveId: persistedActiveSaveId }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response('{}', { status: 200 });
      }) as typeof fetch;
      queueUiStatePatch({ activeSaveId: 'save_h12_active' });
      await sleep(25);
      assert.equal(persistedActiveSaveId, 'save_h12_active', 'H-12: 上次打开的存档必须进入全局 ui-state 持久化队列');
      assert.equal(getUiStateCache()?.activeSaveId, 'save_h12_active', 'H-12: 持久化后必须同步前端缓存');
      console.log('✅ H-12 (P3-4 & P3-5 & NEW-5b) /turns revision + reduceActiveSave + uiState 无损单飞 PASSED');
    }

    console.log('\n🎉 DreamForge v0.6.0 上下文生命周期原子化工程加固对抗测试 (H-1–H-12) 12/12 全部通过！');
  } finally {
    globalThis.fetch = originalFetch;
    __resetUiStateForTest();
    ctx.closeAll();
    wp.close();
    try {
      fs.rmSync(dirs.root, { recursive: true, force: true });
    } catch {
      // ignore cleanup error
    }
  }
}

main().catch((err) => {
  console.error('❌ verify-lifecycle-hardening failed:', err);
  process.exit(1);
});
