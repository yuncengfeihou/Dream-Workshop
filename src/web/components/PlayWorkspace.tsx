import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowDown,
  ChevronUp,
  Download,
  GitBranch,
  Plus,
  RefreshCw,
  Undo2,
  X,
} from 'lucide-react';
import type { ResolvedTerminology, ResolvedUiTheme } from '../../shared/themes.js';
import type { AftermathWatchPhase } from '../aftermath-watcher.js';
import type {
  ActionExtensionBadge,
  ActionExtensionContextItem,
  ActionIntent,
  BookmarkListEntry,
  DirectorMode,
  DomainEventPayload,
  DreamForgeStageTurnPayloadPatch,
  DreamForgeTriggerSkillOptions,
  LiveWorldState,
  PipelineNotice,
  ProseSearchHit,
  StoredDomainEvent,
  TextTransformRule,
  TurnRecord,
  TurnTraceStep,
  UiColorMode,
} from '../../shared/types.js';
import type { UiAmbienceSettings, UiScrollMode } from '../../shared/ui-state.js';
import { buildWidgetSnapshot } from '../../shared/widget-sdk.js';
import { api, type PromoteEntityPayload, type SaveDetailPayload } from '../api.js';
import {
  applyPersistentDirectorPrefs,
  buildWidgetDirectIntent,
  buildWidgetSkillIntent,
  type TurnSubmitSource,
} from '../draft-submit.js';
import { getUiStateCache } from '../uiState.js';
import { resolveHeadContext, selectStreamBaselineTurnId } from '../turn-selection.js';
import {
  ActionDock,
  type ExternalActionDraft,
  type StagedWidgetTurnPayload,
} from './ActionDock.js';
import { AmbientBackdrop } from './AmbientBackdrop.js';
import { CopilotDrawer } from './CopilotDrawer.js';
import { ConfirmDialog, useEscapeKey } from './DialogModal.js';
import type { WorkspaceId } from './NavRail.js';
import { BookmarkPanel, SearchPanel } from './PlayAuxPanels.js';
import { ProseRenderer } from './ProseRenderer.js';
import { SandboxDrawer } from './SandboxDrawer.js';
import { formatEventBadge } from '../domainLabels.js';
import type { WidgetHostActions } from './SandboxWidgetFrame.js';
import { ThinkingBlock } from './ThinkingBlock.js';
import { TurnCard } from './TurnCard.js';
import {
  type LiveContextInfo,
  type LiveUsageInfo,
} from './TurnTelemetryBar.js';
import { TurnTracePanel } from './TurnTracePanel.js';

const EMPTY_EVENTS: StoredDomainEvent[] = [];

export type PlaySidePanel = 'toc' | 'bookmarks' | 'search' | null;

interface Props {
  activeSave: SaveDetailPayload;
  active: boolean;
  bookmarks: BookmarkListEntry[];
  bookmarkedTurnIds: Set<string>;
  onToggleBookmark: (turnId: string) => void;
  onUpdateBookmark: (
    bookmarkId: string,
    patch: { note?: string | null; tags?: string[] },
  ) => Promise<void>;
  onDeleteBookmark: (bookmarkId: string) => Promise<void>;
  onOpenBookmark: (bookmark: BookmarkListEntry) => void;
  onOpenSearchHit: (hit: ProseSearchHit) => void;
  resolvedTheme: ResolvedUiTheme;
  drawerOpen: boolean;
  isCompactViewport?: boolean;
  isMobile?: boolean;
  onCloseDrawer?: () => void;
  copilotOpen: boolean;
  onToggleCopilot: (next?: boolean) => void;
  sidePanel: PlaySidePanel;
  onSidePanelChange: (panel: PlaySidePanel) => void;
  streaming: boolean;
  aftermathPending?: boolean;
  aftermathLocked?: boolean;
  aftermathPhase?: AftermathWatchPhase;
  aftermathStage?: string;
  aftermathElapsedSec?: number;
  onRecheckAftermath?: () => void;
  clearStagedNonce?: number;
  stageMessage: string;
  traceSteps: TurnTraceStep[];
  streamingUserInput: string;
  streamingThinking: string;
  streamingThinkingStartedAt: number | null;
  streamingProse: string;
  streamingStartedAt: number | null;
  liveContext: LiveContextInfo | null;
  liveUsage: LiveUsageInfo | null;
  directorMode: DirectorMode;
  onDirectorModeChange: (mode: DirectorMode) => void;
  resyncingTurnId: string | null;
  repairingTurnId: string | null;
  switchingOpening: boolean;
  onSwitchOpening: (openingId: string) => Promise<void>;
  onOpenNewSave: (worldPackId?: string) => void;
  mergedDisplayRules: TextTransformRule[];
  terminology: ResolvedTerminology;
  colorMode: UiColorMode;
  onSubmitTurn: (
    intent: ActionIntent,
    options?: { source: Exclude<TurnSubmitSource, 'regenerate'>; clearDraft?: boolean },
  ) => Promise<{ ok: boolean; error?: string }>;
  onAbortTurn?: () => void;
  onRegenerateTurn: (turn: TurnRecord) => void;
  onDeleteTurn: (turn: TurnRecord) => Promise<void>;
  onSaveProseEdit: (
    saveId: string,
    turnId: string,
    proseText: string,
    alsoResync: boolean,
  ) => Promise<void>;
  onResyncAftermath: (turnId: string) => Promise<void>;
  onToggleEvent: (eventId: string, enabled: boolean) => Promise<void>;
  onManualInstruction: (instruction: string) => Promise<void>;
  onApplyStateEvents?: (events: DomainEventPayload[]) => Promise<void>;
  onWidgetEmitStateEvents?: (
    events: DomainEventPayload[],
  ) => Promise<{ ok: boolean; error?: string; state?: LiveWorldState }>;
  onPromoteEntity?: (payload: PromoteEntityPayload) => Promise<void>;
  onRepairTurn: (turnId: string) => Promise<void>;
  onForkTurn: (turnId: string, saveTitle: string) => Promise<void>;
  onRevisionConflict?: () => void;
  hasUnsentDraft?: boolean;
  onQuickInspect: (
    turnId: string,
    turnIndex: number,
    initialTab?: 'trace' | 'entities' | 'memories' | 'prompt',
  ) => void;
  onFullInspect: (turnId: string) => void;
  onQuickResolveLoop: (loopId: string) => Promise<void>;
  onJumpWorkspace: (ws: WorkspaceId) => void;
  onNotice?: (notice: PipelineNotice) => void;
  loadingOlderTurns: boolean;
  onLoadOlderTurns: (onBeforeCommit?: () => void) => Promise<void>;
  loadingNewerTurns: boolean;
  onLoadNewerTurns: () => Promise<void>;
  scrollTarget: {
    saveId: string;
    turnIndex: number;
    turnId?: string;
    offset: number;
    atBottom?: boolean;
    nonce: number;
  } | null;
  externalDraftOverride?: ExternalActionDraft | null;
  onReadingAnchorChange: (
    saveId: string,
    anchor: { turnIndex: number; turnId?: string; offset: number; atBottom?: boolean },
  ) => void;
  onJumpToTurn: (turnIndex: number) => void;
  draftSeed: { saveId: string; text: string; directorNote: string } | null;
  onDraftChange: (saveId: string, draft: { text: string; directorNote: string }) => void;
  onDraftClear: (saveId: string) => void;
  enterToSend: boolean;
  scrollMode: UiScrollMode;
  showActionOptions: boolean;
  onToggleActionOptions: (next: boolean) => void;
  ambience: UiAmbienceSettings;
  ambientUrl: string | null;
  immersiveChrome: boolean;
  mobileBottomNavVisible?: boolean;
}

export const PlayWorkspace: React.FC<Props> = React.memo(({
  activeSave,
  active,
  bookmarks,
  bookmarkedTurnIds,
  onToggleBookmark,
  onUpdateBookmark,
  onDeleteBookmark,
  onOpenBookmark,
  onOpenSearchHit,
  resolvedTheme,
  drawerOpen,
  isCompactViewport = false,
  isMobile = false,
  onCloseDrawer,
  copilotOpen,
  onToggleCopilot,
  sidePanel,
  onSidePanelChange,
  streaming,
  aftermathPending = false,
  aftermathLocked = aftermathPending,
  aftermathPhase = aftermathPending ? 'busy' : 'idle',
  aftermathStage = '',
  aftermathElapsedSec = 0,
  onRecheckAftermath,
  clearStagedNonce = 0,
  stageMessage,
  traceSteps,
  streamingUserInput,
  streamingThinking,
  streamingThinkingStartedAt,
  streamingProse,
  streamingStartedAt,
  liveContext,
  liveUsage,
  directorMode,
  onDirectorModeChange,
  resyncingTurnId,
  repairingTurnId,
  switchingOpening,
  onSwitchOpening,
  onOpenNewSave,
  mergedDisplayRules,
  terminology,
  colorMode,
  onSubmitTurn,
  onAbortTurn,
  onRegenerateTurn,
  onDeleteTurn,
  onSaveProseEdit,
  onResyncAftermath,
  onToggleEvent,
  onManualInstruction,
  onApplyStateEvents,
  onWidgetEmitStateEvents,
  onPromoteEntity,
  onRepairTurn,
  onForkTurn,
  onRevisionConflict,
  hasUnsentDraft = false,
  onQuickInspect,
  onFullInspect,
  onQuickResolveLoop,
  onJumpWorkspace,
  onNotice,
  loadingOlderTurns,
  onLoadOlderTurns,
  loadingNewerTurns,
  onLoadNewerTurns,
  scrollTarget,
  externalDraftOverride,
  onReadingAnchorChange,
  onJumpToTurn,
  draftSeed,
  onDraftChange,
  onDraftClear,
  enterToSend,
  scrollMode,
  showActionOptions,
  onToggleActionOptions,
  ambience,
  ambientUrl,
  immersiveChrome,
  mobileBottomNavVisible = false,
}) => {
  const [externalDraft, setExternalDraft] = useState<ExternalActionDraft | null>(null);
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);
  const [scrollIdleDim, setScrollIdleDim] = useState(false);
  const [newTurnReadyHint, setNewTurnReadyHint] = useState<{ turnIndex: number; turnId: string } | null>(null);

  useEscapeKey(() => {
    if (copilotOpen) onToggleCopilot(false);
    else if (sidePanel) onSidePanelChange(null);
    else if (drawerOpen) onCloseDrawer?.();
  }, active && Boolean(copilotOpen || sidePanel || drawerOpen));

  const draftNonceRef = useRef(0);
  const mainScrollRef = useRef<HTMLDivElement>(null);
  const readerBottomRef = useRef<HTMLDivElement>(null);
  const streamingCardRef = useRef<HTMLDivElement>(null);
  const isStickyBottomRef = useRef(true);
  const userScrolledDuringStreamRef = useRef(false);
  const wasStreamingRef = useRef(false);
  const lastTurnIdBeforeStreamRef = useRef<string | null>(null);
  const pendingScrollTimerRef = useRef<number | null>(null);
  const idleDimTimerRef = useRef<number | null>(null);
  const anchorRafRef = useRef<number | null>(null);
  const prevScrollTopRef = useRef(0);
  const firstTurnIdRef = useRef<string | null>(activeSave.turns[0]?.id ?? null);
  const prependAnchorRef = useRef<{
    prevFirstTurnId: string;
    scrollHeight: number;
    scrollTop: number;
    anchorTurnId: string;
    anchorViewportTop: number | null;
  } | null>(null);

  firstTurnIdRef.current = activeSave.turns[0]?.id ?? null;

  const [flashTurnId, setFlashTurnId] = useState<string | null>(null);
  const flashTimerRef = useRef<number | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<TurnRecord | null>(null);
  const [deletingTurn, setDeletingTurn] = useState(false);
  const [tocJump, setTocJump] = useState('');
  const readingAnchorTimerRef = useRef<number | null>(null);
  const scrollTargetRafRef = useRef<number | null>(null);

  useEffect(() => {
    if (!externalDraftOverride) return;
    setExternalDraft(externalDraftOverride);
  }, [externalDraftOverride]);

  const openSearchPanel = useCallback(() => {
    onSidePanelChange('search');
  }, [onSidePanelChange]);

  const flashTurn = useCallback((turnId: string) => {
    if (flashTimerRef.current !== null) window.clearTimeout(flashTimerRef.current);
    setFlashTurnId(turnId);
    flashTimerRef.current = window.setTimeout(() => {
      flashTimerRef.current = null;
      setFlashTurnId(null);
    }, 2600);
  }, []);

  useEffect(() => {
    setFlashTurnId(null);
    setNewTurnReadyHint(null);
  }, [activeSave.meta.id]);

  useEffect(() => {
    if (!active) return;
    const onKey = (ev: KeyboardEvent) => {
      if ((ev.ctrlKey || ev.metaKey) && ev.shiftKey && ev.key.toLowerCase() === 'f') {
        ev.preventDefault();
        openSearchPanel();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [active, openSearchPanel]);

  useEffect(() => {
    if (!active) return;
    const onKey = (ev: KeyboardEvent) => {
      if ((ev.ctrlKey || ev.metaKey) && ev.shiftKey && ev.key.toLowerCase() === 'b') {
        ev.preventDefault();
        onToggleCopilot();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [active, onToggleCopilot]);

  const handleCopilotFillNote = useCallback((note: string) => {
    draftNonceRef.current += 1;
    setExternalDraft({
      nonce: draftNonceRef.current,
      directorNote: note,
      appendDirectorNote: true,
      openNote: true,
      toast: '灵感助手已把建议填入导演纸条草稿（已有草稿自动换行追加）',
    });
  }, []);

  useEffect(() => {
    return () => {
      if (flashTimerRef.current !== null) window.clearTimeout(flashTimerRef.current);
      if (idleDimTimerRef.current !== null) window.clearTimeout(idleDimTimerRef.current);
    };
  }, []);

  const cancelAnchorRaf = useCallback(() => {
    if (anchorRafRef.current !== null) {
      window.cancelAnimationFrame(anchorRafRef.current);
      anchorRafRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      if (pendingScrollTimerRef.current !== null) {
        window.clearTimeout(pendingScrollTimerRef.current);
      }
      if (readingAnchorTimerRef.current !== null) {
        window.clearTimeout(readingAnchorTimerRef.current);
      }
      if (scrollTargetRafRef.current !== null) {
        window.cancelAnimationFrame(scrollTargetRafRef.current);
      }
      cancelAnchorRaf();
    };
  }, [cancelAnchorRaf]);

  const alignTurnCardTop = useCallback((turnId: string, smooth = true) => {
    const el = mainScrollRef.current;
    if (!el) return;
    const safeId = turnId.replace(/["\\]/g, '');
    const node = el.querySelector<HTMLElement>(`[data-turn-id="${safeId}"]`);
    if (!node) return;
    const delta = node.getBoundingClientRect().top - el.getBoundingClientRect().top - 16;
    if (Math.abs(delta) <= 1) return;
    el.scrollTo({
      top: Math.max(0, el.scrollTop + delta),
      behavior: smooth ? 'smooth' : 'auto',
    });
  }, []);

  const alignStreamingCardTop = useCallback((smooth = true) => {
    const el = mainScrollRef.current;
    const card = streamingCardRef.current;
    if (!el || !card) return;
    const delta = card.getBoundingClientRect().top - el.getBoundingClientRect().top - 16;
    if (Math.abs(delta) <= 1) return;
    el.scrollTo({
      top: Math.max(0, el.scrollTop + delta),
      behavior: smooth ? 'smooth' : 'auto',
    });
  }, []);

  const triggerLoadOlder = useCallback(() => {
    if (!activeSave.hasMoreBefore || loadingOlderTurns) return;
    const el = mainScrollRef.current;
    const prevFirstId = firstTurnIdRef.current;
    void onLoadOlderTurns(() => {
      if (!el || !prevFirstId) {
        prependAnchorRef.current = null;
        return;
      }
      const safeId = prevFirstId.replace(/["\\]/g, '');
      const anchorEl = el.querySelector<HTMLElement>(`[data-turn-id="${safeId}"]`);
      prependAnchorRef.current = {
        prevFirstTurnId: prevFirstId,
        scrollHeight: el.scrollHeight,
        scrollTop: el.scrollTop,
        anchorTurnId: prevFirstId,
        anchorViewportTop: anchorEl ? anchorEl.getBoundingClientRect().top : null,
      };
    });
  }, [activeSave.hasMoreBefore, loadingOlderTurns, onLoadOlderTurns]);

  useLayoutEffect(() => {
    const anchor = prependAnchorRef.current;
    const el = mainScrollRef.current;
    if (!anchor || !el) return;
    const curFirstId = activeSave.turns[0]?.id ?? null;
    if (!curFirstId || curFirstId === anchor.prevFirstTurnId) return;
    prependAnchorRef.current = null;
    cancelAnchorRaf();
    const safeId = anchor.anchorTurnId.replace(/["\\]/g, '');
    const anchorEl = el.querySelector<HTMLElement>(`[data-turn-id="${safeId}"]`);
    if (anchorEl && anchor.anchorViewportTop !== null) {
      const targetTop = anchor.anchorViewportTop;
      for (let pass = 0; pass < 4; pass += 1) {
        const delta = anchorEl.getBoundingClientRect().top - targetTop;
        if (Math.abs(delta) <= 0.5) break;
        el.scrollTop += delta;
      }
      let frames = 0;
      const settle = () => {
        frames += 1;
        const curEl = mainScrollRef.current;
        if (!curEl) {
          anchorRafRef.current = null;
          return;
        }
        const node = curEl.querySelector<HTMLElement>(`[data-turn-id="${safeId}"]`);
        if (node) {
          const delta = node.getBoundingClientRect().top - targetTop;
          if (Math.abs(delta) > 0.5) {
            curEl.scrollTop += delta;
            prevScrollTopRef.current = curEl.scrollTop;
          }
        }
        if (frames < 4) {
          anchorRafRef.current = window.requestAnimationFrame(settle);
        } else {
          anchorRafRef.current = null;
        }
      };
      anchorRafRef.current = window.requestAnimationFrame(settle);
    } else {
      const diff = el.scrollHeight - anchor.scrollHeight;
      if (diff > 0) {
        el.scrollTop = anchor.scrollTop + diff;
      }
    }
    prevScrollTopRef.current = el.scrollTop;
  }, [activeSave.turns[0]?.id, activeSave.meta.id, cancelAnchorRaf]);

  useLayoutEffect(() => {
    if (!scrollTarget || scrollTarget.saveId !== activeSave.meta.id) return;
    const el = mainScrollRef.current;
    if (!el) return;
    if (scrollTargetRafRef.current !== null) {
      window.cancelAnimationFrame(scrollTargetRafRef.current);
      scrollTargetRafRef.current = null;
    }
    if (scrollTarget.atBottom) {
      let frames = 0;
      const snap = () => {
        const curEl = mainScrollRef.current;
        if (!curEl) {
          scrollTargetRafRef.current = null;
          return;
        }
        curEl.scrollTop = curEl.scrollHeight;
        prevScrollTopRef.current = curEl.scrollTop;
        isStickyBottomRef.current = true;
        setShowScrollToBottom(false);
        frames += 1;
        scrollTargetRafRef.current = frames < 4 ? window.requestAnimationFrame(snap) : null;
      };
      scrollTargetRafRef.current = window.requestAnimationFrame(snap);
      return;
    }
    const safeTurnId = scrollTarget.turnId ? scrollTarget.turnId.replace(/["\\]/g, '') : '';
    const index = Math.max(0, Math.floor(scrollTarget.turnIndex));
    const safeIndex = String(index).replace(/["\\]/g, '');
    let frames = 0;
    const align = () => {
      const curEl = mainScrollRef.current;
      if (!curEl) {
        scrollTargetRafRef.current = null;
        return;
      }
      const node = safeTurnId
        ? curEl.querySelector<HTMLElement>(`[data-turn-id="${safeTurnId}"]`)
        : curEl.querySelector<HTMLElement>(`[data-turn-index="${safeIndex}"]`);
      if (!node) {
        if (safeTurnId) {
          // reading_turn_id 在当前已渲染 DOM 缺失时直接回退底部，避免静默对齐到旧 turnIndex
          curEl.scrollTop = curEl.scrollHeight;
          prevScrollTopRef.current = curEl.scrollTop;
          isStickyBottomRef.current = true;
          setShowScrollToBottom(false);
        }
        scrollTargetRafRef.current = null;
        return;
      }
      const containerTop = curEl.getBoundingClientRect().top;
      const delta = node.getBoundingClientRect().top - containerTop - scrollTarget.offset;
      if (Math.abs(delta) > 0.5) {
        curEl.scrollTop += delta;
        prevScrollTopRef.current = curEl.scrollTop;
      }
      const dist = curEl.scrollHeight - curEl.scrollTop - curEl.clientHeight;
      isStickyBottomRef.current = dist <= 80;
      setShowScrollToBottom(dist > 280);
      frames += 1;
      if (frames < 4) {
        scrollTargetRafRef.current = window.requestAnimationFrame(align);
      } else {
        scrollTargetRafRef.current = null;
      }
    };
    scrollTargetRafRef.current = window.requestAnimationFrame(align);
  }, [scrollTarget?.nonce, scrollTarget?.saveId, activeSave.meta.id]);

  useLayoutEffect(() => {
    prependAnchorRef.current = null;
    cancelAnchorRaf();
    const el = mainScrollRef.current;
    if (!el) return;
    if (scrollTarget && scrollTarget.saveId === activeSave.meta.id) {
      prevScrollTopRef.current = el.scrollTop;
      return;
    }
    if (activeSave.hasMoreBefore) {
      el.scrollTop = el.scrollHeight;
      prevScrollTopRef.current = el.scrollTop;
      isStickyBottomRef.current = true;
      setShowScrollToBottom(false);
    } else {
      prevScrollTopRef.current = el.scrollTop;
    }
  }, [activeSave.meta.id, activeSave.meta.timelineRevision, scrollTarget?.nonce, scrollTarget?.saveId, cancelAnchorRaf]);

  const scrollToBottom = useCallback((smooth = true) => {
    isStickyBottomRef.current = true;
    setShowScrollToBottom(false);
    setNewTurnReadyHint(null);
    readerBottomRef.current?.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto' });
  }, []);

  const handleMainScroll = useCallback(() => {
    const el = mainScrollRef.current;
    if (!el) return;
    const prevTop = prevScrollTopRef.current;
    const curTop = el.scrollTop;
    prevScrollTopRef.current = curTop;
    const dist = el.scrollHeight - curTop - el.clientHeight;
    const atBottom = dist <= 80;
    isStickyBottomRef.current = atBottom;
    const shouldShowBtn = dist > 280;
    setShowScrollToBottom((prev) => (prev === shouldShowBtn ? prev : shouldShowBtn));
    setScrollIdleDim(false);
    if (idleDimTimerRef.current !== null) window.clearTimeout(idleDimTimerRef.current);
    if (shouldShowBtn) {
      idleDimTimerRef.current = window.setTimeout(() => {
        setScrollIdleDim(true);
      }, 2500);
    }

    if (curTop < prevTop && curTop < 160 && activeSave.hasMoreBefore && !loadingOlderTurns) {
      triggerLoadOlder();
    }
    if (dist <= 160 && activeSave.hasMoreAfter && !loadingNewerTurns) {
      void onLoadNewerTurns();
    }
    if (readingAnchorTimerRef.current !== null) return;
    readingAnchorTimerRef.current = window.setTimeout(() => {
      readingAnchorTimerRef.current = null;
      const curEl = mainScrollRef.current;
      if (!curEl) return;
      const saveId = activeSave.meta.id;
      const bottomDist = curEl.scrollHeight - curEl.scrollTop - curEl.clientHeight;
      if (bottomDist <= 80 && !activeSave.hasMoreAfter) {
        onReadingAnchorChange(saveId, {
          turnIndex: activeSave.newestLoadedTurnIndex,
          offset: 0,
          atBottom: true,
        });
        return;
      }
      const containerTop = curEl.getBoundingClientRect().top;
      const nodes = curEl.querySelectorAll<HTMLElement>('[data-turn-index]');
      for (const node of nodes) {
        const rect = node.getBoundingClientRect();
        if (rect.bottom <= containerTop + 8) continue;
        const idx = Number(node.dataset.turnIndex);
        if (!Number.isFinite(idx)) return;
        onReadingAnchorChange(saveId, {
          turnIndex: idx,
          turnId: node.dataset.turnId,
          offset: Math.round(rect.top - containerTop),
          atBottom: false,
        });
        return;
      }
    }, 800);
  }, [
    activeSave.hasMoreBefore,
    activeSave.hasMoreAfter,
    activeSave.meta.id,
    activeSave.newestLoadedTurnIndex,
    loadingOlderTurns,
    loadingNewerTurns,
    onLoadNewerTurns,
    onReadingAnchorChange,
    triggerLoadOlder,
  ]);

  const degradedTurnIdSet = useMemo(
    () => new Set(activeSave.degradedMemoryTurnIds || []),
    [activeSave.degradedMemoryTurnIds],
  );

  const windowTailTurn = activeSave.turns[activeSave.turns.length - 1] || null;
  const { headTurnId, headTurn, latestOptions, latestEvents } = resolveHeadContext(activeSave);

  // 开始流式推演时定位一次；流式期间仅在非锁定开头模式且玩家仍在底部时跟随
  useEffect(() => {
    if (streaming && !wasStreamingRef.current) {
      userScrolledDuringStreamRef.current = false;
      setNewTurnReadyHint(null);
      if (!lastTurnIdBeforeStreamRef.current) {
        lastTurnIdBeforeStreamRef.current = selectStreamBaselineTurnId(activeSave);
      }
      if (scrollMode === 'lock_turn_start') {
        const timer = window.setTimeout(() => alignStreamingCardTop(true), 40);
        return () => window.clearTimeout(timer);
      }
    }
    return undefined;
  }, [streaming, scrollMode, headTurnId, alignStreamingCardTop]);

  useEffect(() => {
    if (
      streaming &&
      scrollMode !== 'lock_turn_start' &&
      isStickyBottomRef.current &&
      !userScrolledDuringStreamRef.current
    ) {
      readerBottomRef.current?.scrollIntoView({ behavior: 'auto' });
    }
  }, [streaming, streamingProse, streamingThinking, scrollMode]);

  // 回合流式结束（prose_done）瞬间的滚动策略收尾
  useLayoutEffect(() => {
    const prevStreaming = wasStreamingRef.current;
    wasStreamingRef.current = streaming;
    if (!prevStreaming || streaming) return;
    if (!windowTailTurn || windowTailTurn.id === lastTurnIdBeforeStreamRef.current) return;
    lastTurnIdBeforeStreamRef.current = null;

    if (scrollMode === 'lock_turn_start') {
      if (!userScrolledDuringStreamRef.current) {
        alignTurnCardTop(windowTailTurn.id, false);
      } else {
        setNewTurnReadyHint({ turnIndex: windowTailTurn.turnIndex, turnId: windowTailTurn.id });
      }
      return;
    }

    if (scrollMode === 'snap_start_on_done') {
      if (isStickyBottomRef.current && !userScrolledDuringStreamRef.current) {
        alignTurnCardTop(windowTailTurn.id, true);
      } else {
        setNewTurnReadyHint({ turnIndex: windowTailTurn.turnIndex, turnId: windowTailTurn.id });
      }
      return;
    }

    if (isStickyBottomRef.current && !userScrolledDuringStreamRef.current) {
      readerBottomRef.current?.scrollIntoView({ behavior: 'auto' });
    } else {
      setNewTurnReadyHint({ turnIndex: windowTailTurn.turnIndex, turnId: windowTailTurn.id });
    }
  }, [streaming, windowTailTurn?.id, windowTailTurn?.turnIndex, scrollMode, alignTurnCardTop]);

  const handleSubmitAndScroll = useCallback(
    async (
      intent: ActionIntent,
      submitOptions?: { source: Exclude<TurnSubmitSource, 'regenerate'>; clearDraft?: boolean },
    ): Promise<{ ok: boolean; error?: string }> => {
      if (aftermathLocked) {
        return {
          ok: false,
          error: aftermathPhase === 'uncertain'
            ? '暂时无法确认后台进度，请先重新检查状态'
            : '后台场记正在结算，请稍候完成后再提交',
        };
      }
      userScrolledDuringStreamRef.current = false;
      setNewTurnReadyHint(null);
      lastTurnIdBeforeStreamRef.current = selectStreamBaselineTurnId(activeSave);
      const res = await onSubmitTurn(
        applyPersistentDirectorPrefs(intent, activeSave.meta.id, getUiStateCache()),
        submitOptions,
      );
      if (!res.ok) return res;
      if (pendingScrollTimerRef.current !== null) {
        window.clearTimeout(pendingScrollTimerRef.current);
      }
      if (scrollMode === 'lock_turn_start') {
        pendingScrollTimerRef.current = window.setTimeout(() => {
          pendingScrollTimerRef.current = null;
          alignStreamingCardTop(true);
        }, 60);
      } else {
        isStickyBottomRef.current = true;
        setShowScrollToBottom(false);
        pendingScrollTimerRef.current = window.setTimeout(() => {
          pendingScrollTimerRef.current = null;
          readerBottomRef.current?.scrollIntoView({ behavior: 'smooth' });
        }, 80);
      }
      return res;
    },
    [activeSave.meta.id, activeSave.meta.headTurnId, aftermathLocked, aftermathPhase, onSubmitTurn, scrollMode, alignStreamingCardTop],
  );

  const handleRegenerateAndScroll = useCallback(
    (turn: TurnRecord) => {
      userScrolledDuringStreamRef.current = false;
      setNewTurnReadyHint(null);
      lastTurnIdBeforeStreamRef.current = selectStreamBaselineTurnId(activeSave);
      onRegenerateTurn(turn);
      if (pendingScrollTimerRef.current !== null) {
        window.clearTimeout(pendingScrollTimerRef.current);
      }
      if (scrollMode === 'lock_turn_start') {
        pendingScrollTimerRef.current = window.setTimeout(() => {
          pendingScrollTimerRef.current = null;
          alignStreamingCardTop(true);
        }, 60);
      } else {
        isStickyBottomRef.current = true;
        setShowScrollToBottom(false);
        pendingScrollTimerRef.current = window.setTimeout(() => {
          pendingScrollTimerRef.current = null;
          readerBottomRef.current?.scrollIntoView({ behavior: 'smooth' });
        }, 80);
      }
    },
    [activeSave.meta.headTurnId, onRegenerateTurn, scrollMode, alignStreamingCardTop],
  );

  // Batch 8A-3: 按 extensionId 分槽暂存本回合载荷（切档/删回/切开场白/prose_done 统一清空）
  const [stagedPayloads, setStagedPayloads] = useState<Record<string, StagedWidgetTurnPayload>>({});
  useEffect(() => {
    setStagedPayloads({});
  }, [activeSave.meta.id, clearStagedNonce]);

  const stagedExtensionIds = useMemo(() => Object.keys(stagedPayloads), [stagedPayloads]);
  const stagedPayloadList = useMemo(() => Object.values(stagedPayloads), [stagedPayloads]);

  const handleRemoveStagedPayload = useCallback((extensionId: string) => {
    setStagedPayloads((prev) => {
      if (!prev[extensionId]) return prev;
      const next = { ...prev };
      delete next[extensionId];
      return next;
    });
  }, []);

  // P4.1 / v0.8 构建标准化只读微件快照
  const widgetSnapshot = useMemo(
    () =>
      buildWidgetSnapshot({
        saveId: activeSave.meta.id,
        saveTitle: activeSave.meta.title,
        headTurnId: activeSave.meta.headTurnId,
        streaming,
        aftermathPending,
        resyncing: Boolean(resyncingTurnId),
        activeModuleIds: activeSave.activeModuleIds || [],
        stagedExtensionIds,
        directiveEvaluations: activeSave.directiveEvaluations || [],
        worldPackMeta: activeSave.worldPackMeta,
        state: activeSave.state,
        latestTurn: headTurn,
        latestEvents,
        totalTurns: activeSave.totalTurns,
        formatEventBadge,
        theme: resolvedTheme,
      }),
    [
      activeSave.meta.id,
      activeSave.meta.title,
      activeSave.meta.headTurnId,
      streaming,
      aftermathPending,
      resyncingTurnId,
      activeSave.activeModuleIds,
      stagedExtensionIds,
      activeSave.directiveEvaluations,
      activeSave.worldPackMeta,
      activeSave.state,
      headTurn,
      latestEvents,
      activeSave.totalTurns,
      resolvedTheme,
    ],
  );

  // P4.1 / v0.8 受控沙盒微件反向驱动宿主状态、暂存与行动桥接
  const widgetHostActions = useMemo<WidgetHostActions>(
    () => ({
      onFillInput: (text: string) => {
        draftNonceRef.current += 1;
        setExternalDraft({
          nonce: draftNonceRef.current,
          text,
          toast: '沙盒微件已填入行动草稿，可直接微调或发送',
        });
      },
      onEmitStateEvents: async (events: DomainEventPayload[]) => {
        if (!onWidgetEmitStateEvents) {
          return { ok: false, error: '当前环境不支持写入游戏状态' };
        }
        return onWidgetEmitStateEvents(events);
      },
      onStageTurnPayload: (
        extensionId: string,
        extensionTitle: string,
        patch: DreamForgeStageTurnPayloadPatch,
      ) => {
        if (streaming || Boolean(resyncingTurnId)) {
          return { ok: false, error: '当前回合推演或重同步期间无法暂存内容' };
        }
        let errorMsg: string | undefined;
        setStagedPayloads((prev) => {
          const cur: StagedWidgetTurnPayload = prev[extensionId]
            ? { ...prev[extensionId], extensionTitle }
            : { extensionId, extensionTitle };

          if ('extensionContext' in patch) {
            const rawCtx = patch.extensionContext;
            if (rawCtx === null) {
              delete cur.extensionContext;
            } else if (typeof rawCtx === 'string') {
              const content = rawCtx.trim().slice(0, 2000);
              if (content) {
                cur.extensionContext = {
                  extensionId,
                  title: extensionTitle.slice(0, 80),
                  content,
                };
              } else {
                delete cur.extensionContext;
              }
            } else if (rawCtx && typeof rawCtx === 'object') {
              const content =
                typeof rawCtx.content === 'string' ? rawCtx.content.trim().slice(0, 2000) : '';
              if (content) {
                cur.extensionContext = {
                  extensionId,
                  title:
                    typeof rawCtx.title === 'string' && rawCtx.title.trim()
                      ? rawCtx.title.trim().slice(0, 80)
                      : extensionTitle.slice(0, 80),
                  content,
                };
              } else {
                delete cur.extensionContext;
              }
            }
          }

          if ('extensionBadge' in patch) {
            const rawBadge = patch.extensionBadge;
            if (rawBadge === null) {
              delete cur.extensionBadge;
            } else if (typeof rawBadge === 'string') {
              const bText = rawBadge.trim().slice(0, 120);
              if (bText) cur.extensionBadge = { extensionId, text: bText };
              else delete cur.extensionBadge;
            } else if (rawBadge && typeof rawBadge === 'object') {
              const bText =
                typeof rawBadge.text === 'string' ? rawBadge.text.trim().slice(0, 120) : '';
              const tone =
                rawBadge.tone === 'success' ||
                rawBadge.tone === 'warn' ||
                rawBadge.tone === 'danger' ||
                rawBadge.tone === 'neutral'
                  ? rawBadge.tone
                  : undefined;
              if (bText) {
                cur.extensionBadge = { extensionId, text: bText, ...(tone ? { tone } : {}), ...(rawBadge.spoiler === true ? { spoiler: true } : {}) };
              } else {
                delete cur.extensionBadge;
              }
            }
          }

          if ('stagedStateEvents' in patch) {
            const rawEvents = patch.stagedStateEvents;
            if (rawEvents === null || (Array.isArray(rawEvents) && rawEvents.length === 0)) {
              delete cur.stagedStateEvents;
            } else if (Array.isArray(rawEvents)) {
              const otherCount = Object.entries(prev).reduce(
                (acc, [id, slot]) => (id === extensionId ? acc : acc + (slot.stagedStateEvents?.length ?? 0)),
                0,
              );
              if (otherCount + rawEvents.length > 20) {
                errorMsg = '全回合暂存状态事件累计最多 20 条';
                return prev;
              }
              cur.stagedStateEvents = rawEvents.slice(0, 20);
            }
          }

          const next = { ...prev };
          if (!cur.extensionContext && !cur.extensionBadge && !cur.stagedStateEvents?.length) {
            delete next[extensionId];
          } else {
            next[extensionId] = cur;
          }
          return next;
        });

        if (errorMsg) {
          return { ok: false, error: errorMsg };
        }
        if (typeof patch.text === 'string' && patch.text.trim()) {
          draftNonceRef.current += 1;
          setExternalDraft({
            nonce: draftNonceRef.current,
            text: patch.text.slice(0, 4000),
            onlyIfEmpty: patch.overwriteText !== true,
            toast: `面板「${extensionTitle}」已暂存本回合内容`,
          });
        }
        return { ok: true };
      },
      onSubmitAction: async (intent: ActionIntent) => {
        if (streaming || Boolean(resyncingTurnId)) {
          return { ok: false, error: '当前回合正在推演或重同步场记中，请稍候' };
        }
        if (aftermathPending) {
          return { ok: false, error: aftermathPhase === 'uncertain' ? '暂时无法确认后台进度，请先重新检查状态' : '上一轮场记正在结算中，请稍候完成后再提交' };
        }
        if (!intent.text?.trim()) {
          return { ok: false, error: '行动内容不能为空' };
        }
        // 微件一键直发仅发送自身载荷，绝不暗中合并其他微件暂存胶囊
        return handleSubmitAndScroll({
          ...buildWidgetDirectIntent(intent, activeSave.meta.id, getUiStateCache()),
          directorMode: intent.directorMode,
        }, { source: 'widget_action', clearDraft: false });
      },
      onTriggerSkill: async (skillId: string, targetName?: string, options?: DreamForgeTriggerSkillOptions) => {
        const skills = activeSave.worldPackMeta.explicitSkills || [];
        const sk = skills.find((s) => s.id === skillId);
        if (!sk) {
          return { ok: false, error: `未在作品中找到技能：${skillId}` };
        }
        const remain = Number(activeSave.state.protagonist.meters[sk.costMeterKey] ?? 0);
        if (remain < sk.cost) {
          const meterLabel =
            activeSave.worldPackMeta.meters.find((m) => m.key === sk.costMeterKey)?.label || sk.costMeterKey;
          return { ok: false, error: `${meterLabel}不足（需要 ${sk.cost}，当前仅余 ${remain}）` };
        }
        const defaultActionText =
          options?.actionText?.trim() ||
          `发动【${sk.label}】${targetName ? `，锁定目标「${targetName}」` : ''}。`;

        if (options?.submit) {
          if (streaming || Boolean(resyncingTurnId)) {
            return { ok: false, error: '当前回合正在推演或重同步场记中' };
          }
          if (aftermathPending) {
            return { ok: false, error: aftermathPhase === 'uncertain' ? '暂时无法确认后台进度，请先重新检查状态' : '上一轮场记正在结算中，请稍候完成后再提交' };
          }
          return handleSubmitAndScroll(
            buildWidgetSkillIntent({
              text: defaultActionText,
              directorMode: options.directorMode,
              directorNote: options.directorNote,
              explicitSkill: {
                skillId: sk.id,
                targetName: sk.requiresTarget ? targetName : undefined,
              },
            }, activeSave.meta.id, getUiStateCache()),
            { source: 'widget_skill', clearDraft: false },
          );
        }

        draftNonceRef.current += 1;
        setExternalDraft({
          nonce: draftNonceRef.current,
          text: defaultActionText,
          skillId: sk.id,
          skillTarget: sk.requiresTarget ? targetName || '' : '',
          openSkillTray: true,
          toast: `微件已锁定显式技能【${sk.label}】${targetName ? ` → ${targetName}` : ''}（扣 ${sk.cost}）`,
        });
        return { ok: true };
      },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      streaming,
      aftermathPending,
      aftermathPhase,
      resyncingTurnId,
      directorMode,
      activeSave.worldPackMeta,
      activeSave.state.protagonist.meters,
      handleSubmitAndScroll,
      onWidgetEmitStateEvents,
    ],
  );

  const tocVolumes = useMemo(
    () => [...activeSave.l2Volumes].sort((a, b) => b.volumeIndex - a.volumeIndex),
    [activeSave.l2Volumes],
  );

  const streamingCardMinHeight =
    streaming && scrollMode === 'lock_turn_start'
      ? Math.max(360, (mainScrollRef.current?.clientHeight ?? 620) - 48)
      : undefined;

  const renderAuxPanelBody = () => (
    <>
      {(sidePanel === 'toc' || sidePanel === 'bookmarks') && (
        <div className="mb-2.5 flex items-center justify-between px-0.5">
          <div className="df-segmented">
            <button
              type="button"
              data-active={sidePanel === 'toc'}
              onClick={() => onSidePanelChange('toc')}
              className="df-segmented-item h-7 px-3 text-[11.5px]"
              style={{
                color: sidePanel === 'toc' ? 'var(--text-main)' : 'var(--text-muted)',
                fontWeight: sidePanel === 'toc' ? 600 : 400,
              }}
            >
              目录
            </button>
            <button
              type="button"
              data-active={sidePanel === 'bookmarks'}
              onClick={() => onSidePanelChange('bookmarks')}
              className="df-segmented-item h-7 px-3 text-[11.5px]"
              style={{
                color: sidePanel === 'bookmarks' ? 'var(--text-main)' : 'var(--text-muted)',
                fontWeight: sidePanel === 'bookmarks' ? 600 : 400,
              }}
            >
              收藏{bookmarks.length > 0 ? ` ${bookmarks.length}` : ''}
            </button>
            {isMobile && (
              <button
                type="button"
                data-active={false}
                onClick={() => onSidePanelChange('search')}
                className="df-segmented-item h-7 px-3 text-[11.5px]"
                style={{ color: 'var(--text-muted)' }}
              >
                检索
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={() => onSidePanelChange(null)}
            className="df-btn-ghost h-7 px-2 text-[11px]"
            style={{ color: 'var(--text-muted)' }}
          >
            收起
          </button>
        </div>
      )}

      {isMobile && sidePanel === 'search' && (
        <div className="mb-2.5 flex items-center justify-between px-0.5">
          <div className="df-segmented">
            <button
              type="button"
              data-active={false}
              onClick={() => onSidePanelChange('toc')}
              className="df-segmented-item h-7 px-3 text-[11.5px]"
              style={{ color: 'var(--text-muted)' }}
            >
              目录
            </button>
            <button
              type="button"
              data-active={false}
              onClick={() => onSidePanelChange('bookmarks')}
              className="df-segmented-item h-7 px-3 text-[11.5px]"
              style={{ color: 'var(--text-muted)' }}
            >
              收藏{bookmarks.length > 0 ? ` ${bookmarks.length}` : ''}
            </button>
            <button
              type="button"
              data-active
              onClick={() => onSidePanelChange('search')}
              className="df-segmented-item h-7 px-3 text-[11.5px]"
              style={{ color: 'var(--text-main)', fontWeight: 600 }}
            >
              检索
            </button>
          </div>
          <button
            type="button"
            onClick={() => onSidePanelChange(null)}
            className="df-btn-ghost h-7 px-2 text-[11px]"
            style={{ color: 'var(--text-muted)' }}
          >
            收起
          </button>
        </div>
      )}

      {sidePanel === 'toc' && (
        <div>
          <div className="mb-2 px-1 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
            当前窗口：第 {activeSave.oldestLoadedTurnIndex} –{' '}
            {activeSave.newestLoadedTurnIndex} {terminology.turnUnit}（共 {activeSave.totalTurns}）
          </div>
          <button
            type="button"
            onClick={() => {
              onJumpToTurn(activeSave.totalTurns);
              onSidePanelChange(null);
            }}
            className="df-surface-interactive mb-1 flex w-full items-center justify-between px-2.5 py-2 text-left"
          >
            <span style={{ color: 'var(--accent-primary)' }}>最新章节</span>
            <span className="df-tabular text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
              第 {activeSave.totalTurns} {terminology.turnUnit}
            </span>
          </button>
          <div className="mb-2 flex items-center gap-1.5 px-1">
            <input
              value={tocJump}
              onChange={(event) => setTocJump(event.target.value.replace(/[^0-9]/g, ''))}
              onKeyDown={(event) => {
                if (event.key !== 'Enter' || !tocJump.trim()) return;
                const index = Number(tocJump);
                if (index < 1 || index > activeSave.totalTurns) return;
                onJumpToTurn(index);
                onSidePanelChange(null);
              }}
              placeholder="输入回号快速跳转"
              className="df-input h-8 min-w-0 flex-1 px-2.5 text-[11px]"
            />
            <button
              type="button"
              disabled={!tocJump.trim() || Number(tocJump) < 1 || Number(tocJump) > activeSave.totalTurns}
              onClick={() => {
                const index = Number(tocJump);
                if (index < 1 || index > activeSave.totalTurns) return;
                onJumpToTurn(index);
                onSidePanelChange(null);
              }}
              className="df-btn h-8 shrink-0 px-2.5 text-[11px]"
            >
              跳转
            </button>
          </div>
          <div className="mb-2 max-h-56 space-y-1 overflow-y-auto px-1">
            {activeSave.turns.filter((turn) => turn.turnIndex > 0).map((turn) => (
              <button
                key={turn.id}
                type="button"
                onClick={() => {
                  onJumpToTurn(turn.turnIndex);
                  onSidePanelChange(null);
                }}
                className="df-surface-interactive flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left"
              >
                <span className="truncate text-[11px]" style={{ color: 'var(--text-main)' }}>{turn.userInput || '（无输入）'}</span>
                <span className="df-tabular shrink-0 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>第 {turn.turnIndex} 回</span>
              </button>
            ))}
          </div>
          {tocVolumes.length === 0 ? (
            <div className="px-1 py-2 text-[11px]" style={{ color: 'var(--text-muted)' }}>
              暂无已归档的阶段卷宗，可在长档游玩后自动生成。
            </div>
          ) : (
            tocVolumes.map((v) => (
              <button
                key={v.id}
                type="button"
                onClick={() => {
                  onJumpToTurn(v.fromTurnIndex);
                  onSidePanelChange(null);
                }}
                className="df-surface-interactive mb-1 w-full px-2.5 py-2 text-left"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate" style={{ color: 'var(--text-main)' }}>
                    {v.title}
                  </span>
                  <span
                    className="df-tabular shrink-0 text-[10.5px]"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    {v.fromTurnIndex}–{v.toTurnIndex}
                  </span>
                </div>
                <div
                  className="mt-0.5 line-clamp-1 text-[10.5px]"
                  style={{ color: 'var(--text-muted)' }}
                >
                  {v.summaryText}
                </div>
              </button>
            ))
          )}
        </div>
      )}

      {sidePanel === 'bookmarks' && (
        <BookmarkPanel
          saveId={activeSave.meta.id}
          bookmarks={bookmarks}
          onOpenBookmark={(entry) => {
            onOpenBookmark(entry);
            flashTurn(entry.turnId);
          }}
          onUpdateBookmark={onUpdateBookmark}
          onDeleteBookmark={onDeleteBookmark}
          onClose={() => onSidePanelChange(null)}
        />
      )}

      {sidePanel === 'search' && (
        <SearchPanel
          saveId={activeSave.meta.id}
          onOpenHit={(hit) => {
            onOpenSearchHit(hit);
            flashTurn(hit.turnId);
          }}
          onNotice={onNotice}
          onClose={() => onSidePanelChange(null)}
        />
      )}
    </>
  );

  return (
    <div
      className={`relative flex min-h-0 flex-1 overflow-hidden ${
        ambientUrl && !immersiveChrome ? 'df-play-ambience-active' : ''
      }`}
      style={
        ambientUrl && !immersiveChrome
          ? ({ '--ambience-card-opacity': `${ambience.cardOpacity}%` } as React.CSSProperties)
          : undefined
      }
    >
      {ambientUrl && !immersiveChrome && (
        <AmbientBackdrop
          url={ambientUrl}
          backdropBlur={ambience.backdropBlur}
          backdropDim={ambience.backdropDim}
        />
      )}

      {/* 中央沉浸阅读流 + 行动台 */}
      <div className="relative z-10 flex min-w-0 flex-1 flex-col">
        {/* 桌面端右上角阅读辅助浮层（触发入口已收编进聊天专属顶栏，消除正文区遮挡） */}
        {!isMobile && sidePanel && !streaming && (
          <>
            <button
              type="button"
              aria-label="关闭阅读辅助面板"
              className="absolute inset-0 z-20 cursor-default"
              onClick={() => onSidePanelChange(null)}
            />
            <div className="df-popover df-popover-in absolute right-4 top-2 z-30 max-h-[62vh] w-[340px] overflow-y-auto p-3 text-xs">
              {renderAuxPanelBody()}
            </div>
          </>
        )}

        {/* 移动端 Bottom Sheet 阅读工具箱（Portal 挂载于 body，彻底避免被底部导航栏遮挡） */}
        {isMobile &&
          sidePanel &&
          createPortal(
            <div
              className="fixed inset-0 z-[70] flex flex-col justify-end bg-black/50 backdrop-blur-[1px]"
              onClick={() => onSidePanelChange(null)}
            >
              <div
                className="df-popover df-sheet-in flex max-h-[80dvh] flex-col rounded-b-none rounded-t-2xl"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="flex shrink-0 items-center justify-center pb-1 pt-2.5">
                  <span
                    className="h-1 w-9 rounded-full"
                    style={{ background: 'var(--border-strong)', opacity: 0.5 }}
                  />
                </div>
                <div className="min-h-0 flex-1 overflow-y-auto px-3.5 pb-3 pt-1 text-xs">
                  {renderAuxPanelBody()}
                </div>
                <div
                  className="flex shrink-0 items-center justify-between gap-2 border-t px-3.5 pt-2.5 text-[11px]"
                  style={{
                    borderColor: 'var(--border-subtle)',
                    paddingBottom: 'max(14px, env(safe-area-inset-bottom))',
                  }}
                >
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        onSidePanelChange(null);
                        onJumpWorkspace('memory');
                      }}
                      className="df-btn h-8 gap-1 px-2.5 text-[11px]"
                    >
                      <GitBranch className="h-3 w-3" style={{ color: 'var(--accent-primary)' }} />
                      <span className="max-w-[90px] truncate">时间线</span>
                    </button>
                    <a
                      href={api.exportSaveUrl(activeSave.meta.id)}
                      download
                      className="df-btn h-8 gap-1 px-2.5 text-[11px]"
                    >
                      <Download className="h-3 w-3" />
                      <span>{terminology.exportAction}</span>
                    </a>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      onSidePanelChange(null);
                      onOpenNewSave(activeSave.worldPackMeta.id);
                    }}
                    className="df-btn h-8 gap-1 px-2.5 text-[11px]"
                    style={{ color: 'var(--accent-primary)' }}
                  >
                    <Plus className="h-3 w-3" />
                    <span>新开会话</span>
                  </button>
                </div>
              </div>
            </div>,
            document.body,
          )}

        {/* 阅读滚动区包装容器：让回到底部悬浮钮永远贴紧阅读视口右下角，不受 ActionDock 高度影响 */}
        <div className="relative flex min-h-0 flex-1 flex-col">
          <main
            ref={mainScrollRef}
            onScroll={handleMainScroll}
            onWheel={() => {
              cancelAnchorRaf();
              if (streaming) userScrolledDuringStreamRef.current = true;
            }}
            onTouchStart={() => {
              cancelAnchorRaf();
              if (streaming) userScrolledDuringStreamRef.current = true;
            }}
            className={`df-canvas df-play-main flex-1 overflow-y-auto px-4 py-8 sm:px-10 ${
              ambientUrl ? 'df-canvas--ambient' : ''
            }`}
            style={{ overflowAnchor: 'none' }}
          >
            <div className="mx-auto max-w-[740px] space-y-7">
              {(activeSave.hasMoreBefore || activeSave.hasMoreAfter || !headTurn) && (
                <div
                  className="df-surface flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs"
                  style={{ color: 'var(--text-muted)' }}
                >
                  <span>
                    当前窗口：第 {activeSave.oldestLoadedTurnIndex} – {activeSave.newestLoadedTurnIndex}{' '}
                    {terminology.turnUnit}（共 {activeSave.totalTurns} {terminology.turnUnit}）
                  </span>
                  <div className="flex items-center gap-2">
                    {!headTurn && (
                      <button
                        type="button"
                        onClick={() => onJumpToTurn(activeSave.totalTurns)}
                        className="df-btn h-7 gap-1.5 px-3 text-xs font-medium"
                        style={{ color: 'var(--accent-primary)' }}
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                        <span>回到最新章节</span>
                      </button>
                    )}
                    {activeSave.hasMoreBefore && (
                      <button
                        type="button"
                        disabled={loadingOlderTurns}
                        onClick={triggerLoadOlder}
                        className="df-btn h-7 gap-1.5 px-3 text-xs font-medium"
                        style={{ color: 'var(--accent-primary)' }}
                      >
                        {loadingOlderTurns ? (
                          <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <ChevronUp className="h-3.5 w-3.5" />
                        )}
                        <span>{loadingOlderTurns ? '正在加载更早章节…' : '加载更早章节'}</span>
                      </button>
                    )}
                    {activeSave.hasMoreAfter && (
                      <button
                        type="button"
                        disabled={loadingNewerTurns}
                        onClick={() => void onLoadNewerTurns()}
                        className="df-btn h-7 gap-1.5 px-3 text-xs font-medium"
                        style={{ color: 'var(--accent-primary)' }}
                      >
                        {loadingNewerTurns ? (
                          <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <ArrowDown className="h-3.5 w-3.5" />
                        )}
                        <span>{loadingNewerTurns ? '正在加载更新章节…' : '加载更新章节'}</span>
                      </button>
                    )}
                  </div>
                </div>
              )}

              {activeSave.turns.map((turn) => (
                <TurnCard
                  key={`${activeSave.meta.id}:${turn.id}`}
                  saveId={activeSave.meta.id}
                  turn={turn}
                  events={activeSave.eventsByTurn[turn.id] || EMPTY_EVENTS}
                  isDegradedMemory={degradedTurnIdSet.has(turn.id)}
                  terminology={terminology}
                  worldPackMeta={activeSave.worldPackMeta}
                  mergedDisplayRules={mergedDisplayRules}
                  widgetSnapshot={widgetSnapshot}
                  widgetHostActions={widgetHostActions}
                  colorMode={colorMode}
                  streaming={streaming}
                  aftermathLocked={aftermathLocked}
                  isResyncing={resyncingTurnId === turn.id}
                  isRepairing={repairingTurnId === turn.id}
                  flash={flashTurnId === turn.id}
                  bookmarked={bookmarkedTurnIds.has(turn.id)}
                  totalTurns={headTurn?.turnIndex ?? -1}
                  worldPackOpenings={activeSave.worldPackOpenings}
                  activeOpeningId={activeSave.meta.openingId}
                  switchingOpening={switchingOpening}
                  onSwitchOpening={(openingId) => void onSwitchOpening(openingId)}
                  onToggleBookmark={onToggleBookmark}
                  onDeleteTurn={(t) => setDeleteTarget(t)}
                  onResyncAftermath={onResyncAftermath}
                  onRegenerateTurn={handleRegenerateAndScroll}
                  onForkTurn={onForkTurn}
                  onSaveProseEdit={onSaveProseEdit}
                  onRepairTurn={onRepairTurn}
                  onWriteDirectorNote={handleCopilotFillNote}
                  onToggleEvent={onToggleEvent}
                  onQuickInspect={onQuickInspect}
                  onFullInspect={onFullInspect}
                />
              ))}

              {/* 流式生成中（独立用户气泡 + 流式 AI 章节卡） */}
              {streaming && (
                <div ref={streamingCardRef} className="space-y-3.5">
                  {streamingUserInput && (
                    <div className="df-fade-in flex justify-end">
                      <div className="df-user-bubble max-w-[82%] px-4 py-3 sm:px-5 sm:py-3.5">
                        <div
                          className="whitespace-pre-wrap text-[14px] leading-relaxed"
                          style={{ color: 'var(--text-main)' }}
                        >
                          {streamingUserInput}
                        </div>
                      </div>
                    </div>
                  )}

                  <article
                    className="df-chapter-card df-fade-in px-7 py-8 sm:px-12 sm:py-11"
                    style={{
                      borderColor: 'var(--border-strong)',
                      ...(streamingCardMinHeight ? { minHeight: streamingCardMinHeight } : {}),
                    }}
                  >
                    <div
                      className="mb-5 flex items-center gap-2 text-xs font-semibold tracking-[0.16em]"
                      style={{ color: 'var(--accent-primary)', fontFamily: 'var(--font-serif)' }}
                    >
                      <span
                        className="inline-block h-2 w-2 animate-ping rounded-full"
                        style={{ background: 'var(--accent-primary)' }}
                      />
                      <span>{terminology.streamingLabel}</span>
                    </div>

                    <TurnTracePanel
                      steps={traceSteps}
                      streaming
                      compact={Boolean(streamingProse || streamingThinking)}
                      liveReady={Boolean(liveContext?.snapshot)}
                      onInspectLive={(tab) =>
                        onQuickInspect(
                          '__live__',
                          liveContext?.snapshot?.turnIndex ?? activeSave.totalTurns + 1,
                          tab || (liveContext?.snapshot ? 'prompt' : 'trace'),
                        )
                      }
                    />

                    {streamingThinking && (
                      <ThinkingBlock
                        text={streamingThinking}
                        streaming
                        isThinking={!streamingProse}
                        thinkingStartedAt={streamingThinkingStartedAt}
                        variant="main"
                        className="mb-5"
                      />
                    )}

                    {streamingProse && (
                      <ProseRenderer
                        prose={streamingProse}
                        explicitSkills={activeSave.worldPackMeta.explicitSkills}
                        textRules={mergedDisplayRules}
                        uiExtensions={activeSave.worldPackMeta.uiExtensions}
                        widgetSnapshotBase={widgetSnapshot}
                        widgetHostActions={widgetHostActions}
                        isStreaming
                        colorMode={colorMode}
                      />
                    )}
                  </article>
                </div>
              )}

              <div ref={readerBottomRef} className="h-4" />
            </div>
          </main>

          {/* 新回合已生成（等待期间翻旧章时轻提示） + 回到底部圆钮 */}
          {(newTurnReadyHint || showScrollToBottom || !headTurn) && (
            <div className="pointer-events-none absolute bottom-3 right-3 z-20 flex items-center gap-2 sm:bottom-4 sm:right-5">
              {newTurnReadyHint && (
                <button
                  type="button"
                  onClick={() => {
                    alignTurnCardTop(newTurnReadyHint.turnId, true);
                    setNewTurnReadyHint(null);
                  }}
                  className="df-pill df-glass df-fade-in pointer-events-auto h-8 gap-1.5 px-3 text-[11.5px] font-medium shadow-md"
                  style={{
                    background: 'var(--accent-primary)',
                    color: 'var(--accent-primary-contrast)',
                  }}
                >
                  <span>第 {newTurnReadyHint.turnIndex} {terminology.turnUnit}已就绪 · 跳至开头</span>
                </button>
              )}

              {!headTurn && (
                <button
                  type="button"
                  onClick={() => onJumpToTurn(activeSave.totalTurns)}
                  className={`df-pill df-play-float-pill pointer-events-auto shadow-md transition-all duration-200 hover:opacity-100 ${
                    isMobile ? 'h-9 w-9 p-0' : 'h-8 gap-1.5 px-3 text-xs font-medium'
                  }`}
                  style={{ color: 'var(--accent-primary)' }}
                  title="回到最新章节"
                >
                  <ArrowDown className={isMobile ? 'h-4 w-4' : 'h-3.5 w-3.5'} />
                  {!isMobile && <span>回到最新章节</span>}
                </button>
              )}

              {showScrollToBottom && headTurn && (
                <button
                  type="button"
                  onClick={() => scrollToBottom(true)}
                  className={`df-pill df-play-float-pill pointer-events-auto shadow-md transition-all duration-200 hover:opacity-100 ${
                    isMobile ? 'h-9 w-9 p-0' : 'h-8 gap-1.5 px-3 text-xs font-medium'
                  } ${scrollIdleDim ? 'opacity-45' : 'opacity-90'}`}
                  style={{
                    color: 'var(--accent-primary)',
                  }}
                  title="回到阅读流最新底部"
                >
                  <ArrowDown className={isMobile ? 'h-4 w-4' : 'h-3.5 w-3.5'} />
                  {!isMobile && <span>回到底部</span>}
                </button>
              )}
            </div>
          )}
        </div>

        <ActionDock
          saveId={activeSave.meta.id}
          worldPackMeta={activeSave.worldPackMeta}
          state={activeSave.state}
          directorPacing={activeSave.state.director?.pacing}
          options={latestOptions}
          streaming={streaming}
          resyncing={Boolean(resyncingTurnId)}
          aftermathPending={aftermathPending}
          aftermathPhase={aftermathPhase}
          aftermathStage={aftermathStage}
          aftermathElapsedSec={aftermathElapsedSec}
          onRecheckAftermath={onRecheckAftermath}
          stageMessage={stageMessage}
          directorMode={directorMode}
          terminology={terminology}
          externalDraft={externalDraft}
          draftSeed={draftSeed}
          onDraftChange={(patch) => onDraftChange(activeSave.meta.id, patch)}
          onDraftClear={() => onDraftClear(activeSave.meta.id)}
          enterToSend={enterToSend}
          showActionOptions={showActionOptions}
          onToggleActionOptions={onToggleActionOptions}
          isMobile={isMobile}
          mobileBottomNavVisible={mobileBottomNavVisible}
          immersiveActive={Boolean(ambientUrl && immersiveChrome)}
          latestTurn={headTurn}
          streamingStartedAt={streamingStartedAt}
          streamingChars={streamingProse.length}
          liveContext={liveContext}
          liveUsage={liveUsage}
          stagedPayloads={stagedPayloadList}
          onRemoveStagedPayload={handleRemoveStagedPayload}
          widgetSnapshot={widgetSnapshot}
          widgetHostActions={widgetHostActions}
          onOpenInspect={onQuickInspect}
          onDirectorModeChange={onDirectorModeChange}
          onSubmit={handleSubmitAndScroll}
          onAbort={onAbortTurn}
          onInspectLive={() =>
            onQuickInspect(
              '__live__',
              liveContext?.snapshot?.turnIndex ?? activeSave.totalTurns + 1,
              liveContext?.snapshot ? 'prompt' : 'trace',
            )
          }
        />
      </div>

      {/* 可收起右侧实时沙盘（窄屏悬浮抽屉，宽屏平铺） */}
      {drawerOpen && isCompactViewport && (
        <div
          className="absolute inset-0 z-30 flex justify-end bg-black/45 backdrop-blur-[1px]"
          onClick={() => onCloseDrawer?.()}
        >
          <div className="h-full shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <SandboxDrawer
              worldPackMeta={activeSave.worldPackMeta}
              hasReferenceCanon={activeSave.hasReferenceCanon}
              currentRegion={activeSave.currentRegion}
              state={activeSave.state}
              directiveEvaluations={activeSave.directiveEvaluations}
              activeModuleIds={activeSave.activeModuleIds}
              staticEntityKeys={activeSave.staticEntityKeys}
              latestEvents={latestEvents}
              l2Volumes={activeSave.l2Volumes}
              recentFloorMemories={activeSave.recentFloorMemories}
              terminology={terminology}
              widgetSnapshot={widgetSnapshot}
              widgetHostActions={widgetHostActions}
              onToggleEvent={(id, en) => void onToggleEvent(id, en)}
              onManualInstruction={onManualInstruction}
              onApplyStateEvents={onApplyStateEvents}
              onPromoteEntity={onPromoteEntity}
              onQuickResolveLoop={onQuickResolveLoop}
              onClose={() => onCloseDrawer?.()}
              onJumpWorkspace={(ws) => {
                onCloseDrawer?.();
                onJumpWorkspace(ws);
              }}
              onNotice={onNotice}
            />
          </div>
        </div>
      )}

      {drawerOpen && !isCompactViewport && (
        <SandboxDrawer
          worldPackMeta={activeSave.worldPackMeta}
          hasReferenceCanon={activeSave.hasReferenceCanon}
          currentRegion={activeSave.currentRegion}
          state={activeSave.state}
          directiveEvaluations={activeSave.directiveEvaluations}
          activeModuleIds={activeSave.activeModuleIds}
          staticEntityKeys={activeSave.staticEntityKeys}
          latestEvents={latestEvents}
          l2Volumes={activeSave.l2Volumes}
          recentFloorMemories={activeSave.recentFloorMemories}
          terminology={terminology}
          widgetSnapshot={widgetSnapshot}
          widgetHostActions={widgetHostActions}
          onToggleEvent={(id, en) => void onToggleEvent(id, en)}
          onManualInstruction={onManualInstruction}
          onApplyStateEvents={onApplyStateEvents}
          onPromoteEntity={onPromoteEntity}
          onQuickResolveLoop={onQuickResolveLoop}
          onJumpWorkspace={onJumpWorkspace}
          onNotice={onNotice}
        />
      )}

      {copilotOpen &&
        (isMobile
          ? createPortal(
              <CopilotDrawer
                saveId={activeSave.meta.id}
                timelineRevision={activeSave.meta.timelineRevision}
                saveTitle={activeSave.meta.title}
                protagonistName={activeSave.state.protagonist.name}
                totalTurns={activeSave.totalTurns}
                isCompactViewport={isCompactViewport}
                isMobile={isMobile}
                enterToSend={enterToSend}
                onClose={() => onToggleCopilot(false)}
                onNotice={onNotice}
                onRevisionConflict={onRevisionConflict}
                onFillDirectorNote={handleCopilotFillNote}
                onApplyStateEvents={onApplyStateEvents}
              />,
              document.body,
            )
          : (
              <CopilotDrawer
                saveId={activeSave.meta.id}
                timelineRevision={activeSave.meta.timelineRevision}
                saveTitle={activeSave.meta.title}
                protagonistName={activeSave.state.protagonist.name}
                totalTurns={activeSave.totalTurns}
                isCompactViewport={isCompactViewport}
                isMobile={isMobile}
                enterToSend={enterToSend}
                onClose={() => onToggleCopilot(false)}
                onNotice={onNotice}
                onRevisionConflict={onRevisionConflict}
                onFillDirectorNote={handleCopilotFillNote}
                onApplyStateEvents={onApplyStateEvents}
              />
            ))}

      {deleteTarget && (
        <ConfirmDialog
          open
          title={`回退第 ${deleteTarget.turnIndex} ${terminology.turnUnit}`}
          description={`将移除第 ${deleteTarget.turnIndex} 回及之后全部回合、事件、记忆、卷宗、书签与关联研讨记录，时间线退回至第 ${Math.max(0, deleteTarget.turnIndex - 1)} 回，并恢复该回原输入与导演纸条。${hasUnsentDraft ? '当前未发送草稿将被覆盖。' : ''}`}
          confirmText={deletingTurn ? '回退中…' : '确认回退'}
          tone="danger"
          onClose={() => { if (!deletingTurn) setDeleteTarget(null); }}
          onConfirm={() => {
            const target = deleteTarget;
            setDeletingTurn(true);
            void onDeleteTurn(target).finally(() => {
              setDeleteTarget(null);
              setDeletingTurn(false);
            });
          }}
        />
      )}
    </div>
  );
});
