import { PRESET_FORMAT, PRESET_SCHEMA_VERSION, WORLDPACK_JSON_FORMAT, WORLDPACK_JSON_VERSION, WORLDPACK_SCHEMA_VERSION } from './asset-formats.js';
import { z } from 'zod';
import {
  EntityCategorySchema,
  EpistemicMisconceptionSchema,
  LifeStatusSchema,
  OpenLoopKindSchema,
  OpenLoopStatusSchema,
  OpenLoopTensionStageSchema,
  StorySparkSchema,
  StoryArcCompassSchema,
  WorldEntityKindSchema,
  WorldEntityStatusSchema,
} from './types.js';
import { CharacterLiveStateSchema, InitialStatePatchSchema } from './worldpack-initial-state.js';

const finiteNumber = z.number().finite();
const nonNegativeNumber = finiteNumber.min(0);
const stringArray = z.array(z.string());

const MetricCompareOpSchema = z.enum(['gte', 'gt', 'lte', 'lt', 'eq', 'neq']);
const MetricConditionCheckSchema = z.object({
  scope: z.enum(['protagonist', 'character', 'faction', 'module']),
  target: z.string().optional(),
  key: z.string().min(1),
  op: MetricCompareOpSchema,
  value: finiteNumber,
});
const ModuleKvConditionCheckSchema = z.object({
  moduleId: z.string().min(1),
  key: z.string().min(1),
  includes: z.string().optional(),
  equals: z.string().optional(),
  negate: z.boolean().optional(),
});
const ModuleListConditionCheckSchema = z.object({
  moduleId: z.string().min(1),
  itemName: z.string().min(1),
  minCount: z.number().int().min(0).optional(),
  absent: z.boolean().optional(),
});
const CharacterConditionCheckSchema = z.object({
  name: z.string().min(1),
  status: LifeStatusSchema,
  negate: z.boolean().optional(),
});
const WorldEntityConditionCheckSchema = z.object({
  name: z.string().min(1),
  kind: WorldEntityKindSchema.optional(),
  status: WorldEntityStatusSchema.optional(),
  owner: z.string().optional(),
  ownerRole: z.literal('protagonist').optional(),
  minCount: z.number().int().min(0).optional(),
  absent: z.boolean().optional(),
}).superRefine((check, ctx) => {
  const hasOwner = check.owner !== undefined;
  const hasOwnerRole = check.ownerRole !== undefined;
  if (hasOwner && hasOwnerRole) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'owner 与 ownerRole 不得同时出现', path: ['owner'] });
  }
  if (hasOwner && !check.owner?.trim()) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'owner 必须为非空姓名', path: ['owner'] });
  }
});
const EntityTriggerBucketMatchSchema = z.object({
  bucketKey: z.string().min(1),
  entryKey: z.string().optional(),
  includes: z.string(),
});

const ConditionBaseSchema = z.object({
  minElapsedDays: nonNegativeNumber.optional(),
  maxElapsedDays: nonNegativeNumber.optional(),
  minPhase: z.number().int().min(1).optional(),
  maxPhase: z.number().int().min(1).optional(),
  requiredRegions: stringArray.optional(),
  excludedRegions: stringArray.optional(),
  requiredBucketMatches: z.array(EntityTriggerBucketMatchSchema).optional(),
  excludedBucketMatches: z.array(EntityTriggerBucketMatchSchema).optional(),
  metricChecks: z.array(MetricConditionCheckSchema).optional(),
  moduleKvChecks: z.array(ModuleKvConditionCheckSchema).optional(),
  moduleListChecks: z.array(ModuleListConditionCheckSchema).optional(),
  characterChecks: z.array(CharacterConditionCheckSchema).optional(),
  worldEntityChecks: z.array(WorldEntityConditionCheckSchema).optional(),
  requiredDirectivesFired: stringArray.optional(),
  excludedDirectivesFired: stringArray.optional(),
});
export const ConditionSpecSchema = ConditionBaseSchema.extend({
  anyOf: z.array(ConditionBaseSchema).optional(),
});

export const TextTransformRuleSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  enabled: z.boolean(),
  scope: z.enum(['on_store', 'for_prompt', 'for_display']),
  pattern: z.string().min(1),
  flags: z.string().optional(),
  replacement: z.string().optional(),
  component: z.enum(['scene_banner', 'system_callout', 'info_card', 'chat_bubble', 'letter', 'collapsible', 'sandbox_html']).optional(),
  componentConfig: z.object({
    titleTemplate: z.string().optional(),
    subtitleTemplate: z.string().optional(),
    speakerTemplate: z.string().optional(),
    bodyTemplate: z.string().optional(),
    htmlTemplate: z.string().optional(),
    markdownFallback: z.string().optional(),
  }).optional(),
  order: finiteNumber.optional(),
  source: z.enum(['global', 'preset', 'worldpack']).optional(),
});

export const WorldPackUiConfigSchema = z.object({
  themePreset: z.enum(['modern_neutral', 'classic_ink', 'cyber_terminal']).optional(),
  defaultColorMode: z.enum(['dark', 'light']).optional(),
  fontPreset: z.enum(['editorial_sans', 'classic_serif', 'mono_terminal']).optional(),
  paletteOverrides: z.record(z.string(), z.string()).optional(),
  sidebarLayout: z.object({
    hiddenSections: z.array(z.enum(['overview', 'characters', 'memory', 'canon'])).optional(),
  }).strict().optional(),
  coverAsset: z.string().optional(),
  ambientAsset: z.string().optional(),
  regionAssets: z.record(z.string(), z.string()).optional(),
});

export const WorldPackCapabilitiesSchema = z.object({
  referenceTimeline: z.boolean().optional(),
  storyPhases: z.boolean().optional(),
  calendarAging: z.boolean().optional(),
  regions: z.boolean().optional(),
  worldEntities: z.object({ enabled: z.boolean(), kinds: z.array(WorldEntityKindSchema) }).optional(),
  entityMetrics: z.object({
    protagonist: z.boolean().optional(),
    character: z.boolean().optional(),
    faction: z.boolean().optional(),
  }).optional(),
  directives: z.boolean().optional(),
});

export const CalendarConfigSchema = z.object({
  daysPerYear: finiteNumber.positive(),
  protagonistAppearance: z.object({
    minAge: nonNegativeNumber,
    note: z.string(),
  }).optional(),
  benchmarks: z.array(z.object({
    name: z.string().min(1),
    label: z.string().optional(),
    baseAge: nonNegativeNumber,
    baseAgeHigh: nonNegativeNumber.optional(),
  })),
  fallbackRuleText: z.string().optional(),
  generationMilestones: z.array(z.object({
    minElapsedYears: nonNegativeNumber,
    prompt: z.string(),
  })),
  childTracker: z.object({ characterName: z.string().min(1), label: z.string().min(1) }).optional(),
});

export const CustomMeterDefSchema = z.object({
  key: z.string().min(1),
  label: z.string().min(1),
  unit: z.string().optional(),
  min: finiteNumber.optional(),
  max: finiteNumber.optional(),
  defaultValue: finiteNumber.optional(),
  color: z.enum(['gold', 'jade', 'crimson', 'neutral']).optional(),
  allowChroniclerDecrease: z.boolean().optional(),
  maxIncreasePerTurn: nonNegativeNumber.optional(),
  maxDecreasePerTurn: nonNegativeNumber.optional(),
  showInPrompt: z.boolean().optional(),
  description: z.string().optional(),
});

export const CustomBucketDefSchema = z.object({
  key: z.string().min(1),
  label: z.string().min(1),
  section: z.enum(['overview', 'worldtick']).optional(),
  emptyHint: z.string().optional(),
  isPlotLedger: z.boolean().optional(),
});

export const CustomModuleFieldDefSchema = z.object({
  key: z.string().min(1),
  label: z.string().min(1),
  min: finiteNumber.optional(),
  max: finiteNumber.optional(),
  defaultValue: z.union([finiteNumber, z.string()]).optional(),
  chroniclerWrite: z.enum(['full', 'increase_only', 'readonly']).optional(),
  description: z.string().optional(),
});

export const CustomModuleDefSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  schema: z.enum(['kv_map', 'metric_map', 'item_list']),
  fields: z.array(CustomModuleFieldDefSchema).optional(),
  chroniclerRule: z.string(),
  writerRule: z.string().optional(),
  activeWhen: ConditionSpecSchema.optional(),
  showInPrompt: z.boolean().optional(),
  showInSidebar: z.boolean().optional(),
  maxEntries: z.number().int().min(1).optional(),
});

export const ExplicitSkillDefSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  costMeterKey: z.string().min(1),
  cost: finiteNumber,
  requiresTarget: z.boolean().optional(),
  targetPlaceholder: z.string().optional(),
  triggerRegex: z.string().optional(),
  proseMatchKeyword: z.string().optional(),
  writerInstruction: z.string(),
  forbidInstruction: z.string(),
  cardRenderPattern: z.object({
    headerPrefix: z.string(),
    title: z.string(),
    line1Prefix: z.string().optional(),
    line2Prefix: z.string().optional(),
  }).optional(),
});

const StateEffectSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('meter'),
    scope: z.enum(['protagonist', 'character', 'faction']),
    target: z.string().optional(),
    meterKey: z.string().min(1),
    op: z.enum(['delta', 'set']),
    value: finiteNumber,
    reason: z.string().optional(),
  }),
  z.object({
    kind: z.literal('module'),
    moduleId: z.string().min(1),
    op: z.enum(['set', 'delta', 'upsert', 'remove']),
    key: z.string().min(1),
    value: z.union([finiteNumber, z.string()]).optional(),
    delta: finiteNumber.optional(),
    detail: z.string().optional(),
    tag: z.string().optional(),
    count: z.number().int().min(0).optional(),
    countDelta: z.number().int().optional(),
  }),
  z.object({
    kind: z.literal('phase'),
    phase: z.number().int().min(1),
    scriptState: z.string().optional(),
  }),
  z.object({
    kind: z.literal('world_entity'),
    entityKind: WorldEntityKindSchema,
    name: z.string().min(1),
    status: WorldEntityStatusSchema.optional(),
    region: z.string().optional(),
    owner: z.string().optional(),
    count: z.number().int().min(0).optional(),
    countDelta: z.number().int().optional(),
    consumeOnZero: z.boolean().optional(),
    tag: z.string().optional(),
    summary: z.string().optional(),
    detail: z.string().optional(),
  }),
  z.object({
    kind: z.literal('bucket'),
    bucketKey: z.string().min(1),
    entryKey: z.string().min(1),
    value: z.string(),
  }),
]);

const ScenarioIdsInputSchema = z.array(z.string().trim().min(1)).nullable().optional();

export const StoryDirectiveSchema = z.object({
  id: z.string().trim().min(1),
  title: z.string().min(1),
  scenarioIds: z.array(z.string().trim().min(1)).optional(),
  kind: z.enum(['scheduled_event', 'stage_shift', 'condition_rule', 'ending', 'custom']),
  lifecycle: z.enum(['once', 'persistent', 'until_resolved']),
  priority: finiteNumber.optional(),
  exclusiveGroup: z.string().optional(),
  condition: ConditionSpecSchema,
  instruction: z.string(),
  resolvedCondition: ConditionSpecSchema.optional(),
  onFireEffects: z.array(StateEffectSchema).optional(),
});

export const WorldPackMetaSchema = z.object({
  schemaVersion: z.literal(WORLDPACK_SCHEMA_VERSION),
  id: z.string().min(1),
  title: z.string().min(1),
  description: z.string().max(2000).optional(),
  author: z.string(),
  tags: stringArray.optional(),
  createdAt: finiteNumber.optional(),
  workKind: z.enum(['adaptation', 'original']),
  capabilities: WorldPackCapabilitiesSchema.optional(),
  protagonistName: z.string().trim().min(1, 'protagonistName 不能为空'),
  protagonistMode: z.enum(['fixed', 'customizable']),
  defaultProtagonistProfile: z.string().max(8000).optional(),
  calendarConfig: CalendarConfigSchema,
  meters: z.array(CustomMeterDefSchema),
  characterMetrics: z.array(CustomMeterDefSchema).optional(),
  factionMetrics: z.array(CustomMeterDefSchema).optional(),
  buckets: z.array(CustomBucketDefSchema),
  customModules: z.array(CustomModuleDefSchema).optional(),
  explicitSkills: z.array(ExplicitSkillDefSchema),
  storyDirectives: z.array(StoryDirectiveSchema).optional(),
  regions: z.array(z.object({
    id: z.string().min(1),
    name: z.string().min(1),
    aliases: stringArray.optional(),
    description: z.string().optional(),
  })).optional(),
  dramaticEntropyPool: stringArray.optional(),
  textRules: z.array(TextTransformRuleSchema).optional(),
  uiConfig: WorldPackUiConfigSchema.optional(),
  uiExtensions: z.array(z.object({
    id: z.string().min(1),
    slot: z.enum(['sidebar_tab', 'inline_widget', 'action_popover']),
    title: z.string().min(1),
    matchTag: z.string().optional(),
    enabled: z.boolean().optional(),
    description: z.string().optional(),
    minHeight: finiteNumber.optional(),
    htmlBundle: z.string(),
  })).optional(),
  narrativeGuidance: z.object({
    chroniclerExtraRules: z.string().optional(),
    oocPlaceholder: z.string().optional(),
    actionPlaceholder: z.string().optional(),
    manualInstructionPlaceholder: z.string().optional(),
    systemNoteLabel: z.string().optional(),
  }),
  phaseNames: z.record(z.string(), z.string()),
  sceneChoicesByPhase: z.record(z.string(), z.record(z.string(), z.object({
    desc: z.string(),
    entries: stringArray,
  }))),
  guardrailEnabled: z.boolean().optional(),
  guardrailRules: z.array(z.object({
    key: z.string().min(1),
    label: z.string().min(1),
    severity: z.enum(['error', 'warn']),
    instructions: z.string(),
  })),
});

export const WorldPackEntitySchema = z.object({
  id: z.string().min(1),
  comment: z.string().trim().min(1, '词条标题 comment 不能为空'),
  category: EntityCategorySchema,
  scenarioIds: z.array(z.string().trim().min(1)).optional(),
  entityScope: z.enum(['single', 'group']),
  minPhase: z.number().int().min(1),
  maxPhase: z.number().int().min(1).nullable(),
  mvuNames: stringArray,
  aliases: stringArray,
  keywords: stringArray,
  card: z.string(),
  content: z.string(),
  canonArcHints: z.array(z.object({ minPhase: z.number().int().min(1), note: z.string() })).optional(),
  activationPolicy: z.enum(['always', 'auto', 'semantic']).optional(),
  directoryVisibility: z.enum(['auto', 'hidden', 'always']).optional(),
  shortHook: z.string().optional(),
  region: z.string().nullable().optional(),
  attachedLocations: stringArray.optional(),
  triggers: ConditionSpecSchema.nullable().optional(),
  priority: finiteNumber,
  physiologyAnchor: z.string().nullable().optional(),
});

export const WorldPackRelationSchema = z.object({
  id: z.string().min(1),
  fromName: z.string().trim().min(1),
  toName: z.string().trim().min(1),
  relationType: z.string().trim().min(1),
  description: z.string(),
  minPhase: z.number().int().min(1),
  autoPull: z.boolean().optional(),
  scenarioIds: z.array(z.string().trim().min(1)).optional(),
});

const WorldEntityLiveStateSchema = z.object({
  key: z.string().min(1),
  name: z.string().min(1),
  kind: WorldEntityKindSchema,
  status: WorldEntityStatusSchema,
  region: z.string().optional(),
  owner: z.string().optional(),
  count: z.number().int().min(0).optional(),
  tag: z.string().optional(),
  summary: z.string(),
  detail: z.string().optional(),
  metrics: z.record(z.string(), finiteNumber).optional(),
  createdTurnId: z.string(),
  updatedTurnId: z.string(),
});

const CustomModuleLiveStateSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('kv_map'), entries: z.record(z.string(), z.string()) }),
  z.object({ kind: z.literal('metric_map'), values: z.record(z.string(), finiteNumber) }),
  z.object({ kind: z.literal('item_list'), items: z.array(z.object({
    name: z.string(),
    detail: z.string(),
    tag: z.string().optional(),
    count: z.number().int().min(0).optional(),
  })) }),
]);

export const LiveWorldStateSchema = z.object({
  world: z.object({
    phase: z.number().int().min(1),
    phaseName: z.string(),
    scriptState: z.string(),
    eraDate: z.string(),
    elapsedDays: nonNegativeNumber,
    elapsedYears: nonNegativeNumber,
    location: z.string(),
    region: z.string().optional(),
    weather: z.string(),
  }),
  protagonist: z.object({
    name: z.string().trim().min(1),
    baseAge: nonNegativeNumber,
    age: nonNegativeNumber,
    health: z.string().optional(),
    rankTitle: z.string().optional(),
    meters: z.record(z.string(), finiteNumber),
    currentFocus: z.string(),
  }),
  characters: z.record(z.string(), CharacterLiveStateSchema),
  worldEntities: z.record(z.string(), WorldEntityLiveStateSchema).optional(),
  buckets: z.record(z.string(), z.record(z.string(), z.string())),
  modules: z.record(z.string(), CustomModuleLiveStateSchema).optional(),
  openLoops: z.array(z.object({
    loopId: z.string(),
    kind: OpenLoopKindSchema,
    title: z.string(),
    detail: z.string(),
    owner: z.string().optional(),
    counterparty: z.string().optional(),
    dueHint: z.string().optional(),
    triggerAfterDay: nonNegativeNumber.optional(),
    exactQuote: z.string().optional(),
    status: OpenLoopStatusSchema,
    tensionStage: OpenLoopTensionStageSchema.optional(),
    resolutionNote: z.string().optional(),
    createdTurnId: z.string(),
    updatedTurnId: z.string(),
  })),
  tombstones: stringArray,
  historyDeviations: stringArray,
  epistemicFacts: z.array(z.object({
    factId: z.string(),
    summary: z.string(),
    visibility: z.enum(['private', 'local', 'public']),
    knownBy: stringArray,
    turnId: z.string(),
    updatedTurnId: z.string().optional(),
    quote: z.string().optional(),
    visibleClue: z.string().optional(),
    misconceptions: z.array(EpistemicMisconceptionSchema).max(8).optional(),
  })),
  directiveStates: z.record(z.string(), z.object({
    status: z.enum(['fired', 'resolved']),
    turnId: z.string(),
    note: z.string().optional(),
  })).optional(),
  director: z.object({
    pacing: z.object({
      phase: z.enum(['idle', 'occupied', 'breathe']),
      remainingTurns: nonNegativeNumber,
      turnsSinceLastSpark: nonNegativeNumber,
      activeSpark: StorySparkSchema.extend({ turnsLeft: nonNegativeNumber, totalTurns: nonNegativeNumber }).optional(),
      recentHistory: z.array(z.object({ title: z.string(), triggerSource: z.string().optional(), turnIndex: nonNegativeNumber.optional() })).max(15),
      recentFocusKeys: z.array(z.string()).max(3),
    }).optional(),
    pendingCue: z.object({
      sourceTurnId: z.string().min(1),
      pace: z.enum(['zoom_in', 'advance', 'breathe', 'spark']),
      spark: StorySparkSchema.optional(),
      spotlightLoopIds: z.array(z.string()).optional(),
      note: z.string().optional(),
      ageTurns: nonNegativeNumber.optional(),
    }).optional(),
    arcCompass: StoryArcCompassSchema.optional(),
  }).optional(),
});

export const WorldPackScenarioSchema = z.object({
  id: z.string().trim().min(1),
  title: z.string().trim().min(1, '开局场景标题不能为空'),
  description: z.string().optional(),
  initialState: LiveWorldStateSchema,
});

export const WorldPackOpeningSchema = z.object({
  id: z.string().trim().min(1),
  scenarioId: z.string().trim().min(1, '开场白必须绑定所属场景 scenarioId'),
  title: z.string().trim().min(1, '开场白标题不能为空'),
  description: z.string(),
  content: z.string().trim().min(1, '开场白正文不能为空'),
  initialLocation: z.string().nullable().optional(),
  initialWeather: z.string().nullable().optional(),
});

export const WorldPackOpeningInputSchema = WorldPackOpeningSchema.omit({ id: true }).partial().extend({
  id: z.string().trim().min(1).optional(),
  scenarioId: z.string().trim().min(1, '开场白必须绑定所属场景 scenarioId'),
  title: z.string().trim().min(1, '开场白标题不能为空'),
  content: z.string().trim().min(1, '开场白正文不能为空'),
});

/** 新建场景时同事务绑定的首条开场白（不含 scenarioId，由后端强制绑定新场景 ID） */
export const ScenarioFirstOpeningInputSchema = WorldPackOpeningSchema.omit({ id: true, scenarioId: true }).partial().extend({
  id: z.string().trim().min(1).optional(),
  title: z.string().trim().min(1, '开场白标题不能为空'),
  content: z.string().trim().min(1, '开场白正文不能为空'),
});

export const WorldPackScenarioCreateSchema = z.object({
  id: z.string().trim().min(1).optional(),
  title: z.string().trim().min(1, '开局场景标题不能为空'),
  description: z.string().max(2000).nullable().optional(),
  initialState: LiveWorldStateSchema,
  firstOpening: ScenarioFirstOpeningInputSchema,
}).strict();

export const WorldPackScenarioPatchSchema = z.object({
  title: z.string().trim().min(1, '开局场景标题不能为空').optional(),
  description: z.string().max(2000).nullable().optional(),
  initialStatePatch: InitialStatePatchSchema.optional(),
  initialState: LiveWorldStateSchema.optional(),
}).strict().superRefine((val, ctx) => {
  if (val.initialStatePatch && val.initialState) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'initialStatePatch 与 initialState 不得同时提供', path: ['initialStatePatch'] });
  }
});

export const WorldPackScenarioCloneSchema = z.object({
  id: z.string().trim().min(1).optional(),
  title: z.string().trim().min(1, '开局场景标题不能为空'),
  description: z.string().max(2000).nullable().optional(),
  copyOpenings: z.boolean().optional(),
  firstOpening: ScenarioFirstOpeningInputSchema.optional(),
}).strict();

export const WorldPackScenarioReorderSchema = z.object({
  orderedIds: z.array(z.string().trim().min(1)).min(1),
}).strict();

export const BundledPresetDocumentSchema = z.object({
  format: z.literal(PRESET_FORMAT),
  schemaVersion: z.literal(PRESET_SCHEMA_VERSION),
  id: z.string().trim().min(1).optional(),
  name: z.string().trim().min(1, '预设名称不能为空'),
  description: z.string().default(''),
  sourceFormat: z.literal('dreamforge').optional(),
  ownerWorldPackId: z.string().trim().min(1).optional(),
  updatedAt: finiteNumber.optional(),
  spec: z.object({
    targetMinChars: finiteNumber.min(50, 'targetMinChars 至少为 50').max(50000, 'targetMinChars 过高'),
    targetMaxChars: finiteNumber.min(50).max(100000).optional(),
    narrativeCadence: z.enum(['novel', 'dialogue']).optional(),
    cadencePrompts: z.object({
      novel: z.string().max(4000).optional(),
      dialogue: z.string().max(4000).optional(),
    }).optional(),
    injectCadencePrompt: z.boolean().optional(),
    actionRepeatBlacklist: z.array(z.string().trim().min(1)).optional(),
  }).strict().refine((spec) => spec.targetMaxChars === undefined || spec.targetMaxChars >= spec.targetMinChars, 'targetMaxChars 不得小于 targetMinChars').optional(),
  textRules: z.array(TextTransformRuleSchema).optional(),
  modules: z.array(z.object({
    id: z.string().trim().min(1, '模块 id 不能为空'),
    name: z.string().trim().min(1, '模块名称不能为空'),
    group: z.string().trim().min(1, '模块分组不能为空').default('自定义模块'),
    kind: z.enum(['toggle', 'radio']),
    radioGroup: z.string().trim().min(1).optional(),
    enabled: z.boolean(),
    slot: z.enum(['system_top', 'before_history', 'after_history', 'post_action', 'director', 'options', 'critic']),
    syncToDirector: z.boolean().optional(),
    order: finiteNumber,
    content: z.string(),
    sourceIdentifier: z.string().optional(),
  }).strict()).min(1, '预设至少需包含 1 条模块'),
}).strict().superRefine((doc, ctx) => {
  const ids = new Set<string>();
  for (const [index, item] of doc.modules.entries()) {
    if (ids.has(item.id)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['modules', index, 'id'], message: '模块 id 不得重复' });
    ids.add(item.id);
    const isMainSlot = item.slot === 'system_top' || item.slot === 'before_history' || item.slot === 'after_history' || item.slot === 'post_action';
    if (item.syncToDirector && !isMainSlot) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['modules', index, 'syncToDirector'], message: '后台槽位不能同步给剧情规划' });
    }
  }
});

export const WorldPackJsonImportSchema = z.object({
  format: z.literal(WORLDPACK_JSON_FORMAT),
  version: z.literal(WORLDPACK_JSON_VERSION),
  exportedAt: finiteNumber.optional(),
  meta: WorldPackMetaSchema.extend({ id: z.string().min(1).optional() }).strict(),
  scenarios: z.array(WorldPackScenarioSchema.strict()).min(1, '至少需要一个开局场景'),
  openings: z.array(WorldPackOpeningSchema.strict()).min(1, '至少需要一条开场白'),
  entities: z.array(WorldPackEntitySchema.strict()),
  relations: z.array(WorldPackRelationSchema.strict()),
  bundledPreset: BundledPresetDocumentSchema.optional(),
}).strict();

const PersonaAvatarAssetValueSchema = z
  .string()
  .trim()
  .regex(/^personas\/[A-Za-z0-9][A-Za-z0-9._-]{0,96}$/, '头像资产必须为 personas 作用域的上传图片');
const PersonaAvatarAssetInputSchema = z
  .union([PersonaAvatarAssetValueSchema, z.literal(''), z.null()])
  .optional();

export const PlayerPersonaInputSchema = z
  .object({
    name: z.string().trim().min(1, '面具名称不能为空').max(60, '面具名称不能超过 60 个字符'),
    profile: z.string().trim().max(8000, '面具设定不能超过 8000 个字符').optional(),
    avatarAsset: PersonaAvatarAssetInputSchema,
  })
  .strict();

export const PlayerPersonaPatchSchema = z
  .object({
    name: z.string().trim().min(1, '面具名称不能为空').max(60, '面具名称不能超过 60 个字符').optional(),
    profile: z.string().trim().max(8000, '面具设定不能超过 8000 个字符').optional(),
    avatarAsset: PersonaAvatarAssetInputSchema,
  })
  .strict();

export const CreateSavePersonaSchema = z
  .object({
    mode: z.enum(['worldpack_default', 'worldpack_renamed', 'global_persona', 'custom']),
    name: z.string().trim().min(1, '主角姓名不能为空').max(60, '主角姓名不能超过 60 个字符').optional(),
    profile: z.string().trim().max(8000, '主角设定不能超过 8000 个字符').optional(),
    avatarAsset: PersonaAvatarAssetInputSchema,
    personaId: z.string().trim().min(1, 'personaId 不能为空').optional(),
  })
  .strict()
  .superRefine((val, ctx) => {
    if ((val.mode === 'worldpack_renamed' || val.mode === 'custom') && !val.name) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['name'],
        message: '该扮演身份模式必须提供非空主角姓名',
      });
    }
    if (val.mode === 'global_persona' && !val.personaId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['personaId'],
        message: '选用全局面具时必须提供 personaId',
      });
    }
  });

const MeterTurnLimitPatchSchema = z.union([nonNegativeNumber, z.literal(''), z.null()]).optional();
const CustomMeterDefPatchSchema = CustomMeterDefSchema.extend({
  maxIncreasePerTurn: MeterTurnLimitPatchSchema,
  maxDecreasePerTurn: MeterTurnLimitPatchSchema,
});

export const WorldPackMetaPatchSchema = WorldPackMetaSchema.partial().extend({
  description: z.string().max(2000).nullable().optional(),
  defaultProtagonistProfile: z.string().max(8000).nullable().optional(),
  meters: z.array(CustomMeterDefPatchSchema).optional(),
  characterMetrics: z.array(CustomMeterDefPatchSchema).optional(),
  factionMetrics: z.array(CustomMeterDefPatchSchema).optional(),
  calendarConfig: CalendarConfigSchema.partial().extend({
    protagonistAppearance: z.object({
      minAge: nonNegativeNumber,
      note: z.string(),
    }).nullable().optional(),
    fallbackRuleText: z.string().nullable().optional(),
    childTracker: z.union([
      z.object({ characterName: z.string().min(1), label: z.string().min(1) }),
      z.literal(''),
    ]).nullable().optional(),
  }).optional(),
  narrativeGuidance: WorldPackMetaSchema.shape.narrativeGuidance.partial().extend({
    chroniclerExtraRules: z.string().nullable().optional(),
    oocPlaceholder: z.string().nullable().optional(),
    actionPlaceholder: z.string().nullable().optional(),
    manualInstructionPlaceholder: z.string().nullable().optional(),
    systemNoteLabel: z.string().nullable().optional(),
  }).optional(),
  uiConfig: WorldPackUiConfigSchema.partial().extend({
    coverAsset: z.string().nullable().optional(),
    ambientAsset: z.string().nullable().optional(),
  }).nullable().optional(),
  storyDirectives: z.array(StoryDirectiveSchema.extend({
    scenarioIds: ScenarioIdsInputSchema,
  })).optional(),
});

export const WorldPackEntityInputSchema = WorldPackEntitySchema.omit({ id: true }).partial().extend({
  id: z.string().trim().min(1).optional(),
  comment: z.string().trim().min(1, '词条标题 comment 不能为空'),
  scenarioIds: ScenarioIdsInputSchema,
});

export const WorldPackEntityPatchSchema = WorldPackEntitySchema.omit({ id: true }).partial().extend({
  scenarioIds: ScenarioIdsInputSchema,
});

export const WorldPackRelationInputSchema = WorldPackRelationSchema.omit({ id: true }).partial().extend({
  id: z.string().trim().min(1).optional(),
  fromName: z.string().trim().min(1),
  toName: z.string().trim().min(1),
  scenarioIds: ScenarioIdsInputSchema,
});
