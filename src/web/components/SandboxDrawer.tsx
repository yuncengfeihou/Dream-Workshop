import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  BookMarked,
  BookPlus,
  BookmarkCheck,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Eye,
  Minus,
  Pencil,
  Plus,
  Puzzle,
  RotateCcw,
  ScrollText,
  Search,
  Skull,
  Sparkles,
  Users,
  Wand2,
  X,
} from 'lucide-react';
import { computeAgeReport } from '../../shared/calendar.js';
import { resolveMeterDefault, resolveWorldCapabilities } from '../../shared/world-capabilities.js';
import type {
  CanonExcerpt,
  CharacterLiveState,
  DirectiveEvaluationDetail,
  DomainEventPayload,
  DreamForgeWidgetSnapshot,
  FloorMemoryRecord,
  LiveWorldState,
  OpenLoopItem,
  PipelineNotice,
  SavePersonaSnapshot,
  StoryArcCompass,
  StoredDomainEvent,
  WorldPackMeta,
} from '../../shared/types.js';
import { OPEN_LOOP_TENSION_LABELS } from '../../shared/open-loops.js';
import { api, assetUrl, type PromoteEntityPayload } from '../api.js';
import { getCharacterStatusStyle } from '../characterStatus.js';
import {
  CSE_LAYER_LABELS,
  CSE_VISIBILITY_LABELS,
  EPISTEMIC_VISIBILITY_META,
  OPEN_LOOP_KIND_LABELS,
  OPEN_LOOP_STATUS_META,
  UI_DOMAIN_TERMS,
  formatEventBadge,
} from '../domainLabels.js';
import type { WorkspaceId } from './NavRail.js';
import { ConfirmDialog } from './DialogModal.js';
import { PromoteEntityModal, type PromoteEntityTarget } from './PromoteEntityModal.js';
import { SandboxAdaptivePanels } from './SandboxAdaptivePanels.js';
import { SandboxWidgetFrame, type WidgetHostActions } from './SandboxWidgetFrame.js';
import { PluginMountSlot, useOptionalPluginRuntime } from '../plugins/plugin-runtime.js';

interface Props {
  worldPackMeta: WorldPackMeta;
  scenarioCount?: number;
  currentScenarioTitle?: string;
  hasReferenceCanon: boolean;
  currentRegion?: string;
  state: LiveWorldState;
  persona?: SavePersonaSnapshot;
  directiveEvaluations?: DirectiveEvaluationDetail[];
  activeModuleIds?: string[];
  staticEntityKeys?: {
    characters: string[];
    worldEntities: string[];
  };
  latestEvents: StoredDomainEvent[];
  l2Volumes: Array<{
    id: string;
    volumeIndex: number;
    fromTurnIndex: number;
    toTurnIndex: number;
    title: string;
    summaryText: string;
  }>;
  recentFloorMemories: FloorMemoryRecord[];
  widgetSnapshot?: DreamForgeWidgetSnapshot;
  widgetHostActions?: WidgetHostActions;
  onToggleEvent: (eventId: string, enabled: boolean) => void;
  onManualInstruction: (instruction: string) => Promise<void>;
  onApplyStateEvents?: (events: DomainEventPayload[]) => Promise<void>;
  onPromoteEntity?: (payload: PromoteEntityPayload) => Promise<void>;
  onQuickResolveLoop?: (loopId: string) => Promise<void>;
  onJumpWorkspace?: (ws: WorkspaceId) => void;
  onClose?: () => void;
  onNotice?: (notice: PipelineNotice) => void;
}

export type BuiltinTabKey = 'overview' | 'characters' | 'memory' | 'canon';
export type PluginTabKey = `plugin:${string}`;
export type TabKey = BuiltinTabKey | `ext:${string}` | PluginTabKey;

export function resolveVisibleSandboxTabs(
  builtinTabs: readonly BuiltinTabKey[],
  extensionIds: readonly string[],
  hiddenSections: readonly string[] = [],
): TabKey[] {
  const hidden = new Set(hiddenSections);
  return [
    ...builtinTabs.filter((tab) => !hidden.has(tab)),
    ...extensionIds.map((id) => `ext:${id}` as const),
  ];
}

function getMeterColorVar(color?: 'gold' | 'jade' | 'crimson' | 'neutral'): string {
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

function clampMeterValue(value: number, min?: number, max?: number): number {
  let out = value;
  if (min !== undefined) out = Math.max(min, out);
  if (max !== undefined) out = Math.min(max, out);
  return out;
}

export const SandboxDrawer: React.FC<Props> = ({
  worldPackMeta,
  scenarioCount = 1,
  currentScenarioTitle,
  hasReferenceCanon,
  currentRegion,
  state,
  persona,
  directiveEvaluations,
  activeModuleIds,
  staticEntityKeys,
  latestEvents,
  l2Volumes,
  recentFloorMemories,
  widgetSnapshot,
  widgetHostActions,
  onToggleEvent,
  onManualInstruction,
  onApplyStateEvents,
  onPromoteEntity,
  onQuickResolveLoop,
  onJumpWorkspace,
  onClose,
  onNotice,
}) => {
  const [tab, setTab] = useState<TabKey>('overview');
  const [manualText, setManualText] = useState('');
  const [manualBusy, setManualBusy] = useState(false);
  const [manualEditOpen, setManualEditOpen] = useState(false);
  const [latestEventsOpen, setLatestEventsOpen] = useState(false);
  const [volumesOpen, setVolumesOpen] = useState(false);
  const [resolvingLoopId, setResolvingLoopId] = useState<string | null>(null);
  const [resolveLoopTarget, setResolveLoopTarget] = useState<OpenLoopItem | null>(null);
  const [arcClearConfirmOpen, setArcClearConfirmOpen] = useState(false);
  const [meterBusyKey, setMeterBusyKey] = useState<string | null>(null);
  const [editingMeterKey, setEditingMeterKey] = useState<string | null>(null);
  const [editingMeterVal, setEditingMeterVal] = useState<string>('');
  const [promoteTarget, setPromoteTarget] = useState<PromoteEntityTarget | null>(null);
  const [arcDraft, setArcDraft] = useState<StoryArcCompass | null>(null);
  const [arcMilestonesText, setArcMilestonesText] = useState('');
  const [arcCostsText, setArcCostsText] = useState('');
  const [arcBusy, setArcBusy] = useState(false);
  const [personaProfileExpanded, setPersonaProfileExpanded] = useState(false);

  useEffect(() => {
    setPersonaProfileExpanded(false);
  }, [persona?.source, persona?.name, persona?.personaId, worldPackMeta.id]);

  const [canonQuery, setCanonQuery] = useState('');
  const [canonSource, setCanonSource] = useState<'all' | 'chapter' | 'wiki'>('all');
  const [canonSpoilerGuard, setCanonSpoilerGuard] = useState(false);
  const [canonResults, setCanonResults] = useState<CanonExcerpt[]>([]);
  const [canonSearching, setCanonSearching] = useState(false);

  const caps = useMemo(() => resolveWorldCapabilities(worldPackMeta), [worldPackMeta]);
  const age = computeAgeReport(state, worldPackMeta.calendarConfig);
  const personaDisplay: SavePersonaSnapshot = persona ?? {
    source: 'worldpack_default',
    name: state.protagonist.name || worldPackMeta.protagonistName,
    profile: '',
  };
  const personaSourceLabel: Record<SavePersonaSnapshot['source'], string> = {
    worldpack_default: '作品默认',
    worldpack_renamed: '默认改名',
    global_persona: '我的面具',
    custom: '临时自定义',
  };
  const hiddenSet = useMemo(
    () => new Set(worldPackMeta.uiConfig?.sidebarLayout?.hiddenSections || []),
    [worldPackMeta.uiConfig?.sidebarLayout?.hiddenSections],
  );
  const effectiveRegion = (currentRegion || state.world.region || '').trim();
  const staticCharSet = useMemo(
    () => new Set(staticEntityKeys?.characters || []),
    [staticEntityKeys?.characters],
  );
  const staticWorldEntitySet = useMemo(
    () => new Set(staticEntityKeys?.worldEntities || []),
    [staticEntityKeys?.worldEntities],
  );

  const sidebarExtensions = useMemo(
    () =>
      (worldPackMeta.uiExtensions || []).filter(
        (ext) => ext && ext.enabled !== false && ext.slot === 'sidebar_tab',
      ),
    [worldPackMeta.uiExtensions],
  );

  const visibleTabs = useMemo(
    () => resolveVisibleSandboxTabs(
      hasReferenceCanon ? ['overview', 'characters', 'memory', 'canon'] : ['overview', 'characters', 'memory'],
      sidebarExtensions.map((ext) => ext.id),
      [...hiddenSet],
    ),
    [hasReferenceCanon, sidebarExtensions, hiddenSet],
  );

  const pluginRuntimeCtx = useOptionalPluginRuntime();
  const pluginRuntime = pluginRuntimeCtx?.runtime ?? null;
  const pluginRuntimeVersion = pluginRuntimeCtx?.version ?? 0;
  const pluginSidebarTabs = useMemo(() => {
    if (!pluginRuntime) return [];
    const list: Array<{
      key: PluginTabKey;
      pluginId: string;
      tabId: string;
      title: string;
      pluginName: string;
    }> = [];
    for (const plugin of pluginRuntime.getPlugins()) {
      if (!plugin.enabled || !plugin.valid || plugin.circuitBroken) continue;
      for (const tab of plugin.ui?.sidebarTabs || []) {
        if (!pluginRuntime.hasSlotRenderer(plugin.id, 'sidebar_tab', tab.id)) continue;
        list.push({
          key: `plugin:${plugin.id}:${tab.id}`,
          pluginId: plugin.id,
          tabId: tab.id,
          title: tab.title,
          pluginName: plugin.name,
        });
      }
    }
    return list;
  }, [pluginRuntime, pluginRuntimeVersion]);
  const pluginTabKeys = useMemo(
    () => pluginSidebarTabs.map((item) => item.key as TabKey),
    [pluginSidebarTabs],
  );

  useEffect(() => {
    if (!visibleTabs.includes(tab) && !pluginTabKeys.includes(tab)) {
      setTab(visibleTabs[0] || 'overview');
    }
  }, [tab, visibleTabs, pluginTabKeys]);

  const chars = Object.entries(state.characters);
  const coreChars = chars.filter(([, c]) => c.tier === 'core');
  const vipChars = chars.filter(([, c]) => c.tier === 'vip' || c.tier === 'promoted');
  const minorChars = chars.filter(([, c]) => c.tier === 'minor');

  const activeLoops = state.openLoops.filter((l) => l.status === 'open' || l.status === 'progressed');
  const closedLoops = state.openLoops.filter((l) => l.status !== 'open' && l.status !== 'progressed');
  const allBuckets = useMemo(() => {
    const declaredKeys = new Set(worldPackMeta.buckets.map((b) => b.key));
    const extras = Object.keys(state.buckets || {})
      .filter((k) => !declaredKeys.has(k) && Object.keys(state.buckets[k] || {}).length > 0)
      .map((k) => ({ key: k, label: k }));
    return [...worldPackMeta.buckets, ...extras];
  }, [worldPackMeta.buckets, state.buckets]);

  const applyMeterAdjustment = async (params: {
    opKey: string;
    scope: 'protagonist' | 'character';
    target?: string;
    meterKey: string;
    nextVal: number;
    min?: number;
    max?: number;
  }) => {
    if (!onApplyStateEvents || meterBusyKey) return;
    if (!Number.isFinite(params.nextVal)) return;
    const clamped = clampMeterValue(params.nextVal, params.min, params.max);
    setMeterBusyKey(params.opKey);
    try {
      await onApplyStateEvents([
        {
          type: 'METER_CHANGED',
          scope: params.scope,
          target: params.target,
          meterKey: params.meterKey,
          delta: 0,
          setValue: clamped,
          reason: '沙盘手动微调',
        },
      ]);
    } catch (err) {
      pushError('数值微调', '更新数值失败', err);
    } finally {
      setMeterBusyKey(null);
    }
  };

  const arcCompass = state.director?.arcCompass;
  const startArcEdit = () => {
    if (!arcCompass) return;
    setArcDraft(structuredClone(arcCompass));
    setArcMilestonesText(arcCompass.milestones.map((milestone) => milestone.text).join('\n'));
    setArcCostsText(arcCompass.costs.join('\n'));
  };
  const saveArcDraft = async () => {
    if (!arcDraft || !onApplyStateEvents || arcBusy) return;
    const milestones = arcMilestonesText.split('\n').map((text) => text.trim()).filter(Boolean).map((text, index) => ({
      id: arcDraft.milestones[index]?.id || `m_${Date.now().toString(36)}_${index}`,
      text,
      done: arcDraft.milestones[index]?.done || false,
    }));
    setArcBusy(true);
    try {
      await onApplyStateEvents([{ type: 'STORY_ARC_UPDATED', arcCompass: { ...arcDraft, milestones, costs: arcCostsText.split('\n').map((cost) => cost.trim()).filter(Boolean) } }]);
      setArcDraft(null);
    } finally {
      setArcBusy(false);
    }
  };
  const updateArcMilestone = async (milestoneId: string) => {
    if (!onApplyStateEvents || arcBusy) return;
    setArcBusy(true);
    try {
      await onApplyStateEvents([{ type: 'STORY_ARC_UPDATED', completedMilestoneIds: [milestoneId] }]);
    } finally {
      setArcBusy(false);
    }
  };
  const clearArcCompass = async () => {
    if (!onApplyStateEvents || arcBusy) return;
    setArcBusy(true);
    try {
      await onApplyStateEvents([{ type: 'STORY_ARC_UPDATED', arcCompass: null }]);
      setArcDraft(null);
    } finally {
      setArcBusy(false);
    }
  };

  const renderCharacterMetrics = (charName: string, c: CharacterLiveState) => {
    const defs = worldPackMeta.characterMetrics || [];
    if (!caps.characterMetrics || defs.length === 0) return null;
    return (
      <div className="mt-2 space-y-1.5 border-t pt-2" style={{ borderColor: 'var(--border-subtle)' }}>
        {defs.map((m) => {
          const cur = c.metrics?.[m.key] ?? resolveMeterDefault(m);
          const pct =
            m.max !== undefined && m.max > (m.min ?? 0)
              ? Math.max(0, Math.min(100, ((cur - (m.min ?? 0)) / (m.max - (m.min ?? 0))) * 100))
              : null;
          const col = getMeterColorVar(m.color);
          const step = m.max !== undefined && m.max - (m.min ?? 0) >= 50 ? 5 : 1;
          const opKey = `cm:${charName}:${m.key}`;
          return (
            <div key={m.key} className="space-y-0.5">
              <div className="flex items-center justify-between gap-2 text-[10.5px]">
                <span style={{ color: 'var(--text-muted)' }}>{m.label}</span>
                <div className="flex items-center gap-1">
                  {onApplyStateEvents && (
                    <button
                      type="button"
                      disabled={meterBusyKey === opKey}
                      onClick={() =>
                        void applyMeterAdjustment({
                          opKey,
                          scope: 'character',
                          target: charName,
                          meterKey: m.key,
                          nextVal: cur - step,
                          min: m.min,
                          max: m.max,
                        })
                      }
                      className="df-btn-ghost h-4.5 w-4.5 p-0"
                      title={`-${step}`}
                    >
                      <Minus className="h-2.5 w-2.5" />
                    </button>
                  )}
                  <span className="df-tabular min-w-[2.4rem] text-center font-semibold" style={{ color: col }}>
                    {cur}
                    {m.unit || ''}
                  </span>
                  {onApplyStateEvents && (
                    <button
                      type="button"
                      disabled={meterBusyKey === opKey}
                      onClick={() =>
                        void applyMeterAdjustment({
                          opKey,
                          scope: 'character',
                          target: charName,
                          meterKey: m.key,
                          nextVal: cur + step,
                          min: m.min,
                          max: m.max,
                        })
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

  const allTabs: Array<readonly [TabKey, string, React.ComponentType<{ className?: string }>, boolean]> = [
            ['overview', UI_DOMAIN_TERMS.overview, ScrollText, false],
            ['characters', UI_DOMAIN_TERMS.characters, Users, false],
            ['memory', UI_DOMAIN_TERMS.memory, BookmarkCheck, false],
    ...(hasReferenceCanon ? ([['canon', UI_DOMAIN_TERMS.canon, Search, false]] as const) : []),
    ...sidebarExtensions.map((ext) => [`ext:${ext.id}` as TabKey, ext.title, Puzzle, true] as const),
    ...pluginSidebarTabs.map((item) => [item.key, item.title, Puzzle, true] as const),
  ];
  const tabs = allTabs.filter(([key]) => visibleTabs.includes(key) || pluginTabKeys.includes(key));

  const activeSidebarExt = visibleTabs.includes(tab) && tab.startsWith('ext:')
    ? sidebarExtensions.find((e) => e.id === tab.slice(4)) || null
    : null;
  const activePluginTab = tab.startsWith('plugin:')
    ? pluginSidebarTabs.find((item) => item.key === tab) || null
    : null;

  const canonReqSeqRef = useRef(0);

  useEffect(() => {
    canonReqSeqRef.current += 1;
    setCanonResults([]);
    setCanonSearching(false);
  }, [worldPackMeta.id]);

  const latestMemories = useMemo(
    () => [...recentFloorMemories].reverse().slice(0, 8),
    [recentFloorMemories],
  );

  const pushError = (stage: string, title: string, err: unknown) => {
    onNotice?.({
      id: `ntc_drawer_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      level: 'error',
      stage,
      title,
      detail: err instanceof Error ? err.message : String(err),
      createdAt: Date.now(),
    });
  };

  const handleManualSubmit = async () => {
    if (!manualText.trim() || manualBusy) return;
    setManualBusy(true);
    try {
      await onManualInstruction(manualText.trim());
      setManualText('');
    } catch (err) {
      pushError('状态速改指令', '手工状态变更失败', err);
    } finally {
      setManualBusy(false);
    }
  };

  const handleCanonSearch = async () => {
    if (!canonQuery.trim() || canonSearching) return;
    const seq = ++canonReqSeqRef.current;
    setCanonSearching(true);
    try {
      const res = await api.searchCanon({
        worldPackId: worldPackMeta.id,
        q: canonQuery.trim(),
        maxPhase: canonSpoilerGuard ? state.world.phase : 99,
        source: canonSource,
      });
      if (seq !== canonReqSeqRef.current) return;
      setCanonResults(res.excerpts);
    } catch (err) {
      if (seq !== canonReqSeqRef.current) return;
      pushError('原著典籍检索', '典籍检索失败', err);
    } finally {
      if (seq === canonReqSeqRef.current) setCanonSearching(false);
    }
  };

  const showAgeCard = caps.calendarAging;
  const visibleProtagonistMeters = caps.protagonistMetrics ? worldPackMeta.meters : [];
  const topMetricsCount = (showAgeCard ? 1 : 0) + visibleProtagonistMeters.length;
  const gridColsClass =
    topMetricsCount <= 1
      ? 'grid-cols-1'
      : topMetricsCount === 2
        ? 'grid-cols-2'
        : topMetricsCount === 4
          ? 'grid-cols-4'
          : topMetricsCount >= 3
            ? 'grid-cols-3'
            : 'grid-cols-2';

  return (
    <aside
      className="df-sandbox-drawer relative z-10 flex h-full w-[min(372px,92vw)] shrink-0 flex-col border-l text-sm"
      style={{ background: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
    >
      {/* 顶部按 capabilities 自适应的时空与数值条概览 */}
      <div className="px-4 pb-3.5 pt-4">
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <span className="truncate text-[11.5px] font-semibold tracking-wide" style={{ color: 'var(--accent-primary)' }}>
            {caps.storyPhases && state.world.phaseName ? state.world.phaseName : '实时沙盘'}
          </span>
          <div className="flex shrink-0 items-center gap-1.5">
            {caps.regions && effectiveRegion && (
              <span
                className="df-pill h-5 shrink-0 px-2 text-[10px] font-medium"
                style={{ background: 'var(--accent-secondary-soft)', color: 'var(--accent-secondary)' }}
              >
                {effectiveRegion}
              </span>
            )}
            {caps.referenceTimeline && state.world.scriptState && (
              <span
                className="df-pill h-5 shrink-0 px-2 text-[10px] font-medium"
                style={{ background: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' }}
              >
                {state.world.scriptState}
              </span>
            )}
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                className="df-btn-ghost h-7 w-7 p-0"
                title="关闭侧边沙盘"
                aria-label="关闭侧边沙盘"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
        <div className="text-[15px] font-semibold leading-snug" style={{ color: 'var(--text-main)' }}>
          {state.world.eraDate}
          {state.world.weather ? ` · ${state.world.weather}` : ''}
        </div>
        <div className="mt-0.5 text-[11.5px]" style={{ color: 'var(--text-muted)' }}>
          {state.world.location}
          {caps.calendarAging
            ? ` · 已历 ${age.elapsedYears} 年 / ${state.world.elapsedDays} 天`
            : state.world.elapsedDays > 0
              ? ` · 第 ${state.world.elapsedDays} 天`
              : ''}
        </div>

        {topMetricsCount > 0 && (
          <div className={`mt-3.5 grid gap-1.5 ${gridColsClass}`}>
            {showAgeCard && (
              <div className="df-surface flex flex-col justify-between px-2 py-2.5 text-center">
                <div className="truncate text-[10px]" style={{ color: 'var(--text-muted)' }}>
                  {state.protagonist.name}实龄
                </div>
                <div className="df-tabular mt-1.5 text-[13.5px] font-semibold leading-none" style={{ color: 'var(--text-main)' }}>
                  {age.protagonistAge} 岁
                </div>
                <div className="mt-2 h-[3px]" />
              </div>
            )}
            {visibleProtagonistMeters.map((m) => {
              const rawVal = state.protagonist.meters[m.key];
              const val = typeof rawVal === 'number' ? rawVal : resolveMeterDefault(m);
              const pct =
                m.max !== undefined && m.max > (m.min ?? 0)
                  ? Math.max(0, Math.min(100, ((val - (m.min ?? 0)) / (m.max - (m.min ?? 0))) * 100))
                  : null;
              const col = getMeterColorVar(m.color);
              const selected = editingMeterKey === m.key;
              return (
                <button
                  key={m.key}
                  type="button"
                  onClick={() => {
                    if (!onApplyStateEvents) return;
                    if (selected) {
                      setEditingMeterKey(null);
                    } else {
                      setEditingMeterKey(m.key);
                      setEditingMeterVal(String(val));
                    }
                  }}
                  className="df-surface-interactive flex flex-col justify-between px-2 py-2.5 text-center"
                  style={{ borderColor: selected ? 'var(--border-strong)' : 'transparent' }}
                  title={onApplyStateEvents ? `点击手动微调「${m.label}」` : m.label}
                >
                  <div className="flex items-center justify-center gap-1 truncate text-[10px]" style={{ color: 'var(--text-muted)' }}>
                    <span className="truncate">{m.label}</span>
                    {onApplyStateEvents && <Pencil className="h-2.5 w-2.5 shrink-0 opacity-60" />}
                  </div>
                  <div className="df-tabular mt-1.5 text-[13.5px] font-semibold leading-none" style={{ color: col }}>
                    {val}
                    {m.unit || ''}
                  </div>
                  {pct !== null ? (
                    <div className="mt-2 h-[3px] w-full overflow-hidden rounded-full" style={{ background: 'var(--bg-app)' }}>
                      <div className="h-full rounded-full transition-all" style={{ width: `${pct}%`, background: col }} />
                    </div>
                  ) : (
                    <div className="mt-2 h-[3px]" />
                  )}
                </button>
              );
            })}
          </div>
        )}

        {/* 主角数值点选行内微调条 */}
        {editingMeterKey && onApplyStateEvents && (() => {
          const m = worldPackMeta.meters.find((x) => x.key === editingMeterKey);
          if (!m) return null;
          const rawVal = state.protagonist.meters[m.key];
          const cur = typeof rawVal === 'number' ? rawVal : resolveMeterDefault(m);
          const step = m.max !== undefined && m.max - (m.min ?? 0) >= 50 ? 5 : 1;
          const opKey = `pm:${m.key}`;
          const isValidMeterInput =
            editingMeterVal.trim() !== '' && Number.isFinite(Number(editingMeterVal));
          const parsedMeterVal = isValidMeterInput ? Number(editingMeterVal) : NaN;
          return (
            <div className="df-surface mt-2 flex items-center gap-1.5 px-2.5 py-2 text-[11px]">
              <span className="shrink-0 font-medium" style={{ color: 'var(--text-secondary)' }}>
                {m.label}
              </span>
              <button
                type="button"
                disabled={meterBusyKey === opKey}
                onClick={() => {
                  const next = clampMeterValue(cur - step, m.min, m.max);
                  setEditingMeterVal(String(next));
                  void applyMeterAdjustment({ opKey, scope: 'protagonist', meterKey: m.key, nextVal: next, min: m.min, max: m.max });
                }}
                className="df-btn h-6 px-1.5 text-[10px]"
              >
                -{step}
              </button>
              <input
                type="number"
                min={m.min}
                max={m.max}
                value={editingMeterVal}
                onChange={(e) => setEditingMeterVal(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && isValidMeterInput) {
                    void applyMeterAdjustment({
                      opKey,
                      scope: 'protagonist',
                      meterKey: m.key,
                      nextVal: clampMeterValue(parsedMeterVal, m.min, m.max),
                      min: m.min,
                      max: m.max,
                    }).then(() => setEditingMeterKey(null));
                  }
                }}
                className="df-input h-6 w-16 px-1.5 text-center text-[11px]"
              />
              <button
                type="button"
                disabled={meterBusyKey === opKey}
                onClick={() => {
                  const next = clampMeterValue(cur + step, m.min, m.max);
                  setEditingMeterVal(String(next));
                  void applyMeterAdjustment({ opKey, scope: 'protagonist', meterKey: m.key, nextVal: next, min: m.min, max: m.max });
                }}
                className="df-btn h-6 px-1.5 text-[10px]"
              >
                +{step}
              </button>
              <button
                type="button"
                disabled={meterBusyKey === opKey || !isValidMeterInput}
                onClick={() =>
                  void applyMeterAdjustment({
                    opKey,
                    scope: 'protagonist',
                    meterKey: m.key,
                    nextVal: clampMeterValue(parsedMeterVal, m.min, m.max),
                    min: m.min,
                    max: m.max,
                  }).then(() => setEditingMeterKey(null))
                }
                className="df-btn-primary h-6 px-2 text-[10px]"
              >
                应用
              </button>
              <button
                type="button"
                onClick={() => setEditingMeterKey(null)}
                className="df-btn-ghost ml-auto h-6 w-6 p-0"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          );
        })()}
      </div>

      {/* 极简下划线标签栏（5 项舒朗排布，不贴边不拥挤） */}
      <div
        role="tablist"
        aria-label="实时沙盘页签"
        className="flex items-stretch overflow-x-auto border-b px-3 text-[11px]"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        {tabs.map(([k, label, Icon, isExt]) => {
          const active = tab === k;
          return (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setTab(k)}
              className="flex h-9 flex-1 shrink-0 items-center justify-center gap-1 whitespace-nowrap px-1.5 transition-colors"
              style={{
                color: active
                  ? 'var(--accent-primary)'
                  : isExt
                    ? 'var(--accent-secondary)'
                    : 'var(--text-muted)',
                borderBottom: active ? '2px solid var(--accent-primary)' : '2px solid transparent',
                fontWeight: active ? 600 : 400,
              }}
              title={
                String(k).startsWith('plugin:')
                  ? `应用插件面板：${label}`
                  : isExt
                    ? `作品微件：${label}`
                    : label
              }
            >
              <Icon className="h-3 w-3 shrink-0" />
              <span className="leading-none">{label}</span>
            </button>
          );
        })}
      </div>

      {/* 内容滚动区 */}
      <div className="flex-1 space-y-4 overflow-y-auto p-4 text-xs leading-relaxed">
        {visibleTabs.length === 0 && pluginSidebarTabs.length === 0 && (
          <div className="df-surface space-y-2 p-4 text-center text-[11.5px]" role="status">
            <div className="font-medium" style={{ color: 'var(--text-main)' }}>侧边沙盘的内建页签已全部隐藏</div>
            <div style={{ color: 'var(--text-muted)' }}>可在「玩法与规则 → 进阶扩展 → 微件与沙盘页签」取消勾选「隐藏默认沙盘页签」中已隐藏的项目以恢复显示。</div>
          </div>
        )}

        {visibleTabs.includes(tab) && activeSidebarExt && widgetSnapshot && (
          <SandboxWidgetFrame
            extension={activeSidebarExt}
            snapshot={widgetSnapshot}
            showHeader
            onFillInput={widgetHostActions?.onFillInput}
            onSubmitAction={widgetHostActions?.onSubmitAction}
            onTriggerSkill={widgetHostActions?.onTriggerSkill}
            onEmitStateEvents={widgetHostActions?.onEmitStateEvents}
            onStageTurnPayload={widgetHostActions?.onStageTurnPayload}
          />
        )}

        {activePluginTab && pluginRuntime && (
          <div
            data-plugin-sidebar-tab={`${activePluginTab.pluginId}:${activePluginTab.tabId}`}
            data-plugin-id={activePluginTab.pluginId}
            className="min-w-0"
          >
            <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>
              <Puzzle className="h-3.5 w-3.5" style={{ color: 'var(--accent-primary)' }} />
              <span>{activePluginTab.title}</span>
              <span className="font-normal opacity-75">· {activePluginTab.pluginName}</span>
            </div>
            <PluginMountSlot
              pluginId={activePluginTab.pluginId}
              slotType="sidebar_tab"
              slotId={activePluginTab.tabId}
              mountKey={`${pluginRuntime.getSnapshot().saveId ?? ''}:${activePluginTab.pluginId}:${activePluginTab.tabId}`}
              context={{
                saveId: pluginRuntime.getSnapshot().saveId,
                headTurnId: pluginRuntime.getSnapshot().headTurnId,
                headTurnIndex: pluginRuntime.getSnapshot().headTurnIndex,
                contentRevision: pluginRuntime.getSnapshot().contentRevision,
                attachmentRevision: pluginRuntime.getSnapshot().attachmentRevision,
                tabId: activePluginTab.tabId,
              }}
              contextKey={`${pluginRuntime.getSnapshot().saveId ?? ''}:${activePluginTab.pluginId}:${activePluginTab.tabId}:${pluginRuntime.getSnapshot().headTurnId ?? ''}:${pluginRuntime.getSnapshot().headTurnIndex ?? ''}:${pluginRuntime.getSnapshot().contentRevision ?? ''}:${pluginRuntime.getSnapshot().attachmentRevision ?? ''}`}
              className="min-w-0"
            />
          </div>
        )}

        {visibleTabs.includes('overview') && tab === 'overview' && (
          <>
            <section data-testid="sandbox-persona-card">
              <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>
                <Users className="h-3.5 w-3.5" style={{ color: 'var(--accent-primary)' }} />
                <span>当前扮演面具</span>
              </div>
              <div className="df-surface p-3">
                <div className="flex items-center gap-2.5">
                  {personaDisplay.avatarAsset ? (
                    <img
                      src={assetUrl(personaDisplay.avatarAsset)}
                      alt={personaDisplay.name}
                      className="h-9 w-9 shrink-0 rounded-full object-cover"
                    />
                  ) : (
                    <span
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-semibold"
                      style={{ background: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' }}
                    >
                      {personaDisplay.name.slice(0, 1) || '面'}
                    </span>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span
                        className="min-w-0 flex-1 truncate text-xs font-semibold"
                        style={{ color: 'var(--text-main)' }}
                        title={personaDisplay.name}
                      >
                        {personaDisplay.name}
                      </span>
                      <span
                        className="df-pill h-4.5 shrink-0 px-1.5 text-[10px] font-medium"
                        style={{ background: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' }}
                      >
                        {personaSourceLabel[personaDisplay.source] || personaDisplay.source}
                      </span>
                    </div>
                    <div className="mt-0.5 flex items-center gap-1.5 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                      <span>只读身份快照</span>
                      {personaDisplay.profile.trim() && (
                        <button
                          type="button"
                          data-testid="sandbox-persona-toggle-profile"
                          onClick={() => setPersonaProfileExpanded((value) => !value)}
                          className="underline-offset-2 hover:underline"
                          style={{ color: 'var(--accent-primary)' }}
                        >
                          {personaProfileExpanded ? '收起人设' : '展开人设'}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
                {personaDisplay.profile.trim() && personaProfileExpanded && (
                  <div
                    className="df-fade-in mt-2 max-h-48 overflow-y-auto whitespace-pre-wrap break-words rounded-lg p-2.5 text-[11px] leading-relaxed"
                    style={{ background: 'var(--bg-page)', color: 'var(--text-secondary)' }}
                  >
                    {personaDisplay.profile}
                  </div>
                )}
              </div>
            </section>

            {(state.protagonist.currentFocus || state.protagonist.rankTitle || state.protagonist.health) && (
              <section>
                <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>
                  <Sparkles className="h-3.5 w-3.5" style={{ color: 'var(--accent-primary)' }} />
                  <span>当前看点与身份</span>
                </div>
                <div className="df-surface p-3">
                  {state.protagonist.currentFocus && (
                    <div style={{ color: 'var(--text-main)' }}>{state.protagonist.currentFocus}</div>
                  )}
                  {(state.protagonist.rankTitle || state.protagonist.health) && (
                    <div className="mt-1.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      {[
                        state.protagonist.rankTitle || '',
                        state.protagonist.health ? `状态：${state.protagonist.health}` : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </div>
                  )}
                </div>
              </section>
            )}

            {/* 直接修改状态：默认折叠为单行轻量入口，释放首屏空间 */}
            <section>
              {!manualEditOpen ? (
                <button
                  type="button"
                  onClick={() => setManualEditOpen(true)}
                  aria-expanded={false}
                  className="df-surface-interactive flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-[11.5px]"
                >
                  <span className="flex items-center gap-1.5 font-medium" style={{ color: 'var(--text-secondary)' }}>
                    <Wand2 className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--accent-secondary)' }} />
                    <span>直接修改状态</span>
                  </span>
                  <span className="flex items-center gap-1 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                    <span>输入自然语言指令</span>
                    <ChevronRight className="h-3 w-3" />
                  </span>
                </button>
              ) : (
                <div className="df-surface space-y-2 p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-[11px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                      <Wand2 className="h-3.5 w-3.5" style={{ color: 'var(--accent-secondary)' }} />
                      <span>直接修改状态</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => setManualEditOpen(false)}
                      className="df-btn-ghost h-5 px-1.5 text-[10.5px]"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      收起
                    </button>
                  </div>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      autoFocus
                      value={manualText}
                      onChange={(e) => setManualText(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void handleManualSubmit();
                        else if (e.key === 'Escape') {
                          e.preventDefault();
                          e.stopPropagation();
                          setManualEditOpen(false);
                        }
                      }}
                      disabled={manualBusy}
                      placeholder={
                        worldPackMeta.narrativeGuidance.manualInstructionPlaceholder ||
                        '如：跳过一年，新增人物状态或调整数值'
                      }
                      className="df-input h-8 flex-1 px-2.5 text-[11.5px]"
                    />
                    <button
                      type="button"
                      onClick={() => void handleManualSubmit()}
                      disabled={manualBusy || !manualText.trim()}
                      className="inline-flex h-8 shrink-0 items-center justify-center rounded-lg px-3 text-[11.5px] font-semibold transition-opacity hover:opacity-90 disabled:opacity-40"
                      style={{ background: 'var(--accent-secondary-soft)', color: 'var(--accent-secondary)' }}
                    >
                      {manualBusy ? '写入…' : '生效'}
                    </button>
                  </div>
                </div>
              )}
            </section>

            {showAgeCard && age.benchmarksText && (
              <section>
                <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>
                  <Clock className="h-3.5 w-3.5" style={{ color: 'var(--accent-primary)' }} />
                  <span>确定性年龄标尺</span>
                </div>
                <div className="df-surface p-3 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                  {age.benchmarksText}
                </div>
              </section>
            )}

            {/* 按能力自适应：动态词条（据点/势力/道具/规则）+ 自定义模块 + 生效触发器进度 */}
            <SandboxAdaptivePanels
              worldPackMeta={worldPackMeta}
              state={state}
              currentRegion={effectiveRegion}
              directiveEvaluations={directiveEvaluations}
              activeModuleIds={activeModuleIds}
              staticWorldEntityKeys={staticWorldEntitySet}
              onApplyStateEvents={onApplyStateEvents}
              onOpenPromote={setPromoteTarget}
            />

            {allBuckets.map((bucket) => {
              const entries = Object.entries(state.buckets[bucket.key] || {});
              if (entries.length === 0) return null;
              return (
                <section key={bucket.key}>
                  <div className="mb-2 text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>
                    {bucket.label}
                  </div>
                  <div className="space-y-1.5">
                    {entries.map(([k, v]) => (
                      <div
                        key={k}
                        className="df-surface flex items-start justify-between gap-2 px-3 py-2"
                      >
                        <span className="font-medium">{k}</span>
                        <span
                          className="shrink-0 text-[11px]"
                          style={{
                            color: /改写|完结|解决/.test(v)
                              ? 'var(--accent-secondary)'
                              : /进行|推进/.test(v)
                                ? 'var(--accent-primary)'
                                : 'var(--text-muted)',
                          }}
                        >
                          {v}
                        </span>
                      </div>
                    ))}
                  </div>
                </section>
              );
            })}

            {/* 本回合场记事件：默认折叠为单行带计数摘要（TurnCard 尾注已有明细） */}
            {latestEvents.length > 0 && (
              <section>
                <button
                  type="button"
                  onClick={() => setLatestEventsOpen((v) => !v)}
                  aria-expanded={latestEventsOpen}
                  className="df-surface-interactive flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-[11px]"
                >
                  <span className="flex items-center gap-1.5 font-semibold" style={{ color: 'var(--text-secondary)' }}>
                    {latestEventsOpen ? (
                      <ChevronDown className="h-3.5 w-3.5 shrink-0" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5 shrink-0" />
                    )}
                    <span>本回合场记事件</span>
                  </span>
                  <span
                    className="df-pill df-tabular h-4.5 px-1.5 font-mono text-[10px]"
                    style={{ background: 'var(--bg-page)', color: 'var(--text-muted)' }}
                  >
                    {latestEvents.length} 项
                  </span>
                </button>
                {latestEventsOpen && (
                  <div className="mt-1.5 space-y-1.5">
                    {latestEvents.map((ev) => (
                      <button
                        key={ev.id}
                        type="button"
                        onClick={() => onToggleEvent(ev.id, !ev.enabled)}
                        className="df-surface-interactive flex w-full items-center justify-between gap-2 px-3 py-2 text-left"
                        style={{
                          opacity: ev.enabled ? 1 : 0.42,
                          textDecoration: ev.enabled ? 'none' : 'line-through',
                        }}
                      >
                        <span className="line-clamp-2 text-[11px]">{formatEventBadge(ev, worldPackMeta)}</span>
                        <RotateCcw className="h-3 w-3 shrink-0" style={{ color: 'var(--text-muted)' }} />
                      </button>
                    ))}
                  </div>
                )}
              </section>
            )}

            {/* 阶段卷宗：默认折叠为单行带计数摘要 */}
            {l2Volumes.length > 0 && (
              <section>
                <div className="df-surface flex items-center justify-between gap-2 px-3 py-2">
                  <button
                    type="button"
                    onClick={() => setVolumesOpen((v) => !v)}
                    aria-expanded={volumesOpen}
                    className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-[11px] font-semibold"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    {volumesOpen ? (
                      <ChevronDown className="h-3.5 w-3.5 shrink-0" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5 shrink-0" />
                    )}
                    <BookMarked className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--accent-primary)' }} />
                    <span>阶段卷宗（{l2Volumes.length}）</span>
                  </button>
                  {onJumpWorkspace && (
                    <button
                      type="button"
                      onClick={() => onJumpWorkspace('memory')}
                      className="inline-flex shrink-0 items-center gap-0.5 text-[11px] hover:underline"
                      style={{ color: 'var(--accent-primary)' }}
                    >
                      <span>剧情档案</span>
                      <ArrowUpRight className="h-3 w-3" />
                    </button>
                  )}
                </div>
                {volumesOpen && (
                  <div className="mt-1.5 space-y-2">
                    <div className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                      展示最近 {Math.min(3, l2Volumes.length)} / 共 {l2Volumes.length} 卷，前往剧情档案查看全部
                    </div>
                    {l2Volumes.slice(-3).map((v) => (
                      <div key={v.id} className="df-surface p-3">
                        <div className="font-medium" style={{ color: 'var(--accent-primary)' }}>
                          第{v.volumeIndex}卷 · {v.title}（{v.fromTurnIndex}–{v.toTurnIndex} 回）
                        </div>
                        <div className="mt-1 line-clamp-3 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                          {v.summaryText}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}
          </>
        )}

        {visibleTabs.includes('characters') && tab === 'characters' && (
          <>
            <section>
              <div className="mb-2.5 flex items-center justify-between">
                <span className="text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>
                  常驻核心角色
                </span>
                {onJumpWorkspace && (
                  <button
                    type="button"
                    onClick={() => onJumpWorkspace('studio')}
                    className="inline-flex items-center gap-0.5 text-[11px] hover:underline"
                    style={{ color: 'var(--accent-primary)' }}
                  >
                    <span>设定对照</span>
                    <ArrowUpRight className="h-3 w-3" />
                  </button>
                )}
              </div>
              <div className="space-y-2.5">
                {coreChars.map(([name, c]) => {
                  const st = getCharacterStatusStyle(c.status);
                  const alreadyInWp = staticCharSet.has(name);
                  return (
                  <div key={name} className="df-surface p-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[13px] font-semibold">{name}</span>
                      <div className="flex shrink-0 items-center gap-1">
                        {onPromoteEntity && (
                          <button
                            type="button"
                            onClick={() =>
                              setPromoteTarget({
                                targetType: 'character',
                                name,
                                character: c,
                                alreadyInWorldPack: alreadyInWp,
                              })
                            }
                            className="df-badge h-5 gap-0.5 px-1.5 text-[11px] font-medium hover:opacity-85"
                            style={{
                              background: alreadyInWp ? 'var(--bg-panel)' : 'var(--accent-primary-soft)',
                              color: alreadyInWp ? 'var(--text-secondary)' : 'var(--accent-primary)',
                            }}
                            title={alreadyInWp ? '补全或同步更新作品设定词条' : '一键收录设定词条并写入作品'}
                          >
                            <BookPlus className="h-2.5 w-2.5" />
                            <span>{alreadyInWp ? '升级词条' : '收录词条'}</span>
                          </button>
                        )}
                        <span
                          className="df-pill h-5 gap-1.5 px-2 text-[10px] font-medium"
                          style={{
                            background: st.bg,
                            color: st.color,
                            border: st.border,
                          }}
                        >
                          <span
                            className="h-1.5 w-1.5 shrink-0 rounded-full"
                            style={
                              st.dotHollow
                                ? { border: `1.5px solid ${st.dotColor}` }
                                : { background: st.dotColor }
                            }
                          />
                          <span>{c.status}</span>
                        </span>
                      </div>
                    </div>
                    <div className="mt-1 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      {c.role}
                      {caps.regions && c.region ? ` · [${c.region}]` : ''}
                      {c.location ? ` · 所在：${c.location}` : ''}
                      {caps.calendarAging && c.title ? ` · ${c.title}` : ''}
                      {caps.calendarAging && c.children && c.children !== '未育' ? ` · 子嗣：${c.children}` : ''}
                    </div>
                    {renderCharacterMetrics(name, c)}
                    {c.cse && (
                      <div className="mt-2.5 space-y-1 border-t pt-2.5 text-[11px]" style={{ borderColor: 'var(--border-subtle)' }}>
                        <div>
                          <span className="font-medium" style={{ color: 'var(--text-muted)' }}>{CSE_LAYER_LABELS.core}：</span>
                          <span style={{ color: 'var(--text-secondary)' }}>{c.cse.core}</span>
                        </div>
                        <div>
                          <span className="font-medium" style={{ color: 'var(--accent-secondary)' }}>{CSE_LAYER_LABELS.adaptive}：</span>
                          <span style={{ color: 'var(--text-secondary)' }}>{c.cse.adaptive}</span>
                        </div>
                        <div>
                          <span className="font-medium" style={{ color: 'var(--accent-primary)' }}>{CSE_LAYER_LABELS.situational}：</span>
                          <span>{c.cse.situational}</span>
                        </div>
                      </div>
                    )}
                    {Object.values(c.directedStances || {}).length > 0 && (
                      <div className="mt-2 space-y-0.5 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                        {Object.values(c.directedStances).map((s) => (
                          <div key={s.toward}>
                            · 对 <strong style={{ color: 'var(--text-secondary)' }}>{s.toward}</strong>
                            （{CSE_VISIBILITY_LABELS[s.visibility]}）：{s.stance}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                  );
                })}
              </div>
            </section>

            <section>
              <div className="mb-2 text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>
                活跃要角与晋升帮手（{vipChars.length}）
              </div>
              <div className="space-y-2">
                {vipChars.map(([name, c]) => {
                  const st = getCharacterStatusStyle(c.status);
                  const alreadyInWp = staticCharSet.has(name);
                  return (
                  <div key={name} className="df-surface p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold">
                        {name}
                        {c.tier === 'promoted' && (
                          <span className="ml-1.5 text-[10px] font-medium" style={{ color: 'var(--accent-secondary)' }}>
                            晋升
                          </span>
                        )}
                      </span>
                      <div className="flex shrink-0 items-center gap-1">
                        {onPromoteEntity && (
                          <button
                            type="button"
                            onClick={() =>
                              setPromoteTarget({
                                targetType: 'character',
                                name,
                                character: c,
                                alreadyInWorldPack: alreadyInWp,
                              })
                            }
                            className="df-badge h-4.5 gap-0.5 px-1.5 text-[11px] font-medium hover:opacity-85"
                            style={{
                              background: alreadyInWp ? 'var(--bg-panel)' : 'var(--accent-primary-soft)',
                              color: alreadyInWp ? 'var(--text-secondary)' : 'var(--accent-primary)',
                            }}
                            title={alreadyInWp ? '补全或同步更新作品设定词条' : '一键收录 NPC 设定词条并写入作品'}
                          >
                            <BookPlus className="h-2.5 w-2.5" />
                            <span>{alreadyInWp ? '升级词条' : '收录词条'}</span>
                          </button>
                        )}
                        <span
                          className="df-pill h-4.5 gap-1 px-1.5 text-[10px] font-medium"
                          style={{ background: st.bg, color: st.color, border: st.border }}
                        >
                          <span
                            className="h-1.5 w-1.5 shrink-0 rounded-full"
                            style={
                              st.dotHollow
                                ? { border: `1.5px solid ${st.dotColor}` }
                                : { background: st.dotColor }
                            }
                          />
                          <span>{c.status}</span>
                        </span>
                      </div>
                    </div>
                    <div className="mt-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      {c.role}
                      {caps.regions && c.region ? ` · [${c.region}]` : ''}
                      {c.location ? ` · 所在：${c.location}` : ''}
                    </div>
                    <div className="mt-1 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                      {c.cse?.situational || c.delta}
                    </div>
                    {renderCharacterMetrics(name, c)}
                  </div>
                  );
                })}
              </div>
            </section>

            {minorChars.length > 0 && (
              <section>
                <div className="mb-2 text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>
                  龙套角色（{minorChars.length}）
                </div>
                <div className="space-y-1.5">
                  {minorChars.map(([name, c]) => {
                    const alreadyInWp = staticCharSet.has(name);
                    return (
                      <div key={name} className="df-surface flex items-center justify-between gap-2 px-3 py-2 text-[11px]">
                        <div className="min-w-0">
                          <strong>{name}</strong>（{c.role}）：{c.delta}
                        </div>
                        {onPromoteEntity && (
                          <button
                            type="button"
                            onClick={() =>
                              setPromoteTarget({
                                targetType: 'character',
                                name,
                                character: c,
                                alreadyInWorldPack: alreadyInWp,
                              })
                            }
                            className="df-badge h-5 shrink-0 gap-0.5 px-1.5 text-[11px] font-medium hover:opacity-85"
                            style={{ background: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' }}
                            title="一键收录为角色设定词条并写入作品"
                          >
                            <BookPlus className="h-2.5 w-2.5" />
                            <span>收录词条</span>
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {state.tombstones.length > 0 && (
              <section>
                <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold" style={{ color: 'var(--accent-danger)' }}>
                  <Skull className="h-3.5 w-3.5" />
                  <span>永久墓碑与覆灭名录</span>
                </div>
                <div className="space-y-1.5">
                  {state.tombstones.map((t, i) => (
                    <div
                      key={i}
                      className="rounded-lg px-3 py-2 text-[11px]"
                      style={{ background: 'var(--accent-danger-soft)', color: 'var(--accent-danger)' }}
                    >
                      {t}
                    </div>
                  ))}
                </div>
              </section>
            )}
          </>
        )}

        {visibleTabs.includes('memory') && tab === 'memory' && (
          <div className="space-y-5">
            {arcCompass && (
              <section className="df-surface p-3" data-story-arc-panel="true">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold" style={{ color: 'var(--accent-primary)' }}>篇章指南针 · {arcCompass.title}</span>
                  <div className="flex items-center gap-1">
                    <button type="button" onClick={startArcEdit} disabled={!onApplyStateEvents || arcBusy} className="df-btn h-6 px-2 text-[10px] disabled:opacity-40">编辑</button>
                    <button type="button" onClick={() => setArcClearConfirmOpen(true)} disabled={!onApplyStateEvents || arcBusy} className="df-btn-ghost h-6 px-2 text-[10px]" style={{ color: 'var(--accent-danger)' }}>归档清空</button>
                  </div>
                </div>
                {arcDraft ? (
                  <div className="space-y-1.5">
                    <input value={arcDraft.title} onChange={(event) => setArcDraft({ ...arcDraft, title: event.target.value })} className="df-input h-7 px-2 text-[11px]" placeholder="篇名" />
                    <textarea rows={2} value={arcDraft.goal} onChange={(event) => setArcDraft({ ...arcDraft, goal: event.target.value })} className="df-input w-full p-2 text-[11px]" placeholder="目标" />
                    <textarea rows={2} value={arcDraft.bottleneck} onChange={(event) => setArcDraft({ ...arcDraft, bottleneck: event.target.value })} className="df-input w-full p-2 text-[11px]" placeholder="瓶颈" />
                    <textarea rows={4} value={arcMilestonesText} onChange={(event) => setArcMilestonesText(event.target.value)} className="df-input w-full p-2 text-[11px]" placeholder="里程碑，每行一条" />
                    <textarea rows={2} value={arcCostsText} onChange={(event) => setArcCostsText(event.target.value)} className="df-input w-full p-2 text-[11px]" placeholder="因果代价，每行一条" />
                    <div className="flex justify-end gap-1.5">
                      <button type="button" onClick={() => setArcDraft(null)} className="df-btn h-6 px-2 text-[10px]">取消</button>
                      <button type="button" onClick={() => void saveArcDraft()} disabled={arcBusy} className="df-btn-primary h-6 px-2 text-[10px] disabled:opacity-40">{arcBusy ? '保存中…' : '保存'}</button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-1.5 text-[11px]">
                    <div><span style={{ color: 'var(--text-muted)' }}>目标：</span>{arcCompass.goal}</div>
                    <div><span style={{ color: 'var(--text-muted)' }}>瓶颈：</span>{arcCompass.bottleneck}</div>
                    <div className="space-y-1">
                      {arcCompass.milestones.map((milestone) => (
                        <label key={milestone.id} className="flex items-start gap-1.5">
                          <input
                            type="checkbox"
                            checked={milestone.done}
                            disabled={milestone.done || !onApplyStateEvents || arcBusy}
                            onChange={() => void updateArcMilestone(milestone.id)}
                            className="mt-0.5"
                          />
                          <span style={{ color: milestone.done ? 'var(--text-muted)' : 'var(--text-main)', textDecoration: milestone.done ? 'line-through' : 'none' }}>{milestone.text}</span>
                        </label>
                      ))}
                    </div>
                    {arcCompass.costs.length > 0 && <div><span style={{ color: 'var(--text-muted)' }}>因果代价：</span>{arcCompass.costs.join('；')}</div>}
                  </div>
                )}
              </section>
            )}
            <section>
              <div className="mb-2 flex items-center justify-between">
                <span className="text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>
                  伏笔待办（{activeLoops.length}）
                </span>
                {onJumpWorkspace && (
                  <button
                    type="button"
                    onClick={() => onJumpWorkspace('memory')}
                    className="inline-flex items-center gap-0.5 text-[11px] hover:underline"
                    style={{ color: 'var(--accent-primary)' }}
                  >
                    <span>全量管理</span>
                    <ArrowUpRight className="h-3 w-3" />
                  </button>
                )}
              </div>
              {activeLoops.length === 0 ? (
                <div className="df-surface p-3 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  当前无待办伏笔。
                </div>
              ) : (
                <div className="space-y-2">
                  {activeLoops.map((l) => (
                    <div key={l.loopId} className="df-surface p-3">
                      <div className="flex items-start justify-between gap-2">
                        <span className="font-semibold">{l.title}</span>
                        <div className="flex shrink-0 items-center gap-1">
                          {l.triggerAfterDay !== undefined && (
                            <span
                              className="df-badge h-5 px-1.5 text-[10px]"
                              style={{
                                background:
                                  state.world.elapsedDays >= l.triggerAfterDay
                                    ? 'var(--accent-danger-soft)'
                                    : 'var(--accent-secondary-soft)',
                                color:
                                  state.world.elapsedDays >= l.triggerAfterDay
                                    ? 'var(--accent-danger)'
                                    : 'var(--accent-secondary)',
                              }}
                            >
                              {state.world.elapsedDays >= l.triggerAfterDay
                                ? '已到时'
                                : `第${l.triggerAfterDay}日`}
                            </span>
                          )}
                          <span
                            className="df-badge h-5 px-1.5 text-[10px]"
                            style={{ background: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' }}
                          >
                            {OPEN_LOOP_KIND_LABELS[l.kind] || l.kind}
                          </span>
                          {l.tensionStage && (
                            <span className="df-badge h-5 px-1.5 text-[10px]" style={{ background: 'var(--accent-secondary-soft)', color: 'var(--accent-secondary)' }}>
                              [{OPEN_LOOP_TENSION_LABELS[l.tensionStage]}]
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="mt-1 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                        {l.detail}
                      </div>
                      <div className="mt-2 flex items-center justify-between gap-2">
                        {l.exactQuote ? (
                          <div className="truncate italic text-[10.5px]" style={{ color: 'var(--accent-secondary)' }}>
                            “{l.exactQuote}”
                          </div>
                        ) : (
                          <span />
                        )}
                        {onQuickResolveLoop && (
                          <button
                            type="button"
                            disabled={resolvingLoopId === l.loopId}
                            onClick={() => setResolveLoopTarget(l)}
                            className="df-badge h-6 shrink-0 gap-1 px-2 text-[10.5px] font-medium transition-opacity hover:opacity-85 disabled:opacity-40"
                            style={{ background: 'var(--accent-secondary-soft)', color: 'var(--accent-secondary)' }}
                            title="标记为已完成（同步记入状态变更记录）"
                          >
                            <CheckCircle2 className="h-3 w-3" />
                            <span>{resolvingLoopId === l.loopId ? '处理…' : '标记完成'}</span>
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
              {closedLoops.length > 0 && (
                <div className="mt-2.5 space-y-1">
                  <div className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                    已完成 · 展示最近 {Math.min(4, closedLoops.length)} / 共 {closedLoops.length} 条
                  </div>
                  {closedLoops.slice(-4).map((l) => (
                    <div key={l.loopId} className="df-surface px-2.5 py-1.5 text-[10.5px] line-through opacity-55">
                      [{OPEN_LOOP_STATUS_META[l.status].label}] {l.title}
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section>
              <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>
                <Eye className="h-3.5 w-3.5" style={{ color: 'var(--accent-primary)' }} />
                <span>秘密与知情范围（{state.epistemicFacts.length}）</span>
              </div>
              <div className="mb-1 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                展示最近 {Math.min(10, state.epistemicFacts.length)} / 共 {state.epistemicFacts.length} 条，前往剧情档案查看全部
              </div>
              <div className="space-y-2">
                {state.epistemicFacts.slice(-10).map((f) => (
                  <div key={f.factId} className="df-surface p-3">
                    <div className="mb-1.5">
                      <span
                        className="df-badge h-5 px-1.5 text-[10px] font-medium"
                        style={{
                          background: EPISTEMIC_VISIBILITY_META[f.visibility].background,
                          color: EPISTEMIC_VISIBILITY_META[f.visibility].color,
                        }}
                      >
                        {EPISTEMIC_VISIBILITY_META[f.visibility].label}
                      </span>
                    </div>
                    <div className="text-[11.5px]">{f.summary}</div>
                    <div className="mt-1 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                      知情者：{f.knownBy.join('、') || '无'}
                    </div>
                  </div>
                ))}
              </div>
            </section>

            {recentFloorMemories.length > 0 && (
              <section>
                <div className="mb-2 text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>
                  近期剧情记忆卡（{recentFloorMemories.length}）
                </div>
                <div className="space-y-2">
                  {latestMemories.map((fm) => (
                    <div key={fm.id} className="df-surface p-3 text-[11px]">
                      <div className="flex flex-wrap items-center justify-between gap-1">
                        <span className="font-semibold" style={{ color: 'var(--accent-primary)' }}>
                          第 {fm.turnIndex} 回 · {fm.eraDate}
                        </span>
                        {fm.arcTag && (
                          <span
                            className="df-badge h-5 px-1.5 text-[10px]"
                            style={{ background: 'var(--accent-secondary-soft)', color: 'var(--accent-secondary)' }}
                          >
                            {fm.arcTag}
                          </span>
                        )}
                      </div>
                      <div className="mt-1" style={{ color: 'var(--text-secondary)' }}>{fm.summary}</div>
                      {fm.exactQuotes.length > 0 && (
                        <div className="mt-1 text-[10.5px]" style={{ color: 'var(--accent-secondary)' }}>
                          原话：{fm.exactQuotes[0].speaker}“{fm.exactQuotes[0].quote}”
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>
        )}

        {visibleTabs.includes('canon') && tab === 'canon' && hasReferenceCanon && (
          <div className="space-y-3">
            <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              手动查阅参考典籍（仅供随时对照，不影响对话生成速度）
            </div>
            <div className="flex gap-1.5">
              <input
                type="text"
                value={canonQuery}
                onChange={(e) => setCanonQuery(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && void handleCanonSearch()}
                placeholder="检索参考典籍或词条关键词…"
                className="df-input h-8 flex-1 px-2.5 text-xs"
              />
              <button
                type="button"
                onClick={() => void handleCanonSearch()}
                disabled={canonSearching || !canonQuery.trim()}
                className="df-btn-primary h-8 px-3 text-xs"
              >
                {canonSearching ? '查…' : '检索'}
              </button>
            </div>
            <div className="flex items-center justify-between text-[11px]">
              <div className="df-segmented">
                {(
                  [
                    ['all', '全部'],
                    ['chapter', '原典正文'],
                    ['wiki', '核验词条'],
                  ] as const
                ).map(([s, label]) => (
                  <button
                    key={s}
                    type="button"
                    data-active={canonSource === s ? 'true' : 'false'}
                    onClick={() => setCanonSource(s)}
                    className="df-segmented-item h-6 px-2 text-[10.5px]"
                    style={{
                      color: canonSource === s ? 'var(--accent-primary)' : 'var(--text-muted)',
                      fontWeight: canonSource === s ? 600 : 400,
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <label className="flex cursor-pointer items-center gap-1.5" style={{ color: 'var(--text-muted)' }}>
                <input
                  type="checkbox"
                  checked={canonSpoilerGuard}
                  onChange={(e) => setCanonSpoilerGuard(e.target.checked)}
                />
                <span>防剧透</span>
              </label>
            </div>

            <div className="space-y-2.5">
              {canonResults.map((ex) => (
                <div key={ex.id} className="df-surface p-3">
                  <div className="mb-1 flex items-center justify-between">
                    <span
                      className="font-semibold"
                      style={{
                        color: ex.sourceType === 'wiki' ? 'var(--accent-secondary)' : 'var(--accent-primary)',
                      }}
                    >
                      {ex.title}
                    </span>
                    <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                      {ex.sourceType === 'wiki' ? '设定词条' : `第${ex.chapterNum ?? '?'}章`}
                    </span>
                  </div>
                  <div className="whitespace-pre-wrap text-[11px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                    {ex.snippet}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      <ConfirmDialog
        open={Boolean(resolveLoopTarget)}
        title="标记为已完成"
        description={resolveLoopTarget ? `确认将「${resolveLoopTarget.title}」标记为已完成？该操作会同步记入状态变更记录。` : ''}
        confirmText="标记完成"
        onClose={() => setResolveLoopTarget(null)}
        onConfirm={() => {
          if (!resolveLoopTarget || !onQuickResolveLoop) return;
          const loopId = resolveLoopTarget.loopId;
          setResolveLoopTarget(null);
          setResolvingLoopId(loopId);
          void onQuickResolveLoop(loopId).finally(() => setResolvingLoopId(null));
        }}
      />
      <ConfirmDialog
        open={arcClearConfirmOpen}
        title="归档清空篇章指南针"
        description="将清空当前篇章指南针的篇名、目标、瓶颈、里程碑与因果代价，并记入状态变更记录。此操作不可撤销。"
        confirmText="确认清空"
        tone="danger"
        onClose={() => setArcClearConfirmOpen(false)}
        onConfirm={() => {
          setArcClearConfirmOpen(false);
          void clearArcCompass();
        }}
      />

      {promoteTarget && onPromoteEntity && (
        <PromoteEntityModal
          target={promoteTarget}
          worldPackMeta={worldPackMeta}
          scenarioCount={scenarioCount}
          currentScenarioTitle={currentScenarioTitle}
          currentRegion={effectiveRegion}
          onClose={() => setPromoteTarget(null)}
          onSubmit={onPromoteEntity}
        />
      )}
    </aside>
  );
};
