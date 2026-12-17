import {
  computeMemoryPartition,
  filterL2VolumesBeforeWindow,
  findUnarchivedGapTurns,
} from '../../shared/memory-partition.js';
import {
  applyTextRules,
  createStreamingControlTagFilter,
  mergeTextRules,
} from '../../shared/text-rules.js';
import type {
  ActionIntent,
  CopilotContextSummary,
  CopilotMessageMeta,
  CopilotMessageRecord,
  CopilotPersona,
  CopilotTopicRecord,
} from '../../shared/types.js';
import { getEngineConfig, getGlobalTextRules } from '../config.js';
import { RevisionConflictError, type SaveStore } from '../db/save-store.js';
import type { WorldPackStore } from '../db/worldpack.js';
import {
  DEFAULT_MAX_OUTPUT_TOKENS,
  streamTextLlm,
  type TextLlmUsage,
} from '../llm/text-llm.js';
import type { PresetEngine } from '../preset/preset-engine.js';
import { aftermathQueue, type AftermathQueueManager } from './aftermath-queue.js';
import { buildSharedContextFrame } from './context/context-frame.js';
import { assembleCopilotPrompt } from './copilot-context.js';
import { runCopilotMultiHopProbe, type CopilotMultiHopProbeResult } from './copilot-deep-probe.js';
import { isHeavyThinkingModel } from './recall-escape-hatch.js';
import { saveMutationCoordinator, type SaveMutationCoordinator } from './orchestrator.js';
import { runPass0Compiler, type CompiledTurnContext } from './pass0-compiler.js';

export type CopilotStreamStage =
  | 'waiting_aftermath'
  | 'building_context'
  | 'deep_probing'
  | 'thinking'
  | 'streaming';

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
  customRolePrompt?: string;
  deepPass0: boolean;
  expectedRevision?: number;
  signal: AbortSignal;
  onStatus: (stage: CopilotStreamStage) => void;
  onThinkingDelta?: (delta: string) => void;
  onDelta: (delta: string) => void;
  onUsage?: (usage: TextLlmUsage, phase: 'start' | 'final') => void;
  coordinator?: SaveMutationCoordinator;
  aftermathQueue?: AftermathQueueManager;
}

export interface CopilotTurnResult {
  assistantMessage: CopilotMessageRecord;
  topic: CopilotTopicRecord;
  usage: TextLlmUsage;
  latencyMs: number;
  firstTextMs: number;
}

/**
 * 将 Copilot 多跳取证结果合入 Pass 0 编译产物（俯仰同源合并逻辑，供路由与回归测试共用）：
 * - 已有 Pass 0 无损全文不得被多跳较短/截断正文覆盖；
 * - 仅统计实际新增召回或新升级为无损全文的唯一回合数，避免重复只命中 Pass 0 已含内容时虚报。
 */
export function mergeCopilotDeepProbeEvidence(
  compiled: CompiledTurnContext,
  probe: CopilotMultiHopProbeResult,
): number {
  const knownTurnIds = new Set(compiled.recalledMemories.map((memory) => memory.turnId));
  const improvedTurnIds = new Set<string>();
  for (const memory of probe.recovered) {
    if (knownTurnIds.has(memory.turnId)) continue;
    knownTurnIds.add(memory.turnId);
    improvedTurnIds.add(memory.turnId);
    compiled.recalledMemories.push(memory);
  }
  for (const [turnId, payload] of probe.fullProseByTurnId.entries()) {
    const existing = compiled.fullProseByTurnId.get(turnId);
    if (existing && existing.proseText.trim().length >= payload.proseText.length) continue;
    const hadFullProse = Boolean(existing);
    compiled.fullProseByTurnId.set(turnId, payload);
    if (!hadFullProse) improvedTurnIds.add(turnId);
  }
  for (const [turnId, snippets] of probe.proseSnippetsByTurnId.entries()) {
    const previous = compiled.proseSnippetsByTurnId.get(turnId) || [];
    compiled.proseSnippetsByTurnId.set(turnId, [...new Set([...previous, ...snippets])]);
  }
  return improvedTurnIds.size;
}

/**
 * 外置大脑单轮只读研讨：
 * 1. 先等待本回后台场记收敛（避免读到「最新正文 + 旧状态」半成品）；
 * 2. 以 copilot 模式复用 Pass 0 满血 6 层召回（零写主线库）；
 * 3. 真流式调用 logic 模型（固定深思档 logic.effort），成功/失败均落 copilot_messages。
 */
export async function runCopilotTurn(params: CopilotTurnParams): Promise<CopilotTurnResult> {
  const { saveStore, worldPack, presetEngine, topicId, question, history } = params;
  const meta = saveStore.getMeta();
  const baselineRevision = params.expectedRevision ?? meta.timelineRevision;
  if (meta.timelineRevision !== baselineRevision) {
    throw new RevisionConflictError(
      `时间线已变更（期望 revision=${baselineRevision}，当前=${meta.timelineRevision}）`,
      meta.timelineRevision,
    );
  }
  const topic = saveStore.getCopilotTopic(topicId);
  if (!topic) throw new Error('外置大脑话题不存在');

  const coordinator = params.coordinator ?? saveMutationCoordinator;
  const queue = params.aftermathQueue ?? aftermathQueue;
  const internalCtrl = new AbortController();
  let resolveDone!: () => void;
  const donePromise = new Promise<void>((resolve) => {
    resolveDone = resolve;
  });
  const unregisterAbort = coordinator.registerCopilotAbort(
    meta.id,
    internalCtrl,
    donePromise,
  );
  const onExternalAbort = () => internalCtrl.abort();
  if (params.signal.aborted) {
    internalCtrl.abort();
  } else {
    params.signal.addEventListener('abort', onExternalAbort, { once: true });
  }
  const signal = internalCtrl.signal;

  try {
    params.onStatus('waiting_aftermath');
    await queue.waitForSaveIdle(meta.id, signal);

    const metaAfterWait = saveStore.getMeta();
    if (metaAfterWait.timelineRevision !== baselineRevision) {
      throw new RevisionConflictError(
        `时间线已变更（期望 revision=${baselineRevision}，当前=${metaAfterWait.timelineRevision}）`,
        metaAfterWait.timelineRevision,
      );
    }
    const baselineContentRevision = metaAfterWait.contentRevision;

    params.onStatus('building_context');
    const cfg = getEngineConfig();
    const preset =
      presetEngine.resolveForSave(metaAfterWait.presetId, {
        worldPackId: metaAfterWait.worldPackId,
        worldPackDefaultPresetId: worldPack.getMeta().defaultPresetId,
      })?.preset || null;
    const frame = buildSharedContextFrame({
      saveStore,
      worldPack,
      targetTurnId: metaAfterWait.headTurnId,
      presetTextRules: preset?.textRules,
      unlockHiddenLore: params.unlockHiddenLore,
    });
    const {
      wpMeta,
      allWpEntities,
      lineageTurns,
      state,
      partition,
      l2Volumes,
      gapBridgeTurns,
      constantEntities,
      demotedAlwaysEntities,
      textRules,
    } = frame;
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

    let deepProbeSummary: Partial<CopilotContextSummary> = {};
    if (signal.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    const deepProbeAvailable =
      Boolean(cfg.fastRewrite.apiKey) && !isHeavyThinkingModel(cfg.fastRewrite);
    if (
      params.deepPass0 === true &&
      cfg.retrieval.enableAgenticEscapeHatch &&
      deepProbeAvailable &&
      saveStore.countEligibleLineageFloorMemories(metaAfterWait.headTurnId, partition.windowTurnIds) >
        cfg.retrieval.smallPoolDirectJevLimit
    ) {
      params.onStatus('deep_probing');
      const windowStartTurnIndex = partition.windowTurns.length > 0
        ? Math.min(...partition.windowTurns.map((turn) => turn.turnIndex))
        : undefined;
      const focusEntities = [...new Set([
        ...compiled.presentCharacterHints,
        ...compiled.activatedEntities.slice(0, 12).map((entity) => entity.comment),
      ])];
      const probe = await runCopilotMultiHopProbe({
        saveStore,
        headTurnId: metaAfterWait.headTurnId,
        l1WindowTurnIds: partition.windowTurnIds,
        aliasGroups: compiled.aliasGroups ?? {
          termToGroup: new Map(),
          entitySurfaceSpans: [],
          canonicalByTerm: new Map(),
        },
        protagonistName: state.protagonist.name.trim() || wpMeta.protagonistName,
        sanitizeForPrompt: (text) => applyTextRules(text, textRules, 'for_prompt'),
        windowStartTurnIndex,
        question,
        focusEntities,
        signal,
        jevCardMaxChars: cfg.retrieval.jevCardMaxChars,
      });
      const deepProbeRecovered = mergeCopilotDeepProbeEvidence(compiled, probe);
      deepProbeSummary = {
        deepProbeHops: probe.hops,
        deepProbeRecovered,
        deepProbeMs: probe.latencyMs,
        deepProbeDegraded: probe.degraded,
      };
    }
    if (signal.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    const metaAfterProbe = saveStore.getMeta();
    if (metaAfterProbe.timelineRevision !== baselineRevision) {
      throw new RevisionConflictError(
        `深度考据期间主线时间线已变更（期望 revision=${baselineRevision}，当前=${metaAfterProbe.timelineRevision}）`,
        metaAfterProbe.timelineRevision,
      );
    }
    if (metaAfterProbe.contentRevision !== baselineContentRevision) {
      throw new RevisionConflictError(
        `深度考据期间存档内容已变更（期望 contentRevision=${baselineContentRevision}，当前=${metaAfterProbe.contentRevision}），已取消过期回复落库`,
        metaAfterProbe.timelineRevision,
      );
    }

    const prompt = assembleCopilotPrompt({
      meta: wpMeta,
      constantEntities,
      demotedAlwaysEntities,
      allEntities: allWpEntities,
      protagonistPersona: frame.protagonistPersona,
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
      customRolePrompt: params.customRolePrompt,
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
      ...deepProbeSummary,
    };
    const baseMeta: Omit<CopilotMessageMeta, 'usage' | 'layerSummary' | 'latencyMs' | 'firstTextMs'> = {
      persona: params.persona,
      unlockHiddenLore: params.unlockHiddenLore,
      deepPass0: params.deepPass0,
      model: endpoint.model,
      context: contextSummary,
    };

    const streamStartedAt = Date.now();
    let thinkingStarted = false;
    let thinkingStartedAt = 0;
    let thinkingEndedAt = 0;
    let nativeThinkingLength = 0;
    let tagThinkingBuffer = '';
    let firstProseMs = 0;
    let streamedFirstText = false;

    const emitThinkingStartOnce = () => {
      if (!thinkingStarted) {
        thinkingStarted = true;
        thinkingStartedAt = Date.now();
        params.onStatus('thinking');
      }
    };

    const emitThinkingChunk = (delta: string, source: 'native' | 'tag') => {
      if (!delta) return;
      emitThinkingStartOnce();
      if (source === 'native') {
        nativeThinkingLength += delta.length;
        params.onThinkingDelta?.(delta);
      } else {
        const prefix = tagThinkingBuffer.length === 0 && nativeThinkingLength > 0 ? '\n\n---\n\n' : '';
        const out = prefix + delta;
        tagThinkingBuffer += out;
        params.onThinkingDelta?.(out);
      }
    };

    const emitProseDelta = (clean: string) => {
      if (!clean) return;
      if (!streamedFirstText && clean.trim()) {
        streamedFirstText = true;
        firstProseMs = Date.now() - streamStartedAt;
        if (thinkingStartedAt > 0 && !thinkingEndedAt) {
          thinkingEndedAt = Date.now();
        }
        params.onStatus('streaming');
      }
      params.onDelta(clean);
    };

    const streamFilter = createStreamingControlTagFilter({
      onThinkingDelta: (delta) => emitThinkingChunk(delta, 'tag'),
    });

    try {
      const result = await streamTextLlm({
        endpoint,
        system: prompt.systemBlocks,
        messages: prompt.messages,
        // 经验铁律：内置思考与正式回答共享 max_tokens，严禁压小导致思考吃干截断正文
        maxTokens: DEFAULT_MAX_OUTPUT_TOKENS,
        effort: endpoint.effort,
        timeoutMs: endpoint.timeoutMs || 300_000,
        signal,
        onThinkingStart: () => emitThinkingStartOnce(),
        onThinkingDelta: (delta) => emitThinkingChunk(delta, 'native'),
        onTextDelta: (delta) => {
          const clean = streamFilter.push(delta);
          if (clean) emitProseDelta(clean);
        },
        onUsage: params.onUsage,
      });
      const flushedDelta = streamFilter.flush();
      if (flushedDelta) emitProseDelta(flushedDelta);

      const cleaned = applyTextRules(result.text, textRules, 'on_store');
      if (!cleaned.trim()) {
        const leakedControlTags = result.text.trim().length > 0;
        throw new Error(
          leakedControlTags
            ? '外置大脑回复经净化规则清洗后为空（模型疑似仅输出了思考链或控制标签），已拦截落库，请重试'
            : '外置大脑返回空回复，已拦截落库，请重试',
        );
      }

      const combinedThinking =
        result.thinking && tagThinkingBuffer
          ? `${result.thinking}${tagThinkingBuffer}`
          : result.thinking || tagThinkingBuffer.trim();
      const effectiveThinkingMs =
        thinkingStartedAt > 0
          ? Math.max(result.thinkingMs, Math.max(0, (thinkingEndedAt || Date.now()) - thinkingStartedAt))
          : result.thinkingMs;

      if (signal.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      const metaBeforeCommit = saveStore.getMeta();
      if (metaBeforeCommit.timelineRevision !== baselineRevision) {
        throw new RevisionConflictError(
          `对话期间主线时间线已变更（期望 revision=${baselineRevision}，当前=${metaBeforeCommit.timelineRevision}）`,
          metaBeforeCommit.timelineRevision,
        );
      }
      if (metaBeforeCommit.contentRevision !== baselineContentRevision) {
        throw new RevisionConflictError(
          `对话期间存档内容已变更（期望 contentRevision=${baselineContentRevision}，当前=${metaBeforeCommit.contentRevision}），已取消过期回复落库`,
          metaBeforeCommit.timelineRevision,
        );
      }

      const assistantMessage = saveStore.appendCopilotMessage({
        topicId,
        anchorTurnId: metaBeforeCommit.headTurnId,
        role: 'assistant',
        content: cleaned,
        thinkingText: combinedThinking || undefined,
        thinkingMs: effectiveThinkingMs || undefined,
        meta: {
          ...baseMeta,
          latencyMs: result.latencyMs,
          firstTextMs: firstProseMs || result.firstTextMs,
          usage: { ...result.usage },
          layerSummary: prompt.layerSummary,
        },
      });
      return {
        assistantMessage,
        topic: saveStore.getCopilotTopic(topicId)!,
        usage: result.usage,
        latencyMs: result.latencyMs,
        firstTextMs: firstProseMs || result.firstTextMs,
      };
    } catch (err) {
      if (signal.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      if (err instanceof RevisionConflictError) throw err;
      const message = err instanceof Error ? err.message : String(err);
      let errorMessage: CopilotMessageRecord | null = null;
      try {
        const latestMeta = saveStore.getMeta();
        if (
          latestMeta.timelineRevision === baselineRevision &&
          latestMeta.contentRevision === baselineContentRevision
        ) {
          errorMessage = saveStore.appendCopilotMessage({
            topicId,
            anchorTurnId: latestMeta.headTurnId,
            role: 'error',
            content: '',
            meta: {
              ...baseMeta,
              error: message,
            },
          });
        }
      } catch {
        // 存档可能已被删除或回滚；保留原始异常
      }
      const wrapped = new Error(message) as Error & { copilotMessage?: CopilotMessageRecord | null };
      wrapped.copilotMessage = errorMessage;
      throw wrapped;
    }
  } finally {
    params.signal.removeEventListener('abort', onExternalAbort);
    resolveDone();
    unregisterAbort();
  }
}