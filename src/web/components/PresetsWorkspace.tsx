import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  Eye,
  GitMerge,
  Info,
  LockKeyhole,
  MoreHorizontal,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Sliders,
  Sparkles,
  Star,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  PipelineNotice,
  PresetDocument,
  PresetModule,
  PresetSlot,
  PresetUiSectionKey,
  WorldPackEntity,
  WorldPackMeta,
} from '../../shared/types.js';
import { estimateTokens, formatTokens } from '../../shared/tokens.js';
import {
  api,
  ApiHttpError,
  type PresetAgentPreview,
  type PresetPreviewAgent,
  type PresetUsageInfo,
  type WorldPackListItem,
} from '../api.js';
import { splitCsvValues } from './CsvTextInput.js';
import { DfSelect } from './DfSelect.js';
import { DfSwitch } from './DfSwitch.js';
import { ConfirmDialog, DialogModal, PromptDialog, useConfirmDialog, useEscapeKey } from './DialogModal.js';
import {
  DEFAULT_CADENCE_PROMPTS,
  describeCadenceDecision,
  resolveEffectiveCadencePrompt,
  shouldInjectCadencePrompt,
} from '../../shared/cadence-prompts.js';
import { useDragReorder } from './useDragReorder.js';
import type { StudioJumpRequest } from './StudioWorkspace.js';

type PipelineView = 'writer' | 'director' | 'backend';
type CadenceOption = 'auto' | 'novel' | 'dialogue';

interface ModuleEditDraft {
  name: string;
  group: string;
  kind: 'toggle' | 'radio';
  radioGroup: string;
  slot: PresetSlot;
  syncToDirector: boolean;
  content: string;
}

interface WorldContextPreviewState {
  worldPackId: string;
  worldPackTitle: string;
  writerRulesText: string;
  writerRulesEstTokens: number;
  protagonistPersonaText?: string;
  protagonistPersonaEstTokens?: number;
  constantLoreText: string;
  constantLoreCount: number;
  constantLoreEstTokens: number;
  storyPhasesEnabled: boolean;
}

function isMainPresetSlot(slot: PresetSlot): boolean {
  return slot === 'system_top' || slot === 'before_history' || slot === 'after_history' || slot === 'post_action';
}

export interface PresetsWorkspaceJumpIntent {
  presetId?: string;
  moduleId?: string;
  nonce: number;
}

interface Props {
  headerLeading?: React.ReactNode;
  headerTrailing?: React.ReactNode;
  registerDirtyCheck?: (fn: (() => string | null) | null) => void;
  registerJumpGuard?: (fn: ((req: StudioJumpRequest) => Promise<boolean>) | null) => void;
  isMobile?: boolean;
  onMobileSubViewChange?: (active: boolean) => void;
  presets: PresetDocument[];
  presetUsage?: Record<string, PresetUsageInfo>;
  defaultGeneralPresetId?: string | null;
  preferredPresetId?: string | null;
  onSelectedPresetChange?: (presetId: string) => void;
  activePresetId: string;
  activeWorldPackId?: string | null;
  hasActiveSave: boolean;
  activeSaveTitle?: string;
  worldpacks: WorldPackListItem[];
  preferredWorldPackId?: string | null;
  jumpIntent?: PresetsWorkspaceJumpIntent | null;
  onPresetsRefresh: () => Promise<void>;
  onWorldPackChanged: () => Promise<void>;
  onSelectSavePreset: (presetId: string) => Promise<boolean>;
  onOpenContextOverview?: (worldPackId?: string, presetId?: string) => void;
  onNotice?: (notice: PipelineNotice) => void;
  onToast?: (msg: string) => void;
}

const SECTION_ORDER: Array<{
  key: PresetUiSectionKey;
  title: string;
  shortTitle: string;
  shortHint: string;
  dotColor: string;
  defaultSlot: PresetSlot;
}> = [
  {
    key: 'systemTop',
    title: '系统最顶（L0）',
    shortTitle: '顶层 L0',
    shortHint: '置于世界设定之前（L0 缓存），适合核心创作定位、总纲与人物塑造心法',
    dotColor: 'var(--accent-secondary)',
    defaultSlot: 'system_top',
  },
  {
    key: 'beforeStatic',
    title: '冷区规则（L0）',
    shortTitle: '冷区 L0',
    shortHint: '置于常驻设定之后、历史对话之前（L0 缓存），适合人称、文风与行为准则',
    dotColor: 'var(--accent-secondary)',
    defaultSlot: 'before_history',
  },
  {
    key: 'afterContext',
    title: '热区中段（L2）',
    shortTitle: '中段 L2',
    shortHint: '置于状态、设定词条与回忆之后、剧情导演节拍之前（L2 动态，支持每回合随机微调）',
    dotColor: 'var(--accent-primary)',
    defaultSlot: 'after_history',
  },
  {
    key: 'postAction',
    title: '临笔尾部（L2）',
    shortTitle: '尾部 L2',
    shortHint: '紧贴玩家行动之后（L2 最高权重），适合篇幅、去套话与收尾约束',
    dotColor: 'var(--accent-danger)',
    defaultSlot: 'post_action',
  },
  {
    key: 'backendGuidance',
    title: '独立流水线（剧情导演 / 后台场记）',
    shortTitle: '独立流水线',
    shortHint: '分别交给剧情导演、行动选项或成文质检模型处理，不占正文主笔槽位',
    dotColor: 'var(--text-muted)',
    defaultSlot: 'options',
  },
];

const GROUP_DISPLAY_TITLE_MAP: Record<string, string> = {
  '人物逻辑与世界重力': '人物逻辑与现实边界',
  '戏剧控场工艺': '场景调度与剧情控场',
  '每轮动态扰动': '每回合随机微调与生活插曲',
};

const BACKEND_SLOT_GROUP_TITLE: Record<'director' | 'options' | 'critic', string> = {
  director: '剧情导演分镜偏好',
  options: '行动选项生成风格',
  critic: '成文质检标准',
};

function deriveBucketDotColor(
  sectionKey: PresetUiSectionKey,
  modules: PresetModule[],
  fallbackSlot: PresetSlot,
): string {
  const slot = modules[0]?.slot ?? fallbackSlot;
  if (slot === 'system_top' || slot === 'before_history') return 'var(--accent-secondary)';
  if (slot === 'after_history') return 'var(--accent-primary)';
  if (slot === 'post_action') return 'var(--accent-danger)';
  if (slot === 'director') return 'var(--accent-secondary)';
  if (slot === 'options' || slot === 'critic') return 'var(--text-muted)';
  return sectionKey === 'systemTop' || sectionKey === 'beforeStatic'
    ? 'var(--accent-secondary)'
    : 'var(--accent-primary)';
}

function formatGroupDisplayTitle(bucket: SemanticGroupBucket, fallbackSlot: PresetSlot): string {
  const slot = bucket.modules[0]?.slot ?? fallbackSlot;
  let base = GROUP_DISPLAY_TITLE_MAP[bucket.groupName] ?? bucket.groupName;
  if (
    bucket.groupName === '后台辅助指令' &&
    (slot === 'director' || slot === 'options' || slot === 'critic')
  ) {
    base = BACKEND_SLOT_GROUP_TITLE[slot];
  }
  return base;
}

const SLOT_LABELS: Record<PresetSlot, string> = {
  system_top: '系统最顶（世界设定之前 · L0）',
  before_history: '冷区规则（常驻设定之后 · L0）',
  after_history: '热区中段（状态记忆之后 · L2）',
  post_action: '临笔尾部（行动之后 · L2 最高权重）',
  director: '剧情导演专属',
  options: '行动选项生成',
  critic: '成文质检',
};

const MAIN_SLOT_OPTIONS: Array<{ value: PresetSlot; label: string; description: string }> = [
  { value: 'system_top', label: '系统最顶 · 世界设定之前（L0 缓存）', description: '最先进入主笔 System 前缀，可勾选「同步导演」' },
  { value: 'before_history', label: '冷区规则 · 常驻设定之后（L0 缓存）', description: '放在常驻词条与历史对话之间，支持缓存加速' },
  { value: 'after_history', label: '热区中段 · 状态记忆之后（L2 动态）', description: '放在状态/回忆与剧情导演节拍之间，支持每回合随机变化' },
  { value: 'post_action', label: '临笔尾部 · 玩家行动之后（L2 最高权重）', description: '紧贴动笔之前，权重最高且适合篇幅、去套话与收尾约束' },
];

const BACKEND_SLOT_OPTIONS: Array<{ value: PresetSlot; label: string; description: string }> = [
  { value: 'director', label: '剧情导演专属', description: '仅发给剧情导演模型，不占主笔正文上下文' },
  { value: 'options', label: '行动选项生成', description: '仅发给行动选项模型，不占主笔正文上下文' },
  { value: 'critic', label: '成文质检', description: '仅发给成文质检模型，不占主笔正文上下文' },
];

const SLOT_OPTIONS = [...MAIN_SLOT_OPTIONS, ...BACKEND_SLOT_OPTIONS];

const SLOT_SHORT_LABELS: Record<PresetSlot, string> = {
  system_top: '系统最顶',
  before_history: '冷区规则',
  after_history: '热区中段',
  post_action: '临笔尾部',
  director: '剧情导演',
  options: '行动选项',
  critic: '成文质检',
};

function derivePresetUiSection(m: Pick<PresetModule, 'slot'>): PresetUiSectionKey {
  if (m.slot === 'system_top') return 'systemTop';
  if (m.slot === 'director' || m.slot === 'options' || m.slot === 'critic') return 'backendGuidance';
  if (m.slot === 'post_action') return 'postAction';
  if (m.slot === 'after_history') return 'afterContext';
  return 'beforeStatic';
}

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
    kind: m.kind,
    radioGroup: formatRadioGroupLabel(m.radioGroup || ''),
    slot: m.slot,
    syncToDirector: m.syncToDirector === true,
    content: m.content,
  };
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function formatRadioGroupLabel(raw: string): string {
  return raw === '如何承接你的输入' || raw === '承接User输入' ? '承接玩家输入' : raw;
}

function formatRadioOptionLabel(rawName: string, radioGroup: string): { primary: string; note?: string } {
  let cleaned = rawName.trim();
  for (const groupTrim of [radioGroup.trim(), formatRadioGroupLabel(radioGroup).trim()].filter(Boolean)) {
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

function buildGroupActiveSummary(
  bucket: SemanticGroupBucket,
  isEnabled: (module: PresetModule) => boolean = (module) => module.enabled,
): string {
  const labels: string[] = [];
  for (const item of bucket.items) {
    if (item.kind === 'radio_group') {
      const picked = item.modules.find((m) => isEnabled(m));
      if (picked) {
        labels.push(formatRadioOptionLabel(picked.name, item.group).primary);
      }
    } else if (isEnabled(item.module)) {
      labels.push(formatRadioOptionLabel(item.module.name, '').primary);
    }
  }
  if (labels.length === 0) return '当前未启用';
  if (labels.length <= 3) return labels.join(' · ');
  return `${labels.slice(0, 3).join(' · ')} 等 ${labels.length} 项`;
}

function sameStringArray(a: string[] | undefined, b: string[] | undefined): boolean {
  const left = a || [];
  const right = b || [];
  return left.length === right.length && left.every((val, idx) => val === right[idx]);
}

const PresetContextAnchor: React.FC<{
  title: string;
  detail: string;
  layerTag?: 'L0 极冷缓存' | 'L0 卷宗缓存' | 'L1 滑窗' | 'L2 热区' | '独立流水线';
  tokens?: number;
  expandContent?: string;
  testId?: string;
}> = ({ title, detail, layerTag, tokens, expandContent, testId }) => {
  const [expanded, setExpanded] = useState(false);
  const canExpand = Boolean(expandContent && expandContent.trim());
  return (
    <div
      className="df-preset-context-anchor"
      data-testid={testId}
      title="系统上下文锚点由引擎按固定顺序注入，点击可展开透视内容"
    >
      <button
        type="button"
        disabled={!canExpand}
        onClick={() => canExpand && setExpanded((prev) => !prev)}
        aria-expanded={canExpand ? expanded : undefined}
        className="df-preset-context-anchor-trigger disabled:cursor-default"
      >
        <span className="df-preset-context-anchor-icon">
          <LockKeyhole className="h-3.5 w-3.5" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            {layerTag && (
              <span
                className="df-preset-layer-pill"
                style={{
                  background: layerTag.startsWith('L0')
                    ? 'var(--accent-secondary-soft)'
                    : layerTag === 'L1 滑窗'
                      ? 'var(--bg-elevated)'
                      : 'var(--accent-primary-soft)',
                  color: layerTag.startsWith('L0')
                    ? 'var(--accent-secondary)'
                    : layerTag === 'L1 滑窗'
                      ? 'var(--text-secondary)'
                      : 'var(--accent-primary)',
                }}
              >
                {layerTag}
              </span>
            )}
            <span className="text-[11px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
              {title}
            </span>
            {tokens !== undefined && (
              <span className="df-tabular font-mono text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                ~{formatTokens(tokens)} 字
              </span>
            )}
          </div>
          <div className="mt-0.5 truncate text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
            {detail}
          </div>
        </div>
        <span className="inline-flex shrink-0 items-center gap-1 text-[10px] font-medium" style={{ color: 'var(--text-muted)' }}>
          <span>引擎锁定</span>
          {canExpand && (expanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />)}
        </span>
      </button>
      {canExpand && expanded && (
        <pre className="df-preset-anchor-body">{expandContent}</pre>
      )}
    </div>
  );
};

export const PresetsWorkspace: React.FC<Props> = ({
  headerLeading,
  headerTrailing,
  registerDirtyCheck,
  registerJumpGuard,
  isMobile = false,
  onMobileSubViewChange,
  presets,
  presetUsage = {},
  defaultGeneralPresetId = null,
  preferredPresetId,
  onSelectedPresetChange,
  activePresetId,
  activeWorldPackId = null,
  hasActiveSave,
  activeSaveTitle,
  worldpacks,
  preferredWorldPackId,
  jumpIntent,
  onPresetsRefresh,
  onWorldPackChanged,
  onSelectSavePreset,
  onOpenContextOverview,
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
  const showToast = useCallback((msg: string) => onToast?.(msg), [onToast]);

  const generalPresets = useMemo(() => presets.filter((p) => !p.ownerWorldPackId), [presets]);
  const exclusivePresets = useMemo(() => presets.filter((p) => Boolean(p.ownerWorldPackId)), [presets]);

  const effectiveDefaultGeneralId = useMemo(() => {
    if (defaultGeneralPresetId && generalPresets.some((p) => p.id === defaultGeneralPresetId)) {
      return defaultGeneralPresetId;
    }
    const native = generalPresets.find((p) => p.id === 'dreamforge-native');
    return native?.id || generalPresets[0]?.id || null;
  }, [defaultGeneralPresetId, generalPresets]);

  const [presetScope, setPresetScope] = useState<'general' | 'exclusive'>(() => {
    const initialId = preferredPresetId || activePresetId || '';
    const initial = presets.find((p) => p.id === initialId);
    return initial?.ownerWorldPackId ? 'exclusive' : 'general';
  });
  const [selectedPresetId, setSelectedPresetId] = useState(
    preferredPresetId || activePresetId || presets[0]?.id || '',
  );
  const [selectedWpId, setSelectedWpId] = useState<string>(
    preferredWorldPackId || worldpacks[0]?.id || '',
  );
  const [emptyExclusiveWpId, setEmptyExclusiveWpId] = useState<string>('');
  const [creatingExclusiveForEmpty, setCreatingExclusiveForEmpty] = useState(false);
  const [settingDefaultPreset, setSettingDefaultPreset] = useState(false);
  const [targetWpMeta, setTargetWpMeta] = useState<WorldPackMeta | null>(null);
  const [targetWpEntities, setTargetWpEntities] = useState<WorldPackEntity[]>([]);

  const [importing, setImporting] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [applyingPreset, setApplyingPreset] = useState(false);
  const [syncingBuiltinModules, setSyncingBuiltinModules] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // NarrativeSpec editor state (using raw strings for numeric inputs so typing never jumps)
  const [minCharsText, setMinCharsText] = useState('2200');
  const [maxCharsText, setMaxCharsText] = useState('');
  const [cadenceDraft, setCadenceDraft] = useState<CadenceOption>('auto');
  const [cadencePromptsDraft, setCadencePromptsDraft] = useState<{ novel: string; dialogue: string }>({
    novel: DEFAULT_CADENCE_PROMPTS.novel,
    dialogue: DEFAULT_CADENCE_PROMPTS.dialogue,
  });
  const [injectCadencePromptDraft, setInjectCadencePromptDraft] = useState<boolean | undefined>(undefined);
  const [cadencePromptsOpen, setCadencePromptsOpen] = useState(false);
  const [draftModuleStates, setDraftModuleStates] = useState<
    Record<string, { enabled: boolean; syncToDirector: boolean }>
  >({});
  const [draftModuleOrder, setDraftModuleOrder] = useState<string[]>([]);
  const [draftGate, setDraftGate] = useState<{
    description: string;
    resolve: (choice: 'save' | 'discard' | 'cancel') => void;
  } | null>(null);
  const [savingSpec, setSavingSpec] = useState(false);

  const [pipelineView, setPipelineView] = useState<PipelineView>('writer');
  const [moduleSearch, setModuleSearch] = useState('');
  const deferredModuleSearch = useDeferredValue(moduleSearch);
  const [subGroupOpenMap, setSubGroupOpenMap] = useState<Record<string, boolean>>({});
  const presetScrollRef = useRef<HTMLDivElement>(null);

  // Slide-over module editor / creator drawer
  const [editingModId, setEditingModId] = useState<string | null>(null);
  const [modDraft, setModDraft] = useState<ModuleEditDraft | null>(null);
  const [moduleBlacklistText, setModuleBlacklistText] = useState('');
  const [savingMod, setSavingMod] = useState(false);
  const [addingModule, setAddingModule] = useState(false);
  const [newMod, setNewMod] = useState<{
    name: string;
    group: string;
    kind: 'toggle' | 'radio';
    radioGroup: string;
    slot: PresetSlot;
    syncToDirector: boolean;
    content: string;
  }>({
    name: '',
    group: '自定义模块',
    kind: 'toggle',
    radioGroup: '',
    slot: 'before_history',
    syncToDirector: false,
    content: '',
  });
  const newModBaselineRef = useRef(newMod);

  // 跨预设缝合弹窗
  const [stitchOpen, setStitchOpen] = useState(false);
  const [stitchSourceId, setStitchSourceId] = useState('');
  const [stitchSearch, setStitchSearch] = useState('');
  const [stitchSelectedIds, setStitchSelectedIds] = useState<string[]>([]);
  const [stitchTargetGroup, setStitchTargetGroup] = useState('');
  const [stitchTargetSlot, setStitchTargetSlot] = useState<'' | PresetSlot>('');
  const [stitching, setStitching] = useState(false);

  // 提示词编译预览抽屉
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewAgent, setPreviewAgent] = useState<PresetPreviewAgent>('writer');
  const [previewData, setPreviewData] = useState<Record<PresetPreviewAgent, PresetAgentPreview> | null>(null);
  const [previewCadencePromptInjected, setPreviewCadencePromptInjected] = useState(false);
  const [previewCadencePromptText, setPreviewCadencePromptText] = useState('');
  const [worldContextPreview, setWorldContextPreview] = useState<WorldContextPreviewState | null>(null);
  const [previewHighlight, setPreviewHighlight] = useState<
    'world_rules' | 'system_top' | 'constant_lore' | 'before' | 'after' | 'post' | null
  >(null);
  const previewWorldRulesRef = useRef<HTMLDivElement>(null);
  const previewSystemTopRef = useRef<HTMLDivElement>(null);
  const previewConstantLoreRef = useRef<HTMLDivElement>(null);
  const previewBeforeRef = useRef<HTMLDivElement>(null);
  const previewAfterRef = useRef<HTMLDivElement>(null);
  const previewPostRef = useRef<HTMLDivElement>(null);

  const [presetPrompt, setPresetPrompt] = useState<{
    mode: 'create_general' | 'clone_general' | 'clone_exclusive_to_general' | 'rename_general';
    cloneFromId?: string;
    targetPresetId?: string;
    defaultName: string;
    title: string;
    label: string;
  } | null>(null);
  const [forceDeleteState, setForceDeleteState] = useState<{
    presetId: string;
    presetName: string;
    usage: PresetUsageInfo;
  } | null>(null);

  const previewSeqRef = useRef(0);
  const wpSeqRef = useRef(0);

  const mobileSubViewActive = isMobile && (Boolean(editingModId) || addingModule);
  const newModDirty = addingModule && JSON.stringify(newMod) !== JSON.stringify(newModBaselineRef.current);

  useEffect(() => {
    onMobileSubViewChange?.(mobileSubViewActive);
  }, [mobileSubViewActive, onMobileSubViewChange]);

  useEffect(() => () => onMobileSubViewChange?.(false), [onMobileSubViewChange]);

  useEffect(() => {
    if (
      presetScope === 'general' &&
      !selectedPresetId &&
      (preferredPresetId || activePresetId || generalPresets[0]?.id)
    ) {
      const candidateId = preferredPresetId || activePresetId || '';
      const candidate = generalPresets.find((p) => p.id === candidateId) || generalPresets[0];
      if (candidate) {
        setSelectedPresetId(candidate.id);
        onSelectedPresetChange?.(candidate.id);
      }
    }
  }, [presetScope, preferredPresetId, activePresetId, generalPresets, selectedPresetId, onSelectedPresetChange]);

  useEffect(() => {
    if (preferredWorldPackId && worldpacks.some((w) => w.id === preferredWorldPackId)) {
      setSelectedWpId(preferredWorldPackId);
    } else if (!selectedWpId && worldpacks[0]?.id) {
      setSelectedWpId(worldpacks[0].id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preferredWorldPackId, worldpacks.length]);

  useEffect(() => {
    setTargetWpMeta(null);
    setTargetWpEntities([]);
    if (!selectedWpId) return;
    const seq = ++wpSeqRef.current;
    void api
      .getWorldPack(selectedWpId)
      .then((res) => {
        if (seq !== wpSeqRef.current) return;
        setTargetWpMeta(res.meta);
        setTargetWpEntities(res.entities);
      })
      .catch(() => {
        // ignore optional preview worldpack errors
      });
  }, [selectedWpId]);

  const scopedPresets = useMemo(
    () => (presetScope === 'exclusive' ? exclusivePresets : generalPresets),
    [presetScope, exclusivePresets, generalPresets],
  );

  const currentPreset = useMemo(
    () => scopedPresets.find((p) => p.id === selectedPresetId) || scopedPresets[0] || null,
    [scopedPresets, selectedPresetId],
  );

  const worldpacksWithoutExclusive = useMemo(() => {
    const owned = new Set(exclusivePresets.map((p) => p.ownerWorldPackId).filter(Boolean));
    return worldpacks.filter((w) => !owned.has(w.id));
  }, [worldpacks, exclusivePresets]);

  useEffect(() => {
    if (!emptyExclusiveWpId && worldpacksWithoutExclusive[0]?.id) {
      setEmptyExclusiveWpId(worldpacksWithoutExclusive[0].id);
    } else if (emptyExclusiveWpId && !worldpacksWithoutExclusive.some((w) => w.id === emptyExclusiveWpId)) {
      setEmptyExclusiveWpId(worldpacksWithoutExclusive[0]?.id || '');
    }
  }, [emptyExclusiveWpId, worldpacksWithoutExclusive]);

  useEffect(() => {
    if (currentPreset?.ownerWorldPackId && worldpacks.some((w) => w.id === currentPreset.ownerWorldPackId)) {
      setSelectedWpId(currentPreset.ownerWorldPackId);
    }
  }, [currentPreset?.id, currentPreset?.ownerWorldPackId, worldpacks]);

  useEffect(() => {
    if (!selectedPresetId && scopedPresets[0]?.id) {
      const next = scopedPresets[0].id;
      setSelectedPresetId(next);
      onSelectedPresetChange?.(next);
    } else if (selectedPresetId && !scopedPresets.some((p) => p.id === selectedPresetId)) {
      const next = scopedPresets[0]?.id || '';
      setSelectedPresetId(next);
      if (next) onSelectedPresetChange?.(next);
    }
  }, [scopedPresets, selectedPresetId, onSelectedPresetChange]);

  const otherPresets = useMemo(
    () => presets.filter((p) => p.id !== currentPreset?.id),
    [presets, currentPreset?.id],
  );

  const workTitleById = useMemo(() => {
    const map = new Map<string, string>();
    for (const w of worldpacks) map.set(w.id, w.title);
    return map;
  }, [worldpacks]);

  const constantLoreTokens = useMemo(
    () =>
      targetWpEntities
        .filter((entity) => entity.constant || entity.activationPolicy === 'always')
        .reduce((total, entity) => total + estimateTokens(`### ${entity.comment}\n${entity.content}`), 0),
    [targetWpEntities],
  );

  const lengthModule = useMemo(
    () => currentPreset?.modules.find((module) => module.id === 'native_core_length' || module.name === '单回篇幅要求') || null,
    [currentPreset?.modules],
  );

  const existingGroups = useMemo(() => {
    if (!currentPreset) return ['基础写作设定', '文风与排版', '节奏、氛围与关系', '顶部 / 尾部状态栏', '自定义模块'];
    const set = new Set<string>(['基础写作设定', '文风与排版', '节奏、氛围与关系', '人物性格与剧情逻辑', '顶部 / 尾部状态栏', '自定义模块']);
    for (const m of currentPreset.modules) {
      if (m.group?.trim()) set.add(m.group.trim());
    }
    return Array.from(set);
  }, [currentPreset]);

  const existingRadioGroups = useMemo(() => {
    if (!currentPreset) return [];
    const set = new Set<string>();
    for (const m of currentPreset.modules) {
      if (m.kind === 'radio' && m.radioGroup?.trim()) set.add(formatRadioGroupLabel(m.radioGroup.trim()));
    }
    return Array.from(set);
  }, [currentPreset]);

  const savedSpecBaseline = useMemo(
    () => ({
      targetMinChars: currentPreset?.spec?.targetMinChars ?? 2200,
      ...(currentPreset?.spec?.targetMaxChars !== undefined
        ? { targetMaxChars: currentPreset.spec.targetMaxChars }
        : {}),
      ...(currentPreset?.spec?.narrativeCadence
        ? { narrativeCadence: currentPreset.spec.narrativeCadence }
        : {}),
      cadencePrompts: {
        novel: currentPreset?.spec?.cadencePrompts?.novel?.trim() || DEFAULT_CADENCE_PROMPTS.novel,
        dialogue: currentPreset?.spec?.cadencePrompts?.dialogue?.trim() || DEFAULT_CADENCE_PROMPTS.dialogue,
      },
      injectCadencePrompt: currentPreset?.spec?.injectCadencePrompt,
    }),
    [currentPreset?.spec],
  );

  const savedModuleStates = useMemo(() => {
    const map: Record<string, { enabled: boolean; syncToDirector: boolean }> = {};
    for (const m of currentPreset?.modules || []) {
      map[m.id] = { enabled: m.enabled, syncToDirector: m.syncToDirector === true };
    }
    return map;
  }, [currentPreset?.modules]);

  const savedModuleOrder = useMemo(
    () =>
      [...(currentPreset?.modules || [])]
        .sort((a, b) => a.order - b.order)
        .map((m) => m.id),
    [currentPreset?.modules],
  );

  const effectiveDraftModuleOrder = useMemo(() => {
    const known = new Set((currentPreset?.modules || []).map((m) => m.id));
    const next = draftModuleOrder.filter((id) => known.has(id));
    for (const id of savedModuleOrder) {
      if (!next.includes(id)) next.push(id);
    }
    return next;
  }, [draftModuleOrder, currentPreset?.modules, savedModuleOrder]);

  const draftOrderedModules = useMemo(() => {
    const byId = new Map((currentPreset?.modules || []).map((m) => [m.id, m]));
    return effectiveDraftModuleOrder
      .map((id) => byId.get(id))
      .filter((m): m is PresetModule => Boolean(m));
  }, [currentPreset?.modules, effectiveDraftModuleOrder]);

  const resetAllDraftsFromPreset = useCallback((preset: PresetDocument | null) => {
    const spec = preset?.spec;
    setMinCharsText(String(spec?.targetMinChars ?? 2200));
    setMaxCharsText(spec?.targetMaxChars !== undefined ? String(spec.targetMaxChars) : '');
    setCadenceDraft(spec?.narrativeCadence || 'auto');
    setCadencePromptsDraft({
      novel: spec?.cadencePrompts?.novel?.trim() || DEFAULT_CADENCE_PROMPTS.novel,
      dialogue: spec?.cadencePrompts?.dialogue?.trim() || DEFAULT_CADENCE_PROMPTS.dialogue,
    });
    setInjectCadencePromptDraft(spec?.injectCadencePrompt);
    const states: Record<string, { enabled: boolean; syncToDirector: boolean }> = {};
    for (const m of preset?.modules || []) {
      states[m.id] = { enabled: m.enabled, syncToDirector: m.syncToDirector === true };
    }
    setDraftModuleStates(states);
    setDraftModuleOrder(
      [...(preset?.modules || [])].sort((a, b) => a.order - b.order).map((m) => m.id),
    );
  }, []);

  const getDraftModuleEnabled = useCallback(
    (m: PresetModule) => draftModuleStates[m.id]?.enabled ?? m.enabled,
    [draftModuleStates],
  );
  const getDraftModuleSync = useCallback(
    (m: PresetModule) => draftModuleStates[m.id]?.syncToDirector ?? (m.syncToDirector === true),
    [draftModuleStates],
  );

  const specValidationError = useMemo(() => {
    const minVal = Number(minCharsText.trim());
    if (!minCharsText.trim() || !Number.isFinite(minVal) || minVal < 50 || minVal > 50000) {
      return '最小篇幅须在 50–50,000 之间';
    }
    if (maxCharsText.trim()) {
      const maxVal = Number(maxCharsText.trim());
      if (!Number.isFinite(maxVal) || maxVal < 50 || maxVal > 100000) {
        return '最大篇幅须在 50–100,000 之间';
      }
      if (Math.round(maxVal) < Math.round(minVal)) {
        return '最大篇幅不得小于最小篇幅';
      }
    }
    return null;
  }, [minCharsText, maxCharsText]);

  const cadenceDecisionDraft = useMemo(() => {
    const minNum = Number(minCharsText.trim());
    const maxNum = maxCharsText.trim() ? Number(maxCharsText.trim()) : undefined;
    const draftSpec = {
      targetMinChars: Number.isFinite(minNum) && minNum >= 50 ? Math.round(minNum) : 2200,
      ...(maxNum !== undefined && Number.isFinite(maxNum) && maxNum >= 50
        ? { targetMaxChars: Math.round(maxNum) }
        : {}),
      ...(cadenceDraft !== 'auto' ? { narrativeCadence: cadenceDraft } : {}),
      cadencePrompts: {
        novel:
          cadencePromptsDraft.novel.trim() && cadencePromptsDraft.novel.trim() !== DEFAULT_CADENCE_PROMPTS.novel
            ? cadencePromptsDraft.novel.trim()
            : undefined,
        dialogue:
          cadencePromptsDraft.dialogue.trim() && cadencePromptsDraft.dialogue.trim() !== DEFAULT_CADENCE_PROMPTS.dialogue
            ? cadencePromptsDraft.dialogue.trim()
            : undefined,
      },
      ...(injectCadencePromptDraft !== undefined ? { injectCadencePrompt: injectCadencePromptDraft } : {}),
    };
    const decision = describeCadenceDecision(draftSpec);
    const injectPrompt = shouldInjectCadencePrompt(draftSpec, decision.effectiveCadence);
    const promptText = resolveEffectiveCadencePrompt(decision.effectiveCadence, draftSpec);
    return { ...decision, injectPrompt, promptText };
  }, [minCharsText, maxCharsText, cadenceDraft, cadencePromptsDraft, injectCadencePromptDraft]);

  const specDirty = useMemo(() => {
    if (!currentPreset) return false;
    const minNum = Number(minCharsText.trim());
    const maxNum = maxCharsText.trim() ? Number(maxCharsText.trim()) : undefined;
    const baseCadence: CadenceOption = savedSpecBaseline.narrativeCadence || 'auto';
    return (
      Math.round(minNum) !== savedSpecBaseline.targetMinChars ||
      (maxNum !== undefined ? Math.round(maxNum) : undefined) !== savedSpecBaseline.targetMaxChars ||
      cadenceDraft !== baseCadence ||
      cadencePromptsDraft.novel.trim() !== savedSpecBaseline.cadencePrompts.novel ||
      cadencePromptsDraft.dialogue.trim() !== savedSpecBaseline.cadencePrompts.dialogue ||
      injectCadencePromptDraft !== savedSpecBaseline.injectCadencePrompt
    );
  }, [
    currentPreset,
    minCharsText,
    maxCharsText,
    cadenceDraft,
    cadencePromptsDraft,
    injectCadencePromptDraft,
    savedSpecBaseline,
  ]);

  const moduleStatesDirty = useMemo(() => {
    if (!currentPreset) return false;
    return currentPreset.modules.some((m) => {
      const state = draftModuleStates[m.id];
      const enabled = state ? state.enabled : m.enabled;
      const sync = state ? state.syncToDirector : m.syncToDirector === true;
      return enabled !== m.enabled || sync !== (m.syncToDirector === true);
    });
  }, [currentPreset, draftModuleStates]);

  const moduleOrderDirty = useMemo(
    () => effectiveDraftModuleOrder.join('\u0000') !== savedModuleOrder.join('\u0000'),
    [effectiveDraftModuleOrder, savedModuleOrder],
  );

  const listDraftDirty = specDirty || moduleStatesDirty || moduleOrderDirty;

  const draftChangeCount = useMemo(() => {
    if (!currentPreset) return 0;
    let count = 0;
    const minNum = Number(minCharsText.trim());
    const maxNum = maxCharsText.trim() ? Number(maxCharsText.trim()) : undefined;
    if (Math.round(minNum) !== savedSpecBaseline.targetMinChars) count += 1;
    if ((maxNum !== undefined ? Math.round(maxNum) : undefined) !== savedSpecBaseline.targetMaxChars) count += 1;
    if (cadenceDraft !== (savedSpecBaseline.narrativeCadence || 'auto')) count += 1;
    if (cadencePromptsDraft.novel.trim() !== savedSpecBaseline.cadencePrompts.novel) count += 1;
    if (cadencePromptsDraft.dialogue.trim() !== savedSpecBaseline.cadencePrompts.dialogue) count += 1;
    if (injectCadencePromptDraft !== savedSpecBaseline.injectCadencePrompt) count += 1;
    for (const m of currentPreset.modules) {
      const state = draftModuleStates[m.id];
      const enabled = state ? state.enabled : m.enabled;
      const sync = state ? state.syncToDirector : m.syncToDirector === true;
      if (enabled !== m.enabled) count += 1;
      if (sync !== (m.syncToDirector === true)) count += 1;
    }
    if (moduleOrderDirty) count += 1;
    return count;
  }, [
    currentPreset,
    minCharsText,
    maxCharsText,
    cadenceDraft,
    cadencePromptsDraft,
    injectCadencePromptDraft,
    draftModuleStates,
    moduleOrderDirty,
    savedSpecBaseline,
  ]);

  const syncSpecDraftFromBaseline = useCallback(() => {
    resetAllDraftsFromPreset(currentPreset);
  }, [currentPreset, resetAllDraftsFromPreset]);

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

  const motifBlacklistDraft = useMemo(() => splitCsvValues(moduleBlacklistText), [moduleBlacklistText]);

  const modDirty = useMemo(() => {
    if (!editingModule || !modDraft) return false;
    const motifBlacklistDirty =
      editingModule.id === 'native_post_no_motif_loop' &&
      !sameStringArray(motifBlacklistDraft, currentPreset?.spec?.actionRepeatBlacklist || []);
    const editingRadioGroupRaw = editingModule.radioGroup || '';
    const editingRadioGroupDisplay = formatRadioGroupLabel(editingRadioGroupRaw);
    const draftRadioGroup = modDraft.kind === 'radio' ? modDraft.radioGroup.trim() : '';
    const radioGroupDirty =
      draftRadioGroup !== editingRadioGroupRaw && draftRadioGroup !== editingRadioGroupDisplay;
    return (
      editingModule.name !== modDraft.name ||
      (editingModule.group || '自定义模块') !== modDraft.group ||
      editingModule.kind !== modDraft.kind ||
      radioGroupDirty ||
      editingModule.slot !== modDraft.slot ||
      (editingModule.syncToDirector === true) !== modDraft.syncToDirector ||
      editingModule.content !== modDraft.content ||
      motifBlacklistDirty
    );
  }, [editingModule, modDraft, motifBlacklistDraft, currentPreset?.spec?.actionRepeatBlacklist]);

  useEffect(() => {
    if (currentPreset) {
      syncSpecDraftFromBaseline();
      setEditingModId(null);
      setModDraft(null);
      setModuleBlacklistText('');
      setAddingModule(false);
      setModuleSearch('');
      setSubGroupOpenMap({});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentPreset?.id]);

  // One-shot jump intent consumption (from Context Overview / Quick Search / WorldPack)
  const lastConsumedJumpRef = useRef(0);
  useEffect(() => {
    if (!jumpIntent || jumpIntent.nonce === 0 || jumpIntent.nonce === lastConsumedJumpRef.current) return;
    lastConsumedJumpRef.current = jumpIntent.nonce;
    const targetPreset =
      (jumpIntent.presetId ? presets.find((p) => p.id === jumpIntent.presetId) : null) || currentPreset;
    if (!targetPreset) return;
    const targetScope: 'general' | 'exclusive' = targetPreset.ownerWorldPackId ? 'exclusive' : 'general';
    if (targetScope !== presetScope) {
      setPresetScope(targetScope);
    }
    if (targetPreset.id !== selectedPresetId) {
      setSelectedPresetId(targetPreset.id);
      onSelectedPresetChange?.(targetPreset.id);
    }
    if (jumpIntent.moduleId) {
      const targetMod = targetPreset.modules.find((m) => m.id === jumpIntent.moduleId);
      if (targetMod) {
        setModuleSearch('');
        if (targetMod.slot === 'director' || targetMod.slot === 'options' || targetMod.slot === 'critic') {
          setPipelineView('backend');
        } else {
          setPipelineView('writer');
        }
        setSubGroupOpenMap((prev) => ({
          ...prev,
          [`${derivePresetUiSection(targetMod)}::${targetMod.group || '自定义模块'}`]: true,
        }));
        const keepSameDirtyDraft =
          targetPreset.id === selectedPresetId && editingModId === targetMod.id && modDirty;
        if (!keepSameDirtyDraft) {
          setAddingModule(false);
          setEditingModId(targetMod.id);
          setModDraft(makeModuleDraft(targetMod));
          setModuleBlacklistText(
            targetMod.id === 'native_post_no_motif_loop'
              ? (targetPreset.spec?.actionRepeatBlacklist || []).join('\n')
              : '',
          );
        }
      }
    }
  }, [jumpIntent, presets, presetScope, currentPreset, selectedPresetId, onSelectedPresetChange, editingModId, modDirty]);

  const jumpGuardRef = useRef<(req: StudioJumpRequest) => Promise<boolean>>(async () => true);
  jumpGuardRef.current = async (req: StudioJumpRequest) => {
    if (req.section !== 'presets') return true;
    const switchingPreset = Boolean(req.presetId && req.presetId !== selectedPresetId);
    if (switchingPreset && (listDraftDirty || modDirty || newModDirty)) {
      const confirmed = await confirm({
        title: '放弃未保存修改？',
        description: '当前预设存在未保存修改，确认放弃并切换预设？',
        confirmText: '放弃并切换',
        tone: 'danger',
      });
      if (!confirmed) return false;
      resetAllDraftsFromPreset(currentPreset);
      setEditingModId(null);
      setModDraft(null);
      setModuleBlacklistText('');
      setAddingModule(false);
      return true;
    }
    if (!switchingPreset && req.moduleId && listDraftDirty) {
      const confirmed = await confirm({
        title: '放弃未保存修改？',
        description: '当前预设有未保存修改，确认放弃并跳转到目标模块？',
        confirmText: '放弃并跳转',
        tone: 'danger',
      });
      if (!confirmed) return false;
      resetAllDraftsFromPreset(currentPreset);
    }
    if ((modDirty || newModDirty) && req.moduleId && (addingModule || req.moduleId !== editingModId)) {
      const confirmed = await confirm({
        title: '放弃模块修改？',
        description: '当前模块有未保存改动，确认放弃并跳转到目标模块？',
        confirmText: '放弃并跳转',
        tone: 'danger',
      });
      if (!confirmed) return false;
      setEditingModId(null);
      setModDraft(null);
      setModuleBlacklistText('');
      setAddingModule(false);
    }
    return true;
  };
  useEffect(() => {
    registerJumpGuard?.((req) => jumpGuardRef.current(req));
    return () => registerJumpGuard?.(null);
  }, [registerJumpGuard]);

  const closeModuleDrawer = useCallback(async () => {
    if (modDirty || newModDirty) {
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
    setModuleBlacklistText('');
    setAddingModule(false);
  }, [modDirty, newModDirty, confirm]);

  useEscapeKey(() => {
    if (confirmOpen || forceDeleteState) return;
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
          protagonist: targetWpMeta?.protagonistName || '主角',
          ...(selectedWpId ? { worldPackId: selectedWpId } : {}),
        });
        if (seq !== previewSeqRef.current) return;
        setPreviewData(res.agents);
        setPreviewCadencePromptInjected(res.cadencePromptInjected === true);
        setPreviewCadencePromptText(res.cadencePromptText || '');
        setWorldContextPreview(res.worldContextPreview ?? null);
      } catch {
        // ignore
      }
    },
    [targetWpMeta?.protagonistName, selectedWpId],
  );

  useEffect(() => {
    if (currentPreset) {
      void refreshCompilePreview(currentPreset.id);
    }
  }, [currentPreset?.id, currentPreset?.updatedAt, selectedWpId, previewOpen, refreshCompilePreview]);

  const settleDraftGate = (choice: 'save' | 'discard' | 'cancel') => {
    const gate = draftGate;
    setDraftGate(null);
    gate?.resolve(choice);
  };

  const ensureListDraftsResolved = async (
    actionLabel: string,
  ): Promise<{ ok: boolean; preset?: PresetDocument }> => {
    if (!currentPreset) return { ok: false };
    if (!listDraftDirty) return { ok: true, preset: currentPreset };
    const choice = await new Promise<'save' | 'discard' | 'cancel'>((resolve) => {
      setDraftGate({
        description: `当前预设有未保存修改，需先保存或放弃后再${actionLabel}。`,
        resolve,
      });
    });
    if (choice === 'cancel') return { ok: false };
    if (choice === 'discard') {
      resetAllDraftsFromPreset(currentPreset);
      return { ok: true, preset: currentPreset };
    }
    const saved = await handleSaveAllDrafts();
    return saved ? { ok: true, preset: saved } : { ok: false };
  };

  const handleSaveAllDrafts = async (): Promise<PresetDocument | null> => {
    if (!currentPreset || specValidationError) return null;
    setSavingSpec(true);
    try {
      const nextMin = Math.round(Number(minCharsText.trim()));
      const nextMax = maxCharsText.trim() ? Math.round(Number(maxCharsText.trim())) : null;
      const moduleStates = currentPreset.modules.map((m) => {
        const state = draftModuleStates[m.id] ?? {
          enabled: m.enabled,
          syncToDirector: m.syncToDirector === true,
        };
        return {
          id: m.id,
          enabled: state.enabled,
          syncToDirector: isMainPresetSlot(m.slot) ? state.syncToDirector : false,
        };
      });
      const normalizeCadencePromptPayload = (key: 'novel' | 'dialogue'): string | null => {
        const raw = cadencePromptsDraft[key];
        const trimmed = raw.trim();
        if (!trimmed || trimmed === DEFAULT_CADENCE_PROMPTS[key]) return null;
        return raw;
      };
      const { preset: updated } = await api.patchPresetMeta(currentPreset.id, {
        spec: {
          targetMinChars: nextMin,
          targetMaxChars: nextMax,
          narrativeCadence: cadenceDraft,
          cadencePrompts: {
            novel: normalizeCadencePromptPayload('novel'),
            dialogue: normalizeCadencePromptPayload('dialogue'),
          },
          injectCadencePrompt: injectCadencePromptDraft === undefined ? null : injectCadencePromptDraft,
        },
        moduleStates,
        orderedModuleIds: effectiveDraftModuleOrder,
      });
      resetAllDraftsFromPreset(updated);
      await onPresetsRefresh();
      showToast('已保存预设更改');
      return updated;
    } catch (err) {
      pushError('预设', '保存预设更改失败', err);
      return null;
    } finally {
      setSavingSpec(false);
    }
  };

  const suggestUniqueGeneralName = useCallback(
    (baseName: string, excludeId?: string) => {
      const clean = baseName.trim() || '新建通用预设';
      const taken = new Set(
        generalPresets
          .filter((p) => p.id !== excludeId)
          .map((p) => p.name.trim().toLowerCase()),
      );
      if (!taken.has(clean.toLowerCase())) return clean;
      for (let i = 2; i < 1000; i += 1) {
        const candidate = `${clean}（${i}）`;
        if (!taken.has(candidate.toLowerCase())) return candidate;
      }
      return `${clean}（${Date.now().toString(36)}）`;
    },
    [generalPresets],
  );

  const openPresetPrompt = async (
    mode: 'create_general' | 'clone_general' | 'clone_exclusive_to_general' | 'rename_general',
  ) => {
    const actionLabel =
      mode === 'create_general'
        ? '新建通用预设'
        : mode === 'rename_general'
          ? '重命名通用预设'
          : mode === 'clone_exclusive_to_general'
            ? '复制为通用预设'
            : '复制通用预设';
    const resolved = await ensureListDraftsResolved(actionLabel);
    if (!resolved.ok) return;
    if (modDirty || newModDirty) {
      const confirmed = await confirm({
        title: '放弃模块修改？',
        description: `当前模块有未保存改动，确认放弃并${actionLabel}？`,
        confirmText: `放弃并继续`,
        tone: 'danger',
      });
      if (!confirmed) return;
      setEditingModId(null);
      setModDraft(null);
      setModuleBlacklistText('');
      setAddingModule(false);
    }
    if (mode === 'create_general') {
      setPresetPrompt({
        mode,
        defaultName: suggestUniqueGeneralName('新建通用预设'),
        title: '新建通用预设',
        label: '通用预设名称（不可与已有通用预设重名）',
      });
      return;
    }
    if (!currentPreset) return;
    if (mode === 'clone_general') {
      setPresetPrompt({
        mode,
        cloneFromId: currentPreset.id,
        defaultName: suggestUniqueGeneralName(`${currentPreset.name} 副本`),
        title: '复制为新通用预设',
        label: '新通用预设名称（不可与已有通用预设重名）',
      });
      return;
    }
    if (mode === 'clone_exclusive_to_general') {
      const ownerLabel =
        (currentPreset.ownerWorldPackId
          ? workTitleById.get(currentPreset.ownerWorldPackId)
          : undefined) || currentPreset.name;
      setPresetPrompt({
        mode,
        cloneFromId: currentPreset.id,
        defaultName: suggestUniqueGeneralName(`${ownerLabel}（通用）`),
        title: '复制为通用预设',
        label: '新通用预设名称（复制后与原作品解绑，可自由复用与改名）',
      });
      return;
    }
    setPresetPrompt({
      mode: 'rename_general',
      targetPresetId: currentPreset.id,
      defaultName: currentPreset.name,
      title: '重命名通用预设',
      label: '新名称（不可与已有通用预设重名）',
    });
  };

  const confirmPresetPrompt = async (name: string) => {
    if (!presetPrompt) return;
    const clean = name.trim();
    if (!clean) return;
    const excludeId = presetPrompt.mode === 'rename_general' ? presetPrompt.targetPresetId : undefined;
    if (
      generalPresets.some(
        (p) => p.id !== excludeId && p.name.trim().toLowerCase() === clean.toLowerCase(),
      )
    ) {
      showToast(`已存在同名通用预设「${clean}」，请更换名称`);
      return;
    }
    try {
      if (presetPrompt.mode === 'rename_general' && presetPrompt.targetPresetId) {
        await api.patchPresetMeta(presetPrompt.targetPresetId, { name: clean });
        await onPresetsRefresh();
        showToast(`已重命名通用预设为「${clean}」`);
        setPresetPrompt(null);
        return;
      }
      const { preset } = await api.createPreset({
        name: clean,
        cloneFromId: presetPrompt.cloneFromId,
      });
      await onPresetsRefresh();
      setPresetScope('general');
      setSelectedPresetId(preset.id);
      onSelectedPresetChange?.(preset.id);
      showToast(
        presetPrompt.mode === 'clone_exclusive_to_general'
          ? `已复制为通用预设「${preset.name}」`
          : `已创建通用预设「${preset.name}」`,
      );
      setPresetPrompt(null);
    } catch (err) {
      pushError('预设', presetPrompt.mode === 'rename_general' ? '重命名预设失败' : '创建预设失败', err);
    }
  };

  const handleSetDefaultGeneral = async () => {
    if (!currentPreset || currentPreset.ownerWorldPackId || settingDefaultPreset) return;
    if (currentPreset.id === effectiveDefaultGeneralId) return;
    setSettingDefaultPreset(true);
    try {
      await api.setDefaultGeneralPreset(currentPreset.id);
      await onPresetsRefresh();
      showToast(`已将「${currentPreset.name}」设为默认通用预设`);
    } catch (err) {
      pushError('预设', '设置默认通用预设失败', err);
    } finally {
      setSettingDefaultPreset(false);
    }
  };

  const handleCreateExclusiveFromEmpty = async () => {
    if (!emptyExclusiveWpId || creatingExclusiveForEmpty) return;
    setCreatingExclusiveForEmpty(true);
    try {
      const { preset } = await api.createPreset({
        ...(effectiveDefaultGeneralId ? { cloneFromId: effectiveDefaultGeneralId } : {}),
        ownerWorldPackId: emptyExclusiveWpId,
      });
      await Promise.all([onPresetsRefresh(), onWorldPackChanged()]);
      setPresetScope('exclusive');
      setSelectedPresetId(preset.id);
      onSelectedPresetChange?.(preset.id);
      showToast(`已为「${preset.name}」创建专属预设`);
    } catch (err) {
      pushError('预设', '创建作品专属预设失败', err);
    } finally {
      setCreatingExclusiveForEmpty(false);
    }
  };

  const handleDeletePreset = async () => {
    if (!currentPreset) return;
    const isExclusive = Boolean(currentPreset.ownerWorldPackId);
    if (!isExclusive && currentPreset.id === effectiveDefaultGeneralId) {
      showToast('不能删除当前默认通用预设，请先将其他通用预设设为默认');
      return;
    }
    if (!isExclusive && generalPresets.length <= 1) {
      showToast('至少保留一套通用预设，不可删除最后一套');
      return;
    }
    const confirmed = await confirm({
      title: isExclusive ? '删除本作品专属预设？' : '删除通用预设？',
      description: isExclusive
        ? `确认删除「${currentPreset.name}」的专属预设？删除后该作品将自动恢复使用默认通用预设。`
        : `确认删除通用预设「${currentPreset.name}」？此操作不可撤销。`,
      confirmText: '确认删除',
      tone: 'danger',
    });
    if (!confirmed) return;
    try {
      await api.deletePreset(currentPreset.id);
      await Promise.all([onPresetsRefresh(), ...(isExclusive ? [onWorldPackChanged()] : [])]);
      const remaining = scopedPresets.find((p) => p.id !== currentPreset.id);
      setSelectedPresetId(remaining?.id || '');
      if (remaining) onSelectedPresetChange?.(remaining.id);
      showToast(isExclusive ? '已删除专属预设，作品恢复使用默认通用预设' : '已删除通用预设');
    } catch (err) {
      if (err instanceof ApiHttpError && err.status === 409 && err.code === 'PRESET_IN_USE') {
        const usageFromErr = (err.data?.usage as PresetUsageInfo | undefined) || presetUsage[currentPreset.id] || {
          worldPackIds: [],
          worldPackTitles: [],
          saveCount: 0,
        };
        setForceDeleteState({
          presetId: currentPreset.id,
          presetName: currentPreset.name,
          usage: usageFromErr,
        });
        return;
      }
      pushError('预设', '删除预设失败', err);
    }
  };

  const confirmForceDeletePreset = async () => {
    if (!forceDeleteState) return;
    const targetId = forceDeleteState.presetId;
    setForceDeleteState(null);
    try {
      await api.deletePreset(targetId, { force: true });
      await Promise.all([onPresetsRefresh(), onWorldPackChanged()]);
      const remaining = scopedPresets.find((p) => p.id !== targetId);
      setSelectedPresetId(remaining?.id || '');
      if (remaining) onSelectedPresetChange?.(remaining.id);
      showToast('已强制删除预设，受影响存档将自动回退至默认通用预设');
    } catch (err) {
      pushError('预设', '强制删除预设失败', err);
    }
  };

  const handleExportPreset = async () => {
    if (!currentPreset) return;
    if (!(await ensureListDraftsResolved('导出预设')).ok) return;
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

  const handleSyncBuiltinModules = async () => {
    if (!currentPreset || syncingBuiltinModules) return;
    if (!(await ensureListDraftsResolved('补齐官方模块')).ok) return;
    setSyncingBuiltinModules(true);
    try {
      const { preset, addedModuleIds } = await api.syncPresetBuiltinModules(currentPreset.id);
      resetAllDraftsFromPreset(preset);
      await onPresetsRefresh();
      const names = addedModuleIds.map((id) => preset.modules.find((item) => item.id === id)?.name || id);
      showToast(names.length > 0 ? `已补齐 ${names.length} 个官方模块：${names.join('、')}` : '已是最新，无需补齐模块');
    } catch (err) {
      showToast(`补齐官方模块失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setSyncingBuiltinModules(false);
    }
  };

  const handleImportNativeJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!(await ensureListDraftsResolved('导入预设')).ok) {
      e.target.value = '';
      return;
    }
    setImporting(true);
    try {
      const rawJson = JSON.parse(await file.text());
      const { preset } = await api.importNativePreset(rawJson);
      await onPresetsRefresh();
      setPresetScope('general');
      setSelectedPresetId(preset.id);
      onSelectedPresetChange?.(preset.id);
      showToast(`已导入通用预设「${preset.name}」`);
    } catch (err) {
      pushError('预设导入', '导入原生预设 JSON 失败', err);
    } finally {
      setImporting(false);
      e.target.value = '';
    }
  };

  const openAddModuleDrawer = async (
    preferredSlot?: PresetSlot,
    defaults?: { group?: string; kind?: 'toggle' | 'radio'; radioGroup?: string },
  ): Promise<boolean> => {
    if (!(await ensureListDraftsResolved('新增模块')).ok) return false;
    if (modDirty) {
      const confirmed = await confirm({
        title: '放弃模块修改？',
        description: '当前模块有未保存改动，确认放弃并新建模块？',
        confirmText: '放弃并新建',
        tone: 'danger',
      });
      if (!confirmed) return false;
    }
    setEditingModId(null);
    setModDraft(null);
    setModuleBlacklistText('');
    const draft = {
      name: '',
      group: defaults?.group || '自定义模块',
      kind: defaults?.kind || ('toggle' as const),
      radioGroup: defaults?.radioGroup || '',
      slot: preferredSlot || 'before_history',
      syncToDirector: false,
      content: '',
    };
    newModBaselineRef.current = draft;
    setNewMod(draft);
    setAddingModule(true);
    return true;
  };

  const handleAddModule = async () => {
    if (!currentPreset || !newMod.name.trim()) return;
    const targetGroup = newMod.group.trim() || '自定义模块';
    const targetSection = derivePresetUiSection({ slot: newMod.slot });
    const allowMain = isMainPresetSlot(newMod.slot);
    try {
      const { preset: updatedPreset } = await api.addPresetModule(currentPreset.id, {
        name: newMod.name.trim(),
        group: targetGroup,
        kind: newMod.kind,
        ...(newMod.kind === 'radio' && newMod.radioGroup.trim() ? { radioGroup: newMod.radioGroup.trim() } : {}),
        enabled: true,
        slot: newMod.slot,
        ...(newMod.syncToDirector && allowMain ? { syncToDirector: true } : {}),
        content: newMod.content,
      });
      resetAllDraftsFromPreset(updatedPreset);
      await onPresetsRefresh();
      setModuleSearch('');
      setSubGroupOpenMap((prev) => ({ ...prev, [`${targetSection}::${targetGroup}`]: true }));
      setAddingModule(false);
      showToast('已新增预设模块');
    } catch (err) {
      pushError('预设模块', '新增预设模块失败', err);
    }
  };

  const handleRadioGroupChange = (modules: PresetModule[], nextId: string) => {
    setDraftModuleStates((prev) => {
      const next = { ...prev };
      for (const m of modules) {
        const base = prev[m.id] ?? {
          enabled: m.enabled,
          syncToDirector: m.syncToDirector === true,
        };
        next[m.id] = { ...base, enabled: nextId ? m.id === nextId : false };
      }
      return next;
    });
  };

  const isDirectorSyncedModule = useCallback(
    (m: PresetModule) => m.slot === 'director' || (isMainPresetSlot(m.slot) && getDraftModuleSync(m)),
    [getDraftModuleSync],
  );

  const reorderGroupInSection = (
    sectionKey: PresetUiSectionKey,
    draggedGroupName: string,
    targetGroupName: string,
    position: 'before' | 'after',
    slotScope?: PresetSlot,
  ) => {
    if (!currentPreset || draggedGroupName === targetGroupName) return;
    const mods = new Map(currentPreset.modules.map((m) => [m.id, m]));
    const baseOrder = effectiveDraftModuleOrder;
    const sectionIndices: number[] = [];
    const groups: Array<{ groupName: string; ids: string[] }> = [];
    const groupByName = new Map<string, { groupName: string; ids: string[] }>();
    baseOrder.forEach((id, idx) => {
      const m = mods.get(id);
      if (!m || derivePresetUiSection(m) !== sectionKey) return;
      if (slotScope && m.slot !== slotScope) return;
      if (pipelineView === 'director' && !isDirectorSyncedModule(m)) return;
      sectionIndices.push(idx);
      const g = m.group?.trim() || '自定义模块';
      let bucket = groupByName.get(g);
      if (!bucket) {
        bucket = { groupName: g, ids: [] };
        groupByName.set(g, bucket);
        groups.push(bucket);
      }
      bucket.ids.push(id);
    });
    const curIdx = groups.findIndex((g) => g.groupName === draggedGroupName);
    if (curIdx < 0) return;
    const nextGroups = groups.filter((g) => g.groupName !== draggedGroupName);
    const targetIdx = nextGroups.findIndex((g) => g.groupName === targetGroupName);
    if (targetIdx < 0) return;
    nextGroups.splice(position === 'before' ? targetIdx : targetIdx + 1, 0, groups[curIdx]);
    const flattened = nextGroups.flatMap((g) => g.ids);
    const nextOrder = [...baseOrder];
    sectionIndices.forEach((pos, i) => {
      nextOrder[pos] = flattened[i];
    });
    setDraftModuleOrder(nextOrder);
  };

  const reorderUnitsInGroup = (
    sectionKey: PresetUiSectionKey,
    groupName: string,
    draggedKey: string,
    targetKey: string,
    position: 'before' | 'after',
    slotScope?: PresetSlot,
  ) => {
    if (!currentPreset || draggedKey === targetKey) return;
    const mods = new Map(currentPreset.modules.map((m) => [m.id, m]));
    const baseOrder = effectiveDraftModuleOrder;
    const eligibleIndices: number[] = [];
    const units: Array<{ key: string; ids: string[] }> = [];
    const unitByKey = new Map<string, { key: string; ids: string[] }>();
    baseOrder.forEach((id, idx) => {
      const m = mods.get(id);
      if (!m) return;
      if (derivePresetUiSection(m) !== sectionKey) return;
      if (slotScope && m.slot !== slotScope) return;
      if (pipelineView === 'director' && !isDirectorSyncedModule(m)) return;
      if ((m.group?.trim() || '自定义模块') !== groupName) return;
      eligibleIndices.push(idx);
      const unitKey =
        m.kind === 'radio' && m.radioGroup?.trim()
          ? `rg::${m.radioGroup.trim()}`
          : `mod::${m.id}`;
      let unit = unitByKey.get(unitKey);
      if (!unit) {
        unit = { key: unitKey, ids: [] };
        unitByKey.set(unitKey, unit);
        units.push(unit);
      }
      unit.ids.push(id);
    });
    const draggedIdx = units.findIndex((u) => u.key === draggedKey);
    if (draggedIdx < 0) return;
    const nextUnits = units.filter((u) => u.key !== draggedKey);
    const targetIdx = nextUnits.findIndex((u) => u.key === targetKey);
    if (targetIdx < 0) return;
    nextUnits.splice(position === 'before' ? targetIdx : targetIdx + 1, 0, units[draggedIdx]);
    const flattened = nextUnits.flatMap((u) => u.ids);
    const nextOrder = [...baseOrder];
    eligibleIndices.forEach((pos, i) => {
      nextOrder[pos] = flattened[i];
    });
    setDraftModuleOrder(nextOrder);
  };

  interface GroupCardItem {
    sectionKey: PresetUiSectionKey;
    groupName: string;
    label: string;
    slotFilter?: PresetSlot;
  }

  interface GroupUnitItem {
    key: string;
    sectionKey: PresetUiSectionKey;
    groupName: string;
    label: string;
    slotFilter?: PresetSlot;
  }

  const groupCardDragId = (item: GroupCardItem) =>
    `${item.sectionKey}::${item.slotFilter || ''}::${item.groupName}`;
  const groupUnitDragId = (item: GroupUnitItem) =>
    `${item.sectionKey}::${item.slotFilter || ''}::${item.groupName}::${item.key}`;

  const openStitchModal = async () => {
    if (!(await ensureListDraftsResolved('导入其他预设模块')).ok) return;
    const defaultSrc = otherPresets[0]?.id || currentPreset?.id || '';
    setStitchSourceId(defaultSrc);
    setStitchSearch('');
    setStitchSelectedIds([]);
    setStitchTargetGroup('');
    setStitchTargetSlot('');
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
        ...(stitchTargetSlot ? { targetSlot: stitchTargetSlot } : {}),
      });
      resetAllDraftsFromPreset(res.preset);
      await onPresetsRefresh();
      const copiedSet = new Set(res.copiedIds);
      const copiedMods = res.preset.modules.filter((m) => copiedSet.has(m.id));
      if (copiedMods.length > 0) {
        setModuleSearch('');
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

  const hasAnyDirtyDraft = listDraftDirty || modDirty || newModDirty;
  const dirtyLabel = listDraftDirty ? '预设' : modDirty || newModDirty ? '预设模块' : null;
  const dirtyRef = useRef<string | null>(dirtyLabel);
  dirtyRef.current = dirtyLabel;

  useEffect(() => {
    registerDirtyCheck?.(() => dirtyRef.current);
    return () => registerDirtyCheck?.(null);
  }, [registerDirtyCheck]);

  const handleSwitchScope = async (nextScope: 'general' | 'exclusive') => {
    if (nextScope === presetScope) return;
    if (listDraftDirty || modDirty || newModDirty) {
      const confirmed = await confirm({
        title: '放弃未保存修改？',
        description: '当前预设有未保存修改，确认放弃并切换预设分组？',
        confirmText: '放弃并切换',
        tone: 'danger',
      });
      if (!confirmed) return;
      resetAllDraftsFromPreset(currentPreset);
      setEditingModId(null);
      setModDraft(null);
      setModuleBlacklistText('');
      setAddingModule(false);
    }
    setPresetScope(nextScope);
    const nextList = nextScope === 'exclusive' ? exclusivePresets : generalPresets;
    const nextId = nextList[0]?.id || '';
    setSelectedPresetId(nextId);
    if (nextId) onSelectedPresetChange?.(nextId);
  };

  const handleSwitchPreset = async (nextId: string) => {
    if (nextId === selectedPresetId) return;
    if (listDraftDirty || modDirty || newModDirty) {
      const confirmed = await confirm({
        title: '放弃未保存修改？',
        description: '当前预设有未保存修改，确认放弃并切换预设？',
        confirmText: '放弃并切换',
        tone: 'danger',
      });
      if (!confirmed) return;
      resetAllDraftsFromPreset(currentPreset);
      setEditingModId(null);
      setModDraft(null);
      setModuleBlacklistText('');
      setAddingModule(false);
    }
    setSelectedPresetId(nextId);
    onSelectedPresetChange?.(nextId);
  };

  const modulesBySection = useMemo(() => {
    const map = new Map<PresetUiSectionKey, PresetModule[]>();
    for (const s of SECTION_ORDER) map.set(s.key, []);
    if (!currentPreset) return map;
    for (const m of draftOrderedModules) {
      map.get(derivePresetUiSection(m))!.push(m);
    }
    return map;
  }, [currentPreset, draftOrderedModules]);

  const groupsBySection = useMemo(() => {
    const map = new Map<PresetUiSectionKey, SemanticGroupBucket[]>();
    for (const s of SECTION_ORDER) {
      map.set(s.key, groupSectionBySemanticGroup(modulesBySection.get(s.key) || []));
    }
    return map;
  }, [modulesBySection]);

  const groupCardItems = useMemo<GroupCardItem[]>(() => {
    const list: GroupCardItem[] = [];
    if (pipelineView === 'director' && currentPreset) {
      const syncedMods = draftOrderedModules.filter(isDirectorSyncedModule);
      for (const bucket of groupSectionBySemanticGroup(syncedMods)) {
        const sections = new Set(bucket.modules.map((m) => derivePresetUiSection(m)));
        const slots = new Set(bucket.modules.map((m) => m.slot));
        if (sections.size !== 1 || slots.size !== 1) continue;
        const sectionKey = [...sections][0];
        const slotFilter = [...slots][0];
        list.push({
          sectionKey,
          slotFilter,
          groupName: bucket.groupName,
          label: formatGroupDisplayTitle(bucket, slotFilter),
        });
      }
      return list;
    }
    if (pipelineView === 'backend' && currentPreset) {
      const slotKeys: PresetSlot[] = ['director', 'options', 'critic'];
      for (const slotKey of slotKeys) {
        const slotMods = draftOrderedModules.filter((m) => m.slot === slotKey);
        for (const bucket of groupSectionBySemanticGroup(slotMods)) {
          list.push({
            sectionKey: 'backendGuidance',
            slotFilter: slotKey,
            groupName: bucket.groupName,
            label: formatGroupDisplayTitle(bucket, slotKey),
          });
        }
      }
      return list;
    }
    for (const s of SECTION_ORDER) {
      for (const bucket of groupsBySection.get(s.key) || []) {
        list.push({
          sectionKey: s.key,
          groupName: bucket.groupName,
          label: formatGroupDisplayTitle(bucket, s.defaultSlot),
        });
      }
    }
    return list;
  }, [groupsBySection, pipelineView, currentPreset, draftOrderedModules, isDirectorSyncedModule]);

  const groupDragReorder = useDragReorder<GroupCardItem>({
    items: groupCardItems,
    getId: groupCardDragId,
    getLabel: (g) => `拖拽分组：${g.label}`,
    disabled: Boolean(deferredModuleSearch.trim()),
    canReorderPair: (draggedId, targetId, items) => {
      const a = items.find((item) => groupCardDragId(item) === draggedId);
      const b = items.find((item) => groupCardDragId(item) === targetId);
      return Boolean(
        a &&
          b &&
          a.sectionKey === b.sectionKey &&
          (a.slotFilter || '') === (b.slotFilter || '') &&
          a.groupName !== b.groupName,
      );
    },
    findNeighbor: (id, direction, items) => {
      const cur = items.find((item) => groupCardDragId(item) === id);
      if (!cur) return null;
      const siblings = items.filter(
        (item) =>
          item.sectionKey === cur.sectionKey &&
          (item.slotFilter || '') === (cur.slotFilter || ''),
      );
      const idx = siblings.findIndex((item) => groupCardDragId(item) === id);
      if (idx < 0) return null;
      const next = siblings[idx + direction];
      return next ? groupCardDragId(next) : null;
    },
    onReorder: (draggedId, targetId, position) => {
      const a = groupCardItems.find((item) => groupCardDragId(item) === draggedId);
      const b = groupCardItems.find((item) => groupCardDragId(item) === targetId);
      if (!a || !b || a.sectionKey !== b.sectionKey || (a.slotFilter || '') !== (b.slotFilter || '')) return;
      reorderGroupInSection(a.sectionKey, a.groupName, b.groupName, position, a.slotFilter);
    },
  });

  const groupUnitItems = useMemo<GroupUnitItem[]>(() => {
    const list: GroupUnitItem[] = [];
    const pushUnits = (
      sectionKey: PresetUiSectionKey,
      slotFilter: PresetSlot | undefined,
      buckets: SemanticGroupBucket[],
    ) => {
      for (const bucket of buckets) {
        for (const entry of bucket.items) {
          if (entry.kind === 'radio_group') {
            list.push({
              key: `rg::${entry.group}`,
              sectionKey,
              slotFilter,
              groupName: bucket.groupName,
              label: formatRadioGroupLabel(entry.group),
            });
          } else {
            list.push({
              key: `mod::${entry.module.id}`,
              sectionKey,
              slotFilter,
              groupName: bucket.groupName,
              label: entry.module.name,
            });
          }
        }
      }
    };
    if (pipelineView === 'director' && currentPreset) {
      const syncedMods = draftOrderedModules.filter(isDirectorSyncedModule);
      for (const bucket of groupSectionBySemanticGroup(syncedMods)) {
        const sections = new Set(bucket.modules.map((m) => derivePresetUiSection(m)));
        const slots = new Set(bucket.modules.map((m) => m.slot));
        if (sections.size !== 1 || slots.size !== 1) continue;
        pushUnits([...sections][0], [...slots][0], [bucket]);
      }
      return list;
    }
    if (pipelineView === 'backend' && currentPreset) {
      const slotKeys: PresetSlot[] = ['director', 'options', 'critic'];
      for (const slotKey of slotKeys) {
        const slotMods = draftOrderedModules.filter((m) => m.slot === slotKey);
        pushUnits('backendGuidance', slotKey, groupSectionBySemanticGroup(slotMods));
      }
      return list;
    }
    for (const s of SECTION_ORDER) {
      pushUnits(s.key, undefined, groupsBySection.get(s.key) || []);
    }
    return list;
  }, [groupsBySection, pipelineView, currentPreset, draftOrderedModules, isDirectorSyncedModule]);

  const dragReorder = useDragReorder<GroupUnitItem>({
    items: groupUnitItems,
    getId: groupUnitDragId,
    getLabel: (u) => `拖拽排序：${u.label}`,
    canReorderPair: (draggedId, targetId, items) => {
      const a = items.find((item) => groupUnitDragId(item) === draggedId);
      const b = items.find((item) => groupUnitDragId(item) === targetId);
      return Boolean(
        a &&
          b &&
          a.sectionKey === b.sectionKey &&
          a.groupName === b.groupName &&
          (a.slotFilter || '') === (b.slotFilter || ''),
      );
    },
    findNeighbor: (id, direction, items) => {
      const cur = items.find((item) => groupUnitDragId(item) === id);
      if (!cur) return null;
      const siblings = items.filter(
        (item) =>
          item.sectionKey === cur.sectionKey &&
          item.groupName === cur.groupName &&
          (item.slotFilter || '') === (cur.slotFilter || ''),
      );
      const idx = siblings.findIndex((item) => groupUnitDragId(item) === id);
      if (idx < 0) return null;
      const next = siblings[idx + direction];
      return next ? groupUnitDragId(next) : null;
    },
    onReorder: (draggedId, targetId, position) => {
      const a = groupUnitItems.find((item) => groupUnitDragId(item) === draggedId);
      const b = groupUnitItems.find((item) => groupUnitDragId(item) === targetId);
      if (
        !a ||
        !b ||
        a.sectionKey !== b.sectionKey ||
        a.groupName !== b.groupName ||
        (a.slotFilter || '') !== (b.slotFilter || '')
      ) {
        return;
      }
      reorderUnitsInGroup(a.sectionKey, a.groupName, a.key, b.key, position, a.slotFilter);
    },
  });

  const coldHotTokenStats = useMemo(() => {
    if (!currentPreset) {
      return { topTok: 0, beforeTok: 0, coldTok: 0, afterTok: 0, postTok: 0, hotTok: 0, hasThoughtchain: false, hasActiveLengthMacro: false };
    }
    let topTok = 0;
    let beforeTok = 0;
    let afterTok = 0;
    let postTok = 0;
    let hasThoughtchain = false;
    let hasActiveLengthMacro = false;
    for (const m of currentPreset.modules) {
      if (!getDraftModuleEnabled(m)) continue;
      if (!isMainPresetSlot(m.slot)) continue;
      const tok = estimateTokens(m.name) + estimateTokens(m.content) + 8;
      if (m.slot === 'system_top') topTok += tok;
      else if (m.slot === 'before_history') beforeTok += tok;
      else if (m.slot === 'after_history') afterTok += tok;
      else postTok += tok;
      if (/<Thoughtchain\b/i.test(m.content)) hasThoughtchain = true;
      if (/\{\{(?:length_range_text|target_min_chars)\}\}/i.test(m.content)) hasActiveLengthMacro = true;
    }
    return {
      topTok,
      beforeTok,
      coldTok: topTok + beforeTok,
      afterTok,
      postTok,
      hotTok: afterTok + postTok,
      hasThoughtchain,
      hasActiveLengthMacro,
    };
  }, [currentPreset, getDraftModuleEnabled]);

  const handleRepairLengthMacro = async () => {
    if (!currentPreset) return;
    if (!(await ensureListDraftsResolved('修复篇幅要求模块')).ok) return;
    try {
      let updatedPreset: PresetDocument | null = null;
      if (lengthModule) {
        const hasMacro = /\{\{(?:length_range_text|target_min_chars)\}\}/i.test(lengthModule.content);
        const { preset } = await api.patchPresetModule(currentPreset.id, lengthModule.id, {
          enabled: true,
          ...(!hasMacro
            ? {
                content: `${lengthModule.content.trim()}${lengthModule.content.trim() ? '\n' : ''}本回合正文控制在{{length_range_text}}，以实景细节与人物互动自然成篇，不注水亦不草草收束。`,
              }
            : {}),
        });
        updatedPreset = preset;
      } else {
        const { preset } = await api.addPresetModule(currentPreset.id, {
          id: 'native_core_length',
          name: '单回篇幅要求',
          group: '写前重点强调',
          kind: 'toggle',
          enabled: true,
          slot: 'post_action',
          order: 900,
          content: '本回合正文控制在{{length_range_text}}，以实景细节与人物互动自然成篇，不注水亦不草草收束。',
        });
        updatedPreset = preset;
      }
      if (updatedPreset) resetAllDraftsFromPreset(updatedPreset);
      await onPresetsRefresh();
      showToast('已启用并恢复篇幅约束宏 {{length_range_text}}');
    } catch (err) {
      pushError('预设', '修复篇幅要求模块失败', err);
    }
  };

  const presetOverview = useMemo(() => {
    const totalModules = currentPreset?.modules.length || 0;
    const enabledModules = currentPreset?.modules.filter(getDraftModuleEnabled).length || 0;
    const totalTokens = coldHotTokenStats.coldTok + coldHotTokenStats.hotTok;
    return { totalModules, enabledModules, totalTokens };
  }, [currentPreset, coldHotTokenStats, getDraftModuleEnabled]);

  const normalizedQuery = deferredModuleSearch.trim().toLowerCase();
  const isFocusedFilter = normalizedQuery.length > 0;

  const visibleSections = useMemo(() => {
    return SECTION_ORDER.map((sectionDef) => {
      const rawBuckets = groupsBySection.get(sectionDef.key) || [];
      const filteredBuckets: SemanticGroupBucket[] = [];
      for (const bucket of rawBuckets) {
        const matchedMods = bucket.modules.filter((m) => {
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
      if (filteredBuckets.length === 0) return null;
      const allStageMods = modulesBySection.get(sectionDef.key) || [];
      return {
        sectionDef,
        buckets: filteredBuckets,
        stageTotal: allStageMods.length,
        stageEnabled: allStageMods.filter(getDraftModuleEnabled).length,
      };
    }).filter((x): x is NonNullable<typeof x> => x !== null);
  }, [groupsBySection, modulesBySection, normalizedQuery, getDraftModuleEnabled]);

  const isGroupOpen = useCallback(
    (
      sectionKey: PresetUiSectionKey,
      groupName: string,
      _bucketIndex: number,
      mods: PresetModule[],
      keyScope?: string,
    ): boolean => {
      if (isFocusedFilter) return true;
      if (editingModId && mods.some((m) => m.id === editingModId)) return true;
      const key = `${keyScope ? `${keyScope}::` : ''}${sectionKey}::${groupName}`;
      if (subGroupOpenMap[key] !== undefined) return subGroupOpenMap[key];
      return true;
    },
    [isFocusedFilter, editingModId, subGroupOpenMap],
  );

  const toggleGroupOpen = (
    sectionKey: PresetUiSectionKey,
    groupName: string,
    currentOpen: boolean,
    keyScope?: string,
  ) => {
    const key = `${keyScope ? `${keyScope}::` : ''}${sectionKey}::${groupName}`;
    setSubGroupOpenMap((prev) => ({ ...prev, [key]: !currentOpen }));
  };

  const currentViewCollapsibleGroupKeys = useMemo<string[]>(() => {
    if (!currentPreset) return [];
    if (pipelineView === 'director') {
      const syncedMods = [...currentPreset.modules]
        .filter((m) => {
          const matchQ =
            !normalizedQuery ||
            m.name.toLowerCase().includes(normalizedQuery) ||
            (m.group || '').toLowerCase().includes(normalizedQuery) ||
            m.content.toLowerCase().includes(normalizedQuery);
          return matchQ && (m.slot === 'director' || (isMainPresetSlot(m.slot) && getDraftModuleSync(m)));
        })
        .sort(
          (a, b) =>
            effectiveDraftModuleOrder.indexOf(a.id) -
            effectiveDraftModuleOrder.indexOf(b.id),
        );
      return groupSectionBySemanticGroup(syncedMods).map((bucket) => {
        const sections = new Set(bucket.modules.map((m) => derivePresetUiSection(m)));
        const slots = new Set(bucket.modules.map((m) => m.slot));
        const bSectionKey: PresetUiSectionKey =
          sections.size === 1 && slots.size === 1 ? [...sections][0] : 'backendGuidance';
        return `directorView::${bSectionKey}::${bucket.groupName}`;
      });
    }
    if (pipelineView === 'backend') {
      const keys: string[] = [];
      for (const slotKey of ['director', 'options', 'critic'] as const) {
        const slotMods = [...currentPreset.modules]
          .filter((m) => m.slot === slotKey)
          .sort(
            (a, b) =>
              effectiveDraftModuleOrder.indexOf(a.id) -
              effectiveDraftModuleOrder.indexOf(b.id),
          );
        const filteredSlotMods = normalizedQuery
          ? slotMods.filter(
              (m) =>
                m.name.toLowerCase().includes(normalizedQuery) ||
                (m.group || '').toLowerCase().includes(normalizedQuery) ||
                m.content.toLowerCase().includes(normalizedQuery),
            )
          : slotMods;
        for (const bucket of groupSectionBySemanticGroup(filteredSlotMods)) {
          keys.push(`${slotKey}::backendGuidance::${bucket.groupName}`);
        }
      }
      return keys;
    }
    const keys: string[] = [];
    for (const s of SECTION_ORDER) {
      for (const b of groupsBySection.get(s.key) || []) {
        keys.push(`${s.key}::${b.groupName}`);
      }
    }
    return keys;
  }, [currentPreset, pipelineView, normalizedQuery, getDraftModuleSync, effectiveDraftModuleOrder, groupsBySection]);

  const handleExpandCollapseAll = (open: boolean) => {
    setSubGroupOpenMap((prev) => {
      const next = { ...prev };
      for (const key of currentViewCollapsibleGroupKeys) {
        next[key] = open;
      }
      return next;
    });
  };

  const anyGroupCollapsedInAllView = useMemo(() => {
    if (isFocusedFilter) return false;
    return currentViewCollapsibleGroupKeys.some((key) => subGroupOpenMap[key] === false);
  }, [isFocusedFilter, currentViewCollapsibleGroupKeys, subGroupOpenMap]);

  const isCurrentPresetActive = Boolean(hasActiveSave && currentPreset && currentPreset.id === activePresetId);

  const openModuleEditor = async (m: PresetModule) => {
    const resolved = await ensureListDraftsResolved('编辑模块内容');
    if (!resolved.ok) return;
    const sourcePreset = resolved.preset || currentPreset;
    const freshModule = sourcePreset?.modules.find((item) => item.id === m.id);
    if (!freshModule) return;
    if (editingModId !== freshModule.id && modDirty) {
      const confirmed = await confirm({
        title: '放弃模块修改？',
        description: '当前模块有未保存改动，确认放弃并切换编辑另一条模块？',
        confirmText: '放弃并切换',
        tone: 'danger',
      });
      if (!confirmed) return;
    }
    setAddingModule(false);
    setEditingModId(freshModule.id);
    setModDraft(makeModuleDraft(freshModule));
    setModuleBlacklistText(
      freshModule.id === 'native_post_no_motif_loop'
        ? (sourcePreset?.spec?.actionRepeatBlacklist || []).join('\n')
        : '',
    );
  };

  const handleSaveModuleDraft = async () => {
    if (!currentPreset || !editingModule || !modDraft || !modDraft.name.trim()) return;
    if (modDraft.kind === 'radio' && !modDraft.radioGroup.trim()) {
      pushError('预设模块', '单选组名不能为空', new Error('切换到单选组项时请填写所属单选组名'));
      return;
    }
    setSavingMod(true);
    const allowMain = isMainPresetSlot(modDraft.slot);
    const rawRadioGroup = (editingModule.radioGroup || '').trim();
    const draftRadioGroup = modDraft.radioGroup.trim();
    const submittedRadioGroup =
      modDraft.kind === 'radio'
        ? rawRadioGroup && draftRadioGroup === formatRadioGroupLabel(rawRadioGroup)
          ? rawRadioGroup
          : draftRadioGroup
        : '';
    try {
      const { preset: moduleUpdatedPreset } = await api.patchPresetModule(currentPreset.id, editingModule.id, {
        name: modDraft.name.trim(),
        group: modDraft.group.trim() || '自定义模块',
        kind: modDraft.kind,
        radioGroup: submittedRadioGroup,
        enabled: getDraftModuleEnabled(editingModule),
        slot: modDraft.slot,
        syncToDirector: modDraft.syncToDirector && allowMain,
        content: modDraft.content,
      });
      let updatedPreset = moduleUpdatedPreset;
      if (
        editingModule.id === 'native_post_no_motif_loop' &&
        !sameStringArray(motifBlacklistDraft, currentPreset.spec?.actionRepeatBlacklist || [])
      ) {
        const { preset: specUpdatedPreset } = await api.patchPresetSpec(currentPreset.id, {
          actionRepeatBlacklist: motifBlacklistDraft,
        });
        updatedPreset = specUpdatedPreset;
      }
      resetAllDraftsFromPreset(updatedPreset);
      await onPresetsRefresh();
      setEditingModId(null);
      setModDraft(null);
      setModuleBlacklistText('');
      showToast('已保存模块改动');
    } catch (err) {
      pushError('预设模块', '保存模块改动失败', err);
    } finally {
      setSavingMod(false);
    }
  };

  const handleDeleteEditingModule = async () => {
    if (!currentPreset || !editingModule) return;
    if (!(await ensureListDraftsResolved('删除模块')).ok) return;
    const confirmed = await confirm({
      title: '删除预设模块？',
      description: `确认删除模块「${editingModule.name}」？此操作不可撤销。`,
      confirmText: '确认删除',
      tone: 'danger',
    });
    if (!confirmed) return;
    try {
      const { preset: updatedPreset } = await api.deletePresetModule(currentPreset.id, editingModule.id);
      resetAllDraftsFromPreset(updatedPreset);
      await onPresetsRefresh();
      setEditingModId(null);
      setModDraft(null);
      setModuleBlacklistText('');
      showToast('已删除模块');
    } catch (err) {
      pushError('预设模块', '删除模块失败', err);
    }
  };

  const renderBucketList = (
    sectionKey: PresetUiSectionKey,
    buckets: SemanticGroupBucket[],
    defaultAddSlot: PresetSlot,
    emptySlotLabel?: string,
    opts?: {
      keyScope?: string;
      slotFilter?: PresetSlot;
      resolveBucketScope?: (
        bucket: SemanticGroupBucket,
      ) => { sectionKey: PresetUiSectionKey; slotFilter?: PresetSlot; dragEnabled: boolean } | null;
    },
  ) => {
    if (!currentPreset) return null;
    if (buckets.length === 0) {
      return (
        <div
          className="df-preset-group-card flex flex-wrap items-center justify-between gap-2 px-4 py-4 text-[11.5px]"
          style={{ color: 'var(--text-muted)' }}
        >
          <span>
            {emptySlotLabel
              ? `此位置（${emptySlotLabel}）当前暂无模块，可根据需要在此补充写作规则。`
              : '此位置当前暂无模块，可根据需要在此补充写作规则。'}
          </span>
          <button
            type="button"
            onClick={() => void openAddModuleDrawer(defaultAddSlot)}
            className="df-btn h-7 gap-1 px-2.5 text-[11px]"
          >
            <Plus className="h-3 w-3" />
            <span>添加到此位置</span>
          </button>
        </div>
      );
    }

    const bucketScopes = buckets.map((bucket) => {
      const resolvedScope = opts?.resolveBucketScope ? opts.resolveBucketScope(bucket) : null;
      return {
        sectionKey: resolvedScope ? resolvedScope.sectionKey : sectionKey,
        slotFilter: resolvedScope ? resolvedScope.slotFilter : opts?.slotFilter,
        dragEnabled: opts?.resolveBucketScope ? Boolean(resolvedScope?.dragEnabled) : true,
      };
    });
    const scopeGroupCount = new Map<string, number>();
    for (const sc of bucketScopes) {
      if (!sc.dragEnabled) continue;
      const scopeKey = `${sc.sectionKey}::${sc.slotFilter || ''}`;
      scopeGroupCount.set(scopeKey, (scopeGroupCount.get(scopeKey) ?? 0) + 1);
    }

    return (
      <div className="space-y-3">
        {buckets.map((bucket, bucketIndex) => {
          const { sectionKey: bucketSectionKey, slotFilter: bucketSlotFilter, dragEnabled } =
            bucketScopes[bucketIndex];
          const sameScopeCount =
            scopeGroupCount.get(`${bucketSectionKey}::${bucketSlotFilter || ''}`) ?? 0;
          const open = isGroupOpen(
            bucketSectionKey,
            bucket.groupName,
            bucketIndex,
            bucket.modules,
            opts?.keyScope,
          );
          const subEnabled = bucket.modules.filter((m) => getDraftModuleEnabled(m)).length;
          const hasDirector = bucket.modules.some((m) => getDraftModuleSync(m));
          const activeSummary = !open ? buildGroupActiveSummary(bucket, getDraftModuleEnabled) : '';
          const dotColor = deriveBucketDotColor(bucketSectionKey, bucket.modules, defaultAddSlot);
          const displayTitle = formatGroupDisplayTitle(bucket, defaultAddSlot);
          const canReorderGroups = !isFocusedFilter && dragEnabled && sameScopeCount > 1;
          const canReorderUnits = !isFocusedFilter && bucket.items.length > 1 && dragEnabled;

          const groupCardItem: GroupCardItem = {
            sectionKey: bucketSectionKey,
            slotFilter: bucketSlotFilter,
            groupName: bucket.groupName,
            label: displayTitle,
          };
          const groupHandleProps = groupDragReorder.getHandleProps(groupCardItem);

          return (
            <div
              key={`${bucketSectionKey}__${bucket.groupName}__${bucketIndex}`}
              {...(canReorderGroups ? groupDragReorder.getRowProps(groupCardItem) : {})}
              className="df-preset-group-card df-drag-row"
              data-preset-subgroup={bucket.groupName}
            >
              <div className="flex items-center justify-between gap-1.5 pr-2">
                {canReorderGroups && (
                  <button
                    type="button"
                    data-testid="preset-group-drag-handle"
                    {...groupHandleProps}
                    onClick={(event) => event.stopPropagation()}
                    className="df-btn-ghost ml-2 h-6 w-6 shrink-0 cursor-grab p-0 active:cursor-grabbing"
                    style={{ color: 'var(--text-muted)', touchAction: 'none' }}
                    title="拖拽调整分组顺序（Alt+↑/↓ 微调）"
                  >
                    <span aria-hidden="true">≡</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() =>
                    toggleGroupOpen(bucketSectionKey, bucket.groupName, open, opts?.keyScope)
                  }
                  aria-expanded={open}
                  className={`df-preset-group-header flex-1 ${canReorderGroups ? 'pl-1' : ''}`}
                >
                  <div className="flex min-w-0 flex-1 items-center gap-x-2">
                    {open ? (
                      <ChevronDown className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--text-muted)' }} />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--text-muted)' }} />
                    )}
                    <span className="df-preset-stage-dot shrink-0" style={{ background: dotColor }} />
                    <span className="truncate text-[13px] font-semibold" style={{ color: 'var(--text-main)' }}>
                      {displayTitle}
                    </span>
                    {hasDirector && (
                      <span className="hidden shrink-0 text-[10.5px] sm:inline" style={{ color: 'var(--accent-secondary)' }}>
                        · 含同步导演
                      </span>
                    )}
                    {!open && activeSummary && (
                      <span className="hidden min-w-0 flex-1 truncate text-[11px] font-normal md:inline" style={{ color: 'var(--text-muted)' }}>
                        — {activeSummary}
                      </span>
                    )}
                  </div>
                  <span className="df-tabular shrink-0 font-mono text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    {subEnabled}/{bucket.modules.length}
                  </span>
                </button>
                <div className="flex shrink-0 items-center gap-0.5">
                  <button
                    type="button"
                    onClick={() => void openAddModuleDrawer(defaultAddSlot, { group: bucket.groupName })}
                    className="df-btn-ghost h-7 shrink-0 gap-1 px-2 text-[11px]"
                    style={{ color: 'var(--accent-primary)' }}
                    title="在此分组新增模块"
                    aria-label={`在「${displayTitle}」新增模块`}
                  >
                    <Plus className="h-3 w-3" />
                    <span className="hidden sm:inline">添加</span>
                  </button>
                </div>
              </div>

              {open && (
                <div className="df-preset-group-body">
                  {bucket.items.map((entry) => {
                    if (entry.kind === 'radio_group') {
                      const activeRadio = entry.modules.find((m) => getDraftModuleEnabled(m)) || null;
                      const defaultEditTarget = activeRadio || entry.modules[0];
                      const radioUnitKey = `rg::${entry.group}`;
                      const radioUnit: GroupUnitItem = {
                        key: radioUnitKey,
                        sectionKey: bucketSectionKey,
                        slotFilter: bucketSlotFilter,
                        groupName: bucket.groupName,
                        label: formatRadioGroupLabel(entry.group),
                      };
                      const radioHandleProps = dragReorder.getHandleProps(radioUnit);

                      return (
                        <div
                          key={`rg_${entry.group}`}
                          {...dragReorder.getRowProps(radioUnit)}
                          className="df-drag-row border-t first:border-t-0"
                          style={{ borderColor: 'var(--border-subtle)' }}
                        >
                          <div className="df-preset-radio-row" data-radio-group={entry.group}>
                            {canReorderUnits && (
                              <button
                                type="button"
                                {...radioHandleProps}
                                onDragStart={(event) => {
                                  event.stopPropagation();
                                  radioHandleProps.onDragStart(event);
                                }}
                                className="df-btn-ghost inline-flex h-6 w-6 shrink-0 cursor-grab p-0 active:cursor-grabbing"
                                style={{ color: 'var(--text-muted)', touchAction: 'none' }}
                                title="拖拽排序（≡，Alt+↑/↓ 微调）"
                              >
                                <span aria-hidden="true">≡</span>
                              </button>
                            )}
                            <span className="w-[84px] shrink-0 text-xs font-medium sm:w-[92px]" style={{ color: 'var(--text-secondary)' }}>
                              {formatRadioGroupLabel(entry.group)}
                            </span>
                            <DfSelect
                              value={activeRadio?.id || ''}
                              onChange={(val) => void handleRadioGroupChange(entry.modules, val)}
                              size="sm"
                              className="min-w-0 flex-1"
                              minMenuWidth={260}
                              options={[
                                { value: '', label: '未指定（交由作品决定）' },
                                ...entry.modules.map((module) => ({
                                  value: module.id,
                                  label: formatRadioOptionLabel(module.name, entry.group).primary,
                                })),
                              ]}
                            />
                            {activeRadio && (
                              <span className="df-tabular hidden shrink-0 font-mono text-[10.5px] sm:inline" style={{ color: 'var(--text-muted)' }}>
                                ~{formatTokens(estimateTokens(activeRadio.content))} 字
                              </span>
                            )}
                            {defaultEditTarget && (
                              <button
                                type="button"
                                onClick={() => openModuleEditor(defaultEditTarget)}
                                className="df-btn-ghost h-7 w-7 shrink-0 p-0"
                                style={{ color: 'var(--text-muted)' }}
                                title={`编辑「${formatRadioGroupLabel(entry.group)}」文案`}
                                aria-label={`编辑「${formatRadioGroupLabel(entry.group)}」文案`}
                              >
                                <Pencil className="h-3 w-3" />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    }

                    const m = entry.module;
                    const modUnitKey = `mod::${m.id}`;
                    const modUnit: GroupUnitItem = {
                      key: modUnitKey,
                      sectionKey: bucketSectionKey,
                      slotFilter: bucketSlotFilter,
                      groupName: bucket.groupName,
                      label: m.name,
                    };
                    const modHandleProps = dragReorder.getHandleProps(modUnit);
                    const isEditingThis = editingModId === m.id;
                    const supportsSync = isMainPresetSlot(m.slot);
                    const draftEnabled = getDraftModuleEnabled(m);
                    const draftSync = getDraftModuleSync(m);
                    return (
                      <div
                        key={m.id}
                        {...dragReorder.getRowProps(modUnit)}
                        className="df-preset-toggle-row flex-wrap sm:flex-nowrap"
                        data-editing={isEditingThis ? 'true' : 'false'}
                        data-preset-module={m.id}
                      >
                        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-2">
                          {canReorderUnits ? (
                            <button
                              type="button"
                              {...modHandleProps}
                              onDragStart={(event) => {
                                event.stopPropagation();
                                modHandleProps.onDragStart(event);
                              }}
                              className="df-btn-ghost inline-flex h-6 w-6 shrink-0 cursor-grab p-0 active:cursor-grabbing"
                              style={{ color: 'var(--text-muted)', touchAction: 'none' }}
                              title="拖拽排序（≡，Alt+↑/↓ 微调）"
                            >
                              <span aria-hidden="true">≡</span>
                            </button>
                          ) : (
                            <span className="h-6 w-6 shrink-0" aria-hidden="true" />
                          )}
                          <DfSwitch
                            checked={draftEnabled}
                            ariaLabel={`启用模块 ${m.name}`}
                            onChange={(checked) =>
                              setDraftModuleStates((prev) => {
                                const base = prev[m.id] ?? {
                                  enabled: m.enabled,
                                  syncToDirector: m.syncToDirector === true,
                                };
                                return { ...prev, [m.id]: { ...base, enabled: checked } };
                              })
                            }
                          />
                          <button
                            type="button"
                            onClick={() => openModuleEditor(m)}
                            className="flex min-w-0 max-w-full flex-1 items-center gap-2 text-left"
                            style={{ opacity: draftEnabled || isEditingThis ? 1 : 0.56 }}
                          >
                            <span className="block max-w-full truncate whitespace-nowrap text-[12.5px] font-medium" style={{ color: 'var(--text-main)' }} title={m.name}>
                              {m.name}
                            </span>
                          </button>
                        </div>

                        <div className="flex shrink-0 items-center gap-1">
                          {supportsSync && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setDraftModuleStates((prev) => {
                                  const base = prev[m.id] ?? {
                                    enabled: m.enabled,
                                    syncToDirector: m.syncToDirector === true,
                                  };
                                  return {
                                    ...prev,
                                    [m.id]: { ...base, syncToDirector: !draftSync },
                                  };
                                });
                              }}
                              className="hidden shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium transition-colors sm:inline-flex"
                              style={{
                                background: draftSync ? 'var(--accent-secondary-soft)' : 'transparent',
                                color: draftSync ? 'var(--accent-secondary)' : 'var(--text-muted)',
                                opacity: draftSync ? 1 : 0.55,
                              }}
                              title="开启后，剧情导演在策划分镜时也会参考这条规则"
                            >
                              同步导演
                            </button>
                          )}
                          <span className="df-tabular mr-1 hidden font-mono text-[10.5px] sm:inline" style={{ color: 'var(--text-muted)' }}>
                            ~{formatTokens(estimateTokens(m.content))}
                          </span>
                          <button
                            type="button"
                            onClick={() => openModuleEditor(m)}
                            className="df-btn-ghost h-7 w-7 p-0"
                            style={{ color: isEditingThis ? 'var(--accent-primary)' : 'var(--text-muted)' }}
                            title={`编辑 ${m.name}`}
                            aria-label={`编辑 ${m.name}`}
                          >
                            <Pencil className="h-3 w-3" />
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
    );
  };

  const renderStageSection = (sectionDef: (typeof SECTION_ORDER)[number], buckets: SemanticGroupBucket[]) => (
    <section key={sectionDef.key} className="df-preset-stage" data-preset-section={sectionDef.key}>
      {renderBucketList(sectionDef.key, buckets, sectionDef.defaultSlot, sectionDef.title)}
    </section>
  );

  const currentUsage = currentPreset ? presetUsage[currentPreset.id] : undefined;
  const currentOwnerTitle = currentPreset?.ownerWorldPackId
    ? workTitleById.get(currentPreset.ownerWorldPackId) || currentPreset.ownerWorldPackId
    : undefined;
  const isCurrentDefaultGeneral = Boolean(
    currentPreset && !currentPreset.ownerWorldPackId && currentPreset.id === effectiveDefaultGeneralId,
  );
  const isDeleteProtected = Boolean(
    currentPreset &&
      !currentPreset.ownerWorldPackId &&
      (currentPreset.id === effectiveDefaultGeneralId || generalPresets.length <= 1),
  );
  const isExclusiveForOtherWork = Boolean(
    currentPreset?.ownerWorldPackId &&
      activeWorldPackId &&
      currentPreset.ownerWorldPackId !== activeWorldPackId,
  );

  const presetScopeTabsNode = (
    <div
      data-testid="preset-scope-tabs"
      className={`df-segmented shrink-0 text-[11px] ${isMobile ? 'grid w-full grid-cols-2' : ''}`}
      role="tablist"
      aria-label="预设分类"
    >
      {(
        [
          ['general', `通用预设 (${generalPresets.length})`],
          ['exclusive', `作品专属 (${exclusivePresets.length})`],
        ] as const
      ).map(([scopeKey, label]) => (
        <button
          key={scopeKey}
          type="button"
          role="tab"
          aria-selected={presetScope === scopeKey}
          data-active={presetScope === scopeKey ? 'true' : 'false'}
          data-testid={`preset-scope-tab-${scopeKey}`}
          onClick={() => void handleSwitchScope(scopeKey)}
          className="df-segmented-item h-7 whitespace-nowrap px-2.5 font-medium"
          style={{
            color: presetScope === scopeKey ? 'var(--accent-primary)' : 'var(--text-muted)',
          }}
        >
          {label}
        </button>
      ))}
    </div>
  );

  const presetSelectorNode = currentPreset ? (
    <div className="relative flex min-w-0 flex-1 items-center gap-2 sm:max-w-[340px]">
      <DfSelect
        value={currentPreset.id}
        onChange={handleSwitchPreset}
        variant="subtle"
        size="sm"
        prefixIcon={<Sliders className="h-3.5 w-3.5" style={{ color: 'var(--accent-primary)' }} />}
        className="min-w-0 flex-1 font-medium"
        minMenuWidth={280}
        options={scopedPresets.map((p) => {
          if (presetScope === 'exclusive') {
            const ownerTitle = p.ownerWorldPackId ? workTitleById.get(p.ownerWorldPackId) || p.name : p.name;
            return {
              value: p.id,
              label: ownerTitle,
              badge: '专属',
              description: `专属于「${ownerTitle}」 · 名称跟随作品标题${hasActiveSave && p.id === activePresetId ? ' · 当前存档生效中' : ''}`,
            };
          }
          const isDefault = p.id === effectiveDefaultGeneralId;
          return {
            value: p.id,
            label: p.name,
            badge: isDefault ? '默认' : `${p.modules.filter((m) => m.enabled).length}/${p.modules.length}`,
            description: isDefault
              ? `默认通用预设 · 新建无专属作品自动使用${hasActiveSave && p.id === activePresetId ? ' · 当前存档生效中' : ''}`
              : hasActiveSave && p.id === activePresetId
                ? '当前存档生效中'
                : undefined,
          };
        })}
      />
      {hasAnyDirtyDraft && (
        <span
          className="pointer-events-none absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full ring-2 ring-[var(--bg-panel)]"
          style={{ background: 'var(--log-warn)' }}
          title="当前预设存在未保存改动"
        />
      )}
    </div>
  ) : null;

  const presetApplyNode = currentPreset ? (
    !hasActiveSave ? (
      <button
        type="button"
        disabled
        data-testid="preset-apply-disabled"
        className="df-btn h-8 shrink-0 px-2.5 text-xs opacity-50"
        title="暂无活动存档，请先在书架或聊天页加载一个存档后再应用预设"
      >
        <span>{isMobile ? '无存档' : '无活动存档'}</span>
      </button>
    ) : isCurrentPresetActive ? (
      <span
        data-testid="preset-active-badge"
        className="df-pill h-7 shrink-0 px-2.5 text-[11px] font-medium"
        style={{ background: 'var(--accent-secondary-soft)', color: 'var(--accent-secondary)' }}
        title={activeSaveTitle ? `生效于存档：${activeSaveTitle}` : '当前存档生效中'}
      >
        {isMobile ? '生效中' : '当前存档生效中'}
      </span>
    ) : isExclusiveForOtherWork ? (
      <button
        type="button"
        disabled
        data-testid="preset-apply-wrong-work"
        className="df-btn h-8 shrink-0 px-2.5 text-xs opacity-50"
        title={`此预设专属于「${currentOwnerTitle}」，不可应用于当前存档作品`}
      >
        <span>{isMobile ? '他作专属' : '其他作品专属'}</span>
      </button>
    ) : (
      <button
        type="button"
        disabled={applyingPreset}
        data-testid="preset-apply-btn"
        onClick={async () => {
          if (!(await ensureListDraftsResolved('应用预设')).ok) return;
          setApplyingPreset(true);
          try {
            const ok = await onSelectSavePreset(currentPreset.id);
            if (ok) showToast(`当前存档已切换至「${currentPreset.name}」`);
          } finally {
            setApplyingPreset(false);
          }
        }}
        className="df-btn-primary h-8 shrink-0 px-2.5 text-xs sm:px-3"
      >
        <Sparkles className="h-3.5 w-3.5" />
        <span>{applyingPreset ? '应用中…' : isMobile ? '应用' : '应用到当前存档'}</span>
      </button>
    )
  ) : null;

  const presetPreviewButtonNode = currentPreset ? (
    <button
      type="button"
      onClick={() => setPreviewOpen((v) => !v)}
      data-testid="preset-preview-btn"
      className={`df-btn h-8 text-xs ${isMobile ? 'w-8 shrink-0 p-0' : 'px-2.5'}`}
      style={
        previewOpen
          ? { background: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' }
          : undefined
      }
      title="查看实际发给 AI 的完整提示词内容"
      aria-label="预览提示词"
    >
      <Eye className="h-3.5 w-3.5" />
      <span className="hidden sm:inline">预览提示词</span>
    </button>
  ) : null;

  const presetMoreMenuNode = (
    <>
      <input ref={fileInputRef} type="file" accept=".json" className="hidden" onChange={handleImportNativeJson} />
      <div className="relative shrink-0">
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
              className="df-popover df-popover-in absolute right-0 top-full z-40 mt-1.5 w-56 space-y-0.5 p-1.5 text-xs"
            >
              {presetScope === 'general' ? (
                <>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      void openPresetPrompt('create_general');
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-[var(--bg-hover)]"
                    style={{ color: 'var(--text-main)' }}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>新建通用预设</span>
                  </button>
                  {currentPreset && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        void openPresetPrompt('clone_general');
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-[var(--bg-hover)]"
                      style={{ color: 'var(--text-main)' }}
                    >
                      <Copy className="h-3.5 w-3.5" />
                      <span>复制为新通用预设</span>
                    </button>
                  )}
                  {currentPreset && (
                    <button
                      type="button"
                      role="menuitem"
                      data-testid="preset-rename-btn"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        void openPresetPrompt('rename_general');
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-[var(--bg-hover)]"
                      style={{ color: 'var(--text-main)' }}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                      <span>重命名通用预设</span>
                    </button>
                  )}
                  {currentPreset && (
                    <button
                      type="button"
                      role="menuitem"
                      data-testid="preset-set-default-btn"
                      disabled={isCurrentDefaultGeneral || settingDefaultPreset}
                      onClick={() => {
                        setMoreMenuOpen(false);
                        void handleSetDefaultGeneral();
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-45"
                      style={{ color: isCurrentDefaultGeneral ? 'var(--text-muted)' : 'var(--accent-primary)' }}
                    >
                      <Star className="h-3.5 w-3.5" />
                      <span>
                        {isCurrentDefaultGeneral
                          ? '已是默认通用预设'
                          : settingDefaultPreset
                            ? '设置中…'
                            : '设为默认通用预设'}
                      </span>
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
                    <span>{importing ? '导入中…' : '导入通用预设 (JSON)'}</span>
                  </button>
                  {currentPreset && (
                    <button
                      type="button"
                      role="menuitem"
                      disabled={syncingBuiltinModules}
                      data-testid="preset-sync-builtin-btn"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        void handleSyncBuiltinModules();
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-40"
                      style={{ color: 'var(--text-main)' }}
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      <span>{syncingBuiltinModules ? '补齐中…' : '补齐官方新增模块'}</span>
                    </button>
                  )}
                  {currentPreset && (
                    <>
                      <div className="my-1 h-px" style={{ background: 'var(--border-subtle)' }} />
                      <button
                        type="button"
                        role="menuitem"
                        disabled={isDeleteProtected}
                        data-testid="preset-delete-btn"
                        title={
                          isDeleteProtected
                            ? '不能删除当前默认通用预设，请先将其他通用预设设为默认'
                            : '删除当前通用预设'
                        }
                        onClick={() => {
                          if (isDeleteProtected) return;
                          setMoreMenuOpen(false);
                          void handleDeletePreset();
                        }}
                        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-[var(--accent-danger-soft)] disabled:cursor-not-allowed disabled:opacity-40"
                        style={{ color: 'var(--accent-danger)' }}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>删除当前通用预设</span>
                      </button>
                    </>
                  )}
                </>
              ) : (
                <>
                  {currentPreset && (
                    <button
                      type="button"
                      role="menuitem"
                      data-testid="preset-clone-to-general-btn"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        void openPresetPrompt('clone_exclusive_to_general');
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-[var(--bg-hover)]"
                      style={{ color: 'var(--accent-primary)' }}
                    >
                      <Copy className="h-3.5 w-3.5" />
                      <span>复制为通用预设</span>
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
                  {currentPreset && (
                    <button
                      type="button"
                      role="menuitem"
                      disabled={syncingBuiltinModules}
                      data-testid="preset-sync-builtin-btn"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        void handleSyncBuiltinModules();
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-40"
                      style={{ color: 'var(--text-main)' }}
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      <span>{syncingBuiltinModules ? '补齐中…' : '补齐官方新增模块'}</span>
                    </button>
                  )}
                  {currentPreset && (
                    <>
                      <div className="my-1 h-px" style={{ background: 'var(--border-subtle)' }} />
                      <button
                        type="button"
                        role="menuitem"
                        data-testid="preset-delete-btn"
                        onClick={() => {
                          setMoreMenuOpen(false);
                          void handleDeletePreset();
                        }}
                        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-[var(--accent-danger-soft)]"
                        style={{ color: 'var(--accent-danger)' }}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>删除本作品专属预设</span>
                      </button>
                    </>
                  )}
                </>
              )}
            </div>
          </>
        )}
      </div>
    </>
  );

  const pipelineSwitcherBar = (
    <div
      className={
        isMobile
          ? 'w-full'
          : 'flex flex-wrap items-center justify-between gap-2 border-b px-5 py-2'
      }
      style={!isMobile ? { background: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' } : undefined}
    >
      <div
        className={`df-segmented text-[11px] ${isMobile ? 'grid w-full grid-cols-3' : ''}`}
        role="tablist"
        aria-label="上下文流水线视角"
      >
        {(
          [
            ['writer', '正文主笔'],
            ['director', '剧情导演'],
            ['backend', '导演与后台'],
          ] as const
        ).map(([viewKey, label]) => (
          <button
            key={viewKey}
            type="button"
            role="tab"
            aria-selected={pipelineView === viewKey}
            data-active={pipelineView === viewKey ? 'true' : 'false'}
            onClick={() => setPipelineView(viewKey)}
            className="df-segmented-item h-7 px-2 font-medium sm:px-2.5"
            style={{
              color: pipelineView === viewKey ? 'var(--accent-primary)' : 'var(--text-muted)',
            }}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2 text-[11px]">
        {!isMobile && worldpacks.length > 0 && (
          <div className="flex items-center gap-1.5">
            <span style={{ color: 'var(--text-muted)' }}>透视作品：</span>
            <DfSelect
              value={selectedWpId}
              onChange={setSelectedWpId}
              options={worldpacks.map((w) => ({
                value: w.id,
                label: w.title,
                badge: `${w.entityCount}词条`,
              }))}
              placeholder="选择透视作品"
              size="sm"
              className="w-[190px]"
            />
          </div>
        )}
        {onOpenContextOverview && currentPreset && (
          <button
            type="button"
            onClick={() => onOpenContextOverview(selectedWpId || undefined, currentPreset.id)}
            className="df-btn-ghost hidden h-7 gap-1 px-2 text-[11px] sm:inline-flex"
            style={{ color: 'var(--accent-primary)' }}
          >
            <ExternalLink className="h-3 w-3" />
            <span>上下文总览</span>
          </button>
        )}
        {currentPreset && (
          <div className="hidden items-center gap-2 text-[11px] xl:flex" style={{ color: 'var(--text-muted)' }}>
            <span>
              启用 <strong className="df-tabular font-mono font-medium" style={{ color: 'var(--text-secondary)' }}>{presetOverview.enabledModules}/{presetOverview.totalModules}</strong>
            </span>
            <span className="opacity-35">·</span>
            <span className="df-tabular font-mono">~{formatTokens(presetOverview.totalTokens)} 字</span>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <main className="df-canvas relative flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* 行 1：统一工坊页头 */}
      {isMobile ? (
        <div
          className="df-glass shrink-0 space-y-2 border-b px-3 py-2"
          style={{ borderColor: 'var(--border-subtle)', display: mobileSubViewActive ? 'none' : undefined }}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0 flex-1 overflow-x-auto">{headerLeading}</div>
            <div className="flex shrink-0 items-center gap-1">
              {presetMoreMenuNode}
              {headerTrailing}
            </div>
          </div>
          {presetScopeTabsNode}
          {currentPreset && (
            <div className="flex items-center gap-1.5">
              {presetSelectorNode}
              {presetApplyNode}
              {presetPreviewButtonNode}
            </div>
          )}
        </div>
      ) : (
        <div
          className="df-glass flex shrink-0 items-center justify-between gap-2 border-b px-4 py-2"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex min-w-0 flex-1 items-center gap-2">
            {headerLeading}
            {presetScopeTabsNode}
            {presetSelectorNode}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {headerTrailing}
            {presetApplyNode}
            {presetPreviewButtonNode}
            {presetMoreMenuNode}
          </div>
        </div>
      )}

      {presetScope === 'exclusive' && !currentPreset && (
        <div
          data-testid="exclusive-presets-empty"
          className="flex min-h-0 flex-1 items-center justify-center p-6"
        >
          <div className="df-card w-full max-w-md space-y-4 p-6 text-center">
            <div className="space-y-1.5">
              <div className="text-sm font-semibold" style={{ color: 'var(--text-main)' }}>
                尚无作品专属预设
              </div>
              <p className="text-xs leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                未建立专属预设的作品将自动使用默认通用预设。需要为某部作品独立定制文风与状态栏时，可直接在此创建（名称固定跟随作品标题）。
              </p>
            </div>
            {worldpacksWithoutExclusive.length > 0 ? (
              <div className="space-y-3 text-left">
                <DfSelect
                  value={emptyExclusiveWpId}
                  onChange={setEmptyExclusiveWpId}
                  options={worldpacksWithoutExclusive.map((w) => ({
                    value: w.id,
                    label: w.title,
                    badge: `${w.entityCount}词条`,
                  }))}
                  placeholder="选择目标作品"
                  size="sm"
                  className="w-full"
                />
                <button
                  type="button"
                  disabled={!emptyExclusiveWpId || creatingExclusiveForEmpty}
                  onClick={() => void handleCreateExclusiveFromEmpty()}
                  className="df-btn-primary h-9 w-full text-xs"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>{creatingExclusiveForEmpty ? '创建中…' : '为该作品创建专属预设'}</span>
                </button>
              </div>
            ) : (
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                当前没有可创建的本地作品，请先在书架创建或导入作品。
              </p>
            )}
          </div>
        </div>
      )}

      {currentPreset && (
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

          {!isMobile && pipelineSwitcherBar}

          <div
            ref={presetScrollRef}
            className="min-h-0 flex-1 overflow-y-auto px-3 py-3 sm:px-6 sm:py-5"
          >
            <div className="mx-auto max-w-[880px] space-y-3.5 text-xs sm:space-y-4">
              {isMobile && pipelineSwitcherBar}

              {/* 通用 / 专属预设说明横幅 */}
              {currentPreset.ownerWorldPackId ? (
                <div
                  data-testid="exclusive-preset-banner"
                  className="flex items-start gap-2 rounded-xl border px-3.5 py-2.5 text-[11.5px]"
                  style={{
                    background: 'var(--accent-secondary-soft)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-secondary)',
                  }}
                >
                  <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" style={{ color: 'var(--accent-secondary)' }} />
                  <div className="min-w-0 flex-1 leading-relaxed">
                    <span className="font-medium" style={{ color: 'var(--text-main)' }}>
                      作品专属预设：
                    </span>
                    专属于「<strong>{currentOwnerTitle}</strong>」，名称固定跟随作品标题（不可改名）。如需复用给其他作品，可在右上角菜单选择「复制为通用预设」。
                  </div>
                </div>
              ) : (isCurrentDefaultGeneral ||
                  (currentUsage && (currentUsage.worldPackIds.length > 0 || currentUsage.saveCount > 0))) && (
                  <div
                    data-testid="shared-preset-impact-banner"
                    className="flex items-start gap-2 rounded-xl border px-3.5 py-2.5 text-[11.5px]"
                    style={{
                      background: 'var(--accent-secondary-soft)',
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--text-secondary)',
                    }}
                  >
                    <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" style={{ color: 'var(--accent-secondary)' }} />
                    <div className="min-w-0 flex-1 leading-relaxed">
                      <span className="font-medium" style={{ color: 'var(--text-main)' }}>
                        {isCurrentDefaultGeneral ? '默认通用预设：' : '通用预设影响范围：'}
                      </span>
                      {isCurrentDefaultGeneral
                        ? `所有未建立专属预设的作品将自动使用此预设${currentUsage?.worldPackIds.length ? `（当前涉及 ${currentUsage.worldPackIds.length} 部作品）` : ''}。`
                        : ''}
                      当前被 <strong>{currentUsage?.saveCount || 0}</strong> 条存档使用中。修改保存后将作用于上述后续回合；如需仅为某部作品独立微调，可在「作品档案 → 作品预设」创建该作品专属预设。
                    </div>
                  </div>
                )}

              {/* 单一真源：单回篇幅与叙事规格卡片（仅正文主笔视角） */}
              {pipelineView === 'writer' && (
              <section
                className="df-card space-y-3 p-4"
                data-testid="preset-spec-bar"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold" style={{ color: 'var(--text-main)' }}>
                      单回篇幅与叙事规格（唯一生效来源）
                    </div>
                    <p className="mt-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      统一控制正文主笔与成文质检的字数区间与叙事形态，不再由作品配置重复覆盖
                    </p>
                  </div>
                  {specDirty && (
                    <span
                      className="df-pill h-5 px-2 text-[10px] font-medium"
                      style={{ background: 'rgba(245, 158, 11, 0.14)', color: 'var(--log-warn)' }}
                    >
                      未保存
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="block text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                        单回目标字数范围
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          if (lengthModule) void openModuleEditor(lengthModule);
                          else void handleRepairLengthMacro();
                        }}
                        className="df-btn-ghost h-6 w-6 shrink-0 p-0"
                        style={{ color: 'var(--text-muted)' }}
                        title="查看/编辑篇幅提示词"
                        aria-label="编辑篇幅提示词"
                      >
                        <Pencil className="h-3 w-3" />
                      </button>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="number"
                        min={50}
                        max={50000}
                        step={100}
                        data-testid="preset-min-chars"
                        aria-label="目标最小字数"
                        value={minCharsText}
                        onChange={(e) => setMinCharsText(e.target.value)}
                        className="df-input df-tabular h-8 w-[92px] px-2 text-center font-mono text-xs"
                      />
                      <span className="text-xs" style={{ color: 'var(--text-muted)' }}>–</span>
                      <input
                        type="number"
                        min={50}
                        max={100000}
                        step={100}
                        data-testid="preset-max-chars"
                        aria-label="目标上限字数"
                        value={maxCharsText}
                        onChange={(e) => setMaxCharsText(e.target.value)}
                        placeholder="不封顶"
                        className="df-input df-tabular h-8 w-[92px] px-2 text-center font-mono text-xs"
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="block text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                        叙事模式
                      </span>
                      <button
                        type="button"
                        onClick={() => setCadencePromptsOpen((value) => !value)}
                        className="df-btn-ghost h-6 w-6 shrink-0 p-0"
                        style={{ color: cadencePromptsOpen ? 'var(--accent-primary)' : 'var(--text-muted)' }}
                        title="查看与编辑形态提示词"
                        aria-label="查看与编辑形态提示词"
                        aria-expanded={cadencePromptsOpen}
                      >
                        <Pencil className="h-3 w-3" />
                      </button>
                    </div>
                    <div className="df-segmented grid w-full grid-cols-3 text-[11px]" role="radiogroup" aria-label="叙事模式">
                      {(
                        [
                          ['auto', '自动判断'],
                          ['novel', '小说叙事'],
                          ['dialogue', '对话节奏'],
                        ] as const
                      ).map(([mode, label]) => (
                        <button
                          key={mode}
                          type="button"
                          role="radio"
                          aria-checked={cadenceDraft === mode}
                          data-active={cadenceDraft === mode ? 'true' : 'false'}
                          onClick={() => setCadenceDraft(mode)}
                          className="df-segmented-item h-7 px-2 font-medium"
                          style={{
                            color: cadenceDraft === mode ? 'var(--accent-primary)' : 'var(--text-muted)',
                          }}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    <div
                      data-testid="preset-cadence-decision"
                      className="space-y-1 rounded-lg border px-2.5 py-2 text-[10.5px] leading-relaxed"
                      style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-page)' }}
                    >
                      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5" style={{ color: 'var(--text-secondary)' }}>
                        <span className="font-medium">当前生效：</span>
                        <span style={{ color: 'var(--accent-primary)' }}>
                          {cadenceDecisionDraft.effectiveCadence === 'novel' ? '小说叙事' : '对话节奏'}
                        </span>
                        <span style={{ color: 'var(--text-muted)' }}>
                          （{cadenceDecisionDraft.source === 'manual' ? '手动指定' : '自动判断'}）
                        </span>
                      </div>
                      <div style={{ color: 'var(--text-secondary)' }}>
                        <span className="font-medium">判断依据：</span>
                        <span>{cadenceDecisionDraft.reason}</span>
                      </div>
                      <div style={{ color: 'var(--text-muted)' }}>{cadenceDecisionDraft.directorSummary}</div>
                    </div>
                    <div
                      className="flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      <div className="min-w-0">
                        <div className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                          向正文主笔附加形态提示词
                        </div>
                        <div className="mt-0.5 text-[10px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                          {injectCadencePromptDraft === undefined
                            ? `未手动覆盖：跟随叙事模式自动判断（当前${cadenceDecisionDraft.injectPrompt ? '注入' : '不注入'}）`
                            : injectCadencePromptDraft
                              ? '已显式开启：始终向正文主笔注入当前有效形态提示词'
                              : '已显式关闭：永不注入形态提示词'}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setInjectCadencePromptDraft(undefined)}
                          disabled={injectCadencePromptDraft === undefined}
                          className="df-btn h-6 px-2 text-[10.5px] disabled:opacity-45"
                          style={
                            injectCadencePromptDraft === undefined
                              ? { background: 'var(--accent-secondary-soft)', color: 'var(--accent-secondary)' }
                              : undefined
                          }
                          title="不手动覆盖，跟随叙事模式自动判断是否注入"
                        >
                          自动判断
                        </button>
                        <DfSwitch
                          checked={cadenceDecisionDraft.injectPrompt}
                          onChange={(checked) => setInjectCadencePromptDraft(checked)}
                          ariaLabel="向正文主笔附加形态提示词"
                        />
                      </div>
                    </div>
                  </div>
                </div>

                {cadencePromptsOpen && (
                  <div
                    className="space-y-2.5 rounded-xl border px-3 py-2.5"
                    style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-page)' }}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                        叙事模式提示词（已预填当前有效文案，修改会并入当前预设草稿）
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            setCadencePromptsDraft({
                              novel: DEFAULT_CADENCE_PROMPTS.novel,
                              dialogue: DEFAULT_CADENCE_PROMPTS.dialogue,
                            })
                          }
                          className="df-btn-ghost h-6 px-2 text-[10.5px]"
                          style={{ color: 'var(--accent-primary)' }}
                        >
                          恢复默认
                        </button>
                        <button
                          type="button"
                          onClick={() => setCadencePromptsOpen(false)}
                          className="df-btn-ghost h-6 px-2 text-[10.5px]"
                          style={{ color: 'var(--text-muted)' }}
                        >
                          收起
                        </button>
                      </div>
                    </div>
                    <div className="grid gap-2.5 sm:grid-cols-2">
                      {(['novel', 'dialogue'] as const).map((cadenceKey) => (
                        <label key={cadenceKey} className="flex flex-col gap-1">
                          <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                            {cadenceKey === 'novel' ? '小说叙事' : '对话节奏'}
                            {cadencePromptsDraft[cadenceKey].trim() !== DEFAULT_CADENCE_PROMPTS[cadenceKey] && (
                              <span className="ml-1.5 text-[10px]" style={{ color: 'var(--accent-primary)' }}>
                                自定义
                              </span>
                            )}
                          </span>
                          <textarea
                            value={cadencePromptsDraft[cadenceKey]}
                            onChange={(e) =>
                              setCadencePromptsDraft((prev) => ({
                                ...prev,
                                [cadenceKey]: e.target.value,
                              }))
                            }
                            rows={4}
                            maxLength={4000}
                            className="df-input w-full resize-y p-2 text-[11px] leading-relaxed"
                          />
                        </label>
                      ))}
                    </div>
                    <div className="text-[10px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                      保存时若文本等于内置默认或留空，会自动清理该形态自定义覆盖并回退默认；点击「恢复默认」可一键还原两栏文案。
                    </div>
                  </div>
                )}

                {specValidationError && (
                  <div className="text-[11px]" style={{ color: 'var(--accent-danger)' }}>
                    {specValidationError}
                  </div>
                )}
              </section>
              )}

              {/* 按需轻量告警条 */}
              {pipelineView === 'writer' &&
                (!coldHotTokenStats.hasActiveLengthMacro || coldHotTokenStats.hotTok > 2500 || coldHotTokenStats.hasThoughtchain) && (
                  <div className="flex flex-wrap items-center gap-2">
                    {!coldHotTokenStats.hasActiveLengthMacro && (
                      <div
                        className="inline-flex flex-wrap items-center gap-2 rounded-lg px-2.5 py-1.5 text-[11px]"
                        style={{ background: 'rgba(245, 158, 11, 0.14)', color: 'var(--log-warn)' }}
                      >
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                        <span>「单回篇幅要求」模块当前未启用或缺少字数占位符，字数设置暂未注入主笔</span>
                        <button
                          type="button"
                          onClick={() => void handleRepairLengthMacro()}
                          className="rounded px-1.5 py-0.5 font-semibold underline"
                          style={{ color: 'var(--accent-primary)' }}
                        >
                          一键启用/修复
                        </button>
                      </div>
                    )}
                    {coldHotTokenStats.hotTok > 2500 && (
                      <span
                        className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px]"
                        style={{ background: 'rgba(245, 158, 11, 0.11)', color: 'var(--log-warn)' }}
                      >
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                        热区中段与临笔尾部合计估算用量超过 2,500 字，建议将固定规则移至「冷区规则（L0）」以吃前缀缓存
                      </span>
                    )}
                    {coldHotTokenStats.hasThoughtchain && (
                      <span
                        className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px]"
                        style={{ background: 'rgba(245, 158, 11, 0.11)', color: 'var(--log-warn)' }}
                      >
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                        已开启显示思考框自查（思考过程会自动收纳进折叠框，不混入正文）
                      </span>
                    )}
                  </div>
                )}

              {/* 操作工具栏 */}
              <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-2.5">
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
                </div>

                <div className="flex items-center justify-between gap-1.5 sm:shrink-0 sm:justify-end">
                  {isMobile && worldpacks.length > 0 && (
                    <DfSelect
                      value={selectedWpId}
                      onChange={setSelectedWpId}
                      options={worldpacks.map((w) => ({
                        value: w.id,
                        label: w.title,
                        badge: `${w.entityCount}词条`,
                      }))}
                      placeholder="选择透视作品"
                      size="sm"
                      variant="subtle"
                      className="min-w-0 flex-1"
                      minMenuWidth={240}
                    />
                  )}
                  {!isMobile && !isFocusedFilter && visibleSections.length > 0 && (
                    <button
                      type="button"
                      onClick={() => handleExpandCollapseAll(anyGroupCollapsedInAllView)}
                      className="df-btn-ghost h-8 px-2.5 text-[11px]"
                    >
                      {anyGroupCollapsedInAllView ? '全部展开' : '全部收起'}
                    </button>
                  )}
                  <button
                    type="button"
                    data-testid="preset-stitch-btn"
                    onClick={() => void openStitchModal()}
                    className="df-btn h-8 shrink-0 px-2.5 text-xs"
                    title="从其他预设挑选模块复制到当前预设"
                  >
                    <GitMerge className="h-3.5 w-3.5" />
                    <span>{isMobile ? '导入' : '从其他预设导入'}</span>
                  </button>
                  <button
                    type="button"
                    data-testid="preset-add-module-btn"
                    onClick={() =>
                      void openAddModuleDrawer(
                        pipelineView === 'director'
                          ? 'director'
                          : pipelineView === 'backend'
                            ? 'options'
                            : undefined,
                      )
                    }
                    className="df-btn-primary h-8 shrink-0 px-2.5 text-xs sm:px-3"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>{isMobile ? '新增' : '新增模块'}</span>
                  </button>
                </div>
              </div>

              {/* 上下文编排顺序画布 */}
              {pipelineView === 'writer' ? (
                isFocusedFilter ? (
                  visibleSections.filter((x) => x.sectionDef.key !== 'backendGuidance').length === 0 ? (
                    <div
                      className="df-card flex flex-col items-center gap-2 py-12 text-center"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      <div className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                        {`未找到匹配「${moduleSearch.trim()}」的正文主笔模块`}
                      </div>
                      <button
                        type="button"
                        onClick={() => setModuleSearch('')}
                        className="df-btn h-7 px-3 text-[11px]"
                      >
                        返回全流程顺序视图
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-5">
                      {visibleSections
                        .filter((x) => x.sectionDef.key !== 'backendGuidance')
                        .map(({ sectionDef, buckets }) => renderStageSection(sectionDef, buckets))}
                    </div>
                  )
                ) : (
                  <div className="space-y-4">
                    <PresetContextAnchor
                      layerTag="L0 极冷缓存"
                      title="引擎写作规则"
                      detail="由引擎与当前作品配置锁定注入（世界公理、叙事与信息差底线）"
                      tokens={worldContextPreview?.writerRulesEstTokens}
                      expandContent={worldContextPreview?.writerRulesText || '请选择「透视作品」以查看实际拼装的引擎写作规则全文。'}
                      testId="preset-anchor-writer-rules"
                    />

                    {(() => {
                      const sec = SECTION_ORDER.find((s) => s.key === 'systemTop')!;
                      return renderStageSection(sec, groupsBySection.get('systemTop') || []);
                    })()}

                    <PresetContextAnchor
                      layerTag="L0 极冷缓存"
                      title="当前主角设定"
                      detail={
                        targetWpMeta
                          ? `作品「${targetWpMeta.title}」的默认主角设定预览（实际游玩按存档面具快照冻结）`
                          : '选择透视作品后可展开查看 <protagonist_persona> 段落全文'
                      }
                      tokens={worldContextPreview?.protagonistPersonaEstTokens}
                      expandContent={
                        worldContextPreview?.protagonistPersonaText ||
                        '请选择「透视作品」以查看实际拼装的 <protagonist_persona> 段落全文。'
                      }
                      testId="preset-anchor-protagonist-persona"
                    />

                    <PresetContextAnchor
                      layerTag="L0 极冷缓存"
                      title="作品常驻设定词条"
                      detail={
                        targetWpMeta
                          ? `作品「${targetWpMeta.title}」的 ${worldContextPreview?.constantLoreCount ?? targetWpEntities.filter((e) => e.constant || e.activationPolicy === 'always').length} 条常驻词条`
                          : '选择透视作品后可展开查看实际常驻设定词条全文'
                      }
                      tokens={worldContextPreview?.constantLoreEstTokens ?? constantLoreTokens}
                      expandContent={
                        worldContextPreview?.constantLoreText ||
                        '当前所选作品未配置常驻设定词条，或尚无已加载的作品预览。'
                      }
                      testId="preset-anchor-constant-lore"
                    />

                    {(() => {
                      const sec = SECTION_ORDER.find((s) => s.key === 'beforeStatic')!;
                      return renderStageSection(sec, groupsBySection.get('beforeStatic') || []);
                    })()}

                    <PresetContextAnchor
                      layerTag="L0 卷宗缓存"
                      title="阶段剧情总卷"
                      detail="由引擎根据前情自动归卷追加（仅尾部追加，不破坏上方 L0 缓存）"
                      expandContent={'第 1 卷（1–20 回）：已定型阶段剧情摘要...\n注：随回合推进仅在尾部追加，不破坏上方 L0 极冷前缀缓存。'}
                      testId="preset-anchor-volumes"
                    />

                    <PresetContextAnchor
                      layerTag="L1 滑窗"
                      title="近期对话窗口"
                      detail="最近 K 回合的玩家行动与纯净正文原稿（末尾附缓存锚点）"
                      expandContent={'User：第 N-1 回玩家行动输入\nAssistant：经隐藏规则过滤后的上回合纯净正文，末回合带缓存锚点'}
                      testId="preset-anchor-history"
                    />

                    <PresetContextAnchor
                      layerTag="L2 热区"
                      title="态势目录 · 人物设定 · 记忆召回"
                      detail="含实时状态、信息差防火墙、本回合触发词条、相关回忆与导演纸条"
                      expandContent={'实时态势：时间 / 地点 / 天气 / 人物位置姿态\n信息差约束：当前隐秘信息差\n人物与词条画像：本回合命中词条与关系画像\n记忆召回：全文检索 + 向量语义回忆\n到期线索与玩家导演纸条'}
                      testId="preset-anchor-turn-context"
                    />

                    {(() => {
                      const sec = SECTION_ORDER.find((s) => s.key === 'afterContext')!;
                      return renderStageSection(sec, groupsBySection.get('afterContext') || []);
                    })()}

                    <PresetContextAnchor
                      layerTag="L2 热区"
                      title="导演节拍与玩家行动"
                      detail="剧情导演分镜策划、安全红线与本回合玩家行动输入"
                      expandContent={`本回合导演节拍：本回合总纲与递进小幕节拍\n核心红线：以作品常驻设定词条（常驻规则词条）为准\n\n本回合玩家行动（${targetWpMeta?.protagonistName || '主角'}）：玩家输入内容...`}
                      testId="preset-anchor-director"
                    />

                    {(() => {
                      const sec = SECTION_ORDER.find((s) => s.key === 'postAction')!;
                      return renderStageSection(sec, groupsBySection.get('postAction') || []);
                    })()}
                  </div>
                )
              ) : pipelineView === 'director' ? (
                <div className="space-y-4">
                  <PresetContextAnchor
                    layerTag="独立流水线"
                    title="导演裁决铁律"
                    detail="引擎注入的技能配额裁决规则与核心红线"
                    expandContent={'当前严格以作品常驻设定词条与常驻规则词条中的核心红线为准。'}
                  />
                  {(() => {
                    const syncedMods = [...currentPreset.modules]
                      .filter((m) => {
                        const matchQ =
                          !normalizedQuery ||
                          m.name.toLowerCase().includes(normalizedQuery) ||
                          (m.group || '').toLowerCase().includes(normalizedQuery) ||
                          m.content.toLowerCase().includes(normalizedQuery);
                        return matchQ && (m.slot === 'director' || (isMainPresetSlot(m.slot) && getDraftModuleSync(m)));
                      })
                      .sort(
                        (a, b) =>
                          effectiveDraftModuleOrder.indexOf(a.id) -
                          effectiveDraftModuleOrder.indexOf(b.id),
                      );
                    const buckets = groupSectionBySemanticGroup(syncedMods);
                    return (
                      <section className="df-preset-stage">
                        {renderBucketList('backendGuidance', buckets, 'director', '剧情导演专属', {
                          keyScope: 'directorView',
                          resolveBucketScope: (bucket) => {
                            const sections = new Set(bucket.modules.map((m) => derivePresetUiSection(m)));
                            const slots = new Set(bucket.modules.map((m) => m.slot));
                            if (sections.size !== 1 || slots.size !== 1) {
                              return { sectionKey: 'backendGuidance', dragEnabled: false };
                            }
                            return {
                              sectionKey: [...sections][0],
                              slotFilter: [...slots][0],
                              dragEnabled: true,
                            };
                          },
                        })}
                      </section>
                    );
                  })()}
                  <PresetContextAnchor
                    layerTag="L0 极冷缓存"
                    title="作品常驻设定词条"
                    detail="剧情导演同样携带作品常驻设定作为裁决依据"
                    tokens={worldContextPreview?.constantLoreEstTokens ?? constantLoreTokens}
                    expandContent={worldContextPreview?.constantLoreText || '暂无常驻设定词条预览。'}
                  />
                  <PresetContextAnchor
                    layerTag="L2 热区"
                    title="最近两回尾声 + 态势目录 + 信息差 + 到期线索 + 玩家行动"
                    detail="与本回合剧情导演同步模块合并后要求剧情导演输出分镜策划"
                  />
                </div>
              ) : (
                <div className="space-y-4">
                  {(
                    [
                      ['director', '剧情导演专属'],
                      ['options', '行动选项'],
                      ['critic', '成文质检'],
                    ] as const
                  ).map(([slotKey, emptyLabel]) => {
                    const slotMods = [...currentPreset.modules]
                      .filter((m) => m.slot === slotKey)
                      .sort(
                        (a, b) =>
                          effectiveDraftModuleOrder.indexOf(a.id) -
                          effectiveDraftModuleOrder.indexOf(b.id),
                      );
                    const filteredSlotMods = normalizedQuery
                      ? slotMods.filter(
                          (m) =>
                            m.name.toLowerCase().includes(normalizedQuery) ||
                            (m.group || '').toLowerCase().includes(normalizedQuery) ||
                            m.content.toLowerCase().includes(normalizedQuery),
                        )
                      : slotMods;
                    const buckets = groupSectionBySemanticGroup(filteredSlotMods);
                    return (
                      <section key={slotKey} className="df-preset-stage" data-preset-slot={slotKey}>
                        {renderBucketList('backendGuidance', buckets, slotKey, emptyLabel, {
                          keyScope: slotKey,
                          slotFilter: slotKey,
                        })}
                      </section>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {listDraftDirty && (
            <div
              data-testid="preset-spec-savebar"
              className="df-glass flex shrink-0 flex-wrap items-center justify-between gap-2 border-t px-4 py-2 text-xs sm:px-6"
              style={{ borderColor: 'var(--border-strong)' }}
            >
              <div className="flex items-center gap-2">
                <span className="h-2 w-2 rounded-full" style={{ background: 'var(--log-warn)' }} />
                <span className="font-medium">有未保存修改（{draftChangeCount} 项改动）</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={savingSpec}
                  onClick={() => resetAllDraftsFromPreset(currentPreset)}
                  className="df-btn h-7 px-3 text-xs"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>放弃更改</span>
                </button>
                <button
                  type="button"
                  disabled={savingSpec || Boolean(specValidationError)}
                  onClick={() => void handleSaveAllDrafts()}
                  className="df-btn-primary h-7 px-3.5 text-xs"
                >
                  <Save className="h-3.5 w-3.5" />
                  <span>{savingSpec ? '保存中…' : '保存更改'}</span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 右侧滑出抽屉：编辑 / 新建模块 */}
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
              {isMobile && (
                <div
                  className="flex h-14 shrink-0 items-center justify-between gap-2 border-b px-3 py-2"
                  style={{ background: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
                  data-testid="mobile-module-editor-bar"
                >
                  <button
                    type="button"
                    onClick={() => void closeModuleDrawer()}
                    className="df-btn-ghost h-8 min-w-[64px] gap-1 px-2 text-xs"
                    style={{ color: modDirty || newModDirty ? 'var(--accent-danger)' : 'var(--accent-primary)' }}
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                    <span>{modDirty || newModDirty ? '放弃' : '返回'}</span>
                  </button>
                  <span className="min-w-0 flex-1 truncate text-center text-xs font-semibold">
                    {addingModule ? '新建模块' : editingModule?.name}
                  </span>
                  {addingModule ? (
                    <button
                      type="button"
                      disabled={!newMod.name.trim() || (newMod.kind === 'radio' && !newMod.radioGroup.trim())}
                      onClick={() => void handleAddModule()}
                      className="df-btn-primary h-8 min-w-[64px] px-3 text-xs disabled:opacity-45"
                    >
                      保存
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={savingMod || !modDraft?.name.trim()}
                      onClick={() => void handleSaveModuleDraft()}
                      className="df-btn-primary h-8 min-w-[64px] px-3 text-xs disabled:opacity-45"
                    >
                      {savingMod ? '保存中' : '保存'}
                    </button>
                  )}
                </div>
              )}

              {addingModule ? (
                <>
                  <div
                    className="flex shrink-0 items-center justify-between gap-2 border-b px-5 py-3.5"
                    style={{ borderColor: 'var(--border-subtle)', display: isMobile ? 'none' : undefined }}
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
                        <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>模块名称</span>
                        <input
                          value={newMod.name}
                          onChange={(e) => setNewMod({ ...newMod, name: e.target.value })}
                          placeholder="如：冷冽短句强化 / 特定叙事视角"
                          className="df-input h-8.5 px-3 text-xs"
                          autoFocus
                        />
                      </label>
                      <label className="flex flex-col gap-1">
                        <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>所属分组</span>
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
                        <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>模块类型</span>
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
                          <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>所属单选组名</span>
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
                          <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>上下文槽位</span>
                          <DfSelect
                            value={newMod.slot}
                            onChange={(val) => {
                              const nextSlot = val as PresetSlot;
                              const keepSync = isMainPresetSlot(nextSlot);
                              setNewMod({ ...newMod, slot: nextSlot, syncToDirector: keepSync ? newMod.syncToDirector : false });
                            }}
                            size="sm"
                            className="w-full"
                            options={SLOT_OPTIONS}
                          />
                        </div>
                      )}
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      {newMod.kind === 'radio' && (
                        <div className="flex flex-col gap-1">
                          <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>上下文槽位</span>
                          <DfSelect
                            value={newMod.slot}
                            onChange={(val) => {
                              const nextSlot = val as PresetSlot;
                              const keepSync = isMainPresetSlot(nextSlot);
                              setNewMod({ ...newMod, slot: nextSlot, syncToDirector: keepSync ? newMod.syncToDirector : false });
                            }}
                            size="sm"
                            className="w-full"
                            options={SLOT_OPTIONS}
                          />
                        </div>
                      )}
                      {isMainPresetSlot(newMod.slot) && (
                        <label className="flex items-center gap-2 self-end pb-2 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                          <input
                            type="checkbox"
                            checked={newMod.syncToDirector}
                            onChange={(e) => setNewMod({ ...newMod, syncToDirector: e.target.checked })}
                          />
                          同步给剧情导演
                        </label>
                      )}
                    </div>

                    <label className="flex min-h-[220px] flex-1 flex-col gap-1">
                      <span className="flex items-center justify-between text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                        <span>模块提示词正文</span>
                        <span className="df-tabular font-mono text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                          ~{formatTokens(estimateTokens(newMod.content))} 字
                        </span>
                      </span>
                      <textarea
                        value={newMod.content}
                        onChange={(e) => setNewMod({ ...newMod, content: e.target.value })}
                        placeholder="支持 {{protagonist}}（主角名）、{{length_range_text}}（篇幅）；{{random::A::B}} 仅在热区中段与临笔尾部生效"
                        className="df-input min-h-[200px] w-full flex-1 resize-y p-3 font-mono text-xs leading-relaxed"
                      />
                    </label>
                  </div>

                  <div
                    className="flex shrink-0 items-center justify-end gap-2 border-t px-5 py-3 text-xs"
                    style={{ borderColor: 'var(--border-subtle)', display: isMobile ? 'none' : undefined }}
                  >
                    <button type="button" onClick={closeModuleDrawer} className="df-btn h-8 px-3.5">取消</button>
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
                <>
                  <div className="shrink-0 border-b px-5 py-3.5" style={{ borderColor: 'var(--border-subtle)' }}>
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <DfSwitch
                          checked={getDraftModuleEnabled(editingModule)}
                          ariaLabel={`启用模块 ${editingModule.name}`}
                          onChange={(checked) => {
                            if (
                              editingModule.kind === 'radio' &&
                              editingModule.radioGroup &&
                              editingRadioSiblings.length > 0
                            ) {
                              handleRadioGroupChange(
                                editingRadioSiblings,
                                checked ? editingModule.id : '',
                              );
                              return;
                            }
                            setDraftModuleStates((prev) => {
                              const base = prev[editingModule.id] ?? {
                                enabled: editingModule.enabled,
                                syncToDirector: editingModule.syncToDirector === true,
                              };
                              return {
                                ...prev,
                                [editingModule.id]: { ...base, enabled: checked },
                              };
                            });
                          }}
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="truncate text-sm font-semibold" style={{ color: 'var(--text-main)' }}>
                              {isMobile ? (getDraftModuleEnabled(editingModule) ? '模块已启用' : '模块已停用') : editingModule.name}
                            </span>
                            {!isMobile && modDirty && (
                              <span
                                className="df-pill h-4.5 px-1.5 text-[11px] font-medium"
                                style={{ background: 'rgba(245, 158, 11, 0.14)', color: 'var(--log-warn)' }}
                              >
                                未保存
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                            {modDraft.group || '自定义模块'} ·{' '}
                            {modDraft.kind === 'radio' && modDraft.radioGroup
                              ? `单选组：${formatRadioGroupLabel(modDraft.radioGroup)}`
                              : SLOT_LABELS[modDraft.slot]}
                          </div>
                        </div>
                      </div>
                      {!isMobile && (
                        <button
                          type="button"
                          onClick={closeModuleDrawer}
                          className="df-btn-ghost h-8 w-8 shrink-0 p-0"
                          aria-label="关闭模块编辑抽屉"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      )}
                    </div>

                    {editingRadioSiblings.length > 0 && (
                      <div className="mt-3 flex flex-wrap items-center gap-1.5">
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
                              {getDraftModuleEnabled(opt) && (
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
                        <button
                          type="button"
                          onClick={() =>
                            void openAddModuleDrawer(editingModule.slot, {
                              group: editingModule.group || '自定义模块',
                              kind: 'radio',
                              radioGroup: editingModule.radioGroup || '',
                            })
                          }
                          className="df-btn-ghost h-[26px] gap-1 px-2 text-[11px]"
                          style={{ color: 'var(--accent-primary)' }}
                        >
                          <Plus className="h-3 w-3" />
                          <span>新增同组选项</span>
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto p-5 text-xs">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <label className="flex flex-col gap-1">
                        <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>模块名称</span>
                        <input
                          value={modDraft.name}
                          onChange={(e) => setModDraft({ ...modDraft, name: e.target.value })}
                          className="df-input h-8.5 px-3 text-xs"
                        />
                      </label>
                      <label className="flex flex-col gap-1">
                        <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>所属分组</span>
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
                        <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>模块类型</span>
                        <DfSelect
                          value={modDraft.kind}
                          onChange={(val) => setModDraft({ ...modDraft, kind: val as 'toggle' | 'radio' })}
                          size="sm"
                          className="w-full"
                          options={[
                            { value: 'toggle', label: '独立开关' },
                            { value: 'radio', label: '单选组项' },
                          ]}
                        />
                      </div>
                      {modDraft.kind === 'radio' ? (
                        <label className="flex flex-col gap-1">
                          <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>所属单选组名</span>
                          <input
                            list="df-preset-radiogroups-list"
                            value={modDraft.radioGroup}
                            onChange={(e) => setModDraft({ ...modDraft, radioGroup: e.target.value })}
                            placeholder="例如：人称视角 / 主文风"
                            className="df-input h-8.5 px-3 text-xs"
                          />
                        </label>
                      ) : (
                        <div className="flex flex-col gap-1">
                          <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>上下文槽位</span>
                          <DfSelect
                            value={modDraft.slot}
                            onChange={(val) => {
                              const nextSlot = val as PresetSlot;
                              const keepSync = isMainPresetSlot(nextSlot);
                              setModDraft({ ...modDraft, slot: nextSlot, syncToDirector: keepSync ? modDraft.syncToDirector : false });
                            }}
                            size="sm"
                            className="w-full"
                            options={SLOT_OPTIONS}
                          />
                        </div>
                      )}
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      {modDraft.kind === 'radio' && (
                        <div className="flex flex-col gap-1">
                          <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>上下文槽位</span>
                          <DfSelect
                            value={modDraft.slot}
                            onChange={(val) => {
                              const nextSlot = val as PresetSlot;
                              const keepSync = isMainPresetSlot(nextSlot);
                              setModDraft({ ...modDraft, slot: nextSlot, syncToDirector: keepSync ? modDraft.syncToDirector : false });
                            }}
                            size="sm"
                            className="w-full"
                            options={SLOT_OPTIONS}
                          />
                        </div>
                      )}
                      {isMainPresetSlot(modDraft.slot) && (
                        <label className="flex items-center gap-2 self-end pb-2 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                          <input
                            type="checkbox"
                            checked={modDraft.syncToDirector}
                            onChange={(e) => setModDraft({ ...modDraft, syncToDirector: e.target.checked })}
                          />
                          同步给剧情导演
                        </label>
                      )}
                    </div>

                    <label className="flex min-h-[240px] flex-1 flex-col gap-1">
                      <span
                        className="flex items-center justify-between text-[11px] font-medium"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        <span>提示词正文</span>
                        <span className="df-tabular font-mono text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                          ~{formatTokens(estimateTokens(modDraft.content))} 字
                        </span>
                      </span>
                      <textarea
                        value={modDraft.content}
                        onChange={(e) => setModDraft({ ...modDraft, content: e.target.value })}
                        placeholder="支持 {{protagonist}}（主角名）、{{length_range_text}}（篇幅）；{{random::A::B}} 仅在热区中段与临笔尾部生效"
                        className="df-input min-h-[220px] w-full flex-1 resize-y p-3 font-mono text-xs leading-relaxed"
                      />
                    </label>

                    {editingModule?.id === 'native_post_no_motif_loop' && (
                      <div
                        className="space-y-2 rounded-xl border px-3 py-2.5"
                        style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-page)' }}
                      >
                        <div className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                          防复读词表（逗号、顿号或换行分隔）
                        </div>
                        <textarea
                          value={moduleBlacklistText}
                          onChange={(e) => setModuleBlacklistText(e.target.value)}
                          onBlur={() => setModuleBlacklistText(splitCsvValues(moduleBlacklistText).join('\n'))}
                          rows={3}
                          placeholder="例如：指尖微蜷, 喉结滚动, 垂眸, 轻笑一声"
                          className="df-input min-h-[76px] w-full resize-y px-3 py-2 text-xs leading-relaxed"
                        />
                        <div className="text-[10.5px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                          <code className="font-mono">
                            {'{{action_repeat_blacklist}}'}
                          </code>{' '}
                          → {motifBlacklistDraft.length > 0 ? motifBlacklistDraft.join('、') : '（未额外限定）'}
                        </div>
                        <div
                          className="max-h-24 overflow-y-auto whitespace-pre-wrap rounded-lg px-2.5 py-2 font-mono text-[10.5px] leading-relaxed"
                          style={{ background: 'var(--bg-elevated)', color: 'var(--text-muted)' }}
                        >
                          {modDraft.content.replace(
                            /\{\{\s*action_repeat_blacklist\s*\}\}/gi,
                            motifBlacklistDraft.length > 0 ? motifBlacklistDraft.join('、') : '（未额外限定）',
                          )}
                        </div>
                        <div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                          词表修改并入当前模块草稿，点「保存模块」统一落盘；点「取消/关闭」会丢弃本次词表修改。
                        </div>
                      </div>
                    )}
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
                    {!isMobile && (
                      <div className="flex items-center gap-2">
                        <button type="button" onClick={closeModuleDrawer} className="df-btn h-8 px-3.5">取消</button>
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
                    )}
                  </div>
                </>
              ) : null}
            </aside>
          </div>,
          document.body,
        )}

      {/* 按需抽屉：Prompt 编译预览 */}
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
                <div className="mt-0.5 flex items-center justify-between gap-2 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                  <span>代入角色：{targetWpMeta?.protagonistName || '主角'}</span>
                  {onOpenContextOverview && (
                    <button
                      type="button"
                      onClick={() => {
                        setPreviewOpen(false);
                        onOpenContextOverview(selectedWpId || undefined, currentPreset.id);
                      }}
                      className="underline"
                      style={{ color: 'var(--accent-primary)' }}
                    >
                      打开上下文总览 ↗
                    </button>
                  )}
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
                      {ag === 'writer' ? '正文主笔' : ag === 'director' ? '剧情导演' : ag === 'options' ? '行动选项' : '成文质检'}
                    </button>
                  ))}
                </div>
              </div>

              <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4 text-xs">
                {previewData && previewData[previewAgent] && (
                  <>
                    {previewAgent === 'writer' && worldContextPreview && (
                      <div ref={previewWorldRulesRef} className="df-surface space-y-1.5 p-3">
                        <div className="flex items-center justify-between text-[11px] font-semibold">
                          <span>引擎写作规则（{worldContextPreview.worldPackTitle}）</span>
                          <span className="font-mono text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                            ~{formatTokens(worldContextPreview.writerRulesEstTokens)} 字
                          </span>
                        </div>
                        <pre className="whitespace-pre-wrap font-mono text-[11px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                          {worldContextPreview.writerRulesText || '（空）'}
                        </pre>
                      </div>
                    )}
                    {previewAgent === 'writer' && (
                      <div ref={previewSystemTopRef} className="df-surface space-y-1.5 p-3">
                        <div className="flex items-center justify-between text-[11px] font-semibold">
                          <span>系统最顶</span>
                          <span className="font-mono text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                            ~{formatTokens(previewData.writer.systemTopEstTokens)} 字
                          </span>
                        </div>
                        <pre className="whitespace-pre-wrap font-mono text-[11px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                          {previewData.writer.systemTopText || '（未启用模块）'}
                        </pre>
                      </div>
                    )}
                    {previewAgent === 'writer' && worldContextPreview && (
                      <div className="df-surface space-y-1.5 p-3">
                        <div className="flex items-center justify-between text-[11px] font-semibold">
                          <span>主角设定</span>
                          <span className="font-mono text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                            ~{formatTokens(worldContextPreview.protagonistPersonaEstTokens ?? 0)} 字
                          </span>
                        </div>
                        <pre className="whitespace-pre-wrap font-mono text-[11px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                          {worldContextPreview.protagonistPersonaText || '（未配置主角设定）'}
                        </pre>
                      </div>
                    )}
                    {previewAgent === 'writer' && worldContextPreview && (
                      <div ref={previewConstantLoreRef} className="df-surface space-y-1.5 p-3">
                        <div className="flex items-center justify-between text-[11px] font-semibold">
                          <span>作品常驻设定词条（{worldContextPreview.constantLoreCount} 条）</span>
                          <span className="font-mono text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                            ~{formatTokens(worldContextPreview.constantLoreEstTokens)} 字
                          </span>
                        </div>
                        <pre className="whitespace-pre-wrap font-mono text-[11px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                          {worldContextPreview.constantLoreText || '（空）'}
                        </pre>
                      </div>
                    )}
                    <div ref={previewBeforeRef} className="df-surface space-y-1.5 p-3">
                      <div className="flex items-center justify-between text-[11px] font-semibold">
                        <span>
                          {previewAgent === 'writer'
                            ? '冷区规则'
                            : `${previewAgent === 'director' ? '剧情导演' : previewAgent === 'options' ? '行动选项' : '成文质检'}主提示`}
                        </span>
                        <span className="font-mono text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                          ~{formatTokens(
                            previewData[previewAgent].beforeHistoryEstTokens +
                              (previewAgent === 'writer' && previewCadencePromptInjected && previewCadencePromptText
                                ? estimateTokens(`<module name="叙事形态">\n${previewCadencePromptText}\n</module>`)
                                : 0),
                          )}{' '}
                          字
                        </span>
                      </div>
                      <pre className="whitespace-pre-wrap font-mono text-[11px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                        {previewData[previewAgent].beforeHistoryText || '（未启用模块）'}
                      </pre>
                      {previewAgent === 'writer' && (
                        <div className="border-t pt-2" style={{ borderColor: 'var(--border-subtle)' }}>
                          {previewCadencePromptInjected && previewCadencePromptText ? (
                            <>
                              <div className="flex items-center justify-between text-[10.5px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                                <span>叙事形态提示词（L0 极冷 · 已注入）</span>
                                <span className="font-mono font-normal" style={{ color: 'var(--text-muted)' }}>
                                  ~{formatTokens(estimateTokens(previewCadencePromptText))} 字
                                </span>
                              </div>
                              <pre className="mt-1 whitespace-pre-wrap font-mono text-[11px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                                {previewCadencePromptText}
                              </pre>
                            </>
                          ) : (
                            <div className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                              {currentPreset?.spec?.injectCadencePrompt === false
                                ? '叙事模式：已显式关闭「向正文主笔附加形态提示词」，L0 极冷不额外注入。'
                                : '叙事模式：当前为「自动判断」且未填写自定义文案，L0 极冷不额外注入。'}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                    {previewAgent === 'writer' && (
                      <>
                        <div ref={previewAfterRef} className="df-surface space-y-1.5 p-3">
                          <div className="flex items-center justify-between text-[11px] font-semibold">
                            <span>热区中段</span>
                            <span className="font-mono text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                              ~{formatTokens(previewData.writer.afterHistoryEstTokens)} 字
                            </span>
                          </div>
                          <pre className="whitespace-pre-wrap font-mono text-[11px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                            {previewData.writer.afterHistoryText || '（未启用模块）'}
                          </pre>
                        </div>
                        <div ref={previewPostRef} className="df-surface space-y-1.5 p-3">
                          <div className="flex items-center justify-between text-[11px] font-semibold">
                            <span>临笔尾部</span>
                            <span className="font-mono text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                              ~{formatTokens(previewData.writer.postActionEstTokens)} 字
                            </span>
                          </div>
                          <pre className="whitespace-pre-wrap font-mono text-[11px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                            {previewData.writer.postActionText || '（未启用模块）'}
                          </pre>
                        </div>
                      </>
                    )}
                  </>
                )}
              </div>
            </aside>
          </div>,
          document.body,
        )}

      {/* 跨预设单/多模块缝合弹窗 */}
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
                    <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>来源预设</span>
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
                    <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>放入分组（留空沿用原分组）</span>
                    <input
                      list="df-preset-groups-list"
                      value={stitchTargetGroup}
                      onChange={(e) => setStitchTargetGroup(e.target.value)}
                      placeholder="沿用来源分组"
                      className="df-input h-8 px-2.5 text-xs"
                    />
                  </label>
                  <div className="flex flex-col gap-1">
                    <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>生效时机（留空沿用原设置）</span>
                    <DfSelect
                      value={stitchTargetSlot}
                      onChange={(val) => setStitchTargetSlot(val as '' | PresetSlot)}
                      size="sm"
                      className="w-full"
                      options={[{ value: '', label: '沿用原生效时机' }, ...SLOT_OPTIONS]}
                    />
                  </div>
                </div>

                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2" style={{ color: 'var(--text-muted)' }} />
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
                    return <div className="py-8 text-center text-[11px]" style={{ color: 'var(--text-muted)' }}>暂无可选来源预设，请先新建或导入其他预设。</div>;
                  }
                  const q = stitchSearch.trim().toLowerCase();
                  const filteredSourceMods = [...sourceDoc.modules]
                    .sort((a, b) => a.order - b.order)
                    .filter((m) => !q || m.name.toLowerCase().includes(q) || (m.group || '').toLowerCase().includes(q));
                  const groups = groupSectionBySemanticGroup(filteredSourceMods);
                  if (groups.length === 0) {
                    return <div className="py-8 text-center text-[11px]" style={{ color: 'var(--text-muted)' }}>没有匹配的来源模块。</div>;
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
                            onClick={() =>
                              setStitchSelectedIds((prev) =>
                                allSelected
                                  ? prev.filter((id) => !groupIds.includes(id))
                                  : Array.from(new Set([...prev, ...groupIds])),
                              )
                            }
                            className="df-btn-ghost h-6 px-2 text-[10.5px]"
                          >
                            {allSelected ? '取消全选' : '全选本组'}
                          </button>
                        </div>
                        <div className="space-y-0.5">
                          {g.modules.map((m) => {
                            const checked = stitchSelectedIds.includes(m.id);
                            return (
                              <label
                                key={m.id}
                                className="flex cursor-pointer items-center justify-between gap-2 rounded-lg px-2 py-1.5 transition-colors hover:bg-[var(--bg-hover)]"
                              >
                                <span className="flex min-w-0 items-center gap-2">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={(e) =>
                                      setStitchSelectedIds((prev) =>
                                        e.target.checked ? [...prev, m.id] : prev.filter((id) => id !== m.id),
                                      )
                                    }
                                  />
                                  <span className="truncate font-medium">{m.name}</span>
                                  {m.kind === 'radio' && m.radioGroup && (
                                    <span className="shrink-0 rounded px-1.5 py-0.5 text-[11px]" style={{ background: 'var(--bg-page)', color: 'var(--text-muted)' }}>
                                      单选·{formatRadioGroupLabel(m.radioGroup)}
                                    </span>
                                  )}
                                </span>
                                <span className="shrink-0 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                                  {SLOT_SHORT_LABELS[m.slot]}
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

              <div className="flex items-center justify-between border-t px-4 py-3 text-xs" style={{ borderColor: 'var(--border-subtle)' }}>
                <span style={{ color: 'var(--text-muted)' }}>已选 {stitchSelectedIds.length} 条模块</span>
                <div className="flex items-center gap-2">
                  <button type="button" onClick={() => setStitchOpen(false)} className="df-btn h-8 px-3">取消</button>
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

      {/* 409 PRESET_IN_USE 强制删除二次确认 */}
      <ConfirmDialog
        open={Boolean(forceDeleteState)}
        title="预设正在被引用 · 确认强制删除？"
        description={
          forceDeleteState
            ? `预设「${forceDeleteState.presetName}」正被 ${forceDeleteState.usage.saveCount} 条存档使用。强制删除后，受影响存档在后续回合将自动回退至所属作品的专属预设或默认通用预设，确定继续？`
            : ''
        }
        confirmText="确认强制删除"
        tone="danger"
        onClose={() => setForceDeleteState(null)}
        onConfirm={() => void confirmForceDeletePreset()}
      />

      <DialogModal
        open={Boolean(draftGate)}
        onClose={() => settleDraftGate('cancel')}
        title="当前预设有未保存修改"
        size="sm"
        footer={
          <>
            <button type="button" className="df-btn h-9 px-3 text-xs" onClick={() => settleDraftGate('cancel')}>
              取消
            </button>
            <button
              type="button"
              className="df-btn h-9 px-3 text-xs"
              style={{ color: 'var(--accent-danger)' }}
              disabled={savingSpec}
              onClick={() => settleDraftGate('discard')}
            >
              放弃修改并继续
            </button>
            <button
              type="button"
              className="df-btn-primary h-9 px-3 text-xs"
              disabled={savingSpec || Boolean(specValidationError)}
              onClick={() => settleDraftGate('save')}
            >
              {savingSpec ? '保存中…' : '保存并继续'}
            </button>
          </>
        }
      >
        <p className="whitespace-pre-wrap text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
          {draftGate?.description}
        </p>
      </DialogModal>

      {confirmDialog}

      <PromptDialog
        open={Boolean(presetPrompt)}
        title={presetPrompt?.title || '预设名称'}
        label={presetPrompt?.label || '预设名称'}
        defaultValue={presetPrompt?.defaultName}
        onClose={() => setPresetPrompt(null)}
        onConfirm={(value) => void confirmPresetPrompt(value)}
      />
    </main>
  );
};
