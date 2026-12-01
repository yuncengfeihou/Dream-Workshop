import React from 'react';
import { Calendar, Flag, Plus, ShieldAlert, Sparkles, Trash2 } from 'lucide-react';
import type {
  StoryDirective,
  StoryDirectiveKind,
  StoryDirectiveLifecycle,
  WorldPackMeta,
} from '../../shared/types.js';
import { ConditionSpecEditor } from './ConditionSpecEditor.js';
import { StateEffectEditor } from './StateEffectEditor.js';

interface Props {
  meta: WorldPackMeta;
  onChange: (next: WorldPackMeta) => void;
}

const KIND_OPTIONS: Array<{ value: StoryDirectiveKind; label: string }> = [
  { value: 'scheduled_event', label: '既定日程 / 委托 (scheduled_event)' },
  { value: 'stage_shift', label: '阶段跃迁 (stage_shift)' },
  { value: 'condition_rule', label: '规则 / 阈值演出 (condition_rule)' },
  { value: 'ending', label: '可选结局分支 (ending)' },
  { value: 'custom', label: '自定义指令 (custom)' },
];

const LIFECYCLE_OPTIONS: Array<{ value: StoryDirectiveLifecycle; label: string; hint: string }> = [
  { value: 'once', label: '单次触发 (once)', hint: '满足后触发一次即消费，支持 exclusiveGroup 互斥结局' },
  { value: 'until_resolved', label: '持续至核销 (until_resolved)', hint: '触发后持续生效直到满足 resolvedCondition 或人工/场记核销' },
  { value: 'persistent', label: '条件常驻 (persistent)', hint: '条件满足期间每回生效，条件不再成立自动熄灭（不可被前置引用）' },
];

export const StoryDirectivesEditor: React.FC<Props> = ({ meta, onChange }) => {
  const directives = meta.storyDirectives || [];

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
              instruction: '描述该世界规则或数值阈值成立时的画面约束与感官演出（未开天眼 Copilot 仅透出此类规则）…',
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
                instruction: '描述到期触发或持续施压的剧情事件，在核销前保持余波…',
              };
    onChange({ ...meta, storyDirectives: [...directives, fresh] });
  };

  return (
    <section className="df-card space-y-4 p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-2 text-sm font-bold" style={{ color: 'var(--accent-primary)' }}>
            <ShieldAlert className="h-4 w-4" />
            <span>条件指令与多结局引擎（StoryDirectives · {directives.length}）</span>
          </div>
          <p className="mt-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
            纯声明式条件求值（0ms 零脚本）；同互斥组（exclusiveGroup）的 once 结局按 priority 择优触发且自动锁死其余分支。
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
          当前无条件指令（无结局限制即为纯自由涌现沙盒）。可按需点击上方快捷模板添加。
        </div>
      ) : (
        <div className="space-y-4">
          {directives.map((dir, idx) => (
            <div
              key={idx}
              data-directive-editor-id={dir.id}
              className="space-y-3 rounded-2xl border p-3.5 sm:p-4"
              style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-elevated)' }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-bold" style={{ color: 'var(--accent-primary)' }}>
                    #{idx + 1} · {dir.title || dir.id}
                  </span>
                  {dir.exclusiveGroup && (
                    <span
                      className="rounded px-1.5 py-0.5 text-[10px] font-medium"
                      style={{ background: 'var(--accent-secondary-soft)', color: 'var(--accent-secondary)' }}
                    >
                      互斥组：{dir.exclusiveGroup}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => onChange({ ...meta, storyDirectives: directives.filter((_, i) => i !== idx) })}
                  className="df-btn-ghost h-7 px-2 text-[11px]"
                  style={{ color: 'var(--accent-danger)' }}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>删除</span>
                </button>
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
                <label className="flex flex-col gap-1 sm:col-span-3">
                  <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>指令 ID</span>
                  <input
                    value={dir.id}
                    onChange={(e) => updateAt(idx, { id: e.target.value.replace(/[^a-zA-Z0-9_-]/g, '_') })}
                    className="df-input h-8 px-2.5 font-mono text-xs"
                  />
                </label>
                <label className="flex flex-col gap-1 sm:col-span-3">
                  <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>标题</span>
                  <input
                    value={dir.title}
                    onChange={(e) => updateAt(idx, { title: e.target.value })}
                    className="df-input h-8 px-2.5 text-xs"
                  />
                </label>
                <label className="flex flex-col gap-1 sm:col-span-3">
                  <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>指令类别</span>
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
                <label className="flex flex-col gap-1 sm:col-span-3">
                  <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>生命周期</span>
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
                      互斥组名（exclusiveGroup · 同组只触发最高优先级一条）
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
                  注入导演与主笔的叙事/规则指令正文（instruction）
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
                label="触发条件（condition）"
                description="全部顶层条件为 AND；若需多选一触发可添加深度 1 的 OR 分支组（anyOf）。"
                value={dir.condition}
                onChange={(nextCond) => updateAt(idx, { condition: nextCond || {} })}
                meta={meta}
                excludeDirectiveId={dir.id}
              />

              {/* 自动核销条件 resolvedCondition（仅 until_resolved 展示） */}
              {dir.lifecycle === 'until_resolved' && (
                <ConditionSpecEditor
                  label="确定性自动核销条件（resolvedCondition · 可选）"
                  description="一旦满足此条件，引擎将自动核销该指令为 resolved，场记无需人工介入。"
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
                />
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
};
