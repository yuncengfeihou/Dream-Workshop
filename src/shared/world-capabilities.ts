import type {
  ConditionSpec,
  CustomMeterDef,
  CustomModuleFieldDef,
  CustomModuleSchemaKind,
  EntityCategory,
  NarrativeSpec,
  WorldEntityKind,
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
 * 统一篇幅解析：当 WorldPack 显式声明短句/上限风格（targetMaxChars > 0 或 0 < targetMinChars < 500）时，
 * 优先于默认长篇预设（如 2200 字），同时保留合法短句下限（最低 50 字）。
 */
export function resolveTargetCharBounds(params: {
  meta: Pick<WorldPackMeta, 'styleFingerprint'>;
  presetSpec?: Pick<NarrativeSpec, 'targetMinChars' | 'targetMaxChars'>;
  writerPresetMinChars: number;
  writerPresetMaxChars?: number;
}): { minChars: number; maxChars?: number } {
  const { meta, presetSpec, writerPresetMinChars, writerPresetMaxChars } = params;
  const wpMin = Number(meta.styleFingerprint?.targetMinChars ?? 0);
  const wpMax = meta.styleFingerprint?.targetMaxChars;
  const wpDeclaresShortOrBounded =
    (typeof wpMax === 'number' && wpMax > 0) || (Number.isFinite(wpMin) && wpMin > 0 && wpMin < 500);

  if (wpDeclaresShortOrBounded) {
    const minChars =
      wpMin > 0
        ? Math.max(50, Math.round(wpMin))
        : Math.max(50, Math.min(120, typeof wpMax === 'number' && wpMax > 0 ? Math.round(wpMax) : 120));
    const maxChars =
      typeof wpMax === 'number' && wpMax > 0 ? Math.max(minChars, Math.round(wpMax)) : undefined;
    return { minChars, maxChars };
  }

  const presetMin = presetSpec?.targetMinChars;
  const minChars = presetMin && presetMin > 0
    ? Math.max(50, Math.round(presetMin))
    : Math.max(50, Math.round(wpMin > 0 ? wpMin : writerPresetMinChars || 1200));
  const rawMax = writerPresetMaxChars ?? presetSpec?.targetMaxChars ?? wpMax;
  const maxChars = typeof rawMax === 'number' && rawMax > 0 ? Math.max(minChars, Math.round(rawMax)) : undefined;
  return { minChars, maxChars };
}
