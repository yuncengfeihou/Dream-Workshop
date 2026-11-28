import fs from 'node:fs';
import {
  createDefaultUiState,
  mergeUiStatePatch,
  sanitizeUiState,
  type UiStateDocument,
} from '../shared/ui-state.js';
import { UI_STATE_PATH } from './config.js';

function writeUiState(doc: UiStateDocument): void {
  const tmp = `${UI_STATE_PATH}.${process.pid}.${Date.now()}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(doc, null, 2), 'utf8');
    fs.renameSync(tmp, UI_STATE_PATH);
  } catch (err) {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch {
      // ignore cleanup failure
    }
    throw err;
  }
}

export function readUiState(): UiStateDocument {
  try {
    if (!fs.existsSync(UI_STATE_PATH)) {
      const doc = createDefaultUiState();
      writeUiState(doc);
      return doc;
    }
    const raw = JSON.parse(fs.readFileSync(UI_STATE_PATH, 'utf8')) as unknown;
    return sanitizeUiState(raw);
  } catch (err) {
    console.warn('[UiState] 读取失败，回退默认外观状态', err instanceof Error ? err.message : String(err));
    return createDefaultUiState();
  }
}

export function patchUiState(patch: unknown): UiStateDocument {
  const next = mergeUiStatePatch(readUiState(), patch);
  writeUiState(next);
  return next;
}

export function dropUiStateForSave(saveId: string): void {
  const doc = readUiState();
  let changed = false;
  if (doc.drafts[saveId]) {
    delete doc.drafts[saveId];
    changed = true;
  }
  if (doc.reading[saveId]) {
    delete doc.reading[saveId];
    changed = true;
  }
  if (!changed) return;
  doc.updatedAt = Date.now();
  writeUiState(doc);
}

export function dropUiStateForWorldPack(worldPackId: string, saveIds: string[]): void {
  const doc = readUiState();
  let changed = false;
  for (const saveId of saveIds) {
    if (doc.drafts[saveId]) {
      delete doc.drafts[saveId];
      changed = true;
    }
    if (doc.reading[saveId]) {
      delete doc.reading[saveId];
      changed = true;
    }
  }
  const nextGroups = doc.shelf.groups.map((g) => {
    const filtered = g.worldPackIds.filter((id) => id !== worldPackId);
    if (filtered.length !== g.worldPackIds.length) {
      changed = true;
      return { ...g, worldPackIds: filtered };
    }
    return g;
  });
  if (!changed) return;
  doc.shelf.groups = nextGroups;
  doc.updatedAt = Date.now();
  writeUiState(doc);
}