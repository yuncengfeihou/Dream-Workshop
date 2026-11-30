/**
 * DreamForge v0.5.0 线性时间线、物理回滚、覆盖重续与隔离分叉 · 零外网确定性验收套件
 * 覆盖：R-T1 (50 回合全表+前缀等价扫测) / R-T2 (1200 回合深链单句回滚) /
 *       R-T3 (重续零未来泄露+原子替换) / R-T4 (重续失败/中止/版本冲突无损保留) /
 *       R-T5 (迟到 Pass 3 / 队列并发锁 / UI State CAS) / R-T6 (VACUUM INTO 物理分叉隔离) /
 *       R-T7 (L2 重叠/越权防线 / Abort 后拦截 / 用户人工记忆保护) /
 *       R-T8 (切开篇版本号递增 / Turn 0 Copilot 清理 / FTS 同步) /
 *       R-T9 (Copilot Abort+Await 与 AftermathQueue 状态清理)
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { toChineseBigrams } from '../../src/shared/calendar.js';
import type {
  ActionIntent,
  LiveWorldState,
  TurnInspectSnapshot,
  TurnRecord,
  WorldPackEntity,
  WorldPackMeta,
} from '../../src/shared/types.js';
import { RevisionConflictError, SaveStore } from '../../src/server/db/save-store.js';
import { SAVE_SCHEMA_VERSION } from '../../src/server/db/schema-version.js';
import { WorldPackStore } from '../../src/server/db/worldpack.js';
import { AftermathQueueManager } from '../../src/server/engine/aftermath-queue.js';
import {
  executeRegeneratePipeline,
  SaveBusyError,
  saveMutationCoordinator,
} from '../../src/server/engine/orchestrator.js';
import { runPass0Compiler } from '../../src/server/engine/pass0-compiler.js';
import { maybeCompressL2Volume } from '../../src/server/engine/pass3-aftermath.js';
import { buildDefaultNativePreset, PresetEngine } from '../../src/server/preset/preset-engine.js';

function createTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'df-rollback-test-'));
}

function makeMeta(): WorldPackMeta {
  return {
    schemaVersion: 3,
    id: 'wp_rollback_test',
    title: '时间线回滚测试世界',
    subtitle: '通用奇幻',
    author: 'Tester',
    genre: '奇幻',
    workKind: 'original',
    protagonistName: '沈砚',
    companionName: '陆青',
    headerFormatHint: '〔日期 · 地点 · 天气〕',
    storyFramework: '线性时间线验证框架',
    protagonistProfile: '沈砚，主角。',
    companionProfile: '陆青，同伴。',
    sandboxRules: '保持世界自洽。',
    calendarConfig: {
      daysPerYear: 365,
      benchmarks: [{ name: '陆青', baseAge: 24 }],
      generationMilestones: [],
    },
    capabilities: {
      storyPhases: true,
      calendarAging: true,
      regions: true,
      entityMetrics: { protagonist: true },
      worldEntities: { enabled: true, kinds: ['place', 'faction', 'item', 'rule'] },
      directives: true,
    },
    meters: [{ key: 'focus', label: '精力', min: 0, max: 100 }],
    buckets: [{ key: 'plot', label: '账本', isPlotLedger: true }],
    regions: [
      { id: 'r_capital', name: '王都' },
      { id: 'r_north', name: '北境' },
    ],
    explicitSkills: [],
    narrativeGuidance: {
      antiComplianceDefault: '独立行动',
      safetyNailsDefault: [],
      optionDimensions: ['探查'],
      scriptStateLabels: ['探索'],
    },
    phaseNames: { 1: '第一阶段', 2: '第二阶段' },
    sceneChoicesByPhase: {},
    guardrailRules: [],
    styleFingerprint: { targetMinChars: 1200, bannedClichés: [], actionRepeatBlacklist: [] },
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
      currentFocus: '开局探索',
    },
    characters: {
      陆青: {
        status: '活跃',
        role: '核心搭档',
        attitude: '信任',
        delta: '初始',
        location: '王都·东街',
        tier: 'core',
        cse: { core: '外冷内热', adaptive: '同行', situational: '常态' },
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

function makeEntities(): WorldPackEntity[] {
  return [
    {
      id: 'ent_protagonist',
      comment: '主角·沈砚',
      category: 'character',
      entityScope: 'single',
      minPhase: 1,
      maxPhase: null,
      mvuNames: ['沈砚'],
      aliases: ['沈砚'],
      keywords: ['沈砚'],
      card: '沈砚档案',
      content: '沈砚常驻核心。',
      constant: true,
      activationPolicy: 'always',
      directoryVisibility: 'always',
      shortHook: '主角',
      region: '王都',
      attachedLocations: [],
      priority: 100,
    },
    {
      id: 'ent_north_camp',
      comment: '地理·寒铁军营',
      category: 'scene_geo',
      entityScope: 'single',
      minPhase: 1,
      maxPhase: null,
      mvuNames: [],
      aliases: ['寒铁军营'],
      keywords: ['寒铁军营'],
      card: '寒铁军营概况',
      content: '北境雪原军营。',
      constant: false,
      activationPolicy: 'semantic',
      directoryVisibility: 'auto',
      shortHook: '北境军营',
      region: '北境',
      attachedLocations: ['寒铁军营'],
      priority: 50,
    },
  ];
}

function makeInspectSnapshot(turnId: string, turnIndex: number, createdAt: number): TurnInspectSnapshot {
  return {
    turnId,
    turnIndex,
    createdAt,
    directorMode: 'turbo',
    routingMode: 'local_graph_fts',
    routerProvider: 'local_graph_fts',
    currentRegion: '王都',
    memoryRerankMode: 'rrf_jev',
    memoryMethod: 'test',
    queryRewriteMode: 'rule_0ms',
    presentCharacterHints: ['沈砚'],
    timings: {
      pass0Ms: 1,
      pass1Ms: 1,
      pass2FirstTokenMs: 10,
      pass2TotalMs: 50,
    },
    tokenUsage: {
      writerInputTokens: 10,
      writerCacheReadTokens: 0,
      writerCacheCreateTokens: 0,
      writerOutputTokens: 20,
    },
    layerSummary: {
      l0ColdChars: 10,
      l0ColdEstTokens: 5,
      l0VolumesChars: 0,
      l0VolumesEstTokens: 0,
      l1WindowTurns: 1,
      l1WindowChars: 20,
      l1WindowEstTokens: 10,
      l2HotChars: 0,
      l2HotEstTokens: 0,
      totalChars: 30,
      totalEstTokens: 15,
    },
    activatedEntities: [],
    candidateEntities: [],
    recalledMemories: [],
    candidateMemories: [],
    activeOpenLoopsCount: 0,
    relationsCount: 0,
    promptSegments: [],
  };
}

function countTableRows(dbPath: string, table: string): number {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const row = db.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get() as { c: number };
    return Number(row?.c || 0);
  } finally {
    db.close();
  }
}

function makeDbSnapshot(dbPath: string) {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const meta = db.prepare('SELECT head_turn_id, timeline_revision FROM save_meta').get() as {
      head_turn_id: string;
      timeline_revision: number;
    };
    const turnIds = (db.prepare('SELECT id FROM turns ORDER BY turn_index ASC').all() as Array<{ id: string }>).map(
      (r) => String(r.id),
    );
    const tables = [
      'turns',
      'turns_prose_fts',
      'domain_events',
      'memory_l1',
      'memory_l1_fts',
      'memory_l2_volumes',
      'turn_routing_cache',
      'turn_inspect_snapshots',
      'bookmarks',
      'copilot_topics',
      'copilot_messages',
    ];
    const counts: Record<string, number> = {};
    for (const t of tables) {
      const r = db.prepare(`SELECT COUNT(*) AS c FROM ${t}`).get() as { c: number };
      counts[t] = Number(r?.c || 0);
    }
    return { meta, turnIds, counts };
  } finally {
    db.close();
  }
}

async function runRT1(wpPath: string, meta: WorldPackMeta, tmpDir: string) {
  console.log('--- [R-T1] 50 回合全表清零与前缀状态严格等价属性测试 ---');
  const masterPath = path.join(tmpDir, 'rt1_master.sqlite');
  let master = new SaveStore(masterPath);
  const { rootTurn } = master.initNewSave({
    id: 'sv_rt1',
    title: 'RT1 主线测试档',
    worldPackId: meta.id,
    presetId: 'default',
    openingId: 'op1',
    openingProse: '第0回序幕：王都春雪初霁。',
    initialState: makeInitialState(),
  });

  const turns: TurnRecord[] = [rootTurn];
  const baselineStates: LiveWorldState[] = [master.projectStateAt(rootTurn.id, meta)];
  const topicIds: Record<number, string> = {};
  let earlyTopicId = '';
  let earlyTopicMsg30Id = '';

  for (let i = 1; i <= 50; i += 1) {
    const prev = turns[i - 1];
    const proseCanary = `ZPR${i}X${i * 17 + 9}Q`;
    const l1Canary = `ZL1${i}Y${i * 23 + 7}Q`;
    const noteText = `DIRECTOR_NOTE_T${i}`;
    const turn = master.appendTurn({
      parentId: prev.id,
      userInput: `第${i}回用户输入_INPUT_T${i}`,
      actionIntent: {
        text: `第${i}回用户输入_INPUT_T${i}`,
        directorMode: 'turbo',
        directorNote: noteText,
      },
      proseText: `第${i}回正文：${proseCanary}，王都长街灯火。`,
      directorSheet: null,
      activatedLoreIds: ['ent_protagonist'],
      metrics: { proseChars: 30 },
      routingScores: { ent_protagonist: 1.0, [`fake_${i}`]: 0.5 },
      inspectSnapshot: makeInspectSnapshot(`pending_${i}`, i, Date.now() + i),
    });

    master.appendDomainEvents(turn.id, [
      {
        payload: {
          type: 'CLOCK_ADVANCED',
          daysDelta: 1,
          newYearCrossed: false,
          eraDate: `新历元年第${i + 1}日`,
          location: i % 5 === 0 ? `北境营地${i}` : `王都坊市${i}`,
        },
        source: 'chronicler',
      },
      {
        payload: {
          type: 'METER_CHANGED',
          meterKey: 'focus',
          delta: i % 2 === 0 ? -2 : 1,
          reason: `回合${i}`,
        },
        source: 'chronicler',
      },
      {
        payload: {
          type: 'ENTITY_UPDATED',
          name: '陆青',
          location: i % 5 === 0 ? `北境营地${i}` : `王都坊市${i}`,
        },
        source: 'chronicler',
      },
    ]);
    master.upsertFloorMemory({
      turnId: turn.id,
      turnIndex: turn.turnIndex,
      eraDate: `新历元年第${i + 1}日`,
      elapsedDays: i,
      location: `王都坊市${i}`,
      summary: `第${i}回摘要 ${l1Canary}`,
      source: 'ai',
      presentEntities: ['沈砚', '陆青'],
      mentionedEntities: [],
      locations: [`王都坊市${i}`],
      keyActions: [],
      exactQuotes: [],
      commitments: [],
      infoTransfers: [],
    });

    if (i % 4 === 0) {
      const volIdx = i / 4;
      master.appendL2Volume({
        toTurnId: turn.id,
        volumeIndex: volIdx,
        fromTurnIndex: volIdx === 1 ? 0 : i - 3,
        toTurnIndex: i,
        title: `第${volIdx}卷`,
        summaryText: `卷宗${volIdx}汇总 CANARY_VOL_T${i}`,
      });
    }
    if (i % 2 === 0) {
      master.createBookmark(turn.id, `收藏第${i}回`, [`tag${i}`]);
    }
    if (i === 2) {
      const tp = master.createCopilotTopic({ title: '早期话题T2', anchorTurnId: turn.id });
      earlyTopicId = tp.id;
      master.appendCopilotMessage({
        topicId: tp.id,
        anchorTurnId: turn.id,
        role: 'user',
        content: '第2回提问',
      });
    }
    if (i === 30) {
      const msg30 = master.appendCopilotMessage({
        topicId: earlyTopicId,
        anchorTurnId: turn.id,
        role: 'assistant',
        content: '第30回追问回复',
      });
      earlyTopicMsg30Id = msg30.id;
    }
    if (i === 10 || i === 25 || i === 45) {
      const tp = master.createCopilotTopic({ title: `话题T${i}`, anchorTurnId: turn.id });
      topicIds[i] = tp.id;
      master.appendCopilotMessage({
        topicId: tp.id,
        anchorTurnId: turn.id,
        role: 'user',
        content: `锚定第${i}回`,
      });
    }

    turns.push(turn);
    baselineStates.push(master.projectStateAt(turn.id, meta));
  }

  master.patchSaveUiState({
    draftText: '待覆盖草稿',
    draftDirectorNote: '待覆盖纸条',
    readingTurnId: turns[50].id,
    readingOffset: 120,
    readingAtBottom: false,
  });

  // 序幕第 0 回禁止删除
  assert.throws(
    () => master.deleteTurnAndDescendants({ turnId: rootTurn.id }),
    /第 0 回序幕不可删除/,
    'R-T1: 第 0 回序幕必须禁止删除',
  );

  // Checkpoint 并关闭 master，以便按 N=1..50 复制隔离克隆逐一校验
  master.checkpointAndPrepareForMove();

  for (let cutN = 1; cutN <= 50; cutN += 1) {
    const clonePath = path.join(tmpDir, `rt1_cut_${cutN}.sqlite`);
    fs.copyFileSync(masterPath, clonePath);
    const clone = new SaveStore(clonePath);
    try {
      const metaBefore = clone.getMeta();
      const target = turns[cutN];
      const delRes = clone.deleteTurnAndDescendants({
        turnId: target.id,
        expectedRevision: metaBefore.timelineRevision,
      });

      assert.equal(delRes.removedCount, 50 - cutN + 1, `R-T1(N=${cutN}): 应删除 ${50 - cutN + 1} 个回合`);
      assert.equal(delRes.meta.headTurnId, turns[cutN - 1].id, `R-T1(N=${cutN}): HEAD 必须退回 parent`);
      assert.equal(delRes.meta.timelineRevision, metaBefore.timelineRevision + 1, `R-T1(N=${cutN}): revision 必须+1`);
      assert.deepEqual(clone.checkForeignKeys(), [], `R-T1(N=${cutN}): PRAGMA foreign_key_check 必须为空`);
      assert.equal(clone.assertLinearTimeline().turnCount, cutN, `R-T1(N=${cutN}): 剩余回合数必须为 ${cutN}`);

      // 正文、L1、L2、状态、FTS 全表精确验证
      assert.equal(countTableRows(clonePath, 'turns'), cutN);
      assert.equal(countTableRows(clonePath, 'turns_prose_fts'), cutN);
      assert.equal(countTableRows(clonePath, 'memory_l1'), cutN - 1);
      assert.equal(countTableRows(clonePath, 'memory_l1_fts'), cutN - 1);
      assert.equal(countTableRows(clonePath, 'domain_events'), (cutN - 1) * 3);
      assert.equal(countTableRows(clonePath, 'turn_routing_cache'), cutN - 1);
      assert.equal(countTableRows(clonePath, 'turn_inspect_snapshots'), cutN - 1);
      assert.equal(countTableRows(clonePath, 'bookmarks'), Math.floor((cutN - 1) / 2));

      const vols = clone.getLineageL2Volumes(delRes.meta.headTurnId);
      assert.equal(vols.length, Math.floor((cutN - 1) / 4), `R-T1(N=${cutN}): L2 卷宗数必须随 to_turn_id 精确级联清理`);
      assert.ok(vols.every((v) => v.toTurnIndex < cutN), `R-T1(N=${cutN}): 残留 L2 不得覆盖被删回合`);

      // 被删回合 Canary 零检索命中（正文 FTS + L1 检索（仅真实命中 score>0）+ raw FTS）
      const deletedProseCanary = `ZPR${cutN}X${cutN * 17 + 9}Q`;
      const deletedL1Canary = `ZL1${cutN}Y${cutN * 23 + 7}Q`;
      assert.equal(clone.searchProse({ q: deletedProseCanary, scope: 'all', limit: 10 }).hits.length, 0);
      const l1BatchHits = clone.searchLineageMemoriesBatch({
        targetTurnId: delRes.meta.headTurnId,
        excludeRecentTurnIds: new Set(),
        queries: [{ queryText: deletedL1Canary, limit: 10 }],
        finalLimit: 10,
      });
      assert.equal(
        l1BatchHits.filter((h) => h.rrfScore > 0 || h.record.turnIndex >= cutN).length,
        0,
        `R-T1(N=${cutN}): 检索不应出现真实命中或被删回合`,
      );
      const rawDb = new DatabaseSync(clonePath, { readOnly: true });
      try {
        const proseToken = toChineseBigrams(deletedProseCanary).split(/\s+/)[0] || deletedProseCanary;
        const proseFtsHits = rawDb
          .prepare('SELECT COUNT(*) AS c FROM turns_prose_fts WHERE turns_prose_fts MATCH ?')
          .get(`"${proseToken}"`) as { c: number };
        assert.equal(proseFtsHits.c, 0, `R-T1(N=${cutN}): turns_prose_fts 不得残留被删 Canary`);
        const l1Token = toChineseBigrams(deletedL1Canary).split(/\s+/)[0] || deletedL1Canary;
        const l1FtsHits = rawDb
          .prepare('SELECT COUNT(*) AS c FROM memory_l1_fts WHERE memory_l1_fts MATCH ?')
          .get(`"${l1Token}"`) as { c: number };
        assert.equal(l1FtsHits.c, 0, `R-T1(N=${cutN}): memory_l1_fts 不得残留被删 Canary`);
        const orphanL1Fts = rawDb
          .prepare('SELECT COUNT(*) AS c FROM memory_l1_fts WHERE turn_id NOT IN (SELECT id FROM turns)')
          .get() as { c: number };
        assert.equal(orphanL1Fts.c, 0, `R-T1(N=${cutN}): memory_l1_fts 不得存在孤儿行`);
      } finally {
        rawDb.close();
      }

      // 前缀状态投影 100% 等价
      const projectedAfter = clone.projectStateAt(delRes.meta.headTurnId, meta);
      assert.deepEqual(
        projectedAfter,
        baselineStates[cutN - 1],
        `R-T1(N=${cutN}): 回滚后投影状态必须与历史第 ${cutN - 1} 回基准严格一致`,
      );

      // 输入框草稿还原 & readingTurnId 退回父节点
      assert.equal(delRes.restoredDraft.text, target.userInput);
      assert.equal(delRes.restoredDraft.directorNote, `DIRECTOR_NOTE_T${cutN}`);
      assert.equal(delRes.uiState.draftText, target.userInput);
      assert.equal(delRes.uiState.draftDirectorNote, `DIRECTOR_NOTE_T${cutN}`);
      assert.equal(delRes.uiState.readingTurnId, turns[cutN - 1].id);

      // Copilot 锚定与级联验证
      const topics = clone.listCopilotTopics();
      if (cutN <= 2) {
        assert.equal(topics.some((t) => t.id === earlyTopicId), false);
      } else {
        assert.equal(topics.some((t) => t.id === earlyTopicId), true);
        const earlyMsgs = clone.listCopilotMessages(earlyTopicId);
        assert.equal(
          earlyMsgs.some((m) => m.id === earlyTopicMsg30Id),
          cutN > 30,
          `R-T1(N=${cutN}): 早期话题中第30回消息应随 N<=30 清理、N>30 保留`,
        );
      }
      for (const anchorIdx of [10, 25, 45] as const) {
        assert.equal(topics.some((t) => t.id === topicIds[anchorIdx]), cutN > anchorIdx);
      }
    } finally {
      clone.close();
      try {
        fs.unlinkSync(clonePath);
      } catch {
        // ignore
      }
    }
  }

  console.log('✅ [R-T1] N=1..50 全切点清零、FTS 无孤儿、前缀状态等价、Copilot 与草稿还原 50/50 全部通过');
  void wpPath;
}

async function runRT2(meta: WorldPackMeta, tmpDir: string) {
  console.log('--- [R-T2] 1200 回合深链单句级联删除防 SQLITE_MAX_TRIGGER_DEPTH 压测 ---');
  const dbPath = path.join(tmpDir, 'rt2_1200.sqlite');
  const store = new SaveStore(dbPath);
  const { rootTurn } = store.initNewSave({
    id: 'sv_rt2',
    title: '1200回合深链测试',
    worldPackId: meta.id,
    presetId: 'default',
    openingId: 'op1',
    openingProse: '第0回序幕。',
    initialState: makeInitialState(),
  });

  // 借助 SaveStore 内部插入速度较慢时直接批量写入或循环 1200 次（1200 次事务在 SSD 上约 1s，或用 raw SQL 填满合法 Schema v6 深链后用 SaveStore 删除）
  store.close();
  const raw = new DatabaseSync(dbPath);
  raw.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; BEGIN IMMEDIATE;');
  const insTurn = raw.prepare(
    `INSERT INTO turns (
      id, parent_id, turn_index, user_input, action_intent_json, prose_text,
      director_json, options_json, guardrail_json, activated_lore_json, metrics_json, aftermath_status, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, NULL, '[]', '[]', '[]', '{}', 'complete', ?)`,
  );
  const insProseFts = raw.prepare('INSERT INTO turns_prose_fts (turn_id, bigrams) VALUES (?, ?)');
  const insEv = raw.prepare(
    "INSERT INTO domain_events (id, turn_id, layer, seq, payload_json, enabled, source, created_at) VALUES (?, ?, 1, 1, ?, 1, 'chronicler', ?)",
  );
  const insL1 = raw.prepare(
    `INSERT INTO memory_l1 (
      id, turn_id, turn_index, era_date, elapsed_days, location, summary, source, created_at
    ) VALUES (?, ?, ?, '新历元年', ?, '王都', ?, 'ai', ?)`,
  );
  const insL1Fts = raw.prepare('INSERT INTO memory_l1_fts (memory_id, turn_id, bigrams) VALUES (?, ?, ?)');
  const insL2 = raw.prepare(
    `INSERT INTO memory_l2_volumes (id, to_turn_id, volume_index, from_turn_index, to_turn_index, title, summary_text, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const insBm = raw.prepare("INSERT INTO bookmarks (id, turn_id, note, tags_json, created_at) VALUES (?, ?, 'bm', '[]', ?)");
  const insSnap = raw.prepare(
    'INSERT INTO turn_inspect_snapshots (turn_id, snapshot_json, created_at) VALUES (?, ?, ?)',
  );

  let prevId = rootTurn.id;
  let firstTurnId = '';
  const now = Date.now();
  for (let i = 1; i <= 1200; i += 1) {
    const tid = `turn_rt2_${i}`;
    if (i === 1) firstTurnId = tid;
    const prose = `第${i}回深链正文 CANARY_DEEP_${i}`;
    insTurn.run(tid, prevId, i, `动作${i}`, JSON.stringify({ text: `动作${i}`, directorMode: 'turbo' }), prose, now + i);
    insProseFts.run(tid, toChineseBigrams(prose));
    insEv.run(`ev_rt2_${i}`, tid, JSON.stringify({ type: 'meter_delta', meter: 'focus', delta: 0, reason: 'noop' }), now + i);
    insL1.run(`fm_rt2_${i}`, tid, i, i, `摘要${i}`, now + i);
    insL1Fts.run(`fm_rt2_${i}`, tid, toChineseBigrams(`摘要${i}`));
    insSnap.run(tid, '{}', now + i);
    if (i % 20 === 0) {
      insL2.run(`vol_rt2_${i / 20}`, tid, i / 20, i - 19, i, `卷${i / 20}`, '卷摘要', now + i);
    }
    if (i % 50 === 0) {
      insBm.run(`bm_rt2_${i}`, tid, now + i);
    }
    prevId = tid;
  }
  raw.prepare('UPDATE save_meta SET head_turn_id = ?').run(prevId);
  raw.exec('COMMIT');
  raw.close();

  const deepStore = new SaveStore(dbPath);
  try {
    assert.equal(deepStore.assertLinearTimeline().turnCount, 1201);
    const res = deepStore.deleteTurnAndDescendants({ turnId: firstTurnId });
    assert.equal(res.removedCount, 1200);
    assert.equal(res.meta.headTurnId, rootTurn.id);
    assert.deepEqual(deepStore.checkForeignKeys(), []);
    assert.equal(deepStore.assertLinearTimeline().turnCount, 1);
  } finally {
    deepStore.close();
  }

  assert.equal(countTableRows(dbPath, 'turns'), 1);
  assert.equal(countTableRows(dbPath, 'turns_prose_fts'), 1);
  assert.equal(countTableRows(dbPath, 'memory_l1'), 0);
  assert.equal(countTableRows(dbPath, 'memory_l1_fts'), 0);
  assert.equal(countTableRows(dbPath, 'memory_l2_volumes'), 0);
  assert.equal(countTableRows(dbPath, 'domain_events'), 0);
  assert.equal(countTableRows(dbPath, 'bookmarks'), 0);
  assert.equal(countTableRows(dbPath, 'turn_inspect_snapshots'), 0);
  console.log('✅ [R-T2] 1200 回合深链单句 DELETE 零递归限制、外键全净通过');
}

function buildSixTurnSaveWithFutureCanaries(wp: WorldPackStore, dbPath: string, meta: WorldPackMeta) {
  const store = new SaveStore(dbPath);
  const { rootTurn } = store.initNewSave({
    id: 'sv_regen',
    title: '重续测试档',
    worldPackId: meta.id,
    presetId: 'default',
    openingId: 'op1',
    openingProse: '第0回序幕：王都清晨。',
    initialState: makeInitialState(),
  });
  const turns: TurnRecord[] = [rootTurn];
  for (let i = 1; i <= 6; i += 1) {
    const isFuture = i >= 4;
    const canary = isFuture ? `CANARY_FUTURE_T${i}` : `PAST_SAFE_T${i}`;
    const t = store.appendTurn({
      parentId: turns[i - 1].id,
      userInput: `动作${i}_${canary}`,
      actionIntent: { text: `动作${i}_${canary}`, directorMode: 'turbo' },
      proseText: `第${i}回正文，出现${canary}以及寒铁军营线索。`,
      directorSheet: null,
      activatedLoreIds: ['ent_protagonist'],
      metrics: { proseChars: 30 },
    });
    store.appendDomainEvents(t.id, [
      {
        payload: {
          type: 'CLOCK_ADVANCED',
          daysDelta: 1,
          newYearCrossed: false,
          location: isFuture ? `未来地点_${canary}` : `过去地点_${i}`,
        },
        source: 'chronicler',
      },
      {
        payload: {
          type: 'METER_CHANGED',
          meterKey: 'focus',
          delta: isFuture ? -30 : -1,
          reason: canary,
        },
        source: 'chronicler',
      },
    ]);
    store.upsertFloorMemory({
      turnId: t.id,
      turnIndex: i,
      eraDate: `新历元年第${i}日`,
      elapsedDays: i,
      location: isFuture ? `未来地点_${canary}` : `过去地点_${i}`,
      summary: `第${i}回记忆_${canary}`,
      source: 'ai',
      presentEntities: ['沈砚', ...(isFuture ? [`未来人物_${canary}`] : [])],
      mentionedEntities: [],
      locations: [],
      keyActions: [],
      exactQuotes: [],
      commitments: isFuture ? [`未来承诺_${canary}`] : [],
      infoTransfers: [],
    });
    if (i === 5) {
      store.createBookmark(t.id, `未来收藏_${canary}`, ['future']);
      const tp = store.createCopilotTopic({ title: `未来话题_${canary}`, anchorTurnId: t.id });
      store.appendCopilotMessage({ topicId: tp.id, anchorTurnId: t.id, role: 'user', content: canary });
    }
    if (i === 6) {
      store.appendL2Volume({
        toTurnId: t.id,
        volumeIndex: 1,
        fromTurnIndex: 0,
        toTurnIndex: 6,
        title: `未来卷宗_${canary}`,
        summaryText: canary,
      });
    }
    turns.push(t);
  }
  return { store, turns, wp };
}

async function runRT3AndRT4(wp: WorldPackStore, meta: WorldPackMeta, tmpDir: string) {
  console.log('--- [R-T3 & R-T4] 重续零未来泄露、原子覆盖与失败/中止/冲突无损保留 ---');
  const dbPath = path.join(tmpDir, 'rt3_regen.sqlite');
  const { store, turns } = buildSixTurnSaveWithFutureCanaries(wp, dbPath, meta);
  const presetEngine = new PresetEngine(path.join(tmpDir, 'presets_rt3'));
  presetEngine.save(buildDefaultNativePreset());

  try {
    // R-T3a: 以 parent(turn4) = turn3 执行 Pass 0 与状态投影，严禁泄露 turn 4..6 的任何 Canary
    const parent3 = turns[3];
    const prefixTurns = store.getLineageTurns(parent3.id);
    assert.equal(prefixTurns.length, 4);
    const state3 = store.projectStateAt(parent3.id, meta);
    assert.equal(state3.world.location, '过去地点_3');
    assert.equal(state3.protagonist.meters.focus, 77);
    const compiled = await runPass0Compiler({
      worldPack: wp,
      meta,
      saveStore: store,
      state: state3,
      lineageTurns: prefixTurns,
      actionIntent: { text: '第4回重新行动 CANARY_FUTURE_T4 CANARY_FUTURE_T5', directorMode: 'turbo' },
      l1WindowTurnIds: new Set(prefixTurns.map((t) => t.id)),
      routerProviderOverride: 'local_graph_fts',
    });
    const compiledSerialized = JSON.stringify({
      recalled: compiled.recalledMemories,
      present: compiled.presentCharacterHints,
      snippets: Array.from(compiled.proseSnippetsByTurnId.entries()),
      entities: compiled.liveEntitiesText,
      loops: compiled.openLoopsText,
    });
    for (const canary of ['CANARY_FUTURE_T4', 'CANARY_FUTURE_T5', 'CANARY_FUTURE_T6']) {
      assert.equal(compiledSerialized.includes(canary), false, `R-T3: Pass 0 不得泄露 ${canary}`);
      assert.equal(
        store.searchProse({ q: canary, targetTurnId: parent3.id, limit: 10 }).hits.length,
        0,
        `R-T3: 前缀检索不得泄露 ${canary}`,
      );
    }

    // R-T4a: 过时 expectedRevision 必须抛出 RevisionConflictError 且库无损
    const snapBeforeFail = makeDbSnapshot(dbPath);
    assert.throws(
      () =>
        store.replaceTurnSuffixAtomic({
          targetTurnId: turns[4].id,
          expectedParentId: parent3.id,
          expectedRevision: store.getMeta().timelineRevision + 99,
          userInput: '冲突',
          actionIntent: { text: '冲突', directorMode: 'turbo' },
          proseText: '不应落盘',
          directorSheet: null,
          activatedLoreIds: [],
          metrics: {},
        }),
      (err) => err instanceof RevisionConflictError,
      'R-T4: 版本冲突必须抛出 RevisionConflictError',
    );
    assert.deepEqual(makeDbSnapshot(dbPath), snapBeforeFail, 'R-T4: 版本冲突后数据库必须毫发无损');

    // R-T4b: AbortSignal 已中止 / 模型请求失败 -> executeRegeneratePipeline 失败且旧时间线完整保留
    const abortCtrl = new AbortController();
    abortCtrl.abort();
    await assert.rejects(
      () =>
        executeRegeneratePipeline({
          worldPack: wp,
          saveStore: store,
          presetEngine,
          targetTurnId: turns[4].id,
          expectedRevision: store.getMeta().timelineRevision,
          routerProviderOverride: 'local_graph_fts',
          signal: abortCtrl.signal,
          emit: () => {},
        }),
      (err) => err instanceof Error,
      'R-T4: 中止信号触发时重续必须拒绝',
    );
    assert.deepEqual(makeDbSnapshot(dbPath), snapBeforeFail, 'R-T4: 中止后旧时间线必须完整无损保留');

    const origFetch = globalThis.fetch;
    try {
      globalThis.fetch = async () => new Response('upstream failure', { status: 502 });
      await assert.rejects(
        () =>
          executeRegeneratePipeline({
            worldPack: wp,
            saveStore: store,
            presetEngine,
            targetTurnId: turns[4].id,
            expectedRevision: store.getMeta().timelineRevision,
            routerProviderOverride: 'local_graph_fts',
            emit: () => {},
          }),
        (err) => err instanceof Error,
        'R-T4: 主笔失败时重续必须抛出错误',
      );
      assert.deepEqual(makeDbSnapshot(dbPath), snapBeforeFail, 'R-T4: 主笔失败后旧时间线必须完整无损保留');
    } finally {
      globalThis.fetch = origFetch;
    }

    // R-T3b: replaceTurnSuffixAtomic 成功原子替换第 4..6 回
    const revBefore = store.getMeta().timelineRevision;
    const replaced = store.replaceTurnSuffixAtomic({
      targetTurnId: turns[4].id,
      expectedParentId: parent3.id,
      expectedRevision: revBefore,
      userInput: turns[4].userInput,
      actionIntent: { text: turns[4].userInput, directorMode: 'turbo', directorNote: '新重续导演纸条' },
      proseText: '全新重续第4回正文：NEW_REGEN_PROSE_V2。',
      directorSheet: null,
      activatedLoreIds: ['ent_protagonist'],
      metrics: { proseChars: 24 },
      routingScores: { ent_protagonist: 1.0 },
      inspectSnapshot: makeInspectSnapshot('tmp_regen', 4, Date.now()),
    });

    assert.equal(replaced.newTurn.turnIndex, 4);
    assert.notEqual(replaced.newTurn.id, turns[4].id);
    assert.equal(replaced.meta.headTurnId, replaced.newTurn.id);
    assert.equal(replaced.meta.timelineRevision, revBefore + 1);
    assert.equal(replaced.uiState.readingTurnId, replaced.newTurn.id);
    assert.equal(replaced.uiState.draftText, '');
    assert.equal(store.assertLinearTimeline().turnCount, 5);
    assert.deepEqual(store.checkForeignKeys(), []);
    assert.equal(countTableRows(dbPath, 'turns'), 5);
    assert.equal(countTableRows(dbPath, 'turns_prose_fts'), 5);
    assert.equal(countTableRows(dbPath, 'memory_l2_volumes'), 0);
    assert.equal(countTableRows(dbPath, 'bookmarks'), 0);
    assert.equal(countTableRows(dbPath, 'copilot_topics'), 0);
    for (const canary of ['CANARY_FUTURE_T4', 'CANARY_FUTURE_T5', 'CANARY_FUTURE_T6']) {
      if (canary !== 'CANARY_FUTURE_T4') {
        assert.equal(store.searchProse({ q: canary, scope: 'all', limit: 10 }).hits.length, 0);
      }
    }
    // 确认旧 turn4 正文 Canary 已被新正文取代
    assert.equal(store.searchProse({ q: '未来地点_CANARY_FUTURE_T4', scope: 'all', limit: 10 }).hits.length, 0);
    assert.ok(store.searchProse({ q: 'NEW_REGEN_PROSE_V2', scope: 'all', limit: 10 }).hits.length >= 1);
  } finally {
    store.close();
  }
  console.log('✅ [R-T3 & R-T4] 重续零未来泄露、冲突/中止无损保留、原子覆盖全部通过');
}

async function runRT5(meta: WorldPackMeta, tmpDir: string) {
  console.log('--- [R-T5] 迟到 Pass 3 静默丢弃、互斥并发锁与 UI State CAS ---');
  const dbPath = path.join(tmpDir, 'rt5_conc.sqlite');
  const store = new SaveStore(dbPath);
  const { rootTurn } = store.initNewSave({
    id: 'sv_rt5',
    title: '并发边界测试',
    worldPackId: meta.id,
    presetId: 'default',
    openingId: 'op1',
    openingProse: '第0回。',
    initialState: makeInitialState(),
  });
  const t1 = store.appendTurn({
    parentId: rootTurn.id,
    userInput: '第1回',
    actionIntent: { text: '第1回', directorMode: 'turbo' },
    proseText: '第1回正文',
    directorSheet: null,
    activatedLoreIds: [],
    metrics: {},
  });
  const t2 = store.appendTurn({
    parentId: t1.id,
    userInput: '第2回',
    actionIntent: { text: '第2回', directorMode: 'turbo' },
    proseText: '第2回正文',
    directorSheet: null,
    activatedLoreIds: [],
    metrics: {},
  });

  // 1. 删除 t2 后，迟到的 commitTurnAftermathAtomic 与 appendL2Volume 保护
  store.deleteTurnAndDescendants({ turnId: t2.id });
  const lateCommit = store.commitTurnAftermathAtomic({
    turnId: t2.id,
    expectedProseVersion: 1,
    replaceExisting: true,
    events: [{ payload: { type: 'METER_CHANGED', meterKey: 'focus', delta: -5, reason: 'late' }, source: 'chronicler' }],
    options: [],
    guardrailAlerts: [],
  });
  assert.equal(lateCommit.committed, false);
  assert.equal(lateCommit.reason, 'turn_deleted');
  assert.equal(countTableRows(dbPath, 'domain_events'), 0);

  assert.throws(
    () =>
      store.appendL2Volume({
        toTurnId: t2.id,
        volumeIndex: 1,
        fromTurnIndex: 0,
        toTurnIndex: 2,
        title: '迟到卷宗',
        summaryText: '不应落盘',
      }),
    /FOREIGN KEY constraint failed|L2_TURN_DELETED/i,
    'R-T5: 迟到 L2 必须被外键或前置校验拒绝',
  );

  // 2. UI State CAS: 错误 baseTimelineRevision 拒收，正确版本放行
  const curRev = store.getMeta().timelineRevision;
  assert.throws(
    () => store.patchSaveUiState({ draftText: '过时草稿', baseTimelineRevision: curRev + 5 }),
    (err) => err instanceof RevisionConflictError,
    'R-T5: 过时 baseTimelineRevision 必须触发 RevisionConflictError',
  );
  const patchedUi = store.patchSaveUiState({ draftText: '有效草稿', baseTimelineRevision: curRev });
  assert.equal(patchedUi.draftText, '有效草稿');
  store.close();

  // 3. AftermathQueueManager: 删除导致的 FK 错误静默设为 aborted，不触发 onTurnFailed 与 error notice
  const q = new AftermathQueueManager();
  let failedHookCalled = false;
  await q.enqueue({
    saveId: 'sv_rt5_q',
    turnId: 'turn_gone',
    turnIndex: 2,
    proseVersion: 1,
    onTurnFailed: () => {
      failedHookCalled = true;
    },
    task: async () => {
      throw new Error('FOREIGN KEY constraint failed');
    },
  });
  const qStatus = q.getSaveStatus('sv_rt5_q').latest;
  assert.equal(qStatus?.state, 'aborted');
  assert.equal(failedHookCalled, false);
  assert.equal(qStatus?.notices?.length || 0, 0);

  // cancelTurnsFromIndex 抢占正在排队的后续回合
  let slowCancelledStarted = false;
  const pSlow = q.enqueue({
    saveId: 'sv_rt5_q2',
    turnId: 't_busy_1',
    turnIndex: 1,
    proseVersion: 1,
    task: async () => {
      await new Promise((r) => setTimeout(r, 80));
    },
  });
  const pQueued2 = q.enqueue({
    saveId: 'sv_rt5_q2',
    turnId: 't_busy_2',
    turnIndex: 2,
    proseVersion: 1,
    task: async () => {
      slowCancelledStarted = true;
    },
  });
  await q.cancelTurnsFromIndex('sv_rt5_q2', 2);
  await Promise.all([pSlow, pQueued2]);
  assert.equal(slowCancelledStarted, false, 'R-T5: 被取消后缀的排队场记任务不得执行');

  // 4. SaveMutationCoordinator 互斥并发锁验证
  let releaseFirst!: () => void;
  const firstLock = saveMutationCoordinator.runExclusive(
    'sv_lock_test',
    '测试占用',
    undefined,
    () =>
      new Promise<void>((resolve) => {
        releaseFirst = resolve;
      }),
  );
  await assert.rejects(
    () => saveMutationCoordinator.runExclusive('sv_lock_test', '二次抢占', undefined, async () => {}),
    (err) => err instanceof SaveBusyError,
    'R-T5: 同一存档并发写操作必须抛出 SaveBusyError',
  );
  releaseFirst();
  await firstLock;
  console.log('✅ [R-T5] 迟到写回拦截、队列静默中止、并发锁与 UI State CAS 全部通过');
}

async function runRT6(meta: WorldPackMeta, tmpDir: string) {
  console.log('--- [R-T6] VACUUM INTO 物理分叉克隆与双向绝对隔离测试 ---');
  const srcPath = path.join(tmpDir, 'rt6_src.sqlite');
  const src = new SaveStore(srcPath);
  const { rootTurn } = src.initNewSave({
    id: 'sv_rt6_src',
    title: '源存档',
    worldPackId: meta.id,
    presetId: 'default',
    openingId: 'op1',
    openingProse: '第0回序幕。',
    initialState: makeInitialState(),
  });
  const srcTurns: TurnRecord[] = [rootTurn];
  for (let i = 1; i <= 10; i += 1) {
    const t = src.appendTurn({
      parentId: srcTurns[i - 1].id,
      userInput: `动作${i}`,
      actionIntent: { text: `动作${i}`, directorMode: 'turbo' },
      proseText: `源线第${i}回正文_FORK_BODY_${i}`,
      directorSheet: null,
      activatedLoreIds: [],
      metrics: {},
    });
    src.upsertFloorMemory({
      turnId: t.id,
      turnIndex: i,
      eraDate: `第${i}日`,
      elapsedDays: i,
      location: '王都',
      summary: `源线第${i}回摘要`,
      source: 'ai',
      presentEntities: ['沈砚'],
      mentionedEntities: [],
      locations: [],
      keyActions: [],
      exactQuotes: [],
      commitments: [],
      infoTransfers: [],
    });
    if (i === 4 || i === 8) {
      src.appendL2Volume({
        toTurnId: t.id,
        volumeIndex: i / 4,
        fromTurnIndex: i - 3,
        toTurnIndex: i,
        title: `卷${i / 4}`,
        summaryText: '卷摘要',
      });
    }
    if (i === 3 || i === 9) {
      src.createBookmark(t.id, `书签${i}`, []);
      const tp = src.createCopilotTopic({ title: `话题${i}`, anchorTurnId: t.id });
      src.appendCopilotMessage({ topicId: tp.id, anchorTurnId: t.id, role: 'user', content: `问题${i}` });
    }
    srcTurns.push(t);
  }
  src.patchSaveUiState({ draftText: '源档草稿', readingTurnId: srcTurns[9].id });

  // 在第 5 回执行物理分叉
  const tmpClonePath = path.join(tmpDir, 'rt6_fork.sqlite.tmp');
  const finalForkPath = path.join(tmpDir, 'rt6_fork.sqlite');
  src.vacuumInto(tmpClonePath);
  const forkInit = new SaveStore(tmpClonePath);
  const { meta: forkMeta, targetTurnIndex } = forkInit.configureForkedClone({
    newSaveId: 'sv_rt6_fork',
    title: '源存档 · 第5回分叉',
    targetTurnId: srcTurns[5].id,
    sourceSaveId: 'sv_rt6_src',
    sourceTitle: '源存档',
  });
  assert.equal(targetTurnIndex, 5);
  assert.equal(forkMeta.headTurnId, srcTurns[5].id);
  assert.equal(forkMeta.timelineRevision, 0);
  assert.equal(forkMeta.forkedFromSaveId, 'sv_rt6_src');
  assert.equal(forkMeta.forkedFromTitle, '源存档');
  assert.equal(forkMeta.forkedFromTurnIndex, 5);
  forkInit.checkpointAndPrepareForMove();
  for (const suffix of ['-wal', '-shm']) {
    const sidecar = `${tmpClonePath}${suffix}`;
    if (fs.existsSync(sidecar)) fs.unlinkSync(sidecar);
  }
  fs.renameSync(tmpClonePath, finalForkPath);

  const fork = new SaveStore(finalForkPath);
  try {
    assert.deepEqual(fork.checkForeignKeys(), []);
    assert.equal(fork.assertLinearTimeline().turnCount, 6);
    assert.equal(fork.getSaveUiState().readingTurnId, srcTurns[5].id);
    assert.equal(fork.getSaveUiState().draftText, '');
    assert.equal(fork.searchProse({ q: '_FORK_BODY_9', scope: 'all', limit: 10 }).hits.length, 0);
    assert.equal(fork.getLineageL2Volumes(srcTurns[5].id).length, 1);
    assert.equal(fork.listBookmarksWithTurn(srcTurns[5].id).length, 1);
    assert.equal(fork.listCopilotTopics().length, 1);

    // 双向修改绝对隔离
    src.deleteTurnAndDescendants({ turnId: srcTurns[2].id });
    assert.equal(src.assertLinearTimeline().turnCount, 2);
    assert.equal(fork.assertLinearTimeline().turnCount, 6, 'R-T6: 源档硬回滚绝不得影响已分叉档案');

    const forkTurn6 = fork.appendTurn({
      parentId: srcTurns[5].id,
      userInput: '平行线继续推进',
      actionIntent: { text: '平行线继续推进', directorMode: 'turbo' },
      proseText: '平行线独立新第6回_INDEPENDENT_FORK',
      directorSheet: null,
      activatedLoreIds: [],
      metrics: {},
    });
    assert.equal(forkTurn6.turnIndex, 6);
    assert.equal(src.assertLinearTimeline().turnCount, 2, 'R-T6: 分叉档推进绝不得影响源档');
    assert.equal(src.searchProse({ q: '_INDEPENDENT_FORK', scope: 'all', limit: 10 }).hits.length, 0);
  } finally {
    fork.close();
    src.close();
  }
  console.log('✅ [R-T6] VACUUM INTO 物理分叉、元数据脱钩与双向绝对隔离通过');
}

async function runRT7(meta: WorldPackMeta, tmpDir: string) {
  console.log('--- [R-T7] L2 卷宗重叠/来源回溯防御、Abort 后拦截与人工记忆保护 ---');
  const dbPath = path.join(tmpDir, 'rt7_l2_mem.sqlite');
  const store = new SaveStore(dbPath);
  const { rootTurn } = store.initNewSave({
    id: 'sv_rt7',
    title: 'L2与人工记忆防线测试',
    worldPackId: meta.id,
    presetId: 'default',
    openingId: 'op1',
    openingProse: '第0回序幕。',
    initialState: makeInitialState(),
  });
  const turns: TurnRecord[] = [rootTurn];
  for (let i = 1; i <= 6; i += 1) {
    const t = store.appendTurn({
      parentId: turns[i - 1].id,
      userInput: `动作${i}`,
      actionIntent: { text: `动作${i}`, directorMode: 'turbo' },
      proseText: `第${i}回测试正文内容。`,
      directorSheet: null,
      activatedLoreIds: [],
      metrics: {},
    });
    turns.push(t);
  }

  // 1. 删除某回合后，携带 sourceTurnId 写入早先归档卷宗必须被 L2_TURN_DELETED 拦截
  const deletedTurnId = turns[6].id;
  store.deleteTurnAndDescendants({ turnId: deletedTurnId });
  assert.throws(
    () =>
      store.appendL2Volume(
        {
          toTurnId: turns[4].id,
          volumeIndex: 1,
          fromTurnIndex: 1,
          toTurnIndex: 4,
          title: '第一卷',
          summaryText: '被删除来源回合携带的迟到卷宗',
        },
        { sourceTurnId: deletedTurnId },
      ),
    /L2_TURN_DELETED/,
    'R-T7: 来源回合已被删除时 appendL2Volume 必须抛出 L2_TURN_DELETED',
  );

  // 2. 正常写入 [1, 4] 后，任何区间重叠（如 [3, 5] 或同区间 [1, 4]）必须抛出 L2_VOLUME_OVERLAP
  store.appendL2Volume(
    {
      toTurnId: turns[4].id,
      volumeIndex: 1,
      fromTurnIndex: 1,
      toTurnIndex: 4,
      title: '第一卷',
      summaryText: '有效卷宗摘要',
    },
    { sourceTurnId: turns[5].id },
  );
  assert.throws(
    () =>
      store.appendL2Volume({
        toTurnId: turns[5].id,
        volumeIndex: 2,
        fromTurnIndex: 3,
        toTurnIndex: 5,
        title: '重叠卷',
        summaryText: '重叠范围不应落盘',
      }),
    /L2_VOLUME_OVERLAP/,
    'R-T7: 跨重叠区间的 L2 卷宗必须抛出 L2_VOLUME_OVERLAP',
  );

  // 3. maybeCompressL2Volume 在模型响应期间遭遇 signal.abort() 时不得落盘
  const ac = new AbortController();
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    ac.abort();
    return new Response(
      JSON.stringify({
        id: 'msg_rt7_abort',
        type: 'message',
        role: 'assistant',
        content: [{ type: 'text', text: '{"title":"未提交卷","summaryText":"不应落盘"}' }],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  }) as typeof fetch;
  try {
    const compRes = await maybeCompressL2Volume({
      saveStore: store,
      lineageTurns: store.getLineageTurns(turns[5].id),
      latestTurnId: turns[5].id,
      force: true,
      signal: ac.signal,
    });
    assert.equal(compRes.created, false, 'R-T7: signal 中止后 maybeCompressL2Volume 绝不得创建卷宗');
    assert.equal(countTableRows(dbPath, 'memory_l2_volumes'), 1);
  } finally {
    globalThis.fetch = origFetch;
  }

  // 4. 人工编辑 (user) 与人工删除 (user_deleted) 记忆保护；仅 forceOverwriteUserMemory: true 可强制覆盖
  const targetTurn = turns[2];
  const userMem = store.upsertFloorMemory({
    turnId: targetTurn.id,
    turnIndex: targetTurn.turnIndex,
    eraDate: '新历元年一月初三',
    elapsedDays: 2,
    location: '王都·东街',
    summary: '玩家手工精修摘要_USER_LOCK',
    source: 'user',
    presentEntities: ['沈砚'],
    mentionedEntities: [],
    locations: [],
    keyActions: [],
    exactQuotes: [],
    commitments: [],
    infoTransfers: [],
  });
  store.commitTurnAftermathAtomic({
    turnId: targetTurn.id,
    expectedProseVersion: targetTurn.proseVersion,
    replaceExisting: true,
    events: [],
    options: [],
    guardrailAlerts: [],
    floorMemory: {
      turnId: targetTurn.id,
      turnIndex: targetTurn.turnIndex,
      eraDate: '新历元年一月初三',
      elapsedDays: 2,
      location: '王都·东街',
      summary: 'AI试图覆盖_SHOULD_NOT_WIN',
      source: 'ai',
      presentEntities: ['沈砚'],
      mentionedEntities: [],
      locations: [],
      keyActions: [],
      exactQuotes: [],
      commitments: [],
      infoTransfers: [],
    },
  });
  let latestMem = store.getLineageFloorMemories(targetTurn.id).find((m) => m.turnId === targetTurn.id);
  assert.equal(latestMem?.summary, '玩家手工精修摘要_USER_LOCK');
  assert.equal(latestMem?.source, 'user');

  store.deleteFloorMemory(userMem.id);
  store.commitTurnAftermathAtomic({
    turnId: targetTurn.id,
    expectedProseVersion: targetTurn.proseVersion,
    replaceExisting: true,
    events: [],
    options: [],
    guardrailAlerts: [],
    floorMemory: {
      turnId: targetTurn.id,
      turnIndex: targetTurn.turnIndex,
      eraDate: '新历元年一月初三',
      elapsedDays: 2,
      location: '王都·东街',
      summary: 'AI试图复活已删记忆',
      source: 'ai',
      presentEntities: ['沈砚'],
      mentionedEntities: [],
      locations: [],
      keyActions: [],
      exactQuotes: [],
      commitments: [],
      infoTransfers: [],
    },
  });
  const checkDb = new DatabaseSync(dbPath, { readOnly: true });
  const deletedRow = checkDb.prepare('SELECT summary, source FROM memory_l1 WHERE turn_id = ?').get(targetTurn.id) as
    | { summary: string; source: string }
    | undefined;
  checkDb.close();
  assert.equal(deletedRow?.source, 'user_deleted', 'R-T7: 常规重跑不得覆盖 user_deleted 软删标记');

  store.commitTurnAftermathAtomic({
    turnId: targetTurn.id,
    expectedProseVersion: targetTurn.proseVersion,
    replaceExisting: true,
    forceOverwriteUserMemory: true,
    events: [],
    options: [],
    guardrailAlerts: [],
    floorMemory: {
      turnId: targetTurn.id,
      turnIndex: targetTurn.turnIndex,
      eraDate: '新历元年一月初三',
      elapsedDays: 2,
      location: '王都·东街',
      summary: '显式重提取覆盖结果_FORCED',
      source: 'ai',
      presentEntities: ['沈砚'],
      mentionedEntities: [],
      locations: [],
      keyActions: [],
      exactQuotes: [],
      commitments: [],
      infoTransfers: [],
    },
  });
  latestMem = store.getLineageFloorMemories(targetTurn.id).find((m) => m.turnId === targetTurn.id);
  assert.equal(latestMem?.summary, '显式重提取覆盖结果_FORCED');
  assert.equal(latestMem?.source, 'ai');

  store.close();
  console.log('✅ [R-T7] L2 防重/来源校验/Abort 拦截与人工记忆保护全部通过');
}

async function runRT8(meta: WorldPackMeta, tmpDir: string) {
  console.log('--- [R-T8] 切换开篇版本号递增、Turn 0 Copilot 清理与 FTS 同步 ---');
  const dbPath = path.join(tmpDir, 'rt8_opening.sqlite');
  const store = new SaveStore(dbPath);
  const { rootTurn } = store.initNewSave({
    id: 'sv_rt8',
    title: '切开篇测试',
    worldPackId: meta.id,
    presetId: 'default',
    openingId: 'op1',
    openingProse: '旧开篇序幕_OLD_OPENING_CANARY。',
    initialState: makeInitialState(),
  });
  const revBefore = store.getMeta().timelineRevision;
  const topic0 = store.createCopilotTopic({ title: '序幕问询', anchorTurnId: rootTurn.id });
  store.appendCopilotMessage({
    topicId: topic0.id,
    anchorTurnId: rootTurn.id,
    role: 'user',
    content: '关于旧开篇的问题',
  });
  assert.equal(store.searchProse({ q: 'OLD_OPENING_CANARY', scope: 'all', limit: 10 }).hits.length, 1);

  const switched = store.switchOpening({
    openingId: 'op2',
    openingProse: '全新开篇序幕_NEW_OPENING_CANARY。',
    initialState: makeInitialState(),
    title: '切开篇新标题',
  });
  assert.equal(switched.meta.timelineRevision, revBefore + 1, 'R-T8: switchOpening 必须递增 timelineRevision');
  assert.equal(store.listCopilotTopics().length, 0, 'R-T8: 切换开篇必须清除绑定 Turn 0 的 Copilot 话题');
  assert.equal(countTableRows(dbPath, 'copilot_messages'), 0);
  assert.equal(store.searchProse({ q: 'OLD_OPENING_CANARY', scope: 'all', limit: 10 }).hits.length, 0);
  assert.equal(store.searchProse({ q: 'NEW_OPENING_CANARY', scope: 'all', limit: 10 }).hits.length, 1);
  assert.deepEqual(store.checkForeignKeys(), []);

  store.close();
  console.log('✅ [R-T8] 切换开篇版本号递增、Copilot 清理与 FTS 同步通过');
}

async function runRT9() {
  console.log('--- [R-T9] Copilot Abort+Await 同步排空与 AftermathQueue 状态清理 ---');
  let copilotCleaned = false;
  const ac = new AbortController();
  let resolveDone!: () => void;
  const donePromise = new Promise<void>((resolve) => {
    resolveDone = resolve;
  });
  ac.signal.addEventListener('abort', () => {
    setTimeout(() => {
      copilotCleaned = true;
      resolveDone();
    }, 35);
  });
  saveMutationCoordinator.registerCopilotAbort('sv_rt9', ac, donePromise);
  await saveMutationCoordinator.abortAndWaitCopilotForSave('sv_rt9');
  assert.equal(ac.signal.aborted, true);
  assert.equal(copilotCleaned, true, 'R-T9: abortAndWaitCopilotForSave 必须等待流彻底收尾后再返回');

  const q = new AftermathQueueManager();
  await q.enqueue({
    saveId: 'sv_rt9_q',
    turnId: 'turn_1',
    turnIndex: 1,
    proseVersion: 1,
    task: async () => {},
  });
  assert.equal(q.getSaveStatus('sv_rt9_q').latest?.turnIndex, 1);
  // 截断 minTurnIndex=2 时，turnIndex=1 状态保留；截断 minTurnIndex=1 时清空
  q.clearStatusFromTurnIndex('sv_rt9_q', 2);
  assert.equal(q.getSaveStatus('sv_rt9_q').latest?.turnIndex, 1);
  q.clearStatusFromTurnIndex('sv_rt9_q', 1);
  assert.equal(q.getSaveStatus('sv_rt9_q').latest, null);

  await q.enqueue({
    saveId: 'sv_rt9_q',
    turnId: 'turn_2',
    turnIndex: 2,
    proseVersion: 1,
    task: async () => {},
  });
  assert.equal(q.getSaveStatus('sv_rt9_q').latest?.turnIndex, 2);
  q.clearStatusForSave('sv_rt9_q');
  assert.equal(q.getSaveStatus('sv_rt9_q').latest, null);
  console.log('✅ [R-T9] Copilot Abort+Await 与 AftermathQueue 状态清理全部通过');
}

async function main() {
  console.log('🧪 启动造梦工坊 v0.6.0 线性时间线 / 物理回滚 / 覆盖重续 / 独立分叉 验收套件...\n');
  assert.equal(SAVE_SCHEMA_VERSION, 8);
  const tmpDir = createTempDir();
  const wpPath = path.join(tmpDir, 'wp.sqlite');
  const wp = new WorldPackStore(wpPath);
  const meta = makeMeta();
  wp.writeBundle({
    meta,
    initialState: makeInitialState(),
    openings: [{ id: 'op1', title: '开篇', description: '', content: '第0回序幕。' }],
    entities: makeEntities(),
    relations: [],
  });

  try {
    await runRT1(wpPath, meta, tmpDir);
    await runRT2(meta, tmpDir);
    await runRT3AndRT4(wp, meta, tmpDir);
    await runRT5(meta, tmpDir);
    await runRT6(meta, tmpDir);
    await runRT7(meta, tmpDir);
    await runRT8(meta, tmpDir);
    await runRT9();
    console.log('\n🎉 R-T1 ~ R-T9 全部通过！');
  } finally {
    try {
      wp.close();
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
  console.error('❌ verify-timeline-rollback failed:', err);
  process.exit(1);
});
