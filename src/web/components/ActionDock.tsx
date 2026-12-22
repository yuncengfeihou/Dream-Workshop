import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Activity,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Compass,
  Dices,
  Eye,
  Lightbulb,
  Loader2,
  Pencil,
  Pin,
  Puzzle,
  Send,
  Sparkles,
  Square,
  StickyNote,
  X,
  Zap,
} from 'lucide-react';
import { formatTokens } from '../../shared/tokens.js';
import {
  DEFAULT_DIRECTOR_QUICK_CHIPS,
  MAX_DIRECTOR_NOTE_CHARS,
  MAX_TURN_ACTION_TEXT_CHARS,
  type DirectorQuickChip,
} from '../../shared/ui-state.js';
import { getUiStateCache, queueUiStatePatch } from '../uiState.js';
import { api } from '../api.js';
import type { AftermathWatchPhase } from '../aftermath-watcher.js';
import type {
  ActionExtensionBadge,
  ActionExtensionContextItem,
  ActionIntent,
  DirectorMode,
  DirectorPacingState,
  DomainEventPayload,
  DreamForgeWidgetSnapshot,
  LiveWorldState,
  StorySpark,
  TurnOptionsItem,
  TurnRecord,
  WorldPackMeta,
} from '../../shared/types.js';
import { SandboxWidgetFrame, type WidgetHostActions } from './SandboxWidgetFrame.js';
import { useEscapeKey } from './DialogModal.js';
import {
  buildTelemetryMetrics,
  formatTelemetryMs,
  TelemetryPopoverContent,
  type LiveContextInfo,
  type LiveUsageInfo,
} from './TurnTelemetryBar.js';
import type { ActionPluginStateOp, ExtensionSource } from '../../shared/plugin-types.js';
import { PluginMountSlot, useOptionalPluginRuntime } from '../plugins/plugin-runtime.js';
import { stagedPayloadSlotKey } from '../draft-submit.js';

const ACTION_TEXT_MAX_CHARS = MAX_TURN_ACTION_TEXT_CHARS;
const DIRECTOR_NOTE_MAX_CHARS = MAX_DIRECTOR_NOTE_CHARS;
const QUICK_CHIP_LABEL_MAX_CHARS = 24;
const QUICK_CHIP_SNIPPET_MAX_CHARS = 240;

export interface StagedWidgetTurnPayload {
  extensionId: string;
  extensionTitle: string;
  /** 缺省按 'worldpack_widget' 处理；应用插件暂存载荷固定为 'application_plugin'。 */
  source?: ExtensionSource;
  extensionContext?: ActionExtensionContextItem;
  extensionBadge?: ActionExtensionBadge;
  stagedStateEvents?: DomainEventPayload[];
  /** 应用插件暂存的本回冻结状态操作（微件载荷恒为空）。 */
  pluginStateOps?: ActionPluginStateOp[];
}

export { stagedPayloadSlotKey };

export interface ExternalActionDraft {
  nonce: number;
  text?: string;
  /** 为 true 且非 forceReplace 时，仅在当前输入框为空时才写入 text（用于 stageTurnPayload 默认 overwriteText=false） */
  onlyIfEmpty?: boolean;
  /** 为 true 时将 text 换行追加到主输入框已有草稿末尾（灵感助手行动草案直填） */
  appendText?: boolean;
  /** 外部通道（灵感助手等）填入导演纸条草稿 */
  directorNote?: string;
  /** true（默认）时在已有纸条后换行追加，false 时覆盖 */
  appendDirectorNote?: boolean;
  /** true 时强制完整替换 text 与 directorNote（含清空空纸条），用于撤销/回滚恢复与 prose_done 清空 */
  forceReplace?: boolean;
  /** prose_done 确认消费后清空本回合火花与导演暂态。 */
  clearTransient?: boolean;
  /** 是否自动展开导演纸条栏（默认 true） */
  openNote?: boolean;
  skillId?: string;
  skillTarget?: string;
  openSkillTray?: boolean;
  toast?: string;
}

interface Props {
  saveId: string;
  worldPackMeta: WorldPackMeta;
  state: LiveWorldState;
  directorPacing?: DirectorPacingState;
  options: TurnOptionsItem[];
  streaming: boolean;
  /** 历史回合场记重抽中：仅轻禁输入发送，不接管流式渲染态 */
  resyncing?: boolean;
  /** 后台场记结算中：允许继续打字起草与暂存微件载荷，禁用发送并隐藏旧建议选项 */
  aftermathPending?: boolean;
  aftermathPhase?: AftermathWatchPhase;
  aftermathStage?: string;
  aftermathElapsedSec?: number;
  onRecheckAftermath?: () => void;
  stageMessage: string;
  directorMode: DirectorMode;
  externalDraft?: ExternalActionDraft | null;
  draftSeed?: { saveId: string; revision?: number; text: string; directorNote: string } | null;
  onDraftChange?: (patch: { text: string; directorNote: string }) => void;
  onDraftClear?: () => void;
  enterToSend?: boolean;
  showActionOptions?: boolean;
  onToggleActionOptions?: (next: boolean) => void;
  isMobile?: boolean;
  mobileBottomNavVisible?: boolean;
  immersiveActive?: boolean;
  latestTurn?: TurnRecord | null;
  streamingStartedAt?: number | null;
  streamingChars?: number;
  liveContext?: LiveContextInfo | null;
  liveUsage?: LiveUsageInfo | null;
  stagedPayloads?: StagedWidgetTurnPayload[];
  onRemoveStagedPayload?: (slotKey: string) => void;
  widgetSnapshot?: DreamForgeWidgetSnapshot;
  widgetHostActions?: WidgetHostActions;
  onOpenInspect?: (
    turnId: string,
    turnIndex: number,
    initialTab?: 'trace' | 'entities' | 'memories' | 'prompt',
  ) => void;
  onDirectorModeChange: (mode: DirectorMode) => void;
  onSubmit: (intent: ActionIntent) => void | Promise<{ ok: boolean; error?: string }>;
  onAbort?: () => void;
  onInspectLive?: () => void;
}

const DIRECTOR_MODES: Array<{
  key: DirectorMode;
  label: string;
  shortLabel: string;
  icon: React.ComponentType<{ className?: string }>;
  tip: string;
}> = [
  {
    key: 'turbo',
    label: '极速两段式',
    shortLabel: '极速',
    icon: Zap,
    tip: '默认推荐：快速匹配设定与记忆后直接流式生成正文，完成后后台自动整理状态',
  },
  {
    key: 'deep',
    label: '剧情导演',
    shortLabel: '剧情导演',
    icon: Compass,
    tip: '高潮一键开关：启用独立逻辑模型深度推演三幕分镜与各方博弈，适合重大冲突与关键谈判',
  },
];

export const ActionDock: React.FC<Props> = ({
  saveId,
  worldPackMeta,
  state,
  directorPacing = state.director?.pacing,
  options,
  streaming,
  resyncing = false,
  aftermathPending = false,
  aftermathPhase = aftermathPending ? 'busy' : 'idle',
  aftermathStage = '',
  aftermathElapsedSec = 0,
  onRecheckAftermath,
  stageMessage,
  directorMode,
  externalDraft,
  draftSeed,
  onDraftChange,
  onDraftClear,
  enterToSend = false,
  showActionOptions = true,
  onToggleActionOptions,
  isMobile = false,
  mobileBottomNavVisible = false,
  immersiveActive = false,
  latestTurn = null,
  streamingStartedAt = null,
  streamingChars = 0,
  liveContext = null,
  liveUsage = null,
  stagedPayloads = [],
  onRemoveStagedPayload,
  widgetSnapshot,
  widgetHostActions,
  onOpenInspect,
  onDirectorModeChange,
  onSubmit,
  onAbort,
  onInspectLive,
}) => {
  const [text, setText] = useState('');
  const [skillOpen, setSkillOpen] = useState(false);
  const [telemetryOpen, setTelemetryOpen] = useState(false);
  const [directorMenuOpen, setDirectorMenuOpen] = useState(false);
  const [activePopoverExtId, setActivePopoverExtId] = useState<string | null>(null);
  const [mountedPopoverIds, setMountedPopoverIds] = useState<string[]>([]);
  const [popoverMenuOpen, setPopoverMenuOpen] = useState(false);
  const [activePluginPopoverKey, setActivePluginPopoverKey] = useState<string | null>(null);
  const [mountedPluginPopoverKeys, setMountedPluginPopoverKeys] = useState<string[]>([]);
  const [pluginPopoverMenuOpen, setPluginPopoverMenuOpen] = useState(false);
  const [noteOpen, setNoteOpen] = useState(false);
  const [sparkControlOpen, setSparkControlOpen] = useState(false);
  const [noteFocused, setNoteFocused] = useState(false);
  const [directorNote, setDirectorNote] = useState('');
  const [notePinned, setNotePinned] = useState(false);
  const [pinnedNote, setPinnedNote] = useState(() => getUiStateCache()?.saveDirectorPrefs?.[saveId]?.pinnedNote || '');
  const [directorIntensity, setDirectorIntensity] = useState<NonNullable<ActionIntent['directorIntensity']>>(() => getUiStateCache()?.saveDirectorPrefs?.[saveId]?.intensity || 'balanced');
  const [suppressSpark, setSuppressSpark] = useState(false);
  const [manualSpark, setManualSpark] = useState<StorySpark | null>(null);
  const [endActiveSpark, setEndActiveSpark] = useState(false);
  const [generatingSparks, setGeneratingSparks] = useState(false);
  const [sparkCandidates, setSparkCandidates] = useState<StorySpark[]>([]);
  const [quickChips, setQuickChips] = useState<DirectorQuickChip[]>(() => getUiStateCache()?.directorQuickChips || DEFAULT_DIRECTOR_QUICK_CHIPS);
  const [editingChips, setEditingChips] = useState(false);
  const [revealedBadgeIds, setRevealedBadgeIds] = useState<Set<string>>(() => new Set());
  const [selectedSkillId, setSelectedSkillId] = useState<string>('');
  const [skillTarget, setSkillTarget] = useState('');
  const [bridgeToast, setBridgeToast] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const noteTextareaRef = useRef<HTMLTextAreaElement>(null);
  const skillPopoverRef = useRef<HTMLDivElement>(null);
  const skillBtnRef = useRef<HTMLButtonElement>(null);
  const telemetryPopoverRef = useRef<HTMLDivElement>(null);
  const telemetryBtnRef = useRef<HTMLButtonElement>(null);
  const directorPopoverRef = useRef<HTMLDivElement>(null);
  const directorBtnRef = useRef<HTMLButtonElement>(null);
  const widgetPopoverHostRef = useRef<HTMLDivElement>(null);
  const widgetPopoverBtnsRef = useRef<HTMLDivElement>(null);
  const widgetPopoverMenuRef = useRef<HTMLDivElement>(null);
  const pluginPopoverHostRef = useRef<HTMLDivElement>(null);
  const pluginPopoverBtnsRef = useRef<HTMLDivElement>(null);
  const pluginPopoverMenuRef = useRef<HTMLDivElement>(null);
  const optionsStripRef = useRef<HTMLDivElement>(null);
  const pluginRuntimeCtx = useOptionalPluginRuntime();
  const pluginRuntime = pluginRuntimeCtx?.runtime ?? null;
  const pluginRuntimeVersion = pluginRuntimeCtx?.version ?? 0;
  // externalDraft 是跨组件异步通道：effect 闭包必须读取最新草稿，避免互相覆盖
  const textRef = useRef(text);
  const noteRef = useRef(directorNote);
  const saveIdRef = useRef(saveId);
  saveIdRef.current = saveId;
  textRef.current = text;
  noteRef.current = directorNote;
  const activeNote = notePinned ? pinnedNote : directorNote;
  const aftermathUncertain = aftermathPhase === 'uncertain';

  useEffect(() => {
    const doc = getUiStateCache();
    const pinned = doc?.saveDirectorPrefs?.[saveId]?.pinnedNote || '';
    setPinnedNote(pinned);
    setNotePinned(Boolean(pinned));
    setQuickChips(doc?.directorQuickChips || DEFAULT_DIRECTOR_QUICK_CHIPS);
    setDirectorIntensity(doc?.saveDirectorPrefs?.[saveId]?.intensity || 'balanced');
    setSuppressSpark(false);
    setManualSpark(null);
    setEndActiveSpark(false);
    setSparkCandidates([]);
  }, [saveId]);

  const updateActiveNote = (value: string) => {
    if (notePinned) {
      setPinnedNote(value);
      queueUiStatePatch({ saveDirectorPrefs: { [saveId]: { pinnedNote: value } } });
    } else {
      setDirectorNote(value);
      onDraftChange?.({ text, directorNote: value });
    }
  };

  const updateQuickChips = (next: DirectorQuickChip[]) => {
    setQuickChips(next.slice(0, 16));
    queueUiStatePatch({ directorQuickChips: next.slice(0, 16) });
  };

  const updateDirectorIntensity = (intensity: NonNullable<ActionIntent['directorIntensity']>) => {
    setDirectorIntensity(intensity);
    queueUiStatePatch({ saveDirectorPrefs: { [saveId]: { intensity } } });
  };

  const handleGenerateSparks = async () => {
    if (generatingSparks || streaming || aftermathPending) return;
    setGeneratingSparks(true);
    try {
      const result = await api.generateDirectorSparks(saveId, directorNote.trim().slice(0, 200) || undefined);
      if (saveIdRef.current === saveId) {
        setSparkCandidates(result.sparks.slice(0, 3));
        if (result.presetFallback) {
          setBridgeToast(
            `原绑定预设已删除，本次变故临时按「${result.presetFallback.resolvedPresetName}」生成（原存档记录未改）`,
          );
        }
      }
    } catch (err) {
      if (saveIdRef.current === saveId) setBridgeToast(`临时加个变故失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setGeneratingSparks(false);
    }
  };

  const stageSpark = (spark: StorySpark, blind: boolean) => {
    setManualSpark({ ...spark, source: 'manual_ai', blind });
    setSparkCandidates([]);
  };

  const popoverExtensions = useMemo(
    () =>
      (worldPackMeta.uiExtensions || []).filter(
        (ext) => ext.slot === 'action_popover' && ext.enabled !== false,
      ),
    [worldPackMeta.uiExtensions],
  );

  const pluginPopoverEntries = useMemo(() => {
    const list: Array<{
      key: string;
      pluginId: string;
      popoverId: string;
      title: string;
      label: string;
      description?: string;
      icon?: string;
      pluginName: string;
    }> = [];
    if (!pluginRuntime) return list;
    for (const plugin of pluginRuntime.getPlugins()) {
      if (!plugin.enabled || !plugin.valid || plugin.circuitBroken) continue;
      for (const pop of plugin.ui?.actionPopovers || []) {
        if (!pluginRuntime.hasSlotRenderer(plugin.id, 'action_popover', pop.id)) continue;
        list.push({
          key: `${plugin.id}:${pop.id}`,
          pluginId: plugin.id,
          popoverId: pop.id,
          title: pop.title,
          label: pop.label || pop.title,
          description: pop.description,
          icon: pop.icon,
          pluginName: plugin.name,
        });
      }
    }
    return list;
  }, [pluginRuntime, pluginRuntimeVersion]);

  const directPopoverCount = !isMobile
    ? Math.min(2, popoverExtensions.length)
    : popoverExtensions.length === 1
      ? 1
      : 0;
  const morePopoverCount = popoverExtensions.length - directPopoverCount;
  const directPluginPopoverCount = !isMobile
    ? Math.min(2, pluginPopoverEntries.length)
    : pluginPopoverEntries.length === 1
      ? 1
      : 0;
  const morePluginPopoverCount = pluginPopoverEntries.length - directPluginPopoverCount;

  const closePluginPopoverState = useCallback(() => {
    setActivePluginPopoverKey(null);
    setPluginPopoverMenuOpen(false);
  }, []);

  const togglePopoverExtension = useCallback((extId: string) => {
    setSkillOpen(false);
    setTelemetryOpen(false);
    setDirectorMenuOpen(false);
    setPopoverMenuOpen(false);
    closePluginPopoverState();
    setMountedPopoverIds((prev) => (prev.includes(extId) ? prev : [...prev, extId]));
    setActivePopoverExtId((cur) => (cur === extId ? null : extId));
  }, [closePluginPopoverState]);

  const togglePluginPopover = useCallback((entryKey: string) => {
    setSkillOpen(false);
    setTelemetryOpen(false);
    setDirectorMenuOpen(false);
    setPopoverMenuOpen(false);
    setActivePopoverExtId(null);
    setPluginPopoverMenuOpen(false);
    setMountedPluginPopoverKeys((prev) => (prev.includes(entryKey) ? prev : [...prev, entryKey]));
    setActivePluginPopoverKey((cur) => (cur === entryKey ? null : entryKey));
  }, []);

  useEffect(() => {
    // 切存档时彻底卸载重置 action_popover 浮层状态
    setActivePopoverExtId(null);
    setMountedPopoverIds([]);
    setPopoverMenuOpen(false);
    setActivePluginPopoverKey(null);
    setMountedPluginPopoverKeys([]);
    setPluginPopoverMenuOpen(false);
  }, [saveId]);

  useEffect(() => {
    const validIds = new Set(popoverExtensions.map((e) => e.id));
    setMountedPopoverIds((prev) => prev.filter((id) => validIds.has(id)));
    setActivePopoverExtId((cur) => (cur && validIds.has(cur) ? cur : null));
  }, [popoverExtensions]);

  useEffect(() => {
    const validKeys = new Set(pluginPopoverEntries.map((e) => e.key));
    setMountedPluginPopoverKeys((prev) => prev.filter((key) => validKeys.has(key)));
    setActivePluginPopoverKey((cur) => (cur && validKeys.has(cur) ? cur : null));
    setPluginPopoverMenuOpen((open) => (open && pluginPopoverEntries.length > 0 ? open : false));
  }, [pluginPopoverEntries]);

  useEffect(() => {
    if (!draftSeed) return;
    textRef.current = draftSeed.text;
    noteRef.current = draftSeed.directorNote;
    setText(draftSeed.text);
    setDirectorNote(draftSeed.directorNote);
    setSelectedSkillId('');
    setSkillTarget('');
    setSkillOpen(false);
    setDirectorMenuOpen(false);
    setNoteOpen(Boolean(draftSeed.directorNote.trim()));
    // 仅在切档或版本加载切换种子时载入草稿
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftSeed?.saveId]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    const mobile = window.innerWidth < 768;
    const minHeight = mobile ? 36 : 46;
    const maxHeight = mobile ? 112 : 156;
    el.style.height = 'auto';
    const nextHeight = el.value.trim()
      ? Math.min(maxHeight, Math.max(minHeight, el.scrollHeight))
      : minHeight;
    el.style.height = `${nextHeight}px`;
  }, [text]);

  useEffect(() => {
    if (!noteOpen) return;
    const el = noteTextareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(112, Math.max(30, el.scrollHeight))}px`;
  }, [activeNote, noteOpen]);

  useEffect(() => {
    if (
      !skillOpen &&
      !telemetryOpen &&
      !directorMenuOpen &&
      !activePopoverExtId &&
      !popoverMenuOpen &&
      !activePluginPopoverKey &&
      !pluginPopoverMenuOpen
    ) {
      return;
    }
    const onPointerDown = (ev: MouseEvent) => {
      const target = ev.target as Node | null;
      if (target) {
        if (
          skillOpen &&
          (skillPopoverRef.current?.contains(target) || skillBtnRef.current?.contains(target))
        ) {
          return;
        }
        if (
          telemetryOpen &&
          (telemetryPopoverRef.current?.contains(target) || telemetryBtnRef.current?.contains(target))
        ) {
          return;
        }
        if (
          directorMenuOpen &&
          (directorPopoverRef.current?.contains(target) || directorBtnRef.current?.contains(target))
        ) {
          return;
        }
        if (
          (activePopoverExtId || popoverMenuOpen) &&
          (widgetPopoverHostRef.current?.contains(target) ||
            widgetPopoverBtnsRef.current?.contains(target) ||
            widgetPopoverMenuRef.current?.contains(target))
        ) {
          return;
        }
        if (
          (activePluginPopoverKey || pluginPopoverMenuOpen) &&
          (pluginPopoverHostRef.current?.contains(target) ||
            pluginPopoverBtnsRef.current?.contains(target) ||
            pluginPopoverMenuRef.current?.contains(target))
        ) {
          return;
        }
      }
      setSkillOpen(false);
      setTelemetryOpen(false);
      setDirectorMenuOpen(false);
      setActivePopoverExtId(null);
      setPopoverMenuOpen(false);
      setActivePluginPopoverKey(null);
      setPluginPopoverMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
    };
  }, [
    skillOpen,
    telemetryOpen,
    directorMenuOpen,
    activePopoverExtId,
    popoverMenuOpen,
    activePluginPopoverKey,
    pluginPopoverMenuOpen,
  ]);

  useEscapeKey(() => {
    setSkillOpen(false);
    setTelemetryOpen(false);
    setDirectorMenuOpen(false);
    setActivePopoverExtId(null);
    setPopoverMenuOpen(false);
    setActivePluginPopoverKey(null);
    setPluginPopoverMenuOpen(false);
    setNoteOpen(false);
  }, Boolean(
    skillOpen ||
      telemetryOpen ||
      directorMenuOpen ||
      activePopoverExtId ||
      popoverMenuOpen ||
      activePluginPopoverKey ||
      pluginPopoverMenuOpen ||
      noteOpen,
  ));

  useEffect(() => {
    if (!streaming) return;
    setTelemetryOpen(false);
    setDirectorMenuOpen(false);
    setPopoverMenuOpen(false);
    setPluginPopoverMenuOpen(false);
    const timer = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, [streaming]);

  const updateOptionsScrollState = useCallback(() => {
    const el = optionsStripRef.current;
    if (!el) {
      setCanScrollLeft(false);
      setCanScrollRight(false);
      return;
    }
    const maxScroll = Math.max(0, el.scrollWidth - el.clientWidth);
    setCanScrollLeft(el.scrollLeft > 4);
    setCanScrollRight(maxScroll - el.scrollLeft > 4);
  }, []);

  useEffect(() => {
    const el = optionsStripRef.current;
    if (!el || streaming || aftermathPending || options.length === 0 || !showActionOptions) {
      setCanScrollLeft(false);
      setCanScrollRight(false);
      return;
    }
    updateOptionsScrollState();
    const onWheel = (ev: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth + 2) return;
      if (Math.abs(ev.deltaY) >= Math.abs(ev.deltaX) && ev.deltaY !== 0) {
        ev.preventDefault();
        el.scrollLeft += ev.deltaY;
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('scroll', updateOptionsScrollState, { passive: true });
    window.addEventListener('resize', updateOptionsScrollState);
    const raf = window.requestAnimationFrame(updateOptionsScrollState);
    return () => {
      window.cancelAnimationFrame(raf);
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('scroll', updateOptionsScrollState);
      window.removeEventListener('resize', updateOptionsScrollState);
    };
  }, [options, streaming, aftermathPending, showActionOptions, updateOptionsScrollState]);

  useEffect(() => {
    if (!externalDraft) return;
    let nextNote = noteRef.current;
    if (externalDraft.forceReplace) {
      const nextText = externalDraft.text ?? '';
      nextNote = externalDraft.directorNote ?? '';
      textRef.current = nextText;
      noteRef.current = nextNote;
      setText(nextText);
      setDirectorNote(nextNote);
      if (externalDraft.directorNote !== undefined && nextNote.trim()) setNotePinned(false);
      setNoteOpen(externalDraft.openNote !== undefined ? externalDraft.openNote : Boolean(nextNote.trim()));
      if (externalDraft.clearTransient) {
        setSuppressSpark(false);
        setManualSpark(null);
        setEndActiveSpark(false);
        setSparkCandidates([]);
      }
    } else {
      if (externalDraft.directorNote !== undefined) {
        const incoming = externalDraft.directorNote.trim();
        const current = noteRef.current.trim();
        if (!incoming) {
          nextNote = current;
        } else if (!current || current.includes(incoming)) {
          nextNote = current || incoming;
        } else if (externalDraft.appendDirectorNote === false) {
          nextNote = incoming;
        } else {
          nextNote = `${current}\n${incoming}`;
        }
        noteRef.current = nextNote;
        setDirectorNote(nextNote);
        setNotePinned(false);
        if (externalDraft.openNote !== false) setNoteOpen(true);
      }
      if (externalDraft.text !== undefined) {
        if (externalDraft.appendText) {
          const incoming = externalDraft.text.trim();
          if (incoming) {
            const currentText = textRef.current.trim();
            const nextText = !currentText
              ? externalDraft.text
              : currentText.includes(incoming)
                ? textRef.current
                : `${textRef.current.replace(/\s+$/, '')}\n${externalDraft.text}`;
            if (nextText !== textRef.current) {
              textRef.current = nextText;
              setText(nextText);
              onDraftChange?.({ text: nextText, directorNote: nextNote });
            }
          }
        } else if (!externalDraft.onlyIfEmpty || !textRef.current.trim()) {
          textRef.current = externalDraft.text;
          setText(externalDraft.text);
          onDraftChange?.({ text: externalDraft.text, directorNote: nextNote });
        }
      } else if (externalDraft.directorNote !== undefined) {
        onDraftChange?.({ text: textRef.current, directorNote: nextNote });
      }
    }
    if (externalDraft.skillId !== undefined) setSelectedSkillId(externalDraft.skillId);
    if (externalDraft.skillTarget !== undefined) setSkillTarget(externalDraft.skillTarget);
    if (externalDraft.openSkillTray) setSkillOpen(true);
    if (externalDraft.toast) {
      setBridgeToast(externalDraft.toast);
      const t = window.setTimeout(() => {
        setBridgeToast((cur) => (cur === externalDraft.toast ? null : cur));
      }, 2800);
      setTimeout(() => textareaRef.current?.focus(), 30);
      return () => window.clearTimeout(t);
    }
    if (!externalDraft.forceReplace || (externalDraft.text && externalDraft.text.trim())) {
      setTimeout(() => textareaRef.current?.focus(), 30);
    }
    return undefined;
  }, [externalDraft]);

  const skills = worldPackMeta.explicitSkills || [];
  const activeSkill = skills.find((s) => s.id === selectedSkillId) || null;
  const activeNames = Object.entries(state.characters)
    .filter(([, c]) => c.status === '活跃')
    .map(([n]) => n);
  const customPlaceholder = worldPackMeta.narrativeGuidance.actionPlaceholder;
  const placeholderText = resyncing
    ? '正在重抽场记，请稍候…'
    : customPlaceholder
      ? customPlaceholder
          .replace(/（[^（）]*(?:Ctrl\s*\+\s*Enter|点击上方胶囊)[^（）]*）/gi, '')
          .trim()
      : `写下${state.protagonist.name}的下一步动作、对话或决定……`;

  const canAffordSkill = (skillId: string): boolean => {
    const sk = skills.find((s) => s.id === skillId);
    if (!sk) return false;
    return Number(state.protagonist.meters[sk.costMeterKey] ?? 0) >= sk.cost;
  };

  const getMeterLabel = (key: string): string => {
    return worldPackMeta.meters.find((m) => m.key === key)?.label || key;
  };

  const handleSend = async (overrideText?: string) => {
    const finalText = (overrideText ?? text).trim();
    if (!finalText || streaming || resyncing || aftermathPending) {
      if (finalText && aftermathPending) {
        setBridgeToast(aftermathUncertain ? '暂时无法确认后台进度，请先重新检查' : '后台场记正在结算，请稍候');
      }
      return;
    }

    const extensionContexts: ActionExtensionContextItem[] = [];
    const extensionBadges: ActionExtensionBadge[] = [];
    const stagedStateEvents: DomainEventPayload[] = [];
    const pluginStateOps: ActionPluginStateOp[] = [];
    for (const slot of stagedPayloads) {
      const slotSource: ExtensionSource = slot.source || 'worldpack_widget';
      if (slot.extensionContext) {
        extensionContexts.push(
          slotSource === 'application_plugin'
            ? { ...slot.extensionContext, source: slot.extensionContext.source || 'application_plugin' }
            : slot.extensionContext,
        );
      }
      if (slot.extensionBadge && extensionBadges.length < 6) {
        extensionBadges.push(
          slotSource === 'application_plugin'
            ? { ...slot.extensionBadge, source: slot.extensionBadge.source || 'application_plugin' }
            : slot.extensionBadge,
        );
      }
      if (slotSource === 'worldpack_widget' && slot.stagedStateEvents?.length) {
        for (const ev of slot.stagedStateEvents) {
          if (stagedStateEvents.length < 20) stagedStateEvents.push(ev);
        }
      }
      if (slotSource === 'application_plugin' && slot.pluginStateOps?.length) {
        for (const op of slot.pluginStateOps) {
          if (pluginStateOps.length < 20) {
            pluginStateOps.push({
              ...op,
              pluginId: op.pluginId || slot.extensionId,
            });
          }
        }
      }
    }

    const intent: ActionIntent = {
      text: finalText,
      directorMode,
      directorNote: directorNote.trim() || undefined,
      pinnedDirectorNote: pinnedNote.trim() || '',
      directorIntensity,
      suppressSpark,
      manualSpark: manualSpark || undefined,
      endActiveSpark,
      explicitSkill:
        activeSkill && canAffordSkill(activeSkill.id)
          ? {
              skillId: activeSkill.id,
              targetName: activeSkill.requiresTarget ? skillTarget.trim() || undefined : undefined,
            }
          : undefined,
      ...(extensionContexts.length > 0 ? { extensionContexts } : {}),
      ...(extensionBadges.length > 0 ? { extensionBadges } : {}),
      ...(stagedStateEvents.length > 0 ? { stagedStateEvents } : {}),
      ...(pluginStateOps.length > 0 ? { pluginStateOps } : {}),
    };
    setSkillOpen(false);
    setTelemetryOpen(false);
    setDirectorMenuOpen(false);
    setActivePopoverExtId(null);
    setPopoverMenuOpen(false);
    setActivePluginPopoverKey(null);
    setPluginPopoverMenuOpen(false);
    // 流式推演期间冻结草稿与暂存槽；仅在 prose_done 确认新回合落盘后统一清空（报错/中止无损恢复）
    await onSubmit(intent);
  };
  void onDraftClear;

  const hasActiveNoteDraft = Boolean(activeNote.trim());
  const hasNoteDraft = Boolean(directorNote.trim() || pinnedNote.trim());
  const notePreview = (activeNote || directorNote).trim().replace(/\s+/g, ' ').slice(0, 10);
  const elapsedMs = streaming && streamingStartedAt ? Math.max(0, now - streamingStartedAt) : 0;
  const telemetry = buildTelemetryMetrics({
    latestTurn,
    streaming,
    elapsedMs,
    liveContext,
    liveUsage,
  });
  const telemetryTooltip = [
    telemetry.layerSummary && telemetry.layerSummary.totalEstTokens > 0
      ? `上下文估算用量 ${formatTokens(telemetry.layerSummary.totalEstTokens)}`
      : '',
    telemetry.totalTokens > 0 ? `实际用量 ${formatTokens(telemetry.totalTokens)}` : '',
    telemetry.cacheHitPct !== null && telemetry.cacheHitPct > 0
      ? `缓存 ${telemetry.cacheHitPct}%`
      : '',
    telemetry.totalTurnMs !== undefined ? `总 ${formatTelemetryMs(telemetry.totalTurnMs)}` : '',
  ]
    .filter(Boolean)
    .join(' · ');

  const activeDirectorMode = DIRECTOR_MODES.find((m) => m.key === directorMode) || DIRECTOR_MODES[0];
  const ActiveModeIcon = activeDirectorMode.icon;

  return (
    <div
      className="df-action-dock shrink-0 px-3 pb-2 pt-1.5 sm:px-6 sm:pb-3.5 sm:pt-2"
      style={
        isMobile && !mobileBottomNavVisible
          ? { paddingBottom: 'max(10px, env(safe-area-inset-bottom))' }
          : undefined
      }
    >
      <div className="mx-auto max-w-[740px] space-y-2">
        {streaming && (
          <div
            className="flex items-center justify-between gap-2 rounded-xl px-3.5 py-2 text-xs"
            style={{
              background: 'var(--accent-primary-soft)',
              color: 'var(--accent-primary)',
            }}
          >
            <div className="flex min-w-0 items-center gap-2">
              <span
                className="inline-block h-2 w-2 shrink-0 animate-pulse rounded-full"
                style={{ background: 'var(--accent-primary)' }}
              />
              <span className="truncate font-medium leading-none">
                {stageMessage || '推演生成中…'}
              </span>
              <span className="df-tabular shrink-0 font-mono text-[10.5px] opacity-80">
                {formatTelemetryMs(elapsedMs)}
                {telemetry.layerSummary && telemetry.layerSummary.totalEstTokens > 0
                  ? ` · 估算 ${formatTokens(telemetry.layerSummary.totalEstTokens)}`
                  : ''}
                {streamingChars > 0 ? ` · 落墨 ${streamingChars.toLocaleString()} 字` : ''}
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              {onInspectLive && (
                <button
                  type="button"
                  onClick={onInspectLive}
                  className="df-btn h-6 gap-1 px-2 text-[11px]"
                  style={{ color: 'var(--accent-primary)' }}
                  title="查看实时处理流程、改写与组装后提示词"
                >
                  <Eye className="h-3 w-3" />
                  <span>实时详情</span>
                </button>
              )}
              {onAbort && (
                <button
                  type="button"
                  onClick={onAbort}
                  className="df-btn h-6 gap-1 px-2 text-[11px]"
                  style={{ color: 'var(--accent-danger)' }}
                  title="中止本回合推演"
                >
                  <Square className="h-2.5 w-2.5 fill-current" />
                  <span>中止</span>
                </button>
              )}
            </div>
          </div>
        )}

        {/* 后台场记结算中：隐藏过时旧行动建议，展示轻盈占位条，同时允许继续在下方起草 */}
        {!streaming && aftermathPending && (
          <div
            className="df-fade-in flex items-center justify-between gap-2 rounded-xl border px-3 py-1.5 text-[11.5px]"
            data-aftermath-banner="true"
            style={{
              background: 'var(--accent-secondary-soft)',
              borderColor: 'color-mix(in srgb, var(--accent-secondary) 28%, transparent)',
              color: 'var(--accent-secondary)',
            }}
          >
            <span className="flex min-w-0 items-center gap-2">
              {aftermathUncertain
                ? <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                : <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />}
              <span className="truncate font-medium">
                {aftermathUncertain
                  ? '暂时无法确认进度'
                  : `正在整理本回合状态（${aftermathStage || '处理中'} · ${aftermathElapsedSec}s）`}
              </span>
            </span>
            {aftermathUncertain ? (
              <button type="button" onClick={onRecheckAftermath} className="shrink-0 text-[10.5px] font-medium underline underline-offset-2">
                重新检查
              </button>
            ) : (
              <span className="hidden shrink-0 text-[10.5px] opacity-80 sm:inline">可先起草下回合行动</span>
            )}
          </div>
        )}

        {/* 建议行动选项：去壳单层轻芯片、固定单行横滑（滚轮可横滚）、可折叠 */}
        {!streaming && !aftermathPending && options.length > 0 && showActionOptions && (
          <div className="relative flex items-center">
            {canScrollLeft && (
              <button
                type="button"
                onClick={() => optionsStripRef.current?.scrollBy({ left: -200, behavior: 'smooth' })}
                className="absolute left-0 z-10 inline-flex h-7 w-6 items-center justify-center rounded-l-lg transition-opacity"
                style={{
                  background: immersiveActive
                    ? 'color-mix(in srgb, var(--bg-page) 68%, transparent)'
                    : 'linear-gradient(to right, var(--bg-app) 55%, transparent)',
                  color: 'var(--text-muted)',
                  backdropFilter: immersiveActive ? 'blur(8px)' : undefined,
                }}
                title="向左滚动建议"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
            )}
            <div
              ref={optionsStripRef}
              className="df-hscroll flex w-full flex-nowrap items-center gap-1.5 py-0.5"
            >
              {options.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setText(opt.actionText);
                    onDraftChange?.({ text: opt.actionText, directorNote });
                    setTimeout(() => textareaRef.current?.focus(), 20);
                  }}
                  onDoubleClick={() => { if (!isMobile) handleSend(opt.actionText); }}
                  className="df-action-chip inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border px-2.5 text-[11.5px] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-elevated)]"
                  style={{
                    background: 'var(--bg-page)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-main)',
                  }}
                  title={`${opt.actionText}\n（单击填入微调${isMobile ? '' : '，双击直接发送'}）`}
                >
                  <span
                    className="text-[10.5px] font-medium leading-none"
                    style={{ color: 'var(--accent-primary)' }}
                  >
                    {opt.dimension}
                  </span>
                  <span className="leading-none opacity-35">·</span>
                  <span className="leading-none">{opt.label}</span>
                  {opt.hint && (
                    <span
                      className="max-w-[7rem] truncate text-[10px] leading-none opacity-55 sm:max-w-[10rem]"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      {opt.hint}
                    </span>
                  )}
                </button>
              ))}
            </div>
            {canScrollRight && (
              <button
                type="button"
                onClick={() => optionsStripRef.current?.scrollBy({ left: 200, behavior: 'smooth' })}
                className="absolute right-0 z-10 inline-flex h-7 w-6 items-center justify-center rounded-r-lg transition-opacity"
                style={{
                  background: immersiveActive
                    ? 'color-mix(in srgb, var(--bg-page) 68%, transparent)'
                    : 'linear-gradient(to left, var(--bg-app) 55%, transparent)',
                  color: 'var(--text-muted)',
                  backdropFilter: immersiveActive ? 'blur(8px)' : undefined,
                }}
                title="向右滚动建议"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        )}

        {/* 作品微件本回合暂存胶囊（按微件分槽可见可删，推演期间冻结，prose_done 统一清空） */}
        {stagedPayloads.length > 0 && (
          <div
            className="df-fade-in flex flex-wrap items-center gap-1.5 px-0.5"
            data-staged-payloads="true"
          >
            {stagedPayloads.map((slot) => {
              const slotSource: ExtensionSource = slot.source || 'worldpack_widget';
              const slotKey = stagedPayloadSlotKey(slot);
              const evCount = slot.stagedStateEvents?.length ?? 0;
              const pluginOpCount = slot.pluginStateOps?.length ?? 0;
              const badgeTone = slot.extensionBadge?.tone;
              const toneStyle =
                badgeTone === 'success'
                  ? {
                      background: 'var(--accent-secondary-soft)',
                      borderColor: 'var(--accent-secondary)',
                      color: 'var(--accent-secondary)',
                    }
                  : badgeTone === 'warn'
                    ? {
                        background: 'rgba(245, 158, 11, 0.14)',
                        borderColor: '#d97706',
                        color: '#d97706',
                      }
                    : badgeTone === 'danger'
                      ? {
                          background: 'var(--accent-danger-soft)',
                          borderColor: 'var(--accent-danger)',
                          color: 'var(--accent-danger)',
                        }
                      : {
                          background: 'var(--accent-primary-soft)',
                          borderColor: 'var(--border-strong)',
                          color: 'var(--accent-primary)',
                        };
              const labelText = slot.extensionBadge?.text || slot.extensionTitle;
              const hiddenBadge = Boolean(slot.extensionBadge?.spoiler && !revealedBadgeIds.has(slotKey));
              const detailParts: string[] = [];
              if (slotSource === 'application_plugin') {
                detailParts.push('应用插件');
              }
              if (slot.extensionContext) detailParts.push('附上下文');
              if (evCount > 0) detailParts.push(`${evCount} 项状态`);
              if (pluginOpCount > 0) detailParts.push(`${pluginOpCount} 项插件操作`);
              return (
                <span
                  key={slotKey}
                  data-staged-payload={slotKey}
                  data-staged-source={slotSource}
                  className="inline-flex h-6 max-w-full items-center gap-1.5 rounded-lg border px-2 text-[11px] font-medium"
                  style={toneStyle}
                  title={hiddenBadge ? '点击揭晓盲盒附注' : slot.extensionContext?.content || `${slot.extensionTitle} 已暂存本回合内容`}
                >
                  <Puzzle className="h-3 w-3 shrink-0" />
                  <button
                    type="button"
                    disabled={!slot.extensionBadge?.spoiler}
                    onClick={() => {
                      if (!slot.extensionBadge?.spoiler) return;
                      setRevealedBadgeIds((prev) => new Set(prev).add(slotKey));
                    }}
                    className="max-w-[200px] truncate text-left leading-none disabled:cursor-default"
                  >
                    {hiddenBadge ? '盲盒附注 · 点击揭晓' : labelText}
                  </button>
                  {detailParts.length > 0 && (
                    <span className="shrink-0 text-[10px] opacity-80 leading-none">
                      · {detailParts.join(' / ')}
                    </span>
                  )}
                  {onRemoveStagedPayload && (
                    <button
                      type="button"
                      disabled={streaming || resyncing}
                      onClick={() => onRemoveStagedPayload(slotKey)}
                      className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded opacity-75 transition-opacity hover:opacity-100 disabled:opacity-35"
                      title={`移除「${slot.extensionTitle}」本回合暂存`}
                      aria-label={`移除 ${slot.extensionTitle} 暂存`}
                    >
                      <X className="h-3 w-3" />
                    </button>
                  )}
                </span>
              );
            })}
          </div>
        )}

        {/* 微件回执轻提示 */}
        {bridgeToast && !streaming && (
          <div
            className="df-fade-in flex items-center justify-between gap-2 rounded-xl px-3.5 py-2 text-[11.5px]"
            style={{
              background: 'var(--accent-secondary-soft)',
              color: 'var(--accent-secondary)',
            }}
          >
            <span className="inline-flex items-center gap-1.5">
              <Sparkles className="h-3.5 w-3.5 shrink-0" />
              <span>{bridgeToast}</span>
            </span>
            <button
              type="button"
              onClick={() => setBridgeToast(null)}
              className="inline-flex h-5 w-5 items-center justify-center rounded opacity-75 hover:opacity-100"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        )}

        {/* 统一集成输入卡片（技能锁定条 + 内嵌导演纸条 + 主输入 + 工具行合一） */}
        <div
          className="df-action-card relative rounded-2xl border transition-all duration-150"
          style={{
            background: 'var(--bg-page)',
            borderColor: activeSkill
              ? 'var(--accent-secondary)'
              : focused
                ? 'var(--border-strong)'
                : 'var(--border-subtle)',
            boxShadow: focused ? '0 0 0 3px var(--accent-primary-soft)' : 'var(--page-shadow)',
          }}
        >
          {/* 显式技能挂载状态条（Card 一体化顶部微条） */}
          {activeSkill && (
            <div
              className="df-fade-in flex items-center justify-between gap-2 border-b px-3 py-1.5 text-[11.5px]"
              style={{
                borderColor: 'var(--border-subtle)',
                background: 'var(--accent-secondary-soft)',
                color: 'var(--accent-secondary)',
                borderTopLeftRadius: 'inherit',
                borderTopRightRadius: 'inherit',
              }}
            >
              <span className="flex min-w-0 items-center gap-1.5 font-medium">
                <Sparkles className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">
                  已锁定【{activeSkill.label}】
                  {activeSkill.requiresTarget && skillTarget.trim() ? ` · 目标：${skillTarget.trim()}` : ''}
                </span>
                <span
                  className="df-tabular df-pill h-4.5 shrink-0 px-1.5 font-mono text-[10px]"
                  style={{ background: 'var(--bg-page)', color: 'var(--accent-secondary)' }}
                >
                  -{activeSkill.cost} {getMeterLabel(activeSkill.costMeterKey)}
                </span>
              </span>
              <span className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => setSkillOpen(true)}
                  className="df-btn-ghost h-6 px-2 text-[10.5px]"
                  style={{ color: 'var(--accent-secondary)' }}
                >
                  调整
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedSkillId('');
                    setSkillTarget('');
                  }}
                  className="df-btn-ghost h-6 w-6 p-0"
                  style={{ color: 'var(--accent-secondary)' }}
                  title="取消锁定该技能"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </span>
            </div>
          )}

          {/* 幕后导演台（卡片顶部内嵌双分区抽屉，平时自动推进，按需手动控场） */}
          {noteOpen && (
            <div
              className="df-fade-in max-h-[48vh] overflow-y-auto border-b px-3.5 py-3 sm:max-h-[54vh] sm:px-4 sm:py-3.5"
              style={{
                borderColor: 'var(--border-subtle)',
                background: 'var(--prose-bg-accent)',
                borderTopLeftRadius: activeSkill ? 0 : 'inherit',
                borderTopRightRadius: activeSkill ? 0 : 'inherit',
              }}
            >
              <div className="flex flex-col gap-3">
                {/* 顶栏 */}
                <div className="flex items-center justify-between gap-2 text-[11.5px]">
                  <span className="inline-flex min-w-0 items-center gap-1.5 font-semibold" style={{ color: 'var(--accent-primary)' }}>
                    <StickyNote className="h-3.5 w-3.5 shrink-0" />
                    <span className="shrink-0">导演纸条</span>
                    <span className="truncate text-[11px] font-normal" style={{ color: 'var(--text-muted)' }}>
                      · 悄悄递给剧情导演的要求，不直接进正文对话
                    </span>
                  </span>
                  <span className="flex shrink-0 items-center gap-1">
                    <span
                      className="df-tabular px-1 text-[10.5px]"
                      style={{ color: activeNote.length > DIRECTOR_NOTE_MAX_CHARS ? 'var(--accent-danger)' : 'var(--text-muted)' }}
                      title={`单回合纸条最多 ${DIRECTOR_NOTE_MAX_CHARS} 字`}
                    >
                      {activeNote.length}/{DIRECTOR_NOTE_MAX_CHARS}
                    </span>
                    {hasActiveNoteDraft && (
                      <button
                        type="button"
                        onClick={() => {
                          updateActiveNote('');
                        }}
                        className="df-btn-ghost h-6 px-2 text-[11px]"
                        style={{ color: 'var(--text-muted)' }}
                      >
                        清空
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setNoteOpen(false)}
                      className="df-btn-ghost h-6 px-2 text-[11px]"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      收起
                    </button>
                  </span>
                </div>

                {/* 第一屏：核心导演纸条区（置顶） */}
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span
                      className="inline-flex rounded-lg p-0.5"
                      style={{ background: 'var(--bg-elevated)' }}
                    >
                      <button
                        type="button"
                        onClick={() => setNotePinned(false)}
                        className="inline-flex h-6 items-center gap-1.5 rounded-md px-2.5 text-[11px] font-medium transition-all"
                        style={{
                          background: !notePinned ? 'var(--bg-page)' : 'transparent',
                          color: !notePinned ? 'var(--accent-primary)' : 'var(--text-muted)',
                          boxShadow: !notePinned ? '0 1px 2px rgba(0, 0, 0, 0.08)' : undefined,
                        }}
                      >
                        <span>仅本回合生效</span>
                        {notePinned && Boolean(directorNote.trim()) && (
                          <span className="h-1.5 w-1.5 rounded-full" style={{ background: 'var(--accent-primary)' }} title="当前有单回合草稿" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => setNotePinned(true)}
                        className="inline-flex h-6 items-center gap-1.5 rounded-md px-2.5 text-[11px] font-medium transition-all"
                        style={{
                          background: notePinned ? 'var(--bg-page)' : 'transparent',
                          color: notePinned ? 'var(--accent-primary)' : 'var(--text-muted)',
                          boxShadow: notePinned ? '0 1px 2px rgba(0, 0, 0, 0.08)' : undefined,
                        }}
                      >
                        <Pin className="h-3 w-3 shrink-0" />
                        <span>常驻每回合生效</span>
                        {!notePinned && Boolean(pinnedNote.trim()) && (
                          <span className="h-1.5 w-1.5 rounded-full" style={{ background: 'var(--accent-primary)' }} title="已保存常驻纸条" />
                        )}
                      </button>
                    </span>

                    <button
                      type="button"
                      onClick={() => setEditingChips((v) => !v)}
                      className="df-btn-ghost h-6 gap-1 px-2 text-[11px]"
                      style={{ color: editingChips ? 'var(--accent-primary)' : 'var(--text-muted)' }}
                    >
                      <Pencil className="h-3 w-3 shrink-0" />
                      <span>{editingChips ? '完成编辑' : '自定义短语'}</span>
                    </button>
                  </div>

                  <div
                    className="rounded-xl border px-3 py-2 transition-colors"
                    style={{
                      background: 'var(--bg-page)',
                      borderColor: noteFocused ? 'var(--accent-primary)' : 'var(--border-subtle)',
                    }}
                  >
                    <textarea
                      ref={noteTextareaRef}
                      value={activeNote}
                      onFocus={() => setNoteFocused(true)}
                      onBlur={() => setNoteFocused(false)}
                      onChange={(e) => updateActiveNote(e.target.value)}
                      maxLength={DIRECTOR_NOTE_MAX_CHARS}
                      rows={2}
                      placeholder={
                        notePinned
                          ? '输入常驻每回合生效的导演纸条（与单回合纸条独立保存，发出后每回合自动生效）……'
                          : (worldPackMeta.narrativeGuidance.oocPlaceholder || '（可选）输入仅本回合生效的节奏、伏笔或互动指引……')
                      }
                      className="w-full resize-none bg-transparent text-[12.5px] leading-relaxed outline-none"
                      style={{ color: 'var(--text-main)', minHeight: 46 }}
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5" data-director-note-chips="true">
                    <span className="mr-0.5 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                      常用短语
                    </span>
                    {quickChips.map((chip) => {
                      const active = activeNote.includes(chip.snippet);
                      return (
                        <button
                          key={chip.id}
                          type="button"
                          data-director-note-chip={chip.id}
                          onClick={() => {
                            const cur = activeNote.trim();
                            if (cur.includes(chip.snippet)) {
                              noteTextareaRef.current?.focus();
                              return;
                            }
                            const next = cur ? `${cur}\n${chip.snippet}` : chip.snippet;
                            updateActiveNote(next);
                            setTimeout(() => noteTextareaRef.current?.focus(), 10);
                          }}
                          className="inline-flex h-6 items-center rounded-lg border px-2.5 text-[11px] font-medium transition-colors hover:border-[var(--accent-primary)] hover:text-[var(--accent-primary)]"
                          style={{
                            background: active ? 'var(--accent-primary-soft)' : 'var(--bg-page)',
                            borderColor: active ? 'var(--accent-primary)' : 'var(--border-subtle)',
                            color: active ? 'var(--accent-primary)' : 'var(--text-secondary)',
                          }}
                          title={`追加${notePinned ? '常驻' : '单回合'}纸条：${chip.snippet}`}
                        >
                          + {chip.label}
                        </button>
                      );
                    })}
                  </div>

                  {editingChips && (
                    <div
                      className="space-y-2 rounded-xl border p-2.5"
                      style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-page)' }}
                      data-director-chip-editor="true"
                    >
                      {quickChips.map((chip) => (
                        <div key={chip.id} className="flex items-center gap-1.5">
                          <input
                            value={chip.label}
                            onChange={(e) => updateQuickChips(quickChips.map((item) => item.id === chip.id ? { ...item, label: e.target.value } : item))}
                            maxLength={QUICK_CHIP_LABEL_MAX_CHARS}
                            className="df-input h-7 w-24 px-2 text-[11px] sm:w-28"
                            placeholder="短语名"
                          />
                          <input
                            value={chip.snippet}
                            onChange={(e) => updateQuickChips(quickChips.map((item) => item.id === chip.id ? { ...item, snippet: e.target.value } : item))}
                            maxLength={QUICK_CHIP_SNIPPET_MAX_CHARS}
                            className="df-input h-7 min-w-0 flex-1 px-2 text-[11px]"
                            placeholder="点击短语后填入的导演纸条文本"
                          />
                          <button
                            type="button"
                            onClick={() => updateQuickChips(quickChips.filter((item) => item.id !== chip.id))}
                            className="df-btn-ghost h-7 w-7 shrink-0 p-0"
                            title="删除短语"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ))}
                      <div className="flex items-center justify-between pt-0.5">
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={quickChips.length >= 16}
                            onClick={() => updateQuickChips([...quickChips, { id: `chip_${Date.now().toString(36)}`, label: '新短语', snippet: '新的导演纸条指引' }])}
                            className="df-btn h-6 px-2.5 text-[11px] disabled:opacity-40"
                          >
                            + 添加短语
                          </button>
                          <button
                            type="button"
                            onClick={() => updateQuickChips(DEFAULT_DIRECTOR_QUICK_CHIPS.map((chip) => ({ ...chip })))}
                            className="df-btn-ghost h-6 px-2 text-[11px]"
                          >
                            恢复默认
                          </button>
                        </div>
                        <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                          {quickChips.length}/16
                        </span>
                      </div>
                      {quickChips.some((chip) => !chip.label.trim() || !chip.snippet.trim()) && (
                        <div className="text-[10.5px]" style={{ color: 'var(--accent-danger)' }}>
                          短语名称与内容不能为空；空内容不会生效，请补全或删除空行。
                        </div>
                      )}
                      <div className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                        短语名最多 {QUICK_CHIP_LABEL_MAX_CHARS} 字，内容最多 {QUICK_CHIP_SNIPPET_MAX_CHARS} 字。
                      </div>
                    </div>
                  )}
                </div>

                {/* 第二屏：默认折叠的「自动加戏与节奏控制」折叠条 */}
                <div className="space-y-2">
                  <button
                    type="button"
                    aria-expanded={sparkControlOpen}
                    onClick={() => setSparkControlOpen((value) => !value)}
                    className="flex w-full flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left transition-colors hover:bg-[var(--bg-hover)]"
                    style={{
                      borderColor: 'var(--border-subtle)',
                      background: 'var(--bg-page)',
                      color: 'var(--text-secondary)',
                    }}
                  >
                    <span className="text-[11.5px] font-medium">自动加戏与节奏控制</span>
                    <span className="flex flex-wrap items-center gap-1.5">
                      {manualSpark && (
                        <span
                          className="df-badge h-5 px-1.5 text-[10px]"
                          style={{ background: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' }}
                        >
                          {manualSpark.blind ? '已设盲盒变故' : '已设本回合变故'}
                        </span>
                      )}
                      {directorPacing?.phase === 'occupied' && (
                        <span
                          className="df-badge h-5 px-1.5 text-[10px]"
                          style={{ background: 'var(--accent-secondary-soft)', color: 'var(--accent-secondary)' }}
                        >
                          正在推进剧情线
                        </span>
                      )}
                      {directorPacing?.phase === 'breathe' && (
                        <span
                          className="df-badge h-5 px-1.5 text-[10px]"
                          style={{ background: 'var(--bg-elevated)', color: 'var(--text-muted)' }}
                        >
                          消化余波中
                        </span>
                      )}
                      {directorIntensity === 'off' && (
                        <span
                          className="df-badge h-5 px-1.5 text-[10px]"
                          style={{ background: 'var(--bg-elevated)', color: 'var(--text-muted)' }}
                        >
                          不加戏
                        </span>
                      )}
                      {directorIntensity === 'dramatic' && (
                        <span
                          className="df-badge h-5 px-1.5 text-[10px]"
                          style={{ background: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' }}
                        >
                          紧凑多戏
                        </span>
                      )}
                      <ChevronDown
                        className={`h-3.5 w-3.5 shrink-0 transition-transform ${sparkControlOpen ? 'rotate-180' : ''}`}
                        style={{ color: 'var(--text-muted)' }}
                      />
                    </span>
                  </button>
                  {sparkControlOpen && (
                  <div
                    className="space-y-2.5 rounded-xl border px-3 py-2.5"
                    style={{
                      borderColor: 'var(--border-subtle)',
                      background: 'var(--bg-page)',
                    }}
                  >
                  <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2" data-director-control-row="true">
                    <div className="flex items-center gap-2">
                      <span className="text-[11.5px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                        自动加戏频率
                      </span>
                      <span
                        className="inline-flex rounded-lg p-0.5"
                        style={{ background: 'var(--bg-elevated)' }}
                      >
                        {([
                          ['off', '不加戏', '关闭后台自动加戏，仅按玩家行动自然推演'],
                          ['balanced', '自然', '默认自动推进节奏，不写纸条也会生效'],
                          ['dramatic', '紧凑多戏', '更高频地自动触发伏笔与局势冲突'],
                        ] as const).map(([value, label, tip]) => {
                          const active = directorIntensity === value;
                          return (
                            <button
                              key={value}
                              type="button"
                              title={tip}
                              onClick={() => updateDirectorIntensity(value)}
                              className="h-6 rounded-md px-2.5 text-[11px] font-medium transition-all"
                              style={{
                                background: active ? 'var(--bg-page)' : 'transparent',
                                color: active ? 'var(--accent-primary)' : 'var(--text-muted)',
                                boxShadow: active ? '0 1px 2px rgba(0, 0, 0, 0.08)' : undefined,
                              }}
                            >
                              {label}
                            </button>
                          );
                        })}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setSuppressSpark((value) => !value)}
                        className="inline-flex h-7 items-center gap-1 rounded-lg border px-2.5 text-[11px] font-medium transition-colors"
                        style={{
                          background: suppressSpark ? 'var(--accent-primary-soft)' : 'transparent',
                          borderColor: suppressSpark ? 'var(--accent-primary)' : 'var(--border-subtle)',
                          color: suppressSpark ? 'var(--accent-primary)' : 'var(--text-secondary)',
                        }}
                        title="本回合不让后台自动插入新事件，把舞台全留给你的动作"
                      >
                        {suppressSpark && <Check className="h-3 w-3 shrink-0" />}
                        <span>本回合不插入意外</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleGenerateSparks()}
                        disabled={streaming || aftermathPending || generatingSparks}
                        className="inline-flex h-7 items-center gap-1.5 rounded-lg border px-2.5 text-[11px] font-medium transition-colors disabled:opacity-40"
                        style={{
                          background: 'var(--accent-primary-soft)',
                          borderColor: 'color-mix(in srgb, var(--accent-primary) 35%, transparent)',
                          color: 'var(--accent-primary)',
                        }}
                        title="临时想加个变故？根据当前局势即时构思 3 条可选转折或盲盒变故"
                      >
                        {generatingSparks ? (
                          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                        ) : (
                          <Dices className="h-3.5 w-3.5 shrink-0" />
                        )}
                        <span>{generatingSparks ? '构思中…' : '临时加个变故'}</span>
                      </button>
                    </div>
                  </div>

                  {((directorPacing?.phase === 'occupied' || directorPacing?.phase === 'breathe') || manualSpark || sparkCandidates.length > 0) && (
                    <div className="space-y-2 border-t pt-2.5" style={{ borderColor: 'var(--border-subtle)' }}>
                      {(directorPacing?.phase === 'occupied' || directorPacing?.phase === 'breathe') && (
                        <div
                          className="flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-[11px]"
                          style={{
                            background: endActiveSpark ? 'var(--accent-danger-soft)' : 'var(--accent-secondary-soft)',
                            color: endActiveSpark ? 'var(--accent-danger)' : 'var(--accent-secondary)',
                          }}
                        >
                          <span className="min-w-0 truncate font-medium">
                            {directorPacing.phase === 'breathe'
                              ? '消化余波中（本回合不塞新意外）'
                              : `正在推进剧情线「${directorPacing.activeSpark?.title || '当前剧情线'}」（还剩 ${directorPacing.activeSpark?.turnsLeft ?? 0} 回）`}
                          </span>
                          <button
                            type="button"
                            onClick={() => setEndActiveSpark((value) => !value)}
                            className="shrink-0 rounded-md px-2 py-0.5 text-[10.5px] font-medium transition-opacity hover:opacity-80"
                            style={{ background: 'var(--bg-page)', color: endActiveSpark ? 'var(--accent-danger)' : 'var(--accent-secondary)' }}
                            title="点击切换是否在本回合提前结束当前节奏"
                          >
                            {endActiveSpark ? '已标定提前结束' : '提前结束'}
                          </button>
                        </div>
                      )}

                      {manualSpark && (
                        <div
                          className="flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-[11.5px]"
                          style={{ background: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' }}
                        >
                          <span className="inline-flex min-w-0 items-center gap-1.5 font-medium">
                            {manualSpark.blind ? <Dices className="h-3.5 w-3.5 shrink-0" /> : <Sparkles className="h-3.5 w-3.5 shrink-0" />}
                            <span className="truncate">
                              {manualSpark.blind ? '盲盒变故已设为本回合 · 出字时揭晓' : `已设本回合变故：${manualSpark.title}`}
                            </span>
                          </span>
                          <button
                            type="button"
                            onClick={() => setManualSpark(null)}
                            className="shrink-0 rounded-md px-2 py-0.5 text-[10.5px] font-medium transition-opacity hover:opacity-80"
                            style={{ background: 'var(--bg-page)', color: 'var(--accent-primary)' }}
                          >
                            撤销
                          </button>
                        </div>
                      )}

                      {sparkCandidates.length > 0 && (
                        <div className="space-y-1.5" data-director-spark-candidates="true">
                          <div className="flex items-center justify-between text-[11px]" style={{ color: 'var(--text-muted)' }}>
                            <span>选一条设为本回合（也可盲盒启用）</span>
                            <button
                              type="button"
                              onClick={() => setSparkCandidates([])}
                              className="df-btn-ghost h-5 px-1.5 text-[10.5px]"
                              style={{ color: 'var(--text-muted)' }}
                            >
                              收起
                            </button>
                          </div>
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                            {sparkCandidates.map((spark) => (
                              <div
                                key={spark.id}
                                className="flex min-w-0 flex-col justify-between gap-2 rounded-xl border p-2.5"
                                style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-elevated)' }}
                              >
                                <div className="min-w-0">
                                  <div className="truncate text-[12px] font-medium" style={{ color: 'var(--text-main)' }}>
                                    {spark.title}
                                  </div>
                                  <div className="mt-1 line-clamp-2 text-[11px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                                    {spark.setup}
                                  </div>
                                </div>
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => stageSpark(spark, false)}
                                    className="df-btn h-6 flex-1 px-2 text-[10.5px] font-medium"
                                  >
                                    设为本回合
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => stageSpark(spark, true)}
                                    title="不显示标题，正文生成时揭晓"
                                    className="df-btn h-6 flex-1 gap-1 px-2 text-[10.5px] font-medium"
                                    style={{ color: 'var(--accent-primary)' }}
                                  >
                                    <Dices className="h-3 w-3 shrink-0" />
                                    <span>盲盒启用</span>
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* 主行动输入区 */}
          <div className="px-3 pt-2 sm:px-3.5 sm:pt-2.5">
            <textarea
              ref={textareaRef}
              value={text}
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
              onChange={(e) => {
                setText(e.target.value);
                onDraftChange?.({ text: e.target.value, directorNote });
              }}
              onKeyDown={(e) => {
                const native = e.nativeEvent as KeyboardEvent & { isComposing?: boolean };
                if (native.isComposing || e.keyCode === 229) return;
                if (e.key !== 'Enter') return;
                if (enterToSend) {
                  if (e.shiftKey) return;
                  e.preventDefault();
                  handleSend();
                  return;
                }
                if (e.ctrlKey || e.metaKey) {
                  e.preventDefault();
                  handleSend();
                }
              }}
              disabled={streaming || resyncing}
              maxLength={ACTION_TEXT_MAX_CHARS}
              rows={1}
              placeholder={placeholderText}
              title={enterToSend ? 'Enter 发送 · Shift+Enter 换行' : 'Ctrl/Cmd+Enter 发送'}
              className="w-full resize-none bg-transparent py-1 text-[13.5px] leading-relaxed outline-none"
              style={{ color: 'var(--text-main)' }}
            />
            <div
              className="df-tabular flex justify-end text-[10px]"
              style={{ color: text.length >= ACTION_TEXT_MAX_CHARS ? 'var(--accent-danger)' : 'var(--text-muted)' }}
              title={`单回合行动输入最多 ${ACTION_TEXT_MAX_CHARS} 字`}
            >
              {text.length}/{ACTION_TEXT_MAX_CHARS} 字
            </div>
          </div>

          {/* 底部工具行 */}
          <div className="flex flex-wrap items-center gap-1 px-2 pb-2 pt-0.5 sm:gap-2 sm:px-2.5 sm:pb-2.5 sm:pt-1">
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-0.5 sm:gap-1">
              {skills.length > 0 && (
                <button
                  ref={skillBtnRef}
                  type="button"
                  onClick={() => {
                    setTelemetryOpen(false);
                    setDirectorMenuOpen(false);
                    setActivePopoverExtId(null);
                    setPopoverMenuOpen(false);
                    closePluginPopoverState();
                    setSkillOpen((v) => !v);
                  }}
                  className="inline-flex h-7 w-7 shrink-0 items-center justify-center gap-1.5 rounded-lg px-0 text-[11.5px] font-medium transition-colors sm:w-auto sm:px-2.5"
                  style={{
                    background: activeSkill
                      ? 'var(--accent-secondary-soft)'
                      : skillOpen
                        ? 'var(--bg-elevated)'
                        : 'transparent',
                    color: activeSkill ? 'var(--accent-secondary)' : 'var(--text-secondary)',
                  }}
                  title="主动使用技能（未选择时不会自动消耗受保护资源）"
                >
                  <Sparkles
                    className="h-3.5 w-3.5 shrink-0"
                    style={{ color: activeSkill ? 'var(--accent-secondary)' : 'var(--accent-primary)' }}
                  />
                  <span className="hidden leading-none sm:inline">
                    {activeSkill
                      ? `${activeSkill.label}${skillTarget ? ` · ${skillTarget}` : ''}`
                      : skills.length === 1
                        ? skills[0].label
                        : '发动技能'}
                  </span>
                </button>
              )}

              {/* Batch 8A-3: action_popover 浮层紧凑入口（未配置 0 按钮；桌面最多直出 2 钮，超出或移动端多于 1 个折入下拉） */}
              {popoverExtensions.length > 0 && (
                <div ref={widgetPopoverBtnsRef} className="flex shrink-0 items-center gap-0.5 sm:gap-1">
                  {(!isMobile ? popoverExtensions.slice(0, 2) : popoverExtensions.length === 1 ? popoverExtensions : []).map(
                    (ext) => {
                      const isOpen = activePopoverExtId === ext.id;
                      const hasStaged = stagedPayloads.some((s) => (s.source || 'worldpack_widget') === 'worldpack_widget' && s.extensionId === ext.id);
                      return (
                        <button
                          key={ext.id}
                          type="button"
                          onClick={() => togglePopoverExtension(ext.id)}
                          aria-expanded={isOpen}
                          data-action-popover-trigger={ext.id}
                          className="inline-flex h-7 w-7 shrink-0 items-center justify-center gap-1.5 rounded-lg px-0 text-[11.5px] font-medium transition-colors sm:w-auto sm:px-2.5"
                          style={{
                            background: isOpen
                              ? 'var(--accent-primary-soft)'
                              : hasStaged
                                ? 'var(--accent-secondary-soft)'
                                : 'transparent',
                            color: isOpen
                              ? 'var(--accent-primary)'
                              : hasStaged
                                ? 'var(--accent-secondary)'
                                : 'var(--text-secondary)',
                          }}
                          title={ext.description || `打开作品微件：${ext.title}`}
                        >
                          <Puzzle className="h-3.5 w-3.5 shrink-0" />
                          <span className="hidden max-w-[96px] truncate leading-none sm:inline">
                            {ext.title}
                          </span>
                        </button>
                      );
                    },
                  )}
                  {morePopoverCount > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setSkillOpen(false);
                        setTelemetryOpen(false);
                        setDirectorMenuOpen(false);
                        setActivePopoverExtId(null);
                        closePluginPopoverState();
                        setPopoverMenuOpen((v) => !v);
                      }}
                      aria-expanded={popoverMenuOpen}
                      className="inline-flex h-7 shrink-0 items-center justify-center gap-1 rounded-lg px-1.5 text-[11.5px] font-medium transition-colors sm:px-2"
                      style={{
                        background: popoverMenuOpen ? 'var(--bg-elevated)' : 'transparent',
                        color: popoverMenuOpen ? 'var(--accent-primary)' : 'var(--text-secondary)',
                      }}
                      title="更多作品微件"
                    >
                      <Puzzle className="h-3.5 w-3.5 shrink-0" />
                      <span className="hidden leading-none sm:inline">
                        更多({morePopoverCount})
                      </span>
                      <ChevronDown className="h-3 w-3 shrink-0 opacity-70" />
                    </button>
                  )}
                </div>
              )}

              {/* 应用插件 action_popover 入口（按插件作用域隔离，不与同名作品微件串槽） */}
              {pluginPopoverEntries.length > 0 && (
                <div ref={pluginPopoverBtnsRef} className="flex shrink-0 items-center gap-0.5 sm:gap-1">
                  {(!isMobile
                    ? pluginPopoverEntries.slice(0, 2)
                    : pluginPopoverEntries.length === 1
                      ? pluginPopoverEntries
                      : []
                  ).map((entry) => {
                    const isOpen = activePluginPopoverKey === entry.key;
                    const hasStaged = stagedPayloads.some(
                      (s) =>
                        (s.source || 'worldpack_widget') === 'application_plugin' &&
                        s.extensionId === entry.pluginId,
                    );
                    return (
                      <button
                        key={entry.key}
                        type="button"
                        onClick={() => togglePluginPopover(entry.key)}
                        aria-expanded={isOpen}
                        data-action-popover-trigger={`plugin:${entry.key}`}
                        data-plugin-id={entry.pluginId}
                        className="inline-flex h-7 w-7 shrink-0 items-center justify-center gap-1.5 rounded-lg px-0 text-[11.5px] font-medium transition-colors sm:w-auto sm:px-2.5"
                        style={{
                          touchAction: 'manipulation',
                          background: isOpen
                            ? 'var(--accent-primary-soft)'
                            : hasStaged
                              ? 'var(--accent-secondary-soft)'
                              : 'transparent',
                          color: isOpen
                            ? 'var(--accent-primary)'
                            : hasStaged
                              ? 'var(--accent-secondary)'
                              : 'var(--text-secondary)',
                        }}
                        title={entry.description || `打开应用插件面板：${entry.title}（${entry.pluginName}）`}
                      >
                        {entry.icon ? (
                          <span aria-hidden="true" className="text-[13px] leading-none">{entry.icon}</span>
                        ) : (
                          <Puzzle className="h-3.5 w-3.5 shrink-0" />
                        )}
                        <span className="hidden max-w-[96px] truncate leading-none sm:inline">
                          {entry.label}
                        </span>
                      </button>
                    );
                  })}
                  {morePluginPopoverCount > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setSkillOpen(false);
                        setTelemetryOpen(false);
                        setDirectorMenuOpen(false);
                        setActivePopoverExtId(null);
                        setPopoverMenuOpen(false);
                        setActivePluginPopoverKey(null);
                        setPluginPopoverMenuOpen((v) => !v);
                      }}
                      aria-expanded={pluginPopoverMenuOpen}
                      data-action-popover-more="plugins"
                      className="inline-flex h-7 shrink-0 items-center justify-center gap-1 rounded-lg px-1.5 text-[11.5px] font-medium transition-colors sm:px-2"
                      style={{
                        background: pluginPopoverMenuOpen ? 'var(--bg-elevated)' : 'transparent',
                        color: pluginPopoverMenuOpen ? 'var(--accent-primary)' : 'var(--text-secondary)',
                      }}
                      title="更多应用插件面板"
                    >
                      <Puzzle className="h-3.5 w-3.5 shrink-0" />
                      <span className="hidden leading-none sm:inline">
                        插件({morePluginPopoverCount})
                      </span>
                      <ChevronDown className="h-3 w-3 shrink-0 opacity-70" />
                    </button>
                  )}
                </div>
              )}

              <button
                type="button"
                onClick={() => {
                  setSkillOpen(false);
                  setTelemetryOpen(false);
                  setDirectorMenuOpen(false);
                  setActivePopoverExtId(null);
                  setPopoverMenuOpen(false);
                  closePluginPopoverState();
                  setNoteOpen((v) => !v);
                }}
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center gap-1.5 rounded-lg px-0 text-[11.5px] transition-colors sm:w-auto sm:px-2.5"
                style={{
                  background: hasNoteDraft
                    ? 'var(--accent-primary-soft)'
                    : noteOpen
                      ? 'var(--bg-elevated)'
                      : 'transparent',
                  color: hasNoteDraft ? 'var(--accent-primary)' : 'var(--text-muted)',
                }}
                title="给剧情导演递一张不进正文对话流的提示纸条"
              >
                <StickyNote className="h-3.5 w-3.5 shrink-0" />
                <span className="hidden max-w-[140px] truncate leading-none sm:inline">
                  {hasNoteDraft && !noteOpen ? `纸条 · ${notePreview}${directorNote.trim().length > 10 ? '…' : ''}` : hasNoteDraft ? '已附纸条' : '导演纸条'}
                </span>
              </button>

              {!streaming && !aftermathPending && options.length > 0 && onToggleActionOptions && (
                <button
                  type="button"
                  onClick={() => onToggleActionOptions(!showActionOptions)}
                  className="inline-flex h-7 w-7 shrink-0 items-center justify-center gap-1 rounded-lg px-0 text-[11.5px] transition-colors sm:w-auto sm:px-2"
                  style={{
                    background: showActionOptions ? 'var(--accent-primary-soft)' : 'transparent',
                    color: showActionOptions ? 'var(--accent-primary)' : 'var(--text-muted)',
                  }}
                  title={showActionOptions ? '收起上方建议行动选项' : `展开建议行动选项（${options.length} 条）`}
                >
                  <Lightbulb className="h-3.5 w-3.5 shrink-0" />
                  <span className="hidden leading-none sm:inline">行动建议</span>
                </button>
              )}

              {!streaming && telemetry.hasAnything && (
                <button
                  ref={telemetryBtnRef}
                  type="button"
                  onClick={() => {
                    setSkillOpen(false);
                    setDirectorMenuOpen(false);
                    setActivePopoverExtId(null);
                    setPopoverMenuOpen(false);
                    closePluginPopoverState();
                    setTelemetryOpen((v) => !v);
                  }}
                  className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg px-1.5 font-mono text-[10.5px] transition-colors hover:bg-[var(--bg-elevated)] sm:px-2"
                  style={{
                    background: telemetryOpen ? 'var(--bg-elevated)' : 'transparent',
                    color: telemetryOpen ? 'var(--accent-primary)' : 'var(--text-muted)',
                  }}
                  title={telemetryTooltip ? `${telemetryTooltip}（点击查看上下文分层与耗时详情）` : '查看上下文与耗时详情'}
                >
                  <Activity className="h-3 w-3 shrink-0" />
                  <span className="df-tabular leading-none">
                    {telemetry.compactLabel.replace(/\s*tok$/i, '')}
                    <span className="hidden sm:inline">
                      {/tok$/i.test(telemetry.compactLabel) ? ' 估算用量' : ''}
                    </span>
                    {telemetry.cacheHitPct !== null && (
                      <>
                        <span className="hidden sm:inline"> · 缓 {telemetry.cacheHitPct}%</span>
                        <span className="sm:hidden"> · {telemetry.cacheHitPct}%</span>
                      </>
                    )}
                  </span>
                </button>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
              <button
                ref={directorBtnRef}
                type="button"
                disabled={streaming}
                onClick={() => {
                  setSkillOpen(false);
                  setTelemetryOpen(false);
                  setActivePopoverExtId(null);
                  setPopoverMenuOpen(false);
                  closePluginPopoverState();
                  setDirectorMenuOpen((v) => !v);
                }}
                aria-haspopup="listbox"
                aria-expanded={directorMenuOpen}
                title={activeDirectorMode.tip}
                className="df-mode-trigger inline-flex h-7 shrink-0 items-center gap-1 rounded-lg px-1.5 text-[11.5px] font-medium transition-colors disabled:opacity-45 sm:gap-1.5 sm:px-2"
                style={{
                  color:
                    directorMode === 'deep'
                      ? 'var(--accent-primary)'
                      : directorMenuOpen
                        ? 'var(--text-main)'
                        : 'var(--text-secondary)',
                }}
              >
                <ActiveModeIcon className="h-3.5 w-3.5 shrink-0" />
                <span className="leading-none sm:hidden">{activeDirectorMode.shortLabel}</span>
                <span className="hidden leading-none sm:inline">{activeDirectorMode.label}</span>
                <ChevronDown
                  className={`h-3 w-3 shrink-0 opacity-70 transition-transform duration-150 ${
                    directorMenuOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>

              <button
                type="button"
                onClick={() => handleSend()}
                disabled={streaming || resyncing || aftermathPending || !text.trim()}
                aria-label={aftermathUncertain ? '暂时无法确认后台进度，请重新检查' : aftermathPending ? '上一回合场记结算中，完成后自动解锁发送' : '发送'}
                title={
                  aftermathUncertain
                    ? '暂时无法确认进度 · 重新检查'
                    : aftermathPending
                    ? `上一回合场记结算中（${aftermathStage || '整理状态与记忆'}），完成后自动解锁发送`
                    : `发送（${enterToSend ? 'Enter' : 'Ctrl/Cmd+Enter'}）`
                }
                data-aftermath-locked={aftermathPending ? 'true' : undefined}
                className="df-btn-primary df-send-btn shrink-0"
              >
                {aftermathUncertain
                  ? <AlertTriangle className="h-3.5 w-3.5" />
                  : aftermathPending
                    ? <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    : <Send className="h-3.5 w-3.5" />}
              </button>
            </div>
          </div>

          {/* Batch 8A-3: action_popover 更多面板下拉菜单（超出 2 钮或移动端多于 1 项时） */}
          {popoverMenuOpen && popoverExtensions.length > 0 && (
            <div
              ref={widgetPopoverMenuRef}
              className="df-popover df-popover-in absolute bottom-full left-0 z-30 mb-2 w-[min(260px,100%)] p-1.5 text-xs"
            >
              <div className="space-y-0.5">
                {(isMobile ? popoverExtensions : popoverExtensions.slice(2)).map((ext) => {
                  const hasStaged = stagedPayloads.some((s) => (s.source || 'worldpack_widget') === 'worldpack_widget' && s.extensionId === ext.id);
                  return (
                    <button
                      key={ext.id}
                      type="button"
                      onClick={() => togglePopoverExtension(ext.id)}
                      className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-[var(--bg-hover)]"
                      style={{ color: hasStaged ? 'var(--accent-secondary)' : 'var(--text-main)' }}
                    >
                      <span className="flex min-w-0 items-center gap-2 font-medium">
                        <Puzzle className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">{ext.title}</span>
                      </span>
                      {hasStaged && (
                        <span className="shrink-0 text-[10px]" style={{ color: 'var(--accent-secondary)' }}>
                          已暂存
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Batch 8A-3: action_popover 懒挂载 + CSS 保活浮层容器（切显发送 df:visibility_shown，max-h-[70vh]） */}
          {widgetSnapshot && mountedPopoverIds.length > 0 && (
            <div
              ref={widgetPopoverHostRef}
              className={
                activePopoverExtId
                  ? 'df-popover df-popover-in absolute bottom-full left-0 z-30 mb-2 w-[min(480px,100%)] overflow-hidden'
                  : 'hidden'
              }
            >
              {mountedPopoverIds.map((extId) => {
                const ext = popoverExtensions.find((e) => e.id === extId);
                if (!ext) return null;
                const isOpen = activePopoverExtId === ext.id;
                return (
                  <div
                    key={ext.id}
                    className={isOpen ? 'flex max-h-[70vh] flex-col' : 'hidden'}
                    data-action-popover-panel={ext.id}
                  >
                    <div
                      className="flex h-9 shrink-0 items-center justify-between gap-2 border-b px-3 text-xs"
                      style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-panel)' }}
                    >
                      <span className="flex min-w-0 items-center gap-1.5 font-semibold" style={{ color: 'var(--text-main)' }}>
                        <Puzzle className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--accent-primary)' }} />
                        <span className="truncate">{ext.title}</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => setActivePopoverExtId(null)}
                        className="df-btn-ghost h-6 w-6 p-0"
                        title="关闭面板（ESC）"
                        aria-label="关闭作品微件"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <div className="min-h-0 flex-1 overflow-y-auto p-2">
                      <SandboxWidgetFrame
                        extension={ext}
                        snapshot={widgetSnapshot}
                        showHeader={false}
                        visible={isOpen}
                        {...widgetHostActions}
                        onClosePopover={() => setActivePopoverExtId(null)}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* 应用插件 action_popover 更多下拉菜单 */}
          {pluginPopoverMenuOpen && pluginPopoverEntries.length > 0 && (
            <div
              ref={pluginPopoverMenuRef}
              className="df-popover df-popover-in absolute bottom-full left-0 z-30 mb-2 w-[min(260px,100%)] p-1.5 text-xs"
            >
              <div className="space-y-0.5">
                {(isMobile ? pluginPopoverEntries : pluginPopoverEntries.slice(2)).map((entry) => {
                  const hasStaged = stagedPayloads.some(
                    (s) =>
                      (s.source || 'worldpack_widget') === 'application_plugin' &&
                      s.extensionId === entry.pluginId,
                  );
                  return (
                    <button
                      key={entry.key}
                      type="button"
                      data-action-popover-trigger={`plugin:${entry.key}`}
                      onClick={() => togglePluginPopover(entry.key)}
                      className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-[var(--bg-hover)]"
                      style={{ color: hasStaged ? 'var(--accent-secondary)' : 'var(--text-main)' }}
                    >
                      <span className="flex min-w-0 items-center gap-2 font-medium">
                        {entry.icon ? (
                          <span aria-hidden="true">{entry.icon}</span>
                        ) : (
                          <Puzzle className="h-3.5 w-3.5 shrink-0" />
                        )}
                        <span className="truncate">{entry.label}</span>
                        <span className="truncate text-[10px] opacity-70">{entry.pluginName}</span>
                      </span>
                      {hasStaged && (
                        <span className="shrink-0 text-[10px]" style={{ color: 'var(--accent-secondary)' }}>
                          已暂存
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* 应用插件 action_popover 懒挂载面板（Shadow DOM 隔离） */}
          {mountedPluginPopoverKeys.length > 0 && (
            <div
              ref={pluginPopoverHostRef}
              className={
                activePluginPopoverKey
                  ? 'df-popover df-popover-in absolute bottom-full left-0 z-30 mb-2 w-[min(480px,100%)] overflow-hidden'
                  : 'hidden'
              }
            >
              {mountedPluginPopoverKeys.map((entryKey) => {
                const entry = pluginPopoverEntries.find((e) => e.key === entryKey);
                if (!entry || !pluginRuntime) return null;
                const isOpen = activePluginPopoverKey === entry.key;
                const snap = pluginRuntime.getSnapshot();
                return (
                  <div
                    key={entry.key}
                    className={isOpen ? 'flex max-h-[70vh] flex-col' : 'hidden'}
                    data-plugin-action-popover-panel={entry.key}
                    data-plugin-id={entry.pluginId}
                  >
                    <div
                      className="flex h-9 shrink-0 items-center justify-between gap-2 border-b px-3 text-xs"
                      style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-panel)' }}
                    >
                      <span className="flex min-w-0 items-center gap-1.5 font-semibold" style={{ color: 'var(--text-main)' }}>
                        {entry.icon ? (
                          <span aria-hidden="true">{entry.icon}</span>
                        ) : (
                          <Puzzle className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--accent-primary)' }} />
                        )}
                        <span className="truncate">{entry.title}</span>
                        <span className="truncate text-[10px] font-normal" style={{ color: 'var(--text-muted)' }}>
                          · {entry.pluginName}
                        </span>
                      </span>
                      <button
                        type="button"
                        onClick={() => setActivePluginPopoverKey(null)}
                        className="df-btn-ghost h-7 w-7 p-0"
                        title="关闭面板（ESC）"
                        aria-label="关闭插件浮层"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <div className="min-h-0 flex-1 overflow-y-auto p-2">
                      <PluginMountSlot
                        pluginId={entry.pluginId}
                        slotType="action_popover"
                        slotId={entry.popoverId}
                        mountKey={`${snap.saveId ?? ''}:${entry.key}`}
                        context={{
                          saveId: snap.saveId,
                          headTurnId: snap.headTurnId,
                          headTurnIndex: snap.headTurnIndex,
                          contentRevision: snap.contentRevision,
                          attachmentRevision: snap.attachmentRevision,
                          popoverId: entry.popoverId,
                        }}
                        contextKey={`${snap.saveId ?? ''}:${entry.key}:${snap.headTurnId ?? ''}:${snap.headTurnIndex ?? ''}:${snap.contentRevision ?? ''}:${snap.attachmentRevision ?? ''}`}
                        className="min-w-0"
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* 发动技能毛玻璃浮层（不顶高页面、双栏结构清晰） */}
          {skillOpen && skills.length > 0 && (
            <div
              ref={skillPopoverRef}
              className="df-popover df-popover-in absolute bottom-full left-0 z-30 mb-2 w-[min(360px,100%)] p-2.5 text-xs"
            >
              <div className="mb-2 flex items-center justify-between px-1">
                <span className="flex items-center gap-1.5 text-[11.5px] font-semibold" style={{ color: 'var(--text-main)' }}>
                  <Sparkles className="h-3.5 w-3.5" style={{ color: 'var(--accent-primary)' }} />
                  主动使用技能
                </span>
                <button
                  type="button"
                  onClick={() => setSkillOpen(false)}
                  className="df-btn-ghost h-6 w-6 p-0"
                  title="收起"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="space-y-1">
                {skills.map((sk) => {
                  const remain = Number(state.protagonist.meters[sk.costMeterKey] ?? 0);
                  const affordable = remain >= sk.cost;
                  const isSelected = selectedSkillId === sk.id;
                  return (
                    <button
                      key={sk.id}
                      type="button"
                      disabled={!affordable}
                      onClick={() => {
                        const next = isSelected ? '' : sk.id;
                        setSelectedSkillId(next);
                        if (next && !sk.requiresTarget) setSkillOpen(false);
                      }}
                      className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-40"
                      style={{
                        background: isSelected ? 'var(--accent-secondary-soft)' : 'transparent',
                        color: isSelected ? 'var(--accent-secondary)' : 'var(--text-main)',
                      }}
                    >
                      <span className="flex min-w-0 items-center gap-2 font-medium">
                        {isSelected && <Check className="h-3.5 w-3.5 shrink-0" />}
                        <span className="truncate">{sk.label}</span>
                      </span>
                      <span className="flex shrink-0 items-center gap-1.5">
                        <span
                          className="df-tabular df-pill h-5 px-2 font-mono text-[10.5px]"
                          style={{
                            background: isSelected ? 'var(--bg-page)' : 'var(--bg-elevated)',
                            color: isSelected ? 'var(--accent-secondary)' : 'var(--accent-primary)',
                          }}
                        >
                          -{sk.cost} {getMeterLabel(sk.costMeterKey)}
                        </span>
                        <span className="df-tabular font-mono text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                          余 {remain}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>

              {activeSkill?.requiresTarget && (
                <div
                  className="mt-2.5 space-y-2 border-t pt-2.5"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <div className="text-[10.5px] font-medium" style={{ color: 'var(--text-muted)' }}>
                    指定在场目标
                  </div>
                  {activeNames.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {activeNames.slice(0, 8).map((name) => {
                        const hit = skillTarget === name;
                        return (
                          <button
                            key={name}
                            type="button"
                            onClick={() => setSkillTarget(hit ? '' : name)}
                            className="df-pill h-6 px-2.5 text-[11px] transition-colors"
                            style={{
                              background: hit ? 'var(--accent-secondary-soft)' : 'var(--bg-elevated)',
                              color: hit ? 'var(--accent-secondary)' : 'var(--text-secondary)',
                              fontWeight: hit ? 600 : 400,
                            }}
                          >
                            {name}
                          </button>
                        );
                      })}
                    </div>
                  )}
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={skillTarget}
                      onChange={(e) => setSkillTarget(e.target.value)}
                      placeholder={activeSkill.targetPlaceholder || '输入目标角色名'}
                      className="df-input h-7 min-w-0 flex-1 px-2.5 text-xs"
                    />
                    <button
                      type="button"
                      onClick={() => setSkillOpen(false)}
                      className="df-btn h-7 shrink-0 px-2.5 text-[11px] font-medium"
                      style={{ color: 'var(--accent-secondary)' }}
                    >
                      确认锁定
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* 上下文与生成详情浮层（挂于主卡直系子级，避免被横向滚动区裁剪） */}
          {telemetryOpen && telemetry.hasAnything && onOpenInspect && (
            <div
              ref={telemetryPopoverRef}
              className="df-popover df-popover-in absolute bottom-full left-0 z-30 mb-2 w-[min(440px,100%)] p-3 text-xs"
            >
              <div className="mb-2 flex items-center justify-between gap-2">
                <span
                  className="flex min-w-0 items-center gap-1.5 text-[11.5px] font-semibold"
                  style={{ color: 'var(--text-main)' }}
                >
                  <Activity className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--accent-primary)' }} />
                  最新回合上下文与生成详情
                </span>
                <span className="flex shrink-0 items-center gap-1.5">
                  <span
                    className="df-badge h-5 px-2 text-[10.5px] font-medium"
                    style={{
                      background:
                        telemetry.cacheHitPct !== null
                          ? 'var(--accent-primary-soft)'
                          : 'var(--bg-elevated)',
                      color:
                        telemetry.cacheHitPct !== null
                          ? 'var(--accent-primary)'
                          : 'var(--text-muted)',
                    }}
                  >
                    {telemetry.cacheHitPct !== null
                      ? `缓存命中 ${telemetry.cacheHitPct}%`
                      : '未报缓存'}
                  </span>
                  <button
                    type="button"
                    onClick={() => setTelemetryOpen(false)}
                    className="df-btn-ghost h-6 w-6 p-0"
                    title="收起"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </span>
              </div>
              <TelemetryPopoverContent
                data={telemetry}
                latestTurn={latestTurn}
                streaming={streaming}
                elapsedMs={elapsedMs}
                streamingChars={streamingChars}
                liveContext={liveContext}
                onOpenInspect={onOpenInspect}
                onClose={() => setTelemetryOpen(false)}
              />
            </div>
          )}

          {/* 导演推演模式无框下拉浮层 */}
          {directorMenuOpen && (
            <div
              ref={directorPopoverRef}
              role="listbox"
              aria-label="选择推演模式"
              className="df-popover df-popover-in absolute bottom-full right-0 z-30 mb-2 w-[min(288px,100%)] p-1.5 text-xs"
            >
              <div className="space-y-0.5">
                {DIRECTOR_MODES.map((m) => {
                  const Icon = m.icon;
                  const selected = directorMode === m.key;
                  return (
                    <button
                      key={m.key}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      onClick={() => {
                        onDirectorModeChange(m.key);
                        setDirectorMenuOpen(false);
                      }}
                      className="flex w-full items-start justify-between gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-[var(--bg-hover)]"
                      style={{
                        background: selected ? 'var(--accent-primary-soft)' : 'transparent',
                        color: selected ? 'var(--accent-primary)' : 'var(--text-main)',
                      }}
                    >
                      <span className="flex min-w-0 flex-1 items-start gap-2">
                        <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        <span className="min-w-0 flex-1">
                          <span className={`block leading-snug ${selected ? 'font-semibold' : 'font-medium'}`}>
                            {m.label}
                          </span>
                          <span
                            className="mt-0.5 block text-[10.5px] leading-relaxed"
                            style={{ color: 'var(--text-muted)' }}
                          >
                            {m.tip}
                          </span>
                        </span>
                      </span>
                      <span className="mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center">
                        {selected && <Check className="h-3.5 w-3.5" style={{ color: 'var(--accent-primary)' }} />}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
