import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Compass,
  Copy,
  Cpu,
  Database,
  Eye,
  FileText,
  Filter,
  Image as ImageIcon,
  Keyboard,
  Layers,
  ListChecks,
  Moon,
  Palette,
  RefreshCw,
  Save,
  ScrollText,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Type,
  XCircle,
  Zap,
} from 'lucide-react';
import {
  PROSE_SCALE_META,
  READING_FONT_META,
  THEME_PRESETS,
  type ProseScalePreset,
  type ReadingFontOverride,
} from '../../shared/themes.js';
import type {
  MemoryRerankMode,
  PipelineNotice,
  ProseDrillMode,
  QueryRewriteMode,
  ReasoningEffort,
  RouterProviderKind,
  ThemePresetId,
  TurnInspectSnapshot,
  UiColorMode,
  UiTerminology,
} from '../../shared/types.js';
import type {
  UiAmbienceSettings,
  UiFeatureSettings,
  UiInputSettings,
  UiScrollMode,
} from '../../shared/ui-state.js';
import {
  api,
  assetUrl,
  type EngineSettingsPayload,
  type InspectableTurnItem,
  type ModelEndpointKey,
  type ModelEndpointPatchPayload,
  type ModelProbeResult,
  type SaveDetailPayload,
} from '../api.js';
import { DfSelect } from './DfSelect.js';
import { LogsPanel } from './LogsPanel.js';
import { TurnStateDiagnosticsPanel } from './TurnStateDiagnosticsPanel.js';
import { TurnTracePanel } from './TurnTracePanel.js';
import type { ThemeTransitionOrigin } from '../theme.js';

export type SettingsTab = 'engine' | 'appearance' | 'diagnostics';

export interface SettingsJumpRequest {
  tab: SettingsTab;
  diagSubTab?: 'inspect' | 'logs';
  turnId?: string;
  nonce: number;
}

interface Props {
  isMobile: boolean;
  activeSave: SaveDetailPayload | null;
  jumpRequest: SettingsJumpRequest | null;
  settings: EngineSettingsPayload | null;
  terminology: Required<UiTerminology>;
  themeOverride: ThemePresetId | 'auto';
  resolvedPresetId: ThemePresetId;
  colorMode: UiColorMode;
  readingFont: ReadingFontOverride;
  proseScale: ProseScalePreset;
  ambience: UiAmbienceSettings;
  inputSettings: UiInputSettings;
  features: UiFeatureSettings;
  onThemeOverrideChange: (val: ThemePresetId | 'auto', origin?: ThemeTransitionOrigin) => void;
  onColorModeChange: (mode: UiColorMode, origin?: ThemeTransitionOrigin) => void;
  onReadingFontChange: (font: ReadingFontOverride) => void;
  onProseScaleChange: (scale: ProseScalePreset) => void;
  onAmbienceChange: (patch: Partial<UiAmbienceSettings>) => void;
  onInputSettingsChange: (patch: Partial<UiInputSettings>) => void;
  onFeaturesChange: (patch: Partial<UiFeatureSettings>) => void;
  onSettingsUpdated: (next: EngineSettingsPayload) => void;
  onNotice?: (notice: PipelineNotice) => void;
}

type InspectSubTab = 'trace' | 'entities' | 'memories' | 'state' | 'prompt';

interface ModelDraftItem {
  baseUrl: string;
  model: string;
  apiKey: string;
  timeoutMs: number;
  effort?: ReasoningEffort;
  fastEffort?: ReasoningEffort;
  protocol?: 'openai' | 'anthropic';
  disableThinking?: boolean;
  reuseSiliconFlowKey?: boolean;
  copyKeyFrom?: ModelEndpointKey;
}

const MODEL_KEYS: ModelEndpointKey[] = ['writer', 'logic', 'fastRewrite', 'jev', 'embedding', 'rerank'];

const RERANK_QUICK_PRESETS = [
  { label: 'Qwen3-Reranker-8B', model: 'Qwen/Qwen3-Reranker-8B', baseUrl: 'https://api.siliconflow.cn/v1/rerank' },
  { label: 'Qwen3-Reranker-4B', model: 'Qwen/Qwen3-Reranker-4B', baseUrl: 'https://api.siliconflow.cn/v1/rerank' },
];

const FAST_REWRITE_QUICK_PRESETS: Array<{
  label: string;
  model: string;
  baseUrl?: string;
  protocol: 'openai' | 'anthropic';
  disableThinking: boolean;
  reuseLogic?: boolean;
}> = [
  {
    label: 'Qwen3-14B (关思考·推荐)',
    model: 'Qwen/Qwen3-14B',
    baseUrl: 'https://api.siliconflow.cn/v1/chat/completions',
    protocol: 'openai',
    disableThinking: true,
  },
  {
    label: 'Qwen3-30B-A3B-Inst',
    model: 'Qwen/Qwen3-30B-A3B-Instruct-2507',
    baseUrl: 'https://api.siliconflow.cn/v1/chat/completions',
    protocol: 'openai',
    disableThinking: false,
  },
  {
    label: 'Qwen2.5-32B-Inst',
    model: 'Qwen/Qwen2.5-32B-Instruct',
    baseUrl: 'https://api.siliconflow.cn/v1/chat/completions',
    protocol: 'openai',
    disableThinking: false,
  },
  {
    label: '复用 logic 模型',
    model: '__REUSE_LOGIC__',
    protocol: 'anthropic',
    disableThinking: false,
    reuseLogic: true,
  },
];

function buildModelDrafts(settings: EngineSettingsPayload | null): Record<ModelEndpointKey, ModelDraftItem> {
  const empty = (): ModelDraftItem => ({ baseUrl: '', model: '', apiKey: '', timeoutMs: 30000 });
  const out: Record<ModelEndpointKey, ModelDraftItem> = {
    writer: empty(),
    logic: empty(),
    fastRewrite: empty(),
    jev: empty(),
    embedding: empty(),
    rerank: empty(),
  };
  if (!settings) return out;
  for (const k of MODEL_KEYS) {
    const info = settings.models[k];
    if (!info) continue;
    out[k] = {
      baseUrl: info.baseUrl,
      model: info.model,
      apiKey: '',
      timeoutMs: info.timeoutMs ?? 30000,
      effort: info.effort,
      fastEffort: info.fastEffort,
      protocol: info.protocol,
      disableThinking: info.disableThinking,
    };
  }
  return out;
}

const LAYER_META: Record<'L0_cold' | 'L0_l2_volumes' | 'L1_window' | 'L2_hot', { title: string; color: string }> = {
  L0_cold: { title: 'L0 极冷基座', color: '#34d399' },
  L0_l2_volumes: { title: 'L0 阶段卷宗', color: '#60a5fa' },
  L1_window: { title: 'L1 近期滑窗', color: '#f59e0b' },
  L2_hot: { title: 'L2 实时热区', color: '#f87171' },
};

export const InspectorSettingsWorkspace: React.FC<Props> = ({
  isMobile,
  activeSave,
  jumpRequest,
  settings,
  terminology,
  themeOverride,
  resolvedPresetId,
  colorMode,
  readingFont,
  proseScale,
  ambience,
  inputSettings,
  features,
  onThemeOverrideChange,
  onColorModeChange,
  onReadingFontChange,
  onProseScaleChange,
  onAmbienceChange,
  onInputSettingsChange,
  onFeaturesChange,
  onSettingsUpdated,
  onNotice,
}) => {
  const [tab, setTab] = useState<SettingsTab>('engine');
  const [diagSubTab, setDiagSubTab] = useState<'inspect' | 'logs'>('inspect');
  const [mobileInspectView, setMobileInspectView] = useState<'list' | 'detail'>('list');
  const [advancedRetrievalOpen, setAdvancedRetrievalOpen] = useState(false);
  const [busyGlobalBg, setBusyGlobalBg] = useState(false);
  const globalBgRef = useRef<HTMLInputElement | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Inspector state
  const [turnList, setTurnList] = useState<InspectableTurnItem[]>([]);
  const [selectedTurnId, setSelectedTurnId] = useState<string>('');
  const [inspectSubTab, setInspectSubTab] = useState<InspectSubTab>('prompt');
  const [snapshot, setSnapshot] = useState<TurnInspectSnapshot | null>(null);
  const [snapLoading, setSnapLoading] = useState(false);
  const [expandedSegments, setExpandedSegments] = useState<Record<number, boolean>>({});
  const [promptFilter, setPromptFilter] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Settings & Model Health state
  const [retrievalDraft, setRetrievalDraft] = useState(settings?.retrieval || null);
  const [modelDrafts, setModelDrafts] = useState<Record<ModelEndpointKey, ModelDraftItem>>(() =>
    buildModelDrafts(settings),
  );
  const [savingModels, setSavingModels] = useState(false);
  const [savingModelKey, setSavingModelKey] = useState<ModelEndpointKey | null>(null);
  const [savingSettings, setSavingSettings] = useState(false);
  const [probingKey, setProbingKey] = useState<string | null>(null);
  const [probeResults, setProbeResults] = useState<Record<string, ModelProbeResult>>({});

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 2400);
  };

  useEffect(() => {
    if (settings) {
      setRetrievalDraft(structuredClone(settings.retrieval));
      setModelDrafts(buildModelDrafts(settings));
    }
  }, [settings]);

  useEffect(() => {
    if (!jumpRequest) return;
    setTab(jumpRequest.tab);
    if (jumpRequest.tab === 'diagnostics') {
      if (jumpRequest.diagSubTab) setDiagSubTab(jumpRequest.diagSubTab);
      if (jumpRequest.turnId) {
        setDiagSubTab('inspect');
        setSelectedTurnId(jumpRequest.turnId);
        setMobileInspectView('detail');
      }
    }
  }, [jumpRequest]);

  useEffect(() => {
    if (!activeSave) {
      setTurnList([]);
      setSnapshot(null);
      return;
    }
    let alive = true;
    void api
      .listInspectableTurns(activeSave.meta.id)
      .then((res) => {
        if (!alive) return;
        setTurnList(res.turns);
        if (res.turns.length > 0) {
          setSelectedTurnId((cur) =>
            cur && res.turns.some((t) => t.turnId === cur) ? cur : res.turns[res.turns.length - 1].turnId,
          );
        } else {
          setSelectedTurnId('');
          setSnapshot(null);
        }
      })
      .catch((err) => {
        if (!alive) return;
        onNotice?.({
          id: `ntc_ins_list_${Date.now().toString(36)}`,
          level: 'error',
          stage: '全栈透视镜',
          title: '读取可诊断回合列表失败',
          detail: err instanceof Error ? err.message : String(err),
          createdAt: Date.now(),
        });
      });
    return () => {
      alive = false;
    };
  }, [activeSave?.meta.id, activeSave?.meta.headTurnId, onNotice]);

  useEffect(() => {
    if (!activeSave || !selectedTurnId || tab !== 'diagnostics' || diagSubTab !== 'inspect') return;
    let mounted = true;
    setSnapLoading(true);
    void api
      .inspectTurn(activeSave.meta.id, selectedTurnId)
      .then((res) => {
        if (!mounted) return;
        setSnapshot(res.snapshot);
        if (res.snapshot && res.snapshot.promptSegments.length > 0) {
          const lastIdx = res.snapshot.promptSegments.length - 1;
          setExpandedSegments({ [lastIdx]: true });
        }
      })
      .finally(() => {
        if (mounted) setSnapLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [activeSave?.meta.id, selectedTurnId, tab, diagSubTab]);

  const copyText = (key: string, text: string) => {
    void navigator.clipboard?.writeText(text).then(() => {
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 1500);
    });
  };

  const buildPatchForModel = (k: ModelEndpointKey): ModelEndpointPatchPayload => {
    const d = modelDrafts[k];
    const patch: ModelEndpointPatchPayload = {
      baseUrl: d.baseUrl.trim(),
      model: d.model.trim(),
      timeoutMs: Number(d.timeoutMs) || undefined,
    };
    if (d.apiKey.trim()) patch.apiKey = d.apiKey.trim();
    if (d.reuseSiliconFlowKey) patch.reuseSiliconFlowKey = true;
    if (d.copyKeyFrom) patch.copyKeyFrom = d.copyKeyFrom;
    if (k === 'logic') {
      if (d.effort) patch.effort = d.effort;
      if (d.fastEffort) patch.fastEffort = d.fastEffort;
    }
    if (k === 'fastRewrite') {
      if (d.protocol) patch.protocol = d.protocol;
      if (typeof d.disableThinking === 'boolean') patch.disableThinking = d.disableThinking;
    }
    return patch;
  };

  const pushError = useCallback(
    (stage: string, title: string, err: unknown) => {
      onNotice?.({
        id: `ntc_ins_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        level: 'error',
        stage,
        title,
        detail: err instanceof Error ? err.message : String(err),
        createdAt: Date.now(),
      });
    },
    [onNotice],
  );

  const reversedTurnList = useMemo(() => [...turnList].reverse(), [turnList]);

  const handleSaveAllModels = async () => {
    setSavingModels(true);
    try {
      const modelsPatch: Partial<Record<ModelEndpointKey, ModelEndpointPatchPayload>> = {};
      for (const k of MODEL_KEYS) {
        modelsPatch[k] = buildPatchForModel(k);
      }
      const updated = await api.updateSettings({ models: modelsPatch });
      onSettingsUpdated(updated);
      showToast('全 6 路模型配置已热保存（无需重启服务端）');
    } catch (err) {
      pushError('模型配置', '保存模型配置失败', err);
    } finally {
      setSavingModels(false);
    }
  };

  const handleSaveSingleModel = async (k: ModelEndpointKey) => {
    setSavingModelKey(k);
    try {
      const updated = await api.updateSettings({
        models: { [k]: buildPatchForModel(k) },
      });
      onSettingsUpdated(updated);
      showToast(`已保存 ${k} 模型配置并热生效`);
    } catch (err) {
      pushError('模型配置', `保存 ${k} 模型配置失败`, err);
    } finally {
      setSavingModelKey(null);
    }
  };

  const handleSaveSettings = async () => {
    if (!retrievalDraft) return;
    setSavingSettings(true);
    try {
      const updated = await api.updateSettings({
        retrieval: retrievalDraft,
        logicEffort: modelDrafts.logic.effort,
        logicFastEffort: modelDrafts.logic.fastEffort,
      });
      onSettingsUpdated(updated);
      showToast('检索与上下文丰满度配置已持久保存');
    } catch (err) {
      pushError('引擎设置', '保存检索与上下文配置失败', err);
    } finally {
      setSavingSettings(false);
    }
  };

  const handleProbeModels = async (target: 'all' | ModelEndpointKey) => {
    setProbingKey(target);
    try {
      const { results } = await api.testModels(target);
      setProbeResults((prev) => {
        const next = { ...prev };
        for (const r of results) next[r.key] = r;
        return next;
      });
      const okCount = results.filter((r) => r.ok).length;
      showToast(`连通体检完成：${okCount}/${results.length} 正常`);
    } catch (err) {
      pushError('模型连通体检', '体检请求失败', err);
    } finally {
      setProbingKey(null);
    }
  };

  const handleUploadGlobalBg = async (file: File) => {
    setBusyGlobalBg(true);
    try {
      const uploaded = await api.uploadAsset('global', file);
      onAmbienceChange({ globalBackground: uploaded.asset.id });
      showToast('已更换全局阅读背景');
    } catch (err) {
      pushError('外观设置', '上传全局背景失败', err);
    } finally {
      setBusyGlobalBg(false);
    }
  };

  const ls = snapshot?.layerSummary;
  const layerBars = ls
    ? [
        { key: 'L0_cold' as const, tokens: ls.l0ColdEstTokens, chars: ls.l0ColdChars },
        { key: 'L0_l2_volumes' as const, tokens: ls.l0VolumesEstTokens, chars: ls.l0VolumesChars },
        { key: 'L1_window' as const, tokens: ls.l1WindowEstTokens, chars: ls.l1WindowChars },
        { key: 'L2_hot' as const, tokens: ls.l2HotEstTokens, chars: ls.l2HotChars },
      ]
    : [];

  const totalInputAll = snapshot
    ? snapshot.tokenUsage.writerInputTokens +
      snapshot.tokenUsage.writerCacheReadTokens +
      snapshot.tokenUsage.writerCacheCreateTokens
    : 0;
  const cacheHitPct =
    snapshot && totalInputAll > 0
      ? Math.round((snapshot.tokenUsage.writerCacheReadTokens / totalInputAll) * 100)
      : null;

  return (
    <main className="df-canvas relative flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* 顶部标题（桌面展示）+ 统一三页签切换栏 */}
      <div
        className="df-glass shrink-0 border-b"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <div className="hidden items-center justify-between gap-3 px-6 pb-2 pt-3.5 sm:flex">
          <div className="flex items-center gap-3">
            <div
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl"
              style={{ background: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' }}
            >
              <SlidersHorizontal className="h-4 w-4" />
            </div>
            <div>
              <h1 className="text-sm font-bold">系统设置</h1>
              <p className="mt-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                模型接口与记忆策略 · 主题字体与全局背景 · 回合透视与运行日志
              </p>
            </div>
          </div>
        </div>

        <div className="df-hscroll flex items-center gap-1 px-3 sm:px-6">
          {(
            [
              ['engine', '模型与策略', Cpu],
              ['appearance', '阅读与外观', Palette],
              ['diagnostics', '系统诊断', Activity],
            ] as const
          ).map(([id, label, Icon]) => {
            const active = tab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className="flex h-10 shrink-0 items-center gap-1.5 border-b-2 px-3 text-xs transition-colors"
                style={{
                  borderColor: active ? 'var(--accent-primary)' : 'transparent',
                  color: active ? 'var(--accent-primary)' : 'var(--text-muted)',
                  fontWeight: active ? 600 : 400,
                }}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* ==================== TAB 3: 系统诊断（回合透视 + 运行日志） ==================== */}
      {tab === 'diagnostics' && (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <div
            className="flex shrink-0 items-center justify-between gap-2 border-b px-3 py-2 sm:px-6"
            style={{ background: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
          >
            <div className="df-segmented text-xs">
              <button
                type="button"
                data-active={diagSubTab === 'inspect' ? 'true' : 'false'}
                onClick={() => setDiagSubTab('inspect')}
                className="df-segmented-item h-7 px-3 font-medium"
                style={{
                  color: diagSubTab === 'inspect' ? 'var(--accent-primary)' : 'var(--text-muted)',
                }}
              >
                <Activity className="h-3.5 w-3.5 shrink-0" />
                <span>回合透视</span>
              </button>
              <button
                type="button"
                data-active={diagSubTab === 'logs' ? 'true' : 'false'}
                onClick={() => setDiagSubTab('logs')}
                className="df-segmented-item h-7 px-3 font-medium"
                style={{
                  color: diagSubTab === 'logs' ? 'var(--accent-primary)' : 'var(--text-muted)',
                }}
              >
                <ScrollText className="h-3.5 w-3.5 shrink-0" />
                <span>运行日志</span>
              </button>
            </div>
            {diagSubTab === 'inspect' && activeSave && (
              <span className="hidden truncate text-[11px] sm:inline" style={{ color: 'var(--text-muted)' }}>
                当前{terminology.saveUnit}：{activeSave.meta.title}（{turnList.length} 回）
              </span>
            )}
          </div>

          {diagSubTab === 'logs' ? (
            <LogsPanel />
          ) : (
            <div className="flex min-h-0 flex-1 overflow-hidden">
              {/* 左侧回合列表：桌面固定列，手机端仅 list 模式展示 */}
              {(!isMobile || mobileInspectView === 'list') && (
                <div
                  className={
                    isMobile
                      ? 'flex min-h-0 flex-1 flex-col'
                      : 'flex w-72 shrink-0 flex-col border-r'
                  }
                  style={{ background: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
                >
                  <div
                    className="border-b px-3.5 py-2.5 text-xs font-semibold"
                    style={{ borderColor: 'var(--border-subtle)', color: 'var(--accent-primary)' }}
                  >
                    主线诊断回合（{turnList.length}）
                  </div>
                  <div className="flex-1 space-y-1.5 overflow-y-auto p-2.5">
                    {turnList.length === 0 ? (
                      <div className="py-10 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
                        尚未推进正式回合，发送首条行动后即可查看完整提示词与召回快照。
                      </div>
                    ) : (
                      reversedTurnList.map((t) => {
                        const active = selectedTurnId === t.turnId;
                        return (
                          <button
                            key={t.turnId}
                            type="button"
                            onClick={() => {
                              setSelectedTurnId(t.turnId);
                              if (isMobile) setMobileInspectView('detail');
                            }}
                            className="w-full rounded-xl p-2.5 text-left text-xs transition-colors"
                            style={{
                              background: active ? 'var(--accent-primary-soft)' : 'var(--bg-elevated)',
                            }}
                          >
                            <div className="flex items-center justify-between">
                              <span className="font-bold" style={{ color: active ? 'var(--accent-primary)' : 'var(--text-main)' }}>
                                第 {t.turnIndex} {terminology.turnUnit}
                              </span>
                              <span className="font-mono text-[10px]" style={{ color: 'var(--text-muted)' }}>
                                {t.proseChars}字
                              </span>
                            </div>
                            <div className="mt-1 truncate text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                              {t.userInputPreview || '（无输入）'}
                            </div>
                            <div className="mt-1 flex items-center justify-between text-[10px]" style={{ color: 'var(--text-muted)' }}>
                              <span>
                                档 {t.activatedLoreCount} · 记 {t.recalledMemoryCount}
                              </span>
                              <span style={{ color: t.hasFullSnapshot ? 'var(--accent-secondary)' : 'var(--text-muted)' }}>
                                {t.hasFullSnapshot ? '完整快照' : '无快照'}
                              </span>
                            </div>
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              )}

              {/* 右侧全屏诊断台：桌面固定展示，手机端仅 detail 模式展示 */}
              {(!isMobile || mobileInspectView === 'detail') && (
                <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
                  {isMobile && (
                    <div
                      className="flex shrink-0 items-center justify-between border-b px-3 py-2"
                      style={{ background: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
                    >
                      <button
                        type="button"
                        onClick={() => setMobileInspectView('list')}
                        className="df-btn-ghost h-8 gap-1 px-2 text-xs"
                        style={{ color: 'var(--accent-primary)' }}
                      >
                        <ArrowLeft className="h-3.5 w-3.5" />
                        <span>返回回合列表</span>
                      </button>
                      {snapshot && (
                        <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
                          第 {snapshot.turnIndex} {terminology.turnUnit}
                        </span>
                      )}
                    </div>
                  )}
                  {snapLoading ? (
                    <div className="flex flex-1 items-center justify-center text-xs" style={{ color: 'var(--text-muted)' }}>
                      正在加载回合诊断快照…
                    </div>
                  ) : !snapshot ? (
                    <div className="flex flex-1 items-center justify-center text-xs" style={{ color: 'var(--text-muted)' }}>
                      请从左侧选择一个回合进行全透视诊断。
                    </div>
                  ) : (
                    <>
                      <div
                        className="space-y-3 border-b p-3.5 text-xs sm:p-4"
                        style={{ background: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
                      >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold">
                        第 {snapshot.turnIndex} {terminology.turnUnit}诊断快照
                      </span>
                      <span
                        className="df-pill h-5 px-2 text-[10px]"
                        style={{ background: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' }}
                      >
                        {snapshot.directorMode === 'deep' ? (
                          <Compass className="h-3 w-3 shrink-0" />
                        ) : (
                          <Zap className="h-3 w-3 shrink-0" />
                        )}
                        <span>{snapshot.directorMode === 'deep' ? '深谋导演' : '极速两段式'}</span>
                      </span>
                      <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                        路由：{snapshot.routingMode}
                        {snapshot.currentRegion ? `大区：${snapshot.currentRegion} · ` : ''} 记忆：{snapshot.memoryRerankMode} ({snapshot.memoryMethod})
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
                    <div className="df-surface p-2.5">
                      <div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>全管线耗时</div>
                      <div className="mt-1 font-mono font-semibold">
                        P0 {snapshot.timings.pass0Ms}ms · 首字 {(snapshot.timings.pass2FirstTokenMs / 1000).toFixed(1)}s · 总 {(snapshot.timings.pass2TotalMs / 1000).toFixed(1)}s
                      </div>
                    </div>
                    <div className="df-surface p-2.5">
                      <div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>真实 Token 与 KV Cache</div>
                      <div className="mt-1 font-mono font-semibold">
                        入 {totalInputAll.toLocaleString()} · 出 {snapshot.tokenUsage.writerOutputTokens.toLocaleString()}
                        {cacheHitPct !== null ? ` · 命中 ${cacheHitPct}%` : ''}
                      </div>
                    </div>
                    <div className="df-surface p-2.5">
                      <div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>实体路由 / 记忆召回</div>
                      <div className="mt-1 font-mono font-semibold">
                        实体 {snapshot.activatedEntities.length} · 记忆 {snapshot.recalledMemories.length}/{snapshot.recalledMemories.length + snapshot.candidateMemories.length} · 边 {snapshot.relationsCount}
                      </div>
                    </div>
                    <div className="df-surface p-2.5">
                      <div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>上下文预算（300K 红线）</div>
                      <div className="mt-1 font-mono font-semibold">
                        ~{(ls?.totalEstTokens || 0).toLocaleString()} tok ({(((ls?.totalEstTokens || 0) / 300000) * 100).toFixed(1)}%)
                      </div>
                    </div>
                  </div>

                  {ls && ls.totalEstTokens > 0 && (
                    <div>
                      <div className="flex h-3 w-full overflow-hidden rounded-full" style={{ background: 'var(--bg-app)' }}>
                        {layerBars.map((b) => {
                          const pct = (b.tokens / Math.max(1, ls.totalEstTokens)) * 100;
                          if (pct <= 0) return null;
                          return (
                            <div
                              key={b.key}
                              style={{ width: `${pct}%`, background: LAYER_META[b.key].color }}
                              title={`${LAYER_META[b.key].title}: ~${b.tokens} tok (${pct.toFixed(1)}%)`}
                            />
                          );
                        })}
                      </div>
                      <div className="mt-1.5 flex flex-wrap gap-4 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                        {layerBars.map((b) => (
                          <span key={b.key} className="flex items-center gap-1.5">
                            <span className="inline-block h-2 w-2 rounded-full" style={{ background: LAYER_META[b.key].color }} />
                            <span>
                              {LAYER_META[b.key].title}: ~{b.tokens.toLocaleString()} tok
                            </span>
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {/* 内层 Sub-tabs */}
                <div
                  className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2 text-xs sm:px-4"
                  style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-panel)' }}
                >
                  <div className="df-hscroll flex gap-1">
                    {(
                      [
                        ['prompt', `完整组装 Prompt (${snapshot.promptSegments.length}段)`, FileText],
                        ['trace', `处理流程 (${(snapshot.trace || []).length}步)`, ListChecks],
                        ['entities', `设定路由 (${snapshot.activatedEntities.length}/${snapshot.candidateEntities.length})`, Layers],
                        ['memories', `记忆精排 (${snapshot.recalledMemories.length}/${snapshot.candidateMemories.length})`, Database],
                        [
                          'state',
                          (snapshot.directiveEvaluations?.length ?? 0) > 0
                            ? `状态与指令 (${snapshot.directiveEvaluations!.filter((d) => d.status === 'active').length}/${snapshot.directiveEvaluations!.length})`
                            : '状态与指令',
                          Filter,
                        ],
                      ] as const
                    ).map(([id, label, Icon]) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setInspectSubTab(id)}
                        className="flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium"
                        style={{
                          background: inspectSubTab === id ? 'var(--accent-primary-soft)' : 'transparent',
                          color: inspectSubTab === id ? 'var(--accent-primary)' : 'var(--text-muted)',
                        }}
                      >
                        <Icon className="h-3.5 w-3.5" />
                        <span>{label}</span>
                      </button>
                    ))}
                  </div>

                  {inspectSubTab === 'prompt' && snapshot.promptSegments.length > 0 && (
                    <div className="flex items-center gap-2">
                      <input
                        value={promptFilter}
                        onChange={(e) => setPromptFilter(e.target.value)}
                        placeholder="过滤关键词…"
                        className="df-input w-40 px-2.5 py-1 text-[11px]"
                      />
                      <button
                        onClick={() => {
                          const allOpen = snapshot.promptSegments.every((_, i) => expandedSegments[i]);
                          const next: Record<number, boolean> = {};
                          snapshot.promptSegments.forEach((_, i) => {
                            next[i] = !allOpen;
                          });
                          setExpandedSegments(next);
                        }}
                        className="df-btn px-2.5 py-1 text-[11px]"
                      >
                        {snapshot.promptSegments.every((_, i) => expandedSegments[i]) ? '全部折叠' : '全部展开'}
                      </button>
                      <button
                        onClick={() =>
                          copyText(
                            'all',
                            snapshot.promptSegments.map((s) => `===== ${s.label} =====\n${s.content}`).join('\n\n'),
                          )
                        }
                        className="df-btn-primary px-2.5 py-1 text-[11px]"
                      >
                        {copiedKey === 'all' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                        <span>{copiedKey === 'all' ? '已复制' : '复制完整 Prompt'}</span>
                      </button>
                    </div>
                  )}
                </div>

                <div className="flex-1 overflow-y-auto p-3.5 text-xs sm:p-5">
                  {inspectSubTab === 'trace' && (
                    <div className="space-y-3">
                      {!snapshot.trace || snapshot.trace.length === 0 ? (
                        <div style={{ color: 'var(--text-muted)' }}>该历史回合未记录分步轨迹。</div>
                      ) : (
                        <TurnTracePanel steps={snapshot.trace} />
                      )}
                    </div>
                  )}

                  {inspectSubTab === 'prompt' && (
                    <div className="space-y-2.5">
                      {snapshot.promptSegments
                        .map((seg, idx) => ({ seg, idx }))
                        .filter(({ seg }) =>
                          promptFilter.trim()
                            ? seg.label.toLowerCase().includes(promptFilter.toLowerCase()) ||
                              seg.content.toLowerCase().includes(promptFilter.toLowerCase())
                            : true,
                        )
                        .map(({ seg, idx }) => {
                          const open = Boolean(expandedSegments[idx]);
                          const meta = LAYER_META[seg.layer];
                          return (
                            <div key={idx} className="df-card overflow-hidden">
                              <div className="flex items-center justify-between gap-2 px-4 py-2.5">
                                <button
                                  onClick={() => setExpandedSegments((prev) => ({ ...prev, [idx]: !prev[idx] }))}
                                  className="flex min-w-0 flex-1 items-center gap-2 text-left"
                                >
                                  {open ? <ChevronDown className="h-4 w-4 shrink-0" /> : <ChevronRight className="h-4 w-4 shrink-0" />}
                                  <span
                                    className="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold"
                                    style={{ background: `${meta.color}22`, color: meta.color }}
                                  >
                                    {meta.title}
                                  </span>
                                  <span className="truncate font-semibold">{seg.label}</span>
                                  {seg.cacheControl && (
                                    <span className="shrink-0 rounded px-1.5 py-0.5 text-[10px]" style={{ background: 'var(--accent-secondary-soft)', color: 'var(--accent-secondary)' }}>
                                      KV Cache
                                    </span>
                                  )}
                                </button>
                                <div className="flex shrink-0 items-center gap-2 font-mono text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                                  <span>~{seg.estimatedTokens.toLocaleString()} tok</span>
                                  <button
                                    onClick={() => copyText(`s_${idx}`, seg.content)}
                                    className="df-btn p-1"
                                  >
                                    {copiedKey === `s_${idx}` ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                                  </button>
                                </div>
                              </div>
                              {open && (
                                <pre
                                  className="max-h-[52vh] overflow-auto whitespace-pre-wrap break-words border-t p-4 font-mono text-[11px] leading-relaxed"
                                  style={{ background: 'var(--bg-app)', borderColor: 'var(--border-subtle)' }}
                                >
                                  {seg.content}
                                </pre>
                              )}
                            </div>
                          );
                        })}
                    </div>
                  )}

                  {inspectSubTab === 'entities' && (
                    <div className="space-y-5">
                      <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
                        {snapshot.activatedEntities.map((e) => (
                          <div
                            key={e.id}
                            className="df-card p-3.5"
                            style={{ borderColor: 'var(--accent-secondary)', background: 'var(--accent-secondary-soft)' }}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-bold">
                                {e.comment} <span className="font-normal opacity-70">[{e.category}]</span>
                              </span>
                              <span className="rounded px-1.5 py-0.5 font-mono text-[10px]" style={{ background: 'var(--bg-page)', color: 'var(--accent-secondary)' }}>
                                {e.score.toFixed(3)}
                              </span>
                            </div>
                            <div className="mt-1 text-[10.5px]" style={{ color: 'var(--accent-primary)' }}>
                              {e.detailLevel ? `[${e.detailLevel}] ` : ''}
                              {e.reason}
                              {e.threshold !== undefined ? ` · 阈值 ${e.threshold}` : ''}
                            </div>
                            {e.cardPreview && (
                              <div className="mt-1 line-clamp-2 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                                {e.cardPreview}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                      {snapshot.candidateEntities.length > 0 && (
                        <div>
                          <div className="mb-2 font-semibold" style={{ color: 'var(--text-muted)' }}>
                            未激活高分候选（排查漏召回）
                          </div>
                          <div className="space-y-1.5">
                            {snapshot.candidateEntities.map((e) => (
                              <div key={e.id} className="df-surface flex items-center justify-between px-3 py-2">
                                <span>
                                  <strong>{e.comment}</strong>{' '}
                                  <span style={{ color: 'var(--text-muted)' }}>[{e.category}] · {e.reason}</span>
                                </span>
                                <span className="font-mono text-[11px]" style={{ color: 'var(--text-muted)' }}>
                                  {e.score.toFixed(3)}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {inspectSubTab === 'memories' && (
                    <div className="space-y-5">
                      <div className="space-y-2.5">
                        {snapshot.recalledMemories.length === 0 ? (
                          <div className="df-card py-8 text-center" style={{ color: 'var(--text-muted)' }}>
                            本轮未注入远期剧情记忆（方式：{snapshot.memoryMethod}）。
                          </div>
                        ) : (
                          snapshot.recalledMemories.map((m) => (
                            <div
                              key={m.memoryId}
                              className="df-card p-3.5"
                              style={{ borderColor: 'var(--accent-secondary)', background: 'var(--accent-secondary-soft)' }}
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="font-bold" style={{ color: 'var(--accent-primary)' }}>
                                  第 {m.turnIndex} {terminology.turnUnit} · {m.eraDate} · {m.location}
                                </span>
                                <div className="flex flex-wrap gap-1.5 font-mono text-[10px]">
                                  {m.deliveryMode === 'full_prose' && (
                                    <span className="rounded px-1.5 py-0.5 font-sans font-semibold" style={{ background: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' }}>
                                      无损原稿直出
                                    </span>
                                  )}
                                  {m.deliveryMode === 'snippet_card' && (
                                    <span className="rounded px-1.5 py-0.5 font-sans" style={{ background: 'var(--bg-page)', color: 'var(--text-secondary)' }}>
                                      富卡+原段
                                    </span>
                                  )}
                                  {m.rrfRank !== undefined && <span className="rounded px-1.5 py-0.5" style={{ background: 'var(--bg-page)' }}>RRF #{m.rrfRank}</span>}
                                  {m.proseFtsRank !== undefined && <span className="rounded px-1.5 py-0.5" style={{ background: 'var(--bg-page)', color: 'var(--accent-primary)' }}>原文FTS #{m.proseFtsRank}</span>}
                                  {m.rerankScore !== undefined && <span className="rounded px-1.5 py-0.5" style={{ background: 'var(--bg-page)' }}>Rerank {m.rerankScore.toFixed(3)}</span>}
                                  {m.jevScore !== undefined && <span className="rounded px-1.5 py-0.5" style={{ background: 'var(--bg-page)', color: 'var(--accent-secondary)' }}>Jev {m.jevScore.toFixed(3)}</span>}
                                </div>
                              </div>
                              <p className="mt-1.5 leading-relaxed">{m.summary}</p>
                              <div className="mt-1 text-[10px]" style={{ color: 'var(--text-muted)' }}>判定：{m.reason}</div>
                            </div>
                          ))
                        )}
                      </div>
                      {snapshot.candidateMemories.length > 0 && (
                        <div>
                          <div className="mb-2 font-semibold" style={{ color: 'var(--text-muted)' }}>
                            未入选候选池（{snapshot.candidateMemories.length}）
                          </div>
                          <div className="space-y-1.5">
                            {snapshot.candidateMemories.map((m) => (
                              <div key={m.memoryId} className="df-surface p-2.5">
                                <div className="flex items-center justify-between">
                                  <span className="font-medium">第 {m.turnIndex} {terminology.turnUnit} · {m.eraDate}</span>
                                  <span className="font-mono text-[10px]" style={{ color: 'var(--text-muted)' }}>
                                    {m.jevScore !== undefined ? `Jev ${m.jevScore.toFixed(3)} · ` : ''}{m.reason}
                                  </span>
                                </div>
                                <div className="mt-1 line-clamp-2 text-[11px]" style={{ color: 'var(--text-muted)' }}>{m.summary}</div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {inspectSubTab === 'state' && (
                    <TurnStateDiagnosticsPanel
                      stateRelevanceDiagnostics={snapshot.stateRelevanceDiagnostics}
                      directiveEvaluations={snapshot.directiveEvaluations}
                    />
                  )}
                </div>
              </>
            )}
          </div>
          )}
        </div>
          )}
        </div>
      )}

      {/* ==================== TAB 1: 模型与策略 ==================== */}
      {tab === 'engine' && settings && retrievalDraft && (
        <div className="flex-1 overflow-y-auto p-3 sm:p-6">
          <div className="mx-auto max-w-5xl space-y-5 text-xs sm:space-y-6">
            {/* 1. 全 6 路模型可视化配置与连通体检 */}
            <section className="df-card space-y-4 p-4 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2 text-sm font-bold" style={{ color: 'var(--accent-primary)' }}>
                    <Cpu className="h-4 w-4" />
                    <span>模型接口配置与连通体检</span>
                  </div>
                  <p className="mt-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    修改后保存在本地配置文件（密钥留空即保持现状），保存后立即生效无需重启
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={savingModels}
                    onClick={() => void handleSaveAllModels()}
                    className="df-btn-primary px-4 py-2 text-xs"
                  >
                    <Save className="h-3.5 w-3.5" />
                    <span>{savingModels ? '保存中…' : '保存全部模型配置'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={probingKey !== null}
                    onClick={() => void handleProbeModels('all')}
                    className="df-btn px-3.5 py-2 text-xs"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${probingKey === 'all' ? 'animate-spin' : ''}`} />
                    <span>{probingKey === 'all' ? '全面体检中…' : '一键全部体检'}</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-2">
                {MODEL_KEYS.map((k) => {
                  const info = settings.models[k];
                  const draft = modelDrafts[k];
                  if (!info || !draft) return null;
                  const probe = probeResults[k];
                  const updateDraft = (patch: Partial<ModelDraftItem>) =>
                    setModelDrafts((prev) => ({ ...prev, [k]: { ...prev[k], ...patch } }));
                  const canReuseSfKey = k === 'fastRewrite' || k === 'embedding' || k === 'rerank';

                  return (
                    <div
                      key={k}
                      data-model-card={k}
                      className="df-surface flex flex-col justify-between gap-3 p-4"
                    >
                      <div className="space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="min-w-0">
                            <span className="font-bold">{info.role}</span>
                            <span className="ml-1.5 font-mono text-[10px]" style={{ color: 'var(--text-muted)' }}>
                              [{k}]
                            </span>
                          </div>
                          <span
                            className="shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 font-mono text-[10px] font-medium"
                            style={{
                              background: info.configured
                                ? 'var(--accent-secondary-soft)'
                                : 'var(--accent-danger-soft)',
                              color: info.configured ? 'var(--accent-secondary)' : 'var(--accent-danger)',
                            }}
                          >
                            {info.configured ? `已配置 ${info.maskedKey}` : '未配置密钥'}
                          </span>
                        </div>

                        {/* 高频快捷切换芯片：Reranker 8B/4B 与 查询改写多模型 */}
                        {k === 'rerank' && (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>快捷切换：</span>
                            {RERANK_QUICK_PRESETS.map((p) => {
                              const active = draft.model === p.model;
                              return (
                                <button
                                  key={p.model}
                                  type="button"
                                  onClick={() => updateDraft({ model: p.model, baseUrl: p.baseUrl })}
                                  className="rounded-md px-2 py-0.5 text-[10.5px] font-medium transition-colors"
                                  style={{
                                    background: active ? 'var(--accent-primary-soft)' : 'var(--bg-page)',
                                    color: active ? 'var(--accent-primary)' : 'var(--text-secondary)',
                                    border: active ? '1px solid var(--border-strong)' : '1px solid var(--border-subtle)',
                                  }}
                                >
                                  {p.label}
                                </button>
                              );
                            })}
                          </div>
                        )}

                        {k === 'fastRewrite' && (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>快捷切换：</span>
                            {FAST_REWRITE_QUICK_PRESETS.map((p) => {
                              const active = p.reuseLogic
                                ? draft.model === modelDrafts.logic.model && draft.protocol === 'anthropic'
                                : draft.model === p.model;
                              return (
                                <button
                                  key={p.label}
                                  type="button"
                                  onClick={() => {
                                    if (p.reuseLogic) {
                                      updateDraft({
                                        model: modelDrafts.logic.model,
                                        baseUrl: modelDrafts.logic.baseUrl,
                                        protocol: 'anthropic',
                                        disableThinking: false,
                                        timeoutMs: Math.max(45000, draft.timeoutMs),
                                        copyKeyFrom: 'logic',
                                        reuseSiliconFlowKey: false,
                                      });
                                    } else {
                                      updateDraft({
                                        model: p.model,
                                        baseUrl: p.baseUrl || draft.baseUrl,
                                        protocol: p.protocol,
                                        disableThinking: p.disableThinking,
                                        reuseSiliconFlowKey: true,
                                        copyKeyFrom: undefined,
                                      });
                                    }
                                  }}
                                  className="rounded-md px-2 py-0.5 text-[10.5px] font-medium transition-colors"
                                  style={{
                                    background: active ? 'var(--accent-primary-soft)' : 'var(--bg-page)',
                                    color: active ? 'var(--accent-primary)' : 'var(--text-secondary)',
                                    border: active ? '1px solid var(--border-strong)' : '1px solid var(--border-subtle)',
                                  }}
                                >
                                  {p.label}
                                </button>
                              );
                            })}
                          </div>
                        )}

                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                          <label className="flex flex-col gap-1 sm:col-span-2">
                            <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>Model 名称</span>
                            <input
                              value={draft.model}
                              onChange={(e) => updateDraft({ model: e.target.value })}
                              className="df-input h-8 w-full px-2.5 font-mono text-[11px]"
                              placeholder="模型 ID"
                            />
                          </label>
                          <label className="flex flex-col gap-1">
                            <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>Timeout (ms)</span>
                            <input
                              type="number"
                              min={3000}
                              max={600000}
                              step={1000}
                              value={draft.timeoutMs}
                              onChange={(e) => updateDraft({ timeoutMs: Number(e.target.value) || info.timeoutMs })}
                              className="df-input h-8 w-full px-2.5 font-mono text-[11px]"
                            />
                          </label>
                        </div>

                        <label className="flex flex-col gap-1">
                          <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>Base URL</span>
                          <input
                            value={draft.baseUrl}
                            onChange={(e) => updateDraft({ baseUrl: e.target.value })}
                            className="df-input h-8 w-full px-2.5 font-mono text-[11px]"
                            placeholder="https://..."
                          />
                        </label>

                        <div className="flex items-end gap-2">
                          <label className="flex min-w-0 flex-1 flex-col gap-1">
                            <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                              API Key（留空保持当前密钥）
                            </span>
                            <input
                              type="password"
                              autoComplete="off"
                              value={draft.apiKey}
                              onChange={(e) =>
                                updateDraft({
                                  apiKey: e.target.value,
                                  reuseSiliconFlowKey: false,
                                  copyKeyFrom: undefined,
                                })
                              }
                              className="df-input h-8 w-full px-2.5 font-mono text-[11px]"
                              placeholder={
                                draft.reuseSiliconFlowKey
                                  ? '保存时将复用硅基流动 Key'
                                  : draft.copyKeyFrom
                                    ? `保存时将复用 ${draft.copyKeyFrom} Key`
                                    : info.configured
                                      ? `已配置 ${info.maskedKey}（留空不改）`
                                      : '请输入 API Key'
                              }
                            />
                          </label>
                          {canReuseSfKey && (
                            <button
                              type="button"
                              onClick={() =>
                                updateDraft({ apiKey: '', reuseSiliconFlowKey: true, copyKeyFrom: undefined })
                              }
                              className="df-btn h-8 shrink-0 px-2.5 text-[10.5px]"
                              style={
                                draft.reuseSiliconFlowKey
                                  ? { background: 'var(--accent-secondary-soft)', color: 'var(--accent-secondary)' }
                                  : undefined
                              }
                            >
                              复用硅基 Key
                            </button>
                          )}
                        </div>

                        {k === 'logic' && (
                          <div className="grid grid-cols-2 gap-2 pt-0.5">
                            <div className="flex flex-col gap-1">
                              <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>深度推理强度 (effort)</span>
                              <DfSelect
                                value={draft.effort || 'max'}
                                onChange={(val) => updateDraft({ effort: val as ReasoningEffort })}
                                size="sm"
                                className="w-full"
                                options={[
                                  { value: 'low', label: 'low · 轻快' },
                                  { value: 'medium', label: 'medium · 均衡' },
                                  { value: 'high', label: 'high · 深度推演' },
                                  { value: 'max', label: 'max · 极限深思' },
                                ]}
                              />
                            </div>
                            <div className="flex flex-col gap-1">
                              <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>快任务强度 (fastEffort)</span>
                              <DfSelect
                                value={draft.fastEffort || 'low'}
                                onChange={(val) => updateDraft({ fastEffort: val as ReasoningEffort })}
                                size="sm"
                                className="w-full"
                                options={[
                                  { value: 'low', label: 'low · 极速' },
                                  { value: 'medium', label: 'medium · 均衡' },
                                  { value: 'high', label: 'high · 严谨' },
                                ]}
                              />
                            </div>
                          </div>
                        )}

                        {k === 'fastRewrite' && (
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                            <div className="flex items-center gap-2">
                              <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>接口协议：</span>
                              <DfSelect
                                value={draft.protocol || 'openai'}
                                onChange={(val) => updateDraft({ protocol: val as 'openai' | 'anthropic' })}
                                size="sm"
                                className="w-36"
                                options={[
                                  { value: 'openai', label: 'OpenAI 兼容' },
                                  { value: 'anthropic', label: 'Anthropic 协议' },
                                ]}
                              />
                            </div>
                            <label className="flex cursor-pointer items-center gap-1.5 text-[11px]">
                              <input
                                type="checkbox"
                                checked={Boolean(draft.disableThinking)}
                                onChange={(e) => updateDraft({ disableThinking: e.target.checked })}
                              />
                              <span>关闭思考 (enable_thinking=false)</span>
                            </label>
                          </div>
                        )}

                        {k === 'embedding' && (
                          <p className="text-[10.5px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                            提示：若更换为不同向量空间/维度的模型，旧存档已有记忆的异维旧向量将被自动跳过并安全回退全文/实体召回。
                          </p>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2.5" style={{ borderColor: 'var(--border-subtle)' }}>
                        {probe ? (
                          <span
                            className="flex items-center gap-1 text-[11px] font-medium"
                            style={{ color: probe.ok ? 'var(--accent-secondary)' : 'var(--accent-danger)' }}
                          >
                            {probe.ok ? <CheckCircle2 className="h-3.5 w-3.5" /> : <XCircle className="h-3.5 w-3.5" />}
                            <span>
                              {probe.message} ({probe.latencyMs}ms)
                            </span>
                          </span>
                        ) : (
                          <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                            超时 {(draft.timeoutMs / 1000).toFixed(0)}s · 尚未探测
                          </span>
                        )}
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={savingModelKey !== null || savingModels}
                            onClick={() => void handleSaveSingleModel(k)}
                            className="df-btn h-7 px-2.5 text-[11px]"
                            style={{ background: 'var(--bg-page)', borderColor: 'var(--border-subtle)' }}
                          >
                            {savingModelKey === k ? '保存中…' : '保存'}
                          </button>
                          <button
                            type="button"
                            disabled={probingKey !== null}
                            onClick={() => void handleProbeModels(k)}
                            className="df-btn h-7 px-2.5 text-[11px]"
                            style={{ background: 'var(--bg-page)', borderColor: 'var(--border-subtle)' }}
                          >
                            {probingKey === k ? '探测中…' : '测连通'}
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>

            {/* 2. 记忆检索、滑窗与上下文策略 */}
            <section className="df-card space-y-4 p-4 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div>
                  <div className="text-sm font-bold" style={{ color: 'var(--accent-primary)' }}>
                    记忆检索与上下文策略
                  </div>
                  <p className="mt-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    默认保持高信噪比黄金区间，修改并保存后下一回合立即生效
                  </p>
                </div>
                <button
                  disabled={savingSettings}
                  onClick={() => void handleSaveSettings()}
                  className="df-btn-primary px-4 py-2 text-xs"
                >
                  <Save className="h-3.5 w-3.5" />
                  <span>{savingSettings ? '保存中…' : '保存策略设置'}</span>
                </button>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="flex flex-col gap-1.5">
                  <span className="text-[11.5px] font-medium" style={{ color: 'var(--text-muted)' }}>
                    设定检索路由方式
                  </span>
                  <DfSelect
                    value={retrievalDraft.routerProvider}
                    onChange={(val) =>
                      setRetrievalDraft({ ...retrievalDraft, routerProvider: val as RouterProviderKind })
                    }
                    size="md"
                    className="w-full"
                    options={[
                      { value: 'jev', label: '语义路由（默认推荐）', description: '兼顾响应速度与设定召回准度' },
                      { value: 'llm_fast', label: '轻量模型直判路由', description: '由快模型直接判断需要调出的设定' },
                      { value: 'local_graph_fts', label: '纯本地离线检索', description: '零外网延迟，按关系图与关键词匹配' },
                    ]}
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <span className="text-[11.5px] font-medium" style={{ color: 'var(--text-muted)' }}>
                    记忆精排方式
                  </span>
                  <DfSelect
                    value={retrievalDraft.memoryRerankMode}
                    onChange={(val) =>
                      setRetrievalDraft({ ...retrievalDraft, memoryRerankMode: val as MemoryRerankMode })
                    }
                    size="md"
                    className="w-full"
                    options={[
                      { value: 'tiered_auto', label: '三段自适应宽漏斗（默认推荐）', description: '随档案规模自动在直投、融合初筛与精排间切换' },
                      { value: 'direct_jev_small_pool', label: '极速免重排', description: '跳过重排环节以降低延迟' },
                      { value: 'hybrid_rerank_jev', label: '始终宽漏斗重排', description: '每轮均过重排模型精挑最相关回忆' },
                      { value: 'rrf_jev', label: '始终四路融合初筛', description: '四路检索合并后直接筛选' },
                    ]}
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <span className="text-[11.5px] font-medium" style={{ color: 'var(--text-muted)' }}>
                    输入语义补全方式
                  </span>
                  <DfSelect
                    value={retrievalDraft.queryRewriteMode}
                    onChange={(val) =>
                      setRetrievalDraft({ ...retrievalDraft, queryRewriteMode: val as QueryRewriteMode })
                    }
                    size="md"
                    className="w-full"
                    options={[
                      { value: 'adaptive', label: '自适应快改写（默认推荐）', description: '短句零等待，代词与隐含线索自动拆解补全' },
                      { value: 'rule_0ms', label: '本地规则补全', description: '零外网零耗时，适合极速响应' },
                      { value: 'fast_llm', label: '始终调用改写模型', description: '每轮均先展开意图再检索记忆' },
                      { value: 'off', label: '原始输入直接检索', description: '关闭改写直接检索' },
                    ]}
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <span className="text-[11.5px] font-medium" style={{ color: 'var(--text-muted)' }}>
                    近期正文保留窗口
                  </span>
                  <div className="flex flex-wrap gap-2 pt-0.5">
                    {(
                      [
                        [4, 4, '4→8 轻快省流'],
                        [6, 6, '6→12 黄金默认'],
                        [8, 8, '8→16 超长连戏'],
                      ] as const
                    ).map(([minT, batchT, lbl]) => {
                      const active =
                        retrievalDraft.windowMinTurns === minT && retrievalDraft.windowBatchSize === batchT;
                      return (
                        <button
                          key={lbl}
                          type="button"
                          onClick={() =>
                            setRetrievalDraft({ ...retrievalDraft, windowMinTurns: minT, windowBatchSize: batchT })
                          }
                          className="df-btn h-8 px-3 text-[11px]"
                          style={
                            active
                              ? {
                                  background: 'var(--accent-primary-soft)',
                                  color: 'var(--accent-primary)',
                                  borderColor: 'var(--border-strong)',
                                }
                              : undefined
                          }
                        >
                          {lbl}
                        </button>
                      );
                    })}
                  </div>
                  <p className="text-[11px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                    切换保留窗口后，过渡期尚未入卷的回合会自动通过摘要无缝衔接上下文，待下一批归档完成自动并入卷宗（不会丢失历史）。
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap gap-5 pt-1">
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={retrievalDraft.enableOptions}
                    onChange={(e) => setRetrievalDraft({ ...retrievalDraft, enableOptions: e.target.checked })}
                  />
                  <span>生成每回行动建议（关闭可减少消耗并略微提速）</span>
                </label>
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={retrievalDraft.enableProseDrill}
                    onChange={(e) => setRetrievalDraft({ ...retrievalDraft, enableProseDrill: e.target.checked })}
                  />
                  <span>自动补全远期回忆原文片段（提高长线细节连贯性）</span>
                </label>
              </div>

              {/* 折叠式高级检索参数 */}
              <div className="border-t pt-3" style={{ borderColor: 'var(--border-subtle)' }}>
                <button
                  type="button"
                  onClick={() => setAdvancedRetrievalOpen((v) => !v)}
                  className="inline-flex items-center gap-1.5 text-[11.5px] font-medium"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  {advancedRetrievalOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                  <span>高级检索参数（滑窗数值与宽漏斗阈值）</span>
                </button>

                {advancedRetrievalOpen && (
                  <div className="mt-3 space-y-4 rounded-xl p-3.5" style={{ background: 'var(--bg-elevated)' }}>
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                      <label className="flex flex-col gap-1.5">
                        <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>滑窗下限 (Min)</span>
                        <input
                          type="number"
                          min={2}
                          max={16}
                          value={retrievalDraft.windowMinTurns}
                          onChange={(e) =>
                            setRetrievalDraft({ ...retrievalDraft, windowMinTurns: Number(e.target.value) || 6 })
                          }
                          className="df-input h-8 w-full px-3 text-xs"
                        />
                      </label>
                      <label className="flex flex-col gap-1.5">
                        <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>归档步长 (Batch)</span>
                        <input
                          type="number"
                          min={2}
                          max={16}
                          value={retrievalDraft.windowBatchSize}
                          onChange={(e) =>
                            setRetrievalDraft({ ...retrievalDraft, windowBatchSize: Number(e.target.value) || 6 })
                          }
                          className="df-input h-8 w-full px-3 text-xs"
                        />
                      </label>
                      <label className="flex flex-col gap-1.5">
                        <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>小池直投阈值</span>
                        <input
                          type="number"
                          min={8}
                          max={100}
                          value={retrievalDraft.smallPoolDirectJevLimit}
                          onChange={(e) =>
                            setRetrievalDraft({ ...retrievalDraft, smallPoolDirectJevLimit: Number(e.target.value) || 36 })
                          }
                          className="df-input h-8 w-full px-3 text-xs"
                        />
                      </label>
                      <label className="flex flex-col gap-1.5">
                        <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>宽漏斗开启池阈值</span>
                        <input
                          type="number"
                          min={40}
                          max={2000}
                          value={retrievalDraft.wideRerankPoolThreshold ?? 160}
                          onChange={(e) =>
                            setRetrievalDraft({ ...retrievalDraft, wideRerankPoolThreshold: Number(e.target.value) || 160 })
                          }
                          className="df-input h-8 w-full px-3 text-xs"
                        />
                      </label>
                      <label className="flex flex-col gap-1.5">
                        <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>宽漏斗粗搜池 (RRF)</span>
                        <input
                          type="number"
                          min={24}
                          max={160}
                          value={retrievalDraft.wideRerankCandidates ?? 80}
                          onChange={(e) =>
                            setRetrievalDraft({ ...retrievalDraft, wideRerankCandidates: Number(e.target.value) || 80 })
                          }
                          className="df-input h-8 w-full px-3 text-xs"
                        />
                      </label>
                      <label className="flex flex-col gap-1.5">
                        <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>重排输出条数 (≤38)</span>
                        <input
                          type="number"
                          min={12}
                          max={38}
                          value={retrievalDraft.wideRerankTopN ?? 36}
                          onChange={(e) =>
                            setRetrievalDraft({ ...retrievalDraft, wideRerankTopN: Math.min(38, Number(e.target.value) || 36) })
                          }
                          className="df-input h-8 w-full px-3 text-xs"
                        />
                      </label>
                      <label className="flex flex-col gap-1.5">
                        <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Reranker 档案上限(字)</span>
                        <input
                          type="number"
                          min={300}
                          max={3000}
                          step={100}
                          value={retrievalDraft.rerankDocMaxChars ?? 1600}
                          onChange={(e) =>
                            setRetrievalDraft({ ...retrievalDraft, rerankDocMaxChars: Number(e.target.value) || 1600 })
                          }
                          className="df-input h-8 w-full px-3 text-xs"
                        />
                      </label>
                      <label className="flex flex-col gap-1.5">
                        <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>终审单卡上限(字)</span>
                        <input
                          type="number"
                          min={300}
                          max={2400}
                          step={100}
                          value={retrievalDraft.jevCardMaxChars ?? 1200}
                          onChange={(e) =>
                            setRetrievalDraft({ ...retrievalDraft, jevCardMaxChars: Number(e.target.value) || 1200 })
                          }
                          className="df-input h-8 w-full px-3 text-xs"
                        />
                      </label>
                      <label className="flex flex-col gap-1.5">
                        <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>核心无损原稿直出篇数</span>
                        <input
                          type="number"
                          min={0}
                          max={12}
                          value={retrievalDraft.fullProseTopK ?? 6}
                          onChange={(e) =>
                            setRetrievalDraft({
                              ...retrievalDraft,
                              fullProseTopK: Math.max(0, Math.min(12, Number(e.target.value) || 0)),
                            })
                          }
                          className="df-input h-8 w-full px-3 text-xs"
                        />
                      </label>
                      <div className="flex flex-col gap-1.5">
                        <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>次相关原文钻取粒度</span>
                        <DfSelect
                          value={retrievalDraft.proseDrillMode || 'rich_900'}
                          onChange={(val) =>
                            setRetrievalDraft({ ...retrievalDraft, proseDrillMode: val as ProseDrillMode })
                          }
                          size="sm"
                          className="w-full"
                          options={[
                            { value: 'rich_900', label: '丰满上下文 (900 字)' },
                            { value: 'compact_320', label: '紧凑单段 (320 字)' },
                          ]}
                        />
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </section>
          </div>
        </div>
      )}

      {/* ==================== TAB 2: 阅读与外观 ==================== */}
      {tab === 'appearance' && (
        <div className="flex-1 overflow-y-auto p-3 sm:p-6">
          <div className="mx-auto max-w-5xl space-y-5 text-xs sm:space-y-6">
            {/* 1. 界面外观、阅读字体与题材皮肤 */}
            <section className="df-card space-y-5 p-4 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-semibold" style={{ color: 'var(--accent-primary)' }}>
                  <Palette className="h-4 w-4" />
                  <span>界面外观、阅读字体与题材皮肤</span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={(e) => onThemeOverrideChange('auto', { x: e.clientX, y: e.clientY })}
                    className="df-btn h-8 px-3 text-xs"
                    style={{
                      background: themeOverride === 'auto' ? 'var(--accent-primary-soft)' : 'var(--bg-elevated)',
                      color: themeOverride === 'auto' ? 'var(--accent-primary)' : 'var(--text-main)',
                    }}
                  >
                    自动跟随世界包 ({themeOverride === 'auto' ? '已启用' : '点击恢复'})
                  </button>
                  <button
                    type="button"
                    onClick={(e) =>
                      onColorModeChange(colorMode === 'dark' ? 'light' : 'dark', {
                        x: e.clientX,
                        y: e.clientY,
                      })
                    }
                    className="df-btn h-8 px-3 text-xs"
                  >
                    {colorMode === 'dark' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
                    <span>{colorMode === 'dark' ? '暗夜模式' : '浅色模式'}</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {Object.values(THEME_PRESETS).map((tp) => {
                  const selected = themeOverride === tp.id;
                  const isActiveAuto = themeOverride === 'auto' && resolvedPresetId === tp.id;
                  const highlighted = selected || isActiveAuto;
                  return (
                    <button
                      key={tp.id}
                      type="button"
                      onClick={(e) => onThemeOverrideChange(tp.id, { x: e.clientX, y: e.clientY })}
                      className="rounded-xl p-3.5 text-left transition-colors"
                      style={{
                        background: highlighted ? 'var(--accent-primary-soft)' : 'var(--bg-elevated)',
                        border: highlighted ? '1px solid var(--border-strong)' : '1px solid transparent',
                      }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 font-semibold" style={{ color: highlighted ? 'var(--accent-primary)' : 'var(--text-main)' }}>
                          <span>{tp.name}</span>
                          {isActiveAuto && (
                            <span
                              className="df-pill h-4 px-1.5 text-[9.5px] font-medium"
                              style={{ background: 'var(--bg-page)', color: 'var(--accent-primary)' }}
                            >
                              生效中
                            </span>
                          )}
                        </span>
                        <span className="flex shrink-0 gap-1">
                          {tp.swatches.map((hex, idx) => (
                            <span
                              key={idx}
                              className="h-2.5 w-2.5 rounded-full"
                              style={{ background: hex, boxShadow: 'inset 0 0 0 1px rgba(255,255,255,0.18)' }}
                            />
                          ))}
                        </span>
                      </div>
                      <p className="mt-2 text-[11px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                        {tp.description}
                      </p>
                    </button>
                  );
                })}
              </div>

              <div className="border-t pt-4" style={{ borderColor: 'var(--border-subtle)' }}>
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-xs font-semibold" style={{ color: 'var(--text-secondary)' }}>
                    <Type className="h-3.5 w-3.5" style={{ color: 'var(--accent-primary)' }} />
                    <span>中文正文阅读字体与字号</span>
                  </span>
                  <div className="df-segmented">
                    {Object.values(PROSE_SCALE_META).map((sc) => (
                      <button
                        key={sc.id}
                        type="button"
                        data-active={proseScale === sc.id ? 'true' : 'false'}
                        onClick={() => onProseScaleChange(sc.id)}
                        className="df-segmented-item h-7 px-3 text-[11px]"
                        style={{
                          color: proseScale === sc.id ? 'var(--accent-primary)' : 'var(--text-muted)',
                          fontWeight: proseScale === sc.id ? 600 : 400,
                        }}
                      >
                        {sc.label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  {Object.values(READING_FONT_META).map((rf) => {
                    const active = readingFont === rf.id;
                    return (
                      <button
                        key={rf.id}
                        type="button"
                        onClick={() => onReadingFontChange(rf.id)}
                        className="rounded-xl p-3 text-left transition-colors"
                        style={{
                          background: active ? 'var(--accent-primary-soft)' : 'var(--bg-elevated)',
                          border: active ? '1px solid var(--border-strong)' : '1px solid transparent',
                        }}
                      >
                        <div
                          className="text-sm font-medium"
                          style={{
                            color: active ? 'var(--accent-primary)' : 'var(--text-main)',
                            fontFamily: rf.family || 'var(--font-sans)',
                          }}
                        >
                          {rf.label}
                        </div>
                        <div className="mt-1 text-[10.5px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                          {rf.desc}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </section>

            {/* 2. 全局默认背景与氛围遮罩 */}
            <section className="df-card space-y-4 p-4 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-semibold" style={{ color: 'var(--accent-primary)' }}>
                  <ImageIcon className="h-4 w-4" />
                  <span>全局阅读背景与遮罩氛围</span>
                </div>
                <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  未单独设置作品背景时自动使用此处全局背景
                </span>
              </div>

              <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
                <div
                  className="relative flex h-24 w-40 shrink-0 items-center justify-center overflow-hidden rounded-xl border text-[11px]"
                  style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-elevated)', color: 'var(--text-muted)' }}
                >
                  {ambience.globalBackground ? (
                    <img
                      src={assetUrl(ambience.globalBackground)}
                      alt="全局阅读背景"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <span>纯色主题背景</span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={globalBgRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (file) void handleUploadGlobalBg(file);
                    }}
                  />
                  <button
                    type="button"
                    disabled={busyGlobalBg}
                    onClick={() => globalBgRef.current?.click()}
                    className="df-btn-primary h-8 px-3.5 text-xs"
                  >
                    {busyGlobalBg ? '上传中…' : ambience.globalBackground ? '更换全局背景图' : '上传全局背景图'}
                  </button>
                  {ambience.globalBackground && (
                    <button
                      type="button"
                      onClick={() => onAmbienceChange({ globalBackground: null })}
                      className="df-btn h-8 px-3 text-xs"
                    >
                      恢复纯色背景
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 border-t pt-4 sm:grid-cols-3" style={{ borderColor: 'var(--border-subtle)' }}>
                <label className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span style={{ color: 'var(--text-muted)' }}>背景暗化遮罩</span>
                    <span className="font-mono font-semibold">{ambience.backdropDim}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={90}
                    step={2}
                    value={ambience.backdropDim}
                    onChange={(e) => onAmbienceChange({ backdropDim: Number(e.target.value) })}
                  />
                </label>
                <label className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span style={{ color: 'var(--text-muted)' }}>背景模糊强度</span>
                    <span className="font-mono font-semibold">{ambience.backdropBlur} px</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={24}
                    step={1}
                    value={ambience.backdropBlur}
                    onChange={(e) => onAmbienceChange({ backdropBlur: Number(e.target.value) })}
                  />
                </label>
                <label className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span style={{ color: 'var(--text-muted)' }}>正文卡片不透明度</span>
                    <span className="font-mono font-semibold">{ambience.cardOpacity}%</span>
                  </div>
                  <input
                    type="range"
                    min={60}
                    max={100}
                    step={2}
                    value={ambience.cardOpacity}
                    onChange={(e) => onAmbienceChange({ cardOpacity: Number(e.target.value) })}
                  />
                </label>
              </div>

              <label className="flex cursor-pointer items-center gap-2 border-t pt-3.5" style={{ borderColor: 'var(--border-subtle)' }}>
                <input
                  type="checkbox"
                  checked={ambience.immersiveChrome}
                  onChange={(e) => onAmbienceChange({ immersiveChrome: e.target.checked })}
                />
                <span>
                  聊天会话页全屏沉浸背景（侧栏、顶栏、输入框与沙盘通透毛玻璃，切换管理页自动恢复实底）
                </span>
              </label>
            </section>

            {/* 3. 阅读滚动、快捷键与功能入口开关 */}
            <section className="df-card space-y-4 p-4 sm:p-5">
              <div className="flex items-center gap-2 text-sm font-semibold" style={{ color: 'var(--accent-primary)' }}>
                <Sparkles className="h-4 w-4" />
                <span>阅读习惯与界面功能开关</span>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <div className="mb-2 text-[11.5px] font-medium" style={{ color: 'var(--text-muted)' }}>
                    新回合生成时的自动滚动方式
                  </div>
                  <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-3">
                    {(
                      [
                        ['lock_turn_start', '锁在开头', '从新段起首慢慢看'],
                        ['snap_start_on_done', '写完回顶', '完成后定位回新段开头'],
                        ['follow_bottom', '跟随底部', '紧随最新文字滚动'],
                      ] as Array<[UiScrollMode, string, string]>
                    ).map(([id, label, tip]) => {
                      const active = inputSettings.scrollMode === id;
                      return (
                        <button
                          key={id}
                          type="button"
                          title={tip}
                          onClick={() => onInputSettingsChange({ scrollMode: id })}
                          className="rounded-xl p-2.5 text-left transition-colors"
                          style={{
                            background: active ? 'var(--accent-primary-soft)' : 'var(--bg-elevated)',
                            border: active ? '1px solid var(--border-strong)' : '1px solid transparent',
                          }}
                        >
                          <div className="font-medium" style={{ color: active ? 'var(--accent-primary)' : 'var(--text-main)' }}>
                            {label}
                          </div>
                          <div className="mt-0.5 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                            {tip}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {!isMobile && (
                  <div>
                    <div className="mb-2 flex items-center gap-1.5 text-[11.5px] font-medium" style={{ color: 'var(--text-muted)' }}>
                      <Keyboard className="h-3.5 w-3.5" />
                      <span>桌面端发送快捷键</span>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      {[
                        { val: false, label: 'Ctrl / Cmd + Enter 发送', desc: '回车直接换行，防误触推荐' },
                        { val: true, label: 'Enter 直接发送', desc: 'Shift + Enter 换行' },
                      ].map((item) => {
                        const active = inputSettings.enterToSend === item.val;
                        return (
                          <button
                            key={String(item.val)}
                            type="button"
                            onClick={() => onInputSettingsChange({ enterToSend: item.val })}
                            className="rounded-xl p-2.5 text-left transition-colors"
                            style={{
                              background: active ? 'var(--accent-primary-soft)' : 'var(--bg-elevated)',
                              border: active ? '1px solid var(--border-strong)' : '1px solid transparent',
                            }}
                          >
                            <div className="font-medium" style={{ color: active ? 'var(--accent-primary)' : 'var(--text-main)' }}>
                              {item.label}
                            </div>
                            <div className="mt-0.5 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                              {item.desc}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap gap-5 border-t pt-4" style={{ borderColor: 'var(--border-subtle)' }}>
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={ambience.quoteHighlight}
                    onChange={(e) => onAmbienceChange({ quoteHighlight: e.target.checked })}
                  />
                  <span>正文引用文本柔和双色区分（双引号对白与「」词句着色）</span>
                </label>
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={inputSettings.showActionOptions}
                    onChange={(e) => onInputSettingsChange({ showActionOptions: e.target.checked })}
                  />
                  <span>在输入框上方显示建议行动选项</span>
                </label>
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={features.search}
                    onChange={(e) => onFeaturesChange({ search: e.target.checked })}
                  />
                  <span>显示聊天全文检索按钮</span>
                </label>
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={features.bookmarks}
                    onChange={(e) => onFeaturesChange({ bookmarks: e.target.checked })}
                  />
                  <span>显示整回收藏功能</span>
                </label>
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={features.copilot}
                    onChange={(e) => onFeaturesChange({ copilot: e.target.checked })}
                  />
                  <span className="inline-flex items-center gap-1">
                    <Eye className="h-3.5 w-3.5" style={{ color: 'var(--text-muted)' }} />
                    显示灵感助手（幕后剧情讨论）入口
                  </span>
                </label>
              </div>
            </section>
          </div>
        </div>
      )}

      {toast && (
        <div
          className="df-popover df-fade-in fixed bottom-20 right-4 z-50 flex items-center gap-2 px-4 py-2 text-xs sm:bottom-5 sm:right-6"
          style={{ color: 'var(--accent-secondary)' }}
        >
          <Check className="h-3.5 w-3.5" />
          <span>{toast}</span>
        </div>
      )}
    </main>
  );
};
