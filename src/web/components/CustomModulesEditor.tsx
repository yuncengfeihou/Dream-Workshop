import React, { useMemo } from 'react';
import { AlertTriangle, Layers, Plus, Trash2 } from 'lucide-react';
import { hasAnyCondition } from '../../shared/world-capabilities.js';
import type {
  CustomModuleDef,
  CustomModuleFieldDef,
  CustomModuleSchemaKind,
  WorldPackMeta,
} from '../../shared/types.js';
import { ConditionSpecEditor } from './ConditionSpecEditor.js';

interface Props {
  meta: WorldPackMeta;
  onChange: (next: WorldPackMeta) => void;
}

const SCHEMA_META: Record<CustomModuleSchemaKind, { label: string; hint: string }> = {
  kv_map: { label: '键值表 (kv_map)', hint: '适合巡查表、炼丹炉状态、局势备忘等扁平文本键值' },
  metric_map: { label: '数值组 (metric_map)', hint: '适合技能熟练度、法术位、属性熟练条等带上下界数值' },
  item_list: { label: '条目清单 (item_list)', hint: '适合纪念清单、任务日志、特殊背包（若用背包请关 worldEntities.item）' },
};

export const CustomModulesEditor: React.FC<Props> = ({ meta, onChange }) => {
  const modules = meta.customModules || [];

  const alwaysOnCount = useMemo(
    () => modules.filter((m) => !hasAnyCondition(m.activeWhen) && m.showInPrompt !== false).length,
    [modules],
  );

  const updateModule = (idx: number, patch: Partial<CustomModuleDef>) => {
    const list = [...modules];
    list[idx] = { ...list[idx], ...patch };
    onChange({ ...meta, customModules: list });
  };

  const addModule = (schema: CustomModuleSchemaKind) => {
    const id = `mod_${Date.now().toString(36).slice(-4)}_${modules.length + 1}`;
    const fresh: CustomModuleDef = {
      id,
      label:
        schema === 'metric_map'
          ? '新数值模块'
          : schema === 'item_list'
            ? '新清单模块'
            : '新状态面板',
      schema,
      fields:
        schema === 'item_list'
          ? undefined
          : [
              {
                key: schema === 'metric_map' ? 'level' : 'status',
                label: schema === 'metric_map' ? '熟练度' : '当前状态',
                ...(schema === 'metric_map' ? { min: 0, max: 100, defaultValue: 0 } : { defaultValue: '' }),
                chroniclerWrite: 'full',
              },
            ],
      chroniclerRule:
        schema === 'metric_map'
          ? '当正文发生对应数值变化时，通过 MODULE_UPDATED(op="delta" 或 "set") 更新对应字段。'
          : schema === 'item_list'
            ? '当新增或移除重要条目时，通过 MODULE_UPDATED(op="upsert" 或 "remove") 维护清单。'
            : '当对应状态发生实质变化时，通过 MODULE_UPDATED(op="set") 更新字段值。',
      writerRule: '',
      showInPrompt: true,
      showInSidebar: true,
      maxEntries: schema === 'item_list' ? 30 : undefined,
    };
    onChange({ ...meta, customModules: [...modules, fresh] });
  };

  return (
    <section className="df-card space-y-4 p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-2 text-sm font-bold" style={{ color: 'var(--accent-primary)' }}>
            <Layers className="h-4 w-4" />
            <span>自定义状态模块（CustomModules · {modules.length}）</span>
          </div>
          <p className="mt-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
            限定 3 种扁平原子容器；活跃模块仅进 Pass 2 L2 热区与 Pass 3 user 消息，休眠时 0 字零污染。
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <button type="button" onClick={() => addModule('kv_map')} className="df-btn h-7 px-2.5 text-[11px]">
            <Plus className="h-3 w-3" />
            <span>+ 键值表</span>
          </button>
          <button type="button" onClick={() => addModule('metric_map')} className="df-btn h-7 px-2.5 text-[11px]">
            <Plus className="h-3 w-3" />
            <span>+ 数值组</span>
          </button>
          <button type="button" onClick={() => addModule('item_list')} className="df-btn h-7 px-2.5 text-[11px]">
            <Plus className="h-3 w-3" />
            <span>+ 条目清单</span>
          </button>
        </div>
      </div>

      {alwaysOnCount > 4 && (
        <div
          className="flex items-center gap-2 rounded-xl border px-3 py-2 text-[11px]"
          style={{
            borderColor: 'var(--accent-danger)',
            background: 'var(--accent-danger-soft)',
            color: 'var(--accent-danger)',
          }}
        >
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>
            当前有 {alwaysOnCount} 个无 activeWhen 条件的常驻模块（建议 ≤ 4 个），建议为副本/场景专属模块挂载 activeWhen 自动休眠。
          </span>
        </div>
      )}

      {modules.length === 0 ? (
        <div className="df-surface p-4 text-center text-[11.5px]" style={{ color: 'var(--text-muted)' }}>
          当前未配置自定义模块。可按题材需要点击上方按钮添加「键值表 / 数值组 / 条目清单」。
        </div>
      ) : (
        <div className="space-y-4">
          {modules.map((mod, idx) => {
            const fields = mod.fields || [];
            const updateField = (fIdx: number, patch: Partial<CustomModuleFieldDef>) => {
              const nextFields = [...fields];
              nextFields[fIdx] = { ...nextFields[fIdx], ...patch };
              updateModule(idx, { fields: nextFields });
            };

            return (
              <div
                key={idx}
                data-module-editor-id={mod.id}
                className="space-y-3 rounded-2xl border p-3.5 sm:p-4"
                style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-elevated)' }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-bold" style={{ color: 'var(--accent-primary)' }}>
                      #{idx + 1} · {mod.label || mod.id}
                    </span>
                    <span className="rounded px-1.5 py-0.5 font-mono text-[10px]" style={{ background: 'var(--bg-panel)', color: 'var(--text-muted)' }}>
                      {SCHEMA_META[mod.schema].label}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => onChange({ ...meta, customModules: modules.filter((_, i) => i !== idx) })}
                    className="df-btn-ghost h-7 px-2 text-[11px]"
                    style={{ color: 'var(--accent-danger)' }}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>删除模块</span>
                  </button>
                </div>

                {/* 基础属性 */}
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-4">
                  <label className="flex flex-col gap-1">
                    <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>模块 ID（唯一标识）</span>
                    <input
                      value={mod.id}
                      onChange={(e) => updateModule(idx, { id: e.target.value.replace(/[^a-zA-Z0-9_-]/g, '_') })}
                      className="df-input h-8 px-2.5 font-mono text-xs"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>显示标题</span>
                    <input
                      value={mod.label}
                      onChange={(e) => updateModule(idx, { label: e.target.value })}
                      className="df-input h-8 px-2.5 text-xs"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>容器类型</span>
                    <select
                      value={mod.schema}
                      onChange={(e) => {
                        const nextSchema = e.target.value as CustomModuleSchemaKind;
                        const cleanedFields =
                          nextSchema === 'item_list'
                            ? undefined
                            : (mod.fields || []).map((f) => {
                                const nextField = { ...f };
                                if (nextSchema === 'kv_map') {
                                  delete nextField.min;
                                  delete nextField.max;
                                  if (nextField.chroniclerWrite === 'increase_only') {
                                    nextField.chroniclerWrite = 'full';
                                  }
                                  if (nextField.defaultValue !== undefined) {
                                    nextField.defaultValue = String(nextField.defaultValue);
                                  }
                                } else if (nextSchema === 'metric_map') {
                                  if (nextField.defaultValue !== undefined) {
                                    const raw = String(nextField.defaultValue).trim();
                                    const num = Number(raw);
                                    if (raw !== '' && Number.isFinite(num)) {
                                      nextField.defaultValue = num;
                                    } else {
                                      delete nextField.defaultValue;
                                    }
                                  }
                                }
                                return nextField;
                              });
                        updateModule(idx, { schema: nextSchema, fields: cleanedFields });
                      }}
                      className="df-input h-8 px-2 text-xs"
                    >
                      {Object.entries(SCHEMA_META).map(([k, info]) => (
                        <option key={k} value={k}>{info.label}</option>
                      ))}
                    </select>
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>最大条目保护上限</span>
                    <input
                      type="number"
                      min={1}
                      max={200}
                      value={mod.maxEntries ?? ''}
                      onChange={(e) =>
                        updateModule(idx, { maxEntries: e.target.value ? Number(e.target.value) : undefined })
                      }
                      placeholder="默认 40"
                      className="df-input h-8 px-2.5 text-xs"
                    />
                  </label>
                </div>

                <div className="flex flex-wrap items-center gap-4 text-[11px]">
                  <label className="flex cursor-pointer items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={mod.showInPrompt !== false}
                      onChange={(e) => updateModule(idx, { showInPrompt: e.target.checked })}
                    />
                    <span>激活时注入 Pass 2 / Pass 3 上下文</span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={mod.showInSidebar !== false}
                      onChange={(e) => updateModule(idx, { showInSidebar: e.target.checked })}
                    />
                    <span>在游玩台侧边状态抽屉显示</span>
                  </label>
                </div>

                {/* 字段白名单（kv_map / metric_map） */}
                {mod.schema !== 'item_list' && (
                  <div className="space-y-2 rounded-xl p-3" style={{ background: 'var(--bg-panel)' }}>
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="text-[11px] font-semibold">字段白名单（fields · 可选）</div>
                        <div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                          填写后严格校验键名、默认值与数值范围；留空则允许场记自由增删扁平键
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          updateModule(idx, {
                            fields: [
                              ...fields,
                              {
                                key: `field_${fields.length + 1}`,
                                label: '新字段',
                                ...(mod.schema === 'metric_map'
                                  ? { min: 0, max: 100, defaultValue: 0 }
                                  : { defaultValue: '' }),
                                chroniclerWrite: 'full',
                              },
                            ],
                          })
                        }
                        className="df-btn h-6 px-2 text-[10.5px]"
                      >
                        <Plus className="h-3 w-3" />
                        <span>加字段</span>
                      </button>
                    </div>
                    {fields.map((f, fIdx) => (
                      <div key={fIdx} className="grid grid-cols-2 gap-1.5 rounded-lg p-2 sm:grid-cols-12" style={{ background: 'var(--bg-elevated)' }}>
                        <input
                          value={f.key}
                          onChange={(e) => updateField(fIdx, { key: e.target.value.replace(/\s+/g, '_') })}
                          placeholder="字段 key"
                          className="df-input h-7 px-2 font-mono text-[10.5px] sm:col-span-2"
                        />
                        <input
                          value={f.label}
                          onChange={(e) => updateField(fIdx, { label: e.target.value })}
                          placeholder="中文名"
                          className="df-input h-7 px-2 text-[10.5px] sm:col-span-2"
                        />
                        {mod.schema === 'metric_map' ? (
                          <>
                            <input
                              type="number"
                              value={f.min ?? ''}
                              onChange={(e) =>
                                updateField(fIdx, { min: e.target.value !== '' ? Number(e.target.value) : undefined })
                              }
                              placeholder="min"
                              className="df-input h-7 px-1.5 text-[10.5px] sm:col-span-1"
                            />
                            <input
                              type="number"
                              value={f.max ?? ''}
                              onChange={(e) =>
                                updateField(fIdx, { max: e.target.value !== '' ? Number(e.target.value) : undefined })
                              }
                              placeholder="max"
                              className="df-input h-7 px-1.5 text-[10.5px] sm:col-span-1"
                            />
                            <input
                              type="number"
                              value={f.defaultValue ?? ''}
                              onChange={(e) =>
                                updateField(fIdx, {
                                  defaultValue: e.target.value !== '' ? Number(e.target.value) : undefined,
                                })
                              }
                              placeholder="默认值"
                              className="df-input h-7 px-1.5 text-[10.5px] sm:col-span-2"
                            />
                          </>
                        ) : (
                          <input
                            value={f.defaultValue !== undefined ? String(f.defaultValue) : ''}
                            onChange={(e) => updateField(fIdx, { defaultValue: e.target.value })}
                            placeholder="默认文本值（可选）"
                            className="df-input h-7 px-2 text-[10.5px] sm:col-span-4"
                          />
                        )}
                        <select
                          value={f.chroniclerWrite || 'full'}
                          onChange={(e) =>
                            updateField(fIdx, {
                              chroniclerWrite: e.target.value as CustomModuleFieldDef['chroniclerWrite'],
                            })
                          }
                          className="df-input h-7 px-1 text-[10.5px] sm:col-span-3"
                        >
                          <option value="full">场记自由读写</option>
                          {mod.schema === 'metric_map' && <option value="increase_only">仅增不减</option>}
                          <option value="readonly">只读(仅人工/系统)</option>
                        </select>
                        <button
                          type="button"
                          onClick={() => {
                            const next = fields.filter((_, i) => i !== fIdx);
                            updateModule(idx, { fields: next.length ? next : undefined });
                          }}
                          className="df-btn-ghost h-7 w-7 justify-self-end p-0 sm:col-span-1"
                          style={{ color: 'var(--accent-danger)' }}
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {/* 场记规则与主笔叙事引导 */}
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <label className="flex flex-col gap-1">
                    <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                      Pass 3 场记更新规则（chroniclerRule · 必填）
                    </span>
                    <textarea
                      rows={3}
                      value={mod.chroniclerRule}
                      onChange={(e) => updateModule(idx, { chroniclerRule: e.target.value })}
                      placeholder="指导后台场记何时发出 MODULE_UPDATED 事件…"
                      className="df-input w-full p-2 text-[11px] leading-relaxed"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                      Pass 2 主笔叙事引导（writerRule · 可选，仅入 L2 热区）
                    </span>
                    <textarea
                      rows={3}
                      value={mod.writerRule || ''}
                      onChange={(e) => updateModule(idx, { writerRule: e.target.value || undefined })}
                      placeholder="描述该模块状态如何影响画面演出与人物反应（严禁让主笔输出状态标签）…"
                      className="df-input w-full p-2 text-[11px] leading-relaxed"
                    />
                  </label>
                </div>

                {/* activeWhen 条件门控 */}
                <ConditionSpecEditor
                  label="模块激活条件（activeWhen）"
                  description="满足时才进入 Pass 2 与 Pass 3 上下文，不满足时 0 字休眠（如仅在某副本大区激活）。"
                  value={mod.activeWhen}
                  onChange={(nextCond) => updateModule(idx, { activeWhen: nextCond })}
                  meta={meta}
                />
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};
