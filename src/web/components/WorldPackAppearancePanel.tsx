import React from 'react';
import { ArrowUpRight, Image as ImageIcon, Monitor, Palette, Puzzle, Type } from 'lucide-react';
import { THEME_PRESETS } from '../../shared/themes.js';
import type {
  ThemePresetId,
  UiColorMode,
  UiFontPreset,
  WorldPackMeta,
} from '../../shared/types.js';
import { UI_DOMAIN_TERMS } from '../domainLabels.js';
import { DfSelect } from './DfSelect.js';
import { DfSwitch } from './DfSwitch.js';
import { WorldPackVisualAssetsSection } from './WorldPackVisualAssetsSection.js';

interface Props {
  meta: WorldPackMeta;
  savedUiConfig?: WorldPackMeta['uiConfig'];
  visualRegions: string[];
  onChange: (next: WorldPackMeta) => void;
  onVisualAssetsSaved: (updatedMeta: WorldPackMeta) => Promise<void> | void;
  onJumpToWidgets: () => void;
  onError: (stage: string, title: string, err: unknown) => void;
  onToast?: (message: string) => void;
}

export const WorldPackAppearancePanel: React.FC<Props> = ({
  meta,
  savedUiConfig,
  visualRegions,
  onChange,
  onVisualAssetsSaved,
  onJumpToWidgets,
  onError,
  onToast,
}) => {
  const patchUi = (patch: Partial<NonNullable<WorldPackMeta['uiConfig']>>) => {
    onChange({
      ...meta,
      uiConfig: { ...(meta.uiConfig || {}), ...patch },
    });
  };

  const patchSidebarLayout = (
    patch: Partial<NonNullable<NonNullable<WorldPackMeta['uiConfig']>['sidebarLayout']>>,
  ) => {
    onChange({
      ...meta,
      uiConfig: {
        ...(meta.uiConfig || {}),
        sidebarLayout: {
          ...(meta.uiConfig?.sidebarLayout || {}),
          ...patch,
        },
      },
    });
  };

  const hiddenSections = meta.uiConfig?.sidebarLayout?.hiddenSections || [];
  const toggleHiddenSection = (key: string, hidden: boolean) => {
    const next = hidden
      ? Array.from(new Set([...hiddenSections, key]))
      : hiddenSections.filter((section) => section !== key);
    patchSidebarLayout({ hiddenSections: next });
  };

  return (
    <div className="flex-1 overflow-y-auto p-3 sm:p-6">
      <div className="mx-auto max-w-5xl space-y-5 text-xs sm:space-y-6">
        {/* 1. 作品默认主题与字体 */}
        <section className="df-card space-y-4 p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-bold" style={{ color: 'var(--accent-primary)' }}>
              <Palette className="h-4 w-4" />
              作品默认主题与字体
            </div>
            <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              仅当玩家在外观弹窗选择「跟随作品默认」时生效
            </span>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="flex flex-col gap-1.5">
              <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>默认视觉主题</span>
              <DfSelect
                value={meta.uiConfig?.themePreset || 'modern_neutral'}
                onChange={(value) => patchUi({ themePreset: value as ThemePresetId })}
                size="sm"
                className="w-full"
                options={Object.values(THEME_PRESETS).map((theme) => ({
                  value: theme.id,
                  label: theme.name,
                  description: theme.description,
                }))}
              />
            </label>

            <label className="flex flex-col gap-1.5">
              <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>默认明暗模式</span>
              <DfSelect
                value={meta.uiConfig?.defaultColorMode || 'dark'}
                onChange={(value) => patchUi({ defaultColorMode: value as UiColorMode })}
                size="sm"
                className="w-full"
                options={[
                  { value: 'dark', label: '深色护眼（推荐）' },
                  { value: 'light', label: '浅色明快' },
                ]}
              />
            </label>

            <label className="flex flex-col gap-1.5">
              <span className="flex items-center gap-1 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                <Type className="h-3 w-3" />
                <span>默认阅读字体</span>
              </span>
              <DfSelect
                value={meta.uiConfig?.fontPreset || 'editorial_sans'}
                onChange={(value) => patchUi({ fontPreset: value as UiFontPreset })}
                size="sm"
                className="w-full"
                options={[
                  { value: 'editorial_sans', label: '人文无衬线（清晰通透）' },
                  { value: 'classic_serif', label: '典雅楷宋（长文浸润）' },
                  { value: 'mono_terminal', label: '冷峻等宽（终端/科幻）' },
                ]}
              />
            </label>
          </div>
        </section>

        {/* 2. 封面与场景氛围图 */}
        <section className="df-card space-y-3 p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-bold" style={{ color: 'var(--accent-primary)' }}>
              <ImageIcon className="h-4 w-4" />
              封面与分大区场景背景
            </div>
            <span
              className="df-pill h-5 px-2 text-[10.5px] font-medium"
              style={{ background: 'var(--accent-secondary-soft)', color: 'var(--accent-secondary)' }}
            >
              上传即生效（独立于底部保存条）
            </span>
          </div>
          <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
            聊天背景优先级链：分大区场景背景 → 作品封面 → 玩家全局背景 → 纯色。
          </p>
          <WorldPackVisualAssetsSection
            worldPackId={meta.id}
            uiConfig={savedUiConfig || meta.uiConfig}
            regions={visualRegions}
            onSaved={onVisualAssetsSaved}
            onError={onError}
            onToast={onToast}
          />
        </section>

        {/* 3. 侧边沙盘显示与隐藏区块 */}
        <section className="df-card space-y-4 p-4 sm:p-5" data-testid="sidebar-layout-config">
          <div className="flex items-center gap-2 text-sm font-bold" style={{ color: 'var(--accent-primary)' }}>
            <Monitor className="h-4 w-4" />
            {UI_DOMAIN_TERMS.interfaceDisplay}
          </div>
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-4">
              <div>
                <div className="text-[11.5px] font-medium">显示年龄标尺</div>
                <div className="mt-0.5 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>仅开启纪年算岁能力时生效</div>
              </div>
              <DfSwitch
                checked={meta.uiConfig?.sidebarLayout?.showAgeClock !== false}
                onChange={(checked) => patchSidebarLayout({ showAgeClock: checked })}
                ariaLabel="显示年龄标尺"
              />
            </div>
            <div className="flex items-center justify-between gap-4">
              <div>
                <div className="text-[11.5px] font-medium">在侧边沙盘顶栏显示主角数值</div>
                <div className="mt-0.5 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>关闭后仍可在人物页查看与调整</div>
              </div>
              <DfSwitch
                checked={meta.uiConfig?.sidebarLayout?.showMetersInHeader !== false}
                onChange={(checked) => patchSidebarLayout({ showMetersInHeader: checked })}
                ariaLabel="在侧边沙盘顶栏显示主角数值"
              />
            </div>
            <div className="flex items-center justify-between gap-4">
              <div>
                <div className="text-[11.5px] font-medium">桌面端冷启动默认展开侧边沙盘</div>
                <div className="mt-0.5 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>仅首次打开时应用，不覆盖手动开关；窄屏始终收起</div>
              </div>
              <DfSwitch
                checked={meta.uiConfig?.sidebarLayout?.defaultDrawerOpen !== false}
                onChange={(checked) => patchSidebarLayout({ defaultDrawerOpen: checked })}
                ariaLabel="桌面端冷启动默认展开侧边沙盘"
              />
            </div>
          </div>

          <div className="border-t pt-3" style={{ borderColor: 'var(--border-subtle)' }}>
            <div className="mb-2 text-[11.5px] font-medium">隐藏侧边沙盘内建页签或区块</div>
            <div className="flex flex-wrap gap-x-4 gap-y-2">
              {([
                ['overview', '概览'],
                ['characters', '人物'],
                ['memory', '记忆'],
                ['canon', '考据'],
                ['age', '年龄标尺'],
              ] as const).map(([key, label]) => (
                <label key={key} className="flex cursor-pointer items-center gap-1.5 text-[11px]">
                  <input
                    type="checkbox"
                    checked={hiddenSections.includes(key)}
                    onChange={(event) => toggleHiddenSection(key, event.target.checked)}
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>
          </div>

          <div
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-[11px]"
            style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
          >
            <span className="flex items-center gap-2" style={{ color: 'var(--text-secondary)' }}>
              <Puzzle className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--accent-primary)' }} />
              <span>需要基于自定义数据面板编写交互式前端微件？</span>
            </span>
            <button
              type="button"
              onClick={onJumpToWidgets}
              className="df-btn h-7 gap-1 px-2.5 text-[11px]"
              style={{ color: 'var(--accent-primary)' }}
            >
              <span>前往 玩法与规则 → 自定义界面微件</span>
              <ArrowUpRight className="h-3 w-3" />
            </button>
          </div>
        </section>
      </div>
    </div>
  );
};
