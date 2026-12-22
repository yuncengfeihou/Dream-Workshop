import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Pencil,
  Plus,
  Trash2,
  User,
} from 'lucide-react';
import { resolveEffectiveOpeningPreview } from '../../shared/opening-state.js';
import { scanProtagonistRenameReferences } from '../../shared/protagonist-rename.js';
import type {
  LiveWorldState,
  WorldPackMeta,
  WorldPackOpening,
} from '../../shared/types.js';
import type { WorldPackDetailPayload } from '../api.js';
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
  onOpenOpeningDrawer: (opening: WorldPackOpening) => void;
  onCreateNewOpening: () => void;
  openingOrderIds?: string[];
  openingOrderDirty?: boolean;
  onReorderOpenings: (orderedIds: string[]) => void;
  onDeleteOpening: (openingId: string) => void;
}

export const WorldPackOpeningPanel: React.FC<Props> = ({
  detail,
  metaDraft,
  onMetaChange,
  initialStateDraft,
  onInitialStateChange,
  initialStateDirty,
  onOpenOpeningDrawer,
  onCreateNewOpening,
  openingOrderIds,
  openingOrderDirty = false,
  onReorderOpenings,
  onDeleteOpening,
}) => {
  const [initialExpanded, setInitialExpanded] = useState(false);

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

  const initialSummary = `${initialStateDraft.world.eraDate || '未填纪年'} · ${
    initialStateDraft.world.location || '未填地点'
  } · 初始人物 ${Object.keys(initialStateDraft.characters || {}).length} 人`;

  const oldName = detail.meta.protagonistName.trim();
  const nextName = metaDraft.protagonistName.trim();
  const renameImpact = useMemo(() => {
    if (!oldName || !nextName || oldName === nextName) return null;
    return scanProtagonistRenameReferences({
      meta: metaDraft,
      initialState: initialStateDraft,
      entities: detail.entities,
      relations: detail.relations,
      openings: detail.openings,
      from: oldName,
      to: nextName,
    });
  }, [oldName, nextName, metaDraft, initialStateDraft, detail.entities, detail.relations, detail.openings]);

  return (
    <div className="flex-1 overflow-y-auto p-3 sm:p-6" data-testid="worldpack-opening-panel">
      <div className="mx-auto max-w-5xl space-y-5 text-xs sm:space-y-6">
        {/* 1. 主角模式与默认主角设定 */}
        <section className="df-card space-y-3 p-4 sm:p-5">
          <div className="flex items-center gap-2 text-sm font-bold" style={{ color: 'var(--accent-primary)' }}>
            <User className="h-4 w-4" />
            <span>主角设定</span>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1.5">
              <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                主角模式（仅作用于未来新建存档）
              </span>
              <div data-testid="protagonist-mode-select" className="w-full">
                <DfSelect
                  value={metaDraft.protagonistMode}
                  onChange={(value) =>
                    onMetaChange({
                      ...metaDraft,
                      protagonistMode: value === 'fixed' ? 'fixed' : 'customizable',
                    })
                  }
                  size="sm"
                  className="w-full"
                  options={[
                    { value: 'fixed', label: '固定主角（新建存档不可改名或选面具）' },
                    { value: 'customizable', label: '开放自定（可选默认、改名、面具或自定义）' },
                  ]}
                />
              </div>
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="flex items-center justify-between gap-2 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                <span>默认主角姓名（用于人称替换、视角定位与初始状态同步）</span>
                <span className="text-[10px] opacity-80">新建存档默认主角名</span>
              </span>
              <input
                value={metaDraft.protagonistName}
                onChange={(event) => onMetaChange({ ...metaDraft, protagonistName: event.target.value })}
                placeholder="主角名（必填）"
                className="df-input w-full px-3 py-1.5 text-xs"
              />
            </label>
          </div>
          <label className="flex flex-col gap-1.5">
            <span className="flex items-center justify-between gap-2 text-[11px]" style={{ color: 'var(--text-muted)' }}>
              <span>默认主角设定（留空则仅输出姓名与简洁提示）</span>
              <span className="text-[10px] opacity-80">支持 {'{{user}}'} / {'{{protagonist}}'} 占位符</span>
            </span>
            <textarea
              data-testid="default-protagonist-profile"
              value={metaDraft.defaultProtagonistProfile || ''}
              onChange={(event) => onMetaChange({ ...metaDraft, defaultProtagonistProfile: event.target.value })}
              maxLength={8000}
              placeholder="填写默认主角的身份、性格、过往或能力边界；可用 {{user}} 代表当前主角"
              rows={5}
              className="df-input w-full px-3 py-2 text-xs leading-relaxed"
            />
          </label>
          {renameImpact && (
            <div
              className="rounded-xl border px-3 py-2 text-[11px] leading-relaxed"
              style={{
                borderColor: 'rgba(245, 158, 11, 0.4)',
                background: 'rgba(245, 158, 11, 0.1)',
                color: 'var(--log-warn)',
              }}
            >
              <div className="font-medium">
                将主角名由「{oldName}」改为「{nextName}」：保存时会再次确认改名影响。
              </div>
              <div className="mt-1" style={{ color: 'var(--text-secondary)' }}>
                自动同步：{renameImpact.structural.length > 0 ? renameImpact.structural.join('、') : '初始状态无结构化引用'}
              </div>
              {renameImpact.literal.length > 0 && (
                <div className="mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                  仍需手动核对：{renameImpact.literal.slice(0, 4).join('、')}
                  {renameImpact.literal.length > 4 ? ` 等 ${renameImpact.literal.length} 处` : ''}
                </div>
              )}
            </div>
          )}
        </section>

        {/* 2. 作品默认开局初始状态（折叠） */}
        <section className="df-card space-y-4 p-4 sm:p-5">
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
        </section>

        {/* 3. 开场白列表 */}
        <section className="df-card space-y-4 p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-sm font-bold" style={{ color: 'var(--accent-primary)' }}>
                开场白（{detail.openings.length}）
              </div>
              <p className="mt-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                每条开场白可按需覆盖时间、阶段、主角与初始人物状态；未覆盖项自动继承作品默认初始状态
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

          {openingOrderDirty && (
            <div
              className="rounded-xl border px-3 py-2 text-[11px]"
              style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-page)', color: 'var(--log-warn)' }}
            >
              开场白顺序有未保存修改，请使用底部统一保存栏「校验并保存 / 放弃更改」处理。
            </div>
          )}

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
                    style={{ color: 'var(--text-muted)', touchAction: 'none' }}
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
                      {eff.hasOverrides && (
                        <span
                          className="df-pill h-4.5 px-1.5 text-[10px] font-medium"
                          style={{ background: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' }}
                        >
                          已覆盖开局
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
                        时间：<strong>{eff.effectiveEraDate || '未设置'}</strong>
                        <span className="ml-1 opacity-70">({eff.eraDateSource === 'override' ? '本开场覆盖' : '继承默认'})</span>
                      </span>
                      <span className="opacity-35">·</span>
                      <span>
                        阶段：<strong>第 {eff.effectivePhase} 阶段{eff.phaseName ? ` · ${eff.phaseName}` : ''}</strong>
                        <span className="ml-1 opacity-70">({eff.phaseSource === 'override' ? '本开场覆盖' : '继承默认'})</span>
                      </span>
                      <span className="opacity-35">·</span>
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
      </div>
    </div>
  );
};
