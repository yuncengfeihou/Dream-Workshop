import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Cpu,
  Eye,
  EyeOff,
  LogOut,
  Puzzle,
  RefreshCw,
  RotateCcw,
  Save,
  ScrollText,
  SlidersHorizontal,
  XCircle,
} from 'lucide-react';
import type {
  MemoryRerankMode,
  PipelineNotice,
  ProseDrillMode,
  QueryRewriteMode,
  ReasoningEffort,
  RouterProviderKind,
  TextLlmProtocol,
  TurnCacheDiffReport,
  TurnInspectSnapshot,
} from '../../shared/types.js';
import {
  api,
  type EngineSettingsPayload,
  type InspectableTurnItem,
  type ModelEndpointKey,
  type ModelEndpointPatchPayload,
  type ModelProbeResult,
  type SaveDetailPayload,
  type SaveListItem,
  type WorldPackListItem,
} from '../api.js';
import { UI_DOMAIN_TERMS } from '../domainLabels.js';
import { DfSelect } from './DfSelect.js';
import { LogsPanel } from './LogsPanel.js';
import { TurnInspectContent } from './TurnInspectContent.js';
import { PluginManagerPanel } from './PluginManagerPanel.js';

export type SettingsTab = 'engine' | 'diagnostics' | 'plugins';

export interface SettingsJumpRequest {
  tab: SettingsTab;
  diagSubTab?: 'inspect' | 'logs';
  turnId?: string;
  nonce: number;
}

interface Props {
  isMobile: boolean;
  activeSave: SaveDetailPayload | null;
  saves?: SaveListItem[];
  worldpacks?: WorldPackListItem[];
  streaming?: boolean;
  onSwitchSave?: (saveId: string) => void;
  noticeCount?: number;
  hasErrorNotice?: boolean;
  onOpenNoticeHistory?: () => void;
  jumpRequest: SettingsJumpRequest | null;
  settings: EngineSettingsPayload | null;
  onSettingsUpdated: (next: EngineSettingsPayload) => void;
  onNotice?: (notice: PipelineNotice) => void;
  onToast?: (msg: string) => void;
  registerDirtyGuard?: (fn: (() => string | null) | null) => void;
  authRequired?: boolean;
  onLogout?: () => void;
}

interface ModelDraftItem {
  baseUrl: string;
  model: string;
  apiKey: string;
  timeoutSeconds: string;
  contextWindowTokens: string;
  effort?: ReasoningEffort;
  fastEffort?: ReasoningEffort;
  protocol?: TextLlmProtocol;
  disableThinking?: boolean;
  copyKeyFrom?: ModelEndpointKey;
  clearApiKey?: boolean;
}

const TEXT_MODEL_KEYS = new Set<ModelEndpointKey>(['writer', 'logic', 'fastRewrite']);
const TEXT_PROTOCOL_OPTIONS: Array<{ value: TextLlmProtocol; label: string; description: string }> = [
  { value: 'anthropic_messages', label: 'Anthropic Messages', description: '/v1/messages' },
  { value: 'openai_chat', label: 'OpenAI Chat Completions', description: '/v1/chat/completions' },
  { value: 'openai_responses', label: 'OpenAI Responses', description: '/v1/responses' },
];

const MODEL_TIMEOUT_BOUNDS: Record<ModelEndpointKey, { minSeconds: number; maxSeconds: number }> = {
  writer: { minSeconds: 15, maxSeconds: 600 },
  logic: { minSeconds: 15, maxSeconds: 600 },
  fastRewrite: { minSeconds: 5, maxSeconds: 120 },
  embedding: { minSeconds: 5, maxSeconds: 120 },
  rerank: { minSeconds: 5, maxSeconds: 120 },
  jev: { minSeconds: 3, maxSeconds: 120 },
};

const EFFORT_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'low', label: '低' },
  { value: 'medium', label: '中' },
  { value: 'high', label: '高' },
  { value: 'max', label: '最高' },
];

const RETRIEVAL_VALUE_LABELS: Partial<Record<keyof EngineSettingsPayload['retrieval'], Record<string, string>>> = {
  routerProvider: {
    jev: '语义路由',
    llm_fast: '轻量模型直判路由',
    local_graph_fts: '纯本地离线检索',
  },
  memoryRerankMode: {
    tiered_auto: '大记忆库自适应精排',
    direct_jev_small_pool: '极速免重排',
    hybrid_rerank_jev: '始终深度精排',
    rrf_jev: '始终四路融合初筛',
  },
  queryRewriteMode: {
    adaptive: '自适应快改写',
    rule_0ms: '本地规则补全',
    fast_llm: '始终调用改写模型',
    off: '原始输入直接检索',
  },
  proseDrillMode: {
    rich_900: '丰满上下文',
    compact_320: '紧凑单段',
  },
};

function formatRetrievalFieldValue(key: keyof EngineSettingsPayload['retrieval'], value: unknown): string {
  if (typeof value === 'boolean') return value ? '开启' : '关闭';
  if (typeof value === 'string') {
    const label = RETRIEVAL_VALUE_LABELS[key]?.[value];
    if (label) return label;
  }
  return String(value);
}

const RETRIEVAL_FIELD_LABELS: Array<{ key: keyof EngineSettingsPayload['retrieval']; label: string }> = [
  { key: 'routerProvider', label: '设定路由方式' },
  { key: 'memoryRerankMode', label: '记忆精排方式' },
  { key: 'queryRewriteMode', label: '输入语义补全' },
  { key: 'windowMinTurns', label: '保留轮数下限' },
  { key: 'windowBatchSize', label: '归档步长' },
  { key: 'smallPoolDirectJevLimit', label: '小池直投阈值' },
  { key: 'wideRerankPoolThreshold', label: '深度精排开启阈值' },
  { key: 'wideRerankCandidates', label: '粗筛候选池上限' },
  { key: 'wideRerankTopN', label: '重排输出条数' },
  { key: 'rerankDocMaxChars', label: 'Reranker 单条设定上限' },
  { key: 'jevCardMaxChars', label: '语义路由单卡上限' },
  { key: 'fullProseTopK', label: '无损原稿直出篇数' },
  { key: 'proseDrillMode', label: '次相关原文粒度' },
  { key: 'enableProseDrill', label: '远期原文补全' },
  { key: 'enableGraphPpr', label: '人物/事件关联联想' },
  { key: 'enableAgenticEscapeHatch', label: '精准原话补查' },
];

const MODEL_KEYS: ModelEndpointKey[] = ['writer', 'logic', 'fastRewrite', 'jev', 'embedding', 'rerank'];

const RETRIEVAL_QUICK_PRESETS: Array<{
  id: 'balanced' | 'fast' | 'deep';
  label: string;
  description: string;
  patch: Partial<EngineSettingsPayload['retrieval']>;
}> = [
  {
    id: 'balanced',
    label: '均衡推荐',
    description: '兼顾速度、召回质量与长线细节',
    patch: {
      routerProvider: 'jev',
      memoryRerankMode: 'tiered_auto',
      queryRewriteMode: 'adaptive',
      smallPoolDirectJevLimit: 36,
      wideRerankPoolThreshold: 160,
      windowMinTurns: 6,
      windowBatchSize: 6,
      wideRerankCandidates: 80,
      wideRerankTopN: 36,
      rerankDocMaxChars: 1600,
      jevCardMaxChars: 1200,
      fullProseTopK: 6,
      proseDrillMode: 'rich_900',
      enableProseDrill: true,
      enableGraphPpr: true,
      enableAgenticEscapeHatch: true,
    },
  },
  {
    id: 'fast',
    label: '极速省流',
    description: '缩短滑窗与候选池，优先响应速度',
    patch: {
      routerProvider: 'local_graph_fts',
      memoryRerankMode: 'direct_jev_small_pool',
      queryRewriteMode: 'rule_0ms',
      windowMinTurns: 4,
      windowBatchSize: 4,
      smallPoolDirectJevLimit: 24,
      wideRerankPoolThreshold: 160,
      wideRerankCandidates: 40,
      wideRerankTopN: 20,
      rerankDocMaxChars: 800,
      jevCardMaxChars: 600,
      fullProseTopK: 2,
      proseDrillMode: 'compact_320',
      enableProseDrill: false,
      enableGraphPpr: true,
      enableAgenticEscapeHatch: false,
    },
  },
  {
    id: 'deep',
    label: '深度长线回忆',
    description: '扩大滑窗与召回池，强化远期原文细节',
    patch: {
      routerProvider: 'jev',
      memoryRerankMode: 'hybrid_rerank_jev',
      queryRewriteMode: 'fast_llm',
      windowMinTurns: 8,
      windowBatchSize: 8,
      smallPoolDirectJevLimit: 36,
      wideRerankPoolThreshold: 120,
      wideRerankCandidates: 120,
      wideRerankTopN: 38,
      rerankDocMaxChars: 2400,
      jevCardMaxChars: 2000,
      fullProseTopK: 10,
      proseDrillMode: 'rich_900',
      enableProseDrill: true,
      enableGraphPpr: true,
      enableAgenticEscapeHatch: true,
    },
  },
];

type RetrievalDraft = EngineSettingsPayload['retrieval'];

function matchesRetrievalPreset(
  preset: Partial<RetrievalDraft>,
  draft: RetrievalDraft | null,
): boolean {
  if (!draft) return false;
  return (Object.keys(preset) as Array<keyof RetrievalDraft>).every(
    (key) => draft[key] === preset[key],
  );
}

const WRITER_CONTEXT_WINDOW_MIN = 4096;
const WRITER_CONTEXT_WINDOW_MAX = 10_000_000;

function validateContextWindowDraft(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (!/^\d+$/.test(trimmed)) return '上下文窗口上限必须是正整数（tokens）';
  const value = Number(trimmed);
  if (!Number.isInteger(value) || value < WRITER_CONTEXT_WINDOW_MIN || value > WRITER_CONTEXT_WINDOW_MAX) {
    return `上下文窗口上限必须在 ${WRITER_CONTEXT_WINDOW_MIN.toLocaleString()}–${WRITER_CONTEXT_WINDOW_MAX.toLocaleString()} 之间`;
  }
  return null;
}

const RERANK_QUICK_PRESETS = [
  { label: 'Qwen3-Reranker-8B', model: 'Qwen/Qwen3-Reranker-8B', baseUrl: 'https://api.siliconflow.cn/v1/rerank' },
  { label: 'Qwen3-Reranker-4B', model: 'Qwen/Qwen3-Reranker-4B', baseUrl: 'https://api.siliconflow.cn/v1/rerank' },
];

const FAST_REWRITE_QUICK_PRESETS: Array<{
  label: string;
  model: string;
  baseUrl?: string;
  protocol: TextLlmProtocol;
  disableThinking: boolean;
  reuseLogic?: boolean;
}> = [
  {
    label: 'Qwen3-14B (关思考·推荐)',
    model: 'Qwen/Qwen3-14B',
    baseUrl: 'https://api.siliconflow.cn/v1/chat/completions',
    protocol: 'openai_chat',
    disableThinking: true,
  },
  {
    label: 'Qwen3-30B-A3B-Inst',
    model: 'Qwen/Qwen3-30B-A3B-Instruct-2507',
    baseUrl: 'https://api.siliconflow.cn/v1/chat/completions',
    protocol: 'openai_chat',
    disableThinking: false,
  },
  {
    label: 'Qwen2.5-32B-Inst',
    model: 'Qwen/Qwen2.5-32B-Instruct',
    baseUrl: 'https://api.siliconflow.cn/v1/chat/completions',
    protocol: 'openai_chat',
    disableThinking: false,
  },
  {
    label: '复用 logic 模型',
    model: '__REUSE_LOGIC__',
    protocol: 'anthropic_messages',
    disableThinking: false,
    reuseLogic: true,
  },
];

function buildModelDrafts(settings: EngineSettingsPayload | null): Record<ModelEndpointKey, ModelDraftItem> {
  const empty = (): ModelDraftItem => ({
    baseUrl: '',
    model: '',
    apiKey: '',
    timeoutSeconds: '30',
    contextWindowTokens: '',
  });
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
      timeoutSeconds: String(Math.round((info.timeoutMs ?? 30000) / 1000)),
      contextWindowTokens: info.contextWindowTokens !== undefined ? String(info.contextWindowTokens) : '',
      effort: info.effort,
      fastEffort: info.fastEffort,
      protocol: info.protocol,
      disableThinking: info.disableThinking,
    };
  }
  return out;
}

const RetrievalNumberInput: React.FC<{
  value: number;
  onCommit: (value: number) => void;
  min: number;
  max: number;
  step?: number;
  className?: string;
}> = ({ value, onCommit, min, max, step = 1, className = '' }) => {
  const [draft, setDraft] = useState(String(value));
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!focused) setDraft(String(value));
  }, [focused, value]);
  return (
    <input
      type="number"
      min={min}
      max={max}
      step={step}
      value={draft}
      onFocus={() => setFocused(true)}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => {
        const parsed = Number(draft);
        const next = draft.trim() && Number.isFinite(parsed) ? Math.max(min, Math.min(max, Math.round(parsed))) : value;
        setDraft(String(next));
        setFocused(false);
        onCommit(next);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur();
      }}
      className={`df-input h-8 w-full px-3 text-xs ${className}`}
    />
  );
};

export const InspectorSettingsWorkspace: React.FC<Props> = ({
  isMobile,
  activeSave,
  saves = [],
  worldpacks = [],
  streaming = false,
  onSwitchSave,
  noticeCount = 0,
  hasErrorNotice = false,
  onOpenNoticeHistory,
  jumpRequest,
  settings,
  onSettingsUpdated,
  onNotice,
  onToast,
  registerDirtyGuard,
  authRequired = false,
  onLogout,
}) => {
  const [tab, setTab] = useState<SettingsTab>('engine');
  const [diagSubTab, setDiagSubTab] = useState<'inspect' | 'logs'>('inspect');
  const [mobileInspectView, setMobileInspectView] = useState<'list' | 'detail'>('list');
  // 全部 6 路模型卡片统一默认折叠（未配置/测试失败自动高亮状态，点击即可展开编辑）
  const [expandedModels, setExpandedModels] = useState<Record<ModelEndpointKey, boolean>>({
    writer: false,
    logic: false,
    fastRewrite: false,
    jev: false,
    embedding: false,
    rerank: false,
  });
  const [visibleKeys, setVisibleKeys] = useState<Record<ModelEndpointKey, boolean>>({
    writer: false,
    logic: false,
    fastRewrite: false,
    jev: false,
    embedding: false,
    rerank: false,
  });

  // Inspector state
  const currentSaveId = activeSave?.meta.id ?? '';
  const [turnsState, setTurnsState] = useState<{ saveId: string; turns: InspectableTurnItem[] }>({
    saveId: '',
    turns: [],
  });
  const [selectedTurnId, setSelectedTurnId] = useState<string>('');
  const pendingJumpTurnIdRef = useRef<string | null>(null);
  const [snapshot, setSnapshot] = useState<TurnInspectSnapshot | null>(null);
  const [cacheDiff, setCacheDiff] = useState<TurnCacheDiffReport | null>(null);
  const [writerContextWindowTokens, setWriterContextWindowTokens] = useState<number | null>(null);
  const [snapLoading, setSnapLoading] = useState(false);

  // Settings & Model Health state
  const [retrievalDraft, setRetrievalDraft] = useState(settings?.retrieval || null);
  const retrievalValidationError = retrievalDraft && retrievalDraft.windowMinTurns > retrievalDraft.windowBatchSize
    ? '滑窗下限不能大于归档步长'
    : null;
  const [modelDrafts, setModelDrafts] = useState<Record<ModelEndpointKey, ModelDraftItem>>(() =>
    buildModelDrafts(settings),
  );
  const [savingEngine, setSavingEngine] = useState(false);
  const [probingKey, setProbingKey] = useState<string | null>(null);
  const [probeResults, setProbeResults] = useState<Record<string, ModelProbeResult>>({});
  // 单卡「保存并测连通」时仅刷新该卡草稿，不覆盖其余未保存卡片与检索策略草稿
  const partialResetKeyRef = useRef<ModelEndpointKey | null>(null);

  const showToast = useCallback(
    (msg: string) => {
      onToast?.(msg);
    },
    [onToast],
  );

  useEffect(() => {
    if (!settings) return;
    const onlyKey = partialResetKeyRef.current;
    if (onlyKey) {
      partialResetKeyRef.current = null;
      const fresh = buildModelDrafts(settings);
      setModelDrafts((prev) => ({ ...prev, [onlyKey]: fresh[onlyKey] }));
      return;
    }
    setRetrievalDraft(structuredClone(settings.retrieval));
    setModelDrafts(buildModelDrafts(settings));
  }, [settings]);

  useEffect(() => {
    if (!jumpRequest) return;
    setTab(jumpRequest.tab);
    if (jumpRequest.tab === 'diagnostics') {
      if (jumpRequest.diagSubTab) setDiagSubTab(jumpRequest.diagSubTab);
      if (jumpRequest.turnId) {
        setDiagSubTab('inspect');
        const targetTurnId = jumpRequest.turnId;
        const listReady = turnsState.saveId === currentSaveId
          && turnsState.turns.some((t) => t.turnId === targetTurnId);
        pendingJumpTurnIdRef.current = listReady ? null : targetTurnId;
        setSelectedTurnId(targetTurnId);
        setMobileInspectView('detail');
      }
    }
  }, [jumpRequest]);

  useEffect(() => {
    const targetSaveId = currentSaveId;
    setTurnsState({ saveId: targetSaveId, turns: [] });
    setSelectedTurnId('');
    setSnapshot(null);
    setCacheDiff(null);
    setWriterContextWindowTokens(null);
    setSnapLoading(false);
    if (!targetSaveId) {
      return;
    }
    let alive = true;
    void api
      .listInspectableTurns(targetSaveId)
      .then((res) => {
        if (!alive) return;
        setTurnsState({ saveId: targetSaveId, turns: res.turns });
        const pendingJump = pendingJumpTurnIdRef.current;
        setSelectedTurnId((cur) => {
          if (pendingJump && res.turns.some((t) => t.turnId === pendingJump)) return pendingJump;
          if (cur && res.turns.some((t) => t.turnId === cur)) return cur;
          return res.turns.length > 0 ? res.turns[res.turns.length - 1].turnId : '';
        });
        if (pendingJump) {
          pendingJumpTurnIdRef.current = null;
        }
        if (res.turns.length === 0) {
          setSnapshot(null);
          setCacheDiff(null);
          setWriterContextWindowTokens(null);
        }
      })
      .catch((err) => {
        if (!alive) return;
        setTurnsState({ saveId: targetSaveId, turns: [] });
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
  }, [currentSaveId, activeSave?.meta.headTurnId, onNotice]);

  useEffect(() => {
    if (!currentSaveId || !selectedTurnId || tab !== 'diagnostics' || diagSubTab !== 'inspect') {
      setSnapLoading(false);
      setCacheDiff(null);
      setWriterContextWindowTokens(null);
      return;
    }
    if (turnsState.saveId !== currentSaveId) return;
    if (!turnsState.turns.some((t) => t.turnId === selectedTurnId)) return;
    let mounted = true;
    setSnapLoading(true);
    setCacheDiff(null);
    setWriterContextWindowTokens(null);
    void api
      .inspectTurn(currentSaveId, selectedTurnId)
      .then((res) => {
        if (!mounted) return;
        setSnapshot(res.snapshot);
        setCacheDiff(res.cacheDiff);
        setWriterContextWindowTokens(res.writerContextWindowTokens);
      })
      .catch((err) => {
        if (!mounted) return;
        setSnapshot(null);
        setCacheDiff(null);
        setWriterContextWindowTokens(null);
        console.warn('[Inspector] 读取回合诊断快照失败', err);
      })
      .finally(() => {
        if (mounted) setSnapLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [currentSaveId, selectedTurnId, tab, diagSubTab, turnsState]);

  const handleDiagnosticSaveChange = (val: string) => {
    if (!val || val === currentSaveId) return;
    pendingJumpTurnIdRef.current = null;
    setTurnsState({ saveId: '', turns: [] });
    setSelectedTurnId('');
    setSnapshot(null);
    setCacheDiff(null);
    setWriterContextWindowTokens(null);
    setSnapLoading(false);
    onSwitchSave?.(val);
  };

  const buildPatchForModel = (k: ModelEndpointKey): ModelEndpointPatchPayload => {
    const d = modelDrafts[k];
    const timeoutSeconds = Number(d.timeoutSeconds);
    const bounds = MODEL_TIMEOUT_BOUNDS[k];
    const patch: ModelEndpointPatchPayload = {
      baseUrl: d.baseUrl.trim(),
      model: d.model.trim(),
      timeoutMs: Number.isFinite(timeoutSeconds) && timeoutSeconds > 0
        ? Math.round(Math.max(bounds.minSeconds, Math.min(bounds.maxSeconds, timeoutSeconds)) * 1000)
        : undefined,
    };
    if (d.clearApiKey) patch.clearApiKey = true;
    else if (d.apiKey.trim()) patch.apiKey = d.apiKey.trim();
    if (d.copyKeyFrom) patch.copyKeyFrom = d.copyKeyFrom;
    if (k === 'writer') {
      if (d.protocol) patch.protocol = d.protocol;
      if (d.effort) patch.effort = d.effort;
      else if (settings?.models.writer.effort !== undefined) patch.clearEffort = true;
      const contextWindowRaw = d.contextWindowTokens.trim();
      if (!contextWindowRaw) {
        if (settings?.models.writer.contextWindowTokens !== undefined) {
          patch.clearContextWindowTokens = true;
        }
      } else if (!validateContextWindowDraft(contextWindowRaw)) {
        patch.contextWindowTokens = Number(contextWindowRaw);
      }
    }
    if (k === 'logic') {
      if (d.protocol) patch.protocol = d.protocol;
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

  const reversedTurnList = useMemo(() => [...turnsState.turns].reverse(), [turnsState.turns]);

  const baselineModelDrafts = useMemo(() => buildModelDrafts(settings), [settings]);

  const dirtyModelMap = useMemo(() => {
    const out: Record<ModelEndpointKey, boolean> = {
      writer: false,
      logic: false,
      fastRewrite: false,
      jev: false,
      embedding: false,
      rerank: false,
    };
    if (!settings) return out;
    for (const k of MODEL_KEYS) {
      const cur = modelDrafts[k];
      const base = baselineModelDrafts[k];
      if (!cur || !base) continue;
      const keyPending = Boolean(cur.apiKey.trim() || cur.copyKeyFrom || cur.clearApiKey);
      out[k] =
        keyPending ||
        cur.baseUrl.trim() !== base.baseUrl.trim() ||
        cur.model.trim() !== base.model.trim() ||
        cur.timeoutSeconds !== base.timeoutSeconds ||
        cur.contextWindowTokens !== base.contextWindowTokens ||
        (k === 'writer' && (cur.effort !== base.effort || cur.protocol !== base.protocol)) ||
        (k === 'logic' && (cur.effort !== base.effort || cur.fastEffort !== base.fastEffort || cur.protocol !== base.protocol)) ||
        (k === 'fastRewrite' &&
          (cur.protocol !== base.protocol || Boolean(cur.disableThinking) !== Boolean(base.disableThinking)));
    }
    return out;
  }, [settings, modelDrafts, baselineModelDrafts]);

  const modelsDirty = useMemo(
    () => MODEL_KEYS.some((k) => dirtyModelMap[k]),
    [dirtyModelMap],
  );

  const retrievalDirty = useMemo(() => {
    if (!settings || !retrievalDraft) return false;
    return JSON.stringify(retrievalDraft) !== JSON.stringify(settings.retrieval);
  }, [settings, retrievalDraft]);

  const matchedRetrievalPreset = useMemo(
    () => RETRIEVAL_QUICK_PRESETS.find((preset) => matchesRetrievalPreset(preset.patch, retrievalDraft)) ?? null,
    [retrievalDraft],
  );

  const balancedDeviations = useMemo(() => {
    if (!retrievalDraft) return [] as Array<{ key: keyof RetrievalDraft; label: string; current: string; recommended: string }>;
    const rec = RETRIEVAL_QUICK_PRESETS[0].patch;
    const diffs: Array<{ key: keyof RetrievalDraft; label: string; current: string; recommended: string }> = [];
    for (const item of RETRIEVAL_FIELD_LABELS) {
      const recVal = rec[item.key];
      const curVal = retrievalDraft[item.key];
      if (recVal !== undefined && curVal !== recVal) {
        diffs.push({
          key: item.key,
          label: item.label,
          current: formatRetrievalFieldValue(item.key, curVal),
          recommended: formatRetrievalFieldValue(item.key, recVal),
        });
      }
    }
    return diffs;
  }, [retrievalDraft]);

  const contextWindowValidationError = useMemo(
    () => validateContextWindowDraft(modelDrafts.writer.contextWindowTokens),
    [modelDrafts.writer.contextWindowTokens],
  );

  const hasEngineDirty = modelsDirty || retrievalDirty;

  useEffect(() => {
    if (!registerDirtyGuard) return;
    registerDirtyGuard(hasEngineDirty ? () => '系统设置' : null);
    return () => registerDirtyGuard(null);
  }, [hasEngineDirty, registerDirtyGuard]);

  const handleSaveAllEngineSettings = async () => {
    if (
      !settings ||
      !retrievalDraft ||
      !hasEngineDirty ||
      retrievalValidationError ||
      contextWindowValidationError
    ) {
      if (contextWindowValidationError) showToast(contextWindowValidationError);
      return;
    }
    setSavingEngine(true);
    try {
      const payload: Parameters<typeof api.updateSettings>[0] = {};
      if (modelsDirty) {
        const modelsPatch: Partial<Record<ModelEndpointKey, ModelEndpointPatchPayload>> = {};
        for (const k of MODEL_KEYS) {
          if (dirtyModelMap[k]) modelsPatch[k] = buildPatchForModel(k);
        }
        payload.models = modelsPatch;
      }
      if (retrievalDirty) {
        payload.retrieval = retrievalDraft;
      }
      if (dirtyModelMap.logic) {
        payload.logicEffort = modelDrafts.logic.effort;
        payload.logicFastEffort = modelDrafts.logic.fastEffort;
      }
      const updated = await api.updateSettings(payload);
      onSettingsUpdated(updated);
      showToast('模型与检索策略配置已保存并热生效');
    } catch (err) {
      pushError('引擎设置', '保存系统设置失败', err);
    } finally {
      setSavingEngine(false);
    }
  };

  const handleDiscardEngineSettings = () => {
    if (!settings) return;
    setModelDrafts(buildModelDrafts(settings));
    setRetrievalDraft(structuredClone(settings.retrieval));
    setProbeResults((prev) => {
      const next = { ...prev };
      for (const k of MODEL_KEYS) {
        if (dirtyModelMap[k]) delete next[k];
      }
      return next;
    });
    showToast('已放弃未保存的系统设置改动');
  };

  const handleProbeModels = async (target: 'all' | ModelEndpointKey, probeLevel: 'basic' | 'full' = 'basic') => {
    if ((target === 'all' || target === 'writer') && contextWindowValidationError) {
      showToast(contextWindowValidationError);
      return;
    }
    setProbingKey(`${target}:${probeLevel}`);
    try {
      // 方案 B：无副作用草稿探测，绝不主动写盘或清空脏态（直到用户主动点「保存全部设置」）
      const draftModels: Partial<Record<ModelEndpointKey, ModelEndpointPatchPayload>> = {};
      if (target === 'all') {
        for (const k of MODEL_KEYS) {
          draftModels[k] = buildPatchForModel(k);
        }
      } else {
        draftModels[target] = buildPatchForModel(target);
        const source = modelDrafts[target]?.copyKeyFrom;
        if (source) {
          draftModels[source] = buildPatchForModel(source);
        }
      }
      const { results } = await api.testModels({ target, draftModels, probeLevel });
      setProbeResults((prev) => {
        const next = { ...prev };
        for (const r of results) next[r.key] = r;
        return next;
      });
      const okCount = results.filter((r) => r.ok).length;
      showToast(
        probeLevel === 'full'
          ? `深度能力验证完成：${okCount}/${results.length} 正常`
          : `草稿连通体检完成：${okCount}/${results.length} 正常（未落盘）`,
      );
    } catch (err) {
      pushError('模型连通体检', '探测模型连通失败', err);
    } finally {
      setProbingKey(null);
    }
  };

  const diagSaveOptions = useMemo(() => {
    const workTitleMap = new Map<string, string>();
    for (const w of worldpacks) {
      workTitleMap.set(w.id, w.title.split(/[（(]/)[0].trim() || w.title);
    }
    return saves.map((s) => {
      const workPrefix = worldpacks.length > 1 ? `${workTitleMap.get(s.worldPackId) || ''} · ` : '';
      return {
        value: s.id,
        label: s.title,
        badge: `${s.turnCount} 回`,
        description: `${workPrefix}${s.eraDate} · ${s.location}`,
      };
    });
  }, [saves, worldpacks]);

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
                模型接口与记忆策略 · 回合透视与运行日志 · 应用插件扩展
              </p>
            </div>
          </div>
          {authRequired && onLogout && (
            <button
              type="button"
              onClick={() => void onLogout()}
              className="df-btn h-8 shrink-0 px-3 text-xs"
              title="清除当前设备的访问凭据并返回解锁页"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>锁定此设备（退出登录）</span>
            </button>
          )}
        </div>
        {authRequired && onLogout && (
          <div className="flex justify-end px-3 pt-2 pb-1 sm:hidden">
            <button
              type="button"
              onClick={() => void onLogout()}
              className="df-btn h-7 shrink-0 px-2.5 text-[11px]"
              title="清除当前设备的访问凭据并返回解锁页"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>锁定此设备（退出登录）</span>
            </button>
          </div>
        )}

        <div
          role="tablist"
          aria-label="系统设置分类"
          className="grid w-full grid-cols-3 px-1 sm:df-hscroll sm:flex sm:w-auto sm:items-center sm:gap-1 sm:px-6"
        >
          {(
            [
              ['engine', '模型与记忆', Cpu],
              ['diagnostics', '系统诊断', Activity],
              ['plugins', '插件扩展', Puzzle],
            ] as const
          ).map(([id, label, Icon]) => {
            const active = tab === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTab(id)}
                className="flex h-10 min-w-0 items-center justify-center gap-1.5 border-b-2 px-1 text-xs transition-colors sm:flex-none sm:justify-start sm:px-3"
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

      {/* ==================== TAB 3: 插件扩展（应用插件管理） ==================== */}
      {tab === 'plugins' && (
        <PluginManagerPanel onToast={(msg) => showToast(msg)} />
      )}

      {/* ==================== TAB 4: 系统诊断（回合透视 + 运行日志） ==================== */}
      {tab === 'diagnostics' && (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {isMobile ? (
            <div
              className="shrink-0 space-y-2 border-b px-3 py-2"
              style={{ background: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
            >
              <div className="flex items-center gap-2">
                <div className="df-segmented grid flex-1 grid-cols-2 text-xs">
                  <button
                    type="button"
                    data-active={diagSubTab === 'inspect' ? 'true' : 'false'}
                    onClick={() => setDiagSubTab('inspect')}
                    className="df-segmented-item h-7 px-2 font-medium"
                    style={{
                      color: diagSubTab === 'inspect' ? 'var(--accent-primary)' : 'var(--text-muted)',
                    }}
                  >
                    <Activity className="h-3.5 w-3.5 shrink-0" />
                    <span>{UI_DOMAIN_TERMS.turn}透视</span>
                  </button>
                  <button
                    type="button"
                    data-active={diagSubTab === 'logs' ? 'true' : 'false'}
                    onClick={() => setDiagSubTab('logs')}
                    className="df-segmented-item h-7 px-2 font-medium"
                    style={{
                      color: diagSubTab === 'logs' ? 'var(--accent-primary)' : 'var(--text-muted)',
                    }}
                  >
                    <ScrollText className="h-3.5 w-3.5 shrink-0" />
                    <span>运行日志</span>
                  </button>
                </div>
                {onOpenNoticeHistory && (
                  <button
                    type="button"
                    onClick={onOpenNoticeHistory}
                    className="df-pill h-8 shrink-0 gap-1 px-2.5 text-[11px] font-medium transition-opacity hover:opacity-90"
                    style={
                      noticeCount > 0
                        ? {
                            background: hasErrorNotice
                              ? 'rgba(239, 68, 68, 0.14)'
                              : 'rgba(245, 158, 11, 0.15)',
                            color: hasErrorNotice ? '#ef4444' : '#f59e0b',
                          }
                        : {
                            background: 'var(--bg-elevated)',
                            color: 'var(--text-muted)',
                          }
                    }
                    title="查看本存档全部步骤异常与回退详情"
                  >
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    <span>异常 ({noticeCount})</span>
                  </button>
                )}
              </div>
              {diagSubTab === 'inspect' && onSwitchSave && diagSaveOptions.length > 0 && (
                <DfSelect
                  value={activeSave?.meta.id || ''}
                  disabled={streaming}
                  onChange={(val) => handleDiagnosticSaveChange(val)}
                  options={diagSaveOptions}
                  placeholder="选择诊断存档"
                  title="切换透视的存档"
                  variant="subtle"
                  size="sm"
                  className="w-full font-medium"
                  minMenuWidth={280}
                />
              )}
            </div>
          ) : (
            <div
              className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-6 py-2"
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
              <div className="flex flex-wrap items-center gap-2">
                {diagSubTab === 'inspect' && onSwitchSave && diagSaveOptions.length > 0 && (
                  <DfSelect
                    value={activeSave?.meta.id || ''}
                    disabled={streaming}
                    onChange={(val) => handleDiagnosticSaveChange(val)}
                    options={diagSaveOptions}
                    placeholder="选择诊断存档"
                    title="切换透视的存档"
                    variant="subtle"
                    size="sm"
                    className="w-56 font-medium"
                    minMenuWidth={280}
                  />
                )}
                {onOpenNoticeHistory && (
                  <button
                    type="button"
                    onClick={onOpenNoticeHistory}
                    className="df-pill h-7 gap-1 px-2.5 text-[11px] font-medium transition-opacity hover:opacity-90"
                    style={
                      noticeCount > 0
                        ? {
                            background: hasErrorNotice
                              ? 'rgba(239, 68, 68, 0.14)'
                              : 'rgba(245, 158, 11, 0.15)',
                            color: hasErrorNotice ? '#ef4444' : '#f59e0b',
                          }
                        : {
                            background: 'var(--bg-elevated)',
                            color: 'var(--text-muted)',
                          }
                    }
                    title="查看本存档全部步骤异常与回退详情"
                  >
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    <span>异常与回退记录 ({noticeCount})</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {diagSubTab === 'logs' ? (
            <LogsPanel onToast={onToast} />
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
                    主线诊断{UI_DOMAIN_TERMS.turn}（{turnsState.turns.length}）
                  </div>
                  <div className="flex-1 space-y-1.5 overflow-y-auto p-2.5">
                    {turnsState.turns.length === 0 ? (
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
                                第 {t.turnIndex} 回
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
                          第 {snapshot.turnIndex} 回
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
                    <TurnInspectContent
                      snapshot={snapshot}
                      initialTab="prompt"
                      cacheDiff={cacheDiff}
                      writerContextWindowTokens={writerContextWindowTokens}
                    />
                  )}
                </div>
              )}
            </div>
          )}
          <div
            className="flex shrink-0 items-center justify-between gap-2 border-t px-4 py-1.5 text-[11px] sm:px-6"
            style={{ background: 'var(--bg-panel)', borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
          >
            <span>造梦工坊本地引擎诊断台</span>
            <span className="df-tabular font-mono">{settings?.engine || 'DreamForge'}</span>
          </div>
        </div>
      )}

      {/* ==================== TAB 1: 模型与策略 ==================== */}
      {tab === 'engine' && settings && retrievalDraft && (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <div className="flex-1 overflow-y-auto p-3 sm:p-6">
            <div className="mx-auto max-w-5xl space-y-5 text-xs sm:space-y-6">
              {/* 1. 模型配置（6 路统一默认折叠，支持先测草稿后保存） */}
              <section className="df-card space-y-4 p-4 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 text-sm font-bold" style={{ color: 'var(--accent-primary)' }}>
                      <Cpu className="h-4 w-4" />
                      <span>模型配置</span>
                    </div>
                    <p className="mt-0.5 hidden text-[11px] sm:block" style={{ color: 'var(--text-muted)' }}>
                      6 路模型卡片统一默认折叠；支持卡片内直选三协议、复用槽位并直接探测未保存草稿（测通后再点底部保存）
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-end gap-2 sm:ml-auto">
                    <button
                      type="button"
                      onClick={() => {
                        const anyClosed = MODEL_KEYS.some((k) => !expandedModels[k]);
                        setExpandedModels({
                          writer: anyClosed,
                          logic: anyClosed,
                          fastRewrite: anyClosed,
                          jev: anyClosed,
                          embedding: anyClosed,
                          rerank: anyClosed,
                        });
                      }}
                      className="df-btn h-8 px-3 text-xs"
                    >
                      {MODEL_KEYS.some((k) => !expandedModels[k]) ? '全部展开' : '全部折叠'}
                    </button>
                    <button
                      type="button"
                      disabled={probingKey !== null || savingEngine}
                      onClick={() => void handleProbeModels('all', 'basic')}
                      className="df-btn h-8 px-3.5 text-xs"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${probingKey?.startsWith('all:') ? 'animate-spin' : ''}`} />
                      <span>{probingKey?.startsWith('all:') ? '探测中…' : '一键全部测连通'}</span>
                    </button>
                  </div>
                </div>

                {(() => {
                  const slotHasKey = (slotKey: ModelEndpointKey): boolean => {
                    const slotInfo = settings.models[slotKey];
                    const slotDraft = modelDrafts[slotKey];
                    if (!slotInfo || !slotDraft) return false;
                    return !slotDraft.clearApiKey && Boolean(slotDraft.apiKey.trim() || slotInfo.configured);
                  };

                  const renderModelCard = (k: ModelEndpointKey) => {
                    const info = settings.models[k];
                    const draft = modelDrafts[k];
                    if (!info || !draft) return null;
                    const probe = probeResults[k];
                    const isDirty = dirtyModelMap[k];
                    const expanded = expandedModels[k];
                    const copySourceHasKey = draft.copyKeyFrom ? slotHasKey(draft.copyKeyFrom) : false;
                    const hasKey = Boolean(
                      draft.apiKey.trim() ||
                        (draft.copyKeyFrom ? copySourceHasKey : !draft.clearApiKey && info.configured),
                    );
                    const statusLabel = probe
                      ? probe.ok
                        ? '连通正常'
                        : '测试失败'
                      : hasKey
                        ? '已配置（未测）'
                        : '未配置';
                    const statusStyle = probe
                      ? probe.ok
                        ? { background: 'var(--accent-secondary-soft)', color: 'var(--accent-secondary)' }
                        : { background: 'var(--accent-danger-soft)', color: 'var(--accent-danger)' }
                      : hasKey
                        ? { background: 'var(--bg-page)', color: 'var(--text-secondary)' }
                        : { background: 'rgba(245, 158, 11, 0.14)', color: 'var(--log-warn)' };
                    const updateDraft = (patch: Partial<ModelDraftItem>) => {
                      const prevDraft = modelDrafts[k];
                      const changedKeys = (Object.keys(patch) as Array<keyof ModelDraftItem>).filter(
                        (field) => prevDraft[field] !== patch[field],
                      );
                      setModelDrafts((prev) => ({ ...prev, [k]: { ...prev[k], ...patch } }));
                      if (changedKeys.length > 0) {
                        const affectsDependents = changedKeys.some(
                          (f) => f === 'baseUrl' || f === 'apiKey' || f === 'clearApiKey' || f === 'protocol',
                        );
                        setProbeResults((prev) => {
                          let changed = false;
                          const next = { ...prev };
                          if (next[k]) {
                            delete next[k];
                            changed = true;
                          }
                          if (affectsDependents) {
                            for (const other of MODEL_KEYS) {
                              if (other !== k && modelDrafts[other]?.copyKeyFrom === k && next[other]) {
                                delete next[other];
                                changed = true;
                              }
                            }
                          }
                          return changed ? next : prev;
                        });
                      }
                    };

                    if (!expanded) {
                      return (
                        <div
                          key={k}
                          data-model-card={k}
                          data-collapsed="true"
                          className="df-surface flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 transition-colors hover:bg-[var(--bg-hover)]"
                        >
                          <button
                            type="button"
                            onClick={() => setExpandedModels((p) => ({ ...p, [k]: true }))}
                            aria-expanded={false}
                            className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1 text-left sm:flex-nowrap"
                          >
                            <ChevronRight className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--text-muted)' }} />
                            <span className="min-w-0 truncate font-semibold">{info.role}</span>
                            <span className="hidden shrink-0 font-mono text-[10px] sm:inline" style={{ color: 'var(--text-muted)' }}>
                              [{k}]
                            </span>
                            <span className="min-w-0 truncate font-mono text-[11px]" style={{ color: 'var(--text-muted)' }}>
                              {draft.model || '未设置模型'}
                              {TEXT_MODEL_KEYS.has(k) && draft.protocol ? ` · ${draft.protocol}` : ''}
                            </span>
                            <span className="df-pill h-4.5 shrink-0 whitespace-nowrap px-2 text-[10.5px] font-medium" style={statusStyle}>
                              {statusLabel}
                            </span>
                            {isDirty && (
                              <span
                                className="df-pill h-4.5 shrink-0 whitespace-nowrap px-1.5 text-[10.5px] font-medium"
                                style={{ background: 'rgba(245, 158, 11, 0.14)', color: '#f59e0b' }}
                              >
                                未保存
                              </span>
                            )}
                          </button>

                          <div className="flex shrink-0 items-center gap-2">
                            {probe && (
                              <span
                                className="hidden items-center gap-1 text-[10.5px] font-medium md:inline-flex"
                                style={{ color: probe.ok ? 'var(--accent-secondary)' : 'var(--accent-danger)' }}
                              >
                                {probe.ok ? <CheckCircle2 className="h-3 w-3" /> : <XCircle className="h-3 w-3" />}
                                <span>{probe.latencyMs}ms</span>
                              </span>
                            )}
                            <button
                              type="button"
                              disabled={probingKey !== null || savingEngine}
                              onClick={(e) => {
                                e.stopPropagation();
                                void handleProbeModels(k, 'basic');
                              }}
                              data-probe-btn={k}
                              className="df-btn h-7 shrink-0 whitespace-nowrap px-2.5 text-[11px]"
                              style={{ background: 'var(--bg-page)', borderColor: 'var(--border-subtle)' }}
                            >
                              {probingKey === `${k}:basic` ? '探测中…' : '测连通'}
                            </button>
                          </div>
                        </div>
                      );
                    }

                    return (
                      <div
                        key={k}
                        data-model-card={k}
                        data-collapsed="false"
                        className="df-surface flex flex-col justify-between gap-3 p-4"
                      >
                        <div className="space-y-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => setExpandedModels((p) => ({ ...p, [k]: false }))}
                              aria-expanded={true}
                              className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                            >
                              <ChevronDown className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--text-muted)' }} />
                              <span className="font-bold">{info.role}</span>
                              <span className="font-mono text-[10px]" style={{ color: 'var(--text-muted)' }}>
                                [{k}]
                              </span>
                              {isDirty && (
                                <span
                                  className="df-pill h-4.5 px-1.5 text-[10.5px] font-medium"
                                  style={{ background: 'rgba(245, 158, 11, 0.14)', color: '#f59e0b' }}
                                >
                                  未保存
                                </span>
                              )}
                            </button>
                            <span className="shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-medium" style={statusStyle}>
                              {statusLabel}{info.configured && !draft.clearApiKey ? ` · ${info.maskedKey}` : ''}
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>复用槽位：</span>
                            <DfSelect
                              value={draft.copyKeyFrom || ''}
                              onChange={(value) => {
                                if (!value) {
                                  updateDraft({ copyKeyFrom: undefined });
                                  return;
                                }
                                const source = value as ModelEndpointKey;
                                if (!slotHasKey(source)) {
                                  showToast(`槽位 [${source}] 尚未配置 API Key，不可复用`);
                                  return;
                                }
                                const srcDraft = modelDrafts[source];
                                updateDraft({
                                  baseUrl: srcDraft.baseUrl,
                                  ...(TEXT_MODEL_KEYS.has(k) && TEXT_MODEL_KEYS.has(source) && srcDraft.protocol
                                    ? { protocol: srcDraft.protocol }
                                    : {}),
                                  apiKey: '',
                                  clearApiKey: false,
                                  copyKeyFrom: source,
                                });
                              }}
                              size="xs"
                              variant="subtle"
                              className="w-48"
                              title="同步复用目标槽位的协议、地址与密钥"
                              options={[
                                { value: '', label: '不复用（独立配置）' },
                                ...MODEL_KEYS.filter((key) => key !== k).map((key) => {
                                  const available = slotHasKey(key);
                                  return {
                                    value: key,
                                    label: `${settings.models[key].role} [${key}]`,
                                    disabled: !available,
                                    description: available ? undefined : '未配置 API Key，不可复用',
                                  };
                                }),
                              ]}
                            />
                            {draft.copyKeyFrom && (
                              copySourceHasKey ? (
                                <span className="text-[11px]" style={{ color: 'var(--accent-primary)' }}>
                                  将复用 {draft.copyKeyFrom} 的{TEXT_MODEL_KEYS.has(k) && TEXT_MODEL_KEYS.has(draft.copyKeyFrom) ? '协议、地址与密钥' : '地址与密钥'}
                                </span>
                              ) : (
                                <span className="text-[11px]" style={{ color: 'var(--accent-danger)' }}>
                                  来源槽位 {draft.copyKeyFrom} 当前未配置密钥，请先配置或取消复用
                                </span>
                              )
                            )}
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
                                  ? draft.model === modelDrafts.logic.model && draft.protocol === (modelDrafts.logic.protocol || 'anthropic_messages')
                                  : draft.model === p.model;
                                return (
                                  <button
                                    key={p.label}
                                    type="button"
                                    onClick={() => {
                                      if (p.reuseLogic) {
                                        const canReuseLogicKey = slotHasKey('logic');
                                        updateDraft({
                                          model: modelDrafts.logic.model,
                                          baseUrl: modelDrafts.logic.baseUrl,
                                          protocol: modelDrafts.logic.protocol || 'anthropic_messages',
                                          disableThinking: false,
                                          timeoutSeconds: String(Math.max(45, Number(draft.timeoutSeconds) || 45)),
                                          copyKeyFrom: canReuseLogicKey ? 'logic' : undefined,
                                        });
                                        if (!canReuseLogicKey) {
                                          showToast('已填入 logic 模型与地址；因 logic 尚未配置密钥，未启用密钥复用');
                                        }
                                      } else {
                                        updateDraft({
                                          model: p.model,
                                          baseUrl: p.baseUrl || draft.baseUrl,
                                          protocol: p.protocol,
                                          disableThinking: p.disableThinking,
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
                              <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                                超时（秒，{MODEL_TIMEOUT_BOUNDS[k].minSeconds}–{MODEL_TIMEOUT_BOUNDS[k].maxSeconds}）
                              </span>
                              <input
                                type="number"
                                min={MODEL_TIMEOUT_BOUNDS[k].minSeconds}
                                max={MODEL_TIMEOUT_BOUNDS[k].maxSeconds}
                                step={1}
                                value={draft.timeoutSeconds}
                                onChange={(e) => updateDraft({ timeoutSeconds: e.target.value })}
                                onBlur={() => {
                                  const seconds = Number(draft.timeoutSeconds);
                                  const bounds = MODEL_TIMEOUT_BOUNDS[k];
                                  updateDraft({
                                    timeoutSeconds: String(
                                      Number.isFinite(seconds) && seconds > 0
                                        ? Math.max(bounds.minSeconds, Math.min(bounds.maxSeconds, Math.round(seconds)))
                                        : 30,
                                    ),
                                  });
                                }}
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
                              <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                                API Key（留空保持当前密钥）
                              </span>
                              <div className="relative">
                                <input
                                  type={visibleKeys[k] ? 'text' : 'password'}
                                  autoComplete="off"
                                  value={draft.apiKey}
                                  onChange={(e) => updateDraft({
                                    apiKey: e.target.value,
                                    clearApiKey: false,
                                    copyKeyFrom: undefined,
                                  })}
                                  className="df-input h-8 w-full px-2.5 pr-9 font-mono text-[11px]"
                                  placeholder={draft.copyKeyFrom
                                    ? `保存时将复用 ${draft.copyKeyFrom} Key`
                                    : info.configured
                                      ? `已配置 ${info.maskedKey}（留空不改）`
                                      : '请输入 API Key'}
                                />
                                <button
                                  type="button"
                                  onClick={() => setVisibleKeys((previous) => ({ ...previous, [k]: !previous[k] }))}
                                  className="absolute right-1 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-md"
                                  style={{ color: 'var(--text-muted)' }}
                                  title={visibleKeys[k] ? '隐藏密钥' : '显示密钥'}
                                  aria-label={visibleKeys[k] ? '隐藏密钥' : '显示密钥'}
                                >
                                  {visibleKeys[k] ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                                </button>
                              </div>
                            </label>
                            {info.configured && !draft.clearApiKey && (
                              <button
                                type="button"
                                onClick={() => updateDraft({ apiKey: '', copyKeyFrom: undefined, clearApiKey: true })}
                                className="df-btn h-8 shrink-0 px-2.5 text-[11px]"
                                style={{ color: 'var(--accent-danger)' }}
                                title="保存后清除此槽位已配置的密钥"
                              >
                                清除密钥
                              </button>
                            )}
                          </div>

                          {TEXT_MODEL_KEYS.has(k) && (
                            <div className="flex flex-col gap-1 pt-0.5">
                              <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>接口协议</span>
                              <DfSelect
                                value={draft.protocol || (k === 'fastRewrite' ? 'openai_chat' : 'anthropic_messages')}
                                onChange={(val) => updateDraft({ protocol: val as TextLlmProtocol })}
                                size="sm"
                                className="w-full"
                                options={TEXT_PROTOCOL_OPTIONS}
                              />
                            </div>
                          )}

                          {k === 'writer' && (
                            <div className="flex flex-col gap-1 pt-0.5">
                              <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>推理强度</span>
                              <DfSelect
                                value={draft.effort || 'default'}
                                onChange={(value) => updateDraft({ effort: value === 'default' ? undefined : value as ReasoningEffort })}
                                size="sm"
                                className="w-full"
                                title="主笔推理强度"
                                options={[
                                  { value: 'default', label: '默认' },
                                  ...EFFORT_OPTIONS,
                                ]}
                              />
                            </div>
                          )}

                          {k === 'writer' && (
                            <div className="flex flex-col gap-1 pt-0.5">
                              <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                                上下文窗口上限（tokens，可选）
                              </span>
                              <div className="flex items-center gap-2">
                                <input
                                  value={draft.contextWindowTokens}
                                  onChange={(event) => updateDraft({ contextWindowTokens: event.target.value })}
                                  inputMode="numeric"
                                  placeholder="留空表示不设上限"
                                  aria-label="正文主笔窗口上限（tokens）"
                                  data-testid="writer-context-window-input"
                                  className="df-input h-8 min-w-0 flex-1 px-2.5 font-mono text-[11px]"
                                />
                                {draft.contextWindowTokens && (
                                  <button
                                    type="button"
                                    onClick={() => updateDraft({ contextWindowTokens: '' })}
                                    className="df-btn h-8 shrink-0 px-2.5 text-[11px]"
                                    title="清空后将移除主笔窗口上限"
                                  >
                                    清空
                                  </button>
                                )}
                              </div>
                              {contextWindowValidationError ? (
                                <span className="text-[10.5px]" style={{ color: 'var(--accent-danger)' }}>
                                  {contextWindowValidationError}
                                </span>
                              ) : (
                                <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                                  仅用于透视镜占比与临顶提醒，留空表示不设上限。
                                </span>
                              )}
                            </div>
                          )}

                          {k === 'logic' && (
                            <div className="grid grid-cols-2 gap-2 pt-0.5">
                              <div className="flex flex-col gap-1">
                                <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>深度推理强度</span>
                                <DfSelect
                                  value={draft.effort || 'max'}
                                  onChange={(val) => updateDraft({ effort: val as ReasoningEffort })}
                                  size="sm"
                                  className="w-full"
                                  options={EFFORT_OPTIONS}
                                />
                              </div>
                              <div className="flex flex-col gap-1">
                                <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>快任务推理强度</span>
                                <DfSelect
                                  value={draft.fastEffort || 'low'}
                                  onChange={(val) => updateDraft({ fastEffort: val as ReasoningEffort })}
                                  size="sm"
                                  className="w-full"
                                  options={EFFORT_OPTIONS}
                                />
                              </div>
                            </div>
                          )}

                          {k === 'fastRewrite' && (
                            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                              <label className="flex cursor-pointer items-center gap-1.5 text-[11px]">
                                <input
                                  type="checkbox"
                                  checked={Boolean(draft.disableThinking)}
                                  onChange={(e) => updateDraft({ disableThinking: e.target.checked })}
                                />
                                <span>关闭思考（推荐，提速且防超时）</span>
                              </label>
                            </div>
                          )}

                          {k === 'embedding' && (
                            <p className="text-[10.5px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                              提示：若更换为不同向量空间/维度的模型，旧存档已有记忆的异维旧向量将被自动跳过并安全回退全文/词条召回。
                            </p>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2.5" style={{ borderColor: 'var(--border-subtle)' }}>
                          <div className="min-w-0 flex-1 space-y-1">
                            {probe ? (
                              <span
                                className="flex items-center gap-1 text-[11px] font-medium"
                                style={{ color: probe.ok ? 'var(--accent-secondary)' : 'var(--accent-danger)' }}
                              >
                                {probe.ok ? <CheckCircle2 className="h-3.5 w-3.5 shrink-0" /> : <XCircle className="h-3.5 w-3.5 shrink-0" />}
                                <span className="truncate">
                                  {probe.message} ({probe.latencyMs}ms)
                                </span>
                              </span>
                            ) : (
                              <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                                超时 {draft.timeoutSeconds || '30'}s · 尚未探测
                              </span>
                            )}
                            {probe?.checks && (
                              <div className="flex flex-wrap gap-1.5 text-[10px]">
                                <span className="df-badge px-1.5 py-0.5" style={{ background: 'var(--bg-page)', color: probe.checks.basic.ok ? 'var(--accent-secondary)' : 'var(--accent-danger)' }}>
                                  基础：{probe.checks.basic.ok ? '通过' : '失败'}
                                </span>
                                {probe.checks.stream && (
                                  <span className="df-badge px-1.5 py-0.5" style={{ background: 'var(--bg-page)', color: probe.checks.stream.ok ? 'var(--accent-secondary)' : 'var(--accent-danger)' }}>
                                    流式：{probe.checks.stream.ok ? '通过' : '失败'}
                                  </span>
                                )}
                                {probe.checks.json && (
                                  <span className="df-badge px-1.5 py-0.5" style={{ background: 'var(--bg-page)', color: probe.checks.json.ok ? 'var(--accent-secondary)' : 'var(--accent-danger)' }}>
                                    严格 JSON：{probe.checks.json.ok ? '通过' : '失败'}
                                  </span>
                                )}
                              </div>
                            )}
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5">
                            <button
                              type="button"
                              disabled={probingKey !== null || savingEngine}
                              onClick={() => void handleProbeModels(k, 'basic')}
                              data-probe-btn={k}
                              className="df-btn h-7 px-2.5 text-[11px]"
                              style={{ background: 'var(--bg-page)', borderColor: 'var(--border-subtle)' }}
                            >
                              {probingKey === `${k}:basic` ? '探测中…' : '测连通'}
                            </button>
                            {TEXT_MODEL_KEYS.has(k) && (
                              <button
                                type="button"
                                disabled={probingKey !== null || savingEngine}
                                onClick={() => void handleProbeModels(k, 'full')}
                                data-probe-full-btn={k}
                                className="df-btn h-7 px-2.5 text-[11px]"
                                style={{ background: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' }}
                              >
                                {probingKey === `${k}:full` ? '验证中…' : k === 'writer' ? '测流式' : '测 JSON'}
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  };

                  return (
                    <div className="space-y-2">
                      {MODEL_KEYS.map((k) => renderModelCard(k))}
                    </div>
                  );
                })()}
              </section>

              {/* 2. 记忆检索、滑窗与上下文策略 */}
              <section className="df-card space-y-4 p-4 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    <div className="text-sm font-bold" style={{ color: 'var(--accent-primary)' }}>
                      记忆检索与上下文策略
                    </div>
                    <span
                      className="df-pill h-5 px-2 text-[10.5px] font-medium ml-auto shrink-0"
                      style={{
                        background: matchedRetrievalPreset ? 'var(--accent-primary-soft)' : 'var(--bg-elevated)',
                        color: matchedRetrievalPreset ? 'var(--accent-primary)' : 'var(--text-muted)',
                      }}
                    >
                      {matchedRetrievalPreset?.label ?? '自定义'}
                    </span>
                  </div>
                  <p className="mt-0.5 hidden w-full text-[11px] sm:block" style={{ color: 'var(--text-muted)' }}>
                    默认保持高信噪比黄金区间，修改并通过底部保存条确认后下一回合立即生效
                  </p>
                </div>

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                  {RETRIEVAL_QUICK_PRESETS.map((preset) => {
                    const active = matchedRetrievalPreset?.id === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setRetrievalDraft((current) => current ? { ...current, ...preset.patch } : current)}
                        className="rounded-xl border p-3 text-left transition-colors"
                        style={{
                          borderColor: active ? 'var(--border-strong)' : 'var(--border-subtle)',
                          background: active ? 'var(--accent-primary-soft)' : 'var(--bg-elevated)',
                        }}
                      >
                        <span className="block text-xs font-semibold" style={{ color: active ? 'var(--accent-primary)' : 'var(--text-main)' }}>{preset.label}</span>
                        <span className="mt-1 block text-[11px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>{preset.description}</span>
                      </button>
                    );
                  })}
                </div>

                {balancedDeviations.length > 0 && (
                  <div
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-[11px]"
                    style={{ borderColor: 'rgba(245, 158, 11, 0.35)', background: 'rgba(245, 158, 11, 0.08)' }}
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="font-medium" style={{ color: 'var(--log-warn)' }}>
                        当前配置与「均衡推荐」有 {balancedDeviations.length} 项差异：
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {balancedDeviations.map((diff) => (
                          <span
                            key={diff.key}
                            className="df-badge px-1.5 py-0.5 font-mono text-[10px]"
                            style={{ background: 'var(--bg-page)', color: 'var(--text-secondary)' }}
                          >
                            {diff.label}: {diff.current}（推荐 {diff.recommended}）
                          </span>
                        ))}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setRetrievalDraft((current) =>
                          current ? { ...current, ...RETRIEVAL_QUICK_PRESETS[0].patch } : current,
                        )
                      }
                      className="df-btn h-7 shrink-0 px-2.5 text-[11px]"
                    >
                      <RotateCcw className="h-3 w-3" />
                      <span>恢复推荐值</span>
                    </button>
                  </div>
                )}

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="flex flex-col gap-1.5">
                    <span className="text-[11.5px] font-medium" style={{ color: 'var(--text-muted)' }}>
                      设定路由方式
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
                        { value: 'tiered_auto', label: '大记忆库自适应精排（默认推荐）', description: '随设定词条规模自动在直投、融合初筛与精排间切换' },
                        { value: 'direct_jev_small_pool', label: '极速免重排', description: '跳过精排环节以降低延迟' },
                        { value: 'hybrid_rerank_jev', label: '始终深度精排', description: '每回合均过精排模型挑出最相关回忆' },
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
                        { value: 'fast_llm', label: '始终调用改写模型', description: '每回合均先展开意图再检索记忆' },
                        { value: 'off', label: '原始输入直接检索', description: '关闭改写直接检索' },
                      ]}
                    />
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <span className="text-[11.5px] font-medium" style={{ color: 'var(--text-muted)' }}>
                      最近正文保留轮数
                    </span>
                    <DfSelect
                      value={`${retrievalDraft.windowMinTurns}:${retrievalDraft.windowBatchSize}`}
                      onChange={(value) => {
                        const [minTurns, batchSize] = value.split(':').map(Number);
                        if (!Number.isFinite(minTurns) || !Number.isFinite(batchSize)) return;
                        setRetrievalDraft({
                          ...retrievalDraft,
                          windowMinTurns: minTurns,
                          windowBatchSize: batchSize,
                        });
                      }}
                      size="md"
                      className="w-full"
                      title="最近正文保留轮数"
                      options={[
                        ...([
                          { value: '4:4', label: '4→8 轻快省流' },
                          { value: '6:6', label: '6→12 黄金默认' },
                          { value: '8:8', label: '8→16 超长连戏' },
                          { value: '12:12', label: '12→24 长窗稳缓存' },
                        ].some(
                          (opt) => opt.value === `${retrievalDraft.windowMinTurns}:${retrievalDraft.windowBatchSize}`,
                        )
                          ? []
                          : [{
                              value: `${retrievalDraft.windowMinTurns}:${retrievalDraft.windowBatchSize}`,
                              label: `自定义（${retrievalDraft.windowMinTurns}→${retrievalDraft.windowMinTurns + retrievalDraft.windowBatchSize}）`,
                            }]),
                        { value: '4:4', label: '4→8 轻快省流' },
                        { value: '6:6', label: '6→12 黄金默认' },
                        { value: '8:8', label: '8→16 超长连戏' },
                        { value: '12:12', label: '12→24 长窗稳缓存' },
                      ]}
                    />
                    <p className="text-[11px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                      切换保留窗口后，过渡期尚未入卷的回合会自动通过摘要无缝衔接上下文，待下一批归档完成自动并入卷宗（不会丢失历史）。
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap gap-5 pt-1">
                  <label className="flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={retrievalDraft.enableProseDrill}
                      onChange={(e) => setRetrievalDraft({ ...retrievalDraft, enableProseDrill: e.target.checked })}
                    />
                    <span>自动补全远期回忆原文片段（提高长线细节连贯性）</span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={retrievalDraft.enableGraphPpr}
                      onChange={(e) => setRetrievalDraft({ ...retrievalDraft, enableGraphPpr: e.target.checked })}
                    />
                    <span>启用人物/事件关联联想（增强跨剧情线隐性因果召回）</span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={retrievalDraft.enableAgenticEscapeHatch}
                      onChange={(e) => setRetrievalDraft({ ...retrievalDraft, enableAgenticEscapeHatch: e.target.checked })}
                    />
                    <span>启用精准原话补查（常规回合 0ms 跳过，漏召时单次工具补查）</span>
                  </label>
                </div>

                {/* 高级参数折叠为 2 个抽屉：保留轮数与精排阈值 + 原文长度预算 */}
                <details
                  className="border-t pt-3"
                  style={{ borderColor: 'var(--border-subtle)' }}
                  open={retrievalValidationError ? true : undefined}
                  data-testid="advanced-retrieval-settings"
                >
                  <summary className="cursor-pointer text-[11.5px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                    高级抽屉 1：保留轮数与精排阈值
                  </summary>
                  {retrievalValidationError && (
                    <div className="mt-2 text-[11px]" style={{ color: 'var(--accent-danger)' }}>{retrievalValidationError}</div>
                  )}
                    <div className="mt-3 rounded-xl p-3.5" style={{ background: 'var(--bg-elevated)' }}>
                      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                        <label className="flex flex-col gap-1.5">
                          <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>保留轮数下限</span>
                          <RetrievalNumberInput
                              value={retrievalDraft.windowMinTurns}
                              onCommit={(value) => setRetrievalDraft({ ...retrievalDraft, windowMinTurns: value })}
                              min={2}
                              max={16}
                              step={1}
                            />
                        </label>
                        <label className="flex flex-col gap-1.5">
                          <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>归档步长</span>
                          <RetrievalNumberInput
                              value={retrievalDraft.windowBatchSize}
                              onCommit={(value) => setRetrievalDraft({ ...retrievalDraft, windowBatchSize: value })}
                              min={2}
                              max={16}
                              step={1}
                            />
                        </label>
                        <label className="flex flex-col gap-1.5">
                          <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>小池直投阈值</span>
                          <RetrievalNumberInput
                              value={retrievalDraft.smallPoolDirectJevLimit}
                              onCommit={(value) => setRetrievalDraft({ ...retrievalDraft, smallPoolDirectJevLimit: value })}
                              min={8}
                              max={60}
                              step={1}
                            />
                        </label>
                        <label className="flex flex-col gap-1.5">
                          <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>深度精排开启阈值</span>
                          <RetrievalNumberInput
                              value={retrievalDraft.wideRerankPoolThreshold}
                              onCommit={(value) => setRetrievalDraft({ ...retrievalDraft, wideRerankPoolThreshold: value })}
                              min={40}
                              max={2000}
                              step={1}
                            />
                        </label>
                        <label className="flex flex-col gap-1.5">
                          <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>粗筛候选池上限</span>
                          <RetrievalNumberInput
                              value={retrievalDraft.wideRerankCandidates}
                              onCommit={(value) => setRetrievalDraft({ ...retrievalDraft, wideRerankCandidates: value })}
                              min={24}
                              max={160}
                              step={1}
                            />
                        </label>
                        <label className="flex flex-col gap-1.5">
                          <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>重排输出条数 (≤38)</span>
                          <RetrievalNumberInput
                              value={retrievalDraft.wideRerankTopN}
                              onCommit={(value) => setRetrievalDraft({ ...retrievalDraft, wideRerankTopN: value })}
                              min={12}
                              max={38}
                              step={1}
                            />
                        </label>
                      </div>
                    </div>
                </details>

                <details
                  className="border-t pt-3"
                  style={{ borderColor: 'var(--border-subtle)' }}
                  data-testid="advanced-retrieval-budget"
                >
                  <summary className="cursor-pointer text-[11.5px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                    高级抽屉 2：记忆卡片与原文注入长度预算
                  </summary>
                  <div className="mt-3 rounded-xl p-3.5" style={{ background: 'var(--bg-elevated)' }}>
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                      <label className="flex flex-col gap-1.5">
                        <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Reranker 单条设定上限(字)</span>
                        <RetrievalNumberInput
                          value={retrievalDraft.rerankDocMaxChars}
                          onCommit={(value) => setRetrievalDraft({ ...retrievalDraft, rerankDocMaxChars: value })}
                          min={300}
                          max={3000}
                          step={100}
                        />
                      </label>
                      <label className="flex flex-col gap-1.5">
                        <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>语义路由单卡上限(字)</span>
                        <RetrievalNumberInput
                          value={retrievalDraft.jevCardMaxChars}
                          onCommit={(value) => setRetrievalDraft({ ...retrievalDraft, jevCardMaxChars: value })}
                          min={300}
                          max={2400}
                          step={100}
                        />
                      </label>
                      <label className="flex flex-col gap-1.5">
                        <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>核心无损原稿直出篇数</span>
                        <RetrievalNumberInput
                          value={retrievalDraft.fullProseTopK}
                          onCommit={(value) => setRetrievalDraft({ ...retrievalDraft, fullProseTopK: value })}
                          min={0}
                          max={12}
                          step={1}
                        />
                      </label>
                      <div className="flex flex-col gap-1.5">
                        <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>次相关原文粒度</span>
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
                </details>
              </section>
            </div>
          </div>


        </div>
      )}

    {/* 统一吸底保存条（合并原 8 处保存按钮为单一入口） */}
    {hasEngineDirty && (
      <div
        data-testid="settings-engine-savebar"
        className="df-glass flex shrink-0 flex-wrap items-center justify-between gap-2 border-t px-4 py-2.5 text-xs sm:px-6"
        style={{ borderColor: 'var(--border-strong)' }}
      >
        <div className="flex items-center gap-2">
          <span className="h-2 w-2 rounded-full" style={{ background: '#f59e0b' }} />
          <span className="font-medium">
            有未保存的系统设置改动
            {modelsDirty && retrievalDirty
              ? '（模型配置 + 检索策略）'
              : modelsDirty
                ? '（模型配置）'
                : '（检索策略）'}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={savingEngine}
            onClick={handleDiscardEngineSettings}
            className="df-btn h-8 px-3 text-xs"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>放弃更改</span>
          </button>
          <button
            type="button"
            disabled={
              savingEngine ||
              Boolean(retrievalValidationError) ||
              Boolean(contextWindowValidationError)
            }
            onClick={() => void handleSaveAllEngineSettings()}
            className="df-btn-primary h-8 px-4 text-xs"
          >
            <Save className="h-3.5 w-3.5" />
            <span>{savingEngine ? '保存中…' : '保存全部设置'}</span>
          </button>
        </div>
      </div>
    )}
    </main>
  );
};
