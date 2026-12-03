import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Code2,
  Eye,
  Flag,
  GitFork,
  Layers,
  MoreHorizontal,
  Palette,
  Plus,
  Puzzle,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Shield,
  ShieldCheck,
  Sliders,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { DEFAULT_NEUTRAL_TERMINOLOGY, THEME_PRESETS, type ResolvedUiTheme } from '../../shared/themes.js';
import type {
  ActivationPolicy,
  DirectoryVisibility,
  EntityCategory,
  LiveWorldState,
  PipelineNotice,
  TextTransformRule,
  ThemePresetId,
  UiColorMode,
  UiExtensionSlot,
  UiFontPreset,
  WorldPackEntity,
  WorldPackMeta,
  WorldPackOpening,
  WorldPackRelation,
  WorldPackUiExtension,
} from '../../shared/types.js';
import {
  DEFAULT_GLOBAL_TEXT_RULES,
  mergeTextRules,
} from '../../shared/text-rules.js';
import {
  hasVolatileCondition,
  matchesTombstone,
  resolveWorldCapabilities,
} from '../../shared/world-capabilities.js';
import type { WorldPackLintReport } from '../../shared/worldpack-linter.js';
import { buildWidgetSnapshot } from '../../shared/widget-sdk.js';
import { estimateTokens, formatTokens } from '../../shared/tokens.js';
import { api, type SaveListItem, type WorldPackDetailPayload, type WorldPackListItem } from '../api.js';
import { ConditionSpecEditor } from './ConditionSpecEditor.js';
import { CsvTextInput } from './CsvTextInput.js';
import { CustomModulesEditor } from './CustomModulesEditor.js';
import { DfSelect } from './DfSelect.js';
import { ProseRenderer } from './ProseRenderer.js';
import { formatEventBadge } from './SandboxDrawer.js';
import { SandboxWidgetFrame } from './SandboxWidgetFrame.js';
import { StoryDirectivesEditor } from './StoryDirectivesEditor.js';
import { WorldPackCapabilitiesPanel } from './WorldPackCapabilitiesPanel.js';
import { WorldPackSimulatorPanel } from './WorldPackSimulatorPanel.js';
import { WorldPackVisualAssetsSection } from './WorldPackVisualAssetsSection.js';

export type WorldPackStudioTab = 'entities' | 'openings' | 'relations' | 'config' | 'mechanics';

interface Props {
  headerLeading?: React.ReactNode;
  activeTab?: WorldPackStudioTab;
  onTabChange?: (tab: WorldPackStudioTab) => void;
  registerDirtyCheck?: (fn: (() => boolean) | null) => void;
  isMobile?: boolean;
  worldpacks: WorldPackListItem[];
  saves?: SaveListItem[];
  preferredWorldPackId?: string | null;
  preferredNonce?: number;
  onSelectedWorldPackChange?: (worldPackId: string) => void;
  activeWorldPackId?: string;
  activeSaveId?: string;
  liveState?: LiveWorldState;
  resolvedTheme: ResolvedUiTheme;
  colorMode: UiColorMode;
  globalTextRules?: TextTransformRule[];
  onWorldPackChanged: () => Promise<void>;
  onNotice?: (notice: PipelineNotice) => void;
  onToast?: (msg: string) => void;
}

const CATEGORY_LABELS: Record<EntityCategory, string> = {
  character: '人物',
  institution: '机构',
  scene_geo: '地理',
  item: '物件',
  event: '事件',
  secret: '秘密',
  rule: '规则',
  culture: '文化',
};

const POLICY_LABELS: Record<ActivationPolicy, { label: string; color: string; bg: string }> = {
  always: { label: '常驻', color: 'var(--accent-primary)', bg: 'var(--accent-primary-soft)' },
  auto: { label: '自动', color: 'var(--accent-secondary)', bg: 'var(--accent-secondary-soft)' },
  semantic: { label: '按需', color: 'var(--text-muted)', bg: 'var(--bg-elevated)' },
};

const VISIBILITY_LABELS: Record<DirectoryVisibility, string> = {
  auto: '按大区显隐',
  always: '始终显示',
  hidden: '隐藏秘密',
};

const TIER_LABELS: Record<string, string> = {
  core: '核心',
  vip: '重要',
  promoted: '帮手',
  minor: '龙套',
};

/**
 * 仅提取「作品配置」与「机制与扩展」表单所拥有的字段切片，
 * 严格隔离 uiExtensions / textRules / tags / coverAsset / ambientAsset / regionAssets，
 * 杜绝整包覆写或局部保存反冲（根治 BUG-3 / BUG-4）。
 */
function extractMetaFormSlice(meta: WorldPackMeta): Partial<WorldPackMeta> {
  const term = meta.uiConfig?.terminology;
  return {
    title: meta.title,
    protagonistName: meta.protagonistName,
    companionName: meta.companionName ?? '',
    storyFramework: meta.storyFramework,
    sandboxRules: meta.sandboxRules,
    guardrailRules: meta.guardrailRules,
    capabilities: meta.capabilities,
    meters: meta.meters,
    characterMetrics: meta.characterMetrics,
    factionMetrics: meta.factionMetrics,
    regions: meta.regions,
    phaseNames: meta.phaseNames,
    customModules: meta.customModules,
    storyDirectives: meta.storyDirectives,
    uiConfig: {
      themePreset: meta.uiConfig?.themePreset,
      defaultColorMode: meta.uiConfig?.defaultColorMode,
      fontPreset: meta.uiConfig?.fontPreset,
      sidebarLayout: {
        ...(meta.uiConfig?.sidebarLayout || {}),
        showAgeClock: meta.uiConfig?.sidebarLayout?.showAgeClock,
      },
      terminology: {
        turnUnit: term?.turnUnit ?? '',
        submitAction: term?.submitAction ?? '',
        saveUnit: term?.saveUnit ?? '',
        newSaveAction: term?.newSaveAction ?? '',
        exportAction: term?.exportAction ?? '',
        sandboxTitle: term?.sandboxTitle ?? '',
      },
    },
  };
}

function countEnabledCapabilities(meta: WorldPackMeta): number {
  const caps = resolveWorldCapabilities(meta);
  let count = 0;
  if (caps.referenceTimeline) count += 1;
  if (caps.storyPhases) count += 1;
  if (caps.calendarAging) count += 1;
  if (caps.regions) count += 1;
  if (caps.directives) count += 1;
  if (caps.worldEntitiesEnabled) count += 1;
  if (caps.protagonistMetrics || caps.characterMetrics || caps.factionMetrics) count += 1;
  return count;
}

function createFreshWidget(): WorldPackUiExtension {
  return {
    id: `widget_${Date.now().toString(36)}`,
    slot: 'sidebar_tab',
    title: '新建微件',
    enabled: true,
    description: '使用内置扩展接口与主引擎交互的专属面板',
    minHeight: 360,
    htmlBundle: `<div style="padding:14px;font-family:var(--font-sans);">
  <h3 style="margin:0 0 8px;color:var(--accent-primary);">自定义扩展微件</h3>
  <div id="info" style="font-size:12px;color:var(--text-secondary);"></div>
  <button id="btn" style="margin-top:10px;padding:6px 12px;border-radius:8px;border:1px solid var(--border-strong);background:var(--accent-primary-soft);color:var(--accent-primary);cursor:pointer;">填入测试行动</button>
</div>
<script>
  function draw(snap) {
    document.getElementById('info').textContent =
      snap.state.world.eraDate + ' · ' + snap.state.world.location + '（第 ' + snap.turnIndex + ' 回）';
  }
  draw(window.DreamForgeUI.getSnapshot());
  window.DreamForgeUI.onStateChange(draw);
  document.getElementById('btn').onclick = function () {
    window.DreamForgeUI.fillInput('查看周遭细节，留意异常线索。');
  };
</script>`,
  };
}

export const WorldPackStudio: React.FC<Props> = ({
  headerLeading,
  activeTab,
  onTabChange,
  registerDirtyCheck,
  isMobile = false,
  worldpacks,
  saves = [],
  preferredWorldPackId,
  preferredNonce,
  onSelectedWorldPackChange,
  activeWorldPackId,
  activeSaveId,
  liveState,
  resolvedTheme,
  colorMode,
  globalTextRules = DEFAULT_GLOBAL_TEXT_RULES,
  onWorldPackChanged,
  onNotice,
  onToast,
}) => {
  const [selectedWpId, setSelectedWpId] = useState<string>(
    preferredWorldPackId || activeWorldPackId || worldpacks[0]?.id || '',
  );
  const [internalTab, setInternalTab] = useState<WorldPackStudioTab>('entities');
  const tab = activeTab ?? internalTab;
  const setTab = useCallback(
    (next: WorldPackStudioTab) => {
      if (onTabChange) onTabChange(next);
      else setInternalTab(next);
    },
    [onTabChange],
  );

  const [mobileEntityView, setMobileEntityView] = useState<'list' | 'detail'>('list');
  const [mobileOpeningView, setMobileOpeningView] = useState<'list' | 'detail'>('list');
  const [openingNarrowPane, setOpeningNarrowPane] = useState<'edit' | 'preview'>('edit');
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);

  // 实体表单折叠态
  const [triggerRuleExpanded, setTriggerRuleExpanded] = useState(false);
  const [liveCharExpanded, setLiveCharExpanded] = useState(true);

  // 机制与扩展：4 块默认折叠的手风琴卡（零套娃子 Tab）
  const [mechanicsOpen, setMechanicsOpen] = useState<Record<'caps' | 'modules' | 'directives' | 'widgets', boolean>>({
    caps: false,
    modules: false,
    directives: false,
    widgets: false,
  });

  // 抽屉态：试演台 & 扩展微件宽幅工作台
  const [simulatorOpen, setSimulatorOpen] = useState(false);
  const [widgetDrawerOpen, setWidgetDrawerOpen] = useState(false);

  useEffect(() => {
    setMobileEntityView('list');
    setMobileOpeningView('list');
  }, [tab, selectedWpId]);

  useEffect(() => {
    if (!preferredWorldPackId) return;
    setSelectedWpId(preferredWorldPackId);
    // 仅在书架主动点名某作品时切换；后续列表刷新不得覆盖用户手动选择
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preferredWorldPackId, preferredNonce]);

  useEffect(() => {
    if (!selectedWpId && (preferredWorldPackId || activeWorldPackId || worldpacks[0]?.id)) {
      const next = preferredWorldPackId || activeWorldPackId || worldpacks[0].id;
      setSelectedWpId(next);
      onSelectedWorldPackChange?.(next);
    }
  }, [preferredWorldPackId, activeWorldPackId, worldpacks, selectedWpId, onSelectedWorldPackChange]);

  useEffect(() => {
    if (selectedWpId && !worldpacks.some((w) => w.id === selectedWpId)) {
      const fallback = worldpacks[0]?.id || '';
      setSelectedWpId(fallback);
      onSelectedWorldPackChange?.(fallback);
      if (!fallback) {
        setDetail(null);
        setMetaDraft(null);
        setEntityDraft(null);
        setOpeningDraft(null);
        setWidgetDraft(null);
      }
    }
  }, [worldpacks, selectedWpId, onSelectedWorldPackChange]);

  const [detail, setDetail] = useState<WorldPackDetailPayload | null>(null);
  const [loading, setLoading] = useState(false);

  // Entities tab state
  const [entSearch, setEntSearch] = useState('');
  const deferredEntSearch = useDeferredValue(entSearch);
  const [entCategory, setEntCategory] = useState<string>('all');
  const [entRegion, setEntRegion] = useState<string>('all');
  const [entPolicy, setEntPolicy] = useState<string>('all');
  const [selectedEntityId, setSelectedEntityId] = useState<string | null>(null);
  const [entityDraft, setEntityDraft] = useState<WorldPackEntity | null>(null);
  const [isNewEntity, setIsNewEntity] = useState(false);
  const [savingEntity, setSavingEntity] = useState(false);

  // Relations tab state
  const [relSearch, setRelSearch] = useState('');
  const [relAutoOnly, setRelAutoOnly] = useState(false);
  const [relEditing, setRelEditing] = useState<WorldPackRelation | null>(null);
  const [relIsNew, setRelIsNew] = useState(false);

  // Openings tab state
  const [selectedOpeningId, setSelectedOpeningId] = useState<string | null>(null);
  const [openingDraft, setOpeningDraft] = useState<WorldPackOpening | null>(null);
  const [openingIsNew, setOpeningIsNew] = useState(false);
  const [savingOpening, setSavingOpening] = useState(false);

  // Meta tab state (config + mechanics shared)
  const [metaDraft, setMetaDraft] = useState<WorldPackMeta | null>(null);
  const [savingMeta, setSavingMeta] = useState(false);

  // Realtime Lint state
  const [lintReport, setLintReport] = useState<WorldPackLintReport | null>(null);
  const [lintLoading, setLintLoading] = useState(false);
  const [lintPanelOpen, setLintPanelOpen] = useState(false);

  // Widgets workbench drawer state
  const [selectedWidgetId, setSelectedWidgetId] = useState<string | null>(null);
  const [widgetDraft, setWidgetDraft] = useState<WorldPackUiExtension | null>(null);
  const [widgetIsNew, setWidgetIsNew] = useState(false);
  const [savingWidget, setSavingWidget] = useState(false);
  const [inlinePreviewSender, setInlinePreviewSender] = useState('匿名联络人');
  const [inlinePreviewChannel, setInlinePreviewChannel] = useState('加密频道 #09');
  const [inlinePreviewText, setInlinePreviewText] = useState(
    '目标已进入预定区域，请确认下一步行动方案。',
  );
  const [widgetPreviewLogs, setWidgetPreviewLogs] = useState<string[]>([]);
  const [debouncedWidgetHtml, setDebouncedWidgetHtml] = useState('');
  const wpLoadSeqRef = useRef(0);
  const selectedEntityIdRef = useRef<string | null>(selectedEntityId);
  selectedEntityIdRef.current = selectedEntityId;
  const selectedOpeningIdRef = useRef<string | null>(selectedOpeningId);
  selectedOpeningIdRef.current = selectedOpeningId;
  const selectedWidgetIdRef = useRef<string | null>(selectedWidgetId);
  selectedWidgetIdRef.current = selectedWidgetId;

  const pushError = useCallback(
    (stage: string, title: string, err: unknown) => {
      onNotice?.({
        id: `ntc_wps_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        level: 'error',
        stage,
        title,
        detail: err instanceof Error ? err.message : String(err),
        createdAt: Date.now(),
      });
    },
    [onNotice],
  );

  const showToast = useCallback(
    (msg: string) => {
      onToast?.(msg);
    },
    [onToast],
  );

  useEffect(() => {
    const html = widgetDraft?.htmlBundle ?? '';
    const timer = window.setTimeout(() => {
      setDebouncedWidgetHtml(html);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [widgetDraft?.htmlBundle]);

  useEffect(() => {
    setDebouncedWidgetHtml(widgetDraft?.htmlBundle ?? '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedWidgetId, widgetIsNew, widgetDrawerOpen]);

  // 实体切换时重置触发规则折叠态；如命中常驻易变红警则自动展开
  const hasAlwaysVolatileWarning = Boolean(
    entityDraft &&
      (entityDraft.activationPolicy === 'always' || entityDraft.constant) &&
      hasVolatileCondition(entityDraft.triggers),
  );

  useEffect(() => {
    setTriggerRuleExpanded(false);
  }, [selectedEntityId, isNewEntity]);

  useEffect(() => {
    if (hasAlwaysVolatileWarning) {
      setTriggerRuleExpanded(true);
    }
  }, [hasAlwaysVolatileWarning]);

  const runLintCheck = useCallback(
    async (
      wpId: string,
      draft?: Parameters<typeof api.lintWorldPack>[1],
    ): Promise<WorldPackLintReport | null> => {
      if (!wpId) return null;
      const seq = wpLoadSeqRef.current;
      setLintLoading(true);
      try {
        const { report } = await api.lintWorldPack(wpId, draft);
        if (seq !== wpLoadSeqRef.current) return null;
        setLintReport(report);
        return report;
      } catch (err) {
        if (seq !== wpLoadSeqRef.current) return null;
        pushError('契约体检', '执行 WorldPack 体检失败', err);
        return null;
      } finally {
        if (seq === wpLoadSeqRef.current) setLintLoading(false);
      }
    },
    [pushError],
  );

  const loadWorldPack = useCallback(
    async (wpId: string, preserveSelection = true) => {
      if (!wpId) return;
      const seq = ++wpLoadSeqRef.current;
      setLoading(true);
      try {
        const res = await api.getWorldPack(wpId);
        if (seq !== wpLoadSeqRef.current) return;
        setDetail(res);
        setMetaDraft(structuredClone(res.meta));
        setRelEditing(null);
        setRelIsNew(false);
        void api
          .lintWorldPack(wpId)
          .then(({ report }) => {
            if (seq === wpLoadSeqRef.current) setLintReport(report);
          })
          .catch(() => undefined);

        const prevEntityId = selectedEntityIdRef.current;
        if (!preserveSelection || !prevEntityId || !res.entities.some((e) => e.id === prevEntityId)) {
          const first = res.entities[0] || null;
          setSelectedEntityId(first?.id || null);
          setEntityDraft(first ? structuredClone(first) : null);
          setIsNewEntity(false);
        } else {
          const cur = res.entities.find((e) => e.id === prevEntityId);
          if (cur) setEntityDraft(structuredClone(cur));
        }

        const prevOpeningId = selectedOpeningIdRef.current;
        if (!preserveSelection || !prevOpeningId || !res.openings.some((o) => o.id === prevOpeningId)) {
          const firstOp = res.openings[0] || null;
          setSelectedOpeningId(firstOp?.id || null);
          setOpeningDraft(firstOp ? structuredClone(firstOp) : null);
          setOpeningIsNew(false);
        } else {
          const curOp = res.openings.find((o) => o.id === prevOpeningId);
          if (curOp) setOpeningDraft(structuredClone(curOp));
        }

        const exts = res.meta.uiExtensions || [];
        const prevWidgetId = selectedWidgetIdRef.current;
        if (!preserveSelection || !prevWidgetId || !exts.some((w) => w.id === prevWidgetId)) {
          const firstExt = exts[0] || null;
          setSelectedWidgetId(firstExt?.id || null);
          setWidgetDraft(firstExt ? structuredClone(firstExt) : null);
          setWidgetIsNew(false);
        } else {
          const curExt = exts.find((w) => w.id === prevWidgetId);
          if (curExt) setWidgetDraft(structuredClone(curExt));
        }
      } catch (err) {
        if (seq !== wpLoadSeqRef.current) return;
        pushError('世界百科工坊', '读取世界包失败', err);
      } finally {
        if (seq === wpLoadSeqRef.current) setLoading(false);
      }
    },
    [pushError],
  );

  useEffect(() => {
    if (selectedWpId) {
      setWidgetDrawerOpen(false);
      void loadWorldPack(selectedWpId, false);
    }
  }, [selectedWpId, loadWorldPack]);

  const allRegions = useMemo(() => {
    if (!detail) return [];
    const set = new Set<string>();
    for (const r of metaDraft?.regions || detail.meta.regions || []) {
      const name = (r.name || '').trim();
      if (name) set.add(name);
    }
    for (const e of detail.entities) {
      const name = (e.region || '').trim();
      if (name) set.add(name);
    }
    return [...set];
  }, [detail, metaDraft?.regions]);

  const visualRegions = useMemo(
    () => allRegions.filter((r) => r && r !== '通用').sort(),
    [allRegions],
  );

  const relationEntitySuggestions = useMemo(() => {
    if (!detail) return [];
    const set = new Set<string>();
    if (detail.meta.protagonistName?.trim()) set.add(detail.meta.protagonistName.trim());
    if (detail.meta.companionName?.trim()) set.add(detail.meta.companionName.trim());
    for (const e of detail.entities) {
      if (e.category !== 'character') continue;
      for (const n of [...(e.mvuNames || []), ...(e.aliases || [])]) {
        const clean = n.trim();
        if (clean) set.add(clean);
      }
    }
    return Array.from(set);
  }, [detail]);

  const filteredEntities = useMemo(() => {
    if (!detail) return [];
    const q = deferredEntSearch.trim().toLowerCase();
    return detail.entities.filter((e) => {
      if (entCategory !== 'all' && e.category !== entCategory) return false;
      if (entRegion !== 'all' && (e.region || '通用') !== entRegion) return false;
      const pol = e.activationPolicy || (e.constant ? 'always' : 'semantic');
      if (entPolicy !== 'all' && pol !== entPolicy) return false;
      if (q) {
        const hay = [
          e.id,
          e.comment,
          e.shortHook || '',
          e.card,
          e.region || '',
          ...e.mvuNames,
          ...e.aliases,
          ...(e.attachedLocations || []),
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [detail, deferredEntSearch, entCategory, entRegion, entPolicy]);

  const entityDirty = useMemo(() => {
    if (!entityDraft) return false;
    if (isNewEntity) return true;
    const saved = detail?.entities.find((e) => e.id === selectedEntityId);
    return saved ? JSON.stringify(entityDraft) !== JSON.stringify(saved) : false;
  }, [entityDraft, isNewEntity, detail?.entities, selectedEntityId]);

  const openingDirty = useMemo(() => {
    if (!openingDraft) return false;
    if (openingIsNew) return true;
    const saved = detail?.openings.find((o) => o.id === selectedOpeningId);
    return saved ? JSON.stringify(openingDraft) !== JSON.stringify(saved) : false;
  }, [openingDraft, openingIsNew, detail?.openings, selectedOpeningId]);

  const relDirty = useMemo(() => {
    if (!relEditing) return false;
    if (relIsNew) return true;
    const saved = detail?.relations.find((r) => r.id === relEditing.id);
    return saved ? JSON.stringify(relEditing) !== JSON.stringify(saved) : true;
  }, [relEditing, relIsNew, detail?.relations]);

  const widgetDirty = useMemo(() => {
    if (!widgetDrawerOpen || !widgetDraft) return false;
    if (widgetIsNew) return true;
    const saved = (detail?.meta.uiExtensions || []).find((w) => w.id === selectedWidgetId);
    return saved ? JSON.stringify(widgetDraft) !== JSON.stringify(saved) : false;
  }, [widgetDrawerOpen, widgetDraft, widgetIsNew, detail?.meta.uiExtensions, selectedWidgetId]);

  const metaDirty = useMemo(() => {
    if (!metaDraft || !detail) return false;
    return JSON.stringify(extractMetaFormSlice(metaDraft)) !== JSON.stringify(extractMetaFormSlice(detail.meta));
  }, [metaDraft, detail]);

  const hasAnyDirtyDraft = entityDirty || openingDirty || relDirty || widgetDirty || metaDirty;
  const dirtyRef = useRef(hasAnyDirtyDraft);
  dirtyRef.current = hasAnyDirtyDraft;

  useEffect(() => {
    registerDirtyCheck?.(() => dirtyRef.current);
    return () => registerDirtyCheck?.(null);
  }, [registerDirtyCheck]);

  // Escape 键关闭抽屉与弹窗
  useEffect(() => {
    if (!simulatorOpen && !widgetDrawerOpen && !lintPanelOpen && !moreMenuOpen) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      if (moreMenuOpen) {
        setMoreMenuOpen(false);
        return;
      }
      if (lintPanelOpen) {
        setLintPanelOpen(false);
        return;
      }
      if (widgetDrawerOpen) {
        if (widgetDirty && !window.confirm('当前微件有未保存修改，确认放弃并关闭工作台？')) return;
        setWidgetDrawerOpen(false);
        return;
      }
      if (simulatorOpen) {
        setSimulatorOpen(false);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [simulatorOpen, widgetDrawerOpen, widgetDirty, lintPanelOpen, moreMenuOpen]);

  const handleSelectWorldPack = (nextId: string) => {
    if (nextId === selectedWpId) return;
    if (hasAnyDirtyDraft) {
      if (!window.confirm('当前世界包有未保存的编辑草稿，确认放弃并切换世界包？')) return;
    }
    setSelectedWpId(nextId);
    onSelectedWorldPackChange?.(nextId);
  };

  const handleRefreshAll = () => {
    if (!selectedWpId) return;
    if (hasAnyDirtyDraft) {
      if (!window.confirm('当前存在未保存的编辑草稿，刷新将重新从服务端读取并丢失未保存改动，确认继续？')) {
        return;
      }
    }
    void loadWorldPack(selectedWpId, true);
  };

  const matchedLiveChar = useMemo(() => {
    if (!entityDraft || !liveState || selectedWpId !== activeWorldPackId) return null;
    for (const name of entityDraft.mvuNames) {
      if (liveState.characters[name]) return { name, data: liveState.characters[name], tombstone: null };
      const tomb = liveState.tombstones.find((t) => matchesTombstone(t, name));
      if (tomb) return { name, data: null, tombstone: tomb };
    }
    return null;
  }, [entityDraft, liveState, selectedWpId, activeWorldPackId]);

  // ==================== 切片隔离写盘（根治 BUG-4） ====================

  const handleSaveEntity = async () => {
    if (!entityDraft || !selectedWpId) return;
    const seq = wpLoadSeqRef.current;
    const targetWpId = selectedWpId;
    setSavingEntity(true);
    try {
      const payload = {
        ...entityDraft,
        constant: entityDraft.activationPolicy === 'always',
        region: entityDraft.region?.trim() ? entityDraft.region.trim() : null,
        physiologyAnchor: entityDraft.physiologyAnchor?.trim()
          ? entityDraft.physiologyAnchor.trim()
          : null,
        triggers: entityDraft.triggers ?? null,
      };
      const preLint = await runLintCheck(targetWpId, {
        ...(metaDirty && metaDraft ? { meta: extractMetaFormSlice(metaDraft) } : {}),
        entity: payload,
      });
      if (seq !== wpLoadSeqRef.current) return;
      if (preLint && !preLint.ok) {
        setLintPanelOpen(true);
        pushError(
          '保存前体检拦截',
          `发现 ${preLint.errors.length} 项契约错误，请修正后再保存`,
          preLint.errors.map((e) => e.message).join('；'),
        );
        return;
      }
      const res = isNewEntity
        ? await api.createWorldPackEntity(targetWpId, payload)
        : await api.updateWorldPackEntity(targetWpId, entityDraft.id, payload);
      if (seq !== wpLoadSeqRef.current) return;
      const savedEntity = res.entity;
      setIsNewEntity(false);
      setSelectedEntityId(savedEntity.id);
      setEntityDraft(structuredClone(savedEntity));
      // 仅更新 detail.entities 切片，绝不覆写 metaDraft / openingDraft / widgetDraft
      setDetail((prev) => {
        if (!prev || prev.meta.id !== targetWpId) return prev;
        const exists = prev.entities.some((e) => e.id === savedEntity.id);
        return {
          ...prev,
          entities: exists
            ? prev.entities.map((e) => (e.id === savedEntity.id ? savedEntity : e))
            : [...prev.entities, savedEntity],
        };
      });
      await onWorldPackChanged();
      if (seq !== wpLoadSeqRef.current) return;
      const warnSuffix =
        preLint && preLint.warnings.length > 0 ? `（另有 ${preLint.warnings.length} 条体检建议）` : '';
      showToast(`已保存词条「${savedEntity.comment}」${warnSuffix}`);
    } catch (err) {
      if (seq !== wpLoadSeqRef.current) return;
      pushError('世界设定', '保存词条失败', err);
    } finally {
      setSavingEntity(false);
    }
  };

  const handleDeleteEntity = async () => {
    if (!entityDraft || !selectedWpId || isNewEntity) return;
    if (!window.confirm(`确认删除词条「${entityDraft.comment}」？此操作会从作品中移除该设定。`)) return;
    const targetId = entityDraft.id;
    try {
      await api.deleteWorldPackEntity(selectedWpId, targetId);
      setMobileEntityView('list');
      setDetail((prev) => {
        if (!prev || prev.meta.id !== selectedWpId) return prev;
        const remaining = prev.entities.filter((e) => e.id !== targetId);
        const nextFirst = remaining[0] || null;
        setSelectedEntityId(nextFirst?.id || null);
        setEntityDraft(nextFirst ? structuredClone(nextFirst) : null);
        setIsNewEntity(false);
        return { ...prev, entities: remaining };
      });
      await onWorldPackChanged();
      showToast('已删除词条');
    } catch (err) {
      pushError('世界设定', '删除词条失败', err);
    }
  };

  const handleSaveRelation = async () => {
    if (!relEditing || !selectedWpId) return;
    try {
      const res = relIsNew
        ? await api.createWorldPackRelation(selectedWpId, relEditing)
        : await api.updateWorldPackRelation(selectedWpId, relEditing.id, relEditing);
      const savedRel = res.relation;
      setRelEditing(null);
      setRelIsNew(false);
      // 仅更新 detail.relations 切片
      setDetail((prev) => {
        if (!prev || prev.meta.id !== selectedWpId) return prev;
        const exists = prev.relations.some((r) => r.id === savedRel.id);
        return {
          ...prev,
          relations: exists
            ? prev.relations.map((r) => (r.id === savedRel.id ? savedRel : r))
            : [...prev.relations, savedRel],
        };
      });
      await onWorldPackChanged();
      showToast('已保存关系边');
    } catch (err) {
      pushError('世界百科工坊', '保存关系边失败', err);
    }
  };

  const handleDeleteRelation = async (relId: string) => {
    if (!selectedWpId || !window.confirm('确认删除此条关系边？')) return;
    try {
      await api.deleteWorldPackRelation(selectedWpId, relId);
      setDetail((prev) =>
        prev && prev.meta.id === selectedWpId
          ? { ...prev, relations: prev.relations.filter((r) => r.id !== relId) }
          : prev,
      );
      if (relEditing?.id === relId) {
        setRelEditing(null);
        setRelIsNew(false);
      }
      await onWorldPackChanged();
      showToast('已删除关系边');
    } catch (err) {
      pushError('世界百科工坊', '删除关系边失败', err);
    }
  };

  const handleSaveOpening = async () => {
    if (!openingDraft || !selectedWpId) return;
    const seq = wpLoadSeqRef.current;
    const targetWpId = selectedWpId;
    setSavingOpening(true);
    try {
      const res = openingIsNew
        ? await api.createWorldPackOpening(targetWpId, openingDraft)
        : await api.updateWorldPackOpening(targetWpId, openingDraft.id, openingDraft);
      if (seq !== wpLoadSeqRef.current) return;
      const savedOp = res.opening;
      setOpeningIsNew(false);
      setSelectedOpeningId(savedOp.id);
      setOpeningDraft(structuredClone(savedOp));
      // 仅更新 detail.openings 切片
      setDetail((prev) => {
        if (!prev || prev.meta.id !== targetWpId) return prev;
        const exists = prev.openings.some((o) => o.id === savedOp.id);
        return {
          ...prev,
          openings: exists
            ? prev.openings.map((o) => (o.id === savedOp.id ? savedOp : o))
            : [...prev.openings, savedOp],
        };
      });
      await onWorldPackChanged();
      if (seq !== wpLoadSeqRef.current) return;
      showToast(`已保存开场白「${savedOp.title}」`);
    } catch (err) {
      if (seq !== wpLoadSeqRef.current) return;
      pushError('世界百科工坊', '保存开场白失败', err);
    } finally {
      setSavingOpening(false);
    }
  };

  const handleDeleteOpening = async (opId: string) => {
    if (!selectedWpId || !window.confirm('确认删除此条开场白？')) return;
    try {
      await api.deleteWorldPackOpening(selectedWpId, opId);
      setMobileOpeningView('list');
      setDetail((prev) => {
        if (!prev || prev.meta.id !== selectedWpId) return prev;
        const remaining = prev.openings.filter((o) => o.id !== opId);
        const nextFirst = remaining[0] || null;
        setSelectedOpeningId(nextFirst?.id || null);
        setOpeningDraft(nextFirst ? structuredClone(nextFirst) : null);
        setOpeningIsNew(false);
        return { ...prev, openings: remaining };
      });
      await onWorldPackChanged();
      showToast('已删除开场白');
    } catch (err) {
      pushError('世界设定', '删除开场白失败', err);
    }
  };

  const handleSaveMeta = async () => {
    if (!metaDraft || !selectedWpId) return;
    const seq = wpLoadSeqRef.current;
    const targetWpId = selectedWpId;
    setSavingMeta(true);
    try {
      const slicePatch = extractMetaFormSlice(metaDraft);
      const preLint = await runLintCheck(targetWpId, { meta: slicePatch });
      if (seq !== wpLoadSeqRef.current) return;
      if (preLint && !preLint.ok) {
        setLintPanelOpen(true);
        pushError(
          '保存前体检拦截',
          `发现 ${preLint.errors.length} 项契约错误，请修正后再保存`,
          preLint.errors.map((e) => e.message).join('；'),
        );
        return;
      }
      const { meta: savedMeta } = await api.updateWorldPackMeta(targetWpId, slicePatch);
      if (seq !== wpLoadSeqRef.current) return;
      // 仅更新 detail.meta 与 metaDraft，绝不覆写未保存的 entityDraft / openingDraft / widgetDraft
      setDetail((prev) => (prev && prev.meta.id === targetWpId ? { ...prev, meta: savedMeta } : prev));
      setMetaDraft(structuredClone(savedMeta));
      await onWorldPackChanged();
      if (seq !== wpLoadSeqRef.current) return;
      const warnSuffix =
        preLint && preLint.warnings.length > 0 ? `（另有 ${preLint.warnings.length} 条体检建议）` : '';
      showToast(`已保存作品配置${warnSuffix}`);
    } catch (err) {
      if (seq !== wpLoadSeqRef.current) return;
      pushError('世界百科工坊', '保存作品配置失败', err);
    } finally {
      setSavingMeta(false);
    }
  };

  const handleDiscardMeta = () => {
    if (!detail) return;
    setMetaDraft(structuredClone(detail.meta));
    showToast('已放弃未保存的作品配置改动');
  };

  const persistUiExtensions = async (
    nextList: WorldPackUiExtension[],
    toastMsg: string,
    nextFocusId?: string | null,
  ) => {
    if (!selectedWpId) return;
    const seq = wpLoadSeqRef.current;
    const targetWpId = selectedWpId;
    setSavingWidget(true);
    try {
      const { meta: savedMeta } = await api.updateWorldPackMeta(targetWpId, { uiExtensions: nextList });
      if (seq !== wpLoadSeqRef.current) return;
      const savedExts = savedMeta.uiExtensions || [];
      if (nextFocusId !== undefined) setSelectedWidgetId(nextFocusId);
      setWidgetIsNew(false);
      if (nextFocusId) {
        const matched = savedExts.find((w) => w.id === nextFocusId);
        if (matched) setWidgetDraft(structuredClone(matched));
      } else if (nextFocusId === null) {
        setWidgetDraft(null);
      }
      // 仅切片刷新 uiExtensions，严禁覆写相邻页签未保存的 metaDraft / entityDraft / openingDraft
      setDetail((prev) =>
        prev && prev.meta.id === targetWpId
          ? { ...prev, meta: { ...prev.meta, uiExtensions: savedExts } }
          : prev,
      );
      setMetaDraft((prev) => (prev ? { ...prev, uiExtensions: savedExts } : prev));
      await onWorldPackChanged();
      if (seq !== wpLoadSeqRef.current) return;
      showToast(toastMsg);
    } catch (err) {
      if (seq !== wpLoadSeqRef.current) return;
      pushError('沙盒微件槽', '保存微件失败', err);
    } finally {
      setSavingWidget(false);
    }
  };

  const handleSaveWidget = async () => {
    if (!widgetDraft || !detail) return;
    const cleanId = widgetDraft.id.trim().replace(/[^a-zA-Z0-9_-]/g, '_');
    if (!cleanId || !widgetDraft.title.trim()) {
      pushError('沙盒微件槽', '微件校验未通过', '微件 ID 与标题不能为空');
      return;
    }
    if (widgetDraft.slot === 'inline_widget' && !widgetDraft.matchTag?.trim()) {
      pushError(
        '沙盒微件槽',
        '微件校验未通过',
        '正文内嵌微件（inline_widget）必须填写匹配标签 matchTag，例如 intel_phone',
      );
      return;
    }
    const existing = detail.meta.uiExtensions || [];
    if (widgetIsNew && existing.some((w) => w.id === cleanId)) {
      pushError(
        '沙盒微件槽',
        '微件 ID 已存在',
        `已存在 ID 为「${cleanId}」的微件，请更换唯一 ID 后再保存`,
      );
      return;
    }
    const normalized: WorldPackUiExtension = {
      ...widgetDraft,
      id: cleanId,
      title: widgetDraft.title.trim(),
      matchTag: widgetDraft.slot === 'inline_widget' ? widgetDraft.matchTag?.trim() : undefined,
      enabled: widgetDraft.enabled !== false,
    };
    const idx = existing.findIndex((w) => w.id === (widgetIsNew ? cleanId : selectedWidgetId || cleanId));
    const nextList = [...existing];
    if (idx >= 0) nextList[idx] = normalized;
    else nextList.push(normalized);
    await persistUiExtensions(nextList, `已保存沙盒微件「${normalized.title}」`, normalized.id);
  };

  const handleDeleteWidget = async (extId: string) => {
    if (!detail || !window.confirm('确认移除此扩展微件？')) return;
    const nextList = (detail.meta.uiExtensions || []).filter((w) => w.id !== extId);
    if (selectedWidgetId === extId) {
      setWidgetDrawerOpen(false);
    }
    await persistUiExtensions(nextList, '已移除扩展微件', nextList[0]?.id || null);
  };

  const openWidgetEditor = (ext?: WorldPackUiExtension) => {
    if (ext) {
      setWidgetIsNew(false);
      setSelectedWidgetId(ext.id);
      setWidgetDraft(structuredClone(ext));
    } else {
      const fresh = createFreshWidget();
      setWidgetIsNew(true);
      setSelectedWidgetId(fresh.id);
      setWidgetDraft(fresh);
    }
    setWidgetPreviewLogs([]);
    setWidgetDrawerOpen(true);
  };

  const closeWidgetDrawer = () => {
    if (widgetDirty && !window.confirm('当前微件有未保存修改，确认放弃并关闭工作台？')) return;
    setWidgetDrawerOpen(false);
  };

  const previewWidgetExtension = useMemo(
    () => (widgetDraft ? { ...widgetDraft, htmlBundle: debouncedWidgetHtml } : null),
    [widgetDraft, debouncedWidgetHtml],
  );

  const previewWidgetSnapshot = useMemo(() => {
    if (!detail) return null;
    const st = selectedWpId === activeWorldPackId && liveState ? liveState : detail.initialState;
    return buildWidgetSnapshot({
      saveId: activeSaveId || 'studio_preview',
      saveTitle: '工坊实时预览',
      headTurnId: 'preview_head',
      streaming: false,
      worldPackMeta: detail.meta,
      state: st,
      latestTurn: null,
      latestEvents: [],
      formatEventBadge,
      theme: resolvedTheme,
      inlineContext:
        widgetDraft?.slot === 'inline_widget'
          ? {
              tag: widgetDraft.matchTag || 'intel_phone',
              attributes: {
                sender: inlinePreviewSender,
                channel: inlinePreviewChannel,
                status: st.world.eraDate,
              },
              innerText: inlinePreviewText,
            }
          : undefined,
    });
  }, [
    detail,
    selectedWpId,
    activeWorldPackId,
    activeSaveId,
    liveState,
    resolvedTheme,
    widgetDraft?.slot,
    widgetDraft?.matchTag,
    inlinePreviewSender,
    inlinePreviewChannel,
    inlinePreviewText,
  ]);

  const filteredRelations = useMemo(() => {
    if (!detail) return [];
    const q = relSearch.trim().toLowerCase();
    return detail.relations.filter((r) => {
      if (relAutoOnly && !r.autoPull) return false;
      if (q) {
        const hay = `${r.fromName} ${r.toName} ${r.relationType} ${r.description}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [detail, relSearch, relAutoOnly]);

  const studioTabs: Array<{
    id: WorldPackStudioTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    count?: number;
    dirty?: boolean;
  }> = [
    { id: 'entities', label: '词条', icon: Layers, count: detail?.entities.length, dirty: entityDirty },
    { id: 'openings', label: '开场白', icon: BookOpen, count: detail?.openings.length, dirty: openingDirty },
    { id: 'relations', label: '关系', icon: GitFork, count: detail?.relations.length, dirty: relDirty },
    { id: 'config', label: '作品配置', icon: Palette, dirty: metaDirty },
    { id: 'mechanics', label: '机制与扩展', icon: Sliders, dirty: metaDirty || widgetDirty },
  ];

  const handleManualLintClick = async () => {
    if (!selectedWpId) return;
    await runLintCheck(selectedWpId, {
      ...(metaDirty && metaDraft ? { meta: extractMetaFormSlice(metaDraft) } : {}),
      ...(entityDirty && entityDraft
        ? { entity: { ...entityDraft, constant: entityDraft.activationPolicy === 'always' } }
        : {}),
    });
    setLintPanelOpen(true);
  };

  const triggerRuleSummary = useMemo(() => {
    if (!entityDraft) return '';
    const pol = entityDraft.activationPolicy || (entityDraft.constant ? 'always' : 'semantic');
    const vis = entityDraft.directoryVisibility || 'auto';
    const reg = entityDraft.region || '通用';
    const phase = `第${entityDraft.minPhase}${entityDraft.maxPhase ? `–${entityDraft.maxPhase}` : '+'}阶段`;
    const hasCond = Boolean(
      entityDraft.triggers &&
        (Object.keys(entityDraft.triggers).some(
          (k) => k !== 'anyOf' && entityDraft.triggers?.[k as keyof typeof entityDraft.triggers] !== undefined,
        ) ||
          (entityDraft.triggers.anyOf && entityDraft.triggers.anyOf.length > 0)),
    );
    return `${POLICY_LABELS[pol].label} · ${VISIBILITY_LABELS[vis]} · ${reg} · ${phase}${hasCond ? ' · 含解锁条件' : ' · 无门槛'}`;
  }, [entityDraft]);

  const enabledCapsCount = metaDraft ? countEnabledCapabilities(metaDraft) : 0;
  const resolvedCaps = metaDraft ? resolveWorldCapabilities(metaDraft) : null;
  const uiExtensions = detail?.meta.uiExtensions || [];

  return (
    <main className="df-canvas relative flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* 行 1：统一工坊页头（分区切换 + 作品选择器 + 体检/试演/更多） */}
      <div
        className="df-glass flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-3 py-2 sm:flex-nowrap sm:px-4"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {headerLeading}
          <div className="relative flex min-w-0 flex-1 items-center sm:max-w-[280px]">
            <DfSelect
              value={selectedWpId}
              onChange={handleSelectWorldPack}
              variant="subtle"
              size="sm"
              className="min-w-0 w-full font-medium"
              minMenuWidth={240}
              options={worldpacks.map((wp) => ({
                value: wp.id,
                label: wp.title,
                badge: `${wp.entityCount}条`,
                description: `${wp.genre} · ${wp.relationCount}条关系`,
              }))}
            />
            {hasAnyDirtyDraft && (
              <span
                className="pointer-events-none absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full ring-2 ring-[var(--bg-panel)]"
                style={{ background: '#f59e0b' }}
                title="当前作品存在未保存改动"
              />
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            disabled={!selectedWpId || lintLoading}
            onClick={() => void handleManualLintClick()}
            data-testid="worldpack-lint-btn"
            className="df-btn h-8 px-2.5 text-xs"
            style={
              lintReport
                ? !lintReport.ok
                  ? { background: 'var(--accent-danger-soft)', color: 'var(--accent-danger)' }
                  : lintReport.warnings.length > 0
                    ? { background: 'rgba(245, 158, 11, 0.14)', color: '#f59e0b' }
                    : { background: 'var(--accent-secondary-soft)', color: 'var(--accent-secondary)' }
                : undefined
            }
            title="调用 /api/worldpacks/:id/lint 实时检查 21 项契约完整性"
            aria-label="契约体检"
          >
            {lintReport && !lintReport.ok ? (
              <AlertTriangle className="h-3.5 w-3.5" />
            ) : (
              <ShieldCheck className="h-3.5 w-3.5" />
            )}
            <span className="hidden sm:inline">
              {lintLoading
                ? '体检中…'
                : !lintReport
                  ? '体检'
                  : !lintReport.ok
                    ? `体检(${lintReport.errors.length}错)`
                    : lintReport.warnings.length > 0
                      ? `体检(${lintReport.warnings.length}警)`
                      : '体检通过'}
            </span>
          </button>

          <button
            type="button"
            disabled={!detail}
            onClick={() => setSimulatorOpen(true)}
            data-testid="worldpack-simulator-btn"
            className="df-btn h-8 px-2.5 text-xs"
            style={
              simulatorOpen
                ? { background: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' }
                : undefined
            }
            title="打开确定性规则试演台（支持实时试演未保存草稿）"
            aria-label="打开规则试演台"
          >
            <Eye className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">试演</span>
          </button>

          <div className="relative">
            <button
              type="button"
              onClick={() => setMoreMenuOpen((v) => !v)}
              className="df-btn h-8 w-8 p-0 text-xs"
              title="更多操作"
              aria-label="更多世界包操作"
              aria-expanded={moreMenuOpen}
            >
              <MoreHorizontal className="h-4 w-4" />
            </button>
            {moreMenuOpen && (
              <>
                <div className="fixed inset-0 z-30" onClick={() => setMoreMenuOpen(false)} />
                <div
                  role="menu"
                  className="df-popover df-popover-in absolute right-0 top-full z-40 mt-1.5 w-44 p-1.5 text-xs"
                >
                  <button
                    type="button"
                    role="menuitem"
                    disabled={!selectedWpId || loading}
                    onClick={() => {
                      setMoreMenuOpen(false);
                      handleRefreshAll();
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-40"
                    style={{ color: 'var(--text-main)' }}
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
                    <span>刷新作品设定</span>
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {/* 行 2：固定 5 主页签（全工坊永远只有这一排子标签） */}
      <div
        role="tablist"
        aria-label="世界包编辑页签"
        className="df-hscroll flex shrink-0 items-center gap-0.5 border-b px-3 sm:px-4"
        style={{ background: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
      >
        {studioTabs.map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setTab(t.id)}
              className="flex shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 px-3 py-2 text-xs font-medium transition-colors"
              style={{
                borderColor: active ? 'var(--accent-primary)' : 'transparent',
                color: active ? 'var(--accent-primary)' : 'var(--text-muted)',
              }}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{t.label}</span>
              {t.count !== undefined && (
                <span
                  className="rounded-full px-1.5 py-0.5 font-mono text-[10px]"
                  style={{
                    background: active ? 'var(--accent-primary-soft)' : 'var(--bg-elevated)',
                    color: active ? 'var(--accent-primary)' : 'var(--text-muted)',
                  }}
                >
                  {t.count}
                </span>
              )}
              {t.dirty && (
                <span
                  className="h-1.5 w-1.5 rounded-full"
                  style={{ background: '#f59e0b' }}
                  title="有未保存改动"
                />
              )}
            </button>
          );
        })}
      </div>

      {/* ==================== TAB 1: 词条 ==================== */}
      {tab === 'entities' && detail && (
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {/* 左侧紧凑筛选与列表 */}
          <div
            className={`${
              isMobile
                ? mobileEntityView === 'list'
                  ? 'flex w-full flex-1 flex-col overflow-hidden'
                  : 'hidden'
                : 'flex w-[320px] shrink-0 flex-col border-r'
            }`}
            style={{ background: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
          >
            <div className="space-y-2 border-b p-2.5" style={{ borderColor: 'var(--border-subtle)' }}>
              <div className="flex gap-1.5">
                <div className="relative flex-1">
                  <Search
                    className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2"
                    style={{ color: 'var(--text-muted)' }}
                  />
                  <input
                    type="text"
                    value={entSearch}
                    onChange={(e) => setEntSearch(e.target.value)}
                    placeholder="搜索词条名、别名、大区、简介…"
                    className="df-input h-8 w-full pl-8 pr-2.5 text-xs"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (entityDirty && !window.confirm('当前词条有未保存修改，确认放弃并新建词条？')) return;
                    const fresh: WorldPackEntity = {
                      id: `ent_${Date.now().toString(36)}`,
                      comment: '新设定词条',
                      category: 'character',
                      entityScope: 'single',
                      minPhase: 1,
                      maxPhase: null,
                      mvuNames: [],
                      aliases: [],
                      keywords: [],
                      card: '',
                      content: '',
                      canonArcHints: [],
                      constant: false,
                      activationPolicy: 'semantic',
                      directoryVisibility: 'auto',
                      shortHook: '',
                      region: '',
                      attachedLocations: [],
                      priority: 100,
                    };
                    setIsNewEntity(true);
                    setSelectedEntityId(fresh.id);
                    setEntityDraft(fresh);
                    if (isMobile) setMobileEntityView('detail');
                  }}
                  className="df-btn-primary h-8 shrink-0 px-2.5 text-xs"
                  title="新增设定词条"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>新建</span>
                </button>
              </div>

              {/* 紧凑单行 3 列筛选，释放 ~100px 列表高度 */}
              <div className="grid grid-cols-3 gap-1.5 text-[11px]">
                <DfSelect
                  value={entCategory}
                  onChange={setEntCategory}
                  size="xs"
                  className="w-full"
                  options={[
                    { value: 'all', label: '全部分类' },
                    ...Object.entries(CATEGORY_LABELS).map(([k, label]) => ({ value: k, label })),
                  ]}
                />
                <DfSelect
                  value={entRegion}
                  onChange={setEntRegion}
                  size="xs"
                  className="w-full"
                  options={[
                    { value: 'all', label: '全部大区' },
                    { value: '通用', label: '通用 / 全区' },
                    ...allRegions.filter((r) => r !== '通用').map((r) => ({ value: r, label: r })),
                  ]}
                />
                <DfSelect
                  value={entPolicy}
                  onChange={setEntPolicy}
                  size="xs"
                  className="w-full"
                  options={[
                    { value: 'all', label: '全部触发' },
                    { value: 'always', label: '常驻' },
                    { value: 'auto', label: '自动' },
                    { value: 'semantic', label: '按需' },
                  ]}
                />
              </div>

              <div className="flex items-center justify-between text-[10px]" style={{ color: 'var(--text-muted)' }}>
                <span>
                  显示 {filteredEntities.length} / {detail.entities.length} 条词条
                </span>
                {(entCategory !== 'all' || entRegion !== 'all' || entPolicy !== 'all' || entSearch) && (
                  <button
                    type="button"
                    onClick={() => {
                      setEntCategory('all');
                      setEntRegion('all');
                      setEntPolicy('all');
                      setEntSearch('');
                    }}
                    className="hover:underline"
                    style={{ color: 'var(--accent-primary)' }}
                  >
                    重置筛选
                  </button>
                )}
              </div>
            </div>

            <div className="flex-1 space-y-1 overflow-y-auto p-2">
              {filteredEntities.map((e) => {
                const pol = e.activationPolicy || (e.constant ? 'always' : 'semantic');
                const polMeta = POLICY_LABELS[pol];
                const selected = selectedEntityId === e.id && !isNewEntity;
                const hasLive =
                  selectedWpId === activeWorldPackId &&
                  liveState &&
                  e.mvuNames.some((n) => Boolean(liveState.characters[n]));
                return (
                  <button
                    key={e.id}
                    type="button"
                    onClick={() => {
                      if ((selectedEntityId !== e.id || isNewEntity) && entityDirty) {
                        if (!window.confirm('当前词条有未保存修改，确认放弃并切换？')) return;
                      }
                      setIsNewEntity(false);
                      setSelectedEntityId(e.id);
                      setEntityDraft(structuredClone(e));
                      if (isMobile) setMobileEntityView('detail');
                    }}
                    className="w-full rounded-xl p-2.5 text-left transition-colors"
                    style={{
                      background: selected ? 'var(--accent-primary-soft)' : 'var(--bg-elevated)',
                    }}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="flex min-w-0 items-center gap-1.5 truncate text-xs font-semibold">
                        {hasLive && (
                          <span
                            className="inline-block h-1.5 w-1.5 shrink-0 rounded-full"
                            style={{ background: 'var(--accent-secondary)' }}
                            title="当前存档存在该角色的实时状态"
                          />
                        )}
                        <span className="truncate">{e.comment}</span>
                      </span>
                      <span
                        className="df-badge h-4.5 shrink-0 px-1.5 text-[9.5px] font-medium"
                        style={{ background: polMeta.bg, color: polMeta.color }}
                      >
                        {polMeta.label}
                      </span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px]" style={{ color: 'var(--text-muted)' }}>
                      <span>{CATEGORY_LABELS[e.category]}</span>
                      {e.region && <span>· {e.region}</span>}
                      <span>· 第{e.minPhase}{e.maxPhase ? `–${e.maxPhase}` : '+'}阶段</span>
                      {e.directoryVisibility === 'hidden' && (
                        <span style={{ color: 'var(--accent-danger)' }}>· 隐藏</span>
                      )}
                    </div>
                    {e.shortHook && (
                      <div className="mt-1 truncate text-[10.5px]" style={{ color: 'var(--text-secondary)' }}>
                        {e.shortHook}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 右侧词条详卡编辑区（拆为：叙事正文区 + 默认折叠的触发检索区） */}
          <div
            className={`${
              isMobile
                ? mobileEntityView === 'detail'
                  ? 'flex min-w-0 flex-1 flex-col overflow-hidden'
                  : 'hidden'
                : 'flex-1 overflow-y-auto p-6'
            }`}
          >
            {isMobile && mobileEntityView === 'detail' && (
              <div
                className="flex shrink-0 items-center justify-between gap-2 border-b px-3 py-2"
                style={{ background: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
              >
                <button
                  type="button"
                  onClick={() => setMobileEntityView('list')}
                  className="df-btn-ghost h-8 gap-1 px-2 text-xs"
                  style={{ color: 'var(--accent-primary)' }}
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  <span>返回列表</span>
                </button>
                <span className="min-w-0 flex-1 truncate text-center text-xs font-semibold">
                  {entityDraft ? (isNewEntity ? '新设定词条' : entityDraft.comment) : '词条详情'}
                </span>
                {entityDraft && (
                  <button
                    type="button"
                    disabled={savingEntity}
                    onClick={() => void handleSaveEntity()}
                    className="df-btn-primary h-7 px-3 text-[11px]"
                  >
                    {savingEntity ? '保存中…' : '保存'}
                  </button>
                )}
              </div>
            )}

            <div className={isMobile ? 'flex-1 overflow-y-auto p-3' : ''}>
              {!entityDraft ? (
                <div className="flex h-full items-center justify-center text-xs" style={{ color: 'var(--text-muted)' }}>
                  请从左侧选择一个设定词条，或点击「新建」创建。
                </div>
              ) : (
                <div className="mx-auto max-w-4xl space-y-4 sm:space-y-5">
                  {/* 头部操作条 */}
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-base font-bold">
                          {isNewEntity ? '新设定词条' : entityDraft.comment}
                        </h2>
                        <span
                          className="rounded px-2 py-0.5 font-mono text-[10px]"
                          style={{ background: 'var(--bg-elevated)', color: 'var(--text-muted)' }}
                        >
                          {entityDraft.id}
                        </span>
                        {entityDirty && (
                          <span
                            className="df-pill h-5 px-2 text-[10px] font-medium"
                            style={{ background: 'rgba(245, 158, 11, 0.14)', color: '#f59e0b' }}
                          >
                            未保存
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                        仅填写出身、性格底色与恒定设定，易变的身份与后期进展将由剧情自动演进
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {!isNewEntity && (
                        <button
                          type="button"
                          onClick={() => void handleDeleteEntity()}
                          className="df-btn px-3 py-1.5 text-xs"
                          style={{ color: 'var(--accent-danger)' }}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          <span>删除</span>
                        </button>
                      )}
                      {!isMobile && (
                        <button
                          type="button"
                          disabled={savingEntity}
                          onClick={() => void handleSaveEntity()}
                          className="df-btn-primary px-4 py-1.5 text-xs"
                        >
                          <Save className="h-3.5 w-3.5" />
                          <span>{savingEntity ? '保存中…' : '保存并更新索引'}</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* 可折叠的当前存档实时状态对照卡 */}
                  {matchedLiveChar && (
                    <div
                      className="df-card overflow-hidden"
                      style={{
                        borderColor: matchedLiveChar.tombstone
                          ? 'var(--accent-danger)'
                          : 'var(--accent-secondary)',
                        background: matchedLiveChar.tombstone
                          ? 'var(--accent-danger-soft)'
                          : 'var(--accent-secondary-soft)',
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => setLiveCharExpanded((v) => !v)}
                        aria-expanded={liveCharExpanded}
                        className="flex w-full flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-left text-xs font-semibold sm:px-4"
                      >
                        <span
                          className="flex items-center gap-1.5"
                          style={{
                            color: matchedLiveChar.tombstone
                              ? 'var(--accent-danger)'
                              : 'var(--accent-secondary)',
                          }}
                        >
                          {liveCharExpanded ? (
                            <ChevronDown className="h-3.5 w-3.5 shrink-0" />
                          ) : (
                            <ChevronRight className="h-3.5 w-3.5 shrink-0" />
                          )}
                          <Sparkles className="h-3.5 w-3.5 shrink-0" />
                          <span>当前存档实时状态 · {matchedLiveChar.name}</span>
                        </span>
                        {matchedLiveChar.data && (
                          <span className="rounded-full px-2 py-0.5 text-[10px]" style={{ background: 'var(--bg-page)' }}>
                            {matchedLiveChar.data.status} · {TIER_LABELS[matchedLiveChar.data.tier] || matchedLiveChar.data.tier}
                          </span>
                        )}
                      </button>
                      {liveCharExpanded && (
                        <div className="px-3.5 pb-3.5 sm:px-4 sm:pb-4">
                          {matchedLiveChar.tombstone ? (
                            <div className="text-xs" style={{ color: 'var(--accent-danger)' }}>
                              已故：{matchedLiveChar.tombstone}（已移出活体目录）
                            </div>
                          ) : (
                            matchedLiveChar.data && (
                              <div className="grid grid-cols-1 gap-2.5 text-xs sm:grid-cols-2">
                                <div className="rounded-xl p-2.5" style={{ background: 'var(--bg-page)' }}>
                                  <div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                                    当前身份与近况
                                  </div>
                                  <div className="mt-0.5 font-medium">{matchedLiveChar.data.role}</div>
                                  <div className="mt-1 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                                    {matchedLiveChar.data.delta}
                                  </div>
                                </div>
                                <div className="rounded-xl p-2.5 text-[11px]" style={{ background: 'var(--bg-page)' }}>
                                  <div>
                                    <strong style={{ color: 'var(--text-muted)' }}>性格底色：</strong>
                                    {matchedLiveChar.data.cse?.core}
                                  </div>
                                  <div className="mt-0.5">
                                    <strong style={{ color: 'var(--accent-secondary)' }}>长期倾向：</strong>
                                    {matchedLiveChar.data.cse?.adaptive}
                                  </div>
                                  <div className="mt-0.5">
                                    <strong style={{ color: 'var(--accent-primary)' }}>当下心态：</strong>
                                    {matchedLiveChar.data.cse?.situational}
                                  </div>
                                </div>
                              </div>
                            )
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {/* 块 1：叙事信息与设定正文（默认展开） */}
                  <section className="df-card space-y-4 p-3.5 text-xs sm:p-5">
                    <div className="text-xs font-bold" style={{ color: 'var(--accent-primary)' }}>
                      叙事信息与设定正文
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <label className="flex flex-col gap-1.5 sm:col-span-2">
                        <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
                          词条名称
                        </span>
                        <input
                          value={entityDraft.comment}
                          onChange={(e) => setEntityDraft({ ...entityDraft, comment: e.target.value })}
                          className="df-input h-8 w-full px-3 text-xs"
                        />
                      </label>
                      <div className="flex flex-col gap-1.5">
                        <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
                          分类
                        </span>
                        <DfSelect
                          value={entityDraft.category}
                          onChange={(val) =>
                            setEntityDraft({ ...entityDraft, category: val as EntityCategory })
                          }
                          size="sm"
                          className="w-full"
                          options={Object.entries(CATEGORY_LABELS).map(([k, label]) => ({
                            value: k,
                            label,
                          }))}
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <label className="flex flex-col gap-1.5">
                        <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
                          一句话简介（供目录快速展示）
                        </span>
                        <input
                          value={entityDraft.shortHook || ''}
                          onChange={(e) => setEntityDraft({ ...entityDraft, shortHook: e.target.value })}
                          placeholder="15–25 字简述人物或地点特征"
                          className="df-input w-full px-3 py-1.5 text-xs"
                        />
                      </label>
                      <label className="flex flex-col gap-1.5">
                        <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
                          外貌特征锚点（可选）
                        </span>
                        <input
                          value={entityDraft.physiologyAnchor || ''}
                          onChange={(e) =>
                            setEntityDraft({ ...entityDraft, physiologyAnchor: e.target.value || undefined })
                          }
                          placeholder="如：银发无须、左臂机械义肢…"
                          className="df-input w-full px-3 py-1.5 text-xs"
                        />
                      </label>
                    </div>

                    <label className="block space-y-1">
                      <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
                        摘要说明（中相关时注入）
                      </span>
                      <textarea
                        rows={3}
                        value={entityDraft.card}
                        onChange={(e) => setEntityDraft({ ...entityDraft, card: e.target.value })}
                        className="df-input w-full p-3 text-xs leading-relaxed"
                      />
                    </label>

                    <label className="block space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
                          详细设定正文（高相关或常驻时注入）
                        </span>
                        <span className="font-mono text-[10px]" style={{ color: 'var(--text-muted)' }}>
                          ~{formatTokens(estimateTokens(entityDraft.content))} tok
                        </span>
                      </div>
                      <textarea
                        rows={12}
                        value={entityDraft.content}
                        onChange={(e) => setEntityDraft({ ...entityDraft, content: e.target.value })}
                        className="df-input w-full p-3 font-mono text-xs leading-relaxed"
                      />
                    </label>
                  </section>

                  {/* 块 2：触发方式、检索与解锁条件（默认折叠，命中 always 易变红警自动展开） */}
                  <section
                    className="df-card overflow-hidden text-xs"
                    style={hasAlwaysVolatileWarning ? { borderColor: 'var(--accent-danger)' } : undefined}
                  >
                    <button
                      type="button"
                      onClick={() => setTriggerRuleExpanded((v) => !v)}
                      aria-expanded={triggerRuleExpanded}
                      className="flex w-full flex-wrap items-center justify-between gap-2 px-4 py-3 text-left transition-colors hover:bg-[var(--bg-elevated)]"
                    >
                      <div className="flex items-center gap-2">
                        {triggerRuleExpanded ? (
                          <ChevronDown className="h-4 w-4 shrink-0" />
                        ) : (
                          <ChevronRight className="h-4 w-4 shrink-0" />
                        )}
                        <span className="font-bold">触发方式、检索与解锁条件</span>
                        {hasAlwaysVolatileWarning && (
                          <span
                            className="df-pill h-5 px-2 text-[10px] font-medium"
                            style={{ background: 'var(--accent-danger-soft)', color: 'var(--accent-danger)' }}
                          >
                            常驻易变红警
                          </span>
                        )}
                      </div>
                      <span className="truncate text-[11px]" style={{ color: 'var(--text-muted)' }}>
                        {triggerRuleSummary}
                      </span>
                    </button>

                    {triggerRuleExpanded && (
                      <div
                        className="space-y-4 border-t p-3.5 sm:p-5"
                        style={{ borderColor: 'var(--border-subtle)' }}
                      >
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                          <div className="flex flex-col gap-1.5">
                            <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
                              触发方式
                            </span>
                            <DfSelect
                              value={entityDraft.activationPolicy || (entityDraft.constant ? 'always' : 'semantic')}
                              onChange={(val) =>
                                setEntityDraft({
                                  ...entityDraft,
                                  activationPolicy: val as ActivationPolicy,
                                  constant: val === 'always',
                                })
                              }
                              size="sm"
                              className="w-full"
                              options={[
                                { value: 'always', label: '常驻生效' },
                                { value: 'auto', label: '到达地点自动触发' },
                                { value: 'semantic', label: '按剧情需要触发' },
                              ]}
                            />
                          </div>

                          <div className="flex flex-col gap-1.5">
                            <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
                              目录可见性
                            </span>
                            <DfSelect
                              value={entityDraft.directoryVisibility || 'auto'}
                              onChange={(val) =>
                                setEntityDraft({
                                  ...entityDraft,
                                  directoryVisibility: val as DirectoryVisibility,
                                })
                              }
                              size="sm"
                              className="w-full"
                              options={[
                                { value: 'auto', label: '按所在大区显隐' },
                                { value: 'always', label: '始终显示' },
                                { value: 'hidden', label: '隐藏秘密' },
                              ]}
                            />
                          </div>

                          <label className="flex flex-col gap-1.5">
                            <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
                              所属大区
                            </span>
                            <input
                              value={entityDraft.region || ''}
                              onChange={(e) =>
                                setEntityDraft({ ...entityDraft, region: e.target.value || undefined })
                              }
                              placeholder="留空或填 通用"
                              className="df-input h-8 w-full px-2.5 text-xs"
                            />
                          </label>

                          <div className="flex flex-col gap-1.5">
                            <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
                              粒度与阶段范围
                            </span>
                            <div className="flex gap-1">
                              <DfSelect
                                value={entityDraft.entityScope}
                                onChange={(val) =>
                                  setEntityDraft({
                                    ...entityDraft,
                                    entityScope: val === 'group' ? 'group' : 'single',
                                  })
                                }
                                size="sm"
                                className="w-20 shrink-0"
                                minMenuWidth={112}
                                options={[
                                  { value: 'single', label: '单体' },
                                  { value: 'group', label: '群组' },
                                ]}
                              />
                              <input
                                type="number"
                                min={1}
                                value={entityDraft.minPhase}
                                onChange={(e) =>
                                  setEntityDraft({ ...entityDraft, minPhase: Number(e.target.value) || 1 })
                                }
                                className="df-input h-8 w-14 px-2 text-xs"
                                title="最低阶段"
                              />
                              <input
                                type="number"
                                min={1}
                                value={entityDraft.maxPhase ?? ''}
                                onChange={(e) =>
                                  setEntityDraft({
                                    ...entityDraft,
                                    maxPhase: e.target.value ? Number(e.target.value) : null,
                                  })
                                }
                                placeholder="∞"
                                className="df-input h-8 w-14 px-2 text-xs"
                                title="最高阶段（留空不限）"
                              />
                            </div>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                          <label className="flex flex-col gap-1.5">
                            <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
                              关联角色名（逗号分隔）
                            </span>
                            <CsvTextInput
                              values={entityDraft.mvuNames}
                              onCommit={(next) =>
                                setEntityDraft({ ...entityDraft, mvuNames: next || [] })
                              }
                              className="df-input w-full px-3 py-1.5 text-xs"
                            />
                          </label>
                          <label className="flex flex-col gap-1.5">
                            <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
                              别名与称谓
                            </span>
                            <CsvTextInput
                              values={entityDraft.aliases}
                              onCommit={(next) =>
                                setEntityDraft({ ...entityDraft, aliases: next || [] })
                              }
                              className="df-input w-full px-3 py-1.5 text-xs"
                            />
                          </label>
                          <label className="flex flex-col gap-1.5">
                            <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
                              关联地点（到达自动触发）
                            </span>
                            <CsvTextInput
                              values={entityDraft.attachedLocations}
                              onCommit={(next) =>
                                setEntityDraft({ ...entityDraft, attachedLocations: next || [] })
                              }
                              className="df-input w-full px-3 py-1.5 text-xs"
                            />
                          </label>
                        </div>

                        <div className="space-y-2">
                          <ConditionSpecEditor
                            key={entityDraft.id}
                            label="解锁条件（triggers · 留空则无门槛）"
                            description="支持天数/阶段/大区/四作用域数值/模块键值与列表/角色生死/动态实体/前置指令与深度 1 的 OR 分支。"
                            value={entityDraft.triggers}
                            onChange={(nextTriggers) =>
                              setEntityDraft({ ...entityDraft, triggers: nextTriggers })
                            }
                            meta={metaDraft || detail.meta}
                          />
                          {hasAlwaysVolatileWarning && (
                            <div
                              className="flex items-center gap-2 rounded-xl border px-3 py-2 text-[11px]"
                              style={{
                                borderColor: 'var(--accent-danger)',
                                background: 'var(--accent-danger-soft)',
                                color: 'var(--accent-danger)',
                              }}
                            >
                              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                              <span>
                                常驻 L0 实体（always）严禁挂载每回合易变条件（会击穿前缀缓存并被保存前体检拦截），请将触发方式改为「自动触发」或清空易变条件。
                              </span>
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </section>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ==================== TAB 2: 开场白 ==================== */}
      {tab === 'openings' && detail && (
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <div
            className={`${
              isMobile
                ? mobileOpeningView === 'list'
                  ? 'flex w-full flex-1 flex-col overflow-hidden p-3'
                  : 'hidden'
                : 'flex w-72 shrink-0 flex-col border-r p-3'
            }`}
            style={{ background: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
          >
            <button
              type="button"
              onClick={() => {
                if (openingDirty && !window.confirm('当前开场白有未保存修改，确认放弃并新建开场白？')) return;
                const fresh: WorldPackOpening = {
                  id: `opening_${Date.now().toString(36)}`,
                  title: '新开场白',
                  description: '开局简介',
                  content: '〔时空 · 地点 · 天气〕\n在这里书写开篇正文……',
                };
                setOpeningIsNew(true);
                setSelectedOpeningId(fresh.id);
                setOpeningDraft(fresh);
                setOpeningNarrowPane('edit');
                if (isMobile) setMobileOpeningView('detail');
              }}
              className="df-btn-primary mb-3 w-full py-2 text-xs"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>新增开场白</span>
            </button>
            <div className="flex-1 space-y-2 overflow-y-auto">
              {detail.openings.map((op) => {
                const active = selectedOpeningId === op.id && !openingIsNew;
                return (
                  <button
                    key={op.id}
                    type="button"
                    onClick={() => {
                      if ((selectedOpeningId !== op.id || openingIsNew) && openingDirty) {
                        if (!window.confirm('当前开场白有未保存修改，确认放弃并切换？')) return;
                      }
                      setOpeningIsNew(false);
                      setSelectedOpeningId(op.id);
                      setOpeningDraft(structuredClone(op));
                      if (isMobile) setMobileOpeningView('detail');
                    }}
                    className="w-full rounded-xl p-3 text-left transition-colors"
                    style={{
                      background: active ? 'var(--accent-primary-soft)' : 'var(--bg-elevated)',
                    }}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span
                        className="truncate text-xs font-semibold"
                        style={{ color: active ? 'var(--accent-primary)' : 'var(--text-main)' }}
                      >
                        {op.title}
                      </span>
                      {active && openingDirty && (
                        <span
                          className="h-2 w-2 shrink-0 rounded-full"
                          style={{ background: '#f59e0b' }}
                          title="有未保存修改"
                        />
                      )}
                    </div>
                    <div className="mt-1 line-clamp-2 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      {op.description || '无简介'}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div
            className={`${
              isMobile
                ? mobileOpeningView === 'detail'
                  ? 'flex min-w-0 flex-1 flex-col overflow-hidden'
                  : 'hidden'
                : 'flex-1 overflow-y-auto p-6'
            }`}
          >
            {isMobile && mobileOpeningView === 'detail' && (
              <div
                className="flex shrink-0 items-center justify-between gap-2 border-b px-3 py-2"
                style={{ background: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
              >
                <button
                  type="button"
                  onClick={() => setMobileOpeningView('list')}
                  className="df-btn-ghost h-8 gap-1 px-2 text-xs"
                  style={{ color: 'var(--accent-primary)' }}
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  <span>返回列表</span>
                </button>
                <span className="min-w-0 flex-1 truncate text-center text-xs font-semibold">
                  {openingDraft ? (openingIsNew ? '新建开场白' : openingDraft.title) : '编辑开场白'}
                </span>
                {openingDraft && (
                  <button
                    type="button"
                    disabled={savingOpening}
                    onClick={() => void handleSaveOpening()}
                    className="df-btn-primary h-7 px-3 text-[11px]"
                  >
                    {savingOpening ? '保存中…' : '保存'}
                  </button>
                )}
              </div>
            )}

            <div className={isMobile ? 'flex-1 overflow-y-auto p-3' : ''}>
              {openingDraft && (
                <div className="mx-auto max-w-6xl space-y-3">
                  {/* 窄屏 / 移动端紧凑编辑与实时预览切换 */}
                  <div className="flex items-center justify-between lg:hidden">
                    <div className="df-segmented text-xs">
                      <button
                        type="button"
                        data-active={openingNarrowPane === 'edit' ? 'true' : 'false'}
                        onClick={() => setOpeningNarrowPane('edit')}
                        className="df-segmented-item h-7 px-3 font-medium"
                        style={{
                          color:
                            openingNarrowPane === 'edit' ? 'var(--accent-primary)' : 'var(--text-muted)',
                        }}
                      >
                        编辑
                      </button>
                      <button
                        type="button"
                        data-active={openingNarrowPane === 'preview' ? 'true' : 'false'}
                        onClick={() => setOpeningNarrowPane('preview')}
                        className="df-segmented-item h-7 px-3 font-medium"
                        style={{
                          color:
                            openingNarrowPane === 'preview' ? 'var(--accent-primary)' : 'var(--text-muted)',
                        }}
                      >
                        实时预览
                      </button>
                    </div>
                    {openingDirty && (
                      <span
                        className="df-pill h-5 px-2 text-[10px] font-medium"
                        style={{ background: 'rgba(245, 158, 11, 0.14)', color: '#f59e0b' }}
                      >
                        未保存
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:gap-5 lg:grid-cols-2">
                    <div
                      className={`df-card space-y-3 p-4 text-xs sm:p-5 ${
                        openingNarrowPane === 'preview' ? 'hidden lg:block' : ''
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <h3 className="text-sm font-bold">
                            {openingIsNew ? '新建开场白' : '编辑开场白'}
                          </h3>
                          {openingDirty && (
                            <span
                              className="df-pill hidden h-5 px-2 text-[10px] font-medium lg:inline-flex"
                              style={{ background: 'rgba(245, 158, 11, 0.14)', color: '#f59e0b' }}
                            >
                              未保存
                            </span>
                          )}
                        </div>
                        <div className="flex gap-2">
                          {!openingIsNew && detail.openings.length > 1 && (
                            <button
                              type="button"
                              onClick={() => void handleDeleteOpening(openingDraft.id)}
                              className="df-btn px-2.5 py-1 text-xs"
                              style={{ color: 'var(--accent-danger)' }}
                              aria-label="删除开场白"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                          {!isMobile && (
                            <button
                              type="button"
                              disabled={savingOpening}
                              onClick={() => void handleSaveOpening()}
                              className="df-btn-primary px-3.5 py-1.5 text-xs"
                            >
                              <Save className="h-3.5 w-3.5" />
                              <span>{savingOpening ? '保存中…' : '保存'}</span>
                            </button>
                          )}
                        </div>
                      </div>
                      <input
                        value={openingDraft.title}
                        onChange={(e) => setOpeningDraft({ ...openingDraft, title: e.target.value })}
                        placeholder="开场白标题"
                        className="df-input w-full px-3 py-1.5 text-xs"
                      />
                      <input
                        value={openingDraft.description}
                        onChange={(e) => setOpeningDraft({ ...openingDraft, description: e.target.value })}
                        placeholder="一句话引导简介"
                        className="df-input w-full px-3 py-1.5 text-xs"
                      />
                      <div className="grid grid-cols-2 gap-2">
                        <input
                          value={openingDraft.initialLocation || ''}
                          onChange={(e) =>
                            setOpeningDraft({ ...openingDraft, initialLocation: e.target.value || undefined })
                          }
                          placeholder="初始地点（可选）"
                          className="df-input px-3 py-1.5 text-xs"
                        />
                        <input
                          value={openingDraft.initialWeather || ''}
                          onChange={(e) =>
                            setOpeningDraft({ ...openingDraft, initialWeather: e.target.value || undefined })
                          }
                          placeholder="初始天气（可选）"
                          className="df-input px-3 py-1.5 text-xs"
                        />
                      </div>
                      <textarea
                        rows={16}
                        value={openingDraft.content}
                        onChange={(e) => setOpeningDraft({ ...openingDraft, content: e.target.value })}
                        className="df-input w-full p-3 text-xs leading-relaxed"
                        style={{ fontFamily: 'var(--font-serif)' }}
                      />
                    </div>

                    <div
                      className={`df-chapter-card p-4 sm:p-6 ${
                        openingNarrowPane === 'edit' ? 'hidden lg:block' : ''
                      }`}
                    >
                      <div
                        className="mb-4 text-xs font-semibold tracking-wider"
                        style={{ color: 'var(--accent-primary)' }}
                      >
                        实时排版预览
                      </div>
                      <ProseRenderer
                        prose={openingDraft.content}
                        explicitSkills={detail.meta.explicitSkills}
                        textRules={mergeTextRules(globalTextRules, undefined, detail.meta.textRules)}
                        uiExtensions={detail.meta.uiExtensions}
                        widgetSnapshotBase={previewWidgetSnapshot || undefined}
                        colorMode={colorMode}
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ==================== TAB 3: 关系 ==================== */}
      {tab === 'relations' && detail && (
        <div className="flex-1 overflow-y-auto p-3 sm:p-6">
          <div className="mx-auto max-w-5xl space-y-4">
            <datalist id={`wp-rel-entities-${detail.meta.id}`}>
              {relationEntitySuggestions.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>

            <div className="flex flex-wrap items-center justify-between gap-2.5 sm:gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative w-full sm:w-64">
                  <Search
                    className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2"
                    style={{ color: 'var(--text-muted)' }}
                  />
                  <input
                    value={relSearch}
                    onChange={(e) => setRelSearch(e.target.value)}
                    placeholder="搜索角色名、关系类型、说明…"
                    className="df-input h-8 w-full pl-8 pr-3 text-xs"
                  />
                </div>
                <label className="df-surface flex h-8 cursor-pointer items-center gap-1.5 px-3 text-xs">
                  <input
                    type="checkbox"
                    checked={relAutoOnly}
                    onChange={(e) => setRelAutoOnly(e.target.checked)}
                  />
                  <span>仅看自动联动</span>
                </label>
              </div>

              <button
                type="button"
                onClick={() => {
                  setRelIsNew(true);
                  setRelEditing({
                    id: `rel_${Date.now().toString(36)}`,
                    fromName: '',
                    toName: '',
                    relationType: '搭档',
                    description: '',
                    minPhase: 1,
                    autoPull: true,
                  });
                }}
                className="df-btn-primary px-3.5 py-1.5 text-xs"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>新增关系</span>
              </button>
            </div>

            {relEditing && (
              <div
                className="df-card df-fade-in space-y-3 p-4 text-xs"
                style={{ borderColor: 'var(--border-strong)' }}
              >
                <div className="flex items-center justify-between">
                  <span className="font-semibold" style={{ color: 'var(--accent-primary)' }}>
                    {relIsNew ? '新建关系' : '编辑关系'}
                  </span>
                  <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                    支持输入词条名联想，也允许自由填写未入库人物
                  </span>
                </div>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-4">
                  <input
                    list={`wp-rel-entities-${detail.meta.id}`}
                    value={relEditing.fromName}
                    onChange={(e) => setRelEditing({ ...relEditing, fromName: e.target.value })}
                    placeholder="角色 A（可点选联想）"
                    className="df-input px-2.5 py-1.5 text-xs"
                  />
                  <input
                    list={`wp-rel-entities-${detail.meta.id}`}
                    value={relEditing.toName}
                    onChange={(e) => setRelEditing({ ...relEditing, toName: e.target.value })}
                    placeholder="角色 B（可点选联想）"
                    className="df-input px-2.5 py-1.5 text-xs"
                  />
                  <input
                    value={relEditing.relationType}
                    onChange={(e) => setRelEditing({ ...relEditing, relationType: e.target.value })}
                    placeholder="关系类型（如：宿敌/师徒）"
                    className="df-input px-2.5 py-1.5 text-xs"
                  />
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={1}
                      value={relEditing.minPhase}
                      onChange={(e) =>
                        setRelEditing({ ...relEditing, minPhase: Number(e.target.value) || 1 })
                      }
                      className="df-input w-16 px-2 py-1.5 text-xs"
                      title="生效阶段"
                    />
                    <label className="flex cursor-pointer items-center gap-1.5 text-xs">
                      <input
                        type="checkbox"
                        checked={Boolean(relEditing.autoPull)}
                        onChange={(e) => setRelEditing({ ...relEditing, autoPull: e.target.checked })}
                      />
                      <span>自动联动</span>
                    </label>
                  </div>
                </div>
                <input
                  value={relEditing.description}
                  onChange={(e) => setRelEditing({ ...relEditing, description: e.target.value })}
                  placeholder="关系说明（提及一方时同步提供给作者）"
                  className="df-input w-full px-3 py-1.5 text-xs"
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setRelEditing(null);
                      setRelIsNew(false);
                    }}
                    className="df-btn px-3 py-1.5 text-xs"
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSaveRelation()}
                    className="df-btn-primary px-4 py-1.5 text-xs"
                  >
                    保存关系
                  </button>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
              {filteredRelations.map((r) => (
                <div key={r.id} className="df-card flex flex-col justify-between gap-2 p-3.5 text-xs">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5 font-semibold">
                        <span style={{ color: 'var(--text-main)' }}>{r.fromName}</span>
                        <span
                          className="rounded-full px-2 py-0.5 text-[10px]"
                          style={{ background: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' }}
                        >
                          {r.relationType}
                        </span>
                        <span style={{ color: 'var(--text-main)' }}>{r.toName}</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        {r.autoPull && (
                          <span
                            className="rounded px-1.5 py-0.5 text-[9.5px] font-semibold"
                            style={{ background: 'var(--accent-secondary-soft)', color: 'var(--accent-secondary)' }}
                            title="一方出场时自动关联另一方"
                          >
                            自动联动
                          </span>
                        )}
                        <span className="font-mono text-[10px]" style={{ color: 'var(--text-muted)' }}>
                          第{r.minPhase}阶段+
                        </span>
                      </div>
                    </div>
                    <p className="mt-1.5 leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                      {r.description}
                    </p>
                  </div>
                  <div className="flex justify-end gap-2 border-t pt-2" style={{ borderColor: 'var(--border-subtle)' }}>
                    <button
                      type="button"
                      onClick={() => {
                        setRelIsNew(false);
                        setRelEditing(structuredClone(r));
                      }}
                      className="text-[11px] hover:underline"
                      style={{ color: 'var(--accent-primary)' }}
                    >
                      编辑
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteRelation(r.id)}
                      className="text-[11px] hover:underline"
                      style={{ color: 'var(--accent-danger)' }}
                    >
                      删除
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ==================== TAB 4: 作品配置（3 张清晰卡片 + 外观资产合流） ==================== */}
      {tab === 'config' && detail && metaDraft && (
        <div className="flex-1 overflow-y-auto p-3 sm:p-6">
          <div className="mx-auto max-w-5xl space-y-5 text-xs sm:space-y-6">
            {/* 卡 1：基础档案与核心红线 */}
            <section className="df-card space-y-3.5 p-4 sm:p-5">
              <div className="text-sm font-bold" style={{ color: 'var(--accent-primary)' }}>
                基础档案与核心红线
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <label className="flex flex-col gap-1.5">
                  <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    作品标题
                  </span>
                  <input
                    value={metaDraft.title}
                    onChange={(e) => setMetaDraft({ ...metaDraft, title: e.target.value })}
                    className="df-input w-full px-3 py-1.5 text-xs"
                  />
                </label>
                <label className="flex flex-col gap-1.5">
                  <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    主角名
                  </span>
                  <input
                    value={metaDraft.protagonistName}
                    onChange={(e) => setMetaDraft({ ...metaDraft, protagonistName: e.target.value })}
                    className="df-input w-full px-3 py-1.5 text-xs"
                  />
                </label>
                <label className="flex flex-col gap-1.5">
                  <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    核心同伴名（可选）
                  </span>
                  <input
                    value={metaDraft.companionName || ''}
                    onChange={(e) =>
                      setMetaDraft({ ...metaDraft, companionName: e.target.value || undefined })
                    }
                    className="df-input w-full px-3 py-1.5 text-xs"
                  />
                </label>
              </div>
              <label className="block space-y-1">
                <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  世界框架与背景
                </span>
                <textarea
                  rows={4}
                  value={metaDraft.storyFramework}
                  onChange={(e) => setMetaDraft({ ...metaDraft, storyFramework: e.target.value })}
                  className="df-input w-full p-3 text-xs leading-relaxed"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  沙盒规则与红线
                </span>
                <textarea
                  rows={6}
                  value={metaDraft.sandboxRules}
                  onChange={(e) => setMetaDraft({ ...metaDraft, sandboxRules: e.target.value })}
                  className="df-input w-full p-3 text-xs leading-relaxed"
                />
              </label>
            </section>

            {/* 卡 2：主题皮肤、封面背景与术语（与书架外观弹窗同源） */}
            <section className="df-card space-y-5 p-4 sm:p-5">
              <div className="flex items-center gap-2 text-sm font-bold" style={{ color: 'var(--accent-primary)' }}>
                <Palette className="h-4 w-4" />
                <span>主题皮肤、封面背景与术语</span>
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                {Object.values(THEME_PRESETS).map((tp) => {
                  const selected = (metaDraft.uiConfig?.themePreset || 'modern_neutral') === tp.id;
                  return (
                    <button
                      key={tp.id}
                      type="button"
                      onClick={() =>
                        setMetaDraft({
                          ...metaDraft,
                          uiConfig: {
                            ...(metaDraft.uiConfig || {}),
                            themePreset: tp.id as ThemePresetId,
                            fontPreset: tp.defaultFont,
                          },
                        })
                      }
                      className="rounded-xl border p-3 text-left transition-all"
                      style={{
                        background: selected ? 'var(--accent-primary-soft)' : 'var(--bg-elevated)',
                        borderColor: selected ? 'var(--border-strong)' : 'var(--border-subtle)',
                      }}
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-semibold">{tp.name}</span>
                        <span className="flex gap-1">
                          {tp.swatches.map((hex, idx) => (
                            <span
                              key={idx}
                              className="h-2.5 w-2.5 rounded-full border border-white/20"
                              style={{ background: hex }}
                            />
                          ))}
                        </span>
                      </div>
                      <div className="mt-1 line-clamp-2 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                        {tp.description}
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="flex flex-col gap-1.5">
                  <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    默认明暗模式
                  </span>
                  <DfSelect
                    value={metaDraft.uiConfig?.defaultColorMode || 'dark'}
                    onChange={(val) =>
                      setMetaDraft({
                        ...metaDraft,
                        uiConfig: {
                          ...(metaDraft.uiConfig || {}),
                          defaultColorMode: val as UiColorMode,
                        },
                      })
                    }
                    size="sm"
                    className="w-full"
                    options={[
                      { value: 'dark', label: '暗夜深色' },
                      { value: 'light', label: '明亮浅色' },
                    ]}
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    默认阅读字体
                  </span>
                  <DfSelect
                    value={metaDraft.uiConfig?.fontPreset || 'editorial_sans'}
                    onChange={(val) =>
                      setMetaDraft({
                        ...metaDraft,
                        uiConfig: {
                          ...(metaDraft.uiConfig || {}),
                          fontPreset: val as UiFontPreset,
                        },
                      })
                    }
                    size="sm"
                    className="w-full"
                    options={[
                      { value: 'editorial_sans', label: '现代编辑混排' },
                      { value: 'classic_serif', label: '古风典籍文楷' },
                      { value: 'mono_terminal', label: '终端黑体' },
                      { value: 'fantasy_serif', label: '奇幻典藏衬线' },
                    ]}
                  />
                </div>

                <label className="flex items-end gap-2 pb-1.5">
                  <input
                    type="checkbox"
                    checked={metaDraft.uiConfig?.sidebarLayout?.showAgeClock !== false}
                    onChange={(e) =>
                      setMetaDraft({
                        ...metaDraft,
                        uiConfig: {
                          ...(metaDraft.uiConfig || {}),
                          sidebarLayout: {
                            ...(metaDraft.uiConfig?.sidebarLayout || {}),
                            showAgeClock: e.target.checked,
                          },
                        },
                      })
                    }
                  />
                  <span>右侧沙盘显示年龄标尺</span>
                </label>
              </div>

              {/* 封面、作品默认背景与分大区背景（即时上传落盘，不干扰 metaDraft 脏态） */}
              <div className="border-t pt-4" style={{ borderColor: 'var(--border-subtle)' }}>
                <WorldPackVisualAssetsSection
                  worldPackId={detail.meta.id}
                  uiConfig={detail.meta.uiConfig}
                  regions={visualRegions}
                  onSaved={async (updatedMeta) => {
                    const nextVisualPatch = {
                      coverAsset: updatedMeta.uiConfig?.coverAsset,
                      ambientAsset: updatedMeta.uiConfig?.ambientAsset,
                      regionAssets: updatedMeta.uiConfig?.regionAssets,
                    };
                    setDetail((prev) =>
                      prev && prev.meta.id === updatedMeta.id
                        ? {
                            ...prev,
                            meta: {
                              ...prev.meta,
                              uiConfig: { ...(prev.meta.uiConfig || {}), ...nextVisualPatch },
                            },
                          }
                        : prev,
                    );
                    setMetaDraft((prev) =>
                      prev
                        ? {
                            ...prev,
                            uiConfig: { ...(prev.uiConfig || {}), ...nextVisualPatch },
                          }
                        : prev,
                    );
                    await onWorldPackChanged();
                  }}
                  onError={pushError}
                  onToast={showToast}
                />
              </div>

              <div className="border-t pt-4" style={{ borderColor: 'var(--border-subtle)' }}>
                <div className="mb-2 text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>
                  作品内术语定制（留空则采用默认词：{DEFAULT_NEUTRAL_TERMINOLOGY.turnUnit} /{' '}
                  {DEFAULT_NEUTRAL_TERMINOLOGY.submitAction} / {DEFAULT_NEUTRAL_TERMINOLOGY.saveUnit}）
                </div>
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                  {(
                    [
                      ['turnUnit', '回合单位', '章 / 回'],
                      ['submitAction', '发送按钮', '发送 / 续卷'],
                      ['saveUnit', '存档称谓', '存档 / 书卷'],
                      ['newSaveAction', '新建存档', '新建存档 / 新卷'],
                      ['exportAction', '导出按钮', '导出正文 / 导出书卷'],
                      ['sandboxTitle', '沙盘标题', '实时沙盘 / 局势沙盘'],
                    ] as const
                  ).map(([key, label, placeholder]) => (
                    <label key={key} className="space-y-1">
                      <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                        {label}
                      </span>
                      <input
                        value={metaDraft.uiConfig?.terminology?.[key] || ''}
                        onChange={(e) =>
                          setMetaDraft({
                            ...metaDraft,
                            uiConfig: {
                              ...(metaDraft.uiConfig || {}),
                              terminology: {
                                ...(metaDraft.uiConfig?.terminology || {}),
                                [key]: e.target.value || undefined,
                              },
                            },
                          })
                        }
                        placeholder={placeholder}
                        className="df-input w-full px-2.5 py-1 text-xs"
                      />
                    </label>
                  ))}
                </div>
              </div>
            </section>

            {/* 卡 3：内容护栏规则（仅存在显式技能时附带只读摘要） */}
            <section className="df-card space-y-3 p-4 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-2 text-sm font-bold" style={{ color: 'var(--accent-primary)' }}>
                  <Shield className="h-4 w-4 shrink-0" />
                  <span>内容护栏规则（{metaDraft.guardrailRules.length}）</span>
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setMetaDraft({
                      ...metaDraft,
                      guardrailRules: [
                        ...metaDraft.guardrailRules,
                        {
                          key: `rule_${Date.now().toString(36)}`,
                          label: '新增护栏检测项',
                          severity: 'warn',
                          instructions: '描述需要自动检查的违禁或人物走形行为……',
                        },
                      ],
                    })
                  }
                  className="df-btn px-2.5 py-1 text-xs"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>添加护栏</span>
                </button>
              </div>
              <div className="space-y-2">
                {metaDraft.guardrailRules.length === 0 ? (
                  <div className="df-surface px-3 py-3 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    暂未配置自定义内容护栏，点击右上角「添加护栏」可设定人物走形或设定冲突自动质检规则。
                  </div>
                ) : (
                  metaDraft.guardrailRules.map((gr, idx) => (
                    <div key={gr.key} className="df-surface space-y-2 p-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          value={gr.label}
                          onChange={(e) => {
                            const list = [...metaDraft.guardrailRules];
                            list[idx] = { ...gr, label: e.target.value };
                            setMetaDraft({ ...metaDraft, guardrailRules: list });
                          }}
                          className="df-input flex-1 px-2.5 py-1 text-xs font-medium"
                        />
                        <DfSelect
                          value={gr.severity}
                          onChange={(val) => {
                            const list = [...metaDraft.guardrailRules];
                            list[idx] = { ...gr, severity: val === 'error' ? 'error' : 'warn' };
                            setMetaDraft({ ...metaDraft, guardrailRules: list });
                          }}
                          size="sm"
                          className="w-32"
                          options={[
                            { value: 'error', label: '严重拦截' },
                            { value: 'warn', label: '温和提醒' },
                          ]}
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setMetaDraft({
                              ...metaDraft,
                              guardrailRules: metaDraft.guardrailRules.filter((_, i) => i !== idx),
                            })
                          }
                          className="df-btn px-2 py-1"
                          style={{ color: 'var(--accent-danger)' }}
                          aria-label="删除护栏规则"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <textarea
                        rows={2}
                        value={gr.instructions}
                        onChange={(e) => {
                          const list = [...metaDraft.guardrailRules];
                          list[idx] = { ...gr, instructions: e.target.value };
                          setMetaDraft({ ...metaDraft, guardrailRules: list });
                        }}
                        className="df-input w-full p-2 text-xs"
                      />
                    </div>
                  ))
                )}
              </div>

              {metaDraft.explicitSkills.length > 0 && (
                <div className="border-t pt-3" style={{ borderColor: 'var(--border-subtle)' }}>
                  <div className="mb-2 text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>
                    内置显式技能摘要（只读 · {metaDraft.explicitSkills.length} 项）
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {metaDraft.explicitSkills.map((sk) => (
                      <div key={sk.id} className="df-surface px-3 py-2 text-[11px]">
                        <div className="flex items-center justify-between gap-2 font-semibold">
                          <span>{sk.label}</span>
                          <span className="font-mono text-[10px]" style={{ color: 'var(--text-muted)' }}>
                            {sk.id}
                          </span>
                        </div>
                        <div className="mt-0.5 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                          消耗 {sk.costMeterKey} {sk.cost}
                          {sk.proseMatchKeyword ? ` · 关键词「${sk.proseMatchKeyword}」` : ''}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>
          </div>
        </div>
      )}

      {/* ==================== TAB 5: 机制与扩展（4 块默认折叠手风琴卡 + 扩展微件宽抽屉） ==================== */}
      {tab === 'mechanics' && detail && metaDraft && (
        <div className="flex-1 overflow-y-auto p-3 sm:p-6">
          <div className="mx-auto max-w-5xl space-y-3.5 text-xs">
            {/* 手风琴 1：能力开关 */}
            <section className="df-card overflow-hidden">
              <button
                type="button"
                onClick={() => setMechanicsOpen((p) => ({ ...p, caps: !p.caps }))}
                aria-expanded={mechanicsOpen.caps}
                className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition-colors hover:bg-[var(--bg-elevated)]"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  {mechanicsOpen.caps ? (
                    <ChevronDown className="h-4 w-4 shrink-0" />
                  ) : (
                    <ChevronRight className="h-4 w-4 shrink-0" />
                  )}
                  <Sliders className="h-4 w-4 shrink-0" style={{ color: 'var(--accent-primary)' }} />
                  <div className="min-w-0">
                    <div className="text-sm font-bold">能力开关（已开 {enabledCapsCount}/7）</div>
                    <div className="mt-0.5 truncate text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      7 项正交能力按需组合，含三作用域数值指标、大区清单与多幕阶段名称
                    </div>
                  </div>
                </div>
                <span
                  className="df-pill h-6 shrink-0 px-2.5 font-mono text-[10.5px]"
                  style={{ background: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' }}
                >
                  {enabledCapsCount}/7
                </span>
              </button>
              {mechanicsOpen.caps && (
                <div className="border-t p-3 sm:p-4" style={{ borderColor: 'var(--border-subtle)' }}>
                  <WorldPackCapabilitiesPanel meta={metaDraft} onChange={setMetaDraft} />
                </div>
              )}
            </section>

            {/* 手风琴 2：自定义状态模块 */}
            <section className="df-card overflow-hidden">
              <button
                type="button"
                onClick={() => setMechanicsOpen((p) => ({ ...p, modules: !p.modules }))}
                aria-expanded={mechanicsOpen.modules}
                className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition-colors hover:bg-[var(--bg-elevated)]"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  {mechanicsOpen.modules ? (
                    <ChevronDown className="h-4 w-4 shrink-0" />
                  ) : (
                    <ChevronRight className="h-4 w-4 shrink-0" />
                  )}
                  <Layers className="h-4 w-4 shrink-0" style={{ color: 'var(--accent-primary)' }} />
                  <div className="min-w-0">
                    <div className="text-sm font-bold">
                      自定义状态模块（{(metaDraft.customModules || []).length} 个）
                    </div>
                    <div className="mt-0.5 truncate text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      扁平原子容器（键值表 / 指标表 / 物品清单），自动编译进主笔热区与场记结算
                    </div>
                  </div>
                </div>
                <span
                  className="df-pill h-6 shrink-0 px-2.5 font-mono text-[10.5px]"
                  style={{ background: 'var(--bg-elevated)', color: 'var(--text-secondary)' }}
                >
                  {(metaDraft.customModules || []).length} 个
                </span>
              </button>
              {mechanicsOpen.modules && (
                <div className="border-t p-3 sm:p-4" style={{ borderColor: 'var(--border-subtle)' }}>
                  <CustomModulesEditor meta={metaDraft} onChange={setMetaDraft} />
                </div>
              )}
            </section>

            {/* 手风琴 3：条件指令与多结局 */}
            <section className="df-card overflow-hidden">
              <button
                type="button"
                onClick={() => setMechanicsOpen((p) => ({ ...p, directives: !p.directives }))}
                aria-expanded={mechanicsOpen.directives}
                className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition-colors hover:bg-[var(--bg-elevated)]"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  {mechanicsOpen.directives ? (
                    <ChevronDown className="h-4 w-4 shrink-0" />
                  ) : (
                    <ChevronRight className="h-4 w-4 shrink-0" />
                  )}
                  <Flag className="h-4 w-4 shrink-0" style={{ color: 'var(--accent-primary)' }} />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold">
                        条件指令与多结局（{(metaDraft.storyDirectives || []).length} 条）
                      </span>
                      {resolvedCaps && !resolvedCaps.directives && (
                        <span
                          className="df-pill h-5 px-2 text-[10px] font-medium"
                          style={{ background: 'rgba(245, 158, 11, 0.14)', color: '#f59e0b' }}
                        >
                          指令能力未开启
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 truncate text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      声明式条件核驱动日程、阈值演出、确定性触发副作用与互斥多结局
                    </div>
                  </div>
                </div>
                <span
                  className="df-pill h-6 shrink-0 px-2.5 font-mono text-[10.5px]"
                  style={{ background: 'var(--bg-elevated)', color: 'var(--text-secondary)' }}
                >
                  {(metaDraft.storyDirectives || []).length} 条
                </span>
              </button>
              {mechanicsOpen.directives && (
                <div className="space-y-4 border-t p-3 sm:p-4" style={{ borderColor: 'var(--border-subtle)' }}>
                  {resolvedCaps && !resolvedCaps.directives && (
                    <div
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs"
                      style={{
                        borderColor: 'rgba(245, 158, 11, 0.4)',
                        background: 'rgba(245, 158, 11, 0.1)',
                        color: '#f59e0b',
                      }}
                    >
                      <span className="flex items-center gap-2">
                        <AlertTriangle className="h-4 w-4 shrink-0" />
                        <span>当前作品尚未开启「条件指令与多结局」能力开关，以下配置在运行时将处于休眠状态。</span>
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setMetaDraft({
                            ...metaDraft,
                            capabilities: { ...(metaDraft.capabilities || {}), directives: true },
                          })
                        }
                        className="df-btn-primary h-7 px-3 text-[11px]"
                      >
                        立即开启指令能力
                      </button>
                    </div>
                  )}
                  <StoryDirectivesEditor meta={metaDraft} onChange={setMetaDraft} />
                </div>
              )}
            </section>

            {/* 手风琴 4：扩展微件（卡片列表 + 宽幅抽屉工作台） */}
            <section className="df-card overflow-hidden">
              <div
                className="flex items-center justify-between gap-2 px-4 py-3.5 transition-colors hover:bg-[var(--bg-elevated)]"
              >
                <button
                  type="button"
                  onClick={() => setMechanicsOpen((p) => ({ ...p, widgets: !p.widgets }))}
                  aria-expanded={mechanicsOpen.widgets}
                  className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                >
                  {mechanicsOpen.widgets ? (
                    <ChevronDown className="h-4 w-4 shrink-0" />
                  ) : (
                    <ChevronRight className="h-4 w-4 shrink-0" />
                  )}
                  <Puzzle className="h-4 w-4 shrink-0" style={{ color: 'var(--accent-primary)' }} />
                  <div className="min-w-0">
                    <div className="text-sm font-bold">扩展微件（{uiExtensions.length} 个）</div>
                    <div className="mt-0.5 truncate text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      沙盒隔离 HTML/CSS/JS 扩展面板（沙盘页签 / 输入栏浮层 / 正文内嵌），独立保存不影响草稿
                    </div>
                  </div>
                </button>
                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setMechanicsOpen((p) => ({ ...p, widgets: true }));
                      openWidgetEditor();
                    }}
                    className="df-btn-primary h-7 px-2.5 text-[11px]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>新建微件</span>
                  </button>
                </div>
              </div>

              {mechanicsOpen.widgets && (
                <div className="space-y-3 border-t p-4" style={{ borderColor: 'var(--border-subtle)' }}>
                  {uiExtensions.length === 0 ? (
                    <div className="df-surface flex flex-col items-center gap-2 py-8 text-center text-[11.5px]" style={{ color: 'var(--text-muted)' }}>
                      <div>当前作品尚未添加扩展微件。</div>
                      <button
                        type="button"
                        onClick={() => openWidgetEditor()}
                        className="df-btn h-7 px-3 text-[11px]"
                        style={{ color: 'var(--accent-primary)' }}
                      >
                        <Plus className="h-3.5 w-3.5" />
                        <span>新建首个沙盒微件</span>
                      </button>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      {uiExtensions.map((ext) => {
                        const slotLabel =
                          ext.slot === 'sidebar_tab'
                            ? '沙盘页签'
                            : ext.slot === 'action_popover'
                              ? '输入栏浮层'
                              : `<${ext.matchTag || 'tag'}>`;
                        return (
                          <div
                            key={ext.id}
                            className="df-surface flex flex-col justify-between gap-2.5 p-3.5"
                          >
                            <div>
                              <div className="flex items-center justify-between gap-2">
                                <span className="truncate text-xs font-semibold">{ext.title}</span>
                                <span
                                  className="shrink-0 rounded px-1.5 py-0.5 font-mono text-[9.5px]"
                                  style={{
                                    background:
                                      ext.slot === 'sidebar_tab'
                                        ? 'var(--accent-primary-soft)'
                                        : 'var(--accent-secondary-soft)',
                                    color:
                                      ext.slot === 'sidebar_tab'
                                        ? 'var(--accent-primary)'
                                        : 'var(--accent-secondary)',
                                  }}
                                >
                                  {slotLabel}
                                </span>
                              </div>
                              {ext.description && (
                                <p className="mt-1 line-clamp-2 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                                  {ext.description}
                                </p>
                              )}
                            </div>
                            <div
                              className="flex items-center justify-between border-t pt-2 text-[10.5px]"
                              style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
                            >
                              <span className="font-mono">
                                {ext.id} · {ext.enabled !== false ? '已启用' : '已停用'}
                              </span>
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => openWidgetEditor(ext)}
                                  className="font-medium hover:underline"
                                  style={{ color: 'var(--accent-primary)' }}
                                >
                                  打开工作台
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleDeleteWidget(ext.id)}
                                  className="hover:underline"
                                  style={{ color: 'var(--accent-danger)' }}
                                >
                                  移除
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </section>
          </div>
        </div>
      )}

      {/* 统一 metaDraft 吸底保存条（作品配置 & 机制与扩展共用，根治 BUG-3） */}
      {(tab === 'config' || tab === 'mechanics') && metaDirty && metaDraft && detail && (
        <div
          data-testid="worldpack-meta-savebar"
          className="df-glass flex shrink-0 flex-wrap items-center justify-between gap-2 border-t px-4 py-2.5 text-xs sm:px-6"
          style={{ borderColor: 'var(--border-strong)' }}
        >
          <div className="flex items-center gap-2">
            <span className="h-2 w-2 rounded-full" style={{ background: '#f59e0b' }} />
            <span className="font-medium" style={{ color: 'var(--text-main)' }}>
              有未保存的作品配置改动（涵盖作品配置与机制开关）
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={savingMeta}
              onClick={handleDiscardMeta}
              className="df-btn h-8 px-3 text-xs"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>放弃更改</span>
            </button>
            <button
              type="button"
              disabled={savingMeta}
              onClick={() => void handleSaveMeta()}
              className="df-btn-primary h-8 px-4 text-xs"
            >
              <Save className="h-3.5 w-3.5" />
              <span>{savingMeta ? '校验并保存中…' : '校验并保存'}</span>
            </button>
          </div>
        </div>
      )}

      {/* 右侧宽幅抽屉：确定性规则试演台 */}
      {simulatorOpen &&
        detail &&
        createPortal(
          <div
            className="fixed inset-0 z-[75] flex justify-end bg-black/55 backdrop-blur-[1px]"
            onClick={() => setSimulatorOpen(false)}
          >
            <div
              className="df-popover df-fade-in flex h-full w-full flex-col overflow-hidden rounded-none border-l sm:w-[min(960px,82vw)]"
              style={{ borderColor: 'var(--border-subtle)' }}
              onClick={(e) => e.stopPropagation()}
            >
              <div
                className="flex shrink-0 items-center justify-between gap-2 border-b px-4 py-3"
                style={{ background: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
              >
                <div className="flex items-center gap-2">
                  <Eye className="h-4 w-4" style={{ color: 'var(--accent-primary)' }} />
                  <span className="text-sm font-bold">规则试演台 · {detail.meta.title}</span>
                  {metaDirty && (
                    <span
                      className="df-pill h-5 px-2 text-[10px] font-medium"
                      style={{ background: 'rgba(245, 158, 11, 0.14)', color: '#f59e0b' }}
                    >
                      含未保存草稿预览
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setSimulatorOpen(false)}
                  aria-label="关闭规则试演台"
                  className="df-btn-ghost h-8 w-8 p-0"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
                <WorldPackSimulatorPanel
                  worldPackId={detail.meta.id}
                  effectiveMeta={metaDraft ?? detail.meta}
                  metaDirty={metaDirty}
                  allRegions={allRegions}
                  saves={saves}
                  activeSaveId={activeSaveId}
                  activeWorldPackId={activeWorldPackId}
                  onError={pushError}
                />
              </div>
            </div>
          </div>,
          document.body,
        )}

      {/* 右侧宽幅抽屉：扩展微件代码与实时沙盒预览工作台 */}
      {widgetDrawerOpen &&
        detail &&
        widgetDraft &&
        createPortal(
          <div
            className="fixed inset-0 z-[76] flex justify-end bg-black/55 backdrop-blur-[1px]"
            onClick={closeWidgetDrawer}
          >
            <div
              className="df-popover df-fade-in flex h-full w-full flex-col overflow-hidden rounded-none border-l sm:w-[min(1140px,92vw)]"
              style={{ borderColor: 'var(--border-subtle)' }}
              onClick={(e) => e.stopPropagation()}
            >
              <div
                className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-4 py-3"
                style={{ background: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
              >
                <div className="flex items-center gap-2">
                  <Code2 className="h-4 w-4" style={{ color: 'var(--accent-primary)' }} />
                  <h3 className="text-sm font-bold">
                    {widgetIsNew ? '新建扩展微件' : `微件工作台 · ${widgetDraft.title}`}
                  </h3>
                  {widgetDirty && (
                    <span
                      className="df-pill h-5 px-2 text-[10px] font-medium"
                      style={{ background: 'rgba(245, 158, 11, 0.14)', color: '#f59e0b' }}
                    >
                      未保存
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  {!widgetIsNew && (
                    <button
                      type="button"
                      onClick={() => void handleDeleteWidget(widgetDraft.id)}
                      className="df-btn h-8 px-2.5 text-xs"
                      style={{ color: 'var(--accent-danger)' }}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>移除</span>
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={savingWidget}
                    onClick={() => void handleSaveWidget()}
                    className="df-btn-primary h-8 px-4 text-xs"
                  >
                    <Save className="h-3.5 w-3.5" />
                    <span>{savingWidget ? '保存中…' : '保存微件'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={closeWidgetDrawer}
                    aria-label="关闭微件工作台"
                    className="df-btn-ghost h-8 w-8 p-0"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>

              <div className="flex-1 overflow-y-auto p-4 sm:p-5">
                <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
                  {/* 左侧代码编辑 */}
                  <div className="df-card space-y-3.5 p-4 text-xs xl:col-span-7">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <label className="flex min-w-0 flex-col gap-1.5">
                        <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                          微件标题
                        </span>
                        <input
                          value={widgetDraft.title}
                          onChange={(e) => setWidgetDraft({ ...widgetDraft, title: e.target.value })}
                          className="df-input w-full px-2.5 py-1.5 text-xs"
                        />
                      </label>
                      <label className="flex min-w-0 flex-col gap-1.5">
                        <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                          唯一标识
                        </span>
                        <input
                          value={widgetDraft.id}
                          disabled={!widgetIsNew}
                          onChange={(e) => setWidgetDraft({ ...widgetDraft, id: e.target.value })}
                          className="df-input w-full px-2.5 py-1.5 font-mono text-xs disabled:opacity-60"
                        />
                      </label>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div className="flex min-w-0 flex-col gap-1.5">
                        <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                          显示位置
                        </span>
                        <DfSelect
                          value={widgetDraft.slot}
                          onChange={(val) => {
                            const nextSlot = val as UiExtensionSlot;
                            setWidgetDraft({
                              ...widgetDraft,
                              slot: nextSlot,
                              matchTag:
                                nextSlot === 'inline_widget'
                                  ? widgetDraft.matchTag || 'intel_phone'
                                  : undefined,
                              minHeight:
                                nextSlot === 'sidebar_tab'
                                  ? 420
                                  : nextSlot === 'action_popover'
                                    ? 240
                                    : 170,
                            });
                          }}
                          size="sm"
                          className="w-full"
                          options={[
                            { value: 'sidebar_tab', label: '右侧沙盘页签' },
                            { value: 'action_popover', label: '输入栏弹出浮层' },
                            { value: 'inline_widget', label: '正文内嵌卡片' },
                          ]}
                        />
                      </div>

                      {widgetDraft.slot === 'inline_widget' ? (
                        <label className="flex min-w-0 flex-col gap-1.5">
                          <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                            正文匹配标签
                          </span>
                          <input
                            value={widgetDraft.matchTag || ''}
                            onChange={(e) => setWidgetDraft({ ...widgetDraft, matchTag: e.target.value })}
                            placeholder="如 intel_phone"
                            className="df-input h-8 w-full px-2.5 font-mono text-xs"
                          />
                        </label>
                      ) : (
                        <label className="flex min-w-0 flex-col gap-1.5">
                          <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                            最小高度（像素）
                          </span>
                          <input
                            type="number"
                            min={100}
                            max={1200}
                            value={widgetDraft.minHeight ?? 420}
                            onChange={(e) =>
                              setWidgetDraft({ ...widgetDraft, minHeight: Number(e.target.value) || 200 })
                            }
                            className="df-input h-8 w-full px-2.5 text-xs"
                          />
                        </label>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3">
                      {widgetDraft.slot === 'inline_widget' && (
                        <label className="flex items-center gap-2">
                          <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                            最小高度（像素）
                          </span>
                          <input
                            type="number"
                            min={100}
                            max={1200}
                            value={widgetDraft.minHeight ?? 170}
                            onChange={(e) =>
                              setWidgetDraft({ ...widgetDraft, minHeight: Number(e.target.value) || 170 })
                            }
                            className="df-input w-24 px-2.5 py-1 text-xs"
                          />
                        </label>
                      )}
                      <label className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={widgetDraft.enabled !== false}
                          onChange={(e) => setWidgetDraft({ ...widgetDraft, enabled: e.target.checked })}
                        />
                        <span>在阅读页启用此微件</span>
                      </label>
                    </div>

                    <label className="flex flex-col gap-1.5">
                      <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                        微件说明
                      </span>
                      <input
                        value={widgetDraft.description || ''}
                        onChange={(e) => setWidgetDraft({ ...widgetDraft, description: e.target.value })}
                        className="df-input w-full px-2.5 py-1.5 text-xs"
                      />
                    </label>

                    <label className="flex flex-col gap-1.5">
                      <div className="space-y-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                        <div className="font-medium">微件代码（HTML / CSS / JS）</div>
                        <div className="font-mono text-[10px] opacity-85">
                          DreamForgeUI: getSnapshot() · onStateChange(cb) · emitStateEvents(evs) · stageTurnPayload(patch) · submitAction(intent) · fillInput(text) · triggerSkill(id, target) · closePopover()
                        </div>
                      </div>
                      <textarea
                        rows={18}
                        value={widgetDraft.htmlBundle}
                        onChange={(e) => setWidgetDraft({ ...widgetDraft, htmlBundle: e.target.value })}
                        className="df-input w-full p-3 font-mono text-[11.5px] leading-relaxed"
                        spellCheck={false}
                      />
                    </label>
                  </div>

                  {/* 右侧实时隔离预览与交互日志 */}
                  <div className="space-y-4 xl:col-span-5">
                    <div className="df-card space-y-3 p-4 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="font-bold" style={{ color: 'var(--accent-primary)' }}>
                          实时隔离预览
                        </span>
                        <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                          数据源：{selectedWpId === activeWorldPackId && liveState ? '当前存档实态' : '作品初始态'}
                        </span>
                      </div>

                      {widgetDraft.slot === 'inline_widget' && (
                        <div className="df-surface space-y-2 p-2.5 text-[11px]">
                          <div className="font-medium" style={{ color: 'var(--text-muted)' }}>
                            模拟正文标签输入：&lt;{widgetDraft.matchTag || 'intel_phone'} sender="..." channel="..."&gt;
                          </div>
                          <div className="grid grid-cols-2 gap-2">
                            <input
                              value={inlinePreviewSender}
                              onChange={(e) => setInlinePreviewSender(e.target.value)}
                              placeholder="发送方"
                              className="df-input px-2 py-1 text-[11px]"
                            />
                            <input
                              value={inlinePreviewChannel}
                              onChange={(e) => setInlinePreviewChannel(e.target.value)}
                              placeholder="频道名称"
                              className="df-input px-2 py-1 text-[11px]"
                            />
                          </div>
                          <textarea
                            rows={2}
                            value={inlinePreviewText}
                            onChange={(e) => setInlinePreviewText(e.target.value)}
                            className="df-input w-full p-2 text-[11px]"
                          />
                        </div>
                      )}

                      {previewWidgetSnapshot && previewWidgetExtension && (
                        <SandboxWidgetFrame
                          extension={previewWidgetExtension}
                          snapshot={previewWidgetSnapshot}
                          showHeader
                          onFillInput={(txt) => {
                            setWidgetPreviewLogs((prev) => [`[fillInput] ${txt}`, ...prev].slice(0, 8));
                          }}
                          onSubmitAction={(intent) => {
                            setWidgetPreviewLogs((prev) =>
                              [
                                `[submitAction] ${intent.text}${intent.stagedStateEvents?.length ? ` (+${intent.stagedStateEvents.length} events)` : ''}`,
                                ...prev,
                              ].slice(0, 8),
                            );
                            return { ok: true };
                          }}
                          onEmitStateEvents={async (events) => {
                            setWidgetPreviewLogs((prev) =>
                              [
                                `[emitStateEvents · 预览拦截] ${events.length} 条事件（仅游玩时真实写盘）`,
                                ...prev,
                              ].slice(0, 8),
                            );
                            return { ok: false, error: '百科工坊预览态禁止写入真实存档状态' };
                          }}
                          onStageTurnPayload={(extId, _title, patch) => {
                            setWidgetPreviewLogs((prev) =>
                              [`[stageTurnPayload · ${extId}] ${JSON.stringify(patch).slice(0, 90)}`, ...prev].slice(
                                0,
                                8,
                              ),
                            );
                            return { ok: true };
                          }}
                          onClosePopover={() => {
                            setWidgetPreviewLogs((prev) => ['[closePopover] 请求关闭弹出浮层', ...prev].slice(0, 8));
                          }}
                          onTriggerSkill={(skillId, target) => {
                            setWidgetPreviewLogs((prev) =>
                              [`[triggerSkill] ${skillId}${target ? ` -> ${target}` : ''}`, ...prev].slice(0, 8),
                            );
                            return { ok: true };
                          }}
                        />
                      )}

                      <div className="df-surface p-2.5 text-[10.5px]">
                        <div
                          className="mb-1.5 flex items-center justify-between font-semibold"
                          style={{ color: 'var(--accent-secondary)' }}
                        >
                          <span>交互回调日志</span>
                          {widgetPreviewLogs.length > 0 && (
                            <button
                              type="button"
                              onClick={() => setWidgetPreviewLogs([])}
                              className="text-[10px] underline"
                              style={{ color: 'var(--text-muted)' }}
                            >
                              清空
                            </button>
                          )}
                        </div>
                        {widgetPreviewLogs.length === 0 ? (
                          <div style={{ color: 'var(--text-muted)' }}>
                            点击预览微件内的交互按钮，将在此显示回调记录。
                          </div>
                        ) : (
                          <div className="space-y-1 font-mono text-[10px]">
                            {widgetPreviewLogs.map((line, idx) => (
                              <div key={idx} className="truncate">
                                {line}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>

                    <div
                      className="df-surface space-y-1 p-3 text-[10.5px] leading-relaxed"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      <div className="font-semibold" style={{ color: 'var(--accent-primary)' }}>
                        DreamForgeUI v0.8 SDK 速查
                      </div>
                      <div>
                        · <code className="font-mono">getSnapshot() / onStateChange(cb)</code>：读取世界状态、自定义模块与指令态
                      </div>
                      <div>
                        · <code className="font-mono">emitStateEvents(events)</code>：回合间读写状态与模块（走服务端强校验）
                      </div>
                      <div>
                        · <code className="font-mono">stageTurnPayload(patch)</code>：按微件分槽暂存本回上下文、徽章与状态事件
                      </div>
                      <div>
                        · <code className="font-mono">submitAction(intent)</code> /{' '}
                        <code className="font-mono">closePopover()</code>：一键直发行动或关闭浮层
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>,
          document.body,
        )}

      {/* 实时 Lint 体检报告弹窗（修正硬编码 18 项 -> 21 项） */}
      {lintPanelOpen &&
        lintReport &&
        createPortal(
          <div
            className="fixed inset-0 z-[80] flex items-center justify-center bg-black/60 p-3 sm:p-4"
            onClick={() => setLintPanelOpen(false)}
          >
            <div
              className="df-popover flex max-h-[86vh] w-full max-w-2xl flex-col overflow-hidden text-xs"
              onClick={(e) => e.stopPropagation()}
            >
              <div
                className="flex items-center justify-between gap-2 border-b px-4 py-3"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <div className="flex items-center gap-2">
                  {lintReport.ok ? (
                    <CheckCircle2 className="h-4 w-4" style={{ color: 'var(--accent-secondary)' }} />
                  ) : (
                    <AlertTriangle className="h-4 w-4" style={{ color: 'var(--accent-danger)' }} />
                  )}
                  <div>
                    <div className="text-sm font-semibold" style={{ color: 'var(--text-main)' }}>
                      WorldPack 契约体检报告 · {lintReport.title}
                    </div>
                    <div className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                      错误 {lintReport.errors.length} · 建议 {lintReport.warnings.length} · 提示{' '}
                      {lintReport.infos.length} ｜ 词条 {lintReport.stats.entities} · 模块{' '}
                      {lintReport.stats.customModules} · 指令 {lintReport.stats.storyDirectives}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setLintPanelOpen(false)}
                  aria-label="关闭体检报告"
                  className="df-btn-ghost h-7 w-7 p-0"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="flex-1 space-y-3 overflow-y-auto p-4">
                {lintReport.errors.length === 0 &&
                  lintReport.warnings.length === 0 &&
                  lintReport.infos.length === 0 && (
                    <div
                      className="rounded-xl p-4 text-center text-xs font-medium"
                      style={{ background: 'var(--accent-secondary-soft)', color: 'var(--accent-secondary)' }}
                    >
                      全部 21 项静态契约体检均已通过，0 错误、0 警告！
                    </div>
                  )}

                {lintReport.errors.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold" style={{ color: 'var(--accent-danger)' }}>
                      阻断错误（必须修正后方可保存，共 {lintReport.errors.length} 项）
                    </div>
                    {lintReport.errors.map((iss, idx) => (
                      <div
                        key={`err_${idx}`}
                        className="rounded-xl border p-2.5 text-[11px]"
                        style={{
                          borderColor: 'var(--accent-danger)',
                          background: 'var(--accent-danger-soft)',
                        }}
                      >
                        <div className="flex flex-wrap items-center gap-1.5 font-semibold" style={{ color: 'var(--accent-danger)' }}>
                          <span className="rounded px-1.5 py-0.5 font-mono text-[9.5px]" style={{ background: 'var(--bg-page)' }}>
                            {iss.code}
                          </span>
                          <span>{iss.targetLabel}</span>
                        </div>
                        <div className="mt-1" style={{ color: 'var(--text-main)' }}>
                          {iss.message}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {lintReport.warnings.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold" style={{ color: '#f59e0b' }}>
                      优化建议（不阻断保存，共 {lintReport.warnings.length} 项）
                    </div>
                    {lintReport.warnings.map((iss, idx) => (
                      <div
                        key={`warn_${idx}`}
                        className="rounded-xl border p-2.5 text-[11px]"
                        style={{
                          borderColor: 'rgba(245, 158, 11, 0.35)',
                          background: 'rgba(245, 158, 11, 0.08)',
                        }}
                      >
                        <div className="flex flex-wrap items-center gap-1.5 font-semibold" style={{ color: '#f59e0b' }}>
                          <span className="rounded px-1.5 py-0.5 font-mono text-[9.5px]" style={{ background: 'var(--bg-page)' }}>
                            {iss.code}
                          </span>
                          <span>{iss.targetLabel}</span>
                        </div>
                        <div className="mt-1" style={{ color: 'var(--text-secondary)' }}>
                          {iss.message}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {lintReport.infos.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>
                      补充提示（{lintReport.infos.length} 项）
                    </div>
                    {lintReport.infos.map((iss, idx) => (
                      <div key={`info_${idx}`} className="df-surface p-2.5 text-[11px]">
                        <div className="flex flex-wrap items-center gap-1.5 font-semibold">
                          <span className="rounded px-1.5 py-0.5 font-mono text-[9.5px]" style={{ background: 'var(--bg-panel)', color: 'var(--text-muted)' }}>
                            {iss.code}
                          </span>
                          <span>{iss.targetLabel}</span>
                        </div>
                        <div className="mt-1" style={{ color: 'var(--text-muted)' }}>
                          {iss.message}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div
                className="flex items-center justify-end gap-2 border-t px-4 py-3"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <button
                  type="button"
                  disabled={lintLoading}
                  onClick={() => void handleManualLintClick()}
                  className="df-btn h-8 px-3 text-xs"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${lintLoading ? 'animate-spin' : ''}`} />
                  <span>重新体检</span>
                </button>
                <button
                  type="button"
                  onClick={() => setLintPanelOpen(false)}
                  className="df-btn-primary h-8 px-4 text-xs"
                >
                  关闭
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </main>
  );
};
