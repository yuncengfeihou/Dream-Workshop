import React, { useEffect, useState } from 'react';
import { Activity, ArrowUpRight } from 'lucide-react';
import type { TurnCacheDiffReport, TurnInspectSnapshot, TurnTraceStep } from '../../shared/types.js';
import { api } from '../api.js';
import { DialogModal } from './DialogModal.js';
import { TurnInspectContent, type TurnInspectContentTab } from './TurnInspectContent.js';
import { TurnTracePanel } from './TurnTracePanel.js';

interface Props {
  saveId: string;
  turnId: string;
  turnIndex: number;
  initialTab?: TurnInspectContentTab;
  liveSnapshot?: TurnInspectSnapshot | null;
  liveTraceSteps?: TurnTraceStep[];
  onFullInspect?: (turnId: string) => void;
  onClose: () => void;
}

export type InspectTab = TurnInspectContentTab;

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
  const [cacheDiff, setCacheDiff] = useState<TurnCacheDiffReport | null>(null);
  const [writerContextWindowTokens, setWriterContextWindowTokens] = useState<number | null>(null);
  const snapshot = isLive ? liveSnapshot ?? null : fetchedSnapshot;

  useEffect(() => {
    if (isLive) {
      setLoading(false);
      setError(null);
      setCacheDiff(null);
      setWriterContextWindowTokens(null);
      return;
    }
    let active = true;
    setLoading(true);
    setError(null);
    setCacheDiff(null);
    setWriterContextWindowTokens(null);
    void api.inspectTurn(saveId, turnId)
      .then((response) => {
        if (!active) return;
        setFetchedSnapshot(response.snapshot);
        setCacheDiff(response.cacheDiff);
        setWriterContextWindowTokens(response.writerContextWindowTokens);
      })
      .catch((cause) => {
        if (!active) return;
        setFetchedSnapshot(null);
        setCacheDiff(null);
        setWriterContextWindowTokens(null);
        setError(cause instanceof Error ? cause.message : String(cause));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [isLive, saveId, turnId]);

  return (
    <DialogModal
      open
      onClose={onClose}
      title={`回合透视镜 · ${isLive ? `第 ${turnIndex} 回（实时推演中）` : `第 ${turnIndex} 回诊断快照`}`}
      size="xl"
      className="h-[92dvh] sm:h-[88vh]"
      bodyClassName="flex flex-col p-0"
      scrollable={false}
    >
      <div className="flex shrink-0 items-center justify-between gap-3 border-b px-4 py-2.5" style={{ borderColor: 'var(--border-subtle)' }}>
        <span className="inline-flex items-center gap-2 text-[11px]" style={{ color: 'var(--text-muted)' }}>
          <Activity className="h-3.5 w-3.5" style={{ color: 'var(--accent-primary)' }} />
          主笔上下文、召回与状态投影的只读诊断视图
        </span>
        {!isLive && onFullInspect && (
          <button
            type="button"
            onClick={() => {
              onClose();
              onFullInspect(turnId);
            }}
            className="df-btn-ghost h-8 shrink-0 gap-1 px-2.5 text-[11px]"
            style={{ color: 'var(--text-secondary)' }}
            title="在完整诊断工作区中查看此回合"
          >
            <ArrowUpRight className="h-3.5 w-3.5" />
            全屏诊断
          </button>
        )}
      </div>
      {loading && <div className="flex flex-1 items-center justify-center text-xs" style={{ color: 'var(--text-muted)' }}>正在读取回合诊断快照…</div>}
      {error && !loading && <div className="flex flex-1 items-center justify-center p-6 text-xs" style={{ color: 'var(--accent-danger)' }}>读取失败：{error}</div>}
      {isLive && !snapshot && !loading && (
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-3.5 sm:p-6">
          <div className="mb-3 text-xs" style={{ color: 'var(--text-muted)' }}>
            正在收集本回所需的设定与记忆，准备就绪开始生成正文后即可在此查看完整提示词与召回明细：
          </div>
          <TurnTracePanel steps={liveTraceSteps ?? []} streaming />
        </div>
      )}
      {snapshot && !loading && (
        <TurnInspectContent
          snapshot={snapshot}
          traceSteps={isLive ? liveTraceSteps : undefined}
          isLive={isLive}
          initialTab={initialTab}
          cacheDiff={cacheDiff}
          writerContextWindowTokens={writerContextWindowTokens}
        />
      )}
    </DialogModal>
  );
};
