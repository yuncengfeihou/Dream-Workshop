import React from 'react';
import { Plus, Trash2 } from 'lucide-react';
import type { CalendarConfig, WorldPackMeta } from '../../shared/types.js';

interface Props {
  meta: WorldPackMeta;
  onChange: (next: WorldPackMeta) => void;
}

export const WorldPackCalendarConfigEditor: React.FC<Props> = ({ meta, onChange }) => {
  const config: CalendarConfig = meta.calendarConfig || {
    daysPerYear: 365,
    benchmarks: [],
    generationMilestones: [],
  };

  const patch = (next: Partial<CalendarConfig>) => {
    onChange({ ...meta, calendarConfig: { ...config, ...next } });
  };

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
        <label className="flex flex-col gap-1">
          <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>每年天数</span>
          <input
            type="number"
            min={1}
            max={1000}
            value={config.daysPerYear || 365}
            onChange={(event) => patch({ daysPerYear: Math.max(1, Number(event.target.value) || 365) })}
            className="df-input h-8 px-2.5 text-xs"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>主角外观最小年龄</span>
          <input
            type="number"
            min={0}
            value={config.protagonistAppearance?.minAge ?? ''}
            onChange={(event) => {
              const raw = event.target.value;
              const note = config.protagonistAppearance?.note || '';
              if (raw === '' && !note.trim()) {
                patch({ protagonistAppearance: undefined });
                return;
              }
              patch({
                protagonistAppearance: {
                  minAge: raw !== '' ? Math.max(0, Number(raw) || 0) : 0,
                  note,
                },
              });
            }}
            className="df-input h-8 px-2.5 text-xs"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>外观年龄说明</span>
          <input
            value={config.protagonistAppearance?.note || ''}
            onChange={(event) => {
              const note = event.target.value;
              const minAge = config.protagonistAppearance?.minAge || 0;
              if (!note.trim() && minAge <= 0) {
                patch({ protagonistAppearance: undefined });
                return;
              }
              patch({
                protagonistAppearance: {
                  minAge,
                  note,
                },
              });
            }}
            className="df-input h-8 px-2.5 text-xs"
          />
        </label>
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <div>
            <div className="text-[11px] font-semibold">开局基准年龄表</div>
            <div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>用于跨年自动推算人物年龄。</div>
          </div>
          <button
            type="button"
            onClick={() => patch({ benchmarks: [...(config.benchmarks || []), { name: '', baseAge: 20 }] })}
            className="df-btn h-7 px-2.5 text-[11px]"
          >
            <Plus className="h-3 w-3" />
            添加人物
          </button>
        </div>
        {(config.benchmarks || []).map((benchmark, index) => (
          <div key={index} className="grid grid-cols-2 gap-2 rounded-lg p-2 sm:grid-cols-5" style={{ background: 'var(--bg-panel)' }}>
            <input
              value={benchmark.name}
              onChange={(event) => {
                const next = [...(config.benchmarks || [])];
                next[index] = { ...benchmark, name: event.target.value };
                patch({ benchmarks: next });
              }}
              placeholder="人物名"
              className="df-input h-7 px-2 text-[11px]"
            />
            <input
              value={benchmark.label || ''}
              onChange={(event) => {
                const next = [...(config.benchmarks || [])];
                next[index] = { ...benchmark, label: event.target.value || undefined };
                patch({ benchmarks: next });
              }}
              placeholder="称谓（可选）"
              className="df-input h-7 px-2 text-[11px]"
            />
            <input
              type="number"
              min={0}
              value={benchmark.baseAge}
              onChange={(event) => {
                const next = [...(config.benchmarks || [])];
                next[index] = { ...benchmark, baseAge: Math.max(0, Number(event.target.value) || 0) };
                patch({ benchmarks: next });
              }}
              placeholder="基准年龄"
              className="df-input h-7 px-2 text-[11px]"
            />
            <input
              type="number"
              min={0}
              value={benchmark.baseAgeHigh ?? ''}
              onChange={(event) => {
                const next = [...(config.benchmarks || [])];
                next[index] = {
                  ...benchmark,
                  baseAgeHigh: event.target.value ? Number(event.target.value) : undefined,
                };
                patch({ benchmarks: next });
              }}
              placeholder="年龄上限（可选）"
              className="df-input h-7 px-2 text-[11px]"
            />
            <button
              type="button"
              onClick={() => patch({ benchmarks: (config.benchmarks || []).filter((_, itemIndex) => itemIndex !== index) })}
              className="df-btn-ghost h-7 w-7 justify-self-end p-0"
              style={{ color: 'var(--accent-danger)' }}
            >
              <Trash2 className="h-3 w-3" />
            </button>
          </div>
        ))}
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <div>
            <div className="text-[11px] font-semibold">跨年世代提醒</div>
            <div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>到达指定年数后插入世界演进提示。</div>
          </div>
          <button
            type="button"
            onClick={() =>
              patch({
                generationMilestones: [
                  ...(config.generationMilestones || []),
                  { minElapsedYears: 1, prompt: '已过去 {elapsed} 年，提醒人物年龄与世代变化。' },
                ],
              })
            }
            className="df-btn h-7 px-2.5 text-[11px]"
          >
            <Plus className="h-3 w-3" />
            添加提醒
          </button>
        </div>
        {(config.generationMilestones || []).map((milestone, index) => (
          <div key={index} className="flex items-center gap-2 rounded-lg p-2" style={{ background: 'var(--bg-panel)' }}>
            <input
              type="number"
              min={1}
              value={milestone.minElapsedYears}
              onChange={(event) => {
                const next = [...(config.generationMilestones || [])];
                next[index] = { ...milestone, minElapsedYears: Math.max(1, Number(event.target.value) || 1) };
                patch({ generationMilestones: next });
              }}
              className="df-input h-7 w-20 px-2 text-[11px]"
            />
            <span className="shrink-0 text-[10.5px]">年后</span>
            <input
              value={milestone.prompt}
              onChange={(event) => {
                const next = [...(config.generationMilestones || [])];
                next[index] = { ...milestone, prompt: event.target.value };
                patch({ generationMilestones: next });
              }}
              className="df-input h-7 flex-1 px-2 text-[11px]"
            />
            <button
              type="button"
              onClick={() =>
                patch({
                  generationMilestones: (config.generationMilestones || []).filter((_, itemIndex) => itemIndex !== index),
                })
              }
              className="df-btn-ghost h-7 w-7 p-0"
              style={{ color: 'var(--accent-danger)' }}
            >
              <Trash2 className="h-3 w-3" />
            </button>
          </div>
        ))}
      </div>

      <label className="flex flex-col gap-1">
        <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>缺省算岁规则（支持 {'{elapsed}'}）</span>
        <input
          value={config.fallbackRuleText || ''}
          onChange={(event) => patch({ fallbackRuleText: event.target.value || undefined })}
          className="df-input h-8 px-2.5 text-xs"
        />
      </label>

      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <label className="flex flex-col gap-1">
          <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>子嗣追踪人物（可选）</span>
          <input
            value={config.childTracker?.characterName || ''}
            onChange={(event) =>
              patch({
                childTracker: event.target.value
                  ? { characterName: event.target.value, label: config.childTracker?.label || '子嗣' }
                  : undefined,
              })
            }
            className="df-input h-8 px-2.5 text-xs"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>子嗣称谓</span>
          <input
            value={config.childTracker?.label || ''}
            onChange={(event) => {
              const characterName = config.childTracker?.characterName || '';
              const label = event.target.value;
              if (!characterName.trim() && !label.trim()) {
                patch({ childTracker: undefined });
                return;
              }
              patch({
                childTracker: {
                  characterName,
                  label,
                },
              });
            }}
            className="df-input h-8 px-2.5 text-xs"
          />
        </label>
      </div>

      <label className="flex cursor-pointer items-center gap-1.5 text-[10.5px]">
        <input
          type="checkbox"
          checked={meta.uiConfig?.sidebarLayout?.showAgeClock !== false}
          onChange={(event) =>
            onChange({
              ...meta,
              uiConfig: {
                ...(meta.uiConfig || {}),
                sidebarLayout: {
                  ...(meta.uiConfig?.sidebarLayout || {}),
                  showAgeClock: event.target.checked,
                },
              },
            })
          }
        />
        右侧沙盘显示年龄标尺
      </label>
    </div>
  );
};
