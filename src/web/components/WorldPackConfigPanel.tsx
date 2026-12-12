import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ExternalLink,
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
  UiTerminology,
  WorldPackMeta,
} from '../../shared/types.js';
import type { WorldPackDetailPayload } from '../api.js';
import { CsvTextInput } from './CsvTextInput.js';
import { DfSelect } from './DfSelect.js';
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
  onOpenEntities?: () => void;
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
  onOpenEntities,
}) => {
  const [initialExpanded, setInitialExpanded] = useState(false);
  const [guardrailExpanded, setGuardrailExpanded] = useState(false);
  const [engineExpanded, setEngineExpanded] = useState(false);
  const [terminologyExpanded, setTerminologyExpanded] = useState(false);

  const patchNarrative = (patch: Partial<NarrativeGuidanceConfig>) => {
    onMetaChange({
      ...metaDraft,
      narrativeGuidance: { ...metaDraft.narrativeGuidance, ...patch },
    });
  };

  const patchTerminology = (key: keyof UiTerminology, value: string) => {
    const nextTerm: UiTerminology = { ...(metaDraft.uiConfig?.terminology || {}) };
    if (value) nextTerm[key] = value;
    else delete nextTerm[key];
    onMetaChange({
      ...metaDraft,
      uiConfig: {
        ...(metaDraft.uiConfig || {}),
        terminology: nextTerm,
      },
    });
  };

  const constantEntities = useMemo(
    () => detail.entities.filter((entity) => entity.constant || entity.activationPolicy === 'always'),
    [detail.entities],
  );
  const constantCount = constantEntities.length;

  const initialSummary = `${initialStateDraft.world.eraDate || '未填纪年'} · ${
    initialStateDraft.world.location || '未填地点'
  } · 初始人物 ${Object.keys(initialStateDraft.characters || {}).length} 人`;

  const updateGuardrail = (index: number, patch: Partial<GuardrailRule>) => {
    const next = [...metaDraft.guardrailRules];
    next[index] = { ...next[index], ...patch };
    onMetaChange({ ...metaDraft, guardrailRules: next });
  };

  return (
    <div className="flex-1 overflow-y-auto p-3 sm:p-6">
      <div className="mx-auto max-w-5xl space-y-5 text-xs sm:space-y-6">
        <section className="df-card space-y-4 p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-bold" style={{ color: 'var(--accent-primary)' }}>
              <BookOpen className="h-4 w-4" />
              书架信息与主角锚点
            </div>
            <Badge tone="green">常驻词条 {constantCount}</Badge>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {([
              ['作品标题', metaDraft.title, (value: string) => onMetaChange({ ...metaDraft, title: value })],
              ['副标题', metaDraft.subtitle, (value: string) => onMetaChange({ ...metaDraft, subtitle: value })],
              ['题材分类', metaDraft.genre, (value: string) => onMetaChange({ ...metaDraft, genre: value })],
              ['作者', metaDraft.author, (value: string) => onMetaChange({ ...metaDraft, author: value })],
            ] as Array<[string, string, (value: string) => void]>).map(([label, value, onChange]) => (
              <label key={label} className="flex flex-col gap-1.5">
                <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>{label}</span>
                <input
                  value={value}
                  onChange={(event) => onChange(event.target.value)}
                  className="df-input w-full px-3 py-1.5 text-xs"
                />
              </label>
            ))}
          </div>
          <label className="flex flex-col gap-1.5">
            <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>标签</span>
            <CsvTextInput
              values={metaDraft.tags || []}
              onCommit={(tags) => onMetaChange({ ...metaDraft, tags: tags || [] })}
              placeholder="用逗号分隔，用于书架展示与筛选"
              className="df-input w-full px-3 py-1.5 text-xs"
            />
          </label>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1.5">
              <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>主角名</span>
              <input
                value={metaDraft.protagonistName}
                onChange={(event) => onMetaChange({ ...metaDraft, protagonistName: event.target.value })}
                className="df-input w-full px-3 py-1.5 text-xs"
              />
            </label>
            <div className="df-surface flex flex-col justify-between gap-2 px-3 py-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  主角、世界底卡与常驻规则均保存在常驻词条（L0）。
                </span>
                {onOpenEntities ? (
                  <button
                    type="button"
                    onClick={onOpenEntities}
                    className="df-btn h-7 px-2.5 text-[11px]"
                    style={{ color: 'var(--accent-primary)' }}
                  >
                    管理常驻词条 ({constantCount})
                  </button>
                ) : (
                  <Badge tone="neutral">在「设定词条」编辑</Badge>
                )}
              </div>
              {constantEntities.length > 0 && (
                <div className="flex flex-wrap gap-1 pt-0.5">
                  {constantEntities.slice(0, 6).map((ent) => (
                    <span
                      key={ent.id}
                      className="rounded px-1.5 py-0.5 text-[10px]"
                      style={{ background: 'var(--bg-elevated)', color: 'var(--text-secondary)' }}
                    >
                      {ent.comment}
                    </span>
                  ))}
                  {constantEntities.length > 6 && (
                    <span className="px-1 py-0.5 text-[10px]" style={{ color: 'var(--text-muted)' }}>
                      等 {constantEntities.length} 条
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>
        </section>

        <section className="df-card space-y-4 p-4 sm:p-5">
          <div className="flex items-center gap-2 text-sm font-bold" style={{ color: 'var(--accent-primary)' }}>
            <Palette className="h-4 w-4" />
            封面、场景背景与推荐配色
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
          <div className="border-t pt-3" style={{ borderColor: 'var(--border-subtle)' }}>
            <button
              type="button"
              onClick={() => setTerminologyExpanded((value) => !value)}
              aria-expanded={terminologyExpanded}
              className="flex w-full items-center justify-between gap-2 text-left text-[11.5px] font-medium"
              style={{ color: 'var(--text-secondary)' }}
            >
              <span className="flex items-center gap-1.5">
                {terminologyExpanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                <span>界面称谓定制（可选 · 留空使用默认）</span>
              </span>
              <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                自定义回合单位、发送按钮、沙盒标题等词汇
              </span>
            </button>
            {terminologyExpanded && (
              <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                {(
                  [
                    ['turnUnit', '回合单位（如：回 / 幕 / 天）'],
                    ['submitAction', '提交按钮（如：落笔 / 推进 / 行动）'],
                    ['saveUnit', '存档单位（如：书卷 / 档案 / 时间线）'],
                    ['newSaveAction', '新建档按钮（如：新开一卷）'],
                    ['exportAction', '导出按钮（如：装订成册）'],
                    ['sandboxTitle', '沙盒面板标题（如：江湖传闻 / 系统终端）'],
                  ] as Array<[keyof UiTerminology, string]>
                ).map(([key, label]) => (
                  <label key={key} className="flex flex-col gap-1">
                    <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>{label}</span>
                    <input
                      value={metaDraft.uiConfig?.terminology?.[key] || ''}
                      onChange={(event) => patchTerminology(key, event.target.value)}
                      placeholder="留空用默认"
                      className="df-input h-8 px-2.5 text-xs"
                    />
                  </label>
                ))}
              </div>
            )}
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
          <button
            type="button"
            onClick={() => setGuardrailExpanded((value) => !value)}
            aria-expanded={guardrailExpanded}
            className="flex w-full flex-wrap items-center justify-between gap-2 px-4 py-3.5 text-left sm:px-5"
          >
            <span className="flex items-center gap-2 text-sm font-bold" style={{ color: 'var(--accent-primary)' }}>
              {guardrailExpanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
              <Shield className="h-4 w-4" />
              事后质检护栏
            </span>
            <Badge tone="amber">仅事后质检 · 不进主笔上下文</Badge>
          </button>
          {guardrailExpanded && (
            <div className="space-y-4 border-t p-3.5 sm:p-5" style={{ borderColor: 'var(--border-subtle)' }}>
              <p className="text-[11px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                每回合正文写完后，由后台质检模型复查是否越线；命中才会弹出「一键精修」。
              </p>
              {jevConfigured === false && (
                <div className="flex items-start gap-2 rounded-xl px-3 py-2.5 text-[11px]" style={{ background: 'rgba(245, 158, 11, 0.1)', color: 'var(--log-warn)' }}>
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  当前未配置 Jev 复核，以下规则处于待机状态。
                </div>
              )}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-semibold">质检规则（{metaDraft.guardrailRules.length}）</div>
                <button
                  type="button"
                  onClick={() =>
                    onMetaChange({
                      ...metaDraft,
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
                <div key={`${rule.key}-${index}`} className="df-surface space-y-2 p-3">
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
            onClick={() => setEngineExpanded((value) => !value)}
            aria-expanded={engineExpanded}
            className="flex w-full flex-wrap items-center justify-between gap-2 px-4 py-3.5 text-left sm:px-5"
          >
            <span className="flex items-center gap-2 text-sm font-bold" style={{ color: 'var(--accent-primary)' }}>
              {engineExpanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
              <Sparkles className="h-4 w-4" />
              引擎行为微调
            </span>
          </button>
          {engineExpanded && (
            <div className="grid grid-cols-1 gap-3 border-t p-3.5 sm:grid-cols-2 sm:p-5" style={{ borderColor: 'var(--border-subtle)' }}>
              <label className="flex flex-col gap-1.5 sm:col-span-2">
                <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>开篇定场条格式</span>
                <input
                  value={metaDraft.headerFormatHint}
                  onChange={(event) => onMetaChange({ ...metaDraft, headerFormatHint: event.target.value })}
                  className="df-input w-full px-3 py-1.5 text-xs"
                />
              </label>
              <label className="flex flex-col gap-1.5 sm:col-span-2">
                <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  反顺从独立意志默认提醒（可选，留空时不额外注入）
                </span>
                <textarea
                  rows={2}
                  value={metaDraft.narrativeGuidance.antiComplianceDefault || ''}
                  onChange={(event) => patchNarrative({ antiComplianceDefault: event.target.value })}
                  placeholder="例如：各人物依自身立场与利益行事，不迎合玩家做降智让步"
                  className="df-input w-full p-2.5 text-xs"
                />
              </label>
              <label className="flex flex-col gap-1.5">
                <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>行动建议维度</span>
                <CsvTextInput
                  values={metaDraft.narrativeGuidance.optionDimensions || []}
                  onCommit={(values) => patchNarrative({ optionDimensions: values || [] })}
                  className="df-input w-full px-3 py-1.5 text-xs"
                />
              </label>
              <label className="flex flex-col gap-1.5">
                <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>安全钉子</span>
                <CsvTextInput
                  values={metaDraft.narrativeGuidance.safetyNailsDefault || []}
                  onCommit={(values) => patchNarrative({ safetyNailsDefault: values || [] })}
                  className="df-input w-full px-3 py-1.5 text-xs"
                />
              </label>
              <label className="flex flex-col gap-1.5 sm:col-span-2">
                <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>场记补充规则</span>
                <textarea
                  rows={3}
                  value={metaDraft.narrativeGuidance.chroniclerExtraRules || ''}
                  onChange={(event) => patchNarrative({ chroniclerExtraRules: event.target.value })}
                  className="df-input w-full p-2.5 text-xs"
                />
              </label>
              <label className="flex flex-col gap-1.5">
                <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>行动输入框提示词</span>
                <input
                  value={metaDraft.narrativeGuidance.actionPlaceholder || ''}
                  onChange={(event) => patchNarrative({ actionPlaceholder: event.target.value })}
                  placeholder="留空使用系统默认提示"
                  className="df-input w-full px-3 py-1.5 text-xs"
                />
              </label>
              <label className="flex flex-col gap-1.5">
                <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>OOC 输入框提示词</span>
                <input
                  value={metaDraft.narrativeGuidance.oocPlaceholder || ''}
                  onChange={(event) => patchNarrative({ oocPlaceholder: event.target.value })}
                  placeholder="留空使用系统默认提示"
                  className="df-input w-full px-3 py-1.5 text-xs"
                />
              </label>
              <label className="flex flex-col gap-1.5 sm:col-span-2">
                <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>手动状态修改提示词</span>
                <input
                  value={metaDraft.narrativeGuidance.manualInstructionPlaceholder || ''}
                  onChange={(event) => patchNarrative({ manualInstructionPlaceholder: event.target.value })}
                  placeholder="留空使用系统默认提示"
                  className="df-input w-full px-3 py-1.5 text-xs"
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
                  placeholder="默认由预设控制；<500 或设上限时覆盖"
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
                  className="df-input w-full px-3 py-1.5 text-xs"
                />
              </label>
              <label className="flex flex-col gap-1.5 sm:col-span-2">
                <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>高频动作去重黑名单</span>
                <CsvTextInput
                  values={metaDraft.styleFingerprint.actionRepeatBlacklist || []}
                  onCommit={(values) =>
                    onMetaChange({
                      ...metaDraft,
                      styleFingerprint: { ...metaDraft.styleFingerprint, actionRepeatBlacklist: values || [] },
                    })
                  }
                  className="df-input w-full px-3 py-1.5 text-xs"
                />
              </label>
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
