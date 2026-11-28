import { loggedFetch } from '../logger.js';
import { getEngineConfig } from '../config.js';

export type JevQuestion =
  | { type: 'noul'; instructions: string }
  | { type: 'score'; instructions: string; criteria: string[] }
  | { type: 'choice'; instructions: string; criteria: Record<string, string> };

export interface JevAnswer {
  noul?: number;
  score?: number;
  choice?: string;
  probabilities?: Record<string, number>;
}

export interface JevResponse {
  ok: boolean;
  answers: Record<string, JevAnswer>;
  latencyMs: number;
  error?: string;
}

const MAX_QUESTIONS_PER_CHUNK = 38;
let lastJevSuccessAt = 0;

async function callSingleChunk(
  state: string,
  questions: Record<string, JevQuestion>,
  timeoutMs: number,
  isRetry = false,
  signal?: AbortSignal,
): Promise<JevResponse> {
  const cfg = getEngineConfig().jev;
  const startedAt = Date.now();
  if (!cfg.apiKey) {
    return { ok: false, answers: {}, latencyMs: 0, error: 'missing_jev_api_key' };
  }
  if (signal?.aborted) {
    return { ok: false, answers: {}, latencyMs: 0, error: 'aborted' };
  }

  const headers: Record<string, string> = {
    'content-type': 'application/json',
    authorization: `Bearer ${cfg.apiKey}`,
  };
  if (isRetry || (lastJevSuccessAt > 0 && Date.now() - lastJevSuccessAt > 20_000)) {
    headers['connection'] = 'close';
  }

  try {
    const combinedSignal = signal
      ? AbortSignal.any([AbortSignal.timeout(timeoutMs), signal])
      : AbortSignal.timeout(timeoutMs);
    const res = await loggedFetch('jev', cfg.baseUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: cfg.model,
        state,
        questions,
      }),
      signal: combinedSignal,
    });

    const latencyMs = Date.now() - startedAt;
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return {
        ok: false,
        answers: {},
        latencyMs,
        error: `jev_http_${res.status}: ${errText.slice(0, 200)}`,
      };
    }

    const data = (await res.json()) as { answers?: Record<string, JevAnswer> };
    lastJevSuccessAt = Date.now();
    return {
      ok: true,
      answers: data.answers || {},
      latencyMs,
    };
  } catch (err) {
    return {
      ok: false,
      answers: {},
      latencyMs: Date.now() - startedAt,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * 并行分片调用 Jev / System One（自动遵守单次 ≤38 题甜点区 + 空闲 >20s 建新连接 + 1 次重试熔断）
 */
export async function callJevBatch(
  state: string,
  questions: Record<string, JevQuestion>,
  options?: { timeoutMs?: number; maxRetries?: number; signal?: AbortSignal },
): Promise<JevResponse> {
  const cfg = getEngineConfig().jev;
  const timeoutMs = options?.timeoutMs ?? cfg.timeoutMs;
  const maxRetries = options?.maxRetries ?? 1;
  const signal = options?.signal;
  const entries = Object.entries(questions);
  if (entries.length === 0) {
    return { ok: true, answers: {}, latencyMs: 0 };
  }
  if (signal?.aborted) {
    return { ok: false, answers: {}, latencyMs: 0, error: 'aborted' };
  }

  const chunks: Array<Record<string, JevQuestion>> = [];
  for (let i = 0; i < entries.length; i += MAX_QUESTIONS_PER_CHUNK) {
    chunks.push(Object.fromEntries(entries.slice(i, i + MAX_QUESTIONS_PER_CHUNK)));
  }

  const startedAt = Date.now();
  const chunkResults = await Promise.all(
    chunks.map(async (chunk) => {
      let resp = await callSingleChunk(state, chunk, timeoutMs, false, signal);
      if (!resp.ok && maxRetries > 0 && !signal?.aborted) {
        resp = await callSingleChunk(state, chunk, timeoutMs, true, signal);
      }
      return resp;
    }),
  );

  const merged: Record<string, JevAnswer> = {};
  const errors: string[] = [];
  for (const r of chunkResults) {
    if (r.ok) {
      Object.assign(merged, r.answers);
    } else if (r.error) {
      errors.push(r.error);
    }
  }

  return {
    ok: Object.keys(merged).length > 0 && errors.length === 0,
    answers: merged,
    latencyMs: Date.now() - startedAt,
    error: errors.length > 0 ? errors.join('; ') : undefined,
  };
}
