import {
  cleanEntityDisplayName,
  isMultiRegionWorldPack,
  makeWorldEntityKey,
  matchesTombstone,
  normalizeRegionName,
  resolveCurrentRegion,
  STATIC_TO_WORLD_ENTITY_KIND,
} from '../../../shared/world-capabilities.js';
import type {
  EntityTriggers,
  LiveWorldState,
  WorldEntityLiveState,
  WorldPackEntity,
  WorldPackMeta,
} from '../../../shared/types.js';
import { evaluateConditionSpec } from './condition-evaluator.js';
import type { EntityCanonicalizer, WorldEntityCanonicalizer } from '../entity-canonicalizer.js';

export interface EntityCanonicalizerRefs {
  charCanonicalizer?: EntityCanonicalizer;
  worldEntityCanonicalizer?: WorldEntityCanonicalizer;
}

export type EntityAccessPurpose = 'directory' | 'semantic_pool' | 'auto_channel' | 'presence' | 'constant';

export interface EntityAccessResult {
  allowed: boolean;
  reason?: string;
  triggersInfo?: { hasTriggers: boolean; matched: boolean };
}

export { matchesTombstone, isMultiRegionWorldPack, normalizeRegionName, resolveCurrentRegion };

/**
 * 区域粘性回退（联合 state.world.region、动态 place.region 与血统 CLOCK_ADVANCED 历史）：
 * 1. 未开启 capabilities.regions 时直接返回空串（单区全域可见，0 粘性警告）；
 * 2. 优先采信从当前地点直接解析出的大区（direct）；
 * 3. 若当前地点未登记大区但 state.world.region 非空，优先沿用 state.world.region（根治动态副本第 2 回弹回旧主城）；
 * 4. 再沿 locationHistory 倒序查找（优先显式 region，再试解析 location），直至初始地点/初始 region。
 */
export function resolveStickyCurrentRegion(params: {
  currentLocation: string;
  currentWorldRegion?: string;
  meta: WorldPackMeta;
  allEntities?: WorldPackEntity[];
  worldEntities?: Record<string, WorldEntityLiveState>;
  locationHistory?: Array<{ location?: string; region?: string } | string>;
  initialLocation?: string;
  initialRegion?: string;
}): { region: string; stickyFallback: boolean } {
  const {
    currentLocation,
    currentWorldRegion,
    meta,
    allEntities,
    worldEntities,
    locationHistory = [],
    initialLocation,
    initialRegion,
  } = params;

  if (!isMultiRegionWorldPack(meta, allEntities)) {
    return { region: '', stickyFallback: false };
  }

  const direct = resolveCurrentRegion(currentLocation, meta, allEntities, worldEntities);
  if (direct) return { region: direct, stickyFallback: false };

  const explicitWorldReg = normalizeRegionName(currentWorldRegion, meta);
  if (explicitWorldReg && explicitWorldReg !== '通用') {
    return { region: explicitWorldReg, stickyFallback: false };
  }

  for (let i = locationHistory.length - 1; i >= 0; i -= 1) {
    const item = locationHistory[i];
    if (typeof item === 'string') {
      const histReg = resolveCurrentRegion(item, meta, allEntities, worldEntities);
      if (histReg) return { region: histReg, stickyFallback: true };
    } else if (item && typeof item === 'object') {
      const explicitHistReg = normalizeRegionName(item.region, meta);
      if (explicitHistReg && explicitHistReg !== '通用') {
        return { region: explicitHistReg, stickyFallback: true };
      }
      if (item.location) {
        const histReg = resolveCurrentRegion(item.location, meta, allEntities, worldEntities);
        if (histReg) return { region: histReg, stickyFallback: true };
      }
    }
  }

  if (initialRegion?.trim()) {
    const initExplicit = normalizeRegionName(initialRegion, meta);
    if (initExplicit && initExplicit !== '通用') {
      return { region: initExplicit, stickyFallback: true };
    }
  }
  if (initialLocation) {
    const initReg = resolveCurrentRegion(initialLocation, meta, allEntities, worldEntities);
    if (initReg) return { region: initReg, stickyFallback: true };
  }
  return { region: '', stickyFallback: false };
}

/**
 * 声明式条件评估入口（委托 0ms 纯函数 ConditionSpec 求值核）
 */
export function evaluateEntityTriggers(
  triggers: EntityTriggers | undefined,
  state: LiveWorldState,
  currentRegion: string,
  meta?: Pick<
    WorldPackMeta,
    'capabilities' | 'meters' | 'characterMetrics' | 'factionMetrics' | 'customModules' | 'storyDirectives' | 'protagonistName'
  >,
  allEntities?: WorldPackEntity[],
  canonicalizers?: EntityCanonicalizerRefs,
): { hasTriggers: boolean; matched: boolean; failedChecks?: string[] } {
  const res = evaluateConditionSpec(triggers, {
    state,
    currentRegion,
    meta,
    allEntities,
    ...(canonicalizers?.charCanonicalizer
      ? { charCanonicalizer: canonicalizers.charCanonicalizer }
      : {}),
    ...(canonicalizers?.worldEntityCanonicalizer
      ? { worldEntityCanonicalizer: canonicalizers.worldEntityCanonicalizer }
      : {}),
  });
  return {
    hasTriggers: res.hasConditions,
    matched: res.matched,
    ...(res.failedChecks.length > 0 ? { failedChecks: res.failedChecks } : {}),
  };
}

export function isSingleEntityDeceased(entity: WorldPackEntity, state: LiveWorldState): boolean {
  if (entity.entityScope === 'group') return false;
  if (entity.category !== 'character') return false;
  const names = entity.mvuNames.length > 0 ? entity.mvuNames : entity.aliases.slice(0, 2);
  if (names.length === 0) return false;
  return names.some((n) => {
    const c = state.characters[n];
    if (c && c.status === '已故') return true;
    return state.tombstones.some((t) => matchesTombstone(t, n));
  });
}

export function isSingleEntityInactive(entity: WorldPackEntity, state: LiveWorldState): boolean {
  if (entity.entityScope === 'group') return false;
  if (entity.category !== 'character') return false;
  const names = entity.mvuNames;
  if (names.length === 0) return false;
  return names.every((n) => {
    const c = state.characters[n];
    return c && (c.status === '外放退场' || c.status === '未登场');
  });
}

export function isStaticWorldEntityDestroyedOrGone(
  entity: WorldPackEntity,
  state: LiveWorldState,
): boolean {
  const kind = STATIC_TO_WORLD_ENTITY_KIND[entity.category];
  if (!kind) return false;
  const canonical = cleanEntityDisplayName(entity);
  const dyn = state.worldEntities?.[makeWorldEntityKey(kind, canonical)];
  if (!dyn) return false;
  return (
    dyn.status === 'destroyed' ||
    dyn.status === 'consumed' ||
    dyn.status === 'lost' ||
    dyn.status === 'archived'
  );
}

export function isEventResolved(entity: WorldPackEntity, state: LiveWorldState, meta: WorldPackMeta): boolean {
  if (entity.category !== 'event') return false;
  const plotBucketKeys = meta.buckets.filter((b) => b.isPlotLedger).map((b) => b.key);
  for (const bKey of plotBucketKeys) {
    const ledger = state.buckets[bKey] || {};
    for (const [evName, statusText] of Object.entries(ledger)) {
      if (!/已改写|已按原著收束|已完结|已结束|已解决/.test(statusText)) continue;
      if (
        entity.comment.includes(evName.slice(0, 4)) ||
        entity.aliases.some((a) => evName.includes(a) || a.includes(evName.slice(0, 4)))
      ) {
        return true;
      }
    }
  }
  return false;
}

export function isEntityRegionCompatible(
  entity: WorldPackEntity,
  state: LiveWorldState,
  currentRegion: string,
  meta: WorldPackMeta,
  allEntities: WorldPackEntity[],
  characterName?: string,
): boolean {
  if (!currentRegion) return true;
  if (entity.directoryVisibility === 'always') return true;
  if (entity.category === 'character') {
    const name = characterName || entity.mvuNames[0];
    const liveChar = name ? state.characters[name] : undefined;
    if (liveChar?.location) {
      const dynRegion = resolveCurrentRegion(liveChar.location, meta, allEntities, state.worldEntities);
      if (dynRegion) return dynRegion === currentRegion;
    }
    if (liveChar?.region && liveChar.region !== '通用') {
      return normalizeRegionName(liveChar.region, meta) === currentRegion;
    }
  }
  const kind = STATIC_TO_WORLD_ENTITY_KIND[entity.category];
  if (kind) {
    const dyn = state.worldEntities?.[makeWorldEntityKey(kind, cleanEntityDisplayName(entity))];
    if (kind === 'item' && dyn?.owner && dyn.owner === state.protagonist.name) {
      return true;
    }
    if (dyn?.region) {
      if (dyn.region === '通用') return true;
      return normalizeRegionName(dyn.region, meta) === currentRegion;
    }
  }
  if (!entity.region || entity.region === '通用') return true;
  return normalizeRegionName(entity.region, meta) === normalizeRegionName(currentRegion, meta);
}

/**
 * DreamForge 唯一实体准入纯函数裁判：
 * 统一裁决 minPhase/maxPhase、ConditionSpec triggers、生死/墓碑/覆灭、退场状态、大区兼容性、hidden 显隐与考据天眼豁免，
 * 供 Pass 0 / 活体目录 / prevPresent / always cue / Pass 1 Deep / Deep Sync / Pass 2 / Copilot 同源调用。
 */
export function evaluateEntityAccess(
  entity: WorldPackEntity,
  state: LiveWorldState,
  currentRegion: string,
  opts: {
    purpose: EntityAccessPurpose;
    meta: WorldPackMeta;
    allEntities: WorldPackEntity[];
    unlockHiddenLore?: boolean;
    characterName?: string;
    charCanonicalizer?: EntityCanonicalizer;
    worldEntityCanonicalizer?: WorldEntityCanonicalizer;
  },
): EntityAccessResult {
  const unlockHiddenLore = Boolean(opts.unlockHiddenLore);
  const phase = state.world.phase;

  if (opts.purpose === 'directory' || opts.purpose === 'auto_channel') {
    if (isSingleEntityDeceased(entity, state)) {
      return { allowed: false, reason: 'deceased' };
    }
    if (isStaticWorldEntityDestroyedOrGone(entity, state)) {
      return { allowed: false, reason: 'world_entity_gone' };
    }
    if (isEventResolved(entity, state, opts.meta)) {
      return { allowed: false, reason: 'event_resolved' };
    }
  }

  if (!unlockHiddenLore) {
    if (entity.minPhase > phase || (entity.maxPhase !== null && entity.maxPhase < phase)) {
      return { allowed: false, reason: 'phase_out_of_range' };
    }
  }

  const trigInfo = evaluateEntityTriggers(entity.triggers, state, currentRegion, opts.meta, opts.allEntities, {
    ...(opts.charCanonicalizer ? { charCanonicalizer: opts.charCanonicalizer } : {}),
    ...(opts.worldEntityCanonicalizer
      ? { worldEntityCanonicalizer: opts.worldEntityCanonicalizer }
      : {}),
  });
  if (!unlockHiddenLore && trigInfo.hasTriggers && !trigInfo.matched) {
    return { allowed: false, reason: 'triggers_not_matched', triggersInfo: trigInfo };
  }

  if (opts.purpose === 'constant') {
    if (!unlockHiddenLore && isSingleEntityDeceased(entity, state)) {
      return { allowed: false, reason: 'deceased', triggersInfo: trigInfo };
    }
    return { allowed: true, triggersInfo: trigInfo };
  }

  if (opts.purpose === 'semantic_pool') {
    return { allowed: true, triggersInfo: trigInfo };
  }

  const charName = opts.characterName || (entity.category === 'character' ? entity.mvuNames[0] : undefined);
  const liveChar = charName ? state.characters[charName] : undefined;

  if (opts.purpose === 'presence') {
    if (isSingleEntityDeceased(entity, state)) {
      return { allowed: false, reason: 'deceased', triggersInfo: trigInfo };
    }
    if (charName && state.tombstones.some((t) => matchesTombstone(t, charName))) {
      return { allowed: false, reason: 'tombstone', triggersInfo: trigInfo };
    }
    if (
      liveChar &&
      (liveChar.status === '已故' || liveChar.status === '未登场' || liveChar.status === '外放退场')
    ) {
      return { allowed: false, reason: 'character_inactive', triggersInfo: trigInfo };
    }
    if (isSingleEntityInactive(entity, state)) {
      return { allowed: false, reason: 'entity_inactive', triggersInfo: trigInfo };
    }
  } else if (opts.purpose === 'auto_channel') {
    if (charName && state.tombstones.some((t) => matchesTombstone(t, charName))) {
      return { allowed: false, reason: 'tombstone', triggersInfo: trigInfo };
    }
    if (
      liveChar &&
      (liveChar.status === '已故' || liveChar.status === '未登场' || liveChar.status === '外放退场')
    ) {
      return { allowed: false, reason: 'character_inactive', triggersInfo: trigInfo };
    }
    if (isSingleEntityInactive(entity, state)) {
      return { allowed: false, reason: 'entity_inactive', triggersInfo: trigInfo };
    }
  } else {
    if (
      liveChar &&
      (liveChar.status === '已故' || liveChar.status === '未登场' || liveChar.status === '外放退场')
    ) {
      return { allowed: false, reason: 'character_inactive', triggersInfo: trigInfo };
    }
    if (!unlockHiddenLore && entity.directoryVisibility === 'hidden') {
      if (!(liveChar && liveChar.status === '活跃')) {
        return { allowed: false, reason: 'hidden_in_directory', triggersInfo: trigInfo };
      }
    }
  }

  if (
    !isEntityRegionCompatible(
      entity,
      state,
      currentRegion,
      opts.meta,
      opts.allEntities,
      charName,
    )
  ) {
    return { allowed: false, reason: 'region_mismatch', triggersInfo: trigInfo };
  }

  return { allowed: true, triggersInfo: trigInfo };
}

export interface AutoEntityActivationResult {
  active: boolean;
  access: EntityAccessResult;
  matchedBy?: 'attached_location' | 'triggers';
  matchedLocation?: string;
  reason?: string;
}

/**
 * 统一计算 activationPolicy === 'auto' 词条的自动激活裁决（Pass 0 通道 2 与 /simulate 共用单一真源）：
 * - 先经 evaluateEntityAccess(..., purpose='auto_channel') 拦截跨区/未登场/覆灭/已结事件/阶段/触发门槛；
 * - 命中 attachedLocations，或（非天眼模式下）存在且满足 triggers 时自动激活；
 * - 绝不在 Copilot 天眼模式（unlockHiddenLore=true）下倾倒全量未解锁 auto 卡。
 */
export function evaluateAutoEntityActivation(
  entity: WorldPackEntity,
  state: LiveWorldState,
  currentRegion: string,
  opts: {
    meta: WorldPackMeta;
    allEntities: WorldPackEntity[];
    unlockHiddenLore?: boolean;
    actionText?: string;
    charCanonicalizer?: EntityCanonicalizer;
    worldEntityCanonicalizer?: WorldEntityCanonicalizer;
  },
): AutoEntityActivationResult {
  const access = evaluateEntityAccess(entity, state, currentRegion, {
    purpose: 'auto_channel',
    meta: opts.meta,
    allEntities: opts.allEntities,
    unlockHiddenLore: opts.unlockHiddenLore,
    ...(opts.charCanonicalizer ? { charCanonicalizer: opts.charCanonicalizer } : {}),
    ...(opts.worldEntityCanonicalizer
      ? { worldEntityCanonicalizer: opts.worldEntityCanonicalizer }
      : {}),
  });
  if (!access.allowed) {
    return { active: false, access, reason: access.reason };
  }

  const locations = (entity.attachedLocations || []).filter(Boolean);
  const surface = opts.actionText ? `${state.world.location} ${opts.actionText}` : state.world.location;
  const matchedLoc = locations.find((loc) => surface.includes(loc));
  const hasTriggers = Boolean(access.triggersInfo?.hasTriggers);
  const triggersMatched = Boolean(access.triggersInfo?.matched);

  if (matchedLoc) {
    return {
      active: true,
      access,
      matchedBy: 'attached_location',
      matchedLocation: matchedLoc,
      reason: `attached_location:${matchedLoc}`,
    };
  }

  if (!opts.unlockHiddenLore && hasTriggers && triggersMatched) {
    return {
      active: true,
      access,
      matchedBy: 'triggers',
      reason: 'auto_trigger_matched',
    };
  }

  if (locations.length === 0 && !hasTriggers) {
    return { active: false, access, reason: 'auto_missing_trigger_or_location' };
  }
  if (locations.length > 0 && !hasTriggers) {
    return { active: false, access, reason: 'attached_location_not_matched' };
  }
  return {
    active: false,
    access,
    reason: opts.unlockHiddenLore ? 'triggers_bypassed_in_eye_mode' : 'triggers_not_matched',
  };
}

/**
 * 统一在场角色准入裁判（覆盖：WorldPack 登记角色 + 野生晋升 NPC + 动态副本大区隔离）。
 */
export function evaluateCharacterPresence(
  name: string,
  state: LiveWorldState,
  currentRegion: string,
  opts: {
    meta: WorldPackMeta;
    allEntities: WorldPackEntity[];
    charEntityByName?: Map<string, WorldPackEntity>;
    unlockHiddenLore?: boolean;
    charCanonicalizer?: EntityCanonicalizer;
    worldEntityCanonicalizer?: WorldEntityCanonicalizer;
  },
): EntityAccessResult {
  const clean = (name || '').trim();
  if (!clean) return { allowed: false, reason: 'empty_name' };

  const live = state.characters[clean];
  if (live && (live.status === '已故' || live.status === '未登场' || live.status === '外放退场')) {
    return { allowed: false, reason: 'character_inactive' };
  }
  if (state.tombstones.some((t) => matchesTombstone(t, clean))) {
    return { allowed: false, reason: 'tombstone' };
  }

  let wpEnt = opts.charEntityByName?.get(clean);
  if (!wpEnt) {
    wpEnt = opts.allEntities.find(
      (e) => e.category === 'character' && (e.mvuNames.includes(clean) || e.aliases.includes(clean)),
    );
  }
  if (wpEnt) {
    return evaluateEntityAccess(wpEnt, state, currentRegion, {
      purpose: 'presence',
      meta: opts.meta,
      allEntities: opts.allEntities,
      unlockHiddenLore: opts.unlockHiddenLore,
      characterName: clean,
      ...(opts.charCanonicalizer ? { charCanonicalizer: opts.charCanonicalizer } : {}),
      ...(opts.worldEntityCanonicalizer
        ? { worldEntityCanonicalizer: opts.worldEntityCanonicalizer }
        : {}),
    });
  }

  // 野生/仅状态树角色：校验动态位置大区 + CharacterLiveState.region 兼容（彻底隔离离开副本后野生 NPC）
  if (currentRegion) {
    if (live?.location) {
      const dynReg = resolveCurrentRegion(live.location, opts.meta, opts.allEntities, state.worldEntities);
      if (dynReg && dynReg !== '通用') {
        return dynReg === currentRegion ? { allowed: true } : { allowed: false, reason: 'region_mismatch' };
      }
    }
    if (live?.region && live.region !== '通用') {
      const normLiveReg = normalizeRegionName(live.region, opts.meta);
      if (normLiveReg && normLiveReg !== currentRegion) {
        return { allowed: false, reason: 'region_mismatch' };
      }
    }
  }
  return { allowed: true };
}
