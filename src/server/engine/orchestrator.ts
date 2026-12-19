import { analyzeProseMetrics } from '../../shared/calendar.js';
import {
  computeMemoryPartition,
  filterL2VolumesBeforeWindow,
  findUnarchivedGapTurns,
} from '../../shared/memory-partition.js';
import { compileStateEffectsToEvents } from '../../shared/state-effects.js';
import { mergeTextRules } from '../../shared/text-rules.js';
import type {
  ActionIntent,
  DirectorBeatSheet,
  DirectorMode,
  DomainEventPayload,
  LiveWorldState,
  RouterProviderKind,
  SkillExecutionDecision,
  StoredDomainEvent,
  TurnInspectLayerSummary,
  TurnInspectPromptSegment,
  TurnInspectSnapshot,
  TurnSSEEvent,
  WorldPackEntity,
  WorldPackMeta,
} from '../../shared/types.js';
import { getEngineConfig, getGlobalTextRules } from '../config.js';
import {
  RevisionConflictError,
  type DomainEventWriteInput,
  type SaveStore,
} from '../db/save-store.js';
import type { WorldPackStore } from '../db/worldpack.js';
import type { PresetEngine } from '../preset/preset-engine.js';
import { aftermathQueue, type AftermathQueueManager } from './aftermath-queue.js';
import { buildSharedContextFrame } from './context/context-frame.js';
import { resolveStickyCurrentRegion } from './context/entity-gate.js';
import { reconcileDeepDirectorCast } from './context/entity-renderer.js';
import { computeSaveLiveDiagnostics } from './context/live-diagnostics.js';
import {
  applyPluginStateOpsToProjection,
  budgetPluginStatesForInjection,
  buildWorldExtensionContextText,
  normalizePluginStateOps,
  sanitizeInheritedActionIntent,
} from './context/user-state-validation.js';
import type { ProjectedPluginState } from '../../shared/plugin-types.js';
import type { EngineEventBus } from '../plugins/event-bus.js';
import type { PluginTaskEpochManager } from '../plugins/task-epoch.js';
import { stepDirectorOnTurn } from './context/story-director.js';
import { EntityCanonicalizer, WorldEntityCanonicalizer } from './entity-canonicalizer.js';
import { projectSaveStateWithIdentity } from './opening-state.js';
import { runPass0Compiler, type CompiledTurnContext } from './pass0-compiler.js';
import type { InjectedRecallMemory } from '../llm/retrieval.js';
import {
  normalizeDirectorMode,
  resolveExplicitSkillDecision,
  runPass1Director,
} from './pass1-director.js';
import { runPass2WriterStream } from './pass2-writer.js';
import { runPass3Aftermath } from './pass3-aftermath.js';
import { projectWorldState } from './state-projector.js';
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
export function buildTurnInspectSnapshot(params: {
  turnId: string;
  turnIndex: number;
  createdAt: number;
  directorMode: DirectorMode;
  presetId?: string;
  presetName?: string;
  writerModel?: string;
  writerProtocol?: import('../../shared/types.js').TextLlmProtocol;
  compiled: CompiledTurnContext;
  pass1Ms: number;
  pass2FirstTokenMs: number;
  pass2TotalMs: number;
  tokenUsage: TurnInspectSnapshot['tokenUsage'];
  layerSummary: TurnInspectLayerSummary;
  promptSegments: TurnInspectPromptSegment[];
  trace: TurnTrace;
  injectedMemories?: InjectedRecallMemory[];
  pluginContexts?: TurnInspectSnapshot['pluginContexts'];
}): TurnInspectSnapshot {
  const { compiled } = params;
  const injectedByTurn = new Map((params.injectedMemories || []).map((item) => [item.turnId, item]));
  const injectedByMemory = new Map((params.injectedMemories || []).map((item) => [item.memoryId, item]));
  const recalledMemories: TurnInspectSnapshot['recalledMemories'] = [];
  const selectedNotInjected: TurnInspectSnapshot['recalledMemories'] = [];
  const candidateMemories: TurnInspectSnapshot['recalledMemories'] = [];
  const matchedInjected = new Set<string>();
  for (const memory of compiled.memoryDiagnostics) {
    const injected = injectedByMemory.get(memory.memoryId) || injectedByTurn.get(memory.turnId);
    if (injected) {
      matchedInjected.add(injected.turnId);
      recalledMemories.push({
        ...memory,
        injected: true,
        deliveryMode: injected.deliveryMode,
        source: injected.source,
        ...(injected.deliveryMode === 'snippet_card' ? { snippets: injected.snippets } : {}),
      });
    } else {
      const detail = { ...memory, injected: false };
      if (memory.selected) selectedNotInjected.push(detail);
      else candidateMemories.push(detail);
    }
  }
  for (const injected of params.injectedMemories || []) {
    if (matchedInjected.has(injected.turnId)) continue;
    const memory = compiled.recalledMemories.find((item) => item.turnId === injected.turnId);
    if (!memory) continue;
    recalledMemories.push({
      memoryId: injected.memoryId,
      turnId: injected.turnId,
      turnIndex: memory.turnIndex,
      eraDate: memory.eraDate,
      location: memory.location,
      summary: memory.summary,
      selected: true,
      injected: true,
      source: injected.source,
      deliveryMode: injected.deliveryMode,
      ...(injected.deliveryMode === 'snippet_card' ? { snippets: injected.snippets } : {}),
      reason: 'Pass 2 实际注入',
    });
  }
  candidateMemories.unshift(...selectedNotInjected);
  recalledMemories.sort((a, b) => a.turnIndex - b.turnIndex);
  return {
    turnId: params.turnId,
    turnIndex: params.turnIndex,
    createdAt: params.createdAt,
    directorMode: params.directorMode,
    ...(params.presetId ? { presetId: params.presetId } : {}),
    ...(params.presetName ? { presetName: params.presetName } : {}),
    ...(params.writerModel ? { writerModel: params.writerModel } : {}),
    ...(params.writerProtocol ? { writerProtocol: params.writerProtocol } : {}),
    routingMode: compiled.routingMode,
    routerProvider: compiled.routerProvider,
    currentRegion: compiled.currentRegion || undefined,
    memoryRerankMode: compiled.memoryRerankMode,
    memoryMethod: compiled.memoryMethod,
    queryRewriteMode: compiled.queryRewriteMode,
    rewrittenQueries: compiled.rewrittenQueries,
    needsLongTermRecall: compiled.needsLongTermRecall,
    presentCharacterHints: compiled.presentCharacterHints,
    stateRelevanceDiagnostics: compiled.stateRelevanceDiagnostics,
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
    excludedEntityDiagnostics: compiled.excludedEntityDiagnostics,
    recalledMemories,
    candidateMemories: candidateMemories.slice(0, 24 + selectedNotInjected.length),
    activeOpenLoopsCount: compiled.activeOpenLoops.length,
    relationsCount: compiled.activeRelations.length,
    directiveEvaluations: compiled.directiveEvaluations,
    promptSegments: params.promptSegments,
    ...(params.pluginContexts && params.pluginContexts.length > 0
      ? { pluginContexts: params.pluginContexts }
      : {}),
    trace: params.trace.list(),
    notices: params.trace.getNotices(),
  };
}

/**
 * 按严格四段因果序构造回合诞生 layer=0 领域事件：
 * ① preTurnResolvedDirectiveIds → ② triggeredOnceDirectiveIds（+ 8B-lite onFireEffects）
 * → ③ 显式按钮技能扣费 → ④ stagedStateEvents（layer=0, source='user_edit'）
 */
export function buildTurnBirthEventsSegmented(params: {
  preTurnResolvedDirectiveIds: string[];
  triggeredOnceDirectiveIds: string[];
  skillDecision: SkillExecutionDecision;
  actionIntent: ActionIntent;
  wpMeta: WorldPackMeta;
  charCanonicalizer: EntityCanonicalizer;
  weCanonicalizer: WorldEntityCanonicalizer;
  protagonistName?: string;
}): {
  stage123Events: DomainEventWriteInput[];
  stage4Events: DomainEventWriteInput[];
  allEvents: DomainEventWriteInput[];
} {
  const {
    preTurnResolvedDirectiveIds,
    triggeredOnceDirectiveIds,
    skillDecision: sd,
    actionIntent,
    wpMeta,
    charCanonicalizer,
    weCanonicalizer,
    protagonistName,
  } = params;
  const stage123Events: DomainEventWriteInput[] = [];
  const directiveById = new Map((wpMeta.storyDirectives || []).map((d) => [d.id, d]));

  // ① 回合前已满足 resolvedCondition 的自动核销
  for (const directiveId of preTurnResolvedDirectiveIds || []) {
    stage123Events.push({
      source: 'system_rule',
      layer: 0,
      payload: {
        type: 'DIRECTIVE_STATE_CHANGED',
        directiveId,
        status: 'resolved',
        note: '回合前条件满足自动核销',
      },
    });
  }

  // ② 本回首次触发的 once / until_resolved 指令，紧随单点写入其 onFireEffects（统一 layer=0, source='system_rule'）
  for (const directiveId of triggeredOnceDirectiveIds || []) {
    stage123Events.push({
      source: 'system_rule',
      layer: 0,
      payload: {
        type: 'DIRECTIVE_STATE_CHANGED',
        directiveId,
        status: 'fired',
        note: '回合启用自动记为已触发',
      },
    });
    const dir = directiveById.get(directiveId);
    if (dir && dir.lifecycle !== 'persistent' && Array.isArray(dir.onFireEffects) && dir.onFireEffects.length > 0) {
      const compiledEffects = compileStateEffectsToEvents(dir.onFireEffects, {
        meta: wpMeta,
        canonicalizeCharacter: (n) => charCanonicalizer.canonicalizeName(n),
        canonicalizeWorldEntity: (k, n) => weCanonicalizer.canonicalizeName(k, n),
        defaultReason: `指令「${dir.title}」首次触发自动结算`,
        protagonistName,
      });
      for (const effPayload of compiledEffects) {
        stage123Events.push({
          source: 'system_rule',
          layer: 0,
          payload: effPayload,
        });
      }
    }
  }

  // ③ 显式按钮发动技能的确定性资源扣减（带结构化 skillId）
  if (
    sd.allowed &&
    sd.skillId &&
    sd.cost > 0 &&
    sd.costMeterKey &&
    actionIntent.explicitSkill?.skillId &&
    actionIntent.explicitSkill.skillId === sd.skillId
  ) {
    stage123Events.push({
      source: 'system_rule',
      layer: 0,
      payload: {
        type: 'METER_CHANGED',
        scope: 'protagonist',
        meterKey: sd.costMeterKey,
        delta: -sd.cost,
        skillId: sd.skillId,
        reason: `按钮主动触发技能「${sd.skillLabel || sd.skillId}」`,
      },
    });
  }

  // ④ 扩展面板随回合原子绑定的 stagedStateEvents（layer=0 随回合诞生固化，source='user_edit' 绕过只读/休眠限制，严禁 DIRECTIVE_STATE_CHANGED）
  const stage4Events: DomainEventWriteInput[] = [];
  for (const rawEv of actionIntent.stagedStateEvents || []) {
    if (rawEv.type === 'DIRECTIVE_STATE_CHANGED') continue;
    const canonicalized = weCanonicalizer.canonicalizeEvent(
      charCanonicalizer.canonicalizeEvent(rawEv),
    );
    stage4Events.push({
      source: 'user_edit',
      layer: 0,
      payload: canonicalized,
    });
  }

  return {
    stage123Events,
    stage4Events,
    allEvents: [...stage123Events, ...stage4Events],
  };
}

function computeBirthLiveDiagnostics(params: {
  saveStore: SaveStore;
  turnId: string;
  stateAfterBirth: LiveWorldState;
  wpMeta: WorldPackMeta;
  allWpEntities: WorldPackEntity[];
}) {
  const { saveStore, turnId, stateAfterBirth, wpMeta, allWpEntities } = params;
  const initSt = saveStore.getInitialState();
  const currentRegion = resolveStickyCurrentRegion({
    currentLocation: stateAfterBirth.world.location,
    currentWorldRegion: stateAfterBirth.world.region,
    worldEntities: stateAfterBirth.worldEntities,
    meta: wpMeta,
    allEntities: allWpEntities,
    locationHistory: saveStore.getLineageLocationHistory(turnId),
    initialLocation: initSt.world.location,
    initialRegion: initSt.world.region,
  }).region;
  return computeSaveLiveDiagnostics({
    state: stateAfterBirth,
    wpMeta,
    allEntities: allWpEntities,
    currentRegion,
  });
}
export interface TurnPipelineParams {
  worldPack: WorldPackStore;
  saveStore: SaveStore;
  presetEngine: PresetEngine;
  actionIntent: ActionIntent;
  emit: (ev: TurnSSEEvent) => void;
  /** 可选期望 revision（防止客户端过期提交） */
  expectedRevision?: number;
  /** 普通提交默认清稿；微件直发传 false 保留输入框与单轮纸条。 */
  clearDraft?: boolean;
  /** 为 true 时 prose_done 即刻返回解锁输入，Pass 3 在后台串行队列执行；默认 false 供 CLI/回归脚本同步等待 */
  backgroundAftermath?: boolean;
  /** 可选覆盖项（供 A/B 基准脚本切换路由器） */
  routerProviderOverride?: RouterProviderKind;
  /** 外部中止信号（SSE 断开）；仅在回合落库前生效 */
  signal?: AbortSignal;
  /** 可选注入互斥协调器与后台场记队列（供隔离测试使用） */
  coordinator?: SaveMutationCoordinator;
  aftermathQueue?: AftermathQueueManager;
  /** 当前启用的应用插件集合（undefined=不过滤，仅兼容直接调用编排器的旧测试；HTTP 路径始终传入） */
  enabledPluginIds?: Set<string>;
  /** 可选生命周期事件总线与插件任务纪元管理器（由 SaveLifecycleService 注入） */
  eventBus?: EngineEventBus;
  taskEpoch?: PluginTaskEpochManager;
  /** 覆盖重续提交后清理被级联删除的媒体文件回调 */
  onRemovedMediaFiles?: (files: string[]) => void;
}

export interface RegeneratePipelineParams {
  worldPack: WorldPackStore;
  saveStore: SaveStore;
  presetEngine: PresetEngine;
  targetTurnId: string;
  directorMode?: DirectorMode;
  directorNote?: string;
  expectedRevision?: number;
  emit: (ev: TurnSSEEvent) => void;
  backgroundAftermath?: boolean;
  routerProviderOverride?: RouterProviderKind;
  signal?: AbortSignal;
  coordinator?: SaveMutationCoordinator;
  aftermathQueue?: AftermathQueueManager;
  enabledPluginIds?: Set<string>;
  eventBus?: EngineEventBus;
  taskEpoch?: PluginTaskEpochManager;
  onRemovedMediaFiles?: (files: string[]) => void;
}

export class SaveBusyError extends Error {
  public readonly code = 'SAVE_BUSY';
  public readonly operation: string;

  constructor(saveId: string, operation: string) {
    super(`存档当前正在执行「${operation}」，请稍后再试 (save=${saveId})`);
    this.name = 'SaveBusyError';
    this.operation = operation;
  }
}

export class SaveMutationCoordinator {
  private readonly activeOperations = new Map<string, string>();
  private readonly activePromises = new Map<string, Promise<unknown>>();
  private readonly activeControllers = new Map<string, Set<AbortController>>();
  private readonly copilotEntries = new Map<string, Set<{ controller: AbortController; done?: Promise<void> }>>();

  public isBusy(saveId: string): boolean {
    return this.activeOperations.has(saveId);
  }

  public getActiveOperation(saveId: string): string | null {
    return this.activeOperations.get(saveId) || null;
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

  public registerCopilotAbort(saveId: string, controller: AbortController, done?: Promise<void>): () => void {
    let set = this.copilotEntries.get(saveId);
    if (!set) {
      set = new Set();
      this.copilotEntries.set(saveId, set);
    }
    const entry = { controller, done };
    set.add(entry);
    return () => {
      set?.delete(entry);
      if (set && set.size === 0) {
        this.copilotEntries.delete(saveId);
      }
    };
  }

  public abortCopilotForSave(saveId: string): void {
    const set = this.copilotEntries.get(saveId);
    if (!set) return;
    for (const entry of set) {
      entry.controller.abort();
    }
  }

  public async abortAndWaitCopilotForSave(saveId: string): Promise<void> {
    const set = this.copilotEntries.get(saveId);
    if (!set) return;
    const entries = [...set];
    for (const entry of entries) {
      entry.controller.abort();
    }
    const waits = entries.map((e) => e.done).filter((p): p is Promise<void> => Boolean(p));
    if (waits.length > 0) {
      await Promise.allSettled(waits);
    }
  }

  public async runExclusive<T>(
    saveId: string,
    label: string,
    signal: AbortSignal | undefined,
    fn: () => Promise<T>,
  ): Promise<T> {
    if (this.activeOperations.has(saveId)) {
      throw new SaveBusyError(saveId, this.activeOperations.get(saveId)!);
    }
    if (signal?.aborted) {
      throw new TurnAbortedError();
    }
    this.activeOperations.set(saveId, label);
    const runPromise = (async () => fn())();
    this.activePromises.set(saveId, runPromise);
    try {
      return await runPromise;
    } finally {
      this.activeOperations.delete(saveId);
      if (this.activePromises.get(saveId) === runPromise) {
        this.activePromises.delete(saveId);
      }
    }
  }

  public async run<T>(saveId: string, signal: AbortSignal | undefined, fn: () => Promise<T>): Promise<T> {
    return this.runExclusive(saveId, '生成回合', signal, fn);
  }

  public async abortAndWaitForSave(saveId: string): Promise<void> {
    const copilotWait = this.abortAndWaitCopilotForSave(saveId);
    const controllers = this.activeControllers.get(saveId);
    if (controllers) {
      for (const c of controllers) {
        c.abort();
      }
    }
    aftermathQueue.cancelAllForSave(saveId);
    const inflight = this.activePromises.get(saveId);
    if (inflight) {
      await inflight.catch(() => undefined);
    }
    await copilotWait;
    await aftermathQueue.waitForSaveIdle(saveId);
  }
}

export const saveMutationCoordinator = new SaveMutationCoordinator();
export const turnPipelineGate = saveMutationCoordinator;

function wrapManagedSignal(
  saveId: string,
  externalSignal: AbortSignal | undefined,
  coordinator: SaveMutationCoordinator = saveMutationCoordinator,
): { signal: AbortSignal; cleanup: () => void } {
  const internalCtrl = new AbortController();
  const unregister = coordinator.registerController(saveId, internalCtrl);
  const onExternalAbort = () => internalCtrl.abort();
  if (externalSignal?.aborted) {
    internalCtrl.abort();
  } else {
    externalSignal?.addEventListener('abort', onExternalAbort, { once: true });
  }
  return {
    signal: internalCtrl.signal,
    cleanup: () => {
      externalSignal?.removeEventListener('abort', onExternalAbort);
      unregister();
    },
  };
}

function publishPipelineFailure(
  eventBus: EngineEventBus | undefined,
  saveStore: SaveStore,
  operation: 'append' | 'replace',
  err: unknown,
): void {
  if (!eventBus) return;
  const errName =
    typeof err === 'object' && err !== null ? (err as { name?: string }).name : undefined;
  const aborted = err instanceof TurnAbortedError || errName === 'AbortError';
  let saveId: string | undefined;
  try {
    saveId = saveStore.getMeta().id;
  } catch {
    saveId = undefined;
  }
  eventBus.publish({
    type: aborted ? 'turn.aborted' : 'turn.failed',
    ...(saveId ? { saveId } : {}),
    payload: {
      operation,
      ...(aborted ? {} : { error: err instanceof Error ? err.message : String(err) }),
    },
  });
}

export async function executeTurnPipeline(params: TurnPipelineParams): Promise<void> {
  const saveId = params.saveStore.getMeta().id;
  const coordinator = params.coordinator ?? saveMutationCoordinator;
  return coordinator.runExclusive(saveId, '推进回合', params.signal, async () => {
    const { signal, cleanup } = wrapManagedSignal(saveId, params.signal, coordinator);
    const trace = new TurnTrace(params.emit, { saveId });
    try {
      await runAppendTurnPipeline({ ...params, signal }, trace);
    } catch (err) {
      trace.failRunning(err);
      publishPipelineFailure(params.eventBus, params.saveStore, 'append', err);
      throw err;
    } finally {
      cleanup();
    }
  });
}

export async function executeRegeneratePipeline(params: RegeneratePipelineParams): Promise<void> {
  const saveId = params.saveStore.getMeta().id;
  const coordinator = params.coordinator ?? saveMutationCoordinator;
  return coordinator.runExclusive(saveId, '重续回合', params.signal, async () => {
    const { signal, cleanup } = wrapManagedSignal(saveId, params.signal, coordinator);
    const trace = new TurnTrace(params.emit, { saveId });
    try {
      await runRegenerateTurnPipeline({ ...params, signal }, trace);
    } catch (err) {
      trace.failRunning(err);
      publishPipelineFailure(params.eventBus, params.saveStore, 'replace', err);
      throw err;
    } finally {
      cleanup();
    }
  });
}

async function generateTurnFromParent(
  params: {
    worldPack: WorldPackStore;
    saveStore: SaveStore;
    presetEngine: PresetEngine;
    parentTurnId: string;
    actionIntent: ActionIntent;
    emit: (ev: TurnSSEEvent) => void;
    routerProviderOverride?: RouterProviderKind;
    signal?: AbortSignal;
    pipelineStartedAt: number;
    enabledPluginIds?: Set<string>;
  },
  trace: TurnTrace,
) {
  const {
    worldPack,
    saveStore,
    presetEngine,
    parentTurnId,
    actionIntent: rawActionIntent,
    emit,
    routerProviderOverride,
    signal,
    pipelineStartedAt,
    enabledPluginIds,
  } = params;
  const throwIfAborted = (): void => {
    if (signal?.aborted) throw new TurnAbortedError();
  };
  throwIfAborted();

  // 按 enabledPluginIds 过滤禁用/删除插件的上下文贡献与状态操作（P9）；
  // 徽章与已发生判定记录保留，仅阻断新的自动上下文注入与状态写入。
  const actionIntent: ActionIntent = { ...rawActionIntent };
  if (enabledPluginIds) {
    if (rawActionIntent.extensionContexts) {
      const filteredContexts = rawActionIntent.extensionContexts.filter(
        (x) => !(x.source === 'application_plugin' && !enabledPluginIds.has(x.extensionId)),
      );
      if (filteredContexts.length > 0) actionIntent.extensionContexts = filteredContexts;
      else delete actionIntent.extensionContexts;
    }
    if (rawActionIntent.pluginStateOps) {
      const opsRes = normalizePluginStateOps(rawActionIntent.pluginStateOps, { enabledPluginIds });
      if (opsRes.ok && opsRes.ops.length > 0) actionIntent.pluginStateOps = opsRes.ops;
      else delete actionIntent.pluginStateOps;
    }
  }

  const saveMeta = saveStore.getMeta();
  const wpDefaultPresetId = worldPack.getMeta().defaultPresetId;
  const resolvedPreset = presetEngine.resolveForSave(saveMeta.presetId, {
    worldPackId: saveMeta.worldPackId,
    worldPackDefaultPresetId: wpDefaultPresetId,
  });
  const preset = resolvedPreset?.preset;
  if (!preset) throw new Error('未找到可用叙事预设，请先导入或创建预设。');
  if (resolvedPreset?.fallbackFromPresetId) {
    trace.addNotice({
      level: 'warn',
      stage: '写作预设',
      title: '存档原绑定预设已删除，已临时回退',
      detail: `原预设 ${resolvedPreset.fallbackFromPresetId} 不存在，本轮按「${preset.name}」(${preset.id}) 运行，原存档记录保持不变。`,
    });
  }

  const frame = buildSharedContextFrame({
    saveStore,
    worldPack,
    targetTurnId: parentTurnId,
    presetTextRules: preset.textRules,
  });
  const {
    wpMeta,
    allWpEntities,
    lineageTurns,
    state: stateBefore,
    canonicalizer: runtimeCanonicalizer,
    worldEntityCanonicalizer,
    windowTurns,
    windowTurnIds,
    l2Volumes,
    gapBridgeTurns,
    constantEntities,
    demotedAlwaysEntities,
    textRules,
    protagonistPersona,
  } = frame;
  const effectiveDirectorMode = normalizeDirectorMode(actionIntent.directorMode);

  const motifLoopModule = preset.modules.find((item) => item.id === 'native_post_no_motif_loop');
  const effectiveActionRepeatBlacklist =
    motifLoopModule && motifLoopModule.enabled === false
      ? []
      : preset.spec?.actionRepeatBlacklist;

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
    actionRepeatBlacklist: effectiveActionRepeatBlacklist,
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

  // ==================== 四段因果序预投影与 <world_extension_context> 摘要（展示严格分流） ====================
  const parentTurnEvents = saveStore.getTurnEvents(parentTurnId).filter((event) => event.enabled);
  const { birthPacingEvent, directorPacket } = stepDirectorOnTurn({
    stateBefore,
    parentTurnEvents,
    actionIntent,
    compiled,
    meta: wpMeta,
    preset,
    recentTurns: windowTurns,
    parentTurnId,
  });
  const preSkillDecision = resolveExplicitSkillDecision(actionIntent, stateBefore, wpMeta);
  const birthSegmented = buildTurnBirthEventsSegmented({
    preTurnResolvedDirectiveIds: compiled.preTurnResolvedDirectiveIds,
    triggeredOnceDirectiveIds: compiled.triggeredOnceDirectiveIds,
    skillDecision: preSkillDecision,
    actionIntent,
    wpMeta,
    charCanonicalizer: runtimeCanonicalizer,
    weCanonicalizer: worldEntityCanonicalizer,
    protagonistName: stateBefore.protagonist.name.trim() || wpMeta.protagonistName,
  });
  let worldExtensionContextText = '';
  const nextTurnIndex = (lineageTurns[lineageTurns.length - 1]?.turnIndex ?? 0) + 1;
  // 应用插件状态确定性投影（严格按 turn_index 线性血统重放 + 覆盖 + 统一到期筛除），
  // 并叠加本回冻结提交的 pluginStateOps（新回合与覆盖重续第 N 回均先投影父血统再叠加本回操作）
  const parentProjectedPluginStates: ProjectedPluginState[] = saveStore.projectPluginStatesAt(
    parentTurnId,
    nextTurnIndex,
    { enabledPluginIds: enabledPluginIds ?? null },
  );
  const projectedPluginStates: ProjectedPluginState[] = budgetPluginStatesForInjection(
    applyPluginStateOpsToProjection(
      parentProjectedPluginStates,
      actionIntent.pluginStateOps,
      nextTurnIndex,
      { enabledPluginIds: enabledPluginIds ?? null },
    ),
    actionIntent.extensionContexts,
  );
  const pluginInspectContexts: NonNullable<TurnInspectSnapshot['pluginContexts']> = [];
  for (const state of projectedPluginStates) {
    const content = state.promptText?.trim();
    if (!content) continue;
    pluginInspectContexts.push({
      pluginId: state.pluginId,
      title: `${state.pluginId}:${state.stateKey}`,
      content,
      source: 'state',
    });
  }
  for (const item of actionIntent.extensionContexts || []) {
    if (item.source !== 'application_plugin') continue;
    const content = item.content.trim();
    if (!content) continue;
    pluginInspectContexts.push({
      pluginId: item.extensionId,
      title: item.title?.trim() || item.extensionId,
      content,
      source: 'staged',
    });
  }
  const hasPluginStatePrompt = projectedPluginStates.some((s) => Boolean(s.promptText?.trim()));
  if (
    (actionIntent.extensionContexts?.length ?? 0) > 0 ||
    birthSegmented.stage4Events.length > 0 ||
    hasPluginStatePrompt
  ) {
    const stateBeforeStage4 =
      birthSegmented.stage123Events.length > 0
        ? projectWorldState(
            stateBefore,
            birthSegmented.stage123Events.map(
              (ev, idx): StoredDomainEvent => ({
                id: `preview_l0_${idx}`,
                turnId: 'pending',
                layer: 0,
                seq: idx + 1,
                payload: ev.payload,
                enabled: true,
                source: ev.source,
                createdAt: 0,
              }),
            ),
            {
              meta: wpMeta,
              allEntities: allWpEntities,
              canonicalizeName: (n) => runtimeCanonicalizer.canonicalizeName(n),
            },
          )
        : stateBefore;
    worldExtensionContextText = buildWorldExtensionContextText({
      actionIntent,
      stateBeforeStage4,
      stagedEvents: birthSegmented.stage4Events.map((e) => e.payload),
      wpMeta,
      allEntities: allWpEntities,
      charCanonicalizer: runtimeCanonicalizer,
      weCanonicalizer: worldEntityCanonicalizer,
      pluginStates: projectedPluginStates,
    });
  }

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
    constantEntities: frame.constantEntities,
    protagonistPersona,
    currentRegion: compiled.currentRegion,
    canonicalizeName: (n) => runtimeCanonicalizer.canonicalizeName(n),
    worldExtensionContextText,
    directorPacket,
    parentTurnEvents,
    parentTurnId,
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

  // 若深谋导演调整了本场实际在场名单，经唯一汇总核同步重算信息差、关系网、详略级别、诊断快照与 routingScores
  const effectiveCompiled: CompiledTurnContext =
    directorSheet.generatedBy === 'deep_director'
      ? reconcileDeepDirectorCast({
          compiled,
          directorSheet,
          worldPack,
          allEntities: allWpEntities,
          state: stateBefore,
          meta: wpMeta,
        })
      : compiled;

  // ==================== Pass 2（主笔流式纯正文直出） ====================
  let writeStep: TraceHandle | undefined;
  let streamedChars = 0;
  let lastReportedChars = 0;
  const promptStep = trace.begin('p2.prompt', 'pass2', '组装主笔 Prompt', '分层拼装 L0 冷区 / L1 滑窗 / L2 热区…');

  const writerRes = await runPass2WriterStream({
    meta: wpMeta,
    constantEntities,
    demotedAlwaysEntities,
    allEntities: allWpEntities,
    protagonistPersona,
    preset,
    presetEngine,
    state: stateBefore,
    l2Volumes,
    windowTurns,
    gapBridgeTurns,
    compiled: effectiveCompiled,
    directorSheet,
    actionIntent,
    worldExtensionContextText,
    signal,
    onPromptReady: ({ layerSummary, promptSegmentsCount, promptSegments, injectedMemories, writerModel, writerProtocol }) => {
      promptStep.done(`${promptSegmentsCount} 段 · 约 ${layerSummary.totalEstTokens.toLocaleString()} tokens`, [
        `L0 冷区：~${layerSummary.l0ColdEstTokens.toLocaleString()} tok`,
        `L0 卷宗：~${layerSummary.l0VolumesEstTokens.toLocaleString()} tok`,
        `L1 滑窗：${layerSummary.l1WindowTurns} 回 · ~${layerSummary.l1WindowEstTokens.toLocaleString()} tok`,
        `L2 热区：~${layerSummary.l2HotEstTokens.toLocaleString()} tok`,
      ]);
      writeStep = trace.begin('p2.write', 'pass2', '主笔写作', '已发送请求，等待首字…');
      const liveSnapshot = buildTurnInspectSnapshot({
        turnId: 'streaming',
        turnIndex: (lineageTurns[lineageTurns.length - 1]?.turnIndex ?? 0) + 1,
        createdAt: Date.now(),
        directorMode,
        presetId: preset.id,
        presetName: preset.name,
        writerModel,
        writerProtocol,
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
        injectedMemories,
        pluginContexts: pluginInspectContexts,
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
  const metrics = {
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
    recalledMemoryCount: writerRes.promptDiagnostics.injectedMemories.length,
    activeOpenLoopsCount: effectiveCompiled.activeOpenLoops.length,
    memoryRerankMode: effectiveCompiled.memoryRerankMode,
    queryRewriteMode: effectiveCompiled.queryRewriteMode,
    queryRewriteMs: effectiveCompiled.queryRewriteMs,
    memorySearchMs: effectiveCompiled.memorySearchMs,
    totalTurnMs: Date.now() - pipelineStartedAt,
    layerSummary: writerRes.promptDiagnostics.layerSummary,
    promptSegmentsCount: writerRes.promptDiagnostics.promptSegments.length,
  };
  const inspectSnapshot = buildTurnInspectSnapshot({
    turnId: 'pending',
    turnIndex: (lineageTurns[lineageTurns.length - 1]?.turnIndex ?? 0) + 1,
    createdAt: Date.now(),
    directorMode,
    presetId: preset.id,
    presetName: preset.name,
    writerModel: writerRes.writerModel,
    writerProtocol: writerRes.writerProtocol,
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
    injectedMemories: writerRes.promptDiagnostics.injectedMemories,
    pluginContexts: pluginInspectContexts,
  });

  return {
    saveMeta,
    wpMeta,
    allWpEntities,
    preset,
    stateBefore,
    directorMode,
    directorSheet,
    effectiveCompiled,
    actionIntent,
    initialSystemEvents: [...birthSegmented.allEvents, { source: 'system_rule' as const, payload: birthPacingEvent }],
    writerRes,
    metrics,
    inspectSnapshot,
  };
}

async function dispatchPass3Aftermath(params: {
  saveMetaId: string;
  wpMeta: ReturnType<WorldPackStore['getMeta']>;
  allWpEntities: ReturnType<WorldPackStore['listEntities']>;
  preset: NonNullable<ReturnType<PresetEngine['get']>>;
  presetEngine: PresetEngine;
  saveStore: SaveStore;
  stateBefore: Awaited<ReturnType<SaveStore['projectStateAt']>>;
  effectiveCompiled: CompiledTurnContext;
  newTurn: ReturnType<SaveStore['appendTurn']>;
  actionIntent: ActionIntent;
  directorSheet: ReturnType<typeof runPass1Director> extends Promise<infer R>
    ? R extends { sheet: infer S }
      ? S
      : never
    : never;
  backgroundAftermath: boolean;
  emit: (ev: TurnSSEEvent) => void;
  queue?: AftermathQueueManager;
  eventBus?: EngineEventBus;
}): Promise<void> {
  const queue = params.queue ?? aftermathQueue;
  const packet = params.directorSheet.directorPacket;
  const directorCueContext = packet ? {
    cadence: packet.cadence,
    shouldPlanCue: packet.pacing.phase !== 'occupied' && packet.pacing.phase !== 'breathe' && (params.actionIntent.directorIntensity ?? 'balanced') !== 'off',
    recentHistory: packet.pacing.recentHistory.slice(-12).map((item) => ({ title: item.title, triggerSource: item.triggerSource })),
  } : undefined;
  let aftermathResult: Awaited<ReturnType<typeof runPass3Aftermath>> | null = null;
  const jobPromise = queue.enqueue({
    saveId: params.saveMetaId,
    turnId: params.newTurn.id,
    turnIndex: params.newTurn.turnIndex,
    proseVersion: params.newTurn.proseVersion,
    operation: 'initial',
    task: async (signal) => {
      try {
        aftermathResult = await runPass3Aftermath({
          meta: params.wpMeta,
          worldPackEntities: params.allWpEntities,
          preset: params.preset,
          presetEngine: params.presetEngine,
          saveStore: params.saveStore,
          stateBeforeTurn: params.stateBefore,
          compiled: params.effectiveCompiled,
          turn: params.newTurn,
          actionIntent: params.actionIntent,
          directorSheet: params.directorSheet,
          expectedProseVersion: params.newTurn.proseVersion,
          signal,
          directorCueContext,
          sourceTurnId: params.newTurn.id,
          onStage: (stage) => queue.setStage(params.saveMetaId, params.newTurn.id, stage),
          onNotice: (notice) => queue.addNotice(params.saveMetaId, params.newTurn.id, notice),
          eventBus: params.eventBus,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        const aborted =
          signal.aborted ||
          (err instanceof Error && err.name === 'AbortError') ||
          message.includes('L2_TURN_DELETED') ||
          message.includes('FOREIGN KEY constraint failed');
        if (!aborted) {
          params.eventBus?.publish({
            type: 'aftermath.failed',
            saveId: params.saveMetaId,
            turnId: params.newTurn.id,
            turnIndex: params.newTurn.turnIndex,
            payload: { operation: 'initial', error: message },
          });
        }
        throw err;
      }
      return {
        aborted: aftermathResult.aborted,
        degraded: aftermathResult.degraded,
      };
    },
    onAborted: (reason) => {
      params.eventBus?.publish({
        type: 'aftermath.aborted',
        saveId: params.saveMetaId,
        turnId: params.newTurn.id,
        turnIndex: params.newTurn.turnIndex,
        payload: { operation: 'initial', reason },
      });
    },
    onTurnFailed: (turnId) => {
      params.saveStore.markTurnAftermathFailed(turnId);
    },
  });

  if (params.backgroundAftermath) {
    return;
  }

  await jobPromise;
  if (aftermathResult && !(aftermathResult as { aborted?: boolean }).aborted) {
    const res = aftermathResult as Awaited<ReturnType<typeof runPass3Aftermath>> & {
      droppedEvents?: unknown[];
    };
    params.emit({
      event: 'aftermath_done',
      data: {
        turnId: params.newTurn.id,
        events: res.events,
        options: res.options,
        guardrailAlerts: res.guardrailAlerts,
        state: res.newState,
        floorMemorySummary: res.floorMemorySummary,
        l2VolumeCreated: res.l2VolumeCreated,
        droppedEventsCount: Array.isArray(res.droppedEvents) ? res.droppedEvents.length : 0,
        notices: res.notices,
      },
    });
  }
}

async function runAppendTurnPipeline(params: TurnPipelineParams, trace: TurnTrace): Promise<void> {
  const {
    worldPack,
    saveStore,
    presetEngine,
    actionIntent,
    emit,
    expectedRevision,
    clearDraft,
    backgroundAftermath = false,
    routerProviderOverride,
    signal,
  } = params;
  const coordinator = params.coordinator ?? saveMutationCoordinator;
  const queue = params.aftermathQueue ?? aftermathQueue;
  const pipelineStartedAt = Date.now();
  const metaBefore = saveStore.getMeta();
  if (expectedRevision !== undefined && metaBefore.timelineRevision !== expectedRevision) {
    throw new RevisionConflictError(
      `时间线已更新（期望 revision=${expectedRevision}，当前=${metaBefore.timelineRevision}）`,
      metaBefore.timelineRevision,
    );
  }

  const needWaitAftermath = queue.getSaveStatus(metaBefore.id).busy;
  const waitStep = needWaitAftermath
    ? trace.begin('p0.wait_aftermath', 'pass0', '等待上回场记', '等待上一轮状态与记忆落盘…')
    : null;
  try {
    await queue.waitForSaveIdle(metaBefore.id, signal);
    waitStep?.done('已落盘');
  } catch (err) {
    if (signal?.aborted) {
      waitStep?.skip('已中止');
      throw new TurnAbortedError();
    }
    waitStep?.fail(err);
    throw err;
  }

  const gen = await generateTurnFromParent(
    {
      worldPack,
      saveStore,
      presetEngine,
      parentTurnId: metaBefore.headTurnId,
      actionIntent,
      emit,
      routerProviderOverride,
      signal,
      pipelineStartedAt,
      enabledPluginIds: params.enabledPluginIds,
    },
    trace,
  );
  if (signal?.aborted) throw new TurnAbortedError();
  await coordinator.abortAndWaitCopilotForSave(metaBefore.id);
  if (signal?.aborted) throw new TurnAbortedError();

  const initialSystemEvents = gen.initialSystemEvents;
  const effectiveIntent = gen.actionIntent;
  const newTurn = saveStore.appendTurn({
    parentId: metaBefore.headTurnId,
    userInput: effectiveIntent.text,
    actionIntent: { ...effectiveIntent, directorMode: gen.directorMode },
    proseText: gen.writerRes.proseText,
    thinkingText: gen.writerRes.thinkingText || undefined,
    thinkingMs: gen.writerRes.thinkingMs || undefined,
    directorSheet: gen.directorSheet,
    activatedLoreIds: gen.effectiveCompiled.activatedEntityIds,
    metrics: gen.metrics,
    routingScores: gen.effectiveCompiled.routingScores,
    inspectSnapshot: gen.inspectSnapshot,
    initialSystemEvents,
    expectedRevision: expectedRevision ?? metaBefore.timelineRevision,
    clearDraft: clearDraft !== false,
  });
  const latestMeta = saveStore.getMeta();
  params.eventBus?.publish({
    type: 'turn.committed',
    saveId: latestMeta.id,
    turnId: newTurn.id,
    turnIndex: newTurn.turnIndex,
    payload: {
      operation: 'append',
      timelineRevision: latestMeta.timelineRevision,
      contentRevision: latestMeta.contentRevision,
      attachmentRevision: latestMeta.attachmentRevision,
    },
  });
  const stateAfterBirth = saveStore.projectStateAt(newTurn.id, {
    meta: gen.wpMeta,
    allEntities: gen.allWpEntities,
  });
  const birthDiag = computeBirthLiveDiagnostics({
    saveStore,
    turnId: newTurn.id,
    stateAfterBirth,
    wpMeta: gen.wpMeta,
    allWpEntities: gen.allWpEntities,
  });

  const pluginStatesAfterBirth = saveStore.projectPluginStatesAt(newTurn.id, newTurn.turnIndex, {
    enabledPluginIds: params.enabledPluginIds ?? null,
  });

  emit({
    event: 'prose_done',
    data: {
      turn: newTurn,
      state: stateAfterBirth,
      directiveEvaluations: birthDiag.directiveEvaluations,
      activeModuleIds: birthDiag.activeModuleIds,
      aftermathQueued: backgroundAftermath,
      operation: 'append',
      timelineRevision: latestMeta.timelineRevision,
      contentRevision: latestMeta.contentRevision,
      pluginStates: pluginStatesAfterBirth,
    },
  });

  await dispatchPass3Aftermath({
    saveMetaId: latestMeta.id,
    wpMeta: gen.wpMeta,
    allWpEntities: gen.allWpEntities,
    preset: gen.preset,
    presetEngine,
    saveStore,
    stateBefore: gen.stateBefore,
    effectiveCompiled: gen.effectiveCompiled,
    newTurn,
    actionIntent: { ...effectiveIntent, directorMode: gen.directorMode },
    directorSheet: gen.directorSheet,
    backgroundAftermath,
    emit,
    queue,
    eventBus: params.eventBus,
  });
}

async function runRegenerateTurnPipeline(
  params: RegeneratePipelineParams,
  trace: TurnTrace,
): Promise<void> {
  const {
    worldPack,
    saveStore,
    presetEngine,
    targetTurnId,
    emit,
    backgroundAftermath = false,
    routerProviderOverride,
    signal,
  } = params;
  const coordinator = params.coordinator ?? saveMutationCoordinator;
  const queue = params.aftermathQueue ?? aftermathQueue;
  const pipelineStartedAt = Date.now();
  const metaBefore = saveStore.getMeta();
  const baselineRevision = params.expectedRevision ?? metaBefore.timelineRevision;
  if (metaBefore.timelineRevision !== baselineRevision) {
    throw new RevisionConflictError(
      `时间线已更新（期望 revision=${baselineRevision}，当前=${metaBefore.timelineRevision}）`,
      metaBefore.timelineRevision,
    );
  }

  const targetTurn = saveStore.getTurn(targetTurnId);
  if (!targetTurn || targetTurn.turnIndex < 1 || !targetTurn.parentId) {
    throw new Error('无法重续序幕或不存在的回合');
  }

  const rawInheritedIntent: ActionIntent = {
    text: targetTurn.userInput,
    directorMode: params.directorMode ?? normalizeDirectorMode(targetTurn.actionIntent?.directorMode),
    ...(params.directorNote !== undefined
      ? params.directorNote.trim()
        ? { directorNote: params.directorNote.trim() }
        : {}
      : targetTurn.actionIntent?.directorNote
        ? { directorNote: targetTurn.actionIntent.directorNote }
        : {}),
    ...(targetTurn.actionIntent?.pinnedDirectorNote ? { pinnedDirectorNote: targetTurn.actionIntent.pinnedDirectorNote } : {}),
    ...(targetTurn.actionIntent?.directorIntensity ? { directorIntensity: targetTurn.actionIntent.directorIntensity } : {}),
    ...(targetTurn.actionIntent?.suppressSpark !== undefined ? { suppressSpark: targetTurn.actionIntent.suppressSpark } : {}),
    ...(targetTurn.actionIntent?.manualSpark ? { manualSpark: targetTurn.actionIntent.manualSpark } : {}),
    ...(targetTurn.actionIntent?.endActiveSpark !== undefined ? { endActiveSpark: targetTurn.actionIntent.endActiveSpark } : {}),
    ...(targetTurn.actionIntent?.explicitSkill
      ? { explicitSkill: targetTurn.actionIntent.explicitSkill }
      : {}),
    ...(targetTurn.actionIntent?.extensionContexts
      ? { extensionContexts: targetTurn.actionIntent.extensionContexts }
      : {}),
    ...(targetTurn.actionIntent?.extensionBadges
      ? { extensionBadges: targetTurn.actionIntent.extensionBadges }
      : {}),
    ...(targetTurn.actionIntent?.stagedStateEvents
      ? { stagedStateEvents: targetTurn.actionIntent.stagedStateEvents }
      : {}),
    ...(targetTurn.actionIntent?.pluginStateOps
      ? { pluginStateOps: targetTurn.actionIntent.pluginStateOps }
      : {}),
  };

  emit({
    event: 'replace_pending',
    data: {
      targetTurnId: targetTurn.id,
      expectedRevision: baselineRevision,
    },
  });

  // 仅等待祖先回合 (< N) 的场记收敛；允许 N..M 既有场记继续跑以免破坏失败保留策略
  const needWaitAncestors = queue.hasPendingAncestors(metaBefore.id, targetTurn.turnIndex);
  const waitStep = needWaitAncestors
    ? trace.begin('p0.wait_aftermath', 'pass0', '等待上回场记', '等待祖先回合状态与记忆落盘…')
    : null;
  try {
    await queue.waitForAncestorsIdle(metaBefore.id, targetTurn.turnIndex, signal);
    waitStep?.done('已落盘');
  } catch (err) {
    if (signal?.aborted) {
      waitStep?.skip('已中止');
      throw new TurnAbortedError();
    }
    waitStep?.fail(err);
    throw err;
  }

  // 进入 generateTurnFromParent 之前即完成对继承 stagedStateEvents / 扩展载荷的安全清洗与双归并器归一化
  const regenAllEntities = worldPack.listEntities();
  const regenProjected = projectSaveStateWithIdentity({
    saveStore,
    meta: worldPack.getMeta(),
    allEntities: regenAllEntities,
    targetTurnId: targetTurn.parentId,
  });
  const regenWpMeta = regenProjected.wpMeta;
  const regenParentState = regenProjected.state;
  const effectiveActionIntent = sanitizeInheritedActionIntent({
    intent: rawInheritedIntent,
    wpMeta: regenWpMeta,
    charCanonicalizer: new EntityCanonicalizer({ entities: regenAllEntities, state: regenParentState }),
    weCanonicalizer: new WorldEntityCanonicalizer({ entities: regenAllEntities, state: regenParentState }),
    enabledPluginIds: params.enabledPluginIds,
  });

  const gen = await generateTurnFromParent(
    {
      worldPack,
      saveStore,
      presetEngine,
      parentTurnId: targetTurn.parentId,
      actionIntent: effectiveActionIntent,
      emit,
      routerProviderOverride,
      signal,
      pipelineStartedAt,
      enabledPluginIds: params.enabledPluginIds,
    },
    trace,
  );
  if (signal?.aborted) throw new TurnAbortedError();

  // 生成已成功，准备原子覆盖旧后缀：先中止并等待关联 Copilot 流与 N..M 旧场记，清除过时队列状态
  await coordinator.abortAndWaitCopilotForSave(metaBefore.id);
  await queue.cancelTurnsFromIndex(metaBefore.id, targetTurn.turnIndex);
  queue.clearStatusFromTurnIndex(metaBefore.id, targetTurn.turnIndex);
  if (signal?.aborted) throw new TurnAbortedError();

  const initialSystemEvents = gen.initialSystemEvents;
  const effectiveIntent = gen.actionIntent;
  const replaced = saveStore.replaceTurnSuffixAtomic({
    targetTurnId: targetTurn.id,
    expectedParentId: targetTurn.parentId,
    expectedRevision: baselineRevision,
    userInput: effectiveIntent.text,
    actionIntent: { ...effectiveIntent, directorMode: gen.directorMode },
    proseText: gen.writerRes.proseText,
    thinkingText: gen.writerRes.thinkingText || undefined,
    thinkingMs: gen.writerRes.thinkingMs || undefined,
    directorSheet: gen.directorSheet,
    activatedLoreIds: gen.effectiveCompiled.activatedEntityIds,
    metrics: gen.metrics,
    routingScores: gen.effectiveCompiled.routingScores,
    inspectSnapshot: gen.inspectSnapshot,
    initialSystemEvents,
  });
  params.taskEpoch?.invalidateTurnRange(replaced.meta.id, targetTurn.turnIndex, 'turn_replaced');
  params.onRemovedMediaFiles?.(replaced.removedMediaFiles);
  params.eventBus?.publish({
    type: 'turn.replaced',
    saveId: replaced.meta.id,
    turnId: replaced.newTurn.id,
    turnIndex: replaced.newTurn.turnIndex,
    payload: {
      operation: 'replace',
      replacedTurnId: targetTurn.id,
      removedTurnIds: replaced.removedTurnIds,
      timelineRevision: replaced.meta.timelineRevision,
      contentRevision: replaced.meta.contentRevision,
      attachmentRevision: replaced.meta.attachmentRevision,
    },
  });
  const stateAfterBirth = saveStore.projectStateAt(replaced.newTurn.id, {
    meta: gen.wpMeta,
    allEntities: gen.allWpEntities,
  });
  const birthDiag = computeBirthLiveDiagnostics({
    saveStore,
    turnId: replaced.newTurn.id,
    stateAfterBirth,
    wpMeta: gen.wpMeta,
    allWpEntities: gen.allWpEntities,
  });

  const pluginStatesAfterBirth = saveStore.projectPluginStatesAt(
    replaced.newTurn.id,
    replaced.newTurn.turnIndex,
    { enabledPluginIds: params.enabledPluginIds ?? null },
  );

  emit({
    event: 'prose_done',
    data: {
      turn: replaced.newTurn,
      state: stateAfterBirth,
      directiveEvaluations: birthDiag.directiveEvaluations,
      activeModuleIds: birthDiag.activeModuleIds,
      aftermathQueued: backgroundAftermath,
      operation: 'replace',
      replacedTurnId: targetTurn.id,
      removedTurnIds: replaced.removedTurnIds,
      timelineRevision: replaced.meta.timelineRevision,
      contentRevision: replaced.meta.contentRevision,
      pluginStates: pluginStatesAfterBirth,
    },
  });

  await dispatchPass3Aftermath({
    saveMetaId: replaced.meta.id,
    wpMeta: gen.wpMeta,
    allWpEntities: gen.allWpEntities,
    preset: gen.preset,
    presetEngine,
    saveStore,
    stateBefore: gen.stateBefore,
    effectiveCompiled: gen.effectiveCompiled,
    newTurn: replaced.newTurn,
    actionIntent: { ...effectiveIntent, directorMode: gen.directorMode },
    directorSheet: gen.directorSheet,
    backgroundAftermath,
    emit,
    queue,
    eventBus: params.eventBus,
  });
}
