import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Flag,
  Layers,
  RefreshCw,
  RotateCcw,
  Sliders,
} from 'lucide-react';
import { isVisibleInScenario } from '../../shared/opening-state.js';
import { resolveMeterDefault, resolveModuleFieldDefault, resolveWorldCapabilities } from '../../shared/world-capabilities.js';
import type {
  CustomModuleLiveState,
  DirectiveStateEntry,
  WorldPackMeta,
  WorldPackOpening,
  WorldPackScenario,
  WorldPackSimulateOverrides,
  WorldPackSimulateResponse,
} from '../../shared/types.js';
import { api, type SaveListItem } from '../api.js';
import { DfSelect } from './DfSelect.js';
import { DIRECTIVE_LIFECYCLE_LABELS, DIRECTIVE_STATUS_LABELS } from '../domainLabels.js';

interface Props {
  worldPackId: string;
  effectiveMeta: WorldPackMeta;
  metaDirty: boolean;
  allRegions: string[];
  saves: SaveListItem[];
  activeSaveId?: string;
  activeWorldPackId?: string;
  onError?: (stage: string, title: string, err: unknown) => void;
}

const DIRECTIVE_STATUS_META: Record<
  string,
  { label: string; color: string; bg: string }
> = {
  active: { label: DIRECTIVE_STATUS_LABELS.active, color: 'var(--accent-secondary)', bg: 'var(--accent-secondary-soft)' },
  fired_once: { label: DIRECTIVE_STATUS_LABELS.fired_once, color: 'var(--accent-primary)', bg: 'var(--accent-primary-soft)' },
  resolved: { label: DIRECTIVE_STATUS_LABELS.resolved, color: 'var(--text-muted)', bg: 'var(--bg-elevated)' },
  blocked_exclusive: { label: DIRECTIVE_STATUS_LABELS.blocked_exclusive, color: '#d97706', bg: 'rgba(245, 158, 11, 0.14)' },
  unmet: { label: DIRECTIVE_STATUS_LABELS.unmet, color: 'var(--text-muted)', bg: 'var(--bg-elevated)' },
};

const ENTITY_STATUS_META: Record<
  string,
  { label: string; color: string; bg: string }
> = {
  always: { label: '常驻设定词条', color: '#3b82f6', bg: 'rgba(59, 130, 246, 0.14)' },
  demoted_always: { label: '转入本回动态区', color: '#d97706', bg: 'rgba(245, 158, 11, 0.14)' },
  auto_active: { label: '自动触发', color: '#8b5cf6', bg: 'rgba(139, 92, 246, 0.14)' },
  eligible: { label: '可按需召回', color: '#10b981', bg: 'rgba(16, 185, 129, 0.14)' },
  blocked_by_gate: { label: '未达解锁条件', color: 'var(--accent-danger)', bg: 'var(--accent-danger-soft)' },
};

export const WorldPackSimulatorPanel: React.FC<Props> = ({
  worldPackId,
  effectiveMeta,
  metaDirty,
  allRegions,
  saves,
  activeSaveId,
  activeWorldPackId,
  onError,
}) => {
  const matchingSaves = useMemo(
    () => saves.filter((s) => s.worldPackId === worldPackId),
    [saves, worldPackId],
  );

  const defaultBaseSaveId =
    activeSaveId && activeWorldPackId === worldPackId && matchingSaves.some((s) => s.id === activeSaveId)
      ? activeSaveId
      : '';

  const [baseSaveId, setBaseSaveId] = useState<string>(defaultBaseSaveId);
  const [scenarios, setScenarios] = useState<WorldPackScenario[]>([]);
  const [openings, setOpenings] = useState<WorldPackOpening[]>([]);
  const [scenarioId, setScenarioId] = useState('');
  const [openingId, setOpeningId] = useState('');
  const [phaseOverride, setPhaseOverride] = useState<number | undefined>(undefined);
  const [daysOverride, setDaysOverride] = useState<number | undefined>(undefined);
  const [regionOverride, setRegionOverride] = useState<string | undefined>(undefined);
  const [metricsOverride, setMetricsOverride] = useState<Record<string, number>>({});
  const [modulesOverride, setModulesOverride] = useState<Record<string, CustomModuleLiveState>>({});
  const [directiveStatesOverride, setDirectiveStatesOverride] = useState<
    Record<string, DirectiveStateEntry | null>
  >({});
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [advancedJson, setAdvancedJson] = useState('');
  const [advancedError, setAdvancedError] = useState<string | null>(null);
  const [entityFilter, setEntityFilter] = useState<'all' | 'blocked'>('all');
  const [result, setResult] = useState<WorldPackSimulateResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [copiedDir, setCopiedDir] = useState(false);
  const seqRef = useRef(0);

  const resetAllOverrides = useCallback(() => {
    setPhaseOverride(undefined);
    setDaysOverride(undefined);
    setRegionOverride(undefined);
    setMetricsOverride({});
    setModulesOverride({});
    setDirectiveStatesOverride({});
    setAdvancedJson('');
    setAdvancedError(null);
  }, []);

  // 仅在切换作品时重置初始状态与全部手工覆盖；saves 引用刷新时仅在已选初始状态被删除时回退
  useEffect(() => {
    const nextDefault =
      activeSaveId &&
      activeWorldPackId === worldPackId &&
      saves.some((s) => s.id === activeSaveId && s.worldPackId === worldPackId)
        ? activeSaveId
        : '';
    setBaseSaveId(nextDefault);
    setScenarios([]);
    setOpenings([]);
    setScenarioId('');
    setOpeningId('');
    resetAllOverrides();
    setResult(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [worldPackId, resetAllOverrides]);

  useEffect(() => {
    let active = true;
    void api
      .getWorldPack(worldPackId)
      .then((res) => {
        if (!active) return;
        const loadedScenarios = res.scenarios || [];
        const loadedOpenings = res.openings || [];
        setScenarios(loadedScenarios);
        setOpenings(loadedOpenings);
        const baseSave = defaultBaseSaveId
          ? matchingSaves.find((s) => s.id === defaultBaseSaveId)
          : undefined;
        const initialScenarioId =
          loadedScenarios.find((sc) => sc.id === baseSave?.scenarioId)?.id || loadedScenarios[0]?.id || '';
        const initialOpeningId =
          loadedOpenings.find((op) => op.id === baseSave?.openingId && op.scenarioId === initialScenarioId)?.id ||
          loadedOpenings.find((op) => op.scenarioId === initialScenarioId)?.id ||
          '';
        setScenarioId(initialScenarioId);
        setOpeningId(initialOpeningId);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [worldPackId]);

  useEffect(() => {
    if (baseSaveId && !saves.some((s) => s.id === baseSaveId && s.worldPackId === worldPackId)) {
      setBaseSaveId('');
    }
  }, [saves, baseSaveId, worldPackId]);

  const handleChangeBaseSave = (nextSaveId: string) => {
    setBaseSaveId(nextSaveId);
    // 切换底板时强制重置全部手工覆盖态，绝不将旧覆盖带入新底板
    resetAllOverrides();
    const nextSave = matchingSaves.find((s) => s.id === nextSaveId);
    if (nextSave) {
      setScenarioId(nextSave.scenarioId);
      setOpeningId(nextSave.openingId);
    } else {
      const validScenario = scenarios.find((sc) => sc.id === scenarioId) || scenarios[0];
      const nextScId = validScenario?.id || '';
      setScenarioId(nextScId);
      const validOpening = openings.find((op) => op.id === openingId && op.scenarioId === nextScId)
        || openings.find((op) => op.scenarioId === nextScId);
      setOpeningId(validOpening?.id || '');
    }
  };

  const hasAnyOverrides =
    phaseOverride !== undefined ||
    daysOverride !== undefined ||
    regionOverride !== undefined ||
    Object.keys(metricsOverride).length > 0 ||
    Object.keys(modulesOverride).length > 0 ||
    Object.keys(directiveStatesOverride).length > 0 ||
    advancedJson.trim().length > 0;

  const runSimulation = useCallback(async () => {
    if (!worldPackId) return;
    let parsedAdvanced: Partial<WorldPackSimulateOverrides> = {};
    if (advancedJson.trim()) {
      try {
        const raw = JSON.parse(advancedJson);
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
          setAdvancedError('高级覆写必须为合法 JSON 对象（支持人物 / 动态词条 / 模块 / 触发器状态）');
          return;
        }
        parsedAdvanced = raw as Partial<WorldPackSimulateOverrides>;
        setAdvancedError(null);
      } catch (err) {
        setAdvancedError(`JSON 语法错误：${err instanceof Error ? err.message : String(err)}`);
        return;
      }
    } else {
      setAdvancedError(null);
    }

    const overrides: WorldPackSimulateOverrides = { ...parsedAdvanced };
    if (phaseOverride !== undefined) overrides.phase = phaseOverride;
    if (daysOverride !== undefined) overrides.elapsedDays = daysOverride;
    if (regionOverride !== undefined) overrides.currentRegion = regionOverride;
    if (Object.keys(metricsOverride).length > 0) {
      overrides.metrics = { ...(parsedAdvanced.metrics || {}), ...metricsOverride };
    }
    if (Object.keys(modulesOverride).length > 0) {
      overrides.modules = { ...(parsedAdvanced.modules || {}), ...modulesOverride };
    }
    if (Object.keys(directiveStatesOverride).length > 0) {
      overrides.directiveStates = {
        ...(parsedAdvanced.directiveStates || {}),
        ...directiveStatesOverride,
      };
    }

    const seq = ++seqRef.current;
    setLoading(true);
    try {
      const res = await api.simulateWorldPack(worldPackId, {
        ...(baseSaveId ? { baseSaveId } : {}),
        ...(!baseSaveId && scenarioId ? { scenarioId } : {}),
        ...(!baseSaveId && openingId ? { openingId } : {}),
        draftMeta: effectiveMeta,
        ...(Object.keys(overrides).length > 0 ? { overrides } : {}),
      });
      if (seq !== seqRef.current) return;
      setResult(res);
      setAdvancedError(null);
    } catch (err) {
      if (seq !== seqRef.current) return;
      const msg = err instanceof Error ? err.message : String(err);
      if (advancedJson.trim()) {
        setAdvancedError(msg);
      } else {
        onError?.('规则试演台', '试演执行失败', err);
      }
    } finally {
      if (seq === seqRef.current) setLoading(false);
    }
  }, [
    worldPackId,
    baseSaveId,
    scenarioId,
    openingId,
    effectiveMeta,
    phaseOverride,
    daysOverride,
    regionOverride,
    metricsOverride,
    modulesOverride,
    directiveStatesOverride,
    advancedJson,
    onError,
  ]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void runSimulation();
    }, 120);
    return () => window.clearTimeout(timer);
  }, [runSimulation]);

  const caps = useMemo(() => resolveWorldCapabilities(effectiveMeta), [effectiveMeta]);
  const phaseEntries = useMemo(
    () => Object.entries(effectiveMeta.phaseNames || {}),
    [effectiveMeta.phaseNames],
  );
  const effectiveState = result?.effectiveState;
  const visibleAlwaysAuto = useMemo(
    () =>
      (result?.entities.alwaysAndAuto || []).filter((e) =>
        entityFilter === 'blocked' ? e.status === 'blocked_by_gate' : true,
      ),
    [result, entityFilter],
  );
  const visibleSemantic = useMemo(
    () =>
      (result?.entities.semantic || []).filter((e) =>
        entityFilter === 'blocked' ? e.status === 'blocked_by_gate' : true,
      ),
    [result, entityFilter],
  );

  return (
    <div className="flex-1 overflow-y-auto p-3 sm:p-6">
      <div className="mx-auto max-w-6xl space-y-4 text-xs">
        {/* 顶栏：底板选择器 + 草稿状态 + 操作钮 */}
        <div className="df-card space-y-3.5 p-3.5 sm:p-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="flex flex-wrap items-end gap-3">
              <div className="flex flex-col gap-1.5">
                <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                  状态底板（切换即重置手工覆写）
                </span>
                <DfSelect
                  value={baseSaveId}
                  onChange={handleChangeBaseSave}
                  size="sm"
                  className="w-64"
                  minMenuWidth={280}
                  options={[
                    { value: '', label: '作品默认初始态', description: '从开局零回合规则状态试演' },
                    ...matchingSaves.map((s) => ({
                      value: s.id,
                      label: `${s.title}（第 ${s.turnCount} 回）`,
                      description: `${s.phaseName || s.eraDate} · ${s.location}`,
                    })),
                  ]}
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                  开局场景{baseSaveId ? '（底板锁定）' : ''}
                </span>
                <DfSelect
                  value={scenarioId}
                  onChange={(value) => {
                    setScenarioId(value);
                    const firstOpening = openings.find((op) => op.scenarioId === value);
                    setOpeningId(firstOpening?.id || '');
                  }}
                  disabled={Boolean(baseSaveId)}
                  size="sm"
                  className="w-56"
                  options={scenarios.map((sc) => ({ value: sc.id, label: sc.title }))}
                  emptyText="暂无开局场景"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                  开场白{baseSaveId ? '（底板锁定）' : ''}
                </span>
                <DfSelect
                  value={openingId}
                  onChange={setOpeningId}
                  disabled={Boolean(baseSaveId)}
                  size="sm"
                  className="w-56"
                  options={openings
                    .filter((op) => op.scenarioId === scenarioId)
                    .map((op) => ({ value: op.id, label: op.title }))}
                  emptyText="该场景暂无开场白"
                />
              </div>

              {metaDirty && (
                <span
                  className="df-pill h-7 px-2.5 text-[11px] font-medium"
                  style={{
                    background: 'var(--accent-secondary-soft)',
                    color: 'var(--accent-secondary)',
                  }}
                  title="当前在作品工坊修改但尚未保存的能力、数值条、模块与剧情触发器草稿已实时带入试演"
                >
                  已实时带入未保存草稿
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {hasAnyOverrides && (
                <button
                  type="button"
                  onClick={resetAllOverrides}
                  className="df-btn px-2.5 py-1.5 text-xs"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>重置覆写</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => void runSimulation()}
                className="df-btn px-3 py-1.5 text-xs"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
                <span>刷新试演</span>
              </button>
              {result && (
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(result.directoryText);
                    setCopiedDir(true);
                    setTimeout(() => setCopiedDir(false), 1500);
                  }}
                  className="df-btn-primary px-3 py-1.5 text-xs"
                >
                  {copiedDir ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  <span>{copiedDir ? '已复制' : '复制目录全文'}</span>
                </button>
              )}
            </div>
          </div>

          {/* 高频快捷覆写控件区 */}
          <div
            className={`grid grid-cols-1 gap-3 border-t pt-3.5 ${
              caps.storyPhases && caps.regions ? 'sm:grid-cols-3' : caps.storyPhases || caps.regions ? 'sm:grid-cols-2' : 'sm:grid-cols-1'
            }`}
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            {caps.storyPhases && (
              <div className="flex flex-col gap-1.5">
                <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                  当前阶段{phaseOverride !== undefined ? '（已覆写）' : ''}
                </span>
                <DfSelect
                  value={phaseOverride !== undefined ? String(phaseOverride) : ''}
                  onChange={(val) => setPhaseOverride(val ? Number(val) : undefined)}
                  size="sm"
                  className="w-full"
                  options={[
                    {
                      value: '',
                      label: result ? `跟随底板（第 ${result.phase} 阶段）` : '跟随底板阶段',
                    },
                    ...phaseEntries.map(([phase, name]) => ({
                      value: phase,
                      label: `第 ${phase} 阶段 · ${name}`,
                    })),
                  ]}
                />
              </div>
            )}

            <label className="flex flex-col gap-1.5">
              <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                已过天数{daysOverride !== undefined ? '（已覆写）' : ''}
              </span>
              <input
                type="number"
                min={0}
                max={365000}
                value={daysOverride ?? ''}
                onChange={(event) => {
                  const raw = event.target.value.trim();
                  setDaysOverride(raw === '' ? undefined : Math.max(0, Number(raw) || 0));
                }}
                placeholder={result ? `跟随底板（当前 ${result.elapsedDays} 天）` : '留空跟随底板'}
                className="df-input h-8 w-full px-2.5 text-xs"
              />
            </label>

            {caps.regions && (
              <div className="flex flex-col gap-1.5">
                <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                  所在大区{regionOverride !== undefined ? '（已覆写）' : ''}
                </span>
                <DfSelect
                  value={regionOverride ?? ''}
                  onChange={(value) => setRegionOverride(value === '' ? undefined : value)}
                  size="sm"
                  className="w-full"
                  options={[
                    {
                      value: '',
                      label: result ? `自动解析（${result.currentRegion || '全区 / 通用'}）` : '自动按地点解析',
                    },
                    { value: '__ALL__', label: '全区（不过滤）' },
                    ...allRegions.map((region) => ({ value: region, label: region })),
                  ]}
                />
              </div>
            )}
          </div>

          {effectiveState && (
            <div
              className="space-y-2 rounded-xl border p-3 text-[11px]"
              style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-page)' }}
              data-testid="simulate-live-state-summary"
            >
              <div className="font-semibold" style={{ color: 'var(--accent-primary)' }}>
                组装后 LiveWorldState 摘要
              </div>
              <div style={{ color: 'var(--text-secondary)' }}>
                {effectiveState.world.eraDate} · 第 {effectiveState.world.phase} 阶段
                {effectiveState.world.phaseName ? `（${effectiveState.world.phaseName}）` : ''} ·{' '}
                {effectiveState.world.location}
                {effectiveState.world.region ? ` [${effectiveState.world.region}]` : ''} ·{' '}
                {effectiveState.world.weather}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {Object.entries(effectiveState.characters || {}).map(([name, ch]) => (
                  <span
                    key={name}
                    className="rounded px-2 py-0.5"
                    style={{ background: 'var(--bg-elevated)', color: 'var(--text-secondary)' }}
                    title={ch.cse?.situational || ''}
                  >
                    {name} · {ch.status}
                    {ch.cse?.situational ? ` · ${ch.cse.situational.slice(0, 24)}` : ''}
                  </span>
                ))}
                {Object.keys(effectiveState.characters || {}).length === 0 && (
                  <span style={{ color: 'var(--text-muted)' }}>无初始人物</span>
                )}
              </div>
              <div style={{ color: 'var(--text-secondary)' }}>
                未决悬念：
                {(effectiveState.openLoops || []).filter((l) => l.status === 'open').length > 0
                  ? (effectiveState.openLoops || [])
                      .filter((l) => l.status === 'open')
                      .map((l) => l.title)
                      .join('、')
                  : '无'}
              </div>
              <div style={{ color: 'var(--text-secondary)' }}>
                自定义模块：
                {Object.keys(effectiveState.modules || {}).length > 0
                  ? Object.keys(effectiveState.modules || {}).join('、')
                  : '无'}
              </div>
            </div>
          )}

          {/* 主角数值条快捷覆写 */}
          {caps.protagonistMetrics && (effectiveMeta.meters || []).length > 0 && (
            <div className="space-y-1.5 border-t pt-3" style={{ borderColor: 'var(--border-subtle)' }}>
              <div className="text-[10.5px] font-medium" style={{ color: 'var(--text-muted)' }}>
                主角数值条快捷调试（留空即跟随初始状态）
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {effectiveMeta.meters.map((m) => {
                  const baselineVal =
                    effectiveState?.protagonist.meters[m.key] ?? resolveMeterDefault(m);
                  const overridden = metricsOverride[m.key];
                  return (
                    <label
                      key={m.key}
                      className="df-surface flex items-center justify-between gap-2 px-2.5 py-1.5"
                    >
                      <span className="truncate text-[11px]" title={m.key}>
                        {m.label}
                      </span>
                      <input
                        type="number"
                        value={overridden ?? ''}
                        placeholder={String(baselineVal)}
                        onChange={(e) => {
                          const raw = e.target.value.trim();
                          setMetricsOverride((prev) => {
                            const next = { ...prev };
                            if (raw === '') delete next[m.key];
                            else if (Number.isFinite(Number(raw))) next[m.key] = Number(raw);
                            return next;
                          });
                        }}
                        className="df-input h-6 w-20 px-1.5 text-right font-mono text-[11px]"
                      />
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          {/* 自定义模块快捷字段覆写 */}
          {(effectiveMeta.customModules || []).some(
            (m) => m.schema !== 'item_list' && (m.fields?.length || 0) > 0,
          ) && (
            <div className="space-y-1.5 border-t pt-3" style={{ borderColor: 'var(--border-subtle)' }}>
              <div className="text-[10.5px] font-medium" style={{ color: 'var(--text-muted)' }}>
                自定义模块快捷调试
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {(effectiveMeta.customModules || [])
                  .filter((m) => m.schema !== 'item_list' && (m.fields?.length || 0) > 0)
                  .map((mod) => {
                    const liveMod = modulesOverride[mod.id] || effectiveState?.modules?.[mod.id];
                    return (
                      <div key={mod.id} className="df-surface space-y-1.5 p-2.5">
                        <div className="text-[11px] font-semibold">
                          {mod.label}{' '}
                          <span className="font-mono text-[10px] font-normal opacity-65">
                            ({mod.id})
                          </span>
                        </div>
                        <div className="grid grid-cols-2 gap-1.5">
                          {(mod.fields || []).slice(0, 6).map((f) => {
                            const isMetric = mod.schema === 'metric_map';
                            const curVal =
                              isMetric && liveMod?.kind === 'metric_map'
                                ? liveMod.values[f.key]
                                : !isMetric && liveMod?.kind === 'kv_map'
                                  ? liveMod.entries[f.key]
                                  : undefined;
                            const fallback = resolveModuleFieldDefault(f, mod.schema);
                            return (
                              <label key={f.key} className="flex flex-col gap-0.5 text-[10.5px]">
                                <span className="truncate opacity-75">{f.label}</span>
                                <input
                                  type={isMetric ? 'number' : 'text'}
                                  value={curVal ?? ''}
                                  placeholder={String(fallback)}
                                  onChange={(e) => {
                                    const raw = e.target.value;
                                    setModulesOverride((prev) => {
                                      const base =
                                        prev[mod.id] ||
                                        effectiveState?.modules?.[mod.id] ||
                                        (isMetric
                                          ? { kind: 'metric_map' as const, values: {} }
                                          : { kind: 'kv_map' as const, entries: {} });
                                      if (isMetric && base.kind === 'metric_map') {
                                        const values = { ...base.values };
                                        if (raw.trim() === '') delete values[f.key];
                                        else if (Number.isFinite(Number(raw))) values[f.key] = Number(raw);
                                        return { ...prev, [mod.id]: { kind: 'metric_map', values } };
                                      }
                                      if (!isMetric && base.kind === 'kv_map') {
                                        const entries = { ...base.entries };
                                        if (raw === '') delete entries[f.key];
                                        else entries[f.key] = raw;
                                        return { ...prev, [mod.id]: { kind: 'kv_map', entries } };
                                      }
                                      return prev;
                                    });
                                  }}
                                  className="df-input h-6 px-1.5 text-[11px]"
                                />
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
              </div>
            </div>
          )}

          {/* 剧情触发器状态快捷切换 */}
          {caps.directives && (effectiveMeta.storyDirectives || []).length > 0 && (
            <div className="space-y-1.5 border-t pt-3" style={{ borderColor: 'var(--border-subtle)' }}>
              <div className="text-[10.5px] font-medium" style={{ color: 'var(--text-muted)' }}>
                触发器状态调试（点击循环：底板 → 已触发 → 已结束 → 未触发）
              </div>
              <div className="flex flex-wrap gap-1.5">
                {(effectiveMeta.storyDirectives || [])
                  .filter((d) => d.lifecycle !== 'persistent' && (!scenarioId || isVisibleInScenario(d, scenarioId)))
                  .map((d) => {
                    const hasOv = Object.prototype.hasOwnProperty.call(directiveStatesOverride, d.id);
                    const ov = hasOv ? directiveStatesOverride[d.id] : undefined;
                    const eff = hasOv ? ov : effectiveState?.directiveStates?.[d.id];
                    const badge =
                      eff?.status === 'resolved'
                        ? '已结束'
                        : eff?.status === 'fired'
                          ? '已触发'
                          : '未触发';
                    return (
                      <button
                        key={d.id}
                        type="button"
                        onClick={() => {
                          setDirectiveStatesOverride((prev) => {
                            const next = { ...prev };
                            if (!hasOv) {
                              next[d.id] = { status: 'fired', turnId: 'sim' };
                            } else if (ov?.status === 'fired') {
                              next[d.id] = { status: 'resolved', turnId: 'sim' };
                            } else if (ov?.status === 'resolved') {
                              next[d.id] = null;
                            } else {
                              delete next[d.id];
                            }
                            return next;
                          });
                        }}
                        className="df-pill h-6 gap-1.5 px-2.5 text-[11px] transition-colors"
                        style={{
                          background: hasOv ? 'var(--accent-primary-soft)' : 'var(--bg-elevated)',
                          color: hasOv ? 'var(--accent-primary)' : 'var(--text-secondary)',
                        }}
                        title={`触发器 ${d.id}（${DIRECTIVE_LIFECYCLE_LABELS[d.lifecycle] || d.lifecycle}）`}
                      >
                        <span className="max-w-[140px] truncate">{d.title}</span>
                        <span className="font-mono text-[10px] opacity-80">[{badge}]</span>
                      </button>
                    );
                  })}
              </div>
            </div>
          )}

          {/* 可折叠高级状态 JSON 覆写抽屉 */}
          <div className="border-t pt-2.5" style={{ borderColor: 'var(--border-subtle)' }}>
            <button
              type="button"
              onClick={() => setAdvancedOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 text-[11px] font-medium"
              style={{ color: 'var(--text-secondary)' }}
            >
              {advancedOpen ? (
                <ChevronDown className="h-3.5 w-3.5" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5" />
              )}
              <span>高级状态 JSON 覆盖（characters / worldEntities / modules / directiveStates）</span>
            </button>
            {advancedOpen && (
              <div className="mt-2 space-y-2">
                <textarea
                  rows={5}
                  value={advancedJson}
                  onChange={(e) => setAdvancedJson(e.target.value)}
                  placeholder={`{\n  "characters": { "角色名": { "status": "活跃", "metrics": { "trust": 60 } } },\n  "worldEntities": { "item:通行证": { "name": "通行证", "kind": "item", "status": "active", "count": 1 } }\n}`}
                  className="df-input w-full p-2.5 font-mono text-[11px] leading-relaxed"
                  spellCheck={false}
                />
                {advancedError && (
                  <div
                    className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px]"
                    style={{
                      background: 'var(--accent-danger-soft)',
                      color: 'var(--accent-danger)',
                    }}
                  >
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    <span>{advancedError}</span>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* 试演结果区：指令 + 模块 + 词条门控 + 完整目录 */}
        {result && (
          <>
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              {/* 剧情触发器逐条判定明细 */}
              <div className="df-card space-y-2.5 p-3.5 sm:p-4">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 font-bold" style={{ color: 'var(--accent-primary)' }}>
                    <Flag className="h-3.5 w-3.5" />
                    <span>触发器判定（{result.storyDirectives.length}）</span>
                  </span>
                  <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                    激活 {result.storyDirectives.filter((d) => d.status === 'active').length}
                  </span>
                </div>
                {result.storyDirectives.length === 0 ? (
                  <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    {caps.directives ? '尚未配置剧情触发器。' : '当前作品未启用「剧情触发器与多结局」功能。'}
                  </div>
                ) : (
                  <div className="max-h-64 space-y-1.5 overflow-y-auto pr-1">
                    {result.storyDirectives.map((d) => {
                      const st = DIRECTIVE_STATUS_META[d.status] || DIRECTIVE_STATUS_META.unmet;
                      const lifecycleLabel = DIRECTIVE_LIFECYCLE_LABELS[d.lifecycle];
                      return (
                        <div key={d.id} className="df-surface space-y-1 p-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate font-semibold">
                              {d.title}{' '}
                              <span className="text-[10px] font-normal opacity-60">
                                ({lifecycleLabel})
                              </span>
                            </span>
                            <span
                              className="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium"
                              style={{ background: st.bg, color: st.color }}
                            >
                              {st.label}
                            </span>
                          </div>
                          {d.failedChecks && d.failedChecks.length > 0 && (
                            <div className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                              未满足：{d.failedChecks.join('；')}
                            </div>
                          )}
                          {d.onFireEffectsSummary && d.onFireEffectsSummary.length > 0 && (
                            <div className="text-[10.5px]" style={{ color: 'var(--accent-secondary)' }}>
                              触发后自动变化：{d.onFireEffectsSummary.join('；')}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* 自定义模块激活/休眠清单 */}
              <div className="df-card space-y-2.5 p-3.5 sm:p-4">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 font-bold" style={{ color: 'var(--accent-primary)' }}>
                    <Sliders className="h-3.5 w-3.5" />
                    <span>数据面板激活状态（{result.customModules.length}）</span>
                  </span>
                  <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                    活跃 {result.customModules.filter((m) => m.active).length} / 休眠{' '}
                    {result.customModules.filter((m) => !m.active).length}
                  </span>
                </div>
                {result.customModules.length === 0 ? (
                  <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    当前作品未声明自定义数据面板。
                  </div>
                ) : (
                  <div className="max-h-64 space-y-1.5 overflow-y-auto pr-1">
                    {result.customModules.map((m) => {
                      const schemaLabel =
                        m.schema === 'metric_map'
                          ? '多项数值组'
                          : m.schema === 'item_list'
                            ? '自由条目清单'
                            : '文字记录表';
                      return (
                      <div
                        key={m.id}
                        className="df-surface flex items-center justify-between gap-2 px-2.5 py-2"
                      >
                        <div className="min-w-0">
                          <div className="truncate font-semibold">
                            {m.label}{' '}
                            <span className="text-[10px] font-normal opacity-65">
                              [{schemaLabel}]
                            </span>
                          </div>
                          <div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                            {m.showInPrompt ? '写正文时展示给 AI' : '仅侧栏展示（不进 AI 上下文）'}
                          </div>
                        </div>
                        <span
                          className="shrink-0 rounded px-2 py-0.5 text-[10px] font-medium"
                          style={{
                            background: m.active ? 'var(--accent-secondary-soft)' : 'var(--bg-elevated)',
                            color: m.active ? 'var(--accent-secondary)' : 'var(--text-muted)',
                          }}
                        >
                          {m.active ? '活跃' : '休眠（不占上下文）'}
                        </span>
                      </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* 词条触发资格分栏 */}
            <div className="df-card space-y-3 p-3.5 sm:p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 font-bold" style={{ color: 'var(--accent-primary)' }}>
                  <Layers className="h-3.5 w-3.5" />
                  <span>
                    词条触发资格（常驻/自动 {result.entities.alwaysAndAuto.length} · 按需语义{' '}
                    {result.entities.semantic.length}）
                  </span>
                </span>
                <div className="df-segmented text-[11px]">
                  <button
                    type="button"
                    data-active={entityFilter === 'all'}
                    onClick={() => setEntityFilter('all')}
                    className="df-segmented-item h-6 px-2.5"
                  >
                    全部
                  </button>
                  <button
                    type="button"
                    data-active={entityFilter === 'blocked'}
                    onClick={() => setEntityFilter('blocked')}
                    className="df-segmented-item h-6 px-2.5"
                  >
                    仅看被拦截
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                    常驻 / 自动词条（{visibleAlwaysAuto.length}）
                  </div>
                  <div className="max-h-56 space-y-1 overflow-y-auto pr-1">
                    {visibleAlwaysAuto.length === 0 ? (
                      <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                        无匹配词条
                      </div>
                    ) : (
                      visibleAlwaysAuto.map((e) => {
                        const st = ENTITY_STATUS_META[e.status] || ENTITY_STATUS_META.blocked_by_gate;
                        return (
                          <div key={e.id} className="df-surface flex items-start justify-between gap-2 px-2.5 py-1.5">
                            <div className="min-w-0">
                              <div className="truncate font-medium">
                                {e.comment}
                                {e.region ? (
                                  <span className="ml-1.5 text-[10px] opacity-65">[{e.region}]</span>
                                ) : null}
                              </div>
                              {e.reason && (
                                <div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                                  {e.reason}
                                </div>
                              )}
                            </div>
                            <span
                              className="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium"
                              style={{ background: st.bg, color: st.color }}
                            >
                              {st.label}
                            </span>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                    按需召回词条（{visibleSemantic.length}）
                  </div>
                  <div className="max-h-56 space-y-1 overflow-y-auto pr-1">
                    {visibleSemantic.length === 0 ? (
                      <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                        无匹配词条
                      </div>
                    ) : (
                      visibleSemantic.map((e) => {
                        const st = ENTITY_STATUS_META[e.status] || ENTITY_STATUS_META.blocked_by_gate;
                        return (
                          <div key={e.id} className="df-surface flex items-start justify-between gap-2 px-2.5 py-1.5">
                            <div className="min-w-0">
                              <div className="truncate font-medium">
                                {e.comment}
                                {e.region ? (
                                  <span className="ml-1.5 text-[10px] opacity-65">[{e.region}]</span>
                                ) : null}
                              </div>
                              {e.reason && (
                                <div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                                  {e.reason}
                                </div>
                              )}
                            </div>
                            <span
                              className="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium"
                              style={{ background: st.bg, color: st.color }}
                            >
                              {st.label}
                            </span>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* 完整 L2 实时活体目录全文 */}
            <div className="df-card overflow-hidden">
              <div
                className="flex flex-wrap items-center justify-between gap-2 border-b px-3.5 py-2.5 text-xs sm:px-4"
                style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
              >
                <div className="flex flex-wrap items-center gap-2">
                  {caps.regions && (
                    <span
                      className="rounded-full px-2.5 py-0.5 text-[10px] font-semibold"
                      style={{ background: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' }}
                    >
                      所在大区：{result.currentRegion || '全区 / 通用'}
                    </span>
                  )}
                  <span style={{ color: 'var(--text-muted)' }}>
                    地点：{result.location}
                    {caps.storyPhases ? ` · 第 ${result.phase} 阶段${result.phaseName ? `（${result.phaseName}）` : ''}` : ''}
                    {` · 已过 ${result.elapsedDays} 天`}
                  </span>
                </div>
                <span className="font-mono text-[11px]" style={{ color: 'var(--accent-secondary)' }}>
                  {result.chars.toLocaleString()} 字 · ~{result.estTokens.toLocaleString()} tok
                </span>
              </div>
              <pre
                className="max-h-[56vh] overflow-auto whitespace-pre-wrap p-3.5 font-mono text-xs leading-relaxed sm:p-5"
                style={{ color: 'var(--text-main)' }}
              >
                {result.directoryText}
              </pre>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
