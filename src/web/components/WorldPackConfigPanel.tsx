import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  Pencil,
  Plus,
  Sliders,
  Trash2,
} from 'lucide-react';
import { resolveEffectiveOpeningPreview } from '../../shared/opening-state.js';
import type {
  LiveWorldState,
  PresetDocument,
  WorldPackMeta,
  WorldPackOpening,
} from '../../shared/types.js';
import { api, type WorldPackDetailPayload } from '../api.js';
import { CsvTextInput } from './CsvTextInput.js';
import { DfSelect } from './DfSelect.js';
import { WorldPackInitialStateEditor } from './WorldPackInitialStateEditor.js';
import { useDragReorder } from './useDragReorder.js';

interface Props {
  detail: WorldPackDetailPayload;
  metaDraft: WorldPackMeta;
  onMetaChange: (next: WorldPackMeta) => void;
  initialStateDraft: LiveWorldState;
  onInitialStateChange: (next: LiveWorldState) => void;
  initialStateDirty: boolean;
  presets: PresetDocument[];
  onPresetsRefresh: () => Promise<void>;
  onEditPreset?: (presetId: string) => void;
  onOpenOpeningDrawer: (opening: WorldPackOpening) => void;
  onCreateNewOpening: () => void;
  openingOrderIds?: string[];
  openingOrderDirty?: boolean;
  onReorderOpenings: (orderedIds: string[]) => void;
  onDeleteOpening: (openingId: string) => void;
  onError: (stage: string, title: string, err: unknown) => void;
  onToast: (message: string) => void;
}

export const WorldPackConfigPanel: React.FC<Props> = ({
  detail,
  metaDraft,
  onMetaChange,
  initialStateDraft,
  onInitialStateChange,
  initialStateDirty,
  presets,
  onPresetsRefresh,
  onEditPreset,
  onOpenOpeningDrawer,
  onCreateNewOpening,
  openingOrderIds,
  openingOrderDirty = false,
  onReorderOpenings,
  onDeleteOpening,
  onError,
  onToast,
}) => {
  const [initialExpanded, setInitialExpanded] = useState(false);
  const [cloningExclusive, setCloningExclusive] = useState(false);

  const orderedOpenings = useMemo(() => {
    if (!openingOrderIds) return detail.openings;
    const byId = new Map(detail.openings.map((opening) => [opening.id, opening]));
    const ordered = openingOrderIds
      .map((id) => byId.get(id))
      .filter((opening): opening is WorldPackOpening => Boolean(opening));
    for (const opening of detail.openings) {
      if (!ordered.some((item) => item.id === opening.id)) ordered.push(opening);
    }
    return ordered;
  }, [detail.openings, openingOrderIds]);

  const openingDrag = useDragReorder<WorldPackOpening>({
    items: orderedOpenings,
    getId: (opening) => opening.id,
    getLabel: (opening) => `拖拽排序开场白：${opening.title}`,
    onReorder: (draggedId, targetId, position) => {
      const ids = orderedOpenings.map((opening) => opening.id);
      const from = ids.indexOf(draggedId);
      if (from < 0) return;
      const [moved] = ids.splice(from, 1);
      const targetIdx = ids.indexOf(targetId);
      if (targetIdx < 0) return;
      ids.splice(position === 'before' ? targetIdx : targetIdx + 1, 0, moved);
      onReorderOpenings(ids);
    },
  });

  const allowedPresets = useMemo(
    () => presets.filter((p) => !p.ownerWorldPackId || p.ownerWorldPackId === metaDraft.id),
    [presets, metaDraft.id],
  );

  const boundPreset = useMemo(
    () => (metaDraft.defaultPresetId ? allowedPresets.find((p) => p.id === metaDraft.defaultPresetId) || null : null),
    [allowedPresets, metaDraft.defaultPresetId],
  );

  const initialSummary = `${initialStateDraft.world.eraDate || '未填纪年'} · ${
    initialStateDraft.world.location || '未填地点'
  } · 初始人物 ${Object.keys(initialStateDraft.characters || {}).length} 人`;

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
    <div className="flex-1 overflow-y-auto p-3 sm:p-6">
      <div className="mx-auto max-w-5xl space-y-5 text-xs sm:space-y-6">
        {/* 1. 基本信息 */}
        <section className="df-card space-y-4 p-4 sm:p-5">
          <div className="flex items-center gap-2 text-sm font-bold" style={{ color: 'var(--accent-primary)' }}>
            <BookOpen className="h-4 w-4" />
            作品基本信息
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
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1.5">
              <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>副标题 / 一句话定位</span>
              <input
                value={metaDraft.subtitle}
                onChange={(event) => onMetaChange({ ...metaDraft, subtitle: event.target.value })}
                placeholder="例如：明末暗涌中的群像权谋"
                className="df-input w-full px-3 py-1.5 text-xs"
              />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>题材</span>
              <input
                value={metaDraft.genre}
                onChange={(event) => onMetaChange({ ...metaDraft, genre: event.target.value })}
                placeholder="例如：古风权谋 / 都市奇幻"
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

        {/* 2. 默认预设 */}
        <section className="df-card space-y-3 p-4 sm:p-5" data-testid="worldpack-default-preset-card">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-bold" style={{ color: 'var(--accent-primary)' }}>
              <Sliders className="h-4 w-4" />
              默认预设
            </div>
            <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              新建存档时自动带入；字数、叙事形态与动作去重词表统一由该预设控制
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

        {/* 3. 开局设置（默认初始状态 + 开场白列表） */}
        <section className="df-card space-y-4 p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-sm font-bold" style={{ color: 'var(--accent-primary)' }}>
                开局设置与开场白（{detail.openings.length}）
              </div>
              <p className="mt-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                各条开场白未单独指定地点或天气时，自动继承下方作品默认初始状态；修改后右侧徽章即时同步预览
              </p>
            </div>
            <button
              type="button"
              data-testid="add-opening-btn"
              onClick={onCreateNewOpening}
              className="df-btn-primary h-8 gap-1 px-3 text-xs"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>新增开场白</span>
            </button>
          </div>

          {/* 折叠：默认初始状态 */}
          <div className="overflow-hidden rounded-xl border" style={{ borderColor: 'var(--border-subtle)' }}>
            <button
              type="button"
              onClick={() => setInitialExpanded((value) => !value)}
              aria-expanded={initialExpanded}
              className="flex w-full flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-left"
              style={{ background: 'var(--bg-elevated)' }}
            >
              <span className="flex items-center gap-1.5 text-xs font-semibold" style={{ color: 'var(--text-main)' }}>
                {initialExpanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                <span>作品默认开局初始状态</span>
                {initialStateDirty && (
                  <span
                    className="df-pill h-4.5 px-1.5 text-[10px] font-medium"
                    style={{ background: 'rgba(245, 158, 11, 0.14)', color: 'var(--log-warn)' }}
                  >
                    未保存
                  </span>
                )}
              </span>
              <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                {initialSummary}
              </span>
            </button>
            {initialExpanded && (
              <div className="space-y-4 border-t p-3.5 sm:p-4" style={{ borderColor: 'var(--border-subtle)' }}>
                <WorldPackInitialStateEditor value={initialStateDraft} meta={metaDraft} onChange={onInitialStateChange} />
              </div>
            )}
          </div>

          {openingOrderDirty && (
            <div
              className="rounded-xl border px-3 py-2 text-[11px]"
              style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-page)', color: 'var(--log-warn)' }}
            >
              开场白顺序有未保存修改，请使用底部统一保存栏「校验并保存 / 放弃更改」处理。
            </div>
          )}

          {/* 嵌入式开场白列表（拖拽草稿态，由统一底栏显式保存） */}
          <div className="space-y-2" data-testid="worldpack-openings-list">
            {orderedOpenings.map((op, index) => {
              const eff = resolveEffectiveOpeningPreview({
                meta: metaDraft,
                initialState: initialStateDraft,
                opening: op,
                allEntities: detail.entities,
              });
              return (
                <div
                  key={op.id}
                  {...openingDrag.getRowProps(op)}
                  data-opening-row={op.id}
                  className="df-opening-row df-surface flex items-center gap-2 p-3 transition-colors hover:border-[var(--border-strong)]"
                >
                  <button
                    type="button"
                    {...openingDrag.getHandleProps(op)}
                    onClick={(event) => event.stopPropagation()}
                    className="df-btn-ghost h-7 w-6 shrink-0 cursor-grab p-0 active:cursor-grabbing"
                    style={{ color: 'var(--text-muted)' }}
                    title="拖拽排序（≡，Alt+↑/↓ 微调）"
                  >
                    <span aria-hidden="true">≡</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenOpeningDrawer(op)}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs font-semibold" style={{ color: 'var(--text-main)' }}>
                        {op.title}
                      </span>
                      {index === 0 && (
                        <span
                          className="df-pill h-4.5 px-1.5 text-[10px] font-medium"
                          style={{ background: 'var(--accent-secondary-soft)', color: 'var(--accent-secondary)' }}
                        >
                          默认开局
                        </span>
                      )}
                      {!eff.regionMatched && (
                        <span
                          className="df-pill h-4.5 gap-1 px-1.5 text-[10px] font-medium"
                          style={{ background: 'rgba(245, 158, 11, 0.14)', color: 'var(--log-warn)' }}
                        >
                          <AlertTriangle className="h-3 w-3" />
                          <span>未匹配大区</span>
                        </span>
                      )}
                    </div>
                    {op.description && (
                      <div className="mt-1 line-clamp-1 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                        {op.description}
                      </div>
                    )}
                    <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[10.5px]" style={{ color: 'var(--text-secondary)' }}>
                      <span>
                        地点：<strong>{eff.effectiveLocation || '未设置'}</strong>
                        <span className="ml-1 opacity-70">({eff.locationSource === 'override' ? '本开场覆盖' : '继承默认'})</span>
                      </span>
                      <span className="opacity-35">·</span>
                      <span>
                        天气：<strong>{eff.effectiveWeather || '未设置'}</strong>
                        <span className="ml-1 opacity-70">({eff.weatherSource === 'override' ? '本开场覆盖' : '继承默认'})</span>
                      </span>
                    </div>
                  </button>

                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => onOpenOpeningDrawer(op)}
                      className="df-btn-ghost h-7 w-7 p-0"
                      style={{ color: 'var(--accent-primary)' }}
                      title={`编辑开场白 ${op.title}`}
                      aria-label={`编辑开场白 ${op.title}`}
                    >
                      <Pencil className="h-3 w-3" />
                    </button>
                    {detail.openings.length > 1 && (
                      <button
                        type="button"
                        onClick={() => onDeleteOpening(op.id)}
                        className="df-btn-ghost df-btn-ghost-danger h-7 w-7 p-0"
                        title="删除开场白"
                        aria-label={`删除开场白 ${op.title}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        <div className="flex items-center gap-2 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
          <CheckCircle2 className="h-3.5 w-3.5" style={{ color: 'var(--accent-secondary)' }} />
          <span>外观主题与封面设置位于「外观与界面」，导演/场记/质检规则位于「玩法与规则」。</span>
        </div>
      </div>
    </div>
  );
};
