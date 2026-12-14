import React, { useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Monitor,
  Palette,
  Plus,
  Shield,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { THEME_PRESETS } from '../../shared/themes.js';
import type {
  GuardrailRule,
  LiveWorldState,
  NarrativeGuidanceConfig,
  ThemePresetId,
  WorldPackMeta,
} from '../../shared/types.js';
import type { WorldPackDetailPayload } from '../api.js';
import { UI_DOMAIN_TERMS } from '../domainLabels.js';
import { CsvTextInput } from './CsvTextInput.js';
import { DfSelect } from './DfSelect.js';
import { DfSwitch } from './DfSwitch.js';
import { WorldPackInitialStateEditor } from './WorldPackInitialStateEditor.js';
import { WorldPackVisualAssetsSection } from './WorldPackVisualAssetsSection.js';

interface Props {
  detail: WorldPackDetailPayload;
  metaDraft: WorldPackMeta;
  onMetaChange: (next: WorldPackMeta) => void;
  initialStateDraft: LiveWorldState;
  onInitialStateChange: (next: LiveWorldState) => void;
  initialStateDirty: boolean;
  jevConfigured: boolean | null;
  visualRegions: string[];
  onVisualAssetsSaved: (meta: WorldPackMeta) => Promise<void> | void;
  onError: (stage: string, title: string, err: unknown) => void;
  onToast: (message: string) => void;
  onOpenTextRules?: () => void;
}

function Badge({ children, tone }: { children: React.ReactNode; tone: 'green' | 'amber' | 'neutral' }) {
  const colors =
    tone === 'green'
      ? { background: 'rgba(16, 185, 129, 0.14)', color: 'var(--accent-secondary)' }
      : tone === 'amber'
        ? { background: 'rgba(245, 158, 11, 0.1)', color: 'var(--log-warn)' }
        : { background: 'var(--bg-elevated)', color: 'var(--text-muted)' };
  return (
    <span className="rounded-full px-2 py-0.5 text-[10px] font-medium" style={colors}>
      {children}
    </span>
  );
}

export const WorldPackConfigPanel: React.FC<Props> = ({
  detail,
  metaDraft,
  onMetaChange,
  initialStateDraft,
  onInitialStateChange,
  initialStateDirty,
  jevConfigured,
  visualRegions,
  onVisualAssetsSaved,
  onError,
  onToast,
  onOpenTextRules,
}) => {
  const [initialExpanded, setInitialExpanded] = useState(false);
  const [guardrailExpanded, setGuardrailExpanded] = useState(false);
  const [advancedExpanded, setAdvancedExpanded] = useState(false);

  const patchNarrative = (patch: Partial<NarrativeGuidanceConfig>) => {
    onMetaChange({
      ...metaDraft,
      narrativeGuidance: { ...metaDraft.narrativeGuidance, ...patch },
    });
  };

  const guardrailEnabled = metaDraft.guardrailEnabled ?? metaDraft.guardrailRules.length > 0;

  const initialSummary = `${initialStateDraft.world.eraDate || '未填纪年'} · ${
    initialStateDraft.world.location || '未填地点'
  } · 初始人物 ${Object.keys(initialStateDraft.characters || {}).length} 人`;

  const updateGuardrail = (index: number, patch: Partial<GuardrailRule>) => {
    const next = [...metaDraft.guardrailRules];
    next[index] = { ...next[index], ...patch };
    onMetaChange({ ...metaDraft, guardrailRules: next });
  };

  const patchSidebarLayout = (patch: Partial<NonNullable<NonNullable<WorldPackMeta['uiConfig']>['sidebarLayout']>>) => {
    onMetaChange({
      ...metaDraft,
      uiConfig: {
        ...(metaDraft.uiConfig || {}),
        sidebarLayout: {
          ...(metaDraft.uiConfig?.sidebarLayout || {}),
          ...patch,
        },
      },
    });
  };

  const hiddenSections = metaDraft.uiConfig?.sidebarLayout?.hiddenSections || [];
  const toggleHiddenSection = (key: string, hidden: boolean) => {
    const next = hidden
      ? Array.from(new Set([...hiddenSections, key]))
      : hiddenSections.filter((section) => section !== key);
    patchSidebarLayout({ hiddenSections: next });
  };

  return (
    <div className="flex-1 overflow-y-auto p-3 sm:p-6">
      <div className="mx-auto max-w-5xl space-y-5 text-xs sm:space-y-6">
        <section className="df-card space-y-4 p-4 sm:p-5">
          <div className="flex items-center gap-2 text-sm font-bold" style={{ color: 'var(--accent-primary)' }}>
            <BookOpen className="h-4 w-4" />
            作品信息
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="flex flex-col gap-1.5">
              <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>作品标题</span>
              <input
                value={metaDraft.title}
                onChange={(event) => onMetaChange({ ...metaDraft, title: event.target.value })}
                className="df-input w-full px-3 py-1.5 text-xs"
              />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="flex items-center justify-between gap-1 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                <span>主角名</span>
                <span className="text-[10px] opacity-80">用于人称替换与视角定位</span>
              </span>
              <input
                value={metaDraft.protagonistName}
                onChange={(event) => onMetaChange({ ...metaDraft, protagonistName: event.target.value })}
                className="df-input w-full px-3 py-1.5 text-xs"
              />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>作者</span>
              <input
                value={metaDraft.author}
                onChange={(event) => onMetaChange({ ...metaDraft, author: event.target.value })}
                className="df-input w-full px-3 py-1.5 text-xs"
              />
            </label>
          </div>
          <label className="flex flex-col gap-1.5">
            <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>标签</span>
            <CsvTextInput
              values={metaDraft.tags || []}
              onCommit={(tags) => onMetaChange({ ...metaDraft, tags: tags || [] })}
              placeholder="用逗号分隔（如：权谋, 古风, 长篇），用于书架展示与筛选"
              className="df-input w-full px-3 py-1.5 text-xs"
            />
          </label>
        </section>

        <section className="df-card space-y-4 p-4 sm:p-5">
          <div className="flex items-center gap-2 text-sm font-bold" style={{ color: 'var(--accent-primary)' }}>
            <Palette className="h-4 w-4" />
            封面与推荐配色
          </div>
          <WorldPackVisualAssetsSection
            worldPackId={detail.meta.id}
            uiConfig={detail.meta.uiConfig}
            regions={visualRegions}
            onSaved={onVisualAssetsSaved}
            onError={onError}
            onToast={onToast}
          />
          <label className="flex flex-col gap-1.5">
            <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>推荐配色主题</span>
            <DfSelect
              value={metaDraft.uiConfig?.themePreset || 'modern_neutral'}
              onChange={(value) =>
                onMetaChange({
                  ...metaDraft,
                  uiConfig: { ...(metaDraft.uiConfig || {}), themePreset: value as ThemePresetId },
                })
              }
              size="sm"
              className="w-full sm:w-72"
              options={Object.values(THEME_PRESETS).map((theme) => ({ value: theme.id, label: theme.name }))}
            />
          </label>
        </section>

        <section className="df-card space-y-4 p-4 sm:p-5" data-testid="sidebar-layout-config">
          <div className="flex items-center gap-2 text-sm font-bold" style={{ color: 'var(--accent-primary)' }}>
            <Monitor className="h-4 w-4" />
            {UI_DOMAIN_TERMS.interfaceDisplay}
          </div>
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-4">
              <div>
                <div className="text-[11.5px] font-medium">显示年龄标尺</div>
                <div className="mt-0.5 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>仅开启历法算岁能力时生效</div>
              </div>
              <DfSwitch
                checked={metaDraft.uiConfig?.sidebarLayout?.showAgeClock !== false}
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
                checked={metaDraft.uiConfig?.sidebarLayout?.showMetersInHeader !== false}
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
                checked={metaDraft.uiConfig?.sidebarLayout?.defaultDrawerOpen !== false}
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
        </section>

        <section className="df-card overflow-hidden">
          <button
            type="button"
            onClick={() => setInitialExpanded((value) => !value)}
            aria-expanded={initialExpanded}
            className="flex w-full flex-wrap items-center justify-between gap-2 px-4 py-3.5 text-left sm:px-5"
          >
            <span className="flex items-center gap-2 text-sm font-bold" style={{ color: 'var(--accent-primary)' }}>
              {initialExpanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
              开局初始状态
            </span>
            <span className="flex items-center gap-2 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
              {initialStateDirty && <Badge tone="amber">未保存</Badge>}
              {initialSummary}
            </span>
          </button>
          {initialExpanded && (
            <div className="space-y-4 border-t p-3.5 sm:p-5" style={{ borderColor: 'var(--border-subtle)' }}>
              <WorldPackInitialStateEditor value={initialStateDraft} meta={metaDraft} onChange={onInitialStateChange} />
            </div>
          )}
        </section>

        <section className="df-card overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-5">
            <button
              type="button"
              onClick={() => setGuardrailExpanded((value) => !value)}
              aria-expanded={guardrailExpanded}
              className="flex min-w-0 flex-1 items-center gap-2 text-left text-sm font-bold"
              style={{ color: 'var(--accent-primary)' }}
            >
              {guardrailExpanded ? <ChevronDown className="h-4 w-4 shrink-0" /> : <ChevronRight className="h-4 w-4 shrink-0" />}
              <Shield className="h-4 w-4 shrink-0" />
              <span>事后质检护栏</span>
              <Badge tone={guardrailEnabled ? 'green' : 'neutral'}>
                {guardrailEnabled ? `已开启 · ${metaDraft.guardrailRules.length} 条` : '已关闭'}
              </Badge>
            </button>
            <div onClick={(event) => event.stopPropagation()}>
              <DfSwitch
                checked={guardrailEnabled}
                onChange={(checked) => {
                  onMetaChange({ ...metaDraft, guardrailEnabled: checked });
                  if (checked) setGuardrailExpanded(true);
                }}
                ariaLabel="开启事后质检护栏"
              />
            </div>
          </div>
          {guardrailExpanded && (
            <div className="space-y-4 border-t p-3.5 sm:p-5" style={{ borderColor: 'var(--border-subtle)' }}>
              <p className="text-[11px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                开启后，每回合正文写完会由模型设置中的<strong>「语义路由模型（Jev）」</strong>在后台自动复查是否越线；命中才会提示，点击「一键精修」时再调用<strong>「逻辑模型」</strong>定向修正。不占主笔上下文。
              </p>
              {!guardrailEnabled && (
                <div className="rounded-xl px-3 py-2 text-[11px]" style={{ background: 'var(--bg-elevated)', color: 'var(--text-muted)' }}>
                  当前已关闭事后质检，下方规则已保留但不会在回合结束后触发调用。
                </div>
              )}
              {guardrailEnabled && jevConfigured === false && (
                <div className="flex items-start gap-2 rounded-xl px-3 py-2.5 text-[11px]" style={{ background: 'rgba(245, 158, 11, 0.1)', color: 'var(--log-warn)' }}>
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  尚未在「透视与设置 → 模型设置」中配置 Jev 密钥，当前无法执行自动复核。
                </div>
              )}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-semibold">质检规则（{metaDraft.guardrailRules.length}）</div>
                <button
                  type="button"
                  onClick={() =>
                    onMetaChange({
                      ...metaDraft,
                      guardrailEnabled: true,
                      guardrailRules: [
                        ...metaDraft.guardrailRules,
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
                  添加护栏
                </button>
              </div>
              {metaDraft.guardrailRules.map((rule, index) => (
                <div key={`${rule.key}-${index}`} className="df-surface space-y-2 p-3" style={{ opacity: guardrailEnabled ? 1 : 0.6 }}>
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
                        onMetaChange({
                          ...metaDraft,
                          guardrailRules: metaDraft.guardrailRules.filter((_, itemIndex) => itemIndex !== index),
                        })
                      }
                      className="df-btn-ghost h-7 w-7 p-0"
                      style={{ color: 'var(--accent-danger)' }}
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
            </div>
          )}
        </section>

        <section className="df-card overflow-hidden">
          <button
            type="button"
            onClick={() => setAdvancedExpanded((value) => !value)}
            aria-expanded={advancedExpanded}
            className="flex w-full flex-wrap items-center justify-between gap-2 px-4 py-3.5 text-left sm:px-5"
          >
            <span className="flex items-center gap-2 text-sm font-bold" style={{ color: 'var(--accent-primary)' }}>
              {advancedExpanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
              <Sparkles className="h-4 w-4" />
              高级叙事与后台规则（可选）
            </span>
            <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
              节奏参数与仅发给后台场记 / 选项模型的专用规则
            </span>
          </button>
          {advancedExpanded && (
            <div className="space-y-5 border-t p-3.5 sm:p-5" style={{ borderColor: 'var(--border-subtle)' }}>
              <div className="space-y-3">
                <div className="text-[11px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                  节奏与篇幅覆盖（由引擎代码控制节拍与字数，留空沿用写作预设）
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <label className="flex flex-col gap-1.5">
                    <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>叙事形态</span>
                    <DfSelect
                      value={metaDraft.narrativeGuidance.narrativeCadence || 'auto'}
                      onChange={(value) => patchNarrative({ narrativeCadence: value as NarrativeGuidanceConfig['narrativeCadence'] })}
                      size="sm"
                      options={[
                        { value: 'auto', label: '自动推导' },
                        { value: 'novel', label: '长篇小说态' },
                        { value: 'dialogue', label: '短句对话态' },
                      ]}
                    />
                  </label>
                  <label className="flex flex-col gap-1.5">
                    <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>作品最小字数（可选）</span>
                    <input
                      type="number"
                      min={0}
                      value={metaDraft.styleFingerprint.targetMinChars ?? ''}
                      onChange={(event) =>
                        onMetaChange({
                          ...metaDraft,
                          styleFingerprint: {
                            ...metaDraft.styleFingerprint,
                            targetMinChars: event.target.value ? Number(event.target.value) : undefined,
                          },
                        })
                      }
                      placeholder="留空用预设"
                      className="df-input w-full px-3 py-1.5 text-xs"
                    />
                  </label>
                  <label className="flex flex-col gap-1.5">
                    <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>作品最大字数（可选）</span>
                    <input
                      type="number"
                      min={0}
                      value={metaDraft.styleFingerprint.targetMaxChars ?? ''}
                      onChange={(event) =>
                        onMetaChange({
                          ...metaDraft,
                          styleFingerprint: {
                            ...metaDraft.styleFingerprint,
                            targetMaxChars: event.target.value ? Number(event.target.value) : undefined,
                          },
                        })
                      }
                      placeholder="留空不封顶"
                      className="df-input w-full px-3 py-1.5 text-xs"
                    />
                  </label>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="flex flex-col gap-1.5">
                    <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>每回开头定场格式（可选，留空不限制）</span>
                    <input
                      value={metaDraft.headerFormatHint}
                      onChange={(event) => onMetaChange({ ...metaDraft, headerFormatHint: event.target.value })}
                      placeholder="例如：[纪年·时辰｜地点｜天气]"
                      className="df-input w-full px-3 py-1.5 text-xs"
                    />
                  </label>
                  <label className="flex flex-col gap-1.5">
                    <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>高频动作去重词表（自动检出超频复读）</span>
                    <CsvTextInput
                      values={metaDraft.styleFingerprint.actionRepeatBlacklist || []}
                      onCommit={(values) =>
                        onMetaChange({
                          ...metaDraft,
                          styleFingerprint: { ...metaDraft.styleFingerprint, actionRepeatBlacklist: values || [] },
                        })
                      }
                      placeholder="用逗号分隔，如：抿茶, 轻笑, 皱眉"
                      className="df-input w-full px-3 py-1.5 text-xs"
                    />
                  </label>
                </div>
              </div>

              <div className="space-y-3 border-t pt-4" style={{ borderColor: 'var(--border-subtle)' }}>
                <div className="text-[11px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                  后台专用规则（不进主笔上下文，无法写在普通词条里）
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="flex flex-col gap-1.5">
                    <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>底部推荐选项维度（仅发给选项生成）</span>
                    <CsvTextInput
                      values={metaDraft.narrativeGuidance.optionDimensions || []}
                      onCommit={(values) => patchNarrative({ optionDimensions: values || [] })}
                      placeholder="如：试探, 交涉, 行动, 旁观"
                      className="df-input w-full px-3 py-1.5 text-xs"
                    />
                  </label>
                  <label className="flex flex-col gap-1.5">
                    <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>核心红线 / 禁区（发给剧情导演与精修校对）</span>
                    <CsvTextInput
                      values={metaDraft.narrativeGuidance.safetyNailsDefault || []}
                      onCommit={(values) => patchNarrative({ safetyNailsDefault: values || [] })}
                      placeholder="用逗号分隔必须守住的设定禁区"
                      className="df-input w-full px-3 py-1.5 text-xs"
                    />
                  </label>
                </div>
                <label className="flex flex-col gap-1.5">
                  <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>后台场记补充规则（仅发给后台场记做状态结算）</span>
                  <textarea
                    rows={3}
                    value={metaDraft.narrativeGuidance.chroniclerExtraRules || ''}
                    onChange={(event) => patchNarrative({ chroniclerExtraRules: event.target.value })}
                    placeholder="例如：特殊资源扣减口径、人物状态结算注意事项（不会进入主笔正文提示词）"
                    className="df-input w-full p-2.5 text-xs"
                  />
                </label>
              </div>
            </div>
          )}
        </section>

        {onOpenTextRules && (
          <div className="df-surface flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-[11px]">
            <span style={{ color: 'var(--text-muted)' }}>本作品专属的正文替换与排版规则位于「写作预设 → 正文排版与净化」。</span>
            <button type="button" onClick={onOpenTextRules} className="df-btn h-7 px-2.5 text-[11px]">
              <ExternalLink className="h-3 w-3" />
              前往正文排版与净化
            </button>
          </div>
        )}
        <div className="flex items-center gap-2 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
          <CheckCircle2 className="h-3.5 w-3.5" style={{ color: 'var(--accent-secondary)' }} />
          以上配置保存后，新回合与 Copilot 会读取同一份最新配置。
        </div>
      </div>
    </div>
  );
};
