import type { FC } from 'react';
import { AlertTriangle, ChevronDown, ChevronRight, Plus, Trash2 } from 'lucide-react';
import type {
  CanonArcHint,
  DirectoryVisibility,
  WorldPackEntity,
  WorldPackMeta,
} from '../../shared/types.js';
import { ConditionSpecEditor } from './ConditionSpecEditor.js';
import { CsvTextInput } from './CsvTextInput.js';
import { DfSelect } from './DfSelect.js';
import type { EntityFieldErrorKey, EntityFieldErrors } from './worldpack-studio-slices.js';

export interface WorldPackEntityConditionsProps {
  entityDraft: WorldPackEntity;
  meta: WorldPackMeta;
  fieldErrors: EntityFieldErrors;
  triggerRuleExpanded: boolean;
  triggerRuleSummary: string;
  hasAlwaysVolatileWarning: boolean;
  isSimpleAlwaysEntity: boolean;
  showRegions: boolean;
  showStoryPhases: boolean;
  showReferenceTimeline: boolean;
  declaredRegions: string[];
  onToggleTriggerRules: () => void;
  onPatch: (patch: Partial<WorldPackEntity>) => void;
  onMvuNamesCommit: (next: string[]) => void;
}

export const WorldPackEntityConditions: FC<WorldPackEntityConditionsProps> = ({
  entityDraft,
  meta,
  fieldErrors,
  triggerRuleExpanded,
  triggerRuleSummary,
  hasAlwaysVolatileWarning,
  isSimpleAlwaysEntity,
  showRegions,
  showStoryPhases,
  showReferenceTimeline,
  declaredRegions,
  onToggleTriggerRules,
  onPatch,
  onMvuNamesCommit,
}) => {
  const renderFieldError = (key: EntityFieldErrorKey) => fieldErrors[key] ? (
    <span className="text-[10.5px] leading-relaxed" style={{ color: 'var(--accent-danger)' }}>
      {fieldErrors[key]}
    </span>
  ) : null;

  return (
    <>
      {/* 块 2：触发方式、检索与解锁条件（默认折叠，命中 always 易变红警自动展开） */}
      <section
        className="df-card overflow-hidden text-xs"
        style={hasAlwaysVolatileWarning ? { borderColor: 'var(--accent-danger)' } : undefined}
      >
        <button
          type="button"
          onClick={onToggleTriggerRules}
          aria-expanded={triggerRuleExpanded}
          className="flex w-full flex-wrap items-center justify-between gap-2 px-4 py-3 text-left transition-colors hover:bg-[var(--bg-elevated)]"
        >
          <div className="flex items-center gap-2">
            {triggerRuleExpanded ? (
              <ChevronDown className="h-4 w-4 shrink-0" />
            ) : (
              <ChevronRight className="h-4 w-4 shrink-0" />
            )}
            <span className="font-bold">触发方式、检索与解锁条件</span>
            {hasAlwaysVolatileWarning && (
              <span
                className="df-pill h-5 px-2 text-[10px] font-medium"
                style={{ background: 'var(--accent-danger-soft)', color: 'var(--accent-danger)' }}
              >
                常驻条件冲突警告
              </span>
            )}
          </div>
          <span className="truncate text-[11px]" style={{ color: 'var(--text-muted)' }}>
            {triggerRuleSummary}
          </span>
        </button>

        {triggerRuleExpanded && (
          <div
            className="space-y-4 border-t p-3.5 sm:p-5"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <div className="flex flex-col gap-1.5">
                <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
                  目录可见性
                </span>
                <DfSelect
                  value={entityDraft.directoryVisibility || 'auto'}
                  onChange={(val) =>
                    onPatch({
                      directoryVisibility: val as DirectoryVisibility,
                    })
                  }
                  size="sm"
                  className="w-full"
                  options={[
                    { value: 'auto', label: '按所在大区显隐' },
                    { value: 'always', label: '始终显示' },
                    { value: 'hidden', label: '隐藏秘密' },
                  ]}
                />
              </div>

              {showRegions && (
                <label className="flex flex-col gap-1.5">
                  <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
                    所属大区
                  </span>
                  <input
                    value={entityDraft.region || ''}
                    onChange={(e) =>
                      onPatch({ region: e.target.value || undefined })
                    }
                    placeholder="留空或填 通用"
                    className="df-input h-8 w-full px-2.5 text-xs"
                  />
                  {declaredRegions.length > 0 && (
                    <div className="flex flex-wrap gap-1 pt-0.5">
                      {['通用', ...declaredRegions.filter((region) => region !== '通用')].map((region) => {
                        const picked = (entityDraft.region || '通用') === region;
                        return (
                          <button
                            key={region}
                            type="button"
                            onClick={() =>
                              onPatch({
                                region: region === '通用' ? undefined : region,
                              })
                            }
                            className="rounded px-1.5 py-0.5 text-[11px]"
                            style={{
                              background: picked ? 'var(--accent-primary-soft)' : 'var(--bg-elevated)',
                              color: picked ? 'var(--accent-primary)' : 'var(--text-muted)',
                            }}
                          >
                            {region}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </label>
              )}

              <div className="flex flex-col gap-1.5">
                <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
                  {showStoryPhases ? '粒度与阶段范围' : '词条粒度'}
                </span>
                <div className="flex gap-1">
                  <DfSelect
                    value={entityDraft.entityScope}
                    onChange={(val) =>
                      onPatch({
                        entityScope: val === 'group' ? 'group' : 'single',
                      })
                    }
                    size="sm"
                    className={showStoryPhases ? 'w-20 shrink-0' : 'w-full'}
                    minMenuWidth={112}
                    options={[
                      { value: 'single', label: '单体' },
                      { value: 'group', label: '群组' },
                    ]}
                  />
                  {showStoryPhases && (
                    <>
                      <input
                        type="number"
                        min={1}
                        value={entityDraft.minPhase}
                        onChange={(e) =>
                          onPatch({ minPhase: Number(e.target.value) || 1 })
                        }
                        className="df-input h-8 w-14 px-2 text-xs"
                        title="最低阶段"
                      />
                      <input
                        type="number"
                        min={1}
                        value={entityDraft.maxPhase ?? ''}
                        onChange={(e) =>
                          onPatch({
                            maxPhase: e.target.value ? Number(e.target.value) : null,
                          })
                        }
                        placeholder="∞"
                        className="df-input h-8 w-14 px-2 text-xs"
                        title="最高阶段（留空不限）"
                      />
                      {renderFieldError('minPhase')}
                      {renderFieldError('maxPhase')}
                    </>
                  )}
                </div>
              </div>
            </div>

            {!isSimpleAlwaysEntity && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 2xl:grid-cols-4">
                <label className="flex flex-col gap-1.5">
                  <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
                    关联角色名（逗号分隔）
                  </span>
                  <CsvTextInput
                    values={entityDraft.mvuNames}
                    onCommit={(next) => onMvuNamesCommit(next || [])}
                    className="df-input w-full px-3 py-1.5 text-xs"
                  />
                  {renderFieldError('mvuNames')}
                </label>
                <label className="flex flex-col gap-1.5">
                  <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
                    别名与称谓
                  </span>
                  <CsvTextInput
                    values={entityDraft.aliases}
                    onCommit={(next) =>
                      onPatch({ aliases: next || [] })
                    }
                    className="df-input w-full px-3 py-1.5 text-xs"
                  />
                </label>
                <label className="flex flex-col gap-1.5">
                  <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
                    补充检索关键词
                  </span>
                  <CsvTextInput
                    values={entityDraft.keywords}
                    onCommit={(next) =>
                      onPatch({ keywords: next || [] })
                    }
                    placeholder="剧情可能提到但非本名的词"
                    className="df-input w-full px-3 py-1.5 text-xs"
                  />
                </label>
                <label className="flex flex-col gap-1.5">
                  <span
                    className="text-[11px] font-medium"
                    style={{
                      color:
                        (entityDraft.activationPolicy || (entityDraft.constant ? 'always' : 'semantic')) ===
                        'auto'
                          ? 'var(--accent-primary)'
                          : 'var(--text-muted)',
                    }}
                  >
                    关联地点（到达自动触发）
                  </span>
                  <CsvTextInput
                    values={entityDraft.attachedLocations}
                    onCommit={(next) =>
                      onPatch({ attachedLocations: next || [] })
                    }
                    className="df-input w-full px-3 py-1.5 text-xs"
                    style={
                      (entityDraft.activationPolicy || (entityDraft.constant ? 'always' : 'semantic')) ===
                      'auto'
                        ? { borderColor: 'var(--accent-primary)' }
                        : undefined
                    }
                  />
                </label>
              </div>
            )}

            <div
              className="space-y-2 rounded-xl transition-colors"
              style={
                (entityDraft.activationPolicy || (entityDraft.constant ? 'always' : 'semantic')) ===
                'auto'
                  ? { boxShadow: '0 0 0 1px var(--accent-primary)' }
                  : undefined
              }
            >
              <ConditionSpecEditor
                key={entityDraft.id}
                label="解锁条件（可选）"
                description="可设置天数、阶段、大区、数值、人物状态、物品场所或前置剧情；留空表示无门槛。"
                value={entityDraft.triggers}
                onChange={(nextTriggers) =>
                  onPatch({ triggers: nextTriggers })
                }
                meta={meta}
              />
              {hasAlwaysVolatileWarning && (
                <div
                  className="flex items-center gap-2 rounded-xl border px-3 py-2 text-[11px]"
                  style={{
                    borderColor: 'var(--accent-danger)',
                    background: 'var(--accent-danger-soft)',
                    color: 'var(--accent-danger)',
                  }}
                >
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  <span>
                    常驻词条不能挂载每回合都会变化的条件，否则会破坏缓存并被保存前体检拦截；请改为「自动」触发或清空易变条件。
                  </span>
                </div>
              )}
            </div>
          </div>
        )}
      </section>

      {showReferenceTimeline && (
        <section className="df-card space-y-3 p-3.5 text-xs sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="font-bold" style={{ color: 'var(--accent-primary)' }}>
                原著参考轨提示
              </div>
              <div className="mt-0.5 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                仅在开启小说参考轨时，于对应阶段附在人物详卡尾部供主笔参考。
              </div>
            </div>
            <button
              type="button"
              onClick={() =>
                onPatch({
                  canonArcHints: [
                    ...(entityDraft.canonArcHints || []),
                    { minPhase: entityDraft.minPhase || 1, note: '' },
                  ],
                })
              }
              className="df-btn h-7 px-2.5 text-[11px]"
            >
              <Plus className="h-3 w-3" />
              添加阶段备忘
            </button>
          </div>
          {(entityDraft.canonArcHints || []).length === 0 ? (
            <div className="df-surface px-3 py-2 text-[11px]" style={{ color: 'var(--text-muted)' }}>
              尚未添加参考轨提示；留空表示不注入额外原著备忘。
            </div>
          ) : (
            <div className="space-y-2">
              {(entityDraft.canonArcHints || []).map((hint: CanonArcHint, index: number) => (
                <div key={index} className="flex items-start gap-2">
                  <input
                    type="number"
                    min={1}
                    value={hint.minPhase}
                    onChange={(e) => {
                      const next = [...(entityDraft.canonArcHints || [])];
                      next[index] = { ...hint, minPhase: Number(e.target.value) || 1 };
                      onPatch({ canonArcHints: next });
                    }}
                    className="df-input h-8 w-16 px-2 text-xs"
                    title="从第几阶段开始参考"
                  />
                  <textarea
                    rows={2}
                    value={hint.note}
                    onChange={(e) => {
                      const next = [...(entityDraft.canonArcHints || [])];
                      next[index] = { ...hint, note: e.target.value };
                      onPatch({ canonArcHints: next });
                    }}
                    placeholder="该阶段可参考的原著剧情、人物状态或不可提前泄露的边界…"
                    className="df-input flex-1 p-2 text-xs"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      onPatch({
                        canonArcHints: (entityDraft.canonArcHints || []).filter((_, i) => i !== index),
                      })
                    }
                    className="df-btn-ghost h-8 w-8 shrink-0 p-0"
                    style={{ color: 'var(--accent-danger)' }}
                    aria-label="删除参考轨提示"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </>
  );
};
