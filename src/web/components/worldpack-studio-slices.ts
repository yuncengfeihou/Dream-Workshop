import type { LiveWorldState, WorldPackEntity, WorldPackMeta } from '../../shared/types.js';
import type { InitialStatePatch } from '../../shared/worldpack-initial-state.js';
import { deriveEntityCard } from '../../shared/quick-entity.js';
import { alignInitialStateProtagonist } from '../../shared/opening-state.js';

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
  const keys = [
    'turnUnit',
    'submitAction',
    'saveUnit',
    'newSaveAction',
    'exportAction',
    'sandboxTitle',
    'appName',
    'prologueLabel',
    'playLabel',
    'libraryLabel',
    'worldLabel',
    'presetLabel',
    'memoryLabel',
    'inspectorLabel',
    'actionPromptPrefix',
    'streamingLabel',
    'overviewTab',
    'charactersTab',
    'memoryTab',
    'canonTab',
  ] as const;
  const out: Record<string, string | null> = {};
  for (const k of keys) {
    const val = term?.[k]?.trim();
    out[k] = val ? val : null;
  }
  return out;
}

/**
 * 切片 1：Tab 1「作品档案」专属切片
 * 基本信息 + 默认预设 + 正文写作约定 + 作品外观（主题/明暗/字体/术语）
 * 绝不触碰 uiExtensions / textRules / coverAsset / ambientAsset / regionAssets / paletteOverrides。
 */
export function extractConfigMetaSlice(meta: WorldPackMeta) {
  return {
    title: meta.title,
    author: meta.author,
    description: meta.description?.trim() ? meta.description.trim() : null,
    tags: meta.tags,
    defaultPresetId: meta.defaultPresetId?.trim() ? meta.defaultPresetId.trim() : null,
    headerFormatHint: (meta.headerFormatHint || '').trim(),
    uiConfig: {
      themePreset: meta.uiConfig?.themePreset,
      defaultColorMode: meta.uiConfig?.defaultColorMode,
      fontPreset: meta.uiConfig?.fontPreset,
      terminology: normalizeTerminologySlice(
        meta.uiConfig?.terminology as Record<string, string | undefined> | undefined,
      ),
    },
  };
}

export function replaceConfigMetaSlice(meta: WorldPackMeta, savedMeta: WorldPackMeta): WorldPackMeta {
  const next: WorldPackMeta = {
    ...meta,
    title: savedMeta.title,
    author: savedMeta.author,
    headerFormatHint: savedMeta.headerFormatHint,
    tags: savedMeta.tags,
  };
  if (savedMeta.description?.trim()) next.description = savedMeta.description.trim();
  else delete next.description;
  if (savedMeta.defaultPresetId?.trim()) next.defaultPresetId = savedMeta.defaultPresetId.trim();
  else delete next.defaultPresetId;

  const uiConfig = { ...(meta.uiConfig || {}) };
  if (savedMeta.uiConfig?.themePreset !== undefined) uiConfig.themePreset = savedMeta.uiConfig.themePreset;
  else delete uiConfig.themePreset;
  if (savedMeta.uiConfig?.defaultColorMode !== undefined) {
    uiConfig.defaultColorMode = savedMeta.uiConfig.defaultColorMode;
  } else delete uiConfig.defaultColorMode;
  if (savedMeta.uiConfig?.fontPreset !== undefined) uiConfig.fontPreset = savedMeta.uiConfig.fontPreset;
  else delete uiConfig.fontPreset;
  if (savedMeta.uiConfig?.terminology && Object.keys(savedMeta.uiConfig.terminology).length > 0) {
    uiConfig.terminology = structuredClone(savedMeta.uiConfig.terminology);
  } else delete uiConfig.terminology;
  next.uiConfig = uiConfig;
  return next;
}

/**
 * 切片 2：Tab 2「主角与开局」专属切片（主角模式 / 主角名 / 默认主角档案）
 */
export function extractOpeningMetaSlice(meta: WorldPackMeta) {
  return {
    protagonistName: (meta.protagonistName || '').trim(),
    protagonistMode: meta.protagonistMode,
    defaultProtagonistProfile: (meta.defaultProtagonistProfile || '').trim() || null,
  };
}

export function replaceOpeningMetaSlice(meta: WorldPackMeta, savedMeta: WorldPackMeta): WorldPackMeta {
  const next: WorldPackMeta = {
    ...meta,
    protagonistName: savedMeta.protagonistName,
    protagonistMode: savedMeta.protagonistMode,
  };
  if (savedMeta.defaultProtagonistProfile?.trim()) {
    next.defaultProtagonistProfile = savedMeta.defaultProtagonistProfile.trim();
  } else {
    delete next.defaultProtagonistProfile;
  }
  return next;
}

/**
 * 切片 3：Tab 5「玩法与规则」专属切片
 * 7 项能力 + 三作用域指标 + 账本桶 + 技能 + 大区 + 阶段 + 模块 + 剧情指令 + 场记规则 + 质检护栏 + 隐藏沙盘页签。
 * 绝不触碰 uiExtensions / textRules / coverAsset / ambientAsset / regionAssets / paletteOverrides。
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
    narrativeGuidance: {
      chroniclerExtraRules: meta.narrativeGuidance?.chroniclerExtraRules?.trim()
        ? meta.narrativeGuidance.chroniclerExtraRules.trim()
        : null,
    },
    guardrailEnabled: meta.guardrailEnabled ?? meta.guardrailRules.length > 0,
    guardrailRules: meta.guardrailRules,
    uiConfig: {
      sidebarLayout: {
        hiddenSections: [...(meta.uiConfig?.sidebarLayout?.hiddenSections || [])],
      },
    },
  };
}

export function replaceMechanicsMetaSlice(meta: WorldPackMeta, savedMeta: WorldPackMeta): WorldPackMeta {
  const nextGuidance = { ...(meta.narrativeGuidance || {}) };
  if (savedMeta.narrativeGuidance?.chroniclerExtraRules?.trim()) {
    nextGuidance.chroniclerExtraRules = savedMeta.narrativeGuidance.chroniclerExtraRules.trim();
  } else {
    delete nextGuidance.chroniclerExtraRules;
  }
  const nextUiConfig = { ...(meta.uiConfig || {}) };
  const savedHidden = savedMeta.uiConfig?.sidebarLayout?.hiddenSections;
  if (Array.isArray(savedHidden) && savedHidden.length > 0) {
    nextUiConfig.sidebarLayout = { hiddenSections: [...savedHidden] };
  } else {
    delete nextUiConfig.sidebarLayout;
  }
  return {
    ...meta,
    capabilities: savedMeta.capabilities,
    calendarConfig: savedMeta.calendarConfig,
    meters: savedMeta.meters,
    characterMetrics: savedMeta.characterMetrics,
    factionMetrics: savedMeta.factionMetrics,
    buckets: savedMeta.buckets,
    explicitSkills: savedMeta.explicitSkills,
    regions: savedMeta.regions,
    phaseNames: savedMeta.phaseNames,
    customModules: savedMeta.customModules,
    storyDirectives: savedMeta.storyDirectives,
    narrativeGuidance: nextGuidance,
    guardrailEnabled: savedMeta.guardrailEnabled,
    guardrailRules: savedMeta.guardrailRules,
    uiConfig: nextUiConfig,
  };
}

/**
 * 汇总 3 组可编辑表单元数据切片（用于跨页签 preLint），
 * 严格排除 uiExtensions / textRules / coverAsset / ambientAsset / regionAssets / paletteOverrides。
 */
export function extractMetaFormSlice(meta: WorldPackMeta): Partial<WorldPackMeta> {
  const cfg = extractConfigMetaSlice(meta);
  const opening = extractOpeningMetaSlice(meta);
  const mech = extractMechanicsMetaSlice(meta);
  return {
    ...cfg,
    ...opening,
    defaultProtagonistProfile: opening.defaultProtagonistProfile as unknown as string | undefined,
    defaultPresetId: (cfg.defaultPresetId ?? null) as unknown as string | undefined,
    description: cfg.description as unknown as string | undefined,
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
    narrativeGuidance: mech.narrativeGuidance as unknown as WorldPackMeta['narrativeGuidance'],
    guardrailEnabled: mech.guardrailEnabled,
    guardrailRules: mech.guardrailRules,
    uiConfig: {
      ...cfg.uiConfig,
      ...mech.uiConfig,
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
  const target = typeof to === 'string' ? to.trim() : '';
  if (!target) return state;
  const source = typeof from === 'string' ? from.trim() : '';
  if (state.protagonist.name !== source && state.protagonist.name !== target) return state;
  // 与服务端 alignInitialStateProtagonist 同源：同步 owner / directedStances / openLoops /
  // epistemicFacts 以及 `{{user}}` 占位符，避免本地草稿回写时残留旧主角名。
  return alignInitialStateProtagonist(state, target, source ? [source] : []);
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
    else if (
      entities.some(
        (candidate) =>
          candidate.id !== entity.id &&
          candidate.category === 'character' &&
          candidate.mvuNames.some((name) => names.includes(name.trim())),
      )
    ) {
      errors.mvuNames = '人物名称或别名与其他词条重复';
    }
  }
  return errors;
}

export function resolveQuickEntityCard(entity: WorldPackEntity): string {
  const policy = entity.activationPolicy || (entity.constant ? 'always' : 'semantic');
  return policy !== 'always' && !entity.card.trim() ? deriveEntityCard(entity.content) : entity.card;
}
