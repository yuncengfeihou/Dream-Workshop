import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  BookOpen,
  Brain,
  Check,
  FileText,
  List,
  Menu,
  MoreHorizontal,
  Palette,
  PanelRight,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { DEFAULT_GLOBAL_TEXT_RULES, mergeTextRules } from '../shared/text-rules.js';
import { interpolateProtagonistPlaceholders } from '../shared/protagonist-placeholders.js';
import { THEME_PRESETS } from '../shared/themes.js';
import {
  DEFAULT_UI_AMBIENCE,
  DEFAULT_UI_INPUT,
  DEFAULT_UI_SHELF,
  DEFAULT_UI_THEME_PREF,
  type SaveUiStateRecord,
  type UiAmbienceSettings,
  type UiInputSettings,
  type UiShelfSettings,
  type UiStatePatch,
} from '../shared/ui-state.js';
import type {
  ActionIntent,
  BookmarkListEntry,
  CreateSavePersonaInput,
  DirectorMode,
  DomainEventPayload,
  LiveWorldState,
  PipelineNotice,
  PlayerPersona,
  PresetDocument,
  ProseSearchHit,
  SavePersonaSource,
  TextTransformRule,
  ThemePresetId,
  TurnRecord,
  TurnSSEEvent,
  TurnTraceStep,
  UiColorMode,
} from '../shared/types.js';
import {
  api,
  ApiHttpError,
  assetUrl,
  streamRegenerateTurn,
  streamTurn,
  type EngineSettingsPayload,
  type PresetUsageInfo,
  type PromoteEntityPayload,
  type SaveDetailPayload,
  type SaveListItem,
  type WorldPackListItem,
} from './api.js';
import { reduceActiveSave, type ActiveSaveMergeAction } from './saveStateReducer.js';
import { formatLintIssueForUi, formatLintIssueMessage } from './domainLabels.js';
import { selectHeadTurn } from './turn-selection.js';
import {
  applyPersistentDirectorPrefs,
  resolveUiStateAfterSubmission,
  type TurnSubmissionIdentity,
  type TurnSubmitSource,
} from './draft-submit.js';
import { clientLog, setLogContext } from './logger.js';
import { AmbientBackdrop } from './components/AmbientBackdrop.js';
import type { ExternalActionDraft } from './components/ActionDock.js';
import { AppearancePanel } from './components/AppearancePanel.js';
import { DfSelect } from './components/DfSelect.js';
import { useConfirmDialog, useEscapeKey } from './components/DialogModal.js';
import type { SettingsJumpRequest } from './components/InspectorSettingsWorkspace.js';
import { LibraryWorkspace } from './components/LibraryWorkspace.js';
import { PersonaManagerModal } from './components/PersonaManagerModal.js';
import { NavRail, type WorkspaceId } from './components/NavRail.js';
import { NoticeHistoryModal, NoticePopupStack } from './components/NoticePopupStack.js';
import { PlayWorkspace, type PlaySidePanel } from './components/PlayWorkspace.js';
import {
  createAftermathWatcher,
  isAftermathBlocking,
  type AftermathWatchPhase,
  type AftermathWatcher,
} from './aftermath-watcher.js';
import type { StudioSection, WorldPackStudioTab } from './components/StudioWorkspace.js';
import { TurnInspectModal } from './components/TurnInspectModal.js';
import type { LiveContextInfo, LiveUsageInfo } from './components/TurnTelemetryBar.js';
import { PluginFloatingHost } from './components/PluginFloatingHost.js';
import {
  PluginRuntimeProvider,
  type PluginRuntimeSnapshot,
} from './plugins/plugin-runtime.js';
import type {
  ProjectedPluginState,
  TurnAttachmentRecord,
} from '../shared/plugin-types.js';
import {
  applyUiThemeToDocument,
  resolveUiTheme,
  runThemeRippleTransition,
  type ProseScalePreset,
  type ReadingFontOverride,
  type ThemeTransitionOrigin,
} from './theme.js';
import {
  cancelSaveUiStatePending,
  flushSaveUiState,
  getSaveUiStateCache,
  getUiStateCache,
  loadUiState,
  queueSaveUiStatePatch,
  queueUiStatePatch,
  setSaveUiStateCache,
  setUiStateCache,
} from './uiState.js';

const EMPTY_TRACE_STEPS: TurnTraceStep[] = [];
const EMPTY_PLUGIN_STATES: ProjectedPluginState[] = [];
const EMPTY_ATTACHMENTS: TurnAttachmentRecord[] = [];

const InspectorSettingsWorkspace = React.lazy(() =>
  import('./components/InspectorSettingsWorkspace.js').then((m) => ({ default: m.InspectorSettingsWorkspace })),
);
const MemoryDagWorkspace = React.lazy(() =>
  import('./components/MemoryDagWorkspace.js').then((m) => ({ default: m.MemoryDagWorkspace })),
);
const StudioWorkspace = React.lazy(() =>
  import('./components/StudioWorkspace.js').then((m) => ({ default: m.StudioWorkspace })),
);

const WorkspaceLazyFallback: React.FC = () => (
  <div
    className="df-canvas flex flex-1 flex-col items-center justify-center gap-2.5 p-8 text-xs"
    style={{ color: 'var(--text-muted)' }}
  >
    <div
      className="h-5 w-5 animate-spin rounded-full border-2 border-t-transparent"
      style={{ borderColor: 'var(--accent-primary)', borderTopColor: 'transparent' }}
    />
    <span>正在加载工作区…</span>
  </div>
);

interface NewSavePersonaDraftState {
  mode: SavePersonaSource;
  name: string;
  profile: string;
  globalPersonaId: string;
  initialBaseAge: string;
}

const EMPTY_NEW_SAVE_PERSONA_DRAFT: NewSavePersonaDraftState = {
  mode: 'worldpack_default',
  name: '',
  profile: '',
  globalPersonaId: '',
  initialBaseAge: '',
};

export function resolveInitialDrawerOpen({
  viewportWidth,
  sidebarDefaultOpen,
}: {
  viewportWidth: number;
  sidebarDefaultOpen?: boolean;
}): boolean {
  return viewportWidth >= 1100 && sidebarDefaultOpen !== false;
}

export interface AppProps {
  authRequired?: boolean;
  onLogout?: () => void;
}

export const App: React.FC<AppProps> = ({ authRequired = false, onLogout }) => {
  const [workspace, setWorkspace] = useState<WorkspaceId>('play');
  const [viewportWidth, setViewportWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1440,
  );
  const [railCollapsed, setRailCollapsed] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < 1200 : false,
  );
  const [drawerOpen, setDrawerOpen] = useState<boolean>(() =>
    resolveInitialDrawerOpen({ viewportWidth: typeof window !== 'undefined' ? window.innerWidth : 1440 }),
  );
  const [newSaveModalOpen, setNewSaveModalOpen] = useState(false);
  const [newSavePreferredWpId, setNewSavePreferredWpId] = useState<string | null>(null);
  const [newSaveTitle, setNewSaveTitle] = useState('');
  const [newSavePresetId, setNewSavePresetId] = useState('');
  const [newSavePreviewKey, setNewSavePreviewKey] = useState<string | null>(null);
  const [newSavePersonaDraft, setNewSavePersonaDraft] = useState<NewSavePersonaDraftState>(EMPTY_NEW_SAVE_PERSONA_DRAFT);
  const [newSavePersonas, setNewSavePersonas] = useState<PlayerPersona[]>([]);
  const [newSavePersonaManagerOpen, setNewSavePersonaManagerOpen] = useState(false);
  const [customOpeningWpId, setCustomOpeningWpId] = useState<string | null>(null);
  const [customOpeningScenarioId, setCustomOpeningScenarioId] = useState('');
  const [customOpeningTitle, setCustomOpeningTitle] = useState('');
  const [customOpeningLocation, setCustomOpeningLocation] = useState('');
  const [customOpeningWeather, setCustomOpeningWeather] = useState('');
  const [customOpeningContent, setCustomOpeningContent] = useState('');
  const [copilotOpen, setCopilotOpen] = useState(false);
  const [playAuxPanel, setPlayAuxPanel] = useState<PlaySidePanel>(null);
  const [mobileAppearanceOpen, setMobileAppearanceOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [mobilePlayMenuOpen, setMobilePlayMenuOpen] = useState(false);
  const [coverImgError, setCoverImgError] = useState(false);
  const [confirmDeleteSaveId, setConfirmDeleteSaveId] = useState<string | null>(null);
  const [deletingSaveId, setDeletingSaveId] = useState<string | null>(null);
  const [renamingSaveId, setRenamingSaveId] = useState<string | null>(null);
  const [renameSaveDraft, setRenameSaveDraft] = useState('');
  const [renamingBusy, setRenamingBusy] = useState(false);
  const [saveMenuScope, setSaveMenuScope] = useState<'current' | 'all'>('current');
  const [expandedWorkIds, setExpandedWorkIds] = useState<Record<string, boolean>>({});
  const [importingHeaderSave, setImportingHeaderSave] = useState(false);
  const headerSaveImportRef = useRef<HTMLInputElement>(null);
  const [studioSection, setStudioSection] = useState<StudioSection>('world');
  const [studioMobileSubViewActive, setStudioMobileSubViewActive] = useState(false);
  const [switchingOpening, setSwitchingOpening] = useState(false);
  const isMobile = viewportWidth < 768;
  const [directorMode, setDirectorMode] = useState<DirectorMode>('turbo');
  const { confirm, confirmDialog } = useConfirmDialog();

  const prevWidthRef = useRef<number>(viewportWidth);

  useEffect(() => {
    const onResize = () => {
      const w = window.innerWidth;
      const prev = prevWidthRef.current;
      prevWidthRef.current = w;
      setViewportWidth(w);
      if (w < 1200) setRailCollapsed(true);
      if (w >= 768) {
        setMobileNavOpen(false);
        setMobilePlayMenuOpen(false);
      }
      if (prev >= 1100 && w < 1100) setDrawerOpen(false);
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEscapeKey(() => setNewSaveModalOpen(false), newSaveModalOpen && !newSavePersonaManagerOpen);

  const initialPref = DEFAULT_UI_THEME_PREF;
  const [themeOverride, setThemeOverride] = useState<ThemePresetId | 'auto'>(initialPref.themePreset);
  const [colorModeOverride, setColorModeOverride] = useState<UiColorMode | undefined>(initialPref.colorMode);
  const [readingFont, setReadingFont] = useState<ReadingFontOverride>(initialPref.readingFont);
  const [proseScale, setProseScale] = useState<ProseScalePreset>(initialPref.proseScale);
  const [ambience, setAmbience] = useState<UiAmbienceSettings>({ ...DEFAULT_UI_AMBIENCE });
  const [inputSettings, setInputSettings] = useState<UiInputSettings>({ ...DEFAULT_UI_INPUT });
  const [shelf, setShelf] = useState<UiShelfSettings>({ ...DEFAULT_UI_SHELF });
  const shelfRef = useRef(shelf);
  shelfRef.current = shelf;
  const [bookmarks, setBookmarks] = useState<BookmarkListEntry[]>([]);
  const bookmarksRef = useRef<BookmarkListEntry[]>(bookmarks);
  const bookmarkedTurnIds = useMemo(
    () => new Set(bookmarks.map((b) => b.turnId)),
    [bookmarks],
  );
  const [scrollTarget, setScrollTarget] = useState<{
    saveId: string;
    turnIndex: number;
    turnId?: string;
    offset: number;
    atBottom?: boolean;
    nonce: number;
  } | null>(null);
  const [externalDraftOverride, setExternalDraftOverride] = useState<ExternalActionDraft | null>(null);
  const [hasUnsentDraft, setHasUnsentDraft] = useState(false);
  const [clearStagedNonce, setClearStagedNonce] = useState(0);
  const externalDraftNonceRef = useRef(0);

  const [worldpacks, setWorldpacks] = useState<WorldPackListItem[]>([]);
  const [presets, setPresets] = useState<PresetDocument[]>([]);
  const [presetUsage, setPresetUsage] = useState<Record<string, PresetUsageInfo>>({});
  const [defaultGeneralPresetId, setDefaultGeneralPresetId] = useState<string | null>(null);
  const [saves, setSaves] = useState<SaveListItem[]>([]);
  const [activeSave, setActiveSave] = useState<SaveDetailPayload | null>(null);
  const dispatchActiveSave = useCallback((action: ActiveSaveMergeAction) => {
    setActiveSave((prev) => reduceActiveSave(prev, action));
  }, []);
  const rememberActiveSave = useCallback((saveId: string | null) => {
    const uiState = getUiStateCache();
    if (!uiState || uiState.activeSaveId === saveId) return;
    const next = { ...uiState, activeSaveId: saveId };
    setUiStateCache(next);
    queueUiStatePatch({ activeSaveId: saveId });
  }, []);
  const [settings, setSettings] = useState<EngineSettingsPayload | null>(null);
  const [globalTextRules, setGlobalTextRules] = useState<TextTransformRule[]>(DEFAULT_GLOBAL_TEXT_RULES);

  const [streaming, setStreaming] = useState(false);
  const [streamingSaveId, setStreamingSaveId] = useState<string | null>(null);

  useEffect(() => {
    if (streaming) setPlayAuxPanel(null);
  }, [streaming]);
  const [aftermathPhase, setAftermathPhase] = useState<AftermathWatchPhase>('idle');
  const [aftermathStage, setAftermathStage] = useState('');
  const [aftermathElapsedSec, setAftermathElapsedSec] = useState(0);
  const aftermathSyncing = aftermathPhase !== 'idle';
  const aftermathLocked = isAftermathBlocking(aftermathPhase);
  const [resyncingTurnId, setResyncingTurnId] = useState<string | null>(null);
  const [repairingTurnId, setRepairingTurnId] = useState<string | null>(null);
  const [stageMessage, setStageMessage] = useState('');
  const [traceSteps, setTraceSteps] = useState<TurnTraceStep[]>([]);
  const [streamingUserInput, setStreamingUserInput] = useState('');
  const [streamingThinking, setStreamingThinking] = useState('');
  const [streamingThinkingStartedAt, setStreamingThinkingStartedAt] = useState<number | null>(null);
  const [streamingProse, setStreamingProse] = useState('');
  const [streamingStartedAt, setStreamingStartedAt] = useState<number | null>(null);
  const [liveContext, setLiveContext] = useState<LiveContextInfo | null>(null);
  const [liveUsage, setLiveUsage] = useState<LiveUsageInfo | null>(null);
  const [quickInspectTarget, setQuickInspectTarget] = useState<{
    turnId: string;
    turnIndex: number;
    tab?: 'trace' | 'entities' | 'memories' | 'prompt';
  } | null>(null);
  const [settingsJump, setSettingsJump] = useState<SettingsJumpRequest | null>(null);
  const [activePopups, setActivePopups] = useState<PipelineNotice[]>([]);
  const [noticeHistory, setNoticeHistory] = useState<PipelineNotice[]>([]);
  const [noticeModalOpen, setNoticeModalOpen] = useState(false);
  const [globalToast, setGlobalToast] = useState<string | null>(null);
  const globalToastTimerRef = useRef<number | null>(null);

  const [loadingOlderTurns, setLoadingOlderTurns] = useState(false);
  const [loadingNewerTurns, setLoadingNewerTurns] = useState(false);

  const aftermathWatcherRef = useRef<AftermathWatcher | null>(null);
  const streamAbortRef = useRef<AbortController | null>(null);
  const seenNoticeIdsRef = useRef<Set<string>>(new Set());
  const proseBufRef = useRef('');
  const proseRafRef = useRef<number | null>(null);
  const thinkingBufRef = useRef('');
  const thinkingRafRef = useRef<number | null>(null);
  const thinkingStartedAtRef = useRef<number | null>(null);
  const activeSaveIdRef = useRef<string | null>(null);
  const activeSaveRef = useRef<SaveDetailPayload | null>(null);
  const loadingOlderRef = useRef(false);
  const loadingNewerRef = useRef(false);
  const saveReqSeqRef = useRef(0);
  const pendingSwitchSaveIdRef = useRef<string | null>(null);
  const streamingRef = useRef(streaming);
  const aftermathSyncingRef = useRef(aftermathSyncing);
  const aftermathPhaseRef = useRef(aftermathPhase);
  const watchBackgroundAftermathRef = useRef<(saveId: string, initialStage?: string) => void>(() => {});
  const widgetStateWriteInFlightRef = useRef(false);
  const directorModeRef = useRef(directorMode);
  const resyncingTurnIdRef = useRef(resyncingTurnId);
  const submitInFlightRef = useRef(false);
  const submitSeqRef = useRef(0);
  const draftVersionRef = useRef<Map<string, number>>(new Map());

  const getDraftVersion = useCallback((saveId: string): number => {
    return draftVersionRef.current.get(saveId) ?? 0;
  }, []);
  const bumpDraftVersion = useCallback((saveId: string): number => {
    const next = getDraftVersion(saveId) + 1;
    draftVersionRef.current.set(saveId, next);
    return next;
  }, [getDraftVersion]);

  activeSaveIdRef.current = activeSave?.meta.id ?? null;
  activeSaveRef.current = activeSave;
  bookmarksRef.current = bookmarks;
  streamingRef.current = streaming;
  aftermathSyncingRef.current = aftermathSyncing;
  aftermathPhaseRef.current = aftermathPhase;
  directorModeRef.current = directorMode;
  resyncingTurnIdRef.current = resyncingTurnId;

  const pushToast = useCallback((message: string) => {
    setGlobalToast(message);
    if (globalToastTimerRef.current !== null) {
      window.clearTimeout(globalToastTimerRef.current);
    }
    globalToastTimerRef.current = window.setTimeout(() => {
      globalToastTimerRef.current = null;
      setGlobalToast((cur) => (cur === message ? null : cur));
    }, 2600);
  }, []);

  const pushNotice = useCallback((notice: PipelineNotice) => {
    if (seenNoticeIdsRef.current.has(notice.id)) return;
    seenNoticeIdsRef.current.add(notice.id);
    setActivePopups((prev) => [notice, ...prev].slice(0, 8));
    setNoticeHistory((prev) => [...prev, notice].slice(-100));
  }, []);

  const pushErrorNotice = useCallback(
    (stage: string, title: string, err: unknown, turnId?: string) => {
      pushNotice({
        id: `ntc_err_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        level: 'error',
        stage,
        title,
        detail: err instanceof Error ? err.message : String(err),
        turnId,
        createdAt: Date.now(),
      });
    },
    [pushNotice],
  );

  const resetAftermathWatch = useCallback(() => {
    aftermathWatcherRef.current?.stop();
    aftermathPhaseRef.current = 'idle';
    aftermathSyncingRef.current = false;
    setAftermathPhase('idle');
    setAftermathStage('');
    setAftermathElapsedSec(0);
  }, []);

  const notifyStreamingBlocked = useCallback(
    (stage: string, title: string) => {
      pushNotice({
        id: `ntc_stream_busy_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        level: 'warn',
        stage,
        title,
        detail: '请等待当前回合推演完成，或先点击「中止」后再操作。',
        createdAt: Date.now(),
      });
    },
    [pushNotice],
  );

  const flushProseBuffer = useCallback(() => {
    if (proseRafRef.current !== null) {
      window.cancelAnimationFrame(proseRafRef.current);
      proseRafRef.current = null;
    }
    const chunk = proseBufRef.current;
    if (chunk) {
      proseBufRef.current = '';
      setStreamingProse((prev) => prev + chunk);
    }
  }, []);

  const scheduleProseDelta = useCallback((delta: string) => {
    proseBufRef.current += delta;
    if (proseRafRef.current === null) {
      proseRafRef.current = window.requestAnimationFrame(() => {
        proseRafRef.current = null;
        const chunk = proseBufRef.current;
        if (chunk) {
          proseBufRef.current = '';
          setStreamingProse((prev) => prev + chunk);
        }
      });
    }
  }, []);

  const flushThinkingBuffer = useCallback(() => {
    if (thinkingRafRef.current !== null) {
      window.cancelAnimationFrame(thinkingRafRef.current);
      thinkingRafRef.current = null;
    }
    const chunk = thinkingBufRef.current;
    if (chunk) {
      thinkingBufRef.current = '';
      setStreamingThinking((prev) => prev + chunk);
    }
  }, []);

  const scheduleThinkingDelta = useCallback((delta: string) => {
    if (!thinkingStartedAtRef.current) {
      const now = Date.now();
      thinkingStartedAtRef.current = now;
      setStreamingThinkingStartedAt(now);
    }
    thinkingBufRef.current += delta;
    if (thinkingRafRef.current === null) {
      thinkingRafRef.current = window.requestAnimationFrame(() => {
        thinkingRafRef.current = null;
        const chunk = thinkingBufRef.current;
        if (chunk) {
          thinkingBufRef.current = '';
          setStreamingThinking((prev) => prev + chunk);
        }
      });
    }
  }, []);

  useEffect(() => {
    return () => {
      aftermathWatcherRef.current?.stop();
      if (proseRafRef.current !== null) window.cancelAnimationFrame(proseRafRef.current);
      if (thinkingRafRef.current !== null) window.cancelAnimationFrame(thinkingRafRef.current);
      if (globalToastTimerRef.current !== null) window.clearTimeout(globalToastTimerRef.current);
    };
  }, []);

  // P3.3 声明式题材皮肤与中文字体解析实时注入
  const resolvedTheme = useMemo(
    () =>
      resolveUiTheme(activeSave?.worldPackMeta.uiConfig, {
        themePreset: themeOverride,
        colorMode: colorModeOverride,
        readingFont,
        proseScale,
      }),
    [activeSave?.worldPackMeta.uiConfig, themeOverride, colorModeOverride, readingFont, proseScale],
  );

  useLayoutEffect(() => {
    applyUiThemeToDocument(resolvedTheme);
    document.title = `造梦工坊${
      activeSave ? ` · ${activeSave.worldPackMeta.title}` : ''
    }`;
  }, [resolvedTheme, activeSave?.worldPackMeta.title]);

  const persistPref = (patch: Partial<{
    themePreset: ThemePresetId | 'auto';
    colorMode: UiColorMode | undefined;
    readingFont: ReadingFontOverride;
    proseScale: ProseScalePreset;
  }>) => {
    const themePatch: NonNullable<UiStatePatch['theme']> = {};
    if ('themePreset' in patch && patch.themePreset !== undefined) {
      themePatch.themePreset = patch.themePreset;
    }
    if ('colorMode' in patch) {
      themePatch.colorMode = patch.colorMode ?? null;
    }
    if ('readingFont' in patch && patch.readingFont !== undefined) {
      themePatch.readingFont = patch.readingFont;
    }
    if ('proseScale' in patch && patch.proseScale !== undefined) {
      themePatch.proseScale = patch.proseScale;
    }
    if (Object.keys(themePatch).length === 0) return;
    queueUiStatePatch({ theme: themePatch });
  };

  const handleThemeOverrideChange = (val: ThemePresetId | 'auto', origin?: ThemeTransitionOrigin) => {
    runThemeRippleTransition(origin, () => {
      setThemeOverride(val);
    });
    persistPref({ themePreset: val });
  };

  const handleColorModeChange = (mode: UiColorMode, origin?: ThemeTransitionOrigin) => {
    runThemeRippleTransition(origin, () => {
      setColorModeOverride(mode);
    });
    persistPref({ colorMode: mode });
  };

  const handleReadingFontChange = (font: ReadingFontOverride) => {
    setReadingFont(font);
    persistPref({ readingFont: font });
  };

  const handleProseScaleChange = (scale: ProseScalePreset) => {
    setProseScale(scale);
    persistPref({ proseScale: scale });
  };

  const resolveDetailAndReadingTarget = useCallback(
    async (
      saveId: string,
      detail: SaveDetailPayload,
      restoreReading: boolean,
      isStillValid: () => boolean,
    ): Promise<{
      detail: SaveDetailPayload;
      target: {
        saveId: string;
        turnIndex: number;
        turnId?: string;
        offset: number;
        atBottom?: boolean;
        nonce: number;
      } | null;
    }> => {
      setSaveUiStateCache(saveId, detail.uiState);
      if (!restoreReading) return { detail, target: null };
      const ui = detail.uiState;
      const headId = detail.meta.headTurnId;
      if (ui.readingAtBottom || !ui.readingTurnId || ui.readingTurnId === headId) {
        return {
          detail,
          target: {
            saveId,
            turnIndex: detail.totalTurns,
            turnId: headId,
            offset: 0,
            atBottom: true,
            nonce: Date.now(),
          },
        };
      }
      const inLoaded = detail.turns.find((t) => t.id === ui.readingTurnId);
      if (inLoaded) {
        return {
          detail,
          target: {
            saveId,
            turnIndex: inLoaded.turnIndex,
            turnId: inLoaded.id,
            offset: ui.readingOffset,
            atBottom: false,
            nonce: Date.now(),
          },
        };
      }
      try {
        const treeRes = await api.getSaveTree(saveId);
        if (!isStillValid()) return { detail, target: null };
        const matched = treeRes.tree.find((n) => n.id === ui.readingTurnId);
        if (matched) {
          const page = await api.getSaveTurns(saveId, {
            aroundTurnIndex: matched.turnIndex,
            radius: 15,
          });
          if (!isStillValid() || page.timelineRevision !== detail.meta.timelineRevision) {
            return { detail, target: null };
          }
          const pagedDetail: SaveDetailPayload = {
            ...detail,
            meta: {
              ...detail.meta,
              contentRevision: Math.max(detail.meta.contentRevision, page.contentRevision),
            },
            turns: page.turns,
            eventsByTurn: page.eventsByTurn,
            totalTurns: page.totalTurns,
            hasMoreBefore: page.hasMoreBefore,
            hasMoreAfter: page.hasMoreAfter,
            oldestLoadedTurnIndex: page.oldestLoadedTurnIndex,
            newestLoadedTurnIndex: page.newestLoadedTurnIndex,
          };
          return {
            detail: pagedDetail,
            target: {
              saveId,
              turnIndex: matched.turnIndex,
              turnId: matched.id,
              offset: ui.readingOffset,
              atBottom: false,
              nonce: Date.now(),
            },
          };
        }
      } catch {
        // 阅读锚点定位失败时回退至 HEAD
      }
      return {
        detail,
        target: {
          saveId,
          turnIndex: detail.totalTurns,
          turnId: headId,
          offset: 0,
          atBottom: true,
          nonce: Date.now(),
        },
      };
    },
    [],
  );

  const refreshActiveSave = useCallback(
    async (
      saveId: string,
      options?: { preserveWindow?: boolean; restoreReading?: boolean; onlyIfCurrent?: boolean },
    ) => {
      const onlyIfCurrent = Boolean(options?.onlyIfCurrent);
      if (onlyIfCurrent) {
        const targetId = pendingSwitchSaveIdRef.current ?? activeSaveIdRef.current;
        if (targetId !== saveId) return;
      } else {
        pendingSwitchSaveIdRef.current = saveId;
        if (activeSaveIdRef.current && activeSaveIdRef.current !== saveId) {
          resetAftermathWatch();
          loadingOlderRef.current = false;
          setLoadingOlderTurns(false);
          loadingNewerRef.current = false;
          setLoadingNewerTurns(false);
        }
      }
      const seq = ++saveReqSeqRef.current;
      try {
        const [detail, svRes] = await Promise.all([api.getSave(saveId), api.listSaves()]);
        if (seq !== saveReqSeqRef.current) return;
        if (onlyIfCurrent && activeSaveIdRef.current !== saveId) return;

        const resolved = await resolveDetailAndReadingTarget(
          saveId,
          detail,
          Boolean(options?.restoreReading),
          () => seq === saveReqSeqRef.current && (!onlyIfCurrent || activeSaveIdRef.current === saveId),
        );
        if (seq !== saveReqSeqRef.current) return;
        if (onlyIfCurrent && activeSaveIdRef.current !== saveId) return;
        const nextDetail = resolved.detail;
        if (options?.restoreReading) {
          setScrollTarget(resolved.target);
        }
        setHasUnsentDraft(
          Boolean(nextDetail.uiState.draftText.trim() || nextDetail.uiState.draftDirectorNote.trim()),
        );
        if (onlyIfCurrent && activeSaveIdRef.current !== saveId) return;
        dispatchActiveSave({
          type: 'REPLACE_DETAIL',
          detail: nextDetail,
          preserveWindow: Boolean(options?.preserveWindow),
        });
        rememberActiveSave(saveId);
        setSaves(svRes.saves);
        const watchState = aftermathWatcherRef.current?.getState();
        if (nextDetail.aftermathStatus?.busy) {
          activeSaveIdRef.current = saveId;
          if (!watchState || watchState.saveId !== saveId || watchState.phase === 'idle') {
            watchBackgroundAftermathRef.current(saveId, nextDetail.aftermathStatus.latest?.stage || '');
          } else if (watchState.phase !== 'uncertain' && nextDetail.aftermathStatus.latest?.stage) {
            setAftermathStage(nextDetail.aftermathStatus.latest.stage);
          }
        } else if (watchState?.saveId === saveId || aftermathPhaseRef.current !== 'idle') {
          resetAftermathWatch();
        }
      } finally {
        if (!onlyIfCurrent && seq === saveReqSeqRef.current) {
          pendingSwitchSaveIdRef.current = null;
        }
      }
    },
    [dispatchActiveSave, rememberActiveSave, resetAftermathWatch, resolveDetailAndReadingTarget],
  );

  const handleLoadOlderTurns = useCallback(
    async (onBeforeCommit?: () => void) => {
      const cur = activeSaveRef.current;
      if (!cur || !cur.hasMoreBefore || loadingOlderRef.current) return;
      const saveId = cur.meta.id;
      const beforeIdx = cur.oldestLoadedTurnIndex;
      const reqSeq = saveReqSeqRef.current;
      loadingOlderRef.current = true;
      setLoadingOlderTurns(true);
      try {
        const page = await api.getSaveTurns(saveId, { beforeTurnIndex: beforeIdx, limit: 30 });
        if (activeSaveIdRef.current !== saveId || saveReqSeqRef.current !== reqSeq) return;
        onBeforeCommit?.();
        dispatchActiveSave({ type: 'MERGE_PAGE_BEFORE', saveId, page });
      } catch (err) {
        pushErrorNotice('历史分页加载', '加载更早回合失败', err);
      } finally {
        loadingOlderRef.current = false;
        setLoadingOlderTurns(false);
      }
    },
    [dispatchActiveSave, pushErrorNotice],
  );

  const handleLoadNewerTurns = useCallback(async () => {
    const cur = activeSaveRef.current;
    if (!cur || !cur.hasMoreAfter || loadingNewerRef.current) return;
    const saveId = cur.meta.id;
    const afterIdx = cur.newestLoadedTurnIndex;
    const reqSeq = saveReqSeqRef.current;
    loadingNewerRef.current = true;
    setLoadingNewerTurns(true);
    try {
      const page = await api.getSaveTurns(saveId, { afterTurnIndex: afterIdx, limit: 30 });
      if (activeSaveIdRef.current !== saveId || saveReqSeqRef.current !== reqSeq) return;
      dispatchActiveSave({ type: 'MERGE_PAGE_AFTER', saveId, page });
    } catch (err) {
      pushErrorNotice('历史分页加载', '加载更新回合失败', err);
    } finally {
      loadingNewerRef.current = false;
      setLoadingNewerTurns(false);
    }
  }, [dispatchActiveSave, pushErrorNotice]);

  const handleJumpToTurn = useCallback(
    async (turnIndex: number, offset = 0, detailOverride?: SaveDetailPayload) => {
      const cur = detailOverride ?? activeSaveRef.current;
      if (!cur) return;
      if (turnIndex >= cur.oldestLoadedTurnIndex && turnIndex <= cur.newestLoadedTurnIndex) {
        setScrollTarget({ saveId: cur.meta.id, turnIndex, offset, nonce: Date.now() });
        return;
      }
      const saveId = cur.meta.id;
      const reqSeq = saveReqSeqRef.current;
      try {
        const page = await api.getSaveTurns(saveId, { aroundTurnIndex: turnIndex, radius: 15 });
        if (activeSaveIdRef.current !== saveId || saveReqSeqRef.current !== reqSeq) return;
        dispatchActiveSave({ type: 'REPLACE_PAGE_WINDOW', saveId, page });
        setScrollTarget({ saveId, turnIndex, offset, nonce: Date.now() });
      } catch (err) {
        pushErrorNotice('回合目录', '跳转到指定回合失败', err);
      }
    },
    [dispatchActiveSave, pushErrorNotice],
  );

  const refreshBookmarks = useCallback(
    async (saveId: string) => {
      try {
        const res = await api.listBookmarks(saveId);
        if (activeSaveIdRef.current === saveId) setBookmarks(res.bookmarks);
      } catch (err) {
        pushErrorNotice('整回收藏', '加载档内收藏失败', err);
      }
    },
    [pushErrorNotice],
  );

  useEffect(() => {
    const saveId = activeSave?.meta.id;
    setCopilotOpen(false);
    setPlayAuxPanel(null);
    if (!saveId) {
      setBookmarks([]);
      return;
    }
    setBookmarks([]);
    void refreshBookmarks(saveId);
  }, [activeSave?.meta.id, refreshBookmarks]);

  const handleToggleBookmark = useCallback(
    async (turnId: string) => {
      const saveId = activeSaveIdRef.current;
      if (!saveId) return;
      const existing = bookmarksRef.current.find((b) => b.turnId === turnId);
      try {
        if (existing) {
          await api.deleteBookmarkByTurn(saveId, turnId);
          if (activeSaveIdRef.current === saveId) {
            setBookmarks((prev) => prev.filter((b) => b.turnId !== turnId));
          }
          return;
        }
        const { bookmark } = await api.createBookmark(saveId, { turnId });
        if (activeSaveIdRef.current !== saveId) return;
        const turn = activeSaveRef.current?.turns.find((t) => t.id === turnId);
        const entry: BookmarkListEntry = {
          ...bookmark,
          turnIndex: turn?.turnIndex ?? 0,
          userInputPreview: (turn?.userInput || '').replace(/\s+/g, ' ').slice(0, 80),
          prosePreview: (turn?.proseText || '').replace(/\s+/g, ' ').slice(0, 100),
        };
        setBookmarks((prev) => [entry, ...prev.filter((b) => b.turnId !== turnId)]);
      } catch (err) {
        pushErrorNotice(
          '整回收藏',
          existing ? '取消收藏失败' : '收藏本回失败',
          err,
          turnId,
        );
      }
    },
    [pushErrorNotice],
  );

  const handleUpdateBookmark = useCallback(
    async (bookmarkId: string, patch: { note?: string | null; tags?: string[] }) => {
      const saveId = activeSaveIdRef.current;
      if (!saveId) return;
      try {
        const { bookmark } = await api.patchBookmark(saveId, bookmarkId, patch);
        if (activeSaveIdRef.current !== saveId) return;
        setBookmarks((prev) =>
          prev.map((b) => (b.id === bookmarkId ? { ...b, ...bookmark } : b)),
        );
      } catch (err) {
        pushErrorNotice('整回收藏', '保存收藏备注失败', err);
      }
    },
    [pushErrorNotice],
  );

  const handleDeleteBookmark = useCallback(
    async (bookmarkId: string) => {
      const saveId = activeSaveIdRef.current;
      if (!saveId) return;
      try {
        await api.deleteBookmark(saveId, bookmarkId);
        if (activeSaveIdRef.current === saveId) {
          setBookmarks((prev) => prev.filter((b) => b.id !== bookmarkId));
        }
      } catch (err) {
        pushErrorNotice('整回收藏', '删除收藏失败', err);
      }
    },
    [pushErrorNotice],
  );

  const handleOpenSearchHit = useCallback(
    async (hit: ProseSearchHit) => {
      const detail = activeSaveRef.current;
      if (!detail) return;
      await handleJumpToTurn(hit.turnIndex, 0, detail);
    },
    [handleJumpToTurn],
  );

  const handleOpenBookmark = useCallback(
    async (entry: BookmarkListEntry) => {
      const detail = activeSaveRef.current;
      if (!detail) return;
      await handleJumpToTurn(entry.turnIndex, 0, detail);
    },
    [handleJumpToTurn],
  );

  const refreshWorldPacksAndActive = useCallback(async () => {
    try {
      const wpRes = await api.listWorldPacks();
      setWorldpacks(wpRes.worldpacks);
      const curSaveId = activeSaveIdRef.current;
      if (curSaveId) {
        await refreshActiveSave(curSaveId, { preserveWindow: true, onlyIfCurrent: true });
      }
    } catch (err) {
      pushErrorNotice('世界观同步', '刷新世界观或存档状态失败', err);
    }
  }, [pushErrorNotice, refreshActiveSave]);

  const refreshPresets = useCallback(async () => {
    try {
      const prRes = await api.listPresets();
      setPresets(prRes.presets);
      setPresetUsage(prRes.usage || {});
      setDefaultGeneralPresetId(prRes.defaultGeneralPresetId ?? null);
    } catch (err) {
      pushErrorNotice('预设列表', '刷新叙事预设失败', err);
    }
  }, [pushErrorNotice]);

  const refreshLibrary = useCallback(async () => {
    try {
      const [wpRes, svRes, prRes] = await Promise.all([
        api.listWorldPacks(),
        api.listSaves(),
        api.listPresets(),
      ]);
      setWorldpacks(wpRes.worldpacks);
      setSaves(svRes.saves);
      setPresets(prRes.presets);
      setPresetUsage(prRes.usage || {});
      setDefaultGeneralPresetId(prRes.defaultGeneralPresetId ?? null);
      const validWpIds = new Set(wpRes.worldpacks.map((w) => w.id));
      setStudioWorldPackId((prev) =>
        prev && !validWpIds.has(prev) ? wpRes.worldpacks[0]?.id || null : prev,
      );
      const currentShelf = shelfRef.current;
      const nextShelf: UiShelfSettings = {
        ...currentShelf,
        groups: currentShelf.groups.map((group) => ({
          ...group,
          worldPackIds: group.worldPackIds.filter((id) => validWpIds.has(id)),
        })),
        pinnedWorldPackIds: currentShelf.pinnedWorldPackIds.filter((id) => validWpIds.has(id)),
      };
      const shelfChanged =
        nextShelf.groups.some(
          (group, index) => group.worldPackIds.length !== currentShelf.groups[index].worldPackIds.length,
        ) || nextShelf.pinnedWorldPackIds.length !== currentShelf.pinnedWorldPackIds.length;
      if (shelfChanged) {
        setShelf(nextShelf);
        const uiState = getUiStateCache();
        setUiStateCache(uiState ? { ...uiState, shelf: nextShelf } : null);
        queueUiStatePatch({ shelf: nextShelf });
      }
      const curSaveId = activeSaveIdRef.current;
      if (curSaveId && svRes.saves.some((s) => s.id === curSaveId)) {
        await refreshActiveSave(curSaveId, { preserveWindow: true, onlyIfCurrent: true });
      } else if (curSaveId) {
        if (svRes.saves[0]) {
          const detail = await api.getSave(svRes.saves[0].id);
          dispatchActiveSave({ type: 'REPLACE_DETAIL', detail });
          rememberActiveSave(detail.meta.id);
        } else {
          dispatchActiveSave({ type: 'CLEAR' });
          rememberActiveSave(null);
        }
      }
    } catch (err) {
      pushErrorNotice('作品书架', '刷新书架失败', err);
    }
  }, [dispatchActiveSave, pushErrorNotice, refreshActiveSave, rememberActiveSave]);

  const watchBackgroundAftermath = useCallback(
    (saveId: string, initialStage = '') => {
      aftermathWatcherRef.current?.start(saveId, initialStage);
    },
    [],
  );
  watchBackgroundAftermathRef.current = watchBackgroundAftermath;

  useEffect(() => {
    const watcher = createAftermathWatcher({
      fetchStatus: (saveId, options) => api.getAftermathStatus(saveId, options),
      onUpdate: (state) => {
        if (activeSaveIdRef.current && state.saveId !== activeSaveIdRef.current) return;
        aftermathPhaseRef.current = state.phase;
        aftermathSyncingRef.current = state.phase !== 'idle';
        setAftermathPhase(state.phase);
        setAftermathStage(state.stage);
        setAftermathElapsedSec(state.elapsedSec);
        state.status?.latest?.notices?.forEach(pushNotice);
      },
      onSettled: (state) => {
        if (!state.saveId) return;
        const settledSaveId = state.saveId;
        const latest = state.status?.latest;
        if (latest?.state === 'failed' && latest.error && !(latest.notices && latest.notices.length > 0)) {
          pushNotice({
            id: `ntc_am_fail_${latest.turnId}`,
            level: 'error',
            stage: '后台场记',
            title: '后台场记同步失败',
            detail: latest.error,
            turnId: latest.turnId,
            createdAt: Date.now(),
          });
        }
        if (latest?.state === 'degraded' && !(latest.notices && latest.notices.length > 0)) {
          pushNotice({
            id: `ntc_am_degraded_${latest.turnId}`,
            level: 'warn',
            stage: latest.operation === 'resync' ? '重抽场记' : '后台场记',
            title: latest.operation === 'resync'
              ? '场记重抽未应用，原回合结算已保留'
              : '首次场记已降级保存，请在记忆卡片核对',
            detail: latest.error || '服务端未返回详细降级原因',
            turnId: latest.turnId,
            createdAt: Date.now(),
          });
        }
        void refreshActiveSave(settledSaveId, { preserveWindow: true, onlyIfCurrent: true }).catch((err) =>
          pushErrorNotice('后台场记', '同步完成后刷新存档失败', err),
        );
      },
      onUncertain: () => undefined,
    });
    aftermathWatcherRef.current = watcher;
    return () => {
      watcher.stop();
      if (aftermathWatcherRef.current === watcher) aftermathWatcherRef.current = null;
    };
  }, [pushErrorNotice, pushNotice, refreshActiveSave]);

  useEffect(() => {
    if (aftermathPhase !== 'busy') return;
    const timer = window.setInterval(() => {
      setAftermathElapsedSec(aftermathWatcherRef.current?.getState().elapsedSec ?? 0);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [aftermathPhase]);

  const handleRecheckAftermath = useCallback(() => {
    const saveId = activeSaveIdRef.current;
    if (saveId) aftermathWatcherRef.current?.recheck(saveId);
  }, []);

  useEffect(() => {
    const handleOnline = () => {
      if (aftermathPhaseRef.current === 'uncertain') handleRecheckAftermath();
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [handleRecheckAftermath]);

  const loadBootstrap = async () => {
    const [uiDoc, wpRes, prRes, svRes, setRes] = await Promise.all([
      loadUiState(),
      api.listWorldPacks(),
      api.listPresets(),
      api.listSaves(),
      api.getSettings().catch(() => null),
    ]);
    if (uiDoc) {
      setThemeOverride(uiDoc.theme.themePreset);
      setColorModeOverride(uiDoc.theme.colorMode);
      setReadingFont(uiDoc.theme.readingFont);
      setProseScale(uiDoc.theme.proseScale);
      setAmbience(uiDoc.ambience);
      setInputSettings(uiDoc.input);
      setShelf(uiDoc.shelf);
      setUiStateCache(uiDoc);
    }
    setWorldpacks(wpRes.worldpacks);
    setPresets(prRes.presets);
    setPresetUsage(prRes.usage || {});
    setDefaultGeneralPresetId(prRes.defaultGeneralPresetId ?? null);
    setSaves(svRes.saves);
    if (setRes) {
      setSettings(setRes);
      setGlobalTextRules(setRes.globalTextRules);
    }

    if (svRes.saves.length > 0) {
      const preferredSaveId = uiDoc?.activeSaveId ?? null;
      const saveId =
        preferredSaveId && svRes.saves.some((save) => save.id === preferredSaveId)
          ? preferredSaveId
          : svRes.saves[0].id;
      const detail = await api.getSave(saveId);
      const resolved = await resolveDetailAndReadingTarget(saveId, detail, true, () => true);
      dispatchActiveSave({ type: 'REPLACE_DETAIL', detail: resolved.detail });
      rememberActiveSave(saveId);
      activeSaveIdRef.current = saveId;
      const watchState = aftermathWatcherRef.current?.getState();
      if (resolved.detail.aftermathStatus?.busy) {
        if (!watchState || watchState.saveId !== saveId || watchState.phase === 'idle') {
          watchBackgroundAftermathRef.current(saveId, resolved.detail.aftermathStatus.latest?.stage || '');
        } else if (watchState.phase !== 'uncertain' && resolved.detail.aftermathStatus.latest?.stage) {
          setAftermathStage(resolved.detail.aftermathStatus.latest.stage);
        }
      } else if (watchState?.saveId === saveId || aftermathPhaseRef.current !== 'idle') {
        resetAftermathWatch();
      }
      setHasUnsentDraft(
        Boolean(
          resolved.detail.uiState.draftText.trim() ||
            resolved.detail.uiState.draftDirectorNote.trim(),
        ),
      );
      if (resolved.target) {
        setScrollTarget(resolved.target);
      }
      setDrawerOpen(resolveInitialDrawerOpen({
        viewportWidth: window.innerWidth,
        sidebarDefaultOpen: uiDoc?.input.sidebarDefaultOpen,
      }));
    }
  };

  useEffect(() => {
    void loadBootstrap().catch((err) => {
      clientLog('error', 'bootstrap.failed', `初始化加载失败：${err instanceof Error ? err.message : String(err)}`);
    });
  }, []);

  useEffect(() => {
    setLogContext({
      workspace,
      saveId: activeSave?.meta.id,
      worldPackId: activeSave?.worldPackMeta.id,
      viewport: `${viewportWidth}`,
    });
  }, [workspace, activeSave?.meta.id, activeSave?.worldPackMeta.id, viewportWidth]);

  const handleAbortTurn = useCallback(() => {
    streamAbortRef.current?.abort();
  }, []);

  const restoreAuthoritativeDraft = useCallback(
    (saveId: string, uiState: SaveUiStateRecord | undefined) => {
      if (!uiState) return;
      setSaveUiStateCache(saveId, uiState);
      bumpDraftVersion(saveId);
      if (activeSaveIdRef.current !== saveId) return;
      if (activeSaveIdRef.current === saveId) {
        dispatchActiveSave({ type: 'PATCH_UI_STATE', saveId, uiState });
      }
      externalDraftNonceRef.current += 1;
      setExternalDraftOverride({
        nonce: externalDraftNonceRef.current,
        text: uiState.draftText,
        directorNote: uiState.draftDirectorNote,
        forceReplace: true,
        openNote: Boolean(uiState.draftDirectorNote.trim()),
      });
      setHasUnsentDraft(Boolean(uiState.draftText.trim() || uiState.draftDirectorNote.trim()));
    },
    [bumpDraftVersion, dispatchActiveSave],
  );

  const executeTurnStream = useCallback(
    async (params: {
      saveId: string;
      userInput: string;
      mode: 'append' | 'replace';
      submission: TurnSubmissionIdentity;
      run: (onEvent: (ev: TurnSSEEvent) => void, signal: AbortSignal) => Promise<void>;
      onErrorBeforeOpen?: (message: string) => void;
    }) => {
      const { saveId, userInput, mode, submission, run, onErrorBeforeOpen } = params;
      if (!saveId || streamingRef.current || resyncingTurnIdRef.current || submitInFlightRef.current) return;
      submitInFlightRef.current = true;
      try {
        const flushResult = await flushSaveUiState(saveId);
        if (!flushResult.ok) {
          if (flushResult.conflict) {
            await refreshActiveSave(saveId, { onlyIfCurrent: true }).catch(() => undefined);
            restoreAuthoritativeDraft(saveId, getSaveUiStateCache(saveId) ?? flushResult.uiState);
            pushErrorNotice(
              '提交前保存',
              '时间线已变更，已加载最新草稿；请核对后重新发送',
              new Error(flushResult.error || 'REVISION_CONFLICT'),
              saveId,
            );
            onErrorBeforeOpen?.('时间线已变更，已刷新草稿；请核对后重新发送');
          } else {
            pushErrorNotice(
              '提交前保存',
              '草稿保存失败，未发起推演；输入与可重试补丁已保留',
              new Error(flushResult.error || 'UI_STATE_FLUSH_FAILED'),
              saveId,
            );
            onErrorBeforeOpen?.(flushResult.error || '草稿保存失败，未发起推演');
          }
          return;
        }
      } finally {
        submitInFlightRef.current = false;
      }
      if (activeSaveIdRef.current !== saveId) return;
      if (
        submission.source === 'ui' &&
        getDraftVersion(saveId) !== submission.draftVersion
      ) {
        pushErrorNotice(
          '提交前保存',
          '草稿在保存期间已更新，未发起推演；请使用最新内容重试',
          new Error('DRAFT_VERSION_CHANGED'),
          saveId,
        );
        onErrorBeforeOpen?.('草稿在保存期间已更新，未发起推演；请使用最新内容重试');
        return;
      }
      streamingRef.current = true;
      const abortCtrl = new AbortController();
      streamAbortRef.current = abortCtrl;
      if (proseRafRef.current !== null) {
        window.cancelAnimationFrame(proseRafRef.current);
        proseRafRef.current = null;
      }
      if (thinkingRafRef.current !== null) {
        window.cancelAnimationFrame(thinkingRafRef.current);
        thinkingRafRef.current = null;
      }
      proseBufRef.current = '';
      thinkingBufRef.current = '';
      thinkingStartedAtRef.current = null;
      setStreaming(true);
      setStreamingSaveId(saveId);
      setStreamingStartedAt(Date.now());
      setLiveContext(null);
      setLiveUsage(null);
      setTraceSteps([]);
      setStageMessage(mode === 'replace' ? '重新生成中：启动上下文与记忆管线…' : '启动上下文与记忆管线…');
      setStreamingUserInput(userInput);
      setStreamingThinking('');
      setStreamingThinkingStartedAt(null);
      setStreamingProse('');

      let streamedTurn: TurnRecord | null = null;
      let streamReportedError = false;
      let proseDoneHandled = false;
      try {
        if (mode === 'append' && activeSaveRef.current?.hasMoreAfter) {
          try {
            await refreshActiveSave(saveId, { onlyIfCurrent: true });
          } catch {
            // 历史窗口刷新失败不阻断本轮推演
          }
          if (abortCtrl.signal.aborted || activeSaveIdRef.current !== saveId) return;
        }
        await run(
          (ev) => {
            if (abortCtrl.signal.aborted) return;
            if (ev.event === 'replace_pending') {
              setStageMessage('重新生成中（基于上一回状态重算，成功后替换本回）…');
            } else if (ev.event === 'step') {
              const step = ev.data;
              setTraceSteps((prev) => {
                const idx = prev.findIndex((s) => s.id === step.id);
                if (idx >= 0) {
                  const next = [...prev];
                  next[idx] = step;
                  return next;
                }
                return [...prev, step];
              });
              setStageMessage(step.summary ? `${step.label}：${step.summary}` : step.label);
              setLiveContext((prev) => {
                if (!prev?.snapshot) return prev;
                const prevTrace = prev.snapshot.trace || [];
                const idx = prevTrace.findIndex((s) => s.id === step.id);
                const nextTrace = idx >= 0
                  ? prevTrace.map((s, i) => (i === idx ? step : s))
                  : [...prevTrace, step];
                return { ...prev, snapshot: { ...prev.snapshot, trace: nextTrace } };
              });
            } else if (ev.event === 'notice') {
              pushNotice(ev.data);
            } else if (ev.event === 'pass0_done') {
              const loopNote = ev.data.activeOpenLoops ? ` · 待办 ${ev.data.activeOpenLoops}` : '';
              setStageMessage(
                `已调取 ${ev.data.activatedLore.length} 条设定 · ${ev.data.recalledMemories} 条记忆${loopNote} (${ev.data.latencyMs}ms)`,
              );
            } else if (ev.event === 'context_ready') {
              setLiveContext(ev.data);
            } else if (ev.event === 'usage_update') {
              setLiveUsage(ev.data);
            } else if (ev.event === 'thinking_delta') {
              scheduleThinkingDelta(ev.data.text);
            } else if (ev.event === 'prose_delta') {
              scheduleProseDelta(ev.data.text);
            } else if (ev.event === 'prose_done') {
              if (proseDoneHandled) return;
              proseDoneHandled = true;
              flushThinkingBuffer();
              flushProseBuffer();
              streamedTurn = ev.data.turn;
              setStreamingProse('');
              setStreamingThinking('');
              setStreamingThinkingStartedAt(null);
              thinkingStartedAtRef.current = null;
              setStreamingUserInput('');
              streamingRef.current = false;
              setStreaming(false);
              setStreamingSaveId(null);
              setStageMessage('');
              if (activeSaveIdRef.current === saveId) {
                saveReqSeqRef.current += 1;
                const newTurn = ev.data.turn;
                const isReplace = ev.data.operation === 'replace';
                const removedSet = new Set(ev.data.removedTurnIds || []);
                const curSave = activeSaveRef.current;
                const parentMissingInWindow = Boolean(
                  newTurn.parentId && curSave && !curSave.turns.some((t) => t.id === newTurn.parentId),
                );
                const needsFullRefresh = Boolean((!isReplace && curSave?.hasMoreAfter) || parentMissingInWindow);
                if (isReplace || removedSet.size > 0) {
                  setQuickInspectTarget((cur) =>
                    cur && (cur.turnIndex >= newTurn.turnIndex || removedSet.has(cur.turnId))
                      ? null
                      : cur,
                  );
                }
                const draftVersion = getDraftVersion(saveId);
                const baseUiState = curSave?.meta.id === saveId ? curSave.uiState : undefined;
                const nextRevision =
                  ev.data.timelineRevision ??
                  (curSave?.meta.id === saveId ? curSave.meta.timelineRevision + 1 : 1);
                const draftResolution = baseUiState
                  ? resolveUiStateAfterSubmission({
                      base: baseUiState,
                      current: getSaveUiStateCache(saveId),
                      submission,
                      currentSaveId: activeSaveIdRef.current,
                      currentDraftVersion: draftVersion,
                      turnId: newTurn.id,
                      timelineRevision: nextRevision,
                      updatedAt: newTurn.createdAt,
                    })
                  : null;
                const nextUiState = draftResolution?.uiState;
                if (draftResolution && nextUiState) {
                  setSaveUiStateCache(saveId, nextUiState);
                  setHasUnsentDraft(Boolean(nextUiState.draftText.trim() || nextUiState.draftDirectorNote.trim()));
                  if (submission.clearDraft && !draftResolution.clearLocal) {
                    queueSaveUiStatePatch(saveId, {
                      draftText: nextUiState.draftText,
                      draftDirectorNote: nextUiState.draftDirectorNote,
                      baseTimelineRevision: nextRevision,
                    });
                  }
                  if (draftResolution.clearLocal) {
                    setClearStagedNonce((n) => n + 1);
                    externalDraftNonceRef.current += 1;
                    setExternalDraftOverride({
                      nonce: externalDraftNonceRef.current,
                      text: '',
                      directorNote: '',
                      skillId: '',
                      skillTarget: '',
                      forceReplace: true,
                      clearTransient: true,
                      openNote: false,
                    });
                  }
                }
                if (needsFullRefresh) {
                  void refreshActiveSave(saveId, { onlyIfCurrent: true }).catch((err) =>
                    pushErrorNotice('回合落盘', '刷新最新回合状态失败', err),
                  );
                } else {
                  dispatchActiveSave({
                    type: 'APPLY_PROSE_DONE',
                    saveId,
                    turn: newTurn,
                    isReplace,
                    removedTurnIds: ev.data.removedTurnIds,
                    state: ev.data.state,
                    directiveEvaluations: ev.data.directiveEvaluations,
                    activeModuleIds: ev.data.activeModuleIds,
                    uiState: nextUiState,
                    timelineRevision: ev.data.timelineRevision,
                    contentRevision: ev.data.contentRevision,
                    pluginStates: ev.data.pluginStates,
                  });
                }
                if (isReplace) {
                  void refreshBookmarks(saveId);
                }
                if (ev.data.aftermathQueued) {
                  watchBackgroundAftermath(saveId);
                } else if (!needsFullRefresh) {
                  void refreshActiveSave(saveId, { preserveWindow: true, onlyIfCurrent: true }).catch((err) =>
                    pushErrorNotice('回合落盘', '刷新最新回合状态失败', err),
                  );
                }
                void api
                  .listSaves()
                  .then((svRes) => setSaves(svRes.saves))
                  .catch(() => undefined);
              }
            } else if (ev.event === 'aftermath_done') {
              resetAftermathWatch();
              if (activeSaveIdRef.current === saveId) {
                void refreshActiveSave(saveId, { preserveWindow: true, onlyIfCurrent: true }).catch((err) =>
                  pushErrorNotice('后台场记', '刷新场记完成状态失败', err),
                );
              }
            } else if (ev.event === 'error') {
              streamReportedError = true;
              pushNotice({
                id: `ntc_sse_err_${Date.now().toString(36)}`,
                level: 'error',
                stage: mode === 'replace' ? '重新生成' : '回合推演',
                title: ev.data.preservedOldTimeline
                  ? '重新生成失败（旧正文完整保留）'
                  : mode === 'replace'
                    ? '重新生成失败'
                    : '回合推演失败',
                detail: ev.data.message,
                createdAt: Date.now(),
              });
              if (ev.data.code === 'REVISION_CONFLICT' && activeSaveIdRef.current === saveId) {
                void refreshActiveSave(saveId, { preserveWindow: true, onlyIfCurrent: true })
                  .then(() => restoreAuthoritativeDraft(saveId, getSaveUiStateCache(saveId) ?? undefined))
                  .catch(() => undefined);
              }
            }
          },
          abortCtrl.signal,
        );
        if (
          !abortCtrl.signal.aborted &&
          !streamedTurn &&
          !streamReportedError &&
          activeSaveIdRef.current === saveId
        ) {
          await refreshActiveSave(saveId, { preserveWindow: true, onlyIfCurrent: true }).catch(
            () => undefined,
          );
          if (getDraftVersion(saveId) === submission.draftVersion) {
            const serverUiState = getSaveUiStateCache(saveId) ?? undefined;
            restoreAuthoritativeDraft(saveId, serverUiState);
            if (
              submission.clearDraft &&
              serverUiState &&
              !serverUiState.draftText.trim() &&
              !serverUiState.draftDirectorNote.trim()
            ) {
              setClearStagedNonce((n) => n + 1);
            }
          }
        }
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        onErrorBeforeOpen?.(errMsg);
        if (abortCtrl.signal.aborted) {
          if (activeSaveIdRef.current === saveId) {
            await refreshActiveSave(saveId, { preserveWindow: true, onlyIfCurrent: true }).catch(
              () => undefined,
            );
            restoreAuthoritativeDraft(saveId, getSaveUiStateCache(saveId) ?? undefined);
          }
        } else {
          pushNotice({
            id: `ntc_net_err_${Date.now().toString(36)}`,
            level: 'error',
            stage: '流式请求',
            title:
              mode === 'replace'
                ? '重新生成中断（未完成替换时旧正文完整保留）'
                : '回合流式连接异常中断',
            detail: errMsg,
            createdAt: Date.now(),
          });
          if (activeSaveIdRef.current === saveId) {
            await refreshActiveSave(saveId, { preserveWindow: true, onlyIfCurrent: true }).catch(
              () => undefined,
            );
            restoreAuthoritativeDraft(saveId, getSaveUiStateCache(saveId) ?? undefined);
          }
        }
      } finally {
        if (streamAbortRef.current === abortCtrl) {
          if (proseRafRef.current !== null) {
            window.cancelAnimationFrame(proseRafRef.current);
            proseRafRef.current = null;
          }
          if (thinkingRafRef.current !== null) {
            window.cancelAnimationFrame(thinkingRafRef.current);
            thinkingRafRef.current = null;
          }
          proseBufRef.current = '';
          thinkingBufRef.current = '';
          thinkingStartedAtRef.current = null;
          streamAbortRef.current = null;
          streamingRef.current = false;
          setStreaming(false);
          setStreamingSaveId(null);
          setStreamingStartedAt(null);
          setStreamingUserInput('');
          setStreamingProse('');
          setStreamingThinking('');
          setStreamingThinkingStartedAt(null);
          setLiveContext(null);
          setLiveUsage(null);
          setTraceSteps([]);
          setStageMessage('');
        }
      }
      void streamedTurn;
    },
    [
      pushNotice,
      pushErrorNotice,
      scheduleThinkingDelta,
      flushThinkingBuffer,
      scheduleProseDelta,
      flushProseBuffer,
      refreshActiveSave,
      resetAftermathWatch,
      refreshBookmarks,
      watchBackgroundAftermath,
      getDraftVersion,
      restoreAuthoritativeDraft,
    ],
  );

  const handleSubmitTurn = useCallback(
    (
      intent: ActionIntent,
      options?: { source: Exclude<TurnSubmitSource, 'regenerate'>; clearDraft?: boolean },
    ): Promise<{ ok: boolean; error?: string }> => {
      const saveId = activeSaveIdRef.current;
      const expectedRevision = activeSaveRef.current?.meta.timelineRevision;
      if (!saveId) return Promise.resolve({ ok: false, error: '当前未加载存档' });
      if (streamingRef.current || resyncingTurnIdRef.current) {
        return Promise.resolve({ ok: false, error: '当前回合正在推演或重同步场记中，请稍候' });
      }
      if (aftermathPhaseRef.current !== 'idle') {
        return Promise.resolve({
          ok: false,
          error: aftermathPhaseRef.current === 'uncertain'
            ? '暂时无法确认后台进度，请先重新检查状态'
            : '上一回合场记正在结算中，请稍候完成后再提交',
        });
      }
      submitSeqRef.current += 1;
      const submission: TurnSubmissionIdentity = {
        source: options?.source ?? 'ui',
        saveId,
        submitId: `submit_${Date.now().toString(36)}_${submitSeqRef.current}`,
        draftVersion: getDraftVersion(saveId),
        clearDraft: options?.clearDraft !== false,
      };
      const effectiveIntent = applyPersistentDirectorPrefs(intent, saveId, getUiStateCache());
      return new Promise((resolve) => {
        let settled = false;
        const settle = (res: { ok: boolean; error?: string }) => {
          if (!settled) {
            settled = true;
            resolve(res);
          }
        };
        void executeTurnStream({
          saveId,
          userInput: effectiveIntent.text,
          mode: 'append',
          submission,
          run: (onEvent, signal) =>
            streamTurn(saveId, {
              ...effectiveIntent,
              expectedRevision,
              clearDraft: submission.clearDraft,
            }, onEvent, signal, {
              onOpen: () => settle({ ok: true }),
            }),
          onErrorBeforeOpen: (msg) => settle({ ok: false, error: msg }),
        }).finally(() => {
          settle({ ok: false, error: '请求未能建立流式推演连接' });
        });
      });
    },
    [executeTurnStream, getDraftVersion],
  );

  const handleRegenerateTurn = useCallback(
    (turn: TurnRecord) => {
      const saveId = activeSaveIdRef.current;
      const expectedRevision = activeSaveRef.current?.meta.timelineRevision;
      const headTurn = activeSaveRef.current
        ? selectHeadTurn(activeSaveRef.current.turns, activeSaveRef.current.meta.headTurnId)
        : null;
      if (aftermathPhaseRef.current !== 'idle') {
        pushToast(aftermathPhaseRef.current === 'uncertain'
          ? '暂时无法确认后台进度，请先重新检查状态'
          : '后台场记正在结算，请稍候完成后再重续');
        return;
      }
      if (
        !saveId ||
        streamingRef.current ||
        turn.turnIndex === 0 ||
        headTurn?.id !== turn.id
      ) {
        return;
      }
      submitSeqRef.current += 1;
      const submission: TurnSubmissionIdentity = {
        source: 'regenerate',
        saveId,
        submitId: `submit_${Date.now().toString(36)}_${submitSeqRef.current}`,
        draftVersion: getDraftVersion(saveId),
        clearDraft: true,
      };
      void executeTurnStream({
        saveId,
        userInput: turn.userInput,
        mode: 'replace',
        submission,
        run: (onEvent, signal) =>
          streamRegenerateTurn(
            saveId,
            {
              targetTurnId: turn.id,
              directorMode: directorModeRef.current,
              expectedRevision,
            },
            onEvent,
            signal,
          ),
      });
    },
    [executeTurnStream, getDraftVersion, pushToast],
  );

  const handleDeleteTurn = useCallback(
    async (turn: TurnRecord) => {
      const saveId = activeSaveIdRef.current;
      if (!saveId || streamingRef.current || turn.turnIndex < 1) return;
      cancelSaveUiStatePending(saveId);
      resetAftermathWatch();
      const expectedRevision = activeSaveRef.current?.meta.timelineRevision;
      try {
        const res = await api.deleteTurn(saveId, turn.id, expectedRevision);
        if (activeSaveIdRef.current !== saveId) return;
        saveReqSeqRef.current += 1;
        const removedSet = new Set(res.removedTurnIds);
        setQuickInspectTarget((cur) =>
          cur && (cur.turnIndex >= turn.turnIndex || removedSet.has(cur.turnId)) ? null : cur,
        );
        setSaveUiStateCache(saveId, res.detail.uiState);
        dispatchActiveSave({ type: 'REPLACE_DETAIL', detail: res.detail });
        setClearStagedNonce((n) => n + 1);
        setHasUnsentDraft(
          Boolean(res.restoredDraft.text.trim() || res.restoredDraft.directorNote.trim()),
        );
        externalDraftNonceRef.current += 1;
        setExternalDraftOverride({
          nonce: externalDraftNonceRef.current,
          text: res.restoredDraft.text,
          directorNote: res.restoredDraft.directorNote,
          forceReplace: true,
          openNote: Boolean(res.restoredDraft.directorNote.trim()),
          toast: `已回滚第 ${turn.turnIndex}${res.removedCount > 1 ? `–${turn.turnIndex + res.removedCount - 1}` : ''} 回并恢复原输入到输入框`,
        });
        setScrollTarget({
          saveId,
          turnIndex: res.detail.totalTurns,
          turnId: res.detail.meta.headTurnId,
          offset: 0,
          atBottom: true,
          nonce: Date.now(),
        });
        void refreshBookmarks(saveId);
        void api
          .listSaves()
          .then((svRes) => setSaves(svRes.saves))
          .catch(() => undefined);
      } catch (err) {
        pushErrorNotice('回滚回合', '回滚指定回合及后续失败', err, turn.id);
        await refreshActiveSave(saveId, { onlyIfCurrent: true }).catch(() => undefined);
      }
    },
    [pushErrorNotice, refreshActiveSave, refreshBookmarks, resetAftermathWatch],
  );

  const handleResyncAftermath = useCallback(
    async (
      turnId: string,
      forceOverwriteUserMemory = false,
      expectedProseVersion?: number,
      targetSaveId?: string,
    ) => {
      const saveId = targetSaveId ?? activeSaveIdRef.current;
      if (!saveId || activeSaveIdRef.current !== saveId) {
        return { ok: false, error: '已切换存档' };
      }
      const requestedTurn = activeSaveRef.current?.turns.find((turn) => turn.id === turnId);
      const requestedVersion = expectedProseVersion ?? requestedTurn?.proseVersion;
      if (
        !saveId ||
        streamingRef.current ||
        resyncingTurnIdRef.current ||
        aftermathPhaseRef.current !== 'idle'
      ) {
        return { ok: false, error: '当前场记忙碌或正在推演，暂不能重抽' };
      }
      setResyncingTurnId(turnId);
      try {
        const res = await api.resyncTurnAftermath(saveId, turnId, { forceOverwriteUserMemory });
        if (activeSaveIdRef.current !== saveId) return { ok: false, error: '已切换存档' };
        if (res.notices?.length) {
          res.notices.forEach(pushNotice);
        }
        if (res.preservedUserMemory) {
          pushNotice({
            id: `ntc_user_lock_${turnId}_${Date.now().toString(36)}`,
            level: 'warn',
            stage: '场记重同步 · 人工记忆锁',
            title: '该回记忆曾被手动纠错锁定，已保留您的手写记忆（仅更新事件与状态树）',
            turnId,
            createdAt: Date.now(),
          });
        }
        const currentTurn = activeSaveRef.current?.turns.find((turn) => turn.id === turnId);
        if (
          currentTurn &&
          requestedVersion !== undefined &&
          currentTurn.proseVersion !== requestedVersion
        ) {
          await refreshActiveSave(saveId, { preserveWindow: true, onlyIfCurrent: true });
          return { ok: false, error: '回合版本已变更，已刷新存档，请核对后重试' };
        }
        if (currentTurn) {
          dispatchActiveSave({
            type: 'APPLY_TURN_RESYNC',
            saveId,
            turn: res.turn,
            events: res.events,
            state: res.state,
            expectedProseVersion: requestedVersion ?? currentTurn.proseVersion,
            contentRevision: res.contentRevision,
          });
        }
        await refreshActiveSave(saveId, { preserveWindow: true, onlyIfCurrent: true });
        return { ok: true, degraded: res.degraded };
      } catch (err) {
        if (activeSaveIdRef.current !== saveId) return { ok: false, error: '已切换存档' };
        if (err instanceof ApiHttpError && err.code === 'RESYNC_DEGRADED') {
          pushNotice({
            id: `ntc_resync_degraded_${turnId}_${Date.now().toString(36)}`,
            level: 'warn',
            stage: '重抽场记',
            title: '场记未更新，原结算已保留',
            detail: err.message,
            turnId,
            createdAt: Date.now(),
          });
          return { ok: false, degraded: true, error: err.message };
        }
        if (err instanceof ApiHttpError && err.status === 409) {
          pushNotice({
            id: `ntc_resync_conflict_${turnId}_${Date.now().toString(36)}`,
            level: 'warn',
            stage: '重抽场记',
            title: '场记重抽已取消',
            detail: err.message,
            turnId,
            createdAt: Date.now(),
          });
          return { ok: false, error: err.message };
        }
        if (!(err instanceof ApiHttpError)) {
          try {
            const { aftermathStatus } = await api.getAftermathStatus(saveId);
            if (activeSaveIdRef.current !== saveId) return { ok: false, error: '已切换存档' };
            const latest = aftermathStatus.latest;
            if (
              latest?.operation === 'resync' &&
              latest.turnId === turnId &&
              (requestedVersion === undefined || latest.proseVersion === requestedVersion)
            ) {
              latest.notices?.forEach(pushNotice);
              if (aftermathStatus.busy) {
                watchBackgroundAftermathRef.current(saveId, latest.stage);
                return { ok: false, error: '重抽请求连接中断，服务端仍在处理，请等待状态确认' };
              }
              if (latest.state === 'done') {
                await refreshActiveSave(saveId, { preserveWindow: true, onlyIfCurrent: true });
                pushNotice({
                  id: `ntc_resync_unknown_done_${turnId}_${Date.now().toString(36)}`,
                  level: 'warn',
                  stage: '重抽场记',
                  title: '重抽请求连接中断，服务端已确认完成',
                  detail: '已刷新存档，未自动重复重抽。',
                  turnId,
                  createdAt: Date.now(),
                });
                return { ok: true };
              }
              if (latest.state === 'degraded') {
                return { ok: false, degraded: true, error: latest.error || '场记重抽未应用，原结算已保留' };
              }
              if (latest.state === 'failed') {
                return { ok: false, error: latest.error || '场记重抽执行失败' };
              }
            }
          } catch {
            aftermathWatcherRef.current?.recheck(saveId);
            return { ok: false, error: '重抽结果未知，状态查询也失败；请手动重新检查，未自动重复重抽' };
          }
        }
        pushNotice({
          id: `ntc_resync_err_${turnId}_${Date.now().toString(36)}`,
          level: 'error',
          stage: '重抽场记',
          title: '场记重同步失败，原回合结算未被主动覆盖',
          detail: err instanceof Error ? err.message : String(err),
          turnId,
          createdAt: Date.now(),
        });
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      } finally {
        setResyncingTurnId(null);
      }
    },
    [pushNotice, refreshActiveSave],
  );

  const handleSaveProseEdit = useCallback(
    async (targetSaveId: string, turnId: string, proseText: string, alsoResync: boolean) => {
      const saveId = targetSaveId;
      if (!saveId) return;
      if (alsoResync && isAftermathBlocking(aftermathPhaseRef.current)) {
        const err = new Error(aftermathPhaseRef.current === 'uncertain'
          ? '暂时无法确认后台进度，请先重新检查状态；也可选择仅保存正文'
          : '后台场记正在结算，暂不能保存并重抽；也可选择仅保存正文');
        pushErrorNotice('正文润色', '保存并重抽暂不可用', err, turnId);
        throw err;
      }
      const previousTurn = activeSaveIdRef.current === saveId
        ? activeSaveRef.current?.turns.find((turn) => turn.id === turnId)
        : undefined;
      if (streamingRef.current) {
        const err = new Error('当前回合正在推演中，请等待完成或中止后再保存润色正文');
        pushErrorNotice('正文润色', '推演期间暂不可保存润色正文', err, turnId);
        throw err;
      }
      try {
        const { turn, contentRevision } = await api.editTurnProse(saveId, turnId, proseText);
        if (activeSaveIdRef.current !== saveId) {
          if (alsoResync && turn.turnIndex > 0) {
            pushToast('原存档正文已保存，当前已切换存档，未执行场记重抽');
          }
          return;
        }
        dispatchActiveSave({
          type: 'APPLY_TURN_UPDATE',
          saveId,
          turn,
          expectedProseVersion: previousTurn?.proseVersion,
          contentRevision,
        });
        if (alsoResync && turn.turnIndex > 0) {
          const resyncResult = await handleResyncAftermath(turnId, false, turn.proseVersion, saveId);
          if (!resyncResult.ok) {
            pushToast('正文已保存，场记未更新；可稍后重试');
          }
        }
      } catch (err) {
        pushErrorNotice('正文润色', '保存润色正文失败', err, turnId);
        throw err;
      }
    },
    [dispatchActiveSave, handleResyncAftermath, pushErrorNotice, pushToast],
  );

  const handleToggleEvent = useCallback(
    async (eventId: string, enabled: boolean) => {
      const saveId = activeSaveIdRef.current;
      if (!saveId) return;
      try {
        const { state } = await api.toggleEvent(saveId, eventId, enabled);
        if (activeSaveIdRef.current !== saveId) return;
        dispatchActiveSave({ type: 'TOGGLE_EVENT', saveId, eventId, enabled, state });
      } catch (err) {
        pushErrorNotice('状态事件开关', '切换事件生效状态失败', err);
      }
    },
    [dispatchActiveSave, pushErrorNotice],
  );

  const handleManualInstruction = useCallback(
    async (instruction: string) => {
      const saveId = activeSaveIdRef.current;
      if (!saveId) return;
      try {
        await api.manualStateEvent(saveId, instruction);
        await refreshActiveSave(saveId, { preserveWindow: true, onlyIfCurrent: true });
      } catch (err) {
        pushErrorNotice('状态速改指令', '应用手工状态修正失败', err);
      }
    },
    [refreshActiveSave, pushErrorNotice],
  );

  const handleApplyStateEvents = useCallback(
    async (events: DomainEventPayload[]) => {
      const saveId = activeSaveIdRef.current;
      if (!saveId || events.length === 0) return;
      try {
        await api.applyStateEvents(saveId, events);
        await refreshActiveSave(saveId, { preserveWindow: true, onlyIfCurrent: true });
      } catch (err) {
        pushErrorNotice('沙盘状态微调', '应用状态变更失败', err);
        throw err;
      }
    },
    [refreshActiveSave, pushErrorNotice],
  );

  const handleWidgetEmitStateEvents = useCallback(
    async (
      events: DomainEventPayload[],
    ): Promise<{ ok: boolean; error?: string; state?: LiveWorldState }> => {
      const saveId = activeSaveIdRef.current;
      if (!saveId) return { ok: false, error: '当前未加载存档' };
      if (streamingRef.current) {
        return { ok: false, error: '当前回合正在推演中，请待正文落盘后再写入状态' };
      }
      if (resyncingTurnIdRef.current) {
        return { ok: false, error: '当前正在重同步场记，请稍候再试' };
      }
      if (aftermathSyncingRef.current) {
        return { ok: false, error: '后台场记正在结算上一回合，请稍候再试' };
      }
      if (widgetStateWriteInFlightRef.current) {
        return { ok: false, error: '上一笔状态写入正在处理中，请勿并发提交' };
      }
      widgetStateWriteInFlightRef.current = true;
      try {
        const res = await api.applyStateEvents(saveId, events, { rejectIfAftermathBusy: true });
        await refreshActiveSave(saveId, { preserveWindow: true, onlyIfCurrent: true });
        return { ok: true, state: res.state };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      } finally {
        widgetStateWriteInFlightRef.current = false;
      }
    },
    [refreshActiveSave],
  );

  const handlePromoteEntity = useCallback(
    async (payload: PromoteEntityPayload) => {
      const saveId = activeSaveIdRef.current;
      if (!saveId) return;
      try {
        const res = await api.promoteEntity(saveId, payload);
        if (payload.mode === 'worldpack') {
          await refreshWorldPacksAndActive();
          if (res.scopeWarning) {
            pushNotice({
              id: `ntc_promote_scope_${Date.now().toString(36)}`,
              level: 'warn',
              stage: '保存设定 · 场景范围提示',
              title: '合并词条可能影响其他开局场景',
              detail: res.scopeWarning,
              createdAt: Date.now(),
            });
          }
          if (res.lintReport && (!res.lintReport.ok || res.lintReport.warnings.length > 0)) {
            pushNotice({
              id: `ntc_promote_lint_${Date.now().toString(36)}`,
              level: res.lintReport.ok ? 'warn' : 'error',
              stage: '保存设定 · 设定词条检查',
              title: res.lintReport.ok
                ? `已收录到作品设定词条（发现 ${res.lintReport.warnings.length} 项检查提示）`
                : `已收录到作品设定词条，但存在 ${res.lintReport.errors.length} 项设定错误`,
              detail: [...res.lintReport.errors, ...res.lintReport.warnings]
                .slice(0, 3)
                .map((x) => formatLintIssueForUi(x) || formatLintIssueMessage(x.message))
                .join('；'),
              createdAt: Date.now(),
            });
          }
        } else {
          await refreshActiveSave(saveId, { preserveWindow: true, onlyIfCurrent: true });
        }
        pushToast(payload.mode === 'worldpack' ? '已收录到作品设定词条' : '已保存到当前存档');
      } catch (err) {
        if (!(err instanceof ApiHttpError && err.status === 409 && err.code === 'ENTITY_CONFLICT')) {
          pushErrorNotice('保存设定到作品', '保存设定失败', err);
        }
        throw err;
      }
    },
    [refreshWorldPacksAndActive, refreshActiveSave, pushNotice, pushErrorNotice, pushToast],
  );

  const handleRepairTurn = useCallback(
    async (turnId: string) => {
      const saveId = activeSaveIdRef.current;
      if (!saveId || streamingRef.current) return;
      setRepairingTurnId(turnId);
      try {
        const { turn } = await api.repairTurn(saveId, turnId);
        if (activeSaveIdRef.current === saveId) {
          dispatchActiveSave({ type: 'APPLY_TURN_UPDATE', saveId, turn });
        }
      } catch (err) {
        pushNotice({
          id: `ntc_repair_err_${turnId}_${Date.now().toString(36)}`,
          level: 'error',
          stage: '成文质检',
          title: '正文精修失败',
          detail: err instanceof Error ? err.message : String(err),
          turnId,
          createdAt: Date.now(),
        });
      } finally {
        setRepairingTurnId(null);
      }
    },
    [dispatchActiveSave, pushNotice],
  );

  const resolveDefaultPresetForWorldPack = useCallback(
    (wpId: string | null | undefined, fallbackPresetId?: string) => {
      const targetWp = wpId ? worldpacks.find((w) => w.id === wpId) : undefined;
      const exclusive = targetWp
        ? presets.find((p) => p.ownerWorldPackId === targetWp.id)
        : undefined;
      if (exclusive) return exclusive.id;
      const general = presets.filter((p) => !p.ownerWorldPackId);
      if (fallbackPresetId && general.some((p) => p.id === fallbackPresetId)) {
        return fallbackPresetId;
      }
      if (defaultGeneralPresetId && general.some((p) => p.id === defaultGeneralPresetId)) {
        return defaultGeneralPresetId;
      }
      return (
        general.find((p) => p.id === 'dreamforge-native')?.id ||
        general[0]?.id ||
        presets[0]?.id ||
        ''
      );
    },
    [presets, worldpacks, defaultGeneralPresetId],
  );

  const refreshNewSavePersonas = useCallback(async () => {
    try {
      const { personas: list } = await api.listPersonas();
      setNewSavePersonas(list);
      setNewSavePersonaDraft((prev) => {
        if (prev.mode !== 'global_persona') return prev;
        if (prev.globalPersonaId && list.some((p) => p.id === prev.globalPersonaId)) return prev;
        if (prev.globalPersonaId) return { ...prev, mode: 'worldpack_default', globalPersonaId: '' };
        return list.length > 0
          ? { ...prev, globalPersonaId: list[0].id }
          : { ...prev, mode: 'worldpack_default' };
      });
    } catch (err) {
      pushErrorNotice('加载面具', '加载全局面具失败', err);
    }
  }, [pushErrorNotice]);

  const applyNewSavePersonas = useCallback((list: PlayerPersona[]) => {
    setNewSavePersonas(list);
    setNewSavePersonaDraft((prev) => {
      if (prev.mode !== 'global_persona') return prev;
      if (prev.globalPersonaId && list.some((p) => p.id === prev.globalPersonaId)) return prev;
      if (prev.globalPersonaId) return { ...prev, mode: 'worldpack_default', globalPersonaId: '' };
      return list.length > 0
        ? { ...prev, globalPersonaId: list[0].id }
        : { ...prev, mode: 'worldpack_default' };
    });
  }, []);

  const openNewSaveModal = useCallback(
    (preferredWpId?: string) => {
      if (streamingRef.current) {
        notifyStreamingBlocked('新建存档', '推演期间暂不可新建存档');
        return;
      }
      const targetWpId = preferredWpId ?? activeSaveRef.current?.worldPackMeta.id ?? worldpacks[0]?.id ?? null;
      setNewSavePreferredWpId(targetWpId);
      setNewSaveTitle('');
      setNewSavePresetId(
        resolveDefaultPresetForWorldPack(targetWpId, activeSaveRef.current?.meta.presetId),
      );
      setNewSavePreviewKey(null);
      setNewSavePersonaDraft(EMPTY_NEW_SAVE_PERSONA_DRAFT);
      setNewSavePersonaManagerOpen(false);
      void refreshNewSavePersonas();
      setCustomOpeningWpId(null);
      setCustomOpeningScenarioId('');
      setCustomOpeningTitle('');
      setCustomOpeningLocation('');
      setCustomOpeningWeather('');
      setCustomOpeningContent('');
      setNewSaveModalOpen(true);
    },
    [notifyStreamingBlocked, refreshNewSavePersonas, resolveDefaultPresetForWorldPack, worldpacks],
  );

  const handleCreateNewSave = useCallback(
    async (
      worldPackId: string,
      openingId: string,
      options?: {
        title?: string;
        presetId?: string;
        scenarioId?: string;
        persona?: CreateSavePersonaInput;
        initialBaseAge?: number | null;
        customOpening?: {
          title?: string;
          content: string;
          initialLocation?: string;
          initialWeather?: string;
        };
      },
    ) => {
      if (streamingRef.current) {
        notifyStreamingBlocked('新建存档', '推演期间暂不可新建存档');
        return;
      }
      try {
        const created = await api.createSave({
          worldPackId,
          openingId,
          ...(options?.scenarioId ? { scenarioId: options.scenarioId } : {}),
          presetId:
            options?.presetId ||
            resolveDefaultPresetForWorldPack(worldPackId, activeSave?.meta.presetId),
          ...(options?.title?.trim() ? { title: options.title.trim() } : {}),
          ...(options?.persona ? { persona: options.persona } : {}),
          ...(options?.initialBaseAge !== undefined ? { initialBaseAge: options.initialBaseAge } : {}),
          ...(options?.customOpening ? { customOpening: options.customOpening } : {}),
        });
        setNewSaveModalOpen(false);
        await refreshActiveSave(created.meta.id, { restoreReading: true });
        setWorkspace('play');
      } catch (err) {
        pushErrorNotice('新建存档', '创建新存档失败', err);
      }
    },
    [activeSave?.meta.presetId, notifyStreamingBlocked, resolveDefaultPresetForWorldPack, refreshActiveSave, pushErrorNotice],
  );

  const handleSwitchOpening = useCallback(
    async (openingId: string) => {
      const saveId = activeSaveIdRef.current;
      if (!saveId || streamingRef.current || switchingOpening) return;
      cancelSaveUiStatePending(saveId);
      setSwitchingOpening(true);
      try {
        const updated = await api.switchSaveOpening(saveId, { openingId });
        if (activeSaveIdRef.current === saveId) {
          saveReqSeqRef.current += 1;
          cancelSaveUiStatePending(saveId);
          setSaveUiStateCache(saveId, updated.uiState);
          setHasUnsentDraft(false);
          setClearStagedNonce((n) => n + 1);
          externalDraftNonceRef.current += 1;
          setExternalDraftOverride({
            nonce: externalDraftNonceRef.current,
            text: '',
            directorNote: '',
            forceReplace: true,
            openNote: false,
          });
          dispatchActiveSave({ type: 'REPLACE_DETAIL', detail: updated });
          void api
            .listSaves()
            .then((svRes) => setSaves(svRes.saves))
            .catch(() => undefined);
        }
      } catch (err) {
        pushErrorNotice('切换开场白', '原地切换开场白失败', err);
      } finally {
        setSwitchingOpening(false);
      }
    },
    [dispatchActiveSave, switchingOpening, pushErrorNotice],
  );

  const handleQuickResolveLoop = useCallback(
    async (loopId: string) => {
      const saveId = activeSaveIdRef.current;
      if (!saveId) return;
      try {
        await api.patchOpenLoop(saveId, loopId, { status: 'resolved' });
        await refreshActiveSave(saveId, { preserveWindow: true, onlyIfCurrent: true });
      } catch (err) {
        pushErrorNotice('伏笔待办', '快速收束伏笔待办失败', err);
      }
    },
    [refreshActiveSave, pushErrorNotice],
  );

  const handleForkTurn = useCallback(
    async (turnId: string, saveTitle: string) => {
      const saveId = activeSaveIdRef.current;
      if (!saveId || streamingRef.current) return;
      cancelSaveUiStatePending(saveId);
      resetAftermathWatch();
      try {
        const res = await api.forkSave(saveId, turnId, saveTitle);
        if (activeSaveIdRef.current !== saveId) return;
        saveReqSeqRef.current += 1;
        pendingSwitchSaveIdRef.current = null;
        setSaveUiStateCache(res.newSaveId, res.detail.uiState);
        dispatchActiveSave({ type: 'REPLACE_DETAIL', detail: res.detail });
        rememberActiveSave(res.newSaveId);
        setHasUnsentDraft(false);
        setClearStagedNonce((n) => n + 1);
        setQuickInspectTarget(null);
        setScrollTarget({
          saveId: res.newSaveId,
          turnIndex: res.detail.totalTurns,
          turnId: res.detail.meta.headTurnId,
          offset: 0,
          atBottom: true,
          nonce: Date.now(),
        });
        void refreshBookmarks(res.newSaveId);
        void api
          .listSaves()
          .then((svRes) => setSaves(svRes.saves))
          .catch(() => undefined);
        externalDraftNonceRef.current += 1;
        setExternalDraftOverride({
          nonce: externalDraftNonceRef.current,
          toast: `已进入平行线独立存档「${res.title}」（与原存档完全隔离）`,
        });
      } catch (err) {
        pushErrorNotice('分叉克隆', '克隆为独立平行存档失败', err, turnId);
      }
    },
    [dispatchActiveSave, pushErrorNotice, refreshBookmarks, rememberActiveSave, resetAftermathWatch],
  );

  const [studioWorldPackId, setStudioWorldPackId] = useState<string | null>(null);
  const [studioWorldPackNonce, setStudioWorldPackNonce] = useState(0);
  const [studioPresetId, setStudioPresetId] = useState<string | null>(null);
  const [studioWorldTab, setStudioWorldTab] = useState<WorldPackStudioTab>('config');
  const studioDirtyGuardRef = useRef<(() => string | null) | null>(null);
  const registerStudioDirtyGuard = useCallback((fn: (() => string | null) | null) => {
    studioDirtyGuardRef.current = fn;
  }, []);
  const settingsDirtyGuardRef = useRef<(() => string | null) | null>(null);
  const registerSettingsDirtyGuard = useCallback((fn: (() => string | null) | null) => {
    settingsDirtyGuardRef.current = fn;
  }, []);
  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      const dirtyLabel = studioDirtyGuardRef.current?.() || settingsDirtyGuardRef.current?.();
      if (dirtyLabel) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, []);

  const rememberSidebarOpenPref = useCallback((next: boolean) => {
    if (typeof window === 'undefined' || window.innerWidth < 1100) return;
    setInputSettings((prev) => (prev.sidebarDefaultOpen === next ? prev : { ...prev, sidebarDefaultOpen: next }));
    queueUiStatePatch({ input: { sidebarDefaultOpen: next } });
  }, []);

  const handleCloseDrawer = useCallback(() => {
    setDrawerOpen(false);
    rememberSidebarOpenPref(false);
  }, [rememberSidebarOpenPref]);

  const handleDraftChange = useCallback((saveId: string, draft: { text: string; directorNote: string }) => {
    bumpDraftVersion(saveId);
    setHasUnsentDraft(Boolean(draft.text.trim() || draft.directorNote.trim()));
    queueSaveUiStatePatch(saveId, {
      draftText: draft.text,
      draftDirectorNote: draft.directorNote,
      baseTimelineRevision:
        activeSaveRef.current?.meta.id === saveId
          ? activeSaveRef.current.meta.timelineRevision
          : undefined,
    });
  }, [bumpDraftVersion]);

  const handleDraftClear = useCallback((saveId: string) => {
    setHasUnsentDraft(false);
    queueSaveUiStatePatch(saveId, {
      draftText: '',
      draftDirectorNote: '',
      baseTimelineRevision:
        activeSaveRef.current?.meta.id === saveId
          ? activeSaveRef.current.meta.timelineRevision
          : undefined,
    });
  }, []);

  const handleReadingAnchorChange = useCallback(
    (saveId: string, anchor: { turnIndex: number; turnId?: string; offset: number; atBottom?: boolean }) => {
      const resolvedTurnId =
        anchor.turnId ??
        activeSaveRef.current?.turns.find((t) => t.turnIndex === anchor.turnIndex)?.id ??
        (activeSaveRef.current?.meta.id === saveId ? activeSaveRef.current.meta.headTurnId : undefined);
      queueSaveUiStatePatch(saveId, {
        readingTurnId: resolvedTurnId ?? null,
        readingOffset: anchor.offset,
        readingAtBottom: Boolean(anchor.atBottom),
        baseTimelineRevision:
          activeSaveRef.current?.meta.id === saveId
            ? activeSaveRef.current.meta.timelineRevision
            : undefined,
      });
    },
    [],
  );

  const handleAmbienceChange = useCallback((patch: Partial<UiAmbienceSettings>) => {
    setAmbience((prev) => ({ ...prev, ...patch }));
    queueUiStatePatch({ ambience: patch });
  }, []);

  const handleInputSettingsChange = useCallback((patch: Partial<UiInputSettings>) => {
    setInputSettings((prev) => ({ ...prev, ...patch }));
    queueUiStatePatch({ input: patch });
  }, []);

  const handleShelfChange = useCallback((patch: Partial<UiShelfSettings>) => {
    setShelf((prev) => ({ ...prev, ...patch }));
    queueUiStatePatch({ shelf: patch });
  }, []);

  const handleEnterStudio = useCallback((worldPackId: string) => {
    setStudioWorldPackId(worldPackId);
    setStudioWorldPackNonce((n) => n + 1);
    setStudioSection('world');
    setWorkspace('studio');
  }, []);

  const handleOpenSaveById = useCallback(
    async (saveId: string) => {
      if (streamingRef.current) {
        notifyStreamingBlocked('切换存档', '推演期间暂不可切换存档');
        return;
      }
      try {
        await refreshActiveSave(saveId, { restoreReading: true });
        setWorkspace('play');
      } catch (err) {
        pushErrorNotice('切换存档', '加载存档失败', err);
      }
    },
    [notifyStreamingBlocked, pushErrorNotice, refreshActiveSave],
  );

  const handleOpenOrStartWorldPack = useCallback(
    async (worldPackId: string) => {
      const wpSaves = saves
        .filter((s) => s.worldPackId === worldPackId)
        .sort((a, b) => b.updatedAt - a.updatedAt);
      if (wpSaves.length > 0 && activeSaveIdRef.current === wpSaves[0].id) {
        setWorkspace('play');
        return;
      }
      if (streamingRef.current) {
        notifyStreamingBlocked('打开作品', '推演期间暂不可切换作品存档');
        return;
      }
      try {
        if (wpSaves.length > 0) {
          await refreshActiveSave(wpSaves[0].id, { restoreReading: true });
          setWorkspace('play');
          return;
        }
        openNewSaveModal(worldPackId);
      } catch (err) {
        pushErrorNotice('打开作品', '进入作品存档失败', err);
      }
    },
    [notifyStreamingBlocked, openNewSaveModal, pushErrorNotice, refreshActiveSave, saves],
  );

  const handleImportSaveFromHeader = useCallback(
    async (file: File) => {
      if (importingHeaderSave) return;
      if (streamingRef.current) {
        notifyStreamingBlocked('导入存档', '推演期间暂不可导入存档');
        return;
      }
      setImportingHeaderSave(true);
      try {
        const { meta } = await api.importSave(file);
        await refreshActiveSave(meta.id, { restoreReading: true });
        setWorkspace('play');
      } catch (err) {
        pushErrorNotice('导入存档', '导入存档失败', err);
      } finally {
        setImportingHeaderSave(false);
      }
    },
    [importingHeaderSave, notifyStreamingBlocked, pushErrorNotice, refreshActiveSave],
  );

  const handleDeleteSaveFromHeader = useCallback(
    async (saveId: string, closeMenu: () => void) => {
      if (streamingRef.current || deletingSaveId) return;
      setDeletingSaveId(saveId);
      try {
        await api.deleteSave(saveId);
        setConfirmDeleteSaveId(null);
        const svRes = await api.listSaves();
        setSaves(svRes.saves);
        if (activeSaveIdRef.current === saveId) {
          saveReqSeqRef.current += 1;
          if (svRes.saves[0]) {
            await refreshActiveSave(svRes.saves[0].id, { restoreReading: true });
          } else {
            dispatchActiveSave({ type: 'CLEAR' });
            rememberActiveSave(null);
          }
          closeMenu();
        }
      } catch (err) {
        pushErrorNotice('删除存档', '删除存档失败', err);
      } finally {
        setDeletingSaveId(null);
      }
    },
    [deletingSaveId, dispatchActiveSave, pushErrorNotice, refreshActiveSave, rememberActiveSave],
  );

  const handleCommitRenameSaveFromHeader = useCallback(
    async (saveId: string) => {
      const nextTitle = renameSaveDraft.trim();
      if (!nextTitle || renamingBusy) return;
      setRenamingBusy(true);
      try {
        const { meta } = await api.renameSave(saveId, nextTitle);
        setSaves((prev) =>
          prev.map((s) =>
            s.id === saveId ? { ...s, title: meta.title, updatedAt: meta.updatedAt } : s,
          ),
        );
        dispatchActiveSave({
          type: 'PATCH_META_FIELDS',
          saveId,
          patch: { title: meta.title, updatedAt: meta.updatedAt },
        });
        setRenamingSaveId(null);
        setRenameSaveDraft('');
      } catch (err) {
        pushErrorNotice('重命名存档', '重命名存档失败', err);
      } finally {
        setRenamingBusy(false);
      }
    },
    [dispatchActiveSave, renameSaveDraft, renamingBusy, pushErrorNotice],
  );

  const activeDraftSeed = useMemo(() => {
    if (!activeSave) return null;
    return {
      saveId: activeSave.meta.id,
      revision: activeSave.meta.timelineRevision,
      text: activeSave.uiState.draftText ?? '',
      directorNote: activeSave.uiState.draftDirectorNote ?? '',
    };
  }, [activeSave?.meta.id]);

  const handleQuickInspect = useCallback(
    (turnId: string, turnIndex: number, initialTab?: 'trace' | 'entities' | 'memories' | 'prompt') => {
      setQuickInspectTarget({ turnId, turnIndex, tab: initialTab });
    },
    [],
  );

  const handleFullInspect = useCallback((turnId: string) => {
    setSettingsJump({
      tab: 'diagnostics',
      diagSubTab: 'inspect',
      turnId,
      nonce: Date.now(),
    });
    setWorkspace('settings');
  }, []);

  const handleSubmitTurnAction = useCallback(
    (
      intent: ActionIntent,
      options?: { source: Exclude<TurnSubmitSource, 'regenerate'>; clearDraft?: boolean },
    ) => handleSubmitTurn(intent, options),
    [handleSubmitTurn],
  );

  const activePresetId = activeSave ? activeSave.resolvedPresetId || activeSave.meta.presetId || '' : '';
  const activePresetDoc = presets.find((p) => p.id === activePresetId);
  const mergedDisplayRules = useMemo(
    () =>
      mergeTextRules(
        globalTextRules,
        activePresetDoc?.textRules,
        activeSave?.worldPackMeta.textRules,
      ),
    [globalTextRules, activePresetDoc?.textRules, activeSave?.worldPackMeta.textRules],
  );

  const activeWpSummary = worldpacks.find((w) => w.id === activeSave?.worldPackMeta.id);
  const activeCoverAsset = activeSave?.worldPackMeta.uiConfig?.coverAsset || activeWpSummary?.uiConfig?.coverAsset || '';
  const activeCoverUrl = activeCoverAsset ? assetUrl(activeCoverAsset) : null;

  useEffect(() => {
    setCoverImgError(false);
  }, [activeCoverUrl]);

  const ambientAsset = activeSave
    ? activeSave.worldPackMeta.uiConfig?.regionAssets?.[activeSave.currentRegion] ||
      (ambience.useCoverAsBackdrop ? activeCoverAsset : '') ||
      ambience.globalBackground ||
      null
    : ambience.globalBackground || null;
  const ambientUrl = ambientAsset ? assetUrl(ambientAsset) : null;
  const isPlayAmbient = workspace === 'play' && Boolean(activeSave) && Boolean(ambientUrl);
  const immersiveActive = isPlayAmbient && ambience.immersiveChrome;

  const isStreamingCurrentSave = streaming && streamingSaveId === activeSave?.meta.id;
  const activeOpenLoopsCount =
    activeSave?.state.openLoops.filter((l) => l.status === 'open' || l.status === 'progressed').length ?? 0;

  const handleSelectWorkspace = useCallback(
    async (ws: WorkspaceId) => {
      setMobilePlayMenuOpen(false);
      if (ws === workspace) {
        setMobileNavOpen(false);
        return;
      }
      const studioDirtyLabel = workspace === 'studio' ? studioDirtyGuardRef.current?.() : null;
      const settingsDirtyLabel = workspace === 'settings' ? settingsDirtyGuardRef.current?.() : null;
      const dirtyLabel = studioDirtyLabel || settingsDirtyLabel;
      if (dirtyLabel) {
        const confirmed = await confirm({
          title: '放弃未保存修改？',
          description: `当前「${dirtyLabel}」有未保存修改，确认放弃并切换工作区？`,
          confirmText: '放弃并切换',
          tone: 'danger',
        });
        if (!confirmed) return;
      }
      setWorkspace(ws);
      setMobileNavOpen(false);
    },
    [workspace, confirm],
  );

  const handleToggleCopilot = useCallback((next?: boolean) => {
    const open = typeof next === 'boolean' ? next : !copilotOpen;
    setMobilePlayMenuOpen(false);
    setCopilotOpen(open);
    if (open) {
      setDrawerOpen(false);
      setPlayAuxPanel(null);
    }
  }, [copilotOpen]);

  const handleToggleDrawer = useCallback(() => {
    const open = !drawerOpen;
    setMobilePlayMenuOpen(false);
    setDrawerOpen(open);
    if (open) {
      setCopilotOpen(false);
      setPlayAuxPanel(null);
    }
    rememberSidebarOpenPref(open);
  }, [drawerOpen, rememberSidebarOpenPref]);

  const handleSidePanelChange = useCallback((panel: PlaySidePanel) => {
    setMobilePlayMenuOpen(false);
    if (panel) {
      setCopilotOpen(false);
      setDrawerOpen(false);
    }
    setPlayAuxPanel(panel);
  }, []);

  const handleSwitchSaveInPlace = useCallback(
    (saveId: string) => {
      if (!saveId || streamingRef.current) return;
      void refreshActiveSave(saveId, { restoreReading: true }).catch((err) =>
        pushErrorNotice('切换存档', '加载存档失败', err),
      );
    },
    [refreshActiveSave, pushErrorNotice],
  );

  const selectedNewSaveWp = useMemo(() => {
    if (worldpacks.length === 0) return null;
    if (newSavePreferredWpId) {
      const matched = worldpacks.find((w) => w.id === newSavePreferredWpId);
      if (matched) return matched;
    }
    return worldpacks[0];
  }, [worldpacks, newSavePreferredWpId]);

  const newSaveWorldPackOptions = useMemo(
    () =>
      worldpacks.map((w) => ({
        value: w.id,
        label: w.title,
        badge: w.workKind === 'original' ? '原创' : '改编',
        description: `${(w.tags && w.tags[0]) || (w.description || '').slice(0, 18) || '互动叙事'} · ${w.openings.length} 个开场白 · ${w.entityCount} 词条`,
      })),
    [worldpacks],
  );

  const presetSelectOptions = useMemo(() => {
    const exclusive = presets.filter((p) => p.ownerWorldPackId && p.ownerWorldPackId === selectedNewSaveWp?.id);
    const general = presets.filter((p) => !p.ownerWorldPackId);
    return [...exclusive, ...general].map((p) => ({
      value: p.id,
      label: p.name,
      ...(p.ownerWorldPackId
        ? { badge: '作品专属' }
        : p.id === defaultGeneralPresetId
          ? { badge: '默认通用' }
          : { badge: '通用' }),
    }));
  }, [presets, selectedNewSaveWp?.id, defaultGeneralPresetId]);

  const hasErrorNotice = useMemo(
    () => noticeHistory.some((n) => n.level === 'error'),
    [noticeHistory],
  );
  const showMobileBottomNav = isMobile && !studioMobileSubViewActive && (workspace !== 'play' || mobileNavOpen);

  const currentWorkPackId = activeSave?.worldPackMeta.id ?? null;
  const effectiveSaveMenuScope = currentWorkPackId ? saveMenuScope : 'all';

  const savesByWorkId = useMemo(() => {
    const map = new Map<string, SaveListItem[]>();
    for (const save of saves) {
      const list = map.get(save.worldPackId);
      if (list) list.push(save);
      else map.set(save.worldPackId, [save]);
    }
    for (const list of map.values()) {
      list.sort((a, b) => b.updatedAt - a.updatedAt || b.createdAt - a.createdAt);
    }
    return map;
  }, [saves]);

  const sortedAllWorkEntries = useMemo(
    () =>
      worldpacks
        .map((wp) => {
          const workSaves = savesByWorkId.get(wp.id) ?? [];
          return { wp, workSaves, latest: workSaves[0] ?? null };
        })
        .sort((a, b) => {
          if (a.latest && b.latest) {
            return (
              b.latest.updatedAt - a.latest.updatedAt ||
              (b.wp.createdAt || 0) - (a.wp.createdAt || 0)
            );
          }
          if (a.latest) return -1;
          if (b.latest) return 1;
          return (
            (b.wp.createdAt || 0) - (a.wp.createdAt || 0) ||
            a.wp.title.localeCompare(b.wp.title, 'zh-CN')
          );
        }),
    [worldpacks, savesByWorkId],
  );

  const currentWorkSaves = useMemo(
    () => (currentWorkPackId ? saves.filter((s) => s.worldPackId === currentWorkPackId) : saves),
    [currentWorkPackId, saves],
  );

  const visibleHeaderSaves = useMemo(
    () => (saveMenuScope === 'current' && currentWorkPackId ? currentWorkSaves : saves),
    [saveMenuScope, currentWorkPackId, currentWorkSaves, saves],
  );

  const currentScopeSaveOptions = useMemo(
    () =>
      visibleHeaderSaves.map((s) => {
        const forkOrigin = s.forkedFromTitle
          ? `平行自《${s.forkedFromTitle}》第${s.forkedFromTurnIndex ?? 0}回 · `
          : '';
        return {
          value: s.id,
          label: s.title,
          badge: s.forkedFromTitle
            ? `平行线 · ${s.turnCount} 回`
            : `${s.turnCount} 回`,
          description: `${forkOrigin}${s.eraDate} · ${s.location}`,
        };
      }),
    [visibleHeaderSaves],
  );

  const allWorkMenuOptions = useMemo(() => {
    const out: Array<{
      value: string;
      label: string;
      badge?: string;
      description?: string;
    }> = [];
    for (const entry of sortedAllWorkEntries) {
      out.push({
        value: `wp:${entry.wp.id}`,
        label: entry.wp.title,
        description: entry.latest
          ? `${entry.latest.eraDate} · ${entry.latest.location} · ${entry.workSaves.length} 档 · 最新第 ${entry.latest.turnCount} 回`
          : '尚未开档',
      });
      if (expandedWorkIds[entry.wp.id]) {
        for (const save of entry.workSaves) {
          out.push({
            value: `save:${save.id}`,
            label: save.title,
            badge: `${save.turnCount} 回`,
            description: `${save.eraDate} · ${save.location}`,
          });
        }
      }
    }
    return out;
  }, [sortedAllWorkEntries, expandedWorkIds]);

  const saveSelectOptions = useMemo(
    () => (effectiveSaveMenuScope === 'all' ? allWorkMenuOptions : currentScopeSaveOptions),
    [effectiveSaveMenuScope, allWorkMenuOptions, currentScopeSaveOptions],
  );

  const pluginRuntimeSnapshot = useMemo<PluginRuntimeSnapshot>(
    () => ({
      saveId: activeSave?.meta.id ?? null,
      saveTitle: activeSave?.meta.title ?? '',
      headTurnId: activeSave?.meta.headTurnId ?? null,
      headTurnIndex: activeSave
        ? (selectHeadTurn(activeSave.turns, activeSave.meta.headTurnId)?.turnIndex ?? null)
        : null,
      timelineRevision: activeSave?.meta.timelineRevision ?? null,
      contentRevision: activeSave?.meta.contentRevision ?? null,
      attachmentRevision: activeSave?.meta.attachmentRevision ?? null,
      streaming,
      aftermathPending: aftermathPhase !== 'idle',
      state: activeSave?.state ?? null,
      worldPackMetaId: activeSave?.worldPackMeta.id ?? null,
      worldPackTitle: activeSave?.worldPackMeta.title ?? '',
      totalTurns: activeSave?.totalTurns,
      pluginStates: activeSave?.pluginStates ?? EMPTY_PLUGIN_STATES,
      attachments: activeSave?.attachments ?? EMPTY_ATTACHMENTS,
    }),
    [activeSave, streaming, aftermathPhase],
  );

  const handlePluginNotify = useCallback(
    (message: string, tone?: string) => {
      const prefix = tone === 'danger' ? '插件错误：' : tone === 'warn' ? '插件提示：' : '';
      pushToast(`${prefix}${message}`);
    },
    [pushToast],
  );

  const pendingPluginRefreshSaveIdRef = useRef<string | null>(null);

  const handlePluginRefreshActiveSave = useCallback(() => {
    const id = activeSaveIdRef.current;
    if (!id) return;
    if (streamingRef.current) {
      pendingPluginRefreshSaveIdRef.current = id;
      return;
    }
    pendingPluginRefreshSaveIdRef.current = null;
    void refreshActiveSave(id, { preserveWindow: true, onlyIfCurrent: true }).catch(() => {
      // 忽略插件触发的局部刷新失败，后续 SSE / 手动刷新会兜底
    });
  }, [refreshActiveSave]);

  useEffect(() => {
    if (streaming || !pendingPluginRefreshSaveIdRef.current) return;
    const targetId = pendingPluginRefreshSaveIdRef.current;
    pendingPluginRefreshSaveIdRef.current = null;
    if (activeSaveIdRef.current !== targetId) return;
    void refreshActiveSave(targetId, { preserveWindow: true, onlyIfCurrent: true }).catch(() => {
      // 忽略流式结束补刷失败，后续 SSE / 手动刷新会兜底
    });
  }, [streaming, refreshActiveSave]);

  return (
    <PluginRuntimeProvider
      snapshot={pluginRuntimeSnapshot}
      onNotify={handlePluginNotify}
      onRefreshActiveSave={handlePluginRefreshActiveSave}
    >
    <div
      className={`relative flex h-dvh w-screen overflow-hidden ${isMobile ? 'flex-col' : ''} ${
        immersiveActive ? 'df-immersive-chrome df-play-ambience-active' : ''
      }`}
      style={{
        background: 'var(--bg-app)',
        color: 'var(--text-main)',
        ...(immersiveActive
          ? ({ '--ambience-card-opacity': `${ambience.cardOpacity}%` } as React.CSSProperties)
          : {}),
      }}
    >
      {immersiveActive && (
        <AmbientBackdrop
          className="df-app-ambience"
          url={ambientUrl}
          backdropBlur={ambience.backdropBlur}
          backdropDim={ambience.backdropDim}
        />
      )}

      {/* 左侧极简可收起导航栏（移动端聊天页默认隐藏由封面头像呼出，非聊天 4 页底栏常驻） */}
      {(!isMobile || showMobileBottomNav) && (
        <div className={isMobile ? 'relative z-40 order-last' : 'contents'}>
          <NavRail
            mobile={isMobile}
            activeWorkspace={workspace}
            onSelectWorkspace={handleSelectWorkspace}
            collapsed={railCollapsed}
            onToggleCollapsed={() => setRailCollapsed((v) => !v)}
            theme={resolvedTheme}
            themeOverride={themeOverride}
            readingFont={readingFont}
            proseScale={proseScale}
            ambience={ambience}
            inputSettings={inputSettings}
            onThemeOverrideChange={handleThemeOverrideChange}
            onColorModeToggle={handleColorModeChange}
            onReadingFontChange={handleReadingFontChange}
            onProseScaleChange={handleProseScaleChange}
            onAmbienceChange={handleAmbienceChange}
            onInputSettingsChange={handleInputSettingsChange}
            onToast={pushToast}
            onNotice={pushNotice}
            badges={{
              turns: activeSave ? activeSave.totalTurns : 0,
              entities: activeWpSummary?.entityCount,
              openLoops: activeOpenLoopsCount,
            }}
            aftermathSyncing={aftermathSyncing}
            aftermathStage={aftermathStage}
            noticeCount={noticeHistory.length}
            hasErrorNotice={hasErrorNotice}
            onOpenNoticeHistory={() => setNoticeModalOpen(true)}
          />
        </div>
      )}

      {/* 右侧主容器：聊天专属极简顶栏 + 当前激活工作区 */}
      <div className="relative z-10 flex min-w-0 flex-1 flex-col overflow-hidden">
        {workspace === 'play' && (
        <header
          className="df-app-header df-glass relative flex h-12 shrink-0 items-center justify-between gap-2 border-b px-2.5 text-xs sm:h-13 sm:gap-3 sm:px-4"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          {isMobile && aftermathSyncing && (
            <span
              className="pointer-events-none absolute inset-x-0 bottom-0 h-0.5 animate-pulse"
              style={{ background: 'var(--accent-secondary)' }}
              aria-hidden="true"
            />
          )}
          <div className="flex min-w-0 flex-1 items-center gap-2 sm:flex-initial">
            {isMobile && (
              <button
                type="button"
                onClick={() => {
                  setPlayAuxPanel(null);
                  setMobileAppearanceOpen(false);
                  setMobilePlayMenuOpen(false);
                  setMobileNavOpen((v) => !v);
                }}
                aria-expanded={mobileNavOpen}
                aria-label="展开或收起导航菜单"
                title={mobileNavOpen ? '收起导航菜单' : '点击展开导航菜单'}
                className="relative inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border transition-all active:scale-95"
                style={{
                  background: activeCoverUrl && !coverImgError ? 'var(--bg-elevated)' : 'var(--accent-primary-soft)',
                  borderColor: mobileNavOpen ? 'var(--accent-primary)' : 'var(--border-subtle)',
                  boxShadow: mobileNavOpen ? '0 0 0 2px var(--accent-primary-soft)' : undefined,
                  color: 'var(--accent-primary)',
                }}
              >
                {activeCoverUrl && !coverImgError ? (
                  <div className="absolute inset-0 overflow-hidden rounded-[inherit]">
                    <img
                      src={activeCoverUrl}
                      alt={activeSave?.worldPackMeta.title || '造梦工坊'}
                      className="h-full w-full object-cover"
                      onError={() => setCoverImgError(true)}
                    />
                  </div>
                ) : (
                  <Sparkles className="h-4 w-4" />
                )}
                <span
                  className="absolute -bottom-0.5 -right-0.5 inline-flex h-3.5 w-3.5 items-center justify-center rounded-full border"
                  style={{ background: 'var(--accent-primary)', color: 'var(--accent-primary-contrast)', borderColor: 'var(--bg-panel)' }}
                  aria-hidden="true"
                >
                  <Menu className="h-2.5 w-2.5" />
                </span>
              </button>
            )}
            <DfSelect
              value={activeSave?.meta.id || ''}
              disabled={streaming}
              onChange={(val) => {
                if (!val) return;
                if (val.startsWith('wp:')) {
                  const wpId = val.slice(3);
                  const entry = sortedAllWorkEntries.find((item) => item.wp.id === wpId);
                  if (!entry) return;
                  if (entry.latest) handleSwitchSaveInPlace(entry.latest.id);
                  else openNewSaveModal(entry.wp.id);
                  return;
                }
                if (val.startsWith('save:')) {
                  handleSwitchSaveInPlace(val.slice(5));
                  return;
                }
                handleSwitchSaveInPlace(val);
              }}
              onOpenChange={(open) => {
                if (!open) {
                  setConfirmDeleteSaveId(null);
                  setRenamingSaveId(null);
                  setRenameSaveDraft('');
                  setExpandedWorkIds({});
                }
              }}
              options={saveSelectOptions}
              selectedLabel={activeSave?.meta.title || ''}
              placeholder="选择存档"
              title="切换存档"
              emptyText="暂无存档"
              variant="subtle"
              size="sm"
              className="w-full min-w-0 font-medium sm:w-60 lg:w-72"
              minMenuWidth={isMobile ? 280 : 360}
              header={() => (
                <div className="flex items-center justify-between gap-2 px-1">
                  <div className="flex items-center gap-1">
                    {currentWorkPackId && (
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmDeleteSaveId(null);
                          setRenamingSaveId(null);
                          setExpandedWorkIds({});
                          setSaveMenuScope('current');
                        }}
                        className="rounded-md px-2 py-1 text-[11px] font-medium transition-colors"
                        style={{
                          background:
                            saveMenuScope === 'current' ? 'var(--accent-primary-soft)' : 'transparent',
                          color:
                            saveMenuScope === 'current' ? 'var(--accent-primary)' : 'var(--text-muted)',
                        }}
                      >
                        当前作品 ({currentWorkSaves.length})
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmDeleteSaveId(null);
                        setRenamingSaveId(null);
                        setExpandedWorkIds({});
                        setSaveMenuScope('all');
                      }}
                      className="rounded-md px-2 py-1 text-[11px] font-medium transition-colors"
                      style={{
                        background:
                          effectiveSaveMenuScope === 'all'
                            ? 'var(--accent-primary-soft)'
                            : 'transparent',
                        color:
                          effectiveSaveMenuScope === 'all'
                            ? 'var(--accent-primary)'
                            : 'var(--text-muted)',
                      }}
                    >
                      全部作品 ({worldpacks.length})
                    </button>
                  </div>
                  <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                    {effectiveSaveMenuScope === 'all'
                      ? '切换作品 / 展开存档'
                      : '重命名 / 导出 / 备份'}
                  </span>
                </div>
              )}
              renderOptionRow={(opt, { closeMenu }) => {
                if (opt.value.startsWith('wp:')) {
                  const wpId = opt.value.slice(3);
                  const entry = sortedAllWorkEntries.find((item) => item.wp.id === wpId);
                  if (!entry) return null;
                  const latest = entry.latest;
                  const expanded = Boolean(expandedWorkIds[wpId]);
                  const coverAsset = entry.wp.uiConfig?.coverAsset || '';
                  const coverUrl = coverAsset ? assetUrl(coverAsset) : null;
                  const initial = Array.from(entry.wp.title.trim())[0] || '作';
                  const recent = latest ? `${latest.eraDate} · ${latest.location}` : '尚未开档';
                  const summaryLine = `${recent} · ${entry.workSaves.length} 档${
                    latest ? ` · 最新第 ${latest.turnCount} 回` : ''
                  }`;
                  return (
                    <div className="flex w-full items-center gap-1 rounded-lg pr-1 transition-colors hover:bg-[var(--bg-hover)]">
                      <button
                        type="button"
                        role="option"
                        aria-selected={false}
                        onClick={() => {
                          closeMenu();
                          if (latest) handleSwitchSaveInPlace(latest.id);
                          else openNewSaveModal(entry.wp.id);
                        }}
                        className="flex min-w-0 flex-1 items-center gap-2 px-2 py-2 text-left"
                      >
                        <span
                          className="relative inline-flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded-lg text-[11px] font-semibold"
                          style={{
                            background: 'var(--accent-primary-soft)',
                            color: 'var(--accent-primary)',
                          }}
                        >
                          {initial}
                          {coverUrl && (
                            <img
                              src={coverUrl}
                              alt=""
                              className="absolute inset-0 h-full w-full object-cover"
                              onError={(event) => {
                                event.currentTarget.style.display = 'none';
                              }}
                            />
                          )}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span
                            className="block truncate text-xs font-medium"
                            style={{ color: 'var(--text-main)' }}
                          >
                            {entry.wp.title}
                          </span>
                          <span
                            className="mt-0.5 block truncate text-[10.5px]"
                            style={{ color: 'var(--text-muted)' }}
                          >
                            {summaryLine}
                          </span>
                        </span>
                      </button>
                      <button
                        type="button"
                        disabled={entry.workSaves.length === 0}
                        aria-expanded={expanded}
                        onClick={(event) => {
                          event.stopPropagation();
                          setExpandedWorkIds((prev) => ({ ...prev, [wpId]: !prev[wpId] }));
                        }}
                        className="df-btn-ghost h-7 shrink-0 gap-0.5 px-1.5 text-[10.5px] disabled:opacity-40"
                        style={{ color: expanded ? 'var(--accent-primary)' : 'var(--text-muted)' }}
                        title={expanded ? '收起该作品的存档列表' : '展开该作品的存档列表'}
                      >
                        {entry.workSaves.length} 档 ▾
                      </button>
                    </div>
                  );
                }
                if (opt.value.startsWith('save:')) {
                  const saveId = opt.value.slice(5);
                  const save = saves.find((item) => item.id === saveId);
                  if (!save) return null;
                  const selected = activeSave?.meta.id === saveId;
                  return (
                    <button
                      type="button"
                      role="option"
                      aria-selected={selected}
                      onClick={() => {
                        closeMenu();
                        handleSwitchSaveInPlace(save.id);
                      }}
                      className="flex w-full items-center justify-between gap-2 rounded-lg py-2 pl-7 pr-2.5 text-left transition-colors hover:bg-[var(--bg-hover)]"
                      style={{
                        background: selected ? 'var(--accent-primary-soft)' : 'transparent',
                        color: selected ? 'var(--accent-primary)' : 'var(--text-main)',
                      }}
                    >
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1.5">
                          <span className="truncate text-xs font-medium">{save.title}</span>
                          {save.forkedFromTitle && (
                            <span
                              className="df-badge shrink-0 px-1.5 py-0.5 font-mono text-[10px]"
                              style={{
                                background: 'var(--bg-elevated)',
                                color: 'var(--text-muted)',
                              }}
                            >
                              平行线
                            </span>
                          )}
                        </span>
                        <span
                          className="mt-0.5 block truncate text-[10.5px]"
                          style={{ color: 'var(--text-muted)' }}
                        >
                          {save.eraDate} · {save.location}
                        </span>
                      </span>
                      <span className="flex shrink-0 items-center gap-1">
                        <span
                          className="df-badge px-1.5 py-0.5 font-mono text-[10px]"
                          style={{
                            background: 'var(--bg-elevated)',
                            color: 'var(--text-muted)',
                          }}
                        >
                          {save.turnCount} 回
                        </span>
                        {selected && (
                          <Check className="h-3.5 w-3.5" style={{ color: 'var(--accent-primary)' }} />
                        )}
                      </span>
                    </button>
                  );
                }
                if (renamingSaveId !== opt.value) return null;
                return (
                  <div
                    className="flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5"
                    style={{ background: 'var(--bg-elevated)' }}
                    onClick={(e) => e.stopPropagation()}
                  >
                    <input
                      type="text"
                      value={renameSaveDraft}
                      onChange={(e) => setRenameSaveDraft(e.target.value)}
                      onKeyDown={(e) => {
                        const native = e.nativeEvent as KeyboardEvent & { isComposing?: boolean };
                        if (native.isComposing || e.keyCode === 229) return;
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void handleCommitRenameSaveFromHeader(opt.value);
                        } else if (e.key === 'Escape') {
                          e.preventDefault();
                          setRenamingSaveId(null);
                          setRenameSaveDraft('');
                        }
                      }}
                      maxLength={60}
                      autoFocus
                      disabled={renamingBusy}
                      placeholder="输入新存档名称"
                      aria-label="重命名存档"
                      className="df-input h-8 min-w-0 flex-1 px-2 text-xs sm:h-7"
                    />
                    <button
                      type="button"
                      disabled={renamingBusy || !renameSaveDraft.trim()}
                      onClick={() => void handleCommitRenameSaveFromHeader(opt.value)}
                      className="df-btn-primary h-8 w-8 shrink-0 p-0 sm:h-7 sm:w-7"
                      title="保存存档名称"
                      aria-label="保存存档名称"
                    >
                      <Check className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={renamingBusy}
                      onClick={() => {
                        setRenamingSaveId(null);
                        setRenameSaveDraft('');
                      }}
                      className="df-btn-ghost h-8 w-8 shrink-0 p-0 sm:h-7 sm:w-7"
                      title="取消重命名"
                      aria-label="取消重命名"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              }}
              renderOptionAction={(opt, { closeMenu }) => {
                if (opt.value.startsWith('wp:') || opt.value.startsWith('save:')) return null;
                const confirming = confirmDeleteSaveId === opt.value;
                const deleting = deletingSaveId === opt.value;
                if (confirming) {
                  return (
                    <div className="flex items-center gap-0.5 pr-1">
                      <button
                        type="button"
                        disabled={Boolean(deletingSaveId)}
                        onClick={() => void handleDeleteSaveFromHeader(opt.value, closeMenu)}
                        className="inline-flex h-6 items-center gap-0.5 rounded-md px-1.5 text-[10.5px] font-semibold transition-colors disabled:opacity-40"
                        style={{
                          background: 'var(--accent-danger-soft)',
                          color: 'var(--accent-danger)',
                        }}
                        title="确认永久删除此存档"
                      >
                        <Check className="h-3 w-3" />
                        <span>{deleting ? '删除中' : '删除'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={Boolean(deletingSaveId)}
                        onClick={() => setConfirmDeleteSaveId(null)}
                        className="df-btn-ghost h-6 w-6 p-0"
                        title="取消"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  );
                }
                return (
                  <div className="flex items-center gap-0.5">
                    <button
                      type="button"
                      disabled={streaming || Boolean(deletingSaveId) || renamingBusy}
                      onClick={() => {
                        setConfirmDeleteSaveId(null);
                        setRenamingSaveId(opt.value);
                        setRenameSaveDraft(opt.label);
                      }}
                      className="df-btn-ghost h-6 w-6 p-0 opacity-65 hover:opacity-100 disabled:opacity-30"
                      style={{ color: 'var(--text-muted)' }}
                      title="重命名此存档"
                      aria-label={`重命名存档 ${opt.label}`}
                    >
                      <Pencil className="h-3 w-3" />
                    </button>
                    <a
                      href={api.exportSaveUrl(opt.value)}
                      download
                      className="df-btn-ghost h-6 w-6 p-0 opacity-65 hover:opacity-100"
                      style={{ color: 'var(--text-muted)' }}
                      title="导出当前时间线正文 (.md)"
                      aria-label={`导出正文 ${opt.label}`}
                    >
                      <FileText className="h-3 w-3" />
                    </a>
                    <a
                      href={api.backupSaveUrl(opt.value)}
                      download
                      className="df-btn-ghost h-6 w-6 p-0 opacity-65 hover:opacity-100"
                      style={{ color: 'var(--text-muted)' }}
                      title="备份完整存档文件 (.sqlite)"
                      aria-label={`备份存档 ${opt.label}`}
                    >
                      <Archive className="h-3 w-3" />
                    </a>
                    <button
                      type="button"
                      disabled={streaming || Boolean(deletingSaveId) || renamingBusy}
                      onClick={() => {
                        setRenamingSaveId(null);
                        setConfirmDeleteSaveId(opt.value);
                      }}
                      className="df-btn-ghost h-6 w-6 p-0 opacity-65 hover:opacity-100 disabled:opacity-30"
                      style={{ color: 'var(--text-muted)' }}
                      title="删除此存档"
                      aria-label={`删除存档 ${opt.label}`}
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                );
              }}
              footer={(closeMenu) => (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={streaming}
                    onClick={() => {
                      closeMenu();
                      openNewSaveModal(activeSave?.worldPackMeta.id);
                    }}
                    className="flex min-w-0 flex-1 items-center gap-1.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-40"
                    style={{ color: 'var(--accent-primary)' }}
                  >
                    <Plus className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">
                      {activeSave
                        ? `${activeSave.worldPackMeta.title.split(/[（(]/)[0].trim()} · 新开存档`
                        : '新建存档'}
                    </span>
                  </button>
                  <button
                    type="button"
                    disabled={importingHeaderSave || streaming}
                    onClick={() => {
                      closeMenu();
                      headerSaveImportRef.current?.click();
                    }}
                    className="df-btn-ghost h-8 shrink-0 gap-1 px-2 text-[11px] disabled:opacity-40"
                    title="从本地 .sqlite 备份导入存档"
                  >
                    <Upload className="h-3 w-3" />
                    <span>{importingHeaderSave ? '导入中…' : '导入存档'}</span>
                  </button>
                </div>
              )}
            />
            <input
              ref={headerSaveImportRef}
              type="file"
              accept=".sqlite"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) void handleImportSaveFromHeader(f);
              }}
            />

            {activeSave && (
              <span
                className="hidden items-center gap-1.5 truncate pl-1.5 text-[11.5px] xl:inline-flex"
                style={{ color: 'var(--text-muted)' }}
              >
                <span className="h-3 w-px" style={{ background: 'var(--border-subtle)' }} />
                <span className="truncate">
                  {activeSave.state.world.eraDate} · {activeSave.state.world.location}
                </span>
              </span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {!isMobile && aftermathSyncing && (
              <span
                className="df-pill mr-1 h-7 px-2.5 text-[11px] font-medium"
                style={{
                  background: 'var(--accent-secondary-soft)',
                  color: 'var(--accent-secondary)',
                }}
                title="后台正在记录本回变动，完成后即可发送下一回合；当前可先起草内容"
              >
                <span
                  className="inline-block h-1.5 w-1.5 animate-pulse rounded-full"
                  style={{ background: 'var(--accent-secondary)' }}
                />
                <span>{aftermathStage ? `后台记录中 · ${aftermathStage}` : '后台记录中'}</span>
              </span>
            )}

            {!isMobile && noticeHistory.length > 0 && (
              <button
                type="button"
                onClick={() => setNoticeModalOpen(true)}
                className="df-pill mr-1 h-7 gap-1 px-2.5 text-[11px] font-medium"
                style={{
                  background: hasErrorNotice
                    ? 'rgba(239, 68, 68, 0.14)'
                    : 'rgba(245, 158, 11, 0.15)',
                  color: hasErrorNotice ? '#ef4444' : '#f59e0b',
                }}
                title="点击回看本存档全部异常提醒"
                aria-label={`查看异常提醒记录（${noticeHistory.length} 条）`}
              >
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span>异常提醒 ({noticeHistory.length})</span>
              </button>
            )}

            {!isMobile && activeSave && (
              <>
                <button
                  type="button"
                  disabled={streaming}
                  onClick={() => handleSidePanelChange(playAuxPanel ? null : 'toc')}
                  className="df-btn-ghost h-8 gap-1.5 px-2 text-xs"
                  style={
                    playAuxPanel
                      ? { color: 'var(--accent-primary)', background: 'var(--accent-primary-soft)' }
                      : undefined
                  }
                  title={
                    streaming
                      ? '回合推演中暂不可切换目录'
                      : '目录：全档回合、收藏与全文检索（Ctrl+Shift+F 检索）'
                  }
                  aria-label="目录"
                  aria-pressed={Boolean(playAuxPanel)}
                >
                  <List className="h-3.5 w-3.5 shrink-0" />
                  <span className="hidden lg:inline">目录</span>
                  {bookmarks.length > 0 && (
                    <span
                      className="df-tabular rounded-full px-1.5 py-0.5 font-mono text-[10px]"
                      style={{ background: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' }}
                    >
                      {bookmarks.length > 99 ? '99+' : bookmarks.length}
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  disabled={streaming}
                  onClick={() => handleToggleCopilot()}
                  className="df-btn-ghost h-8 gap-1.5 px-2 text-xs"
                  style={
                    copilotOpen
                      ? { color: 'var(--accent-primary)', background: 'var(--accent-primary-soft)' }
                      : undefined
                  }
                  title={
                    streaming
                      ? '回合推演中暂不可切换灵感助手'
                      : '灵感助手：戏外剧情助手（Ctrl+Shift+B，只读主线）'
                  }
                  aria-label="灵感助手"
                  aria-pressed={copilotOpen}
                >
                  <Brain className="h-3.5 w-3.5 shrink-0" />
                  <span className="hidden lg:inline">灵感助手</span>
                </button>
              </>
            )}

            <button
              type="button"
              onClick={handleToggleDrawer}
              className="df-btn-ghost h-8 w-8 p-0"
              style={{
                color: drawerOpen ? 'var(--accent-primary)' : 'var(--text-muted)',
                background: drawerOpen ? 'var(--accent-primary-soft)' : undefined,
              }}
              title="展开/收起右侧实时沙盘"
              aria-label="展开或收起右侧实时沙盘"
              aria-pressed={drawerOpen}
            >
              <PanelRight className="h-4 w-4" />
            </button>

            {isMobile && (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setMobilePlayMenuOpen((v) => !v)}
                  className="df-btn-ghost relative h-8 w-8 p-0"
                  style={{
                    color:
                      mobilePlayMenuOpen || copilotOpen || Boolean(playAuxPanel) || mobileAppearanceOpen
                        ? 'var(--accent-primary)'
                        : 'var(--text-muted)',
                    background:
                      mobilePlayMenuOpen || copilotOpen || Boolean(playAuxPanel) || mobileAppearanceOpen
                        ? 'var(--accent-primary-soft)'
                        : undefined,
                  }}
                  title="更多阅读工具"
                  aria-label="更多阅读工具"
                  aria-expanded={mobilePlayMenuOpen}
                  data-testid="mobile-play-more-btn"
                >
                  <MoreHorizontal className="h-4 w-4" />
                  {noticeHistory.length > 0 ? (
                    <span
                      className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full"
                      style={{ background: hasErrorNotice ? '#ef4444' : '#f59e0b' }}
                    />
                  ) : (
                    bookmarks.length > 0 &&
                    !mobilePlayMenuOpen && (
                      <span
                        className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full"
                        style={{ background: 'var(--accent-primary)' }}
                      />
                    )
                  )}
                </button>
                {mobilePlayMenuOpen && (
                  <>
                    <div className="fixed inset-0 z-30" onClick={() => setMobilePlayMenuOpen(false)} />
                    <div
                      role="menu"
                      className="df-popover df-popover-in absolute right-0 top-full z-40 mt-1.5 w-48 space-y-0.5 p-1.5 text-xs"
                    >
                      {activeSave && (
                        <>
                          <button
                            type="button"
                            role="menuitem"
                            disabled={streaming}
                            onClick={() => {
                              setMobilePlayMenuOpen(false);
                              handleSidePanelChange(playAuxPanel ? null : 'toc');
                            }}
                            className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-40"
                            style={{
                              color: playAuxPanel ? 'var(--accent-primary)' : 'var(--text-main)',
                            }}
                          >
                            <span className="flex items-center gap-2">
                              <List className="h-3.5 w-3.5 shrink-0" />
                              <span>目录</span>
                            </span>
                            {bookmarks.length > 0 && (
                              <span
                                className="df-tabular rounded-full px-1.5 py-0.5 font-mono text-[10px]"
                                style={{ background: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' }}
                              >
                                {bookmarks.length > 99 ? '99+' : bookmarks.length}
                              </span>
                            )}
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            disabled={streaming}
                            onClick={() => {
                              setMobilePlayMenuOpen(false);
                              handleToggleCopilot();
                            }}
                            className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-40"
                            style={{
                              color: copilotOpen ? 'var(--accent-primary)' : 'var(--text-main)',
                            }}
                          >
                            <span className="flex items-center gap-2">
                              <Brain className="h-3.5 w-3.5 shrink-0" />
                              <span>灵感助手</span>
                            </span>
                            {copilotOpen && (
                              <span className="h-1.5 w-1.5 rounded-full" style={{ background: 'var(--accent-primary)' }} />
                            )}
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setMobilePlayMenuOpen(false);
                          setPlayAuxPanel(null);
                          setMobileAppearanceOpen((v) => !v);
                        }}
                        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-[var(--bg-hover)]"
                        style={{
                          color: mobileAppearanceOpen ? 'var(--accent-primary)' : 'var(--text-main)',
                        }}
                      >
                        <Palette className="h-3.5 w-3.5 shrink-0" />
                        <span>阅读与外观</span>
                      </button>
                      {noticeHistory.length > 0 && (
                        <>
                          <div className="my-1 h-px" style={{ background: 'var(--border-subtle)' }} />
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setMobilePlayMenuOpen(false);
                              setNoticeModalOpen(true);
                            }}
                            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left font-medium transition-colors hover:bg-[var(--bg-hover)]"
                            style={{ color: hasErrorNotice ? '#ef4444' : '#f59e0b' }}
                          >
                            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                            <span>异常提醒 ({noticeHistory.length})</span>
                          </button>
                        </>
                      )}
                      {aftermathSyncing && (
                        <>
                          <div className="my-1 h-px" style={{ background: 'var(--border-subtle)' }} />
                          <div
                            className="flex items-center gap-2 px-2.5 py-1.5 text-[11px]"
                            style={{ color: 'var(--accent-secondary)' }}
                          >
                            <span
                              className="inline-block h-1.5 w-1.5 animate-pulse rounded-full"
                              style={{ background: 'var(--accent-secondary)' }}
                            />
                            <span>{aftermathStage ? `记录中 · ${aftermathStage}` : '后台场记记录中…'}</span>
                          </div>
                        </>
                      )}
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        </header>
        )}

        {/* 工作区主体路由：游玩台挂载一次并保活，切走仅隐藏 */}
        {activeSave && (
          <div className={workspace === 'play' ? 'contents' : 'hidden'}>
          <PlayWorkspace
            activeSave={activeSave}
            active={workspace === 'play'}
            bookmarks={bookmarks}
            bookmarkedTurnIds={bookmarkedTurnIds}
            onToggleBookmark={handleToggleBookmark}
            onUpdateBookmark={handleUpdateBookmark}
            onDeleteBookmark={handleDeleteBookmark}
            onOpenBookmark={handleOpenBookmark}
            onOpenSearchHit={handleOpenSearchHit}
            resolvedTheme={resolvedTheme}
            drawerOpen={drawerOpen}
        isCompactViewport={viewportWidth < 1100}
            isMobile={isMobile}
            onCloseDrawer={handleCloseDrawer}
            copilotOpen={copilotOpen}
            onToggleCopilot={handleToggleCopilot}
            sidePanel={playAuxPanel}
            onSidePanelChange={handleSidePanelChange}
            streaming={isStreamingCurrentSave}
            aftermathPending={aftermathSyncing}
            aftermathLocked={aftermathLocked}
            aftermathPhase={aftermathPhase}
            aftermathStage={aftermathStage}
            aftermathElapsedSec={aftermathElapsedSec}
            onRecheckAftermath={handleRecheckAftermath}
            clearStagedNonce={clearStagedNonce}
            stageMessage={isStreamingCurrentSave ? stageMessage : ''}
            traceSteps={isStreamingCurrentSave ? traceSteps : EMPTY_TRACE_STEPS}
            streamingUserInput={isStreamingCurrentSave ? streamingUserInput : ''}
            streamingThinking={isStreamingCurrentSave ? streamingThinking : ''}
            streamingThinkingStartedAt={isStreamingCurrentSave ? streamingThinkingStartedAt : null}
            streamingProse={isStreamingCurrentSave ? streamingProse : ''}
            streamingStartedAt={isStreamingCurrentSave ? streamingStartedAt : null}
            liveContext={isStreamingCurrentSave ? liveContext : null}
            liveUsage={isStreamingCurrentSave ? liveUsage : null}
            directorMode={directorMode}
            onDirectorModeChange={setDirectorMode}
            resyncingTurnId={resyncingTurnId}
            repairingTurnId={repairingTurnId}
            switchingOpening={switchingOpening}
            onSwitchOpening={handleSwitchOpening}
            onOpenNewSave={openNewSaveModal}
            mergedDisplayRules={mergedDisplayRules}
            colorMode={resolvedTheme.colorMode}
            onSubmitTurn={handleSubmitTurnAction}
            onAbortTurn={handleAbortTurn}
            onRegenerateTurn={handleRegenerateTurn}
            onDeleteTurn={handleDeleteTurn}
            onSaveProseEdit={handleSaveProseEdit}
            onResyncAftermath={async (turnId) => { await handleResyncAftermath(turnId); }}
            onToggleEvent={handleToggleEvent}
            onManualInstruction={handleManualInstruction}
            onApplyStateEvents={handleApplyStateEvents}
            onWidgetEmitStateEvents={handleWidgetEmitStateEvents}
            onPromoteEntity={handlePromoteEntity}
            onRepairTurn={handleRepairTurn}
            onForkTurn={handleForkTurn}
            onRevisionConflict={() => {
              if (activeSaveIdRef.current) {
                void refreshActiveSave(activeSaveIdRef.current, { onlyIfCurrent: true });
              }
            }}
            hasUnsentDraft={hasUnsentDraft}
            onQuickInspect={handleQuickInspect}
            onQuickResolveLoop={handleQuickResolveLoop}
            onJumpWorkspace={setWorkspace}
            onNotice={pushNotice}
            loadingOlderTurns={loadingOlderTurns}
            onLoadOlderTurns={handleLoadOlderTurns}
            loadingNewerTurns={loadingNewerTurns}
            onLoadNewerTurns={handleLoadNewerTurns}
            scrollTarget={scrollTarget}
            externalDraftOverride={externalDraftOverride}
            onReadingAnchorChange={handleReadingAnchorChange}
            onJumpToTurn={handleJumpToTurn}
            draftSeed={activeDraftSeed}
            onDraftChange={handleDraftChange}
            onDraftClear={handleDraftClear}
            enterToSend={inputSettings.enterToSend}
            scrollMode={inputSettings.scrollMode}
            showActionOptions={inputSettings.showActionOptions}
            onToggleActionOptions={(next) => handleInputSettingsChange({ showActionOptions: next })}
            ambience={ambience}
            ambientUrl={ambientUrl}
            immersiveChrome={immersiveActive}
            mobileBottomNavVisible={isMobile && mobileNavOpen}
          />
          </div>
        )}

        {workspace === 'play' && !activeSave && (
          <div className="df-canvas flex flex-1 flex-col items-center justify-center gap-4 p-8 text-center">
            <div
              className="flex h-12 w-12 items-center justify-center rounded-2xl"
              style={{
                background: 'var(--accent-primary-soft)',
                color: 'var(--accent-primary)',
              }}
            >
              <Sparkles className="h-6 w-6" />
            </div>
            <div>
              <h2 className="text-base font-semibold">欢迎来到造梦工坊</h2>
              <p className="mt-1 text-xs" style={{ color: 'var(--text-muted)' }}>
                选择一个原生作品与开场白，开启你的交互式长篇叙事旅程
              </p>
            </div>
            <button
              type="button"
              onClick={() => openNewSaveModal()}
              className="df-btn-primary h-9 px-5 text-xs"
            >
              <Plus className="h-4 w-4" />
              <span>新建存档</span>
            </button>
          </div>
        )}

        {workspace === 'library' && (
          <LibraryWorkspace
            worldpacks={worldpacks}
            saves={saves}
            activeWorldPackId={activeSave?.worldPackMeta.id}
            activeSaveId={activeSave?.meta.id}
            streaming={streaming}
            onSwitchSave={handleOpenSaveById}
            isMobile={isMobile}
            theme={resolvedTheme}
            shelf={shelf}
            onShelfChange={handleShelfChange}
            onRefresh={refreshLibrary}
            onOpenWork={handleOpenOrStartWorldPack}
            onOpenNewSaveModal={openNewSaveModal}
            onEnterStudio={handleEnterStudio}
            onError={pushErrorNotice}
            onToast={pushToast}
          />
        )}

        {workspace === 'studio' && (
          <React.Suspense fallback={<WorkspaceLazyFallback />}>
          <StudioWorkspace
            section={studioSection}
            onSectionChange={setStudioSection}
            worldTab={studioWorldTab}
            onWorldTabChange={setStudioWorldTab}
            registerDirtyGuard={registerStudioDirtyGuard}
            isMobile={isMobile}
            onMobileSubViewChange={setStudioMobileSubViewActive}
            worldpacks={worldpacks}
            saves={saves}
            preferredWorldPackId={studioWorldPackId}
            preferredNonce={studioWorldPackNonce}
            onSelectedWorldPackChange={setStudioWorldPackId}
            activeWorldPackId={activeSave?.worldPackMeta.id}
            activeSaveId={activeSave?.meta.id}
            activeSaveTitle={activeSave?.meta.title}
            liveState={activeSave?.state}
            resolvedTheme={resolvedTheme}
            colorMode={resolvedTheme.colorMode}
            onWorldPackChanged={refreshWorldPacksAndActive}
            presets={presets}
            presetUsage={presetUsage}
            defaultGeneralPresetId={defaultGeneralPresetId}
            preferredPresetId={studioPresetId}
            onSelectedPresetChange={setStudioPresetId}
            activePresetId={activePresetId}
            hasActiveSave={Boolean(activeSave)}
            globalTextRules={globalTextRules}
            onPresetsRefresh={refreshPresets}
            onSelectSavePreset={async (presetId) => {
              if (!activeSave) return false;
              try {
                await api.setSavePreset(activeSave.meta.id, presetId);
                dispatchActiveSave({
                  type: 'PATCH_META_FIELDS',
                  saveId: activeSave.meta.id,
                  patch: { presetId },
                  resolvedPresetId: presetId,
                  presetFallback: null,
                });
                return true;
              } catch (err) {
                pushErrorNotice('切换预设', '保存预设切换失败', err);
                return false;
              }
            }}
            onGlobalTextRulesSaved={(rules) => {
              setGlobalTextRules(rules);
              setSettings((prev) => (prev ? { ...prev, globalTextRules: rules } : prev));
            }}
            onNotice={pushNotice}
            onToast={pushToast}
          />
          </React.Suspense>
        )}

        {workspace === 'memory' && activeSave && (
          <React.Suspense fallback={<WorkspaceLazyFallback />}>
          <MemoryDagWorkspace
            isMobile={isMobile}
            activeSave={activeSave}
            saves={saves}
            worldpacks={worldpacks}
            streaming={streaming}
            onSwitchSave={handleSwitchSaveInPlace}
            onJumpToPlay={() => setWorkspace('play')}
            onJumpToTurnInPlay={(turnIndex) => {
              setWorkspace('play');
              void handleJumpToTurn(turnIndex);
            }}
            resyncingTurnId={resyncingTurnId}
            aftermathLocked={aftermathLocked}
            onSaveMutated={() => refreshActiveSave(activeSave.meta.id, { onlyIfCurrent: true })}
            onResyncTurn={(turnId) => handleResyncAftermath(turnId)}
            onNotice={pushNotice}
            onToast={pushToast}
            onFork={async (turnId, saveTitle) => {
              await handleForkTurn(turnId, saveTitle);
            }}
            onDeleteTurn={async (turnId, turnIndex) => {
              const target =
                activeSave.turns.find((t) => t.id === turnId) ||
                ({ id: turnId, turnIndex: turnIndex ?? 1 } as TurnRecord);
              await handleDeleteTurn(target);
            }}
            onToggleEvent={handleToggleEvent}
          />
          </React.Suspense>
        )}

        {workspace === 'memory' && !activeSave && (
          <div className="df-canvas flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
            <div
              className="flex h-11 w-11 items-center justify-center rounded-2xl"
              style={{ background: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' }}
            >
              <Brain className="h-5 w-5" />
            </div>
            <div className="text-sm font-semibold">暂无已加载的存档</div>
            <p className="max-w-xs text-xs" style={{ color: 'var(--text-muted)' }}>
              返回存档列表或新建一条存档后，即可在此查阅剧情记忆、伏笔、角色变化与时间线。
            </p>
            <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => setWorkspace('play')}
                className="df-btn h-8 px-3.5 text-xs"
              >
                <BookOpen className="h-3.5 w-3.5" />
                <span>返回存档列表</span>
              </button>
              <button
                type="button"
                onClick={() => openNewSaveModal()}
                className="df-btn-primary h-8 px-3.5 text-xs"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>新建存档</span>
              </button>
            </div>
          </div>
        )}

        {workspace === 'settings' && (
          <React.Suspense fallback={<WorkspaceLazyFallback />}>
          <InspectorSettingsWorkspace
            isMobile={isMobile}
            activeSave={activeSave}
            saves={saves}
            worldpacks={worldpacks}
            streaming={streaming}
            onSwitchSave={handleSwitchSaveInPlace}
            noticeCount={noticeHistory.length}
            hasErrorNotice={hasErrorNotice}
            onOpenNoticeHistory={() => setNoticeModalOpen(true)}
            jumpRequest={settingsJump}
            settings={settings}
            onSettingsUpdated={(next) => {
              setSettings(next);
              setGlobalTextRules(next.globalTextRules);
            }}
            onNotice={pushNotice}
            onToast={pushToast}
            registerDirtyGuard={registerSettingsDirtyGuard}
            authRequired={authRequired}
            onLogout={onLogout}
          />
          </React.Suspense>
        )}
      </div>

      {/* 移动端顶部外观图标对应的底部抽屉 */}
      <AppearancePanel
        open={isMobile && mobileAppearanceOpen}
        onClose={() => setMobileAppearanceOpen(false)}
        mode="sheet"
        isMobile={isMobile}
        theme={resolvedTheme}
        themeOverride={themeOverride}
        readingFont={readingFont}
        proseScale={proseScale}
        ambience={ambience}
        inputSettings={inputSettings}
        onThemeOverrideChange={handleThemeOverrideChange}
        onColorModeToggle={handleColorModeChange}
        onReadingFontChange={handleReadingFontChange}
        onProseScaleChange={handleProseScaleChange}
        onAmbienceChange={handleAmbienceChange}
        onInputSettingsChange={handleInputSettingsChange}
        onToast={pushToast}
        onNotice={pushNotice}
      />

      {/* 全局统一轻量底部 Toast（收口 6 个子工作区局部提示） */}
      {globalToast && (
        <div
          role="status"
          aria-live="polite"
          data-testid="global-toast"
          className="df-popover df-fade-in pointer-events-none fixed left-1/2 top-16 z-[10080] flex max-w-[90vw] -translate-x-1/2 items-center gap-1.5 px-3.5 py-2 text-xs font-medium shadow-lg sm:top-16"
          style={{ color: 'var(--accent-secondary)' }}
        >
          <Check className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">{globalToast}</span>
        </div>
      )}

      {/* 持久化步骤报错与降级信息弹窗栈 */}
      <NoticePopupStack
        notices={activePopups}
        onDismiss={(id) => setActivePopups((prev) => prev.filter((n) => n.id !== id))}
        onDismissAll={() => setActivePopups([])}
        onResyncTurn={(tid) => void handleResyncAftermath(tid)}
      />

      {noticeModalOpen && (
        <NoticeHistoryModal
          notices={noticeHistory}
          onClear={() => {
            setNoticeHistory([]);
            setActivePopups([]);
            setNoticeModalOpen(false);
          }}
          onClose={() => setNoticeModalOpen(false)}
          onResyncTurn={(tid) => void handleResyncAftermath(tid)}
        />
      )}

      {/* 游玩台快捷透视弹窗 */}
      {quickInspectTarget && activeSave && (
        <TurnInspectModal
          saveId={activeSave.meta.id}
          turnId={quickInspectTarget.turnId}
          turnIndex={quickInspectTarget.turnIndex}
          initialTab={quickInspectTarget.tab}
          liveSnapshot={
            quickInspectTarget.turnId === '__live__' && isStreamingCurrentSave
              ? (liveContext?.snapshot ?? null)
              : undefined
          }
          liveTraceSteps={
            quickInspectTarget.turnId === '__live__' && isStreamingCurrentSave
              ? traceSteps
              : undefined
          }
          onFullInspect={(tid) => {
            setQuickInspectTarget(null);
            handleFullInspect(tid);
          }}
          onClose={() => setQuickInspectTarget(null)}
        />
      )}

      {/* 新建存档弹窗（顶部选择作品 + 存档名 + 预设，主体清爽展示当前作品开场白） */}
      {newSaveModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
          onClick={() => setNewSaveModalOpen(false)}
        >
          <div
            className="df-popover df-fade-in flex max-h-[86vh] w-full max-w-2xl flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div
              className="flex shrink-0 items-center justify-between border-b px-5 py-3.5 sm:px-6"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <div>
                <h2 className="text-sm font-semibold" style={{ color: 'var(--text-main)' }}>
                  新建存档 · 选择作品与开场白
                </h2>
                <p className="mt-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  同一作品可开启多条独立存档；进入序幕后仍支持原地切换开场白
                </p>
              </div>
              <button
                type="button"
                onClick={() => setNewSaveModalOpen(false)}
                aria-label="关闭新建存档弹窗"
                className="df-btn-ghost h-8 w-8 p-0"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div
              className="grid shrink-0 grid-cols-1 gap-2.5 border-b px-5 py-3 sm:grid-cols-3 sm:px-6"
              style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-elevated)' }}
            >
              <label className="space-y-1">
                <span className="block text-[10.5px] font-medium" style={{ color: 'var(--text-muted)' }}>
                  选择作品
                </span>
                <DfSelect
                  value={selectedNewSaveWp?.id || ''}
                  onChange={(val) => {
                    setNewSavePreferredWpId(val);
                    setNewSavePreviewKey(null);
                    setNewSavePersonaDraft(EMPTY_NEW_SAVE_PERSONA_DRAFT);
                    setCustomOpeningWpId(null);
                    setCustomOpeningScenarioId('');
                    setNewSavePresetId(resolveDefaultPresetForWorldPack(val));
                  }}
                  options={newSaveWorldPackOptions}
                  placeholder="选择作品"
                  size="sm"
                  className="w-full"
                  minMenuWidth={300}
                />
              </label>
              <label className="space-y-1">
                <span className="block text-[10.5px] font-medium" style={{ color: 'var(--text-muted)' }}>
                  存档名称（可选）
                </span>
                <input
                  value={newSaveTitle}
                  onChange={(e) => setNewSaveTitle(e.target.value)}
                  placeholder="留空则自动命名"
                  maxLength={60}
                  className="df-input h-8 w-full px-2.5 text-xs"
                />
              </label>
              <label className="space-y-1">
                <span className="block text-[10.5px] font-medium" style={{ color: 'var(--text-muted)' }}>
                  叙事预设
                </span>
                <DfSelect
                  value={newSavePresetId}
                  onChange={setNewSavePresetId}
                  options={presetSelectOptions}
                  placeholder="选择叙事预设"
                  size="sm"
                  className="w-full"
                />
              </label>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto p-5 sm:p-6">
              {!selectedNewSaveWp ? (
                <div className="py-12 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
                  暂无可用作品，请先前往「作品书架」创建或导入作品。
                </div>
              ) : (
                (() => {
                  const wp = selectedNewSaveWp;
                  const tp = THEME_PRESETS[wp.uiConfig?.themePreset || 'modern_neutral'] || THEME_PRESETS.modern_neutral;
                  const isCustomOpen = customOpeningWpId === wp.id;
                  const personaDraft = newSavePersonaDraft;
                  const isFixedProtagonist = (wp.protagonistMode ?? 'customizable') === 'fixed';
                  const effectiveMode: SavePersonaSource = isFixedProtagonist ? 'worldpack_default' : personaDraft.mode;
                  const selectedGlobalPersona =
                    newSavePersonas.find((p) => p.id === personaDraft.globalPersonaId) || null;
                  const previewProtagonistName =
                    isFixedProtagonist || effectiveMode === 'worldpack_default'
                      ? wp.protagonistName || '主角'
                      : effectiveMode === 'global_persona'
                        ? selectedGlobalPersona?.name || wp.protagonistName || '主角'
                        : personaDraft.name.trim() || wp.protagonistName || '主角';
                  const showAgeInput =
                    Boolean(wp.calendarAgingEnabled) && !isFixedProtagonist && effectiveMode !== 'worldpack_default';
                  const ageRaw = personaDraft.initialBaseAge.trim();
                  const parsedAge = ageRaw === '' ? null : Number(ageRaw);
                  const ageInvalid =
                    showAgeInput &&
                    ageRaw !== '' &&
                    (parsedAge === null ||
                      !Number.isFinite(parsedAge) ||
                      !Number.isInteger(parsedAge) ||
                      parsedAge < 0 ||
                      parsedAge > 10000);
                  const modeNameMissing =
                    !isFixedProtagonist &&
                    (effectiveMode === 'worldpack_renamed' || effectiveMode === 'custom') &&
                    !personaDraft.name.trim();
                  const globalMissing =
                    !isFixedProtagonist && effectiveMode === 'global_persona' && !selectedGlobalPersona;
                  const identityError = ageInvalid
                    ? '开局年龄需为 0–10000 之间的整数'
                    : modeNameMissing
                      ? '请填写主角姓名'
                      : globalMissing
                        ? '请先创建或选择一个全局面具'
                        : '';
                  const identityPayload = (): { persona?: CreateSavePersonaInput; initialBaseAge?: number | null } => {
                    if (isFixedProtagonist || effectiveMode === 'worldpack_default') {
                      return { persona: { mode: 'worldpack_default' } };
                    }
                    const base: { initialBaseAge?: number | null } = {
                      initialBaseAge: showAgeInput && parsedAge !== null && !ageInvalid ? parsedAge : null,
                    };
                    if (effectiveMode === 'worldpack_renamed') {
                      return {
                        persona: {
                          mode: 'worldpack_renamed',
                          name: personaDraft.name.trim(),
                          profile: personaDraft.profile,
                        },
                        ...base,
                      };
                    }
                    if (effectiveMode === 'global_persona' && selectedGlobalPersona) {
                      return { persona: { mode: 'global_persona', personaId: selectedGlobalPersona.id }, ...base };
                    }
                    return {
                      persona: {
                        mode: 'custom',
                        name: personaDraft.name.trim(),
                        profile: personaDraft.profile,
                      },
                      ...base,
                    };
                  };
                  const selectPersonaMode = (mode: SavePersonaSource) => {
                    setNewSavePersonaDraft((prev) => {
                      if (mode === prev.mode) return prev;
                      if (mode === 'worldpack_renamed') {
                        return {
                          ...prev,
                          mode,
                          name: wp.protagonistName || '',
                          profile: wp.defaultProtagonistProfile || '',
                          globalPersonaId: '',
                        };
                      }
                      if (mode === 'global_persona') {
                        const keepId =
                          prev.globalPersonaId && newSavePersonas.some((p) => p.id === prev.globalPersonaId)
                            ? prev.globalPersonaId
                            : (newSavePersonas[0]?.id || '');
                        return { ...prev, mode, name: '', profile: '', globalPersonaId: keepId };
                      }
                      if (mode === 'custom') {
                        return { ...prev, mode, name: '', profile: '', globalPersonaId: '' };
                      }
                      return { ...EMPTY_NEW_SAVE_PERSONA_DRAFT };
                    });
                  };
                  const openingGroups =
                    wp.scenarioCount > 1 && Array.isArray(wp.scenarios) && wp.scenarios.length > 0
                      ? wp.scenarios.map((sc) => ({
                          scenario: sc,
                          openings: wp.openings.filter((op) => op.scenarioId === sc.id),
                        }))
                      : [{ scenario: null as null | (typeof wp.scenarios)[number], openings: wp.openings }];
                  return (
                    <div className="space-y-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold">{wp.title}</span>
                          <span
                            className="df-pill h-5 px-2 text-[10.5px] font-medium"
                            style={{ background: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' }}
                          >
                            {wp.workKind === 'original' ? '原创设定集' : '小说改编'}
                            {(wp.tags && wp.tags[0]) || (wp.description || '').slice(0, 12)
                              ? ` · ${(wp.tags && wp.tags[0]) || (wp.description || '').slice(0, 12)}`
                              : ''}
                          </span>
                        </div>
                        <span className="flex items-center gap-1.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                          <span>{tp.name}</span>
                          {tp.swatches.map((hex, idx) => (
                            <span key={idx} className="h-2.5 w-2.5 rounded-full" style={{ background: hex }} />
                          ))}
                        </span>
                      </div>
                      <div className="text-xs" style={{ color: 'var(--text-muted)' }}>
                        {wp.description ? `${wp.description} · ` : ''}
                        {wp.entityCount} 词条 / {wp.relationCount} 关系
                      </div>

                      {/* 扮演身份选择区 */}
                      <div className="df-surface space-y-3 p-3.5" data-testid="new-save-persona-section">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-semibold" style={{ color: 'var(--text-main)' }}>
                            扮演身份
                          </span>
                          {!isFixedProtagonist && (
                            <button
                              type="button"
                              data-testid="new-save-manage-personas-btn"
                              onClick={() => setNewSavePersonaManagerOpen(true)}
                              className="df-btn-ghost h-7 gap-1 px-2 text-[11px]"
                              style={{ color: 'var(--accent-primary)' }}
                            >
                              <Users className="h-3.5 w-3.5" />
                              <span>管理面具</span>
                            </button>
                          )}
                        </div>
                        {isFixedProtagonist ? (
                          <div className="text-[11.5px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span>本作品为固定主角故事，锁定使用默认主角：</span>
                              <strong style={{ color: 'var(--text-main)' }}>{wp.protagonistName}</strong>
                            </div>
                            <div className="mt-1 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                              新建存档不可改名，也不可选用其他全局面具。
                            </div>
                          </div>
                        ) : (
                          <>
                            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4" role="radiogroup" aria-label="扮演身份模式">
                              {(
                                [
                                  ['worldpack_default', '使用作品默认主角'],
                                  ['worldpack_renamed', '基于默认改名'],
                                  ['global_persona', '选用我的面具'],
                                  ['custom', '临时自定义'],
                                ] as Array<[SavePersonaSource, string]>
                              ).map(([mode, label]) => {
                                const active = effectiveMode === mode;
                                return (
                                  <button
                                    key={mode}
                                    type="button"
                                    role="radio"
                                    aria-checked={active}
                                    data-testid={`persona-mode-${mode}`}
                                    onClick={() => selectPersonaMode(mode)}
                                    className="rounded-lg border px-2 py-1.5 text-[11px] transition-colors"
                                    style={{
                                      borderColor: active ? 'var(--accent-primary)' : 'var(--border-subtle)',
                                      background: active ? 'var(--accent-primary-soft)' : 'var(--bg-elevated)',
                                      color: active ? 'var(--accent-primary)' : 'var(--text-secondary)',
                                    }}
                                  >
                                    {label}
                                  </button>
                                );
                              })}
                            </div>

                            {effectiveMode === 'worldpack_default' && (
                              <div className="text-[11.5px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                                <div>
                                  使用作品默认主角{' '}
                                  <strong style={{ color: 'var(--text-main)' }}>{wp.protagonistName}</strong>
                                </div>
                                {wp.defaultProtagonistProfile && (
                                  <div
                                    className="mt-1 max-h-24 overflow-y-auto whitespace-pre-wrap break-words rounded-lg p-2 text-[10.5px]"
                                    style={{ background: 'var(--bg-page)', color: 'var(--text-muted)' }}
                                  >
                                    {interpolateProtagonistPlaceholders(
                                      wp.defaultProtagonistProfile,
                                      wp.protagonistName || '主角',
                                    )}
                                  </div>
                                )}
                              </div>
                            )}

                            {effectiveMode === 'worldpack_renamed' && (
                              <div className="space-y-2">
                                <label className="flex flex-col gap-1">
                                  <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                                    主角姓名（必填，最多 60 字）
                                  </span>
                                  <input
                                    data-testid="new-save-persona-name"
                                    value={personaDraft.name}
                                    onChange={(e) =>
                                      setNewSavePersonaDraft((prev) => ({ ...prev, name: e.target.value }))
                                    }
                                    maxLength={60}
                                    placeholder="输入改名后的主角姓名"
                                    className="df-input h-8 w-full px-2.5 text-xs sm:max-w-sm"
                                  />
                                </label>
                                <label className="flex flex-col gap-1">
                                  <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                                    主角设定（预填作品默认设定，可继续修改；支持 {'{{user}}'} 占位符）
                                  </span>
                                  <textarea
                                    data-testid="new-save-persona-profile"
                                    value={personaDraft.profile}
                                    onChange={(e) =>
                                      setNewSavePersonaDraft((prev) => ({ ...prev, profile: e.target.value }))
                                    }
                                    rows={4}
                                    maxLength={8000}
                                    placeholder="主角的身份、性格、过往与能力边界"
                                    className="df-input w-full resize-y p-2.5 text-xs leading-relaxed"
                                  />
                                </label>
                              </div>
                            )}

                            {effectiveMode === 'global_persona' && (
                              <div className="space-y-2">
                                {newSavePersonas.length === 0 ? (
                                  <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                                    还没有全局面具，请点击右上角「管理面具」创建。
                                  </div>
                                ) : (
                                  <div data-testid="new-save-global-persona-select" className="w-full sm:max-w-sm">
                                    <DfSelect
                                      value={selectedGlobalPersona?.id || ''}
                                      onChange={(value) =>
                                        setNewSavePersonaDraft((prev) => ({
                                          ...prev,
                                          globalPersonaId: value,
                                        }))
                                      }
                                      options={newSavePersonas.map((p) => ({
                                        value: p.id,
                                        label: p.name,
                                      }))}
                                      size="sm"
                                      className="w-full"
                                    />
                                  </div>
                                )}
                                {selectedGlobalPersona && (
                                  <div
                                    className="flex items-start gap-2 rounded-lg p-2.5"
                                    style={{ background: 'var(--bg-page)' }}
                                  >
                                    {selectedGlobalPersona.avatarAsset && (
                                      <img
                                        src={assetUrl(selectedGlobalPersona.avatarAsset)}
                                        alt={selectedGlobalPersona.name}
                                        className="h-9 w-9 shrink-0 rounded-full object-cover"
                                      />
                                    )}
                                    <div className="min-w-0 text-[11px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                                      <div className="font-semibold" style={{ color: 'var(--text-main)' }}>
                                        {selectedGlobalPersona.name}
                                      </div>
                                      <div
                                        className="mt-0.5 max-h-24 overflow-y-auto whitespace-pre-wrap break-words text-[10.5px]"
                                        style={{ color: 'var(--text-muted)' }}
                                      >
                                        {selectedGlobalPersona.profile
                                          ? interpolateProtagonistPlaceholders(
                                              selectedGlobalPersona.profile,
                                              selectedGlobalPersona.name,
                                            )
                                          : '（未填写设定）'}
                                      </div>
                                    </div>
                                  </div>
                                )}
                              </div>
                            )}

                            {effectiveMode === 'custom' && (
                              <div className="space-y-2">
                                <label className="flex flex-col gap-1">
                                  <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                                    主角姓名（必填，最多 60 字）
                                  </span>
                                  <input
                                    data-testid="new-save-persona-name"
                                    value={personaDraft.name}
                                    onChange={(e) =>
                                      setNewSavePersonaDraft((prev) => ({ ...prev, name: e.target.value }))
                                    }
                                    maxLength={60}
                                    placeholder="输入临时主角姓名"
                                    className="df-input h-8 w-full px-2.5 text-xs sm:max-w-sm"
                                  />
                                </label>
                                <label className="flex flex-col gap-1">
                                  <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                                    主角设定（可留空；支持 {'{{user}}'} 占位符）
                                  </span>
                                  <textarea
                                    data-testid="new-save-persona-profile"
                                    value={personaDraft.profile}
                                    onChange={(e) =>
                                      setNewSavePersonaDraft((prev) => ({ ...prev, profile: e.target.value }))
                                    }
                                    rows={4}
                                    maxLength={8000}
                                    placeholder="仅描述“我是谁”，不携带数值、技能或道具"
                                    className="df-input w-full resize-y p-2.5 text-xs leading-relaxed"
                                  />
                                </label>
                              </div>
                            )}

                            {showAgeInput && (
                              <label className="flex flex-col gap-1 sm:max-w-xs">
                                <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                                  开局年龄（可选；留空继承作品默认，写入存档后第 0 回切换开场白仍保留）
                                </span>
                                <input
                                  data-testid="new-save-initial-base-age"
                                  type="number"
                                  min={0}
                                  max={10000}
                                  step={1}
                                  value={personaDraft.initialBaseAge}
                                  onChange={(e) =>
                                    setNewSavePersonaDraft((prev) => ({
                                      ...prev,
                                      initialBaseAge: e.target.value,
                                    }))
                                  }
                                  placeholder="例如 20"
                                  className="df-input h-8 w-full px-2.5 text-xs"
                                />
                              </label>
                            )}

                            {identityError && (
                              <div className="text-[11px]" style={{ color: 'var(--accent-danger)' }}>
                                {identityError}
                              </div>
                            )}
                          </>
                        )}
                      </div>

                      <div className="grid grid-cols-1 gap-2.5 pt-0.5">
                        {openingGroups.map((group) => (
                          <React.Fragment key={group.scenario?.id || 'flat'}>
                            {group.scenario && (
                              <div
                                className="flex items-center gap-2 pt-1 text-[11px] font-semibold"
                                style={{ color: 'var(--text-secondary)' }}
                              >
                                <span>{group.scenario.title}</span>
                                {group.scenario.description && (
                                  <span className="font-normal" style={{ color: 'var(--text-muted)' }}>
                                    · {group.scenario.description}
                                  </span>
                                )}
                              </div>
                            )}
                            {group.openings.map((op) => {
                          const previewKey = `${wp.id}:${op.id}`;
                          const previewExpanded = newSavePreviewKey === previewKey;
                          return (
                            <div key={op.id} className="df-surface p-3.5">
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0 flex-1">
                                  <div className="text-xs font-semibold" style={{ color: 'var(--accent-primary)' }}>
                                    {op.title}
                                  </div>
                                  {(op.initialLocation || op.initialWeather) && (
                                    <div className="mt-1 flex flex-wrap gap-1">
                                      {op.initialLocation && (
                                        <span
                                          className="df-pill h-4.5 px-1.5 text-[10px]"
                                          style={{ background: 'var(--bg-page)', color: 'var(--text-muted)' }}
                                        >
                                          {op.initialLocation}
                                        </span>
                                      )}
                                      {op.initialWeather && (
                                        <span
                                          className="df-pill h-4.5 px-1.5 text-[10px]"
                                          style={{ background: 'var(--bg-page)', color: 'var(--text-muted)' }}
                                        >
                                          {op.initialWeather}
                                        </span>
                                      )}
                                    </div>
                                  )}
                                </div>
                                <button
                                  type="button"
                                  disabled={Boolean(identityError)}
                                  onClick={() =>
                                    void handleCreateNewSave(wp.id, op.id, {
                                      title: newSaveTitle,
                                      presetId: newSavePresetId,
                                      ...identityPayload(),
                                    })
                                  }
                                  className="df-btn-primary h-7 shrink-0 px-3 text-[11px] disabled:opacity-40"
                                >
                                  以此开局
                                </button>
                              </div>
                              <div className="mt-1.5 text-[11.5px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                                {op.description
                                  ? interpolateProtagonistPlaceholders(op.description, previewProtagonistName)
                                  : '点击以该开场白启幕'}
                              </div>
                              {op.content && (
                                <div className="mt-2">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setNewSavePreviewKey(previewExpanded ? null : previewKey)
                                    }
                                    className="text-[10.5px] underline-offset-2 hover:underline"
                                    style={{ color: 'var(--accent-primary)' }}
                                  >
                                    {previewExpanded ? '收起正文预览' : '预览开场白正文'}
                                  </button>
                                  {previewExpanded && (
                                    <div
                                      className="df-fade-in mt-1.5 max-h-52 overflow-y-auto rounded-lg p-3 text-[11.5px] leading-relaxed whitespace-pre-wrap"
                                      style={{ background: 'var(--bg-page)', color: 'var(--text-secondary)' }}
                                    >
                                      {interpolateProtagonistPlaceholders(op.content, previewProtagonistName)}
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>
                          );
                            })}
                          </React.Fragment>
                        ))}
                      </div>

                      <div>
                        <button
                          type="button"
                          onClick={() => {
                            setCustomOpeningWpId(isCustomOpen ? null : wp.id);
                            if (!isCustomOpen) {
                              setCustomOpeningScenarioId(wp.scenarios?.[0]?.id || '');
                            }
                          }}
                          className="df-btn-ghost h-7 gap-1 px-2 text-[11px]"
                          style={{ color: 'var(--accent-primary)' }}
                        >
                          <Plus className="h-3 w-3" />
                          <span>{isCustomOpen ? '收起自定义开场白' : '自定义开场白开局'}</span>
                        </button>

                        {isCustomOpen && (
                          <div className="df-surface df-fade-in mt-2 space-y-2 p-3 text-xs">
                            {wp.scenarioCount > 1 && Array.isArray(wp.scenarios) && wp.scenarios.length > 0 && (
                              <label className="flex flex-col gap-1">
                                <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>所属开局场景</span>
                                <DfSelect
                                  value={customOpeningScenarioId || wp.scenarios[0].id}
                                  onChange={setCustomOpeningScenarioId}
                                  size="sm"
                                  options={wp.scenarios.map((sc) => ({ value: sc.id, label: sc.title }))}
                                />
                              </label>
                            )}
                            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                              <input
                                value={customOpeningTitle}
                                onChange={(e) => setCustomOpeningTitle(e.target.value)}
                                placeholder="开局标题（如：雨夜初遇）"
                                className="df-input h-8 px-2.5 text-xs"
                              />
                              <input
                                value={customOpeningLocation}
                                onChange={(e) => setCustomOpeningLocation(e.target.value)}
                                placeholder="初始地点（可选）"
                                className="df-input h-8 px-2.5 text-xs"
                              />
                              <input
                                value={customOpeningWeather}
                                onChange={(e) => setCustomOpeningWeather(e.target.value)}
                                placeholder="初始天气（可选）"
                                className="df-input h-8 px-2.5 text-xs"
                              />
                            </div>
                            <textarea
                              value={customOpeningContent}
                              onChange={(e) => setCustomOpeningContent(e.target.value)}
                              rows={4}
                              placeholder="写下序幕正文……"
                              className="df-input w-full resize-y p-2.5 text-xs leading-relaxed"
                            />
                            <div className="flex justify-end">
                              <button
                                type="button"
                                disabled={!customOpeningContent.trim() || Boolean(identityError)}
                                onClick={() =>
                                  void handleCreateNewSave(wp.id, 'custom', {
                                    title: newSaveTitle,
                                    presetId: newSavePresetId,
                                    ...(wp.scenarioCount > 1 && (customOpeningScenarioId || wp.scenarios?.[0]?.id)
                                      ? { scenarioId: customOpeningScenarioId || wp.scenarios?.[0]?.id }
                                      : {}),
                                    ...identityPayload(),
                                    customOpening: {
                                      title: customOpeningTitle.trim() || '自定义开局',
                                      content: customOpeningContent.trim(),
                                      initialLocation: customOpeningLocation.trim() || undefined,
                                      initialWeather: customOpeningWeather.trim() || undefined,
                                    },
                                  })
                                }
                                className="df-btn-primary h-7 px-3 text-[11px] disabled:opacity-40"
                              >
                                创建自定义开局
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })()
              )}
            </div>
          </div>
        </div>
      )}
      <PersonaManagerModal
        open={newSavePersonaManagerOpen}
        onClose={() => {
          setNewSavePersonaManagerOpen(false);
          void refreshNewSavePersonas();
        }}
        onChanged={applyNewSavePersonas}
        onError={(stage, title, err) => pushErrorNotice(stage, title, err)}
        onToast={(msg) => pushToast(msg)}
      />
      {confirmDialog}
      <PluginFloatingHost />
    </div>
    </PluginRuntimeProvider>
  );
};
