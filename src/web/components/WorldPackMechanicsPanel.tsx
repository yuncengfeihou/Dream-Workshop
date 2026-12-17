import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Eye,
  Flag,
  Layers,
  Plus,
  Puzzle,
  ShieldCheck,
  Trash2,
  Zap,
} from 'lucide-react';
import { resolveWorldCapabilities } from '../../shared/world-capabilities.js';
import type {
  GuardrailRule,
  WorldPackMeta,
  WorldPackUiExtension,
} from '../../shared/types.js';
import type { WorldPackDetailPayload } from '../api.js';
import { CustomModulesEditor } from './CustomModulesEditor.js';
import { DfSelect } from './DfSelect.js';
import { DfSwitch } from './DfSwitch.js';
import { StoryDirectivesEditor } from './StoryDirectivesEditor.js';
import { WorldPackBucketsEditor } from './WorldPackBucketsEditor.js';
import { WorldPackCapabilitiesPanel } from './WorldPackCapabilitiesPanel.js';
import { WorldPackExplicitSkillsEditor } from './WorldPackExplicitSkillsEditor.js';

export type MechanicsPanelKey =
  | 'metrics'
  | 'time_world'
  | 'world_entities'
  | 'directives'
  | 'skills'
  | 'modules'
  | 'rules'
  | 'widgets';

const ADVANCED_KEYS: MechanicsPanelKey[] = ['skills', 'modules', 'rules', 'widgets'];

const HIDDEN_SECTION_OPTIONS: Array<{
  key: 'overview' | 'characters' | 'memory' | 'canon';
  label: string;
}> = [
  { key: 'overview', label: '概览' },
  { key: 'characters', label: '人物' },
  { key: 'memory', label: '记忆' },
  { key: 'canon', label: '考据' },
];

interface Props {
  detail: WorldPackDetailPayload;
  meta: WorldPackMeta;
  savedRegionAssets?: Record<string, string>;
  regionAssetsDraft?: Record<string, string>;
  onRegionAssetsDraftChange?: (next: Record<string, string>) => void;
  jevConfigured?: boolean | null;
  onChange: (next: WorldPackMeta) => void;
  onVisualAssetsSaved?: (
    updatedMeta: WorldPackMeta,
    draftSync?: { key: string; value: string | null } | { replaceAll: Record<string, string> },
  ) => Promise<void> | void;
  onError?: (stage: string, title: string, err: unknown) => void;
  activePanel: MechanicsPanelKey;
  focusNonce?: number;
  onOpenSimulator?: () => void;
  onOpenWidgetEditor: (extension?: WorldPackUiExtension) => void;
  onDeleteWidget: (id: string) => void;
  onOpenTextRules?: () => void;
  onToast: (message: string) => void;
}

function AdvancedCard(props: {
  cardKey: string;
  icon: React.ComponentType<{ className?: string; style?: React.CSSProperties }>;
  title: string;
  hint: string;
  badge?: string;
  children: React.ReactNode;
}) {
  const Icon = props.icon;
  return (
    <section
      data-mechanics-card={props.cardKey}
      className="df-card space-y-3 p-3.5 sm:p-4"
      style={{ borderColor: 'var(--border-subtle)' }}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 items-start gap-2">
          <Icon className="mt-0.5 h-4 w-4 shrink-0" style={{ color: 'var(--accent-primary)' }} />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold" style={{ color: 'var(--text-main)' }}>
              <span>{props.title}</span>
              {props.badge && (
                <span className="df-pill h-4.5 px-1.5 text-[10px] font-medium" style={{ background: 'var(--bg-elevated)', color: 'var(--text-muted)' }}>
                  {props.badge}
                </span>
              )}
            </div>
            <p className="mt-0.5 text-[10.5px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
              {props.hint}
            </p>
          </div>
        </div>
      </div>
      {props.children}
    </section>
  );
}

export const WorldPackMechanicsPanel: React.FC<Props> = ({
  detail,
  meta,
  savedRegionAssets,
  regionAssetsDraft,
  onRegionAssetsDraftChange,
  jevConfigured = null,
  onChange,
  onVisualAssetsSaved,
  onError,
  onOpenSimulator,
  activePanel,
  focusNonce = 0,
  onOpenTextRules,
  onOpenWidgetEditor,
  onDeleteWidget,
  onToast,
}) => {
  const caps = resolveWorldCapabilities(meta);
  const uiExtensions = detail.meta.uiExtensions || [];
  const characterNames = detail.entities
    .filter((entity) => entity.category === 'character')
    .flatMap((entity) => entity.mvuNames);
  const guardrailEnabled = meta.guardrailEnabled ?? meta.guardrailRules.length > 0;
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [directiveCleanupOpen, setDirectiveCleanupOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (ADVANCED_KEYS.includes(activePanel)) setAdvancedOpen(true);
    const raf = window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        const el = containerRef.current?.querySelector<HTMLElement>(
          `[data-mechanics-card="${activePanel}"]`,
        );
        el?.scrollIntoView({ block: 'start', behavior: 'smooth' });
      });
    });
    return () => window.cancelAnimationFrame(raf);
  }, [activePanel, focusNonce]);

  const patchGuidance = (chroniclerExtraRules: string) => {
    const nextGuidance = { ...(meta.narrativeGuidance || {}) };
    if (chroniclerExtraRules.trim()) nextGuidance.chroniclerExtraRules = chroniclerExtraRules;
    else delete nextGuidance.chroniclerExtraRules;
    onChange({ ...meta, narrativeGuidance: nextGuidance });
  };

  const updateGuardrail = (index: number, patch: Partial<GuardrailRule>) => {
    const next = [...meta.guardrailRules];
    next[index] = { ...next[index], ...patch };
    onChange({ ...meta, guardrailRules: next });
  };

  const hiddenSections = meta.uiConfig?.sidebarLayout?.hiddenSections || [];
  const toggleHiddenSection = (key: (typeof HIDDEN_SECTION_OPTIONS)[number]['key'], hidden: boolean) => {
    const next = hidden
      ? Array.from(new Set([...hiddenSections, key]))
      : hiddenSections.filter((section) => section !== key);
    const nextUi = { ...(meta.uiConfig || {}) };
    if (next.length > 0) nextUi.sidebarLayout = { hiddenSections: next };
    else delete nextUi.sidebarLayout;
    onChange({ ...meta, uiConfig: nextUi });
  };

  const directiveCount = (meta.storyDirectives || []).length;
  const widgetsEnabledCount = uiExtensions.filter((extension) => extension.enabled !== false).length;

  return (
    <div ref={containerRef} className="flex-1 overflow-y-auto p-3 sm:p-6" data-testid="worldpack-mechanics-panel">
      <div className="mx-auto max-w-5xl space-y-4 text-xs">
        <div>
          <div className="text-sm font-bold" style={{ color: 'var(--text-main)' }}>玩法与规则</div>
          <p className="mt-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
            常用玩法 4 张卡片按需开启；未开启的能力不进入 AI 上下文。纯剧情作品可直接跳过进阶扩展。
          </p>
        </div>

        {/* 常用玩法：3 张能力卡（指标 / 时间阶段大区 / 动态世界追踪） */}
        <WorldPackCapabilitiesPanel
          meta={meta}
          savedRegionAssets={savedRegionAssets}
          savedRegionNames={(detail.meta.regions || []).map((r) => (r.name || '').trim()).filter(Boolean)}
          regionAssetsDraft={regionAssetsDraft}
          onChange={onChange}
          onRegionAssetsDraftChange={onRegionAssetsDraftChange}
          onVisualAssetsSaved={onVisualAssetsSaved}
          onError={onError}
          onToast={onToast}
        />

        {/* 常用玩法卡 4：剧情触发与多结局 */}
        <section
          data-mechanics-card="directives"
          className="df-card space-y-3 p-3.5 sm:p-4"
          style={{ borderColor: caps.directives ? 'var(--border-strong)' : 'var(--border-subtle)' }}
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="flex min-w-0 items-start gap-2">
              <Flag
                className="mt-0.5 h-4 w-4 shrink-0"
                style={{ color: caps.directives ? 'var(--accent-primary)' : 'var(--text-muted)' }}
              />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold" style={{ color: 'var(--text-main)' }}>
                  <span>剧情触发与多结局</span>
                  <span
                    className="df-pill h-4.5 px-1.5 text-[10px] font-medium"
                    style={{
                      background: caps.directives ? 'var(--accent-secondary-soft)' : 'var(--bg-elevated)',
                      color: caps.directives ? 'var(--accent-secondary)' : 'var(--text-muted)',
                    }}
                  >
                    {caps.directives ? '已开启' : '已关闭'}
                  </span>
                  <span className="df-pill h-4.5 px-1.5 font-mono text-[10px]" style={{ background: 'var(--bg-elevated)', color: 'var(--text-muted)' }}>
                    {directiveCount} 条
                  </span>
                </div>
                <p className="mt-0.5 text-[10.5px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                  满足条件时自动触发事件、切换阶段或进入结局；出稿前可先用规则试演台做 0 模型确定性验证。
                </p>
              </div>
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              {onOpenSimulator && (
                <button
                  type="button"
                  onClick={onOpenSimulator}
                  className="df-btn h-7 gap-1 px-2.5 text-[11px]"
                  style={{ color: 'var(--accent-primary)' }}
                >
                  <Eye className="h-3 w-3" />
                  <span>规则试演台</span>
                </button>
              )}
              <DfSwitch
                checked={caps.directives}
                onChange={(checked) =>
                  onChange({ ...meta, capabilities: { ...(meta.capabilities || {}), directives: checked } })
                }
                ariaLabel="开启剧情触发器与多结局"
              />
            </div>
          </div>

          {caps.directives ? (
            <StoryDirectivesEditor meta={meta} onChange={onChange} characterNames={characterNames} onToast={onToast} />
          ) : directiveCount > 0 || directiveCleanupOpen ? (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                <span>已关闭（保留配置 · {directiveCount} 条指令）：运行时不会求值，可展开清理旧条目</span>
                <button
                  type="button"
                  onClick={() => setDirectiveCleanupOpen((value) => !value)}
                  className="df-btn-ghost h-5 shrink-0 px-1.5 text-[10px]"
                  style={{ color: 'var(--accent-primary)' }}
                >
                  {directiveCleanupOpen ? '收起保留配置' : '展开清理保留配置'}
                </button>
              </div>
              {directiveCleanupOpen && (
                <StoryDirectivesEditor meta={meta} onChange={onChange} characterNames={characterNames} onToast={onToast} />
              )}
            </div>
          ) : null}
        </section>

        {/* 进阶扩展（默认折叠组） */}
        <section className="overflow-hidden rounded-xl border" style={{ borderColor: 'var(--border-subtle)' }}>
          <button
            type="button"
            data-testid="mechanics-advanced-toggle"
            aria-expanded={advancedOpen}
            onClick={() => setAdvancedOpen((value) => !value)}
            className="flex w-full flex-wrap items-center justify-between gap-2 px-3.5 py-3 text-left"
            style={{ background: 'var(--bg-elevated)' }}
          >
            <span className="flex items-center gap-1.5 text-xs font-semibold" style={{ color: 'var(--text-main)' }}>
              {advancedOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
              <span>进阶扩展（纯剧情或常规体验卡可直接跳过）</span>
            </span>
            <span className="flex flex-wrap items-center gap-1.5 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
              <span>主动技能 {meta.explicitSkills.length}</span>
              <span>·</span>
              <span>模块/账本 {(meta.customModules || []).length + (meta.buckets || []).length}</span>
              <span>·</span>
              <span>规则 {meta.guardrailRules.length + (meta.narrativeGuidance?.chroniclerExtraRules?.trim() ? 1 : 0)}</span>
              <span>·</span>
              <span>微件 {widgetsEnabledCount}/{uiExtensions.length}</span>
            </span>
          </button>

          {advancedOpen && (
            <div className="space-y-3 border-t p-3 sm:p-4" style={{ borderColor: 'var(--border-subtle)' }}>
              <AdvancedCard
                cardKey="skills"
                icon={Zap}
                title="主动技能"
                hint="玩家可主动发起的付费或特殊能力，作为可选按钮出现在行动区。"
              >
                <WorldPackExplicitSkillsEditor meta={meta} onChange={onChange} />
              </AdvancedCard>

              <AdvancedCard
                cardKey="modules"
                icon={Layers}
                title="自定义数据面板与宏观账本"
                hint="题材专属小本子（kv_map / metric_map / item_list）与跨回合重大记录。"
              >
                <div className="space-y-3">
                  <CustomModulesEditor meta={meta} onChange={onChange} />
                  <WorldPackBucketsEditor meta={meta} onChange={onChange} />
                </div>
              </AdvancedCard>

              <AdvancedCard
                cardKey="rules"
                icon={ShieldCheck}
                title="后台规则与事后质检护栏"
                hint="后台场记补充抽取规则与语义路由/逻辑模型事后质检；不占用正文主笔槽位。"
              >
                <div className="space-y-4">
                  <section className="df-surface space-y-2.5 p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-xs font-semibold" style={{ color: 'var(--text-main)' }}>
                        后台场记状态结算补充规则
                      </div>
                      <span className="df-pill h-5 px-2 text-[10px]" style={{ background: 'var(--accent-secondary-soft)', color: 'var(--accent-secondary)' }}>
                        作用对象：仅后台场记（不占正文主笔槽位）
                      </span>
                    </div>
                    <textarea
                      rows={3}
                      value={meta.narrativeGuidance?.chroniclerExtraRules || ''}
                      onChange={(event) => patchGuidance(event.target.value)}
                      placeholder="例如：特殊资源扣减口径、人物状态结算注意事项（不会进入主笔正文提示词）"
                      className="df-input w-full p-2.5 text-xs"
                    />
                  </section>

                  <section className="df-surface space-y-3 p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-semibold" style={{ color: 'var(--text-main)' }}>
                          事后质检护栏（{meta.guardrailRules.length} 条）
                        </span>
                        <span className="df-pill h-5 px-2 text-[10px]" style={{ background: 'var(--bg-panel)', color: 'var(--text-muted)' }}>
                          作用对象：语义路由 Jev 复查 + 逻辑模型定向精修
                        </span>
                      </div>
                      <DfSwitch
                        checked={guardrailEnabled}
                        onChange={(checked) => onChange({ ...meta, guardrailEnabled: checked })}
                        ariaLabel="开启事后质检护栏"
                      />
                    </div>

                    {guardrailEnabled && jevConfigured === false && (
                      <div className="flex items-start gap-2 rounded-xl px-3 py-2 text-[11px]" style={{ background: 'rgba(245, 158, 11, 0.1)', color: 'var(--log-warn)' }}>
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        尚未在「系统设置 → 模型与记忆」中配置 Jev 密钥，当前无法执行事后自动复查。
                      </div>
                    )}

                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() =>
                          onChange({
                            ...meta,
                            guardrailEnabled: true,
                            guardrailRules: [
                              ...meta.guardrailRules,
                              {
                                key: `rule_${Date.now().toString(36)}`,
                                label: '新增护栏检测项',
                                severity: 'warn',
                                instructions: '描述需要自动检查的违禁或人物走形行为……',
                              },
                            ],
                          })
                        }
                        className="df-btn h-7 px-2.5 text-[11px]"
                      >
                        <Plus className="h-3 w-3" />
                        <span>添加护栏</span>
                      </button>
                    </div>

                    {meta.guardrailRules.map((rule, index) => (
                      <div
                        key={`${rule.key}-${index}`}
                        className="space-y-2 rounded-xl border p-3"
                        style={{ background: 'var(--bg-panel)', borderColor: 'var(--border-subtle)', opacity: guardrailEnabled ? 1 : 0.6 }}
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            value={rule.label}
                            onChange={(event) => updateGuardrail(index, { label: event.target.value })}
                            className="df-input flex-1 px-2.5 py-1 text-xs font-medium"
                          />
                          <DfSelect
                            value={rule.severity}
                            onChange={(value) => updateGuardrail(index, { severity: value === 'error' ? 'error' : 'warn' })}
                            size="sm"
                            className="w-32"
                            options={[
                              { value: 'error', label: '严重拦截' },
                              { value: 'warn', label: '温和提醒' },
                            ]}
                          />
                          <button
                            type="button"
                            onClick={() =>
                              onChange({
                                ...meta,
                                guardrailRules: meta.guardrailRules.filter((_, itemIndex) => itemIndex !== index),
                              })
                            }
                            className="df-btn-ghost df-btn-ghost-danger h-7 w-7 p-0"
                            aria-label="删除护栏规则"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                        <textarea
                          rows={2}
                          value={rule.instructions}
                          onChange={(event) => updateGuardrail(index, { instructions: event.target.value })}
                          className="df-input w-full p-2 text-xs"
                        />
                      </div>
                    ))}
                  </section>

                  {onOpenTextRules && (
                    <div className="df-surface flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-[11px]">
                      <span style={{ color: 'var(--text-muted)' }}>作品专属的正则清洗与阅读排版规则位于工坊顶栏「正则」。</span>
                      <button type="button" onClick={onOpenTextRules} className="df-btn h-7 gap-1 px-2.5 text-[11px]">
                        <ExternalLink className="h-3 w-3" />
                        <span>前往正则</span>
                      </button>
                    </div>
                  )}
                </div>
              </AdvancedCard>

              <AdvancedCard
                cardKey="widgets"
                icon={Puzzle}
                title="自定义界面微件与默认沙盘页签"
                hint="需编写前端代码，普通创作者可直接忽略；可在此隐藏侧边沙盘的内建页签。"
              >
                <div className="space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                      自定义界面微件（{uiExtensions.length}）
                    </div>
                    <button type="button" onClick={() => onOpenWidgetEditor()} className="df-btn-primary h-7 px-2.5 text-[11px]">
                      <Plus className="h-3 w-3" />
                      新建微件
                    </button>
                  </div>
                  {uiExtensions.length === 0 ? (
                    <div className="df-surface flex flex-col items-center gap-2 py-6 text-center text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      <div>当前作品尚未添加代码微件。</div>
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
                          <div key={extension.id} className="df-surface flex flex-col justify-between gap-2.5 p-3">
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

                  <div className="rounded-xl border p-3" style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-panel)' }}>
                    <div className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                      隐藏默认沙盘页签（可选）
                    </div>
                    <div className="mt-2 flex flex-wrap gap-x-4 gap-y-2">
                      {HIDDEN_SECTION_OPTIONS.map((opt) => (
                        <label key={opt.key} className="flex cursor-pointer items-center gap-1.5 text-[11px]">
                          <input
                            type="checkbox"
                            checked={hiddenSections.includes(opt.key)}
                            onChange={(event) => toggleHiddenSection(opt.key, event.target.checked)}
                          />
                          <span>{opt.label}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                </div>
              </AdvancedCard>
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
