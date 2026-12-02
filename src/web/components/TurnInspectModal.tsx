import React, { useEffect, useState } from 'react';
import {
  Activity,
  Check,
  ChevronDown,
  ChevronRight,
  Compass,
  Copy,
  Database,
  FileText,
  Filter,
  Layers,
  ListChecks,
  X,
  Zap,
} from 'lucide-react';
import type { TurnInspectSnapshot, TurnTraceStep } from '../../shared/types.js';
import { api } from '../api.js';
import { TurnStateDiagnosticsPanel } from './TurnStateDiagnosticsPanel.js';
import { TurnTracePanel } from './TurnTracePanel.js';

interface Props {
  saveId: string;
  turnId: string;
  turnIndex: number;
  initialTab?: InspectTab;
  liveSnapshot?: TurnInspectSnapshot | null;
  liveTraceSteps?: TurnTraceStep[];
  onFullInspect?: (turnId: string) => void;
  onClose: () => void;
}

export type InspectTab = 'trace' | 'entities' | 'memories' | 'state' | 'prompt';

const LAYER_META: Record<
  'L0_cold' | 'L0_l2_volumes' | 'L1_window' | 'L2_hot',
  { title: string; color: string }
> = {
  L0_cold: { title: 'L0 极冷', color: '#4bb896' },
  L0_l2_volumes: { title: 'L0 卷宗', color: '#60a5fa' },
  L1_window: { title: 'L1 滑窗', color: '#d49d5b' },
  L2_hot: { title: 'L2 热区', color: '#e06c75' },
};

const ROLE_META: Record<'system' | 'user' | 'assistant', { bg: string; color: string }> = {
  system: { bg: 'rgba(96, 165, 250, 0.14)', color: '#60a5fa' },
  user: { bg: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' },
  assistant: { bg: 'var(--accent-secondary-soft)', color: 'var(--accent-secondary)' },
};

export const TurnInspectModal: React.FC<Props> = ({
  saveId,
  turnId,
  turnIndex,
  initialTab = 'entities',
  liveSnapshot,
  liveTraceSteps,
  onFullInspect,
  onClose,
}) => {
  const isLive = turnId === '__live__';
  const [loading, setLoading] = useState(!isLive);
  const [error, setError] = useState<string | null>(null);
  const [fetchedSnapshot, setFetchedSnapshot] = useState<TurnInspectSnapshot | null>(null);
  const [tab, setTab] = useState<InspectTab>(initialTab);
  const [expandedSegments, setExpandedSegments] = useState<Record<number, boolean>>({ 0: false });
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const snapshot = isLive ? (liveSnapshot ?? null) : fetchedSnapshot;
  const traceSteps = isLive ? (liveTraceSteps ?? liveSnapshot?.trace ?? []) : (snapshot?.trace ?? []);

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    if (isLive) {
      setLoading(false);
      setError(null);
      if (liveSnapshot && liveSnapshot.promptSegments.length > 0) {
        const lastIdx = liveSnapshot.promptSegments.length - 1;
        setExpandedSegments((prev) => (Object.keys(prev).length > 1 ? prev : { [lastIdx]: true }));
      }
      return;
    }
    let active = true;
    setLoading(true);
    setError(null);
    void api
      .inspectTurn(saveId, turnId)
      .then((res) => {
        if (!active) return;
        setFetchedSnapshot(res.snapshot);
        if (res.snapshot && res.snapshot.promptSegments.length > 0) {
          const lastIdx = res.snapshot.promptSegments.length - 1;
          setExpandedSegments({ [lastIdx]: true });
        }
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isLive, saveId, turnId, liveSnapshot]);

  const copyText = (key: string, text: string) => {
    void navigator.clipboard?.writeText(text).then(() => {
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 1500);
    });
  };

  const totalInputAll = snapshot
    ? snapshot.tokenUsage.writerInputTokens +
      snapshot.tokenUsage.writerCacheReadTokens +
      snapshot.tokenUsage.writerCacheCreateTokens
    : 0;
  const cacheHitPct =
    snapshot && totalInputAll > 0
      ? Math.round((snapshot.tokenUsage.writerCacheReadTokens / totalInputAll) * 100)
      : null;

  const ls = snapshot?.layerSummary;
  const layerBars = ls
    ? [
        { key: 'L0_cold' as const, tokens: ls.l0ColdEstTokens, chars: ls.l0ColdChars },
        { key: 'L0_l2_volumes' as const, tokens: ls.l0VolumesEstTokens, chars: ls.l0VolumesChars },
        { key: 'L1_window' as const, tokens: ls.l1WindowEstTokens, chars: ls.l1WindowChars },
        { key: 'L2_hot' as const, tokens: ls.l2HotEstTokens, chars: ls.l2HotChars },
      ]
    : [];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-2 backdrop-blur-xs sm:p-4"
      onClick={onClose}
    >
      <div
        className="df-popover df-fade-in flex h-[92dvh] w-full max-w-5xl flex-col overflow-hidden sm:h-[88vh]"
        style={{ background: 'var(--bg-panel)' }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* 顶栏 */}
        <div
          className="flex items-center justify-between border-b px-4 py-3 sm:px-6 sm:py-4"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center gap-3">
            <span
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl"
              style={{ background: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' }}
            >
              <Activity className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-sm font-semibold">
                回合透视镜 · {isLive ? `第 ${turnIndex} 回（实时推演中）` : `第 ${turnIndex} 回诊断快照`}
              </h2>
              {snapshot && (
                <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  <span className="inline-flex items-center gap-1">
                    {snapshot.directorMode === 'deep' ? (
                      <Compass className="h-3 w-3" style={{ color: 'var(--accent-primary)' }} />
                    ) : (
                      <Zap className="h-3 w-3" style={{ color: 'var(--accent-primary)' }} />
                    )}
                    <span>{snapshot.directorMode === 'deep' ? '深谋导演' : '极速两段式'}</span>
                  </span>
                  <span>· 路由：{snapshot.routingMode}</span>
                  {snapshot.currentRegion && <span>· 大区：{snapshot.currentRegion}</span>}
                  <span>· 记忆：{snapshot.memoryRerankMode}（{snapshot.memoryMethod}）</span>
                </p>
              )}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {!isLive && onFullInspect && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onFullInspect(turnId);
                }}
                className="df-btn-ghost h-7 px-2.5 text-[11px]"
                style={{ color: 'var(--text-secondary)' }}
                title="在完整诊断工作区中查看此回合"
              >
                全屏诊断
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="df-btn-ghost h-8 w-8 p-0"
              title="关闭透视镜 (Esc)"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {loading && (
          <div className="flex flex-1 items-center justify-center text-xs" style={{ color: 'var(--text-muted)' }}>
            正在读取回合诊断快照…
          </div>
        )}

        {error && !loading && (
          <div className="flex flex-1 items-center justify-center p-6 text-xs" style={{ color: 'var(--accent-danger)' }}>
            读取失败：{error}
          </div>
        )}

        {isLive && !snapshot && !loading && (
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-3.5 sm:p-6">
            <div className="mb-3 text-xs" style={{ color: 'var(--text-muted)' }}>
              正在收集本回所需的设定与记忆，准备就绪开始生成正文后即可在此查看完整提示词与召回明细：
            </div>
            <TurnTracePanel steps={traceSteps} streaming />
          </div>
        )}

        {snapshot && !loading && (
          <div className="flex min-h-0 flex-1 flex-col">
            {/* 顶部指标与分层占比条（去嵌套边框） */}
            <div
              className="space-y-3 border-b px-3.5 py-3 text-[11px] sm:px-6 sm:py-4"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                <div className="df-surface px-3 py-2.5">
                  <div style={{ color: 'var(--text-muted)' }}>耗时拆解</div>
                  <div className="df-tabular mt-1 font-mono font-medium">
                    P0 {snapshot.timings.pass0Ms}ms · 首字 {(snapshot.timings.pass2FirstTokenMs / 1000).toFixed(1)}s · 总 {(snapshot.timings.pass2TotalMs / 1000).toFixed(1)}s
                  </div>
                </div>
                <div className="df-surface px-3 py-2.5">
                  <div style={{ color: 'var(--text-muted)' }}>API Token / 缓存</div>
                  <div className="df-tabular mt-1 font-mono font-medium">
                    入 {totalInputAll.toLocaleString()} · 出 {snapshot.tokenUsage.writerOutputTokens.toLocaleString()}
                    {cacheHitPct !== null ? ` · 缓存 ${cacheHitPct}%` : ''}
                  </div>
                </div>
                <div className="df-surface px-3 py-2.5">
                  <div style={{ color: 'var(--text-muted)' }}>召回与联动</div>
                  <div className="df-tabular mt-1 font-mono font-medium">
                    实体 {snapshot.activatedEntities.length} · 记忆 {snapshot.recalledMemories.length}/{snapshot.recalledMemories.length + snapshot.candidateMemories.length} · 未决 {snapshot.activeOpenLoopsCount}
                  </div>
                </div>
                <div className="df-surface px-3 py-2.5">
                  <div style={{ color: 'var(--text-muted)' }}>估算上下文总量</div>
                  <div className="df-tabular mt-1 font-mono font-medium">
                    ~{(ls?.totalEstTokens || 0).toLocaleString()} tok
                  </div>
                </div>
              </div>

              {ls && ls.totalEstTokens > 0 && (
                <div>
                  <div className="flex h-2 w-full overflow-hidden rounded-full" style={{ background: 'var(--bg-app)' }}>
                    {layerBars.map((b) => {
                      const pct = (b.tokens / Math.max(1, ls.totalEstTokens)) * 100;
                      if (pct <= 0) return null;
                      return (
                        <div
                          key={b.key}
                          style={{ width: `${pct}%`, background: LAYER_META[b.key].color }}
                          title={`${LAYER_META[b.key].title}：~${b.tokens} tok (${pct.toFixed(1)}%)`}
                        />
                      );
                    })}
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                    {layerBars.map((b) => (
                      <span key={b.key} className="inline-flex items-center gap-1.5">
                        <span className="inline-block h-2 w-2 rounded-full" style={{ background: LAYER_META[b.key].color }} />
                        <span className="df-tabular">
                          {LAYER_META[b.key].title}: ~{b.tokens.toLocaleString()} tok
                        </span>
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {snapshot.rewrittenQueries && snapshot.rewrittenQueries.length > 0 && (
                <div className="df-surface px-3 py-2 text-[11px]">
                  <span className="font-semibold" style={{ color: 'var(--accent-primary)' }}>
                    Query 改写（{snapshot.queryRewriteMode}
                    {snapshot.timings.queryRewriteMs !== undefined ? ` · ${snapshot.timings.queryRewriteMs}ms` : ''}
                    {snapshot.needsLongTermRecall !== undefined ? ` · 闸门:${snapshot.needsLongTermRecall ? '需召回' : '跳过'}` : ''}）：
                  </span>
                  <span style={{ color: 'var(--text-muted)' }}>{snapshot.rewrittenQueries.join(' ｜ ')}</span>
                </div>
              )}
            </div>

            {/* 切换 Tab */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b px-3 sm:px-6" style={{ borderColor: 'var(--border-subtle)' }}>
              <div className="df-hscroll flex gap-1">
                {(
                  [
                    { id: 'trace', label: `处理流程 (${traceSteps.length})`, icon: ListChecks },
                    { id: 'entities', label: `设定召回 (${snapshot.activatedEntities.length}/${snapshot.candidateEntities.length})`, icon: Layers },
                    { id: 'memories', label: `记忆召回 (${snapshot.recalledMemories.length}/${snapshot.candidateMemories.length})`, icon: Database },
                    {
                      id: 'state',
                      label:
                        (snapshot.directiveEvaluations?.length ?? 0) > 0
                          ? `状态与指令 (${snapshot.directiveEvaluations!.filter((d) => d.status === 'active').length}/${snapshot.directiveEvaluations!.length})`
                          : '状态与指令',
                      icon: Filter,
                    },
                    { id: 'prompt', label: `完整 Prompt (${snapshot.promptSegments.length} 段)`, icon: FileText },
                  ] as const
                ).map((item) => {
                  const Icon = item.icon;
                  const active = tab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setTab(item.id)}
                      className="flex h-10 shrink-0 items-center gap-1.5 border-b-2 px-3 text-xs transition-colors"
                      style={{
                        borderColor: active ? 'var(--accent-primary)' : 'transparent',
                        color: active ? 'var(--accent-primary)' : 'var(--text-muted)',
                        fontWeight: active ? 600 : 400,
                      }}
                    >
                      <Icon className="h-3.5 w-3.5 shrink-0" />
                      <span className="leading-none">{item.label}</span>
                    </button>
                  );
                })}
              </div>

              {tab === 'prompt' && snapshot.promptSegments.length > 0 && (
                <div className="flex items-center gap-1.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => {
                      const allOpen = snapshot.promptSegments.every((_, i) => expandedSegments[i]);
                      const next: Record<number, boolean> = {};
                      snapshot.promptSegments.forEach((_, i) => {
                        next[i] = !allOpen;
                      });
                      setExpandedSegments(next);
                    }}
                    className="df-btn-ghost h-7 px-2.5 text-[11px]"
                  >
                    {snapshot.promptSegments.every((_, i) => expandedSegments[i]) ? '全部折叠' : '全部展开'}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      copyText(
                        'all_prompt',
                        snapshot.promptSegments.map((s) => `===== ${s.label} =====\n${s.content}`).join('\n\n'),
                      )
                    }
                    className="df-btn h-7 px-2.5 text-[11px]"
                    style={{ color: 'var(--accent-primary)' }}
                  >
                    {copiedKey === 'all_prompt' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                    <span>{copiedKey === 'all_prompt' ? '已复制全文' : '复制完整 Prompt'}</span>
                  </button>
                </div>
              )}
            </div>

            {/* 主内容滚动区 */}
            <div className="min-h-0 flex-1 overflow-y-auto p-3.5 text-xs sm:p-6">
              {tab === 'trace' && (
                <div className="space-y-3">
                  {snapshot.notices && snapshot.notices.length > 0 && (
                    <div className="space-y-2">
                      {snapshot.notices.map((n) => (
                        <div
                          key={n.id}
                          className="rounded-xl border p-3 text-xs"
                          style={{
                            background: 'var(--bg-app)',
                            borderColor: n.level === 'error' ? '#ef4444' : '#f59e0b',
                          }}
                        >
                          <div className="font-semibold" style={{ color: n.level === 'error' ? '#ef4444' : '#f59e0b' }}>
                            [{n.level === 'error' ? '报错' : '降级'}] {n.stage} · {n.title}
                          </div>
                          {n.detail && (
                            <div className="mt-1 break-words font-mono text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                              {n.detail}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                  {traceSteps.length === 0 ? (
                    <div style={{ color: 'var(--text-muted)' }}>该回合未记录分步轨迹。</div>
                  ) : (
                    <TurnTracePanel steps={traceSteps} streaming={isLive} />
                  )}
                </div>
              )}

              {tab === 'entities' && (
                <div className="space-y-5">
                  <div>
                    <div className="mb-2.5 text-[11.5px] font-semibold" style={{ color: 'var(--accent-secondary)' }}>
                      已激活实体（{snapshot.activatedEntities.length}）· 在场提示：{snapshot.presentCharacterHints.join('、') || '无'}
                    </div>
                    {snapshot.activatedEntities.length === 0 ? (
                      <div style={{ color: 'var(--text-muted)' }}>本轮无额外动态实体激活。</div>
                    ) : (
                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                        {snapshot.activatedEntities.map((e) => (
                          <div
                            key={e.id}
                            className="rounded-xl p-3.5"
                            style={{ background: 'var(--accent-secondary-soft)' }}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold" style={{ color: 'var(--text-main)' }}>
                                {e.comment}
                                <span className="ml-1.5 text-[10.5px] font-normal" style={{ color: 'var(--text-muted)' }}>
                                  [{e.category}]
                                </span>
                              </span>
                              <span
                                className="df-badge df-tabular h-5 px-1.5 font-mono text-[10px]"
                                style={{ background: 'var(--bg-page)', color: 'var(--accent-secondary)' }}
                              >
                                {e.score.toFixed(3)}
                                {e.prevScore !== undefined ? ` (${e.prevScore.toFixed(2)})` : ''}
                              </span>
                            </div>
                            <div className="mt-1.5 text-[10.5px]" style={{ color: 'var(--accent-primary)' }}>
                              {e.detailLevel ? `[${e.detailLevel === 'full' ? '详卡+CSE' : e.detailLevel === 'summary' ? '摘要+1行态' : '常驻L0'}] ` : ''}
                              {e.reason}
                              {e.threshold !== undefined ? ` · 阈值 ${e.threshold}` : ''}
                            </div>
                            {e.cardPreview && (
                              <div className="mt-1 line-clamp-2 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                                {e.cardPreview}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {snapshot.candidateEntities.length > 0 && (
                    <div>
                      <div className="mb-2 text-[11.5px] font-semibold" style={{ color: 'var(--text-muted)' }}>
                        未激活高分候选（Top {snapshot.candidateEntities.length}）
                      </div>
                      <div className="space-y-1.5">
                        {snapshot.candidateEntities.map((e) => (
                          <div
                            key={e.id}
                            className="df-surface flex items-center justify-between gap-3 px-3.5 py-2.5"
                          >
                            <div className="min-w-0 flex-1">
                              <span className="font-medium">{e.comment}</span>
                              <span className="ml-1.5 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                                [{e.category}] · {e.reason}
                              </span>
                            </div>
                            <span className="df-tabular shrink-0 font-mono text-[11px]" style={{ color: 'var(--text-muted)' }}>
                              {e.score.toFixed(3)}
                              {e.threshold !== undefined ? ` / ${e.threshold}` : ''}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {tab === 'memories' && (
                <div className="space-y-5">
                  <div>
                    <div className="mb-2.5 text-[11.5px] font-semibold" style={{ color: 'var(--accent-secondary)' }}>
                      已注入本回的剧情记忆（{snapshot.recalledMemories.length}）
                    </div>
                    {snapshot.recalledMemories.length === 0 ? (
                      <div style={{ color: 'var(--text-muted)' }}>
                        本轮未注入远期剧情记忆（方式：{snapshot.memoryMethod}）。
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        {snapshot.recalledMemories.map((m) => (
                          <div
                            key={m.memoryId}
                            className="rounded-xl p-3.5"
                            style={{ background: 'var(--accent-secondary-soft)' }}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-semibold" style={{ color: 'var(--accent-primary)' }}>
                                第 {m.turnIndex} 回 · {m.eraDate} · {m.location}
                              </span>
                              <div className="flex flex-wrap gap-1.5 font-mono text-[10px]">
                                {m.rrfRank !== undefined && (
                                  <span className="df-badge h-5 px-1.5" style={{ background: 'var(--bg-page)' }}>
                                    RRF #{m.rrfRank}
                                  </span>
                                )}
                                {m.rerankScore !== undefined && (
                                  <span className="df-badge h-5 px-1.5" style={{ background: 'var(--bg-page)', color: '#60a5fa' }}>
                                    Rerank {m.rerankScore.toFixed(3)}
                                  </span>
                                )}
                                {m.jevScore !== undefined && (
                                  <span className="df-badge h-5 px-1.5" style={{ background: 'var(--bg-page)', color: 'var(--accent-secondary)' }}>
                                    Jev {m.jevScore.toFixed(3)}
                                  </span>
                                )}
                              </div>
                            </div>
                            <p className="mt-1.5 leading-relaxed" style={{ color: 'var(--text-main)' }}>
                              {m.summary}
                            </p>
                            <div className="mt-1 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                              判定：{m.reason}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {snapshot.candidateMemories.length > 0 && (
                    <div>
                      <div className="mb-2 text-[11.5px] font-semibold" style={{ color: 'var(--text-muted)' }}>
                        候选池未入选记录（{snapshot.candidateMemories.length}）
                      </div>
                      <div className="space-y-1.5">
                        {snapshot.candidateMemories.map((m) => (
                          <div key={m.memoryId} className="df-surface p-3">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-medium">
                                第 {m.turnIndex} 回 · {m.eraDate} · {m.location}
                              </span>
                              <div className="df-tabular flex flex-wrap gap-1.5 font-mono text-[10px]" style={{ color: 'var(--text-muted)' }}>
                                {m.rrfRank !== undefined && <span>RRF #{m.rrfRank}</span>}
                                {m.rerankScore !== undefined && <span>Rerank {m.rerankScore.toFixed(3)}</span>}
                                {m.jevScore !== undefined && <span>Jev {m.jevScore.toFixed(3)}</span>}
                                <span>({m.reason})</span>
                              </div>
                            </div>
                            <div className="mt-1 line-clamp-2 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                              {m.summary}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {tab === 'prompt' && (
                <div className="space-y-2.5">
                  {snapshot.promptSegments.length === 0 ? (
                    <div style={{ color: 'var(--text-muted)' }}>该历史回合未保存完整组装 Prompt 快照。</div>
                  ) : (
                    snapshot.promptSegments.map((seg, idx) => {
                      const open = Boolean(expandedSegments[idx]);
                      const meta = LAYER_META[seg.layer];
                      return (
                        <div key={`${seg.layer}_${idx}`} className="df-surface overflow-hidden">
                          <div className="flex items-center justify-between gap-2 px-3.5 py-2.5">
                            <button
                              type="button"
                              onClick={() => setExpandedSegments((prev) => ({ ...prev, [idx]: !prev[idx] }))}
                              className="flex min-w-0 flex-1 items-center gap-2 text-left"
                            >
                              {open ? <ChevronDown className="h-3.5 w-3.5 shrink-0" /> : <ChevronRight className="h-3.5 w-3.5 shrink-0" />}
                              <span
                                className="df-badge h-5 shrink-0 px-1.5 text-[10px] font-semibold"
                                style={{ background: `${meta.color}20`, color: meta.color }}
                              >
                                {meta.title}
                              </span>
                              <span
                                className="df-badge h-5 shrink-0 px-1.5 font-mono text-[10px]"
                                style={{
                                  background: ROLE_META[seg.role].bg,
                                  color: ROLE_META[seg.role].color,
                                }}
                              >
                                {seg.role}
                              </span>
                              <span className="truncate font-medium">{seg.label}</span>
                              {seg.cacheControl && (
                                <span
                                  className="df-badge h-5 shrink-0 px-1.5 text-[10px]"
                                  style={{ background: 'var(--accent-secondary-soft)', color: 'var(--accent-secondary)' }}
                                >
                                  KV Cache
                                </span>
                              )}
                            </button>
                            <div className="df-tabular flex shrink-0 items-center gap-2 font-mono text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                              <span>
                                ~{seg.estimatedTokens.toLocaleString()} tok
                              </span>
                              <button
                                type="button"
                                onClick={() => copyText(`seg_${idx}`, seg.content)}
                                className="df-btn-ghost h-6 w-6 p-0"
                                title="复制本段文本"
                              >
                                {copiedKey === `seg_${idx}` ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                              </button>
                            </div>
                          </div>
                          {open && (
                            <pre
                              className="max-h-[46vh] overflow-auto whitespace-pre-wrap break-words border-t p-4 font-mono text-[11px] leading-relaxed"
                              style={{ background: 'var(--bg-app)', borderColor: 'var(--border-subtle)', color: 'var(--text-main)' }}
                            >
                              {seg.content}
                            </pre>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              )}

              {tab === 'state' && (
                <TurnStateDiagnosticsPanel
                  stateRelevanceDiagnostics={snapshot.stateRelevanceDiagnostics}
                  directiveEvaluations={snapshot.directiveEvaluations}
                />
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
