import type {
  UiSaveDraft,
  UiSaveReadingAnchor,
  UiStateDocument,
  UiStatePatch,
} from '../shared/ui-state.js';

let cachedDoc: UiStateDocument | null = null;
let pending: UiStatePatch = {};
let timer: number | null = null;
let flushing = false;
const localDrafts: Record<string, UiSaveDraft | null> = {};
const localReading: Record<string, UiSaveReadingAnchor | null> = {};

function hasPending(patch: UiStatePatch): boolean {
  return Boolean(
    patch.theme ||
      patch.ambience ||
      patch.input ||
      patch.features ||
      (patch.drafts && Object.keys(patch.drafts).length > 0) ||
      (patch.reading && Object.keys(patch.reading).length > 0),
  );
}

function mergePending(target: UiStatePatch, patch: UiStatePatch): UiStatePatch {
  const next: UiStatePatch = {
    ...(target.theme ? { theme: { ...target.theme } } : {}),
    ...(target.ambience ? { ambience: { ...target.ambience } } : {}),
    ...(target.input ? { input: { ...target.input } } : {}),
    ...(target.features ? { features: { ...target.features } } : {}),
    ...(target.drafts ? { drafts: { ...target.drafts } } : {}),
    ...(target.reading ? { reading: { ...target.reading } } : {}),
  };
  if (patch.theme) next.theme = { ...(next.theme || {}), ...patch.theme };
  if (patch.ambience) next.ambience = { ...(next.ambience || {}), ...patch.ambience };
  if (patch.input) next.input = { ...(next.input || {}), ...patch.input };
  if (patch.features) next.features = { ...(next.features || {}), ...patch.features };
  if (patch.drafts) {
    const drafts = { ...(next.drafts || {}) };
    for (const [key, value] of Object.entries(patch.drafts)) {
      if (value === null) {
        drafts[key] = null;
      } else {
        const prev = drafts[key];
        drafts[key] = { ...(prev && prev !== null ? prev : {}), ...value };
      }
    }
    next.drafts = drafts;
  }
  if (patch.reading) {
    const reading = { ...(next.reading || {}) };
    for (const [key, value] of Object.entries(patch.reading)) {
      if (value === null) {
        reading[key] = null;
      } else {
        const prev = reading[key];
        reading[key] = { ...(prev && prev !== null ? prev : {}), ...value };
      }
    }
    next.reading = reading;
  }
  return next;
}

export function setUiStateCache(doc: UiStateDocument | null): void {
  cachedDoc = doc;
}

export function getUiStateCache(): UiStateDocument | null {
  return cachedDoc;
}

export function getDraft(saveId: string): UiSaveDraft | null {
  const local = localDrafts[saveId];
  if (local !== undefined) return local;
  return cachedDoc?.drafts[saveId] ?? null;
}

export function getReadingAnchor(saveId: string): UiSaveReadingAnchor | null {
  const local = localReading[saveId];
  if (local !== undefined) return local;
  return cachedDoc?.reading[saveId] ?? null;
}

export async function loadUiState(): Promise<UiStateDocument | null> {
  try {
    const res = await fetch('/api/ui-state');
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
  const payload = JSON.stringify(pending);
  pending = {};
  if (timer !== null) {
    window.clearTimeout(timer);
    timer = null;
  }
  flushing = true;
  try {
    const res = await fetch('/api/ui-state', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: payload,
      keepalive,
    });
    if (res.ok) {
      cachedDoc = (await res.json()) as UiStateDocument;
    }
  } catch {
    // 网络暂不可用：丢弃本批，等待下一次用户操作重新写入
  } finally {
    flushing = false;
  }
}

export function queueUiStatePatch(patch: UiStatePatch): void {
  if (patch.drafts) {
    for (const [saveId, value] of Object.entries(patch.drafts)) {
      if (value === null) {
        localDrafts[saveId] = null;
      } else {
        const prev = localDrafts[saveId] ?? cachedDoc?.drafts[saveId] ?? null;
        localDrafts[saveId] = {
          text: value.text !== undefined ? value.text : prev?.text ?? '',
          directorNote:
            value.directorNote !== undefined ? value.directorNote : prev?.directorNote ?? '',
          updatedAt: Date.now(),
        };
      }
    }
  }
  if (patch.reading) {
    for (const [saveId, value] of Object.entries(patch.reading)) {
      if (value === null) {
        localReading[saveId] = null;
      } else {
        const prev = localReading[saveId] ?? cachedDoc?.reading[saveId] ?? null;
        localReading[saveId] = {
          turnIndex: value.turnIndex !== undefined ? value.turnIndex : prev?.turnIndex ?? 0,
          ...(value.turnId !== undefined ? { turnId: value.turnId } : prev?.turnId ? { turnId: prev.turnId } : {}),
          offset: value.offset !== undefined ? value.offset : prev?.offset ?? 0,
          ...(value.atBottom !== undefined ? { atBottom: value.atBottom } : prev?.atBottom ? { atBottom: true } : {}),
          updatedAt: Date.now(),
        };
      }
    }
  }
  pending = mergePending(pending, patch);
  if (timer !== null) window.clearTimeout(timer);
  timer = window.setTimeout(() => {
    timer = null;
    void flushNow(false);
  }, 450);
}

export function flushUiState(keepalive = false): void {
  if (timer !== null) {
    window.clearTimeout(timer);
    timer = null;
  }
  void flushNow(keepalive);
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => flushUiState(true));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushUiState(true);
  });
}