import type { ThemePresetId, UiColorMode } from './types.js';
import type { ProseScalePreset, ReadingFontOverride } from './themes.js';

export interface UiThemePref {
  themePreset: ThemePresetId | 'auto';
  colorMode?: UiColorMode;
  readingFont: ReadingFontOverride;
  proseScale: ProseScalePreset;
}

export interface UiAmbienceSettings {
  /** 背景暗化遮罩 0–90（%） */
  backdropDim: number;
  /** 背景模糊度 0–24（px） */
  backdropBlur: number;
  /** 阅读卡片不透明度 60–100（%） */
  cardOpacity: number;
  /** 全局默认背景资产 id（scope/file），null 表示无 */
  globalBackground: string | null;
  /** 聊天会话页全屏沉浸背景与毛玻璃外框 */
  immersiveChrome: boolean;
  /** 正文引用文本柔和双色区分 */
  quoteHighlight: boolean;
}

export interface UiSaveDraft {
  text: string;
  directorNote: string;
  updatedAt: number;
}

export interface UiSaveReadingAnchor {
  turnIndex: number;
  turnId?: string;
  /** 该回卡片顶部相对滚动容器顶部的偏移（px，通常 ≤ 0） */
  offset: number;
  /** 上次停留时是否就在阅读流底部 */
  atBottom?: boolean;
  updatedAt: number;
}

export type UiScrollMode = 'lock_turn_start' | 'snap_start_on_done' | 'follow_bottom';

export interface UiInputSettings {
  /** true = Enter 发送；false = Ctrl/Cmd+Enter 发送 */
  enterToSend: boolean;
  /** 新回合生成时的自动滚动策略 */
  scrollMode: UiScrollMode;
  /** 是否在输入区上方展开建议行动选项 */
  showActionOptions: boolean;
}

export interface UiFeatureSettings {
  /** 游玩台聊天全文检索入口 */
  search: boolean;
  /** 游玩台档内整回收藏入口 */
  bookmarks: boolean;
  /** 外置大脑 OOC 研讨室入口（Batch 6C） */
  copilot: boolean;
}

export type UiShelfViewMode = 'grid' | 'list';

export interface UiShelfGroup {
  id: string;
  name: string;
  worldPackIds: string[];
  createdAt: number;
}

export interface UiShelfSettings {
  mobileViewMode: UiShelfViewMode;
  groups: UiShelfGroup[];
}

export interface UiStateDocument {
  version: 1;
  theme: UiThemePref;
  ambience: UiAmbienceSettings;
  input: UiInputSettings;
  features: UiFeatureSettings;
  shelf: UiShelfSettings;
  drafts: Record<string, UiSaveDraft>;
  reading: Record<string, UiSaveReadingAnchor>;
  updatedAt: number;
}

export interface UiStatePatch {
  theme?: Partial<{
    themePreset: ThemePresetId | 'auto';
    colorMode: UiColorMode | null;
    readingFont: ReadingFontOverride;
    proseScale: ProseScalePreset;
  }>;
  ambience?: Partial<UiAmbienceSettings>;
  input?: Partial<UiInputSettings>;
  features?: Partial<UiFeatureSettings>;
  shelf?: Partial<UiShelfSettings>;
  drafts?: Record<string, Partial<Pick<UiSaveDraft, 'text' | 'directorNote'>> | null>;
  reading?: Record<
    string,
    Partial<Pick<UiSaveReadingAnchor, 'turnIndex' | 'turnId' | 'offset' | 'atBottom'>> | null
  >;
}

export const THEME_PRESET_IDS: ThemePresetId[] = [
  'modern_neutral',
  'classic_ink',
  'cyber_terminal',
  'parchment_fantasy',
];

export const READING_FONT_IDS: ReadingFontOverride[] = ['auto', 'wenkai', 'noto_sans', 'noto_serif'];
export const PROSE_SCALE_IDS: ProseScalePreset[] = ['sm', 'md', 'lg'];
export const SCROLL_MODE_IDS: UiScrollMode[] = ['lock_turn_start', 'snap_start_on_done', 'follow_bottom'];

export const UI_DRAFT_TEXT_MAX = 20000;
export const UI_DRAFT_NOTE_MAX = 2000;
export const UI_STATE_MAX_SAVE_ENTRIES = 300;

export const ASSET_SCOPE_RE = /^[a-zA-Z0-9_\-\u4e00-\u9fa5]{1,64}$/;
export const ASSET_FILE_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,96}$/;
export const ASSET_ID_RE = /^[a-zA-Z0-9_\-\u4e00-\u9fa5]{1,64}\/[a-zA-Z0-9][a-zA-Z0-9._-]{0,96}$/;
export const ASSET_MAX_BYTES = 10 * 1024 * 1024;

export const ASSET_MIME_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/avif': 'avif',
  'image/gif': 'gif',
};

export const ASSET_EXT_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  avif: 'image/avif',
  gif: 'image/gif',
};

export const DEFAULT_UI_THEME_PREF: UiThemePref = {
  themePreset: 'auto',
  readingFont: 'auto',
  proseScale: 'md',
};

export const DEFAULT_UI_AMBIENCE: UiAmbienceSettings = {
  backdropDim: 24,
  backdropBlur: 0,
  cardOpacity: 92,
  globalBackground: null,
  immersiveChrome: true,
  quoteHighlight: true,
};

export const DEFAULT_UI_INPUT: UiInputSettings = {
  enterToSend: false,
  scrollMode: 'lock_turn_start',
  showActionOptions: true,
};

export const DEFAULT_UI_FEATURES: UiFeatureSettings = {
  search: true,
  bookmarks: true,
  copilot: true,
};

export const DEFAULT_UI_SHELF: UiShelfSettings = {
  mobileViewMode: 'grid',
  groups: [],
};

export function createDefaultUiState(): UiStateDocument {
  return {
    version: 1,
    theme: { ...DEFAULT_UI_THEME_PREF },
    ambience: { ...DEFAULT_UI_AMBIENCE },
    input: { ...DEFAULT_UI_INPUT },
    features: { ...DEFAULT_UI_FEATURES },
    shelf: { mobileViewMode: 'grid', groups: [] },
    drafts: {},
    reading: {},
    updatedAt: Date.now(),
  };
}

function clampInt(raw: unknown, min: number, max: number, fallback: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function safeString(raw: unknown, maxLen: number): string | undefined {
  if (typeof raw !== 'string') return undefined;
  return raw.slice(0, maxLen);
}

export function isSafeAssetId(raw: unknown): raw is string {
  return typeof raw === 'string' && ASSET_ID_RE.test(raw);
}

function sanitizeAssetId(raw: unknown): string | null {
  return isSafeAssetId(raw) ? raw : null;
}

function sanitizeTheme(raw: unknown): UiThemePref {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const themePreset =
    src.themePreset === 'auto' || THEME_PRESET_IDS.includes(src.themePreset as ThemePresetId)
      ? (src.themePreset as ThemePresetId | 'auto')
      : 'auto';
  const colorMode = src.colorMode === 'dark' || src.colorMode === 'light' ? (src.colorMode as UiColorMode) : undefined;
  const readingFont = READING_FONT_IDS.includes(src.readingFont as ReadingFontOverride)
    ? (src.readingFont as ReadingFontOverride)
    : 'auto';
  const proseScale = PROSE_SCALE_IDS.includes(src.proseScale as ProseScalePreset)
    ? (src.proseScale as ProseScalePreset)
    : 'md';
  return { themePreset, colorMode, readingFont, proseScale };
}

function sanitizeAmbience(raw: unknown): UiAmbienceSettings {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    backdropDim: clampInt(src.backdropDim, 0, 90, DEFAULT_UI_AMBIENCE.backdropDim),
    backdropBlur: clampInt(src.backdropBlur, 0, 24, DEFAULT_UI_AMBIENCE.backdropBlur),
    cardOpacity: clampInt(src.cardOpacity, 60, 100, DEFAULT_UI_AMBIENCE.cardOpacity),
    globalBackground: sanitizeAssetId(src.globalBackground),
    immersiveChrome: src.immersiveChrome !== false,
    quoteHighlight: src.quoteHighlight !== false,
  };
}

function sanitizeDraft(raw: unknown): UiSaveDraft | null {
  if (!raw || typeof raw !== 'object') return null;
  const src = raw as Record<string, unknown>;
  const text = safeString(src.text, UI_DRAFT_TEXT_MAX) ?? '';
  const directorNote = safeString(src.directorNote, UI_DRAFT_NOTE_MAX) ?? '';
  if (!text.trim() && !directorNote.trim()) return null;
  return {
    text,
    directorNote,
    updatedAt: clampInt(src.updatedAt, 0, Number.MAX_SAFE_INTEGER, Date.now()),
  };
}

function sanitizeAnchor(raw: unknown): UiSaveReadingAnchor | null {
  if (!raw || typeof raw !== 'object') return null;
  const src = raw as Record<string, unknown>;
  const turnIndex = clampInt(src.turnIndex, 0, 1_000_000, 0);
  const offset = clampInt(src.offset, -1_000_000, 1_000_000, 0);
  const turnId = safeString(src.turnId, 80);
  return {
    turnIndex,
    ...(turnId ? { turnId } : {}),
    offset,
    ...(src.atBottom === true ? { atBottom: true } : {}),
    updatedAt: clampInt(src.updatedAt, 0, Number.MAX_SAFE_INTEGER, Date.now()),
  };
}

function sanitizeInput(raw: unknown): UiInputSettings {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const scrollMode = SCROLL_MODE_IDS.includes(src.scrollMode as UiScrollMode)
    ? (src.scrollMode as UiScrollMode)
    : DEFAULT_UI_INPUT.scrollMode;
  return {
    enterToSend: src.enterToSend === true,
    scrollMode,
    showActionOptions: src.showActionOptions !== false,
  };
}

function sanitizeFeatures(raw: unknown): UiFeatureSettings {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    search: src.search !== false,
    bookmarks: src.bookmarks !== false,
    copilot: src.copilot !== false,
  };
}

function sanitizeShelf(raw: unknown): UiShelfSettings {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const mobileViewMode: UiShelfViewMode = src.mobileViewMode === 'list' ? 'list' : 'grid';
  const rawGroups = Array.isArray(src.groups) ? src.groups : [];
  const groups: UiShelfGroup[] = [];
  const seenGroupIds = new Set<string>();
  const seenWorkPackIds = new Set<string>();
  for (const item of rawGroups) {
    if (groups.length >= 60) break;
    if (!item || typeof item !== 'object') continue;
    const g = item as Record<string, unknown>;
    const id = typeof g.id === 'string' ? g.id.trim() : '';
    const name = typeof g.name === 'string' ? g.name.trim().slice(0, 32) : '';
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id) || !name || seenGroupIds.has(id)) continue;
    seenGroupIds.add(id);
    const wpIds: string[] = [];
    if (Array.isArray(g.worldPackIds)) {
      for (const rawWp of g.worldPackIds) {
        if (typeof rawWp !== 'string') continue;
        const wpId = rawWp.trim();
        if (!/^[a-zA-Z0-9_\-\u4e00-\u9fa5]{1,80}$/.test(wpId) || seenWorkPackIds.has(wpId)) continue;
        seenWorkPackIds.add(wpId);
        wpIds.push(wpId);
      }
    }
    groups.push({
      id,
      name,
      worldPackIds: wpIds,
      createdAt: clampInt(g.createdAt, 0, Number.MAX_SAFE_INTEGER, Date.now()),
    });
  }
  return { mobileViewMode, groups };
}

export function sanitizeUiState(raw: unknown): UiStateDocument {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const draftsSrc = (src.drafts && typeof src.drafts === 'object' ? src.drafts : {}) as Record<string, unknown>;
  const readingSrc = (src.reading && typeof src.reading === 'object' ? src.reading : {}) as Record<string, unknown>;
  const drafts: Record<string, UiSaveDraft> = {};
  for (const [saveId, value] of Object.entries(draftsSrc)) {
    if (!/^[a-zA-Z0-9_-]{1,80}$/.test(saveId)) continue;
    const draft = sanitizeDraft(value);
    if (draft) drafts[saveId] = draft;
  }
  const reading: Record<string, UiSaveReadingAnchor> = {};
  for (const [saveId, value] of Object.entries(readingSrc)) {
    if (!/^[a-zA-Z0-9_-]{1,80}$/.test(saveId)) continue;
    const anchor = sanitizeAnchor(value);
    if (anchor) reading[saveId] = anchor;
  }
  return {
    version: 1,
    theme: sanitizeTheme(src.theme),
    ambience: sanitizeAmbience(src.ambience),
    input: sanitizeInput(src.input),
    features: sanitizeFeatures(src.features),
    shelf: sanitizeShelf(src.shelf),
    drafts,
    reading,
    updatedAt: clampInt(src.updatedAt, 0, Number.MAX_SAFE_INTEGER, Date.now()),
  };
}

function trimEntries<T extends { updatedAt: number }>(map: Record<string, T>): Record<string, T> {
  const entries = Object.entries(map);
  if (entries.length <= UI_STATE_MAX_SAVE_ENTRIES) return map;
  entries.sort((a, b) => b[1].updatedAt - a[1].updatedAt);
  return Object.fromEntries(entries.slice(0, UI_STATE_MAX_SAVE_ENTRIES));
}

export function mergeUiStatePatch(current: UiStateDocument, patch: unknown): UiStateDocument {
  const src = (patch && typeof patch === 'object' ? patch : {}) as UiStatePatch;
  const now = Date.now();
  const next: UiStateDocument = {
    ...current,
    theme: { ...current.theme },
    ambience: { ...current.ambience },
    input: { ...current.input },
    features: { ...current.features },
    shelf: {
      mobileViewMode: current.shelf.mobileViewMode,
      groups: current.shelf.groups.map((g) => ({ ...g, worldPackIds: [...g.worldPackIds] })),
    },
    drafts: { ...current.drafts },
    reading: { ...current.reading },
    updatedAt: now,
  };

  if (src.theme && typeof src.theme === 'object') {
    const t = src.theme;
    if (t.themePreset !== undefined) {
      next.theme.themePreset =
        t.themePreset === 'auto' || THEME_PRESET_IDS.includes(t.themePreset) ? t.themePreset : next.theme.themePreset;
    }
    if (t.colorMode !== undefined) {
      if (t.colorMode === null) delete next.theme.colorMode;
      else if (t.colorMode === 'dark' || t.colorMode === 'light') next.theme.colorMode = t.colorMode;
    }
    if (t.readingFont !== undefined && READING_FONT_IDS.includes(t.readingFont)) {
      next.theme.readingFont = t.readingFont;
    }
    if (t.proseScale !== undefined && PROSE_SCALE_IDS.includes(t.proseScale)) {
      next.theme.proseScale = t.proseScale;
    }
  }

  if (src.ambience && typeof src.ambience === 'object') {
    const a = src.ambience;
    if (a.backdropDim !== undefined) {
      next.ambience.backdropDim = clampInt(a.backdropDim, 0, 90, next.ambience.backdropDim);
    }
    if (a.backdropBlur !== undefined) {
      next.ambience.backdropBlur = clampInt(a.backdropBlur, 0, 24, next.ambience.backdropBlur);
    }
    if (a.cardOpacity !== undefined) {
      next.ambience.cardOpacity = clampInt(a.cardOpacity, 60, 100, next.ambience.cardOpacity);
    }
    if (a.globalBackground !== undefined) {
      next.ambience.globalBackground = a.globalBackground === null ? null : sanitizeAssetId(a.globalBackground);
    }
    if (a.immersiveChrome !== undefined) {
      next.ambience.immersiveChrome = a.immersiveChrome !== false;
    }
    if (a.quoteHighlight !== undefined) {
      next.ambience.quoteHighlight = a.quoteHighlight !== false;
    }
  }

  if (src.input && typeof src.input === 'object') {
    if (src.input.enterToSend !== undefined) {
      next.input.enterToSend = src.input.enterToSend === true;
    }
    if (src.input.scrollMode !== undefined && SCROLL_MODE_IDS.includes(src.input.scrollMode)) {
      next.input.scrollMode = src.input.scrollMode;
    }
    if (src.input.showActionOptions !== undefined) {
      next.input.showActionOptions = src.input.showActionOptions !== false;
    }
  }

  if (src.features && typeof src.features === 'object') {
    if (src.features.search !== undefined) next.features.search = src.features.search !== false;
    if (src.features.bookmarks !== undefined) next.features.bookmarks = src.features.bookmarks !== false;
    if (src.features.copilot !== undefined) next.features.copilot = src.features.copilot !== false;
  }

  if (src.shelf && typeof src.shelf === 'object') {
    next.shelf = sanitizeShelf({
      mobileViewMode: src.shelf.mobileViewMode !== undefined ? src.shelf.mobileViewMode : next.shelf.mobileViewMode,
      groups: src.shelf.groups !== undefined ? src.shelf.groups : next.shelf.groups,
    });
  }

  if (src.drafts && typeof src.drafts === 'object') {
    for (const [saveId, value] of Object.entries(src.drafts)) {
      if (!/^[a-zA-Z0-9_-]{1,80}$/.test(saveId)) continue;
      if (value === null) {
        delete next.drafts[saveId];
        continue;
      }
      if (!value || typeof value !== 'object') continue;
      const prev = next.drafts[saveId];
      const merged = sanitizeDraft({
        text: value.text !== undefined ? value.text : prev?.text,
        directorNote: value.directorNote !== undefined ? value.directorNote : prev?.directorNote,
        updatedAt: now,
      });
      if (merged) next.drafts[saveId] = merged;
      else delete next.drafts[saveId];
    }
    next.drafts = trimEntries(next.drafts);
  }

  if (src.reading && typeof src.reading === 'object') {
    for (const [saveId, value] of Object.entries(src.reading)) {
      if (!/^[a-zA-Z0-9_-]{1,80}$/.test(saveId)) continue;
      if (value === null) {
        delete next.reading[saveId];
        continue;
      }
      if (!value || typeof value !== 'object') continue;
      const prev = next.reading[saveId];
      const merged = sanitizeAnchor({
        turnIndex: value.turnIndex !== undefined ? value.turnIndex : prev?.turnIndex,
        turnId: value.turnId !== undefined ? value.turnId : prev?.turnId,
        offset: value.offset !== undefined ? value.offset : prev?.offset,
        atBottom: value.atBottom !== undefined ? value.atBottom : prev?.atBottom,
        updatedAt: now,
      });
      if (merged) next.reading[saveId] = merged;
    }
    next.reading = trimEntries(next.reading);
  }

  return next;
}