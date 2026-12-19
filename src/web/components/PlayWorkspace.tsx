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
  buildPluginDirectIntent,
  buildPluginIntentFromSdkInput,
  buildWidgetDirectIntent,
  buildWidgetSkillIntent,
  filterEnabledPluginStagedPayloads,
  type PluginDirectIntentInput,
  type TurnSubmitSource,
} from '../draft-submit.js';
import type {
  ActionPluginStateOp,
  PluginStageTurnPayloadPatch,
  TurnAttachmentRecord,
} from '../../shared/plugin-types.js';
import { useOptionalPluginRuntime } from '../plugins/plugin-runtime.js';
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
import { DirectoryDrawerPanel } from './PlayAuxPanels.js';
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
  const pluginRuntimeCtx = useOptionalPluginRuntime();
  const pluginRuntime = pluginRuntimeCtx?.runtime ?? null;
  const pluginRuntimeVersion = pluginRuntimeCtx?.version ?? 0;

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
  const [searchFocusNonce, setSearchFocusNonce] = useState(0);
  const readingAnchorTimerRef = useRef<number | null>(null);
  const scrollTargetRafRef = useRef<number | null>(null);

  useEffect(() => {
    if (!externalDraftOverride) return;
    setExternalDraft(externalDraftOverride);
  }, [externalDraftOverride]);

  const openSearchPanel = useCallback(() => {
    onSidePanelChange('search');
    setSearchFocusNonce((n) => n + 1);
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
      if (streaming) return;
      if ((ev.ctrlKey || ev.metaKey) && ev.shiftKey && ev.key.toLowerCase() === 'f') {
        ev.preventDefault();
        openSearchPanel();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [active, openSearchPanel, streaming]);

  useEffect(() => {
    if (!active) return;
    const onKey = (ev: KeyboardEvent) => {
      if (streaming) return;
      if ((ev.ctrlKey || ev.metaKey) && ev.shiftKey && ev.key.toLowerCase() === 'b') {
        ev.preventDefault();
        onToggleCopilot();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [active, onToggleCopilot, streaming]);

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

  const handleCopilotFillAction = useCallback((actionText: string) => {
    const clean = actionText.trim();
    if (!clean) return;
    draftNonceRef.current += 1;
    setExternalDraft({
      nonce: draftNonceRef.current,
      text: clean,
      appendText: true,
      openNote: false,
      toast: '灵感助手已把行动草案追加到主输入框（未发送）',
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

  const attachmentsByTurn = useMemo(() => {
    const map: Record<string, TurnAttachmentRecord[]> = {};
    for (const attachment of activeSave.attachments || []) {
      if (!map[attachment.turnId]) map[attachment.turnId] = [];
      map[attachment.turnId].push(attachment);
    }
    return map;
  }, [activeSave.attachments]);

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

  // v0.16: 暂存载荷按 `${source}:${extensionId}` 分槽（应用插件与同名世界包微件互不干扰）
  const [stagedPayloads, setStagedPayloads] = useState<Record<string, StagedWidgetTurnPayload>>({});
  const stagedPayloadsRef = useRef<Record<string, StagedWidgetTurnPayload>>({});
  const updateStagedPayloads = useCallback(
    (
      updater:
        | Record<string, StagedWidgetTurnPayload>
        | ((prev: Record<string, StagedWidgetTurnPayload>) => Record<string, StagedWidgetTurnPayload>),
    ) => {
      const next = typeof updater === 'function' ? updater(stagedPayloadsRef.current) : updater;
      stagedPayloadsRef.current = next;
      setStagedPayloads(next);
    },
    [],
  );
  useEffect(() => {
    updateStagedPayloads({});
  }, [activeSave.meta.id, clearStagedNonce, updateStagedPayloads]);

  const stagedExtensionIds = useMemo(
    () =>
      Object.values(stagedPayloads)
        .filter((s) => (s.source || 'worldpack_widget') === 'worldpack_widget')
        .map((s) => s.extensionId),
    [stagedPayloads],
  );
  const stagedPayloadList = useMemo(() => Object.values(stagedPayloads), [stagedPayloads]);

  const handleRemoveStagedPayload = useCallback(
    (slotKey: string) => {
      updateStagedPayloads((prev) => {
        if (!prev[slotKey]) return prev;
        const next = { ...prev };
        delete next[slotKey];
        return next;
      });
    },
    [updateStagedPayloads],
  );

  // 禁用/删除/熔断插件时清掉该插件未发暂存胶囊（绝不影响同名世界包微件）
  const enabledPluginIdsKey = useMemo(() => {
    if (!pluginRuntime) return '';
    return pluginRuntime
      .getPlugins()
      .filter((p) => p.enabled && p.valid && !p.circuitBroken)
      .map((p) => p.id)
      .sort()
      .join('|');
  }, [pluginRuntime, pluginRuntimeVersion]);
  useEffect(() => {
    if (!pluginRuntime) return;
    const enabled = new Set(enabledPluginIdsKey ? enabledPluginIdsKey.split('|') : []);
    updateStagedPayloads((prev) => filterEnabledPluginStagedPayloads(prev, enabled));
  }, [pluginRuntime, enabledPluginIdsKey, updateStagedPayloads]);

  // 同步应用插件暂存胶囊状态到 PluginClientRuntime（取消胶囊/切档后插件立即可感知）
  useEffect(() => {
    if (!pluginRuntime || !active) return;
    const pluginStagedMap: Record<
      string,
      {
        extensionContext?: { title?: string; content: string };
        extensionBadge?: {
          text: string;
          tone?: 'neutral' | 'success' | 'warn' | 'danger';
          spoiler?: boolean;
        };
        pluginStateOps?: Array<{
          stateKey: string;
          op: 'set' | 'remove';
          value?: unknown;
          promptText?: string;
          expiresAfterTurnIndex?: number | null;
        }>;
      }
    > = {};
    for (const slot of Object.values(stagedPayloads)) {
      if (slot.source !== 'application_plugin') continue;
      pluginStagedMap[slot.extensionId] = {
        ...(slot.extensionContext
          ? {
              extensionContext: {
                ...(slot.extensionContext.title ? { title: slot.extensionContext.title } : {}),
                content: slot.extensionContext.content,
              },
            }
          : {}),
        ...(slot.extensionBadge
          ? {
              extensionBadge: {
                text: slot.extensionBadge.text,
                ...(slot.extensionBadge.tone ? { tone: slot.extensionBadge.tone } : {}),
                ...(slot.extensionBadge.spoiler ? { spoiler: true } : {}),
              },
            }
          : {}),
        ...(slot.pluginStateOps?.length
          ? {
              pluginStateOps: slot.pluginStateOps.map((op) => ({
                stateKey: op.stateKey,
                op: op.op,
                ...(op.op === 'set' && op.value !== undefined ? { value: op.value } : {}),
                ...(op.op === 'set' && op.promptText !== undefined ? { promptText: op.promptText } : {}),
                ...(op.op === 'set' ? { expiresAfterTurnIndex: op.expiresAfterTurnIndex ?? null } : {}),
              })),
            }
          : {}),
      };
    }
    pluginRuntime.setStagedPayloads(pluginStagedMap);
  }, [pluginRuntime, active, stagedPayloads]);
  useEffect(() => {
    if (!pluginRuntime || !active) return;
    return () => {
      pluginRuntime.setStagedPayloads({});
    };
  }, [pluginRuntime, active]);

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
        const slotKey = `worldpack_widget:${extensionId}`;
        const prev = stagedPayloadsRef.current;
        const cur: StagedWidgetTurnPayload = prev[slotKey]
          ? { ...prev[slotKey], extensionTitle, source: 'worldpack_widget' }
          : { extensionId, extensionTitle, source: 'worldpack_widget' };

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
              cur.extensionBadge = {
                extensionId,
                text: bText,
                ...(tone ? { tone } : {}),
                ...(rawBadge.spoiler === true ? { spoiler: true } : {}),
              };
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
              (acc, [id, slot]) => (id === slotKey ? acc : acc + (slot.stagedStateEvents?.length ?? 0)),
              0,
            );
            if (otherCount + rawEvents.length > 20) {
              return { ok: false, error: '全回合暂存状态事件累计最多 20 条' };
            }
            cur.stagedStateEvents = rawEvents.slice(0, 20);
          }
        }

        const next = { ...prev };
        if (!cur.extensionContext && !cur.extensionBadge && !cur.stagedStateEvents?.length) {
          delete next[slotKey];
        } else {
          next[slotKey] = cur;
        }
        updateStagedPayloads(next);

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
      updateStagedPayloads,
    ],
  );

  // ==================== v0.16 应用插件宿主桥：暂存、直发与填入草稿 ====================

  const isPluginEnabledNow = useCallback(
    (pluginId: string): boolean => {
      if (!pluginRuntime) return false;
      return pluginRuntime
        .getPlugins()
        .some((p) => p.id === pluginId && p.enabled && p.valid && !p.circuitBroken);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pluginRuntime, pluginRuntimeVersion],
  );

  const handlePluginStageTurnPayload = useCallback(
    (
      pluginId: string,
      pluginTitle: string,
      patch: PluginStageTurnPayloadPatch,
    ): { ok: boolean; error?: string } => {
      if (!isPluginEnabledNow(pluginId)) {
        return { ok: false, error: '插件已停用、已熔断或不存在' };
      }
      if (streaming || Boolean(resyncingTurnId)) {
        return { ok: false, error: '当前回合推演或重同步期间无法暂存内容' };
      }
      if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
        return { ok: false, error: '暂存载荷必须为对象' };
      }
      const slotKey = `application_plugin:${pluginId}`;
      const prev = stagedPayloadsRef.current;
      const cur: StagedWidgetTurnPayload = prev[slotKey]
        ? { ...prev[slotKey], extensionTitle: pluginTitle, source: 'application_plugin' }
        : {
            extensionId: pluginId,
            extensionTitle: pluginTitle,
            source: 'application_plugin',
          };

      if ('extensionContext' in patch) {
        const rawCtx = patch.extensionContext;
        if (rawCtx === null) {
          delete cur.extensionContext;
        } else if (typeof rawCtx === 'string') {
          const content = rawCtx.trim().slice(0, 2000);
          if (content) {
            cur.extensionContext = {
              extensionId: pluginId,
              title: pluginTitle.slice(0, 80),
              content,
              source: 'application_plugin',
            };
          } else {
            delete cur.extensionContext;
          }
        } else if (rawCtx && typeof rawCtx === 'object') {
          const content =
            typeof rawCtx.content === 'string' ? rawCtx.content.trim().slice(0, 2000) : '';
          if (content) {
            cur.extensionContext = {
              extensionId: pluginId,
              title:
                typeof rawCtx.title === 'string' && rawCtx.title.trim()
                  ? rawCtx.title.trim().slice(0, 80)
                  : pluginTitle.slice(0, 80),
              content,
              source: 'application_plugin',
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
          if (bText) {
            cur.extensionBadge = { extensionId: pluginId, text: bText, source: 'application_plugin' };
          } else {
            delete cur.extensionBadge;
          }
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
            cur.extensionBadge = {
              extensionId: pluginId,
              text: bText,
              source: 'application_plugin',
              ...(tone ? { tone } : {}),
              ...(rawBadge.spoiler === true ? { spoiler: true } : {}),
            };
          } else {
            delete cur.extensionBadge;
          }
        }
      }

      if ('pluginStateOps' in patch) {
        const rawOps = patch.pluginStateOps;
        if (rawOps === null || (Array.isArray(rawOps) && rawOps.length === 0)) {
          delete cur.pluginStateOps;
        } else if (Array.isArray(rawOps)) {
          const otherCount = Object.entries(prev).reduce(
            (acc, [id, slot]) =>
              id === slotKey ? acc : acc + (slot.pluginStateOps?.length ?? 0),
            0,
          );
          if (otherCount + rawOps.length > 20) {
            return { ok: false, error: '全回合暂存插件状态操作累计最多 20 条' };
          }
          const built: ActionPluginStateOp[] = [];
          for (const rawOp of rawOps.slice(0, 20)) {
            if (!rawOp || typeof rawOp.stateKey !== 'string') {
              return { ok: false, error: '插件状态操作 stateKey 非法' };
            }
            const stateKey = rawOp.stateKey.trim().slice(0, 80);
            if (!stateKey) {
              return { ok: false, error: '插件状态操作 stateKey 不能为空' };
            }
            if (rawOp.op === 'set') {
              const exp = rawOp.expiresAfterTurnIndex;
              built.push({
                pluginId,
                stateKey,
                op: 'set',
                ...(rawOp.value !== undefined ? { value: rawOp.value } : {}),
                ...(typeof rawOp.promptText === 'string'
                  ? { promptText: rawOp.promptText.slice(0, 2000) }
                  : {}),
                expiresAfterTurnIndex:
                  typeof exp === 'number' && Number.isInteger(exp) && exp >= 0 && exp <= 10_000_000
                    ? exp
                    : null,
              });
            } else if (rawOp.op === 'remove') {
              built.push({ pluginId, stateKey, op: 'remove', expiresAfterTurnIndex: null });
            } else {
              return { ok: false, error: '插件状态操作 op 非法' };
            }
          }
          if (built.length > 0) cur.pluginStateOps = built;
          else delete cur.pluginStateOps;
        }
      }

      const next = { ...prev };
      if (
        !cur.extensionContext &&
        !cur.extensionBadge &&
        !cur.pluginStateOps?.length
      ) {
        delete next[slotKey];
      } else {
        next[slotKey] = cur;
      }
      updateStagedPayloads(next);

      if (typeof patch?.text === 'string' && patch.text.trim()) {
        draftNonceRef.current += 1;
        setExternalDraft({
          nonce: draftNonceRef.current,
          text: patch.text.slice(0, 4000),
          onlyIfEmpty: patch.overwriteText !== true,
          toast: `插件「${pluginTitle}」已暂存本回合内容`,
        });
      }
      return { ok: true };
    },
    [isPluginEnabledNow, streaming, resyncingTurnId, updateStagedPayloads],
  );

  const handlePluginSubmitAction = useCallback(
    async (
      pluginId: string,
      input: PluginDirectIntentInput,
    ): Promise<{ ok: boolean; error?: string }> => {
      if (!isPluginEnabledNow(pluginId)) {
        return { ok: false, error: '插件已停用、已熔断或不存在' };
      }
      if (streaming || Boolean(resyncingTurnId)) {
        return { ok: false, error: '当前回合正在推演或重同步场记中，请稍候' };
      }
      if (aftermathPending) {
        return {
          ok: false,
          error:
            aftermathPhase === 'uncertain'
              ? '暂时无法确认后台进度，请先重新检查状态'
              : '上一轮场记正在结算中，请稍候完成后再提交',
        };
      }
      if (!input || typeof input.text !== 'string' || !input.text.trim()) {
        return { ok: false, error: '行动内容不能为空' };
      }
      // 插件一键直发仅发送自身 pluginId 的载荷，绝不吞并同名微件或其它插件暂存胶囊
      const sdkIntent = buildPluginIntentFromSdkInput(pluginId, input);
      const direct = buildPluginDirectIntent(sdkIntent, pluginId, activeSave.meta.id, getUiStateCache());
      return handleSubmitAndScroll(
        { ...direct, directorMode: direct.directorMode ?? directorMode },
        { source: 'plugin_action', clearDraft: false },
      );
    },
    [
      isPluginEnabledNow,
      streaming,
      resyncingTurnId,
      aftermathPending,
      aftermathPhase,
      activeSave.meta.id,
      directorMode,
      handleSubmitAndScroll,
    ],
  );

  useEffect(() => {
    if (!pluginRuntime || !active) return;
    return pluginRuntime.registerHostBridge({
      stageTurnPayload: (pluginId, pluginTitle, patch) =>
        Promise.resolve(handlePluginStageTurnPayload(pluginId, pluginTitle, patch)),
      submitAction: (pluginId, intent) => handlePluginSubmitAction(pluginId, intent),
      fillInput: (text: string) => {
        draftNonceRef.current += 1;
        setExternalDraft({
          nonce: draftNonceRef.current,
          text: String(text ?? '').slice(0, 4000),
          toast: '插件已填入行动草稿，可直接微调或发送',
        });
        return { ok: true };
      },
    });
  }, [pluginRuntime, active, handlePluginStageTurnPayload, handlePluginSubmitAction]);

  const streamingCardMinHeight =
    streaming && scrollMode === 'lock_turn_start'
      ? Math.max(360, (mainScrollRef.current?.clientHeight ?? 620) - 48)
      : undefined;

  const renderAuxPanelBody = () => (
    <DirectoryDrawerPanel
      saveId={activeSave.meta.id}
      totalTurns={activeSave.totalTurns}
      timelineRevision={activeSave.meta.timelineRevision}
      contentRevision={activeSave.meta.contentRevision}
      volumes={activeSave.l2Volumes}
      bookmarks={bookmarks}
      initialTab={sidePanel === 'bookmarks' ? 'bookmarks' : 'toc'}
      focusSearch={sidePanel === 'search'}
      focusSearchNonce={searchFocusNonce}
      onJumpToTurnByIndex={(turnIndex) => onJumpToTurn(turnIndex)}
      onJumpToTocEntry={(entry) => {
        onJumpToTurn(entry.turnIndex);
        flashTurn(entry.turnId);
      }}
      onOpenBookmark={(entry) => {
        onOpenBookmark(entry);
        flashTurn(entry.turnId);
      }}
      onOpenSearchHit={(hit) => {
        onOpenSearchHit(hit);
        flashTurn(hit.turnId);
      }}
      onUpdateBookmark={onUpdateBookmark}
      onDeleteBookmark={onDeleteBookmark}
      onNotice={onNotice}
      onClose={() => onSidePanelChange(null)}
    />
  );

  return (
    <div
      className={`relative flex min-h-0 flex-1 overflow-hidden ${
        ambientUrl && !immersiveChrome ? 'df-play-ambience-active' : ''
      } ${ambience.transparentBubble ? 'df-transparent-bubble' : ''}`}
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
            <div
              className="df-popover df-popover-in absolute right-0 top-0 z-30 flex h-full w-[380px] max-w-full flex-col overflow-hidden border-l p-3 text-xs shadow-2xl"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              {renderAuxPanelBody()}
            </div>
          </>
        )}

        {/* 移动端 Bottom Sheet 阅读工具箱（Portal 挂载于 body，彻底避免被底部导航栏遮挡） */}
        {isMobile &&
          sidePanel &&
          !streaming &&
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
                <div className="flex min-h-0 flex-1 flex-col overflow-hidden px-3.5 pb-3 pt-1 text-xs">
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
                  attachments={attachmentsByTurn[turn.id]}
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
              persona={activeSave.meta.persona}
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
          persona={activeSave.meta.persona}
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
                onFillActionText={handleCopilotFillAction}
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
                onFillActionText={handleCopilotFillAction}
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
