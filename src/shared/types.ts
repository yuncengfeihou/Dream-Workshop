import { z } from 'zod';
import type { ActionPluginStateOp, ExtensionSource, ProjectedPluginState } from './plugin-types.js';

// ==================== Life Status & Entities ====================

export const LifeStatusSchema = z.enum(['未登场', '活跃', '外放退场', '已故']);
export type LifeStatus = z.infer<typeof LifeStatusSchema>;

export const EntityCategorySchema = z.enum([
  'character',
  'institution',
  'event',
  'secret',
  'scene_geo',
  'rule',
  'culture',
  'item',
]);
export type EntityCategory = z.infer<typeof EntityCategorySchema>;

export const WorldEntityKindSchema = z.enum(['place', 'faction', 'item', 'rule']);
export type WorldEntityKind = z.infer<typeof WorldEntityKindSchema>;

export const WorldEntityStatusSchema = z.enum([
  'active',
  'destroyed',
  'consumed',
  'lost',
  'sealed',
  'archived',
]);
export type WorldEntityStatus = z.infer<typeof WorldEntityStatusSchema>;

export interface WorldEntityLiveState {
  /** 复合主键：`${kind}:${canonicalName}`，避免同名据点与势力互相覆盖 */
  key: string;
  name: string;
  kind: WorldEntityKind;
  status: WorldEntityStatus;
  region?: string;
  owner?: string;
  count?: number;
  tag?: string;
  summary: string;
  detail?: string;
  metrics?: Record<string, number>;
  createdTurnId: string;
  updatedTurnId: string;
}

export interface WorldPackCapabilities {
  /** 是否启用小说改编专属参考剧情轨（canonArcHints、scriptState、historyDeviations、isPlotLedger） */
  referenceTimeline?: boolean;
  /** 是否启用通用多幕阶段推进（phase / phaseNames / sceneChoicesByPhase / minPhase-maxPhase） */
  storyPhases?: boolean;
  /** 是否启用长跨度纪年算岁与家族名分（ageBenchmarks、子嗣追踪、title/children 渲染与引导） */
  calendarAging?: boolean;
  /** 是否启用多区 / 多副本空间隔离（false 强制关闭多区；true 时无 regions 数组亦可通过动态 place.region 或 CLOCK_ADVANCED.region 启用） */
  regions?: boolean;
  /** 是否启用统一动态世界实体层，以及开放给场记和目录的具体子类 */
  worldEntities?: {
    enabled: boolean;
    kinds: WorldEntityKind[];
  };
  /** 是否启用数值指标（含主角、逐角色、逐势力可选指标） */
  entityMetrics?: {
    protagonist?: boolean;
    character?: boolean;
    faction?: boolean;
  };
  /** 是否启用声明式条件指令与可选多结局/规则演出（StoryDirective） */
  directives?: boolean;
}

export interface CanonArcHint {
  minPhase: number;
  note: string;
}

export type ActivationPolicy = 'always' | 'auto' | 'semantic';
export type DirectoryVisibility = 'auto' | 'hidden' | 'always';
export type RouterProviderKind = 'jev' | 'llm_fast' | 'local_graph_fts';

export interface EntityTriggerBucketMatch {
  bucketKey: string;
  entryKey?: string;
  includes: string;
}

export type MetricCompareOp = 'gte' | 'gt' | 'lte' | 'lt' | 'eq' | 'neq';

export interface MetricConditionCheck {
  scope: 'protagonist' | 'character' | 'faction' | 'module';
  /** character/faction 为实体规范名；module 为 moduleId */
  target?: string;
  key: string;
  op: MetricCompareOp;
  value: number;
}

export interface ModuleKvConditionCheck {
  moduleId: string;
  key: string;
  includes?: string;
  equals?: string;
  negate?: boolean;
}

export interface ModuleListConditionCheck {
  moduleId: string;
  itemName: string;
  minCount?: number;
  absent?: boolean;
}

export interface CharacterConditionCheck {
  name: string;
  status: LifeStatus;
  negate?: boolean;
}

export interface WorldEntityConditionCheck {
  name: string;
  kind?: WorldEntityKind;
  status?: WorldEntityStatus;
  owner?: string;
  ownerRole?: 'protagonist';
  minCount?: number;
  absent?: boolean;
}

/**
 * 纯声明式条件核 ConditionSpec（深度严格限 1 层 anyOf，零脚本执行）
 */
export interface ConditionSpec {
  minElapsedDays?: number;
  maxElapsedDays?: number;
  minPhase?: number;
  maxPhase?: number;
  requiredRegions?: string[];
  excludedRegions?: string[];
  requiredBucketMatches?: EntityTriggerBucketMatch[];
  excludedBucketMatches?: EntityTriggerBucketMatch[];
  metricChecks?: MetricConditionCheck[];
  moduleKvChecks?: ModuleKvConditionCheck[];
  moduleListChecks?: ModuleListConditionCheck[];
  characterChecks?: CharacterConditionCheck[];
  worldEntityChecks?: WorldEntityConditionCheck[];
  requiredDirectivesFired?: string[];
  excludedDirectivesFired?: string[];
  /** 可选 OR 分支（深度严格限 1 层，禁止嵌套 anyOf） */
  anyOf?: Array<Omit<ConditionSpec, 'anyOf'>>;
}

export type EntityTriggers = ConditionSpec;

export interface WorldPackEntity {
  id: string;
  comment: string;
  category: EntityCategory;
  entityScope: 'single' | 'group';
  minPhase: number;
  maxPhase: number | null;
  mvuNames: string[];
  aliases: string[];
  keywords: string[]; // 降级为仅供 FTS5 降级检索与别名补充使用
  card: string;
  content: string; // 纯静态底卡（静动剥离，不含后期剧透死讯）
  canonArcHints?: CanonArcHint[]; // 静动剥离：仅在达到 minPhase 且实时未改写/未亡时作为旧剧本参考轨
  constant: boolean; // 兼容旧版，v3 与 activationPolicy === 'always' 保持同步
  activationPolicy?: ActivationPolicy; // v3：always（L0永驻）| auto（0ms图谱/条件自动）| semantic（语义分级）
  directoryVisibility?: DirectoryVisibility; // v3：auto（按域显隐）| hidden（秘密/未解锁隐藏）| always（跨区常显）
  shortHook?: string; // v3：15–25 字单行钩子，供 L2 分域活体目录展示
  region?: string; // v3：所属大区（空或 '通用' 表示全区通用）
  attachedLocations?: string[]; // v3：驻地挂载锚点（命中当前地点时 0ms 自动激活）
  triggers?: EntityTriggers; // v3：4 项平铺 AND 触发/解锁条件
  priority: number;
  physiologyAnchor?: string;
}

export interface WorldPackRelation {
  id: string;
  fromName: string;
  toName: string;
  relationType: string;
  description: string;
  minPhase: number;
  autoPull?: boolean; // v3：1-hop 强绑定，一端在场/高分激活时 0ms 自动拉起另一端
}

export interface WorldRegionDef {
  id: string;
  name: string;
  aliases?: string[];
  description?: string;
}

export interface OpeningCharacterOverride {
  status?: LifeStatus;
  role?: string;
  attitude?: string;
  delta?: string;
  location?: string;
  region?: string;
  metrics?: Record<string, number>;
}

export interface OpeningProtagonistOverride {
  baseAge?: number;
  age?: number;
  rankTitle?: string;
  health?: string;
  currentFocus?: string;
  meters?: Record<string, number>;
}

export interface OpeningInitialStateOverrides {
  eraDate?: string;
  phase?: number;
  protagonist?: OpeningProtagonistOverride;
  characters?: Record<string, OpeningCharacterOverride>;
}

export interface WorldPackOpening {
  id: string;
  title: string;
  description: string;
  content: string;
  initialLocation?: string;
  initialWeather?: string;
  initialStateOverrides?: OpeningInitialStateOverrides;
}

// ==================== Player Persona & Protagonist Mode ====================

/** 作品主角模式：fixed = 固定主角（不允许选面具/改名）；customizable = 开放自定 */
export type WorldPackProtagonistMode = 'fixed' | 'customizable';

/** 全局玩家面具（仅定义“我是谁”：姓名 / 人设 / 可选头像，不携带任何数值或世界状态） */
export interface PlayerPersona {
  id: string;
  name: string;
  profile: string;
  avatarAsset?: string;
  createdAt: number;
  updatedAt: number;
}

/** 存档冻结身份来源：作品默认 / 基于作品默认改名 / 引用全局面具 / 临时自定义 */
export type SavePersonaSource = 'worldpack_default' | 'worldpack_renamed' | 'global_persona' | 'custom';

/** 建档时冻结写入 save_meta.persona_json 的身份快照（游玩期不可变） */
export interface SavePersonaSnapshot {
  source: SavePersonaSource;
  name: string;
  profile: string;
  avatarAsset?: string;
  personaId?: string;
  initialBaseAge?: number;
}

/** POST /api/saves 可选身份入参（省略时默认 worldpack_default） */
export interface CreateSavePersonaInput {
  mode: SavePersonaSource;
  name?: string;
  profile?: string;
  avatarAsset?: string | null;
  personaId?: string;
}

export interface GuardrailRule {
  key: string;
  label: string;
  severity: 'error' | 'warn';
  instructions: string;
}

// ==================== Declarative WorldPack Configs (100% Generic) ====================

export interface AgeBenchmarkConfig {
  name: string;
  label?: string;
  baseAge: number;
  baseAgeHigh?: number;
}

export interface GenerationMilestoneConfig {
  minElapsedYears: number;
  prompt: string; // 支持 {elapsed} 占位符
}

export interface CalendarConfig {
  daysPerYear: number;
  protagonistAppearance?: {
    minAge: number;
    note: string;
  };
  benchmarks: AgeBenchmarkConfig[];
  fallbackRuleText?: string; // 支持 {elapsed} 占位符
  generationMilestones: GenerationMilestoneConfig[];
  childTracker?: {
    characterName: string;
    label: string;
  };
}

export interface CustomMeterDef {
  key: string;
  label: string;
  unit?: string;
  min?: number;
  max?: number;
  defaultValue?: number;
  color?: 'gold' | 'jade' | 'crimson' | 'neutral';
  allowChroniclerDecrease?: boolean; // false = 仅显式技能或确定性规则可扣减，防 AI 擅自扣分
  maxIncreasePerTurn?: number;
  maxDecreasePerTurn?: number;
  showInPrompt?: boolean; // 默认 true
  description?: string;
}

export interface CustomBucketDef {
  key: string;
  label: string;
  section?: 'overview' | 'worldtick';
  emptyHint?: string;
  isPlotLedger?: boolean; // 标记为分水岭/重大事件账本，用于已完结事件抬阈
}

export type CustomModuleSchemaKind = 'kv_map' | 'metric_map' | 'item_list';

export interface CustomModuleFieldDef {
  key: string;
  label: string;
  min?: number;
  max?: number;
  defaultValue?: number | string;
  /** 场记写入权限：'full'（默认）| 'increase_only'（仅 metric_map 允许，禁向下扣减）| 'readonly'（仅 system_rule/user_edit 可改） */
  chroniclerWrite?: 'full' | 'increase_only' | 'readonly';
  description?: string;
}

export interface CustomModuleDef {
  id: string;
  label: string;
  schema: CustomModuleSchemaKind;
  /** 可选白名单字段；填写后严格约束模块键名与数值范围，不填则允许场记自由增删扁平键 */
  fields?: CustomModuleFieldDef[];
  /** 仅注入 Pass 3 场记 user 消息的系统规则（指导何时发 MODULE_UPDATED），绝不注入主笔作为写标签指令 */
  chroniclerRule: string;
  /** 可选注入 Pass 2 主笔 L2 热区的叙事引导（仅描述“该状态如何影响人物行为与画面演出”，禁入 L0） */
  writerRule?: string;
  /** 作用域条件：满足时才进入 Pass 2/3 上下文，不满足时 0 字休眠 */
  activeWhen?: ConditionSpec;
  showInPrompt?: boolean; // 默认 true
  showInSidebar?: boolean; // 默认 true
  maxEntries?: number; // item_list / 自由 kv_map 保护上限，默认 40
}

export type CustomModuleLiveState =
  | { kind: 'kv_map'; entries: Record<string, string> }
  | { kind: 'metric_map'; values: Record<string, number> }
  | { kind: 'item_list'; items: Array<{ name: string; detail: string; tag?: string; count?: number }> };

export type StoryDirectiveKind = 'scheduled_event' | 'stage_shift' | 'condition_rule' | 'ending' | 'custom';
export type StoryDirectiveLifecycle = 'once' | 'persistent' | 'until_resolved';

export type StateEffect =
  | {
      kind: 'meter';
      scope: 'protagonist' | 'character' | 'faction';
      target?: string;
      meterKey: string;
      op: 'delta' | 'set';
      value: number;
      reason?: string;
    }
  | {
      kind: 'module';
      moduleId: string;
      op: 'set' | 'delta' | 'upsert' | 'remove';
      key: string;
      value?: string | number;
      delta?: number;
      detail?: string;
      tag?: string;
      count?: number;
      countDelta?: number;
    }
  | {
      kind: 'phase';
      phase: number;
      scriptState?: string;
    }
  | {
      kind: 'world_entity';
      entityKind: WorldEntityKind;
      name: string;
      status?: WorldEntityStatus;
      region?: string;
      owner?: string;
      count?: number;
      countDelta?: number;
      consumeOnZero?: boolean;
      tag?: string;
      summary?: string;
      detail?: string;
    }
  | {
      kind: 'bucket';
      bucketKey: string;
      entryKey: string;
      value: string;
    };

export interface StoryDirective {
  id: string;
  title: string;
  kind: StoryDirectiveKind;
  lifecycle: StoryDirectiveLifecycle;
  priority?: number;
  /** 可选互斥组（仅限 lifecycle === 'once'）：同组仅最高 priority 命中生效，同组任一 once 触发后封锁其余互斥项 */
  exclusiveGroup?: string;
  condition: ConditionSpec;
  instruction: string;
  /** 统一复用 ConditionSpec 进行确定性自动核销 */
  resolvedCondition?: ConditionSpec;
  /** 可选：仅限 lifecycle === 'once' | 'until_resolved'，首次触发时于回合诞生期 layer=0 单点确定性结算（严禁 persistent 挂载） */
  onFireEffects?: StateEffect[];
}

export interface DirectiveStateEntry {
  status: 'fired' | 'resolved';
  turnId: string;
  note?: string;
}

export interface DirectiveEvaluationDetail {
  id: string;
  title: string;
  kind: StoryDirectiveKind;
  lifecycle: StoryDirectiveLifecycle;
  status: 'active' | 'fired_once' | 'resolved' | 'blocked_exclusive' | 'unmet';
  failedChecks?: string[];
  onFireEffectsSummary?: string[];
}

export interface WorldPackSimulateOverrides {
  phase?: number;
  elapsedDays?: number;
  currentRegion?: string;
  metrics?: Record<string, number>;
  modules?: Record<string, CustomModuleLiveState>;
  worldEntities?: Record<string, WorldEntityLiveState>;
  characters?: Record<string, Partial<CharacterLiveState>>;
  directiveStates?: Record<string, DirectiveStateEntry | null>;
}

export interface WorldPackSimulateRequest {
  baseSaveId?: string;
  draftMeta?: Partial<WorldPackMeta>;
  overrides?: WorldPackSimulateOverrides;
}

export interface WorldPackSimulateEntityResult {
  id: string;
  comment: string;
  category: EntityCategory;
  policy: ActivationPolicy;
  status: 'always' | 'demoted_always' | 'auto_active' | 'eligible' | 'blocked_by_gate';
  reason?: string;
  region?: string;
}

export interface WorldPackSimulateResponse {
  source: 'save_live' | 'initial_state';
  baseSaveId: string | null;
  currentRegion: string;
  phase: number;
  phaseName: string;
  elapsedDays: number;
  location: string;
  effectiveState: LiveWorldState;
  entities: {
    alwaysAndAuto: WorldPackSimulateEntityResult[];
    semantic: WorldPackSimulateEntityResult[];
  };
  customModules: Array<{
    id: string;
    label: string;
    schema: CustomModuleSchemaKind;
    active: boolean;
    showInPrompt: boolean;
  }>;
  storyDirectives: DirectiveEvaluationDetail[];
  directoryText: string;
  chars: number;
  estTokens: number;
}

// ==================== Three-Scope Declarative Text Transform Rules (P2.4) ====================

export type TextRuleScope = 'on_store' | 'for_prompt' | 'for_display';

export type TextRuleDisplayComponent =
  | 'scene_banner'
  | 'system_callout'
  | 'info_card'
  | 'chat_bubble'
  | 'letter'
  | 'collapsible'
  | 'sandbox_html';

export interface TextTransformRule {
  id: string;
  name: string;
  enabled: boolean;
  scope: TextRuleScope;
  pattern: string;
  flags?: string;
  /** 用于 on_store / for_prompt 的正则替换模板 */
  replacement?: string;
  /** 用于 for_display 的语义组件或隔离沙盒模板 */
  component?: TextRuleDisplayComponent;
  componentConfig?: {
    titleTemplate?: string;
    subtitleTemplate?: string;
    bodyTemplate?: string;
    speakerTemplate?: string;
    htmlTemplate?: string;
    markdownFallback?: string;
  };
  order?: number;
  source?: 'global' | 'preset' | 'worldpack';
}

export interface ExplicitSkillDef {
  id: string;
  label: string;
  costMeterKey: string;
  cost: number;
  requiresTarget?: boolean;
  targetPlaceholder?: string;
  triggerRegex?: string;
  proseMatchKeyword?: string;
  writerInstruction: string; // 支持 {cost} {target} 占位符
  forbidInstruction: string;
  cardRenderPattern?: {
    headerPrefix: string;
    title: string;
    line1Prefix?: string;
    line2Prefix?: string;
  };
}

export interface NarrativeGuidanceConfig {
  chroniclerExtraRules?: string;
  oocPlaceholder?: string;
  actionPlaceholder?: string;
  manualInstructionPlaceholder?: string;
  systemNoteLabel?: string;
}

// ==================== Declarative UI Theme & Terminology (P3.3) ====================

export type ThemePresetId =
  | 'modern_neutral'
  | 'classic_ink'
  | 'cyber_terminal';

export type UiColorMode = 'dark' | 'light';
export type UiFontPreset = 'editorial_sans' | 'classic_serif' | 'mono_terminal';

export interface UiTerminology {
  appName?: string;
  turnUnit?: string;
  prologueLabel?: string;
  submitAction?: string;
  saveUnit?: string;
  newSaveAction?: string;
  exportAction?: string;
  playLabel?: string;
  libraryLabel?: string;
  worldLabel?: string;
  presetLabel?: string;
  memoryLabel?: string;
  inspectorLabel?: string;
  actionPromptPrefix?: string;
  streamingLabel?: string;
  sandboxTitle?: string;
  overviewTab?: string;
  charactersTab?: string;
  memoryTab?: string;
  canonTab?: string;
}

export interface UiPaletteOverrides {
  bgApp?: string;
  bgPage?: string;
  bgPanel?: string;
  bgElevated?: string;
  accentPrimary?: string;
  accentSecondary?: string;
  accentDanger?: string;
  textMain?: string;
  textMuted?: string;
}

export type SidebarHiddenSection = 'overview' | 'characters' | 'memory' | 'canon';

export interface WorldPackUiConfig {
  themePreset?: ThemePresetId;
  defaultColorMode?: UiColorMode;
  fontPreset?: UiFontPreset;
  paletteOverrides?: UiPaletteOverrides;
  terminology?: UiTerminology;
  sidebarLayout?: {
    hiddenSections?: SidebarHiddenSection[];
  };
  /** 作品封面资产 id（scope/file） */
  coverAsset?: string;
  /** 本作品默认阅读背景资产 id */
  ambientAsset?: string;
  /** 按大区绑定的阅读背景资产 id */
  regionAssets?: Record<string, string>;
}

// ==================== Sandboxed GUI Widget Extensions & DreamForgeUI SDK (P4.1) ====================

export type UiExtensionSlot = 'sidebar_tab' | 'inline_widget' | 'action_popover';

export interface WorldPackUiExtension {
  id: string;
  slot: UiExtensionSlot;
  title: string;
  /** 仅 slot === 'inline_widget' 时生效：匹配正文中的自定义标签名，例如 intel_phone -> <intel_phone ...>...</intel_phone> */
  matchTag?: string;
  /** 默认 true；创作者/玩家可按需启停 */
  enabled?: boolean;
  /** 可选简介，供世界百科工坊展示 */
  description?: string;
  /** 可选最小高度（px），默认 sidebar_tab=420 / inline_widget=160 / action_popover=220 */
  minHeight?: number;
  /** 完整可运行的 HTML/CSS/JS 微件包，在 sandbox="allow-scripts" 强隔离 iframe 中运行 */
  htmlBundle: string;
}

export interface DreamForgeWidgetInlineContext {
  tag: string;
  attributes: Record<string, string>;
  innerText: string;
  turnId?: string;
}

export interface ActionExtensionContextItem {
  /** 由宿主按微件真实 extension.id 自动注入，防伪造；应用插件场景固定为真实 pluginId */
  extensionId: string;
  title?: string;
  /** 统一注入 Pass 1 深谋导演与 Pass 2 L2 热区（单条 ≤ 2000 字，全回合计 ≤ 6000 字） */
  content: string;
  /** 来源：缺省默认 worldpack_widget；application_plugin 为本地应用插件贡献 */
  source?: ExtensionSource;
}

export interface ActionExtensionBadge {
  extensionId: string;
  /** 展示在 TurnCard 顶部的只读单行摘要（≤ 120 字，最多 6 条；不混入 proseText 与导出） */
  text: string;
  tone?: 'neutral' | 'success' | 'warn' | 'danger';
  spoiler?: boolean;
  /** 来源：缺省默认 worldpack_widget；application_plugin 为本地应用插件贡献 */
  source?: ExtensionSource;
}

export interface DreamForgeStageTurnPayloadPatch {
  extensionContext?: string | { title?: string; content: string } | null;
  extensionBadge?:
    | string
    | { text: string; tone?: 'neutral' | 'success' | 'warn' | 'danger'; spoiler?: boolean }
    | null;
  stagedStateEvents?: DomainEventPayload[] | null;
  text?: string;
  overwriteText?: boolean;
}

export interface DreamForgeWidgetSubmitIntent {
  text: string;
  directorMode?: DirectorMode;
  directorNote?: string;
  explicitSkill?: {
    skillId: string;
    targetName?: string;
  };
  extensionContext?: string | { title?: string; content: string };
  extensionBadge?: string | { text: string; tone?: 'neutral' | 'success' | 'warn' | 'danger'; spoiler?: boolean };
  stagedStateEvents?: DomainEventPayload[];
}

export interface DreamForgeWidgetDirectiveStatus {
  id: string;
  title: string;
  kind: StoryDirectiveKind;
  lifecycle: StoryDirectiveLifecycle;
  status: DirectiveEvaluationDetail['status'];
}

export interface DreamForgeTriggerSkillOptions {
  /** 为 true 时直接提交执行该技能；默认 false（在 ActionDock 选中该技能、填入目标与引导文本，由玩家确认发送） */
  submit?: boolean;
  /** 可选行动正文文本；未传时自动生成简洁触发语句 */
  actionText?: string;
  /** 可选导演模式 */
  directorMode?: DirectorMode;
  /** 可选幕后导演纸条 */
  directorNote?: string;
}

export interface DreamForgeWidgetSnapshot {
  version: string;
  saveId: string;
  saveTitle: string;
  headTurnId: string;
  turnIndex: number;
  streaming: boolean;
  aftermathPending: boolean;
  resyncing: boolean;
  activeModuleIds: string[];
  stagedExtensionIds: string[];
  directiveEvaluations: DreamForgeWidgetDirectiveStatus[];
  worldPack: {
    id: string;
    title: string;
    description?: string;
    protagonistName: string;
    protagonistMode: WorldPackProtagonistMode;
    capabilities?: WorldPackCapabilities;
    meters: CustomMeterDef[];
    characterMetrics?: CustomMeterDef[];
    factionMetrics?: CustomMeterDef[];
    buckets: CustomBucketDef[];
    customModules?: CustomModuleDef[];
    explicitSkills: Array<{
      id: string;
      label: string;
      costMeterKey: string;
      cost: number;
      requiresTarget?: boolean;
      targetPlaceholder?: string;
    }>;
    phaseNames: Record<number, string>;
  };
  state: LiveWorldState;
  age: {
    protagonistAge: number;
    elapsedDays: number;
    elapsedYears: number;
    benchmarksText: string;
    childAgeText: string | null;
  };
  latestTurn: {
    id: string;
    turnIndex: number;
    userInput: string;
    prosePreview: string;
    options: TurnOptionsItem[];
  } | null;
  latestEvents: Array<{
    id: string;
    enabled: boolean;
    type: string;
    badge: string;
  }>;
  inlineContext?: DreamForgeWidgetInlineContext;
  theme: {
    presetId: ThemePresetId;
    colorMode: UiColorMode;
    cssVars: Record<string, string>;
  };
}

export interface WorldPackMeta {
  schemaVersion: number;
  id: string;
  title: string;
  description?: string;
  author: string;
  tags?: string[];
  createdAt?: number;
  workKind: 'adaptation' | 'original';
  capabilities?: WorldPackCapabilities;
  defaultPresetId?: string;
  protagonistName: string;
  protagonistMode: WorldPackProtagonistMode;
  defaultProtagonistProfile?: string;
  headerFormatHint: string;
  calendarConfig: CalendarConfig;
  meters: CustomMeterDef[];
  characterMetrics?: CustomMeterDef[];
  factionMetrics?: CustomMeterDef[];
  buckets: CustomBucketDef[];
  customModules?: CustomModuleDef[];
  explicitSkills: ExplicitSkillDef[];
  storyDirectives?: StoryDirective[];
  regions?: WorldRegionDef[]; // 声明式大区清单（单区/无分卷纯原创卡可不填）
  dramaticEntropyPool?: string[]; // P2.2 可选的世界观题材专属随机扰动种子池
  textRules?: TextTransformRule[]; // P2.4 WorldPack 级三作用域文本转换与美化规则
  uiConfig?: WorldPackUiConfig; // P3.3 声明式题材皮肤、术语词典与侧栏布局
  uiExtensions?: WorldPackUiExtension[]; // P4.1 受控沙盒微件槽（sidebar_tab / inline_widget）
  narrativeGuidance: NarrativeGuidanceConfig;
  phaseNames: Record<number, string>;
  sceneChoicesByPhase: Record<string, Record<string, { desc: string; entries: string[] }>>;
  guardrailEnabled?: boolean;
  guardrailRules: GuardrailRule[];
}

// ==================== CSE Character State & Open Loops ====================

export interface CharacterCseLayer {
  core: string; // 核心人格/底层立身原则（稳固）
  adaptive: string; // 长期倾向/习得认知与自身底色（缓慢演进）
  situational: string; // 当下情境/短期情绪与临场算计（随回合波动）
  situationalUpdatedDay?: number; // 最近一次刷新 situational 时的世界 elapsedDays
}

export type CseVisibility = 'private' | 'observable' | 'expressed';

export interface DirectedStance {
  toward: string; // 单向指向对象（严禁自动反向推导）
  stance: string;
  visibility: CseVisibility;
  updatedTurnId: string;
  quote?: string;
}

export interface CseHistoryEntry {
  turnId: string;
  layer: 'core' | 'adaptive' | 'situational' | 'stance';
  toward?: string;
  visibility: CseVisibility;
  before?: string;
  after: string;
  quote?: string;
}

export interface CharacterLiveState {
  status: LifeStatus;
  role: string;
  attitude: string;
  delta: string;
  title?: string;
  children?: string;
  location?: string;
  region?: string;
  metrics?: Record<string, number>;
  tier: 'core' | 'vip' | 'promoted' | 'minor';
  cse: CharacterCseLayer;
  directedStances: Record<string, DirectedStance>;
  cseHistory: CseHistoryEntry[];
}

export const OpenLoopKindSchema = z.enum([
  'promise',
  'appointment',
  'clue',
  'threat',
  'secret_code',
  'task',
]);
export type OpenLoopKind = z.infer<typeof OpenLoopKindSchema>;

export const OpenLoopStatusSchema = z.enum([
  'open',
  'progressed',
  'resolved',
  'broken',
  'abandoned',
]);
export type OpenLoopStatus = z.infer<typeof OpenLoopStatusSchema>;

export const OpenLoopTensionStageSchema = z.enum(['dormant', 'hinted', 'cracking', 'imminent']);
export type OpenLoopTensionStage = z.infer<typeof OpenLoopTensionStageSchema>;

export interface OpenLoopItem {
  loopId: string;
  kind: OpenLoopKind;
  title: string;
  detail: string;
  owner?: string;
  counterparty?: string;
  dueHint?: string;
  triggerAfterDay?: number;
  exactQuote?: string;
  status: OpenLoopStatus;
  tensionStage?: OpenLoopTensionStage;
  resolutionNote?: string;
  createdTurnId: string;
  updatedTurnId: string;
}

export const EpistemicMisconceptionSchema = z.object({
  holder: z.string().min(1),
  belief: z.string().min(1),
  source: z.enum(['hearsay', 'rumor', 'inferred']).optional(),
});
export type EpistemicMisconception = z.infer<typeof EpistemicMisconceptionSchema>;

export interface EpistemicFact {
  factId: string;
  summary: string;
  visibility: 'private' | 'local' | 'public';
  knownBy: string[];
  turnId: string;
  /** 派生内存态：最近一次创建或更新（LRU 尾移）的回合 ID */
  updatedTurnId?: string;
  quote?: string;
  visibleClue?: string;
  misconceptions?: EpistemicMisconception[];
}

// ==================== FloorMemory (Evidence-Backed L1 Card) ====================

export interface FloorMemoryAction {
  actor: string;
  target?: string;
  action: string;
  outcome: string;
}

export interface FloorMemoryQuote {
  speaker: string;
  quote: string;
  context: string;
}

export interface FloorMemoryInfoTransfer {
  from: string;
  to: string;
  content: string;
}

export type FloorMemorySource = 'ai' | 'user' | 'fallback_degraded' | 'user_deleted';

export interface FloorMemoryRecord {
  id: string;
  turnId: string;
  turnIndex: number;
  eraDate: string;
  elapsedDays: number;
  location: string;
  region?: string;
  summary: string;
  arcTag?: string;
  source: FloorMemorySource;
  presentEntities: string[];
  mentionedEntities: string[];
  locations: string[];
  keyActions: FloorMemoryAction[];
  exactQuotes: FloorMemoryQuote[];
  commitments: string[];
  infoTransfers: FloorMemoryInfoTransfer[];
  notableDetails?: string[];
  privateNotes?: string;
  createdAt: number;
}

// ==================== Live World State (Event-Sourced Projection) ====================

export interface LiveWorldState {
  world: {
    phase: number;
    phaseName: string;
    scriptState: string;
    eraDate: string;
    elapsedDays: number;
    elapsedYears: number;
    location: string;
    region?: string;
    weather: string;
  };
  protagonist: {
    name: string;
    baseAge: number;
    age: number;
    health?: string;
    rankTitle?: string;
    meters: Record<string, number>;
    currentFocus: string;
  };
  characters: Record<string, CharacterLiveState>;
  worldEntities?: Record<string, WorldEntityLiveState>;
  buckets: Record<string, Record<string, string>>;
  modules?: Record<string, CustomModuleLiveState>;
  openLoops: OpenLoopItem[];
  tombstones: string[];
  historyDeviations: string[];
  epistemicFacts: EpistemicFact[];
  directiveStates?: Record<string, DirectiveStateEntry>;
  director?: {
    pacing?: DirectorPacingState;
    pendingCue?: DirectorPendingCue;
    arcCompass?: StoryArcCompass;
  };
}

// ==================== Domain Events (Immutable Event Sourcing) ====================

export const StorySparkSchema = z.object({
  id: z.string().min(1),
  source: z.enum(['context_director', 'manual_ai', 'widget', 'worldpack_pool']),
  title: z.string().min(1),
  triggerSource: z.enum(['open_loop', 'npc_agenda', 'epistemic', 'world', 'custom']).optional(),
  setup: z.string().min(1),
  occupyTurns: z.number().int().min(1),
  severity: z.enum(['ordinary', 'major']).optional(),
  reincorporates: z.array(z.string()).optional(),
  blind: z.boolean().optional(),
});

export const StoryArcMilestoneSchema = z.object({
  id: z.string().min(1).max(80),
  text: z.string().min(1).max(300),
  done: z.boolean(),
});

export const StoryArcCompassSchema = z.object({
  arcId: z.string().min(1).max(80),
  title: z.string().min(1).max(120),
  goal: z.string().min(1).max(500),
  bottleneck: z.string().min(1).max(500),
  milestones: z.array(StoryArcMilestoneSchema).max(20),
  costs: z.array(z.string().min(1).max(200)).max(12),
});

export const DomainEventSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('STORY_ARC_UPDATED'),
    arcCompass: StoryArcCompassSchema.nullable().optional(),
    completedMilestoneIds: z.array(z.string().min(1).max(80)).max(20).optional(),
  }),
  z.object({
    type: z.literal('DIRECTOR_PACING_STEPPED'),
    pacing: z.object({
      phase: z.enum(['idle', 'occupied', 'breathe']),
      remainingTurns: z.number().int().min(0),
      turnsSinceLastSpark: z.number().int().min(0),
      activeSpark: StorySparkSchema.extend({
        turnsLeft: z.number().int().min(0),
        totalTurns: z.number().int().min(1),
      }).optional(),
      recentHistory: z.array(z.object({
        title: z.string(),
        triggerSource: z.string().optional(),
        turnIndex: z.number().int().optional(),
      })).max(15),
      recentFocusKeys: z.array(z.string()).max(3),
    }),
    pendingCue: z.object({
      sourceTurnId: z.string().min(1),
      pace: z.enum(['zoom_in', 'advance', 'breathe', 'spark']),
      spark: StorySparkSchema.optional(),
      spotlightLoopIds: z.array(z.string()).optional(),
      note: z.string().optional(),
      ageTurns: z.number().int().min(0).optional(),
    }).nullable().optional(),
  }),
  z.object({
    type: z.literal('DIRECTOR_CUE_RECORDED'),
    sourceTurnId: z.string().min(1),
    pace: z.enum(['zoom_in', 'advance', 'breathe', 'spark']),
    spark: StorySparkSchema.optional(),
    spotlightLoopIds: z.array(z.string()).optional(),
    note: z.string().optional(),
  }),
  z.object({
    type: z.literal('CLOCK_ADVANCED'),
    daysDelta: z.number().int().min(0).max(36500).default(0),
    newYearCrossed: z.boolean().default(false),
    eraDate: z.string().optional(),
    location: z.string().optional(),
    region: z.string().optional(),
    weather: z.string().optional(),
    phase: z.number().int().min(1).max(20).optional(),
    scriptState: z.string().optional(),
  }),
  z.object({
    type: z.literal('METER_CHANGED'),
    scope: z.enum(['protagonist', 'character', 'faction']).optional(),
    target: z.string().optional(),
    meterKey: z.string().min(1),
    delta: z.number().min(-10000).max(10000).default(0),
    setValue: z.number().optional(),
    reason: z.string().default(''),
    skillId: z.string().min(1).optional(),
    health: z.string().optional(),
    rankTitle: z.string().optional(),
    currentFocus: z.string().optional(),
  }),
  z.object({
    type: z.literal('PROTAGONIST_UPDATED'),
    health: z.string().optional(),
    rankTitle: z.string().optional(),
    currentFocus: z.string().optional(),
  }),
  z.object({
    type: z.literal('ENTITY_UPDATED'),
    name: z.string().min(1),
    tier: z.enum(['core', 'vip', 'promoted', 'minor']).optional(),
    status: LifeStatusSchema.optional(),
    role: z.string().optional(),
    attitude: z.string().optional(),
    delta: z.string().optional(),
    title: z.string().optional(),
    children: z.string().optional(),
    location: z.string().optional(),
    region: z.string().optional(),
    // CSE 三层增量与多对象单向态度更新
    cseCore: z.string().optional(),
    cseAdaptive: z.string().optional(),
    cseSituational: z.string().optional(),
    stances: z
      .array(
        z.object({
          toward: z.string().min(1),
          stance: z.string().min(1),
          visibility: z.enum(['private', 'observable', 'expressed']).optional(),
          quote: z.string().optional(),
        }),
      )
      .optional(),
    cseVisibility: z.enum(['private', 'observable', 'expressed']).optional(),
    cseSummary: z.string().optional(),
    cseQuote: z.string().optional(),
  }),
  z.object({
    type: z.literal('ENTITY_DIED'),
    name: z.string().min(1),
    tombstone: z.string().min(1),
    cause: z.string().optional(),
  }),
  z.object({
    type: z.literal('NPC_CREATED'),
    name: z.string().min(1),
    tier: z.enum(['minor', 'promoted']).default('minor'),
    role: z.string().min(1),
    attitude: z.string().default('审慎观望'),
    delta: z.string().default('初登场'),
    location: z.string().optional(),
    region: z.string().optional(),
    cseCore: z.string().optional(),
    cseAdaptive: z.string().optional(),
    cseSituational: z.string().optional(),
  }),
  z.object({
    type: z.literal('BUCKET_UPDATED'),
    bucketKey: z.string().min(1),
    entryKey: z.string().min(1),
    value: z.string().min(1),
    deviationNote: z.string().optional(),
  }),
  z.object({
    type: z.literal('WORLD_ENTITY_UPSERTED'),
    name: z.string().min(1),
    kind: WorldEntityKindSchema,
    status: WorldEntityStatusSchema.optional(),
    region: z.string().optional(),
    owner: z.string().optional(),
    count: z.number().int().optional(),
    countDelta: z.number().int().min(-10000).max(10000).optional(),
    consumeOnZero: z.boolean().optional(),
    tag: z.string().optional(),
    summary: z.string().optional(),
    detail: z.string().optional(),
  }),
  z.object({
    type: z.literal('MODULE_UPDATED'),
    moduleId: z.string().min(1),
    op: z.enum(['set', 'delta', 'upsert', 'remove']),
    key: z.string().min(1),
    value: z.union([z.string(), z.number()]).optional(),
    delta: z.number().optional(),
    detail: z.string().optional(),
    tag: z.string().optional(),
    count: z.number().int().optional(),
    countDelta: z.number().int().min(-10000).max(10000).optional(),
    reason: z.string().optional(),
  }),
  z.object({
    type: z.literal('DIRECTIVE_STATE_CHANGED'),
    directiveId: z.string().min(1),
    status: z.enum(['fired', 'resolved']),
    note: z.string().optional(),
  }),
  z.object({
    type: z.literal('OPEN_LOOP_UPSERTED'),
    loopId: z.string().min(1),
    kind: OpenLoopKindSchema.default('promise'),
    title: z.string().min(1),
    detail: z.string().min(1),
    owner: z.string().optional(),
    counterparty: z.string().optional(),
    dueHint: z.string().optional(),
    triggerAfterDay: z.number().int().min(0).max(36500).optional(),
    exactQuote: z.string().optional(),
    status: OpenLoopStatusSchema.default('open'),
    tensionStage: OpenLoopTensionStageSchema.optional(),
    resolutionNote: z.string().optional(),
    clearFields: z.array(z.enum(['owner', 'counterparty', 'dueHint', 'resolutionNote', 'triggerAfterDay', 'tensionStage'])).optional(),
  }),
  z.object({
    type: z.literal('FACT_LEARNED'),
    factId: z.string().min(1),
    summary: z.string().min(1),
    visibility: z.enum(['private', 'local', 'public']).default('local'),
    knownBy: z.array(z.string()).default([]),
    replaceKnowers: z.boolean().optional(),
    quote: z.string().optional(),
    visibleClue: z.string().optional(),
    misconceptions: z.array(EpistemicMisconceptionSchema).max(8).optional(),
  }),
]);

export type DomainEventPayload = z.infer<typeof DomainEventSchema>;

export interface StoredDomainEvent {
  id: string;
  turnId: string;
  layer?: 0 | 1 | 2;
  seq: number;
  payload: DomainEventPayload;
  enabled: boolean;
  source: 'system_rule' | 'chronicler' | 'user_edit';
  createdAt: number;
}

// ==================== Action Intent & Multi-Pass Pipeline ====================

export type DirectorMode = 'turbo' | 'deep';

export interface StorySpark {
  id: string;
  source: 'context_director' | 'manual_ai' | 'widget' | 'worldpack_pool';
  title: string;
  triggerSource?: 'open_loop' | 'npc_agenda' | 'epistemic' | 'world' | 'custom';
  setup: string;
  occupyTurns: number;
  severity?: 'ordinary' | 'major';
  reincorporates?: string[];
  blind?: boolean;
}

export interface StoryArcMilestone {
  id: string;
  text: string;
  done: boolean;
}

export interface StoryArcCompass {
  arcId: string;
  title: string;
  goal: string;
  bottleneck: string;
  milestones: StoryArcMilestone[];
  costs: string[];
}

export interface DirectorPacingState {
  phase: 'idle' | 'occupied' | 'breathe';
  remainingTurns: number;
  turnsSinceLastSpark: number;
  activeSpark?: StorySpark & { turnsLeft: number; totalTurns: number };
  recentHistory: Array<{ title: string; triggerSource?: string; turnIndex?: number }>;
  recentFocusKeys: string[];
}

export interface DirectorPendingCue {
  sourceTurnId: string;
  pace: 'zoom_in' | 'advance' | 'breathe' | 'spark';
  spark?: StorySpark;
  spotlightLoopIds?: string[];
  note?: string;
  ageTurns?: number;
}

export interface DirectorPacket {
  cadence: 'novel' | 'dialogue';
  pacing: DirectorPacingState;
  pendingCue?: DirectorPendingCue;
  focusKey?: string;
  guidance: string;
  guardrails: string[];
  activatedSpark: boolean;
}

export interface ActionIntent {
  text: string;
  directorMode?: DirectorMode;
  directorNote?: string;
  pinnedDirectorNote?: string;
  directorIntensity?: 'off' | 'balanced' | 'dramatic';
  suppressSpark?: boolean;
  manualSpark?: StorySpark;
  endActiveSpark?: boolean;
  explicitSkill?: {
    skillId: string;
    targetName?: string;
  };
  extensionContexts?: ActionExtensionContextItem[];
  extensionBadges?: ActionExtensionBadge[];
  stagedStateEvents?: DomainEventPayload[];
  /** 应用插件随回合原子绑定的插件状态操作（写入 plugin_turn_states，不直接修改 LiveWorldState） */
  pluginStateOps?: ActionPluginStateOp[];
}

export interface CanonExcerpt {
  id: string;
  sourceType: 'chapter' | 'wiki';
  title: string;
  chapterNum: number | null;
  phase: number;
  snippet: string;
  score?: number;
}

export interface SkillExecutionDecision {
  allowed: boolean;
  skillId: string | null;
  skillLabel?: string;
  costMeterKey?: string;
  cost: number;
  targetName?: string;
  writerInstruction?: string;
  proseMatchKeyword?: string;
}

export interface DirectorBeatSheet {
  generatedBy: 'turbo_deterministic' | 'deep_director';
  sceneSummary: string;
  presentCharacters: string[];
  beats: Array<{
    act: number;
    goal: string;
    tensionOrTwist: string;
    characterAgendas: string[];
  }>;
  skillDecision: SkillExecutionDecision;
  triggeredOnceDirectiveIds?: string[];
  resolvedDirectiveIds?: string[];
  antiComplianceNotes: string[];
  safetyNails: string[];
  handoffHook: string;
  targetMinChars: number;
  directorPacket?: DirectorPacket;
}

export interface GuardrailAlert {
  key: string;
  label: string;
  score: number;
  severity: 'error' | 'warn';
}

export interface TurnOptionsItem {
  id: string;
  dimension: string;
  label: string;
  actionText: string;
  hint?: string;
}

export type MemoryRerankMode = 'tiered_auto' | 'direct_jev_small_pool' | 'rrf_jev' | 'hybrid_rerank_jev';
export type QueryRewriteMode = 'adaptive' | 'rule_0ms' | 'fast_llm' | 'off';
export type ReasoningEffort = 'low' | 'medium' | 'high' | 'max';
export type ProseDrillMode = 'rich_900' | 'compact_320';

export interface TurnInspectEntityDetail {
  id: string;
  comment: string;
  category: EntityCategory;
  activated: boolean;
  detailLevel?: 'full' | 'summary' | 'always';
  reason: string;
  score: number;
  prevScore?: number;
  threshold?: number;
  cardPreview: string;
}

export interface TurnInspectMemoryDetail {
  memoryId: string;
  turnId: string;
  turnIndex: number;
  eraDate: string;
  location: string;
  summary: string;
  selected: boolean;
  source?: FloorMemoryRecord['source'];
  snippets?: string[];
  injected?: boolean;
  deliveryMode?: 'full_prose' | 'snippet_card' | 'rich_card';
  rrfRank?: number;
  rrfScore?: number;
  proseFtsRank?: number;
  conjunctiveRank?: number;
  graphPprRank?: number;
  escapeHatchHit?: boolean;
  rerankScore?: number;
  jevScore?: number;
  reason: string;
}

export interface TurnInspectPromptSegment {
  layer: 'L0_cold' | 'L0_l2_volumes' | 'L1_window' | 'L2_hot';
  label: string;
  chars: number;
  estimatedTokens: number;
  cacheControl: boolean;
  role: 'system' | 'user' | 'assistant';
  turnIndex?: number;
  content: string;
}

export type CacheSlotStatus = 'hit' | 'break' | 'cascade' | 'appended';
export type CacheZeroReadReason =
  | 'first_turn'
  | 'model_changed'
  | 'prefix_too_short'
  | 'prefix_broken'
  | 'ttl_or_provider'
  | 'provider_no_stats'
  | 'ok';
export type CacheBreakCategory =
  | 'first_turn'
  | 'normal_append'
  | 'l2_hot_only'
  | 'normal_archive_roll'
  | 'l0_cold_mutation'
  | 'l0_volume_mutation'
  | 'l1_window_mutation'
  | 'model_or_protocol_change';

export interface CacheDiffLine {
  type: 'same' | 'add' | 'remove';
  text: string;
  oldLine?: number;
  newLine?: number;
}

/** 首处缓存断层定位（仅异常分类产出；正常续写/归档滚动为 null 或预期事件） */
export interface CacheBreakPoint {
  segmentIndex: number;
  layer: TurnInspectPromptSegment['layer'];
  label: string;
  /** L0_cold 内的首个变化 XML 子段，例如 `<constant_lore>` */
  subSection?: string;
  reason: string;
  breakTokens: number;
  cascadeTokens: number;
}

export interface TurnCacheDiffReport {
  compareStatus: 'ok' | 'no_previous';
  category: CacheBreakCategory;
  previousTurnId?: string;
  previousTurnIndex?: number;
  hitTokens: number;
  breakTokens: number;
  cascadeTokens: number;
  appendedTokens: number;
  totalEstimatedTokens: number;
  /** 基于 promptSegments 估算的缓存前缀命中率（0..1） */
  estimatedHitRate: number;
  /** 供应商 usage 实报命中率（0..1；无统计为 null） */
  reportedHitRate: number | null;
  /** 实报命中率较上一回的变化（百分点） */
  hitRateDeltaPct: number | null;
  zeroReadReason: CacheZeroReadReason | null;
  breakPoint: CacheBreakPoint | null;
  /** 与 current.promptSegments 严格 1:1 映射 */
  segmentStatuses: CacheSlotStatus[];
  diffLines: CacheDiffLine[];
  protocolCacheNote?: string;
}

export interface TurnInspectLayerSummary {
  l0ColdChars: number;
  l0ColdEstTokens: number;
  l0VolumesChars: number;
  l0VolumesEstTokens: number;
  l1WindowTurns: number;
  l1WindowChars: number;
  l1WindowEstTokens: number;
  l2HotChars: number;
  l2HotEstTokens: number;
  totalChars: number;
  totalEstTokens: number;
}

/** 管线运行期步骤报错或降级告警（SSE 实时弹窗 + 后台场记状态轮询共用） */
export interface PipelineNotice {
  id: string;
  level: 'warn' | 'error';
  stage: string;
  title: string;
  detail?: string;
  turnId?: string;
  turnIndex?: number;
  createdAt: number;
}

/** 回合流水线实时步骤（SSE `step` 事件与透视镜「流程」页共用同一结构） */
export type TurnTraceGroup = 'pass0' | 'pass1' | 'pass2';
export type TurnTraceStatus = 'running' | 'done' | 'degraded' | 'skipped' | 'failed';

export interface TurnTraceStep {
  id: string;
  group: TurnTraceGroup;
  label: string;
  status: TurnTraceStatus;
  /** 距回合管线启动的毫秒偏移 */
  startMs: number;
  durationMs?: number;
  summary?: string;
  error?: string;
  /** 可展开的详情行（如：原话 → 改写、召回条目、激活档案） */
  lines?: string[];
}

export interface StateRelevanceDiagnostics {
  strongTermCount: number;
  weakTermCount: number;
  recentArcTagsUsed: string[];
  recalledArcTagsUsed: string[];
  recalledLocationsUsed: string[];
  weakRegionTerms: string[];
  localFactsBoostedByTerms: number;
  localFactsProtectedTail24: number;
  publicFactsBoostedByTerms: number;
  openLoopsMatchedByStrongTerms: number;
  dueOpenLoopsRescued: number;
}

export type TextLlmProtocol = 'anthropic_messages' | 'openai_chat' | 'openai_responses';
export const TEXT_LLM_PROTOCOLS: readonly TextLlmProtocol[] = [
  'anthropic_messages',
  'openai_chat',
  'openai_responses',
];

export interface TurnInspectSnapshot {
  turnId: string;
  turnIndex: number;
  createdAt: number;
  directorMode: DirectorMode;
  presetId?: string;
  presetName?: string;
  writerModel?: string;
  writerProtocol?: TextLlmProtocol;
  routingMode: 'jev' | 'llm_fast' | 'local_graph_fts' | 'fts_fallback';
  routerProvider?: RouterProviderKind;
  currentRegion?: string;
  memoryRerankMode: MemoryRerankMode;
  memoryMethod: string;
  queryRewriteMode: QueryRewriteMode;
  rewrittenQueries?: string[];
  needsLongTermRecall?: boolean;
  presentCharacterHints: string[];
  stateRelevanceDiagnostics?: StateRelevanceDiagnostics;
  directiveEvaluations?: DirectiveEvaluationDetail[];
  timings: {
    pass0Ms: number;
    queryRewriteMs?: number;
    memorySearchMs?: number;
    pass1Ms: number;
    pass2FirstTokenMs: number;
    pass2TotalMs: number;
    pass3Ms?: number;
  };
  tokenUsage: {
    writerInputTokens: number;
    writerCacheReadTokens: number;
    writerCacheCreateTokens: number;
    writerOutputTokens: number;
  };
  layerSummary: TurnInspectLayerSummary;
  activatedEntities: TurnInspectEntityDetail[];
  candidateEntities: TurnInspectEntityDetail[];
  excludedEntityDiagnostics?: ExcludedEntityDiagnostic[];
  recalledMemories: TurnInspectMemoryDetail[];
  candidateMemories: TurnInspectMemoryDetail[];
  activeOpenLoopsCount: number;
  relationsCount: number;
  promptSegments: TurnInspectPromptSegment[];
  /** 应用插件注入 L2 热区的只读贡献快照（state=投影状态，staged=本回暂存上下文） */
  pluginContexts?: Array<{
    pluginId: string;
    title: string;
    content: string;
    source: 'state' | 'staged';
  }>;
  trace?: TurnTraceStep[];
  notices?: PipelineNotice[];
}

export interface ExcludedEntityDiagnostic {
  id: string;
  comment: string;
  category: EntityCategory;
  channel: 'gate_blocked' | 'auto_unmatched' | 'directory_hidden';
  reason: string;
}

export interface TokenUsageSummary {
  directorMode?: DirectorMode;
  pass0JevMs?: number;
  pass1DirectorMs?: number;
  pass2WriterMs?: number;
  pass2FirstTokenMs?: number;
  writerInputTokens?: number;
  writerCacheReadTokens?: number;
  writerCacheCreateTokens?: number;
  writerOutputTokens?: number;
  proseChars?: number;
  activatedLoreCount?: number;
  recalledMemoryCount?: number;
  activeOpenLoopsCount?: number;
  memoryRerankMode?: MemoryRerankMode;
  queryRewriteMode?: QueryRewriteMode;
  queryRewriteMs?: number;
  memorySearchMs?: number;
  totalTurnMs?: number;
  layerSummary?: TurnInspectLayerSummary;
  promptSegmentsCount?: number;
}

export type TurnAftermathStatus = 'pending' | 'complete' | 'failed';

export type AftermathOperation = 'initial' | 'resync';
export type AftermathJobState = 'queued' | 'running' | 'done' | 'degraded' | 'aborted' | 'failed';

/** 后台场记队列状态；与持久化 TurnAftermathStatus 分离，degraded 绝不写回合列。 */
export interface AftermathJobStatus {
  operation: AftermathOperation;
  saveId: string;
  turnId: string;
  turnIndex: number;
  proseVersion: number;
  state: AftermathJobState;
  stage?: string;
  startedAt: number;
  finishedAt?: number;
  error?: string;
  notices?: PipelineNotice[];
}

export interface AftermathTaskResult {
  state: 'done' | 'degraded' | 'aborted' | 'failed';
  error?: unknown;
}

export interface TurnRecord {
  id: string;
  parentId: string | null;
  turnIndex: number;
  proseVersion: number;
  userInput: string;
  actionIntent: ActionIntent | null;
  proseText: string;
  thinkingText?: string;
  thinkingMs?: number;
  directorSheet: DirectorBeatSheet | null;
  options: TurnOptionsItem[];
  guardrailAlerts: GuardrailAlert[];
  activatedLoreIds: string[];
  metrics: TokenUsageSummary;
  aftermathStatus: TurnAftermathStatus;
  createdAt: number;
}

export interface SaveMeta {
  id: string;
  title: string;
  worldPackId: string;
  presetId: string;
  headTurnId: string;
  timelineRevision: number;
  contentRevision: number;
  /** 仅管理回合附件增删改（与 timeline/content 严格正交） */
  attachmentRevision: number;
  openingId: string;
  persona: SavePersonaSnapshot;
  forkedFromSaveId?: string | null;
  forkedFromTitle?: string | null;
  forkedFromTurnIndex?: number | null;
  forkedAt?: number | null;
  createdAt: number;
  updatedAt: number;
}

// ==================== Batch 6A 全文检索 & 6B 档内收藏 ====================

export interface SaveTocEntry {
  turnId: string;
  turnIndex: number;
  userInputPreview: string;
  prosePreview: string;
  summary?: string;
  arcTag?: string;
  eraDate?: string;
  location?: string;
  bookmarked: boolean;
  hasDeath?: boolean;
  aftermathStatus: TurnAftermathStatus;
}

export interface ProseSearchHit {
  turnId: string;
  turnIndex: number;
  matchSource: 'user' | 'prose' | 'both';
  snippet: string;
  highlightRanges: Array<{ start: number; end: number }>;
  userInputPreview: string;
}

export interface ProseSearchResult {
  query: string;
  scope: 'lineage';
  total: number;
  hasMore: boolean;
  hits: ProseSearchHit[];
}

export interface BookmarkRecord {
  id: string;
  turnId: string;
  note?: string;
  tags: string[];
  createdAt: number;
}

export interface BookmarkListEntry extends BookmarkRecord {
  turnIndex: number;
  userInputPreview: string;
  prosePreview: string;
}

// ==================== Batch 6C 外置大脑（纯第三方陪聊搭子 · 单向只读） ====================

export type CopilotMessageRole = 'user' | 'assistant' | 'error';
export type CopilotPersona = 'companion' | 'playful' | 'archivist';

/** 外置大脑对话历史滑窗：最近 16 条有效消息（约 8 轮问答；error 消息不计入） */
export const COPILOT_HISTORY_WINDOW = 16;

export interface CopilotTopicRecord {
  id: string;
  title: string;
  anchorTurnId: string;
  anchorTurnIndex: number;
  createdAt: number;
  updatedAt: number;
}

export interface CopilotUsageSummary {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreateTokens: number;
}

export interface CopilotContextSummary {
  activatedEntities: number;
  recalledMemories: number;
  openLoops: number;
  currentRegion: string;
  routingMode: string;
  memoryMethod: string;
  queryRewriteMode: string;
  pass0Ms: number;
  deepProbeHops?: number;
  deepProbeRecovered?: number;
  deepProbeMs?: number;
  deepProbeDegraded?: boolean;
}

export interface CopilotLayerSummary {
  l0Chars: number;
  l0EstTokens: number;
  volumesChars: number;
  volumesEstTokens: number;
  windowTurns: number;
  windowChars: number;
  windowEstTokens: number;
  evidenceChars: number;
  evidenceEstTokens: number;
  totalChars: number;
  totalEstTokens: number;
}

export interface CopilotMessageMeta {
  persona?: CopilotPersona;
  unlockHiddenLore?: boolean;
  deepPass0?: boolean;
  model?: string;
  latencyMs?: number;
  firstTextMs?: number;
  usage?: CopilotUsageSummary;
  layerSummary?: CopilotLayerSummary;
  context?: CopilotContextSummary;
  error?: string;
}

export interface CopilotMessageRecord {
  id: string;
  topicId: string;
  anchorTurnId: string;
  role: CopilotMessageRole;
  content: string;
  thinkingText?: string;
  thinkingMs?: number;
  meta?: CopilotMessageMeta;
  createdAt: number;
}

// ==================== Multi-Agent Preset Router & PresetDocument v4 ====================

export type PresetSlot = 'system_top' | 'before_history' | 'after_history' | 'post_action' | 'director' | 'options' | 'critic';
/** 仅用于前端展示分区，由 PresetModule.slot 100% 实时派生，严禁持久化在 PresetModule 中 */
export type PresetUiSectionKey = 'systemTop' | 'beforeStatic' | 'afterContext' | 'postAction' | 'backendGuidance';

export interface NarrativeSpec {
  /** 引擎唯一硬逻辑消费字段：单轮正文目标下限与可选上限、叙事形态与高频动作防复读词表 */
  targetMinChars: number;
  targetMaxChars?: number;
  narrativeCadence?: 'novel' | 'dialogue';
  cadencePrompts?: {
    novel?: string;
    dialogue?: string;
  };
  /** 可选显式开关：true 始终向正文主笔注入形态提示词；false 永不注入；缺省按模式与自定义文案自动判断 */
  injectCadencePrompt?: boolean;
  actionRepeatBlacklist?: string[];
}

export interface PresetModule {
  id: string;
  name: string;
  /** 语义分组名（用于在注入位分区内二级折叠组织，如：基础叙事协议 / 主文风与体裁 / 叙事节奏与氛围） */
  group: string;
  kind: 'toggle' | 'radio';
  radioGroup?: string;
  enabled: boolean;
  /** 单一正交槽位：主笔四段位置（system_top / before_history / after_history / post_action），或 director / options / critic 后台专属 */
  slot: PresetSlot;
  /** 仅主笔前/中/后四段模块可勾选；开启后深谋导演共享同一模块 */
  syncToDirector?: boolean;
  order: number;
  content: string;
  sourceIdentifier?: string;
}

export interface PresetDocument {
  schemaVersion: number;
  id: string;
  name: string;
  description: string;
  sourceFormat: 'dreamforge';
  ownerWorldPackId?: string;
  updatedAt: number;
  spec?: NarrativeSpec;
  textRules?: TextTransformRule[];
  modules: PresetModule[];
}

// ==================== SSE Streaming Events ====================

export type TurnSSEEvent =
  | { event: 'step'; data: TurnTraceStep }
  | { event: 'notice'; data: PipelineNotice }
  | {
      event: 'pass0_done';
      data: {
        activatedLore: string[];
        recalledMemories: number;
        activeOpenLoops: number;
        memoryMethod: string;
        presentHints: string[];
        latencyMs: number;
        mode: string;
      };
    }
  | { event: 'pass1_done'; data: { directorSheet: DirectorBeatSheet; latencyMs: number; directorMode: DirectorMode } }
  | {
      event: 'context_ready';
      data: {
        layerSummary: TurnInspectLayerSummary;
        promptSegmentsCount: number;
        timings: {
          pass0Ms: number;
          queryRewriteMs?: number;
          memorySearchMs?: number;
          pass1Ms: number;
        };
        /** Pass 2 发送前即可查看的实时完整快照（含改写、召回、激活档案与组装后 Prompt 分段） */
        snapshot?: TurnInspectSnapshot;
      };
    }
  | {
      event: 'usage_update';
      data: {
        inputTokens: number;
        cacheReadTokens: number;
        cacheCreateTokens: number;
        outputTokens: number;
      };
    }
  | {
      event: 'replace_pending';
      data: {
        targetTurnId: string;
        expectedRevision: number;
      };
    }
  | { event: 'thinking_delta'; data: { text: string } }
  | { event: 'prose_delta'; data: { text: string } }
  | {
      event: 'prose_done';
      data: {
        turn: TurnRecord;
        state: LiveWorldState;
        directiveEvaluations?: DirectiveEvaluationDetail[];
        activeModuleIds?: string[];
        aftermathQueued?: boolean;
        operation?: 'append' | 'replace';
        replacedTurnId?: string;
        removedTurnIds?: string[];
        timelineRevision?: number;
        contentRevision?: number;
        pluginStates?: ProjectedPluginState[];
      };
    }
  | {
      event: 'aftermath_done';
      data: {
        turnId: string;
        events: StoredDomainEvent[];
        options: TurnOptionsItem[];
        guardrailAlerts: GuardrailAlert[];
        state: LiveWorldState;
        floorMemorySummary?: string;
        l2VolumeCreated?: boolean;
        droppedEventsCount?: number;
        notices?: PipelineNotice[];
      };
    }
  | {
      event: 'error';
      data: {
        message: string;
        code?: string;
        currentRevision?: number;
        preservedOldTimeline?: boolean;
        timelineRevision?: number;
      };
    };
