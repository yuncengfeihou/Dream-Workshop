import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Compass,
  Eye,
  Lightbulb,
  Send,
  Sparkles,
  Square,
  StickyNote,
  X,
  Zap,
} from 'lucide-react';
import { formatTokens } from '../../shared/tokens.js';
import type {
  ActionIntent,
  DirectorMode,
  LiveWorldState,
  TurnOptionsItem,
  TurnRecord,
  UiTerminology,
  WorldPackMeta,
} from '../../shared/types.js';
import {
  buildTelemetryMetrics,
  formatTelemetryMs,
  TelemetryPopoverContent,
  type LiveContextInfo,
  type LiveUsageInfo,
} from './TurnTelemetryBar.js';

export interface ExternalActionDraft {
  nonce: number;
  text?: string;
  /** 外部通道（外置大脑等）填入导演纸条草稿 */
  directorNote?: string;
  /** true（默认）时在已有纸条后换行追加，false 时覆盖 */
  appendDirectorNote?: boolean;
  /** true 时强制完整替换 text 与 directorNote（含清空空纸条），用于撤销/回滚恢复 */
  forceReplace?: boolean;
  /** 是否自动展开导演纸条栏（默认 true） */
  openNote?: boolean;
  skillId?: string;
  skillTarget?: string;
  openSkillTray?: boolean;
  toast?: string;
}

interface Props {
  worldPackMeta: WorldPackMeta;
  state: LiveWorldState;
  options: TurnOptionsItem[];
  streaming: boolean;
  /** 历史回合场记重抽中：仅轻禁输入发送，不接管流式渲染态 */
  resyncing?: boolean;
  stageMessage: string;
  directorMode: DirectorMode;
  terminology: Required<UiTerminology>;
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
  onOpenInspect?: (
    turnId: string,
    turnIndex: number,
    initialTab?: 'trace' | 'entities' | 'memories' | 'prompt',
  ) => void;
  onDirectorModeChange: (mode: DirectorMode) => void;
  onSubmit: (intent: ActionIntent) => void;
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
    label: '深谋导演',
    shortLabel: '深谋',
    icon: Compass,
    tip: '高潮一键开关：启用独立逻辑模型深度推演三幕分镜与各方博弈，适合重大冲突与关键谈判',
  },
];

export const ActionDock: React.FC<Props> = ({
  worldPackMeta,
  state,
  options,
  streaming,
  resyncing = false,
  stageMessage,
  directorMode,
  terminology,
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
  const [noteOpen, setNoteOpen] = useState(false);
  const [directorNote, setDirectorNote] = useState('');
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
  const optionsStripRef = useRef<HTMLDivElement>(null);
  // externalDraft 是跨组件异步通道：effect 闭包必须读取最新草稿，避免互相覆盖
  const textRef = useRef(text);
  const noteRef = useRef(directorNote);
  textRef.current = text;
  noteRef.current = directorNote;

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
  }, [directorNote, noteOpen]);

  useEffect(() => {
    if (!skillOpen && !telemetryOpen && !directorMenuOpen) return;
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
      }
      setSkillOpen(false);
      setTelemetryOpen(false);
      setDirectorMenuOpen(false);
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        setSkillOpen(false);
        setTelemetryOpen(false);
        setDirectorMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [skillOpen, telemetryOpen, directorMenuOpen]);

  useEffect(() => {
    if (!streaming) return;
    setTelemetryOpen(false);
    setDirectorMenuOpen(false);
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
    if (!el || streaming || options.length === 0 || !showActionOptions) {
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
  }, [options, streaming, showActionOptions, updateOptionsScrollState]);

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
      setNoteOpen(externalDraft.openNote !== undefined ? externalDraft.openNote : Boolean(nextNote.trim()));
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
        if (externalDraft.openNote !== false) setNoteOpen(true);
      }
      if (externalDraft.text !== undefined) {
        textRef.current = externalDraft.text;
        setText(externalDraft.text);
        onDraftChange?.({ text: externalDraft.text, directorNote: nextNote });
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
    setTimeout(() => textareaRef.current?.focus(), 30);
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

  const handleSend = (overrideText?: string) => {
    const finalText = (overrideText ?? text).trim();
    if (!finalText || streaming || resyncing) return;
    const intent: ActionIntent = {
      text: finalText,
      directorMode,
      directorNote: directorNote.trim() || undefined,
      explicitSkill:
        activeSkill && canAffordSkill(activeSkill.id)
          ? {
              skillId: activeSkill.id,
              targetName: activeSkill.requiresTarget ? skillTarget.trim() || undefined : undefined,
            }
          : undefined,
    };
    onSubmit(intent);
    setText('');
    setDirectorNote('');
    setSelectedSkillId('');
    setSkillTarget('');
    setSkillOpen(false);
    setNoteOpen(false);
    onDraftClear?.();
  };

  const hasNoteDraft = Boolean(directorNote.trim());
  const notePreview = directorNote.trim().replace(/\s+/g, ' ').slice(0, 10);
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
      ? `上下文 ~${formatTokens(telemetry.layerSummary.totalEstTokens)} tok`
      : '',
    telemetry.totalTokens > 0 ? `真实 ${formatTokens(telemetry.totalTokens)} tok` : '',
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
                {stageMessage || terminology.streamingLabel}
              </span>
              <span className="df-tabular shrink-0 font-mono text-[10.5px] opacity-80">
                {formatTelemetryMs(elapsedMs)}
                {telemetry.layerSummary && telemetry.layerSummary.totalEstTokens > 0
                  ? ` · ~${formatTokens(telemetry.layerSummary.totalEstTokens)} tok`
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
                  title="查看实时处理流程、改写与组装后 Prompt"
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
                  title="中止本轮推演"
                >
                  <Square className="h-2.5 w-2.5 fill-current" />
                  <span>中止</span>
                </button>
              )}
            </div>
          </div>
        )}

        {/* 建议行动选项：去壳单层轻芯片、固定单行横滑（滚轮可横滚）、可折叠 */}
        {!streaming && options.length > 0 && showActionOptions && (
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
                  onDoubleClick={() => handleSend(opt.actionText)}
                  className="df-action-chip inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border px-2.5 text-[11.5px] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-elevated)]"
                  style={{
                    background: 'var(--bg-page)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-main)',
                  }}
                  title={`${opt.actionText}\n（单击填入微调，双击直接发送）`}
                >
                  <span
                    className="text-[10.5px] font-medium leading-none"
                    style={{ color: 'var(--accent-primary)' }}
                  >
                    {opt.dimension}
                  </span>
                  <span className="leading-none opacity-35">·</span>
                  <span className="leading-none">{opt.label}</span>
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

          {/* 幕后导演纸条（卡片顶部内嵌多行便签区，绝不堆叠外部灰框） */}
          {noteOpen && (
            <div
              className="df-fade-in border-b px-3 py-2 sm:px-3.5"
              style={{
                borderColor: 'var(--border-subtle)',
                background: 'var(--prose-bg-accent)',
                borderTopLeftRadius: activeSkill ? 0 : 'inherit',
                borderTopRightRadius: activeSkill ? 0 : 'inherit',
              }}
            >
              <div className="border-l-2 pl-2.5" style={{ borderColor: 'var(--accent-primary)' }}>
                <div className="mb-1 flex items-center justify-between gap-2 text-[11px]">
                  <span className="inline-flex items-center gap-1.5 font-medium" style={{ color: 'var(--accent-primary)' }}>
                    <StickyNote className="h-3 w-3 shrink-0" />
                    <span>幕后导演纸条</span>
                    <span className="font-normal opacity-75" style={{ color: 'var(--text-muted)' }}>
                      · 不进正文对话流 · 仅本轮
                    </span>
                  </span>
                  <span className="flex shrink-0 items-center gap-1">
                    {hasNoteDraft && (
                      <button
                        type="button"
                        onClick={() => {
                          setDirectorNote('');
                          onDraftChange?.({ text, directorNote: '' });
                        }}
                        className="df-btn-ghost h-5 px-1.5 text-[10.5px]"
                        style={{ color: 'var(--text-muted)' }}
                      >
                        清空
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setNoteOpen(false)}
                      className="df-btn-ghost h-5 px-1.5 text-[10.5px]"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      收起
                    </button>
                  </span>
                </div>
                <textarea
                  ref={noteTextareaRef}
                  value={directorNote}
                  onChange={(e) => {
                    setDirectorNote(e.target.value);
                    onDraftChange?.({ text, directorNote: e.target.value });
                  }}
                  rows={1}
                  placeholder={
                    worldPackMeta.narrativeGuidance.oocPlaceholder ||
                    '输入希望本轮自然融入的节奏、伏笔或互动风味指引（支持多行）……'
                  }
                  className="w-full resize-none bg-transparent py-0.5 text-[12.5px] leading-relaxed outline-none"
                  style={{ color: 'var(--text-main)', minHeight: 30 }}
                />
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
              rows={1}
              placeholder={placeholderText}
              title={enterToSend ? 'Enter 发送 · Shift+Enter 换行' : 'Ctrl/Cmd+Enter 发送'}
              className="w-full resize-none bg-transparent py-1 text-[13.5px] leading-relaxed outline-none"
              style={{ color: 'var(--text-main)' }}
            />
          </div>

          {/* 底部工具行 */}
          <div className="flex items-center gap-1 px-2 pb-2 pt-0.5 sm:gap-2 sm:px-2.5 sm:pb-2.5 sm:pt-1">
            <div className="flex min-w-0 flex-1 items-center gap-0.5 sm:gap-1">
              {skills.length > 0 && (
                <button
                  ref={skillBtnRef}
                  type="button"
                  onClick={() => {
                    setTelemetryOpen(false);
                    setDirectorMenuOpen(false);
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
                  title="显式发动世界技能（未勾选时引擎硬锁绝不擅自扣除受保护资源）"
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

              <button
                type="button"
                onClick={() => setNoteOpen((v) => !v)}
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center gap-1.5 rounded-lg px-0 text-[11.5px] transition-colors sm:w-auto sm:px-2.5"
                style={{
                  background: hasNoteDraft
                    ? 'var(--accent-primary-soft)'
                    : noteOpen
                      ? 'var(--bg-elevated)'
                      : 'transparent',
                  color: hasNoteDraft ? 'var(--accent-primary)' : 'var(--text-muted)',
                }}
                title="给幕后导演递一张不进正文对话流的提示纸条"
              >
                <StickyNote className="h-3.5 w-3.5 shrink-0" />
                <span className="hidden max-w-[140px] truncate leading-none sm:inline">
                  {hasNoteDraft && !noteOpen ? `纸条 · ${notePreview}${directorNote.trim().length > 10 ? '…' : ''}` : hasNoteDraft ? '已附纸条' : '导演纸条'}
                </span>
              </button>

              {!streaming && options.length > 0 && onToggleActionOptions && (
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
                  <span className="hidden leading-none sm:inline">灵感</span>
                </button>
              )}

              {!streaming && telemetry.hasAnything && (
                <button
                  ref={telemetryBtnRef}
                  type="button"
                  onClick={() => {
                    setSkillOpen(false);
                    setDirectorMenuOpen(false);
                    setTelemetryOpen((v) => !v);
                  }}
                  className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg px-1.5 font-mono text-[10.5px] transition-colors hover:bg-[var(--bg-elevated)] sm:px-2"
                  style={{
                    background: telemetryOpen ? 'var(--bg-elevated)' : 'transparent',
                    color: telemetryOpen ? 'var(--accent-primary)' : 'var(--text-muted)',
                  }}
                  title={telemetryTooltip ? `${telemetryTooltip}（点击查看上下文分层与耗时详情）` : '查看上下文与耗时遥测'}
                >
                  <Activity className="h-3 w-3 shrink-0" />
                  <span className="df-tabular leading-none">
                    {telemetry.compactLabel.replace(/\s*tok$/i, '')}
                    <span className="hidden sm:inline">
                      {/tok$/i.test(telemetry.compactLabel) ? ' tok' : ''}
                    </span>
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
                disabled={streaming || resyncing || !text.trim()}
                aria-label={terminology.submitAction}
                title={`${terminology.submitAction}（${enterToSend ? 'Enter' : 'Ctrl/Cmd+Enter'}）`}
                className="df-btn-primary df-send-btn shrink-0"
              >
                <Send className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* 发动技能毛玻璃浮层（不顶高页面、双栏结构清晰） */}
          {skillOpen && skills.length > 0 && (
            <div
              ref={skillPopoverRef}
              className="df-popover df-popover-in absolute bottom-full left-0 z-30 mb-2 w-[min(360px,100%)] p-2.5 text-xs"
            >
              <div className="mb-2 flex items-center justify-between px-1">
                <span className="flex items-center gap-1.5 text-[11.5px] font-semibold" style={{ color: 'var(--text-main)' }}>
                  <Sparkles className="h-3.5 w-3.5" style={{ color: 'var(--accent-primary)' }} />
                  显式发动技能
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

          {/* 上下文与生成遥测毛玻璃浮层（挂于主卡直系子级，避免被 df-hscroll 裁剪） */}
          {telemetryOpen && telemetry.hasAnything && onOpenInspect && (
            <div
              ref={telemetryPopoverRef}
              className="df-popover df-popover-in absolute bottom-full left-0 z-30 mb-2 w-[min(440px,100%)] p-3 text-xs"
            >
              <div className="mb-2 flex items-center justify-between">
                <span
                  className="flex items-center gap-1.5 text-[11.5px] font-semibold"
                  style={{ color: 'var(--text-main)' }}
                >
                  <Activity className="h-3.5 w-3.5" style={{ color: 'var(--accent-primary)' }} />
                  最新回合上下文与遥测
                </span>
                <button
                  type="button"
                  onClick={() => setTelemetryOpen(false)}
                  className="df-btn-ghost h-6 w-6 p-0"
                  title="收起"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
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
