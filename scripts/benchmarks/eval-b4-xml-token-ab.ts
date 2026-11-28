/**
 * Batch 4 确定性离线 A/B 对照脚本：冻结同一份 CompiledTurnContext 与 DirectorBeatSheet，
 * 精确对比粗粒度 XML 结构化升级前后在 200 / 500 / 999 轮的分段字符数与估算 Token 变化（要求总增幅 ≤ 0.5%）。
 *
 * 用法：
 *   1. 改造前采集基线：pnpm run bench:xml-ab -- --save-baseline
 *   2. 改造后复跑对照：pnpm run bench:xml-ab
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { computeAgeReport } from '../../src/shared/calendar.js';
import { computeMemoryPartition } from '../../src/shared/memory-partition.js';
import type { ActionIntent, DirectorBeatSheet, TurnInspectLayerSummary } from '../../src/shared/types.js';
import { PRESETS_DIR, WORLDPACKS_DIR } from '../../src/server/config.js';
import { SaveStore } from '../../src/server/db/save-store.js';
import { WorldPackStore } from '../../src/server/db/worldpack.js';
import {
  buildLiveScopedDirectory,
  buildOpenLoopsText,
  resolveCurrentRegion,
  type CompiledTurnContext,
} from '../../src/server/engine/pass0-compiler.js';
import { assemblePass2WriterPrompt } from '../../src/server/engine/pass2-writer.js';
import type { FullProseTurnPayload } from '../../src/server/llm/retrieval.js';
import { PresetEngine } from '../../src/server/preset/preset-engine.js';
import { getR2SliceTurnId, R2_BENCHMARK_DIR, R2_REALISTIC_DB_PATH } from './lib/p5-r2-dataset-lib.js';

interface DepthSnapshot {
  depth: number;
  l2Vols: number;
  winTurns: number;
  recalled: number;
  fullProseHits: number;
  l0ColdChars: number;
  l0ColdEstTokens: number;
  l0VolumesChars: number;
  l0VolumesEstTokens: number;
  l1WindowChars: number;
  l1WindowEstTokens: number;
  l2HotChars: number;
  l2HotEstTokens: number;
  totalChars: number;
  totalEstTokens: number;
}

const FROZEN_RECALL_BY_DEPTH: Record<200 | 500 | 999, number[]> = {
  200: [42, 47, 120],
  500: [42, 47, 120, 386],
  999: [42, 47, 386, 578, 728, 812, 892, 910],
};

function buildFrozenCompiled(params: {
  depth: 200 | 500 | 999;
  wp: WorldPackStore;
  store: SaveStore;
  headId: string;
}): CompiledTurnContext {
  const { depth, wp, store, headId } = params;
  const meta = wp.getMeta();
  const lineage = store.getLineageTurns(headId);
  const state = store.projectStateAt(headId, meta);
  const allEntities = wp.listEntities();
  const currentRegion = resolveCurrentRegion(state.world.location, meta, allEntities);
  const ageReport = computeAgeReport(state, meta.calendarConfig);

  const turnByIndex = new Map(lineage.map((t) => [t.turnIndex, t]));
  const part = computeMemoryPartition(lineage, { minWindowTurns: 6, batchSize: 6 });

  const frozenIndices = FROZEN_RECALL_BY_DEPTH[depth].filter((idx) => {
    const t = turnByIndex.get(idx);
    return t && !part.windowTurnIds.has(t.id);
  });
  const frozenTurnIds = frozenIndices.map((idx) => turnByIndex.get(idx)!.id);
  const recalledMemories = store.getFloorMemoriesByTurnIds(frozenTurnIds);

  const fullCap = depth === 999 ? 6 : 3;
  const fullTargets = recalledMemories.slice(-fullCap);
  const fullTargetIds = new Set(fullTargets.map((m) => m.turnId));
  const fullProseByTurnId = new Map<string, FullProseTurnPayload>();
  const proseSnippetsByTurnId = new Map<string, string[]>();

  for (const m of recalledMemories) {
    const t = turnByIndex.get(m.turnIndex);
    if (!t) continue;
    if (fullTargetIds.has(m.turnId)) {
      fullProseByTurnId.set(m.turnId, {
        userInput: t.userInput,
        proseText: t.proseText,
      });
    } else if (t.proseText.trim()) {
      proseSnippetsByTurnId.set(m.turnId, [t.proseText.slice(0, 280)]);
    }
  }

  const activeOpenLoops = state.openLoops
    .filter((l) => l.status === 'open' || l.status === 'progressed')
    .slice(-80);
  const presentHints = [meta.protagonistName, ...(meta.companionName ? [meta.companionName] : [])];
  const activeRelations = wp.getRelationsForNames(presentHints, state.world.phase, 12);
  const relationsText =
    activeRelations.length > 0
      ? `【本场在场人物结构化关系网（1-hop 联查）】\n${activeRelations
          .map((r) => `- ${r.fromName} ↔ ${r.toName} [${r.relationType}]：${r.description}`)
          .join('\n')}`
      : '';

  const nonConstant = wp.listEntities({ phase: state.world.phase, includeConstant: false }).slice(0, 6);
  const liveEntitiesText =
    nonConstant.length > 0
      ? nonConstant.map((e) => `### ${e.comment}\n${e.content}`).join('\n\n')
      : '（无额外动态档案）';

  const privateFacts = state.epistemicFacts.filter((f) => f.visibility === 'private').slice(0, 12);
  const localFacts = state.epistemicFacts.filter((f) => f.visibility === 'local').slice(-16);
  const epistemicLines = ['【本场信息差防火墙（Epistemic Filter · 绝不可穿帮）】'];
  if (privateFacts.length > 0) {
    epistemicLines.push(`1. 绝对私密（仅主角${state.protagonist.name}本人知晓）：`);
    for (const f of privateFacts) epistemicLines.push(`   - ${f.summary}`);
  }
  if (localFacts.length > 0) {
    epistemicLines.push('2. 局部知情秘密：');
    for (const f of localFacts) epistemicLines.push(`   - ${f.summary}｜全知情名单：[${f.knownBy.join('、')}]`);
  }

  return {
    ageReport,
    overusedMotifs: [],
    activatedEntities: nonConstant,
    activatedEntityIds: nonConstant.map((e) => e.id),
    entityDetailLevels: Object.fromEntries(nonConstant.map((e) => [e.id, 'full' as const])),
    presentCharacterHints: presentHints,
    activeRelations,
    activeOpenLoops,
    dueOpenLoops: [],
    dueScheduledEvents: [],
    recalledMemories,
    fullProseByTurnId,
    proseSnippetsByTurnId,
    memoryMethod: 'frozen_ab_set',
    memoryRerankMode: 'tiered_auto',
    queryRewriteMode: 'adaptive',
    routerProvider: 'local_graph_fts',
    currentRegion,
    epistemicMatrixText: epistemicLines.join('\n'),
    liveRosterText: buildLiveScopedDirectory({
      state,
      meta,
      ageReport,
      allEntities,
      currentRegion,
    }),
    liveEntitiesText,
    relationsText,
    openLoopsText: buildOpenLoopsText(activeOpenLoops, state.world.elapsedDays),
    routingScores: {},
    routingMode: 'local_graph_fts',
    entityDiagnostics: [],
    memoryDiagnostics: [],
    latencyMs: 0,
  };
}

function summarize(
  depth: number,
  l2Vols: number,
  winTurns: number,
  recalled: number,
  fullProseHits: number,
  ls: TurnInspectLayerSummary,
): DepthSnapshot {
  return {
    depth,
    l2Vols,
    winTurns,
    recalled,
    fullProseHits,
    l0ColdChars: ls.l0ColdChars,
    l0ColdEstTokens: ls.l0ColdEstTokens,
    l0VolumesChars: ls.l0VolumesChars,
    l0VolumesEstTokens: ls.l0VolumesEstTokens,
    l1WindowChars: ls.l1WindowChars,
    l1WindowEstTokens: ls.l1WindowEstTokens,
    l2HotChars: ls.l2HotChars,
    l2HotEstTokens: ls.l2HotEstTokens,
    totalChars: ls.totalChars,
    totalEstTokens: ls.totalEstTokens,
  };
}

async function main() {
  const saveBaseline = process.argv.includes('--save-baseline');
  const wp = new WorldPackStore(path.join(WORLDPACKS_DIR, 'jiang_daren.worldpack.sqlite'));
  const presetEngine = new PresetEngine(PRESETS_DIR);
  const store = new SaveStore(R2_REALISTIC_DB_PATH);

  try {
    const meta = wp.getMeta();
    const preset = presetEngine.get('dreamforge-native-v2')!;
    const constantEntities = wp
      .listEntities({ phase: 4, includeConstant: true })
      .filter((e) => e.constant || e.activationPolicy === 'always');

    const intent: ActionIntent = {
      text: '今夜在书房复盘局势，核对与同盟最新敲定的秋税接头方案与暗库线索。',
      directorMode: 'turbo',
      directorNote: '保持人物张力，暗流自然推进。',
    };

    const snapshots: DepthSnapshot[] = [];
    const lastPrompts: Array<{ depth: number; cold: string; vols: string; hot: string }> = [];

    for (const depth of [200, 500, 999] as const) {
      const headId = getR2SliceTurnId(store, depth);
      const lineage = store.getLineageTurns(headId);
      const l2Vols = store.getLineageL2Volumes(headId);
      const state = store.projectStateAt(headId, meta);
      const part = computeMemoryPartition(lineage, { minWindowTurns: 6, batchSize: 6 });
      const compiled = buildFrozenCompiled({ depth, wp, store, headId });

      const frozenSheet: DirectorBeatSheet = {
        generatedBy: 'turbo_deterministic',
        sceneSummary: `承接上回自然推进（${state.world.eraDate} · ${state.world.location}）`,
        presentCharacters: compiled.presentCharacterHints,
        beats: [
          { act: 1, goal: '承接玩家本轮行动并核对细节', tensionOrTwist: '暗流涌动', characterAgendas: [] },
          { act: 2, goal: '推进双方立场试探', tensionOrTwist: '外部阻力显现', characterAgendas: [] },
          { act: 3, goal: '在抉择前留钩交权', tensionOrTwist: '不替玩家定策', characterAgendas: [] },
        ],
        skillDecision: { allowed: false, skillId: null, cost: 0 },
        freeSystemLines: [],
        antiComplianceNotes: [meta.narrativeGuidance.antiComplianceDefault],
        safetyNails: meta.narrativeGuidance.safetyNailsDefault || [],
        handoffHook: '在关键抉择前自然收束交权',
        targetMinChars: 2400,
      };

      const assembled = assemblePass2WriterPrompt({
        meta,
        constantEntities,
        preset,
        presetEngine,
        state,
        l2Volumes: l2Vols,
        windowTurns: part.windowTurns,
        compiled,
        directorSheet: frozenSheet,
        actionIntent: intent,
      });

      snapshots.push(
        summarize(
          depth,
          l2Vols.length,
          part.windowTurns.length,
          compiled.recalledMemories.length,
          compiled.fullProseByTurnId.size,
          assembled.layerSummary,
        ),
      );
      lastPrompts.push({
        depth,
        cold: assembled.systemBlocks[0]?.text || '',
        vols: assembled.systemBlocks[1]?.text || '',
        hot: String(assembled.messages[assembled.messages.length - 1]?.content || ''),
      });
    }

    const baselinePath = path.join(R2_BENCHMARK_DIR, 'b4-xml-token-ab.baseline.json');
    if (saveBaseline) {
      fs.writeFileSync(
        baselinePath,
        JSON.stringify({ generatedAt: new Date().toISOString(), snapshots }, null, 2),
        'utf8',
      );
      console.log(`✅ 已采集 Batch 4 冻结召回集 Pre-XML 基线：${baselinePath}`);
      console.table(snapshots);
      return;
    }

    assert.ok(fs.existsSync(baselinePath), `缺少基线文件，请先在改造前运行 --save-baseline：${baselinePath}`);
    const baseline = JSON.parse(fs.readFileSync(baselinePath, 'utf8')) as {
      generatedAt: string;
      snapshots: DepthSnapshot[];
    };

    const comparisons = snapshots.map((cur) => {
      const base = baseline.snapshots.find((b) => b.depth === cur.depth)!;
      const totalDeltaTok = cur.totalEstTokens - base.totalEstTokens;
      const totalDeltaPct = Number(((totalDeltaTok / Math.max(1, base.totalEstTokens)) * 100).toFixed(3));
      const l0DeltaPct = Number((((cur.l0ColdEstTokens - base.l0ColdEstTokens) / Math.max(1, base.l0ColdEstTokens)) * 100).toFixed(3));
      const volDeltaPct = Number((((cur.l0VolumesEstTokens - base.l0VolumesEstTokens) / Math.max(1, base.l0VolumesEstTokens)) * 100).toFixed(3));
      const hotDeltaPct = Number((((cur.l2HotEstTokens - base.l2HotEstTokens) / Math.max(1, base.l2HotEstTokens)) * 100).toFixed(3));
      return {
        depth: cur.depth,
        baseTok: base.totalEstTokens,
        xmlTok: cur.totalEstTokens,
        deltaTok: totalDeltaTok,
        deltaPct: `${totalDeltaPct >= 0 ? '+' : ''}${totalDeltaPct}%`,
        l0Pct: `${l0DeltaPct >= 0 ? '+' : ''}${l0DeltaPct}%`,
        volsPct: `${volDeltaPct >= 0 ? '+' : ''}${volDeltaPct}%`,
        hotPct: `${hotDeltaPct >= 0 ? '+' : ''}${hotDeltaPct}%`,
        passLe05: totalDeltaPct <= 0.5,
      };
    });

    const latestPath = path.join(R2_BENCHMARK_DIR, 'b4-xml-token-ab-latest.json');
    fs.writeFileSync(
      latestPath,
      JSON.stringify({ generatedAt: new Date().toISOString(), baselineAt: baseline.generatedAt, snapshots, comparisons }, null, 2),
      'utf8',
    );
    console.log('\n==================== Batch 4 冻结召回集 XML Token A/B 对照 ====================');
    console.table(comparisons);

    for (const row of comparisons) {
      const pctNum = Number(row.deltaPct.replace('%', ''));
      assert.ok(pctNum <= 0.5, `Depth ${row.depth} Token 增幅 ${row.deltaPct} 超过 0.5% 上限`);
    }

    for (const p of lastPrompts) {
      for (const tag of ['<writer_rules>', '<world_axioms>', '<narrative_spec_and_style>', '<drama_principles>']) {
        assert.ok(p.cold.includes(tag), `Depth ${p.depth} L0 缺少 ${tag}`);
      }
      assert.ok(p.vols.includes('<story_volumes>') && p.vols.includes('<volume '), `Depth ${p.depth} L1 卷宗缺少 XML 标签`);
      for (const tag of [
        '<turn_context>',
        '<live_directory>',
        '<epistemic_firewall>',
        '<entity_profiles>',
        '<recalled_history>',
        '<memory_turn ',
        '<director_beats ',
        '<player_action ',
        '<pre_write_checklist>',
      ]) {
        assert.ok(p.hot.includes(tag), `Depth ${p.depth} 热尾缺少 ${tag}`);
      }
      const forbiddenLineWrapper = /^\s*<\/?(?:content|story|response|prose)(?:\s|>)/im;
      assert.equal(forbiddenLineWrapper.test(p.cold), false, 'L0 禁止使用输出型容器标签');
      assert.equal(forbiddenLineWrapper.test(p.vols), false, 'L1 禁止使用输出型容器标签');
      assert.equal(forbiddenLineWrapper.test(p.hot), false, 'L2 热尾禁止使用输出型容器标签');
    }
    console.log(`✅ 全部深度 (200/500/999) Token 增幅 ≤ 0.5% 且粗粒度 XML 结构校验通过！报告：${latestPath}`);
  } finally {
    store.close();
    wp.close();
  }
}

main().catch((err) => {
  console.error('❌ Batch 4 XML Token A/B failed:', err);
  process.exit(1);
});
