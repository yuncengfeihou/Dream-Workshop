import type { ReasoningEffort, TextLlmProtocol } from '../../shared/types.js';
import { loggedFetch } from '../logger.js';

export const DEFAULT_MAX_OUTPUT_TOKENS = 128000;

export interface TextLlmEndpointConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  protocol?: TextLlmProtocol;
  disableThinking?: boolean;
}

export interface SystemTextBlock {
  text: string;
  cache?: boolean;
}

export interface ChatMessageParam {
  role: 'user' | 'assistant';
  content: string | Array<{ type: 'text'; text: string; cache_control?: { type: 'ephemeral' } }>;
}

export interface TextLlmUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreateTokens: number;
}

export interface TextLlmProbeCheck {
  ok: boolean;
  latencyMs: number;
  httpStatus?: number;
  message: string;
}

const lastSuccessByHost = new Map<string, number>();

export function normalizeTextLlmProtocol(
  raw: unknown,
  fallback: TextLlmProtocol = 'anthropic_messages',
): TextLlmProtocol {
  if (raw === 'anthropic_messages' || raw === 'anthropic') return 'anthropic_messages';
  if (raw === 'openai_chat' || raw === 'openai') return 'openai_chat';
  if (raw === 'openai_responses') return 'openai_responses';
  return fallback;
}

export function normalizeTextLlmUrl(baseUrl: string, protocol: TextLlmProtocol): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (protocol === 'anthropic_messages') {
    if (/\/messages$/i.test(trimmed)) return trimmed;
    return /\/v1$/i.test(trimmed) ? `${trimmed}/messages` : `${trimmed}/v1/messages`;
  }
  if (protocol === 'openai_chat') {
    if (/\/chat\/completions$/i.test(trimmed)) return trimmed;
    return /\/v1$/i.test(trimmed) ? `${trimmed}/chat/completions` : `${trimmed}/v1/chat/completions`;
  }
  if (/\/responses$/i.test(trimmed)) return trimmed;
  return /\/v1$/i.test(trimmed) ? `${trimmed}/responses` : `${trimmed}/v1/responses`;
}

function buildHeaders(
  endpoint: TextLlmEndpointConfig,
  protocol: TextLlmProtocol,
  targetUrl: string,
  isRetry = false,
): Record<string, string> {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
  };
  if (protocol === 'anthropic_messages') {
    headers['x-api-key'] = endpoint.apiKey;
    headers['anthropic-version'] = '2023-06-01';
  } else {
    headers['authorization'] = `Bearer ${endpoint.apiKey}`;
  }
  try {
    const host = new URL(targetUrl).host;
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

function markHostSuccess(targetUrl: string): void {
  try {
    lastSuccessByHost.set(new URL(targetUrl).host, Date.now());
  } catch {
    // ignore
  }
}

function formatAnthropicSystemBlocks(blocks: SystemTextBlock[]) {
  return blocks
    .filter((b) => b.text.trim().length > 0)
    .map((b) =>
      b.cache
        ? { type: 'text' as const, text: b.text, cache_control: { type: 'ephemeral' as const } }
        : { type: 'text' as const, text: b.text },
    );
}

function flattenSystemText(blocks: SystemTextBlock[]): string {
  return blocks
    .map((b) => b.text.trim())
    .filter(Boolean)
    .join('\n\n');
}

function flattenMessageContent(content: ChatMessageParam['content']): string {
  if (typeof content === 'string') return content;
  return content.map((part) => part.text || '').join('');
}

function mapOpenAiEffort(effort: ReasoningEffort): 'low' | 'medium' | 'high' {
  return effort === 'max' ? 'high' : effort;
}

function combineAbortSignal(timeoutMs: number, signal?: AbortSignal): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([timeoutSignal, signal]) : timeoutSignal;
}

/**
 * 强容错 JSON 提取器（自动剥离 ```json 围栏、前缀说明、尾逗号与行注释；保留 `[` 截断数组防错守卫）
 */
export function extractJsonFromText<T = unknown>(raw: string): T {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;

  const tryParse = (str: string): T | null => {
    try {
      return JSON.parse(str) as T;
    } catch {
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

function buildProtocolBody(params: {
  protocol: TextLlmProtocol;
  endpoint: TextLlmEndpointConfig;
  system: SystemTextBlock[];
  messages: ChatMessageParam[];
  maxTokens?: number;
  thinkingBudget?: number;
  thinkingDisabled?: boolean;
  effort?: ReasoningEffort;
  temperature?: number;
  stream: boolean;
}): Record<string, unknown> {
  const { protocol, endpoint, system, messages, stream } = params;
  const effectiveThinkingDisabled = Boolean(params.thinkingDisabled ?? endpoint.disableThinking);

  if (protocol === 'anthropic_messages') {
    const isStep5Reasoning = /step-5/i.test(endpoint.model);
    const body: Record<string, unknown> = {
      model: endpoint.model,
      max_tokens: params.maxTokens ?? DEFAULT_MAX_OUTPUT_TOKENS,
      system: formatAnthropicSystemBlocks(system),
      messages,
      ...(stream ? { stream: true } : {}),
    };
    if (params.effort) {
      body.output_config = { effort: params.effort };
    }
    if (effectiveThinkingDisabled && !isStep5Reasoning) {
      body.thinking = { type: 'disabled' };
    } else if (params.thinkingBudget && params.thinkingBudget > 0) {
      body.thinking = { type: 'enabled', budget_tokens: params.thinkingBudget };
    }
    if (params.temperature !== undefined && !body.thinking && !params.effort) {
      body.temperature = params.temperature;
    }
    return body;
  }

  if (protocol === 'openai_chat') {
    const systemText = flattenSystemText(system);
    const chatMessages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
      ...(systemText ? [{ role: 'system' as const, content: systemText }] : []),
      ...messages.map((m) => ({ role: m.role, content: flattenMessageContent(m.content) })),
    ];
    const body: Record<string, unknown> = {
      model: endpoint.model,
      messages: chatMessages,
      ...(stream ? { stream: true, stream_options: { include_usage: true } } : {}),
    };
    if (params.maxTokens !== undefined && params.maxTokens > 0) {
      body.max_tokens = params.maxTokens;
    }
    if (effectiveThinkingDisabled) {
      body.enable_thinking = false;
    } else if (params.effort) {
      body.reasoning_effort = mapOpenAiEffort(params.effort);
    }
    if (params.temperature !== undefined && (effectiveThinkingDisabled || !params.effort)) {
      body.temperature = params.temperature;
    }
    return body;
  }

  // openai_responses
  const systemText = flattenSystemText(system);
  const input = messages.map((m) => ({
    role: m.role,
    content: flattenMessageContent(m.content),
  }));
  const body: Record<string, unknown> = {
    model: endpoint.model,
    input,
    ...(systemText ? { instructions: systemText } : {}),
    ...(stream ? { stream: true } : {}),
  };
  if (params.maxTokens !== undefined && params.maxTokens > 0) {
    body.max_output_tokens = params.maxTokens;
  }
  if (params.effort && !effectiveThinkingDisabled) {
    body.reasoning = { effort: mapOpenAiEffort(params.effort) };
  }
  if (params.temperature !== undefined && (effectiveThinkingDisabled || !params.effort)) {
    body.temperature = params.temperature;
  }
  return body;
}

function normalizeOpenAiChatUsage(raw: Record<string, unknown> | undefined): TextLlmUsage {
  const details = (raw?.prompt_tokens_details as Record<string, unknown> | undefined) || undefined;
  const cached = Number(details?.cached_tokens ?? raw?.prompt_cache_hit_tokens ?? 0) || 0;
  const promptTokens = Number(raw?.prompt_tokens || 0) || 0;
  return {
    inputTokens: Math.max(0, promptTokens - cached),
    outputTokens: Number(raw?.completion_tokens || 0) || 0,
    cacheReadTokens: cached,
    cacheCreateTokens: 0,
  };
}

function normalizeOpenAiResponsesUsage(raw: Record<string, unknown> | undefined): TextLlmUsage {
  const details = (raw?.input_tokens_details as Record<string, unknown> | undefined) || undefined;
  const cached = Number(details?.cached_tokens ?? 0) || 0;
  const inputTokens = Number(raw?.input_tokens || 0) || 0;
  return {
    inputTokens: Math.max(0, inputTokens - cached),
    outputTokens: Number(raw?.output_tokens || 0) || 0,
    cacheReadTokens: cached,
    cacheCreateTokens: 0,
  };
}

export async function callTextLlm(params: {
  endpoint: TextLlmEndpointConfig;
  system: SystemTextBlock[];
  messages: ChatMessageParam[];
  maxTokens?: number;
  thinkingBudget?: number;
  thinkingDisabled?: boolean;
  effort?: ReasoningEffort;
  temperature?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  logScope?: string;
}): Promise<{
  text: string;
  thinking: string;
  usage: TextLlmUsage;
  latencyMs: number;
  stopReason?: string | null;
}> {
  const startedAt = Date.now();
  const protocol = normalizeTextLlmProtocol(params.endpoint.protocol, 'anthropic_messages');
  const targetUrl = normalizeTextLlmUrl(params.endpoint.baseUrl, protocol);
  if (!targetUrl) {
    throw new Error('模型 Base URL 为空');
  }

  const body = buildProtocolBody({
    protocol,
    endpoint: params.endpoint,
    system: params.system,
    messages: params.messages,
    maxTokens: params.maxTokens,
    thinkingBudget: params.thinkingBudget,
    thinkingDisabled: params.thinkingDisabled,
    effort: params.effort,
    temperature: params.temperature,
    stream: false,
  });

  const scope = params.logScope || (protocol === 'anthropic_messages' ? 'anthropic' : protocol);
  let lastErr: Error | null = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (params.signal?.aborted) {
      throw new DOMException('Request aborted', 'AbortError');
    }
    try {
      const res = await loggedFetch(scope, targetUrl, {
        method: 'POST',
        headers: buildHeaders(params.endpoint, protocol, targetUrl, attempt > 0),
        body: JSON.stringify(body),
        signal: combineAbortSignal(params.timeoutMs ?? 90_000, params.signal),
      });
      if (!res.ok) {
        const errText = await res.text();
        throw new Error(`${protocol} HTTP ${res.status}: ${errText.slice(0, 320)}`);
      }
      const data = (await res.json()) as Record<string, unknown>;
      if (data.type === 'error' || data.error) {
        const errObj = data.error as { type?: string; message?: string } | undefined;
        throw new Error(
          `${protocol} error${errObj?.type ? ` (${errObj.type})` : ''}: ${errObj?.message || '上游返回错误对象'}`,
        );
      }

      if (protocol === 'anthropic_messages') {
        const stopReason = (data.stop_reason as string | null | undefined) ?? null;
        if (stopReason === 'refusal') {
          throw new Error('Anthropic refusal: 模型拒绝生成该内容');
        }
        markHostSuccess(targetUrl);
        const content = Array.isArray(data.content)
          ? (data.content as Array<{ type: string; text?: string; thinking?: string }>)
          : [];
        const text = content
          .filter((c) => c.type === 'text')
          .map((c) => c.text || '')
          .join('');
        const thinking = content
          .filter((c) => c.type === 'thinking')
          .map((c) => c.thinking || '')
          .join('');
        const u = (data.usage as Record<string, number> | undefined) || {};
        return {
          text,
          thinking,
          latencyMs: Date.now() - startedAt,
          stopReason,
          usage: {
            inputTokens: Number(u.input_tokens || 0),
            outputTokens: Number(u.output_tokens || 0),
            cacheReadTokens: Number(u.cache_read_input_tokens || 0),
            cacheCreateTokens: Number(u.cache_creation_input_tokens || 0),
          },
        };
      }

      if (protocol === 'openai_chat') {
        const choices = Array.isArray(data.choices)
          ? (data.choices as Array<{
              finish_reason?: string | null;
              message?: {
                content?: string | Array<{ type?: string; text?: string }> | null;
                reasoning_content?: string | null;
                reasoning?: string | null;
                refusal?: string | null;
              };
            }>)
          : [];
        const first = choices[0];
        const finishReason = first?.finish_reason ?? null;
        if (finishReason === 'content_filter' || first?.message?.refusal) {
          throw new Error(`OpenAI Chat refusal: ${first?.message?.refusal || '内容被安全策略拦截'}`);
        }
        markHostSuccess(targetUrl);
        const rawContent = first?.message?.content;
        const text =
          typeof rawContent === 'string'
            ? rawContent
            : Array.isArray(rawContent)
              ? rawContent.map((p) => (typeof p?.text === 'string' ? p.text : '')).join('')
              : '';
        const thinking = String(first?.message?.reasoning_content || first?.message?.reasoning || '');
        return {
          text,
          thinking,
          latencyMs: Date.now() - startedAt,
          stopReason: finishReason,
          usage: normalizeOpenAiChatUsage(data.usage as Record<string, unknown> | undefined),
        };
      }

      // openai_responses
      if (data.status === 'failed') {
        throw new Error('OpenAI Responses failed: 上游响应状态为 failed');
      }
      markHostSuccess(targetUrl);
      const topLevelText = typeof data.output_text === 'string' ? data.output_text : '';
      const useTopLevelText = topLevelText.length > 0;
      let collectedText = '';
      let thinking = '';
      const outputItems = Array.isArray(data.output)
        ? (data.output as Array<{
            type?: string;
            summary?: Array<{ type?: string; text?: string }>;
            content?: Array<{ type?: string; text?: string; refusal?: string }>;
          }>)
        : [];
      for (const item of outputItems) {
        if (item.type === 'reasoning') {
          if (Array.isArray(item.summary)) {
            thinking += item.summary.map((s) => s.text || '').join('');
          }
          if (Array.isArray(item.content)) {
            thinking += item.content.map((c) => c.text || '').join('');
          }
        } else if (item.type === 'message' && Array.isArray(item.content)) {
          for (const part of item.content) {
            if (part.type === 'refusal') {
              throw new Error(`OpenAI Responses refusal: ${part.refusal || '模型拒绝生成该内容'}`);
            }
            if (!useTopLevelText && (part.type === 'output_text' || part.type === 'text') && part.text) {
              collectedText += part.text;
            }
          }
        }
      }
      const text = useTopLevelText ? topLevelText : collectedText;
      const stopReason = typeof data.status === 'string' ? data.status : null;
      return {
        text,
        thinking,
        latencyMs: Date.now() - startedAt,
        stopReason,
        usage: normalizeOpenAiResponsesUsage(data.usage as Record<string, unknown> | undefined),
      };
    } catch (err) {
      lastErr = err instanceof Error ? err : new Error(String(err));
      if (params.signal?.aborted) break;
      const isTimeout =
        lastErr.name === 'TimeoutError' ||
        lastErr.name === 'AbortError' ||
        /timeout|aborted/i.test(lastErr.message);
      if (attempt === 0 && !isTimeout && !/HTTP 4\d\d|refusal/i.test(lastErr.message)) continue;
      break;
    }
  }
  throw lastErr || new Error(`${protocol} call failed`);
}

export async function callTextLlmJson<T>(params: {
  endpoint: TextLlmEndpointConfig;
  system: SystemTextBlock[];
  messages: ChatMessageParam[];
  maxTokens?: number;
  thinkingBudget?: number;
  thinkingDisabled?: boolean;
  effort?: ReasoningEffort;
  temperature?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  logScope?: string;
}): Promise<{ data: T; rawText: string; usage: TextLlmUsage; latencyMs: number; stopReason?: string | null }> {
  const res = await callTextLlm(params);
  try {
    const data = extractJsonFromText<T>(res.text);
    return {
      data,
      rawText: res.text,
      usage: res.usage,
      latencyMs: res.latencyMs,
      stopReason: res.stopReason,
    };
  } catch (err) {
    const baseMsg = err instanceof Error ? err.message : String(err);
    const metaInfo = [
      res.stopReason ? `stopReason=${res.stopReason}` : '',
      `chars=${res.text.length}`,
    ]
      .filter(Boolean)
      .join(', ');
    throw new Error(metaInfo ? `${baseMsg} [${metaInfo}]` : baseMsg);
  }
}

export async function streamTextLlm(params: {
  endpoint: TextLlmEndpointConfig;
  system: SystemTextBlock[];
  messages: ChatMessageParam[];
  maxTokens?: number;
  thinkingBudget?: number;
  thinkingDisabled?: boolean;
  effort?: ReasoningEffort;
  temperature?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  logScope?: string;
  onThinkingStart?: () => void;
  onThinkingDelta?: (delta: string) => void;
  onTextDelta: (delta: string) => void;
  onUsage?: (usage: TextLlmUsage, phase: 'start' | 'final') => void;
}): Promise<{
  text: string;
  thinking: string;
  thinkingMs: number;
  usage: TextLlmUsage;
  latencyMs: number;
  firstTextMs: number;
  stopReason?: string | null;
  truncatedByMaxTokens?: boolean;
}> {
  const startedAt = Date.now();
  const protocol = normalizeTextLlmProtocol(params.endpoint.protocol, 'anthropic_messages');
  const targetUrl = normalizeTextLlmUrl(params.endpoint.baseUrl, protocol);
  if (!targetUrl) {
    throw new Error('模型 Base URL 为空');
  }

  const body = buildProtocolBody({
    protocol,
    endpoint: params.endpoint,
    system: params.system,
    messages: params.messages,
    maxTokens: params.maxTokens,
    thinkingBudget: params.thinkingBudget,
    thinkingDisabled: params.thinkingDisabled,
    effort: params.effort,
    temperature: params.temperature,
    stream: true,
  });

  const res = await loggedFetch(params.logScope || 'writer_stream', targetUrl, {
    method: 'POST',
    headers: buildHeaders(params.endpoint, protocol, targetUrl, false),
    body: JSON.stringify(body),
    signal: combineAbortSignal(params.timeoutMs ?? 240_000, params.signal),
  });

  if (!res.ok || !res.body) {
    const errText = await res.text().catch(() => '');
    throw new Error(`${protocol} stream HTTP ${res.status}: ${errText.slice(0, 320)}`);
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
  let refusalDetected = false;
  let refusalDetail = '';
  let receivedTerminal = false;
  let streamCompletedNormally = false;
  const usage: TextLlmUsage = {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheCreateTokens: 0,
  };

  const pushThinking = (delta: string) => {
    if (!delta) return;
    if (!thinkingNotified) {
      thinkingNotified = true;
      thinkingStartedAt = Date.now();
      params.onThinkingStart?.();
    }
    thinking += delta;
    params.onThinkingDelta?.(delta);
  };

  const pushText = (delta: string) => {
    if (!delta) return;
    if (!firstTextMs) firstTextMs = Date.now() - startedAt;
    if (thinkingStartedAt > 0 && !thinkingEndedAt) thinkingEndedAt = Date.now();
    text += delta;
    params.onTextDelta(delta);
  };

  const processDataLine = (line: string): void => {
    if (!line.startsWith('data:')) return;
    const raw = line.slice(5).trim();
    if (!raw) return;
    if (raw === '[DONE]') {
      receivedTerminal = true;
      return;
    }

    let ev: Record<string, unknown>;
    try {
      ev = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return;
    }

    if (ev.type === 'error' || ev.error) {
      const errObj = ev.error as { type?: string; message?: string } | undefined;
      const errType = errObj?.type ? ` (${errObj.type})` : '';
      const errMsg = errObj?.message || '上游流式返回 error 事件';
      throw new Error(`${protocol} 流式中断${errType}: ${errMsg}`);
    }

    if (protocol === 'anthropic_messages') {
      if (ev.type === 'message_start') {
        const msg = ev.message as { usage?: Record<string, number> } | undefined;
        if (msg?.usage) {
          if (typeof msg.usage.input_tokens === 'number') usage.inputTokens = msg.usage.input_tokens;
          if (typeof msg.usage.cache_read_input_tokens === 'number') {
            usage.cacheReadTokens = msg.usage.cache_read_input_tokens;
          }
          if (typeof msg.usage.cache_creation_input_tokens === 'number') {
            usage.cacheCreateTokens = msg.usage.cache_creation_input_tokens;
          }
          params.onUsage?.({ ...usage }, 'start');
        }
      } else if (ev.type === 'message_delta') {
        const delta = ev.delta as { stop_reason?: string | null } | undefined;
        if (delta?.stop_reason) stopReason = delta.stop_reason;
        const evUsage = ev.usage as Record<string, number> | undefined;
        if (evUsage) {
          if (typeof evUsage.output_tokens === 'number') usage.outputTokens = evUsage.output_tokens;
          if (typeof evUsage.input_tokens === 'number') usage.inputTokens = evUsage.input_tokens;
          if (typeof evUsage.cache_read_input_tokens === 'number') {
            usage.cacheReadTokens = evUsage.cache_read_input_tokens;
          }
          if (typeof evUsage.cache_creation_input_tokens === 'number') {
            usage.cacheCreateTokens = evUsage.cache_creation_input_tokens;
          }
        }
      } else if (ev.type === 'message_stop') {
        receivedTerminal = true;
      } else if (ev.type === 'content_block_delta') {
        const delta = ev.delta as { type?: string; text?: string; thinking?: string } | undefined;
        if (delta?.type === 'thinking_delta' && delta.thinking) {
          pushThinking(delta.thinking);
        } else if (delta?.type === 'text_delta' && delta.text) {
          pushText(delta.text);
        }
      }
      return;
    }

    if (protocol === 'openai_chat') {
      const choices = Array.isArray(ev.choices)
        ? (ev.choices as Array<{
            finish_reason?: string | null;
            delta?: {
              content?: string | null;
              reasoning_content?: string | null;
              reasoning?: string | null;
              refusal?: string | null;
            };
          }>)
        : [];
      const first = choices[0];
      if (first?.delta?.refusal) {
        refusalDetected = true;
        refusalDetail += first.delta.refusal;
        stopReason = 'refusal';
      }
      if (first?.finish_reason) {
        if (first.finish_reason === 'content_filter') {
          refusalDetected = true;
        }
        stopReason = first.finish_reason;
      }
      const rDelta = first?.delta?.reasoning_content || first?.delta?.reasoning;
      if (typeof rDelta === 'string' && rDelta) {
        pushThinking(rDelta);
      }
      if (typeof first?.delta?.content === 'string' && first.delta.content) {
        pushText(first.delta.content);
      }
      if (ev.usage && typeof ev.usage === 'object') {
        const normalized = normalizeOpenAiChatUsage(ev.usage as Record<string, unknown>);
        usage.inputTokens = normalized.inputTokens;
        usage.outputTokens = normalized.outputTokens;
        usage.cacheReadTokens = normalized.cacheReadTokens;
        usage.cacheCreateTokens = normalized.cacheCreateTokens;
      }
      return;
    }

    // openai_responses
    const evType = typeof ev.type === 'string' ? ev.type : '';
    if (evType === 'response.output_text.delta' && typeof ev.delta === 'string') {
      pushText(ev.delta);
    } else if (
      (evType === 'response.reasoning_summary_text.delta' || evType === 'response.reasoning_text.delta') &&
      typeof ev.delta === 'string'
    ) {
      pushThinking(ev.delta);
    } else if (evType === 'response.refusal.delta' || evType === 'response.refusal.done') {
      refusalDetected = true;
      if (typeof ev.delta === 'string') refusalDetail += ev.delta;
      else if (typeof ev.refusal === 'string' && !refusalDetail) refusalDetail = ev.refusal;
      stopReason = 'refusal';
    } else if (evType === 'response.completed' || evType === 'response.incomplete') {
      receivedTerminal = true;
      const resp = ev.response as { status?: string; usage?: Record<string, unknown>; incomplete_details?: { reason?: string } } | undefined;
      if (evType === 'response.incomplete') {
        stopReason = resp?.incomplete_details?.reason || 'max_output_tokens';
      } else {
        stopReason = resp?.status || 'completed';
      }
      if (resp?.usage) {
        const normalized = normalizeOpenAiResponsesUsage(resp.usage);
        usage.inputTokens = normalized.inputTokens;
        usage.outputTokens = normalized.outputTokens;
        usage.cacheReadTokens = normalized.cacheReadTokens;
        usage.cacheCreateTokens = normalized.cacheCreateTokens;
      }
    } else if (evType === 'response.failed') {
      const respErr = (ev.response as { error?: { message?: string } } | undefined)?.error?.message;
      throw new Error(`OpenAI Responses 流式中断: response.failed${respErr ? ` (${respErr})` : ''}`);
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
    if (refusalDetected || stopReason === 'refusal' || stopReason === 'content_filter') {
      const reasonTag = refusalDetected && stopReason !== 'content_filter' ? 'refusal' : stopReason || 'refusal';
      const detailSuffix = refusalDetail.trim() ? `: ${refusalDetail.trim().slice(0, 160)}` : '';
      throw new Error(`主笔模型拒绝生成该回合内容 (stop_reason=${reasonTag})${detailSuffix}`);
    }
    if (!text.trim()) {
      throw new Error(
        receivedTerminal
          ? '主笔流式返回空正文（未收到任何有效正文片段）'
          : '主笔流式连接在未收到正文前提前断开',
      );
    }
    const normalStop =
      receivedTerminal ||
      stopReason === 'end_turn' ||
      stopReason === 'stop_sequence' ||
      stopReason === 'max_tokens' ||
      stopReason === 'stop' ||
      stopReason === 'length' ||
      stopReason === 'completed' ||
      stopReason === 'max_output_tokens';
    if (!normalStop) {
      throw new Error('主笔流式传输未正常结束即中断（已拦截残稿落库）');
    }
    markHostSuccess(targetUrl);
    params.onUsage?.({ ...usage }, 'final');
    const thinkingMs =
      thinkingStartedAt > 0
        ? Math.max(0, (thinkingEndedAt || Date.now()) - thinkingStartedAt)
        : 0;
    streamCompletedNormally = true;
    return {
      text,
      thinking,
      thinkingMs,
      usage,
      latencyMs: Date.now() - startedAt,
      firstTextMs: firstTextMs || Date.now() - startedAt,
      stopReason,
      truncatedByMaxTokens:
        stopReason === 'max_tokens' || stopReason === 'length' || stopReason === 'max_output_tokens',
    };
  } finally {
    if (!streamCompletedNormally) {
      await reader.cancel().catch(() => undefined);
    }
    try {
      reader.releaseLock();
    } catch {
      // ignore
    }
  }
}

export async function probeTextLlmEndpoint(params: {
  endpoint: TextLlmEndpointConfig;
  role: 'writer' | 'logic' | 'fastRewrite';
  probeLevel?: 'basic' | 'full';
}): Promise<{
  ok: boolean;
  latencyMs: number;
  message: string;
  checks: {
    basic: TextLlmProbeCheck;
    stream?: TextLlmProbeCheck;
    json?: TextLlmProbeCheck;
  };
}> {
  const { endpoint, role, probeLevel = 'basic' } = params;
  const started = Date.now();
  const basicStart = Date.now();
  let basicCheck: TextLlmProbeCheck;
  try {
    const res = await callTextLlm({
      endpoint,
      system: [],
      messages: [{ role: 'user', content: 'Reply OK' }],
      maxTokens: 64,
      thinkingDisabled: role === 'fastRewrite' ? endpoint.disableThinking : undefined,
      timeoutMs: 30_000,
      logScope: `probe_${role}`,
    });
    basicCheck = {
      ok: Boolean(res.text.trim() || res.thinking.trim()),
      latencyMs: Date.now() - basicStart,
      message: res.text.trim() || res.thinking.trim() ? '基础连通正常' : '返回为空',
    };
  } catch (err) {
    basicCheck = {
      ok: false,
      latencyMs: Date.now() - basicStart,
      message: err instanceof Error ? err.message : String(err),
    };
    return {
      ok: false,
      latencyMs: Date.now() - started,
      message: basicCheck.message,
      checks: { basic: basicCheck },
    };
  }

  if (probeLevel !== 'full') {
    return {
      ok: basicCheck.ok,
      latencyMs: basicCheck.latencyMs,
      message: basicCheck.ok ? '连通正常' : basicCheck.message,
      checks: { basic: basicCheck },
    };
  }

  if (role === 'writer') {
    const streamStart = Date.now();
    let streamCheck: TextLlmProbeCheck;
    try {
      let chunks = 0;
      const streamRes = await streamTextLlm({
        endpoint,
        system: [],
        messages: [{ role: 'user', content: 'Reply OK' }],
        maxTokens: 128,
        timeoutMs: 35_000,
        logScope: 'probe_writer_stream',
        onTextDelta: () => {
          chunks += 1;
        },
      });
      streamCheck = {
        ok: Boolean(streamRes.text.trim()) && chunks > 0,
        latencyMs: Date.now() - streamStart,
        message: chunks > 0 ? `流式正常（首字 ${streamRes.firstTextMs}ms）` : '未收到流式文本片段',
      };
    } catch (err) {
      streamCheck = {
        ok: false,
        latencyMs: Date.now() - streamStart,
        message: err instanceof Error ? err.message : String(err),
      };
    }
    const ok = basicCheck.ok && streamCheck.ok;
    return {
      ok,
      latencyMs: Date.now() - started,
      message: ok ? `连通与流式正常` : streamCheck.ok ? basicCheck.message : streamCheck.message,
      checks: { basic: basicCheck, stream: streamCheck },
    };
  }

  const jsonStart = Date.now();
  let jsonCheck: TextLlmProbeCheck;
  try {
    const jsonRes = await callTextLlmJson<Record<string, unknown>>({
      endpoint,
      system: [{ text: 'Only output valid JSON object without markdown fences.' }],
      messages: [{ role: 'user', content: 'Return {"ok":true}' }],
      maxTokens: 128,
      thinkingDisabled: role === 'fastRewrite' ? endpoint.disableThinking : undefined,
      timeoutMs: 35_000,
      logScope: `probe_${role}_json`,
    });
    const validObj = Boolean(jsonRes.data && typeof jsonRes.data === 'object' && !Array.isArray(jsonRes.data));
    jsonCheck = {
      ok: validObj,
      latencyMs: Date.now() - jsonStart,
      message: validObj ? '严格 JSON 正常' : 'JSON 解析结构不符合对象预期',
    };
  } catch (err) {
    jsonCheck = {
      ok: false,
      latencyMs: Date.now() - jsonStart,
      message: err instanceof Error ? err.message : String(err),
    };
  }
  const ok = basicCheck.ok && jsonCheck.ok;
  return {
    ok,
    latencyMs: Date.now() - started,
    message: ok ? '连通与 JSON 正常' : jsonCheck.ok ? basicCheck.message : jsonCheck.message,
    checks: { basic: basicCheck, json: jsonCheck },
  };
}
