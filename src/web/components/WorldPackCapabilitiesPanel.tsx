import React, { useMemo, useState } from 'react';
import { DfSelect } from './DfSelect.js';
import {
  Gauge,
  History,
  Hourglass,
  Image as ImageIcon,
  Layers,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import { api, assetUrl } from '../api.js';
import { resolveWorldCapabilities } from '../../shared/world-capabilities.js';
import { CsvTextInput } from './CsvTextInput.js';
import { WORLD_ENTITY_KIND_LABELS } from '../domainLabels.js';
import { DfSwitch } from './DfSwitch.js';
import { WorldPackCalendarConfigEditor } from './WorldPackCalendarConfigEditor.js';
import type {
  CustomMeterDef,
  WorldEntityKind,
  WorldPackCapabilities,
  WorldPackMeta,
  WorldPackScenario,
  WorldRegionDef,
} from '../../shared/types.js';

interface Props {
  meta: WorldPackMeta;
  scenarios?: WorldPackScenario[];
  savedRegionAssets?: Record<string, string>;
  savedRegionNames?: string[];
  regionAssetsDraft?: Record<string, string>;
  onChange: (next: WorldPackMeta) => void;
  onRegionAssetsDraftChange?: (next: Record<string, string>) => void;
  onVisualAssetsSaved?: (
    updatedMeta: WorldPackMeta,
    draftSync?: { key: string; value: string | null } | { replaceAll: Record<string, string> },
  ) => Promise<void> | void;
  onError?: (stage: string, title: string, err: unknown) => void;
  onToast?: (message: string) => void;
  onlyCard?: 'metrics' | 'time_world' | 'world_entities';
}

const WORLD_ENTITY_KIND_OPTIONS: Array<{ kind: WorldEntityKind; label: string; hint: string }> = [
  { kind: 'place', label: WORLD_ENTITY_KIND_LABELS.place, hint: '可随剧情新增/损毁的关键场所，自动纳入大区反查' },
  { kind: 'faction', label: WORLD_ENTITY_KIND_LABELS.faction, hint: '门派、帮会、机构兴衰与势力数值承载体' },
  { kind: 'item', label: WORLD_ENTITY_KIND_LABELS.item, hint: '钥匙、信物、装备，主角持有时跨大区随行' },
  { kind: 'rule', label: WORLD_ENTITY_KIND_LABELS.rule, hint: '当前大区生效的动态守则免提及常驻展开原文' },
];

const COLOR_OPTIONS: Array<{ value: NonNullable<CustomMeterDef['color']>; label: string }> = [
  { value: 'gold', label: '主色/金' },
  { value: 'jade', label: '青玉/辅色' },
  { value: 'crimson', label: '绯红/警示' },
  { value: 'neutral', label: '中性灰白' },
];

type MeterEditorDef = Omit<CustomMeterDef, 'maxIncreasePerTurn' | 'maxDecreasePerTurn'> & {
  maxIncreasePerTurn?: number | null;
  maxDecreasePerTurn?: number | null;
};

function MeterListEditor(props: {
  title: string;
  subtitle: string;
  meters: MeterEditorDef[];
  onChange: (next: MeterEditorDef[]) => void;
}) {
  const { title, subtitle, meters, onChange } = props;
  const [advancedOpen, setAdvancedOpen] = useState<Record<number, boolean>>({});

  const updateAt = (idx: number, patch: Partial<MeterEditorDef>) => {
    const next = [...meters];
    next[idx] = { ...next[idx], ...patch };
    onChange(next);
  };

  return (
    <div className="df-surface space-y-2.5 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-xs font-semibold" style={{ color: 'var(--text-main)' }}>{title}</div>
          <div className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>{subtitle}</div>
        </div>
        <button
          type="button"
          onClick={() =>
            onChange([
              ...meters,
              {
                key: `meter_${meters.length + 1}`,
                label: '新数值条',
                min: 0,
                max: 100,
                defaultValue: 50,
                color: 'gold',
                allowChroniclerDecrease: true,
                showInPrompt: true,
              },
            ])
          }
          className="df-btn h-7 px-2.5 text-[11px]"
        >
          <Plus className="h-3 w-3" />
          <span>添加数值条</span>
        </button>
      </div>

      {meters.length === 0 ? (
        <div className="rounded-lg px-2.5 py-2 text-[11px]" style={{ background: 'var(--bg-panel)', color: 'var(--text-muted)' }}>
          尚未定义数值条，点击右上角「添加数值条」配置。
        </div>
      ) : (
        <div className="space-y-2">
          {meters.map((m, idx) => (
            <div key={idx} className="space-y-2 rounded-xl p-2.5 text-[11px]" style={{ background: 'var(--bg-panel)' }}>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <label className="flex flex-col gap-0.5">
                  <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>显示名称</span>
                  <input
                    value={m.label}
                    onChange={(e) => updateAt(idx, { label: e.target.value })}
                    className="df-input h-7 min-w-0 px-2 text-[11px]"
                  />
                </label>
                <label className="flex flex-col gap-0.5">
                  <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>最小值</span>
                  <input
                    type="number"
                    value={m.min ?? ''}
                    onChange={(e) => updateAt(idx, { min: e.target.value !== '' ? Number(e.target.value) : undefined })}
                    className="df-input h-7 min-w-0 px-2 text-[11px]"
                  />
                </label>
                <label className="flex flex-col gap-0.5">
                  <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>最大值</span>
                  <input
                    type="number"
                    value={m.max ?? ''}
                    onChange={(e) => updateAt(idx, { max: e.target.value !== '' ? Number(e.target.value) : undefined })}
                    className="df-input h-7 min-w-0 px-2 text-[11px]"
                  />
                </label>
                <label className="flex flex-col gap-0.5">
                  <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>默认初值</span>
                  <input
                    type="number"
                    value={m.defaultValue ?? ''}
                    onChange={(e) =>
                      updateAt(idx, { defaultValue: e.target.value !== '' ? Number(e.target.value) : undefined })
                    }
                    className="df-input h-7 min-w-0 px-2 text-[11px]"
                  />
                </label>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setAdvancedOpen((prev) => ({ ...prev, [idx]: !prev[idx] }))}
                  className="df-btn-ghost h-7 px-2 text-[10.5px]"
                  aria-expanded={Boolean(advancedOpen[idx])}
                >
                  {advancedOpen[idx] ? '收起高级项' : '更多高级项'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onChange(meters.filter((_, i) => i !== idx));
                    setAdvancedOpen((prev) => {
                      const next: Record<number, boolean> = {};
                      for (const [k, v] of Object.entries(prev)) {
                        const ki = Number(k);
                        if (ki < idx && v) next[ki] = true;
                        else if (ki > idx && v) next[ki - 1] = true;
                      }
                      return next;
                    });
                  }}
                  className="df-btn-ghost h-7 w-7 shrink-0 p-0"
                  style={{ color: 'var(--accent-danger)' }}
                  title="删除此数值条"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
              {advancedOpen[idx] && (
                <div className="space-y-2 border-t pt-2" style={{ borderColor: 'var(--border-subtle)' }}>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    <label className="flex flex-col gap-0.5">
                      <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>高级标识</span>
                      <input
                        value={m.key}
                        onChange={(e) => updateAt(idx, { key: e.target.value.replace(/\s+/g, '_') })}
                        className="df-input h-7 min-w-0 px-2 font-mono text-[11px]"
                      />
                    </label>
                    <label className="flex flex-col gap-0.5">
                      <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>单位（可选）</span>
                      <input
                        value={m.unit || ''}
                        onChange={(e) => updateAt(idx, { unit: e.target.value || undefined })}
                        placeholder="如 HP/%"
                        className="df-input h-7 min-w-0 px-2 text-[11px]"
                      />
                    </label>
                    <DfSelect value={m.color || 'gold'} onChange={(next) => updateAt(idx, { color: next as CustomMeterDef['color'] })} options={[...COLOR_OPTIONS.map((c) => ({ value: c.value, label: c.label }))]} size="sm" />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="flex flex-col gap-0.5">
                      <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>单回合增幅上限</span>
                      <input
                        type="number"
                        min="0"
                        step="any"
                        value={m.maxIncreasePerTurn ?? ''}
                        onChange={(e) => updateAt(idx, { maxIncreasePerTurn: e.target.value === '' ? null : Number(e.target.value) })}
                        className="df-input h-7 min-w-0 px-2 text-[11px]"
                      />
                    </label>
                    <label className="flex flex-col gap-0.5">
                      <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>单回合减幅上限</span>
                      <input
                        type="number"
                        min="0"
                        step="any"
                        value={m.maxDecreasePerTurn ?? ''}
                        onChange={(e) => updateAt(idx, { maxDecreasePerTurn: e.target.value === '' ? null : Number(e.target.value) })}
                        className="df-input h-7 min-w-0 px-2 text-[11px]"
                      />
                    </label>
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    <label className="flex cursor-pointer items-center gap-1.5 text-[10.5px]">
                      <input
                        type="checkbox"
                        checked={m.allowChroniclerDecrease !== false}
                        onChange={(e) => updateAt(idx, { allowChroniclerDecrease: e.target.checked })}
                      />
                      <span>允许剧情自动扣减</span>
                    </label>
                    <label className="flex cursor-pointer items-center gap-1.5 text-[10.5px]">
                      <input
                        type="checkbox"
                        checked={m.showInPrompt !== false}
                        onChange={(e) => updateAt(idx, { showInPrompt: e.target.checked })}
                      />
                      <span>写正文时展示给 AI</span>
                    </label>
                  </div>
                  <input
                    value={m.description || ''}
                    onChange={(e) => updateAt(idx, { description: e.target.value || undefined })}
                    placeholder="什么时候会增减的说明（可选）"
                    className="df-input h-7 w-full px-2 text-[10.5px]"
                  />
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function CapabilityCard(props: {
  cardKey: string;
  icon: React.ComponentType<{ className?: string; style?: React.CSSProperties }>;
  title: string;
  description: string;
  enabled: boolean;
  badge?: string;
  children: React.ReactNode;
}) {
  const Icon = props.icon;
  return (
    <section
      data-mechanics-card={props.cardKey}
      className="df-card space-y-3 p-3.5 sm:p-4"
      style={{
        borderColor: props.enabled ? 'var(--border-strong)' : 'var(--border-subtle)',
      }}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 items-start gap-2">
          <Icon
            className="mt-0.5 h-4 w-4 shrink-0"
            style={{ color: props.enabled ? 'var(--accent-primary)' : 'var(--text-muted)' }}
          />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold" style={{ color: 'var(--text-main)' }}>
              <span>{props.title}</span>
              <span
                className="df-pill h-4.5 px-1.5 text-[10px] font-medium"
                style={{
                  background: props.enabled ? 'var(--accent-secondary-soft)' : 'var(--bg-elevated)',
                  color: props.enabled ? 'var(--accent-secondary)' : 'var(--text-muted)',
                }}
              >
                {props.enabled ? '已开启' : '已关闭'}
              </span>
              {props.badge && (
                <span className="df-pill h-4.5 px-1.5 text-[10px] font-medium" style={{ background: 'var(--bg-elevated)', color: 'var(--text-muted)' }}>
                  {props.badge}
                </span>
              )}
            </div>
            <p className="mt-0.5 text-[10.5px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
              {props.description}
            </p>
          </div>
        </div>
      </div>
      {props.children}
    </section>
  );
}

export const WorldPackCapabilitiesPanel: React.FC<Props> = ({
  meta,
  scenarios = [],
  savedRegionAssets,
  savedRegionNames,
  regionAssetsDraft,
  onChange,
  onRegionAssetsDraftChange,
  onVisualAssetsSaved,
  onError,
  onToast,
  onlyCard,
}) => {
  const [regionBusyKey, setRegionBusyKey] = useState<string | null>(null);
  const [regionNameDrafts, setRegionNameDrafts] = useState<Record<string, string>>({});
  const [offRetainedOpen, setOffRetainedOpen] = useState<Record<string, boolean>>({});
  const assetsMap = regionAssetsDraft ?? savedRegionAssets ?? meta.uiConfig?.regionAssets ?? {};

  const caps = resolveWorldCapabilities(meta);
  const rawCaps: WorldPackCapabilities = meta.capabilities || {};

  const patchCaps = (partial: Partial<WorldPackCapabilities>) => {
    onChange({
      ...meta,
      capabilities: {
        ...rawCaps,
        ...partial,
      },
    });
  };

  const patchMeters = (
    key: 'meters' | 'characterMetrics' | 'factionMetrics',
    meters: MeterEditorDef[],
    capabilities: WorldPackCapabilities = rawCaps,
  ) => {
    const next = { ...meta, capabilities };
    Object.assign(next, { [key]: meters });
    onChange(next);
  };

  const toggleWorldEntityKind = (kind: WorldEntityKind) => {
    const curKinds = new Set(rawCaps.worldEntities?.kinds || []);
    if (curKinds.has(kind)) curKinds.delete(kind);
    else curKinds.add(kind);
    patchCaps({
      worldEntities: {
        enabled: rawCaps.worldEntities?.enabled === true,
        kinds: [...curKinds],
      },
    });
  };

  const phaseEntries = Object.entries(meta.phaseNames || {})
    .map(([k, v]) => [Number(k), v] as const)
    .filter(([k]) => Number.isFinite(k))
    .sort((a, b) => a[0] - b[0]);

  const regions: WorldRegionDef[] = meta.regions || [];
  const declaredRegionNames = useMemo(
    () => new Set(regions.map((r) => (r.name || '').trim()).filter(Boolean)),
    [regions],
  );
  const orphanAssetKeys = Object.keys(assetsMap).filter((key) => !declaredRegionNames.has(key.trim()));

  const setAssetsDraft = (next: Record<string, string>) => {
    onRegionAssetsDraftChange?.(next);
  };

  const persistAssetsImmediate = async (
    nextAssets: Record<string, string>,
    toastMsg: string,
    draftSync?: { key: string; value: string | null } | { replaceAll: Record<string, string> },
  ) => {
    const { meta: updated } = await api.updateWorldPackMeta(meta.id, {
      uiConfig: { regionAssets: nextAssets },
    });
    await onVisualAssetsSaved?.(updated, draftSync);
    onToast?.(toastMsg);
  };

  const handleUploadRegionBackdrop = async (regionName: string, file: File) => {
    const targetName = regionName.trim();
    if (!targetName) {
      onToast?.('请先填写大区名称后再上传背景');
      return;
    }
    setRegionBusyKey(`upload:${targetName}`);
    try {
      const { asset } = await api.uploadAsset(meta.id, file);
      const nextDraft = { ...assetsMap, [targetName]: asset.id };
      setAssetsDraft(nextDraft);
      const isSavedRegion = savedRegionNames === undefined || savedRegionNames.includes(targetName);
      if (isSavedRegion) {
        const basePersisted = savedRegionAssets ?? meta.uiConfig?.regionAssets ?? {};
        const nextPersisted = { ...basePersisted, [targetName]: asset.id };
        await persistAssetsImmediate(
          nextPersisted,
          `大区「${targetName}」背景已上传并生效`,
          { key: targetName, value: asset.id },
        );
      } else {
        onToast?.(`大区「${targetName}」背景已上传至草稿，请点击底部「校验并保存」随大区一并落盘`);
      }
    } catch (err) {
      onError?.('地理大区', '上传大区背景失败', err);
    } finally {
      setRegionBusyKey(null);
    }
  };

  const handleRemoveRegionBackdrop = async (regionName: string) => {
    setRegionBusyKey(`remove:${regionName}`);
    try {
      const nextDraft = { ...assetsMap };
      delete nextDraft[regionName];
      setAssetsDraft(nextDraft);
      const basePersisted = savedRegionAssets ?? meta.uiConfig?.regionAssets ?? {};
      if (regionName in basePersisted) {
        const nextPersisted = { ...basePersisted };
        delete nextPersisted[regionName];
        await persistAssetsImmediate(
          nextPersisted,
          `已移除大区「${regionName}」背景`,
          { key: regionName, value: null },
        );
      } else {
        onToast?.(`已从草稿移除大区「${regionName}」背景`);
      }
    } catch (err) {
      onError?.('地理大区', '移除大区背景失败', err);
    } finally {
      setRegionBusyKey(null);
    }
  };

  const handleCleanupOrphanBackdrops = async () => {
    if (orphanAssetKeys.length === 0) {
      onToast?.('没有可清理的失效大区背景');
      return;
    }
    setRegionBusyKey('cleanup:orphans');
    try {
      const cleanedDraft: Record<string, string> = {};
      for (const [key, value] of Object.entries(assetsMap)) {
        if (declaredRegionNames.has(key.trim())) cleanedDraft[key] = value;
      }
      setAssetsDraft(cleanedDraft);
      const basePersisted = savedRegionAssets ?? meta.uiConfig?.regionAssets ?? {};
      const protectedSavedNames = savedRegionNames ? new Set(savedRegionNames) : declaredRegionNames;
      const nextPersisted: Record<string, string> = {};
      let serverOrphanCount = 0;
      for (const [key, value] of Object.entries(basePersisted)) {
        const cleanKey = key.trim();
        if (declaredRegionNames.has(cleanKey) || protectedSavedNames.has(cleanKey)) {
          nextPersisted[key] = value;
        } else {
          serverOrphanCount += 1;
        }
      }
      if (serverOrphanCount > 0) {
        await persistAssetsImmediate(
          nextPersisted,
          `已清理 ${orphanAssetKeys.length} 张失效大区背景`,
          { replaceAll: cleanedDraft },
        );
      } else {
        onToast?.(`已清理 ${orphanAssetKeys.length} 张失效大区背景`);
      }
    } catch (err) {
      onError?.('地理大区', '清理失效大区背景失败', err);
    } finally {
      setRegionBusyKey(null);
    }
  };

  const migrateRegionAssets = (
    oldName: string,
    newName: string,
  ): Record<string, string> => {
    const next = { ...assetsMap };
    if (!oldName) {
      if (newName) {
        // 新命名区域没有历史背景可迁移
      }
      return next;
    }
    const asset = next[oldName];
    delete next[oldName];
    if (asset && newName && !next[newName]) {
      next[newName] = asset;
    }
    return next;
  };

  const commitRegionRename = (region: WorldRegionDef, rawDraft: string) => {
    const oldName = (region.name || '').trim();
    const newName = rawDraft.trim();
    setRegionNameDrafts((prev) => {
      const next = { ...prev };
      delete next[region.id];
      return next;
    });
    if (!newName || newName === oldName) return;
    if (regions.some((r) => r.id !== region.id && (r.name || '').trim() === newName)) {
      onToast?.(`大区「${newName}」已存在，已保留原名「${oldName}」`);
      return;
    }
    const nextRegions = regions.map((r) => (r.id === region.id ? { ...r, name: newName } : r));
    onChange({ ...meta, regions: nextRegions });
    if (oldName && oldName in assetsMap) {
      setAssetsDraft(migrateRegionAssets(oldName, newName));
    }
  };

  const deleteRegion = (region: WorldRegionDef) => {
    const cleanName = (region.name || '').trim();
    onChange({ ...meta, regions: regions.filter((r) => r.id !== region.id) });
    if (cleanName && cleanName in assetsMap) {
      const nextAssets = { ...assetsMap };
      delete nextAssets[cleanName];
      setAssetsDraft(nextAssets);
    }
    if (cleanName && scenarios.length > 0) {
      const affected = scenarios
        .filter((sc) => {
          const st = sc.initialState;
          if (st.world.region?.trim() === cleanName) return true;
          if (Object.values(st.characters || {}).some((ch) => ch.region?.trim() === cleanName)) return true;
          if (Object.values(st.worldEntities || {}).some((we) => we.region?.trim() === cleanName)) return true;
          return false;
        })
        .map((sc) => sc.title);
      if (affected.length > 0) {
        onToast?.(`已删除大区「${cleanName}」（已清理背景图）；以下场景初始态仍引用该大区：${affected.join('、')}`);
      }
    }
  };

  const renderPhaseList = () => (
    <div className="space-y-1.5">
      {phaseEntries.map(([num, label]) => (
        <div key={num} className="flex items-center gap-2 rounded-lg p-1.5 text-xs" style={{ background: 'var(--bg-panel)' }}>
          <span className="w-14 shrink-0 text-center font-mono text-[11px]" style={{ color: 'var(--accent-primary)' }}>
            阶段 {num}
          </span>
          <input
            value={label}
            onChange={(e) =>
              onChange({
                ...meta,
                phaseNames: { ...meta.phaseNames, [num]: e.target.value },
              })
            }
            className="df-input h-7 min-w-0 flex-1 px-2 text-xs"
          />
          {phaseEntries.length > 1 && (
            <button
              type="button"
              onClick={() => {
                const next = { ...meta.phaseNames };
                delete next[num];
                onChange({ ...meta, phaseNames: next });
              }}
              className="df-btn-ghost h-7 w-7 shrink-0 p-0"
              style={{ color: 'var(--accent-danger)' }}
              aria-label={`删除阶段 ${num}`}
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      ))}
    </div>
  );

  return (
    <div className={onlyCard ? '' : 'space-y-3'}>
      {/* ==================== 卡 1：数值与属性 ==================== */}
      {(!onlyCard || onlyCard === 'metrics') && (
      <CapabilityCard
        cardKey="metrics"
        icon={Gauge}
        title="数值与属性"
        description="主角、角色与势力的数值条；开启对应开关才展开配置，关闭保留历史草稿。"
        enabled={caps.protagonistMetrics || caps.characterMetrics || caps.factionMetrics}
      >
        <div className="grid grid-cols-1 gap-3 2xl:grid-cols-3">
          {(
            [
              {
                scope: 'protagonist' as const,
                key: 'meters' as const,
                title: '主角数值',
                subtitle: '如生命值、理智、信用点、金币等主角专属数值',
                enabled: caps.protagonistMetrics,
                meters: meta.meters,
              },
              {
                scope: 'character' as const,
                key: 'characterMetrics' as const,
                title: '角色数值',
                subtitle: '如好感度、信任度、默契；自动套用到所有登场角色',
                enabled: caps.characterMetrics,
                meters: meta.characterMetrics || [],
              },
              {
                scope: 'faction' as const,
                key: 'factionMetrics' as const,
                title: '势力数值',
                subtitle: '如势力实力、声望、控制度，按势力名称归属',
                enabled: caps.factionMetrics,
                meters: meta.factionMetrics || [],
              },
            ]
          ).map((scopeDef) => {
            const retainedOpen = Boolean(offRetainedOpen[scopeDef.key]);
            const editorVisible = scopeDef.enabled || (retainedOpen && scopeDef.meters.length > 0);
            return (
              <div
                key={scopeDef.key}
                className="flex min-w-0 flex-col gap-2 rounded-xl border p-3"
                style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-panel)' }}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[11.5px] font-semibold" style={{ color: 'var(--text-main)' }}>
                      {scopeDef.title}
                      <span className="ml-1.5 font-mono text-[10px]" style={{ color: 'var(--text-muted)' }}>
                        ({scopeDef.meters.length})
                      </span>
                    </div>
                    <div className="mt-0.5 text-[10px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                      {scopeDef.subtitle}
                    </div>
                  </div>
                  <DfSwitch
                    checked={scopeDef.enabled}
                    onChange={(checked) =>
                      patchCaps({
                        entityMetrics: {
                          ...(rawCaps.entityMetrics || {}),
                          [scopeDef.scope]: checked,
                        },
                      })
                    }
                    ariaLabel={`开启${scopeDef.title}`}
                  />
                </div>
                {!scopeDef.enabled && scopeDef.meters.length > 0 && (
                  <div className="flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-[10.5px]" style={{ background: 'var(--bg-elevated)', color: 'var(--text-muted)' }}>
                    <span>已关闭（保留配置）</span>
                    <button
                      type="button"
                      onClick={() =>
                        setOffRetainedOpen((prev) => ({ ...prev, [scopeDef.key]: !prev[scopeDef.key] }))
                      }
                      className="df-btn-ghost h-5 px-1.5 text-[10px]"
                      style={{ color: 'var(--accent-primary)' }}
                    >
                      {retainedOpen ? '收起保留配置' : '展开清理保留配置'}
                    </button>
                  </div>
                )}
                {editorVisible && (
                  <MeterListEditor
                    title={`${scopeDef.title}条`}
                    subtitle={scopeDef.enabled ? scopeDef.subtitle : '开关已关闭：仅用于清理保留配置，编辑不会重新开启开关'}
                    meters={scopeDef.meters}
                    onChange={(meters) => patchMeters(scopeDef.key, meters, rawCaps)}
                  />
                )}
              </div>
            );
          })}
        </div>
      </CapabilityCard>
      )}

      {/* ==================== 卡 2：时间、阶段与大区 ==================== */}
      {(!onlyCard || onlyCard === 'time_world') && (
      <CapabilityCard
        cardKey="time_world"
        icon={Hourglass}
        title="时间、阶段与大区"
        description="纪年算岁、剧情阶段、多地图大区与分大区场景背景；原著改编可开启小说参考剧情轨。"
        enabled={caps.calendarAging || caps.storyPhases || caps.regions || caps.referenceTimeline}
      >
        <div className="space-y-3">
          {/* 纪年算岁 */}
          <div className="rounded-xl border p-3" style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-panel)' }}>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="text-[11.5px] font-semibold" style={{ color: 'var(--text-main)' }}>纪年算岁与名分</div>
                <div className="mt-0.5 text-[10.5px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                  跨年自动推算人物年龄、子嗣与职称名分；短周期作品可保持关闭。
                </div>
              </div>
              <DfSwitch
                checked={caps.calendarAging}
                onChange={(checked) => patchCaps({ calendarAging: checked })}
                ariaLabel="开启纪年算岁与名分"
              />
            </div>
            {caps.calendarAging ? (
              <div className="mt-3">
                <WorldPackCalendarConfigEditor meta={meta} onChange={onChange} />
              </div>
            ) : (
              <div className="mt-2 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                已关闭（保留配置）：关闭后不渲染年龄标尺与子嗣名分，历史年表配置仍保留。
              </div>
            )}
          </div>

          {/* 多幕阶段 */}
          <div className="rounded-xl border p-3" style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-panel)' }}>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="text-[11.5px] font-semibold" style={{ color: 'var(--text-main)' }}>多幕剧情阶段</div>
                <div className="mt-0.5 text-[10.5px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                  按阶段解锁词条与剧情触发器，适合分幕推进的长篇作品。
                </div>
              </div>
              <DfSwitch
                checked={caps.storyPhases}
                onChange={(checked) => patchCaps({ storyPhases: checked })}
                ariaLabel="开启多幕剧情阶段"
              />
            </div>
            {caps.storyPhases ? (
              <div className="mt-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>阶段名称</span>
                  <button
                    type="button"
                    onClick={() => {
                      const nextNum = phaseEntries.length > 0 ? phaseEntries[phaseEntries.length - 1][0] + 1 : 1;
                      onChange({
                        ...meta,
                        phaseNames: { ...meta.phaseNames, [nextNum]: `第 ${nextNum} 阶段` },
                      });
                    }}
                    className="df-btn h-7 px-2.5 text-[11px]"
                  >
                    <Plus className="h-3 w-3" />
                    <span>添加阶段</span>
                  </button>
                </div>
                {renderPhaseList()}
              </div>
            ) : (
              (phaseEntries.length > 1 || Boolean(offRetainedOpen.phases)) && (
                <div className="mt-2 space-y-2">
                  <div className="flex items-center justify-between gap-2 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                    <span>已关闭（保留配置 · {phaseEntries.length} 个阶段）</span>
                    <button
                      type="button"
                      onClick={() => setOffRetainedOpen((prev) => ({ ...prev, phases: !prev.phases }))}
                      className="df-btn-ghost h-5 px-1.5 text-[10px]"
                      style={{ color: 'var(--accent-primary)' }}
                    >
                      {offRetainedOpen.phases ? '收起保留配置' : '展开清理保留配置'}
                    </button>
                  </div>
                  {offRetainedOpen.phases && renderPhaseList()}
                </div>
              )
            )}
          </div>

          {/* 大区与场景背景 */}
          <div className="rounded-xl border p-3" style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-panel)' }}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="text-[11.5px] font-semibold" style={{ color: 'var(--text-main)' }}>多地图大区与场景背景</div>
                <div className="mt-0.5 text-[10.5px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                  按大区或副本隔离人物、地点与规则；每个大区可绑定唯一场景背景图。
                </div>
              </div>
              <div className="flex items-center gap-2">
                {orphanAssetKeys.length > 0 && (
                  <button
                    type="button"
                    disabled={Boolean(regionBusyKey)}
                    onClick={() => void handleCleanupOrphanBackdrops()}
                    className="df-btn h-7 px-2 text-[10.5px]"
                    style={{ color: 'var(--log-warn)' }}
                    title={orphanAssetKeys.join('、')}
                  >
                    {regionBusyKey === 'cleanup:orphans' ? '清理中…' : `清理失效大区背景 (${orphanAssetKeys.length})`}
                  </button>
                )}
                <DfSwitch
                  checked={caps.regions}
                  onChange={(checked) => patchCaps({ regions: checked })}
                  ariaLabel="开启多地图大区"
                />
              </div>
            </div>

            {(caps.regions || regions.length > 0) && (
              <div className="mt-3 space-y-2">
                {!caps.regions && (
                  <div className="flex items-center justify-between gap-2 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                    <span>已关闭（保留配置 · {regions.length} 个大区，运行时强制单区）</span>
                    <button
                      type="button"
                      onClick={() => setOffRetainedOpen((prev) => ({ ...prev, regions: !prev.regions }))}
                      className="df-btn-ghost h-5 px-1.5 text-[10px]"
                      style={{ color: 'var(--accent-primary)' }}
                    >
                      {offRetainedOpen.regions ? '收起保留配置' : '展开清理保留配置'}
                    </button>
                  </div>
                )}
                {(caps.regions || offRetainedOpen.regions || regions.length === 0) && (
                  <>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>大区 / 副本清单（名称输入完成后自动生效）</span>
                      <button
                        type="button"
                        onClick={() =>
                          onChange({
                            ...meta,
                            regions: [
                              ...regions,
                              { id: `reg_${Date.now().toString(36)}`, name: `新区域${regions.length + 1}`, aliases: [] },
                            ],
                          })
                        }
                        className="df-btn h-7 px-2.5 text-[11px]"
                      >
                        <Plus className="h-3 w-3" />
                        <span>添加大区</span>
                      </button>
                    </div>
                    {regions.length === 0 ? (
                      <div className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                        尚未声明大区，点击「添加大区」配置。
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {regions.map((r) => {
                          const cleanName = r.name.trim();
                          const draftName = regionNameDrafts[r.id] ?? r.name;
                          const asset = assetsMap[cleanName];
                          return (
                            <div key={r.id} className="min-w-0 space-y-1.5 rounded-xl p-2.5 text-[11px]" style={{ background: 'var(--bg-elevated)' }}>
                              <div className="flex flex-wrap items-center gap-1.5 sm:flex-nowrap">
                                <input
                                  value={draftName}
                                  onChange={(e) =>
                                    setRegionNameDrafts((prev) => ({ ...prev, [r.id]: e.target.value }))
                                  }
                                  onBlur={(e) => commitRegionRename(r, e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') e.currentTarget.blur();
                                  }}
                                  placeholder="大区/副本规范名"
                                  className="df-input h-7 min-w-0 flex-1 basis-[140px] px-2 text-xs font-medium"
                                />
                                <CsvTextInput
                                  values={r.aliases}
                                  onCommit={(nextAliases) => {
                                    const list = [...regions];
                                    const idx = list.findIndex((item) => item.id === r.id);
                                    if (idx < 0) return;
                                    list[idx] = { ...r, aliases: nextAliases || [] };
                                    onChange({ ...meta, regions: list });
                                  }}
                                  placeholder="别名/下属地名关键词（逗号分隔）"
                                  className="df-input h-7 min-w-0 basis-[180px] flex-1 px-2 text-[11px] sm:basis-auto"
                                />
                                <button
                                  type="button"
                                  onClick={() => deleteRegion(r)}
                                  className="df-btn-ghost h-7 w-7 shrink-0 p-0"
                                  style={{ color: 'var(--accent-danger)' }}
                                  aria-label={`删除大区 ${r.name}`}
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                              <div className="flex flex-wrap items-center gap-2">
                                <input
                                  value={r.description || ''}
                                  onChange={(e) => {
                                    const list = [...regions];
                                    const idx = list.findIndex((item) => item.id === r.id);
                                    if (idx < 0) return;
                                    list[idx] = { ...r, description: e.target.value || undefined };
                                    onChange({ ...meta, regions: list });
                                  }}
                                  placeholder="区域简介（可选）"
                                  className="df-input h-7 min-w-0 flex-1 px-2 text-[11px]"
                                />
                                <div className="flex shrink-0 items-center gap-1.5">
                                  <div
                                    className="flex h-7 w-11 items-center justify-center overflow-hidden rounded border"
                                    style={{ background: 'var(--bg-page)', borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
                                    title={asset ? `大区「${cleanName}」场景背景` : '暂无大区背景'}
                                  >
                                    {asset ? (
                                      <img src={assetUrl(asset)} alt={cleanName} className="h-full w-full object-cover" />
                                    ) : (
                                      <ImageIcon className="h-3 w-3 opacity-40" />
                                    )}
                                  </div>
                                  <label className="df-btn h-7 cursor-pointer gap-1 px-2 text-[10.5px]">
                                    <Upload className="h-3 w-3" />
                                    <span>{regionBusyKey === `upload:${cleanName}` ? '上传中' : asset ? '换背景' : '设背景'}</span>
                                    <input
                                      type="file"
                                      accept="image/png,image/jpeg,image/webp,image/avif,image/gif"
                                      disabled={Boolean(regionBusyKey) || !cleanName}
                                      className="hidden"
                                      onChange={(e) => {
                                        const file = e.target.files?.[0];
                                        if (file && cleanName) void handleUploadRegionBackdrop(cleanName, file);
                                        e.target.value = '';
                                      }}
                                    />
                                  </label>
                                  {asset && (
                                    <button
                                      type="button"
                                      disabled={Boolean(regionBusyKey)}
                                      onClick={() => void handleRemoveRegionBackdrop(cleanName)}
                                      className="df-btn-ghost h-7 px-1.5 text-[10.5px]"
                                    >
                                      清图
                                    </button>
                                  )}
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </div>

          {/* 小说参考剧情轨 */}
          <div className="rounded-xl border p-3" style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-panel)' }}>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-[11.5px] font-semibold" style={{ color: 'var(--text-main)' }}>
                  <History className="h-3.5 w-3.5" style={{ color: 'var(--accent-primary)' }} />
                  <span>小说参考剧情轨</span>
                  <span className="df-pill h-4 px-1.5 text-[10px]" style={{ background: 'var(--bg-elevated)', color: 'var(--text-muted)' }}>
                    原著改编专属子开关
                  </span>
                </div>
                <div className="mt-0.5 text-[10.5px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                  启用原著参考线、历史偏离备忘与剧本收束提示；纯原创设定集请保持关闭。
                </div>
              </div>
              <DfSwitch
                checked={caps.referenceTimeline}
                onChange={(checked) => patchCaps({ referenceTimeline: checked })}
                ariaLabel="开启小说参考剧情轨"
              />
            </div>
          </div>
        </div>
      </CapabilityCard>
      )}

      {/* ==================== 卡 3：动态世界追踪 ==================== */}
      {(!onlyCard || onlyCard === 'world_entities') && (
      <CapabilityCard
        cardKey="world_entities"
        icon={Layers}
        title="动态世界追踪"
        description="随剧情边玩边生长的据点、势力、道具与规则；只渲染已勾选子类。"
        enabled={caps.worldEntitiesEnabled}
      >
        <div className="flex items-start justify-between gap-3 rounded-xl border p-3" style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-panel)' }}>
          <div className="min-w-0">
            <div className="text-[11.5px] font-semibold" style={{ color: 'var(--text-main)' }}>
              随剧情动态生长的物品与场所
            </div>
            <div className="mt-0.5 text-[10.5px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
              边玩边新建、损毁或封存地点、势力、道具与规则。
            </div>
          </div>
          <DfSwitch
            checked={caps.worldEntitiesEnabled}
            onChange={(checked) =>
              patchCaps({
                worldEntities: {
                  enabled: checked,
                  kinds: checked
                    ? rawCaps.worldEntities?.kinds?.length
                      ? rawCaps.worldEntities.kinds
                      : ['place', 'faction']
                    : rawCaps.worldEntities?.kinds || [],
                },
              })
            }
            ariaLabel="开启动态世界追踪"
          />
        </div>
        {caps.worldEntitiesEnabled ? (
          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
            {WORLD_ENTITY_KIND_OPTIONS.map((opt) => {
              const picked = caps.worldEntityKinds.has(opt.kind);
              return (
                <label
                  key={opt.kind}
                  className="flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-2 text-[11px]"
                  style={{ background: 'var(--bg-panel)', border: '1px solid var(--border-subtle)' }}
                  title={opt.hint}
                >
                  <input
                    type="checkbox"
                    checked={picked}
                    onChange={() => toggleWorldEntityKind(opt.kind)}
                  />
                  <span>{opt.label}</span>
                </label>
              );
            })}
          </div>
        ) : (
          (rawCaps.worldEntities?.kinds?.length || offRetainedOpen.worldEntities) ? (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                <span>已关闭（保留配置 · {rawCaps.worldEntities?.kinds?.length || 0} 个子类）</span>
                <button
                  type="button"
                  onClick={() => setOffRetainedOpen((prev) => ({ ...prev, worldEntities: !prev.worldEntities }))}
                  className="df-btn-ghost h-5 px-1.5 text-[10px]"
                  style={{ color: 'var(--accent-primary)' }}
                >
                  {offRetainedOpen.worldEntities ? '收起保留配置' : '展开清理保留配置'}
                </button>
              </div>
              {offRetainedOpen.worldEntities && (
                <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                  {WORLD_ENTITY_KIND_OPTIONS.map((opt) => {
                    const picked = (rawCaps.worldEntities?.kinds || []).includes(opt.kind);
                    return (
                      <label
                        key={opt.kind}
                        className="flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-2 text-[11px]"
                        style={{ background: 'var(--bg-panel)', border: '1px solid var(--border-subtle)' }}
                        title={opt.hint}
                      >
                        <input
                          type="checkbox"
                          checked={picked}
                          onChange={() => toggleWorldEntityKind(opt.kind)}
                        />
                        <span>{opt.label}</span>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>
          ) : null
        )}
      </CapabilityCard>
      )}
    </div>
  );
};
