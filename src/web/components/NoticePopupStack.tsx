import React, { useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  RefreshCw,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import type { PipelineNotice } from '../../shared/types.js';

interface PopupStackProps {
  notices: PipelineNotice[];
  onDismiss: (id: string) => void;
  onDismissAll: () => void;
  onResyncTurn?: (turnId: string) => void;
}

function formatTime(ts: number): string {
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/**
 * 持久化步骤报错与降级信息弹窗栈：
 * 发生降级或步骤报错时立即浮现且不自动消失，让玩家能清晰确认哪个步骤发生了降级或异常。
 */
export const NoticePopupStack: React.FC<PopupStackProps> = ({
  notices,
  onDismiss,
  onDismissAll,
  onResyncTurn,
}) => {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [minimized, setMinimized] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);

  if (notices.length === 0) return null;

  const copyDetail = (n: PipelineNotice) => {
    const txt = `[${n.level === 'error' ? '报错' : '降级'}] ${n.stage} · ${n.title}${n.detail ? `\n详情：${n.detail}` : ''}`;
    void navigator.clipboard?.writeText(txt).then(() => {
      setCopiedId(n.id);
      setTimeout(() => setCopiedId((cur) => (cur === n.id ? null : cur)), 1500);
    }).catch(() => undefined);
  };

  return (
    <div
      className="fixed right-4 top-16 z-[10070] flex max-h-[calc(100dvh-5rem)] w-[min(410px,calc(100vw-2rem))] flex-col gap-2.5 overflow-y-auto pr-0.5"
      role="region"
      aria-label="引擎异常提醒"
    >
      {notices.length > 1 && (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={onDismissAll}
            className="df-pill h-6 px-2.5 text-[11px] font-medium shadow-md"
            style={{
              background: 'var(--bg-elevated)',
              color: 'var(--text-secondary)',
              border: '1px solid var(--border-strong)',
            }}
          >
            全部关闭 ({notices.length})
          </button>
        </div>
      )}

      {notices.map((n) => {
        const isError = n.level === 'error';
        const hasDetail = Boolean(n.detail && n.detail.trim());
        const isOpen = expanded[n.id] ?? isError;
        const accentColor = isError ? '#ef4444' : '#f59e0b';
        const badgeBg = isError ? 'rgba(239, 68, 68, 0.16)' : 'rgba(245, 158, 11, 0.16)';

        if (!isError && minimized[n.id]) {
          return (
            <div key={n.id} className="df-popover flex items-center gap-2 rounded-xl px-3 py-2 text-[11px] shadow-lg" style={{ background: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}>
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" style={{ color: accentColor }} />
              <span className="min-w-0 flex-1 truncate" style={{ color: 'var(--text-secondary)' }}>{n.title}</span>
              <button type="button" onClick={() => setMinimized((previous) => ({ ...previous, [n.id]: false }))} className="df-btn-ghost h-6 px-2 text-[10.5px]">展开</button>
              <button type="button" onClick={() => onDismiss(n.id)} className="df-btn-ghost h-6 w-6 p-0" title="关闭此提示"><X className="h-3 w-3" /></button>
            </div>
          );
        }

        return (
          <div
            key={n.id}
            className="df-popover df-fade-in rounded-xl border p-3.5 text-xs shadow-xl"
            style={{
              background: 'var(--bg-panel)',
              borderColor: accentColor,
            }}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex min-w-0 flex-1 items-start gap-2">
                {isError ? (
                  <XCircle className="mt-0.5 h-4 w-4 shrink-0" style={{ color: accentColor }} />
                ) : (
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" style={{ color: accentColor }} />
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className="rounded px-1.5 py-0.5 text-[10px] font-semibold"
                      style={{ background: badgeBg, color: accentColor }}
                    >
                      {isError ? '步骤报错' : '自动降级'}
                    </span>
                    <span className="truncate font-semibold" style={{ color: 'var(--text-main)' }}>
                      {n.stage}
                    </span>
                    <span className="font-mono text-[10px]" style={{ color: 'var(--text-muted)' }}>
                      {formatTime(n.createdAt)}
                    </span>
                  </div>
                  <p className="mt-1.5 leading-relaxed font-medium" style={{ color: 'var(--text-main)' }}>
                    {n.title}
                  </p>
                </div>
              </div>
              {!isError && (
                <button
                  type="button"
                  onClick={() => setMinimized((previous) => ({ ...previous, [n.id]: true }))}
                  className="df-btn-ghost h-6 w-6 shrink-0 p-0"
                  title="收起此提醒"
                >
                  <ChevronDown className="h-3.5 w-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={() => onDismiss(n.id)}
                className="df-btn-ghost h-6 w-6 shrink-0 p-0"
                title="关闭此提示"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            {hasDetail && (
              <div className="mt-2">
                <button
                  type="button"
                  onClick={() => setExpanded((prev) => ({ ...prev, [n.id]: !isOpen }))}
                  className="inline-flex items-center gap-1 text-[11px]"
                  style={{ color: accentColor }}
                >
                  {isOpen ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
                  <span>{isOpen ? '收起异常详情' : '展开异常详情'}</span>
                </button>
                {isOpen && (
                  <pre
                    className="mt-1.5 max-h-32 overflow-auto whitespace-pre-wrap break-words rounded-lg border p-2 font-mono text-[10.5px] leading-relaxed"
                    style={{
                      background: 'var(--bg-app)',
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--text-secondary)',
                    }}
                  >
                    {n.detail}
                  </pre>
                )}
              </div>
            )}

            <div className="mt-2.5 flex flex-wrap items-center justify-end gap-1.5">
              {n.turnId && onResyncTurn && n.stage.includes('Pass 3') && (
                <button
                  type="button"
                  onClick={() => {
                    onResyncTurn(n.turnId!);
                    onDismiss(n.id);
                  }}
                  className="df-btn h-6.5 gap-1 px-2 text-[11px]"
                  style={{ background: badgeBg, color: accentColor }}
                >
                  <RefreshCw className="h-3 w-3" />
                  <span>重抽本回场记</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => copyDetail(n)}
                className="df-btn-ghost h-6.5 gap-1 px-2 text-[11px]"
              >
                {copiedId === n.id ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                <span>{copiedId === n.id ? '已复制' : '复制信息'}</span>
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
};

interface HistoryModalProps {
  notices: PipelineNotice[];
  onClear: () => void;
  onClose: () => void;
  onResyncTurn?: (turnId: string) => void;
}

export const NoticeHistoryModal: React.FC<HistoryModalProps> = ({
  notices,
  onClear,
  onClose,
  onResyncTurn,
}) => {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="df-popover df-fade-in flex max-h-[82vh] w-full max-w-2xl flex-col overflow-hidden"
        style={{ background: 'var(--bg-panel)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="flex items-center justify-between border-b px-5 py-3.5"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4" style={{ color: '#f59e0b' }} />
            <h2 className="text-sm font-semibold">本会话步骤报错与降级记录（{notices.length}）</h2>
          </div>
          <div className="flex items-center gap-1.5">
            {notices.length > 0 && (
              <button type="button" onClick={onClear} className="df-btn-ghost h-7 px-2.5 text-xs">
                <Trash2 className="h-3.5 w-3.5" />
                <span>清空记录</span>
              </button>
            )}
            <button type="button" onClick={onClose} className="df-btn-ghost h-7 w-7 p-0">
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 space-y-2.5 overflow-y-auto p-5 text-xs">
          {notices.length === 0 ? (
            <div className="py-10 text-center" style={{ color: 'var(--text-muted)' }}>
              暂无步骤报错或降级记录。
            </div>
          ) : (
            [...notices].reverse().map((n) => {
              const isError = n.level === 'error';
              const accentColor = isError ? '#ef4444' : '#f59e0b';
              const badgeBg = isError ? 'rgba(239, 68, 68, 0.14)' : 'rgba(245, 158, 11, 0.14)';
              return (
                <div
                  key={n.id}
                  className="rounded-xl border p-3.5"
                  style={{ background: 'var(--bg-app)', borderColor: 'var(--border-subtle)' }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className="rounded px-1.5 py-0.5 text-[10px] font-semibold"
                        style={{ background: badgeBg, color: accentColor }}
                      >
                        {isError ? '报错' : '降级'}
                      </span>
                      <span className="font-semibold">{n.stage}</span>
                      {n.turnIndex !== undefined && (
                        <span className="font-mono text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                          第 {n.turnIndex} 回
                        </span>
                      )}
                    </div>
                    <span className="font-mono text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                      {formatTime(n.createdAt)}
                    </span>
                  </div>
                  <p className="mt-1.5 font-medium">{n.title}</p>
                  {n.detail && (
                    <pre
                      className="mt-2 max-h-36 overflow-auto whitespace-pre-wrap break-words rounded-lg border p-2 font-mono text-[10.5px]"
                      style={{
                        background: 'var(--bg-panel)',
                        borderColor: 'var(--border-subtle)',
                        color: 'var(--text-secondary)',
                      }}
                    >
                      {n.detail}
                    </pre>
                  )}
                  {n.turnId && onResyncTurn && n.stage.includes('Pass 3') && (
                    <div className="mt-2 flex justify-end">
                      <button
                        type="button"
                        onClick={() => {
                          onResyncTurn(n.turnId!);
                          onClose();
                        }}
                        className="df-btn h-6.5 gap-1 px-2 text-[11px]"
                        style={{ background: badgeBg, color: accentColor }}
                      >
                        <RefreshCw className="h-3 w-3" />
                        <span>重抽本回场记</span>
                      </button>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
