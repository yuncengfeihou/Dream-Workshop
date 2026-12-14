import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ResolvedTerminology } from '../../shared/themes.js';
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

export type SettingsTab = 'engine' | 'diagnostics';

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
  terminology: ResolvedTerminology;
  onSettingsUpdated: (next: EngineSettingsPayload) => void;
  onNotice?: (notice: PipelineNotice) => void;
  onToast?: (msg: string) => void;
}

interface ModelDraftItem {
  baseUrl: string;
  model: string;
  apiKey: string;
  timeoutSeconds: string;
  effort?: ReasoningEffort;
  fastEffort?: ReasoningEffort;
  protocol?: 'openai' | 'anthropic';
  disableThinking?: boolean;
  copyKeyFrom?: ModelEndpointKey;
  clearApiKey?: boolean;
}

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
  const empty = (): ModelDraftItem => ({ baseUrl: '', model: '', apiKey: '', timeoutSeconds: '30' });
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
  terminology,
  onSettingsUpdated,
  onNotice,
  onToast,
}) => {
  const [tab, setTab] = useState<SettingsTab>('engine');
  const [diagSubTab, setDiagSubTab] = useState<'inspect' | 'logs'>('inspect');
  const [mobileInspectView, setMobileInspectView] = useState<'list' | 'detail'>('list');
  // 主力 2 路（writer / logic）默认展开，辅助检索 4 路默认折叠为状态摘要行
  const [expandedModels, setExpandedModels] = useState<Record<ModelEndpointKey, boolean>>({
    writer: true,
    logic: true,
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
  const [turnList, setTurnList] = useState<InspectableTurnItem[]>([]);
  const [selectedTurnId, setSelectedTurnId] = useState<string>('');
  const [snapshot, setSnapshot] = useState<TurnInspectSnapshot | null>(null);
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
      })
      .finally(() => {
        if (mounted) setSnapLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [activeSave?.meta.id, selectedTurnId, tab, diagSubTab]);

  const buildPatchForModel = (k: ModelEndpointKey): ModelEndpointPatchPayload => {
    const d = modelDrafts[k];
    const timeoutSeconds = Number(d.timeoutSeconds);
    const patch: ModelEndpointPatchPayload = {
      baseUrl: d.baseUrl.trim(),
      model: d.model.trim(),
      timeoutMs: Number.isFinite(timeoutSeconds) && timeoutSeconds > 0
        ? Math.max(3000, Math.min(600000, Math.round(timeoutSeconds * 1000)))
        : undefined,
    };
    if (d.clearApiKey) patch.clearApiKey = true;
    else if (d.apiKey.trim()) patch.apiKey = d.apiKey.trim();
    if (d.copyKeyFrom) patch.copyKeyFrom = d.copyKeyFrom;
    if (k === 'writer') {
      if (d.effort) patch.effort = d.effort;
      else if (settings?.models.writer.effort !== undefined) patch.clearEffort = true;
    }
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
        (k === 'writer' && cur.effort !== base.effort) ||
        (k === 'logic' && (cur.effort !== base.effort || cur.fastEffort !== base.fastEffort)) ||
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

  const hasEngineDirty = modelsDirty || retrievalDirty;

  const handleSaveAllEngineSettings = async () => {
    if (!settings || !retrievalDraft || !hasEngineDirty) return;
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
    showToast('已放弃未保存的系统设置改动');
  };

  const handleProbeModels = async (target: 'all' | ModelEndpointKey) => {
    setProbingKey(target);
    try {
      // 脏态先落盘再探测，杜绝探测旧配置的误导（UI-3.1）
      if (target === 'all') {
        if (modelsDirty) {
          const modelsPatch: Partial<Record<ModelEndpointKey, ModelEndpointPatchPayload>> = {};
          for (const k of MODEL_KEYS) {
            if (dirtyModelMap[k]) modelsPatch[k] = buildPatchForModel(k);
          }
          const updated = await api.updateSettings({
            models: modelsPatch,
            ...(dirtyModelMap.logic
              ? { logicEffort: modelDrafts.logic.effort, logicFastEffort: modelDrafts.logic.fastEffort }
              : {}),
          });
          onSettingsUpdated(updated);
        }
      } else if (dirtyModelMap[target]) {
        partialResetKeyRef.current = target;
        const updated = await api.updateSettings({
          models: { [target]: buildPatchForModel(target) },
          ...(target === 'logic'
            ? { logicEffort: modelDrafts.logic.effort, logicFastEffort: modelDrafts.logic.fastEffort }
            : {}),
        });
        onSettingsUpdated(updated);
      }
      const { results } = await api.testModels(target);
      setProbeResults((prev) => {
        const next = { ...prev };
        for (const r of results) next[r.key] = r;
        return next;
      });
      const okCount = results.filter((r) => r.ok).length;
      showToast(`连通体检完成：${okCount}/${results.length} 正常`);
    } catch (err) {
      partialResetKeyRef.current = null;
      pushError('模型连通体检', '保存或探测模型连通失败', err);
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
        badge: `${s.turnCount}${terminology.turnUnit}`,
        description: `${workPrefix}${s.eraDate} · ${s.location}`,
      };
    });
  }, [saves, worldpacks, terminology.turnUnit]);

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
                模型接口与记忆策略 · 回合透视与运行日志
              </p>
            </div>
          </div>
        </div>

        <div
          role="tablist"
          aria-label="系统设置分类"
          className="grid w-full grid-cols-2 px-1 sm:df-hscroll sm:flex sm:w-auto sm:items-center sm:gap-1 sm:px-6"
        >
          {(
            [
              ['engine', '模型与记忆', Cpu],
              ['diagnostics', '系统诊断', Activity],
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

      {/* ==================== TAB 3: 系统诊断（回合透视 + 运行日志） ==================== */}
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
                    title="查看本会话全部步骤异常与回退详情"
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
                  onChange={(val) => val && val !== activeSave?.meta.id && onSwitchSave(val)}
                  options={diagSaveOptions}
                  placeholder={`选择诊断${terminology.saveUnit}`}
                  title={`切换透视的${terminology.saveUnit}`}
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
                    onChange={(val) => val && val !== activeSave?.meta.id && onSwitchSave(val)}
                    options={diagSaveOptions}
                    placeholder={`选择诊断${terminology.saveUnit}`}
                    title={`切换透视的${terminology.saveUnit}`}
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
                    title="查看本会话全部步骤异常与回退详情"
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
                    主线诊断{UI_DOMAIN_TERMS.turn}（{turnList.length}）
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
                    <TurnInspectContent snapshot={snapshot} initialTab="prompt" turnUnit={terminology.turnUnit} />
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
              {/* 1. 模型接口配置与连通体检（主力 2 路展开，辅助检索 4 路默认折叠摘要） */}
              <section className="df-card space-y-4 p-4 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 text-sm font-bold" style={{ color: 'var(--accent-primary)' }}>
                      <Cpu className="h-4 w-4" />
                      <span>模型接口配置与连通体检</span>
                    </div>
                    <p className="mt-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      日常只需调整主力双模型（主笔与逻辑），其余 4 路辅助检索模型可按需点开；密钥留空即保持现状
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={probingKey !== null || savingEngine}
                      onClick={() => void handleProbeModels('all')}
                      className="df-btn h-8 px-3.5 text-xs"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${probingKey === 'all' ? 'animate-spin' : ''}`} />
                      <span>
                        {probingKey === 'all'
                          ? '全面体检中…'
                          : modelsDirty
                            ? '保存并全面体检'
                            : '一键全部体检'}
                      </span>
                    </button>
                  </div>
                </div>

                {(() => {
                  const renderModelCard = (k: ModelEndpointKey, compactCollapsible: boolean) => {
                    const info = settings.models[k];
                    const draft = modelDrafts[k];
                    if (!info || !draft) return null;
                    const probe = probeResults[k];
                    const isDirty = dirtyModelMap[k];
                    const expanded = expandedModels[k];
                    const updateDraft = (patch: Partial<ModelDraftItem>) =>
                      setModelDrafts((prev) => ({ ...prev, [k]: { ...prev[k], ...patch } }));

                    if (compactCollapsible && !expanded) {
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
                            className="flex min-w-0 flex-1 items-center gap-2 text-left"
                          >
                            <ChevronRight className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--text-muted)' }} />
                            <span
                              className="h-2 w-2 shrink-0 rounded-full"
                              style={{
                                background: info.configured ? 'var(--accent-secondary)' : 'var(--accent-danger)',
                              }}
                              title={info.configured ? `已配置 ${info.maskedKey}` : '未配置密钥'}
                            />
                            <span className="shrink-0 font-semibold">{info.role}</span>
                            <span className="hidden shrink-0 font-mono text-[10px] sm:inline" style={{ color: 'var(--text-muted)' }}>
                              [{k}]
                            </span>
                            <span className="min-w-0 truncate font-mono text-[11px]" style={{ color: 'var(--text-muted)' }}>
                              {draft.model || '未设置模型'}
                            </span>
                            {isDirty && (
                              <span
                                className="df-pill h-4.5 shrink-0 px-1.5 text-[11px] font-medium"
                                style={{ background: 'rgba(245, 158, 11, 0.14)', color: '#f59e0b' }}
                              >
                                已修改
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
                                void handleProbeModels(k);
                              }}
                              data-probe-btn={k}
                              className="df-btn h-7 px-2.5 text-[11px]"
                              style={
                                isDirty
                                  ? {
                                      background: 'var(--accent-primary-soft)',
                                      color: 'var(--accent-primary)',
                                      borderColor: 'var(--border-strong)',
                                    }
                                  : { background: 'var(--bg-page)', borderColor: 'var(--border-subtle)' }
                              }
                            >
                              {probingKey === k
                                ? '探测中…'
                                : isDirty
                                  ? '保存并测连通'
                                  : '测连通'}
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
                              onClick={() =>
                                compactCollapsible && setExpandedModels((p) => ({ ...p, [k]: !p[k] }))
                              }
                              className={`flex min-w-0 items-center gap-1.5 text-left ${
                                compactCollapsible ? 'cursor-pointer' : 'cursor-default'
                              }`}
                            >
                              {compactCollapsible && (
                                <ChevronDown className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--text-muted)' }} />
                              )}
                              <span className="font-bold">{info.role}</span>
                              <span className="font-mono text-[10px]" style={{ color: 'var(--text-muted)' }}>
                                [{k}]
                              </span>
                              {isDirty && (
                                <span
                                  className="df-pill h-4.5 px-1.5 text-[11px] font-medium"
                                  style={{ background: 'rgba(245, 158, 11, 0.14)', color: '#f59e0b' }}
                                >
                                  已修改
                                </span>
                              )}
                            </button>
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

                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>复用配置：</span>
                            <DfSelect
                              value={draft.copyKeyFrom || ''}
                              onChange={(value) => {
                                if (!value) return;
                                const source = value as ModelEndpointKey;
                                updateDraft({
                                  baseUrl: modelDrafts[source].baseUrl,
                                  apiKey: '',
                                  clearApiKey: false,
                                  copyKeyFrom: source,
                                });
                              }}
                              size="xs"
                              variant="subtle"
                              className="w-44"
                              title="复用其他槽位的当前地址与密钥草稿"
                              options={[
                                { value: '', label: '选择其他槽位' },
                                ...MODEL_KEYS.filter((key) => key !== k).map((key) => ({
                                  value: key,
                                  label: `${settings.models[key].role} [${key}]`,
                                })),
                              ]}
                            />
                            {draft.copyKeyFrom && (
                              <span className="text-[11px]" style={{ color: 'var(--accent-primary)' }}>
                                保存时复用 {draft.copyKeyFrom} 的地址与密钥
                              </span>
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
                                          timeoutSeconds: String(Math.max(45, Number(draft.timeoutSeconds) || 45)),
                                          copyKeyFrom: 'logic',
                                        });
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
                              <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>超时（秒）</span>
                              <input
                                type="number"
                                min={3}
                                max={600}
                                step={1}
                                value={draft.timeoutSeconds}
                                onChange={(e) => updateDraft({ timeoutSeconds: e.target.value })}
                                onBlur={() => {
                                  const seconds = Number(draft.timeoutSeconds);
                                  updateDraft({ timeoutSeconds: String(Number.isFinite(seconds) && seconds > 0 ? Math.max(3, Math.min(600, Math.round(seconds))) : 30) });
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

                          {k === 'writer' && (
                            <div className="flex flex-col gap-1 pt-0.5">
                              <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>推理强度 (effort)</span>
                              <DfSelect
                                value={draft.effort || 'default'}
                                onChange={(value) => updateDraft({ effort: value === 'default' ? undefined : value as ReasoningEffort })}
                                size="sm"
                                className="w-full"
                                title="主笔推理强度"
                                options={[
                                  { value: 'default', label: 'default' },
                                  { value: 'low', label: 'low' },
                                  { value: 'medium', label: 'medium' },
                                  { value: 'high', label: 'high' },
                                  { value: 'max', label: 'max' },
                                ]}
                              />
                            </div>
                          )}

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
                                    { value: 'low', label: 'low' },
                                    { value: 'medium', label: 'medium' },
                                    { value: 'high', label: 'high' },
                                    { value: 'max', label: 'max' },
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
                                    { value: 'low', label: 'low' },
                                    { value: 'medium', label: 'medium' },
                                    { value: 'high', label: 'high' },
                                    { value: 'max', label: 'max' },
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
                              超时 {draft.timeoutSeconds || '30'}s · 尚未探测
                            </span>
                          )}
                          <button
                            type="button"
                            disabled={probingKey !== null || savingEngine}
                            onClick={() => void handleProbeModels(k)}
                            data-probe-btn={k}
                            className="df-btn h-7 px-2.5 text-[11px]"
                            style={
                              isDirty
                                ? {
                                    background: 'var(--accent-primary-soft)',
                                    color: 'var(--accent-primary)',
                                    borderColor: 'var(--border-strong)',
                                  }
                                : { background: 'var(--bg-page)', borderColor: 'var(--border-subtle)' }
                            }
                          >
                            {probingKey === k
                              ? '探测中…'
                              : isDirty
                                ? '保存并测连通'
                                : '测连通'}
                          </button>
                        </div>
                      </div>
                    );
                  };

                  return (
                    <div className="space-y-4">
                      <div>
                        <div className="mb-2 text-[11px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                          主力双模型（默认展开）
                        </div>
                        <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-2">
                          {(['writer', 'logic'] as const).map((k) => renderModelCard(k, false))}
                        </div>
                      </div>

                      <div className="space-y-2 border-t pt-3.5" style={{ borderColor: 'var(--border-subtle)' }}>
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="font-semibold" style={{ color: 'var(--text-secondary)' }}>
                            辅助检索与记忆模型（4 路 · 点击展开编辑）
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              const auxKeys: ModelEndpointKey[] = ['fastRewrite', 'jev', 'embedding', 'rerank'];
                              const anyClosed = auxKeys.some((k) => !expandedModels[k]);
                              setExpandedModels((prev) => ({
                                ...prev,
                                fastRewrite: anyClosed,
                                jev: anyClosed,
                                embedding: anyClosed,
                                rerank: anyClosed,
                              }));
                            }}
                            className="text-[11px] hover:underline"
                            style={{ color: 'var(--accent-primary)' }}
                          >
                            {(['fastRewrite', 'jev', 'embedding', 'rerank'] as const).some((k) => !expandedModels[k])
                              ? '全部展开'
                              : '全部折叠'}
                          </button>
                        </div>
                        <div className="space-y-2">
                          {(['fastRewrite', 'jev', 'embedding', 'rerank'] as const).map((k) =>
                            renderModelCard(k, true),
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })()}
              </section>

              {/* 2. 记忆检索、滑窗与上下文策略 */}
              <section className="df-card space-y-4 p-4 sm:p-5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="text-sm font-bold" style={{ color: 'var(--accent-primary)' }}>
                      记忆检索与上下文策略
                    </div>
                    <p className="mt-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      默认保持高信噪比黄金区间，修改并通过底部保存条确认后下一回合立即生效
                    </p>
                  </div>
                  <span
                    className="df-pill h-5 px-2 text-[10.5px] font-medium"
                    style={{
                      background: matchedRetrievalPreset ? 'var(--accent-primary-soft)' : 'var(--bg-elevated)',
                      color: matchedRetrievalPreset ? 'var(--accent-primary)' : 'var(--text-muted)',
                    }}
                  >
                    {matchedRetrievalPreset?.label ?? '自定义'}
                  </span>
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
                    <span>启用统计图谱扩散（PMI + 2步 PPR，增强跨事件弧隐性因果召回）</span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={retrievalDraft.enableAgenticEscapeHatch}
                      onChange={(e) => setRetrievalDraft({ ...retrievalDraft, enableAgenticEscapeHatch: e.target.checked })}
                    />
                    <span>启用疑难回溯逃生舱（常规回合 0ms 跳过，精确回溯漏召时 1-Shot 工具补查）</span>
                  </label>
                </div>

                {/* 低频高级参数默认折叠，校验错误时自动展开 */}
                <details
                  className="border-t pt-3"
                  style={{ borderColor: 'var(--border-subtle)' }}
                  open={retrievalValidationError ? true : undefined}
                  data-testid="advanced-retrieval-settings"
                >
                  <summary className="cursor-pointer text-[11.5px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                    高级检索参数（滑窗数值与宽漏斗阈值）
                  </summary>
                  {retrievalValidationError && (
                    <div className="mt-2 text-[11px]" style={{ color: 'var(--accent-danger)' }}>{retrievalValidationError}</div>
                  )}
                    <div className="mt-3 space-y-4 rounded-xl p-3.5" style={{ background: 'var(--bg-elevated)' }}>
                      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                        <label className="flex flex-col gap-1.5">
                          <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>滑窗下限 (Min)</span>
                          <RetrievalNumberInput
                              value={retrievalDraft.windowMinTurns}
                              onCommit={(value) => setRetrievalDraft({ ...retrievalDraft, windowMinTurns: value })}
                              min={2}
                              max={16}
                              step={1}
                            />
                        </label>
                        <label className="flex flex-col gap-1.5">
                          <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>归档步长 (Batch)</span>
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
                          <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>宽漏斗开启池阈值</span>
                          <RetrievalNumberInput
                              value={retrievalDraft.wideRerankPoolThreshold}
                              onCommit={(value) => setRetrievalDraft({ ...retrievalDraft, wideRerankPoolThreshold: value })}
                              min={40}
                              max={2000}
                              step={1}
                            />
                        </label>
                        <label className="flex flex-col gap-1.5">
                          <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>宽漏斗粗搜池 (RRF)</span>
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
                        <label className="flex flex-col gap-1.5">
                          <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Reranker 档案上限(字)</span>
                          <RetrievalNumberInput
                              value={retrievalDraft.rerankDocMaxChars}
                              onCommit={(value) => setRetrievalDraft({ ...retrievalDraft, rerankDocMaxChars: value })}
                              min={300}
                              max={3000}
                              step={100}
                            />
                        </label>
                        <label className="flex flex-col gap-1.5">
                          <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>终审单卡上限(字)</span>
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
            disabled={savingEngine}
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
