import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_GLOBAL_TEXT_RULES,
  SYSTEM_BUILTIN_CLEANUP_RULES,
} from '../shared/text-rules.js';

const BUILTIN_CLEANUP_RULE_IDS = new Set(SYSTEM_BUILTIN_CLEANUP_RULES.map((r) => r.id));

function stripBuiltinCleanupRules(rules: TextTransformRule[]): TextTransformRule[] {
  return rules
    .filter((r) => !BUILTIN_CLEANUP_RULE_IDS.has(r.id))
    .map((r) => ({ ...r, source: 'global' as const }));
}
import type {
  MemoryRerankMode,
  ProseDrillMode,
  QueryRewriteMode,
  ReasoningEffort,
  RouterProviderKind,
  TextTransformRule,
} from '../shared/types.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const PROJECT_ROOT = path.resolve(__dirname, '../..');
export const PARENT_WORKSPACE = path.resolve(PROJECT_ROOT, '..');
export const DATA_DIR = path.join(PROJECT_ROOT, 'data');
export const WORLDPACKS_DIR = path.join(DATA_DIR, 'worldpacks');
export const PRESETS_DIR = path.join(DATA_DIR, 'presets');
export const SAVES_DIR = path.join(DATA_DIR, 'saves');
export const ASSETS_DIR = path.join(DATA_DIR, 'assets');
export const TMP_DIR = path.join(DATA_DIR, 'tmp');
export const UI_STATE_PATH = path.join(DATA_DIR, 'ui-state.json');
export const ENGINE_SETTINGS_PATH = path.join(DATA_DIR, 'engine-settings.json');

export interface ExternalPaths {
  referenceDir: string;
  novelSourcesDir: string;
  stArchiveDir: string;
  stBuildDir: string;
}

export function getEnvValue(key: string): string {
  const fromProc = (process.env[key] || '').trim();
  if (fromProc) return fromProc;
  const envFile = parseDotEnv(path.join(PROJECT_ROOT, '.env'));
  return (envFile[key] || '').trim();
}

export function resolveExternalDir(envKey: string, fallback: string): string {
  const raw = getEnvValue(envKey);
  if (!raw) return fallback;
  return path.isAbsolute(raw) ? path.normalize(raw) : path.resolve(PROJECT_ROOT, raw);
}

export function getExternalPaths(): ExternalPaths {
  const referenceDir = resolveExternalDir('DF_REFERENCE_DIR', path.join(PARENT_WORKSPACE, '参考资料'));
  const novelSourcesDir = resolveExternalDir(
    'DF_NOVEL_SOURCES_DIR',
    path.join(referenceDir, '创作素材', '小说原著'),
  );
  const stArchiveDir = resolveExternalDir('DF_ST_ARCHIVE_DIR', path.join(PARENT_WORKSPACE, 'SillyTavern资源归档'));
  const stBuildDir = resolveExternalDir('DF_ST_BUILD_DIR', path.join(stArchiveDir, 'st_build'));
  return { referenceDir, novelSourcesDir, stArchiveDir, stBuildDir };
}

export type ModelEndpointKey = 'writer' | 'logic' | 'fastRewrite' | 'jev' | 'embedding' | 'rerank';

export interface PersistedModelOverride {
  baseUrl?: string;
  apiKey?: string;
  model?: string;
  timeoutMs?: number;
  effort?: ReasoningEffort;
  fastEffort?: ReasoningEffort;
  protocol?: 'openai' | 'anthropic';
  disableThinking?: boolean;
}

export interface ModelEndpointPatch extends PersistedModelOverride {
  /** 从指定通道（或默认硅基流动 embedding/rerank）服务端复制 API Key，前端永不暴露明文密钥 */
  reuseSiliconFlowKey?: boolean;
  copyKeyFrom?: ModelEndpointKey;
  clearApiKey?: boolean;
  clearEffort?: boolean;
}

interface PersistedEngineSettings {
  retrieval?: Partial<EngineRetrievalConfig>;
  logicEffort?: ReasoningEffort;
  logicFastEffort?: ReasoningEffort;
  models?: Partial<Record<ModelEndpointKey, PersistedModelOverride>>;
  globalTextRules?: TextTransformRule[];
}

export interface EngineRetrievalConfig {
  routerProvider: RouterProviderKind;
  memoryRerankMode: MemoryRerankMode;
  queryRewriteMode: QueryRewriteMode;
  smallPoolDirectJevLimit: number;
  wideRerankPoolThreshold: number;
  /** 宽漏斗四路 RRF 粗召回候选池大小（默认 80） */
  wideRerankCandidates: number;
  /** 宽漏斗 Reranker 输出交由 Jev 终审条数（默认 36，≤38 单批甜点区） */
  wideRerankTopN: number;
  /** 喂给 Reranker 的记忆档案长度上限（默认 1600 字，不再盲截 420 字） */
  rerankDocMaxChars: number;
  /** 喂给 Jev 终审的单条记忆卡片长度上限（默认 1200 字，不再盲截 360 字） */
  jevCardMaxChars: number;
  /** 核心高相关命中直出 100% 完整无损原稿的篇数上限（默认 6 篇，0 表示关闭） */
  fullProseTopK: number;
  /** 次相关记忆的原文钻取模式：丰满上下文 900 字 vs 紧凑 320 字 */
  proseDrillMode: ProseDrillMode;
  windowMinTurns: number;
  windowBatchSize: number;
  enableProseDrill: boolean;
  enableGraphPpr: boolean;
  enableAgenticEscapeHatch: boolean;
}

export interface EngineConfig {
  port: number;
  writer: {
    baseUrl: string;
    apiKey: string;
    model: string;
    timeoutMs: number;
    effort?: ReasoningEffort;
  };
  logic: {
    baseUrl: string;
    apiKey: string;
    model: string;
    timeoutMs: number;
    effort: ReasoningEffort;
    fastEffort: ReasoningEffort;
  };
  fastRewrite: {
    baseUrl: string;
    apiKey: string;
    model: string;
    timeoutMs: number;
    protocol: 'openai' | 'anthropic';
    disableThinking: boolean;
  };
  jev: {
    baseUrl: string;
    apiKey: string;
    model: string;
    timeoutMs: number;
  };
  embedding: {
    baseUrl: string;
    apiKey: string;
    model: string;
    timeoutMs: number;
  };
  rerank: {
    baseUrl: string;
    apiKey: string;
    model: string;
    timeoutMs: number;
  };
  retrieval: EngineRetrievalConfig;
}

function parseDotEnv(filePath: string): Record<string, string> {
  if (!fs.existsSync(filePath)) return {};
  const raw = fs.readFileSync(filePath, 'utf8');
  const out: Record<string, string> = {};
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
    out[key] = val;
  }
  return out;
}

let cachedConfig: EngineConfig | null = null;
let cachedGlobalTextRules: TextTransformRule[] | null = null;
let configVersion = 0;

export function getEngineConfigVersion(): number {
  return configVersion;
}

export function invalidateEngineConfigCache(): void {
  cachedConfig = null;
  cachedGlobalTextRules = null;
  configVersion += 1;
}

function readPersistedSettings(): PersistedEngineSettings {
  if (!fs.existsSync(ENGINE_SETTINGS_PATH)) return {};
  try {
    return JSON.parse(fs.readFileSync(ENGINE_SETTINGS_PATH, 'utf8')) as PersistedEngineSettings;
  } catch {
    return {};
  }
}

function writePersistedSettings(next: PersistedEngineSettings): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(ENGINE_SETTINGS_PATH, JSON.stringify(next, null, 2), 'utf8');
}

function maskSecret(key: string): string {
  if (!key) return '';
  if (key.length <= 8) return '••••';
  return `${key.slice(0, 4)}••••${key.slice(-4)}`;
}

function clampTimeout(raw: unknown, fallback: number, min = 3000, max = 600_000): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function normalizeEmbeddingUrl(raw: string): string {
  let u = raw.trim().replace(/\/v1\/+\/v1\//g, '/v1/').replace(/\/v1\/\/v1\//g, '/v1/');
  if (u.endsWith('/v1/embedding')) u = `${u}s`;
  return u;
}

export function getEngineConfig(): EngineConfig {
  if (cachedConfig) return cachedConfig;
  const envFile = parseDotEnv(path.join(PROJECT_ROOT, '.env'));
  const persisted = readPersistedSettings();
  const pm = persisted.models || {};

  const pick = (envKey: string, fallback = ''): string =>
    (process.env[envKey] || envFile[envKey] || fallback || '').trim();

  const parseEffort = (raw: string, fallback: ReasoningEffort): ReasoningEffort => {
    const v = raw.trim().toLowerCase();
    return v === 'low' || v === 'medium' || v === 'high' || v === 'max' ? v : fallback;
  };
  const parseRerankMode = (raw: string): MemoryRerankMode => {
    if (
      raw === 'tiered_auto' ||
      raw === 'rrf_jev' ||
      raw === 'direct_jev_small_pool' ||
      raw === 'hybrid_rerank_jev'
    ) {
      return raw;
    }
    return 'tiered_auto';
  };
  const parseRewriteMode = (raw: string): QueryRewriteMode => {
    if (raw === 'adaptive' || raw === 'off' || raw === 'rule_0ms' || raw === 'fast_llm') return raw;
    return 'adaptive';
  };
  const parseRouterProvider = (raw: string): RouterProviderKind => {
    if (raw === 'jev' || raw === 'llm_fast' || raw === 'local_graph_fts') return raw;
    return 'jev';
  };
  const parseProseDrillMode = (raw: string): ProseDrillMode => {
    return raw === 'compact_320' ? 'compact_320' : 'rich_900';
  };

  // 默认升级为 6→12 黄金丰满滑窗 + 四路 RRF80→Rerank36→Jev + 1600/1200 字富档 + 核心 Top-6 无损原稿直出
  const rawFullProseTopK = Number(pick('FULL_PROSE_TOP_K', '6'));
  const fullProseTopK =
    Number.isFinite(rawFullProseTopK) && rawFullProseTopK >= 0
      ? Math.min(12, Math.round(rawFullProseTopK))
      : 6;
  const baseRetrieval: EngineRetrievalConfig = {
    routerProvider: parseRouterProvider(pick('ROUTER_PROVIDER', 'jev')),
    memoryRerankMode: parseRerankMode(pick('MEMORY_RERANK_MODE', 'tiered_auto')),
    queryRewriteMode: parseRewriteMode(pick('QUERY_REWRITE_MODE', 'adaptive')),
    smallPoolDirectJevLimit: Math.min(60, Math.max(8, Number(pick('SMALL_POOL_DIRECT_JEV_LIMIT', '36')) || 36)),
    wideRerankPoolThreshold: Number(pick('WIDE_RERANK_POOL_THRESHOLD', '160')) || 160,
    wideRerankCandidates: Number(pick('WIDE_RERANK_CANDIDATES', '80')) || 80,
    wideRerankTopN: Math.min(38, Number(pick('WIDE_RERANK_TOP_N', '36')) || 36),
    rerankDocMaxChars: Number(pick('RERANK_DOC_MAX_CHARS', '1600')) || 1600,
    jevCardMaxChars: Number(pick('JEV_CARD_MAX_CHARS', '1200')) || 1200,
    fullProseTopK,
    proseDrillMode: parseProseDrillMode(pick('PROSE_DRILL_MODE', 'rich_900')),
    windowMinTurns: Math.max(2, Number(pick('WINDOW_MIN_TURNS', '6')) || 6),
    windowBatchSize: Math.max(2, Number(pick('WINDOW_BATCH_SIZE', '6')) || 6),
    enableProseDrill: pick('ENABLE_PROSE_DRILL', 'true').toLowerCase() !== 'false',
    enableGraphPpr: pick('ENABLE_GRAPH_PPR', 'true').toLowerCase() !== 'false',
    enableAgenticEscapeHatch: pick('ENABLE_AGENTIC_ESCAPE_HATCH', 'true').toLowerCase() !== 'false',
  };

  const writerBaseUrl = pm.writer?.baseUrl?.trim() || pick('WRITER_BASE_URL', 'https://maas-api.cn-huabei-1.xf-yun.com/anthropic/v1/messages');
  const writerApiKey = pm.writer?.apiKey?.trim() || pick('WRITER_API_KEY', '');
  const writerModel = pm.writer?.model?.trim() || pick('WRITER_MODEL', 'spark-x2.6');
  const writerTimeoutMs = clampTimeout(pm.writer?.timeoutMs ?? pick('WRITER_TIMEOUT_MS', '300000'), 300_000, 15_000, 600_000);
  const writerEffort = pm.writer?.effort && ['low', 'medium', 'high', 'max'].includes(pm.writer.effort)
    ? pm.writer.effort
    : undefined;

  const logicBaseUrl = pm.logic?.baseUrl?.trim() || pick('LOGIC_BASE_URL', 'https://api.stepfun.com/step_plan/v1/messages');
  const logicApiKey = pm.logic?.apiKey?.trim() || pick('LOGIC_API_KEY', '');
  const logicModel = pm.logic?.model?.trim() || pick('LOGIC_MODEL', 'step-5');
  const logicTimeoutMs = clampTimeout(pm.logic?.timeoutMs ?? pick('LOGIC_TIMEOUT_MS', '180000'), 180_000, 15_000, 600_000);
  const logicEffort = pm.logic?.effort || persisted.logicEffort || parseEffort(pick('LOGIC_EFFORT', 'max'), 'max');
  const logicFastEffort = pm.logic?.fastEffort || persisted.logicFastEffort || parseEffort(pick('LOGIC_FAST_EFFORT', 'low'), 'low');

  const embBaseUrl = normalizeEmbeddingUrl(
    pm.embedding?.baseUrl?.trim() || pick('EMBEDDING_BASE_URL', 'https://api.siliconflow.cn/v1/embeddings'),
  );
  const embApiKey = pm.embedding?.apiKey?.trim() || pick('EMBEDDING_API_KEY', '');
  const embModel = pm.embedding?.model?.trim() || pick('EMBEDDING_MODEL', 'Qwen/Qwen3-Embedding-8B');
  const embTimeoutMs = clampTimeout(pm.embedding?.timeoutMs ?? pick('EMBEDDING_TIMEOUT_MS', '30000'), 30_000, 5_000, 120_000);

  const rerankBaseUrl = pm.rerank?.baseUrl?.trim() || pick('RERANK_BASE_URL', 'https://api.siliconflow.cn/v1/rerank');
  const rerankApiKey = pm.rerank?.apiKey?.trim() || pick('RERANK_API_KEY', embApiKey);
  const rerankModel = pm.rerank?.model?.trim() || pick('RERANK_MODEL', 'Qwen/Qwen3-Reranker-8B');
  const rerankTimeoutMs = clampTimeout(pm.rerank?.timeoutMs ?? pick('RERANK_TIMEOUT_MS', '35000'), 35_000, 5_000, 120_000);

  const fastRewriteUrl = pm.fastRewrite?.baseUrl?.trim() || pick('FAST_REWRITE_BASE_URL', 'https://api.siliconflow.cn/v1/chat/completions');
  const fastRewriteModel = pm.fastRewrite?.model?.trim() || pick('FAST_REWRITE_MODEL', 'Qwen/Qwen3-14B');
  const fastRewriteKey = pm.fastRewrite?.apiKey?.trim() || pick('FAST_REWRITE_API_KEY', embApiKey || rerankApiKey || '');
  const fastRewriteProtocol: 'openai' | 'anthropic' =
    pm.fastRewrite?.protocol || (fastRewriteUrl.includes('/messages') ? 'anthropic' : 'openai');
  const fastRewriteDisableThinking =
    pm.fastRewrite?.disableThinking !== undefined
      ? Boolean(pm.fastRewrite.disableThinking)
      : pick('FAST_REWRITE_DISABLE_THINKING', '').toLowerCase() === 'true' ||
        (/Qwen3-(?:8B|14B|32B)\b/i.test(fastRewriteModel) && !/Instruct/i.test(fastRewriteModel));
  const fastRewriteTimeoutMs = clampTimeout(pm.fastRewrite?.timeoutMs ?? pick('FAST_REWRITE_TIMEOUT_MS', '25000'), 25_000, 5_000, 120_000);

  const jevBaseUrl = pm.jev?.baseUrl?.trim() || pick('JEV_BASE_URL', 'https://api.typesafe.ai/v1/systemone');
  const jevApiKey = pm.jev?.apiKey?.trim() || pick('JEV_API_KEY', '');
  const jevModel = pm.jev?.model?.trim() || pick('JEV_MODEL', 'jev-1.14.0');
  const jevTimeoutMs = clampTimeout(pm.jev?.timeoutMs ?? pick('JEV_TIMEOUT_MS', '20000'), 20_000, 3_000, 120_000);
  const persistedRetrieval = persisted.retrieval || {};

  cachedConfig = {
    port: Number(pick('PORT', '3789')) || 3789,
    writer: {
      baseUrl: writerBaseUrl,
      apiKey: writerApiKey,
      model: writerModel,
      timeoutMs: writerTimeoutMs,
      effort: writerEffort,
    },
    logic: {
      baseUrl: logicBaseUrl,
      apiKey: logicApiKey,
      model: logicModel,
      timeoutMs: logicTimeoutMs,
      effort: logicEffort,
      fastEffort: logicFastEffort,
    },
    fastRewrite: {
      baseUrl: fastRewriteUrl,
      apiKey: fastRewriteKey,
      model: fastRewriteModel,
      timeoutMs: fastRewriteTimeoutMs,
      protocol: fastRewriteProtocol,
      disableThinking: fastRewriteDisableThinking,
    },
    jev: {
      baseUrl: jevBaseUrl,
      apiKey: jevApiKey,
      model: jevModel,
      timeoutMs: jevTimeoutMs,
    },
    embedding: {
      baseUrl: embBaseUrl,
      apiKey: embApiKey,
      model: embModel,
      timeoutMs: embTimeoutMs,
    },
    rerank: {
      baseUrl: rerankBaseUrl,
      apiKey: rerankApiKey,
      model: rerankModel,
      timeoutMs: rerankTimeoutMs,
    },
    retrieval: {
      routerProvider: persistedRetrieval.routerProvider ?? baseRetrieval.routerProvider,
      memoryRerankMode: persistedRetrieval.memoryRerankMode ?? baseRetrieval.memoryRerankMode,
      queryRewriteMode: persistedRetrieval.queryRewriteMode ?? baseRetrieval.queryRewriteMode,
      smallPoolDirectJevLimit: persistedRetrieval.smallPoolDirectJevLimit ?? baseRetrieval.smallPoolDirectJevLimit,
      wideRerankPoolThreshold: persistedRetrieval.wideRerankPoolThreshold ?? baseRetrieval.wideRerankPoolThreshold,
      wideRerankCandidates: persistedRetrieval.wideRerankCandidates ?? baseRetrieval.wideRerankCandidates,
      wideRerankTopN: persistedRetrieval.wideRerankTopN ?? baseRetrieval.wideRerankTopN,
      rerankDocMaxChars: persistedRetrieval.rerankDocMaxChars ?? baseRetrieval.rerankDocMaxChars,
      jevCardMaxChars: persistedRetrieval.jevCardMaxChars ?? baseRetrieval.jevCardMaxChars,
      fullProseTopK: persistedRetrieval.fullProseTopK ?? baseRetrieval.fullProseTopK,
      proseDrillMode: persistedRetrieval.proseDrillMode ?? baseRetrieval.proseDrillMode,
      windowMinTurns: persistedRetrieval.windowMinTurns ?? baseRetrieval.windowMinTurns,
      windowBatchSize: persistedRetrieval.windowBatchSize ?? baseRetrieval.windowBatchSize,
      enableProseDrill: persistedRetrieval.enableProseDrill ?? baseRetrieval.enableProseDrill,
      enableGraphPpr: persistedRetrieval.enableGraphPpr ?? baseRetrieval.enableGraphPpr,
      enableAgenticEscapeHatch: persistedRetrieval.enableAgenticEscapeHatch ?? baseRetrieval.enableAgenticEscapeHatch,
    },
  };

  if (Array.isArray(persisted.globalTextRules)) {
    cachedGlobalTextRules = stripBuiltinCleanupRules(persisted.globalTextRules);
  }

  return cachedConfig;
}

export function getGlobalTextRules(): TextTransformRule[] {
  getEngineConfig();
  if (cachedGlobalTextRules) return structuredClone(cachedGlobalTextRules);
  return structuredClone(DEFAULT_GLOBAL_TEXT_RULES);
}

export function updateGlobalTextRules(rules: TextTransformRule[], persist = true): TextTransformRule[] {
  getEngineConfig();
  cachedGlobalTextRules = stripBuiltinCleanupRules(rules);
  if (persist) {
    const cur = readPersistedSettings();
    writePersistedSettings({ ...cur, globalTextRules: cachedGlobalTextRules });
  }
  return structuredClone(cachedGlobalTextRules);
}

export function updateRetrievalConfig(
  patch: Partial<EngineRetrievalConfig>,
  persist = false,
): EngineRetrievalConfig {
  const cfg = getEngineConfig();
  if (patch.routerProvider) cfg.retrieval.routerProvider = patch.routerProvider;
  if (patch.memoryRerankMode) cfg.retrieval.memoryRerankMode = patch.memoryRerankMode;
  if (patch.queryRewriteMode) cfg.retrieval.queryRewriteMode = patch.queryRewriteMode;
  if (typeof patch.smallPoolDirectJevLimit === 'number' && patch.smallPoolDirectJevLimit >= 8) {
    cfg.retrieval.smallPoolDirectJevLimit = Math.min(60, Math.round(patch.smallPoolDirectJevLimit));
  }
  if (typeof patch.wideRerankPoolThreshold === 'number' && patch.wideRerankPoolThreshold >= 40) {
    cfg.retrieval.wideRerankPoolThreshold = Math.min(2000, Math.round(patch.wideRerankPoolThreshold));
  }
  if (typeof patch.wideRerankCandidates === 'number' && patch.wideRerankCandidates >= 24) {
    cfg.retrieval.wideRerankCandidates = Math.min(160, Math.round(patch.wideRerankCandidates));
  }
  if (typeof patch.wideRerankTopN === 'number' && patch.wideRerankTopN >= 12) {
    cfg.retrieval.wideRerankTopN = Math.min(38, Math.round(patch.wideRerankTopN));
  }
  if (typeof patch.rerankDocMaxChars === 'number' && patch.rerankDocMaxChars >= 300) {
    cfg.retrieval.rerankDocMaxChars = Math.min(3000, Math.round(patch.rerankDocMaxChars));
  }
  if (typeof patch.jevCardMaxChars === 'number' && patch.jevCardMaxChars >= 300) {
    cfg.retrieval.jevCardMaxChars = Math.min(2400, Math.round(patch.jevCardMaxChars));
  }
  if (typeof patch.fullProseTopK === 'number' && patch.fullProseTopK >= 0) {
    cfg.retrieval.fullProseTopK = Math.min(12, Math.round(patch.fullProseTopK));
  }
  if (patch.proseDrillMode === 'rich_900' || patch.proseDrillMode === 'compact_320') {
    cfg.retrieval.proseDrillMode = patch.proseDrillMode;
  }
  if (typeof patch.windowMinTurns === 'number' && patch.windowMinTurns >= 2 && patch.windowMinTurns <= 16) {
    cfg.retrieval.windowMinTurns = Math.round(patch.windowMinTurns);
  }
  if (typeof patch.windowBatchSize === 'number' && patch.windowBatchSize >= 2 && patch.windowBatchSize <= 16) {
    cfg.retrieval.windowBatchSize = Math.round(patch.windowBatchSize);
  }
  if (typeof patch.enableProseDrill === 'boolean') {
    cfg.retrieval.enableProseDrill = patch.enableProseDrill;
  }
  if (typeof patch.enableGraphPpr === 'boolean') {
    cfg.retrieval.enableGraphPpr = patch.enableGraphPpr;
  }
  if (typeof patch.enableAgenticEscapeHatch === 'boolean') {
    cfg.retrieval.enableAgenticEscapeHatch = patch.enableAgenticEscapeHatch;
  }
  if (persist) {
    const cur = readPersistedSettings();
    writePersistedSettings({ ...cur, retrieval: { ...cfg.retrieval } });
  }
  configVersion += 1;
  return { ...cfg.retrieval };
}

export function updateEngineSettings(
  patch: {
    retrieval?: Partial<EngineRetrievalConfig>;
    logicEffort?: ReasoningEffort;
    logicFastEffort?: ReasoningEffort;
    models?: Partial<Record<ModelEndpointKey, ModelEndpointPatch>>;
    globalTextRules?: TextTransformRule[];
  },
  persist = true,
): {
  retrieval: EngineRetrievalConfig;
  logicEffort: ReasoningEffort;
  logicFastEffort: ReasoningEffort;
  globalTextRules: TextTransformRule[];
} {
  const beforeCfg = getEngineConfig();
  const curPersisted = readPersistedSettings();
  const nextModels: Partial<Record<ModelEndpointKey, PersistedModelOverride>> = structuredClone(
    curPersisted.models || {},
  );

  // 先处理全 6 路模型补丁（留空 apiKey 不覆盖；支持一键复用硅基流动/指定通道 Key）
  if (patch.models && typeof patch.models === 'object') {
    const keys: ModelEndpointKey[] = ['writer', 'logic', 'fastRewrite', 'jev', 'embedding', 'rerank'];
    const siliconFlowKey = beforeCfg.embedding.apiKey || beforeCfg.rerank.apiKey || beforeCfg.fastRewrite.apiKey || '';

    for (const k of keys) {
      const mp = patch.models[k];
      if (!mp || typeof mp !== 'object') continue;
      const existing: PersistedModelOverride = { ...(nextModels[k] || {}) };

      if (typeof mp.baseUrl === 'string' && mp.baseUrl.trim()) {
        existing.baseUrl = k === 'embedding' ? normalizeEmbeddingUrl(mp.baseUrl) : mp.baseUrl.trim();
      }
      if (typeof mp.model === 'string' && mp.model.trim()) {
        existing.model = mp.model.trim();
      }
      if (typeof mp.timeoutMs === 'number' && Number.isFinite(mp.timeoutMs) && mp.timeoutMs >= 3000) {
        existing.timeoutMs = clampTimeout(mp.timeoutMs, beforeCfg[k].timeoutMs);
      }
      if (mp.clearApiKey) {
        delete existing.apiKey;
      } else if (typeof mp.apiKey === 'string' && mp.apiKey.trim()) {
        existing.apiKey = mp.apiKey.trim();
      } else if (mp.reuseSiliconFlowKey && siliconFlowKey) {
        existing.apiKey = siliconFlowKey;
      } else if (mp.copyKeyFrom) {
        const sourcePatch = patch.models?.[mp.copyKeyFrom];
        const sameBatchKey = sourcePatch?.apiKey?.trim();
        const persistedSourceKey = nextModels[mp.copyKeyFrom]?.apiKey;
        const previousSourceKey = beforeCfg[mp.copyKeyFrom]?.apiKey;
        const resolvedSourceKey = sameBatchKey ||
          (sourcePatch?.clearApiKey ? undefined : persistedSourceKey || previousSourceKey);
        if (resolvedSourceKey) existing.apiKey = resolvedSourceKey;
      }

      if (k === 'writer') {
        if (mp.clearEffort) delete existing.effort;
        else if (mp.effort && ['low', 'medium', 'high', 'max'].includes(mp.effort)) existing.effort = mp.effort;
      }
      if (k === 'logic') {
        if (mp.effort && ['low', 'medium', 'high', 'max'].includes(mp.effort)) existing.effort = mp.effort;
        if (mp.fastEffort && ['low', 'medium', 'high', 'max'].includes(mp.fastEffort)) existing.fastEffort = mp.fastEffort;
      }
      if (k === 'fastRewrite') {
        if (mp.protocol === 'openai' || mp.protocol === 'anthropic') {
          existing.protocol = mp.protocol;
        } else if (existing.baseUrl) {
          existing.protocol = existing.baseUrl.includes('/messages') ? 'anthropic' : 'openai';
        }
        if (typeof mp.disableThinking === 'boolean') {
          existing.disableThinking = mp.disableThinking;
        }
      }

      nextModels[k] = existing;
    }
  }

  if (patch.retrieval) updateRetrievalConfig(patch.retrieval, false);
  const cfg = getEngineConfig();

  if (patch.logicEffort && ['low', 'medium', 'high', 'max'].includes(patch.logicEffort)) {
    cfg.logic.effort = patch.logicEffort;
    nextModels.logic = { ...(nextModels.logic || {}), effort: patch.logicEffort };
  }
  if (patch.logicFastEffort && ['low', 'medium', 'high', 'max'].includes(patch.logicFastEffort)) {
    cfg.logic.fastEffort = patch.logicFastEffort;
    nextModels.logic = { ...(nextModels.logic || {}), fastEffort: patch.logicFastEffort };
  }
  if (Array.isArray(patch.globalTextRules)) {
    cachedGlobalTextRules = stripBuiltinCleanupRules(patch.globalTextRules);
  }

  if (persist) {
    writePersistedSettings({
      ...curPersisted,
      retrieval: { ...cfg.retrieval },
      logicEffort: nextModels.logic?.effort || cfg.logic.effort,
      logicFastEffort: nextModels.logic?.fastEffort || cfg.logic.fastEffort,
      models: nextModels,
      ...(cachedGlobalTextRules ? { globalTextRules: cachedGlobalTextRules } : {}),
    });
    // 立即热刷新配置缓存并递增版本号（自动复位所有短时熔断器，无需重启服务端）
    invalidateEngineConfigCache();
    const reloaded = getEngineConfig();

    return {
      retrieval: { ...reloaded.retrieval },
      logicEffort: reloaded.logic.effort,
      logicFastEffort: reloaded.logic.fastEffort,
      globalTextRules: getGlobalTextRules(),
    };
  }

  configVersion += 1;
  return {
    retrieval: { ...cfg.retrieval },
    logicEffort: cfg.logic.effort,
    logicFastEffort: cfg.logic.fastEffort,
    globalTextRules: getGlobalTextRules(),
  };
}

export function getMaskedModelsSummary() {
  const cfg = getEngineConfig();
  return {
    writer: {
      role: '主笔流式模型（Pass 2）',
      model: cfg.writer.model,
      baseUrl: cfg.writer.baseUrl,
      timeoutMs: cfg.writer.timeoutMs,
      ...(cfg.writer.effort ? { effort: cfg.writer.effort } : {}),
      configured: Boolean(cfg.writer.apiKey),
      maskedKey: maskSecret(cfg.writer.apiKey),
    },
    logic: {
      role: '深谋导演 / 场记与终审（Pass 1/3）',
      model: cfg.logic.model,
      baseUrl: cfg.logic.baseUrl,
      timeoutMs: cfg.logic.timeoutMs,
      effort: cfg.logic.effort,
      fastEffort: cfg.logic.fastEffort,
      configured: Boolean(cfg.logic.apiKey),
      maskedKey: maskSecret(cfg.logic.apiKey),
    },
    fastRewrite: {
      role: '查询改写模型（Pass 0 自适应）',
      model: cfg.fastRewrite.model,
      baseUrl: cfg.fastRewrite.baseUrl,
      timeoutMs: cfg.fastRewrite.timeoutMs,
      protocol: cfg.fastRewrite.protocol,
      disableThinking: cfg.fastRewrite.disableThinking,
      configured: Boolean(cfg.fastRewrite.apiKey),
      maskedKey: maskSecret(cfg.fastRewrite.apiKey),
    },
    jev: {
      role: '语义路由、记忆终审与事后质检（Jev）',
      model: cfg.jev.model,
      baseUrl: cfg.jev.baseUrl,
      timeoutMs: cfg.jev.timeoutMs,
      configured: Boolean(cfg.jev.apiKey),
      maskedKey: maskSecret(cfg.jev.apiKey),
    },
    embedding: {
      role: '长程记忆向量嵌入（Pass 0/3）',
      model: cfg.embedding.model,
      baseUrl: cfg.embedding.baseUrl,
      timeoutMs: cfg.embedding.timeoutMs,
      configured: Boolean(cfg.embedding.apiKey),
      maskedKey: maskSecret(cfg.embedding.apiKey),
    },
    rerank: {
      role: '宽漏斗交叉重排模型（Reranker）',
      model: cfg.rerank.model,
      baseUrl: cfg.rerank.baseUrl,
      timeoutMs: cfg.rerank.timeoutMs,
      configured: Boolean(cfg.rerank.apiKey),
      maskedKey: maskSecret(cfg.rerank.apiKey),
    },
  };
}

export interface ModelProbeResult {
  key: ModelEndpointKey;
  model: string;
  ok: boolean;
  latencyMs: number;
  httpStatus?: number;
  message: string;
}

export async function probeModelConnectivity(
  target: 'all' | ModelEndpointKey = 'all',
): Promise<ModelProbeResult[]> {
  const cfg = getEngineConfig();
  const targets: ModelEndpointKey[] =
    target === 'all' ? ['writer', 'logic', 'fastRewrite', 'jev', 'embedding', 'rerank'] : [target];

  const probeOne = async (key: ModelEndpointKey): Promise<ModelProbeResult> => {
    const started = Date.now();
    try {
      if (key === 'fastRewrite') {
        const ep = cfg.fastRewrite;
        if (!ep.apiKey) {
          return { key, model: ep.model, ok: false, latencyMs: 0, message: '未配置 API Key' };
        }
        const isAnthropic = ep.protocol === 'anthropic';
        const res = await fetch(ep.baseUrl, {
          method: 'POST',
          headers: isAnthropic
            ? {
                'content-type': 'application/json',
                'x-api-key': ep.apiKey,
                'anthropic-version': '2023-06-01',
                connection: 'close',
              }
            : {
                'content-type': 'application/json',
                authorization: `Bearer ${ep.apiKey}`,
              },
          body: JSON.stringify(
            isAnthropic
              ? { model: ep.model, max_tokens: 16, messages: [{ role: 'user', content: 'Reply OK' }] }
              : {
                  model: ep.model,
                  max_tokens: 16,
                  temperature: 0.1,
                  messages: [{ role: 'user', content: 'Reply OK' }],
                  ...(ep.disableThinking ? { enable_thinking: false } : {}),
                },
          ),
          signal: AbortSignal.timeout(Math.min(30_000, Math.max(12_000, ep.timeoutMs))),
        });
        const latencyMs = Date.now() - started;
        if (!res.ok) {
          const txt = await res.text().catch(() => '');
          return {
            key,
            model: ep.model,
            ok: false,
            latencyMs,
            httpStatus: res.status,
            message: `HTTP ${res.status}: ${txt.slice(0, 120)}`,
          };
        }
        return { key, model: ep.model, ok: true, latencyMs, httpStatus: res.status, message: '查询改写正常' };
      }
      if (key === 'writer' || key === 'logic') {
        const ep = cfg[key];
        if (!ep.apiKey) {
          return { key, model: ep.model, ok: false, latencyMs: 0, message: '未配置 API Key' };
        }
        const res = await fetch(ep.baseUrl, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-api-key': ep.apiKey,
            'anthropic-version': '2023-06-01',
            connection: 'close',
          },
          body: JSON.stringify({
            model: ep.model,
            max_tokens: 16,
            messages: [{ role: 'user', content: 'Reply OK' }],
          }),
          signal: AbortSignal.timeout(Math.min(30_000, Math.max(15_000, ep.timeoutMs))),
        });
        const latencyMs = Date.now() - started;
        if (!res.ok) {
          const txt = await res.text().catch(() => '');
          return {
            key,
            model: ep.model,
            ok: false,
            latencyMs,
            httpStatus: res.status,
            message: `HTTP ${res.status}: ${txt.slice(0, 120)}`,
          };
        }
        return { key, model: ep.model, ok: true, latencyMs, httpStatus: res.status, message: '连通正常' };
      }

      if (key === 'jev') {
        const ep = cfg.jev;
        if (!ep.apiKey) {
          return { key, model: ep.model, ok: false, latencyMs: 0, message: '未配置 API Key' };
        }
        const res = await fetch(ep.baseUrl, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${ep.apiKey}`,
            connection: 'close',
          },
          body: JSON.stringify({
            model: ep.model,
            state: '玩家测试连通性。',
            questions: {
              ping: { type: 'noul', instructions: '是否在测试连通性？' },
            },
          }),
          signal: AbortSignal.timeout(Math.min(30_000, Math.max(10_000, ep.timeoutMs))),
        });
        const latencyMs = Date.now() - started;
        if (!res.ok) {
          const txt = await res.text().catch(() => '');
          return {
            key,
            model: ep.model,
            ok: false,
            latencyMs,
            httpStatus: res.status,
            message: `HTTP ${res.status}: ${txt.slice(0, 120)}`,
          };
        }
        return { key, model: ep.model, ok: true, latencyMs, httpStatus: res.status, message: '分类路由正常' };
      }

      if (key === 'embedding') {
        const ep = cfg.embedding;
        if (!ep.apiKey) {
          return { key, model: ep.model, ok: false, latencyMs: 0, message: '未配置 API Key' };
        }
        const res = await fetch(ep.baseUrl, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${ep.apiKey}`,
          },
          body: JSON.stringify({ model: ep.model, input: ['ping'] }),
          signal: AbortSignal.timeout(Math.min(30_000, Math.max(12_000, ep.timeoutMs))),
        });
        const latencyMs = Date.now() - started;
        if (!res.ok) {
          const txt = await res.text().catch(() => '');
          return {
            key,
            model: ep.model,
            ok: false,
            latencyMs,
            httpStatus: res.status,
            message: `HTTP ${res.status}: ${txt.slice(0, 120)}`,
          };
        }
        return { key, model: ep.model, ok: true, latencyMs, httpStatus: res.status, message: '向量嵌入正常' };
      }

      const ep = cfg.rerank;
      if (!ep.apiKey) {
        return { key, model: ep.model, ok: false, latencyMs: 0, message: '未配置 API Key' };
      }
      const res = await fetch(ep.baseUrl, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${ep.apiKey}`,
        },
        body: JSON.stringify({ model: ep.model, query: 'ping', documents: ['pong'], top_n: 1 }),
        signal: AbortSignal.timeout(Math.min(35_000, Math.max(12_000, ep.timeoutMs))),
      });
      const latencyMs = Date.now() - started;
      if (!res.ok) {
        const txt = await res.text().catch(() => '');
        return {
          key,
          model: ep.model,
          ok: false,
          latencyMs,
          httpStatus: res.status,
          message: `HTTP ${res.status}: ${txt.slice(0, 120)}`,
        };
      }
      return { key, model: ep.model, ok: true, latencyMs, httpStatus: res.status, message: '重排服务正常' };
    } catch (err) {
      return {
        key,
        model: cfg[key].model,
        ok: false,
        latencyMs: Date.now() - started,
        message: err instanceof Error ? err.message : String(err),
      };
    }
  };

  return Promise.all(targets.map((t) => probeOne(t)));
}
