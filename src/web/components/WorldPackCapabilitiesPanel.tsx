import React, { useState } from 'react';
import { DfSelect } from './DfSelect.js';
import {
  Compass,
  Gauge,
  GitBranch,
  History,
  Hourglass,
  Image as ImageIcon,
  Layers,
  Plus,
  ShieldAlert,
  Sliders,
  Trash2,
  Upload,
} from 'lucide-react';
import { api, assetUrl } from '../api.js';
import { resolveWorldCapabilities } from '../../shared/world-capabilities.js';
import { CsvTextInput } from './CsvTextInput.js';
import { WorldPackCalendarConfigEditor } from './WorldPackCalendarConfigEditor.js';
import type {
  CustomMeterDef,
  WorldEntityKind,
  WorldPackCapabilities,
  WorldPackMeta,
  WorldRegionDef,
} from '../../shared/types.js';

interface Props {
  meta: WorldPackMeta;
  savedRegionAssets?: Record<string, string>;
  onChange: (next: WorldPackMeta) => void;
  onVisualAssetsSaved?: (updatedMeta: WorldPackMeta) => Promise<void> | void;
  onError?: (stage: string, title: string, err: unknown) => void;
  onToast?: (message: string) => void;
}

const WORLD_ENTITY_KIND_OPTIONS: Array<{ kind: WorldEntityKind; label: string; hint: string }> = [
  { kind: 'place', label: '据点 / 地点', hint: '可随剧情新增/损毁的关键场所，自动纳入大区反查' },
  { kind: 'faction', label: '势力 / 组织', hint: '门派、帮会、机构兴衰与势力指标承载体' },
  { kind: 'item', label: '关键道具', hint: '钥匙、信物、装备，主角持有时跨大区随行' },
  { kind: 'rule', label: '规则 / 守则', hint: '当前大区生效的动态守则免提及常驻展开原文' },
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
                label: '新指标',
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
          <span>添加指标</span>
        </button>
      </div>

      {meters.length === 0 ? (
        <div className="rounded-lg px-2.5 py-2 text-[11px]" style={{ background: 'var(--bg-panel)', color: 'var(--text-muted)' }}>
          尚未定义指标项，点击右上角「添加指标」配置。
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
                  title="删除此指标"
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
                      <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>单轮增幅上限</span>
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
                      <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>单轮减幅上限</span>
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

export const WorldPackCapabilitiesPanel: React.FC<Props> = ({
  meta,
  savedRegionAssets,
  onChange,
  onVisualAssetsSaved,
  onError,
  onToast,
}) => {
  const [regionBusyKey, setRegionBusyKey] = useState<string | null>(null);
  const regionAssetsMap = savedRegionAssets ?? meta.uiConfig?.regionAssets ?? {};

  const handleUploadRegionBackdrop = async (regionName: string, file: File) => {
    const targetName = regionName.trim();
    if (!targetName) {
      onToast?.('请先填写大区名称后再上传背景');
      return;
    }
    setRegionBusyKey(`upload:${targetName}`);
    try {
      const { asset } = await api.uploadAsset(meta.id, file);
      const { meta: updated } = await api.updateWorldPackMeta(meta.id, {
        uiConfig: { regionAssets: { ...regionAssetsMap, [targetName]: asset.id } },
      });
      await onVisualAssetsSaved?.(updated);
      onToast?.(`大区「${targetName}」背景已上传并生效`);
    } catch (err) {
      onError?.('地理大区', '上传大区背景失败', err);
    } finally {
      setRegionBusyKey(null);
    }
  };

  const handleRemoveRegionBackdrop = async (regionName: string) => {
    setRegionBusyKey(`remove:${regionName}`);
    try {
      const next = { ...regionAssetsMap };
      delete next[regionName];
      const { meta: updated } = await api.updateWorldPackMeta(meta.id, {
        uiConfig: { regionAssets: next },
      });
      await onVisualAssetsSaved?.(updated);
      onToast?.(`已移除大区「${regionName}」背景`);
    } catch (err) {
      onError?.('地理大区', '移除大区背景失败', err);
    } finally {
      setRegionBusyKey(null);
    }
  };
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
        enabled: true,
        kinds: [...curKinds],
      },
    });
  };

  const phaseEntries = Object.entries(meta.phaseNames || {})
    .map(([k, v]) => [Number(k), v] as const)
    .filter(([k]) => Number.isFinite(k))
    .sort((a, b) => a[0] - b[0]);

  const regions: WorldRegionDef[] = meta.regions || [];

  return (
    <section className="space-y-4">
      {/* 7 项能力开关卡片 */}
      <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2 xl:grid-cols-3">
        {[
          {
            key: 'referenceTimeline',
            title: '小说参考剧情轨',
            desc: '启用原著参考线、历史偏离备忘与剧本收束提示（纯原创卡请保持关闭）',
            checked: caps.referenceTimeline,
            icon: History,
            onToggle: (v: boolean) => patchCaps({ referenceTimeline: v }),
          },
          {
            key: 'storyPhases',
            title: '多幕阶段推进',
            desc: '按阶段或卷次解锁词条与剧情触发器，适合分幕推进的长篇作品',
            checked: caps.storyPhases,
            icon: GitBranch,
            onToggle: (v: boolean) => patchCaps({ storyPhases: v }),
          },
          {
            key: 'calendarAging',
            title: '纪年算岁与名分',
            desc: '跨年自动推算人物年龄、子嗣与职称名分；短周期作品可保持关闭',
            checked: caps.calendarAging,
            icon: Hourglass,
            onToggle: (v: boolean) => patchCaps({ calendarAging: v }),
          },
          {
            key: 'regions',
            title: '多区 / 多副本隔离',
            desc: '按大区或副本隔离人物、地点与规则，切换区域时自动整理上下文',
            checked: caps.regions,
            icon: Compass,
            onToggle: (v: boolean) => patchCaps({ regions: v }),
          },
          {
            key: 'directives',
            title: '剧情触发器与多结局',
            desc: '满足条件时自动触发事件、切换阶段或进入结局',
            checked: caps.directives,
            icon: ShieldAlert,
            onToggle: (v: boolean) => patchCaps({ directives: v }),
          },
        ].map((item) => {
          const Icon = item.icon;
          return (
            <label
              key={item.key}
              className="flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 transition-colors"
              style={{
                background: item.checked ? 'var(--accent-primary-soft)' : 'var(--bg-elevated)',
                borderColor: item.checked ? 'var(--border-strong)' : 'var(--border-subtle)',
              }}
            >
              <input
                type="checkbox"
                checked={item.checked}
                onChange={(e) => item.onToggle(e.target.checked)}
                className="mt-0.5"
              />
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-xs font-semibold">
                  <Icon className="h-3.5 w-3.5 shrink-0" style={{ color: item.checked ? 'var(--accent-primary)' : 'var(--text-muted)' }} />
                  <span>{item.title}</span>
                </div>
                <div className="mt-0.5 text-[10.5px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                  {item.desc}
                </div>
              </div>
            </label>
          );
        })}

        {/* 能力 6：统一动态世界实体（含 4 子类细粒度勾选） */}
        <div
          className="rounded-xl border p-3 transition-colors"
          style={{
            background: caps.worldEntitiesEnabled ? 'var(--accent-primary-soft)' : 'var(--bg-elevated)',
            borderColor: caps.worldEntitiesEnabled ? 'var(--border-strong)' : 'var(--border-subtle)',
          }}
        >
          <label className="flex cursor-pointer items-start gap-2.5">
            <input
              type="checkbox"
              checked={caps.worldEntitiesEnabled}
              onChange={(e) =>
                patchCaps({
                  worldEntities: {
                    enabled: e.target.checked,
                    kinds: e.target.checked
                      ? rawCaps.worldEntities?.kinds?.length
                        ? rawCaps.worldEntities.kinds
                        : ['place', 'faction']
                      : rawCaps.worldEntities?.kinds || [],
                  },
                })
              }
              className="mt-0.5"
            />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-xs font-semibold">
                <Layers className="h-3.5 w-3.5 shrink-0" style={{ color: caps.worldEntitiesEnabled ? 'var(--accent-primary)' : 'var(--text-muted)' }} />
                <span>随剧情动态生长的物品与场所</span>
              </div>
              <div className="mt-0.5 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                边玩边新建、损毁或封存地点、势力、道具与规则
              </div>
            </div>
          </label>
          {caps.worldEntitiesEnabled && (
            <div className="mt-2.5 grid grid-cols-2 gap-1.5 pl-6">
              {WORLD_ENTITY_KIND_OPTIONS.map((opt) => {
                const picked = caps.worldEntityKinds.has(opt.kind);
                return (
                  <label
                    key={opt.kind}
                    className="flex cursor-pointer items-center gap-1.5 rounded-lg px-2 py-1 text-[10.5px]"
                    style={{ background: 'var(--bg-page)' }}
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
      </div>

      {/* 能力 7：三作用域数值指标开关 */}
      <div className="df-surface space-y-3 p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold" style={{ color: 'var(--accent-primary)' }}>
            <Gauge className="h-4 w-4" />
            <span>数值条系统</span>
          </div>
          <div className="flex flex-wrap gap-3 text-[11px]">
            <label className="flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={caps.protagonistMetrics}
                onChange={(e) =>
                  patchCaps({
                    entityMetrics: { ...(rawCaps.entityMetrics || {}), protagonist: e.target.checked },
                  })
                }
              />
              <span>主角指标 ({meta.meters.length})</span>
            </label>
            <label className="flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={caps.characterMetrics}
                onChange={(e) =>
                  patchCaps({
                    entityMetrics: { ...(rawCaps.entityMetrics || {}), character: e.target.checked },
                  })
                }
              />
              <span>逐角色指标 ({meta.characterMetrics?.length ?? 0})</span>
            </label>
            <label className="flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={caps.factionMetrics}
                onChange={(e) =>
                  patchCaps({
                    entityMetrics: { ...(rawCaps.entityMetrics || {}), faction: e.target.checked },
                  })
                }
              />
              <span>逐势力指标 ({meta.factionMetrics?.length ?? 0})</span>
            </label>
          </div>
        </div>

        {(caps.protagonistMetrics || meta.meters.length > 0) && (
          <MeterListEditor
            title="主角数值条"
            subtitle="如生命值、理智、信用点、金币等主角专属数值"
            meters={meta.meters}
            onChange={(meters) => {
              const added = meters.length > meta.meters.length;
              if (added && !caps.protagonistMetrics) onToast?.('已自动开启主角数值条');
              patchMeters('meters', meters, added && !caps.protagonistMetrics
                ? { ...rawCaps, entityMetrics: { ...(rawCaps.entityMetrics || {}), protagonist: true } }
                : rawCaps);
            }}
          />
        )}
        {(caps.characterMetrics || (meta.characterMetrics?.length ?? 0) > 0) && (
          <MeterListEditor
            title="角色数值条"
            subtitle="如好感度、信任度、默契、士气；自动套用到所有登场角色，无需逐个初始化"
            meters={meta.characterMetrics || []}
            onChange={(characterMetrics) => {
              const prevLen = meta.characterMetrics?.length ?? 0;
              const added = characterMetrics.length > prevLen;
              if (added && !caps.characterMetrics) onToast?.('已自动开启角色数值条');
              patchMeters('characterMetrics', characterMetrics, added && !caps.characterMetrics
                ? { ...rawCaps, entityMetrics: { ...(rawCaps.entityMetrics || {}), character: true } }
                : rawCaps);
            }}
          />
        )}
        {(caps.factionMetrics || (meta.factionMetrics?.length ?? 0) > 0) && (
          <MeterListEditor
            title="势力数值条"
            subtitle="如势力实力、声望、控制度，按势力名称归属"
            meters={meta.factionMetrics || []}
            onChange={(factionMetrics) => {
              const prevLen = meta.factionMetrics?.length ?? 0;
              const added = factionMetrics.length > prevLen;
              if (added && !caps.factionMetrics) onToast?.('已自动开启势力数值条');
              patchMeters('factionMetrics', factionMetrics, added && !caps.factionMetrics
                ? { ...rawCaps, entityMetrics: { ...(rawCaps.entityMetrics || {}), faction: true } }
                : rawCaps);
            }}
          />
        )}
      </div>

      {/* 配套展开：多区清单与多幕阶段名称 */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        {(caps.regions || regions.length > 0) && (
          <div className="df-surface min-w-0 space-y-2.5 p-3.5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="text-xs font-semibold">大区 / 副本清单</div>
                <div className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                  配置大区名称与别名，人物、地点与开场白会自动归属匹配
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (!caps.regions) onToast?.('已自动开启多区 / 多副本隔离');
                  onChange({
                    ...meta,
                    capabilities: { ...rawCaps, regions: true },
                    regions: [
                      ...regions,
                      { id: `reg_${Date.now().toString(36)}`, name: `新区域${regions.length + 1}`, aliases: [] },
                    ],
                  });
                }}
                className="df-btn h-7 px-2.5 text-[11px]"
              >
                <Plus className="h-3 w-3" />
                <span>添加大区</span>
              </button>
            </div>
            <div className="space-y-2">
              {regions.map((r, idx) => (
                <div key={r.id || idx} className="min-w-0 space-y-1.5 rounded-xl p-2.5 text-[11px]" style={{ background: 'var(--bg-panel)' }}>
                  <div className="flex flex-wrap items-center gap-1.5 sm:flex-nowrap">
                    <input
                      value={r.name}
                      onChange={(e) => {
                        const list = [...regions];
                        list[idx] = { ...r, name: e.target.value };
                        onChange({ ...meta, regions: list });
                      }}
                      placeholder="大区/副本规范名"
                      className="df-input h-7 min-w-0 flex-1 basis-[140px] px-2 text-xs font-medium"
                    />
                    <CsvTextInput
                      values={r.aliases}
                      onCommit={(nextAliases) => {
                        const list = [...regions];
                        list[idx] = { ...r, aliases: nextAliases || [] };
                        onChange({ ...meta, regions: list });
                      }}
                      placeholder="别名/下属地名关键词（逗号分隔）"
                      className="df-input h-7 min-w-0 basis-[180px] flex-1 px-2 text-[11px] sm:basis-auto"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const cleanName = r.name.trim();
                        if (cleanName && regionAssetsMap[cleanName]) {
                          onToast?.(`已移除大区「${cleanName}」（其原有背景图可在「外观与界面」清理）`);
                        }
                        onChange({ ...meta, regions: regions.filter((_, i) => i !== idx) });
                      }}
                      className="df-btn-ghost h-7 w-7 shrink-0 p-0"
                      style={{ color: 'var(--accent-danger)' }}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      value={r.description || ''}
                      onChange={(e) => {
                        const list = [...regions];
                        list[idx] = { ...r, description: e.target.value || undefined };
                        onChange({ ...meta, regions: list });
                      }}
                      placeholder="区域简介（可选）"
                      className="df-input h-7 min-w-0 flex-1 px-2 text-[11px]"
                    />
                    {(() => {
                      const cleanName = r.name.trim();
                      const asset = cleanName ? regionAssetsMap[cleanName] : undefined;
                      return (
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
                      );
                    })()}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {(caps.storyPhases || phaseEntries.length > 1) && (
          <div className="df-surface space-y-2.5 p-3.5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="text-xs font-semibold">阶段名称</div>
                <div className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                  供词条与剧情触发器设置生效阶段
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  const nextNum = phaseEntries.length > 0 ? phaseEntries[phaseEntries.length - 1][0] + 1 : 1;
                  if (!caps.storyPhases) onToast?.('已自动开启多幕阶段推进');
                  onChange({
                    ...meta,
                    capabilities: { ...rawCaps, storyPhases: true },
                    phaseNames: { ...meta.phaseNames, [nextNum]: `第 ${nextNum} 阶段` },
                  });
                }}
                className="df-btn h-7 px-2.5 text-[11px]"
              >
                <Plus className="h-3 w-3" />
                <span>添加阶段</span>
              </button>
            </div>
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
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {caps.calendarAging && (
        <div className="df-surface space-y-3 p-3.5">
          <div>
            <div className="text-xs font-semibold" style={{ color: 'var(--accent-primary)' }}>
              纪年算岁配置
            </div>
            <div className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
              设置每年天数、开局基准年龄与跨年提醒；年龄标尺只在该功能开启时出现。
            </div>
          </div>
          <WorldPackCalendarConfigEditor meta={meta} onChange={onChange} />
        </div>
      )}
    </section>
  );
};
