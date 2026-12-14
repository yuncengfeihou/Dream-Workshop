import type { ReasoningEffort } from '../../shared/types.js';

import { loggedFetch } from '../logger.js';

export const DEFAULT_MAX_OUTPUT_TOKENS = 128000;

export interface AnthropicEndpointConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
}

export interface SystemTextBlock {
  text: string;
  cache?: boolean;
}

export interface ChatMessageParam {
  role: 'user' | 'assistant';
  content: string | Array<{ type: 'text'; text: string; cache_control?: { type: 'ephemeral' } }>;
}

export interface AnthropicUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreateTokens: number;
}

const lastSuccessByHost = new Map<string, number>();

function buildHeaders(endpoint: AnthropicEndpointConfig, isRetry = false): Record<string, string> {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    'x-api-key': endpoint.apiKey,
    'anthropic-version': '2023-06-01',
  };
  try {
    const host = new URL(endpoint.baseUrl).host;
    const lastOk = lastSuccessByHost.get(host) || 0;
    // 防跨国/长回合 Keep-Alive 半开连接卡死（>20s 空闲或重试强制新建干净 socket）
    if (isRetry || (lastOk > 0 && Date.now() - lastOk > 20_000)) {
      headers['connection'] = 'close';
    }
  } catch {
    // ignore
  }
  return headers;
}

function markHostSuccess(baseUrl: string): void {
  try {
    lastSuccessByHost.set(new URL(baseUrl).host, Date.now());
  } catch {
    // ignore
  }
}

function formatSystemBlocks(blocks: SystemTextBlock[]) {
  return blocks
    .filter((b) => b.text.trim().length > 0)
    .map((b) =>
      b.cache
        ? { type: 'text' as const, text: b.text, cache_control: { type: 'ephemeral' as const } }
        : { type: 'text' as const, text: b.text },
    );
}

/**
 * 强容错 JSON 提取器（自动剥离 ```json 围栏、前缀说明、尾逗号与行注释）
 */
export function extractJsonFromText<T = unknown>(raw: string): T {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;

  const tryParse = (str: string): T | null => {
    try {
      return JSON.parse(str) as T;
    } catch {
      // 温和修复常见 LLM JSON 小瑕疵：尾逗号、非法换行控制字符
      const repaired = str
        .replace(/,\s*([}\]])/g, '$1')
        .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
      try {
        return JSON.parse(repaired) as T;
      } catch {
        return null;
      }
    }
  };

  const firstBalancedObject = (text: string): string | null => {
    const start = text.indexOf('{');
    if (start < 0) return null;
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < text.length; i += 1) {
      const char = text[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (char === '\\') escaped = true;
        else if (char === '"') inString = false;
        continue;
      }
      if (char === '"') inString = true;
      else if (char === '{') depth += 1;
      else if (char === '}' && --depth === 0) return text.slice(start, i + 1);
    }
    return null;
  };

  const direct = tryParse(candidate);
  if (direct !== null) return direct;

  if (!candidate.startsWith('[')) {
    const balanced = firstBalancedObject(candidate);
    if (balanced) {
      const parsed = tryParse(balanced);
      if (parsed !== null) return parsed;
    }

    const firstBrace = candidate.indexOf('{');
    const lastBrace = candidate.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      const sub = tryParse(candidate.slice(firstBrace, lastBrace + 1));
      if (sub !== null) return sub;
    }
  }
  const firstBracket = candidate.indexOf('[');
  const lastBracket = candidate.lastIndexOf(']');
  if (firstBracket >= 0 && lastBracket > firstBracket) {
    const sub = tryParse(candidate.slice(firstBracket, lastBracket + 1));
    if (sub !== null) return sub;
  }
  throw new Error(`Failed to parse JSON from LLM output: ${candidate.slice(0, 220)}`);
}

function combineAbortSignal(timeoutMs: number, signal?: AbortSignal): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([timeoutSignal, signal]) : timeoutSignal;
}

export async function callAnthropicText(params: {
  endpoint: AnthropicEndpointConfig;
  system: SystemTextBlock[];
  messages: ChatMessageParam[];
  maxTokens?: number; // 默认统一 128000，不人为截断（思考与正文共用输出额度）
  thinkingBudget?: number; // 若为 undefined，则不传 thinking 参数（遵守 spark-x2.6 默认约定）
  thinkingDisabled?: boolean;
  effort?: ReasoningEffort;
  temperature?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<{
  text: string;
  thinking: string;
  usage: AnthropicUsage;
  latencyMs: number;
  stopReason?: string | null;
}> {
  const startedAt = Date.now();
  const isStep5Reasoning = /step-5/i.test(params.endpoint.model);
  const resolvedMaxTokens = params.maxTokens ?? DEFAULT_MAX_OUTPUT_TOKENS;

  const body: Record<string, unknown> = {
    model: params.endpoint.model,
    max_tokens: resolvedMaxTokens,
    system: formatSystemBlocks(params.system),
    messages: params.messages,
  };
  if (params.effort) {
    body.output_config = { effort: params.effort };
  }
  if (params.thinkingDisabled && !isStep5Reasoning) {
    body.thinking = { type: 'disabled' };
  } else if (params.thinkingBudget && params.thinkingBudget > 0) {
    body.thinking = { type: 'enabled', budget_tokens: params.thinkingBudget };
  }
  if (params.temperature !== undefined && !body.thinking && !params.effort) {
    body.temperature = params.temperature;
  }

  let lastErr: Error | null = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (params.signal?.aborted) {
      throw new DOMException('Request aborted', 'AbortError');
    }
    try {
      const res = await loggedFetch('anthropic', params.endpoint.baseUrl, {
        method: 'POST',
        headers: buildHeaders(params.endpoint, attempt > 0),
        body: JSON.stringify(body),
        signal: combineAbortSignal(params.timeoutMs ?? 90_000, params.signal),
      });
      if (!res.ok) {
        const errText = await res.text();
        throw new Error(`Anthropic HTTP ${res.status}: ${errText.slice(0, 320)}`);
      }
      const data = (await res.json()) as {
        type?: string;
        error?: { type?: string; message?: string };
        stop_reason?: string | null;
        content?: Array<{ type: string; text?: string; thinking?: string }>;
        usage?: {
          input_tokens?: number;
          output_tokens?: number;
          cache_read_input_tokens?: number;
          cache_creation_input_tokens?: number;
        };
      };
      if (data.type === 'error' || data.error) {
        throw new Error(
          `Anthropic error${data.error?.type ? ` (${data.error.type})` : ''}: ${data.error?.message || '上游返回错误对象'}`,
        );
      }
      if (data.stop_reason === 'refusal') {
        throw new Error('Anthropic refusal: 模型拒绝生成该内容');
      }
      markHostSuccess(params.endpoint.baseUrl);
      const text = (data.content || [])
        .filter((c) => c.type === 'text')
        .map((c) => c.text || '')
        .join('');
      const thinking = (data.content || [])
        .filter((c) => c.type === 'thinking')
        .map((c) => c.thinking || '')
        .join('');
      return {
        text,
        thinking,
        latencyMs: Date.now() - startedAt,
        stopReason: data.stop_reason ?? null,
        usage: {
          inputTokens: Number(data.usage?.input_tokens || 0),
          outputTokens: Number(data.usage?.output_tokens || 0),
          cacheReadTokens: Number(data.usage?.cache_read_input_tokens || 0),
          cacheCreateTokens: Number(data.usage?.cache_creation_input_tokens || 0),
        },
      };
    } catch (err) {
      lastErr = err instanceof Error ? err : new Error(String(err));
      if (params.signal?.aborted) break;
      const isTimeout = lastErr.name === 'TimeoutError' || lastErr.name === 'AbortError' || /timeout|aborted/i.test(lastErr.message);
      // 避免长请求超时后再次白等一轮超时，仅对瞬时网络抖动/5xx 做一次重试
      if (attempt === 0 && !isTimeout) continue;
      break;
    }
  }
  throw lastErr || new Error('Anthropic call failed');
}

export async function callAnthropicJson<T>(params: {
  endpoint: AnthropicEndpointConfig;
  system: SystemTextBlock[];
  messages: ChatMessageParam[];
  maxTokens?: number;
  thinkingBudget?: number;
  thinkingDisabled?: boolean;
  effort?: ReasoningEffort;
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<{ data: T; rawText: string; usage: AnthropicUsage; latencyMs: number }> {
  const res = await callAnthropicText(params);
  const data = extractJsonFromText<T>(res.text);
  return { data, rawText: res.text, usage: res.usage, latencyMs: res.latencyMs };
}

/**
 * 全自动流式调用（专为主笔 spark-x2.6 优化，分离 thinking_delta 与 text_delta，严防中途 error 或断流残稿入库）
 */
export async function streamAnthropicText(params: {
  endpoint: AnthropicEndpointConfig;
  system: SystemTextBlock[];
  messages: ChatMessageParam[];
  maxTokens?: number; // 默认统一 128000，不人为截断输出与内置思考
  thinkingBudget?: number;
  /** 输出思考强度（step-5 系列透传 output_config.effort；真流式侧聊使用） */
  effort?: ReasoningEffort;
  timeoutMs?: number;
  /** 外部中止信号（如玩家关闭页面），与超时信号合并生效 */
  signal?: AbortSignal;
  onThinkingStart?: () => void;
  onThinkingDelta?: (delta: string) => void;
  onTextDelta: (delta: string) => void;
  onUsage?: (usage: AnthropicUsage, phase: 'start' | 'final') => void;
}): Promise<{
  text: string;
  thinking: string;
  thinkingMs: number;
  usage: AnthropicUsage;
  latencyMs: number;
  firstTextMs: number;
  stopReason?: string | null;
  truncatedByMaxTokens?: boolean;
}> {
  const startedAt = Date.now();
  const body: Record<string, unknown> = {
    model: params.endpoint.model,
    max_tokens: params.maxTokens ?? DEFAULT_MAX_OUTPUT_TOKENS,
    stream: true,
    system: formatSystemBlocks(params.system),
    messages: params.messages,
  };
  if (params.thinkingBudget && params.thinkingBudget > 0) {
    body.thinking = { type: 'enabled', budget_tokens: params.thinkingBudget };
  }
  if (params.effort) {
    body.output_config = { effort: params.effort };
  }

  const res = await loggedFetch('writer_stream', params.endpoint.baseUrl, {
    method: 'POST',
    headers: buildHeaders(params.endpoint, false),
    body: JSON.stringify(body),
    signal: combineAbortSignal(params.timeoutMs ?? 240_000, params.signal),
  });

  if (!res.ok || !res.body) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Anthropic stream HTTP ${res.status}: ${errText.slice(0, 320)}`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let text = '';
  let thinking = '';
  let thinkingNotified = false;
  let thinkingStartedAt = 0;
  let thinkingEndedAt = 0;
  let firstTextMs = 0;
  let stopReason: string | null = null;
  let receivedMessageStop = false;
  let streamCompletedNormally = false;
  const usage: AnthropicUsage = {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheCreateTokens: 0,
  };

  type StreamEventPayload = {
    type?: string;
    delta?: { type?: string; text?: string; thinking?: string; stop_reason?: string | null };
    message?: { usage?: Record<string, number>; stop_reason?: string | null };
    usage?: Record<string, number>;
    error?: { type?: string; message?: string };
  };

  const processDataLine = (line: string): void => {
    if (!line.startsWith('data:')) return;
    const raw = line.slice(5).trim();
    if (!raw || raw === '[DONE]') return;

    let ev: StreamEventPayload;
    try {
      ev = JSON.parse(raw) as StreamEventPayload;
    } catch {
      // 仅忽略非 JSON 心跳或格式噪声行；业务事件抛错绝不吞掉
      return;
    }

    if (ev.type === 'error' || ev.error) {
      const errType = ev.error?.type ? ` (${ev.error.type})` : '';
      const errMsg = ev.error?.message || '上游流式返回 error 事件';
      throw new Error(`Anthropic 流式中断${errType}: ${errMsg}`);
    }

    if (ev.type === 'message_start' && ev.message?.usage) {
      if (typeof ev.message.usage.input_tokens === 'number') usage.inputTokens = ev.message.usage.input_tokens;
      if (typeof ev.message.usage.cache_read_input_tokens === 'number') {
        usage.cacheReadTokens = ev.message.usage.cache_read_input_tokens;
      }
      if (typeof ev.message.usage.cache_creation_input_tokens === 'number') {
        usage.cacheCreateTokens = ev.message.usage.cache_creation_input_tokens;
      }
      params.onUsage?.({ ...usage }, 'start');
    } else if (ev.type === 'message_delta') {
      if (ev.delta?.stop_reason) {
        stopReason = ev.delta.stop_reason;
      }
      if (ev.usage) {
        if (typeof ev.usage.output_tokens === 'number') usage.outputTokens = ev.usage.output_tokens;
        if (typeof ev.usage.input_tokens === 'number') usage.inputTokens = ev.usage.input_tokens;
        if (typeof ev.usage.cache_read_input_tokens === 'number') {
          usage.cacheReadTokens = ev.usage.cache_read_input_tokens;
        }
        if (typeof ev.usage.cache_creation_input_tokens === 'number') {
          usage.cacheCreateTokens = ev.usage.cache_creation_input_tokens;
        }
      }
    } else if (ev.type === 'message_stop') {
      receivedMessageStop = true;
    } else if (ev.type === 'content_block_delta' && ev.delta) {
      if (ev.delta.type === 'thinking_delta' && ev.delta.thinking) {
        if (!thinkingNotified) {
          thinkingNotified = true;
          thinkingStartedAt = Date.now();
          params.onThinkingStart?.();
        }
        thinking += ev.delta.thinking;
        params.onThinkingDelta?.(ev.delta.thinking);
      } else if (ev.delta.type === 'text_delta' && ev.delta.text) {
        if (!firstTextMs) firstTextMs = Date.now() - startedAt;
        if (thinkingStartedAt > 0 && !thinkingEndedAt) thinkingEndedAt = Date.now();
        text += ev.delta.text;
        params.onTextDelta(ev.delta.text);
      }
    }
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const line of lines) {
        processDataLine(line);
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) {
      for (const line of buffer.split('\n')) {
        processDataLine(line);
      }
    }

    if (params.signal?.aborted) {
      throw new DOMException('Stream aborted by caller', 'AbortError');
    }
    if (stopReason === 'refusal') {
      throw new Error('主笔模型拒绝生成该回合内容 (stop_reason=refusal)');
    }
    if (!text.trim()) {
      throw new Error(
        receivedMessageStop
          ? '主笔流式返回空正文（未收到任何有效 text_delta）'
          : '主笔流式连接在未收到正文前提前断开',
      );
    }
    const normalStop =
      receivedMessageStop ||
      stopReason === 'end_turn' ||
      stopReason === 'stop_sequence' ||
      stopReason === 'max_tokens';
    if (!normalStop) {
      throw new Error('主笔流式连接在未收到完整结束标记前提前断开，已拒绝对残稿落库');
    }
    streamCompletedNormally = true;
  } finally {
    if (!streamCompletedNormally) {
      await reader.cancel().catch(() => {});
    }
    reader.releaseLock();
  }

  markHostSuccess(params.endpoint.baseUrl);
  params.onUsage?.({ ...usage }, 'final');
  const thinkingMs =
    thinkingStartedAt > 0 ? Math.max(0, (thinkingEndedAt || Date.now()) - thinkingStartedAt) : 0;
  return {
    text,
    thinking,
    thinkingMs,
    usage,
    latencyMs: Date.now() - startedAt,
    firstTextMs: firstTextMs || Date.now() - startedAt,
    stopReason,
    truncatedByMaxTokens: stopReason === 'max_tokens',
  };
}
