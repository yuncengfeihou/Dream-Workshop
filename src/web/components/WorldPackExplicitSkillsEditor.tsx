import React, { useState } from 'react';
import { ChevronDown, ChevronRight, Plus, Trash2, Zap } from 'lucide-react';
import type { ExplicitSkillDef, WorldPackMeta } from '../../shared/types.js';
import { DfSelect } from './DfSelect.js';

interface Props {
  meta: WorldPackMeta;
  onChange: (next: WorldPackMeta) => void;
}

function createSkill(index: number, meterKey: string): ExplicitSkillDef {
  return {
    id: `skill_${Date.now().toString(36)}_${index + 1}`,
    label: '新主动技能',
    costMeterKey: meterKey,
    cost: 1,
    requiresTarget: false,
    targetPlaceholder: '选择在场目标',
    triggerRegex: '',
    proseMatchKeyword: '',
    writerInstruction: '描述技能发动时的演出、代价与边界……',
    forbidInstruction: '未满足条件时，明确禁止角色使用该技能。',
  };
}

export const WorldPackExplicitSkillsEditor: React.FC<Props> = ({ meta, onChange }) => {
  const skills = meta.explicitSkills || [];
  const [advancedIndex, setAdvancedIndex] = useState<number | null>(null);
  const meterOptions = (meta.meters || []).map((meter) => ({ value: meter.key, label: meter.label }));

  const updateAt = (index: number, patch: Partial<ExplicitSkillDef>) => {
    const next = [...skills];
    next[index] = { ...next[index], ...patch };
    onChange({ ...meta, explicitSkills: next });
  };

  const addSkill = () => {
    onChange({ ...meta, explicitSkills: [...skills, createSkill(skills.length, meterOptions[0]?.value || '')] });
  };

  return (
    <div className="space-y-3">
      <div className="flex justify-end">
        <button type="button" onClick={addSkill} className="df-btn h-7 px-2.5 text-[11px]">
          <Plus className="h-3 w-3" />
          添加技能
        </button>
      </div>

      {skills.length === 0 ? (
        <div className="df-surface px-3 py-3 text-[11px]" style={{ color: 'var(--text-muted)' }}>
          尚未配置主动技能。例如「心声吃瓜」：消耗 1 点积分，扫描在场角色心声。
        </div>
      ) : (
        skills.map((skill, index) => {
          const meterLabel =
            meterOptions.find((option) => option.value === skill.costMeterKey)?.label ||
            skill.costMeterKey ||
            '未指定数值';
          return (
          <div key={index} className="df-surface space-y-3 p-3 text-[11px]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold" style={{ color: 'var(--accent-primary)' }}>
                  {skill.label || '未命名技能'}
                </span>
                <span className="rounded px-1.5 py-0.5 text-[10px]" style={{ background: 'var(--bg-panel)', color: 'var(--text-muted)' }}>
                  消耗 {skill.cost} 点{meterLabel}
                </span>
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setAdvancedIndex(advancedIndex === index ? null : index)}
                  className="df-btn-ghost h-7 px-2 text-[10.5px]"
                >
                  {advancedIndex === index ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
                  高级选项
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAdvancedIndex((prev) =>
                      prev === null ? null : prev === index ? null : prev > index ? prev - 1 : prev,
                    );
                    onChange({ ...meta, explicitSkills: skills.filter((_, itemIndex) => itemIndex !== index) });
                  }}
                  className="df-btn-ghost h-7 w-7 p-0"
                  style={{ color: 'var(--accent-danger)' }}
                  title="删除技能"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-4">
              <label className="flex flex-col gap-1">
                <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>按钮名称</span>
                <input
                  value={skill.label}
                  onChange={(event) => updateAt(index, { label: event.target.value })}
                  className="df-input h-8 px-2.5 text-xs"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>消耗数值条</span>
                {meterOptions.length > 0 ? (
                  <DfSelect
                    value={skill.costMeterKey}
                    onChange={(value) => updateAt(index, { costMeterKey: value })}
                    size="xs"
                    className="w-full"
                    options={[
                      ...meterOptions,
                      ...(skill.costMeterKey && !meterOptions.some((option) => option.value === skill.costMeterKey)
                        ? [{ value: skill.costMeterKey, label: `${skill.costMeterKey}（未定义）` }]
                        : []),
                    ]}
                  />
                ) : (
                  <>
                    <input
                      value={skill.costMeterKey}
                      onChange={(event) => updateAt(index, { costMeterKey: event.target.value })}
                      className="df-input h-8 px-2.5 text-xs"
                    />
                    <span className="text-[11px]" style={{ color: '#f59e0b' }}>
                      尚未定义主角数值条，请先在上方「玩法与规则 → 数值与属性 → 主角数值」中添加
                    </span>
                  </>
                )}
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>消耗数量</span>
                <input
                  type="number"
                  min={0}
                  value={skill.cost}
                  onChange={(event) => updateAt(index, { cost: Math.max(0, Number(event.target.value) || 0) })}
                  className="df-input h-8 px-2.5 text-xs"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>触发关键词（可选）</span>
                <input
                  value={skill.proseMatchKeyword || ''}
                  onChange={(event) => updateAt(index, { proseMatchKeyword: event.target.value || undefined })}
                  className="df-input h-8 px-2.5 text-xs"
                />
              </label>
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <label className="flex flex-col gap-1">
                <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>批准时写给主笔的演出指令</span>
                <textarea
                  rows={3}
                  value={skill.writerInstruction}
                  onChange={(event) => updateAt(index, { writerInstruction: event.target.value })}
                  className="df-input w-full p-2.5 text-[11px] leading-relaxed"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>未批准时的禁止提醒</span>
                <textarea
                  rows={3}
                  value={skill.forbidInstruction}
                  onChange={(event) => updateAt(index, { forbidInstruction: event.target.value })}
                  className="df-input w-full p-2.5 text-[11px] leading-relaxed"
                />
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-4">
              <label className="flex cursor-pointer items-center gap-1.5 text-[10.5px]">
                <input
                  type="checkbox"
                  checked={Boolean(skill.requiresTarget)}
                  onChange={(event) => updateAt(index, { requiresTarget: event.target.checked })}
                />
                需要选择在场目标
              </label>
              {skill.requiresTarget && (
                <input
                  value={skill.targetPlaceholder || ''}
                  onChange={(event) => updateAt(index, { targetPlaceholder: event.target.value || undefined })}
                  placeholder="目标输入提示"
                  className="df-input h-7 w-44 px-2 text-[10.5px]"
                />
              )}
            </div>

            {advancedIndex === index && (
              <div className="space-y-2.5 border-t pt-3" style={{ borderColor: 'var(--border-subtle)' }}>
                <label className="flex flex-col gap-1">
                  <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>内部标识</span>
                  <input
                    value={skill.id}
                    onChange={(event) => updateAt(index, { id: event.target.value.replace(/[^a-zA-Z0-9_-]/g, '_') })}
                    className="df-input h-8 px-2.5 font-mono text-xs"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>高级触发正则（可选）</span>
                  <input
                    value={skill.triggerRegex || ''}
                    onChange={(event) => updateAt(index, { triggerRegex: event.target.value || undefined })}
                    className="df-input h-8 px-2.5 font-mono text-xs"
                  />
                </label>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
                  {(
                    [
                      ['headerPrefix', '卡片头前缀'],
                      ['title', '卡片标题'],
                      ['line1Prefix', '第一行前缀'],
                      ['line2Prefix', '第二行前缀'],
                    ] as const
                  ).map(([key, label]) => (
                    <label key={key} className="flex flex-col gap-1">
                      <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>{label}</span>
                      <input
                        value={skill.cardRenderPattern?.[key] || ''}
                        onChange={(event) => {
                          const base = skill.cardRenderPattern;
                          const candidate: NonNullable<ExplicitSkillDef['cardRenderPattern']> = {
                            headerPrefix: base?.headerPrefix || '',
                            title: base?.title || '',
                          };
                          const line1 = key === 'line1Prefix' ? event.target.value : (base?.line1Prefix || '');
                          const line2 = key === 'line2Prefix' ? event.target.value : (base?.line2Prefix || '');
                          if (line1) candidate.line1Prefix = line1;
                          if (line2) candidate.line2Prefix = line2;
                          if (key === 'headerPrefix') candidate.headerPrefix = event.target.value;
                          if (key === 'title') candidate.title = event.target.value;
                          const allEmpty =
                            !candidate.headerPrefix.trim() &&
                            !candidate.title.trim() &&
                            !line1.trim() &&
                            !line2.trim();
                          updateAt(index, { cardRenderPattern: allEmpty ? undefined : candidate });
                        }}
                        className="df-input h-8 px-2.5 text-xs"
                      />
                    </label>
                  ))}
                </div>
              </div>
            )}
          </div>
          );
        })
      )}
    </div>
  );
};
