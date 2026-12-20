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
  Trash2,
  Type,
} from 'lucide-react';
import { THEME_PRESETS } from '../../shared/themes.js';
import type {
  PresetDocument,
  ThemePresetId,
  UiColorMode,
  UiFontPreset,
  WorldPackMeta,
} from '../../shared/types.js';
import { api, ApiHttpError, type WorldPackDetailPayload } from '../api.js';
import { CsvTextInput } from './CsvTextInput.js';
import { DfSelect } from './DfSelect.js';
import { PromptDialog, useConfirmDialog } from './DialogModal.js';
import { WorldPackVisualAssetsSection } from './WorldPackVisualAssetsSection.js';

interface Props {
  detail: WorldPackDetailPayload;
  metaDraft: WorldPackMeta;
  onMetaChange: (next: WorldPackMeta) => void;
  presets: PresetDocument[];
  defaultGeneralPresetId?: string | null;
  onPresetsRefresh: () => Promise<void>;
  onWorldPackChanged?: () => Promise<void>;
  onEditPreset?: (presetId: string) => void;
  onVisualAssetsSaved: (updatedMeta: WorldPackMeta) => Promise<void> | void;
  onError: (stage: string, title: string, err: unknown) => void;
  onToast: (message: string) => void;
  expandSection?: 'appearance' | null;
  expandNonce?: number;
}

export const WorldPackConfigPanel: React.FC<Props> = ({
  detail,
  metaDraft,
  onMetaChange,
  presets,
  defaultGeneralPresetId = null,
  onPresetsRefresh,
  onWorldPackChanged,
  onEditPreset,
  onVisualAssetsSaved,
  onError,
  onToast,
  expandSection = null,
  expandNonce,
}) => {
  const { confirm, confirmDialog } = useConfirmDialog();
  const [appearanceExpanded, setAppearanceExpanded] = useState(false);
  const [busyPreset, setBusyPreset] = useState(false);
  const [cloneToGeneralOpen, setCloneToGeneralOpen] = useState(false);

  useEffect(() => {
    if (!expandSection || !expandNonce) return;
    if (expandSection === 'appearance') setAppearanceExpanded(true);
  }, [expandSection, expandNonce]);

  const generalPresets = useMemo(
    () => presets.filter((p) => !p.ownerWorldPackId),
    [presets],
  );

  const defaultGeneralPreset = useMemo(
    () =>
      (defaultGeneralPresetId
        ? generalPresets.find((p) => p.id === defaultGeneralPresetId)
        : null) ||
      generalPresets.find((p) => p.id === 'dreamforge-native') ||
      generalPresets[0] ||
      null,
    [generalPresets, defaultGeneralPresetId],
  );

  const exclusivePreset = useMemo(
    () => presets.find((p) => p.ownerWorldPackId === metaDraft.id) || null,
    [presets, metaDraft.id],
  );

  const activeEffectivePreset = exclusivePreset || defaultGeneralPreset;

  const patchUiField = (patch: Partial<NonNullable<WorldPackMeta['uiConfig']>>) => {
    onMetaChange({
      ...metaDraft,
      uiConfig: { ...(metaDraft.uiConfig || {}), ...patch },
    });
  };

  const suggestGeneralCopyName = (baseTitle: string) => {
    const clean = `${baseTitle.trim() || '作品'}（通用）`;
    const taken = new Set(generalPresets.map((p) => p.name.trim().toLowerCase()));
    if (!taken.has(clean.toLowerCase())) return clean;
    for (let i = 2; i < 1000; i += 1) {
      const candidate = `${clean}（${i}）`;
      if (!taken.has(candidate.toLowerCase())) return candidate;
    }
    return clean;
  };

  const handleCreateExclusivePreset = async () => {
    if (busyPreset || exclusivePreset) return;
    setBusyPreset(true);
    try {
      const { preset } = await api.createPreset({
        ...(defaultGeneralPreset ? { cloneFromId: defaultGeneralPreset.id } : {}),
        ownerWorldPackId: metaDraft.id,
      });
      await Promise.all([onPresetsRefresh(), onWorldPackChanged?.()]);
      onToast(`已为「${preset.name}」创建专属预设，名称固定跟随作品标题`);
    } catch (err) {
      onError('预设', '创建本作品专属预设失败', err);
    } finally {
      setBusyPreset(false);
    }
  };

  const handleConfirmCloneToGeneral = async (name: string) => {
    if (!exclusivePreset) return;
    const clean = name.trim();
    if (!clean) return;
    if (generalPresets.some((p) => p.name.trim().toLowerCase() === clean.toLowerCase())) {
      onToast(`已存在同名通用预设「${clean}」，请更换名称`);
      return;
    }
    setBusyPreset(true);
    try {
      const { preset } = await api.createPreset({
        name: clean,
        cloneFromId: exclusivePreset.id,
      });
      await onPresetsRefresh();
      setCloneToGeneralOpen(false);
      onToast(`已复制为通用预设「${preset.name}」`);
    } catch (err) {
      onError('预设', '复制为通用预设失败', err);
    } finally {
      setBusyPreset(false);
    }
  };

  const handleDeleteExclusivePreset = async () => {
    if (!exclusivePreset || busyPreset) return;
    const confirmed = await confirm({
      title: '删除本作品专属预设？',
      description: `删除后，本作品将自动恢复使用默认通用预设「${defaultGeneralPreset?.name || '默认通用预设'}」。此操作不可撤销。`,
      confirmText: '确认删除',
      tone: 'danger',
    });
    if (!confirmed) return;
    setBusyPreset(true);
    try {
      try {
        await api.deletePreset(exclusivePreset.id);
      } catch (err) {
        if (err instanceof ApiHttpError && err.status === 409 && err.code === 'PRESET_IN_USE') {
          const forceConfirm = await confirm({
            title: '专属预设仍被存档引用',
            description: '仍有存档记录着该专属预设；强制删除后，这些存档后续回合将自动回退至默认通用预设。确定继续？',
            confirmText: '强制删除',
            tone: 'danger',
          });
          if (!forceConfirm) return;
          await api.deletePreset(exclusivePreset.id, { force: true });
        } else {
          throw err;
        }
      }
      await Promise.all([onPresetsRefresh(), onWorldPackChanged?.()]);
      onToast('已删除专属预设，本作品恢复使用默认通用预设');
    } catch (err) {
      onError('预设', '删除专属预设失败', err);
    } finally {
      setBusyPreset(false);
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

        {/* 2. 作品预设（专属 0/1 套 vs 默认通用预设） */}
        <section className="df-card space-y-3 p-4 sm:p-5" data-testid="worldpack-preset-card">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-bold" style={{ color: 'var(--accent-primary)' }}>
              <Sliders className="h-4 w-4" />
              <span>作品预设</span>
            </div>
            <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              {exclusivePreset
                ? '已启用专属预设（每部作品至多 1 套，名称固定跟随作品标题）'
                : '未建专属预设时，新建存档自动使用默认通用预设'}
            </span>
          </div>

          {exclusivePreset ? (
            <div className="space-y-3">
              <div className="df-surface flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <span
                    className="df-badge h-5 shrink-0 px-1.5 text-[10px] font-medium"
                    style={{ background: 'var(--accent-secondary-soft)', color: 'var(--accent-secondary)' }}
                  >
                    作品专属
                  </span>
                  <strong className="truncate" style={{ color: 'var(--text-main)' }}>
                    {detail.meta.title}
                  </strong>
                  <span className="opacity-75">· 导出作品包 JSON 时自动随包打包，不可改名</span>
                </div>
                {exclusivePreset.spec && (
                  <span className="font-mono text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                    {exclusivePreset.spec.targetMinChars}–{exclusivePreset.spec.targetMaxChars ?? '∞'} 字
                    {exclusivePreset.spec.narrativeCadence ? ` · ${exclusivePreset.spec.narrativeCadence === 'dialogue' ? '对话节奏' : '小说叙事'}` : ''}
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {onEditPreset && (
                  <button
                    type="button"
                    onClick={() => onEditPreset(exclusivePreset.id)}
                    className="df-btn-primary h-8 gap-1 px-3 text-xs"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    <span>去编辑专属预设</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={busyPreset}
                  onClick={() => setCloneToGeneralOpen(true)}
                  className="df-btn h-8 gap-1 px-2.5 text-xs"
                >
                  <Copy className="h-3.5 w-3.5" />
                  <span>复制为通用预设</span>
                </button>
                <button
                  type="button"
                  disabled={busyPreset}
                  onClick={() => void handleDeleteExclusivePreset()}
                  className="df-btn-ghost df-btn-ghost-danger h-8 gap-1 px-2.5 text-xs"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>删除专属预设（恢复默认通用）</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="df-surface flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <span
                    className="df-badge h-5 shrink-0 px-1.5 text-[10px] font-medium"
                    style={{ background: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' }}
                  >
                    默认通用
                  </span>
                  <strong className="truncate" style={{ color: 'var(--text-main)' }}>
                    {activeEffectivePreset?.name || '暂无可用通用预设'}
                  </strong>
                </div>
                {activeEffectivePreset?.spec && (
                  <span className="font-mono text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                    {activeEffectivePreset.spec.targetMinChars}–{activeEffectivePreset.spec.targetMaxChars ?? '∞'} 字
                    {activeEffectivePreset.spec.narrativeCadence ? ` · ${activeEffectivePreset.spec.narrativeCadence === 'dialogue' ? '对话节奏' : '小说叙事'}` : ''}
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  data-testid="create-exclusive-preset-btn"
                  disabled={busyPreset}
                  onClick={() => void handleCreateExclusivePreset()}
                  className="df-btn-primary h-8 gap-1 px-3 text-xs"
                >
                  <Copy className="h-3.5 w-3.5" />
                  <span>{busyPreset ? '创建中…' : '创建本作品专属预设'}</span>
                </button>
                {onEditPreset && defaultGeneralPreset && (
                  <button
                    type="button"
                    onClick={() => onEditPreset(defaultGeneralPreset.id)}
                    className="df-btn h-8 gap-1 px-2.5 text-xs"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    <span>查看默认通用预设</span>
                  </button>
                )}
              </div>
            </div>
          )}
        </section>

        {/* 3. 默认折叠：作品外观（默认主题/明暗/字体） */}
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
              默认主题 · 明暗 · 字体（仅玩家选择跟随作品默认时生效）
            </span>
          </button>
          {appearanceExpanded && (
            <div className="border-t p-3.5 sm:p-4" style={{ borderColor: 'var(--border-subtle)' }}>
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
            </div>
          )}
        </section>

        <div className="flex items-center gap-2 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
          <CheckCircle2 className="h-3.5 w-3.5" style={{ color: 'var(--accent-secondary)' }} />
          <span>主角名、开局初始状态与开场白位于「主角与开局」；玩法开关与规则位于「玩法与规则」；状态栏格式约定可写入预设模块或常驻设定词条。</span>
        </div>
        <span className="hidden">{detail.meta.id}</span>
      </div>

      {confirmDialog}

      <PromptDialog
        open={cloneToGeneralOpen}
        title="复制为通用预设"
        label="新通用预设名称（不可与现有通用预设重复）"
        defaultValue={suggestGeneralCopyName(detail.meta.title)}
        onClose={() => setCloneToGeneralOpen(false)}
        onConfirm={(val) => void handleConfirmCloneToGeneral(val)}
      />
    </div>
  );
};
