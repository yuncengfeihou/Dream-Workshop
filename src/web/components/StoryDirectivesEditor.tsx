import React, { useState } from 'react';
import { Calendar, ChevronDown, ChevronRight, Flag, ShieldAlert, Sparkles, Trash2 } from 'lucide-react';
import { resolveWorldCapabilities } from '../../shared/world-capabilities.js';
import type {
  StoryDirective,
  StoryDirectiveKind,
  StoryDirectiveLifecycle,
  WorldPackMeta,
} from '../../shared/types.js';
import { ConditionSpecEditor, summarizeConditionSpec } from './ConditionSpecEditor.js';
import { StateEffectEditor } from './StateEffectEditor.js';

interface Props {
  meta: WorldPackMeta;
  onChange: (next: WorldPackMeta) => void;
  characterNames?: string[];
  onToast?: (message: string) => void;
}

const KIND_OPTIONS: Array<{ value: StoryDirectiveKind; label: string }> = [
  { value: 'scheduled_event', label: '日程 / 委托' },
  { value: 'stage_shift', label: '阶段跃迁' },
  { value: 'condition_rule', label: '规则 / 阈值演出' },
  { value: 'ending', label: '结局分支' },
  { value: 'custom', label: '自定义触发器' },
];

const LIFECYCLE_OPTIONS: Array<{ value: StoryDirectiveLifecycle; label: string; hint: string }> = [
  { value: 'once', label: '只触发一次', hint: '满足后触发一次即结束，可设置互斥结局组' },
  { value: 'until_resolved', label: '持续生效直到结束', hint: '触发后持续生效，直到满足自动结束条件或由后台结束' },
  { value: 'persistent', label: '条件满足期间一直生效', hint: '条件成立时每回生效，条件不再成立自动熄灭' },
];

export const StoryDirectivesEditor: React.FC<Props> = ({ meta, onChange, characterNames = [], onToast }) => {
  const directives = meta.storyDirectives || [];
  const [expandedIndices, setExpandedIndices] = useState<Set<number>>(() => new Set());
  const [advancedIndices, setAdvancedIndices] = useState<Set<number>>(() => new Set());

  const updateAt = (idx: number, patch: Partial<StoryDirective>) => {
    const list = [...directives];
    const next = { ...list[idx], ...patch };
    if (next.lifecycle !== 'once') {
      delete next.exclusiveGroup;
    }
    if (next.lifecycle !== 'until_resolved') {
      delete next.resolvedCondition;
    }
    if (next.lifecycle === 'persistent') {
      delete next.onFireEffects;
    }
    list[idx] = next;
    onChange({ ...meta, storyDirectives: list });
  };

  const addPresetDirective = (kind: StoryDirectiveKind) => {
    const id = `dir_${kind}_${Date.now().toString(36).slice(-4)}`;
    const fresh: StoryDirective =
      kind === 'ending'
        ? {
            id,
            title: '新结局分支',
            kind: 'ending',
            lifecycle: 'once',
            priority: 100,
            exclusiveGroup: 'main_ending',
            condition: {},
            instruction: '描述满足本结局条件时的终章收束引导与情绪基调…',
          }
        : kind === 'condition_rule'
          ? {
              id,
              title: '新阈值 / 规则演出',
              kind: 'condition_rule',
              lifecycle: 'persistent',
              priority: 80,
              condition: {},
              instruction: '描述该世界规则或数值阈值成立时的画面约束与感官演出…',
            }
          : kind === 'stage_shift'
            ? {
                id,
                title: '新阶段跃迁',
                kind: 'stage_shift',
                lifecycle: 'once',
                priority: 50,
                condition: {},
                instruction: '满足条件后顺势切入下一幕阶段，请交代转折契机…',
              }
            : {
                id,
                title: '新剧情日程 / 待决目标',
                kind: 'scheduled_event',
                lifecycle: 'until_resolved',
                priority: 40,
                condition: { minElapsedDays: 7 },
                instruction: '描述到期触发或持续施压的剧情事件，在结束前保持余波…',
              };
    if (!resolveWorldCapabilities(meta).directives) onToast?.('已自动开启剧情触发器与多结局');
    const newIndex = directives.length;
    setExpandedIndices((prev) => new Set(prev).add(newIndex));
    onChange({
      ...meta,
      capabilities: { ...(meta.capabilities || {}), directives: true },
      storyDirectives: [...directives, fresh],
    });
  };

  return (
    <section className="df-card space-y-4 p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-2 text-sm font-bold" style={{ color: 'var(--accent-primary)' }}>
            <ShieldAlert className="h-4 w-4" />
            <span>剧情触发器与多结局（{directives.length}）</span>
          </div>
          <p className="mt-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
            满足条件时自动触发事件、切换阶段或进入结局；同一互斥结局组只会触发优先级最高的一条。
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <button type="button" onClick={() => addPresetDirective('scheduled_event')} className="df-btn h-7 px-2.5 text-[11px]">
            <Calendar className="h-3 w-3" />
            <span>+ 日程/任务</span>
          </button>
          <button type="button" onClick={() => addPresetDirective('condition_rule')} className="df-btn h-7 px-2.5 text-[11px]">
            <ShieldAlert className="h-3 w-3" />
            <span>+ 规则/阈值</span>
          </button>
          <button type="button" onClick={() => addPresetDirective('stage_shift')} className="df-btn h-7 px-2.5 text-[11px]">
            <Sparkles className="h-3 w-3" />
            <span>+ 阶段跃迁</span>
          </button>
          <button type="button" onClick={() => addPresetDirective('ending')} className="df-btn-primary h-7 px-2.5 text-[11px]">
            <Flag className="h-3 w-3" />
            <span>+ 多结局分支</span>
          </button>
        </div>
      </div>

      {directives.length === 0 ? (
        <div className="df-surface p-4 text-center text-[11.5px]" style={{ color: 'var(--text-muted)' }}>
          当前没有剧情触发器（不限制结局即为自由沙盒）。可按需点击上方模板添加。
        </div>
      ) : (
        <div className="space-y-4">
          {directives.map((dir, idx) => {
            const expanded = expandedIndices.has(idx);
            const conditionSummary = summarizeConditionSpec(dir.condition, meta).join(' 且 ') || '条件满足时';
            const lifecycleLabel = LIFECYCLE_OPTIONS.find((option) => option.value === dir.lifecycle)?.label || dir.lifecycle;
            return (
            <div
              key={idx}
              data-directive-editor-id={dir.id}
              className="space-y-3 rounded-2xl border p-3.5 sm:p-4"
              style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-elevated)' }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setExpandedIndices((prev) => {
                      const next = new Set(prev);
                      if (next.has(idx)) next.delete(idx);
                      else next.add(idx);
                      return next;
                    })
                  }
                  className="flex min-w-0 flex-1 items-start gap-2 text-left"
                >
                  <span className="mt-0.5" style={{ color: 'var(--accent-primary)' }}>
                    {expanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                  </span>
                  <span className="min-w-0">
                    <span className="flex flex-wrap items-center gap-2 text-xs font-bold" style={{ color: 'var(--accent-primary)' }}>
                      <span>{dir.title || dir.id}</span>
                      <span className="rounded px-1.5 py-0.5 text-[10px] font-medium" style={{ background: 'var(--bg-panel)', color: 'var(--text-muted)' }}>
                        {lifecycleLabel}
                      </span>
                      {dir.exclusiveGroup && (
                        <span className="rounded px-1.5 py-0.5 text-[10px] font-medium" style={{ background: 'var(--accent-secondary-soft)', color: 'var(--accent-secondary)' }}>
                          互斥结局组：{dir.exclusiveGroup}
                        </span>
                      )}
                    </span>
                    <span className="mt-1 block truncate text-[10.5px] font-normal" style={{ color: 'var(--text-muted)' }}>
                      {conditionSummary}
                      {dir.onFireEffects?.length ? ` → 自动执行 ${dir.onFireEffects.length} 项变化` : ''}
                    </span>
                  </span>
                </button>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() =>
                      setAdvancedIndices((prev) => {
                        const next = new Set(prev);
                        if (next.has(idx)) next.delete(idx);
                        else next.add(idx);
                        return next;
                      })
                    }
                    className="df-btn-ghost h-7 px-2 text-[11px]"
                  >
                    高级标识
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const shiftSet = (prev: Set<number>) => {
                        const next = new Set<number>();
                        for (const i of prev) {
                          if (i < idx) next.add(i);
                          else if (i > idx) next.add(i - 1);
                        }
                        return next;
                      };
                      setExpandedIndices(shiftSet);
                      setAdvancedIndices(shiftSet);
                      onChange({ ...meta, storyDirectives: directives.filter((_, i) => i !== idx) });
                    }}
                    className="df-btn-ghost h-7 px-2 text-[11px]"
                    style={{ color: 'var(--accent-danger)' }}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>删除</span>
                  </button>
                </div>
              </div>

              {expanded && (
              <>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
                {advancedIndices.has(idx) && (
                  <label className="flex flex-col gap-1 sm:col-span-3">
                    <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>高级标识</span>
                    <input
                      value={dir.id}
                      onChange={(e) => updateAt(idx, { id: e.target.value.replace(/[^a-zA-Z0-9_-]/g, '_') })}
                      className="df-input h-8 px-2.5 font-mono text-xs"
                    />
                  </label>
                )}
                <label className={`flex flex-col gap-1 ${advancedIndices.has(idx) ? 'sm:col-span-3' : 'sm:col-span-4'}`}>
                  <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>标题</span>
                  <input
                    value={dir.title}
                    onChange={(e) => updateAt(idx, { title: e.target.value })}
                    className="df-input h-8 px-2.5 text-xs"
                  />
                </label>
                <label className={`flex flex-col gap-1 ${advancedIndices.has(idx) ? 'sm:col-span-3' : 'sm:col-span-4'}`}>
                  <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>触发器类别</span>
                  <select
                    value={dir.kind}
                    onChange={(e) => updateAt(idx, { kind: e.target.value as StoryDirectiveKind })}
                    className="df-input h-8 px-2 text-xs"
                  >
                    {KIND_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>{o.label}</option>
                    ))}
                  </select>
                </label>
                <label className={`flex flex-col gap-1 ${advancedIndices.has(idx) ? 'sm:col-span-3' : 'sm:col-span-4'}`}>
                  <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>触发方式</span>
                  <select
                    value={dir.lifecycle}
                    onChange={(e) => updateAt(idx, { lifecycle: e.target.value as StoryDirectiveLifecycle })}
                    className="df-input h-8 px-2 text-xs"
                  >
                    {LIFECYCLE_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>{o.label}</option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
                <label className="flex flex-col gap-1 sm:col-span-3">
                  <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>优先级 (数值越大越优先)</span>
                  <input
                    type="number"
                    value={dir.priority ?? 0}
                    onChange={(e) => updateAt(idx, { priority: Number(e.target.value) || 0 })}
                    className="df-input h-8 px-2.5 text-xs"
                  />
                </label>
                {dir.lifecycle === 'once' ? (
                  <label className="flex flex-col gap-1 sm:col-span-4">
                    <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                      互斥结局组（同组只触发优先级最高的一条）
                    </span>
                    <input
                      value={dir.exclusiveGroup || ''}
                      onChange={(e) => updateAt(idx, { exclusiveGroup: e.target.value.trim() || undefined })}
                      placeholder="如 final_ending（留空不互斥）"
                      className="df-input h-8 px-2.5 text-xs"
                    />
                  </label>
                ) : (
                  <div className="flex items-end pb-1.5 text-[10.5px] sm:col-span-4" style={{ color: 'var(--text-muted)' }}>
                    {LIFECYCLE_OPTIONS.find((x) => x.value === dir.lifecycle)?.hint}
                  </div>
                )}
              </div>

              <label className="flex flex-col gap-1">
                <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                  触发时写给导演与主笔的指引
                </span>
                <textarea
                  rows={3}
                  value={dir.instruction}
                  onChange={(e) => updateAt(idx, { instruction: e.target.value })}
                  placeholder="描述满足条件时希望导演和主笔如何演出或遵循何种世界规则…"
                  className="df-input w-full p-2.5 text-xs leading-relaxed"
                />
              </label>

              {/* 触发条件 ConditionSpec */}
              <ConditionSpecEditor
                label="触发条件"
                description="填写的条件需要同时满足；如需多选一触发，可添加“或者”条件。"
                value={dir.condition}
                onChange={(nextCond) => updateAt(idx, { condition: nextCond || {} })}
                meta={meta}
                excludeDirectiveId={dir.id}
              />

              {/* 自动核销条件 resolvedCondition（仅 until_resolved 展示） */}
              {dir.lifecycle === 'until_resolved' && (
                <ConditionSpecEditor
                  label="自动结束条件（可选）"
                  description="满足后由引擎自动结束该触发器，无需后台模型判断。"
                  value={dir.resolvedCondition}
                  onChange={(nextCond) => updateAt(idx, { resolvedCondition: nextCond })}
                  meta={meta}
                  excludeDirectiveId={dir.id}
                />
              )}

              {/* 首次触发确定性结算 onFireEffects（仅 once / until_resolved 展示） */}
              {dir.lifecycle !== 'persistent' && (
                <StateEffectEditor
                  value={dir.onFireEffects}
                  onChange={(nextEffects) => updateAt(idx, { onFireEffects: nextEffects })}
                  meta={meta}
                  characterNames={characterNames}
                />
              )}
              </>
              )}
            </div>
            );
          })}
        </div>
      )}
    </section>
  );
};
