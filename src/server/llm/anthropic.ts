import type { ReasoningEffort } from '../../shared/types.js';
import {
  callTextLlm,
  callTextLlmJson,
  DEFAULT_MAX_OUTPUT_TOKENS,
  extractJsonFromText,
  streamTextLlm,
  type ChatMessageParam,
  type SystemTextBlock,
  type TextLlmEndpointConfig,
  type TextLlmUsage,
} from './text-llm.js';

export {
  DEFAULT_MAX_OUTPUT_TOKENS,
  extractJsonFromText,
  type ChatMessageParam,
  type SystemTextBlock,
};

export type AnthropicEndpointConfig = TextLlmEndpointConfig;
export type AnthropicUsage = TextLlmUsage;

export async function callAnthropicText(params: {
  endpoint: AnthropicEndpointConfig;
  system: SystemTextBlock[];
  messages: ChatMessageParam[];
  maxTokens?: number;
  thinkingBudget?: number;
  thinkingDisabled?: boolean;
  effort?: ReasoningEffort;
  temperature?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
}) {
  return callTextLlm({
    ...params,
    endpoint: { ...params.endpoint, protocol: params.endpoint.protocol ?? 'anthropic_messages' },
  });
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
  return callTextLlmJson<T>({
    ...params,
    endpoint: { ...params.endpoint, protocol: params.endpoint.protocol ?? 'anthropic_messages' },
  });
}

export async function streamAnthropicText(params: {
  endpoint: AnthropicEndpointConfig;
  system: SystemTextBlock[];
  messages: ChatMessageParam[];
  maxTokens?: number;
  thinkingBudget?: number;
  effort?: ReasoningEffort;
  timeoutMs?: number;
  signal?: AbortSignal;
  onThinkingStart?: () => void;
  onThinkingDelta?: (delta: string) => void;
  onTextDelta: (delta: string) => void;
  onUsage?: (usage: AnthropicUsage, phase: 'start' | 'final') => void;
}) {
  return streamTextLlm({
    ...params,
    endpoint: { ...params.endpoint, protocol: params.endpoint.protocol ?? 'anthropic_messages' },
  });
}
