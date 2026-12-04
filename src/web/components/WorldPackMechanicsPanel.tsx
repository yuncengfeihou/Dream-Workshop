import React from 'react';
import { AlertTriangle, ChevronDown, ChevronRight, Flag, Layers, Plus, Puzzle, Sliders, Zap } from 'lucide-react';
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
  mechanicsOpen: Record<MechanicsPanelKey, boolean>;
  onToggle: (key: MechanicsPanelKey) => void;
  onOpenWidgetEditor: (extension?: WorldPackUiExtension) => void;
  onDeleteWidget: (id: string) => void;
  onToast: (message: string) => void;
}

export const WorldPackMechanicsPanel: React.FC<Props> = ({
  detail,
  meta,
  onChange,
  enabledCapsCount,
  mechanicsOpen,
  onToggle,
  onOpenWidgetEditor,
  onDeleteWidget,
  onToast,
}) => {
  const caps = resolveWorldCapabilities(meta);
  const uiExtensions = detail.meta.uiExtensions || [];
  const characterNames = detail.entities
    .filter((entity) => entity.category === 'character')
    .flatMap((entity) => entity.mvuNames);

  return (
    <div className="flex-1 overflow-y-auto p-3 sm:p-6">
      <div className="mx-auto max-w-5xl space-y-3.5 text-xs">
        <div>
          <div className="text-sm font-bold" style={{ color: 'var(--text-main)' }}>常用玩法配置</div>
          <div className="mt-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
            普通创作大多只需要这里；未开启的功能不会进入 AI 上下文。
          </div>
        </div>

        <section className="df-card overflow-hidden">
          <button
            type="button"
            onClick={() => onToggle('caps')}
            aria-expanded={mechanicsOpen.caps}
            className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition-colors hover:bg-[var(--bg-elevated)]"
          >
            <div className="flex min-w-0 items-center gap-2.5">
              {mechanicsOpen.caps ? <ChevronDown className="h-4 w-4 shrink-0" /> : <ChevronRight className="h-4 w-4 shrink-0" />}
              <Sliders className="h-4 w-4 shrink-0" style={{ color: 'var(--accent-primary)' }} />
              <div className="min-w-0">
                <div className="text-sm font-bold">玩法功能开关（已开 {enabledCapsCount}/7）</div>
                <div className="mt-0.5 truncate text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  数值条、多区、多幕、纪年算岁、动态物品与场所、剧情触发器
                </div>
              </div>
            </div>
            <span className="df-pill h-6 shrink-0 px-2.5 font-mono text-[10.5px]" style={{ background: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' }}>
              {enabledCapsCount}/7
            </span>
          </button>
          {mechanicsOpen.caps && (
            <div className="border-t p-3 sm:p-4" style={{ borderColor: 'var(--border-subtle)' }}>
              <WorldPackCapabilitiesPanel meta={meta} onChange={onChange} onToast={onToast} />
            </div>
          )}
        </section>

        <section className="df-card overflow-hidden">
          <button
            type="button"
            onClick={() => onToggle('directives')}
            aria-expanded={mechanicsOpen.directives}
            className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition-colors hover:bg-[var(--bg-elevated)]"
          >
            <div className="flex min-w-0 items-center gap-2.5">
              {mechanicsOpen.directives ? <ChevronDown className="h-4 w-4 shrink-0" /> : <ChevronRight className="h-4 w-4 shrink-0" />}
              <Flag className="h-4 w-4 shrink-0" style={{ color: 'var(--accent-primary)' }} />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-bold">剧情触发器与多结局（{(meta.storyDirectives || []).length} 条）</span>
                  {!caps.directives && (
                    <span className="df-pill h-5 px-2 text-[10px] font-medium" style={{ background: 'rgba(245, 158, 11, 0.14)', color: 'var(--log-warn)' }}>
                      尚未开启
                    </span>
                  )}
                </div>
                <div className="mt-0.5 truncate text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  满足条件时自动触发事件、切换阶段或进入结局
                </div>
              </div>
            </div>
            <span className="df-pill h-6 shrink-0 px-2.5 font-mono text-[10.5px]" style={{ background: 'var(--bg-elevated)', color: 'var(--text-secondary)' }}>
              {(meta.storyDirectives || []).length} 条
            </span>
          </button>
          {mechanicsOpen.directives && (
            <div className="space-y-4 border-t p-3 sm:p-4" style={{ borderColor: 'var(--border-subtle)' }}>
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
          )}
        </section>

        <div className="pt-3">
          <div className="text-sm font-bold" style={{ color: 'var(--text-main)' }}>进阶与开发者扩展 · 常规创作可跳过</div>
          <div className="mt-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
            只有需要题材专属面板、主动技能或自定义界面时再配置。
          </div>
        </div>

        <section className="df-card overflow-hidden">
          <button
            type="button"
            onClick={() => onToggle('modules')}
            aria-expanded={mechanicsOpen.modules}
            className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition-colors hover:bg-[var(--bg-elevated)]"
          >
            <div className="flex min-w-0 items-center gap-2.5">
              {mechanicsOpen.modules ? <ChevronDown className="h-4 w-4 shrink-0" /> : <ChevronRight className="h-4 w-4 shrink-0" />}
              <Layers className="h-4 w-4 shrink-0" style={{ color: 'var(--accent-primary)' }} />
              <div className="min-w-0">
                <div className="text-sm font-bold">进阶 · 自定义数据面板与宏观账本</div>
                <div className="mt-0.5 truncate text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  题材专属小本子与跨回合重大记录
                </div>
              </div>
            </div>
            <span className="df-pill h-6 shrink-0 px-2.5 font-mono text-[10.5px]" style={{ background: 'var(--bg-elevated)', color: 'var(--text-secondary)' }}>
              {(meta.customModules || []).length + (meta.buckets || []).length} 项
            </span>
          </button>
          {mechanicsOpen.modules && (
            <div className="space-y-4 border-t p-3 sm:p-4" style={{ borderColor: 'var(--border-subtle)' }}>
              <div className="df-surface px-3 py-2.5 text-[11px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                全员通用属性用上面的「数值条」；题材专属的小本子用「自定义数据面板」；宏观大事记用「宏观账本」。
              </div>
              <CustomModulesEditor meta={meta} onChange={onChange} />
              <WorldPackBucketsEditor meta={meta} onChange={onChange} />
            </div>
          )}
        </section>

        <section className="df-card overflow-hidden">
          <button
            type="button"
            onClick={() => onToggle('skills')}
            aria-expanded={mechanicsOpen.skills}
            className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition-colors hover:bg-[var(--bg-elevated)]"
          >
            <div className="flex min-w-0 items-center gap-2.5">
              {mechanicsOpen.skills ? <ChevronDown className="h-4 w-4 shrink-0" /> : <ChevronRight className="h-4 w-4 shrink-0" />}
              <Zap className="h-4 w-4 shrink-0" style={{ color: 'var(--accent-secondary)' }} />
              <div className="min-w-0">
                <div className="text-sm font-bold">进阶 · 主动技能按钮</div>
                <div className="mt-0.5 truncate text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  玩家可主动发起的付费或特殊能力
                </div>
              </div>
            </div>
            <span className="df-pill h-6 shrink-0 px-2.5 font-mono text-[10.5px]" style={{ background: 'var(--bg-elevated)', color: 'var(--text-secondary)' }}>
              {meta.explicitSkills.length} 个
            </span>
          </button>
          {mechanicsOpen.skills && (
            <div className="border-t p-3 sm:p-4" style={{ borderColor: 'var(--border-subtle)' }}>
              <WorldPackExplicitSkillsEditor meta={meta} onChange={onChange} />
            </div>
          )}
        </section>

        <section className="df-card overflow-hidden">
          <div className="flex items-center justify-between gap-2 px-4 py-3.5 transition-colors hover:bg-[var(--bg-elevated)]">
            <button
              type="button"
              onClick={() => onToggle('widgets')}
              aria-expanded={mechanicsOpen.widgets}
              className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
            >
              {mechanicsOpen.widgets ? <ChevronDown className="h-4 w-4 shrink-0" /> : <ChevronRight className="h-4 w-4 shrink-0" />}
              <Puzzle className="h-4 w-4 shrink-0" style={{ color: 'var(--accent-primary)' }} />
              <div className="min-w-0">
                <div className="text-sm font-bold">开发者 · 自定义界面微件</div>
                <div className="mt-0.5 truncate text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  需编写前端代码，普通创作者可直接忽略
                </div>
              </div>
            </button>
            <button type="button" onClick={() => onOpenWidgetEditor()} className="df-btn-primary h-7 px-2.5 text-[11px]">
              <Plus className="h-3.5 w-3.5" />
              新建微件
            </button>
          </div>
          {mechanicsOpen.widgets && (
            <div className="space-y-3 border-t p-4" style={{ borderColor: 'var(--border-subtle)' }}>
              {uiExtensions.length === 0 ? (
                <div className="df-surface flex flex-col items-center gap-2 py-8 text-center text-[11.5px]" style={{ color: 'var(--text-muted)' }}>
                  <div>当前作品尚未添加代码微件。</div>
                  <button type="button" onClick={() => onOpenWidgetEditor()} className="df-btn h-7 px-3 text-[11px]" style={{ color: 'var(--accent-primary)' }}>
                    <Plus className="h-3.5 w-3.5" />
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
          )}
        </section>
      </div>
    </div>
  );
};
