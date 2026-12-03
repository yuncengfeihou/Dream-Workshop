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
  RotateCcw,
  Save,
  Shield,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { DEFAULT_NEUTRAL_TERMINOLOGY, THEME_PRESETS } from '../../shared/themes.js';
import { estimateTokens, formatTokens } from '../../shared/tokens.js';
import type {
  GuardrailRule,
  LiveWorldState,
  NarrativeGuidanceConfig,
  ThemePresetId,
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
  savingInitialState: boolean;
  onSaveInitialState: () => void;
  onDiscardInitialState: () => void;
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
      ? { background: 'rgba(16, 185, 129, 0.14)', color: '#10b981' }
      : tone === 'amber'
        ? { background: 'rgba(245, 158, 11, 0.14)', color: '#f59e0b' }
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
  savingInitialState,
  onSaveInitialState,
  onDiscardInitialState,
  jevConfigured,
  visualRegions,
  onVisualAssetsSaved,
  onError,
  onToast,
  onOpenTextRules,
}) => {
  const [advancedExpanded, setAdvancedExpanded] = useState(false);
  const [initialExpanded, setInitialExpanded] = useState(false);
  const [terminologyExpanded, setTerminologyExpanded] = useState(false);
  const [guardrailExpanded, setGuardrailExpanded] = useState(false);

  const patchNarrative = (patch: Partial<NarrativeGuidanceConfig>) => {
    onMetaChange({
      ...metaDraft,
      narrativeGuidance: { ...metaDraft.narrativeGuidance, ...patch },
    });
  };

  const advancedStats = useMemo(() => {
    const values = [
      metaDraft.systemRules,
      metaDraft.companionArcGuidance,
      metaDraft.headerFormatHint,
      metaDraft.narrativeGuidance?.antiComplianceDefault,
      metaDraft.narrativeGuidance?.actionPlaceholder,
      metaDraft.narrativeGuidance?.worldTickGuidance,
      metaDraft.narrativeGuidance?.chroniclerExtraRules,
      ...(metaDraft.narrativeGuidance?.safetyNailsDefault || []),
      ...(metaDraft.narrativeGuidance?.optionDimensions || []),
      ...(metaDraft.narrativeGuidance?.scriptStateLabels || []),
      ...(metaDraft.styleFingerprint?.bannedClichés || []),
      ...(metaDraft.styleFingerprint?.actionRepeatBlacklist || []),
    ];
    const extraNumericCount = [
      metaDraft.styleFingerprint?.targetMaxChars,
      metaDraft.styleFingerprint?.dialogueMedianChars,
      metaDraft.styleFingerprint?.noColonRatioTarget,
    ].filter((value) => value !== undefined && value !== null && Number.isFinite(Number(value))).length;
    const filled = values.filter((value) => Boolean(value && String(value).trim())).length + extraNumericCount;
    const chars = values.reduce((total, value) => total + String(value || '').length, 0);
    return { filled, chars };
  }, [metaDraft]);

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
              卡 1｜基础档案与写作上下文
            </div>
            <Badge tone="green">直接注入 AI 上下文</Badge>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <label className="flex flex-col gap-1.5">
              <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>作品标题</span>
              <input
                value={metaDraft.title}
                onChange={(event) => onMetaChange({ ...metaDraft, title: event.target.value })}
                className="df-input w-full px-3 py-1.5 text-xs"
              />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>副标题</span>
              <input
                value={metaDraft.subtitle}
                onChange={(event) => onMetaChange({ ...metaDraft, subtitle: event.target.value })}
                className="df-input w-full px-3 py-1.5 text-xs"
              />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>题材分类</span>
              <input
                value={metaDraft.genre}
                onChange={(event) => onMetaChange({ ...metaDraft, genre: event.target.value })}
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
            <label className="flex flex-col gap-1.5">
              <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>核心同伴名（可选）</span>
              <input
                value={metaDraft.companionName || ''}
                onChange={(event) =>
                  onMetaChange({ ...metaDraft, companionName: event.target.value || undefined })
                }
                className="df-input w-full px-3 py-1.5 text-xs"
              />
            </label>
          </div>

          <label className="block space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>主角底稿</span>
              <span className="font-mono text-[10px]" style={{ color: 'var(--text-muted)' }}>
                ~{formatTokens(estimateTokens(metaDraft.protagonistProfile))} Token
              </span>
            </div>
            <textarea
              rows={5}
              value={metaDraft.protagonistProfile}
              onChange={(event) => onMetaChange({ ...metaDraft, protagonistProfile: event.target.value })}
              placeholder="主角的身份、性格底色、能力边界与长期目标；每回合注入主笔底卡。"
              className="df-input w-full p-3 text-xs leading-relaxed"
            />
          </label>

          {(metaDraft.companionName || metaDraft.companionProfile) && (
            <label className="block space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>核心同伴底稿</span>
                <span className="font-mono text-[10px]" style={{ color: 'var(--text-muted)' }}>
                  ~{formatTokens(estimateTokens(metaDraft.companionProfile || ''))} Token
                </span>
              </div>
              <textarea
                rows={5}
                value={metaDraft.companionProfile || ''}
                onChange={(event) => onMetaChange({ ...metaDraft, companionProfile: event.target.value })}
                placeholder="核心同伴的性格、与主角的关系、行为禁区与长期弧光。"
                className="df-input w-full p-3 text-xs leading-relaxed"
              />
            </label>
          )}

          <label className="block space-y-1.5">
            <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>世界框架与背景</span>
            <textarea
              rows={4}
              value={metaDraft.storyFramework}
              onChange={(event) => onMetaChange({ ...metaDraft, storyFramework: event.target.value })}
              className="df-input w-full p-3 text-xs leading-relaxed"
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>沙盒规则与红线</span>
            <span className="block text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
              写给导演和主笔看的事前铁律，每回生效。
            </span>
            <textarea
              rows={6}
              value={metaDraft.sandboxRules}
              onChange={(event) => onMetaChange({ ...metaDraft, sandboxRules: event.target.value })}
              className="df-input w-full p-3 text-xs leading-relaxed"
            />
          </label>

          <section className="df-surface overflow-hidden">
            <button
              type="button"
              onClick={() => setAdvancedExpanded((value) => !value)}
              aria-expanded={advancedExpanded}
              className="flex w-full flex-wrap items-center justify-between gap-2 px-3.5 py-3 text-left"
            >
              <span className="flex items-center gap-2 font-semibold">
                {advancedExpanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                <Sparkles className="h-4 w-4" style={{ color: 'var(--accent-primary)' }} />
                进阶写作引导（按需填写）
              </span>
              <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                已填 {advancedStats.filled} 项 · 约 {advancedStats.chars} 字
              </span>
            </button>
            {advancedExpanded && (
              <div className="space-y-4 border-t p-3.5 sm:p-4" style={{ borderColor: 'var(--border-subtle)' }}>
                <label className="block space-y-1.5">
                  <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>系统 / 特殊机制总则</span>
                  <textarea
                    rows={4}
                    value={metaDraft.systemRules || ''}
                    onChange={(event) => onMetaChange({ ...metaDraft, systemRules: event.target.value })}
                    placeholder="如脑内系统、金手指、固定规则或权限边界；注入主笔底卡。"
                    className="df-input w-full p-3 text-xs leading-relaxed"
                  />
                </label>
                <label className="block space-y-1.5">
                  <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>核心同伴关系弧光</span>
                  <textarea
                    rows={4}
                    value={metaDraft.companionArcGuidance || ''}
                    onChange={(event) => onMetaChange({ ...metaDraft, companionArcGuidance: event.target.value })}
                    placeholder="描述主角与核心同伴的长期相处基调、变化方向与禁区。"
                    className="df-input w-full p-3 text-xs leading-relaxed"
                  />
                </label>
                <label className="block space-y-1.5">
                  <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>开篇定场条格式</span>
                  <input
                    value={metaDraft.headerFormatHint}
                    onChange={(event) => onMetaChange({ ...metaDraft, headerFormatHint: event.target.value })}
                    placeholder="如 〔纪年 · 地点 · 天气〕；留空则不强制首行定场条"
                    className="df-input w-full px-3 py-1.5 text-xs"
                  />
                </label>

                <div className="border-t pt-4" style={{ borderColor: 'var(--border-subtle)' }}>
                  <div className="mb-3 text-xs font-bold" style={{ color: 'var(--accent-primary)' }}>导演与选项引导</div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <label className="flex flex-col gap-1.5 sm:col-span-2">
                      <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>反顺从独立意志提醒</span>
                      <textarea
                        rows={3}
                        value={metaDraft.narrativeGuidance.antiComplianceDefault}
                        onChange={(event) => patchNarrative({ antiComplianceDefault: event.target.value })}
                        className="df-input w-full p-2.5 text-xs"
                      />
                    </label>
                    <label className="flex flex-col gap-1.5">
                      <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>安全钉子列表</span>
                      <CsvTextInput
                        values={metaDraft.narrativeGuidance.safetyNailsDefault || []}
                        onCommit={(values) => patchNarrative({ safetyNailsDefault: values || [] })}
                        placeholder="用逗号分隔"
                        className="df-input w-full px-3 py-1.5 text-xs"
                      />
                    </label>
                    <label className="flex flex-col gap-1.5">
                      <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>行动建议维度（4–5 个短词）</span>
                      <CsvTextInput
                        values={metaDraft.narrativeGuidance.optionDimensions || []}
                        onCommit={(values) => patchNarrative({ optionDimensions: values || [] })}
                        placeholder="如：调查,交涉,潜行,强硬"
                        className="df-input w-full px-3 py-1.5 text-xs"
                      />
                    </label>
                    <label className="flex flex-col gap-1.5">
                      <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>局势状态标签</span>
                      <CsvTextInput
                        values={metaDraft.narrativeGuidance.scriptStateLabels || []}
                        onCommit={(values) => patchNarrative({ scriptStateLabels: values || [] })}
                        placeholder="用逗号分隔"
                        className="df-input w-full px-3 py-1.5 text-xs"
                      />
                    </label>
                    <label className="flex flex-col gap-1.5">
                      <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>输入框自定义引导占位词</span>
                      <input
                        value={metaDraft.narrativeGuidance.actionPlaceholder || ''}
                        onChange={(event) => patchNarrative({ actionPlaceholder: event.target.value })}
                        className="df-input w-full px-3 py-1.5 text-xs"
                      />
                    </label>
                    <label className="flex flex-col gap-1.5 sm:col-span-2">
                      <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>世界演进节奏提示</span>
                      <textarea
                        rows={3}
                        value={metaDraft.narrativeGuidance.worldTickGuidance || ''}
                        onChange={(event) => patchNarrative({ worldTickGuidance: event.target.value })}
                        className="df-input w-full p-2.5 text-xs"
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
                  </div>
                </div>

                <div className="border-t pt-4" style={{ borderColor: 'var(--border-subtle)' }}>
                  <div className="mb-3 text-xs font-bold" style={{ color: 'var(--accent-primary)' }}>篇幅与文风约束</div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
                    <label className="flex flex-col gap-1.5">
                      <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>作品最小字数</span>
                      <input
                        type="number"
                        min={0}
                        value={metaDraft.styleFingerprint.targetMinChars}
                        onChange={(event) =>
                          onMetaChange({
                            ...metaDraft,
                            styleFingerprint: {
                              ...metaDraft.styleFingerprint,
                              targetMinChars: Number(event.target.value) || 0,
                            },
                          })
                        }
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
                        placeholder="留空跟随写作预设"
                        className="df-input w-full px-3 py-1.5 text-xs"
                      />
                    </label>
                    <label className="flex flex-col gap-1.5">
                      <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>对白中位字数</span>
                      <input
                        type="number"
                        min={0}
                        value={metaDraft.styleFingerprint.dialogueMedianChars ?? ''}
                        onChange={(event) =>
                          onMetaChange({
                            ...metaDraft,
                            styleFingerprint: {
                              ...metaDraft.styleFingerprint,
                              dialogueMedianChars: event.target.value ? Number(event.target.value) : undefined,
                            },
                          })
                        }
                        className="df-input w-full px-3 py-1.5 text-xs"
                      />
                    </label>
                    <label className="flex flex-col gap-1.5">
                      <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>去冒号比例目标（0–1）</span>
                      <input
                        type="number"
                        min={0}
                        max={1}
                        step={0.05}
                        value={metaDraft.styleFingerprint.noColonRatioTarget ?? ''}
                        onChange={(event) =>
                          onMetaChange({
                            ...metaDraft,
                            styleFingerprint: {
                              ...metaDraft.styleFingerprint,
                              noColonRatioTarget: event.target.value ? Number(event.target.value) : undefined,
                            },
                          })
                        }
                        className="df-input w-full px-3 py-1.5 text-xs"
                      />
                    </label>
                    <label className="flex flex-col gap-1.5 sm:col-span-2">
                      <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>禁用陈词黑名单</span>
                      <CsvTextInput
                        values={metaDraft.styleFingerprint.bannedClichés || []}
                        onCommit={(values) =>
                          onMetaChange({
                            ...metaDraft,
                            styleFingerprint: { ...metaDraft.styleFingerprint, bannedClichés: values || [] },
                          })
                        }
                        placeholder="用逗号分隔"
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
                        placeholder="用逗号分隔"
                        className="df-input w-full px-3 py-1.5 text-xs"
                      />
                    </label>
                  </div>
                  <p className="mt-2 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                    作品显式字数上限优先于全局写作预设；短句上限可填如 300 字。
                  </p>
                </div>
              </div>
            )}
          </section>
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
              卡 2｜开局初始状态
            </span>
            <span className="flex items-center gap-2 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
              {initialStateDirty && <Badge tone="amber">未保存</Badge>}
              {initialSummary}
            </span>
          </button>
          {initialExpanded && (
            <div className="space-y-4 border-t p-3.5 sm:p-5" style={{ borderColor: 'var(--border-subtle)' }}>
              <WorldPackInitialStateEditor value={initialStateDraft} meta={metaDraft} onChange={onInitialStateChange} />
              <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-3" style={{ borderColor: 'var(--border-subtle)' }}>
                <button
                  type="button"
                  disabled={!initialStateDirty || savingInitialState}
                  onClick={onDiscardInitialState}
                  className="df-btn h-8 px-3 text-xs"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  放弃更改
                </button>
                <button
                  type="button"
                  disabled={!initialStateDirty || savingInitialState}
                  onClick={onSaveInitialState}
                  className="df-btn-primary h-8 px-4 text-xs"
                >
                  <Save className="h-3.5 w-3.5" />
                  {savingInitialState ? '保存中…' : '保存开局状态'}
                </button>
              </div>
            </div>
          )}
        </section>

        <section className="df-card space-y-4 p-4 sm:p-5">
          <div className="flex items-center gap-2 text-sm font-bold" style={{ color: 'var(--accent-primary)' }}>
            <Palette className="h-4 w-4" />
            卡 3｜封面、场景背景与界面定制
          </div>
          <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
            仅保留真正属于作品的外观资产；未设置阅读背景时自动回退到全局阅读背景。
          </p>
          <WorldPackVisualAssetsSection
            worldPackId={detail.meta.id}
            uiConfig={detail.meta.uiConfig}
            regions={visualRegions}
            onSaved={onVisualAssetsSaved}
            onError={onError}
            onToast={onToast}
          />

          <section className="df-surface overflow-hidden">
            <button
              type="button"
              onClick={() => setTerminologyExpanded((value) => !value)}
              aria-expanded={terminologyExpanded}
              className="flex w-full flex-wrap items-center justify-between gap-2 px-3.5 py-3 text-left"
            >
              <span className="flex items-center gap-2 font-semibold">
                {terminologyExpanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                界面称谓与推荐配色（可选）
              </span>
              <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                留空采用默认词：{DEFAULT_NEUTRAL_TERMINOLOGY.turnUnit} / {DEFAULT_NEUTRAL_TERMINOLOGY.submitAction} /{' '}
                {DEFAULT_NEUTRAL_TERMINOLOGY.saveUnit}
              </span>
            </button>
            {terminologyExpanded && (
              <div className="space-y-3 border-t p-3.5" style={{ borderColor: 'var(--border-subtle)' }}>
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                  {(
                    [
                      ['turnUnit', '回合单位', '章 / 回'],
                      ['submitAction', '发送按钮', '发送 / 续卷'],
                      ['saveUnit', '存档称谓', '存档 / 书卷'],
                      ['newSaveAction', '新建存档', '新建存档 / 新卷'],
                      ['exportAction', '导出按钮', '导出正文 / 导出书卷'],
                      ['sandboxTitle', '沙盘标题', '实时沙盘 / 局势沙盘'],
                    ] as const
                  ).map(([key, label, placeholder]) => (
                    <label key={key} className="space-y-1">
                      <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>{label}</span>
                      <input
                        value={metaDraft.uiConfig?.terminology?.[key] || ''}
                        onChange={(event) =>
                          onMetaChange({
                            ...metaDraft,
                            uiConfig: {
                              ...(metaDraft.uiConfig || {}),
                              terminology: {
                                ...(metaDraft.uiConfig?.terminology || {}),
                                [key]: event.target.value,
                              },
                            },
                          })
                        }
                        placeholder={placeholder}
                        className="df-input w-full px-2.5 py-1 text-xs"
                      />
                    </label>
                  ))}
                </div>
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
                  <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                    仅当全局外观设为「跟随作品默认」时生效。
                  </span>
                </label>
              </div>
            )}
          </section>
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
              卡 4｜事后质检护栏（进阶）
            </span>
            <Badge tone="amber">仅事后质检 · 不进主笔上下文</Badge>
          </button>
          {guardrailExpanded && (
            <div className="space-y-4 border-t p-3.5 sm:p-5" style={{ borderColor: 'var(--border-subtle)' }}>
              <p className="text-[11px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                每回合正文写完后，由后台质检模型复查是否越线；命中才会弹出「一键精修」。这些规则不会发给主笔参考，事前约束请写在上方「沙盒规则与红线」。
              </p>
              {jevConfigured === false && (
                <div
                  className="flex items-start gap-2 rounded-xl px-3 py-2.5 text-[11px]"
                  style={{ background: 'rgba(245, 158, 11, 0.1)', color: '#f59e0b' }}
                >
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  当前未配置 Jev 质检通道，以下规则处于待机状态；可前往系统设置启用。
                </div>
              )}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-semibold" style={{ color: 'var(--text-main)' }}>
                  质检规则（{metaDraft.guardrailRules.length}）
                </div>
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
              {metaDraft.guardrailRules.length === 0 ? (
                <div className="df-surface px-3 py-3 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  暂未配置自定义护栏。可添加人物走形、设定冲突或内容边界检查。
                </div>
              ) : (
                <div className="space-y-2">
                  {metaDraft.guardrailRules.map((rule, index) => (
                    <div key={rule.key} className="df-surface space-y-2 p-3">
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
            </div>
          )}
        </section>

        {onOpenTextRules && (
          <div className="df-surface flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-[11px]">
            <span style={{ color: 'var(--text-muted)' }}>
              如需配置本作品专属的正文替换 / 排版美化规则，可前往「写作预设 → 正文规则」并选定本作品。
            </span>
            <button type="button" onClick={onOpenTextRules} className="df-btn h-7 px-2.5 text-[11px]">
              <ExternalLink className="h-3 w-3" />
              前往正文规则
            </button>
          </div>
        )}

        <div className="flex items-center gap-2 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
          <CheckCircle2 className="h-3.5 w-3.5" style={{ color: '#10b981' }} />
          以上配置保存后，新回合与 Copilot 会读取同一份最新真源。
        </div>
      </div>
    </div>
  );
};
