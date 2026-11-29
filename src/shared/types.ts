import { z } from 'zod';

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
]);
export type EntityCategory = z.infer<typeof EntityCategorySchema>;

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

/**
 * 极简 4 项平铺 AND 条件触发器（严禁引入复杂表达式 DSL）
 */
export interface EntityTriggers {
  minElapsedDays?: number;
  minPhase?: number;
  requiredRegions?: string[];
  requiredBucketMatches?: EntityTriggerBucketMatch[];
}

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

export interface WorldPackOpening {
  id: string;
  title: string;
  description: string;
  content: string;
  initialLocation?: string;
  initialWeather?: string;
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
  color?: 'gold' | 'jade' | 'crimson' | 'neutral';
  allowChroniclerDecrease?: boolean; // false = 仅显式技能或确定性规则可扣减，防 AI 擅自扣分
  description?: string;
}

export interface CustomBucketDef {
  key: string;
  label: string;
  section?: 'overview' | 'worldtick';
  emptyHint?: string;
  isPlotLedger?: boolean; // 标记为分水岭/重大事件账本，用于已完结事件抬阈
}

export interface CustomListDef {
  key: string;
  label: string;
  itemLabel?: string; // 如：物品 / 线索 / 装备 / 子嗣
  emptyHint?: string;
}

export interface StateListItem {
  name: string;
  detail: string;
  tag?: string;
  count?: number;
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
  antiComplianceDefault: string;
  safetyNailsDefault: string[];
  optionDimensions: string[];
  scriptStateLabels: string[];
  worldTickGuidance?: string;
  chroniclerExtraRules?: string;
  oocPlaceholder?: string;
  actionPlaceholder?: string;
  manualInstructionPlaceholder?: string;
  systemNoteLabel?: string;
}

export interface ScheduledWorldEvent {
  id: string;
  title: string;
  summary: string;
  triggerAfterDay: number;
  minPhase?: number;
  region?: string;
}

// ==================== Declarative UI Theme & Terminology (P3.3) ====================

export type ThemePresetId =
  | 'modern_neutral'
  | 'classic_ink'
  | 'cyber_terminal'
  | 'parchment_fantasy';

export type UiColorMode = 'dark' | 'light';
export type UiFontPreset = 'editorial_sans' | 'classic_serif' | 'mono_terminal' | 'fantasy_serif';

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

export interface WorldPackUiConfig {
  themePreset?: ThemePresetId;
  defaultColorMode?: UiColorMode;
  fontPreset?: UiFontPreset;
  paletteOverrides?: UiPaletteOverrides;
  terminology?: UiTerminology;
  sidebarLayout?: {
    showAgeClock?: boolean;
    showMetersInHeader?: boolean;
    defaultDrawerOpen?: boolean;
    hiddenSections?: string[];
  };
  /** 作品封面资产 id（scope/file） */
  coverAsset?: string;
  /** 本作品默认阅读背景资产 id */
  ambientAsset?: string;
  /** 按大区绑定的阅读背景资产 id */
  regionAssets?: Record<string, string>;
}

// ==================== Sandboxed GUI Widget Extensions & DreamForgeUI SDK (P4.1) ====================

export type UiExtensionSlot = 'sidebar_tab' | 'inline_widget';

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
  /** 可选最小高度（px），默认 sidebar_tab=420 / inline_widget=160 */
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
  worldPack: {
    id: string;
    title: string;
    subtitle: string;
    genre: string;
    protagonistName: string;
    companionName?: string;
    meters: CustomMeterDef[];
    buckets: CustomBucketDef[];
    lists: CustomListDef[];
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
  subtitle: string;
  author: string;
  genre: string;
  tags?: string[];
  createdAt?: number;
  workKind: 'adaptation' | 'original';
  protagonistName: string;
  companionName?: string;
  headerFormatHint: string;
  storyFramework: string;
  protagonistProfile: string;
  companionProfile?: string;
  systemRules?: string;
  sandboxRules: string;
  companionArcGuidance?: string;
  calendarConfig: CalendarConfig;
  meters: CustomMeterDef[];
  buckets: CustomBucketDef[];
  lists?: CustomListDef[]; // P2.2 三原子扩展状态之三：轻量对象列表
  explicitSkills: ExplicitSkillDef[];
  scheduledEvents?: ScheduledWorldEvent[];
  regions?: WorldRegionDef[]; // P2.1 声明式大区清单（单区/无分卷纯原创卡可不填）
  dramaticEntropyPool?: string[]; // P2.2 可选的世界观题材专属随机扰动种子池
  textRules?: TextTransformRule[]; // P2.4 WorldPack 级三作用域文本转换与美化规则
  uiConfig?: WorldPackUiConfig; // P3.3 声明式题材皮肤、术语词典与侧栏布局
  uiExtensions?: WorldPackUiExtension[]; // P4.1 受控沙盒微件槽（sidebar_tab / inline_widget）
  narrativeGuidance: NarrativeGuidanceConfig;
  phaseNames: Record<number, string>;
  sceneChoicesByPhase: Record<string, Record<string, { desc: string; entries: string[] }>>;
  guardrailRules: GuardrailRule[];
  styleFingerprint: {
    targetMinChars: number;
    targetMaxChars?: number;
    dialogueMedianChars?: number;
    noColonRatioTarget?: number;
    bannedClichés: string[];
    actionRepeatBlacklist: string[];
  };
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
  resolutionNote?: string;
  createdTurnId: string;
  updatedTurnId: string;
}

export interface EpistemicFact {
  factId: string;
  summary: string;
  visibility: 'private' | 'local' | 'public';
  knownBy: string[];
  turnId: string;
  quote?: string;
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
  buckets: Record<string, Record<string, string>>;
  lists?: Record<string, StateListItem[]>;
  openLoops: OpenLoopItem[];
  tombstones: string[];
  historyDeviations: string[];
  epistemicFacts: EpistemicFact[];
}

// ==================== Domain Events (Immutable Event Sourcing) ====================

export const DomainEventSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('CLOCK_ADVANCED'),
    daysDelta: z.number().int().min(0).max(36500).default(0),
    newYearCrossed: z.boolean().default(false),
    eraDate: z.string().optional(),
    location: z.string().optional(),
    weather: z.string().optional(),
    phase: z.number().int().min(1).max(20).optional(),
    scriptState: z.string().optional(),
  }),
  z.object({
    type: z.literal('METER_CHANGED'),
    meterKey: z.string().min(1),
    delta: z.number().min(-10000).max(10000).default(0),
    setValue: z.number().optional(),
    reason: z.string().default(''),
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
    type: z.literal('LIST_UPDATED'),
    listKey: z.string().min(1),
    op: z.enum(['upsert', 'remove']).default('upsert'),
    name: z.string().min(1),
    detail: z.string().default(''),
    tag: z.string().optional(),
    count: z.number().int().optional(),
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
    resolutionNote: z.string().optional(),
  }),
  z.object({
    type: z.literal('FACT_LEARNED'),
    factId: z.string().min(1),
    summary: z.string().min(1),
    visibility: z.enum(['private', 'local', 'public']).default('local'),
    knownBy: z.array(z.string()).default([]),
    quote: z.string().optional(),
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

export interface ActionIntent {
  text: string;
  directorMode?: DirectorMode | 'fast' | 'direct';
  directorNote?: string;
  explicitSkill?: {
    skillId: string;
    targetName?: string;
  };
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
  freeSystemLines: string[];
  antiComplianceNotes: string[];
  safetyNails: string[];
  handoffHook: string;
  targetMinChars: number;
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
}

export type MemoryRerankMode = 'tiered_auto' | 'direct_jev_small_pool' | 'rrf_jev' | 'hybrid_rerank_jev';
export type QueryRewriteMode = 'adaptive' | 'rule_0ms' | 'fast_llm' | 'off';
export type ReasoningEffort = 'low' | 'medium' | 'high';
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
  deliveryMode?: 'full_prose' | 'snippet_card' | 'rich_card';
  rrfRank?: number;
  rrfScore?: number;
  proseFtsRank?: number;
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

export interface TurnInspectSnapshot {
  turnId: string;
  turnIndex: number;
  createdAt: number;
  directorMode: DirectorMode;
  routingMode: 'jev' | 'llm_fast' | 'local_graph_fts' | 'fts_fallback';
  routerProvider?: RouterProviderKind;
  currentRegion?: string;
  memoryRerankMode: MemoryRerankMode;
  memoryMethod: string;
  queryRewriteMode: QueryRewriteMode;
  rewrittenQueries?: string[];
  needsLongTermRecall?: boolean;
  presentCharacterHints: string[];
  timings: {
    pass0Ms: number;
    queryRewriteMs?: number;
    memorySearchMs?: number;
    pass1Ms: number;
    pass2FirstTokenMs: number;
    pass2TotalMs: number;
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
  recalledMemories: TurnInspectMemoryDetail[];
  candidateMemories: TurnInspectMemoryDetail[];
  activeOpenLoopsCount: number;
  relationsCount: number;
  promptSegments: TurnInspectPromptSegment[];
  trace?: TurnTraceStep[];
  notices?: PipelineNotice[];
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
  openingId: string;
  forkedFromSaveId?: string | null;
  forkedFromTitle?: string | null;
  forkedFromTurnIndex?: number | null;
  forkedAt?: number | null;
  createdAt: number;
  updatedAt: number;
}

// ==================== Batch 6A 全文检索 & 6B 档内收藏 ====================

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
export type CopilotPersona = 'companion' | 'archivist';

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

// ==================== Multi-Agent Preset Router & NarrativeProfile v2 ====================

export type PresetTargetAgent = 'director' | 'writer' | 'options' | 'critic';
export type PresetLayerKey = 'writerCraft' | 'dramaPrinciples' | 'hotEntropy' | 'backendGuidance';
export type NarrativePov = 'first' | 'second' | 'third_limited' | 'third_omniscient';
export type NarrativeFocus = 'protagonist' | 'companion' | 'ensemble' | 'floating';
export type AgencyMode = 'strict_no_godmoding' | 'light_polish' | 'full_novel_flow';

export interface NarrativeSpec {
  pov: NarrativePov;
  focus: NarrativeFocus;
  agencyMode: AgencyMode;
  targetMinChars: number;
  targetMaxChars?: number;
  dialogueMedianChars?: number;
  noColonRatioTarget?: number;
  dialogueRatioHint?: string;
  proseFormatHint?: string;
  pacingHint?: string;
  atmosphereHint?: string;
  sampling?: {
    temperature?: number;
    topP?: number;
  };
}

export interface PresetModule {
  id: string;
  name: string;
  group: string;
  kind: 'toggle' | 'radio';
  radioGroup?: string;
  enabled: boolean;
  targetAgent: PresetTargetAgent;
  cacheTier: 'cold' | 'hot';
  layer?: PresetLayerKey;
  order: number;
  content: string;
  sourceIdentifier?: string;
}

export interface PresetDocument {
  schemaVersion?: number;
  id: string;
  name: string;
  description: string;
  sourceFormat: 'dreamforge' | 'sillytavern_import';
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
        aftermathQueued?: boolean;
        operation?: 'append' | 'replace';
        replacedTurnId?: string;
        removedTurnIds?: string[];
        timelineRevision?: number;
        contentRevision?: number;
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
        preservedOldTimeline?: boolean;
        timelineRevision?: number;
      };
    };
