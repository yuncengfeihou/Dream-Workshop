import { loggedFetch } from '../logger.js';
import { sanitizeProseForPrompt } from '../../shared/text-rules.js';
import type {
  FloorMemoryRecord,
  MemoryRerankMode,
  TextTransformRule,
  TurnInspectMemoryDetail,
  TurnRecord,
} from '../../shared/types.js';
import { getEngineConfig, getEngineConfigVersion } from '../config.js';
import { callJevBatch, type JevQuestion } from './jev.js';
import { applySafeTailDiversity } from '../engine/recall-graph.js';

let rerankCircuitOpenUntil = 0;
let rerankCircuitConfigVersion = -1;
let lastRerankError: string | null = null;

export function getLastRerankError(): string | null {
  return lastRerankError;
}

export { estimateTokens } from '../../shared/tokens.js';

export interface SiliconFlowRerankOptions {
  timeoutMs?: number;
  docMaxChars?: number;
  modelOverride?: string;
  signal?: AbortSignal;
}

/**
 * 调用交叉重排模型（默认硅基流动 Qwen3-Reranker-8B / 可切 4B）进行宽漏斗高精度语义重排：
 * - Round 2 实证：放宽至 1600 字完整富卡（0 额外延迟），默认超时 35s 杜绝排队误降级。
 */
export async function callSiliconFlowRerank(
  query: string,
  docs: string[],
  topN: number,
  timeoutOrOptions?: number | SiliconFlowRerankOptions,
): Promise<Array<{ index: number; score: number }> | null> {
  if (docs.length === 0) return [];
  const opts: SiliconFlowRerankOptions =
    typeof timeoutOrOptions === 'number' ? { timeoutMs: timeoutOrOptions } : timeoutOrOptions || {};
  if (opts.signal?.aborted) {
    lastRerankError = 'Reranker 请求已取消';
    return null;
  }
  const cfgVer = getEngineConfigVersion();
  if (cfgVer !== rerankCircuitConfigVersion) {
    rerankCircuitOpenUntil = 0;
    rerankCircuitConfigVersion = cfgVer;
  }
  if (Date.now() < rerankCircuitOpenUntil) {
    lastRerankError = 'Reranker 鉴权熔断冷却中（401/403）';
    return null;
  }

  const engineCfg = getEngineConfig();
  const cfg = engineCfg.rerank;
  if (!cfg.apiKey) {
    lastRerankError = '未配置 Reranker API Key';
    return null;
  }

  const timeoutMs = opts.timeoutMs ?? cfg.timeoutMs ?? 35_000;
  const docMaxChars = opts.docMaxChars ?? engineCfg.retrieval.rerankDocMaxChars ?? 1600;
  const model = opts.modelOverride?.trim() || cfg.model;

  try {
    const combinedSignal = opts.signal
      ? AbortSignal.any([AbortSignal.timeout(timeoutMs), opts.signal])
      : AbortSignal.timeout(timeoutMs);
    const res = await loggedFetch('rerank', cfg.baseUrl, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${cfg.apiKey}`,
      },
      body: JSON.stringify({
        model,
        query: query.slice(0, 2400),
        documents: docs.map((d) => d.slice(0, docMaxChars)),
        top_n: Math.min(topN, docs.length),
      }),
      signal: combinedSignal,
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      if (res.status === 401 || res.status === 403) {
        rerankCircuitOpenUntil = Date.now() + 5 * 60_000;
      }
      lastRerankError = `Reranker HTTP ${res.status}${txt ? `: ${txt.slice(0, 160)}` : ''}`;
      return null;
    }
    const data = (await res.json()) as {
      results?: Array<{ index: number; relevance_score: number }>;
    };
    if (!Array.isArray(data.results)) {
      lastRerankError = 'Reranker 响应格式异常（缺少 results）';
      return null;
    }
    lastRerankError = null;
    return data.results
      .map((r) => ({ index: r.index, score: Number(r.relevance_score || 0) }))
      .sort((a, b) => b.score - a.score);
  } catch (err) {
    lastRerankError = err instanceof Error ? err.message : String(err);
    return null;
  }
}

/**
 * 完整无盲截的 FloorMemory 富索引卡渲染（供 Reranker 与 Jev 终审全貌审阅）：
 * 补齐此前被丢弃的 keyActions、privateNotes、notableDetails、mentionedEntities 及全量原话/承诺/知情传递。
 */
export function formatFloorMemoryForRerank(m: FloorMemoryRecord, proseMatchSnippet?: string): string {
  const arcPrefix = m.arcTag ? `〔事件弧:${m.arcTag}〕` : '';
  const locDisplay = m.region && (!m.location || !m.location.includes(m.region))
    ? `${m.region}·${m.location || '未名地'}`
    : m.location;
  const parts: string[] = [
    `[第${m.turnIndex}回·${m.eraDate}·${locDisplay}]${arcPrefix} ${m.summary}`,
  ];
  if (proseMatchSnippet?.trim()) {
    parts.push(`原文命中片段：「${proseMatchSnippet.trim()}」`);
  }
  if (m.presentEntities.length > 0) {
    parts.push(`在场：${m.presentEntities.join('、')}`);
  }
  if (m.mentionedEntities.length > 0) {
    parts.push(`提及：${m.mentionedEntities.join('、')}`);
  }
  if (m.keyActions.length > 0) {
    parts.push(
      `关键动作：${m.keyActions
        .map((a) => `${a.actor}${a.target ? `→${a.target}` : ''}：${a.action}${a.outcome ? `（${a.outcome}）` : ''}`)
        .join('；')}`,
    );
  }
  if (m.exactQuotes.length > 0) {
    parts.push(
      `原话：${m.exactQuotes
        .map((q) => `${q.speaker ? `${q.speaker}：` : ''}“${q.quote}”${q.context ? `(${q.context})` : ''}`)
        .join('；')}`,
    );
  }
  if (m.commitments.length > 0) {
    parts.push(`承诺/悬念：${m.commitments.join('；')}`);
  }
  if (m.infoTransfers.length > 0) {
    parts.push(
      `信息传递：${m.infoTransfers
        .map((t) => `${t.from}→${t.to}：${t.content}`)
        .join('；')}`,
    );
  }
  if (m.notableDetails && m.notableDetails.length > 0) {
    parts.push(`微细节锚点：${m.notableDetails.join('；')}`);
  }
  if (m.privateNotes?.trim()) {
    parts.push(`私密算计：${m.privateNotes.trim()}`);
  }
  return parts.join(' ｜ ');
}

export function escapeXmlAttr(value: string): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function wrapXmlSection(
  tag: string,
  body: string,
  attrs?: Record<string, string | number | undefined>,
): string {
  const attrStr = attrs
    ? Object.entries(attrs)
        .filter(([, v]) => v !== undefined && v !== '')
        .map(([k, v]) => ` ${k}="${escapeXmlAttr(String(v))}"`)
        .join('')
    : '';
  return `<${tag}${attrStr}>\n${body}\n</${tag}>`;
}

export interface GapBridgeTurnItem {
  turn: TurnRecord;
  memory?: FloorMemoryRecord;
}

/**
 * 格式化切档过渡期尚未入卷回合的轻量摘要（L2 热区按需桥接，跳过 user_deleted 墓碑）
 */
export function formatWindowBridgeSummary(
  items: GapBridgeTurnItem[],
  textRules: TextTransformRule[],
): string {
  if (items.length === 0) return '';
  const blocks: string[] = [];
  for (const { turn, memory } of items) {
    if (memory?.source === 'user_deleted') continue;
    if (turn.turnIndex === 0) {
      const clean = sanitizeProseForPrompt(turn.proseText, textRules);
      const points = Array.from(clean);
      const body = points.length > 1200
        ? `${points.slice(0, 600).join('')}……（中间已节选省略）……${points.slice(-600).join('')}`
        : clean;
      blocks.push(`[第0回 · 序幕锚点]\n${body}`);
      continue;
    }
    if (memory && memory.source !== 'fallback_degraded') {
      const quotes = memory.exactQuotes.map((q) => `${q.speaker}“${q.quote}”`).join('；');
      const commits = memory.commitments.join('；');
      blocks.push(
        [
          `[第${turn.turnIndex}回 · ${memory.eraDate} · ${memory.location}]${memory.arcTag ? `〔${memory.arcTag}〕` : ''} ${memory.summary}`,
          memory.presentEntities.length > 0 ? `在场：${memory.presentEntities.join('、')}` : '',
          quotes ? `原话：${quotes}` : '',
          commits ? `悬念：${commits}` : '',
        ]
          .filter(Boolean)
          .join(' ｜ '),
      );
    } else {
      const clean = sanitizeProseForPrompt(turn.proseText, textRules);
      const body = clean.trim()
        ? `${clean.slice(0, 260)}${clean.length > 440 ? ` … ${clean.slice(-180)}` : ''}`
        : '（本回正文为空）';
      blocks.push(
        `[第${turn.turnIndex}回] ${turn.userInput ? `玩家：${turn.userInput} ｜ ` : ''}${body}`,
      );
    }
  }
  if (blocks.length === 0) return '';
  return `（窗口档位切换过渡期自动桥接以下尚未归档回合，待下一批 L2 归档完成即自动并入卷宗）\n${blocks.join('\n')}`;
}

export interface FullProseTurnPayload {
  userInput: string;
  proseText: string;
}

/**
 * 索引与载荷解耦的主笔记忆渲染器：
 * 1. 强制按 `turnIndex` 由早到晚升序排列，并声明较晚回合覆盖较早旧约（根治时序穿帮）；
 * 2. 核心高相关命中（位于 `fullProseByTurnId` 中）直接输出 100% 完整无损历史原稿（含当时玩家行动），零转述失真；
 * 3. 其余次相关与事件弧串联节点输出完整结构化富卡（含 `privateNotes` 与 `notableDetails`）＋ 扩展上下文原段。
 */
export function formatRecalledMemoriesWithBudget(
  memories: FloorMemoryRecord[],
  maxTotalChars = 160_000,
  proseSnippetsByTurnId?: Map<string, string[]>,
  fullProseByTurnId?: Map<string, FullProseTurnPayload>,
  options?: { currentElapsedDays?: number; daysPerYear?: number },
): string {
  return formatRecalledMemoriesWithBudgetDetailed(
    memories,
    maxTotalChars,
    proseSnippetsByTurnId,
    fullProseByTurnId,
    options,
  ).text;
}

export interface InjectedRecallMemory {
  memoryId: string;
  turnId: string;
  deliveryMode: 'rich_card' | 'snippet_card' | 'full_prose';
  source: FloorMemoryRecord['source'];
  snippets?: string[];
}

export function formatRecalledMemoriesWithBudgetDetailed(
  memories: FloorMemoryRecord[],
  maxTotalChars = 160_000,
  proseSnippetsByTurnId?: Map<string, string[]>,
  fullProseByTurnId?: Map<string, FullProseTurnPayload>,
  options?: { currentElapsedDays?: number; daysPerYear?: number },
): { text: string; injectedItems: InjectedRecallMemory[] } {
  if (memories.length === 0) return { text: '', injectedItems: [] };

  const ordered = [...memories].sort((a, b) => a.turnIndex - b.turnIndex);

  // 无论召回 1 篇还是多篇，均强制声明原稿知情防穿帮铁律
  const epistemicGuardRule =
    '〔知情防穿帮铁律：以下历史原稿与档案仅作事实与原话查证；原稿中彼时主角心声、内心独白或他场私密对话，绝不自动赋予本场不知情人物知情权，须严格以上方信息差防火墙为准〕';
  const chronoRule =
    '〔时序裁决铁律：以下历史记忆严格按回合号由早到晚排列；若同一约定、地点、暗号、人物立场或计划在较晚回合发生修改、推翻或结案，一律以较晚回合为最新有效事实，严禁沿用早期过期旧约！〕';

  const dpy = Math.max(1, options?.daysPerYear || 365);
  const curDays = options?.currentElapsedDays;

  const renderedItems: Array<{
    turnIndex: number;
    isFullProse: boolean;
    block: string;
    injected?: InjectedRecallMemory;
  }> = [];
  for (const m of ordered) {
    const timeDiff =
      curDays !== undefined && m.elapsedDays !== undefined ? curDays - m.elapsedDays : undefined;
    const relTimeNote =
      timeDiff !== undefined && timeDiff > 0
        ? `距今 ${timeDiff} 日${timeDiff >= dpy ? ` / 约 ${(timeDiff / dpy).toFixed(1)} 年前` : ''}`
        : '';
    const fullPayload = fullProseByTurnId?.get(m.turnId);
    const snippets = proseSnippetsByTurnId?.get(m.turnId)?.filter((snippet) => snippet.trim());
    const mode: 'full_prose' | 'snippet' | 'card' =
      fullPayload && fullPayload.proseText.trim()
        ? 'full_prose'
        : snippets && snippets.length > 0
          ? 'snippet'
          : 'card';

    const lines: string[] = [];
    const isUserRevision = m.source === 'user';
    if (isUserRevision || mode !== 'full_prose') {
      lines.push(`${relTimeNote ? `（${relTimeNote}）` : ''}${m.summary}`);
      if (m.exactQuotes.length > 0) {
        lines.push(
          `  原话锚点：${m.exactQuotes
            .map((q) => `${q.speaker ? `${q.speaker}` : ''}“${q.quote}”${q.context ? `（${q.context}）` : ''}`)
            .join('；')}`,
        );
      }
      if (m.keyActions.length > 0) {
        lines.push(
          `  关键动作：${m.keyActions
            .map((a) => `${a.actor}${a.target ? `→${a.target}` : ''}：${a.action}${a.outcome ? `（${a.outcome}）` : ''}`)
            .join('；')}`,
        );
      }
      if (m.commitments.length > 0) {
        lines.push(`  约定/伏笔：${m.commitments.join('；')}`);
      }
      if (m.infoTransfers.length > 0) {
        lines.push(
          `  知情传递：${m.infoTransfers
            .map((t) => `${t.from}告知${t.to}「${t.content}」`)
            .join('；')}`,
        );
      }
      if (m.notableDetails && m.notableDetails.length > 0) {
        lines.push(`  微细节锚点：${m.notableDetails.join('；')}`);
      }
      if (m.privateNotes?.trim()) {
        lines.push(`  彼时私密算计：${m.privateNotes.trim()}`);
      }
    }
    if (mode === 'full_prose' && fullPayload) {
      if (!isUserRevision && relTimeNote) lines.push(`- 时间差：${relTimeNote}`);
      if (!isUserRevision && m.notableDetails && m.notableDetails.length > 0) {
        lines.push(`- 微细节锚点：${m.notableDetails.join('；')}`);
      }
      if (!isUserRevision && m.privateNotes?.trim()) {
        lines.push(`- 彼时私密算计：${m.privateNotes.trim()}`);
      }
      if (fullPayload.userInput.trim()) {
        lines.push(`- 当时行动：${fullPayload.userInput.trim()}`);
      }
      lines.push(fullPayload.proseText.trim());
    } else {
      if (snippets && snippets.length > 0) {
        lines.push(`  原文上下文摘录：\n${snippets.map((s) => `    「${s}」`).join('\n')}`);
      }
    }

    const locDisplay = m.region && (!m.location || !m.location.includes(m.region))
      ? `${m.region}·${m.location || '未名地'}`
      : m.location;
    const block = wrapXmlSection('memory_turn', lines.join('\n'), {
      index: m.turnIndex,
      date: m.eraDate,
      days_ago: timeDiff !== undefined && timeDiff > 0 ? timeDiff : undefined,
      location: locDisplay,
      region: m.region || undefined,
      arc: m.arcTag || undefined,
      mode,
    });
    const deliveryMode = mode === 'card' ? 'rich_card' : mode === 'snippet' ? 'snippet_card' : 'full_prose';
    renderedItems.push({
      turnIndex: m.turnIndex,
      isFullProse: mode === 'full_prose',
      block,
      injected: {
        memoryId: m.id,
        turnId: m.turnId,
        deliveryMode,
        source: m.source,
        ...(deliveryMode === 'snippet_card' ? { snippets } : {}),
      },
    });
  }

  const headerReserve = epistemicGuardRule.length + (renderedItems.length > 1 ? chronoRule.length : 0);
  const totalBlockChars = renderedItems.reduce((sum, item) => sum + item.block.length, 0);

  let kept = renderedItems;
  if (headerReserve + totalBlockChars > maxTotalChars && renderedItems.length > 1) {
    // 超预算时优先从晚到早保留核心无损原稿，再用剩余额度从晚到早保留摘要/片段卡，避免砍掉最新覆盖事实
    const byPriority = [...renderedItems].sort(
      (a, b) => Number(b.isFullProse) - Number(a.isFullProse) || b.turnIndex - a.turnIndex,
    );
    const selected: typeof renderedItems = [];
    let used = headerReserve;
    for (const item of byPriority) {
      if (used + item.block.length <= maxTotalChars) {
        selected.push(item);
        used += item.block.length;
      }
    }
    if (selected.length === 0) {
      selected.push(renderedItems[renderedItems.length - 1]);
    }
    kept = selected.sort((a, b) => a.turnIndex - b.turnIndex);
  }

  const headerBlocks = kept.length > 1 ? [epistemicGuardRule, chronoRule] : [epistemicGuardRule];
  return {
    text: [...headerBlocks, ...kept.map((item) => item.block)].join('\n\n'),
    injectedItems: kept.flatMap((item) => item.injected ? [item.injected] : []),
  };
}

/**
 * 千轮记忆多模式精排器（Round 2 升维）：
 * - `tiered_auto`（默认）：池 ≤36 直投 Jev；37–160 走四路 RRF Top-36 → Jev；>160 自动启用宽漏斗四路 RRF Top-80 → Reranker Top-36 → Jev
 * - `direct_jev_small_pool`：总池 ≤36 直接全池投喂 Jev（大于 36 平滑回落 RRF Top-36 → Jev）
 * - `rrf_jev`：跳过 Reranker，始终四路 RRF Top-36 → Jev 并行终审
 * - `hybrid_rerank_jev`：始终宽漏斗四路 RRF Top-80 → Reranker Top-36 → Jev 终审
 */
export async function rerankMemories(params: {
  queryContext: string;
  /** 可选精简重排查询（多意图子查询场景优先传合并子查询，提高交叉注意力精度） */
  rerankQuery?: string;
  candidates: FloorMemoryRecord[];
  /** 可选条数上限；未传时在 Jev 终审模式下按相关性阈值全量放行，绝不人为物理截断高相关记忆 */
  topK?: number;
  threshold?: number;
  mode?: MemoryRerankMode;
  wideRerankCandidates?: number;
  wideRerankTopN?: number;
  rerankDocMaxChars?: number;
  jevCardMaxChars?: number;
  /** 第 4 路 turns_prose_fts 高排名命中的 0ms 原文片段（透传给 Reranker 与 Jev，彻底防止摘要漏记的深埋微细节被重排误杀） */
  proseHitSnippetByTurnId?: Map<string, string>;
  candidateMeta?: Map<string, {
    rrfRank?: number;
    rrfScore?: number;
    proseFtsRank?: number;
    conjunctiveRank?: number;
    graphPprRank?: number;
    singleFloor?: boolean;
  }>;
  signal?: AbortSignal;
}): Promise<{
  selected: FloorMemoryRecord[];
  method: 'wide_rerank_jev' | 'hybrid_rerank_jev' | 'rrf_jev' | 'direct_jev' | 'jev' | 'siliconflow_rerank' | 'fts_fallback';
  diagnostics: TurnInspectMemoryDetail[];
  stage2Ms: number;
  stage3Ms: number;
  rerankerFailed?: boolean;
  rerankError?: string;
  jevFailed?: boolean;
  jevError?: string;
}> {
  const engineCfg = getEngineConfig();
  const retCfg = engineCfg.retrieval;
  const explicitTopK = params.topK;
  const threshold = params.threshold ?? 0.55;
  const mode: MemoryRerankMode = params.mode ?? retCfg.memoryRerankMode;
  const metaMap =
    params.candidateMeta ?? new Map<string, {
      rrfRank?: number;
      rrfScore?: number;
      proseFtsRank?: number;
      conjunctiveRank?: number;
      graphPprRank?: number;
      singleFloor?: boolean;
    }>();

  const wideCandCap = params.wideRerankCandidates ?? retCfg.wideRerankCandidates ?? 80;
  const wideTopN = Math.min(38, params.wideRerankTopN ?? retCfg.wideRerankTopN ?? 36);
  const rerankDocMaxChars = params.rerankDocMaxChars ?? retCfg.rerankDocMaxChars ?? 1600;
  const jevCardMaxChars = params.jevCardMaxChars ?? retCfg.jevCardMaxChars ?? 1200;

  if (params.candidates.length === 0) {
    return { selected: [], method: 'fts_fallback', diagnostics: [], stage2Ms: 0, stage3Ms: 0 };
  }

  const rerankScores = new Map<string, number>();
  const jevScores = new Map<string, number>();
  const reasons = new Map<string, string>();
  let stage2Ms = 0;
  let stage3Ms = 0;

  let stage2Pool: FloorMemoryRecord[];
  let rerankerUsed = false;
  let rerankerFailed = false;
  let rerankError: string | undefined;
  let sfResults: Array<{ index: number; score: number }> | null = null;

  if (mode === 'direct_jev_small_pool') {
    stage2Pool = params.candidates.slice(-Math.max(1, retCfg.smallPoolDirectJevLimit));
  } else if (mode === 'rrf_jev') {
    stage2Pool = params.candidates.slice(0, wideTopN);
  } else {
    // 宽漏斗（tiered_auto 大池触发 或 hybrid_rerank_jev）：四路 RRF Top-80 → Reranker Top-36 → Jev
    const wideCandidates = params.candidates.slice(0, wideCandCap);
    stage2Pool = wideCandidates;
    const t2 = Date.now();
    const docs = wideCandidates.map((m) =>
      formatFloorMemoryForRerank(m, params.proseHitSnippetByTurnId?.get(m.turnId)),
    );
    const rrTopN = Math.min(wideTopN, wideCandidates.length);
    sfResults = await callSiliconFlowRerank(params.rerankQuery || params.queryContext, docs, rrTopN, {
      timeoutMs: engineCfg.rerank.timeoutMs,
      docMaxChars: rerankDocMaxChars,
      signal: params.signal,
    });
    stage2Ms = Date.now() - t2;

    if (sfResults && sfResults.length > 0) {
      rerankerUsed = true;
      for (const r of sfResults) {
        const rec = wideCandidates[r.index];
        if (rec) rerankScores.set(rec.turnId, Number(r.score.toFixed(4)));
      }
      const keptSet = new Set<string>();
      const filtered: FloorMemoryRecord[] = [];
      sfResults.forEach((r, i) => {
        const rec = wideCandidates[r.index];
        if (!rec) return;
        // 宽出原则：仅极低噪底线 0.015（且至少保留前 14 条），把真正相关性终审权完整交给 Jev
        if (r.score >= 0.015 || i < 14) {
          filtered.push(rec);
          keptSet.add(rec.turnId);
        } else {
          reasons.set(rec.turnId, `reranker_pruned(${r.score.toFixed(3)}<0.015)`);
        }
      });
      for (const rec of wideCandidates) {
        if (!keptSet.has(rec.turnId) && !reasons.has(rec.turnId)) {
          reasons.set(rec.turnId, `reranker_outside_top${rrTopN}`);
        }
      }
      stage2Pool = filtered.length > 0 ? filtered.slice(0, wideTopN) : wideCandidates.slice(0, wideTopN);
    } else {
      // Reranker 不可用或超时时平滑降级为 RRF Top-N 直进 Jev，不拖垮主链路
      if (sfResults === null) {
        rerankerFailed = true;
        rerankError = getLastRerankError() || 'Reranker 调用失败';
      }
      stage2Pool = wideCandidates.slice(0, wideTopN);
    }
  }

  // Stage 3: Jev 并行因果与防空召回终审（单条放宽至 1200 字，查询面放宽至 3600 字，超时放宽至 20s）
  const questions: Record<string, JevQuestion> = {};
  stage2Pool.forEach((m, idx) => {
    const card = formatFloorMemoryForRerank(m, params.proseHitSnippetByTurnId?.get(m.turnId)).slice(
      0,
      jevCardMaxChars,
    );
    questions[`m_${idx}`] = {
      type: 'noul',
      instructions: `当前剧情续写是否实质需要回溯这条历史记忆档案？${card}`,
    };
  });

  const state = `【历史记忆终审任务】判断以下候选历史事件是否是当前回合因果链、伏笔、承诺、暗号、微细节、时序变更或人物心结所必须调取的记忆（若仅是无关日常闲聊、吃喝赏景或玩家明确不提旧事请给低分）：\n${params.queryContext.slice(0, 3600)}`;
  const t3 = Date.now();
  const jevResp = await callJevBatch(state, questions, {
    timeoutMs: engineCfg.jev.timeoutMs,
    maxRetries: 1,
    signal: params.signal,
  });
  stage3Ms = Date.now() - t3;

  const buildDiagnostics = (selectedSet: Set<string>): TurnInspectMemoryDetail[] => {
    return params.candidates.map((m) => {
      const meta = metaMap.get(m.turnId);
      const selected = selectedSet.has(m.turnId);
      return {
        memoryId: m.id,
        turnId: m.turnId,
        turnIndex: m.turnIndex,
        eraDate: m.eraDate,
        location: m.location,
        summary: m.summary,
        selected,
        rrfRank: meta?.rrfRank,
        rrfScore: meta?.rrfScore,
        proseFtsRank: meta?.proseFtsRank,
        conjunctiveRank: meta?.conjunctiveRank,
        graphPprRank: meta?.graphPprRank,
        rerankScore: rerankScores.get(m.turnId),
        jevScore: jevScores.get(m.turnId),
        reason: reasons.get(m.turnId) || (selected ? 'selected' : 'filtered'),
      };
    });
  };

  if (jevResp.ok) {
    const scoredAll = stage2Pool.map((m, idx) => {
      const sc = Number((jevResp.answers[`m_${idx}`]?.noul ?? 0).toFixed(4));
      jevScores.set(m.turnId, sc);
      return { mem: m, score: sc };
    });

    const passed = scoredAll
      .filter((x) => x.score >= threshold)
      .sort((a, b) => b.score - a.score);

    const selected = (explicitTopK !== undefined ? passed.slice(0, explicitTopK) : passed).map((x) => x.mem);
    const selectedSet = new Set(selected.map((m) => m.turnId));

    for (const item of scoredAll) {
      if (selectedSet.has(item.mem.turnId)) {
        reasons.set(item.mem.turnId, `jev_selected(${item.score.toFixed(3)}>=${threshold})`);
      } else if (item.score >= threshold) {
        reasons.set(item.mem.turnId, `jev_above_threshold_over_topk(${item.score.toFixed(3)})`);
      } else {
        reasons.set(item.mem.turnId, `jev_below_threshold(${item.score.toFixed(3)}<${threshold})`);
      }
    }

    const method =
      mode === 'direct_jev_small_pool'
        ? 'direct_jev'
        : mode === 'rrf_jev'
          ? 'rrf_jev'
          : rerankerUsed
            ? mode === 'tiered_auto'
              ? 'wide_rerank_jev'
              : 'hybrid_rerank_jev'
            : 'jev';

    return {
      selected,
      method,
      diagnostics: buildDiagnostics(selectedSet),
      stage2Ms,
      stage3Ms,
      rerankerFailed: rerankerFailed || undefined,
      rerankError,
    };
  }

  if (rerankerUsed && sfResults) {
    const rerankCap = explicitTopK ?? 16;
    const picked = sfResults
      .filter((r) => r.score >= 0.25 && params.candidates[r.index])
      .slice(0, rerankCap)
      .map((r) => params.candidates[r.index]);
    const selectedSet = new Set(picked.map((m) => m.turnId));
    for (const m of picked) reasons.set(m.turnId, 'rerank_fallback_selected');
    return {
      selected: picked,
      method: 'siliconflow_rerank',
      diagnostics: buildDiagnostics(selectedSet),
      stage2Ms,
      stage3Ms,
      jevFailed: true,
      jevError: jevResp.error || 'Jev 终审失败',
    };
  }

  // 无 Jev/Reranker 降级保底（防止无终审盲搜灌入无关噪声）
  const fallbackCap = explicitTopK !== undefined ? Math.min(8, explicitTopK) : 8;
  const fallback = applySafeTailDiversity(stage2Pool, (memory) => ({
    summary: memory.summary,
    presentEntities: memory.presentEntities,
    arcTag: memory.arcTag,
    commitments: memory.commitments,
    singleFloor: metaMap.get(memory.turnId)?.singleFloor,
  }), { mode: 'fallback_filter' }).slice(0, fallbackCap).map((entry) => entry.item);
  const selectedSet = new Set(fallback.map((m) => m.turnId));
  for (const m of fallback) reasons.set(m.turnId, 'fts_fallback_selected');
  return {
    selected: fallback,
    method: 'fts_fallback',
    diagnostics: buildDiagnostics(selectedSet),
    stage2Ms,
    stage3Ms,
    rerankerFailed: rerankerFailed || undefined,
    rerankError,
    jevFailed: true,
    jevError: jevResp.error || 'Jev 终审失败',
  };
}
