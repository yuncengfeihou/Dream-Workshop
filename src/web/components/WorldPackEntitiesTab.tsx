import type { FC, ReactNode } from 'react';
import { ArrowLeft, Plus, Search, Zap } from 'lucide-react';
import type { ActivationPolicy, LiveWorldState, WorldPackEntity } from '../../shared/types.js';
import { DfSelect } from './DfSelect.js';
import { useDragReorder } from './useDragReorder.js';
import { CATEGORY_ICONS, CATEGORY_LABELS, POLICY_LABELS } from './worldpack-studio-constants.js';

export interface WorldPackEntitiesTabProps {
  isMobile: boolean;
  mobileEntityView: 'list' | 'detail';
  entities: WorldPackEntity[];
  filteredEntities: WorldPackEntity[];
  selectedEntityId: string | null;
  isNewEntity: boolean;
  entityDirty: boolean;
  savingEntity: boolean;
  hasEntityDraft: boolean;
  detailTitle: string;
  isActiveWorldPack: boolean;
  liveState?: LiveWorldState;
  showRegions: boolean;
  showStoryPhases: boolean;
  allRegions: string[];
  policyCounts: Record<ActivationPolicy, number>;
  entSearch: string;
  entCategory: string;
  entRegion: string;
  entPolicy: string;
  onSearchChange: (value: string) => void;
  onCategoryChange: (value: string) => void;
  onRegionChange: (value: string) => void;
  onPolicyChange: (value: string) => void;
  onResetFilters: () => void;
  onCreateEntity: () => void;
  onSelectEntity: (entity: WorldPackEntity) => void;
  onMobileBack: () => void;
  onSaveEntity: () => void;
  onReorderAlwaysEntities?: (orderedIds: string[]) => Promise<void>;
  reorderingEntities?: boolean;
  detailContent: ReactNode;
}

export const WorldPackEntitiesTab: FC<WorldPackEntitiesTabProps> = ({
  isMobile,
  mobileEntityView,
  entities,
  filteredEntities,
  selectedEntityId,
  isNewEntity,
  entityDirty,
  savingEntity,
  hasEntityDraft,
  detailTitle,
  isActiveWorldPack,
  liveState,
  showRegions,
  showStoryPhases,
  allRegions,
  policyCounts,
  entSearch,
  entCategory,
  entRegion,
  entPolicy,
  onSearchChange,
  onCategoryChange,
  onRegionChange,
  onPolicyChange,
  onResetFilters,
  onCreateEntity,
  onSelectEntity,
  onMobileBack,
  onSaveEntity,
  onReorderAlwaysEntities,
  reorderingEntities = false,
  detailContent,
}) => {
  const canReorderEntities =
    !entSearch.trim() &&
    filteredEntities.length > 1 &&
    Boolean(onReorderAlwaysEntities);

  const reorderByMove = (draggedId: string, targetId: string, position: 'before' | 'after') => {
    if (!onReorderAlwaysEntities || draggedId === targetId || reorderingEntities) return;
    const ids = filteredEntities.map((item) => item.id);
    if (!ids.includes(draggedId) || !ids.includes(targetId)) return;
    const withoutDragged = ids.filter((id) => id !== draggedId);
    const targetIdx = withoutDragged.indexOf(targetId);
    if (targetIdx < 0) return;
    withoutDragged.splice(position === 'before' ? targetIdx : targetIdx + 1, 0, draggedId);
    void onReorderAlwaysEntities(withoutDragged);
  };

  const entityDragReorder = useDragReorder<WorldPackEntity>({
    items: filteredEntities,
    getId: (entity) => entity.id,
    getLabel: (entity) => `拖拽调整词条顺序：${entity.comment}`,
    disabled: !canReorderEntities || reorderingEntities,
    onReorder: (draggedId, targetId, position) => {
      reorderByMove(draggedId, targetId, position);
    },
  });

  return (
  <div className="flex min-h-0 flex-1 overflow-hidden">
    {/* 左侧紧凑筛选与列表 */}
    <div
      className={`${
        isMobile
          ? mobileEntityView === 'list'
            ? 'flex w-full flex-1 flex-col overflow-hidden'
            : 'hidden'
          : 'flex w-[320px] shrink-0 flex-col border-r'
      }`}
      style={{ background: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
    >
      <div className="space-y-2 border-b p-2.5" style={{ borderColor: 'var(--border-subtle)' }}>
        <div className="flex gap-1.5">
          <div className="relative flex-1">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2"
              style={{ color: 'var(--text-muted)' }}
            />
            <input
              type="text"
              value={entSearch}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="搜索词条名、别名、大区、简介…"
              className="df-input h-8 w-full pl-8 pr-2.5 text-xs"
            />
          </div>
          <button
            type="button"
            onClick={() => onCreateEntity()}
            className="df-btn-primary h-8 shrink-0 px-2.5 text-xs"
            title="新增设定词条"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>新建</span>
          </button>
        </div>

        <div className="grid grid-cols-4 gap-1 text-[11px]">
          {[
            { value: 'all', label: '全部', count: entities.length, color: 'var(--text-secondary)', bg: 'var(--bg-elevated)' },
            { value: 'always', count: policyCounts.always, ...POLICY_LABELS.always },
            { value: 'auto', count: policyCounts.auto, ...POLICY_LABELS.auto },
            { value: 'semantic', count: policyCounts.semantic, ...POLICY_LABELS.semantic },
          ].map((item) => {
            const active = entPolicy === item.value;
            return (
              <button
                key={item.value}
                type="button"
                onClick={() => onPolicyChange(item.value)}
                className="flex h-7 min-w-0 items-center justify-center gap-1 whitespace-nowrap rounded-full border px-1 font-medium transition-colors"
                style={{
                  background: active ? item.bg : 'transparent',
                  borderColor: active ? item.color : 'var(--border-subtle)',
                  color: active ? item.color : 'var(--text-muted)',
                }}
                title={item.value === 'all' ? '显示全部触发方式' : POLICY_LABELS[item.value as ActivationPolicy].description}
              >
                {item.value === 'auto' ? (
                  <Zap className="h-2.5 w-2.5 shrink-0" style={{ color: item.color }} />
                ) : item.value !== 'all' ? (
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: item.color }} />
                ) : null}
                <span>{item.label}</span>
                <span className="font-mono text-[10px] tabular-nums opacity-80">{item.count}</span>
              </button>
            );
          })}
        </div>

        <div className={`grid gap-1.5 text-[11px] ${showRegions ? 'grid-cols-2' : 'grid-cols-1'}`}>
          <DfSelect
            value={entCategory}
            onChange={onCategoryChange}
            size="xs"
            className="w-full"
            options={[
              { value: 'all', label: '全部分类' },
              ...Object.entries(CATEGORY_LABELS).map(([k, label]) => ({ value: k, label })),
            ]}
          />
          {showRegions && (
            <DfSelect
              value={entRegion}
              onChange={onRegionChange}
              size="xs"
              className="w-full"
              options={[
                { value: 'all', label: '全部大区' },
                { value: '通用', label: '通用 / 全区' },
                ...allRegions.filter((r) => r !== '通用').map((r) => ({ value: r, label: r })),
              ]}
            />
          )}
        </div>

        <div className="flex items-center justify-between text-[10px]" style={{ color: 'var(--text-muted)' }}>
          <span>
            显示 {filteredEntities.length} / {entities.length} 条词条
          </span>
          {(entCategory !== 'all' || entRegion !== 'all' || entPolicy !== 'all' || entSearch) && (
            <button
              type="button"
              onClick={onResetFilters}
              className="hover:underline"
              style={{ color: 'var(--accent-primary)' }}
            >
              重置筛选
            </button>
          )}
        </div>
      </div>

      <div className="flex-1 space-y-1 overflow-y-auto p-2">
        {canReorderEntities && (
          <div className="px-1 pb-1 text-[10px]" style={{ color: 'var(--text-muted)' }}>
            {entPolicy === 'always'
              ? '拖拽 ≡ 调整常驻词条顺序（权重越大越靠前注入，Alt+↑/↓ 微调）'
              : '拖拽 ≡ 整理词条顺序（按需/自动词条在生成时按相关性动态召回）'}
          </div>
        )}
        {filteredEntities.map((e) => {
          const pol = e.activationPolicy || (e.constant ? 'always' : 'semantic');
          const polMeta = POLICY_LABELS[pol];
          const CategoryIcon = CATEGORY_ICONS[e.category] || CATEGORY_ICONS.culture;
          const selected = selectedEntityId === e.id && !isNewEntity;
          const hasLive =
            isActiveWorldPack &&
            liveState &&
            e.mvuNames.some((n) => Boolean(liveState.characters[n]));
          return (
            <div
              key={e.id}
              role="button"
              tabIndex={0}
              {...(canReorderEntities ? entityDragReorder.getRowProps(e) : {})}
              onClick={() => onSelectEntity(e)}
              onKeyDown={(event) => {
                if (event.target !== event.currentTarget) return;
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  onSelectEntity(e);
                }
              }}
              className="df-drag-row w-full cursor-pointer rounded-xl p-2.5 text-left transition-colors"
              style={{
                background: selected ? 'var(--accent-primary-soft)' : 'var(--bg-elevated)',
              }}
            >
              <div className="flex items-center justify-between gap-1.5">
                <span className="flex min-w-0 items-center gap-1.5 truncate text-xs font-semibold">
                  {canReorderEntities && (
                    <button
                      type="button"
                      data-testid="entity-drag-handle"
                      {...entityDragReorder.getHandleProps(e)}
                      onClick={(event) => event.stopPropagation()}
                      className="df-btn-ghost -ml-1 h-5 w-5 shrink-0 cursor-grab p-0 active:cursor-grabbing"
                      style={{ color: 'var(--text-muted)', touchAction: 'none' }}
                      title="拖拽调整词条顺序（Alt+↑/↓ 微调）"
                    >
                      <span aria-hidden="true">≡</span>
                    </button>
                  )}
                  {hasLive && (
                    <span
                      className="inline-block h-1.5 w-1.5 shrink-0 rounded-full"
                      style={{ background: 'var(--accent-secondary)' }}
                      title="当前存档存在该角色的实时状态"
                    />
                  )}
                  <span className="truncate">{e.comment}</span>
                </span>
                <span
                  className="df-badge h-4.5 shrink-0 px-1.5 text-[11px] font-medium"
                  style={{ background: polMeta.bg, color: polMeta.color }}
                >
                  {polMeta.label}
                </span>
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px]" style={{ color: 'var(--text-muted)' }}>
                <span className="inline-flex items-center gap-1">
                  <CategoryIcon className="h-3 w-3" />
                  {CATEGORY_LABELS[e.category] || e.category}
                </span>
                {pol === 'always' && (
                  <span className="df-tabular font-mono opacity-85">· 权重 {e.priority}</span>
                )}
                {showRegions && e.region && <span>· {e.region}</span>}
                {showStoryPhases && (
                  <span>· 第{e.minPhase}{e.maxPhase ? `–${e.maxPhase}` : '+'}阶段</span>
                )}
                {e.directoryVisibility === 'hidden' && (
                  <span style={{ color: 'var(--accent-danger)' }}>· 隐藏</span>
                )}
              </div>
              {e.shortHook && (
                <div className="mt-1 truncate text-[10.5px]" style={{ color: 'var(--text-secondary)' }}>
                  {e.shortHook}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>

    {/* 右侧词条编辑区（拆为：叙事正文区 + 默认折叠的触发检索区） */}
    <div
      className={`${
        isMobile
          ? mobileEntityView === 'detail'
            ? 'fixed inset-0 z-[80] flex min-w-0 flex-1 flex-col overflow-hidden'
            : 'hidden'
          : 'flex-1 overflow-y-auto p-6'
      }`}
      style={isMobile && mobileEntityView === 'detail' ? { background: 'var(--bg-panel)' } : undefined}
    >
      {isMobile && mobileEntityView === 'detail' && (
        <div
          className="flex h-14 shrink-0 items-center justify-between gap-2 border-b px-3 py-2"
          style={{ background: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
          data-testid="mobile-entity-editor-bar"
        >
          <button
            type="button"
            onClick={() => onMobileBack()}
            className="df-btn-ghost h-8 min-w-[64px] gap-1 px-2 text-xs"
            style={{ color: entityDirty ? 'var(--accent-danger)' : 'var(--accent-primary)' }}
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>{entityDirty ? '放弃' : '返回'}</span>
          </button>
          <span className="min-w-0 flex-1 truncate text-center text-xs font-semibold">
            {detailTitle}
          </span>
          {hasEntityDraft && (
            <button
              type="button"
              disabled={savingEntity}
              onClick={() => onSaveEntity()}
              className="df-btn-primary h-7 px-3 text-[11px]"
            >
              {savingEntity ? '保存中…' : '保存'}
            </button>
          )}
        </div>
      )}

      <div className={isMobile ? 'flex-1 overflow-y-auto p-3' : ''}>
        {detailContent}
      </div>
    </div>
  </div>
  );
};
