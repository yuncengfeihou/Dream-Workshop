import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  BookMarked,
  BookOpen,
  Building2,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Code2,
  Download,
  Eye,
  GitFork,
  Layers,
  LockKeyhole,
  MapPin,
  MoreHorizontal,
  Package,
  Palette,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Scale,
  Search,
  ShieldCheck,
  Sliders,
  Sparkles,
  Trash2,
  UserRound,
  X,
  Zap,
} from 'lucide-react';
import type { ResolvedUiTheme } from '../../shared/themes.js';
import type {
  ActivationPolicy,
  CanonArcHint,
  DirectoryVisibility,
  EntityCategory,
  LiveWorldState,
  PipelineNotice,
  TextTransformRule,
  UiColorMode,
  UiExtensionSlot,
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
import type { InitialStatePatch } from '../../shared/worldpack-initial-state.js';
import type { WorldPackLintIssue, WorldPackLintReport } from '../../shared/worldpack-linter.js';
import { buildWidgetSnapshot } from '../../shared/widget-sdk.js';
import { estimateTokens, formatTokens } from '../../shared/tokens.js';
import { api, type SaveListItem, type WorldPackDetailPayload, type WorldPackListItem } from '../api.js';
import { ConditionSpecEditor } from './ConditionSpecEditor.js';
import { CsvTextInput } from './CsvTextInput.js';
import { DfSelect } from './DfSelect.js';
import { useConfirmDialog, useEscapeKey } from './DialogModal.js';
import { ProseRenderer } from './ProseRenderer.js';
import { RelationNameCombobox } from './RelationNameCombobox.js';
import { formatEventBadge } from '../domainLabels.js';
import { SandboxWidgetFrame } from './SandboxWidgetFrame.js';
import { WorldPackConfigPanel } from './WorldPackConfigPanel.js';
import { WorldPackMechanicsPanel, type MechanicsPanelKey } from './WorldPackMechanicsPanel.js';
import { WorldPackRelationGraph } from './WorldPackRelationGraph.js';
import { WorldPackSimulatorPanel } from './WorldPackSimulatorPanel.js';

export type WorldPackStudioTab = 'entities' | 'relations' | 'openings' | 'config' | 'mechanics';

interface Props {
  headerLeading?: React.ReactNode;
  activeTab?: WorldPackStudioTab;
  onTabChange?: (tab: WorldPackStudioTab) => void;
  registerDirtyCheck?: (fn: (() => string | null) | null) => void;
  isMobile?: boolean;
  onMobileSubViewChange?: (active: boolean) => void;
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
  onOpenTextRules?: () => void;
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

const POLICY_LABELS: Record<
  ActivationPolicy,
  { label: string; color: string; bg: string; description: string }
> = {
  always: {
    label: '常驻',
    color: 'var(--accent-primary)',
    bg: 'rgba(59, 130, 246, 0.14)',
    description: '每回固定发给 AI，建议只保留 3–5 条核心底卡',
  },
  auto: {
    label: '自动',
    color: 'var(--accent-primary)',
    bg: 'rgba(139, 92, 246, 0.14)',
    description: '到达指定地点或满足条件时自动触发',
  },
  semantic: {
    label: '按需',
    color: 'var(--accent-secondary)',
    bg: 'rgba(16, 185, 129, 0.14)',
    description: '剧情提到或内容相关时按需召回',
  },
};

const CATEGORY_ICONS: Record<EntityCategory, React.ComponentType<{ className?: string }>> = {
  character: UserRound,
  institution: Building2,
  scene_geo: MapPin,
  item: Package,
  event: CalendarDays,
  secret: LockKeyhole,
  rule: Scale,
  culture: BookMarked,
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

function normalizeStyleFingerprintSlice(meta: WorldPackMeta) {
  const sf = meta.styleFingerprint;
  return {
    ...sf,
    targetMinChars: sf.targetMinChars ?? null,
    targetMaxChars: sf.targetMaxChars ?? null,
  };
}

function normalizeCalendarConfigSlice(meta: WorldPackMeta) {
  const cal = meta.calendarConfig;
  const child = cal.childTracker;
  const normalizedChild =
    child && child.characterName?.trim()
      ? { characterName: child.characterName, label: child.label || '子嗣' }
      : null;
  return {
    ...cal,
    protagonistAppearance:
      cal.protagonistAppearance &&
      (cal.protagonistAppearance.note?.trim() || Number(cal.protagonistAppearance.minAge) > 0)
        ? {
            minAge: Math.max(0, Number(cal.protagonistAppearance.minAge) || 0),
            note: cal.protagonistAppearance.note?.trim() || '',
          }
        : null,
    fallbackRuleText: cal.fallbackRuleText?.trim() ? cal.fallbackRuleText : null,
    childTracker: normalizedChild,
  };
}

/**
 * Tab 4「作品配置」专属切片（含外观称谓与主题，不含 showAgeClock 与机制扩展）
 */
function normalizeTerminologySlice(term?: Record<string, string | undefined>) {
  const keys = ['turnUnit', 'submitAction', 'saveUnit', 'newSaveAction', 'exportAction', 'sandboxTitle', 'appName', 'prologueLabel', 'playLabel', 'libraryLabel', 'worldLabel', 'presetLabel', 'memoryLabel', 'inspectorLabel', 'actionPromptPrefix', 'streamingLabel', 'overviewTab', 'charactersTab', 'memoryTab', 'canonTab'] as const;
  const out: Record<string, string | null> = {};
  for (const k of keys) {
    const val = term?.[k]?.trim();
    out[k] = val ? val : null;
  }
  return out;
}

function extractConfigMetaSlice(meta: WorldPackMeta) {
  return {
    title: meta.title,
    subtitle: meta.subtitle,
    author: meta.author,
    genre: meta.genre,
    tags: meta.tags,
    protagonistName: meta.protagonistName,
    headerFormatHint: meta.headerFormatHint,
    narrativeGuidance: {
      ...meta.narrativeGuidance,
      narrativeCadence: meta.narrativeGuidance.narrativeCadence === 'novel' || meta.narrativeGuidance.narrativeCadence === 'dialogue'
        ? meta.narrativeGuidance.narrativeCadence
        : null,
      antiComplianceDefault: meta.narrativeGuidance.antiComplianceDefault?.trim()
        ? meta.narrativeGuidance.antiComplianceDefault.trim()
        : null,
    },
    styleFingerprint: normalizeStyleFingerprintSlice(meta),
    guardrailEnabled: meta.guardrailEnabled ?? meta.guardrailRules.length > 0,
    guardrailRules: meta.guardrailRules,
    uiConfig: {
      themePreset: meta.uiConfig?.themePreset,
      defaultColorMode: meta.uiConfig?.defaultColorMode,
      fontPreset: meta.uiConfig?.fontPreset,
      terminology: normalizeTerminologySlice(meta.uiConfig?.terminology as Record<string, string | undefined> | undefined),
    },
  };
}

/**
 * Tab 5「机制与扩展」专属切片（7 项能力、指标、账本、技能、大区、分幕、自定义模块、触发器、历法算岁与年龄标尺）
 */
function extractMechanicsMetaSlice(meta: WorldPackMeta) {
  return {
    capabilities: meta.capabilities,
    calendarConfig: normalizeCalendarConfigSlice(meta),
    meters: meta.meters,
    characterMetrics: meta.characterMetrics,
    factionMetrics: meta.factionMetrics,
    buckets: meta.buckets,
    explicitSkills: meta.explicitSkills,
    regions: meta.regions,
    phaseNames: meta.phaseNames,
    customModules: meta.customModules,
    storyDirectives: meta.storyDirectives,
    showAgeClock: meta.uiConfig?.sidebarLayout?.showAgeClock ?? true,
  };
}

function replaceMechanicsMetaSlice(meta: WorldPackMeta, savedMeta: WorldPackMeta): WorldPackMeta {
  const { showAgeClock, ...saved } = extractMechanicsMetaSlice(savedMeta);
  return {
    ...meta,
    ...saved,
    calendarConfig: saved.calendarConfig as unknown as WorldPackMeta['calendarConfig'],
    uiConfig: {
      ...(meta.uiConfig || {}),
      sidebarLayout: {
        ...(meta.uiConfig?.sidebarLayout || {}),
        showAgeClock,
      },
    },
  };
}

/**
 * 仅提取「作品配置」与「机制与扩展」表单所拥有的字段切片，
 * 严格隔离 uiExtensions / textRules / coverAsset / ambientAsset / regionAssets，
 * 杜绝整包覆写或局部保存反冲（根治 BUG-3 / BUG-4）。
 */
function extractMetaFormSlice(meta: WorldPackMeta): Partial<WorldPackMeta> {
  const cfg = extractConfigMetaSlice(meta);
  const mech = extractMechanicsMetaSlice(meta);
  return {
    ...cfg,
    capabilities: mech.capabilities,
    calendarConfig: mech.calendarConfig as unknown as WorldPackMeta['calendarConfig'],
    meters: mech.meters,
    characterMetrics: mech.characterMetrics,
    factionMetrics: mech.factionMetrics,
    buckets: mech.buckets,
    explicitSkills: mech.explicitSkills,
    regions: mech.regions,
    phaseNames: mech.phaseNames,
    customModules: mech.customModules,
    storyDirectives: mech.storyDirectives,
        styleFingerprint: cfg.styleFingerprint as unknown as WorldPackMeta['styleFingerprint'],
        narrativeGuidance: cfg.narrativeGuidance as unknown as WorldPackMeta['narrativeGuidance'],
    uiConfig: {
      ...cfg.uiConfig,
      sidebarLayout: {
        ...(meta.uiConfig?.sidebarLayout || {}),
        showAgeClock: meta.uiConfig?.sidebarLayout?.showAgeClock,
      },
    } as unknown as WorldPackMeta['uiConfig'],
  };
}

function buildInitialStatePatchPayload(state: LiveWorldState): InitialStatePatch {
  return {
    world: {
      ...state.world,
      region: state.world.region?.trim() ? state.world.region.trim() : null,
    },
    protagonist: {
      ...state.protagonist,
      rankTitle: state.protagonist.rankTitle?.trim() ? state.protagonist.rankTitle.trim() : null,
      health: state.protagonist.health?.trim() ? state.protagonist.health.trim() : null,
    },
    characters: state.characters,
  };
}

function replaceLiteralAll(text: string | undefined, from: string, to: string): string {
  if (!text || !from || from === to) return text || '';
  return text.split(from).join(to);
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
  onMobileSubViewChange,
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
  onOpenTextRules,
}) => {
  const { confirm, confirmDialog, confirmOpen } = useConfirmDialog();
  const [selectedWpId, setSelectedWpId] = useState<string>(
    preferredWorldPackId || activeWorldPackId || worldpacks[0]?.id || '',
  );
  const [internalTab, setInternalTab] = useState<WorldPackStudioTab>('config');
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
  const [mobileRelationView, setMobileRelationView] = useState<'index' | 'detail'>('index');
  const [mobileMechanicsView, setMobileMechanicsView] = useState<'list' | 'detail'>('list');
  const [openingNarrowPane, setOpeningNarrowPane] = useState<'edit' | 'preview'>('edit');
  const [openingLocationExpanded, setOpeningLocationExpanded] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);

  // 实体表单折叠态
  const [triggerRuleExpanded, setTriggerRuleExpanded] = useState(false);
  const [entityRelationsExpanded, setEntityRelationsExpanded] = useState(false);
  const [liveCharExpanded, setLiveCharExpanded] = useState(true);

  // 玩法机制：桌面 Master-Detail 当前面板；移动端列表 / 二级详情
  const [mechanicsActivePanel, setMechanicsActivePanel] = useState<MechanicsPanelKey>('caps');

  // 抽屉态：试演台 & 扩展微件宽幅工作台
  const [simulatorOpen, setSimulatorOpen] = useState(false);
  const [widgetDrawerOpen, setWidgetDrawerOpen] = useState(false);
  const skipMobileResetRef = useRef(false);
  const pendingExpandTriggerRef = useRef(false);

  useEffect(() => {
    setMobileEntityView('list');
    setMobileOpeningView('list');
    setMobileRelationView('index');
    setMobileMechanicsView('list');
  }, [selectedWpId]);

  useEffect(() => {
    if (skipMobileResetRef.current) {
      skipMobileResetRef.current = false;
      return;
    }
    setMobileEntityView('list');
    setMobileOpeningView('list');
    setMobileRelationView('index');
    setMobileMechanicsView('list');
  }, [tab]);

  useEffect(() => {
    if (!preferredWorldPackId) return;
    setSelectedWpId(preferredWorldPackId);
    // 仅在书架主动点名某作品时切换；后续列表刷新不得覆盖用户手动选择
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preferredWorldPackId, preferredNonce]);

  useEffect(() => {
    let active = true;
    void api
      .getSettings()
      .then((settings) => {
        if (active) setJevConfigured(Boolean(settings.models.jev?.configured));
      })
      .catch(() => {
        if (active) setJevConfigured(null);
      });
    return () => {
      active = false;
    };
  }, []);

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
        setInitialStateDraft(null);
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
  const [mvuManuallyEdited, setMvuManuallyEdited] = useState(false);
  const [savingEntity, setSavingEntity] = useState(false);

  // Relations tab state
  const [relSearch, setRelSearch] = useState('');
  const [relAutoOnly, setRelAutoOnly] = useState(false);
  const [relViewMode, setRelViewMode] = useState<'cards' | 'graph'>('cards');
  const [relFocusName, setRelFocusName] = useState<string | null>(null);
  const [relEditing, setRelEditing] = useState<WorldPackRelation | null>(null);
  const [relIsNew, setRelIsNew] = useState(false);
  const [savingRelation, setSavingRelation] = useState(false);

  // Openings tab state
  const [selectedOpeningId, setSelectedOpeningId] = useState<string | null>(null);
  const [openingDraft, setOpeningDraft] = useState<WorldPackOpening | null>(null);
  const [openingIsNew, setOpeningIsNew] = useState(false);
  const [savingOpening, setSavingOpening] = useState(false);
  const [reorderingOpening, setReorderingOpening] = useState(false);

  // Meta tab state (config + mechanics shared)
  const [metaDraft, setMetaDraft] = useState<WorldPackMeta | null>(null);
  const [savingMeta, setSavingMeta] = useState(false);
  const [initialStateDraft, setInitialStateDraft] = useState<LiveWorldState | null>(null);
  const [savingInitialState, setSavingInitialState] = useState(false);
  const [jevConfigured, setJevConfigured] = useState<boolean | null>(null);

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

  // 实体切换时重置触发规则折叠态；如命中常驻条件冲突警告则自动展开
  const hasAlwaysVolatileWarning = Boolean(
    entityDraft &&
      (entityDraft.activationPolicy === 'always' || entityDraft.constant) &&
      hasVolatileCondition(entityDraft.triggers),
  );

  useEffect(() => {
    if (pendingExpandTriggerRef.current) {
      pendingExpandTriggerRef.current = false;
      setTriggerRuleExpanded(true);
    } else {
      setTriggerRuleExpanded(false);
    }
    setEntityRelationsExpanded(false);
  }, [selectedEntityId, isNewEntity]);

  useEffect(() => {
    if (hasAlwaysVolatileWarning) {
      setTriggerRuleExpanded(true);
    }
  }, [hasAlwaysVolatileWarning]);

  useEffect(() => {
    setOpeningLocationExpanded(false);
  }, [selectedOpeningId, openingIsNew]);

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
        pushError('设定完整度检查', '执行设定完整度检查失败', err);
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
        setInitialStateDraft(structuredClone(res.initialState));
        setRelEditing(null);
        setRelIsNew(false);
        setRelFocusName(null);
        setRelViewMode('cards');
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
        pushError('创作工坊', '读取世界包失败', err);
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

  const visualRegions = useMemo(() => {
    const effectiveMeta = metaDraft || detail?.meta;
    if (!effectiveMeta || !resolveWorldCapabilities(effectiveMeta).regions) return [];
    return allRegions.filter((r) => r && r !== '通用').sort();
  }, [allRegions, metaDraft, detail?.meta]);

  const declaredRegions = useMemo(
    () => (metaDraft?.regions || detail?.meta.regions || []).map((region) => region.name).filter(Boolean),
    [metaDraft?.regions, detail?.meta.regions],
  );

  const policyCounts = useMemo(() => {
    const counts: Record<ActivationPolicy, number> = { always: 0, auto: 0, semantic: 0 };
    for (const entity of detail?.entities || []) {
      counts[entity.activationPolicy || (entity.constant ? 'always' : 'semantic')] += 1;
    }
    return counts;
  }, [detail?.entities]);

  const alwaysTokenEstimate = useMemo(() => {
    if (!detail) return 0;
    return detail.entities
      .filter((entity) => (entity.activationPolicy || (entity.constant ? 'always' : 'semantic')) === 'always')
      .reduce((total, entity) => total + estimateTokens(`${entity.card}\n${entity.content}`), 0);
  }, [detail]);

  const relationEntitySuggestions = useMemo(() => {
    if (!detail) return [];
    const set = new Set<string>();
    if (detail.meta.protagonistName?.trim()) set.add(detail.meta.protagonistName.trim());
    for (const e of detail.entities) {
      if (e.category !== 'character') continue;
      for (const n of e.mvuNames || []) {
        const clean = n.trim();
        if (clean) set.add(clean);
      }
    }
    return Array.from(set);
  }, [detail]);

  const relationEntitySuggestionSet = useMemo(() => new Set(relationEntitySuggestions), [relationEntitySuggestions]);

  const relationCharacterIndex = useMemo(() => {
    const index = new Map<string, { name: string; count: number; autoCount: number; inLibrary: boolean }>();
    for (const relation of detail?.relations || []) {
      for (const rawName of [relation.fromName, relation.toName]) {
        const name = rawName.trim();
        if (!name) continue;
        const current = index.get(name) || {
          name,
          count: 0,
          autoCount: 0,
          inLibrary: relationEntitySuggestionSet.has(name),
        };
        current.count += 1;
        if (relation.autoPull) current.autoCount += 1;
        index.set(name, current);
      }
    }
    return [...index.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'zh-CN'));
  }, [detail?.relations, relationEntitySuggestionSet]);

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
          ...(e.keywords || []),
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

  const configMetaDirty = useMemo(() => {
    if (!metaDraft || !detail) return false;
    return JSON.stringify(extractConfigMetaSlice(metaDraft)) !== JSON.stringify(extractConfigMetaSlice(detail.meta));
  }, [metaDraft, detail]);

  const mechanicsMetaDirty = useMemo(() => {
    if (!metaDraft || !detail) return false;
    return (
      JSON.stringify(extractMechanicsMetaSlice(metaDraft)) !== JSON.stringify(extractMechanicsMetaSlice(detail.meta))
    );
  }, [metaDraft, detail]);

  const metaDirty = configMetaDirty || mechanicsMetaDirty;

  const initialStateDirty = useMemo(() => {
    if (!initialStateDraft || !detail) return false;
    return JSON.stringify(initialStateDraft) !== JSON.stringify(detail.initialState);
  }, [initialStateDraft, detail]);

  const hasAnyDirtyDraft = entityDirty || openingDirty || relDirty || widgetDirty || metaDirty || initialStateDirty;
  const dirtyLabel = entityDirty
    ? '设定词条'
    : openingDirty
      ? '开场白'
      : relDirty
        ? '人物关系'
        : widgetDirty
          ? '自定义微件'
          : configMetaDirty
            ? '作品档案'
            : mechanicsMetaDirty
              ? '玩法机制'
              : initialStateDirty
                ? '开局初始状态'
                : null;
  const dirtyRef = useRef<string | null>(dirtyLabel);
  dirtyRef.current = dirtyLabel;

  useEffect(() => {
    registerDirtyCheck?.(() => dirtyRef.current);
    return () => registerDirtyCheck?.(null);
  }, [registerDirtyCheck]);

  // Escape 统一进入全局弹层栈，只关闭当前最上层
  useEscapeKey(async () => {
    if (confirmOpen) return;
    if (moreMenuOpen) {
      setMoreMenuOpen(false);
      return;
    }
    if (lintPanelOpen) {
      setLintPanelOpen(false);
      return;
    }
    if (relEditing) {
      if (relDirty) {
        const confirmed = await confirm({
          title: '放弃关系修改？',
          description: '当前关系有未保存修改，确认放弃并关闭？',
          confirmText: '放弃并关闭',
          tone: 'danger',
        });
        if (!confirmed) return;
      }
      setRelEditing(null);
      setRelIsNew(false);
      return;
    }
    if (widgetDrawerOpen) {
      if (widgetDirty) {
        const confirmed = await confirm({
          title: '放弃微件修改？',
          description: '当前微件有未保存修改，确认放弃并关闭工作台？',
          confirmText: '放弃并关闭',
          tone: 'danger',
        });
        if (!confirmed) return;
      }
      setWidgetDrawerOpen(false);
      return;
    }
    if (simulatorOpen) {
      setSimulatorOpen(false);
    }
  }, Boolean(simulatorOpen || widgetDrawerOpen || lintPanelOpen || moreMenuOpen || relEditing));

  const handleSelectWorldPack = async (nextId: string) => {
    if (nextId === selectedWpId) return;
    if (hasAnyDirtyDraft) {
      const confirmed = await confirm({
        title: '放弃作品草稿？',
        description: '当前作品有未保存的编辑草稿，确认放弃并切换作品？',
        confirmText: '放弃并切换',
        tone: 'danger',
      });
      if (!confirmed) return;
    }
    setSelectedWpId(nextId);
    onSelectedWorldPackChange?.(nextId);
  };

  const handleRefreshAll = async () => {
    if (!selectedWpId) return;
    if (hasAnyDirtyDraft) {
      const confirmed = await confirm({
        title: '放弃未保存草稿？',
        description: '当前存在未保存的编辑草稿，刷新将重新从服务端读取并丢失未保存改动，确认继续？',
        confirmText: '放弃并刷新',
        tone: 'danger',
      });
      if (!confirmed) return;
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
        triggers: entityDraft.triggers ?? null,
        physiologyAnchor: entityDraft.physiologyAnchor?.trim() ? entityDraft.physiologyAnchor.trim() : null,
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

  const handleDiscardEntity = () => {
    if (isNewEntity) {
      setEntityDraft(null);
      setIsNewEntity(false);
      setSelectedEntityId('');
      if (isMobile) setMobileEntityView('list');
      return;
    }
    const saved = detail?.entities.find((entity) => entity.id === selectedEntityId);
    if (saved) setEntityDraft(structuredClone(saved));
  };

  const handleMobileEntityBack = async () => {
    if (entityDirty) {
      const confirmed = await confirm({
        title: '放弃词条修改？',
        description: '当前词条有未保存修改，确认放弃并返回列表？',
        confirmText: '放弃并返回',
        tone: 'danger',
      });
      if (!confirmed) return;
      handleDiscardEntity();
    }
    setMobileEntityView('list');
  };

  const handleDeleteEntity = async () => {
    if (!entityDraft || !selectedWpId || isNewEntity) return;
    const confirmed = await confirm({
      title: '删除设定词条？',
      description: `确认删除词条「${entityDraft.comment}」？此操作会从作品中移除该设定。`,
      confirmText: '确认删除',
      tone: 'danger',
    });
    if (!confirmed) return;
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

  const handleJumpToEntity = async (name: string) => {
    if (!detail) return;
    const entity = detail.entities.find(
      (candidate) =>
        candidate.category === 'character' &&
        (candidate.mvuNames.includes(name) || candidate.aliases.includes(name) || candidate.comment === name),
    );
    if (!entity) {
      showToast(`「${name}」尚未建立人物词条`);
      return;
    }
    if (entityDirty) {
      const confirmed = await confirm({
        title: '放弃词条修改？',
        description: '当前词条有未保存修改，确认放弃并跳转？',
        confirmText: '放弃并跳转',
        tone: 'danger',
      });
      if (!confirmed) return;
    }
    setIsNewEntity(false);
    setSelectedEntityId(entity.id);
    setEntityDraft(structuredClone(entity));
    if (isMobile) {
      skipMobileResetRef.current = true;
      setMobileEntityView('detail');
      setMobileOpeningView('list');
      setMobileRelationView('index');
      setMobileMechanicsView('list');
    }
    setTab('entities');
  };

  const startNewRelation = (fromName = '') => {
    setRelIsNew(true);
    setRelEditing({
      id: `rel_${Date.now().toString(36)}`,
      fromName,
      toName: '',
      relationType: '搭档',
      description: '',
      minPhase: 1,
      autoPull: true,
    });
  };

  const closeRelationEditor = async () => {
    if (relDirty) {
      const confirmed = await confirm({
        title: '放弃关系修改？',
        description: '当前关系有未保存修改，确认放弃并关闭？',
        confirmText: '放弃并关闭',
        tone: 'danger',
      });
      if (!confirmed) return;
    }
    setRelEditing(null);
    setRelIsNew(false);
  };

  const handleSaveRelation = async () => {
    if (!relEditing || !selectedWpId || savingRelation) return;
    const seq = wpLoadSeqRef.current;
    const targetWpId = selectedWpId;
    setSavingRelation(true);
    try {
      const preLint = await runLintCheck(targetWpId, {
        ...(metaDirty && metaDraft ? { meta: extractMetaFormSlice(metaDraft) } : {}),
        relation: relEditing,
      });
      if (seq !== wpLoadSeqRef.current) return;
      if (preLint && !preLint.ok) {
        setLintPanelOpen(true);
        pushError(
          '保存前体检拦截',
          `发现 ${preLint.errors.length} 项契约错误，请修正后再保存`,
          preLint.errors.map((issue) => issue.message).join('；'),
        );
        return;
      }
      const res = relIsNew
        ? await api.createWorldPackRelation(targetWpId, relEditing)
        : await api.updateWorldPackRelation(targetWpId, relEditing.id, relEditing);
      if (seq !== wpLoadSeqRef.current) return;
      const savedRel = res.relation;
      setRelEditing(null);
      setRelIsNew(false);
      // 仅更新 detail.relations 切片
      setDetail((prev) => {
        if (!prev || prev.meta.id !== targetWpId) return prev;
        const exists = prev.relations.some((r) => r.id === savedRel.id);
        return {
          ...prev,
          relations: exists
            ? prev.relations.map((r) => (r.id === savedRel.id ? savedRel : r))
            : [...prev.relations, savedRel],
        };
      });
      await onWorldPackChanged();
      if (seq !== wpLoadSeqRef.current) return;
      showToast('已保存人物关系');
    } catch (err) {
      if (seq !== wpLoadSeqRef.current) return;
      pushError('创作工坊', '保存人物关系失败', err);
    } finally {
      if (seq === wpLoadSeqRef.current) setSavingRelation(false);
    }
  };

  const handleDeleteRelation = async (relId: string) => {
    if (!selectedWpId) return;
    const confirmed = await confirm({
      title: '删除人物关系？',
      description: '确认删除此条人物关系？此操作不可撤销。',
      confirmText: '确认删除',
      tone: 'danger',
    });
    if (!confirmed) return;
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
      showToast('已删除人物关系');
    } catch (err) {
      pushError('创作工坊', '删除人物关系失败', err);
    }
  };

  const handleSaveOpening = async () => {
    if (!openingDraft || !selectedWpId) return;
    const seq = wpLoadSeqRef.current;
    const targetWpId = selectedWpId;
    setSavingOpening(true);
    try {
      const openingPayload = {
        ...openingDraft,
        initialLocation: openingDraft.initialLocation?.trim() ? openingDraft.initialLocation.trim() : null,
        initialWeather: openingDraft.initialWeather?.trim() ? openingDraft.initialWeather.trim() : null,
      };
      const preLint = await runLintCheck(targetWpId, {
        ...(metaDirty && metaDraft ? { meta: extractMetaFormSlice(metaDraft) } : {}),
        opening: {
          ...openingDraft,
          initialLocation: openingPayload.initialLocation || undefined,
          initialWeather: openingPayload.initialWeather || undefined,
        },
      });
      if (seq !== wpLoadSeqRef.current) return;
      if (preLint && !preLint.ok) {
        setLintPanelOpen(true);
        pushError(
          '保存前体检拦截',
          `发现 ${preLint.errors.length} 项契约错误，请修正后再保存`,
          preLint.errors.map((issue) => issue.message).join('；'),
        );
        return;
      }
      const res = openingIsNew
        ? await api.createWorldPackOpening(targetWpId, openingPayload)
        : await api.updateWorldPackOpening(targetWpId, openingDraft.id, openingPayload);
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
      pushError('创作工坊', '保存开场白失败', err);
    } finally {
      setSavingOpening(false);
    }
  };

  const handleDiscardOpening = () => {
    if (openingIsNew) {
      setOpeningDraft(null);
      setOpeningIsNew(false);
      setSelectedOpeningId('');
      if (isMobile) setMobileOpeningView('list');
      return;
    }
    const saved = detail?.openings.find((opening) => opening.id === selectedOpeningId);
    if (saved) setOpeningDraft(structuredClone(saved));
  };

  const handleMobileOpeningBack = async () => {
    if (openingDirty) {
      const confirmed = await confirm({
        title: '放弃开场白修改？',
        description: '当前开场白有未保存修改，确认放弃并返回列表？',
        confirmText: '放弃并返回',
        tone: 'danger',
      });
      if (!confirmed) return;
      handleDiscardOpening();
    }
    setMobileOpeningView('list');
  };

  const startNewOpening = async () => {
    if (openingDirty) {
      const confirmed = await confirm({
        title: '放弃开场白修改？',
        description: '当前开场白有未保存修改，确认放弃并新建开场白？',
        confirmText: '放弃并新建',
        tone: 'danger',
      });
      if (!confirmed) return;
    }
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
  };

  const handleDeleteOpening = async (opId: string) => {
    if (!selectedWpId) return;
    const confirmed = await confirm({
      title: '删除开场白？',
      description: '确认删除此条开场白？此操作不可撤销。',
      confirmText: '确认删除',
      tone: 'danger',
    });
    if (!confirmed) return;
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

  const handleReorderOpening = async (openingId: string, direction: -1 | 1) => {
    if (!detail || !selectedWpId || reorderingOpening) return;
    const orderedIds = detail.openings.map((opening) => opening.id);
    const currentIndex = orderedIds.indexOf(openingId);
    const nextIndex = currentIndex + direction;
    if (currentIndex < 0 || nextIndex < 0 || nextIndex >= orderedIds.length) return;
    [orderedIds[currentIndex], orderedIds[nextIndex]] = [orderedIds[nextIndex], orderedIds[currentIndex]];
    setReorderingOpening(true);
    try {
      const { openings } = await api.reorderWorldPackOpenings(selectedWpId, orderedIds);
      setDetail((prev) => (prev && prev.meta.id === selectedWpId ? { ...prev, openings } : prev));
      await onWorldPackChanged();
      showToast('已调整开场白顺序');
    } catch (err) {
      pushError('创作工坊', '调整开场白顺序失败', err);
    } finally {
      setReorderingOpening(false);
    }
  };

  const handleSaveMeta = async (options?: {
    saveInitialState?: boolean;
    silent?: boolean;
  }): Promise<boolean> => {
    if (!metaDraft || !selectedWpId || !detail) return false;
    if (!metaDirty && !initialStateDirty && !options?.saveInitialState) return false;
    const nextProtName = metaDraft.protagonistName.trim();
    if (!nextProtName) {
      pushError('作品配置', '主角名不能为空', '请填写主角名后再保存');
      return false;
    }
    const seq = wpLoadSeqRef.current;
    const targetWpId = selectedWpId;
    setSavingMeta(true);
    try {
      const slicePatch = extractMetaFormSlice(metaDraft);
      slicePatch.protagonistName = nextProtName;

      const oldProtName = detail.meta.protagonistName.trim();
      const protagonistRename =
        oldProtName && oldProtName !== nextProtName ? { from: oldProtName, to: nextProtName } : null;

      const nextInitialState = initialStateDraft
        ? structuredClone(initialStateDraft)
        : structuredClone(detail.initialState);
      const shouldSaveInitialState = initialStateDirty || Boolean(options?.saveInitialState && initialStateDirty);

      // 防止取消联动同步时，随后保存的旧 initialState.protagonist.name 把刚改好的 meta.protagonistName 反向覆盖回旧名
      if (protagonistRename && shouldSaveInitialState && nextInitialState.protagonist.name === protagonistRename.from) {
        nextInitialState.protagonist.name = nextProtName;
      }

      const shouldSaveMeta = metaDirty || Boolean(protagonistRename);
      let warningCount = 0;
      let latestMeta = metaDraft;
      if (shouldSaveMeta) {
        const preLint = await runLintCheck(targetWpId, { meta: slicePatch });
        if (seq !== wpLoadSeqRef.current) return false;
        if (preLint && !preLint.ok) {
          setLintPanelOpen(true);
          pushError(
            '保存前体检拦截',
            `发现 ${preLint.errors.length} 项契约错误，请修正后再保存`,
            preLint.errors.map((issue) => issue.message).join('；'),
          );
          return false;
        }
        warningCount = preLint?.warnings.length || 0;
        const { meta: savedMeta } = await api.updateWorldPackMeta(targetWpId, slicePatch);
        if (seq !== wpLoadSeqRef.current) return false;
        latestMeta = savedMeta;
        setDetail((prev) => {
          if (!prev || prev.meta.id !== targetWpId) return prev;
          const syncedInitial =
            protagonistRename && prev.initialState.protagonist.name === protagonistRename.from
              ? {
                  ...prev.initialState,
                  protagonist: { ...prev.initialState.protagonist, name: savedMeta.protagonistName },
                }
              : prev.initialState;
          return { ...prev, meta: savedMeta, initialState: syncedInitial };
        });
        if (!shouldSaveInitialState && protagonistRename) {
          setInitialStateDraft((prev) =>
            prev && prev.protagonist.name === protagonistRename.from
              ? { ...prev, protagonist: { ...prev.protagonist, name: savedMeta.protagonistName } }
              : prev,
          );
        }
        setMetaDraft(structuredClone(savedMeta));
      }

      if (shouldSaveInitialState) {
        setSavingInitialState(true);
        const { initialState: savedInitialState, meta: syncedMeta } = await api.updateWorldPackInitialState(
          targetWpId,
          buildInitialStatePatchPayload(nextInitialState),
        );
        if (seq !== wpLoadSeqRef.current) return false;
        latestMeta = syncedMeta;
        setInitialStateDraft(structuredClone(savedInitialState));
        setDetail((prev) =>
          prev && prev.meta.id === targetWpId
            ? { ...prev, initialState: savedInitialState, meta: syncedMeta }
            : prev,
        );
        setMetaDraft(structuredClone(syncedMeta));
      }
      void latestMeta;

      await onWorldPackChanged();
      if (seq !== wpLoadSeqRef.current) return false;
      if (!options?.silent) {
        const warnSuffix = warningCount > 0 ? `（另有 ${warningCount} 条体检建议）` : '';
        const label = shouldSaveMeta && shouldSaveInitialState ? '作品配置与开局初始状态' : shouldSaveMeta ? '作品配置' : '开局初始状态';
        showToast(`已保存${label}${warnSuffix}`);
      }
      return true;
    } catch (err) {
      if (seq !== wpLoadSeqRef.current) return false;
      pushError('创作工坊', '保存工坊配置失败', err);
      return false;
    } finally {
      if (seq === wpLoadSeqRef.current) {
        setSavingMeta(false);
        setSavingInitialState(false);
      }
    }
  };

  const handleDiscardMeta = () => {
    if (!detail) return;
    setMetaDraft(structuredClone(detail.meta));
    if (initialStateDirty) setInitialStateDraft(structuredClone(detail.initialState));
    showToast('已放弃未保存的工坊配置改动');
  };

  const handleDiscardMechanics = () => {
    if (!detail) return;
    setMetaDraft((prev) => (prev ? replaceMechanicsMetaSlice(prev, detail.meta) : prev));
    showToast('已放弃未保存的玩法机制改动');
  };

  const handleMobileMechanicsBack = async () => {
    if (mechanicsMetaDirty) {
      const confirmed = await confirm({
        title: '放弃玩法机制修改？',
        description: '当前玩法机制有未保存修改，确认放弃并返回列表？',
        confirmText: '放弃并返回',
        tone: 'danger',
      });
      if (!confirmed) return;
      handleDiscardMechanics();
    }
    setMobileMechanicsView('list');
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
    if (!detail) return;
    const confirmed = await confirm({
      title: '移除扩展微件？',
      description: '确认移除此扩展微件？此操作不可撤销。',
      confirmText: '确认移除',
      tone: 'danger',
    });
    if (!confirmed) return;
    const nextList = (detail.meta.uiExtensions || []).filter((w) => w.id !== extId);
    if (selectedWidgetId === extId) {
      setWidgetDrawerOpen(false);
    }
    await persistUiExtensions(nextList, '已移除扩展微件', nextList[0]?.id || null);
  };

  const openWidgetEditor = async (ext?: WorldPackUiExtension): Promise<boolean> => {
    if (widgetDirty) {
      const confirmed = await confirm({
        title: '放弃微件修改？',
        description: '当前微件有未保存修改，确认放弃并打开其他微件？',
        confirmText: '放弃并打开',
        tone: 'danger',
      });
      if (!confirmed) return false;
    }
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
    return true;
  };

  const closeWidgetDrawer = async () => {
    if (widgetDirty) {
      const confirmed = await confirm({
        title: '放弃微件修改？',
        description: '当前微件有未保存修改，确认放弃并关闭工作台？',
        confirmText: '放弃并关闭',
        tone: 'danger',
      });
      if (!confirmed) return;
    }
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

  const focusedRelations = useMemo(() => {
    if (!relFocusName) return filteredRelations;
    return filteredRelations.filter(
      (relation) => relation.fromName === relFocusName || relation.toName === relFocusName,
    );
  }, [filteredRelations, relFocusName]);

  const selectedEntityRelations = useMemo(() => {
    if (!detail || !entityDraft || entityDraft.category !== 'character') return [];
    const names = new Set(entityDraft.mvuNames.filter(Boolean));
    return detail.relations.filter((relation) => names.has(relation.fromName) || names.has(relation.toName));
  }, [detail, entityDraft]);

  const isSimpleAlwaysEntity = Boolean(
    entityDraft &&
      entityDraft.category !== 'character' &&
      (entityDraft.activationPolicy || (entityDraft.constant ? 'always' : 'semantic')) === 'always',
  );
  const showOpeningLocation = Boolean(
    (metaDraft ? resolveWorldCapabilities(metaDraft).regions : false) || (detail?.openings.length ?? 0) >= 2,
  );

  const openingRegionMatch = useMemo(() => {
    const effectiveMeta = metaDraft || detail?.meta;
    if (!openingDraft || !effectiveMeta || !resolveWorldCapabilities(effectiveMeta).regions) return null;
    const location = openingDraft.initialLocation?.trim();
    if (!location) return null;
    const regions = effectiveMeta.regions || [];
    for (const region of regions) {
      if (location.includes(region.name) || region.aliases?.some((alias) => Boolean(alias) && location.includes(alias))) {
        return { matched: true, region: region.name };
      }
    }
    for (const region of allRegions) {
      if (region !== '通用' && location.includes(region)) return { matched: true, region };
    }
    return { matched: false, region: '' };
  }, [openingDraft, metaDraft, detail?.meta.regions, allRegions]);

  const studioTabs: Array<{
    id: WorldPackStudioTab;
    label: string;
    shortLabel: string;
    icon: React.ComponentType<{ className?: string }>;
    count?: number;
    dirty?: boolean;
  }> = [
    { id: 'config', label: '作品档案', shortLabel: '档案', icon: Palette, dirty: configMetaDirty || initialStateDirty },
    { id: 'entities', label: '设定词条', shortLabel: '词条', icon: Layers, count: detail?.entities.length, dirty: entityDirty },
    { id: 'relations', label: '人物关系', shortLabel: '关系', icon: GitFork, count: detail?.relations.length, dirty: relDirty },
    { id: 'openings', label: '开场白', shortLabel: '开场白', icon: BookOpen, count: detail?.openings.length, dirty: openingDirty },
    { id: 'mechanics', label: '玩法机制', shortLabel: '机制', icon: Sliders, dirty: mechanicsMetaDirty || widgetDirty },
  ];

  const activeTabDirtyLabel =
    tab === 'entities' && entityDirty
      ? '设定词条'
      : tab === 'openings' && openingDirty
        ? '开场白'
        : tab === 'relations' && relDirty
          ? '人物关系'
          : tab === 'config' && configMetaDirty
            ? '作品档案'
            : tab === 'config' && initialStateDirty
              ? '开局初始状态'
              : tab === 'mechanics' && mechanicsMetaDirty
                ? '玩法机制'
                : tab === 'mechanics' && widgetDirty
                  ? '自定义微件'
                  : null;

  const handleSwitchTab = async (next: WorldPackStudioTab) => {
    if (next === tab) return;
    if (activeTabDirtyLabel) {
      const confirmed = await confirm({
        title: '切换编辑页签？',
        description: `当前「${activeTabDirtyLabel}」有未保存修改，仍要切换页签吗？未保存草稿会保留。`,
        confirmText: '仍然切换',
      });
      if (!confirmed) return;
    }
    setTab(next);
  };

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

  const handleLintIssueJump = async (issue: WorldPackLintIssue) => {
    if (!detail) return;
    setLintPanelOpen(false);
    const effectiveMeta = metaDraft ?? detail.meta;

    const entityCodes = new Set([
      'EMPTY_ENTITY_TEXT',
      'DUPLICATE_CHAR_MVU_NAME',
      'UNKNOWN_REGION',
      'ALWAYS_VOLATILE_CONDITION',
      'UNREACHABLE_AUTO_ENTITY',
      'HIDDEN_SHORT_NAME_RISK',
      'NON_CHAR_MVU_NAMES',
    ]);
    const entityId = issue.targetId.split(',')[0];
    const isDraftEntity = entityDraft?.id === entityId;
    const targetEntity = isDraftEntity ? entityDraft : detail.entities.find((entity) => entity.id === entityId);
    if (targetEntity && (entityCodes.has(issue.code) || issue.code === 'DUPLICATE_ID')) {
      const expandTriggers = issue.code === 'ALWAYS_VOLATILE_CONDITION' || issue.code === 'UNREACHABLE_AUTO_ENTITY';
      if (!isDraftEntity) {
        if (entityDirty) {
          const confirmed = await confirm({
            title: '放弃词条修改？',
            description: '当前词条有未保存修改，确认放弃并定位到体检问题？',
            confirmText: '放弃并定位',
            tone: 'danger',
          });
          if (!confirmed) return;
        }
        setIsNewEntity(false);
        setSelectedEntityId(targetEntity.id);
        setEntityDraft(structuredClone(targetEntity));
      }
      if (expandTriggers) {
        pendingExpandTriggerRef.current = true;
        setTriggerRuleExpanded(true);
      }
      if (isMobile) {
        skipMobileResetRef.current = true;
        setMobileEntityView('detail');
        setMobileOpeningView('list');
        setMobileRelationView('index');
        setMobileMechanicsView('list');
      }
      setTab('entities');
      return;
    }

    if (issue.code === 'DANGLING_RELATION_NAME') {
      const relation =
        relEditing?.id === issue.targetId
          ? relEditing
          : detail.relations.find((item) => item.id === issue.targetId);
      if (relation) {
        setRelFocusName(relation.fromName);
        setRelViewMode('cards');
        if (isMobile) {
          skipMobileResetRef.current = true;
          setMobileEntityView('list');
          setMobileOpeningView('list');
          setMobileRelationView('detail');
          setMobileMechanicsView('list');
        }
        setTab('relations');
        return;
      }
    }

    if (issue.code === 'OPENING_REGION_UNMATCHED') {
      const isDraftOpening = openingDraft?.id === issue.targetId;
      const opening = isDraftOpening
        ? openingDraft
        : detail.openings.find((item) => item.id === issue.targetId);
      if (opening) {
        if (!isDraftOpening) {
          if (openingDirty) {
            const confirmed = await confirm({
              title: '放弃开场白修改？',
              description: '当前开场白有未保存修改，确认放弃并定位到体检问题？',
              confirmText: '放弃并定位',
              tone: 'danger',
            });
            if (!confirmed) return;
          }
          setOpeningIsNew(false);
          setSelectedOpeningId(opening.id);
          setOpeningDraft(structuredClone(opening));
        }
        if (isMobile) {
          skipMobileResetRef.current = true;
          setMobileEntityView('list');
          setMobileOpeningView('detail');
          setMobileRelationView('index');
          setMobileMechanicsView('list');
        }
        setTab('openings');
        return;
      }
    }

    const moduleCodes = new Set(['INVALID_MODULE_WRITE_POLICY', 'TOO_MANY_ALWAYS_ON_MODULES']);
    const directiveCodes = new Set([
      'DANGLING_MODULE_ID',
      'DANGLING_DIRECTIVE_ID',
      'INVALID_DIRECTIVE_LIFECYCLE_REF',
      'DIRECTIVE_CYCLE',
      'EFFECT_FORBIDDEN_ON_PERSISTENT',
      'EFFECT_DANGLING_REF',
      'EFFECT_CAPABILITY_DISABLED',
    ]);
    const matchModule = effectiveMeta.customModules?.some(
      (module) => module.id === issue.targetId || module.label === issue.targetId,
    );
    const matchBucket = effectiveMeta.buckets?.some(
      (bucket) => bucket.key === issue.targetId || bucket.label === issue.targetId,
    );
    const matchDirective = effectiveMeta.storyDirectives?.some(
      (directive) => directive.id === issue.targetId || directive.title === issue.targetId,
    );
    const matchMeter = [
      ...(effectiveMeta.meters || []),
      ...(effectiveMeta.characterMetrics || []),
      ...(effectiveMeta.factionMetrics || []),
    ].some((meter) => meter.key === issue.targetId || meter.label === issue.targetId);
    const focusEditor = (attribute: 'data-directive-editor-id' | 'data-module-editor-id', id: string) => {
      window.requestAnimationFrame(() => window.requestAnimationFrame(() => {
        const escaped = window.CSS?.escape ? window.CSS.escape(id) : id;
        const element = document.querySelector<HTMLElement>(`[${attribute}="${escaped}"]`);
        if (!element) return;
        const toggle = element.querySelector<HTMLButtonElement>('button[aria-expanded="false"]');
        toggle?.click();
        element.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }));
    };

    if (
      moduleCodes.has(issue.code) ||
      ((issue.code === 'DUPLICATE_ID' || issue.code === 'UNKNOWN_REGION') && (matchModule || matchBucket)) ||
      (issue.code === 'DUPLICATE_ID' && issue.targetId === '自定义模块(customModules)') ||
      (issue.code === 'DUPLICATE_ID' && issue.targetId === '账本桶(buckets)')
    ) {
      setMechanicsActivePanel('modules');
      if (isMobile) {
        skipMobileResetRef.current = true;
        setMobileEntityView('list');
        setMobileOpeningView('list');
        setMobileRelationView('index');
        setMobileMechanicsView('detail');
      }
      setTab('mechanics');
      focusEditor('data-module-editor-id', issue.targetId);
      return;
    }
    if (
      directiveCodes.has(issue.code) ||
      ((issue.code === 'DUPLICATE_ID' || issue.code === 'UNKNOWN_REGION') && matchDirective) ||
      (issue.code === 'DUPLICATE_ID' && issue.targetId === '剧情指令(storyDirectives)')
    ) {
      setMechanicsActivePanel('directives');
      if (isMobile) {
        skipMobileResetRef.current = true;
        setMobileEntityView('list');
        setMobileOpeningView('list');
        setMobileRelationView('index');
        setMobileMechanicsView('detail');
      }
      setTab('mechanics');
      focusEditor('data-directive-editor-id', issue.targetId);
      return;
    }
    if (
      issue.code === 'CAPABILITY_CONFIG_MISMATCH' ||
      issue.code === 'DANGLING_METRIC_KEY' ||
      issue.code === 'DANGLING_SCENE_ENTRY' ||
      issue.code === 'UNKNOWN_REGION' ||
      (issue.code === 'DUPLICATE_ID' && matchMeter) ||
      (issue.code === 'DUPLICATE_ID' && issue.targetId.includes('指标'))
    ) {
      setMechanicsActivePanel('caps');
      if (isMobile) {
        skipMobileResetRef.current = true;
        setMobileEntityView('list');
        setMobileOpeningView('list');
        setMobileRelationView('index');
        setMobileMechanicsView('detail');
      }
      setTab('mechanics');
      return;
    }

    showToast(`暂时无法自动定位「${issue.code}」，请按报告提示手动检查。`);
  };

  const renderLintJumpButton = (issue: WorldPackLintIssue) => (
    <button
      type="button"
      onClick={() => handleLintIssueJump(issue)}
      className="df-btn h-6 shrink-0 px-2 text-[10px]"
      style={{ color: 'var(--accent-primary)' }}
    >
      去修改 →
    </button>
  );

  const triggerRuleSummary = useMemo(() => {
    if (!entityDraft) return '';
    const pol = entityDraft.activationPolicy || (entityDraft.constant ? 'always' : 'semantic');
    const vis = entityDraft.directoryVisibility || 'auto';
    const effectiveMeta = metaDraft || detail?.meta;
    const caps = effectiveMeta ? resolveWorldCapabilities(effectiveMeta) : null;
    const parts = [POLICY_LABELS[pol].label, VISIBILITY_LABELS[vis]];
    if (caps?.regions) parts.push(entityDraft.region || '通用');
    if (caps?.storyPhases) {
      parts.push(`第${entityDraft.minPhase}${entityDraft.maxPhase ? `–${entityDraft.maxPhase}` : '+'}阶段`);
    }
    const hasCond = Boolean(
      entityDraft.triggers &&
        (Object.keys(entityDraft.triggers).some(
          (k) => k !== 'anyOf' && entityDraft.triggers?.[k as keyof typeof entityDraft.triggers] !== undefined,
        ) ||
          (entityDraft.triggers.anyOf && entityDraft.triggers.anyOf.length > 0)),
    );
    parts.push(hasCond ? '含解锁条件' : '无门槛');
    return parts.join(' · ');
  }, [entityDraft, metaDraft, detail?.meta]);

  const enabledCapsCount = metaDraft ? countEnabledCapabilities(metaDraft) : 0;
  const resolvedCaps = metaDraft ? resolveWorldCapabilities(metaDraft) : null;
  const mobileSubViewActive = isMobile && (
    (tab === 'entities' && mobileEntityView === 'detail') ||
    (tab === 'openings' && mobileOpeningView === 'detail') ||
    (tab === 'relations' && mobileRelationView === 'detail') ||
    (tab === 'mechanics' && mobileMechanicsView === 'detail') ||
    Boolean(relEditing) ||
    widgetDrawerOpen ||
    simulatorOpen
  );

  useEffect(() => {
    onMobileSubViewChange?.(mobileSubViewActive);
  }, [mobileSubViewActive, onMobileSubViewChange]);

  useEffect(() => () => onMobileSubViewChange?.(false), [onMobileSubViewChange]);

  const wpSelectorNode = (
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
          description: `${(wp.tags && wp.tags[0]) || wp.genre || '互动叙事'} · ${wp.relationCount}条关系`,
        }))}
      />
      {hasAnyDirtyDraft && (
        <span
          className="pointer-events-none absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full ring-2 ring-[var(--bg-panel)]"
          style={{ background: 'var(--log-warn)' }}
          title="当前作品存在未保存改动"
        />
      )}
    </div>
  );

  const lintButtonNode = (
    <button
      type="button"
      disabled={!selectedWpId || lintLoading}
      onClick={() => void handleManualLintClick()}
      data-testid="worldpack-lint-btn"
      className={`df-btn h-8 text-xs ${isMobile ? 'w-8 shrink-0 p-0' : 'px-2.5'}`}
      style={
        lintReport
          ? !lintReport.ok
            ? { background: 'var(--accent-danger-soft)', color: 'var(--accent-danger)' }
            : lintReport.warnings.length > 0
              ? { background: 'rgba(245, 158, 11, 0.14)', color: 'var(--log-warn)' }
              : { background: 'var(--accent-secondary-soft)', color: 'var(--accent-secondary)' }
          : undefined
      }
      title="调用 /api/worldpacks/:id/lint 实时检查 22 项契约完整性"
      aria-label="设定完整度检查"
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
  );

  const simulatorButtonNode = (
    <button
      type="button"
      disabled={!detail}
      onClick={() => setSimulatorOpen(true)}
      data-testid="worldpack-simulator-btn"
      className={`df-btn h-8 text-xs ${isMobile ? 'w-8 shrink-0 p-0' : 'px-2.5'}`}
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
  );

  const wpMoreMenuNode = (
    <div className="relative shrink-0">
      <button
        type="button"
        onClick={() => setMoreMenuOpen((v) => !v)}
        className="df-btn h-8 w-8 p-0 text-xs"
        title="更多操作"
        aria-label="更多作品操作"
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
            <button
              type="button"
              role="menuitem"
              disabled={!selectedWpId}
              onClick={() => {
                setMoreMenuOpen(false);
                if (!selectedWpId) return;
                const anchor = document.createElement('a');
                anchor.href = api.exportWorldPackJsonUrl(selectedWpId);
                anchor.download = '';
                anchor.click();
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-40"
              style={{ color: 'var(--text-main)' }}
            >
              <Download className="h-3.5 w-3.5" />
              <span>导出作品包（JSON）</span>
            </button>
          </div>
        </>
      )}
    </div>
  );

  return (
    <main className="df-canvas relative flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* 行 1：统一工坊页头（移动端对称双行，桌面端单行） */}
      {isMobile ? (
        <div
          className="df-glass shrink-0 space-y-2 border-b px-3 py-2"
          style={{ borderColor: 'var(--border-subtle)', display: mobileSubViewActive ? 'none' : undefined }}
        >
          <div className="grid grid-cols-[32px_1fr_32px] items-center gap-2">
            <div className="w-8" aria-hidden="true" />
            <div className="flex justify-center">{headerLeading}</div>
            <div className="flex justify-end">{wpMoreMenuNode}</div>
          </div>
          <div className="flex items-center gap-1.5">
            {wpSelectorNode}
            {lintButtonNode}
            {simulatorButtonNode}
          </div>
        </div>
      ) : (
        <div
          className="df-glass flex shrink-0 items-center justify-between gap-2 border-b px-4 py-2"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex min-w-0 flex-1 items-center gap-2">
            {headerLeading}
            {wpSelectorNode}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {lintButtonNode}
            {simulatorButtonNode}
            {wpMoreMenuNode}
          </div>
        </div>
      )}

      {/* 行 2：固定 5 主页签（移动端 5 列等宽对称，桌面自适应左排） */}
      <div
        role="tablist"
        aria-label="作品编辑页签"
        className="grid shrink-0 grid-cols-5 border-b px-1 sm:df-hscroll sm:flex sm:items-center sm:gap-0.5 sm:px-4"
        style={{ background: 'var(--bg-panel)', borderColor: 'var(--border-subtle)', display: mobileSubViewActive ? 'none' : undefined }}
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
              onClick={() => void handleSwitchTab(t.id)}
              className="flex h-10 min-w-0 items-center justify-center gap-1 whitespace-nowrap border-b-2 px-0.5 text-[12px] font-medium transition-colors sm:h-auto sm:shrink-0 sm:justify-start sm:gap-1.5 sm:px-3 sm:py-2 sm:text-xs"
              style={{
                borderColor: active ? 'var(--accent-primary)' : 'transparent',
                color: active ? 'var(--accent-primary)' : 'var(--text-muted)',
              }}
            >
              <Icon className="hidden h-3.5 w-3.5 sm:inline-block" />
              <span className="truncate sm:hidden">{t.shortLabel}</span>
              <span className="hidden sm:inline">{t.label}</span>
              {t.count !== undefined && (
                <span
                  className="hidden rounded-full px-1.5 py-0.5 font-mono text-[10px] sm:inline"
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
                  className="h-1.5 w-1.5 shrink-0 rounded-full"
                  style={{ background: 'var(--log-warn)' }}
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
                  onClick={async () => {
                    if (entityDirty) {
                      const confirmed = await confirm({
                        title: '放弃词条修改？',
                        description: '当前词条有未保存修改，确认放弃并新建词条？',
                        confirmText: '放弃并新建',
                        tone: 'danger',
                      });
                      if (!confirmed) return;
                    }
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
                    setMvuManuallyEdited(false);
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

              <div className="flex flex-wrap gap-1 text-[11px]">
                {[
                  { value: 'all', label: '全部', count: detail.entities.length, color: 'var(--text-secondary)', bg: 'var(--bg-elevated)' },
                  { value: 'always', count: policyCounts.always, ...POLICY_LABELS.always },
                  { value: 'auto', count: policyCounts.auto, ...POLICY_LABELS.auto },
                  { value: 'semantic', count: policyCounts.semantic, ...POLICY_LABELS.semantic },
                ].map((item) => {
                  const active = entPolicy === item.value;
                  return (
                    <button
                      key={item.value}
                      type="button"
                      onClick={() => setEntPolicy(item.value)}
                      className="flex h-7 items-center gap-1.5 rounded-full border px-2.5 font-medium transition-colors"
                      style={{
                        background: active ? item.bg : 'transparent',
                        borderColor: active ? item.color : 'var(--border-subtle)',
                        color: active ? item.color : 'var(--text-muted)',
                      }}
                      title={item.value === 'all' ? '显示全部触发方式' : POLICY_LABELS[item.value as ActivationPolicy].description}
                    >
                      {item.value === 'auto' ? (
                        <Zap className="h-3 w-3" style={{ color: item.color }} />
                      ) : item.value !== 'all' ? (
                        <span className="h-2 w-2 rounded-full" style={{ background: item.color }} />
                      ) : null}
                      <span>{item.label}</span>
                      <span className="font-mono text-[10px] opacity-80">{item.count}</span>
                    </button>
                  );
                })}
              </div>

              <div className={`grid gap-1.5 text-[11px] ${resolvedCaps?.regions ? 'grid-cols-2' : 'grid-cols-1'}`}>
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
                {resolvedCaps?.regions && (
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
                )}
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
                const CategoryIcon = CATEGORY_ICONS[e.category];
                const selected = selectedEntityId === e.id && !isNewEntity;
                const hasLive =
                  selectedWpId === activeWorldPackId &&
                  liveState &&
                  e.mvuNames.some((n) => Boolean(liveState.characters[n]));
                return (
                  <button
                    key={e.id}
                    type="button"
                    onClick={async () => {
                      if ((selectedEntityId !== e.id || isNewEntity) && entityDirty) {
                        const confirmed = await confirm({
                          title: '放弃词条修改？',
                          description: '当前词条有未保存修改，确认放弃并切换？',
                          confirmText: '放弃并切换',
                          tone: 'danger',
                        });
                        if (!confirmed) return;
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
                        className="df-badge h-4.5 shrink-0 px-1.5 text-[11px] font-medium"
                        style={{ background: polMeta.bg, color: polMeta.color }}
                      >
                        {polMeta.label}
                      </span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px]" style={{ color: 'var(--text-muted)' }}>
                      <span className="inline-flex items-center gap-1">
                        <CategoryIcon className="h-3 w-3" />
                        {CATEGORY_LABELS[e.category]}
                      </span>
                      {resolvedCaps?.regions && e.region && <span>· {e.region}</span>}
                      {resolvedCaps?.storyPhases && (
                        <span>· 第{e.minPhase}{e.maxPhase ? `–${e.maxPhase}` : '+'}阶段</span>
                      )}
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
                  ? 'fixed inset-0 z-[80] flex min-w-0 flex-1 flex-col overflow-hidden'
                  : 'hidden'
                : 'flex-1 overflow-y-auto p-6'
            }`}
            style={isMobile && mobileEntityView === 'detail' ? { background: 'var(--bg-panel)' } : undefined}
          >
            {isMobile && mobileEntityView === 'detail' && (
              <div
                className="flex h-14 shrink-0 items-center justify-between gap-2 border-b px-3 py-2"
                style={{ background: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
                data-testid="mobile-entity-editor-bar"
              >
                <button
                  type="button"
                  onClick={() => void handleMobileEntityBack()}
                  className="df-btn-ghost h-8 min-w-[64px] gap-1 px-2 text-xs"
                  style={{ color: entityDirty ? 'var(--accent-danger)' : 'var(--accent-primary)' }}
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  <span>{entityDirty ? '放弃' : '返回'}</span>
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
                      <div className={`flex-wrap items-center gap-2 ${isMobile ? 'hidden' : 'flex'}`}>
                        <h2 className="text-base font-bold">
                          {isNewEntity ? '新设定词条' : entityDraft.comment}
                        </h2>

                        {entityDirty && (
                          <span
                            className="df-pill h-5 px-2 text-[10px] font-medium"
                            style={{ background: 'rgba(245, 158, 11, 0.14)', color: 'var(--log-warn)' }}
                          >
                            未保存
                          </span>
                        )}
                      </div>
                      <div className={`${isMobile ? '' : 'mt-2'} flex flex-wrap items-center gap-2`}>
                        <div className="df-segmented text-[11px]">
                          {(['always', 'auto', 'semantic'] as ActivationPolicy[]).map((policy) => {
                            const meta = POLICY_LABELS[policy];
                            const active =
                              (entityDraft.activationPolicy || (entityDraft.constant ? 'always' : 'semantic')) ===
                              policy;
                            return (
                              <button
                                key={policy}
                                type="button"
                                onClick={() => {
                                  setEntityDraft({
                                    ...entityDraft,
                                    activationPolicy: policy,
                                    constant: policy === 'always',
                                  });
                                  if (policy === 'auto') setTriggerRuleExpanded(true);
                                }}
                                className="df-segmented-item flex h-7 items-center gap-1 px-2.5 font-medium"
                                style={{
                                  color: active ? meta.color : 'var(--text-muted)',
                                  background: active ? meta.bg : 'transparent',
                                }}
                                title={meta.description}
                              >
                                {policy === 'auto' ? (
                                  <Zap className="h-3 w-3" style={{ color: meta.color }} />
                                ) : (
                                  <span className="h-2 w-2 rounded-full" style={{ background: meta.color }} />
                                )}
                                {meta.label}
                              </button>
                            );
                          })}
                        </div>
                        {(entityDraft.activationPolicy || (entityDraft.constant ? 'always' : 'semantic')) ===
                          'always' && (
                          <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                            全包常驻 {policyCounts.always} 条 · 约 {formatTokens(alwaysTokenEstimate)} Token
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
                              已故：{matchedLiveChar.tombstone}（已移出角色与百科目录）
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
                          onChange={(event) => {
                            const comment = event.target.value;
                            setEntityDraft({
                              ...entityDraft,
                              comment,
                              ...(isNewEntity && entityDraft.category === 'character' && !mvuManuallyEdited
                                ? { mvuNames: comment.trim() ? [comment.trim()] : [] }
                                : {}),
                            });
                          }}
                          className="df-input h-8 w-full px-3 text-xs"
                        />
                      </label>
                      <div className="flex flex-col gap-1.5">
                        <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
                          分类
                        </span>
                        <DfSelect
                          value={entityDraft.category}
                          onChange={(val) => {
                            const category = val as EntityCategory;
                            setEntityDraft({
                              ...entityDraft,
                              category,
                              mvuNames:
                                category === 'character'
                                  ? entityDraft.mvuNames.length > 0
                                    ? entityDraft.mvuNames
                                    : entityDraft.comment.trim()
                                      ? [entityDraft.comment.trim()]
                                      : []
                                  : [],
                            });
                          }}
                          size="sm"
                          className="w-full"
                          options={Object.entries(CATEGORY_LABELS).map(([k, label]) => ({
                            value: k,
                            label,
                          }))}
                        />
                      </div>
                    </div>

                    {!isSimpleAlwaysEntity && (
                      <>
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
                          {entityDraft.category === 'character' && (
                            <label className="flex flex-col gap-1.5">
                              <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
                                生理体征/外观锚点（可选，防年龄漂移）
                              </span>
                              <input
                                value={entityDraft.physiologyAnchor || ''}
                                onChange={(e) => setEntityDraft({ ...entityDraft, physiologyAnchor: e.target.value })}
                                placeholder="例如：童颜幼齿，身高一米四"
                                className="df-input w-full px-3 py-1.5 text-xs"
                              />
                            </label>
                          )}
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
                      </>
                    )}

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
                        className="df-input w-full p-3 text-xs leading-relaxed"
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
                            常驻条件冲突警告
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
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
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

                          {resolvedCaps?.regions && (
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
                              {declaredRegions.length > 0 && (
                                <div className="flex flex-wrap gap-1 pt-0.5">
                                  {['通用', ...declaredRegions.filter((region) => region !== '通用')].map((region) => {
                                    const picked = (entityDraft.region || '通用') === region;
                                    return (
                                      <button
                                        key={region}
                                        type="button"
                                        onClick={() =>
                                          setEntityDraft({
                                            ...entityDraft,
                                            region: region === '通用' ? undefined : region,
                                          })
                                        }
                                        className="rounded px-1.5 py-0.5 text-[11px]"
                                        style={{
                                          background: picked ? 'var(--accent-primary-soft)' : 'var(--bg-elevated)',
                                          color: picked ? 'var(--accent-primary)' : 'var(--text-muted)',
                                        }}
                                      >
                                        {region}
                                      </button>
                                    );
                                  })}
                                </div>
                              )}
                            </label>
                          )}

                          <div className="flex flex-col gap-1.5">
                            <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
                              {resolvedCaps?.storyPhases ? '粒度与阶段范围' : '词条粒度'}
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
                                className={resolvedCaps?.storyPhases ? 'w-20 shrink-0' : 'w-full'}
                                minMenuWidth={112}
                                options={[
                                  { value: 'single', label: '单体' },
                                  { value: 'group', label: '群组' },
                                ]}
                              />
                              {resolvedCaps?.storyPhases && (
                                <>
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
                                </>
                              )}
                            </div>
                          </div>
                        </div>

                        {!isSimpleAlwaysEntity && (
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 2xl:grid-cols-4">
                          <label className="flex flex-col gap-1.5">
                            <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
                              关联角色名（逗号分隔）
                            </span>
                            <CsvTextInput
                              values={entityDraft.mvuNames}
                              onCommit={(next) => {
                                setMvuManuallyEdited(true);
                                setEntityDraft({ ...entityDraft, mvuNames: next || [] });
                              }}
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
                              补充检索关键词
                            </span>
                            <CsvTextInput
                              values={entityDraft.keywords}
                              onCommit={(next) =>
                                setEntityDraft({ ...entityDraft, keywords: next || [] })
                              }
                              placeholder="剧情可能提到但非本名的词"
                              className="df-input w-full px-3 py-1.5 text-xs"
                            />
                          </label>
                          <label className="flex flex-col gap-1.5">
                            <span
                              className="text-[11px] font-medium"
                              style={{
                                color:
                                  (entityDraft.activationPolicy || (entityDraft.constant ? 'always' : 'semantic')) ===
                                  'auto'
                                    ? 'var(--accent-primary)'
                                    : 'var(--text-muted)',
                              }}
                            >
                              关联地点（到达自动触发）
                            </span>
                            <CsvTextInput
                              values={entityDraft.attachedLocations}
                              onCommit={(next) =>
                                setEntityDraft({ ...entityDraft, attachedLocations: next || [] })
                              }
                              className="df-input w-full px-3 py-1.5 text-xs"
                              style={
                                (entityDraft.activationPolicy || (entityDraft.constant ? 'always' : 'semantic')) ===
                                'auto'
                                  ? { borderColor: 'var(--accent-primary)' }
                                  : undefined
                              }
                            />
                          </label>
                        </div>
                        )}

                        <div
                          className="space-y-2 rounded-xl transition-colors"
                          style={
                            (entityDraft.activationPolicy || (entityDraft.constant ? 'always' : 'semantic')) ===
                            'auto'
                              ? { boxShadow: '0 0 0 1px var(--accent-primary)' }
                              : undefined
                          }
                        >
                          <ConditionSpecEditor
                            key={entityDraft.id}
                            label="解锁条件（可选）"
                            description="可设置天数、阶段、大区、数值、人物状态、物品场所或前置剧情；留空表示无门槛。"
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
                                常驻词条不能挂载每回合都会变化的条件，否则会破坏缓存并被保存前体检拦截；请改为「自动」触发或清空易变条件。
                              </span>
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </section>

                  {resolvedCaps?.referenceTimeline && (
                    <section className="df-card space-y-3 p-3.5 text-xs sm:p-5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="font-bold" style={{ color: 'var(--accent-primary)' }}>
                            原著参考轨提示
                          </div>
                          <div className="mt-0.5 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                            仅在开启小说参考轨时，于对应阶段附在人物详卡尾部供主笔参考。
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setEntityDraft({
                              ...entityDraft,
                              canonArcHints: [
                                ...(entityDraft.canonArcHints || []),
                                { minPhase: entityDraft.minPhase || 1, note: '' },
                              ],
                            })
                          }
                          className="df-btn h-7 px-2.5 text-[11px]"
                        >
                          <Plus className="h-3 w-3" />
                          添加阶段备忘
                        </button>
                      </div>
                      {(entityDraft.canonArcHints || []).length === 0 ? (
                        <div className="df-surface px-3 py-2 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                          尚未添加参考轨提示；留空表示不注入额外原著备忘。
                        </div>
                      ) : (
                        <div className="space-y-2">
                          {(entityDraft.canonArcHints || []).map((hint: CanonArcHint, index: number) => (
                            <div key={index} className="flex items-start gap-2">
                              <input
                                type="number"
                                min={1}
                                value={hint.minPhase}
                                onChange={(e) => {
                                  const next = [...(entityDraft.canonArcHints || [])];
                                  next[index] = { ...hint, minPhase: Number(e.target.value) || 1 };
                                  setEntityDraft({ ...entityDraft, canonArcHints: next });
                                }}
                                className="df-input h-8 w-16 px-2 text-xs"
                                title="从第几阶段开始参考"
                              />
                              <textarea
                                rows={2}
                                value={hint.note}
                                onChange={(e) => {
                                  const next = [...(entityDraft.canonArcHints || [])];
                                  next[index] = { ...hint, note: e.target.value };
                                  setEntityDraft({ ...entityDraft, canonArcHints: next });
                                }}
                                placeholder="该阶段可参考的原著剧情、人物状态或不可提前泄露的边界…"
                                className="df-input flex-1 p-2 text-xs"
                              />
                              <button
                                type="button"
                                onClick={() =>
                                  setEntityDraft({
                                    ...entityDraft,
                                    canonArcHints: (entityDraft.canonArcHints || []).filter((_, i) => i !== index),
                                  })
                                }
                                className="df-btn-ghost h-8 w-8 shrink-0 p-0"
                                style={{ color: 'var(--accent-danger)' }}
                                aria-label="删除参考轨提示"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </section>
                  )}

                  {entityDraft.category === 'character' && (
                    <section className="df-card overflow-hidden text-xs">
                      <button
                        type="button"
                        onClick={() => setEntityRelationsExpanded((value) => !value)}
                        aria-expanded={entityRelationsExpanded}
                        className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left transition-colors hover:bg-[var(--bg-elevated)]"
                      >
                        <span className="flex items-center gap-2 font-bold">
                          {entityRelationsExpanded ? (
                            <ChevronDown className="h-4 w-4" />
                          ) : (
                            <ChevronRight className="h-4 w-4" />
                          )}
                          <GitFork className="h-4 w-4" style={{ color: 'var(--accent-primary)' }} />
                          关联关系（{selectedEntityRelations.length} 条）
                        </span>
                        <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                          与关系页双向同步
                        </span>
                      </button>
                      {entityRelationsExpanded && (
                        <div className="space-y-2 border-t p-3.5 sm:p-4" style={{ borderColor: 'var(--border-subtle)' }}>
                          {selectedEntityRelations.length === 0 ? (
                            <div className="df-surface px-3 py-2 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                              这个人物还没有关系。可在下方添加第一条关系。
                            </div>
                          ) : (
                            selectedEntityRelations.map((relation) => (
                              <button
                                key={relation.id}
                                type="button"
                                onClick={() => {
                                  setRelFocusName(entityDraft.mvuNames[0] || entityDraft.comment);
                                  if (isMobile) {
                                    skipMobileResetRef.current = true;
                                    setMobileEntityView('list');
                                    setMobileOpeningView('list');
                                    setMobileMechanicsView('list');
                                    setMobileRelationView('detail');
                                  }
                                  setTab('relations');
                                }}
                                className="df-surface flex w-full items-center justify-between gap-2 px-3 py-2 text-left"
                              >
                                <span className="flex min-w-0 flex-wrap items-center gap-1.5 font-medium">
                                  <span className="truncate">{relation.fromName}</span>
                                  <span
                                    className="rounded-full px-2 py-0.5 text-[10px]"
                                    style={{ background: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' }}
                                  >
                                    {relation.relationType}
                                  </span>
                                  <span className="truncate">{relation.toName}</span>
                                </span>
                                <span className="shrink-0 text-[10.5px]" style={{ color: 'var(--accent-primary)' }}>
                                  查看关系网 →
                                </span>
                              </button>
                            ))
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              const name = entityDraft.mvuNames[0] || entityDraft.comment;
                              setRelFocusName(name);
                              setRelIsNew(true);
                              setRelEditing({
                                id: `rel_${Date.now().toString(36)}`,
                                fromName: name,
                                toName: '',
                                relationType: '搭档',
                                description: '',
                                minPhase: 1,
                                autoPull: true,
                              });
                              if (isMobile) {
                                skipMobileResetRef.current = true;
                                setMobileEntityView('list');
                                setMobileOpeningView('list');
                                setMobileMechanicsView('list');
                                setMobileRelationView('detail');
                              }
                              setTab('relations');
                            }}
                            className="df-btn-primary h-8 px-3 text-[11px]"
                          >
                            <Plus className="h-3.5 w-3.5" />
                            为 {entityDraft.mvuNames[0] || entityDraft.comment} 添一条关系
                          </button>
                        </div>
                      )}
                    </section>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ==================== TAB: 开场白 ==================== */}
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
              onClick={() => void startNewOpening()}
              className="df-btn-primary mb-3 w-full py-2 text-xs"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>新增开场白</span>
            </button>
            <div className="flex-1 space-y-2 overflow-y-auto">
              {detail.openings.map((op, index) => {
                const active = selectedOpeningId === op.id && !openingIsNew;
                return (
                  <div
                    key={op.id}
                    className="flex items-start gap-1 rounded-xl transition-colors"
                    style={{ background: active ? 'var(--accent-primary-soft)' : 'var(--bg-elevated)' }}
                  >
                    <button
                      type="button"
                      onClick={async () => {
                        if ((selectedOpeningId !== op.id || openingIsNew) && openingDirty) {
                          const confirmed = await confirm({
                            title: '放弃开场白修改？',
                            description: '当前开场白有未保存修改，确认放弃并切换？',
                            confirmText: '放弃并切换',
                            tone: 'danger',
                          });
                          if (!confirmed) return;
                        }
                        setOpeningIsNew(false);
                        setSelectedOpeningId(op.id);
                        setOpeningDraft(structuredClone(op));
                        if (isMobile) setMobileOpeningView('detail');
                      }}
                      className="min-w-0 flex-1 p-3 text-left"
                    >
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className="truncate text-xs font-semibold"
                          style={{ color: active ? 'var(--accent-primary)' : 'var(--text-main)' }}
                        >
                          {op.title}
                        </span>
                        {index === 0 && (
                          <span
                            className="rounded px-1.5 py-0.5 text-[10.5px] font-medium"
                            style={{ background: 'var(--accent-secondary-soft)', color: 'var(--accent-secondary)' }}
                          >
                            默认开局
                          </span>
                        )}
                        {active && openingDirty && (
                          <span
                            className="h-2 w-2 shrink-0 rounded-full"
                            style={{ background: 'var(--log-warn)' }}
                            title="有未保存修改"
                          />
                        )}
                      </div>
                      <div className="mt-1 line-clamp-2 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                        {op.description || '无简介'}
                      </div>
                    </button>
                    <div className="flex shrink-0 flex-col gap-0.5 py-2 pr-1.5">
                      <button
                        type="button"
                        disabled={index === 0 || reorderingOpening}
                        onClick={() => void handleReorderOpening(op.id, -1)}
                        className="df-btn-ghost h-6 w-6 p-0 disabled:opacity-30"
                        title="上移开场白"
                        aria-label={`上移开场白 ${op.title}`}
                      >
                        <ArrowUp className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        disabled={index === detail.openings.length - 1 || reorderingOpening}
                        onClick={() => void handleReorderOpening(op.id, 1)}
                        className="df-btn-ghost h-6 w-6 p-0 disabled:opacity-30"
                        title="下移开场白"
                        aria-label={`下移开场白 ${op.title}`}
                      >
                        <ArrowDown className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div
            className={`${
              isMobile
                ? mobileOpeningView === 'detail'
                  ? 'fixed inset-0 z-[80] flex min-w-0 flex-1 flex-col overflow-hidden'
                  : 'hidden'
                : 'flex-1 overflow-y-auto p-6'
            }`}
            style={isMobile && mobileOpeningView === 'detail' ? { background: 'var(--bg-panel)' } : undefined}
          >
            {isMobile && mobileOpeningView === 'detail' && (
              <div
                className="flex h-14 shrink-0 items-center justify-between gap-2 border-b px-3 py-2"
                style={{ background: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
                data-testid="mobile-opening-editor-bar"
              >
                <button
                  type="button"
                  onClick={() => void handleMobileOpeningBack()}
                  className="df-btn-ghost h-8 min-w-[64px] gap-1 px-2 text-xs"
                  style={{ color: openingDirty ? 'var(--accent-danger)' : 'var(--accent-primary)' }}
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  <span>{openingDirty ? '放弃' : '返回'}</span>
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
              {!openingDraft ? (
                <div className="flex h-full min-h-64 flex-col items-center justify-center gap-3 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
                  <p>从左侧选择一条开场白，或创建新的开篇。</p>
                  <button type="button" onClick={() => void startNewOpening()} className="df-btn-primary px-4 py-2 text-xs">
                    <Plus className="h-3.5 w-3.5" />
                    <span>新增开场白</span>
                  </button>
                </div>
              ) : (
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
                    <div className="flex items-center gap-2">
                      {openingDirty && (
                        <span
                          className="df-pill h-5 px-2 text-[10px] font-medium"
                          style={{ background: 'rgba(245, 158, 11, 0.14)', color: 'var(--log-warn)' }}
                        >
                          未保存
                        </span>
                      )}
                      {!openingIsNew && detail.openings.length > 1 && (
                        <button
                          type="button"
                          onClick={() => void handleDeleteOpening(openingDraft.id)}
                          className="df-btn h-7 px-2.5 text-xs"
                          style={{ color: 'var(--accent-danger)' }}
                          aria-label="删除开场白"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:gap-5 lg:grid-cols-2">
                    <div
                      className={`df-card space-y-3 p-4 text-xs sm:p-5 ${
                        openingNarrowPane === 'preview' ? 'hidden lg:block' : ''
                      }`}
                    >
                      <div className={`items-center justify-between gap-2 ${isMobile ? 'hidden' : 'flex'}`}>
                        <div className="flex items-center gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="text-sm font-bold">
                              {openingIsNew ? '新建开场白' : '编辑开场白'}
                            </h3>
                            <span className="font-mono text-[10px]" style={{ color: 'var(--text-muted)' }}>
                              {openingDraft.content.length} 字
                            </span>
                          </div>
                          {openingDirty && (
                            <span
                              className="df-pill hidden h-5 px-2 text-[10px] font-medium lg:inline-flex"
                              style={{ background: 'rgba(245, 158, 11, 0.14)', color: 'var(--log-warn)' }}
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
                      {showOpeningLocation && (
                        <div className="space-y-2">
                          <button
                            type="button"
                            onClick={() => setOpeningLocationExpanded((value) => !value)}
                            aria-expanded={openingLocationExpanded}
                            className="df-btn-ghost h-7 gap-1 px-2 text-[11px]"
                            style={{ color: 'var(--accent-primary)' }}
                          >
                            {openingLocationExpanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                            覆盖开局地点（可选）
                          </button>
                          {openingLocationExpanded && (
                            <>
                              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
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
                                  placeholder="初始天气（可选，如：细雨微寒）"
                                  className="df-input px-3 py-1.5 text-xs"
                                />
                              </div>
                              {openingRegionMatch && (
                                <div
                                  className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[10.5px]"
                                  style={{
                                    background: openingRegionMatch.matched
                                      ? 'var(--accent-secondary-soft)'
                                      : 'rgba(245, 158, 11, 0.12)',
                                    color: openingRegionMatch.matched ? 'var(--accent-secondary)' : 'var(--log-warn)',
                                  }}
                                >
                                  {openingRegionMatch.matched ? (
                                    <CheckCircle2 className="h-3.5 w-3.5" />
                                  ) : (
                                    <AlertTriangle className="h-3.5 w-3.5" />
                                  )}
                                  {openingRegionMatch.matched
                                    ? `归属大区：${openingRegionMatch.region}`
                                    : '未匹配已登记大区，保存前体检可能拦截'}
                                </div>
                              )}
                            </>
                          )}
                        </div>
                      )}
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

      {/* ==================== TAB: 关系 ==================== */}
      {tab === 'relations' && detail && (
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <aside
            className={`${
              isMobile
                ? mobileRelationView === 'index'
                  ? 'flex w-full flex-1 flex-col overflow-hidden'
                  : 'hidden'
                : 'flex w-[260px] shrink-0 flex-col border-r'
            }`}
            style={{ background: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
          >
            <div className="space-y-2 border-b p-2.5" style={{ borderColor: 'var(--border-subtle)' }}>
              <div className="relative">
                <Search
                  className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2"
                  style={{ color: 'var(--text-muted)' }}
                />
                <input
                  value={relSearch}
                  onChange={(event) => setRelSearch(event.target.value)}
                  placeholder="搜索人物或关系…"
                  className="df-input h-8 w-full pl-8 pr-2.5 text-xs"
                />
              </div>
              <label className="df-surface flex h-8 cursor-pointer items-center gap-1.5 px-3 text-xs">
                <input
                  type="checkbox"
                  checked={relAutoOnly}
                  onChange={(event) => setRelAutoOnly(event.target.checked)}
                />
                <span>仅看自动拉起</span>
              </label>
              <button
                type="button"
                onClick={() => {
                  setRelFocusName(null);
                  if (isMobile) setMobileRelationView('detail');
                }}
                className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-xs font-medium"
                style={{
                  background: !relFocusName ? 'var(--accent-primary-soft)' : 'var(--bg-elevated)',
                  color: !relFocusName ? 'var(--accent-primary)' : 'var(--text-main)',
                }}
              >
                <span>全部关系</span>
                <span className="font-mono text-[10px]">{filteredRelations.length}</span>
              </button>
            </div>
            <div className="flex-1 space-y-1 overflow-y-auto p-2">
              {relationCharacterIndex
                .filter((entry) => !relAutoOnly || entry.autoCount > 0)
                .filter((entry) => !relSearch.trim() || entry.name.toLowerCase().includes(relSearch.trim().toLowerCase()))
                .map((entry) => {
                  const active = relFocusName === entry.name;
                  return (
                    <button
                      key={entry.name}
                      type="button"
                      onClick={() => {
                        setRelFocusName(entry.name);
                        if (isMobile) setMobileRelationView('detail');
                      }}
                      className="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-xs transition-colors"
                      style={{
                        background: active ? 'var(--accent-primary-soft)' : 'transparent',
                        color: active ? 'var(--accent-primary)' : 'var(--text-main)',
                      }}
                    >
                      <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                        <span className="truncate font-medium">{entry.name}</span>
                        {!entry.inLibrary && (
                          <span
                            className="rounded px-1.5 py-0.5 text-[10.5px]"
                            style={{ background: 'rgba(245, 158, 11, 0.14)', color: 'var(--log-warn)' }}
                          >
                            未入库
                          </span>
                        )}
                      </span>
                      <span className="flex shrink-0 items-center gap-1 text-[10px]" style={{ color: 'var(--text-muted)' }}>
                        {entry.autoCount > 0 && <Zap className="h-3 w-3" style={{ color: 'var(--accent-primary)' }} />}
                        {entry.count}
                      </span>
                    </button>
                  );
                })}
            </div>
          </aside>

          <section
            className={`${
              isMobile
                ? mobileRelationView === 'detail'
                  ? 'fixed inset-0 z-[80] flex min-w-0 flex-1 flex-col overflow-hidden'
                  : 'hidden'
                : 'flex-1 overflow-y-auto p-3 sm:p-6'
            }`}
            style={isMobile && mobileRelationView === 'detail' ? { background: 'var(--bg-panel)' } : undefined}
          >
            {isMobile && mobileRelationView === 'detail' && (
              <div
                className="flex h-14 shrink-0 items-center justify-between gap-2 border-b px-3 py-2"
                style={{ background: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
                data-testid="mobile-relation-detail-bar"
              >
                <button
                  type="button"
                  onClick={() => setMobileRelationView('index')}
                  className="df-btn-ghost h-8 min-w-[64px] gap-1 px-2 text-xs"
                  style={{ color: 'var(--accent-primary)' }}
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  返回
                </button>
                <span className="min-w-0 flex-1 truncate text-center text-xs font-semibold">
                  {relFocusName ? `${relFocusName} 的关系` : '全部人物关系'}
                </span>
                <span className="min-w-[64px]" />
              </div>
            )}
            <div className={isMobile ? 'flex-1 overflow-y-auto p-3' : ''}>
              <div className="mx-auto max-w-6xl space-y-4 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <div>
                    <h2 className="text-sm font-bold" style={{ color: 'var(--text-main)' }}>
                      {relFocusName ? `${relFocusName} 的关系` : '全部人物关系'}
                    </h2>
                    <p className="mt-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      关系说明会在检索时两端互认；开启自动拉起后，一方出场会带上另一方档案。
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="df-segmented text-[11px]">
                      <button
                        type="button"
                        onClick={() => setRelViewMode('cards')}
                        className="df-segmented-item h-7 px-2.5 font-medium"
                        style={{ color: relViewMode === 'cards' ? 'var(--accent-primary)' : 'var(--text-muted)' }}
                      >
                        关系卡片
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setRelViewMode('graph');
                          if (!relFocusName && relationCharacterIndex[0]) setRelFocusName(relationCharacterIndex[0].name);
                          if (isMobile) setMobileRelationView('detail');
                        }}
                        className="df-segmented-item h-7 px-2.5 font-medium"
                        style={{ color: relViewMode === 'graph' ? 'var(--accent-primary)' : 'var(--text-muted)' }}
                      >
                        关联关系图
                      </button>
                    </div>
                    {!relFocusName && (focusedRelations.length > 0 || (relViewMode === 'graph' && Boolean(relationCharacterIndex[0]))) && (
                      <button type="button" onClick={() => startNewRelation()} className="df-btn-primary h-7 px-2.5 text-[11px]">
                        <Plus className="h-3 w-3" />
                        新增关系
                      </button>
                    )}
                  </div>
                </div>

                {relFocusName && (
                  <div className="df-card flex flex-wrap items-center justify-between gap-3 p-3.5">
                    <div>
                      <div className="flex flex-wrap items-center gap-2 font-semibold">
                        <UserRound className="h-4 w-4" style={{ color: 'var(--accent-primary)' }} />
                        <span>{relFocusName}</span>
                        <span className="text-[10.5px] font-normal" style={{ color: 'var(--text-muted)' }}>
                          关联 {new Set(focusedRelations.flatMap((relation) => [relation.fromName, relation.toName]).filter((name) => name !== relFocusName)).size} 人
                          {' · '}
                          其中 {focusedRelations.filter((relation) => relation.autoPull).length} 条自动拉起
                        </span>
                      </div>
                      <div className="mt-1 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                        {detail.entities.find((entity) => entity.category === 'character' && entity.mvuNames.includes(relFocusName))?.shortHook ||
                          '该人物尚未建立词条，关系仍可正常保存和参与检索。'}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleJumpToEntity(relFocusName)}
                        className="df-btn h-7 px-2.5 text-[11px]"
                      >
                        查看人物词条
                      </button>
                      <button
                        type="button"
                        onClick={() => startNewRelation(relFocusName)}
                        className="df-btn-primary h-7 px-2.5 text-[11px]"
                      >
                        <Plus className="h-3 w-3" />
                        为 {relFocusName} 新增关系
                      </button>
                    </div>
                  </div>
                )}

                {relViewMode === 'graph' && (relFocusName || relationCharacterIndex[0]) ? (
                  <WorldPackRelationGraph
                    focusName={relFocusName || relationCharacterIndex[0].name}
                    relations={filteredRelations}
                    onFocusNameChange={(name) => {
                      setRelFocusName(name);
                      if (isMobile) setMobileRelationView('detail');
                    }}
                    onEditRelation={(relation) => {
                      setRelIsNew(false);
                      setRelEditing(structuredClone(relation));
                    }}
                    getShortHook={(name) =>
                      detail.entities.find((entity) => entity.category === 'character' && entity.mvuNames.includes(name))
                        ?.shortHook || ''
                    }
                  />
                ) : focusedRelations.length === 0 ? (
                  <div className="df-card flex flex-col items-center gap-3 px-4 py-10 text-center text-[11.5px]" style={{ color: 'var(--text-muted)' }}>
                    <p>当前筛选下没有关系，可建立第一条人物连接。</p>
                    {!relFocusName && (
                      <button type="button" onClick={() => startNewRelation()} className="df-btn-primary h-7 px-2.5 text-[11px]">
                        <Plus className="h-3 w-3" />
                        新增关系
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-2.5 xl:grid-cols-2">
                    {focusedRelations.map((relation) => (
                      <div key={relation.id} className="df-card flex flex-col justify-between gap-2.5 p-3.5 text-xs">
                        <div>
                          <div className="flex flex-wrap items-center gap-1.5 font-semibold">
                            <button type="button" onClick={() => handleJumpToEntity(relation.fromName)} className="hover:underline">
                              {relation.fromName}
                            </button>
                            <span
                              className="rounded-full px-2 py-0.5 text-[10px]"
                              style={{ background: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' }}
                            >
                              {relation.relationType}
                            </span>
                            <span style={{ color: 'var(--text-muted)' }}>→</span>
                            <button type="button" onClick={() => handleJumpToEntity(relation.toName)} className="hover:underline">
                              {relation.toName}
                            </button>
                          </div>
                          <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[10px]">
                            {relation.autoPull && (
                              <span
                                className="rounded px-1.5 py-0.5 font-medium"
                                style={{ background: 'rgba(139, 92, 246, 0.14)', color: 'var(--accent-primary)' }}
                              >
                                出场时自动拉起对方档案
                              </span>
                            )}
                            {resolvedCaps?.storyPhases && (
                              <span style={{ color: 'var(--text-muted)' }}>第 {relation.minPhase} 阶段起生效</span>
                            )}
                          </div>
                          <p className="mt-2 leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                            {relation.description || '暂无关系说明'}
                          </p>
                        </div>
                        <div className="flex justify-end gap-2 border-t pt-2" style={{ borderColor: 'var(--border-subtle)' }}>
                          <button
                            type="button"
                            onClick={() => {
                              setRelIsNew(false);
                              setRelEditing(structuredClone(relation));
                            }}
                            className="text-[11px] hover:underline"
                            style={{ color: 'var(--accent-primary)' }}
                          >
                            编辑
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteRelation(relation.id)}
                            className="text-[11px] hover:underline"
                            style={{ color: 'var(--accent-danger)' }}
                          >
                            删除
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </section>
        </div>
      )}

      {/* ==================== TAB 4: 作品配置 ==================== */}
      {tab === 'config' && detail && metaDraft && initialStateDraft && (
        <WorldPackConfigPanel
          detail={detail}
          metaDraft={metaDraft}
          onMetaChange={setMetaDraft}
          initialStateDraft={initialStateDraft}
          onInitialStateChange={setInitialStateDraft}
          initialStateDirty={initialStateDirty}
          jevConfigured={jevConfigured}
          visualRegions={visualRegions}
          onVisualAssetsSaved={async (updatedMeta) => {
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
          onOpenTextRules={onOpenTextRules}
        />
      )}

      {/* ==================== TAB 5: 机制与扩展 ==================== */}
      {tab === 'mechanics' && detail && metaDraft && (
        <WorldPackMechanicsPanel
          detail={detail}
          meta={metaDraft}
          onChange={setMetaDraft}
          enabledCapsCount={enabledCapsCount}
          activePanel={mechanicsActivePanel}
          onActivePanelChange={setMechanicsActivePanel}
          isMobile={isMobile}
          mobileView={mobileMechanicsView}
          onMobileViewChange={setMobileMechanicsView}
          dirty={mechanicsMetaDirty}
          saving={savingMeta || savingInitialState}
          onSave={() => void handleSaveMeta({ saveInitialState: initialStateDirty })}
          onDiscard={() => void handleMobileMechanicsBack()}
          onOpenWidgetEditor={async (extension) => {
            if (await openWidgetEditor(extension)) {
              setMechanicsActivePanel('widgets');
            }
          }}
          onDeleteWidget={(id) => void handleDeleteWidget(id)}
          onToast={showToast}
        />
      )}

      {!mobileSubViewActive && ((tab === 'entities' && entityDirty) || (tab === 'openings' && openingDirty)) && (
        <div
          data-testid="worldpack-draft-savebar"
          className="df-glass flex shrink-0 flex-wrap items-center justify-between gap-2 border-t px-4 py-2.5 text-xs sm:px-6"
          style={{ borderColor: 'var(--border-strong)' }}
        >
          <span className="font-medium" style={{ color: 'var(--text-main)' }}>
            {tab === 'entities' ? '设定词条' : '开场白'}有未保存修改
          </span>
          <div className="flex items-center gap-2">
            <button type="button" onClick={tab === 'entities' ? handleDiscardEntity : handleDiscardOpening} className="df-btn h-8 px-3 text-xs">
              <RotateCcw className="h-3.5 w-3.5" />
              放弃更改
            </button>
            <button type="button" onClick={() => void (tab === 'entities' ? handleSaveEntity() : handleSaveOpening())} disabled={savingEntity || savingOpening} className="df-btn-primary h-8 px-4 text-xs">
              <Save className="h-3.5 w-3.5" />
              校验并保存
            </button>
          </div>
        </div>
      )}

      {/* 统一 metaDraft 吸底保存条（作品配置 & 机制与扩展共用，根治 BUG-3） */}
      {!mobileSubViewActive && (tab === 'config' || tab === 'mechanics') && (metaDirty || initialStateDirty) && metaDraft && detail && (
        <div
          data-testid="worldpack-meta-savebar"
          className="df-glass flex shrink-0 flex-wrap items-center justify-between gap-2 border-t px-4 py-2.5 text-xs sm:px-6"
          style={{ borderColor: 'var(--border-strong)' }}
        >
          <div className="flex items-center gap-2">
            <span className="h-2 w-2 rounded-full" style={{ background: 'var(--log-warn)' }} />
            <span className="font-medium" style={{ color: 'var(--text-main)' }}>
              已修改：
              {[
                configMetaDirty ? '作品配置' : '',
                initialStateDirty ? '开局初始状态' : '',
                mechanicsMetaDirty ? '玩法与机制' : '',
              ]
                .filter(Boolean)
                .join('、')}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={savingMeta || savingInitialState}
              onClick={handleDiscardMeta}
              className="df-btn h-8 px-3 text-xs"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>放弃更改</span>
            </button>
            <button
              type="button"
              disabled={savingMeta || savingInitialState}
              onClick={() => void handleSaveMeta({ saveInitialState: initialStateDirty })}
              className="df-btn-primary h-8 px-4 text-xs"
            >
              <Save className="h-3.5 w-3.5" />
              <span>{savingMeta || savingInitialState ? '校验并保存中…' : '校验并保存'}</span>
            </button>
          </div>
        </div>
      )}

      {/* 右侧轻量抽屉：人物关系编辑 */}
      {relEditing &&
        detail &&
        createPortal(
          <div
            className="fixed inset-0 z-[90] flex justify-end bg-black/55 backdrop-blur-[1px]"
            onClick={closeRelationEditor}
          >
            <div
              className="df-popover df-fade-in flex h-full w-full flex-col overflow-hidden border-l sm:w-[min(520px,94vw)]"
              style={{ borderColor: 'var(--border-subtle)' }}
              onClick={(event) => event.stopPropagation()}
            >
              {isMobile && (
                <div
                  className="flex h-14 shrink-0 items-center justify-between gap-2 border-b px-3 py-2"
                  style={{ background: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
                  data-testid="mobile-relation-editor-bar"
                >
                  <button
                    type="button"
                    onClick={() => void closeRelationEditor()}
                    className="df-btn-ghost h-8 min-w-[64px] gap-1 px-2 text-xs"
                    style={{ color: relDirty ? 'var(--accent-danger)' : 'var(--accent-primary)' }}
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                    <span>{relDirty ? '放弃' : '返回'}</span>
                  </button>
                  <span className="min-w-0 flex-1 truncate text-center text-xs font-semibold">
                    {relIsNew ? '新建人物关系' : '编辑人物关系'}
                  </span>
                  <button
                    type="button"
                    disabled={savingRelation}
                    onClick={() => void handleSaveRelation()}
                    className="df-btn-primary h-8 min-w-[64px] px-3 text-xs disabled:opacity-45"
                  >
                    {savingRelation ? '保存中' : '保存'}
                  </button>
                </div>
              )}
              <div
                className="items-center justify-between gap-2 border-b px-4 py-3"
                style={{ background: 'var(--bg-panel)', borderColor: 'var(--border-subtle)', display: isMobile ? 'none' : 'flex' }}
              >
                <div className="flex items-center gap-2">
                  <GitFork className="h-4 w-4" style={{ color: 'var(--accent-primary)' }} />
                  <h3 className="text-sm font-bold">{relIsNew ? '新建人物关系' : '编辑人物关系'}</h3>
                  {relDirty && (
                    <span
                      className="df-pill h-5 px-2 text-[10px] font-medium"
                      style={{ background: 'rgba(245, 158, 11, 0.14)', color: 'var(--log-warn)' }}
                    >
                      未保存
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={closeRelationEditor}
                  className="df-btn-ghost h-8 w-8 p-0"
                  aria-label="关闭关系编辑器"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="flex-1 space-y-4 overflow-y-auto p-4 text-xs sm:p-5">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="flex flex-col gap-1.5">
                    <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
                      角色 A
                    </span>
                    <RelationNameCombobox
                      value={relEditing.fromName}
                      onChange={(value) => setRelEditing({ ...relEditing, fromName: value })}
                      suggestions={relationEntitySuggestions}
                      placeholder="输入或选择人物"
                    />
                  </label>
                  <label className="flex flex-col gap-1.5">
                    <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
                      角色 B
                    </span>
                    <RelationNameCombobox
                      value={relEditing.toName}
                      onChange={(value) => setRelEditing({ ...relEditing, toName: value })}
                      suggestions={relationEntitySuggestions}
                      placeholder="输入或选择人物"
                    />
                  </label>
                </div>

                <label className="flex flex-col gap-1.5">
                  <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
                    关系类型
                  </span>
                  <input
                    value={relEditing.relationType}
                    onChange={(event) => setRelEditing({ ...relEditing, relationType: event.target.value })}
                    placeholder="如：师徒、宿敌、搭档、旧友"
                    className="df-input w-full px-3 py-2 text-xs"
                  />
                </label>

                <label className="flex flex-col gap-1.5">
                  <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
                    关系说明
                  </span>
                  <textarea
                    rows={5}
                    value={relEditing.description}
                    onChange={(event) => setRelEditing({ ...relEditing, description: event.target.value })}
                    placeholder="描述两人如何相识、当前相处基调与禁区；提及一方时会把这条关系提供给 AI。"
                    className="df-input w-full p-3 text-xs leading-relaxed"
                  />
                </label>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {resolvedCaps?.storyPhases && (
                    <label className="flex flex-col gap-1.5">
                      <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
                        从第几阶段开始生效
                      </span>
                      <input
                        type="number"
                        min={1}
                        value={relEditing.minPhase}
                        onChange={(event) =>
                          setRelEditing({ ...relEditing, minPhase: Number(event.target.value) || 1 })
                        }
                        className="df-input w-full px-3 py-2 text-xs"
                      />
                    </label>
                  )}
                  <label className="flex items-start gap-2 rounded-xl border p-3" style={{ borderColor: 'var(--border-subtle)' }}>
                    <input
                      type="checkbox"
                      checked={Boolean(relEditing.autoPull)}
                      onChange={(event) => setRelEditing({ ...relEditing, autoPull: event.target.checked })}
                      className="mt-0.5"
                    />
                    <span>
                      <span className="font-medium">出场时自动拉起对方档案</span>
                      <span className="mt-0.5 block text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                        开启后，一端人物在场或高相关激活时，另一端人物档案会自动进入上下文。
                      </span>
                    </span>
                  </label>
                </div>

                <div
                  className="rounded-xl px-3 py-2.5 text-[10.5px] leading-relaxed"
                  style={{ background: 'var(--bg-elevated)', color: 'var(--text-muted)' }}
                >
                  未入库人物也会保存为关系节点，并显示浅橙色提醒；之后可在词条页补齐人物设定。
                </div>
              </div>

              {(!isMobile || !relIsNew) && (
                <div
                  className="flex flex-wrap items-center justify-between gap-2 border-t px-4 py-3"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <div>
                    {!relIsNew && (
                      <button
                        type="button"
                        disabled={savingRelation}
                        onClick={() => void handleDeleteRelation(relEditing.id)}
                        className="df-btn h-8 px-3 text-xs"
                        style={{ color: 'var(--accent-danger)' }}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        删除关系
                      </button>
                    )}
                  </div>
                  {!isMobile && (
                    <div className="flex items-center gap-2">
                      <button type="button" onClick={closeRelationEditor} className="df-btn h-8 px-3 text-xs">
                        取消
                      </button>
                      <button
                        type="button"
                        disabled={savingRelation}
                        onClick={() => void handleSaveRelation()}
                        className="df-btn-primary h-8 px-4 text-xs"
                      >
                        <Save className="h-3.5 w-3.5" />
                        {savingRelation ? '保存中…' : '保存关系'}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>,
          document.body,
        )}

      {/* 右侧宽幅抽屉：确定性规则试演台 */}
      {simulatorOpen &&
        detail &&
        createPortal(
          <div
            className="fixed inset-0 z-[85] flex justify-end bg-black/55 backdrop-blur-[1px]"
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
                      style={{ background: 'rgba(245, 158, 11, 0.14)', color: 'var(--log-warn)' }}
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
            className="fixed inset-0 z-[90] flex justify-end bg-black/55 backdrop-blur-[1px]"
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
                      style={{ background: 'rgba(245, 158, 11, 0.14)', color: 'var(--log-warn)' }}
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

      {/* 实时 Lint 体检报告弹窗（22 项契约检查） */}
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
                      设定完整度检查报告 · {lintReport.title}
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
                      全部 22 项静态设定完整度检查均已通过，0 错误、0 警告！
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
                          <span className="rounded px-1.5 py-0.5 font-mono text-[11px]" style={{ background: 'var(--bg-page)' }}>
                            {iss.code}
                          </span>
                          <span>{iss.targetLabel}</span>
                          {renderLintJumpButton(iss)}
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
                    <div className="text-[11px] font-semibold" style={{ color: 'var(--log-warn)' }}>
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
                        <div className="flex flex-wrap items-center gap-1.5 font-semibold" style={{ color: 'var(--log-warn)' }}>
                          <span className="rounded px-1.5 py-0.5 font-mono text-[11px]" style={{ background: 'var(--bg-page)' }}>
                            {iss.code}
                          </span>
                          <span>{iss.targetLabel}</span>
                          {renderLintJumpButton(iss)}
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
                          <span className="rounded px-1.5 py-0.5 font-mono text-[11px]" style={{ background: 'var(--bg-panel)', color: 'var(--text-muted)' }}>
                            {iss.code}
                          </span>
                          <span>{iss.targetLabel}</span>
                          {renderLintJumpButton(iss)}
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
      {confirmDialog}
    </main>
  );
};
