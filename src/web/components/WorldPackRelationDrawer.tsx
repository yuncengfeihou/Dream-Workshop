import type { FC } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, GitFork, Save, Trash2, X } from 'lucide-react';
import type { WorldPackRelation } from '../../shared/types.js';
import { RelationNameCombobox } from './RelationNameCombobox.js';
import { ScenarioScopeField } from './ScenarioScopeField.js';

export interface WorldPackRelationDrawerProps {
  relation: WorldPackRelation;
  isMobile: boolean;
  isNew: boolean;
  dirty: boolean;
  saving: boolean;
  showStoryPhases: boolean;
  scenarios: Array<{ id: string; title: string }>;
  suggestions: string[];
  onClose: () => void;
  onSave: () => void;
  onDelete: (relationId: string) => void;
  onPatch: (patch: Partial<WorldPackRelation>) => void;
}

export const WorldPackRelationDrawer: FC<WorldPackRelationDrawerProps> = ({
  relation,
  isMobile,
  isNew,
  dirty,
  saving,
  showStoryPhases,
  scenarios,
  suggestions,
  onClose,
  onSave,
  onDelete,
  onPatch,
}) => {
  if (typeof document === 'undefined') return null;

  const requiredOk =
    relation.fromName.trim().length > 0 &&
    relation.toName.trim().length > 0 &&
    relation.relationType.trim().length > 0;
  const phaseOk =
    !showStoryPhases ||
    (Number.isInteger(relation.minPhase) && relation.minPhase >= 1);
  const canSave = requiredOk && phaseOk;

  return createPortal(
    <div
      className="fixed inset-0 z-[90] flex justify-end bg-black/55 backdrop-blur-[1px]"
      onClick={onClose}
    >
      <div
        className="df-popover df-fade-in flex h-full w-full flex-col overflow-hidden border-l sm:w-[min(520px,94vw)]"
        style={{ borderColor: 'var(--border-subtle)' }}
        onClick={(event) => event.stopPropagation()}
      >
        {isMobile && (
          <div
            className="flex h-14 shrink-0 items-center justify-between gap-2 border-b px-3 py-2"
            style={{ background: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
            data-testid="mobile-relation-editor-bar"
          >
            <button
              type="button"
              onClick={() => void onClose()}
              className="df-btn-ghost h-8 min-w-[64px] gap-1 px-2 text-xs"
              style={{ color: dirty ? 'var(--accent-danger)' : 'var(--accent-primary)' }}
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>{dirty ? '放弃' : '返回'}</span>
            </button>
            <span className="min-w-0 flex-1 truncate text-center text-xs font-semibold">
              {isNew ? '新建人物关系' : '编辑人物关系'}
            </span>
            <button
              type="button"
              disabled={saving || !canSave}
              onClick={() => void onSave()}
              className="df-btn-primary h-8 min-w-[64px] px-3 text-xs disabled:opacity-45"
            >
              {saving ? '保存中' : '保存'}
            </button>
          </div>
        )}
        <div
          className="items-center justify-between gap-2 border-b px-4 py-3"
          style={{ background: 'var(--bg-panel)', borderColor: 'var(--border-subtle)', display: isMobile ? 'none' : 'flex' }}
        >
          <div className="flex items-center gap-2">
            <GitFork className="h-4 w-4" style={{ color: 'var(--accent-primary)' }} />
            <h3 className="text-sm font-bold">{isNew ? '新建人物关系' : '编辑人物关系'}</h3>
            {dirty && (
              <span
                className="df-pill h-5 px-2 text-[10px] font-medium"
                style={{ background: 'rgba(245, 158, 11, 0.14)', color: 'var(--log-warn)' }}
              >
                未保存
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="df-btn-ghost h-8 w-8 p-0"
            aria-label="关闭关系编辑器"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-4 text-xs sm:p-5">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1.5">
              <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
                角色 A
              </span>
              <RelationNameCombobox
                value={relation.fromName}
                onChange={(value) => onPatch({ fromName: value })}
                suggestions={suggestions}
                placeholder="输入或选择人物"
              />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
                角色 B
              </span>
              <RelationNameCombobox
                value={relation.toName}
                onChange={(value) => onPatch({ toName: value })}
                suggestions={suggestions}
                placeholder="输入或选择人物"
              />
            </label>
          </div>

          <label className="flex flex-col gap-1.5">
            <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
              关系类型
            </span>
            <input
              value={relation.relationType}
              onChange={(event) => onPatch({ relationType: event.target.value })}
              placeholder="如：师徒、宿敌、搭档、旧友"
              className="df-input w-full px-3 py-2 text-xs"
            />
          </label>

          <label className="flex flex-col gap-1.5">
            <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
              关系说明
            </span>
            <textarea
              rows={5}
              value={relation.description}
              onChange={(event) => onPatch({ description: event.target.value })}
              placeholder="描述两人如何相识、当前相处基调与禁区；提及一方时会把这条关系提供给 AI。"
              className="df-input w-full p-3 text-xs leading-relaxed"
            />
          </label>

          <ScenarioScopeField
            scenarios={scenarios}
            value={relation.scenarioIds}
            onChange={(next) => onPatch({ scenarioIds: next })}
          />

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {showStoryPhases && (
              <label className="flex flex-col gap-1.5">
                <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
                  从第几阶段开始生效
                </span>
                <input
                  type="number"
                  min={1}
                  step={1}
                  value={relation.minPhase}
                  onChange={(event) => {
                    const parsed = Number(event.target.value);
                    onPatch({ minPhase: Number.isInteger(parsed) && parsed >= 1 ? parsed : 1 });
                  }}
                  className="df-input w-full px-3 py-2 text-xs"
                />
              </label>
            )}
            <label className="flex items-start gap-2 rounded-xl border p-3" style={{ borderColor: 'var(--border-subtle)' }}>
              <input
                type="checkbox"
                checked={Boolean(relation.autoPull)}
                onChange={(event) => onPatch({ autoPull: event.target.checked })}
                className="mt-0.5"
              />
              <span>
                <span className="font-medium">出场时自动拉起对方词条</span>
                <span className="mt-0.5 block text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                  开启后，一端人物在场或高相关激活时，另一端人物词条会自动进入上下文。
                </span>
              </span>
            </label>
          </div>

          <div
            className="rounded-xl px-3 py-2.5 text-[10.5px] leading-relaxed"
            style={{ background: 'var(--bg-elevated)', color: 'var(--text-muted)' }}
          >
            未入库人物也会保存为关系节点，并显示浅橙色提醒；之后可在词条页补齐人物设定。
            角色端点支持 <code>{'{{user}}'}</code> / <code>{'{{protagonist}}'}</code> 占位符，运行时自动展开为当前存档主角名。
          </div>
        </div>

        {(!isMobile || !isNew) && (
          <div
            className="flex flex-wrap items-center justify-between gap-2 border-t px-4 py-3"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            {!canSave && (
              <div className="w-full text-[10.5px]" style={{ color: 'var(--accent-danger)' }}>
                {!requiredOk
                  ? '请填写角色 A、角色 B 与关系类型后再保存。'
                  : '生效阶段必须为不小于 1 的整数。'}
              </div>
            )}
            <div>
              {!isNew && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void onDelete(relation.id)}
                  className="df-btn h-8 px-3 text-xs"
                  style={{ color: 'var(--accent-danger)' }}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  删除关系
                </button>
              )}
            </div>
            {!isMobile && (
              <div className="flex items-center gap-2">
                <button type="button" onClick={onClose} className="df-btn h-8 px-3 text-xs">
                  取消
                </button>
                <button
                  type="button"
                  disabled={saving || !canSave}
                  onClick={() => void onSave()}
                  className="df-btn-primary h-8 px-4 text-xs disabled:opacity-45"
                >
                  <Save className="h-3.5 w-3.5" />
                  {saving ? '保存中…' : '保存关系'}
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
};
