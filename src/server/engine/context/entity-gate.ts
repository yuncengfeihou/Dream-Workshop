import type {
  EntityTriggers,
  LiveWorldState,
  WorldPackEntity,
  WorldPackMeta,
} from '../../../shared/types.js';

export type EntityAccessPurpose = 'directory' | 'semantic_pool' | 'presence' | 'constant';

export interface EntityAccessResult {
  allowed: boolean;
  reason?: string;
  triggersInfo?: { hasTriggers: boolean; matched: boolean };
}

/** 墓碑行形如「姓名（死因）」或「姓名(死因)」，亦兼容仅存姓名的旧墓碑 */
export function matchesTombstone(t: string, name: string): boolean {
  return t === name || t.startsWith(`${name}（`) || t.startsWith(`${name}(`);
}

/**
 * 判断该 WorldPack 是否属于多区世界（声明了 regions 或存在非「通用」大区的实体）。
 * 纯单区/无大区声明的原创卡返回 false（全域可见）。
 */
export function isMultiRegionWorldPack(
  meta: WorldPackMeta,
  allEntities?: WorldPackEntity[],
): boolean {
  if ((meta.regions?.length ?? 0) > 0) return true;
  if (allEntities && allEntities.some((e) => Boolean(e.region?.trim() && e.region.trim() !== '通用'))) {
    return true;
  }
  return false;
}

/**
 * 确定当前大区（优先匹配 WorldPackMeta.regions；纯单区/无大区声明的原创卡返回空串，自动全区可见）
 */
export function resolveCurrentRegion(
  location: string,
  meta: WorldPackMeta,
  allEntities?: WorldPackEntity[],
): string {
  const loc = (location || '').trim();
  if (!loc) return '';

  const regionDefs = meta.regions || [];
  for (const r of regionDefs) {
    if (r.name && loc.includes(r.name)) return r.name;
    if (r.aliases?.some((al) => al && loc.includes(al))) return r.name;
  }

  if (allEntities && allEntities.length > 0) {
    const knownRegions = new Set(
      allEntities
        .map((e) => e.region?.trim())
        .filter((r): r is string => Boolean(r && r !== '通用')),
    );
    if (knownRegions.size === 0) return '';
    for (const kr of knownRegions) {
      if (loc.includes(kr)) return kr;
    }
    const prefix = loc.split(/[·/\-—\s]/)[0]?.trim();
    if (prefix && knownRegions.has(prefix)) return prefix;
  }

  return '';
}

/**
 * 区域粘性回退：
 * 当多区作品当前地名未能命中任何已登记大区时，沿血统历史 CLOCK_ADVANCED 倒序寻找最近一次可解析大区（直至开局默认地点），
 * 既避免跨区泄漏，也绝不 fail-closed 清空全场人物；纯单区作品仍返回空串保持全域可见。
 */
export function resolveStickyCurrentRegion(params: {
  currentLocation: string;
  meta: WorldPackMeta;
  allEntities?: WorldPackEntity[];
  locationHistory?: string[];
  initialLocation?: string;
}): { region: string; stickyFallback: boolean } {
  const { currentLocation, meta, allEntities, locationHistory = [], initialLocation } = params;
  const direct = resolveCurrentRegion(currentLocation, meta, allEntities);
  if (direct) return { region: direct, stickyFallback: false };
  if (!isMultiRegionWorldPack(meta, allEntities)) {
    return { region: '', stickyFallback: false };
  }
  for (let i = locationHistory.length - 1; i >= 0; i -= 1) {
    const histReg = resolveCurrentRegion(locationHistory[i], meta, allEntities);
    if (histReg) return { region: histReg, stickyFallback: true };
  }
  if (initialLocation) {
    const initReg = resolveCurrentRegion(initialLocation, meta, allEntities);
    if (initReg) return { region: initReg, stickyFallback: true };
  }
  return { region: '', stickyFallback: false };
}

/**
 * P2.1 4 项平铺 AND 条件评估器（严禁引入复杂表达式 DSL）
 */
export function evaluateEntityTriggers(
  triggers: EntityTriggers | undefined,
  state: LiveWorldState,
  currentRegion: string,
): { hasTriggers: boolean; matched: boolean } {
  if (!triggers) return { hasTriggers: false, matched: true };
  const hasMinDays = triggers.minElapsedDays !== undefined;
  const hasMinPhase = triggers.minPhase !== undefined;
  const hasRegions = Array.isArray(triggers.requiredRegions) && triggers.requiredRegions.length > 0;
  const hasBuckets = Array.isArray(triggers.requiredBucketMatches) && triggers.requiredBucketMatches.length > 0;
  if (!hasMinDays && !hasMinPhase && !hasRegions && !hasBuckets) {
    return { hasTriggers: false, matched: true };
  }

  if (hasMinDays && state.world.elapsedDays < (triggers.minElapsedDays ?? 0)) {
    return { hasTriggers: true, matched: false };
  }
  if (hasMinPhase && state.world.phase < (triggers.minPhase ?? 1)) {
    return { hasTriggers: true, matched: false };
  }
  if (hasRegions) {
    const regions = triggers.requiredRegions!;
    const regionOk = currentRegion
      ? regions.includes(currentRegion)
      : regions.some((r) => state.world.location.includes(r));
    if (!regionOk) return { hasTriggers: true, matched: false };
  }
  if (hasBuckets) {
    for (const matcher of triggers.requiredBucketMatches!) {
      const bucket = state.buckets[matcher.bucketKey] || {};
      const ok = matcher.entryKey
        ? String(bucket[matcher.entryKey] || '').includes(matcher.includes)
        : Object.values(bucket).some((v) => String(v || '').includes(matcher.includes));
      if (!ok) return { hasTriggers: true, matched: false };
    }
  }

  return { hasTriggers: true, matched: true };
}

export function isSingleEntityDeceased(entity: WorldPackEntity, state: LiveWorldState): boolean {
  if (entity.entityScope === 'group') return false;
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
  const names = entity.mvuNames;
  if (names.length === 0) return false;
  return names.every((n) => {
    const c = state.characters[n];
    return c && (c.status === '外放退场' || c.status === '未登场');
  });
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
      const dynRegion = resolveCurrentRegion(liveChar.location, meta, allEntities);
      if (dynRegion) return dynRegion === currentRegion;
    }
  }
  if (!entity.region || entity.region === '通用') return true;
  return entity.region === currentRegion;
}

/**
 * DreamForge v0.6 唯一实体准入纯函数裁判（闸门 2）：
 * 统一裁决 minPhase/maxPhase、triggers、生死/墓碑、退场状态、大区兼容性、hidden 显隐与考据天眼豁免，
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
  },
): EntityAccessResult {
  const unlockHiddenLore = Boolean(opts.unlockHiddenLore);
  const phase = state.world.phase;

  if (opts.purpose === 'directory') {
    if (isSingleEntityDeceased(entity, state)) {
      return { allowed: false, reason: 'deceased' };
    }
    if (isEventResolved(entity, state, opts.meta)) {
      return { allowed: false, reason: 'event_resolved' };
    }
  }

  if (!unlockHiddenLore) {
    if (entity.minPhase > phase || (entity.maxPhase !== null && entity.maxPhase < phase)) {
      return { allowed: false, reason: 'phase_out_of_range' };
    }
    const trig = evaluateEntityTriggers(entity.triggers, state, currentRegion);
    if (trig.hasTriggers && !trig.matched) {
      return { allowed: false, reason: 'triggers_not_matched', triggersInfo: trig };
    }
  }

  const trigInfo = evaluateEntityTriggers(entity.triggers, state, currentRegion);

  if (opts.purpose === 'constant') {
    if (!unlockHiddenLore && isSingleEntityDeceased(entity, state)) {
      return { allowed: false, reason: 'deceased', triggersInfo: trigInfo };
    }
    return { allowed: true, triggersInfo: trigInfo };
  }

  if (opts.purpose === 'semantic_pool') {
    return { allowed: true, triggersInfo: trigInfo };
  }

  // purpose === 'directory' | 'presence'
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
  } else {
    // directory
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

/**
 * 统一在场角色准入裁判（覆盖：WorldPack 登记角色 + 野生晋升 NPC）。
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
    });
  }

  // 野生/仅状态树角色：校验动态位置大区兼容
  if (currentRegion && live?.location) {
    const dynReg = resolveCurrentRegion(live.location, opts.meta, opts.allEntities);
    if (dynReg && dynReg !== '通用' && dynReg !== currentRegion) {
      return { allowed: false, reason: 'region_mismatch' };
    }
  }
  return { allowed: true };
}
