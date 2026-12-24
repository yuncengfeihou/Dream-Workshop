import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  CheckCircle2,
  RotateCcw,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import { resolveEffectiveOpeningPreview } from '../../shared/opening-state.js';
import { mergeTextRules } from '../../shared/text-rules.js';
import { interpolateProtagonistPlaceholders } from '../../shared/protagonist-placeholders.js';
import type {
  DreamForgeWidgetSnapshot,
  LiveWorldState,
  TextTransformRule,
  UiColorMode,
  WorldPackEntity,
  WorldPackMeta,
  WorldPackOpening,
  WorldPackScenario,
} from '../../shared/types.js';
import { DfSelect } from './DfSelect.js';
import { useEscapeKey } from './DialogModal.js';
import { ProseRenderer } from './ProseRenderer.js';

interface Props {
  open: boolean;
  openingDraft: WorldPackOpening | null;
  isNew: boolean;
  resetNonce?: number;
  saveNonce?: number;
  dirty: boolean;
  saving: boolean;
  canDelete: boolean;
  meta: WorldPackMeta;
  scenarios: WorldPackScenario[];
  initialState: LiveWorldState;
  entities: WorldPackEntity[];
  globalTextRules: TextTransformRule[];
  previewWidgetSnapshot: DreamForgeWidgetSnapshot | null;
  colorMode: UiColorMode;
  onPatch: (patch: Partial<WorldPackOpening>) => void;
  onSave: () => void;
  onDiscard: () => void;
  onDelete: (openingId: string) => void;
  onClose: () => void;
}

export const WorldPackOpeningDrawer: React.FC<Props> = ({
  open,
  openingDraft,
  isNew,
  resetNonce = 0,
  saveNonce = 0,
  dirty,
  saving,
  canDelete,
  meta,
  scenarios,
  initialState,
  entities,
  globalTextRules,
  previewWidgetSnapshot,
  colorMode,
  onPatch,
  onSave,
  onDiscard,
  onDelete,
  onClose,
}) => {
  const [narrowPane, setNarrowPane] = useState<'edit' | 'preview'>('edit');
  const openingIdentity = `${openingDraft?.id || ''}:${isNew ? 'new' : 'saved'}`;

  useEffect(() => {
    setNarrowPane('edit');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openingIdentity, resetNonce]);

  useEscapeKey(() => {
    if (open) onClose();
  }, open);

  if (!open || !openingDraft) return null;

  const selectedScenario =
    scenarios.find((sc) => sc.id === openingDraft.scenarioId) ||
    scenarios[0] || {
      id: openingDraft.scenarioId || '',
      title: '未归属场景',
      initialState,
    };

  const effectivePreview = resolveEffectiveOpeningPreview({
    meta,
    scenario: selectedScenario,
    opening: openingDraft,
    allEntities: entities,
  });
  const previewProse = interpolateProtagonistPlaceholders(
    openingDraft.content,
    meta.protagonistName?.trim() || '主角',
  );
  const mergedDisplayRules = mergeTextRules(globalTextRules, undefined, meta.textRules);
  const scenarioInitial = selectedScenario.initialState || initialState;

  return createPortal(
    <div
      className="fixed inset-0 z-[90] flex justify-end bg-black/50 backdrop-blur-[1px]"
      onClick={onClose}
    >
      <aside
        data-testid="worldpack-opening-drawer"
        className="df-popover df-fade-in flex h-full w-full flex-col overflow-hidden rounded-none border-l sm:w-[min(920px,82vw)]"
        style={{ background: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="flex shrink-0 items-center justify-between gap-2 border-b px-4 py-3 sm:px-5"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex min-w-0 items-center gap-2">
            <h3 className="truncate text-sm font-semibold" style={{ color: 'var(--text-main)' }}>
              {isNew ? '新增开场白' : `编辑开场白 · ${openingDraft.title || '未命名'}`}
            </h3>
            <span className="shrink-0 whitespace-nowrap font-mono text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
              {openingDraft.content.length} 字
            </span>
            {dirty && (
              <span
                className="df-pill h-5 shrink-0 whitespace-nowrap px-2 text-[10px] font-medium"
                style={{ background: 'rgba(245, 158, 11, 0.14)', color: 'var(--log-warn)' }}
              >
                未保存
              </span>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {!isNew && canDelete && (
              <button
                type="button"
                onClick={() => onDelete(openingDraft.id)}
                className="df-btn-ghost df-btn-ghost-danger h-8 px-2.5 text-xs"
                aria-label="删除开场白"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">删除</span>
              </button>
            )}
            {dirty && (
              <button
                type="button"
                disabled={saving}
                onClick={onDiscard}
                className="df-btn h-8 px-2.5 text-xs"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">放弃</span>
              </button>
            )}
            <button
              type="button"
              disabled={saving || !openingDraft.title.trim() || !openingDraft.content.trim() || !openingDraft.scenarioId}
              onClick={onSave}
              className="df-btn-primary h-8 px-3.5 text-xs"
            >
              <Save className="h-3.5 w-3.5" />
              <span>{saving ? '保存中…' : '保存开场白'}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="df-btn-ghost h-8 w-8 p-0"
              aria-label="关闭开场白抽屉"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-5">
          <div className="mx-auto max-w-5xl space-y-4 text-xs">
            {/* 所属场景组装后的实际开局状态预览 */}
            <section
              data-testid="opening-effective-preview"
              className="df-surface space-y-2 p-3.5"
              style={{
                borderColor: !effectivePreview.regionMatched ? 'rgba(245, 158, 11, 0.5)' : 'var(--border-subtle)',
              }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11.5px] font-semibold" style={{ color: 'var(--accent-primary)' }}>
                  所属场景组装预览（建档生效值）
                </span>
                <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                  {selectedScenario.title} · {effectivePreview.effectiveEraDate || '未填纪年'} · 第{' '}
                  {effectivePreview.effectivePhase} 阶段
                  {effectivePreview.phaseName ? `（${effectivePreview.phaseName}）` : ''} · 主角{' '}
                  {effectivePreview.protagonistName}
                </span>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div className="flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5" style={{ background: 'var(--bg-panel)' }}>
                  <span style={{ color: 'var(--text-muted)' }}>
                    开局时间：<strong style={{ color: 'var(--text-main)' }}>{effectivePreview.effectiveEraDate || '未设置'}</strong>
                  </span>
                  <span className="df-pill h-5 px-1.5 text-[10px]" style={{ background: 'var(--bg-elevated)', color: 'var(--text-muted)' }}>
                    继承场景
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5" style={{ background: 'var(--bg-panel)' }}>
                  <span style={{ color: 'var(--text-muted)' }}>
                    开局阶段：<strong style={{ color: 'var(--text-main)' }}>第 {effectivePreview.effectivePhase} 阶段{effectivePreview.phaseName ? ` · ${effectivePreview.phaseName}` : ''}</strong>
                  </span>
                  <span className="df-pill h-5 px-1.5 text-[10px]" style={{ background: 'var(--bg-elevated)', color: 'var(--text-muted)' }}>
                    继承场景
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5" style={{ background: 'var(--bg-panel)' }}>
                  <span style={{ color: 'var(--text-muted)' }}>
                    主角：<strong style={{ color: 'var(--text-main)' }}>{effectivePreview.protagonistName}</strong>
                    {' · '}{effectivePreview.resolvedState.protagonist.age} 岁
                  </span>
                  <span className="df-pill h-5 px-1.5 text-[10px]" style={{ background: 'var(--bg-elevated)', color: 'var(--text-muted)' }}>
                    继承场景
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5" style={{ background: 'var(--bg-panel)' }}>
                  <span className="min-w-0 truncate" style={{ color: 'var(--text-muted)' }}>
                    初始人物：<strong style={{ color: 'var(--text-main)' }}>
                      {effectivePreview.initialCharacterNames.length > 0
                        ? effectivePreview.initialCharacterNames.join('、')
                        : '无'}
                    </strong>
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5" style={{ background: 'var(--bg-panel)' }}>
                  <span style={{ color: 'var(--text-muted)' }}>
                    开局地点：<strong style={{ color: 'var(--text-main)' }}>{effectivePreview.effectiveLocation || '未设置'}</strong>
                  </span>
                  <span
                    className="df-pill h-5 px-1.5 text-[10px]"
                    style={{
                      background: effectivePreview.locationSource === 'override' ? 'var(--accent-primary-soft)' : 'var(--bg-elevated)',
                      color: effectivePreview.locationSource === 'override' ? 'var(--accent-primary)' : 'var(--text-muted)',
                    }}
                  >
                    {effectivePreview.locationSource === 'override' ? '本开场指定' : '继承场景'}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5" style={{ background: 'var(--bg-panel)' }}>
                  <span style={{ color: 'var(--text-muted)' }}>
                    开局天气：<strong style={{ color: 'var(--text-main)' }}>{effectivePreview.effectiveWeather || '未设置'}</strong>
                  </span>
                  <span
                    className="df-pill h-5 px-1.5 text-[10px]"
                    style={{
                      background: effectivePreview.weatherSource === 'override' ? 'var(--accent-primary-soft)' : 'var(--bg-elevated)',
                      color: effectivePreview.weatherSource === 'override' ? 'var(--accent-primary)' : 'var(--text-muted)',
                    }}
                  >
                    {effectivePreview.weatherSource === 'override' ? '本开场指定' : '继承场景'}
                  </span>
                </div>
              </div>
              {effectivePreview.regionsEnabled && (
                <div
                  className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px]"
                  style={{
                    background: effectivePreview.regionMatched ? 'var(--accent-secondary-soft)' : 'rgba(245, 158, 11, 0.12)',
                    color: effectivePreview.regionMatched ? 'var(--accent-secondary)' : 'var(--log-warn)',
                  }}
                >
                  {effectivePreview.regionMatched ? (
                    <>
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                      <span>已匹配所属大区：{effectivePreview.resolvedRegion}</span>
                    </>
                  ) : (
                    <>
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                      <span>多区隔离已开启，但当前开局地点暂未匹配任何大区名/别名（建议在地点名中含大区关键词）</span>
                    </>
                  )}
                </div>
              )}
            </section>

            {/* 窄屏编辑/预览切换 */}
            <div className="flex items-center justify-between lg:hidden">
              <div className="df-segmented text-xs">
                <button
                  type="button"
                  data-active={narrowPane === 'edit' ? 'true' : 'false'}
                  onClick={() => setNarrowPane('edit')}
                  className="df-segmented-item h-7 px-3 font-medium"
                  style={{ color: narrowPane === 'edit' ? 'var(--accent-primary)' : 'var(--text-muted)' }}
                >
                  编辑正文
                </button>
                <button
                  type="button"
                  data-active={narrowPane === 'preview' ? 'true' : 'false'}
                  onClick={() => setNarrowPane('preview')}
                  className="df-segmented-item h-7 px-3 font-medium"
                  style={{ color: narrowPane === 'preview' ? 'var(--accent-primary)' : 'var(--text-muted)' }}
                >
                  渲染预览
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <div className={`space-y-3 ${narrowPane === 'preview' ? 'hidden lg:block' : ''}`}>
                {scenarios.length > 1 && (
                  <label className="flex flex-col gap-1">
                    <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>所属开局场景</span>
                    <div data-testid="opening-scenario-select" className="w-full">
                      <DfSelect
                        value={openingDraft.scenarioId}
                        onChange={(value) => onPatch({ scenarioId: value })}
                        size="sm"
                        className="w-full"
                        options={scenarios.map((sc) => ({ value: sc.id, label: sc.title }))}
                      />
                    </div>
                  </label>
                )}
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>开场白标题</span>
                  <input
                    value={openingDraft.title}
                    onChange={(e) => onPatch({ title: e.target.value })}
                    placeholder="开场白标题"
                    className="df-input h-8.5 w-full px-3 text-xs"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>开场简介</span>
                  <input
                    value={openingDraft.description}
                    onChange={(e) => onPatch({ description: e.target.value })}
                    placeholder="一句话引导简介"
                    className="df-input h-8.5 w-full px-3 text-xs"
                  />
                </label>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div className="space-y-1 rounded-lg p-2.5" style={{ background: 'var(--bg-elevated)' }}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-medium">覆盖开局地点（可选）</span>
                      {openingDraft.initialLocation?.trim() && (
                        <button
                          type="button"
                          onClick={() => onPatch({ initialLocation: undefined })}
                          className="df-btn-ghost h-5 px-1.5 text-[10px]"
                          style={{ color: 'var(--accent-primary)' }}
                        >
                          恢复默认
                        </button>
                      )}
                    </div>
                    <input
                      value={openingDraft.initialLocation || ''}
                      onChange={(e) => onPatch({ initialLocation: e.target.value || undefined })}
                      placeholder={`继承：${scenarioInitial.world.location || '未设置'}`}
                      className="df-input h-8 w-full px-2.5 text-xs"
                    />
                  </div>
                  <div className="space-y-1 rounded-lg p-2.5" style={{ background: 'var(--bg-elevated)' }}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-medium">覆盖开局天气（可选）</span>
                      {openingDraft.initialWeather?.trim() && (
                        <button
                          type="button"
                          onClick={() => onPatch({ initialWeather: undefined })}
                          className="df-btn-ghost h-5 px-1.5 text-[10px]"
                          style={{ color: 'var(--accent-primary)' }}
                        >
                          恢复默认
                        </button>
                      )}
                    </div>
                    <input
                      value={openingDraft.initialWeather || ''}
                      onChange={(e) => onPatch({ initialWeather: e.target.value || undefined })}
                      placeholder={`继承：${scenarioInitial.world.weather || '未设置'}`}
                      className="df-input h-8 w-full px-2.5 text-xs"
                    />
                  </div>
                </div>

                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>开篇正文</span>
                  <textarea
                    rows={15}
                    value={openingDraft.content}
                    onChange={(e) => onPatch({ content: e.target.value })}
                    placeholder="书写开篇序幕正文……"
                    className="df-input min-h-[260px] w-full resize-y p-3 font-sans text-xs leading-relaxed"
                  />
                </label>
              </div>

              <div className={`df-surface flex flex-col overflow-hidden p-4 ${narrowPane === 'edit' ? 'hidden lg:flex' : ''}`}>
                <div className="mb-2 flex items-center justify-between border-b pb-2" style={{ borderColor: 'var(--border-subtle)' }}>
                  <span className="text-[11.5px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                    实时阅读排版效果预览
                  </span>
                  <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                    已叠加全局与本作品正则
                  </span>
                </div>
                <div className="min-h-[260px] flex-1 overflow-y-auto">
                  <ProseRenderer
                    prose={previewProse}
                    explicitSkills={meta.explicitSkills}
                    textRules={mergedDisplayRules}
                    uiExtensions={meta.uiExtensions}
                    widgetSnapshotBase={previewWidgetSnapshot || undefined}
                    colorMode={colorMode}
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      </aside>
    </div>,
    document.body,
  );
};
