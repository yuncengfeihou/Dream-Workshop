import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  ActionIntent,
  AftermathOperation,
  DirectorMode,
  LiveWorldState,
  SaveMeta,
  TurnRecord,
  TurnSSEEvent,
} from '../../shared/types.js';
import { RevisionConflictError, SaveStore } from '../db/save-store.js';
import {
  cleanupOrphanMediaFiles,
  getSaveMediaDir,
  linkOrCopyMediaFiles,
  removeSaveMediaDir,
  unlinkMediaFilesQuietly,
} from '../db/save-media.js';
import type { EngineEventBus } from '../plugins/event-bus.js';
import type { PluginTaskEpochManager } from '../plugins/task-epoch.js';
import type { WorldPackStore } from '../db/worldpack.js';
import type { PresetEngine } from '../preset/preset-engine.js';
import type { AftermathQueueManager } from './aftermath-queue.js';
import {
  executeRegeneratePipeline,
  executeTurnPipeline,
  SaveBusyError,
  type SaveMutationCoordinator,
} from './orchestrator.js';

export class SaveLifecycleHttpError extends Error {
  public readonly status: 400 | 401 | 403 | 404 | 409 | 416 | 500 | 502 | 504;
  public readonly code?: string;
  public readonly currentRevision?: number;

  constructor(
    message: string,
    status: 400 | 401 | 403 | 404 | 409 | 416 | 500 | 502 | 504,
    code?: string,
    currentRevision?: number,
  ) {
    super(message);
    this.name = 'SaveLifecycleHttpError';
    this.status = status;
    this.code = code;
    this.currentRevision = currentRevision;
  }
}

export type DrainStrategy =
  | { kind: 'none' }
  | { kind: 'save_idle' }
  | { kind: 'turn'; turnId: string };

export interface SaveLifecycleDeps {
  openSave: (rawId: string) => SaveStore;
  closeAndEvictSave: (rawId: string) => void;
  getSavesDir: () => string;
  unlinkWithRetry: (fp: string) => Promise<void>;
  coordinator: SaveMutationCoordinator;
  aftermathQueue: AftermathQueueManager;
  onSaveDeleted?: (saveId: string) => void;
  eventBus?: EngineEventBus;
  taskEpoch?: PluginTaskEpochManager;
}

/**
 * DreamForge v0.6 统一存档生命周期命令内核（闸门 1）：
 * 收口全部存档写策略为 4 类封闭模板（appendOrReplaceTimeline / truncateTimeline / snapshotClone / mutateContentInPlace）
 * 与整档清理（deleteSaveCompletely），严禁路由层自行编排锁、Copilot 中止与场记队列取消顺序。
 */
export class SaveLifecycleService {
  private readonly openSave: SaveLifecycleDeps['openSave'];
  private readonly closeAndEvictSave: SaveLifecycleDeps['closeAndEvictSave'];
  private readonly getSavesDir: SaveLifecycleDeps['getSavesDir'];
  private readonly unlinkWithRetry: SaveLifecycleDeps['unlinkWithRetry'];
  private readonly coordinator: SaveMutationCoordinator;
  private readonly aftermathQueue: AftermathQueueManager;
  private readonly onSaveDeleted?: SaveLifecycleDeps['onSaveDeleted'];
  private readonly eventBus?: EngineEventBus;
  private readonly taskEpoch?: PluginTaskEpochManager;

  constructor(deps: SaveLifecycleDeps) {
    this.openSave = deps.openSave;
    this.closeAndEvictSave = deps.closeAndEvictSave;
    this.getSavesDir = deps.getSavesDir;
    this.unlinkWithRetry = deps.unlinkWithRetry;
    this.coordinator = deps.coordinator;
    this.aftermathQueue = deps.aftermathQueue;
    this.onSaveDeleted = deps.onSaveDeleted;
    this.eventBus = deps.eventBus;
    this.taskEpoch = deps.taskEpoch;
  }

  private removeMediaForSave(saveId: string, mediaFiles: string[]): void {
    if (mediaFiles.length === 0) return;
    unlinkMediaFilesQuietly(getSaveMediaDir(this.getSavesDir(), saveId), mediaFiles);
  }

  public isBusy(saveId: string): boolean {
    return this.coordinator.isBusy(saveId);
  }

  public getActiveOperation(saveId: string): string | null {
    return this.coordinator.getActiveOperation(saveId);
  }

  public getAftermathStatus(saveId: string) {
    return this.aftermathQueue.getSaveStatus(saveId);
  }

  public assertNotBusy(saveId: string): void {
    if (this.coordinator.isBusy(saveId)) {
      throw new SaveBusyError(saveId, this.coordinator.getActiveOperation(saveId) || '操作');
    }
  }

  /**
   * 策略 1A：流式推进新回合（appendOrReplaceTimeline）
   */
  public prepareAppendStream(params: {
    rawSaveId: string;
    expectedRevision?: number;
  }): { store: SaveStore; meta: SaveMeta } {
    const store = this.openSave(params.rawSaveId);
    const meta = store.getMeta();
    this.assertNotBusy(meta.id);
    if (params.expectedRevision !== undefined && meta.timelineRevision !== params.expectedRevision) {
      throw new RevisionConflictError(
        '时间线已变更，请先刷新再推进',
        meta.timelineRevision,
      );
    }
    return { store, meta };
  }

  public async runAppendStream(params: {
    store: SaveStore;
    worldPack: WorldPackStore;
    presetEngine: PresetEngine;
    actionIntent: ActionIntent;
    expectedRevision?: number;
    clearDraft?: boolean;
    signal?: AbortSignal;
    emit: (ev: TurnSSEEvent) => void;
    enabledPluginIds?: Set<string>;
  }): Promise<void> {
    const saveId = params.store.getMeta().id;
    await executeTurnPipeline({
      worldPack: params.worldPack,
      saveStore: params.store,
      presetEngine: params.presetEngine,
      actionIntent: params.actionIntent,
      expectedRevision: params.expectedRevision,
      clearDraft: params.clearDraft,
      backgroundAftermath: true,
      signal: params.signal,
      emit: params.emit,
      coordinator: this.coordinator,
      aftermathQueue: this.aftermathQueue,
      enabledPluginIds: params.enabledPluginIds,
      eventBus: this.eventBus,
      taskEpoch: this.taskEpoch,
      onRemovedMediaFiles: (files) => this.removeMediaForSave(saveId, files),
    });
  }

  /**
   * 策略 1B：流式原子覆盖重续（appendOrReplaceTimeline）
   */
  public prepareReplaceStream(params: {
    rawSaveId: string;
    targetTurnId: string;
    expectedRevision?: number;
  }): { store: SaveStore; meta: SaveMeta; targetTurn: TurnRecord } {
    const store = this.openSave(params.rawSaveId);
    const meta = store.getMeta();
    const targetTurn = store.getTurn(params.targetTurnId);
    if (!targetTurn || targetTurn.turnIndex < 1 || !targetTurn.parentId) {
      throw new SaveLifecycleHttpError('无法重续序幕或不存在的回合', 404);
    }
    this.assertNotBusy(meta.id);
    if (params.expectedRevision !== undefined && meta.timelineRevision !== params.expectedRevision) {
      throw new RevisionConflictError(
        '时间线已变更，请先刷新再重续',
        meta.timelineRevision,
      );
    }
    return { store, meta, targetTurn };
  }

  public async runReplaceStream(params: {
    store: SaveStore;
    worldPack: WorldPackStore;
    presetEngine: PresetEngine;
    targetTurnId: string;
    directorMode?: DirectorMode;
    directorNote?: string;
    expectedRevision?: number;
    signal?: AbortSignal;
    emit: (ev: TurnSSEEvent) => void;
    enabledPluginIds?: Set<string>;
  }): Promise<void> {
    const saveId = params.store.getMeta().id;
    await executeRegeneratePipeline({
      worldPack: params.worldPack,
      saveStore: params.store,
      presetEngine: params.presetEngine,
      targetTurnId: params.targetTurnId,
      directorMode: params.directorMode,
      directorNote: params.directorNote,
      expectedRevision: params.expectedRevision,
      backgroundAftermath: true,
      signal: params.signal,
      emit: params.emit,
      coordinator: this.coordinator,
      aftermathQueue: this.aftermathQueue,
      enabledPluginIds: params.enabledPluginIds,
      eventBus: this.eventBus,
      taskEpoch: this.taskEpoch,
      onRemovedMediaFiles: (files) => this.removeMediaForSave(saveId, files),
    });
  }

  /**
   * 策略 2A：物理回滚删除回合及全部后代（truncateTimeline）
   * 铁律：校验 expectedRevision / target 失败前严禁触发任何 cancel* 或 abort*；仅中止 >= N，保留 < N 祖先场记。
   */
  public async deleteTurn(params: {
    rawSaveId: string;
    turnId: string;
    expectedRevision?: number;
  }): Promise<{
    store: SaveStore;
    result: ReturnType<SaveStore['deleteTurnAndDescendants']>;
  }> {
    const store = this.openSave(params.rawSaveId);
    const saveId = store.getMeta().id;
    return this.coordinator.runExclusive(saveId, '回滚删除回合', undefined, async () => {
      const meta = store.getMeta();
      if (params.expectedRevision !== undefined && meta.timelineRevision !== params.expectedRevision) {
        throw new RevisionConflictError(
          `时间线已变更（期望 revision=${params.expectedRevision}，当前=${meta.timelineRevision}）`,
          meta.timelineRevision,
        );
      }
      const target = store.getTurn(params.turnId);
      if (!target) {
        throw new SaveLifecycleHttpError(`Turn not found: ${params.turnId}`, 404);
      }
      if (target.turnIndex < 1 || !target.parentId) {
        throw new SaveLifecycleHttpError('第 0 回序幕不可删除', 400);
      }

      await this.coordinator.abortAndWaitCopilotForSave(saveId);
      await this.aftermathQueue.cancelTurnsFromIndex(saveId, target.turnIndex);
      await this.aftermathQueue.waitForAncestorsIdle(saveId, target.turnIndex);
      this.aftermathQueue.clearStatusFromTurnIndex(saveId, target.turnIndex);

      const result = store.deleteTurnAndDescendants({
        turnId: target.id,
        expectedRevision: params.expectedRevision,
      });
      this.taskEpoch?.invalidateTurnRange(saveId, target.turnIndex, 'timeline_truncated');
      this.removeMediaForSave(saveId, result.removedMediaFiles);
      this.eventBus?.publish({
        type: 'timeline.truncated',
        saveId,
        turnId: target.id,
        turnIndex: target.turnIndex,
        payload: {
          operation: 'delete_turn',
          removedTurnIds: result.removedTurnIds,
          removedCount: result.removedCount,
          timelineRevision: result.meta.timelineRevision,
        },
      });
      return { store, result };
    });
  }

  /**
   * 策略 2B：第 0 回原地切换开场白（truncateTimeline）
   */
  public async switchOpening(params: {
    rawSaveId: string;
    expectedRevision?: number;
    prepare: (
      store: SaveStore,
      meta: SaveMeta,
    ) => Promise<{
      openingId: string;
      scenarioId?: string;
      openingProse: string;
      initialState: LiveWorldState;
      title?: string;
    }> | {
      openingId: string;
      scenarioId?: string;
      openingProse: string;
      initialState: LiveWorldState;
      title?: string;
    };
  }): Promise<{ store: SaveStore; switched: ReturnType<SaveStore['switchOpening']> }> {
    const store = this.openSave(params.rawSaveId);
    const saveId = store.getMeta().id;
    return this.coordinator.runExclusive(saveId, '切换开场白', undefined, async () => {
      const meta = store.getMeta();
      if (params.expectedRevision !== undefined && meta.timelineRevision !== params.expectedRevision) {
        throw new RevisionConflictError(
          `时间线已变更（期望 revision=${params.expectedRevision}，当前=${meta.timelineRevision}）`,
          meta.timelineRevision,
        );
      }
      if (store.getAllTurnsTree().length !== 1) {
        throw new SaveLifecycleHttpError('仅在序幕阶段（尚未开始第 1 回合）支持切换开场白', 409);
      }
      const prepared = await params.prepare(store, meta);
      await this.coordinator.abortAndWaitCopilotForSave(saveId);
      await this.aftermathQueue.cancelTurnsFromIndex(saveId, 0);
      this.aftermathQueue.clearStatusFromTurnIndex(saveId, 0);
      const switched = store.switchOpening({
        ...prepared,
        expectedRevision: params.expectedRevision,
      });
      this.taskEpoch?.invalidateTurnRange(saveId, 0, 'switch_opening');
      this.removeMediaForSave(saveId, switched.removedMediaFiles);
      this.eventBus?.publish({
        type: 'timeline.truncated',
        saveId,
        turnId: switched.rootTurn.id,
        turnIndex: 0,
        payload: {
          operation: 'switch_opening',
          openingId: switched.meta.openingId,
          removedMediaFiles: switched.removedMediaFiles.length,
          timelineRevision: switched.meta.timelineRevision,
        },
      });
      return { store, switched };
    });
  }

  /**
   * 策略 3A：独立平行线分叉克隆（snapshotClone）
   * 铁律：原存档只读不变——只等待在途 Pass 3 自然收敛（waitForSaveIdle），绝不调用 cancelAllForSave 误杀！
   */
  public async forkSave(params: {
    rawSaveId: string;
    turnId: string;
    title?: string;
  }): Promise<{
    newSaveId: string;
    title: string;
    targetTurnId: string;
    newStore: SaveStore;
  }> {
    const store = this.openSave(params.rawSaveId);
    const lockSaveId = store.getMeta().id;
    return this.coordinator.runExclusive(lockSaveId, '分叉独立存档', undefined, async () => {
      const sourceMeta = store.getMeta();
      const target = store.getTurn(params.turnId);
      if (!target) {
        throw new SaveLifecycleHttpError(`Turn not found: ${params.turnId}`, 404);
      }

      await this.aftermathQueue.waitForSaveIdle(sourceMeta.id);

      const newSaveId = `save_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
      const newTitle =
        params.title?.trim() || `${sourceMeta.title} · 平行线@第${target.turnIndex}回`;
      const savesDir = this.getSavesDir();
      const tmpPath = path.join(savesDir, `.fork_${newSaveId}_${process.pid}.sqlite.tmp`);
      const finalPath = path.join(savesDir, `${newSaveId}.sqlite`);

      let cloneStore: SaveStore | null = null;
      try {
        store.vacuumInto(tmpPath);
        cloneStore = new SaveStore(tmpPath);
        cloneStore.configureForkedClone({
          newSaveId,
          title: newTitle,
          targetTurnId: target.id,
          sourceSaveId: sourceMeta.id,
          sourceTitle: sourceMeta.title,
        });
        const retainedMediaFiles = cloneStore.listAllMediaFiles();
        if (retainedMediaFiles.length > 0) {
          linkOrCopyMediaFiles(
            getSaveMediaDir(savesDir, sourceMeta.id),
            getSaveMediaDir(savesDir, newSaveId),
            retainedMediaFiles,
          );
        }
        cloneStore.checkpointAndPrepareForMove();
        cloneStore = null;
        for (const ext of ['-wal', '-shm']) {
          await this.unlinkWithRetry(`${tmpPath}${ext}`);
        }
        fs.renameSync(tmpPath, finalPath);
      } catch (err) {
        if (cloneStore) {
          try {
            cloneStore.close();
          } catch {
            // ignore close failure
          }
        }
        for (const p of [tmpPath, `${tmpPath}-wal`, `${tmpPath}-shm`, finalPath]) {
          await this.unlinkWithRetry(p).catch(() => undefined);
        }
        removeSaveMediaDir(savesDir, newSaveId);
        throw err;
      }

      let newStore: SaveStore;
      try {
        newStore = this.openSave(newSaveId);
      } catch (err) {
        // 打开新库失败：关闭新库、删除新库文件与新媒体目录，绝不残留半成品
        try {
          this.closeAndEvictSave(newSaveId);
        } catch {
          // ignore cleanup failure
        }
        for (const ext of ['.sqlite', '.sqlite-wal', '.sqlite-shm']) {
          await this.unlinkWithRetry(path.join(savesDir, `${newSaveId}${ext}`)).catch(() => undefined);
        }
        removeSaveMediaDir(savesDir, newSaveId);
        throw err;
      }

      this.eventBus?.publish({
        type: 'save.forked',
        saveId: newSaveId,
        payload: {
          forkedFromSaveId: sourceMeta.id,
          targetTurnId: target.id,
          targetTurnIndex: target.turnIndex,
        },
      });
      return {
        newSaveId,
        title: newTitle,
        targetTurnId: target.id,
        newStore,
      };
    });
  }

  /**
   * 策略 3B：热备快照导出（snapshotClone）
   */
  public async backupSave(params: {
    rawSaveId: string;
    tmpPath: string;
  }): Promise<{ title: string; buffer: Buffer }> {
    const store = this.openSave(params.rawSaveId);
    const saveId = store.getMeta().id;
    return this.coordinator.runExclusive(saveId, '导出存档备份', undefined, async () => {
      const meta = store.getMeta();
      await this.aftermathQueue.waitForSaveIdle(meta.id);
      try {
        store.vacuumInto(params.tmpPath);
        const buf = fs.readFileSync(params.tmpPath);
        return { title: meta.title, buffer: buf };
      } finally {
        if (fs.existsSync(params.tmpPath)) {
          await this.unlinkWithRetry(params.tmpPath).catch(() => undefined);
        }
      }
    });
  }

  /**
   * 策略 4：原地内容/记忆/状态/L2 修改（mutateContentInPlace）
   * 铁律：修改内容/状态前先中止并排空在途 Copilot（防止外置大脑基于改前状态继续胡说），并按 drain 策略排空场记。
   */
  public async mutateContentInPlace<T, V = void>(params: {
    rawSaveId: string;
    label: string;
    drain: DrainStrategy;
    abortCopilot?: boolean;
    validate?: (store: SaveStore, meta: SaveMeta) => Promise<V> | V;
    run: (store: SaveStore, meta: SaveMeta, validated: V) => Promise<T> | T;
  }): Promise<T> {
    const store = this.openSave(params.rawSaveId);
    const lockSaveId = store.getMeta().id;
    return this.coordinator.runExclusive(lockSaveId, params.label, undefined, async () => {
      const meta = store.getMeta();
      const validated = (params.validate ? await params.validate(store, meta) : undefined) as V;
      if (params.abortCopilot !== false) {
        await this.coordinator.abortAndWaitCopilotForSave(meta.id);
      }
      if (params.drain.kind === 'turn') {
        await this.aftermathQueue.cancelAndWaitForTurn(meta.id, params.drain.turnId);
      } else if (params.drain.kind === 'save_idle') {
        await this.aftermathQueue.waitForSaveIdle(meta.id);
      }
      return params.run(store, meta, validated);
    });
  }

  /**
   * 供延迟提交（如护栏 Critic LLM 校验通过后）在写库前安全排空 Copilot 与单回合场记。
   */
  public async drainTurnBeforeCommit(saveId: string, turnId: string): Promise<void> {
    await this.coordinator.abortAndWaitCopilotForSave(saveId);
    await this.aftermathQueue.cancelAndWaitForTurn(saveId, turnId);
  }

  /**
   * 在受控生命周期内入队单回合场记重同步任务并等待收敛。
   */
  public enqueueAndWaitTurnResync(params: {
    saveId: string;
    turnId: string;
    turnIndex: number;
    proseVersion: number;
    operation: AftermathOperation;
    task: (signal: AbortSignal) => Promise<{ aborted?: boolean; degraded?: boolean } | void>;
    onAborted?: (reason: string) => void;
  }): Promise<Awaited<ReturnType<AftermathQueueManager['enqueue']>>> {
    return this.aftermathQueue.enqueue(params);
  }

  public addNoticeForTurn(
    saveId: string,
    turnId: string,
    notice: Parameters<AftermathQueueManager['addNotice']>[2],
  ): void {
    this.aftermathQueue.addNotice(saveId, turnId, notice);
  }

  /**
   * 策略 5：安全销毁整份存档（先停 Copilot / 主线 / 后台场记，再关句柄并删库文件与 .media/）
   */
  public async deleteSaveCompletely(rawSaveId: string): Promise<void> {
    const id = rawSaveId.replace(/[^a-zA-Z0-9_\-]/g, '_');
    await this.coordinator.abortAndWaitForSave(id);
    this.aftermathQueue.cancelAllForSave(id);
    await this.aftermathQueue.waitForSaveIdle(id);
    this.aftermathQueue.clearStatusForSave(id);
    this.taskEpoch?.invalidateSave(id, 'save_deleted');
    this.closeAndEvictSave(id);
    const savesDir = this.getSavesDir();
    for (const ext of ['.sqlite', '.sqlite-wal', '.sqlite-shm']) {
      await this.unlinkWithRetry(path.join(savesDir, `${id}${ext}`));
    }
    removeSaveMediaDir(savesDir, id);
    this.onSaveDeleted?.(id);
    this.eventBus?.publish({ type: 'save.deleted', saveId: id });
  }

  /**
   * 清理孤儿媒体与 .tmp_* 残留（60s mtime 保护在途文件）；不传 saveId 时扫描全部存档。
   */
  public cleanupOrphans(rawSaveId?: string): Array<{
    saveId: string;
    removed: string[];
    skippedRecent: string[];
    kept: string[];
  }> {
    const savesDir = this.getSavesDir();
    const ids: string[] = [];
    if (rawSaveId) {
      const id = rawSaveId.replace(/[^a-zA-Z0-9_\-]/g, '_');
      ids.push(id);
    } else if (fs.existsSync(savesDir)) {
      for (const file of fs.readdirSync(savesDir)) {
        if (file.endsWith('.sqlite')) ids.push(file.replace(/\.sqlite$/, ''));
      }
    }
    const results: Array<{
      saveId: string;
      removed: string[];
      skippedRecent: string[];
      kept: string[];
    }> = [];
    for (const id of ids) {
      try {
        const store = this.openSave(id);
        const mediaDir = getSaveMediaDir(savesDir, id);
        const res = cleanupOrphanMediaFiles(store, mediaDir);
        results.push({ saveId: id, ...res });
      } catch {
        // skip unreadable/never-opened saves
      }
    }
    return results;
  }
}
