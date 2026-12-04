import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  Download,
  Eye,
  FlaskConical,
  GitMerge,
  Layers,
  ListChecks,
  MoreHorizontal,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Search,
  Sliders,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  applyTextRules,
  compileRegexSafe,
  degradeProseToMarkdown,
  mergeTextRules,
} from '../../shared/text-rules.js';
import type {
  NarrativeSpec,
  PipelineNotice,
  PresetDocument,
  PresetModule,
  PresetPlacement,
  PresetTargetAgent,
  PresetUiSectionKey,
  TextRuleDisplayComponent,
  TextRuleScope,
  TextTransformRule,
  UiColorMode,
  WorldPackMeta,
} from '../../shared/types.js';
import { estimateTokens, formatTokens } from '../../shared/tokens.js';
import { api, type PresetAgentPreview, type WorldPackListItem } from '../api.js';
import { DfSelect } from './DfSelect.js';
import { ConfirmDialog, PromptDialog, useConfirmDialog, useEscapeKey } from './DialogModal.js';
import { ProseRenderer } from './ProseRenderer.js';

export type PresetStudioTab = 'preset' | 'rules';
type RuleTier = 'global' | 'preset' | 'worldpack';

type NavFilter =
  | { kind: 'all' }
  | { kind: 'enabled' }
  | { kind: 'stage'; stage: PresetUiSectionKey }
  | { kind: 'group'; stage: PresetUiSectionKey; group: string };

interface ModuleEditDraft {
  name: string;
  group: string;
  targetAgent: PresetTargetAgent;
  placement: PresetPlacement;
  thinkingCheck: string;
  content: string;
}

interface Props {
  headerLeading?: React.ReactNode;
  activeTab?: PresetStudioTab;
  onTabChange?: (tab: PresetStudioTab) => void;
  registerDirtyCheck?: (fn: (() => string | null) | null) => void;
  isMobile?: boolean;
  presets: PresetDocument[];
  preferredPresetId?: string | null;
  onSelectedPresetChange?: (presetId: string) => void;
  activePresetId: string;
  hasActiveSave: boolean;
  activeSaveTitle?: string;
  worldpacks: WorldPackListItem[];
  preferredWorldPackId?: string | null;
  preferredRuleTier?: RuleTier;
  preferredRuleTierNonce?: number;
  globalTextRules: TextTransformRule[];
  colorMode: UiColorMode;
  onPresetsRefresh: () => Promise<void>;
  onSelectSavePreset: (presetId: string) => Promise<boolean>;
  onGlobalTextRulesSaved: (rules: TextTransformRule[]) => void;
  onWorldPackChanged: () => Promise<void>;
  onNotice?: (notice: PipelineNotice) => void;
  onToast?: (msg: string) => void;
}

const SECTION_ORDER: Array<{
  key: PresetUiSectionKey;
  title: string;
  shortTitle: string;
  shortHint: string;
  dotColor: string;
  defaultPlacement: PresetPlacement;
}> = [
  {
    key: 'beforeStatic',
    title: '基础写作规则',
    shortTitle: '基础写作规则',
    shortHint: '每轮固定生效的长期设定（人称、文风、人物逻辑）',
    dotColor: 'var(--accent-secondary)',
    defaultPlacement: 'before_history',
  },
  {
    key: 'afterContext',
    title: '每轮灵感微调',
    shortTitle: '每轮灵感微调',
    shortHint: '每次生成前随机变化的小参考，避免写法雷同',
    dotColor: 'var(--accent-primary)',
    defaultPlacement: 'after_history',
  },
  {
    key: 'postAction',
    title: '写前重点强调',
    shortTitle: '写前重点强调',
    shortHint: '紧贴动笔前的最后提醒，纠偏 AI 味与控制结尾',
    dotColor: 'var(--accent-danger)',
    defaultPlacement: 'post_action',
  },
  {
    key: 'backendGuidance',
    title: '选项与校对',
    shortTitle: '选项与校对',
    shortHint: '控制底部行动建议风格与成文校对，不占正文篇幅',
    dotColor: 'var(--text-muted)',
    defaultPlacement: 'before_history',
  },
];

const AGENT_LABELS: Record<PresetTargetAgent, string> = {
  writer: '仅写作模型',
  director: '写作与剧情规划共享',
  options: '行动选项生成',
  critic: '成文校对',
};

const PLACEMENT_OPTIONS: Array<{ value: PresetPlacement; label: string; description: string }> = [
  { value: 'before_history', label: '基础写作规则（每轮固定生效）', description: '放在历史前情之前，支持缓存前缀加速' },
  { value: 'after_history', label: '每轮灵感微调（输入前随机参考）', description: '放在你的行动之前，支持随机灵感宏' },
  { value: 'post_action', label: '写前重点强调（动笔前最后提醒）', description: '紧贴动笔之前，权重最高且支持自查清单' },
];

const PLACEMENT_SHORT_LABELS: Record<PresetPlacement, string> = {
  before_history: '基础规则',
  after_history: '灵感微调',
  post_action: '写前强调',
};

function derivePresetUiSection(m: Pick<PresetModule, 'targetAgent' | 'placement'>): PresetUiSectionKey {
  if (m.targetAgent === 'options' || m.targetAgent === 'critic') return 'backendGuidance';
  if (m.placement === 'post_action') return 'postAction';
  if (m.placement === 'after_history') return 'afterContext';
  return 'beforeStatic';
}

const SCOPE_META: Record<TextRuleScope, { label: string; color: string; bg: string; desc: string }> = {
  on_store: {
    label: '入库清理',
    color: 'var(--accent-danger)',
    bg: 'var(--accent-danger-soft)',
    desc: '保存正文前自动清除模型意外输出的思考标签或废弃标记',
  },
  for_prompt: {
    label: '对 AI 隐藏',
    color: 'var(--accent-primary)',
    bg: 'var(--accent-primary-soft)',
    desc: '回看前情时过滤纯装饰内容，不影响读者看到的原文',
  },
  for_display: {
    label: '阅读美化',
    color: 'var(--accent-secondary)',
    bg: 'var(--accent-secondary-soft)',
    desc: '在阅读界面渲染为信笺、卡片或对话气泡，导出正文时自动转为纯文本',
  },
};

const COMPONENT_LABELS: Record<TextRuleDisplayComponent, string> = {
  scene_banner: '定场横幅',
  system_callout: '系统批注条',
  info_card: '情报卡片',
  chat_bubble: '通讯气泡',
  letter: '书信便笺',
  collapsible: '折叠附录',
  sandbox_html: '自定义 HTML',
};

const SAMPLE_TEST_PROSE = `<think>内部推理测试：这段内容应在入库清理阶段被自动清除。</think>
〔新历2099-11-04 · 雾城九号诊所 · 细雨〕
<df-ornament>— 仅供读者欣赏的分割线，对 AI 隐藏阶段会过滤 —</df-ornament>
雨水沿着防弹玻璃滑落，大厅里只剩终端风扇低鸣。
<letter title="加密便笺">午夜三点旧港区四号泊位，带上芯片原件。</letter>
<chat speaker="艾娃">门外有两台巡逻机刚过去，别在这里久留。</chat>
<info_card title="设备自检" subtitle="神经链路状态">信号延迟 4ms，防火墙完好。</info_card>
<collapsible title="折叠附录 · 交易单号">编号 #A-4091，加密签名已核验。</collapsible>`;

type LayerRenderItem =
  | { kind: 'radio_group'; group: string; modules: PresetModule[] }
  | { kind: 'module'; module: PresetModule };

function groupLayerModules(list: PresetModule[]): LayerRenderItem[] {
  const result: LayerRenderItem[] = [];
  const radioMap = new Map<string, PresetModule[]>();
  for (const m of list) {
    if (m.kind === 'radio' && m.radioGroup) {
      let bucket = radioMap.get(m.radioGroup);
      if (!bucket) {
        bucket = [];
        radioMap.set(m.radioGroup, bucket);
        result.push({ kind: 'radio_group', group: m.radioGroup, modules: bucket });
      }
      bucket.push(m);
    } else {
      result.push({ kind: 'module', module: m });
    }
  }
  return result;
}

interface SemanticGroupBucket {
  groupName: string;
  modules: PresetModule[];
  items: LayerRenderItem[];
}

function groupSectionBySemanticGroup(list: PresetModule[]): SemanticGroupBucket[] {
  const order: string[] = [];
  const byGroup = new Map<string, PresetModule[]>();
  for (const m of list) {
    const g = m.group?.trim() || '自定义模块';
    let bucket = byGroup.get(g);
    if (!bucket) {
      bucket = [];
      byGroup.set(g, bucket);
      order.push(g);
    }
    bucket.push(m);
  }
  return order.map((groupName) => {
    const mods = byGroup.get(groupName)!;
    return {
      groupName,
      modules: mods,
      items: groupLayerModules(mods),
    };
  });
}

function makeModuleDraft(m: PresetModule): ModuleEditDraft {
  return {
    name: m.name,
    group: m.group || '自定义模块',
    targetAgent: m.targetAgent,
    placement: m.placement,
    thinkingCheck: m.thinkingCheck || '',
    content: m.content,
  };
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Pure display-time helper: strips redundant leading `${radioGroup}（单选）：` prefix
 * and separates trailing parenthetical hint for calmer visual rhythm without mutating saved names.
 */
function formatRadioOptionLabel(rawName: string, radioGroup: string): { primary: string; note?: string } {
  let cleaned = rawName.trim();
  const groupTrim = radioGroup.trim();
  if (groupTrim) {
    const prefixRe = new RegExp(`^${escapeRegExp(groupTrim)}\\s*(?:[（(]单选[）)])?\\s*[：:]\\s*`);
    const stripped = cleaned.replace(prefixRe, '').trim();
    if (stripped) cleaned = stripped;
  }
  const parenMatch = cleaned.match(/^(.+?)\s*[（(]([^（）()]+)[）)]$/);
  if (parenMatch && parenMatch[1].trim().length >= 2) {
    return {
      primary: parenMatch[1].trim(),
      note: parenMatch[2].trim(),
    };
  }
  return { primary: cleaned };
}

function buildGroupActiveSummary(bucket: SemanticGroupBucket): string {
  const labels: string[] = [];
  for (const item of bucket.items) {
    if (item.kind === 'radio_group') {
      const picked = item.modules.find((m) => m.enabled);
      if (picked) {
        const { primary } = formatRadioOptionLabel(picked.name, item.group);
        labels.push(primary);
      }
    } else if (item.module.enabled) {
      const { primary } = formatRadioOptionLabel(item.module.name, '');
      labels.push(primary);
    }
  }
  if (labels.length === 0) return '当前未启用';
  if (labels.length <= 3) return labels.join(' · ');
  return `${labels.slice(0, 3).join(' · ')} 等 ${labels.length} 项`;
}

const PresetSwitch: React.FC<{
  checked: boolean;
  onChange: (next: boolean) => void;
  ariaLabel: string;
}> = ({ checked, onChange, ariaLabel }) => (
  <label
    className="df-switch"
    data-checked={checked ? 'true' : 'false'}
    onClick={(e) => e.stopPropagation()}
  >
    <input
      type="checkbox"
      className="sr-only"
      checked={checked}
      aria-label={ariaLabel}
      onChange={(e) => onChange(e.target.checked)}
    />
    <span className="df-switch-thumb" />
  </label>
);

export const PresetsRulesWorkspace: React.FC<Props> = ({
  headerLeading,
  activeTab,
  onTabChange,
  registerDirtyCheck,
  isMobile = false,
  presets,
  preferredPresetId,
  onSelectedPresetChange,
  activePresetId,
  hasActiveSave,
  activeSaveTitle,
  worldpacks,
  preferredWorldPackId,
  preferredRuleTier,
  preferredRuleTierNonce,
  globalTextRules,
  colorMode,
  onPresetsRefresh,
  onSelectSavePreset,
  onGlobalTextRulesSaved,
  onWorldPackChanged,
  onNotice,
  onToast,
}) => {
  const { confirm, confirmDialog, confirmOpen } = useConfirmDialog();
  const pushError = useCallback(
    (stage: string, title: string, err: unknown) => {
      const detail = err instanceof Error ? err.message : String(err);
      onNotice?.({
        id: `ntc_pr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        level: 'error',
        stage,
        title,
        detail,
        createdAt: Date.now(),
      });
    },
    [onNotice],
  );

  const [internalTab, setInternalTab] = useState<PresetStudioTab>('preset');
  const mainTab = activeTab ?? internalTab;
  const setMainTab = useCallback(
    (next: PresetStudioTab) => {
      if (onTabChange) onTabChange(next);
      else setInternalTab(next);
    },
    [onTabChange],
  );

  const [selectedPresetId, setSelectedPresetId] = useState(
    preferredPresetId || activePresetId || presets[0]?.id || '',
  );
  const [importing, setImporting] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [applyingPreset, setApplyingPreset] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Tab 1: Preset spec, navigation filter, search & drawers
  const [specDraft, setSpecDraft] = useState<NarrativeSpec | null>(null);
  const [savingSpec, setSavingSpec] = useState(false);
  const [navFilter, setNavFilter] = useState<NavFilter>({ kind: 'all' });
  const [moduleSearch, setModuleSearch] = useState('');
  const deferredModuleSearch = useDeferredValue(moduleSearch);
  const [subGroupOpenMap, setSubGroupOpenMap] = useState<Record<string, boolean>>({});
  const presetScrollRef = useRef<HTMLDivElement>(null);

  // Slide-over module editor / creator drawer
  const [editingModId, setEditingModId] = useState<string | null>(null);
  const [modDraft, setModDraft] = useState<ModuleEditDraft | null>(null);
  const [savingMod, setSavingMod] = useState(false);
  const [addingModule, setAddingModule] = useState(false);
  const [newMod, setNewMod] = useState<{
    name: string;
    group: string;
    kind: 'toggle' | 'radio';
    radioGroup: string;
    targetAgent: PresetTargetAgent;
    placement: PresetPlacement;
    thinkingCheck: string;
    content: string;
  }>({
    name: '',
    group: '自定义模块',
    kind: 'toggle',
    radioGroup: '',
    targetAgent: 'writer',
    placement: 'before_history',
    thinkingCheck: '',
    content: '',
  });

  // 跨预设单/多模块缝合弹窗
  const [stitchOpen, setStitchOpen] = useState(false);
  const [stitchSourceId, setStitchSourceId] = useState('');
  const [stitchSearch, setStitchSearch] = useState('');
  const [stitchSelectedIds, setStitchSelectedIds] = useState<string[]>([]);
  const [stitchTargetGroup, setStitchTargetGroup] = useState('');
  const [stitchTargetPlacement, setStitchTargetPlacement] = useState<'' | PresetPlacement>('');
  const [stitching, setStitching] = useState(false);

  // Prompt 编译预览抽屉
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewAgent, setPreviewAgent] = useState<PresetTargetAgent>('writer');
  const [previewData, setPreviewData] = useState<Record<PresetTargetAgent, PresetAgentPreview> | null>(null);
  const [previewThinkingChecks, setPreviewThinkingChecks] = useState<string[]>([]);
  const [previewHighlight, setPreviewHighlight] = useState<'before' | 'after' | 'post' | null>(null);
  const previewBeforeRef = useRef<HTMLDivElement>(null);
  const previewAfterRef = useRef<HTMLDivElement>(null);
  const previewPostRef = useRef<HTMLDivElement>(null);

  // Tab 2: Text rules workbench state
  const [ruleTier, setRuleTier] = useState<RuleTier>(preferredRuleTier || 'global');
  const [ruleSearch, setRuleSearch] = useState('');
  const [ruleScopeFilter, setRuleScopeFilter] = useState<'all' | TextRuleScope>('all');
  const [selectedRuleWpId, setSelectedRuleWpId] = useState<string>(
    preferredWorldPackId || worldpacks[0]?.id || '',
  );
  const [targetRuleWpMeta, setTargetRuleWpMeta] = useState<WorldPackMeta | null>(null);
  const [loadingRuleWp, setLoadingRuleWp] = useState(false);
  const [mobileRuleView, setMobileRuleView] = useState<'list' | 'editor'>('list');
  const [editingRule, setEditingRule] = useState<TextTransformRule | null>(null);
  const [presetPrompt, setPresetPrompt] = useState<{ cloneFromId?: string; defaultName: string } | null>(null);
  const [ruleIsNew, setRuleIsNew] = useState(false);
  const [ruleCreateConfirmOpen, setRuleCreateConfirmOpen] = useState(false);
  const [testerOpen, setTesterOpen] = useState(false);
  const [testInput, setTestInput] = useState(SAMPLE_TEST_PROSE);
  const deferredTestInput = useDeferredValue(testInput);
  const [testView, setTestView] = useState<'display' | 'on_store' | 'for_prompt' | 'markdown'>('display');
  const previewSeqRef = useRef(0);
  const ruleWpSeqRef = useRef(0);

  useEffect(() => {
    if (preferredRuleTier && preferredRuleTierNonce) {
      setRuleTier(preferredRuleTier);
    }
  }, [preferredRuleTier, preferredRuleTierNonce]);

  const showToast = useCallback(
    (msg: string) => {
      onToast?.(msg);
    },
    [onToast],
  );

  useEffect(() => {
    setMobileRuleView('list');
  }, [mainTab, ruleTier]);

  useEffect(() => {
    if (!selectedPresetId && (preferredPresetId || activePresetId || presets[0]?.id)) {
      const next = preferredPresetId || activePresetId || presets[0].id;
      setSelectedPresetId(next);
      onSelectedPresetChange?.(next);
    }
  }, [preferredPresetId, activePresetId, presets, selectedPresetId, onSelectedPresetChange]);

  useEffect(() => {
    if (preferredWorldPackId && worldpacks.some((w) => w.id === preferredWorldPackId)) {
      setSelectedRuleWpId(preferredWorldPackId);
    } else if (!selectedRuleWpId && worldpacks[0]?.id) {
      setSelectedRuleWpId(worldpacks[0].id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preferredWorldPackId, worldpacks.length]);

  useEffect(() => {
    setTargetRuleWpMeta(null);
    if (!selectedRuleWpId) {
      setLoadingRuleWp(false);
      return;
    }
    const seq = ++ruleWpSeqRef.current;
    setLoadingRuleWp(true);
    void api
      .getWorldPack(selectedRuleWpId)
      .then((res) => {
        if (seq !== ruleWpSeqRef.current) return;
        setTargetRuleWpMeta(res.meta);
      })
      .catch((err) => {
        if (seq !== ruleWpSeqRef.current) return;
        pushError('正文排版与净化', '读取目标作品规则失败', err);
      })
      .finally(() => {
        if (seq === ruleWpSeqRef.current) setLoadingRuleWp(false);
      });
  }, [selectedRuleWpId, pushError]);

  const currentPreset = useMemo(
    () => presets.find((p) => p.id === selectedPresetId) || presets[0] || null,
    [presets, selectedPresetId],
  );

  const otherPresets = useMemo(
    () => presets.filter((p) => p.id !== currentPreset?.id),
    [presets, currentPreset?.id],
  );

  const existingGroups = useMemo(() => {
    if (!currentPreset) return ['基础写作设定', '文风与排版', '节奏、氛围与关系', '自定义模块'];
    const set = new Set<string>(['基础写作设定', '文风与排版', '节奏、氛围与关系', '人物性格与剧情逻辑', '自定义模块']);
    for (const m of currentPreset.modules) {
      if (m.group?.trim()) set.add(m.group.trim());
    }
    return Array.from(set);
  }, [currentPreset]);

  const existingRadioGroups = useMemo(() => {
    if (!currentPreset) return [];
    const set = new Set<string>();
    for (const m of currentPreset.modules) {
      if (m.kind === 'radio' && m.radioGroup?.trim()) set.add(m.radioGroup.trim());
    }
    return Array.from(set);
  }, [currentPreset]);

  const savedSpecBaseline = useMemo<NarrativeSpec>(
    () =>
      currentPreset?.spec
        ? {
            targetMinChars: currentPreset.spec.targetMinChars,
            ...(currentPreset.spec.targetMaxChars !== undefined
              ? { targetMaxChars: currentPreset.spec.targetMaxChars }
              : {}),
          }
        : {
            targetMinChars: 2200,
          },
    [currentPreset?.spec],
  );

  const specDirty = useMemo(() => {
    if (!currentPreset || !specDraft) return false;
    return (
      specDraft.targetMinChars !== savedSpecBaseline.targetMinChars ||
      (specDraft.targetMaxChars ?? undefined) !== (savedSpecBaseline.targetMaxChars ?? undefined)
    );
  }, [currentPreset, specDraft, savedSpecBaseline]);

  const editingModule = useMemo(
    () => (currentPreset && editingModId ? currentPreset.modules.find((m) => m.id === editingModId) || null : null),
    [currentPreset, editingModId],
  );

  const editingRadioSiblings = useMemo(() => {
    if (!currentPreset || !editingModule || editingModule.kind !== 'radio' || !editingModule.radioGroup) {
      return [];
    }
    return [...currentPreset.modules]
      .filter((m) => m.kind === 'radio' && m.radioGroup === editingModule.radioGroup)
      .sort((a, b) => a.order - b.order);
  }, [currentPreset, editingModule]);

  const modDirty = useMemo(() => {
    if (!editingModule || !modDraft) return false;
    return (
      editingModule.name !== modDraft.name ||
      (editingModule.group || '自定义模块') !== modDraft.group ||
      editingModule.targetAgent !== modDraft.targetAgent ||
      editingModule.placement !== modDraft.placement ||
      (editingModule.thinkingCheck || '') !== modDraft.thinkingCheck ||
      editingModule.content !== modDraft.content
    );
  }, [editingModule, modDraft]);

  useEffect(() => {
    if (currentPreset) {
      setSpecDraft(structuredClone(savedSpecBaseline));
      setEditingModId(null);
      setModDraft(null);
      setAddingModule(false);
      setNavFilter({ kind: 'all' });
      setModuleSearch('');
      setSubGroupOpenMap({});
    } else {
      setSpecDraft(null);
    }
    // 仅在切换预设 ID 时重置视图与草稿，避免模块开关刷新 updatedAt 时静默覆写未保存草稿
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentPreset?.id]);

  const closeModuleDrawer = useCallback(async () => {
    if (modDirty) {
      const confirmed = await confirm({
        title: '放弃模块修改？',
        description: '当前模块有未保存的编辑内容，确认放弃并关闭？',
        confirmText: '放弃并关闭',
        tone: 'danger',
      });
      if (!confirmed) return;
    }
    setEditingModId(null);
    setModDraft(null);
    setAddingModule(false);
  }, [modDirty, confirm]);

  // Escape 统一进入全局弹层栈，只关闭当前最上层
  useEscapeKey(() => {
    if (confirmOpen) return;
    if (stitchOpen) setStitchOpen(false);
    else if (moreMenuOpen) setMoreMenuOpen(false);
    else if (editingModId || addingModule) void closeModuleDrawer();
    else if (previewOpen) setPreviewOpen(false);
  }, Boolean(previewOpen || moreMenuOpen || stitchOpen || editingModId || addingModule));

  const refreshCompilePreview = useCallback(
    async (presetId: string) => {
      const seq = ++previewSeqRef.current;
      try {
        const res = await api.previewPresetCompile(presetId, {
          protagonist: targetRuleWpMeta?.protagonistName || '主角',
          companion: targetRuleWpMeta?.companionName || '重要互动角色',
        });
        if (seq !== previewSeqRef.current) return;
        setPreviewData(res.agents);
        setPreviewThinkingChecks(res.thinkingChecks || res.agents.writer?.thinkingChecks || []);
      } catch {
        // ignore
      }
    },
    [targetRuleWpMeta?.protagonistName, targetRuleWpMeta?.companionName],
  );

  useEffect(() => {
    if (currentPreset && previewOpen) {
      void refreshCompilePreview(currentPreset.id);
    }
  }, [currentPreset?.id, currentPreset?.updatedAt, previewOpen, refreshCompilePreview]);

  const handleSaveSpec = async () => {
    if (!currentPreset || !specDraft) return;
    setSavingSpec(true);
    try {
      await api.patchPresetSpec(currentPreset.id, {
        targetMinChars: specDraft.targetMinChars,
        targetMaxChars: specDraft.targetMaxChars ?? null,
      });
      await onPresetsRefresh();
      setSpecDraft(structuredClone(specDraft));
      showToast('已保存篇幅规格');
    } catch (err) {
      pushError('写作预设', '保存篇幅规格失败', err);
    } finally {
      setSavingSpec(false);
    }
  };

  const handleCreatePreset = (cloneFromId?: string) => {
    setPresetPrompt({ cloneFromId, defaultName: cloneFromId ? `${currentPreset?.name || '预设'} 副本` : '新建写作预设' });
  };

  const confirmCreatePreset = async (name: string) => {
    if (!presetPrompt || !name.trim()) return;
    try {
      const { preset } = await api.createPreset({ name: name.trim(), cloneFromId: presetPrompt.cloneFromId });
      await onPresetsRefresh();
      setSelectedPresetId(preset.id);
      onSelectedPresetChange?.(preset.id);
      showToast(`已创建预设「${preset.name}」`);
      setPresetPrompt(null);
    } catch (err) {
      pushError('预设与规则', '创建预设失败', err);
    }
  };

  const handleDeletePreset = async () => {
    if (!currentPreset) return;
    const confirmed = await confirm({
      title: '删除写作预设？',
      description: `确认删除预设「${currentPreset.name}」？此操作不可撤销。`,
      confirmText: '确认删除',
      tone: 'danger',
    });
    if (!confirmed) return;
    try {
      await api.deletePreset(currentPreset.id);
      await onPresetsRefresh();
      const remaining = presets.find((p) => p.id !== currentPreset.id);
      if (remaining) {
        setSelectedPresetId(remaining.id);
        onSelectedPresetChange?.(remaining.id);
      }
      showToast('已删除预设');
    } catch (err) {
      pushError('预设与规则', '删除预设失败', err);
    }
  };

  const handleExportPreset = async () => {
    if (!currentPreset) return;
    setExporting(true);
    try {
      const exported = await api.exportPreset(currentPreset.id);
      const blob = new Blob([JSON.stringify(exported, null, 2)], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${currentPreset.id}.preset.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      showToast(`已导出原生预设「${currentPreset.name}」`);
    } catch (err) {
      pushError('预设导出', '导出原生预设 JSON 失败', err);
    } finally {
      setExporting(false);
    }
  };

  const handleImportNativeJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImporting(true);
    try {
      const rawJson = JSON.parse(await file.text());
      const { preset } = await api.importNativePreset(rawJson);
      await onPresetsRefresh();
      setSelectedPresetId(preset.id);
      onSelectedPresetChange?.(preset.id);
      showToast(`已导入造梦工坊原生预设「${preset.name}」`);
    } catch (err) {
      pushError('预设导入', '导入原生预设 JSON 失败', err);
    } finally {
      setImporting(false);
      e.target.value = '';
    }
  };

  const openAddModuleDrawer = async () => {
    if (modDirty) {
      const confirmed = await confirm({
        title: '放弃模块修改？',
        description: '当前模块有未保存改动，确认放弃并新建模块？',
        confirmText: '放弃并新建',
        tone: 'danger',
      });
      if (!confirmed) return;
    }
    setEditingModId(null);
    setModDraft(null);
    const defaultStage =
      navFilter.kind === 'stage' || navFilter.kind === 'group' ? navFilter.stage : 'beforeStatic';
    const stageDef = SECTION_ORDER.find((s) => s.key === defaultStage) || SECTION_ORDER[0];
    const defaultAgent: PresetTargetAgent = defaultStage === 'backendGuidance' ? 'options' : 'writer';
    setNewMod({
      name: '',
      group: navFilter.kind === 'group' ? navFilter.group : '自定义模块',
      kind: 'toggle',
      radioGroup: '',
      targetAgent: defaultAgent,
      placement: stageDef.defaultPlacement,
      thinkingCheck: '',
      content: '',
    });
    setAddingModule(true);
  };

  const handleAddModule = async () => {
    if (!currentPreset || !newMod.name.trim()) return;
    const isBackend = newMod.targetAgent === 'options' || newMod.targetAgent === 'critic';
    const targetGroup = newMod.group.trim() || '自定义模块';
    const targetPlacement: PresetPlacement = isBackend ? 'before_history' : newMod.placement;
    const targetSection = derivePresetUiSection({ targetAgent: newMod.targetAgent, placement: targetPlacement });
    try {
      await api.addPresetModule(currentPreset.id, {
        name: newMod.name.trim(),
        group: targetGroup,
        kind: newMod.kind,
        ...(newMod.kind === 'radio' && newMod.radioGroup.trim() ? { radioGroup: newMod.radioGroup.trim() } : {}),
        enabled: true,
        targetAgent: newMod.targetAgent,
        placement: targetPlacement,
        ...(newMod.thinkingCheck.trim() && !isBackend ? { thinkingCheck: newMod.thinkingCheck.trim() } : {}),
        content: newMod.content,
      });
      await onPresetsRefresh();
      setModuleSearch('');
      setNavFilter({ kind: 'group', stage: targetSection, group: targetGroup });
      setSubGroupOpenMap((prev) => ({ ...prev, [`${targetSection}::${targetGroup}`]: true }));
      setAddingModule(false);
      showToast('已新增预设模块');
    } catch (err) {
      pushError('预设模块', '新增预设模块失败', err);
    }
  };

  const handleMoveModule = async (moduleId: string, direction: 'up' | 'down', siblingIds: string[]) => {
    if (!currentPreset) return;
    const idx = siblingIds.indexOf(moduleId);
    const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (idx < 0 || swapIdx < 0 || swapIdx >= siblingIds.length) return;
    const targetSiblingId = siblingIds[swapIdx];
    const allSorted = [...currentPreset.modules].sort((a, b) => a.order - b.order).map((m) => m.id);
    const posA = allSorted.indexOf(moduleId);
    const posB = allSorted.indexOf(targetSiblingId);
    if (posA < 0 || posB < 0) return;
    [allSorted[posA], allSorted[posB]] = [allSorted[posB], allSorted[posA]];
    try {
      await api.reorderPresetModules(currentPreset.id, allSorted);
      await onPresetsRefresh();
      showToast('已更新模块顺序');
    } catch (err) {
      pushError('预设模块', '调整模块顺序失败', err);
    }
  };

  const openStitchModal = () => {
    const defaultSrc = otherPresets[0]?.id || currentPreset?.id || '';
    setStitchSourceId(defaultSrc);
    setStitchSearch('');
    setStitchSelectedIds([]);
    setStitchTargetGroup('');
    setStitchTargetPlacement('');
    setStitchOpen(true);
  };

  const handleConfirmStitch = async () => {
    if (!currentPreset || !stitchSourceId || stitchSelectedIds.length === 0) return;
    setStitching(true);
    try {
      const res = await api.copyPresetModulesFrom(currentPreset.id, {
        sourcePresetId: stitchSourceId,
        moduleIds: stitchSelectedIds,
        ...(stitchTargetGroup.trim() ? { targetGroup: stitchTargetGroup.trim() } : {}),
        ...(stitchTargetPlacement ? { targetPlacement: stitchTargetPlacement } : {}),
      });
      await onPresetsRefresh();
      const copiedSet = new Set(res.copiedIds);
      const copiedMods = res.preset.modules.filter((m) => copiedSet.has(m.id));
      if (copiedMods.length > 0) {
        setModuleSearch('');
        setNavFilter({ kind: 'all' });
        setSubGroupOpenMap((prev) => {
          const next = { ...prev };
          for (const cm of copiedMods) {
            next[`${derivePresetUiSection(cm)}::${cm.group || '自定义模块'}`] = true;
          }
          return next;
        });
      }
      setStitchOpen(false);
      showToast(`已从其他预设导入 ${res.copiedIds.length} 条模块`);
    } catch (err) {
      pushError('从其他预设导入', '复制模块失败', err);
    } finally {
      setStitching(false);
    }
  };

  // ==================== Text Rules Helpers ====================

  const activeTierRules: TextTransformRule[] = useMemo(() => {
    if (ruleTier === 'global') return globalTextRules;
    if (ruleTier === 'preset') return currentPreset?.textRules || [];
    return targetRuleWpMeta?.textRules || [];
  }, [ruleTier, globalTextRules, currentPreset?.textRules, targetRuleWpMeta?.textRules]);

  const filteredTierRules = useMemo(() => {
    const q = ruleSearch.trim().toLowerCase();
    return activeTierRules.filter((r) => {
      if (ruleScopeFilter !== 'all' && r.scope !== ruleScopeFilter) return false;
      if (!q) return true;
      return r.name.toLowerCase().includes(q) || r.pattern.toLowerCase().includes(q);
    });
  }, [activeTierRules, ruleSearch, ruleScopeFilter]);

  // 桌面端进入「正文排版与净化」或切换层级时自动选中首条规则，避免右侧大面积空白
  useEffect(() => {
    if (mainTab !== 'rules' || isMobile || ruleIsNew) return;
    if (editingRule && activeTierRules.some((r) => r.id === editingRule.id)) return;
    if (activeTierRules.length > 0) {
      setEditingRule(structuredClone(activeTierRules[0]));
    } else {
      setEditingRule(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mainTab, ruleTier, isMobile, activeTierRules.length, targetRuleWpMeta?.id, currentPreset?.id]);

  const persistTierRules = async (nextRules: TextTransformRule[], toastMsg?: string) => {
    if (ruleTier === 'global') {
      const updated = await api.updateSettings({ globalTextRules: nextRules });
      onGlobalTextRulesSaved(updated.globalTextRules);
      showToast(toastMsg || '已保存全局文本规则');
    } else if (ruleTier === 'preset' && currentPreset) {
      await api.patchPresetMeta(currentPreset.id, { textRules: nextRules });
      await onPresetsRefresh();
      showToast(toastMsg || '已保存预设级文本规则');
    } else if (ruleTier === 'worldpack') {
      if (!targetRuleWpMeta || targetRuleWpMeta.id !== selectedRuleWpId) {
        throw new Error('目标作品规则尚未加载完成，请稍后再试');
      }
      const { meta: savedMeta } = await api.updateWorldPackMeta(targetRuleWpMeta.id, {
        textRules: nextRules,
      });
      setTargetRuleWpMeta(savedMeta);
      await onWorldPackChanged();
      showToast(toastMsg || `已保存作品「${savedMeta.title}」文本规则`);
    }
  };

  const mergedAllRules = useMemo(() => {
    const wpRules = targetRuleWpMeta?.textRules;
    const base = mergeTextRules(globalTextRules, currentPreset?.textRules, wpRules);
    if (!editingRule) return base;
    const draftWithSource: TextTransformRule = { ...editingRule, source: ruleTier };
    return mergeTextRules(
      ruleTier === 'global'
        ? [...globalTextRules.filter((r) => r.id !== draftWithSource.id), draftWithSource]
        : globalTextRules,
      ruleTier === 'preset'
        ? [...(currentPreset?.textRules || []).filter((r) => r.id !== draftWithSource.id), draftWithSource]
        : currentPreset?.textRules,
      ruleTier === 'worldpack'
        ? [...(wpRules || []).filter((r) => r.id !== draftWithSource.id), draftWithSource]
        : wpRules,
    );
  }, [globalTextRules, currentPreset?.textRules, targetRuleWpMeta?.textRules, editingRule, ruleTier]);

  const regexValidationError = useMemo(() => {
    if (!editingRule?.pattern) return null;
    if (editingRule.pattern.length > 1000) {
      return '正则长度超过 1000 字符上限，运行时将被安全拦截';
    }
    try {
      new RegExp(editingRule.pattern, editingRule.flags || 'gi');
    } catch (err) {
      return err instanceof Error ? err.message : '无效正则表达式';
    }
    if (!compileRegexSafe(editingRule.pattern, editingRule.flags || 'gi')) {
      return '存在写法风险（如嵌套量词），运行时将被安全拦截';
    }
    return null;
  }, [editingRule?.pattern, editingRule?.flags]);

  const ruleDirty = useMemo(() => {
    if (!editingRule) return false;
    if (ruleIsNew) return true;
    const saved = activeTierRules.find((r) => r.id === editingRule.id);
    return saved ? JSON.stringify(editingRule) !== JSON.stringify(saved) : true;
  }, [editingRule, ruleIsNew, activeTierRules]);

  const handleSaveRule = async () => {
    if (!editingRule || regexValidationError) return;
    try {
      const exists = activeTierRules.some((rule) => rule.id === editingRule.id);
      const next = exists
        ? activeTierRules.map((rule) => rule.id === editingRule.id ? editingRule : rule)
        : [...activeTierRules, editingRule];
      await persistTierRules(next);
      setRuleIsNew(false);
    } catch (err) {
      pushError('正文排版与净化', '保存规则失败', err);
    }
  };

  const handleDiscardRule = () => {
    if (ruleIsNew) {
      setEditingRule(null);
      setRuleIsNew(false);
      if (isMobile) setMobileRuleView('list');
      return;
    }
    const saved = activeTierRules.find((rule) => rule.id === editingRule?.id);
    if (saved) setEditingRule(structuredClone(saved));
  };

  const createFreshRule = () => {
    const fresh: TextTransformRule = {
      id: `rule_${Date.now().toString(36)}`,
      name: '新自定义美化规则',
      enabled: true,
      scope: 'for_display',
      pattern: '<note title="([^"]*)">([\\s\\S]*?)<\\/note>',
      flags: 'gi',
      component: 'info_card',
      componentConfig: {
        titleTemplate: '$1',
        bodyTemplate: '$2',
        markdownFallback: '> **[$1]**\n> $2',
      },
      order: 60,
      source: ruleTier,
    };
    setRuleIsNew(true);
    setEditingRule(fresh);
    if (isMobile) setMobileRuleView('editor');
  };

  const hasAnyDirtyDraft = specDirty || modDirty || ruleDirty;
  const dirtyLabel = specDirty
    ? '篇幅规格'
    : modDirty
      ? '预设模块'
      : ruleDirty
        ? '正文排版与净化规则'
        : null;
  const dirtyRef = useRef<string | null>(dirtyLabel);
  dirtyRef.current = dirtyLabel;

  useEffect(() => {
    registerDirtyCheck?.(() => dirtyRef.current);
    return () => registerDirtyCheck?.(null);
  }, [registerDirtyCheck]);

  const handleSwitchMainTab = async (next: PresetStudioTab) => {
    if (next === mainTab) return;
    const leavingDirtyLabel =
      mainTab === 'preset'
        ? specDirty
          ? '篇幅规格'
          : modDirty
            ? '预设模块'
            : null
        : ruleDirty
          ? '正文排版与净化规则'
          : null;
    if (leavingDirtyLabel) {
      const confirmed = await confirm({
        title: '切换编辑页签？',
        description: `当前「${leavingDirtyLabel}」有未保存修改，仍要切换页签吗？未保存草稿会保留。`,
        confirmText: '仍然切换',
      });
      if (!confirmed) return;
    }
    setMainTab(next);
  };

  const handleSwitchPreset = async (nextId: string) => {
    if (nextId === selectedPresetId) return;
    if (specDirty || modDirty || (ruleTier === 'preset' && ruleDirty)) {
      const confirmed = await confirm({
        title: '放弃预设修改？',
        description: '当前预设有未保存的篇幅规格、模块或规则修改，确认放弃并切换预设？',
        confirmText: '放弃并切换',
        tone: 'danger',
      });
      if (!confirmed) return;
    }
    setSelectedPresetId(nextId);
    onSelectedPresetChange?.(nextId);
    if (ruleTier === 'preset') {
      setEditingRule(null);
      setRuleIsNew(false);
    }
  };

  const handleSwitchRuleWorldPack = async (nextWpId: string) => {
    if (nextWpId === selectedRuleWpId) return;
    if (ruleTier === 'worldpack' && ruleDirty) {
      const confirmed = await confirm({
        title: '放弃作品规则修改？',
        description: '当前作品规则有未保存修改，确认放弃并切换作品？',
        confirmText: '放弃并切换',
        tone: 'danger',
      });
      if (!confirmed) return;
    }
    setSelectedRuleWpId(nextWpId);
    if (ruleTier === 'worldpack') {
      setEditingRule(null);
      setRuleIsNew(false);
    }
  };

  const testOutputs = useMemo(() => {
    const afterStore = applyTextRules(deferredTestInput, mergedAllRules, 'on_store');
    const afterPrompt = applyTextRules(afterStore, mergedAllRules, 'for_prompt');
    const afterMd = degradeProseToMarkdown(deferredTestInput, mergedAllRules);
    return { afterStore, afterPrompt, afterMd };
  }, [deferredTestInput, mergedAllRules]);

  // ==================== Section & Group Calculations ====================

  const modulesBySection = useMemo(() => {
    const map = new Map<PresetUiSectionKey, PresetModule[]>();
    for (const s of SECTION_ORDER) map.set(s.key, []);
    if (!currentPreset) return map;
    for (const m of [...currentPreset.modules].sort((a, b) => a.order - b.order)) {
      map.get(derivePresetUiSection(m))!.push(m);
    }
    return map;
  }, [currentPreset]);

  const groupsBySection = useMemo(() => {
    const map = new Map<PresetUiSectionKey, SemanticGroupBucket[]>();
    for (const s of SECTION_ORDER) {
      map.set(s.key, groupSectionBySemanticGroup(modulesBySection.get(s.key) || []));
    }
    return map;
  }, [modulesBySection]);

  const coldHotTokenStats = useMemo(() => {
    if (!currentPreset) {
      return { coldTok: 0, afterTok: 0, postTok: 0, hotTok: 0, hasThoughtchain: false };
    }
    let coldTok = currentPreset.spec ? 38 : 0;
    let afterTok = 0;
    let postTok = 0;
    let hasThoughtchain = false;
    for (const m of currentPreset.modules) {
      if (!m.enabled) continue;
      if (m.targetAgent !== 'writer' && m.targetAgent !== 'director') continue;
      const tok = estimateTokens(m.name) + estimateTokens(m.content) + 8;
      if (m.placement === 'before_history') coldTok += tok;
      else if (m.placement === 'after_history') afterTok += tok;
      else postTok += tok;
      if (/<Thoughtchain\b/i.test(m.content)) hasThoughtchain = true;
    }
    return {
      coldTok,
      afterTok,
      postTok,
      hotTok: afterTok + postTok,
      hasThoughtchain,
    };
  }, [currentPreset]);

  const presetOverview = useMemo(() => {
    const totalModules = currentPreset?.modules.length || 0;
    const enabledModules = currentPreset?.modules.filter((m) => m.enabled).length || 0;
    const totalTokens = coldHotTokenStats.coldTok + coldHotTokenStats.hotTok;
    return {
      totalModules,
      enabledModules,
      totalTokens,
      coldPct: totalTokens ? (coldHotTokenStats.coldTok / totalTokens) * 100 : 0,
      afterPct: totalTokens ? (coldHotTokenStats.afterTok / totalTokens) * 100 : 0,
      postPct: totalTokens ? (coldHotTokenStats.postTok / totalTokens) * 100 : 0,
    };
  }, [currentPreset, coldHotTokenStats]);

  const normalizedQuery = deferredModuleSearch.trim().toLowerCase();
  const isSearchActive = normalizedQuery.length > 0;
  const isFocusedFilter = navFilter.kind !== 'all' || isSearchActive;

  // Filtered sections + buckets for main canvas
  const visibleSections = useMemo(() => {
    return SECTION_ORDER.map((sectionDef) => {
      if (
        (navFilter.kind === 'stage' || navFilter.kind === 'group') &&
        navFilter.stage !== sectionDef.key
      ) {
        return null;
      }
      const rawBuckets = groupsBySection.get(sectionDef.key) || [];
      const filteredBuckets: SemanticGroupBucket[] = [];

      for (const bucket of rawBuckets) {
        if (navFilter.kind === 'group' && bucket.groupName !== navFilter.group) continue;

        const matchedMods = bucket.modules.filter((m) => {
          if (navFilter.kind === 'enabled' && !m.enabled) return false;
          if (!normalizedQuery) return true;
          return (
            m.name.toLowerCase().includes(normalizedQuery) ||
            (m.group || '').toLowerCase().includes(normalizedQuery) ||
            (m.radioGroup || '').toLowerCase().includes(normalizedQuery) ||
            m.content.toLowerCase().includes(normalizedQuery)
          );
        });

        if (matchedMods.length > 0) {
          filteredBuckets.push({
            groupName: bucket.groupName,
            modules: matchedMods,
            items: groupLayerModules(matchedMods),
          });
        }
      }

      // Show empty stage only when explicitly selected via stage filter
      if (filteredBuckets.length === 0 && navFilter.kind !== 'stage') {
        return null;
      }

      const allStageMods = modulesBySection.get(sectionDef.key) || [];
      return {
        sectionDef,
        buckets: filteredBuckets,
        stageTotal: allStageMods.length,
        stageEnabled: allStageMods.filter((m) => m.enabled).length,
      };
    }).filter((x): x is NonNullable<typeof x> => x !== null);
  }, [groupsBySection, modulesBySection, navFilter, normalizedQuery]);

  const isGroupOpen = useCallback(
    (sectionKey: PresetUiSectionKey, groupName: string, bucketIndex: number, mods: PresetModule[]): boolean => {
      if (isFocusedFilter) return true;
      if (editingModId && mods.some((m) => m.id === editingModId)) return true;
      const key = `${sectionKey}::${groupName}`;
      if (subGroupOpenMap[key] !== undefined) return subGroupOpenMap[key];
      if (sectionKey === 'backendGuidance') return false;
      if (presetOverview.totalModules <= 16) return true;
      if (sectionKey === 'beforeStatic') return bucketIndex === 0;
      return mods.length <= 3;
    },
    [isFocusedFilter, editingModId, subGroupOpenMap, presetOverview.totalModules],
  );

  const toggleGroupOpen = (sectionKey: PresetUiSectionKey, groupName: string, currentOpen: boolean) => {
    const key = `${sectionKey}::${groupName}`;
    setSubGroupOpenMap((prev) => ({ ...prev, [key]: !currentOpen }));
  };

  const handleExpandCollapseAll = (open: boolean) => {
    const next: Record<string, boolean> = {};
    for (const s of SECTION_ORDER) {
      for (const b of groupsBySection.get(s.key) || []) {
        next[`${s.key}::${b.groupName}`] = open;
      }
    }
    setSubGroupOpenMap(next);
  };

  const anyGroupCollapsedInAllView = useMemo(() => {
    if (isFocusedFilter) return false;
    for (const entry of visibleSections) {
      for (let i = 0; i < entry.buckets.length; i++) {
        const b = entry.buckets[i];
        if (!isGroupOpen(entry.sectionDef.key, b.groupName, i, b.modules)) return true;
      }
    }
    return false;
  }, [isFocusedFilter, visibleSections, isGroupOpen]);

  const isCurrentPresetActive = Boolean(hasActiveSave && currentPreset && currentPreset.id === activePresetId);

  const openModuleEditor = async (m: PresetModule) => {
    if (editingModId !== m.id && modDirty) {
      const confirmed = await confirm({
        title: '放弃模块修改？',
        description: '当前模块有未保存改动，确认放弃并切换编辑另一条模块？',
        confirmText: '放弃并切换',
        tone: 'danger',
      });
      if (!confirmed) return;
    }
    setAddingModule(false);
    setEditingModId(m.id);
    setModDraft(makeModuleDraft(m));
  };

  const selectNavFilter = (next: NavFilter) => {
    setNavFilter(next);
    presetScrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSaveModuleDraft = async () => {
    if (!currentPreset || !editingModule || !modDraft || !modDraft.name.trim()) return;
    const isBackend = modDraft.targetAgent === 'options' || modDraft.targetAgent === 'critic';
    setSavingMod(true);
    try {
      await api.patchPresetModule(currentPreset.id, editingModule.id, {
        name: modDraft.name.trim(),
        group: modDraft.group.trim() || '自定义模块',
        targetAgent: modDraft.targetAgent,
        placement: isBackend ? 'before_history' : modDraft.placement,
        thinkingCheck: isBackend ? '' : modDraft.thinkingCheck.trim(),
        content: modDraft.content,
      });
      await onPresetsRefresh();
      setEditingModId(null);
      setModDraft(null);
      showToast('已保存模块改动');
    } catch (err) {
      pushError('预设模块', '保存模块改动失败', err);
    } finally {
      setSavingMod(false);
    }
  };

  const handleDeleteEditingModule = async () => {
    if (!currentPreset || !editingModule) return;
    const confirmed = await confirm({
      title: '删除预设模块？',
      description: `确认删除模块「${editingModule.name}」？此操作不可撤销。`,
      confirmText: '确认删除',
      tone: 'danger',
    });
    if (!confirmed) return;
    try {
      await api.deletePresetModule(currentPreset.id, editingModule.id);
      await onPresetsRefresh();
      setEditingModId(null);
      setModDraft(null);
      showToast('已删除模块');
    } catch (err) {
      pushError('预设模块', '删除模块失败', err);
    }
  };

  return (
    <main className="df-canvas relative flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* 行 1：统一工坊页头 */}
      <div
        className="df-glass flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-3 py-2 sm:flex-nowrap sm:px-4"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {headerLeading}
          {currentPreset && (
            <div className="relative flex min-w-0 flex-1 items-center sm:max-w-[290px]">
              <DfSelect
                value={currentPreset.id}
                onChange={handleSwitchPreset}
                variant="subtle"
                size="sm"
                prefixIcon={<Sliders className="h-3.5 w-3.5" style={{ color: 'var(--accent-primary)' }} />}
                className="min-w-0 w-full font-medium"
                minMenuWidth={248}
                options={presets.map((p) => ({
                  value: p.id,
                  label: p.name,
                  badge: `${p.modules.filter((m) => m.enabled).length}/${p.modules.length}`,
                  description: hasActiveSave && p.id === activePresetId ? '当前会话生效中' : undefined,
                }))}
              />
              {hasAnyDirtyDraft && (
                <span
                  className="pointer-events-none absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full ring-2 ring-[var(--bg-panel)]"
                  style={{ background: 'var(--log-warn)' }}
                  title="当前预设存在未保存改动"
                />
              )}
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {currentPreset &&
            (!hasActiveSave ? (
              <button
                type="button"
                disabled
                data-testid="preset-apply-disabled"
                className="df-btn h-8 shrink-0 px-2.5 text-xs opacity-50"
                title="暂无活动会话，请先在书架或聊天页加载一个会话后再应用预设"
              >
                <span>无活动会话</span>
              </button>
            ) : isCurrentPresetActive ? (
              <span
                data-testid="preset-active-badge"
                className="df-pill h-7 shrink-0 px-2.5 text-[11px] font-medium"
                style={{ background: 'var(--accent-secondary-soft)', color: 'var(--accent-secondary)' }}
                title={activeSaveTitle ? `生效于会话：${activeSaveTitle}` : '当前会话生效中'}
              >
                {isMobile ? '生效中' : '当前会话生效中'}
              </span>
            ) : (
              <button
                type="button"
                disabled={applyingPreset}
                data-testid="preset-apply-btn"
                onClick={async () => {
                  setApplyingPreset(true);
                  try {
                    const ok = await onSelectSavePreset(currentPreset.id);
                    if (ok) {
                      showToast(`当前会话已切换至「${currentPreset.name}」`);
                    }
                  } finally {
                    setApplyingPreset(false);
                  }
                }}
                className="df-btn-primary h-8 shrink-0 px-2.5 text-xs sm:px-3"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>{applyingPreset ? '应用中…' : isMobile ? '应用' : '应用到当前会话'}</span>
              </button>
            ))}

          {currentPreset && (
            <button
              type="button"
              onClick={() => setPreviewOpen((v) => !v)}
              data-testid="preset-preview-btn"
              className="df-btn h-8 px-2.5 text-xs"
              style={
                previewOpen
                  ? { background: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' }
                  : undefined
              }
              title="查看实际发给 AI 的完整提示词内容"
            >
              <Eye className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">预览提示词</span>
            </button>
          )}

          <input ref={fileInputRef} type="file" accept=".json" className="hidden" onChange={handleImportNativeJson} />
          <div className="relative">
            <button
              type="button"
              onClick={() => setMoreMenuOpen((v) => !v)}
              className="df-btn h-8 w-8 p-0 text-xs"
              title="预设管理（新建、复制、导出/导入、删除）"
              aria-label="更多预设操作"
              aria-expanded={moreMenuOpen}
            >
              <MoreHorizontal className="h-4 w-4" />
            </button>
            {moreMenuOpen && (
              <>
                <div className="fixed inset-0 z-30" onClick={() => setMoreMenuOpen(false)} />
                <div
                  role="menu"
                  className="df-popover df-popover-in absolute right-0 top-full z-40 mt-1.5 w-52 space-y-0.5 p-1.5 text-xs"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      void handleCreatePreset();
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-[var(--bg-hover)]"
                    style={{ color: 'var(--text-main)' }}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>新建写作预设</span>
                  </button>
                  {currentPreset && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        void handleCreatePreset(currentPreset.id);
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-[var(--bg-hover)]"
                      style={{ color: 'var(--text-main)' }}
                    >
                      <Copy className="h-3.5 w-3.5" />
                      <span>复制当前预设</span>
                    </button>
                  )}
                  {currentPreset && (
                    <button
                      type="button"
                      role="menuitem"
                      disabled={exporting}
                      data-testid="preset-export-btn"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        void handleExportPreset();
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-40"
                      style={{ color: 'var(--text-main)' }}
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>{exporting ? '导出中…' : '导出预设文件 (JSON)'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    role="menuitem"
                    disabled={importing}
                    data-testid="preset-import-btn"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      fileInputRef.current?.click();
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-40"
                    style={{ color: 'var(--accent-primary)' }}
                  >
                    <Upload className="h-3.5 w-3.5" />
                    <span>{importing ? '导入中…' : '导入预设文件 (JSON)'}</span>
                  </button>
                  {currentPreset && presets.length > 1 && (
                    <>
                      <div className="my-1 h-px" style={{ background: 'var(--border-subtle)' }} />
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setMoreMenuOpen(false);
                          void handleDeletePreset();
                        }}
                        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-[var(--accent-danger-soft)]"
                        style={{ color: 'var(--accent-danger)' }}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>删除当前预设</span>
                      </button>
                    </>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {/* 行 2：固定 2 主页签 + 右侧轻量化状态摘要 */}
      <div
        role="tablist"
        aria-label="写作预设编辑页签"
        className="flex shrink-0 items-center justify-between gap-2 border-b px-3 sm:px-4"
        style={{ background: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="df-hscroll flex items-center gap-1">
          <button
            type="button"
            role="tab"
            aria-selected={mainTab === 'preset'}
            onClick={() => void handleSwitchMainTab('preset')}
            className="flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-medium transition-colors"
            style={{
              borderColor: mainTab === 'preset' ? 'var(--accent-primary)' : 'transparent',
              color: mainTab === 'preset' ? 'var(--accent-primary)' : 'var(--text-muted)',
            }}
          >
            <Layers className="h-3.5 w-3.5 shrink-0" />
            <span>写作风格与模块</span>
            {(specDirty || modDirty) && (
              <span className="h-1.5 w-1.5 rounded-full" style={{ background: 'var(--log-warn)' }} />
            )}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mainTab === 'rules'}
            onClick={() => void handleSwitchMainTab('rules')}
            className="flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-medium transition-colors"
            style={{
              borderColor: mainTab === 'rules' ? 'var(--accent-primary)' : 'transparent',
              color: mainTab === 'rules' ? 'var(--accent-primary)' : 'var(--text-muted)',
            }}
          >
            <Code2 className="h-3.5 w-3.5 shrink-0" />
            <span>正文排版与净化</span>
            {ruleDirty && (
              <span className="h-1.5 w-1.5 rounded-full" style={{ background: 'var(--log-warn)' }} />
            )}
          </button>
        </div>

        {mainTab === 'preset' && currentPreset && (
          <div className="hidden items-center gap-3 text-[11px] sm:flex" style={{ color: 'var(--text-muted)' }}>
            <span>
              已启用 <strong className="df-tabular font-mono font-medium" style={{ color: 'var(--text-secondary)' }}>{presetOverview.enabledModules}/{presetOverview.totalModules}</strong>
            </span>
            <span className="opacity-35">·</span>
            <span className="df-tabular font-mono">~{formatTokens(presetOverview.totalTokens)} tok</span>
          </div>
        )}
      </div>

      {/* ==================== TAB 1: 写作风格与模块（左分组目录 + 右扁平卡片工作台） ==================== */}
      {mainTab === 'preset' && currentPreset && (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <datalist id="df-preset-groups-list">
            {existingGroups.map((g) => (
              <option key={g} value={g} />
            ))}
          </datalist>
          <datalist id="df-preset-radiogroups-list">
            {existingRadioGroups.map((rg) => (
              <option key={rg} value={rg} />
            ))}
          </datalist>

          <div className="flex min-h-0 flex-1 overflow-hidden">
            {/* 左侧目录栏（920px+ 常驻：按阶段与语义分组快速聚焦） */}
            <aside
              className="df-preset-sidebar hidden w-[224px] shrink-0 flex-col overflow-hidden min-[920px]:flex xl:w-[240px]"
              aria-label="预设分组导航"
            >
              <div className="min-h-0 flex-1 overflow-y-auto px-2.5 py-3.5">
                <div className="space-y-0.5">
                  <button
                    type="button"
                    onClick={() => selectNavFilter({ kind: 'all' })}
                    className="df-preset-nav-item"
                    data-active={navFilter.kind === 'all' ? 'true' : 'false'}
                  >
                    <span>全部模块</span>
                    <span className="df-tabular font-mono text-[10.5px] opacity-75">
                      {presetOverview.enabledModules}/{presetOverview.totalModules}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => selectNavFilter({ kind: 'enabled' })}
                    className="df-preset-nav-item"
                    data-active={navFilter.kind === 'enabled' ? 'true' : 'false'}
                  >
                    <span>当前已启用</span>
                    <span className="df-tabular font-mono text-[10.5px] opacity-75">
                      {presetOverview.enabledModules}
                    </span>
                  </button>
                </div>

                <div className="my-3 h-px" style={{ background: 'var(--border-subtle)' }} />

                <nav className="space-y-3" aria-label="注入位与语义分组">
                  {SECTION_ORDER.map((section) => {
                    const list = modulesBySection.get(section.key) || [];
                    const buckets = groupsBySection.get(section.key) || [];
                    const enabled = list.filter((m) => m.enabled).length;
                    const stageActive = navFilter.kind === 'stage' && navFilter.stage === section.key;

                    return (
                      <div key={section.key} className="space-y-0.5">
                        <button
                          type="button"
                          onClick={() => selectNavFilter({ kind: 'stage', stage: section.key })}
                          className="df-preset-nav-stage"
                          data-active={stageActive ? 'true' : 'false'}
                          title={section.shortHint}
                        >
                          <span className="flex min-w-0 items-center gap-1.5">
                            <span
                              className="df-preset-stage-dot"
                              style={{ background: section.dotColor }}
                            />
                            <span className="truncate">{section.shortTitle}</span>
                          </span>
                          <span className="df-tabular shrink-0 font-mono text-[10px] font-normal opacity-80">
                            {enabled}/{list.length}
                          </span>
                        </button>

                        {buckets.map((bucket) => {
                          const gEnabled = bucket.modules.filter((m) => m.enabled).length;
                          const groupActive =
                            navFilter.kind === 'group' &&
                            navFilter.stage === section.key &&
                            navFilter.group === bucket.groupName;
                          return (
                            <button
                              key={`${section.key}::${bucket.groupName}`}
                              type="button"
                              onClick={() =>
                                selectNavFilter({
                                  kind: 'group',
                                  stage: section.key,
                                  group: bucket.groupName,
                                })
                              }
                              className="df-preset-nav-item pl-5"
                              data-active={groupActive ? 'true' : 'false'}
                              title={bucket.groupName}
                            >
                              <span className="truncate">{bucket.groupName}</span>
                              <span className="df-tabular shrink-0 font-mono text-[10px] opacity-70">
                                {gEnabled}/{bucket.modules.length}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    );
                  })}
                </nav>
              </div>

              <div
                className="shrink-0 border-t px-3.5 py-2.5 text-[10.5px] leading-relaxed"
                style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
              >
                开关与排序即时保存；点击任意模块可在右侧抽屉编辑文案。
              </div>
            </aside>

            {/* 右侧主画布 */}
            <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
              {/* 窄屏/移动端紧凑阶段筛选条 */}
              <div
                className="df-hscroll flex shrink-0 items-center gap-1.5 border-b px-3 py-2 min-[920px]:hidden"
                style={{ background: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
                aria-label="预设阶段筛选"
              >
                <button
                  type="button"
                  onClick={() => selectNavFilter({ kind: 'all' })}
                  className="df-preset-mobile-chip"
                  data-active={navFilter.kind === 'all' ? 'true' : 'false'}
                >
                  <span>全部</span>
                  <span className="font-mono text-[10px] opacity-75">
                    {presetOverview.enabledModules}/{presetOverview.totalModules}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => selectNavFilter({ kind: 'enabled' })}
                  className="df-preset-mobile-chip"
                  data-active={navFilter.kind === 'enabled' ? 'true' : 'false'}
                >
                  <span>已启用</span>
                  <span className="font-mono text-[10px] opacity-75">{presetOverview.enabledModules}</span>
                </button>
                {SECTION_ORDER.map((section) => {
                  const list = modulesBySection.get(section.key) || [];
                  const enabled = list.filter((m) => m.enabled).length;
                  const active =
                    (navFilter.kind === 'stage' || navFilter.kind === 'group') &&
                    navFilter.stage === section.key;
                  return (
                    <button
                      key={section.key}
                      type="button"
                      onClick={() => selectNavFilter({ kind: 'stage', stage: section.key })}
                      className="df-preset-mobile-chip"
                      data-active={active ? 'true' : 'false'}
                    >
                      <span
                        className="df-preset-stage-dot"
                        style={{ background: section.dotColor }}
                      />
                      <span>{section.shortTitle}</span>
                      <span className="font-mono text-[10px] opacity-75">
                        {enabled}/{list.length}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div
                ref={presetScrollRef}
                className="min-h-0 flex-1 overflow-y-auto px-3 py-4 sm:px-6 sm:py-5"
              >
                <div className="mx-auto max-w-[880px] space-y-5 text-xs">
                  {/* 顶部单行紧凑摘要条：单回篇幅 + 上下文预算（全页唯一，零重复） */}
                  {specDraft && (
                    <section className="df-preset-summary-strip" data-testid="preset-spec-bar">
                      <div className="grid grid-cols-1 gap-4 md:grid-cols-[auto_1fr] md:items-center">
                        <div className="flex flex-wrap items-center gap-3">
                          <div className="min-w-[64px]">
                            <div className="text-xs font-semibold" style={{ color: 'var(--text-main)' }}>
                              单回篇幅
                            </div>
                            <div className="mt-0.5 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                              留空不封顶
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5">
                            <input
                              type="number"
                              min={50}
                              step={100}
                              data-testid="preset-min-chars"
                              aria-label="目标最小字数"
                              value={specDraft.targetMinChars}
                              onChange={(e) =>
                                setSpecDraft({ ...specDraft, targetMinChars: Number(e.target.value) || 50 })
                              }
                              className="df-input df-tabular h-8 w-[84px] px-2.5 text-center font-mono text-xs"
                            />
                            <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
                              –
                            </span>
                            <input
                              type="number"
                              min={50}
                              step={100}
                              data-testid="preset-max-chars"
                              aria-label="目标上限字数"
                              value={specDraft.targetMaxChars ?? ''}
                              onChange={(e) =>
                                setSpecDraft({
                                  ...specDraft,
                                  targetMaxChars: e.target.value ? Number(e.target.value) : undefined,
                                })
                              }
                              placeholder="不封顶"
                              className="df-input df-tabular h-8 w-[84px] px-2.5 text-center font-mono text-xs"
                            />
                            <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                              字
                            </span>
                          </div>


                        </div>

                        <div className="df-preset-budget-col min-w-0" data-testid="preset-token-budget">
                          <div className="flex items-center justify-between gap-2 text-[11px]">
                            <span
                              className="font-medium"
                              style={{ color: 'var(--text-secondary)' }}
                              title="基础规则置于前情之前可命中缓存前缀；灵感微调与写前强调每轮动态生效"
                            >
                              提示词占用
                            </span>
                            <span className="df-tabular font-mono" style={{ color: 'var(--text-muted)' }}>
                              ~{formatTokens(presetOverview.totalTokens)} tok
                            </span>
                          </div>
                          <div className="df-preset-token-track mt-2">
                            <span className="df-preset-token-cold" style={{ width: `${presetOverview.coldPct}%` }} />
                            <span className="df-preset-token-after" style={{ width: `${presetOverview.afterPct}%` }} />
                            <span className="df-preset-token-post" style={{ width: `${presetOverview.postPct}%` }} />
                          </div>
                          <div
                            className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10.5px]"
                            style={{ color: 'var(--text-muted)' }}
                          >
                            <span className="inline-flex items-center gap-1" title="放在历史前情之前，支持缓存前缀">
                              <span className="h-1.5 w-1.5 rounded-full" style={{ background: 'var(--accent-secondary)' }} />
                              基础规则 {formatTokens(coldHotTokenStats.coldTok)}
                            </span>
                            <span className="inline-flex items-center gap-1" title="放在你的行动之前，支持随机灵感">
                              <span className="h-1.5 w-1.5 rounded-full" style={{ background: 'var(--accent-primary)' }} />
                              灵感微调 {formatTokens(coldHotTokenStats.afterTok)}
                            </span>
                            <span className="inline-flex items-center gap-1" title="紧贴动笔之前的高权重强调">
                              <span className="h-1.5 w-1.5 rounded-full" style={{ background: 'var(--accent-danger)' }} />
                              写前强调 {formatTokens(coldHotTokenStats.postTok)}
                            </span>
                          </div>
                        </div>
                      </div>

                      {(coldHotTokenStats.hotTok > 2500 || coldHotTokenStats.hasThoughtchain) && (
                        <div
                          className="mt-3 flex flex-wrap gap-2 border-t pt-2.5"
                          style={{ borderColor: 'var(--border-subtle)' }}
                        >
                          {coldHotTokenStats.hotTok > 2500 && (
                            <span
                              className="inline-flex items-center gap-1.5 rounded-lg px-2 py-0.5 text-[10.5px]"
                              style={{ background: 'rgba(245, 158, 11, 0.11)', color: 'var(--log-warn)' }}
                            >
                              <AlertTriangle className="h-3 w-3 shrink-0" />
                              灵感微调与写前强调合计超 2,500 tok，建议适当精简
                            </span>
                          )}
                          {coldHotTokenStats.hasThoughtchain && (
                            <span
                              className="inline-flex items-center gap-1.5 rounded-lg px-2 py-0.5 text-[10.5px]"
                              style={{ background: 'rgba(245, 158, 11, 0.11)', color: 'var(--log-warn)' }}
                            >
                              <AlertTriangle className="h-3 w-3 shrink-0" />
                              已开启显示思考框自查（思考内容会自动收纳进折叠思考框，不混入正文）
                            </span>
                          )}
                        </div>
                      )}
                    </section>
                  )}

                  {/* 操作工具栏：搜索 + 当前视图筛选指示 + 缝合/新增 */}
                  <div className="flex flex-wrap items-center justify-between gap-2.5">
                    <div className="flex min-w-0 flex-1 items-center gap-2">
                      <div className="relative min-w-0 flex-1 sm:max-w-[280px]">
                        <Search
                          className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2"
                          style={{ color: 'var(--text-muted)' }}
                        />
                        <input
                          type="text"
                          value={moduleSearch}
                          onChange={(e) => setModuleSearch(e.target.value)}
                          placeholder="搜索模块名称、分组或关键词…"
                          className="df-input h-8 w-full pl-8 pr-7 text-xs"
                        />
                        {moduleSearch && (
                          <button
                            type="button"
                            onClick={() => setModuleSearch('')}
                            className="absolute right-2 top-1/2 -translate-y-1/2 opacity-60 hover:opacity-100"
                            aria-label="清空搜索"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>

                      {navFilter.kind !== 'all' && (
                        <button
                          type="button"
                          onClick={() => selectNavFilter({ kind: 'all' })}
                          className="df-btn-ghost h-8 gap-1 px-2 text-[11px]"
                          style={{ color: 'var(--accent-primary)' }}
                        >
                          <span>
                            {navFilter.kind === 'enabled'
                              ? '当前已启用'
                              : navFilter.kind === 'stage'
                                ? SECTION_ORDER.find((s) => s.key === navFilter.stage)?.shortTitle
                                : navFilter.group}
                          </span>
                          <X className="h-3 w-3" />
                        </button>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      {!isFocusedFilter && visibleSections.length > 0 && (
                        <button
                          type="button"
                          onClick={() => handleExpandCollapseAll(anyGroupCollapsedInAllView)}
                          className="df-btn-ghost hidden h-8 px-2.5 text-[11px] sm:inline-flex"
                        >
                          {anyGroupCollapsedInAllView ? '全部展开' : '全部收起'}
                        </button>
                      )}
                      <button
                        type="button"
                        data-testid="preset-stitch-btn"
                        onClick={openStitchModal}
                        className="df-btn h-8 px-2.5 text-xs"
                        title="从其他预设挑选模块复制到当前预设"
                      >
                        <GitMerge className="h-3.5 w-3.5" />
                        <span>从其他预设导入</span>
                      </button>
                      <button
                        type="button"
                        data-testid="preset-add-module-btn"
                        onClick={openAddModuleDrawer}
                        className="df-btn-primary h-8 px-3 text-xs"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        <span>新增模块</span>
                      </button>
                    </div>
                  </div>

                  {/* 扁平阶段 + 统一分组卡片流（零阶梯缩进、零嵌套盒子） */}
                  {visibleSections.length === 0 ? (
                    <div
                      className="df-card flex flex-col items-center gap-2 py-12 text-center"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      <div className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                        {isSearchActive
                          ? `未找到匹配「${moduleSearch.trim()}」的模块`
                          : navFilter.kind === 'enabled'
                            ? '当前预设尚无已启用的模块'
                            : '当前筛选下暂无模块'}
                      </div>
                      {(isSearchActive || navFilter.kind !== 'all') && (
                        <button
                          type="button"
                          onClick={() => {
                            setModuleSearch('');
                            selectNavFilter({ kind: 'all' });
                          }}
                          className="df-btn h-7 px-3 text-[11px]"
                        >
                          返回全部模块
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-6">
                      {visibleSections.map(({ sectionDef, buckets, stageTotal, stageEnabled }) => (
                        <section
                          key={sectionDef.key}
                          className="df-preset-stage"
                          data-preset-section={sectionDef.key}
                        >
                          <div className="df-preset-stage-bar">
                            <div className="flex min-w-0 flex-wrap items-center gap-2">
                              <span
                                className="df-preset-stage-dot"
                                style={{ background: sectionDef.dotColor }}
                              />
                              <h3
                                className="text-xs font-semibold tracking-wide"
                                style={{ color: 'var(--text-main)' }}
                              >
                                {sectionDef.title}
                              </h3>
                              <span
                                className="text-[11px]"
                                style={{ color: 'var(--text-muted)' }}
                              >
                                {sectionDef.shortHint}
                              </span>
                            </div>
                            <span
                              className="df-tabular shrink-0 font-mono text-[11px]"
                              style={{ color: 'var(--text-muted)' }}
                            >
                              {stageEnabled}/{stageTotal}
                            </span>
                          </div>

                          {buckets.length === 0 ? (
                            <div
                              className="df-preset-group-card px-4 py-6 text-center text-[11.5px]"
                              style={{ color: 'var(--text-muted)' }}
                            >
                              此分区暂无模块，点击右上角「新增模块」即可放入此处。
                            </div>
                          ) : (
                            <div className="space-y-3">
                              {buckets.map((bucket, bucketIndex) => {
                                const open = isGroupOpen(
                                  sectionDef.key,
                                  bucket.groupName,
                                  bucketIndex,
                                  bucket.modules,
                                );
                                const subEnabled = bucket.modules.filter((m) => m.enabled).length;
                                const hasDirector = bucket.modules.some((m) => m.targetAgent === 'director');
                                const activeSummary = !open ? buildGroupActiveSummary(bucket) : '';
                                const toggleSiblingIds = bucket.items
                                  .filter((it): it is { kind: 'module'; module: PresetModule } => it.kind === 'module')
                                  .map((it) => it.module.id);

                                return (
                                  <div
                                    key={`${sectionDef.key}__${bucket.groupName}`}
                                    className="df-preset-group-card"
                                    data-preset-subgroup={bucket.groupName}
                                  >
                                    <button
                                      type="button"
                                      onClick={() => toggleGroupOpen(sectionDef.key, bucket.groupName, open)}
                                      aria-expanded={open}
                                      className="df-preset-group-header"
                                    >
                                      <div className="flex min-w-0 flex-1 items-center gap-2">
                                        {open ? (
                                          <ChevronDown
                                            className="h-3.5 w-3.5 shrink-0"
                                            style={{ color: 'var(--text-muted)' }}
                                          />
                                        ) : (
                                          <ChevronRight
                                            className="h-3.5 w-3.5 shrink-0"
                                            style={{ color: 'var(--text-muted)' }}
                                          />
                                        )}
                                        <span
                                          className="truncate text-[13px] font-semibold"
                                          style={{ color: 'var(--text-main)' }}
                                        >
                                          {bucket.groupName}
                                        </span>
                                        {hasDirector && (
                                          <span
                                            className="hidden shrink-0 text-[10.5px] sm:inline"
                                            style={{ color: 'var(--accent-secondary)' }}
                                          >
                                            · 含剧情规划
                                          </span>
                                        )}
                                        {!open && activeSummary && (
                                          <span
                                            className="hidden min-w-0 flex-1 truncate text-[11px] font-normal md:inline"
                                            style={{ color: 'var(--text-muted)' }}
                                          >
                                            — {activeSummary}
                                          </span>
                                        )}
                                      </div>
                                      <span
                                        className="df-tabular shrink-0 font-mono text-[11px]"
                                        style={{ color: 'var(--text-muted)' }}
                                      >
                                        {subEnabled}/{bucket.modules.length}
                                      </span>
                                    </button>

                                    {open && (
                                      <div className="df-preset-group-body">
                                        {bucket.items.map((entry) => {
                                          if (entry.kind === 'radio_group') {
                                            const activeRadio = entry.modules.find((m) => m.enabled) || null;
                                            const defaultEditTarget = activeRadio || entry.modules[0];
                                            return (
                                              <div
                                                key={`rg_${entry.group}`}
                                                className="df-preset-radio-block"
                                                data-radio-group={entry.group}
                                              >
                                                <div className="mb-2.5 flex items-center justify-between gap-2">
                                                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                                                    <span
                                                      className="text-xs font-medium"
                                                      style={{ color: 'var(--text-secondary)' }}
                                                    >
                                                      {entry.group}
                                                    </span>
                                                    {activeRadio ? (
                                                      <span
                                                        className="df-tabular font-mono text-[10.5px]"
                                                        style={{ color: 'var(--text-muted)' }}
                                                      >
                                                        ~{formatTokens(estimateTokens(activeRadio.content))} tok
                                                      </span>
                                                    ) : (
                                                      <span
                                                        className="text-[10.5px]"
                                                        style={{ color: 'var(--text-muted)' }}
                                                      >
                                                        未指定（交由作品决定）
                                                      </span>
                                                    )}
                                                  </div>
                                                  {defaultEditTarget && (
                                                    <button
                                                      type="button"
                                                      onClick={() => openModuleEditor(defaultEditTarget)}
                                                      className="df-btn-ghost h-6 gap-1 px-2 text-[11px]"
                                                      style={{ color: 'var(--text-muted)' }}
                                                      title={`编辑「${entry.group}」单选组文案`}
                                                    >
                                                      <Pencil className="h-3 w-3" />
                                                      <span>编辑</span>
                                                    </button>
                                                  )}
                                                </div>

                                                <div className="flex flex-wrap gap-1.5">
                                                  {entry.modules.map((m) => {
                                                    const picked = m.enabled;
                                                    const { primary, note } = formatRadioOptionLabel(
                                                      m.name,
                                                      entry.group,
                                                    );
                                                    return (
                                                      <div key={m.id} className="flex items-center gap-1">
                                                        <button
                                                          type="button"
                                                          data-radio-option={m.id}
                                                          data-selected={picked ? 'true' : 'false'}
                                                          aria-pressed={picked}
                                                          onClick={async () => {
                                                            try {
                                                              await api.patchPresetModule(currentPreset.id, m.id, {
                                                                enabled: !picked,
                                                              });
                                                              await onPresetsRefresh();
                                                              if (
                                                                editingModId &&
                                                                entry.modules.some((x) => x.id === editingModId)
                                                              ) {
                                                                setEditingModId(m.id);
                                                                setModDraft(makeModuleDraft(m));
                                                              }
                                                              showToast(
                                                                picked
                                                                  ? `已关闭「${entry.group}」`
                                                                  : `已切换为「${primary}」`,
                                                              );
                                                            } catch (err) {
                                                              pushError('预设模块', '切换单选模块失败', err);
                                                            }
                                                          }}
                                                          className="df-preset-choice-chip"
                                                          title={
                                                            picked
                                                              ? `${m.name}（再次点击可关闭，交由作品决定）`
                                                              : `${m.name}（点击启用）`
                                                          }
                                                        >
                                                          {picked && <Check className="h-3 w-3 shrink-0" />}
                                                          <span className="truncate">{primary}</span>
                                                          {note && note.length <= 12 && (
                                                            <span className="text-[10.5px] opacity-65">
                                                              {note}
                                                            </span>
                                                          )}
                                                        </button>
                                                        <button
                                                          type="button"
                                                          onClick={() => openModuleEditor(m)}
                                                          className="df-btn-ghost h-6 w-6 shrink-0 p-0"
                                                          title={`编辑「${primary}」文案`}
                                                          aria-label={`编辑「${primary}」文案`}
                                                        >
                                                          <Pencil className="h-3 w-3" />
                                                        </button>
                                                      </div>
                                                    );
                                                  })}
                                                </div>
                                              </div>
                                            );
                                          }

                                          const m = entry.module;
                                          const isEditingThis = editingModId === m.id;
                                          const sibIdx = toggleSiblingIds.indexOf(m.id);
                                          return (
                                            <div
                                              key={m.id}
                                              className="df-preset-toggle-row"
                                              data-editing={isEditingThis ? 'true' : 'false'}
                                              data-preset-module={m.id}
                                            >
                                              <div className="flex min-w-0 flex-1 items-center gap-3">
                                                <PresetSwitch
                                                  checked={m.enabled}
                                                  ariaLabel={`启用模块 ${m.name}`}
                                                  onChange={async (checked) => {
                                                    try {
                                                      await api.patchPresetModule(currentPreset.id, m.id, {
                                                        enabled: checked,
                                                      });
                                                      await onPresetsRefresh();
                                                      showToast('已自动保存');
                                                    } catch (err) {
                                                      pushError('预设模块', '切换模块启用状态失败', err);
                                                    }
                                                  }}
                                                />
                                                <button
                                                  type="button"
                                                  onClick={() => openModuleEditor(m)}
                                                  className="flex min-w-0 flex-1 items-center gap-2 text-left"
                                                  style={{ opacity: m.enabled || isEditingThis ? 1 : 0.56 }}
                                                >
                                                  <span
                                                    className="truncate text-[12.5px] font-medium"
                                                    style={{ color: 'var(--text-main)' }}
                                                  >
                                                    {m.name}
                                                  </span>
                                                  {m.targetAgent === 'director' && (
                                                    <span
                                                      className="hidden shrink-0 text-[10.5px] sm:inline"
                                                      style={{ color: 'var(--accent-secondary)' }}
                                                    >
                                                      · 含剧情规划
                                                    </span>
                                                  )}
                                                  {m.thinkingCheck && (
                                                    <span
                                                      className="hidden shrink-0 text-[10.5px] sm:inline"
                                                      style={{ color: 'var(--text-muted)' }}
                                                      title={`写前自查要点：${m.thinkingCheck}`}
                                                    >
                                                      · 含自查
                                                    </span>
                                                  )}
                                                </button>
                                              </div>

                                              <div className="flex shrink-0 items-center gap-1">
                                                <span
                                                  className="df-tabular mr-1 font-mono text-[10.5px]"
                                                  style={{ color: 'var(--text-muted)' }}
                                                >
                                                  ~{formatTokens(estimateTokens(m.content))}
                                                </span>
                                                {toggleSiblingIds.length > 1 && (
                                                  <div className="df-preset-row-reorder">
                                                    <button
                                                      type="button"
                                                      disabled={sibIdx <= 0}
                                                      onClick={() => void handleMoveModule(m.id, 'up', toggleSiblingIds)}
                                                      className="df-btn-ghost h-6 w-6 p-0 disabled:opacity-25"
                                                      title="上移排序"
                                                      aria-label={`上移 ${m.name}`}
                                                    >
                                                      <ArrowUp className="h-3 w-3" />
                                                    </button>
                                                    <button
                                                      type="button"
                                                      disabled={sibIdx < 0 || sibIdx >= toggleSiblingIds.length - 1}
                                                      onClick={() =>
                                                        void handleMoveModule(m.id, 'down', toggleSiblingIds)
                                                      }
                                                      className="df-btn-ghost h-6 w-6 p-0 disabled:opacity-25"
                                                      title="下移排序"
                                                      aria-label={`下移 ${m.name}`}
                                                    >
                                                      <ArrowDown className="h-3 w-3" />
                                                    </button>
                                                  </div>
                                                )}
                                                <button
                                                  type="button"
                                                  onClick={() => openModuleEditor(m)}
                                                  className="df-btn-ghost h-7 gap-1 px-2 text-[11px]"
                                                  style={{
                                                    color: isEditingThis
                                                      ? 'var(--accent-primary)'
                                                      : 'var(--text-muted)',
                                                  }}
                                                >
                                                  <Pencil className="h-3 w-3" />
                                                  <span className="hidden sm:inline">编辑</span>
                                                </button>
                                              </div>
                                            </div>
                                          );
                                        })}
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </section>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* 仅在篇幅规格变脏时浮现吸底保存条 */}
          {specDirty && specDraft && (
            <div
              data-testid="preset-spec-savebar"
              className="df-glass flex shrink-0 flex-wrap items-center justify-between gap-2 border-t px-4 py-2 text-xs sm:px-6"
              style={{ borderColor: 'var(--border-strong)' }}
            >
              <div className="flex items-center gap-2">
                <span className="h-2 w-2 rounded-full" style={{ background: 'var(--log-warn)' }} />
                <span className="font-medium">篇幅字数规格有未保存修改</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={savingSpec}
                  onClick={() => setSpecDraft(structuredClone(savedSpecBaseline))}
                  className="df-btn h-7 px-3 text-xs"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>放弃更改</span>
                </button>
                <button
                  type="button"
                  disabled={savingSpec}
                  onClick={() => void handleSaveSpec()}
                  className="df-btn-primary h-7 px-3.5 text-xs"
                >
                  <Save className="h-3.5 w-3.5" />
                  <span>{savingSpec ? '保存中…' : '保存规格'}</span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ==================== TAB 2: 正文排版与净化 ==================== */}
      {mainTab === 'rules' && (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {isMobile && mobileRuleView === 'editor' && (
            <div
              className="flex shrink-0 items-center justify-between gap-2 border-b px-3 py-2"
              style={{ background: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
            >
              <button
                type="button"
                onClick={() => setMobileRuleView('list')}
                className="df-btn-ghost h-8 gap-1 px-2 text-xs"
                style={{ color: 'var(--accent-primary)' }}
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>返回规则列表</span>
              </button>
              <span className="min-w-0 flex-1 truncate text-center text-xs font-semibold">
                {editingRule ? (ruleIsNew ? '新建规则' : editingRule.name) : '编辑规则'}
              </span>
            </div>
          )}

          <div className="flex min-h-0 flex-1 overflow-hidden">
            {/* 左列：三层分段切换 + 筛选 + 扁平规则列表 */}
            <div
              className={`${
                isMobile
                  ? mobileRuleView === 'list'
                    ? 'flex w-full flex-1 flex-col overflow-hidden'
                    : 'hidden'
                  : 'flex w-[340px] shrink-0 flex-col border-r'
              }`}
              style={{ background: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
            >
              <div className="space-y-2.5 border-b p-3" style={{ borderColor: 'var(--border-subtle)' }}>
                <div className="df-segmented grid w-full grid-cols-3 text-[11px]" role="tablist" aria-label="规则生效层级">
                  {(
                    [
                      ['global', '全局', globalTextRules.length],
                      ['preset', '当前预设', currentPreset?.textRules?.length || 0],
                      ['worldpack', '指定作品', targetRuleWpMeta?.textRules?.length || 0],
                    ] as const
                  ).map(([k, label, count]) => (
                    <button
                      key={k}
                      type="button"
                      role="tab"
                      aria-selected={ruleTier === k}
                      data-active={ruleTier === k ? 'true' : 'false'}
                      onClick={async () => {
                        if (k === ruleTier) return;
                        if (ruleDirty) {
                          const confirmed = await confirm({
                            title: '放弃规则修改？',
                            description: '当前规则有未保存修改，确认放弃并切换层级？',
                            confirmText: '放弃并切换',
                            tone: 'danger',
                          });
                          if (!confirmed) return;
                        }
                        setRuleTier(k);
                        setEditingRule(null);
                        setRuleIsNew(false);
                      }}
                      className="df-segmented-item h-7 px-1 font-medium"
                      style={{
                        color: ruleTier === k ? 'var(--accent-primary)' : 'var(--text-muted)',
                      }}
                    >
                      <span>{label}</span>
                      <span className="df-tabular font-mono text-[10px] opacity-70">{count}</span>
                    </button>
                  ))}
                </div>

                {ruleTier === 'worldpack' && (
                  <div className="space-y-1" data-testid="rules-worldpack-picker">
                    <DfSelect
                      value={selectedRuleWpId}
                      onChange={handleSwitchRuleWorldPack}
                      options={worldpacks.map((w) => ({
                        value: w.id,
                        label: w.title,
                        badge: `${w.entityCount}词条`,
                      }))}
                      placeholder="选择目标作品"
                      size="sm"
                      className="w-full"
                    />
                  </div>
                )}

                <div className="flex items-center gap-1.5">
                  <div className="relative min-w-0 flex-1">
                    <Search
                      className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2"
                      style={{ color: 'var(--text-muted)' }}
                    />
                    <input
                      type="text"
                      value={ruleSearch}
                      onChange={(e) => setRuleSearch(e.target.value)}
                      placeholder="筛选规则名或正则…"
                      className="df-input h-8 w-full pl-8 pr-6 text-xs"
                    />
                    {ruleSearch && (
                      <button
                        type="button"
                        onClick={() => setRuleSearch('')}
                        className="absolute right-2 top-1/2 -translate-y-1/2 opacity-60 hover:opacity-100"
                        aria-label="清空规则搜索"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={ruleTier === 'worldpack' && !targetRuleWpMeta}
                    onClick={() => {
                      if (ruleDirty) setRuleCreateConfirmOpen(true);
                      else createFreshRule();
                    }}
                    className="df-btn-primary h-8 shrink-0 px-2.5 text-xs"
                    title="在当前层级新增规则"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>新增</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setTesterOpen((v) => !v);
                      if (isMobile && !testerOpen) setMobileRuleView('editor');
                    }}
                    className="df-btn h-8 shrink-0 px-2 text-xs"
                    style={
                      testerOpen
                        ? { background: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' }
                        : undefined
                    }
                    title="展开或收起三层合并实时测试台"
                  >
                    <FlaskConical className="h-3.5 w-3.5" />
                  </button>
                </div>

                {/* 轻量阶段筛选芯片 */}
                <div className="df-hscroll flex items-center gap-1 text-[10.5px]">
                  {(
                    [
                      ['all', '全部'],
                      ['on_store', '入库清理'],
                      ['for_prompt', '对 AI 隐藏'],
                      ['for_display', '阅读美化'],
                    ] as const
                  ).map(([scopeKey, label]) => {
                    const active = ruleScopeFilter === scopeKey;
                    return (
                      <button
                        key={scopeKey}
                        type="button"
                        onClick={() => setRuleScopeFilter(scopeKey)}
                        className="shrink-0 rounded-md px-2 py-1 font-medium transition-colors"
                        style={{
                          background: active ? 'var(--accent-primary-soft)' : 'transparent',
                          color: active ? 'var(--accent-primary)' : 'var(--text-muted)',
                        }}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex-1 overflow-y-auto text-xs">
                {ruleTier === 'worldpack' && loadingRuleWp ? (
                  <div className="py-10 text-center text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    正在读取作品文本规则…
                  </div>
                ) : filteredTierRules.length === 0 ? (
                  <div className="px-4 py-10 text-center text-[11px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                    {activeTierRules.length === 0
                      ? `当前层级暂无规则（三层合并共生效 ${mergedAllRules.filter((r) => r.enabled).length} 条）。`
                      : '没有符合筛选条件的规则。'}
                  </div>
                ) : (
                  filteredTierRules.map((r) => {
                    const sm = SCOPE_META[r.scope];
                    const selected = editingRule?.id === r.id;
                    return (
                      <div
                        key={r.id}
                        className="df-rule-row"
                        data-selected={selected ? 'true' : 'false'}
                        onClick={async () => {
                          if (editingRule?.id !== r.id && ruleDirty) {
                            const confirmed = await confirm({
                              title: '放弃规则修改？',
                              description: '当前规则有未保存修改，确认放弃并切换？',
                              confirmText: '放弃并切换',
                              tone: 'danger',
                            });
                            if (!confirmed) return;
                          }
                          setRuleIsNew(false);
                          setEditingRule(structuredClone(r));
                          if (isMobile) setMobileRuleView('editor');
                        }}
                      >
                        <div className="pt-0.5">
                          <PresetSwitch
                            checked={r.enabled}
                            ariaLabel={`启用规则 ${r.name}`}
                            onChange={async (checked) => {
                              try {
                                const next = activeTierRules.map((x) =>
                                  x.id === r.id ? { ...x, enabled: checked } : x,
                                );
                                await persistTierRules(next, '已自动保存');
                                setEditingRule((prev) =>
                                  prev && prev.id === r.id ? { ...prev, enabled: checked } : prev,
                                );
                              } catch (err) {
                                pushError('正文排版与净化', '切换规则开关失败', err);
                              }
                            }}
                          />
                        </div>
                        <div
                          className="min-w-0 flex-1"
                          style={{ opacity: r.enabled || selected ? 1 : 0.54 }}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className="truncate text-[12.5px] font-medium"
                              style={{ color: 'var(--text-main)' }}
                            >
                              {r.name}
                            </span>
                            <span
                              className="inline-flex shrink-0 items-center gap-1 text-[10px]"
                              style={{ color: 'var(--text-muted)' }}
                            >
                              <span className="h-1.5 w-1.5 rounded-full" style={{ background: sm.color }} />
                              <span>{sm.label}</span>
                            </span>
                          </div>
                          <div
                            className="mt-1 truncate font-mono text-[10.5px] opacity-65"
                            style={{ color: 'var(--text-muted)' }}
                          >
                            /{r.pattern}/{r.flags || 'gi'}
                          </div>
                          {r.component && (
                            <div className="mt-0.5 text-[10px]" style={{ color: 'var(--accent-secondary)' }}>
                              渲染组件：{COMPONENT_LABELS[r.component] || r.component}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            {/* 右列：规范标注的规则编辑器 + 折叠式实时测试台 */}
            <div
              className={`${
                isMobile
                  ? mobileRuleView === 'editor'
                    ? 'flex-1 overflow-y-auto p-3'
                    : 'hidden'
                  : 'flex-1 overflow-y-auto p-5 sm:p-6'
              }`}
            >
              <div className="mx-auto max-w-[820px] space-y-5 text-xs">
                {editingRule ? (
                  <section className="df-card df-fade-in space-y-4 p-4 sm:p-5">
                    <div
                      className="flex flex-wrap items-center justify-between gap-3 border-b pb-3 sm:flex-nowrap"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-2">
                        <h3 className="truncate text-sm font-semibold" style={{ color: 'var(--text-main)' }} title={editingRule.name}>
                          {ruleIsNew ? '新建规则' : editingRule.name}
                        </h3>
                        {ruleDirty && (
                          <span
                            className="df-pill h-5 px-2 text-[10px] font-medium"
                            style={{ background: 'rgba(245, 158, 11, 0.14)', color: 'var(--log-warn)' }}
                          >
                            未保存
                          </span>
                        )}
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        {!ruleIsNew && (
                          <button
                            type="button"
                            onClick={async () => {
                              const confirmed = await confirm({
                                title: '删除正文规则？',
                                description: `确认删除规则「${editingRule.name}」？此操作不可撤销。`,
                                confirmText: '确认删除',
                                tone: 'danger',
                              });
                              if (!confirmed) return;
                              try {
                                await persistTierRules(
                                  activeTierRules.filter((x) => x.id !== editingRule.id),
                                  '已删除规则',
                                );
                                setEditingRule(null);
                                if (isMobile) setMobileRuleView('list');
                              } catch (err) {
                                pushError('正文排版与净化', '删除规则失败', err);
                              }
                            }}
                            className="df-btn-ghost df-btn-ghost-danger h-8 px-2.5 text-xs"
                            aria-label="删除规则"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            <span>删除</span>
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={Boolean(regexValidationError)}
                          onClick={() => void handleSaveRule()}
                          className="df-btn-primary h-8 px-3.5 text-xs"
                        >
                          <Save className="h-3.5 w-3.5" />
                          <span>保存规则</span>
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <label className="flex flex-col gap-1">
                        <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                          规则名称
                        </span>
                        <input
                          value={editingRule.name}
                          onChange={(e) => setEditingRule({ ...editingRule, name: e.target.value })}
                          placeholder="如：清除模型思考标签"
                          className="df-input h-8.5 px-3 text-xs"
                        />
                      </label>
                      <div className="flex flex-col gap-1">
                        <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                          生效阶段
                        </span>
                        <DfSelect
                          value={editingRule.scope}
                          onChange={(val) => {
                            const nextScope = val as TextRuleScope;
                            setEditingRule({
                              ...editingRule,
                              scope: nextScope,
                              ...(nextScope === 'for_display'
                                ? { component: editingRule.component || 'info_card' }
                                : { component: undefined }),
                            });
                          }}
                          size="sm"
                          className="w-full"
                          options={[
                            { value: 'on_store', label: '入库清理 · 保存前去除多余标签' },
                            { value: 'for_prompt', label: '对 AI 隐藏 · 回顾前情时过滤' },
                            { value: 'for_display', label: '阅读美化 · 渲染为排版卡片' },
                          ]}
                        />
                      </div>
                    </div>

                    <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      {SCOPE_META[editingRule.scope].desc}
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_92px_92px]">
                      <label className="flex flex-col gap-1">
                        <span className="flex items-center justify-between text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                          <span>匹配正则表达式</span>
                          {editingRule.pattern && !regexValidationError && (
                            <span className="text-[10px] font-normal" style={{ color: 'var(--accent-secondary)' }}>
                              语法有效
                            </span>
                          )}
                        </span>
                        <input
                          value={editingRule.pattern}
                          onChange={(e) => setEditingRule({ ...editingRule, pattern: e.target.value })}
                          placeholder="输入正则表达式"
                          className="df-input h-8.5 px-3 font-mono text-xs"
                        />
                      </label>
                      <label className="flex flex-col gap-1">
                        <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                          标志 Flags
                        </span>
                        <input
                          value={editingRule.flags || 'gi'}
                          onChange={(e) => setEditingRule({ ...editingRule, flags: e.target.value })}
                          placeholder="gi"
                          className="df-input h-8.5 px-2.5 font-mono text-xs"
                        />
                      </label>
                      <label className="flex flex-col gap-1">
                        <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                          执行顺序
                        </span>
                        <input
                          type="number"
                          value={editingRule.order ?? 50}
                          onChange={(e) => {
                            const raw = e.target.value;
                            const parsed = Number(raw);
                            setEditingRule({
                              ...editingRule,
                              order: raw !== '' && Number.isFinite(parsed) ? parsed : 50,
                            });
                          }}
                          className="df-input df-tabular h-8.5 px-2.5 font-mono text-xs"
                        />
                      </label>
                    </div>

                    {regexValidationError && (
                      <div className="text-[11px]" style={{ color: 'var(--accent-danger)' }}>
                        正则语法错误：{regexValidationError}
                      </div>
                    )}

                    {editingRule.scope !== 'for_display' ? (
                      <label className="flex flex-col gap-1">
                        <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                          替换为（留空即删除匹配内容，支持 $1 $2 捕获组）
                        </span>
                        <input
                          value={editingRule.replacement ?? ''}
                          onChange={(e) => setEditingRule({ ...editingRule, replacement: e.target.value })}
                          placeholder="留空则直接移除匹配文本"
                          className="df-input h-8.5 px-3 font-mono text-xs"
                        />
                      </label>
                    ) : (
                      <div
                        className="space-y-3 border-t pt-3.5"
                        style={{ borderColor: 'var(--border-subtle)' }}
                      >
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                          <div className="flex flex-col gap-1">
                            <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                              排版展示组件
                            </span>
                            <DfSelect
                              value={editingRule.component || 'info_card'}
                              onChange={(val) =>
                                setEditingRule({
                                  ...editingRule,
                                  component: val as TextRuleDisplayComponent,
                                })
                              }
                              size="sm"
                              className="w-full"
                              options={Object.entries(COMPONENT_LABELS).map(([k, v]) => ({
                                value: k,
                                label: v,
                              }))}
                            />
                          </div>
                          <label className="flex flex-col gap-1">
                            <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                              标题模板
                            </span>
                            <input
                              value={editingRule.componentConfig?.titleTemplate || ''}
                              onChange={(e) =>
                                setEditingRule({
                                  ...editingRule,
                                  componentConfig: {
                                    ...(editingRule.componentConfig || {}),
                                    titleTemplate: e.target.value,
                                  },
                                })
                              }
                              placeholder="如 $1"
                              className="df-input h-8.5 px-2.5 font-mono text-xs"
                            />
                          </label>
                          <label className="flex flex-col gap-1">
                            <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                              正文模板
                            </span>
                            <input
                              value={editingRule.componentConfig?.bodyTemplate || ''}
                              onChange={(e) =>
                                setEditingRule({
                                  ...editingRule,
                                  componentConfig: {
                                    ...(editingRule.componentConfig || {}),
                                    bodyTemplate: e.target.value,
                                  },
                                })
                              }
                              placeholder="如 $2"
                              className="df-input h-8.5 px-2.5 font-mono text-xs"
                            />
                          </label>
                        </div>

                        {editingRule.component === 'chat_bubble' && (
                          <label className="flex flex-col gap-1">
                            <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                              说话人模板
                            </span>
                            <input
                              value={editingRule.componentConfig?.speakerTemplate || ''}
                              onChange={(e) =>
                                setEditingRule({
                                  ...editingRule,
                                  componentConfig: {
                                    ...(editingRule.componentConfig || {}),
                                    speakerTemplate: e.target.value,
                                  },
                                })
                              }
                              placeholder="如 $1"
                              className="df-input h-8.5 px-2.5 font-mono text-xs"
                            />
                          </label>
                        )}

                        {editingRule.component === 'info_card' && (
                          <label className="flex flex-col gap-1">
                            <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                              副标题模板
                            </span>
                            <input
                              value={editingRule.componentConfig?.subtitleTemplate || ''}
                              onChange={(e) =>
                                setEditingRule({
                                  ...editingRule,
                                  componentConfig: {
                                    ...(editingRule.componentConfig || {}),
                                    subtitleTemplate: e.target.value,
                                  },
                                })
                              }
                              placeholder="如 $2"
                              className="df-input h-8.5 px-2.5 font-mono text-xs"
                            />
                          </label>
                        )}

                        {editingRule.component === 'sandbox_html' && (
                          <label className="flex flex-col gap-1">
                            <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                              隔离沙盒 HTML 模板
                            </span>
                            <textarea
                              rows={3}
                              value={editingRule.componentConfig?.htmlTemplate || ''}
                              onChange={(e) =>
                                setEditingRule({
                                  ...editingRule,
                                  componentConfig: {
                                    ...(editingRule.componentConfig || {}),
                                    htmlTemplate: e.target.value,
                                  },
                                })
                              }
                              placeholder="<div style='color:#22d3ee'>$2</div>"
                              className="df-input w-full p-2.5 font-mono text-xs"
                            />
                          </label>
                        )}

                        <label className="flex flex-col gap-1">
                          <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                            导出纯文本时的替代格式
                          </span>
                          <textarea
                            rows={3}
                            value={editingRule.componentConfig?.markdownFallback || ''}
                            onChange={(e) =>
                              setEditingRule({
                                ...editingRule,
                                componentConfig: {
                                  ...(editingRule.componentConfig || {}),
                                  markdownFallback: e.target.value,
                                },
                              })
                            }
                            placeholder="如 > **[$1]**\n> $2"
                            className="df-input w-full p-2.5 font-mono text-xs"
                          />
                        </label>
                      </div>
                    )}
                  </section>
                ) : (
                  <div
                    className="df-card flex flex-col items-center gap-2 py-12 text-center"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    <div className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                      当前层级暂无可编辑的规则
                    </div>
                    <div className="text-[11px]">
                      三层叠加生效：全局 ({globalTextRules.length}) + 当前预设 ({currentPreset?.textRules?.length || 0}) +
                      作品「{targetRuleWpMeta?.title || '未选'}」({targetRuleWpMeta?.textRules?.length || 0})
                    </div>
                  </div>
                )}

                {/* 实时效果测试台 */}
                <section className="df-card overflow-hidden">
                  <div
                    className="flex flex-wrap items-center justify-between gap-2 px-4 py-3"
                    style={{
                      borderBottom: testerOpen ? '1px solid var(--border-subtle)' : undefined,
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => setTesterOpen((v) => !v)}
                      aria-expanded={testerOpen}
                      className="flex items-center gap-2 text-xs font-semibold"
                      style={{ color: 'var(--text-main)' }}
                    >
                      {testerOpen ? (
                        <ChevronDown className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--text-muted)' }} />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--text-muted)' }} />
                      )}
                      <FlaskConical className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--accent-primary)' }} />
                      <span>实时效果测试台</span>
                      <span className="text-[11px] font-normal" style={{ color: 'var(--text-muted)' }}>
                        共生效 {mergedAllRules.filter((r) => r.enabled).length} 条
                      </span>
                    </button>

                    {testerOpen && (
                      <div className="df-segmented text-[11px]">
                        {(
                          [
                            ['display', '渲染预览'],
                            ['on_store', '入库清理'],
                            ['for_prompt', '对 AI 隐藏'],
                            ['markdown', '导出纯文本'],
                          ] as const
                        ).map(([k, label]) => (
                          <button
                            key={k}
                            type="button"
                            data-active={testView === k ? 'true' : 'false'}
                            onClick={() => setTestView(k)}
                            className="df-segmented-item h-6 px-2.5 font-medium"
                            style={{
                              color: testView === k ? 'var(--accent-primary)' : 'var(--text-muted)',
                            }}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {testerOpen && (
                    <div
                      className="grid grid-cols-1 divide-y lg:grid-cols-2 lg:divide-x lg:divide-y-0"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      <div className="p-4">
                        <div className="mb-1.5 text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
                          测试输入文本（可粘贴模型原始输出）
                        </div>
                        <textarea
                          rows={isMobile ? 8 : 12}
                          value={testInput}
                          onChange={(e) => setTestInput(e.target.value)}
                          className="df-input w-full p-3 font-mono text-xs leading-relaxed"
                        />
                      </div>
                      <div className="p-4">
                        <div className="mb-1.5 text-[11px] font-medium" style={{ color: 'var(--accent-secondary)' }}>
                          输出结果（全局 + 预设 + {targetRuleWpMeta?.title || '作品'}）
                        </div>
                        {testView === 'display' ? (
                          <div className="df-surface max-h-[320px] overflow-y-auto p-3.5">
                            <ProseRenderer
                              prose={testOutputs.afterStore}
                              explicitSkills={targetRuleWpMeta?.explicitSkills}
                              textRules={mergedAllRules}
                              uiExtensions={targetRuleWpMeta?.uiExtensions}
                              colorMode={colorMode}
                            />
                          </div>
                        ) : (
                          <pre className="df-surface max-h-[320px] overflow-auto whitespace-pre-wrap p-3 font-mono text-xs leading-relaxed">
                            {testView === 'on_store'
                              ? testOutputs.afterStore
                              : testView === 'for_prompt'
                                ? testOutputs.afterPrompt
                                : testOutputs.afterMd}
                          </pre>
                        )}
                      </div>
                    </div>
                  )}
                </section>
              </div>
            </div>
          </div>
          {ruleDirty && editingRule && (
            <div
              data-testid="preset-rule-savebar"
              className="df-glass flex shrink-0 flex-wrap items-center justify-between gap-2 border-t px-4 py-2.5 text-xs sm:px-6"
              style={{ borderColor: 'var(--border-strong)' }}
            >
              <span className="font-medium">正文排版与净化规则有未保存修改</span>
              <div className="flex items-center gap-2">
                <button type="button" onClick={handleDiscardRule} className="df-btn h-8 px-3 text-xs">
                  <RotateCcw className="h-3.5 w-3.5" />
                  放弃更改
                </button>
                <button type="button" disabled={Boolean(regexValidationError)} onClick={() => void handleSaveRule()} className="df-btn-primary h-8 px-4 text-xs">
                  <Save className="h-3.5 w-3.5" />
                  保存规则
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ==================== 右侧滑出抽屉：编辑模块 / 新建模块 ==================== */}
      {currentPreset &&
        ((editingModule && modDraft) || addingModule) &&
        createPortal(
          <div
            className="fixed inset-0 z-[74] flex justify-end bg-black/45 backdrop-blur-[1px]"
            onClick={closeModuleDrawer}
          >
            <aside
              data-testid={addingModule ? 'preset-add-module-form' : 'preset-module-editor-drawer'}
              className="df-popover df-fade-in flex h-full w-full flex-col overflow-hidden rounded-none border-l sm:w-[min(540px,48vw)]"
              style={{ background: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
              onClick={(e) => e.stopPropagation()}
            >
              {addingModule ? (
                <>
                  <div
                    className="flex shrink-0 items-center justify-between gap-2 border-b px-5 py-3.5"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <div>
                      <div className="text-sm font-semibold" style={{ color: 'var(--text-main)' }}>
                        新建自定义预设模块
                      </div>
                      <div className="mt-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                        归属预设：{currentPreset.name}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={closeModuleDrawer}
                      className="df-btn-ghost h-8 w-8 p-0"
                      aria-label="关闭新建模块抽屉"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>

                  <div className="flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto p-5 text-xs">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <label className="flex flex-col gap-1">
                        <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                          模块名称
                        </span>
                        <input
                          value={newMod.name}
                          onChange={(e) => setNewMod({ ...newMod, name: e.target.value })}
                          placeholder="如：冷冽短句强化 / 特定叙事视角"
                          className="df-input h-8.5 px-3 text-xs"
                          autoFocus
                        />
                      </label>
                      <label className="flex flex-col gap-1">
                        <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                          所属分组
                        </span>
                        <input
                          list="df-preset-groups-list"
                          value={newMod.group}
                          onChange={(e) => setNewMod({ ...newMod, group: e.target.value })}
                          placeholder="自定义模块"
                          className="df-input h-8.5 px-3 text-xs"
                        />
                      </label>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div className="flex flex-col gap-1">
                        <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                          模块类型
                        </span>
                        <DfSelect
                          value={newMod.kind}
                          onChange={(val) => setNewMod({ ...newMod, kind: val as 'toggle' | 'radio' })}
                          size="sm"
                          className="w-full"
                          options={[
                            { value: 'toggle', label: '独立开关' },
                            { value: 'radio', label: '单选组项' },
                          ]}
                        />
                      </div>
                      {newMod.kind === 'radio' ? (
                        <label className="flex flex-col gap-1">
                          <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                            所属单选组名
                          </span>
                          <input
                            list="df-preset-radiogroups-list"
                            value={newMod.radioGroup}
                            onChange={(e) => setNewMod({ ...newMod, radioGroup: e.target.value })}
                            placeholder="例如：主文风 / 叙事节奏"
                            className="df-input h-8.5 px-3 text-xs"
                          />
                        </label>
                      ) : (
                        <div className="flex flex-col gap-1">
                          <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                            生效环节
                          </span>
                          <DfSelect
                            value={newMod.targetAgent}
                            onChange={(val) => {
                              const nextAgent = val as PresetTargetAgent;
                              const isBackend = nextAgent === 'options' || nextAgent === 'critic';
                              setNewMod({
                                ...newMod,
                                targetAgent: nextAgent,
                                placement: isBackend ? 'before_history' : newMod.placement,
                              });
                            }}
                            size="sm"
                            className="w-full"
                            options={Object.entries(AGENT_LABELS).map(([k, v]) => ({ value: k, label: v }))}
                          />
                        </div>
                      )}
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      {newMod.kind === 'radio' && (
                        <div className="flex flex-col gap-1">
                          <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                            生效环节
                          </span>
                          <DfSelect
                            value={newMod.targetAgent}
                            onChange={(val) => {
                              const nextAgent = val as PresetTargetAgent;
                              const isBackend = nextAgent === 'options' || nextAgent === 'critic';
                              setNewMod({
                                ...newMod,
                                targetAgent: nextAgent,
                                placement: isBackend ? 'before_history' : newMod.placement,
                              });
                            }}
                            size="sm"
                            className="w-full"
                            options={Object.entries(AGENT_LABELS).map(([k, v]) => ({ value: k, label: v }))}
                          />
                        </div>
                      )}
                      {newMod.targetAgent !== 'options' && newMod.targetAgent !== 'critic' && (
                        <div className="flex flex-col gap-1">
                          <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                            生效时机
                          </span>
                          <DfSelect
                            value={newMod.placement}
                            onChange={(val) => setNewMod({ ...newMod, placement: val as PresetPlacement })}
                            size="sm"
                            className="w-full"
                            options={PLACEMENT_OPTIONS}
                          />
                        </div>
                      )}
                    </div>

                    {newMod.targetAgent !== 'options' && newMod.targetAgent !== 'critic' && (
                      <label className="flex flex-col gap-1">
                        <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                          写前自查要点（可选，启用时自动加入写前自查清单）
                        </span>
                        <input
                          value={newMod.thinkingCheck}
                          onChange={(e) => setNewMod({ ...newMod, thinkingCheck: e.target.value })}
                          placeholder="留空则不增加自查项"
                          className="df-input h-8.5 px-3 text-xs"
                        />
                      </label>
                    )}

                    <label className="flex min-h-[220px] flex-1 flex-col gap-1">
                      <span className="flex items-center justify-between text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                        <span>模块提示词正文</span>
                        <span className="df-tabular font-mono text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                          ~{formatTokens(estimateTokens(newMod.content))} tok
                        </span>
                      </span>
                      <textarea
                        value={newMod.content}
                        onChange={(e) => setNewMod({ ...newMod, content: e.target.value })}
                        placeholder="输入给 AI 的具体写作要求（支持 {{protagonist}} 主角名 / {{companion}} 搭档名；灵感微调区支持 {{random::A::B}}）"
                        className="df-input min-h-[200px] w-full flex-1 resize-y p-3 font-mono text-xs leading-relaxed"
                      />
                    </label>
                  </div>

                  <div
                    className="flex shrink-0 items-center justify-end gap-2 border-t px-5 py-3 text-xs"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <button type="button" onClick={closeModuleDrawer} className="df-btn h-8 px-3.5">
                      取消
                    </button>
                    <button
                      type="button"
                      disabled={!newMod.name.trim() || (newMod.kind === 'radio' && !newMod.radioGroup.trim())}
                      onClick={() => void handleAddModule()}
                      className="df-btn-primary h-8 px-4 disabled:opacity-45"
                    >
                      添加模块
                    </button>
                  </div>
                </>
              ) : editingModule && modDraft ? (
                (() => {
                  const isBackend = modDraft.targetAgent === 'options' || modDraft.targetAgent === 'critic';
                  return (
                    <>
                      <div
                        className="shrink-0 border-b px-5 py-3.5"
                        style={{ borderColor: 'var(--border-subtle)' }}
                      >
                        <div className="flex items-center justify-between gap-3">
                          <div className="flex min-w-0 items-center gap-2.5">
                            <PresetSwitch
                              checked={editingModule.enabled}
                              ariaLabel={`启用模块 ${editingModule.name}`}
                              onChange={async (checked) => {
                                try {
                                  await api.patchPresetModule(currentPreset.id, editingModule.id, {
                                    enabled: checked,
                                  });
                                  await onPresetsRefresh();
                                  showToast('已自动保存');
                                } catch (err) {
                                  pushError('预设模块', '切换模块状态失败', err);
                                }
                              }}
                            />
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span
                                  className="truncate text-sm font-semibold"
                                  style={{ color: 'var(--text-main)' }}
                                >
                                  {editingModule.name}
                                </span>
                                {modDirty && (
                                  <span
                                    className="df-pill h-4.5 px-1.5 text-[11px] font-medium"
                                    style={{ background: 'rgba(245, 158, 11, 0.14)', color: 'var(--log-warn)' }}
                                  >
                                    未保存
                                  </span>
                                )}
                              </div>
                              <div className="mt-0.5 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                                {editingModule.group || '自定义模块'} ·{' '}
                                {editingModule.kind === 'radio' && editingModule.radioGroup
                                  ? `单选组：${editingModule.radioGroup}`
                                  : AGENT_LABELS[editingModule.targetAgent]}
                              </div>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={closeModuleDrawer}
                            className="df-btn-ghost h-8 w-8 shrink-0 p-0"
                            aria-label="关闭模块编辑抽屉"
                          >
                            <X className="h-4 w-4" />
                          </button>
                        </div>

                        {editingRadioSiblings.length > 1 && (
                          <div className="mt-3 flex flex-wrap gap-1.5">
                            {editingRadioSiblings.map((opt) => {
                              const active = opt.id === editingModule.id;
                              const { primary } = formatRadioOptionLabel(opt.name, opt.radioGroup || '');
                              return (
                                <button
                                  key={opt.id}
                                  type="button"
                                  onClick={() => openModuleEditor(opt)}
                                  className="df-preset-choice-chip !min-h-[26px] !px-2.5 !py-1 !text-[11px]"
                                  data-selected={active ? 'true' : 'false'}
                                >
                                  {opt.enabled && (
                                    <span
                                      className="h-1.5 w-1.5 rounded-full"
                                      style={{ background: 'var(--accent-secondary)' }}
                                      title="当前生效选项"
                                    />
                                  )}
                                  <span className="truncate">{primary}</span>
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>

                      <div className="flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto p-5 text-xs">
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                          <label className="flex flex-col gap-1">
                            <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                              模块名称
                            </span>
                            <input
                              value={modDraft.name}
                              onChange={(e) => setModDraft({ ...modDraft, name: e.target.value })}
                              className="df-input h-8.5 px-3 text-xs"
                            />
                          </label>
                          <label className="flex flex-col gap-1">
                            <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                              所属分组
                            </span>
                            <input
                              list="df-preset-groups-list"
                              value={modDraft.group}
                              onChange={(e) => setModDraft({ ...modDraft, group: e.target.value })}
                              className="df-input h-8.5 px-3 text-xs"
                            />
                          </label>
                        </div>

                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                          <div className="flex flex-col gap-1">
                            <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                              生效环节
                            </span>
                            <DfSelect
                              value={modDraft.targetAgent}
                              onChange={(val) => {
                                const nextAgent = val as PresetTargetAgent;
                                const nextBackend = nextAgent === 'options' || nextAgent === 'critic';
                                setModDraft({
                                  ...modDraft,
                                  targetAgent: nextAgent,
                                  placement: nextBackend ? 'before_history' : modDraft.placement,
                                });
                              }}
                              size="sm"
                              className="w-full"
                              options={Object.entries(AGENT_LABELS).map(([k, v]) => ({ value: k, label: v }))}
                            />
                          </div>
                          {!isBackend && (
                            <div className="flex flex-col gap-1">
                              <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                                生效时机
                              </span>
                              <DfSelect
                                value={modDraft.placement}
                                onChange={(val) =>
                                  setModDraft({ ...modDraft, placement: val as PresetPlacement })
                                }
                                size="sm"
                                className="w-full"
                                options={PLACEMENT_OPTIONS}
                              />
                            </div>
                          )}
                        </div>

                        {!isBackend && (
                          <label className="flex flex-col gap-1">
                            <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                              写前自查要点（可选，启用时自动加入写前自查清单）
                            </span>
                            <input
                              value={modDraft.thinkingCheck}
                              onChange={(e) => setModDraft({ ...modDraft, thinkingCheck: e.target.value })}
                              placeholder="例如：核查台词是否简短且避免连续冒号播音腔"
                              className="df-input h-8.5 px-3 text-xs"
                            />
                          </label>
                        )}

                        <label className="flex min-h-[240px] flex-1 flex-col gap-1">
                          <span
                            className="flex items-center justify-between text-[11px] font-medium"
                            style={{ color: 'var(--text-secondary)' }}
                          >
                            <span>提示词正文</span>
                            <span className="df-tabular font-mono text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                              ~{formatTokens(estimateTokens(modDraft.content))} tok
                            </span>
                          </span>
                          <textarea
                            value={modDraft.content}
                            onChange={(e) => setModDraft({ ...modDraft, content: e.target.value })}
                            className="df-input min-h-[220px] w-full flex-1 resize-y p-3 font-mono text-xs leading-relaxed"
                          />
                        </label>
                      </div>

                      <div
                        className="flex shrink-0 items-center justify-between gap-2 border-t px-5 py-3 text-xs"
                        style={{ borderColor: 'var(--border-subtle)' }}
                      >
                        <button
                          type="button"
                          onClick={() => void handleDeleteEditingModule()}
                          className="df-btn-ghost df-btn-ghost-danger h-8 gap-1 px-2.5 text-xs"
                          style={{ color: 'var(--accent-danger)' }}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          <span>删除模块</span>
                        </button>
                        <div className="flex items-center gap-2">
                          <button type="button" onClick={closeModuleDrawer} className="df-btn h-8 px-3.5">
                            取消
                          </button>
                          <button
                            type="button"
                            disabled={savingMod || !modDraft.name.trim()}
                            onClick={() => void handleSaveModuleDraft()}
                            className="df-btn-primary h-8 px-4 disabled:opacity-45"
                          >
                            <Save className="h-3.5 w-3.5" />
                            <span>{savingMod ? '保存中…' : '保存模块'}</span>
                          </button>
                        </div>
                      </div>
                    </>
                  );
                })()
              ) : null}
            </aside>
          </div>,
          document.body,
        )}

      {/* ==================== 按需抽屉：Prompt 编译预览 ==================== */}
      {previewOpen &&
        currentPreset &&
        createPortal(
          <div
            className="fixed inset-0 z-[75] flex justify-end bg-black/50 backdrop-blur-[1px]"
            onClick={() => setPreviewOpen(false)}
          >
            <aside
              data-testid="preset-preview-drawer"
              className="df-popover df-fade-in flex h-full w-full flex-col overflow-hidden rounded-none border-l sm:w-[min(560px,50vw)]"
              style={{ background: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="border-b px-4 py-3.5" style={{ borderColor: 'var(--border-subtle)' }}>
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-semibold" style={{ color: 'var(--text-main)' }}>
                    完整提示词预览 · {currentPreset.name}
                  </div>
                  <button
                    type="button"
                    onClick={() => setPreviewOpen(false)}
                    className="df-btn-ghost h-7 w-7 p-0"
                    aria-label="关闭提示词预览"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <div className="mt-0.5 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                  代入角色：{targetRuleWpMeta?.protagonistName || '主角'}
                  {targetRuleWpMeta?.companionName ? ` · ${targetRuleWpMeta.companionName}` : ''}
                </div>
                <div className="df-segmented mt-2.5 w-full">
                  {(['writer', 'director', 'options', 'critic'] as const).map((ag) => (
                    <button
                      key={ag}
                      type="button"
                      data-active={previewAgent === ag ? 'true' : 'false'}
                      onClick={() => setPreviewAgent(ag)}
                      className="df-segmented-item h-7 flex-1 text-[11px] font-medium"
                      style={{
                        color: previewAgent === ag ? 'var(--accent-primary)' : 'var(--text-muted)',
                      }}
                    >
                      {ag === 'writer' ? '写作' : ag === 'director' ? '剧情规划' : ag === 'options' ? '行动选项' : '成文校对'}
                    </button>
                  ))}
                </div>

                {/* 5 格上下文顺序示意图 */}
                <div
                  className="mt-2.5 flex flex-wrap items-center gap-1 rounded-xl border p-2 text-[10px]"
                  style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-app)' }}
                  data-testid="preset-sandwich-topology"
                >
                  <button
                    type="button"
                    onClick={() => {
                      setPreviewHighlight('before');
                      previewBeforeRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                    }}
                    className="rounded-md px-2 py-1 font-medium transition-colors"
                    style={{
                      background:
                        previewHighlight === 'before'
                          ? 'var(--accent-secondary)'
                          : 'var(--accent-secondary-soft)',
                      color: previewHighlight === 'before' ? '#fff' : 'var(--accent-secondary)',
                    }}
                  >
                    基础规则
                  </button>
                  <span style={{ color: 'var(--text-muted)' }}>→</span>
                  <span
                    className="rounded-md border px-1.5 py-1"
                    style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
                  >
                    世界设定与前情
                  </span>
                  <span style={{ color: 'var(--text-muted)' }}>→</span>
                  <button
                    type="button"
                    onClick={() => {
                      setPreviewHighlight('after');
                      previewAfterRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                    }}
                    className="rounded-md px-2 py-1 font-medium transition-colors"
                    style={{
                      background:
                        previewHighlight === 'after'
                          ? 'var(--accent-primary)'
                          : 'var(--accent-primary-soft)',
                      color:
                        previewHighlight === 'after'
                          ? 'var(--accent-primary-contrast)'
                          : 'var(--accent-primary)',
                    }}
                  >
                    灵感微调
                  </button>
                  <span style={{ color: 'var(--text-muted)' }}>→</span>
                  <span
                    className="rounded-md border px-1.5 py-1"
                    style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
                  >
                    你的行动
                  </span>
                  <span style={{ color: 'var(--text-muted)' }}>→</span>
                  <button
                    type="button"
                    onClick={() => {
                      setPreviewHighlight('post');
                      previewPostRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                    }}
                    className="rounded-md px-2 py-1 font-medium transition-colors"
                    style={{
                      background:
                        previewHighlight === 'post'
                          ? 'var(--accent-danger)'
                          : 'var(--accent-danger-soft)',
                      color: previewHighlight === 'post' ? '#fff' : 'var(--accent-danger)',
                    }}
                  >
                    写前强调与自查
                  </button>
                </div>

                {coldHotTokenStats.hasThoughtchain && (
                  <div
                    className="mt-2 flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[10.5px]"
                    style={{ background: 'rgba(245, 158, 11, 0.12)', color: 'var(--log-warn)' }}
                  >
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    <span>
                      当前开启了显示思考框自查：系统会自动把思考内容收纳进折叠思考框，不会混入正文或下一轮历史；若使用自带推理能力的模型，推荐用「静默自查」以节省时间。
                    </span>
                  </div>
                )}
              </div>

              <div className="flex-1 space-y-3 overflow-y-auto p-4 text-xs">
                {previewData?.[previewAgent] ? (
                  <>
                    <div
                      ref={previewBeforeRef}
                      className="df-surface overflow-hidden transition-shadow"
                      style={
                        previewHighlight === 'before'
                          ? { boxShadow: '0 0 0 2px var(--accent-secondary)' }
                          : undefined
                      }
                    >
                      <div
                        className="flex items-center justify-between border-b px-3 py-2 text-[11px]"
                        style={{ borderColor: 'var(--border-subtle)' }}
                      >
                        <span className="inline-flex items-center gap-1.5 font-semibold" style={{ color: 'var(--text-main)' }}>
                          <span className="h-1.5 w-1.5 rounded-full" style={{ background: 'var(--accent-secondary)' }} />
                          基础写作规则（前情之前 · 支持缓存前缀）
                        </span>
                        <span className="df-tabular font-mono text-[10px]" style={{ color: 'var(--text-muted)' }}>
                          ~{previewData[previewAgent].beforeHistoryEstTokens} tok
                        </span>
                      </div>
                      <pre className="max-h-72 overflow-auto whitespace-pre-wrap p-3 font-mono text-[11px] leading-relaxed">
                        {previewData[previewAgent].beforeHistoryText || '（暂无启用的基础写作规则）'}
                      </pre>
                    </div>

                    <div
                      ref={previewAfterRef}
                      className="df-surface overflow-hidden transition-shadow"
                      style={
                        previewHighlight === 'after'
                          ? { boxShadow: '0 0 0 2px var(--accent-primary)' }
                          : undefined
                      }
                    >
                      <div
                        className="flex items-center justify-between border-b px-3 py-2 text-[11px]"
                        style={{ borderColor: 'var(--border-subtle)' }}
                      >
                        <span className="inline-flex items-center gap-1.5 font-semibold" style={{ color: 'var(--text-main)' }}>
                          <span className="h-1.5 w-1.5 rounded-full" style={{ background: 'var(--accent-primary)' }} />
                          每轮灵感微调（你的行动之前）
                        </span>
                        <span className="df-tabular font-mono text-[10px]" style={{ color: 'var(--text-muted)' }}>
                          ~{previewData[previewAgent].afterHistoryEstTokens} tok
                        </span>
                      </div>
                      <pre className="max-h-56 overflow-auto whitespace-pre-wrap p-3 font-mono text-[11px] leading-relaxed">
                        {previewData[previewAgent].afterHistoryText || '（暂无启用的每轮灵感微调）'}
                      </pre>
                    </div>

                    <div
                      ref={previewPostRef}
                      className="df-surface overflow-hidden transition-shadow"
                      style={
                        previewHighlight === 'post'
                          ? { boxShadow: '0 0 0 2px var(--accent-danger)' }
                          : undefined
                      }
                    >
                      <div
                        className="flex items-center justify-between border-b px-3 py-2 text-[11px]"
                        style={{ borderColor: 'var(--border-subtle)' }}
                      >
                        <span className="inline-flex items-center gap-1.5 font-semibold" style={{ color: 'var(--text-main)' }}>
                          <span className="h-1.5 w-1.5 rounded-full" style={{ background: 'var(--accent-danger)' }} />
                          写前重点强调（动笔前最后提醒）
                        </span>
                        <span className="df-tabular font-mono text-[10px]" style={{ color: 'var(--text-muted)' }}>
                          ~{previewData[previewAgent].postActionEstTokens} tok
                        </span>
                      </div>
                      <pre className="max-h-64 overflow-auto whitespace-pre-wrap p-3 font-mono text-[11px] leading-relaxed">
                        {previewData[previewAgent].postActionText || '（暂无启用的写前重点强调）'}
                      </pre>
                    </div>

                    <div className="df-surface overflow-hidden" data-testid="preset-preview-checklist">
                      <div
                        className="flex items-center justify-between border-b px-3 py-2 text-[11px]"
                        style={{ borderColor: 'var(--border-subtle)' }}
                      >
                        <span className="inline-flex items-center gap-1.5 font-semibold" style={{ color: 'var(--text-main)' }}>
                          <ListChecks className="h-3.5 w-3.5" style={{ color: 'var(--accent-primary)' }} />
                          <span>自动汇总的写前自查清单</span>
                        </span>
                        <span className="font-mono text-[10px]" style={{ color: 'var(--text-muted)' }}>
                          {previewThinkingChecks.length} 项
                        </span>
                      </div>
                      <div className="space-y-1 p-3 text-[11px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                        {previewThinkingChecks.length === 0 ? (
                          <span style={{ color: 'var(--text-muted)' }}>
                            当前已启用模块未附加自定义自查要点（将使用 3 条默认基础核查项）。
                          </span>
                        ) : (
                          previewThinkingChecks.map((item, idx) => (
                            <div key={`${idx}_${item}`}>
                              {idx + 1}. {item}
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  </>
                ) : (
                  <div className="py-10 text-center text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    正在编译预设预览…
                  </div>
                )}
              </div>
            </aside>
          </div>,
          document.body,
        )}

      {/* ==================== 跨预设单/多模块缝合弹窗 ==================== */}
      {stitchOpen &&
        currentPreset &&
        createPortal(
          <div
            className="fixed inset-0 z-[80] flex items-center justify-center bg-black/55 p-3 backdrop-blur-xs"
            onClick={() => setStitchOpen(false)}
          >
            <div
              data-testid="preset-stitch-modal"
              className="df-popover df-fade-in flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden"
              style={{ background: 'var(--bg-panel)' }}
              onClick={(e) => e.stopPropagation()}
            >
              <div
                className="flex items-center justify-between border-b px-4 py-3"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <div className="flex items-center gap-2 text-xs font-semibold" style={{ color: 'var(--text-main)' }}>
                  <GitMerge className="h-4 w-4" style={{ color: 'var(--accent-primary)' }} />
                  <span>从其他预设导入模块 → {currentPreset.name}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setStitchOpen(false)}
                  className="df-btn-ghost h-7 w-7 p-0"
                  aria-label="关闭导入模块弹窗"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="space-y-3 border-b p-4 text-xs" style={{ borderColor: 'var(--border-subtle)' }}>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                  <div className="flex flex-col gap-1">
                    <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                      来源预设
                    </span>
                    <DfSelect
                      value={stitchSourceId}
                      onChange={(val) => {
                        setStitchSourceId(val);
                        setStitchSelectedIds([]);
                      }}
                      size="sm"
                      className="w-full"
                      options={(otherPresets.length > 0 ? otherPresets : presets).map((p) => ({
                        value: p.id,
                        label: p.name,
                        badge: `${p.modules.length} 条`,
                      }))}
                    />
                  </div>
                  <label className="flex flex-col gap-1">
                    <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                      放入分组（留空沿用原分组）
                    </span>
                    <input
                      list="df-preset-groups-list"
                      value={stitchTargetGroup}
                      onChange={(e) => setStitchTargetGroup(e.target.value)}
                      placeholder="沿用来源分组"
                      className="df-input h-8 px-2.5 text-xs"
                    />
                  </label>
                  <div className="flex flex-col gap-1">
                    <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                      生效时机（留空沿用原设置）
                    </span>
                    <DfSelect
                      value={stitchTargetPlacement}
                      onChange={(val) => setStitchTargetPlacement(val as '' | PresetPlacement)}
                      size="sm"
                      className="w-full"
                      options={[
                        { value: '', label: '沿用原生效时机' },
                        ...PLACEMENT_OPTIONS,
                      ]}
                    />
                  </div>
                </div>

                <div className="relative">
                  <Search
                    className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2"
                    style={{ color: 'var(--text-muted)' }}
                  />
                  <input
                    type="text"
                    value={stitchSearch}
                    onChange={(e) => setStitchSearch(e.target.value)}
                    placeholder="按名称或分组筛选来源预设模块…"
                    className="df-input h-8 w-full pl-8 pr-7 text-xs"
                  />
                  {stitchSearch && (
                    <button
                      type="button"
                      onClick={() => setStitchSearch('')}
                      className="absolute right-2 top-1/2 -translate-y-1/2 opacity-60 hover:opacity-100"
                      aria-label="清空搜索"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>

              <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4 text-xs">
                {(() => {
                  const sourceDoc = presets.find((p) => p.id === stitchSourceId);
                  if (!sourceDoc) {
                    return (
                      <div className="py-8 text-center text-[11px]" style={{ color: 'var(--text-muted)' }}>
                        暂无可选来源预设，请先新建或导入其他预设。
                      </div>
                    );
                  }
                  const q = stitchSearch.trim().toLowerCase();
                  const filteredSourceMods = [...sourceDoc.modules]
                    .sort((a, b) => a.order - b.order)
                    .filter(
                      (m) =>
                        !q ||
                        m.name.toLowerCase().includes(q) ||
                        (m.group || '').toLowerCase().includes(q),
                    );
                  const groups = groupSectionBySemanticGroup(filteredSourceMods);
                  if (groups.length === 0) {
                    return (
                      <div className="py-8 text-center text-[11px]" style={{ color: 'var(--text-muted)' }}>
                        没有匹配的来源模块。
                      </div>
                    );
                  }
                  return groups.map((g) => {
                    const groupIds = g.modules.map((m) => m.id);
                    const allSelected = groupIds.every((id) => stitchSelectedIds.includes(id));
                    return (
                      <div key={g.groupName} className="df-surface space-y-1.5 p-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                            {g.groupName}（{g.modules.length}）
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setStitchSelectedIds((prev) =>
                                allSelected
                                  ? prev.filter((id) => !groupIds.includes(id))
                                  : Array.from(new Set([...prev, ...groupIds])),
                              );
                            }}
                            className="df-btn-ghost h-6 px-2 text-[10.5px]"
                          >
                            {allSelected ? '取消全选' : '全选本组'}
                          </button>
                        </div>
                        <div className="space-y-0.5">
                          {g.modules.map((m) => {
                            const checked = stitchSelectedIds.includes(m.id);
                            const isBackend = m.targetAgent === 'options' || m.targetAgent === 'critic';
                            return (
                              <label
                                key={m.id}
                                className="flex cursor-pointer items-center justify-between gap-2 rounded-lg px-2 py-1.5 transition-colors hover:bg-[var(--bg-hover)]"
                              >
                                <span className="flex min-w-0 items-center gap-2">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={(e) => {
                                      setStitchSelectedIds((prev) =>
                                        e.target.checked
                                          ? [...prev, m.id]
                                          : prev.filter((id) => id !== m.id),
                                      );
                                    }}
                                  />
                                  <span className="truncate font-medium">{m.name}</span>
                                  {m.kind === 'radio' && m.radioGroup && (
                                    <span
                                      className="shrink-0 rounded px-1.5 py-0.5 text-[11px]"
                                      style={{ background: 'var(--bg-page)', color: 'var(--text-muted)' }}
                                    >
                                      单选·{m.radioGroup}
                                    </span>
                                  )}
                                </span>
                                <span className="shrink-0 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                                  {isBackend ? '选项与校对' : PLACEMENT_SHORT_LABELS[m.placement]}
                                </span>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    );
                  });
                })()}
              </div>

              <div
                className="flex items-center justify-between border-t px-4 py-3 text-xs"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <span style={{ color: 'var(--text-muted)' }}>已选 {stitchSelectedIds.length} 条模块</span>
                <div className="flex items-center gap-2">
                  <button type="button" onClick={() => setStitchOpen(false)} className="df-btn h-8 px-3">
                    取消
                  </button>
                  <button
                    type="button"
                    data-testid="preset-stitch-confirm-btn"
                    disabled={stitching || stitchSelectedIds.length === 0}
                    onClick={() => void handleConfirmStitch()}
                    className="df-btn-primary h-8 px-4 disabled:opacity-45"
                  >
                    {stitching ? '导入中…' : `导入到当前预设 (${stitchSelectedIds.length})`}
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body,
        )}
      <ConfirmDialog
        open={ruleCreateConfirmOpen}
        title="放弃当前规则修改？"
        description="正文排版与净化规则有未保存修改，确认放弃并新建规则？"
        confirmText="放弃并新建"
        tone="danger"
        onClose={() => setRuleCreateConfirmOpen(false)}
        onConfirm={() => {
          setRuleCreateConfirmOpen(false);
          createFreshRule();
        }}
      />
      {confirmDialog}
      <PromptDialog
        open={Boolean(presetPrompt)}
        title={presetPrompt?.cloneFromId ? '复制写作预设' : '新建写作预设'}
        label="预设名称"
        defaultValue={presetPrompt?.defaultName}
        onClose={() => setPresetPrompt(null)}
        onConfirm={(value) => void confirmCreatePreset(value)}
      />
    </main>
  );
};
