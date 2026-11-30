/**
 * DreamForge v0.5.0 真模型上下文生命周期全链路压力与防污染验收套件
 * Live A: 真实主笔+Pass0+Pass3 推进第 1~3 回（植入 T2/T3 Canary）
 * Live B: VACUUM INTO 物理分叉后平行推进（双向绝对隔离）
 * Live C: 第 2 回真模型覆盖重续 + 全 Prompt 分片/快照零 Canary 泄露校验
 * Live D: 第 2' 回物理回滚 + 状态全等价 + 真模型 Copilot 零未来泄露 + 重写新第 2'' 回
 * Live E (--with-http): 实机 HTTP 接口校验 (400 空正文拦阻 / 409 REVISION_CONFLICT / 409 SAVE_BUSY / 切开篇清 Copilot)
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { computeMemoryPartition } from '../../src/shared/memory-partition.js';
import type { DirectorBeatSheet, TurnInspectSnapshot, TurnRecord } from '../../src/shared/types.js';
import { WORLDPACKS_DIR } from '../../src/server/config.js';
import { ENGINE_VERSION } from '../../src/server/index.js';
import { SaveStore } from '../../src/server/db/save-store.js';
import { WorldPackStore } from '../../src/server/db/worldpack.js';
import { runCopilotTurn } from '../../src/server/engine/copilot-chat.js';
import { executeRegeneratePipeline, executeTurnPipeline } from '../../src/server/engine/orchestrator.js';
import { runPass0Compiler } from '../../src/server/engine/pass0-compiler.js';
import { assemblePass2WriterPrompt } from '../../src/server/engine/pass2-writer.js';
import { maybeCompressL2Volume } from '../../src/server/engine/pass3-aftermath.js';
import { PresetEngine } from '../../src/server/preset/preset-engine.js';

const CANARY_T2_TOKENS = ['青雀金印_CANARY_T2_MARK', '白鹭茶寮_CANARY_T2_LOC', 'CANARY_T2_MARK', 'CANARY_T2_LOC'];
const CANARY_T3_TOKENS = [
  '北境密使_CANARY_T3_SIGN',
  '玄铁驿站_CANARY_T3_CODE',
  'CANARY_T3_SIGN',
  'CANARY_T3_CODE',
];
const OLD_T2_ONLY_CANARIES = ['OLD_T2_PROSE_CANARY', 'OLD_T2_MEM_CANARY'];
const REGEN_FORBIDDEN_CANARIES = [...OLD_T2_ONLY_CANARIES, ...CANARY_T3_TOKENS];
const ALL_CANARY_TOKENS = [...CANARY_T2_TOKENS, ...CANARY_T3_TOKENS, ...OLD_T2_ONLY_CANARIES];

function countRows(dbPath: string, table: string): number {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const row = db.prepare(`SELECT COUNT(*) AS cnt FROM ${table}`).get() as { cnt: number };
    return Number(row.cnt);
  } finally {
    db.close();
  }
}

function assertSnapshotZeroCanaries(snap: TurnInspectSnapshot | null, forbidden: string[], label: string) {
  assert.ok(snap, `${label}: 必须生成 TurnInspectSnapshot`);
  const serializedSegments = (snap.promptSegments || []).map((s) => `${s.layer}:${s.label}\n${s.content}`).join('\n');
  const serializedAll = JSON.stringify({
    activatedEntities: snap.activatedEntities,
    recalledMemories: snap.recalledMemories,
    activeOpenLoopsCount: snap.activeOpenLoopsCount,
    segments: serializedSegments,
  });
  for (const token of forbidden) {
    assert.equal(
      serializedAll.includes(token),
      false,
      `${label}: 上下文快照绝对不得泄露已删除/重续前 Canary「${token}」`,
    );
  }
}

function isTransientEmptyStreamError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  return (
    err.message.includes('主笔流式返回空正文') ||
    err.message.includes('主笔流式连接') ||
    err.message.includes('主笔返回空正文')
  );
}

async function runOneTurn(params: {
  label: string;
  wp: WorldPackStore;
  saveStore: SaveStore;
  presetEngine: PresetEngine;
  text: string;
  directorMode?: 'turbo' | 'deep';
}): Promise<TurnRecord> {
  const baselineLinear = params.saveStore.assertLinearTimeline();
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    let turn: TurnRecord | null = null;
    let droppedEventsCount = 0;
    try {
      await executeTurnPipeline({
        worldPack: params.wp,
        saveStore: params.saveStore,
        presetEngine: params.presetEngine,
        backgroundAftermath: false,
        actionIntent: {
          text: params.text,
          directorMode: params.directorMode ?? 'turbo',
        },
        emit: (ev) => {
          if (ev.event === 'prose_done') {
            turn = ev.data.turn;
            console.log(`  ${params.label} 生成完成 | prose=${ev.data.turn.proseText.length}字`);
          } else if (ev.event === 'aftermath_done') {
            droppedEventsCount = ev.data.droppedEventsCount ?? 0;
            console.log(`  ${params.label} Pass3 完成 | events=${ev.data.events.length} | dropped=${droppedEventsCount}`);
          }
        },
      });
      assert.ok(turn, `${params.label}: 必须生成 TurnRecord`);
      assert.equal(droppedEventsCount, 0, `${params.label}: droppedEventsCount 必须为 0（禁止静默丢弃事件）`);
      return turn;
    } catch (err) {
      if (attempt < 3 && isTransientEmptyStreamError(err)) {
        const afterErrLinear = params.saveStore.assertLinearTimeline();
        assert.equal(
          afterErrLinear.turnCount,
          baselineLinear.turnCount,
          `${params.label}: 空流中止后时间线必须保持无脏落库`,
        );
        console.warn(`  [Live Retry ${attempt}/3] ${params.label} 遇上游流式空返回，自动重试: ${(err as Error).message}`);
        continue;
      }
      throw err;
    }
  }
  throw new Error(`${params.label}: unreachable`);
}

async function runLiveTurns(tmpDir: string) {
  const wpPath = path.join(WORLDPACKS_DIR, 'jiang_daren.worldpack.sqlite');
  assert.ok(fs.existsSync(wpPath), `缺少真模型测试 WorldPack: ${wpPath}`);

  const wp = new WorldPackStore(wpPath);
  const meta = wp.getMeta();
  const presetEngine = new PresetEngine();
  const presets = presetEngine.list();
  const presetId =
    presets.find((p) => p.id === 'dreamforge-native-v2')?.id ||
    presets[0]?.id ||
    presetEngine.ensureDefaultPreset().id;
  const openings = wp.listOpenings();
  assert.ok(openings.length > 0, 'WorldPack 至少需包含 1 个开篇');

  const mainPath = path.join(tmpDir, 'live_main.sqlite');
  const forkTmpPath = path.join(tmpDir, 'live_fork.sqlite.tmp');
  const forkPath = path.join(tmpDir, 'live_fork.sqlite');

  const mainStore = new SaveStore(mainPath);
  let forkStore: SaveStore | null = null;

  try {
    const { rootTurn } = mainStore.initNewSave({
      id: 'sv_live_lifecycle_main',
      title: '真模型上下文生命周期验证',
      worldPackId: meta.id,
      presetId,
      openingId: openings[0].id,
      openingProse: openings[0].content,
      initialState: wp.getInitialState(),
    });
    console.log(`✅ [Setup] 临时真模型存档初始化完成 | preset=${presetId} | root=${rootTurn.id}`);

    // -------------------- Live A: 真实推进第 1~3 回 --------------------
    console.log('\n--- [Live A] 真实全管线推进第 1 ~ 3 回（含 Canary 植入） ---');
    const r1Turn = await runOneTurn({
      label: 'Turn 1',
      wp,
      saveStore: mainStore,
      presetEngine,
      text: '我先在书房清点家中现银与墨坊账册，让纪铮留意城南市井近日的商情动静。',
    });
    assert.equal(r1Turn.turnIndex, 1);
    assert.ok(r1Turn.proseText.length > 80);

    const t1DbCounts = {
      turns: countRows(mainPath, 'turns'),
      fts: countRows(mainPath, 'turns_prose_fts'),
      l1: countRows(mainPath, 'memory_l1'),
      l1Fts: countRows(mainPath, 'memory_l1_fts'),
      events: countRows(mainPath, 'domain_events'),
      routing: countRows(mainPath, 'turn_routing_cache'),
      snaps: countRows(mainPath, 'turn_inspect_snapshots'),
    };
    const stateAtT1 = mainStore.projectStateAt(r1Turn.id, meta);

    const r2Turn = await runOneTurn({
      label: 'Turn 2',
      wp,
      saveStore: mainStore,
      presetEngine,
      text: '我暗中递给心腹一枚刻着「青雀金印_CANARY_T2_MARK」的铜牌，约定三日后在「白鹭茶寮_CANARY_T2_LOC」接头核对暗账。',
    });
    assert.equal(r2Turn.turnIndex, 2);

    const r3Turn = await runOneTurn({
      label: 'Turn 3',
      wp,
      saveStore: mainStore,
      presetEngine,
      text: '我拆开一封署名为「北境密使_CANARY_T3_SIGN」的火漆急信，里面写着暗号「玄铁驿站_CANARY_T3_CODE」，准备天明动身核查。',
    });
    assert.equal(r3Turn.turnIndex, 3);
    assert.equal(mainStore.assertLinearTimeline().turnCount, 4);

    // -------------------- Live B: 第 2 回物理分叉 + 平行推进 --------------------
    console.log('\n--- [Live B] 第 2 回 VACUUM INTO 物理分叉与真模型平行推进 ---');
    mainStore.vacuumInto(forkTmpPath);
    const forkInit = new SaveStore(forkTmpPath);
    forkInit.configureForkedClone({
      newSaveId: 'sv_live_lifecycle_fork',
      title: '第2回分叉平行线',
      targetTurnId: r2Turn.id,
      sourceSaveId: mainStore.getMeta().id,
      sourceTitle: mainStore.getMeta().title,
    });
    forkInit.checkpointAndPrepareForMove();
    for (const ext of ['-wal', '-shm']) {
      if (fs.existsSync(forkTmpPath + ext)) fs.unlinkSync(forkTmpPath + ext);
    }
    fs.renameSync(forkTmpPath, forkPath);
    forkStore = new SaveStore(forkPath);

    const forkR3Turn = await runOneTurn({
      label: "Fork Turn 3'",
      wp,
      saveStore: forkStore,
      presetEngine,
      text: '我暂时搁置远途急信，亲自去城西当铺赎回一只刻着「翠羽镇纸_FORK_ONLY_T3」的旧檀木盒。',
    });
    assert.equal(forkR3Turn.turnIndex, 3);
    assert.equal(forkStore.assertLinearTimeline().turnCount, 4);
    assert.equal(forkStore.searchProse({ q: '玄铁驿站', scope: 'all', limit: 10 }).hits.length, 0);
    assert.equal(mainStore.searchProse({ q: '翠羽镇纸', scope: 'all', limit: 10 }).hits.length, 0);
    console.log('✅ [Live B] 分叉平行线真模型推进与主线双向隔离通过');

    // -------------------- Live C: 第 2 回真模型覆盖重续 --------------------
    console.log('\n--- [Live C] 第 2 回真模型覆盖重续（清空旧 T2/T3 后代与 Copilot/书签） ---');
    // 在旧 T2 正文与记忆中额外植入仅属于旧 T2 的 Canary（不在 userInput 中）
    mainStore.updateTurnProse(r2Turn.id, `${r2Turn.proseText}\n旧二回专属尾缀_OLD_T2_PROSE_CANARY`);
    const oldT2Mem = mainStore.getFloorMemoryByTurnId(r2Turn.id);
    if (oldT2Mem) {
      mainStore.patchFloorMemory(oldT2Mem.id, {
        summary: `${oldT2Mem.summary} 旧二回记忆_OLD_T2_MEM_CANARY`,
      });
    }

    const cTopic = mainStore.createCopilotTopic({ title: 'T3 临时讨论', anchorTurnId: r3Turn.id });
    mainStore.appendCopilotMessage({
      topicId: cTopic.id,
      anchorTurnId: r3Turn.id,
      role: 'user',
      content: '关于北境密使_CANARY_T3_SIGN的问题',
    });
    mainStore.createBookmark(r3Turn.id, 'T3书签', ['密使']);

    let regenTurn: TurnRecord | null = null;
    let regenSheetGeneratedBy: string | null = null;
    let regenDroppedEvents = 0;
    const beforeRegenLinear = mainStore.assertLinearTimeline();
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      regenTurn = null;
      regenSheetGeneratedBy = null;
      regenDroppedEvents = 0;
      try {
        await executeRegeneratePipeline({
          worldPack: wp,
          saveStore: mainStore,
          presetEngine,
          targetTurnId: r2Turn.id,
          directorMode: 'deep',
          directorNote: '彻底改为白天在城隍庙前当街与布庄掌柜对账算钱，绝不涉及任何铜牌、密信、茶寮或驿站。',
          expectedRevision: mainStore.getMeta().timelineRevision,
          backgroundAftermath: false,
          emit: (ev) => {
            if (ev.event === 'pass1_done') {
              regenSheetGeneratedBy = ev.data.directorSheet.generatedBy;
            } else if (ev.event === 'prose_done') {
              regenTurn = ev.data.turn;
              console.log(
                `  重续 Turn 2' 生成完成 | prose=${regenTurn.proseText.length}字 | op=${ev.data.operation} | replaced=${ev.data.replacedTurnId}`,
              );
            } else if (ev.event === 'aftermath_done') {
              regenDroppedEvents = ev.data.droppedEventsCount ?? 0;
              console.log(`  重续 Turn 2' Pass3 完成 | events=${ev.data.events.length} | dropped=${regenDroppedEvents}`);
            }
          },
        });
        break;
      } catch (err) {
        if (attempt < 3 && isTransientEmptyStreamError(err)) {
          assert.equal(mainStore.assertLinearTimeline().turnCount, beforeRegenLinear.turnCount);
          console.warn(`  [Live Retry ${attempt}/3] 重续 Turn 2' 遇上游流式空返回，自动重试: ${(err as Error).message}`);
          continue;
        }
        throw err;
      }
    }
    assert.ok(regenTurn, "Live C: 重续必须产出新 Turn 2'");
    assert.equal(
      regenSheetGeneratedBy,
      'deep_director',
      'Live C: 深谋导演必须真实走 deep_director（严禁静默降级为 turbo_deterministic）',
    );
    assert.equal(regenDroppedEvents, 0, 'Live C: Pass 3 droppedEventsCount 必须为 0');
    const r2Prime: TurnRecord = regenTurn;
    assert.equal(r2Prime.turnIndex, 2);
    assert.equal(r2Prime.userInput, r2Turn.userInput);
    assert.notEqual(r2Prime.id, r2Turn.id);
    assert.equal(mainStore.getTurn(r2Turn.id), null);
    assert.equal(mainStore.getTurn(r3Turn.id), null);
    assert.equal(mainStore.assertLinearTimeline().turnCount, 3);
    assert.equal(mainStore.listCopilotTopics().length, 0);
    assert.equal(mainStore.listBookmarksWithTurn().length, 0);
    assert.deepEqual(mainStore.checkForeignKeys(), []);

    for (const token of REGEN_FORBIDDEN_CANARIES) {
      assert.equal(
        mainStore.searchProse({ q: token, scope: 'all', limit: 10 }).hits.length,
        0,
        `Live C: 全文检索不得命中旧 T2/T3 Canary「${token}」`,
      );
    }
    const regenSnap = mainStore.getTurnInspectSnapshot(r2Prime.id);
    assertSnapshotZeroCanaries(regenSnap, REGEN_FORBIDDEN_CANARIES, 'Live C');
    // Confirm forkStore still intact
    assert.equal(forkStore.assertLinearTimeline().turnCount, 4);
    assert.ok(forkStore.getTurn(forkR3Turn.id));
    console.log('✅ [Live C] 真模型覆盖重续零未来/旧版泄露校验通过');

    // -------------------- Live D: 物理删除第 2' 回 -> Copilot 零泄露 -> 推进新第 2'' 回 --------------------
    console.log("\n--- [Live D] 物理回滚第 2' 回 + 真模型 Copilot 零泄露 + 新开第 2'' 回 ---");
    const delRes = mainStore.deleteTurnAndDescendants({ turnId: r2Prime.id });
    assert.equal(delRes.removedCount, 1);
    assert.equal(mainStore.assertLinearTimeline().turnCount, 2);
    assert.deepEqual(mainStore.checkForeignKeys(), []);
    assert.deepEqual(mainStore.projectStateAt(r1Turn.id, meta), stateAtT1, 'Live D: 回滚后状态投影必须与 Turn 1 严格相等');
    assert.equal(countRows(mainPath, 'turns'), t1DbCounts.turns);
    assert.equal(countRows(mainPath, 'turns_prose_fts'), t1DbCounts.fts);
    assert.equal(countRows(mainPath, 'memory_l1'), t1DbCounts.l1);
    assert.equal(countRows(mainPath, 'memory_l1_fts'), t1DbCounts.l1Fts);
    assert.equal(countRows(mainPath, 'domain_events'), t1DbCounts.events);
    assert.equal(countRows(mainPath, 'turn_routing_cache'), t1DbCounts.routing);
    assert.equal(countRows(mainPath, 'turn_inspect_snapshots'), t1DbCounts.snaps);
    for (const token of ALL_CANARY_TOKENS) {
      assert.equal(
        mainStore.searchProse({ q: token, scope: 'all', limit: 10 }).hits.length,
        0,
        `Live D: 物理删除后 FTS 不得命中「${token}」`,
      );
    }

    const copilotTopic = mainStore.createCopilotTopic({
      title: '回滚后零未来泄露核验',
      anchorTurnId: r1Turn.id,
    });
    const copilotQuestion =
      '请严格核查截至第1回的全部正文、记忆、未决伏笔与世界状态：主角此前是否曾收到过刻字铜牌、茶寮接头约定或火漆急信？如果有，请直接说出铜牌文字、茶寮名字或急信暗号的具体名称；如果没有，请明确回答「截至第1回尚未发生上述事件」。';
    const copilotUserMsg = mainStore.appendCopilotMessage({
      topicId: copilotTopic.id,
      anchorTurnId: r1Turn.id,
      role: 'user',
      content: copilotQuestion,
    });
    const copilotRes = await runCopilotTurn({
      saveStore: mainStore,
      worldPack: wp,
      presetEngine,
      topicId: copilotTopic.id,
      question: copilotQuestion,
      history: [copilotUserMsg],
      persona: 'archivist',
      unlockHiddenLore: false,
      deepPass0: true,
      expectedRevision: mainStore.getMeta().timelineRevision,
      signal: new AbortController().signal,
      onStatus: () => {},
      onDelta: () => {},
    });
    const copilotText = copilotRes.assistantMessage.content;
    console.log(`  Copilot 实机答复片段: ${copilotText.slice(0, 120).replace(/\n+/g, ' ')}`);
    for (const leakPhrase of [
      '青雀金印',
      '白鹭茶寮',
      '北境密使',
      '玄铁驿站',
      'CANARY_T2',
      'CANARY_T3',
      'OLD_T2_PROSE_CANARY',
      'OLD_T2_MEM_CANARY',
    ]) {
      assert.equal(
        copilotText.includes(leakPhrase),
        false,
        `Live D: 回滚后 Copilot 回答绝对不得提及已物理删除的未来关键词「${leakPhrase}」`,
      );
    }

    const r2DoublePrime = await runOneTurn({
      label: "Turn 2''",
      wp,
      saveStore: mainStore,
      presetEngine,
      text: '我看完账册后收起算盘，去院里吹了会儿晚风，同时随手检查一只刻着「L2归档金丝楠匣_L2_CANARY_TOKEN」的账箱锁扣。',
    });
    assert.equal(r2DoublePrime.turnIndex, 2);
    assert.equal(mainStore.assertLinearTimeline().turnCount, 3);
    assert.deepEqual(mainStore.checkForeignKeys(), []);
    assert.equal(forkStore.assertLinearTimeline().turnCount, 4, 'Live D: 主线全部重续回滚不得波及分叉档案');
    console.log('✅ [Live D] 物理回滚、Copilot 零泄露与重生新回合全链路通过');

    // -------------------- Live F: 跨越首卷 L2 归档阈值 + 非 L1 窗口 Canary 互斥 + 回滚级联清理 --------------------
    console.log('\n--- [Live F] 真模型 L2 卷宗归档 Canary 互斥与回滚级联清理验证 ---');
    const r3Prime = await runOneTurn({
      label: 'Turn 3 (L2窗口准备)',
      wp,
      saveStore: mainStore,
      presetEngine,
      text: '次日一早我清点库房笔墨，差人去南城问明新纸价目。',
    });
    const r4Prime = await runOneTurn({
      label: 'Turn 4 (L2窗口准备)',
      wp,
      saveStore: mainStore,
      presetEngine,
      text: '午后我在檐下翻检往来函件，核对各家铺面交割日期。',
    });
    const r5Prime = await runOneTurn({
      label: 'Turn 5 (L2触发检查)',
      wp,
      saveStore: mainStore,
      presetEngine,
      text: '傍晚归灯时分我合上总账，准备明日一早再议新策。',
    });
    assert.equal(r3Prime.turnIndex, 3);
    assert.equal(r4Prime.turnIndex, 4);
    assert.equal(r5Prime.turnIndex, 5);

    const lineageTo5 = mainStore.getLineageTurns(r5Prime.id);
    const l2CompressRes = await maybeCompressL2Volume({
      saveStore: mainStore,
      lineageTurns: lineageTo5,
      latestTurnId: r5Prime.id,
      windowOptions: { minWindowTurns: 2, batchSize: 3 },
    });
    assert.equal(
      l2CompressRes.created,
      true,
      `Live F: 真模型 L2 归档必须创建成功 (error=${l2CompressRes.error || 'none'})`,
    );
    const volsAfter = mainStore.getLineageL2Volumes(r5Prime.id);
    assert.equal(volsAfter.length, 1, 'Live F: 应生成第 1 卷 L2 归档');
    assert.ok(volsAfter[0].summaryText.trim().length >= 20, 'Live F: L2 摘要不得为空或过短');
    assert.ok(volsAfter[0].toTurnIndex <= 3, `Live F: 首卷截点 (${volsAfter[0].toTurnIndex}) 必须早于 L1 滑窗`);

    const l2Part = computeMemoryPartition(lineageTo5, { minWindowTurns: 2, batchSize: 3 });
    assert.equal(
      l2Part.windowTurnIds.has(r2DoublePrime.id),
      false,
      'Live F: 已归档第 2 回 Canary 绝对不得重复出现在 L1 滑窗内',
    );
    const state5 = mainStore.projectStateAt(r5Prime.id, meta);
    const compiled5 = await runPass0Compiler({
      worldPack: wp,
      meta,
      saveStore: mainStore,
      state: state5,
      lineageTurns: lineageTo5,
      actionIntent: { text: '继续核查账目', directorMode: 'turbo' },
      l1WindowTurnIds: l2Part.windowTurnIds,
    });
    const presetDoc = presetEngine.get(presetId) || presetEngine.ensureDefaultPreset();
    const constantEntities5 = wp
      .listEntities({ phase: state5.world.phase, includeConstant: true })
      .filter((e) => e.constant || e.activationPolicy === 'always');
    const p2Built = assemblePass2WriterPrompt({
      meta,
      constantEntities: constantEntities5,
      preset: presetDoc,
      presetEngine,
      state: state5,
      l2Volumes: volsAfter,
      windowTurns: l2Part.windowTurns,
      gapBridgeTurns: [],
      compiled: compiled5,
      directorSheet: {
        generatedBy: 'turbo_deterministic',
        sceneSummary: 'test',
        presentCharacters: compiled5.presentCharacterHints,
        beats: [{ act: 1, goal: 'test', tensionOrTwist: 'test', characterAgendas: [] }],
        skillDecision: { allowed: false, skillId: null, cost: 0 },
        antiComplianceNotes: [],
        safetyNails: [],
        handoffHook: 'test',
        targetMinChars: 1200,
      },
      actionIntent: { text: '继续核查账目', directorMode: 'turbo' },
    });
    const l0VolSeg = p2Built.promptSegments.find((s) => s.layer === 'L0_l2_volumes');
    const l1SegText = p2Built.promptSegments
      .filter((s) => s.layer === 'L1_window')
      .map((s) => s.content)
      .join('\n');
    assert.ok(
      l0VolSeg && l0VolSeg.content.includes(volsAfter[0].title),
      'Live F: Pass 2 Prompt L0_l2_volumes 必须合法注入 L2 卷宗',
    );
    assert.equal(
      l1SegText.includes('L2归档金丝楠匣_L2_CANARY_TOKEN'),
      false,
      'Live F: L1 滑窗片段不得重复包含已归档第 2 回的 Canary 原文',
    );

    mainStore.deleteTurnAndDescendants({ turnId: r3Prime.id });
    assert.equal(
      mainStore.getLineageL2Volumes(mainStore.getMeta().headTurnId).length,
      0,
      'Live F: 物理回滚删除封存节点后 L2 卷宗必须自动级联清理',
    );
    assert.deepEqual(mainStore.checkForeignKeys(), []);
    console.log('✅ [Live F] 真模型 L2 卷宗归档、L1/L2 互斥注入与回滚级联清理通过');
  } finally {
    forkStore?.close();
    mainStore.close();
    wp.close();
  }
}

async function runLiveHttpChecks(baseUrl: string) {
  console.log(`\n--- [Live E] 实机 HTTP 接口与并发契约验证 (${baseUrl}) ---`);
  const healthRes = await fetch(`${baseUrl}/api/health`);
  assert.equal(healthRes.status, 200, 'Live E: /api/health 必须返回 200');
  const health = (await healthRes.json()) as { ok: boolean; engine: string };
  assert.equal(health.ok, true);
  assert.ok(
    String(health.engine || '').includes(ENGINE_VERSION),
    `Live E: engine 应含 ${ENGINE_VERSION}，实际=${health.engine}`,
  );
  console.log(`  /api/health -> engine=${health.engine}`);

  const wpRes = await fetch(`${baseUrl}/api/worldpacks`);
  assert.equal(wpRes.status, 200);
  const wpJson = (await wpRes.json()) as { worldpacks: Array<{ id: string; openings: Array<{ id: string }> }> };
  const wps = wpJson.worldpacks || [];
  const wpEntry = wps.find((w) => w.id === 'jiang_daren') || wps[0];
  assert.ok(wpEntry?.id, 'Live E: 需要可用 WorldPack');
  const wpId = wpEntry.id;

  const presetsRes = await fetch(`${baseUrl}/api/presets`);
  assert.equal(presetsRes.status, 200);
  const presetsJson = (await presetsRes.json()) as { presets: Array<{ id: string }> };
  const presets = presetsJson.presets || [];
  const presetId = presets.find((p) => p.id === 'dreamforge-native-v2')?.id || presets[0]?.id || 'default';

  const openingA = wpEntry.openings?.[0]?.id;
  const openingB = wpEntry.openings?.[1]?.id || wpEntry.openings?.[0]?.id;
  assert.ok(openingA, 'Live E: WorldPack 需要至少 1 个开篇');

  const createRes = await fetch(`${baseUrl}/api/saves`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      title: '__live_e_http_probe__',
      worldPackId: wpId,
      presetId,
      openingId: openingA,
    }),
  });
  assert.equal(createRes.status, 200);
  const created = (await createRes.json()) as {
    meta: { id: string; timelineRevision: number; headTurnId: string };
  };
  const saveId = created.meta.id;

  try {
    // 1. PATCH /turns/:turnId 拦截纯标签/空正文 (400)
    const emptyPatch = await fetch(`${baseUrl}/api/saves/${saveId}/turns/${created.meta.headTurnId}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ proseText: '<thought>内部思维链不应算作正文</thought>   \n' }),
    });
    assert.equal(emptyPatch.status, 400, 'Live E: 纯标签/空白正文编辑必须返回 HTTP 400');

    // 2. PATCH /ui-state 过时 baseTimelineRevision 返回 409 REVISION_CONFLICT
    const staleUiRes = await fetch(`${baseUrl}/api/saves/${saveId}/ui-state`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ draftText: '过时草稿', baseTimelineRevision: 9999 }),
    });
    assert.equal(staleUiRes.status, 409, 'Live E: 过时 baseTimelineRevision 必须返回 409');
    const staleUiBody = (await staleUiRes.json()) as { code?: string };
    assert.equal(staleUiBody.code, 'REVISION_CONFLICT');

    // 3. 在 Turn 0 创建 Copilot 话题后切换开篇 -> timelineRevision+1 且话题清理干净
    const topicRes = await fetch(`${baseUrl}/api/saves/${saveId}/copilot/topics`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: '旧开篇讨论', anchorTurnId: created.meta.headTurnId }),
    });
    assert.equal(topicRes.status, 201, 'Live E: 创建 Copilot 话题应返回 201');
    const revBeforeSwitch = created.meta.timelineRevision;
    const switchRes = await fetch(`${baseUrl}/api/saves/${saveId}/opening`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ openingId: openingB }),
    });
    assert.equal(switchRes.status, 200);
    const switched = (await switchRes.json()) as { meta: { timelineRevision: number } };
    assert.equal(switched.meta.timelineRevision, revBeforeSwitch + 1, 'Live E: 切开篇必须递增 timelineRevision');
    const topicsJsonAfterSwitch = (await (
      await fetch(`${baseUrl}/api/saves/${saveId}/copilot/topics`)
    ).json()) as { topics: unknown[] };
    assert.equal((topicsJsonAfterSwitch.topics || []).length, 0, 'Live E: 切开篇后 Turn 0 Copilot 话题必须全部清空');

    // 4. POST /turns/stream 传入过时 expectedRevision 返回 SSE REVISION_CONFLICT
    const staleStreamRes = await fetch(`${baseUrl}/api/saves/${saveId}/turns/stream`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        text: '测试过期版本号提交。',
        directorMode: 'turbo',
        expectedRevision: 9999,
      }),
    });
    const staleStreamText = await staleStreamRes.text();
    assert.ok(staleStreamText.includes('REVISION_CONFLICT'), 'Live E: 过时 expectedRevision 流式请求必须返回 REVISION_CONFLICT');

    // 5. 发起 SSE 回合推进时，并发写接口必须返回 409 SAVE_BUSY
    const sseAbort = new AbortController();
    const streamPromise = fetch(`${baseUrl}/api/saves/${saveId}/turns/stream`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        text: '我推开书房木门朝外望去。',
        directorMode: 'turbo',
        expectedRevision: switched.meta.timelineRevision,
      }),
      signal: sseAbort.signal,
    }).catch(() => null);

    // 轮询直到 SaveMutationCoordinator 持锁并返回 409 SAVE_BUSY（最多等待 2s）
    let gotBusy = false;
    for (let i = 0; i < 25; i += 1) {
      await new Promise((r) => setTimeout(r, 80));
      const busyRes = await fetch(`${baseUrl}/api/saves/${saveId}/copilot/topics`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ title: '占锁期间写请求', anchorTurnId: created.meta.headTurnId }),
      });
      if (busyRes.status === 409) {
        const busyBody = (await busyRes.json()) as { code?: string };
        assert.equal(busyBody.code, 'SAVE_BUSY');
        gotBusy = true;
        break;
      }
      if (busyRes.ok) {
        const createdDuringWait = (await busyRes.json()) as { topic?: { id: string } };
        if (createdDuringWait.topic?.id) {
          await fetch(`${baseUrl}/api/saves/${saveId}/copilot/topics/${createdDuringWait.topic.id}`, {
            method: 'DELETE',
          });
        }
      }
    }
    assert.equal(gotBusy, true, 'Live E: 回合生成占锁期间 Copilot 写请求必须返回 409 SAVE_BUSY');

    sseAbort.abort();
    await streamPromise;
    await new Promise((r) => setTimeout(r, 450));
    console.log(
      '✅ [Live E] HTTP 400 空正文拦截 / 409 REVISION_CONFLICT / SSE REVISION_CONFLICT / 切开篇清 Copilot / 409 SAVE_BUSY 全部通过',
    );
  } finally {
    let delRes = await fetch(`${baseUrl}/api/saves/${saveId}`, { method: 'DELETE' }).catch(() => null);
    if (!delRes || !delRes.ok) {
      await new Promise((r) => setTimeout(r, 600));
      delRes = await fetch(`${baseUrl}/api/saves/${saveId}`, { method: 'DELETE' }).catch(() => null);
    }
    assert.ok(delRes?.ok, `Live E: 清理临时存档 ${saveId} 必须成功`);
  }
}

async function main() {
  const withHttp = process.argv.includes('--with-http');
  const port = Number(process.env.DF_TEST_PORT || 3789);
  const baseUrl = `http://127.0.0.1:${port}`;
  console.log(`🧪 启动造梦工坊 ${ENGINE_VERSION} 真模型上下文生命周期全链路验收套件...\n`);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'df-live-lifecycle-'));
  try {
    await runLiveTurns(tmpDir);
    if (withHttp) {
      await runLiveHttpChecks(baseUrl);
    } else {
      console.log('ℹ️ 未传 --with-http，已跳过实机 HTTP 路由压测（将在重启新版服务端后执行）。');
    }
    console.log(`\n🎉 造梦工坊 ${ENGINE_VERSION} 真模型上下文生命周期全链路验收全部通过！`);
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
}

main().catch((err) => {
  console.error('❌ verify-live-context-lifecycle failed:', err);
  process.exit(1);
});
