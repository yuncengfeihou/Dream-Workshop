import React, { useEffect, useMemo, useState } from 'react';
import {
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
import type { TurnInspectMemoryDetail, TurnInspectSnapshot, TurnTraceStep } from '../../shared/types.js';
import { MEMORY_DELIVERY_LABELS, MEMORY_SOURCE_LABELS, UI_TECHNICAL_TERM_LABELS } from '../domainLabels.js';
import { TurnStateDiagnosticsPanel } from './TurnStateDiagnosticsPanel.js';
import { TurnTracePanel } from './TurnTracePanel.js';

export type TurnInspectContentTab = 'trace' | 'entities' | 'memories' | 'state' | 'prompt';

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

export const TurnInspectContent: React.FC<Props> = ({
  snapshot,
  traceSteps,
  isLive = false,
  initialTab = 'entities',
  turnUnit = '回',
  className = '',
}) => {
  const [tab, setTab] = useState<TurnInspectContentTab>(initialTab);
  const [expandedSegments, setExpandedSegments] = useState<Record<number, boolean>>({});
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [promptFilter, setPromptFilter] = useState('');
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
  ];

  return (
    <div className={`flex min-h-0 flex-1 flex-col text-xs ${className}`}>
      <div className="space-y-3 border-b px-3.5 py-3 sm:px-5" style={{ borderColor: 'var(--border-subtle)' }}>
        <div className="flex flex-wrap items-center gap-2 text-[11px]" style={{ color: 'var(--text-muted)' }}>
          <span className="inline-flex items-center gap-1 font-medium" style={{ color: 'var(--accent-primary)' }}>
            {snapshot.directorMode === 'deep' ? <Compass className="h-3 w-3" /> : <Zap className="h-3 w-3" />}
            {snapshot.directorMode === 'deep' ? '深谋导演' : '极速两段式'}
          </span>
          <span>· 路由：{snapshot.routingMode}</span>
          {snapshot.currentRegion && <span>· 大区：{snapshot.currentRegion}</span>}
          <span>· 记忆：{snapshot.memoryRerankMode}（{snapshot.memoryMethod}）</span>
        </div>

        <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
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
              实体 {snapshot.activatedEntities.length} · 记忆 {memorySummary} · 未决 {snapshot.activeOpenLoopsCount}
            </div>
          </div>
          <div className="df-surface px-3 py-2.5">
            <div style={{ color: 'var(--text-muted)' }}>估算上下文总量</div>
            <div className="df-tabular mt-1 font-mono font-medium">~{layerSummary.totalEstTokens.toLocaleString()} tok</div>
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

      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-3 sm:px-5" style={{ borderColor: 'var(--border-subtle)' }}>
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

      <div className="min-h-0 flex-1 overflow-y-auto p-3.5 sm:p-5">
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
                    <div className="flex items-center justify-between gap-2 px-3.5 py-2.5">
                      <button type="button" onClick={() => setExpandedSegments((previous) => ({ ...previous, [index]: !previous[index] }))} className="flex min-w-0 flex-1 items-center gap-2 text-left">
                        {open ? <ChevronDown className="h-3.5 w-3.5 shrink-0" /> : <ChevronRight className="h-3.5 w-3.5 shrink-0" />}
                        <span className="df-badge h-5 shrink-0 px-1.5 text-[10px] font-semibold" style={{ background: `color-mix(in srgb, ${meta.color} 14%, transparent)`, color: meta.color }}>{meta.title}</span>
                        <span className="df-badge h-5 shrink-0 px-1.5 font-mono text-[10px]" style={{ background: ROLE_META[segment.role].bg, color: ROLE_META[segment.role].color }}>{segment.role}</span>
                        <span className="truncate font-medium">{segment.label}</span>
                        {segment.cacheControl && <span className="df-badge h-5 shrink-0 px-1.5 text-[10px]" style={{ background: 'var(--accent-secondary-soft)', color: 'var(--accent-secondary)' }}>KV Cache</span>}
                      </button>
                      <div className="df-tabular flex shrink-0 items-center gap-2 font-mono text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                        <span>~{segment.estimatedTokens.toLocaleString()} tok</span>
                        <button type="button" onClick={() => copyText(`seg_${index}`, segment.content)} className="df-btn-ghost h-7 w-7 p-0" title="复制本段文本">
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
      </div>
    </div>
  );
};
