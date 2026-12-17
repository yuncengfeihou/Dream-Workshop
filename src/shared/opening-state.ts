import type {
  CharacterLiveState,
  DirectedStance,
  LiveWorldState,
  OpeningCharacterOverride,
  OpeningInitialStateOverrides,
  OpeningProtagonistOverride,
  WorldPackEntity,
  WorldPackMeta,
  WorldPackOpening,
} from './types.js';
import { isProtagonistPlaceholder } from './protagonist-placeholders.js';
import { resolveCurrentRegion, resolveWorldCapabilities } from './world-capabilities.js';

const VALID_LIFE_STATUSES = new Set(['未登场', '活跃', '外放退场', '已故']);

function cleanNonEmptyString(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const clean = raw.trim();
  return clean || undefined;
}

function cleanFiniteNumber(raw: unknown, opts?: { min?: number; max?: number }): number | undefined {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return undefined;
  if (opts?.min !== undefined && raw < opts.min) return undefined;
  if (opts?.max !== undefined && raw > opts.max) return undefined;
  return raw;
}

function cleanNumberRecord(raw: unknown): Record<string, number> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const out: Record<string, number> = {};
  for (const [rawKey, value] of Object.entries(raw as Record<string, unknown>)) {
    const key = rawKey.trim();
    const num = cleanFiniteNumber(value);
    if (!key || num === undefined) continue;
    out[key] = num;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function normalizeOpeningCharacterOverride(raw: unknown): OpeningCharacterOverride | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const src = raw as Record<string, unknown>;
  const out: OpeningCharacterOverride = {};
  if (typeof src.status === 'string' && VALID_LIFE_STATUSES.has(src.status.trim())) {
    out.status = src.status.trim() as NonNullable<OpeningCharacterOverride['status']>;
  }
  for (const key of ['role', 'attitude', 'delta', 'location', 'region'] as const) {
    const clean = cleanNonEmptyString(src[key]);
    if (clean !== undefined) out[key] = clean;
  }
  const metrics = cleanNumberRecord(src.metrics);
  if (metrics) out.metrics = metrics;
  return Object.keys(out).length > 0 ? out : undefined;
}

function normalizeOpeningProtagonistOverride(raw: unknown): OpeningProtagonistOverride | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const src = raw as Record<string, unknown>;
  const out: OpeningProtagonistOverride = {};
  const baseAge = cleanFiniteNumber(src.baseAge, { min: 0 });
  if (baseAge !== undefined) out.baseAge = baseAge;
  const age = cleanFiniteNumber(src.age, { min: 0 });
  if (age !== undefined) out.age = age;
  for (const key of ['rankTitle', 'health', 'currentFocus'] as const) {
    const clean = cleanNonEmptyString(src[key]);
    if (clean !== undefined) out[key] = clean;
  }
  const meters = cleanNumberRecord(src.meters);
  if (meters) out.meters = meters;
  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * 归一化开场白稀疏局部覆盖：递归剔除空字段、空 protagonist、空 meters、空 characters；
 * 全部为空时返回 undefined（SQLite 落 NULL，不保留空对象）。
 */
export function normalizeOpeningInitialStateOverrides(
  raw: unknown,
): OpeningInitialStateOverrides | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const src = raw as Record<string, unknown>;
  const out: OpeningInitialStateOverrides = {};

  const eraDate = cleanNonEmptyString(src.eraDate);
  if (eraDate !== undefined) out.eraDate = eraDate;

  if (typeof src.phase === 'number' && Number.isInteger(src.phase) && src.phase >= 1 && src.phase <= 20) {
    out.phase = src.phase;
  }

  const protagonist = normalizeOpeningProtagonistOverride(src.protagonist);
  if (protagonist) out.protagonist = protagonist;

  if (src.characters && typeof src.characters === 'object' && !Array.isArray(src.characters)) {
    const characters: Record<string, OpeningCharacterOverride> = {};
    for (const [rawName, rawOverride] of Object.entries(src.characters as Record<string, unknown>)) {
      const name = rawName.trim();
      if (!name) continue;
      const override = normalizeOpeningCharacterOverride(rawOverride);
      if (override) characters[name] = override;
    }
    if (Object.keys(characters).length > 0) out.characters = characters;
  }

  return Object.keys(out).length > 0 ? out : undefined;
}

export function hasOpeningInitialStateOverrides(raw: unknown): boolean {
  return normalizeOpeningInitialStateOverrides(raw) !== undefined;
}

function collectPreviousProtagonistNames(
  initialState: LiveWorldState,
  protagonistName: string,
  previousOwnerNames: readonly string[],
): Set<string> {
  const names = new Set<string>();
  for (const raw of previousOwnerNames) {
    const clean = typeof raw === 'string' ? raw.trim() : '';
    if (clean && clean !== protagonistName) names.add(clean);
  }
  const current = initialState.protagonist?.name?.trim();
  if (current && current !== protagonistName) names.add(current);
  return names;
}

function matchesProtagonistReference(raw: unknown, previousNames: Set<string>): boolean {
  if (typeof raw !== 'string' || !raw) return false;
  return isProtagonistPlaceholder(raw) || previousNames.has(raw);
}

/**
 * 初始状态主角全量对齐：除 protagonist.name 外，同步 worldEntities.owner、characters[*].directedStances
 * （键与 toward）、openLoops.{owner, counterparty}、epistemicFacts.{knownBy（去重）, misconceptions[*].holder}。
 * 匹配规则同时识别 `{{user}}` / `{{protagonist}}` 占位符与 previousOwnerNames（及入参原 protagonist.name）。
 */
export function alignInitialStateProtagonist(
  initialState: LiveWorldState,
  protagonistName: string,
  previousOwnerNames: string[] = [],
): LiveWorldState {
  const next = structuredClone(initialState);
  const targetName = typeof protagonistName === 'string' ? protagonistName.trim() : '';
  if (!targetName) return next;
  const previousNames = collectPreviousProtagonistNames(initialState, targetName, previousOwnerNames);
  next.protagonist.name = targetName;

  for (const entity of Object.values(next.worldEntities || {})) {
    if (matchesProtagonistReference(entity.owner, previousNames)) entity.owner = targetName;
  }

  for (const character of Object.values(next.characters || {})) {
    const stances = character.directedStances;
    if (stances && typeof stances === 'object') {
      const rebuilt: Record<string, DirectedStance> = {};
      for (const [rawKey, stance] of Object.entries(stances)) {
        const nextKey = matchesProtagonistReference(rawKey, previousNames) ? targetName : rawKey;
        const nextStance: DirectedStance = { ...stance };
        if (matchesProtagonistReference(stance.toward, previousNames)) nextStance.toward = targetName;
        rebuilt[nextKey] = nextStance;
      }
      character.directedStances = rebuilt;
    }
  }

  for (const loop of next.openLoops || []) {
    if (matchesProtagonistReference(loop.owner, previousNames)) loop.owner = targetName;
    if (matchesProtagonistReference(loop.counterparty, previousNames)) loop.counterparty = targetName;
  }

  for (const fact of next.epistemicFacts || []) {
    if (Array.isArray(fact.knownBy)) {
      const mapped = fact.knownBy.map((name) =>
        matchesProtagonistReference(name, previousNames) ? targetName : name,
      );
      fact.knownBy = [...new Set(mapped)];
    }
    for (const misconception of fact.misconceptions || []) {
      if (matchesProtagonistReference(misconception.holder, previousNames)) misconception.holder = targetName;
    }
  }

  return next;
}

export function alignInitialStateWithMeta(
  initialState: LiveWorldState,
  meta: WorldPackMeta,
): LiveWorldState {
  const previousProtagonist = initialState.protagonist.name?.trim();
  const nextProtagonist = meta.protagonistName?.trim();
  const targetName = nextProtagonist || previousProtagonist || '';
  const next = targetName
    ? alignInitialStateProtagonist(initialState, targetName, previousProtagonist ? [previousProtagonist] : [])
    : structuredClone(initialState);
  const nextPhaseName = meta.phaseNames?.[next.world.phase]?.trim();
  if (nextPhaseName) next.world.phaseName = nextPhaseName;
  return next;
}

export function alignInitialStateRename(params: {
  previousInitialState: LiveWorldState;
  previousMeta: WorldPackMeta;
  initialState: LiveWorldState;
  meta: WorldPackMeta;
}): LiveWorldState {
  const oldName = params.previousMeta.protagonistName?.trim();
  const newName = params.meta.protagonistName?.trim();
  const currentName = params.initialState.protagonist.name;
  let next: LiveWorldState;
  if (
    oldName &&
    newName &&
    oldName !== newName &&
    params.previousInitialState.protagonist.name === oldName &&
    (currentName === oldName || currentName === newName)
  ) {
    next = alignInitialStateProtagonist(params.initialState, newName, [oldName]);
  } else {
    next = structuredClone(params.initialState);
  }
  const nextPhaseName = params.meta.phaseNames?.[next.world.phase]?.trim();
  if (nextPhaseName) next.world.phaseName = nextPhaseName;
  return next;
}

function applyOpeningOverridesToState(
  next: LiveWorldState,
  meta: WorldPackMeta,
  overrides: OpeningInitialStateOverrides,
): void {
  if (overrides.eraDate) next.world.eraDate = overrides.eraDate;
  if (overrides.phase !== undefined) {
    next.world.phase = overrides.phase;
    const phaseName = meta.phaseNames?.[overrides.phase]?.trim();
    next.world.phaseName = phaseName || '';
  }

  const prot = overrides.protagonist;
  if (prot) {
    if (prot.baseAge !== undefined) next.protagonist.baseAge = prot.baseAge;
    if (prot.age !== undefined) next.protagonist.age = prot.age;
    else if (prot.baseAge !== undefined) next.protagonist.age = prot.baseAge;
    if (prot.rankTitle !== undefined) next.protagonist.rankTitle = prot.rankTitle;
    if (prot.health !== undefined) next.protagonist.health = prot.health;
    if (prot.currentFocus !== undefined) next.protagonist.currentFocus = prot.currentFocus;
    if (prot.meters) {
      next.protagonist.meters = { ...(next.protagonist.meters || {}), ...prot.meters };
    }
  }

  if (overrides.characters) {
    const characters = { ...(next.characters || {}) };
    for (const [name, ov] of Object.entries(overrides.characters)) {
      const existing = characters[name];
      const base: CharacterLiveState = existing
        ? structuredClone(existing)
        : {
            status: '活跃',
            role: '',
            attitude: '',
            delta: '',
            tier: 'minor',
            cse: { core: '', adaptive: '', situational: '' },
            directedStances: {},
            cseHistory: [],
          };
      const merged: CharacterLiveState = { ...base };
      if (ov.status !== undefined) merged.status = ov.status;
      if (ov.role !== undefined) merged.role = ov.role;
      if (ov.attitude !== undefined) merged.attitude = ov.attitude;
      if (ov.delta !== undefined) merged.delta = ov.delta;
      if (ov.location !== undefined) merged.location = ov.location;
      if (ov.region !== undefined) merged.region = ov.region;
      if (ov.metrics !== undefined) {
        merged.metrics = { ...(base.metrics || {}), ...ov.metrics };
      }
      characters[name] = merged;
    }
    next.characters = characters;
  }
}

export function resolveOpeningState(params: {
  initialState: LiveWorldState;
  meta: WorldPackMeta;
  opening: WorldPackOpening;
  allEntities?: WorldPackEntity[];
}): LiveWorldState {
  const next = alignInitialStateWithMeta(params.initialState, params.meta);
  const location = params.opening.initialLocation?.trim();
  const weather = params.opening.initialWeather?.trim();
  if (location) {
    next.world.location = location;
    if (resolveWorldCapabilities(params.meta).regions) {
      const region = resolveCurrentRegion(location, params.meta, params.allEntities, next.worldEntities);
      if (region) next.world.region = region;
    }
  }
  if (weather) next.world.weather = weather;
  const overrides = normalizeOpeningInitialStateOverrides(params.opening.initialStateOverrides);
  if (overrides) applyOpeningOverridesToState(next, params.meta, overrides);
  return next;
}

export interface EffectiveOpeningPreview {
  resolvedState: LiveWorldState;
  protagonistName: string;
  eraDate: string;
  phaseName: string;
  effectivePhase: number;
  effectiveEraDate: string;
  phaseSource: 'override' | 'inherited';
  eraDateSource: 'override' | 'inherited';
  hasProtagonistOverride: boolean;
  overriddenCharacterNames: string[];
  hasOverrides: boolean;
  effectiveLocation: string;
  locationSource: 'override' | 'inherited';
  effectiveWeather: string;
  weatherSource: 'override' | 'inherited';
  regionsEnabled: boolean;
  resolvedRegion: string;
  regionMatched: boolean;
  initialCharacterNames: string[];
}

/**
 * 供前端开场白列表/抽屉实时预览与后端建档同源的开局有效状态解析器
 */
export function resolveEffectiveOpeningPreview(params: {
  meta: WorldPackMeta;
  initialState: LiveWorldState;
  opening: WorldPackOpening;
  allEntities?: WorldPackEntity[];
}): EffectiveOpeningPreview {
  const resolvedState = resolveOpeningState(params);
  const overrides = normalizeOpeningInitialStateOverrides(params.opening.initialStateOverrides);
  const locationOverride = Boolean(params.opening.initialLocation?.trim());
  const weatherOverride = Boolean(params.opening.initialWeather?.trim());
  const regionsEnabled = resolveWorldCapabilities(params.meta).regions;
  const resolvedRegion = regionsEnabled
    ? resolveCurrentRegion(resolvedState.world.location, params.meta, params.allEntities, resolvedState.worldEntities) ||
      resolvedState.world.region?.trim() ||
      ''
    : '';
  return {
    resolvedState,
    protagonistName: resolvedState.protagonist.name,
    eraDate: resolvedState.world.eraDate,
    phaseName: resolvedState.world.phaseName,
    effectivePhase: resolvedState.world.phase,
    effectiveEraDate: resolvedState.world.eraDate,
    phaseSource: overrides?.phase !== undefined ? 'override' : 'inherited',
    eraDateSource: overrides?.eraDate !== undefined ? 'override' : 'inherited',
    hasProtagonistOverride: Boolean(overrides?.protagonist),
    overriddenCharacterNames: Object.keys(overrides?.characters || {}),
    hasOverrides: Boolean(overrides),
    effectiveLocation: resolvedState.world.location,
    locationSource: locationOverride ? 'override' : 'inherited',
    effectiveWeather: resolvedState.world.weather,
    weatherSource: weatherOverride ? 'override' : 'inherited',
    regionsEnabled,
    resolvedRegion,
    regionMatched: !regionsEnabled || Boolean(resolvedRegion),
    initialCharacterNames: Object.keys(resolvedState.characters || {}),
  };
}
