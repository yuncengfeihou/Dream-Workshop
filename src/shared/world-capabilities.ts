import type {
  ConditionSpec,
  CustomMeterDef,
  CustomModuleFieldDef,
  CustomModuleSchemaKind,
  EntityCategory,
  NarrativeSpec,
  WorldEntityKind,
  WorldEntityLiveState,
  WorldPackCapabilities,
  WorldPackEntity,
  WorldPackMeta,
} from './types.js';

export interface ResolvedWorldCapabilities {
  referenceTimeline: boolean;
  storyPhases: boolean;
  calendarAging: boolean;
  regions: boolean;
  worldEntitiesEnabled: boolean;
  worldEntityKinds: Set<WorldEntityKind>;
  protagonistMetrics: boolean;
  characterMetrics: boolean;
  factionMetrics: boolean;
  directives: boolean;
}

/**
 * 解析 WorldPack 7 项正交能力开关（缺省全关，保持极简通用微内核 0 字污染）
 */
export function resolveWorldCapabilities(
  meta?: Pick<WorldPackMeta, 'capabilities'>,
): ResolvedWorldCapabilities {
  const caps = meta?.capabilities;
  const weEnabled = Boolean(caps?.worldEntities?.enabled);
  const kinds = weEnabled ? caps?.worldEntities?.kinds || [] : [];
  return {
    referenceTimeline: Boolean(caps?.referenceTimeline),
    storyPhases: Boolean(caps?.storyPhases),
    calendarAging: Boolean(caps?.calendarAging),
    regions: Boolean(caps?.regions),
    worldEntitiesEnabled: weEnabled,
    worldEntityKinds: new Set<WorldEntityKind>(kinds),
    protagonistMetrics: Boolean(caps?.entityMetrics?.protagonist),
    characterMetrics: Boolean(caps?.entityMetrics?.character),
    factionMetrics: Boolean(caps?.entityMetrics?.faction),
    directives: Boolean(caps?.directives),
  };
}

/**
 * 计算已启用能力计数（用于动态放宽 Pass 3 场记事件预算上限）
 */
export function countActiveCapabilities(meta?: Pick<WorldPackMeta, 'capabilities' | 'customModules'>): number {
  const caps = resolveWorldCapabilities(meta);
  let count = 0;
  if (caps.referenceTimeline) count += 1;
  if (caps.storyPhases) count += 1;
  if (caps.calendarAging) count += 1;
  if (caps.regions) count += 1;
  if (caps.worldEntitiesEnabled && caps.worldEntityKinds.size > 0) count += 1;
  if (caps.protagonistMetrics || caps.characterMetrics || caps.factionMetrics) count += 1;
  if (caps.directives) count += 1;
  if ((meta?.customModules?.length ?? 0) > 0) count += 1;
  return count;
}

/**
 * 统一指标默认值基准：优先使用显式声明的 defaultValue，否则退回 Math.max(0, min ?? 0)
 */
export function resolveMeterDefault(def?: Pick<CustomMeterDef, 'defaultValue' | 'min'>): number {
  if (def && typeof def.defaultValue === 'number' && Number.isFinite(def.defaultValue)) {
    return def.defaultValue;
  }
  if (def && typeof def.min === 'number' && Number.isFinite(def.min)) {
    return Math.max(0, def.min);
  }
  return 0;
}

/**
 * 统一自定义模块字段默认值基准
 */
export function resolveModuleFieldDefault(
  field?: Pick<CustomModuleFieldDef, 'defaultValue' | 'min'>,
  schemaKind: CustomModuleSchemaKind = 'metric_map',
): number | string {
  if (schemaKind === 'kv_map') {
    return field?.defaultValue !== undefined ? String(field.defaultValue) : '';
  }
  if (field && typeof field.defaultValue === 'number' && Number.isFinite(field.defaultValue)) {
    return field.defaultValue;
  }
  if (field && typeof field.min === 'number' && Number.isFinite(field.min)) {
    return Math.max(0, field.min);
  }
  return 0;
}

export const STATIC_TO_WORLD_ENTITY_KIND: Partial<Record<EntityCategory, WorldEntityKind>> = {
  scene_geo: 'place',
  institution: 'faction',
  item: 'item',
  rule: 'rule',
};

export const WORLD_ENTITY_TO_STATIC_CATEGORY: Record<WorldEntityKind, EntityCategory> = {
  place: 'scene_geo',
  faction: 'institution',
  item: 'item',
  rule: 'rule',
};

export function makeWorldEntityKey(kind: WorldEntityKind, canonicalName: string): string {
  return `${kind}:${canonicalName.trim()}`;
}

export function cleanEntityDisplayName(entity: Pick<WorldPackEntity, 'mvuNames' | 'comment'>): string {
  if (entity.mvuNames.length === 1) return entity.mvuNames[0];
  return entity.comment.replace(/^L\d+-【[^】]+】/, '').trim() || entity.comment;
}

/** 墓碑行形如「姓名（死因）」或「姓名(死因)」，亦兼容仅存姓名的旧墓碑 */
export function matchesTombstone(t: string, name: string): boolean {
  return t === name || t.startsWith(`${name}（`) || t.startsWith(`${name}(`);
}

function hasAtomicConditionFields(cond: Omit<ConditionSpec, 'anyOf'>): boolean {
  return Boolean(
    cond.minElapsedDays !== undefined ||
      cond.maxElapsedDays !== undefined ||
      cond.minPhase !== undefined ||
      cond.maxPhase !== undefined ||
      (Array.isArray(cond.requiredRegions) && cond.requiredRegions.length > 0) ||
      (Array.isArray(cond.excludedRegions) && cond.excludedRegions.length > 0) ||
      (Array.isArray(cond.requiredBucketMatches) && cond.requiredBucketMatches.length > 0) ||
      (Array.isArray(cond.excludedBucketMatches) && cond.excludedBucketMatches.length > 0) ||
      (Array.isArray(cond.metricChecks) && cond.metricChecks.length > 0) ||
      (Array.isArray(cond.moduleKvChecks) && cond.moduleKvChecks.length > 0) ||
      (Array.isArray(cond.moduleListChecks) && cond.moduleListChecks.length > 0) ||
      (Array.isArray(cond.characterChecks) && cond.characterChecks.length > 0) ||
      (Array.isArray(cond.worldEntityChecks) && cond.worldEntityChecks.length > 0) ||
      (Array.isArray(cond.requiredDirectivesFired) && cond.requiredDirectivesFired.length > 0) ||
      (Array.isArray(cond.excludedDirectivesFired) && cond.excludedDirectivesFired.length > 0),
  );
}

/**
 * 判断 ConditionSpec 是否配置了任意有效条件（含 anyOf 分支）
 */
export function hasAnyCondition(cond?: ConditionSpec): boolean {
  if (!cond || typeof cond !== 'object') return false;
  if (hasAtomicConditionFields(cond)) return true;
  if (Array.isArray(cond.anyOf)) {
    return cond.anyOf.some((branch) => Boolean(branch && typeof branch === 'object' && hasAtomicConditionFields(branch)));
  }
  return false;
}

function hasVolatileAtomicFields(cond: Omit<ConditionSpec, 'anyOf'>): boolean {
  return Boolean(
    cond.minElapsedDays !== undefined ||
      cond.maxElapsedDays !== undefined ||
      (Array.isArray(cond.requiredRegions) && cond.requiredRegions.length > 0) ||
      (Array.isArray(cond.excludedRegions) && cond.excludedRegions.length > 0) ||
      (Array.isArray(cond.requiredBucketMatches) && cond.requiredBucketMatches.length > 0) ||
      (Array.isArray(cond.excludedBucketMatches) && cond.excludedBucketMatches.length > 0) ||
      (Array.isArray(cond.metricChecks) && cond.metricChecks.length > 0) ||
      (Array.isArray(cond.moduleKvChecks) && cond.moduleKvChecks.length > 0) ||
      (Array.isArray(cond.moduleListChecks) && cond.moduleListChecks.length > 0) ||
      (Array.isArray(cond.characterChecks) && cond.characterChecks.length > 0) ||
      (Array.isArray(cond.worldEntityChecks) && cond.worldEntityChecks.length > 0) ||
      (Array.isArray(cond.requiredDirectivesFired) && cond.requiredDirectivesFired.length > 0) ||
      (Array.isArray(cond.excludedDirectivesFired) && cond.excludedDirectivesFired.length > 0),
  );
}

/**
 * 判断条件是否含每回合可能变化的易变动态条件（除 minPhase/maxPhase 外的一切字段与非空 anyOf）。
 * 用于将误配易变条件的 always 实体统一降落到 L2 热区，保护 L0_cold 前缀缓存。
 */
export function hasVolatileCondition(cond?: ConditionSpec): boolean {
  if (!cond || typeof cond !== 'object') return false;
  if (hasVolatileAtomicFields(cond)) return true;
  if (Array.isArray(cond.anyOf)) {
    return cond.anyOf.some((branch) => Boolean(branch && typeof branch === 'object' && hasVolatileAtomicFields(branch)));
  }
  return false;
}

/**
 * 统一篇幅解析：唯一基于写作预设 NarrativeSpec（或调用方覆盖值）解析单轮目标字数上下限，最低下限为 50 字。
 */
export function resolveTargetCharBounds(params: {
  presetSpec?: Pick<NarrativeSpec, 'targetMinChars' | 'targetMaxChars'>;
  writerPresetMinChars: number;
  writerPresetMaxChars?: number;
}): { minChars: number; maxChars?: number } {
  const { presetSpec, writerPresetMinChars, writerPresetMaxChars } = params;
  const rawMax = writerPresetMaxChars ?? presetSpec?.targetMaxChars;
  const maxBounded = typeof rawMax === 'number' && rawMax > 0 ? Math.max(50, Math.round(rawMax)) : undefined;
  const presetMin = presetSpec?.targetMinChars;
  const minFallback = Math.max(50, Math.round(writerPresetMinChars || 1200));
  const minChars = presetMin && presetMin > 0
    ? Math.max(50, Math.round(presetMin))
    : maxBounded !== undefined
      ? Math.min(minFallback, maxBounded)
      : minFallback;
  const maxChars = maxBounded !== undefined ? Math.max(minChars, maxBounded) : undefined;
  return { minChars, maxChars };
}

export function isMultiRegionWorldPack(
  meta: WorldPackMeta,
  _allEntities?: WorldPackEntity[],
): boolean {
  return resolveWorldCapabilities(meta).regions;
}

export function normalizeRegionName(rawRegion: string | undefined, meta?: Pick<WorldPackMeta, 'regions'>): string {
  const clean = (rawRegion || '').trim();
  if (!clean) return '';
  if (clean === '通用') return '通用';
  for (const r of meta?.regions || []) {
    if (r.name && clean === r.name) return r.name;
    if (r.aliases?.some((al) => al && clean === al)) return r.name;
  }
  for (const r of meta?.regions || []) {
    if (r.name && clean.includes(r.name)) return r.name;
    if (r.aliases?.some((al) => al && clean.includes(al))) return r.name;
  }
  return clean;
}

export function resolveCurrentRegion(
  location: string,
  meta: WorldPackMeta,
  allEntities?: WorldPackEntity[],
  worldEntities?: Record<string, WorldEntityLiveState>,
): string {
  if (!isMultiRegionWorldPack(meta, allEntities)) return '';
  const loc = (location || '').trim();
  if (!loc) return '';

  const regionDefs = meta.regions || [];
  for (const r of regionDefs) {
    if (r.name && loc.includes(r.name)) return r.name;
    if (r.aliases?.some((al) => al && loc.includes(al))) return r.name;
  }

  const dynamicRegions = new Set<string>();
  if (worldEntities) {
    for (const we of Object.values(worldEntities)) {
      if (we.kind !== 'place' || we.status === 'destroyed' || we.status === 'archived') continue;
      const reg = we.region?.trim();
      if (reg && reg !== '通用') {
        dynamicRegions.add(reg);
        if (we.name && (loc === we.name || loc.includes(we.name) || we.name.includes(loc))) {
          return reg;
        }
      }
    }
  }

  const knownRegions = new Set<string>(dynamicRegions);
  if (allEntities && allEntities.length > 0) {
    for (const e of allEntities) {
      const reg = e.region?.trim();
      if (reg && reg !== '通用') knownRegions.add(reg);
    }
  }
  if (knownRegions.size === 0) return '';
  for (const kr of knownRegions) {
    if (loc.includes(kr)) return kr;
  }
  const prefix = loc.split(/[·/\-—\s]/)[0]?.trim();
  if (prefix && knownRegions.has(prefix)) return prefix;

  return '';
}
