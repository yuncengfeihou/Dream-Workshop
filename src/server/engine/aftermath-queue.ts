import type { PipelineNotice } from '../../shared/types.js';
import { log } from '../logger.js';

export interface AftermathJobStatus {
  saveId: string;
  turnId: string;
  proseVersion: number;
  state: 'queued' | 'running' | 'done' | 'aborted' | 'failed';
  /** 运行中的具体阶段（场记抽取 / 记忆向量化 等） */
  stage?: string;
  startedAt: number;
  finishedAt?: number;
  error?: string;
  notices?: PipelineNotice[];
}

interface ActiveJobEntry {
  status: AftermathJobStatus;
  controller: AbortController;
  donePromise: Promise<void>;
}

/**
 * P1.4 Per-Save 串行后台场记队列（绑定 turnId + proseVersion 乐观锁 + AbortController）：
 * - prose_done 后立刻入队执行，前端 0ms 解锁输入/润色/分叉；
 * - 同一 saveId 内部严格串行，杜绝并发写 SQLite 乱序；
 * - 若玩家中途润色正文、重续或触发重场记，自动 abort 旧任务并通过 proseVersion 乐观锁杜绝写脏数据；
 * - 若玩家在同一父节点连续发送下一轮，可 waitForSaveIdle(saveId, signal) 等待整档在途场记收敛后再投影状态。
 */
export class AftermathQueueManager {
  private readonly saveTails = new Map<string, Promise<void>>();
  private readonly activeByTurn = new Map<string, ActiveJobEntry>();
  private readonly latestStatusBySave = new Map<string, AftermathJobStatus>();

  private turnKey(saveId: string, turnId: string): string {
    return `${saveId}::${turnId}`;
  }

  public enqueue(params: {
    saveId: string;
    turnId: string;
    proseVersion: number;
    task: (signal: AbortSignal) => Promise<void>;
  }): Promise<void> {
    const { saveId, turnId, proseVersion, task } = params;
    const key = this.turnKey(saveId, turnId);

    // 若同 turnId 已有旧任务在排队或执行，先中止旧任务
    this.cancelForTurn(saveId, turnId);

    const controller = new AbortController();
    const status: AftermathJobStatus = {
      saveId,
      turnId,
      proseVersion,
      state: 'queued',
      startedAt: Date.now(),
    };
    this.latestStatusBySave.set(saveId, status);

    const prevTail = this.saveTails.get(saveId) || Promise.resolve();
    const runPromise = prevTail
      .catch(() => {})
      .then(async () => {
        if (controller.signal.aborted) {
          status.state = 'aborted';
          status.finishedAt = Date.now();
          return;
        }
        status.state = 'running';
        try {
          await task(controller.signal);
          if (controller.signal.aborted) {
            status.state = 'aborted';
          } else {
            status.state = 'done';
          }
        } catch (err) {
          if (controller.signal.aborted) {
            status.state = 'aborted';
          } else {
            status.state = 'failed';
            status.error = err instanceof Error ? err.message : String(err);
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
            console.warn(`[AftermathQueue ${saveId}/${turnId}] failed:`, status.error);
            log.error('aftermath.failed', `后台场记失败 save=${saveId} turn=${turnId}：${status.error}`, err);
          }
        } finally {
          status.finishedAt = Date.now();
          if (status.state !== 'failed') {
            log.info('aftermath.finish', `场记 ${status.state} save=${saveId} turn=${turnId} (${status.finishedAt - status.startedAt}ms)`);
          }
          const current = this.activeByTurn.get(key);
          if (current?.controller === controller) {
            this.activeByTurn.delete(key);
          }
        }
      });

    this.activeByTurn.set(key, {
      status,
      controller,
      donePromise: runPromise,
    });
    this.saveTails.set(saveId, runPromise);

    return runPromise;
  }

  public setStage(saveId: string, turnId: string, stage: string): void {
    const entry = this.activeByTurn.get(this.turnKey(saveId, turnId));
    if (entry) entry.status.stage = stage;
  }

  public addNotice(saveId: string, turnId: string, notice: PipelineNotice): void {
    const entry = this.activeByTurn.get(this.turnKey(saveId, turnId));
    if (entry) {
      entry.status.notices = [...(entry.status.notices || []), notice];
      return;
    }
    const latest = this.latestStatusBySave.get(saveId);
    if (latest && latest.turnId === turnId) {
      latest.notices = [...(latest.notices || []), notice];
    }
  }

  public cancelForTurn(saveId: string, turnId: string): boolean {
    const key = this.turnKey(saveId, turnId);
    const entry = this.activeByTurn.get(key);
    if (!entry) return false;
    entry.controller.abort();
    entry.status.state = 'aborted';
    entry.status.finishedAt = Date.now();
    this.activeByTurn.delete(key);
    return true;
  }

  public cancelAllForSave(saveId: string): number {
    const prefix = `${saveId}::`;
    let cancelled = 0;
    for (const [key, entry] of Array.from(this.activeByTurn.entries())) {
      if (!key.startsWith(prefix)) continue;
      entry.controller.abort();
      entry.status.state = 'aborted';
      entry.status.finishedAt = Date.now();
      this.activeByTurn.delete(key);
      cancelled += 1;
    }
    return cancelled;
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

  public getSaveStatus(saveId: string): {
    busy: boolean;
    pendingTurnIds: string[];
    latest: AftermathJobStatus | null;
  } {
    const pendingTurnIds: string[] = [];
    for (const entry of this.activeByTurn.values()) {
      if (entry.status.saveId === saveId && (entry.status.state === 'queued' || entry.status.state === 'running')) {
        pendingTurnIds.push(entry.status.turnId);
      }
    }
    return {
      busy: pendingTurnIds.length > 0,
      pendingTurnIds,
      latest: this.latestStatusBySave.get(saveId) || null,
    };
  }
}

export const aftermathQueue = new AftermathQueueManager();
