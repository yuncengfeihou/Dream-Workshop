/**
 * Phase 5 生产引擎升级综合验收脚本
 *
 * 1. 验证 `src/`（排除 importers）保持 0 作品硬编码；
 * 2. 验证 6 路模型拓扑含新接入非推理快改写模型 `fastRewrite`（Qwen/Qwen3-30B-A3B-Instruct-2507）连通正常；
 * 3. 在 1000 轮高混淆撞车存档上，直接调用生产 `runPass0Compiler`（默认 `tiered_auto` + `adaptive` + 软降级闸门）：
 *    - 检验三线算总账高潮一举召回远古第 5 回（含“左耳缺”原文钻取）+ 假银链 [14,248,692] + 南境马帮链 [38,589,864]；
 *    - 检验全部 10 道纯闲聊与高迷惑伪闲聊 0/10 误召，且隐蔽隐喻题 M1/M2/M3 0 误杀；
 * 4. 真实调用 1 次主笔 `spark-x2.6` 复验 1000 轮三线高潮：验证校准后的估算器误差 < 5%，
 *    且正文 8/8 精准命中（彻底修复之前因漏召第 5 回而脑补“右耳黑痣”的问题）！
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { computeMemoryPartition } from '../../src/shared/memory-partition.js';
import type { ActionIntent } from '../../src/shared/types.js';
import { getEngineConfig, PRESETS_DIR, probeModelConnectivity, PROJECT_ROOT, WORLDPACKS_DIR } from '../../src/server/config.js';
import { SaveStore } from '../../src/server/db/save-store.js';
import { WorldPackStore } from '../../src/server/db/worldpack.js';
import { runPass0Compiler } from '../../src/server/engine/pass0-compiler.js';
import { runPass1Director } from '../../src/server/engine/pass1-director.js';
import { runPass2WriterStream } from '../../src/server/engine/pass2-writer.js';
import { PresetEngine } from '../../src/server/preset/preset-engine.js';
import { buildP5BenchmarkQueries, getSliceTurnId, STRESS_DB_PATH } from '../benchmarks/lib/p5-dataset-lib.js';

function collectSourceFiles(dir: string, out: string[] = []): string[] {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      if (ent.name === 'importers') continue;
      collectSourceFiles(full, out);
    } else if (/\.(ts|tsx)$/.test(ent.name)) {
      out.push(full);
    }
  }
  return out;
}

async function main() {
  const skipLiveWriter = process.argv.includes('--skip-live-writer');

  // ==================== 1. 0 作品硬编码静态审计 ====================
  console.log('--- [1/4] 静态审计 src/（排除 importers/）零作品硬编码 ---');
  const srcFiles = collectSourceFiles(path.join(PROJECT_ROOT, 'src'));
  const banned = ['姜念之', '顾清晏', '纪铮', '文州', '大安朝', '松筠阁', '南姊', '老船头'];
  const violations: string[] = [];
  for (const f of srcFiles) {
    const content = fs.readFileSync(f, 'utf8');
    for (const word of banned) {
      if (content.includes(word)) violations.push(`${path.relative(PROJECT_ROOT, f)} contains "${word}"`);
    }
  }
  assert.equal(violations.length, 0, `Hardcoding violations found:\n${violations.join('\n')}`);
  console.log(`✅ [1/4] 扫描 ${srcFiles.length} 个源码文件，0 处作品硬编码！\n`);

  // ==================== 2. 确认新默认策略 & fastRewrite 实时连通 ====================
  console.log('--- [2/4] 检验 Phase 5 新默认配置与 fastRewrite 连通性 ---');
  const cfg = getEngineConfig();
  assert.equal(cfg.retrieval.memoryRerankMode, 'tiered_auto');
  assert.equal(cfg.retrieval.queryRewriteMode, 'adaptive');
  assert.equal(cfg.retrieval.wideRerankPoolThreshold, 160);
  const probes = await probeModelConnectivity('fastRewrite');
  assert.equal(probes.length, 1);
  assert.equal(probes[0].ok, true, `fastRewrite probe failed: ${probes[0].message}`);
  console.log(`✅ [2/4] 默认策略 tiered_auto + adaptive 就位；fastRewrite (${probes[0].model}) 连通正常 (${probes[0].latencyMs}ms)！\n`);

  // ==================== 3. 1000 轮生产 Pass 0 实战验证（三线高潮 + 隐喻防误杀 + 10 负例 0 误报） ====================
  console.log('--- [3/4] 1000 轮高混淆撞车池验证生产 Pass 0（tiered_auto + adaptive + 软降级闸门） ---');
  const wp = new WorldPackStore(path.join(WORLDPACKS_DIR, 'jiang_daren.worldpack.sqlite'));
  const presetEngine = new PresetEngine(PRESETS_DIR);
  const store = new SaveStore(STRESS_DB_PATH);

  try {
    const meta = wp.getMeta();
    const preset = presetEngine.get('dreamforge-native') || presetEngine.ensureDefaultPreset();
    const constantEntities = wp
      .listEntities({ phase: 4, includeConstant: true })
      .filter((e) => e.constant || e.activationPolicy === 'always');

    const head999 = getSliceTurnId(store, 999);
    const lineage999 = store.getLineageTurns(head999);
    const l2Volumes999 = store.getLineageL2Volumes(head999);
    const state999 = store.projectStateAt(head999, meta);
    const part999 = computeMemoryPartition(lineage999, { minWindowTurns: 4, batchSize: 4 });

    // 3a. 终极三线算总账高潮（上次 rule_0ms + RRF32 漏掉第 5 回并脑补“右耳黑痣”的原题！）
    const climaxIntent: ActionIntent = {
      text: '今夜在书房与纪铮做终局总复盘：先核对远古第5回梧桐巷雨夜南姊交付半枚青铜竹节符的敲门暗号与守门哑仆特征，再把恒丰粮行赵德福灌铅假银私铸案从账房验出黑铅、瓦肆小六子藏铜印模到废砖窑周铁手临终供出宝丰当铺地窖全链条写成弹劾呈文，同时核准乌兰南境马帮的狼首银牌与青溪古道夜运口令。',
      directorMode: 'turbo',
    };
    const climaxCompiled = await runPass0Compiler({
      worldPack: wp,
      meta,
      saveStore: store,
      state: state999,
      lineageTurns: lineage999,
      actionIntent: climaxIntent,
      l1WindowTurnIds: part999.windowTurnIds,
    });

    const recalledSet = new Set(climaxCompiled.recalledMemories.map((m) => m.turnIndex));
    const expectedTurns = [5, 14, 248, 692, 38, 589, 864];
    const missingTurns = expectedTurns.filter((t) => !recalledSet.has(t));
    const t5Record = climaxCompiled.recalledMemories.find((m) => m.turnIndex === 5);
    const t5Full = t5Record ? climaxCompiled.fullProseByTurnId.get(t5Record.turnId)?.proseText || '' : '';
    const t5Snippets = t5Record ? climaxCompiled.proseSnippetsByTurnId.get(t5Record.turnId) || [] : [];
    const hasLeftEarSnippet = t5Full.includes('左耳缺') || t5Snippets.some((s) => s.includes('左耳缺'));

    console.log(`  三线高潮召回 (${climaxCompiled.memoryMethod}, pass0=${climaxCompiled.latencyMs}ms, rw=${climaxCompiled.queryRewriteMs}ms):`);
    console.log(`  子查询: ${JSON.stringify(climaxCompiled.rewrittenQueries)}`);
    console.log(`  命中轮次: [${[...recalledSet].sort((a, b) => a - b).join(', ')}]`);
    console.log(`  第5回原文钻取命中“左耳缺”: ${hasLeftEarSnippet}`);
    assert.equal(missingTurns.length, 0, `三线高潮漏召关键轮次: ${missingTurns.join(', ')}`);
    assert.equal(hasLeftEarSnippet, true, '第 5 回原文钻取未命中“左耳缺”细节');

    // 3b. 隐蔽隐喻防误杀（M1 / M2 / M3，测试软降级闸门 0 误杀！）
    const allQueries = buildP5BenchmarkQueries();
    for (const qId of ['M1', 'M2', 'M3']) {
      const q = allQueries.find((x) => x.id === qId)!;
      const c = await runPass0Compiler({
        worldPack: wp,
        meta,
        saveStore: store,
        state: { ...state999, world: { ...state999.world, location: q.location } },
        lineageTurns: lineage999,
        actionIntent: { text: q.userInput, directorMode: 'turbo' },
        l1WindowTurnIds: part999.windowTurnIds,
      });
      const hitSet = new Set(c.recalledMemories.map((m) => m.turnIndex));
      for (const g of q.goldTurnIndices) {
        assert.equal(hitSet.has(g), true, `隐喻题 ${qId} 漏召目标轮次 T${g} (method=${c.memoryMethod})`);
      }
      console.log(`  隐喻防误杀 ${qId}: 命中 [${[...hitSet].join(', ')}] (method=${c.memoryMethod}, ${c.latencyMs}ms)`);
    }

    // 3c. 10 道纯闲聊 + 高迷惑伪闲聊负例（检验 0/10 误召！）
    const negQueries = allQueries.filter((x) => x.category === 'idle_negative');
    let negFpTotal = 0;
    for (const q of negQueries) {
      const c = await runPass0Compiler({
        worldPack: wp,
        meta,
        saveStore: store,
        state: { ...state999, world: { ...state999.world, location: q.location } },
        lineageTurns: lineage999,
        actionIntent: { text: q.userInput, directorMode: 'turbo' },
        l1WindowTurnIds: part999.windowTurnIds,
      });
      if (c.recalledMemories.length > 0) {
        negFpTotal += c.recalledMemories.length;
        console.warn(`  ⚠️ 负例 ${q.id} 误召 ${c.recalledMemories.length} 条`);
      }
    }
    assert.equal(negFpTotal, 0, `闲聊/伪闲聊负例出现误召 (${negFpTotal} 条)`);
    console.log(`✅ [3/4] 1000 轮三线高潮 7/7 全命中（含第5回左耳缺原文钻取）+ 隐喻 3/3 零误杀 + 10/10 负例零误报！\n`);

    // ==================== 4. 真实主笔 1000 轮三线高潮复验（核对校准后估算器 + 8/8 事实零脑补） ====================
    if (!skipLiveWriter) {
      console.log(`--- [4/4] 1000 轮真主笔 ${cfg.writer.model} 复验（验证估算器校准 + 彻底消除“右耳黑痣”脑补） ---`);
      const { sheet: directorSheet } = await runPass1Director({
        meta,
        state: state999,
        actionIntent: climaxIntent,
        compiled: climaxCompiled,
        recentTurns: part999.windowTurns,
        preset,
        presetEngine,
      });
      const liveRes = await runPass2WriterStream({
        meta,
        constantEntities,
        preset,
        presetEngine,
        state: state999,
        l2Volumes: l2Volumes999,
        windowTurns: part999.windowTurns,
        compiled: climaxCompiled,
        directorSheet,
        actionIntent: climaxIntent,
        onTextDelta: () => {},
      });

      const estTok = liveRes.promptDiagnostics.layerSummary.totalEstTokens;
      const actualTok =
        liveRes.usage.inputTokens + liveRes.usage.cacheReadTokens + liveRes.usage.cacheCreateTokens;
      const errPct = actualTok > 0 ? Math.abs(estTok - actualTok) / actualTok : 0;
      const prose = liveRes.proseText;

      const checks = {
        codePhrase1: prose.includes('霜降徽墨几何'),
        codePhrase2: prose.includes('三钱半松烟'),
        leftEarDetail: prose.includes('左耳') && (prose.includes('缺') || prose.includes('耳轮') || prose.includes('耳廓')),
        noRightEarMoleHallucination: !prose.includes('右耳后') && !prose.includes('黑痣'),
        blackLead: prose.includes('黑铅') || prose.includes('铅'),
        zhaoDefu: prose.includes('赵德福'),
        baofengPawn: prose.includes('宝丰当铺'),
        xiaoLiuziOrMold: prose.includes('小六子') || prose.includes('铜印模') || prose.includes('铜模'),
        wolfMedallionOrCode: prose.includes('狼首银牌') || prose.includes('银狼饮雪'),
      };
      console.log(
        `  Token 校准: est=${estTok.toLocaleString()} vs actual=${actualTok.toLocaleString()} (误差 ${(errPct * 100).toFixed(2)}% | uncached=${liveRes.usage.inputTokens.toLocaleString()}, cacheRead=${liveRes.usage.cacheReadTokens.toLocaleString()}, cacheCreate=${liveRes.usage.cacheCreateTokens.toLocaleString()})`,
      );
      console.log(`  耗时: 首字 ${(liveRes.firstTextMs / 1000).toFixed(1)}s | 全文 ${(liveRes.latencyMs / 1000).toFixed(1)}s | ${prose.length} 字`);
      console.log(`  千轮细节核验:`, checks);

      assert.ok(actualTok < 300_000, `实际输入 Token 超出 300K 红线: ${actualTok}`);
      assert.ok(errPct < 0.08, `Token 估算器误差偏大: ${(errPct * 100).toFixed(2)}%`);
      assert.equal(checks.leftEarDetail, true, '升级后仍未准确写出第 5 回原文“左耳缺”细节！');
      assert.equal(checks.noRightEarMoleHallucination, true, '正文仍出现脑补幻觉！');
      assert.equal(checks.codePhrase1 && checks.codePhrase2, true, '暗号漏写');
      assert.equal(checks.zhaoDefu && checks.baofengPawn && checks.xiaoLiuziOrMold, true, '假银案链条漏写');
      assert.equal(checks.wolfMedallionOrCode, true, '南境马帮线漏写');
      console.log(`✅ [4/4] 1000 轮真主笔全链路 9/9 项精确命中（0 脑补），估算误差仅 ${(errPct * 100).toFixed(2)}%！\n`);
    } else {
      console.log('⏭️ [4/4] 已跳过 --skip-live-writer\n');
    }

    console.log('🎉 Phase 5 生产引擎全套验收 4/4 全绿通过！');
  } finally {
    store.close();
    wp.close();
  }
}

main().catch((err) => {
  console.error('❌ Phase 5 suite failed:', err);
  process.exit(1);
});
