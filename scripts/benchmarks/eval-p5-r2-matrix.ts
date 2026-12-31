/**
 * Phase 5 Round 2 纯净单并发（concurrency = 1）全面对比评测脚本
 *
 * 彻底杜绝首轮 3 并发排队失真，逐题单并发实测真实玩家单路体感：
 * - Exp 1: FTS5 前置截断 Bug 修复前 vs 修复后（+ 第 4 路 turns_prose_fts 原始正文全文检索）
 * - Exp 2: 宽漏斗梯度对比（RRF36→Jev / RRF60→RR32→Jev / RRF80→RR36→Jev / RRF100→RR38→Jev）
 * - Exp 3: Qwen3-Reranker-4B vs Qwen3-Reranker-8B × 旧 420 字切片(+Jev360) vs 新 1600 字富档(+Jev1200)
 * - Exp 4: Query Rewrite 4 档单并发对比（rule_0ms / Qwen3-30B-A3B-Inst / Qwen3-14B no-think / step-5 low）
 * - Exp 5: 载荷送达核验（旧 320 字断句 vs 新核心无损整文 + 900 字上下文钻取 + 时间升序）
 *
 * 用法：pnpm exec tsx scripts/benchmarks/eval-p5-r2-matrix.ts [--skip-step5]
 */

import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { computeMemoryPartition } from '../../src/shared/memory-partition.js';
import { extractContentBigrams, extractFtsBigrams } from '../../src/shared/calendar.js';
import type {
  FloorMemoryRecord,
  LiveWorldState,
  OpenLoopItem,
  TurnRecord,
  WorldPackEntity,
  WorldPackMeta,
} from '../../src/shared/types.js';
import { getEngineConfig, TMP_DIR, updateRetrievalConfig, WORLDPACKS_DIR } from '../../src/server/config.js';
import { clearRecallGraphCache, SaveStore } from '../../src/server/db/save-store.js';
import { WorldPackStore } from '../../src/server/db/worldpack.js';
import { runPass0Compiler } from '../../src/server/engine/pass0-compiler.js';
import { buildAliasGroups } from '../../src/server/engine/recall-primitives.js';
import { applySafeTailDiversity } from '../../src/server/engine/recall-graph.js';
import { TurnTrace } from '../../src/server/engine/turn-trace.js';
import { embedSingle, embedTexts } from '../../src/server/llm/embedding.js';
import { callJevBatch, type JevQuestion } from '../../src/server/llm/jev.js';
import {
  buildRuleAugmentedQuery,
  extractFuzzyProseSnippets,
  shouldTriggerAdaptiveRewrite,
} from '../../src/server/llm/query-rewrite.js';
import { callAnthropicJson } from '../../src/server/llm/anthropic.js';
import {
  callSiliconFlowRerank,
  formatFloorMemoryForRerank,
  formatRecalledMemoriesWithBudget,
  type FullProseTurnPayload,
} from '../../src/server/llm/retrieval.js';
import {
  buildR2BenchmarkQueries,
  getR2SliceTurnId,
  R2_BENCHMARK_DIR,
  R2_REALISTIC_DB_PATH,
  type R2BenchmarkQuery,
  type R2QueryCategory,
} from './lib/p5-r2-dataset-lib.js';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Math.round(sorted[idx]);
}

function recallAtK(ranked: number[], gold: number[], k: number): number {
  if (gold.length === 0) return 1;
  const top = new Set(ranked.slice(0, k));
  let hit = 0;
  for (const g of gold) if (top.has(g)) hit += 1;
  return hit / gold.length;
}

function ndcgAtK(ranked: number[], gold: number[], k: number): number {
  if (gold.length === 0) return 1;
  const goldSet = new Set(gold);
  let dcg = 0;
  for (let i = 0; i < Math.min(k, ranked.length); i += 1) {
    if (goldSet.has(ranked[i])) dcg += 1 / Math.log2(i + 2);
  }
  let idcg = 0;
  for (let i = 0; i < Math.min(k, gold.length); i += 1) {
    idcg += 1 / Math.log2(i + 2);
  }
  return idcg > 0 ? dcg / idcg : 0;
}

/**
 * 复原首轮旧版 formatFloorMemoryForRerank（丢弃 keyActions/notableDetails/privateNotes，每项截前 2 条）
 */
function formatLegacyFloorMemoryCard(m: FloorMemoryRecord): string {
  const arcPrefix = m.arcTag ? `〔事件弧:${m.arcTag}〕` : '';
  const parts: string[] = [`[第${m.turnIndex}回·${m.eraDate}·${m.location}]${arcPrefix} ${m.summary}`];
  if (m.presentEntities.length > 0) parts.push(`在场：${m.presentEntities.join('、')}`);
  if (m.exactQuotes.length > 0) {
    parts.push(
      `原话：${m.exactQuotes
        .slice(0, 2)
        .map((q) => `${q.speaker ? `${q.speaker}：` : ''}“${q.quote}”`)
        .join('；')}`,
    );
  }
  if (m.commitments.length > 0) parts.push(`承诺/悬念：${m.commitments.slice(0, 2).join('；')}`);
  if (m.infoTransfers.length > 0) {
    parts.push(
      `信息传递：${m.infoTransfers
        .slice(0, 2)
        .map((t) => `${t.from}→${t.to}：${t.content}`)
        .join('；')}`,
    );
  }
  return parts.join(' ｜ ');
}

interface EvalCaseRow {
  id: string;
  category: R2QueryCategory;
  subKind?: R2BenchmarkQuery['subKind'];
  gold: number[];
  latestCriticalTurn?: number;
  coarseTurns: number[];
  postRerankTurns: number[];
  pureRecalled: number[];
  arcRecalled: number[];
  totalMs: number;
  rewriteMs: number;
  rerankMs: number;
  jevMs: number;
  rerankTimedOut: boolean;
  jevTimedOut: boolean;
  rewriteTimedOut: boolean;
  gateSkipped: boolean;
  hallucinations: string[];
  pureSelectedRecords: FloorMemoryRecord[];
  arcSelectedRecords: FloorMemoryRecord[];
}

function summarizeR2Rows(label: string, rows: EvalCaseRow[]) {
  const pos = rows.filter((r) => r.category !== 'idle_negative');
  const neg = rows.filter((r) => r.category === 'idle_negative');
  const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
  const pct = (v: number) => `${(v * 100).toFixed(1)}%`;

  const catPure = (c: R2QueryCategory) => {
    const sub = pos.filter((r) => r.category === c);
    return sub.length ? pct(avg(sub.map((r) => recallAtK(r.pureRecalled, r.gold, 16)))) : '-';
  };
  const subKindPure = (sk: NonNullable<R2BenchmarkQuery['subKind']>) => {
    const sub = pos.filter((r) => r.subKind === sk);
    return sub.length ? pct(avg(sub.map((r) => recallAtK(r.pureRecalled, r.gold, 16)))) : '-';
  };
  const temporalRows = pos.filter((r) => r.latestCriticalTurn !== undefined);
  const tLatestPure = temporalRows.filter((r) => r.pureRecalled.includes(r.latestCriticalTurn!)).length;
  const tLatestArc = temporalRows.filter((r) => r.arcRecalled.includes(r.latestCriticalTurn!)).length;

  return {
    scheme: label,
    coarseR: pct(avg(pos.map((r) => recallAtK(r.coarseTurns, r.gold, r.coarseTurns.length || 1)))),
    postRrR: pct(avg(pos.map((r) => recallAtK(r.postRerankTurns, r.gold, 38)))),
    pureR16: pct(avg(pos.map((r) => recallAtK(r.pureRecalled, r.gold, 16)))),
    arcR20: pct(avg(pos.map((r) => recallAtK(r.arcRecalled, r.gold, 20)))),
    ndcg12: Number(avg(pos.map((r) => ndcgAtK(r.pureRecalled, r.gold, 12))).toFixed(3)),
    D: catPure('direct'),
    A: catPure('alias_pronoun'),
    M: catPure('metaphor_code'),
    C: catPure('causal_chain'),
    T_all: catPure('temporal_override'),
    T_latest: `${tLatestPure}/${temporalRows.length}(arc ${tLatestArc}/${temporalRows.length})`,
    B_prose: subKindPure('prose_only_buried'),
    B_priv: subKindPure('private_notes_tail'),
    I_zero: subKindPure('zero_kw_implicit'),
    I_multi: subKindPure('multi_intent'),
    negFP: `${neg.filter((r) => r.pureRecalled.length > 0).length}/${neg.length}`,
    timeouts: rows.filter((r) => r.rerankTimedOut || r.jevTimedOut || r.rewriteTimedOut).length,
    halluc: rows.reduce((s, r) => s + r.hallucinations.length, 0),
    p50Ms: percentile(rows.map((r) => r.totalMs), 50),
    p95Ms: percentile(rows.map((r) => r.totalMs), 95),
    rrP50: percentile(rows.filter((r) => r.rerankMs > 0).map((r) => r.rerankMs), 50),
    rrP95: percentile(rows.filter((r) => r.rerankMs > 0).map((r) => r.rerankMs), 95),
  };
}

interface RewriteCaseOutput {
  needsLongTermRecall: boolean;
  softGateDowngrade: boolean;
  rewrittenQueries: string[];
  focusEntities: string[];
  latencyMs: number;
  timedOut: boolean;
  error?: string;
}

interface AblationRow {
  id: string;
  category: R2QueryCategory;
  subKind?: R2BenchmarkQuery['subKind'];
  gold: number[];
  latestCriticalTurn?: number;
  pureRecalled: number[];
  arcRecalled: number[];
  totalMs: number;
  hasNeedles: boolean;
  needleHit: boolean;
  chronoOk: boolean;
  escapeHatch: boolean;
}

function summarizeAblationRows(rows: AblationRow[]) {
  const positive = rows.filter((row) => row.category !== 'idle_negative');
  const negative = rows.filter((row) => row.category === 'idle_negative');
  const average = (values: number[]) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
  const percent = (value: number) => `${(value * 100).toFixed(1)}%`;
  const categoryRecall = (category: R2QueryCategory) => percent(average(positive.filter((row) => row.category === category)
    .map((row) => recallAtK(row.pureRecalled, row.gold, 16))));
  const temporal = positive.filter((row) => row.latestCriticalTurn !== undefined);
  const buried = positive.filter((row) => row.subKind === 'prose_only_buried');
  const multiIntent = positive.filter((row) => row.subKind === 'multi_intent');
  return {
    pureR16: percent(average(positive.map((row) => recallAtK(row.pureRecalled, row.gold, 16)))),
    arcRAll: percent(average(positive.map((row) => recallAtK(row.arcRecalled, row.gold, row.arcRecalled.length || 1)))),
    ndcg12: Number(average(positive.map((row) => ndcgAtK(row.pureRecalled, row.gold, 12))).toFixed(3)),
    D: categoryRecall('direct'), A: categoryRecall('alias_pronoun'), M: categoryRecall('metaphor_code'), C: categoryRecall('causal_chain'),
    T_pure: categoryRecall('temporal_override'),
    T_arc: percent(average(positive.filter((row) => row.category === 'temporal_override')
      .map((row) => recallAtK(row.arcRecalled, row.gold, row.arcRecalled.length || 1)))),
    I_multi: percent(average(multiIntent.map((row) => recallAtK(row.pureRecalled, row.gold, 16)))),
    T_latest: `${temporal.filter((row) => row.pureRecalled.includes(row.latestCriticalTurn!)).length}/${temporal.length}`,
    B_buried: percent(average(buried.map((row) => recallAtK(row.pureRecalled, row.gold, 16)))),
    negFP: `${negative.filter((row) => row.pureRecalled.length > 0).length}/${negative.length}`,
    needleHit: `${rows.filter((row) => row.hasNeedles && row.needleHit).length}/${rows.filter((row) => row.hasNeedles).length}`,
    chronoOk: `${rows.filter((row) => row.chronoOk).length}/${rows.length}`,
    p50Ms: percentile(rows.map((row) => row.totalMs), 50),
    p95Ms: percentile(rows.map((row) => row.totalMs), 95),
    escapeHatchTriggeredCount: rows.filter((row) => row.escapeHatch).length,
  };
}

async function runAblationSuite(context: {
  store: SaveStore;
  wp: WorldPackStore;
  meta: WorldPackMeta;
  allEntities: WorldPackEntity[];
  queries: R2BenchmarkQuery[];
  headTurnId: string;
  lineageTurns: TurnRecord[];
  windowTurnIds: Set<string>;
  state: LiveWorldState;
}): Promise<void> {
  const { store, wp, meta, allEntities, queries, headTurnId, lineageTurns, windowTurnIds, state } = context;
  const aliasGroups = buildAliasGroups(allEntities, state);
  const withRecentContext = (query: R2BenchmarkQuery): TurnRecord[] => {
    const caseLineageTurns = [...lineageTurns];
    const count = Math.min(query.recentTurnsContext.length, caseLineageTurns.length);
    for (let index = 0; index < count; index += 1) {
      const targetIndex = caseLineageTurns.length - count + index;
      caseLineageTurns[targetIndex] = {
        ...caseLineageTurns[targetIndex],
        userInput: query.recentTurnsContext[index].userInput,
        proseText: query.recentTurnsContext[index].proseTail,
      };
    }
    return caseLineageTurns;
  };
  const productionRows: AblationRow[] = [];
  console.log('\n--- [ABLATION 1] Production 48-Query Baseline vs Upgraded Pass 0 ---');
  for (const query of queries) {
    const startedAt = Date.now();
    const trace = TurnTrace.silent();
    const compiled = await runPass0Compiler({
      worldPack: wp, meta, saveStore: store,
      state: { ...state, world: { ...state.world, location: query.location } },
      lineageTurns: withRecentContext(query), actionIntent: { text: query.userInput, directorMode: 'turbo' },
      l1WindowTurnIds: windowTurnIds, memoryRerankModeOverride: 'tiered_auto',
      queryRewriteModeOverride: 'adaptive', routerProviderOverride: 'local_graph_fts', trace,
    });
    const delivered = formatRecalledMemoriesWithBudget(
      compiled.recalledMemories, 160_000, compiled.proseSnippetsByTurnId, compiled.fullProseByTurnId,
    );
    const arcRecalled = compiled.recalledMemories.map((memory) => memory.turnIndex);
    const diagByTurnId = new Map(compiled.memoryDiagnostics.map((diagnostic) => [diagnostic.turnId, diagnostic]));
    const pureRecalled = compiled.recalledMemories
      .filter((memory) => !diagByTurnId.get(memory.turnId)?.reason.startsWith('arc_tag_chain'))
      .sort((a, b) => (diagByTurnId.get(b.turnId)?.jevScore ?? 0) - (diagByTurnId.get(a.turnId)?.jevScore ?? 0))
      .map((memory) => memory.turnIndex);
    productionRows.push({
      id: query.id, category: query.category, subKind: query.subKind, gold: query.goldTurnIndices,
      latestCriticalTurn: query.latestCriticalTurn, pureRecalled, arcRecalled,
      totalMs: Date.now() - startedAt,
      hasNeedles: (query.needleKeywords?.length ?? 0) > 0,
      needleHit: (query.needleKeywords || []).every((keyword) => delivered.includes(keyword)),
      chronoOk: arcRecalled.every((turnIndex, index) => index === 0 || arcRecalled[index - 1] <= turnIndex),
      escapeHatch: trace.list().some((step) => step.id === 'p0.escape_hatch'),
    });
  }
  const upgraded = summarizeAblationRows(productionRows);
  const baselinePath = path.join(R2_BENCHMARK_DIR, 'p5-r2-final-prod48-report.json');
  const baseline = fs.existsSync(baselinePath)
    ? JSON.parse(fs.readFileSync(baselinePath, 'utf8')) as { summary?: Record<string, unknown> }
    : null;
  console.table([{ scheme: 'saved_prod48', ...(baseline?.summary || {}) }, { scheme: 'upgraded_pass0', ...upgraded }]);

  const directSearch = (text: string, limit: number, options: { aliasGroups?: typeof aliasGroups; enableGraphPpr?: boolean }) =>
    store.searchLineageMemoriesBatch({
      targetTurnId: headTurnId, excludeRecentTurnIds: windowTurnIds, finalLimit: limit,
      queries: [{ queryText: text, limit }],
      options: { ...options, protagonistName: state.protagonist.name },
    });
  const aliasSources = queries.filter((query) => query.category === 'alias_pronoun').slice(0, 4);
  const aliasRows = aliasSources.map((query) => {
    const goldTurn = query.goldTurnIndices[0];
    const turn = lineageTurns.find((item) => item.turnIndex === goldTurn);
    const memory = store.getFloorMemoryByTurnId(turn?.id || '');
    const goldToken = extractContentBigrams(memory?.summary || turn?.proseText || '', 4)[0] || `第${goldTurn}回`;
    const alias = allEntities.flatMap((entity) => entity.aliases).find((candidate) =>
      turn?.proseText.includes(candidate) || memory?.summary.includes(candidate)) || allEntities.flatMap((entity) => entity.aliases)[0] || query.userInput;
    const text = `${alias} ${goldToken}`;
    const before = directSearch(text, 16, { enableGraphPpr: false });
    const after = directSearch(text, 16, { enableGraphPpr: false, aliasGroups });
    return {
      id: query.id, alias, gold: [goldTurn],
      before: recallAtK(before.map((item) => item.record.turnIndex), [goldTurn], 16),
      after: recallAtK(after.map((item) => item.record.turnIndex), [goldTurn], 16),
      conjunctiveHits: after.filter((item) => item.conjunctiveRank !== undefined).length,
    };
  });
  console.log('\n--- [ABLATION 2] Alias-only Queries ---');
  console.table(aliasRows);

  fs.mkdirSync(TMP_DIR, { recursive: true });
  const copyPath = path.join(TMP_DIR, `p5-r2-ablation-${process.pid}-${Date.now()}.sqlite`);
  let crossArcRows: Array<{ mode: string; recall: number; graphHits: number }> = [];
  try {
    const sourceDb = new DatabaseSync(R2_REALISTIC_DB_PATH, { readOnly: true });
    try {
      sourceDb.exec(`VACUUM INTO '${copyPath.replace(/'/g, "''")}'`);
    } finally {
      sourceDb.close();
    }
    const copyStore = new SaveStore(copyPath);
    try {
      const crossArcSpecs = [
        { turnIndex: 100, arcTag: '孤岛弧甲', presentEntities: ['青岚客', '玄铁令牌'], mentionedEntities: [], locations: ['孤岛甲'], summary: '青岚客出示信物并定下暗约。' },
        { turnIndex: 120, arcTag: '孤岛弧甲', presentEntities: ['青岚客', '玄铁令牌'], mentionedEntities: [], locations: ['孤岛甲'], summary: '青岚客出示信物并定下暗约。' },
        { turnIndex: 200, arcTag: '远崖弧乙', presentEntities: ['玄铁令牌', '白鹤使'], mentionedEntities: [], locations: ['远崖乙'], summary: '白鹤使在夜雨中核验旧物并转交密函。' },
      ];
      for (const spec of crossArcSpecs) {
        const turnId = getR2SliceTurnId(copyStore, spec.turnIndex);
        const memory = copyStore.getFloorMemoryByTurnId(turnId);
        if (memory) copyStore.patchFloorMemory(memory.id, {
          arcTag: spec.arcTag, presentEntities: spec.presentEntities, mentionedEntities: spec.mentionedEntities,
          locations: spec.locations, summary: spec.summary,
        }, { markAsUser: false });
      }
      crossArcRows = ([false, true] as const).map((enabled) => {
        clearRecallGraphCache();
        const hits = copyStore.searchLineageMemoriesBatch({
          targetTurnId: headTurnId, excludeRecentTurnIds: windowTurnIds, finalLimit: 20,
          focusEntities: ['青岚客'], queries: [{ queryText: '青岚客 暗约', limit: 20 }],
          options: { enableGraphPpr: enabled, protagonistName: state.protagonist.name },
        });
        return {
          mode: enabled ? 'graph_on' : 'graph_off',
          recall: recallAtK(hits.map((item) => item.record.turnIndex), [200], 20),
          graphHits: hits.filter((item) => item.graphPprRank !== undefined).length,
        };
      });
    } finally {
      copyStore.close();
    }
  } finally {
    clearRecallGraphCache();
    for (const suffix of ['', '-wal', '-shm']) fs.rmSync(`${copyPath}${suffix}`, { force: true });
  }
  console.log('\n--- [ABLATION 3] Cross-arc Latent Link (isolated VACUUM copy) ---');
  console.table(crossArcRows);

  const precisionQueries = queries.filter((query) => query.subKind === 'prose_only_buried').slice(0, 2);
  const previousEscape = getEngineConfig().retrieval.enableAgenticEscapeHatch;
  const precisionRows: Array<{ id: string; mode: string; recall: number; escapeHatchHit: number; escapeHatchDegraded: boolean }> = [];
  try {
    for (const query of precisionQueries) {
      for (const enabled of [false, true]) {
        updateRetrievalConfig({ enableAgenticEscapeHatch: enabled }, false);
        const trace = TurnTrace.silent();
        const precisionText = query.id === 'B1'
          ? '帮我核查第47回前后那场作坊巡视的原文，当时还藏着什么隐蔽嘱咐和原话细节？'
          : query.id === 'B2'
            ? '帮我核查第214回前后陆荷陪同赴宴的原文，席间到底留了什么隐蔽细节和原话？'
            : `帮我核查第${query.goldTurnIndices[0]}回前后在${query.location}的原文，当时到底写了什么隐蔽细节与原话？`;
        const compiled = await runPass0Compiler({
          worldPack: wp, meta, saveStore: store,
          state: { ...state, world: { ...state.world, location: query.location } }, lineageTurns: withRecentContext({ ...query, recentTurnsContext: [] }),
          actionIntent: { text: precisionText, directorMode: 'turbo' },
          l1WindowTurnIds: windowTurnIds, memoryRerankModeOverride: 'tiered_auto',
          queryRewriteModeOverride: 'adaptive', routerProviderOverride: 'local_graph_fts', trace,
        });
        const recalled = compiled.recalledMemories.map((memory) => memory.turnIndex);
        precisionRows.push({
          id: query.id, mode: enabled ? 'escape_on' : 'escape_off',
          recall: recallAtK(recalled, query.goldTurnIndices, 16),
          escapeHatchHit: compiled.memoryDiagnostics.filter((diagnostic) => diagnostic.escapeHatchHit).length,
          escapeHatchDegraded: trace.list().some((step) => step.id === 'p0.escape_hatch' && step.status === 'degraded'),
        });
      }
    }
  } finally {
    updateRetrievalConfig({ enableAgenticEscapeHatch: previousEscape }, false);
  }
  console.log('\n--- [ABLATION 4] Precision Time + Character Recall ---');
  console.table(precisionRows);

  const localQueries = queries.filter((query) => query.category !== 'idle_negative').slice(0, 8);
  const legacyLocalSearch = (text: string) => {
    const tokens = extractFtsBigrams(text, '', 112);
    if (tokens.length === 0) return [] as Array<{ record: FloorMemoryRecord; singleFloor?: boolean }>;
    const db = new DatabaseSync(R2_REALISTIC_DB_PATH, { readOnly: true });
    try {
      const excluded = [...windowTurnIds];
      const excludeClause = excluded.length ? ` AND l.id NOT IN (${excluded.map(() => '?').join(', ')})` : '';
      const cte = `WITH RECURSIVE lineage(id, parent_id, turn_index) AS (
        SELECT id, parent_id, turn_index FROM turns WHERE id = ?
        UNION ALL SELECT t.id, t.parent_id, t.turn_index FROM turns t JOIN lineage l ON t.id = l.parent_id)`;
      const match = tokens.map((token) => `"${token.replace(/"/g, '')}"`).join(' OR ');
      const args = [headTurnId, match, ...excluded, 32];
      const l1 = db.prepare(`${cte} SELECT memory_l1_fts.turn_id FROM memory_l1_fts JOIN lineage l ON l.id = memory_l1_fts.turn_id
        WHERE memory_l1_fts MATCH ? AND l.turn_index > 0${excludeClause} ORDER BY bm25(memory_l1_fts) LIMIT ?`).all(...args) as Array<{ turn_id: string }>;
      const prose = db.prepare(`${cte} SELECT turns_prose_fts.turn_id FROM turns_prose_fts JOIN lineage l ON l.id = turns_prose_fts.turn_id
        WHERE turns_prose_fts MATCH ? AND l.turn_index > 0${excludeClause}
        AND NOT EXISTS (SELECT 1 FROM memory_l1 m WHERE m.turn_id = l.id AND m.source = 'user_deleted')
        ORDER BY bm25(turns_prose_fts) LIMIT ?`).all(...args) as Array<{ turn_id: string }>;
      const ids = [...new Set([...l1, ...prose].map((row) => row.turn_id))].slice(0, 16);
      return store.getFloorMemoriesByTurnIds(ids).map((record) => ({ record, singleFloor: false }));
    } finally {
      db.close();
    }
  };
  const localRows = localQueries.map((query) => {
    const run = (upgradedMode: boolean) => {
      const hits = upgradedMode
        ? directSearch(query.userInput, 16, { enableGraphPpr: true, aliasGroups })
        : legacyLocalSearch(query.userInput);
      return applySafeTailDiversity(hits, (item) => ({
        summary: item.record.summary, presentEntities: item.record.presentEntities,
        arcTag: item.record.arcTag, commitments: item.record.commitments, singleFloor: item.singleFloor,
      }), { mode: 'fallback_filter' }).slice(0, 8).map((item) => item.item.record.turnIndex);
    };
    const before = run(false);
    const after = run(true);
    return { id: query.id, before: recallAtK(before, query.goldTurnIndices, 8), after: recallAtK(after, query.goldTurnIndices, 8) };
  });
  console.log('\n--- [ABLATION 5] Pure-local FTS Fallback ---');
  console.table(localRows);

  const report = {
    generatedAt: new Date().toISOString(),
    production: { baseline: baseline?.summary || null, upgraded, rows: productionRows },
    groups: { aliasOnly: aliasRows, crossArc: crossArcRows, precisionRecall: precisionRows, localFallback: localRows },
  };
  const outPath = path.join(R2_BENCHMARK_DIR, 'p5-r2-ablation-latest.json');
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2), 'utf8');
  console.log(`\n✅ Ablation report saved: ${outPath}`);
}

async function callRewriterSingle(params: {
  kind: 'siliconflow' | 'step5';
  model?: string;
  extraBody?: Record<string, unknown>;
  q: R2BenchmarkQuery;
  state: LiveWorldState;
  entities: WorldPackEntity[];
  openLoops: OpenLoopItem[];
  ruleFallback: ReturnType<typeof buildRuleAugmentedQuery>;
}): Promise<RewriteCaseOutput> {
  const { kind, model, extraBody = {}, q, entities, openLoops, ruleFallback } = params;
  const cfg = getEngineConfig();
  const t0 = Date.now();

  const knownPresent = Array.from(new Set([...q.prevPresentEntities, ...ruleFallback.focusEntities])).slice(0, 10);
  const aliasHints = entities
    .filter((e) => e.mvuNames.some((n) => knownPresent.includes(n)) || e.aliases.some((a) => q.userInput.includes(a)))
    .slice(0, 10)
    .map((e) => `${e.mvuNames[0] || e.comment}(别名:${e.aliases.slice(0, 4).join('/')})`)
    .join('；');
  const loopDigest = openLoops
    .slice(-15)
    .map((l) => `${l.title}${l.counterparty ? `(${l.counterparty})` : ''}`)
    .join('；');
  const recentDigest = q.recentTurnsContext
    .map((rt, idx) => `[近期${idx + 1}] 玩家:${rt.userInput} | 剧情:${rt.proseTail}`)
    .join('\n');

  const sys = `你是长篇交互小说的记忆检索前置改写器。只输出一行严格合法 JSON，绝不输出 Markdown 代码块或任何多余文字。
任务：
1. 判断玩家本轮行动是否需要回溯「长期历史记忆」（如旧承诺、暗号、旧案、远期恩怨、过去约定及后续改期/翻脸变更、跨轮因果链、旧物来源、人物暗算与微细节）。
   注意：
   - 即使玩家本轮措辞极短或不含历史关键词，只要其明显是在呼应「近两回尾声」中刚刚提到的旧人、旧物、旧约或悬念，也必须设 needsLongTermRecall=true，并从近两回上下文提炼出具体检索线索！
   - 若玩家仅在当下闲聊、吃喝歇息、赏景，或明确声明“不办正事/不提旧账”，即使出现了熟人或地名，必须设 needsLongTermRecall=false。
2. 若需要回溯，将输入中的代词（她/他/那位/上次/那东西）与别称还原为上下文已存在的规范名，并按独立线索拆成 1-4 条精炼检索子查询（每条 12-42 字），用于并发向量与全文检索；涉及旧约履约/变更时请把“初约、变更与最新方案”一并囊括进检索词。
3. 硬禁令：严禁脑补未在下方上下文出现的新人名、地名或剧情事实！
JSON 格式：{"needsLongTermRecall":boolean,"rewrittenQueries":["..."],"focusEntities":["..."]}`;

  const usr = `地点：${q.location}
近期在场/提及人物：${knownPresent.join('、') || '无'}
${aliasHints ? `别名对照：${aliasHints}\n` : ''}${loopDigest ? `活跃未决事项：${loopDigest}\n` : ''}近两回尾声：
${recentDigest}

玩家本轮行动：${q.userInput}`;

  const finish = (parsed: { needsLongTermRecall?: boolean; rewrittenQueries?: string[]; focusEntities?: string[] }) => {
    const modelNeeds = typeof parsed.needsLongTermRecall === 'boolean' ? parsed.needsLongTermRecall : true;
    const queries = Array.isArray(parsed.rewrittenQueries)
      ? parsed.rewrittenQueries.map((s) => String(s || '').trim()).filter(Boolean).slice(0, 4)
      : [];
    const focus = Array.isArray(parsed.focusEntities)
      ? parsed.focusEntities.map((s) => String(s || '').trim()).filter(Boolean).slice(0, 8)
      : ruleFallback.focusEntities;
    const hardSkip = !modelNeeds && !ruleFallback.needsLongTermRecall;
    const softGateDowngrade = !modelNeeds && ruleFallback.needsLongTermRecall;
    return {
      needsLongTermRecall: !hardSkip,
      softGateDowngrade,
      rewrittenQueries: queries.length > 0 ? queries : [ruleFallback.augmentedSurface],
      focusEntities: Array.from(new Set([...focus, ...ruleFallback.focusEntities])).slice(0, 10),
      latencyMs: Date.now() - t0,
      timedOut: false,
    };
  };

  try {
    if (kind === 'siliconflow') {
      const res = await fetch('https://api.siliconflow.cn/v1/chat/completions', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${cfg.embedding.apiKey}`,
        },
        body: JSON.stringify({
          model,
          temperature: 0.1,
          max_tokens: 380,
          messages: [
            { role: 'system', content: sys },
            { role: 'user', content: usr },
          ],
          ...extraBody,
        }),
        signal: AbortSignal.timeout(25_000),
      });
      if (!res.ok) throw new Error(`HTTP_${res.status}`);
      const body = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
      const raw = (body.choices?.[0]?.message?.content || '').trim();
      const cleaned = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
      const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
      const parsed = JSON.parse(jsonMatch ? jsonMatch[0] : cleaned) as {
        needsLongTermRecall?: boolean;
        rewrittenQueries?: string[];
        focusEntities?: string[];
      };
      return finish(parsed);
    }

    const res = await callAnthropicJson<{
      needsLongTermRecall?: boolean;
      rewrittenQueries?: string[];
      focusEntities?: string[];
    }>({
      endpoint: cfg.logic,
      system: [{ text: sys }],
      messages: [{ role: 'user', content: usr }],
      effort: 'low',
      timeoutMs: 45_000,
    });
    return finish(res.data);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      needsLongTermRecall: ruleFallback.needsLongTermRecall,
      softGateDowngrade: false,
      rewrittenQueries: ruleFallback.rewrittenQueries,
      focusEntities: ruleFallback.focusEntities,
      latencyMs: Date.now() - t0,
      timedOut: /timeout|aborted/i.test(msg),
      error: msg,
    };
  }
}

async function runSingleCaseFunnel(params: {
  store: SaveStore;
  headTurnId: string;
  excludeRecent: Set<string>;
  q: R2BenchmarkQuery;
  searchSurface: string;
  ftsPriorityText: string;
  subQueries: string[];
  focusEntities: string[];
  precomputedSubVecs?: (Float32Array | null)[];
  precomputedCandidates?: FloorMemoryRecord[];
  rrfLimit: number;
  rerankTopN: number | null;
  rerankModel?: string;
  docMaxChars?: number;
  jevCardMaxChars?: number;
  useLegacyCardFormat?: boolean;
  disableProseFts?: boolean;
  jevStateMaxChars?: number;
  jevTimeoutMs?: number;
  rerankTimeoutMs?: number;
}): Promise<{
  candidates: FloorMemoryRecord[];
  coarseTurns: number[];
  postRerankTurns: number[];
  pureSelected: FloorMemoryRecord[];
  arcSelected: FloorMemoryRecord[];
  rerankMs: number;
  jevMs: number;
  rerankTimedOut: boolean;
  jevTimedOut: boolean;
}> {
  const {
    store,
    headTurnId,
    excludeRecent,
    q,
    searchSurface,
    ftsPriorityText,
    subQueries,
    focusEntities,
    precomputedSubVecs,
    precomputedCandidates,
    rrfLimit,
    rerankTopN,
    rerankModel,
    docMaxChars = 1600,
    jevCardMaxChars = 1200,
    useLegacyCardFormat = false,
    disableProseFts = false,
    jevStateMaxChars = 3600,
    jevTimeoutMs = 20_000,
    rerankTimeoutMs = 35_000,
  } = params;

  let candidates: FloorMemoryRecord[];
  if (precomputedCandidates) {
    candidates = precomputedCandidates.slice(0, rrfLimit);
  } else {
    let subVecs: (Float32Array | null)[];
    if (precomputedSubVecs && precomputedSubVecs.length === subQueries.length) {
      subVecs = precomputedSubVecs;
    } else if (subQueries.length > 1) {
      subVecs = (await embedTexts(subQueries.map((s) => `${s}\n地点：${q.location}`), 30_000)) || subQueries.map(() => null);
    } else {
      subVecs = [await embedSingle(`${subQueries[0]}\n地点：${q.location}`)];
    }

    if (subQueries.length > 1) {
      const perSubLimit = Math.max(28, Math.ceil((rrfLimit * 1.4) / Math.min(subQueries.length, 3)));
      const merged = new Map<string, { record: FloorMemoryRecord; bestRank: number; sumRrf: number }>();
      for (let i = 0; i < subQueries.length; i += 1) {
        const subRes = store.searchLineageMemoriesDetailed(
          headTurnId,
          `${subQueries[i]}\n${q.location}`,
          excludeRecent,
          perSubLimit,
          subVecs[i] ?? null,
          focusEntities,
          {
            ftsPriorityText: `${subQueries[i]} ${focusEntities.join(' ')}`,
            disableProseFts,
          },
        );
        for (const item of subRes) {
          const prev = merged.get(item.record.turnId);
          if (!prev) {
            merged.set(item.record.turnId, { record: item.record, bestRank: item.rrfRank, sumRrf: item.rrfScore });
          } else {
            prev.bestRank = Math.min(prev.bestRank, item.rrfRank);
            prev.sumRrf = Math.max(prev.sumRrf, item.rrfScore) + 0.15 * Math.min(prev.sumRrf, item.rrfScore);
          }
        }
      }
      candidates = [...merged.values()]
        .sort((a, b) => a.bestRank - b.bestRank || b.sumRrf - a.sumRrf)
        .slice(0, rrfLimit)
        .map((x) => x.record);
    } else {
      candidates = store
        .searchLineageMemoriesDetailed(
          headTurnId,
          searchSurface,
          excludeRecent,
          rrfLimit,
          subVecs[0] ?? null,
          focusEntities,
          { ftsPriorityText, disableProseFts },
        )
        .map((x) => x.record);
    }
  }

  const coarseTurns = candidates.map((m) => m.turnIndex);
  const cardFormatter = useLegacyCardFormat ? formatLegacyFloorMemoryCard : formatFloorMemoryForRerank;

  let stage2Pool = candidates;
  let rerankMs = 0;
  let rerankTimedOut = false;
  if (rerankTopN !== null && candidates.length > 0) {
    const tRr0 = Date.now();
    const docs = candidates.map((m) => cardFormatter(m));
    const rrQuery =
      subQueries.length > 1
        ? `当前需要同时检索以下历史记忆线索：${subQueries.map((s, idx) => `(${idx + 1})${s}`).join('；')}`
        : `${q.userInput}\n${searchSurface.slice(0, 1600)}`;
    const rrRes = await callSiliconFlowRerank(rrQuery, docs, rerankTopN, {
      timeoutMs: rerankTimeoutMs,
      docMaxChars,
      modelOverride: rerankModel,
    });
    rerankMs = Date.now() - tRr0;
    if (rrRes && rrRes.length > 0) {
      const kept = rrRes
        .filter((r, i) => (r.score >= 0.015 || i < Math.min(14, rerankTopN)) && candidates[r.index])
        .map((r) => candidates[r.index]);
      stage2Pool = kept.length > 0 ? kept.slice(0, rerankTopN) : candidates.slice(0, rerankTopN);
    } else {
      rerankTimedOut = true;
      stage2Pool = candidates.slice(0, rerankTopN);
    }
    await sleep(120);
  } else {
    stage2Pool = candidates.slice(0, 36);
  }
  const postRerankTurns = stage2Pool.map((m) => m.turnIndex);

  const tJev0 = Date.now();
  const questions: Record<string, JevQuestion> = {};
  stage2Pool.forEach((m, idx) => {
    questions[`m_${idx}`] = {
      type: 'noul',
      instructions: `当前剧情续写是否实质需要回溯这条历史记忆档案？${cardFormatter(m).slice(0, jevCardMaxChars)}`,
    };
  });
  const jevState = `【历史记忆终审任务】判断以下候选历史事件是否是当前回合因果链、伏笔、承诺、暗号、微细节、时序变更或人物心结所必须调取的记忆（若仅是无关日常闲聊、或玩家明确不提旧事请给低分）：\n${q.userInput}\n${searchSurface.slice(0, jevStateMaxChars)}`;
  const jevResp = await callJevBatch(jevState, questions, { timeoutMs: jevTimeoutMs, maxRetries: 1 });
  const jevMs = Date.now() - tJev0;
  const jevTimedOut = !jevResp.ok;

  let pureSelected: FloorMemoryRecord[] = [];
  if (jevResp.ok) {
    pureSelected = stage2Pool
      .map((m, idx) => ({ m, score: Number(jevResp.answers[`m_${idx}`]?.noul ?? 0) }))
      .filter((x) => x.score >= 0.55)
      .sort((a, b) => b.score - a.score)
      .map((x) => x.m);
  }

  const arcSelected = [...pureSelected];
  const seenIds = new Set(arcSelected.map((m) => m.turnId));
  const hitArcs = Array.from(new Set(pureSelected.map((m) => m.arcTag?.trim()).filter((x): x is string => Boolean(x))));
  if (hitArcs.length > 0) {
    const siblings = store.getFloorMemoriesByArcTags(headTurnId, hitArcs, excludeRecent);
    for (const s of siblings) {
      if (arcSelected.length >= 48) break;
      if (!seenIds.has(s.turnId)) {
        seenIds.add(s.turnId);
        arcSelected.push(s);
      }
    }
  }

  return {
    candidates,
    coarseTurns,
    postRerankTurns,
    pureSelected,
    arcSelected,
    rerankMs,
    jevMs,
    rerankTimedOut,
    jevTimedOut,
  };
}

async function main() {
  const skipStep5 = process.argv.includes('--skip-step5');
  const ablation = process.argv.includes('--ablation');
  const ablationOnly = process.argv.includes('--ablation-only');
  const wp = new WorldPackStore(path.join(WORLDPACKS_DIR, 'jiang_daren.worldpack.sqlite'));
  const store = new SaveStore(R2_REALISTIC_DB_PATH);

  try {
    const meta = wp.getMeta();
    const allEntities = wp.listEntities();
    const queries = buildR2BenchmarkQueries();
    const head1000 = getR2SliceTurnId(store, 1000);
    const lineage1000 = store.getLineageTurns(head1000);
    const part1000 = computeMemoryPartition(lineage1000, { minWindowTurns: 6, batchSize: 6 });
    const state1000 = store.projectStateAt(head1000, meta);
    const activeLoops1000 = state1000.openLoops.filter((l) => l.status === 'open' || l.status === 'progressed');
    const poolSize = store.getEligibleLineageFloorMemories(head1000, part1000.windowTurnIds).length;

    console.log(
      `\n================ Phase 5 Round 2 Pure Single-Concurrency Benchmark ================\n` +
        `DB: ${R2_REALISTIC_DB_PATH} | Depth: 1000 turns | Window: 6→12 (active ${part1000.windowTurns.length} turns) | Searchable pool: ${poolSize} | Queries: ${queries.length}\n`,
    );

    // 预计算全部 48 题的 rule_0ms 表面与单条向量（保证 Exp 1/2/3 同场零偏差！）
    interface PreppedCase {
      q: R2BenchmarkQuery;
      recentMock: TurnRecord[];
      baseSurface: string;
      ruleRes: ReturnType<typeof buildRuleAugmentedQuery>;
      searchSurface: string;
      ftsPriorityText: string;
      focusEntities: string[];
      vec: Float32Array | null;
    }

    const prepped: PreppedCase[] = [];
    const embedInputs: string[] = [];

    for (const q of queries) {
      const recentMock: TurnRecord[] = q.recentTurnsContext.map((rt, idx) => ({
        id: `m_${idx}`,
        parentId: null,
        turnIndex: 999 + idx,
        proseVersion: 1,
        userInput: rt.userInput,
        actionIntent: null,
        proseText: rt.proseTail,
        directorSheet: null,
        options: [],
        guardrailAlerts: [],
        activatedLoreIds: [],
        metrics: {},
        aftermathStatus: 'complete',
        createdAt: Date.now(),
      }));
      // 模拟真实 pass0-compiler 的长 querySurface（前导时空 + 近两回 900 字铺垫 + 尾部玩家行动！）
      const paddedRecent = q.recentTurnsContext
        .map(
          (r) =>
            `玩家：${r.userInput}\n剧情：${r.proseTail} 堂中灯火微晃，茶香淡淡散开，窗外风声轻拂檐角，众人各自思忖局势动向，并未立刻打破沉默，只听得更鼓远远传来，屋内气氛一时凝重而克制。`,
        )
        .join('\n\n');
      const baseSurface = `当前时空：${state1000.world.eraDate}｜地点：${q.location}\n${paddedRecent}\n\n玩家本轮行动：${q.userInput}`;
      const ruleRes = buildRuleAugmentedQuery({
        userInput: q.userInput,
        location: q.location,
        recentTurns: recentMock,
        state: state1000,
        entities: allEntities,
        activeOpenLoops: activeLoops1000,
        prevPresentEntities: q.prevPresentEntities,
      });
      const focusEntities = Array.from(
        new Set([...Object.keys(state1000.characters).filter((n) => baseSurface.includes(n)), ...ruleRes.focusEntities]),
      );

    if (ablationOnly) {
      await runAblationSuite({
        store, wp, meta, allEntities, queries, headTurnId: head1000, lineageTurns: lineage1000,
        windowTurnIds: part1000.windowTurnIds, state: state1000,
      });
      return;
    }
      const searchSurface = `${baseSurface}\n${ruleRes.augmentedSurface}`;
      const ftsPriorityText = `${q.userInput} ${ruleRes.augmentedSurface} ${focusEntities.join(' ')}`;
      embedInputs.push(`${ruleRes.augmentedSurface}\n地点：${q.location}`);
      prepped.push({
        q,
        recentMock,
        baseSurface,
        ruleRes,
        searchSurface,
        ftsPriorityText,
        focusEntities,
        vec: null,
      });
    }

    const preVecs = (await embedTexts(embedInputs, 35_000)) || embedInputs.map(() => null);
    prepped.forEach((p, idx) => {
      p.vec = preVecs[idx] ?? null;
    });

    const report: Record<string, unknown> = {
      generatedAt: new Date().toISOString(),
      poolSize,
      queryCount: queries.length,
    };

    // =========================================================================
    // Exp 1: FTS5 前置截断 Bug 修复前 vs 修复后（+ turns_prose_fts 第 4 路）
    // =========================================================================
    console.log('\n--- [EXP 1] FTS5 前置截断 Bug 修复前 vs 修复后 (+ turns_prose_fts 第4路) · 单并发 ---');
    const exp1Rows: ReturnType<typeof summarizeR2Rows>[] = [];
    const exp1Configs = [
      {
        label: 'Fix-1: FTS112置顶(无正文FTS) + RRF36 -> Jev(1200)',
        disableProseFts: true,
        useLegacyCardFormat: false,
        jevCardMaxChars: 1200,
        jevStateMaxChars: 3600,
      },
      {
        label: 'Fix-2: FTS112置顶 + turns_prose_fts第4路 + RRF36 -> Jev(1200)',
        disableProseFts: false,
        useLegacyCardFormat: false,
        jevCardMaxChars: 1200,
        jevStateMaxChars: 3600,
      },
    ];

    let rrf36FixedRows: EvalCaseRow[] = [];
    for (const c of exp1Configs) {
      const rows: EvalCaseRow[] = [];
      for (const p of prepped) {
        const t0 = Date.now();
        const res = await runSingleCaseFunnel({
          store,
          headTurnId: head1000,
          excludeRecent: part1000.windowTurnIds,
          q: p.q,
          searchSurface: p.searchSurface,
          ftsPriorityText: p.ftsPriorityText,
          subQueries: [p.ruleRes.augmentedSurface],
          focusEntities: p.focusEntities,
          precomputedSubVecs: [p.vec],
          rrfLimit: 36,
          rerankTopN: null,
          useLegacyCardFormat: c.useLegacyCardFormat,
          jevCardMaxChars: c.jevCardMaxChars,
          jevStateMaxChars: c.jevStateMaxChars,
          disableProseFts: c.disableProseFts,
        });
        rows.push({
          id: p.q.id,
          category: p.q.category,
          subKind: p.q.subKind,
          gold: p.q.goldTurnIndices,
          latestCriticalTurn: p.q.latestCriticalTurn,
          coarseTurns: res.coarseTurns,
          postRerankTurns: res.postRerankTurns,
          pureRecalled: res.pureSelected.map((m) => m.turnIndex),
          arcRecalled: res.arcSelected.map((m) => m.turnIndex),
          totalMs: Date.now() - t0,
          rewriteMs: 0,
          rerankMs: res.rerankMs,
          jevMs: res.jevMs,
          rerankTimedOut: res.rerankTimedOut,
          jevTimedOut: res.jevTimedOut,
          rewriteTimedOut: false,
          gateSkipped: false,
          hallucinations: [],
          pureSelectedRecords: res.pureSelected,
          arcSelectedRecords: res.arcSelected,
        });
      }
      if (c.label.startsWith('Fix-2')) rrf36FixedRows = rows;
      const sum = summarizeR2Rows(c.label, rows);
      exp1Rows.push(sum);
      console.log(
        `  -> ${sum.scheme}\n     Coarse=${sum.coarseR} | PureR16=${sum.pureR16} | ArcR20=${sum.arcR20} | B_prose=${sum.B_prose} | B_priv=${sum.B_priv} | T_lat=${sum.T_latest} | NegFP=${sum.negFP} | P50=${sum.p50Ms}ms`,
      );
    }
    report.exp1FtsFix = exp1Rows;

    // 预计算四路 RRF100 候选池供 Exp 2 & Exp 3 共享（确保严格单一变量！）
    const rrf100Cache = new Map<string, FloorMemoryRecord[]>();
    for (const p of prepped) {
      const cands = store
        .searchLineageMemoriesDetailed(
          head1000,
          p.searchSurface,
          part1000.windowTurnIds,
          100,
          p.vec,
          p.focusEntities,
          { ftsPriorityText: p.ftsPriorityText },
        )
        .map((x) => x.record);
      rrf100Cache.set(p.q.id, cands);
    }

    // =========================================================================
    // Exp 2: 宽漏斗梯度对比（单并发，1600 字富档 + 8B）
    // =========================================================================
    console.log('\n--- [EXP 2] 宽漏斗梯度对比 (RRF36 / 60->32 / 80->36 / 100->38 · Qwen3-Reranker-8B · 1600字) ---');
    const exp2Rows: ReturnType<typeof summarizeR2Rows>[] = [
      summarizeR2Rows('RRF36 -> Jev (无重排基线)', rrf36FixedRows),
    ];
    let rrf80_8b_1600_rows: EvalCaseRow[] = [];

    for (const fc of [
      { label: 'RRF60 -> RR8B(32, 1600字) -> Jev(1200)', rrfLimit: 60, rerankTopN: 32 },
      { label: 'RRF80 -> RR8B(36, 1600字) -> Jev(1200) [新默认]', rrfLimit: 80, rerankTopN: 36 },
      { label: 'RRF100 -> RR8B(38, 1600字) -> Jev(1200)', rrfLimit: 100, rerankTopN: 38 },
    ]) {
      const rows: EvalCaseRow[] = [];
      for (const p of prepped) {
        const t0 = Date.now();
        const res = await runSingleCaseFunnel({
          store,
          headTurnId: head1000,
          excludeRecent: part1000.windowTurnIds,
          q: p.q,
          searchSurface: p.searchSurface,
          ftsPriorityText: p.ftsPriorityText,
          subQueries: [p.ruleRes.augmentedSurface],
          focusEntities: p.focusEntities,
          precomputedCandidates: rrf100Cache.get(p.q.id)!,
          rrfLimit: fc.rrfLimit,
          rerankTopN: fc.rerankTopN,
          rerankModel: 'Qwen/Qwen3-Reranker-8B',
          docMaxChars: 1600,
          jevCardMaxChars: 1200,
        });
        rows.push({
          id: p.q.id,
          category: p.q.category,
          subKind: p.q.subKind,
          gold: p.q.goldTurnIndices,
          latestCriticalTurn: p.q.latestCriticalTurn,
          coarseTurns: res.coarseTurns,
          postRerankTurns: res.postRerankTurns,
          pureRecalled: res.pureSelected.map((m) => m.turnIndex),
          arcRecalled: res.arcSelected.map((m) => m.turnIndex),
          totalMs: Date.now() - t0,
          rewriteMs: 0,
          rerankMs: res.rerankMs,
          jevMs: res.jevMs,
          rerankTimedOut: res.rerankTimedOut,
          jevTimedOut: res.jevTimedOut,
          rewriteTimedOut: false,
          gateSkipped: false,
          hallucinations: [],
          pureSelectedRecords: res.pureSelected,
          arcSelectedRecords: res.arcSelected,
        });
      }
      if (fc.rrfLimit === 80) rrf80_8b_1600_rows = rows;
      const sum = summarizeR2Rows(fc.label, rows);
      exp2Rows.push(sum);
      console.log(
        `  -> ${sum.scheme}\n     Coarse=${sum.coarseR} | PostRR=${sum.postRrR} | PureR16=${sum.pureR16} | ArcR20=${sum.arcR20} | B_prose=${sum.B_prose} | B_priv=${sum.B_priv} | I_multi=${sum.I_multi} | NegFP=${sum.negFP} | TO=${sum.timeouts} | RRP50=${sum.rrP50}ms`,
      );
    }
    report.exp2FunnelWidths = exp2Rows;

    // =========================================================================
    // Exp 3: Qwen3-Reranker-4B vs 8B × 420 字旧切片 vs 1600 字富档（单并发全 4 格）
    // =========================================================================
    console.log('\n--- [EXP 3] Qwen3-Reranker-4B vs 8B × 420字旧切片 vs 1600字完整富档 (RRF80->36 · 单并发) ---');
    const exp3Rows: ReturnType<typeof summarizeR2Rows>[] = [];
    const exp3Specs = [
      {
        label: 'RR-4B × 420字旧切片(+Jev360)',
        model: 'Qwen/Qwen3-Reranker-4B',
        docMaxChars: 420,
        jevCardMaxChars: 360,
        useLegacyCardFormat: true,
        reuseRows: null as EvalCaseRow[] | null,
      },
      {
        label: 'RR-4B × 1600字完整富档(+Jev1200)',
        model: 'Qwen/Qwen3-Reranker-4B',
        docMaxChars: 1600,
        jevCardMaxChars: 1200,
        useLegacyCardFormat: false,
        reuseRows: null as EvalCaseRow[] | null,
      },
      {
        label: 'RR-8B × 420字旧切片(+Jev360)',
        model: 'Qwen/Qwen3-Reranker-8B',
        docMaxChars: 420,
        jevCardMaxChars: 360,
        useLegacyCardFormat: true,
        reuseRows: null as EvalCaseRow[] | null,
      },
      {
        label: 'RR-8B × 1600字完整富档(+Jev1200)',
        model: 'Qwen/Qwen3-Reranker-8B',
        docMaxChars: 1600,
        jevCardMaxChars: 1200,
        useLegacyCardFormat: false,
        reuseRows: rrf80_8b_1600_rows,
      },
    ];

    let rrf80_4b_1600_rows: EvalCaseRow[] = [];
    for (const sp of exp3Specs) {
      let rows: EvalCaseRow[];
      if (sp.reuseRows) {
        rows = sp.reuseRows;
      } else {
        rows = [];
        for (const p of prepped) {
          const t0 = Date.now();
          const res = await runSingleCaseFunnel({
            store,
            headTurnId: head1000,
            excludeRecent: part1000.windowTurnIds,
            q: p.q,
            searchSurface: p.searchSurface,
            ftsPriorityText: p.ftsPriorityText,
            subQueries: [p.ruleRes.augmentedSurface],
            focusEntities: p.focusEntities,
            precomputedCandidates: rrf100Cache.get(p.q.id)!,
            rrfLimit: 80,
            rerankTopN: 36,
            rerankModel: sp.model,
            docMaxChars: sp.docMaxChars,
            jevCardMaxChars: sp.jevCardMaxChars,
            useLegacyCardFormat: sp.useLegacyCardFormat,
          });
          rows.push({
            id: p.q.id,
            category: p.q.category,
            subKind: p.q.subKind,
            gold: p.q.goldTurnIndices,
            latestCriticalTurn: p.q.latestCriticalTurn,
            coarseTurns: res.coarseTurns,
            postRerankTurns: res.postRerankTurns,
            pureRecalled: res.pureSelected.map((m) => m.turnIndex),
            arcRecalled: res.arcSelected.map((m) => m.turnIndex),
            totalMs: Date.now() - t0,
            rewriteMs: 0,
            rerankMs: res.rerankMs,
            jevMs: res.jevMs,
            rerankTimedOut: res.rerankTimedOut,
            jevTimedOut: res.jevTimedOut,
            rewriteTimedOut: false,
            gateSkipped: false,
            hallucinations: [],
            pureSelectedRecords: res.pureSelected,
            arcSelectedRecords: res.arcSelected,
          });
        }
      }
      if (sp.model === 'Qwen/Qwen3-Reranker-4B' && sp.docMaxChars === 1600) {
        rrf80_4b_1600_rows = rows;
      }
      const sum = summarizeR2Rows(sp.label, rows);
      exp3Rows.push(sum);
      console.log(
        `  -> ${sum.scheme}\n     PostRR=${sum.postRrR} | PureR16=${sum.pureR16} | ArcR20=${sum.arcR20} | B_prose=${sum.B_prose} | B_priv=${sum.B_priv} | T_lat=${sum.T_latest} | NegFP=${sum.negFP} | TO=${sum.timeouts} | RRP50=${sum.rrP50}ms RRP95=${sum.rrP95}ms`,
      );
    }
    report.exp3RerankerMatrix = exp3Rows;

    // 选出 Exp 3 中表现最好的重排模型（以 PureR16 + B_priv + 延迟综合对比）用于 Exp 4
    const rr4bSum = exp3Rows[1];
    const rr8bSum = exp3Rows[3];
    const use4B = parseFloat(rr4bSum.pureR16) > parseFloat(rr8bSum.pureR16);
    const bestRrModel = use4B ? 'Qwen/Qwen3-Reranker-4B' : 'Qwen/Qwen3-Reranker-8B';
    const bestRrBaselineById = new Map((use4B ? rrf80_4b_1600_rows : rrf80_8b_1600_rows).map((r) => [r.id, r]));
    console.log(`\n  [Exp 3 Winner for Exp 4]: ${bestRrModel} (4B PureR16=${rr4bSum.pureR16} RRP50=${rr4bSum.rrP50}ms vs 8B PureR16=${rr8bSum.pureR16} RRP50=${rr8bSum.rrP50}ms)`);

    // =========================================================================
    // Exp 4: Query Rewrite 4 档单并发对比（配自适应触发 + 软降级闸门 + 宽漏斗 RRF80->36）
    // =========================================================================
    console.log('\n--- [EXP 4] Query Rewrite 4 档单并发对比 (Adaptive + Soft Gate + RRF80->36->Jev) ---');
    const knownUniverseNames = new Set<string>([
      ...Object.keys(state1000.characters),
      ...allEntities.flatMap((e) => [...e.mvuNames, ...e.aliases]),
      '南姊', '陈伯', '沈医师', '赵德福', '周铁手', '小六子', '徐轻灵', '徐轻舟', '阿九', '林七娘', '沈微', '李灼', '梁秋实', '陆嘉羽', '林惊鹤', '薛展', '陆荷', '老孙头', '周明远', '宋怀远', '阿福', '姜念之',
    ]);

    const exp4Rows: ReturnType<typeof summarizeR2Rows>[] = [
      summarizeR2Rows(`rule_0ms + RRF80->36(${bestRrModel.split('/').pop()})->Jev`, use4B ? rrf80_4b_1600_rows : rrf80_8b_1600_rows),
    ];

    const rwSpecs: Array<{
      id: string;
      label: string;
      kind: 'siliconflow' | 'step5';
      model?: string;
      extraBody?: Record<string, unknown>;
    }> = [
      { id: 'qwen3_30b', label: 'Qwen3-30B-A3B-Inst [adaptive]', kind: 'siliconflow', model: 'Qwen/Qwen3-30B-A3B-Instruct-2507' },
      { id: 'qwen3_14b', label: 'Qwen3-14B(no-think) [adaptive]', kind: 'siliconflow', model: 'Qwen/Qwen3-14B', extraBody: { enable_thinking: false } },
      ...(skipStep5 ? [] : [{ id: 'step5_low', label: 'step-5(low) [adaptive]', kind: 'step5' as const }]),
    ];

    let bestFullPipelineRows: EvalCaseRow[] = [];

    for (const sp of rwSpecs) {
      const rows: EvalCaseRow[] = [];
      let triggeredCount = 0;
      for (const p of prepped) {
        const trigger = shouldTriggerAdaptiveRewrite(p.q.userInput, poolSize, 36);
        if (!trigger) {
          // 未触发 LLM 改写时与同配置 rule_0ms + bestRrModel 完全等价，直接无损复用避免重复请求
          const cached = bestRrBaselineById.get(p.q.id)!;
          rows.push(cached);
          continue;
        }

        const t0 = Date.now();
        triggeredCount += 1;
        const rwOut = await callRewriterSingle({
          kind: sp.kind,
          model: sp.model,
          extraBody: sp.extraBody,
          q: p.q,
          state: state1000,
          entities: allEntities,
          openLoops: activeLoops1000,
          ruleFallback: p.ruleRes,
        });
        await sleep(120);

        const hallucinations = rwOut.focusEntities.filter(
          (ent) => ent.length >= 2 && !knownUniverseNames.has(ent) && !p.baseSurface.includes(ent) && !p.q.location.includes(ent),
        );

        if (trigger && !rwOut.needsLongTermRecall) {
          rows.push({
            id: p.q.id,
            category: p.q.category,
            subKind: p.q.subKind,
            gold: p.q.goldTurnIndices,
            latestCriticalTurn: p.q.latestCriticalTurn,
            coarseTurns: [],
            postRerankTurns: [],
            pureRecalled: [],
            arcRecalled: [],
            totalMs: Date.now() - t0,
            rewriteMs: rwOut.latencyMs,
            rerankMs: 0,
            jevMs: 0,
            rerankTimedOut: false,
            jevTimedOut: false,
            rewriteTimedOut: rwOut.timedOut,
            gateSkipped: true,
            hallucinations,
            pureSelectedRecords: [],
            arcSelectedRecords: [],
          });
          continue;
        }

        const focusEntities = Array.from(new Set([...p.focusEntities, ...rwOut.focusEntities]));
        const searchSurface = `${p.baseSurface}\n${rwOut.rewrittenQueries.join('\n')}`;
        const ftsPriorityText = `${p.q.userInput} ${rwOut.rewrittenQueries.join(' ')} ${focusEntities.join(' ')}`;

        const res = await runSingleCaseFunnel({
          store,
          headTurnId: head1000,
          excludeRecent: part1000.windowTurnIds,
          q: p.q,
          searchSurface,
          ftsPriorityText,
          subQueries: rwOut.rewrittenQueries,
          focusEntities,
          precomputedSubVecs: !trigger ? [p.vec] : undefined,
          rrfLimit: rwOut.softGateDowngrade ? 36 : 80,
          rerankTopN: rwOut.softGateDowngrade ? null : 36,
          rerankModel: bestRrModel,
          docMaxChars: 1600,
          jevCardMaxChars: 1200,
        });

        rows.push({
          id: p.q.id,
          category: p.q.category,
          subKind: p.q.subKind,
          gold: p.q.goldTurnIndices,
          latestCriticalTurn: p.q.latestCriticalTurn,
          coarseTurns: res.coarseTurns,
          postRerankTurns: res.postRerankTurns,
          pureRecalled: res.pureSelected.map((m) => m.turnIndex),
          arcRecalled: res.arcSelected.map((m) => m.turnIndex),
          totalMs: Date.now() - t0,
          rewriteMs: rwOut.latencyMs,
          rerankMs: res.rerankMs,
          jevMs: res.jevMs,
          rerankTimedOut: res.rerankTimedOut,
          jevTimedOut: res.jevTimedOut,
          rewriteTimedOut: rwOut.timedOut,
          gateSkipped: false,
          hallucinations,
          pureSelectedRecords: res.pureSelected,
          arcSelectedRecords: res.arcSelected,
        });
      }
      if (sp.id === 'qwen3_30b') bestFullPipelineRows = rows;
      const sum = summarizeR2Rows(`${sp.label} (触发${triggeredCount}/${queries.length})`, rows);
      exp4Rows.push(sum);
      console.log(
        `  -> ${sum.scheme}\n     PureR16=${sum.pureR16} | ArcR20=${sum.arcR20} | NDCG=${sum.ndcg12} | I_zero=${sum.I_zero} | I_multi=${sum.I_multi} | T_lat=${sum.T_latest} | B_prose=${sum.B_prose} | B_priv=${sum.B_priv} | NegFP=${sum.negFP} | TO=${sum.timeouts} | P50=${sum.p50Ms}ms P95=${sum.p95Ms}ms`,
      );
    }
    report.exp4RewriteMatrix = exp4Rows;

    // =========================================================================
    // Exp 5: 载荷送达真针覆盖核验（旧 320 字断句无 privateNotes vs 新核心 Top-6 无损整文 + 900 字上下文钻取 + 时序升序）
    // =========================================================================
    console.log('\n--- [EXP 5] 主笔载荷送达真针覆盖对比 (旧320字断句 vs 新Top-6无损原稿直出+900字上下文+时间升序) ---');
    const turnById = new Map(lineage1000.map((t) => [t.id, t]));
    const proseByTurnId = new Map(lineage1000.map((t) => [t.id, t.proseText]));
    let totalNeedles = 0;
    let oldPayloadHits = 0;
    let newPayloadHits = 0;
    let temporalOrderCorrect = 0;
    let temporalTotal = 0;
    const missedNeedlesNew: string[] = [];

    for (const row of bestFullPipelineRows) {
      const q = queries.find((x) => x.id === row.id)!;
      if (!q.needleKeywords || q.needleKeywords.length === 0) continue;
      const recalled = row.arcSelectedRecords;

      // 旧载荷模拟：仅 summary/quotes/actions(无 privateNotes / 无 notableDetails / 无整篇原稿)，钻取限 320 字
      const oldDrilled = extractFuzzyProseSnippets({
        queryText: q.userInput,
        memories: recalled,
        proseByTurnId,
        maxPerMemory: 2,
        snippetMaxChars: 320,
      });
      const oldSnipMap = new Map<string, string[]>();
      for (const s of oldDrilled) {
        const list = oldSnipMap.get(s.turnId) || [];
        list.push(s.snippet);
        oldSnipMap.set(s.turnId, list);
      }
      const oldText = recalled
        .map(
          (m) =>
            `${m.summary} ${m.exactQuotes.slice(0, 3).map((x) => x.quote).join(' ')} ${(oldSnipMap.get(m.turnId) || []).join(' ')}`,
        )
        .join('\n');

      // 新载荷：核心 Top-6 直出 100% 无损原稿 + 其余富卡(含 privateNotes & notableDetails) + 900 字上下文 + 强制时间升序
      const fullMap = new Map<string, FullProseTurnPayload>();
      for (const m of row.pureSelectedRecords.slice(0, 6)) {
        const tr = turnById.get(m.turnId);
        if (tr) fullMap.set(m.turnId, { userInput: tr.userInput, proseText: tr.proseText });
      }
      const remForDrill = recalled.filter((m) => !fullMap.has(m.turnId));
      const newDrilled = extractFuzzyProseSnippets({
        queryText: q.userInput,
        memories: remForDrill,
        proseByTurnId,
        maxPerMemory: 2,
        snippetMaxChars: 900,
      });
      const newSnipMap = new Map<string, string[]>();
      for (const s of newDrilled) {
        const list = newSnipMap.get(s.turnId) || [];
        list.push(s.snippet);
        newSnipMap.set(s.turnId, list);
      }
      const newText = formatRecalledMemoriesWithBudget(recalled, 160_000, newSnipMap, fullMap);

      for (const kw of q.needleKeywords) {
        totalNeedles += 1;
        if (oldText.includes(kw)) oldPayloadHits += 1;
        if (newText.includes(kw)) {
          newPayloadHits += 1;
        } else {
          missedNeedlesNew.push(`${q.id}:${kw}`);
        }
      }

      if (q.latestCriticalTurn !== undefined && q.goldTurnIndices.length >= 2) {
        temporalTotal += 1;
        const posEarliest = newText.indexOf(`第${Math.min(...q.goldTurnIndices)}回`);
        const posLatest = newText.indexOf(`第${q.latestCriticalTurn}回`);
        if (posLatest >= 0 && (posEarliest < 0 || posLatest > posEarliest)) {
          temporalOrderCorrect += 1;
        }
      }
    }

    const exp5Summary = {
      totalNeedles,
      oldPayloadHits,
      oldPayloadPct: `${((oldPayloadHits / Math.max(1, totalNeedles)) * 100).toFixed(1)}%`,
      newPayloadHits,
      newPayloadPct: `${((newPayloadHits / Math.max(1, totalNeedles)) * 100).toFixed(1)}%`,
      temporalOrderCorrect: `${temporalOrderCorrect}/${temporalTotal}`,
      missedNeedlesNew,
    };
    report.exp5PayloadDelivery = exp5Summary;
    console.log('  Exp 5 载荷送达核验:', exp5Summary);

    // 汇总打印全部清晰表格
    console.log('\n==================== EXP 1: FTS5 Bug 修复前后对比 ====================');
    console.table(exp1Rows);
    console.log('\n==================== EXP 2: 宽漏斗梯度对比 ====================');
    console.table(exp2Rows);
    console.log('\n==================== EXP 3: Reranker 4B vs 8B × 420字 vs 1600字 ====================');
    console.table(exp3Rows);
    console.log('\n==================== EXP 4: Query Rewrite 4 档单并发对比 ====================');
    console.table(exp4Rows);

    const outPath = path.join(R2_BENCHMARK_DIR, 'p5-r2-eval-report.json');
    fs.writeFileSync(outPath, JSON.stringify(report, null, 2), 'utf8');
    console.log(`\n✅ Round 2 全套单并发评测报告已落盘：${outPath}`);
    if (ablation) {
      await runAblationSuite({
        store, wp, meta, allEntities, queries, headTurnId: head1000, lineageTurns: lineage1000,
        windowTurnIds: part1000.windowTurnIds, state: state1000,
      });
    }
  } finally {
    store.close();
    wp.close();
  }
}

main().catch((err) => {
  console.error('❌ Round 2 benchmark failed:', err);
  process.exit(1);
});
