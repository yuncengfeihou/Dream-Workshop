import { loggedFetch } from '../logger.js';
import { getEngineConfig, getEngineConfigVersion } from '../config.js';

let embeddingCircuitOpenUntil = 0;
let embeddingCircuitConfigVersion = -1;
let lastEmbeddingError: string | null = null;

export function getLastEmbeddingError(): string | null {
  return lastEmbeddingError;
}

/**
 * 调用 Qwen/Qwen3-Embedding-8B（4096 维）生成文本向量；若服务暂不可用则自动短时熔断不阻塞主流程
 */
export async function embedTexts(
  texts: string[],
  timeoutOrOptions?: number | { timeoutMs?: number; signal?: AbortSignal },
): Promise<Float32Array[] | null> {
  if (texts.length === 0) return [];
  const opts = typeof timeoutOrOptions === 'number' ? { timeoutMs: timeoutOrOptions } : timeoutOrOptions || {};
  if (opts.signal?.aborted) {
    lastEmbeddingError = 'Embedding 请求已取消';
    return null;
  }
  const cfgVer = getEngineConfigVersion();
  if (cfgVer !== embeddingCircuitConfigVersion) {
    embeddingCircuitOpenUntil = 0;
    embeddingCircuitConfigVersion = cfgVer;
  }
  if (Date.now() < embeddingCircuitOpenUntil) {
    lastEmbeddingError = 'Embedding 鉴权熔断冷却中（401/403）';
    return null;
  }

  const cfg = getEngineConfig().embedding;
  if (!cfg.apiKey) {
    lastEmbeddingError = '未配置 Embedding API Key';
    return null;
  }
  const resolvedTimeout = opts.timeoutMs ?? cfg.timeoutMs ?? 30_000;

  try {
    const cleaned = texts.map((t) => t.replace(/\s+/g, ' ').trim().slice(0, 2400) || '空');
    const combinedSignal = opts.signal
      ? AbortSignal.any([AbortSignal.timeout(resolvedTimeout), opts.signal])
      : AbortSignal.timeout(resolvedTimeout);
    const res = await loggedFetch('embedding', cfg.baseUrl, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${cfg.apiKey}`,
      },
      body: JSON.stringify({
        model: cfg.model,
        input: cleaned,
      }),
      signal: combinedSignal,
    });

    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      if (res.status === 401 || res.status === 403) {
        embeddingCircuitOpenUntil = Date.now() + 5 * 60_000;
      }
      lastEmbeddingError = `Embedding HTTP ${res.status}${txt ? `: ${txt.slice(0, 160)}` : ''}`;
      return null;
    }

    const data = (await res.json()) as {
      data?: Array<{ index: number; embedding: number[] }>;
    };
    if (!Array.isArray(data.data) || data.data.length !== cleaned.length) {
      lastEmbeddingError = 'Embedding 返回向量条数与输入不匹配';
      return null;
    }

    lastEmbeddingError = null;
    const ordered = [...data.data].sort((a, b) => a.index - b.index);
    return ordered.map((item) => Float32Array.from(item.embedding));
  } catch (err) {
    lastEmbeddingError = err instanceof Error ? err.message : String(err);
    return null;
  }
}

export async function embedSingle(
  text: string,
  options?: { timeoutMs?: number; signal?: AbortSignal },
): Promise<Float32Array | null> {
  const res = await embedTexts([text], options);
  return res && res[0] ? res[0] : null;
}

export function float32ToBuffer(vec: Float32Array): Uint8Array {
  return new Uint8Array(vec.buffer, vec.byteOffset, vec.byteLength);
}

export function bufferToFloat32(buf: Uint8Array): Float32Array {
  const copy = new Uint8Array(buf.byteLength);
  copy.set(buf);
  return new Float32Array(copy.buffer);
}

/**
 * 极速余弦相似度（1000 条 4096 维向量在 Node v26 仅耗 ~3ms）
 */
export function cosineSimilarity(a: Float32Array, b: Float32Array): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  const len = a.length;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < len; i += 1) {
    const va = a[i];
    const vb = b[i];
    dot += va * vb;
    na += va * va;
    nb += vb * vb;
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom > 0 ? dot / denom : 0;
}
