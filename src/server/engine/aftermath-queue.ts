import type {
  AftermathJobStatus,
  AftermathOperation,
  AftermathTaskResult,
  PipelineNotice,
} from '../../shared/types.js';
import { log } from '../logger.js';

export type { AftermathJobStatus } from '../../shared/types.js';

interface ActiveJobEntry {
  status: AftermathJobStatus;
  controller: AbortController;
  donePromise: Promise<AftermathTaskResult>;
}

/**
 * P1.4 Per-Save 串行后台场记队列（绑定 turnId + turnIndex + proseVersion 乐观锁 + AbortController）：
 * - prose_done 后立刻入队执行，前端 0ms 解锁输入/润色/分叉；
 * - 同一 saveId 内部严格串行，杜绝并发写 SQLite 乱序；
 * - 回滚/重续按 turnIndex >= N 精准作废与等待，已删除回合静默 aborted；
 * - 即使后台任务与主线并发，外键与乐观锁仍阻止任何孤儿数据写入。
 */
export class AftermathQueueManager {
  private readonly saveTails = new Map<string, Promise<unknown>>();
  private readonly activeByTurn = new Map<string, Set<ActiveJobEntry>>();
  private readonly latestStatusBySave = new Map<string, AftermathJobStatus>();

  private turnKey(saveId: string, turnId: string): string {
    return `${saveId}::${turnId}`;
  }

  private getLatestEntry(saveId: string, turnId: string): ActiveJobEntry | undefined {
    const set = this.activeByTurn.get(this.turnKey(saveId, turnId));
    if (!set || set.size === 0) return undefined;
    let latest: ActiveJobEntry | undefined;
    for (const entry of set) {
      if (!entry.controller.signal.aborted) return entry;
      latest = entry;
    }
    return latest;
  }

  public enqueue(params: {
    saveId: string;
    turnId: string;
    turnIndex?: number;
    proseVersion: number;
    operation?: AftermathOperation;
    task: (signal: AbortSignal) => Promise<{ aborted?: boolean; degraded?: boolean } | void>;
    onTurnFailed?: (turnId: string) => void;
    /** 任务在开始前即被取消、或运行中因中止信号抛错时触发（确保订阅者收到 aftermath.aborted） */
    onAborted?: (reason: string) => void;
  }): Promise<AftermathTaskResult> {
    const { saveId, turnId, proseVersion, task, onTurnFailed, onAborted } = params;
    const operation = params.operation ?? 'initial';
    const turnIndex = Math.max(0, Math.floor(params.turnIndex ?? 0));
    const key = this.turnKey(saveId, turnId);
    const notifyAborted = (reason: string): void => {
      try {
        onAborted?.(reason);
      } catch {
        // 事件回调异常不得影响队列状态机
      }
    };

    // 若同 turnId 已有旧任务在排队或执行，先触发中止（不提前移出 activeByTurn，待其 finally 退出时自清理）
    this.cancelForTurn(saveId, turnId);

    const controller = new AbortController();
    const status: AftermathJobStatus = {
      saveId,
      turnId,
      turnIndex,
      proseVersion,
      operation,
      state: 'queued',
      startedAt: Date.now(),
    };
    this.latestStatusBySave.set(saveId, status);

    let entry!: ActiveJobEntry;
    const prevTail = this.saveTails.get(saveId) || Promise.resolve();
    const runPromise: Promise<AftermathTaskResult> = prevTail
      .catch(() => {})
      .then(async () => {
        try {
          if (controller.signal.aborted) {
            status.state = 'aborted';
            notifyAborted('cancelled_before_start');
            return { state: 'aborted' };
          }
          status.state = 'running';
          const result = await task(controller.signal);
          if (controller.signal.aborted || (result && result.aborted)) {
            status.state = 'aborted';
            return { state: 'aborted' };
          }
          const finalState: 'done' | 'degraded' = result?.degraded ? 'degraded' : 'done';
          status.state = finalState;
          return { state: finalState };
        } catch (err) {
          const errMsg = err instanceof Error ? err.message : String(err);
          const isAbort =
            controller.signal.aborted ||
            (err instanceof Error && err.name === 'AbortError') ||
            errMsg.includes('L2_TURN_DELETED') ||
            errMsg.includes('FOREIGN KEY constraint failed');
          if (isAbort) {
            status.state = 'aborted';
            notifyAborted('aborted_during_run');
            return { state: 'aborted' };
          }
          status.state = 'failed';
          status.error = errMsg;
          status.notices = [
            ...(status.notices || []),
            {
              id: `ntc_am_${Date.now().toString(36)}`,
              level: 'error',
              stage: 'Pass 3 · 后台场记',
              title: '后台场记队列执行失败',
              detail: status.error,
              turnId,
              createdAt: Date.now(),
            },
          ];
          try {
            onTurnFailed?.(turnId);
          } catch {
            // ignore mark-failed error if save closed/deleted
          }
          console.warn(`[AftermathQueue ${saveId}/${turnId}] failed:`, status.error);
          log.error('aftermath.failed', `后台场记失败 save=${saveId} turn=${turnId}：${status.error}`, err);
          return { state: 'failed', error: err };
        } finally {
          status.finishedAt = Date.now();
          if (status.state !== 'failed') {
            log.info('aftermath.finish', `场记 ${status.state} save=${saveId} turn=${turnId} (${status.finishedAt - status.startedAt}ms)`);
          }
          const set = this.activeByTurn.get(key);
          if (set) {
            set.delete(entry);
            if (set.size === 0) {
              this.activeByTurn.delete(key);
            }
          }
          if (this.saveTails.get(saveId) === runPromise) {
            this.saveTails.delete(saveId);
          }
        }
      });

    entry = {
      status,
      controller,
      donePromise: runPromise,
    };
    let set = this.activeByTurn.get(key);
    if (!set) {
      set = new Set();
      this.activeByTurn.set(key, set);
    }
    set.add(entry);
    this.saveTails.set(saveId, runPromise);

    return runPromise;
  }

  public setStage(saveId: string, turnId: string, stage: string): void {
    const entry = this.getLatestEntry(saveId, turnId);
    if (entry) entry.status.stage = stage;
  }

  public addNotice(saveId: string, turnId: string, notice: PipelineNotice): void {
    const entry = this.getLatestEntry(saveId, turnId);
    if (entry) {
      entry.status.notices = [...(entry.status.notices || []), notice];
      return;
    }
    const latest = this.latestStatusBySave.get(saveId);
    if (latest && latest.turnId === turnId) {
      latest.notices = [...(latest.notices || []), notice];
    }
  }

  public hasActiveJobForTurn(saveId: string, turnId: string): boolean {
    const set = this.activeByTurn.get(this.turnKey(saveId, turnId));
    return Boolean(set && set.size > 0);
  }

  public cancelForTurn(saveId: string, turnId: string): boolean {
    const set = this.activeByTurn.get(this.turnKey(saveId, turnId));
    if (!set || set.size === 0) return false;
    let signalled = false;
    for (const entry of set) {
      if (!entry.controller.signal.aborted) {
        entry.controller.abort();
        signalled = true;
      }
    }
    return signalled;
  }

  public async cancelAndWaitForTurn(saveId: string, turnId: string): Promise<number> {
    const key = this.turnKey(saveId, turnId);
    let cancelled = 0;
    while (true) {
      const set = this.activeByTurn.get(key);
      if (!set || set.size === 0) return cancelled;
      const entries = Array.from(set);
      for (const entry of entries) {
        if (!entry.controller.signal.aborted) {
          entry.controller.abort();
          cancelled += 1;
        }
      }
      await Promise.allSettled(entries.map((e) => e.donePromise));
    }
  }

  public cancelAllForSave(saveId: string): number {
    const prefix = `${saveId}::`;
    let cancelled = 0;
    for (const [key, set] of this.activeByTurn.entries()) {
      if (!key.startsWith(prefix)) continue;
      for (const entry of set) {
        if (!entry.controller.signal.aborted) {
          entry.controller.abort();
          cancelled += 1;
        }
      }
    }
    return cancelled;
  }

  /**
   * 仅等待 turnIndex < beforeTurnIndex 的祖先回合场记收敛（含正在退场尚未进入 finally 的条目）。
   */
  public async waitForAncestorsIdle(
    saveId: string,
    beforeTurnIndex: number,
    signal?: AbortSignal,
  ): Promise<void> {
    const throwIfAborted = (): void => {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    };
    throwIfAborted();
    while (true) {
      const pending: ActiveJobEntry[] = [];
      for (const set of this.activeByTurn.values()) {
        for (const entry of set) {
          if (entry.status.saveId === saveId && entry.status.turnIndex < beforeTurnIndex) {
            pending.push(entry);
          }
        }
      }
      if (pending.length === 0) return;
      let onAbort: (() => void) | undefined;
      try {
        await Promise.race([
          Promise.allSettled(pending.map((e) => e.donePromise)),
          new Promise<never>((_, reject) => {
            if (!signal) return;
            onAbort = () => reject(new DOMException('Aborted', 'AbortError'));
            signal.addEventListener('abort', onAbort, { once: true });
          }),
        ]);
      } finally {
        if (signal && onAbort) {
          signal.removeEventListener('abort', onAbort);
        }
      }
      throwIfAborted();
    }
  }

  /**
   * 回滚 / 重续提交前调用：中止并等待 turnIndex >= minTurnIndex 的全部旧后缀场记完全退出。
   */
  public async cancelTurnsFromIndex(saveId: string, minTurnIndex: number): Promise<number> {
    let cancelled = 0;
    while (true) {
      const matching: ActiveJobEntry[] = [];
      for (const set of this.activeByTurn.values()) {
        for (const entry of set) {
          if (entry.status.saveId !== saveId || entry.status.turnIndex < minTurnIndex) continue;
          if (!entry.controller.signal.aborted) {
            entry.controller.abort();
            cancelled += 1;
          }
          matching.push(entry);
        }
      }
      if (matching.length === 0) return cancelled;
      await Promise.allSettled(matching.map((e) => e.donePromise));
    }
  }

  /**
   * 等待该存档全部在途场记（含非头回合重抽）收敛落盘；无任务时 0ms 同步返回。
   * 传入 signal 时一旦客户端断流立即中止等待，避免挂死已断开的 SSE。
   */
  public async waitForSaveIdle(saveId: string, signal?: AbortSignal): Promise<void> {
    const throwIfAborted = (): void => {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    };
    throwIfAborted();
    while (true) {
      const tail = this.saveTails.get(saveId);
      if (!tail) return;
      await new Promise<void>((resolve, reject) => {
        let settled = false;
        const onAbort = (): void => {
          if (settled) return;
          settled = true;
          signal?.removeEventListener('abort', onAbort);
          reject(new DOMException('Aborted', 'AbortError'));
        };
        signal?.addEventListener('abort', onAbort, { once: true });
        tail.then(
          () => {
            if (settled) return;
            settled = true;
            signal?.removeEventListener('abort', onAbort);
            resolve();
          },
          () => {
            if (settled) return;
            settled = true;
            signal?.removeEventListener('abort', onAbort);
            resolve();
          },
        );
      });
      throwIfAborted();
      if (this.saveTails.get(saveId) === tail) {
        this.saveTails.delete(saveId);
        return;
      }
    }
  }

  public hasPendingAncestors(saveId: string, beforeTurnIndex: number): boolean {
    for (const set of this.activeByTurn.values()) {
      for (const entry of set) {
        if (
          entry.status.saveId === saveId &&
          entry.status.turnIndex < beforeTurnIndex &&
          !entry.controller.signal.aborted &&
          (entry.status.state === 'queued' || entry.status.state === 'running')
        ) {
          return true;
        }
      }
    }
    return false;
  }

  public getSaveStatus(saveId: string): {
    busy: boolean;
    pendingTurnIds: string[];
    latest: AftermathJobStatus | null;
  } {
    const pendingSet = new Set<string>();
    for (const set of this.activeByTurn.values()) {
      for (const entry of set) {
        if (
          entry.status.saveId === saveId &&
          !entry.controller.signal.aborted &&
          (entry.status.state === 'queued' || entry.status.state === 'running')
        ) {
          pendingSet.add(entry.status.turnId);
        }
      }
    }
    const pendingTurnIds = Array.from(pendingSet);
    return {
      busy: pendingTurnIds.length > 0,
      pendingTurnIds,
      latest: this.latestStatusBySave.get(saveId) || null,
    };
  }

  public clearStatusForSave(saveId: string): void {
    this.latestStatusBySave.delete(saveId);
  }

  public clearStatusFromTurnIndex(saveId: string, minTurnIndex: number): void {
    const latest = this.latestStatusBySave.get(saveId);
    if (latest && latest.turnIndex >= minTurnIndex) {
      this.latestStatusBySave.delete(saveId);
    }
  }
}

export const aftermathQueue = new AftermathQueueManager();
