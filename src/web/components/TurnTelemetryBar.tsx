import React, { useMemo } from 'react';
import { FileText, Timer } from 'lucide-react';
import { formatTokens } from '../../shared/tokens.js';
import type {
  TokenUsageSummary,
  TurnInspectLayerSummary,
  TurnInspectSnapshot,
  TurnRecord,
} from '../../shared/types.js';

export interface LiveContextInfo {
  layerSummary: TurnInspectLayerSummary;
  promptSegmentsCount: number;
  timings: {
    pass0Ms: number;
    queryRewriteMs?: number;
    memorySearchMs?: number;
    pass1Ms: number;
  };
  snapshot?: TurnInspectSnapshot;
}

export interface LiveUsageInfo {
  inputTokens: number;
  cacheReadTokens: number;
  cacheCreateTokens: number;
  outputTokens?: number;
}

export interface TelemetrySummaryData {
  metrics: TokenUsageSummary | null;
  layerSummary: TurnInspectLayerSummary | undefined;
  inputTokens: number | undefined;
  cacheReadTokens: number | undefined;
  cacheCreateTokens: number | undefined;
  outputTokens: number | undefined;
  totalInputApi: number;
  totalTokens: number;
  cacheHitPct: number | null;
  pass0Ms: number | undefined;
  pass1Ms: number | undefined;
  queryRewriteMs: number | undefined;
  memorySearchMs: number | undefined;
  firstTokenMs: number | undefined;
  pass2Ms: number | undefined;
  totalTurnMs: number | undefined;
  hasAnything: boolean;
  canOpenFullPrompt: boolean;
  compactLabel: string;
}

const LAYER_META = [
  { key: 'l0', label: 'L0 极冷', color: '#4bb896' },
  { key: 'vol', label: 'L0 卷宗', color: '#60a5fa' },
  { key: 'l1', label: 'L1 滑窗', color: '#d49d5b' },
  { key: 'l2', label: 'L2 热区', color: '#e06c75' },
] as const;

export function formatTelemetryMs(ms: number | undefined): string {
  if (ms === undefined || !Number.isFinite(ms)) return '—';
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.round(ms)}ms`;
}

export function buildTelemetryMetrics(params: {
  latestTurn: TurnRecord | null;
  streaming: boolean;
  elapsedMs: number;
  liveContext: LiveContextInfo | null;
  liveUsage: LiveUsageInfo | null;
}): TelemetrySummaryData {
  const { latestTurn, streaming, elapsedMs, liveContext, liveUsage } = params;
  const metrics: TokenUsageSummary | null =
    !streaming && latestTurn && latestTurn.turnIndex > 0 ? latestTurn.metrics : null;
  const layerSummary = streaming ? liveContext?.layerSummary : metrics?.layerSummary;

  const inputTokens = streaming ? liveUsage?.inputTokens : metrics?.writerInputTokens;
  const cacheReadTokens = streaming ? liveUsage?.cacheReadTokens : metrics?.writerCacheReadTokens;
  const cacheCreateTokens = streaming ? liveUsage?.cacheCreateTokens : metrics?.writerCacheCreateTokens;
  const outputTokens = streaming ? liveUsage?.outputTokens : metrics?.writerOutputTokens;

  const totalInputApi = (inputTokens || 0) + (cacheReadTokens || 0) + (cacheCreateTokens || 0);
  const totalTokens = totalInputApi + (outputTokens || 0);
  const cacheHitPct =
    totalInputApi > 0 && cacheReadTokens !== undefined
      ? Math.round((cacheReadTokens / totalInputApi) * 100)
      : null;

  const pass0Ms = streaming ? liveContext?.timings.pass0Ms : metrics?.pass0JevMs;
  const pass1Ms = streaming ? liveContext?.timings.pass1Ms : metrics?.pass1DirectorMs;
  const queryRewriteMs = streaming ? liveContext?.timings.queryRewriteMs : metrics?.queryRewriteMs;
  const memorySearchMs = streaming ? liveContext?.timings.memorySearchMs : metrics?.memorySearchMs;
  const firstTokenMs = streaming ? undefined : metrics?.pass2FirstTokenMs;
  const pass2Ms = streaming ? undefined : metrics?.pass2WriterMs;
  const totalTurnMs = streaming
    ? elapsedMs
    : metrics?.totalTurnMs ??
      (metrics
        ? (metrics.pass0JevMs || 0) + (metrics.pass1DirectorMs || 0) + (metrics.pass2WriterMs || 0)
        : undefined);

  const hasAnything = Boolean(
    streaming || (metrics && (metrics.layerSummary || metrics.writerInputTokens || metrics.totalTurnMs)),
  );

  const canOpenFullPrompt = streaming
    ? Boolean(liveContext?.snapshot)
    : Boolean(latestTurn && latestTurn.turnIndex > 0);

  const compactLabel =
    layerSummary && layerSummary.totalEstTokens > 0
      ? `~${formatTokens(layerSummary.totalEstTokens)} tok`
      : totalTokens > 0
        ? `${formatTokens(totalTokens)} tok`
        : totalTurnMs !== undefined
          ? formatTelemetryMs(totalTurnMs)
          : '遥测';

  return {
    metrics,
    layerSummary,
    inputTokens,
    cacheReadTokens,
    cacheCreateTokens,
    outputTokens,
    totalInputApi,
    totalTokens,
    cacheHitPct,
    pass0Ms,
    pass1Ms,
    queryRewriteMs,
    memorySearchMs,
    firstTokenMs,
    pass2Ms,
    totalTurnMs,
    hasAnything,
    canOpenFullPrompt,
    compactLabel,
  };
}

interface TelemetryPopoverContentProps {
  data: TelemetrySummaryData;
  latestTurn: TurnRecord | null;
  streaming: boolean;
  elapsedMs: number;
  streamingChars: number;
  liveContext: LiveContextInfo | null;
  onOpenInspect: (
    turnId: string,
    turnIndex: number,
    initialTab?: 'trace' | 'entities' | 'memories' | 'prompt',
  ) => void;
  onClose?: () => void;
}

export const TelemetryPopoverContent: React.FC<TelemetryPopoverContentProps> = ({
  data,
  latestTurn,
  streaming,
  elapsedMs,
  streamingChars,
  liveContext,
  onOpenInspect,
  onClose,
}) => {
  const {
    metrics,
    layerSummary,
    totalInputApi,
    totalTokens,
    cacheReadTokens,
    cacheHitPct,
    pass0Ms,
    pass1Ms,
    queryRewriteMs,
    memorySearchMs,
    firstTokenMs,
    pass2Ms,
    totalTurnMs,
    canOpenFullPrompt,
    outputTokens,
  } = data;

  const layers = useMemo(() => {
    if (!layerSummary) return [];
    return [
      { ...LAYER_META[0], tokens: layerSummary.l0ColdEstTokens },
      { ...LAYER_META[1], tokens: layerSummary.l0VolumesEstTokens },
      { ...LAYER_META[2], tokens: layerSummary.l1WindowEstTokens },
      { ...LAYER_META[3], tokens: layerSummary.l2HotEstTokens },
    ];
  }, [layerSummary]);

  return (
    <div className="space-y-2.5 text-[10.5px]">
      <div className="grid grid-cols-2 gap-2">
        <div className="rounded-lg px-2.5 py-2" style={{ background: 'var(--bg-elevated)' }}>
          <div style={{ color: 'var(--text-muted)' }}>上下文估算</div>
          <div className="df-tabular mt-1 font-mono font-medium" style={{ color: 'var(--text-main)' }}>
            {layerSummary
              ? `~${formatTokens(layerSummary.totalEstTokens)} tok`
              : streaming
                ? '编译中…'
                : '—'}
          </div>
          {layerSummary && (
            <div className="df-tabular mt-0.5 font-mono opacity-75" style={{ color: 'var(--text-muted)' }}>
              {layerSummary.l1WindowTurns} 轮滑窗回灌
            </div>
          )}
        </div>

        <div className="rounded-lg px-2.5 py-2" style={{ background: 'var(--bg-elevated)' }}>
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <span style={{ color: 'var(--text-muted)' }}>API Token 与缓存</span>
            <span
              className="df-badge h-5 px-1.5 font-sans text-[10px]"
              style={{
                background:
                  cacheHitPct !== null ? 'var(--accent-primary-soft)' : 'var(--bg-page)',
                color: cacheHitPct !== null ? 'var(--accent-primary)' : 'var(--text-muted)',
              }}
            >
              {cacheHitPct !== null ? `缓存命中 ${cacheHitPct}%` : '未报缓存'}
            </span>
          </div>
          <div className="df-tabular mt-1 font-mono font-medium" style={{ color: 'var(--text-main)' }}>
            {totalTokens > 0 ? `${formatTokens(totalTokens)} tok` : streaming ? '等待回包…' : '—'}
          </div>
          <div className="df-tabular mt-0.5 font-mono opacity-75" style={{ color: 'var(--text-muted)' }}>
            入 {formatTokens(totalInputApi)}
            {outputTokens ? ` · 出 ${formatTokens(outputTokens)}` : ''}
            {cacheReadTokens !== undefined && cacheReadTokens > 0
              ? ` · 命中 ${formatTokens(cacheReadTokens)}`
              : ''}
          </div>
        </div>

        <div className="rounded-lg px-2.5 py-2" style={{ background: 'var(--bg-elevated)' }}>
          <div style={{ color: 'var(--text-muted)' }}>耗时拆解</div>
          <div className="df-tabular mt-1 font-mono font-medium" style={{ color: 'var(--text-main)' }}>
            总 {formatTelemetryMs(totalTurnMs)}
          </div>
          <div className="df-tabular mt-0.5 font-mono opacity-75" style={{ color: 'var(--text-muted)' }}>
            P0 {formatTelemetryMs(pass0Ms)} · P1 {formatTelemetryMs(pass1Ms)} · P2 {formatTelemetryMs(pass2Ms)}
          </div>
          {(queryRewriteMs || memorySearchMs !== undefined) && (
            <div className="df-tabular mt-0.5 font-mono opacity-75" style={{ color: 'var(--text-muted)' }}>
              {queryRewriteMs !== undefined ? `改写 ${formatTelemetryMs(queryRewriteMs)}` : ''}
              {memorySearchMs !== undefined ? ` · 检索 ${formatTelemetryMs(memorySearchMs)}` : ''}
            </div>
          )}
        </div>

        <div className="rounded-lg px-2.5 py-2" style={{ background: 'var(--bg-elevated)' }}>
          <div style={{ color: 'var(--text-muted)' }}>生成与召回</div>
          <div className="df-tabular mt-1 font-mono font-medium" style={{ color: 'var(--text-main)' }}>
            {streaming
              ? `${formatTelemetryMs(elapsedMs)} · ${streamingChars.toLocaleString()} 字`
              : `首字 ${formatTelemetryMs(firstTokenMs)}`}
          </div>
          <div className="df-tabular mt-0.5 font-mono opacity-75" style={{ color: 'var(--text-muted)' }}>
            {streaming
              ? `上下文 ${liveContext?.promptSegmentsCount ?? 0} 段 · 待场记`
              : `档案 ${metrics?.activatedLoreCount ?? 0} · 记忆 ${metrics?.recalledMemoryCount ?? 0} · 未决 ${metrics?.activeOpenLoopsCount ?? 0}`}
          </div>
        </div>
      </div>

      {layers.length > 0 && layerSummary && layerSummary.totalEstTokens > 0 && (
        <div>
          <div className="flex h-2 w-full overflow-hidden rounded-full" style={{ background: 'var(--bg-elevated)' }}>
            {layers.map((b) => {
              const pct = (b.tokens / Math.max(1, layerSummary.totalEstTokens)) * 100;
              if (pct <= 0) return null;
              return (
                <div
                  key={b.key}
                  style={{ width: `${pct}%`, background: b.color }}
                  title={`${b.label}：~${b.tokens.toLocaleString()} tok (${pct.toFixed(1)}%)`}
                />
              );
            })}
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
            {layers.map((b) => (
              <span key={b.key} className="inline-flex items-center gap-1.5">
                <span className="inline-block h-1.5 w-1.5 rounded-full" style={{ background: b.color }} />
                <span className="df-tabular font-mono" style={{ color: 'var(--text-muted)' }}>
                  {b.label} ~{formatTokens(b.tokens)} tok
                </span>
              </span>
            ))}
          </div>
        </div>
      )}

      <div className="flex items-center justify-between gap-2 border-t pt-2" style={{ borderColor: 'var(--border-subtle)' }}>
        <span className="inline-flex min-w-0 items-center gap-1.5" style={{ color: 'var(--text-muted)' }}>
          <Timer className="h-3 w-3 shrink-0" />
          <span className="truncate">各回完整 Prompt 可在回合尾「透视」回看</span>
        </span>
        <button
          type="button"
          disabled={!canOpenFullPrompt}
          onClick={() => {
            if (streaming && liveContext?.snapshot) {
              onOpenInspect('__live__', liveContext.snapshot.turnIndex, 'prompt');
            } else if (latestTurn && canOpenFullPrompt) {
              onOpenInspect(latestTurn.id, latestTurn.turnIndex, 'prompt');
            }
            onClose?.();
          }}
          className="df-btn h-7 shrink-0 gap-1.5 px-2.5 text-[10.5px] disabled:opacity-40"
          style={{ color: 'var(--accent-primary)' }}
          title={canOpenFullPrompt ? '查看发送给主笔的完整上下文与路由明细' : '待 Pass 0 编排完成后即可查看完整上下文'}
        >
          <FileText className="h-3 w-3" />
          <span>{streaming ? '实时完整上下文' : '完整上下文'}</span>
        </button>
      </div>
    </div>
  );
};
