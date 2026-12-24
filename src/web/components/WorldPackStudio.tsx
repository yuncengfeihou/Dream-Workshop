import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Code2,
  Download,
  Eye,
  GitFork,
  Layers,
  MoreHorizontal,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  Sliders,
  Trash2,
  User,
  X,
} from 'lucide-react';
import type { ResolvedUiTheme } from '../../shared/themes.js';
import type {
  ActivationPolicy,
  LiveWorldState,
  PipelineNotice,
  PresetDocument,
  TextTransformRule,
  UiColorMode,
  UiExtensionSlot,
  WorldPackEntity,
  WorldPackMeta,
  WorldPackOpening,
  WorldPackRelation,
  WorldPackUiExtension,
} from '../../shared/types.js';
import { DEFAULT_GLOBAL_TEXT_RULES } from '../../shared/text-rules.js';
import {
  hasVolatileCondition,
  matchesTombstone,
  resolveWorldCapabilities,
} from '../../shared/world-capabilities.js';
import {
  WORLDPACK_LINT_RULE_COUNT,
  type WorldPackLintIssue,
  type WorldPackLintReport,
} from '../../shared/worldpack-linter.js';
import { buildWidgetSnapshot } from '../../shared/widget-sdk.js';
import { scanProtagonistRenameReferences } from '../../shared/protagonist-rename.js';
import { estimateTokens } from '../../shared/tokens.js';
import { api, ApiHttpError, type SaveListItem, type WorldPackDetailPayload, type WorldPackListItem } from '../api.js';
import { DfSelect } from './DfSelect.js';
import { DialogModal, useConfirmDialog, useEscapeKey } from './DialogModal.js';
import {
  formatEventBadge,
  formatLintIssueCode,
  formatLintIssueForUi,
  formatLintIssueMessage,
  UI_DOMAIN_TERMS,
} from '../domainLabels.js';
import { SandboxWidgetFrame } from './SandboxWidgetFrame.js';
import { WorldPackConfigPanel } from './WorldPackConfigPanel.js';
import { WorldPackMechanicsPanel, type MechanicsPanelKey } from './WorldPackMechanicsPanel.js';
import { WorldPackOpeningDrawer } from './WorldPackOpeningDrawer.js';
import {
  WorldPackOpeningPanel,
  type CloneScenarioPayload,
  type NewScenarioPayload,
  type ScenarioDraft,
} from './WorldPackOpeningPanel.js';
import { WorldPackSimulatorPanel } from './WorldPackSimulatorPanel.js';
import { WorldPackEntitiesTab } from './WorldPackEntitiesTab.js';
import { WorldPackEntityDetails } from './WorldPackEntityDetails.js';
import { WorldPackRelationsTab } from './WorldPackRelationsTab.js';
import { WorldPackRelationDrawer } from './WorldPackRelationDrawer.js';
import { POLICY_LABELS, VISIBILITY_LABELS } from './worldpack-studio-constants.js';
import type { StudioJumpRequest } from './StudioWorkspace.js';
import {
  extractConfigMetaSlice,
  extractMechanicsMetaSlice,
  extractMetaFormSlice,
  extractOpeningMetaSlice,
  replaceConfigMetaSlice,
  replaceMechanicsMetaSlice,
  replaceOpeningMetaSlice,
  resolveQuickEntityCard,
  resolveVerifiedWorldPackId,
  syncInitialStateProtagonist,
  validateQuickEntityDraft,
  type EntityFieldErrorKey,
  type EntityFieldErrors,
} from './worldpack-studio-slices.js';

export {
  extractConfigMetaSlice,
  extractMechanicsMetaSlice,
  extractOpeningMetaSlice,
  replaceMechanicsMetaSlice,
  replaceConfigMetaSlice,
  replaceOpeningMetaSlice,
  extractMetaFormSlice,
  validateQuickEntityDraft,
  resolveQuickEntityCard,
  resolveVerifiedWorldPackId,
} from './worldpack-studio-slices.js';

export type WorldPackStudioTab = 'config' | 'opening' | 'entities' | 'relations' | 'mechanics';

export interface WorldPackJumpIntent {
  worldPackId?: string;
  worldTab?: WorldPackStudioTab;
  entityId?: string;
  openingId?: string;
  mechanicsSub?: MechanicsPanelKey;
  configExpand?: 'appearance';
  nonce: number;
}

interface Props {
  headerLeading?: React.ReactNode;
  headerTrailing?: React.ReactNode;
  activeTab?: WorldPackStudioTab;
  onTabChange?: (tab: WorldPackStudioTab) => void;
  registerDirtyCheck?: (fn: (() => string | null) | null) => void;
  registerJumpGuard?: (fn: ((req: StudioJumpRequest) => Promise<boolean>) | null) => void;
  isMobile?: boolean;
  onMobileSubViewChange?: (active: boolean) => void;
  worldpacks: WorldPackListItem[];
  saves?: SaveListItem[];
  presets?: PresetDocument[];
  defaultGeneralPresetId?: string | null;
  preferredWorldPackId?: string | null;
  preferredNonce?: number;
  jumpIntent?: WorldPackJumpIntent | null;
  onSelectedWorldPackChange?: (worldPackId: string) => void;
  activeWorldPackId?: string;
  activeSaveId?: string;
  liveState?: LiveWorldState;
  resolvedTheme: ResolvedUiTheme;
  colorMode: UiColorMode;
  globalTextRules?: TextTransformRule[];
  onWorldPackChanged: () => Promise<void>;
  onPresetsRefresh?: () => Promise<void>;
  onEditPreset?: (presetId: string) => void;
  onNotice?: (notice: PipelineNotice) => void;
  onToast?: (msg: string) => void;
  onOpenTextRules?: () => void;
}

function createFreshWidget(): WorldPackUiExtension {
  return {
    id: `widget_${Date.now().toString(36)}`,
    slot: 'sidebar_tab',
    title: '新建作品微件',
    enabled: true,
    description: '使用内置扩展接口与主引擎交互的专属面板',
    minHeight: 360,
    htmlBundle: `<div style="padding:14px;font-family:var(--font-sans);">
  <h3 style="margin:0 0 8px;color:var(--accent-primary);">作品微件</h3>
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
  headerTrailing,
  activeTab,
  onTabChange,
  registerDirtyCheck,
  registerJumpGuard,
  isMobile = false,
  onMobileSubViewChange,
  worldpacks,
  saves = [],
  presets = [],
  defaultGeneralPresetId = null,
  preferredWorldPackId,
  preferredNonce,
  jumpIntent,
  onSelectedWorldPackChange,
  activeWorldPackId,
  activeSaveId,
  liveState,
  resolvedTheme,
  colorMode,
  globalTextRules = DEFAULT_GLOBAL_TEXT_RULES,
  onWorldPackChanged,
  onPresetsRefresh,
  onEditPreset,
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
  const [mobileRelationView, setMobileRelationView] = useState<'index' | 'detail'>('index');
  const [openingDrawerOpen, setOpeningDrawerOpen] = useState(false);
  const [openingDrawerIntent, setOpeningDrawerIntent] = useState<{
    worldPackId?: string;
    openingId: string;
    nonce: number;
  } | null>(null);
  const [entityJumpIntent, setEntityJumpIntent] = useState<{
    worldPackId?: string;
    entityId: string;
    nonce: number;
  } | null>(null);
  const entityDirtyRef = useRef(false);
  const openingDirtyRef = useRef(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);

  // 实体表单折叠态
  const [triggerRuleExpanded, setTriggerRuleExpanded] = useState(false);
  const [entityRelationsExpanded, setEntityRelationsExpanded] = useState(false);
  const [liveCharExpanded, setLiveCharExpanded] = useState(true);

  // 玩法机制：当前聚焦卡片（用于体检/快捷搜索跳转滚动定位）
  const [mechanicsActivePanel, setMechanicsActivePanel] = useState<MechanicsPanelKey>('metrics');
  const [mechanicsFocusNonce, setMechanicsFocusNonce] = useState(0);
  const [openingDrawerResetNonce, setOpeningDrawerResetNonce] = useState(0);
  const [openingDrawerSaveNonce, setOpeningDrawerSaveNonce] = useState(0);
  const [configExpandTarget, setConfigExpandTarget] = useState<{
    section: 'appearance';
    nonce: number;
  } | null>(null);
  const [regionAssetsDraft, setRegionAssetsDraft] = useState<Record<string, string>>({});

  // 抽屉态：试演台 & 扩展微件宽幅工作台
  const [simulatorOpen, setSimulatorOpen] = useState(false);
  const [widgetDrawerOpen, setWidgetDrawerOpen] = useState(false);
  const skipMobileResetRef = useRef(false);
  const pendingExpandTriggerRef = useRef(false);

  useEffect(() => {
    setMobileEntityView('list');
    setMobileRelationView('index');
  }, [selectedWpId]);

  useEffect(() => {
    if (skipMobileResetRef.current) {
      skipMobileResetRef.current = false;
      return;
    }
    setMobileEntityView('list');
    setMobileRelationView('index');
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
        setRegionAssetsDraft({});
        setInitialStateDraft(null);
        setActiveScenarioId('');
        setScenarioDraft(null);
        setEntityDraft(null);
        setOpeningDraft(null);
        setWidgetDraft(null);
      }
    }
  }, [worldpacks, selectedWpId, onSelectedWorldPackChange]);

  const [detail, setDetail] = useState<WorldPackDetailPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const detailRef = useRef<WorldPackDetailPayload | null>(detail);
  detailRef.current = detail;

  // Entities tab state
  const [entSearch, setEntSearch] = useState('');
  const deferredEntSearch = useDeferredValue(entSearch);
  const [entCategory, setEntCategory] = useState<string>('all');
  const [entRegion, setEntRegion] = useState<string>('all');
  const [entPolicy, setEntPolicy] = useState<string>('all');
  const [selectedEntityId, setSelectedEntityId] = useState<string | null>(null);
  const [entityDraft, setEntityDraft] = useState<WorldPackEntity | null>(null);
  const [entityFieldErrors, setEntityFieldErrors] = useState<EntityFieldErrors>({});
  const [isNewEntity, setIsNewEntity] = useState(false);
  const [mvuManuallyEdited, setMvuManuallyEdited] = useState(false);
  const [savingEntity, setSavingEntity] = useState(false);
  const [reorderingEntities, setReorderingEntities] = useState(false);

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
  const [openingOrderDraft, setOpeningOrderDraft] = useState<string[]>([]);
  const [openingOrderGate, setOpeningOrderGate] = useState<{
    actionLabel: string;
    resolve: (choice: 'save' | 'discard' | 'cancel') => void;
  } | null>(null);

  // Meta tab state (config + mechanics shared)
  const [metaDraft, setMetaDraft] = useState<WorldPackMeta | null>(null);
  const [savingMeta, setSavingMeta] = useState(false);
  const [initialStateDraft, setInitialStateDraft] = useState<LiveWorldState | null>(null);
  const [savingInitialState, setSavingInitialState] = useState(false);
  const [activeScenarioId, setActiveScenarioId] = useState<string>('');
  const [scenarioDraft, setScenarioDraft] = useState<ScenarioDraft | null>(null);
  const [expandInitialStateNonce, setExpandInitialStateNonce] = useState(0);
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
  const activeScenarioIdRef = useRef<string>(activeScenarioId);
  activeScenarioIdRef.current = activeScenarioId;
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
      entityDraft.activationPolicy === 'always' &&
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

  const lastConsumedJumpRef = useRef(0);
  useEffect(() => {
    if (!jumpIntent || jumpIntent.nonce === 0 || jumpIntent.nonce === lastConsumedJumpRef.current) return;
    lastConsumedJumpRef.current = jumpIntent.nonce;
    if (jumpIntent.worldPackId && jumpIntent.worldPackId !== selectedWpId) {
      setSelectedWpId(jumpIntent.worldPackId);
      onSelectedWorldPackChange?.(jumpIntent.worldPackId);
    }
    const rawTab = jumpIntent.worldTab as string | undefined;
    const rawSub = jumpIntent.mechanicsSub as string | undefined;
    const normalizedTab: WorldPackStudioTab | undefined =
      rawTab === 'appearance'
        ? 'config'
        : rawTab === 'config' || rawTab === 'opening' || rawTab === 'entities' || rawTab === 'relations' || rawTab === 'mechanics'
          ? rawTab
          : undefined;
    const finalTab: WorldPackStudioTab | undefined =
      normalizedTab === 'config' && jumpIntent.openingId ? 'opening' : normalizedTab;
    if (finalTab) setTab(finalTab);
    const rawExpand =
      rawTab === 'appearance' || jumpIntent.configExpand === 'appearance'
        ? 'appearance'
        : undefined;
    if (rawExpand) {
      setConfigExpandTarget({ section: rawExpand, nonce: jumpIntent.nonce });
    }
    const validSubKeys: MechanicsPanelKey[] = [
      'metrics',
      'time_world',
      'world_entities',
      'directives',
      'skills',
      'modules',
      'rules',
      'widgets',
    ];
    const normalizedSub: MechanicsPanelKey | undefined =
      rawSub === 'caps'
        ? 'metrics'
        : rawSub && validSubKeys.includes(rawSub as MechanicsPanelKey)
          ? (rawSub as MechanicsPanelKey)
          : undefined;
    if (normalizedSub) {
      setMechanicsActivePanel(normalizedSub);
      setMechanicsFocusNonce((n) => n + 1);
    }
    if (jumpIntent.openingId) {
      setOpeningDrawerIntent({
        worldPackId: jumpIntent.worldPackId,
        openingId: jumpIntent.openingId,
        nonce: jumpIntent.nonce,
      });
    } else if (openingDrawerOpen) {
      setOpeningDrawerOpen(false);
      setOpeningIsNew(false);
      if (openingIsNew) {
        setOpeningDraft(null);
        setSelectedOpeningId('');
      } else {
        const saved = detail?.openings.find((o) => o.id === selectedOpeningId);
        if (saved) setOpeningDraft(structuredClone(saved));
      }
    }
    if (jumpIntent.entityId) {
      setEntityJumpIntent({
        worldPackId: jumpIntent.worldPackId,
        entityId: jumpIntent.entityId,
        nonce: jumpIntent.nonce,
      });
    }
  }, [
    jumpIntent,
    selectedWpId,
    isMobile,
    onSelectedWorldPackChange,
    setTab,
    openingDrawerOpen,
    openingIsNew,
    detail?.openings,
    selectedOpeningId,
  ]);

  useEffect(() => {
    if (!entityJumpIntent || !detail) return;
    const expectedWpId = entityJumpIntent.worldPackId || selectedWpId;
    if (expectedWpId && detail.meta.id !== expectedWpId) return;
    const targetEnt = detail.entities.find((e) => e.id === entityJumpIntent.entityId);
    setEntityJumpIntent(null);
    if (!targetEnt) return;
    if (selectedEntityId === targetEnt.id && !isNewEntity && entityDirtyRef.current) {
      if (isMobile) {
        skipMobileResetRef.current = true;
        setMobileEntityView('detail');
      }
      return;
    }
    setIsNewEntity(false);
    setSelectedEntityId(targetEnt.id);
    setEntityDraft(structuredClone(targetEnt));
    if (isMobile) {
      skipMobileResetRef.current = true;
      setMobileEntityView('detail');
    }
  }, [entityJumpIntent, detail, selectedWpId, selectedEntityId, isNewEntity, isMobile]);

  useEffect(() => {
    if (!openingDrawerIntent || !detail) return;
    const expectedWpId = openingDrawerIntent.worldPackId || selectedWpId;
    if (expectedWpId && detail.meta.id !== expectedWpId) return;
    const target = detail.openings.find((o) => o.id === openingDrawerIntent.openingId);
    setOpeningDrawerIntent(null);
    if (!target) return;
    if (target.scenarioId && target.scenarioId !== activeScenarioId) {
      const targetScenario = detail.scenarios.find((sc) => sc.id === target.scenarioId);
      if (targetScenario) {
        setActiveScenarioId(targetScenario.id);
        setScenarioDraft({
          title: targetScenario.title,
          description: targetScenario.description || '',
        });
        setInitialStateDraft(structuredClone(targetScenario.initialState));
      }
    }
    if (selectedOpeningId === target.id && !openingIsNew && openingDirtyRef.current) {
      setOpeningDrawerOpen(true);
      return;
    }
    setOpeningIsNew(false);
    setSelectedOpeningId(target.id);
    setOpeningDraft(structuredClone(target));
    setOpeningDrawerOpen(true);
  }, [openingDrawerIntent, detail, selectedWpId, selectedOpeningId, openingIsNew, activeScenarioId]);

  const runLintCheck = useCallback(
    async (
      wpId: string,
      draft?: Parameters<typeof api.lintWorldPack>[1],
    ): Promise<{ report: WorldPackLintReport; blockingErrors: WorldPackLintIssue[] } | null> => {
      if (!wpId) return null;
      const seq = wpLoadSeqRef.current;
      setLintLoading(true);
      try {
        const res = await api.lintWorldPack(wpId, draft);
        if (seq !== wpLoadSeqRef.current) return null;
        setLintReport(res.report);
        const blockingErrors =
          (res as { blockingErrors?: WorldPackLintIssue[] }).blockingErrors ?? res.report.errors;
        return {
          report: res.report,
          blockingErrors,
        };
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
      setLoadError(null);
      setLoading(true);
      if (!preserveSelection) {
        setDetail(null);
        setMetaDraft(null);
        setInitialStateDraft(null);
        setActiveScenarioId('');
        setScenarioDraft(null);
        setSelectedEntityId(null);
        setEntityDraft(null);
        setIsNewEntity(false);
        setEntityFieldErrors({});
        setSelectedOpeningId(null);
        setOpeningDraft(null);
        setOpeningIsNew(false);
        setOpeningOrderDraft([]);
        setRelEditing(null);
        setRelIsNew(false);
        setRelFocusName(null);
        setSelectedWidgetId(null);
        setWidgetDraft(null);
        setWidgetIsNew(false);
        setWidgetDrawerOpen(false);
        setLintReport(null);
        setLintPanelOpen(false);
      }
      try {
        const res = await api.getWorldPack(wpId);
        if (seq !== wpLoadSeqRef.current) return;
        setDetail(res);
        setOpeningOrderDraft(res.openings.map((opening) => opening.id));
        setMetaDraft(structuredClone(res.meta));
        setRegionAssetsDraft(res.meta.uiConfig?.regionAssets ? { ...res.meta.uiConfig.regionAssets } : {});
        const nextScenarioId =
          preserveSelection &&
          activeScenarioIdRef.current &&
          res.scenarios.some((sc) => sc.id === activeScenarioIdRef.current)
            ? activeScenarioIdRef.current
            : res.scenarios[0]?.id || '';
        const activeSc = res.scenarios.find((sc) => sc.id === nextScenarioId) || res.scenarios[0] || null;
        setActiveScenarioId(activeSc?.id || '');
        setScenarioDraft(activeSc ? { title: activeSc.title, description: activeSc.description || '' } : null);
        setInitialStateDraft(activeSc ? structuredClone(activeSc.initialState) : null);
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
        setLoadError(err instanceof Error ? err.message : String(err));
        if (!preserveSelection || detailRef.current?.meta.id !== wpId) {
          setDetail(null);
          setMetaDraft(null);
          setRegionAssetsDraft({});
          setInitialStateDraft(null);
          setActiveScenarioId('');
          setScenarioDraft(null);
          setSelectedEntityId(null);
          setEntityDraft(null);
          setIsNewEntity(false);
          setEntityFieldErrors({});
          setSelectedOpeningId(null);
          setOpeningDraft(null);
          setOpeningIsNew(false);
          setOpeningOrderDraft([]);
          setRelEditing(null);
          setRelIsNew(false);
          setRelFocusName(null);
          setSelectedWidgetId(null);
          setWidgetDraft(null);
          setWidgetIsNew(false);
          setWidgetDrawerOpen(false);
          setLintReport(null);
          setLintPanelOpen(false);
        }
        pushError('创作工坊', '读取作品失败', err);
      } finally {
        if (seq === wpLoadSeqRef.current) setLoading(false);
      }
    },
    [pushError],
  );

  const resolveActiveTargetWpId = () =>
    resolveVerifiedWorldPackId({
      detailMetaId: detail?.meta.id,
      selectedWpId,
      loading,
      loadError,
    });

  const rejectUnverifiedTarget = () => {
    pushError(
      '创作工坊',
      '写入已拒绝',
      '当前作品尚未加载完成或目标不一致，已拒绝写入',
    );
    if (selectedWpId && !loading) void loadWorldPack(selectedWpId, false);
  };

  useEffect(() => {
    if (selectedWpId) {
      setWidgetDrawerOpen(false);
      setOpeningDrawerOpen(false);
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

  const declaredRegions = useMemo(
    () => (metaDraft?.regions || detail?.meta.regions || []).map((region) => region.name).filter(Boolean),
    [metaDraft?.regions, detail?.meta.regions],
  );

  const policyCounts = useMemo(() => {
    const counts: Record<ActivationPolicy, number> = { always: 0, auto: 0, semantic: 0 };
    for (const entity of detail?.entities || []) {
      counts[entity.activationPolicy || 'semantic'] += 1;
    }
    return counts;
  }, [detail?.entities]);

  const alwaysTokenEstimate = useMemo(() => {
    if (!detail) return 0;
    return detail.entities
      .filter((entity) => (entity.activationPolicy || 'semantic') === 'always')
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
      const pol = e.activationPolicy || 'semantic';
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
  entityDirtyRef.current = entityDirty;

  useEffect(() => {
    if (!entityDraft) {
      setEntityFieldErrors((prev) => (Object.keys(prev).length > 0 ? {} : prev));
      return;
    }
    const currentErrors = validateQuickEntityDraft(entityDraft, detail?.entities || [], isNewEntity);
    setEntityFieldErrors((prev) => {
      const next = { ...prev };
      let changed = false;
      for (const key of Object.keys(next) as EntityFieldErrorKey[]) {
        if (!currentErrors[key]) {
          delete next[key];
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [entityDraft, detail?.entities, isNewEntity]);

  const openingDirty = useMemo(() => {
    if (!openingDraft) return false;
    if (openingIsNew) return true;
    const saved = detail?.openings.find((o) => o.id === selectedOpeningId);
    return saved ? JSON.stringify(openingDraft) !== JSON.stringify(saved) : false;
  }, [openingDraft, openingIsNew, detail?.openings, selectedOpeningId]);
  openingDirtyRef.current = openingDirty;

  const effectiveOpeningOrderIds = useMemo(() => {
    const savedIds = (detail?.openings || []).map((opening) => opening.id);
    const known = new Set(savedIds);
    const next = openingOrderDraft.filter((id) => known.has(id));
    for (const id of savedIds) {
      if (!next.includes(id)) next.push(id);
    }
    return next;
  }, [detail?.openings, openingOrderDraft]);

  const openingOrderDirty = useMemo(() => {
    const savedIds = (detail?.openings || []).map((opening) => opening.id);
    return effectiveOpeningOrderIds.join('\u0000') !== savedIds.join('\u0000');
  }, [detail?.openings, effectiveOpeningOrderIds]);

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

  const openingMetaDirty = useMemo(() => {
    if (!metaDraft || !detail) return false;
    return JSON.stringify(extractOpeningMetaSlice(metaDraft)) !== JSON.stringify(extractOpeningMetaSlice(detail.meta));
  }, [metaDraft, detail]);

  const mechanicsMetaDirty = useMemo(() => {
    if (!metaDraft || !detail) return false;
    return (
      JSON.stringify(extractMechanicsMetaSlice(metaDraft)) !== JSON.stringify(extractMechanicsMetaSlice(detail.meta))
    );
  }, [metaDraft, detail]);

  const regionAssetsDirty = useMemo(() => {
    if (!detail) return false;
    const serializeRecord = (raw?: Record<string, string>) => {
      const normalized: Record<string, string> = {};
      for (const [key, value] of Object.entries(raw || {})) {
        if (key.trim() && value.trim()) normalized[key.trim()] = value.trim();
      }
      return JSON.stringify(
        Object.entries(normalized).sort(([a], [b]) => a.localeCompare(b)),
      );
    };
    return serializeRecord(regionAssetsDraft) !== serializeRecord(detail.meta.uiConfig?.regionAssets);
  }, [regionAssetsDraft, detail]);

  const mechanicsCombinedDirty = mechanicsMetaDirty || regionAssetsDirty;
  const metaDirty = configMetaDirty || openingMetaDirty || mechanicsCombinedDirty;

  const activeScenario = useMemo(
    () => detail?.scenarios.find((sc) => sc.id === activeScenarioId) || detail?.scenarios[0] || null,
    [detail?.scenarios, activeScenarioId],
  );
  const previewScenarios = useMemo(() => {
    if (!detail) return [];
    return detail.scenarios.map((sc) =>
      sc.id === activeScenario?.id
        ? {
            ...sc,
            title: scenarioDraft?.title.trim() || sc.title,
            description: scenarioDraft?.description.trim() || undefined,
            initialState: initialStateDraft || sc.initialState,
          }
        : sc,
    );
  }, [detail, activeScenario?.id, scenarioDraft, initialStateDraft]);

  const scenarioDirty = useMemo(() => {
    if (!scenarioDraft || !activeScenario) return false;
    return (
      scenarioDraft.title.trim() !== activeScenario.title ||
      (scenarioDraft.description || '').trim() !== (activeScenario.description || '')
    );
  }, [scenarioDraft, activeScenario]);

  const initialStateDirty = useMemo(() => {
    if (!initialStateDraft || !activeScenario) return false;
    return JSON.stringify(initialStateDraft) !== JSON.stringify(activeScenario.initialState);
  }, [initialStateDraft, activeScenario]);

  const currentMetaTabDirty =
    tab === 'mechanics'
      ? mechanicsCombinedDirty
      : tab === 'opening'
        ? openingMetaDirty || initialStateDirty || scenarioDirty || openingOrderDirty
        : tab === 'config'
          ? configMetaDirty
          : false;

  const hasAnyDirtyDraft = entityDirty || openingDirty || openingOrderDirty || relDirty || widgetDirty || metaDirty || initialStateDirty || scenarioDirty;
  const dirtyLabel = entityDirty
    ? '设定词条'
    : openingDirty
      ? '开场白'
      : openingOrderDirty
        ? '开场白排序'
        : relDirty
        ? '人物关系'
        : widgetDirty
          ? '作品微件'
          : configMetaDirty
            ? '作品档案'
            : openingMetaDirty
              ? '主角与开局'
              : mechanicsCombinedDirty
                ? '玩法与规则'
                : initialStateDirty
                  ? '开局初始状态'
                  : scenarioDirty
                    ? '开局场景'
                    : null;
  const dirtyRef = useRef<string | null>(dirtyLabel);
  dirtyRef.current = dirtyLabel;

  useEffect(() => {
    registerDirtyCheck?.(() => dirtyRef.current);
    return () => registerDirtyCheck?.(null);
  }, [registerDirtyCheck]);

  const handleDiscardOpening = useCallback(() => {
    setOpeningDrawerResetNonce((n) => n + 1);
    if (openingIsNew) {
      setOpeningDraft(null);
      setOpeningIsNew(false);
      setOpeningDrawerOpen(false);
      setSelectedOpeningId('');
      return;
    }
    const saved = detail?.openings.find((opening) => opening.id === selectedOpeningId);
    if (saved) setOpeningDraft(structuredClone(saved));
  }, [openingIsNew, detail?.openings, selectedOpeningId]);

  const closeOpeningDrawer = useCallback(async () => {
    if (openingDirty) {
      const confirmed = await confirm({
        title: '放弃开场白修改？',
        description: '当前开场白有未保存的编辑内容，确认放弃并关闭？',
        confirmText: '放弃并关闭',
        tone: 'danger',
      });
      if (!confirmed) return;
      handleDiscardOpening();
    }
    setOpeningDrawerOpen(false);
    setOpeningIsNew(false);
  }, [openingDirty, confirm, handleDiscardOpening]);

  const jumpGuardRef = useRef<(req: StudioJumpRequest) => Promise<boolean>>(async () => true);
  jumpGuardRef.current = async (req: StudioJumpRequest) => {
    if (req.section !== 'world') return true;
    const targetWpId = req.worldPackId || selectedWpId;
    if (targetWpId && targetWpId !== selectedWpId && hasAnyDirtyDraft) {
      return confirm({
        title: '放弃未保存修改？',
        description: '当前作品有未保存的编辑草稿，确认放弃并切换作品？',
        confirmText: '放弃并切换',
        tone: 'danger',
      });
    }
    if (openingOrderDirty && req.openingId && (!req.worldPackId || req.worldPackId === selectedWpId)) {
      const confirmed = await confirm({
        title: '放弃未保存修改？',
        description: '当前开场白排序有未保存修改，确认放弃并跳转开场白？',
        confirmText: '放弃并跳转',
        tone: 'danger',
      });
      if (!confirmed) return false;
      setOpeningOrderDraft((detail?.openings || []).map((opening) => opening.id));
    }
    if (
      (initialStateDirty || scenarioDirty) &&
      req.openingId &&
      (!req.worldPackId || req.worldPackId === selectedWpId)
    ) {
      const jumpOpening = detail?.openings.find((o) => o.id === req.openingId);
      if (jumpOpening && jumpOpening.scenarioId && jumpOpening.scenarioId !== activeScenarioId) {
        const confirmed = await confirm({
          title: '放弃当前场景修改？',
          description: '目标开场白属于其他开局场景，当前场景有未保存修改，确认放弃并跳转？',
          confirmText: '放弃并跳转',
          tone: 'danger',
        });
        if (!confirmed) return false;
      }
    }
    if (openingDirty) {
      const switchingOpening = Boolean(
        req.openingId && (openingIsNew || req.openingId !== selectedOpeningId),
      );
      const closingDrawer = !req.openingId && openingDrawerOpen;
      if (switchingOpening || closingDrawer) {
        const confirmed = await confirm({
          title: '放弃开场白修改？',
          description: '当前开场白有未保存修改，确认放弃并跳转？',
          confirmText: '放弃并跳转',
          tone: 'danger',
        });
        if (!confirmed) return false;
        handleDiscardOpening();
      }
    }
    if (entityDirty && req.entityId && (isNewEntity || req.entityId !== selectedEntityId)) {
      const confirmed = await confirm({
        title: '放弃词条修改？',
        description: '当前设定词条有未保存修改，确认放弃并跳转到目标词条？',
        confirmText: '放弃并跳转',
        tone: 'danger',
      });
      if (!confirmed) return false;
      if (isNewEntity) {
        setEntityDraft(null);
        setIsNewEntity(false);
        setSelectedEntityId('');
      } else {
        const saved = detail?.entities.find((e) => e.id === selectedEntityId);
        if (saved) setEntityDraft(structuredClone(saved));
      }
    }
    return true;
  };
  useEffect(() => {
    registerJumpGuard?.((req) => jumpGuardRef.current(req));
    return () => registerJumpGuard?.(null);
  }, [registerJumpGuard]);

  // Escape 统一进入全局弹层栈，只关闭当前最上层
  useEscapeKey(async () => {
    if (confirmOpen) return;
    if (openingOrderGate) return;
    if (moreMenuOpen) {
      setMoreMenuOpen(false);
      return;
    }
    if (lintPanelOpen) {
      setLintPanelOpen(false);
      return;
    }
    if (openingDrawerOpen) {
      await closeOpeningDrawer();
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
  }, Boolean(simulatorOpen || widgetDrawerOpen || openingDrawerOpen || lintPanelOpen || moreMenuOpen || relEditing || openingOrderGate));

  const handleSelectWorldPack = async (nextId: string) => {
    if (nextId === selectedWpId) return;
    if (hasAnyDirtyDraft) {
      const confirmed = await confirm({
        title: '放弃未保存修改？',
        description: '当前作品有未保存的编辑草稿，确认放弃并切换作品？',
        confirmText: '放弃并切换',
        tone: 'danger',
      });
      if (!confirmed) return;
    }
    setEntityJumpIntent(null);
    setOpeningDrawerIntent(null);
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

  const handleReorderAlwaysEntities = async (orderedIds: string[]) => {
    if (!selectedWpId || !detail || reorderingEntities || orderedIds.length < 2) return;
    const seq = wpLoadSeqRef.current;
    setReorderingEntities(true);
    try {
      const res = await api.reorderWorldPackEntities(selectedWpId, orderedIds);
      if (seq !== wpLoadSeqRef.current) return;
      const priorityById = new Map(res.entities.map((item) => [item.id, item.priority]));
      setDetail((prev) => (prev && prev.meta.id === selectedWpId ? { ...prev, entities: res.entities } : prev));
      setEntityDraft((prev) => {
        if (!prev || isNewEntity) return prev;
        const nextPriority = priorityById.get(prev.id);
        return nextPriority !== undefined && nextPriority !== prev.priority
          ? { ...prev, priority: nextPriority }
          : prev;
      });
      await onWorldPackChanged();
      if (seq !== wpLoadSeqRef.current) return;
      showToast('已更新词条排序');
    } catch (err) {
      if (seq !== wpLoadSeqRef.current) return;
      pushError('词条排序', '调整词条顺序失败', err);
    } finally {
      if (seq === wpLoadSeqRef.current) setReorderingEntities(false);
    }
  };

  const handleSaveEntity = async () => {
    if (!entityDraft) return;
    const targetWpId = resolveActiveTargetWpId();
    if (!targetWpId) {
      rejectUnverifiedTarget();
      return;
    }
    const fieldErrors = validateQuickEntityDraft(entityDraft, detail?.entities || [], isNewEntity);
    if (Object.keys(fieldErrors).length > 0) {
      setEntityFieldErrors(fieldErrors);
      if (fieldErrors.minPhase || fieldErrors.maxPhase || fieldErrors.mvuNames) {
        setTriggerRuleExpanded(true);
      }
      return;
    }
    setEntityFieldErrors({});
    const seq = wpLoadSeqRef.current;
    setSavingEntity(true);
    try {
      const card = resolveQuickEntityCard(entityDraft);
      if (card !== entityDraft.card) setEntityDraft({ ...entityDraft, card });
      const payload = {
        ...entityDraft,
        card,
        region: entityDraft.region?.trim() ? entityDraft.region.trim() : null,
        triggers: entityDraft.triggers ?? null,
        physiologyAnchor: entityDraft.physiologyAnchor?.trim() ? entityDraft.physiologyAnchor.trim() : null,
      };
      const preLint = await runLintCheck(targetWpId, {
        ...(metaDirty && metaDraft ? { meta: extractMetaFormSlice(metaDraft) } : {}),
        entity: payload,
      });
      if (seq !== wpLoadSeqRef.current) return;
      if (!preLint) return;
      if (preLint.blockingErrors.length > 0) {
        setLintPanelOpen(true);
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
      // 仅更新 detail.entities 切片，绝不覆写 metaDraft / openingDraft / widgetDraft；保存后按 priority DESC, id ASC 重排
      setDetail((prev) => {
        if (!prev || prev.meta.id !== targetWpId) return prev;
        const exists = prev.entities.some((e) => e.id === savedEntity.id);
        const nextEntities = exists
          ? prev.entities.map((e) => (e.id === savedEntity.id ? savedEntity : e))
          : [...prev.entities, savedEntity];
        nextEntities.sort((a, b) => {
          const priorityDiff = (b.priority ?? 0) - (a.priority ?? 0);
          if (priorityDiff !== 0) return priorityDiff;
          return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
        });
        return {
          ...prev,
          entities: nextEntities,
        };
      });
      await onWorldPackChanged();
      if (seq !== wpLoadSeqRef.current) return;
      const warnSuffix =
        preLint.report.warnings.length > 0 ? `（另有 ${preLint.report.warnings.length} 条体检建议）` : '';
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

  const handleCreateEntity = async () => {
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
  };

  const handleSelectEntity = async (entity: WorldPackEntity) => {
    if ((selectedEntityId !== entity.id || isNewEntity) && entityDirty) {
      const confirmed = await confirm({
        title: '放弃词条修改？',
        description: '当前词条有未保存修改，确认放弃并切换？',
        confirmText: '放弃并切换',
        tone: 'danger',
      });
      if (!confirmed) return;
    }
    setEntityJumpIntent(null);
    setIsNewEntity(false);
    setSelectedEntityId(entity.id);
    setEntityDraft(structuredClone(entity));
    if (isMobile) setMobileEntityView('detail');
  };

  const handleDeleteEntity = async () => {
    if (!entityDraft || isNewEntity) return;
    const targetWpId = resolveActiveTargetWpId();
    if (!targetWpId) {
      rejectUnverifiedTarget();
      return;
    }
    const seq = wpLoadSeqRef.current;
    const targetId = entityDraft.id;
    const confirmed = await confirm({
      title: '删除设定词条？',
      description: `确认删除词条「${entityDraft.comment}」？此操作会从作品中移除该设定。`,
      confirmText: '确认删除',
      tone: 'danger',
    });
    if (!confirmed || seq !== wpLoadSeqRef.current) return;
    try {
      await api.deleteWorldPackEntity(targetWpId, targetId);
      if (seq !== wpLoadSeqRef.current) return;
      setMobileEntityView('list');
      setDetail((prev) => {
        if (!prev || prev.meta.id !== targetWpId) return prev;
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
      if (seq !== wpLoadSeqRef.current) return;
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
    if (!relEditing || savingRelation) return;
    const targetWpId = resolveActiveTargetWpId();
    if (!targetWpId) {
      rejectUnverifiedTarget();
      return;
    }
    const seq = wpLoadSeqRef.current;
    setSavingRelation(true);
    try {
      const preLint = await runLintCheck(targetWpId, {
        ...(metaDirty && metaDraft ? { meta: extractMetaFormSlice(metaDraft) } : {}),
        relation: relEditing,
      });
      if (seq !== wpLoadSeqRef.current) return;
      if (!preLint) return;
      if (preLint.blockingErrors.length > 0) {
        setLintPanelOpen(true);
        pushError(
          '保存前体检拦截',
          `发现 ${preLint.blockingErrors.length} 项契约错误，请修正后再保存`,
          preLint.blockingErrors.map((issue) => formatLintIssueForUi(issue)).join('；'),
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
    const targetWpId = resolveActiveTargetWpId();
    if (!targetWpId) {
      rejectUnverifiedTarget();
      return;
    }
    const seq = wpLoadSeqRef.current;
    const confirmed = await confirm({
      title: '删除人物关系？',
      description: '确认删除此条人物关系？此操作不可撤销。',
      confirmText: '确认删除',
      tone: 'danger',
    });
    if (!confirmed || seq !== wpLoadSeqRef.current) return;
    try {
      await api.deleteWorldPackRelation(targetWpId, relId);
      if (seq !== wpLoadSeqRef.current) return;
      setDetail((prev) =>
        prev && prev.meta.id === targetWpId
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
      if (seq !== wpLoadSeqRef.current) return;
      pushError('创作工坊', '删除人物关系失败', err);
    }
  };

  const handleSaveOpening = async () => {
    if (!openingDraft) return;
    const targetWpId = resolveActiveTargetWpId();
    if (!targetWpId) {
      rejectUnverifiedTarget();
      return;
    }
    const seq = wpLoadSeqRef.current;
    setSavingOpening(true);
    try {
      const openingPayload = {
        ...openingDraft,
        scenarioId: openingDraft.scenarioId || activeScenario?.id || '',
        initialLocation: openingDraft.initialLocation?.trim() ? openingDraft.initialLocation.trim() : null,
        initialWeather: openingDraft.initialWeather?.trim() ? openingDraft.initialWeather.trim() : null,
      };
      const preLint = await runLintCheck(targetWpId, {
        ...(metaDirty && metaDraft ? { meta: extractMetaFormSlice(metaDraft) } : {}),
        opening: {
          ...openingDraft,
          scenarioId: openingPayload.scenarioId,
          initialLocation: openingPayload.initialLocation || undefined,
          initialWeather: openingPayload.initialWeather || undefined,
        },
      });
      if (seq !== wpLoadSeqRef.current) return;
      if (!preLint) return;
      if (preLint.blockingErrors.length > 0) {
        setLintPanelOpen(true);
        pushError(
          '保存前体检拦截',
          `发现 ${preLint.blockingErrors.length} 项契约错误，请修正后再保存`,
          preLint.blockingErrors.map((issue) => formatLintIssueForUi(issue)).join('；'),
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
      setOpeningDrawerSaveNonce((n) => n + 1);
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

  const startNewOpening = async () => {
    if (!(await ensureOpeningOrderResolved('新增开场白'))) return;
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
      scenarioId: activeScenario?.id || detail?.scenarios[0]?.id || '',
      title: '新开场白',
      description: '开局简介',
      content: '〔时空 · 地点 · 天气〕\n在这里书写开篇序幕正文……',
    };
    setOpeningIsNew(true);
    setSelectedOpeningId(fresh.id);
    setOpeningDraft(fresh);
    setOpeningDrawerOpen(true);
  };

  const handleSelectOpening = async (opening: WorldPackOpening) => {
    if (!(await ensureOpeningOrderResolved('编辑开场白'))) return;
    if ((selectedOpeningId !== opening.id || openingIsNew) && openingDirty) {
      const confirmed = await confirm({
        title: '放弃开场白修改？',
        description: '当前开场白有未保存修改，确认放弃并切换？',
        confirmText: '放弃并切换',
        tone: 'danger',
      });
      if (!confirmed) return;
    }
    if (opening.scenarioId && opening.scenarioId !== activeScenarioId) {
      if (initialStateDirty || scenarioDirty) {
        const confirmed = await confirm({
          title: '放弃当前场景修改？',
          description: '当前场景有未保存修改，确认放弃并切换到该开场白所属场景？',
          confirmText: '放弃并切换',
          tone: 'danger',
        });
        if (!confirmed) return;
      }
      const targetScenario = detail?.scenarios.find((sc) => sc.id === opening.scenarioId);
      if (targetScenario) {
        setActiveScenarioId(targetScenario.id);
        setScenarioDraft({
          title: targetScenario.title,
          description: targetScenario.description || '',
        });
        setInitialStateDraft(structuredClone(targetScenario.initialState));
      }
    }
    setOpeningIsNew(false);
    setSelectedOpeningId(opening.id);
    setOpeningDraft(structuredClone(opening));
    setOpeningDrawerOpen(true);
  };

  const discardOpeningOrderDraft = () => {
    setOpeningOrderDraft((detail?.openings || []).map((opening) => opening.id));
  };

  const settleOpeningOrderGate = (choice: 'save' | 'discard' | 'cancel') => {
    const gate = openingOrderGate;
    setOpeningOrderGate(null);
    gate?.resolve(choice);
  };

  const ensureOpeningOrderResolved = async (actionLabel: string): Promise<boolean> => {
    if (!openingOrderDirty) return true;
    const choice = await new Promise<'save' | 'discard' | 'cancel'>((resolve) => {
      setOpeningOrderGate({ actionLabel, resolve });
    });
    if (choice === 'cancel') return false;
    if (choice === 'discard') {
      discardOpeningOrderDraft();
      return true;
    }
    return handleSaveOpeningOrder();
  };

  const handleDeleteOpening = async (opId: string) => {
    const targetWpId = resolveActiveTargetWpId();
    if (!targetWpId) {
      rejectUnverifiedTarget();
      return;
    }
    if (!(await ensureOpeningOrderResolved('删除开场白'))) return;
    const seq = wpLoadSeqRef.current;
    const confirmed = await confirm({
      title: '删除开场白？',
      description: '确认删除此条开场白？此操作不可撤销。',
      confirmText: '确认删除',
      tone: 'danger',
    });
    if (!confirmed || seq !== wpLoadSeqRef.current) return;
    try {
      await api.deleteWorldPackOpening(targetWpId, opId);
      if (seq !== wpLoadSeqRef.current) return;
      setOpeningDrawerOpen(false);
      setDetail((prev) => {
        if (!prev || prev.meta.id !== targetWpId) return prev;
        const remaining = prev.openings.filter((o) => o.id !== opId);
        const nextFirst =
          remaining.find((o) => o.scenarioId === activeScenarioId) || remaining[0] || null;
        setSelectedOpeningId(nextFirst?.id || null);
        setOpeningDraft(nextFirst ? structuredClone(nextFirst) : null);
        setOpeningIsNew(false);
        return { ...prev, openings: remaining };
      });
      await onWorldPackChanged();
      showToast('已删除开场白');
    } catch (err) {
      if (seq !== wpLoadSeqRef.current) return;
      pushError('世界设定', '删除开场白失败', err);
    }
  };

  const handleReorderOpenings = (orderedIds: string[]) => {
    setOpeningOrderDraft(orderedIds);
  };

  const handleSaveOpeningOrder = async (): Promise<boolean> => {
    if (!detail || reorderingOpening || !openingOrderDirty) return false;
    const targetWpId = resolveActiveTargetWpId();
    if (!targetWpId) {
      rejectUnverifiedTarget();
      return false;
    }
    const seq = wpLoadSeqRef.current;
    setReorderingOpening(true);
    try {
      const { openings } = await api.reorderWorldPackOpenings(targetWpId, effectiveOpeningOrderIds);
      if (seq !== wpLoadSeqRef.current) return false;
      setDetail((prev) => (prev && prev.meta.id === targetWpId ? { ...prev, openings } : prev));
      setOpeningOrderDraft(openings.map((opening) => opening.id));
      await onWorldPackChanged();
      if (seq !== wpLoadSeqRef.current) return false;
      showToast('已保存开场白顺序');
      return true;
    } catch (err) {
      if (seq !== wpLoadSeqRef.current) return false;
      pushError('创作工坊', '保存开场白顺序失败', err);
      return false;
    } finally {
      if (seq === wpLoadSeqRef.current) setReorderingOpening(false);
    }
  };

  const handleSelectScenario = async (scenarioId: string): Promise<boolean> => {
    if (!detail) return false;
    if (scenarioId === activeScenarioId) return true;
    const target = detail.scenarios.find((sc) => sc.id === scenarioId);
    if (!target) return false;
    if (initialStateDirty || scenarioDirty || openingDirty) {
      const confirmed = await confirm({
        title: '切换开局场景？',
        description: '当前场景或开场白有未保存修改，确认放弃并切换到目标场景？',
        confirmText: '放弃并切换',
        tone: 'danger',
      });
      if (!confirmed) return false;
    }
    setActiveScenarioId(target.id);
    setScenarioDraft({ title: target.title, description: target.description || '' });
    setInitialStateDraft(structuredClone(target.initialState));
    const firstOpening = detail.openings.find((o) => o.scenarioId === target.id) || null;
    setSelectedOpeningId(firstOpening?.id || null);
    setOpeningDraft(firstOpening ? structuredClone(firstOpening) : null);
    setOpeningIsNew(false);
    setOpeningDrawerOpen(false);
    return true;
  };

  const handleCreateScenario = async (payload: NewScenarioPayload): Promise<boolean> => {
    const targetWpId = resolveActiveTargetWpId();
    if (!targetWpId) {
      rejectUnverifiedTarget();
      return false;
    }
    if (initialStateDirty || scenarioDirty || openingDirty) {
      const confirmed = await confirm({
        title: '放弃未保存修改？',
        description: '创建新场景后将自动切换至新场景，当前场景或开场白的未保存修改将丢失，是否继续？',
        confirmText: '继续创建',
        tone: 'danger',
      });
      if (!confirmed) return false;
    }
    const seq = wpLoadSeqRef.current;
    try {
      const res = await api.createWorldPackScenario(targetWpId, payload);
      if (seq !== wpLoadSeqRef.current) return false;
      setDetail((prev) =>
        prev && prev.meta.id === targetWpId
          ? {
              ...prev,
              scenarios: [...prev.scenarios, res.scenario],
              openings: [...prev.openings, res.opening],
            }
          : prev,
      );
      setOpeningOrderDraft((prev) => [...prev, res.opening.id]);
      setActiveScenarioId(res.scenario.id);
      setScenarioDraft({ title: res.scenario.title, description: res.scenario.description || '' });
      setInitialStateDraft(structuredClone(res.scenario.initialState));
      setSelectedOpeningId(res.opening.id);
      setOpeningDraft(structuredClone(res.opening));
      setOpeningIsNew(false);
      await onWorldPackChanged();
      showToast(`已创建开局场景「${res.scenario.title}」`);
      return true;
    } catch (err) {
      if (seq !== wpLoadSeqRef.current) return false;
      pushError('创作工坊', '创建开局场景失败', err);
      return false;
    }
  };

  const handleCloneScenario = async (sourceScenarioId: string, payload: CloneScenarioPayload): Promise<boolean> => {
    const targetWpId = resolveActiveTargetWpId();
    if (!targetWpId) {
      rejectUnverifiedTarget();
      return false;
    }
    if (initialStateDirty || scenarioDirty || openingDirty) {
      const confirmed = await confirm({
        title: '放弃未保存修改？',
        description: '复制场景后将自动切换至新场景，当前场景或开场白的未保存修改将丢失，是否继续？',
        confirmText: '继续复制',
        tone: 'danger',
      });
      if (!confirmed) return false;
    }
    const seq = wpLoadSeqRef.current;
    try {
      const res = await api.cloneWorldPackScenario(targetWpId, sourceScenarioId, payload);
      if (seq !== wpLoadSeqRef.current) return false;
      setDetail((prev) =>
        prev && prev.meta.id === targetWpId
          ? {
              ...prev,
              scenarios: [...prev.scenarios, res.scenario],
              openings: [...prev.openings, ...res.openings],
            }
          : prev,
      );
      setOpeningOrderDraft((prev) => [...prev, ...res.openings.map((o) => o.id)]);
      setActiveScenarioId(res.scenario.id);
      setScenarioDraft({ title: res.scenario.title, description: res.scenario.description || '' });
      setInitialStateDraft(structuredClone(res.scenario.initialState));
      const firstOpening = res.openings[0] || null;
      setSelectedOpeningId(firstOpening?.id || null);
      setOpeningDraft(firstOpening ? structuredClone(firstOpening) : null);
      setOpeningIsNew(false);
      await onWorldPackChanged();
      showToast(`已复制开局场景「${res.scenario.title}」`);
      return true;
    } catch (err) {
      if (seq !== wpLoadSeqRef.current) return false;
      pushError('创作工坊', '复制开局场景失败', err);
      return false;
    }
  };

  const handleDeleteScenario = async (scenarioId: string) => {
    const targetWpId = resolveActiveTargetWpId();
    if (!targetWpId || !detail) {
      rejectUnverifiedTarget();
      return;
    }
    const confirmed = await confirm({
      title: '删除开局场景？',
      description: '将同时删除该场景下全部开场白；若仍被存档引用或存在独占资产将被服务端拦截。',
      confirmText: '确认删除',
      tone: 'danger',
    });
    if (!confirmed) return;
    const seq = wpLoadSeqRef.current;
    try {
      await api.deleteWorldPackScenario(targetWpId, scenarioId);
      if (seq !== wpLoadSeqRef.current) return;
      const stripDeletedScenarioId = (ids?: string[]): string[] | undefined => {
        if (!Array.isArray(ids) || ids.length === 0) return ids;
        const next = ids.filter((id) => id !== scenarioId);
        return next.length > 0 ? next : undefined;
      };
      const stripDirectives = (list?: WorldPackMeta['storyDirectives']) =>
        list?.map((d) => {
          const nextIds = stripDeletedScenarioId(d.scenarioIds);
          if (nextIds === d.scenarioIds) return d;
          const rest = { ...d };
          if (nextIds) rest.scenarioIds = nextIds;
          else delete rest.scenarioIds;
          return rest;
        });
      const stripRecord = <T extends { scenarioIds?: string[] }>(item: T): T => {
        const nextIds = stripDeletedScenarioId(item.scenarioIds);
        if (nextIds === item.scenarioIds) return item;
        const rest = { ...item };
        if (nextIds) rest.scenarioIds = nextIds;
        else delete rest.scenarioIds;
        return rest;
      };
      const remainingScenarios = detail.scenarios.filter((sc) => sc.id !== scenarioId);
      const remainingOpenings = detail.openings.filter((o) => o.scenarioId !== scenarioId);
      setDetail((prev) =>
        prev && prev.meta.id === targetWpId
          ? {
              ...prev,
              scenarios: remainingScenarios,
              openings: remainingOpenings,
              entities: prev.entities.map(stripRecord),
              relations: prev.relations.map(stripRecord),
              meta: prev.meta.storyDirectives
                ? { ...prev.meta, storyDirectives: stripDirectives(prev.meta.storyDirectives) }
                : prev.meta,
            }
          : prev,
      );
      setMetaDraft((prev) =>
        prev && prev.storyDirectives
          ? { ...prev, storyDirectives: stripDirectives(prev.storyDirectives) }
          : prev,
      );
      setEntityDraft((prev) => (prev ? stripRecord(prev) : prev));
      setRelEditing((prev) => (prev ? stripRecord(prev) : prev));
      setOpeningOrderDraft((prev) => prev.filter((id) => remainingOpenings.some((o) => o.id === id)));
      if (scenarioId === activeScenarioId) {
        const nextScenario = remainingScenarios[0] || null;
        setActiveScenarioId(nextScenario?.id || '');
        setScenarioDraft(
          nextScenario ? { title: nextScenario.title, description: nextScenario.description || '' } : null,
        );
        setInitialStateDraft(nextScenario ? structuredClone(nextScenario.initialState) : null);
        const nextOpening = remainingOpenings.find((o) => o.scenarioId === nextScenario?.id) || null;
        setSelectedOpeningId(nextOpening?.id || null);
        setOpeningDraft(nextOpening ? structuredClone(nextOpening) : null);
        setOpeningIsNew(false);
      }
      void api
        .lintWorldPack(targetWpId)
        .then(({ report }) => {
          if (seq === wpLoadSeqRef.current) setLintReport(report);
        })
        .catch(() => undefined);
      await onWorldPackChanged();
      showToast('已删除开局场景');
    } catch (err) {
      if (seq !== wpLoadSeqRef.current) return;
      if (err instanceof ApiHttpError && err.status === 409 && err.data && typeof err.data === 'object') {
        const data = err.data as {
          referencingSaves?: Array<{ saveId: string; title: string; forkedFromSaveId?: string | null }>;
          blockingAssets?: Array<{ kind: 'entity' | 'relation' | 'directive'; id: string; label: string }>;
        };
        if (Array.isArray(data.referencingSaves) && data.referencingSaves.length > 0) {
          const names = data.referencingSaves
            .map((s) => `${s.title}${s.forkedFromSaveId ? '（分叉）' : ''}`)
            .join('、');
          pushError('创作工坊', '删除开局场景被拦截', `${err.message}：${names}`);
          return;
        }
        if (Array.isArray(data.blockingAssets) && data.blockingAssets.length > 0) {
          const kindMap = { entity: '词条', relation: '关系', directive: '指令' } as const;
          const list = data.blockingAssets
            .slice(0, 12)
            .map((a) => `[${kindMap[a.kind]}] ${a.label}`)
            .join('、');
          const suffix = data.blockingAssets.length > 12 ? ` 等 ${data.blockingAssets.length} 项` : '';
          pushError('创作工坊', '删除开局场景被拦截', `${err.message}：${list}${suffix}`);
          return;
        }
      }
      pushError('创作工坊', '删除开局场景失败', err);
    }
  };

  const handleReorderScenarios = async (orderedIds: string[]) => {
    const targetWpId = resolveActiveTargetWpId();
    if (!targetWpId) {
      rejectUnverifiedTarget();
      return;
    }
    const seq = wpLoadSeqRef.current;
    try {
      const { scenarios } = await api.reorderWorldPackScenarios(targetWpId, orderedIds);
      if (seq !== wpLoadSeqRef.current) return;
      setDetail((prev) => (prev && prev.meta.id === targetWpId ? { ...prev, scenarios } : prev));
      await onWorldPackChanged();
    } catch (err) {
      if (seq !== wpLoadSeqRef.current) return;
      pushError('创作工坊', '调整场景顺序失败', err);
    }
  };

  const handleSaveMeta = async (options?: {
    saveInitialState?: boolean;
    silent?: boolean;
    scope?: 'config' | 'opening' | 'mechanics';
  }): Promise<boolean> => {
    if (!metaDraft || !detail) return false;
    const scope = options?.scope ?? 'config';
    const targetWpId = resolveActiveTargetWpId();
    if (!targetWpId) {
      rejectUnverifiedTarget();
      return false;
    }
    if (scope === 'mechanics') {
      if (!mechanicsCombinedDirty) return false;
    } else if (scope === 'config') {
      if (!configMetaDirty) return false;
    } else if (scope === 'opening') {
      if (!openingMetaDirty && !initialStateDirty && !scenarioDirty && !openingOrderDirty && !options?.saveInitialState) return false;
    }
    const prevTitle = detail.meta.title.trim();
    const seq = wpLoadSeqRef.current;
    setSavingMeta(true);
    try {
      let warningCount = 0;
      let savedLabel = '作品档案';
      let metaSaved = false;
      let initialStateSaved = false;
      let scenarioSaved = false;
      let orderSaved = false;

      if (scope === 'config') {
        const slicePatch = extractConfigMetaSlice(metaDraft) as unknown as Partial<WorldPackMeta>;
        const preLint = await runLintCheck(targetWpId, { meta: slicePatch });
        if (seq !== wpLoadSeqRef.current) return false;
        if (!preLint) return false;
        if (preLint.blockingErrors.length > 0) {
          setLintPanelOpen(true);
          pushError(
            '保存前体检拦截',
            `发现 ${preLint.blockingErrors.length} 项契约错误，请修正后再保存`,
            preLint.blockingErrors.map((issue) => formatLintIssueForUi(issue)).join('；'),
          );
          return false;
        }
        warningCount = preLint.report.warnings.length || 0;
        const { meta: savedMeta } = await api.updateWorldPackMeta(targetWpId, slicePatch);
        if (seq !== wpLoadSeqRef.current) return false;
        metaSaved = true;
        setDetail((prev) => (prev && prev.meta.id === targetWpId ? { ...prev, meta: savedMeta } : prev));
        setMetaDraft((prev) => (prev ? replaceConfigMetaSlice(prev, savedMeta) : structuredClone(savedMeta)));
        savedLabel = '作品档案';
      } else if (scope === 'opening') {
        const oldProtName = detail.meta.protagonistName.trim();
        const metaProtName = metaDraft.protagonistName.trim();
        const initialStateProtName = initialStateDraft?.protagonist.name.trim() || '';
        const metaRename = Boolean(oldProtName && metaProtName && metaProtName !== oldProtName);
        const initialStateRename = Boolean(!metaRename && oldProtName && initialStateProtName && initialStateProtName !== oldProtName);
        const nextProtName = metaRename ? metaProtName : initialStateRename ? initialStateProtName : metaProtName;
        if (!nextProtName) {
          pushError('主角与开局', '主角名不能为空', '请填写主角名后再保存');
          return false;
        }
        const protagonistRename =
          oldProtName && oldProtName !== nextProtName
            ? { from: oldProtName, to: nextProtName }
            : null;
        const previewInitialState = initialStateDraft
          ? structuredClone(initialStateDraft)
          : activeScenario
            ? structuredClone(activeScenario.initialState)
            : null;
        if (!previewInitialState || !activeScenario) {
          pushError('主角与开局', '缺少开局场景', '请先创建或加载开局场景后再保存');
          return false;
        }

        if (protagonistRename) {
          const impact = scanProtagonistRenameReferences({
            meta: metaDraft,
            scenarios: detail.scenarios.map((sc) =>
              sc.id === activeScenario.id ? { ...sc, initialState: previewInitialState } : sc,
            ),
            entities: detail.entities,
            relations: detail.relations,
            openings: detail.openings,
            from: protagonistRename.from,
            to: protagonistRename.to,
          });
          const confirmed = await confirm({
            title: `主角名将改为「${protagonistRename.to}」`,
            description: [
              '将自动同步：',
              ...impact.structural.map((item) => `• ${item}`),
              '',
              '以下位置仍含旧名，请逐项核对（不会自动改写）：',
              ...(impact.literal.length > 0 ? impact.literal.map((item) => `• ${item}`) : ['• 未发现结构化字面引用']),
              '',
              '作者正文、字面条件、触发效果、人物设定和已建存档均保持原样。新增触发效果的默认物主将使用新主角名。',
            ].join('\n'),
            confirmText: '确认改名并保存',
            cancelText: '取消',
          });
          if (!confirmed || seq !== wpLoadSeqRef.current) return false;
        }

        let nextInitialState = initialStateDraft
          ? structuredClone(initialStateDraft)
          : structuredClone(activeScenario.initialState);
        const shouldSaveMeta = openingMetaDirty || Boolean(protagonistRename);
        const shouldSaveInitialState = initialStateDirty || Boolean(options?.saveInitialState && initialStateDirty);
        if (protagonistRename && shouldSaveInitialState) {
          nextInitialState = syncInitialStateProtagonist(nextInitialState, protagonistRename.from, nextProtName);
        }

        if (shouldSaveMeta) {
          const openingSlice = extractOpeningMetaSlice(metaDraft);
          const slicePatch = {
            ...openingSlice,
            protagonistName: nextProtName,
          } as Partial<WorldPackMeta> & { defaultProtagonistProfile?: string | null };
          const preLint = await runLintCheck(targetWpId, { meta: slicePatch });
          if (seq !== wpLoadSeqRef.current) return false;
          if (!preLint) return false;
          if (preLint.blockingErrors.length > 0) {
            setLintPanelOpen(true);
            pushError(
              '保存前体检拦截',
              `发现 ${preLint.blockingErrors.length} 项契约错误，请修正后再保存`,
              preLint.blockingErrors.map((issue) => formatLintIssueForUi(issue)).join('；'),
            );
            return false;
          }
          warningCount = preLint.report.warnings.length || 0;
          const { meta: savedMeta } = await api.updateWorldPackMeta(targetWpId, slicePatch);
          if (seq !== wpLoadSeqRef.current) return false;
          metaSaved = true;
          setDetail((prev) => {
            if (!prev || prev.meta.id !== targetWpId) return prev;
            return {
              ...prev,
              meta: savedMeta,
              scenarios: protagonistRename
                ? prev.scenarios.map((sc) => ({
                    ...sc,
                    initialState: syncInitialStateProtagonist(
                      sc.initialState,
                      protagonistRename.from,
                      savedMeta.protagonistName,
                    ),
                  }))
                : prev.scenarios,
            };
          });
          if (!shouldSaveInitialState && protagonistRename) {
            setInitialStateDraft((prev) =>
              prev ? syncInitialStateProtagonist(prev, protagonistRename.from, savedMeta.protagonistName) : prev,
            );
          }
          setMetaDraft((prev) => (prev ? replaceOpeningMetaSlice(prev, savedMeta) : structuredClone(savedMeta)));
        }

        if (shouldSaveInitialState || scenarioDirty) {
          const scenarioPatch: {
            title?: string;
            description?: string | null;
            initialState?: LiveWorldState;
          } = {};
          if (scenarioDirty && scenarioDraft) {
            const nextTitle = scenarioDraft.title.trim();
            if (!nextTitle) {
              pushError('主角与开局', '场景标题不能为空', '请填写当前开局场景标题后再保存');
              return false;
            }
            scenarioPatch.title = nextTitle;
            scenarioPatch.description = scenarioDraft.description.trim() || null;
          }
          if (shouldSaveInitialState) {
            scenarioPatch.initialState = nextInitialState;
          }
          setSavingInitialState(true);
          const { scenario: savedScenario, meta: syncedMeta } = await api.updateWorldPackScenario(
            targetWpId,
            activeScenario.id,
            scenarioPatch,
          );
          if (seq !== wpLoadSeqRef.current) return false;
          initialStateSaved = shouldSaveInitialState;
          scenarioSaved = scenarioDirty;
          setInitialStateDraft(structuredClone(savedScenario.initialState));
          setScenarioDraft({
            title: savedScenario.title,
            description: savedScenario.description || '',
          });
          setDetail((prev) =>
            prev && prev.meta.id === targetWpId
              ? {
                  ...prev,
                  meta: syncedMeta,
                  scenarios: prev.scenarios.map((sc) => (sc.id === savedScenario.id ? savedScenario : sc)),
                }
              : prev,
          );
          setMetaDraft((prev) => (prev ? replaceOpeningMetaSlice(prev, syncedMeta) : structuredClone(syncedMeta)));
        }

        if (openingOrderDirty) {
          const { openings } = await api.reorderWorldPackOpenings(targetWpId, effectiveOpeningOrderIds);
          if (seq !== wpLoadSeqRef.current) return false;
          orderSaved = true;
          setDetail((prev) => (prev && prev.meta.id === targetWpId ? { ...prev, openings } : prev));
          setOpeningOrderDraft(openings.map((opening) => opening.id));
        }

        const parts: string[] = [];
        if (metaSaved) parts.push('主角与开局');
        if (scenarioSaved) parts.push('开局场景');
        if (initialStateSaved) parts.push('开局初始状态');
        if (orderSaved) parts.push('开场白排序');
        savedLabel = parts.join('与') || '主角与开局';
      } else {
        const baseSlice = extractMechanicsMetaSlice(metaDraft) as unknown as Record<string, unknown>;
        const uiConfigPatch: Record<string, unknown> = {
          ...((baseSlice.uiConfig as Record<string, unknown> | undefined) || {}),
        };
        if (regionAssetsDirty) {
          const cleanedAssets: Record<string, string> = {};
          for (const [key, value] of Object.entries(regionAssetsDraft)) {
            const cleanKey = key.trim();
            const cleanValue = value.trim();
            if (cleanKey && cleanValue) cleanedAssets[cleanKey] = cleanValue;
          }
          uiConfigPatch.regionAssets = cleanedAssets;
        }
        const slicePatch = { ...baseSlice, uiConfig: uiConfigPatch } as unknown as Partial<WorldPackMeta>;
        const preLint = await runLintCheck(targetWpId, { meta: slicePatch as Partial<WorldPackMeta> });
        if (seq !== wpLoadSeqRef.current) return false;
        if (!preLint) return false;
        if (preLint.blockingErrors.length > 0) {
          setLintPanelOpen(true);
          pushError(
            '保存前体检拦截',
            `发现 ${preLint.blockingErrors.length} 项契约错误，请修正后再保存`,
            preLint.blockingErrors.map((issue) => formatLintIssueForUi(issue)).join('；'),
          );
          return false;
        }
        warningCount = preLint.report.warnings.length || 0;
        const { meta: savedMeta } = await api.updateWorldPackMeta(targetWpId, slicePatch);
        if (seq !== wpLoadSeqRef.current) return false;
        metaSaved = true;
        setDetail((prev) => (prev && prev.meta.id === targetWpId ? { ...prev, meta: savedMeta } : prev));
        setMetaDraft((prev) => (prev ? replaceMechanicsMetaSlice(prev, savedMeta) : structuredClone(savedMeta)));
        setRegionAssetsDraft(savedMeta.uiConfig?.regionAssets ? { ...savedMeta.uiConfig.regionAssets } : {});
        savedLabel = '玩法与规则';
      }

      await onWorldPackChanged();
      if (seq !== wpLoadSeqRef.current) return false;
      if (scope === 'config' && metaSaved) {
        if (prevTitle !== metaDraft.title.trim()) {
          await onPresetsRefresh?.();
          if (seq !== wpLoadSeqRef.current) return false;
        }
      }
      if (!options?.silent) {
        const warnSuffix = warningCount > 0 ? `（另有 ${warningCount} 条体检建议）` : '';
        showToast(`已保存${savedLabel}${warnSuffix}`);
      }
      return true;
    } catch (err) {
      if (seq !== wpLoadSeqRef.current) return false;
      if (
        err instanceof ApiHttpError &&
        err.status === 400 &&
        err.data &&
        typeof err.data === 'object' &&
        'report' in err.data &&
        (err.data as { report?: unknown }).report
      ) {
        setLintReport((err.data as { report: WorldPackLintReport }).report);
        setLintPanelOpen(true);
      }
      pushError('创作工坊', '保存工坊配置失败', err);
      return false;
    } finally {
      if (seq === wpLoadSeqRef.current) {
        setSavingMeta(false);
        setSavingInitialState(false);
      }
    }
  };

  const handleDiscardConfig = () => {
    if (!detail) return;
    setMetaDraft((prev) => (prev ? replaceConfigMetaSlice(prev, detail.meta) : prev));
    showToast('已放弃未保存的作品档案改动');
  };

  const handleDiscardOpeningPanel = () => {
    if (!detail) return;
    setMetaDraft((prev) => (prev ? replaceOpeningMetaSlice(prev, detail.meta) : prev));
    if (activeScenario) {
      if (initialStateDirty) setInitialStateDraft(structuredClone(activeScenario.initialState));
      if (scenarioDirty) {
        setScenarioDraft({
          title: activeScenario.title,
          description: activeScenario.description || '',
        });
      }
    }
    if (openingOrderDirty) discardOpeningOrderDraft();
    showToast('已放弃未保存的主角与开局改动');
  };

  const handleDiscardMechanics = () => {
    if (!detail) return;
    setMetaDraft((prev) => (prev ? replaceMechanicsMetaSlice(prev, detail.meta) : prev));
    setRegionAssetsDraft(detail.meta.uiConfig?.regionAssets ? { ...detail.meta.uiConfig.regionAssets } : {});
    showToast('已放弃未保存的玩法与规则改动');
  };

  const persistUiExtensions = async (
    nextList: WorldPackUiExtension[],
    toastMsg: string,
    nextFocusId?: string | null,
  ) => {
    const targetWpId = resolveActiveTargetWpId();
    if (!targetWpId) {
      rejectUnverifiedTarget();
      return;
    }
    const seq = wpLoadSeqRef.current;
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
      pushError('作品微件', '保存作品微件失败', err);
    } finally {
      setSavingWidget(false);
    }
  };

  const handleSaveWidget = async () => {
    if (!widgetDraft || !detail) return;
    const cleanId = widgetDraft.id.trim().replace(/[^a-zA-Z0-9_-]/g, '_');
    if (!cleanId || !widgetDraft.title.trim()) {
      pushError('作品微件', '作品微件校验未通过', '微件 ID 与标题不能为空');
      return;
    }
    if (widgetDraft.slot === 'inline_widget' && !widgetDraft.matchTag?.trim()) {
      pushError(
        '作品微件',
        '作品微件校验未通过',
        '正文内嵌微件（inline_widget）必须填写匹配标签 matchTag，例如 intel_phone',
      );
      return;
    }
    const existing = detail.meta.uiExtensions || [];
    if (widgetIsNew && existing.some((w) => w.id === cleanId)) {
      pushError(
        '作品微件',
        '作品微件 ID 已存在',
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
    await persistUiExtensions(nextList, `已保存作品微件「${normalized.title}」`, normalized.id);
  };

  const handleDeleteWidget = async (extId: string) => {
    if (!detail) return;
    const confirmed = await confirm({
      title: '移除作品微件？',
      description: '确认移除此作品微件？此操作不可撤销。',
      confirmText: '确认移除',
      tone: 'danger',
    });
    if (!confirmed) return;
    const nextList = (detail.meta.uiExtensions || []).filter((w) => w.id !== extId);
    if (selectedWidgetId === extId) {
      setWidgetDrawerOpen(false);
    }
    await persistUiExtensions(nextList, '已移除作品微件', nextList[0]?.id || null);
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
    const st =
      selectedWpId === activeWorldPackId && liveState
        ? liveState
        : activeScenario?.initialState || initialStateDraft || detail.scenarios[0]?.initialState;
    if (!st) return null;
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
    activeScenario,
    initialStateDraft,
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

  const studioTabs: Array<{
    id: WorldPackStudioTab;
    label: string;
    shortLabel: string;
    icon: React.ComponentType<{ className?: string }>;
    count?: number;
    dirty?: boolean;
  }> = [
    { id: 'config', label: UI_DOMAIN_TERMS.work + '档案', shortLabel: '档案', icon: BookOpen, dirty: configMetaDirty },
    { id: 'opening', label: '主角与开局', shortLabel: '开局', icon: User, count: detail?.openings.length, dirty: openingMetaDirty || initialStateDirty || scenarioDirty || openingOrderDirty },
    { id: 'entities', label: UI_DOMAIN_TERMS.entity, shortLabel: '词条', icon: Layers, count: detail?.entities.length, dirty: entityDirty },
    { id: 'relations', label: '人物关系', shortLabel: '关系', icon: GitFork, count: detail?.relations.length, dirty: relDirty },
    { id: 'mechanics', label: '玩法与规则', shortLabel: '玩法', icon: Sliders, dirty: mechanicsCombinedDirty || widgetDirty },
  ];

  const activeTabDirtyLabel =
    tab === 'entities' && entityDirty
      ? '设定词条'
      : tab === 'relations' && relDirty
        ? '人物关系'
        : tab === 'config' && configMetaDirty
          ? '作品档案'
          : tab === 'opening' && openingMetaDirty
            ? '主角设定'
            : tab === 'opening' && initialStateDirty
              ? '开局初始状态'
              : tab === 'opening' && scenarioDirty
                ? '开局场景'
              : tab === 'opening' && openingOrderDirty
                ? '开场白排序'
                : tab === 'mechanics' && mechanicsCombinedDirty
                  ? '玩法与规则'
                  : tab === 'mechanics' && widgetDirty
                    ? '作品微件'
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
    const targetWpId = resolveActiveTargetWpId();
    if (!targetWpId) {
      rejectUnverifiedTarget();
      return;
    }
    await runLintCheck(targetWpId, {
      ...(metaDirty && metaDraft ? { meta: extractMetaFormSlice(metaDraft) } : {}),
      ...(entityDirty && entityDraft
        ? { entity: {
            ...entityDraft,
            card: resolveQuickEntityCard(entityDraft),
          } }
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
      'UNKNOWN_SCENARIO_REF',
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
        setMobileRelationView('index');
      }
      setTab('entities');
      return;
    }

    if (issue.code === 'DANGLING_RELATION_NAME' || issue.code === 'UNKNOWN_SCENARIO_REF') {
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
          setMobileRelationView('detail');
        }
        setTab('relations');
        if (issue.code === 'UNKNOWN_SCENARIO_REF') {
          setRelIsNew(false);
          setRelEditing(structuredClone(relation));
        }
        return;
      }
    }

    if (
      issue.code === 'UNKNOWN_SCENARIO_REF' ||
      issue.code === 'SCENARIO_WITHOUT_OPENING' ||
      issue.code === 'SCENARIO_STATE_INVALID'
    ) {
      const scenario = detail.scenarios.find((item) => item.id === issue.targetId);
      if (scenario) {
        const switched = await handleSelectScenario(scenario.id);
        if (!switched) return;
        setTab('opening');
        if (issue.code === 'SCENARIO_STATE_INVALID') {
          setExpandInitialStateNonce((n) => n + 1);
        } else {
          const firstOpening = detail.openings.find((item) => item.scenarioId === scenario.id);
          if (firstOpening) {
            setOpeningDrawerIntent({
              worldPackId: detail.meta.id,
              openingId: firstOpening.id,
              nonce: Date.now(),
            });
          }
        }
        return;
      }
    }

    if (
      issue.code === 'OPENING_REGION_UNMATCHED' ||
      (issue.code === 'UNKNOWN_SCENARIO_REF' && detail.openings.some((item) => item.id === issue.targetId)) ||
      (issue.code === 'CAPABILITY_CONFIG_MISMATCH' && detail.openings.some((item) => item.id === issue.targetId))
    ) {
      const opening = detail.openings.find((item) => item.id === issue.targetId);
      if (opening) {
        if ((selectedOpeningId !== opening.id || openingIsNew) && openingDirty) {
          const confirmed = await confirm({
            title: '放弃开场白修改？',
            description: '当前开场白有未保存修改，确认放弃并跳转到问题开场白？',
            confirmText: '放弃并跳转',
            tone: 'danger',
          });
          if (!confirmed) return;
          handleDiscardOpening();
        }
        if (opening.scenarioId && opening.scenarioId !== activeScenarioId) {
          if (initialStateDirty || scenarioDirty) {
            const confirmed = await confirm({
              title: '放弃当前场景修改？',
              description: '目标开场白属于其他场景，当前场景有未保存修改，确认放弃并切换？',
              confirmText: '放弃并切换',
              tone: 'danger',
            });
            if (!confirmed) return;
          }
          const scenario = detail.scenarios.find((item) => item.id === opening.scenarioId);
          if (scenario) {
            setActiveScenarioId(scenario.id);
            setScenarioDraft({ title: scenario.title, description: scenario.description || '' });
            setInitialStateDraft(structuredClone(scenario.initialState));
          }
        }
        setTab('opening');
        setOpeningDrawerIntent({ worldPackId: detail.meta.id, openingId: opening.id, nonce: Date.now() });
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
      'UNKNOWN_SCENARIO_REF',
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
      setMechanicsFocusNonce((n) => n + 1);
      if (isMobile) {
        skipMobileResetRef.current = true;
        setMobileEntityView('list');
        setMobileRelationView('index');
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
      setMechanicsFocusNonce((n) => n + 1);
      if (isMobile) {
        skipMobileResetRef.current = true;
        setMobileEntityView('list');
        setMobileRelationView('index');
      }
      setTab('mechanics');
      focusEditor('data-directive-editor-id', issue.targetId);
      return;
    }
    if (
      issue.code === 'CAPABILITY_CONFIG_MISMATCH' ||
      issue.code === 'INVALID_METER_TURN_LIMIT' ||
      issue.code === 'DANGLING_METRIC_KEY' ||
      issue.code === 'DANGLING_SCENE_ENTRY' ||
      issue.code === 'UNKNOWN_REGION' ||
      (issue.code === 'DUPLICATE_ID' && matchMeter) ||
      (issue.code === 'DUPLICATE_ID' && issue.targetId.includes('指标'))
    ) {
      const capTarget: MechanicsPanelKey =
        issue.code === 'DANGLING_SCENE_ENTRY' || issue.code === 'UNKNOWN_REGION'
          ? 'time_world'
          : issue.code === 'CAPABILITY_CONFIG_MISMATCH' &&
              /regions|storyPhases|calendarAging|referenceTimeline/.test(issue.targetId)
            ? 'time_world'
            : issue.code === 'CAPABILITY_CONFIG_MISMATCH' && /worldEntities/.test(issue.targetId)
              ? 'world_entities'
              : issue.code === 'CAPABILITY_CONFIG_MISMATCH' && /directives/.test(issue.targetId)
                ? 'directives'
                : 'metrics';
      setMechanicsActivePanel(capTarget);
      setMechanicsFocusNonce((n) => n + 1);
      if (isMobile) {
        skipMobileResetRef.current = true;
        setMobileEntityView('list');
        setMobileRelationView('index');
      }
      setTab('mechanics');
      return;
    }

    showToast(`暂时无法自动定位「${formatLintIssueCode(issue.code)}」，请按报告提示手动检查。`);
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
    const pol = entityDraft.activationPolicy || 'semantic';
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

  const isSimpleAlwaysEntity = Boolean(
    entityDraft &&
      entityDraft.category !== 'character' &&
      (entityDraft.activationPolicy || 'semantic') === 'always',
  );
  const resolvedCaps = metaDraft ? resolveWorldCapabilities(metaDraft) : null;
  const mobileSubViewActive = isMobile && (
    (tab === 'entities' && mobileEntityView === 'detail') ||
    (tab === 'relations' && mobileRelationView === 'detail') ||
    Boolean(relEditing) ||
    openingDrawerOpen ||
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
          description: `${(wp.tags && wp.tags[0]) || (wp.description || '').slice(0, 18) || '互动叙事'} · ${wp.relationCount}条关系`,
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

  const verifiedTargetWpId = resolveVerifiedWorldPackId({
    detailMetaId: detail?.meta.id,
    selectedWpId,
    loading,
    loadError,
  });

  const lintButtonNode = (
    <button
      type="button"
      disabled={!verifiedTargetWpId || lintLoading}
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
      title={`实时检查 ${WORLDPACK_LINT_RULE_COUNT} 项设定完整性`}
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
              disabled={!verifiedTargetWpId}
              onClick={() => {
                setMoreMenuOpen(false);
                if (!verifiedTargetWpId) return;
                const anchor = document.createElement('a');
                anchor.href = api.exportWorldPackJsonUrl(verifiedTargetWpId);
                anchor.download = '';
                anchor.click();
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-40"
              style={{ color: 'var(--text-main)' }}
            >
              <Download className="h-3.5 w-3.5" />
              <span>导出作品文件（JSON）</span>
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
          <div className="flex items-center justify-between gap-1.5">
            <div className="flex min-w-0 flex-1 justify-start">{headerLeading}</div>
            <div className="flex shrink-0 items-center gap-1">
              {wpMoreMenuNode}
              {headerTrailing || <div className="w-8" aria-hidden="true" />}
            </div>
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
            {headerTrailing}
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

      {!detail && loading && (
        <div className="flex flex-1 items-center justify-center px-6 py-16 text-sm text-[var(--text-muted)]">
          正在读取作品设定…
        </div>
      )}

      {!detail && !loading && loadError && (
        <div className="flex flex-1 flex-col items-center justify-center gap-4 px-6 py-16 text-center">
          <div className="text-sm text-[var(--accent-danger)]">读取作品失败：{loadError}</div>
          <button
            type="button"
            className="df-btn px-3 py-2 text-xs"
            onClick={() => {
              if (selectedWpId) void loadWorldPack(selectedWpId, false);
            }}
          >
            重新加载
          </button>
        </div>
      )}

      {/* ==================== TAB 1: 词条 ==================== */}
      {tab === 'entities' && detail && (
        <WorldPackEntitiesTab
          isMobile={isMobile}
          mobileEntityView={mobileEntityView}
          entities={detail.entities}
          filteredEntities={filteredEntities}
          selectedEntityId={selectedEntityId}
          isNewEntity={isNewEntity}
          entityDirty={entityDirty}
          savingEntity={savingEntity}
          reorderingEntities={reorderingEntities}
          onReorderAlwaysEntities={handleReorderAlwaysEntities}
          hasEntityDraft={Boolean(entityDraft)}
          detailTitle={entityDraft ? (isNewEntity ? '新设定词条' : entityDraft.comment) : '词条详情'}
          isActiveWorldPack={selectedWpId === activeWorldPackId}
          liveState={liveState}
          showRegions={Boolean(resolvedCaps?.regions)}
          showStoryPhases={Boolean(resolvedCaps?.storyPhases)}
          allRegions={allRegions}
          policyCounts={policyCounts}
          entSearch={entSearch}
          entCategory={entCategory}
          entRegion={entRegion}
          entPolicy={entPolicy}
          onSearchChange={setEntSearch}
          onCategoryChange={setEntCategory}
          onRegionChange={setEntRegion}
          onPolicyChange={setEntPolicy}
          onResetFilters={() => {
            setEntCategory('all');
            setEntRegion('all');
            setEntPolicy('all');
            setEntSearch('');
          }}
          onCreateEntity={() => void handleCreateEntity()}
          onSelectEntity={(entity) => void handleSelectEntity(entity)}
          onMobileBack={() => void handleMobileEntityBack()}
          onSaveEntity={() => void handleSaveEntity()}
          detailContent={
            <WorldPackEntityDetails
              entityDraft={entityDraft}
              entityFieldErrors={entityFieldErrors}
              meta={metaDraft || detail.meta}
              isMobile={isMobile}
              isNewEntity={isNewEntity}
              entityDirty={entityDirty}
              savingEntity={savingEntity}
              mvuManuallyEdited={mvuManuallyEdited}
              policyCounts={policyCounts}
              alwaysTokenEstimate={alwaysTokenEstimate}
              matchedLiveChar={matchedLiveChar}
              liveCharExpanded={liveCharExpanded}
              isSimpleAlwaysEntity={isSimpleAlwaysEntity}
              selectedEntityRelations={selectedEntityRelations}
              entityRelationsExpanded={entityRelationsExpanded}
              triggerRuleExpanded={triggerRuleExpanded}
              triggerRuleSummary={triggerRuleSummary}
              hasAlwaysVolatileWarning={hasAlwaysVolatileWarning}
              showRegions={Boolean(resolvedCaps?.regions)}
              showStoryPhases={Boolean(resolvedCaps?.storyPhases)}
              showReferenceTimeline={Boolean(resolvedCaps?.referenceTimeline)}
              declaredRegions={declaredRegions}
              scenarios={detail.scenarios.map((sc) => ({ id: sc.id, title: sc.title }))}
              onPatch={(patch) => setEntityDraft((prev) => prev ? { ...prev, ...patch } : prev)}
              onCommentChange={(comment) => setEntityDraft((prev) => prev ? {
                ...prev,
                comment,
                ...(isNewEntity && prev.category === 'character' && !mvuManuallyEdited
                  ? { mvuNames: comment.trim() ? [comment.trim()] : [] }
                  : {}),
              } : prev)}
              onCategoryChange={(category) => setEntityDraft((prev) => prev ? {
                ...prev,
                category,
                mvuNames:
                  category === 'character'
                    ? prev.mvuNames.length > 0
                      ? prev.mvuNames
                      : prev.comment.trim()
                        ? [prev.comment.trim()]
                        : []
                    : [],
              } : prev)}
              onPolicyChange={(policy) => {
                setEntityDraft((prev) => prev ? {
                  ...prev,
                  activationPolicy: policy,
                } : prev);
                if (policy === 'auto') setTriggerRuleExpanded(true);
              }}
              onPriorityChange={(rawValue) => {
                const priority = Number(rawValue);
                setEntityDraft((prev) => prev ? {
                  ...prev,
                  priority: rawValue !== '' && Number.isFinite(priority) ? priority : 100,
                } : prev);
              }}
              onMvuNamesCommit={(next) => {
                setMvuManuallyEdited(true);
                setEntityDraft((prev) => prev ? { ...prev, mvuNames: next } : prev);
              }}
              onDeleteEntity={() => void handleDeleteEntity()}
              onSaveEntity={() => void handleSaveEntity()}
              onToggleLiveChar={() => setLiveCharExpanded((value) => !value)}
              onToggleRelations={() => setEntityRelationsExpanded((value) => !value)}
              onOpenRelation={() => {
                if (!entityDraft) return;
                setRelFocusName(entityDraft.mvuNames[0] || entityDraft.comment);
                if (isMobile) {
                  skipMobileResetRef.current = true;
                  setMobileEntityView('list');
                  setMobileRelationView('detail');
                }
                setTab('relations');
              }}
              onAddRelation={() => {
                if (!entityDraft) return;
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
                  setMobileRelationView('detail');
                }
                setTab('relations');
              }}
              onToggleTriggerRules={() => setTriggerRuleExpanded((value) => !value)}
            />
          }
        />
      )}

      {/* ==================== TAB 3: 人物关系 ==================== */}
      {tab === 'relations' && detail && (
        <WorldPackRelationsTab
          isMobile={isMobile}
          mobileRelationView={mobileRelationView}
          relSearch={relSearch}
          relAutoOnly={relAutoOnly}
          relViewMode={relViewMode}
          relFocusName={relFocusName}
          filteredRelations={filteredRelations}
          focusedRelations={focusedRelations}
          relationCharacterIndex={relationCharacterIndex}
          entities={detail.entities}
          showStoryPhases={Boolean(resolvedCaps?.storyPhases)}
          onSearchChange={setRelSearch}
          onAutoOnlyChange={setRelAutoOnly}
          onFocusNameChange={(name) => {
            setRelFocusName(name);
            if (isMobile) setMobileRelationView('detail');
          }}
          onViewModeChange={setRelViewMode}
          onShowGraph={() => {
            setRelViewMode('graph');
            if (!relFocusName && relationCharacterIndex[0]) setRelFocusName(relationCharacterIndex[0].name);
            if (isMobile) setMobileRelationView('detail');
          }}
          onMobileBack={() => setMobileRelationView('index')}
          onJumpToEntity={(name) => void handleJumpToEntity(name)}
          onNewRelation={(fromName) => startNewRelation(fromName)}
          onEditRelation={(relation) => {
            setRelIsNew(false);
            setRelEditing(structuredClone(relation));
          }}
          onDeleteRelation={(relationId) => void handleDeleteRelation(relationId)}
        />
      )}

      {/* ==================== TAB 1: 作品档案（基本信息 + 作品预设 + 作品外观折叠） ==================== */}
      {tab === 'config' && detail && metaDraft && (
        <WorldPackConfigPanel
          detail={detail}
          metaDraft={metaDraft}
          onMetaChange={setMetaDraft}
          presets={presets}
          defaultGeneralPresetId={defaultGeneralPresetId}
          onPresetsRefresh={onPresetsRefresh || (async () => {})}
          onWorldPackChanged={onWorldPackChanged}
          onEditPreset={onEditPreset}
          onVisualAssetsSaved={async (updatedMeta) => {
            const nextVisualPatch = {
              coverAsset: updatedMeta.uiConfig?.coverAsset,
              ambientAsset: updatedMeta.uiConfig?.ambientAsset,
              regionAssets: updatedMeta.uiConfig?.regionAssets,
            };
            setDetail((prev) =>
              prev && prev.meta.id === updatedMeta.id
                ? { ...prev, meta: { ...prev.meta, uiConfig: { ...(prev.meta.uiConfig || {}), ...nextVisualPatch } } }
                : prev,
            );
            setMetaDraft((prev) =>
              prev ? { ...prev, uiConfig: { ...(prev.uiConfig || {}), ...nextVisualPatch } } : prev,
            );
            if (updatedMeta.uiConfig?.regionAssets) {
              setRegionAssetsDraft({ ...updatedMeta.uiConfig.regionAssets });
            }
            await onWorldPackChanged();
          }}
          onError={pushError}
          onToast={showToast}
          expandSection={configExpandTarget?.section || null}
          expandNonce={configExpandTarget?.nonce}
        />
      )}

      {/* ==================== TAB 2: 主角与开局（主角名 + 默认初始状态 + 开场白列表） ==================== */}
      {tab === 'opening' && detail && metaDraft && initialStateDraft && (
        <WorldPackOpeningPanel
          detail={detail}
          metaDraft={metaDraft}
          onMetaChange={setMetaDraft}
          activeScenarioId={activeScenario?.id || ''}
          scenarioDraft={scenarioDraft || { title: '', description: '' }}
          onScenarioDraftChange={setScenarioDraft}
          scenarioDirty={scenarioDirty}
          onSelectScenario={(scenarioId) => void handleSelectScenario(scenarioId)}
          onCreateScenario={(payload) => handleCreateScenario(payload)}
          onCloneScenario={(scenarioId, payload) => handleCloneScenario(scenarioId, payload)}
          onDeleteScenario={(scenarioId) => void handleDeleteScenario(scenarioId)}
          onReorderScenarios={(orderedIds) => void handleReorderScenarios(orderedIds)}
          expandInitialStateNonce={expandInitialStateNonce}
          initialStateDraft={initialStateDraft}
          onInitialStateChange={setInitialStateDraft}
          initialStateDirty={initialStateDirty}
          onOpenOpeningDrawer={(opening) => void handleSelectOpening(opening)}
          onCreateNewOpening={() => void startNewOpening()}
          openingOrderIds={effectiveOpeningOrderIds}
          openingOrderDirty={openingOrderDirty}
          onReorderOpenings={handleReorderOpenings}
          onDeleteOpening={(openingId) => void handleDeleteOpening(openingId)}
        />
      )}

      {/* ==================== TAB 4: 玩法与规则（开关合卡 + 进阶折叠） ==================== */}
      {tab === 'mechanics' && detail && metaDraft && (
        <WorldPackMechanicsPanel
          detail={detail}
          meta={metaDraft}
          savedRegionAssets={detail.meta.uiConfig?.regionAssets}
          regionAssetsDraft={regionAssetsDraft}
          onRegionAssetsDraftChange={setRegionAssetsDraft}
          jevConfigured={jevConfigured}
          onChange={setMetaDraft}
          onVisualAssetsSaved={async (updatedMeta, draftSync) => {
            const nextVisualPatch = {
              coverAsset: updatedMeta.uiConfig?.coverAsset,
              ambientAsset: updatedMeta.uiConfig?.ambientAsset,
              regionAssets: updatedMeta.uiConfig?.regionAssets,
            };
            setDetail((prev) =>
              prev && prev.meta.id === updatedMeta.id
                ? { ...prev, meta: { ...prev.meta, uiConfig: { ...(prev.meta.uiConfig || {}), ...nextVisualPatch } } }
                : prev,
            );
            setMetaDraft((prev) =>
              prev ? { ...prev, uiConfig: { ...(prev.uiConfig || {}), ...nextVisualPatch } } : prev,
            );
            if (draftSync && 'replaceAll' in draftSync) {
              setRegionAssetsDraft({ ...draftSync.replaceAll });
            } else if (draftSync && 'key' in draftSync) {
              setRegionAssetsDraft((prev) => {
                const next = { ...prev };
                if (draftSync.value) next[draftSync.key] = draftSync.value;
                else delete next[draftSync.key];
                return next;
              });
            } else {
              setRegionAssetsDraft(updatedMeta.uiConfig?.regionAssets ? { ...updatedMeta.uiConfig.regionAssets } : {});
            }
            await onWorldPackChanged();
          }}
          onError={pushError}
          activePanel={mechanicsActivePanel}
          focusNonce={mechanicsFocusNonce}
          isMobile={isMobile}
          onSelectPanel={setMechanicsActivePanel}
          onOpenSimulator={() => setSimulatorOpen(true)}
          onOpenWidgetEditor={async (extension) => {
            if (await openWidgetEditor(extension)) {
              setMechanicsActivePanel('widgets');
            }
          }}
          onDeleteWidget={(id) => void handleDeleteWidget(id)}
          onOpenTextRules={onOpenTextRules}
          onToast={showToast}
        />
      )}

      {!mobileSubViewActive && tab === 'entities' && entityDirty && (
        <div
          data-testid="worldpack-draft-savebar"
          className="df-glass flex shrink-0 flex-wrap items-center justify-between gap-2 border-t px-4 py-2.5 text-xs sm:px-6"
          style={{ borderColor: 'var(--border-strong)' }}
        >
          <span className="font-medium" style={{ color: 'var(--text-main)' }}>
            设定词条有未保存修改
          </span>
          <div className="flex items-center gap-2">
            <button type="button" onClick={handleDiscardEntity} className="df-btn h-8 px-3 text-xs">
              <RotateCcw className="h-3.5 w-3.5" />
              放弃更改
            </button>
            <button type="button" onClick={() => void handleSaveEntity()} disabled={savingEntity} className="df-btn-primary h-8 px-4 text-xs">
              <Save className="h-3.5 w-3.5" />
              校验并保存
            </button>
          </div>
        </div>
      )}

      {/* 统一 metaDraft 吸底保存条（三切片严格隔离：单页签只提交对应切片） */}
      {!mobileSubViewActive && metaDraft && detail && (
        (tab === 'config' && configMetaDirty) ||
        (tab === 'opening' && (openingMetaDirty || initialStateDirty || scenarioDirty || openingOrderDirty)) ||
        (tab === 'mechanics' && mechanicsCombinedDirty)
      ) && (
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
                tab === 'config' && configMetaDirty ? '作品档案' : '',
                tab === 'opening' && openingMetaDirty ? '主角设定' : '',
                tab === 'opening' && initialStateDirty ? '开局初始状态' : '',
                tab === 'opening' && scenarioDirty ? '开局场景' : '',
                tab === 'opening' && openingOrderDirty ? '开场白排序' : '',
                tab === 'mechanics' && mechanicsCombinedDirty ? '玩法与规则' : '',
              ]
                .filter(Boolean)
                .join('、')}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={savingMeta || savingInitialState || !currentMetaTabDirty}
              onClick={
                tab === 'mechanics'
                  ? handleDiscardMechanics
                  : tab === 'opening'
                    ? handleDiscardOpeningPanel
                    : handleDiscardConfig
              }
              title={!currentMetaTabDirty ? '当前页签无未保存改动' : undefined}
              className="df-btn h-8 px-3 text-xs"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>放弃更改</span>
            </button>
            <button
              type="button"
              disabled={savingMeta || savingInitialState || !currentMetaTabDirty}
              onClick={() => {
                if (tab === 'mechanics') void handleSaveMeta({ scope: 'mechanics' });
                else if (tab === 'opening') void handleSaveMeta({ scope: 'opening', saveInitialState: initialStateDirty });
                else void handleSaveMeta({ scope: 'config' });
              }}
              className="df-btn-primary h-8 px-4 text-xs"
            >
              <Save className="h-3.5 w-3.5" />
              <span>{savingMeta || savingInitialState ? '校验并保存中…' : '校验并保存'}</span>
            </button>
          </div>
        </div>
      )}

      {/* 独立开场白编辑抽屉 */}
      {detail && metaDraft && initialStateDraft && (
        <WorldPackOpeningDrawer
          open={openingDrawerOpen}
          openingDraft={openingDraft}
          isNew={openingIsNew}
          resetNonce={openingDrawerResetNonce}
          saveNonce={openingDrawerSaveNonce}
          dirty={openingDirty}
          saving={savingOpening}
          canDelete={(() => {
            const persistedScenarioId =
              detail.openings.find((o) => o.id === openingDraft?.id)?.scenarioId ?? openingDraft?.scenarioId;
            return detail.openings.filter((o) => o.scenarioId === persistedScenarioId).length > 1;
          })()}
          meta={metaDraft}
          scenarios={previewScenarios}
          initialState={initialStateDraft}
          entities={detail.entities}
          globalTextRules={globalTextRules}
          previewWidgetSnapshot={previewWidgetSnapshot}
          colorMode={colorMode}
          onPatch={(patch) => setOpeningDraft((prev) => (prev ? { ...prev, ...patch } : prev))}
          onSave={() => void handleSaveOpening()}
          onDiscard={handleDiscardOpening}
          onDelete={(openingId) => void handleDeleteOpening(openingId)}
          onClose={() => void closeOpeningDrawer()}
        />
      )}

      {/* 右侧轻量抽屉：人物关系编辑 */}
      {relEditing &&
        detail &&
        <WorldPackRelationDrawer
          relation={relEditing}
          isMobile={isMobile}
          isNew={relIsNew}
          dirty={relDirty}
          saving={savingRelation}
          showStoryPhases={Boolean(resolvedCaps?.storyPhases)}
          scenarios={detail.scenarios.map((sc) => ({ id: sc.id, title: sc.title }))}
          suggestions={relationEntitySuggestions}
          onClose={() => void closeRelationEditor()}
          onSave={() => void handleSaveRelation()}
          onDelete={(relationId) => void handleDeleteRelation(relationId)}
          onPatch={(patch) => setRelEditing((prev) => prev ? { ...prev, ...patch } : prev)}
        />
      }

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

      {/* 右侧宽幅抽屉：作品微件代码与实时安全沙盒预览工作台 */}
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
                    {widgetIsNew ? '新建作品微件' : `作品微件 · ${widgetDraft.title}`}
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
                            return { ok: false, error: '作品工坊预览态禁止写入真实存档状态' };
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

      {/* 实时 Lint 体检报告弹窗（26 项契约检查） */}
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
                      {lintReport.infos.length} ｜ 词条 {lintReport.stats.entities} · 数据面板{' '}
                      {lintReport.stats.customModules} · 触发器 {lintReport.stats.storyDirectives}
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
                      全部 {WORLDPACK_LINT_RULE_COUNT} 项静态设定完整度检查均已通过，0 错误、0 警告！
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
                            {formatLintIssueCode(iss.code)}
                          </span>
                          <span>{formatLintIssueMessage(iss.targetLabel)}</span>
                          {renderLintJumpButton(iss)}
                        </div>
                        <div className="mt-1" style={{ color: 'var(--text-main)' }}>
                          {formatLintIssueMessage(iss.message)}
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
                            {formatLintIssueCode(iss.code)}
                          </span>
                          <span>{formatLintIssueMessage(iss.targetLabel)}</span>
                          {renderLintJumpButton(iss)}
                        </div>
                        <div className="mt-1" style={{ color: 'var(--text-secondary)' }}>
                          {formatLintIssueMessage(iss.message)}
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
                            {formatLintIssueCode(iss.code)}
                          </span>
                          <span>{formatLintIssueMessage(iss.targetLabel)}</span>
                          {renderLintJumpButton(iss)}
                        </div>
                        <div className="mt-1" style={{ color: 'var(--text-muted)' }}>
                          {formatLintIssueMessage(iss.message)}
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
      <DialogModal
        open={Boolean(openingOrderGate)}
        onClose={() => settleOpeningOrderGate('cancel')}
        title="开场白排序有未保存修改"
        size="sm"
        footer={
          <>
            <button type="button" className="df-btn h-9 px-3 text-xs" onClick={() => settleOpeningOrderGate('cancel')}>
              取消
            </button>
            <button
              type="button"
              className="df-btn h-9 px-3 text-xs"
              style={{ color: 'var(--accent-danger)' }}
              disabled={reorderingOpening}
              onClick={() => settleOpeningOrderGate('discard')}
            >
              放弃排序并继续
            </button>
            <button
              type="button"
              className="df-btn-primary h-9 px-3 text-xs"
              disabled={reorderingOpening}
              onClick={() => settleOpeningOrderGate('save')}
            >
              {reorderingOpening ? '保存中…' : '保存排序并继续'}
            </button>
          </>
        }
      >
        <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
          当前开场白排序有未保存修改，需先保存或放弃后再{openingOrderGate?.actionLabel || '继续'}。
        </p>
      </DialogModal>

      {confirmDialog}
    </main>
  );
};
