import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { TEXT_LLM_PROTOCOLS, type ReasoningEffort, type TextTransformRule } from '../../shared/types.js';
import { ASSET_EXT_MIME, ASSET_MAX_BYTES, ASSET_MIME_EXT, validateCopilotPrefsPatch } from '../../shared/ui-state.js';
import { TextTransformRuleSchema } from '../../shared/worldpack-schemas.js';
import {
  SettingsValidationError,
  getEngineConfig,
  getGlobalTextRules,
  getMaskedModelsSummary,
  probeModelConnectivity,
  updateEngineSettings,
  updateRetrievalConfig,
  type EngineRetrievalConfig,
  type ModelEndpointKey,
  type ModelEndpointPatch,
} from '../config.js';
import { patchUiState, readUiState } from '../ui-state.js';
import type { SystemRouteDeps } from './route-deps.js';

const MODEL_ENDPOINT_KEY_SCHEMA = z.enum(['writer', 'logic', 'fastRewrite', 'jev', 'embedding', 'rerank']);
const TEXT_PROTOCOL_SCHEMA = z.enum(['anthropic_messages', 'openai_chat', 'openai_responses']);
const CONTEXT_WINDOW_TOKENS_SCHEMA = z.number().int().min(4096).max(10_000_000);
const MODEL_PATCH_SCHEMA = z.object({
  baseUrl: z.string().optional(),
  apiKey: z.string().optional(),
  model: z.string().optional(),
  timeoutMs: z.number().finite().optional(),
  effort: z.enum(['low', 'medium', 'high', 'max']).optional(),
  fastEffort: z.enum(['low', 'medium', 'high', 'max']).optional(),
  protocol: TEXT_PROTOCOL_SCHEMA.optional(),
  disableThinking: z.boolean().optional(),
  reuseSiliconFlowKey: z.boolean().optional(),
  copyKeyFrom: MODEL_ENDPOINT_KEY_SCHEMA.optional(),
  clearApiKey: z.boolean().optional(),
  clearEffort: z.boolean().optional(),
  contextWindowTokens: CONTEXT_WINDOW_TOKENS_SCHEMA.optional(),
  clearContextWindowTokens: z.boolean().optional(),
}).strict();

const TEST_MODELS_SCHEMA = z.object({
  target: z.union([z.literal('all'), MODEL_ENDPOINT_KEY_SCHEMA]).optional(),
  probeLevel: z.enum(['basic', 'full']).optional(),
  draftModels: z.record(MODEL_ENDPOINT_KEY_SCHEMA, MODEL_PATCH_SCHEMA).optional(),
});
function validateModelChannelContextFields(rawModels: unknown): string | null {
  if (!rawModels || typeof rawModels !== 'object' || Array.isArray(rawModels)) return null;
  for (const [key, val] of Object.entries(rawModels as Record<string, unknown>)) {
    if (!val || typeof val !== 'object' || Array.isArray(val)) continue;
    const patch = val as Record<string, unknown>;
    const hasContextFields =
      patch.contextWindowTokens !== undefined || patch.clearContextWindowTokens !== undefined;
    if (hasContextFields && key !== 'writer') {
      return `上下文窗口上限仅支持 writer 主笔通道，收到非法通道：${key}`;
    }
  }
  return null;
}

function validateRetrievalPatch(raw: unknown): string | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return '检索配置必须是有效的 JSON 对象';
  }
  const patch = raw as Record<string, unknown>;
  for (const key of ['enableGraphPpr', 'enableAgenticEscapeHatch']) {
    if (patch[key] !== undefined && typeof patch[key] !== 'boolean') {
      return '检索布尔开关必须是 boolean';
    }
  }
  return null;
}

export function registerSystemRoutes(deps: SystemRouteDeps): void {
  const {
    app,
    engineVersion,
    assetsDir,
    listAvailableWorldPackIds,
    openOptionalReferenceCanon,
    sanitizeAssetScope,
    resolveAssetPath,
    assetExt,
    assetMime,
    formatZodIssues,
  } = deps;

  app.get('/api/health', (c) => {
    const cfg = getEngineConfig();
    return c.json({
      ok: true,
      engine: `造梦工坊 DreamForge ${engineVersion}`,
      defaultPipeline: 'turbo_two_pass',
      runtimeCanonRag: false,
      retrieval: cfg.retrieval,
      models: {
        writer: {
          model: cfg.writer.model,
          protocol: cfg.writer.protocol,
          ...(cfg.writer.effort ? { effort: cfg.writer.effort } : {}),
          ...(cfg.writer.contextWindowTokens !== undefined
            ? { contextWindowTokens: cfg.writer.contextWindowTokens }
            : {}),
          configured: Boolean(cfg.writer.apiKey),
        },
        logic: {
          model: cfg.logic.model,
          protocol: cfg.logic.protocol,
          effort: cfg.logic.effort,
          fastEffort: cfg.logic.fastEffort,
          configured: Boolean(cfg.logic.apiKey),
        },
        fastRewrite: {
          model: cfg.fastRewrite.model,
          protocol: cfg.fastRewrite.protocol,
          configured: Boolean(cfg.fastRewrite.apiKey),
        },
        jev: { model: cfg.jev.model, configured: Boolean(cfg.jev.apiKey) },
        embedding: { model: cfg.embedding.model, configured: Boolean(cfg.embedding.apiKey) },
        rerank: { model: cfg.rerank.model, configured: Boolean(cfg.rerank.apiKey) },
      },
    });
  });

  app.get('/api/settings', (c) => {
    const cfg = getEngineConfig();
    return c.json({
      engine: `造梦工坊 DreamForge ${engineVersion}`,
      retrieval: cfg.retrieval,
      models: getMaskedModelsSummary(),
      globalTextRules: getGlobalTextRules(),
    });
  });

  app.patch('/api/settings', async (c) => {
    const rawBody = await c.req.json().catch(() => null);
    if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
      return c.json({ error: '请求体必须是有效的 JSON 对象' }, 400);
    }
    const body = rawBody as {
      retrieval?: Partial<EngineRetrievalConfig>;
      logicEffort?: ReasoningEffort;
      logicFastEffort?: ReasoningEffort;
      models?: Partial<Record<ModelEndpointKey, ModelEndpointPatch>>;
      globalTextRules?: unknown;
    };
    if (body.retrieval !== undefined) {
      const retrievalError = validateRetrievalPatch(body.retrieval);
      if (retrievalError) return c.json({ error: retrievalError }, 400);
    }
    let validatedRules: TextTransformRule[] | undefined;
    if (body.globalTextRules !== undefined) {
      const parsedRules = z.array(TextTransformRuleSchema).safeParse(body.globalTextRules);
      if (!parsedRules.success) {
        return c.json(
          {
            error: '全局文本规则格式不正确',
            issues: formatZodIssues(parsedRules.error),
          },
          400,
        );
      }
      validatedRules = parsedRules.data;
    }
    if (body.models !== undefined) {
      if (!body.models || typeof body.models !== 'object' || Array.isArray(body.models)) {
        return c.json({ error: '模型配置格式不正确' }, 400);
      }
      const channelContextError = validateModelChannelContextFields(body.models);
      if (channelContextError) {
        return c.json({ error: channelContextError }, 400);
      }
      for (const [key, val] of Object.entries(body.models)) {
        if (!MODEL_ENDPOINT_KEY_SCHEMA.safeParse(key).success) {
          return c.json({ error: `未知的模型通道：${key}` }, 400);
        }
        if (val && typeof val === 'object' && 'protocol' in val && val.protocol !== undefined) {
          if (!TEXT_LLM_PROTOCOLS.includes(val.protocol)) {
            return c.json({ error: `不支持的文本模型协议：${String(val.protocol)}` }, 400);
          }
        }
        if (val && typeof val === 'object') {
          const modelPatch = val as Record<string, unknown>;
          if (key === 'writer' && modelPatch.contextWindowTokens !== undefined) {
            const parsedWindow = CONTEXT_WINDOW_TOKENS_SCHEMA.safeParse(modelPatch.contextWindowTokens);
            if (!parsedWindow.success) {
              return c.json(
                {
                  error: 'contextWindowTokens 必须是 4096–10,000,000 之间的整数',
                  issues: formatZodIssues(parsedWindow.error),
                },
                400,
              );
            }
          }
          if (key === 'writer' && modelPatch.clearContextWindowTokens !== undefined &&
            typeof modelPatch.clearContextWindowTokens !== 'boolean') {
            return c.json({ error: 'clearContextWindowTokens 必须是 boolean' }, 400);
          }
        }
      }
    }
    try {
      const updated = updateEngineSettings(
        {
          retrieval: body.retrieval,
          logicEffort: body.logicEffort,
          logicFastEffort: body.logicFastEffort,
          models: body.models,
          globalTextRules: validatedRules,
        },
        true,
      );
      return c.json({
        engine: `造梦工坊 DreamForge ${engineVersion}`,
        retrieval: updated.retrieval,
        models: getMaskedModelsSummary(),
        globalTextRules: updated.globalTextRules,
      });
    } catch (err) {
      if (err instanceof SettingsValidationError) {
        return c.json({ error: err.message, code: err.code }, 400);
      }
      throw err;
    }
  });

  app.post('/api/settings/test-models', async (c) => {
    const rawBody = await c.req.json().catch(() => ({}));
    const parsed = TEST_MODELS_SCHEMA.safeParse(rawBody);
    if (!parsed.success) {
      return c.json(
        {
          error: '探测参数格式不正确',
          issues: formatZodIssues(parsed.error),
        },
        400,
      );
    }
    const draftContextError = validateModelChannelContextFields(parsed.data.draftModels);
    if (draftContextError) {
      return c.json({ error: draftContextError }, 400);
    }
    try {
      const results = await probeModelConnectivity({
        target: parsed.data.target || 'all',
        draftModels: parsed.data.draftModels as Partial<Record<ModelEndpointKey, ModelEndpointPatch>> | undefined,
        probeLevel: parsed.data.probeLevel || 'basic',
      });
      return c.json({ results, testedAt: Date.now() });
    } catch (err) {
      if (err instanceof SettingsValidationError) {
        return c.json({ error: err.message, code: err.code }, 400);
      }
      throw err;
    }
  });

  app.get('/api/settings/retrieval', (c) => {
    return c.json({ retrieval: getEngineConfig().retrieval });
  });

  app.patch('/api/settings/retrieval', async (c) => {
    const rawBody = await c.req.json().catch(() => null);
    const validationError = validateRetrievalPatch(rawBody);
    if (validationError) return c.json({ error: validationError }, 400);
    const body = rawBody as Partial<EngineRetrievalConfig>;
    const updated = updateRetrievalConfig(body, true);
    return c.json({ retrieval: updated });
  });

  app.get('/api/ui-state', (c) => {
    return c.json(readUiState());
  });

  app.put('/api/ui-state', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    if (body && typeof body === 'object' && !Array.isArray(body) && 'copilotPrefs' in body) {
      const error = validateCopilotPrefsPatch((body as Record<string, unknown>).copilotPrefs);
      if (error) return c.json({ error }, 400);
    }
    return c.json(patchUiState(body));
  });

  app.get('/api/assets/:scope/:file', (c) => {
    const scope = c.req.param('scope');
    const file = c.req.param('file');
    const fp = resolveAssetPath(scope, file);
    if (!fp || !fs.existsSync(fp)) return c.json({ error: 'Asset not found' }, 404);
    const buf = fs.readFileSync(fp);
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
    return c.body(ab, 200, {
      'content-type': assetMime(file),
      'content-length': String(buf.byteLength),
      'cache-control': 'public, max-age=31536000, immutable',
      'x-content-type-options': 'nosniff',
    });
  });

  app.post('/api/assets/:scope', async (c) => {
    const scope = sanitizeAssetScope(c.req.param('scope'));
    const contentLength = Number(c.req.header('content-length') || 0);
    if (contentLength > ASSET_MAX_BYTES + 1024 * 1024) {
      return c.json({ error: `图片超过上限 ${Math.floor(ASSET_MAX_BYTES / 1024 / 1024)}MB` }, 413);
    }
    const form = await c.req.formData().catch(() => null);
    const file = form?.get('file');
    if (!file || typeof file === 'string' || typeof (file as File).arrayBuffer !== 'function') {
      return c.json({ error: '请以 multipart/form-data 上传 file 字段' }, 400);
    }
    const blob = file as File;
    if (blob.size <= 0) return c.json({ error: '文件为空' }, 400);
    if (blob.size > ASSET_MAX_BYTES) {
      return c.json({ error: `图片超过上限 ${Math.floor(ASSET_MAX_BYTES / 1024 / 1024)}MB` }, 413);
    }
    const extFromMime = ASSET_MIME_EXT[blob.type];
    const extFromName = assetExt(blob.name || '');
    const ext = extFromMime || (ASSET_EXT_MIME[extFromName] ? extFromName : '');
    if (!ext) {
      return c.json({ error: '仅支持 png / jpg / webp / avif / gif 图片' }, 400);
    }
    const name = `img_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}.${ext}`;
    const dir = path.join(assetsDir, scope);
    fs.mkdirSync(dir, { recursive: true });
    const fp = path.join(dir, name);
    fs.writeFileSync(fp, Buffer.from(await blob.arrayBuffer()));
    return c.json({ asset: { id: `${scope}/${name}`, url: `/api/assets/${scope}/${name}`, size: blob.size, mime: assetMime(name) } });
  });

  app.delete('/api/assets/:scope/:file', (c) => {
    const scope = c.req.param('scope');
    const file = c.req.param('file');
    const fp = resolveAssetPath(scope, file);
    if (!fp) return c.json({ error: 'Invalid asset id' }, 400);
    if (!fs.existsSync(fp)) return c.json({ ok: true });
    fs.unlinkSync(fp);
    return c.json({ ok: true });
  });

  // 仅人工手动查参考典籍（完全不介入运行时自动 RAG）
  app.get('/api/canon/search', async (c) => {
    const wpId = c.req.query('worldPackId') || listAvailableWorldPackIds()[0] || '';
    const query = c.req.query('q') || '';
    const maxPhase = Number(c.req.query('maxPhase') || 99);
    const sourceFilter = (c.req.query('source') || 'all') as 'all' | 'chapter' | 'wiki';
    const rag = wpId ? openOptionalReferenceCanon(wpId) : null;
    if (!rag) return c.json({ excerpts: [], available: false });
    const excerpts = await rag.search({ query, maxPhase, topK: 6, sourceFilter });
    return c.json({ excerpts, available: true, stats: rag.getStats() });
  });
}
