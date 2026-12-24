import type { FC } from 'react';
import {
  ChevronDown,
  ChevronRight,
  GitFork,
  Plus,
  Save,
  Sparkles,
  Trash2,
  Zap,
} from 'lucide-react';
import type {
  ActivationPolicy,
  CharacterLiveState,
  EntityCategory,
  WorldPackEntity,
  WorldPackMeta,
  WorldPackRelation,
} from '../../shared/types.js';
import { estimateTokens, formatTokens } from '../../shared/tokens.js';
import { DfSelect } from './DfSelect.js';
import { ScenarioScopeField } from './ScenarioScopeField.js';
import { WorldPackEntityConditions } from './WorldPackEntityConditions.js';
import { CATEGORY_LABELS, POLICY_LABELS, TIER_LABELS } from './worldpack-studio-constants.js';
import type { EntityFieldErrorKey, EntityFieldErrors } from './worldpack-studio-slices.js';

export interface MatchedLiveChar {
  name: string;
  data: CharacterLiveState | null;
  tombstone: string | null;
}

export interface WorldPackEntityDetailsProps {
  entityDraft: WorldPackEntity | null;
  entityFieldErrors: EntityFieldErrors;
  meta: WorldPackMeta;
  isMobile: boolean;
  isNewEntity: boolean;
  entityDirty: boolean;
  savingEntity: boolean;
  mvuManuallyEdited: boolean;
  policyCounts: Record<ActivationPolicy, number>;
  alwaysTokenEstimate: number;
  matchedLiveChar: MatchedLiveChar | null;
  liveCharExpanded: boolean;
  isSimpleAlwaysEntity: boolean;
  selectedEntityRelations: WorldPackRelation[];
  entityRelationsExpanded: boolean;
  triggerRuleExpanded: boolean;
  triggerRuleSummary: string;
  hasAlwaysVolatileWarning: boolean;
  showRegions: boolean;
  showStoryPhases: boolean;
  showReferenceTimeline: boolean;
  declaredRegions: string[];
  scenarios: Array<{ id: string; title: string }>;
  onPatch: (patch: Partial<WorldPackEntity>) => void;
  onCommentChange: (comment: string) => void;
  onCategoryChange: (category: EntityCategory) => void;
  onPolicyChange: (policy: ActivationPolicy) => void;
  onPriorityChange: (rawValue: string) => void;
  onMvuNamesCommit: (next: string[]) => void;
  onDeleteEntity: () => void;
  onSaveEntity: () => void;
  onToggleLiveChar: () => void;
  onToggleRelations: () => void;
  onOpenRelation: (relation: WorldPackRelation) => void;
  onAddRelation: () => void;
  onToggleTriggerRules: () => void;
}

export const WorldPackEntityDetails: FC<WorldPackEntityDetailsProps> = ({
  entityDraft,
  entityFieldErrors,
  meta,
  isMobile,
  isNewEntity,
  entityDirty,
  savingEntity,
  mvuManuallyEdited,
  policyCounts,
  alwaysTokenEstimate,
  matchedLiveChar,
  liveCharExpanded,
  isSimpleAlwaysEntity,
  selectedEntityRelations,
  entityRelationsExpanded,
  triggerRuleExpanded,
  triggerRuleSummary,
  hasAlwaysVolatileWarning,
  showRegions,
  showStoryPhases,
  showReferenceTimeline,
  declaredRegions,
  scenarios,
  onPatch,
  onCommentChange,
  onCategoryChange,
  onPolicyChange,
  onPriorityChange,
  onMvuNamesCommit,
  onDeleteEntity,
  onSaveEntity,
  onToggleLiveChar,
  onToggleRelations,
  onOpenRelation,
  onAddRelation,
  onToggleTriggerRules,
}) => {
  const renderEntityFieldError = (key: EntityFieldErrorKey) => entityFieldErrors[key] ? (
    <span className="text-[10.5px] leading-relaxed" style={{ color: 'var(--accent-danger)' }}>
      {entityFieldErrors[key]}
    </span>
  ) : null;

  if (!entityDraft) {
    return (
      <div className="flex h-full items-center justify-center text-xs" style={{ color: 'var(--text-muted)' }}>
        请从左侧选择一个设定词条，或点击「新建」创建。
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl space-y-4 sm:space-y-5">
      {/* 头部操作条 */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className={`flex-wrap items-center gap-2 ${isMobile ? 'hidden' : 'flex'}`}>
            <h2 className="text-base font-bold">
              {isNewEntity ? '新设定词条' : entityDraft.comment}
            </h2>

            {entityDirty && (
              <span
                className="df-pill h-5 px-2 text-[10px] font-medium"
                style={{ background: 'rgba(245, 158, 11, 0.14)', color: 'var(--log-warn)' }}
              >
                未保存
              </span>
            )}
          </div>
          {renderEntityFieldError('id')}
          <div className={`${isMobile ? '' : 'mt-2'} flex flex-wrap items-center gap-2`}>
            <div className="df-segmented text-[11px]">
              {(['always', 'auto', 'semantic'] as ActivationPolicy[]).map((policy) => {
                const policyMeta = POLICY_LABELS[policy];
                const active =
                  (entityDraft.activationPolicy || 'semantic') ===
                  policy;
                return (
                  <button
                    key={policy}
                    type="button"
                    onClick={() => onPolicyChange(policy)}
                    className="df-segmented-item flex h-7 items-center gap-1 px-2.5 font-medium"
                    style={{
                      color: active ? policyMeta.color : 'var(--text-muted)',
                      background: active ? policyMeta.bg : 'transparent',
                    }}
                    title={policyMeta.description}
                  >
                    {policy === 'auto' ? (
                      <Zap className="h-3 w-3" style={{ color: policyMeta.color }} />
                    ) : (
                      <span className="h-2 w-2 rounded-full" style={{ background: policyMeta.color }} />
                    )}
                    {policyMeta.label}
                  </button>
                );
              })}
            </div>
            {(entityDraft.activationPolicy || 'semantic') ===
              'always' && (
              <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                作品常驻 {policyCounts.always} 条 · 约 {formatTokens(alwaysTokenEstimate)} 字
              </span>
            )}
          </div>
          <p className="mt-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
            仅填写出身、性格底色与恒定设定，易变的身份与后期进展将由剧情自动演进
          </p>
        </div>
        <div className="flex items-center gap-2">
          {!isNewEntity && (
            <button
              type="button"
              onClick={onDeleteEntity}
              className="df-btn px-3 py-1.5 text-xs"
              style={{ color: 'var(--accent-danger)' }}
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>删除</span>
            </button>
          )}
          {!isMobile && (
            <button
              type="button"
              disabled={savingEntity}
              onClick={onSaveEntity}
              className="df-btn-primary px-4 py-1.5 text-xs"
            >
              <Save className="h-3.5 w-3.5" />
              <span>{savingEntity ? '保存中…' : '保存并更新索引'}</span>
            </button>
          )}
        </div>
      </div>

      <ScenarioScopeField
        scenarios={scenarios}
        value={entityDraft.scenarioIds}
        onChange={(next) => onPatch({ scenarioIds: next })}
      />

      {/* 可折叠的当前存档实时状态对照卡 */}
      {matchedLiveChar && (
        <div
          className="df-card overflow-hidden"
          style={{
            borderColor: matchedLiveChar.tombstone
              ? 'var(--accent-danger)'
              : 'var(--accent-secondary)',
            background: matchedLiveChar.tombstone
              ? 'var(--accent-danger-soft)'
              : 'var(--accent-secondary-soft)',
          }}
        >
          <button
            type="button"
            onClick={onToggleLiveChar}
            aria-expanded={liveCharExpanded}
            className="flex w-full flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-left text-xs font-semibold sm:px-4"
          >
            <span
              className="flex items-center gap-1.5"
              style={{
                color: matchedLiveChar.tombstone
                  ? 'var(--accent-danger)'
                  : 'var(--accent-secondary)',
              }}
            >
              {liveCharExpanded ? (
                <ChevronDown className="h-3.5 w-3.5 shrink-0" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5 shrink-0" />
              )}
              <Sparkles className="h-3.5 w-3.5 shrink-0" />
              <span>当前存档实时状态 · {matchedLiveChar.name}</span>
            </span>
            {matchedLiveChar.data && (
              <span className="rounded-full px-2 py-0.5 text-[10px]" style={{ background: 'var(--bg-page)' }}>
                {matchedLiveChar.data.status} · {TIER_LABELS[matchedLiveChar.data.tier] || matchedLiveChar.data.tier}
              </span>
            )}
          </button>
          {liveCharExpanded && (
            <div className="px-3.5 pb-3.5 sm:px-4 sm:pb-4">
              {matchedLiveChar.tombstone ? (
                <div className="text-xs" style={{ color: 'var(--accent-danger)' }}>
                  已故：{matchedLiveChar.tombstone}（已移出角色与设定词条目录）
                </div>
              ) : (
                matchedLiveChar.data && (
                  <div className="grid grid-cols-1 gap-2.5 text-xs sm:grid-cols-2">
                    <div className="rounded-xl p-2.5" style={{ background: 'var(--bg-page)' }}>
                      <div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                        当前身份与近况
                      </div>
                      <div className="mt-0.5 font-medium">{matchedLiveChar.data.role}</div>
                      <div className="mt-1 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                        {matchedLiveChar.data.delta}
                      </div>
                    </div>
                    <div className="rounded-xl p-2.5 text-[11px]" style={{ background: 'var(--bg-page)' }}>
                      <div>
                        <strong style={{ color: 'var(--text-muted)' }}>性格底色：</strong>
                        {matchedLiveChar.data.cse?.core}
                      </div>
                      <div className="mt-0.5">
                        <strong style={{ color: 'var(--accent-secondary)' }}>长期倾向：</strong>
                        {matchedLiveChar.data.cse?.adaptive}
                      </div>
                      <div className="mt-0.5">
                        <strong style={{ color: 'var(--accent-primary)' }}>当下心态：</strong>
                        {matchedLiveChar.data.cse?.situational}
                      </div>
                    </div>
                  </div>
                )
              )}
            </div>
          )}
        </div>
      )}

      {/* 块 1：叙事信息与设定正文（默认展开） */}
      <section className="df-card space-y-4 p-3.5 text-xs sm:p-5">
        <div className="text-xs font-bold" style={{ color: 'var(--accent-primary)' }}>
          叙事信息与设定正文
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <label className="flex flex-col gap-1.5 sm:col-span-2">
            <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
              词条名称
            </span>
            <input
              value={entityDraft.comment}
              onChange={(event) => onCommentChange(event.target.value)}
              className="df-input h-8 w-full px-3 text-xs"
            />
            {renderEntityFieldError('comment')}
          </label>
          <div className="flex flex-col gap-1.5">
            <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
              分类
            </span>
            <DfSelect
              value={entityDraft.category}
              onChange={(val) => onCategoryChange(val as EntityCategory)}
              size="sm"
              className="w-full"
              options={Object.entries(CATEGORY_LABELS).map(([k, label]) => ({
                value: k,
                label,
              }))}
            />
          </div>
        </div>

        <details
          className="rounded-lg border px-3 py-2 text-[11px]"
          style={{ borderColor: 'var(--border-subtle)' }}
          open={entityFieldErrors.id ? true : undefined}
          data-testid="entity-advanced-identity"
        >
          <summary className="cursor-pointer font-medium" style={{ color: 'var(--text-secondary)' }}>
            内部标识与排序权重
          </summary>
          <div className="mt-3 space-y-3">
            <label className="flex flex-col gap-1.5">
              <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>内部 ID</span>
              <input value={entityDraft.id} readOnly className="df-input w-full px-3 py-1.5 font-mono text-xs" />
              <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                用于稳定关联存档、关系与扩展，不参与正文展示，通常无需修改。
              </span>
              {renderEntityFieldError('id')}
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>排序权重 priority（越大越靠前）</span>
              <input
                type="number"
                value={entityDraft.priority}
                onChange={(event) => onPriorityChange(event.target.value)}
                className="df-input w-full px-3 py-1.5 font-mono text-xs"
              />
              <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>数值越大越靠前（仅影响常驻注入顺序与列表排序）。</span>
            </label>
          </div>
        </details>

        {!isSimpleAlwaysEntity && (
          <>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="flex flex-col gap-1.5">
                <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
                  一句话简介（供目录快速展示）
                </span>
                <input
                  value={entityDraft.shortHook || ''}
                  onChange={(e) => onPatch({ shortHook: e.target.value })}
                  placeholder="15–25 字简述人物或地点特征"
                  className="df-input w-full px-3 py-1.5 text-xs"
                />
              </label>
              {entityDraft.category === 'character' && (
                <label className="flex flex-col gap-1.5">
                  <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
                    生理体征/外观锚点（可选，防年龄漂移）
                  </span>
                  <input
                    value={entityDraft.physiologyAnchor || ''}
                    onChange={(e) => onPatch({ physiologyAnchor: e.target.value })}
                    placeholder="例如：童颜幼齿，身高一米四"
                    className="df-input w-full px-3 py-1.5 text-xs"
                  />
                </label>
              )}
            </div>

            <label className="block space-y-1">
              <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
                摘要说明（中相关时注入）
              </span>
              <textarea
                rows={3}
                value={entityDraft.card}
                onChange={(e) => onPatch({ card: e.target.value })}
                className="df-input w-full p-3 text-xs leading-relaxed"
                placeholder="留空时保存前自动取正文首句"
              />
            </label>
          </>
        )}

        <label className="block space-y-1">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
              详细设定正文（高相关或常驻时注入）
            </span>
            <span className="font-mono text-[10px]" style={{ color: 'var(--text-muted)' }}>
              约 {formatTokens(estimateTokens(entityDraft.content))} 字
            </span>
          </div>
          <textarea
            rows={12}
            value={entityDraft.content}
            onChange={(e) => onPatch({ content: e.target.value })}
            className="df-input w-full p-3 text-xs leading-relaxed"
          />
          {renderEntityFieldError('content')}
        </label>
      </section>

      <WorldPackEntityConditions
        entityDraft={entityDraft}
        meta={meta}
        fieldErrors={entityFieldErrors}
        triggerRuleExpanded={triggerRuleExpanded}
        triggerRuleSummary={triggerRuleSummary}
        hasAlwaysVolatileWarning={hasAlwaysVolatileWarning}
        isSimpleAlwaysEntity={isSimpleAlwaysEntity}
        showRegions={showRegions}
        showStoryPhases={showStoryPhases}
        showReferenceTimeline={showReferenceTimeline}
        declaredRegions={declaredRegions}
        onToggleTriggerRules={onToggleTriggerRules}
        onPatch={onPatch}
        onMvuNamesCommit={onMvuNamesCommit}
      />

      {entityDraft.category === 'character' && (
        <section className="df-card overflow-hidden text-xs">
          <button
            type="button"
            onClick={onToggleRelations}
            aria-expanded={entityRelationsExpanded}
            className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left transition-colors hover:bg-[var(--bg-elevated)]"
          >
            <span className="flex items-center gap-2 font-bold">
              {entityRelationsExpanded ? (
                <ChevronDown className="h-4 w-4" />
              ) : (
                <ChevronRight className="h-4 w-4" />
              )}
              <GitFork className="h-4 w-4" style={{ color: 'var(--accent-primary)' }} />
              关联关系（{selectedEntityRelations.length} 条）
            </span>
            <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
              与关系页双向同步
            </span>
          </button>
          {entityRelationsExpanded && (
            <div className="space-y-2 border-t p-3.5 sm:p-4" style={{ borderColor: 'var(--border-subtle)' }}>
              {selectedEntityRelations.length === 0 ? (
                <div className="df-surface px-3 py-2 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  这个人物还没有关系。可在下方添加第一条关系。
                </div>
              ) : (
                selectedEntityRelations.map((relation) => (
                  <button
                    key={relation.id}
                    type="button"
                    onClick={() => onOpenRelation(relation)}
                    className="df-surface flex w-full items-center justify-between gap-2 px-3 py-2 text-left"
                  >
                    <span className="flex min-w-0 flex-wrap items-center gap-1.5 font-medium">
                      <span className="truncate">{relation.fromName}</span>
                      <span
                        className="rounded-full px-2 py-0.5 text-[10px]"
                        style={{ background: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' }}
                      >
                        {relation.relationType}
                      </span>
                      <span className="truncate">{relation.toName}</span>
                    </span>
                    <span className="shrink-0 text-[10.5px]" style={{ color: 'var(--accent-primary)' }}>
                      查看关系网 →
                    </span>
                  </button>
                ))
              )}
              <button
                type="button"
                onClick={onAddRelation}
                className="df-btn-primary h-8 px-3 text-[11px]"
              >
                <Plus className="h-3.5 w-3.5" />
                为 {entityDraft.mvuNames[0] || entityDraft.comment} 添一条关系
              </button>
            </div>
          )}
        </section>
      )}
    </div>
  );
};
