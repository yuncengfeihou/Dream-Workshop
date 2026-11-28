import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { ArrowRight, Moon, Sun, Type, X } from 'lucide-react';
import {
  PROSE_SCALE_META,
  READING_FONT_META,
  THEME_PRESETS,
  type ProseScalePreset,
  type ReadingFontOverride,
  type ResolvedUiTheme,
} from '../../shared/themes.js';
import type { ThemePresetId, UiColorMode } from '../../shared/types.js';
import type { UiAmbienceSettings, UiInputSettings } from '../../shared/ui-state.js';
import type { ThemeTransitionOrigin } from '../theme.js';

interface Props {
  open: boolean;
  onClose: () => void;
  mode: 'popover' | 'sheet';
  isMobile?: boolean;
  theme: ResolvedUiTheme;
  themeOverride: ThemePresetId | 'auto';
  readingFont: ReadingFontOverride;
  proseScale: ProseScalePreset;
  onThemeOverrideChange: (val: ThemePresetId | 'auto', origin?: ThemeTransitionOrigin) => void;
  onColorModeToggle: (mode: UiColorMode, origin?: ThemeTransitionOrigin) => void;
  onReadingFontChange: (font: ReadingFontOverride) => void;
  onProseScaleChange: (scale: ProseScalePreset) => void;
  ambience: UiAmbienceSettings;
  onAmbienceChange: (patch: Partial<UiAmbienceSettings>) => void;
  inputSettings: UiInputSettings;
  onInputSettingsChange: (patch: Partial<UiInputSettings>) => void;
  onOpenFullAppearance: () => void;
  anchorRef?: React.RefObject<HTMLElement | null>;
}

export const AppearancePanel: React.FC<Props> = ({
  open,
  onClose,
  mode,
  theme,
  themeOverride,
  readingFont,
  proseScale,
  onThemeOverrideChange,
  onColorModeToggle,
  onReadingFontChange,
  onProseScaleChange,
  ambience,
  onAmbienceChange,
  inputSettings,
  onInputSettingsChange,
  onOpenFullAppearance,
  anchorRef,
}) => {
  const panelRef = useRef<HTMLDivElement>(null);
  const { colorMode } = theme;

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);

    if (mode === 'popover') {
      const onPointerDown = (ev: MouseEvent) => {
        const target = ev.target as Node | null;
        if (
          target &&
          (panelRef.current?.contains(target) || anchorRef?.current?.contains(target))
        ) {
          return;
        }
        onClose();
      };
      document.addEventListener('mousedown', onPointerDown);
      return () => {
        document.removeEventListener('keydown', onKeyDown);
        document.removeEventListener('mousedown', onPointerDown);
      };
    }

    return () => {
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open, mode, onClose, anchorRef]);

  if (!open) return null;

  const content = (
    <div className={mode === 'popover' ? 'space-y-2.5' : 'space-y-3.5'}>
      {/* 明暗模式 */}
      <div className="flex items-center justify-between gap-2 px-0.5">
        <span className="text-[11px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
          明暗模式
        </span>
        <div className="df-segmented">
          {(
            [
              ['dark', '暗夜', Moon],
              ['light', '浅色', Sun],
            ] as const
          ).map(([m, label, Icon]) => (
            <button
              key={m}
              type="button"
              data-active={colorMode === m ? 'true' : 'false'}
              onClick={(e) => onColorModeToggle(m, { x: e.clientX, y: e.clientY })}
              className="df-segmented-item h-6 px-2.5 text-[11px]"
              style={{
                color: colorMode === m ? 'var(--accent-primary)' : 'var(--text-muted)',
                fontWeight: colorMode === m ? 600 : 400,
              }}
            >
              <Icon className="h-3 w-3 shrink-0" />
              <span>{label}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="h-px w-full" style={{ background: 'var(--border-subtle)' }} />

      {/* 主题风格 */}
      <div>
        <div className="mb-2 flex items-center justify-between px-0.5">
          <span className="text-[11px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
            主题风格
          </span>
          <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
            {themeOverride === 'auto' ? '跟随作品默认' : theme.preset.name}
          </span>
        </div>
        <div className="space-y-0.5">
          <button
            type="button"
            onClick={(e) => onThemeOverrideChange('auto', { x: e.clientX, y: e.clientY })}
            className="flex h-8 w-full items-center justify-between rounded-lg px-2.5 text-left text-xs transition-colors"
            style={{
              background: themeOverride === 'auto' ? 'var(--accent-primary-soft)' : 'transparent',
              color: themeOverride === 'auto' ? 'var(--accent-primary)' : 'var(--text-main)',
            }}
          >
            <span className="font-medium leading-none">跟随作品默认</span>
            <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
              默认
            </span>
          </button>
          {Object.values(THEME_PRESETS).map((tp) => {
            const selected = themeOverride === tp.id;
            return (
              <button
                key={tp.id}
                type="button"
                onClick={(e) => onThemeOverrideChange(tp.id, { x: e.clientX, y: e.clientY })}
                className="flex h-8 w-full items-center justify-between rounded-lg px-2.5 text-left text-xs transition-colors"
                style={{
                  background: selected ? 'var(--accent-primary-soft)' : 'transparent',
                  color: selected ? 'var(--accent-primary)' : 'var(--text-main)',
                }}
              >
                <span className="font-medium leading-none">{tp.name}</span>
                <span className="flex items-center gap-1">
                  {tp.swatches.map((hex, i) => (
                    <span
                      key={i}
                      className="h-2.5 w-2.5 rounded-full"
                      style={{
                        background: hex,
                        boxShadow: 'inset 0 0 0 1px rgba(255,255,255,0.16)',
                      }}
                    />
                  ))}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="h-px w-full" style={{ background: 'var(--border-subtle)' }} />

      {/* 正文字体 */}
      <div>
        <div
          className="mb-2 flex items-center gap-1.5 px-0.5 text-[11px] font-semibold"
          style={{ color: 'var(--text-secondary)' }}
        >
          <Type className="h-3 w-3" style={{ color: 'var(--accent-primary)' }} />
          <span>正文字体</span>
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          {Object.values(READING_FONT_META).map((rf) => {
            const active = readingFont === rf.id;
            return (
              <button
                key={rf.id}
                type="button"
                title={rf.desc}
                onClick={() => onReadingFontChange(rf.id)}
                className="flex h-8 items-center justify-center rounded-lg px-2 text-xs transition-colors"
                style={{
                  background: active ? 'var(--accent-primary-soft)' : 'var(--bg-elevated)',
                  color: active ? 'var(--accent-primary)' : 'var(--text-secondary)',
                  fontWeight: active ? 600 : 400,
                  fontFamily: rf.family || 'var(--font-sans)',
                }}
              >
                {rf.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* 正文字号 */}
      <div className="flex items-center justify-between gap-2 px-0.5">
        <span className="text-[11px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
          正文字号
        </span>
        <div className="df-segmented">
          {Object.values(PROSE_SCALE_META).map((sc) => (
            <button
              key={sc.id}
              type="button"
              data-active={proseScale === sc.id ? 'true' : 'false'}
              onClick={() => onProseScaleChange(sc.id)}
              className="df-segmented-item h-6 px-2.5 text-[11px]"
              style={{
                color: proseScale === sc.id ? 'var(--text-main)' : 'var(--text-muted)',
                fontWeight: proseScale === sc.id ? 600 : 400,
              }}
            >
              {sc.label}
            </button>
          ))}
        </div>
      </div>

      {/* 新回合滚动方式 */}
      <div className="flex items-center justify-between gap-2 px-0.5">
        <span className="text-[11px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
          新章滚动
        </span>
        <div className="df-segmented">
          {(
            [
              ['lock_turn_start', '锁定开头', '发送后停在新章开头，边看边写不剧透结尾'],
              ['snap_start_on_done', '完结回顶', '生成时跟随底部，完毕后回到本章开头'],
              ['follow_bottom', '跟随底部', '生成与完毕后始终停在底部'],
            ] as const
          ).map(([scrollMode, label, tip]) => (
            <button
              key={scrollMode}
              type="button"
              data-active={inputSettings.scrollMode === scrollMode ? 'true' : 'false'}
              onClick={() => onInputSettingsChange({ scrollMode })}
              title={tip}
              className="df-segmented-item h-6 px-1.5 text-[10px]"
              style={{
                color: inputSettings.scrollMode === scrollMode ? 'var(--text-main)' : 'var(--text-muted)',
                fontWeight: inputSettings.scrollMode === scrollMode ? 600 : 400,
              }}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-1.5 px-0.5">
        <label className="flex cursor-pointer items-center justify-between gap-2 text-[11px]">
          <span style={{ color: 'var(--text-secondary)' }}>引用文本双色区分</span>
          <input
            type="checkbox"
            checked={ambience.quoteHighlight}
            onChange={(e) => onAmbienceChange({ quoteHighlight: e.target.checked })}
          />
        </label>
        <label className="flex cursor-pointer items-center justify-between gap-2 text-[11px]">
          <span style={{ color: 'var(--text-secondary)' }}>聊天页全屏沉浸通透</span>
          <input
            type="checkbox"
            checked={ambience.immersiveChrome}
            onChange={(e) => onAmbienceChange({ immersiveChrome: e.target.checked })}
          />
        </label>
      </div>

      <div className="h-px w-full" style={{ background: 'var(--border-subtle)' }} />

      <button
        type="button"
        onClick={() => {
          onClose();
          onOpenFullAppearance();
        }}
        className="flex h-8 w-full items-center justify-between rounded-lg px-2 text-xs font-medium transition-colors hover:bg-[var(--bg-elevated)]"
        style={{ color: 'var(--accent-primary)' }}
      >
        <span>更多背景与阅读设置</span>
        <ArrowRight className="h-3.5 w-3.5" />
      </button>
    </div>
  );

  if (mode === 'sheet') {
    return createPortal(
      <div
        className="fixed inset-0 z-[70] flex flex-col justify-end bg-black/50 backdrop-blur-[1px]"
        onClick={onClose}
      >
        <div
          ref={panelRef}
          className="df-popover df-sheet-in flex max-h-[82dvh] flex-col rounded-b-none rounded-t-2xl"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex shrink-0 items-center justify-center pb-1 pt-2.5">
            <span
              className="h-1 w-9 rounded-full"
              style={{ background: 'var(--border-strong)', opacity: 0.5 }}
            />
          </div>
          <div
            className="flex shrink-0 items-center justify-between border-b px-4 pb-2.5 pt-1"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <span className="text-[13px] font-semibold" style={{ color: 'var(--text-main)' }}>
              阅读外观
            </span>
            <button
              type="button"
              onClick={onClose}
              className="df-btn-ghost h-7 w-7 p-0"
              aria-label="关闭阅读外观"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div
            className="min-h-0 flex-1 overflow-y-auto px-4 pt-3.5 text-xs"
            style={{ paddingBottom: 'max(16px, env(safe-area-inset-bottom))' }}
          >
            {content}
          </div>
        </div>
      </div>,
      document.body,
    );
  }

  return (
    <div
      ref={panelRef}
      className="df-popover df-popover-in absolute bottom-full left-2.5 z-50 mb-2 max-h-[calc(100vh-110px)] w-[272px] overflow-y-auto p-3"
    >
      {content}
    </div>
  );
};
