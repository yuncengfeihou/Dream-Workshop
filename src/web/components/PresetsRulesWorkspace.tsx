import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  Eye,
  FlaskConical,
  Layers,
  Plus,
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
  AgencyMode,
  NarrativeFocus,
  NarrativePov,
  NarrativeSpec,
  PipelineNotice,
  PresetDocument,
  PresetLayerKey,
  PresetModule,
  PresetTargetAgent,
  TextRuleDisplayComponent,
  TextRuleScope,
  TextTransformRule,
  UiColorMode,
  WorldPackMeta,
} from '../../shared/types.js';
import { estimateTokens, formatTokens } from '../../shared/tokens.js';
import { api, type PresetAgentPreview } from '../api.js';
import { DfSelect } from './DfSelect.js';
import { ProseRenderer } from './ProseRenderer.js';

interface Props {
  isMobile?: boolean;
  presets: PresetDocument[];
  activePresetId: string;
  worldPackMeta?: WorldPackMeta;
  globalTextRules: TextTransformRule[];
  colorMode: UiColorMode;
  onPresetsRefresh: () => Promise<void>;
  onSelectSavePreset: (presetId: string) => Promise<void>;
  onGlobalTextRulesSaved: (rules: TextTransformRule[]) => void;
  onWorldPackChanged: () => Promise<void>;
  onNotice?: (notice: PipelineNotice) => void;
}

type MainTab = 'preset' | 'rules';
type RuleTier = 'global' | 'preset' | 'worldpack';

const LAYER_ORDER: Array<{ key: PresetLayerKey; title: string; badge: string; desc: string }> = [
  {
    key: 'writerCraft',
    title: '文风与笔法',
    badge: '常驻',
    desc: '主文风单选与可叠加白描/去八股/对话留白技巧',
  },
  {
    key: 'dramaPrinciples',
    title: '剧情与人物准则',
    badge: '常驻',
    desc: '人物洞察、克制情感与边界约束',
  },
  {
    key: 'hotEntropy',
    title: '随机灵感种子',
    badge: '动态',
    desc: '每回合随机抽取的灵感扰动条件',
  },
  {
    key: 'backendGuidance',
    title: '选项与质检偏好',
    badge: '辅助',
    desc: '控制行动建议选项生成与内容自检标准',
  },
];

const AGENT_LABELS: Record<PresetTargetAgent, string> = {
  writer: '主笔',
  director: '导演',
  options: '选项生成',
  critic: '质检',
};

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

export const PresetsRulesWorkspace: React.FC<Props> = ({
  isMobile = false,
  presets,
  activePresetId,
  worldPackMeta,
  globalTextRules,
  colorMode,
  onPresetsRefresh,
  onSelectSavePreset,
  onGlobalTextRulesSaved,
  onWorldPackChanged,
  onNotice,
}) => {
  const pushError = useCallback(
    (stage: string, title: string, err: unknown) => {
      const detail = err instanceof Error ? err.message : String(err);
      if (onNotice) {
        onNotice({
          id: `ntc_pr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
          level: 'error',
          stage,
          title,
          detail,
          createdAt: Date.now(),
        });
      }
    },
    [onNotice],
  );
  const [mainTab, setMainTab] = useState<MainTab>('preset');
  const [selectedPresetId, setSelectedPresetId] = useState(activePresetId || presets[0]?.id || '');
  const [toast, setToast] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Preset spec & modules state
  const [specDraft, setSpecDraft] = useState<NarrativeSpec | null>(null);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [editingModId, setEditingModId] = useState<string | null>(null);
  const [modDraftContent, setModDraftContent] = useState('');
  const [addingModule, setAddingModule] = useState(false);
  const [newMod, setNewMod] = useState<Partial<PresetModule>>({
    name: '',
    group: '自定义模块',
    kind: 'toggle',
    targetAgent: 'writer',
    cacheTier: 'cold',
    layer: 'writerCraft',
    content: '',
  });

  // Compile preview state（移动端默认折叠，避免首屏被代码预览占满）
  const [previewOpen, setPreviewOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true,
  );
  const [previewAgent, setPreviewAgent] = useState<PresetTargetAgent>('writer');
  const [previewData, setPreviewData] = useState<Record<PresetTargetAgent, PresetAgentPreview> | null>(null);

  // Rules workbench state
  const [ruleTier, setRuleTier] = useState<RuleTier>('global');
  const [mobileRuleView, setMobileRuleView] = useState<'list' | 'editor' | 'tester'>('list');
  const [editingRule, setEditingRule] = useState<TextTransformRule | null>(null);
  const [ruleIsNew, setRuleIsNew] = useState(false);
  const [testInput, setTestInput] = useState(SAMPLE_TEST_PROSE);
  const deferredTestInput = useDeferredValue(testInput);
  const [testView, setTestView] = useState<'display' | 'on_store' | 'for_prompt' | 'markdown'>('display');
  const previewSeqRef = useRef(0);

  useEffect(() => {
    setMobileRuleView('list');
  }, [mainTab, ruleTier]);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 2400);
  };

  useEffect(() => {
    if (!selectedPresetId && (activePresetId || presets[0]?.id)) {
      setSelectedPresetId(activePresetId || presets[0].id);
    }
  }, [activePresetId, presets, selectedPresetId]);

  const currentPreset = useMemo(
    () => presets.find((p) => p.id === selectedPresetId) || presets[0] || null,
    [presets, selectedPresetId],
  );

  const savedSpecBaseline = useMemo<NarrativeSpec>(
    () =>
      currentPreset?.spec
        ? currentPreset.spec
        : {
            pov: 'third_limited',
            focus: 'floating',
            agencyMode: 'full_novel_flow',
            targetMinChars: 1800,
          },
    [currentPreset?.spec],
  );

  const specDirty = useMemo(() => {
    if (!currentPreset || !specDraft) return false;
    return JSON.stringify(specDraft) !== JSON.stringify(savedSpecBaseline);
  }, [currentPreset, specDraft, savedSpecBaseline]);

  const modDirty = useMemo(() => {
    if (!currentPreset || !editingModId) return false;
    const mod = currentPreset.modules.find((m) => m.id === editingModId);
    return mod ? mod.content !== modDraftContent : false;
  }, [currentPreset, editingModId, modDraftContent]);

  useEffect(() => {
    if (currentPreset) {
      setSpecDraft(structuredClone(savedSpecBaseline));
      setEditingModId(null);
    } else {
      setSpecDraft(null);
    }
    // 仅在切换预设 ID 时重置 specDraft，避免模块开关刷新 updatedAt 时静默覆写未保存草稿
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentPreset?.id]);

  const refreshCompilePreview = async (presetId: string) => {
    const seq = ++previewSeqRef.current;
    try {
      const res = await api.previewPresetCompile(presetId, {
        protagonist: worldPackMeta?.protagonistName || '主角',
        companion: worldPackMeta?.companionName || '重要互动角色',
      });
      if (seq !== previewSeqRef.current) return;
      setPreviewData(res.agents);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    if (mainTab === 'preset' && currentPreset && previewOpen) {
      void refreshCompilePreview(currentPreset.id);
    }
  }, [mainTab, currentPreset?.id, currentPreset?.updatedAt, previewOpen, worldPackMeta?.protagonistName]);

  const handleSaveSpec = async () => {
    if (!currentPreset || !specDraft) return;
    try {
      await api.patchPresetSpec(currentPreset.id, specDraft);
      await onPresetsRefresh();
      setSpecDraft(structuredClone(specDraft));
      showToast('已保存基础写作规格');
    } catch (err) {
      pushError('写作预设', '保存基础写作规格失败', err);
    }
  };

  const handleCreatePreset = async (cloneFromId?: string) => {
    const name = window.prompt('输入新预设名称：', cloneFromId ? `${currentPreset?.name} 副本` : '新建写作预设');
    if (!name?.trim()) return;
    try {
      const { preset } = await api.createPreset({ name: name.trim(), cloneFromId });
      await onPresetsRefresh();
      setSelectedPresetId(preset.id);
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
      if (remaining) setSelectedPresetId(remaining.id);
      showToast('已删除预设');
    } catch (err) {
      pushError('预设与规则', '删除预设失败', err);
    }
  };

  const handleImportSt = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImporting(true);
    try {
      const rawJson = JSON.parse(await file.text());
      const cleanName = file.name.replace(/\.json$/i, '');
      const { preset } = await api.importStPreset(cleanName, rawJson, worldPackMeta?.protagonistName);
      await onPresetsRefresh();
      setSelectedPresetId(preset.id);
      showToast(`已通过栈平衡导入器导入「${preset.name}」`);
    } catch (err) {
      pushError('预设导入', '导入 SillyTavern 预设失败', err);
    } finally {
      setImporting(false);
      e.target.value = '';
    }
  };

  const handleAddModule = async () => {
    if (!currentPreset || !newMod.name?.trim()) return;
    try {
      await api.addPresetModule(currentPreset.id, newMod);
      await onPresetsRefresh();
      setAddingModule(false);
      setNewMod({
        name: '',
        group: '自定义模块',
        kind: 'toggle',
        targetAgent: 'writer',
        cacheTier: 'cold',
        layer: 'writerCraft',
        content: '',
      });
      showToast('已新增预设模块');
    } catch (err) {
      pushError('预设模块', '新增预设模块失败', err);
    }
  };

  // ==================== Text Rules Helpers ====================
  const activeTierRules: TextTransformRule[] = useMemo(() => {
    if (ruleTier === 'global') return globalTextRules;
    if (ruleTier === 'preset') return currentPreset?.textRules || [];
    return worldPackMeta?.textRules || [];
  }, [ruleTier, globalTextRules, currentPreset?.textRules, worldPackMeta?.textRules]);

  const persistTierRules = async (nextRules: TextTransformRule[]) => {
    if (ruleTier === 'global') {
      const updated = await api.updateSettings({ globalTextRules: nextRules });
      onGlobalTextRulesSaved(updated.globalTextRules);
      showToast('已保存全局文本规则');
    } else if (ruleTier === 'preset' && currentPreset) {
      await api.patchPresetMeta(currentPreset.id, { textRules: nextRules });
      await onPresetsRefresh();
      showToast('已保存预设级文本规则');
    } else if (ruleTier === 'worldpack' && worldPackMeta) {
      await api.updateWorldPackMeta(worldPackMeta.id, { textRules: nextRules });
      await onWorldPackChanged();
      showToast('已保存世界包级文本规则');
    }
  };

  const mergedAllRules = useMemo(() => {
    const g = ruleTier === 'global' && editingRule ? activeTierRules : globalTextRules;
    const p = ruleTier === 'preset' && editingRule ? activeTierRules : currentPreset?.textRules;
    const w = ruleTier === 'worldpack' && editingRule ? activeTierRules : worldPackMeta?.textRules;
    const base = mergeTextRules(g, p, w);
    if (!editingRule) return base;
    // 在测试框里实时叠加正在编辑但尚未保存的草稿规则，所见即所得
    const draftWithSource: TextTransformRule = { ...editingRule, source: ruleTier };
    return mergeTextRules(
      ruleTier === 'global' ? [...globalTextRules.filter((r) => r.id !== draftWithSource.id), draftWithSource] : globalTextRules,
      ruleTier === 'preset' ? [...(currentPreset?.textRules || []).filter((r) => r.id !== draftWithSource.id), draftWithSource] : currentPreset?.textRules,
      ruleTier === 'worldpack' ? [...(worldPackMeta?.textRules || []).filter((r) => r.id !== draftWithSource.id), draftWithSource] : worldPackMeta?.textRules,
    );
  }, [globalTextRules, currentPreset?.textRules, worldPackMeta?.textRules, editingRule, ruleTier, activeTierRules]);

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

  const handleSwitchPreset = (nextId: string) => {
    if (nextId === selectedPresetId) return;
    if (specDirty || modDirty || (ruleTier === 'preset' && ruleDirty)) {
      if (!window.confirm('当前预设有未保存的叙事规格/模块/规则修改，确认放弃并切换预设？')) {
        return;
      }
    }
    setSelectedPresetId(nextId);
  };

  const testOutputs = useMemo(() => {
    const afterStore = applyTextRules(deferredTestInput, mergedAllRules, 'on_store');
    const afterPrompt = applyTextRules(afterStore, mergedAllRules, 'for_prompt');
    const afterMd = degradeProseToMarkdown(deferredTestInput, mergedAllRules);
    return { afterStore, afterPrompt, afterMd };
  }, [deferredTestInput, mergedAllRules]);

  const modulesByLayer = useMemo(() => {
    if (!currentPreset) return new Map<PresetLayerKey, PresetModule[]>();
    const map = new Map<PresetLayerKey, PresetModule[]>();
    for (const l of LAYER_ORDER) map.set(l.key, []);
    for (const m of [...currentPreset.modules].sort((a, b) => a.order - b.order)) {
      const layer: PresetLayerKey =
        m.layer ||
        (m.targetAgent === 'options' || m.targetAgent === 'critic'
          ? 'backendGuidance'
          : m.cacheTier === 'hot'
            ? 'hotEntropy'
            : m.targetAgent === 'director'
              ? 'dramaPrinciples'
              : 'writerCraft');
      map.get(layer)!.push(m);
    }
    return map;
  }, [currentPreset]);

  return (
    <main className="df-canvas relative flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* 子标签栏 */}
      <div
        className="df-hscroll flex shrink-0 items-center justify-between gap-2 border-b px-3 sm:px-5"
        style={{ background: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setMainTab('preset')}
            className="flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2.5 text-xs font-medium transition-colors sm:px-3.5"
            style={{
              borderColor: mainTab === 'preset' ? 'var(--accent-primary)' : 'transparent',
              color: mainTab === 'preset' ? 'var(--accent-primary)' : 'var(--text-muted)',
            }}
          >
            <Layers className="h-3.5 w-3.5 shrink-0" />
            <span>写作预设</span>
          </button>
          <button
            type="button"
            onClick={() => setMainTab('rules')}
            className="flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2.5 text-xs font-medium transition-colors sm:px-3.5"
            style={{
              borderColor: mainTab === 'rules' ? 'var(--accent-primary)' : 'transparent',
              color: mainTab === 'rules' ? 'var(--accent-primary)' : 'var(--text-muted)',
            }}
          >
            <Code2 className="h-3.5 w-3.5 shrink-0" />
            <span>正文排版与净化规则</span>
          </button>
        </div>

        {toast && (
          <span
            className="df-fade-in hidden items-center gap-1 rounded-full px-3 py-1 text-xs font-medium sm:inline-flex"
            style={{ background: 'var(--accent-secondary-soft)', color: 'var(--accent-secondary)' }}
          >
            <Check className="h-3.5 w-3.5" />
            <span>{toast}</span>
          </span>
        )}
      </div>

      {/* ==================== MAIN TAB 1: 写作预设 ==================== */}
      {mainTab === 'preset' && currentPreset && (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {/* 预设切换与管理工具条 */}
          <div
            className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2.5 text-xs sm:px-5"
            style={{ background: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
          >
            <div className="flex w-full min-w-0 items-center gap-2 sm:w-auto sm:flex-wrap">
              <DfSelect
                value={currentPreset.id}
                onChange={handleSwitchPreset}
                variant="subtle"
                size="sm"
                prefixIcon={<Sliders className="h-3.5 w-3.5" style={{ color: 'var(--accent-primary)' }} />}
                className="min-w-0 flex-1 font-medium sm:w-72 sm:flex-initial"
                minMenuWidth={240}
                options={presets.map((p) => ({
                  value: p.id,
                  label: p.name,
                  badge: `${p.modules.filter((m) => m.enabled).length}/${p.modules.length}`,
                  description: p.id === activePresetId ? '当前存档生效中' : undefined,
                }))}
              />

              {currentPreset.id !== activePresetId ? (
                <button
                  type="button"
                  onClick={async () => {
                    await onSelectSavePreset(currentPreset.id);
                    showToast(`当前存档已切换至「${currentPreset.name}」`);
                  }}
                  className="df-btn-primary h-8 shrink-0 px-2.5 text-xs sm:px-3"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>{isMobile ? '应用' : '应用到当前存档'}</span>
                </button>
              ) : (
                <span
                  className="df-pill h-6 shrink-0 px-2 text-[10.5px] font-medium sm:px-2.5 sm:text-[11px]"
                  style={{ background: 'var(--accent-secondary-soft)', color: 'var(--accent-secondary)' }}
                >
                  {isMobile ? '生效中' : '当前存档生效中'}
                </span>
              )}
            </div>

            <div className="flex w-full flex-wrap items-center gap-1.5 sm:w-auto">
              <button onClick={() => void handleCreatePreset()} className="df-btn h-8 px-2.5 text-xs">
                <Plus className="h-3.5 w-3.5" />
                <span>{isMobile ? '新建' : '新建预设'}</span>
              </button>
              <button onClick={() => void handleCreatePreset(currentPreset.id)} className="df-btn h-8 px-2.5 text-xs">
                <Copy className="h-3.5 w-3.5" />
                <span>复制</span>
              </button>
              <input ref={fileInputRef} type="file" accept=".json" className="hidden" onChange={handleImportSt} />
              <button
                disabled={importing}
                onClick={() => fileInputRef.current?.click()}
                className="df-btn h-8 px-2.5 text-xs"
                style={{ borderColor: 'var(--border-strong)', color: 'var(--accent-primary)' }}
              >
                <Upload className="h-3.5 w-3.5" />
                <span>{importing ? '导入中…' : '导入 ST'}</span>
              </button>
              {presets.length > 1 && (
                <button
                  onClick={() => void handleDeletePreset()}
                  className="df-btn h-8 px-2 text-xs"
                  style={{ color: 'var(--accent-danger)' }}
                  title="删除当前预设"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
              <button
                onClick={() => setPreviewOpen((v) => !v)}
                className="df-btn ml-auto h-8 px-2.5 text-xs sm:ml-0"
                style={{
                  background: previewOpen ? 'var(--accent-primary-soft)' : 'var(--bg-elevated)',
                  color: previewOpen ? 'var(--accent-primary)' : 'var(--text-muted)',
                }}
              >
                <Eye className="h-3.5 w-3.5" />
                <span>效果预览</span>
              </button>
            </div>
          </div>

          <div className="flex min-h-0 flex-1 overflow-hidden">
            {/* 左/主区：基础写作规格 + 模块列表 */}
            <div className="flex-1 overflow-y-auto p-3 sm:p-5">
              <div className="mx-auto max-w-4xl space-y-4 text-xs sm:space-y-5">
                {/* 基础写作规格 */}
                {specDraft && (
                  <section className="df-card space-y-4 p-3.5 sm:p-5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2 text-sm font-bold" style={{ color: 'var(--accent-primary)' }}>
                          <span>基础写作规格</span>
                        </div>
                        <p className="mt-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                          直接控制人称、镜头重心、主角行动边界、篇幅与行文节奏
                        </p>
                      </div>
                      <button onClick={() => void handleSaveSpec()} className="df-btn-primary px-3.5 py-1.5 text-xs">
                        <Save className="h-3.5 w-3.5" />
                        <span>保存规格</span>
                      </button>
                    </div>

                    <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
                      <div className="flex flex-col gap-1.5">
                        <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
                          人称视角
                        </span>
                        <DfSelect
                          value={specDraft.pov}
                          onChange={(val) => setSpecDraft({ ...specDraft, pov: val as NarrativePov })}
                          size="sm"
                          className="w-full"
                          options={[
                            { value: 'first', label: '第一人称（“我”）' },
                            { value: 'second', label: '第二人称（“你”）' },
                            { value: 'third_limited', label: '第三人称限知' },
                            { value: 'third_omniscient', label: '第三人称全知' },
                          ]}
                        />
                      </div>

                      <div className="flex flex-col gap-1.5">
                        <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
                          镜头重心
                        </span>
                        <DfSelect
                          value={specDraft.focus}
                          onChange={(val) => setSpecDraft({ ...specDraft, focus: val as NarrativeFocus })}
                          size="sm"
                          className="w-full"
                          options={[
                            { value: 'floating', label: '自由随戏眼游走' },
                            { value: 'protagonist', label: '紧贴主角视角' },
                            { value: 'companion', label: '锚定重要互动角色' },
                            { value: 'ensemble', label: '群像平衡张力' },
                          ]}
                        />
                      </div>

                      <div className="flex flex-col gap-1.5">
                        <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
                          主角行动边界
                        </span>
                        <DfSelect
                          value={specDraft.agencyMode}
                          onChange={(val) => setSpecDraft({ ...specDraft, agencyMode: val as AgencyMode })}
                          size="sm"
                          className="w-full"
                          options={[
                            { value: 'strict_no_godmoding', label: '严格不抢话', description: '仅写外界回响与角色反应' },
                            { value: 'light_polish', label: '轻度润色续写', description: '保留玩家所有决策权' },
                            { value: 'full_novel_flow', label: '完全小说流', description: '关键抉择前自然留钩' },
                          ]}
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                      <label className="flex flex-col gap-1.5">
                        <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                          目标最小字数
                        </span>
                        <input
                          type="number"
                          min={300}
                          step={100}
                          value={specDraft.targetMinChars}
                          onChange={(e) =>
                            setSpecDraft({ ...specDraft, targetMinChars: Number(e.target.value) || 1200 })
                          }
                          className="df-input w-full px-3 py-1.5 text-xs"
                        />
                      </label>
                      <label className="flex flex-col gap-1.5">
                        <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                          目标上限（留空不封顶）
                        </span>
                        <input
                          type="number"
                          min={400}
                          step={100}
                          value={specDraft.targetMaxChars ?? ''}
                          onChange={(e) =>
                            setSpecDraft({
                              ...specDraft,
                              targetMaxChars: e.target.value ? Number(e.target.value) : undefined,
                            })
                          }
                          placeholder="不封顶"
                          className="df-input w-full px-3 py-1.5 text-xs"
                        />
                      </label>
                      <label className="flex flex-col gap-1.5">
                        <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                          单句对话中位字数
                        </span>
                        <input
                          type="number"
                          min={5}
                          max={60}
                          value={specDraft.dialogueMedianChars ?? ''}
                          onChange={(e) =>
                            setSpecDraft({
                              ...specDraft,
                              dialogueMedianChars: e.target.value ? Number(e.target.value) : undefined,
                            })
                          }
                          placeholder="如 13"
                          className="df-input w-full px-3 py-1.5 text-xs"
                        />
                      </label>
                      <label className="flex flex-col gap-1.5">
                        <div className="flex justify-between text-[11px]" style={{ color: 'var(--text-muted)' }}>
                          <span>去冒号目标</span>
                          <span className="font-mono">
                            {specDraft.noColonRatioTarget !== undefined
                              ? `${Math.round(specDraft.noColonRatioTarget * 100)}%`
                              : '关闭'}
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={100}
                          step={5}
                          value={Math.round((specDraft.noColonRatioTarget ?? 0) * 100)}
                          onChange={(e) => {
                            const v = Number(e.target.value);
                            setSpecDraft({
                              ...specDraft,
                              noColonRatioTarget: v > 0 ? v / 100 : undefined,
                            });
                          }}
                          className="mt-2 w-full"
                        />
                      </label>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <label className="flex flex-col gap-1.5">
                        <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                          叙事节奏提示
                        </span>
                        <input
                          value={specDraft.pacingHint || ''}
                          onChange={(e) => setSpecDraft({ ...specDraft, pacingHint: e.target.value || undefined })}
                          className="df-input w-full px-3 py-1.5 text-xs"
                        />
                      </label>
                      <label className="flex flex-col gap-1.5">
                        <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                          总体氛围提示
                        </span>
                        <input
                          value={specDraft.atmosphereHint || ''}
                          onChange={(e) => setSpecDraft({ ...specDraft, atmosphereHint: e.target.value || undefined })}
                          className="df-input w-full px-3 py-1.5 text-xs"
                        />
                      </label>
                    </div>
                  </section>
                )}

                {/* 新增模块按钮 */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold" style={{ color: 'var(--text-secondary)' }}>
                    写作模块（共 {currentPreset.modules.length} 条，支持占位符{' '}
                    <code className="rounded px-1 py-0.5" style={{ background: 'var(--bg-elevated)' }}>
                      {'{{protagonist}}'}
                    </code>{' '}
                    /{' '}
                    <code className="rounded px-1 py-0.5" style={{ background: 'var(--bg-elevated)' }}>
                      {'{{companion}}'}
                    </code>
                    ）
                  </span>
                  <button onClick={() => setAddingModule((v) => !v)} className="df-btn px-3 py-1.5 text-xs">
                    <Plus className="h-3.5 w-3.5" />
                    <span>新增模块</span>
                  </button>
                </div>

                {addingModule && (
                  <div className="df-card df-fade-in space-y-3 p-4" style={{ borderColor: 'var(--border-strong)' }}>
                    <div className="font-semibold" style={{ color: 'var(--accent-primary)' }}>
                      新建自定义预设模块
                    </div>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
                      <input
                        value={newMod.name || ''}
                        onChange={(e) => setNewMod({ ...newMod, name: e.target.value })}
                        placeholder="模块名称"
                        className="df-input h-8 px-2.5 text-xs sm:col-span-2"
                      />
                      <DfSelect
                        value={newMod.layer || 'writerCraft'}
                        onChange={(val) => {
                          const layer = val as PresetLayerKey;
                          setNewMod({
                            ...newMod,
                            layer,
                            cacheTier: layer === 'hotEntropy' ? 'hot' : 'cold',
                            targetAgent:
                              layer === 'writerCraft'
                                ? 'writer'
                                : layer === 'backendGuidance'
                                  ? 'options'
                                  : 'director',
                          });
                        }}
                        size="sm"
                        className="w-full"
                        options={LAYER_ORDER.map((l) => ({
                          value: l.key,
                          label: l.title.slice(0, 10),
                          badge: l.badge,
                        }))}
                      />
                      <DfSelect
                        value={newMod.targetAgent || 'writer'}
                        onChange={(val) =>
                          setNewMod({ ...newMod, targetAgent: val as PresetTargetAgent })
                        }
                        size="sm"
                        className="w-full"
                        options={Object.entries(AGENT_LABELS).map(([k, v]) => ({
                          value: k,
                          label: v,
                        }))}
                      />
                    </div>
                    <textarea
                      rows={4}
                      value={newMod.content || ''}
                      onChange={(e) => setNewMod({ ...newMod, content: e.target.value })}
                      placeholder="模块提示词正文（可使用 {{protagonist}} / {{companion}} 动态占位符）"
                      className="df-input w-full p-2.5 font-mono text-xs"
                    />
                    <div className="flex justify-end gap-2">
                      <button onClick={() => setAddingModule(false)} className="df-btn px-3 py-1">
                        取消
                      </button>
                      <button onClick={() => void handleAddModule()} className="df-btn-primary px-3.5 py-1">
                        添加模块
                      </button>
                    </div>
                  </div>
                )}

                {/* 四层折叠分组渲染 */}
                {LAYER_ORDER.map((layerDef) => {
                  const list = modulesByLayer.get(layerDef.key) || [];
                  const enabledCount = list.filter((m) => m.enabled).length;
                  const collapsed = Boolean(collapsedGroups[layerDef.key]);
                  return (
                    <section key={layerDef.key} className="df-card overflow-hidden">
                      <button
                        onClick={() =>
                          setCollapsedGroups((prev) => ({ ...prev, [layerDef.key]: !prev[layerDef.key] }))
                        }
                        className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left transition-colors"
                        style={{ background: 'var(--bg-elevated)' }}
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          {collapsed ? (
                            <ChevronRight className="h-4 w-4 shrink-0" />
                          ) : (
                            <ChevronDown className="h-4 w-4 shrink-0" />
                          )}
                          <span className="font-bold">{layerDef.title}</span>
                          <span
                            className="rounded-full px-2 py-0.5 text-[10px] font-medium"
                            style={{ background: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' }}
                          >
                            {layerDef.badge}
                          </span>
                        </div>
                        <span className="font-mono text-[11px]" style={{ color: 'var(--text-muted)' }}>
                          {enabledCount}/{list.length} 已启用
                        </span>
                      </button>

                      {!collapsed && (
                        <div className="space-y-2 p-3">
                          {list.length === 0 ? (
                            <div className="py-3 text-center text-[11px]" style={{ color: 'var(--text-muted)' }}>
                              此层暂无模块
                            </div>
                          ) : (
                            list.map((m) => (
                              <div
                                key={m.id}
                                className="df-surface p-3 transition-opacity"
                                style={{
                                  opacity: m.enabled ? 1 : 0.56,
                                }}
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div className="flex min-w-0 items-center gap-2.5">
                                    <input
                                      type={m.kind === 'radio' ? 'radio' : 'checkbox'}
                                      name={m.radioGroup ? `${currentPreset.id}_${m.radioGroup}` : undefined}
                                      checked={m.enabled}
                                      onChange={async (e) => {
                                        try {
                                          await api.patchPresetModule(currentPreset.id, m.id, {
                                            enabled: e.target.checked,
                                          });
                                          await onPresetsRefresh();
                                        } catch (err) {
                                          pushError('预设模块', '切换模块启用状态失败', err);
                                        }
                                      }}
                                    />
                                    <div className="min-w-0">
                                      <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold">
                                        <span>{m.name}</span>
                                        {m.radioGroup && (
                                          <span
                                            className="df-badge h-5 px-1.5 text-[10px]"
                                            style={{
                                              background: 'var(--accent-secondary-soft)',
                                              color: 'var(--accent-secondary)',
                                            }}
                                          >
                                            单选组：{m.radioGroup}
                                          </span>
                                        )}
                                        <span
                                          className="df-badge h-5 px-1.5 font-mono text-[9.5px]"
                                          style={{
                                            background:
                                              m.cacheTier === 'cold'
                                                ? 'var(--accent-secondary-soft)'
                                                : 'var(--accent-danger-soft)',
                                            color:
                                              m.cacheTier === 'cold'
                                                ? 'var(--accent-secondary)'
                                                : 'var(--accent-danger)',
                                          }}
                                        >
                                          {m.cacheTier === 'cold' ? '常驻' : '动态'}
                                        </span>
                                        <span className="df-tabular font-mono text-[10px] font-normal" style={{ color: 'var(--text-muted)' }}>
                                          ~{formatTokens(estimateTokens(m.content))} tok
                                        </span>
                                      </div>
                                    </div>
                                  </div>

                                  <div className="flex items-center gap-1.5">
                                    <DfSelect
                                      value={m.targetAgent}
                                      onChange={async (val) => {
                                        try {
                                          await api.patchPresetModule(currentPreset.id, m.id, {
                                            targetAgent: val as PresetTargetAgent,
                                          });
                                          await onPresetsRefresh();
                                        } catch (err) {
                                          pushError('预设模块', '修改模块所属角色失败', err);
                                        }
                                      }}
                                      size="xs"
                                      align="right"
                                      className="w-28"
                                      options={Object.entries(AGENT_LABELS).map(([k, v]) => ({
                                        value: k,
                                        label: v,
                                      }))}
                                    />
                                    <button
                                      type="button"
                                      onClick={() => {
                                        if (editingModId === m.id) {
                                          setEditingModId(null);
                                        } else {
                                          setEditingModId(m.id);
                                          setModDraftContent(m.content);
                                        }
                                      }}
                                      className="df-btn-ghost h-7 px-2.5 text-[11px]"
                                    >
                                      {editingModId === m.id ? '收起' : '编辑'}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={async () => {
                                        if (!window.confirm(`删除模块「${m.name}」？`)) return;
                                        try {
                                          await api.deletePresetModule(currentPreset.id, m.id);
                                          await onPresetsRefresh();
                                          showToast('已删除模块');
                                        } catch (err) {
                                          pushError('预设模块', '删除模块失败', err);
                                        }
                                      }}
                                      className="df-btn-ghost h-7 w-7 p-0"
                                      style={{ color: 'var(--accent-danger)' }}
                                    >
                                      <Trash2 className="h-3.5 w-3.5" />
                                    </button>
                                  </div>
                                </div>

                                {editingModId === m.id && (
                                  <div className="mt-3 space-y-2">
                                    <textarea
                                      rows={6}
                                      value={modDraftContent}
                                      onChange={(e) => setModDraftContent(e.target.value)}
                                      className="df-input w-full p-2.5 font-mono text-xs leading-relaxed"
                                    />
                                    <div className="flex justify-end gap-2">
                                      <button onClick={() => setEditingModId(null)} className="df-btn px-3 py-1 text-xs">
                                        取消
                                      </button>
                                      <button
                                        onClick={async () => {
                                          try {
                                            await api.patchPresetModule(currentPreset.id, m.id, {
                                              content: modDraftContent,
                                            });
                                            await onPresetsRefresh();
                                            setEditingModId(null);
                                            showToast('已保存模块内容');
                                          } catch (err) {
                                            pushError('预设模块', '保存模块内容失败', err);
                                          }
                                        }}
                                        className="df-btn-primary px-3.5 py-1 text-xs"
                                      >
                                        保存模块
                                      </button>
                                    </div>
                                  </div>
                                )}
                              </div>
                            ))
                          )}
                        </div>
                      )}
                    </section>
                  );
                })}
              </div>
            </div>

            {/* 右侧：实时效果预览抽屉（桌面固定侧栏，手机全屏遮罩） */}
            {previewOpen && (
              <aside
                className={
                  isMobile
                    ? 'fixed inset-0 z-50 flex flex-col'
                    : 'flex w-[400px] shrink-0 flex-col border-l'
                }
                style={{ background: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
              >
                <div className="border-b px-4 py-3" style={{ borderColor: 'var(--border-subtle)' }}>
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-xs font-bold" style={{ color: 'var(--accent-primary)' }}>
                      实际合成效果预览（已代入人名）
                    </div>
                    {isMobile && (
                      <button
                        type="button"
                        onClick={() => setPreviewOpen(false)}
                        className="df-btn-ghost h-7 w-7 p-0"
                        aria-label="关闭预览"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                  <div className="mt-0.5 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                    主角：{worldPackMeta?.protagonistName || '主角'}
                    {worldPackMeta?.companionName ? ` · 重要互动角色：${worldPackMeta.companionName}` : ''}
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
                </div>

                <div className="flex-1 space-y-3 overflow-y-auto p-3.5 text-xs">
                  {previewData?.[previewAgent] && (
                    <>
                      <div className="df-surface overflow-hidden">
                        <div
                          className="flex items-center justify-between border-b px-3 py-2 text-[11px]"
                          style={{ borderColor: 'var(--border-subtle)' }}
                        >
                          <span className="font-semibold" style={{ color: 'var(--accent-secondary)' }}>
                            常驻前缀指令
                          </span>
                          <span className="font-mono text-[10px]" style={{ color: 'var(--text-muted)' }}>
                            ~{previewData[previewAgent].coldEstTokens} tok
                          </span>
                        </div>
                        <pre className="max-h-72 overflow-auto whitespace-pre-wrap p-3 font-mono text-[11px] leading-relaxed">
                          {previewData[previewAgent].coldText || '（无常驻模块）'}
                        </pre>
                      </div>

                      <div className="df-surface overflow-hidden">
                        <div
                          className="flex items-center justify-between border-b px-3 py-2 text-[11px]"
                          style={{ borderColor: 'var(--border-subtle)' }}
                        >
                          <span className="font-semibold" style={{ color: 'var(--accent-danger)' }}>
                            动态灵感区（本轮随机展开）
                          </span>
                          <span className="font-mono text-[10px]" style={{ color: 'var(--text-muted)' }}>
                            ~{previewData[previewAgent].hotEstTokens} tok
                          </span>
                        </div>
                        <pre className="max-h-56 overflow-auto whitespace-pre-wrap p-3 font-mono text-[11px] leading-relaxed">
                          {previewData[previewAgent].hotText || '（无动态模块）'}
                        </pre>
                      </div>
                    </>
                  )}
                </div>
              </aside>
            )}
          </div>
        </div>
      )}

      {/* ==================== MAIN TAB 2: 正文排版与净化规则 ==================== */}
      {mainTab === 'rules' && (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {isMobile && mobileRuleView !== 'editor' && (
            <div
              className="flex shrink-0 items-center justify-between gap-2 border-b px-3 py-2"
              style={{ background: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
            >
              <div className="df-segmented w-full text-xs">
                <button
                  type="button"
                  data-active={mobileRuleView === 'list' ? 'true' : 'false'}
                  onClick={() => setMobileRuleView('list')}
                  className="df-segmented-item h-7 flex-1 font-medium"
                  style={{ color: mobileRuleView === 'list' ? 'var(--accent-primary)' : 'var(--text-muted)' }}
                >
                  规则列表
                </button>
                <button
                  type="button"
                  data-active={mobileRuleView === 'tester' ? 'true' : 'false'}
                  onClick={() => setMobileRuleView('tester')}
                  className="df-segmented-item h-7 flex-1 font-medium"
                  style={{ color: mobileRuleView === 'tester' ? 'var(--accent-primary)' : 'var(--text-muted)' }}
                >
                  实时测试
                </button>
              </div>
            </div>
          )}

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
          {/* 左列：层级切换 + 规则列表 */}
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
              <div className="grid grid-cols-3 gap-1 text-[11px]">
                {(
                  [
                    ['global', `全局 (${globalTextRules.length})`],
                    ['preset', `预设 (${currentPreset?.textRules?.length || 0})`],
                    ['worldpack', `作品 (${worldPackMeta?.textRules?.length || 0})`],
                  ] as const
                ).map(([k, label]) => (
                  <button
                    key={k}
                    onClick={() => {
                      if (k === ruleTier) return;
                      if (ruleDirty && !window.confirm('当前规则有未保存修改，确认放弃并切换层级？')) return;
                      setRuleTier(k);
                      setEditingRule(null);
                    }}
                    className="rounded-lg py-1.5 font-medium transition-colors"
                    style={{
                      background: ruleTier === k ? 'var(--accent-primary-soft)' : 'var(--bg-elevated)',
                      color: ruleTier === k ? 'var(--accent-primary)' : 'var(--text-muted)',
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <button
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
                className="df-btn-primary w-full py-2 text-xs"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>在此层级新增规则</span>
              </button>
            </div>

            <div className="flex-1 space-y-2 overflow-y-auto p-3 text-xs">
              {activeTierRules.length === 0 ? (
                <div className="py-8 text-center text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  当前层级暂无自定义规则（合并共生效 {mergedAllRules.filter((r) => r.enabled).length} 条规则）。
                </div>
              ) : (
                activeTierRules.map((r) => {
                  const sm = SCOPE_META[r.scope];
                  const selected = editingRule?.id === r.id;
                  return (
                    <div
                      key={r.id}
                      onClick={() => {
                        if (editingRule?.id !== r.id && ruleDirty && !window.confirm('当前规则有未保存修改，确认放弃并切换？')) {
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
                                await persistTierRules(next);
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

          {/* 右列：规则编辑器 + 实时测试框 */}
          <div
            className={`${
              isMobile
                ? mobileRuleView === 'editor' || mobileRuleView === 'tester'
                  ? 'flex-1 overflow-y-auto p-3'
                  : 'hidden'
                : 'flex-1 overflow-y-auto p-5'
            }`}
          >
            <div className="mx-auto max-w-5xl space-y-5 text-xs">
              {editingRule && (!isMobile || mobileRuleView === 'editor') && (
                <section className="df-card df-fade-in space-y-3 p-3.5 sm:p-4" style={{ borderColor: 'var(--border-strong)' }}>
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-bold" style={{ color: 'var(--accent-primary)' }}>
                      {ruleIsNew ? '新建规则' : `编辑规则：${editingRule.name}`}
                    </span>
                    <div className="flex gap-2">
                      {!ruleIsNew && (
                        <button
                          onClick={async () => {
                            if (!window.confirm(`删除规则「${editingRule.name}」？`)) return;
                            try {
                              await persistTierRules(activeTierRules.filter((x) => x.id !== editingRule.id));
                              setEditingRule(null);
                              if (isMobile) setMobileRuleView('list');
                            } catch (err) {
                              pushError('正文规则', '删除规则失败', err);
                            }
                          }}
                          className="df-btn px-2.5 py-1 text-xs"
                          style={{ color: 'var(--accent-danger)' }}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                      <button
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
                        onChange={(e) => setEditingRule({ ...editingRule, order: Number(e.target.value) || 50 })}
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
                              componentConfig: { ...(editingRule.componentConfig || {}), titleTemplate: e.target.value },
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
                              componentConfig: { ...(editingRule.componentConfig || {}), bodyTemplate: e.target.value },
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
                              componentConfig: { ...(editingRule.componentConfig || {}), htmlTemplate: e.target.value },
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
              )}

              {/* 实时测试框 */}
              {(!isMobile || mobileRuleView === 'tester' || mobileRuleView === 'editor') && (
              <section className="df-card overflow-hidden">
                <div
                  className="flex flex-wrap items-center justify-between gap-2 border-b px-3.5 py-3 sm:px-4"
                  style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
                >
                  <span className="flex items-center gap-1.5 font-bold" style={{ color: 'var(--accent-primary)' }}>
                    <FlaskConical className="h-4 w-4 shrink-0" />
                    <span>实时效果测试台</span>
                  </span>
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
                </div>

                <div className="grid grid-cols-1 divide-y lg:grid-cols-2 lg:divide-x lg:divide-y-0" style={{ borderColor: 'var(--border-subtle)' }}>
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
                      输出结果（当前合并生效 {mergedAllRules.filter((r) => r.enabled).length} 条规则）
                    </div>
                    {testView === 'display' ? (
                      <div className="df-surface max-h-[340px] overflow-y-auto p-3.5 sm:p-4">
                        <ProseRenderer
                          prose={testOutputs.afterStore}
                          explicitSkills={worldPackMeta?.explicitSkills}
                          textRules={mergedAllRules}
                          uiExtensions={worldPackMeta?.uiExtensions}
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
              </section>
              )}
            </div>
          </div>
        </div>
        </div>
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
