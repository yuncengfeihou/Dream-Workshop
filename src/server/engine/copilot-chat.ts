import {
  computeMemoryPartition,
  filterL2VolumesBeforeWindow,
  findUnarchivedGapTurns,
} from '../../shared/memory-partition.js';
import { mergeTextRules } from '../../shared/text-rules.js';
import type {
  ActionIntent,
  CopilotContextSummary,
  CopilotMessageMeta,
  CopilotMessageRecord,
  CopilotPersona,
  CopilotTopicRecord,
} from '../../shared/types.js';
import { getEngineConfig, getGlobalTextRules } from '../config.js';
import type { SaveStore } from '../db/save-store.js';
import type { WorldPackStore } from '../db/worldpack.js';
import {
  DEFAULT_MAX_OUTPUT_TOKENS,
  streamAnthropicText,
  type AnthropicUsage,
} from '../llm/anthropic.js';
import type { PresetEngine } from '../preset/preset-engine.js';
import { aftermathQueue } from './aftermath-queue.js';
import { assembleCopilotPrompt } from './copilot-context.js';
import { EntityCanonicalizer } from './entity-canonicalizer.js';
import { runPass0Compiler } from './pass0-compiler.js';

export type CopilotStreamStage = 'waiting_aftermath' | 'building_context' | 'thinking' | 'streaming';

export interface CopilotTurnParams {
  saveStore: SaveStore;
  worldPack: WorldPackStore;
  presetEngine: PresetEngine;
  topicId: string;
  question: string;
  /** 已落库的问答历史（不含本轮提问，已由调用方按编辑/重试场景裁剪） */
  history: CopilotMessageRecord[];
  persona: CopilotPersona;
  unlockHiddenLore: boolean;
  deepPass0: boolean;
  signal: AbortSignal;
  onStatus: (stage: CopilotStreamStage) => void;
  onThinkingDelta?: (delta: string) => void;
  onDelta: (delta: string) => void;
  onUsage?: (usage: AnthropicUsage, phase: 'start' | 'final') => void;
}

export interface CopilotTurnResult {
  assistantMessage: CopilotMessageRecord;
  topic: CopilotTopicRecord;
  usage: AnthropicUsage;
  latencyMs: number;
  firstTextMs: number;
}

function waitForAftermathOrAbort(
  saveId: string,
  headTurnId: string,
  signal: AbortSignal,
): Promise<void> {
  if (signal.aborted) {
    return Promise.reject(new DOMException('Aborted', 'AbortError'));
  }
  return new Promise<void>((resolve, reject) => {
    let settled = false;
    const finish = (err?: unknown): void => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', onAbort);
      if (err) reject(err);
      else resolve();
    };
    const onAbort = (): void => finish(new DOMException('Aborted', 'AbortError'));
    signal.addEventListener('abort', onAbort, { once: true });
    aftermathQueue.waitForTurn(saveId, headTurnId).then(
      () => finish(),
      (err) => finish(err),
    );
  });
}

/**
 * 外置大脑单轮只读研讨：
 * 1. 先等待本回后台场记收敛（避免读到「最新正文 + 旧状态」半成品）；
 * 2. 以 copilot 模式复用 Pass 0 满血 6 层召回（零写主线库）；
 * 3. 真流式调用 logic 模型（固定深思档 logic.effort），成功/失败均落 copilot_messages。
 */
export async function runCopilotTurn(params: CopilotTurnParams): Promise<CopilotTurnResult> {
  const { saveStore, worldPack, presetEngine, topicId, question, history, signal } = params;
  const meta = saveStore.getMeta();
  const topic = saveStore.getCopilotTopic(topicId);
  if (!topic) throw new Error('外置大脑话题不存在');

  params.onStatus('waiting_aftermath');
  await waitForAftermathOrAbort(meta.id, meta.headTurnId, signal);

  params.onStatus('building_context');
  const cfg = getEngineConfig();
  const wpMeta = worldPack.getMeta();
  const preset = presetEngine.get(meta.presetId) || presetEngine.list()[0] || null;
  const allWpEntities = worldPack.listEntities();
  const canonicalizer = new EntityCanonicalizer({
    entities: allWpEntities,
    state: saveStore.getInitialState(),
  });
  const lineageTurns = saveStore.getLineageTurns(meta.headTurnId);
  const state = saveStore.projectStateAt(meta.headTurnId, wpMeta, (n) =>
    canonicalizer.canonicalizeName(n),
  );
  const partition = computeMemoryPartition(lineageTurns, {
    minWindowTurns: cfg.retrieval.windowMinTurns,
    batchSize: cfg.retrieval.windowBatchSize,
  });
  const textRules = mergeTextRules(getGlobalTextRules(), preset?.textRules, wpMeta.textRules);
  const compiled = await runPass0Compiler({
    worldPack,
    meta: wpMeta,
    saveStore,
    state,
    lineageTurns,
    actionIntent: { text: question, directorMode: 'turbo' } as ActionIntent,
    l1WindowTurnIds: partition.windowTurnIds,
    mode: 'copilot',
    unlockHiddenLore: params.unlockHiddenLore,
    deepPass0: params.deepPass0,
    textRules,
    signal,
  });

  const l2Volumes = saveStore.getLineageL2Volumes(meta.headTurnId);
  const effectiveVolumes = filterL2VolumesBeforeWindow(l2Volumes, partition.windowTurns);
  const gapTurns = findUnarchivedGapTurns(lineageTurns, effectiveVolumes, partition.windowTurns);
  const gapMemMap =
    gapTurns.length > 0
      ? new Map(
          saveStore
            .getFloorMemoriesByTurnIds(
              gapTurns.filter((t) => t.turnIndex > 0).map((t) => t.id),
              { includeDeleted: true },
            )
            .map((m) => [m.turnId, m]),
        )
      : new Map();
  const gapBridgeTurns = gapTurns.map((turn) => ({ turn, memory: gapMemMap.get(turn.id) }));

  const constantEntities = allWpEntities
    .filter((e) => e.constant || e.activationPolicy === 'always')
    .filter((e) => params.unlockHiddenLore || e.minPhase <= state.world.phase);
  const prompt = assembleCopilotPrompt({
    meta: wpMeta,
    constantEntities,
    preset,
    state,
    l2Volumes,
    windowTurns: partition.windowTurns,
    gapBridgeTurns,
    compiled,
    history,
    question,
    persona: params.persona,
    unlockHiddenLore: params.unlockHiddenLore,
    textRules,
  });

  const endpoint = cfg.logic;
  const contextSummary: CopilotContextSummary = {
    activatedEntities: compiled.activatedEntities.length,
    recalledMemories: compiled.recalledMemories.length,
    openLoops: compiled.activeOpenLoops.length,
    currentRegion: compiled.currentRegion,
    routingMode: compiled.routingMode,
    memoryMethod: compiled.memoryMethod,
    queryRewriteMode: compiled.queryRewriteMode,
    pass0Ms: compiled.latencyMs,
  };
  const baseMeta: Omit<CopilotMessageMeta, 'usage' | 'layerSummary' | 'latencyMs' | 'firstTextMs'> = {
    persona: params.persona,
    unlockHiddenLore: params.unlockHiddenLore,
    deepPass0: params.deepPass0,
    model: endpoint.model,
    context: contextSummary,
  };

  params.onStatus('streaming');
  let streamedFirstText = false;
  try {
    const result = await streamAnthropicText({
      endpoint,
      system: prompt.systemBlocks,
      messages: prompt.messages,
      // 经验铁律：内置思考与正式回答共享 max_tokens，严禁压小导致思考吃干截断正文
      maxTokens: DEFAULT_MAX_OUTPUT_TOKENS,
      effort: endpoint.effort,
      timeoutMs: endpoint.timeoutMs || 300_000,
      signal,
      onThinkingStart: () => params.onStatus('thinking'),
      onThinkingDelta: params.onThinkingDelta,
      onTextDelta: (delta) => {
        if (!streamedFirstText) {
          streamedFirstText = true;
          params.onStatus('streaming');
        }
        params.onDelta(delta);
      },
      onUsage: params.onUsage,
    });
    const assistantMessage = saveStore.appendCopilotMessage({
      topicId,
      anchorTurnId: meta.headTurnId,
      role: 'assistant',
      content: result.text,
      thinkingText: result.thinking || undefined,
      thinkingMs: result.thinkingMs || undefined,
      meta: {
        ...baseMeta,
        latencyMs: result.latencyMs,
        firstTextMs: result.firstTextMs,
        usage: { ...result.usage },
        layerSummary: prompt.layerSummary,
      },
    });
    return {
      assistantMessage,
      topic: saveStore.getCopilotTopic(topicId)!,
      usage: result.usage,
      latencyMs: result.latencyMs,
      firstTextMs: result.firstTextMs,
    };
  } catch (err) {
    if (signal.aborted) throw err;
    const message = err instanceof Error ? err.message : String(err);
    let errorMessage: CopilotMessageRecord | null = null;
    try {
      errorMessage = saveStore.appendCopilotMessage({
        topicId,
        anchorTurnId: meta.headTurnId,
        role: 'error',
        content: '',
        meta: {
          ...baseMeta,
          error: message,
        },
      });
    } catch {
      // 存档可能已被删除；保留原始异常
    }
    const wrapped = new Error(message) as Error & { copilotMessage?: CopilotMessageRecord | null };
    wrapped.copilotMessage = errorMessage;
    throw wrapped;
  }
}