import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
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
import {
  TEXT_LLM_PROTOCOLS,
  type MemoryRerankMode,
  type ProseDrillMode,
  type QueryRewriteMode,
  type ReasoningEffort,
  type RouterProviderKind,
  type TextLlmProtocol,
  type TextTransformRule,
} from '../shared/types.js';
import {
  normalizeTextLlmProtocol,
  probeTextLlmEndpoint,
  type TextLlmProbeCheck,
} from './llm/text-llm.js';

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
export const PERSONAS_PATH = path.join(DATA_DIR, 'personas.json');
export const PLUGINS_DIR = path.join(PROJECT_ROOT, 'plugins');
export const PLUGIN_DATA_DIR = path.join(DATA_DIR, 'plugins');
export const PLUGINS_REGISTRY_PATH = path.join(PLUGIN_DATA_DIR, '_registry.json');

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
  clearApiKey?: boolean;
  model?: string;
  timeoutMs?: number;
  effort?: ReasoningEffort;
  fastEffort?: ReasoningEffort;
  protocol?: TextLlmProtocol;
  disableThinking?: boolean;
  contextWindowTokens?: number;
  clearContextWindowTokens?: boolean;
}

export interface ModelEndpointPatch extends PersistedModelOverride {
  /** 从指定通道（或默认硅基流动 embedding/rerank）服务端复制 API Key，前端永不暴露明文密钥 */
  reuseSiliconFlowKey?: boolean;
  copyKeyFrom?: ModelEndpointKey;
  clearEffort?: boolean;
  clearContextWindowTokens?: boolean;
}

function validateContextWindowTokens(value: unknown, source: string): number {
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < 4096 ||
    value > 10_000_000
  ) {
    throw new SettingsValidationError(
      `${source} 必须是 4096–10,000,000 之间的整数（tokens）`,
      'INVALID_CONTEXT_WINDOW_TOKENS',
    );
  }
  return value;
}

function parseEnvContextWindowTokens(raw: string): number | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  try {
    if (!/^\d+$/.test(trimmed)) {
      throw new SettingsValidationError(
        'WRITER_CONTEXT_WINDOW_TOKENS 必须是 4096–10,000,000 之间的整数（tokens）',
        'INVALID_CONTEXT_WINDOW_TOKENS',
      );
    }
    return validateContextWindowTokens(Number(trimmed), 'WRITER_CONTEXT_WINDOW_TOKENS');
  } catch (error) {
    // 环境变量手误不得锁死 health/settings/PATCH；仅安全忽略该环境项，PATCH 与持久化仍严格校验
    const message = error instanceof Error ? error.message : String(error);
    console.warn(`[config] 忽略非法环境变量 WRITER_CONTEXT_WINDOW_TOKENS：${message}`);
    return undefined;
  }
}

interface PersistedEngineSettings {
  retrieval?: Partial<EngineRetrievalConfig>;
  logicEffort?: ReasoningEffort;
  logicFastEffort?: ReasoningEffort;
  models?: Partial<Record<ModelEndpointKey, PersistedModelOverride>>;
  globalTextRules?: TextTransformRule[];
  defaultGeneralPresetId?: string;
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

export const RETRIEVAL_PATCH_SCHEMA = z
  .object({
    routerProvider: z.enum(['jev', 'llm_fast', 'local_graph_fts']).optional(),
    memoryRerankMode: z
      .enum(['tiered_auto', 'rrf_jev', 'direct_jev_small_pool', 'hybrid_rerank_jev'])
      .optional(),
    queryRewriteMode: z.enum(['adaptive', 'off', 'rule_0ms', 'fast_llm']).optional(),
    smallPoolDirectJevLimit: z.number().int().min(8).max(60).optional(),
    wideRerankPoolThreshold: z.number().int().min(40).max(2000).optional(),
    wideRerankCandidates: z.number().int().min(24).max(160).optional(),
    wideRerankTopN: z.number().int().min(12).max(38).optional(),
    rerankDocMaxChars: z.number().int().min(300).max(3000).optional(),
    jevCardMaxChars: z.number().int().min(300).max(2400).optional(),
    fullProseTopK: z.number().int().min(0).max(12).optional(),
    proseDrillMode: z.enum(['rich_900', 'compact_320']).optional(),
    windowMinTurns: z.number().int().min(2).max(16).optional(),
    windowBatchSize: z.number().int().min(2).max(16).optional(),
    enableProseDrill: z.boolean().optional(),
    enableGraphPpr: z.boolean().optional(),
    enableAgenticEscapeHatch: z.boolean().optional(),
  })
  .strict();

function pickNormalizedInt(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.round(value)));
}

function pickEnabledEnum<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
}

export function normalizePersistedRetrieval(
  raw: unknown,
  baseRetrieval: EngineRetrievalConfig,
): EngineRetrievalConfig {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ...baseRetrieval };
  const rec = raw as Record<string, unknown>;
  return {
    routerProvider: pickEnabledEnum(
      rec.routerProvider,
      ['jev', 'llm_fast', 'local_graph_fts'] as const,
      baseRetrieval.routerProvider,
    ),
    memoryRerankMode: pickEnabledEnum(
      rec.memoryRerankMode,
      ['tiered_auto', 'rrf_jev', 'direct_jev_small_pool', 'hybrid_rerank_jev'] as const,
      baseRetrieval.memoryRerankMode,
    ),
    queryRewriteMode: pickEnabledEnum(
      rec.queryRewriteMode,
      ['adaptive', 'off', 'rule_0ms', 'fast_llm'] as const,
      baseRetrieval.queryRewriteMode,
    ),
    smallPoolDirectJevLimit: pickNormalizedInt(
      rec.smallPoolDirectJevLimit,
      8,
      60,
      baseRetrieval.smallPoolDirectJevLimit,
    ),
    wideRerankPoolThreshold: pickNormalizedInt(
      rec.wideRerankPoolThreshold,
      40,
      2000,
      baseRetrieval.wideRerankPoolThreshold,
    ),
    wideRerankCandidates: pickNormalizedInt(
      rec.wideRerankCandidates,
      24,
      160,
      baseRetrieval.wideRerankCandidates,
    ),
    wideRerankTopN: pickNormalizedInt(rec.wideRerankTopN, 12, 38, baseRetrieval.wideRerankTopN),
    rerankDocMaxChars: pickNormalizedInt(
      rec.rerankDocMaxChars,
      300,
      3000,
      baseRetrieval.rerankDocMaxChars,
    ),
    jevCardMaxChars: pickNormalizedInt(rec.jevCardMaxChars, 300, 2400, baseRetrieval.jevCardMaxChars),
    fullProseTopK: pickNormalizedInt(rec.fullProseTopK, 0, 12, baseRetrieval.fullProseTopK),
    proseDrillMode: pickEnabledEnum(
      rec.proseDrillMode,
      ['rich_900', 'compact_320'] as const,
      baseRetrieval.proseDrillMode,
    ),
    windowMinTurns: pickNormalizedInt(rec.windowMinTurns, 2, 16, baseRetrieval.windowMinTurns),
    windowBatchSize: pickNormalizedInt(rec.windowBatchSize, 2, 16, baseRetrieval.windowBatchSize),
    enableProseDrill:
      typeof rec.enableProseDrill === 'boolean'
        ? rec.enableProseDrill
        : baseRetrieval.enableProseDrill,
    enableGraphPpr:
      typeof rec.enableGraphPpr === 'boolean' ? rec.enableGraphPpr : baseRetrieval.enableGraphPpr,
    enableAgenticEscapeHatch:
      typeof rec.enableAgenticEscapeHatch === 'boolean'
        ? rec.enableAgenticEscapeHatch
        : baseRetrieval.enableAgenticEscapeHatch,
  };
}

export interface EngineConfig {
  port: number;
  writer: {
    baseUrl: string;
    apiKey: string;
    model: string;
    timeoutMs: number;
    protocol: TextLlmProtocol;
    effort?: ReasoningEffort;
    contextWindowTokens?: number;
  };
  logic: {
    baseUrl: string;
    apiKey: string;
    model: string;
    timeoutMs: number;
    protocol: TextLlmProtocol;
    effort: ReasoningEffort;
    fastEffort: ReasoningEffort;
  };
  fastRewrite: {
    baseUrl: string;
    apiKey: string;
    model: string;
    timeoutMs: number;
    protocol: TextLlmProtocol;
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
let cachedDefaultGeneralPresetId: string | undefined;
let configVersion = 0;

export function getEngineConfigVersion(): number {
  return configVersion;
}

export function invalidateEngineConfigCache(): void {
  cachedConfig = null;
  cachedGlobalTextRules = null;
  cachedDefaultGeneralPresetId = undefined;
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

const MODEL_TIMEOUT_BOUNDS: Record<ModelEndpointKey, { min: number; max: number; label: string }> = {
  writer: { min: 15_000, max: 600_000, label: '主笔通道' },
  logic: { min: 15_000, max: 600_000, label: '逻辑通道' },
  fastRewrite: { min: 5_000, max: 120_000, label: '快改写通道' },
  embedding: { min: 5_000, max: 120_000, label: '向量通道' },
  rerank: { min: 5_000, max: 120_000, label: '重排通道' },
  jev: { min: 3_000, max: 120_000, label: 'Jev 通道' },
};

function validateModelTimeoutMs(key: ModelEndpointKey, raw: unknown): number {
  const bounds = MODEL_TIMEOUT_BOUNDS[key];
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    throw new SettingsValidationError(
      `${bounds.label}超时时间必须为 ${bounds.min / 1000}–${bounds.max / 1000} 秒之间的有限数字`,
      'INVALID_TIMEOUT_MS',
    );
  }
  if (raw < bounds.min || raw > bounds.max) {
    throw new SettingsValidationError(
      `${bounds.label}超时时间必须在 ${bounds.min / 1000}–${bounds.max / 1000} 秒之间，收到 ${raw} ms`,
      'INVALID_TIMEOUT_MS',
    );
  }
  return Math.round(raw);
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
  const pickPersistedOrEnvKey = (
    override: PersistedModelOverride | undefined,
    envKey: string,
    fallback = '',
  ): string => {
    if (override?.clearApiKey) return '';
    return override?.apiKey?.trim() || pick(envKey, fallback);
  };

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
  const writerApiKey = pickPersistedOrEnvKey(pm.writer, 'WRITER_API_KEY', '');
  const writerModel = pm.writer?.model?.trim() || pick('WRITER_MODEL', 'spark-x2.6');
  const writerTimeoutMs = clampTimeout(
    pm.writer?.timeoutMs ?? pick('WRITER_TIMEOUT_MS', '300000'),
    300_000,
    MODEL_TIMEOUT_BOUNDS.writer.min,
    MODEL_TIMEOUT_BOUNDS.writer.max,
  );
  const writerProtocol = normalizeTextLlmProtocol(
    pm.writer?.protocol ?? pick('WRITER_PROTOCOL', ''),
    'anthropic_messages',
  );
  const writerEffort = pm.writer?.effort && ['low', 'medium', 'high', 'max'].includes(pm.writer.effort)
    ? pm.writer.effort
    : undefined;
  const writerContextWindowTokens = pm.writer?.clearContextWindowTokens
    ? undefined
    : pm.writer?.contextWindowTokens !== undefined
      ? validateContextWindowTokens(pm.writer.contextWindowTokens, 'models.writer.contextWindowTokens')
      : parseEnvContextWindowTokens(pick('WRITER_CONTEXT_WINDOW_TOKENS', ''));

  const logicBaseUrl = pm.logic?.baseUrl?.trim() || pick('LOGIC_BASE_URL', 'https://api.stepfun.com/step_plan/v1/messages');
  const logicApiKey = pickPersistedOrEnvKey(pm.logic, 'LOGIC_API_KEY', '');
  const logicModel = pm.logic?.model?.trim() || pick('LOGIC_MODEL', 'step-5');
  const logicTimeoutMs = clampTimeout(
    pm.logic?.timeoutMs ?? pick('LOGIC_TIMEOUT_MS', '180000'),
    180_000,
    MODEL_TIMEOUT_BOUNDS.logic.min,
    MODEL_TIMEOUT_BOUNDS.logic.max,
  );
  const logicProtocol = normalizeTextLlmProtocol(
    pm.logic?.protocol ?? pick('LOGIC_PROTOCOL', ''),
    'anthropic_messages',
  );
  const logicEffort = pm.logic?.effort || persisted.logicEffort || parseEffort(pick('LOGIC_EFFORT', 'max'), 'max');
  const logicFastEffort = pm.logic?.fastEffort || persisted.logicFastEffort || parseEffort(pick('LOGIC_FAST_EFFORT', 'low'), 'low');

  const embBaseUrl = normalizeEmbeddingUrl(
    pm.embedding?.baseUrl?.trim() || pick('EMBEDDING_BASE_URL', 'https://api.siliconflow.cn/v1/embeddings'),
  );
  const embApiKey = pickPersistedOrEnvKey(pm.embedding, 'EMBEDDING_API_KEY', '');
  const embModel = pm.embedding?.model?.trim() || pick('EMBEDDING_MODEL', 'Qwen/Qwen3-Embedding-8B');
  const embTimeoutMs = clampTimeout(
    pm.embedding?.timeoutMs ?? pick('EMBEDDING_TIMEOUT_MS', '30000'),
    30_000,
    MODEL_TIMEOUT_BOUNDS.embedding.min,
    MODEL_TIMEOUT_BOUNDS.embedding.max,
  );

  const rerankBaseUrl = pm.rerank?.baseUrl?.trim() || pick('RERANK_BASE_URL', 'https://api.siliconflow.cn/v1/rerank');
  const rerankApiKey = pickPersistedOrEnvKey(pm.rerank, 'RERANK_API_KEY', embApiKey);
  const rerankModel = pm.rerank?.model?.trim() || pick('RERANK_MODEL', 'Qwen/Qwen3-Reranker-8B');
  const rerankTimeoutMs = clampTimeout(
    pm.rerank?.timeoutMs ?? pick('RERANK_TIMEOUT_MS', '35000'),
    35_000,
    MODEL_TIMEOUT_BOUNDS.rerank.min,
    MODEL_TIMEOUT_BOUNDS.rerank.max,
  );

  const fastRewriteUrl = pm.fastRewrite?.baseUrl?.trim() || pick('FAST_REWRITE_BASE_URL', 'https://api.siliconflow.cn/v1/chat/completions');
  const fastRewriteModel = pm.fastRewrite?.model?.trim() || pick('FAST_REWRITE_MODEL', 'Qwen/Qwen3-14B');
  const fastRewriteKey = pickPersistedOrEnvKey(pm.fastRewrite, 'FAST_REWRITE_API_KEY', embApiKey || rerankApiKey || '');
  const fastRewriteProtocol: TextLlmProtocol = normalizeTextLlmProtocol(
    pm.fastRewrite?.protocol,
    fastRewriteUrl.includes('/messages')
      ? 'anthropic_messages'
      : fastRewriteUrl.includes('/responses')
        ? 'openai_responses'
        : 'openai_chat',
  );
  const fastRewriteDisableThinking =
    pm.fastRewrite?.disableThinking !== undefined
      ? Boolean(pm.fastRewrite.disableThinking)
      : pick('FAST_REWRITE_DISABLE_THINKING', '').toLowerCase() === 'true' ||
        (/Qwen3-(?:8B|14B|32B)\b/i.test(fastRewriteModel) && !/Instruct/i.test(fastRewriteModel));
  const fastRewriteTimeoutMs = clampTimeout(
    pm.fastRewrite?.timeoutMs ?? pick('FAST_REWRITE_TIMEOUT_MS', '25000'),
    25_000,
    MODEL_TIMEOUT_BOUNDS.fastRewrite.min,
    MODEL_TIMEOUT_BOUNDS.fastRewrite.max,
  );

  const jevBaseUrl = pm.jev?.baseUrl?.trim() || pick('JEV_BASE_URL', 'https://api.typesafe.ai/v1/systemone');
  const jevApiKey = pickPersistedOrEnvKey(pm.jev, 'JEV_API_KEY', '');
  const jevModel = pm.jev?.model?.trim() || pick('JEV_MODEL', 'jev-1.14.0');
  const jevTimeoutMs = clampTimeout(
    pm.jev?.timeoutMs ?? pick('JEV_TIMEOUT_MS', '20000'),
    20_000,
    MODEL_TIMEOUT_BOUNDS.jev.min,
    MODEL_TIMEOUT_BOUNDS.jev.max,
  );
  const persistedRetrieval = persisted.retrieval || {};

  cachedConfig = {
    port: Number(pick('PORT', '3789')) || 3789,
    writer: {
      baseUrl: writerBaseUrl,
      apiKey: writerApiKey,
      model: writerModel,
      timeoutMs: writerTimeoutMs,
      protocol: writerProtocol,
      effort: writerEffort,
      ...(writerContextWindowTokens !== undefined ? { contextWindowTokens: writerContextWindowTokens } : {}),
    },
    logic: {
      baseUrl: logicBaseUrl,
      apiKey: logicApiKey,
      model: logicModel,
      timeoutMs: logicTimeoutMs,
      protocol: logicProtocol,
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
    retrieval: normalizePersistedRetrieval(persistedRetrieval, baseRetrieval),
  };

  if (Array.isArray(persisted.globalTextRules)) {
    cachedGlobalTextRules = stripBuiltinCleanupRules(persisted.globalTextRules);
  }
  cachedDefaultGeneralPresetId =
    typeof persisted.defaultGeneralPresetId === 'string' && persisted.defaultGeneralPresetId.trim()
      ? persisted.defaultGeneralPresetId.trim()
      : undefined;

  return cachedConfig;
}

export function getPersistedDefaultGeneralPresetId(): string | undefined {
  getEngineConfig();
  return cachedDefaultGeneralPresetId;
}

export function updateDefaultGeneralPresetId(
  presetId: string | undefined,
  persist = true,
): string | undefined {
  getEngineConfig();
  const clean = presetId?.trim() || undefined;
  cachedDefaultGeneralPresetId = clean;
  if (persist) {
    const cur = readPersistedSettings();
    const next: PersistedEngineSettings = { ...cur };
    if (clean) next.defaultGeneralPresetId = clean;
    else delete next.defaultGeneralPresetId;
    writePersistedSettings(next);
  }
  return cachedDefaultGeneralPresetId;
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
  const parsed = RETRIEVAL_PATCH_SCHEMA.safeParse(patch);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw new SettingsValidationError(
      first ? `${first.path.join('.') || 'retrieval'}：${first.message}` : '检索配置格式不正确',
      'INVALID_RETRIEVAL_CONFIG',
    );
  }
  const clean = parsed.data;
  const cfg = getEngineConfig();
  if (clean.routerProvider !== undefined) cfg.retrieval.routerProvider = clean.routerProvider;
  if (clean.memoryRerankMode !== undefined) cfg.retrieval.memoryRerankMode = clean.memoryRerankMode;
  if (clean.queryRewriteMode !== undefined) cfg.retrieval.queryRewriteMode = clean.queryRewriteMode;
  if (clean.smallPoolDirectJevLimit !== undefined) {
    cfg.retrieval.smallPoolDirectJevLimit = clean.smallPoolDirectJevLimit;
  }
  if (clean.wideRerankPoolThreshold !== undefined) {
    cfg.retrieval.wideRerankPoolThreshold = clean.wideRerankPoolThreshold;
  }
  if (clean.wideRerankCandidates !== undefined) {
    cfg.retrieval.wideRerankCandidates = clean.wideRerankCandidates;
  }
  if (clean.wideRerankTopN !== undefined) cfg.retrieval.wideRerankTopN = clean.wideRerankTopN;
  if (clean.rerankDocMaxChars !== undefined) {
    cfg.retrieval.rerankDocMaxChars = clean.rerankDocMaxChars;
  }
  if (clean.jevCardMaxChars !== undefined) cfg.retrieval.jevCardMaxChars = clean.jevCardMaxChars;
  if (clean.fullProseTopK !== undefined) cfg.retrieval.fullProseTopK = clean.fullProseTopK;
  if (clean.proseDrillMode !== undefined) cfg.retrieval.proseDrillMode = clean.proseDrillMode;
  if (clean.windowMinTurns !== undefined) cfg.retrieval.windowMinTurns = clean.windowMinTurns;
  if (clean.windowBatchSize !== undefined) cfg.retrieval.windowBatchSize = clean.windowBatchSize;
  if (clean.enableProseDrill !== undefined) cfg.retrieval.enableProseDrill = clean.enableProseDrill;
  if (clean.enableGraphPpr !== undefined) cfg.retrieval.enableGraphPpr = clean.enableGraphPpr;
  if (clean.enableAgenticEscapeHatch !== undefined) {
    cfg.retrieval.enableAgenticEscapeHatch = clean.enableAgenticEscapeHatch;
  }
  if (persist) {
    const cur = readPersistedSettings();
    writePersistedSettings({ ...cur, retrieval: { ...cfg.retrieval } });
  }
  configVersion += 1;
  return { ...cfg.retrieval };
}

export class SettingsValidationError extends Error {
  constructor(
    message: string,
    public readonly code = 'INVALID_SETTINGS',
  ) {
    super(message);
    this.name = 'SettingsValidationError';
  }
}

function resolveCopyKeySource(params: {
  targetKey: ModelEndpointKey;
  sourceKey: ModelEndpointKey;
  targetPatch: ModelEndpointPatch;
  modelsPatch?: Partial<Record<ModelEndpointKey, ModelEndpointPatch>>;
  persistedModels?: Partial<Record<ModelEndpointKey, PersistedModelOverride>>;
  baseCfg: EngineConfig;
}): {
  apiKey: string;
  baseUrl?: string;
  protocol?: TextLlmProtocol;
} {
  const { targetKey, sourceKey, targetPatch, modelsPatch, persistedModels, baseCfg } = params;
  if (sourceKey === targetKey) {
    throw new SettingsValidationError(`模型槽位 [${targetKey}] 不可复用自身`, 'COPY_KEY_SELF');
  }
  const sourcePatch = modelsPatch?.[sourceKey];
  const sameBatchKey = sourcePatch?.apiKey?.trim();
  const persistedSourceKey = persistedModels?.[sourceKey]?.apiKey?.trim();
  const previousSourceKey = baseCfg[sourceKey]?.apiKey?.trim();
  const sourceExplicitlyCleared = Boolean(
    sourcePatch?.clearApiKey || (!sameBatchKey && persistedModels?.[sourceKey]?.clearApiKey),
  );
  const resolvedSourceKey =
    sameBatchKey ||
    (sourceExplicitlyCleared ? '' : persistedSourceKey || previousSourceKey || '');
  if (!resolvedSourceKey) {
    throw new SettingsValidationError(
      `无法复用模型槽位 [${sourceKey}]：来源槽位未配置 API Key，已中止切换以防误发旧凭据`,
      'COPY_KEY_SOURCE_EMPTY',
    );
  }
  const baseUrl = targetPatch.baseUrl?.trim()
    ? undefined
    : sourcePatch?.baseUrl?.trim() || baseCfg[sourceKey]?.baseUrl;
  const isTextEndpoint = (key: ModelEndpointKey): key is 'writer' | 'logic' | 'fastRewrite' =>
    key === 'writer' || key === 'logic' || key === 'fastRewrite';
  const rawProto =
    isTextEndpoint(targetKey) && isTextEndpoint(sourceKey) && !targetPatch.protocol
      ? sourcePatch?.protocol || baseCfg[sourceKey].protocol
      : undefined;
  const protocol = rawProto && TEXT_LLM_PROTOCOLS.includes(rawProto) ? rawProto : undefined;
  return { apiKey: resolvedSourceKey, baseUrl, protocol };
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

  const isTextEndpoint = (key: ModelEndpointKey): key is 'writer' | 'logic' | 'fastRewrite' =>
    key === 'writer' || key === 'logic' || key === 'fastRewrite';

  // 先处理全 6 路模型补丁（留空 apiKey 不覆盖；支持一键复用指定通道 protocol + baseUrl + Key）
  if (patch.models && typeof patch.models === 'object') {
    const keys: ModelEndpointKey[] = ['writer', 'logic', 'fastRewrite', 'jev', 'embedding', 'rerank'];
    const siliconFlowKey = beforeCfg.embedding.apiKey || beforeCfg.rerank.apiKey || beforeCfg.fastRewrite.apiKey || '';

    for (const k of keys) {
      const mp = patch.models[k];
      if (!mp || typeof mp !== 'object') continue;
      const existing: PersistedModelOverride = { ...(nextModels[k] || {}) };

      const hasContextWindowPatch =
        mp.contextWindowTokens !== undefined || mp.clearContextWindowTokens !== undefined;
      if (hasContextWindowPatch && k !== 'writer') {
        throw new SettingsValidationError(
          `上下文窗口上限仅支持 writer 主笔通道，收到非法通道：${k}`,
          'INVALID_CONTEXT_WINDOW_TOKENS',
        );
      }
      if (k === 'writer') {
        if (mp.clearContextWindowTokens === true) {
          delete existing.contextWindowTokens;
          existing.clearContextWindowTokens = true;
        } else if (mp.contextWindowTokens !== undefined) {
          existing.contextWindowTokens = validateContextWindowTokens(
            mp.contextWindowTokens,
            'models.writer.contextWindowTokens',
          );
          delete existing.clearContextWindowTokens;
        }
      }

      if (typeof mp.baseUrl === 'string' && mp.baseUrl.trim()) {
        existing.baseUrl = k === 'embedding' ? normalizeEmbeddingUrl(mp.baseUrl) : mp.baseUrl.trim();
      }
      if (typeof mp.model === 'string' && mp.model.trim()) {
        existing.model = mp.model.trim();
      }
      if (mp.timeoutMs !== undefined) {
        existing.timeoutMs = validateModelTimeoutMs(k, mp.timeoutMs);
      }
      if (mp.clearApiKey) {
        delete existing.apiKey;
        existing.clearApiKey = true;
      } else if (typeof mp.apiKey === 'string' && mp.apiKey.trim()) {
        delete existing.clearApiKey;
        existing.apiKey = mp.apiKey.trim();
      } else if (mp.reuseSiliconFlowKey && siliconFlowKey) {
        delete existing.clearApiKey;
        existing.apiKey = siliconFlowKey;
      } else if (mp.copyKeyFrom) {
        const copied = resolveCopyKeySource({
          targetKey: k,
          sourceKey: mp.copyKeyFrom,
          targetPatch: mp,
          modelsPatch: patch.models,
          persistedModels: nextModels,
          baseCfg: beforeCfg,
        });
        delete existing.clearApiKey;
        existing.apiKey = copied.apiKey;
        if (copied.baseUrl) {
          existing.baseUrl = k === 'embedding' ? normalizeEmbeddingUrl(copied.baseUrl) : copied.baseUrl;
        }
        if (copied.protocol && isTextEndpoint(k)) {
          existing.protocol = copied.protocol;
        }
      }

      if (isTextEndpoint(k) && mp.protocol) {
        if (TEXT_LLM_PROTOCOLS.includes(mp.protocol)) {
          existing.protocol = mp.protocol;
        }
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
      ...(cachedDefaultGeneralPresetId ? { defaultGeneralPresetId: cachedDefaultGeneralPresetId } : {}),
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
      role: '正文主笔模型（流式写作）',
      model: cfg.writer.model,
      baseUrl: cfg.writer.baseUrl,
      timeoutMs: cfg.writer.timeoutMs,
      protocol: cfg.writer.protocol,
      ...(cfg.writer.effort ? { effort: cfg.writer.effort } : {}),
      ...(cfg.writer.contextWindowTokens !== undefined
        ? { contextWindowTokens: cfg.writer.contextWindowTokens }
        : {}),
      configured: Boolean(cfg.writer.apiKey),
      maskedKey: maskSecret(cfg.writer.apiKey),
    },
    logic: {
      role: '深谋导演 / 后台场记与精修',
      model: cfg.logic.model,
      baseUrl: cfg.logic.baseUrl,
      timeoutMs: cfg.logic.timeoutMs,
      protocol: cfg.logic.protocol,
      effort: cfg.logic.effort,
      fastEffort: cfg.logic.fastEffort,
      configured: Boolean(cfg.logic.apiKey),
      maskedKey: maskSecret(cfg.logic.apiKey),
    },
    fastRewrite: {
      role: '轻量检索改写模型（长档自动启用）',
      model: cfg.fastRewrite.model,
      baseUrl: cfg.fastRewrite.baseUrl,
      timeoutMs: cfg.fastRewrite.timeoutMs,
      protocol: cfg.fastRewrite.protocol,
      disableThinking: cfg.fastRewrite.disableThinking,
      configured: Boolean(cfg.fastRewrite.apiKey),
      maskedKey: maskSecret(cfg.fastRewrite.apiKey),
    },
    jev: {
      role: '语义筛选、记忆终审与成文复核（Jev）',
      model: cfg.jev.model,
      baseUrl: cfg.jev.baseUrl,
      timeoutMs: cfg.jev.timeoutMs,
      configured: Boolean(cfg.jev.apiKey),
      maskedKey: maskSecret(cfg.jev.apiKey),
    },
    embedding: {
      role: '长程记忆语义索引（向量）',
      model: cfg.embedding.model,
      baseUrl: cfg.embedding.baseUrl,
      timeoutMs: cfg.embedding.timeoutMs,
      configured: Boolean(cfg.embedding.apiKey),
      maskedKey: maskSecret(cfg.embedding.apiKey),
    },
    rerank: {
      role: '长程记忆候选精排（Reranker）',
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
  protocol?: TextLlmProtocol;
  ok: boolean;
  latencyMs: number;
  httpStatus?: number;
  message: string;
  checks?: {
    basic: TextLlmProbeCheck;
    stream?: TextLlmProbeCheck;
    json?: TextLlmProbeCheck;
  };
}

function resolveEffectiveModelsWithDrafts(
  baseCfg: EngineConfig,
  draftModels?: Partial<Record<ModelEndpointKey, ModelEndpointPatch>>,
): Pick<EngineConfig, ModelEndpointKey> {
  const effective: Pick<EngineConfig, ModelEndpointKey> = {
    writer: { ...baseCfg.writer },
    logic: { ...baseCfg.logic },
    fastRewrite: { ...baseCfg.fastRewrite },
    jev: { ...baseCfg.jev },
    embedding: { ...baseCfg.embedding },
    rerank: { ...baseCfg.rerank },
  };
  if (!draftModels) return effective;

  const isTextKey = (key: ModelEndpointKey): key is 'writer' | 'logic' | 'fastRewrite' =>
    key === 'writer' || key === 'logic' || key === 'fastRewrite';
  const keys: ModelEndpointKey[] = ['writer', 'logic', 'fastRewrite', 'jev', 'embedding', 'rerank'];

  for (const k of keys) {
    const dp = draftModels[k];
    if (!dp) continue;
    if (typeof dp.baseUrl === 'string' && dp.baseUrl.trim()) {
      effective[k].baseUrl = k === 'embedding' ? normalizeEmbeddingUrl(dp.baseUrl) : dp.baseUrl.trim();
    }
    if (typeof dp.model === 'string' && dp.model.trim()) {
      effective[k].model = dp.model.trim();
    }
    if (dp.timeoutMs !== undefined) {
      effective[k].timeoutMs = validateModelTimeoutMs(k, dp.timeoutMs);
    }
    if (dp.clearApiKey) {
      effective[k].apiKey = '';
    } else if (typeof dp.apiKey === 'string' && dp.apiKey.trim()) {
      effective[k].apiKey = dp.apiKey.trim();
    } else if (dp.copyKeyFrom) {
      const copied = resolveCopyKeySource({
        targetKey: k,
        sourceKey: dp.copyKeyFrom,
        targetPatch: dp,
        modelsPatch: draftModels,
        baseCfg,
      });
      effective[k].apiKey = copied.apiKey;
      if (copied.baseUrl) {
        effective[k].baseUrl = k === 'embedding' ? normalizeEmbeddingUrl(copied.baseUrl) : copied.baseUrl;
      }
      if (copied.protocol && isTextKey(k)) {
        effective[k].protocol = copied.protocol;
      }
    }
    if (isTextKey(k) && dp.protocol && TEXT_LLM_PROTOCOLS.includes(dp.protocol)) {
      effective[k].protocol = dp.protocol;
    }
    if (k === 'fastRewrite' && typeof dp.disableThinking === 'boolean') {
      effective.fastRewrite.disableThinking = dp.disableThinking;
    }
    if (k === 'writer') {
      if (dp.clearContextWindowTokens) {
        delete effective.writer.contextWindowTokens;
      } else if (dp.contextWindowTokens !== undefined) {
        effective.writer.contextWindowTokens = validateContextWindowTokens(
          dp.contextWindowTokens,
          'models.writer.contextWindowTokens',
        );
      }
    }
  }
  return effective;
}

export async function probeModelConnectivity(
  targetOrOptions:
    | 'all'
    | ModelEndpointKey
    | {
        target?: 'all' | ModelEndpointKey;
        draftModels?: Partial<Record<ModelEndpointKey, ModelEndpointPatch>>;
        probeLevel?: 'basic' | 'full';
      } = 'all',
): Promise<ModelProbeResult[]> {
  const opts =
    typeof targetOrOptions === 'string'
      ? { target: targetOrOptions, probeLevel: 'basic' as const }
      : targetOrOptions;
  const target = opts.target || 'all';
  const probeLevel = opts.probeLevel || 'basic';
  const baseCfg = getEngineConfig();
  const cfg = resolveEffectiveModelsWithDrafts(baseCfg, opts.draftModels);
  const targets: ModelEndpointKey[] =
    target === 'all' ? ['writer', 'logic', 'fastRewrite', 'jev', 'embedding', 'rerank'] : [target];

  const probeOne = async (key: ModelEndpointKey): Promise<ModelProbeResult> => {
    const started = Date.now();
    try {
      if (key === 'writer' || key === 'logic' || key === 'fastRewrite') {
        const ep = cfg[key];
        if (!ep.apiKey) {
          return { key, model: ep.model, protocol: ep.protocol, ok: false, latencyMs: 0, message: '未配置 API Key' };
        }
        const res = await probeTextLlmEndpoint({
          endpoint: ep,
          role: key,
          probeLevel,
        });
        return {
          key,
          model: ep.model,
          protocol: ep.protocol,
          ok: res.ok,
          latencyMs: res.latencyMs,
          message: res.message,
          checks: res.checks,
        };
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
        model: cfg[key]?.model || '',
        ok: false,
        latencyMs: Date.now() - started,
        message: err instanceof Error ? err.message : String(err),
      };
    }
  };

  return Promise.all(targets.map((t) => probeOne(t)));
}
