import React, { useId, useState } from 'react';
import { ChevronDown, ChevronRight, Plus, Trash2, Zap } from 'lucide-react';
import type {
  StateEffect,
  WorldEntityKind,
  WorldEntityStatus,
  WorldPackMeta,
} from '../../shared/types.js';

interface Props {
  value?: StateEffect[];
  onChange: (next: StateEffect[] | undefined) => void;
  meta: WorldPackMeta;
  characterNames?: string[];
}

const EFFECT_KIND_OPTIONS: Array<{ value: StateEffect['kind']; label: string }> = [
  { value: 'meter', label: '数值变化' },
  { value: 'module', label: '数据面板变化' },
  { value: 'phase', label: '阶段切换' },
  { value: 'world_entity', label: '物品 / 场所变化' },
  { value: 'bucket', label: '账本记录' },
];

type ModuleOp = 'set' | 'delta' | 'upsert' | 'remove';

const MODULE_OP_LABELS: Record<ModuleOp, string> = {
  set: '设为',
  delta: '增减',
  upsert: '新增 / 更新条目',
  remove: '移除',
};

function getAllowedModuleOps(schema?: string): ModuleOp[] {
  if (schema === 'kv_map') return ['set', 'remove'];
  if (schema === 'metric_map') return ['delta', 'set', 'remove'];
  if (schema === 'item_list') return ['upsert', 'remove'];
  return ['set', 'delta', 'upsert', 'remove'];
}

function rebuildModuleEffect(
  meta: WorldPackMeta,
  moduleId: string,
  preferredOp?: ModuleOp,
  prevKey = '',
): Extract<StateEffect, { kind: 'module' }> {
  const mod = (meta.customModules || []).find((m) => m.id === moduleId);
  const validOps = getAllowedModuleOps(mod?.schema);
  const op: ModuleOp = preferredOp && validOps.includes(preferredOp) ? preferredOp : validOps[0];
  const key =
    mod && mod.schema !== 'item_list' && mod.fields?.length
      ? mod.fields.some((f) => f.key === prevKey)
        ? prevKey
        : mod.fields[0].key
      : prevKey;
  if (op === 'remove') {
    return { kind: 'module', moduleId, op: 'remove', key };
  }
  if (op === 'delta') {
    return { kind: 'module', moduleId, op: 'delta', key, delta: 1 };
  }
  if (op === 'upsert') {
    return { kind: 'module', moduleId, op: 'upsert', key, countDelta: 1 };
  }
  return {
    kind: 'module',
    moduleId,
    op: 'set',
    key,
    value: mod?.schema === 'metric_map' ? 0 : '',
  };
}

function createDefaultEffect(kind: StateEffect['kind'], meta: WorldPackMeta): StateEffect {
  switch (kind) {
    case 'meter':
      return {
        kind: 'meter',
        scope: 'protagonist',
        meterKey: meta.meters?.[0]?.key || '',
        op: 'delta',
        value: 10,
      };
    case 'module': {
      const mod = meta.customModules?.[0];
      return rebuildModuleEffect(meta, mod?.id || '');
    }
    case 'phase':
      return { kind: 'phase', phase: Math.min(20, Math.max(1, Object.keys(meta.phaseNames || {}).length || 2)) };
    case 'world_entity':
      return { kind: 'world_entity', entityKind: 'item', name: '', countDelta: 1, owner: meta.protagonistName };
    case 'bucket':
      return { kind: 'bucket', bucketKey: meta.buckets?.[0]?.key || '', entryKey: '', value: '' };
  }
}

export const StateEffectEditor: React.FC<Props> = ({ value, onChange, meta, characterNames = [] }) => {
  const effects = value || [];
  const [expandedExtra, setExpandedExtra] = useState<Record<number, boolean>>({});
  const characterListId = useId();

  const emit = (next: StateEffect[]) => {
    onChange(next.length > 0 ? next : undefined);
  };

  const updateAt = (idx: number, nextEff: StateEffect) => {
    emit(effects.map((e, i) => (i === idx ? nextEff : e)));
  };

  const removeAt = (idx: number) => {
    emit(effects.filter((_, i) => i !== idx));
  };

  return (
    <div
      className="space-y-2 rounded-xl border p-3"
      style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-page)' }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[11px] font-semibold" style={{ color: 'var(--accent-secondary)' }}>
          <Zap className="h-3.5 w-3.5" />
          <span>触发时自动执行的数值 / 状态变更（{effects.length}）</span>
        </div>
        <button
          type="button"
          onClick={() => emit([...effects, createDefaultEffect('meter', meta)])}
          className="df-btn h-6 px-2 text-[10.5px]"
        >
          <Plus className="h-3 w-3" />
          <span>+ 添加结算项</span>
        </button>
      </div>
      <p className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
        触发器首次生效时自动执行一次，不依赖 AI 判断；重新同步场记不会重复扣费或重复写入。
      </p>
      <datalist id={characterListId}>
        {characterNames.map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>

      {effects.length > 0 && (
        <div className="space-y-2">
          {effects.map((eff, idx) => {
            const extraOpen = Boolean(expandedExtra[idx]);
            return (
              <div
                key={idx}
                className="space-y-2 rounded-lg border p-2.5 text-[11px]"
                style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-elevated)' }}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={eff.kind}
                    onChange={(e) => updateAt(idx, createDefaultEffect(e.target.value as StateEffect['kind'], meta))}
                    className="df-input h-7 px-2 text-[11px]"
                  >
                    {EFFECT_KIND_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>{o.label}</option>
                    ))}
                  </select>

                  {eff.kind === 'meter' && (() => {
                    const meterDefs =
                      eff.scope === 'protagonist'
                        ? meta.meters || []
                        : eff.scope === 'character'
                          ? meta.characterMetrics || []
                          : meta.factionMetrics || [];
                    return (
                      <>
                        <select
                          value={eff.scope}
                          onChange={(event) =>
                            updateAt(idx, {
                              ...eff,
                              scope: event.target.value as 'protagonist' | 'character' | 'faction',
                              target: event.target.value === 'protagonist' ? undefined : eff.target,
                              meterKey:
                                event.target.value === 'protagonist'
                                  ? meta.meters?.[0]?.key || eff.meterKey
                                  : event.target.value === 'character'
                                    ? meta.characterMetrics?.[0]?.key || eff.meterKey
                                    : meta.factionMetrics?.[0]?.key || eff.meterKey,
                            })
                          }
                          className="df-input h-7 px-2 text-[11px]"
                        >
                          <option value="protagonist">主角</option>
                          <option value="character">角色</option>
                          <option value="faction">势力</option>
                        </select>
                        {eff.scope !== 'protagonist' && (
                          <input
                            list={characterListId}
                            value={eff.target || ''}
                            onChange={(event) => updateAt(idx, { ...eff, target: event.target.value })}
                            placeholder={eff.scope === 'character' ? '选择人物' : '选择势力'}
                            className="df-input h-7 w-24 px-2 text-[11px]"
                          />
                        )}
                        {meterDefs.length > 0 ? (
                          <select
                            value={eff.meterKey}
                            onChange={(event) => updateAt(idx, { ...eff, meterKey: event.target.value })}
                            className="df-input h-7 w-28 px-2 text-[11px]"
                          >
                            <option value="">选择数值</option>
                            {meterDefs.map((meter) => (
                              <option key={meter.key} value={meter.key}>
                                {meter.label}
                              </option>
                            ))}
                            {eff.meterKey && !meterDefs.some((meter) => meter.key === eff.meterKey) && (
                              <option value={eff.meterKey}>{eff.meterKey}（未定义）</option>
                            )}
                          </select>
                        ) : (
                          <input
                            value={eff.meterKey}
                            onChange={(event) => updateAt(idx, { ...eff, meterKey: event.target.value })}
                            placeholder="数值标识"
                            className="df-input h-7 w-28 px-2 text-[11px]"
                          />
                        )}
                        <select
                          value={eff.op}
                          onChange={(event) => updateAt(idx, { ...eff, op: event.target.value as 'delta' | 'set' })}
                          className="df-input h-7 px-1.5 text-[11px]"
                        >
                          <option value="delta">增减</option>
                          <option value="set">设为</option>
                        </select>
                        <input
                          type="number"
                          value={eff.value}
                          onChange={(event) => updateAt(idx, { ...eff, value: Number(event.target.value) || 0 })}
                          className="df-input h-7 w-20 px-2 text-[11px]"
                        />
                      </>
                    );
                  })()}

                  {eff.kind === 'module' && (() => {
                    const selectedMod = (meta.customModules || []).find((m) => m.id === eff.moduleId);
                    const allowedOps = getAllowedModuleOps(selectedMod?.schema);
                    return (
                      <>
                        <select
                          value={eff.moduleId}
                          onChange={(e) =>
                            updateAt(idx, rebuildModuleEffect(meta, e.target.value, eff.op, eff.key))
                          }
                          className="df-input h-7 px-2 text-[11px]"
                        >
                          <option value="">选择数据面板</option>
                          {(meta.customModules || []).map((m) => (
                            <option key={m.id} value={m.id}>{m.label}</option>
                          ))}
                        </select>
                        <select
                          value={eff.op}
                          onChange={(e) =>
                            updateAt(
                              idx,
                              rebuildModuleEffect(meta, eff.moduleId, e.target.value as ModuleOp, eff.key),
                            )
                          }
                          className="df-input h-7 px-1.5 text-[11px]"
                        >
                          {allowedOps.map((opOpt) => (
                            <option key={opOpt} value={opOpt}>{MODULE_OP_LABELS[opOpt]}</option>
                          ))}
                        </select>
                        {selectedMod?.fields?.length ? (
                          <select
                            value={eff.key}
                            onChange={(event) => updateAt(idx, { ...eff, key: event.target.value })}
                            className="df-input h-7 w-28 px-2 text-[11px]"
                          >
                            <option value="">选择字段</option>
                            {selectedMod.fields.map((field) => (
                              <option key={field.key} value={field.key}>
                                {field.label}
                              </option>
                            ))}
                            {eff.key && !selectedMod.fields.some((field) => field.key === eff.key) && (
                              <option value={eff.key}>{eff.key}（未定义）</option>
                            )}
                          </select>
                        ) : (
                          <input
                            value={eff.key}
                            onChange={(event) => updateAt(idx, { ...eff, key: event.target.value })}
                            placeholder={selectedMod?.schema === 'item_list' ? '条目名称' : '字段名称'}
                            className="df-input h-7 w-28 px-2 text-[11px]"
                          />
                        )}
                        {eff.op === 'delta' ? (
                          <input
                            type="number"
                            value={eff.delta ?? 0}
                            onChange={(e) => updateAt(idx, { ...eff, delta: Number(e.target.value) || 0 })}
                            placeholder="增减值"
                            className="df-input h-7 w-20 px-2 font-mono text-[11px]"
                          />
                        ) : eff.op === 'upsert' ? (
                          <input
                            type="number"
                            value={eff.countDelta ?? ''}
                            onChange={(e) => {
                              const raw = e.target.value.trim();
                              updateAt(idx, { ...eff, countDelta: raw === '' ? undefined : Math.round(Number(raw) || 0) });
                            }}
                            placeholder="数量变化"
                            className="df-input h-7 w-24 px-2 font-mono text-[11px]"
                          />
                        ) : eff.op === 'set' ? (
                          <input
                            type={selectedMod?.schema === 'metric_map' ? 'number' : 'text'}
                            value={eff.value ?? ''}
                            onChange={(e) =>
                              updateAt(idx, {
                                ...eff,
                                value:
                                  selectedMod?.schema === 'metric_map'
                                    ? e.target.value === ''
                                      ? ''
                                      : Number(e.target.value)
                                    : e.target.value,
                              })
                            }
                            placeholder="目标值"
                            className="df-input h-7 w-28 px-2 text-[11px]"
                          />
                        ) : null}
                      </>
                    );
                  })()}

                  {eff.kind === 'phase' && (
                    <>
                      <input
                        type="number"
                        min={1}
                        max={20}
                        value={eff.phase}
                        onChange={(e) => updateAt(idx, { ...eff, phase: Math.max(1, Math.min(20, Math.round(Number(e.target.value) || 1))) })}
                        className="df-input h-7 w-20 px-2 font-mono text-[11px]"
                        placeholder="目标阶段"
                      />
                      <input
                        value={eff.scriptState || ''}
                        onChange={(e) => updateAt(idx, { ...eff, scriptState: e.target.value.trim() || undefined })}
                        placeholder="可选局势状态（仅小说参考轨）"
                        className="df-input h-7 w-44 px-2 text-[11px]"
                      />
                    </>
                  )}

                  {eff.kind === 'world_entity' && (
                    <>
                      <select
                        value={eff.entityKind}
                        onChange={(e) => updateAt(idx, { ...eff, entityKind: e.target.value as WorldEntityKind })}
                        className="df-input h-7 px-1.5 text-[11px]"
                      >
                        <option value="item">道具</option>
                        <option value="place">据点</option>
                        <option value="faction">势力</option>
                        <option value="rule">规则</option>
                      </select>
                      <input
                        value={eff.name}
                        onChange={(e) => updateAt(idx, { ...eff, name: e.target.value })}
                        placeholder="物品 / 场所名称"
                        className="df-input h-7 w-28 px-2 text-[11px]"
                      />
                      <input
                        type="number"
                        value={eff.countDelta ?? ''}
                        onChange={(e) => {
                          const raw = e.target.value.trim();
                          updateAt(idx, { ...eff, countDelta: raw === '' ? undefined : Math.round(Number(raw) || 0) });
                        }}
                        placeholder="数量变化"
                        className="df-input h-7 w-24 px-2 text-[11px]"
                      />
                    </>
                  )}

                  {eff.kind === 'bucket' && (
                    <>
                      {(meta.buckets || []).length > 0 ? (
                        <select
                          value={eff.bucketKey}
                          onChange={(event) => updateAt(idx, { ...eff, bucketKey: event.target.value })}
                          className="df-input h-7 w-28 px-2 text-[11px]"
                        >
                          <option value="">选择账本</option>
                          {(meta.buckets || []).map((bucket) => (
                            <option key={bucket.key} value={bucket.key}>
                              {bucket.label}
                            </option>
                          ))}
                          {eff.bucketKey && !(meta.buckets || []).some((bucket) => bucket.key === eff.bucketKey) && (
                            <option value={eff.bucketKey}>{eff.bucketKey}（未定义）</option>
                          )}
                        </select>
                      ) : (
                        <input
                          value={eff.bucketKey}
                          onChange={(event) => updateAt(idx, { ...eff, bucketKey: event.target.value })}
                          placeholder="账本标识"
                          className="df-input h-7 w-28 px-2 text-[11px]"
                        />
                      )}
                      <input
                        value={eff.entryKey}
                        onChange={(event) => updateAt(idx, { ...eff, entryKey: event.target.value })}
                        placeholder="记录名称"
                        className="df-input h-7 w-24 px-2 text-[11px]"
                      />
                      <input
                        value={eff.value}
                        onChange={(e) => updateAt(idx, { ...eff, value: e.target.value })}
                        placeholder="写入值"
                        className="df-input h-7 w-32 px-2 text-[11px]"
                      />
                    </>
                  )}

                  <div className="ml-auto flex items-center gap-1">
                    {(eff.kind === 'meter' ||
                      (eff.kind === 'module' && eff.op === 'upsert') ||
                      eff.kind === 'world_entity') && (
                      <button
                        type="button"
                        onClick={() => setExpandedExtra((p) => ({ ...p, [idx]: !p[idx] }))}
                        className="df-btn-ghost h-6 px-1.5 text-[10px]"
                        title="展开/收起可选细节字段"
                      >
                        {extraOpen ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
                        <span>细节</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => removeAt(idx)}
                      className="df-btn-ghost h-6 w-6 p-0"
                      style={{ color: 'var(--accent-danger)' }}
                      title="删除此结算项"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                </div>

                {extraOpen && eff.kind === 'meter' && (
                  <input
                    value={eff.reason || ''}
                    onChange={(e) => updateAt(idx, { ...eff, reason: e.target.value || undefined })}
                    placeholder="变动说明（可选）"
                    className="df-input h-7 w-full px-2 text-[11px]"
                  />
                )}

                {extraOpen && eff.kind === 'module' && eff.op === 'upsert' && (
                  <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-3">
                    <input
                      value={eff.detail || ''}
                      onChange={(e) => updateAt(idx, { ...eff, detail: e.target.value || undefined })}
                      placeholder="条目说明"
                      className="df-input h-7 px-2 text-[11px]"
                    />
                    <input
                      value={eff.tag || ''}
                      onChange={(e) => updateAt(idx, { ...eff, tag: e.target.value || undefined })}
                      placeholder="标签"
                      className="df-input h-7 px-2 text-[11px]"
                    />
                    <input
                      type="number"
                      value={eff.count ?? ''}
                      onChange={(e) => {
                        const raw = e.target.value.trim();
                        updateAt(idx, { ...eff, count: raw === '' ? undefined : Math.round(Number(raw) || 0) });
                      }}
                      placeholder="绝对数量（可选）"
                      className="df-input h-7 px-2 font-mono text-[11px]"
                    />
                  </div>
                )}

                {extraOpen && eff.kind === 'world_entity' && (
                  <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                    <select
                      value={eff.status || ''}
                      onChange={(e) =>
                        updateAt(idx, {
                          ...eff,
                          status: (e.target.value || undefined) as WorldEntityStatus | undefined,
                        })
                      }
                      className="df-input h-7 px-1.5 text-[11px]"
                    >
                      <option value="">状态（默认）</option>
                      <option value="active">生效中</option>
                      <option value="consumed">已消耗</option>
                      <option value="lost">已遗失</option>
                      <option value="sealed">封印中</option>
                      <option value="destroyed">已覆灭</option>
                      <option value="archived">已归档</option>
                    </select>
                    <input
                      value={eff.owner || ''}
                      onChange={(e) => updateAt(idx, { ...eff, owner: e.target.value.trim() || undefined })}
                      placeholder="归属人物"
                      className="df-input h-7 px-2 text-[11px]"
                    />
                    <input
                      value={eff.region || ''}
                      onChange={(e) => updateAt(idx, { ...eff, region: e.target.value.trim() || undefined })}
                      placeholder="所属大区"
                      className="df-input h-7 px-2 text-[11px]"
                    />
                    <input
                      value={eff.summary || ''}
                      onChange={(e) => updateAt(idx, { ...eff, summary: e.target.value || undefined })}
                      placeholder="一句话简介"
                      className="df-input h-7 px-2 text-[11px]"
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
