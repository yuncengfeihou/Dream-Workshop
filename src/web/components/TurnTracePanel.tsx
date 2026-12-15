import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Eye,
  Loader2,
  MinusCircle,
  XCircle,
} from 'lucide-react';
import type { TurnTraceGroup, TurnTraceStep } from '../../shared/types.js';

interface Props {
  steps: TurnTraceStep[];
  streaming?: boolean;
  compact?: boolean;
  liveReady?: boolean;
  onInspectLive?: (tab?: 'trace' | 'entities' | 'memories' | 'prompt') => void;
}

const GROUP_META: Record<TurnTraceGroup, { label: string; color: string }> = {
  pass0: { label: 'Pass 0', color: '#4bb896' },
  pass1: { label: 'Pass 1', color: '#60a5fa' },
  pass2: { label: 'Pass 2', color: '#d49d5b' },
};

function formatStepDuration(ms?: number): string {
  if (ms === undefined || !Number.isFinite(ms)) return '';
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.round(ms)}ms`;
}

export const TurnTracePanel: React.FC<Props> = ({
  steps,
  streaming = false,
  compact = false,
  liveReady = false,
  onInspectLive,
}) => {
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [collapsedPanel, setCollapsedPanel] = useState(compact);

  const toggleStep = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const doneCount = steps.filter(
    (s) => s.status === 'done' || s.status === 'degraded' || s.status === 'skipped',
  ).length;
  const degradedOrFailedCount = steps.filter(
    (s) => s.status === 'degraded' || s.status === 'failed',
  ).length;
  const runningStep = steps.find((s) => s.status === 'running');

  if (compact && collapsedPanel) {
    return (
      <div
        className="mb-5 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2 text-xs"
        style={{
          background: 'var(--bg-elevated)',
          borderColor: degradedOrFailedCount > 0 ? '#f59e0b' : 'var(--border-subtle)',
        }}
      >
        <button
          type="button"
          onClick={() => setCollapsedPanel(false)}
          className="flex min-w-0 items-center gap-2 text-left"
        >
          <ChevronRight className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--text-muted)' }} />
          {runningStep ? (
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" style={{ color: 'var(--accent-primary)' }} />
          ) : degradedOrFailedCount > 0 ? (
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" style={{ color: '#f59e0b' }} />
          ) : (
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--accent-secondary)' }} />
          )}
          <span className="truncate font-medium" style={{ color: 'var(--text-main)' }}>
            {runningStep
              ? `${runningStep.label}：${runningStep.summary || '处理中…'}`
              : degradedOrFailedCount > 0
                ? `上下文步骤已完成（含 ${degradedOrFailedCount} 处降级/异常）`
                : `上下文步骤已完成 (${doneCount}/${steps.length})`}
          </span>
        </button>

        {onInspectLive && (
          <button
            type="button"
            onClick={() => onInspectLive(liveReady ? 'prompt' : 'trace')}
            className="df-btn h-6.5 shrink-0 gap-1 px-2.5 text-[11px]"
            style={{ color: 'var(--accent-primary)' }}
          >
            <Eye className="h-3 w-3" />
            <span>{liveReady ? '查看 Prompt 与召回详情' : '查看实时步骤'}</span>
          </button>
        )}
      </div>
    );
  }

  return (
    <div
      className="rounded-xl border p-3.5 text-xs"
      style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
    >
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {compact && (
            <button
              type="button"
              onClick={() => setCollapsedPanel(true)}
              className="df-btn-ghost h-6 w-6 p-0"
              title="折叠步骤面板"
            >
              <ChevronDown className="h-3.5 w-3.5" />
            </button>
          )}
          <span className="font-semibold" style={{ color: 'var(--text-main)' }}>
            {streaming ? '本轮实时推演管线' : '本轮推演完整步骤'}
          </span>
          <span className="df-tabular font-mono text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
            {doneCount}/{steps.length} 步
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          {steps.some((s) => s.lines && s.lines.length > 0) && (
            <button
              type="button"
              onClick={() => {
                const withLines = steps.filter((s) => s.lines && s.lines.length > 0);
                const allOpen = withLines.every((s) => expandedIds[s.id]);
                const next: Record<string, boolean> = {};
                for (const s of withLines) next[s.id] = !allOpen;
                setExpandedIds(next);
              }}
              className="df-btn-ghost h-6.5 px-2 text-[11px]"
            >
              {steps.filter((s) => s.lines && s.lines.length > 0).every((s) => expandedIds[s.id])
                ? '折叠明细'
                : '展开明细'}
            </button>
          )}
          {onInspectLive && (
            <button
              type="button"
              onClick={() => onInspectLive(liveReady ? 'prompt' : 'trace')}
              className="df-btn h-6.5 gap-1 px-2.5 text-[11px]"
              style={{
                background: liveReady ? 'var(--accent-primary-soft)' : undefined,
                color: 'var(--accent-primary)',
              }}
            >
              <Eye className="h-3 w-3" />
              <span>{liveReady ? '完整 Prompt 与详情' : '弹窗查看'}</span>
            </button>
          )}
        </div>
      </div>

      {steps.length === 0 ? (
        <div className="flex items-center gap-2 py-2 text-[11.5px]" style={{ color: 'var(--text-muted)' }}>
          <Loader2 className="h-3.5 w-3.5 animate-spin" style={{ color: 'var(--accent-primary)' }} />
          <span>正在连接推理管线…</span>
        </div>
      ) : (
        <div className="space-y-1.5">
          {steps.map((step) => {
            const hasLines = Boolean(step.lines && step.lines.length > 0);
            const open = Boolean(expandedIds[step.id]);
            const grp = GROUP_META[step.group];
            const durText = formatStepDuration(step.durationMs);

            return (
              <div
                key={step.id}
                className="rounded-lg border px-2.5 py-2 transition-colors"
                style={{
                  background: 'var(--bg-app)',
                  borderColor:
                    step.status === 'running'
                      ? 'var(--accent-primary)'
                      : step.status === 'failed'
                        ? '#ef4444'
                        : step.status === 'degraded'
                          ? '#f59e0b'
                          : 'var(--border-subtle)',
                  opacity: step.status === 'skipped' ? 0.72 : 1,
                }}
              >
                <div className="flex items-start justify-between gap-2">
                  <button
                    type="button"
                    disabled={!hasLines && !step.error}
                    onClick={() => (hasLines || step.error) && toggleStep(step.id)}
                    className={`flex min-w-0 flex-1 items-start gap-2 text-left ${hasLines || step.error ? 'cursor-pointer' : 'cursor-default'}`}
                  >
                    <span className="mt-0.5 shrink-0">
                      {step.status === 'running' && (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" style={{ color: 'var(--accent-primary)' }} />
                      )}
                      {step.status === 'done' && (
                        <CheckCircle2 className="h-3.5 w-3.5" style={{ color: 'var(--accent-secondary)' }} />
                      )}
                      {step.status === 'degraded' && (
                        <AlertTriangle className="h-3.5 w-3.5" style={{ color: '#f59e0b' }} />
                      )}
                      {step.status === 'skipped' && (
                        <MinusCircle className="h-3.5 w-3.5" style={{ color: 'var(--text-muted)' }} />
                      )}
                      {step.status === 'failed' && (
                        <XCircle className="h-3.5 w-3.5" style={{ color: 'var(--accent-danger)' }} />
                      )}
                    </span>

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className="rounded px-1.5 py-0.5 font-mono text-[11px] font-semibold leading-none"
                          style={{ background: `${grp.color}22`, color: grp.color }}
                        >
                          {grp.label}
                        </span>
                        <span className="font-medium" style={{ color: 'var(--text-main)' }}>
                          {step.label}
                        </span>
                        {hasLines && (
                          <span className="inline-flex items-center gap-0.5 text-[10px]" style={{ color: 'var(--accent-primary)' }}>
                            {open ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
                            <span>{step.lines!.length} 条</span>
                          </span>
                        )}
                      </div>
                      {step.summary && (
                        <div className="mt-0.5 break-words text-[11px]" style={{ color: 'var(--text-muted)' }}>
                          {step.summary}
                        </div>
                      )}
                    </div>
                  </button>

                  {durText && (
                    <span
                      className="df-tabular shrink-0 font-mono text-[10.5px]"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      {durText}
                    </span>
                  )}
                </div>

                {open && (hasLines || step.error) && (
                  <div
                    className="mt-2 space-y-1 border-t pt-2 font-mono text-[10.5px] leading-relaxed"
                    style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
                  >
                    {step.error && (
                      <div className="break-words pl-1" style={{ color: step.status === 'failed' ? '#ef4444' : '#f59e0b' }}>
                        ! 原因：{step.error}
                      </div>
                    )}
                    {(step.lines || []).map((line, i) => (
                      <div key={i} className="break-words pl-1">
                        · {line}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
