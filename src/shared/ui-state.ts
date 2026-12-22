import type { CopilotPersona, ThemePresetId, UiColorMode } from './types.js';
import type { ProseScalePreset, ReadingFontOverride } from './themes.js';
import { COPILOT_PERSONA_IDS, isCopilotPersona } from './copilot-personas.js';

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
  /** 开启后优先使用当前作品封面作为聊天背景（分大区背景仍优先） */
  useCoverAsBackdrop: boolean;
  /** 聊天会话页全屏沉浸背景与毛玻璃外框 */
  immersiveChrome: boolean;
  /** AI 正文卡完全透明，去除气泡背景、边框、阴影与毛玻璃 */
  transparentBubble: boolean;
}

export interface SaveUiStateRecord {
  readingTurnId: string | null;
  readingOffset: number;
  readingAtBottom: boolean;
  draftText: string;
  draftDirectorNote: string;
  timelineRevision: number;
  updatedAt: number;
}

export interface SaveUiStatePatch {
  readingTurnId?: string | null;
  readingOffset?: number;
  readingAtBottom?: boolean;
  draftText?: string;
  draftDirectorNote?: string;
  baseTimelineRevision?: number;
}

export type UiScrollMode = 'lock_turn_start' | 'snap_start_on_done' | 'follow_bottom';

export interface UiInputSettings {
  /** true = Enter 发送；false = Ctrl/Cmd+Enter 发送 */
  enterToSend: boolean;
  /** 新回合生成时的自动滚动策略 */
  scrollMode: UiScrollMode;
  /** 是否在输入区上方展开建议行动选项 */
  showActionOptions: boolean;
  /** 桌面端冷启动默认展开侧边沙盘（移动端始终收起） */
  sidebarDefaultOpen: boolean;
}

export interface DirectorQuickChip {
  id: string;
  label: string;
  snippet: string;
}

export interface SaveDirectorPref {
  intensity?: 'off' | 'balanced' | 'dramatic';
  pinnedNote?: string;
}

export type UiShelfViewMode = 'grid' | 'list';
export type UiShelfSortBy = 'recent' | 'created' | 'title' | 'turns';

export interface UiShelfGroup {
  id: string;
  name: string;
  worldPackIds: string[];
  createdAt: number;
}

export interface UiShelfSettings {
  mobileViewMode: UiShelfViewMode;
  desktopViewMode: UiShelfViewMode;
  sortBy: UiShelfSortBy;
  pinnedWorldPackIds: string[];
  groups: UiShelfGroup[];
}

export interface CopilotUiPrefs {
  persona?: CopilotPersona;
  customRolePrompts?: Partial<Record<CopilotPersona, string>>;
}

export interface CopilotUiPrefsPatch {
  persona?: CopilotPersona;
  customRolePrompts?: Partial<Record<CopilotPersona, string | null>> | null;
}

export interface UiStateDocument {
  version: 2;
  /** 上次打开的存档；启动时优先恢复，失效时回退到最近存档 */
  activeSaveId: string | null;
  theme: UiThemePref;
  ambience: UiAmbienceSettings;
  input: UiInputSettings;
  shelf: UiShelfSettings;
  directorQuickChips?: DirectorQuickChip[];
  saveDirectorPrefs?: Record<string, SaveDirectorPref>;
  copilotPrefs?: CopilotUiPrefs;
  updatedAt: number;
}

export interface UiStatePatch {
  activeSaveId?: string | null;
  theme?: Partial<{
    themePreset: ThemePresetId | 'auto';
    colorMode: UiColorMode | null;
    readingFont: ReadingFontOverride;
    proseScale: ProseScalePreset;
  }>;
  ambience?: Partial<UiAmbienceSettings>;
  input?: Partial<UiInputSettings>;
  shelf?: Partial<UiShelfSettings>;
  directorQuickChips?: DirectorQuickChip[] | null;
  saveDirectorPrefs?: Record<string, SaveDirectorPref | null> | null;
  copilotPrefs?: CopilotUiPrefsPatch | null;
}

export const THEME_PRESET_IDS: ThemePresetId[] = [
  'modern_neutral',
  'classic_ink',
  'cyber_terminal',
];

export const READING_FONT_IDS: ReadingFontOverride[] = ['auto', 'wenkai', 'noto_sans', 'noto_serif'];
export const PROSE_SCALE_IDS: ProseScalePreset[] = ['sm', 'md', 'lg'];
export const SCROLL_MODE_IDS: UiScrollMode[] = ['lock_turn_start', 'snap_start_on_done', 'follow_bottom'];

export const UI_DRAFT_TEXT_MAX = 20000;
export const UI_DRAFT_NOTE_MAX = 2000;
/** 单回合行动输入提交上限（前后端共享唯一真源） */
export const MAX_TURN_ACTION_TEXT_CHARS = 4000;
/** 单回合导演纸条 / 常驻指令提交上限（前后端共享唯一真源） */
export const MAX_DIRECTOR_NOTE_CHARS = 800;
export const UI_STATE_MAX_SAVE_ENTRIES = 300;

export const DEFAULT_DIRECTOR_QUICK_CHIPS: DirectorQuickChip[] = [
  { id: 'slow_detail', label: '慢写细节', snippet: '本轮放慢节奏，细写环境质感、微表情与潜台词。' },
  { id: 'fast_forward', label: '快进过场', snippet: '本轮简略过渡，快速推进至下一关键节点或会面。' },
  { id: 'raise_conflict', label: '拉满冲突', snippet: '本轮放大各方立场分歧与现实阻力，不轻易妥协圆场。' },
  { id: 'daily_breath', label: '纯日常喘息', snippet: '本轮聚焦轻松日常与烟火互动，不额外插入突发危机。' },
  { id: 'restrained_ending', label: '本轮克制留白', snippet: '本轮情绪克制收敛、点到为止，结尾留出余韵与交权空间。' },
];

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
  useCoverAsBackdrop: false,
  immersiveChrome: true,
  transparentBubble: false,
};

export const DEFAULT_UI_INPUT: UiInputSettings = {
  enterToSend: false,
  scrollMode: 'lock_turn_start',
  showActionOptions: true,
  sidebarDefaultOpen: true,
};

export const DEFAULT_UI_SHELF: UiShelfSettings = {
  mobileViewMode: 'grid',
  desktopViewMode: 'grid',
  sortBy: 'recent',
  pinnedWorldPackIds: [],
  groups: [],
};

export function createDefaultUiState(): UiStateDocument {
  return {
    version: 2,
    activeSaveId: null,
    theme: { ...DEFAULT_UI_THEME_PREF },
    ambience: { ...DEFAULT_UI_AMBIENCE },
    input: { ...DEFAULT_UI_INPUT },
    shelf: { ...DEFAULT_UI_SHELF, pinnedWorldPackIds: [], groups: [] },
    directorQuickChips: DEFAULT_DIRECTOR_QUICK_CHIPS.map((chip) => ({ ...chip })),
    saveDirectorPrefs: {},
    updatedAt: Date.now(),
  };
}

export function createDefaultSaveUiState(
  readingTurnId: string | null = null,
  timelineRevision = 0,
): SaveUiStateRecord {
  return {
    readingTurnId,
    readingOffset: 0,
    readingAtBottom: true,
    draftText: '',
    draftDirectorNote: '',
    timelineRevision,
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

function sanitizeActiveSaveId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const id = raw.trim();
  return /^[a-zA-Z0-9_-]{1,160}$/.test(id) ? id : null;
}

export function sanitizeDraftText(raw: unknown): string {
  return safeString(raw, UI_DRAFT_TEXT_MAX) ?? '';
}

export function sanitizeDraftNote(raw: unknown): string {
  return safeString(raw, UI_DRAFT_NOTE_MAX) ?? '';
}

export function clampReadingOffset(raw: unknown): number {
  return clampInt(raw, -1_000_000, 1_000_000, 0);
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
    useCoverAsBackdrop: src.useCoverAsBackdrop === true,
    immersiveChrome: src.immersiveChrome !== false,
    transparentBubble: src.transparentBubble === true,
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
    sidebarDefaultOpen: src.sidebarDefaultOpen !== false,
  };
}

function sanitizeShelf(raw: unknown): UiShelfSettings {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const mobileViewMode: UiShelfViewMode = src.mobileViewMode === 'list' ? 'list' : 'grid';
  const desktopViewMode: UiShelfViewMode = src.desktopViewMode === 'list' ? 'list' : 'grid';
  const sortBy: UiShelfSortBy = src.sortBy === 'created' || src.sortBy === 'title' || src.sortBy === 'turns' ? src.sortBy : 'recent';
  const pinnedWorldPackIds: string[] = [];
  const seenPinned = new Set<string>();
  if (Array.isArray(src.pinnedWorldPackIds)) {
    for (const value of src.pinnedWorldPackIds) {
      if (typeof value !== 'string') continue;
      const id = value.trim();
      if (!/^[a-zA-Z0-9_\-\u4e00-\u9fa5]{1,80}$/.test(id) || seenPinned.has(id)) continue;
      seenPinned.add(id);
      pinnedWorldPackIds.push(id);
      if (pinnedWorldPackIds.length >= 60) break;
    }
  }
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
  return { mobileViewMode, desktopViewMode, sortBy, pinnedWorldPackIds, groups };
}

function sanitizeDirectorChips(raw: unknown): DirectorQuickChip[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: DirectorQuickChip[] = [];
  for (const item of raw.slice(0, 16)) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const id = typeof rec.id === 'string' ? rec.id.trim() : '';
    const label = typeof rec.label === 'string' ? rec.label.trim().slice(0, 24) : '';
    const snippet = typeof rec.snippet === 'string' ? rec.snippet.trim().slice(0, 300) : '';
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id) || !label || !snippet || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, label, snippet });
  }
  return out;
}

function sanitizeSaveDirectorPrefs(raw: unknown): Record<string, SaveDirectorPref> {
  const src = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
  const out: Record<string, SaveDirectorPref> = {};
  for (const [saveId, value] of Object.entries(src).slice(0, UI_STATE_MAX_SAVE_ENTRIES)) {
    if (!/^[a-zA-Z0-9_-]{1,160}$/.test(saveId) || !value || typeof value !== 'object') continue;
    const rec = value as Record<string, unknown>;
    const intensity = rec.intensity === 'off' || rec.intensity === 'balanced' || rec.intensity === 'dramatic' ? rec.intensity : undefined;
    const pinnedNote = typeof rec.pinnedNote === 'string' ? rec.pinnedNote.trim().slice(0, MAX_DIRECTOR_NOTE_CHARS) : '';
    if (!intensity && !pinnedNote) continue;
    out[saveId] = { ...(intensity ? { intensity } : {}), ...(pinnedNote ? { pinnedNote } : {}) };
  }
  return out;
}

function sanitizeCopilotPrefs(raw: unknown): CopilotUiPrefs | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const src = raw as Record<string, unknown>;
  const out: CopilotUiPrefs = {};
  if (isCopilotPersona(src.persona)) out.persona = src.persona;
  if (
    src.customRolePrompts &&
    typeof src.customRolePrompts === 'object' &&
    !Array.isArray(src.customRolePrompts)
  ) {
    const customSrc = src.customRolePrompts as Record<string, unknown>;
    const custom: Partial<Record<CopilotPersona, string>> = {};
    for (const persona of COPILOT_PERSONA_IDS) {
      const value = customSrc[persona];
      if (typeof value !== 'string') continue;
      const clean = value.trim().slice(0, 2000);
      if (clean) custom[persona] = clean;
    }
    if (Object.keys(custom).length > 0) out.customRolePrompts = custom;
  }
  return out.persona || out.customRolePrompts ? out : undefined;
}

export function validateCopilotPrefsPatch(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    return 'copilotPrefs 必须为对象或 null';
  }
  const rec = raw as Record<string, unknown>;
  for (const key of Object.keys(rec)) {
    if (key !== 'persona' && key !== 'customRolePrompts') {
      return `copilotPrefs 不支持字段：${key}`;
    }
  }
  if (rec.persona !== undefined && !isCopilotPersona(rec.persona)) {
    return 'persona 仅支持 companion、playful 或 archivist';
  }
  if (rec.customRolePrompts !== undefined && rec.customRolePrompts !== null) {
    if (typeof rec.customRolePrompts !== 'object' || Array.isArray(rec.customRolePrompts)) {
      return 'customRolePrompts 必须为对象或 null';
    }
    for (const [persona, value] of Object.entries(
      rec.customRolePrompts as Record<string, unknown>,
    )) {
      if (!(COPILOT_PERSONA_IDS as readonly string[]).includes(persona)) {
        return `customRolePrompts 不支持人格：${persona}`;
      }
      if (value === null) continue;
      if (typeof value !== 'string') {
        return 'customRolePrompts 的值必须为字符串或 null';
      }
      if (value.length > 2000) {
        return '自定义人格提示词不能超过 2000 字';
      }
    }
  }
  return null;
}

export function sanitizeUiState(raw: unknown): UiStateDocument {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const copilotPrefs = sanitizeCopilotPrefs(src.copilotPrefs);
  return {
    version: 2,
    activeSaveId: sanitizeActiveSaveId(src.activeSaveId),
    theme: sanitizeTheme(src.theme),
    ambience: sanitizeAmbience(src.ambience),
    input: sanitizeInput(src.input),
    shelf: sanitizeShelf(src.shelf),
    directorQuickChips: src.directorQuickChips === undefined
      ? DEFAULT_DIRECTOR_QUICK_CHIPS.map((chip) => ({ ...chip }))
      : sanitizeDirectorChips(src.directorQuickChips),
    saveDirectorPrefs: sanitizeSaveDirectorPrefs(src.saveDirectorPrefs),
    ...(copilotPrefs ? { copilotPrefs } : {}),
    updatedAt: clampInt(src.updatedAt, 0, Number.MAX_SAFE_INTEGER, Date.now()),
  };
}

export function mergeUiStatePatch(current: UiStateDocument, patch: unknown): UiStateDocument {
  const src = (patch && typeof patch === 'object' ? patch : {}) as UiStatePatch;
  const now = Date.now();
  const next: UiStateDocument = {
    ...current,
    activeSaveId: current.activeSaveId,
    theme: { ...current.theme },
    ambience: { ...current.ambience },
    input: { ...current.input },
    shelf: {
      mobileViewMode: current.shelf.mobileViewMode,
      desktopViewMode: current.shelf.desktopViewMode,
      sortBy: current.shelf.sortBy,
      pinnedWorldPackIds: [...current.shelf.pinnedWorldPackIds],
      groups: current.shelf.groups.map((g) => ({ ...g, worldPackIds: [...g.worldPackIds] })),
    },
    directorQuickChips: current.directorQuickChips?.map((chip) => ({ ...chip })) || [],
    saveDirectorPrefs: { ...(current.saveDirectorPrefs || {}) },
    ...(current.copilotPrefs
      ? {
          copilotPrefs: {
            ...current.copilotPrefs,
            ...(current.copilotPrefs.customRolePrompts
              ? { customRolePrompts: { ...current.copilotPrefs.customRolePrompts } }
              : {}),
          },
        }
      : {}),
    updatedAt: now,
  };

  if (src.activeSaveId !== undefined) {
    next.activeSaveId = src.activeSaveId === null ? null : sanitizeActiveSaveId(src.activeSaveId) ?? next.activeSaveId;
  }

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
    if (a.useCoverAsBackdrop !== undefined) {
      next.ambience.useCoverAsBackdrop = a.useCoverAsBackdrop === true;
    }
    if (a.immersiveChrome !== undefined) {
      next.ambience.immersiveChrome = a.immersiveChrome !== false;
    }
    if (a.transparentBubble !== undefined) {
      next.ambience.transparentBubble = a.transparentBubble === true;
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
    if (src.input.sidebarDefaultOpen !== undefined) {
      next.input.sidebarDefaultOpen = src.input.sidebarDefaultOpen !== false;
    }
  }

  if (src.shelf && typeof src.shelf === 'object') {
    next.shelf = sanitizeShelf({
      mobileViewMode: src.shelf.mobileViewMode !== undefined ? src.shelf.mobileViewMode : next.shelf.mobileViewMode,
      desktopViewMode: src.shelf.desktopViewMode !== undefined ? src.shelf.desktopViewMode : next.shelf.desktopViewMode,
      sortBy: src.shelf.sortBy !== undefined ? src.shelf.sortBy : next.shelf.sortBy,
      pinnedWorldPackIds: src.shelf.pinnedWorldPackIds !== undefined ? src.shelf.pinnedWorldPackIds : next.shelf.pinnedWorldPackIds,
      groups: src.shelf.groups !== undefined ? src.shelf.groups : next.shelf.groups,
    });
  }

  if (src.directorQuickChips !== undefined) {
    if (src.directorQuickChips === null) delete next.directorQuickChips;
    else next.directorQuickChips = sanitizeDirectorChips(src.directorQuickChips);
  }
  if (src.saveDirectorPrefs !== undefined) {
    if (src.saveDirectorPrefs === null) delete next.saveDirectorPrefs;
    else {
      const mergedPrefs = { ...(next.saveDirectorPrefs || {}) };
      for (const [saveId, value] of Object.entries(src.saveDirectorPrefs)) {
        const validSaveId = /^[a-zA-Z0-9_-]{1,160}$/.test(saveId);
        if (value === null) {
          if (validSaveId) delete mergedPrefs[saveId];
          continue;
        }
        if (!validSaveId || !value || typeof value !== 'object' || Array.isArray(value)) {
          continue;
        }
        const prev = mergedPrefs[saveId] || {};
        const intensity = value.intensity === null ? undefined : (value.intensity === 'off' || value.intensity === 'balanced' || value.intensity === 'dramatic') ? value.intensity : prev.intensity;
        const pinnedNote = value.pinnedNote === '' || value.pinnedNote === null ? '' : typeof value.pinnedNote === 'string' ? value.pinnedNote.trim().slice(0, MAX_DIRECTOR_NOTE_CHARS) : prev.pinnedNote;
        if (!intensity && !pinnedNote) delete mergedPrefs[saveId];
        else mergedPrefs[saveId] = { ...(intensity ? { intensity } : {}), ...(pinnedNote ? { pinnedNote } : {}) };
      }
      next.saveDirectorPrefs = Object.fromEntries(Object.entries(mergedPrefs).slice(0, UI_STATE_MAX_SAVE_ENTRIES));
    }
  }

  if (src.copilotPrefs !== undefined) {
    if (src.copilotPrefs === null) {
      delete next.copilotPrefs;
    } else if (src.copilotPrefs && typeof src.copilotPrefs === 'object') {
      const prev = next.copilotPrefs || {};
      let persona = prev.persona;
      if (src.copilotPrefs.persona !== undefined && isCopilotPersona(src.copilotPrefs.persona)) {
        persona = src.copilotPrefs.persona;
      }
      const custom: Partial<Record<CopilotPersona, string>> = {
        ...(prev.customRolePrompts || {}),
      };
      if (src.copilotPrefs.customRolePrompts === null) {
        for (const id of COPILOT_PERSONA_IDS) delete custom[id];
      } else if (
        src.copilotPrefs.customRolePrompts &&
        typeof src.copilotPrefs.customRolePrompts === 'object'
      ) {
        for (const [key, value] of Object.entries(src.copilotPrefs.customRolePrompts)) {
          if (!isCopilotPersona(key)) continue;
          if (value === null) {
            delete custom[key];
          } else if (typeof value === 'string') {
            const clean = value.trim().slice(0, 2000);
            if (clean) custom[key] = clean;
            else delete custom[key];
          }
        }
      }
      const nextPrefs: CopilotUiPrefs = {};
      if (persona) nextPrefs.persona = persona;
      if (Object.keys(custom).length > 0) nextPrefs.customRolePrompts = custom;
      if (nextPrefs.persona || nextPrefs.customRolePrompts) next.copilotPrefs = nextPrefs;
      else delete next.copilotPrefs;
    }
  }

  return next;
}
