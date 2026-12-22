import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  FlaskConical,
  Layers,
  Lock,
  Plus,
  RotateCcw,
  Save,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  applyTextRulesDetailed,
  compileRegexSafe,
  degradeProseToMarkdown,
  inspectMergedTextRules,
  mergeTextRules,
  SYSTEM_BUILTIN_CLEANUP_RULES,
  TEXT_RULE_COMPONENT_TEMPLATES,
  upsertTextRuleInPlace,
  type InspectedTextRuleEntry,
  type MergedTextRuleTier,
} from '../../shared/text-rules.js';
import type {
  PipelineNotice,
  PresetDocument,
  TextRuleDisplayComponent,
  TextRuleScope,
  TextTransformRule,
  UiColorMode,
  WorldPackMeta,
} from '../../shared/types.js';
import { api, type WorldPackListItem } from '../api.js';
import { UI_DOMAIN_TERMS } from '../domainLabels.js';
import { DfSelect } from './DfSelect.js';
import { DfSwitch } from './DfSwitch.js';
import { ConfirmDialog, useConfirmDialog, useEscapeKey } from './DialogModal.js';
import { ProseRenderer } from './ProseRenderer.js';
import { useDragReorder } from './useDragReorder.js';
import type { StudioJumpRequest } from './StudioWorkspace.js';

export type TextRuleFilterTier = 'all' | 'global' | 'preset' | 'worldpack';
export type EditableRuleTier = 'global' | 'preset' | 'worldpack';

export interface TextRulesJumpIntent {
  tier?: TextRuleFilterTier | 'builtin';
  ruleId?: string;
  presetId?: string;
  worldPackId?: string;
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
  defaultGeneralPresetId?: string | null;
  preferredPresetId?: string | null;
  onSelectedPresetChange?: (presetId: string) => void;
  worldpacks: WorldPackListItem[];
  preferredWorldPackId?: string | null;
  onSelectedWorldPackChange?: (worldPackId: string) => void;
  globalTextRules: TextTransformRule[];
  colorMode: UiColorMode;
  jumpIntent?: TextRulesJumpIntent | null;
  onPresetsRefresh: () => Promise<void>;
  onGlobalTextRulesSaved: (rules: TextTransformRule[]) => void;
  onWorldPackChanged: () => Promise<void>;
  onNotice?: (notice: PipelineNotice) => void;
  onToast?: (msg: string) => void;
}

const SCOPE_META: Record<TextRuleScope, { label: string; color: string; bg: string; desc: string }> = {
  on_store: {
    label: '落盘净化',
    color: 'var(--accent-danger)',
    bg: 'var(--accent-danger-soft)',
    desc: '保存正文前自动清除模型意外输出的思考标签或状态标记',
  },
  for_prompt: {
    label: '发给 AI 前',
    color: 'var(--accent-primary)',
    bg: 'var(--accent-primary-soft)',
    desc: '回灌近期对话给 AI 前过滤纯观赏装饰内容，不改动已存储正文',
  },
  for_display: {
    label: '阅读排版',
    color: 'var(--accent-secondary)',
    bg: 'var(--accent-secondary-soft)',
    desc: '在阅读界面渲染为信笺、卡片或气泡，导出 Markdown 时自动降级',
  },
};

const TIER_LABELS: Record<MergedTextRuleTier, string> = {
  builtin: '系统内置',
  global: '全局',
  preset: '预设',
  worldpack: UI_DOMAIN_TERMS.work,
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

const SANDBOX_HTML_RULE_TEMPLATE: TextTransformRule = {
  id: 'global_display_sandbox_html',
  name: '自定义沙盒 HTML (<sandbox>)',
  enabled: true,
  scope: 'for_display',
  pattern: '<sandbox(?:\\s+title="([^"]*)")?>([\\s\\S]*?)<\\/sandbox>',
  flags: 'gi',
  component: 'sandbox_html',
  componentConfig: {
    titleTemplate: '$1',
    htmlTemplate: '<div style="padding:12px;border:1px solid rgba(148,163,184,.35);border-radius:10px;">$2</div>',
    markdownFallback: '> **[$1]**\n> $2',
  },
  order: 55,
  source: 'global',
};

const RULE_TEMPLATES = [...TEXT_RULE_COMPONENT_TEMPLATES, SANDBOX_HTML_RULE_TEMPLATE];

const SAMPLE_TEST_PROSE = `<think>内部推理测试：这段内容应在「落盘净化」阶段被自动清除。</think>
〔新历2099-11-04 · 雾城九号诊所 · 细雨〕
<df-ornament>— 仅供读者欣赏的分割线，在「发给 AI 前」阶段会隐藏 —</df-ornament>
雨水沿着防弹玻璃滑落，大厅里只剩终端风扇低鸣。
<letter title="加密便笺">午夜三点旧港区四号泊位，带上芯片原件。</letter>
<chat speaker="艾娃">门外有两台巡逻机刚过去，别在这里久留。</chat>
<info_card title="设备自检" subtitle="神经链路状态">信号延迟 4ms，防火墙完好。</info_card>
<collapsible title="折叠附录 · 交易单号">编号 #A-4091，加密签名已核验。</collapsible>`;

function findMatchedDisplayRuleNames(
  text: string,
  rules: TextTransformRule[],
  mode: 'render' | 'markdown',
): string[] {
  if (!text) return [];
  const active = mergeTextRules(rules).filter(
    (r) => r.enabled && r.scope === 'for_display' && (mode === 'markdown' || Boolean(r.component)),
  );
  if (mode === 'markdown') {
    let cur = text;
    const matched: string[] = [];
    for (const r of active) {
      const re = compileRegexSafe(r.pattern, r.flags || 'gi');
      if (!re) continue;
      re.lastIndex = 0;
      if (!re.test(cur)) continue;
      matched.push(r.name);
      re.lastIndex = 0;
      cur = cur.replace(re, '');
    }
    return matched;
  }

  const normalized = text.replace(/\r\n/g, '\n');
  const occupied: Array<{ start: number; end: number }> = [];
  const matched: string[] = [];
  for (const r of active) {
    const re = compileRegexSafe(r.pattern, r.flags || 'gi');
    if (!re) continue;
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    let hit = false;
    while ((m = re.exec(normalized)) !== null) {
      if (m[0].length === 0) {
        re.lastIndex += 1;
        continue;
      }
      const start = m.index;
      const end = start + m[0].length;
      if (!occupied.some((s) => !(end <= s.start || start >= s.end))) {
        occupied.push({ start, end });
        hit = true;
      }
    }
    if (hit) matched.push(r.name);
  }
  return matched;
}

export const TextRulesWorkspace: React.FC<Props> = ({
  headerLeading,
  headerTrailing,
  registerDirtyCheck,
  registerJumpGuard,
  isMobile = false,
  onMobileSubViewChange,
  presets,
  defaultGeneralPresetId = null,
  preferredPresetId,
  onSelectedPresetChange,
  worldpacks,
  preferredWorldPackId,
  onSelectedWorldPackChange,
  globalTextRules,
  colorMode,
  jumpIntent,
  onPresetsRefresh,
  onGlobalTextRulesSaved,
  onWorldPackChanged,
  onNotice,
  onToast,
}) => {
  const { confirm, confirmDialog } = useConfirmDialog();
  const pushError = useCallback(
    (stage: string, title: string, err: unknown) => {
      const detail = err instanceof Error ? err.message : String(err);
      onNotice?.({
        id: `ntc_tr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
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

  const [filterTier, setFilterTier] = useState<TextRuleFilterTier>('all');
  const [editTier, setEditTier] = useState<EditableRuleTier>('global');
  const [builtinGroupExpanded, setBuiltinGroupExpanded] = useState(false);
  const [editingOwnerKey, setEditingOwnerKey] = useState<string>('global');
  const [scopeFilter, setScopeFilter] = useState<'all' | TextRuleScope>('all');
  const [ruleSearch, setRuleSearch] = useState('');

  const [selectedPresetId, setSelectedPresetId] = useState<string>(
    preferredPresetId || presets[0]?.id || '',
  );
  const [selectedWpId, setSelectedWpId] = useState<string>(
    preferredWorldPackId || worldpacks[0]?.id || '',
  );
  const [targetWpMeta, setTargetWpMeta] = useState<WorldPackMeta | null>(null);
  const [loadingWp, setLoadingWp] = useState(false);

  const [mobileRuleView, setMobileRuleView] = useState<'list' | 'editor'>('list');
  const [editingRule, setEditingRule] = useState<TextTransformRule | null>(null);
  const [selectedBuiltinRuleId, setSelectedBuiltinRuleId] = useState<string | null>(null);
  const [ruleIsNew, setRuleIsNew] = useState(false);
  const [pendingRuleJump, setPendingRuleJump] = useState<TextRulesJumpIntent | null>(null);
  const [ruleCreateConfirmOpen, setRuleCreateConfirmOpen] = useState(false);
  const [pendingRuleTemplate, setPendingRuleTemplate] = useState<TextTransformRule | null>(null);
  const [ruleTemplateOpen, setRuleTemplateOpen] = useState(false);
  useEscapeKey(() => setRuleTemplateOpen(false), ruleTemplateOpen);

  const [testerOpen, setTesterOpen] = useState(true);
  const [testInput, setTestInput] = useState(SAMPLE_TEST_PROSE);
  const deferredTestInput = useDeferredValue(testInput);
  const [displayStageTab, setDisplayStageTab] = useState<'render' | 'markdown'>('render');

  const wpSeqRef = useRef(0);
  const mobileSubViewActive = isMobile && mobileRuleView === 'editor';

  useEffect(() => {
    onMobileSubViewChange?.(mobileSubViewActive);
  }, [mobileSubViewActive, onMobileSubViewChange]);

  useEffect(() => () => onMobileSubViewChange?.(false), [onMobileSubViewChange]);

  useEffect(() => {
    if (preferredPresetId && presets.some((p) => p.id === preferredPresetId)) {
      if (preferredPresetId !== selectedPresetId && editTier === 'preset') {
        setEditingRule(null);
        setRuleIsNew(false);
        setEditingOwnerKey(`preset:${preferredPresetId}`);
      }
      setSelectedPresetId(preferredPresetId);
    } else if (!selectedPresetId && presets[0]?.id) {
      setSelectedPresetId(presets[0].id);
    }
  }, [preferredPresetId, presets, selectedPresetId, editTier]);

  useEffect(() => {
    if (preferredWorldPackId && worldpacks.some((w) => w.id === preferredWorldPackId)) {
      if (preferredWorldPackId !== selectedWpId && editTier === 'worldpack') {
        setEditingRule(null);
        setRuleIsNew(false);
        setEditingOwnerKey(`worldpack:${preferredWorldPackId}`);
      }
      setSelectedWpId(preferredWorldPackId);
    } else if (!selectedWpId && worldpacks[0]?.id) {
      setSelectedWpId(worldpacks[0].id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preferredWorldPackId, worldpacks.length]);

  useEffect(() => {
    setTargetWpMeta(null);
    if (!selectedWpId) {
      setLoadingWp(false);
      return;
    }
    const seq = ++wpSeqRef.current;
    setLoadingWp(true);
    void api
      .getWorldPack(selectedWpId)
      .then((res) => {
        if (seq !== wpSeqRef.current) return;
        setTargetWpMeta(res.meta);
      })
      .catch((err) => {
        if (seq !== wpSeqRef.current) return;
        pushError('正则', '读取目标作品规则失败', err);
      })
      .finally(() => {
        if (seq === wpSeqRef.current) setLoadingWp(false);
      });
  }, [selectedWpId, pushError]);

  const scopedPresets = useMemo(() => {
    const exclusive = presets.filter((p) => p.ownerWorldPackId && p.ownerWorldPackId === selectedWpId);
    const general = presets.filter((p) => !p.ownerWorldPackId);
    return [...exclusive, ...general];
  }, [presets, selectedWpId]);

  useEffect(() => {
    if (!selectedWpId) return;
    if (selectedPresetId && scopedPresets.some((p) => p.id === selectedPresetId)) return;
    const exclusive = scopedPresets.find((p) => p.ownerWorldPackId === selectedWpId);
    const defaultGeneral =
      (defaultGeneralPresetId ? scopedPresets.find((p) => !p.ownerWorldPackId && p.id === defaultGeneralPresetId) : null) ||
      scopedPresets.find((p) => !p.ownerWorldPackId);
    const nextId = exclusive?.id || defaultGeneral?.id || scopedPresets[0]?.id || '';
    if (nextId && nextId !== selectedPresetId) {
      if (editTier === 'preset') {
        setEditingRule(null);
        setRuleIsNew(false);
        setEditingOwnerKey(`preset:${nextId}`);
      }
      setSelectedPresetId(nextId);
    }
  }, [selectedWpId, selectedPresetId, scopedPresets, defaultGeneralPresetId, editTier]);

  const currentPreset = useMemo(
    () => scopedPresets.find((p) => p.id === selectedPresetId) || scopedPresets[0] || null,
    [scopedPresets, selectedPresetId],
  );

  const inspectedMerged = useMemo(
    () => inspectMergedTextRules(globalTextRules, currentPreset?.textRules, targetWpMeta?.textRules),
    [globalTextRules, currentPreset?.textRules, targetWpMeta?.textRules],
  );

  const rulesForTier = useCallback(
    (tier: EditableRuleTier): TextTransformRule[] => {
      if (tier === 'global') return globalTextRules;
      if (tier === 'preset') return currentPreset?.textRules || [];
      return targetWpMeta?.textRules || [];
    },
    [globalTextRules, currentPreset?.textRules, targetWpMeta?.textRules],
  );

  const writeTier: EditableRuleTier = filterTier === 'all' ? 'global' : filterTier;

  const ownerKeyForTier = useCallback(
    (tier: EditableRuleTier): string => {
      if (tier === 'global') return 'global';
      if (tier === 'preset') return `preset:${currentPreset?.id || selectedPresetId}`;
      return `worldpack:${selectedWpId}`;
    },
    [currentPreset?.id, selectedPresetId, selectedWpId],
  );

  const activeWriteTierRules = useMemo(() => rulesForTier(writeTier), [rulesForTier, writeTier]);

  // Consume one-shot jump intent
  const lastConsumedJumpRef = useRef(0);
  useEffect(() => {
    if (!jumpIntent || jumpIntent.nonce === 0 || jumpIntent.nonce === lastConsumedJumpRef.current) return;
    lastConsumedJumpRef.current = jumpIntent.nonce;
    if (jumpIntent.presetId && presets.some((p) => p.id === jumpIntent.presetId)) {
      if (jumpIntent.presetId !== selectedPresetId && editTier === 'preset') {
        setEditingRule(null);
        setRuleIsNew(false);
      }
      setSelectedPresetId(jumpIntent.presetId);
      onSelectedPresetChange?.(jumpIntent.presetId);
    }
    if (jumpIntent.worldPackId && worldpacks.some((w) => w.id === jumpIntent.worldPackId)) {
      if (jumpIntent.worldPackId !== selectedWpId && editTier === 'worldpack') {
        setEditingRule(null);
        setRuleIsNew(false);
      }
      setSelectedWpId(jumpIntent.worldPackId);
      onSelectedWorldPackChange?.(jumpIntent.worldPackId);
    }
    if (jumpIntent.tier) {
      const normalizedTier: TextRuleFilterTier =
        jumpIntent.tier === 'builtin' ? 'global' : jumpIntent.tier;
      setFilterTier(normalizedTier);
      if (jumpIntent.tier === 'builtin') setBuiltinGroupExpanded(true);
    }
    if (jumpIntent.ruleId) {
      setPendingRuleJump(jumpIntent);
    } else {
      setPendingRuleJump(null);
    }
  }, [
    jumpIntent,
    presets,
    worldpacks,
    selectedPresetId,
    selectedWpId,
    editTier,
    onSelectedPresetChange,
    onSelectedWorldPackChange,
  ]);

  useEffect(() => {
    if (!pendingRuleJump?.ruleId) return;
    const ruleId = pendingRuleJump.ruleId;
    const builtin = SYSTEM_BUILTIN_CLEANUP_RULES.find((r) => r.id === ruleId);
    if (builtin) {
      setFilterTier('global');
      setBuiltinGroupExpanded(true);
      setEditingRule(null);
      setRuleIsNew(false);
      setSelectedBuiltinRuleId(builtin.id);
      setPendingRuleJump(null);
      if (isMobile) setMobileRuleView('editor');
      return;
    }
    const targetPresetId = pendingRuleJump.presetId || currentPreset?.id || selectedPresetId;
    const targetWpId = pendingRuleJump.worldPackId || selectedWpId;
    const needsWp =
      pendingRuleJump.tier === 'worldpack' ||
      pendingRuleJump.tier === undefined ||
      pendingRuleJump.tier === 'all';
    if (needsWp && targetWpId && (loadingWp || targetWpMeta?.id !== targetWpId)) {
      return;
    }
    const tiers: EditableRuleTier[] =
      pendingRuleJump.tier === 'global' || pendingRuleJump.tier === 'preset' || pendingRuleJump.tier === 'worldpack'
        ? [pendingRuleJump.tier]
        : ['worldpack', 'preset', 'global'];
    for (const t of tiers) {
      const list =
        t === 'global'
          ? globalTextRules
          : t === 'preset'
            ? presets.find((p) => p.id === targetPresetId)?.textRules || []
            : targetWpMeta?.id === targetWpId
              ? targetWpMeta.textRules || []
              : [];
      const hit = list.find((r) => r.id === ruleId);
      if (hit) {
        setEditTier(t);
        setEditingOwnerKey(
          t === 'global' ? 'global' : t === 'preset' ? `preset:${targetPresetId}` : `worldpack:${targetWpId}`,
        );
        setSelectedBuiltinRuleId(null);
        setRuleIsNew(false);
        setEditingRule(structuredClone(hit));
        setPendingRuleJump(null);
        if (isMobile) setMobileRuleView('editor');
        return;
      }
    }
    setPendingRuleJump(null);
  }, [
    pendingRuleJump,
    presets,
    currentPreset?.id,
    selectedPresetId,
    selectedWpId,
    loadingWp,
    targetWpMeta,
    globalTextRules,
    isMobile,
  ]);

  const matchesRuleSearch = useCallback(
    (entry: InspectedTextRuleEntry, q: string) =>
      !q ||
      entry.rule.name.toLowerCase().includes(q) ||
      entry.rule.pattern.toLowerCase().includes(q),
    [],
  );

  const visibleEntries = useMemo(() => {
    const q = ruleSearch.trim().toLowerCase();
    return inspectedMerged.tierEntries
      .map((entry, idx) => ({ entry, idx }))
      .filter(({ entry }) => {
        if (entry.tier === 'builtin') return false;
        if (filterTier !== 'all' && entry.tier !== filterTier) return false;
        if (scopeFilter !== 'all' && entry.rule.scope !== scopeFilter) return false;
        return matchesRuleSearch(entry, q);
      })
      .sort((a, b) => (a.entry.rule.order ?? 100) - (b.entry.rule.order ?? 100) || a.idx - b.idx)
      .map(({ entry }) => entry);
  }, [inspectedMerged.tierEntries, filterTier, scopeFilter, ruleSearch, matchesRuleSearch]);

  const visibleBuiltinEntries = useMemo(() => {
    if (filterTier !== 'all' && filterTier !== 'global') return [];
    const q = ruleSearch.trim().toLowerCase();
    return inspectedMerged.tierEntries.filter(
      (entry) =>
        entry.tier === 'builtin' &&
        (scopeFilter === 'all' || entry.rule.scope === scopeFilter) &&
        matchesRuleSearch(entry, q),
    );
  }, [inspectedMerged.tierEntries, filterTier, scopeFilter, ruleSearch, matchesRuleSearch]);

  useEffect(() => {
    if (ruleSearch.trim() && visibleBuiltinEntries.length > 0) setBuiltinGroupExpanded(true);
  }, [ruleSearch, visibleBuiltinEntries.length]);

  const effectiveScopeEnabledCount = useMemo(
    () =>
      inspectedMerged.effectiveRules.filter(
        (r) => r.enabled && (scopeFilter === 'all' || r.scope === scopeFilter),
      ).length,
    [inspectedMerged.effectiveRules, scopeFilter],
  );

  const selectedBuiltinRule = useMemo(
    () => (selectedBuiltinRuleId ? SYSTEM_BUILTIN_CLEANUP_RULES.find((r) => r.id === selectedBuiltinRuleId) || null : null),
    [selectedBuiltinRuleId],
  );

  const missingComponentTemplates = useMemo(() => {
    const existingIds = new Set(activeWriteTierRules.map((r) => r.id));
    const existingPatterns = new Set(activeWriteTierRules.map((r) => `${r.scope}::${r.pattern}`));
    return TEXT_RULE_COMPONENT_TEMPLATES.filter(
      (t) => !existingIds.has(t.id) && !existingPatterns.has(`${t.scope}::${t.pattern}`),
    );
  }, [activeWriteTierRules]);

  const persistTierRules = async (
    tier: EditableRuleTier,
    nextRules: TextTransformRule[],
    toastMsg?: string,
  ) => {
    if (tier === 'global') {
      const updated = await api.updateSettings({ globalTextRules: nextRules });
      onGlobalTextRulesSaved(updated.globalTextRules);
      showToast(toastMsg || '已保存全局正则');
    } else if (tier === 'preset' && currentPreset) {
      await api.patchPresetMeta(currentPreset.id, { textRules: nextRules });
      await onPresetsRefresh();
      showToast(toastMsg || '已保存预设级正则');
    } else if (tier === 'worldpack') {
      if (!targetWpMeta || targetWpMeta.id !== selectedWpId) {
        throw new Error('目标作品规则尚未加载完成，请稍后再试');
      }
      const { meta: savedMeta } = await api.updateWorldPackMeta(targetWpMeta.id, {
        textRules: nextRules,
      });
      setTargetWpMeta(savedMeta);
      await onWorldPackChanged();
      showToast(toastMsg || `已保存作品「${savedMeta.title}」正则`);
    }
  };

  const handleEnableCommonTemplates = async () => {
    if (missingComponentTemplates.length === 0) {
      showToast('当前写入层级已包含全部常用排版组件规则');
      return;
    }
    try {
      const additions: TextTransformRule[] = missingComponentTemplates.map((t) => ({
        ...structuredClone(t),
        source: writeTier,
      }));
      await persistTierRules(
        writeTier,
        [...activeWriteTierRules, ...additions],
        `已向${TIER_LABELS[writeTier]}添加 ${additions.length} 条常用排版组件规则`,
      );
    } catch (err) {
      pushError('正则', '批量启用常用排版组件失败', err);
    }
  };

  const regexValidationError = useMemo(() => {
    if (!editingRule) return null;
    if (!editingRule.pattern.trim()) {
      return '请填写正则表达式';
    }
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
  }, [editingRule]);

  const nameValidationError =
    editingRule && !editingRule.name.trim() ? '请填写规则名称' : null;
  const ruleSaveValidationError = nameValidationError || regexValidationError;

  const ruleDirty = useMemo(() => {
    if (!editingRule) return false;
    if (editingOwnerKey !== ownerKeyForTier(editTier)) return false;
    if (ruleIsNew) return true;
    const saved = rulesForTier(editTier).find((r) => r.id === editingRule.id);
    if (!saved) return true;
    const normSaved = { ...saved, source: saved.source || editTier };
    const normEdit = { ...editingRule, source: editingRule.source || editTier };
    return JSON.stringify(normEdit) !== JSON.stringify(normSaved);
  }, [editingRule, editingOwnerKey, ownerKeyForTier, ruleIsNew, rulesForTier, editTier]);

  const dirtyRef = useRef<string | null>(null);
  dirtyRef.current = ruleDirty ? '正则' : null;
  useEffect(() => {
    registerDirtyCheck?.(() => dirtyRef.current);
    return () => registerDirtyCheck?.(null);
  }, [registerDirtyCheck]);

  const jumpGuardRef = useRef<(req: StudioJumpRequest) => Promise<boolean>>(async () => true);
  jumpGuardRef.current = async (req: StudioJumpRequest) => {
    if (req.section !== 'rules' || !ruleDirty) return true;
    const sameRule =
      !ruleIsNew &&
      editingRule &&
      req.ruleId === editingRule.id &&
      (!req.tier || req.tier === 'all' || req.tier === editTier) &&
      (!req.presetId || editTier !== 'preset' || req.presetId === (currentPreset?.id || selectedPresetId)) &&
      (!req.worldPackId || editTier !== 'worldpack' || req.worldPackId === selectedWpId);
    if (sameRule) return true;
    const confirmed = await confirm({
      title: '放弃规则修改？',
      description: '当前正则有未保存修改，确认放弃并跳转到目标规则？',
      confirmText: '放弃并跳转',
      tone: 'danger',
    });
    if (!confirmed) return false;
    setEditingRule(null);
    setRuleIsNew(false);
    return true;
  };
  useEffect(() => {
    registerJumpGuard?.((req) => jumpGuardRef.current(req));
    return () => registerJumpGuard?.(null);
  }, [registerJumpGuard]);

  // 桌面端切筛选时默认选中首条可编辑或内置规则
  useEffect(() => {
    if (isMobile || ruleIsNew || editingRule || selectedBuiltinRuleId || pendingRuleJump) return;
    if (filterTier === 'worldpack' && (loadingWp || (selectedWpId && targetWpMeta?.id !== selectedWpId))) {
      return;
    }
    const first = visibleEntries[0];
    if (!first) return;
    if (first.tier === 'builtin') {
      setSelectedBuiltinRuleId(first.rule.id);
    } else {
      setEditTier(first.tier);
      setEditingOwnerKey(ownerKeyForTier(first.tier));
      setEditingRule(structuredClone(first.rule));
    }
  }, [
    isMobile,
    ruleIsNew,
    editingRule,
    selectedBuiltinRuleId,
    pendingRuleJump,
    filterTier,
    loadingWp,
    selectedWpId,
    targetWpMeta?.id,
    visibleEntries,
    ownerKeyForTier,
  ]);

  const mergedSandboxRules = useMemo(() => {
    const wpRules = targetWpMeta?.textRules;
    const base = mergeTextRules(globalTextRules, currentPreset?.textRules, wpRules);
    if (!editingRule) return base;
    if (editingOwnerKey !== ownerKeyForTier(editTier)) return base;
    const draftWithSource: TextTransformRule = { ...editingRule, source: editTier };
    return mergeTextRules(
      editTier === 'global'
        ? upsertTextRuleInPlace(globalTextRules, draftWithSource)
        : globalTextRules,
      editTier === 'preset'
        ? upsertTextRuleInPlace(currentPreset?.textRules || [], draftWithSource)
        : currentPreset?.textRules,
      editTier === 'worldpack'
        ? upsertTextRuleInPlace(wpRules || [], draftWithSource)
        : wpRules,
    );
  }, [
    globalTextRules,
    currentPreset?.textRules,
    targetWpMeta?.textRules,
    editingRule,
    editingOwnerKey,
    ownerKeyForTier,
    editTier,
  ]);

  const testOutputs = useMemo(() => {
    const stage1 = applyTextRulesDetailed(deferredTestInput, mergedSandboxRules, 'on_store');
    const stage2 = applyTextRulesDetailed(stage1.text, mergedSandboxRules, 'for_prompt');
    const stage3Markdown = degradeProseToMarkdown(stage1.text, mergedSandboxRules);
    const stage3Matched = findMatchedDisplayRuleNames(stage1.text, mergedSandboxRules, displayStageTab);
    return {
      stage1Store: stage1.text,
      stage1Matched: stage1.matchedRuleNames,
      stage2Prompt: stage2.text,
      stage2Matched: stage2.matchedRuleNames,
      stage3Markdown,
      stage3Matched,
    };
  }, [deferredTestInput, mergedSandboxRules, displayStageTab]);

  const saveBlockedByLoadingWp =
    editTier === 'worldpack' && (loadingWp || !targetWpMeta || targetWpMeta.id !== selectedWpId);

  const handleSaveRule = async () => {
    if (!editingRule || ruleSaveValidationError || saveBlockedByLoadingWp) return;
    if (editingOwnerKey !== ownerKeyForTier(editTier)) {
      pushError('正则', '保存目标已变化', '当前规则归属目标已切换，请重新点选对应规则后再保存');
      return;
    }
    try {
      const currentList = rulesForTier(editTier);
      const toSave: TextTransformRule = { ...editingRule, source: editTier };
      const next = upsertTextRuleInPlace(currentList, toSave);
      await persistTierRules(editTier, next);
      setEditingRule(structuredClone(toSave));
      setRuleIsNew(false);
    } catch (err) {
      pushError('正则', '保存规则失败', err);
    }
  };

  const handleDiscardRule = () => {
    if (ruleIsNew) {
      setEditingRule(null);
      setRuleIsNew(false);
      if (isMobile) setMobileRuleView('list');
      return;
    }
    const saved = rulesForTier(editTier).find((rule) => rule.id === editingRule?.id);
    if (saved) setEditingRule(structuredClone(saved));
  };

  const handleMobileRuleBack = async () => {
    if (ruleDirty) {
      const confirmed = await confirm({
        title: '放弃规则修改？',
        description: '当前规则有未保存修改，确认放弃并返回规则列表？',
        confirmText: '放弃并返回',
        tone: 'danger',
      });
      if (!confirmed) return;
      handleDiscardRule();
    }
    setMobileRuleView('list');
  };

  const createFreshRule = (template?: TextTransformRule | null) => {
    const target = writeTier;
    const fresh: TextTransformRule = template
      ? {
          ...structuredClone(template),
          id: `rule_${Date.now().toString(36)}`,
          enabled: true,
          source: target,
        }
      : {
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
          source: target,
        };
    setEditTier(target);
    setEditingOwnerKey(ownerKeyForTier(target));
    setPendingRuleTemplate(null);
    setRuleTemplateOpen(false);
    setSelectedBuiltinRuleId(null);
    setRuleIsNew(true);
    setEditingRule(fresh);
    if (isMobile) setMobileRuleView('editor');
  };

  const requestCreateRule = (template?: TextTransformRule | null) => {
    setPendingRuleTemplate(template || null);
    if (ruleDirty) setRuleCreateConfirmOpen(true);
    else createFreshRule(template);
  };

  const handleSwitchPreset = async (nextId: string) => {
    if (nextId === selectedPresetId) return;
    if (editTier === 'preset' && ruleDirty) {
      const confirmed = await confirm({
        title: '放弃预设规则修改？',
        description: '当前预设级规则有未保存修改，确认放弃并切换预设？',
        confirmText: '放弃并切换',
        tone: 'danger',
      });
      if (!confirmed) return;
    }
    if (editTier === 'preset') {
      setEditingRule(null);
      setRuleIsNew(false);
      setEditingOwnerKey(`preset:${nextId}`);
      if (isMobile) setMobileRuleView('list');
    }
    setPendingRuleJump(null);
    setSelectedPresetId(nextId);
    onSelectedPresetChange?.(nextId);
  };

  const handleSwitchWorldPack = async (nextWpId: string) => {
    if (nextWpId === selectedWpId) return;
    if (ruleDirty) {
      const confirmed = await confirm({
        title: editTier === 'worldpack' ? '放弃作品规则修改？' : '放弃规则修改？',
        description: '当前正则有未保存修改，确认放弃并切换作品？',
        confirmText: '放弃并切换',
        tone: 'danger',
      });
      if (!confirmed) return;
      setEditingRule(null);
      setRuleIsNew(false);
      if (isMobile) setMobileRuleView('list');
    }
    if (editTier === 'worldpack') {
      setEditingRule(null);
      setRuleIsNew(false);
      setEditingOwnerKey(`worldpack:${nextWpId}`);
      if (isMobile) setMobileRuleView('list');
    }
    setPendingRuleJump(null);
    setSelectedWpId(nextWpId);
    onSelectedWorldPackChange?.(nextWpId);
  };

  const [reorderingRules, setReorderingRules] = useState(false);

  const canWriteTargetTier =
    (writeTier !== 'preset' || Boolean(currentPreset)) &&
    (writeTier !== 'worldpack' || Boolean(targetWpMeta));

  const canReorderRules =
    filterTier !== 'all' &&
    !ruleSearch.trim() &&
    canWriteTargetTier &&
    visibleEntries.length > 1;

  const handleReorderTierRules = async (
    draggedId: string,
    targetId: string,
    position: 'before' | 'after',
  ) => {
    if (filterTier === 'all' || draggedId === targetId || reorderingRules) return;
    const tier: EditableRuleTier = filterTier;
    const sorted = rulesForTier(tier)
      .map((rule, idx) => ({ rule, idx }))
      .sort((a, b) => (a.rule.order ?? 100) - (b.rule.order ?? 100) || a.idx - b.idx)
      .map(({ rule }) => rule);
    const dragged = sorted.find((r) => r.id === draggedId);
    if (!dragged) return;
    const withoutDragged = sorted.filter((r) => r.id !== draggedId);
    const targetIdx = withoutDragged.findIndex((r) => r.id === targetId);
    if (targetIdx < 0) return;
    withoutDragged.splice(position === 'before' ? targetIdx : targetIdx + 1, 0, dragged);
    const reordered = withoutDragged.map((r, idx) => ({ ...r, order: (idx + 1) * 10 }));
    const newOrderById = new Map(reordered.map((r) => [r.id, r.order]));
    setReorderingRules(true);
    try {
      await persistTierRules(tier, reordered, '已更新正则执行顺序');
      if (editingRule && editTier === tier) {
        const updatedOrder = newOrderById.get(editingRule.id);
        if (updatedOrder !== undefined) {
          setEditingRule((prev) => (prev ? { ...prev, order: updatedOrder } : prev));
        }
      }
    } catch (err) {
      pushError('正则', '调整正则执行顺序失败', err);
    } finally {
      setReorderingRules(false);
    }
  };

  const ruleDragReorder = useDragReorder<InspectedTextRuleEntry>({
    items: visibleEntries,
    getId: (entry) => entry.rule.id,
    getLabel: (entry) => `拖拽排序：${entry.rule.name}`,
    disabled: !canReorderRules || reorderingRules,
    onReorder: (draggedId, targetId, position) => {
      void handleReorderTierRules(draggedId, targetId, position);
    },
  });

  const renderRuleEntry = (entry: InspectedTextRuleEntry) => {
    const { rule: r, tier, status, overriddenByTier } = entry;
    const sm = SCOPE_META[r.scope];
    const isBuiltin = tier === 'builtin';
    const selected = isBuiltin
      ? !editingRule && selectedBuiltinRuleId === r.id
      : editingRule?.id === r.id && editTier === tier;
    const showReorderControls = !isBuiltin && canReorderRules;
    const activateEntry = async () => {
      if (isBuiltin) {
        if (ruleDirty) {
          const confirmed = await confirm({
            title: '放弃规则修改？',
            description: '当前规则有未保存修改，确认放弃并查看系统内置规则？',
            confirmText: '放弃并查看',
            tone: 'danger',
          });
          if (!confirmed) return;
        }
        setEditingRule(null);
        setRuleIsNew(false);
        setSelectedBuiltinRuleId(r.id);
        if (isMobile) setMobileRuleView('editor');
        return;
      }
      if ((editingRule?.id !== r.id || editTier !== tier) && ruleDirty) {
        const confirmed = await confirm({
          title: '放弃规则修改？',
          description: '当前规则有未保存修改，确认放弃并切换？',
          confirmText: '放弃并切换',
          tone: 'danger',
        });
        if (!confirmed) return;
      }
      setSelectedBuiltinRuleId(null);
      setRuleIsNew(false);
      setEditTier(tier);
      setEditingOwnerKey(ownerKeyForTier(tier));
      setEditingRule(structuredClone(r));
      if (isMobile) setMobileRuleView('editor');
    };
    return (
      <div
        key={`${tier}::${r.id}`}
        role="button"
        tabIndex={0}
        {...(showReorderControls ? ruleDragReorder.getRowProps(entry) : {})}
        data-selected={selected ? 'true' : 'false'}
        className={`df-drag-row w-full cursor-pointer rounded-xl p-2.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-strong)]`}
        style={{
          background: selected ? 'var(--accent-primary-soft)' : 'var(--bg-elevated)',
        }}
        onClick={() => void activateEntry()}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget) return;
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            void activateEntry();
          }
        }}
      >
        <div className="flex items-center justify-between gap-1.5">
          <span
            className="flex min-w-0 flex-1 items-center gap-1.5 truncate text-xs font-semibold"
            style={{
              color: 'var(--text-main)',
              opacity: status === 'active' || selected ? 1 : 0.56,
              textDecoration: status === 'overridden' ? 'line-through' : undefined,
            }}
            title={r.name}
          >
            {showReorderControls && (
              <button
                type="button"
                data-testid="rule-drag-handle"
                {...ruleDragReorder.getHandleProps(entry)}
                onClick={(e) => e.stopPropagation()}
                className="df-btn-ghost -ml-1 h-5 w-5 shrink-0 cursor-grab p-0 active:cursor-grabbing"
                style={{ color: 'var(--text-muted)', touchAction: 'none' }}
                title="拖拽调整执行顺序（Alt+↑/↓ 微调）"
              >
                <span aria-hidden="true">≡</span>
              </button>
            )}
            {isBuiltin && <Lock className="h-3 w-3 shrink-0" style={{ color: 'var(--accent-secondary)' }} />}
            <span className="truncate">{r.name}</span>
          </span>
          {!isBuiltin ? (
            <div className="shrink-0">
              <DfSwitch
                checked={r.enabled}
                ariaLabel={`启用规则 ${r.name}`}
                onChange={async (checked) => {
                  try {
                    const list = rulesForTier(tier);
                    const next = list.map((x) => (x.id === r.id ? { ...x, enabled: checked } : x));
                    await persistTierRules(tier, next, '已自动保存');
                    if (editingRule?.id === r.id && editTier === tier) {
                      setEditingRule((prev) => (prev ? { ...prev, enabled: checked } : prev));
                    }
                  } catch (err) {
                    pushError('正则', '切换规则开关失败', err);
                  }
                }}
              />
            </div>
          ) : (
            <span
              className="df-badge h-4.5 shrink-0 px-1.5 text-[10px] font-medium"
              style={{ background: 'var(--accent-secondary-soft)', color: 'var(--accent-secondary)' }}
            >
              只读
            </span>
          )}
        </div>

        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px]" style={{ color: 'var(--text-muted)' }}>
          <span
            className="rounded px-1.5 py-0.5 font-medium"
            style={{
              background: selected ? 'var(--bg-panel)' : 'var(--bg-app)',
              color: 'var(--text-secondary)',
            }}
          >
            {TIER_LABELS[tier]}
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-1.5 w-1.5 rounded-full" style={{ background: sm.color }} />
            <span>{sm.label}</span>
          </span>
          {status === 'overridden' && overriddenByTier && (
            <span
              className="rounded px-1.5 py-0.5 font-medium"
              style={{ background: 'rgba(245, 158, 11, 0.14)', color: 'var(--log-warn)' }}
            >
              被{TIER_LABELS[overriddenByTier]}覆盖
            </span>
          )}
          {status === 'disabled' && (
            <span className="rounded px-1.5 py-0.5" style={{ background: 'var(--bg-panel)' }}>
              已停用
            </span>
          )}
        </div>
      </div>
    );
  };

  return (
    <main className="df-canvas relative flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* 工坊顶栏 */}
      <div
        className="df-glass flex shrink-0 flex-col gap-2 border-b px-3 py-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:px-4"
        style={{ borderColor: 'var(--border-subtle)', display: mobileSubViewActive ? 'none' : undefined }}
      >
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 sm:flex-1 sm:justify-start">
          {headerLeading}
          <div className="flex items-center gap-1.5 sm:hidden">
            <span
              className="df-pill h-7 whitespace-nowrap px-2 text-[11px] font-medium"
              style={{ background: 'var(--accent-secondary-soft)', color: 'var(--accent-secondary)' }}
            >
              生效 {effectiveScopeEnabledCount}
            </span>
            {headerTrailing}
          </div>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {(filterTier === 'all' || filterTier === 'preset') && scopedPresets.length > 0 && (
            <DfSelect
              value={currentPreset?.id || ''}
              onChange={handleSwitchPreset}
              options={scopedPresets.map((p) => ({
                value: p.id,
                label: p.ownerWorldPackId ? `专属：${p.name}` : `通用：${p.name}`,
                badge: p.ownerWorldPackId
                  ? '专属'
                  : p.id === defaultGeneralPresetId
                    ? '默认'
                    : `${(p.textRules || []).length}`,
              }))}
              placeholder="选择预设"
              size="sm"
              variant="subtle"
              className="min-w-[140px] flex-1 sm:w-[200px] sm:flex-none"
            />
          )}
          {(filterTier === 'all' || filterTier === 'worldpack') && worldpacks.length > 0 && (
            <DfSelect
              value={selectedWpId}
              onChange={handleSwitchWorldPack}
              options={worldpacks.map((w) => ({
                value: w.id,
                label: `作品：${w.title}`,
              }))}
              placeholder="选择作品"
              size="sm"
              variant="subtle"
              className="min-w-[140px] flex-1 sm:w-[180px] sm:flex-none"
            />
          )}
        </div>
        <div className="hidden shrink-0 items-center gap-2 sm:flex">
          {headerTrailing}
          <span
            data-testid="rules-effective-count"
            className="df-pill h-7 px-2.5 text-[11px] font-medium"
            style={{ background: 'var(--accent-secondary-soft)', color: 'var(--accent-secondary)' }}
            title="已按同 ID 覆盖去重：系统内置 + 全局 + 预设 + 当前作品"
          >
            合并生效 {effectiveScopeEnabledCount} 条
          </span>
        </div>
      </div>

      {/* 移动端编辑顶栏 */}
      {isMobile && mobileRuleView === 'editor' && (
        <div
          className="flex h-14 shrink-0 items-center justify-between gap-2 border-b px-3 py-2"
          style={{ background: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
          data-testid="mobile-rule-editor-bar"
        >
          <button
            type="button"
            onClick={() => void handleMobileRuleBack()}
            className="df-btn-ghost h-8 min-w-[64px] gap-1 px-2 text-xs"
            style={{ color: ruleDirty ? 'var(--accent-danger)' : 'var(--accent-primary)' }}
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>{ruleDirty ? '放弃' : '返回'}</span>
          </button>
          <span className="min-w-0 flex-1 truncate text-center text-xs font-semibold">
            {editingRule ? (ruleIsNew ? '新建规则' : editingRule.name) : selectedBuiltinRule?.name || '正则'}
          </span>
          {editingRule ? (
            <button
              type="button"
              disabled={Boolean(ruleSaveValidationError) || saveBlockedByLoadingWp}
              onClick={() => void handleSaveRule()}
              className="df-btn-primary h-8 min-w-[64px] px-3 text-xs disabled:opacity-45"
            >
              <Save className="h-3.5 w-3.5" />
              <span>保存</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setMobileRuleView('list')}
              className="df-btn-primary h-8 min-w-[64px] px-3 text-xs"
            >
              完成
            </button>
          )}
        </div>
      )}

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* 左列：双维筛选 + 规则列表 */}
        <div
          className={`${
            isMobile
              ? mobileRuleView === 'list'
                ? 'flex w-full flex-1 flex-col overflow-hidden'
                : 'hidden'
              : 'flex w-[320px] shrink-0 flex-col border-r lg:w-[356px]'
          }`}
          style={{ background: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
        >
          <div className="space-y-2.5 border-b p-3" style={{ borderColor: 'var(--border-subtle)' }}>
            {/* 维度一：归属范围 */}
            <div className="df-hscroll flex items-center gap-1 text-[11px]" role="tablist" aria-label="规则归属范围">
              {(
                [
                  ['all', '全部生效'],
                  ['global', '全局'],
                  ['preset', '当前预设'],
                  ['worldpack', '当前作品'],
                ] as const
              ).map(([tierKey, label]) => {
                const active = filterTier === tierKey;
                return (
                  <button
                    key={tierKey}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    data-active={active ? 'true' : 'false'}
                    onClick={async () => {
                      if (tierKey === filterTier) return;
                      if (ruleDirty) {
                        const confirmed = await confirm({
                          title: '放弃规则修改？',
                          description: '当前规则有未保存修改，确认放弃并切换筛选？',
                          confirmText: '放弃并切换',
                          tone: 'danger',
                        });
                        if (!confirmed) return;
                      }
                      setFilterTier(tierKey);
                      setEditingRule(null);
                      setSelectedBuiltinRuleId(null);
                      setRuleIsNew(false);
                      setPendingRuleJump(null);
                    }}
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

            {/* 维度二：执行阶段 */}
            <div className="df-hscroll flex items-center gap-1 text-[11px]" role="tablist" aria-label="规则执行阶段">
              {(
                [
                  ['all', '全部阶段'],
                  ['on_store', '落盘净化'],
                  ['for_prompt', '发给 AI 前'],
                  ['for_display', '阅读排版'],
                ] as const
              ).map(([scopeKey, label]) => {
                const active = scopeFilter === scopeKey;
                return (
                  <button
                    key={scopeKey}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    data-active={active ? 'true' : 'false'}
                    onClick={() => setScopeFilter(scopeKey)}
                    className="shrink-0 rounded-md px-2 py-0.5 font-medium transition-colors"
                    style={{
                      background: active ? 'var(--accent-secondary-soft)' : 'transparent',
                      color: active ? 'var(--accent-secondary)' : 'var(--text-muted)',
                    }}
                  >
                    {label}
                  </button>
                );
              })}
            </div>

            {/* 搜索 + 新增 + 模板 */}
            <div className="flex items-center gap-1.5">
              <div className="relative min-w-0 flex-1">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2" style={{ color: 'var(--text-muted)' }} />
                <input
                  type="text"
                  value={ruleSearch}
                  onChange={(e) => setRuleSearch(e.target.value)}
                  placeholder="搜索规则名称或正则…"
                  className="df-input h-8 w-full min-w-0 pl-8 pr-6 text-xs"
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
              {filterTier !== 'all' && (
                <>
              <button
                type="button"
                disabled={!canWriteTargetTier}
                onClick={() => requestCreateRule()}
                className="df-btn-primary h-8 shrink-0 px-2.5 text-xs"
                title={`向「${TIER_LABELS[writeTier]}」新建规则`}
              >
                <Plus className="h-3.5 w-3.5" />
                <span>新增</span>
              </button>
              <div className="relative shrink-0">
                <button
                  type="button"
                  disabled={!canWriteTargetTier}
                  onClick={() => setRuleTemplateOpen((open) => !open)}
                  className="df-btn h-8 shrink-0 gap-1 px-2.5 text-xs"
                  data-testid="rule-template-menu-btn"
                >
                  <Layers className="h-3.5 w-3.5" />
                  <span>模板</span>
                  {missingComponentTemplates.length > 0 && (
                    <span
                      className="rounded-full px-1 font-mono text-[10px]"
                      style={{ background: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' }}
                    >
                      +{missingComponentTemplates.length}
                    </span>
                  )}
                </button>
                {ruleTemplateOpen && (
                  <>
                    <div className="fixed inset-0 z-30" onClick={() => setRuleTemplateOpen(false)} />
                    <div role="menu" className="df-popover df-popover-in absolute right-0 top-full z-40 mt-1.5 w-64 space-y-0.5 p-1.5 text-xs">
                      <button
                        type="button"
                        role="menuitem"
                        disabled={missingComponentTemplates.length === 0}
                        onClick={() => {
                          setRuleTemplateOpen(false);
                          void handleEnableCommonTemplates();
                        }}
                        className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-50"
                      >
                        <span className="flex items-center gap-1.5 font-medium" style={{ color: 'var(--accent-primary)' }}>
                          <Sparkles className="h-3.5 w-3.5 shrink-0" />
                          <span>
                            {missingComponentTemplates.length > 0
                              ? `一键导入常用排版（${missingComponentTemplates.length} 条）`
                              : '常用排版组件已配齐'}
                          </span>
                        </span>
                      </button>
                      <div className="my-1 h-px" style={{ background: 'var(--border-subtle)' }} />
                      {RULE_TEMPLATES.map((template) => (
                        <button
                          key={template.id}
                          type="button"
                          role="menuitem"
                          onClick={() => requestCreateRule(template)}
                          className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-[var(--bg-hover)]"
                        >
                          <span className="min-w-0 truncate font-medium" style={{ color: 'var(--text-main)' }}>{template.name}</span>
                          <span className="shrink-0 text-[10px]" style={{ color: 'var(--accent-secondary)' }}>
                            {template.component ? COMPONENT_LABELS[template.component] : '模板'}
                          </span>
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </div>
                </>
              )}
            </div>
          </div>

          <div className="flex-1 space-y-1.5 overflow-y-auto p-2 text-xs">
            {(filterTier === 'worldpack' || filterTier === 'all') && loadingWp && (
              <div className="py-4 text-center text-[11px]" style={{ color: 'var(--text-muted)' }}>
                正在读取作品正则…
              </div>
            )}
            {visibleEntries.length === 0 && visibleBuiltinEntries.length === 0 ? (
              <div className="flex flex-col items-center gap-2 px-4 py-10 text-center text-[11px]" style={{ color: 'var(--text-muted)' }}>
                <span>没有符合当前筛选条件的正则。</span>
                {filterTier !== 'all' && missingComponentTemplates.length > 0 && canWriteTargetTier && (
                  <button
                    type="button"
                    onClick={() => void handleEnableCommonTemplates()}
                    className="df-btn h-7 gap-1 px-2.5 text-[11px]"
                    style={{ color: 'var(--accent-primary)' }}
                  >
                    <Sparkles className="h-3 w-3" />
                    <span>一键向「{TIER_LABELS[writeTier]}」导入常用排版组件</span>
                  </button>
                )}
              </div>
            ) : (
              <>
                {canReorderRules && (
                  <div className="px-1 pb-1 text-[10px]" style={{ color: 'var(--text-muted)' }}>
                    拖拽 ≡ 调整执行顺序（越小越先执行，Alt+↑/↓ 微调）
                  </div>
                )}
                {visibleEntries.map(renderRuleEntry)}
                {(filterTier === 'all' || filterTier === 'global') && visibleBuiltinEntries.length > 0 && (
                  <div className="mt-2 border-t pt-2" style={{ borderColor: 'var(--border-subtle)' }}>
                    <button
                      type="button"
                      aria-expanded={builtinGroupExpanded}
                      onClick={() => setBuiltinGroupExpanded((value) => !value)}
                      className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-[11px] transition-colors hover:bg-[var(--bg-hover)]"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      <span className="flex min-w-0 items-center gap-1.5 font-medium">
                        <Lock className="h-3 w-3 shrink-0" style={{ color: 'var(--accent-secondary)' }} />
                        <span className="truncate">
                          系统内置正则（只读，全局生效 · {visibleBuiltinEntries.length} 条）
                        </span>
                      </span>
                      {builtinGroupExpanded ? (
                        <ChevronDown className="h-3.5 w-3.5 shrink-0" />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5 shrink-0" />
                      )}
                    </button>
                    {builtinGroupExpanded && (
                      <div className="mt-1.5 space-y-1.5">
                        {visibleBuiltinEntries.map(renderRuleEntry)}
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        </div>

        {/* 右列：规则编辑器 + 串联式三段测试沙箱 */}
        <div
          className={`${
            isMobile
              ? mobileRuleView === 'editor'
                ? 'flex-1 overflow-y-auto p-3'
                : 'hidden'
              : 'flex-1 overflow-y-auto p-5 sm:p-6'
          }`}
        >
          <div className="mx-auto max-w-[860px] space-y-5 text-xs">
            {editingRule ? (
              <section className="df-card df-fade-in space-y-4 p-4 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-3 sm:flex-nowrap" style={{ borderColor: 'var(--border-subtle)' }}>
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    <span
                      className="df-pill h-5 shrink-0 px-2 text-[10px] font-medium"
                      style={{ background: 'var(--bg-elevated)', color: 'var(--text-secondary)' }}
                    >
                      {TIER_LABELS[editTier]}
                    </span>
                    <h3 className="truncate text-sm font-semibold" style={{ color: 'var(--text-main)' }} title={editingRule.name}>
                      {ruleIsNew ? '新建规则' : editingRule.name}
                    </h3>
                    {ruleDirty && (
                      <span
                        className="df-pill h-5 shrink-0 px-2 text-[10px] font-medium"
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
                            title: '删除正则？',
                            description: `确认删除规则「${editingRule.name}」？此操作不可撤销。`,
                            confirmText: '确认删除',
                            tone: 'danger',
                          });
                          if (!confirmed) return;
                          try {
                            await persistTierRules(
                              editTier,
                              rulesForTier(editTier).filter((x) => x.id !== editingRule.id),
                              '已删除规则',
                            );
                            setEditingRule(null);
                            if (isMobile) setMobileRuleView('list');
                          } catch (err) {
                            pushError('正则', '删除规则失败', err);
                          }
                        }}
                        className="df-btn-ghost df-btn-ghost-danger h-8 px-2.5 text-xs"
                        aria-label="删除规则"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>删除</span>
                      </button>
                    )}
                    {!isMobile && (
                      <button
                        type="button"
                        disabled={Boolean(ruleSaveValidationError) || saveBlockedByLoadingWp}
                        onClick={() => void handleSaveRule()}
                        className="df-btn-primary h-8 px-3.5 text-xs disabled:opacity-45"
                      >
                        <Save className="h-3.5 w-3.5" />
                        <span>保存规则</span>
                      </button>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                  <label className="flex min-w-0 flex-col gap-1">
                    <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>规则名称</span>
                    <input
                      value={editingRule.name}
                      onChange={(e) => setEditingRule({ ...editingRule, name: e.target.value })}
                      placeholder="如：清除模型思考标签"
                      className="df-input h-8.5 w-full min-w-0 px-3 text-xs"
                    />
                  </label>
                  <div className="flex min-w-0 flex-col gap-1">
                    <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>执行阶段</span>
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
                        { value: 'on_store', label: '落盘净化 · 入库前清除多余标签' },
                        { value: 'for_prompt', label: '发给 AI 前 · 回灌历史时隐藏' },
                        { value: 'for_display', label: '阅读排版 · 渲染为排版卡片' },
                      ]}
                    />
                  </div>
                </div>

                <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  {SCOPE_META[editingRule.scope].desc}
                </div>

                <div className="grid grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1fr)_92px]">
                  <label className="flex min-w-0 flex-col gap-1">
                    <span className="flex items-center justify-between text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                      <span>匹配正则表达式</span>
                      {editingRule.pattern && !regexValidationError && (
                        <span className="text-[10px] font-normal" style={{ color: 'var(--accent-secondary)' }}>语法有效</span>
                      )}
                    </span>
                    <input
                      value={editingRule.pattern}
                      onChange={(e) => setEditingRule({ ...editingRule, pattern: e.target.value })}
                      placeholder="输入正则表达式"
                      className="df-input h-8.5 w-full min-w-0 px-3 font-mono text-xs"
                    />
                  </label>
                  <label className="flex min-w-0 flex-col gap-1">
                    <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>执行顺序</span>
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
                      className="df-input df-tabular h-8.5 w-full min-w-0 px-2.5 font-mono text-xs"
                    />
                  </label>
                </div>

                <details
                  className="rounded-lg border px-3 py-2 text-[11px]"
                  style={{ borderColor: 'var(--border-subtle)' }}
                  open={regexValidationError ? true : undefined}
                  data-testid="rule-regex-flags"
                >
                  <summary className="cursor-pointer font-medium" style={{ color: 'var(--text-secondary)' }}>
                    正则标志与技术说明
                  </summary>
                  <div className="mt-3 space-y-3">
                    <label className="flex min-w-0 flex-col gap-1">
                      <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>标志 Flags</span>
                      <input
                        value={editingRule.flags ?? ''}
                        onChange={(e) => setEditingRule({ ...editingRule, flags: e.target.value })}
                        placeholder="gi（留空等同 gi）"
                        className="df-input h-8.5 w-full min-w-0 px-2.5 font-mono text-xs"
                      />
                    </label>
                    <p className="leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                      常用标志：g 全局匹配、i 忽略大小写、m 多行、s 允许点号匹配换行。替换文本支持 $1、$2 捕获组；高风险嵌套量词会在保存前被拦截。
                    </p>
                  </div>
                </details>

                {ruleSaveValidationError && (
                  <div className="text-[11px]" style={{ color: 'var(--accent-danger)' }}>
                    {nameValidationError || `正则语法错误：${regexValidationError}`}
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
                  <div className="space-y-3 border-t pt-3.5" style={{ borderColor: 'var(--border-subtle)' }}>
                    <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
                      <div className="flex flex-col gap-1">
                        <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>排版展示组件</span>
                        <DfSelect
                          value={editingRule.component || 'info_card'}
                          onChange={(val) => setEditingRule({ ...editingRule, component: val as TextRuleDisplayComponent })}
                          size="sm"
                          className="w-full"
                          options={Object.entries(COMPONENT_LABELS).map(([k, v]) => ({ value: k, label: v }))}
                        />
                      </div>
                      {editingRule.component !== 'scene_banner' &&
                        editingRule.component !== 'system_callout' &&
                        editingRule.component !== 'chat_bubble' && (
                      <label className="flex flex-col gap-1">
                        <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>标题模板</span>
                        <input
                          value={editingRule.componentConfig?.titleTemplate || ''}
                          onChange={(e) =>
                            setEditingRule({
                              ...editingRule,
                              componentConfig: { ...(editingRule.componentConfig || {}), titleTemplate: e.target.value },
                            })
                          }
                          placeholder="如 $1"
                          className="df-input h-8.5 px-2.5 font-mono text-xs"
                        />
                      </label>
                      )}
                      <label className="flex flex-col gap-1">
                        <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>正文模板</span>
                        <input
                          value={editingRule.componentConfig?.bodyTemplate || ''}
                          onChange={(e) =>
                            setEditingRule({
                              ...editingRule,
                              componentConfig: { ...(editingRule.componentConfig || {}), bodyTemplate: e.target.value },
                            })
                          }
                          placeholder="如 $2"
                          className="df-input h-8.5 px-2.5 font-mono text-xs"
                        />
                      </label>
                    </div>

                    {editingRule.component === 'chat_bubble' && (
                      <label className="flex flex-col gap-1">
                        <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>说话人模板</span>
                        <input
                          value={editingRule.componentConfig?.speakerTemplate || ''}
                          onChange={(e) =>
                            setEditingRule({
                              ...editingRule,
                              componentConfig: { ...(editingRule.componentConfig || {}), speakerTemplate: e.target.value },
                            })
                          }
                          placeholder="如 $1"
                          className="df-input h-8.5 px-2.5 font-mono text-xs"
                        />
                      </label>
                    )}

                    {editingRule.component === 'info_card' && (
                      <label className="flex flex-col gap-1">
                        <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>副标题模板</span>
                        <input
                          value={editingRule.componentConfig?.subtitleTemplate || ''}
                          onChange={(e) =>
                            setEditingRule({
                              ...editingRule,
                              componentConfig: { ...(editingRule.componentConfig || {}), subtitleTemplate: e.target.value },
                            })
                          }
                          placeholder="如 $2"
                          className="df-input h-8.5 px-2.5 font-mono text-xs"
                        />
                      </label>
                    )}

                    {editingRule.component === 'sandbox_html' && (
                      <label className="flex flex-col gap-1">
                        <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>隔离沙盒 HTML 模板</span>
                        <textarea
                          rows={3}
                          value={editingRule.componentConfig?.htmlTemplate || ''}
                          onChange={(e) =>
                            setEditingRule({
                              ...editingRule,
                              componentConfig: { ...(editingRule.componentConfig || {}), htmlTemplate: e.target.value },
                            })
                          }
                          className="df-input w-full p-2.5 font-mono text-xs"
                        />
                      </label>
                    )}

                    <label className="flex flex-col gap-1">
                      <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>导出 Markdown 降级模板</span>
                      <input
                        value={editingRule.componentConfig?.markdownFallback || ''}
                        onChange={(e) =>
                          setEditingRule({
                            ...editingRule,
                            componentConfig: { ...(editingRule.componentConfig || {}), markdownFallback: e.target.value },
                          })
                        }
                        placeholder="如 > **[$1]**\n> $2"
                        className="df-input h-8.5 px-2.5 font-mono text-xs"
                      />
                    </label>
                  </div>
                )}
              </section>
            ) : selectedBuiltinRule ? (
              <section className="df-card df-fade-in space-y-4 p-4 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3" style={{ borderColor: 'var(--border-subtle)' }}>
                  <div className="flex min-w-0 items-center gap-2">
                    <Lock className="h-4 w-4 shrink-0" style={{ color: 'var(--accent-secondary)' }} />
                    <h3 className="truncate text-sm font-semibold" style={{ color: 'var(--text-main)' }}>
                      {selectedBuiltinRule.name}
                    </h3>
                    <span
                      className="df-pill h-5 px-2 text-[10px] font-medium"
                      style={{ background: 'var(--accent-secondary-soft)', color: 'var(--accent-secondary)' }}
                    >
                      系统内置 · 只读锁定
                    </span>
                  </div>
                  <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    阶段：{SCOPE_META[selectedBuiltinRule.scope].label}
                  </span>
                </div>
                <div className="text-[11.5px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                  该规则由引擎底层锁定提供，用于清理残留思考/状态标签、防止提示词污染。不能修改或删除。
                </div>
                <div className="grid grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1fr)_92px_92px]">
                  <div className="min-w-0 space-y-1">
                    <div className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>匹配正则表达式</div>
                    <div className="df-surface break-all px-3 py-2 font-mono text-xs">{selectedBuiltinRule.pattern}</div>
                  </div>
                  <div className="space-y-1">
                    <div className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>Flags</div>
                    <div className="df-surface px-3 py-2 font-mono text-xs">{selectedBuiltinRule.flags || 'gi'}</div>
                  </div>
                  <div className="space-y-1">
                    <div className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>执行顺序</div>
                    <div className="df-surface px-3 py-2 font-mono text-xs">{selectedBuiltinRule.order ?? 10}</div>
                  </div>
                </div>
              </section>
            ) : (
              <div className="df-card flex flex-col items-center gap-2 py-10 text-center" style={{ color: 'var(--text-muted)' }}>
                <div className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                  从左侧选择一条正则查看或编辑
                </div>
                <div className="text-[11px]">
                  当前合并后共有 {inspectedMerged.effectiveEnabledCount} 条规则实际生效（已自动剔除被下层同 ID 覆盖或停用的条目）
                </div>
              </div>
            )}

            {/* 串联式三段测试沙箱 */}
            <section className="df-card overflow-hidden" data-testid="text-rules-chained-sandbox">
              <div
                className="flex flex-wrap items-center justify-between gap-2 px-4 py-3"
                style={{ borderBottom: testerOpen ? '1px solid var(--border-subtle)' : undefined }}
              >
                <button
                  type="button"
                  onClick={() => setTesterOpen((v) => !v)}
                  aria-expanded={testerOpen}
                  className="flex flex-wrap items-center gap-2 text-left text-xs font-semibold"
                  style={{ color: 'var(--text-main)' }}
                >
                  {testerOpen ? (
                    <ChevronDown className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--text-muted)' }} />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--text-muted)' }} />
                  )}
                  <FlaskConical className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--accent-primary)' }} />
                  <span>三段串联测试沙箱（原始输出 → 落盘 → 发给 AI → 阅读渲染）</span>
                </button>
              </div>

              {testerOpen && (
                <div className="space-y-4 p-4">
                  <div>
                    <div className="mb-1.5 flex items-center justify-between text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
                      <span>输入 · 模型原始输出文本</span>
                      <button
                        type="button"
                        onClick={() => setTestInput(SAMPLE_TEST_PROSE)}
                        className="underline hover:opacity-80"
                      >
                        恢复示例文本
                      </button>
                    </div>
                    <textarea
                      rows={5}
                      value={testInput}
                      onChange={(e) => setTestInput(e.target.value)}
                      className="df-input w-full p-3 font-mono text-xs leading-relaxed"
                    />
                  </div>

                  <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                    {/* 阶段 1：落盘净化 */}
                    <div className="df-surface flex flex-col gap-2 p-3" data-testid="sandbox-stage-store">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold" style={{ color: 'var(--accent-danger)' }}>
                          阶段 1 · 落盘净化后正文（on_store）
                        </span>
                        <span className="font-mono text-[10px]" style={{ color: 'var(--text-muted)' }}>
                          命中 {testOutputs.stage1Matched.length} 条
                        </span>
                      </div>
                      {testOutputs.stage1Matched.length > 0 && (
                        <div className="flex flex-wrap gap-1">
                          {testOutputs.stage1Matched.map((name, i) => (
                            <span key={`${name}_${i}`} className="rounded px-1.5 py-0.5 text-[10px]" style={{ background: 'var(--accent-danger-soft)', color: 'var(--accent-danger)' }}>
                              {name}
                            </span>
                          ))}
                        </div>
                      )}
                      <pre className="max-h-[220px] overflow-auto whitespace-pre-wrap font-mono text-[11px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                        {testOutputs.stage1Store || '（清洗后为空）'}
                      </pre>
                    </div>

                    {/* 阶段 2：发给 AI 前（承接阶段 1 输出） */}
                    <div className="df-surface flex flex-col gap-2 p-3" data-testid="sandbox-stage-prompt">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold" style={{ color: 'var(--accent-primary)' }}>
                          阶段 2 · 发给 AI 历史文本（承接阶段 1 → for_prompt）
                        </span>
                        <span className="font-mono text-[10px]" style={{ color: 'var(--text-muted)' }}>
                          命中 {testOutputs.stage2Matched.length} 条
                        </span>
                      </div>
                      {testOutputs.stage2Matched.length > 0 && (
                        <div className="flex flex-wrap gap-1">
                          {testOutputs.stage2Matched.map((name, i) => (
                            <span key={`${name}_${i}`} className="rounded px-1.5 py-0.5 text-[10px]" style={{ background: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' }}>
                              {name}
                            </span>
                          ))}
                        </div>
                      )}
                      <pre className="max-h-[220px] overflow-auto whitespace-pre-wrap font-mono text-[11px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                        {testOutputs.stage2Prompt || '（过滤后为空）'}
                      </pre>
                    </div>
                  </div>

                  {/* 阶段 3：阅读排版（承接阶段 1 输出） */}
                  <div className="df-surface space-y-2 p-3" data-testid="sandbox-stage-display">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] font-semibold" style={{ color: 'var(--accent-secondary)' }}>
                          阶段 3 · 阅读界面排版预览（承接阶段 1 → for_display）
                        </span>
                        <span className="font-mono text-[10px]" style={{ color: 'var(--text-muted)' }}>
                          命中 {testOutputs.stage3Matched.length} 条
                        </span>
                      </div>
                      <div className="df-segmented text-[10.5px]">
                        <button
                          type="button"
                          data-active={displayStageTab === 'render' ? 'true' : 'false'}
                          onClick={() => setDisplayStageTab('render')}
                          className="df-segmented-item h-6 px-2"
                        >
                          界面渲染效果
                        </button>
                        <button
                          type="button"
                          data-active={displayStageTab === 'markdown' ? 'true' : 'false'}
                          onClick={() => setDisplayStageTab('markdown')}
                          className="df-segmented-item h-6 px-2"
                        >
                          导出纯文本降级
                        </button>
                      </div>
                    </div>
                    {testOutputs.stage3Matched.length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {testOutputs.stage3Matched.map((name, i) => (
                          <span key={`${name}_${i}`} className="rounded px-1.5 py-0.5 text-[10px]" style={{ background: 'var(--accent-secondary-soft)', color: 'var(--accent-secondary)' }}>
                            {name}
                          </span>
                        ))}
                      </div>
                    )}
                    {displayStageTab === 'render' ? (
                      <div className="rounded-lg border p-3.5" style={{ background: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}>
                        <ProseRenderer
                          prose={testOutputs.stage1Store}
                          explicitSkills={targetWpMeta?.explicitSkills}
                          textRules={mergedSandboxRules}
                          uiExtensions={targetWpMeta?.uiExtensions}
                          colorMode={colorMode}
                        />
                      </div>
                    ) : (
                      <pre className="max-h-[240px] overflow-auto whitespace-pre-wrap font-mono text-[11px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                        {testOutputs.stage3Markdown}
                      </pre>
                    )}
                  </div>
                </div>
              )}
            </section>
          </div>
        </div>
      </div>

      {ruleDirty && editingRule && !(isMobile && mobileRuleView === 'editor') && (
        <div
          data-testid="preset-rule-savebar"
          className="df-glass flex shrink-0 flex-wrap items-center justify-between gap-2 border-t px-4 py-2.5 text-xs sm:px-6"
          style={{ borderColor: 'var(--border-strong)' }}
        >
          <span className="font-medium">正则（{TIER_LABELS[editTier]}）有未保存修改</span>
          <div className="flex items-center gap-2">
            <button type="button" onClick={handleDiscardRule} className="df-btn h-8 px-3 text-xs">
              <RotateCcw className="h-3.5 w-3.5" />
              <span>放弃更改</span>
            </button>
            <button type="button" disabled={Boolean(ruleSaveValidationError) || saveBlockedByLoadingWp} onClick={() => void handleSaveRule()} className="df-btn-primary h-8 px-4 text-xs disabled:opacity-45">
              <Save className="h-3.5 w-3.5" />
              <span>保存规则</span>
            </button>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={ruleCreateConfirmOpen}
        title="放弃当前规则修改？"
        description="当前正则有未保存修改，确认放弃并新建规则？"
        confirmText="放弃并新建"
        tone="danger"
        onClose={() => setRuleCreateConfirmOpen(false)}
        onConfirm={() => {
          setRuleCreateConfirmOpen(false);
          createFreshRule(pendingRuleTemplate);
        }}
      />
      {confirmDialog}
    </main>
  );
};
