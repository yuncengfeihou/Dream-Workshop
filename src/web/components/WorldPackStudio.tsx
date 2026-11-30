import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  Calendar,
  Check,
  CheckCircle2,
  Code2,
  Copy,
  Eye,
  Flag,
  GitFork,
  Layers,
  Palette,
  Plus,
  Puzzle,
  RefreshCw,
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
import { hasVolatileCondition, resolveWorldCapabilities } from '../../shared/world-capabilities.js';
import type { WorldPackLintReport } from '../../shared/worldpack-linter.js';
import { buildWidgetSnapshot } from '../../shared/widget-sdk.js';
import { BUILTIN_WIDGET_TEMPLATES } from '../../shared/widget-templates.js';
import { estimateTokens, formatTokens } from '../../shared/tokens.js';
import { api, type WorldPackDetailPayload, type WorldPackListItem } from '../api.js';
import { ConditionSpecEditor } from './ConditionSpecEditor.js';
import { CustomModulesEditor } from './CustomModulesEditor.js';
import { DfSelect } from './DfSelect.js';
import { ProseRenderer } from './ProseRenderer.js';
import { formatEventBadge } from './SandboxDrawer.js';
import { SandboxWidgetFrame } from './SandboxWidgetFrame.js';
import { StoryDirectivesEditor } from './StoryDirectivesEditor.js';
import { WorldPackCapabilitiesPanel } from './WorldPackCapabilitiesPanel.js';

interface Props {
  isMobile?: boolean;
  worldpacks: WorldPackListItem[];
  preferredWorldPackId?: string | null;
  preferredNonce?: number;
  activeWorldPackId?: string;
  activeSaveId?: string;
  liveState?: LiveWorldState;
  resolvedTheme: ResolvedUiTheme;
  colorMode: UiColorMode;
  onWorldPackChanged: () => Promise<void>;
  onNotice?: (notice: PipelineNotice) => void;
}

type StudioTab =
  | 'entities'
  | 'capabilities'
  | 'directives'
  | 'directory'
  | 'relations'
  | 'openings'
  | 'widgets'
  | 'meta';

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

const TIER_LABELS: Record<string, string> = {
  core: '核心',
  vip: '重要',
  promoted: '帮手',
  minor: '龙套',
};

function splitList(raw: string): string[] {
  return raw
    .split(/[，,\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export const WorldPackStudio: React.FC<Props> = ({
  isMobile = false,
  worldpacks,
  preferredWorldPackId,
  preferredNonce,
  activeWorldPackId,
  activeSaveId,
  liveState,
  resolvedTheme,
  colorMode,
  onWorldPackChanged,
  onNotice,
}) => {
  const [selectedWpId, setSelectedWpId] = useState<string>(activeWorldPackId || worldpacks[0]?.id || '');
  const [tab, setTab] = useState<StudioTab>('entities');
  const [mobileEntityView, setMobileEntityView] = useState<'list' | 'detail'>('list');
  const [mobileOpeningView, setMobileOpeningView] = useState<'list' | 'detail'>('list');
  const [mobileWidgetView, setMobileWidgetView] = useState<'list' | 'detail'>('list');

  useEffect(() => {
    setMobileEntityView('list');
    setMobileOpeningView('list');
    setMobileWidgetView('list');
  }, [tab, selectedWpId]);

  useEffect(() => {
    if (!preferredWorldPackId) return;
    setSelectedWpId(preferredWorldPackId);
    // 仅在书架主动点名某作品时切换；后续列表刷新不得覆盖用户手动选择
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preferredWorldPackId, preferredNonce]);
  const [detail, setDetail] = useState<WorldPackDetailPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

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

  // Directory preview tab state
  const [dirSourceSave, setDirSourceSave] = useState(true);
  const [dirRegion, setDirRegion] = useState<string>('');
  const [dirPhase, setDirPhase] = useState<string>('');
  const [dirPreview, setDirPreview] = useState<{
    source: string;
    currentRegion: string;
    phase: number;
    location: string;
    chars: number;
    estTokens: number;
    text: string;
  } | null>(null);
  const [dirLoading, setDirLoading] = useState(false);
  const [copiedDir, setCopiedDir] = useState(false);

  // Relations tab state
  const [relSearch, setRelSearch] = useState('');
  const [relAutoOnly, setRelAutoOnly] = useState(false);
  const [relEditing, setRelEditing] = useState<WorldPackRelation | null>(null);
  const [relIsNew, setRelIsNew] = useState(false);

  // Openings tab state
  const [selectedOpeningId, setSelectedOpeningId] = useState<string | null>(null);
  const [openingDraft, setOpeningDraft] = useState<WorldPackOpening | null>(null);
  const [openingIsNew, setOpeningIsNew] = useState(false);

  // Meta tab state
  const [metaDraft, setMetaDraft] = useState<WorldPackMeta | null>(null);
  const [savingMeta, setSavingMeta] = useState(false);

  // Realtime Lint state (D-4)
  const [lintReport, setLintReport] = useState<WorldPackLintReport | null>(null);
  const [lintLoading, setLintLoading] = useState(false);
  const [lintPanelOpen, setLintPanelOpen] = useState(false);

  // Widgets tab state (P4.1/P4.2)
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
  const dirSeqRef = useRef(0);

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
  }, [selectedWidgetId, widgetIsNew]);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 2400);
  };

  useEffect(() => {
    if (!selectedWpId && (activeWorldPackId || worldpacks[0]?.id)) {
      setSelectedWpId(activeWorldPackId || worldpacks[0].id);
    }
  }, [activeWorldPackId, worldpacks, selectedWpId]);

  const runLintCheck = useCallback(
    async (
      wpId: string,
      draft?: {
        meta?: Partial<WorldPackMeta>;
        entity?: WorldPackEntity;
        opening?: WorldPackOpening;
        relation?: WorldPackRelation;
      },
    ): Promise<WorldPackLintReport | null> => {
      if (!wpId) return null;
      setLintLoading(true);
      try {
        const { report } = await api.lintWorldPack(wpId, draft);
        setLintReport(report);
        return report;
      } catch (err) {
        pushError('契约体检', '执行 WorldPack 体检失败', err);
        return null;
      } finally {
        setLintLoading(false);
      }
    },
    [pushError],
  );

  const loadWorldPack = async (wpId: string, preserveSelection = true) => {
    if (!wpId) return;
    const seq = ++wpLoadSeqRef.current;
    setLoading(true);
    try {
      const res = await api.getWorldPack(wpId);
      if (seq !== wpLoadSeqRef.current) return;
      setDetail(res);
      setMetaDraft(structuredClone(res.meta));
      void api
        .lintWorldPack(wpId)
        .then(({ report }) => {
          if (seq === wpLoadSeqRef.current) setLintReport(report);
        })
        .catch(() => undefined);
      if (!preserveSelection || !selectedEntityId || !res.entities.some((e) => e.id === selectedEntityId)) {
        const first = res.entities[0] || null;
        setSelectedEntityId(first?.id || null);
        setEntityDraft(first ? structuredClone(first) : null);
        setIsNewEntity(false);
      } else {
        const cur = res.entities.find((e) => e.id === selectedEntityId);
        if (cur) setEntityDraft(structuredClone(cur));
      }
      if (!preserveSelection || !selectedOpeningId || !res.openings.some((o) => o.id === selectedOpeningId)) {
        const firstOp = res.openings[0] || null;
        setSelectedOpeningId(firstOp?.id || null);
        setOpeningDraft(firstOp ? structuredClone(firstOp) : null);
        setOpeningIsNew(false);
      }
      const exts = res.meta.uiExtensions || [];
      if (!preserveSelection || !selectedWidgetId || !exts.some((w) => w.id === selectedWidgetId)) {
        const firstExt = exts[0] || null;
        setSelectedWidgetId(firstExt?.id || null);
        setWidgetDraft(firstExt ? structuredClone(firstExt) : null);
        setWidgetIsNew(false);
      } else {
        const curExt = exts.find((w) => w.id === selectedWidgetId);
        if (curExt) setWidgetDraft(structuredClone(curExt));
      }
    } catch (err) {
      if (seq !== wpLoadSeqRef.current) return;
      pushError('世界百科工坊', '读取世界包失败', err);
    } finally {
      if (seq === wpLoadSeqRef.current) setLoading(false);
    }
  };

  useEffect(() => {
    if (selectedWpId) void loadWorldPack(selectedWpId, false);
  }, [selectedWpId]);

  const loadDirectoryPreview = async () => {
    if (!selectedWpId) return;
    const seq = ++dirSeqRef.current;
    setDirLoading(true);
    try {
      const res = await api.previewWorldPackDirectory(selectedWpId, {
        saveId: dirSourceSave && activeSaveId && selectedWpId === activeWorldPackId ? activeSaveId : undefined,
        region: dirRegion || undefined,
        phase: dirPhase ? Number(dirPhase) : undefined,
      });
      if (seq !== dirSeqRef.current) return;
      setDirPreview(res);
    } catch (err) {
      if (seq !== dirSeqRef.current) return;
      pushError('L2 活体目录', '预览目录失败', err);
    } finally {
      if (seq === dirSeqRef.current) setDirLoading(false);
    }
  };

  useEffect(() => {
    if (tab === 'directory' && selectedWpId) {
      void loadDirectoryPreview();
    }
  }, [tab, selectedWpId, dirSourceSave, dirRegion, dirPhase]);

  const allRegions = useMemo(() => {
    if (!detail) return [];
    const set = new Set<string>();
    for (const r of detail.meta.regions || []) if (r.name) set.add(r.name);
    for (const e of detail.entities) if (e.region) set.add(e.region);
    return [...set];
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

  const widgetDirty = useMemo(() => {
    if (!widgetDraft) return false;
    if (widgetIsNew) return true;
    const saved = (detail?.meta.uiExtensions || []).find((w) => w.id === selectedWidgetId);
    return saved ? JSON.stringify(widgetDraft) !== JSON.stringify(saved) : false;
  }, [widgetDraft, widgetIsNew, detail?.meta.uiExtensions, selectedWidgetId]);

  const metaDirty = useMemo(() => {
    if (!metaDraft || !detail) return false;
    return JSON.stringify(metaDraft) !== JSON.stringify(detail.meta);
  }, [metaDraft, detail]);

  const handleSelectWorldPack = (nextId: string) => {
    if (nextId === selectedWpId) return;
    if (entityDirty || openingDirty || widgetDirty || metaDirty) {
      if (!window.confirm('当前世界包有未保存的编辑草稿，确认放弃并切换世界包？')) return;
    }
    setSelectedWpId(nextId);
  };

  const matchedLiveChar = useMemo(() => {
    if (!entityDraft || !liveState || selectedWpId !== activeWorldPackId) return null;
    for (const name of entityDraft.mvuNames) {
      if (liveState.characters[name]) return { name, data: liveState.characters[name], tombstone: null };
      const tomb = liveState.tombstones.find((t) => t.startsWith(name));
      if (tomb) return { name, data: null, tombstone: tomb };
    }
    return null;
  }, [entityDraft, liveState, selectedWpId, activeWorldPackId]);

  const handleSaveEntity = async () => {
    if (!entityDraft || !selectedWpId) return;
    setSavingEntity(true);
    try {
      const payload: WorldPackEntity = {
        ...entityDraft,
        constant: entityDraft.activationPolicy === 'always',
      };
      // D-4：保存前实时调用 /api/worldpacks/:id/lint 体检防错
      const preLint = await runLintCheck(selectedWpId, {
        ...(metaDirty && metaDraft ? { meta: metaDraft } : {}),
        entity: payload,
      });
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
        ? await api.createWorldPackEntity(selectedWpId, payload)
        : await api.updateWorldPackEntity(selectedWpId, entityDraft.id, payload);
      setIsNewEntity(false);
      setSelectedEntityId(res.entity.id);
      await loadWorldPack(selectedWpId, true);
      await onWorldPackChanged();
      const warnSuffix =
        preLint && preLint.warnings.length > 0 ? `（另有 ${preLint.warnings.length} 条体检建议）` : '';
      showToast(`已保存词条「${res.entity.comment}」${warnSuffix}`);
    } catch (err) {
      pushError('世界设定', '保存词条失败', err);
    } finally {
      setSavingEntity(false);
    }
  };

  const handleDeleteEntity = async () => {
    if (!entityDraft || !selectedWpId || isNewEntity) return;
    if (!window.confirm(`确认删除词条「${entityDraft.comment}」？此操作会从作品中移除该设定。`)) return;
    try {
      await api.deleteWorldPackEntity(selectedWpId, entityDraft.id);
      setSelectedEntityId(null);
      setEntityDraft(null);
      setMobileEntityView('list');
      await loadWorldPack(selectedWpId, false);
      await onWorldPackChanged();
      showToast('已删除词条');
    } catch (err) {
      pushError('世界设定', '删除词条失败', err);
    }
  };

  const handleSaveRelation = async () => {
    if (!relEditing || !selectedWpId) return;
    try {
      if (relIsNew) {
        await api.createWorldPackRelation(selectedWpId, relEditing);
      } else {
        await api.updateWorldPackRelation(selectedWpId, relEditing.id, relEditing);
      }
      setRelEditing(null);
      setRelIsNew(false);
      await loadWorldPack(selectedWpId, true);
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
      await loadWorldPack(selectedWpId, true);
      await onWorldPackChanged();
      showToast('已删除关系边');
    } catch (err) {
      pushError('世界百科工坊', '删除关系边失败', err);
    }
  };

  const handleSaveOpening = async () => {
    if (!openingDraft || !selectedWpId) return;
    try {
      const res = openingIsNew
        ? await api.createWorldPackOpening(selectedWpId, openingDraft)
        : await api.updateWorldPackOpening(selectedWpId, openingDraft.id, openingDraft);
      setOpeningIsNew(false);
      setSelectedOpeningId(res.opening.id);
      await loadWorldPack(selectedWpId, true);
      await onWorldPackChanged();
      showToast(`已保存开场白「${res.opening.title}」`);
    } catch (err) {
      pushError('世界百科工坊', '保存开场白失败', err);
    }
  };

  const handleDeleteOpening = async (opId: string) => {
    if (!selectedWpId || !window.confirm('确认删除此条开场白？')) return;
    try {
      await api.deleteWorldPackOpening(selectedWpId, opId);
      setSelectedOpeningId(null);
      setMobileOpeningView('list');
      await loadWorldPack(selectedWpId, false);
      await onWorldPackChanged();
      showToast('已删除开场白');
    } catch (err) {
      pushError('世界设定', '删除开场白失败', err);
    }
  };

  const handleSaveMeta = async () => {
    if (!metaDraft || !selectedWpId) return;
    setSavingMeta(true);
    try {
      // D-4：保存前实时调用 /api/worldpacks/:id/lint 体检防错
      const preLint = await runLintCheck(selectedWpId, { meta: metaDraft });
      if (preLint && !preLint.ok) {
        setLintPanelOpen(true);
        pushError(
          '保存前体检拦截',
          `发现 ${preLint.errors.length} 项契约错误，请修正后再保存`,
          preLint.errors.map((e) => e.message).join('；'),
        );
        return;
      }
      await api.updateWorldPackMeta(selectedWpId, metaDraft);
      await loadWorldPack(selectedWpId, true);
      await onWorldPackChanged();
      const warnSuffix =
        preLint && preLint.warnings.length > 0 ? `（另有 ${preLint.warnings.length} 条体检建议）` : '';
      showToast(`已保存世界包配置${warnSuffix}`);
    } catch (err) {
      pushError('世界百科工坊', '保存世界包配置失败', err);
    } finally {
      setSavingMeta(false);
    }
  };

  const persistUiExtensions = async (nextList: WorldPackUiExtension[], toastMsg: string, nextFocusId?: string | null) => {
    if (!selectedWpId) return;
    setSavingWidget(true);
    try {
      await api.updateWorldPackMeta(selectedWpId, { uiExtensions: nextList });
      if (nextFocusId !== undefined) setSelectedWidgetId(nextFocusId);
      setWidgetIsNew(false);
      await loadWorldPack(selectedWpId, true);
      await onWorldPackChanged();
      showToast(toastMsg);
    } catch (err) {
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
    const normalized: WorldPackUiExtension = {
      ...widgetDraft,
      id: cleanId,
      title: widgetDraft.title.trim(),
      matchTag: widgetDraft.slot === 'inline_widget' ? widgetDraft.matchTag?.trim() : undefined,
      enabled: widgetDraft.enabled !== false,
    };
    const existing = detail.meta.uiExtensions || [];
    const idx = existing.findIndex((w) => w.id === (widgetIsNew ? cleanId : selectedWidgetId || cleanId));
    const nextList = [...existing];
    if (idx >= 0) nextList[idx] = normalized;
    else nextList.push(normalized);
    await persistUiExtensions(nextList, `已保存沙盒微件「${normalized.title}」`, normalized.id);
  };

  const handleDeleteWidget = async (extId: string) => {
    if (!detail || !window.confirm('确认移除此扩展微件？')) return;
    const nextList = (detail.meta.uiExtensions || []).filter((w) => w.id !== extId);
    setMobileWidgetView('list');
    await persistUiExtensions(nextList, '已移除扩展微件', nextList[0]?.id || null);
  };

  const handleInstallTemplateWidget = async (tplExt: WorldPackUiExtension) => {
    if (!detail) return;
    const existing = detail.meta.uiExtensions || [];
    const existsIdx = existing.findIndex((w) => w.id === tplExt.id);
    const nextList = [...existing];
    if (existsIdx >= 0) nextList[existsIdx] = tplExt;
    else nextList.push(tplExt);
    await persistUiExtensions(nextList, `已载入参考微件「${tplExt.title}」`, tplExt.id);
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

  const studioTabs: Array<{ id: StudioTab; label: string; icon: React.ComponentType<{ className?: string }>; count?: number }> = [
    { id: 'entities', label: '设定词条', icon: Layers, count: detail?.entities.length },
    { id: 'capabilities', label: '能力与模块', icon: Sliders, count: metaDraft?.customModules?.length || 0 },
    { id: 'directives', label: '指令与结局', icon: Flag, count: metaDraft?.storyDirectives?.length || 0 },
    { id: 'directory', label: '注入预览', icon: Eye },
    { id: 'relations', label: '关系网', icon: GitFork, count: detail?.relations.length },
    { id: 'openings', label: '开场白', icon: BookOpen, count: detail?.openings.length },
    { id: 'widgets', label: '扩展微件', icon: Puzzle, count: detail?.meta.uiExtensions?.length || 0 },
    { id: 'meta', label: '世界规则', icon: Palette },
  ];

  const handleManualLintClick = async () => {
    if (!selectedWpId) return;
    await runLintCheck(selectedWpId, {
      ...(metaDirty && metaDraft ? { meta: metaDraft } : {}),
      ...(entityDirty && entityDraft
        ? { entity: { ...entityDraft, constant: entityDraft.activationPolicy === 'always' } }
        : {}),
    });
    setLintPanelOpen(true);
  };

  return (
    <main className="df-canvas relative flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* 单行紧凑作品切换条 */}
      <div
        className="flex shrink-0 items-center justify-between gap-2 border-b px-3 py-2 sm:px-5"
        style={{ background: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex min-w-0 flex-1 items-center gap-2.5 sm:flex-initial">
          <DfSelect
            value={selectedWpId}
            onChange={handleSelectWorldPack}
            variant="subtle"
            size="sm"
            className="min-w-0 flex-1 font-medium sm:w-72 sm:flex-initial"
            minMenuWidth={240}
            options={worldpacks.map((wp) => ({
              value: wp.id,
              label: wp.title,
              badge: `${wp.entityCount}条`,
              description: `${wp.genre} · ${wp.relationCount}条关系`,
            }))}
          />
          <span className="hidden text-[11px] md:inline" style={{ color: 'var(--text-muted)' }}>
            修改即时生效并与当前存档状态对照
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {toast && (
            <span
              className="df-fade-in hidden items-center gap-1 rounded-full px-3 py-1 text-xs font-medium sm:inline-flex"
              style={{ background: 'var(--accent-secondary-soft)', color: 'var(--accent-secondary)' }}
            >
              <Check className="h-3.5 w-3.5" />
              <span>{toast}</span>
            </span>
          )}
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
            title="调用 /api/worldpacks/:id/lint 实时检查契约完整性"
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
                  ? '实时体检'
                  : !lintReport.ok
                    ? `${lintReport.errors.length} 项错误`
                    : lintReport.warnings.length > 0
                      ? `${lintReport.warnings.length} 条建议`
                      : '体检通过'}
            </span>
          </button>
          <button
            type="button"
            onClick={() => selectedWpId && void loadWorldPack(selectedWpId, true)}
            className={`df-btn h-8 text-xs ${isMobile ? 'w-8 p-0' : 'px-2.5'}`}
            title="刷新作品设定"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">刷新</span>
          </button>
        </div>
      </div>

      {/* 子标签栏 */}
      <div
        className="df-hscroll flex shrink-0 items-center gap-0.5 border-b px-3 sm:px-4"
        style={{ background: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
      >
        {studioTabs.map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className="flex shrink-0 items-center gap-1 whitespace-nowrap border-b-2 px-2.5 py-2.5 text-xs font-medium transition-colors"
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
            </button>
          );
        })}
      </div>

      {/* ==================== TAB 1: 设定词条 ==================== */}
      {tab === 'entities' && detail && (
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {/* 左侧筛选与列表 */}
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
            <div className="space-y-2 border-b p-3" style={{ borderColor: 'var(--border-subtle)' }}>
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
                  onClick={() => {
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
                  className="df-btn-primary shrink-0 px-2.5 py-1.5 text-xs"
                  title="新增设定词条"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>新建</span>
                </button>
              </div>

              <div className="grid grid-cols-3 gap-1">
                {(['all', 'character', 'institution', 'scene_geo', 'item', 'event', 'secret', 'rule', 'culture'] as const).map(
                  (cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setEntCategory(cat)}
                      className="inline-flex h-6 items-center justify-center rounded-md px-1.5 text-[10.5px] font-medium transition-colors"
                      style={{
                        background: entCategory === cat ? 'var(--accent-primary-soft)' : 'var(--bg-elevated)',
                        color: entCategory === cat ? 'var(--accent-primary)' : 'var(--text-muted)',
                      }}
                    >
                      {cat === 'all' ? '全部' : CATEGORY_LABELS[cat]}
                    </button>
                  ),
                )}
              </div>

              <div className="grid grid-cols-2 gap-1.5 text-[11px]">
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
                    { value: 'all', label: '全部触发方式' },
                    { value: 'always', label: '常驻' },
                    { value: 'auto', label: '自动' },
                    { value: 'semantic', label: '按需' },
                  ]}
                />
              </div>
              <div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                显示 {filteredEntities.length} / {detail.entities.length} 条词条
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

          {/* 右侧词条详卡编辑区 */}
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
                      <h2 className="text-base font-bold">{isNewEntity ? '新设定词条' : entityDraft.comment}</h2>
                      <span className="rounded px-2 py-0.5 font-mono text-[10px]" style={{ background: 'var(--bg-elevated)', color: 'var(--text-muted)' }}>
                        {entityDraft.id}
                      </span>
                    </div>
                    <p className="mt-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      仅填写出身、性格底色与恒定设定，易变的身份与后期进展将由剧情自动演进
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {!isNewEntity && (
                      <button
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

                {/* 同屏对照：当前存档实时状态 */}
                {matchedLiveChar && (
                  <div
                    className="df-card p-3.5 sm:p-4"
                    style={{
                      borderColor: matchedLiveChar.tombstone
                        ? 'var(--accent-danger)'
                        : 'var(--accent-secondary)',
                      background: matchedLiveChar.tombstone
                        ? 'var(--accent-danger-soft)'
                        : 'var(--accent-secondary-soft)',
                    }}
                  >
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs font-semibold">
                      <span
                        className="flex items-center gap-1.5"
                        style={{
                          color: matchedLiveChar.tombstone
                            ? 'var(--accent-danger)'
                            : 'var(--accent-secondary)',
                        }}
                      >
                        <Sparkles className="h-3.5 w-3.5 shrink-0" />
                        <span>
                          当前存档实时状态 · {matchedLiveChar.name}
                        </span>
                      </span>
                      {matchedLiveChar.data && (
                        <span className="rounded-full px-2 py-0.5 text-[10px]" style={{ background: 'var(--bg-page)' }}>
                          {matchedLiveChar.data.status} · {TIER_LABELS[matchedLiveChar.data.tier] || matchedLiveChar.data.tier}
                        </span>
                      )}
                    </div>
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

                {/* 核心元数据表单 */}
                <div className="df-card space-y-4 p-3.5 text-xs sm:p-5">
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
                        onChange={(e) => setEntityDraft({ ...entityDraft, region: e.target.value || undefined })}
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
                          onChange={(e) => setEntityDraft({ ...entityDraft, minPhase: Number(e.target.value) || 1 })}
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

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <label className="flex flex-col gap-1.5">
                      <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
                        关联角色名（逗号分隔）
                      </span>
                      <input
                        value={entityDraft.mvuNames.join(', ')}
                        onChange={(e) => setEntityDraft({ ...entityDraft, mvuNames: splitList(e.target.value) })}
                        className="df-input w-full px-3 py-1.5 text-xs"
                      />
                    </label>
                    <label className="flex flex-col gap-1.5">
                      <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
                        别名与称谓
                      </span>
                      <input
                        value={entityDraft.aliases.join(', ')}
                        onChange={(e) => setEntityDraft({ ...entityDraft, aliases: splitList(e.target.value) })}
                        className="df-input w-full px-3 py-1.5 text-xs"
                      />
                    </label>
                    <label className="flex flex-col gap-1.5">
                      <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
                        关联地点（到达自动触发）
                      </span>
                      <input
                        value={(entityDraft.attachedLocations || []).join(', ')}
                        onChange={(e) =>
                          setEntityDraft({ ...entityDraft, attachedLocations: splitList(e.target.value) })
                        }
                        className="df-input w-full px-3 py-1.5 text-xs"
                      />
                    </label>
                  </div>

                  {/* 解锁条件（D-4 升级为完整 ConditionSpec 可视化编辑器） */}
                  <div className="space-y-2">
                    <ConditionSpecEditor
                      label="解锁条件（triggers · 留空则无门槛）"
                      description="支持天数/阶段/大区/四作用域数值/模块键值与列表/角色生死/动态实体/前置指令与深度 1 的 OR 分支。"
                      value={entityDraft.triggers}
                      onChange={(nextTriggers) => setEntityDraft({ ...entityDraft, triggers: nextTriggers })}
                      meta={metaDraft || detail.meta}
                    />
                    {(entityDraft.activationPolicy === 'always' || entityDraft.constant) &&
                      hasVolatileCondition(entityDraft.triggers) && (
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
                </div>
              </div>
            )}
            </div>
          </div>
        </div>
      )}

      {/* ==================== TAB 1B: 能力总控与自定义模块 (D-4) ==================== */}
      {tab === 'capabilities' && metaDraft && (
        <div className="flex-1 overflow-y-auto p-3 sm:p-6">
          <div className="mx-auto max-w-5xl space-y-5 text-xs sm:space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div>
                <h2 className="text-base font-bold">能力总控与自定义状态模块</h2>
                <p className="mt-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  保存前自动执行实时契约体检（/api/worldpacks/:id/lint），存在错误将拦截并定位提示
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={lintLoading}
                  onClick={() => void handleManualLintClick()}
                  className="df-btn px-3 py-2 text-xs"
                >
                  <ShieldCheck className="h-3.5 w-3.5" />
                  <span>预览体检</span>
                </button>
                <button
                  type="button"
                  disabled={savingMeta}
                  onClick={() => void handleSaveMeta()}
                  className="df-btn-primary px-4 py-2 text-xs"
                >
                  <Save className="h-3.5 w-3.5" />
                  <span>{savingMeta ? '校验并保存中…' : '校验并保存配置'}</span>
                </button>
              </div>
            </div>

            <WorldPackCapabilitiesPanel meta={metaDraft} onChange={setMetaDraft} />
            <CustomModulesEditor meta={metaDraft} onChange={setMetaDraft} />
          </div>
        </div>
      )}

      {/* ==================== TAB 1C: 条件核与指令 / 多结局配置器 (D-4) ==================== */}
      {tab === 'directives' && metaDraft && (
        <div className="flex-1 overflow-y-auto p-3 sm:p-6">
          <div className="mx-auto max-w-5xl space-y-5 text-xs sm:space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div>
                <h2 className="text-base font-bold">条件核与指令 / 多结局配置器</h2>
                <p className="mt-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  纯声明式 ConditionSpec（零脚本）驱动日程、阶段跃迁、规则阈值与互斥多结局，保存前自动执行循环依赖与引用体检
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={lintLoading}
                  onClick={() => void handleManualLintClick()}
                  className="df-btn px-3 py-2 text-xs"
                >
                  <ShieldCheck className="h-3.5 w-3.5" />
                  <span>预览体检</span>
                </button>
                <button
                  type="button"
                  disabled={savingMeta}
                  onClick={() => void handleSaveMeta()}
                  className="df-btn-primary px-4 py-2 text-xs"
                >
                  <Save className="h-3.5 w-3.5" />
                  <span>{savingMeta ? '校验并保存中…' : '校验并保存指令'}</span>
                </button>
              </div>
            </div>

            {!resolveWorldCapabilities(metaDraft).directives && (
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
                  className="df-btn h-7 px-3 text-[11px] font-semibold"
                  style={{ background: 'var(--accent-primary)', color: 'var(--accent-primary-contrast)' }}
                >
                  立即开启指令能力
                </button>
              </div>
            )}

            <StoryDirectivesEditor meta={metaDraft} onChange={setMetaDraft} />
          </div>
        </div>
      )}

      {/* ==================== TAB 2: 注入目录预览 ==================== */}
      {tab === 'directory' && detail && (
        <div className="flex-1 overflow-y-auto p-3 sm:p-6">
          <div className="mx-auto max-w-5xl space-y-4">
            <div className="df-card flex flex-wrap items-end justify-between gap-3 p-3.5 text-xs sm:p-4">
              <div className="grid w-full grid-cols-1 gap-3 sm:flex sm:w-auto sm:flex-wrap sm:items-end">
                <div className="flex flex-col gap-1.5">
                  <span className="block text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                    状态来源
                  </span>
                  <DfSelect
                    value={dirSourceSave ? 'save' : 'initial'}
                    onChange={(val) => setDirSourceSave(val === 'save')}
                    size="sm"
                    className="w-full sm:w-52"
                    minMenuWidth={240}
                    options={[
                      {
                        value: 'save',
                        label: '当前存档实时状态',
                        description: '含人物升迁、已故与新增角色',
                        disabled: !activeSaveId || selectedWpId !== activeWorldPackId,
                      },
                      { value: 'initial', label: '作品初始状态' },
                    ]}
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <span className="block text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                    模拟大区
                  </span>
                  <DfSelect
                    value={dirRegion}
                    onChange={setDirRegion}
                    size="sm"
                    className="w-full sm:w-44"
                    options={[
                      { value: '', label: '自动按当前地点解析' },
                      { value: '__ALL__', label: '全区（不过滤）' },
                      ...allRegions.map((r) => ({ value: r, label: r })),
                    ]}
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <span className="block text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                    模拟阶段
                  </span>
                  <DfSelect
                    value={dirPhase}
                    onChange={setDirPhase}
                    size="sm"
                    className="w-full sm:w-40"
                    options={[
                      { value: '', label: '当前真实阶段' },
                      ...Object.entries(detail.meta.phaseNames).map(([p, name]) => ({
                        value: p,
                        label: `第${p}阶段 · ${name}`,
                      })),
                    ]}
                  />
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  onClick={() => void loadDirectoryPreview()}
                  className="df-btn px-3 py-1.5 text-xs"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${dirLoading ? 'animate-spin' : ''}`} />
                  <span>刷新预览</span>
                </button>
                {dirPreview && (
                  <button
                    onClick={() => {
                      void navigator.clipboard?.writeText(dirPreview.text);
                      setCopiedDir(true);
                      setTimeout(() => setCopiedDir(false), 1500);
                    }}
                    className="df-btn-primary px-3 py-1.5 text-xs"
                  >
                    {copiedDir ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    <span>{copiedDir ? '已复制' : '复制全文'}</span>
                  </button>
                )}
              </div>
            </div>

            {dirPreview && (
              <div className="df-card overflow-hidden">
                <div
                  className="flex flex-wrap items-center justify-between gap-2 border-b px-3.5 py-2.5 text-xs sm:px-4"
                  style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className="rounded-full px-2.5 py-0.5 text-[10px] font-semibold"
                      style={{ background: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' }}
                    >
                      当前大区：{dirPreview.currentRegion || '全区/通用'}
                    </span>
                    <span style={{ color: 'var(--text-muted)' }}>
                      地点：{dirPreview.location} · 第{dirPreview.phase}阶段
                    </span>
                  </div>
                  <span className="font-mono text-[11px]" style={{ color: 'var(--accent-secondary)' }}>
                    ~{dirPreview.estTokens.toLocaleString()} tok
                  </span>
                </div>
                <pre
                  className="max-h-[64vh] overflow-auto whitespace-pre-wrap p-3.5 font-mono text-xs leading-relaxed sm:p-5"
                  style={{ color: 'var(--text-main)' }}
                >
                  {dirPreview.text}
                </pre>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ==================== TAB 3: 关系网 ==================== */}
      {tab === 'relations' && detail && (
        <div className="flex-1 overflow-y-auto p-3 sm:p-6">
          <div className="mx-auto max-w-5xl space-y-4">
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
              <div className="df-card df-fade-in space-y-3 p-4 text-xs" style={{ borderColor: 'var(--border-strong)' }}>
                <div className="font-semibold" style={{ color: 'var(--accent-primary)' }}>
                  {relIsNew ? '新建关系' : '编辑关系'}
                </div>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-4">
                  <input
                    value={relEditing.fromName}
                    onChange={(e) => setRelEditing({ ...relEditing, fromName: e.target.value })}
                    placeholder="角色 A"
                    className="df-input px-2.5 py-1.5 text-xs"
                  />
                  <input
                    value={relEditing.toName}
                    onChange={(e) => setRelEditing({ ...relEditing, toName: e.target.value })}
                    placeholder="角色 B"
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
                      onChange={(e) => setRelEditing({ ...relEditing, minPhase: Number(e.target.value) || 1 })}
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
                    onClick={() => {
                      setRelEditing(null);
                      setRelIsNew(false);
                    }}
                    className="df-btn px-3 py-1.5 text-xs"
                  >
                    取消
                  </button>
                  <button onClick={() => void handleSaveRelation()} className="df-btn-primary px-4 py-1.5 text-xs">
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

      {/* ==================== TAB 4: 开场白 ==================== */}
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
              onClick={() => {
                const fresh: WorldPackOpening = {
                  id: `opening_${Date.now().toString(36)}`,
                  title: '新开场白',
                  description: '开局简介',
                  content: '〔时空 · 地点 · 天气〕\n在这里书写开篇正文……',
                };
                setOpeningIsNew(true);
                setSelectedOpeningId(fresh.id);
                setOpeningDraft(fresh);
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
                    <div className="text-xs font-semibold" style={{ color: active ? 'var(--accent-primary)' : 'var(--text-main)' }}>
                      {op.title}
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
                    onClick={() => void handleSaveOpening()}
                    className="df-btn-primary h-7 px-3 text-[11px]"
                  >
                    保存
                  </button>
                )}
              </div>
            )}

            <div className={isMobile ? 'flex-1 overflow-y-auto p-3' : ''}>
            {openingDraft && (
              <div className="mx-auto grid max-w-6xl grid-cols-1 gap-4 sm:gap-5 lg:grid-cols-2">
                <div className="df-card space-y-3 p-4 text-xs sm:p-5">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-bold">{openingIsNew ? '新建开场白' : '编辑开场白'}</h3>
                    <div className="flex gap-2">
                      {!openingIsNew && detail.openings.length > 1 && (
                        <button
                          onClick={() => void handleDeleteOpening(openingDraft.id)}
                          className="df-btn px-2.5 py-1 text-xs"
                          style={{ color: 'var(--accent-danger)' }}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                      {!isMobile && (
                        <button onClick={() => void handleSaveOpening()} className="df-btn-primary px-3.5 py-1.5 text-xs">
                          <Save className="h-3.5 w-3.5" />
                          <span>保存</span>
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

                <div className="df-chapter-card p-4 sm:p-6">
                  <div className="mb-4 text-xs font-semibold tracking-wider" style={{ color: 'var(--accent-primary)' }}>
                    实时排版预览
                  </div>
                  <ProseRenderer
                    prose={openingDraft.content}
                    explicitSkills={detail.meta.explicitSkills}
                    textRules={detail.meta.textRules}
                    uiExtensions={detail.meta.uiExtensions}
                    widgetSnapshotBase={previewWidgetSnapshot || undefined}
                    colorMode={colorMode}
                  />
                </div>
              </div>
            )}
            </div>
          </div>
        </div>
      )}

      {/* ==================== TAB 5: 扩展微件 ==================== */}
      {tab === 'widgets' && detail && (
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {/* 左侧已启用微件与内置范本 */}
          <div
            className={`${
              isMobile
                ? mobileWidgetView === 'list'
                  ? 'flex w-full flex-1 flex-col overflow-hidden'
                  : 'hidden'
                : 'flex w-[276px] shrink-0 flex-col border-r'
            }`}
            style={{ background: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
          >
            <div className="space-y-2 border-b p-3" style={{ borderColor: 'var(--border-subtle)' }}>
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold" style={{ color: 'var(--accent-primary)' }}>
                  已启用扩展微件（{(detail.meta.uiExtensions || []).length}）
                </span>
                <button
                  onClick={() => {
                    const fresh: WorldPackUiExtension = {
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
                    setWidgetIsNew(true);
                    setSelectedWidgetId(fresh.id);
                    setWidgetDraft(fresh);
                    if (isMobile) setMobileWidgetView('detail');
                  }}
                  className="df-btn-primary px-2.5 py-1 text-xs"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>新建</span>
                </button>
              </div>
              <p className="text-[10.5px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                所有微件运行在强隔离沙盒容器中，自动同步当前主题色彩并支持双向交互。
              </p>
            </div>

            <div className="flex-1 space-y-2 overflow-y-auto p-2.5">
              {(detail.meta.uiExtensions || []).length === 0 ? (
                <div className="df-surface p-3 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  当前作品尚未添加扩展微件。可在下方一键载入内置范本，或点击「新建」编写。
                </div>
              ) : (
                (detail.meta.uiExtensions || []).map((ext) => {
                  const selected = selectedWidgetId === ext.id && !widgetIsNew;
                  return (
                    <button
                      key={ext.id}
                      type="button"
                      onClick={() => {
                        if ((selectedWidgetId !== ext.id || widgetIsNew) && widgetDirty) {
                          if (!window.confirm('当前微件有未保存修改，确认放弃并切换？')) return;
                        }
                        setWidgetIsNew(false);
                        setSelectedWidgetId(ext.id);
                        setWidgetDraft(structuredClone(ext));
                        if (isMobile) setMobileWidgetView('detail');
                      }}
                      className="w-full rounded-xl p-2.5 text-left transition-colors"
                      style={{
                        background: selected ? 'var(--accent-primary-soft)' : 'var(--bg-elevated)',
                      }}
                    >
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
                          {ext.slot === 'sidebar_tab' ? '沙盘页签' : `<${ext.matchTag || 'tag'}>`}
                        </span>
                      </div>
                      <div className="mt-1 flex items-center justify-between text-[10px]" style={{ color: 'var(--text-muted)' }}>
                        <span className="font-mono">{ext.id}</span>
                        <span>{ext.enabled !== false ? '已启用' : '已停用'}</span>
                      </div>
                    </button>
                  );
                })
              )}

              {/* 载入内置范本 */}
              <div className="pt-3">
                <div className="mb-2 flex items-center gap-1.5 px-1 text-[11px] font-semibold" style={{ color: 'var(--accent-secondary)' }}>
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>载入内置范本</span>
                </div>
                <div className="space-y-2">
                  {BUILTIN_WIDGET_TEMPLATES.map((tpl) => (
                    <div key={tpl.key} className="df-surface space-y-1.5 p-2.5 text-[11px]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold">{tpl.label}</span>
                        <button
                          disabled={savingWidget}
                          onClick={() => void handleInstallTemplateWidget(tpl.create())}
                          className="df-btn shrink-0 px-2 py-0.5 text-[10px]"
                          style={{ color: 'var(--accent-secondary)', borderColor: 'var(--accent-secondary)' }}
                        >
                          载入
                        </button>
                      </div>
                      <div className="text-[10px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                        {tpl.summary}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* 右侧编辑器 + 实时隔离预览 */}
          <div
            className={`${
              isMobile
                ? mobileWidgetView === 'detail'
                  ? 'flex min-w-0 flex-1 flex-col overflow-hidden'
                  : 'hidden'
                : 'flex-1 overflow-y-auto p-5'
            }`}
          >
            {isMobile && mobileWidgetView === 'detail' && (
              <div
                className="flex shrink-0 items-center justify-between gap-2 border-b px-3 py-2"
                style={{ background: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
              >
                <button
                  type="button"
                  onClick={() => setMobileWidgetView('list')}
                  className="df-btn-ghost h-8 gap-1 px-2 text-xs"
                  style={{ color: 'var(--accent-primary)' }}
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  <span>返回列表</span>
                </button>
                <span className="min-w-0 flex-1 truncate text-center text-xs font-semibold">
                  {widgetDraft ? (widgetIsNew ? '新建扩展微件' : widgetDraft.title) : '编辑微件'}
                </span>
                {widgetDraft && (
                  <button
                    type="button"
                    disabled={savingWidget}
                    onClick={() => void handleSaveWidget()}
                    className="df-btn-primary h-7 px-3 text-[11px]"
                  >
                    {savingWidget ? '保存中…' : '保存'}
                  </button>
                )}
              </div>
            )}

            <div className={isMobile ? 'flex-1 overflow-y-auto p-3' : ''}>
            {!widgetDraft ? (
              <div className="flex h-full items-center justify-center text-xs" style={{ color: 'var(--text-muted)' }}>
                从左侧选择一个已启用微件，或载入内置范本开始定制。
              </div>
            ) : (
              <div className="mx-auto grid max-w-6xl grid-cols-1 gap-4 sm:gap-5 xl:grid-cols-12">
                {/* 编辑区 */}
                <div className="df-card space-y-3.5 p-4 text-xs sm:p-5 xl:col-span-7">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Code2 className="h-4 w-4" style={{ color: 'var(--accent-primary)' }} />
                      <h3 className="text-sm font-bold">{widgetIsNew ? '新建扩展微件' : widgetDraft.title}</h3>
                    </div>
                    <div className="flex items-center gap-2">
                      {!widgetIsNew && (
                        <button
                          onClick={() => void handleDeleteWidget(widgetDraft.id)}
                          className="df-btn px-2.5 py-1.5 text-xs"
                          style={{ color: 'var(--accent-danger)' }}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          <span>移除</span>
                        </button>
                      )}
                      {!isMobile && (
                        <button
                          disabled={savingWidget}
                          onClick={() => void handleSaveWidget()}
                          className="df-btn-primary px-4 py-1.5 text-xs"
                        >
                          <Save className="h-3.5 w-3.5" />
                          <span>{savingWidget ? '保存中…' : '保存微件'}</span>
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <label className="flex min-w-0 flex-col gap-1.5">
                      <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>微件标题</span>
                      <input
                        value={widgetDraft.title}
                        onChange={(e) => setWidgetDraft({ ...widgetDraft, title: e.target.value })}
                        className="df-input w-full px-2.5 py-1.5 text-xs"
                      />
                    </label>
                    <label className="flex min-w-0 flex-col gap-1.5">
                      <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>唯一标识</span>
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
                      <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>显示位置</span>
                      <DfSelect
                        value={widgetDraft.slot}
                        onChange={(val) =>
                          setWidgetDraft({
                            ...widgetDraft,
                            slot: val as UiExtensionSlot,
                            matchTag: val === 'inline_widget' ? widgetDraft.matchTag || 'intel_phone' : undefined,
                          })
                        }
                        size="sm"
                        className="w-full"
                        options={[
                          { value: 'sidebar_tab', label: '右侧沙盘页签' },
                          { value: 'inline_widget', label: '正文内嵌卡片' },
                        ]}
                      />
                    </div>

                    {widgetDraft.slot === 'inline_widget' ? (
                      <label className="flex min-w-0 flex-col gap-1.5">
                        <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>正文匹配标签</span>
                        <input
                          value={widgetDraft.matchTag || ''}
                          onChange={(e) => setWidgetDraft({ ...widgetDraft, matchTag: e.target.value })}
                          placeholder="如 intel_phone"
                          className="df-input h-8 w-full px-2.5 font-mono text-xs"
                        />
                      </label>
                    ) : (
                      <label className="flex min-w-0 flex-col gap-1.5">
                        <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>最小高度（像素）</span>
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
                        <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>最小高度（像素）</span>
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
                    <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>微件说明</span>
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
                        内置接口：DreamForgeUI.getSnapshot() · onStateChange(cb) · fillInput(text) · submitAction(intent) · triggerSkill(id, target)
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

                {/* 实时隔离预览与交互回调日志 */}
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
                          setWidgetPreviewLogs((prev) => [`[submitAction] ${intent.text}`, ...prev].slice(0, 8));
                          return { ok: true };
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
                      <div className="mb-1.5 flex items-center justify-between font-semibold" style={{ color: 'var(--accent-secondary)' }}>
                        <span>交互回调日志</span>
                        {widgetPreviewLogs.length > 0 && (
                          <button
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
                </div>
              </div>
            )}
            </div>
          </div>
        </div>
      )}

      {/* ==================== TAB 6: 世界规则与作品外观 ==================== */}
      {tab === 'meta' && metaDraft && (
        <div className="flex-1 overflow-y-auto p-3 sm:p-6">
          <div className="mx-auto max-w-5xl space-y-5 text-xs sm:space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div>
                <h2 className="text-base font-bold">世界规则与作品外观</h2>
                <p className="mt-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  修改后点击保存，作品默认皮肤与术语立即生效
                </p>
              </div>
              <button
                disabled={savingMeta}
                onClick={() => void handleSaveMeta()}
                className="df-btn-primary px-4 py-2 text-xs"
              >
                <Save className="h-3.5 w-3.5" />
                <span>{savingMeta ? '保存中…' : '保存作品配置'}</span>
              </button>
            </div>

            {/* 1. 作品默认主题与术语 */}
            <section className="df-card space-y-4 p-4 sm:p-5">
              <div className="flex items-center gap-2 text-sm font-bold" style={{ color: 'var(--accent-primary)' }}>
                <Palette className="h-4 w-4" />
                <span>作品默认主题与术语</span>
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                {Object.values(THEME_PRESETS).map((tp) => {
                  const selected = (metaDraft.uiConfig?.themePreset || 'modern_neutral') === tp.id;
                  return (
                    <button
                      key={tp.id}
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

              <div>
                <div className="mb-2 text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>
                  作品内术语定制（留空则采用默认词：{DEFAULT_NEUTRAL_TERMINOLOGY.turnUnit} / {DEFAULT_NEUTRAL_TERMINOLOGY.submitAction} / {DEFAULT_NEUTRAL_TERMINOLOGY.saveUnit}）
                </div>
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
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

            {/* 2. 基础设定与核心规则 */}
            <section className="df-card space-y-3 p-4 sm:p-5">
              <div className="text-sm font-bold" style={{ color: 'var(--accent-primary)' }}>
                基础设定与核心规则
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <label className="flex flex-col gap-1.5">
                  <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>作品标题</span>
                  <input
                    value={metaDraft.title}
                    onChange={(e) => setMetaDraft({ ...metaDraft, title: e.target.value })}
                    className="df-input w-full px-3 py-1.5 text-xs"
                  />
                </label>
                <label className="flex flex-col gap-1.5">
                  <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>主角名</span>
                  <input
                    value={metaDraft.protagonistName}
                    onChange={(e) => setMetaDraft({ ...metaDraft, protagonistName: e.target.value })}
                    className="df-input w-full px-3 py-1.5 text-xs"
                  />
                </label>
                <label className="flex flex-col gap-1.5">
                  <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>核心同伴名（可选）</span>
                  <input
                    value={metaDraft.companionName || ''}
                    onChange={(e) => setMetaDraft({ ...metaDraft, companionName: e.target.value || undefined })}
                    className="df-input w-full px-3 py-1.5 text-xs"
                  />
                </label>
              </div>
              <label className="block space-y-1">
                <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>世界框架与背景</span>
                <textarea
                  rows={4}
                  value={metaDraft.storyFramework}
                  onChange={(e) => setMetaDraft({ ...metaDraft, storyFramework: e.target.value })}
                  className="df-input w-full p-3 text-xs leading-relaxed"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>沙盒规则与红线</span>
                <textarea
                  rows={6}
                  value={metaDraft.sandboxRules}
                  onChange={(e) => setMetaDraft({ ...metaDraft, sandboxRules: e.target.value })}
                  className="df-input w-full p-3 text-xs leading-relaxed"
                />
              </label>
            </section>

            {/* 3. 条件指令与多结局快捷入口 */}
            <section className="df-card flex flex-wrap items-center justify-between gap-3 p-4 sm:p-5">
              <div className="space-y-0.5">
                <div className="flex items-center gap-2 text-sm font-bold" style={{ color: 'var(--accent-primary)' }}>
                  <Calendar className="h-4 w-4 shrink-0" />
                  <span>条件指令与多结局（{(metaDraft.storyDirectives || []).length} 条）</span>
                </div>
                <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  已升级为独立可视化配置器，支持完整 ConditionSpec、OR 分支、互斥结局组与自动核销条件。
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTab('directives')}
                className="df-btn-primary px-3.5 py-1.5 text-xs"
              >
                <Flag className="h-3.5 w-3.5" />
                <span>前往指令与结局配置器</span>
              </button>
            </section>

            {/* 4. 内容护栏规则与显式技能概览 */}
            <section className="df-card space-y-3 p-4 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-2 text-sm font-bold" style={{ color: 'var(--accent-primary)' }}>
                  <Shield className="h-4 w-4 shrink-0" />
                  <span>内容护栏规则（{metaDraft.guardrailRules.length}）与显式技能（{metaDraft.explicitSkills.length}）</span>
                </span>
                <button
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
                {metaDraft.guardrailRules.map((gr, idx) => (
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
                        onClick={() =>
                          setMetaDraft({
                            ...metaDraft,
                            guardrailRules: metaDraft.guardrailRules.filter((_, i) => i !== idx),
                          })
                        }
                        className="df-btn px-2 py-1"
                        style={{ color: 'var(--accent-danger)' }}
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
                ))}
              </div>
            </section>
          </div>
        </div>
      )}

      {/* 实时 Lint 体检报告弹窗 (D-4) */}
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
                      错误 {lintReport.errors.length} · 建议 {lintReport.warnings.length} · 提示 {lintReport.infos.length} ｜ 词条 {lintReport.stats.entities} · 模块 {lintReport.stats.customModules} · 指令 {lintReport.stats.storyDirectives}
                    </div>
                  </div>
                </div>
                <button type="button" onClick={() => setLintPanelOpen(false)} className="df-btn-ghost h-7 w-7 p-0">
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
                      全部 18 项静态契约体检均已通过，0 错误、0 警告！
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
                        <div className="mt-1" style={{ color: 'var(--text-main)' }}>{iss.message}</div>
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
                        <div className="mt-1" style={{ color: 'var(--text-secondary)' }}>{iss.message}</div>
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
                        <div className="mt-1" style={{ color: 'var(--text-muted)' }}>{iss.message}</div>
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

      {toast && isMobile && (
        <div
          className="df-pill df-glass fixed bottom-20 left-1/2 z-50 -translate-x-1/2 px-3.5 py-2 text-xs shadow-lg"
          style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)', color: 'var(--text-main)' }}
        >
          {toast}
        </div>
      )}
    </main>
  );
};
