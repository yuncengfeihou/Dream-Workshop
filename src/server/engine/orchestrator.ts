import { analyzeProseMetrics } from '../../shared/calendar.js';
import {
  computeMemoryPartition,
  filterL2VolumesBeforeWindow,
  findUnarchivedGapTurns,
} from '../../shared/memory-partition.js';
import { mergeTextRules } from '../../shared/text-rules.js';
import type {
  ActionIntent,
  DirectorMode,
  RouterProviderKind,
  TurnInspectLayerSummary,
  TurnInspectPromptSegment,
  TurnInspectSnapshot,
  TurnSSEEvent,
} from '../../shared/types.js';
import { getEngineConfig, getGlobalTextRules } from '../config.js';
import type { SaveStore } from '../db/save-store.js';
import type { WorldPackStore } from '../db/worldpack.js';
import type { PresetEngine } from '../preset/preset-engine.js';
import { aftermathQueue } from './aftermath-queue.js';
import { EntityCanonicalizer } from './entity-canonicalizer.js';
import {
  buildEpistemicMatrix,
  runPass0Compiler,
  supplementLiveEntitiesForPresentNames,
  type CompiledTurnContext,
} from './pass0-compiler.js';
import { normalizeDirectorMode, runPass1Director } from './pass1-director.js';
import { runPass2WriterStream } from './pass2-writer.js';
import { runPass3Aftermath } from './pass3-aftermath.js';
import { TurnTrace, type TraceHandle } from './turn-trace.js';

/** 玩家在回合落库前关闭页面 / 断开 SSE：管线主动中止，既省 token 也不落库玩家没看到的回合 */
export class TurnAbortedError extends Error {
  constructor() {
    super('客户端已断开，回合在落库前中止');
    this.name = 'TurnAbortedError';
  }
}

/**
 * 造梦工坊 v0.4.2+ 全自动流式编排总线：
 * - 单一真源 computeMemoryPartition 对齐 6→12 黄金滑窗与 L2 卷宗（含开场白）
 * - Pass 0：输入改写 + 4 路召回（向量/摘要FTS/正文FTS/实体）+ Rerank/Jev 终审 + 档案路由与目录编译
 * - Pass 1：默认 turbo 0ms 直通；可选 deep 三幕分镜
 * - Pass 2：spark-x2.6 流式纯正文直出 + P1.0 诊断快照（含实时步骤轨迹）落库 + prose_done 即刻交付
 * - Pass 3：Per-Save 带锁串行后台队列（turnId + proseVersion 乐观锁 + AbortController + EntityCanonicalizer）
 */
function buildInspectSnapshot(params: {
  turnId: string;
  turnIndex: number;
  createdAt: number;
  directorMode: DirectorMode;
  compiled: CompiledTurnContext;
  pass1Ms: number;
  pass2FirstTokenMs: number;
  pass2TotalMs: number;
  tokenUsage: TurnInspectSnapshot['tokenUsage'];
  layerSummary: TurnInspectLayerSummary;
  promptSegments: TurnInspectPromptSegment[];
  trace: TurnTrace;
}): TurnInspectSnapshot {
  const { compiled } = params;
  return {
    turnId: params.turnId,
    turnIndex: params.turnIndex,
    createdAt: params.createdAt,
    directorMode: params.directorMode,
    routingMode: compiled.routingMode,
    routerProvider: compiled.routerProvider,
    currentRegion: compiled.currentRegion || undefined,
    memoryRerankMode: compiled.memoryRerankMode,
    memoryMethod: compiled.memoryMethod,
    queryRewriteMode: compiled.queryRewriteMode,
    rewrittenQueries: compiled.rewrittenQueries,
    needsLongTermRecall: compiled.needsLongTermRecall,
    presentCharacterHints: compiled.presentCharacterHints,
    timings: {
      pass0Ms: compiled.latencyMs,
      queryRewriteMs: compiled.queryRewriteMs,
      memorySearchMs: compiled.memorySearchMs,
      pass1Ms: params.pass1Ms,
      pass2FirstTokenMs: params.pass2FirstTokenMs,
      pass2TotalMs: params.pass2TotalMs,
    },
    tokenUsage: params.tokenUsage,
    layerSummary: params.layerSummary,
    activatedEntities: compiled.entityDiagnostics.filter((e) => e.activated),
    candidateEntities: compiled.entityDiagnostics.filter((e) => !e.activated).slice(0, 24),
    recalledMemories: compiled.memoryDiagnostics.filter((m) => m.selected),
    candidateMemories: compiled.memoryDiagnostics.filter((m) => !m.selected).slice(0, 24),
    activeOpenLoopsCount: compiled.activeOpenLoops.length,
    relationsCount: compiled.activeRelations.length,
    promptSegments: params.promptSegments,
    trace: params.trace.list(),
    notices: params.trace.getNotices(),
  };
}
export interface TurnPipelineParams {
  worldPack: WorldPackStore;
  saveStore: SaveStore;
  presetEngine: PresetEngine;
  actionIntent: ActionIntent;
  emit: (ev: TurnSSEEvent) => void;
  /** 为 true 时 prose_done 即刻返回解锁输入，Pass 3 在后台串行队列执行；默认 false 供 CLI/回归脚本同步等待 */
  backgroundAftermath?: boolean;
  /** 可选覆盖项（供 A/B 基准脚本切换路由器） */
  routerProviderOverride?: RouterProviderKind;
  /** 外部中止信号（SSE 断开）；仅在回合落库前生效 */
  signal?: AbortSignal;
}

class TurnPipelineGate {
  private readonly tails = new Map<string, Promise<void>>();
  private readonly activeControllers = new Map<string, Set<AbortController>>();

  public isBusy(saveId: string): boolean {
    return this.tails.has(saveId);
  }

  public registerController(saveId: string, controller: AbortController): () => void {
    let set = this.activeControllers.get(saveId);
    if (!set) {
      set = new Set();
      this.activeControllers.set(saveId, set);
    }
    set.add(controller);
    return () => {
      set?.delete(controller);
      if (set && set.size === 0) {
        this.activeControllers.delete(saveId);
      }
    };
  }

  public async run<T>(saveId: string, signal: AbortSignal | undefined, fn: () => Promise<T>): Promise<T> {
    const prev = this.tails.get(saveId) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const nextTail = prev.then(() => gate);
    this.tails.set(saveId, nextTail);

    await prev;
    try {
      if (signal?.aborted) {
        throw new TurnAbortedError();
      }
      return await fn();
    } finally {
      release();
      if (this.tails.get(saveId) === nextTail) {
        this.tails.delete(saveId);
      }
    }
  }

  public async abortAndWaitForSave(saveId: string): Promise<void> {
    const controllers = this.activeControllers.get(saveId);
    if (controllers) {
      for (const c of controllers) {
        c.abort();
      }
    }
    while (true) {
      const tail = this.tails.get(saveId);
      if (!tail) return;
      await tail.catch(() => undefined);
      if (this.tails.get(saveId) === tail) {
        this.tails.delete(saveId);
        return;
      }
    }
  }
}

export const turnPipelineGate = new TurnPipelineGate();

export async function executeTurnPipeline(params: TurnPipelineParams): Promise<void> {
  const saveId = params.saveStore.getMeta().id;
  return turnPipelineGate.run(saveId, params.signal, async () => {
    const internalCtrl = new AbortController();
    const unregister = turnPipelineGate.registerController(saveId, internalCtrl);
    const onExternalAbort = () => internalCtrl.abort();
    if (params.signal?.aborted) {
      internalCtrl.abort();
    } else {
      params.signal?.addEventListener('abort', onExternalAbort, { once: true });
    }
    const trace = new TurnTrace(params.emit, { saveId });
    try {
      await runTurnPipeline({ ...params, signal: internalCtrl.signal }, trace);
    } catch (err) {
      trace.failRunning(err);
      throw err;
    } finally {
      params.signal?.removeEventListener('abort', onExternalAbort);
      unregister();
    }
  });
}

async function runTurnPipeline(params: TurnPipelineParams, trace: TurnTrace): Promise<void> {
  const {
    worldPack,
    saveStore,
    presetEngine,
    actionIntent,
    emit,
    backgroundAftermath = false,
    routerProviderOverride,
    signal,
  } = params;
  const throwIfAborted = (): void => {
    if (signal?.aborted) throw new TurnAbortedError();
  };
  const pipelineStartedAt = Date.now();
  const saveMeta = saveStore.getMeta();
  const wpMeta = worldPack.getMeta();
  const allWpEntities = worldPack.listEntities();
  const preset = presetEngine.get(saveMeta.presetId) || presetEngine.list()[0];
  if (!preset) throw new Error('未找到可用叙事预设，请先导入或创建预设。');

  let parentTurnId = saveMeta.headTurnId;
  if (actionIntent.regenerateOfTurnId) {
    // 重续某回时，立即作废该回尚未落盘的后台场记
    aftermathQueue.cancelForTurn(saveMeta.id, actionIntent.regenerateOfTurnId);
    const targetTurn = saveStore.getTurn(actionIntent.regenerateOfTurnId);
    if (!targetTurn || !targetTurn.parentId) {
      throw new Error('无法重骰序幕或不存在的回合');
    }
    parentTurnId = targetTurn.parentId;
  }

  // 优雅等待该存档全部在途场记（含非头回合重抽）收敛，确保 stateBefore 与 FloorMemory 最新
  try {
    await aftermathQueue.waitForSaveIdle(saveMeta.id, signal);
  } catch (err) {
    if (signal?.aborted) throw new TurnAbortedError();
    throw err;
  }
  throwIfAborted();

  const canonicalizer = new EntityCanonicalizer({
    entities: allWpEntities,
    state: saveStore.getInitialState(),
  });
  const lineageTurns = saveStore.getLineageTurns(parentTurnId);
  const stateBefore = saveStore.projectStateAt(parentTurnId, wpMeta, (n) =>
    canonicalizer.canonicalizeName(n),
  );
  // 深谋导演归一化须复用 stateBefore 中后天建档的野生/晋升 NPC 主键
  const runtimeCanonicalizer = new EntityCanonicalizer({
    entities: allWpEntities,
    state: stateBefore,
  });
  const retrievalCfg = getEngineConfig().retrieval;
  const partition = computeMemoryPartition(lineageTurns, {
    minWindowTurns: retrievalCfg.windowMinTurns,
    batchSize: retrievalCfg.windowBatchSize,
  });
  const { windowTurns, windowTurnIds } = partition;
  const effectiveDirectorMode = normalizeDirectorMode(actionIntent.directorMode);
  const textRules = mergeTextRules(getGlobalTextRules(), preset.textRules, wpMeta.textRules);

  // ==================== Pass 0（确定性状态 + Jev 图谱路由 + 游玩历史记忆精排） ====================
  const compiled = await runPass0Compiler({
    worldPack,
    meta: wpMeta,
    saveStore,
    state: stateBefore,
    lineageTurns,
    actionIntent,
    l1WindowTurnIds: windowTurnIds,
    routerProviderOverride,
    textRules,
    signal,
    trace,
  });
  throwIfAborted();
  emit({
    event: 'pass0_done',
    data: {
      activatedLore: compiled.activatedEntities.map((e) => e.comment),
      recalledMemories: compiled.recalledMemories.length,
      activeOpenLoops: compiled.activeOpenLoops.length,
      memoryMethod: compiled.memoryMethod,
      presentHints: compiled.presentCharacterHints,
      latencyMs: compiled.latencyMs,
      mode: compiled.routingMode,
    },
  });

  // ==================== Pass 1（turbo 0ms 瞬时直通；deep 一键启用深谋导演） ====================
  const directorStep =
    effectiveDirectorMode === 'deep'
      ? trace.begin('p1.director', 'pass1', '深谋导演', '推演高潮节拍与各方算计…')
      : undefined;
  const directorRes = await runPass1Director({
    meta: wpMeta,
    preset,
    presetEngine,
    state: stateBefore,
    compiled,
    recentTurns: windowTurns,
    actionIntent,
    allEntities: allWpEntities,
    currentRegion: compiled.currentRegion,
    canonicalizeName: (n) => runtimeCanonicalizer.canonicalizeName(n),
    signal,
  });
  const { sheet: directorSheet, latencyMs: pass1Ms, directorMode } = directorRes;
  if (directorStep) {
    if (directorRes.degraded) {
      directorStep.degraded('深谋导演异常，已降级为极速两段式直通', directorRes.degradedReason);
    } else {
      directorStep.done(`${pass1Ms}ms`);
    }
  } else {
    trace.skipped('p1.director', 'pass1', '导演分镜', '极速模式：0ms 直通，不额外调用导演模型');
  }
  emit({
    event: 'pass1_done',
    data: { directorSheet, latencyMs: pass1Ms, directorMode },
  });
  throwIfAborted();

  // 若深谋导演调整了本场实际在场名单，立即同步重算 Pass 2 的信息差防火墙与在场关系网，消除半步错位
  let effectiveCompiled: CompiledTurnContext = compiled;
  if (directorSheet.generatedBy === 'deep_director') {
    const p1List = directorSheet.presentCharacters;
    const p0Set = new Set(compiled.presentCharacterHints);
    const sameSet =
      p1List.length === compiled.presentCharacterHints.length && p1List.every((n) => p0Set.has(n));
    if (!sameSet) {
      const syncedRelations = worldPack.getRelationsForNames(p1List, stateBefore.world.phase, 24);
      const syncedRelationsText =
        syncedRelations.length > 0
          ? `【本场在场人物结构化关系网（1-hop 联查）】\n${syncedRelations
              .map((r) => `- ${r.fromName} ↔ ${r.toName} [${r.relationType}]：${r.description}`)
              .join('\n')}`
          : '';
      const syncedEpistemicText = buildEpistemicMatrix(
        stateBefore,
        p1List,
        compiled.mentionedContextNames || [],
      );
      const supplemented = supplementLiveEntitiesForPresentNames({
        presentList: p1List,
        compiled,
        allEntities: allWpEntities,
        state: stateBefore,
        meta: wpMeta,
        mentionedContextNames: compiled.mentionedContextNames || [],
      });
      effectiveCompiled = {
        ...compiled,
        presentCharacterHints: p1List,
        activeRelations: syncedRelations,
        relationsText: syncedRelationsText,
        epistemicMatrixText: syncedEpistemicText,
        liveEntitiesText: supplemented.liveEntitiesText,
        activatedEntities: supplemented.activatedEntities,
        activatedEntityIds: supplemented.activatedEntityIds,
      };
    }
  }

  // ==================== Pass 2（主笔流式纯正文直出） ====================
  const constantEntities = worldPack
    .listEntities({ phase: stateBefore.world.phase, includeConstant: true })
    .filter((e) => e.constant || e.activationPolicy === 'always');
  const l2Volumes = saveStore.getLineageL2Volumes(parentTurnId);
  const effectiveVolumes = filterL2VolumesBeforeWindow(l2Volumes, windowTurns);
  const gapTurns = findUnarchivedGapTurns(lineageTurns, effectiveVolumes, windowTurns);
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
  let writeStep: TraceHandle | undefined;
  let streamedChars = 0;
  let lastReportedChars = 0;
  const promptStep = trace.begin('p2.prompt', 'pass2', '组装主笔 Prompt', '分层拼装 L0 冷区 / L1 滑窗 / L2 热区…');

  const writerRes = await runPass2WriterStream({
    meta: wpMeta,
    constantEntities,
    preset,
    presetEngine,
    state: stateBefore,
    l2Volumes,
    windowTurns,
    gapBridgeTurns,
    compiled: effectiveCompiled,
    directorSheet,
    actionIntent,
    signal,
    onPromptReady: ({ layerSummary, promptSegmentsCount, promptSegments }) => {
      promptStep.done(`${promptSegmentsCount} 段 · 约 ${layerSummary.totalEstTokens.toLocaleString()} tokens`, [
        `L0 冷区：~${layerSummary.l0ColdEstTokens.toLocaleString()} tok`,
        `L0 卷宗：~${layerSummary.l0VolumesEstTokens.toLocaleString()} tok`,
        `L1 滑窗：${layerSummary.l1WindowTurns} 回 · ~${layerSummary.l1WindowEstTokens.toLocaleString()} tok`,
        `L2 热区：~${layerSummary.l2HotEstTokens.toLocaleString()} tok`,
      ]);
      writeStep = trace.begin('p2.write', 'pass2', '主笔写作', '已发送请求，等待首字…');
      const liveSnapshot = buildInspectSnapshot({
        turnId: 'streaming',
        turnIndex: (lineageTurns[lineageTurns.length - 1]?.turnIndex ?? 0) + 1,
        createdAt: Date.now(),
        directorMode,
        compiled: effectiveCompiled,
        pass1Ms,
        pass2FirstTokenMs: 0,
        pass2TotalMs: 0,
        tokenUsage: {
          writerInputTokens: 0,
          writerCacheReadTokens: 0,
          writerCacheCreateTokens: 0,
          writerOutputTokens: 0,
        },
        layerSummary,
        promptSegments,
        trace,
      });
      emit({
        event: 'context_ready',
        data: {
          layerSummary,
          promptSegmentsCount,
          timings: {
            pass0Ms: compiled.latencyMs,
            queryRewriteMs: compiled.queryRewriteMs,
            memorySearchMs: compiled.memorySearchMs,
            pass1Ms,
          },
          snapshot: liveSnapshot,
        },
      });
    },
    onUsage: (usage) => {
      const total =
        usage.inputTokens + usage.cacheReadTokens + usage.cacheCreateTokens + usage.outputTokens;
      if (total <= 0) return;
      emit({
        event: 'usage_update',
        data: {
          inputTokens: usage.inputTokens,
          cacheReadTokens: usage.cacheReadTokens,
          cacheCreateTokens: usage.cacheCreateTokens,
          outputTokens: usage.outputTokens,
        },
      });
    },
    onThinkingStart: () => {
      writeStep?.update('主笔斟酌笔法与短句节奏…');
    },
    onThinkingDelta: (delta) => {
      emit({ event: 'thinking_delta', data: { text: delta } });
    },
    onTextDelta: (delta) => {
      streamedChars += delta.length;
      if (lastReportedChars === 0 || streamedChars - lastReportedChars >= 400) {
        lastReportedChars = streamedChars;
        writeStep?.update(`出字中…已 ${streamedChars} 字`);
      }
      emit({ event: 'prose_delta', data: { text: delta } });
    },
  });
  writeStep?.done(
    `${writerRes.proseText.length} 字 · 首字 ${(writerRes.firstTextMs / 1000).toFixed(1)}s · 总 ${(writerRes.latencyMs / 1000).toFixed(1)}s · 输出 ${writerRes.usage.outputTokens} tok`,
  );
  if (writerRes.truncatedByMaxTokens) {
    trace.addNotice({
      level: 'warn',
      stage: 'Pass 2 · 主笔正文生成',
      title: '本轮输出触及 max_tokens 上限，结尾可能被截断',
      detail: `stopReason=${writerRes.stopReason || 'max_tokens'}；如结尾未收束，建议重骰或调整模型 maxTokens。`,
    });
  }
  throwIfAborted();

  const proseStats = analyzeProseMetrics(writerRes.proseText);
  const newTurn = saveStore.appendTurn({
    parentId: parentTurnId,
    branchId: saveMeta.activeBranchId,
    userInput: actionIntent.text,
    actionIntent: { ...actionIntent, directorMode },
    proseText: writerRes.proseText,
    thinkingText: writerRes.thinkingText || undefined,
    thinkingMs: writerRes.thinkingMs || undefined,
    directorSheet,
    activatedLoreIds: effectiveCompiled.activatedEntityIds,
    metrics: {
      directorMode,
      pass0JevMs: effectiveCompiled.latencyMs,
      pass1DirectorMs: pass1Ms,
      pass2WriterMs: writerRes.latencyMs,
      pass2FirstTokenMs: writerRes.firstTextMs,
      writerInputTokens: writerRes.usage.inputTokens,
      writerCacheReadTokens: writerRes.usage.cacheReadTokens,
      writerCacheCreateTokens: writerRes.usage.cacheCreateTokens,
      writerOutputTokens: writerRes.usage.outputTokens,
      proseChars: proseStats.proseChars,
      activatedLoreCount: effectiveCompiled.activatedEntities.length,
      recalledMemoryCount: effectiveCompiled.recalledMemories.length,
      activeOpenLoopsCount: effectiveCompiled.activeOpenLoops.length,
      memoryRerankMode: effectiveCompiled.memoryRerankMode,
      queryRewriteMode: effectiveCompiled.queryRewriteMode,
      queryRewriteMs: effectiveCompiled.queryRewriteMs,
      memorySearchMs: effectiveCompiled.memorySearchMs,
      totalTurnMs: Date.now() - pipelineStartedAt,
      layerSummary: writerRes.promptDiagnostics.layerSummary,
      promptSegmentsCount: writerRes.promptDiagnostics.promptSegments.length,
    },
  });

  saveStore.saveRoutingScores(newTurn.id, effectiveCompiled.routingScores);

  const inspectSnapshot = buildInspectSnapshot({
    turnId: newTurn.id,
    turnIndex: newTurn.turnIndex,
    createdAt: newTurn.createdAt,
    directorMode,
    compiled: effectiveCompiled,
    pass1Ms,
    pass2FirstTokenMs: writerRes.firstTextMs,
    pass2TotalMs: writerRes.latencyMs,
    tokenUsage: {
      writerInputTokens: writerRes.usage.inputTokens,
      writerCacheReadTokens: writerRes.usage.cacheReadTokens,
      writerCacheCreateTokens: writerRes.usage.cacheCreateTokens,
      writerOutputTokens: writerRes.usage.outputTokens,
    },
    layerSummary: writerRes.promptDiagnostics.layerSummary,
    promptSegments: writerRes.promptDiagnostics.promptSegments,
    trace,
  });
  saveStore.saveTurnInspectSnapshot(newTurn.id, inspectSnapshot);

  // 正文即刻交付玩家阅读！backgroundAftermath=true 时前端 0ms 解锁输入/编辑/分叉
  emit({
    event: 'prose_done',
    data: { turn: newTurn, state: stateBefore, aftermathQueued: backgroundAftermath },
  });

  // ==================== Pass 3（Per-Save 带锁串行后台队列 + 乐观锁 + EntityCanonicalizer） ====================
  let aftermathResult: Awaited<ReturnType<typeof runPass3Aftermath>> | null = null;
  const jobPromise = aftermathQueue.enqueue({
    saveId: saveMeta.id,
    turnId: newTurn.id,
    proseVersion: newTurn.proseVersion,
    task: async (signal) => {
      aftermathResult = await runPass3Aftermath({
        meta: wpMeta,
        worldPackEntities: allWpEntities,
        preset,
        presetEngine,
        saveStore,
        stateBeforeTurn: stateBefore,
        compiled: effectiveCompiled,
        turn: newTurn,
        actionIntent,
        directorSheet,
        expectedProseVersion: newTurn.proseVersion,
        signal,
        onStage: (stage) => aftermathQueue.setStage(saveMeta.id, newTurn.id, stage),
        onNotice: (notice) => aftermathQueue.addNotice(saveMeta.id, newTurn.id, notice),
      });
    },
  });

  if (backgroundAftermath) {
    // 后台继续收敛，SSE 流即刻结束释放前端交互锁
    return;
  }

  await jobPromise;
  if (aftermathResult && !(aftermathResult as { aborted?: boolean }).aborted) {
    const res = aftermathResult as Awaited<ReturnType<typeof runPass3Aftermath>>;
    emit({
      event: 'aftermath_done',
      data: {
        turnId: newTurn.id,
        events: res.events,
        options: res.options,
        guardrailAlerts: res.guardrailAlerts,
        state: res.newState,
        floorMemorySummary: res.floorMemorySummary,
        l2VolumeCreated: res.l2VolumeCreated,
      },
    });
  }
}
