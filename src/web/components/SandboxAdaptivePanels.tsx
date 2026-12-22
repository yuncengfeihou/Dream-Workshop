import React, { useMemo, useState } from 'react';
import {
  Archive,
  BookPlus,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Compass,
  Flag,
  Layers,
  Minus,
  Package,
  Pencil,
  Plus,
  Scroll,
  ShieldAlert,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  makeWorldEntityKey,
  resolveMeterDefault,
  resolveModuleFieldDefault,
  resolveWorldCapabilities,
} from '../../shared/world-capabilities.js';
import type {
  CustomMeterDef,
  CustomModuleDef,
  DirectiveEvaluationDetail,
  DomainEventPayload,
  LiveWorldState,
  StoryDirective,
  WorldEntityKind,
  WorldEntityLiveState,
  WorldEntityStatus,
  WorldPackMeta,
} from '../../shared/types.js';
import type { PromoteEntityTarget } from './PromoteEntityModal.js';
import { DfSelect } from './DfSelect.js';
import {
  DIRECTIVE_KIND_LABELS,
  DIRECTIVE_STATUS_LABELS,
  WORLD_ENTITY_KIND_LABELS,
  WORLD_ENTITY_STATUS_LABELS,
} from '../domainLabels.js';

interface Props {
  worldPackMeta: WorldPackMeta;
  state: LiveWorldState;
  currentRegion?: string;
  directiveEvaluations?: DirectiveEvaluationDetail[];
  activeModuleIds?: string[];
  staticWorldEntityKeys: Set<string>;
  onApplyStateEvents?: (events: DomainEventPayload[]) => Promise<void>;
  onOpenPromote: (target: PromoteEntityTarget) => void;
}

const WORLD_ENTITY_KIND_META: Record<
  WorldEntityKind,
  { label: string; short: string; icon: React.ComponentType<{ className?: string }> }
> = {
  place: { label: WORLD_ENTITY_KIND_LABELS.place, short: WORLD_ENTITY_KIND_LABELS.place, icon: Compass },
  faction: { label: WORLD_ENTITY_KIND_LABELS.faction, short: WORLD_ENTITY_KIND_LABELS.faction, icon: Flag },
  item: { label: WORLD_ENTITY_KIND_LABELS.item, short: WORLD_ENTITY_KIND_LABELS.item, icon: Package },
  rule: { label: WORLD_ENTITY_KIND_LABELS.rule, short: WORLD_ENTITY_KIND_LABELS.rule, icon: Scroll },
};

const STATUS_BADGE: Record<WorldEntityStatus, { label: string; color: string; bg: string }> = {
  active: { label: WORLD_ENTITY_STATUS_LABELS.active, color: 'var(--accent-secondary)', bg: 'var(--accent-secondary-soft)' },
  sealed: { label: WORLD_ENTITY_STATUS_LABELS.sealed, color: 'var(--accent-primary)', bg: 'var(--accent-primary-soft)' },
  lost: { label: WORLD_ENTITY_STATUS_LABELS.lost, color: 'var(--text-muted)', bg: 'var(--bg-app)' },
  consumed: { label: WORLD_ENTITY_STATUS_LABELS.consumed, color: 'var(--text-muted)', bg: 'var(--bg-app)' },
  archived: { label: WORLD_ENTITY_STATUS_LABELS.archived, color: 'var(--text-muted)', bg: 'var(--bg-app)' },
  destroyed: { label: WORLD_ENTITY_STATUS_LABELS.destroyed, color: 'var(--accent-danger)', bg: 'var(--accent-danger-soft)' },
};

const WORLD_ENTITY_STATUS_OPTIONS = (Object.keys(STATUS_BADGE) as WorldEntityStatus[]).map((value) => ({
  value,
  label: STATUS_BADGE[value].label,
}));

const DIRECTIVE_STATUS_STYLE: Record<
  DirectiveEvaluationDetail['status'],
  { label: string; color: string; bg: string }
> = {
  active: { label: DIRECTIVE_STATUS_LABELS.active, color: 'var(--accent-secondary)', bg: 'var(--accent-secondary-soft)' },
  fired_once: { label: DIRECTIVE_STATUS_LABELS.fired_once, color: 'var(--accent-primary)', bg: 'var(--accent-primary-soft)' },
  resolved: { label: DIRECTIVE_STATUS_LABELS.resolved, color: 'var(--text-muted)', bg: 'var(--bg-app)' },
  blocked_exclusive: { label: DIRECTIVE_STATUS_LABELS.blocked_exclusive, color: 'var(--text-muted)', bg: 'var(--bg-app)' },
  unmet: { label: DIRECTIVE_STATUS_LABELS.unmet, color: 'var(--text-secondary)', bg: 'var(--bg-panel)' },
};

function meterColor(color?: CustomMeterDef['color']): string {
  switch (color) {
    case 'jade':
      return 'var(--accent-secondary)';
    case 'crimson':
      return 'var(--accent-danger)';
    case 'neutral':
      return 'var(--text-main)';
    default:
      return 'var(--accent-primary)';
  }
}

function clampMetric(val: number, min?: number, max?: number): number {
  let out = val;
  if (min !== undefined) out = Math.max(min, out);
  if (max !== undefined) out = Math.min(max, out);
  return out;
}

export const SandboxAdaptivePanels: React.FC<Props> = ({
  worldPackMeta,
  state,
  currentRegion,
  directiveEvaluations,
  activeModuleIds,
  staticWorldEntityKeys,
  onApplyStateEvents,
  onOpenPromote,
}) => {
  const caps = useMemo(() => resolveWorldCapabilities(worldPackMeta), [worldPackMeta]);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // World entities filter & quick-add / inline edit
  const [kindFilter, setKindFilter] = useState<'all' | WorldEntityKind>('all');
  const [addingEntity, setAddingEntity] = useState(false);
  const [newEntKind, setNewEntKind] = useState<WorldEntityKind>(
    () => (['place', 'faction', 'item', 'rule'] as WorldEntityKind[]).find((k) => caps.worldEntityKinds.has(k)) || 'item',
  );
  const [newEntName, setNewEntName] = useState('');
  const [newEntSummary, setNewEntSummary] = useState('');
  const [newEntDetail, setNewEntDetail] = useState('');
  const [newEntOwner, setNewEntOwner] = useState('');
  const [editingEntityKey, setEditingEntityKey] = useState<string | null>(null);
  const [editEntDraft, setEditEntDraft] = useState<{
    status: WorldEntityStatus;
    summary: string;
    count: string;
    owner: string;
    region: string;
  } | null>(null);

  // Custom modules expansion & quick add / edit
  const [expandedDormantMods, setExpandedDormantMods] = useState<Record<string, boolean>>({});
  const [addingModEntryId, setAddingModEntryId] = useState<string | null>(null);
  const [modNewKey, setModNewKey] = useState('');
  const [modNewVal, setModNewVal] = useState('');
  const [modNewCount, setModNewCount] = useState('1');
  const [editingKvCell, setEditingKvCell] = useState<{ moduleId: string; key: string; value: string } | null>(null);

  // Directives unmet collapse
  const [showUnmetDirectives, setShowUnmetDirectives] = useState(false);

  const runEvents = async (key: string, events: DomainEventPayload[]) => {
    if (!onApplyStateEvents || busyKey) return;
    setBusyKey(key);
    try {
      await onApplyStateEvents(events);
    } finally {
      setBusyKey(null);
    }
  };

  // ==================== 1. 动态世界实体列表 ====================
  const allWorldEntities = useMemo(() => {
    const list = Object.values(state.worldEntities || {});
    return list.sort((a, b) => {
      const aActive = a.status === 'active' ? 0 : 1;
      const bActive = b.status === 'active' ? 0 : 1;
      if (aActive !== bActive) return aActive - bActive;
      return a.name.localeCompare(b.name, 'zh-CN');
    });
  }, [state.worldEntities]);

  const availableKinds = useMemo(() => {
    const out: WorldEntityKind[] = [];
    for (const k of ['place', 'faction', 'item', 'rule'] as WorldEntityKind[]) {
      if (caps.worldEntityKinds.has(k) || allWorldEntities.some((e) => e.kind === k)) {
        out.push(k);
      }
    }
    return out;
  }, [caps.worldEntityKinds, allWorldEntities]);

  const showWorldEntitiesSection =
    (caps.worldEntitiesEnabled && caps.worldEntityKinds.size > 0) || allWorldEntities.length > 0;

  const visibleWorldEntities = useMemo(
    () => (kindFilter === 'all' ? allWorldEntities : allWorldEntities.filter((e) => e.kind === kindFilter)),
    [allWorldEntities, kindFilter],
  );

  // ==================== 2. 自定义模块 ====================
  const sidebarModules = useMemo(
    () => (worldPackMeta.customModules || []).filter((m) => m.showInSidebar !== false),
    [worldPackMeta.customModules],
  );
  const activeModSet = useMemo(() => {
    if (activeModuleIds) return new Set(activeModuleIds);
    return new Set(sidebarModules.map((m) => m.id));
  }, [activeModuleIds, sidebarModules]);

  // ==================== 3. 剧情指令 ====================
  const directives = worldPackMeta.storyDirectives || [];
  const evalById = useMemo(() => {
    const map = new Map<string, DirectiveEvaluationDetail>();
    for (const ev of directiveEvaluations || []) map.set(ev.id, ev);
    return map;
  }, [directiveEvaluations]);

  const showDirectivesSection = caps.directives && directives.length > 0;

  const groupedDirectives = useMemo(() => {
    const primary: Array<{ dir: StoryDirective; ev: DirectiveEvaluationDetail }> = [];
    const secondary: Array<{ dir: StoryDirective; ev: DirectiveEvaluationDetail }> = [];
    for (const dir of directives) {
      const stateEntry = state.directiveStates?.[dir.id];
      const fallbackStatus: DirectiveEvaluationDetail['status'] =
        stateEntry?.status === 'resolved'
          ? 'resolved'
          : stateEntry?.status === 'fired'
            ? dir.lifecycle === 'once'
              ? 'fired_once'
              : 'active'
            : 'unmet';
      const ev: DirectiveEvaluationDetail = evalById.get(dir.id) || {
        id: dir.id,
        title: dir.title,
        kind: dir.kind,
        lifecycle: dir.lifecycle,
        status: fallbackStatus,
      };
      if (ev.status === 'active' || ev.status === 'fired_once' || ev.status === 'resolved') {
        primary.push({ dir, ev });
      } else {
        secondary.push({ dir, ev });
      }
    }
    return { primary, secondary };
  }, [directives, evalById, state.directiveStates]);

  const handleQuickAddEntity = async () => {
    const cleanName = newEntName.trim();
    if (!cleanName) return;
    await runEvents('add_entity', [
      {
        type: 'WORLD_ENTITY_UPSERTED',
        name: cleanName,
        kind: newEntKind,
        status: 'active',
        region: newEntKind === 'item' ? undefined : currentRegion || state.world.region || undefined,
        owner: newEntKind === 'item' ? newEntOwner.trim() || state.protagonist.name : newEntOwner.trim() || undefined,
        count: newEntKind === 'item' ? 1 : undefined,
        summary: newEntSummary.trim() || cleanName,
        detail: newEntDetail.trim() || undefined,
      },
    ]);
    setNewEntName('');
    setNewEntSummary('');
    setNewEntDetail('');
    setNewEntOwner('');
    setAddingEntity(false);
  };

  const renderFactionMetrics = (ent: WorldEntityLiveState) => {
    const defs = worldPackMeta.factionMetrics || [];
    if (ent.kind !== 'faction' || !caps.factionMetrics || defs.length === 0) return null;
    return (
      <div className="mt-2 space-y-1.5 border-t pt-2" style={{ borderColor: 'var(--border-subtle)' }}>
        {defs.map((m) => {
          const cur = ent.metrics?.[m.key] ?? resolveMeterDefault(m);
          const pct =
            m.max !== undefined && m.max > (m.min ?? 0)
              ? Math.max(0, Math.min(100, ((cur - (m.min ?? 0)) / (m.max - (m.min ?? 0))) * 100))
              : null;
          const col = meterColor(m.color);
          const step = m.max !== undefined && m.max - (m.min ?? 0) >= 50 ? 5 : 1;
          const opKey = `fm:${ent.key}:${m.key}`;
          return (
            <div key={m.key} className="space-y-0.5">
              <div className="flex items-center justify-between gap-2 text-[10.5px]">
                <span style={{ color: 'var(--text-muted)' }}>{m.label}</span>
                <div className="flex items-center gap-1">
                  {onApplyStateEvents && (
                    <button
                      type="button"
                      disabled={busyKey === opKey}
                      onClick={() =>
                        void runEvents(opKey, [
                          {
                            type: 'METER_CHANGED',
                            scope: 'faction',
                            target: ent.name,
                            meterKey: m.key,
                            delta: 0,
                            setValue: clampMetric(cur - step, m.min, m.max),
                            reason: '沙盘手动微调',
                          },
                        ])
                      }
                      className="df-btn-ghost h-4.5 w-4.5 p-0"
                      title={`-${step}`}
                    >
                      <Minus className="h-2.5 w-2.5" />
                    </button>
                  )}
                  <span className="df-tabular min-w-[2.5rem] text-center font-semibold" style={{ color: col }}>
                    {cur}
                    {m.unit || ''}
                  </span>
                  {onApplyStateEvents && (
                    <button
                      type="button"
                      disabled={busyKey === opKey}
                      onClick={() =>
                        void runEvents(opKey, [
                          {
                            type: 'METER_CHANGED',
                            scope: 'faction',
                            target: ent.name,
                            meterKey: m.key,
                            delta: 0,
                            setValue: clampMetric(cur + step, m.min, m.max),
                            reason: '沙盘手动微调',
                          },
                        ])
                      }
                      className="df-btn-ghost h-4.5 w-4.5 p-0"
                      title={`+${step}`}
                    >
                      <Plus className="h-2.5 w-2.5" />
                    </button>
                  )}
                </div>
              </div>
              {pct !== null && (
                <div className="h-1 w-full overflow-hidden rounded-full" style={{ background: 'var(--bg-app)' }}>
                  <div className="h-full rounded-full transition-all" style={{ width: `${pct}%`, background: col }} />
                </div>
              )}
            </div>
          );
        })}
      </div>
    );
  };

  const renderCustomModule = (mod: CustomModuleDef) => {
    const isActive = activeModSet.has(mod.id);
    const expanded = isActive || Boolean(expandedDormantMods[mod.id]);
    const live = (state.modules || {})[mod.id];

    return (
      <section key={mod.id} data-custom-module-id={mod.id}>
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() =>
              !isActive &&
              setExpandedDormantMods((prev) => ({ ...prev, [mod.id]: !prev[mod.id] }))
            }
            className="flex min-w-0 items-center gap-1.5 text-[11px] font-semibold"
            style={{ color: isActive ? 'var(--text-muted)' : 'var(--text-muted)', opacity: isActive ? 1 : 0.72 }}
          >
            {!isActive &&
              (expanded ? <ChevronDown className="h-3 w-3 shrink-0" /> : <ChevronRight className="h-3 w-3 shrink-0" />)}
            <Layers className="h-3.5 w-3.5 shrink-0" style={{ color: isActive ? 'var(--accent-primary)' : 'var(--text-muted)' }} />
            <span className="truncate">{mod.label}</span>
            <span
              className="rounded px-1.5 py-0.5 text-[11px] font-medium"
              style={{
                background: isActive ? 'var(--accent-secondary-soft)' : 'var(--bg-elevated)',
                color: isActive ? 'var(--accent-secondary)' : 'var(--text-muted)',
              }}
            >
              {isActive ? '生效中' : '未开启'}
            </span>
          </button>

          {expanded && onApplyStateEvents && (mod.schema === 'item_list' || !mod.fields?.length) && (
            <button
              type="button"
              onClick={() => {
                setAddingModEntryId(addingModEntryId === mod.id ? null : mod.id);
                setModNewKey('');
                setModNewVal('');
                setModNewCount('1');
              }}
              className="df-btn-ghost h-6 gap-0.5 px-1.5 text-[10px]"
              style={{ color: 'var(--accent-primary)' }}
            >
              <Plus className="h-3 w-3" />
              <span>新增</span>
            </button>
          )}
        </div>

        {!expanded && (
          <div className="df-surface px-3 py-1.5 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
            当前模块未开启，不会加入模型上下文（点击标题可展开查看或预修改）
          </div>
        )}

        {expanded && (
          <div className="space-y-1.5">
            {addingModEntryId === mod.id && onApplyStateEvents && (
              <div className="df-surface space-y-1.5 p-2.5 text-[11px]" style={{ borderColor: 'var(--border-strong)' }}>
                <div className="flex gap-1.5">
                  <input
                    value={modNewKey}
                    onChange={(e) => setModNewKey(e.target.value)}
                    placeholder={mod.schema === 'item_list' ? '条目名称' : '字段名'}
                    className="df-input h-7 flex-1 px-2 text-[11px]"
                  />
                  {mod.schema === 'item_list' && (
                    <input
                      type="number"
                      min={1}
                      value={modNewCount}
                      onChange={(e) => setModNewCount(e.target.value)}
                      className="df-input h-7 w-14 px-1.5 text-[11px]"
                      title="数量"
                    />
                  )}
                </div>
                <input
                  type={mod.schema === 'metric_map' ? 'number' : 'text'}
                  value={modNewVal}
                  onChange={(e) => setModNewVal(e.target.value)}
                  placeholder={
                    mod.schema === 'metric_map' ? '初始数值' : mod.schema === 'item_list' ? '条目详情说明' : '字段值'
                  }
                  className="df-input h-7 w-full px-2 text-[11px]"
                />
                <div className="flex justify-end gap-1.5">
                  <button type="button" onClick={() => setAddingModEntryId(null)} className="df-btn-ghost h-6 px-2 text-[10px]">
                    取消
                  </button>
                  <button
                    type="button"
                    disabled={!modNewKey.trim() || busyKey === `mod_add:${mod.id}`}
                    onClick={async () => {
                      const cleanKey = modNewKey.trim();
                      if (!cleanKey) return;
                      const ev: DomainEventPayload =
                        mod.schema === 'item_list'
                          ? {
                              type: 'MODULE_UPDATED',
                              moduleId: mod.id,
                              op: 'upsert',
                              key: cleanKey,
                              detail: modNewVal.trim() || cleanKey,
                              count: Number.isFinite(Number(modNewCount)) ? Math.max(1, Math.round(Number(modNewCount))) : 1,
                            }
                          : mod.schema === 'metric_map'
                            ? {
                                type: 'MODULE_UPDATED',
                                moduleId: mod.id,
                                op: 'set',
                                key: cleanKey,
                                value: Number.isFinite(Number(modNewVal)) ? Number(modNewVal) : 0,
                              }
                            : {
                                type: 'MODULE_UPDATED',
                                moduleId: mod.id,
                                op: 'set',
                                key: cleanKey,
                                value: modNewVal.trim(),
                              };
                      await runEvents(`mod_add:${mod.id}`, [ev]);
                      setAddingModEntryId(null);
                    }}
                    className="df-btn-primary h-6 px-2.5 text-[10px]"
                  >
                    确认写入
                  </button>
                </div>
              </div>
            )}

            {/* metric_map 渲染与微调 */}
            {mod.schema === 'metric_map' && (() => {
              const liveValues = live?.kind === 'metric_map' ? live.values : {};
              const keys = mod.fields?.length
                ? mod.fields.map((f) => f.key)
                : Object.keys(liveValues);
              if (keys.length === 0) {
                return (
                  <div className="df-surface px-3 py-2 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                    暂无数值记录
                  </div>
                );
              }
              return keys.map((k) => {
                const fDef = mod.fields?.find((f) => f.key === k);
                const cur =
                  liveValues[k] !== undefined
                    ? liveValues[k]
                    : Number(resolveModuleFieldDefault(fDef, 'metric_map'));
                const pct =
                  fDef?.max !== undefined && fDef.max > (fDef.min ?? 0)
                    ? Math.max(0, Math.min(100, ((cur - (fDef.min ?? 0)) / (fDef.max - (fDef.min ?? 0))) * 100))
                    : null;
                const step = fDef?.max !== undefined && fDef.max - (fDef.min ?? 0) >= 50 ? 5 : 1;
                const opKey = `mod_num:${mod.id}:${k}`;
                return (
                  <div key={k} className="df-surface space-y-1 px-3 py-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-medium" title={fDef?.description || k}>
                        {fDef?.label || k}
                      </span>
                      <div className="flex shrink-0 items-center gap-1">
                        {onApplyStateEvents && (
                          <button
                            type="button"
                            disabled={busyKey === opKey}
                            onClick={() =>
                              void runEvents(opKey, [
                                {
                                  type: 'MODULE_UPDATED',
                                  moduleId: mod.id,
                                  op: 'set',
                                  key: k,
                                  value: clampMetric(cur - step, fDef?.min, fDef?.max),
                                  reason: '沙盘手动微调',
                                },
                              ])
                            }
                            className="df-btn-ghost h-5 w-5 p-0"
                            title={`-${step}`}
                          >
                            <Minus className="h-3 w-3" />
                          </button>
                        )}
                        <span className="df-tabular min-w-[2.2rem] text-center font-semibold" style={{ color: 'var(--accent-primary)' }}>
                          {cur}
                        </span>
                        {onApplyStateEvents && (
                          <button
                            type="button"
                            disabled={busyKey === opKey}
                            onClick={() =>
                              void runEvents(opKey, [
                                {
                                  type: 'MODULE_UPDATED',
                                  moduleId: mod.id,
                                  op: 'set',
                                  key: k,
                                  value: clampMetric(cur + step, fDef?.min, fDef?.max),
                                  reason: '沙盘手动微调',
                                },
                              ])
                            }
                            className="df-btn-ghost h-5 w-5 p-0"
                            title={`+${step}`}
                          >
                            <Plus className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                    </div>
                    {pct !== null && (
                      <div className="h-1 w-full overflow-hidden rounded-full" style={{ background: 'var(--bg-app)' }}>
                        <div className="h-full rounded-full transition-all" style={{ width: `${pct}%`, background: 'var(--accent-primary)' }} />
                      </div>
                    )}
                  </div>
                );
              });
            })()}

            {/* kv_map 渲染与微调 */}
            {mod.schema === 'kv_map' && (() => {
              const liveEntries = live?.kind === 'kv_map' ? live.entries : {};
              const keys = mod.fields?.length
                ? Array.from(new Set([...mod.fields.map((f) => f.key), ...Object.keys(liveEntries)]))
                : Object.keys(liveEntries);
              if (keys.length === 0) {
                return (
                  <div className="df-surface px-3 py-2 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                    暂无键值记录
                  </div>
                );
              }
              return keys.map((k) => {
                const fDef = mod.fields?.find((f) => f.key === k);
                const val =
                  liveEntries[k] !== undefined
                    ? liveEntries[k]
                    : String(resolveModuleFieldDefault(fDef, 'kv_map'));
                const isEditing = editingKvCell?.moduleId === mod.id && editingKvCell.key === k;
                const opKey = `mod_kv:${mod.id}:${k}`;
                return (
                  <div key={k} className="df-surface px-3 py-2">
                    <div className="flex items-start justify-between gap-2">
                      <span className="shrink-0 font-medium">{fDef?.label || k}</span>
                      {!isEditing && (
                        <div className="flex min-w-0 items-center gap-1">
                          <span className="truncate text-[11px]" style={{ color: 'var(--text-secondary)' }} title={val}>
                            {val || '（空）'}
                          </span>
                          {onApplyStateEvents && (
                            <button
                              type="button"
                              onClick={() => setEditingKvCell({ moduleId: mod.id, key: k, value: val })}
                              className="df-btn-ghost h-5 w-5 shrink-0 p-0"
                              title="编辑字段值"
                            >
                              <Pencil className="h-2.5 w-2.5" />
                            </button>
                          )}
                          {onApplyStateEvents && !mod.fields?.length && (
                            <button
                              type="button"
                              disabled={busyKey === opKey}
                              onClick={() =>
                                void runEvents(opKey, [
                                  { type: 'MODULE_UPDATED', moduleId: mod.id, op: 'remove', key: k },
                                ])
                              }
                              className="df-btn-ghost h-5 w-5 shrink-0 p-0"
                              style={{ color: 'var(--accent-danger)' }}
                              title="移除字段"
                            >
                              <Trash2 className="h-2.5 w-2.5" />
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                    {isEditing && editingKvCell && (
                      <div className="mt-1.5 flex gap-1.5">
                        <input
                          value={editingKvCell.value}
                          onChange={(e) => setEditingKvCell({ ...editingKvCell, value: e.target.value })}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              void runEvents(opKey, [
                                {
                                  type: 'MODULE_UPDATED',
                                  moduleId: mod.id,
                                  op: 'set',
                                  key: k,
                                  value: editingKvCell.value,
                                },
                              ]).then(() => setEditingKvCell(null));
                            }
                          }}
                          className="df-input h-7 flex-1 px-2 text-[11px]"
                          autoFocus
                        />
                        <button
                          type="button"
                          disabled={busyKey === opKey}
                          onClick={() =>
                            void runEvents(opKey, [
                              {
                                type: 'MODULE_UPDATED',
                                moduleId: mod.id,
                                op: 'set',
                                key: k,
                                value: editingKvCell.value,
                              },
                            ]).then(() => setEditingKvCell(null))
                          }
                          className="df-btn-primary h-7 px-2 text-[10.5px]"
                        >
                          保存
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingKvCell(null)}
                          className="df-btn-ghost h-7 px-1.5 text-[10.5px]"
                        >
                          取消
                        </button>
                      </div>
                    )}
                  </div>
                );
              });
            })()}

            {/* item_list 渲染与一键移除 */}
            {mod.schema === 'item_list' && (() => {
              const items = live?.kind === 'item_list' ? live.items : [];
              if (items.length === 0) {
                return (
                  <div className="df-surface px-3 py-2 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                    当前列表为空
                  </div>
                );
              }
              return items.map((it) => {
                const opKey = `mod_item:${mod.id}:${it.name}`;
                return (
                  <div key={it.name} className="df-surface px-3 py-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-medium">
                        {it.name}
                        {it.count !== undefined ? ` ×${it.count}` : ''}
                      </span>
                      {onApplyStateEvents && (
                        <button
                          type="button"
                          disabled={busyKey === opKey}
                          onClick={() =>
                            void runEvents(opKey, [
                              { type: 'MODULE_UPDATED', moduleId: mod.id, op: 'remove', key: it.name },
                            ])
                          }
                          className="df-badge h-5 shrink-0 gap-0.5 px-1.5 text-[10px] hover:opacity-80"
                          style={{ background: 'var(--accent-danger-soft)', color: 'var(--accent-danger)' }}
                          title="一键移除该条目"
                        >
                          <Trash2 className="h-2.5 w-2.5" />
                          <span>移除</span>
                        </button>
                      )}
                    </div>
                    {it.detail && (
                      <div className="mt-0.5 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                        {it.detail}
                      </div>
                    )}
                  </div>
                );
              });
            })()}
          </div>
        )}
      </section>
    );
  };

  return (
    <>
      {/* 1. 动态世界实体面板（按 capabilities.worldEntities 自适应分组 + 微调 + 移除 + 收录设定词条） */}
      {showWorldEntitiesSection && (
        <section data-section="world-entities">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>
              <Package className="h-3.5 w-3.5" style={{ color: 'var(--accent-primary)' }} />
              <span>动态词条（{allWorldEntities.length}）</span>
            </span>
            {onApplyStateEvents && caps.worldEntitiesEnabled && availableKinds.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setAddingEntity((v) => !v);
                  if (!availableKinds.includes(newEntKind)) setNewEntKind(availableKinds[0]);
                }}
                className="df-btn-ghost h-6 gap-0.5 px-1.5 text-[10px]"
                style={{ color: 'var(--accent-primary)' }}
              >
                <Plus className="h-3 w-3" />
                <span>登记</span>
              </button>
            )}
          </div>

          {/* 类别筛选条 */}
          {availableKinds.length > 1 && (
            <div className="mb-2 flex flex-wrap gap-1">
              <button
                type="button"
                onClick={() => setKindFilter('all')}
                className="rounded-md px-2 py-0.5 text-[10px] font-medium transition-colors"
                style={{
                  background: kindFilter === 'all' ? 'var(--accent-primary-soft)' : 'var(--bg-elevated)',
                  color: kindFilter === 'all' ? 'var(--accent-primary)' : 'var(--text-muted)',
                }}
              >
                全部 ({allWorldEntities.length})
              </button>
              {availableKinds.map((k) => {
                const cnt = allWorldEntities.filter((e) => e.kind === k).length;
                const active = kindFilter === k;
                return (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setKindFilter(k)}
                    className="rounded-md px-2 py-0.5 text-[10px] font-medium transition-colors"
                    style={{
                      background: active ? 'var(--accent-primary-soft)' : 'var(--bg-elevated)',
                      color: active ? 'var(--accent-primary)' : 'var(--text-muted)',
                    }}
                  >
                    {WORLD_ENTITY_KIND_META[k].short} ({cnt})
                  </button>
                );
              })}
            </div>
          )}

          {/* 快捷新增动态词条 */}
          {addingEntity && onApplyStateEvents && (
            <div className="df-surface mb-2 space-y-2 p-2.5 text-[11px]">
              <div className="flex flex-wrap gap-1">
                {availableKinds.map((k) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setNewEntKind(k)}
                    className="rounded px-2 py-0.5 text-[10px] font-medium"
                    style={{
                      background: newEntKind === k ? 'var(--accent-primary-soft)' : 'var(--bg-panel)',
                      color: newEntKind === k ? 'var(--accent-primary)' : 'var(--text-muted)',
                    }}
                  >
                    {WORLD_ENTITY_KIND_META[k].short}
                  </button>
                ))}
              </div>
              <input
                value={newEntName}
                onChange={(e) => setNewEntName(e.target.value)}
                placeholder={`输入${WORLD_ENTITY_KIND_META[newEntKind].short}名称（必填）`}
                className="df-input h-7 w-full px-2 text-[11px]"
              />
              <input
                value={newEntSummary}
                onChange={(e) => setNewEntSummary(e.target.value)}
                placeholder="一句话简介"
                className="df-input h-7 w-full px-2 text-[11px]"
              />
              {newEntKind === 'item' && (
                <input
                  value={newEntOwner}
                  onChange={(e) => setNewEntOwner(e.target.value)}
                  placeholder={`持有者（留空默认：${state.protagonist.name}）`}
                  className="df-input h-7 w-full px-2 text-[11px]"
                />
              )}
              {newEntKind === 'rule' && (
                <textarea
                  rows={2}
                  value={newEntDetail}
                  onChange={(e) => setNewEntDetail(e.target.value)}
                  placeholder="规则条款原文（当前大区生效时免提及常驻展开）"
                  className="df-input w-full p-2 text-[11px]"
                />
              )}
              <div className="flex justify-end gap-1.5">
                <button type="button" onClick={() => setAddingEntity(false)} className="df-btn-ghost h-6 px-2 text-[10px]">
                  取消
                </button>
                <button
                  type="button"
                  disabled={!newEntName.trim() || busyKey === 'add_entity'}
                  onClick={() => void handleQuickAddEntity()}
                  className="df-btn-primary h-6 px-2.5 text-[10px]"
                >
                  登记写入
                </button>
              </div>
            </div>
          )}

          {visibleWorldEntities.length === 0 ? (
            <div className="df-surface px-3 py-2 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
              当前暂无已登记的动态词条，随剧情推进或点右上角「登记」添加。
            </div>
          ) : (
            <div className="space-y-2">
              {visibleWorldEntities.map((ent) => {
                const kMeta = WORLD_ENTITY_KIND_META[ent.kind];
                const stMeta = STATUS_BADGE[ent.status] || STATUS_BADGE.active;
                const alreadyInWp = staticWorldEntityKeys.has(makeWorldEntityKey(ent.kind, ent.name));
                const isEditing = editingEntityKey === ent.key && editEntDraft !== null;
                const opKey = `we:${ent.key}`;
                const quickConsumeStatus: WorldEntityStatus =
                  ent.kind === 'item' ? 'consumed' : 'archived';

                return (
                  <div key={ent.key} className="df-surface p-2.5" data-world-entity-key={ent.key}>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold">
                            {ent.name}
                            {ent.count !== undefined ? ` ×${ent.count}` : ''}
                          </span>
                          <span
                            className="rounded px-1.5 py-0.5 text-[11px] font-medium"
                            style={{ background: stMeta.bg, color: stMeta.color }}
                          >
                            {kMeta.short}
                            {ent.status !== 'active' ? `·${stMeta.label}` : ''}
                          </span>
                          {alreadyInWp && (
                            <span
                              className="rounded px-1 py-0.5 text-[10.5px]"
                              style={{ background: 'var(--bg-panel)', color: 'var(--text-muted)' }}
                              title="已在作品设定词条中存在对应常驻词条"
                            >
                              已入库
                            </span>
                          )}
                        </div>
                        {(ent.region || ent.owner || ent.tag) && (
                          <div className="mt-0.5 flex flex-wrap gap-1.5 text-[10px]" style={{ color: 'var(--text-muted)' }}>
                            {ent.region && <span>大区：{ent.region}</span>}
                            {ent.owner && <span>归属：{ent.owner}</span>}
                            {ent.tag && <span>#{ent.tag}</span>}
                          </div>
                        )}
                      </div>

                      <div className="flex shrink-0 items-center gap-1">
                        {onApplyStateEvents && (
                          <button
                            type="button"
                            onClick={() => {
                              if (isEditing) {
                                setEditingEntityKey(null);
                                setEditEntDraft(null);
                              } else {
                                setEditingEntityKey(ent.key);
                                setEditEntDraft({
                                  status: ent.status,
                                  summary: ent.summary || '',
                                  count: ent.count !== undefined ? String(ent.count) : '',
                                  owner: ent.owner || '',
                                  region: ent.region || '',
                                });
                              }
                            }}
                            className="df-btn-ghost h-5 w-5 p-0"
                            title="微调状态/数量/摘要"
                          >
                            <Pencil className="h-3 w-3" />
                          </button>
                        )}
                        {onApplyStateEvents && ent.status === 'active' && (
                          <button
                            type="button"
                            disabled={busyKey === opKey}
                            onClick={() =>
                              void runEvents(opKey, [
                                {
                                  type: 'WORLD_ENTITY_UPSERTED',
                                  name: ent.name,
                                  kind: ent.kind,
                                  status: quickConsumeStatus,
                                  summary: ent.summary,
                                },
                              ])
                            }
                            className="df-btn-ghost h-5 w-5 p-0"
                            style={{ color: 'var(--text-muted)' }}
                            title={ent.kind === 'item' ? '一键关闭（标记为已消耗）' : '一键关闭（归档）'}
                          >
                            <Archive className="h-3 w-3" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            onOpenPromote({
                              targetType: 'world_entity',
                              entity: ent,
                              alreadyInWorldPack: alreadyInWp,
                            })
                          }
                          className="df-badge h-5 gap-0.5 px-1.5 text-[11px] font-medium hover:opacity-85"
                          style={{
                            background: alreadyInWp ? 'var(--bg-panel)' : 'var(--accent-primary-soft)',
                            color: alreadyInWp ? 'var(--text-secondary)' : 'var(--accent-primary)',
                          }}
                          title={alreadyInWp ? '补全词条或同步更新作品常驻设定词条' : '收录设定词条或升级词条，并写入作品'}
                        >
                          <BookPlus className="h-2.5 w-2.5" />
                          <span>{alreadyInWp ? '升级词条' : '收录词条'}</span>
                        </button>
                      </div>
                    </div>

                    {ent.summary && (
                      <div className="mt-1 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                        {ent.summary}
                      </div>
                    )}
                    {ent.detail && (
                      <div
                        className="mt-1 whitespace-pre-wrap rounded-md px-2 py-1.5 text-[10.5px] leading-relaxed"
                        style={{ background: 'var(--bg-panel)', color: 'var(--text-muted)' }}
                      >
                        {ent.detail}
                      </div>
                    )}

                    {renderFactionMetrics(ent)}

                    {/* 行内快速微调表单 */}
                    {isEditing && editEntDraft && onApplyStateEvents && (
                      <div className="mt-2 space-y-1.5 border-t pt-2 text-[11px]" style={{ borderColor: 'var(--border-subtle)' }}>
                        <div className="grid grid-cols-2 gap-1.5">
                          <DfSelect
                            value={editEntDraft.status}
                            onChange={(value) =>
                              setEditEntDraft({ ...editEntDraft, status: value as WorldEntityStatus })
                            }
                            options={WORLD_ENTITY_STATUS_OPTIONS}
                            size="xs"
                            className="w-full"
                            title="词条状态"
                          />
                          <input
                            type="number"
                            min={0}
                            value={editEntDraft.count}
                            onChange={(e) => setEditEntDraft({ ...editEntDraft, count: e.target.value })}
                            placeholder="数量（可选）"
                            className="df-input h-7 px-2 text-[11px]"
                          />
                        </div>
                        <div className="grid grid-cols-2 gap-1.5">
                          <input
                            value={editEntDraft.owner}
                            onChange={(e) => setEditEntDraft({ ...editEntDraft, owner: e.target.value })}
                            placeholder="归属/持有者"
                            className="df-input h-7 px-2 text-[11px]"
                          />
                          <input
                            value={editEntDraft.region}
                            onChange={(e) => setEditEntDraft({ ...editEntDraft, region: e.target.value })}
                            placeholder="所属大区"
                            className="df-input h-7 px-2 text-[11px]"
                          />
                        </div>
                        <input
                          value={editEntDraft.summary}
                          onChange={(e) => setEditEntDraft({ ...editEntDraft, summary: e.target.value })}
                          placeholder="一句话简介"
                          className="df-input h-7 w-full px-2 text-[11px]"
                        />
                        <div className="flex justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingEntityKey(null);
                              setEditEntDraft(null);
                            }}
                            className="df-btn-ghost h-6 px-2 text-[10px]"
                          >
                            取消
                          </button>
                          <button
                            type="button"
                            disabled={busyKey === opKey}
                            onClick={async () => {
                              await runEvents(opKey, [
                                {
                                  type: 'WORLD_ENTITY_UPSERTED',
                                  name: ent.name,
                                  kind: ent.kind,
                                  status: editEntDraft.status,
                                  owner: editEntDraft.owner.trim(),
                                  region: editEntDraft.region.trim(),
                                  count:
                                    editEntDraft.count.trim() !== '' && Number.isFinite(Number(editEntDraft.count))
                                      ? Math.max(0, Math.round(Number(editEntDraft.count)))
                                      : null,
                                  summary: editEntDraft.summary.trim() || ent.summary,
                                },
                              ]);
                              setEditingEntityKey(null);
                              setEditEntDraft(null);
                            }}
                            className="df-btn-primary h-6 px-2.5 text-[10px]"
                          >
                            保存微调
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* 2. 自定义状态模块面板（活跃展开、未开启折叠、支持直接微调与一键移除） */}
      {sidebarModules.map((mod) => renderCustomModule(mod))}

      {/* 3. 生效指令与多结局进度面板（仅 capabilities.directives 开启时渲染） */}
      {showDirectivesSection && (
        <section data-section="story-directives">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>
              <ShieldAlert className="h-3.5 w-3.5" style={{ color: 'var(--accent-primary)' }} />
              <span>
                剧情触发器与进度（{groupedDirectives.primary.length}/{directives.length}）
              </span>
            </span>
            {groupedDirectives.secondary.length > 0 && (
              <button
                type="button"
                onClick={() => setShowUnmetDirectives((v) => !v)}
                className="text-[10.5px] hover:underline"
                style={{ color: 'var(--text-muted)' }}
              >
                {showUnmetDirectives
                  ? '收起未触发'
                  : `展开待满足 (${groupedDirectives.secondary.length})`}
              </button>
            )}
          </div>

          <div className="space-y-1.5">
            {groupedDirectives.primary.length === 0 && !showUnmetDirectives && (
              <div className="df-surface px-3 py-2 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                暂无已触发或生效中的剧情触发器（点右上角可查看 {groupedDirectives.secondary.length} 条待满足条件）。
              </div>
            )}

            {[
              ...groupedDirectives.primary,
              ...(showUnmetDirectives ? groupedDirectives.secondary : []),
            ].map(({ dir, ev }) => {
              const st = DIRECTIVE_STATUS_STYLE[ev.status];
              const opKey = `dir:${dir.id}`;
              const canQuickResolve =
                (dir.lifecycle === 'until_resolved' || dir.lifecycle === 'once') && ev.status !== 'resolved';

              return (
                <div key={dir.id} className="df-surface p-2.5" data-directive-id={dir.id}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1">
                        <span className="font-semibold">{dir.title}</span>
                        <span
                          className="rounded px-1.5 py-0.5 text-[11px] font-medium"
                          style={{ background: st.bg, color: st.color }}
                        >
                          {st.label}
                        </span>
                        <span
                          className="rounded px-1 py-0.5 text-[11px]"
                          style={{ background: 'var(--bg-panel)', color: 'var(--text-muted)' }}
                        >
                          {DIRECTIVE_KIND_LABELS[dir.kind]}
                        </span>
                        {dir.exclusiveGroup && (
                          <span
                            className="rounded px-1 py-0.5 text-[10.5px]"
                            style={{ background: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' }}
                            title={`互斥组：${dir.exclusiveGroup}`}
                          >
                            互斥:{dir.exclusiveGroup}
                          </span>
                        )}
                      </div>
                    </div>

                    {onApplyStateEvents && canQuickResolve && (
                      <button
                        type="button"
                        disabled={busyKey === opKey}
                        onClick={() =>
                          void runEvents(opKey, [
                            {
                              type: 'DIRECTIVE_STATE_CHANGED',
                              directiveId: dir.id,
                              status: 'resolved',
                              note: '玩家在沙盘标记为已完成',
                            },
                          ])
                        }
                        className="df-badge h-5.5 shrink-0 gap-0.5 px-1.5 text-[10px] font-medium hover:opacity-85"
                        style={{ background: 'var(--accent-secondary-soft)', color: 'var(--accent-secondary)' }}
                        title="一键标记为已完成"
                      >
                        <CheckCircle2 className="h-3 w-3" />
                        <span>标记完成</span>
                      </button>
                    )}
                  </div>

                  {ev.status === 'active' && (
                    <div className="mt-1 line-clamp-2 text-[10.5px]" style={{ color: 'var(--text-secondary)' }}>
                      {dir.instruction}
                    </div>
                  )}

                  {ev.failedChecks && ev.failedChecks.length > 0 && (
                    <div className="mt-1 text-[10px]" style={{ color: 'var(--text-muted)' }}>
                      未满足：{ev.failedChecks.slice(0, 3).join('；')}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}
    </>
  );
};
