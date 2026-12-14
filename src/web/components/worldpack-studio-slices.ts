import type { LiveWorldState, WorldPackEntity, WorldPackMeta } from '../../shared/types.js';
import type { InitialStatePatch } from '../../shared/worldpack-initial-state.js';
import { deriveEntityCard } from '../../shared/quick-entity.js';

export function resolveVerifiedWorldPackId(params: {
  detailMetaId?: string | null;
  selectedWpId?: string | null;
  loading?: boolean;
  loadError?: string | null;
}): string | null {
  return Boolean(
    params.detailMetaId &&
      params.selectedWpId &&
      params.detailMetaId === params.selectedWpId &&
      !params.loading &&
      !params.loadError,
  )
    ? params.detailMetaId ?? null
    : null;
}

export function normalizeStyleFingerprintSlice(meta: WorldPackMeta) {
  const sf = meta.styleFingerprint;
  return {
    ...sf,
    targetMinChars: sf.targetMinChars ?? null,
    targetMaxChars: sf.targetMaxChars ?? null,
  };
}

export function normalizeCalendarConfigSlice(meta: WorldPackMeta) {
  const cal = meta.calendarConfig;
  const child = cal.childTracker;
  const normalizedChild =
    child && child.characterName?.trim()
      ? { characterName: child.characterName, label: child.label || '子嗣' }
      : null;
  return {
    ...cal,
    protagonistAppearance:
      cal.protagonistAppearance &&
      (cal.protagonistAppearance.note?.trim() || Number(cal.protagonistAppearance.minAge) > 0)
        ? {
            minAge: Math.max(0, Number(cal.protagonistAppearance.minAge) || 0),
            note: cal.protagonistAppearance.note?.trim() || '',
          }
        : null,
    fallbackRuleText: cal.fallbackRuleText?.trim() ? cal.fallbackRuleText : null,
    childTracker: normalizedChild,
  };
}

export function normalizeTerminologySlice(term?: Record<string, string | undefined>) {
  const keys = ['turnUnit', 'submitAction', 'saveUnit', 'newSaveAction', 'exportAction', 'sandboxTitle', 'appName', 'prologueLabel', 'playLabel', 'libraryLabel', 'worldLabel', 'presetLabel', 'memoryLabel', 'inspectorLabel', 'actionPromptPrefix', 'streamingLabel', 'overviewTab', 'charactersTab', 'memoryTab', 'canonTab'] as const;
  const out: Record<string, string | null> = {};
  for (const k of keys) {
    const val = term?.[k]?.trim();
    out[k] = val ? val : null;
  }
  return out;
}

export function normalizeSidebarLayoutSlice(meta: WorldPackMeta): Record<string, unknown> & {
  showAgeClock: boolean;
  showMetersInHeader: boolean;
  defaultDrawerOpen: boolean;
  hiddenSections: string[];
} {
  const sidebarLayout = meta.uiConfig?.sidebarLayout;
  return {
    ...(sidebarLayout || {}),
    showAgeClock: sidebarLayout?.showAgeClock ?? true,
    showMetersInHeader: sidebarLayout?.showMetersInHeader ?? true,
    defaultDrawerOpen: sidebarLayout?.defaultDrawerOpen ?? true,
    hiddenSections: [...(sidebarLayout?.hiddenSections || [])],
  };
}

export function extractConfigMetaSlice(meta: WorldPackMeta) {
  return {
    title: meta.title,
    subtitle: meta.subtitle,
    author: meta.author,
    genre: meta.genre,
    tags: meta.tags,
    protagonistName: meta.protagonistName,
    headerFormatHint: meta.headerFormatHint,
    narrativeGuidance: {
      ...meta.narrativeGuidance,
      narrativeCadence: meta.narrativeGuidance.narrativeCadence === 'novel' || meta.narrativeGuidance.narrativeCadence === 'dialogue'
        ? meta.narrativeGuidance.narrativeCadence
        : null,
      antiComplianceDefault: meta.narrativeGuidance.antiComplianceDefault?.trim()
        ? meta.narrativeGuidance.antiComplianceDefault.trim()
        : null,
    },
    styleFingerprint: normalizeStyleFingerprintSlice(meta),
    guardrailEnabled: meta.guardrailEnabled ?? meta.guardrailRules.length > 0,
    guardrailRules: meta.guardrailRules,
    uiConfig: {
      themePreset: meta.uiConfig?.themePreset,
      defaultColorMode: meta.uiConfig?.defaultColorMode,
      fontPreset: meta.uiConfig?.fontPreset,
      terminology: normalizeTerminologySlice(meta.uiConfig?.terminology as Record<string, string | undefined> | undefined),
      sidebarLayout: normalizeSidebarLayoutSlice(meta),
    },
  };
}

/**
 * Tab 5「机制与扩展」专属切片（不含任何界面与显示设置）
 */
export function extractMechanicsMetaSlice(meta: WorldPackMeta) {
  return {
    capabilities: meta.capabilities,
    calendarConfig: normalizeCalendarConfigSlice(meta),
    meters: meta.meters,
    characterMetrics: meta.characterMetrics,
    factionMetrics: meta.factionMetrics,
    buckets: meta.buckets,
    explicitSkills: meta.explicitSkills,
    regions: meta.regions,
    phaseNames: meta.phaseNames,
    customModules: meta.customModules,
    storyDirectives: meta.storyDirectives,
  };
}

export function replaceMechanicsMetaSlice(meta: WorldPackMeta, savedMeta: WorldPackMeta): WorldPackMeta {
  const saved = extractMechanicsMetaSlice(savedMeta);
  return {
    ...meta,
    ...saved,
    calendarConfig: saved.calendarConfig as unknown as WorldPackMeta['calendarConfig'],
  };
}

export function replaceConfigMetaSlice(meta: WorldPackMeta, savedMeta: WorldPackMeta): WorldPackMeta {
  const saved = extractConfigMetaSlice(savedMeta);
  return {
    ...meta,
    ...saved,
    narrativeGuidance: saved.narrativeGuidance as unknown as WorldPackMeta['narrativeGuidance'],
    styleFingerprint: saved.styleFingerprint as unknown as WorldPackMeta['styleFingerprint'],
    uiConfig: {
      ...(meta.uiConfig || {}),
      ...saved.uiConfig,
      sidebarLayout: normalizeSidebarLayoutSlice(savedMeta),
    } as unknown as WorldPackMeta['uiConfig'],
  };
}

/**
 * 仅提取「作品配置」与「机制与扩展」表单所拥有的字段切片，
 * 严格隔离 uiExtensions / textRules / coverAsset / ambientAsset / regionAssets，
 * 杜绝整包覆写或局部保存反冲（根治 BUG-3 / BUG-4）。
 */
export function extractMetaFormSlice(meta: WorldPackMeta): Partial<WorldPackMeta> {
  const cfg = extractConfigMetaSlice(meta);
  const mech = extractMechanicsMetaSlice(meta);
  return {
    ...cfg,
    capabilities: mech.capabilities,
    calendarConfig: mech.calendarConfig as unknown as WorldPackMeta['calendarConfig'],
    meters: mech.meters,
    characterMetrics: mech.characterMetrics,
    factionMetrics: mech.factionMetrics,
    buckets: mech.buckets,
    explicitSkills: mech.explicitSkills,
    regions: mech.regions,
    phaseNames: mech.phaseNames,
    customModules: mech.customModules,
    storyDirectives: mech.storyDirectives,
    styleFingerprint: cfg.styleFingerprint as unknown as WorldPackMeta['styleFingerprint'],
    narrativeGuidance: cfg.narrativeGuidance as unknown as WorldPackMeta['narrativeGuidance'],
    uiConfig: {
      ...cfg.uiConfig,
      sidebarLayout: cfg.uiConfig.sidebarLayout,
    } as unknown as WorldPackMeta['uiConfig'],
  };
}

export function buildInitialStatePatchPayload(state: LiveWorldState): InitialStatePatch {
  return {
    world: {
      ...state.world,
      region: state.world.region?.trim() ? state.world.region.trim() : null,
    },
    protagonist: {
      ...state.protagonist,
      rankTitle: state.protagonist.rankTitle?.trim() ? state.protagonist.rankTitle.trim() : null,
      health: state.protagonist.health?.trim() ? state.protagonist.health.trim() : null,
    },
    characters: state.characters,
    worldEntities: state.worldEntities,
  };
}

export function syncInitialStateProtagonist(state: LiveWorldState, from: string, to: string): LiveWorldState {
  if (state.protagonist.name !== from) return state;
  const next = structuredClone(state);
  next.protagonist.name = to;
  for (const entity of Object.values(next.worldEntities || {})) {
    if (entity.owner === from) entity.owner = to;
  }
  return next;
}

export type EntityFieldErrorKey = 'comment' | 'id' | 'mvuNames' | 'content' | 'minPhase' | 'maxPhase';
export type EntityFieldErrors = Partial<Record<EntityFieldErrorKey, string>>;

export function validateQuickEntityDraft(
  entity: WorldPackEntity,
  entities: WorldPackEntity[],
  isNew: boolean,
): EntityFieldErrors {
  const errors: EntityFieldErrors = {};
  if (!entity.comment.trim()) errors.comment = '请填写词条名称';
  if (!entity.id.trim()) errors.id = '词条 ID 不能为空';
  else if (isNew && entities.some((candidate) => candidate.id === entity.id)) {
    errors.id = '词条 ID 已存在';
  }
  if (!entity.content.trim()) errors.content = '请填写详细设定正文';
  if (entity.minPhase < 1) errors.minPhase = '起始阶段不能小于 1';
  if (entity.maxPhase !== null && entity.maxPhase < entity.minPhase) errors.maxPhase = '结束阶段不能早于起始阶段';
  if (entity.category === 'character') {
    const names = entity.mvuNames.map((name) => name.trim()).filter(Boolean);
    if (names.length === 0) errors.mvuNames = '人物词条至少需要一个名称';
    else if (new Set(names).size !== names.length) errors.mvuNames = '同一人物词条内的名称不能重复';
    else if (entities.some((candidate) =>
      candidate.id !== entity.id &&
      candidate.category === 'character' &&
      candidate.mvuNames.some((name) => names.includes(name.trim())),
    )) errors.mvuNames = '人物名称或别名与其他词条重复';
  }
  return errors;
}

export function resolveQuickEntityCard(entity: WorldPackEntity): string {
  const policy = entity.activationPolicy || (entity.constant ? 'always' : 'semantic');
  return policy !== 'always' && !entity.card.trim()
    ? deriveEntityCard(entity.content)
    : entity.card;
}
