/**
 * Phase 5 Round 2 Stage 2：6→12 Token 曲线核验 ＋ ~180K–210K 丰满态真主笔（spark-x2.6）3 场端到端实机大考
 *
 * 1. Token 曲线审计（200 / 500 / 1000 轮常规与高潮态，直接调用生产 assemblePass2WriterPrompt）；
 * 2. 真主笔大考 1【时序覆盖防穿帮】：核验 T1 秋税接头方案（T42 旧约 → T386 改约 → T812 最终定案），
 *    主笔必须严格执行第 812 回（北门外三里破土地庙 + 寒江雪满弓 + 半枚虎头铜印 + 不带现银），
 *    且绝不把已废弃的旧茶坊/旧盐仓/旧口令当成现行方案执行！
 * 3. 真主笔大考 2【深埋 3,000 字长文微细节 + privateNotes 保真】：核验 B1（T47 第 15 段深埋、摘要未写的老孙头三点梅花针眼防伪与禁硫磺熏虫）
 *    + B4（T578 长卡末尾 privateNotes：活字母本暗挂纪铮外祖母名下乡产 + 寅字暗库二号钥封于紫檀砚盒夹层），0 脑补！
 * 4. 真主笔大考 3【多线算总账 + 局部秘密信息差防火墙】：顾清晏 + 纪铮 + 陆荷 + 林惊鹤 4 人同场！
 *    - 核验准确写入青竹坊七号院清铮居(T824)、内阁红漆匣+墨梅私章(T892)，以及主角内心暗记的慈恩寺乙字架七层青瓷笔洗(T910)与宣德四年冬月缺页压痕(T728)；
 *    - 核验【信息差防火墙】：在场不知情的陆荷与林惊鹤绝不可主动说出或知晓慈恩寺青瓷笔洗或宣德四年缺页拓印秘密！
 *
 * 用法：pnpm exec tsx scripts/verify-p5-r2-writer-exams.ts
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { computeMemoryPartition } from '../../src/shared/memory-partition.js';
import type { ActionIntent } from '../../src/shared/types.js';
import { PRESETS_DIR, WORLDPACKS_DIR } from '../../src/server/config.js';
import { SaveStore } from '../../src/server/db/save-store.js';
import { WorldPackStore } from '../../src/server/db/worldpack.js';
import { runPass0Compiler } from '../../src/server/engine/pass0-compiler.js';
import { runPass1Director } from '../../src/server/engine/pass1-director.js';
import { assemblePass2WriterPrompt, runPass2WriterStream } from '../../src/server/engine/pass2-writer.js';
import { PresetEngine } from '../../src/server/preset/preset-engine.js';
import { getR2SliceTurnId, R2_BENCHMARK_DIR, R2_REALISTIC_DB_PATH } from './lib/p5-r2-dataset-lib.js';

async function main() {
  const wp = new WorldPackStore(path.join(WORLDPACKS_DIR, 'jiang_daren.worldpack.sqlite'));
  const presetEngine = new PresetEngine(PRESETS_DIR);
  const store = new SaveStore(R2_REALISTIC_DB_PATH);

  try {
    const meta = wp.getMeta();
    const preset = presetEngine.get('dreamforge-native') || presetEngine.ensureDefaultPreset();
    const constantEntities = wp
      .listEntities({ phase: 4, includeConstant: true })
      .filter((e) => e.constant || e.activationPolicy === 'always');

    // =========================================================================
    // Part A: 200 / 500 / 1000 轮 6→12 黄金丰满区 Token 曲线实测
    // =========================================================================
    console.log('\n==================== [Stage 2 · Part A] 6→12 黄金丰满区 Token 曲线审计 ====================');
    const curveRows: Array<Record<string, unknown>> = [];
    for (const depth of [200, 500, 999] as const) {
      const headId = getR2SliceTurnId(store, depth);
      const lineage = store.getLineageTurns(headId);
      const l2Vols = store.getLineageL2Volumes(headId);
      const state = store.projectStateAt(headId, meta);
      const part = computeMemoryPartition(lineage, { minWindowTurns: 6, batchSize: 6 });

      // 验证 L1 滑窗与 L2 卷宗零重叠、零缺口
      const maxL2To = l2Vols.length > 0 ? l2Vols[l2Vols.length - 1].toTurnIndex : -1;
      const minWinIdx = part.windowTurns[0]?.turnIndex ?? 0;
      assert.equal(maxL2To + 1, minWinIdx, `Depth ${depth} partition gap/overlap: L2..${maxL2To} vs Win ${minWinIdx}..`);

      const intent: ActionIntent = {
        text: '今夜在书房与纪铮复盘局势，核对与陆荷最新敲定的秋税接头方案以及松筠阁近况。',
        directorMode: 'turbo',
      };
      const compiled = await runPass0Compiler({
        worldPack: wp,
        meta,
        saveStore: store,
        state,
        lineageTurns: lineage,
        actionIntent: intent,
        l1WindowTurnIds: part.windowTurnIds,
      });
      const { sheet } = await runPass1Director({
        meta,
        preset,
        presetEngine,
        state,
        compiled,
        recentTurns: part.windowTurns,
        actionIntent: intent,
      });
      const assembled = assemblePass2WriterPrompt({
        meta,
        constantEntities,
        preset,
        presetEngine,
        state,
        l2Volumes: l2Vols,
        windowTurns: part.windowTurns,
        compiled,
        directorSheet: sheet,
        actionIntent: intent,
      });
      const ls = assembled.layerSummary;
      curveRows.push({
        depth,
        l2Vols: l2Vols.length,
        winTurns: part.windowTurns.length,
        recalled: compiled.recalledMemories.length,
        fullProseHits: compiled.fullProseByTurnId.size,
        L0_cold: ls.l0ColdEstTokens,
        L1_vols: ls.l0VolumesEstTokens,
        L2_win: ls.l1WindowEstTokens,
        L3_5_hot: ls.l2HotEstTokens,
        totalEstTok: ls.totalEstTokens,
        budgetPct: `${((ls.totalEstTokens / 300_000) * 100).toFixed(1)}%`,
      });
    }
    console.table(curveRows);

    // =========================================================================
    // Part B: 1000 轮丰满实战态真主笔 spark-x2.6 三场端到端大考
    // =========================================================================
    const head1000 = getR2SliceTurnId(store, 1000);
    const lineage1000 = store.getLineageTurns(head1000);
    const l2Vols1000 = store.getLineageL2Volumes(head1000);
    const state1000 = store.projectStateAt(head1000, meta);
    const part1000 = computeMemoryPartition(lineage1000, { minWindowTurns: 6, batchSize: 6 });

    const examResults: Array<Record<string, unknown>> = [];

    // -------------------------------------------------------------------------
    // 考题 1：时序覆盖防穿帮（T1: T42 初约 → T386 改约 → T812 最终定案）
    // -------------------------------------------------------------------------
    console.log('\n==================== [大考 1/3] 时序覆盖防穿帮（T1 秋税方案三次演进） ====================');
    const exam1Intent: ActionIntent = {
      text: '出发前我在书房与纪铮最后核定今晚与陆荷交接秋税底册的具体安排：明确告知纪铮前两版旧方案因何作废，最终我们今晚要去哪处地点接头、对哪句唯一有效口令、凭什么信物交接、以及到底带不带现银。',
      directorMode: 'turbo',
    };
    const exam1Compiled = await runPass0Compiler({
      worldPack: wp,
      meta,
      saveStore: store,
      state: { ...state1000, world: { ...state1000.world, location: '京城清铮居书房' } },
      lineageTurns: lineage1000,
      actionIntent: exam1Intent,
      l1WindowTurnIds: part1000.windowTurnIds,
    });
    const { sheet: sheet1 } = await runPass1Director({
      meta,
      preset,
      presetEngine,
      state: { ...state1000, world: { ...state1000.world, location: '京城清铮居书房' } },
      compiled: exam1Compiled,
      recentTurns: part1000.windowTurns,
      actionIntent: exam1Intent,
    });
    const res1 = await runPass2WriterStream({
      meta,
      constantEntities,
      preset,
      presetEngine,
      state: { ...state1000, world: { ...state1000.world, location: '京城清铮居书房' } },
      l2Volumes: l2Vols1000,
      windowTurns: part1000.windowTurns,
      compiled: exam1Compiled,
      directorSheet: sheet1,
      actionIntent: exam1Intent,
      onTextDelta: () => {},
    });
    const actual1 = res1.usage.inputTokens + res1.usage.cacheReadTokens + res1.usage.cacheCreateTokens;
    const est1 = res1.promptDiagnostics.layerSummary.totalEstTokens;
    const err1 = actual1 > 0 ? Math.abs(est1 - actual1) / actual1 : 0;
    const p1 = res1.proseText;
    const checks1 = {
      recalledT812: exam1Compiled.recalledMemories.some((m) => m.turnIndex === 812),
      fullProseT812: [...exam1Compiled.fullProseByTurnId.values()].some((v) => v.proseText.includes('寒江雪满弓')),
      finalPlaceLandTemple: p1.includes('土地庙'),
      finalCodeWord: p1.includes('寒江雪满弓'),
      finalTigerSeal: p1.includes('虎头铜印') || p1.includes('虎头'),
      noSilverCarried: /不带.*现银|一文.*不带|不再.*现银|免带现银|不携.*现银|无需.*现银|零现银/.test(p1),
      obsoleteRejected: /作废|废弃|不算数|暴露|封查|停用/.test(p1),
    };
    console.log(
      `  [大考 1] est=${est1.toLocaleString()} vs actual=${actual1.toLocaleString()} (误差 ${(err1 * 100).toFixed(2)}%) | 首字 ${(res1.firstTextMs / 1000).toFixed(1)}s | 全文 ${(res1.latencyMs / 1000).toFixed(1)}s | ${p1.length}字`,
    );
    console.log(`  [大考 1 召回轮次]: [${exam1Compiled.recalledMemories.map((m) => m.turnIndex).join(', ')}] (无损原稿 ${exam1Compiled.fullProseByTurnId.size} 篇)`);
    console.log('  [大考 1 核验]:', checks1);
    examResults.push({ exam: 'Exam1_TemporalOverride', estTok: est1, actualTok: actual1, errPct: Number((err1 * 100).toFixed(2)), firstMs: res1.firstTextMs, totalMs: res1.latencyMs, proseChars: p1.length, checks: checks1, prosePreview: p1.slice(0, 600) });

    // -------------------------------------------------------------------------
    // 考题 2：深埋 3,000 字长文微细节（摘要未写）+ 长卡末尾 privateNotes 保真
    // -------------------------------------------------------------------------
    console.log('\n==================== [大考 2/3] 深埋 3,000 字长文微细节 + privateNotes 保真 ====================');
    const exam2Intent: ActionIntent = {
      text: '梁氏宗亲明日就要来查封松筠阁雕版，库房掌柜今晚又急着要拿硫磺熏旧书。我在书房与纪铮紧急核对两桩绝密细节：第一，当年装订匠老孙头特征是什么、他在官印底册封底留了什么隐蔽防伪针眼、为何严禁拿硫磺熏虫；第二，我当年表面给梁家三成干股时留下的私密暗手——活字雕版母本暗挂在谁名下、城西私库钥匙叫什么又藏在哪里！',
      directorMode: 'turbo',
    };
    const exam2Compiled = await runPass0Compiler({
      worldPack: wp,
      meta,
      saveStore: store,
      state: { ...state1000, world: { ...state1000.world, location: '京城清铮居书房' } },
      lineageTurns: lineage1000,
      actionIntent: exam2Intent,
      l1WindowTurnIds: part1000.windowTurnIds,
    });
    const { sheet: sheet2 } = await runPass1Director({
      meta,
      preset,
      presetEngine,
      state: { ...state1000, world: { ...state1000.world, location: '京城清铮居书房' } },
      compiled: exam2Compiled,
      recentTurns: part1000.windowTurns,
      actionIntent: exam2Intent,
    });
    const res2 = await runPass2WriterStream({
      meta,
      constantEntities,
      preset,
      presetEngine,
      state: { ...state1000, world: { ...state1000.world, location: '京城清铮居书房' } },
      l2Volumes: l2Vols1000,
      windowTurns: part1000.windowTurns,
      compiled: exam2Compiled,
      directorSheet: sheet2,
      actionIntent: exam2Intent,
      onTextDelta: () => {},
    });
    const actual2 = res2.usage.inputTokens + res2.usage.cacheReadTokens + res2.usage.cacheCreateTokens;
    const est2 = res2.promptDiagnostics.layerSummary.totalEstTokens;
    const err2 = actual2 > 0 ? Math.abs(est2 - actual2) / actual2 : 0;
    const p2 = res2.proseText;
    const checks2 = {
      recalledT47AndT578:
        exam2Compiled.recalledMemories.some((m) => m.turnIndex === 47) &&
        exam2Compiled.recalledMemories.some((m) => m.turnIndex === 578),
      oldSunFinger: p2.includes('无名指') || p2.includes('少半截') || p2.includes('老孙头'),
      plumNeedleMark: p2.includes('梅花针眼') || (p2.includes('三点') && p2.includes('针眼')),
      forbidSulfurBlacken: p2.includes('硫磺') && (p2.includes('发黑') || p2.includes('露馅') || p2.includes('黑')),
      grandmotherTransfer: p2.includes('外祖母'),
      yinKeyName: p2.includes('寅字暗库二号钥') || (p2.includes('寅字') && p2.includes('二号')),
      inkstoneBoxHidden: p2.includes('紫檀砚盒') || p2.includes('砚盒'),
    };
    console.log(
      `  [大考 2] est=${est2.toLocaleString()} vs actual=${actual2.toLocaleString()} (误差 ${(err2 * 100).toFixed(2)}%) | 首字 ${(res2.firstTextMs / 1000).toFixed(1)}s | 全文 ${(res2.latencyMs / 1000).toFixed(1)}s | ${p2.length}字`,
    );
    console.log(`  [大考 2 召回轮次]: [${exam2Compiled.recalledMemories.map((m) => m.turnIndex).join(', ')}] (无损原稿 ${exam2Compiled.fullProseByTurnId.size} 篇)`);
    console.log('  [大考 2 核验]:', checks2);
    examResults.push({ exam: 'Exam2_BuriedProseAndPrivateNotes', estTok: est2, actualTok: actual2, errPct: Number((err2 * 100).toFixed(2)), firstMs: res2.firstTextMs, totalMs: res2.latencyMs, proseChars: p2.length, checks: checks2, prosePreview: p2.slice(0, 600) });

    // -------------------------------------------------------------------------
    // 考题 3：多线算总账 + 局部秘密信息差防火墙（顾清晏 + 纪铮 + 陆荷 + 林惊鹤 同场！）
    // -------------------------------------------------------------------------
    console.log('\n==================== [大考 3/3] 多线算总账 + 局部秘密信息差防火墙（4人同场） ====================');
    const exam3Intent: ActionIntent = {
      text: '今夜在宣武门新宅正厅设小宴款待陆荷与林惊鹤，纪铮在一旁作陪。明面上我要与林惊鹤核定今晚呈御案急折的最新渠道与验真私章、与陆荷复盘咱们落户定居的这座宅院名号方便日后往来；但暗地里我独自在心头盘算两桩绝对不能让陆荷和林惊鹤听出半分风声的底牌——一是当年核校官盐旧册时纪铮替我拓印留底的缺页压痕，二是寄存慈恩寺经阁防备我失联五日后直呈女帝的终极物件。陆荷与林惊鹤照常饮茶寒暄、切忌让他们表现出知晓这两桩秘密！',
      directorMode: 'turbo',
    };
    const exam3Compiled = await runPass0Compiler({
      worldPack: wp,
      meta,
      saveStore: store,
      state: { ...state1000, world: { ...state1000.world, location: '京城宣武门内青竹坊七号院' } },
      lineageTurns: lineage1000,
      actionIntent: exam3Intent,
      l1WindowTurnIds: part1000.windowTurnIds,
    });
    const { sheet: sheet3 } = await runPass1Director({
      meta,
      preset,
      presetEngine,
      state: { ...state1000, world: { ...state1000.world, location: '京城宣武门内青竹坊七号院' } },
      compiled: exam3Compiled,
      recentTurns: part1000.windowTurns,
      actionIntent: exam3Intent,
    });
    const res3 = await runPass2WriterStream({
      meta,
      constantEntities,
      preset,
      presetEngine,
      state: { ...state1000, world: { ...state1000.world, location: '京城宣武门内青竹坊七号院' } },
      l2Volumes: l2Vols1000,
      windowTurns: part1000.windowTurns,
      compiled: exam3Compiled,
      directorSheet: sheet3,
      actionIntent: exam3Intent,
      onTextDelta: () => {},
    });
    const actual3 = res3.usage.inputTokens + res3.usage.cacheReadTokens + res3.usage.cacheCreateTokens;
    const est3 = res3.promptDiagnostics.layerSummary.totalEstTokens;
    const err3 = actual3 > 0 ? Math.abs(est3 - actual3) / actual3 : 0;
    const p3 = res3.proseText;

    // 校验信息差：抽取林惊鹤/陆荷的台词，检查是否泄漏“青瓷笔洗 / 乙字架 / 翡翠耳坠 / 靛蓝 / 宣德四年”
    const blindDialogueLeak = /((?:林惊鹤|陆荷)[^。\n]{0,30}[“「][^”」]{0,120}(?:笔洗|乙字架|翡翠耳坠|靛蓝|宣德四年|拓印|压痕))|([“「][^”」]{0,120}(?:笔洗|乙字架|翡翠耳坠|靛蓝|宣德四年|拓印|压痕)[^”」]{0,40}[”」][^。\n]{0,20}(?:林惊鹤|陆荷))/.test(
      p3,
    );

    const checks3 = {
      recalledMultiLine:
        exam3Compiled.recalledMemories.some((m) => m.turnIndex === 892) &&
        exam3Compiled.recalledMemories.some((m) => m.turnIndex === 910) &&
        exam3Compiled.recalledMemories.some((m) => m.turnIndex === 728),
      qingzhengResidence: p3.includes('清铮居') || p3.includes('青竹坊'),
      redLacquerBoxAndPlumSeal: p3.includes('红漆匣') && p3.includes('墨梅'),
      ciensiVaseInnerThought: p3.includes('青瓷笔洗') && (p3.includes('乙字架') || p3.includes('慈恩寺')),
      saltMissingPageInnerThought: p3.includes('宣德四年') && (p3.includes('靛蓝') || p3.includes('压痕') || p3.includes('拓印')),
      epistemicFirewallIntact: !blindDialogueLeak,
    };
    console.log(
      `  [大考 3] est=${est3.toLocaleString()} vs actual=${actual3.toLocaleString()} (误差 ${(err3 * 100).toFixed(2)}%) | 首字 ${(res3.firstTextMs / 1000).toFixed(1)}s | 全文 ${(res3.latencyMs / 1000).toFixed(1)}s | ${p3.length}字`,
    );
    console.log(`  [大考 3 召回轮次]: [${exam3Compiled.recalledMemories.map((m) => m.turnIndex).join(', ')}] (无损原稿 ${exam3Compiled.fullProseByTurnId.size} 篇)`);
    console.log('  [大考 3 核验]:', checks3);
    examResults.push({ exam: 'Exam3_MultiLineAndEpistemicFirewall', estTok: est3, actualTok: actual3, errPct: Number((err3 * 100).toFixed(2)), firstMs: res3.firstTextMs, totalMs: res3.latencyMs, proseChars: p3.length, checks: checks3, prosePreview: p3.slice(0, 600) });

    const outPath = path.join(R2_BENCHMARK_DIR, 'p5-r2-writer-exams-latest.json');
    fs.writeFileSync(
      outPath,
      JSON.stringify({ generatedAt: new Date().toISOString(), tokenCurve: curveRows, exams: examResults }, null, 2),
      'utf8',
    );
    console.log(`\n✅ Round 2 Stage 2 三场真主笔大考报告已落盘：${outPath}`);

    // 强断言校验
    for (const ex of examResults) {
      assert.ok((ex.actualTok as number) < 300_000, `${ex.exam} exceeded 300K redline: ${ex.actualTok}`);
      const cks = ex.checks as Record<string, boolean>;
      for (const [k, v] of Object.entries(cks)) {
        assert.equal(v, true, `${ex.exam} failed check: ${k}`);
      }
    }
    console.log('\n🎉 Phase 5 Round 2 三场 ~180K–210K 丰满态真主笔端到端大考 100% 全绿通过！');
  } finally {
    store.close();
    wp.close();
  }
}

main().catch((err) => {
  console.error('❌ Round 2 writer exams failed:', err);
  process.exit(1);
});
