import React, { useMemo, useState } from 'react';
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
  kv_map: { label: '文字记录表', hint: '适合巡查表、炼丹炉状态、局势备忘等文字记录' },
  metric_map: { label: '多项数值组', hint: '适合技能熟练度、法术位、属性熟练条等数值' },
  item_list: { label: '自由条目清单', hint: '适合纪念清单、任务日志或特殊背包' },
};

export const CustomModulesEditor: React.FC<Props> = ({ meta, onChange }) => {
  const modules = meta.customModules || [];
  const [advancedModuleIndices, setAdvancedModuleIndices] = useState<Set<number>>(() => new Set());

  const alwaysOnCount = useMemo(
    () => modules.filter((m) => !hasAnyCondition(m.activeWhen) && m.showInPrompt !== false).length,
    [modules],
  );

  const updateModule = (idx: number, patch: Partial<CustomModuleDef>) => {
    const list = [...modules];
    list[idx] = { ...list[idx], ...patch };
    onChange({ ...meta, customModules: list });
  };

  const addModule = (schema: CustomModuleSchemaKind, label?: string) => {
    const id = `mod_${Date.now().toString(36).slice(-4)}_${modules.length + 1}`;
    const fresh: CustomModuleDef = {
      id,
      label:
        label ||
        (schema === 'metric_map'
          ? '新数值面板'
          : schema === 'item_list'
            ? '新条目清单'
            : '新文字记录表'),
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
          ? '当剧情导致对应数值变化时，由后台自动记录增减或设值。'
          : schema === 'item_list'
            ? '当重要条目新增或移除时，由后台自动维护清单。'
            : '当对应状态发生实质变化时，由后台自动更新记录。',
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
            <span>进阶 · 自定义数据面板（{modules.length}）</span>
          </div>
          <p className="mt-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
            文字记录表、多项数值组或自由条目清单；只在满足激活条件时进入上下文。
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <button type="button" onClick={() => addModule('kv_map')} className="df-btn h-7 px-2.5 text-[11px]">
            <Plus className="h-3 w-3" />
            <span>+ 文字记录表</span>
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
            当前有 {alwaysOnCount} 个始终启用的数据面板（建议不超过 4 个）；副本或场景专属面板可设置激活条件，避免长期占用上下文。
          </span>
        </div>
      )}

      {modules.length === 0 ? (
        <div className="df-surface space-y-3 p-4 text-center text-[11.5px]" style={{ color: 'var(--text-muted)' }}>
          <div>尚未创建自定义数据面板。可从零开始，也可使用下面的通用模板。</div>
          <div className="flex flex-wrap justify-center gap-2">
            <button type="button" onClick={() => addModule('kv_map', '约会纪念册')} className="df-btn h-7 px-2.5 text-[11px]">
              约会纪念册
            </button>
            <button type="button" onClick={() => addModule('metric_map', '技能熟练度')} className="df-btn h-7 px-2.5 text-[11px]">
              技能熟练度
            </button>
            <button type="button" onClick={() => addModule('kv_map', '局势备忘表')} className="df-btn h-7 px-2.5 text-[11px]">
              局势备忘表
            </button>
          </div>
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
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() =>
                        setAdvancedModuleIndices((prev) => {
                          const next = new Set(prev);
                          if (next.has(idx)) next.delete(idx);
                          else next.add(idx);
                          return next;
                        })
                      }
                      className="df-btn-ghost h-7 px-2 text-[11px]"
                    >
                      {advancedModuleIndices.has(idx) ? '收起标识' : '高级标识'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAdvancedModuleIndices((prev) => {
                          const next = new Set<number>();
                          for (const i of prev) {
                            if (i < idx) next.add(i);
                            else if (i > idx) next.add(i - 1);
                          }
                          return next;
                        });
                        onChange({ ...meta, customModules: modules.filter((_, i) => i !== idx) });
                      }}
                      className="df-btn-ghost h-7 px-2 text-[11px]"
                      style={{ color: 'var(--accent-danger)' }}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>删除模块</span>
                    </button>
                  </div>
                </div>

                {/* 基础属性 */}
                <div className={`grid grid-cols-1 gap-2.5 ${advancedModuleIndices.has(idx) ? 'sm:grid-cols-4' : 'sm:grid-cols-3'}`}>
                  {advancedModuleIndices.has(idx) && (
                    <label className="flex flex-col gap-1">
                      <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>高级标识（自动生成）</span>
                      <input
                        value={mod.id}
                        onChange={(e) => updateModule(idx, { id: e.target.value.replace(/[^a-zA-Z0-9_-]/g, '_') })}
                        className="df-input h-8 px-2.5 font-mono text-xs"
                      />
                    </label>
                  )}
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
                    <span>激活时展示给 AI，并由后台自动记录</span>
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
                        <div className="text-[11px] font-semibold">字段设置（可选）</div>
                        <div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                          填写后限定可记录字段、默认值与数值范围；留空则由后台按需记录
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
                        {advancedModuleIndices.has(idx) && (
                          <input
                            value={f.key}
                            onChange={(e) => updateField(fIdx, { key: e.target.value.replace(/\s+/g, '_') })}
                            placeholder="字段标识"
                            className="df-input h-7 px-2 font-mono text-[10.5px] sm:col-span-2"
                          />
                        )}
                        <input
                          value={f.label}
                          onChange={(e) => updateField(fIdx, { label: e.target.value })}
                          placeholder="字段名称"
                          className={`df-input h-7 px-2 text-[10.5px] ${advancedModuleIndices.has(idx) ? 'sm:col-span-2' : 'sm:col-span-3'}`}
                        />
                        {mod.schema === 'metric_map' ? (
                          <>
                            <input
                              type="number"
                              value={f.min ?? ''}
                              onChange={(e) =>
                                updateField(fIdx, { min: e.target.value !== '' ? Number(e.target.value) : undefined })
                              }
                              placeholder="下限"
                              className="df-input h-7 px-1.5 text-[10.5px] sm:col-span-1"
                            />
                            <input
                              type="number"
                              value={f.max ?? ''}
                              onChange={(e) =>
                                updateField(fIdx, { max: e.target.value !== '' ? Number(e.target.value) : undefined })
                              }
                              placeholder="上限"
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
                          <option value="full">后台自动读写</option>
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
                      后台自动记录规则（必填）
                    </span>
                    <textarea
                      rows={3}
                      value={mod.chroniclerRule}
                      onChange={(e) => updateModule(idx, { chroniclerRule: e.target.value })}
                      placeholder="用白话说明什么时候会变化，例如：角色受伤或消耗时扣减，休整后恢复。"
                      className="df-input w-full p-2 text-[11px] leading-relaxed"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                      写正文时的叙事引导（可选）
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
                  label="面板激活条件（可选）"
                  description="满足条件时才展示给 AI 并由后台记录；不满足时自动休眠，例如仅在某个副本大区启用。"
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
