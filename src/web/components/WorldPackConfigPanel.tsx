import React, { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  Palette,
  Sliders,
  Type,
} from 'lucide-react';
import { THEME_PRESETS } from '../../shared/themes.js';
import type {
  PresetDocument,
  ThemePresetId,
  UiColorMode,
  UiFontPreset,
  UiTerminology,
  WorldPackMeta,
} from '../../shared/types.js';
import { api, type WorldPackDetailPayload } from '../api.js';
import { CsvTextInput } from './CsvTextInput.js';
import { DfSelect } from './DfSelect.js';
import { WorldPackVisualAssetsSection } from './WorldPackVisualAssetsSection.js';

interface Props {
  detail: WorldPackDetailPayload;
  metaDraft: WorldPackMeta;
  onMetaChange: (next: WorldPackMeta) => void;
  presets: PresetDocument[];
  onPresetsRefresh: () => Promise<void>;
  onEditPreset?: (presetId: string) => void;
  onVisualAssetsSaved: (updatedMeta: WorldPackMeta) => Promise<void> | void;
  onError: (stage: string, title: string, err: unknown) => void;
  onToast: (message: string) => void;
  expandSection?: 'appearance' | 'writing' | null;
  expandNonce?: number;
}

const TERMINOLOGY_FIELDS: Array<{ key: keyof UiTerminology; label: string; placeholder: string }> = [
  { key: 'appName', label: '应用名', placeholder: '造梦工坊' },
  { key: 'turnUnit', label: '回目单位', placeholder: '回' },
  { key: 'prologueLabel', label: '序幕称谓', placeholder: '序幕' },
  { key: 'submitAction', label: '发送动作', placeholder: '落笔' },
  { key: 'saveUnit', label: '存档单位', placeholder: '档' },
  { key: 'newSaveAction', label: '新建存档', placeholder: '新建存档' },
  { key: 'exportAction', label: '导出动作', placeholder: '导出' },
  { key: 'playLabel', label: '游玩区名', placeholder: '游玩' },
  { key: 'libraryLabel', label: '书架区名', placeholder: '书架' },
  { key: 'worldLabel', label: '作品区名', placeholder: '作品' },
  { key: 'presetLabel', label: '预设区名', placeholder: '预设' },
  { key: 'memoryLabel', label: '记忆区名', placeholder: '记忆' },
  { key: 'inspectorLabel', label: '详情区名', placeholder: '详情' },
  { key: 'actionPromptPrefix', label: '行动提示前缀', placeholder: '你要做什么？' },
  { key: 'streamingLabel', label: '推演中提示', placeholder: '正在推演…' },
  { key: 'sandboxTitle', label: '沙盘标题', placeholder: '沙盘' },
  { key: 'overviewTab', label: '概览页签', placeholder: '概览' },
  { key: 'charactersTab', label: '人物页签', placeholder: '人物' },
  { key: 'memoryTab', label: '记忆页签', placeholder: '记忆' },
  { key: 'canonTab', label: '考据页签', placeholder: '考据' },
];

export const WorldPackConfigPanel: React.FC<Props> = ({
  detail,
  metaDraft,
  onMetaChange,
  presets,
  onPresetsRefresh,
  onEditPreset,
  onVisualAssetsSaved,
  onError,
  onToast,
  expandSection = null,
  expandNonce,
}) => {
  const [appearanceExpanded, setAppearanceExpanded] = useState(false);
  const [writingExpanded, setWritingExpanded] = useState(false);
  const [cloningExclusive, setCloningExclusive] = useState(false);

  useEffect(() => {
    if (!expandSection || !expandNonce) return;
    if (expandSection === 'appearance') setAppearanceExpanded(true);
    if (expandSection === 'writing') setWritingExpanded(true);
  }, [expandSection, expandNonce]);

  const allowedPresets = useMemo(
    () => presets.filter((p) => !p.ownerWorldPackId || p.ownerWorldPackId === metaDraft.id),
    [presets, metaDraft.id],
  );

  const boundPreset = useMemo(
    () => (metaDraft.defaultPresetId ? allowedPresets.find((p) => p.id === metaDraft.defaultPresetId) || null : null),
    [allowedPresets, metaDraft.defaultPresetId],
  );

  const patchUiField = (patch: Partial<NonNullable<WorldPackMeta['uiConfig']>>) => {
    onMetaChange({
      ...metaDraft,
      uiConfig: { ...(metaDraft.uiConfig || {}), ...patch },
    });
  };

  const patchTerminology = (key: keyof UiTerminology, value: string) => {
    const next: Record<string, string> = { ...((metaDraft.uiConfig?.terminology || {}) as Record<string, string>) };
    const clean = value.trim();
    if (clean) next[key] = value;
    else delete next[key];
    patchUiField({ terminology: Object.keys(next).length > 0 ? (next as UiTerminology) : undefined });
  };

  const handleCloneExclusivePreset = async () => {
    if (cloningExclusive) return;
    const sourceId =
      boundPreset?.id ||
      allowedPresets.find((p) => p.id === 'dreamforge-native')?.id ||
      allowedPresets[0]?.id;
    setCloningExclusive(true);
    try {
      const { preset } = await api.createPreset({
        ...(sourceId ? { cloneFromId: sourceId } : {}),
        name: `${metaDraft.title.trim() || '本作品'} · 专属预设`,
        ownerWorldPackId: metaDraft.id,
      });
      await onPresetsRefresh();
      onMetaChange({ ...metaDraft, defaultPresetId: preset.id });
      onToast(`已创建专属预设「${preset.name}」并填入默认绑定，请点击底部「校验并保存」落盘`);
    } catch (err) {
      onError('预设', '复制为专属预设失败', err);
    } finally {
      setCloningExclusive(false);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto p-3 sm:p-6" data-testid="worldpack-config-panel">
      <div className="mx-auto max-w-5xl space-y-5 text-xs sm:space-y-6">
        {/* 1. 基本信息（封面 + 标题/作者/简介/标签） */}
        <section className="df-card space-y-4 p-4 sm:p-5">
          <div className="flex items-center gap-2 text-sm font-bold" style={{ color: 'var(--accent-primary)' }}>
            <BookOpen className="h-4 w-4" />
            <span>作品基本信息</span>
          </div>

          <WorldPackVisualAssetsSection
            worldPackId={metaDraft.id}
            uiConfig={metaDraft.uiConfig}
            onSaved={onVisualAssetsSaved}
            onError={onError}
            onToast={onToast}
          />

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1.5">
              <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>作品标题</span>
              <input
                value={metaDraft.title}
                onChange={(event) => onMetaChange({ ...metaDraft, title: event.target.value })}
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
            <span className="flex items-center justify-between gap-2 text-[11px]" style={{ color: 'var(--text-muted)' }}>
              <span>作品简介（可选，多行）</span>
              <span className="text-[10px] opacity-80">用于书架卡片展示，不进入 AI 上下文</span>
            </span>
            <textarea
              value={metaDraft.description || ''}
              onChange={(event) => onMetaChange({ ...metaDraft, description: event.target.value })}
              rows={3}
              maxLength={2000}
              placeholder="用两三句话概括作品卖点与故事基调（留空则不展示）"
              className="df-input w-full resize-y p-2.5 text-xs leading-relaxed"
            />
          </label>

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

        {/* 2. 默认预设 */}
        <section className="df-card space-y-3 p-4 sm:p-5" data-testid="worldpack-default-preset-card">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-bold" style={{ color: 'var(--accent-primary)' }}>
              <Sliders className="h-4 w-4" />
              <span>默认预设</span>
            </div>
            <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              新建存档时自动带入；字数、叙事模式与动作去重词表统一由该预设控制
            </span>
          </div>

          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="min-w-0 flex-1">
              <DfSelect
                value={metaDraft.defaultPresetId || ''}
                onChange={(val) => {
                  const next = { ...metaDraft };
                  if (val) next.defaultPresetId = val;
                  else delete next.defaultPresetId;
                  onMetaChange(next);
                }}
                size="sm"
                className="w-full"
                options={[
                  { value: '', label: '未指定（新建存档时使用全局默认预设）' },
                  ...allowedPresets.map((p) => ({
                    value: p.id,
                    label: p.name,
                    badge: p.ownerWorldPackId ? '作品专属' : undefined,
                  })),
                ]}
              />
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-2">
              {onEditPreset && (boundPreset || allowedPresets[0]) && (
                <button
                  type="button"
                  onClick={() => onEditPreset((boundPreset || allowedPresets[0]).id)}
                  className="df-btn h-8 gap-1 px-2.5 text-xs"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  <span>去编辑预设</span>
                </button>
              )}
              <button
                type="button"
                data-testid="clone-exclusive-preset-btn"
                disabled={cloningExclusive}
                onClick={() => void handleCloneExclusivePreset()}
                className="df-btn h-8 gap-1 px-2.5 text-xs"
                style={{ color: 'var(--accent-primary)' }}
              >
                <Copy className="h-3.5 w-3.5" />
                <span>{cloningExclusive ? '复制中…' : '复制为本作品专属预设'}</span>
              </button>
            </div>
          </div>

          {boundPreset && (
            <div className="df-surface flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
              <span>
                当前绑定：<strong>{boundPreset.name}</strong>
                {boundPreset.ownerWorldPackId === metaDraft.id ? '（本作品专属 · 导出作品包 JSON 时自动随包打包）' : '（共享预设）'}
              </span>
              {boundPreset.spec && (
                <span className="font-mono text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                  {boundPreset.spec.targetMinChars}–{boundPreset.spec.targetMaxChars ?? '∞'} 字
                  {boundPreset.spec.narrativeCadence ? ` · ${boundPreset.spec.narrativeCadence === 'dialogue' ? '对话节奏' : '小说叙事'}` : ''}
                </span>
              )}
            </div>
          )}
        </section>

        {/* 3. 默认折叠：作品外观（默认主题/明暗/字体/术语） */}
        <section className="overflow-hidden rounded-xl border" style={{ borderColor: 'var(--border-subtle)' }}>
          <button
            type="button"
            onClick={() => setAppearanceExpanded((value) => !value)}
            aria-expanded={appearanceExpanded}
            data-testid="worldpack-appearance-collapse"
            className="flex w-full flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-left"
            style={{ background: 'var(--bg-elevated)' }}
          >
            <span className="flex items-center gap-1.5 text-xs font-semibold" style={{ color: 'var(--text-main)' }}>
              {appearanceExpanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
              <Palette className="h-3.5 w-3.5" style={{ color: 'var(--accent-primary)' }} />
              <span>作品外观（可选）</span>
            </span>
            <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              默认主题 · 明暗 · 字体 · 术语（仅玩家选择跟随作品默认时生效）
            </span>
          </button>
          {appearanceExpanded && (
            <div className="space-y-3.5 border-t p-3.5 sm:p-4" style={{ borderColor: 'var(--border-subtle)' }}>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <label className="flex flex-col gap-1.5">
                  <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>默认视觉主题</span>
                  <DfSelect
                    value={metaDraft.uiConfig?.themePreset || 'modern_neutral'}
                    onChange={(value) => patchUiField({ themePreset: value as ThemePresetId })}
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
                    value={metaDraft.uiConfig?.defaultColorMode || 'dark'}
                    onChange={(value) => patchUiField({ defaultColorMode: value as UiColorMode })}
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
                    value={metaDraft.uiConfig?.fontPreset || 'editorial_sans'}
                    onChange={(value) => patchUiField({ fontPreset: value as UiFontPreset })}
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
              <div className="space-y-2 border-t pt-3" style={{ borderColor: 'var(--border-subtle)' }}>
                <div className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                  界面术语覆盖（留空使用全局默认）
                </div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {TERMINOLOGY_FIELDS.map((field) => (
                    <label key={field.key} className="flex flex-col gap-1">
                      <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>{field.label}</span>
                      <input
                        value={metaDraft.uiConfig?.terminology?.[field.key] || ''}
                        onChange={(event) => patchTerminology(field.key, event.target.value)}
                        placeholder={field.placeholder}
                        maxLength={40}
                        className="df-input h-7 min-w-0 px-2 text-[11px]"
                      />
                    </label>
                  ))}
                </div>
              </div>
            </div>
          )}
        </section>

        {/* 4. 默认折叠：正文写作约定（可选） */}
        <section className="overflow-hidden rounded-xl border" style={{ borderColor: 'var(--border-subtle)' }}>
          <button
            type="button"
            onClick={() => setWritingExpanded((value) => !value)}
            aria-expanded={writingExpanded}
            data-testid="worldpack-writing-collapse"
            className="flex w-full flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-left"
            style={{ background: 'var(--bg-elevated)' }}
          >
            <span className="flex items-center gap-1.5 text-xs font-semibold" style={{ color: 'var(--text-main)' }}>
              {writingExpanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
              <span>正文写作约定（可选）</span>
            </span>
            <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              每回开头定场格式等正文级约定
            </span>
          </button>
          {writingExpanded && (
            <div className="space-y-3 border-t p-3.5 sm:p-4" style={{ borderColor: 'var(--border-subtle)' }}>
              <label className="flex flex-col gap-1.5">
                <span className="flex items-center justify-between gap-2 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  <span>每回开头定场格式（headerFormatHint，可选）</span>
                  <span className="text-[10px] opacity-80">仅正文主笔消费；留空不限制</span>
                </span>
                <input
                  value={metaDraft.headerFormatHint || ''}
                  onChange={(event) => onMetaChange({ ...metaDraft, headerFormatHint: event.target.value })}
                  placeholder="例如：[纪年·时辰｜地点｜天气]（留空不注入）"
                  className="df-input w-full px-3 py-1.5 text-xs"
                />
              </label>
              <p className="text-[10.5px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                清空保存后，正文主笔 L0 与 L2 均不再注入定场条指令；后台场记补充规则与事后质检护栏请前往「玩法与规则 → 进阶扩展 → 规则」。
              </p>
            </div>
          )}
        </section>

        <div className="flex items-center gap-2 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
          <CheckCircle2 className="h-3.5 w-3.5" style={{ color: 'var(--accent-secondary)' }} />
          <span>主角名、作品默认开局初始状态与开场白已迁至「主角与开局」；玩法开关、大区背景与规则位于「玩法与规则」。</span>
        </div>
        <span className="hidden">{detail.meta.id}</span>
      </div>
    </div>
  );
};
