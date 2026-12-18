import React, { useEffect, useMemo, useState } from 'react';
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
  Zap,
} from 'lucide-react';
import type {
  CacheBreakCategory,
  CacheSlotStatus,
  CacheZeroReadReason,
  TurnCacheDiffReport,
  TurnInspectMemoryDetail,
  TurnInspectSnapshot,
  TurnTraceStep,
} from '../../shared/types.js';
import { MEMORY_DELIVERY_LABELS, MEMORY_SOURCE_LABELS, UI_TECHNICAL_TERM_LABELS } from '../domainLabels.js';
import { TurnStateDiagnosticsPanel } from './TurnStateDiagnosticsPanel.js';
import { TurnTracePanel } from './TurnTracePanel.js';

export type TurnInspectContentTab = 'trace' | 'entities' | 'memories' | 'state' | 'prompt' | 'cache';

export interface InspectMemoryPartition {
  injected: TurnInspectMemoryDetail[];
  selectedNotInjected: TurnInspectMemoryDetail[];
  historicalUnknown: TurnInspectMemoryDetail[];
  candidates: TurnInspectMemoryDetail[];
}

export function partitionInspectMemories(snapshot: Pick<TurnInspectSnapshot, 'recalledMemories' | 'candidateMemories'>): InspectMemoryPartition {
  const partition: InspectMemoryPartition = {
    injected: [],
    selectedNotInjected: [],
    historicalUnknown: [],
    candidates: [],
  };
  for (const memory of [...snapshot.recalledMemories, ...snapshot.candidateMemories]) {
    if (memory.injected === true) partition.injected.push(memory);
    else if (memory.selected && memory.injected === false) partition.selectedNotInjected.push(memory);
    else if (memory.selected && memory.injected === undefined) partition.historicalUnknown.push(memory);
    else partition.candidates.push(memory);
  }
  return partition;
}

function InspectMemoryGroup({ title, memories, turnUnit }: {
  title: string;
  memories: TurnInspectMemoryDetail[];
  turnUnit: string;
}) {
  if (memories.length === 0) return null;
  return (
    <div>
      <div className="mb-2.5 text-[11.5px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
        {title}（{memories.length}）
      </div>
      <div className="space-y-2">
        {memories.map((memory) => (
          <div key={`${memory.memoryId}_${memory.turnId}`} className="df-surface p-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-medium" style={{ color: 'var(--accent-primary)' }}>
                第 {memory.turnIndex} {turnUnit} · {memory.eraDate} · {memory.location}
              </span>
              {memory.source && (
                <span className="df-badge h-5 px-1.5 text-[10px] font-sans" style={{ background: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' }}>
                  {MEMORY_SOURCE_LABELS[memory.source]}
                </span>
              )}
              {memory.deliveryMode && (
                <span className="df-badge h-5 px-1.5 text-[10px] font-sans" style={{ background: 'var(--bg-page)', color: 'var(--text-secondary)' }}>
                  {MEMORY_DELIVERY_LABELS[memory.deliveryMode]}
                </span>
              )}
              <div className="flex flex-wrap gap-1 font-mono text-[10px]" style={{ color: 'var(--text-muted)' }}>
                {memory.rrfRank !== undefined && <span className="df-badge h-5 px-1.5" style={{ background: 'var(--bg-page)' }}>RRF #{memory.rrfRank}</span>}
                {memory.proseFtsRank !== undefined && <span className="df-badge h-5 px-1.5" style={{ background: 'var(--bg-page)', color: 'var(--accent-primary)' }} title={UI_TECHNICAL_TERM_LABELS.FTS}>原文FTS #{memory.proseFtsRank}</span>}
                {memory.conjunctiveRank !== undefined && <span className="df-badge h-5 px-1.5" style={{ background: 'var(--bg-page)', color: 'var(--accent-primary)' }}>精确AND #{memory.conjunctiveRank}</span>}
                {memory.graphPprRank !== undefined && <span className="df-badge h-5 px-1.5" style={{ background: 'var(--bg-page)', color: 'var(--accent-secondary)' }}>图谱PPR #{memory.graphPprRank}</span>}
                {memory.escapeHatchHit && <span className="df-badge h-5 px-1.5 font-sans" style={{ background: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' }}>逃生舱补查</span>}
                {memory.rerankScore !== undefined && <span className="df-badge h-5 px-1.5" style={{ background: 'var(--bg-page)' }}>Rerank {memory.rerankScore.toFixed(3)}</span>}
                {memory.jevScore !== undefined && <span className="df-badge h-5 px-1.5" style={{ background: 'var(--bg-page)', color: 'var(--accent-secondary)' }}>Jev {memory.jevScore.toFixed(3)}</span>}
              </div>
            </div>
            <p className="mt-1.5 leading-relaxed">{memory.summary}</p>
            <div className="mt-1 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>判定：{memory.reason}</div>
            {memory.snippets && memory.snippets.length > 0 && (
              <div className="mt-2 space-y-1 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                {memory.snippets.map((snippet, index) => (
                  <div key={`${memory.memoryId}_snippet_${index}`} className="border-l-2 pl-2 whitespace-pre-wrap break-words" style={{ borderColor: 'var(--border-subtle)' }}>
                    {snippet}
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

interface Props {
  snapshot: TurnInspectSnapshot;
  traceSteps?: TurnTraceStep[];
  isLive?: boolean;
  initialTab?: TurnInspectContentTab;
  turnUnit?: string;
  className?: string;
  cacheDiff?: TurnCacheDiffReport | null;
  writerContextWindowTokens?: number | null;
}

const CACHE_CATEGORY_LABELS: Record<CacheBreakCategory, string> = {
  first_turn: '首回无父快照',
  normal_append: '正常续写（前缀命中）',
  l2_hot_only: '仅热区刷新',
  normal_archive_roll: '预期归档滚动',
  l0_cold_mutation: 'L0 极冷前缀变更',
  l0_volume_mutation: '旧卷宗修改/删除',
  l1_window_mutation: 'L1 既有正文变更',
  model_or_protocol_change: '模型/协议切换',
};

const CACHE_ZERO_READ_LABELS: Record<CacheZeroReadReason, string> = {
  first_turn: '首回无父快照',
  model_changed: '模型或协议已切换',
  prefix_too_short: '可缓存前缀不足 1024 tok',
  prefix_broken: '本地前缀已断层',
  ttl_or_provider: 'TTL 过期或供应商未复用缓存',
  provider_no_stats: '供应商未返回缓存统计',
  ok: '实报命中正常',
};

const CACHE_SLOT_META: Record<CacheSlotStatus, { label: string; color: string; background: string }> = {
  hit: { label: '命中', color: 'var(--accent-secondary)', background: 'var(--accent-secondary-soft)' },
  break: { label: '断层', color: 'var(--accent-danger)', background: 'var(--accent-danger-soft)' },
  cascade: { label: '级联失效', color: '#d49d5b', background: 'rgba(212, 157, 91, 0.14)' },
  appended: { label: '新增', color: 'var(--accent-primary)', background: 'var(--accent-primary-soft)' },
};

function formatHitRate(rate: number | null | undefined): string {
  if (rate === null || rate === undefined || !Number.isFinite(rate)) return '—';
  return `${Math.round(rate * 100)}%`;
}

const LAYER_META: Record<
  'L0_cold' | 'L0_l2_volumes' | 'L1_window' | 'L2_hot',
  { title: string; color: string }
> = {
  L0_cold: { title: 'L0 极冷', color: 'var(--accent-secondary)' },
  L0_l2_volumes: { title: 'L0 卷宗', color: 'var(--accent-primary)' },
  L1_window: { title: 'L1 滑窗', color: '#d49d5b' },
  L2_hot: { title: 'L2 热区', color: 'var(--accent-danger)' },
};

const ROLE_META: Record<'system' | 'user' | 'assistant', { bg: string; color: string }> = {
  system: { bg: 'rgba(96, 165, 250, 0.14)', color: '#60a5fa' },
  user: { bg: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' },
  assistant: { bg: 'var(--accent-secondary-soft)', color: 'var(--accent-secondary)' },
};

const PROTOCOL_LABELS: Record<string, string> = {
  anthropic_messages: 'Anthropic Messages',
  openai_chat: 'OpenAI Chat',
  openai_responses: 'OpenAI Responses',
};

function formatDurationCompact(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0ms';
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.round(ms)}ms`;
}

/** 零读归因中属于异常（非首回 / 非配置切换 / 非前缀过短）的类别。 */
function isAbnormalZeroReadReason(reason: CacheZeroReadReason | null): boolean {
  return reason === 'prefix_broken' || reason === 'ttl_or_provider' || reason === 'provider_no_stats';
}

export const TurnInspectContent: React.FC<Props> = ({
  snapshot,
  traceSteps,
  isLive = false,
  initialTab = 'entities',
  turnUnit = '回',
  className = '',
  cacheDiff = null,
  writerContextWindowTokens = null,
}) => {
  const [tab, setTab] = useState<TurnInspectContentTab>(initialTab);
  const [expandedSegments, setExpandedSegments] = useState<Record<number, boolean>>({});
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [promptFilter, setPromptFilter] = useState('');
  const hasAbnormalCacheDiff = Boolean(
    cacheDiff
    && (
      (cacheDiff.breakPoint !== null && cacheDiff.category !== 'normal_archive_roll')
      || isAbnormalZeroReadReason(cacheDiff.zeroReadReason)
    ),
  );
  const steps = traceSteps ?? snapshot.trace ?? [];
  const memoryPartition = useMemo(() => partitionInspectMemories(snapshot), [snapshot]);
  const historicalMemoryUnknown = memoryPartition.injected.length === 0 && memoryPartition.historicalUnknown.length > 0;
  const memoryTotal = memoryPartition.injected.length + memoryPartition.selectedNotInjected.length + memoryPartition.candidates.length;
  const memorySummary = historicalMemoryUnknown
    ? '本次未记录'
    : `${memoryPartition.injected.length}/${memoryTotal}`;

  useEffect(() => {
    setTab(initialTab);
    setPromptFilter('');
    if (snapshot.promptSegments.length > 0) {
      setExpandedSegments({ [snapshot.promptSegments.length - 1]: true });
    } else {
      setExpandedSegments({});
    }
  }, [snapshot.turnId, initialTab, snapshot.promptSegments.length]);

  const copyText = (key: string, text: string) => {
    void navigator.clipboard?.writeText(text).then(() => {
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((current) => (current === key ? null : current)), 1500);
    });
  };

  const totalInputAll = snapshot.tokenUsage.writerInputTokens +
    snapshot.tokenUsage.writerCacheReadTokens +
    snapshot.tokenUsage.writerCacheCreateTokens;
  const cacheHitPct = totalInputAll > 0
    ? Math.round((snapshot.tokenUsage.writerCacheReadTokens / totalInputAll) * 100)
    : null;
  const layerSummary = snapshot.layerSummary;
  const windowLimitTokens = writerContextWindowTokens && writerContextWindowTokens > 0
    ? writerContextWindowTokens
    : null;
  const windowUsagePct = windowLimitTokens
    ? Math.max(0, (layerSummary.totalEstTokens / windowLimitTokens) * 100)
    : null;
  const layerBars = useMemo(() => [
    { key: 'L0_cold' as const, tokens: layerSummary.l0ColdEstTokens },
    { key: 'L0_l2_volumes' as const, tokens: layerSummary.l0VolumesEstTokens },
    { key: 'L1_window' as const, tokens: layerSummary.l1WindowEstTokens },
    { key: 'L2_hot' as const, tokens: layerSummary.l2HotEstTokens },
  ], [layerSummary]);

  const filteredSegments = useMemo(() => snapshot.promptSegments
    .map((segment, index) => ({ segment, index }))
    .filter(({ segment }) => {
      const query = promptFilter.trim().toLowerCase();
      return !query || segment.label.toLowerCase().includes(query) || segment.content.toLowerCase().includes(query);
    }), [promptFilter, snapshot.promptSegments]);

  const tabs = [
    { id: 'trace' as const, label: `处理流程 (${steps.length})`, icon: ListChecks },
    { id: 'entities' as const, label: `设定召回 (${snapshot.activatedEntities.length}/${snapshot.candidateEntities.length})`, icon: Layers },
    { id: 'memories' as const, label: `记忆召回 (${memorySummary})`, icon: Database },
    {
      id: 'state' as const,
      label: (snapshot.directiveEvaluations?.length ?? 0) > 0
        ? `状态与指令 (${snapshot.directiveEvaluations!.filter((item) => item.status === 'active').length}/${snapshot.directiveEvaluations!.length})`
        : '状态与指令',
      icon: Filter,
    },
    { id: 'prompt' as const, label: `完整 Prompt (${snapshot.promptSegments.length} 段)`, icon: FileText },
    { id: 'cache' as const, label: '缓存诊断', icon: Activity },
  ];

  const timingSegments = useMemo(() => {
    const p0 = Math.max(0, snapshot.timings.pass0Ms || 0);
    const p1 = Math.max(0, snapshot.timings.pass1Ms || 0);
    const firstTok = Math.max(0, snapshot.timings.pass2FirstTokenMs || 0);
    const p2Total = Math.max(0, snapshot.timings.pass2TotalMs || 0);
    const p2Gen = Math.max(0, p2Total - firstTok);
    const p3 = Math.max(0, snapshot.timings.pass3Ms || 0);
    return [
      { key: 'p0', label: 'P0 召回', ms: p0, color: 'var(--accent-secondary)' },
      ...(p1 > 0 ? [{ key: 'p1', label: 'P1 导演', ms: p1, color: '#a78bfa' }] : []),
      { key: 'p2first', label: 'P2 首字等待', ms: firstTok, color: '#d49d5b' },
      { key: 'p2gen', label: 'P2 正文生成', ms: p2Gen, color: 'var(--accent-primary)' },
      ...(snapshot.timings.pass3Ms !== undefined ? [{ key: 'p3', label: 'P3 后台场记', ms: p3, color: '#38bdf8' }] : []),
    ];
  }, [snapshot.timings]);
  const totalStageMs = timingSegments.reduce((acc, s) => acc + s.ms, 0);

  return (
    <div className={`min-h-0 flex-1 overflow-y-auto text-xs ${className}`}>
      <div className="shrink-0 space-y-3 border-b px-3.5 py-3 sm:px-5" style={{ borderColor: 'var(--border-subtle)' }}>
        <div className="flex flex-wrap items-center gap-2 text-[11px]" style={{ color: 'var(--text-muted)' }}>
          <span className="inline-flex items-center gap-1 font-medium" style={{ color: 'var(--accent-primary)' }}>
            {snapshot.directorMode === 'deep' ? <Compass className="h-3 w-3" /> : <Zap className="h-3 w-3" />}
            {snapshot.directorMode === 'deep' ? '深谋导演' : '极速两段式'}
          </span>
          <span>· 路由：{snapshot.routingMode}</span>
          {snapshot.currentRegion && <span>· 大区：{snapshot.currentRegion}</span>}
          <span>· 记忆：{snapshot.memoryRerankMode}（{snapshot.memoryMethod}）</span>
          {snapshot.presetName && (
            <span className="df-badge h-5 px-1.5 text-[10px]" style={{ background: 'var(--bg-elevated)', color: 'var(--text-secondary)' }}>
              预设：{snapshot.presetName}
            </span>
          )}
          {snapshot.writerModel && (
            <span className="df-badge h-5 px-1.5 font-mono text-[10px]" style={{ background: 'var(--bg-elevated)', color: 'var(--text-secondary)' }}>
              {snapshot.writerModel}
              {snapshot.writerProtocol ? ` · ${PROTOCOL_LABELS[snapshot.writerProtocol] || snapshot.writerProtocol}` : ''}
            </span>
          )}
        </div>

        <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
          <div className="df-surface px-3 py-2.5">
            <div style={{ color: 'var(--text-muted)' }}>耗时</div>
            <div className="df-tabular mt-1 font-mono font-medium">
              总 {formatDurationCompact(totalStageMs)} · 首字 {formatDurationCompact(snapshot.timings.pass2FirstTokenMs)}
            </div>
            <div className="df-tabular mt-1 font-mono text-[10px]" style={{ color: 'var(--text-muted)' }}>
              P0 {formatDurationCompact(snapshot.timings.pass0Ms)} · P1 {formatDurationCompact(snapshot.timings.pass1Ms)} · P2 {formatDurationCompact(snapshot.timings.pass2TotalMs)}
              {snapshot.timings.pass3Ms !== undefined ? ` · P3 ${formatDurationCompact(snapshot.timings.pass3Ms)}` : ''}
            </div>
          </div>
          <div className="df-surface px-3 py-2.5">
            <div style={{ color: 'var(--text-muted)' }}>API Token 与缓存</div>
            <div className="df-tabular mt-1 font-mono font-medium">
              入 {totalInputAll.toLocaleString()} · 出 {snapshot.tokenUsage.writerOutputTokens.toLocaleString()}
            </div>
            <div className="df-tabular mt-1 font-mono text-[10px]" style={{ color: cacheHitPct !== null ? 'var(--accent-secondary)' : 'var(--text-muted)' }}>
              缓存 {cacheHitPct !== null ? `${cacheHitPct}%` : '—'}
            </div>
          </div>
          <div className="df-surface px-3 py-2.5">
            <div style={{ color: 'var(--text-muted)' }}>召回概览</div>
            <div className="df-tabular mt-1 font-mono font-medium">
              实体 {snapshot.activatedEntities.length} · 记忆 {memorySummary} · 未决 {snapshot.activeOpenLoopsCount}
            </div>
          </div>
          <div className="df-surface px-3 py-2.5">
            <div style={{ color: 'var(--text-muted)' }}>上下文估算与窗口</div>
            <div className="df-tabular mt-1 font-mono font-medium">
              ~{layerSummary.totalEstTokens.toLocaleString()} tok
              {windowLimitTokens !== null && windowUsagePct !== null ? ` · ${windowUsagePct.toFixed(1)}%` : ''}
            </div>
            {windowLimitTokens !== null && windowUsagePct !== null ? (
              <div
                className="mt-1 text-[10px]"
                style={{
                  color:
                    windowUsagePct >= 95
                      ? 'var(--accent-danger)'
                      : windowUsagePct >= 85
                        ? '#f59e0b'
                        : 'var(--text-muted)',
                }}
              >
                正文主笔窗口占用 {layerSummary.totalEstTokens.toLocaleString()} / {windowLimitTokens.toLocaleString()} tok
                {windowUsagePct >= 95
                  ? ' · 已接近或超过设定窗口上限，请留意上下文体量'
                  : windowUsagePct >= 85
                    ? ' · 已超过 85% 提醒线'
                    : ' · 窗口余量充足'}
              </div>
            ) : (
              <div className="mt-1 text-[10px]" style={{ color: 'var(--text-muted)' }}>
                未设置主笔窗口上限
              </div>
            )}
          </div>
        </div>

        {layerSummary.totalEstTokens > 0 && (
          <div>
            <div className="flex h-2 w-full overflow-hidden rounded-full" style={{ background: 'var(--bg-app)' }}>
              {layerBars.map((bar) => {
                const percentage = (bar.tokens / Math.max(1, layerSummary.totalEstTokens)) * 100;
                if (percentage <= 0) return null;
                return <div key={bar.key} style={{ width: `${percentage}%`, background: LAYER_META[bar.key].color }} title={`${LAYER_META[bar.key].title}：~${bar.tokens} tok (${percentage.toFixed(1)}%)`} />;
              })}
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
              {layerBars.map((bar) => (
                <span key={bar.key} className="inline-flex items-center gap-1.5">
                  <span className="inline-block h-2 w-2 rounded-full" style={{ background: LAYER_META[bar.key].color }} />
                  <span className="df-tabular">{LAYER_META[bar.key].title}: ~{bar.tokens.toLocaleString()} tok</span>
                </span>
              ))}
            </div>
          </div>
        )}

      </div>

      <div
        className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 border-b px-3 sm:px-5"
        style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-panel)' }}
      >
        <div className="df-hscroll flex gap-1">
          {tabs.map((item) => {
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
                {item.id === 'cache' && hasAbnormalCacheDiff && (
                  <span
                    className="inline-block h-1.5 w-1.5 shrink-0 rounded-full"
                    style={{ background: 'var(--accent-danger)' }}
                    title="存在异常缓存断层"
                  />
                )}
              </button>
            );
          })}
        </div>
        {tab === 'prompt' && snapshot.promptSegments.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 py-1 text-[11px]">
            <input
              value={promptFilter}
              onChange={(event) => setPromptFilter(event.target.value)}
              placeholder="过滤关键词…"
              className="df-input h-8 w-40 px-2.5 text-[11px]"
            />
            <button
              type="button"
              onClick={() => {
                const allOpen = snapshot.promptSegments.every((_, index) => expandedSegments[index]);
                const next: Record<number, boolean> = {};
                snapshot.promptSegments.forEach((_, index) => { next[index] = !allOpen; });
                setExpandedSegments(next);
              }}
              className="df-btn-ghost h-8 px-2.5 text-[11px]"
            >
              {snapshot.promptSegments.every((_, index) => expandedSegments[index]) ? '全部折叠' : '全部展开'}
            </button>
            <button
              type="button"
              onClick={() => copyText('all_prompt', snapshot.promptSegments.map((segment) => `===== ${segment.label} =====\n${segment.content}`).join('\n\n'))}
              className="df-btn h-8 px-2.5 text-[11px]"
              style={{ color: 'var(--accent-primary)' }}
            >
              {copiedKey === 'all_prompt' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
              <span>{copiedKey === 'all_prompt' ? '已复制全文' : '复制完整 Prompt'}</span>
            </button>
          </div>
        )}
      </div>

      <div className="p-3.5 sm:p-5">
        {tab === 'trace' && (
          <div className="space-y-3">
            {snapshot.notices && snapshot.notices.length > 0 && (
              <div className="space-y-2">
                {snapshot.notices.map((notice) => (
                  <div
                    key={notice.id}
                    className="rounded-xl border p-3 text-xs"
                    style={{
                      background: 'var(--bg-app)',
                      borderColor: notice.level === 'error' ? 'var(--accent-danger)' : '#f59e0b',
                    }}
                  >
                    <div className="font-semibold" style={{ color: notice.level === 'error' ? 'var(--accent-danger)' : '#f59e0b' }}>
                      [{notice.level === 'error' ? '异常' : '提醒'}] {notice.stage} · {notice.title}
                    </div>
                    {notice.detail && <div className="mt-1 break-words font-mono text-[10.5px]" style={{ color: 'var(--text-muted)' }}>{notice.detail}</div>}
                  </div>
                ))}
              </div>
            )}
            {steps.length === 0
              ? <div style={{ color: 'var(--text-muted)' }}>该回合未记录分步轨迹。</div>
              : <TurnTracePanel steps={steps} streaming={isLive} />}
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
                  {snapshot.activatedEntities.map((entity) => (
                    <div key={entity.id} className="rounded-xl p-3.5" style={{ background: 'var(--accent-secondary-soft)' }}>
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold" style={{ color: 'var(--text-main)' }}>
                          {entity.comment}
                          <span className="ml-1.5 text-[10.5px] font-normal" style={{ color: 'var(--text-muted)' }}>[{entity.category}]</span>
                        </span>
                        <span className="df-badge df-tabular h-5 px-1.5 font-mono text-[10px]" style={{ background: 'var(--bg-page)', color: 'var(--accent-secondary)' }}>
                          {entity.score.toFixed(3)}{entity.prevScore !== undefined ? ` (${entity.prevScore.toFixed(2)})` : ''}
                        </span>
                      </div>
                      <div className="mt-1.5 text-[10.5px]" style={{ color: 'var(--accent-primary)' }}>
                        {entity.detailLevel ? `[${entity.detailLevel === 'full' ? '详卡+CSE' : entity.detailLevel === 'summary' ? '摘要+1行态' : '常驻L0'}] ` : ''}
                        {entity.reason}{entity.threshold !== undefined ? ` · 阈值 ${entity.threshold}` : ''}
                      </div>
                      {entity.cardPreview && <div className="mt-1 line-clamp-2 text-[11px]" style={{ color: 'var(--text-muted)' }}>{entity.cardPreview}</div>}
                    </div>
                  ))}
                </div>
              )}
            </div>
            {snapshot.candidateEntities.length > 0 && (
              <div>
                <div className="mb-2 text-[11.5px] font-semibold" style={{ color: 'var(--text-muted)' }}>未激活高分候选（Top {snapshot.candidateEntities.length}）</div>
                <div className="space-y-1.5">
                  {snapshot.candidateEntities.map((entity) => (
                    <div key={entity.id} className="df-surface flex items-center justify-between gap-3 px-3.5 py-2.5">
                      <div className="min-w-0 flex-1">
                        <span className="font-medium">{entity.comment}</span>
                        <span className="ml-1.5 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>[{entity.category}] · {entity.reason}</span>
                      </div>
                      <span className="df-tabular shrink-0 font-mono text-[11px]" style={{ color: 'var(--text-muted)' }}>
                        {entity.score.toFixed(3)}{entity.threshold !== undefined ? ` / ${entity.threshold}` : ''}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
            {(snapshot.excludedEntityDiagnostics?.length ?? 0) > 0 && (
              <details className="df-surface px-3.5 py-2.5 text-[11px]">
                <summary className="cursor-pointer font-semibold" style={{ color: 'var(--text-muted)' }}>
                  分通道排除原因（{snapshot.excludedEntityDiagnostics!.length}）
                </summary>
                <div className="mt-2 space-y-1.5">
                  {snapshot.excludedEntityDiagnostics!.map((entity) => (
                    <div key={`${entity.channel}_${entity.id}`} className="flex flex-wrap items-center gap-1.5">
                      <span className="df-badge h-5 px-1.5 text-[10px]" style={{ background: 'var(--bg-elevated)', color: 'var(--text-muted)' }}>{entity.channel}</span>
                      <span className="font-medium">{entity.comment}</span>
                      <span style={{ color: 'var(--text-muted)' }}>[{entity.category}] · {entity.reason}</span>
                    </div>
                  ))}
                </div>
              </details>
            )}
          </div>
        )}

        {tab === 'memories' && (
          <div className="space-y-5">
            {memoryPartition.injected.length === 0 && !historicalMemoryUnknown && (
              <div style={{ color: 'var(--text-muted)' }}>本轮未注入远期剧情记忆（方式：{snapshot.memoryMethod}）。</div>
            )}
            <InspectMemoryGroup title="已注入" memories={memoryPartition.injected} turnUnit={turnUnit} />
            <InspectMemoryGroup title="选中未送" memories={memoryPartition.selectedNotInjected} turnUnit={turnUnit} />
            <InspectMemoryGroup title="历史初选 · 本次未记录" memories={memoryPartition.historicalUnknown} turnUnit={turnUnit} />
            <InspectMemoryGroup title="仅候选" memories={memoryPartition.candidates} turnUnit={turnUnit} />
          </div>
        )}

        {tab === 'prompt' && snapshot.pluginContexts && snapshot.pluginContexts.length > 0 && (
          <div className="mb-3 space-y-2" data-inspect-plugin-contexts="true">
            <div className="text-[11px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
              本回注入的应用插件上下文（L2 · 来源：{snapshot.pluginContexts.length} 项）
            </div>
            {snapshot.pluginContexts.map((ctx, index) => (
              <div
                key={`${ctx.pluginId}:${ctx.title}:${index}`}
                className="df-surface px-3.5 py-2.5 text-[11px]"
                data-inspect-plugin-context={ctx.pluginId}
                data-inspect-plugin-context-source={ctx.source}
              >
                <div className="mb-1 flex flex-wrap items-center gap-1.5">
                  <span className="font-medium">{ctx.title || ctx.pluginId}</span>
                  <span
                    className="df-badge h-5 px-1.5 text-[10px]"
                    style={{
                      background: ctx.source === 'staged' ? 'var(--accent-primary-soft)' : 'var(--bg-elevated)',
                      color: ctx.source === 'staged' ? 'var(--accent-primary)' : 'var(--text-muted)',
                    }}
                  >
                    {ctx.source === 'staged' ? '本回冻结暂存' : '历史投影状态'}
                  </span>
                  <code className="text-[10px]" style={{ color: 'var(--text-muted)' }}>{ctx.pluginId}</code>
                </div>
                <pre
                  className="max-h-40 overflow-auto whitespace-pre-wrap break-words font-mono text-[10.5px] leading-relaxed"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  {ctx.content}
                </pre>
              </div>
            ))}
          </div>
        )}

        {tab === 'prompt' && (
          <div className="space-y-2.5">
            {snapshot.promptSegments.length === 0 ? (
              <div style={{ color: 'var(--text-muted)' }}>该历史回合未保存完整组装 Prompt 快照。</div>
            ) : filteredSegments.length === 0 ? (
              <div className="df-surface py-8 text-center" style={{ color: 'var(--text-muted)' }}>没有匹配「{promptFilter}」的 Prompt 片段。</div>
            ) : (
              filteredSegments.map(({ segment, index }) => {
                const open = Boolean(expandedSegments[index]);
                const meta = LAYER_META[segment.layer];
                return (
                  <div key={`${segment.layer}_${index}`} className="df-surface overflow-hidden">
                    <div className="flex items-start gap-2 px-3.5 py-2.5">
                      <button
                        type="button"
                        onClick={() => setExpandedSegments((previous) => ({ ...previous, [index]: !previous[index] }))}
                        className="flex min-w-0 flex-1 items-start gap-2 overflow-hidden text-left"
                      >
                        {open
                          ? <ChevronDown className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                          : <ChevronRight className="mt-0.5 h-3.5 w-3.5 shrink-0" />}
                        <span className="flex min-w-0 flex-1 flex-col gap-1.5">
                          <span className="block truncate font-medium">{segment.label}</span>
                          <span className="flex min-w-0 flex-wrap items-center gap-1">
                            <span className="df-badge h-5 shrink-0 px-1.5 text-[10px] font-semibold" style={{ background: `color-mix(in srgb, ${meta.color} 14%, transparent)`, color: meta.color }}>{meta.title}</span>
                            <span className="df-badge h-5 shrink-0 px-1.5 font-mono text-[10px]" style={{ background: ROLE_META[segment.role].bg, color: ROLE_META[segment.role].color }}>{segment.role}</span>
                            {segment.cacheControl && <span className="df-badge h-5 shrink-0 px-1.5 text-[10px]" style={{ background: 'var(--accent-secondary-soft)', color: 'var(--accent-secondary)' }}>KV Cache</span>}
                            {cacheDiff?.segmentStatuses[index] && (() => {
                              const slot = CACHE_SLOT_META[cacheDiff.segmentStatuses[index]];
                              return (
                                <span
                                  className="df-badge h-5 shrink-0 px-1.5 text-[10px]"
                                  style={{ background: slot.background, color: slot.color }}
                                >
                                  {slot.label}
                                </span>
                              );
                            })()}
                          </span>
                        </span>
                      </button>
                      <div className="df-tabular flex shrink-0 items-center gap-2 whitespace-nowrap font-mono text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                        <span className="whitespace-nowrap">~{segment.estimatedTokens.toLocaleString()} tok</span>
                        <button type="button" onClick={() => copyText(`seg_${index}`, segment.content)} className="df-btn-ghost h-7 w-7 shrink-0 p-0" title="复制本段文本">
                          {copiedKey === `seg_${index}` ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                        </button>
                      </div>
                    </div>
                    {open && (
                      <pre className="max-h-[46vh] overflow-auto whitespace-pre-wrap break-words border-t p-4 font-mono text-[11px] leading-relaxed" style={{ background: 'var(--bg-app)', borderColor: 'var(--border-subtle)', color: 'var(--text-main)' }}>
                        {segment.content}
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

        {tab === 'cache' && (
          <div className="space-y-3.5">
            {totalStageMs > 0 && (
              <div className="df-surface px-3 py-2.5">
                <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-[10.5px]">
                  <span className="font-medium" style={{ color: 'var(--text-secondary)' }}>
                    全阶段耗时分布
                  </span>
                  <span className="df-tabular font-mono" style={{ color: 'var(--text-muted)' }}>
                    累计 {formatDurationCompact(totalStageMs)}
                    {isLive ? '（生成中）' : ''}
                  </span>
                </div>
                <div className="flex h-2 w-full overflow-hidden rounded-full" style={{ background: 'var(--bg-app)' }}>
                  {timingSegments.map((seg) => {
                    const pct = (seg.ms / Math.max(1, totalStageMs)) * 100;
                    if (pct <= 0) return null;
                    return (
                      <div
                        key={seg.key}
                        style={{ width: `${pct}%`, background: seg.color }}
                        title={`${seg.label}：${formatDurationCompact(seg.ms)} (${pct.toFixed(1)}%)`}
                      />
                    );
                  })}
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                  {timingSegments.map((seg) => (
                    <span key={seg.key} className="inline-flex items-center gap-1.5">
                      <span className="inline-block h-2 w-2 rounded-full" style={{ background: seg.color }} />
                      <span className="df-tabular">
                        {seg.label} {formatDurationCompact(seg.ms)}
                      </span>
                    </span>
                  ))}
                </div>
              </div>
            )}
            {!cacheDiff && (
              <div className="df-surface px-3 py-2.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                本回合未记录缓存前缀诊断。
              </div>
            )}
          {cacheDiff && (
            <section className="df-surface min-w-0 px-3 py-2.5 text-[11px]">
              <div className="flex flex-wrap items-center gap-2 font-semibold" style={{ color: 'var(--text-secondary)' }}>
                <span>缓存前缀诊断</span>
                <span
                  className="df-badge h-5 px-1.5 text-[10px] font-sans"
                  style={{
                    background: cacheDiff.category === 'normal_archive_roll'
                      ? 'rgba(96, 165, 250, 0.14)'
                      : cacheDiff.breakPoint
                        ? 'var(--accent-danger-soft)'
                        : 'var(--accent-secondary-soft)',
                    color: cacheDiff.category === 'normal_archive_roll'
                      ? 'var(--accent-primary)'
                      : cacheDiff.breakPoint
                        ? 'var(--accent-danger)'
                        : 'var(--accent-secondary)',
                  }}
                >
                  {CACHE_CATEGORY_LABELS[cacheDiff.category]}
                </span>
                {cacheDiff.zeroReadReason && (
                  <span className="font-normal" style={{ color: 'var(--text-muted)' }}>
                    零读归因：{CACHE_ZERO_READ_LABELS[cacheDiff.zeroReadReason]}
                  </span>
                )}
              </div>
              <div className="mt-2.5 min-w-0 space-y-2.5">
                <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
                  <div className="rounded-lg px-2.5 py-2" style={{ background: 'var(--bg-elevated)' }}>
                    <div style={{ color: 'var(--text-muted)' }}>实报缓存命中率</div>
                    <div className="df-tabular mt-0.5 font-mono font-semibold">
                      {formatHitRate(cacheDiff.reportedHitRate)}
                    </div>
                  </div>
                  <div className="rounded-lg px-2.5 py-2" style={{ background: 'var(--bg-elevated)' }}>
                    <div style={{ color: 'var(--text-muted)' }}>本地估算命中率</div>
                    <div className="df-tabular mt-0.5 font-mono font-semibold">
                      {formatHitRate(cacheDiff.estimatedHitRate)}
                    </div>
                  </div>
                  <div className="rounded-lg px-2.5 py-2" style={{ background: 'var(--bg-elevated)' }}>
                    <div style={{ color: 'var(--text-muted)' }}>实报命中率较上回</div>
                    <div className="df-tabular mt-0.5 font-mono font-semibold">
                      {cacheDiff.hitRateDeltaPct === null
                        ? '—'
                        : `${cacheDiff.hitRateDeltaPct >= 0 ? '+' : ''}${cacheDiff.hitRateDeltaPct.toFixed(1)}%`}
                    </div>
                  </div>
                  <div className="rounded-lg px-2.5 py-2" style={{ background: 'var(--bg-elevated)' }}>
                    <div style={{ color: 'var(--text-muted)' }}>估算命中 / 断层 / 级联 / 新增</div>
                    <div className="df-tabular mt-0.5 font-mono font-semibold">
                      {cacheDiff.hitTokens.toLocaleString()} / {cacheDiff.breakTokens.toLocaleString()} /{' '}
                      {cacheDiff.cascadeTokens.toLocaleString()} / {cacheDiff.appendedTokens.toLocaleString()} tok
                    </div>
                  </div>
                </div>

                {cacheDiff.compareStatus === 'no_previous' && (
                  <div className="rounded-lg px-3 py-2" style={{ background: 'var(--bg-elevated)', color: 'var(--text-muted)' }}>
                    这是首回或无父快照的回合，没有可比较的上一回缓存前缀。
                  </div>
                )}

                {cacheDiff.protocolCacheNote && (
                  <div
                    className="rounded-lg border px-3 py-2 leading-relaxed"
                    style={{ borderColor: 'rgba(96, 165, 250, 0.35)', background: 'rgba(96, 165, 250, 0.08)', color: 'var(--text-secondary)' }}
                  >
                    {cacheDiff.protocolCacheNote}
                  </div>
                )}

                {cacheDiff.breakPoint && (
                  <div
                    className="min-w-0 rounded-lg border px-3 py-2"
                    style={{
                      borderColor: cacheDiff.category === 'normal_archive_roll' ? 'rgba(96, 165, 250, 0.4)' : 'var(--accent-danger)',
                      background: cacheDiff.category === 'normal_archive_roll' ? 'rgba(96, 165, 250, 0.08)' : 'var(--accent-danger-soft)',
                    }}
                  >
                    <div className="break-words font-medium" style={{ color: cacheDiff.category === 'normal_archive_roll' ? 'var(--accent-primary)' : 'var(--accent-danger)' }}>
                      首处断层：第 {cacheDiff.breakPoint.segmentIndex + 1} 段
                      {cacheDiff.breakPoint.subSection ? ` · ${cacheDiff.breakPoint.subSection}` : ''} · {cacheDiff.breakPoint.label}
                    </div>
                    <div className="mt-1 break-words leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                      {cacheDiff.breakPoint.reason}；断层约 {cacheDiff.breakPoint.breakTokens.toLocaleString()} tok，级联约{' '}
                      {cacheDiff.breakPoint.cascadeTokens.toLocaleString()} tok。
                    </div>
                  </div>
                )}

                {cacheDiff.diffLines.length > 0 && (
                  <div className="min-w-0 rounded-lg border px-2.5 py-2" style={{ borderColor: 'var(--border-subtle)' }}>
                    <div className="font-medium" style={{ color: 'var(--text-secondary)' }}>
                      首处断层紧凑行级 Diff（{cacheDiff.diffLines.length} 行）
                    </div>
                    <div className="mt-2 max-h-64 min-w-0 overflow-auto rounded-md border" style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-app)' }}>
                      <div className="min-w-0 overflow-x-auto">
                        {cacheDiff.diffLines.map((line, index) => (
                          <div
                            key={`${line.type}_${line.oldLine ?? 'x'}_${line.newLine ?? 'y'}_${index}`}
                            className="flex min-w-0 items-start gap-2 px-2 py-0.5 font-mono text-[10.5px] leading-relaxed"
                            style={{
                              background: line.type === 'add'
                                ? 'rgba(34, 197, 94, 0.09)'
                                : line.type === 'remove'
                                  ? 'rgba(239, 68, 68, 0.09)'
                                  : 'transparent',
                              color: line.type === 'add'
                                ? 'var(--accent-secondary)'
                                : line.type === 'remove'
                                  ? 'var(--accent-danger)'
                                  : 'var(--text-muted)',
                            }}
                          >
                            <span className="shrink-0 select-none opacity-80">
                              {line.type === 'add' ? '+' : line.type === 'remove' ? '-' : ' '}
                              {line.oldLine ?? ''}{line.newLine !== undefined ? `/${line.newLine}` : ''}
                            </span>
                            <span className="min-w-0 flex-1 whitespace-pre-wrap break-all">{line.text}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </section>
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
        )}
      </div>
    </div>
  );
};
