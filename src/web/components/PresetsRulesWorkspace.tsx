import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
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
  Plus,
  RotateCcw,
  Save,
  Sliders,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  applyTextRules,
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
import { ProseRenderer } from './ProseRenderer.js';

export type PresetStudioTab = 'preset' | 'rules';
type RuleTier = 'global' | 'preset' | 'worldpack';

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
  registerDirtyCheck?: (fn: (() => boolean) | null) => void;
  isMobile?: boolean;
  presets: PresetDocument[];
  preferredPresetId?: string | null;
  onSelectedPresetChange?: (presetId: string) => void;
  activePresetId: string;
  hasActiveSave: boolean;
  activeSaveTitle?: string;
  worldpacks: WorldPackListItem[];
  preferredWorldPackId?: string | null;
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
  badge: string;
  badgeBg: string;
  badgeColor: string;
  desc: string;
  defaultPlacement: PresetPlacement;
}> = [
  {
    key: 'beforeStatic',
    title: '前置常驻 · 基础协议、文风与人物准则',
    badge: 'L0 缓存',
    badgeBg: 'var(--accent-secondary-soft)',
    badgeColor: 'var(--accent-secondary)',
    desc: '置于历史消息之前，稳吃前缀 KV Cache（不展开随机宏）',
    defaultPlacement: 'before_history',
  },
  {
    key: 'afterContext',
    title: '后置背景 · 热区动态扰动',
    badge: 'L2 热区 · 输入前',
    badgeBg: 'var(--accent-primary-soft)',
    badgeColor: 'var(--accent-primary)',
    desc: '置于历史之后、玩家行动之前，支持 {{random::...}} 动态扰动',
    defaultPlacement: 'after_history',
  },
  {
    key: 'postAction',
    title: '后置临笔 · 高权重净化、收束与自检',
    badge: 'L2 临笔 · 输入后',
    badgeBg: 'var(--accent-danger-soft)',
    badgeColor: 'var(--accent-danger)',
    desc: '紧贴玩家行动之后、落笔之前，支持 {{thinking_checklist}} 自动聚合自检清单',
    defaultPlacement: 'post_action',
  },
  {
    key: 'backendGuidance',
    title: '后台辅助 · 选项与护栏质检',
    badge: '后台辅助',
    badgeBg: 'var(--bg-page)',
    badgeColor: 'var(--text-muted)',
    desc: '控制后台行动建议选项生成与护栏终审标准，不进入主笔上下文',
    defaultPlacement: 'before_history',
  },
];

const AGENT_LABELS: Record<PresetTargetAgent, string> = {
  writer: '主笔专属',
  director: '主笔 & 深谋导演共享',
  options: '选项生成',
  critic: '护栏质检',
};

const PLACEMENT_OPTIONS: Array<{ value: PresetPlacement; label: string; description: string }> = [
  { value: 'before_history', label: '前置常驻（L0 缓存）', description: '位于历史之前，吃满前缀缓存' },
  { value: 'after_history', label: '后置背景（输入前热区）', description: '位于玩家输入之前，支持随机宏' },
  { value: 'post_action', label: '后置临笔（输入后锚定）', description: '紧贴落笔前，高权重聚焦与自检' },
];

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
  globalTextRules,
  colorMode,
  onPresetsRefresh,
  onSelectSavePreset,
  onGlobalTextRulesSaved,
  onWorldPackChanged,
  onNotice,
  onToast,
}) => {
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

  // Preset spec & modules state
  const [specDraft, setSpecDraft] = useState<NarrativeSpec | null>(null);
  const [savingSpec, setSavingSpec] = useState(false);
  const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>({
    backendGuidance: true,
  });
  const [subGroupOpenMap, setSubGroupOpenMap] = useState<Record<string, boolean>>({});
  const [editingModId, setEditingModId] = useState<string | null>(null);
  const [modDraft, setModDraft] = useState<ModuleEditDraft | null>(null);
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
  const [stitchSelectedIds, setStitchSelectedIds] = useState<string[]>([]);
  const [stitchTargetGroup, setStitchTargetGroup] = useState('');
  const [stitchTargetPlacement, setStitchTargetPlacement] = useState<'' | PresetPlacement>('');
  const [stitching, setStitching] = useState(false);

  // Prompt 编译预览抽屉：默认关闭，按需打开（含 5 格三明治拓扑条联动高亮）
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewAgent, setPreviewAgent] = useState<PresetTargetAgent>('writer');
  const [previewData, setPreviewData] = useState<Record<PresetTargetAgent, PresetAgentPreview> | null>(null);
  const [previewThinkingChecks, setPreviewThinkingChecks] = useState<string[]>([]);
  const [previewHighlight, setPreviewHighlight] = useState<'before' | 'after' | 'post' | null>(null);
  const previewBeforeRef = useRef<HTMLDivElement>(null);
  const previewAfterRef = useRef<HTMLDivElement>(null);
  const previewPostRef = useRef<HTMLDivElement>(null);

  // Rules workbench state（作品级显式绑定目标世界包，根治 BUG-2）
  const [ruleTier, setRuleTier] = useState<RuleTier>('global');
  const [selectedRuleWpId, setSelectedRuleWpId] = useState<string>(
    preferredWorldPackId || worldpacks[0]?.id || '',
  );
  const [targetRuleWpMeta, setTargetRuleWpMeta] = useState<WorldPackMeta | null>(null);
  const [loadingRuleWp, setLoadingRuleWp] = useState(false);
  const [mobileRuleView, setMobileRuleView] = useState<'list' | 'editor'>('list');
  const [editingRule, setEditingRule] = useState<TextTransformRule | null>(null);
  const [ruleIsNew, setRuleIsNew] = useState(false);
  const [testerOpen, setTesterOpen] = useState(false);
  const [testInput, setTestInput] = useState(SAMPLE_TEST_PROSE);
  const deferredTestInput = useDeferredValue(testInput);
  const [testView, setTestView] = useState<'display' | 'on_store' | 'for_prompt' | 'markdown'>('display');
  const previewSeqRef = useRef(0);
  const ruleWpSeqRef = useRef(0);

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

  // 默认跟随创作工坊当前选中的世界包（BUG-2 根治）
  useEffect(() => {
    if (preferredWorldPackId && worldpacks.some((w) => w.id === preferredWorldPackId)) {
      setSelectedRuleWpId(preferredWorldPackId);
    } else if (!selectedRuleWpId && worldpacks[0]?.id) {
      setSelectedRuleWpId(worldpacks[0].id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preferredWorldPackId, worldpacks.length]);

  useEffect(() => {
    if (!selectedRuleWpId) {
      setTargetRuleWpMeta(null);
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
        pushError('正文规则', '读取目标作品规则失败', err);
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
    if (!currentPreset) return ['基础叙事协议', '主文风与体裁', '叙事节奏与氛围', '自定义模块'];
    const set = new Set<string>(['基础叙事协议', '主文风与体裁', '叙事节奏与氛围', '戏剧与人物准则', '自定义模块']);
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

  const modDirty = useMemo(() => {
    if (!currentPreset || !editingModId || !modDraft) return false;
    const mod = currentPreset.modules.find((m) => m.id === editingModId);
    if (!mod) return false;
    return (
      mod.name !== modDraft.name ||
      (mod.group || '自定义模块') !== modDraft.group ||
      mod.targetAgent !== modDraft.targetAgent ||
      mod.placement !== modDraft.placement ||
      (mod.thinkingCheck || '') !== modDraft.thinkingCheck ||
      mod.content !== modDraft.content
    );
  }, [currentPreset, editingModId, modDraft]);

  useEffect(() => {
    if (currentPreset) {
      setSpecDraft(structuredClone(savedSpecBaseline));
      setEditingModId(null);
      setModDraft(null);
    } else {
      setSpecDraft(null);
    }
    // 仅在切换预设 ID 时重置 specDraft，避免模块开关刷新 updatedAt 时静默覆写未保存草稿
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentPreset?.id]);

  // Escape 关闭抽屉/弹窗/更多菜单
  useEffect(() => {
    if (!previewOpen && !moreMenuOpen && !stitchOpen) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      if (stitchOpen) setStitchOpen(false);
      else if (moreMenuOpen) setMoreMenuOpen(false);
      else if (previewOpen) setPreviewOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [previewOpen, moreMenuOpen, stitchOpen]);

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

  const handleCreatePreset = async (cloneFromId?: string) => {
    const name = window.prompt('输入新预设名称：', cloneFromId ? `${currentPreset?.name} 副本` : '新建写作预设');
    if (!name?.trim()) return;
    try {
      const { preset } = await api.createPreset({ name: name.trim(), cloneFromId });
      await onPresetsRefresh();
      setSelectedPresetId(preset.id);
      onSelectedPresetChange?.(preset.id);
      showToast(`已创建预设「${preset.name}」`);
    } catch (err) {
      pushError('预设与规则', '创建预设失败', err);
    }
  };

  const handleDeletePreset = async () => {
    if (!currentPreset) return;
    if (!window.confirm(`确认删除预设「${currentPreset.name}」？`)) return;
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
      setCollapsedSections((prev) => ({ ...prev, [targetSection]: false }));
      setSubGroupOpenMap((prev) => ({ ...prev, [`${targetSection}::${targetGroup}`]: true }));
      setAddingModule(false);
      setNewMod({
        name: '',
        group: '自定义模块',
        kind: 'toggle',
        radioGroup: '',
        targetAgent: 'writer',
        placement: 'before_history',
        thinkingCheck: '',
        content: '',
      });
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
        setCollapsedSections((prev) => {
          const next = { ...prev };
          for (const cm of copiedMods) next[derivePresetUiSection(cm)] = false;
          return next;
        });
        setSubGroupOpenMap((prev) => {
          const next = { ...prev };
          for (const cm of copiedMods) {
            next[`${derivePresetUiSection(cm)}::${cm.group || '自定义模块'}`] = true;
          }
          return next;
        });
      }
      setStitchOpen(false);
      showToast(`已从其他预设缝合 ${res.copiedIds.length} 条模块`);
    } catch (err) {
      pushError('跨预设缝合', '复制模块失败', err);
    } finally {
      setStitching(false);
    }
  };

  // ==================== Text Rules Helpers（三层统一即时落盘） ====================

  const activeTierRules: TextTransformRule[] = useMemo(() => {
    if (ruleTier === 'global') return globalTextRules;
    if (ruleTier === 'preset') return currentPreset?.textRules || [];
    return targetRuleWpMeta?.textRules || [];
  }, [ruleTier, globalTextRules, currentPreset?.textRules, targetRuleWpMeta?.textRules]);

  const persistTierRules = async (nextRules: TextTransformRule[], toastMsg?: string) => {
    if (ruleTier === 'global') {
      const updated = await api.updateSettings({ globalTextRules: nextRules });
      onGlobalTextRulesSaved(updated.globalTextRules);
      showToast(toastMsg || '已保存全局文本规则');
    } else if (ruleTier === 'preset' && currentPreset) {
      await api.patchPresetMeta(currentPreset.id, { textRules: nextRules });
      await onPresetsRefresh();
      showToast(toastMsg || '已保存预设级文本规则');
    } else if (ruleTier === 'worldpack' && targetRuleWpMeta) {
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
    try {
      new RegExp(editingRule.pattern, editingRule.flags || 'gi');
      return null;
    } catch (err) {
      return err instanceof Error ? err.message : '无效正则表达式';
    }
  }, [editingRule?.pattern, editingRule?.flags]);

  const ruleDirty = useMemo(() => {
    if (!editingRule) return false;
    if (ruleIsNew) return true;
    const saved = activeTierRules.find((r) => r.id === editingRule.id);
    return saved ? JSON.stringify(editingRule) !== JSON.stringify(saved) : true;
  }, [editingRule, ruleIsNew, activeTierRules]);

  const hasAnyDirtyDraft = specDirty || modDirty || ruleDirty;
  const dirtyRef = useRef(hasAnyDirtyDraft);
  dirtyRef.current = hasAnyDirtyDraft;

  useEffect(() => {
    registerDirtyCheck?.(() => dirtyRef.current);
    return () => registerDirtyCheck?.(null);
  }, [registerDirtyCheck]);

  const handleSwitchPreset = (nextId: string) => {
    if (nextId === selectedPresetId) return;
    if (specDirty || modDirty || (ruleTier === 'preset' && ruleDirty)) {
      if (!window.confirm('当前预设有未保存的篇幅规格/模块/规则修改，确认放弃并切换预设？')) {
        return;
      }
    }
    setSelectedPresetId(nextId);
    onSelectedPresetChange?.(nextId);
    if (ruleTier === 'preset') {
      setEditingRule(null);
      setRuleIsNew(false);
    }
  };

  const handleSwitchRuleWorldPack = (nextWpId: string) => {
    if (nextWpId === selectedRuleWpId) return;
    if (ruleTier === 'worldpack' && ruleDirty) {
      if (!window.confirm('当前作品规则有未保存修改，确认放弃并切换作品？')) return;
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

  const modulesBySection = useMemo(() => {
    const map = new Map<PresetUiSectionKey, PresetModule[]>();
    for (const s of SECTION_ORDER) map.set(s.key, []);
    if (!currentPreset) return map;
    for (const m of [...currentPreset.modules].sort((a, b) => a.order - b.order)) {
      map.get(derivePresetUiSection(m))!.push(m);
    }
    return map;
  }, [currentPreset]);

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

  const isSubGroupOpen = (sectionKey: PresetUiSectionKey, groupName: string, mods: PresetModule[]): boolean => {
    if (editingModId && mods.some((m) => m.id === editingModId)) return true;
    const key = `${sectionKey}::${groupName}`;
    if (subGroupOpenMap[key] !== undefined) return subGroupOpenMap[key];
    if (sectionKey === 'beforeStatic') return groupName === '基础叙事协议';
    return true;
  };

  const toggleSubGroup = (sectionKey: PresetUiSectionKey, groupName: string, currentOpen: boolean) => {
    const key = `${sectionKey}::${groupName}`;
    setSubGroupOpenMap((prev) => ({ ...prev, [key]: !currentOpen }));
  };

  const isCurrentPresetActive = Boolean(hasActiveSave && currentPreset && currentPreset.id === activePresetId);

  const openModuleEditor = (m: PresetModule) => {
    setEditingModId(m.id);
    setModDraft(makeModuleDraft(m));
  };

  const renderModuleEditorPanel = (m: PresetModule) => {
    if (!modDraft) return null;
    const isBackend = modDraft.targetAgent === 'options' || modDraft.targetAgent === 'critic';
    return (
      <div className="mt-3 space-y-2.5 border-t pt-3" style={{ borderColor: 'var(--border-subtle)' }}>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <label className="flex flex-col gap-1">
            <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
              模块名称
            </span>
            <input
              value={modDraft.name}
              onChange={(e) => setModDraft({ ...modDraft, name: e.target.value })}
              className="df-input h-7 px-2.5 text-xs"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
              语义分组（二级折叠组名）
            </span>
            <input
              list="df-preset-groups-list"
              value={modDraft.group}
              onChange={(e) => setModDraft({ ...modDraft, group: e.target.value })}
              className="df-input h-7 px-2.5 text-xs"
            />
          </label>
        </div>

        <div className="flex flex-wrap items-end justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex flex-col gap-1">
              <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                目标 Agent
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
                size="xs"
                className="w-40"
                options={Object.entries(AGENT_LABELS).map(([k, v]) => ({ value: k, label: v }))}
              />
            </div>
            {!isBackend && (
              <div className="flex flex-col gap-1">
                <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                  注入位置
                </span>
                <DfSelect
                  value={modDraft.placement}
                  onChange={(val) => setModDraft({ ...modDraft, placement: val as PresetPlacement })}
                  size="xs"
                  className="w-44"
                  options={PLACEMENT_OPTIONS}
                />
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={async () => {
              if (!currentPreset) return;
              if (!window.confirm(`删除模块「${m.name}」？`)) return;
              try {
                await api.deletePresetModule(currentPreset.id, m.id);
                await onPresetsRefresh();
                setEditingModId(null);
                setModDraft(null);
                showToast('已删除模块');
              } catch (err) {
                pushError('预设模块', '删除模块失败', err);
              }
            }}
            className="df-btn-ghost h-7 gap-1 px-2 text-[11px]"
            style={{ color: 'var(--accent-danger)' }}
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>删除模块</span>
          </button>
        </div>

        {!isBackend && (
          <label className="flex flex-col gap-1">
            <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
              落笔自检检查点（可选：模块启用时自动聚合进 {'{{thinking_checklist}}'}）
            </span>
            <input
              value={modDraft.thinkingCheck}
              onChange={(e) => setModDraft({ ...modDraft, thinkingCheck: e.target.value })}
              placeholder="例如：核查台词是否简短且避免连续冒号播音腔"
              className="df-input h-7 px-2.5 text-xs"
            />
          </label>
        )}

        <textarea
          rows={6}
          value={modDraft.content}
          onChange={(e) => setModDraft({ ...modDraft, content: e.target.value })}
          className="df-input w-full p-2.5 font-mono text-xs leading-relaxed"
        />
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={() => {
              setEditingModId(null);
              setModDraft(null);
            }}
            className="df-btn h-7 px-3 text-xs"
          >
            取消
          </button>
          <button
            type="button"
            onClick={async () => {
              if (!currentPreset || !modDraft.name.trim()) return;
              try {
                await api.patchPresetModule(currentPreset.id, m.id, {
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
              }
            }}
            className="df-btn-primary h-7 px-3.5 text-xs"
          >
            保存模块
          </button>
        </div>
      </div>
    );
  };

  return (
    <main className="df-canvas relative flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* 行 1：统一工坊页头（分区切换 + 预设选择器 + 应用/预览Prompt/更多） */}
      <div
        className="df-glass flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-3 py-2 sm:flex-nowrap sm:px-4"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {headerLeading}
          {currentPreset && (
            <div className="relative flex min-w-0 flex-1 items-center sm:max-w-[280px]">
              <DfSelect
                value={currentPreset.id}
                onChange={handleSwitchPreset}
                variant="subtle"
                size="sm"
                prefixIcon={<Sliders className="h-3.5 w-3.5" style={{ color: 'var(--accent-primary)' }} />}
                className="min-w-0 w-full font-medium"
                minMenuWidth={240}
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
                  style={{ background: '#f59e0b' }}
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
              title="按需打开右侧抽屉预览编译后的主笔/导演/选项/质检 Prompt"
            >
              <Eye className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">预览Prompt</span>
            </button>
          )}

          <input ref={fileInputRef} type="file" accept=".json" className="hidden" onChange={handleImportNativeJson} />
          <div className="relative">
            <button
              type="button"
              onClick={() => setMoreMenuOpen((v) => !v)}
              className="df-btn h-8 w-8 p-0 text-xs"
              title="预设管理（新建、复制、导出/导入原生 JSON、删除）"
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
                    <span>新建原生预设</span>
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
                      onClick={() => {
                        setMoreMenuOpen(false);
                        void handleExportPreset();
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-40"
                      style={{ color: 'var(--text-main)' }}
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>{exporting ? '导出中…' : '导出原生 JSON'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    role="menuitem"
                    disabled={importing}
                    onClick={() => {
                      setMoreMenuOpen(false);
                      fileInputRef.current?.click();
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-40"
                    style={{ color: 'var(--accent-primary)' }}
                  >
                    <Upload className="h-3.5 w-3.5" />
                    <span>{importing ? '导入中…' : '导入原生预设 JSON'}</span>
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

      {/* 行 2：固定 2 主页签（消除上下重名“写作预设”） */}
      <div
        role="tablist"
        aria-label="写作预设编辑页签"
        className="df-hscroll flex shrink-0 items-center gap-1 border-b px-3 sm:px-4"
        style={{ background: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
      >
        <button
          type="button"
          role="tab"
          aria-selected={mainTab === 'preset'}
          onClick={() => setMainTab('preset')}
          className="flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-medium transition-colors"
          style={{
            borderColor: mainTab === 'preset' ? 'var(--accent-primary)' : 'transparent',
            color: mainTab === 'preset' ? 'var(--accent-primary)' : 'var(--text-muted)',
          }}
        >
          <Layers className="h-3.5 w-3.5 shrink-0" />
          <span>写作风格与模块</span>
          {(specDirty || modDirty) && (
            <span className="h-1.5 w-1.5 rounded-full" style={{ background: '#f59e0b' }} />
          )}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mainTab === 'rules'}
          onClick={() => setMainTab('rules')}
          className="flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-medium transition-colors"
          style={{
            borderColor: mainTab === 'rules' ? 'var(--accent-primary)' : 'transparent',
            color: mainTab === 'rules' ? 'var(--accent-primary)' : 'var(--text-muted)',
          }}
        >
          <Code2 className="h-3.5 w-3.5 shrink-0" />
          <span>正文排版与净化</span>
          {ruleDirty && (
            <span className="h-1.5 w-1.5 rounded-full" style={{ background: '#f59e0b' }} />
          )}
        </button>
      </div>

      {/* ==================== TAB 1: 写作风格与模块 ==================== */}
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

          <div className="flex-1 overflow-y-auto p-3 sm:p-5">
            <div className="mx-auto max-w-4xl space-y-4 text-xs sm:space-y-5">
              {/* 顶部极简篇幅规格条 + 快捷操作 + 冷热区 Token 预算条 */}
              {specDraft && (
                <section className="df-card space-y-3 p-3.5 sm:p-4" data-testid="preset-spec-bar">
                  <div className="flex flex-wrap items-end justify-between gap-3">
                    <div className="flex flex-wrap items-end gap-3">
                      <label className="flex flex-col gap-1">
                        <span className="flex items-center gap-1.5 text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
                          <span>目标最小字数</span>
                          {specDirty && (
                            <span
                              className="df-pill h-4 px-1.5 text-[9.5px] font-medium"
                              style={{ background: 'rgba(245, 158, 11, 0.14)', color: '#f59e0b' }}
                            >
                              未保存
                            </span>
                          )}
                        </span>
                        <input
                          type="number"
                          min={50}
                          step={100}
                          data-testid="preset-min-chars"
                          value={specDraft.targetMinChars}
                          onChange={(e) =>
                            setSpecDraft({ ...specDraft, targetMinChars: Number(e.target.value) || 50 })
                          }
                          className="df-input h-8 w-32 px-2.5 text-xs"
                        />
                      </label>

                      <label className="flex flex-col gap-1">
                        <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
                          目标上限字数（留空不封顶）
                        </span>
                        <input
                          type="number"
                          min={50}
                          step={100}
                          data-testid="preset-max-chars"
                          value={specDraft.targetMaxChars ?? ''}
                          onChange={(e) =>
                            setSpecDraft({
                              ...specDraft,
                              targetMaxChars: e.target.value ? Number(e.target.value) : undefined,
                            })
                          }
                          placeholder="不封顶"
                          className="df-input h-8 w-36 px-2.5 text-xs"
                        />
                      </label>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        data-testid="preset-stitch-btn"
                        onClick={openStitchModal}
                        className="df-btn h-8 px-2.5 text-xs"
                        title="从其他预设按分组挑选单条或多条模块复制到当前预设"
                      >
                        <GitMerge className="h-3.5 w-3.5" />
                        <span>缝合模块</span>
                      </button>
                      <button
                        type="button"
                        data-testid="preset-export-btn"
                        disabled={exporting}
                        onClick={() => void handleExportPreset()}
                        className="df-btn h-8 px-2.5 text-xs"
                        title="导出为标准造梦工坊原生 PresetDocument v3 JSON"
                      >
                        <Download className="h-3.5 w-3.5" />
                        <span>导出 JSON</span>
                      </button>
                      <button
                        type="button"
                        data-testid="preset-import-btn"
                        disabled={importing}
                        onClick={() => fileInputRef.current?.click()}
                        className="df-btn h-8 px-2.5 text-xs"
                        title="导入标准造梦工坊原生 PresetDocument v3 JSON"
                      >
                        <Upload className="h-3.5 w-3.5" />
                        <span>{importing ? '导入中…' : '导入 JSON'}</span>
                      </button>
                    </div>
                  </div>

                  {/* 冷热区 Token 预算条 */}
                  <div
                    className="flex flex-wrap items-center justify-between gap-2 border-t pt-2.5 text-[11px]"
                    style={{ borderColor: 'var(--border-subtle)' }}
                    data-testid="preset-token-budget"
                  >
                    <div className="df-tabular flex flex-wrap items-center gap-x-3 gap-y-1 font-mono">
                      <span style={{ color: 'var(--accent-secondary)' }}>
                        前置冷区 ~{formatTokens(coldHotTokenStats.coldTok)} tok（缓存）
                      </span>
                      <span style={{ color: 'var(--text-muted)' }}>·</span>
                      <span
                        style={{
                          color: coldHotTokenStats.hotTok > 2500 ? '#d97706' : 'var(--accent-primary)',
                        }}
                      >
                        后置热区 ~{formatTokens(coldHotTokenStats.hotTok)} tok
                        <span className="ml-1 opacity-75">
                          (背景 ~{formatTokens(coldHotTokenStats.afterTok)} + 临笔 ~{formatTokens(coldHotTokenStats.postTok)})
                        </span>
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {coldHotTokenStats.hotTok > 2500 && (
                        <span
                          className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10.5px] font-medium"
                          style={{ background: 'rgba(245, 158, 11, 0.14)', color: '#d97706' }}
                        >
                          <AlertTriangle className="h-3 w-3 shrink-0" />
                          <span>后置热区超 2,500 tok，建议精简以聚焦高权重纪律</span>
                        </span>
                      )}
                      {coldHotTokenStats.hasThoughtchain && (
                        <span
                          className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10.5px]"
                          style={{ background: 'rgba(245, 158, 11, 0.12)', color: '#d97706' }}
                        >
                          <AlertTriangle className="h-3 w-3 shrink-0" />
                          <span>已开启显式 &lt;Thoughtchain&gt;（原生推理模型慎防双重思考）</span>
                        </span>
                      )}
                    </div>
                  </div>
                </section>
              )}

              {/* 模块总览与新增按钮 */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold" style={{ color: 'var(--text-secondary)' }}>
                  写作模块调音台（共 {currentPreset.modules.length} 条 · 已启用{' '}
                  {currentPreset.modules.filter((m) => m.enabled).length} 条 · 开关改动即时落盘）
                </span>
                <button
                  type="button"
                  data-testid="preset-add-module-btn"
                  onClick={() => setAddingModule((v) => !v)}
                  className="df-btn h-8 px-3 text-xs"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>新增模块</span>
                </button>
              </div>

              {addingModule && (
                <div
                  className="df-card df-fade-in space-y-3 p-4"
                  style={{ borderColor: 'var(--border-strong)' }}
                  data-testid="preset-add-module-form"
                >
                  <div className="font-semibold" style={{ color: 'var(--accent-primary)' }}>
                    新建自定义预设模块
                  </div>
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                    <label className="flex flex-col gap-1 sm:col-span-2">
                      <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                        模块名称
                      </span>
                      <input
                        value={newMod.name}
                        onChange={(e) => setNewMod({ ...newMod, name: e.target.value })}
                        placeholder="如：冷冽短句强化 / 特定叙事视角"
                        className="df-input h-8 px-2.5 text-xs"
                      />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                        语义分组
                      </span>
                      <input
                        list="df-preset-groups-list"
                        value={newMod.group}
                        onChange={(e) => setNewMod({ ...newMod, group: e.target.value })}
                        placeholder="自定义模块"
                        className="df-input h-8 px-2.5 text-xs"
                      />
                    </label>
                    <div className="flex flex-col gap-1">
                      <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                        模块类型
                      </span>
                      <DfSelect
                        value={newMod.kind}
                        onChange={(val) =>
                          setNewMod({ ...newMod, kind: val as 'toggle' | 'radio' })
                        }
                        size="sm"
                        className="w-full"
                        options={[
                          { value: 'toggle', label: '独立开关 (Toggle)' },
                          { value: 'radio', label: '单选组项 (Radio)' },
                        ]}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                    {newMod.kind === 'radio' && (
                      <label className="flex flex-col gap-1">
                        <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                          所属单选组名（可复用已有组或新建）
                        </span>
                        <input
                          list="df-preset-radiogroups-list"
                          value={newMod.radioGroup}
                          onChange={(e) => setNewMod({ ...newMod, radioGroup: e.target.value })}
                          placeholder="例如：主文风 / 叙事节奏"
                          className="df-input h-8 px-2.5 text-xs"
                        />
                      </label>
                    )}
                    <div className="flex flex-col gap-1">
                      <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                        目标 Agent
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
                        options={Object.entries(AGENT_LABELS).map(([k, v]) => ({
                          value: k,
                          label: v,
                        }))}
                      />
                    </div>
                    {newMod.targetAgent !== 'options' && newMod.targetAgent !== 'critic' && (
                      <div className="flex flex-col gap-1">
                        <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                          注入位置
                        </span>
                        <DfSelect
                          value={newMod.placement}
                          onChange={(val) =>
                            setNewMod({ ...newMod, placement: val as PresetPlacement })
                          }
                          size="sm"
                          className="w-full"
                          options={PLACEMENT_OPTIONS}
                        />
                      </div>
                    )}
                  </div>

                  {newMod.targetAgent !== 'options' && newMod.targetAgent !== 'critic' && (
                    <label className="flex flex-col gap-1">
                      <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                        落笔自检检查点（可选：启用时自动汇总进 {'{{thinking_checklist}}'}）
                      </span>
                      <input
                        value={newMod.thinkingCheck}
                        onChange={(e) => setNewMod({ ...newMod, thinkingCheck: e.target.value })}
                        placeholder="留空则不增加检查项"
                        className="df-input h-8 px-2.5 text-xs"
                      />
                    </label>
                  )}

                  <textarea
                    rows={4}
                    value={newMod.content}
                    onChange={(e) => setNewMod({ ...newMod, content: e.target.value })}
                    placeholder="模块提示词正文（可使用 {{protagonist}} / {{companion}} / {{thinking_checklist}}；后置热区支持 {{random::A::B}}）"
                    className="df-input w-full p-2.5 font-mono text-xs"
                  />
                  <div className="flex justify-end gap-2">
                    <button type="button" onClick={() => setAddingModule(false)} className="df-btn px-3 py-1">
                      取消
                    </button>
                    <button
                      type="button"
                      disabled={!newMod.name.trim() || (newMod.kind === 'radio' && !newMod.radioGroup.trim())}
                      onClick={() => void handleAddModule()}
                      className="df-btn-primary px-3.5 py-1 disabled:opacity-45"
                    >
                      添加模块
                    </button>
                  </div>
                </div>
              )}

              {/* 4 大注入位分区（由 targetAgent + placement 派生）+ group 二级折叠 */}
              {SECTION_ORDER.map((sectionDef) => {
                const list = modulesBySection.get(sectionDef.key) || [];
                const subGroups = groupSectionBySemanticGroup(list);
                const enabledCount = list.filter((m) => m.enabled).length;
                const collapsed = Boolean(collapsedSections[sectionDef.key]);
                return (
                  <section
                    key={sectionDef.key}
                    className="df-card overflow-hidden"
                    data-preset-section={sectionDef.key}
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setCollapsedSections((prev) => ({
                          ...prev,
                          [sectionDef.key]: !prev[sectionDef.key],
                        }))
                      }
                      aria-expanded={!collapsed}
                      className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left transition-colors"
                      style={{ background: 'var(--bg-elevated)' }}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          {collapsed ? (
                            <ChevronRight className="h-4 w-4 shrink-0" />
                          ) : (
                            <ChevronDown className="h-4 w-4 shrink-0" />
                          )}
                          <span className="font-bold">{sectionDef.title}</span>
                          <span
                            className="rounded-full px-2 py-0.5 text-[10px] font-medium"
                            style={{ background: sectionDef.badgeBg, color: sectionDef.badgeColor }}
                          >
                            {sectionDef.badge}
                          </span>
                        </div>
                        <div className="mt-0.5 pl-6 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                          {sectionDef.desc}
                        </div>
                      </div>
                      <span className="df-tabular shrink-0 font-mono text-[11px]" style={{ color: 'var(--text-muted)' }}>
                        {enabledCount}/{list.length} 已启用
                      </span>
                    </button>

                    {!collapsed && (
                      <div className="space-y-2.5 p-3">
                        {subGroups.length === 0 ? (
                          <div className="py-3 text-center text-[11px]" style={{ color: 'var(--text-muted)' }}>
                            此注入位暂无模块（可通过“新增模块”或编辑模块切换注入位置放入）
                          </div>
                        ) : (
                          subGroups.map((bucket) => {
                            const subOpen = isSubGroupOpen(sectionDef.key, bucket.groupName, bucket.modules);
                            const subEnabled = bucket.modules.filter((m) => m.enabled).length;
                            const showSubHeader = subGroups.length > 1 || sectionDef.key === 'beforeStatic';
                            const toggleSiblingIds = bucket.items
                              .filter((it): it is { kind: 'module'; module: PresetModule } => it.kind === 'module')
                              .map((it) => it.module.id);

                            return (
                              <div
                                key={`${sectionDef.key}__${bucket.groupName}`}
                                className={showSubHeader ? 'rounded-xl border' : 'space-y-2'}
                                style={showSubHeader ? { borderColor: 'var(--border-subtle)' } : undefined}
                                data-preset-subgroup={bucket.groupName}
                              >
                                {showSubHeader && (
                                  <button
                                    type="button"
                                    onClick={() => toggleSubGroup(sectionDef.key, bucket.groupName, subOpen)}
                                    aria-expanded={subOpen}
                                    className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-[11.5px] font-semibold transition-colors hover:bg-[var(--bg-hover)]"
                                    style={{
                                      color: 'var(--text-main)',
                                      background: subOpen ? 'var(--bg-app)' : 'transparent',
                                      borderTopLeftRadius: 'inherit',
                                      borderTopRightRadius: 'inherit',
                                      borderBottomLeftRadius: subOpen ? 0 : 'inherit',
                                      borderBottomRightRadius: subOpen ? 0 : 'inherit',
                                    }}
                                  >
                                    <span className="flex min-w-0 items-center gap-1.5">
                                      {subOpen ? (
                                        <ChevronDown className="h-3.5 w-3.5 shrink-0 opacity-70" />
                                      ) : (
                                        <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-70" />
                                      )}
                                      <span className="truncate">{bucket.groupName}</span>
                                      {bucket.modules.some((m) => m.targetAgent === 'director') && (
                                        <span
                                          className="rounded px-1.5 py-0.5 text-[9.5px] font-medium"
                                          style={{
                                            background: 'var(--accent-secondary-soft)',
                                            color: 'var(--accent-secondary)',
                                          }}
                                        >
                                          主笔 & 深谋导演共享
                                        </span>
                                      )}
                                    </span>
                                    <span className="df-tabular shrink-0 font-mono text-[10.5px] font-normal" style={{ color: 'var(--text-muted)' }}>
                                      {subEnabled}/{bucket.modules.length}
                                    </span>
                                  </button>
                                )}

                                {subOpen && (
                                  <div className={showSubHeader ? 'space-y-2 p-2.5' : 'space-y-2'}>
                                    {bucket.items.map((entry) => {
                                      if (entry.kind === 'radio_group') {
                                        const activeRadio = entry.modules.find((m) => m.enabled) || null;
                                        const editingRadio =
                                          entry.modules.find((m) => m.id === editingModId) || null;
                                        const defaultEditTarget = activeRadio || entry.modules[0];
                                        return (
                                          <div
                                            key={`rg_${entry.group}`}
                                            className="df-surface space-y-2.5 p-3"
                                            data-radio-group={entry.group}
                                          >
                                            <div className="flex flex-wrap items-center justify-between gap-2">
                                              <div className="flex flex-wrap items-center gap-2">
                                                <span className="text-[11px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                                                  {entry.group}
                                                </span>
                                                <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                                                  可全关交由世界包决定
                                                </span>
                                                {activeRadio ? (
                                                  <span className="df-tabular font-mono text-[10px]" style={{ color: 'var(--text-muted)' }}>
                                                    ~{formatTokens(estimateTokens(activeRadio.content))} tok
                                                  </span>
                                                ) : (
                                                  <span
                                                    className="rounded px-1.5 py-0.5 text-[10px]"
                                                    style={{ background: 'var(--bg-page)', color: 'var(--text-muted)' }}
                                                  >
                                                    已全关
                                                  </span>
                                                )}
                                              </div>
                                              {defaultEditTarget && (
                                                <button
                                                  type="button"
                                                  onClick={() => {
                                                    if (editingRadio) {
                                                      setEditingModId(null);
                                                      setModDraft(null);
                                                    } else {
                                                      openModuleEditor(defaultEditTarget);
                                                    }
                                                  }}
                                                  className="df-btn-ghost h-6 gap-1 px-2 text-[11px]"
                                                >
                                                  <span>{editingRadio ? '收起' : '编辑文案'}</span>
                                                  {editingRadio ? (
                                                    <ChevronDown className="h-3 w-3" />
                                                  ) : (
                                                    <ChevronRight className="h-3 w-3" />
                                                  )}
                                                </button>
                                              )}
                                            </div>

                                            <div className="flex flex-wrap gap-1.5">
                                              {entry.modules.map((m) => {
                                                const picked = m.enabled;
                                                return (
                                                  <button
                                                    key={m.id}
                                                    type="button"
                                                    data-radio-option={m.id}
                                                    aria-pressed={picked}
                                                    onClick={async () => {
                                                      try {
                                                        await api.patchPresetModule(currentPreset.id, m.id, {
                                                          enabled: !picked,
                                                        });
                                                        await onPresetsRefresh();
                                                        if (editingModId && entry.modules.some((x) => x.id === editingModId)) {
                                                          openModuleEditor(m);
                                                        }
                                                        showToast(picked ? `已关闭「${entry.group}」` : `已切换为「${m.name}」`);
                                                      } catch (err) {
                                                        pushError('预设模块', '切换单选模块失败', err);
                                                      }
                                                    }}
                                                    className="df-pill h-7 px-3 text-xs font-medium transition-colors"
                                                    style={{
                                                      background: picked ? 'var(--accent-primary)' : 'var(--bg-page)',
                                                      color: picked
                                                        ? 'var(--accent-primary-contrast)'
                                                        : 'var(--text-secondary)',
                                                      border: picked
                                                        ? '1px solid transparent'
                                                        : '1px solid var(--border-subtle)',
                                                    }}
                                                    title={picked ? '再次点击可关闭此单选组（交由世界包决定）' : `点击启用「${m.name}」`}
                                                  >
                                                    {m.name}
                                                  </button>
                                                );
                                              })}
                                            </div>

                                            {editingRadio && (
                                              <div>
                                                {entry.modules.length > 1 && (
                                                  <div className="mt-2 flex flex-wrap items-center gap-1 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                                                    <span>切换编辑项：</span>
                                                    {entry.modules.map((opt) => (
                                                      <button
                                                        key={opt.id}
                                                        type="button"
                                                        onClick={() => openModuleEditor(opt)}
                                                        className="rounded px-1.5 py-0.5 transition-colors"
                                                        style={{
                                                          background:
                                                            editingRadio.id === opt.id
                                                              ? 'var(--accent-primary-soft)'
                                                              : 'transparent',
                                                          color:
                                                            editingRadio.id === opt.id
                                                              ? 'var(--accent-primary)'
                                                              : 'var(--text-muted)',
                                                        }}
                                                      >
                                                        {opt.name}
                                                      </button>
                                                    ))}
                                                  </div>
                                                )}
                                                {renderModuleEditorPanel(editingRadio)}
                                              </div>
                                            )}
                                          </div>
                                        );
                                      }

                                      const m = entry.module;
                                      const isOpen = editingModId === m.id;
                                      const sibIdx = toggleSiblingIds.indexOf(m.id);
                                      return (
                                        <div
                                          key={m.id}
                                          className="df-surface px-3 py-2.5 transition-opacity"
                                          style={{ opacity: m.enabled || isOpen ? 1 : 0.62 }}
                                          data-preset-module={m.id}
                                        >
                                          <div className="flex items-center justify-between gap-2">
                                            <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5">
                                              <input
                                                type="checkbox"
                                                checked={m.enabled}
                                                onChange={async (e) => {
                                                  try {
                                                    await api.patchPresetModule(currentPreset.id, m.id, {
                                                      enabled: e.target.checked,
                                                    });
                                                    await onPresetsRefresh();
                                                    showToast('已自动保存');
                                                  } catch (err) {
                                                    pushError('预设模块', '切换模块启用状态失败', err);
                                                  }
                                                }}
                                              />
                                              <span className="truncate text-xs font-medium" style={{ color: 'var(--text-main)' }}>
                                                {m.name}
                                              </span>
                                              {m.targetAgent === 'director' && !showSubHeader && (
                                                <span
                                                  className="df-badge h-4.5 shrink-0 px-1.5 text-[9.5px]"
                                                  style={{
                                                    background: 'var(--accent-secondary-soft)',
                                                    color: 'var(--accent-secondary)',
                                                  }}
                                                >
                                                  导演共享
                                                </span>
                                              )}
                                              {m.thinkingCheck && (
                                                <span
                                                  className="df-badge hidden h-4.5 shrink-0 px-1.5 text-[9.5px] sm:inline-flex"
                                                  style={{
                                                    background: 'var(--accent-primary-soft)',
                                                    color: 'var(--accent-primary)',
                                                  }}
                                                  title={`落笔自检检查点：${m.thinkingCheck}`}
                                                >
                                                  自检点
                                                </span>
                                              )}
                                            </label>

                                            <div className="flex shrink-0 items-center gap-1">
                                              <span
                                                className="df-tabular mr-1 font-mono text-[10.5px]"
                                                style={{ color: 'var(--text-muted)' }}
                                              >
                                                ~{formatTokens(estimateTokens(m.content))} tok
                                              </span>
                                              {toggleSiblingIds.length > 1 && (
                                                <div className="flex items-center">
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
                                                    onClick={() => void handleMoveModule(m.id, 'down', toggleSiblingIds)}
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
                                                onClick={() => {
                                                  if (isOpen) {
                                                    setEditingModId(null);
                                                    setModDraft(null);
                                                  } else {
                                                    openModuleEditor(m);
                                                  }
                                                }}
                                                className="df-btn-ghost h-7 gap-1 px-2 text-[11px]"
                                              >
                                                <span>{isOpen ? '收起' : '编辑'}</span>
                                                {isOpen ? (
                                                  <ChevronDown className="h-3 w-3" />
                                                ) : (
                                                  <ChevronRight className="h-3 w-3" />
                                                )}
                                              </button>
                                            </div>
                                          </div>

                                          {isOpen && renderModuleEditorPanel(m)}
                                        </div>
                                      );
                                    })}
                                  </div>
                                )}
                              </div>
                            );
                          })
                        )}
                      </div>
                    )}
                  </section>
                );
              })}
            </div>
          </div>

          {/* 仅在篇幅规格变脏时浮现吸底保存条 */}
          {specDirty && specDraft && (
            <div
              data-testid="preset-spec-savebar"
              className="df-glass flex shrink-0 flex-wrap items-center justify-between gap-2 border-t px-4 py-2.5 text-xs sm:px-6"
              style={{ borderColor: 'var(--border-strong)' }}
            >
              <div className="flex items-center gap-2">
                <span className="h-2 w-2 rounded-full" style={{ background: '#f59e0b' }} />
                <span className="font-medium">篇幅字数规格有未保存修改</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={savingSpec}
                  onClick={() => setSpecDraft(structuredClone(savedSpecBaseline))}
                  className="df-btn h-8 px-3 text-xs"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>放弃更改</span>
                </button>
                <button
                  type="button"
                  disabled={savingSpec}
                  onClick={() => void handleSaveSpec()}
                  className="df-btn-primary h-8 px-4 text-xs"
                >
                  <Save className="h-3.5 w-3.5" />
                  <span>{savingSpec ? '保存中…' : '保存规格'}</span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ==================== TAB 2: 正文排版与净化（三层同屏 + 指定作品显式选择器，根治 BUG-2） ==================== */}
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
            {/* 左列：三层切换 + 指定作品选择器 + 规则列表 */}
            <div
              className={`${
                isMobile
                  ? mobileRuleView === 'list'
                    ? 'flex w-full flex-1 flex-col overflow-hidden'
                    : 'hidden'
                  : 'flex w-[380px] shrink-0 flex-col border-r'
              }`}
              style={{ background: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
            >
              <div className="space-y-2.5 border-b p-3.5" style={{ borderColor: 'var(--border-subtle)' }}>
                <div className="grid grid-cols-3 gap-1 text-[11px]" role="tablist" aria-label="规则生效层级">
                  {(
                    [
                      ['global', `全局 (${globalTextRules.length})`],
                      ['preset', `当前预设 (${currentPreset?.textRules?.length || 0})`],
                      ['worldpack', `指定作品 (${targetRuleWpMeta?.textRules?.length || 0})`],
                    ] as const
                  ).map(([k, label]) => (
                    <button
                      key={k}
                      type="button"
                      role="tab"
                      aria-selected={ruleTier === k}
                      onClick={() => {
                        if (k === ruleTier) return;
                        if (ruleDirty && !window.confirm('当前规则有未保存修改，确认放弃并切换层级？')) return;
                        setRuleTier(k);
                        setEditingRule(null);
                        setRuleIsNew(false);
                      }}
                      className="rounded-lg px-1 py-1.5 font-medium transition-colors"
                      style={{
                        background: ruleTier === k ? 'var(--accent-primary-soft)' : 'var(--bg-elevated)',
                        color: ruleTier === k ? 'var(--accent-primary)' : 'var(--text-muted)',
                      }}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {ruleTier === 'preset' && currentPreset && (
                  <div className="truncate text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                    归属预设：<strong style={{ color: 'var(--text-secondary)' }}>{currentPreset.name}</strong>
                  </div>
                )}

                {ruleTier === 'worldpack' && (
                  <div className="space-y-1" data-testid="rules-worldpack-picker">
                    <div className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                      目标作品（默认跟随创作工坊选中作品，无存档亦可编辑）
                    </div>
                    <DfSelect
                      value={selectedRuleWpId}
                      onChange={handleSwitchRuleWorldPack}
                      options={worldpacks.map((w) => ({
                        value: w.id,
                        label: w.title,
                        badge: `${w.entityCount}词条`,
                      }))}
                      placeholder="选择目标世界包"
                      size="sm"
                      className="w-full"
                    />
                  </div>
                )}

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={ruleTier === 'worldpack' && !targetRuleWpMeta}
                    onClick={() => {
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
                    }}
                    className="df-btn-primary h-8 flex-1 text-xs"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>在此层级新增规则</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setTesterOpen((v) => !v);
                      if (isMobile && !testerOpen) setMobileRuleView('editor');
                    }}
                    className="df-btn h-8 shrink-0 px-2.5 text-xs"
                    style={
                      testerOpen
                        ? { background: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' }
                        : undefined
                    }
                    title="展开或收起三层合并实时测试台"
                  >
                    <FlaskConical className="h-3.5 w-3.5" />
                    <span>测试规则</span>
                  </button>
                </div>
              </div>

              <div className="flex-1 space-y-2 overflow-y-auto p-3 text-xs">
                {ruleTier === 'worldpack' && loadingRuleWp ? (
                  <div className="py-8 text-center text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    正在读取作品文本规则…
                  </div>
                ) : activeTierRules.length === 0 ? (
                  <div className="py-8 text-center text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    当前层级暂无自定义规则（三层合并共生效 {mergedAllRules.filter((r) => r.enabled).length} 条规则）。
                  </div>
                ) : (
                  activeTierRules.map((r) => {
                    const sm = SCOPE_META[r.scope];
                    const selected = editingRule?.id === r.id;
                    return (
                      <div
                        key={r.id}
                        onClick={() => {
                          if (
                            editingRule?.id !== r.id &&
                            ruleDirty &&
                            !window.confirm('当前规则有未保存修改，确认放弃并切换？')
                          ) {
                            return;
                          }
                          setRuleIsNew(false);
                          setEditingRule(structuredClone(r));
                          if (isMobile) setMobileRuleView('editor');
                        }}
                        className="cursor-pointer rounded-xl p-3 transition-colors"
                        style={{
                          background: selected ? 'var(--accent-primary-soft)' : 'var(--bg-elevated)',
                          opacity: r.enabled ? 1 : 0.52,
                        }}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-2">
                            <input
                              type="checkbox"
                              checked={r.enabled}
                              onClick={(e) => e.stopPropagation()}
                              onChange={async (e) => {
                                try {
                                  const next = activeTierRules.map((x) =>
                                    x.id === r.id ? { ...x, enabled: e.target.checked } : x,
                                  );
                                  await persistTierRules(next, '已自动保存');
                                } catch (err) {
                                  pushError('正文规则', '切换规则开关失败', err);
                                }
                              }}
                            />
                            <span className="truncate font-semibold">{r.name}</span>
                          </div>
                          <span
                            className="df-badge h-5 shrink-0 px-1.5 text-[9.5px] font-medium"
                            style={{ background: sm.bg, color: sm.color }}
                          >
                            {sm.label}
                          </span>
                        </div>
                        <div className="mt-1.5 truncate font-mono text-[10px]" style={{ color: 'var(--text-muted)' }}>
                          /{r.pattern}/{r.flags || 'gi'}
                        </div>
                        {r.component && (
                          <div className="mt-1 text-[10px]" style={{ color: 'var(--accent-secondary)' }}>
                            样式：{r.component}
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            {/* 右列：规则编辑器 + 默认折叠的实时测试台 */}
            <div
              className={`${
                isMobile
                  ? mobileRuleView === 'editor'
                    ? 'flex-1 overflow-y-auto p-3'
                    : 'hidden'
                  : 'flex-1 overflow-y-auto p-5'
              }`}
            >
              <div className="mx-auto max-w-5xl space-y-5 text-xs">
                {editingRule ? (
                  <section
                    className="df-card df-fade-in space-y-3 p-3.5 sm:p-4"
                    style={{ borderColor: 'var(--border-strong)' }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-bold" style={{ color: 'var(--accent-primary)' }}>
                          {ruleIsNew ? '新建规则' : `编辑规则：${editingRule.name}`}
                        </span>
                        {ruleDirty && (
                          <span
                            className="df-pill h-5 px-2 text-[10px] font-medium"
                            style={{ background: 'rgba(245, 158, 11, 0.14)', color: '#f59e0b' }}
                          >
                            未保存
                          </span>
                        )}
                      </div>
                      <div className="flex gap-2">
                        {!ruleIsNew && (
                          <button
                            type="button"
                            onClick={async () => {
                              if (!window.confirm(`删除规则「${editingRule.name}」？`)) return;
                              try {
                                await persistTierRules(
                                  activeTierRules.filter((x) => x.id !== editingRule.id),
                                  '已删除规则',
                                );
                                setEditingRule(null);
                                if (isMobile) setMobileRuleView('list');
                              } catch (err) {
                                pushError('正文规则', '删除规则失败', err);
                              }
                            }}
                            className="df-btn px-2.5 py-1 text-xs"
                            style={{ color: 'var(--accent-danger)' }}
                            aria-label="删除规则"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={Boolean(regexValidationError)}
                          onClick={async () => {
                            try {
                              const exists = activeTierRules.some((x) => x.id === editingRule.id);
                              const next = exists
                                ? activeTierRules.map((x) => (x.id === editingRule.id ? editingRule : x))
                                : [...activeTierRules, editingRule];
                              await persistTierRules(next);
                              setRuleIsNew(false);
                            } catch (err) {
                              pushError('正文规则', '保存规则失败', err);
                            }
                          }}
                          className="df-btn-primary px-3.5 py-1.5 text-xs"
                        >
                          <Save className="h-3.5 w-3.5" />
                          <span>保存规则</span>
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                      <input
                        value={editingRule.name}
                        onChange={(e) => setEditingRule({ ...editingRule, name: e.target.value })}
                        placeholder="规则名称"
                        className="df-input h-8 px-3 text-xs"
                      />
                      <DfSelect
                        value={editingRule.scope}
                        onChange={(val) =>
                          setEditingRule({ ...editingRule, scope: val as TextRuleScope })
                        }
                        size="sm"
                        className="w-full"
                        options={[
                          { value: 'on_store', label: '入库清理 · 保存前去除多余标签' },
                          { value: 'for_prompt', label: '对 AI 隐藏 · 回顾前情时过滤' },
                          { value: 'for_display', label: '阅读美化 · 渲染为排版卡片' },
                        ]}
                      />
                      <div className="flex gap-2">
                        <input
                          value={editingRule.flags || 'gi'}
                          onChange={(e) => setEditingRule({ ...editingRule, flags: e.target.value })}
                          placeholder="匹配标志 (gi)"
                          className="df-input h-8 w-24 px-2.5 font-mono text-xs"
                        />
                        <input
                          type="number"
                          value={editingRule.order ?? 50}
                          onChange={(e) =>
                            setEditingRule({ ...editingRule, order: Number(e.target.value) || 50 })
                          }
                          placeholder="排序"
                          className="df-input h-8 flex-1 px-2.5 text-xs"
                        />
                      </div>
                    </div>

                    <div>
                      <input
                        value={editingRule.pattern}
                        onChange={(e) => setEditingRule({ ...editingRule, pattern: e.target.value })}
                        placeholder="匹配正则表达式"
                        className="df-input w-full px-3 py-1.5 font-mono text-xs"
                      />
                      {regexValidationError && (
                        <div className="mt-1 text-[11px]" style={{ color: 'var(--accent-danger)' }}>
                          正则语法错误：{regexValidationError}
                        </div>
                      )}
                    </div>

                    {editingRule.scope !== 'for_display' ? (
                      <input
                        value={editingRule.replacement ?? ''}
                        onChange={(e) => setEditingRule({ ...editingRule, replacement: e.target.value })}
                        placeholder="替换为（留空即删除匹配内容，支持 $1 $2）"
                        className="df-input w-full px-3 py-1.5 font-mono text-xs"
                      />
                    ) : (
                      <div className="space-y-2.5">
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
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
                            options={[
                              { value: 'scene_banner', label: '定场横幅' },
                              { value: 'system_callout', label: '系统批注条' },
                              { value: 'info_card', label: '情报卡片' },
                              { value: 'chat_bubble', label: '通讯气泡' },
                              { value: 'letter', label: '书信便笺' },
                              { value: 'collapsible', label: '折叠附录' },
                              { value: 'sandbox_html', label: '自定义 HTML 卡片' },
                            ]}
                          />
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
                            placeholder="标题模板 (如 $1)"
                            className="df-input h-8 px-2.5 font-mono text-xs"
                          />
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
                            placeholder="正文模板 (如 $2)"
                            className="df-input h-8 px-2.5 font-mono text-xs"
                          />
                        </div>
                        {editingRule.component === 'sandbox_html' && (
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
                            placeholder="隔离沙盒 HTML 模板（如 <div style='color:#22d3ee'>$2</div>）"
                            className="df-input w-full p-2.5 font-mono text-xs"
                          />
                        )}
                        <input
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
                          placeholder="导出纯文本时的替代格式（如 > **[$1]**\n> $2）"
                          className="df-input w-full px-3 py-1.5 font-mono text-xs"
                        />
                      </div>
                    )}
                  </section>
                ) : (
                  <div className="df-card flex flex-col items-center gap-2 py-12 text-center" style={{ color: 'var(--text-muted)' }}>
                    <div>从左侧选择一条正文排版/净化规则进行编辑，或点击「在此层级新增规则」。</div>
                    <div className="text-[11px]">
                      三层规则叠加生效：全局 ({globalTextRules.length}) + 当前预设 ({currentPreset?.textRules?.length || 0}) +
                      作品「{targetRuleWpMeta?.title || '未选'}」({targetRuleWpMeta?.textRules?.length || 0})
                    </div>
                  </div>
                )}

                {/* 实时效果测试台（默认收起，点击「测试规则」或下方栏展开） */}
                <section className="df-card overflow-hidden">
                  <div
                    className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-3 sm:px-4"
                    style={{
                      background: 'var(--bg-elevated)',
                      borderBottom: testerOpen ? '1px solid var(--border-subtle)' : undefined,
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => setTesterOpen((v) => !v)}
                      aria-expanded={testerOpen}
                      className="flex items-center gap-1.5 font-bold"
                      style={{ color: 'var(--accent-primary)' }}
                    >
                      {testerOpen ? (
                        <ChevronDown className="h-4 w-4 shrink-0" />
                      ) : (
                        <ChevronRight className="h-4 w-4 shrink-0" />
                      )}
                      <FlaskConical className="h-4 w-4 shrink-0" />
                      <span>实时效果测试台</span>
                      <span className="font-normal text-[11px]" style={{ color: 'var(--text-muted)' }}>
                        （合并生效 {mergedAllRules.filter((r) => r.enabled).length} 条规则）
                      </span>
                    </button>

                    {testerOpen && (
                      <div className="df-hscroll flex gap-1">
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
                            onClick={() => setTestView(k)}
                            className="shrink-0 rounded-lg px-2.5 py-1 text-[11px] font-medium"
                            style={{
                              background: testView === k ? 'var(--accent-primary-soft)' : 'var(--bg-page)',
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
                      <div className="p-3.5 sm:p-4">
                        <div className="mb-1.5 text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
                          测试输入文本（可粘贴模型原始输出）
                        </div>
                        <textarea
                          rows={isMobile ? 8 : 13}
                          value={testInput}
                          onChange={(e) => setTestInput(e.target.value)}
                          className="df-input w-full p-3 font-mono text-xs leading-relaxed"
                        />
                      </div>
                      <div className="p-3.5 sm:p-4">
                        <div className="mb-1.5 text-[11px] font-medium" style={{ color: 'var(--accent-secondary)' }}>
                          输出结果（全局 + 预设 + {targetRuleWpMeta?.title || '作品'}）
                        </div>
                        {testView === 'display' ? (
                          <div className="df-surface max-h-[340px] overflow-y-auto p-3.5 sm:p-4">
                            <ProseRenderer
                              prose={testOutputs.afterStore}
                              explicitSkills={targetRuleWpMeta?.explicitSkills}
                              textRules={mergedAllRules}
                              uiExtensions={targetRuleWpMeta?.uiExtensions}
                              colorMode={colorMode}
                            />
                          </div>
                        ) : (
                          <pre className="df-surface max-h-[340px] overflow-auto whitespace-pre-wrap p-3 font-mono text-xs leading-relaxed">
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
        </div>
      )}

      {/* 按需抽屉：Prompt 编译预览（含 5 格三明治拓扑条 + 三段编译块 + 聚合思考自检清单） */}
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
              <div className="border-b px-4 py-3" style={{ borderColor: 'var(--border-subtle)' }}>
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-bold" style={{ color: 'var(--accent-primary)' }}>
                    三段编译 Prompt 预览 · {currentPreset.name}
                  </div>
                  <button
                    type="button"
                    onClick={() => setPreviewOpen(false)}
                    className="df-btn-ghost h-7 w-7 p-0"
                    aria-label="关闭 Prompt 预览"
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
                      {ag === 'writer' ? '主笔' : ag === 'director' ? '导演' : ag === 'options' ? '选项' : '质检'}
                    </button>
                  ))}
                </div>

                {/* 5 格上下文三明治拓扑条（点击高亮并跳转至对应编译块） */}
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
                    className="rounded-md px-2 py-1 font-semibold transition-colors"
                    style={{
                      background:
                        previewHighlight === 'before'
                          ? 'var(--accent-secondary)'
                          : 'var(--accent-secondary-soft)',
                      color:
                        previewHighlight === 'before' ? '#fff' : 'var(--accent-secondary)',
                    }}
                  >
                    L0 前置冷区
                  </button>
                  <span style={{ color: 'var(--text-muted)' }}>→</span>
                  <span
                    className="rounded-md border px-1.5 py-1"
                    style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
                  >
                    世界包与历史
                  </span>
                  <span style={{ color: 'var(--text-muted)' }}>→</span>
                  <button
                    type="button"
                    onClick={() => {
                      setPreviewHighlight('after');
                      previewAfterRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                    }}
                    className="rounded-md px-2 py-1 font-semibold transition-colors"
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
                    L2 后置背景
                  </button>
                  <span style={{ color: 'var(--text-muted)' }}>→</span>
                  <span
                    className="rounded-md border px-1.5 py-1"
                    style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
                  >
                    玩家行动
                  </span>
                  <span style={{ color: 'var(--text-muted)' }}>→</span>
                  <button
                    type="button"
                    onClick={() => {
                      setPreviewHighlight('post');
                      previewPostRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                    }}
                    className="rounded-md px-2 py-1 font-semibold transition-colors"
                    style={{
                      background:
                        previewHighlight === 'post'
                          ? 'var(--accent-danger)'
                          : 'var(--accent-danger-soft)',
                      color: previewHighlight === 'post' ? '#fff' : 'var(--accent-danger)',
                    }}
                  >
                    L2 临笔锚定+自检
                  </button>
                </div>

                {coldHotTokenStats.hasThoughtchain && (
                  <div
                    className="mt-2 flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[10.5px]"
                    style={{ background: 'rgba(245, 158, 11, 0.12)', color: '#d97706' }}
                  >
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    <span>
                      当前启用了显式 &lt;Thoughtchain&gt; 协议：后端会自动分流进折叠思考框且永不回灌下轮；若使用原生推理模型，建议改选隐式自检以避免双重思考开销。
                    </span>
                  </div>
                )}
              </div>

              <div className="flex-1 space-y-3 overflow-y-auto p-3.5 text-xs">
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
                        <span className="font-semibold" style={{ color: 'var(--accent-secondary)' }}>
                          一、前置常驻区（before_history · L0 极冷缓存）
                        </span>
                        <span className="df-tabular font-mono text-[10px]" style={{ color: 'var(--text-muted)' }}>
                          ~{previewData[previewAgent].beforeHistoryEstTokens} tok
                        </span>
                      </div>
                      <pre className="max-h-72 overflow-auto whitespace-pre-wrap p-3 font-mono text-[11px] leading-relaxed">
                        {previewData[previewAgent].beforeHistoryText || '（无前置常驻模块）'}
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
                        <span className="font-semibold" style={{ color: 'var(--accent-primary)' }}>
                          二、后置背景区（after_history · L2 输入前热区）
                        </span>
                        <span className="df-tabular font-mono text-[10px]" style={{ color: 'var(--text-muted)' }}>
                          ~{previewData[previewAgent].afterHistoryEstTokens} tok
                        </span>
                      </div>
                      <pre className="max-h-56 overflow-auto whitespace-pre-wrap p-3 font-mono text-[11px] leading-relaxed">
                        {previewData[previewAgent].afterHistoryText || '（无后置背景模块）'}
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
                        <span className="font-semibold" style={{ color: 'var(--accent-danger)' }}>
                          三、后置临笔锚定区（post_action · 紧贴落笔前）
                        </span>
                        <span className="df-tabular font-mono text-[10px]" style={{ color: 'var(--text-muted)' }}>
                          ~{previewData[previewAgent].postActionEstTokens} tok
                        </span>
                      </div>
                      <pre className="max-h-64 overflow-auto whitespace-pre-wrap p-3 font-mono text-[11px] leading-relaxed">
                        {previewData[previewAgent].postActionText || '（无后置临笔模块）'}
                      </pre>
                    </div>

                    <div className="df-surface overflow-hidden" data-testid="preset-preview-checklist">
                      <div
                        className="flex items-center justify-between border-b px-3 py-2 text-[11px]"
                        style={{ borderColor: 'var(--border-subtle)' }}
                      >
                        <span className="inline-flex items-center gap-1.5 font-semibold" style={{ color: 'var(--text-main)' }}>
                          <ListChecks className="h-3.5 w-3.5" style={{ color: 'var(--accent-primary)' }} />
                          <span>自动聚合的落笔前思考自检清单（{'{{thinking_checklist}}'}）</span>
                        </span>
                        <span className="font-mono text-[10px]" style={{ color: 'var(--text-muted)' }}>
                          {previewThinkingChecks.length} 项
                        </span>
                      </div>
                      <div className="space-y-1 p-3 text-[11px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                        {previewThinkingChecks.length === 0 ? (
                          <span style={{ color: 'var(--text-muted)' }}>
                            当前已启用模块未附加自定义 thinkingCheck（将自动回退为 3 条默认基础核查项）。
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
                <div className="flex items-center gap-2 text-xs font-bold" style={{ color: 'var(--accent-primary)' }}>
                  <GitMerge className="h-4 w-4" />
                  <span>跨预设缝合模块 → {currentPreset.name}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setStitchOpen(false)}
                  className="df-btn-ghost h-7 w-7 p-0"
                  aria-label="关闭缝合弹窗"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="space-y-3 border-b p-4 text-xs" style={{ borderColor: 'var(--border-subtle)' }}>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                  <div className="flex flex-col gap-1">
                    <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                      源预设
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
                      目标分组（留空沿用原分组）
                    </span>
                    <input
                      list="df-preset-groups-list"
                      value={stitchTargetGroup}
                      onChange={(e) => setStitchTargetGroup(e.target.value)}
                      placeholder="沿用源模块分组"
                      className="df-input h-8 px-2.5 text-xs"
                    />
                  </label>
                  <div className="flex flex-col gap-1">
                    <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                      目标注入位（留空沿用原位置）
                    </span>
                    <DfSelect
                      value={stitchTargetPlacement}
                      onChange={(val) => setStitchTargetPlacement(val as '' | PresetPlacement)}
                      size="sm"
                      className="w-full"
                      options={[
                        { value: '', label: '沿用源模块位置' },
                        ...PLACEMENT_OPTIONS,
                      ]}
                    />
                  </div>
                </div>
              </div>

              <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4 text-xs">
                {(() => {
                  const sourceDoc = presets.find((p) => p.id === stitchSourceId);
                  if (!sourceDoc) {
                    return (
                      <div className="py-8 text-center text-[11px]" style={{ color: 'var(--text-muted)' }}>
                        暂无可选源预设，请先新建或导入其他预设。
                      </div>
                    );
                  }
                  const groups = groupSectionBySemanticGroup(
                    [...sourceDoc.modules].sort((a, b) => a.order - b.order),
                  );
                  return groups.map((g) => (
                    <div key={g.groupName} className="df-surface space-y-1.5 p-3">
                      <div className="text-[11px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                        {g.groupName}（{g.modules.length}）
                      </div>
                      <div className="space-y-1">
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
                                    className="rounded px-1.5 py-0.5 text-[9.5px]"
                                    style={{ background: 'var(--bg-page)', color: 'var(--text-muted)' }}
                                  >
                                    单选·{m.radioGroup}
                                  </span>
                                )}
                              </span>
                              <span className="shrink-0 font-mono text-[10px]" style={{ color: 'var(--text-muted)' }}>
                                {m.placement}
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  ));
                })()}
              </div>

              <div
                className="flex items-center justify-between border-t px-4 py-3 text-xs"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <span style={{ color: 'var(--text-muted)' }}>
                  已选 {stitchSelectedIds.length} 条模块
                </span>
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
                    {stitching ? '缝合中…' : `复制到当前预设 (${stitchSelectedIds.length})`}
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </main>
  );
};
