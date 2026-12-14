import type { FC } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Plus,
  Save,
  Trash2,
} from 'lucide-react';
import type {
  DreamForgeWidgetSnapshot,
  LiveWorldState,
  TextTransformRule,
  UiColorMode,
  WorldPackMeta,
  WorldPackOpening,
} from '../../shared/types.js';
import { mergeTextRules } from '../../shared/text-rules.js';
import { ProseRenderer } from './ProseRenderer.js';

export interface WorldPackOpeningsTabProps {
  isMobile: boolean;
  mobileOpeningView: 'list' | 'detail';
  openings: WorldPackOpening[];
  openingDraft: WorldPackOpening | null;
  selectedOpeningId: string | null;
  openingIsNew: boolean;
  openingDirty: boolean;
  savingOpening: boolean;
  reorderingOpening: boolean;
  openingNarrowPane: 'edit' | 'preview';
  openingLocationExpanded: boolean;
  openingRegionMatch: { matched: boolean; region: string } | null;
  initialStateDraft: LiveWorldState | null;
  meta: WorldPackMeta;
  globalTextRules: TextTransformRule[];
  previewWidgetSnapshot: DreamForgeWidgetSnapshot | null;
  colorMode: UiColorMode;
  onSelectOpening: (opening: WorldPackOpening) => void;
  onNewOpening: () => void;
  onDeleteOpening: (openingId: string) => void;
  onReorderOpening: (openingId: string, direction: -1 | 1) => void;
  onMobileBack: () => void;
  onSaveOpening: () => void;
  onPatch: (patch: Partial<WorldPackOpening>) => void;
  onNarrowPaneChange: (pane: 'edit' | 'preview') => void;
  onToggleLocationExpanded: () => void;
}

export const WorldPackOpeningsTab: FC<WorldPackOpeningsTabProps> = ({
  isMobile,
  mobileOpeningView,
  openings,
  openingDraft,
  selectedOpeningId,
  openingIsNew,
  openingDirty,
  savingOpening,
  reorderingOpening,
  openingNarrowPane,
  openingLocationExpanded,
  openingRegionMatch,
  initialStateDraft,
  meta,
  globalTextRules,
  previewWidgetSnapshot,
  colorMode,
  onSelectOpening,
  onNewOpening,
  onDeleteOpening,
  onReorderOpening,
  onMobileBack,
  onSaveOpening,
  onPatch,
  onNarrowPaneChange,
  onToggleLocationExpanded,
}) => (
  <div className="flex min-h-0 flex-1 overflow-hidden">
    <div
      className={`${
        isMobile
          ? mobileOpeningView === 'list'
            ? 'flex w-full flex-1 flex-col overflow-hidden p-3'
            : 'hidden'
          : 'flex w-72 shrink-0 flex-col border-r p-3'
      }`}
      style={{ background: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
    >
      <button
        type="button"
        onClick={onNewOpening}
        className="df-btn-primary mb-3 w-full py-2 text-xs"
      >
        <Plus className="h-3.5 w-3.5" />
        <span>新增开场白</span>
      </button>
      <div className="flex-1 space-y-2 overflow-y-auto">
        {openings.map((op, index) => {
          const active = selectedOpeningId === op.id && !openingIsNew;
          return (
            <div
              key={op.id}
              className="flex items-start gap-1 rounded-xl transition-colors"
              style={{ background: active ? 'var(--accent-primary-soft)' : 'var(--bg-elevated)' }}
            >
              <button
                type="button"
                onClick={() => onSelectOpening(op)}
                className="min-w-0 flex-1 p-3 text-left"
              >
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className="truncate text-xs font-semibold"
                    style={{ color: active ? 'var(--accent-primary)' : 'var(--text-main)' }}
                  >
                    {op.title}
                  </span>
                  {index === 0 && (
                    <span
                      className="rounded px-1.5 py-0.5 text-[10.5px] font-medium"
                      style={{ background: 'var(--accent-secondary-soft)', color: 'var(--accent-secondary)' }}
                    >
                      默认开局
                    </span>
                  )}
                  {active && openingDirty && (
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{ background: 'var(--log-warn)' }}
                      title="有未保存修改"
                    />
                  )}
                </div>
                <div className="mt-1 line-clamp-2 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  {op.description || '无简介'}
                </div>
              </button>
              <div className="flex shrink-0 flex-col gap-0.5 py-2 pr-1.5">
                <button
                  type="button"
                  disabled={index === 0 || reorderingOpening}
                  onClick={() => onReorderOpening(op.id, -1)}
                  className="df-btn-ghost h-6 w-6 p-0 disabled:opacity-30"
                  title="上移开场白"
                  aria-label={`上移开场白 ${op.title}`}
                >
                  <ArrowUp className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  disabled={index === openings.length - 1 || reorderingOpening}
                  onClick={() => onReorderOpening(op.id, 1)}
                  className="df-btn-ghost h-6 w-6 p-0 disabled:opacity-30"
                  title="下移开场白"
                  aria-label={`下移开场白 ${op.title}`}
                >
                  <ArrowDown className="h-3 w-3" />
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>

    <div
      className={`${
        isMobile
          ? mobileOpeningView === 'detail'
            ? 'fixed inset-0 z-[80] flex min-w-0 flex-1 flex-col overflow-hidden'
            : 'hidden'
          : 'flex-1 overflow-y-auto p-6'
      }`}
      style={isMobile && mobileOpeningView === 'detail' ? { background: 'var(--bg-panel)' } : undefined}
    >
      {isMobile && mobileOpeningView === 'detail' && (
        <div
          className="flex h-14 shrink-0 items-center justify-between gap-2 border-b px-3 py-2"
          style={{ background: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
          data-testid="mobile-opening-editor-bar"
        >
          <button
            type="button"
            onClick={onMobileBack}
            className="df-btn-ghost h-8 min-w-[64px] gap-1 px-2 text-xs"
            style={{ color: openingDirty ? 'var(--accent-danger)' : 'var(--accent-primary)' }}
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>{openingDirty ? '放弃' : '返回'}</span>
          </button>
          <span className="min-w-0 flex-1 truncate text-center text-xs font-semibold">
            {openingDraft ? (openingIsNew ? '新建开场白' : openingDraft.title) : '编辑开场白'}
          </span>
          {openingDraft && (
            <button
              type="button"
              disabled={savingOpening}
              onClick={onSaveOpening}
              className="df-btn-primary h-7 px-3 text-[11px]"
            >
              {savingOpening ? '保存中…' : '保存'}
            </button>
          )}
        </div>
      )}

      <div className={isMobile ? 'flex-1 overflow-y-auto p-3' : ''}>
        {!openingDraft ? (
          <div className="flex h-full min-h-64 flex-col items-center justify-center gap-3 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
            <p>从左侧选择一条开场白，或创建新的开篇。</p>
            <button type="button" onClick={onNewOpening} className="df-btn-primary px-4 py-2 text-xs">
              <Plus className="h-3.5 w-3.5" />
              <span>新增开场白</span>
            </button>
          </div>
        ) : (
          <div className="mx-auto max-w-6xl space-y-3">
            {/* 窄屏 / 移动端紧凑编辑与实时预览切换 */}
            <div className="flex items-center justify-between lg:hidden">
              <div className="df-segmented text-xs">
                <button
                  type="button"
                  data-active={openingNarrowPane === 'edit' ? 'true' : 'false'}
                  onClick={() => onNarrowPaneChange('edit')}
                  className="df-segmented-item h-7 px-3 font-medium"
                  style={{
                    color:
                      openingNarrowPane === 'edit' ? 'var(--accent-primary)' : 'var(--text-muted)',
                  }}
                >
                  编辑
                </button>
                <button
                  type="button"
                  data-active={openingNarrowPane === 'preview' ? 'true' : 'false'}
                  onClick={() => onNarrowPaneChange('preview')}
                  className="df-segmented-item h-7 px-3 font-medium"
                  style={{
                    color:
                      openingNarrowPane === 'preview' ? 'var(--accent-primary)' : 'var(--text-muted)',
                  }}
                >
                  实时预览
                </button>
              </div>
              <div className="flex items-center gap-2">
                {openingDirty && (
                  <span
                    className="df-pill h-5 px-2 text-[10px] font-medium"
                    style={{ background: 'rgba(245, 158, 11, 0.14)', color: 'var(--log-warn)' }}
                  >
                    未保存
                  </span>
                )}
                {!openingIsNew && openings.length > 1 && (
                  <button
                    type="button"
                    onClick={() => onDeleteOpening(openingDraft.id)}
                    className="df-btn h-7 px-2.5 text-xs"
                    style={{ color: 'var(--accent-danger)' }}
                    aria-label="删除开场白"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:gap-5 lg:grid-cols-2">
              <div
                className={`df-card space-y-3 p-4 text-xs sm:p-5 ${
                  openingNarrowPane === 'preview' ? 'hidden lg:block' : ''
                }`}
              >
                <div className={`items-center justify-between gap-2 ${isMobile ? 'hidden' : 'flex'}`}>
                  <div className="flex items-center gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-bold">
                        {openingIsNew ? '新建开场白' : '编辑开场白'}
                      </h3>
                      <span className="font-mono text-[10px]" style={{ color: 'var(--text-muted)' }}>
                        {openingDraft.content.length} 字
                      </span>
                    </div>
                    {openingDirty && (
                      <span
                        className="df-pill hidden h-5 px-2 text-[10px] font-medium lg:inline-flex"
                        style={{ background: 'rgba(245, 158, 11, 0.14)', color: 'var(--log-warn)' }}
                      >
                        未保存
                      </span>
                    )}
                  </div>
                  <div className="flex gap-2">
                    {!openingIsNew && openings.length > 1 && (
                      <button
                        type="button"
                        onClick={() => onDeleteOpening(openingDraft.id)}
                        className="df-btn px-2.5 py-1 text-xs"
                        style={{ color: 'var(--accent-danger)' }}
                        aria-label="删除开场白"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                    {!isMobile && (
                      <button
                        type="button"
                        disabled={savingOpening}
                        onClick={onSaveOpening}
                        className="df-btn-primary px-3.5 py-1.5 text-xs"
                      >
                        <Save className="h-3.5 w-3.5" />
                        <span>{savingOpening ? '保存中…' : '保存'}</span>
                      </button>
                    )}
                  </div>
                </div>
                <input
                  value={openingDraft.title}
                  onChange={(e) => onPatch({ title: e.target.value })}
                  placeholder="开场白标题"
                  className="df-input w-full px-3 py-1.5 text-xs"
                />
                <input
                  value={openingDraft.description}
                  onChange={(e) => onPatch({ description: e.target.value })}
                  placeholder="一句话引导简介"
                  className="df-input w-full px-3 py-1.5 text-xs"
                />
                <div className="space-y-2">
                  <button
                    type="button"
                    onClick={onToggleLocationExpanded}
                    aria-expanded={openingLocationExpanded}
                    className="df-btn-ghost h-7 gap-1 px-2 text-[11px]"
                    style={{ color: 'var(--accent-primary)' }}
                  >
                    {openingLocationExpanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                    开局地点与天气
                  </button>
                  {openingLocationExpanded && (
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <div className="min-w-0 space-y-1 rounded-lg p-2" style={{ background: 'var(--bg-page)' }}>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10.5px] font-medium">初始地点</span>
                          <span className="df-pill h-5 px-1.5 text-[10px]">
                            {openingDraft.initialLocation?.trim() ? '本开场指定' : '继承作品'}
                          </span>
                        </div>
                        <input
                          value={openingDraft.initialLocation || ''}
                          onChange={(e) => onPatch({ initialLocation: e.target.value || undefined })}
                          placeholder="留空则继承作品初始地点"
                          className="df-input w-full min-w-0 px-3 py-1.5 text-xs"
                        />
                        <div className="flex items-center justify-between gap-2 text-[10px]" style={{ color: 'var(--text-muted)' }}>
                          <span className="min-w-0 break-words">当前生效：{openingDraft.initialLocation?.trim() || initialStateDraft?.world.location || '未设置'}</span>
                          <button
                            type="button"
                            disabled={!openingDraft.initialLocation?.trim()}
                            onClick={() => onPatch({ initialLocation: undefined })}
                            className="df-btn-ghost h-6 shrink-0 px-1.5 text-[10px]"
                          >
                            恢复继承
                          </button>
                        </div>
                      </div>
                      <div className="min-w-0 space-y-1 rounded-lg p-2" style={{ background: 'var(--bg-page)' }}>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10.5px] font-medium">初始天气</span>
                          <span className="df-pill h-5 px-1.5 text-[10px]">
                            {openingDraft.initialWeather?.trim() ? '本开场指定' : '继承作品'}
                          </span>
                        </div>
                        <input
                          value={openingDraft.initialWeather || ''}
                          onChange={(e) => onPatch({ initialWeather: e.target.value || undefined })}
                          placeholder="留空则继承作品初始天气"
                          className="df-input w-full min-w-0 px-3 py-1.5 text-xs"
                        />
                        <div className="flex items-center justify-between gap-2 text-[10px]" style={{ color: 'var(--text-muted)' }}>
                          <span className="min-w-0 break-words">当前生效：{openingDraft.initialWeather?.trim() || initialStateDraft?.world.weather || '未设置'}</span>
                          <button
                            type="button"
                            disabled={!openingDraft.initialWeather?.trim()}
                            onClick={() => onPatch({ initialWeather: undefined })}
                            className="df-btn-ghost h-6 shrink-0 px-1.5 text-[10px]"
                          >
                            恢复继承
                          </button>
                        </div>
                      </div>
                      {openingRegionMatch && (
                        <div
                          className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[10.5px] sm:col-span-2"
                          style={{
                            background: openingRegionMatch.matched ? 'var(--accent-secondary-soft)' : 'rgba(245, 158, 11, 0.12)',
                            color: openingRegionMatch.matched ? 'var(--accent-secondary)' : 'var(--log-warn)',
                          }}
                        >
                          {openingRegionMatch.matched ? <CheckCircle2 className="h-3.5 w-3.5" /> : <AlertTriangle className="h-3.5 w-3.5" />}
                          {openingRegionMatch.matched ? `归属大区：${openingRegionMatch.region}` : '未匹配已登记大区，保存前体检可能拦截'}
                        </div>
                      )}
                    </div>
                  )}
                </div>
                <textarea
                  rows={16}
                  value={openingDraft.content}
                  onChange={(e) => onPatch({ content: e.target.value })}
                  className="df-input w-full p-3 text-xs leading-relaxed"
                  style={{ fontFamily: 'var(--font-serif)' }}
                />
              </div>

              <div
                className={`df-chapter-card p-4 sm:p-6 ${
                  openingNarrowPane === 'edit' ? 'hidden lg:block' : ''
                }`}
              >
                <div
                  className="mb-4 text-xs font-semibold tracking-wider"
                  style={{ color: 'var(--accent-primary)' }}
                >
                  实时排版预览
                </div>
                <ProseRenderer
                  prose={openingDraft.content}
                  explicitSkills={meta.explicitSkills}
                  textRules={mergeTextRules(globalTextRules, undefined, meta.textRules)}
                  uiExtensions={meta.uiExtensions}
                  widgetSnapshotBase={previewWidgetSnapshot || undefined}
                  colorMode={colorMode}
                />
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  </div>
);
