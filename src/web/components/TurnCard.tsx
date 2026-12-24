import React, { useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { interpolateProtagonistPlaceholders } from '../../shared/protagonist-placeholders.js';
import { createPortal } from 'react-dom';
import {
  Activity,
  AlertTriangle,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  Compass,
  Edit3,
  GitBranch,
  Loader2,
  MoreHorizontal,
  RefreshCw,
  Star,
  Undo2,
  Wrench,
  X,
} from 'lucide-react';
import type {
  DreamForgeWidgetSnapshot,
  StoredDomainEvent,
  TextTransformRule,
  TurnRecord,
  UiColorMode,
  WorldPackMeta,
} from '../../shared/types.js';
import { ProseRenderer } from './ProseRenderer.js';
import { ConfirmDialog, PromptDialog, useEscapeKey } from './DialogModal.js';
import { formatEventLedgerItem } from '../domainLabels.js';
import type { WidgetHostActions } from './SandboxWidgetFrame.js';
import { ThinkingBlock } from './ThinkingBlock.js';
import type { WorldPackOpening, WorldPackScenario } from '../../shared/types.js';
import type { TurnAttachmentRecord } from '../../shared/plugin-types.js';
import { TurnPluginFooter } from './TurnPluginFooter.js';

interface TurnProseEditorProps {
  initialProse: string;
  canResyncAftermath: boolean;
  disabled?: boolean;
  resyncDisabled?: boolean;
  onCancel: () => void;
  onSave: (proseText: string, alsoResync: boolean) => Promise<void>;
}

interface TurnProseEditorHandle {
  requestCancel: () => void;
}

const TurnProseEditor = React.memo(React.forwardRef<TurnProseEditorHandle, TurnProseEditorProps>(({
  initialProse,
  canResyncAftermath,
  disabled = false,
  resyncDisabled = false,
  onCancel,
  onSave,
}, ref) => {
  const [draft, setDraft] = useState(initialProse);
  const [saving, setSaving] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const requestCancel = () => {
    if (saving || disabled) return;
    if (draft !== initialProse) setConfirmCancel(true);
    else onCancel();
  };

  useImperativeHandle(ref, () => ({ requestCancel }));

  const handleSave = async (alsoResync: boolean) => {
    if (saving || disabled) return;
    setSaving(true);
    try {
      await onSave(draft, alsoResync);
      onCancel();
    } catch {
      // 保留编辑器内容与打开状态，具体错误已由外层统一通知
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-3">
      <textarea
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            requestCancel();
            return;
          }
          if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
            e.preventDefault();
            void handleSave(false);
          }
        }}
        rows={16}
        disabled={saving}
        className="df-input w-full p-4 text-[15.5px] leading-8"
        style={{ fontFamily: 'var(--font-serif)' }}
      />
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]" style={{ color: 'var(--text-muted)' }}>
        <span>Ctrl+S 保存 · Esc 取消</span>
        <div className="flex justify-end gap-2 text-xs">
        <button
          type="button"
          disabled={saving}
          onClick={requestCancel}
          className="df-btn-ghost h-8 px-3"
        >
          取消
        </button>
        <button
          type="button"
          disabled={saving || disabled}
          onClick={() => void handleSave(false)}
          className="df-btn h-8 px-3.5 font-medium"
          style={{ color: 'var(--accent-primary)' }}
        >
          {saving ? '保存中…' : '仅保存正文'}
        </button>
        {canResyncAftermath && (
          <button
            type="button"
            disabled={saving || disabled || resyncDisabled}
            onClick={() => void handleSave(true)}
            className="df-btn-primary h-8 px-4"
            title="保存润色后的正文，并立即按新正文重同步本回场记与本回记忆"
          >
            {saving ? '保存中…' : '保存并重抽场记'}
          </button>
        )}
        </div>
      </div>
      <ConfirmDialog
        open={confirmCancel}
        title="放弃未保存的正文修改？"
        description="当前润色内容尚未保存，退出后将丢失这些修改。"
        confirmText="放弃修改"
        tone="danger"
        onClose={() => setConfirmCancel(false)}
        onConfirm={() => {
          setConfirmCancel(false);
          onCancel();
        }}
      />
    </div>
  );
}));

export interface TurnCardProps {
  saveId: string;
  turn: TurnRecord;
  events: StoredDomainEvent[];
  isDegradedMemory: boolean;
  worldPackMeta: WorldPackMeta;
  mergedDisplayRules: TextTransformRule[];
  widgetSnapshot: DreamForgeWidgetSnapshot;
  widgetHostActions: WidgetHostActions;
  attachments?: TurnAttachmentRecord[];
  colorMode: UiColorMode;
  quoteHighlight?: boolean;
  streaming: boolean;
  aftermathLocked?: boolean;
  isResyncing: boolean;
  isRepairing: boolean;
  flash?: boolean;
  bookmarked?: boolean;
  totalTurns?: number;
  worldPackOpenings?: WorldPackOpening[];
  worldPackScenarios?: WorldPackScenario[];
  activeOpeningId?: string;
  switchingOpening?: boolean;
  onSwitchOpening?: (openingId: string) => void;
  onToggleBookmark?: (turnId: string) => void;
  onDeleteTurn: (turn: TurnRecord) => void;
  onResyncAftermath: (turnId: string) => Promise<void>;
  onRegenerateTurn: (turn: TurnRecord) => void;
  onForkTurn: (turnId: string, saveTitle: string) => Promise<void>;
  onSaveProseEdit: (
    saveId: string,
    turnId: string,
    proseText: string,
    alsoResync: boolean,
  ) => Promise<void>;
  onRepairTurn: (turnId: string) => Promise<void>;
  onWriteDirectorNote?: (note: string) => void;
  onToggleEvent: (eventId: string, enabled: boolean) => Promise<void>;
  onQuickInspect: (
    turnId: string,
    turnIndex: number,
    initialTab?: 'trace' | 'entities' | 'memories' | 'prompt',
  ) => void;
}

export const TurnCard: React.FC<TurnCardProps> = React.memo(({
  saveId,
  turn,
  events,
  isDegradedMemory,
  worldPackMeta,
  mergedDisplayRules,
  widgetSnapshot,
  widgetHostActions,
  attachments = [],
  colorMode,
  quoteHighlight = true,
  streaming,
  aftermathLocked = false,
  isResyncing,
  isRepairing,
  flash = false,
  bookmarked = false,
  totalTurns,
  worldPackOpenings,
  worldPackScenarios,
  activeOpeningId,
  switchingOpening = false,
  onSwitchOpening,
  onToggleBookmark,
  onDeleteTurn,
  onResyncAftermath,
  onRegenerateTurn,
  onForkTurn,
  onSaveProseEdit,
  onRepairTurn,
  onWriteDirectorNote,
  onToggleEvent,
  onQuickInspect,
}) => {
  const [directorExpanded, setDirectorExpanded] = useState(false);
  const [eventsExpanded, setEventsExpanded] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [openingMenuOpen, setOpeningMenuOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [revealedBadgeKeys, setRevealedBadgeKeys] = useState<Set<string>>(() => new Set());
  const [regenerateConfirm, setRegenerateConfirm] = useState(false);
  const [forkDialog, setForkDialog] = useState(false);
  const [forkTitle, setForkTitle] = useState('');
  const proseEditorRef = useRef<TurnProseEditorHandle>(null);
  const openingMenuTriggerRef = useRef<HTMLButtonElement>(null);
  const moreMenuTriggerRef = useRef<HTMLButtonElement>(null);
  const openingMenuRef = useRef<HTMLDivElement>(null);
  const moreMenuRef = useRef<HTMLDivElement>(null);
  const [openingMenuPos, setOpeningMenuPos] = useState({ top: 0, left: 0 });
  const [moreMenuPos, setMoreMenuPos] = useState({ top: 0, left: 0 });

  useEscapeKey(() => {
    setMoreMenuOpen(false);
    setOpeningMenuOpen(false);
  }, moreMenuOpen || openingMenuOpen);

  useLayoutEffect(() => {
    if (!openingMenuOpen && !moreMenuOpen) return;
    const positionMenus = () => {
      const place = (menu: HTMLDivElement | null, trigger: HTMLButtonElement | null, align: 'left' | 'right') => {
        if (!menu || !trigger) return null;
        const rect = trigger.getBoundingClientRect();
        const menuRect = menu.getBoundingClientRect();
        const left = align === 'right' ? rect.right - menuRect.width : rect.left;
        const below = rect.bottom + 6;
        const top = below + menuRect.height > window.innerHeight - 8 && rect.top - menuRect.height - 6 >= 8
          ? rect.top - menuRect.height - 6
          : Math.min(below, window.innerHeight - menuRect.height - 8);
        return {
          top: Math.max(8, top),
          left: Math.max(8, Math.min(left, window.innerWidth - menuRect.width - 8)),
        };
      };
      if (openingMenuOpen) {
        const pos = place(openingMenuRef.current, openingMenuTriggerRef.current, 'left');
        if (pos) setOpeningMenuPos(pos);
      }
      if (moreMenuOpen) {
        const pos = place(moreMenuRef.current, moreMenuTriggerRef.current, 'right');
        if (pos) setMoreMenuPos(pos);
      }
    };
    positionMenus();
    window.addEventListener('resize', positionMenus);
    window.addEventListener('scroll', positionMenus, true);
    return () => {
      window.removeEventListener('resize', positionMenus);
      window.removeEventListener('scroll', positionMenus, true);
    };
  }, [openingMenuOpen, moreMenuOpen, worldPackOpenings, directorExpanded]);

  const canSwitchOpening =
    turn.turnIndex === 0 &&
    totalTurns === 0 &&
    Boolean(worldPackOpenings && worldPackOpenings.length > 1) &&
    Boolean(onSwitchOpening);
  const currentOpeningIdx = canSwitchOpening
    ? Math.max(
        0,
        worldPackOpenings!.findIndex((o) => o.id === activeOpeningId),
      )
    : 0;
  const currentOpening = canSwitchOpening ? worldPackOpenings![currentOpeningIdx] : null;
  const openingMenuGroups =
    worldPackScenarios && worldPackScenarios.length > 1 && worldPackOpenings
      ? worldPackScenarios.map((sc) => ({
          scenario: sc,
          openings: worldPackOpenings.filter((op) => op.scenarioId === sc.id),
        }))
      : [{ scenario: null as null | WorldPackScenario, openings: worldPackOpenings || [] }];
  const isLatestTurn = turn.turnIndex > 0 && totalTurns !== undefined && turn.turnIndex === totalTurns;

  const totalWriterIn =
    (turn.metrics.writerInputTokens || 0) +
    (turn.metrics.writerCacheReadTokens || 0) +
    (turn.metrics.writerCacheCreateTokens || 0);
  const cacheHitRate =
    totalWriterIn > 0 && turn.metrics.writerCacheReadTokens
      ? Math.round((turn.metrics.writerCacheReadTokens / totalWriterIn) * 100)
      : null;

  const eventLedgerItems = events.map((e) => ({
    ev: e,
    item: formatEventLedgerItem(e, worldPackMeta),
  }));
  const groupCounts = new Map<string, number>();
  let disabledEventsCount = 0;
  for (const { ev, item } of eventLedgerItems) {
    if (!ev.enabled) disabledEventsCount += 1;
    groupCounts.set(item.group, (groupCounts.get(item.group) || 0) + 1);
  }
  const eventGroupSummary = Array.from(groupCounts.entries())
    .map(([group, count]) => `${group} ${count}`)
    .join(' · ');

  const inspectTitleParts = [
    `设定 ${turn.metrics.activatedLoreCount ?? turn.activatedLoreIds.length}`,
    `记忆 ${turn.metrics.recalledMemoryCount ?? 0}`,
    turn.metrics.pass2FirstTokenMs ? `首字 ${(turn.metrics.pass2FirstTokenMs / 1000).toFixed(1)}s` : '',
    turn.metrics.pass0JevMs ? `路由 ${turn.metrics.pass0JevMs}ms` : '',
    cacheHitRate !== null ? `缓存 ${cacheHitRate}%` : '',
  ].filter(Boolean);

  return (
    <div
      data-turn-id={turn.id}
      data-turn-index={turn.turnIndex}
      className={`${isEditing || moreMenuOpen || openingMenuOpen ? '' : 'df-turn-card-cv'} space-y-3.5`}
    >
      {/* 用户行动独立气泡（右对齐，与 AI 正文卡完全分离） */}
      {turn.userInput && (
        <div className="df-fade-in flex justify-end">
          <div className="df-user-bubble max-w-[82%] px-4 py-3 sm:px-5 sm:py-3.5">
            <div
              className="whitespace-pre-wrap text-[14px] leading-relaxed"
              style={{ color: 'var(--text-main)' }}
            >
              {turn.userInput}
            </div>
          </div>
        </div>
      )}

      {/* AI 叙事独立正文卡片 */}
      <article
        className={`df-chapter-card ${flash ? 'df-turn-flash' : ''} df-fade-in group px-7 py-8 sm:px-12 sm:py-11`}
      >
        {/* 回合抬头：无厚重分割线，操作按钮静默隐退、悬停显现 */}
      <div
        className="mb-7 flex flex-wrap items-center justify-between gap-2 text-xs"
        style={{ color: 'var(--text-muted)' }}
      >
        <div className="flex items-center gap-2.5">
          <span
            className="text-[13.5px] font-semibold tracking-[0.16em]"
            style={{ color: 'var(--accent-primary)', fontFamily: 'var(--font-serif)' }}
          >
            {turn.turnIndex === 0
              ? '序幕'
              : `第 ${turn.turnIndex} 回`}
          </span>

          {canSwitchOpening && worldPackOpenings && currentOpening && (
            <div className="relative">
              <div
                className="df-pill h-6 gap-0.5 px-1.5 text-[11px]"
                style={{ background: 'var(--accent-primary-soft)' }}
                title="开局前可原地切换其他开场白"
              >
                <button
                  type="button"
                  disabled={streaming || switchingOpening}
                  onClick={() => {
                    const prevIdx =
                      (currentOpeningIdx - 1 + worldPackOpenings.length) % worldPackOpenings.length;
                    onSwitchOpening?.(worldPackOpenings[prevIdx].id);
                  }}
                  className="inline-flex h-4 w-4 items-center justify-center rounded-full transition-opacity disabled:opacity-40"
                  style={{ color: 'var(--accent-primary)' }}
                  title="上一条开场白"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </button>
                <button
                  ref={openingMenuTriggerRef}
                  type="button"
                  disabled={streaming || switchingOpening}
                  onClick={() => setOpeningMenuOpen((v) => !v)}
                  className="inline-flex max-w-[170px] items-center gap-1 px-1 text-[10.5px] font-medium disabled:opacity-50"
                  style={{ color: 'var(--accent-primary)' }}
                  title="点击选择开场白"
                  aria-haspopup="menu"
                  aria-expanded={openingMenuOpen}
                >
                  <span className="df-tabular font-mono">
                    {currentOpeningIdx + 1}/{worldPackOpenings.length}
                  </span>
                  <span className="truncate">· {currentOpening.title}</span>
                </button>
                <button
                  type="button"
                  disabled={streaming || switchingOpening}
                  onClick={() => {
                    const nextIdx = (currentOpeningIdx + 1) % worldPackOpenings.length;
                    onSwitchOpening?.(worldPackOpenings[nextIdx].id);
                  }}
                  className="inline-flex h-4 w-4 items-center justify-center rounded-full transition-opacity disabled:opacity-40"
                  style={{ color: 'var(--accent-primary)' }}
                  title="下一条开场白"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
              {openingMenuOpen && createPortal(
                <>
                  <div className="fixed inset-0 z-[80]" onClick={() => setOpeningMenuOpen(false)} />
                  <div
                    ref={openingMenuRef}
                    role="menu"
                    className="df-popover df-popover-in fixed z-[81] max-h-[min(50vh,320px)] w-72 space-y-1 overflow-y-auto p-1.5 text-xs"
                    style={openingMenuPos}
                  >
                    {openingMenuGroups.map((group) => (
                      <React.Fragment key={group.scenario?.id || 'flat'}>
                        {group.scenario && (
                          <div
                            className="px-2.5 pb-0.5 pt-2 text-[10px] font-semibold"
                            style={{ color: 'var(--text-muted)' }}
                          >
                            {group.scenario.title}
                          </div>
                        )}
                        {group.openings.map((op) => {
                      const idx = worldPackOpenings!.findIndex((item) => item.id === op.id);
                      const activeOp = op.id === currentOpening.id;
                      return (
                        <button
                          key={op.id}
                          type="button"
                          onClick={() => {
                            setOpeningMenuOpen(false);
                            if (!activeOp) onSwitchOpening?.(op.id);
                          }}
                          className="w-full rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-[var(--bg-hover)]"
                          style={{
                            background: activeOp ? 'var(--accent-primary-soft)' : 'transparent',
                            color: activeOp ? 'var(--accent-primary)' : 'var(--text-main)',
                          }}
                        >
                          <div className="font-medium">
                            {idx + 1}. {op.title}
                          </div>
                          {op.description && (
                            <div className="mt-0.5 line-clamp-1 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                              {interpolateProtagonistPlaceholders(
                                op.description,
                                widgetSnapshot.state.protagonist.name || worldPackMeta.protagonistName || '主角',
                              )}
                            </div>
                          )}
                        </button>
                      );
                        })}
                      </React.Fragment>
                    ))}
                  </div>
                </>,
                document.body,
              )}
            </div>
          )}

          {turn.aftermathStatus === 'failed' && (
            <div className="inline-flex items-center gap-1.5">
              <span
                className="df-pill h-6 gap-1 px-2 text-[10.5px]"
                style={{
                  background: 'var(--accent-danger-soft, rgba(220,38,38,0.12))',
                  color: 'var(--accent-danger)',
                }}
                title="本回后台场记上次写入失败，可立即重抽补同步"
              >
                <AlertTriangle className="h-3 w-3" />
                场记待补抽
              </span>
              {turn.turnIndex > 0 && (
                <button
                  type="button"
                  disabled={isResyncing || streaming || aftermathLocked}
                  onClick={() => void onResyncAftermath(turn.id)}
                  className="inline-flex h-6 items-center gap-1 rounded-full px-2 text-[10.5px] font-medium transition-opacity disabled:opacity-45"
                  style={{
                    background: 'var(--accent-danger)',
                    color: '#fff',
                  }}
                >
                  {isResyncing ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Clapperboard className="h-3 w-3" />
                  )}
                  <span>{isResyncing ? '重抽中…' : '立即重抽场记'}</span>
                </button>
              )}
            </div>
          )}
        </div>

        <div
          className={`flex flex-wrap items-center gap-0.5 transition-opacity duration-150 ${
            moreMenuOpen || isEditing || directorExpanded
              ? 'opacity-100'
              : 'opacity-60 group-hover:opacity-100'
          }`}
        >
          {onToggleBookmark && (
            <button
              type="button"
              disabled={streaming}
              onClick={() => onToggleBookmark(turn.id)}
              className="df-btn-ghost h-7 w-7"
              style={bookmarked ? { color: 'var(--accent-primary)' } : undefined}
              title={bookmarked ? '取消收藏' : '收藏本回'}
              aria-label={bookmarked ? '取消收藏' : '收藏本回'}
              aria-pressed={bookmarked}
            >
              <Star className={`h-3.5 w-3.5 ${bookmarked ? 'fill-current' : ''}`} />
            </button>
          )}
          <button
            type="button"
            disabled={streaming}
            onClick={() => {
              if (isEditing) proseEditorRef.current?.requestCancel();
              else setIsEditing(true);
            }}
            className="df-btn-ghost h-7 w-7 disabled:opacity-40"
            style={
              isEditing
                ? { color: 'var(--accent-primary)', background: 'var(--accent-primary-soft)' }
                : undefined
            }
            title={isEditing ? '退出润色' : '润色正文'}
            aria-label={isEditing ? '退出润色' : '润色正文'}
            aria-pressed={isEditing}
          >
            {isEditing ? <X className="h-3.5 w-3.5" /> : <Edit3 className="h-3.5 w-3.5" />}
          </button>
          {isLatestTurn && (
            <button
              type="button"
              disabled={streaming || isResyncing || aftermathLocked}
              onClick={() => setRegenerateConfirm(true)}
              className="df-btn-ghost h-7 w-7 sm:ml-2"
              title="重新生成（按本回原输入直接重新生成，失败或中止时保留旧正文）"
              aria-label="重新生成"
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
          )}
          <div className="relative">
            <button
              ref={moreMenuTriggerRef}
              type="button"
              onClick={() => setMoreMenuOpen((v) => !v)}
              className="df-btn-ghost h-7 w-7"
              style={
                moreMenuOpen
                  ? { color: 'var(--accent-primary)', background: 'var(--accent-primary-soft)' }
                  : undefined
              }
              title="更多操作（分镜、重抽场记、分叉、回滚）"
              aria-label="更多操作"
              aria-expanded={moreMenuOpen}
              aria-haspopup="menu"
            >
              {isResyncing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <MoreHorizontal className="h-3.5 w-3.5" />
              )}
            </button>
            {moreMenuOpen && createPortal(
              <>
                <div className="fixed inset-0 z-[80]" onClick={() => setMoreMenuOpen(false)} />
                <div
                  ref={moreMenuRef}
                  role="menu"
                  className="df-popover df-popover-in fixed z-[81] max-h-[min(60vh,360px)] w-52 space-y-0.5 overflow-y-auto p-1.5 text-xs"
                  style={moreMenuPos}
                >
                  {turn.directorSheet && turn.directorSheet.generatedBy === 'deep_director' && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setDirectorExpanded((v) => !v);
                        setMoreMenuOpen(false);
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-[var(--bg-hover)]"
                      style={{ color: directorExpanded ? 'var(--accent-primary)' : 'var(--text-main)' }}
                    >
                      <Compass className="h-3.5 w-3.5 shrink-0" />
                      <span>{directorExpanded ? '收起剧情导演分镜' : '查看剧情导演分镜'}</span>
                    </button>
                  )}
                  {turn.turnIndex > 0 && (
                    <button
                      type="button"
                      role="menuitem"
                      disabled={isResyncing || streaming || aftermathLocked}
                      onClick={() => {
                        setMoreMenuOpen(false);
                        void onResyncAftermath(turn.id);
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-40"
                      style={{ color: 'var(--text-main)' }}
                    >
                      {isResyncing ? (
                        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                      ) : (
                        <Clapperboard className="h-3.5 w-3.5 shrink-0" />
                      )}
                      <span>{isResyncing ? '场记同步中…' : '重抽本回场记'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    role="menuitem"
                    disabled={streaming || isResyncing}
                    onClick={() => {
                      setMoreMenuOpen(false);
                      setForkTitle(`${widgetSnapshot.saveTitle || '存档'} · 平行线@第${turn.turnIndex}回`);
                      setForkDialog(true);
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-40"
                    style={{ color: 'var(--text-main)' }}
                  >
                    <GitBranch className="h-3.5 w-3.5 shrink-0" />
                    <span>从此处分叉平行存档</span>
                  </button>
                  {turn.turnIndex > 0 && (
                    <>
                      <div className="my-1 h-px" style={{ background: 'var(--border-subtle)' }} />
                      <button
                        type="button"
                        role="menuitem"
                        disabled={streaming || isResyncing}
                        onClick={() => {
                          setMoreMenuOpen(false);
                          onDeleteTurn(turn);
                        }}
                        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-[var(--accent-danger-soft)] disabled:opacity-40"
                        style={{ color: 'var(--accent-danger)' }}
                      >
                        <Undo2 className="h-3.5 w-3.5 shrink-0" />
                        <span>{isLatestTurn ? '回滚本回' : '回滚此回及后续'}</span>
                      </button>
                    </>
                  )}
                </div>
              </>,
              document.body,
            )}
          </div>
        </div>
      </div>

      {/* 作品微件只读轻徽章条（不混入 proseText、FTS、L1 与导出） */}
      {turn.actionIntent?.extensionBadges && turn.actionIntent.extensionBadges.length > 0 && (
        <div
          className="mb-5 flex flex-wrap items-center gap-1.5"
          data-turn-extension-badges={turn.id}
        >
          {turn.actionIntent.extensionBadges.slice(0, 6).map((b, idx) => {
            const badgeKey = `${b.extensionId}_${idx}`;
            const hiddenBadge = Boolean(b.spoiler && !revealedBadgeKeys.has(badgeKey));
            const toneStyle =
              b.tone === 'success'
                ? { background: 'var(--accent-secondary-soft)', color: 'var(--accent-secondary)' }
                : b.tone === 'warn'
                  ? { background: 'rgba(245, 158, 11, 0.14)', color: '#d97706' }
                  : b.tone === 'danger'
                    ? { background: 'var(--accent-danger-soft)', color: 'var(--accent-danger)' }
                    : { background: 'var(--bg-elevated)', color: 'var(--text-secondary)' };
            return (
              <span
                key={`${b.extensionId}_${idx}`}
                className="df-pill h-6 max-w-full px-2.5 text-[11px] font-medium"
                style={toneStyle}
                title={hiddenBadge ? '点击揭晓盲盒附注' : b.source === 'application_plugin' ? '来自应用插件' : '来自作品微件'}
              >
                <button
                  type="button"
                  disabled={!b.spoiler}
                  onClick={() => {
                    if (!b.spoiler) return;
                    setRevealedBadgeKeys((prev) => new Set(prev).add(badgeKey));
                  }}
                  className="truncate text-left disabled:cursor-default"
                >
                  {hiddenBadge ? '盲盒附注 · 点击揭晓' : b.text}
                </button>
              </span>
            );
          })}
        </div>
      )}

      {/* 可展开的剧情导演分镜 */}
      {directorExpanded && turn.directorSheet && (
        <div
          className="df-surface mb-7 p-4 text-xs leading-relaxed"
          style={{ color: 'var(--text-secondary)' }}
        >
          <div className="font-semibold" style={{ color: 'var(--accent-primary)' }}>
            剧情导演分镜 · {turn.directorSheet.sceneSummary}
          </div>
          <ul className="mt-2 list-disc space-y-1 pl-4">
            {turn.directorSheet.beats.map((b) => (
              <li key={b.act}>
                <strong>第{b.act}幕</strong>：{b.goal}（转折：{b.tensionOrTwist}）
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* 场记降级或缺失记忆显性告警 */}
      {turn.turnIndex > 0 && isDegradedMemory && (
        <div
          className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-2.5 text-xs"
          style={{
            background: 'rgba(245, 158, 11, 0.12)',
            borderColor: '#f59e0b',
            color: '#f59e0b',
          }}
        >
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>本回场记曾降级或缺失记忆，建议重抽以保千轮长程记忆准确。</span>
          </div>
          <button
            type="button"
            onClick={() => void onResyncAftermath(turn.id)}
            disabled={isResyncing || streaming || aftermathLocked}
            className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-white disabled:opacity-50"
            style={{ background: '#d97706' }}
          >
            {isResyncing ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <Clapperboard className="h-3 w-3" />
            )}
            <span>{isResyncing ? '重抽中…' : '立即重抽场记'}</span>
          </button>
        </div>
      )}

      {/* 成文质检告警与一键精修 */}
      {turn.guardrailAlerts.length > 0 && (
        <div
          className="mb-6 flex items-center justify-between gap-3 rounded-xl px-4 py-2.5 text-xs"
          style={{
            background: 'var(--accent-danger-soft)',
            color: 'var(--accent-danger)',
          }}
        >
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>
              成文质检提示：
              {turn.guardrailAlerts
                .map((a) => `${a.label}(${Math.round(a.score * 100)}%)`)
                .join('、')}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {onWriteDirectorNote && (
              <button type="button" onClick={() => onWriteDirectorNote(`下回合纠偏：${turn.guardrailAlerts.map((a) => a.label).join('、')}不得复发；保持信息差与人物动机一致。`)} className="df-btn h-7 px-2.5 text-[11px]">
                写入下回合纠偏
              </button>
            )}
            <button
              type="button"
              onClick={() => void onRepairTurn(turn.id)}
              disabled={isRepairing || streaming}
              className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-white disabled:opacity-50"
              style={{ background: 'var(--accent-danger)' }}
            >
              <Wrench className="h-3 w-3" />
              <span>{isRepairing ? '精修中…' : '一键精修'}</span>
            </button>
          </div>
        </div>
      )}

      {/* 主笔思维链（无框书页眉批风格，默认折叠，绝不入下文上下文） */}
      {!isEditing && turn.thinkingText && (
        <ThinkingBlock
          text={turn.thinkingText}
          durationMs={turn.thinkingMs}
          variant="main"
          className="mb-6"
        />
      )}

      {/* 正文渲染或润色编辑器 */}
      {isEditing ? (
        <TurnProseEditor
          ref={proseEditorRef}
          key={`${saveId}:${turn.id}:${turn.proseVersion}`}
          initialProse={turn.proseText}
          canResyncAftermath={turn.turnIndex > 0}
          disabled={streaming}
          resyncDisabled={aftermathLocked}
          onCancel={() => setIsEditing(false)}
          onSave={(draftText, alsoResync) => onSaveProseEdit(saveId, turn.id, draftText, alsoResync)}
        />
      ) : (
        <ProseRenderer
          prose={turn.proseText}
          explicitSkills={worldPackMeta.explicitSkills}
          textRules={mergedDisplayRules}
          uiExtensions={worldPackMeta.uiExtensions}
          widgetSnapshotBase={widgetSnapshot}
          widgetHostActions={widgetHostActions}
          turnId={turn.id}
          colorMode={colorMode}
          quoteHighlight={quoteHighlight}
        />
      )}

      {/* 回合尾注：极简书页行 + 默认折叠的轻账簿状态变更 */}
      {turn.turnIndex > 0 && (
        <div
          className="mt-8 border-t pt-3.5 text-[11px]"
          style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
        >
          <div className="flex flex-nowrap items-center justify-between gap-2">
            <div className="flex min-w-0 flex-1 items-center gap-x-2 overflow-hidden">
              <span className="df-tabular inline-flex shrink-0 items-center gap-1.5 text-[11px]">
                {turn.metrics.directorMode === 'deep' && (
                  <>
                    <Compass className="h-3 w-3 shrink-0" style={{ color: 'var(--accent-primary)' }} />
                    <button type="button" onClick={() => setDirectorExpanded((value) => !value)} className="inline-flex items-center gap-1 hover:underline" style={{ color: 'var(--accent-primary)' }}>
                      <span>剧情导演 ·</span>
                    </button>
                  </>
                )}
                {turn.metrics.proseChars ? `${turn.metrics.proseChars.toLocaleString()} 字` : ''}
              </span>

              {events.length > 0 && (
                <>
                  {turn.metrics.proseChars ? <span className="shrink-0 opacity-35">·</span> : null}
                  <button
                    type="button"
                    onClick={() => setEventsExpanded((v) => !v)}
                    aria-expanded={eventsExpanded}
                    className="inline-flex min-w-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-left text-[11px] transition-colors hover:bg-[var(--bg-elevated)]"
                    style={{
                      color: eventsExpanded ? 'var(--accent-primary)' : 'var(--text-secondary)',
                    }}
                    title={eventsExpanded ? '收起本回状态变更' : '展开本回状态变更（支持逐条撤销或恢复）'}
                  >
                    {eventsExpanded ? (
                      <ChevronDown className="h-3 w-3 shrink-0" />
                    ) : (
                      <ChevronRight className="h-3 w-3 shrink-0" />
                    )}
                    <span className="shrink-0 font-medium">本回变更 {events.length} 项</span>
                    <span
                      className="hidden truncate text-[10.5px] opacity-75 sm:inline"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      （{eventGroupSummary}
                      {disabledEventsCount > 0 ? ` · 已撤销 ${disabledEventsCount}` : ''}）
                    </span>
                  </button>
                </>
              )}
            </div>

            <button
              type="button"
              onClick={() => onQuickInspect(turn.id, turn.turnIndex)}
              className="df-btn-ghost h-6 shrink-0 gap-1 px-2 text-[11px] opacity-75 transition-opacity hover:opacity-100"
              style={{ color: 'var(--text-muted)' }}
              title={`查看本回提示词与路由透视（${inspectTitleParts.join(' · ')}）`}
            >
              <Activity className="h-3 w-3 shrink-0" />
              <span>透视</span>
            </button>
          </div>

          {eventsExpanded && events.length > 0 && (
            <div
              className="df-fade-in mt-2.5 ml-1 space-y-1.5 border-l-2 pl-3.5"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              {eventLedgerItems.map(({ ev, item }) => (
                <div
                  key={ev.id}
                  className="flex items-baseline justify-between gap-2.5 text-[11.5px] leading-relaxed"
                >
                  <div
                    className={`flex min-w-0 flex-1 items-baseline gap-2 ${
                      ev.enabled ? '' : 'line-through opacity-40'
                    }`}
                  >
                    <span
                      className="shrink-0 font-mono text-[10px] font-medium"
                      style={{ color: 'var(--accent-primary)', minWidth: '2.1rem' }}
                    >
                      {item.tag}
                    </span>
                    <span className="min-w-0 break-words" style={{ color: 'var(--text-secondary)' }}>
                      {item.detail}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void onToggleEvent(ev.id, !ev.enabled)}
                    className="df-btn-ghost h-5 shrink-0 px-1.5 text-[10px] opacity-65 hover:opacity-100"
                    style={{ color: ev.enabled ? 'var(--text-muted)' : 'var(--accent-primary)' }}
                    title={ev.enabled ? '撤销改动' : '恢复此条状态变动'}
                  >
                    {ev.enabled ? '撤销' : '恢复'}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
      <TurnPluginFooter
        saveId={saveId}
        turnId={turn.id}
        turnIndex={turn.turnIndex}
        proseVersion={turn.proseVersion}
        attachments={attachments}
      />
      </article>
      <ConfirmDialog
        open={regenerateConfirm}
        title="重新生成本回正文？"
        description="将按本回原始输入重新推演。生成失败或中止时会保留当前正文。"
        confirmText="确认重新生成"
        onClose={() => setRegenerateConfirm(false)}
        onConfirm={() => {
          setRegenerateConfirm(false);
          onRegenerateTurn(turn);
        }}
      />
      <PromptDialog
        open={forkDialog}
        title="分叉为独立存档"
        label="新存档名称"
        defaultValue={forkTitle}
        onClose={() => setForkDialog(false)}
        onConfirm={(value) => {
          if (!value.trim()) return;
          void onForkTurn(turn.id, value.trim());
          setForkDialog(false);
        }}
      />
    </div>
  );
});
