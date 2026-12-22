import type { FC } from 'react';
import { ArrowLeft, Plus, Search, UserRound, Zap } from 'lucide-react';
import type { WorldPackEntity, WorldPackRelation } from '../../shared/types.js';
import { WorldPackRelationGraph } from './WorldPackRelationGraph.js';

export interface RelationCharacterIndexEntry {
  name: string;
  count: number;
  autoCount: number;
  inLibrary: boolean;
}

export interface WorldPackRelationsTabProps {
  isMobile: boolean;
  mobileRelationView: 'index' | 'detail';
  relSearch: string;
  relAutoOnly: boolean;
  relViewMode: 'cards' | 'graph';
  relFocusName: string | null;
  filteredRelations: WorldPackRelation[];
  focusedRelations: WorldPackRelation[];
  relationCharacterIndex: RelationCharacterIndexEntry[];
  entities: WorldPackEntity[];
  showStoryPhases: boolean;
  onSearchChange: (value: string) => void;
  onAutoOnlyChange: (value: boolean) => void;
  onFocusNameChange: (name: string | null) => void;
  onViewModeChange: (mode: 'cards' | 'graph') => void;
  onShowGraph: () => void;
  onMobileBack: () => void;
  onJumpToEntity: (name: string) => void;
  onNewRelation: (fromName?: string) => void;
  onEditRelation: (relation: WorldPackRelation) => void;
  onDeleteRelation: (relationId: string) => void;
}

export const WorldPackRelationsTab: FC<WorldPackRelationsTabProps> = ({
  isMobile,
  mobileRelationView,
  relSearch,
  relAutoOnly,
  relViewMode,
  relFocusName,
  filteredRelations,
  focusedRelations,
  relationCharacterIndex,
  entities,
  showStoryPhases,
  onSearchChange,
  onAutoOnlyChange,
  onFocusNameChange,
  onViewModeChange,
  onShowGraph,
  onMobileBack,
  onJumpToEntity,
  onNewRelation,
  onEditRelation,
  onDeleteRelation,
}) => {
  const findCharacterEntity = (name: string) =>
    entities.find((entity) => entity.category === 'character' && entity.mvuNames.includes(name));
  const getShortHook = (name: string) => findCharacterEntity(name)?.shortHook || '';

  return (
    <div className="flex min-h-0 flex-1 overflow-hidden">
      <aside
        className={`${
          isMobile
            ? mobileRelationView === 'index'
              ? 'flex w-full flex-1 flex-col overflow-hidden'
              : 'hidden'
            : 'flex w-[260px] shrink-0 flex-col border-r'
        }`}
        style={{ background: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="space-y-2 border-b p-2.5" style={{ borderColor: 'var(--border-subtle)' }}>
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2"
              style={{ color: 'var(--text-muted)' }}
            />
            <input
              value={relSearch}
              onChange={(event) => onSearchChange(event.target.value)}
              placeholder="搜索人物或关系…"
              className="df-input h-8 w-full pl-8 pr-2.5 text-xs"
            />
          </div>
          <label className="df-surface flex h-8 cursor-pointer items-center gap-1.5 px-3 text-xs">
            <input
              type="checkbox"
              checked={relAutoOnly}
              onChange={(event) => onAutoOnlyChange(event.target.checked)}
            />
            <span>仅看自动拉起</span>
          </label>
          <button
            type="button"
            onClick={() => onFocusNameChange(null)}
            className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-xs font-medium"
            style={{
              background: !relFocusName ? 'var(--accent-primary-soft)' : 'var(--bg-elevated)',
              color: !relFocusName ? 'var(--accent-primary)' : 'var(--text-main)',
            }}
          >
            <span>全部关系</span>
            <span className="font-mono text-[10px]">{filteredRelations.length}</span>
          </button>
        </div>
        <div className="flex-1 space-y-1 overflow-y-auto p-2">
          {relationCharacterIndex
            .filter((entry) => !relAutoOnly || entry.autoCount > 0)
            .filter((entry) => !relSearch.trim() || entry.name.toLowerCase().includes(relSearch.trim().toLowerCase()))
            .map((entry) => {
              const active = relFocusName === entry.name;
              return (
                <button
                  key={entry.name}
                  type="button"
                  onClick={() => onFocusNameChange(entry.name)}
                  className="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-xs transition-colors"
                  style={{
                    background: active ? 'var(--accent-primary-soft)' : 'transparent',
                    color: active ? 'var(--accent-primary)' : 'var(--text-main)',
                  }}
                >
                  <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                    <span className="truncate font-medium">{entry.name}</span>
                    {!entry.inLibrary && (
                      <span
                        className="rounded px-1.5 py-0.5 text-[10.5px]"
                        style={{ background: 'rgba(245, 158, 11, 0.14)', color: 'var(--log-warn)' }}
                      >
                        未入库
                      </span>
                    )}
                  </span>
                  <span className="flex shrink-0 items-center gap-1 text-[10px]" style={{ color: 'var(--text-muted)' }}>
                    {entry.autoCount > 0 && <Zap className="h-3 w-3" style={{ color: 'var(--accent-primary)' }} />}
                    {entry.count}
                  </span>
                </button>
              );
            })}
        </div>
      </aside>

      <section
        className={`${
          isMobile
            ? mobileRelationView === 'detail'
              ? 'fixed inset-0 z-[80] flex min-w-0 flex-1 flex-col overflow-hidden'
              : 'hidden'
            : 'flex-1 overflow-y-auto p-3 sm:p-6'
        }`}
        style={isMobile && mobileRelationView === 'detail' ? { background: 'var(--bg-panel)' } : undefined}
      >
        {isMobile && mobileRelationView === 'detail' && (
          <div
            className="flex h-14 shrink-0 items-center justify-between gap-2 border-b px-3 py-2"
            style={{ background: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
            data-testid="mobile-relation-detail-bar"
          >
            <button
              type="button"
              onClick={onMobileBack}
              className="df-btn-ghost h-8 min-w-[64px] gap-1 px-2 text-xs"
              style={{ color: 'var(--accent-primary)' }}
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              返回
            </button>
            <span className="min-w-0 flex-1 truncate text-center text-xs font-semibold">
              {relFocusName ? `${relFocusName} 的关系` : '全部人物关系'}
            </span>
            <span className="min-w-[64px]" />
          </div>
        )}
        <div className={isMobile ? 'flex-1 overflow-y-auto p-3' : ''}>
          <div className="mx-auto max-w-6xl space-y-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div>
                <h2 className="text-sm font-bold" style={{ color: 'var(--text-main)' }}>
                  {relFocusName ? `${relFocusName} 的关系` : '全部人物关系'}
                </h2>
                <p className="mt-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  关系说明会在检索时两端互认；开启自动拉起后，一方出场会带上另一方词条。
                </p>
              </div>
              <div className="flex items-center gap-2">
                <div className="df-segmented text-[11px]">
                  <button
                    type="button"
                    data-active={relViewMode === 'cards' ? 'true' : 'false'}
                    aria-pressed={relViewMode === 'cards'}
                    onClick={() => onViewModeChange('cards')}
                    className="df-segmented-item h-7 px-2.5 font-medium"
                    style={{ color: relViewMode === 'cards' ? 'var(--accent-primary)' : 'var(--text-muted)' }}
                  >
                    关系卡片
                  </button>
                  <button
                    type="button"
                    data-active={relViewMode === 'graph' ? 'true' : 'false'}
                    aria-pressed={relViewMode === 'graph'}
                    onClick={onShowGraph}
                    className="df-segmented-item h-7 px-2.5 font-medium"
                    style={{ color: relViewMode === 'graph' ? 'var(--accent-primary)' : 'var(--text-muted)' }}
                  >
                    关联关系图
                  </button>
                </div>
                {!relFocusName && (focusedRelations.length > 0 || (relViewMode === 'graph' && Boolean(relationCharacterIndex[0]))) && (
                  <button type="button" onClick={() => onNewRelation()} className="df-btn-primary h-7 px-2.5 text-[11px]">
                    <Plus className="h-3 w-3" />
                    新增关系
                  </button>
                )}
              </div>
            </div>

            {relFocusName && (
              <div className="df-card flex flex-wrap items-center justify-between gap-3 p-3.5">
                <div>
                  <div className="flex flex-wrap items-center gap-2 font-semibold">
                    <UserRound className="h-4 w-4" style={{ color: 'var(--accent-primary)' }} />
                    <span>{relFocusName}</span>
                    <span className="text-[10.5px] font-normal" style={{ color: 'var(--text-muted)' }}>
                      关联 {new Set(focusedRelations.flatMap((relation) => [relation.fromName, relation.toName]).filter((name) => name !== relFocusName)).size} 人
                      {' · '}
                      其中 {focusedRelations.filter((relation) => relation.autoPull).length} 条自动拉起
                    </span>
                  </div>
                  <div className="mt-1 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                    {(() => {
                      const entity = findCharacterEntity(relFocusName);
                      if (!entity) return '该人物尚未建立设定词条，关系仍可正常保存和参与检索。';
                      if (!entity.shortHook?.trim()) return '该人物设定词条尚未填写简短简介，可前往词条补充。';
                      return entity.shortHook;
                    })()}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onJumpToEntity(relFocusName)}
                    className="df-btn h-7 px-2.5 text-[11px]"
                  >
                    查看人物词条
                  </button>
                  <button
                    type="button"
                    onClick={() => onNewRelation(relFocusName)}
                    className="df-btn-primary h-7 px-2.5 text-[11px]"
                  >
                    <Plus className="h-3 w-3" />
                    为 {relFocusName} 新增关系
                  </button>
                </div>
              </div>
            )}

            {relViewMode === 'graph' && (relFocusName || relationCharacterIndex[0]) ? (
              <WorldPackRelationGraph
                focusName={relFocusName || relationCharacterIndex[0].name}
                relations={filteredRelations}
                onFocusNameChange={onFocusNameChange}
                onEditRelation={onEditRelation}
                getShortHook={getShortHook}
              />
            ) : focusedRelations.length === 0 ? (
              <div className="df-card flex flex-col items-center gap-3 px-4 py-10 text-center text-[11.5px]" style={{ color: 'var(--text-muted)' }}>
                <p>当前筛选下没有关系，可建立第一条人物连接。</p>
                {!relFocusName && (
                  <button type="button" onClick={() => onNewRelation()} className="df-btn-primary h-7 px-2.5 text-[11px]">
                    <Plus className="h-3 w-3" />
                    新增关系
                  </button>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-2.5 xl:grid-cols-2">
                {focusedRelations.map((relation) => (
                  <div key={relation.id} className="df-card flex flex-col justify-between gap-2.5 p-3.5 text-xs">
                    <div>
                      <div className="flex flex-wrap items-center gap-1.5 font-semibold">
                        <button type="button" onClick={() => onJumpToEntity(relation.fromName)} className="hover:underline">
                          {relation.fromName}
                        </button>
                        <span
                          className="rounded-full px-2 py-0.5 text-[10px]"
                          style={{ background: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' }}
                        >
                          {relation.relationType}
                        </span>
                        <span style={{ color: 'var(--text-muted)' }}>→</span>
                        <button type="button" onClick={() => onJumpToEntity(relation.toName)} className="hover:underline">
                          {relation.toName}
                        </button>
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[10px]">
                        {relation.autoPull && (
                          <span
                            className="rounded px-1.5 py-0.5 font-medium"
                            style={{ background: 'rgba(139, 92, 246, 0.14)', color: 'var(--accent-primary)' }}
                          >
                            出场时自动拉起对方词条
                          </span>
                        )}
                        {showStoryPhases && (
                          <span style={{ color: 'var(--text-muted)' }}>第 {relation.minPhase} 阶段起生效</span>
                        )}
                      </div>
                      <p className="mt-2 leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                        {relation.description || '暂无关系说明'}
                      </p>
                    </div>
                    <div className="flex justify-end gap-2 border-t pt-2" style={{ borderColor: 'var(--border-subtle)' }}>
                      <button
                        type="button"
                        onClick={() => onEditRelation(relation)}
                        className="text-[11px] hover:underline"
                        style={{ color: 'var(--accent-primary)' }}
                      >
                        编辑
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteRelation(relation.id)}
                        className="text-[11px] hover:underline"
                        style={{ color: 'var(--accent-danger)' }}
                      >
                        删除
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </section>
    </div>
  );
};
