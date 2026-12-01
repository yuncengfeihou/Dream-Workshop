import React, { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Plus, Trash2 } from 'lucide-react';
import { hasAnyCondition } from '../../shared/world-capabilities.js';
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

type AtomicCondition = Omit<ConditionSpec, 'anyOf'>;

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
  { value: 'place', label: '据点' },
  { value: 'faction', label: '势力' },
  { value: 'item', label: '道具' },
  { value: 'rule', label: '规则' },
];

const WORLD_ENTITY_STATUSES: Array<{ value: WorldEntityStatus; label: string }> = [
  { value: 'active', label: '生效中' },
  { value: 'destroyed', label: '已覆灭' },
  { value: 'consumed', label: '已消耗' },
  { value: 'lost', label: '已遗失' },
  { value: 'sealed', label: '封印中' },
  { value: 'archived', label: '已归档' },
];

function splitCsv(raw: string): string[] {
  return Array.from(
    new Set(
      raw
        .split(/[,，、\n]+/)
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  );
}

const CsvTextInput: React.FC<{
  values?: string[];
  onCommit: (next?: string[]) => void;
  placeholder?: string;
  className?: string;
}> = ({ values, onCommit, placeholder, className }) => {
  const joined = (values || []).join(', ');
  const [draft, setDraft] = useState(joined);
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) setDraft(joined);
  }, [joined, focused]);

  return (
    <input
      value={draft}
      onFocus={() => setFocused(true)}
      onChange={(e) => {
        const nextRaw = e.target.value;
        setDraft(nextRaw);
        const parsed = splitCsv(nextRaw);
        onCommit(parsed.length ? parsed : undefined);
      }}
      onBlur={() => {
        setFocused(false);
        const parsed = splitCsv(draft);
        onCommit(parsed.length ? parsed : undefined);
        setDraft(parsed.join(', '));
      }}
      placeholder={placeholder}
      className={className}
    />
  );
};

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
  if (atom.worldEntityChecks?.length) out.worldEntityChecks = atom.worldEntityChecks;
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

export function summarizeConditionSpec(cond?: ConditionSpec): string[] {
  if (!cond) return [];
  const parts: string[] = [];
  if (cond.minElapsedDays !== undefined) parts.push(`已历≥${cond.minElapsedDays}日`);
  if (cond.maxElapsedDays !== undefined) parts.push(`已历≤${cond.maxElapsedDays}日`);
  if (cond.minPhase !== undefined) parts.push(`阶段≥${cond.minPhase}`);
  if (cond.maxPhase !== undefined) parts.push(`阶段≤${cond.maxPhase}`);
  if (cond.requiredRegions?.length) parts.push(`大区:${cond.requiredRegions.join('/')}`);
  if (cond.excludedRegions?.length) parts.push(`非大区:${cond.excludedRegions.join('/')}`);
  if (cond.metricChecks?.length) parts.push(`数值检定×${cond.metricChecks.length}`);
  if (cond.moduleKvChecks?.length) parts.push(`模块键值×${cond.moduleKvChecks.length}`);
  if (cond.moduleListChecks?.length) parts.push(`模块列表×${cond.moduleListChecks.length}`);
  if (cond.characterChecks?.length) parts.push(`角色状态×${cond.characterChecks.length}`);
  if (cond.worldEntityChecks?.length) parts.push(`实体状态×${cond.worldEntityChecks.length}`);
  if (cond.requiredDirectivesFired?.length) parts.push(`需前置指令×${cond.requiredDirectivesFired.length}`);
  if (cond.excludedDirectivesFired?.length) parts.push(`排除指令×${cond.excludedDirectivesFired.length}`);
  if (cond.requiredBucketMatches?.length) parts.push(`账本匹配×${cond.requiredBucketMatches.length}`);
  if (cond.excludedBucketMatches?.length) parts.push(`账本排除×${cond.excludedBucketMatches.length}`);
  if (cond.anyOf?.length) parts.push(`OR分支×${cond.anyOf.length}`);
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

  const patch = (partial: Partial<AtomicCondition>) => onChange({ ...value, ...partial });

  const toggleInArray = (arr: string[] | undefined, item: string): string[] | undefined => {
    const cur = arr || [];
    const next = cur.includes(item) ? cur.filter((x) => x !== item) : [...cur, item];
    return next.length > 0 ? next : undefined;
  };

  return (
    <div className="space-y-3 text-[11px]">
      {/* 1. 时间与阶段范围 */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <label className="flex flex-col gap-1">
          <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>最少已历天数</span>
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
          <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>最多已历天数</span>
          <input
            type="number"
            min={0}
            value={value.maxElapsedDays ?? ''}
            onChange={(e) => patch({ maxElapsedDays: e.target.value !== '' ? Number(e.target.value) : undefined })}
            placeholder="不限"
            className="df-input h-7 px-2 text-xs"
          />
        </label>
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
      </div>

      {/* 2. 大区门控 */}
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
                    className="rounded px-1.5 py-0.5 text-[9.5px]"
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

      {/* 3. 四作用域数值检定 */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <span className="text-[10.5px] font-medium" style={{ color: 'var(--text-secondary)' }}>
            数值检定（主角 / 角色 / 势力 / 模块）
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
                    ? meta.companionName || ''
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
              <select
                value={mc.scope}
                onChange={(e) => {
                  const nextScope = e.target.value as MetricConditionCheck['scope'];
                  updateRow({
                    scope: nextScope,
                    target: nextScope === 'protagonist' ? undefined : mc.target || '',
                  });
                }}
                className="df-input h-7 px-1.5 text-[11px] sm:col-span-2"
              >
                <option value="protagonist">主角</option>
                <option value="character">角色</option>
                <option value="faction">势力</option>
                <option value="module">模块</option>
              </select>
              {mc.scope === 'protagonist' ? (
                <div className="flex items-center px-1.5 text-[10.5px] sm:col-span-3" style={{ color: 'var(--text-muted)' }}>
                  {meta.protagonistName}
                </div>
              ) : mc.scope === 'module' ? (
                <select
                  value={mc.target || ''}
                  onChange={(e) => updateRow({ target: e.target.value })}
                  className="df-input h-7 px-1.5 text-[11px] sm:col-span-3"
                >
                  <option value="">选择 metric_map 模块</option>
                  {metricModules.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label} ({m.id})
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  value={mc.target || ''}
                  onChange={(e) => updateRow({ target: e.target.value })}
                  placeholder={mc.scope === 'character' ? '角色规范名' : '势力规范名'}
                  className="df-input h-7 px-2 text-[11px] sm:col-span-3"
                />
              )}
              {availableKeys.length > 0 ? (
                <select
                  value={mc.key}
                  onChange={(e) => updateRow({ key: e.target.value })}
                  className="df-input h-7 px-1.5 text-[11px] sm:col-span-3"
                >
                  <option value="">选择指标 key</option>
                  {availableKeys.map((k) => (
                    <option key={k.key} value={k.key}>
                      {k.label} ({k.key})
                    </option>
                  ))}
                  {mc.key && !availableKeys.some((k) => k.key === mc.key) && (
                    <option value={mc.key}>{mc.key}</option>
                  )}
                </select>
              ) : (
                <input
                  value={mc.key}
                  onChange={(e) => updateRow({ key: e.target.value })}
                  placeholder="指标 key"
                  className="df-input h-7 px-2 text-[11px] sm:col-span-3"
                />
              )}
              <select
                value={mc.op}
                onChange={(e) => updateRow({ op: e.target.value as MetricCompareOp })}
                className="df-input h-7 px-1 text-[11px] sm:col-span-2"
              >
                {COMPARE_OPS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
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

      {/* 4. 角色与动态世界实体条件 */}
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        {/* 角色状态检查 */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[10.5px] font-medium" style={{ color: 'var(--text-secondary)' }}>角色生死/状态</span>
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
              <select
                value={cc.status}
                onChange={(e) => {
                  const list = [...(value.characterChecks || [])];
                  list[idx] = { ...cc, status: e.target.value as LifeStatus };
                  patch({ characterChecks: list });
                }}
                className="df-input h-7 px-1.5 text-[11px]"
              >
                {LIFE_STATUSES.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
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

        {/* 世界实体检查 */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[10.5px] font-medium" style={{ color: 'var(--text-secondary)' }}>道具/势力/据点/规则状态</span>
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
            return (
              <div key={idx} className="space-y-1 rounded-lg p-1.5" style={{ background: 'var(--bg-panel)' }}>
                <div className="flex items-center gap-1">
                  <select
                    value={wc.kind || ''}
                    onChange={(e) => updateRow({ kind: (e.target.value || undefined) as WorldEntityKind | undefined })}
                    className="df-input h-7 px-1 text-[10.5px]"
                  >
                    <option value="">任意类</option>
                    {WORLD_ENTITY_KINDS.map((k) => (
                      <option key={k.value} value={k.value}>{k.label}</option>
                    ))}
                  </select>
                  <input
                    value={wc.name}
                    onChange={(e) => updateRow({ name: e.target.value })}
                    placeholder="实体规范名"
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
                  <select
                    value={wc.status || ''}
                    onChange={(e) => updateRow({ status: (e.target.value || undefined) as WorldEntityStatus | undefined })}
                    className="df-input h-6 px-1 text-[10px]"
                  >
                    <option value="">状态不限(默认非覆灭)</option>
                    {WORLD_ENTITY_STATUSES.map((s) => (
                      <option key={s.value} value={s.value}>{s.label}</option>
                    ))}
                  </select>
                  <input
                    value={wc.owner || ''}
                    onChange={(e) => updateRow({ owner: e.target.value || undefined })}
                    placeholder="持有者(可选)"
                    className="df-input h-6 w-24 px-1.5 text-[10px]"
                  />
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
      </div>

      {/* 5. 自定义模块键值/列表检查 */}
      {(kvModules.length > 0 || listModules.length > 0 || (value.moduleKvChecks?.length ?? 0) > 0 || (value.moduleListChecks?.length ?? 0) > 0) && (
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[10.5px] font-medium" style={{ color: 'var(--text-secondary)' }}>模块键值检查 (kv_map)</span>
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
                    <select
                      value={kv.moduleId}
                      onChange={(e) => updateRow({ moduleId: e.target.value })}
                      className="df-input h-7 flex-1 px-1.5 text-[10.5px]"
                    >
                      {kvModules.map((m) => (
                        <option key={m.id} value={m.id}>{m.label}</option>
                      ))}
                      {!mod && <option value={kv.moduleId}>{kv.moduleId}</option>}
                    </select>
                    {mod?.fields?.length ? (
                      <select
                        value={kv.key}
                        onChange={(e) => updateRow({ key: e.target.value })}
                        className="df-input h-7 flex-1 px-1.5 text-[10.5px]"
                      >
                        <option value="">字段</option>
                        {mod.fields.map((f) => (
                          <option key={f.key} value={f.key}>{f.label} ({f.key})</option>
                        ))}
                      </select>
                    ) : (
                      <input
                        value={kv.key}
                        onChange={(e) => updateRow({ key: e.target.value })}
                        placeholder="key"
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
              <span className="text-[10.5px] font-medium" style={{ color: 'var(--text-secondary)' }}>模块列表检查 (item_list)</span>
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
                  <select
                    value={lc.moduleId}
                    onChange={(e) => updateRow({ moduleId: e.target.value })}
                    className="df-input h-7 px-1.5 text-[10.5px]"
                  >
                    {listModules.map((m) => (
                      <option key={m.id} value={m.id}>{m.label}</option>
                    ))}
                    {!listModules.some((m) => m.id === lc.moduleId) && lc.moduleId && (
                      <option value={lc.moduleId}>{lc.moduleId} (未定义)</option>
                    )}
                  </select>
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
      {(trackableDirectives.length > 0 ||
        (value.requiredDirectivesFired?.length ?? 0) > 0 ||
        (value.excludedDirectivesFired?.length ?? 0) > 0) && (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <div className="space-y-1">
            <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
              前置已触发指令（仅 once / until_resolved）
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
              排除已触发指令（若已触发则不成立）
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
      {((meta.buckets?.length ?? 0) > 0 || (value.requiredBucketMatches?.length ?? 0) > 0) && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[10.5px] font-medium" style={{ color: 'var(--text-secondary)' }}>账本桶条件匹配</span>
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
              <input
                value={bm.bucketKey}
                onChange={(e) => {
                  const list = [...(value.requiredBucketMatches || [])];
                  list[idx] = { ...bm, bucketKey: e.target.value };
                  patch({ requiredBucketMatches: list });
                }}
                placeholder="桶 key"
                className="df-input h-7 w-28 px-2 text-[10.5px]"
              />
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
  const summaryParts = useMemo(() => summarizeConditionSpec(value), [value]);
  const curVal: ConditionSpec = value || {};

  const emit = (next: ConditionSpec) => {
    onChange(cleanConditionSpec(next));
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
                  className="rounded px-1.5 py-0.5 text-[9.5px]"
                  style={{ background: 'var(--bg-panel)', color: 'var(--text-secondary)' }}
                >
                  {p}
                </span>
              ))}
              {summaryParts.length > 4 && (
                <span className="text-[9.5px]" style={{ color: 'var(--text-muted)' }}>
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

        {summaryParts.length > 0 && (
          <button
            type="button"
            onClick={() => onChange(undefined)}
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
            value={curVal}
            onChange={(nextAtom) => emit({ ...nextAtom, anyOf: curVal.anyOf })}
            meta={meta}
            excludeDirectiveId={excludeDirectiveId}
          />

          {/* 深度严格限 1 层的 anyOf OR 分支组 */}
          {allowAnyOf && (
            <div className="space-y-2 border-t pt-2.5" style={{ borderColor: 'var(--border-subtle)' }}>
              <div className="flex items-center justify-between">
                <span className="text-[10.5px] font-semibold" style={{ color: 'var(--accent-secondary)' }}>
                  可选 OR 分支组（anyOf · 满足任一分支即可，深度严格限 1 层）
                </span>
                <button
                  type="button"
                  onClick={() => emit({ ...curVal, anyOf: [...(curVal.anyOf || []), { minElapsedDays: 0 }] })}
                  className="df-btn-ghost h-6 gap-0.5 px-1.5 text-[10px]"
                  style={{ color: 'var(--accent-secondary)' }}
                >
                  <Plus className="h-3 w-3" />
                  <span>新增 OR 分支</span>
                </button>
              </div>
              {(curVal.anyOf || []).map((branch, bIdx) => (
                <div
                  key={bIdx}
                  className="space-y-2 rounded-xl border p-2.5"
                  style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-page)' }}
                >
                  <div className="flex items-center justify-between text-[10.5px]">
                    <span className="font-semibold" style={{ color: 'var(--accent-secondary)' }}>
                      OR 分支 #{bIdx + 1}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const next = (curVal.anyOf || []).filter((_, i) => i !== bIdx);
                        emit({ ...curVal, anyOf: next.length ? next : undefined });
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
                      const list = [...(curVal.anyOf || [])];
                      list[bIdx] = nextBranch;
                      emit({ ...curVal, anyOf: list });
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
