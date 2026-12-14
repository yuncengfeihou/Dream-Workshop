import type { AftermathJobStatus } from '../shared/types.js';

export type AftermathWatchPhase = 'idle' | 'busy' | 'uncertain';

export interface AftermathStatusPayload {
  busy: boolean;
  pendingTurnIds: string[];
  latest: AftermathJobStatus | null;
}

export interface AftermathWatchState {
  saveId: string | null;
  phase: AftermathWatchPhase;
  stage: string;
  elapsedSec: number;
  attempt: number;
  consecutiveErrors: number;
  status: AftermathStatusPayload | null;
}

export interface AftermathWatcher {
  start: (saveId: string, initialStage?: string) => void;
  recheck: (saveId: string) => void;
  stop: () => void;
  getState: () => AftermathWatchState;
}

interface AftermathWatcherOptions {
  fetchStatus: (
    saveId: string,
    options: { signal: AbortSignal; timeoutMs: number },
  ) => Promise<{ aftermathStatus: AftermathStatusPayload }>;
  onUpdate?: (state: AftermathWatchState) => void;
  onSettled?: (state: AftermathWatchState) => void;
  onUncertain?: (state: AftermathWatchState) => void;
  now?: () => number;
  setTimeout?: (callback: () => void, delayMs: number) => unknown;
  clearTimeout?: (handle: unknown) => void;
  pollDelayMs?: number;
  slowPollDelayMs?: number;
  requestTimeoutMs?: number;
  maxAttempts?: number;
  maxConsecutiveErrors?: number;
}

export function isAftermathBlocking(phase: AftermathWatchPhase): boolean {
  return phase === 'busy' || phase === 'uncertain';
}

export function createAftermathWatcher(options: AftermathWatcherOptions): AftermathWatcher {
  const now = options.now ?? Date.now;
  const schedule = options.setTimeout ?? ((callback: () => void, delayMs: number) => globalThis.setTimeout(callback, delayMs));
  const cancelTimer = options.clearTimeout ?? ((handle: unknown) => globalThis.clearTimeout(handle as ReturnType<typeof globalThis.setTimeout>));
  const pollDelayMs = options.pollDelayMs ?? 1500;
  const slowPollDelayMs = options.slowPollDelayMs ?? 3000;
  const requestTimeoutMs = options.requestTimeoutMs ?? 15_000;
  const maxAttempts = options.maxAttempts ?? 300;
  const maxConsecutiveErrors = options.maxConsecutiveErrors ?? 10;

  let generation = 0;
  let saveId: string | null = null;
  let phase: AftermathWatchPhase = 'idle';
  let stage = '';
  let startedAt = now();
  let attempt = 0;
  let consecutiveErrors = 0;
  let status: AftermathStatusPayload | null = null;
  let controller: AbortController | null = null;
  let timer: unknown = null;

  const getState = (): AftermathWatchState => ({
    saveId,
    phase,
    stage,
    elapsedSec: Math.max(0, Math.floor((now() - startedAt) / 1000)),
    attempt,
    consecutiveErrors,
    status,
  });

  const emit = () => options.onUpdate?.(getState());

  const cancelCurrent = () => {
    generation += 1;
    if (timer !== null) {
      cancelTimer(timer);
      timer = null;
    }
    if (controller) {
      controller.abort();
      controller = null;
    }
  };

  const enterUncertain = (forceNotify = false) => {
    if (phase === 'uncertain' && !forceNotify) return;
    phase = 'uncertain';
    emit();
    options.onUncertain?.(getState());
  };

  const settle = () => {
    phase = 'idle';
    stage = '';
    emit();
    options.onSettled?.(getState());
  };

  const request = (isRecheck: boolean) => {
    if (!saveId || controller || phase === 'uncertain' && !isRecheck) return;
    const requestGeneration = generation;
    const requestSaveId = saveId;
    attempt += 1;
    const requestController = new AbortController();
    controller = requestController;
    emit();
    void options.fetchStatus(requestSaveId, { signal: requestController.signal, timeoutMs: requestTimeoutMs })
      .then((response) => {
        if (requestGeneration !== generation || requestSaveId !== saveId) return;
        controller = null;
        consecutiveErrors = 0;
        status = response.aftermathStatus;
        stage = status.latest?.stage || '';
        if (!status.busy) {
          settle();
          return;
        }
        if (attempt >= maxAttempts) {
          enterUncertain();
          return;
        }
        phase = 'busy';
        emit();
        const delay = attempt >= 40 ? slowPollDelayMs : pollDelayMs;
        timer = schedule(() => {
          timer = null;
          request(false);
        }, delay);
      })
      .catch(() => {
        if (requestGeneration !== generation || requestSaveId !== saveId) return;
        controller = null;
        consecutiveErrors += 1;
        if (isRecheck || consecutiveErrors >= maxConsecutiveErrors || attempt >= maxAttempts) {
          enterUncertain(isRecheck);
          return;
        }
        emit();
        const delay = attempt >= 40 ? slowPollDelayMs : pollDelayMs;
        timer = schedule(() => {
          timer = null;
          request(false);
        }, delay);
      });
  };

  const start = (nextSaveId: string, initialStage = '') => {
    cancelCurrent();
    saveId = nextSaveId;
    phase = 'busy';
    stage = initialStage;
    startedAt = now();
    attempt = 0;
    consecutiveErrors = 0;
    status = null;
    emit();
    request(false);
  };

  const recheck = (nextSaveId: string) => {
    const sameSave = saveId === nextSaveId;
    cancelCurrent();
    saveId = nextSaveId;
    if (!sameSave || phase === 'idle') {
      startedAt = now();
      status = null;
      stage = '';
      phase = 'busy';
    }
    attempt = 0;
    consecutiveErrors = 0;
    emit();
    request(true);
  };

  const stop = () => {
    cancelCurrent();
    saveId = null;
    phase = 'idle';
    stage = '';
    status = null;
    startedAt = now();
    attempt = 0;
    consecutiveErrors = 0;
  };

  return { start, recheck, stop, getState };
}
