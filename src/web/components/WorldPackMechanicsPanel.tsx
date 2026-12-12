import React from 'react';
import { AlertTriangle, ArrowLeft, Flag, Layers, Puzzle, Sliders, Zap, Plus } from 'lucide-react';
import { resolveWorldCapabilities } from '../../shared/world-capabilities.js';
import type { WorldPackMeta, WorldPackUiExtension } from '../../shared/types.js';
import type { WorldPackDetailPayload } from '../api.js';
import { CustomModulesEditor } from './CustomModulesEditor.js';
import { StoryDirectivesEditor } from './StoryDirectivesEditor.js';
import { WorldPackBucketsEditor } from './WorldPackBucketsEditor.js';
import { WorldPackCapabilitiesPanel } from './WorldPackCapabilitiesPanel.js';
import { WorldPackExplicitSkillsEditor } from './WorldPackExplicitSkillsEditor.js';

export type MechanicsPanelKey = 'caps' | 'modules' | 'directives' | 'skills' | 'widgets';

interface Props {
  detail: WorldPackDetailPayload;
  meta: WorldPackMeta;
  onChange: (next: WorldPackMeta) => void;
  enabledCapsCount: number;
  activePanel: MechanicsPanelKey;
  onActivePanelChange: (key: MechanicsPanelKey) => void;
  isMobile?: boolean;
  mobileView?: 'list' | 'detail';
  onMobileViewChange?: (view: 'list' | 'detail') => void;
  dirty?: boolean;
  saving?: boolean;
  onSave?: () => void;
  onDiscard?: () => void;
  onOpenWidgetEditor: (extension?: WorldPackUiExtension) => void;
  onDeleteWidget: (id: string) => void;
  onToast: (message: string) => void;
}

const PANEL_META: Record<MechanicsPanelKey, { title: string; hint: string; icon: React.ComponentType<{ className?: string }> }> = {
  caps: { title: '玩法功能开关', hint: '7 项正交能力与配套数值、大区、阶段配置', icon: Sliders },
  directives: { title: '剧情触发器与多结局', hint: '满足条件时自动触发事件、切换阶段或进入结局', icon: Flag },
  modules: { title: '自定义面板与宏观账本', hint: '题材专属小本子与跨回合重大记录', icon: Layers },
  skills: { title: '主动技能按钮', hint: '玩家可主动发起的付费或特殊能力', icon: Zap },
  widgets: { title: '自定义界面微件', hint: '需编写前端代码，普通创作者可直接忽略', icon: Puzzle },
};

export const WorldPackMechanicsPanel: React.FC<Props> = ({
  detail,
  meta,
  onChange,
  enabledCapsCount,
  activePanel,
  onActivePanelChange,
  isMobile = false,
  mobileView = 'list',
  onMobileViewChange,
  dirty = false,
  saving = false,
  onSave,
  onDiscard,
  onOpenWidgetEditor,
  onDeleteWidget,
  onToast,
}) => {
  const caps = resolveWorldCapabilities(meta);
  const uiExtensions = detail.meta.uiExtensions || [];
  const characterNames = detail.entities
    .filter((entity) => entity.category === 'character')
    .flatMap((entity) => entity.mvuNames);

  const panelCounts: Record<MechanicsPanelKey, string> = {
    caps: `${enabledCapsCount}/7`,
    directives: `${(meta.storyDirectives || []).length} 条`,
    modules: `${(meta.customModules || []).length + (meta.buckets || []).length} 项`,
    skills: `${meta.explicitSkills.length} 个`,
    widgets: `${uiExtensions.length} 个`,
  };

  const panelEnabled: Record<MechanicsPanelKey, boolean> = {
    caps: enabledCapsCount > 0,
    directives: caps.directives || (meta.storyDirectives || []).length > 0,
    modules: (meta.customModules || []).length > 0 || (meta.buckets || []).length > 0,
    skills: meta.explicitSkills.length > 0,
    widgets: uiExtensions.some((extension) => extension.enabled !== false),
  };

  const selectPanel = (key: MechanicsPanelKey) => {
    onActivePanelChange(key);
    if (isMobile) onMobileViewChange?.('detail');
  };

  const renderDirectory = () => (
    <div className="space-y-1.5 p-2.5">
      {(Object.keys(PANEL_META) as MechanicsPanelKey[]).map((key) => {
        const item = PANEL_META[key];
        const Icon = item.icon;
        const active = activePanel === key;
        return (
          <button
            key={key}
            type="button"
            onClick={() => selectPanel(key)}
            aria-pressed={active}
            className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left transition-colors"
            style={{
              background: active ? 'var(--accent-primary-soft)' : 'transparent',
              color: active ? 'var(--accent-primary)' : 'var(--text-main)',
            }}
          >
            <Icon className="h-4 w-4 shrink-0" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-xs font-semibold">{item.title}</span>
              <span className="mt-0.5 block truncate text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                {item.hint}
              </span>
            </span>
            <span className="flex shrink-0 items-center gap-1.5">
              <span
                className="h-1.5 w-1.5 rounded-full"
                style={{ background: panelEnabled[key] ? 'var(--accent-secondary)' : 'var(--border-strong)' }}
                title={panelEnabled[key] ? '已有配置或已开启' : '未配置'}
              />
              <span className="df-pill h-5 px-1.5 font-mono text-[10px]">{panelCounts[key]}</span>
            </span>
          </button>
        );
      })}
    </div>
  );

  const renderPanel = () => {
    if (activePanel === 'caps') {
      return <WorldPackCapabilitiesPanel meta={meta} onChange={onChange} onToast={onToast} />;
    }
    if (activePanel === 'directives') {
      return (
        <div className="space-y-4">
          {!caps.directives && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs" style={{ borderColor: 'rgba(245, 158, 11, 0.4)', background: 'rgba(245, 158, 11, 0.1)', color: 'var(--log-warn)' }}>
              <span className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                当前作品尚未开启剧情触发器，以下配置暂时不会生效。
              </span>
              <button
                type="button"
                onClick={() => onChange({ ...meta, capabilities: { ...(meta.capabilities || {}), directives: true } })}
                className="df-btn-primary h-7 px-3 text-[11px]"
              >
                立即开启
              </button>
            </div>
          )}
          <StoryDirectivesEditor meta={meta} onChange={onChange} characterNames={characterNames} onToast={onToast} />
        </div>
      );
    }
    if (activePanel === 'modules') {
      return (
        <div className="space-y-4">
          <div className="df-surface px-3 py-2.5 text-[11px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
            全员通用属性用「玩法功能开关」中的数值条；题材专属小本子用「自定义数据面板」；宏观大事记用「宏观账本」。
          </div>
          <CustomModulesEditor meta={meta} onChange={onChange} />
          <WorldPackBucketsEditor meta={meta} onChange={onChange} />
        </div>
      );
    }
    if (activePanel === 'skills') {
      return <WorldPackExplicitSkillsEditor meta={meta} onChange={onChange} />;
    }
    return (
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="text-sm font-bold" style={{ color: 'var(--text-main)' }}>自定义界面微件</div>
            <div className="mt-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
              需编写前端代码，普通创作者可直接忽略。
            </div>
          </div>
          <button type="button" onClick={() => onOpenWidgetEditor()} className="df-btn-primary h-8 px-3 text-xs">
            <Plus className="h-3.5 w-3.5" />
            新建微件
          </button>
        </div>
        {uiExtensions.length === 0 ? (
          <div className="df-surface flex flex-col items-center gap-2 py-10 text-center text-[11.5px]" style={{ color: 'var(--text-muted)' }}>
            <div>当前作品尚未添加代码微件。</div>
            <button type="button" onClick={() => onOpenWidgetEditor()} className="df-btn h-7 px-3 text-[11px]" style={{ color: 'var(--accent-primary)' }}>
              <Plus className="h-3 w-3" />
              新建首个微件
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {uiExtensions.map((extension) => {
              const slotLabel =
                extension.slot === 'sidebar_tab'
                  ? '沙盘页签'
                  : extension.slot === 'action_popover'
                    ? '输入栏浮层'
                    : `<${extension.matchTag || 'tag'}>`;
              return (
                <div key={extension.id} className="df-surface flex flex-col justify-between gap-2.5 p-3.5">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-xs font-semibold">{extension.title}</span>
                      <span className="shrink-0 rounded px-1.5 py-0.5 font-mono text-[11px]" style={{ background: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' }}>
                        {slotLabel}
                      </span>
                    </div>
                    {extension.description && (
                      <p className="mt-1 line-clamp-2 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                        {extension.description}
                      </p>
                    )}
                  </div>
                  <div className="flex items-center justify-between border-t pt-2 text-[10.5px]" style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}>
                    <span>{extension.enabled !== false ? '已启用' : '已停用'}</span>
                    <div className="flex items-center gap-2">
                      <button type="button" onClick={() => onOpenWidgetEditor(extension)} className="font-medium hover:underline" style={{ color: 'var(--accent-primary)' }}>
                        打开工作台
                      </button>
                      <button type="button" onClick={() => onDeleteWidget(extension.id)} className="hover:underline" style={{ color: 'var(--accent-danger)' }}>
                        移除
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  if (isMobile) {
    if (mobileView === 'list') {
      return (
        <div className="flex-1 overflow-y-auto p-3">
          <div className="mb-3 px-1">
            <div className="text-sm font-bold" style={{ color: 'var(--text-main)' }}>玩法机制</div>
            <div className="mt-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
              选择一项进入详情；未开启的功能不会进入 AI 上下文。
            </div>
          </div>
          <div className="df-card overflow-hidden">{renderDirectory()}</div>
        </div>
      );
    }
    return (
      <div className="fixed inset-0 z-[80] flex min-h-0 flex-1 flex-col overflow-hidden" style={{ background: 'var(--bg-panel)' }} data-testid="mobile-mechanics-detail">
        <div className="flex h-14 shrink-0 items-center justify-between gap-2 border-b px-3 py-2" style={{ borderColor: 'var(--border-subtle)' }}>
          <button
            type="button"
            onClick={() => {
              if (dirty) onDiscard?.();
              else onMobileViewChange?.('list');
            }}
            className="df-btn-ghost h-8 min-w-[64px] gap-1 px-2 text-xs"
            style={{ color: dirty ? 'var(--accent-danger)' : 'var(--accent-primary)' }}
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            {dirty ? '放弃' : '返回'}
          </button>
          <span className="flex min-w-0 flex-1 items-center justify-center gap-1.5 text-xs font-semibold">
            <span className="truncate">{PANEL_META[activePanel].title}</span>
            {dirty && <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: 'var(--log-warn)' }} />}
          </span>
          {activePanel === 'widgets' ? (
            <span className="min-w-[64px]" />
          ) : (
            <button
              type="button"
              disabled={saving}
              onClick={onSave}
              className="df-btn-primary h-8 min-w-[64px] px-3 text-xs disabled:opacity-45"
            >
              {saving ? '保存中' : '保存'}
            </button>
          )}
        </div>
        <div className="flex-1 overflow-y-auto p-3">{renderPanel()}</div>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 overflow-hidden">
      <aside className="flex w-60 shrink-0 flex-col border-r" style={{ background: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}>
        <div className="border-b px-3 py-3" style={{ borderColor: 'var(--border-subtle)' }}>
          <div className="text-sm font-bold" style={{ color: 'var(--text-main)' }}>玩法机制</div>
          <div className="mt-0.5 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
            按需配置，未开启的能力不进入上下文。
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">{renderDirectory()}</div>
      </aside>
      <section className="min-w-0 flex-1 overflow-y-auto p-4 sm:p-6">
        <div className="mx-auto max-w-5xl space-y-4 text-xs">
          <div>
            <h2 className="text-sm font-bold" style={{ color: 'var(--text-main)' }}>{PANEL_META[activePanel].title}</h2>
            <p className="mt-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>{PANEL_META[activePanel].hint}</p>
          </div>
          {renderPanel()}
        </div>
      </section>
    </div>
  );
};
