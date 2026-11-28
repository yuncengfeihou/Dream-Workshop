import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Brain,
  Check,
  Download,
  FileText,
  GitBranch,
  List,
  Palette,
  PanelRight,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { DEFAULT_GLOBAL_TEXT_RULES, mergeTextRules } from '../shared/text-rules.js';
import { THEME_PRESETS } from '../shared/themes.js';
import {
  DEFAULT_UI_AMBIENCE,
  DEFAULT_UI_FEATURES,
  DEFAULT_UI_INPUT,
  DEFAULT_UI_SHELF,
  DEFAULT_UI_THEME_PREF,
  type UiAmbienceSettings,
  type UiFeatureSettings,
  type UiInputSettings,
  type UiSaveDraft,
  type UiShelfSettings,
} from '../shared/ui-state.js';
import type {
  ActionIntent,
  BookmarkListEntry,
  DirectorMode,
  PipelineNotice,
  PresetDocument,
  ProseSearchHit,
  TextTransformRule,
  ThemePresetId,
  TurnRecord,
  TurnTraceStep,
  UiColorMode,
} from '../shared/types.js';
import {
  api,
  assetUrl,
  streamTurn,
  type EngineSettingsPayload,
  type SaveDetailPayload,
  type SaveListItem,
  type WorldPackListItem,
} from './api.js';
import { clientLog, setLogContext } from './logger.js';
import { AmbientBackdrop } from './components/AmbientBackdrop.js';
import { AppearancePanel } from './components/AppearancePanel.js';
import { DfSelect } from './components/DfSelect.js';
import {
  InspectorSettingsWorkspace,
  type SettingsJumpRequest,
} from './components/InspectorSettingsWorkspace.js';
import { LibraryWorkspace } from './components/LibraryWorkspace.js';
import { MemoryDagWorkspace } from './components/MemoryDagWorkspace.js';
import { NavRail, type WorkspaceId } from './components/NavRail.js';
import { NoticeHistoryModal, NoticePopupStack } from './components/NoticePopupStack.js';
import { PlayWorkspace, type PlaySidePanel } from './components/PlayWorkspace.js';
import { StudioWorkspace, type StudioSection } from './components/StudioWorkspace.js';
import { TurnInspectModal } from './components/TurnInspectModal.js';
import type { LiveContextInfo, LiveUsageInfo } from './components/TurnTelemetryBar.js';
import {
  applyUiThemeToDocument,
  resolveUiTheme,
  runThemeRippleTransition,
  type ProseScalePreset,
  type ReadingFontOverride,
  type ThemeTransitionOrigin,
} from './theme.js';
import {
  getDraft,
  getReadingAnchor,
  loadUiState,
  queueUiStatePatch,
  setUiStateCache,
} from './uiState.js';

const EMPTY_TRACE_STEPS: TurnTraceStep[] = [];

export const App: React.FC = () => {
  const [workspace, setWorkspace] = useState<WorkspaceId>('play');
  const [viewportWidth, setViewportWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1440,
  );
  const [railCollapsed, setRailCollapsed] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < 1200 : false,
  );
  const [drawerOpen, setDrawerOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1160 : true,
  );
  const [newSaveModalOpen, setNewSaveModalOpen] = useState(false);
  const [newSavePreferredWpId, setNewSavePreferredWpId] = useState<string | null>(null);
  const [newSaveTitle, setNewSaveTitle] = useState('');
  const [newSavePresetId, setNewSavePresetId] = useState('');
  const [newSavePreviewKey, setNewSavePreviewKey] = useState<string | null>(null);
  const [customOpeningWpId, setCustomOpeningWpId] = useState<string | null>(null);
  const [customOpeningTitle, setCustomOpeningTitle] = useState('');
  const [customOpeningLocation, setCustomOpeningLocation] = useState('');
  const [customOpeningWeather, setCustomOpeningWeather] = useState('');
  const [customOpeningContent, setCustomOpeningContent] = useState('');
  const [copilotOpen, setCopilotOpen] = useState(false);
  const [playAuxPanel, setPlayAuxPanel] = useState<PlaySidePanel>(null);
  const [mobileAppearanceOpen, setMobileAppearanceOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [coverImgError, setCoverImgError] = useState(false);
  const [confirmDeleteSaveId, setConfirmDeleteSaveId] = useState<string | null>(null);
  const [deletingSaveId, setDeletingSaveId] = useState<string | null>(null);
  const [renamingSaveId, setRenamingSaveId] = useState<string | null>(null);
  const [renameSaveDraft, setRenameSaveDraft] = useState('');
  const [renamingBusy, setRenamingBusy] = useState(false);
  const [saveMenuScope, setSaveMenuScope] = useState<'current' | 'all'>('current');
  const [importingHeaderSave, setImportingHeaderSave] = useState(false);
  const headerSaveImportRef = useRef<HTMLInputElement>(null);
  const [studioSection, setStudioSection] = useState<StudioSection>('world');
  const [switchingOpening, setSwitchingOpening] = useState(false);
  const isMobile = viewportWidth < 768;
  const [directorMode, setDirectorMode] = useState<DirectorMode>('turbo');

  const prevWidthRef = useRef<number>(viewportWidth);

  useEffect(() => {
    const onResize = () => {
      const w = window.innerWidth;
      const prev = prevWidthRef.current;
      prevWidthRef.current = w;
      setViewportWidth(w);
      if (w < 1200) setRailCollapsed(true);
      if (w >= 768) setMobileNavOpen(false);
      if (prev >= 1160 && w < 1160) setDrawerOpen(false);
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    if (!newSaveModalOpen) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setNewSaveModalOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [newSaveModalOpen]);

  const initialPref = DEFAULT_UI_THEME_PREF;
  const [themeOverride, setThemeOverride] = useState<ThemePresetId | 'auto'>(initialPref.themePreset);
  const [colorModeOverride, setColorModeOverride] = useState<UiColorMode | undefined>(initialPref.colorMode);
  const [readingFont, setReadingFont] = useState<ReadingFontOverride>(initialPref.readingFont);
  const [proseScale, setProseScale] = useState<ProseScalePreset>(initialPref.proseScale);
  const [ambience, setAmbience] = useState<UiAmbienceSettings>({ ...DEFAULT_UI_AMBIENCE });
  const [inputSettings, setInputSettings] = useState<UiInputSettings>({ ...DEFAULT_UI_INPUT });
  const [features, setFeatures] = useState<UiFeatureSettings>({ ...DEFAULT_UI_FEATURES });
  const [shelf, setShelf] = useState<UiShelfSettings>({ ...DEFAULT_UI_SHELF });
  const [bookmarks, setBookmarks] = useState<BookmarkListEntry[]>([]);
  const bookmarksRef = useRef<BookmarkListEntry[]>(bookmarks);
  const bookmarkedTurnIds = useMemo(
    () => new Set(bookmarks.map((b) => b.turnId)),
    [bookmarks],
  );
  const [scrollTarget, setScrollTarget] = useState<{
    saveId: string;
    turnIndex: number;
    offset: number;
    atBottom?: boolean;
    nonce: number;
  } | null>(null);

  const [worldpacks, setWorldpacks] = useState<WorldPackListItem[]>([]);
  const [presets, setPresets] = useState<PresetDocument[]>([]);
  const [saves, setSaves] = useState<SaveListItem[]>([]);
  const [activeSave, setActiveSave] = useState<SaveDetailPayload | null>(null);
  const [settings, setSettings] = useState<EngineSettingsPayload | null>(null);
  const [globalTextRules, setGlobalTextRules] = useState<TextTransformRule[]>(DEFAULT_GLOBAL_TEXT_RULES);

  const [streaming, setStreaming] = useState(false);
  const [streamingSaveId, setStreamingSaveId] = useState<string | null>(null);
  const [aftermathSyncing, setAftermathSyncing] = useState(false);
  const [aftermathStage, setAftermathStage] = useState('');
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

  const [loadingOlderTurns, setLoadingOlderTurns] = useState(false);
  const [loadingNewerTurns, setLoadingNewerTurns] = useState(false);

  const aftermathPollRef = useRef<number | null>(null);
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
  const directorModeRef = useRef(directorMode);
  const resyncingTurnIdRef = useRef(resyncingTurnId);

  activeSaveIdRef.current = activeSave?.meta.id ?? null;
  activeSaveRef.current = activeSave;
  bookmarksRef.current = bookmarks;
  streamingRef.current = streaming;
  directorModeRef.current = directorMode;
  resyncingTurnIdRef.current = resyncingTurnId;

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
      if (aftermathPollRef.current) window.clearTimeout(aftermathPollRef.current);
      if (proseRafRef.current !== null) window.cancelAnimationFrame(proseRafRef.current);
      if (thinkingRafRef.current !== null) window.cancelAnimationFrame(thinkingRafRef.current);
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
    document.title = `${resolvedTheme.terminology.appName}${
      activeSave ? ` · ${activeSave.worldPackMeta.title}` : ''
    }`;
  }, [resolvedTheme, activeSave?.worldPackMeta.title]);

  const persistPref = (patch: Partial<{
    themePreset: ThemePresetId | 'auto';
    colorMode: UiColorMode | undefined;
    readingFont: ReadingFontOverride;
    proseScale: ProseScalePreset;
  }>) => {
    queueUiStatePatch({
      theme: {
        themePreset: patch.themePreset ?? themeOverride,
        colorMode: 'colorMode' in patch ? (patch.colorMode ?? null) : (colorModeOverride ?? null),
        readingFont: patch.readingFont ?? readingFont,
        proseScale: patch.proseScale ?? proseScale,
      },
    });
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
          if (aftermathPollRef.current) {
            window.clearTimeout(aftermathPollRef.current);
            aftermathPollRef.current = null;
          }
          setAftermathSyncing(false);
          setAftermathStage('');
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
        const readingAnchor = options?.restoreReading ? getReadingAnchor(saveId) : null;
        let nextDetail = detail;
        if (
          readingAnchor &&
          !readingAnchor.atBottom &&
          detail.turns.length > 0 &&
          (readingAnchor.turnIndex < detail.oldestLoadedTurnIndex ||
            readingAnchor.turnIndex > detail.newestLoadedTurnIndex)
        ) {
          try {
            const page = await api.getSaveTurns(saveId, {
              aroundTurnIndex: readingAnchor.turnIndex,
              radius: 15,
            });
            if (seq !== saveReqSeqRef.current) return;
            if (onlyIfCurrent && activeSaveIdRef.current !== saveId) return;
            nextDetail = {
              ...detail,
              turns: page.turns,
              eventsByTurn: page.eventsByTurn,
              siblingsByTurn: page.siblingsByTurn,
              totalTurns: page.totalTurns,
              hasMoreBefore: page.hasMoreBefore,
              hasMoreAfter: page.hasMoreAfter,
              oldestLoadedTurnIndex: page.oldestLoadedTurnIndex,
              newestLoadedTurnIndex: page.newestLoadedTurnIndex,
            };
          } catch {
            // 阅读锚点定位失败时退回默认最新窗口
          }
        }
        if (onlyIfCurrent && activeSaveIdRef.current !== saveId) return;
        if (options?.restoreReading) {
          setScrollTarget(
            readingAnchor
              ? {
                  saveId,
                  turnIndex: readingAnchor.turnIndex,
                  offset: readingAnchor.offset,
                  atBottom: readingAnchor.atBottom,
                  nonce: Date.now(),
                }
              : null,
          );
        }
        setActiveSave((prev) => {
          if (onlyIfCurrent && prev?.meta.id !== saveId) return prev;
          if (
            options?.preserveWindow &&
            prev &&
            prev.meta.id === nextDetail.meta.id &&
            prev.hasMoreAfter &&
            prev.newestLoadedTurnIndex < nextDetail.oldestLoadedTurnIndex
          ) {
            return {
              ...nextDetail,
              turns: prev.turns,
              eventsByTurn: prev.eventsByTurn,
              siblingsByTurn: prev.siblingsByTurn,
              hasMoreBefore: prev.hasMoreBefore,
              hasMoreAfter: prev.hasMoreAfter,
              oldestLoadedTurnIndex: prev.oldestLoadedTurnIndex,
              newestLoadedTurnIndex: prev.newestLoadedTurnIndex,
            };
          }
          if (
            options?.preserveWindow &&
            prev &&
            prev.meta.id === nextDetail.meta.id &&
            prev.meta.activeBranchId === nextDetail.meta.activeBranchId &&
            prev.oldestLoadedTurnIndex < nextDetail.oldestLoadedTurnIndex &&
            nextDetail.turns.length > 0
          ) {
            const detailIds = new Set(nextDetail.turns.map((t) => t.id));
            const olderTurns = prev.turns.filter(
              (t) => t.turnIndex < nextDetail.oldestLoadedTurnIndex && !detailIds.has(t.id),
            );
            if (
              olderTurns.length > 0 &&
              olderTurns[olderTurns.length - 1].id === nextDetail.turns[0].parentId
            ) {
              return {
                ...nextDetail,
                turns: [...olderTurns, ...nextDetail.turns],
                eventsByTurn: { ...prev.eventsByTurn, ...nextDetail.eventsByTurn },
                siblingsByTurn: { ...(prev.siblingsByTurn || {}), ...(nextDetail.siblingsByTurn || {}) },
                hasMoreBefore: prev.hasMoreBefore,
                oldestLoadedTurnIndex: olderTurns[0].turnIndex,
              };
            }
          }
          return nextDetail;
        });
        setSaves(svRes.saves);
      } finally {
        if (!onlyIfCurrent && seq === saveReqSeqRef.current) {
          pendingSwitchSaveIdRef.current = null;
        }
      }
    },
    [],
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
        setActiveSave((prev) => {
          if (!prev || prev.meta.id !== saveId) return prev;
          const existingIds = new Set(prev.turns.map((t) => t.id));
          const prepended = page.turns.filter((t) => !existingIds.has(t.id));
          if (prepended.length === 0) {
            return {
              ...prev,
              hasMoreBefore: page.hasMoreBefore,
              oldestLoadedTurnIndex: page.oldestLoadedTurnIndex,
              totalTurns: page.totalTurns,
            };
          }
          return {
            ...prev,
            turns: [...prepended, ...prev.turns],
            eventsByTurn: { ...page.eventsByTurn, ...prev.eventsByTurn },
            siblingsByTurn: { ...page.siblingsByTurn, ...(prev.siblingsByTurn || {}) },
            hasMoreBefore: page.hasMoreBefore,
            oldestLoadedTurnIndex: page.oldestLoadedTurnIndex,
            totalTurns: page.totalTurns,
          };
        });
      } catch (err) {
        pushErrorNotice('历史分页加载', '加载更早章节失败', err);
      } finally {
        loadingOlderRef.current = false;
        setLoadingOlderTurns(false);
      }
    },
    [pushErrorNotice],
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
      setActiveSave((prev) => {
        if (!prev || prev.meta.id !== saveId) return prev;
        const existingIds = new Set(prev.turns.map((t) => t.id));
        const appended = page.turns.filter((t) => !existingIds.has(t.id));
        return {
          ...prev,
          turns: appended.length > 0 ? [...prev.turns, ...appended] : prev.turns,
          eventsByTurn: { ...prev.eventsByTurn, ...page.eventsByTurn },
          siblingsByTurn: { ...(prev.siblingsByTurn || {}), ...page.siblingsByTurn },
          hasMoreAfter: page.hasMoreAfter,
          newestLoadedTurnIndex: page.newestLoadedTurnIndex,
          totalTurns: page.totalTurns,
        };
      });
    } catch (err) {
      pushErrorNotice('历史分页加载', '加载更新章节失败', err);
    } finally {
      loadingNewerRef.current = false;
      setLoadingNewerTurns(false);
    }
  }, [pushErrorNotice]);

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
        setActiveSave((prev) =>
          prev && prev.meta.id === saveId
            ? {
                ...prev,
                turns: page.turns,
                eventsByTurn: page.eventsByTurn,
                siblingsByTurn: page.siblingsByTurn,
                totalTurns: page.totalTurns,
                hasMoreBefore: page.hasMoreBefore,
                hasMoreAfter: page.hasMoreAfter,
                oldestLoadedTurnIndex: page.oldestLoadedTurnIndex,
                newestLoadedTurnIndex: page.newestLoadedTurnIndex,
              }
            : prev,
        );
        setScrollTarget({ saveId, turnIndex, offset, nonce: Date.now() });
      } catch (err) {
        pushErrorNotice('章节目录', '跳转到指定章节失败', err);
      }
    },
    [pushErrorNotice],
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
        const branchName =
          activeSaveRef.current?.branches.find((b) => b.id === turn?.branchId)?.name || '主时间线';
        const entry: BookmarkListEntry = {
          ...bookmark,
          turnIndex: turn?.turnIndex ?? 0,
          branchId: turn?.branchId ?? activeSaveRef.current?.meta.activeBranchId ?? 'main',
          branchName,
          isCurrentLineage: true,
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
      const saveId = activeSaveIdRef.current;
      if (!saveId) return;
      let detail = activeSaveRef.current;
      if (!hit.isCurrentLineage) {
        if (streamingRef.current) {
          notifyStreamingBlocked('检索跳转', '推演期间暂不可跨分支跳转');
          return;
        }
        try {
          const updated = await api.checkoutTurn(saveId, hit.turnId);
          if (activeSaveIdRef.current !== saveId) return;
          setActiveSave(updated);
          detail = updated;
          void refreshBookmarks(saveId);
        } catch (err) {
          pushErrorNotice('检索跳转', '切换命中所在分支失败', err, hit.turnId);
          return;
        }
      }
      await handleJumpToTurn(hit.turnIndex, 0, detail ?? undefined);
    },
    [handleJumpToTurn, notifyStreamingBlocked, pushErrorNotice, refreshBookmarks],
  );

  const handleOpenBookmark = useCallback(
    async (entry: BookmarkListEntry) => {
      const saveId = activeSaveIdRef.current;
      if (!saveId) return;
      let detail = activeSaveRef.current;
      if (!entry.isCurrentLineage) {
        if (streamingRef.current) {
          notifyStreamingBlocked('收藏跳转', '推演期间暂不可跨分支跳转');
          return;
        }
        try {
          const updated = await api.checkoutTurn(saveId, entry.turnId);
          if (activeSaveIdRef.current !== saveId) return;
          setActiveSave(updated);
          detail = updated;
          void refreshBookmarks(saveId);
        } catch (err) {
          pushErrorNotice('收藏跳转', '切换收藏所在分支失败', err, entry.turnId);
          return;
        }
      }
      await handleJumpToTurn(entry.turnIndex, 0, detail ?? undefined);
    },
    [handleJumpToTurn, notifyStreamingBlocked, pushErrorNotice, refreshBookmarks],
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
    } catch (err) {
      pushErrorNotice('预设列表', '刷新叙事预设失败', err);
    }
  }, [pushErrorNotice]);

  const refreshLibrary = useCallback(async () => {
    try {
      const [wpRes, svRes] = await Promise.all([api.listWorldPacks(), api.listSaves()]);
      setWorldpacks(wpRes.worldpacks);
      setSaves(svRes.saves);
      const validWpIds = new Set(wpRes.worldpacks.map((w) => w.id));
      setShelf((prev) => {
        const changed = prev.groups.some((g) => g.worldPackIds.some((id) => !validWpIds.has(id)));
        if (!changed) return prev;
        return {
          ...prev,
          groups: prev.groups.map((g) => ({
            ...g,
            worldPackIds: g.worldPackIds.filter((id) => validWpIds.has(id)),
          })),
        };
      });
      const curSaveId = activeSaveIdRef.current;
      if (curSaveId && svRes.saves.some((s) => s.id === curSaveId)) {
        await refreshActiveSave(curSaveId, { preserveWindow: true, onlyIfCurrent: true });
      } else if (curSaveId) {
        if (svRes.saves[0]) {
          const detail = await api.getSave(svRes.saves[0].id);
          setActiveSave(detail);
        } else {
          setActiveSave(null);
        }
      }
    } catch (err) {
      pushErrorNotice('作品书架', '刷新书架失败', err);
    }
  }, [pushErrorNotice, refreshActiveSave]);

  const watchBackgroundAftermath = useCallback(
    (saveId: string) => {
      if (aftermathPollRef.current) {
        window.clearTimeout(aftermathPollRef.current);
        aftermathPollRef.current = null;
      }
      setAftermathSyncing(true);
      setAftermathStage('');
      let ticks = 0;
      let consecutiveErrors = 0;
      let stopped = false;

      const scheduleNext = () => {
        if (stopped) return;
        const delayMs = ticks >= 40 ? 3000 : 1500;
        const timer = window.setTimeout(() => {
          if (stopped || aftermathPollRef.current !== timer || activeSaveIdRef.current !== saveId) {
            stopped = true;
            if (aftermathPollRef.current === timer) {
              aftermathPollRef.current = null;
              setAftermathSyncing(false);
              setAftermathStage('');
            }
            return;
          }
          ticks += 1;
          void api
            .getAftermathStatus(saveId)
            .then(({ aftermathStatus }) => {
              if (stopped || aftermathPollRef.current !== timer || activeSaveIdRef.current !== saveId) {
                return;
              }
              consecutiveErrors = 0;
              setAftermathStage(aftermathStatus.latest?.stage || '');
              if (aftermathStatus.latest?.notices?.length) {
                aftermathStatus.latest.notices.forEach(pushNotice);
              }
              // C3 (P3-3): 只要服务端仍忙碌且未触及 300 tick (~14min) 兜底上限，不在 135s 强行停轮询
              if (!aftermathStatus.busy || ticks >= 300) {
                stopped = true;
                aftermathPollRef.current = null;
                if (
                  aftermathStatus.latest?.state === 'failed' &&
                  aftermathStatus.latest.error &&
                  !(aftermathStatus.latest.notices && aftermathStatus.latest.notices.length > 0)
                ) {
                  pushNotice({
                    id: `ntc_am_fail_${aftermathStatus.latest.turnId}`,
                    level: 'error',
                    stage: 'Pass 3 · 后台场记',
                    title: '后台场记同步失败',
                    detail: aftermathStatus.latest.error,
                    turnId: aftermathStatus.latest.turnId,
                    createdAt: Date.now(),
                  });
                }
                setAftermathSyncing(false);
                setAftermathStage('');
                void refreshActiveSave(saveId, { preserveWindow: true, onlyIfCurrent: true }).catch((err) =>
                  pushErrorNotice('后台场记', '同步完成后刷新存档失败', err),
                );
              } else {
                scheduleNext();
              }
            })
            .catch(() => {
              consecutiveErrors += 1;
              if (consecutiveErrors >= 10 && aftermathPollRef.current === timer) {
                stopped = true;
                aftermathPollRef.current = null;
                setAftermathSyncing(false);
                setAftermathStage('');
              } else {
                scheduleNext();
              }
            });
        }, delayMs);
        aftermathPollRef.current = timer;
      };

      scheduleNext();
    },
    [pushNotice, pushErrorNotice, refreshActiveSave],
  );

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
      setFeatures(uiDoc.features);
      setShelf(uiDoc.shelf);
      setUiStateCache(uiDoc);
    }
    setWorldpacks(wpRes.worldpacks);
    setPresets(prRes.presets);
    setSaves(svRes.saves);
    if (setRes) {
      setSettings(setRes);
      setGlobalTextRules(setRes.globalTextRules);
    }

    if (svRes.saves.length > 0) {
      const saveId = svRes.saves[0].id;
      let detail = await api.getSave(saveId);
      const anchor = getReadingAnchor(saveId);
      if (
        anchor &&
        !anchor.atBottom &&
        detail.turns.length > 0 &&
        (anchor.turnIndex < detail.oldestLoadedTurnIndex ||
          anchor.turnIndex > detail.newestLoadedTurnIndex)
      ) {
        try {
          const page = await api.getSaveTurns(saveId, {
            aroundTurnIndex: anchor.turnIndex,
            radius: 15,
          });
          detail = {
            ...detail,
            turns: page.turns,
            eventsByTurn: page.eventsByTurn,
            siblingsByTurn: page.siblingsByTurn,
            totalTurns: page.totalTurns,
            hasMoreBefore: page.hasMoreBefore,
            hasMoreAfter: page.hasMoreAfter,
            oldestLoadedTurnIndex: page.oldestLoadedTurnIndex,
            newestLoadedTurnIndex: page.newestLoadedTurnIndex,
          };
        } catch {
          // 阅读锚点失效时退回最新窗口
        }
      }
      setActiveSave(detail);
      if (anchor) {
        setScrollTarget({
          saveId,
          turnIndex: anchor.turnIndex,
          offset: anchor.offset,
          atBottom: anchor.atBottom,
          nonce: Date.now(),
        });
      }
      if (detail.worldPackMeta.uiConfig?.sidebarLayout?.defaultDrawerOpen === false) {
        setDrawerOpen(false);
      }
    } else if (wpRes.worldpacks.length > 0) {
      const created = await api.createSave({
        worldPackId: wpRes.worldpacks[0].id,
        openingId: wpRes.worldpacks[0].openings[0]?.id,
        presetId: prRes.presets[0]?.id,
      });
      const detail = await api.getSave(created.meta.id);
      setActiveSave(detail);
      const refreshed = await api.listSaves();
      setSaves(refreshed.saves);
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

  const handleSubmitTurn = useCallback(
    async (intent: ActionIntent) => {
      const saveId = activeSaveIdRef.current;
      if (!saveId || streamingRef.current || resyncingTurnIdRef.current) return;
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
      setStageMessage('启动上下文与记忆管线…');
      setStreamingUserInput(intent.text);
      setStreamingThinking('');
      setStreamingThinkingStartedAt(null);
      setStreamingProse('');

      let streamedTurn: TurnRecord | null = null;
      try {
        if (activeSaveRef.current?.hasMoreAfter) {
          try {
            await refreshActiveSave(saveId, { onlyIfCurrent: true });
          } catch {
            // 历史窗口刷新失败不阻断本轮推演
          }
          if (abortCtrl.signal.aborted || activeSaveIdRef.current !== saveId) return;
        }
        await streamTurn(
          saveId,
          intent,
          (ev) => {
            if (abortCtrl.signal.aborted) return;
            if (ev.event === 'step') {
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
              const loopNote = ev.data.activeOpenLoops ? ` · 未决 ${ev.data.activeOpenLoops}` : '';
              setStageMessage(
                `已激活 ${ev.data.activatedLore.length} 份档案 · ${ev.data.recalledMemories} 条记忆${loopNote} (${ev.data.latencyMs}ms)`,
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
                const newTurn = ev.data.turn;
                const curSave = activeSaveRef.current;
                const parentMissingInWindow = Boolean(
                  newTurn.parentId && curSave && !curSave.turns.some((t) => t.id === newTurn.parentId),
                );
                const needsFullRefresh = Boolean(curSave?.hasMoreAfter || parentMissingInWindow);
                if (needsFullRefresh) {
                  void refreshActiveSave(saveId, { onlyIfCurrent: true }).catch((err) =>
                    pushErrorNotice('回合落盘', '刷新最新章节状态失败', err),
                  );
                } else {
                  setActiveSave((prev) => {
                    if (!prev || prev.meta.id !== saveId) return prev;
                    const parentIdx = newTurn.parentId
                      ? prev.turns.findIndex((t) => t.id === newTurn.parentId)
                      : -1;
                    let nextTurns: TurnRecord[];
                    if (parentIdx >= 0) {
                      nextTurns = [...prev.turns.slice(0, parentIdx + 1), newTurn];
                    } else if (!prev.turns.some((t) => t.id === newTurn.id)) {
                      nextTurns = [...prev.turns, newTurn];
                    } else {
                      nextTurns = prev.turns.map((t) => (t.id === newTurn.id ? newTurn : t));
                    }
                    const nextEventsByTurn = {
                      ...prev.eventsByTurn,
                      [newTurn.id]: prev.eventsByTurn[newTurn.id] || [],
                    };
                    const existingSiblingTurn = newTurn.parentId
                      ? prev.turns.find((t) => t.parentId === newTurn.parentId)
                      : undefined;
                    const prevSibs = existingSiblingTurn
                      ? prev.siblingsByTurn?.[existingSiblingTurn.id] || [existingSiblingTurn.id]
                      : [];
                    const nextSibList = Array.from(new Set([...prevSibs, newTurn.id]));
                    const nextSiblingsByTurn = { ...(prev.siblingsByTurn || {}) };
                    for (const sid of nextSibList) {
                      nextSiblingsByTurn[sid] = nextSibList;
                    }
                    return {
                      ...prev,
                      meta: {
                        ...prev.meta,
                        headTurnId: newTurn.id,
                        updatedAt: newTurn.createdAt,
                      },
                      turns: nextTurns,
                      eventsByTurn: nextEventsByTurn,
                      siblingsByTurn: nextSiblingsByTurn,
                      totalTurns: Math.max(prev.totalTurns, newTurn.turnIndex),
                      newestLoadedTurnIndex: newTurn.turnIndex,
                      state: ev.data.state,
                    };
                  });
                }
                if (ev.data.aftermathQueued) {
                  watchBackgroundAftermath(saveId);
                } else if (!needsFullRefresh) {
                  void refreshActiveSave(saveId, { preserveWindow: true, onlyIfCurrent: true }).catch((err) =>
                    pushErrorNotice('回合落盘', '刷新最新章节状态失败', err),
                  );
                }
                void api
                  .listSaves()
                  .then((svRes) => setSaves(svRes.saves))
                  .catch(() => undefined);
              }
            } else if (ev.event === 'aftermath_done') {
              setAftermathSyncing(false);
              setAftermathStage('');
              if (activeSaveIdRef.current === saveId) {
                void refreshActiveSave(saveId, { preserveWindow: true, onlyIfCurrent: true }).catch((err) =>
                  pushErrorNotice('后台场记', '刷新场记完成状态失败', err),
                );
              }
            } else if (ev.event === 'error') {
              pushNotice({
                id: `ntc_sse_err_${Date.now().toString(36)}`,
                level: 'error',
                stage: '回合推演',
                title: '回合推演失败',
                detail: ev.data.message,
                createdAt: Date.now(),
              });
            }
          },
          abortCtrl.signal,
        );
      } catch (err) {
        if (abortCtrl.signal.aborted) {
          // C2 (P3-2): 中止恰好发生在 appendTurn 后、prose_done 前时，无条件静默校准一次存档防假回滚
          if (activeSaveIdRef.current === saveId) {
            await refreshActiveSave(saveId, { preserveWindow: true, onlyIfCurrent: true }).catch(
              () => undefined,
            );
          }
        } else {
          pushNotice({
            id: `ntc_net_err_${Date.now().toString(36)}`,
            level: 'error',
            stage: 'SSE 请求',
            title: '回合流式连接异常中断',
            detail: err instanceof Error ? err.message : String(err),
            createdAt: Date.now(),
          });
          if (activeSaveIdRef.current === saveId) {
            await refreshActiveSave(saveId, { preserveWindow: true, onlyIfCurrent: true }).catch(
              () => undefined,
            );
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
    },
    [
      pushNotice,
      pushErrorNotice,
      scheduleThinkingDelta,
      flushThinkingBuffer,
      scheduleProseDelta,
      flushProseBuffer,
      refreshActiveSave,
      watchBackgroundAftermath,
    ],
  );

  const handleRegenerateTurn = useCallback(
    (turn: TurnRecord, note?: string) => {
      if (!activeSaveIdRef.current || streamingRef.current || turn.turnIndex === 0) return;
      const intent: ActionIntent = {
        ...(turn.actionIntent || { text: turn.userInput }),
        directorMode: directorModeRef.current,
        regenerateOfTurnId: turn.id,
        ...(note?.trim() ? { directorNote: note.trim() } : {}),
      };
      void handleSubmitTurn(intent);
    },
    [handleSubmitTurn],
  );

  const handleResyncAftermath = useCallback(
    async (turnId: string, forceOverwriteUserMemory = false) => {
      const saveId = activeSaveIdRef.current;
      if (!saveId || streamingRef.current || resyncingTurnIdRef.current) return;
      setResyncingTurnId(turnId);
      try {
        const res = await api.resyncTurnAftermath(saveId, turnId, { forceOverwriteUserMemory });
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
        await refreshActiveSave(saveId, { preserveWindow: true, onlyIfCurrent: true });
      } catch (err) {
        pushNotice({
          id: `ntc_resync_err_${turnId}_${Date.now().toString(36)}`,
          level: 'error',
          stage: '重抽场记',
          title: '场记重同步失败',
          detail: err instanceof Error ? err.message : String(err),
          turnId,
          createdAt: Date.now(),
        });
      } finally {
        setResyncingTurnId(null);
      }
    },
    [pushNotice, refreshActiveSave],
  );

  const handleSaveProseEdit = useCallback(
    async (turnId: string, proseText: string, alsoResync: boolean) => {
      const saveId = activeSaveIdRef.current;
      if (!saveId) return;
      if (streamingRef.current) {
        const err = new Error('当前回合正在推演中，请等待完成或中止后再保存润色正文');
        pushErrorNotice('正文润色', '推演期间暂不可保存润色正文', err, turnId);
        throw err;
      }
      try {
        const { turn } = await api.editTurnProse(saveId, turnId, proseText);
        if (activeSaveIdRef.current === saveId) {
          setActiveSave((prev) =>
            prev ? { ...prev, turns: prev.turns.map((t) => (t.id === turnId ? turn : t)) } : prev,
          );
        }
        if (alsoResync && turn.turnIndex > 0) {
          await handleResyncAftermath(turnId);
        }
      } catch (err) {
        pushErrorNotice('正文润色', '保存润色正文失败', err, turnId);
        throw err;
      }
    },
    [handleResyncAftermath, pushErrorNotice],
  );

  const handleToggleEvent = useCallback(
    async (eventId: string, enabled: boolean) => {
      const saveId = activeSaveIdRef.current;
      if (!saveId) return;
      try {
        const { state } = await api.toggleEvent(saveId, eventId, enabled);
        if (activeSaveIdRef.current !== saveId) return;
        setActiveSave((prev) => {
          if (!prev) return prev;
          const nextEventsByTurn = { ...prev.eventsByTurn };
          for (const tid of Object.keys(nextEventsByTurn)) {
            nextEventsByTurn[tid] = nextEventsByTurn[tid].map((e) =>
              e.id === eventId ? { ...e, enabled } : e,
            );
          }
          return { ...prev, eventsByTurn: nextEventsByTurn, state };
        });
      } catch (err) {
        pushErrorNotice('状态事件开关', '切换事件生效状态失败', err);
      }
    },
    [pushErrorNotice],
  );

  const handleManualInstruction = useCallback(
    async (instruction: string) => {
      const saveId = activeSaveIdRef.current;
      if (!saveId) return;
      try {
        await api.manualStateEvent(saveId, instruction);
        await refreshActiveSave(saveId, { preserveWindow: true, onlyIfCurrent: true });
      } catch (err) {
        pushErrorNotice('自然语言上帝指令', '应用手工状态修正失败', err);
      }
    },
    [refreshActiveSave, pushErrorNotice],
  );

  const handleRepairTurn = useCallback(
    async (turnId: string) => {
      const saveId = activeSaveIdRef.current;
      if (!saveId || streamingRef.current) return;
      setRepairingTurnId(turnId);
      try {
        const { turn } = await api.repairTurn(saveId, turnId);
        if (activeSaveIdRef.current === saveId) {
          setActiveSave((prev) =>
            prev ? { ...prev, turns: prev.turns.map((t) => (t.id === turnId ? turn : t)) } : prev,
          );
        }
      } catch (err) {
        pushNotice({
          id: `ntc_repair_err_${turnId}_${Date.now().toString(36)}`,
          level: 'error',
          stage: '护栏精修',
          title: '正文外科手术精修失败',
          detail: err instanceof Error ? err.message : String(err),
          turnId,
          createdAt: Date.now(),
        });
      } finally {
        setRepairingTurnId(null);
      }
    },
    [pushNotice],
  );

  const openNewSaveModal = useCallback(
    (preferredWpId?: string) => {
      if (streamingRef.current) {
        notifyStreamingBlocked('新建会话', '推演期间暂不可新建会话');
        return;
      }
      setNewSavePreferredWpId(preferredWpId ?? activeSaveRef.current?.worldPackMeta.id ?? null);
      setNewSaveTitle('');
      setNewSavePresetId(activeSaveRef.current?.meta.presetId || presets[0]?.id || '');
      setNewSavePreviewKey(null);
      setCustomOpeningWpId(null);
      setCustomOpeningTitle('');
      setCustomOpeningLocation('');
      setCustomOpeningWeather('');
      setCustomOpeningContent('');
      setNewSaveModalOpen(true);
    },
    [notifyStreamingBlocked, presets],
  );

  const handleCreateNewSave = useCallback(
    async (
      worldPackId: string,
      openingId: string,
      options?: {
        title?: string;
        presetId?: string;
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
          presetId: options?.presetId || activeSave?.meta.presetId || presets[0]?.id,
          ...(options?.title?.trim() ? { title: options.title.trim() } : {}),
          ...(options?.customOpening ? { customOpening: options.customOpening } : {}),
        });
        setNewSaveModalOpen(false);
        await refreshActiveSave(created.meta.id, { restoreReading: true });
        setWorkspace('play');
      } catch (err) {
        pushErrorNotice('新建存档', '创建新存档失败', err);
      }
    },
    [activeSave?.meta.presetId, notifyStreamingBlocked, presets, refreshActiveSave, pushErrorNotice],
  );

  const handleSwitchOpening = useCallback(
    async (openingId: string) => {
      const saveId = activeSaveIdRef.current;
      if (!saveId || streamingRef.current || switchingOpening) return;
      setSwitchingOpening(true);
      try {
        const updated = await api.switchSaveOpening(saveId, { openingId });
        if (activeSaveIdRef.current === saveId) {
          setActiveSave(updated);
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
    [switchingOpening, pushErrorNotice],
  );

  const handleQuickResolveLoop = useCallback(
    async (loopId: string) => {
      const saveId = activeSaveIdRef.current;
      if (!saveId) return;
      try {
        await api.patchOpenLoop(saveId, loopId, { status: 'resolved' });
        await refreshActiveSave(saveId, { preserveWindow: true, onlyIfCurrent: true });
      } catch (err) {
        pushErrorNotice('未决事项', '快速收束未决事项失败', err);
      }
    },
    [refreshActiveSave, pushErrorNotice],
  );

  const handleCheckoutTurn = useCallback(
    async (turnId: string) => {
      const saveId = activeSaveIdRef.current;
      if (!saveId || streamingRef.current) return;
      try {
        const updated = await api.checkoutTurn(saveId, turnId);
        if (activeSaveIdRef.current === saveId) {
          setActiveSave(updated);
          void refreshBookmarks(saveId);
        }
      } catch (err) {
        pushErrorNotice('切换版本', '切换平行版本节点失败', err, turnId);
      }
    },
    [pushErrorNotice, refreshBookmarks],
  );

  const handleForkTurn = useCallback(
    async (turnId: string, branchName: string) => {
      const saveId = activeSaveIdRef.current;
      if (!saveId || streamingRef.current) return;
      try {
        const updated = await api.forkSave(saveId, turnId, branchName);
        if (activeSaveIdRef.current === saveId) {
          setActiveSave(updated);
          void refreshBookmarks(saveId);
        }
      } catch (err) {
        pushErrorNotice('开辟分支', '从指定回合分叉失败', err, turnId);
      }
    },
    [pushErrorNotice, refreshBookmarks],
  );

  const [studioWorldPackId, setStudioWorldPackId] = useState<string | null>(null);
  const [studioWorldPackNonce, setStudioWorldPackNonce] = useState(0);

  const handleCloseDrawer = useCallback(() => setDrawerOpen(false), []);

  const handleDraftChange = useCallback((saveId: string, draft: { text: string; directorNote: string }) => {
    queueUiStatePatch({ drafts: { [saveId]: draft } });
  }, []);

  const handleDraftClear = useCallback((saveId: string) => {
    queueUiStatePatch({ drafts: { [saveId]: null } });
  }, []);

  const handleReadingAnchorChange = useCallback(
    (saveId: string, anchor: { turnIndex: number; turnId?: string; offset: number; atBottom?: boolean }) => {
      queueUiStatePatch({ reading: { [saveId]: anchor } });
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

  const handleFeaturesChange = useCallback((patch: Partial<UiFeatureSettings>) => {
    setFeatures((prev) => ({ ...prev, ...patch }));
    queueUiStatePatch({ features: patch });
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
        notifyStreamingBlocked('打开作品', '推演期间暂不可切换作品会话');
        return;
      }
      try {
        if (wpSaves.length > 0) {
          await refreshActiveSave(wpSaves[0].id, { restoreReading: true });
          setWorkspace('play');
          return;
        }
        const wp = worldpacks.find((w) => w.id === worldPackId);
        const created = await api.createSave({
          worldPackId,
          openingId: wp?.openings[0]?.id,
          presetId: activeSaveRef.current?.meta.presetId || presets[0]?.id,
        });
        await refreshActiveSave(created.meta.id, { restoreReading: true });
        setWorkspace('play');
      } catch (err) {
        pushErrorNotice('打开作品', '进入作品会话失败', err);
      }
    },
    [notifyStreamingBlocked, presets, pushErrorNotice, refreshActiveSave, saves, worldpacks],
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
          if (svRes.saves[0]) {
            await refreshActiveSave(svRes.saves[0].id, { restoreReading: true });
          } else {
            setActiveSave(null);
          }
          closeMenu();
        }
      } catch (err) {
        pushErrorNotice('删除会话', '删除聊天会话失败', err);
      } finally {
        setDeletingSaveId(null);
      }
    },
    [deletingSaveId, pushErrorNotice, refreshActiveSave],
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
        setActiveSave((prev) =>
          prev && prev.meta.id === saveId
            ? { ...prev, meta: { ...prev.meta, title: meta.title, updatedAt: meta.updatedAt } }
            : prev,
        );
        setRenamingSaveId(null);
        setRenameSaveDraft('');
      } catch (err) {
        pushErrorNotice('重命名会话', '重命名聊天会话失败', err);
      } finally {
        setRenamingBusy(false);
      }
    },
    [renameSaveDraft, renamingBusy, pushErrorNotice],
  );

  const activeDraftSeed = useMemo(() => {
    if (!activeSave) return null;
    const draft = getDraft(activeSave.meta.id);
    return {
      saveId: activeSave.meta.id,
      text: draft?.text ?? '',
      directorNote: draft?.directorNote ?? '',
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

  const handleOpenFullAppearance = useCallback(() => {
    setMobileAppearanceOpen(false);
    setSettingsJump({
      tab: 'appearance',
      nonce: Date.now(),
    });
    setWorkspace('settings');
  }, []);

  const handleSubmitTurnAction = useCallback(
    (intent: ActionIntent) => {
      void handleSubmitTurn(intent);
    },
    [handleSubmitTurn],
  );

  const activePresetDoc = presets.find((p) => p.id === activeSave?.meta.presetId);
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
      activeSave.worldPackMeta.uiConfig?.ambientAsset ||
      ambience.globalBackground ||
      null
    : ambience.globalBackground || null;
  const ambientUrl = ambientAsset ? assetUrl(ambientAsset) : null;
  const isPlayAmbient = workspace === 'play' && Boolean(activeSave) && Boolean(ambientUrl);
  const immersiveActive = isPlayAmbient && ambience.immersiveChrome;

  const isStreamingCurrentSave = streaming && streamingSaveId === activeSave?.meta.id;
  const activeOpenLoopsCount =
    activeSave?.state.openLoops.filter((l) => l.status === 'open' || l.status === 'progressed').length ?? 0;
  const activeBranchName =
    activeSave?.branches.find((b) => b.id === activeSave.meta.activeBranchId)?.name || '主时间线';
  const { terminology } = resolvedTheme;

  const handleSelectWorkspace = useCallback((ws: WorkspaceId) => {
    setWorkspace(ws);
    setMobileNavOpen(false);
  }, []);

  const handleToggleCopilot = useCallback((next?: boolean) => {
    setCopilotOpen((cur) => (typeof next === 'boolean' ? next : !cur));
  }, []);

  const orderedWorldpacks = useMemo(() => {
    const pref = newSavePreferredWpId;
    if (!pref) return worldpacks;
    return [...worldpacks].sort((a, b) => (a.id === pref ? -1 : b.id === pref ? 1 : 0));
  }, [worldpacks, newSavePreferredWpId]);

  const presetSelectOptions = useMemo(
    () => presets.map((p) => ({ value: p.id, label: p.name })),
    [presets],
  );

  const currentWorkPackId = activeSave?.worldPackMeta.id ?? null;

  const workTitleById = useMemo(() => {
    const map = new Map<string, string>();
    for (const w of worldpacks) {
      map.set(w.id, w.title.split(/[（(]/)[0].trim() || w.title);
    }
    return map;
  }, [worldpacks]);

  const currentWorkSaves = useMemo(
    () => (currentWorkPackId ? saves.filter((s) => s.worldPackId === currentWorkPackId) : saves),
    [currentWorkPackId, saves],
  );

  const visibleHeaderSaves = useMemo(
    () => (saveMenuScope === 'current' && currentWorkPackId ? currentWorkSaves : saves),
    [saveMenuScope, currentWorkPackId, currentWorkSaves, saves],
  );

  const saveSelectOptions = useMemo(
    () =>
      visibleHeaderSaves.map((s) => {
        const workPrefix =
          saveMenuScope === 'all' && worldpacks.length > 1
            ? `${workTitleById.get(s.worldPackId) || ''} · `
            : '';
        return {
          value: s.id,
          label: s.title,
          badge: `${s.turnCount}${terminology.turnUnit}`,
          description: `${workPrefix}${s.eraDate} · ${s.location}`,
        };
      }),
    [visibleHeaderSaves, saveMenuScope, worldpacks.length, workTitleById, terminology.turnUnit],
  );

  return (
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

      {/* 左侧极简可收起导航栏（移动端默认隐藏，由顶栏左上角封面头像点击呼出） */}
      {(!isMobile || mobileNavOpen) && (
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
            onThemeOverrideChange={handleThemeOverrideChange}
            onColorModeToggle={handleColorModeChange}
            onReadingFontChange={handleReadingFontChange}
            onProseScaleChange={handleProseScaleChange}
            ambience={ambience}
            onAmbienceChange={handleAmbienceChange}
            inputSettings={inputSettings}
            onInputSettingsChange={handleInputSettingsChange}
            onOpenFullAppearance={handleOpenFullAppearance}
            badges={{
              turns: activeSave ? activeSave.totalTurns : 0,
              entities: activeWpSummary?.entityCount,
              openLoops: activeOpenLoopsCount,
            }}
          />
        </div>
      )}

      {/* 右侧主容器：极简顶栏 + 当前激活工作区 */}
      <div className="relative z-10 flex min-w-0 flex-1 flex-col overflow-hidden">
        <header
          className="df-app-header df-glass flex h-13 shrink-0 items-center justify-between gap-2 border-b px-2.5 text-xs sm:gap-3 sm:px-4"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex min-w-0 flex-1 items-center gap-2 sm:flex-initial">
            {isMobile && (
              <button
                type="button"
                onClick={() => {
                  setPlayAuxPanel(null);
                  setMobileAppearanceOpen(false);
                  setMobileNavOpen((v) => !v);
                }}
                aria-expanded={mobileNavOpen}
                aria-label="展开或收起导航菜单"
                title={mobileNavOpen ? '收起导航菜单' : '点击展开导航菜单'}
                className="relative inline-flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-lg border transition-all active:scale-95"
                style={{
                  background: activeCoverUrl && !coverImgError ? 'var(--bg-elevated)' : 'var(--accent-primary-soft)',
                  borderColor: mobileNavOpen ? 'var(--accent-primary)' : 'var(--border-subtle)',
                  boxShadow: mobileNavOpen ? '0 0 0 2px var(--accent-primary-soft)' : undefined,
                  color: 'var(--accent-primary)',
                }}
              >
                {activeCoverUrl && !coverImgError ? (
                  <img
                    src={activeCoverUrl}
                    alt={activeSave?.worldPackMeta.title || terminology.appName}
                    className="h-full w-full object-cover"
                    onError={() => setCoverImgError(true)}
                  />
                ) : (
                  <Sparkles className="h-4 w-4" />
                )}
              </button>
            )}
            <DfSelect
              value={activeSave?.meta.id || ''}
              disabled={streaming}
              onChange={(val) =>
                val &&
                !streaming &&
                void refreshActiveSave(val, { restoreReading: true }).catch((err) =>
                  pushErrorNotice('切换存档', '加载存档失败', err),
                )
              }
              onOpenChange={(open) => {
                if (!open) {
                  setConfirmDeleteSaveId(null);
                  setRenamingSaveId(null);
                  setRenameSaveDraft('');
                }
              }}
              options={saveSelectOptions}
              placeholder={`选择${terminology.saveUnit}`}
              title={`切换${terminology.saveUnit}`}
              emptyText="暂无聊天会话"
              variant="subtle"
              size="sm"
              className="w-full min-w-0 max-w-[200px] font-medium sm:w-60 lg:w-72"
              minMenuWidth={360}
              header={() => (
                <div className="flex items-center justify-between gap-2 px-1">
                  <div className="flex items-center gap-1">
                    {currentWorkPackId && (
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmDeleteSaveId(null);
                          setRenamingSaveId(null);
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
                        setSaveMenuScope('all');
                      }}
                      className="rounded-md px-2 py-1 text-[11px] font-medium transition-colors"
                      style={{
                        background:
                          saveMenuScope === 'all' || !currentWorkPackId
                            ? 'var(--accent-primary-soft)'
                            : 'transparent',
                        color:
                          saveMenuScope === 'all' || !currentWorkPackId
                            ? 'var(--accent-primary)'
                            : 'var(--text-muted)',
                      }}
                    >
                      全部会话 ({saves.length})
                    </button>
                  </div>
                  <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                    重命名 / 导出 / 备份
                  </span>
                </div>
              )}
              renderOptionRow={(opt) => {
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
                      placeholder="输入新会话名称"
                      aria-label="重命名会话"
                      className="df-input h-8 min-w-0 flex-1 px-2 text-xs sm:h-7"
                    />
                    <button
                      type="button"
                      disabled={renamingBusy || !renameSaveDraft.trim()}
                      onClick={() => void handleCommitRenameSaveFromHeader(opt.value)}
                      className="df-btn-primary h-8 w-8 shrink-0 p-0 sm:h-7 sm:w-7"
                      title="保存会话名称"
                      aria-label="保存会话名称"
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
                        title="确认永久删除此聊天会话"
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
                      title="重命名此聊天会话"
                      aria-label={`重命名会话 ${opt.label}`}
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
                      title="删除此聊天会话"
                      aria-label={`删除会话 ${opt.label}`}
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
                        ? `${activeSave.worldPackMeta.title.split(/[（(]/)[0].trim()} · 新开会话`
                        : terminology.newSaveAction}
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

            {!isMobile && (
              <button
                type="button"
                disabled={streaming}
                onClick={() => openNewSaveModal(activeSave?.worldPackMeta.id)}
                className="df-btn-ghost h-8 shrink-0 px-2.5 text-xs disabled:opacity-40"
              >
                <Plus className="h-3.5 w-3.5" style={{ color: 'var(--accent-primary)' }} />
                <span>{terminology.newSaveAction}</span>
              </button>
            )}

            {activeSave && (
              <span
                className="hidden items-center gap-1.5 truncate pl-2 text-[11.5px] xl:inline-flex"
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
            {noticeHistory.length > 0 && (
              <button
                type="button"
                onClick={() => setNoticeModalOpen(true)}
                className={`df-pill mr-0.5 h-7 gap-1 text-[11px] font-medium ${isMobile ? 'px-2' : 'mr-1 px-2.5'}`}
                style={{
                  background: noticeHistory.some((n) => n.level === 'error')
                    ? 'rgba(239, 68, 68, 0.14)'
                    : 'rgba(245, 158, 11, 0.15)',
                  color: noticeHistory.some((n) => n.level === 'error') ? '#ef4444' : '#f59e0b',
                }}
                title="点击回看本会话全部步骤报错与降级详情"
              >
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                {isMobile ? (
                  <span className="df-tabular font-mono">{noticeHistory.length}</span>
                ) : (
                  <span>降级/报错 ({noticeHistory.length})</span>
                )}
              </button>
            )}

            {aftermathSyncing && (
              <span
                className={`df-pill mr-0.5 h-7 text-[11px] font-medium ${isMobile ? 'px-2' : 'mr-1 px-2.5'}`}
                style={{
                  background: 'var(--accent-secondary-soft)',
                  color: 'var(--accent-secondary)',
                }}
                title="后台场记与记忆正在异步同步，不影响继续阅读或输入下一轮"
              >
                <span
                  className="inline-block h-1.5 w-1.5 animate-pulse rounded-full"
                  style={{ background: 'var(--accent-secondary)' }}
                />
                <span>{isMobile ? '同步中' : aftermathStage ? `场记同步中 · ${aftermathStage}` : '场记同步中'}</span>
              </span>
            )}

            {!isMobile && activeSave && (
              <a
                href={api.exportSaveUrl(activeSave.meta.id)}
                download
                className="df-btn-ghost h-8 px-2.5 text-xs"
                title="导出当前时间线为纯净 Markdown 电子书"
              >
                <Download className="h-3.5 w-3.5" />
                <span>{terminology.exportAction}</span>
              </a>
            )}

            {!isMobile && activeSave && (
              <button
                type="button"
                onClick={() => setWorkspace('memory')}
                className="df-btn-ghost h-8 px-2.5 text-xs"
                title="查看剧情档案与时间线分支"
              >
                <GitBranch className="h-3.5 w-3.5" style={{ color: 'var(--accent-primary)' }} />
                <span className="max-w-28 truncate">{activeBranchName}</span>
              </button>
            )}

            {isMobile && workspace === 'play' && activeSave && features.copilot && (
              <button
                type="button"
                onClick={() => handleToggleCopilot()}
                className="df-btn-ghost h-8 w-8 p-0"
                style={{
                  color: copilotOpen ? 'var(--accent-primary)' : 'var(--text-muted)',
                  background: copilotOpen ? 'var(--accent-primary-soft)' : undefined,
                }}
                title="外置大脑（戏外参谋）"
              >
                <Brain className="h-4 w-4" />
              </button>
            )}

            {isMobile && workspace === 'play' && activeSave && (
              <button
                type="button"
                onClick={() => setPlayAuxPanel((prev) => (prev ? null : 'toc'))}
                className="df-btn-ghost relative h-8 w-8 p-0"
                style={{
                  color: playAuxPanel ? 'var(--accent-primary)' : 'var(--text-muted)',
                  background: playAuxPanel ? 'var(--accent-primary-soft)' : undefined,
                }}
                title="目录、收藏与全文检索"
              >
                <List className="h-4 w-4" />
                {features.bookmarks && bookmarks.length > 0 && !playAuxPanel && (
                  <span
                    className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full"
                    style={{ background: 'var(--accent-primary)' }}
                  />
                )}
              </button>
            )}

            {isMobile && (
              <button
                type="button"
                onClick={() => {
                  setPlayAuxPanel(null);
                  setMobileAppearanceOpen((v) => !v);
                }}
                className="df-btn-ghost h-8 w-8 p-0"
                style={{
                  color: mobileAppearanceOpen ? 'var(--accent-primary)' : 'var(--text-muted)',
                  background: mobileAppearanceOpen ? 'var(--accent-primary-soft)' : undefined,
                }}
                title="阅读外观与主题"
                aria-label="阅读外观与主题"
              >
                <Palette className="h-4 w-4" />
              </button>
            )}

            {workspace === 'play' && (
              <button
                type="button"
                onClick={() => setDrawerOpen((v) => !v)}
                className="df-btn-ghost h-8 w-8 p-0"
                style={{
                  color: drawerOpen ? 'var(--accent-primary)' : 'var(--text-muted)',
                  background: drawerOpen ? 'var(--accent-primary-soft)' : undefined,
                }}
                title="展开/收起右侧实时沙盘"
              >
                <PanelRight className="h-4 w-4" />
              </button>
            )}
          </div>
        </header>

        {/* 工作区主体路由：游玩台挂载一次并保活，切走仅隐藏 */}
        {activeSave && (
          <div className={workspace === 'play' ? 'contents' : 'hidden'}>
          <PlayWorkspace
            activeSave={activeSave}
            active={workspace === 'play'}
            features={features}
            bookmarks={bookmarks}
            bookmarkedTurnIds={bookmarkedTurnIds}
            onToggleBookmark={handleToggleBookmark}
            onUpdateBookmark={handleUpdateBookmark}
            onDeleteBookmark={handleDeleteBookmark}
            onOpenBookmark={handleOpenBookmark}
            onOpenSearchHit={handleOpenSearchHit}
            resolvedTheme={resolvedTheme}
            drawerOpen={drawerOpen}
            isCompactViewport={viewportWidth < 1160}
            isMobile={isMobile}
            onCloseDrawer={handleCloseDrawer}
            copilotOpen={copilotOpen}
            onToggleCopilot={handleToggleCopilot}
            sidePanel={playAuxPanel}
            onSidePanelChange={setPlayAuxPanel}
            streaming={isStreamingCurrentSave}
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
            terminology={terminology}
            colorMode={resolvedTheme.colorMode}
            onSubmitTurn={handleSubmitTurnAction}
            onAbortTurn={handleAbortTurn}
            onRegenerateTurn={handleRegenerateTurn}
            onSaveProseEdit={handleSaveProseEdit}
            onResyncAftermath={handleResyncAftermath}
            onToggleEvent={handleToggleEvent}
            onManualInstruction={handleManualInstruction}
            onRepairTurn={handleRepairTurn}
            onCheckoutTurn={handleCheckoutTurn}
            onForkTurn={handleForkTurn}
            onQuickInspect={handleQuickInspect}
            onFullInspect={handleFullInspect}
            onQuickResolveLoop={handleQuickResolveLoop}
            onJumpWorkspace={setWorkspace}
            onNotice={pushNotice}
            loadingOlderTurns={loadingOlderTurns}
            onLoadOlderTurns={handleLoadOlderTurns}
            loadingNewerTurns={loadingNewerTurns}
            onLoadNewerTurns={handleLoadNewerTurns}
            scrollTarget={scrollTarget}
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
            quoteHighlight={ambience.quoteHighlight}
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
              <h2 className="text-base font-semibold">欢迎来到{terminology.appName}</h2>
              <p className="mt-1 text-xs" style={{ color: 'var(--text-muted)' }}>
                选择一个原生世界包与开场白，开启你的交互式长篇叙事旅程
              </p>
            </div>
            <button
              type="button"
              onClick={() => openNewSaveModal()}
              className="df-btn-primary h-9 px-5 text-xs"
            >
              <Plus className="h-4 w-4" />
              <span>{terminology.newSaveAction}</span>
            </button>
          </div>
        )}

        {workspace === 'library' && (
          <LibraryWorkspace
            worldpacks={worldpacks}
            saves={saves}
            activeWorldPackId={activeSave?.worldPackMeta.id}
            isMobile={isMobile}
            theme={resolvedTheme}
            shelf={shelf}
            onShelfChange={handleShelfChange}
            onRefresh={refreshLibrary}
            onOpenWork={handleOpenOrStartWorldPack}
            onOpenNewSaveModal={openNewSaveModal}
            onEnterStudio={handleEnterStudio}
            onError={pushErrorNotice}
          />
        )}

        {workspace === 'studio' && (
          <StudioWorkspace
            section={studioSection}
            onSectionChange={setStudioSection}
            isMobile={isMobile}
            worldpacks={worldpacks}
            preferredWorldPackId={studioWorldPackId}
            preferredNonce={studioWorldPackNonce}
            activeWorldPackId={activeSave?.worldPackMeta.id}
            activeSaveId={activeSave?.meta.id}
            liveState={activeSave?.state}
            resolvedTheme={resolvedTheme}
            colorMode={resolvedTheme.colorMode}
            onWorldPackChanged={refreshWorldPacksAndActive}
            presets={presets}
            activePresetId={activeSave?.meta.presetId || presets[0]?.id || ''}
            worldPackMeta={activeSave?.worldPackMeta}
            globalTextRules={globalTextRules}
            onPresetsRefresh={refreshPresets}
            onSelectSavePreset={async (presetId) => {
              if (!activeSave) return;
              try {
                await api.setSavePreset(activeSave.meta.id, presetId);
                setActiveSave((prev) => (prev ? { ...prev, meta: { ...prev.meta, presetId } } : prev));
              } catch (err) {
                pushErrorNotice('切换预设', '保存预设切换失败', err);
              }
            }}
            onGlobalTextRulesSaved={(rules) => {
              setGlobalTextRules(rules);
              setSettings((prev) => (prev ? { ...prev, globalTextRules: rules } : prev));
            }}
            onNotice={pushNotice}
          />
        )}

        {workspace === 'memory' && activeSave && (
          <MemoryDagWorkspace
            isMobile={isMobile}
            activeSave={activeSave}
            terminology={terminology}
            resyncingTurnId={resyncingTurnId}
            onSaveMutated={() => refreshActiveSave(activeSave.meta.id, { onlyIfCurrent: true })}
            onResyncTurn={(turnId) => handleResyncAftermath(turnId)}
            onNotice={pushNotice}
            onCheckout={async (turnId, branchId) => {
              if (streamingRef.current) {
                notifyStreamingBlocked('分支操作', '推演期间暂不可切换或开辟分支');
                return;
              }
              const saveId = activeSave.meta.id;
              const updated = await api.checkoutTurn(saveId, turnId, branchId);
              if (activeSaveIdRef.current === saveId) {
                setActiveSave(updated);
              }
            }}
            onFork={async (turnId, branchName) => {
              if (streamingRef.current) {
                notifyStreamingBlocked('分支操作', '推演期间暂不可切换或开辟分支');
                return;
              }
              const saveId = activeSave.meta.id;
              const updated = await api.forkSave(saveId, turnId, branchName);
              if (activeSaveIdRef.current === saveId) {
                setActiveSave(updated);
              }
            }}
            onToggleEvent={handleToggleEvent}
          />
        )}

        {workspace === 'memory' && !activeSave && (
          <div className="df-canvas flex flex-1 items-center justify-center text-xs" style={{ color: 'var(--text-muted)' }}>
            请先新建或加载一个{terminology.saveUnit}。
          </div>
        )}

        {workspace === 'settings' && (
          <InspectorSettingsWorkspace
            isMobile={isMobile}
            activeSave={activeSave}
            jumpRequest={settingsJump}
            settings={settings}
            terminology={terminology}
            themeOverride={themeOverride}
            resolvedPresetId={resolvedTheme.presetId}
            colorMode={resolvedTheme.colorMode}
            readingFont={readingFont}
            proseScale={proseScale}
            ambience={ambience}
            inputSettings={inputSettings}
            features={features}
            onThemeOverrideChange={handleThemeOverrideChange}
            onColorModeChange={handleColorModeChange}
            onReadingFontChange={handleReadingFontChange}
            onProseScaleChange={handleProseScaleChange}
            onAmbienceChange={handleAmbienceChange}
            onInputSettingsChange={handleInputSettingsChange}
            onFeaturesChange={handleFeaturesChange}
            onSettingsUpdated={(next) => {
              setSettings(next);
              setGlobalTextRules(next.globalTextRules);
            }}
            onNotice={pushNotice}
          />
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
        onThemeOverrideChange={handleThemeOverrideChange}
        onColorModeToggle={handleColorModeChange}
        onReadingFontChange={handleReadingFontChange}
        onProseScaleChange={handleProseScaleChange}
        ambience={ambience}
        onAmbienceChange={handleAmbienceChange}
        inputSettings={inputSettings}
        onInputSettingsChange={handleInputSettingsChange}
        onOpenFullAppearance={handleOpenFullAppearance}
      />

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

      {/* 新建存档弹窗（支持会话名/预设/正文预览/自定义开场白） */}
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
                  {terminology.newSaveAction} · 选择作品与开场白
                </h2>
                <p className="mt-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  同一角色卡可开启多条独立会话；进入第 0 回后仍支持原地切换开场白
                </p>
              </div>
              <button
                type="button"
                onClick={() => setNewSaveModalOpen(false)}
                className="df-btn-ghost h-8 w-8 p-0"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div
              className="grid shrink-0 grid-cols-1 gap-2 border-b px-5 py-3 sm:grid-cols-2 sm:px-6"
              style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-elevated)' }}
            >
              <input
                value={newSaveTitle}
                onChange={(e) => setNewSaveTitle(e.target.value)}
                placeholder="会话名称（留空则自动按作品与开场白命名）"
                maxLength={60}
                className="df-input h-8 px-2.5 text-xs"
              />
              <DfSelect
                value={newSavePresetId}
                onChange={setNewSavePresetId}
                options={presetSelectOptions}
                placeholder="选择叙事预设"
                size="sm"
                className="w-full"
              />
            </div>

            <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-5 sm:p-6">
              {orderedWorldpacks.map((wp) => {
                const tp = THEME_PRESETS[wp.uiConfig?.themePreset || 'modern_neutral'];
                const isCustomOpen = customOpeningWpId === wp.id;
                return (
                  <div key={wp.id} className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold">{wp.title}</span>
                        <span
                          className="df-pill h-5 px-2 text-[10.5px] font-medium"
                          style={{ background: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' }}
                        >
                          {wp.workKind === 'original' ? '原创设定集' : '小说改编'} · {wp.genre}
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
                      {wp.subtitle} · {wp.entityCount} 词条 / {wp.relationCount} 关系
                    </div>
                    <div className="grid grid-cols-1 gap-2.5 pt-0.5">
                      {wp.openings.map((op) => {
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
                                onClick={() =>
                                  void handleCreateNewSave(wp.id, op.id, {
                                    title: newSaveTitle,
                                    presetId: newSavePresetId,
                                  })
                                }
                                className="df-btn-primary h-7 shrink-0 px-3 text-[11px]"
                              >
                                以此开局
                              </button>
                            </div>
                            <div className="mt-1.5 text-[11.5px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                              {op.description || '点击以该开场白启幕'}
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
                                    {op.content}
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    <div>
                      <button
                        type="button"
                        onClick={() => setCustomOpeningWpId(isCustomOpen ? null : wp.id)}
                        className="df-btn-ghost h-7 gap-1 px-2 text-[11px]"
                        style={{ color: 'var(--accent-primary)' }}
                      >
                        <Plus className="h-3 w-3" />
                        <span>{isCustomOpen ? '收起自定义开场白' : '自定义开场白开局'}</span>
                      </button>

                      {isCustomOpen && (
                        <div className="df-surface df-fade-in mt-2 space-y-2 p-3 text-xs">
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
                            placeholder="写下第 0 回序幕正文……"
                            className="df-input w-full resize-y p-2.5 text-xs leading-relaxed"
                          />
                          <div className="flex justify-end">
                            <button
                              type="button"
                              disabled={!customOpeningContent.trim()}
                              onClick={() =>
                                void handleCreateNewSave(wp.id, 'custom', {
                                  title: newSaveTitle,
                                  presetId: newSavePresetId,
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
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
