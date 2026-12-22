import React, { useEffect, useMemo, useRef, useState } from 'react';
import { DfSelect } from './DfSelect.js';
import { ChevronDown, ChevronRight, Plus, Trash2 } from 'lucide-react';
import { hasAnyCondition, resolveWorldCapabilities } from '../../shared/world-capabilities.js';
import { CsvTextInput } from './CsvTextInput.js';
import { WORLD_ENTITY_KIND_LABELS, WORLD_ENTITY_STATUS_LABELS } from '../domainLabels.js';
import type {
  CharacterConditionCheck,
  ConditionSpec,
  EntityTriggerBucketMatch,
  LifeStatus,
  MetricCompareOp,
  MetricConditionCheck,
  ModuleKvConditionCheck,
  ModuleListConditionCheck,
  WorldEntityConditionCheck,
  WorldEntityKind,
  WorldEntityStatus,
  WorldPackMeta,
} from '../../shared/types.js';

interface Props {
  label: string;
  description?: string;
  value?: ConditionSpec;
  onChange: (next?: ConditionSpec) => void;
  meta: WorldPackMeta;
  /** 编辑某条指令自身条件时传入自身 ID，自动从可选前置指令中排除以防自环 */
  excludeDirectiveId?: string;
  /** 仅允许深度 1（分支内部隐藏 anyOf） */
  allowAnyOf?: boolean;
  defaultExpanded?: boolean;
}

export type AtomicCondition = Omit<ConditionSpec, 'anyOf'>;

export function extractRootAtomic(spec?: ConditionSpec): AtomicCondition {
  if (!spec) return {};
  const root: ConditionSpec = { ...spec };
  delete root.anyOf;
  return root;
}

export function shouldSyncConditionDraft(
  nextValue: ConditionSpec | undefined,
  lastEmitted: ConditionSpec | undefined,
): boolean {
  if (nextValue === lastEmitted) return false;
  if (!hasAnyCondition(nextValue) && !hasAnyCondition(lastEmitted)) return false;
  return true;
}

const COMPARE_OPS: Array<{ value: MetricCompareOp; label: string }> = [
  { value: 'gte', label: '≥ (大于等于)' },
  { value: 'gt', label: '> (大于)' },
  { value: 'lte', label: '≤ (小于等于)' },
  { value: 'lt', label: '< (小于)' },
  { value: 'eq', label: '= (等于)' },
  { value: 'neq', label: '≠ (不等于)' },
];

const LIFE_STATUSES: LifeStatus[] = ['活跃', '未登场', '外放退场', '已故'];

const WORLD_ENTITY_KINDS: Array<{ value: WorldEntityKind; label: string }> = [
  { value: 'place', label: WORLD_ENTITY_KIND_LABELS.place },
  { value: 'faction', label: WORLD_ENTITY_KIND_LABELS.faction },
  { value: 'item', label: WORLD_ENTITY_KIND_LABELS.item },
  { value: 'rule', label: WORLD_ENTITY_KIND_LABELS.rule },
];

const WORLD_ENTITY_STATUSES: Array<{ value: WorldEntityStatus; label: string }> = (
  ['active', 'destroyed', 'consumed', 'lost', 'sealed', 'archived'] as WorldEntityStatus[]
).map((value) => ({ value, label: WORLD_ENTITY_STATUS_LABELS[value] }));

function cleanAtomic(atom: AtomicCondition): AtomicCondition {
  const out: AtomicCondition = {};
  if (atom.minElapsedDays !== undefined && Number.isFinite(atom.minElapsedDays)) out.minElapsedDays = atom.minElapsedDays;
  if (atom.maxElapsedDays !== undefined && Number.isFinite(atom.maxElapsedDays)) out.maxElapsedDays = atom.maxElapsedDays;
  if (atom.minPhase !== undefined && Number.isFinite(atom.minPhase)) out.minPhase = atom.minPhase;
  if (atom.maxPhase !== undefined && Number.isFinite(atom.maxPhase)) out.maxPhase = atom.maxPhase;
  if (atom.requiredRegions?.length) out.requiredRegions = atom.requiredRegions;
  if (atom.excludedRegions?.length) out.excludedRegions = atom.excludedRegions;
  if (atom.requiredBucketMatches?.length) out.requiredBucketMatches = atom.requiredBucketMatches;
  if (atom.excludedBucketMatches?.length) out.excludedBucketMatches = atom.excludedBucketMatches;
  if (atom.metricChecks?.length) out.metricChecks = atom.metricChecks;
  if (atom.moduleKvChecks?.length) out.moduleKvChecks = atom.moduleKvChecks;
  if (atom.moduleListChecks?.length) out.moduleListChecks = atom.moduleListChecks;
  if (atom.characterChecks?.length) out.characterChecks = atom.characterChecks;
  if (atom.worldEntityChecks?.length) {
    out.worldEntityChecks = atom.worldEntityChecks.map((check) => {
      const next = { ...check };
      if (next.ownerRole === 'protagonist') delete next.owner;
      else {
        delete next.ownerRole;
        if (next.owner !== undefined && !next.owner.trim()) delete next.owner;
        else if (next.owner !== undefined) next.owner = next.owner.trim();
      }
      return next;
    });
  }
  if (atom.requiredDirectivesFired?.length) out.requiredDirectivesFired = atom.requiredDirectivesFired;
  if (atom.excludedDirectivesFired?.length) out.excludedDirectivesFired = atom.excludedDirectivesFired;
  return out;
}

export function cleanConditionSpec(spec?: ConditionSpec): ConditionSpec | undefined {
  if (!spec) return undefined;
  const cleaned: ConditionSpec = cleanAtomic(spec);
  if (Array.isArray(spec.anyOf)) {
    const branches = spec.anyOf.map(cleanAtomic).filter((b) => hasAnyCondition(b));
    if (branches.length > 0) cleaned.anyOf = branches;
  }
  return hasAnyCondition(cleaned) ? cleaned : undefined;
}

export function summarizeConditionSpec(cond?: ConditionSpec, meta?: WorldPackMeta): string[] {
  if (!cond) return [];
  const parts: string[] = [];
  const opLabels: Record<MetricCompareOp, string> = {
    gte: '≥',
    gt: '>',
    lte: '≤',
    lt: '<',
    eq: '=',
    neq: '≠',
  };
  const moduleLabel = (id: string) => meta?.customModules?.find((module) => module.id === id)?.label || id;
  const bucketLabel = (key: string) => meta?.buckets?.find((bucket) => bucket.key === key)?.label || key;
  const directiveLabel = (id: string) => meta?.storyDirectives?.find((directive) => directive.id === id)?.title || id;

  if (cond.minElapsedDays !== undefined) parts.push(`已过 ≥ ${cond.minElapsedDays} 天`);
  if (cond.maxElapsedDays !== undefined) parts.push(`已过 ≤ ${cond.maxElapsedDays} 天`);
  if (cond.minPhase !== undefined) parts.push(`当前阶段 ≥ ${cond.minPhase}`);
  if (cond.maxPhase !== undefined) parts.push(`当前阶段 ≤ ${cond.maxPhase}`);
  if (cond.requiredRegions?.length) parts.push(`所在大区为 ${cond.requiredRegions.join(' / ')}`);
  if (cond.excludedRegions?.length) parts.push(`所在大区不是 ${cond.excludedRegions.join(' / ')}`);

  for (const check of cond.metricChecks || []) {
    const defs =
      check.scope === 'protagonist'
        ? meta?.meters
        : check.scope === 'character'
          ? meta?.characterMetrics
          : check.scope === 'faction'
            ? meta?.factionMetrics
            : meta?.customModules?.find((module) => module.id === check.target)?.fields;
    const keyLabel = defs?.find((field) => field.key === check.key)?.label || check.key;
    const target =
      check.scope === 'protagonist'
        ? meta?.protagonistName || '主角'
        : check.scope === 'module'
          ? moduleLabel(check.target || '')
          : check.target;
    parts.push(`${target ? `${target} · ` : ''}${keyLabel} ${opLabels[check.op]} ${check.value}`);
  }
  for (const check of cond.moduleKvChecks || []) {
    const module = meta?.customModules?.find((item) => item.id === check.moduleId);
    const fieldLabel = module?.fields?.find((field) => field.key === check.key)?.label || check.key;
    const condition = check.includes
      ? `包含「${check.includes}」`
      : check.equals !== undefined
        ? `等于「${check.equals}」`
        : '已记录';
    parts.push(`${moduleLabel(check.moduleId)} · ${fieldLabel} ${check.negate ? '不' : ''}${condition}`);
  }
  for (const check of cond.moduleListChecks || []) {
    parts.push(
      `${moduleLabel(check.moduleId)} ${check.absent ? '不含' : check.minCount ? `至少 ${check.minCount} 个` : '包含'}「${check.itemName}」`,
    );
  }
  for (const check of cond.characterChecks || []) {
    parts.push(`${check.name} ${check.negate ? '不是' : '处于'}「${check.status}」`);
  }
  for (const check of cond.worldEntityChecks || []) {
    const kindLabel = check.kind ? WORLD_ENTITY_KINDS.find((k) => k.value === check.kind)?.label : '';
    const kind = kindLabel ? `${kindLabel} ` : '';
    const statusLabel = check.status ? WORLD_ENTITY_STATUS_LABELS[check.status] || check.status : null;
    const owner = check.ownerRole === 'protagonist' ? '当前主角持有' : check.owner ? `由${check.owner}持有` : '';
    parts.push(`${kind}${check.name} ${check.absent ? '不存在' : statusLabel ? `处于「${statusLabel}」` : '存在'}${owner ? ` · ${owner}` : ''}`);
  }
  for (const id of cond.requiredDirectivesFired || []) parts.push(`已触发「${directiveLabel(id)}」`);
  for (const id of cond.excludedDirectivesFired || []) parts.push(`尚未触发「${directiveLabel(id)}」`);
  for (const match of cond.requiredBucketMatches || []) {
    parts.push(`账本「${bucketLabel(match.bucketKey)}」${match.entryKey ? `「${match.entryKey}」` : ''}包含「${match.includes}」`);
  }
  for (const match of cond.excludedBucketMatches || []) {
    parts.push(`账本「${bucketLabel(match.bucketKey)}」不包含「${match.includes}」`);
  }
  if (cond.anyOf?.length) {
    const branches = cond.anyOf.map((branch) => summarizeConditionSpec(branch, meta).join(' 且 ')).filter(Boolean);
    if (branches.length > 0) parts.push(`（${branches.join(' 或 ')}）`);
  }
  return parts;
}

const AtomicConditionFields: React.FC<{
  value: AtomicCondition;
  onChange: (next: AtomicCondition) => void;
  meta: WorldPackMeta;
  excludeDirectiveId?: string;
}> = ({ value, onChange, meta, excludeDirectiveId }) => {
  const regions = useMemo(() => (meta.regions || []).map((r) => r.name).filter(Boolean), [meta.regions]);
  const kvModules = useMemo(() => (meta.customModules || []).filter((m) => m.schema === 'kv_map'), [meta.customModules]);
  const metricModules = useMemo(
    () => (meta.customModules || []).filter((m) => m.schema === 'metric_map'),
    [meta.customModules],
  );
  const listModules = useMemo(
    () => (meta.customModules || []).filter((m) => m.schema === 'item_list'),
    [meta.customModules],
  );
  const trackableDirectives = useMemo(
    () =>
      (meta.storyDirectives || []).filter(
        (d) => d.lifecycle !== 'persistent' && d.id !== excludeDirectiveId,
      ),
    [meta.storyDirectives, excludeDirectiveId],
  );
  const caps = resolveWorldCapabilities(meta);
  const showRegions =
    caps.regions || regions.length > 0 || Boolean(value.requiredRegions?.length || value.excludedRegions?.length);
  const showPhases = caps.storyPhases || value.minPhase !== undefined || value.maxPhase !== undefined;
  const showMetrics =
    caps.protagonistMetrics ||
    caps.characterMetrics ||
    caps.factionMetrics ||
    metricModules.length > 0 ||
    Boolean(value.metricChecks?.length);
  const showModules =
    kvModules.length > 0 ||
    listModules.length > 0 ||
    Boolean(value.moduleKvChecks?.length || value.moduleListChecks?.length);
  const showWorldEntities = caps.worldEntitiesEnabled || Boolean(value.worldEntityChecks?.length);
  const showBuckets =
    (meta.buckets?.length ?? 0) > 0 ||
    Boolean(value.requiredBucketMatches?.length || value.excludedBucketMatches?.length);
  const showDirectives =
    (caps.directives && trackableDirectives.length > 0) ||
    Boolean(value.requiredDirectivesFired?.length || value.excludedDirectivesFired?.length);
  const dormantFeatures: string[] = [];
  if (!caps.regions && (value.requiredRegions?.length || value.excludedRegions?.length)) dormantFeatures.push('多区');
  if (!caps.storyPhases && (value.minPhase !== undefined || value.maxPhase !== undefined)) dormantFeatures.push('多幕阶段');
  if (
    !caps.protagonistMetrics &&
    !caps.characterMetrics &&
    !caps.factionMetrics &&
    metricModules.length === 0 &&
    value.metricChecks?.length
  ) {
    dormantFeatures.push('数值条');
  }
  if (!caps.worldEntitiesEnabled && value.worldEntityChecks?.length) dormantFeatures.push('动态物品与场所');
  if (!caps.directives && (value.requiredDirectivesFired?.length || value.excludedDirectivesFired?.length)) {
    dormantFeatures.push('剧情触发器');
  }

  const patch = (partial: Partial<AtomicCondition>) => onChange({ ...value, ...partial });

  const toggleInArray = (arr: string[] | undefined, item: string): string[] | undefined => {
    const cur = arr || [];
    const next = cur.includes(item) ? cur.filter((x) => x !== item) : [...cur, item];
    return next.length > 0 ? next : undefined;
  };

  return (
    <div className="space-y-3 text-[11px]">
      {dormantFeatures.length > 0 && (
        <div
          className="rounded-lg px-2.5 py-2 text-[10.5px]"
          style={{ background: 'rgba(245, 158, 11, 0.1)', color: '#f59e0b' }}
        >
          已保留以下条件，但对应功能尚未开启：{dormantFeatures.join('、')}。开启后才会参与判断。
        </div>
      )}
      {/* 1. 时间与阶段范围 */}
      <div className={`grid grid-cols-2 gap-2 ${showPhases ? 'sm:grid-cols-4' : 'sm:grid-cols-2'}`}>
        <label className="flex flex-col gap-1">
          <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>最少已过天数</span>
          <input
            type="number"
            min={0}
            value={value.minElapsedDays ?? ''}
            onChange={(e) => patch({ minElapsedDays: e.target.value !== '' ? Number(e.target.value) : undefined })}
            placeholder="不限"
            className="df-input h-7 px-2 text-xs"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>最多已过天数</span>
          <input
            type="number"
            min={0}
            value={value.maxElapsedDays ?? ''}
            onChange={(e) => patch({ maxElapsedDays: e.target.value !== '' ? Number(e.target.value) : undefined })}
            placeholder="不限"
            className="df-input h-7 px-2 text-xs"
          />
        </label>
        {showPhases && (
          <>
            <label className="flex flex-col gap-1">
              <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>最低阶段</span>
              <input
                type="number"
                min={1}
                value={value.minPhase ?? ''}
                onChange={(e) => patch({ minPhase: e.target.value !== '' ? Number(e.target.value) : undefined })}
                placeholder="不限"
                className="df-input h-7 px-2 text-xs"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>最高阶段</span>
              <input
                type="number"
                min={1}
                value={value.maxPhase ?? ''}
                onChange={(e) => patch({ maxPhase: e.target.value !== '' ? Number(e.target.value) : undefined })}
                placeholder="不限"
                className="df-input h-7 px-2 text-xs"
              />
            </label>
          </>
        )}
      </div>

      {/* 2. 大区门控 */}
      {showRegions && (
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <div className="space-y-1">
          <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>限定大区（满足任一即可）</span>
          <CsvTextInput
            values={value.requiredRegions}
            onCommit={(list) => patch({ requiredRegions: list })}
            placeholder="留空不限，逗号分隔"
            className="df-input h-7 w-full px-2 text-xs"
          />
          {regions.length > 0 && (
            <div className="flex flex-wrap gap-1 pt-0.5">
              {regions.map((r) => {
                const picked = (value.requiredRegions || []).includes(r);
                return (
                  <button
                    key={r}
                    type="button"
                    onClick={() => patch({ requiredRegions: toggleInArray(value.requiredRegions, r) })}
                    className="rounded px-1.5 py-0.5 text-[11px]"
                    style={{
                      background: picked ? 'var(--accent-primary-soft)' : 'var(--bg-panel)',
                      color: picked ? 'var(--accent-primary)' : 'var(--text-muted)',
                    }}
                  >
                    {picked ? '✓ ' : '+ '}
                    {r}
                  </button>
                );
              })}
            </div>
          )}
        </div>
        <div className="space-y-1">
          <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>排除大区（所在大区不可为以下）</span>
          <CsvTextInput
            values={value.excludedRegions}
            onCommit={(list) => patch({ excludedRegions: list })}
            placeholder="留空不限，逗号分隔"
            className="df-input h-7 w-full px-2 text-xs"
          />
        </div>
      </div>
      )}

      {/* 3. 四作用域数值检定 */}
      {showMetrics && (
      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <span className="text-[10.5px] font-medium" style={{ color: 'var(--text-secondary)' }}>
            数值判断（主角 / 角色 / 势力 / 数据面板）
          </span>
          <button
            type="button"
            onClick={() => {
              const defaultKey = meta.meters[0]?.key || meta.characterMetrics?.[0]?.key || '';
              const defaultScope: MetricConditionCheck['scope'] =
                meta.meters.length > 0
                  ? 'protagonist'
                  : (meta.characterMetrics?.length ?? 0) > 0
                    ? 'character'
                    : (meta.factionMetrics?.length ?? 0) > 0
                      ? 'faction'
                      : 'module';
              const next: MetricConditionCheck = {
                scope: defaultScope,
                target:
                  defaultScope === 'character'
                    ? ''
                    : defaultScope === 'module'
                      ? metricModules[0]?.id || ''
                      : undefined,
                key: defaultKey,
                op: 'gte',
                value: 50,
              };
              patch({ metricChecks: [...(value.metricChecks || []), next] });
            }}
            className="df-btn-ghost h-6 gap-0.5 px-1.5 text-[10px]"
            style={{ color: 'var(--accent-primary)' }}
          >
            <Plus className="h-3 w-3" />
            <span>添加数值条件</span>
          </button>
        </div>
        {(value.metricChecks || []).map((mc, idx) => {
          const availableKeys =
            mc.scope === 'protagonist'
              ? meta.meters.map((m) => ({ key: m.key, label: m.label }))
              : mc.scope === 'character'
                ? (meta.characterMetrics || []).map((m) => ({ key: m.key, label: m.label }))
                : mc.scope === 'faction'
                  ? (meta.factionMetrics || []).map((m) => ({ key: m.key, label: m.label }))
                  : (metricModules.find((m) => m.id === mc.target)?.fields || []).map((f) => ({
                      key: f.key,
                      label: f.label,
                    }));
          const updateRow = (partial: Partial<MetricConditionCheck>) => {
            const list = [...(value.metricChecks || [])];
            list[idx] = { ...mc, ...partial };
            patch({ metricChecks: list });
          };
          return (
            <div key={idx} className="grid grid-cols-1 gap-1.5 rounded-lg p-2 sm:grid-cols-12" style={{ background: 'var(--bg-panel)' }}>
              <DfSelect value={mc.scope} onChange={(next) => {
                  const nextScope = next as MetricConditionCheck['scope'];
                  updateRow({
                    scope: nextScope,
                    target: nextScope === 'protagonist' ? undefined : mc.target || '',
                  });
                }} options={[{ value: "protagonist", label: "主角" }, { value: "character", label: "角色" }, { value: "faction", label: "势力" }, { value: "module", label: "数据面板" }]} size="sm" className="sm:col-span-2" />
              {mc.scope === 'protagonist' ? (
                <div className="flex items-center px-1.5 text-[10.5px] sm:col-span-3" style={{ color: 'var(--text-muted)' }}>
                  {meta.protagonistName}
                </div>
              ) : mc.scope === 'module' ? (
                <DfSelect value={mc.target || ''} onChange={(next) => updateRow({ target: next })} options={[{ value: "", label: "选择数值面板" }, ...metricModules.map((m) => ({ value: m.id, label: m.label }))]} size="sm" className="sm:col-span-3" />
              ) : (
                <input
                  value={mc.target || ''}
                  onChange={(e) => updateRow({ target: e.target.value })}
                  placeholder={mc.scope === 'character' ? '角色规范名' : '势力规范名'}
                  className="df-input h-7 px-2 text-[11px] sm:col-span-3"
                />
              )}
              {availableKeys.length > 0 ? (
                <DfSelect value={mc.key} onChange={(next) => updateRow({ key: next })} options={[{ value: "", label: "选择数值" }, ...availableKeys.map((k) => ({ value: k.key, label: k.label })), ...(mc.key && !availableKeys.some((k) => k.key === mc.key) ? [{ value: mc.key, label: mc.key }] : [])]} size="sm" className="sm:col-span-3" />
              ) : (
                <input
                  value={mc.key}
                  onChange={(e) => updateRow({ key: e.target.value })}
                  placeholder="数值标识"
                  className="df-input h-7 px-2 text-[11px] sm:col-span-3"
                />
              )}
              <DfSelect value={mc.op} onChange={(next) => updateRow({ op: next as MetricCompareOp })} options={[...COMPARE_OPS.map((o) => ({ value: o.value, label: o.label }))]} size="sm" className="sm:col-span-2" />
              <div className="flex items-center gap-1 sm:col-span-2">
                <input
                  type="number"
                  value={mc.value}
                  onChange={(e) => updateRow({ value: Number(e.target.value) || 0 })}
                  className="df-input h-7 w-full px-1.5 text-[11px]"
                />
                <button
                  type="button"
                  onClick={() => {
                    const next = (value.metricChecks || []).filter((_, i) => i !== idx);
                    patch({ metricChecks: next.length ? next : undefined });
                  }}
                  className="df-btn-ghost h-7 w-7 shrink-0 p-0"
                  style={{ color: 'var(--accent-danger)' }}
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            </div>
          );
        })}
      </div>
      )}

      {/* 4. 角色与动态世界词条条件 */}
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        {/* 角色状态检查 */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[10.5px] font-medium" style={{ color: 'var(--text-secondary)' }}>人物状态</span>
            <button
              type="button"
              onClick={() => {
                const next: CharacterConditionCheck = { name: '', status: '活跃', negate: false };
                patch({ characterChecks: [...(value.characterChecks || []), next] });
              }}
              className="df-btn-ghost h-6 gap-0.5 px-1.5 text-[10px]"
              style={{ color: 'var(--accent-primary)' }}
            >
              <Plus className="h-3 w-3" />
              <span>添加</span>
            </button>
          </div>
          {(value.characterChecks || []).map((cc, idx) => (
            <div key={idx} className="flex flex-wrap items-center gap-1 rounded-lg p-1.5" style={{ background: 'var(--bg-panel)' }}>
              <input
                value={cc.name}
                onChange={(e) => {
                  const list = [...(value.characterChecks || [])];
                  list[idx] = { ...cc, name: e.target.value };
                  patch({ characterChecks: list });
                }}
                placeholder="角色名"
                className="df-input h-7 min-w-[70px] flex-1 px-2 text-[11px]"
              />
              <DfSelect value={cc.status} onChange={(next) => {
                  const list = [...(value.characterChecks || [])];
                  list[idx] = { ...cc, status: next as LifeStatus };
                  patch({ characterChecks: list });
                }} options={[...LIFE_STATUSES.map((s) => ({ value: s, label: s }))]} size="sm" />
              <label className="flex cursor-pointer items-center gap-1 text-[10px]">
                <input
                  type="checkbox"
                  checked={Boolean(cc.negate)}
                  onChange={(e) => {
                    const list = [...(value.characterChecks || [])];
                    list[idx] = { ...cc, negate: e.target.checked || undefined };
                    patch({ characterChecks: list });
                  }}
                />
                <span>取反</span>
              </label>
              <button
                type="button"
                onClick={() => {
                  const next = (value.characterChecks || []).filter((_, i) => i !== idx);
                  patch({ characterChecks: next.length ? next : undefined });
                }}
                className="df-btn-ghost h-6 w-6 p-0"
                style={{ color: 'var(--accent-danger)' }}
              >
                <Trash2 className="h-3 w-3" />
              </button>
            </div>
          ))}
        </div>

        {/* 世界词条检查 */}
        {showWorldEntities && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[10.5px] font-medium" style={{ color: 'var(--text-secondary)' }}>物品 / 场所状态</span>
            <button
              type="button"
              onClick={() => {
                const next: WorldEntityConditionCheck = { name: '', kind: 'item' };
                patch({ worldEntityChecks: [...(value.worldEntityChecks || []), next] });
              }}
              className="df-btn-ghost h-6 gap-0.5 px-1.5 text-[10px]"
              style={{ color: 'var(--accent-primary)' }}
            >
              <Plus className="h-3 w-3" />
              <span>添加</span>
            </button>
          </div>
          {(value.worldEntityChecks || []).map((wc, idx) => {
            const updateRow = (partial: Partial<WorldEntityConditionCheck>) => {
              const list = [...(value.worldEntityChecks || [])];
              list[idx] = { ...wc, ...partial };
              patch({ worldEntityChecks: list });
            };
            const ownerMode = wc.ownerRole === 'protagonist' ? 'protagonist' : wc.owner !== undefined ? 'named' : 'none';
            const setOwnerMode = (mode: string) => {
              const next = { ...wc };
              delete next.owner;
              delete next.ownerRole;
              if (mode === 'protagonist') next.ownerRole = 'protagonist';
              if (mode === 'named') next.owner = wc.owner ?? '';
              const list = [...(value.worldEntityChecks || [])];
              list[idx] = next;
              patch({ worldEntityChecks: list });
            };
            return (
              <div key={idx} className="space-y-1 rounded-lg p-1.5" style={{ background: 'var(--bg-panel)' }}>
                <div className="flex items-center gap-1">
                  <DfSelect value={wc.kind || ''} onChange={(next) => updateRow({ kind: (next || undefined) as WorldEntityKind | undefined })} options={[{ value: "", label: "任意类" }, ...WORLD_ENTITY_KINDS.map((k) => ({ value: k.value, label: k.label }))]} size="sm" />
                  <input
                    value={wc.name}
                    onChange={(e) => updateRow({ name: e.target.value })}
                    placeholder="词条名称"
                    className="df-input h-7 min-w-0 flex-1 px-2 text-[11px]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const next = (value.worldEntityChecks || []).filter((_, i) => i !== idx);
                      patch({ worldEntityChecks: next.length ? next : undefined });
                    }}
                    className="df-btn-ghost h-6 w-6 p-0"
                    style={{ color: 'var(--accent-danger)' }}
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-1">
                  <DfSelect value={wc.status || ''} onChange={(next) => updateRow({ status: (next || undefined) as WorldEntityStatus | undefined })} options={[{ value: "", label: "状态不限（默认非已毁灭）" }, ...WORLD_ENTITY_STATUSES.map((s) => ({ value: s.value, label: s.label }))]} size="sm" />
                  <DfSelect
                    value={ownerMode}
                    onChange={setOwnerMode}
                    options={[
                      { value: 'none', label: '持有者不限' },
                      { value: 'protagonist', label: '当前主角持有' },
                      { value: 'named', label: '指定姓名持有' },
                    ]}
                    size="sm"
                  />
                  {ownerMode === 'named' && (
                    <input
                      value={wc.owner || ''}
                      onChange={(e) => updateRow({ owner: e.target.value, ownerRole: undefined })}
                      placeholder="持有者姓名"
                      className="df-input h-6 w-24 px-1.5 text-[10px]"
                    />
                  )}
                  <input
                    type="number"
                    min={1}
                    value={wc.minCount ?? ''}
                    onChange={(e) => updateRow({ minCount: e.target.value !== '' ? Number(e.target.value) : undefined })}
                    placeholder="≥数"
                    className="df-input h-6 w-14 px-1 text-[10px]"
                  />
                  <label className="flex cursor-pointer items-center gap-1 text-[10px]">
                    <input
                      type="checkbox"
                      checked={Boolean(wc.absent)}
                      onChange={(e) => updateRow({ absent: e.target.checked || undefined })}
                    />
                    <span>缺失</span>
                  </label>
                </div>
              </div>
            );
          })}
        </div>
        )}
      </div>

      {/* 5. 自定义模块键值/列表检查 */}
      {showModules && (
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[10.5px] font-medium" style={{ color: 'var(--text-secondary)' }}>文字记录判断</span>
              <button
                type="button"
                disabled={kvModules.length === 0}
                onClick={() => {
                  const firstMod = kvModules[0];
                  if (!firstMod) return;
                  const next: ModuleKvConditionCheck = {
                    moduleId: firstMod.id,
                    key: firstMod.fields?.[0]?.key || '',
                    includes: '',
                  };
                  patch({ moduleKvChecks: [...(value.moduleKvChecks || []), next] });
                }}
                className="df-btn-ghost h-6 gap-0.5 px-1.5 text-[10px] disabled:opacity-40"
                style={{ color: 'var(--accent-primary)' }}
              >
                <Plus className="h-3 w-3" />
                <span>添加</span>
              </button>
            </div>
            {(value.moduleKvChecks || []).map((kv, idx) => {
              const mod = kvModules.find((m) => m.id === kv.moduleId);
              const updateRow = (partial: Partial<ModuleKvConditionCheck>) => {
                const list = [...(value.moduleKvChecks || [])];
                list[idx] = { ...kv, ...partial };
                patch({ moduleKvChecks: list });
              };
              return (
                <div key={idx} className="space-y-1 rounded-lg p-1.5" style={{ background: 'var(--bg-panel)' }}>
                  <div className="flex items-center gap-1">
                    <DfSelect value={kv.moduleId} onChange={(next) => updateRow({ moduleId: next })} options={[...kvModules.map((m) => ({ value: m.id, label: m.label })), ...(!mod ? [{ value: kv.moduleId, label: kv.moduleId }] : [])]} size="sm" className="flex-1" />
                    {mod?.fields?.length ? (
                      <DfSelect value={kv.key} onChange={(next) => updateRow({ key: next })} options={[{ value: "", label: "字段" }, ...mod.fields.map((f) => ({ value: f.key, label: f.label }))]} size="sm" className="flex-1" />
                    ) : (
                      <input
                        value={kv.key}
                        onChange={(e) => updateRow({ key: e.target.value })}
                        placeholder="字段名"
                        className="df-input h-7 flex-1 px-1.5 text-[10.5px]"
                      />
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        const next = (value.moduleKvChecks || []).filter((_, i) => i !== idx);
                        patch({ moduleKvChecks: next.length ? next : undefined });
                      }}
                      className="df-btn-ghost h-6 w-6 p-0"
                      style={{ color: 'var(--accent-danger)' }}
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                  <div className="flex items-center gap-1">
                    <input
                      value={kv.includes || ''}
                      onChange={(e) => updateRow({ includes: e.target.value || undefined })}
                      placeholder="包含文本"
                      className="df-input h-6 flex-1 px-1.5 text-[10px]"
                    />
                    <input
                      value={kv.equals || ''}
                      onChange={(e) => updateRow({ equals: e.target.value || undefined })}
                      placeholder="精确等于"
                      className="df-input h-6 flex-1 px-1.5 text-[10px]"
                    />
                    <label className="flex cursor-pointer items-center gap-1 text-[10px]">
                      <input
                        type="checkbox"
                        checked={Boolean(kv.negate)}
                        onChange={(e) => updateRow({ negate: e.target.checked || undefined })}
                      />
                      <span>反</span>
                    </label>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[10.5px] font-medium" style={{ color: 'var(--text-secondary)' }}>条目清单判断</span>
              <button
                type="button"
                disabled={listModules.length === 0}
                onClick={() => {
                  const firstMod = listModules[0];
                  if (!firstMod) return;
                  const next: ModuleListConditionCheck = { moduleId: firstMod.id, itemName: '' };
                  patch({ moduleListChecks: [...(value.moduleListChecks || []), next] });
                }}
                className="df-btn-ghost h-6 gap-0.5 px-1.5 text-[10px] disabled:opacity-40"
                style={{ color: 'var(--accent-primary)' }}
              >
                <Plus className="h-3 w-3" />
                <span>添加</span>
              </button>
            </div>
            {(value.moduleListChecks || []).map((lc, idx) => {
              const updateRow = (partial: Partial<ModuleListConditionCheck>) => {
                const list = [...(value.moduleListChecks || [])];
                list[idx] = { ...lc, ...partial };
                patch({ moduleListChecks: list });
              };
              return (
                <div key={idx} className="flex flex-wrap items-center gap-1 rounded-lg p-1.5" style={{ background: 'var(--bg-panel)' }}>
                  <DfSelect value={lc.moduleId} onChange={(next) => updateRow({ moduleId: next })} options={[...listModules.map((m) => ({ value: m.id, label: m.label })), ...(!listModules.some((m) => m.id === lc.moduleId) && lc.moduleId ? [{ value: lc.moduleId, label: `${lc.moduleId}(未定义)` }] : [])]} size="sm" />
                  <input
                    value={lc.itemName}
                    onChange={(e) => updateRow({ itemName: e.target.value })}
                    placeholder="条目名"
                    className="df-input h-7 min-w-[70px] flex-1 px-2 text-[10.5px]"
                  />
                  <input
                    type="number"
                    min={1}
                    value={lc.minCount ?? ''}
                    onChange={(e) => updateRow({ minCount: e.target.value !== '' ? Number(e.target.value) : undefined })}
                    placeholder="≥数"
                    className="df-input h-7 w-14 px-1 text-[10px]"
                  />
                  <label className="flex cursor-pointer items-center gap-1 text-[10px]">
                    <input
                      type="checkbox"
                      checked={Boolean(lc.absent)}
                      onChange={(e) => updateRow({ absent: e.target.checked || undefined })}
                    />
                    <span>缺失</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      const next = (value.moduleListChecks || []).filter((_, i) => i !== idx);
                      patch({ moduleListChecks: next.length ? next : undefined });
                    }}
                    className="df-btn-ghost h-6 w-6 p-0"
                    style={{ color: 'var(--accent-danger)' }}
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 6. 前置/排除指令（仅允许引用 once / until_resolved，防误配 persistent） */}
      {showDirectives && (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <div className="space-y-1">
            <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
              前置已触发剧情（单次或持续触发器）
            </span>
            <div className="flex flex-wrap gap-1">
              {trackableDirectives.map((d) => {
                const picked = (value.requiredDirectivesFired || []).includes(d.id);
                return (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() =>
                      patch({ requiredDirectivesFired: toggleInArray(value.requiredDirectivesFired, d.id) })
                    }
                    className="rounded px-1.5 py-0.5 text-[10px]"
                    style={{
                      background: picked ? 'var(--accent-secondary-soft)' : 'var(--bg-panel)',
                      color: picked ? 'var(--accent-secondary)' : 'var(--text-muted)',
                    }}
                  >
                    {picked ? '✓ ' : '+ '}
                    {d.title}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="space-y-1">
            <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
              排除已触发剧情（若已触发则不成立）
            </span>
            <div className="flex flex-wrap gap-1">
              {trackableDirectives.map((d) => {
                const picked = (value.excludedDirectivesFired || []).includes(d.id);
                return (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() =>
                      patch({ excludedDirectivesFired: toggleInArray(value.excludedDirectivesFired, d.id) })
                    }
                    className="rounded px-1.5 py-0.5 text-[10px]"
                    style={{
                      background: picked ? 'var(--accent-danger-soft)' : 'var(--bg-panel)',
                      color: picked ? 'var(--accent-danger)' : 'var(--text-muted)',
                    }}
                  >
                    {picked ? '✕ ' : '+ '}
                    {d.title}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* 7. 账本桶匹配（仅当存在 buckets 或已有配置时展示） */}
      {showBuckets && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[10.5px] font-medium" style={{ color: 'var(--text-secondary)' }}>账本记录匹配</span>
            <button
              type="button"
              onClick={() => {
                const next: EntityTriggerBucketMatch = {
                  bucketKey: meta.buckets[0]?.key || '',
                  includes: '',
                };
                patch({ requiredBucketMatches: [...(value.requiredBucketMatches || []), next] });
              }}
              className="df-btn-ghost h-6 gap-0.5 px-1.5 text-[10px]"
              style={{ color: 'var(--accent-primary)' }}
            >
              <Plus className="h-3 w-3" />
              <span>添加账本匹配</span>
            </button>
          </div>
          {(value.requiredBucketMatches || []).map((bm, idx) => (
            <div key={idx} className="flex items-center gap-1 rounded-lg p-1.5" style={{ background: 'var(--bg-panel)' }}>
              {(meta.buckets?.length ?? 0) > 0 ? (
                <DfSelect value={bm.bucketKey} onChange={(next) => {
                    const list = [...(value.requiredBucketMatches || [])];
                    list[idx] = { ...bm, bucketKey: next };
                    patch({ requiredBucketMatches: list });
                  }} options={[{ value: "", label: "选择账本" }, ...(meta.buckets || []).map((bucket) => ({ value: bucket.key, label: bucket.label })), ...(bm.bucketKey && !(meta.buckets || []).some((bucket) => bucket.key === bm.bucketKey) ? [{ value: bm.bucketKey, label: `${bm.bucketKey}（未定义）` }] : [])]} size="sm" className="w-28" />
              ) : (
                <input
                  value={bm.bucketKey}
                  onChange={(event) => {
                    const list = [...(value.requiredBucketMatches || [])];
                    list[idx] = { ...bm, bucketKey: event.target.value };
                    patch({ requiredBucketMatches: list });
                  }}
                  placeholder="账本标识"
                  className="df-input h-7 w-28 px-2 text-[10.5px]"
                />
              )}
              <input
                value={bm.entryKey || ''}
                onChange={(e) => {
                  const list = [...(value.requiredBucketMatches || [])];
                  list[idx] = { ...bm, entryKey: e.target.value || undefined };
                  patch({ requiredBucketMatches: list });
                }}
                placeholder="条目名(可选)"
                className="df-input h-7 w-28 px-2 text-[10.5px]"
              />
              <input
                value={bm.includes}
                onChange={(e) => {
                  const list = [...(value.requiredBucketMatches || [])];
                  list[idx] = { ...bm, includes: e.target.value };
                  patch({ requiredBucketMatches: list });
                }}
                placeholder="包含关键词"
                className="df-input h-7 flex-1 px-2 text-[10.5px]"
              />
              <button
                type="button"
                onClick={() => {
                  const next = (value.requiredBucketMatches || []).filter((_, i) => i !== idx);
                  patch({ requiredBucketMatches: next.length ? next : undefined });
                }}
                className="df-btn-ghost h-6 w-6 p-0"
                style={{ color: 'var(--accent-danger)' }}
              >
                <Trash2 className="h-3 w-3" />
              </button>
            </div>
          ))}

          <div className="flex items-center justify-between pt-1">
            <span className="text-[10.5px] font-medium" style={{ color: 'var(--text-secondary)' }}>排除的账本记录</span>
            <button
              type="button"
              onClick={() => {
                const next: EntityTriggerBucketMatch = {
                  bucketKey: meta.buckets[0]?.key || '',
                  includes: '',
                };
                patch({ excludedBucketMatches: [...(value.excludedBucketMatches || []), next] });
              }}
              className="df-btn-ghost h-6 gap-0.5 px-1.5 text-[10px]"
              style={{ color: 'var(--accent-primary)' }}
            >
              <Plus className="h-3 w-3" />
              <span>添加排除账本</span>
            </button>
          </div>
          {(value.excludedBucketMatches || []).map((bm, idx) => (
            <div key={idx} className="flex items-center gap-1 rounded-lg p-1.5" style={{ background: 'var(--bg-panel)' }}>
              {(meta.buckets?.length ?? 0) > 0 ? (
                <DfSelect value={bm.bucketKey} onChange={(next) => {
                    const list = [...(value.excludedBucketMatches || [])];
                    list[idx] = { ...bm, bucketKey: next };
                    patch({ excludedBucketMatches: list });
                  }} options={[{ value: "", label: "选择账本" }, ...(meta.buckets || []).map((bucket) => ({ value: bucket.key, label: bucket.label })), ...(bm.bucketKey && !(meta.buckets || []).some((bucket) => bucket.key === bm.bucketKey) ? [{ value: bm.bucketKey, label: `${bm.bucketKey}（未定义）` }] : [])]} size="sm" className="w-28" />
              ) : (
                <input
                  value={bm.bucketKey}
                  onChange={(event) => {
                    const list = [...(value.excludedBucketMatches || [])];
                    list[idx] = { ...bm, bucketKey: event.target.value };
                    patch({ excludedBucketMatches: list });
                  }}
                  placeholder="账本标识"
                  className="df-input h-7 w-28 px-2 text-[10.5px]"
                />
              )}
              <input
                value={bm.entryKey || ''}
                onChange={(e) => {
                  const list = [...(value.excludedBucketMatches || [])];
                  list[idx] = { ...bm, entryKey: e.target.value || undefined };
                  patch({ excludedBucketMatches: list });
                }}
                placeholder="条目名(可选)"
                className="df-input h-7 w-28 px-2 text-[10.5px]"
              />
              <input
                value={bm.includes}
                onChange={(e) => {
                  const list = [...(value.excludedBucketMatches || [])];
                  list[idx] = { ...bm, includes: e.target.value };
                  patch({ excludedBucketMatches: list });
                }}
                placeholder="包含关键词"
                className="df-input h-7 flex-1 px-2 text-[10.5px]"
              />
              <button
                type="button"
                onClick={() => {
                  const next = (value.excludedBucketMatches || []).filter((_, i) => i !== idx);
                  patch({ excludedBucketMatches: next.length ? next : undefined });
                }}
                className="df-btn-ghost h-6 w-6 p-0"
                style={{ color: 'var(--accent-danger)' }}
              >
                <Trash2 className="h-3 w-3" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export const ConditionSpecEditor: React.FC<Props> = ({
  label,
  description,
  value,
  onChange,
  meta,
  excludeDirectiveId,
  allowAnyOf = true,
  defaultExpanded = false,
}) => {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [draftRoot, setDraftRoot] = useState<AtomicCondition>(() => extractRootAtomic(value));
  const [draftBranches, setDraftBranches] = useState<AtomicCondition[]>(() => value?.anyOf || []);
  const lastEmittedRef = useRef<ConditionSpec | undefined>(value);

  useEffect(() => {
    if (value !== lastEmittedRef.current) {
      const shouldSync = shouldSyncConditionDraft(value, lastEmittedRef.current);
      lastEmittedRef.current = value;
      if (shouldSync) {
        setDraftRoot(extractRootAtomic(value));
        setDraftBranches(value?.anyOf || []);
      }
    }
  }, [value]);

  const summaryParts = useMemo(() => summarizeConditionSpec(value, meta), [value, meta]);

  const emitWithBranches = (nextRoot: AtomicCondition, nextBranches: AtomicCondition[]) => {
    const cleaned = cleanConditionSpec({ ...nextRoot, anyOf: nextBranches });
    lastEmittedRef.current = cleaned;
    onChange(cleaned);
  };

  return (
    <div className="df-surface overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-[11px] font-semibold"
          style={{ color: 'var(--accent-primary)' }}
        >
          {expanded ? <ChevronDown className="h-3.5 w-3.5 shrink-0" /> : <ChevronRight className="h-3.5 w-3.5 shrink-0" />}
          <span>{label}</span>
          {summaryParts.length > 0 ? (
            <span className="flex flex-wrap gap-1 font-normal">
              {summaryParts.slice(0, 4).map((p, i) => (
                <span
                  key={i}
                  className="rounded px-1.5 py-0.5 text-[11px]"
                  style={{ background: 'var(--bg-panel)', color: 'var(--text-secondary)' }}
                >
                  {p}
                </span>
              ))}
              {summaryParts.length > 4 && (
                <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  +{summaryParts.length - 4}
                </span>
              )}
            </span>
          ) : (
            <span className="text-[10px] font-normal" style={{ color: 'var(--text-muted)' }}>
              （未设条件 · 始终成立）
            </span>
          )}
        </button>

        {(summaryParts.length > 0 || draftBranches.length > 0 || hasAnyCondition(draftRoot)) && (
          <button
            type="button"
            onClick={() => {
              setDraftRoot({});
              setDraftBranches([]);
              lastEmittedRef.current = undefined;
              onChange(undefined);
            }}
            className="text-[10px] hover:underline"
            style={{ color: 'var(--accent-danger)' }}
          >
            清空条件
          </button>
        )}
      </div>

      {expanded && (
        <div className="space-y-3 border-t p-3" style={{ borderColor: 'var(--border-subtle)' }}>
          {description && (
            <p className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
              {description}
            </p>
          )}

          <AtomicConditionFields
            value={draftRoot}
            onChange={(nextAtom) => {
              setDraftRoot(nextAtom);
              emitWithBranches(nextAtom, draftBranches);
            }}
            meta={meta}
            excludeDirectiveId={excludeDirectiveId}
          />

          {/* 深度严格限 1 层的 anyOf OR 分支组 */}
          {allowAnyOf && (
            <div className="space-y-2 border-t pt-2.5" style={{ borderColor: 'var(--border-subtle)' }}>
              <div className="flex items-center justify-between">
                <span className="text-[10.5px] font-semibold" style={{ color: 'var(--accent-secondary)' }}>
                  满足以下任意一组即可（“或者”条件）
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const nextList = [...draftBranches, {}];
                    setDraftBranches(nextList);
                    emitWithBranches(draftRoot, nextList);
                  }}
                  className="df-btn-ghost h-6 gap-0.5 px-1.5 text-[10px]"
                  style={{ color: 'var(--accent-secondary)' }}
                >
                  <Plus className="h-3 w-3" />
                  <span>新增“或者”条件</span>
                </button>
              </div>
              {draftBranches.map((branch, bIdx) => (
                <div
                  key={bIdx}
                  className="space-y-2 rounded-xl border p-2.5"
                  style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-page)' }}
                >
                  <div className="flex items-center justify-between text-[10.5px]">
                    <span className="font-semibold" style={{ color: 'var(--accent-secondary)' }}>
                      第 {bIdx + 1} 组
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const nextList = draftBranches.filter((_, i) => i !== bIdx);
                        setDraftBranches(nextList);
                        emitWithBranches(draftRoot, nextList);
                      }}
                      className="df-btn-ghost h-6 px-1.5 text-[10px]"
                      style={{ color: 'var(--accent-danger)' }}
                    >
                      <Trash2 className="h-3 w-3" />
                      <span>移除分支</span>
                    </button>
                  </div>
                  <AtomicConditionFields
                    value={branch}
                    onChange={(nextBranch) => {
                      const nextList = draftBranches.map((b, i) => (i === bIdx ? nextBranch : b));
                      setDraftBranches(nextList);
                      emitWithBranches(draftRoot, nextList);
                    }}
                    meta={meta}
                    excludeDirectiveId={excludeDirectiveId}
                  />
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
