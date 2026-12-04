import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Brain,
  ChevronLeft,
  ChevronRight,
  Compass,
  Library,
  Moon,
  Palette,
  Settings,
  Sparkles,
  Sun,
} from 'lucide-react';
import type { ProseScalePreset, ReadingFontOverride, ResolvedUiTheme } from '../../shared/themes.js';
import type { PipelineNotice, ThemePresetId, UiColorMode } from '../../shared/types.js';
import type { UiAmbienceSettings, UiInputSettings } from '../../shared/ui-state.js';
import type { ThemeTransitionOrigin } from '../theme.js';
import { AppearancePanel } from './AppearancePanel.js';

export type WorkspaceId = 'play' | 'memory' | 'library' | 'studio' | 'settings';

interface Props {
  activeWorkspace: WorkspaceId;
  onSelectWorkspace: (ws: WorkspaceId) => void;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  mobile?: boolean;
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
  badges?: {
    entities?: number;
    openLoops?: number;
    turns?: number;
  };
  aftermathSyncing?: boolean;
  aftermathStage?: string;
  noticeCount?: number;
  hasErrorNotice?: boolean;
  onOpenNoticeHistory?: () => void;
}

type NavGroupId = 'story' | 'manage' | 'system';

const GROUP_LABEL: Record<NavGroupId, string> = {
  story: '当前故事',
  manage: '书库与创作',
  system: '系统',
};

export const NavRail: React.FC<Props> = ({
  activeWorkspace,
  onSelectWorkspace,
  collapsed,
  onToggleCollapsed,
  mobile = false,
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
  badges,
  aftermathSyncing = false,
  aftermathStage = '',
  noticeCount = 0,
  hasErrorNotice = false,
  onOpenNoticeHistory,
}) => {
  const [themeMenuOpen, setThemeMenuOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const { terminology, colorMode } = theme;

  const navItems: Array<{
    id: WorkspaceId;
    group: NavGroupId;
    label: string;
    shortDesc: string;
    mobileLabel: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: number;
  }> = [
    {
      id: 'play',
      group: 'story',
      label: '聊天会话',
      shortDesc: '沉浸式对话阅读与剧情推进',
      mobileLabel: '聊天',
      icon: BookOpen,
      badge: badges?.turns,
    },
    {
      id: 'memory',
      group: 'story',
      label: '剧情档案',
      shortDesc: '剧情记忆、伏笔、角色变化与时间线',
      mobileLabel: '档案',
      icon: Brain,
      badge: badges?.openLoops,
    },
    {
      id: 'library',
      group: 'manage',
      label: '作品书架',
      shortDesc: '作品管理、新建与存档备份',
      mobileLabel: '书架',
      icon: Library,
    },
    {
      id: 'studio',
      group: 'manage',
      label: '创作工坊',
      shortDesc: '世界设定与写作预设调校',
      mobileLabel: '工坊',
      icon: Compass,
      badge: badges?.entities,
    },
    {
      id: 'settings',
      group: 'system',
      label: '系统设置',
      shortDesc: '模型接口、记忆策略与系统诊断',
      mobileLabel: '设置',
      icon: Settings,
    },
  ];

  if (mobile) {
    return (
      <nav
        className="df-bottom-nav df-sheet-in relative z-40 flex shrink-0 items-stretch border-t"
        style={{ background: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
        aria-label="主导航"
      >
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = activeWorkspace === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectWorkspace(item.id)}
              aria-current={active ? 'page' : undefined}
              className="relative flex min-w-0 flex-1 flex-col items-center justify-center gap-1 px-0.5 py-2 transition-colors"
              style={{ color: active ? 'var(--accent-primary)' : 'var(--text-muted)' }}
            >
              <span
                className="relative inline-flex h-6 w-10 items-center justify-center rounded-full transition-colors"
                style={{ background: active ? 'var(--accent-primary-soft)' : 'transparent' }}
              >
                <Icon className="h-[18px] w-[18px]" />
                {item.id === 'memory' && aftermathSyncing && (
                  <span
                    className="absolute left-1.5 top-0.5 h-2 w-2 animate-pulse rounded-full"
                    style={{ background: 'var(--accent-secondary)' }}
                    title={aftermathStage ? `场记同步中 · ${aftermathStage}` : '后台场记同步中'}
                    aria-label="后台场记同步中"
                  />
                )}
                {item.id === 'settings' && noticeCount > 0 && (
                  <span
                    className="absolute right-1.5 top-0.5 h-2 w-2 rounded-full"
                    style={{ background: hasErrorNotice ? '#ef4444' : '#f59e0b' }}
                    title={`有 ${noticeCount} 条异常提醒`}
                    aria-label={`有 ${noticeCount} 条异常提醒`}
                  />
                )}
                {item.badge !== undefined && item.badge > 0 && (
                  <span
                    className="df-pill df-tabular absolute -right-0.5 -top-1 h-3.5 min-w-[14px] px-1 font-mono text-[10.5px]"
                    style={{
                      background: 'var(--accent-primary)',
                      color: 'var(--accent-primary-contrast)',
                    }}
                  >
                    {item.badge > 99 ? '99+' : item.badge}
                  </span>
                )}
              </span>
              <span
                className={`max-w-full truncate text-[10.5px] leading-none ${
                  active ? 'font-semibold' : 'font-medium'
                }`}
              >
                {item.mobileLabel}
              </span>
            </button>
          );
        })}
      </nav>
    );
  }

  return (
    <aside
      className={`df-nav-rail relative z-30 flex h-full shrink-0 flex-col border-r transition-[width] duration-200 ${
        collapsed ? 'w-[60px]' : 'w-[208px]'
      }`}
      style={{
        background: 'var(--bg-panel)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      {/* 极简品牌栏 */}
      <div
        className={`flex h-13 shrink-0 items-center ${
          collapsed ? 'justify-center px-2' : 'justify-between px-4'
        }`}
      >
        <button
          type="button"
          onClick={() => onSelectWorkspace('play')}
          className="flex min-w-0 items-center gap-2.5 text-left transition-opacity hover:opacity-90"
          title={terminology.appName}
        >
          <span
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg"
            style={{
              background: 'var(--accent-primary-soft)',
              color: 'var(--accent-primary)',
            }}
          >
            <Sparkles className="h-3.5 w-3.5" />
          </span>
          {!collapsed && (
            <span
              className="truncate text-[14px] font-semibold tracking-wide"
              style={{ color: 'var(--text-main)' }}
            >
              {terminology.appName}
            </span>
          )}
        </button>
      </div>

      {/* 5 工作区导航（克制分组分隔） */}
      <nav className="flex-1 space-y-0.5 overflow-y-auto px-2.5 py-2" aria-label="主导航">
        {navItems.map((item, idx) => {
          const Icon = item.icon;
          const active = activeWorkspace === item.id;
          const prevGroup = idx > 0 ? navItems[idx - 1].group : null;
          const isNewGroup = prevGroup !== item.group;
          const showSyncPulse = item.id === 'memory' && aftermathSyncing;
          return (
            <React.Fragment key={item.id}>
              {isNewGroup && (
                <div className={idx === 0 ? 'pb-1 pt-0.5' : 'pb-1 pt-3'}>
                  {collapsed ? (
                    idx > 0 && (
                      <div
                        className="mx-2 my-1 h-px"
                        style={{ background: 'var(--border-subtle)' }}
                      />
                    )
                  ) : (
                    <div
                      className="px-3 text-[10px] font-medium tracking-wide"
                      style={{ color: 'var(--text-muted)', opacity: 0.78 }}
                    >
                      {GROUP_LABEL[item.group]}
                    </div>
                  )}
                </div>
              )}
              <button
                type="button"
                onClick={() => onSelectWorkspace(item.id)}
                aria-current={active ? 'page' : undefined}
                title={
                  showSyncPulse
                    ? `${item.label} · 后台场记同步中${aftermathStage ? `（${aftermathStage}）` : ''}`
                    : `${item.label} · ${item.shortDesc}`
                }
                className={`group flex h-9 w-full items-center rounded-lg transition-colors duration-150 ${
                  collapsed ? 'justify-center px-0' : 'justify-between gap-2.5 px-3 text-left'
                }`}
                style={{
                  background: active ? 'var(--accent-primary-soft)' : 'transparent',
                  color: active ? 'var(--accent-primary)' : 'var(--text-secondary)',
                }}
                onMouseEnter={(e) => {
                  if (!active) {
                    e.currentTarget.style.background = 'var(--bg-elevated)';
                    e.currentTarget.style.color = 'var(--text-main)';
                  }
                }}
                onMouseLeave={(e) => {
                  if (!active) {
                    e.currentTarget.style.background = 'transparent';
                    e.currentTarget.style.color = 'var(--text-secondary)';
                  }
                }}
              >
                <span className="relative flex min-w-0 items-center gap-2.5">
                  <Icon className="h-[16px] w-[16px] shrink-0" />
                  {showSyncPulse && collapsed && (
                    <span
                      className="absolute -right-1 -top-1 h-2 w-2 animate-pulse rounded-full"
                      style={{ background: 'var(--accent-secondary)' }}
                    />
                  )}
                  {!collapsed && (
                    <span
                      className={`truncate text-[13px] leading-none ${
                        active ? 'font-semibold' : 'font-medium'
                      }`}
                    >
                      {item.label}
                    </span>
                  )}
                  {showSyncPulse && !collapsed && (
                    <span
                      className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full"
                      style={{ background: 'var(--accent-secondary)' }}
                      title={aftermathStage ? `场记同步中 · ${aftermathStage}` : '后台场记同步中'}
                    />
                  )}
                </span>

                {!collapsed && item.badge !== undefined && item.badge > 0 && (
                  <span
                    className="df-pill df-tabular h-5 min-w-[20px] px-1.5 font-mono text-[10px]"
                    style={{
                      background: active ? 'var(--bg-page)' : 'var(--bg-elevated)',
                      color: active ? 'var(--accent-primary)' : 'var(--text-muted)',
                    }}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            </React.Fragment>
          );
        })}
      </nav>

      {/* 底部告警回看、外观快捷弹层、明暗切换与收起控制 */}
      <div className="relative space-y-1.5 p-2.5">
        {noticeCount > 0 && onOpenNoticeHistory && (
          <button
            type="button"
            onClick={onOpenNoticeHistory}
            title="点击回看本会话全部异常提醒"
            aria-label={`查看异常提醒记录（${noticeCount} 条）`}
            className={`flex h-8 w-full items-center rounded-lg text-xs font-medium transition-opacity hover:opacity-90 ${
              collapsed ? 'justify-center px-0' : 'justify-between px-2.5'
            }`}
            style={{
              background: hasErrorNotice ? 'rgba(239, 68, 68, 0.14)' : 'rgba(245, 158, 11, 0.15)',
              color: hasErrorNotice ? '#ef4444' : '#f59e0b',
            }}
          >
            <span className="flex min-w-0 items-center gap-2">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              {!collapsed && <span className="truncate leading-none">异常提醒</span>}
            </span>
            <span className="df-tabular font-mono text-[10.5px]">
              {collapsed ? (noticeCount > 9 ? '9+' : noticeCount) : noticeCount}
            </span>
          </button>
        )}

        <AppearancePanel
          open={themeMenuOpen}
          onClose={() => setThemeMenuOpen(false)}
          mode="popover"
          theme={theme}
          themeOverride={themeOverride}
          readingFont={readingFont}
          proseScale={proseScale}
          ambience={ambience}
          inputSettings={inputSettings}
          onThemeOverrideChange={onThemeOverrideChange}
          onColorModeToggle={onColorModeToggle}
          onReadingFontChange={onReadingFontChange}
          onProseScaleChange={onProseScaleChange}
          onAmbienceChange={onAmbienceChange}
          onInputSettingsChange={onInputSettingsChange}
          onToast={onToast}
          onNotice={onNotice}
          anchorRef={triggerRef}
        />

        <button
          ref={triggerRef}
          type="button"
          onClick={() => setThemeMenuOpen((v) => !v)}
          title="阅读与行为设置"
          aria-label="阅读与行为设置"
          className={`flex h-8 w-full items-center rounded-lg px-2.5 text-xs transition-colors ${
            collapsed ? 'justify-center px-0' : 'justify-between'
          }`}
          style={{
            background: themeMenuOpen ? 'var(--accent-primary-soft)' : 'transparent',
            color: themeMenuOpen ? 'var(--accent-primary)' : 'var(--text-secondary)',
          }}
          onMouseEnter={(e) => {
            if (!themeMenuOpen) e.currentTarget.style.background = 'var(--bg-elevated)';
          }}
          onMouseLeave={(e) => {
            if (!themeMenuOpen) e.currentTarget.style.background = 'transparent';
          }}
        >
          <span className="flex min-w-0 items-center gap-2">
            <Palette className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--accent-primary)' }} />
            {!collapsed && <span className="truncate leading-none font-medium">{theme.preset.name}</span>}
          </span>
          {!collapsed && (
            <span className="flex items-center gap-1">
              {theme.preset.swatches.slice(1).map((hex, i) => (
                <span key={i} className="h-2 w-2 rounded-full" style={{ background: hex }} />
              ))}
            </span>
          )}
        </button>

        <div className={`flex gap-1 ${collapsed ? 'flex-col' : 'flex-row'}`}>
          <button
            type="button"
            onClick={(e) =>
              onColorModeToggle(colorMode === 'dark' ? 'light' : 'dark', {
                x: e.clientX,
                y: e.clientY,
              })
            }
            title={colorMode === 'dark' ? '切换浅色' : '切换暗夜'}
            aria-label={colorMode === 'dark' ? '切换浅色' : '切换暗夜'}
            className="df-btn-ghost h-8 flex-1 px-2.5 text-xs"
          >
            {colorMode === 'dark' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
            {!collapsed && <span className="leading-none">{colorMode === 'dark' ? '切换浅色' : '切换暗夜'}</span>}
          </button>

          <button
            type="button"
            onClick={onToggleCollapsed}
            title={collapsed ? '展开左侧导航栏' : '收起导航栏'}
            aria-label={collapsed ? '展开左侧导航栏' : '收起导航栏'}
            className="df-btn-ghost h-8 w-8 shrink-0 p-0"
          >
            {collapsed ? <ChevronRight className="h-3.5 w-3.5" /> : <ChevronLeft className="h-3.5 w-3.5" />}
          </button>
        </div>
      </div>
    </aside>
  );
};
