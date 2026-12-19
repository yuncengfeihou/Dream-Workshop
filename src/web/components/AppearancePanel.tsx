import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, Image as ImageIcon, Moon, RotateCcw, Sun, X } from 'lucide-react';
import {
  PROSE_SCALE_META,
  READING_FONT_META,
  THEME_PRESETS,
  type ProseScalePreset,
  type ReadingFontOverride,
  type ResolvedUiTheme,
} from '../../shared/themes.js';
import type { PipelineNotice, ThemePresetId, UiColorMode } from '../../shared/types.js';
import {
  DEFAULT_UI_AMBIENCE,
  type UiAmbienceSettings,
  type UiInputSettings,
  type UiScrollMode,
} from '../../shared/ui-state.js';
import { api, assetUrl } from '../api.js';
import type { ThemeTransitionOrigin } from '../theme.js';
import { DfSelect } from './DfSelect.js';
import { DfSwitch } from './DfSwitch.js';
import { useEscapeKey } from './DialogModal.js';

interface Props {
  open: boolean;
  onClose: () => void;
  mode: 'popover' | 'sheet';
  isMobile?: boolean;
  theme: ResolvedUiTheme;
  themeOverride: ThemePresetId | 'auto';
  readingFont: ReadingFontOverride;
  proseScale: ProseScalePreset;
  ambience: UiAmbienceSettings;
  inputSettings: UiInputSettings;
  onThemeOverrideChange: (val: ThemePresetId | 'auto', origin?: ThemeTransitionOrigin) => void;
  onColorModeToggle: (mode: UiColorMode, origin?: ThemeTransitionOrigin) => void;
  onReadingFontChange: (font: ReadingFontOverride) => void;
  onProseScaleChange: (scale: ProseScalePreset) => void;
  onAmbienceChange: (patch: Partial<UiAmbienceSettings>) => void;
  onInputSettingsChange: (patch: Partial<UiInputSettings>) => void;
  onToast?: (msg: string) => void;
  onNotice?: (notice: PipelineNotice) => void;
  anchorRef?: React.RefObject<HTMLElement | null>;
}

const SCROLL_OPTIONS: Array<{ value: UiScrollMode; label: string; description: string }> = [
  { value: 'lock_turn_start', label: '锁在开头', description: '从新段起首慢慢看' },
  { value: 'snap_start_on_done', label: '写完回顶', description: '完成后定位回新段开头' },
  { value: 'follow_bottom', label: '跟随底部', description: '紧随最新文字滚动' },
];

const SHORTCUT_OPTIONS = [
  { value: 'false', label: 'Ctrl/Cmd+Enter', description: '回车直接换行，防误触推荐' },
  { value: 'true', label: 'Enter 发送', description: 'Shift + Enter 换行' },
];

const RangeRow: React.FC<{
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  suffix: string;
  onChange: (value: number) => void;
}> = ({ label, value, min, max, step, suffix, onChange }) => {
  const pct = max > min ? Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100)) : 0;
  return (
    <label className="flex flex-col gap-1.5">
      <span className="flex items-center justify-between text-[11px]" style={{ color: 'var(--text-secondary)' }}>
        <span>{label}</span>
        <span className="df-tabular font-mono text-[10.5px] font-medium" style={{ color: 'var(--text-muted)' }}>
          {value}{suffix}
        </span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        className="df-range"
        style={{ '--range-pct': `${pct}%` } as React.CSSProperties}
      />
    </label>
  );
};

export const AppearancePanel: React.FC<Props> = ({
  open,
  onClose,
  mode,
  isMobile = false,
  theme,
  themeOverride,
  readingFont,
  proseScale,
  ambience,
  inputSettings,
  onThemeOverrideChange,
  onColorModeToggle,
  onReadingFontChange,
  onProseScaleChange,
  onAmbienceChange,
  onInputSettingsChange,
  onToast,
  onNotice,
  anchorRef,
}) => {
  const panelRef = useRef<HTMLDivElement>(null);
  const globalBgRef = useRef<HTMLInputElement>(null);
  const [busyGlobalBg, setBusyGlobalBg] = useState(false);
  const [view, setView] = useState<'main' | 'ambience'>('main');
  const { colorMode } = theme;

  useEffect(() => {
    if (!open) setView('main');
  }, [open]);

  useEscapeKey(() => {
    if (view === 'ambience') setView('main');
    else onClose();
  }, open);

  useEffect(() => {
    if (!open || mode !== 'popover') return;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target instanceof Node ? event.target : null;
      const element = target instanceof Element ? target : target?.parentElement;
      if (element?.closest('[data-df-select-menu]')) return;
      if (target && (panelRef.current?.contains(target) || anchorRef?.current?.contains(target))) return;
      onClose();
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [open, mode, onClose, anchorRef]);

  const handleUploadGlobalBg = async (file: File) => {
    setBusyGlobalBg(true);
    try {
      const uploaded = await api.uploadAsset('global', file);
      onAmbienceChange({ globalBackground: uploaded.asset.id });
      onToast?.('已更换全局阅读背景');
    } catch (error) {
      onNotice?.({
        id: `ntc_appearance_${Date.now().toString(36)}`,
        level: 'error',
        stage: '外观设置',
        title: '上传全局背景失败',
        detail: error instanceof Error ? error.message : String(error),
        createdAt: Date.now(),
      });
    } finally {
      setBusyGlobalBg(false);
    }
  };

  const resetAppearance = () => {
    onThemeOverrideChange('auto');
    onReadingFontChange('auto');
    onProseScaleChange('md');
    onAmbienceChange({ ...DEFAULT_UI_AMBIENCE });
    onToast?.('已恢复默认阅读外观');
  };

  const resetAmbience = () => {
    onAmbienceChange({ ...DEFAULT_UI_AMBIENCE });
    onToast?.('已恢复默认背景与氛围');
  };

  if (!open) return null;

  const themeOptions = [
    { value: 'auto', label: '跟随作品默认' },
    ...Object.values(THEME_PRESETS).map((preset) => ({ value: preset.id, label: preset.name })),
  ];
  const fontOptions = Object.values(READING_FONT_META).map((font) => ({
    value: font.id,
    label: font.label,
    description: font.desc,
  }));

  const selectWidth = mode === 'sheet' ? 'w-[176px]' : 'w-[148px]';
  const ambienceSummary = ambience.useCoverAsBackdrop
    ? ambience.immersiveChrome
      ? '作品封面 · 沉浸'
      : '作品封面'
    : ambience.globalBackground
      ? ambience.immersiveChrome
        ? '自定义图 · 沉浸'
        : '自定义图'
      : ambience.immersiveChrome
        ? '纯色 · 沉浸'
        : '纯色背景';

  const headerNode =
    view === 'main' ? (
      <div className="flex items-center justify-between gap-2">
        <span
          className={mode === 'sheet' ? 'text-[13px] font-semibold' : 'text-[12px] font-semibold'}
          style={{ color: 'var(--text-main)' }}
        >
          阅读与行为
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={resetAppearance}
            title="恢复默认阅读外观"
            className={mode === 'sheet' ? 'df-btn-ghost h-7 gap-1 px-2 text-[10.5px]' : 'df-btn-ghost h-6 gap-1 px-1.5 text-[10.5px]'}
          >
            <RotateCcw className="h-3 w-3" />
            <span>重置</span>
          </button>
          {mode === 'sheet' && (
            <button
              type="button"
              onClick={onClose}
              className="df-btn-ghost h-7 w-7 p-0"
              aria-label="关闭阅读与行为"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>
    ) : (
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setView('main')}
          aria-label="返回阅读与行为"
          className="flex min-w-0 items-center gap-1 rounded-md py-0.5 pr-1.5 text-left transition-colors hover:bg-[var(--bg-hover)]"
          style={{ color: 'var(--text-main)' }}
        >
          <ChevronLeft className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--text-muted)' }} />
          <span className={mode === 'sheet' ? 'truncate text-[13px] font-semibold' : 'truncate text-[12px] font-semibold'}>
            背景与氛围
          </span>
        </button>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={resetAmbience}
            title="恢复默认背景与氛围"
            className={mode === 'sheet' ? 'df-btn-ghost h-7 px-2 text-[10.5px]' : 'df-btn-ghost h-6 px-1.5 text-[10.5px]'}
          >
            恢复默认
          </button>
          {mode === 'sheet' && (
            <button
              type="button"
              onClick={onClose}
              className="df-btn-ghost h-7 w-7 p-0"
              aria-label="关闭阅读与行为"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>
    );

  const mainContent = (
    <div className={mode === 'popover' ? 'space-y-2.5' : 'space-y-3'}>
      {/* 1. 阅读外观：统一行式键-值对齐 */}
      <div className="space-y-1.5">
        <div className="flex h-7 items-center justify-between gap-2 px-0.5">
          <span className="shrink-0 text-xs" style={{ color: 'var(--text-secondary)' }}>明暗</span>
          <div className="df-segmented">
            {([['dark', '暗夜', Moon], ['light', '浅色', Sun]] as const).map(([value, label, Icon]) => (
              <button
                key={value}
                type="button"
                data-active={colorMode === value ? 'true' : 'false'}
                onClick={(event) => onColorModeToggle(value, { x: event.clientX, y: event.clientY })}
                className="df-segmented-item h-6 px-2.5 text-[11px]"
                style={{
                  color: colorMode === value ? 'var(--accent-primary)' : 'var(--text-muted)',
                  fontWeight: colorMode === value ? 600 : 400,
                }}
              >
                <Icon className="h-3 w-3 shrink-0" />
                <span>{label}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="flex h-7 items-center justify-between gap-2 px-0.5">
          <span className="shrink-0 text-xs" style={{ color: 'var(--text-secondary)' }}>主题</span>
          <DfSelect
            value={themeOverride}
            onChange={(value) => onThemeOverrideChange(value as ThemePresetId | 'auto')}
            options={themeOptions}
            variant="subtle"
            size="xs"
            align="right"
            className={selectWidth}
            title="主题风格"
          />
        </div>

        <div className="flex h-7 items-center justify-between gap-2 px-0.5">
          <span className="shrink-0 text-xs" style={{ color: 'var(--text-secondary)' }}>字体</span>
          <DfSelect
            value={readingFont}
            onChange={(value) => onReadingFontChange(value as ReadingFontOverride)}
            options={fontOptions}
            variant="subtle"
            size="xs"
            align="right"
            className={selectWidth}
            title="正文字体"
          />
        </div>

        <div className="flex h-7 items-center justify-between gap-2 px-0.5">
          <span className="shrink-0 text-xs" style={{ color: 'var(--text-secondary)' }}>字号</span>
          <div className="df-segmented">
            {Object.values(PROSE_SCALE_META).map((scale) => (
              <button
                key={scale.id}
                type="button"
                data-active={proseScale === scale.id ? 'true' : 'false'}
                onClick={() => onProseScaleChange(scale.id)}
                className="df-segmented-item h-6 px-2.5 text-[11px]"
                style={{
                  color: proseScale === scale.id ? 'var(--text-main)' : 'var(--text-muted)',
                  fontWeight: proseScale === scale.id ? 600 : 400,
                }}
              >
                {scale.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="h-px w-full" style={{ background: 'var(--border-subtle)' }} />

      {/* 2. 二级菜单入口：背景与氛围 */}
      <button
        type="button"
        onClick={() => setView('ambience')}
        aria-label="打开背景与氛围设置"
        className="flex h-9 w-full items-center justify-between gap-2 rounded-lg px-2 text-left transition-colors hover:bg-[var(--bg-hover)]"
      >
        <span className="flex min-w-0 items-center gap-2">
          <span
            className="flex h-[22px] w-[22px] shrink-0 items-center justify-center overflow-hidden rounded-md border"
            style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-elevated)', color: 'var(--text-muted)' }}
          >
            {ambience.globalBackground ? (
              <img src={assetUrl(ambience.globalBackground)} alt="" className="h-full w-full object-cover" />
            ) : (
              <ImageIcon className="h-3 w-3" />
            )}
          </span>
          <span className="truncate text-xs font-medium" style={{ color: 'var(--text-main)' }}>
            背景与氛围
          </span>
        </span>
        <span className="flex shrink-0 items-center gap-1 text-[11px]" style={{ color: 'var(--text-muted)' }}>
          <span>{ambienceSummary}</span>
          <ChevronRight className="h-3.5 w-3.5 shrink-0" />
        </span>
      </button>

      <div className="h-px w-full" style={{ background: 'var(--border-subtle)' }} />

      {/* 3. 阅读行为 */}
      <div className="space-y-1.5">
        <div className="flex h-7 items-center justify-between gap-2 px-0.5">
          <span className="shrink-0 text-xs" style={{ color: 'var(--text-secondary)' }}>自动滚动</span>
          <DfSelect
            value={inputSettings.scrollMode}
            onChange={(value) => onInputSettingsChange({ scrollMode: value as UiScrollMode })}
            options={SCROLL_OPTIONS}
            variant="subtle"
            size="xs"
            align="right"
            className={selectWidth}
            title="新回合自动滚动"
          />
        </div>

        {!isMobile && (
          <div className="flex h-7 items-center justify-between gap-2 px-0.5">
            <span className="shrink-0 text-xs" style={{ color: 'var(--text-secondary)' }}>发送键</span>
            <DfSelect
              value={String(inputSettings.enterToSend)}
              onChange={(value) => onInputSettingsChange({ enterToSend: value === 'true' })}
              options={SHORTCUT_OPTIONS}
              variant="subtle"
              size="xs"
              align="right"
              className={selectWidth}
              title="桌面端发送快捷键"
            />
          </div>
        )}
      </div>
    </div>
  );

  const ambienceContent = (
    <div className="space-y-2.5">
      {/* 1. 背景图预览卡 + 平衡操作条 */}
      <div className="space-y-2">
        <div
          className="relative flex h-[84px] w-full items-center justify-center overflow-hidden rounded-xl border text-[11px]"
          style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-elevated)', color: 'var(--text-muted)' }}
        >
          {ambience.globalBackground ? (
            <img
              src={assetUrl(ambience.globalBackground)}
              alt="全局阅读背景"
              className="h-full w-full object-cover"
            />
          ) : (
            <span className="flex items-center gap-1.5">
              <ImageIcon className="h-3.5 w-3.5" />
              <span>纯色主题背景</span>
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={busyGlobalBg}
            onClick={() => globalBgRef.current?.click()}
            className="df-btn-primary h-7 flex-1 px-2.5 text-[11px]"
          >
            {busyGlobalBg ? '上传中…' : ambience.globalBackground ? '更换背景' : '上传背景'}
          </button>
          {ambience.globalBackground && (
            <button
              type="button"
              onClick={() => onAmbienceChange({ globalBackground: null })}
              className="df-btn h-7 shrink-0 px-2.5 text-[11px]"
            >
              恢复纯色
            </button>
          )}
        </div>
      </div>

      {/* 2. 分组滑块卡片 */}
      <div className="df-surface space-y-2.5 rounded-xl p-2.5">
        <RangeRow
          label="背景暗化"
          value={ambience.backdropDim}
          min={0}
          max={90}
          step={2}
          suffix="%"
          onChange={(value) => onAmbienceChange({ backdropDim: value })}
        />
        <RangeRow
          label="背景模糊"
          value={ambience.backdropBlur}
          min={0}
          max={24}
          step={1}
          suffix=" px"
          onChange={(value) => onAmbienceChange({ backdropBlur: value })}
        />
        <RangeRow
          label="卡片不透明度"
          value={ambience.cardOpacity}
          min={60}
          max={100}
          step={2}
          suffix="%"
          onChange={(value) => onAmbienceChange({ cardOpacity: value })}
        />
      </div>

      {/* 3. 背景行为开关 */}
      <div className="df-surface space-y-2.5 rounded-xl px-3 py-2.5">
        <DfSwitch
          checked={ambience.useCoverAsBackdrop}
          onChange={(checked) => onAmbienceChange({ useCoverAsBackdrop: checked })}
          label="使用作品封面作为聊天背景"
          description="优先展示当前作品封面（分大区场景图仍优先）"
        />
        <div className="h-px w-full" style={{ background: 'var(--border-subtle)' }} />
        <DfSwitch
          checked={ambience.immersiveChrome}
          onChange={(checked) => onAmbienceChange({ immersiveChrome: checked })}
          label="全屏沉浸毛玻璃"
          description="聊天页侧栏、顶栏与输入区通透显示"
        />
        <div className="h-px w-full" style={{ background: 'var(--border-subtle)' }} />
        <DfSwitch
          checked={ambience.transparentBubble}
          onChange={(checked) => onAmbienceChange({ transparentBubble: checked })}
          label="透明气泡框"
          description="AI 回复与开场白不显示气泡背景、边框和阴影"
        />
      </div>
    </div>
  );

  const fileInputNode = (
    <input
      ref={globalBgRef}
      type="file"
      accept="image/*"
      className="hidden"
      onChange={(event) => {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (file) void handleUploadGlobalBg(file);
      }}
    />
  );

  if (mode === 'sheet') {
    return createPortal(
      <div className="fixed inset-0 z-[70] flex flex-col justify-end bg-black/50 backdrop-blur-[1px]" onClick={onClose}>
        {fileInputNode}
        <div
          ref={panelRef}
          className="df-popover df-sheet-in flex max-h-[82dvh] flex-col rounded-b-none rounded-t-2xl"
          onClick={(event) => event.stopPropagation()}
        >
          <div className="flex shrink-0 items-center justify-center pb-1 pt-2.5">
            <span className="h-1 w-9 rounded-full" style={{ background: 'var(--border-strong)', opacity: 0.5 }} />
          </div>
          <div
            className="shrink-0 border-b px-4 pb-2.5 pt-1"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            {headerNode}
          </div>
          <div
            className="min-h-0 flex-1 overflow-y-auto px-4 pt-3 text-xs"
            style={{ paddingBottom: 'max(16px, env(safe-area-inset-bottom))' }}
          >
            {view === 'main' ? mainContent : ambienceContent}
          </div>
        </div>
      </div>,
      document.body,
    );
  }

  return (
    <div
      ref={panelRef}
      className="df-popover df-popover-in absolute bottom-full left-2.5 z-50 mb-2 max-h-[calc(100dvh-160px)] w-[272px] overflow-y-auto p-3"
    >
      {fileInputNode}
      <div className="mb-2.5 border-b pb-2" style={{ borderColor: 'var(--border-subtle)' }}>
        {headerNode}
      </div>
      {view === 'main' ? mainContent : ambienceContent}
    </div>
  );
};
