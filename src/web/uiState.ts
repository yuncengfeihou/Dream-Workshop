import type {
  CopilotUiPrefsPatch,
  SaveUiStatePatch,
  SaveUiStateRecord,
  UiStateDocument,
  UiStatePatch,
} from '../shared/ui-state.js';
import { mergeUiStatePatch } from '../shared/ui-state.js';
import { notifyAuthRequired } from './api.js';

type TimerHandle = ReturnType<typeof globalThis.setTimeout>;

let debounceMs = 450;
let retryBaseBackoffMs = 400;
let maxRetries = 3;

let cachedDoc: UiStateDocument | null = null;
let pending: UiStatePatch = {};
let timer: TimerHandle | null = null;
let flushing = false;
let globalRetryCount = 0;

export interface SaveUiFlushResult {
  ok: boolean;
  conflict?: boolean;
  error?: string;
  uiState?: SaveUiStateRecord;
}

interface PendingSaveUiEntry {
  patch: SaveUiStatePatch;
  timer: TimerHandle | null;
  flushing: boolean;
  flight: Promise<SaveUiFlushResult> | null;
  retryCount: number;
  cancelled: boolean;
}

const saveUiCache = new Map<string, SaveUiStateRecord>();
const saveUiPending = new Map<string, PendingSaveUiEntry>();

/**
 * 供自动化单元测试调节防抖/退避窗口，业务代码严禁调用
 */
export function __configureUiStateTimingsForTest(opts: {
  debounceMs?: number;
  retryBaseBackoffMs?: number;
  maxRetries?: number;
}): void {
  if (opts.debounceMs !== undefined) debounceMs = opts.debounceMs;
  if (opts.retryBaseBackoffMs !== undefined) retryBaseBackoffMs = opts.retryBaseBackoffMs;
  if (opts.maxRetries !== undefined) maxRetries = opts.maxRetries;
}

export function __resetUiStateForTest(): void {
  if (timer !== null) {
    globalThis.clearTimeout(timer);
    timer = null;
  }
  cachedDoc = null;
  pending = {};
  flushing = false;
  globalRetryCount = 0;
  for (const entry of saveUiPending.values()) {
    entry.cancelled = true;
    if (entry.timer !== null) {
      globalThis.clearTimeout(entry.timer);
      entry.timer = null;
    }
  }
  saveUiPending.clear();
  saveUiCache.clear();
  debounceMs = 450;
  retryBaseBackoffMs = 400;
  maxRetries = 3;
}

function hasPending(patch: UiStatePatch): boolean {
  return Boolean(
    patch.activeSaveId !== undefined ||
      patch.theme ||
      patch.ambience ||
      patch.input ||
      patch.shelf ||
      patch.directorQuickChips !== undefined ||
      patch.saveDirectorPrefs !== undefined ||
      patch.copilotPrefs !== undefined,
  );
}

function mergePending(older: UiStatePatch, newer: UiStatePatch): UiStatePatch {
  const next: UiStatePatch = {
    ...(older.activeSaveId !== undefined ? { activeSaveId: older.activeSaveId } : {}),
    ...(older.theme ? { theme: { ...older.theme } } : {}),
    ...(older.ambience ? { ambience: { ...older.ambience } } : {}),
    ...(older.input ? { input: { ...older.input } } : {}),
    ...(older.shelf ? { shelf: { ...older.shelf } } : {}),
    ...(older.directorQuickChips !== undefined ? { directorQuickChips: older.directorQuickChips?.map((chip) => ({ ...chip })) ?? null } : {}),
    ...(older.saveDirectorPrefs !== undefined ? { saveDirectorPrefs: older.saveDirectorPrefs === null ? null : { ...older.saveDirectorPrefs } } : {}),
    ...(older.copilotPrefs !== undefined
      ? {
          copilotPrefs:
            older.copilotPrefs === null
              ? null
              : {
                  ...(older.copilotPrefs.persona ? { persona: older.copilotPrefs.persona } : {}),
                  ...(older.copilotPrefs.customRolePrompts === undefined
                    ? {}
                    : older.copilotPrefs.customRolePrompts === null
                      ? { customRolePrompts: null }
                      : { customRolePrompts: { ...older.copilotPrefs.customRolePrompts } }),
                },
        }
      : {}),
  };
  if (newer.activeSaveId !== undefined) next.activeSaveId = newer.activeSaveId;
  if (newer.theme) next.theme = { ...(next.theme || {}), ...newer.theme };
  if (newer.ambience) next.ambience = { ...(next.ambience || {}), ...newer.ambience };
  if (newer.input) next.input = { ...(next.input || {}), ...newer.input };
  if (newer.shelf) next.shelf = { ...(next.shelf || {}), ...newer.shelf };
  if (newer.directorQuickChips !== undefined) next.directorQuickChips = newer.directorQuickChips?.map((chip) => ({ ...chip })) ?? null;
  if (newer.copilotPrefs !== undefined) {
    if (newer.copilotPrefs === null) {
      next.copilotPrefs = null;
    } else {
      const base: CopilotUiPrefsPatch =
        next.copilotPrefs && next.copilotPrefs !== null ? next.copilotPrefs : {};
      const merged: CopilotUiPrefsPatch = { ...base };
      if (newer.copilotPrefs.persona !== undefined) merged.persona = newer.copilotPrefs.persona;
      if (newer.copilotPrefs.customRolePrompts === null) {
        merged.customRolePrompts = null;
      } else if (newer.copilotPrefs.customRolePrompts !== undefined) {
        const prevCustom =
          base.customRolePrompts && typeof base.customRolePrompts === 'object'
            ? { ...base.customRolePrompts }
            : {};
        merged.customRolePrompts = {
          ...prevCustom,
          ...newer.copilotPrefs.customRolePrompts,
        };
      }
      next.copilotPrefs = merged;
    }
  }
  if (newer.saveDirectorPrefs !== undefined) {
    next.saveDirectorPrefs = newer.saveDirectorPrefs === null
      ? null
      : (() => {
          const mergedPrefs = { ...(next.saveDirectorPrefs || {}) };
          for (const [saveId, newVal] of Object.entries(newer.saveDirectorPrefs)) {
            const prevVal = mergedPrefs[saveId];
            mergedPrefs[saveId] = newVal === null
              ? null
              : prevVal && newVal && typeof prevVal === 'object' && typeof newVal === 'object' && !Array.isArray(prevVal) && !Array.isArray(newVal)
                ? { ...prevVal, ...newVal }
                : newVal;
          }
          return mergedPrefs;
        })();
  }
  return next;
}

export function setUiStateCache(doc: UiStateDocument | null): void {
  cachedDoc = doc;
}

export function getUiStateCache(): UiStateDocument | null {
  return cachedDoc;
}

export async function loadUiState(): Promise<UiStateDocument | null> {
  try {
    const res = await fetch('/api/ui-state');
    if (res.status === 401) notifyAuthRequired();
    if (!res.ok) return cachedDoc;
    const doc = (await res.json()) as UiStateDocument;
    cachedDoc = doc;
    return doc;
  } catch {
    return cachedDoc;
  }
}

async function flushNow(keepalive: boolean): Promise<void> {
  if (flushing || !hasPending(pending)) return;
  const batch = pending;
  pending = {};
  if (timer !== null) {
    globalThis.clearTimeout(timer);
    timer = null;
  }
  flushing = true;
  let shouldContinueFlush = false;
  try {
    const res = await fetch('/api/ui-state', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(batch),
      keepalive,
    });
    if (res.ok) {
      cachedDoc = (await res.json()) as UiStateDocument;
      globalRetryCount = 0;
      shouldContinueFlush = true;
    } else {
      if (res.status === 401) notifyAuthRequired();
      pending = mergePending(batch, pending);
      globalRetryCount += 1;
      if (res.status !== 401 && !keepalive && globalRetryCount <= maxRetries && timer === null) {
        const delay = retryBaseBackoffMs * 2 ** (globalRetryCount - 1);
        timer = globalThis.setTimeout(() => {
          timer = null;
          void flushNow(false);
        }, delay);
      }
    }
  } catch {
    pending = mergePending(batch, pending);
    globalRetryCount += 1;
    if (!keepalive && globalRetryCount <= maxRetries && timer === null) {
      const delay = retryBaseBackoffMs * 2 ** (globalRetryCount - 1);
      timer = globalThis.setTimeout(() => {
        timer = null;
        void flushNow(false);
      }, delay);
    }
  } finally {
    flushing = false;
    if (shouldContinueFlush && hasPending(pending) && timer === null) {
      await flushNow(false);
    }
  }
}

export function queueUiStatePatch(patch: UiStatePatch): void {
  pending = mergePending(pending, patch);
  if (cachedDoc) cachedDoc = mergeUiStatePatch(cachedDoc, patch);
  globalRetryCount = 0;
  if (timer !== null) globalThis.clearTimeout(timer);
  timer = globalThis.setTimeout(() => {
    timer = null;
    void flushNow(false);
  }, debounceMs);
}

export function flushUiState(keepalive = false): Promise<void> {
  if (timer !== null) {
    globalThis.clearTimeout(timer);
    timer = null;
  }
  return flushNow(keepalive);
}

// ==================== Save-level UI State（save_ui_state in SQLite） ====================

export function setSaveUiStateCache(saveId: string, state: SaveUiStateRecord | null): void {
  if (!state) {
    saveUiCache.delete(saveId);
    return;
  }
  saveUiCache.set(saveId, state);
}

export function getSaveUiStateCache(saveId: string): SaveUiStateRecord | null {
  return saveUiCache.get(saveId) ?? null;
}

export function cancelSaveUiStatePending(saveId: string): void {
  const entry = saveUiPending.get(saveId);
  if (!entry) return;
  entry.cancelled = true;
  entry.patch = {};
  if (entry.timer !== null) {
    globalThis.clearTimeout(entry.timer);
    entry.timer = null;
  }
  if (!entry.flushing) {
    saveUiPending.delete(saveId);
  }
}

function hasSavePatch(patch: SaveUiStatePatch): boolean {
  return (
    patch.readingTurnId !== undefined ||
    patch.readingOffset !== undefined ||
    patch.readingAtBottom !== undefined ||
    patch.draftText !== undefined ||
    patch.draftDirectorNote !== undefined
  );
}

function mergeSavePatch(older: SaveUiStatePatch, newer: SaveUiStatePatch): SaveUiStatePatch {
  return {
    ...older,
    ...newer,
    ...(newer.baseTimelineRevision !== undefined
      ? { baseTimelineRevision: newer.baseTimelineRevision }
      : older.baseTimelineRevision !== undefined
        ? { baseTimelineRevision: older.baseTimelineRevision }
        : {}),
  };
}

function flushSaveUiNow(
  saveId: string,
  keepalive: boolean,
  strict = false,
): Promise<SaveUiFlushResult> {
  const entry = saveUiPending.get(saveId);
  if (!entry || entry.cancelled) {
    return Promise.resolve({ ok: true, uiState: saveUiCache.get(saveId) ?? undefined });
  }
  if (entry.flushing && entry.flight) return entry.flight;
  if (entry.timer !== null) {
    globalThis.clearTimeout(entry.timer);
    entry.timer = null;
  }
  if (!hasSavePatch(entry.patch)) {
    if (!entry.flushing) saveUiPending.delete(saveId);
    return Promise.resolve({ ok: true, uiState: saveUiCache.get(saveId) ?? undefined });
  }
  const patchToSend = { ...entry.patch };
  entry.patch = {};
  entry.flushing = true;

  let unauthorized = false;
  let result: SaveUiFlushResult = { ok: false, error: 'UI 状态刷盘未完成' };
  const flight = (async (): Promise<SaveUiFlushResult> => {
    try {
      const res = await fetch(`/api/saves/${encodeURIComponent(saveId)}/ui-state`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(patchToSend),
        keepalive,
      });
      if (entry.cancelled) return { ok: false, error: 'UI 状态刷盘已取消' };

      if (res.status === 401) {
        unauthorized = true;
        notifyAuthRequired();
      }
      if (res.ok) {
        const data = (await res.json()) as { uiState: SaveUiStateRecord };
        if (!entry.cancelled && data?.uiState) {
          saveUiCache.set(saveId, data.uiState);
        }
        entry.retryCount = 0;
        result = { ok: true, uiState: saveUiCache.get(saveId) ?? undefined };
      } else if (res.status === 409) {
        // 时间线已变更：旧 patch（含飞行期间累积的 patch）全部作废，只拉取权威状态。
        entry.patch = {};
        entry.retryCount = 0;
        try {
          const freshRes = await fetch(`/api/saves/${encodeURIComponent(saveId)}/ui-state`);
          if (freshRes.status === 401) {
            unauthorized = true;
            notifyAuthRequired();
          }
          if (!entry.cancelled && freshRes.ok) {
            const freshData = (await freshRes.json()) as { uiState: SaveUiStateRecord };
            if (freshData?.uiState) saveUiCache.set(saveId, freshData.uiState);
          }
        } catch (err) {
          result = {
            ok: false,
            conflict: true,
            error: err instanceof Error ? err.message : String(err),
            uiState: saveUiCache.get(saveId) ?? undefined,
          };
          return result;
        }
        entry.patch = {};
        result = {
          ok: false,
          conflict: true,
          error: '时间线已变更，陈旧 UI 补丁已丢弃',
          uiState: saveUiCache.get(saveId) ?? undefined,
        };
      } else {
        entry.patch = mergeSavePatch(patchToSend, entry.patch);
        entry.retryCount += 1;
        result = { ok: false, error: `HTTP ${res.status}` };
      }
    } catch (err) {
      if (!entry.cancelled) {
        entry.patch = mergeSavePatch(patchToSend, entry.patch);
        entry.retryCount += 1;
        result = { ok: false, error: err instanceof Error ? err.message : String(err) };
      } else {
        result = { ok: false, error: 'UI 状态刷盘已取消' };
      }
    } finally {
      entry.flushing = false;
      const current = saveUiPending.get(saveId);
      if (current === entry) {
        if (entry.cancelled) {
          saveUiPending.delete(saveId);
        } else if (!hasSavePatch(entry.patch) && entry.timer === null) {
          saveUiPending.delete(saveId);
        }
      }
      if (
        !strict &&
        result.ok &&
        !entry.cancelled &&
        hasSavePatch(entry.patch) &&
        entry.timer === null
      ) {
        entry.timer = globalThis.setTimeout(() => {
          entry.timer = null;
          void flushSaveUiNow(saveId, false);
        }, 0);
      } else if (
        !strict &&
        !result.ok &&
        !result.conflict &&
        !unauthorized &&
        !entry.cancelled &&
        entry.retryCount <= maxRetries &&
        entry.timer === null
      ) {
        const delay = retryBaseBackoffMs * 2 ** (entry.retryCount - 1);
        entry.timer = globalThis.setTimeout(() => {
          entry.timer = null;
          void flushSaveUiNow(saveId, false);
        }, delay);
      }
    }
    return result;
  })();
  entry.flight = flight;
  void flight.then(
    () => {
      if (entry.flight === flight) entry.flight = null;
    },
    () => {
      if (entry.flight === flight) entry.flight = null;
    },
  );
  return flight;
}

export function queueSaveUiStatePatch(saveId: string, patch: SaveUiStatePatch): void {
  const prevCache = saveUiCache.get(saveId);
  const baseRev =
    patch.baseTimelineRevision !== undefined
      ? patch.baseTimelineRevision
      : prevCache?.timelineRevision;

  if (prevCache) {
    saveUiCache.set(saveId, {
      ...prevCache,
      ...(patch.readingTurnId !== undefined ? { readingTurnId: patch.readingTurnId } : {}),
      ...(patch.readingOffset !== undefined ? { readingOffset: patch.readingOffset } : {}),
      ...(patch.readingAtBottom !== undefined ? { readingAtBottom: patch.readingAtBottom } : {}),
      ...(patch.draftText !== undefined ? { draftText: patch.draftText } : {}),
      ...(patch.draftDirectorNote !== undefined
        ? { draftDirectorNote: patch.draftDirectorNote }
        : {}),
      updatedAt: Date.now(),
    });
  }

  let existing = saveUiPending.get(saveId);
  if (!existing || existing.cancelled) {
    existing = {
      patch: {},
      timer: null,
      flushing: false,
      flight: null,
      retryCount: 0,
      cancelled: false,
    };
  }
  existing.retryCount = 0;
  existing.patch = mergeSavePatch(existing.patch, {
    ...patch,
    ...(baseRev !== undefined ? { baseTimelineRevision: baseRev } : {}),
  });
  if (existing.timer !== null) globalThis.clearTimeout(existing.timer);
  existing.timer = globalThis.setTimeout(() => {
    existing!.timer = null;
    void flushSaveUiNow(saveId, false);
  }, debounceMs);
  saveUiPending.set(saveId, existing);
}

export async function flushSaveUiState(
  saveId?: string,
  keepalive = false,
): Promise<SaveUiFlushResult> {
  if (saveId) {
    while (true) {
      const result = await flushSaveUiNow(saveId, keepalive, true);
      if (!result.ok) return result;
      const entry = saveUiPending.get(saveId);
      if (!entry || entry.cancelled || !hasSavePatch(entry.patch)) {
        return { ok: true, uiState: saveUiCache.get(saveId) ?? undefined };
      }
    }
  }
  const results = await Promise.all(
    Array.from(saveUiPending.keys()).map((id) => flushSaveUiState(id, keepalive)),
  );
  const failure = results.find((result) => !result.ok);
  return failure ?? { ok: true };
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  window.addEventListener('pagehide', () => {
    void flushUiState(true);
    void flushSaveUiState(undefined, true);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      void flushUiState(true);
      void flushSaveUiState(undefined, true);
    }
  });
}
