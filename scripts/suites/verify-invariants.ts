/**
 * DreamForge 上下文生命周期与世界包契约不变量对抗测试套件（零作品硬编码）
 * 覆盖 T1–T105：上下文生命周期、WorldPack 契约、状态记忆、召回升维、缓存诊断、Copilot 三人格与 v0.13–v0.16 交互/缺陷修复契约回归。
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { z } from 'zod';
import { computeAgeReport } from '../../src/shared/calendar.js';
import {
  computeMemoryPartition,
  extractTurnAnchorsFromVolume,
  filterL2VolumesBeforeWindow,
  findUnarchivedGapTurns,
} from '../../src/shared/memory-partition.js';
import {
  computeCompactLineDiff,
  computeTurnCacheDiff,
  parseStoryVolumeEntries,
  parseTopLevelXmlBlocks,
} from '../../src/shared/cache-diff.js';
import {
  applyTextRules,
  createStreamingControlTagFilter,
  DEFAULT_GLOBAL_TEXT_RULES,
  degradeProseToMarkdown,
  mergeTextRules,
  parseDisplayBlocks,
  sanitizeStreamingProse,
  SYSTEM_BUILTIN_CLEANUP_RULES,
  TEXT_RULE_COMPONENT_TEMPLATES,
} from '../../src/shared/text-rules.js';
import { selectActiveOpenLoops } from '../../src/shared/open-loops.js';
import type {
  ActionIntent,
  ConditionSpec,
  CopilotMessageRecord,
  DirectorBeatSheet,
  FloorMemoryRecord,
  LiveWorldState,
  OpenLoopItem,
  PresetDocument,
  SaveMeta,
  StoredDomainEvent,
  StoryArcCompass,
  StorySpark,
  TextTransformRule,
  TurnInspectPromptSegment,
  TurnInspectSnapshot,
  TurnRecord,
  TurnTraceStep,
  WorldPackEntity,
  WorldPackMeta,
  WorldPackOpening,
  WorldPackRelation,
  WorldPackScenario,
  WorldPackUiExtension,
} from '../../src/shared/types.js';
import { compileStateEffectsToEvents, summarizeStateEffects } from '../../src/shared/state-effects.js';
import { lintWorldPack, WORLDPACK_LINT_RULE_COUNT } from '../../src/shared/worldpack-linter.js';
import { ConditionSpecSchema } from '../../src/shared/worldpack-schemas.js';
import { mergeInitialStatePatch } from '../../src/shared/worldpack-initial-state.js';
import { scanProtagonistRenameReferences } from '../../src/shared/protagonist-rename.js';
import { resolveTargetCharBounds, resolveWorldCapabilities } from '../../src/shared/world-capabilities.js';
import { buildWorldPackBundleFromTemplate } from '../../src/shared/worldpack-templates.js';
import { upgradeWorldPackV6ToV7 } from './upgrade-local-assets-v7.js';
import { buildWidgetSnapshot } from '../../src/shared/widget-sdk.js';
import { DomainEventSchema, type StateEffect } from '../../src/shared/types.js';
import {
  ENGINE_SETTINGS_PATH,
  getEngineConfig,
  getGlobalTextRules,
  invalidateEngineConfigCache,
  updateEngineSettings,
  updateGlobalTextRules,
  updateRetrievalConfig,
  UI_STATE_PATH,
  WORLDPACKS_DIR,
} from '../../src/server/config.js';
import { createAppContext } from '../../src/server/index.js';
import { runPluginInvariantTests } from './plugin-invariants-helper.js';
import { runBaselineT1 } from './invariants-baseline-t1.js';
import { RevisionConflictError, SaveStore, type MemoryL2Volume } from '../../src/server/db/save-store.js';
import { WorldPackStore } from '../../src/server/db/worldpack.js';
import { AftermathQueueManager } from '../../src/server/engine/aftermath-queue.js';
import {
  alignInitialStateRename,
  alignInitialStateWithMeta,
  filterWorldPackForScenario,
  isVisibleInScenario,
  resolveEffectiveOpeningPreview,
  resolveScenarioOpeningState,
} from '../../src/server/engine/opening-state.js';
import { mergeCopilotDeepProbeEvidence, runCopilotTurn } from '../../src/server/engine/copilot-chat.js';
import { assembleCopilotPrompt } from '../../src/server/engine/copilot-context.js';
import {
  evaluateActiveCustomModules,
  evaluateConditionSpec,
  evaluateStoryDirectives,
} from '../../src/server/engine/context/condition-evaluator.js';
import { buildSharedContextFrame } from '../../src/server/engine/context/context-frame.js';
import { buildTimeLapseCatchupText } from '../../src/server/engine/context/time-lapse-catchup.js';
import {
  buildStoryArcCompassText,
  renderDirectorBeatsSection,
  resolveEffectiveNarrativeCadence,
  stepDirectorOnTurn,
} from '../../src/server/engine/context/story-director.js';
import {
  evaluateCharacterPresence,
  evaluateEntityAccess,
  resolveCurrentRegion,
} from '../../src/server/engine/context/entity-gate.js';
import {
  reconcileDeepDirectorCast,
  renderConstantLore,
  renderFullEntityCard,
  renderLiveEntitiesSection,
  renderSummaryEntityCard,
  selectTopActivatedEntities,
} from '../../src/server/engine/context/entity-renderer.js';
import {
  buildWorldExtensionContextText,
  formatLayer0SettledReceipt,
  sanitizeInheritedActionIntent,
  summarizeStagedStateEventsDiff,
  validateAndNormalizeActionIntent,
  validateUserStateEventsAgainstMeta,
} from '../../src/server/engine/context/user-state-validation.js';
import { EntityCanonicalizer, WorldEntityCanonicalizer } from '../../src/server/engine/entity-canonicalizer.js';
import { buildTurnBirthEventsSegmented, SaveMutationCoordinator } from '../../src/server/engine/orchestrator.js';
import {
  buildEpistemicMatrix,
  buildLiveScopedDirectory,
  buildOpenLoopsText,
  buildStateRelevanceTerms,
  resolveStickyCurrentRegion,
  runPass0Compiler,
  type CompiledTurnContext,
} from '../../src/server/engine/pass0-compiler.js';
import {
  clampDirectorTargetMinChars,
  normalizeDeepDirectorPresentCharacters,
  normalizeDirectorBeats,
  normalizeStringArray,
  resolveExplicitSkillDecision,
  runPass1Director,
} from '../../src/server/engine/pass1-director.js';
import { assemblePass2WriterPrompt, buildPass2WriterRulesText } from '../../src/server/engine/pass2-writer.js';
import {
  buildChroniclerPromptInputs,
  buildL2SliceDigest,
  extractCriticRuleReference,
  L2_VOLUME_COMPILER_SYSTEM_PROMPT,
  parseManualStateInstruction,
  pass3BundledCueProvider,
  repairProseWithCritic,
  runChroniclerAndOptions,
  runPass3Aftermath,
  sanitizeRawDomainEvent,
} from '../../src/server/engine/pass3-aftermath.js';
import { projectWorldState } from '../../src/server/engine/state-projector.js';
import { SaveLifecycleService } from '../../src/server/engine/save-lifecycle.js';
import { mergeWorldPackMetaPatch } from '../../src/server/db/worldpack.js';
import { collectAdmittedCriticConstantEntities } from '../../src/server/routes/saves-stream.js';
import { WorldPackMetaPatchSchema } from '../../src/shared/worldpack-schemas.js';
import { createDefaultSaveUiState, createDefaultUiState, mergeUiStatePatch } from '../../src/shared/ui-state.js';
import { TurnTrace } from '../../src/server/engine/turn-trace.js';
import {
  buildAliasGroups,
  stripEntitySpans,
  toFtsPhrase,
  type AliasGroupIndex,
} from '../../src/server/engine/recall-primitives.js';
import { applySafeTailDiversity, buildStatisticalPmiGraph, runTwoStepHeteroPpr } from '../../src/server/engine/recall-graph.js';
import {
  buildIndexedTimeline,
  executeEscapeHatchProbes,
  filterQueryableL2Volumes,
  planEscapeHatchProbes,
  runAgenticEscapeHatch,
  scoreL2VolumesForQuery,
  shouldTriggerEscapeHatch,
} from '../../src/server/engine/recall-escape-hatch.js';
import {
  CopilotProbeStepSchema,
  MAX_HOPS,
  executeCopilotProbeTool,
  runCopilotMultiHopProbe,
} from '../../src/server/engine/copilot-deep-probe.js';
import { cosineSimilarity } from '../../src/server/llm/embedding.js';
import { extractJsonFromText } from '../../src/server/llm/anthropic.js';
import {
  buildCopilotSystemRolePrompt,
  COPILOT_CORE_GUARDRAILS,
  COPILOT_PERSONA_IDS,
  DEFAULT_COPILOT_PERSONAS,
} from '../../src/shared/copilot-personas.js';
import {
  DEFAULT_CADENCE_PROMPTS,
  describeCadenceDecision,
  normalizeCadencePrompts,
  resolveEffectiveCadencePrompt,
  shouldInjectCadencePrompt,
} from '../../src/shared/cadence-prompts.js';
import {
  alignInitialStateProtagonist,
} from '../../src/shared/opening-state.js';
import {
  isProtagonistPlaceholder,
  interpolateProtagonistPlaceholders,
  interpolateProtagonistWithAliases,
  renderProtagonistPersonaSection,
} from '../../src/shared/protagonist-placeholders.js';
import { rewriteMemoryQueryWithFastLlm, shouldTriggerAdaptiveRewrite } from '../../src/server/llm/query-rewrite.js';
import {
  formatFloorMemoryForRerank,
  formatRecalledMemoriesWithBudget,
  formatWindowBridgeSummary,
  rerankMemories,
  wrapXmlSection,
} from '../../src/server/llm/retrieval.js';
import { LlmFastRouterProvider, LocalGraphFtsRouterProvider } from '../../src/server/llm/router-provider.js';
import {
  buildDefaultNativePreset,
  DEFAULT_NATIVE_PRESET_ID,
  interpolatePresetText,
  normalizePresetDocument,
  parseImportedNativePreset,
  PresetEngine,
  PresetImportValidationError,
} from '../../src/server/preset/preset-engine.js';
import { resolveUiTheme } from '../../src/shared/themes.js';
import { estimateTokens } from '../../src/shared/tokens.js';
import { reduceActiveSave, type ActiveSaveMergeAction } from '../../src/web/saveStateReducer.js';
import type { SaveDetailPayload } from '../../src/web/api.js';

function createTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'df-inv-test-'));
}

function makeGenericMeta(withRegions = true): WorldPackMeta {
  return {
    schemaVersion: 7,
    protagonistMode: 'customizable',
    id: 'test_inv_wp',
    title: '星环测试世界',
    description: '通用多区奇幻测试世界',
    author: 'InvariantSuite',
    workKind: 'original',
    capabilities: {
      regions: withRegions,
      storyPhases: true,
      calendarAging: true,
      entityMetrics: { protagonist: true },
    },
    protagonistName: '沈砚',
    calendarConfig: {
      daysPerYear: 365,
      benchmarks: [{ name: '陆青', baseAge: 24 }],
      generationMilestones: [],
    },
    meters: [{ key: 'focus', label: '精力', min: 0, max: 100 }],
    buckets: [{ key: 'plot', label: '主线账本', isPlotLedger: true }],
    regions: withRegions
      ? [
          { id: 'r_north', name: '北境', aliases: ['北境', '雪原驿'] },
          { id: 'r_capital', name: '王都', aliases: ['王都', '金钟巷'] },
        ]
      : [],
    explicitSkills: [],
    narrativeGuidance: {
    },
    phaseNames: { 1: '第一阶段', 2: '第二阶段' },
    sceneChoicesByPhase: {},
    guardrailRules: [],
  };
}

function makeGenericState(location = '北境·雪原驿'): LiveWorldState {
  return {
    world: {
      phase: 1,
      phaseName: '第一阶段',
      scriptState: '探索',
      eraDate: '新历元年一月初一',
      elapsedDays: 0,
      elapsedYears: 0,
      location,
      weather: '晴',
    },
    protagonist: {
      name: '沈砚',
      baseAge: 22,
      age: 22,
      meters: { focus: 80 },
      currentFocus: '追查案卷线索',
    },
    characters: {
      陆青: {
        tier: 'core',
        role: '同伴协理员',
        attitude: '信任合作',
        delta: '一同赴北境查案',
        status: '活跃',
        location: '北境·雪原驿',
        cse: { core: '冷静机敏', adaptive: '谨慎留有余地', situational: '观察风雪动向' },
        directedStances: {},
        cseHistory: [],
      },
      白羽: {
        tier: 'vip',
        role: '王都档案官',
        attitude: '礼貌疏离',
        delta: '留守王都金钟巷',
        status: '活跃',
        location: '王都·金钟巷',
        cse: { core: '循规守矩', adaptive: '只认文书不认人', situational: '整理旧档' },
        directedStances: {},
        cseHistory: [],
      },
    },
    worldEntities: {},
    tombstones: [],
    buckets: { plot: {} },
    modules: {},
    openLoops: [],
    epistemicFacts: [],
    historyDeviations: [],
    directiveStates: {},
  };
}

/** 供 Copilot 只读提示组装用的最小 CompiledTurnContext 桩（不触发任何外部检索） */
function makeMinimalCompiled(): CompiledTurnContext {
  return {
    ageReport: {
      protagonistAge: 22,
      elapsedYears: 0,
      benchmarksText: '',
      childAgeText: '',
      generationPrompt: '',
      protagonistAppearanceNote: '',
    },
    overusedMotifs: [],
    activatedEntities: [],
    activatedEntityIds: [],
    entityDetailLevels: {},
    presentCharacterHints: ['沈砚'],
    activeRelations: [],
    activeOpenLoops: [],
    dueOpenLoops: [],
    querySurface: '',
    activeDirectives: [],
    triggeredOnceDirectiveIds: [],
    preTurnResolvedDirectiveIds: [],
    directiveEvaluations: [],
    storyDirectivesText: '',
    customModulesText: '',
    activeCustomModuleIds: [],
    recalledMemories: [],
    fullProseByTurnId: new Map(),
    proseSnippetsByTurnId: new Map(),
    memoryMethod: 'none',
    memoryRerankMode: 'tiered_auto',
    queryRewriteMode: 'off',
    routerProvider: 'local_graph_fts',
    currentRegion: '北境',
    epistemicMatrixText: '无',
    liveRosterText: '目录',
    liveEntitiesText: '档案',
    relationsText: '',
    openLoopsText: '',
    routingScores: {},
    routingMode: 'local_graph_fts',
    entityDiagnostics: [],
    memoryDiagnostics: [],
    latencyMs: 0,
  };
}

function makeInspectSegment(
  layer: TurnInspectPromptSegment['layer'],
  label: string,
  content: string,
  options: {
    role?: TurnInspectPromptSegment['role'];
    cacheControl?: boolean;
    turnIndex?: number;
  } = {},
): TurnInspectPromptSegment {
  return {
    layer,
    label,
    chars: content.length,
    estimatedTokens: estimateTokens(content),
    cacheControl: options.cacheControl ?? false,
    role: options.role ?? 'system',
    ...(options.turnIndex !== undefined ? { turnIndex: options.turnIndex } : {}),
    content,
  };
}

function makeInspectSnapshot(params: {
  turnId: string;
  turnIndex: number;
  segments: TurnInspectPromptSegment[];
  inputTokens?: number;
  cacheReadTokens?: number;
  cacheCreateTokens?: number;
  outputTokens?: number;
  writerModel?: string;
  writerProtocol?: TurnInspectSnapshot['writerProtocol'];
}): TurnInspectSnapshot {
  return {
    turnId: params.turnId,
    turnIndex: params.turnIndex,
    createdAt: Date.now(),
    directorMode: 'turbo',
    writerModel: params.writerModel ?? 'writer-test',
    writerProtocol: params.writerProtocol ?? 'anthropic_messages',
    routingMode: 'local_graph_fts',
    memoryRerankMode: 'tiered_auto',
    memoryMethod: 'none',
    queryRewriteMode: 'off',
    presentCharacterHints: [],
    timings: {
      pass0Ms: 0,
      pass1Ms: 0,
      pass2FirstTokenMs: 0,
      pass2TotalMs: 0,
    },
    tokenUsage: {
      writerInputTokens: params.inputTokens ?? 0,
      writerCacheReadTokens: params.cacheReadTokens ?? 0,
      writerCacheCreateTokens: params.cacheCreateTokens ?? 0,
      writerOutputTokens: params.outputTokens ?? 0,
    },
    layerSummary: {
      l0ColdChars: 0,
      l0ColdEstTokens: 0,
      l0VolumesChars: 0,
      l0VolumesEstTokens: 0,
      l1WindowTurns: 0,
      l1WindowChars: 0,
      l1WindowEstTokens: 0,
      l2HotChars: 0,
      l2HotEstTokens: 0,
      totalChars: params.segments.reduce((sum, segment) => sum + segment.chars, 0),
      totalEstTokens: params.segments.reduce((sum, segment) => sum + segment.estimatedTokens, 0),
    },
    activatedEntities: [],
    candidateEntities: [],
    recalledMemories: [],
    candidateMemories: [],
    activeOpenLoopsCount: 0,
    relationsCount: 0,
    promptSegments: params.segments,
  };
}

function seedWorldPack(fp: string, meta: WorldPackMeta, initState: LiveWorldState, entities: WorldPackEntity[], relations: WorldPackRelation[], openings: WorldPackOpening[]): WorldPackStore {
  const wp = new WorldPackStore(fp);
  wp.writeBundle({ meta, scenarios: [{ id: 'scenario_default', title: '默认开局', initialState: initState }], entities, relations, openings });
  return wp;
}

/** v0.7 最小通用微内核原创卡：7 项能力全关、无伴侣、无显式技能、短句篇幅 120–300 */
function makeMinimalKernelMeta(): WorldPackMeta {
  return {
    schemaVersion: 7,
    protagonistMode: 'customizable',
    id: 'test_inv_minimal',
    title: '极简内核测试世界',
    description: '零能力开关原创短句卡',
    author: 'InvariantSuite',
    workKind: 'original',
    capabilities: {},
    protagonistName: '阿禾',
    calendarConfig: { daysPerYear: 365, benchmarks: [], generationMilestones: [] },
    meters: [],
    buckets: [],
    regions: [],
    explicitSkills: [],
    narrativeGuidance: {
    },
    phaseNames: {},
    sceneChoicesByPhase: {},
    guardrailRules: [],
  };
}

function makeMinimalKernelState(location = '山间木屋'): LiveWorldState {
  return {
    world: {
      phase: 1,
      phaseName: '',
      scriptState: '日常',
      eraDate: '暮春·清晨',
      elapsedDays: 0,
      elapsedYears: 0,
      location,
      weather: '薄雾',
    },
    protagonist: {
      name: '阿禾',
      baseAge: 17,
      age: 17,
      meters: {},
      currentFocus: '劈柴做饭',
    },
    characters: {},
    worldEntities: {},
    tombstones: [],
    buckets: {},
    modules: {},
    openLoops: [],
    epistemicFacts: [],
    historyDeviations: [],
    directiveStates: {},
  };
}

/** 构造通用静态实体（默认 character，可覆盖任意字段） */
function makeStaticEntity(overrides: Partial<WorldPackEntity> & Pick<WorldPackEntity, 'id' | 'comment' | 'category'>): WorldPackEntity {
  return {
    entityScope: 'single',
    minPhase: 1,
    maxPhase: null,
    mvuNames: [],
    aliases: [],
    keywords: [],
    card: '摘要',
    content: '详卡正文',
    canonArcHints: [],
    activationPolicy: 'semantic',
    directoryVisibility: 'auto',
    region: '通用',
    attachedLocations: [],
    priority: 100,
    ...overrides,
  };
}

/** 把装配结果里的全部 system/user 文本拉平为一个字符串，便于 0 字污染断言 */
function flattenPromptText(parts: Array<{ systemBlocks: Array<{ text: string }>; messages: Array<{ role: string; content: unknown }> }>): string {
  const chunks: string[] = [];
  for (const p of parts) {
    for (const b of p.systemBlocks) chunks.push(b.text);
    for (const m of p.messages) {
      chunks.push(typeof m.content === 'string' ? m.content : JSON.stringify(m.content));
    }
  }
  return chunks.join('\n');
}

/** 构造 StoredDomainEvent 便捷函数（payload 走 Zod 输入类型，缺省字段可省略） */
function makeStoredEvent(
  id: string,
  turnId: string,
  source: StoredDomainEvent['source'],
  payload: z.input<typeof DomainEventSchema>,
  opts: { layer?: 0 | 1 | 2; enabled?: boolean; seq?: number } = {},
): StoredDomainEvent {
  return {
    id,
    turnId,
    layer: opts.layer,
    seq: opts.seq ?? 1,
    payload: payload as StoredDomainEvent['payload'],
    enabled: opts.enabled ?? true,
    source,
    createdAt: 1,
  };
}

function makeTestDirectorSheet(overrides: Partial<DirectorBeatSheet> = {}): DirectorBeatSheet {
  return {
    generatedBy: 'turbo_deterministic',
    sceneSummary: '测试场景',
    presentCharacters: ['沈砚'],
    beats: [{ act: 1, goal: '推进测试局势', tensionOrTwist: '出现现实阻力', characterAgendas: [] }],
    skillDecision: { allowed: false, skillId: null, cost: 0 },
    antiComplianceNotes: [],
    safetyNails: [],
    handoffHook: '在关键抉择前交权',
    targetMinChars: 1200,
    ...overrides,
  };
}

function extractMessageText(messages: unknown): string {
  if (!Array.isArray(messages)) return '';
  return messages.map((message) => {
    if (!message || typeof message !== 'object') return '';
    const content = (message as { content?: unknown }).content;
    if (typeof content === 'string') return content;
    if (!Array.isArray(content)) return '';
    return content.map((block) => {
      if (!block || typeof block !== 'object') return '';
      const typed = block as { type?: unknown; text?: unknown };
      return typed.type === 'text' && typeof typed.text === 'string' ? typed.text : '';
    }).join('');
  }).join('\n');
}

function kvEntriesOf(state: LiveWorldState, moduleId: string): Record<string, string> {
  const m = state.modules?.[moduleId];
  return m && m.kind === 'kv_map' ? m.entries : {};
}

function metricValuesOf(state: LiveWorldState, moduleId: string): Record<string, number> {
  const m = state.modules?.[moduleId];
  return m && m.kind === 'metric_map' ? m.values : {};
}

function moduleItemsOf(state: LiveWorldState, moduleId: string): Array<{ name: string; detail: string }> {
  const m = state.modules?.[moduleId];
  return m && m.kind === 'item_list' ? m.items : [];
}

async function runV016RegressionTests(
  meta: WorldPackMeta,
  initState: LiveWorldState,
  baseEntities: WorldPackEntity[],
): Promise<void> {
    // ==================== T88: v0.16 缺陷修复回归断言（装饰块/模板优先/快路由截断与分层封顶/初始态与投影器清空/伏笔引用清空/角色清空大区/收据序列化） ====================
    {
      const defaultRules88 = mergeTextRules(TEXT_RULE_COMPONENT_TEMPLATES);
      const promptOrnament88 = applyTextRules(
        '<df-ornament type="status">测试</df-ornament>正文',
        defaultRules88,
        'for_prompt',
      );
      assert.equal(promptOrnament88.includes('测试'), false, 'T88: for_prompt 必须彻底剥离带属性 df-ornament 内文本');
      assert.equal(promptOrnament88.includes('df-ornament'), false, 'T88: for_prompt 不得残留带属性 df-ornament 标签');
      assert.ok(promptOrnament88.includes('正文'), 'T88: for_prompt 剥离装饰块不得误删正文');
      const displayOrnament88 = parseDisplayBlocks(
        '<df-ornament type="status">测试</df-ornament>',
        defaultRules88,
      );
      assert.ok(
        displayOrnament88.some((block) => block.type === 'scene_banner' && block.text === '测试'),
        'T88: for_display 必须正确渲染带属性 df-ornament 为 scene_banner',
      );
      const sceneBannerRule88: TextTransformRule = {
        id: 't88_scene_banner_body',
        name: '测试定场横幅',
        enabled: true,
        scope: 'for_display',
        pattern: '<stage>([^<]+)</stage>',
        flags: 'gi',
        component: 'scene_banner',
        componentConfig: { bodyTemplate: '【$1】' },
        order: 5,
      };
      const bannerBlocks88 = parseDisplayBlocks('<stage>雪夜</stage>', [...defaultRules88, sceneBannerRule88]);
      assert.ok(
        bannerBlocks88.some((block) => block.type === 'scene_banner' && block.text === '【雪夜】'),
        'T88: scene_banner 正则含捕获组时必须优先采用 bodyTemplate',
      );

      const meterState88 = makeGenericState('北境·雪原驿');
      meterState88.protagonist.meters = { hp: 80, mp: 40 };
      const meterMerged88 = mergeInitialStatePatch(meterState88, {
        protagonist: { meters: { hp: null } },
      });
      assert.equal(Object.hasOwn(meterMerged88.protagonist.meters, 'hp'), false, 'T88: meters null 必须删除 hp 键');
      assert.equal(meterMerged88.protagonist.meters.mp, 40, 'T88: meters null 删除 hp 时必须保留其余键');

      // 经 EntityCanonicalizer 完整链路验证 owner: "" 不会被抹为 undefined
      const projectionState88 = makeGenericState('北境·雪原驿');
      projectionState88.characters['沈砚'] = {
        status: '活跃',
        role: '同伴',
        attitude: '信任',
        delta: '同行',
        location: '北境·雪原驿',
        region: '北境',
        tier: 'core',
        cse: { core: '', adaptive: '', situational: '' },
        directedStances: {},
        cseHistory: [],
      };
      const multiRegionMeta88: WorldPackMeta = {
        ...meta,
        capabilities: { ...(meta.capabilities || {}), regions: true },
        regions: [
          { id: 'reg_north', name: '北境', aliases: [] },
          { id: 'reg_capital', name: '都城', aliases: [] },
        ],
      };
      const charCanon88 = new EntityCanonicalizer({ entities: baseEntities, state: projectionState88 });
      const weCanon88 = new WorldEntityCanonicalizer({ entities: baseEntities, state: projectionState88 });
      const canonicalizedClearEv88 = weCanon88.canonicalizeEvent(
        charCanon88.canonicalizeEvent({
          type: 'WORLD_ENTITY_UPSERTED',
          kind: 'item',
          name: '测试罗盘',
          count: null,
          owner: '',
          region: '',
          summary: '清空数量物主与大区',
        }),
      );
      assert.equal(
        canonicalizedClearEv88.type === 'WORLD_ENTITY_UPSERTED' && canonicalizedClearEv88.owner,
        '',
        'T88: EntityCanonicalizer.canonicalizeEvent 必须保留 owner:"" 语义而非转换为 undefined',
      );
      const projectionEvents88: StoredDomainEvent[] = [
        makeStoredEvent('t88_ent_1', 't88_t1', 'user_edit', {
          type: 'WORLD_ENTITY_UPSERTED',
          kind: 'item',
          name: '测试罗盘',
          status: 'active',
          region: '北境',
          owner: '沈砚',
          count: 2,
          summary: '初始数量',
        }),
        makeStoredEvent('t88_ent_2', 't88_t2', 'user_edit', canonicalizedClearEv88),
        makeStoredEvent('t88_loop_1', 't88_t1', 'chronicler', {
          type: 'OPEN_LOOP_UPSERTED',
          loopId: 't88_loop',
          kind: 'promise',
          title: '旧约',
          detail: '测试伏笔引用',
          exactQuote: '你欠我一顿酒',
          status: 'open',
        }),
        makeStoredEvent('t88_loop_neg', 't88_t2', 'chronicler', {
          type: 'OPEN_LOOP_UPSERTED',
          loopId: 't88_loop',
          kind: 'promise',
          title: '旧约',
          detail: '测试非人工清空被忽略',
          status: 'open',
          clearFields: ['exactQuote'],
        }),
      ];
      const projectedNeg88 = projectWorldState(projectionState88, projectionEvents88, multiRegionMeta88);
      const loopNeg88 = projectedNeg88.openLoops.find((loop) => loop.loopId === 't88_loop');
      assert.equal(
        loopNeg88?.exactQuote,
        '你欠我一顿酒',
        'T88: 非 user_edit（chronicler）携带 clearFields exactQuote 必须被忽略并保留原话',
      );
      const projectionEventsClear88: StoredDomainEvent[] = [
        ...projectionEvents88,
        makeStoredEvent('t88_loop_2', 't88_t3', 'user_edit', {
          type: 'OPEN_LOOP_UPSERTED',
          loopId: 't88_loop',
          kind: 'promise',
          title: '旧约',
          detail: '测试伏笔引用',
          status: 'open',
          clearFields: ['exactQuote'],
        }),
        // 非人工清空角色 region 不生效；人工清空角色 region 生效且不从 location 反推
        makeStoredEvent('t88_char_neg', 't88_t3', 'chronicler', {
          type: 'ENTITY_UPDATED',
          name: '沈砚',
          location: '北境·雪原驿',
          region: '',
        }),
      ];
      const projectedCharNeg88 = projectWorldState(projectionState88, projectionEventsClear88, multiRegionMeta88);
      assert.equal(
        projectedCharNeg88.characters['沈砚']?.region,
        '北境',
        'T88: chronicler 传 region:"" 不得清空运行态角色 region',
      );
      const projected88 = projectWorldState(
        projectionState88,
        [
          ...projectionEventsClear88,
          makeStoredEvent('t88_char_clear', 't88_t4', 'user_edit', {
            type: 'ENTITY_UPDATED',
            name: '沈砚',
            location: '北境·雪原驿',
            region: '',
          }),
        ],
        multiRegionMeta88,
      );
      const ent88 = Object.values(projected88.worldEntities || {}).find((ent) => ent.name.includes('测试罗盘'));
      assert.ok(ent88, 'T88: 投影后应能定位测试罗盘');
      assert.equal(Object.hasOwn(ent88!, 'count'), false, 'T88: count:null 投影必须删除数量键');
      assert.equal(Object.hasOwn(ent88!, 'owner'), false, 'T88: owner:"" 投影必须删除物主键');
      assert.equal(Object.hasOwn(ent88!, 'region'), false, 'T88: region:"" 投影必须删除大区键');
      assert.equal(
        Object.hasOwn(projected88.characters['沈砚']!, 'region'),
        false,
        'T88: user_edit 传 region:"" 必须清空运行态角色 region 且不得被 location 反推',
      );
      const loop88 = projected88.openLoops.find((loop) => loop.loopId === 't88_loop');
      assert.ok(loop88, 'T88: 投影后应保留伏笔待办');
      assert.equal(loop88!.exactQuote, undefined, 'T88: user_edit clearFields exactQuote 必须清空原话引用');

      // Pass 3 收据与 Pass 2 diff 不得把 count: null 序列化为 ×null 或 → 0
      const receipt88 = formatLayer0SettledReceipt(
        [
          makeStoredEvent('t88_rec', 't88_t2', 'user_edit', {
            type: 'WORLD_ENTITY_UPSERTED',
            kind: 'item',
            name: '测试罗盘',
            count: null,
          }),
        ],
        multiRegionMeta88,
      );
      assert.equal(receipt88.includes('×null'), false, 'T88: Pass 3 layer0 收据不得出现 ×null');
      assert.ok(receipt88.includes('清除数量'), 'T88: Pass 3 layer0 收据应对 count:null 注明清除数量');
      const stateWithCount88 = projectWorldState(
        projectionState88,
        [projectionEvents88[0]],
        multiRegionMeta88,
      );
      const diffLines88 = summarizeStagedStateEventsDiff({
        stateBeforeStage4: stateWithCount88,
        stagedEvents: [canonicalizedClearEv88],
        wpMeta: multiRegionMeta88,
        allEntities: baseEntities,
        charCanonicalizer: charCanon88,
        weCanonicalizer: weCanon88,
      });
      assert.ok(
        diffLines88.some((line) => line.includes('不限') && !line.includes('→ 0')),
        `T88: Pass 2 diff 清空数量应输出「不限」而非「→ 0」，实际：${diffLines88.join(' | ')}`,
      );

      const settingsExisted88 = fs.existsSync(ENGINE_SETTINGS_PATH);
      const previousSettings88 = settingsExisted88 ? fs.readFileSync(ENGINE_SETTINGS_PATH) : null;
      const previousFetch88 = globalThis.fetch;
      let capturedRouterPrompt88 = '';
      try {
        updateEngineSettings(
          {
            models: {
              logic: {
                apiKey: 't88-test-key',
                baseUrl: 'https://logic.invalid/v1/chat/completions',
                model: 't88-router-model',
                protocol: 'openai_chat',
              },
            },
          },
          true,
        );
        globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
          const url = String(input);
          if (url.includes('logic.invalid')) {
            const body = JSON.parse(String(init?.body || '{}')) as {
              messages?: Array<{ content?: unknown }>;
            };
            capturedRouterPrompt88 = JSON.stringify(body.messages || []);
            return new Response(
              JSON.stringify({
                id: 'chatcmpl_t88',
                choices: [{ message: { role: 'assistant', content: JSON.stringify({ scores: {} }) }, finish_reason: 'stop' }],
                usage: { prompt_tokens: 10, completion_tokens: 5 },
              }),
              { status: 200, headers: { 'content-type': 'application/json' } },
            );
          }
          return new Response('{}', { status: 200 });
        }) as typeof fetch;
        // 60 个同区低权重词条 + 1 个跨区超高权重词条（2500）：priority 加分已封顶 [0,10]，不得挤出同区词条
        const routerEntities88: WorldPackEntity[] = Array.from({ length: 60 }, (_, i) => ({
          ...baseEntities[0],
          id: `ent_same_low_${i}`,
          comment: `同区低权词条${i}`,
          category: 'rule',
          mvuNames: [],
          aliases: [],
          keywords: [],
          region: '北境',
          directoryVisibility: 'auto',
          priority: 1,
        }));
        routerEntities88.push({
          ...routerEntities88[0],
          id: 'ent_cross_huge_priority',
          comment: '跨区超高权词条',
          region: '都城',
          priority: 2500,
        });
        const fastRouter88 = new LlmFastRouterProvider();
        const routeRes88 = await fastRouter88.routeEntities({
          querySurface: '日常巡视',
          userInputText: '继续沿路前行',
          sceneMap: {},
          entities: routerEntities88,
          state: { ...initState, world: { ...initState.world, region: '北境' } },
          currentRegion: '北境',
          worldPack: { getMeta: () => multiRegionMeta88 } as unknown as WorldPackStore,
        });
        assert.equal(routeRes88.usedFallback, false, 'T88: llm_fast 路由不得异常降级');
        assert.equal(
          capturedRouterPrompt88.includes('ent_cross_huge_priority'),
          false,
          'T88: priority 加分封顶 [0,10]，跨区超高权词条不得挤出 60 个同区词条',
        );
        // 同层内高 priority 优先保留
        const sameLayerEntities88: WorldPackEntity[] = Array.from({ length: 70 }, (_, i) => ({
          ...routerEntities88[0],
          id: `ent_low_${i}`,
          comment: `低优先级词条${i}`,
          region: '通用',
          priority: 1,
        }));
        sameLayerEntities88.push({
          ...sameLayerEntities88[0],
          id: 'ent_high_priority',
          comment: '高优先级词条',
          priority: 1000,
        });
        capturedRouterPrompt88 = '';
        await fastRouter88.routeEntities({
          querySurface: '日常巡视',
          userInputText: '继续沿路前行',
          sceneMap: {},
          entities: sameLayerEntities88,
          state: initState,
          worldPack: { getMeta: () => meta } as unknown as WorldPackStore,
        });
        assert.ok(capturedRouterPrompt88.includes('ent_high_priority'), 'T88: 同层超 60 候选截断时必须优先保留高 priority 词条');
        assert.equal(capturedRouterPrompt88.includes('ent_low_69'), false, 'T88: 低优先级词条应被 60 候选窗口截断');
      } finally {
        globalThis.fetch = previousFetch88;
        if (previousSettings88) fs.writeFileSync(ENGINE_SETTINGS_PATH, previousSettings88);
        else fs.rmSync(ENGINE_SETTINGS_PATH, { force: true });
        invalidateEngineConfigCache();
      }

      console.log('✅ T88 装饰块剥离/bodyTemplate 优先/快路由封顶与排序/全链路清空与收据序列化回归 PASSED');
    }
}

async function runTests() {
  const tmpDir = createTempDir();
  try {
    console.log('🛡️ 启动 DreamForge v0.17.0 不变量与资产契约对抗测试（T1–T105）...\n');

    const baseEntities: WorldPackEntity[] = [
      {
        id: 'ent_luqing',
        comment: 'L1-【角色】陆青',
        category: 'character',
        entityScope: 'single',
        minPhase: 1,
        maxPhase: null,
        mvuNames: ['陆青'],
        aliases: ['陆协理'],
        keywords: ['陆青', '情报'],
        card: '陆青，北境协理员。',
        content: '陆青详卡正文：擅长盘账与线索交叉核验。',
        canonArcHints: [],
        activationPolicy: 'semantic',
        directoryVisibility: 'auto',
        region: '北境',
        attachedLocations: [],
        priority: 100,
      },
      {
        id: 'ent_baiyu',
        comment: 'L1-【角色】白羽',
        category: 'character',
        entityScope: 'single',
        minPhase: 1,
        maxPhase: null,
        mvuNames: ['白羽'],
        aliases: ['档案官'],
        keywords: ['白羽', '档案'],
        card: '白羽，王都金钟巷档案官。',
        content: '白羽详卡正文：掌管王都密档库钥匙。',
        canonArcHints: [],
        activationPolicy: 'semantic',
        directoryVisibility: 'auto',
        region: '王都',
        attachedLocations: [],
        priority: 95,
      },
      {
        id: 'ent_shadow_star',
        comment: 'L1-【角色】星尘',
        category: 'character',
        entityScope: 'single',
        minPhase: 1,
        maxPhase: null,
        mvuNames: ['星尘'],
        aliases: ['星尘', '密使三号'],
        keywords: ['星尘', '黑市暗桩'],
        card: '星尘，潜伏黑市暗桩的隐秘联络员。',
        content: '星尘详卡正文：仅在黑市暗桩接头的秘密使者。',
        canonArcHints: [],
        activationPolicy: 'semantic',
        directoryVisibility: 'hidden',
        region: '北境',
        attachedLocations: ['黑市暗桩'],
        priority: 90,
      },
      {
        id: 'ent_secret_coup',
        comment: 'L3-【事件】王都钟楼兵变',
        category: 'event',
        entityScope: 'group',
        minPhase: 1,
        maxPhase: null,
        // 故意在非角色事件里填角色名，测试 A5 防提前剧透隔断
        mvuNames: ['陆青'],
        aliases: ['钟楼兵变'],
        keywords: ['钟楼', '兵变'],
        card: '未发生的高潮兵变事件摘要',
        content: '高潮剧透正文：钟楼敲响十三下后伏兵尽出。',
        canonArcHints: [],
        activationPolicy: 'semantic',
        directoryVisibility: 'auto',
        region: '王都',
        attachedLocations: [],
        priority: 80,
      },
    ];
    // Fix shadow entity activationPolicy cleanly
    baseEntities[2].activationPolicy = 'semantic';

    const openStores: Array<{ close: () => void }> = [];
    const meta = makeGenericMeta(true);
    const initState = makeGenericState('北境·雪原驿');
    const wp = seedWorldPack(
      path.join(tmpDir, 'wp.sqlite'),
      meta,
      initState,
      baseEntities,
      [{ id: 'rel_1', fromName: '沈砚', toName: '陆青', relationType: '搭档', description: '同查北境旧案', minPhase: 1, autoPull: true }],
      [{ scenarioId: 'scenario_default', id: 'op_1', title: '雪夜抵驿', description: '序幕', content: '〔新历元年 · 北境·雪原驿 · 雪〕二人抵达驿站。', initialLocation: '北境·雪原驿' }],
    );
    openStores.push(wp);
    const presetEngine = new PresetEngine(path.join(tmpDir, 'presets'));
    presetEngine.ensureDefaultPreset();
    const preset = buildDefaultNativePreset();

    try {
    await runPluginInvariantTests({ tmpDir, meta, initState, preset, presetEngine, compiled: makeMinimalCompiled(), openStores });
    await runBaselineT1({ tmpDir, meta, initState, wp, preset, presetEngine, compiled: makeMinimalCompiled(), openStores });

    // ==================== T2 (A2): 删记忆 suppress 墓碑防复活 & purge 可重抽 ====================
    {
      const s = new SaveStore(path.join(tmpDir, 't2.sqlite'));
      openStores.push(s);
      try {
        const { rootTurn } = s.initNewSave({
          id: 't2', title: 't2', worldPackId: meta.id, presetId: preset.id,
          openingId: 'op_1', openingProse: '序幕', initialState: initState,
        });
        const t1 = s.appendTurn({
          parentId: rootTurn.id, userInput: '翻暗格', actionIntent: null,
          proseText: '第1回原正文：沈砚在暗格中发现了刻有特殊暗纹的旧玉玺印泥。',
          directorSheet: null, activatedLoreIds: [], metrics: {},
        });
        const fm1 = s.upsertFloorMemory({
          turnId: t1.id, turnIndex: 1, eraDate: '新历元年一月', elapsedDays: 1, location: '北境·雪原驿',
          summary: '发现特殊暗纹旧玉玺印泥。', presentEntities: ['沈砚', '陆青'],
          mentionedEntities: [], locations: ['雪原驿'], keyActions: [], exactQuotes: [],
          commitments: [], infoTransfers: [],
        });

        assert.equal(s.deleteFloorMemory(fm1.id, 'suppress'), true);
        assert.equal(s.listAllLineageFloorMemories(t1.id).memories.length, 0, 'T2: suppress 后列表不可见');
        assert.equal(s.getDegradedOrMissingMemoryTurnIds(t1.id).length, 0, 'T2: suppress 后不触发缺失标黄');
        assert.equal(s.countEligibleLineageFloorMemories(t1.id, new Set()), 0, 'T2: count 排除 user_deleted');

        const fmMap = new Map(
          s.getFloorMemoriesByTurnIds([t1.id], { includeDeleted: true }).map((m) => [m.turnId, m]),
        );
        const digest = buildL2SliceDigest([rootTurn, t1], fmMap);
        assert.equal(digest.includes('旧玉玺印泥'), false, 'T2: buildL2SliceDigest 绝不回退 turns.proseText 复活被删剧情');

        // purge 语义：物理清除且允许标红重抽
        const fm2 = s.upsertFloorMemory({
          turnId: t1.id, turnIndex: 1, eraDate: '新历元年一月', elapsedDays: 1, location: '北境·雪原驿',
          summary: '重新提取的记忆。', presentEntities: ['沈砚'],
          mentionedEntities: [], locations: [], keyActions: [], exactQuotes: [],
          commitments: [], infoTransfers: [],
        });
        assert.equal(s.deleteFloorMemory(fm2.id, 'purge'), true);
        assert.deepEqual(s.getDegradedOrMissingMemoryTurnIds(t1.id), [t1.id], 'T2: purge 后允许重新提取');
        console.log('✅ T2 (A2) user_deleted 墓碑防 L2 复活 + 双语义 suppress/purge PASSED');
      } finally {
        s.close();
      }
    }

    // ==================== T3 (A3): 多分支 SQL CTE 前置 FTS 检索（Pass 0 + searchProse） ====================
    {
      const s = new SaveStore(path.join(tmpDir, 't3.sqlite'));
      openStores.push(s);
      try {
        const { rootTurn } = s.initNewSave({
          id: 't3', title: 't3', worldPackId: meta.id, presetId: preset.id,
          openingId: 'op_1', openingProse: '序幕', initialState: initState,
        });
        // 先写入 20 回前缀，第 1 回含核心线索，再往后延伸 200 回含重名噪音（验证前缀目标过滤不被后续 200 回挤出）
        let parent = rootTurn.id;
        let head20 = rootTurn.id;
        for (let i = 1; i <= 20; i += 1) {
          const t = s.appendTurn({
            parentId: parent, userInput: `前缀${i}`, actionIntent: null,
            proseText: i === 1 ? '第1回关键正文：陆青偷偷交来玄铁密档半枚铜钥。' : `前缀第${i}回普通赶路。`,
            directorSheet: null, activatedLoreIds: [], metrics: {},
          });
          parent = t.id;
          if (i === 20) head20 = t.id;
          s.upsertFloorMemory({
            turnId: t.id, turnIndex: i, eraDate: '元年', elapsedDays: i, location: '北境',
            summary: i === 1 ? '陆青交来玄铁密档铜钥。' : `前缀第${i}回赶路。`, presentEntities: ['沈砚'],
            mentionedEntities: [], locations: [], keyActions: [], exactQuotes: [], commitments: [], infoTransfers: [],
          });
        }
        for (let i = 21; i <= 220; i += 1) {
          const t = s.appendTurn({
            parentId: parent, userInput: `后续${i}`, actionIntent: null,
            proseText: `第${i}回后续正文：清点玄铁密档第${i}箱卷宗。`, directorSheet: null, activatedLoreIds: [], metrics: {},
          });
          parent = t.id;
          s.upsertFloorMemory({
            turnId: t.id, turnIndex: i, eraDate: '元年', elapsedDays: i, location: '北境',
            summary: `后续第${i}回玄铁密档记录。`, presentEntities: ['沈砚'],
            mentionedEntities: [], locations: [], keyActions: [], exactQuotes: [], commitments: [], infoTransfers: [],
          });
        }
        const excludeRecent = new Set(s.getLineageTurnIds(head20).slice(-6).map((x) => x.id));
        const p0Hits = s.searchLineageMemoriesBatch({
          targetTurnId: head20,
          excludeRecentTurnIds: excludeRecent,
          queries: [{ queryText: '玄铁密档', ftsPriorityText: '玄铁密档', queryEmbedding: null, limit: 8 }],
          finalLimit: 8,
        });
        assert.equal(
          p0Hits.some((h) => h.record.turnIndex === 1 && h.record.summary.includes('铜钥')),
          true,
          'T3: Pass 0 searchLineageMemoriesBatch 必须召回第 1 回玄铁密档（不被后续 200 回挤出或泄露）',
        );
        const proseSearch = s.searchProse({ q: '玄铁密档', limit: 30, targetTurnId: head20 });
        assert.equal(proseSearch.hits.length, 1, 'T3: searchProse(targetTurnId=20) 严格命中第 1 回 1 条，0 未来泄露');
        assert.equal(proseSearch.hits[0].turnIndex, 1);
        console.log('✅ T3 (A3) SQL CTE 血统前置 FTS 彻底消灭 200 未来噪音挤出与泄露 PASSED');
      } finally {
        s.close();
      }
    }

    // ==================== T4 (A4): Copilot 中止与报错悬空 user 隔离 ====================
    {
      const history: CopilotMessageRecord[] = [
        { id: 'c1', topicId: 'tp', anchorTurnId: 't0', role: 'user', content: '古老已答问题Q0', createdAt: 1 },
        { id: 'c2', topicId: 'tp', anchorTurnId: 't0', role: 'assistant', content: '古老回答A0', createdAt: 2 },
        { id: 'c3', topicId: 'tp', anchorTurnId: 't0', role: 'user', content: '曾报错悬空问题Q_ERR', createdAt: 3 },
        { id: 'c4', topicId: 'tp', anchorTurnId: 't0', role: 'error', content: '', createdAt: 4 },
        { id: 'c5', topicId: 'tp', anchorTurnId: 't0', role: 'user', content: '曾中止悬空问题Q_ABORT', createdAt: 5 },
      ];
      const prompt = assembleCopilotPrompt({
        meta,
        constantEntities: [],
        preset,
        state: initState,
        l2Volumes: [],
        windowTurns: [],
        compiled: {
          ageReport: { protagonistAge: 22, elapsedYears: 0, benchmarksText: '', childAgeText: '', generationPrompt: '', protagonistAppearanceNote: '' },
          overusedMotifs: [],
          activatedEntities: [],
          activatedEntityIds: [],
          entityDetailLevels: {},
          presentCharacterHints: ['沈砚'],
          activeRelations: [],
          activeOpenLoops: [],
          dueOpenLoops: [],
          querySurface: '',
          activeDirectives: [],
          triggeredOnceDirectiveIds: [],
          preTurnResolvedDirectiveIds: [],
          directiveEvaluations: [],
          storyDirectivesText: '',
          customModulesText: '',
          activeCustomModuleIds: [],
          recalledMemories: [],
          fullProseByTurnId: new Map(),
          proseSnippetsByTurnId: new Map(),
          memoryMethod: 'none',
          memoryRerankMode: 'tiered_auto',
          queryRewriteMode: 'off',
          routerProvider: 'local_graph_fts',
          currentRegion: '北境',
          epistemicMatrixText: '无',
          liveRosterText: '目录',
          liveEntitiesText: '档案',
          relationsText: '',
          openLoopsText: '',
          routingScores: {},
          routingMode: 'local_graph_fts',
          entityDiagnostics: [],
          memoryDiagnostics: [],
          latencyMs: 0,
        },
        history,
        question: '当前只看天气',
      });
      assert.equal(prompt.messages.length, 3, 'T4: 历史 Q0/A0 + 当前新问 Q2 = 3 条严格交替消息');
      const lastUserText = String(prompt.messages[2].content);
      assert.equal(lastUserText.includes('Q_ERR'), false, 'T4: 报错悬空提问不得并入新问');
      assert.equal(lastUserText.includes('Q_ABORT'), false, 'T4: 中止悬空提问不得并入新问');
      assert.equal(lastUserText.includes('当前只看天气'), true);
      console.log('✅ T4 (A4) Copilot 中止/报错悬空 user 隔离 PASSED');
    }

    // ==================== T5 (A5): memory_backfeed 不因事件误填 mvuNames 提前剧透 ====================
    {
      const s = new SaveStore(path.join(tmpDir, 't5.sqlite'));
      openStores.push(s);
      try {
        const { rootTurn } = s.initNewSave({
          id: 't5', title: 't5', worldPackId: meta.id, presetId: preset.id,
          openingId: 'op_1', openingProse: '序幕', initialState: initState,
        });
        const turns: TurnRecord[] = [rootTurn];
        for (let i = 1; i <= 8; i += 1) {
          const t = s.appendTurn({
            parentId: turns[turns.length - 1].id, userInput: `行动${i}`, actionIntent: null,
            proseText: `第${i}回：陆青在驿站核对账簿。`, directorSheet: null, activatedLoreIds: [], metrics: {},
          });
          turns.push(t);
          s.upsertFloorMemory({
            turnId: t.id, turnIndex: i, eraDate: '元年', elapsedDays: i, location: '北境·雪原驿',
            summary: `第${i}回陆青核对账簿。`, presentEntities: ['沈砚', '陆青'],
            mentionedEntities: [], locations: ['雪原驿'], keyActions: [], exactQuotes: [], commitments: [], infoTransfers: [],
          });
        }
        const part = computeMemoryPartition(turns, { minWindowTurns: 4, batchSize: 4 });
        const compiled = await runPass0Compiler({
          worldPack: wp,
          meta,
          saveStore: s,
          state: initState,
          lineageTurns: turns,
          actionIntent: { text: '回忆第一回陆青核对账簿时的细节' },
          l1WindowTurnIds: part.windowTurnIds,
          routerProviderOverride: 'local_graph_fts',
          queryRewriteModeOverride: 'off',
          memoryRerankModeOverride: 'rrf_jev',
        });
        assert.equal(
          compiled.activatedEntityIds.includes('ent_secret_coup'),
          false,
          'T5: 回忆仅提人物「陆青」，严禁反哺点亮误填了 mvuNames=["陆青"] 的高潮事件「王都钟楼兵变」',
        );
        console.log('✅ T5 (A5) memory_backfeed 限定 character 防止事件详卡提前剧透 PASSED');
      } finally {
        s.close();
      }
    }

    // ==================== T6 (B1): 滑窗切换全方向全周期 0 缺口不变量 ====================
    {
      const checkSchedule = (label: string, totalTurns: number, switchAtParent: number, fromOpt: { minWindowTurns: number; batchSize: number }, toOpt: { minWindowTurns: number; batchSize: number }) => {
        const turns: TurnRecord[] = Array.from({ length: totalTurns + 1 }, (_, i) => ({
          id: `t_${i}`, parentId: i === 0 ? null : `t_${i - 1}`, turnIndex: i,
          proseVersion: 1, userInput: `u${i}`, actionIntent: null, proseText: `第${i}回正文`,
          directorSheet: null, options: [], guardrailAlerts: [], activatedLoreIds: [], metrics: {}, aftermathStatus: 'complete', createdAt: i,
        }));
        const volumes: Array<{ volumeIndex: number; fromTurnIndex: number; toTurnIndex: number; summaryText: string }> = [];
        for (let genTurn = 1; genTurn <= totalTurns; genTurn += 1) {
          const parentCount = genTurn - 1;
          const opt = parentCount >= switchAtParent ? toOpt : fromOpt;
          const parentLineage = turns.slice(0, genTurn);
          const part = computeMemoryPartition(parentLineage, opt);
          const effVols = filterL2VolumesBeforeWindow(volumes, part.windowTurns);
          const gapTurns = findUnarchivedGapTurns(parentLineage, effVols, part.windowTurns);

          const covered: number[] = [];
          for (const v of effVols) for (let k = v.fromTurnIndex; k <= v.toTurnIndex; k += 1) covered.push(k);
          for (const g of gapTurns) covered.push(g.turnIndex);
          for (const w of part.windowTurns) covered.push(w.turnIndex);
          covered.sort((a, b) => a - b);
          const expected = Array.from({ length: genTurn }, (_, k) => k);
          assert.deepEqual(covered, expected, `${label} @genTurn=${genTurn}: 覆盖不完整或存在重复`);

          if (gapTurns.length > 0) {
            const bridgeTxt = formatWindowBridgeSummary(gapTurns.map((turn) => ({ turn })), DEFAULT_GLOBAL_TEXT_RULES);
            assert(bridgeTxt.length > 0, 'T6: bridge summary 非空');
          }

          // 模拟本回结束 Pass 3 自动归档
          const afterLineage = turns.slice(0, genTurn + 1);
          const optAfter = genTurn >= switchAtParent ? toOpt : fromOpt;
          const partAfter = computeMemoryPartition(afterLineage, optAfter);
          const coveredUntil = volumes.reduce((mx, v) => Math.max(mx, v.toTurnIndex), -1);
          const slice = partAfter.getPendingArchiveSlice(coveredUntil);
          if (slice.length > 0) {
            volumes.push({
              volumeIndex: volumes.length + 1,
              fromTurnIndex: slice[0].turnIndex,
              toTurnIndex: slice[slice.length - 1].turnIndex,
              summaryText: 'vol',
            });
          }
        }
      };

      checkSchedule('6->12 => 8->16 @20', 27, 20, { minWindowTurns: 6, batchSize: 6 }, { minWindowTurns: 8, batchSize: 8 });
      checkSchedule('4->8 => 6->12 @14', 22, 14, { minWindowTurns: 4, batchSize: 4 }, { minWindowTurns: 6, batchSize: 6 });
      checkSchedule('6->12 => 4->8 @20', 25, 20, { minWindowTurns: 6, batchSize: 6 }, { minWindowTurns: 4, batchSize: 4 });
      checkSchedule('8->16 => 6->12 @20', 25, 20, { minWindowTurns: 8, batchSize: 8 }, { minWindowTurns: 6, batchSize: 6 });
      console.log('✅ T6 (B1) 4 组滑窗双向/非公倍数切档全程 0 缺口 0 重复不变量 PASSED');
    }

    // ==================== T7 (B2): 多区粘性回退 & 单区全域可见 ====================
    {
      const sticky = resolveStickyCurrentRegion({
        currentLocation: '郊外十里野亭',
        meta,
        allEntities: baseEntities,
        locationHistory: ['王都·金钟巷', '北境·雪原驿'],
        initialLocation: '王都·金钟巷',
      });
      assert.deepEqual(sticky, { region: '北境', stickyFallback: true }, 'T7: 应粘性回退到上一已登记大区「北境」');

      const singleRegion = resolveStickyCurrentRegion({
        currentLocation: '任意荒岛',
        meta: makeGenericMeta(false),
        allEntities: baseEntities.map((e) => ({ ...e, region: undefined })),
        locationHistory: [],
      });
      assert.deepEqual(singleRegion, { region: '', stickyFallback: false }, 'T7: 纯单区卡保持全域可见');
      console.log('✅ T7 (B2) 多区自由地名粘性回退 + 单区全域放行 PASSED');
    }

    // ==================== T8 (B3): 深谋导演输出归一化 + reconcileDeepDirectorCast 同源同步 + trigger 门槛拦阻 ====================
    {
      const dirtyBeats = normalizeDirectorBeats([
        'bad_string',
        { act: 1, goal: '正当交锋', tensionOrTwist: 123, characterAgendas: [null, ' 陆青：暗查 ', ''] },
        { act: 2, goal: '' },
      ]);
      assert.equal(dirtyBeats.length, 1);
      assert.deepEqual(dirtyBeats[0].characterAgendas, ['陆青：暗查']);
      assert.equal(clampDirectorTargetMinChars(999999, 1200, undefined), 6000);
      assert.equal(clampDirectorTargetMinChars(10, 1200, undefined), 1200);
      assert.deepEqual(normalizeStringArray([1, ' 注意防备 ', null, '']), ['注意防备']);

      const triggerHiddenEntity: WorldPackEntity = {
        id: 'ent_trigger_blocked_star',
        comment: 'L1-【角色】霜刃',
        category: 'character',
        entityScope: 'single',
        minPhase: 1,
        maxPhase: null,
        mvuNames: ['霜刃'],
        aliases: ['霜刃'],
        keywords: ['霜刃'],
        card: '霜刃摘要',
        content: '霜刃详卡：需经过 99 天才能解锁。',
        activationPolicy: 'semantic',
        directoryVisibility: 'hidden',
        region: '北境',
        attachedLocations: [],
        priority: 85,
        triggers: { minElapsedDays: 99 },
      };
      const extendedEntities = [...baseEntities, triggerHiddenEntity];

      const normalizedCast = normalizeDeepDirectorPresentCharacters({
        rawList: ['沈砚', '星尘', '霜刃'],
        fallback: ['沈砚'],
        state: initState,
        currentRegion: '北境',
        meta,
        allEntities: extendedEntities,
      });
      assert.deepEqual(
        normalizedCast,
        ['沈砚', '星尘'],
        'T8: triggers 未满足的 hidden 角色「霜刃」必须被深谋导演在场名单拒绝，合规「星尘」保留',
      );

      const supp = reconcileDeepDirectorCast({
        compiled: {
          ageReport: { protagonistAge: 22, elapsedYears: 0, benchmarksText: '', childAgeText: '', generationPrompt: '', protagonistAppearanceNote: '' },
          overusedMotifs: [],
          activatedEntities: [],
          activatedEntityIds: [],
          entityDetailLevels: {},
          presentCharacterHints: ['沈砚'],
          cseLinkedNames: [],
          activeRelations: [],
          activeOpenLoops: [],
          dueOpenLoops: [],
          querySurface: '',
          activeDirectives: [],
          triggeredOnceDirectiveIds: [],
          preTurnResolvedDirectiveIds: [],
          directiveEvaluations: [],
          storyDirectivesText: '',
          customModulesText: '',
          activeCustomModuleIds: [],
          recalledMemories: [],
          fullProseByTurnId: new Map(),
          proseSnippetsByTurnId: new Map(),
          memoryMethod: 'none',
          memoryRerankMode: 'tiered_auto',
          queryRewriteMode: 'off',
          routerProvider: 'local_graph_fts',
          currentRegion: '北境',
          epistemicMatrixText: '',
          liveRosterText: '',
          liveEntitiesText: '（本轮无额外动态档案展开）',
          relationsText: '',
          openLoopsText: '',
          routingScores: {},
          routingMode: 'local_graph_fts',
          entityDiagnostics: [],
          memoryDiagnostics: [],
          latencyMs: 0,
        },
        directorSheet: {
          generatedBy: 'deep_director',
          sceneSummary: '深谋测试分镜',
          presentCharacters: ['沈砚', '星尘', '霜刃'],
          beats: dirtyBeats,
          skillDecision: { allowed: false, skillId: null, cost: 0 },
          antiComplianceNotes: [],
          safetyNails: [],
          handoffHook: '交权留钩',
          targetMinChars: 1200,
        },
        worldPack: wp,
        allEntities: extendedEntities,
        state: initState,
        meta,
      });
      assert.equal(supp.activatedEntityIds.includes('ent_shadow_star'), true, 'T8: 深谋引入合法阶段 hidden 角色不应拦截');
      assert.equal(supp.activatedEntityIds.includes('ent_trigger_blocked_star'), false, 'T8: 深谋引入 triggers 未满足角色必须被统一裁判拒绝');
      assert.equal(supp.liveEntitiesText.includes('星尘详卡正文'), true, 'T8: 应自动补齐档案卡');
      console.log('✅ T8 (B3) 深谋导演归一化 + hidden 合法入场同步与 trigger 门槛拦阻 PASSED');
    }

    // ==================== T9 (B4): Embedding 异维严拒混算 ====================
    {
      const a = new Float32Array(4096).fill(1);
      const b = new Float32Array(1024).fill(1);
      assert.equal(cosineSimilarity(a, b), 0, 'T9: 4096 vs 1024 必须严格返回 0');
      assert(Math.abs(cosineSimilarity(new Float32Array([1, 0]), new Float32Array([1, 0])) - 1) < 1e-6);
      console.log('✅ T9 (B4) Embedding 跨维安全守卫返回严格 0 PASSED');
    }

    // ==================== T10 (C1/D1): OpenLoops LRU 保活 & 本地 FTS 短名成语防误触 ====================
    {
      const events: import('../../src/shared/types.js').StoredDomainEvent[] = Array.from({ length: 85 }, (_, i) => ({
        id: `e_${i}`,
        turnId: `t_${i}`,
        seq: 1,
        enabled: true,
        source: 'chronicler',
        createdAt: i,
        payload: {
          type: 'OPEN_LOOP_UPSERTED',
          loopId: `loop_${i}`,
          kind: 'clue',
          title: `线索${i}`,
          detail: `详情${i}`,
          status: 'open',
        },
      }));
      events.push({
        id: 'e_upd',
        turnId: 't_90',
        seq: 1,
        enabled: true,
        source: 'chronicler',
        createdAt: 90,
        payload: {
          type: 'OPEN_LOOP_UPSERTED',
          loopId: 'loop_0',
          kind: 'clue',
          title: '线索0',
          detail: '最新推进线索0',
          status: 'progressed',
        },
      });
      const projected = projectWorldState(initState, events, meta);
      const top80 = projected.openLoops.filter((l) => l.status === 'open' || l.status === 'progressed').slice(-80);
      assert.equal(top80.some((l) => l.loopId === 'loop_0' && l.status === 'progressed'), true, 'T10: 最近更新的 loop_0 必须在 Top-80 内');

      const localRouter = new LocalGraphFtsRouterProvider();
      const idiomRes = await localRouter.routeEntities({
        querySurface: '夜空星尘散落，众人只是静静喝酒赏月。',
        userInputText: '抬头看了看天上的星尘，坐下喝茶。',
        sceneMap: {},
        entities: baseEntities,
        state: initState,
        worldPack: wp,
      });
      assert((idiomRes.entityScores['ent_shadow_star'] ?? 0) <= 0.9, 'T10: 未登场 hidden 短名无佐证时本地路由必须封顶 <= 0.9');

      const locHitRes = await localRouter.routeEntities({
        querySurface: '沈砚独自走进黑市暗桩寻访接头人。',
        userInputText: '前往黑市暗桩打探消息。',
        sceneMap: {},
        entities: baseEntities,
        state: initState,
        worldPack: wp,
      });
      assert((locHitRes.entityScores['ent_shadow_star'] ?? 0) >= 2.25, 'T10: 命中驻地/关键词仍正常高分唤醒');
      console.log('✅ T10 (C1/D1) OpenLoops LRU 尾移保活 + 本地路由 hidden 短名成语防误触 PASSED');
    }

    // ==================== T11: WorldPack Linter 全规则校验 & 真实 WorldPack 只读无错校验 ====================
    {
      const badMeta: WorldPackMeta = {
        ...meta,
        sceneChoicesByPhase: { '1': { testScene: { desc: 'x', entries: ['不存在的实体'] } } },
      };
      const badEntities: WorldPackEntity[] = [
        ...baseEntities,
        {
          id: 'bad_empty', comment: '空卡', category: 'institution', entityScope: 'single',
          minPhase: 1, maxPhase: null, mvuNames: [], aliases: [], keywords: [],
          card: '', content: '', canonArcHints: [], activationPolicy: 'semantic',
          directoryVisibility: 'auto', region: '不存在大区', attachedLocations: [], priority: 10,
        },
        {
          id: 'bad_dup_char', comment: 'L1-【角色】重复陆青', category: 'character', entityScope: 'single',
          minPhase: 1, maxPhase: null, mvuNames: ['陆青'], aliases: [], keywords: [],
          card: 'c', content: 'c', canonArcHints: [], activationPolicy: 'semantic',
          directoryVisibility: 'auto', region: '北境', attachedLocations: [], priority: 10,
        },
        {
          id: 'bad_hidden_short', comment: 'L1-【角色】白雪', category: 'character', entityScope: 'single',
          minPhase: 1, maxPhase: null, mvuNames: ['白雪'], aliases: [], keywords: [],
          card: 'c', content: 'c', canonArcHints: [], activationPolicy: 'semantic',
          directoryVisibility: 'hidden', region: '北境', attachedLocations: [], priority: 10,
        },
      ];
      const badReport = lintWorldPack({
        meta: badMeta,
        scenarios: [{ id: 'scenario_default', title: '默认场景', description: '', initialState: initState }],
        entities: badEntities,
        relations: [{ id: 'bad_rel', fromName: '沈砚', toName: '空气人', relationType: 'r', description: 'd', minPhase: 1, autoPull: false }],
        openings: [{ scenarioId: 'scenario_default', id: 'op_bad', title: '未配区开局', description: 'd', content: 'c', initialLocation: '火星基地' }],
      });
      assert.equal(badReport.ok, false);
      const errCodes = new Set(badReport.errors.map((e) => e.code));
      const warnCodes = new Set(badReport.warnings.map((w) => w.code));
      const infoCodes = new Set(badReport.infos.map((i) => i.code));
      assert(errCodes.has('EMPTY_ENTITY_TEXT'));
      assert(errCodes.has('DUPLICATE_CHAR_MVU_NAME'));
      assert(errCodes.has('UNKNOWN_REGION'));
      assert(errCodes.has('DANGLING_SCENE_ENTRY'));
      assert(warnCodes.has('NON_CHAR_MVU_NAMES'));
      assert(warnCodes.has('DANGLING_RELATION_NAME'));
      assert(warnCodes.has('OPENING_REGION_UNMATCHED'));
      assert(infoCodes.has('HIDDEN_SHORT_NAME_RISK'));

      // v0.10：always 非人物词条只依赖 content，card 可为空；无实时覆盖时不得重复进入 live_directory。
      const alwaysEmptyCardMeta = makeGenericMeta(false);
      alwaysEmptyCardMeta.capabilities = {
        ...alwaysEmptyCardMeta.capabilities,
        worldEntities: { enabled: true, kinds: ['rule'] },
      };
      const alwaysEmptyCard = makeStaticEntity({
        id: 'ent_always_empty_card',
        comment: '常驻空摘要法则',
        category: 'rule',
        card: '',
        content: '常驻词条正文必须完整进入 L0，不依赖摘要字段。',
        activationPolicy: 'always',
        directoryVisibility: 'hidden',
      });
      const alwaysEmptyCardReport = lintWorldPack({
        meta: alwaysEmptyCardMeta,
        scenarios: [{ id: 'scenario_default', title: '默认场景', description: '', initialState: makeGenericState('雪原驿') }],
        entities: [alwaysEmptyCard],
        relations: [],
        openings: [{ scenarioId: 'scenario_default', id: 'op_always', title: '序', description: 'd', content: 'c' }],
      });
      assert.equal(alwaysEmptyCardReport.ok, true, 'T11: always 非人物 card 为空但 content 非空必须通过 lint');
      assert.equal(
        alwaysEmptyCardReport.errors.some((e) => e.code === 'EMPTY_ENTITY_TEXT'),
        false,
        'T11: always 非人物不得因 card 为空误报 EMPTY_ENTITY_TEXT',
      );
      const alwaysDirectory = buildLiveScopedDirectory({
        state: makeGenericState('雪原驿'),
        meta: alwaysEmptyCardMeta,
        ageReport: computeAgeReport(makeGenericState('雪原驿'), alwaysEmptyCardMeta.calendarConfig),
        allEntities: [alwaysEmptyCard],
        currentRegion: '',
      });
      assert.equal(
        alwaysDirectory.includes('常驻空摘要法则'),
        false,
        'T11: 无实时动态覆盖的 always 非人物词条不得重复出现在 live_directory',
      );

      // 只读校验真实《姜大人》WorldPack 必须 ok=true (0 error)
      const realWpPath = path.join(WORLDPACKS_DIR, 'jiang_daren.worldpack.sqlite');
      if (fs.existsSync(realWpPath)) {
        const realWp = new WorldPackStore(realWpPath);
        try {
          const realReport = lintWorldPack({
            meta: realWp.getMeta(),
            scenarios: realWp.listScenarios(),
            entities: realWp.listEntities(),
            relations: realWp.listRelations(),
            openings: realWp.listOpenings(),
          });
          assert.equal(realReport.ok, true, 'T11: 真实 WorldPack 不得有 error');
        } finally {
          realWp.close();
        }
      }
      console.log('✅ T11 (WorldPack Linter) 全 8 条契约检查精准捕获 + 真实 WorldPack 0 error PASSED');
    }

    // ==================== T12 (v0.4.9 R2): user_edit 复活清墓碑/死亡 CSE 与墓碑防复活 ====================
    {
      const base = makeGenericState('北境·雪原驿');
      const died: StoredDomainEvent = {
        id: 'd_died', turnId: 't_die', seq: 1, enabled: true, source: 'chronicler', createdAt: 1,
        payload: { type: 'ENTITY_DIED', name: '陆青', tombstone: '陆青（断后坠崖）', cause: '断后坠崖' },
      };
      const revive: StoredDomainEvent = {
        id: 'd_revive', turnId: 't_revive', seq: 1, enabled: true, source: 'user_edit', createdAt: 2,
        payload: { type: 'ENTITY_UPDATED', name: '陆青', status: '活跃' },
      };

      const revived = projectWorldState(base, [died, revive], meta);
      assert.equal(revived.characters['陆青']?.status, '活跃', 'T12: 玩家手动复活必须放行');
      assert.equal(revived.tombstones.some((t) => t.includes('陆青')), false, 'T12: 复活必须清理墓碑');
      assert.equal(revived.characters['陆青'].cse.situational, '常态', 'T12: 复活必须重置死亡 CSE 情境');
      assert.equal(revived.characters['陆青'].delta, '暂无偏离', 'T12: 复活必须重置死亡偏离');
      const reviveHist = revived.characters['陆青'].cseHistory;
      assert.equal(reviveHist[reviveHist.length - 1]?.layer, 'situational', 'T12: 复活必须留下 CSE 证据链');
      assert.equal(reviveHist[reviveHist.length - 1]?.before, '已故（断后坠崖）');
      assert.equal(reviveHist[reviveHist.length - 1]?.after, '常态');

      const revivedAge = computeAgeReport(revived, meta.calendarConfig);
      const liveDir = buildLiveScopedDirectory({
        state: revived, meta, ageReport: revivedAge, allEntities: baseEntities, currentRegion: '北境',
      });
      assert.equal(liveDir.includes('[永久退场] 陆青'), false, 'T12: 复活后活体目录不得残留永久墓碑行');
      assert.equal(liveDir.includes('- 陆青'), true, 'T12: 复活后活体目录必须重新收录陆青');

      // 非人工编辑复活墓碑必须被彻底拦截
      const blocked = projectWorldState(base, [died, { ...revive, id: 'd_revive_ai', source: 'chronicler' }], meta);
      assert.equal(blocked.characters['陆青']?.status, '已故', 'T12: 非 user_edit 的 ENTITY_UPDATED 不得复活已故人物');
      assert(blocked.tombstones.some((t) => t.includes('陆青')), 'T12: 被拦截时墓碑必须保留');
      const blockedAge = computeAgeReport(blocked, meta.calendarConfig);
      const blockedDir = buildLiveScopedDirectory({
        state: blocked, meta, ageReport: blockedAge, allEntities: baseEntities, currentRegion: '北境',
      });
      assert(blockedDir.includes('[永久退场] 陆青'), 'T12: 已故人物必须继续留在永久墓碑簿');

      // 场景 B：初始墓碑（尚未建档人物）非人工创建/更新一律拦截，user_edit 放行并清墓碑
      const baseTomb = { ...makeGenericState(), tombstones: ['顾槐（失踪判定亡）'] };
      const createdByAi: StoredDomainEvent = {
        id: 'd_ai_create', turnId: 't_ai', seq: 1, enabled: true, source: 'chronicler', createdAt: 3,
        payload: { type: 'NPC_CREATED', name: '顾槐', tier: 'minor', role: '镖师', attitude: '审慎观望', delta: '初登场' },
      };
      assert.equal(
        projectWorldState(baseTomb, [createdByAi], meta).characters['顾槐'], undefined,
        'T12: 非人工 NPC_CREATED 不得复活墓碑人物',
      );
      const aiUpdate: StoredDomainEvent = {
        ...createdByAi, id: 'd_ai_update',
        payload: { type: 'ENTITY_UPDATED', name: '顾槐', status: '活跃' },
      };
      assert.equal(
        projectWorldState(baseTomb, [aiUpdate], meta).characters['顾槐'], undefined,
        'T12: 非人工 ENTITY_UPDATED 不得凭空复活墓碑人物',
      );

      const manualCreate = projectWorldState(
        baseTomb, [{ ...createdByAi, id: 'd_manual_create', source: 'user_edit' }], meta,
      );
      assert(manualCreate.characters['顾槐'], 'T12: user_edit NPC_CREATED 应允许复活建档');
      assert.equal(manualCreate.tombstones.includes('顾槐（失踪判定亡）'), false, 'T12: 人工建档必须同步清墓碑');
      const manualUpdate = projectWorldState(
        baseTomb,
        [{ ...createdByAi, id: 'd_manual_update', source: 'user_edit', payload: { type: 'ENTITY_UPDATED', name: '顾槐', status: '活跃' } }],
        meta,
      );
      assert(manualUpdate.characters['顾槐'], 'T12: user_edit ENTITY_UPDATED 应允许墓碑人物复活');
      assert.equal(manualUpdate.tombstones.length, 0, 'T12: 人工复活必须清空匹配墓碑');
      console.log('✅ T12 (R2) user_edit 复活清墓碑/死亡 CSE + 非人工复活墓碑全面拦截 PASSED');
    }

    // ==================== T13 (v0.4.9 R1): 长档 adaptive 快模型改写回归防线 ====================
    {
      const limit = getEngineConfig().retrieval.smallPoolDirectJevLimit;
      const probeText = '按她上次说的办，还有那封信';
      assert.equal(shouldTriggerAdaptiveRewrite(probeText, limit + 1, limit), true, 'T13: 大池代词回溯必须触发自适应改写');
      assert.equal(shouldTriggerAdaptiveRewrite(probeText, 0, limit), false, 'T13: 小池/零池必须 0ms 直通不触发改写');

      const s = new SaveStore(path.join(tmpDir, 't13.sqlite'));
      openStores.push(s);
      try {
        const { rootTurn } = s.initNewSave({
          id: 't13', title: 't13', worldPackId: meta.id, presetId: preset.id,
          openingId: 'op_1', openingProse: '序幕', initialState: initState,
        });
        const turns: TurnRecord[] = [s.getTurn(rootTurn.id)!];
        let parentId = rootTurn.id;
        // 实际落库 limit+1 条可召回记忆，末回留给 L1 滑窗排除
        const totalTurns = limit + 2;
        for (let i = 1; i <= totalTurns; i += 1) {
          const t = s.appendTurn({
            parentId, userInput: `追问旧事${i}`, actionIntent: null,
            proseText: `第${i}回原正文：沈砚翻检旧档，提起第${i}桩旧约与暗格线索。`,
            directorSheet: null, activatedLoreIds: [], metrics: {},
          });
          s.upsertFloorMemory({
            turnId: t.id, turnIndex: i, eraDate: '新历元年一月', elapsedDays: i, location: '北境·雪原驿',
            summary: `第${i}桩旧事：暗格旧约与线索${i}。`, presentEntities: ['沈砚', '陆青'],
            mentionedEntities: [], locations: ['雪原驿'], keyActions: [], exactQuotes: [],
            commitments: [], infoTransfers: [],
          });
          turns.push(t);
          parentId = t.id;
        }
        const head = turns[turns.length - 1];
        const rewriteSteps: TurnTraceStep[] = [];
        const trace = new TurnTrace((ev) => {
          if (ev.event === 'step') rewriteSteps.push(ev.data as TurnTraceStep);
        });
        const originalFetch = globalThis.fetch;
        globalThis.fetch = (async () => {
          throw new Error('offline-invariant-stub');
        }) as unknown as typeof globalThis.fetch;
        try {
          await runPass0Compiler({
            worldPack: wp, meta, saveStore: s, state: initState,
            lineageTurns: turns,
            actionIntent: { text: probeText },
            l1WindowTurnIds: new Set([head.id]),
            routerProviderOverride: 'local_graph_fts',
            queryRewriteModeOverride: 'adaptive',
            trace,
          });
        } finally {
          globalThis.fetch = originalFetch;
        }
        const rewriteTrace = rewriteSteps.find((st) => st.id === 'p0.rewrite');
        assert(rewriteTrace, 'T13: 长档必须产生 p0.rewrite 步骤');
        assert(
          rewriteTrace.summary?.includes('快模型') === true,
          `T13: 长档 adaptive 必须进入快模型改写分支（实际摘要：${rewriteTrace.summary}）`,
        );
        console.log('✅ T13 (R1) 长档 >36 记忆时 adaptive 快模型改写真实触发（回归防线） PASSED');
      } finally {
        s.close();
      }
    }

    // ==================== T14 (v0.4.9 R4): 后台场记整档空闲等待与中止 ====================
    {
      const queue = new AftermathQueueManager();
      await queue.waitForSaveIdle('t14_empty');

      let release: (() => void) | null = null;
      const gate = new Promise<void>((resolve) => { release = resolve; });
      let taskFinished = false;
      const job = queue.enqueue({
        saveId: 't14', turnId: 't14_non_head', proseVersion: 1, operation: 'initial',
        task: async () => { await gate; taskFinished = true; },
      });
      let idleResolved = false;
      const idle = queue.waitForSaveIdle('t14').then(() => { idleResolved = true; });
      await new Promise((r) => setTimeout(r, 25));
      assert.equal(idleResolved, false, 'T14: 非头回合在途场记收敛前 waitForSaveIdle 不得提前 resolve');
      assert.equal(taskFinished, false, 'T14: 挂起任务此时不应完成');
      release!();
      await job;
      await idle;
      assert.equal(taskFinished, true, 'T14: 释放后任务必须完成');
      assert.equal(idleResolved, true, 'T14: 全档收敛后 waitForSaveIdle 必须 resolve');

      // 等待途中客户端断流：立即以 AbortError 拒绝且不挂死
      let releaseAbort: (() => void) | null = null;
      const gateAbort = new Promise<void>((resolve) => { releaseAbort = resolve; });
      const abortJob = queue.enqueue({
        saveId: 't14_abort', turnId: 't14_turn2', proseVersion: 1, operation: 'initial',
        task: async () => { await gateAbort; },
      });
      const ctrl = new AbortController();
      const waiting = queue.waitForSaveIdle('t14_abort', ctrl.signal);
      await new Promise((r) => setTimeout(r, 10));
      ctrl.abort();
      await assert.rejects(
        waiting,
        (err: unknown) => err instanceof DOMException && err.name === 'AbortError',
        'T14: 等待途中中止必须拒绝 AbortError',
      );
      releaseAbort!();
      await abortJob;

      const preAborted = new AbortController();
      preAborted.abort();
      await assert.rejects(
        queue.waitForSaveIdle('t14_any', preAborted.signal),
        (err: unknown) => err instanceof DOMException && err.name === 'AbortError',
        'T14: 已中止信号必须立即拒绝',
      );
      console.log('✅ T14 (R4) waitForSaveIdle 整档串行收敛与 AbortSignal 即时中止 PASSED');
    }

    // ==================== T15 (Batch A-1): FACT_LEARNED LRU 尾移、防重合并与全分支上限裁切 ====================
    {
      const evs: StoredDomainEvent[] = [];
      for (let i = 1; i <= 250; i += 1) {
        evs.push({
          id: `ev_loc_${i}`,
          turnId: `t_${i}`,
          seq: 1,
          enabled: true,
          source: 'chronicler',
          createdAt: i,
          payload: {
            type: 'FACT_LEARNED',
            factId: `f_loc_${i}`,
            summary: `地方密报第${i}号`,
            visibility: 'local',
            knownBy: ['陆青'],
          },
        });
      }
      for (let i = 1; i <= 120; i += 1) {
        evs.push({
          id: `ev_pub_${i}`,
          turnId: `t_pub_${i}`,
          seq: 1,
          enabled: true,
          source: 'chronicler',
          createdAt: 300 + i,
          payload: {
            type: 'FACT_LEARNED',
            factId: `f_pub_${i}`,
            summary: `公开布告第${i}号`,
            visibility: 'public',
            knownBy: ['沈砚'],
          },
        });
      }
      evs.push({
        id: 'ev_priv_1',
        turnId: 't_priv',
        seq: 1,
        enabled: true,
        source: 'chronicler',
        createdAt: 450,
        payload: {
          type: 'FACT_LEARNED',
          factId: 'f_priv_1',
          summary: '主角唯一私密底牌',
          visibility: 'private',
          knownBy: ['沈砚'],
        },
      });
      // 第 1 条地方密报通过 factId 更新，以及第 2 条通过精确摘要（含空格差异）防重合并，均应 LRU 尾移保活
      evs.push(
        {
          id: 'ev_lru_1',
          turnId: 't_lru_1',
          seq: 1,
          enabled: true,
          source: 'chronicler',
          createdAt: 500,
          payload: {
            type: 'FACT_LEARNED',
            factId: 'f_loc_1',
            summary: '地方密报第1号',
            visibility: 'local',
            knownBy: ['白羽'],
          },
        },
        {
          id: 'ev_lru_2',
          turnId: 't_lru_2',
          seq: 1,
          enabled: true,
          source: 'chronicler',
          createdAt: 501,
          payload: {
            type: 'FACT_LEARNED',
            factId: 'f_loc_dup_alias',
            summary: '地方密报 第2号',
            visibility: 'local',
            knownBy: ['白羽'],
          },
        },
        // 新增一条 local 挤压旧条目：应淘汰 f_loc_3 而保留 f_loc_1 与 f_loc_2
        {
          id: 'ev_loc_251',
          turnId: 't_251',
          seq: 1,
          enabled: true,
          source: 'chronicler',
          createdAt: 502,
          payload: {
            type: 'FACT_LEARNED',
            factId: 'f_loc_251',
            summary: '地方密报第251号',
            visibility: 'local',
            knownBy: ['陆青'],
          },
        },
        // 人工降级第 1 条 public -> local：同样必须触发 local 250 上限裁切（淘汰 f_loc_4）
        {
          id: 'ev_pub1_demote',
          turnId: 't_demote',
          seq: 1,
          enabled: true,
          source: 'user_edit',
          createdAt: 503,
          payload: {
            type: 'FACT_LEARNED',
            factId: 'f_pub_1',
            summary: '公开布告第1号',
            visibility: 'local',
            knownBy: ['沈砚', '陆青'],
          },
        },
        // 私密通过外部知情者自动升级为 local：也必须触发 250 上限裁切
        {
          id: 'ev_priv_promote',
          turnId: 't_promote',
          seq: 1,
          enabled: true,
          source: 'chronicler',
          createdAt: 504,
          payload: {
            type: 'FACT_LEARNED',
            factId: 'f_priv_1',
            summary: '主角唯一私密底牌',
            visibility: 'private',
            knownBy: ['陆青'],
          },
        },
      );
      const proj = projectWorldState(initState, evs, meta);
      const locs = proj.epistemicFacts.filter((f) => f.visibility === 'local');
      const pubs = proj.epistemicFacts.filter((f) => f.visibility === 'public');
      assert.equal(locs.length, 250, 'T15: 全分支（含更新/人工降级/自动升级）后 local 严格受 250 上限控制');
      assert.equal(pubs.length, 119, 'T15: public 降级后同步移出 public 池');
      const f1 = locs.find((f) => f.factId === 'f_loc_1');
      assert(f1 && f1.knownBy.includes('白羽') && f1.updatedTurnId === 't_lru_1', 'T15: f_loc_1 必须尾移保活并带 updatedTurnId');
      const f2 = locs.find((f) => f.factId === 'f_loc_2');
      assert(f2 && f2.knownBy.includes('白羽') && f2.updatedTurnId === 't_lru_2', 'T15: 精确同义摘要必须合并至原 f_loc_2 并尾移保活');
      assert.equal(locs.some((f) => f.factId === 'f_loc_3'), false, 'T15: 最旧未更新的 f_loc_3 必须被优先淘汰');
      assert.equal(locs.some((f) => f.factId === 'f_loc_4'), false, 'T15: 人工降级后必须淘汰最旧 f_loc_4');
      assert.equal(locs.some((f) => f.factId === 'f_loc_5'), false, 'T15: 自动升级后必须淘汰最旧 f_loc_5');
      console.log('✅ T15 (Batch A-1) FACT_LEARNED LRU 尾移 + 同义合并 + 全分支上限裁切 PASSED');
    }

    // ==================== T16 (Batch A-2): 尾 24 !topRelevantIdSet 保护 & 抗主城高频词污染 ====================
    {
      const st = makeGenericState('王都·金钟巷');
      for (let i = 1; i <= 115; i += 1) {
        st.epistemicFacts.push({
          factId: `city_noise_${i}`,
          summary: `王都街巷传闻第${i}桩陈年琐事`,
          visibility: 'local',
          knownBy: ['无名氏'],
          turnId: `t_n_${i}`,
        });
      }
      for (let i = 1; i <= 105; i += 1) {
        st.epistemicFacts.push({
          factId: `lu_hit_${i}`,
          summary: `陆青密报线索第${i}条`,
          visibility: 'local',
          knownBy: ['陆青'],
          turnId: `t_l_${i}`,
        });
      }
      st.epistemicFacts.push({
        factId: 'fresh_tail_secret',
        summary: '刚刚截获的王都暗门密令（尚未记入知情人名）',
        visibility: 'local',
        knownBy: ['蒙面人'],
        turnId: 't_fresh',
      });
      const terms = buildStateRelevanceTerms({
        actionText: '去王都街市随便逛逛',
        currentRegion: '王都',
        meta,
      });
      const diag = { localBoostedByTerms: 0, localProtectedTail24: 0, publicBoostedByTerms: 0 };
      const matrix = buildEpistemicMatrix(st, ['沈砚', '陆青'], [], terms, diag);
      assert.equal(matrix.includes('刚刚截获的王都暗门密令'), true, 'T16: 刚产生且仅含弱词的新秘密必须受尾 24 !topRelevantIdSet 保护留存');
      assert.equal(matrix.includes('王都街巷传闻第1桩'), false, 'T16: 宏观大区弱词严禁单独得分挤占 topRelevant 预算');
      console.log('✅ T16 (Batch A-2) !topRelevantIdSet 尾 24 保护 + 抗主城高频弱词污染 PASSED');
    }

    // ==================== T17 (Batch A-2): 短追问近 2 回 arcTag 召回 + Copilot 隔离 + deep 透传 ====================
    {
      const s = new SaveStore(path.join(tmpDir, 't17.sqlite'));
      openStores.push(s);
      try {
        const { rootTurn } = s.initNewSave({
          id: 't17', title: 't17', worldPackId: meta.id, presetId: preset.id,
          openingId: 'op_1', openingProse: '序幕', initialState: initState,
        });
        const t1 = s.appendTurn({
          parentId: rootTurn.id, userInput: '查铁案', actionIntent: null,
          proseText: '第1回：初探玄铁私铸案。', directorSheet: null, activatedLoreIds: [], metrics: {},
        });
        s.upsertFloorMemory({
          turnId: t1.id, turnIndex: 1, eraDate: '元年', elapsedDays: 1, location: '北境·雪原驿',
          summary: '追查玄铁私铸案账本。', arcTag: '玄铁私铸案', presentEntities: ['沈砚'],
          mentionedEntities: [], locations: ['雪原驿'], keyActions: [], exactQuotes: [], commitments: [], infoTransfers: [],
        });
        const t2 = s.appendTurn({
          parentId: t1.id, userInput: '歇息片刻', actionIntent: null,
          proseText: '第2回：驿站饮茶歇息。', directorSheet: null, activatedLoreIds: [], metrics: {},
        });
        s.upsertFloorMemory({
          turnId: t2.id, turnIndex: 2, eraDate: '元年', elapsedDays: 1, location: '北境·雪原驿',
          summary: '饮茶歇息。', arcTag: '', presentEntities: ['沈砚'],
          mentionedEntities: [], locations: ['雪原驿'], keyActions: [], exactQuotes: [], commitments: [], infoTransfers: [],
        });

        const st = makeGenericState('北境·雪原驿');
        st.epistemicFacts.push({
          factId: 'old_arc_secret',
          summary: '玄铁私铸案的熔炉暗记刻在旧秤砣底部',
          visibility: 'local',
          knownBy: ['暗桩甲'],
          turnId: 't_old',
        });
        for (let i = 1; i <= 30; i += 1) {
          st.epistemicFacts.push({
            factId: `filler_${i}`,
            summary: `后续琐碎记录${i}`,
            visibility: 'local',
            knownBy: ['无关路人'],
            turnId: `t_f_${i}`,
          });
        }

        const compiledTurn = await runPass0Compiler({
          worldPack: wp, meta, saveStore: s, state: st,
          lineageTurns: [rootTurn, t1, t2],
          actionIntent: { text: '按那个继续查' },
          l1WindowTurnIds: new Set([rootTurn.id, t1.id, t2.id]),
          routerProviderOverride: 'local_graph_fts', queryRewriteModeOverride: 'off', mode: 'turn',
        });
        assert.equal(compiledTurn.epistemicMatrixText.includes('熔炉暗记刻在旧秤砣底部'), true, 'T17: 主线短追问必须借近 2 回 arcTag 命中掉出尾 24 的旧秘密');
        assert.deepEqual(compiledTurn.stateRelevanceDiagnostics?.recentArcTagsUsed, ['玄铁私铸案']);

        const deepReconciled = reconcileDeepDirectorCast({
          compiled: compiledTurn,
          directorSheet: {
            generatedBy: 'deep_director', sceneSummary: 'deep', presentCharacters: ['沈砚', '陆青'],
            beats: [{ act: 1, goal: 'g', tensionOrTwist: 't', characterAgendas: [] }],
            skillDecision: { allowed: false, skillId: null, cost: 0 },
            antiComplianceNotes: [], safetyNails: [], handoffHook: 'h', targetMinChars: 1200,
          },
          worldPack: wp, allEntities: baseEntities, state: st, meta,
        });
        assert.equal(deepReconciled.epistemicMatrixText.includes('熔炉暗记刻在旧秤砣底部'), true, 'T17: deep 重算透传 stateRelevanceTerms 不得丢失命中的旧秘密');

        const compiledCopilot = await runPass0Compiler({
          worldPack: wp, meta, saveStore: s, state: st,
          lineageTurns: [rootTurn, t1, t2],
          actionIntent: { text: '按那个继续查' },
          l1WindowTurnIds: new Set([rootTurn.id, t1.id, t2.id]),
          routerProviderOverride: 'local_graph_fts', queryRewriteModeOverride: 'off', mode: 'copilot', deepPass0: false,
        });
        assert.deepEqual(compiledCopilot.stateRelevanceDiagnostics?.recentArcTagsUsed, [], 'T17: copilotMode 必须隔离主线近 2 回 arcTag');
        assert.equal(compiledCopilot.epistemicMatrixText.includes('熔炉暗记刻在旧秤砣底部'), false, 'T17: copilotMode 不得被主线近回 arcTag 污染');
        console.log('✅ T17 (Batch A-2) 短追问近2回 arcTag + deep 透传 + Copilot 隔离 PASSED');
      } finally {
        s.close();
      }
    }

    // ==================== T18 (Batch A-3): selectActiveOpenLoops 四点统一 + 强词 2-gram 唤醒 ====================
    {
      const loops: OpenLoopItem[] = Array.from({ length: 100 }, (_, i) => ({
        loopId: `lp_${i + 1}`,
        kind: 'clue',
        title: i === 0 ? '远古玄铁熔炉暗约' : `常规伏笔${i + 1}`,
        detail: i === 0 ? '第5日亥时在北境交割' : `常规详情${i + 1}`,
        owner: '沈砚',
        counterparty: i === 0 ? '白羽' : undefined,
        triggerAfterDay: i === 0 ? 5 : undefined,
        status: 'open',
        createdTurnId: `t_${i + 1}`,
        updatedTurnId: `t_${i + 1}`,
      }));
      const sel = selectActiveOpenLoops(loops, 10, 80);
      assert.equal(sel.active.length, 80);
      assert.equal(sel.rescuedDueCount, 1);
      assert.equal(sel.active[0]?.loopId, 'lp_1', 'T18: 远期到期第1条必须被置顶保活并保持时序');

      const st = { ...makeGenericState('北境·雪原驿'), openLoops: loops };
      st.world.elapsedDays = 10;
      const loopsText = buildOpenLoopsText(loops, 10);
      assert.equal(loopsText.includes('远古玄铁熔炉暗约'), true, 'T18: buildOpenLoopsText 必须保活远期到期伏笔');

      const p3Inputs = buildChroniclerPromptInputs({
        meta, state: st, actionIntent: { text: '继续' },
        directorSheet: {
          generatedBy: 'turbo_deterministic', sceneSummary: 's', presentCharacters: ['沈砚'],
          beats: [], skillDecision: { allowed: false, skillId: null, cost: 0 },
          antiComplianceNotes: [], safetyNails: [], handoffHook: 'h', targetMinChars: 1200,
        },
        proseText: '众人整装待发。', presentHints: ['沈砚'],
      });
      assert.equal(p3Inputs.activeLoopsDigest.includes('lp_1:远古玄铁熔炉暗约'), true, 'T18: Pass 3 activeLoopsDigest 必须保活 lp_1');

      const origFetch = globalThis.fetch;
      let capturedQueryBody = '';
      globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
        capturedQueryBody = String(init?.body || '');
        return new Response(JSON.stringify({ choices: [{ message: { content: '{"needsLongTermRecall":true,"rewrittenQueries":["玄铁"],"focusEntities":[]}' } }] }), { status: 200 });
      }) as unknown as typeof globalThis.fetch;
      try {
        await rewriteMemoryQueryWithFastLlm({
          userInput: '继续查旧案', location: '北境', recentTurns: [], state: st,
          activeOpenLoops: sel.active,
        });
      } finally {
        globalThis.fetch = origFetch;
      }
      if (capturedQueryBody) {
        assert.equal(capturedQueryBody.includes('远古玄铁熔炉暗约'), true, 'T18: query-rewrite 15 条窗必须保活到期伏笔');
      }

      // 强词 2-gram 唤醒关联角色，但宏观大区词不误触发
      const s = new SaveStore(path.join(tmpDir, 't18.sqlite'));
      openStores.push(s);
      try {
        const { rootTurn } = s.initNewSave({
          id: 't18', title: 't18', worldPackId: meta.id, presetId: preset.id,
          openingId: 'op_1', openingProse: '序幕', initialState: st,
        });
        const wakeSt = makeGenericState('北境·雪原驿');
        wakeSt.openLoops = [
          {
            loopId: 'lp_wake', kind: 'promise', title: '王都密档钥匙交接', detail: '金钟巷密档库需核验',
            owner: '沈砚', counterparty: '白羽', status: 'open', createdTurnId: 't1', updatedTurnId: 't1',
          },
        ];
        const cWake = await runPass0Compiler({
          worldPack: wp, meta, saveStore: s, state: wakeSt,
          lineageTurns: [rootTurn], actionIntent: { text: '查密档库钥匙交接事宜' },
          l1WindowTurnIds: new Set([rootTurn.id]),
          routerProviderOverride: 'local_graph_fts', queryRewriteModeOverride: 'off',
        });
        assert.equal(cWake.activatedEntityIds.includes('ent_baiyu'), true, 'T18: 强词 2-gram 必须激活 OpenLoop 关联实体白羽');

        const cRegionOnly = await runPass0Compiler({
          worldPack: wp, meta, saveStore: s, state: wakeSt,
          lineageTurns: [rootTurn], actionIntent: { text: '听说北境今天下雪了' },
          l1WindowTurnIds: new Set([rootTurn.id]),
          routerProviderOverride: 'local_graph_fts', queryRewriteModeOverride: 'off',
        });
        assert.equal(cRegionOnly.stateRelevanceDiagnostics?.openLoopsMatchedByStrongTerms, 0, 'T18: 宏观大区弱词不得触发 OpenLoop 关联唤醒');
      } finally {
        s.close();
      }
      console.log('✅ T18 (Batch A-3) selectActiveOpenLoops 四点统一保活 + 强词 2-gram 唤醒 PASSED');
    }

    // ==================== T19 (Batch A-4): 动态未声明 buckets 回显 + 场记 local/public 补齐 ====================
    {
      const st = makeGenericState('北境·雪原驿');
      st.buckets.custom_dynamic = { 黑市悬赏: '生效中' };
      st.epistemicFacts.push(
        { factId: 'f_anon_local', summary: '雪原驿地窖暗门密码为三长两短', visibility: 'local', knownBy: ['无名守卫'], turnId: 't1' },
        { factId: 'f_pub_key', summary: '北境雪原驿近日戒严封关', visibility: 'public', knownBy: [], turnId: 't2' },
      );
      const dirText = buildLiveScopedDirectory({
        state: st, meta, ageReport: computeAgeReport(st, meta.calendarConfig),
        allEntities: baseEntities, currentRegion: '北境',
      });
      assert.equal(dirText.includes('【custom_dynamic】'), true, 'T19: 未在 meta.buckets 声明的非空动态桶必须回显于活体目录');
      assert.equal(dirText.includes('黑市悬赏：生效中'), true);

      const p3 = buildChroniclerPromptInputs({
        meta, state: st, actionIntent: { text: '撬开地窖暗门密码' },
        directorSheet: {
          generatedBy: 'turbo_deterministic', sceneSummary: 's', presentCharacters: ['沈砚'],
          beats: [], skillDecision: { allowed: false, skillId: null, cost: 0 },
          antiComplianceNotes: [], safetyNails: [], handoffHook: 'h', targetMinChars: 1200,
        },
        proseText: '沈砚摸到雪原驿地窖暗门，试出三长两短的敲击密码，听说北境雪原驿已经戒严封关。',
        presentHints: ['沈砚'],
        stateRelevanceTerms: buildStateRelevanceTerms({ actionText: '地窖暗门密码', currentRegion: '北境', meta }),
      });
      assert.equal(p3.factsSnap.includes('f_anon_local'), true, 'T19: 场记快照必须补齐无人物名但正文/强词命中的 local 秘密');
      assert.equal(p3.factsSnap.includes('f_pub_key'), true, 'T19: 场记快照必须补齐相关 public 公开事实');
      console.log('✅ T19 (Batch A-4) 动态未声明桶全量回显 + 场记 local/public 补齐 PASSED');
    }

    // ==================== T20 (Batch A-5): stateRelevanceDiagnostics 仅入诊断不进主笔 Prompt ====================
    {
      const s = new SaveStore(path.join(tmpDir, 't20.sqlite'));
      openStores.push(s);
      try {
        const { rootTurn } = s.initNewSave({
          id: 't20', title: 't20', worldPackId: meta.id, presetId: preset.id,
          openingId: 'op_1', openingProse: '序幕', initialState: initState,
        });
        const compiled = await runPass0Compiler({
          worldPack: wp, meta, saveStore: s, state: initState,
          lineageTurns: [rootTurn], actionIntent: { text: '查案' },
          l1WindowTurnIds: new Set([rootTurn.id]),
          routerProviderOverride: 'local_graph_fts', queryRewriteModeOverride: 'off',
        });
        assert(compiled.stateRelevanceDiagnostics, 'T20: compiled 必须产出 stateRelevanceDiagnostics');
        const assembled = assemblePass2WriterPrompt({
          meta, constantEntities: [], preset, presetEngine, state: initState,
          l2Volumes: [], windowTurns: [rootTurn], compiled,
          directorSheet: {
            generatedBy: 'turbo_deterministic', sceneSummary: 's', presentCharacters: ['沈砚'],
            beats: [{ act: 1, goal: 'g', tensionOrTwist: 't', characterAgendas: [] }],
            skillDecision: { allowed: false, skillId: null, cost: 0 },
            antiComplianceNotes: [], safetyNails: [], handoffHook: 'h', targetMinChars: 1200,
          },
          actionIntent: { text: '查案' },
        });
        const fullPrompt = [
          ...assembled.systemBlocks.map((b) => b.text),
          ...assembled.messages.map((m) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content))),
        ].join('\n');
        assert.equal(fullPrompt.includes('stateRelevanceDiagnostics'), false, 'T20: 诊断字段严禁进入主笔 Prompt');
        assert.equal(fullPrompt.includes('localFactsProtectedTail24'), false, 'T20: 诊断字段内部键不得泄漏进主笔 Prompt');
        console.log('✅ T20 (Batch A-5) stateRelevanceDiagnostics 诊断隔离 PASSED');
      } finally {
        s.close();
      }
    }

    // ==================== T21 (V-3): 最小内核零污染 + 短句篇幅优先级 + 预设无伴侣去偏置 ====================
    {
      const minMeta = makeMinimalKernelMeta();
      const minState = makeMinimalKernelState('山间木屋');
      const minEntities: WorldPackEntity[] = [
        makeStaticEntity({
          id: 'ent_min_neighbor',
          comment: 'L1-【角色】邻家猎户',
          category: 'character',
          mvuNames: ['邻家猎户'],
          aliases: ['猎户'],
          keywords: ['猎户', '野味'],
          card: '邻家猎户，常送野味。',
          content: '详卡：独居山腰的猎户。',
        }),
      ];
      const minWp = seedWorldPack(
        path.join(tmpDir, 't21_wp.sqlite'),
        minMeta,
        minState,
        minEntities,
        [],
        [{ scenarioId: 'scenario_default', id: 'op_min', title: '山居序幕', description: '开篇', content: '〔暮春·清晨·山间木屋〕阿禾醒来。', initialLocation: '山间木屋' }],
      );
      openStores.push(minWp);
      const s = new SaveStore(path.join(tmpDir, 't21.sqlite'));
      openStores.push(s);
      try {
        const { rootTurn } = s.initNewSave({
          id: 't21', title: 't21', worldPackId: minMeta.id, presetId: preset.id,
          openingId: 'op_min', openingProse: '序幕文本', initialState: minState,
        });
        const compiled = await runPass0Compiler({
          worldPack: minWp, meta: minMeta, saveStore: s, state: minState,
          lineageTurns: [rootTurn], actionIntent: { text: '生火做饭' },
          l1WindowTurnIds: new Set([rootTurn.id]),
          routerProviderOverride: 'local_graph_fts', queryRewriteModeOverride: 'off',
        });

        // 2. Pass 0 活体目录 0 字出现未开启能力字段
        const dirText = compiled.liveRosterText;
        for (const banned of ['年龄标尺', '距开局已历', '当前大区', '局势：', '子嗣:', '名分:']) {
          assert.equal(dirText.includes(banned), false, `T21: 最小内核活体目录严禁出现「${banned}」`);
        }

        // 3. Pass 2 主笔 Prompt：短句预设区间 + 无伴侣去偏置 + 空技能 0 字
        const shortPreset21: PresetDocument = {
          ...preset,
          spec: { targetMinChars: 120, targetMaxChars: 300, actionRepeatBlacklist: [] },
        };
        const assembled = assemblePass2WriterPrompt({
          meta: minMeta, constantEntities: [], preset: shortPreset21, presetEngine, state: minState,
          l2Volumes: [], windowTurns: [rootTurn], compiled,
          directorSheet: {
            generatedBy: 'turbo_deterministic', sceneSummary: 's', presentCharacters: ['阿禾'],
            beats: [{ act: 1, goal: 'g', tensionOrTwist: 't', characterAgendas: [] }],
            skillDecision: { allowed: false, skillId: null, cost: 0 },
            antiComplianceNotes: [], safetyNails: [], handoffHook: 'h', targetMinChars: 120,
          },
          actionIntent: { text: '生火做饭' },
        });
        const fullText = flattenPromptText([assembled]);
        assert.equal(fullText.includes('120–300'), true, 'T21: 短句卡篇幅指示必须采用 120–300 汉字区间');
        assert.equal(fullText.includes('2200'), false, 'T21: 严禁回退默认 2200 字长篇预设');
        assert.equal(fullText.includes('核心同伴'), false, 'T21: 无伴侣名严禁插值出「核心同伴」');
        assert.equal(fullText.includes('即便是亲近的 '), false, 'T21: 无伴侣名严禁残留「即便是亲近的 」空插值病句');
        assert.equal(fullText.includes('显式技能与资源裁决'), false, 'T21: 空 explicitSkills 必须 0 字省略技能禁令');

        // 4. 导演字数下限已从 500 放宽至 50
        assert.equal(clampDirectorTargetMinChars(120, 120, 300), 120, 'T21: 短句卡 120 字下限必须被保留');
        assert.equal(clampDirectorTargetMinChars(30, 50, 300), 50, 'T21: 合法短句下限必须可低至 50 字');

        // 5. 场记 Prompt 0 字出现未启用能力的事件规范与古风例词
        let capturedSystem = '';
        let capturedUser = '';
        await runChroniclerAndOptions({
          meta: minMeta,
          allEntities: minEntities,
          currentRegion: '',
          preset,
          presetEngine,
          state: minState,
          actionIntent: { text: '生火做饭' },
          directorSheet: {
            generatedBy: 'turbo_deterministic', sceneSummary: 's', presentCharacters: ['阿禾'],
            beats: [{ act: 1, goal: 'g', tensionOrTwist: 't', characterAgendas: [] }],
            skillDecision: { allowed: false, skillId: null, cost: 0 },
            antiComplianceNotes: [], safetyNails: [], handoffHook: 'h', targetMinChars: 120,
          },
          proseText: '阿禾生火做饭，炊烟袅袅。',
          presentHints: ['阿禾'],
          recentArcTags: [],
          deps: {
            callAnthropicJson: (async (req: { system: Array<{ text: string }>; messages: Array<{ content: string }> }) => {
              capturedSystem = req.system.map((b) => b.text).join('\n');
              capturedUser = req.messages.map((m) => m.content).join('\n');
              return {
                data: {
                  floorMemory: { summary: '阿禾生火做饭，度过寻常清晨。' },
                  events: [],
                },
                rawText: '{}',
                usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheCreateTokens: 0 },
                latencyMs: 1,
              };
            }) as never,
          },
        });
        const chroniclerText = `${capturedSystem}\n${capturedUser}`;
        assert.equal(capturedSystem.includes('nextOptions'), true, 'R4: Pass 3 system 必须始终要求 nextOptions');
        assert.equal(capturedSystem.includes('下一步选项策划师'), true, 'R4: Pass 3 必须始终包含选项策划说明');
        assert.equal(capturedUser.includes('本档已关闭策略选项'), false, 'R4: Pass 3 不得再出现关闭选项分支');
        for (const banned of [
          'WORLD_ENTITY_UPSERTED',
          'MODULE_UPDATED',
          'DIRECTIVE_STATE_CHANGED',
          'LIST_UPDATED',
          '北境·云州大营',
          'METER_CHANGED',
          'scriptState',
          'deviationNote',
        ]) {
          assert.equal(chroniclerText.includes(banned), false, `T21: 场记 Prompt 严禁出现未启用能力痕迹「${banned}」`);
        }
        console.log('✅ T21 (V-3) 最小内核 Pass0/Pass2/Pass3 零污染 + 短句 120–300 优先 + 无伴侣去偏置 PASSED');
      } finally {
        s.close();
      }
    }

    // ==================== T22 (V-3): 动态实体层 / 复合主键 / 防诈尸 / rule·item 可见性 / Top-32 归一化 ====================
    {
      const t22Meta: WorldPackMeta = {
        ...makeMinimalKernelMeta(),
        id: 'test_inv_entities',
        title: '动态实体测试世界',
        protagonistName: '阿禾',
        capabilities: {
          regions: true,
          worldEntities: { enabled: true, kinds: ['place', 'faction', 'item', 'rule'] },
        },
        regions: [
          { id: 'r_moon', name: '红月城', aliases: ['红月城'] },
          { id: 'r_vault', name: '旧神仓库', aliases: ['旧神仓库'] },
        ],
      };
      const t22State = makeMinimalKernelState('红月城·塔下广场');
      const t22Entities: WorldPackEntity[] = [
        makeStaticEntity({
          id: 'ent_rule_moon', comment: 'L1-【规则】红月守则', category: 'rule',
          mvuNames: ['红月守则'], aliases: ['红月高塔'], keywords: ['守则', '红月'],
          card: '红月城宵禁守则。', content: '详卡：入夜后严禁独行。', region: '红月城',
        }),
        makeStaticEntity({
          id: 'ent_place_tower', comment: 'L1-【据点】红月塔', category: 'scene_geo',
          mvuNames: ['红月塔'], aliases: ['红月高塔'], keywords: ['红月塔'],
          card: '红月城中央高塔。', content: '详卡：观测红月之用。', region: '红月城',
        }),
        makeStaticEntity({
          id: 'ent_faction_tower', comment: 'L1-【势力】红月塔会', category: 'institution',
          mvuNames: ['红月塔会'], aliases: ['红月塔'], keywords: ['红月塔会'],
          card: '盘踞高塔的秘密结社。', content: '详卡：成员皆戴面具。', region: '红月城',
        }),
        makeStaticEntity({
          id: 'ent_char_guard', comment: 'L1-【角色】守塔人', category: 'character',
          mvuNames: ['守塔人'], aliases: [], keywords: ['守塔人'],
          card: '守塔人，沉默寡言。', content: '详卡：昼夜巡视塔顶。', region: '红月城',
        }),
      ];
      const t22Wp = seedWorldPack(path.join(tmpDir, 't22_wp.sqlite'), t22Meta, t22State, t22Entities, [], [
        { scenarioId: 'scenario_default', id: 'op_t22', title: '红月序幕', description: '开篇', content: '〔红月城·塔下广场〕阿禾抵达。', initialLocation: '红月城·塔下广场' },
      ]);
      openStores.push(t22Wp);

      // 1. 同名 place / faction 复合主键共存互不覆盖 + 按 kind 独立归并别名
      {
        const weCanon = new WorldEntityCanonicalizer({ entities: t22Entities, state: t22State });
        assert.equal(weCanon.canonicalizeName('place', '红月高塔'), '红月塔', 'T22: place 域别名「红月高塔」必须归并至「红月塔」');
        assert.equal(weCanon.canonicalizeName('faction', '红月塔'), '红月塔会', 'T22: faction 域同名「红月塔」必须按本域规范名归并至「红月塔会」');
        assert.equal(weCanon.canonicalizeName('place', '红月塔'), '红月塔', 'T22: place 域必须不受 faction 域别名表污染');
        assert.equal(weCanon.canonicalizeKey('faction', '红月塔'), 'faction:红月塔会', 'T22: 复合主键必须按 kind 分域生成');
        const st = projectWorldState(t22State, [
          makeStoredEvent('e_p1', 't1', 'chronicler', { type: 'WORLD_ENTITY_UPSERTED', kind: 'place', name: '红月塔', summary: '中央高塔据点' }),
          makeStoredEvent('e_f1', 't1', 'chronicler', { type: 'WORLD_ENTITY_UPSERTED', kind: 'faction', name: '红月塔会', summary: '秘密结社势力' }),
        ], { meta: t22Meta, allEntities: t22Entities });
        assert.equal(st.worldEntities?.['place:红月塔']?.summary, '中央高塔据点', 'T22: place:红月塔 必须独立存在');
        assert.equal(st.worldEntities?.['faction:红月塔会']?.summary, '秘密结社势力', 'T22: faction:红月塔会 必须独立存在，严禁被同名 place 覆盖');
      }

      // 2. destroyed 防诈尸：chronicler 复活被拒 / user_edit 可恢复 / 目录移出并入覆灭名录
      {
        const destroyedSt = projectWorldState(t22State, [
          makeStoredEvent('e_a1', 't1', 'chronicler', { type: 'WORLD_ENTITY_UPSERTED', kind: 'place', name: '黑市', summary: '地下黑市' }),
          makeStoredEvent('e_a2', 't2', 'chronicler', { type: 'WORLD_ENTITY_UPSERTED', kind: 'place', name: '黑市', status: 'destroyed', summary: '已焚毁' }),
          makeStoredEvent('e_a3', 't3', 'chronicler', { type: 'WORLD_ENTITY_UPSERTED', kind: 'place', name: '黑市', status: 'active', summary: '诈尸复活' }),
        ], { meta: t22Meta, allEntities: t22Entities });
        assert.equal(destroyedSt.worldEntities?.['place:黑市']?.status, 'destroyed', 'T22: chronicler 对 destroyed 实体发 active 必须被拒（防诈尸）');
        const revivedSt = projectWorldState(t22State, [
          makeStoredEvent('e_b1', 't1', 'chronicler', { type: 'WORLD_ENTITY_UPSERTED', kind: 'place', name: '黑市', summary: '地下黑市' }),
          makeStoredEvent('e_b2', 't2', 'chronicler', { type: 'WORLD_ENTITY_UPSERTED', kind: 'place', name: '黑市', status: 'destroyed' }),
          makeStoredEvent('e_b3', 't3', 'user_edit', { type: 'WORLD_ENTITY_UPSERTED', kind: 'place', name: '黑市', status: 'active', summary: '人工复原' }),
        ], { meta: t22Meta, allEntities: t22Entities });
        assert.equal(revivedSt.worldEntities?.['place:黑市']?.status, 'active', 'T22: user_edit 发 active 必须允许人工恢复');
        const dirDestroyed = buildLiveScopedDirectory({
          state: destroyedSt, meta: t22Meta, ageReport: computeAgeReport(destroyedSt, t22Meta.calendarConfig),
          allEntities: t22Entities, currentRegion: '红月城',
        });
        assert.equal(dirDestroyed.includes('[已摧毁·place] 黑市'), true, 'T22: destroyed 实体必须进入永久覆灭名录');
        assert.equal(/据点与势力[\s\S]*?- 黑市/.test(dirDestroyed), false, 'T22: destroyed 实体必须从活体据点目录移出');
      }

      // 3. 120 条 LRU 仅裁切 consumed/lost/archived，绝不淘汰 destroyed / 生效 rule / 主角持有 item
      {
        const evs: StoredDomainEvent[] = [];
        for (let i = 1; i <= 125; i += 1) {
          evs.push(makeStoredEvent(`e_c_${i}`, `t_c_${i}`, 'chronicler', {
            type: 'WORLD_ENTITY_UPSERTED', kind: 'item', name: `耗材${i}`, status: 'consumed', summary: `第${i}号耗材`,
          }));
        }
        evs.push(makeStoredEvent('e_keep_des', 't_k1', 'chronicler', { type: 'WORLD_ENTITY_UPSERTED', kind: 'faction', name: '覆灭教会', status: 'destroyed', summary: '已被剿灭' }));
        evs.push(makeStoredEvent('e_keep_rule', 't_k2', 'chronicler', { type: 'WORLD_ENTITY_UPSERTED', kind: 'rule', name: '血月禁忌', status: 'active', summary: '生效规则', detail: '血月之夜不可应门。' }));
        evs.push(makeStoredEvent('e_keep_item', 't_k3', 'chronicler', { type: 'WORLD_ENTITY_UPSERTED', kind: 'item', name: '随身匕首', status: 'active', summary: '主角随身', owner: '阿禾' }));
        const lruSt = projectWorldState(t22State, evs, { meta: t22Meta, allEntities: t22Entities });
        const consumedCount = Object.values(lruSt.worldEntities || {}).filter((w) => w.status === 'consumed').length;
        assert.equal(consumedCount, 120, 'T22: consumed 历史记录必须严格裁切至 120 条');
        assert.equal(lruSt.worldEntities?.['faction:覆灭教会']?.status, 'destroyed', 'T22: destroyed 实体绝不参与 LRU 淘汰');
        assert.equal(lruSt.worldEntities?.['rule:血月禁忌']?.status, 'active', 'T22: 生效 rule 绝不参与 LRU 淘汰');
        assert.equal(lruSt.worldEntities?.['item:随身匕首']?.owner, '阿禾', 'T22: 主角持有 item 绝不参与 LRU 淘汰');
      }

      // 4. 静态 rule 入目录 + 当前大区活跃动态 rule 免提及展开 + 主角 item 跨区随行
      {
        const richState: LiveWorldState = {
          ...makeMinimalKernelState('红月城·塔下广场'),
          world: { ...makeMinimalKernelState().world, location: '红月城·塔下广场', region: '红月城' },
          worldEntities: {
            'rule:血月禁忌': {
              key: 'rule:血月禁忌', name: '血月禁忌', kind: 'rule', status: 'active',
              region: '红月城', summary: '血月之夜不可应门', detail: '血月升起时，凡闻敲门声三声以上，绝不可应答，亦不可窥视猫眼。',
              createdTurnId: 't1', updatedTurnId: 't1',
            },
            'item:随身匕首': {
              key: 'item:随身匕首', name: '随身匕首', kind: 'item', status: 'active',
              region: '旧神仓库', owner: '阿禾', summary: '贴身匕首', createdTurnId: 't1', updatedTurnId: 't1',
            },
          },
        };
        const dirRich = buildLiveScopedDirectory({
          state: richState, meta: t22Meta, ageReport: computeAgeReport(richState, t22Meta.calendarConfig),
          allEntities: t22Entities, currentRegion: '红月城',
        });
        assert.equal(dirRich.includes('红月守则'), true, 'T22: 开启 rule 能力后静态 rule 必须正常进入活体目录');
        assert.equal(dirRich.includes('随身匕首'), true, 'T22: 主角持有 item 必须跨大区随行可见');
        assert.equal(dirRich.includes('旧神仓库'), true, 'T22: 跨区道具必须标注所属大区');
        const liveSection = renderLiveEntitiesSection({
          activatedEntities: [], entityDetailLevels: {}, presentList: ['阿禾'],
          cseLinkedNames: [], mentionedContextNames: [], state: richState, meta: t22Meta,
          currentRegion: '红月城', querySurface: '',
        });
        assert.equal(liveSection.includes('血月禁忌'), true, 'T22: 当前大区活跃动态 rule 必须免提及常驻展开');
        assert.equal(liveSection.includes('绝不可应答，亦不可窥视猫眼'), true, 'T22: 活跃 rule 的 detail 原文条款必须全量展开');
      }

      // 5. Top-32 跨量纲归一化：35 个 2.8 分人物压不垮 rule/item/event 预留席位
      {
        const candidates: WorldPackEntity[] = [];
        for (let i = 1; i <= 35; i += 1) {
          candidates.push(makeStaticEntity({
            id: `ent_char_${i}`, comment: `L1-【角色】群演${i}`, category: 'character',
            mvuNames: [`群演${i}`], aliases: [], keywords: [`群演${i}`],
          }));
        }
        for (let i = 1; i <= 3; i += 1) {
          candidates.push(makeStaticEntity({ id: `ent_rule_${i}`, comment: `L1-【规则】律条${i}`, category: 'rule', mvuNames: [`律条${i}`], aliases: [], keywords: [`律条${i}`] }));
          candidates.push(makeStaticEntity({ id: `ent_item_${i}`, comment: `L1-【道具】遗物${i}`, category: 'item', mvuNames: [`遗物${i}`], aliases: [], keywords: [`遗物${i}`] }));
        }
        for (let i = 1; i <= 2; i += 1) {
          candidates.push(makeStaticEntity({ id: `ent_event_${i}`, comment: `L1-【事件】异象${i}`, category: 'event', mvuNames: [`异象${i}`], aliases: [], keywords: [`异象${i}`] }));
        }
        const routingScores: Record<string, number> = {};
        const detailLevels: Record<string, 'full' | 'summary'> = {};
        for (const e of candidates) {
          routingScores[e.id] = e.category === 'character' ? 2.8 : 0.75;
          detailLevels[e.id] = 'summary';
        }
        const top = selectTopActivatedEntities(candidates, detailLevels, routingScores, 32);
        assert.equal(top.length, 32, 'T22: Top-32 截断必须严格返回 32 条');
        const nonCharKept = top.filter((e) => e.category !== 'character');
        assert.equal(nonCharKept.length, 8, 'T22: rule/item/event 8 席预留配额必须不被 0..3 量纲人物挤出');
      }

      // 6. Deep 导演同步后仍保留涌现动态实体的 detail 展开
      {
        const emergentState: LiveWorldState = {
          ...makeMinimalKernelState('红月城·塔下广场'),
          world: { ...makeMinimalKernelState().world, location: '红月城·塔下广场', region: '红月城' },
          worldEntities: {
            'item:锈蚀钥匙': {
              key: 'item:锈蚀钥匙', name: '锈蚀钥匙', kind: 'item', status: 'active',
              owner: '阿禾', summary: '塔顶拾得的锈蚀钥匙', detail: '钥匙齿纹呈三长两短，与塔底暗门锁孔完全吻合。',
              createdTurnId: 't1', updatedTurnId: 't1',
            },
          },
        };
        const baseCompiled: CompiledTurnContext = {
          ...makeMinimalCompiled(),
          currentRegion: '红月城',
          querySurface: '守塔人巡视塔顶',
          presentCharacterHints: ['阿禾'],
          routingScores: {},
          entityDiagnostics: [],
          memoryDiagnostics: [],
          routingMode: 'local_graph_fts',
        };
        const deepSynced = reconcileDeepDirectorCast({
          compiled: baseCompiled,
          directorSheet: {
            generatedBy: 'deep_director', sceneSummary: 'deep', presentCharacters: ['阿禾', '守塔人'],
            beats: [{ act: 1, goal: 'g', tensionOrTwist: 't', characterAgendas: [] }],
            skillDecision: { allowed: false, skillId: null, cost: 0 },
            antiComplianceNotes: [], safetyNails: [], handoffHook: 'h', targetMinChars: 300,
          },
          worldPack: t22Wp, allEntities: t22Entities, state: emergentState, meta: t22Meta,
        });
        assert.equal(deepSynced.activatedEntityIds.includes('ent_char_guard'), true, 'T22: Deep 同步必须激活合法在场角色');
        assert.equal(deepSynced.liveEntitiesText.includes('钥匙齿纹呈三长两短'), true, 'T22: Deep 同步后涌现动态实体的 detail 展开必须保留（防覆盖丢失）');
      }
      console.log('✅ T22 (V-3) 动态实体层：复合主键/防诈尸/LRU 保护/rule·item 可见性/Top-32 归一化/Deep 保 detail PASSED');
    }

    // ==================== T23 (V-3): 三作用域 METER_CHANGED / defaultValue 基准 / 防呆拦截 ====================
    {
      const t23Meta: WorldPackMeta = {
        ...makeMinimalKernelMeta(),
        id: 'test_inv_meters',
        title: '指标作用域测试世界',
        capabilities: { entityMetrics: { protagonist: true, character: true, faction: true } },
        meters: [
          { key: 'mood', label: '心境', min: -100, max: 100, defaultValue: 0 },
          { key: 'sanity', label: '理智', min: 0, max: 100, defaultValue: 100, allowChroniclerDecrease: false },
        ],
        characterMetrics: [
          { key: 'favor', label: '好感', min: 0, max: 100, defaultValue: 50 },
          { key: 'loyalty', label: '忠诚', min: 0, max: 100, defaultValue: 50, allowChroniclerDecrease: false },
        ],
        factionMetrics: [
          { key: 'prestige', label: '声望', min: 0, max: 100, defaultValue: 50 },
          { key: 'grip', label: '掌控', min: 0, max: 100, defaultValue: 50, allowChroniclerDecrease: false },
        ],
      };
      const t23State = makeMinimalKernelState('红月城·塔下广场');
      t23State.protagonist.meters = { mood: 0, sanity: 100 };
      const t23Entities: WorldPackEntity[] = [
        makeStaticEntity({
          id: 'ent_t23_guard', comment: 'L1-【角色】守塔人', category: 'character',
          mvuNames: ['守塔人'], aliases: ['塔守'], keywords: ['守塔人'],
          card: '守塔人。', content: '详卡。', region: '红月城',
        }),
        makeStaticEntity({
          id: 'ent_t23_faction', comment: 'L1-【势力】红月塔会', category: 'institution',
          mvuNames: ['红月塔会'], aliases: [], keywords: ['红月塔会'],
          card: '秘密结社。', content: '详卡。', region: '红月城',
        }),
      ];
      const t23Wp = seedWorldPack(path.join(tmpDir, 't23_wp.sqlite'), t23Meta, t23State, t23Entities, [], [
        { scenarioId: 'scenario_default', id: 'op_t23', title: '序幕', description: 'd', content: 'c', initialLocation: '红月城·塔下广场' },
      ]);
      openStores.push(t23Wp);

      // 1. protagonist 负下限指标可正常扣到负值
      const negSt = projectWorldState(t23State, [
        makeStoredEvent('e_n1', 't1', 'chronicler', { type: 'METER_CHANGED', meterKey: 'mood', delta: -30, reason: '受挫' }),
      ], { meta: t23Meta, allEntities: t23Entities });
      assert.equal(negSt.protagonist.meters.mood, -30, 'T23: 负下限指标必须允许扣至 -30（严禁钳回 0）');

      // 2. 静态角色 / 静态势力首次收到指标事件自动水合骨架，并以 defaultValue 为增量基准
      const notices: Array<{ title: string }> = [];
      const hydrateSt = projectWorldState(t23State, [
        makeStoredEvent('e_h1', 't1', 'chronicler', { type: 'METER_CHANGED', scope: 'character', target: '守塔人', meterKey: 'favor', delta: 10, reason: '示好' }),
        makeStoredEvent('e_h2', 't1', 'chronicler', { type: 'METER_CHANGED', scope: 'faction', target: '红月塔会', meterKey: 'prestige', delta: -5, reason: '声望受损' }),
      ], { meta: t23Meta, allEntities: t23Entities, onNotice: (n) => notices.push({ title: n.title }) });
      assert.equal(hydrateSt.characters['守塔人']?.metrics?.favor, 60, 'T23: 静态角色必须以 defaultValue=50 为基准承接 +10');
      assert.equal(hydrateSt.characters['守塔人']?.role, '守塔人。', 'T23: 水合骨架必须带出静态底卡身份');
      assert.equal(hydrateSt.worldEntities?.['faction:红月塔会']?.metrics?.prestige, 45, 'T23: 静态势力必须以 defaultValue=50 为基准承接 -5');

      // 3. 幻觉角色 / 势力被拒绝且触发 onNotice
      const hallucSt = projectWorldState(t23State, [
        makeStoredEvent('e_x1', 't1', 'chronicler', { type: 'METER_CHANGED', scope: 'character', target: '幻影角色', meterKey: 'favor', delta: 5 }),
        makeStoredEvent('e_x2', 't1', 'chronicler', { type: 'METER_CHANGED', scope: 'faction', target: '幻影势力', meterKey: 'prestige', delta: 5 }),
      ], { meta: t23Meta, allEntities: t23Entities, onNotice: (n) => notices.push({ title: n.title }) });
      assert.equal(hallucSt.characters['幻影角色'], undefined, 'T23: 幻觉角色的指标事件必须被拒绝');
      assert.equal(Object.keys(hallucSt.worldEntities || {}).length, 0, 'T23: 幻觉势力的指标事件必须被拒绝且不得新建实体');
      assert.equal(notices.filter((n) => n.title.includes('不存在角色')).length, 1, 'T23: 幻觉角色必须触发 onNotice');
      assert.equal(notices.filter((n) => n.title.includes('不存在势力')).length, 1, 'T23: 幻觉势力必须触发 onNotice');

      // 4. sanitizeRawDomainEvent 防呆：未知 target 拒绝 / 已知角色推断 scope / 非主角剥离专属字段
      const charCanon = new EntityCanonicalizer({ entities: t23Entities, state: t23State });
      const weCanon = new WorldEntityCanonicalizer({ entities: t23Entities, state: t23State });
      const sanitizeHint = { protagonistName: '阿禾', charCanonicalizer: charCanon, weCanonicalizer: weCanon };
      assert.equal(
        sanitizeRawDomainEvent({ type: 'METER_CHANGED', target: '完全不存在的路人', meterKey: 'favor', delta: 3 }, sanitizeHint),
        null,
        'T23: 缺 scope 且带未知非主角 target 的 METER_CHANGED 必须返回 null（严禁静默落到主角槽位）',
      );
      const inferred = sanitizeRawDomainEvent({
        type: 'METER_CHANGED', target: '守塔人', meterKey: 'favor', delta: 3,
        health: '轻伤', rankTitle: '塔守长', currentFocus: '巡视',
      }, sanitizeHint) as Record<string, unknown>;
      assert.equal(inferred?.scope, 'character', 'T23: 命中已知角色必须自动推断 scope=character');
      assert.equal(inferred?.health, undefined, 'T23: 非 protagonist 作用域必须剥离 health');
      assert.equal(inferred?.rankTitle, undefined, 'T23: 非 protagonist 作用域必须剥离 rankTitle');
      assert.equal(inferred?.currentFocus, undefined, 'T23: 非 protagonist 作用域必须剥离 currentFocus');

      // 5. allowChroniclerDecrease === false 在三作用域均拦截场记负数 delta 与向下 setValue
      const guardSt = projectWorldState(t23State, [
        makeStoredEvent('e_g1', 't1', 'chronicler', { type: 'METER_CHANGED', meterKey: 'sanity', delta: -10, reason: '冲击' }),
        makeStoredEvent('e_g2', 't2', 'chronicler', { type: 'METER_CHANGED', meterKey: 'sanity', setValue: 50, reason: '压低' }),
        makeStoredEvent('e_g3', 't3', 'chronicler', { type: 'METER_CHANGED', scope: 'character', target: '守塔人', meterKey: 'loyalty', delta: -5 }),
        makeStoredEvent('e_g4', 't3', 'chronicler', { type: 'METER_CHANGED', scope: 'faction', target: '红月塔会', meterKey: 'grip', delta: -5 }),
        makeStoredEvent('e_g5', 't4', 'user_edit', { type: 'METER_CHANGED', meterKey: 'sanity', delta: -10, reason: '人工校准' }),
      ], { meta: t23Meta, allEntities: t23Entities });
      assert.equal(guardSt.protagonist.meters.sanity, 90, 'T23: 场记禁降槽必须拦截负数 delta 与向下 setValue（仅 user_edit 可降）');
      assert.equal(guardSt.characters['守塔人']?.metrics?.loyalty, 50, 'T23: character 作用域禁降槽必须拦截场记负数 delta');
      assert.equal(guardSt.worldEntities?.['faction:红月塔会']?.metrics?.['grip'], 50, 'T23: faction 作用域禁降槽必须拦截场记负数 delta');
      const limitedMeta: WorldPackMeta = {
        ...t23Meta,
        meters: [...t23Meta.meters,
          { key: 'drive', label: '动力', min: 0, max: 100, defaultValue: 50, maxIncreasePerTurn: 6, maxDecreasePerTurn: 4 },
          { key: 'favor', label: '主角好感', min: 0, max: 100, defaultValue: 50, maxIncreasePerTurn: 2 },
        ],
        characterMetrics: (t23Meta.characterMetrics || []).map((m) => m.key === 'favor' ? { ...m, maxIncreasePerTurn: 2 } : m),
        factionMetrics: (t23Meta.factionMetrics || []).map((m) => m.key === 'prestige' ? { ...m, maxDecreasePerTurn: 2 } : m),
      };
      const turnLimitState = makeMinimalKernelState('红月城·塔下广场');
      turnLimitState.protagonist.meters = { mood: 0, sanity: 100, drive: 50 };
      const limitedSt = projectWorldState(turnLimitState, [
        makeStoredEvent('l1', 't1', 'chronicler', { type: 'METER_CHANGED', meterKey: 'drive', delta: 5 }),
        makeStoredEvent('l2', 't1', 'chronicler', { type: 'METER_CHANGED', meterKey: 'drive', setValue: 60 }),
        makeStoredEvent('l3', 't1', 'chronicler', { type: 'METER_CHANGED', meterKey: 'drive', delta: 9 }),
        makeStoredEvent('l4', 't2', 'chronicler', { type: 'METER_CHANGED', meterKey: 'drive', delta: 9 }),
        makeStoredEvent('l5', 't2', 'chronicler', { type: 'METER_CHANGED', meterKey: 'drive', delta: -20 }),
        makeStoredEvent('l6', 't2', 'chronicler', { type: 'METER_CHANGED', meterKey: 'drive', setValue: 30 }),
        makeStoredEvent('l7', 't3', 'user_edit', { type: 'METER_CHANGED', meterKey: 'drive', delta: 50 }),
        makeStoredEvent('l8', 't3', 'system_rule', { type: 'METER_CHANGED', meterKey: 'drive', delta: -50 }),
        makeStoredEvent('l9', 't3', 'chronicler', { type: 'METER_CHANGED', meterKey: 'drive', delta: -50, skillId: 'skill_drain' }),
      ], { meta: limitedMeta, allEntities: t23Entities });
      assert.equal(limitedSt.protagonist.meters.drive, 0, 'T23: 单轮增/减预算必须跨 delta 与 setValue 累计，user_edit/system_rule/skillId 豁免');
      const scopedLimitSt = projectWorldState(turnLimitState, [
        makeStoredEvent('sl1', 't1', 'chronicler', { type: 'METER_CHANGED', scope: 'character', target: '守塔人', meterKey: 'favor', delta: 2 }),
        makeStoredEvent('sl2', 't1', 'chronicler', { type: 'METER_CHANGED', scope: 'character', target: '守塔人', meterKey: 'favor', delta: 2 }),
        makeStoredEvent('sl3', 't1', 'chronicler', { type: 'METER_CHANGED', scope: 'character', target: '阿禾', meterKey: 'favor', delta: 2 }),
        makeStoredEvent('sl4', 't1', 'chronicler', { type: 'METER_CHANGED', scope: 'character', target: '阿禾', meterKey: 'favor', delta: 2 }),
        makeStoredEvent('sl5', 't1', 'chronicler', { type: 'METER_CHANGED', scope: 'faction', target: '红月塔会', meterKey: 'prestige', delta: -2 }),
        makeStoredEvent('sl6', 't1', 'chronicler', { type: 'METER_CHANGED', scope: 'faction', target: '红月塔会', meterKey: 'prestige', delta: -2 }),
      ], { meta: limitedMeta, allEntities: t23Entities });
      assert.equal(scopedLimitSt.characters['守塔人']?.metrics?.favor, 52, 'T23: 角色作用域必须累计限幅');
      assert.equal(scopedLimitSt.protagonist.meters.favor, 52, 'T23: character 主角别名分支必须复用主角槽限幅');
      assert.equal(scopedLimitSt.worldEntities?.['faction:红月塔会']?.metrics?.prestige, 48, 'T23: 势力作用域必须累计限幅');
      const patchParsed = WorldPackMetaPatchSchema.parse({ meters: [{ key: 'drive', label: '动力', maxIncreasePerTurn: null, maxDecreasePerTurn: '' }] });
      const clearedMeter = mergeWorldPackMetaPatch(limitedMeta, patchParsed as unknown as Partial<WorldPackMeta>).meters.find((m) => m.key === 'drive');
      assert.equal(clearedMeter?.maxIncreasePerTurn, undefined, 'T23: null 清空必须删除单轮增幅键');
      assert.equal(clearedMeter?.maxDecreasePerTurn, undefined, 'T23: 空串清空必须删除单轮减幅键');
      assert.ok(lintWorldPack({ meta: { ...limitedMeta, meters: [{ key: 'bad', label: '坏指标', maxIncreasePerTurn: -1 }] }, scenarios: [{ id: 'scenario_default', title: '默认场景', description: '', initialState: t23State }], entities: t23Entities, relations: [], openings: [] }).errors.some((i) => i.code === 'INVALID_METER_TURN_LIMIT'), 'T23: 非法单轮限幅必须被 Linter 拦截');
      console.log('✅ T23 (V-3) 三作用域 METER_CHANGED：负下限/水合基准/幻觉拦截/sanitize 防呆/禁降护栏 PASSED');
    }

    // ==================== T24 (V-3): CustomModuleDef 权限/校验 / KV Cache 分层 / Widget SDK 透传 ====================
    {
      const t24Meta: WorldPackMeta = {
        ...makeMinimalKernelMeta(),
        id: 'test_inv_modules',
        title: '自定义模块测试世界',
        capabilities: {
          regions: true,
          worldEntities: { enabled: true, kinds: ['place', 'faction', 'item', 'rule'] },
          entityMetrics: { protagonist: true, character: true, faction: true },
        },
        meters: [{ key: 'spirit', label: '灵力', min: 0, max: 100, defaultValue: 30 }],
        characterMetrics: [{ key: 'favor', label: '好感', min: 0, max: 100, defaultValue: 50 }],
        factionMetrics: [{ key: 'prestige', label: '声望', min: 0, max: 100, defaultValue: 50 }],
        regions: [{ id: 'r_moon', name: '红月城', aliases: ['红月城'] }],
        customModules: [
          {
            id: 'mod_core', label: '炼丹炉', schema: 'metric_map',
            fields: [
              { key: 'heat', label: '炉温', min: 0, max: 100, defaultValue: 20 },
              { key: 'charge', label: '充能', defaultValue: 0, chroniclerWrite: 'increase_only' },
            ],
            chroniclerRule: '仅当正文提及炼丹时更新炉温。',
            writerRule: '炉温高低直接影响丹药成色与人物决策。',
          },
          {
            id: 'mod_kv', label: '密录', schema: 'kv_map',
            fields: [{ key: 'mood', label: '心情', defaultValue: '平和' }],
            chroniclerRule: '记录主角心情变化。', maxEntries: 2,
          },
          { id: 'mod_items', label: '行囊', schema: 'item_list', chroniclerRule: '记录获得与消耗的道具。', maxEntries: 2 },
          {
            id: 'mod_dungeon', label: '副本巡查表', schema: 'kv_map',
            fields: [{ key: 'patrol', label: '巡查', defaultValue: '未开始' }],
            chroniclerRule: '仅在副本内更新巡查进度。', activeWhen: { requiredRegions: ['红月城'] },
          },
        ],
      };
      const t24State = makeMinimalKernelState('山间木屋');
      t24State.protagonist.meters = { spirit: 30 };
      const t24Entities: WorldPackEntity[] = [
        makeStaticEntity({
          id: 'ent_t24_pill', comment: 'L1-【道具】丹炉', category: 'item',
          mvuNames: ['丹炉'], aliases: [], keywords: ['丹炉'],
          card: '炼丹炉。', content: '详卡。', region: '通用',
        }),
      ];
      const t24Wp = seedWorldPack(path.join(tmpDir, 't24_wp.sqlite'), t24Meta, t24State, t24Entities, [], [
        { scenarioId: 'scenario_default', id: 'op_t24', title: '序幕', description: 'd', content: 'c', initialLocation: '山间木屋' },
      ]);
      openStores.push(t24Wp);

      // 1. 三种扁平模块投影：白名单 / 默认基准 / 钳制 / readonly / increase_only / LRU / 错 op / 休眠拦截
      const modNotices: Array<{ title: string }> = [];
      const modSt = projectWorldState(t24State, [
        makeStoredEvent('m1', 't1', 'chronicler', { type: 'MODULE_UPDATED', moduleId: 'mod_kv', op: 'set', key: 'ghost', value: '入侵' }),
        makeStoredEvent('m2', 't1', 'chronicler', { type: 'MODULE_UPDATED', moduleId: 'mod_kv', op: 'set', key: 'mood', value: '低落' }),
        makeStoredEvent('m3', 't1', 'chronicler', { type: 'MODULE_UPDATED', moduleId: 'mod_kv', op: 'delta', key: 'mood', delta: 1 }),
        makeStoredEvent('m4', 't1', 'chronicler', { type: 'MODULE_UPDATED', moduleId: 'mod_core', op: 'delta', key: 'heat', delta: -50 }),
        makeStoredEvent('m5', 't1', 'chronicler', { type: 'MODULE_UPDATED', moduleId: 'mod_core', op: 'set', key: 'heat', value: 999 }),
        makeStoredEvent('m6', 't1', 'chronicler', { type: 'MODULE_UPDATED', moduleId: 'mod_core', op: 'delta', key: 'charge', delta: -5 }),
        makeStoredEvent('m7', 't1', 'user_edit', { type: 'MODULE_UPDATED', moduleId: 'mod_core', op: 'delta', key: 'charge', delta: 8 }),
        makeStoredEvent('m8', 't1', 'chronicler', { type: 'MODULE_UPDATED', moduleId: 'mod_items', op: 'upsert', key: '甲', detail: '第一件' }),
        makeStoredEvent('m9', 't1', 'chronicler', { type: 'MODULE_UPDATED', moduleId: 'mod_items', op: 'upsert', key: '乙', detail: '第二件' }),
        makeStoredEvent('m10', 't1', 'chronicler', { type: 'MODULE_UPDATED', moduleId: 'mod_items', op: 'upsert', key: '丙', detail: '第三件' }),
        makeStoredEvent('m11', 't1', 'chronicler', { type: 'MODULE_UPDATED', moduleId: 'mod_dungeon', op: 'set', key: 'patrol', value: '已巡查' }),
        makeStoredEvent('m12', 't1', 'user_edit', { type: 'MODULE_UPDATED', moduleId: 'mod_dungeon', op: 'set', key: 'patrol', value: '人工记录' }),
      ], { meta: t24Meta, allEntities: t24Entities, onNotice: (n) => modNotices.push({ title: n.title }) });
      assert.equal(kvEntriesOf(modSt, 'mod_kv').ghost, undefined, 'T24: kv_map 白名单必须拦截未声明字段');
      assert.equal(kvEntriesOf(modSt, 'mod_kv').mood, '低落', 'T24: kv_map 合法字段必须正常落值');
      assert.equal(metricValuesOf(modSt, 'mod_core').heat, 100, 'T24: metric_map 必须按 [min,max] 钳制（999→100）');
      assert.equal(metricValuesOf(modSt, 'mod_core').charge, 8, 'T24: increase_only 必须拦截场记降值但放行 user_edit 增长');
      const modItems = moduleItemsOf(modSt, 'mod_items');
      assert.equal(modItems.length, 2, 'T24: item_list maxEntries=2 必须裁切至 2 条');
      assert.deepEqual(modItems.map((i) => i.name), ['乙', '丙'], 'T24: item_list LRU 必须保留最新两条');
      assert.equal(kvEntriesOf(modSt, 'mod_dungeon').patrol, '人工记录', 'T24: 休眠模块必须拦截 chronicler 写入但放行 user_edit');
      assert.equal(modNotices.length, 3, 'T24: 三类 chronicler 拦截（白名单/错 op/休眠）必须逐一上报 onNotice');
      assert.equal(modNotices.some((n) => n.title.includes('未在白名单声明')), true, 'T24: 白名单拦截必须上报');
      assert.equal(modNotices.some((n) => n.title.includes('不兼容操作')), true, 'T24: 错 op 拦截必须上报');
      assert.equal(modNotices.some((n) => n.title.includes('休眠模块')), true, 'T24: 休眠模块拦截必须上报');

      // 2. 活跃模块仅入 Pass 2 L2 热区与 Pass 3 user；休眠模块 0 字；Pass 3 system 字节稳定
      const s24 = new SaveStore(path.join(tmpDir, 't24.sqlite'));
      openStores.push(s24);
      try {
        const { rootTurn } = s24.initNewSave({
          id: 't24', title: 't24', worldPackId: t24Meta.id, presetId: preset.id,
          openingId: 'op_t24', openingProse: '序幕', initialState: t24State,
        });
        const compiled24 = await runPass0Compiler({
          worldPack: t24Wp, meta: t24Meta, saveStore: s24, state: t24State,
          lineageTurns: [rootTurn], actionIntent: { text: '查看丹炉' },
          l1WindowTurnIds: new Set([rootTurn.id]),
          routerProviderOverride: 'local_graph_fts', queryRewriteModeOverride: 'off',
        });
        assert.equal(compiled24.activeCustomModuleIds.includes('mod_core'), true, 'T24: 无 activeWhen 模块必须默认活跃');
        assert.equal(compiled24.activeCustomModuleIds.includes('mod_dungeon'), false, 'T24: activeWhen 不满足的模块必须休眠');
        const assembled24 = assemblePass2WriterPrompt({
          meta: t24Meta, constantEntities: [], preset, presetEngine, state: t24State,
          l2Volumes: [], windowTurns: [rootTurn], compiled: compiled24,
          directorSheet: {
            generatedBy: 'turbo_deterministic', sceneSummary: 's', presentCharacters: ['阿禾'],
            beats: [{ act: 1, goal: 'g', tensionOrTwist: 't', characterAgendas: [] }],
            skillDecision: { allowed: false, skillId: null, cost: 0 },
            antiComplianceNotes: [], safetyNails: [], handoffHook: 'h', targetMinChars: 300,
          },
          actionIntent: { text: '查看丹炉' },
        });
        const l0Text = assembled24.systemBlocks[0].text;
        assert.equal(l0Text.includes('炼丹炉'), false, 'T24: 活跃自定义模块严禁进入 Pass 2 L0_cold');
        assert.equal(l0Text.includes('炉温'), false, 'T24: 模块实时状态严禁进入 Pass 2 L0_cold');
        const hotMsg = String(assembled24.messages[assembled24.messages.length - 1].content);
        assert.equal(hotMsg.includes('<custom_modules>'), true, 'T24: 活跃模块必须注入 Pass 2 L2 热区');
        assert.equal(hotMsg.includes('炼丹炉'), true, 'T24: L2 热区必须包含活跃模块标签');
        const flat24 = flattenPromptText([assembled24]);
        assert.equal(flat24.includes('副本巡查表'), false, 'T24: 休眠模块在 Pass 2 Prompt 中必须 0 字出现');

        const captureCall = (sink: { system: string; user: string }) =>
          (async (req: { system: Array<{ text: string }>; messages: Array<{ content: string }> }) => {
            sink.system = req.system.map((b) => b.text).join('\n');
            sink.user = req.messages.map((m) => m.content).join('\n');
            return {
              data: { floorMemory: { summary: '阿禾查看丹炉，记录炉温与充能。' }, events: [], nextOptions: [{ dimension: '探查', label: '查看', actionText: '查看丹炉', hint: '甲乙丙丁戊己庚辛壬癸'.repeat(4) }] },
              rawText: '{}',
              usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheCreateTokens: 0 },
              latencyMs: 1,
            };
          }) as never;
        const sinkA = { system: '', user: '' };
        const sinkB = { system: '', user: '' };
        const chroniclerSheet = {
          generatedBy: 'turbo_deterministic' as const, sceneSummary: 's', presentCharacters: ['阿禾'],
          beats: [{ act: 1, goal: 'g', tensionOrTwist: 't', characterAgendas: [] }],
          skillDecision: { allowed: false, skillId: null, cost: 0 },
          antiComplianceNotes: [], safetyNails: [], handoffHook: 'h', targetMinChars: 300,
        };
        const resultA = await runChroniclerAndOptions({
          meta: t24Meta, allEntities: t24Entities, currentRegion: '', preset, presetEngine,
          state: { ...t24State, openLoops: [{ loopId: 'loop_due', kind: 'clue', title: '到期线索', detail: '旧物出现', status: 'open', triggerAfterDay: 0, createdTurnId: 't0', updatedTurnId: 't0' }], modules: { mod_core: { kind: 'metric_map', values: { heat: 20, charge: 0 } } } },
          actionIntent: { text: '查看丹炉' }, directorSheet: chroniclerSheet,
          proseText: '阿禾查看丹炉。', presentHints: ['阿禾'], recentArcTags: [],
          deps: { callAnthropicJson: captureCall(sinkA) },
        });
        await runChroniclerAndOptions({
          meta: t24Meta, allEntities: t24Entities, currentRegion: '', preset, presetEngine,
          state: { ...t24State, modules: { mod_core: { kind: 'metric_map', values: { heat: 88, charge: 3 } } } },
          actionIntent: { text: '查看丹炉' }, directorSheet: chroniclerSheet,
          proseText: '阿禾查看丹炉。', presentHints: ['阿禾'], recentArcTags: [],
          deps: { callAnthropicJson: captureCall(sinkB) },
        });
        assert.equal(sinkA.system, sinkB.system, 'T24: Pass 3 system 必须随模块状态变化保持字节稳定（前缀缓存不被击穿）');
        assert.equal(sinkA.system.includes('炼丹炉'), false, 'T24: 模块实时状态严禁进入 Pass 3 system');
        assert.equal(sinkA.user.includes('炼丹炉'), true, 'T24: 活跃模块快照必须进入 Pass 3 user');
        assert.equal(sinkA.user.includes('"heat":20'), true, 'T24: Pass 3 user 必须携带模块当前值');
        assert.equal(sinkB.user.includes('"heat":88'), true, 'T24: Pass 3 user 必须随模块状态动态更新');
        assert.equal(`${sinkA.user}\n${sinkB.user}`.includes('副本巡查表'), false, 'T24: 休眠模块在 Pass 3 user 中必须 0 字出现');
        assert.equal(sinkA.user.includes('选项策划伏笔与指令') && sinkA.user.includes('到期线索'), true, 'T24: 到期伏笔必须进入 Pass 3 user 选项策划段');
        assert.equal(sinkA.system.includes('到期线索'), false, 'T24: 动态伏笔严禁污染 Pass 3 system 缓存');
        assert.equal(resultA.options[0]?.hint, '甲乙丙丁戊己庚辛壬癸'.repeat(4).slice(0, 30), 'T24: nextOptions hint 必须安全截断到 30 字');
      } finally {
        s24.close();
      }

      // 3. buildWidgetSnapshot 透传 capabilities / 指标 / 模块 / worldEntities / modules / directiveStates
      const widgetState: LiveWorldState = {
        ...t24State,
        characters: {
          守塔人: {
            status: '活跃', role: '守塔人', attitude: '友好', delta: '初识',
            tier: 'vip',
            cse: { core: '沉静', adaptive: '缜密', situational: '观望' },
            directedStances: {}, cseHistory: [], metrics: { favor: 60 },
          },
        },
        worldEntities: {
          'place:炼丹房': {
            key: 'place:炼丹房', name: '炼丹房', kind: 'place', status: 'active',
            region: '山间木屋', summary: '后间丹房', createdTurnId: 't1', updatedTurnId: 't1',
          },
        },
        modules: { mod_core: { kind: 'metric_map', values: { heat: 66, charge: 2 } } },
        directiveStates: { dir_widget: { status: 'fired', turnId: 't1' } },
      };
      const snap = buildWidgetSnapshot({
        saveId: 'sv_widget', saveTitle: '微件测试', headTurnId: 'turn_x', streaming: false,
        worldPackMeta: t24Meta, state: widgetState, latestTurn: null, latestEvents: [],
        formatEventBadge: () => 'badge', theme: resolveUiTheme(),
      });
      assert.deepEqual(snap.worldPack.capabilities, t24Meta.capabilities, 'T24: 快照必须透传 capabilities');
      assert.deepEqual(snap.worldPack.characterMetrics, t24Meta.characterMetrics, 'T24: 快照必须透传 characterMetrics');
      assert.deepEqual(snap.worldPack.factionMetrics, t24Meta.factionMetrics, 'T24: 快照必须透传 factionMetrics');
      assert.deepEqual(snap.worldPack.customModules, t24Meta.customModules, 'T24: 快照必须透传 customModules');
      assert.equal(snap.state.worldEntities?.['place:炼丹房']?.name, '炼丹房', 'T24: 快照必须透传 state.worldEntities');
      assert.equal(snap.state.modules?.['mod_core']?.kind, 'metric_map', 'T24: 快照必须透传 state.modules');
      assert.equal(snap.state.directiveStates?.['dir_widget']?.status, 'fired', 'T24: 快照必须透传 state.directiveStates');
      console.log('✅ T24 (V-3) CustomModuleDef 权限校验 + Pass2/Pass3 缓存分层 + Widget SDK 快照透传 PASSED');
    }

    // ==================== T25 (V-4): ConditionSpec 四作用域 + anyOf + parseTriggersSafe + always 降落 L2 ====================
    {
      const t25Meta: WorldPackMeta = {
        ...makeMinimalKernelMeta(),
        id: 'test_inv_cond',
        title: '条件核测试世界',
        capabilities: {
          storyPhases: true,
          regions: true,
          worldEntities: { enabled: true, kinds: ['place', 'faction', 'item', 'rule'] },
          entityMetrics: { protagonist: true, character: true, faction: true },
          directives: true,
        },
        meters: [
          { key: 'sanity', label: '理智', min: 0, max: 100, defaultValue: 100 },
          { key: 'spirit', label: '灵力', min: 0, max: 100, defaultValue: 80 },
        ],
        characterMetrics: [
          { key: 'favor', label: '好感', min: 0, max: 100, defaultValue: 50 },
          { key: 'loyalty', label: '忠诚', min: 0, max: 100, defaultValue: 50 },
        ],
        factionMetrics: [
          { key: 'prestige', label: '声望', min: 0, max: 100, defaultValue: 50 },
          { key: 'grip', label: '掌控', min: 0, max: 100, defaultValue: 50 },
        ],
        regions: [{ id: 'r_moon', name: '红月城', aliases: ['红月城'] }],
        customModules: [
          { id: 'mod_kv', label: '密录', schema: 'kv_map', fields: [{ key: 'mood', label: '心情', defaultValue: '平和' }], chroniclerRule: '记录心情。' },
          { id: 'mod_metric', label: '丹炉', schema: 'metric_map', fields: [{ key: 'heat', label: '炉温', min: 0, max: 100, defaultValue: 15 }], chroniclerRule: '记录炉温。' },
          { id: 'mod_items', label: '行囊', schema: 'item_list', chroniclerRule: '记录道具。' },
        ],
        storyDirectives: [
          { id: 'dir_a', title: '血月预警', kind: 'condition_rule', lifecycle: 'once', condition: { metricChecks: [{ scope: 'protagonist', key: 'sanity', op: 'lt', value: 50 }] }, instruction: '血月临近，守则生效。' },
        ],
      };
      const t25State: LiveWorldState = {
        ...makeMinimalKernelState('红月城·塔下广场'),
        world: {
          phase: 2, phaseName: '第二阶段', scriptState: '探查',
          eraDate: '红月历·第三夜', elapsedDays: 10, elapsedYears: 0,
          location: '红月城·塔下广场', region: '红月城', weather: '红月高悬',
        },
        protagonist: { name: '阿禾', baseAge: 17, age: 17, meters: { sanity: 40 }, currentFocus: '压制躁动' },
        characters: {
          守塔人: {
            status: '活跃', role: '守塔人', attitude: '审视', delta: '监视阿禾',
            tier: 'vip',
            cse: { core: '缄默', adaptive: '审慎', situational: '戒备' },
            directedStances: {}, cseHistory: [], metrics: { favor: 70 },
          },
        },
        worldEntities: {
          'item:锈蚀钥匙': {
            key: 'item:锈蚀钥匙', name: '锈蚀钥匙', kind: 'item', status: 'active',
            owner: '阿禾', count: 1, summary: '塔顶拾得的钥匙', createdTurnId: 't1', updatedTurnId: 't1',
          },
          'faction:红月塔会': {
            key: 'faction:红月塔会', name: '红月塔会', kind: 'faction', status: 'active',
            region: '红月城', summary: '秘密结社', metrics: { prestige: 30 },
            createdTurnId: 't1', updatedTurnId: 't1',
          },
        },
        buckets: { plot: { 局势: '紧张' } },
        modules: {
          mod_kv: { kind: 'kv_map', entries: { mood: '低落' } },
          mod_items: { kind: 'item_list', items: [{ name: '提灯', detail: '黄铜提灯', count: 2 }] },
        },
        directiveStates: { dir_a: { status: 'fired', turnId: 't1' } },
      };
      const t25Entities: WorldPackEntity[] = [
        makeStaticEntity({
          id: 'ent_t25_guard', comment: 'L1-【角色】守塔人', category: 'character',
          mvuNames: ['守塔人'], aliases: [], keywords: ['守塔人'],
          card: '守塔人。', content: '详卡。', region: '红月城',
        }),
        makeStaticEntity({
          id: 'ent_t25_always', comment: 'L1-【角色】塔灵', category: 'character',
          mvuNames: ['塔灵'], aliases: [], keywords: ['塔灵'],
          card: '塔灵，红月塔的守护意志。', content: '详卡：仅在理智濒危时显现的低语者。',
          activationPolicy: 'always', directoryVisibility: 'always', region: '红月城',
          triggers: { metricChecks: [{ scope: 'protagonist', key: 'sanity', op: 'lt', value: 50 }] },
        }),
      ];

      // 1. evaluateConditionSpec 全字段覆盖（四作用域 + defaultValue 回退 + anyOf）
      const evalCtx = { state: t25State, currentRegion: '红月城', meta: t25Meta, allEntities: t25Entities };
      const fullSpec: ConditionSpec = {
        minElapsedDays: 5,
        maxElapsedDays: 20,
        minPhase: 2,
        maxPhase: 3,
        requiredRegions: ['红月城'],
        requiredBucketMatches: [{ bucketKey: 'plot', includes: '紧张' }],
        metricChecks: [
          { scope: 'protagonist', key: 'sanity', op: 'lt', value: 50 },
          { scope: 'protagonist', key: 'spirit', op: 'gte', value: 50 },
          { scope: 'character', target: '守塔人', key: 'favor', op: 'gte', value: 60 },
          { scope: 'character', target: '守塔人', key: 'loyalty', op: 'gte', value: 40 },
          { scope: 'faction', target: '红月塔会', key: 'prestige', op: 'lte', value: 40 },
          { scope: 'faction', target: '红月塔会', key: 'grip', op: 'gte', value: 40 },
          { scope: 'module', target: 'mod_metric', key: 'heat', op: 'gte', value: 10 },
        ],
        moduleKvChecks: [{ moduleId: 'mod_kv', key: 'mood', includes: '低落' }],
        moduleListChecks: [{ moduleId: 'mod_items', itemName: '提灯', minCount: 2 }],
        characterChecks: [{ name: '守塔人', status: '活跃' }],
        worldEntityChecks: [{ name: '锈蚀钥匙', kind: 'item', status: 'active', owner: '阿禾', minCount: 1 }],
        requiredDirectivesFired: ['dir_a'],
      };
      const fullRes = evaluateConditionSpec(fullSpec, evalCtx);
      assert.equal(fullRes.matched, true, `T25: 全字段 ConditionSpec 必须全部命中（失败项：${fullRes.failedChecks.join(';')}）`);
      const negRes = evaluateConditionSpec({ metricChecks: [{ scope: 'protagonist', key: 'sanity', op: 'gte', value: 90 }] }, evalCtx);
      assert.equal(negRes.matched, false, 'T25: 不满足的指标阈值必须判负');
      assert.equal(negRes.failedChecks.some((c) => c.includes('sanity=40')), true, 'T25: 失败原因必须带出实际值与阈值差值');
      const anyOfOk = evaluateConditionSpec({
        anyOf: [
          { requiredRegions: ['江南'] },
          { metricChecks: [{ scope: 'protagonist', key: 'sanity', op: 'lt', value: 50 }] },
        ],
      }, evalCtx);
      assert.equal(anyOfOk.matched, true, 'T25: 深度 1 anyOf 任一分支命中必须整体判真');
      const anyOfBad = evaluateConditionSpec({
        anyOf: [{ requiredRegions: ['江南'] }, { metricChecks: [{ scope: 'protagonist', key: 'sanity', op: 'gte', value: 90 }] }],
      }, evalCtx);
      assert.equal(anyOfBad.matched, false, 'T25: anyOf 全部分支失败必须判负');
      assert.equal(anyOfBad.failedChecks.some((c) => c.startsWith('anyOf[')), true, 'T25: anyOf 失败必须标注分支序号');
      const exclRes = evaluateConditionSpec({ excludedDirectivesFired: ['dir_a'] }, evalCtx);
      assert.equal(exclRes.matched, false, 'T25: excludedDirectivesFired 命中已触发指令必须判负');
      const ghostDirRes = evaluateConditionSpec({ requiredDirectivesFired: ['dir_ghost'] }, evalCtx);
      assert.equal(ghostDirRes.matched, false, 'T25: requiredDirectivesFired 引用未触发指令必须判负');

      // 2. parseTriggersSafe 无损回读仅含新字段的 triggers
      const t25Wp = seedWorldPack(path.join(tmpDir, 't25_wp.sqlite'), t25Meta, t25State, t25Entities, [], [
        { scenarioId: 'scenario_default', id: 'op_t25', title: '序幕', description: 'd', content: 'c', initialLocation: '红月城·塔下广场' },
      ]);
      openStores.push(t25Wp);
      const newFieldTriggers: ConditionSpec = {
        metricChecks: [{ scope: 'faction', target: '红月塔会', key: 'prestige', op: 'lte', value: 20 }],
        worldEntityChecks: [{ name: '锈蚀钥匙', kind: 'item', owner: '阿禾' }],
        requiredDirectivesFired: ['dir_a'],
      };
      t25Wp.upsertEntity(makeStaticEntity({
        id: 'ent_t25_newtrig', comment: 'L1-【势力】塔会暗桩', category: 'institution',
        mvuNames: ['塔会暗桩'], aliases: [], keywords: ['塔会暗桩'],
        card: '暗桩。', content: '详卡。', region: '红月城',
        triggers: newFieldTriggers,
      }));
      const reloaded = t25Wp.listEntities().find((e) => e.id === 'ent_t25_newtrig');
      assert.deepEqual(reloaded?.triggers, newFieldTriggers, 'T25: parseTriggersSafe 必须无损回读仅含 ConditionSpec 新字段的 triggers');
      const gateRes = evaluateConditionSpec(reloaded?.triggers, evalCtx);
      assert.equal(gateRes.matched, false, 'T25: 回读 triggers 必须可正常求值（当前声望 30 不满足 <=20）');

      // 3. always 易变条件降落 L2 热区：L0 逐字节恒等 + 满足条件时进 dynamic_constant_entities
      const s25 = new SaveStore(path.join(tmpDir, 't25.sqlite'));
      openStores.push(s25);
      try {
        const { rootTurn } = s25.initNewSave({
          id: 't25', title: 't25', worldPackId: t25Meta.id, presetId: preset.id,
          openingId: 'op_t25', openingProse: '序幕', initialState: t25State,
        });
        const t25Turn = s25.appendTurn({
          parentId: rootTurn.id, userInput: '压低躁动', actionIntent: null,
          proseText: '阿禾按住太阳穴，塔灵低语若隐若现。',
          directorSheet: null, activatedLoreIds: [], metrics: {},
        });
        const hotState: LiveWorldState = { ...t25State, protagonist: { ...t25State.protagonist, meters: { sanity: 40 } } };
        const coldState: LiveWorldState = { ...t25State, protagonist: { ...t25State.protagonist, meters: { sanity: 90 } } };
        const frameHot = buildSharedContextFrame({ saveStore: s25, worldPack: t25Wp, targetTurnId: t25Turn.id });
        const frameCold = buildSharedContextFrame({ saveStore: s25, worldPack: t25Wp, targetTurnId: t25Turn.id });
        // 同一存档同一回合，帧内实体分流与状态无关（always 均通过 constant 准入门），仅渲染门控随状态变化
        assert.equal(
          frameHot.demotedAlwaysEntities.some((e) => e.id === 'ent_t25_always'),
          true,
          'T25: 含易变条件的 always 实体必须被分流进 demotedAlwaysEntities',
        );
        assert.equal(
          frameHot.constantEntities.some((e) => e.id === 'ent_t25_always'),
          false,
          'T25: 含易变条件的 always 实体必须移出 constantEntities（不驻 L0）',
        );
        const compiledHot = await runPass0Compiler({
          worldPack: t25Wp, meta: t25Meta, saveStore: s25, state: hotState,
          lineageTurns: [rootTurn, t25Turn], actionIntent: { text: '压低躁动' },
          l1WindowTurnIds: new Set([t25Turn.id]),
          routerProviderOverride: 'local_graph_fts', queryRewriteModeOverride: 'off',
        });
        const compiledCold = await runPass0Compiler({
          worldPack: t25Wp, meta: t25Meta, saveStore: s25, state: coldState,
          lineageTurns: [rootTurn, t25Turn], actionIntent: { text: '压低躁动' },
          l1WindowTurnIds: new Set([t25Turn.id]),
          routerProviderOverride: 'local_graph_fts', queryRewriteModeOverride: 'off',
        });
        const sheetT25 = {
          generatedBy: 'turbo_deterministic' as const, sceneSummary: 's', presentCharacters: ['阿禾'],
          beats: [{ act: 1, goal: 'g', tensionOrTwist: 't', characterAgendas: [] }],
          skillDecision: { allowed: false, skillId: null, cost: 0 },
          antiComplianceNotes: [], safetyNails: [], handoffHook: 'h', targetMinChars: 300,
        };
        const p2Hot = assemblePass2WriterPrompt({
          meta: t25Meta, constantEntities: frameHot.constantEntities, demotedAlwaysEntities: frameHot.demotedAlwaysEntities,
          preset, presetEngine, state: hotState, l2Volumes: [], windowTurns: [rootTurn, t25Turn],
          compiled: compiledHot, directorSheet: sheetT25, actionIntent: { text: '压低躁动' },
        });
        const p2Cold = assemblePass2WriterPrompt({
          meta: t25Meta, constantEntities: frameCold.constantEntities, demotedAlwaysEntities: frameCold.demotedAlwaysEntities,
          preset, presetEngine, state: coldState, l2Volumes: [], windowTurns: [rootTurn, t25Turn],
          compiled: compiledCold, directorSheet: sheetT25, actionIntent: { text: '压低躁动' },
        });
        assert.equal(
          p2Hot.systemBlocks[0].text,
          p2Cold.systemBlocks[0].text,
          'T25: 状态变化前后 Pass 2 systemBlocks[0] 必须逐字节恒等（L0 前缀缓存不击穿）',
        );
        assert.equal(p2Hot.systemBlocks[0].text.includes('塔灵'), false, 'T25: 降级 always 实体严禁驻留 L0_cold');
        const hotMsgT25 = String(p2Hot.messages[p2Hot.messages.length - 1].content);
        const coldMsgT25 = String(p2Cold.messages[p2Cold.messages.length - 1].content);
        assert.equal(hotMsgT25.includes('<dynamic_constant_entities>'), true, 'T25: 条件满足时实体必须出现在 L2 热区 dynamic_constant_entities');
        assert.equal(hotMsgT25.includes('塔灵'), true, 'T25: 热区必须包含降级 always 实体正文');
        assert.equal(coldMsgT25.includes('塔灵'), false, 'T25: 条件不满足时实体必须从热区隐去（仅 L0 保持稳定）');
        const copHot = assembleCopilotPrompt({
          meta: t25Meta, constantEntities: frameHot.constantEntities, demotedAlwaysEntities: frameHot.demotedAlwaysEntities,
          preset, state: hotState, l2Volumes: [], windowTurns: [rootTurn, t25Turn],
          compiled: compiledHot, history: [], question: '塔灵是谁',
        });
        const copCold = assembleCopilotPrompt({
          meta: t25Meta, constantEntities: frameCold.constantEntities, demotedAlwaysEntities: frameCold.demotedAlwaysEntities,
          preset, state: coldState, l2Volumes: [], windowTurns: [rootTurn, t25Turn],
          compiled: compiledCold, history: [], question: '塔灵是谁',
        });
        assert.equal(
          copHot.systemBlocks[0].text,
          copCold.systemBlocks[0].text,
          'T25: Copilot systemBlocks[0] 必须与 Pass 2 同源保持逐字节恒等',
        );
      } finally {
        s25.close();
      }
      console.log('✅ T25 (V-4) ConditionSpec 四作用域/anyOf/新字段回读 + always 易变条件降落 L2 同源恒定 PASSED');
    }

    // ==================== T26 (V-4): StoryDirective 生命周期 / layer=0 诞生持久化 / layer=1 核销 / 回滚 / Copilot 防剧透 ====================
    {
      const t26Meta: WorldPackMeta = {
        ...makeMinimalKernelMeta(),
        id: 'test_inv_directives',
        title: '指令生命周期测试世界',
        capabilities: { storyPhases: true, entityMetrics: { protagonist: true }, directives: true },
        meters: [{ key: 'sanity', label: '理智', min: 0, max: 100, defaultValue: 100, allowChroniclerDecrease: false }],
        explicitSkills: [{
          id: 'skill_ironwall', label: '铁壁诀', costMeterKey: 'sanity', cost: 15,
          writerInstruction: '已授权发动【铁壁诀】，消耗 {cost} 点理智。', forbidInstruction: '未授权时严禁发动铁壁诀。',
        }],
        storyDirectives: [
          {
            id: 'dir_ending_true', title: '真结局·血月归寂', kind: 'ending', lifecycle: 'once', priority: 90,
            exclusiveGroup: 'grp_end',
            condition: { metricChecks: [{ scope: 'protagonist', key: 'sanity', op: 'lt', value: 30 }] },
            instruction: '阿禾在血月之中归于寂静。',
          },
          {
            id: 'dir_ending_normal', title: '普通结局·撤离红月城', kind: 'ending', lifecycle: 'once', priority: 50,
            exclusiveGroup: 'grp_end',
            condition: { metricChecks: [{ scope: 'protagonist', key: 'sanity', op: 'lt', value: 60 }] },
            instruction: '阿禾连夜撤离红月城。',
          },
          {
            id: 'dir_rule', title: '血月守则', kind: 'condition_rule', lifecycle: 'persistent',
            condition: { metricChecks: [{ scope: 'protagonist', key: 'sanity', op: 'lt', value: 50 }] },
            instruction: '血月之夜不可应门。',
          },
          {
            id: 'dir_quest', title: '塔灵低语', kind: 'scheduled_event', lifecycle: 'until_resolved',
            condition: { metricChecks: [{ scope: 'protagonist', key: 'sanity', op: 'lt', value: 50 }] },
            resolvedCondition: { metricChecks: [{ scope: 'protagonist', key: 'sanity', op: 'gte', value: 80 }] },
            instruction: '塔灵在理智濒危时低声指引。',
          },
          {
            id: 'dir_quest_pre', title: '旧日契约核销', kind: 'scheduled_event', lifecycle: 'until_resolved',
            condition: { minElapsedDays: 0 },
            resolvedCondition: { metricChecks: [{ scope: 'protagonist', key: 'sanity', op: 'lte', value: 50 }] },
            instruction: '旧日契约已届核销之时。',
          },
          {
            id: 'dir_open_quest', title: '塔顶异响', kind: 'scheduled_event', lifecycle: 'until_resolved',
            condition: { metricChecks: [{ scope: 'protagonist', key: 'sanity', op: 'lt', value: 10 }] },
            instruction: '塔顶传来异响，需要登顶调查。',
          },
        ],
      };
      const t26State: LiveWorldState = {
        ...makeMinimalKernelState('红月城·塔下广场'),
        world: {
          phase: 1, phaseName: '', scriptState: '探查',
          eraDate: '红月历·第三夜', elapsedDays: 0, elapsedYears: 0,
          location: '红月城·塔下广场', weather: '红月高悬',
        },
        protagonist: { name: '阿禾', baseAge: 17, age: 17, meters: { sanity: 20 }, currentFocus: '压制躁动' },
      };
      const t26Entities: WorldPackEntity[] = [
        makeStaticEntity({
          id: 'ent_t26_tower', comment: 'L1-【据点】红月塔', category: 'scene_geo',
          mvuNames: ['红月塔'], aliases: [], keywords: ['红月塔'],
          card: '红月塔。', content: '详卡。', region: '红月城',
        }),
      ];
      const t26Wp = seedWorldPack(path.join(tmpDir, 't26_wp.sqlite'), t26Meta, t26State, t26Entities, [], [
        { scenarioId: 'scenario_default', id: 'op_t26', title: '序幕', description: 'd', content: 'c', initialLocation: '红月城·塔下广场' },
      ]);
      openStores.push(t26Wp);

      // 1. once + exclusiveGroup：同组双结局仅最高 priority 生效，次高返回 blocked_exclusive
      const birthEval = evaluateStoryDirectives({ meta: t26Meta, state: t26State, currentRegion: '', allEntities: t26Entities });
      const evalById = new Map(birthEval.evaluations.map((e) => [e.id, e]));
      assert.equal(evalById.get('dir_ending_true')?.status, 'active', 'T26: 最高 priority 结局必须生效');
      assert.equal(evalById.get('dir_ending_normal')?.status, 'blocked_exclusive', 'T26: 同组次高优先级必须返回 blocked_exclusive');
      assert.equal(
        evalById.get('dir_ending_normal')?.failedChecks?.some((c) => c.includes('exclusiveGroup')),
        true,
        'T26: blocked_exclusive 必须带出互斥组锁定原因',
      );
      assert.deepEqual(birthEval.triggeredOnceDirectiveIds, ['dir_ending_true', 'dir_quest'], 'T26: once 触发列表必须仅含生效项（互斥项与已核销项除外）');
      assert.deepEqual(birthEval.preTurnResolvedDirectiveIds, ['dir_quest_pre'], 'T26: 回合前已满足 resolvedCondition 的指令必须进入预核销列表');
      assert.equal(birthEval.activeDirectives.some((d) => d.id === 'dir_rule'), true, 'T26: persistent 规则指令条件命中必须活跃');
      assert.equal(birthEval.storyDirectivesText.includes('血月之夜不可应门'), true, 'T26: 激活指令必须同源生成 story_directives 文本');

      // 6. Copilot 防剧透：未开天眼仅透出 condition_rule
      const copilotNoEye = evaluateStoryDirectives({ meta: t26Meta, state: t26State, currentRegion: '', allEntities: t26Entities, copilotMode: true, unlockHiddenLore: false });
      assert.deepEqual(copilotNoEye.visibleDirectives.map((d) => d.id), ['dir_rule'], 'T26: Copilot 未开天眼必须仅透出 condition_rule');
      const copilotEye = evaluateStoryDirectives({ meta: t26Meta, state: t26State, currentRegion: '', allEntities: t26Entities, copilotMode: true, unlockHiddenLore: true });
      assert.equal(copilotEye.visibleDirectives.length, 3, 'T26: 开启考据天眼后全部活跃指令必须可见');
      assert.equal(copilotEye.visibleDirectives.some((d) => d.id === 'dir_ending_true'), true, 'T26: 天眼模式下结局指令必须可见');

      const s26 = new SaveStore(path.join(tmpDir, 't26.sqlite'));
      openStores.push(s26);
      try {
        const { rootTurn } = s26.initNewSave({
          id: 't26', title: 't26', worldPackId: t26Meta.id, presetId: preset.id,
          openingId: 'op_t26', openingProse: '序幕', initialState: t26State,
        });
        const t26Turn1 = s26.appendTurn({
          parentId: rootTurn.id, userInput: '按住躁动登塔', actionIntent: null,
          proseText: '阿禾扶着墙砖登塔，太阳穴突跳。', directorSheet: null, activatedLoreIds: [], metrics: {},
        });

        // 2. appendTurn({ initialSystemEvents }) 回合诞生原子写入 layer=0
        const birthSystemEvents: Array<{ source: 'system_rule'; payload: StoredDomainEvent['payload'] }> = [
          ...birthEval.triggeredOnceDirectiveIds.map((directiveId) => ({
            source: 'system_rule' as const,
            payload: {
              type: 'DIRECTIVE_STATE_CHANGED', directiveId, status: 'fired', note: '回合启用自动记为已触发',
            } as StoredDomainEvent['payload'],
          })),
          ...birthEval.preTurnResolvedDirectiveIds.map((directiveId) => ({
            source: 'system_rule' as const,
            payload: {
              type: 'DIRECTIVE_STATE_CHANGED', directiveId, status: 'resolved', note: '回合前条件满足自动核销',
            } as StoredDomainEvent['payload'],
          })),
          {
            source: 'system_rule' as const,
            payload: {
              type: 'METER_CHANGED', scope: 'protagonist', meterKey: 'sanity', delta: -15, reason: '按钮主动触发技能「铁壁诀」',
            } as StoredDomainEvent['payload'],
          },
        ];
        const t26Turn2 = s26.appendTurn({
          parentId: t26Turn1.id, userInput: '发动铁壁诀硬抗', actionIntent: { text: '发动铁壁诀硬抗', directorMode: 'turbo', explicitSkill: { skillId: 'skill_ironwall' } },
          proseText: '阿禾结印施展铁壁诀，血气翻涌间塔灵低语更近。', directorSheet: null, activatedLoreIds: [], metrics: {},
          initialSystemEvents: birthSystemEvents,
        });
        const birthStored = s26.getTurnEvents(t26Turn2.id);
        assert.equal(birthStored.length, 4, 'T26: 回合诞生必须原子写入 4 条 layer=0 系统事件');
        assert.equal(birthStored.every((e) => e.layer === 0 && e.source === 'system_rule' && e.enabled), true, 'T26: 诞生事件必须全部位于 layer=0 且来源 system_rule');
        const stateAfterBirth = s26.projectStateAt(t26Turn2.id, { meta: t26Meta, allEntities: t26Entities });
        assert.equal(stateAfterBirth.directiveStates?.['dir_ending_true']?.status, 'fired', 'T26: once 指令必须在回合诞生即落 fired');
        assert.equal(stateAfterBirth.directiveStates?.['dir_quest']?.status, 'fired', 'T26: 首次激活 until_resolved 必须在回合诞生落 fired');
        assert.equal(stateAfterBirth.directiveStates?.['dir_quest_pre']?.status, 'resolved', 'T26: 回合前 resolvedCondition 必须落 layer=0 resolved');
        assert.equal(stateAfterBirth.protagonist.meters.sanity, 5, 'T26: 显式技能扣费必须随 layer=0 原子落地（20-15=5）');

        // 用户在 layer=0 上手动禁用真结局触发事件
        const firedEvent = birthStored.find((e) => e.payload.type === 'DIRECTIVE_STATE_CHANGED' && e.payload.directiveId === 'dir_ending_true');
        assert(firedEvent, 'T26: 必须能找到真结局 layer=0 触发事件');
        s26.toggleEventEnabled(firedEvent.id, false);

        // 3. Pass 3 快照基于 stateAfterLayer0 + 后场新满足 resolvedCondition 写 layer=1
        let capturedChroniclerUser = '';
        await runPass3Aftermath({
          meta: t26Meta,
          worldPackEntities: t26Entities,
          preset,
          presetEngine,
          saveStore: s26,
          stateBeforeTurn: s26.projectStateAt(t26Turn1.id, { meta: t26Meta, allEntities: t26Entities }),
          turn: t26Turn2,
          actionIntent: { text: '发动铁壁诀硬抗', directorMode: 'turbo', explicitSkill: { skillId: 'skill_ironwall' } },
          directorSheet: {
            generatedBy: 'turbo_deterministic', sceneSummary: '铁壁诀抗压', presentCharacters: ['阿禾'],
            beats: [{ act: 1, goal: 'g', tensionOrTwist: 't', characterAgendas: [] }],
            skillDecision: { allowed: true, skillId: 'skill_ironwall', cost: 15, costMeterKey: 'sanity', skillLabel: '铁壁诀' },
            triggeredOnceDirectiveIds: birthEval.triggeredOnceDirectiveIds,
            resolvedDirectiveIds: birthEval.preTurnResolvedDirectiveIds,
            antiComplianceNotes: [], safetyNails: [], handoffHook: 'h', targetMinChars: 300,
          },
          deps: {
            embedSingle: async () => null,
            callAnthropicJson: (async (req: { system: Array<{ text: string }>; messages: Array<{ content: string }> }) => {
              capturedChroniclerUser = req.messages.map((m) => m.content).join('\n');
              return {
                data: {
                  floorMemory: { summary: '阿禾发动铁壁诀硬抗血月压迫，理智回升后塔灵低语止息。', presentEntities: ['阿禾'], arcTag: '血月登塔' },
                  events: [{ type: 'METER_CHANGED', scope: 'protagonist', meterKey: 'sanity', setValue: 90, reason: '理智回升' }],
                },
                rawText: '{}',
                usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheCreateTokens: 0 },
                latencyMs: 1,
              };
            }) as never,
          },
        });
        assert.equal(capturedChroniclerUser.includes('理智(sanity)=5'), true, 'T26: Pass 3 场记快照必须基于叠加本回 layer=0 后的 stateAfterLayer0（20-15=5）');
        assert.equal(capturedChroniclerUser.includes('理智(sanity)=20'), false, 'T26: 场记快照严禁停留在回合前 stateBeforeTurn');
        const p3Stored = s26.getTurnEvents(t26Turn2.id);
        const layer1Events = p3Stored.filter((e) => e.layer === 1);
        assert.equal(layer1Events.length, 2, 'T26: 场记事件与后场衍生核销必须写入 layer=1');
        assert.equal(
          layer1Events.some((e) => e.payload.type === 'DIRECTIVE_STATE_CHANGED' && e.payload.directiveId === 'dir_quest' && e.payload.status === 'resolved'),
          true,
          'T26: 后场产物新满足 resolvedCondition 必须把核销事件写入 layer=1',
        );
        const stateAfterP3 = s26.projectStateAt(t26Turn2.id, { meta: t26Meta, allEntities: t26Entities });
        assert.equal(stateAfterP3.directiveStates?.['dir_quest']?.status, 'resolved', 'T26: layer=1 核销必须生效');
        assert.equal(stateAfterP3.directiveStates?.['dir_quest_pre']?.status, 'resolved', 'T26: 回合前预核销必须保持 resolved 不重复写');
        assert.equal(stateAfterP3.directiveStates?.['dir_ending_true'], undefined, 'T26: 用户禁用的 layer=0 事件必须被投影尊重');
        assert.equal(stateAfterP3.protagonist.meters.sanity, 90, 'T26: 场记理智回升必须落值');

        // 4. resyncTurnAftermath（replaceExisting）仅替换 layer=1，保留 layer=0/禁用开关/layer=2，撤回僵尸核销
        s26.appendDomainEvents(t26Turn2.id, [
          { source: 'user_edit', payload: { type: 'BUCKET_UPDATED', bucketKey: 'plot', entryKey: '人工标记', value: '玩家手改' } },
        ]);
        const resyncRes = await runPass3Aftermath({
          meta: t26Meta,
          worldPackEntities: t26Entities,
          preset,
          presetEngine,
          saveStore: s26,
          stateBeforeTurn: s26.projectStateAt(t26Turn1.id, { meta: t26Meta, allEntities: t26Entities }),
          turn: t26Turn2,
          actionIntent: { text: '发动铁壁诀硬抗', directorMode: 'turbo', explicitSkill: { skillId: 'skill_ironwall' } },
          directorSheet: {
            generatedBy: 'turbo_deterministic', sceneSummary: '铁壁诀抗压', presentCharacters: ['阿禾'],
            beats: [{ act: 1, goal: 'g', tensionOrTwist: 't', characterAgendas: [] }],
            skillDecision: { allowed: false, skillId: null, cost: 0 },
            antiComplianceNotes: [], safetyNails: [], handoffHook: 'h', targetMinChars: 300,
          },
          replaceExisting: true,
          deps: {
            embedSingle: async () => null,
            callAnthropicJson: (async () => ({
              data: {
                floorMemory: { summary: '重同步摘要：阿禾登塔硬抗，未见塔灵指引收束。', presentEntities: ['阿禾'] },
                events: [{ type: 'FACT_LEARNED', factId: 'fact_resync', summary: '塔灵低语与理智阈值相关', visibility: 'private', knownBy: ['阿禾'] }],
              },
              rawText: '{}',
              usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheCreateTokens: 0 },
              latencyMs: 1,
            })) as never,
          },
        });
        const afterResyncStored = s26.getTurnEvents(t26Turn2.id);
        assert.equal(afterResyncStored.filter((e) => e.layer === 0).length, 4, 'T26: 重同步必须永久保留回合诞生 layer=0 事件');
        assert.equal(
          afterResyncStored.find((e) => e.payload.type === 'DIRECTIVE_STATE_CHANGED' && e.payload.directiveId === 'dir_ending_true')?.enabled,
          false,
          'T26: 用户在 layer=0 上的 enabled=0 禁用开关必须被重同步保留',
        );
        assert.equal(afterResyncStored.filter((e) => e.layer === 2).length, 1, 'T26: layer=2 user_edit 必须被永久保留');
        assert.equal(afterResyncStored.filter((e) => e.layer === 1).length, 1, 'T26: 重同步必须仅替换 layer=1');
        assert.equal(
          afterResyncStored
            .filter((e) => e.layer === 1)
            .some((e) => e.payload.type === 'DIRECTIVE_STATE_CHANGED' && e.payload.directiveId === 'dir_quest'),
          false,
          'T26: 重同步不再产出触发条件时原 layer=1 核销必须自动撤回（无僵尸核销）',
        );
        const stateAfterResync = s26.projectStateAt(t26Turn2.id, { meta: t26Meta, allEntities: t26Entities });
        assert.equal(stateAfterResync.directiveStates?.['dir_quest']?.status, 'fired', 'T26: 撤回僵尸核销后必须回落到 layer=0 诞生 fired 态');
        assert.equal(stateAfterResync.directiveStates?.['dir_quest_pre']?.status, 'resolved', 'T26: layer=0 预核销不受重同步影响');
        assert.equal(stateAfterResync.protagonist.meters.sanity, 5, 'T26: 重同步无理智事件时必须回落到 layer=0 投影值');
        assert.equal(stateAfterResync.buckets.plot?.['人工标记'], '玩家手改', 'T26: layer=2 user_edit 的账本修正必须仍在投影中');
        assert.equal(resyncRes.events.some((e) => e.payload.type === 'FACT_LEARNED'), true, 'T26: 重同步新场记事件必须正常落库');

        // 5. 物理回滚后 directiveStates 100% 复原
        const rollbackRes = s26.deleteTurnAndDescendants({ turnId: t26Turn2.id });
        assert.equal(rollbackRes.removedCount >= 1, true, 'T26: 物理回滚必须移除目标回合及其后裔');
        const stateAfterRollback = s26.projectStateAt(t26Turn1.id, { meta: t26Meta, allEntities: t26Entities });
        assert.deepEqual(stateAfterRollback.directiveStates, {}, 'T26: 回滚后 directiveStates 必须 100% 复原（无残留指令态）');
        assert.equal(stateAfterRollback.protagonist.meters.sanity, 20, 'T26: 回滚后指标必须复原至回合前');
        console.log('✅ T26 (V-4) StoryDirective 互斥结局 / layer=0 诞生 / stateAfterLayer0 / 仅换 layer=1 / 回滚复原 / Copilot 防剧透 PASSED');
      } finally {
        s26.close();
      }
    }

    // ==================== T27 (V-3/V-4): 无限流动态副本大区 / 野生 NPC 隔离 / memory_l1.region 温和加权 ====================
    {
      const t27Meta: WorldPackMeta = {
        ...makeMinimalKernelMeta(),
        id: 'test_inv_regions',
        title: '无限流副本测试世界',
        capabilities: {
          regions: true,
          worldEntities: { enabled: true, kinds: ['place', 'faction', 'item', 'rule'] },
          entityMetrics: { protagonist: true },
        },
        regions: [
          { id: 'r_main', name: '主神空间', aliases: ['主神空间'] },
          { id: 'r_apt', name: '红月公寓', aliases: ['红月公寓'] },
        ],
        meters: [{ key: 'sanity', label: '理智', min: 0, max: 100, defaultValue: 100 }],
      };
      const t27State = makeMinimalKernelState('主神空间·广场');
      t27State.world.region = '主神空间';
      t27State.protagonist.meters = { sanity: 100 };
      const t27Entities: WorldPackEntity[] = [
        makeStaticEntity({
          id: 'ent_t27_main', comment: 'L1-【据点】主神广场', category: 'scene_geo',
          mvuNames: ['主神广场'], aliases: [], keywords: ['主神广场'],
          card: '主神空间中央广场。', content: '详卡。', region: '主神空间',
        }),
      ];
      const t27Wp = seedWorldPack(path.join(tmpDir, 't27_wp.sqlite'), t27Meta, t27State, t27Entities, [], [
        { scenarioId: 'scenario_default', id: 'op_t27', title: '序幕', description: 'd', content: 'c', initialLocation: '主神空间·广场' },
      ]);
      openStores.push(t27Wp);
      const s27 = new SaveStore(path.join(tmpDir, 't27.sqlite'));
      openStores.push(s27);
      try {
        const { rootTurn } = s27.initNewSave({
          id: 't27', title: 't27', worldPackId: t27Meta.id, presetId: preset.id,
          openingId: 'op_t27', openingProse: '序幕', initialState: t27State,
        });
        const clockEvent = (location: string, region?: string) => ({
          source: 'system_rule' as const,
          payload: {
            type: 'CLOCK_ADVANCED' as const, daysDelta: 0, newYearCrossed: false, location, ...(region ? { region } : {}),
          } as StoredDomainEvent['payload'],
        });
        const t27a = s27.appendTurn({
          parentId: rootTurn.id, userInput: '推门进入404室', actionIntent: null,
          proseText: '阿禾穿过光幕，落进红月公寓 404 室。', directorSheet: null, activatedLoreIds: [], metrics: {},
          initialSystemEvents: [clockEvent('404室', '红月公寓')],
        });
        const t27b = s27.appendTurn({
          parentId: t27a.id, userInput: '沿三楼走廊摸黑前行', actionIntent: null,
          proseText: '阿禾沿三楼走廊摸黑前行。', directorSheet: null, activatedLoreIds: [], metrics: {},
          initialSystemEvents: [clockEvent('三楼走廊')],
        });

        // 1. 第 2 回仅更新未登记地点（无 region）必须粘性停留在副本大区，严禁弹回旧主城
        const st27b = s27.projectStateAt(t27b.id, { meta: t27Meta, allEntities: t27Entities });
        assert.equal(st27b.world.region, '红月公寓', 'T27: 显式 region 必须持久化入 state.world.region');
        assert.equal(st27b.world.location, '三楼走廊');
        const frame27 = buildSharedContextFrame({ saveStore: s27, worldPack: t27Wp, targetTurnId: t27b.id });
        assert.equal(frame27.currentRegion, '红月公寓', 'T27: 第 2 回未登记地点必须粘性停留在「红月公寓」，严禁弹回旧主城「主神空间」');

        // 2. 动态 place 的 region 必须被 resolveCurrentRegion 反查命中
        s27.appendDomainEvents(t27b.id, [
          { source: 'chronicler', payload: { type: 'WORLD_ENTITY_UPSERTED', kind: 'place', name: '三楼走廊', region: '红月公寓', summary: '副本三楼走廊' } },
        ]);
        const st27Place = s27.projectStateAt(t27b.id, { meta: t27Meta, allEntities: t27Entities });
        assert.equal(
          resolveCurrentRegion('三楼走廊', t27Meta, t27Entities, st27Place.worldEntities),
          '红月公寓',
          'T27: 动态 place:三楼走廊 必须反查命中所属大区',
        );

        // 3. 副本野生 NPC 切回主神空间后被彻底隔离（NPC_CREATED 由当前大区自动继承 region）
        s27.appendDomainEvents(t27b.id, [
          { source: 'chronicler', payload: { type: 'NPC_CREATED', name: '宿管大爷', tier: 'minor', role: '副本宿管', attitude: '麻木', delta: '初登场', location: '红月公寓·404室' } },
        ]);
        const st27Npc = s27.projectStateAt(t27b.id, { meta: t27Meta, allEntities: t27Entities });
        assert.equal(st27Npc.characters['宿管大爷']?.region, '红月公寓', 'T27: 野生 NPC 必须在创建时继承当前副本大区');
        assert.equal(
          evaluateCharacterPresence('宿管大爷', st27Npc, '红月公寓', { meta: t27Meta, allEntities: t27Entities }).allowed,
          true,
          'T27: 控制组：副本内野生 NPC 必须可见',
        );
        const t27c = s27.appendTurn({
          parentId: t27b.id, userInput: '破门返回主神空间', actionIntent: null,
          proseText: '阿禾破门而出，重回主神空间广场。', directorSheet: null, activatedLoreIds: [], metrics: {},
          initialSystemEvents: [clockEvent('主神空间·广场', '主神空间')],
        });
        const st27Back = s27.projectStateAt(t27c.id, { meta: t27Meta, allEntities: t27Entities });
        const presenceBack = evaluateCharacterPresence('宿管大爷', st27Back, '主神空间', { meta: t27Meta, allEntities: t27Entities });
        assert.equal(presenceBack.allowed, false, 'T27: 切回主神空间后野生 NPC 必须被 evaluateCharacterPresence 彻底隔离');
        assert.equal(presenceBack.reason, 'region_mismatch', 'T27: 隔离原因必须为大区不匹配');
        const dirBack = buildLiveScopedDirectory({
          state: st27Back, meta: t27Meta, ageReport: computeAgeReport(st27Back, t27Meta.calendarConfig),
          allEntities: t27Entities, currentRegion: '主神空间',
        });
        assert.equal(dirBack.includes('宿管大爷'), false, 'T27: 活体目录严禁残留已隔离的副本野生 NPC');
        const dirApt = buildLiveScopedDirectory({
          state: st27Back, meta: t27Meta, ageReport: computeAgeReport(st27Back, t27Meta.calendarConfig),
          allEntities: t27Entities, currentRegion: '红月公寓',
        });
        assert.equal(dirApt.includes('宿管大爷'), true, 'T27: 控制组：红月公寓视角下该 NPC 必须仍可见');

        // 4. memory_l1.region 温和同区加权（不硬屏蔽跨区追忆）+ 展示头带大区前缀
        const memSummary = '三长两短的敲门声在楼道里回荡，应门者气息冰冷。';
        const t27m1 = s27.appendTurn({
          parentId: t27c.id, userInput: '回忆404室', actionIntent: null,
          proseText: '阿禾回想起 404 室的敲门声。', directorSheet: null, activatedLoreIds: [], metrics: {},
        });
        s27.upsertFloorMemory({
          turnId: t27m1.id, turnIndex: t27m1.turnIndex, eraDate: '红月历·第三夜', elapsedDays: 3,
          location: '楼道', region: '红月公寓', summary: memSummary, presentEntities: ['阿禾'],
          mentionedEntities: [], locations: ['楼道'], keyActions: [], exactQuotes: [], commitments: [], infoTransfers: [],
        });
        const t27m2 = s27.appendTurn({
          parentId: t27m1.id, userInput: '回忆主神空间', actionIntent: null,
          proseText: '阿禾回想起主神空间的敲门暗号。', directorSheet: null, activatedLoreIds: [], metrics: {},
        });
        s27.upsertFloorMemory({
          turnId: t27m2.id, turnIndex: t27m2.turnIndex, eraDate: '红月历·第三夜', elapsedDays: 3,
          location: '楼道', region: '主神空间', summary: memSummary, presentEntities: ['阿禾'],
          mentionedEntities: [], locations: ['楼道'], keyActions: [], exactQuotes: [], commitments: [], infoTransfers: [],
        });
        const t27m3 = s27.appendTurn({
          parentId: t27m2.id, userInput: '继续调查', actionIntent: null,
          proseText: '阿禾继续调查敲门暗号的来历。', directorSheet: null, activatedLoreIds: [], metrics: {},
        });
        const searchOpts = { ftsPriorityText: '三长两短 敲门', preferredRegion: '红月公寓' };
        const hitsApt = s27.searchLineageMemoriesDetailed(t27m3.id, '三长两短 敲门', new Set([t27m3.id]), 24, null, [], searchOpts);
        const rankAptSame = hitsApt.findIndex((h) => h.record.turnId === t27m1.id);
        const rankAptCross = hitsApt.findIndex((h) => h.record.turnId === t27m2.id);
        assert.equal(rankAptSame >= 0 && rankAptCross >= 0, true, 'T27: 跨区记忆严禁被硬屏蔽（必须仍可召回）');
        assert.equal(rankAptSame < rankAptCross, true, 'T27: 同区记忆必须被温和提升至跨区记忆之前');
        const hitsMain = s27.searchLineageMemoriesDetailed(t27m3.id, '三长两短 敲门', new Set([t27m3.id]), 24, null, [], { ftsPriorityText: '三长两短 敲门', preferredRegion: '主神空间' });
        assert.equal(
          hitsMain.findIndex((h) => h.record.turnId === t27m2.id) < hitsMain.findIndex((h) => h.record.turnId === t27m1.id),
          true,
          'T27: 偏好主神空间时必须反向温和提升（证明加权可复现而非偶然）',
        );
        const memRecords = s27.getFloorMemoriesByTurnIds([t27m1.id, t27m2.id]);
        const recApt = memRecords.find((m) => m.turnId === t27m1.id);
        assert(recApt, 'T27: 同区记忆必须可读回');
        assert.equal(
          formatFloorMemoryForRerank(recApt).includes('红月公寓·楼道'),
          true,
          'T27: formatFloorMemoryForRerank 必须展示大区前缀',
        );
        const rendered = formatRecalledMemoriesWithBudget(memRecords, 160_000, undefined, undefined, { currentElapsedDays: 3, daysPerYear: 365 });
        assert.equal(rendered.includes('region="红月公寓"'), true, 'T27: formatRecalledMemoriesWithBudget 必须标注大区');
        assert.equal(rendered.includes('红月公寓·楼道'), true, 'T27: 召回展示头必须带大区前缀');
        console.log('✅ T27 (V-3/V-4) 无限流大区粘性 / 动态 place 反查 / 野生 NPC 隔离 / 记忆同区温和加权 PASSED');
      } finally {
        s27.close();
      }
    }

    // ==================== T28 (V-4): WorldPackLinter C-4 全部新增静态契约体检 ====================
    {
      const t28State = makeMinimalKernelState('测试据点');
      const t28Meta: WorldPackMeta = {
        ...makeMinimalKernelMeta(),
        id: 'test_inv_lint',
        title: '违例契约测试世界',
        // 故意不开 entityMetrics 却声明指标 → CAPABILITY_CONFIG_MISMATCH(warn)
        capabilities: {
          directives: true,
          worldEntities: { enabled: true, kinds: ['place', 'faction', 'item', 'rule'] },
        },
        meters: [{ key: 'sanity', label: '理智', min: 0, max: 100, defaultValue: 100 }],
        characterMetrics: [{ key: 'favor', label: '好感', min: 0, max: 100, defaultValue: 50 }],
        customModules: [
          { id: 'mod_kv_bad', label: '密录甲', schema: 'kv_map', fields: [{ key: 'f1', label: 'F1', chroniclerWrite: 'increase_only' }], chroniclerRule: '记录甲。' },
          { id: 'mod_range_bad', label: '密录乙', schema: 'kv_map', fields: [{ key: 'f2', label: 'F2', min: 10, max: 5 }], chroniclerRule: '记录乙。' },
          { id: 'mod_extra1', label: '行囊', schema: 'item_list', chroniclerRule: '记录道具。' },
          { id: 'mod_extra2', label: '札记', schema: 'kv_map', chroniclerRule: '随手记。' },
          { id: 'mod_extra3', label: '日程', schema: 'kv_map', chroniclerRule: '记日程。' },
          {
            id: 'mod_dangling', label: '副本巡查', schema: 'kv_map',
            fields: [{ key: 'x', label: 'X' }], chroniclerRule: '巡查。',
            activeWhen: { moduleKvChecks: [{ moduleId: 'mod_ghost', key: 'x', includes: 'y' }] },
          },
        ],
        storyDirectives: [
          { id: 'dir_cyc_a', title: '循环甲', kind: 'condition_rule', lifecycle: 'once', condition: { requiredDirectivesFired: ['dir_cyc_b'] }, instruction: '甲指令。' },
          { id: 'dir_cyc_b', title: '循环乙', kind: 'condition_rule', lifecycle: 'once', condition: { requiredDirectivesFired: ['dir_cyc_a'] }, instruction: '乙指令。' },
          { id: 'dir_persist', title: '常驻指令', kind: 'condition_rule', lifecycle: 'persistent', condition: { minElapsedDays: 0 }, instruction: '常驻规则。' },
          { id: 'dir_ref_persist', title: '引用常驻', kind: 'condition_rule', lifecycle: 'once', condition: { requiredDirectivesFired: ['dir_persist'] }, instruction: '引用常驻指令。' },
          { id: 'dir_excl_bad', title: '非法互斥', kind: 'ending', lifecycle: 'persistent', exclusiveGroup: 'g1', condition: { minElapsedDays: 0 }, instruction: '非法互斥结局。' },
          { id: 'dir_dangling', title: '悬空引用', kind: 'condition_rule', lifecycle: 'once', condition: { requiredDirectivesFired: ['dir_ghost'] }, instruction: '悬空引用指令。' },
        ],
      };
      const t28Entities: WorldPackEntity[] = [
        makeStaticEntity({ id: 'ent_dup', comment: 'L1-【角色】重复甲', category: 'character', mvuNames: ['重复甲'], aliases: [], keywords: ['重复甲'] }),
        makeStaticEntity({ id: 'ent_dup', comment: 'L1-【角色】重复乙', category: 'character', mvuNames: ['重复乙'], aliases: [], keywords: ['重复乙'] }),
        makeStaticEntity({
          id: 'ent_always_volatile', comment: 'L1-【角色】常驻异变者', category: 'character',
          mvuNames: ['常驻异变者'], aliases: [], keywords: ['常驻异变者'],
          activationPolicy: 'always',
          triggers: { metricChecks: [{ scope: 'protagonist', key: 'sanity', op: 'lt', value: 50 }] },
        }),
        makeStaticEntity({
          id: 'ent_dangling_metric', comment: 'L1-【角色】悬空指标者', category: 'character',
          mvuNames: ['悬空指标者'], aliases: [], keywords: ['悬空指标者'],
          triggers: { metricChecks: [{ scope: 'protagonist', key: 'ghost_key', op: 'gte', value: 1 }] },
        }),
      ];
      const t28Report = lintWorldPack({
        meta: t28Meta,
        scenarios: [{ id: 'scenario_default', title: '默认场景', description: '', initialState: t28State }],
        entities: t28Entities,
        relations: [],
        openings: [{ scenarioId: 'scenario_default', id: 'op_t28', title: '序幕', description: 'd', content: 'c', initialLocation: '测试据点' }],
      });
      assert.equal(t28Report.ok, false, 'T28: 违例 WorldPack 必须整体判定不通过');
      const errIssues = t28Report.errors;
      const warnIssues = t28Report.warnings;
      assert.equal(errIssues.every((i) => i.severity === 'error'), true, 'T28: errors 数组必须全部为 error 级');
      assert.equal(warnIssues.every((i) => i.severity === 'warn'), true, 'T28: warnings 数组必须全部为 warn 级');
      const countErr = (code: string) => errIssues.filter((i) => i.code === code).length;
      const countWarn = (code: string) => warnIssues.filter((i) => i.code === code).length;
      assert.equal(countErr('ALWAYS_VOLATILE_CONDITION'), 1, 'T28: 必须精准捕获 always 挂载易变条件');
      assert.equal(errIssues.find((i) => i.code === 'ALWAYS_VOLATILE_CONDITION')?.targetId, 'ent_always_volatile', 'T28: ALWAYS_VOLATILE_CONDITION 必须定位到具体实体');
      assert.equal(countErr('DANGLING_METRIC_KEY'), 1, 'T28: 必须精准捕获悬空指标 key');
      assert.equal(errIssues.find((i) => i.code === 'DANGLING_METRIC_KEY')?.targetId, 'ent_dangling_metric', 'T28: DANGLING_METRIC_KEY 必须定位到引用方');
      assert.equal(countErr('DANGLING_MODULE_ID'), 1, 'T28: 必须精准捕获悬空 moduleId');
      assert.equal(errIssues.find((i) => i.code === 'DANGLING_MODULE_ID')?.targetId, 'mod_dangling', 'T28: DANGLING_MODULE_ID 必须定位到引用方模块');
      assert.equal(countErr('DANGLING_DIRECTIVE_ID'), 1, 'T28: 必须精准捕获悬空指令 ID');
      assert.equal(errIssues.find((i) => i.code === 'DANGLING_DIRECTIVE_ID')?.targetId, 'dir_dangling', 'T28: DANGLING_DIRECTIVE_ID 必须定位到引用方指令');
      assert.equal(countErr('INVALID_DIRECTIVE_LIFECYCLE_REF'), 2, 'T28: 必须同时捕获「引用 persistent」与「非 once 设 exclusiveGroup」两类生命周期违例');
      assert.deepEqual(
        errIssues.filter((i) => i.code === 'INVALID_DIRECTIVE_LIFECYCLE_REF').map((i) => i.targetId).sort(),
        ['dir_excl_bad', 'dir_ref_persist'],
        'T28: 两类 INVALID_DIRECTIVE_LIFECYCLE_REF 必须分别定位到违例指令',
      );
      assert.equal(countErr('DIRECTIVE_CYCLE'), 1, 'T28: 必须精准捕获指令前置循环依赖');
      assert.equal(
        errIssues.find((i) => i.code === 'DIRECTIVE_CYCLE')?.message.includes('循环依赖'),
        true,
        'T28: DIRECTIVE_CYCLE 必须带出循环链路说明',
      );
      assert.equal(countErr('DUPLICATE_ID'), 1, 'T28: 必须精准捕获重复实体 ID');
      assert.equal(errIssues.find((i) => i.code === 'DUPLICATE_ID')?.targetId, 'ent_dup', 'T28: DUPLICATE_ID 必须定位到重复 ID');
      assert.equal(countErr('INVALID_MODULE_WRITE_POLICY'), 2, 'T28: 必须同时捕获 kv_map 设 increase_only 与 min>max');
      assert.deepEqual(
        errIssues.filter((i) => i.code === 'INVALID_MODULE_WRITE_POLICY').map((i) => i.targetId).sort(),
        ['mod_kv_bad', 'mod_range_bad'],
        'T28: INVALID_MODULE_WRITE_POLICY 必须分别定位到违例模块',
      );
      assert.equal(countWarn('CAPABILITY_CONFIG_MISMATCH') >= 1, true, 'T28: 必须捕获能力开关与配置矛盾（warn）');
      assert.equal(
        warnIssues.some((i) => i.code === 'CAPABILITY_CONFIG_MISMATCH' && i.targetId === 'capabilities.entityMetrics.protagonist'),
        true,
        'T28: CAPABILITY_CONFIG_MISMATCH 必须定位到 protagonist 指标能力',
      );
      assert.equal(countWarn('TOO_MANY_ALWAYS_ON_MODULES'), 1, 'T28: 必须捕获常驻自定义模块超 4 个（warn）');
      assert.equal(
        warnIssues.find((i) => i.code === 'TOO_MANY_ALWAYS_ON_MODULES')?.message.includes('5'),
        true,
        'T28: TOO_MANY_ALWAYS_ON_MODULES 必须报出实际常驻模块数',
      );

      // 反向对照：逐项修复后必须 0 error（证明上述捕获精准、无误伤）
      const fixedEntities = t28Entities
        .filter((e) => e.comment !== 'L1-【角色】重复乙')
        .map((e) => (e.id === 'ent_always_volatile' ? { ...e, activationPolicy: 'semantic' as const, triggers: undefined } : e))
        .map((e) => (e.id === 'ent_dangling_metric' ? { ...e, triggers: { metricChecks: [{ scope: 'protagonist' as const, key: 'sanity', op: 'gte' as const, value: 1 }] } } : e));
      const fixedMeta: WorldPackMeta = {
        ...t28Meta,
        capabilities: {
          directives: true,
          worldEntities: { enabled: true, kinds: ['place', 'faction', 'item', 'rule'] },
          entityMetrics: { protagonist: true, character: true },
        },
        customModules: [
          { id: 'mod_kv_bad', label: '密录甲', schema: 'kv_map', fields: [{ key: 'f1', label: 'F1' }], chroniclerRule: '记录甲。' },
          { id: 'mod_range_bad', label: '密录乙', schema: 'kv_map', fields: [{ key: 'f2', label: 'F2', min: 0, max: 100 }], chroniclerRule: '记录乙。' },
          { id: 'mod_extra1', label: '行囊', schema: 'item_list', chroniclerRule: '记录道具。' },
          {
            id: 'mod_dangling', label: '副本巡查', schema: 'kv_map',
            fields: [{ key: 'x', label: 'X' }], chroniclerRule: '巡查。',
            activeWhen: { moduleKvChecks: [{ moduleId: 'mod_kv_bad', key: 'f1', includes: 'ok' }] },
          },
        ],
        storyDirectives: [
          { id: 'dir_cyc_a', title: '循环甲', kind: 'condition_rule', lifecycle: 'once', condition: { minElapsedDays: 0 }, instruction: '甲指令。' },
          { id: 'dir_cyc_b', title: '循环乙', kind: 'condition_rule', lifecycle: 'once', condition: { minElapsedDays: 0 }, instruction: '乙指令。' },
          { id: 'dir_persist', title: '常驻指令', kind: 'condition_rule', lifecycle: 'persistent', condition: { minElapsedDays: 0 }, instruction: '常驻规则。' },
          { id: 'dir_ref_persist', title: '引用常驻', kind: 'condition_rule', lifecycle: 'once', condition: { requiredDirectivesFired: ['dir_cyc_a'] }, instruction: '引用常驻指令。' },
          { id: 'dir_excl_bad', title: '合法互斥', kind: 'ending', lifecycle: 'once', exclusiveGroup: 'g1', condition: { minElapsedDays: 0 }, instruction: '合法互斥结局。' },
          { id: 'dir_dangling', title: '合法引用', kind: 'condition_rule', lifecycle: 'once', condition: { requiredDirectivesFired: ['dir_cyc_a'] }, instruction: '合法引用指令。' },
        ],
      };
      const fixedReport = lintWorldPack({
        meta: fixedMeta,
        scenarios: [{ id: 'scenario_default', title: '默认场景', description: '', initialState: t28State }],
        entities: fixedEntities,
        relations: [],
        openings: [{ scenarioId: 'scenario_default', id: 'op_t28', title: '序幕', description: 'd', content: 'c', initialLocation: '测试据点' }],
      });
      assert.equal(fixedReport.errors.length, 0, `T28: 逐项修复后必须 0 error（实际：${fixedReport.errors.map((e) => e.code).join(',')}）`);
      console.log('✅ T28 (V-4) WorldPackLinter C-4 十大静态契约精准捕获 + 修复后零误伤 PASSED');
    }

    // ==================== T29 (V-5): 六大场景模拟卡端到端（小说改编 / 恋爱养成 / 自由群像权谋） ====================
    interface ScenarioE2eResult {
      wp: WorldPackStore;
      save: SaveStore;
      compiled: CompiledTurnContext;
      p2: ReturnType<typeof assemblePass2WriterPrompt>;
      p3: ReturnType<typeof buildChroniclerPromptInputs>;
      projected: LiveWorldState;
    }

    function makeScenarioSheet(protagonistName: string, extra: Partial<DirectorBeatSheet> = {}): DirectorBeatSheet {
      return {
        generatedBy: 'turbo_deterministic',
        sceneSummary: '场景推进',
        presentCharacters: [protagonistName],
        beats: [{ act: 1, goal: '推进情节', tensionOrTwist: '暗流试探', characterAgendas: [] }],
        skillDecision: { allowed: false, skillId: null, cost: 0 },
        antiComplianceNotes: [],
        safetyNails: [],
        handoffHook: '交权留钩',
        targetMinChars: 800,
        ...extra,
      };
    }

    /** 单场景端到端冒烟：lintWorldPack(0 error) + projectWorldState + Pass0 + Pass2 + Pass3 输入构造 */
    async function runScenarioE2E(params: {
      label: string;
      meta: WorldPackMeta;
      initState: LiveWorldState;
      entities: WorldPackEntity[];
      opening: WorldPackOpening;
      actionText: string;
      proseText: string;
      fileBase: string;
      relations?: WorldPackRelation[];
      directorSheet?: DirectorBeatSheet;
    }): Promise<ScenarioE2eResult> {
      const lintReport = lintWorldPack({
        meta: params.meta,
        scenarios: [{ id: 'scenario_default', title: '默认场景', description: '', initialState: params.initState }],
        entities: params.entities,
        relations: params.relations ?? [],
        openings: [params.opening],
      });
      assert.equal(
        lintReport.errors.length,
        0,
        `${params.label}: lintWorldPack 必须 0 error（实际：${lintReport.errors.map((e) => `${e.code}@${e.targetId}`).join(',')}）`,
      );
      const wp = seedWorldPack(
        path.join(tmpDir, `${params.fileBase}_wp.sqlite`),
        params.meta,
        params.initState,
        params.entities,
        params.relations ?? [],
        [params.opening],
      );
      openStores.push(wp);
      const save = new SaveStore(path.join(tmpDir, `${params.fileBase}_save.sqlite`));
      openStores.push(save);
      const { rootTurn } = save.initNewSave({
        id: params.fileBase,
        title: params.label,
        worldPackId: params.meta.id,
        presetId: preset.id,
        openingId: params.opening.id,
        openingProse: params.opening.content,
        initialState: params.initState,
      });
      const sheet = params.directorSheet ?? makeScenarioSheet(params.meta.protagonistName);
      const turn = save.appendTurn({
        parentId: rootTurn.id,
        userInput: params.actionText,
        actionIntent: { text: params.actionText, directorMode: 'turbo' },
        proseText: params.proseText,
        directorSheet: sheet,
        activatedLoreIds: [],
        metrics: {},
      });
      const actionIntent = { text: params.actionText };
      const compiled = await runPass0Compiler({
        worldPack: wp,
        meta: params.meta,
        saveStore: save,
        state: params.initState,
        lineageTurns: [rootTurn, turn],
        actionIntent,
        l1WindowTurnIds: new Set([turn.id]),
        routerProviderOverride: 'local_graph_fts',
        queryRewriteModeOverride: 'off',
      });
      const projected = projectWorldState(
        params.initState,
        save.getTurnEvents(turn.id),
        { meta: params.meta, allEntities: params.entities },
      );
      const p2 = assemblePass2WriterPrompt({
        meta: params.meta,
        constantEntities: [],
        preset,
        presetEngine,
        state: params.initState,
        l2Volumes: [],
        windowTurns: [rootTurn, turn],
        compiled,
        directorSheet: sheet,
        actionIntent,
      });
      const p3 = buildChroniclerPromptInputs({
        meta: params.meta,
        state: params.initState,
        actionIntent,
        directorSheet: sheet,
        proseText: params.proseText,
        presentHints: [params.meta.protagonistName],
      });
      return { wp, save, compiled, p2, p3, projected };
    }

    {
      // ① 小说改编：复验《姜大人》已升级库（能力全集 + storyDirectives 触发）零退化
      const realSrc = path.join(WORLDPACKS_DIR, 'jiang_daren.worldpack.sqlite');
      assert.equal(fs.existsSync(realSrc), true, 'T29①: 必须先存在已升级的《姜大人》世界包库');
      const jdCopy = path.join(tmpDir, 't29_jiangdaren_wp.sqlite');
      fs.copyFileSync(realSrc, jdCopy);
      const jdWp = new WorldPackStore(jdCopy);
      openStores.push(jdWp);
      const jdMeta = jdWp.getMeta();
      const jdEntities = jdWp.listEntities();
      const jdInit = jdWp.listScenarios()[0].initialState;
      const jdReport = lintWorldPack({
        meta: jdMeta, scenarios: jdWp.listScenarios(), entities: jdEntities,
        relations: jdWp.listRelations(), openings: jdWp.listOpenings(),
      });
      assert.equal(jdReport.errors.length, 0, `T29①: 《姜大人》升级库必须 0 error（实际：${jdReport.errors.map((e) => e.code).join(',')}）`);
      assert.equal(resolveWorldCapabilities(jdMeta).referenceTimeline, true, 'T29①: 《姜大人》必须显式声明原著参考轨能力');
      const jdState: LiveWorldState = {
        ...jdInit,
        world: { ...jdInit.world, elapsedDays: 200, elapsedYears: 0, location: '文州·集英书院', region: '文州' },
      };
      const jdProjected = projectWorldState(jdInit, [], { meta: jdMeta, allEntities: jdEntities });
      assert.equal(jdProjected.world.location, jdInit.world.location, 'T29①: projectWorldState 空事件必须保持初始状态');
      const jdSave = new SaveStore(path.join(tmpDir, 't29_jd_save.sqlite'));
      openStores.push(jdSave);
      const jdSheet = makeScenarioSheet(jdMeta.protagonistName, { targetMinChars: 2200 });
      const { rootTurn: jdRoot } = jdSave.initNewSave({
        id: 't29_jd', title: '姜大人复验', worldPackId: jdMeta.id, presetId: preset.id,
        scenarioId: jdWp.listScenarios()[0].id,
        openingId: 'opening_1', openingProse: '序幕', initialState: jdState,
      });
      const jdTurn = jdSave.appendTurn({
        parentId: jdRoot.id, userInput: '赴郊野冬狩', actionIntent: { text: '赴郊野冬狩', directorMode: 'turbo' },
        proseText: '岁末文州官绅与书院学子赴郊野冬狩，围场暗流涌动。', directorSheet: jdSheet, activatedLoreIds: [], metrics: {},
      });
      const jdCompiled = await runPass0Compiler({
        worldPack: jdWp, meta: jdMeta, saveStore: jdSave, state: jdState,
        lineageTurns: [jdRoot, jdTurn], actionIntent: { text: '赴郊野冬狩' },
        l1WindowTurnIds: new Set([jdTurn.id]),
        routerProviderOverride: 'local_graph_fts', queryRewriteModeOverride: 'off',
      });
      assert.equal(
        jdCompiled.activeDirectives.some((d) => d.id === 'sched_winter_hunt'),
        true,
        'T29①: 第 200 日文州冬狩日程指令必须被触发',
      );
      assert.equal(jdCompiled.storyDirectivesText.includes('冬狩'), true, 'T29①: 激活指令必须同源进入 story_directives');
      assert.equal(jdCompiled.liveRosterText.includes('顾清晏'), true, 'T29①: 活体目录必须包含主角');
      const jdP2 = assemblePass2WriterPrompt({
        meta: jdMeta, constantEntities: [], preset, presetEngine, state: jdState,
        l2Volumes: [], windowTurns: [jdRoot, jdTurn], compiled: jdCompiled, directorSheet: jdSheet,
        actionIntent: { text: '赴郊野冬狩' },
      });
      const jdP2Text = flattenPromptText([jdP2]);
      assert.equal(jdP2Text.includes('<story_directives>'), true, 'T29①: 主笔热区必须注入 story_directives');
      assert.equal(jdP2Text.includes('纪铮'), true, 'T29①: 主笔 Prompt 必须携带核心同伴底卡信息');
      const jdP3 = buildChroniclerPromptInputs({
        meta: jdMeta, state: jdState, actionIntent: { text: '赴郊野冬狩' }, directorSheet: jdSheet,
        proseText: '岁末冬狩，围场暗流涌动。', presentHints: [jdMeta.protagonistName],
      });
      assert.equal(jdP3.meterSchemaDoc.includes('points'), true, 'T29①: 场记必须携带主角指标规范');
      console.log('✅ T29① 小说改编（《姜大人》升级库 lint 0 error + storyDirectives 触发 + 四段链路） PASSED');
    }

    {
      // ② 恋爱养成：好感负下限 + 多结局 exclusiveGroup + 无结局自由模式
      const loveMeta: WorldPackMeta = {
        ...makeMinimalKernelMeta(),
        id: 'test_inv_love',
        title: '恋爱养成测试世界',
        protagonistName: '林砚',
        capabilities: { storyPhases: true, entityMetrics: { protagonist: true, character: true }, directives: true },
        meters: [{ key: 'charm', label: '魅力', min: 0, max: 100, defaultValue: 50 }],
        characterMetrics: [{ key: 'favor', label: '好感', min: -100, max: 100, defaultValue: 0 }],
        storyDirectives: [
          { id: 'end_true', title: '真结局·白首之约', kind: 'ending', lifecycle: 'once', priority: 90, exclusiveGroup: 'grp_love', condition: { metricChecks: [{ scope: 'character', target: '苏晚', key: 'favor', op: 'gte', value: 80 }] }, instruction: '苏晚应允白首之约。' },
          { id: 'end_friend', title: '结局·知己之交', kind: 'ending', lifecycle: 'once', priority: 40, exclusiveGroup: 'grp_love', condition: { metricChecks: [{ scope: 'character', target: '苏晚', key: 'favor', op: 'gte', value: 30 }] }, instruction: '苏晚愿结知己之交。' },
          { id: 'rule_date', title: '约会契机', kind: 'condition_rule', lifecycle: 'persistent', condition: { metricChecks: [{ scope: 'character', target: '苏晚', key: 'favor', op: 'gte', value: 20 }] }, instruction: '苏晚主动发出约会邀约。' },
        ],
      };
      const loveChar = (favor: number) => ({
        status: '活跃' as const, role: '书院同窗', attitude: '若即若离', delta: '暗生情愫',
        tier: 'core' as const,
        cse: { core: '外冷内热', adaptive: '矜持', situational: '偷瞄林砚' },
        directedStances: {}, cseHistory: [], metrics: { favor },
      });
      const loveEntities: WorldPackEntity[] = [
        makeStaticEntity({
          id: 'ent_love_su', comment: 'L1-【角色】苏晚', category: 'character',
          mvuNames: ['苏晚'], aliases: ['晚姑娘'], keywords: ['苏晚'],
          card: '苏晚，书院同窗。', content: '详卡：外冷内热的将门之女。',
        }),
      ];
      const loveState: LiveWorldState = {
        ...makeMinimalKernelState('书院·梅园'),
        protagonist: { name: '林砚', baseAge: 19, age: 19, meters: { charm: 50 }, currentFocus: '准备生辰礼' },
        characters: { 苏晚: loveChar(25) },
      };
      const loveNeg = projectWorldState(loveState, [
        makeStoredEvent('lv1', 't1', 'chronicler', { type: 'METER_CHANGED', scope: 'character', target: '苏晚', meterKey: 'favor', delta: -150, reason: '误会' }),
      ], { meta: loveMeta, allEntities: loveEntities });
      assert.equal(loveNeg.characters['苏晚']?.metrics?.favor, -100, 'T29②: 好感负下限必须支持扣至 -100（严禁钳回 0）');
      const loveHigh: LiveWorldState = { ...loveState, characters: { 苏晚: loveChar(90) } };
      const loveEval = evaluateStoryDirectives({ meta: loveMeta, state: loveHigh, currentRegion: '', allEntities: loveEntities });
      assert.equal(loveEval.activeDirectives.some((d) => d.id === 'end_true'), true, 'T29②: 好感 90 时真结局必须生效');
      assert.equal(loveEval.evaluations.find((e) => e.id === 'end_friend')?.status, 'blocked_exclusive', 'T29②: 同组次高优先级结局必须被互斥封锁');
      assert.equal(loveEval.visibleDirectives.some((d) => d.id === 'end_friend'), false, 'T29②: 被封锁结局严禁透出');
      // 无结局自由模式：好感 25 时无任何结局命中，仅条件规则演出
      const loveFree = await runScenarioE2E({
        label: '恋爱养成', meta: loveMeta, initState: loveState, entities: loveEntities,
        opening: { scenarioId: 'scenario_default', id: 'op_love', title: '梅园初逢', description: 'd', content: '〔书院·梅园〕林砚与苏晚初逢。', initialLocation: '书院·梅园' },
        actionText: '递上生辰礼', proseText: '林砚将生辰礼递到苏晚面前，梅瓣落在礼盒上。',
        fileBase: 't29_love',
      });
      assert.equal(loveFree.compiled.activeDirectives.some((d) => d.kind === 'ending'), false, 'T29②: 好感 25 时严禁强制进入任何结局（自由模式）');
      assert.equal(loveFree.compiled.activeDirectives.some((d) => d.id === 'rule_date'), true, 'T29②: 条件规则指令必须正常演出');
      assert.equal(loveFree.compiled.storyDirectivesText.includes('约会邀约'), true, 'T29②: story_directives 必须携带规则演出文本');
      assert.equal(loveFree.compiled.activeDirectives.some((d) => d.id === 'rule_date'), true);
      const loveP2Text = flattenPromptText([loveFree.p2]);
      assert.equal(loveP2Text.includes('苏晚'), true, 'T29②: 主笔 Prompt 必须携带女主档案');
      assert.equal(loveFree.p3.charMeterSchemaDoc.includes('favor'), true, 'T29②: 场记必须携带角色指标规范');
      assert.equal(loveFree.projected.characters['苏晚']?.metrics?.favor, 25, 'T29②: projectWorldState 必须保留角色指标');
      console.log('✅ T29② 恋爱养成（好感负下限 + exclusiveGroup 互斥结局 + 无结局自由模式） PASSED');
    }

    {
      // ③ 自由群像权谋：自建势力 + 势力指标 + 势力覆灭防诈尸
      const schemeMeta: WorldPackMeta = {
        ...makeMinimalKernelMeta(),
        id: 'test_inv_scheme',
        title: '自由群像权谋测试世界',
        protagonistName: '萧衡',
        capabilities: {
          storyPhases: true,
          regions: true,
          worldEntities: { enabled: true, kinds: ['place', 'faction'] },
          entityMetrics: { protagonist: true, faction: true },
        },
        meters: [{ key: 'influence', label: '影响力', min: 0, max: 100, defaultValue: 10 }],
        factionMetrics: [{ key: 'power', label: '实力', min: 0, max: 100, defaultValue: 50 }],
        regions: [{ id: 'r_cap', name: '京城' }, { id: 'r_border', name: '北疆' }],
      };
      const schemeEntities: WorldPackEntity[] = [
        makeStaticEntity({
          id: 'ent_scheme_palace', comment: 'L1-【据点】皇宫', category: 'scene_geo',
          mvuNames: ['皇宫'], aliases: [], keywords: ['皇宫'],
          card: '京城皇宫。', content: '详卡。', region: '京城',
        }),
        makeStaticEntity({
          id: 'ent_scheme_jin', comment: 'L1-【势力】锦王府', category: 'institution',
          mvuNames: ['锦王府'], aliases: [], keywords: ['锦王府'],
          card: '锦王府，朝中旧勋。', content: '详卡。', region: '京城',
        }),
        makeStaticEntity({
          id: 'ent_scheme_counsel', comment: 'L1-【角色】谋士岑台', category: 'character',
          mvuNames: ['岑台'], aliases: [], keywords: ['岑台'],
          card: '岑台，寒门谋士。', content: '详卡。', region: '京城',
        }),
      ];
      const schemeState: LiveWorldState = {
        ...makeMinimalKernelState('京城·皇宫'),
        world: { ...makeMinimalKernelState().world, location: '京城·皇宫', region: '京城', phase: 2, phaseName: '第二阶段' },
        protagonist: { name: '萧衡', baseAge: 26, age: 26, meters: { influence: 10 }, currentFocus: '培植寒门势力' },
        characters: {
          岑台: {
            status: '活跃', role: '寒门谋士', attitude: '倾心辅佐', delta: '初入府幕',
            tier: 'core',
            cse: { core: '机敏', adaptive: '隐忍', situational: '献策' },
            directedStances: {}, cseHistory: [],
          },
        },
      };
      // 自建势力 + 势力指标水合 + 覆灭防诈尸
      const schemeSt = projectWorldState(schemeState, [
        makeStoredEvent('sc1', 't1', 'chronicler', { type: 'WORLD_ENTITY_UPSERTED', kind: 'faction', name: '寒门盟', region: '京城', summary: '萧衡新立的寒门盟约' }),
        makeStoredEvent('sc2', 't1', 'chronicler', { type: 'METER_CHANGED', scope: 'faction', target: '寒门盟', meterKey: 'power', delta: 20, reason: '吸纳新员' }),
        makeStoredEvent('sc3', 't2', 'chronicler', { type: 'WORLD_ENTITY_UPSERTED', kind: 'faction', name: '寒门盟', status: 'destroyed', summary: '遭锦王府剿灭' }),
        makeStoredEvent('sc4', 't3', 'chronicler', { type: 'WORLD_ENTITY_UPSERTED', kind: 'faction', name: '寒门盟', status: 'active', summary: '诈尸重组' }),
      ], { meta: schemeMeta, allEntities: schemeEntities });
      assert.equal(schemeSt.worldEntities?.['faction:寒门盟']?.metrics?.power, 70, 'T29③: 自建势力必须以 defaultValue=50 为基准承接指标');
      assert.equal(schemeSt.worldEntities?.['faction:寒门盟']?.status, 'destroyed', 'T29③: 覆灭势力严禁被场记复活');
      // 端到端：以「未覆灭」的另一自建势力跑全链
      const schemeLive: LiveWorldState = {
        ...schemeState,
        worldEntities: {
          'faction:寒门盟': {
            key: 'faction:寒门盟', name: '寒门盟', kind: 'faction', status: 'active',
            region: '京城', summary: '萧衡新立的寒门盟约', metrics: { power: 70 },
            createdTurnId: 't1', updatedTurnId: 't1',
          },
        },
      };
      const schemeRun = await runScenarioE2E({
        label: '自由群像权谋', meta: schemeMeta, initState: schemeLive, entities: schemeEntities,
        opening: { scenarioId: 'scenario_default', id: 'op_scheme', title: '入京', description: 'd', content: '〔京城·皇宫〕萧衡入京赴考。', initialLocation: '京城·皇宫' },
        actionText: '与岑台密议扩盟', proseText: '萧衡与岑台在值房中密议寒门盟的扩盟事宜。',
        fileBase: 't29_scheme',
      });
      assert.equal(schemeRun.compiled.liveRosterText.includes('寒门盟'), true, 'T29③: 自建势力必须进入活体目录');
      assert.equal(schemeRun.compiled.liveRosterText.includes('实力:70'), true, 'T29③: 势力指标必须随目录渲染');
      assert.equal(schemeRun.p3.factionMeterSchemaDoc.includes('power'), true, 'T29③: 场记必须携带势力指标规范');
      const schemeP2Text = flattenPromptText([schemeRun.p2]);
      assert.equal(schemeP2Text.includes('寒门盟'), true, 'T29③: 主笔 Prompt 必须携带自建势力');
      console.log('✅ T29③ 自由群像权谋（自建势力 + 势力指标 + 覆灭防诈尸 + 全链路） PASSED');
    }

    // ==================== T30 (V-5): 六大场景模拟卡端到端（RPG 跑团 / 升级冒险 / 规则怪谈无限流） ====================
    {
      // ④ RPG 跑团冒险：队友角色指标 + 主角随身道具跨区 + 自定义技能表 item_list
      const rpgMeta: WorldPackMeta = {
        ...makeMinimalKernelMeta(),
        id: 'test_inv_rpg',
        title: 'RPG 跑团测试世界',
        protagonistName: '旅人',
        capabilities: {
          storyPhases: true,
          regions: true,
          worldEntities: { enabled: true, kinds: ['place', 'faction', 'item'] },
          entityMetrics: { protagonist: true, character: true },
          directives: true,
        },
        meters: [{ key: 'hp', label: '生命', min: 0, max: 100, defaultValue: 100 }],
        characterMetrics: [
          { key: 'hp', label: '生命', min: 0, max: 100, defaultValue: 60 },
          { key: 'mp', label: '法力', min: 0, max: 60, defaultValue: 20 },
        ],
        customModules: [
          { id: 'mod_skills', label: '技能熟练度', schema: 'item_list', chroniclerRule: '正文中使用技能后提升其熟练度。', maxEntries: 8 },
        ],
        storyDirectives: [
          { id: 'quest_relic', title: '遗迹探寻任务', kind: 'scheduled_event', lifecycle: 'until_resolved', condition: { requiredRegions: ['遗迹'] }, instruction: '遗迹深处的祭坛封印尚未解除。' },
        ],
        regions: [{ id: 'r_town', name: '新手村' }, { id: 'r_dungeon', name: '遗迹' }],
      };
      const rpgEntities: WorldPackEntity[] = [
        makeStaticEntity({
          id: 'ent_rpg_mage', comment: 'L1-【角色】法师米拉', category: 'character',
          mvuNames: ['米拉'], aliases: [], keywords: ['米拉'],
          card: '米拉，队中法师。', content: '详卡：擅长火球与护盾。', region: '新手村',
        }),
        makeStaticEntity({
          id: 'ent_rpg_town', comment: 'L1-【据点】新手村', category: 'scene_geo',
          mvuNames: ['新手村'], aliases: [], keywords: ['新手村'],
          card: '冒险者据点。', content: '详卡。', region: '新手村',
        }),
        makeStaticEntity({
          id: 'ent_rpg_dungeon', comment: 'L1-【据点】遗迹', category: 'scene_geo',
          mvuNames: ['遗迹'], aliases: [], keywords: ['遗迹'],
          card: '古代遗迹。', content: '详卡。', region: '遗迹',
        }),
        makeStaticEntity({
          id: 'ent_rpg_stone', comment: 'L1-【道具】传送石', category: 'item',
          mvuNames: ['传送石'], aliases: [], keywords: ['传送石'],
          card: '可往返据点与遗迹的传送石。', content: '详卡。', region: '遗迹',
        }),
      ];
      const rpgState: LiveWorldState = {
        ...makeMinimalKernelState('新手村·广场'),
        world: { ...makeMinimalKernelState().world, location: '新手村·广场', region: '新手村', phase: 1 },
        protagonist: { name: '旅人', baseAge: 20, age: 20, meters: { hp: 100 }, currentFocus: '整备出发' },
        characters: {
          米拉: {
            status: '活跃', role: '法师', attitude: '信赖', delta: '结伴冒险',
            tier: 'core',
            cse: { core: '冷静', adaptive: '博学', situational: '蓄势待发' },
            directedStances: {}, cseHistory: [], metrics: { hp: 60, mp: 20 },
          },
        },
        modules: { mod_skills: { kind: 'item_list', items: [{ name: '火球术', detail: '熟练度3级', count: 3 }] } },
      };
      // 队友角色指标水合与增长
      const rpgMeterSt = projectWorldState(rpgState, [
        makeStoredEvent('rp1', 't1', 'chronicler', { type: 'METER_CHANGED', scope: 'character', target: '米拉', meterKey: 'mp', delta: 10, reason: '法力药水' }),
      ], { meta: rpgMeta, allEntities: rpgEntities });
      assert.equal(rpgMeterSt.characters['米拉']?.metrics?.mp, 30, 'T30④: 队友指标必须以 defaultValue=20 为基准增长');
      // 主角随身道具跨区随行
      const rpgCrossState: LiveWorldState = {
        ...rpgState,
        worldEntities: {
          'item:传送石': {
            key: 'item:传送石', name: '传送石', kind: 'item', status: 'active',
            owner: '旅人', region: '遗迹', summary: '可往返据点与遗迹的传送石', createdTurnId: 't1', updatedTurnId: 't1',
          },
        },
      };
      const rpgDir = buildLiveScopedDirectory({
        state: rpgCrossState, meta: rpgMeta, ageReport: computeAgeReport(rpgCrossState, rpgMeta.calendarConfig),
        allEntities: rpgEntities, currentRegion: '新手村',
      });
      assert.equal(rpgDir.includes('传送石'), true, 'T30④: 主角随身道具必须跨大区随行可见');
      const rpgRun = await runScenarioE2E({
        label: 'RPG 跑团冒险', meta: rpgMeta, initState: rpgCrossState, entities: rpgEntities,
        opening: { scenarioId: 'scenario_default', id: 'op_rpg', title: '集结新手村', description: 'd', content: '〔新手村·广场〕旅人与米拉集结。', initialLocation: '新手村·广场' },
        actionText: '检查技能熟练度后出发', proseText: '旅人翻开技能册，米拉校准了火球术的熟练度。',
        fileBase: 't30_rpg',
      });
      assert.equal(rpgRun.compiled.liveRosterText.includes('米拉'), true, 'T30④: 队友必须进入活体目录');
      assert.equal(rpgRun.compiled.liveRosterText.includes('生命:60'), true, 'T30④: 队友角色指标必须随目录渲染');
      assert.equal(rpgRun.compiled.customModulesText.includes('技能熟练度'), true, 'T30④: 自定义技能表必须进入 Pass 2 热区');
      assert.equal(rpgRun.compiled.customModulesText.includes('火球术'), true, 'T30④: 技能表条目必须随状态渲染');
      assert.equal(rpgRun.p3.charMeterSchemaDoc.includes('mp'), true, 'T30④: 场记必须携带队友指标规范');
      const rpgP2Text = flattenPromptText([rpgRun.p2]);
      assert.equal(rpgP2Text.includes('<custom_modules>'), true, 'T30④: 主笔热区必须注入 custom_modules');
      console.log('✅ T30④ RPG 跑团冒险（队友指标 + 随身道具跨区 + item_list 技能表） PASSED');
    }

    {
      // ⑤ 升级冒险：阶段跃迁指令 + 数值成长
      const growthMeta: WorldPackMeta = {
        ...makeMinimalKernelMeta(),
        id: 'test_inv_growth',
        title: '升级冒险测试世界',
        protagonistName: '陈渊',
        capabilities: { storyPhases: true, regions: true, entityMetrics: { protagonist: true }, directives: true },
        meters: [
          { key: 'exp', label: '经验', min: 0, max: 9999, defaultValue: 0 },
          { key: 'realm', label: '境界', min: 1, max: 9, defaultValue: 1 },
        ],
        phaseNames: { 1: '炼体', 2: '凝气', 3: '筑基' },
        storyDirectives: [
          { id: 'stage_qi', title: '阶段跃迁·凝气', kind: 'stage_shift', lifecycle: 'once', priority: 80, condition: { minPhase: 2, metricChecks: [{ scope: 'protagonist', key: 'exp', op: 'gte', value: 100 }] }, instruction: '陈渊突破至凝气期，气息绵长。' },
          { id: 'stage_base', title: '阶段跃迁·筑基', kind: 'stage_shift', lifecycle: 'once', priority: 90, condition: { minPhase: 3, metricChecks: [{ scope: 'protagonist', key: 'exp', op: 'gte', value: 500 }] }, instruction: '陈渊筑基成功，道台稳固。' },
        ],
        regions: [{ id: 'r_sect', name: '青云宗' }],
      };
      const growthEntities: WorldPackEntity[] = [
        makeStaticEntity({
          id: 'ent_growth_sect', comment: 'L1-【据点】青云宗', category: 'scene_geo',
          mvuNames: ['青云宗'], aliases: [], keywords: ['青云宗'],
          card: '青云宗山门。', content: '详卡。', region: '青云宗',
        }),
        makeStaticEntity({
          id: 'ent_growth_elder', comment: 'L1-【角色】传功长老', category: 'character',
          mvuNames: ['传功长老'], aliases: [], keywords: ['传功长老'],
          card: '传功长老。', content: '详卡。', region: '青云宗',
        }),
      ];
      const growthState: LiveWorldState = {
        ...makeMinimalKernelState('青云宗·演武场'),
        world: { ...makeMinimalKernelState().world, location: '青云宗·演武场', region: '青云宗', phase: 2, phaseName: '凝气' },
        protagonist: { name: '陈渊', baseAge: 16, age: 16, meters: { exp: 150, realm: 2 }, currentFocus: '冲击瓶颈' },
      };
      // 数值成长与上限钳制
      const growthSt = projectWorldState(growthState, [
        makeStoredEvent('gr1', 't1', 'chronicler', { type: 'METER_CHANGED', meterKey: 'exp', delta: 250, reason: '剿灭妖兽' }),
        makeStoredEvent('gr2', 't1', 'chronicler', { type: 'METER_CHANGED', meterKey: 'realm', setValue: 9, reason: '突破' }),
      ], { meta: growthMeta, allEntities: growthEntities });
      assert.equal(growthSt.protagonist.meters.exp, 400, 'T30⑤: 经验必须按增量成长（150+250）');
      assert.equal(growthSt.protagonist.meters.realm, 9, 'T30⑤: 境界必须尊重 setValue 并受 max 钳制');
      // 阶段跃迁指令门控
      const growthEvalQi = evaluateStoryDirectives({ meta: growthMeta, state: growthState, currentRegion: '青云宗', allEntities: growthEntities });
      assert.equal(growthEvalQi.activeDirectives.some((d) => d.id === 'stage_qi'), true, 'T30⑤: 凝气期 + 经验 150 必须触发阶段跃迁指令');
      assert.equal(growthEvalQi.activeDirectives.some((d) => d.id === 'stage_base'), false, 'T30⑤: 未达筑基门槛严禁越阶触发');
      const growthStateLate: LiveWorldState = {
        ...growthState,
        world: { ...growthState.world, phase: 3, phaseName: '筑基' },
        protagonist: { name: '陈渊', baseAge: 16, age: 16, meters: { exp: 600, realm: 3 }, currentFocus: '稳固道台' },
      };
      const growthEvalBase = evaluateStoryDirectives({ meta: growthMeta, state: growthStateLate, currentRegion: '青云宗', allEntities: growthEntities });
      assert.equal(growthEvalBase.activeDirectives.some((d) => d.id === 'stage_base'), true, 'T30⑤: 筑基期 + 经验 600 必须触发高阶跃迁指令');
      const growthRun = await runScenarioE2E({
        label: '升级冒险', meta: growthMeta, initState: growthState, entities: growthEntities,
        opening: { scenarioId: 'scenario_default', id: 'op_growth', title: '入宗', description: 'd', content: '〔青云宗·演武场〕陈渊入宗修行。', initialLocation: '青云宗·演武场' },
        actionText: '冲击凝气瓶颈', proseText: '陈渊在演武场冲击瓶颈，气息节节攀升。',
        fileBase: 't30_growth',
      });
      assert.equal(growthRun.compiled.storyDirectivesText.includes('凝气期'), true, 'T30⑤: 阶段跃迁指令必须同源进入 story_directives');
      assert.equal(growthRun.compiled.liveRosterText.includes('经验：150'), true, 'T30⑤: 数值成长必须随活体目录渲染');
      assert.equal(growthRun.p3.meterSchemaDoc.includes('exp'), true, 'T30⑤: 场记必须携带成长指标规范');
      console.log('✅ T30⑤ 升级冒险（阶段跃迁指令门控 + 数值成长与钳制） PASSED');
    }

    {
      // ⑥ 规则怪谈与无限流：理智 defaultValue 阈值指令 + 副本 region 切换模块启停 + 生效 rule 免提及展开
      const horrorMeta: WorldPackMeta = {
        ...makeMinimalKernelMeta(),
        id: 'test_inv_horror',
        title: '规则怪谈无限流测试世界',
        protagonistName: '阿禾',
        capabilities: {
          regions: true,
          worldEntities: { enabled: true, kinds: ['item', 'rule'] },
          entityMetrics: { protagonist: true },
          directives: true,
        },
        meters: [{ key: 'sanity', label: '理智', min: 0, max: 100, defaultValue: 100 }],
        customModules: [
          {
            id: 'mod_patrol', label: '副本巡查表', schema: 'kv_map',
            fields: [{ key: 'patrol', label: '巡查', defaultValue: '未开始' }],
            chroniclerRule: '进入副本后更新巡查进度。', activeWhen: { requiredRegions: ['红月公寓'] },
          },
        ],
        storyDirectives: [
          {
            id: 'rule_madness', title: '理智崩塌预警', kind: 'condition_rule', lifecycle: 'until_resolved',
            condition: { metricChecks: [{ scope: 'protagonist', key: 'sanity', op: 'lt', value: 30 }] },
            resolvedCondition: { metricChecks: [{ scope: 'protagonist', key: 'sanity', op: 'gte', value: 60 }] },
            instruction: '理智濒危，幻听加剧，守则条款开始扭曲。',
          },
        ],
        regions: [{ id: 'r_main', name: '主神空间' }, { id: 'r_apt', name: '红月公寓' }],
      };
      const horrorEntities: WorldPackEntity[] = [
        makeStaticEntity({
          id: 'ent_horror_rule', comment: 'L1-【规则】红月公寓守则', category: 'rule',
          mvuNames: ['红月公寓守则'], aliases: [], keywords: ['守则'],
          card: '红月公寓住户守则。', content: '详卡：共十二条。', region: '红月公寓',
        }),
        makeStaticEntity({
          id: 'ent_horror_key', comment: 'L1-【道具】锈蚀钥匙', category: 'item',
          mvuNames: ['锈蚀钥匙'], aliases: [], keywords: ['钥匙'],
          card: '塔顶拾得的锈蚀钥匙。', content: '详卡。', region: '红月公寓',
        }),
      ];
      const horrorBaseState: LiveWorldState = {
        ...makeMinimalKernelState('红月公寓·404室'),
        world: {
          phase: 1, phaseName: '', scriptState: '求生',
          eraDate: '红月历·第三夜', elapsedDays: 3, elapsedYears: 0,
          location: '红月公寓·404室', region: '红月公寓', weather: '红月高悬',
        },
        protagonist: { name: '阿禾', baseAge: 17, age: 17, meters: {}, currentFocus: '弄清守则' },
        worldEntities: {
          'rule:血月禁忌': {
            key: 'rule:血月禁忌', name: '血月禁忌', kind: 'rule', status: 'active',
            region: '红月公寓', summary: '血月之夜不可应门',
            detail: '血月升起时，凡闻敲门声三声以上，绝不可应答，亦不可窥视猫眼。',
            createdTurnId: 't1', updatedTurnId: 't1',
          },
        },
      };
      // 理智 defaultValue=100：开局未写过事件时严禁误判为 0 触发疯结局指令
      const horrorFresh = evaluateStoryDirectives({ meta: horrorMeta, state: horrorBaseState, currentRegion: '红月公寓', allEntities: horrorEntities });
      assert.equal(horrorFresh.activeDirectives.some((d) => d.id === 'rule_madness'), false, 'T30⑥: 理智 defaultValue=100 必须防止开局误触发崩塌指令');
      const horrorLow: LiveWorldState = {
        ...horrorBaseState,
        protagonist: { ...horrorBaseState.protagonist, meters: { sanity: 20 } },
      };
      const horrorLowEval = evaluateStoryDirectives({ meta: horrorMeta, state: horrorLow, currentRegion: '红月公寓', allEntities: horrorEntities });
      assert.equal(horrorLowEval.activeDirectives.some((d) => d.id === 'rule_madness'), true, 'T30⑥: 理智跌破 30 必须触发阈值指令');
      assert.equal(horrorLowEval.triggeredOnceDirectiveIds.includes('rule_madness'), true, 'T30⑥: 阈值指令必须进入回合诞生触发列表');
      // 端到端（副本内）：模块激活 + 生效 rule 免提及展开
      const horrorRun = await runScenarioE2E({
        label: '规则怪谈与无限流', meta: horrorMeta, initState: horrorLow, entities: horrorEntities,
        opening: { scenarioId: 'scenario_default', id: 'op_horror', title: '坠入红月公寓', description: 'd', content: '〔红月公寓·404室〕阿禾坠入副本。', initialLocation: '红月公寓·404室' },
        actionText: '对照守则检查房门', proseText: '阿禾对照守则检查房门，敲门声恰好在此时响起第三声。',
        fileBase: 't30_horror',
      });
      assert.equal(horrorRun.compiled.activeCustomModuleIds.includes('mod_patrol'), true, 'T30⑥: 进入副本大区后副本专属模块必须自动激活');
      assert.equal(horrorRun.compiled.customModulesText.includes('副本巡查表'), true, 'T30⑥: 激活模块必须进入 Pass 2 热区');
      assert.equal(horrorRun.compiled.liveEntitiesText.includes('绝不可应答，亦不可窥视猫眼'), true, 'T30⑥: 当前大区生效动态 rule 必须免提及常驻展开 detail 原文条款');
      assert.equal(horrorRun.compiled.liveRosterText.includes('红月公寓守则'), true, 'T30⑥: 静态 rule 必须正常进入活体目录');
      const horrorP3UserHasPatrol = horrorRun.p3.worldEntitiesSnap.includes('血月禁忌');
      assert.equal(horrorP3UserHasPatrol, true, 'T30⑥: 场记快照必须携带生效规则实体');
      // 切回主神空间：副本模块必须 0 字休眠（activeWhen 自动启停）
      const horrorMainState: LiveWorldState = {
        ...horrorBaseState,
        world: { ...horrorBaseState.world, location: '主神空间·广场', region: '主神空间' },
        protagonist: { ...horrorBaseState.protagonist, meters: { sanity: 80 } },
      };
      const horrorMainRun = await runScenarioE2E({
        label: '规则怪谈与无限流·主神空间', meta: horrorMeta, initState: horrorMainState, entities: horrorEntities,
        opening: { scenarioId: 'scenario_default', id: 'op_horror_main', title: '回归主神空间', description: 'd', content: '〔主神空间·广场〕阿禾脱离副本。', initialLocation: '主神空间·广场' },
        actionText: '清点收获', proseText: '阿禾回到主神空间广场，副本的守则再也想不真切。',
        fileBase: 't30_horror_main',
      });
      assert.equal(horrorMainRun.compiled.activeCustomModuleIds.length, 0, 'T30⑥: 离开副本后专属模块必须自动卸载');
      assert.equal(horrorMainRun.compiled.customModulesText, '', 'T30⑥: 休眠模块在 Pass 2 中必须 0 字出现');
      const horrorMainText = flattenPromptText([horrorMainRun.p2]);
      assert.equal(horrorMainText.includes('副本巡查表'), false, 'T30⑥: 休眠模块在整份主笔 Prompt 中必须 0 字出现');
      assert.equal(horrorMainRun.compiled.liveEntitiesText.includes('绝不可应答，亦不可窥视猫眼'), false, 'T30⑥: 离区后旧副本 rule 条款必须 0 字卸载');
      assert.equal(horrorMainRun.compiled.activeDirectives.some((d) => d.id === 'rule_madness'), false, 'T30⑥: 理智回升至 80 后阈值指令必须退场');
      console.log('✅ T30⑥ 规则怪谈与无限流（理智默认值防误触 + 副本模块启停 + rule 免提及展开与卸载） PASSED');
    }

    // ==================== T31 (v0.7 复审收口回归): region 保留 / Pass3 条件裁剪与 eraDate / 通用动态实体 / lost=absent / 粘性基准 ====================
    {
      const t31Meta: WorldPackMeta = {
        ...makeMinimalKernelMeta(),
        id: 'wp_t31_audit_fix',
        capabilities: {
          referenceTimeline: false,
          storyPhases: true,
          calendarAging: false,
          regions: true,
          worldEntities: { enabled: true, kinds: ['place', 'faction', 'item', 'rule'] },
          entityMetrics: { protagonist: true },
          directives: true,
        },
        regions: [
          { id: 'r_hub', name: '中转大厅', aliases: ['大厅'] },
          { id: 'r_ward0', name: '零号病房', aliases: ['0号病房'] },
        ],
        meters: [{ key: 'energy', label: '灵能', min: 0, max: 100, defaultValue: 50 }],
        explicitSkills: [
          {
            id: 'scan',
            label: '灵能扫描',
            costMeterKey: 'energy',
            cost: 10,
            writerInstruction: '允许扫描',
            forbidInstruction: '禁止扫描',
          },
        ],
        customModules: [
          {
            id: 'mod_ward',
            label: '病房线索板',
            schema: 'kv_map',
            fields: [{ key: 'clue', label: '线索' }],
            chroniclerRule: '记录线索',
            activeWhen: { requiredRegions: ['零号病房'] },
          },
        ],
        storyDirectives: [
          {
            id: 'dir_manual',
            title: '查明院长去向',
            kind: 'custom',
            lifecycle: 'until_resolved',
            condition: { requiredRegions: ['零号病房'] },
            instruction: '调查院长失踪真相。',
          },
        ],
      };

      // 1. ENTITY_UPDATED & NPC_CREATED 显式 region 必须通过 Schema 并按大区别名归一化写入状态
      const parsedNpc = DomainEventSchema.safeParse({
        type: 'NPC_CREATED',
        name: '值班护士',
        tier: 'minor',
        role: '夜班护士',
        location: '未知暗门',
        region: '0号病房',
      });
      assert.equal(parsedNpc.success, true, 'T31: NPC_CREATED.region 必须通过 DomainEventSchema');
      const parsedUpd = DomainEventSchema.safeParse({
        type: 'ENTITY_UPDATED',
        name: '值班护士',
        location: '地下走廊',
        region: '大厅',
      });
      assert.equal(parsedUpd.success, true, 'T31: ENTITY_UPDATED.region 必须通过 DomainEventSchema');
      const initNoRegion = makeMinimalKernelState('零号病房·接待处');
      delete initNoRegion.world.region;
      const st31 = projectWorldState(
        initNoRegion,
        [
          makeStoredEvent('e31_1', 't1', 'chronicler', parsedNpc.data!),
          // 移步未知子地名后，基于初始 location 推导出的粘性基准大区「零号病房」仍应允许病房模块写入
          makeStoredEvent('e31_2', 't1', 'chronicler', { type: 'CLOCK_ADVANCED', daysDelta: 0, newYearCrossed: false, location: '地下未知暗道' }),
          makeStoredEvent('e31_3', 't1', 'chronicler', { type: 'MODULE_UPDATED', moduleId: 'mod_ward', op: 'set', key: 'clue', value: '红钥匙' }),
        ],
        { meta: t31Meta, allEntities: [] },
      );
      assert.equal(st31.world.region, '零号病房', 'T31: 未显式写 world.region 时必须从初始 location 推导并保持粘性大区');
      assert.equal(st31.characters['值班护士']?.region, '零号病房', 'T31: NPC_CREATED.region 必须经别名归一化写入角色大区');
      assert.equal(
        st31.modules?.mod_ward?.kind === 'kv_map' ? st31.modules.mod_ward.entries.clue : undefined,
        '红钥匙',
        'T31: 粘性大区保持后，未知子地名下病房模块写入必须被放行',
      );
      const st31Moved = projectWorldState(
        st31,
        [makeStoredEvent('e31_4', 't2', 'chronicler', parsedUpd.data!)],
        { meta: t31Meta, allEntities: [] },
      );
      assert.equal(st31Moved.characters['值班护士']?.region, '中转大厅', 'T31: ENTITY_UPDATED.region 必须归一化更新角色大区');

      // 2. Pass 3 Prompt：关算岁仍保留 eraDate；休眠模块与未激活指令在 system & user 均 0 字；激活后仅入 user 且 system 字节稳定；开算岁含 title/children
      const capture31 = (sink: { system: string; user: string }) =>
        (async (req: { system: Array<{ text: string }>; messages: Array<{ content: string }> }) => {
          sink.system = req.system.map((b) => b.text).join('\n');
          sink.user = req.messages.map((m) => m.content).join('\n');
          return {
            data: { floorMemory: { summary: '测试摘要。' }, events: [] },
            rawText: '{}',
            usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheCreateTokens: 0 },
            latencyMs: 1,
          };
        }) as never;
      const sheet31: DirectorBeatSheet = {
        generatedBy: 'turbo_deterministic', sceneSummary: 's', presentCharacters: ['阿禾'],
        beats: [{ act: 1, goal: 'g', tensionOrTwist: 't', characterAgendas: [] }],
        skillDecision: { allowed: false, skillId: null, cost: 0 },
        antiComplianceNotes: [], safetyNails: [], handoffHook: 'h', targetMinChars: 300,
      };
      const sinkDormant = { system: '', user: '' };
      await runChroniclerAndOptions({
        meta: t31Meta, allEntities: [], currentRegion: '中转大厅', preset, presetEngine,
        state: makeMinimalKernelState('中转大厅·广场'),
        actionIntent: { text: '休整' }, directorSheet: sheet31, proseText: '阿禾在大厅休整。',
        presentHints: ['阿禾'], recentArcTags: [],
        deps: { callAnthropicJson: capture31(sinkDormant) },
      });
      assert.equal(sinkDormant.system.includes('"eraDate"?'), true, 'T31: 关闭 calendarAging 时 CLOCK_ADVANCED 仍须保留 eraDate 表达倒计时/日期');
      assert.equal(sinkDormant.system.includes('sealed'), true, 'T31: WORLD_ENTITY_UPSERTED 枚举必须包含 sealed');
      assert.equal(`${sinkDormant.system}\n${sinkDormant.user}`.includes('MODULE_UPDATED'), false, 'T31: 全部模块休眠时 Pass 3 严禁出现 MODULE_UPDATED');
      assert.equal(`${sinkDormant.system}\n${sinkDormant.user}`.includes('DIRECTIVE_STATE_CHANGED'), false, 'T31: 无待核销指令时 Pass 3 严禁出现 DIRECTIVE_STATE_CHANGED');

      const sinkActive = { system: '', user: '' };
      await runChroniclerAndOptions({
        meta: t31Meta, allEntities: [], currentRegion: '零号病房', preset, presetEngine,
        state: st31,
        actionIntent: { text: '查看线索' }, directorSheet: sheet31, proseText: '阿禾在零号病房翻找病历。',
        presentHints: ['阿禾'], recentArcTags: [],
        deps: { callAnthropicJson: capture31(sinkActive) },
      });
      assert.equal(sinkDormant.system, sinkActive.system, 'T31: 模块与指令启停切换时 Pass 3 system 必须保持字节完全一致');
      assert.equal(sinkActive.user.includes('MODULE_UPDATED'), true, 'T31: 模块激活时 Pass 3 user 必须包含 MODULE_UPDATED 规范与快照');
      assert.equal(sinkActive.user.includes('DIRECTIVE_STATE_CHANGED'), true, 'T31: 待核销指令激活时 Pass 3 user 必须包含 DIRECTIVE_STATE_CHANGED 规范');

      const sinkAging = { system: '', user: '' };
      await runChroniclerAndOptions({
        meta: { ...t31Meta, capabilities: { ...t31Meta.capabilities, calendarAging: true } },
        allEntities: [], currentRegion: '中转大厅', preset, presetEngine,
        state: makeMinimalKernelState('中转大厅·广场'),
        actionIntent: { text: '问候' }, directorSheet: sheet31, proseText: '阿禾问候众人。',
        presentHints: ['阿禾'], recentArcTags: [],
        deps: { callAnthropicJson: capture31(sinkAging) },
      });
      assert.equal(sinkAging.system.includes('"title"?, "children"?'), true, 'T31: 开启 calendarAging 时 ENTITY_UPDATED 必须暴露 title 与 children');

      // 3. region:'通用' 动态实体、大区别名、sealed 渲染、lost 判 absent 与 explicitSkill 默认值
      const st31Entities: LiveWorldState = {
        ...st31,
        worldEntities: {
          'rule:全区通用守则': {
            key: 'rule:全区通用守则', name: '全区通用守则', kind: 'rule', status: 'active',
            region: '通用', summary: '任何副本不可直视镜面', detail: '镜面条款全文：遇镜必闭目三息。',
            createdTurnId: 't1', updatedTurnId: 't1',
          },
          'item:封印玉匣': {
            key: 'item:封印玉匣', name: '封印玉匣', kind: 'item', status: 'sealed',
            owner: '阿禾', summary: '被三道封条锁死', createdTurnId: 't1', updatedTurnId: 't1',
          },
          'item:遗失挂坠': {
            key: 'item:遗失挂坠', name: '遗失挂坠', kind: 'item', status: 'lost',
            summary: '遗失在走廊', createdTurnId: 't1', updatedTurnId: 't1',
          },
        },
      };
      const dir31 = buildLiveScopedDirectory({
        state: st31Entities, meta: t31Meta, ageReport: computeAgeReport(st31Entities),
        allEntities: [], currentRegion: '0号病房',
      });
      assert.equal(dir31.includes('全区通用守则'), true, 'T31: region=通用 的动态规则在大区视角下必须可见');
      const staticBox = makeStaticEntity({
        id: 'ent_box', comment: 'L1-【道具】封印玉匣', category: 'item',
        mvuNames: ['封印玉匣'], aliases: [], keywords: ['玉匣'], card: '古匣', content: '详卡',
      });
      const liveSec31 = renderLiveEntitiesSection({
        activatedEntities: [staticBox],
        entityDetailLevels: { [staticBox.id]: 'full' },
        cseLinkedNames: [],
        mentionedContextNames: [],
        state: st31Entities,
        meta: t31Meta,
        currentRegion: '0号病房',
        presentList: ['阿禾'],
      });
      assert.equal(liveSec31.includes('镜面条款全文'), true, 'T31: region=通用 动态 rule 必须跨区免提及展开详情');
      assert.equal(liveSec31.includes('已封印'), true, 'T31: status=sealed 必须渲染为「已封印」而非「已归档」');
      const liveSec31Disabled = renderLiveEntitiesSection({
        activatedEntities: [],
        entityDetailLevels: {},
        cseLinkedNames: [],
        mentionedContextNames: ['全区通用守则'],
        state: st31Entities,
        meta: { ...t31Meta, capabilities: { ...t31Meta.capabilities, worldEntities: { enabled: false, kinds: [] } } },
        currentRegion: '0号病房',
        presentList: ['阿禾'],
      });
      assert.equal(liveSec31Disabled.includes('镜面条款全文'), false, 'T31: 关闭 worldEntities 能力后严禁展开动态涌现实体详情');

      const lostAbsentCheck = evaluateConditionSpec(
        { worldEntityChecks: [{ kind: 'item', name: '遗失挂坠', absent: true }] },
        { state: st31Entities, currentRegion: '零号病房', meta: t31Meta, allEntities: [] },
      );
      assert.equal(lostAbsentCheck.matched, true, 'T31: worldEntityChecks.absent 必须将 status=lost 视为不在场');

      const skillDec = resolveExplicitSkillDecision(
        { text: '扫描房间', explicitSkill: { skillId: 'scan' } },
        makeMinimalKernelState('中转大厅·广场'),
        t31Meta,
      );
      assert.equal(skillDec.allowed, true, 'T31: resolveExplicitSkillDecision 在槽位未写入前必须采用 meter.defaultValue(50)');
      console.log('✅ T31 (v0.7 审计收口) region 保留 / Pass3 条件裁剪与 eraDate / 通用动态实体 / lost=absent / 粘性大区 PASSED');
    }

    // ==================== T32: v0.8 Batch 8A（SDK 协议 / countDelta 全边界 / 400&409 强校验 / stagedStateEvents 四段序与 L0 零污染 / skillId 幂等） ====================
    {
      const t32Meta: WorldPackMeta = {
        ...makeMinimalKernelMeta(),
        id: 'wp_t32_8a',
        title: 'v0.8 8A 扩展底座测试卡',
        protagonistName: '林风',
        capabilities: {
          storyPhases: true,
          regions: true,
          worldEntities: { enabled: true, kinds: ['item', 'faction', 'place', 'rule'] },
          entityMetrics: { protagonist: true, character: true, faction: true },
          directives: true,
        },
        regions: [{ id: 'r_town', name: '青石镇' }],
        meters: [
          { key: 'mp', label: '灵气', min: 0, max: 100, defaultValue: 60, allowChroniclerDecrease: false },
          { key: 'gold', label: '金币', min: 0, max: 9999, defaultValue: 100 },
        ],
        characterMetrics: [{ key: 'trust', label: '信任', min: -100, max: 100, defaultValue: 0 }],
        factionMetrics: [{ key: 'reputation', label: '声望', min: 0, max: 100, defaultValue: 50 }],
        customModules: [
          {
            id: 'bag',
            label: '行囊清单',
            schema: 'item_list',
            chroniclerRule: '记录消耗品',
            showInPrompt: true,
          },
          {
            id: 'combat_log',
            label: '战备只读舱',
            schema: 'metric_map',
            fields: [
              { key: 'combo', label: '连击', min: 0, max: 20, defaultValue: 0, chroniclerWrite: 'readonly' },
            ],
            chroniclerRule: '只读',
            activeWhen: { minPhase: 2 },
            showInPrompt: false,
          },
        ],
        explicitSkills: [
          {
            id: 'skill_slash',
            label: '裂空斩',
            costMeterKey: 'mp',
            cost: 15,
            triggerRegex: '裂空斩',
            proseMatchKeyword: '裂空斩',
            writerInstruction: '扣减 {cost} 灵气施展裂空斩。',
            forbidInstruction: '未发动时禁扣灵气。',
          },
        ],
        storyDirectives: [
          {
            id: 'dir_once_8a',
            title: '试炼开启',
            kind: 'stage_shift',
            lifecycle: 'once',
            condition: { minPhase: 1 },
            instruction: '试炼钟声敲响。',
          },
        ],
        phaseNames: { 1: '初入', 2: '历练' },
      };

      const t32Init: LiveWorldState = {
        ...makeMinimalKernelState('青石镇·坊市'),
        world: { ...makeMinimalKernelState('青石镇·坊市').world, region: '青石镇', phase: 1, phaseName: '初入' },
        protagonist: { name: '林风', baseAge: 20, age: 20, meters: { mp: 60, gold: 100 }, currentFocus: '整备' },
        worldEntities: {
          'item:回气丹': {
            key: 'item:回气丹', name: '回气丹', kind: 'item', status: 'active',
            owner: '林风', count: 1, summary: '恢复灵气', createdTurnId: 't0', updatedTurnId: 't0',
          },
          'item:断刃': {
            key: 'item:断刃', name: '断刃', kind: 'item', status: 'destroyed',
            owner: '林风', count: 1, summary: '已折断', createdTurnId: 't0', updatedTurnId: 't0',
          },
          'item:旧符箓': {
            key: 'item:旧符箓', name: '旧符箓', kind: 'item', status: 'consumed',
            owner: '林风', count: 5, summary: '曾用完', createdTurnId: 't0', updatedTurnId: 't0',
          },
        },
        modules: {
          bag: { kind: 'item_list', items: [{ name: '火把', detail: '照明', count: 2 }] },
        },
      };

      // 1. countDelta 全边界投影断言（WORLD_ENTITY_UPSERTED + MODULE_UPDATED item_list）
      const projCountDelta = projectWorldState(
        t32Init,
        [
          // 不存在 + countDelta <= 0 -> no-op，严禁生幽灵实体
          makeStoredEvent('cd1', 't1', 'user_edit', { type: 'WORLD_ENTITY_UPSERTED', kind: 'item', name: '幽灵石', countDelta: -1 }),
          // 不存在 + countDelta > 0 -> baseCount=0 => count=3
          makeStoredEvent('cd2', 't1', 'user_edit', { type: 'WORLD_ENTITY_UPSERTED', kind: 'item', name: '灵石', countDelta: 3 }),
          // active(count=1) + countDelta=-1 默认 consumeOnZero => count=0, status='consumed'
          makeStoredEvent('cd3', 't1', 'user_edit', { type: 'WORLD_ENTITY_UPSERTED', kind: 'item', name: '回气丹', countDelta: -1 }),
          // consumed(旧 count=5) + countDelta<=0 -> no-op
          makeStoredEvent('cd4', 't1', 'user_edit', { type: 'WORLD_ENTITY_UPSERTED', kind: 'item', name: '旧符箓', countDelta: -2 }),
          // consumed(旧 count=5) + countDelta=+2 -> 以 baseCount=0 起算得 2 并复原 active
          makeStoredEvent('cd5', 't1', 'user_edit', { type: 'WORLD_ENTITY_UPSERTED', kind: 'item', name: '旧符箓', countDelta: 2 }),
          // destroyed + chronicler countDelta=+1 + status=active -> 拦截
          makeStoredEvent('cd6', 't1', 'chronicler', { type: 'WORLD_ENTITY_UPSERTED', kind: 'item', name: '断刃', countDelta: 1, status: 'active' }),
          // destroyed + user_edit countDelta=+1 (无显式 status) -> no-op，严禁隐式复原或改写计数
          makeStoredEvent('cd7', 't1', 'user_edit', { type: 'WORLD_ENTITY_UPSERTED', kind: 'item', name: '断刃', countDelta: 1 }),
          // consumeOnZero: false 归零保持 active
          makeStoredEvent('cd8', 't1', 'user_edit', { type: 'WORLD_ENTITY_UPSERTED', kind: 'item', name: '灵石', countDelta: -3, consumeOnZero: false }),
          // 绝对 count 与 countDelta 同传 -> 绝对 count 优先
          makeStoredEvent('cd9', 't1', 'user_edit', { type: 'WORLD_ENTITY_UPSERTED', kind: 'item', name: '灵石', count: 9, countDelta: -2 }),
          // item_list 不存在 + countDelta <= 0 -> no-op
          makeStoredEvent('cd10', 't1', 'user_edit', { type: 'MODULE_UPDATED', moduleId: 'bag', op: 'upsert', key: '空瓶', countDelta: -1 }),
          // item_list 存在(count=2) + countDelta=-2 -> 移除
          makeStoredEvent('cd11', 't1', 'user_edit', { type: 'MODULE_UPDATED', moduleId: 'bag', op: 'upsert', key: '火把', countDelta: -2 }),
          // item_list 不存在 + countDelta=+4 -> 新增 count=4
          makeStoredEvent('cd12', 't1', 'user_edit', { type: 'MODULE_UPDATED', moduleId: 'bag', op: 'upsert', key: '干粮', countDelta: 4, detail: '行军口粮' }),
        ],
        { meta: t32Meta, allEntities: [] },
      );
      assert.equal(projCountDelta.worldEntities?.['item:幽灵石'], undefined, 'T32: 不存在实体 countDelta<=0 必须 no-op');
      assert.equal(projCountDelta.worldEntities?.['item:回气丹']?.count, 0, 'T32: 回气丹减至 0');
      assert.equal(projCountDelta.worldEntities?.['item:回气丹']?.status, 'consumed', 'T32: 减至 0 默认自动置 consumed');
      assert.equal(projCountDelta.worldEntities?.['item:旧符箓']?.count, 2, 'T32: consumed 复原必须以 baseCount=0 起算');
      assert.equal(projCountDelta.worldEntities?.['item:旧符箓']?.status, 'active', 'T32: consumed 增数自动复原 active');
      assert.equal(projCountDelta.worldEntities?.['item:断刃']?.status, 'destroyed', 'T32: destroyed 无显式 status 时 countDelta 严禁隐式复原');
      assert.equal(projCountDelta.worldEntities?.['item:断刃']?.count, 1, 'T32: destroyed 无显式 status 时 countDelta 严禁改写计数');
      assert.equal(projCountDelta.worldEntities?.['item:灵石']?.count, 9, 'T32: 绝对 count 与 countDelta 同传时绝对 count 优先');
      assert.equal(projCountDelta.worldEntities?.['item:灵石']?.status, 'active', 'T32: consumeOnZero=false 归零后保持 active');
      const bagMod = projCountDelta.modules?.bag;
      assert.equal(bagMod?.kind === 'item_list' && bagMod.items.some((x) => x.name === '空瓶'), false, 'T32: item_list 不存在项 countDelta<=0 跳过');
      assert.equal(bagMod?.kind === 'item_list' && bagMod.items.some((x) => x.name === '火把'), false, 'T32: item_list 减至 <=0 自动移除');
      assert.equal(bagMod?.kind === 'item_list' && bagMod.items.find((x) => x.name === '干粮')?.count, 4, 'T32: item_list 新建 countDelta=+4 得 4');
      assert.equal(sanitizeRawDomainEvent({ type: 'WORLD_ENTITY_UPSERTED', kind: 'item', name: '灵石', countDelta: '-2' })?.countDelta, -2, 'T32: sanitizeRawDomainEvent 须转换字符串 countDelta');

      // 2. <world_extension_context> 仅入 L2 热区，L0_cold 与 L1_window 字节级 0 污染；无载荷严格 0 字节
      const charCanon32 = new EntityCanonicalizer({ entities: [], state: t32Init });
      const weCanon32 = new WorldEntityCanonicalizer({ entities: [], state: t32Init });
      const p0Compiled32: CompiledTurnContext = {
        ...makeMinimalCompiled(),
        presentCharacterHints: ['林风'],
        currentRegion: '青石镇',
      };
      const sheet32 = makeScenarioSheet('林风');
      const baseTurn0: TurnRecord = {
        id: 't0', parentId: null, turnIndex: 0, userInput: '', actionIntent: null,
        proseText: '序幕：青石镇微雨。', proseVersion: 1, directorSheet: null, options: [],
        guardrailAlerts: [], activatedLoreIds: [], metrics: {}, aftermathStatus: 'complete', createdAt: 1,
      };
      const p2Plain = assemblePass2WriterPrompt({
        meta: t32Meta, constantEntities: [], preset, presetEngine, state: t32Init,
        l2Volumes: [], windowTurns: [baseTurn0], compiled: p0Compiled32, directorSheet: sheet32,
        actionIntent: { text: '巡视坊市' },
      });
      assert.equal(flattenPromptText([p2Plain]).includes('<world_extension_context>'), false, 'T32: 无微件载荷时严禁出现 <world_extension_context>');
      const p2WithExt = assemblePass2WriterPrompt({
        meta: t32Meta, constantEntities: [], preset, presetEngine, state: t32Init,
        l2Volumes: [], windowTurns: [baseTurn0], compiled: p0Compiled32, directorSheet: sheet32,
        actionIntent: {
          text: '服下回气丹巡视坊市',
          extensionContexts: [{ extensionId: 'dice_panel', title: '检定面板', content: '洞察检定 18/12 成功' }],
          stagedStateEvents: [
            { type: 'WORLD_ENTITY_UPSERTED', kind: 'item', name: '回气丹', countDelta: -1 },
            { type: 'WORLD_ENTITY_UPSERTED', kind: 'item', name: '幽灵石', countDelta: -1 }, // no-op 须自动跳过
          ],
        },
      });
      assert.equal(p2Plain.systemBlocks[0].text, p2WithExt.systemBlocks[0].text, 'T32: L0_cold 前缀必须 100% 字节恒定零污染');
      assert.equal(p2Plain.messages[0].content, p2WithExt.messages[0].content, 'T32: L1_window 必须零污染');
      const hotMsg32 = String(p2WithExt.messages[p2WithExt.messages.length - 1].content);
      assert.ok(hotMsg32.includes('<world_extension_context>') && hotMsg32.includes('洞察检定 18/12 成功'), 'T32: L2 热区必须包含扩展上下文');
      assert.ok(hotMsg32.includes('回气丹') && hotMsg32.includes('consumed'), 'T32: L2 热区必须包含有效 stagedStateEvents 段前→段后摘要');
      assert.equal(hotMsg32.includes('幽灵石'), false, 'T32: no-op stagedStateEvents 必须自动跳过不污染摘要');

      // 3. 隔离 Hono HTTP 验收：/state-events 400 引用校验 + 409 rejectIfAftermathBusy + /turns/stream 入流前 400 强校验
      const t32AppDir = path.join(tmpDir, 't32_app');
      const t32WpDir = path.join(t32AppDir, 'worldpacks');
      const t32SaveDir = path.join(t32AppDir, 'saves');
      fs.mkdirSync(t32WpDir, { recursive: true });
      fs.mkdirSync(t32SaveDir, { recursive: true });
      const t32WpStore = new WorldPackStore(path.join(t32WpDir, `${t32Meta.id}.worldpack.sqlite`));
      t32WpStore.writeBundle({
        meta: t32Meta, scenarios: [{ id: 'scenario_default', title: '默认场景', description: '', initialState: t32Init }],
        openings: [{ scenarioId: 'scenario_default', id: 'op1', title: '初入', description: 'd', content: '青石镇初晴。', initialLocation: '青石镇·坊市' }],
        entities: [], relations: [],
      });
      t32WpStore.close();

      const t32Queue = new AftermathQueueManager();
      const t32Coord = new SaveMutationCoordinator();
      const t32Ctx = createAppContext({
        savesDir: t32SaveDir, worldPacksDir: t32WpDir,
        aftermathQueue: t32Queue, coordinator: t32Coord, skipProcessHooks: true,
      });
      try {
        const createRes = await t32Ctx.app.request('/api/saves', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ worldPackId: t32Meta.id, openingId: 'op1', title: 'T32 存档' }),
        });
        assert.equal(createRes.status, 200);
        const created32 = (await createRes.json()) as { meta: { id: string; headTurnId: string } };
        const svId32 = created32.meta.id;

        // 3a. /state-events 拼错 meterKey / 缺 target / 未知 moduleId / 白名单外 key / 非法 op -> 400
        const badCases: unknown[][] = [
          [{ type: 'METER_CHANGED', scope: 'protagonist', meterKey: 'nonexistent_mp', delta: -5, reason: 'x' }],
          [{ type: 'METER_CHANGED', scope: 'character', meterKey: 'trust', delta: 5, reason: 'missing target' }],
          [{ type: 'MODULE_UPDATED', moduleId: 'no_such_mod', op: 'set', key: 'a', value: 'b' }],
          [{ type: 'MODULE_UPDATED', moduleId: 'combat_log', op: 'set', key: 'illegal_key', value: 1 }],
          [{ type: 'MODULE_UPDATED', moduleId: 'bag', op: 'set', key: '火把', value: 'x' }],
        ];
        for (const evs of badCases) {
          const r = await t32Ctx.app.request(`/api/saves/${svId32}/state-events`, {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ events: evs }),
          });
          assert.equal(r.status, 400, `T32: /state-events 必须以 400 拒绝非法引用 ${JSON.stringify(evs)}`);
        }

        // 3b. /turns/stream 入 streamSSE 前强校验（含禁 DIRECTIVE_STATE_CHANGED 与非法引用 -> HTTP 400 JSON）
        const badStreamDir = await t32Ctx.app.request(`/api/saves/${svId32}/turns/stream`, {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            text: '试探',
            stagedStateEvents: [{ type: 'DIRECTIVE_STATE_CHANGED', directiveId: 'dir_once_8a', status: 'resolved' }],
          }),
        });
        assert.equal(badStreamDir.status, 400, 'T32: /turns/stream 必须以 400 拒绝 stagedStateEvents 含 DIRECTIVE_STATE_CHANGED');
        const badStreamRef = await t32Ctx.app.request(`/api/saves/${svId32}/turns/stream`, {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            text: '试探',
            stagedStateEvents: [{ type: 'METER_CHANGED', scope: 'protagonist', meterKey: 'ghost_meter', delta: 1, reason: 'x' }],
          }),
        });
        assert.equal(badStreamRef.status, 400, 'T32: /turns/stream 必须以 400 拒绝 stagedStateEvents 非法指标引用');

        // 3c. /state-events rejectIfAftermathBusy=true 在后台场记忙碌时立返 409 AFTERMATH_BUSY（不挂起等待 drain）
        let releaseAftermath!: () => void;
        const holdPromise = new Promise<void>((resolve) => { releaseAftermath = resolve; });
        const busyJob = t32Queue.enqueue({
          saveId: svId32, turnId: created32.meta.headTurnId, turnIndex: 0, proseVersion: 1, operation: 'initial',
          task: async () => { await holdPromise; },
        });
        const t0Busy = Date.now();
        const busyRes = await t32Ctx.app.request(`/api/saves/${svId32}/state-events`, {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            rejectIfAftermathBusy: true,
            events: [{ type: 'METER_CHANGED', scope: 'protagonist', meterKey: 'gold', delta: 5, reason: 'test' }],
          }),
        });
        const busyElapsed = Date.now() - t0Busy;
        const busyJson = (await busyRes.json()) as { code?: string };
        releaseAftermath();
        await busyJob;
        assert.equal(busyRes.status, 409, 'T32: rejectIfAftermathBusy 忙碌时必须返 409');
        assert.equal(busyJson.code, 'AFTERMATH_BUSY', 'T32: 409 必须携带 code=AFTERMATH_BUSY');
        assert.ok(busyElapsed < 1500, `T32: 409 必须在 validate 阶段立即快返（实测 ${busyElapsed}ms）`);

        // 3d. 合法 /state-events 写入返回 200 并更新 state
        const okEvRes = await t32Ctx.app.request(`/api/saves/${svId32}/state-events`, {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            rejectIfAftermathBusy: true,
            events: [{ type: 'MODULE_UPDATED', moduleId: 'combat_log', op: 'set', key: 'combo', value: 5 }],
          }),
        });
        assert.equal(okEvRes.status, 200, 'T32: 合法微件 state-events 写入只读/休眠模块必须成功（user_edit 权限）');
        const okEvBody = (await okEvRes.json()) as { state: LiveWorldState };
        assert.equal(
          okEvBody.state.modules?.combat_log?.kind === 'metric_map' && okEvBody.state.modules.combat_log.values.combo,
          5,
          'T32: user_edit 写入只读/休眠模块必须生效',
        );
      } finally {
        t32Ctx.closeAll();
      }

      // 4. stagedStateEvents 四段序落 (layer=0, source='user_edit') + 删回清零 + resync 保留 + regenerate 清洗 + skillId 幂等不撞车 + Pass3 <turn_layer0_settled>
      const t32Store = new SaveStore(path.join(tmpDir, 't32_layer0.sqlite'));
      openStores.push(t32Store);
      const { rootTurn: t32Root } = t32Store.initNewSave({
        id: 'sv_t32_l0', title: 'L0/skillId', worldPackId: t32Meta.id,
        presetId: preset.id, openingId: 'op1', openingProse: '序幕', initialState: t32Init,
      });
      // 模拟同回合 stagedStateEvents 改动与技能同名 meterKey('mp')，同时正文正则命中技能「裂空斩」
      const t32Birth = buildTurnBirthEventsSegmented({
        preTurnResolvedDirectiveIds: [],
        triggeredOnceDirectiveIds: [],
        skillDecision: { allowed: true, skillId: 'skill_slash', skillLabel: '裂空斩', costMeterKey: 'mp', cost: 15, proseMatchKeyword: '裂空斩' },
        actionIntent: {
          text: '顺手消耗灵气并挥出裂空斩',
          stagedStateEvents: [
            { type: 'METER_CHANGED', scope: 'protagonist', meterKey: 'mp', delta: -5, reason: '微件辅助消耗' },
            { type: 'MODULE_UPDATED', moduleId: 'combat_log', op: 'set', key: 'combo', value: 3 },
          ],
        },
        wpMeta: t32Meta,
        charCanonicalizer: charCanon32,
        weCanonicalizer: weCanon32,
      });
      const t32Turn1 = t32Store.appendTurn({
        parentId: t32Root.id,
        userInput: '顺手消耗灵气并挥出裂空斩',
        actionIntent: {
          text: '顺手消耗灵气并挥出裂空斩',
          stagedStateEvents: [
            { type: 'METER_CHANGED', scope: 'protagonist', meterKey: 'mp', delta: -5, reason: '微件辅助消耗' },
            { type: 'MODULE_UPDATED', moduleId: 'combat_log', op: 'set', key: 'combo', value: 3 },
          ],
        },
        proseText: '林风运起灵气，挥出一记裂空斩破开浓雾。',
        directorSheet: {
          ...sheet32,
          skillDecision: { allowed: true, skillId: 'skill_slash', skillLabel: '裂空斩', costMeterKey: 'mp', cost: 15, proseMatchKeyword: '裂空斩' },
        },
        activatedLoreIds: [],
        metrics: {},
        initialSystemEvents: t32Birth.allEvents,
      });
      const storedT1Events = t32Store.getTurnEvents(t32Turn1.id);
      assert.equal(storedT1Events.length, 2);
      assert.ok(storedT1Events.every((e) => e.layer === 0 && e.source === 'user_edit'), 'T32: stagedStateEvents 必须落 (layer=0, source=user_edit)');

      // 运行 Pass 3（Mock 逻辑模型）：验证 ① Pass 3 user 携带 <turn_layer0_settled> 且 system 不变；② 同名 mp 的 staged user_edit 不误吞 skill_slash 正则扣费；③ 再重抽 resync 不重复扣 skill_slash 且保留 layer=0 staged 事件！
      let capturedP3System = '';
      let capturedP3User = '';
      const mockP3Json = (async (p: { system: Array<{ text: string }>; messages: Array<{ content: string }> }) => {
        capturedP3System = p.system.map((s) => s.text).join('\n');
        capturedP3User = p.messages.map((m) => String(m.content)).join('\n');
        return {
          data: {
            floorMemory: { summary: '林风挥出裂空斩破雾。', presentEntities: ['林风'], locations: ['青石镇·坊市'] },
            events: [{ type: 'METER_CHANGED', scope: 'protagonist', meterKey: 'gold', delta: 10, reason: '拾得战利品' }],
            nextOptions: [],
          },
          latencyMs: 5,
          usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheCreateTokens: 0 },
        };
      }) as never;
      const p3First = await runPass3Aftermath({
        meta: t32Meta, worldPackEntities: [], preset, presetEngine, saveStore: t32Store,
        stateBeforeTurn: t32Init, turn: t32Turn1,
        actionIntent: t32Turn1.actionIntent!,
        directorSheet: t32Turn1.directorSheet!,
        deps: { callAnthropicJson: mockP3Json, embedSingle: async () => null },
      });
      assert.ok(capturedP3User.includes('<turn_layer0_settled>'), 'T32: Pass 3 user 必须包含 <turn_layer0_settled> 回执');
      assert.equal(capturedP3System.includes('<turn_layer0_settled>'), false, 'T32: Pass 3 system 严禁被动态 layer0 回执污染');
      assert.equal(p3First.newState.protagonist.meters.mp, 40, 'T32: mp=60 -5(staged) -15(skill_slash正则) = 40，严禁被同名 staged 误吞技能扣费');
      assert.equal(p3First.newState.protagonist.meters.gold, 110);

      // 重同步 resync（replaceExisting: true）：必须保留 layer=0 的 staged 与 skill_slash 且不二次扣费
      const p3Resync = await runPass3Aftermath({
        meta: t32Meta, worldPackEntities: [], preset, presetEngine, saveStore: t32Store,
        stateBeforeTurn: t32Init, turn: t32Turn1,
        actionIntent: t32Turn1.actionIntent!,
        directorSheet: t32Turn1.directorSheet!,
        replaceExisting: true,
        deps: { callAnthropicJson: mockP3Json, embedSingle: async () => null },
      });
      assert.equal(p3Resync.newState.protagonist.meters.mp, 40, 'T32: resync 必须保留 layer=0 staged 且由 skillId 幂等防止重复扣技能费');
      assert.equal(
        p3Resync.newState.modules?.combat_log?.kind === 'metric_map' && p3Resync.newState.modules.combat_log.values.combo,
        3,
        'T32: resync 必须保留 layer=0 的 staged 模块写入',
      );

      // regenerate 继承清洗：若世界包在线删掉了 combat_log，清洗层自动剔除失效引用保留合法事件
      const shrunkMeta: WorldPackMeta = { ...t32Meta, customModules: [t32Meta.customModules![0]] };
      const sanitizedInherited = sanitizeInheritedActionIntent({
        intent: {
          text: '重生成动作',
          stagedStateEvents: [
            { type: 'METER_CHANGED', scope: 'protagonist', meterKey: 'mp', delta: -5, reason: '合法' },
            { type: 'MODULE_UPDATED', moduleId: 'combat_log', op: 'set', key: 'combo', value: 3 },
            { type: 'DIRECTIVE_STATE_CHANGED', directiveId: 'dir_once_8a', status: 'resolved' },
          ],
        },
        wpMeta: shrunkMeta,
        charCanonicalizer: charCanon32,
        weCanonicalizer: weCanon32,
      });
      assert.equal(sanitizedInherited.stagedStateEvents?.length, 1, 'T32: regenerate 继承清洗必须跳过已删模块与 DIRECTIVE_STATE_CHANGED');
      assert.equal(sanitizedInherited.stagedStateEvents?.[0].type, 'METER_CHANGED');

      // 删回级联清零
      t32Store.deleteTurnAndDescendants({ turnId: t32Turn1.id });
      assert.equal(t32Store.getTurnEvents(t32Turn1.id).length, 0, 'T32: deleteTurnAndDescendants 必须级联清除 layer=0 stagedStateEvents');
      console.log('✅ T32 (v0.8 Batch 8A) countDelta 全边界 / L0 零污染 / 400&409 强校验 / layer=0 四段序与 skillId 幂等 PASSED');
    }

    // ==================== T33: v0.8 Batch 8C（纯确定性规则试演台 POST /api/worldpacks/:id/simulate） ====================
    {
      const t33AppDir = path.join(tmpDir, 't33_app');
      const t33WpDir = path.join(t33AppDir, 'worldpacks');
      const t33SaveDir = path.join(t33AppDir, 'saves');
      fs.mkdirSync(t33WpDir, { recursive: true });
      fs.mkdirSync(t33SaveDir, { recursive: true });

      const wpAMeta: WorldPackMeta = {
        ...makeMinimalKernelMeta(),
        id: 'wp_t33_a',
        title: '试演作品 A',
        protagonistName: '沈砚',
        capabilities: {
          storyPhases: true,
          regions: true,
          entityMetrics: { protagonist: true },
          directives: true,
        },
        regions: [{ id: 'r1', name: '王城' }, { id: 'r2', name: '边关' }],
        meters: [{ key: 'fame', label: '声望', min: 0, max: 100, defaultValue: 10 }],
        customModules: [
          {
            id: 'mod_p2',
            label: '二阶段密录',
            schema: 'kv_map',
            chroniclerRule: '记录密录',
            activeWhen: { minPhase: 2 },
          },
        ],
        storyDirectives: [
          {
            id: 'dir_fame50',
            title: '名动王城',
            kind: 'stage_shift',
            lifecycle: 'once',
            condition: { metricChecks: [{ scope: 'protagonist', key: 'fame', op: 'gte', value: 50 }] },
            instruction: '王城百姓传颂其名。',
          },
        ],
        phaseNames: { 1: '潜龙', 2: '出渊' },
      };
      const wpAInit: LiveWorldState = {
        ...makeMinimalKernelState('王城·书局'),
        world: { ...makeMinimalKernelState('王城·书局').world, region: '王城', phase: 1, phaseName: '潜龙' },
        protagonist: { name: '沈砚', baseAge: 22, age: 22, meters: { fame: 10 }, currentFocus: '读书' },
      };
      const wpAEntities: WorldPackEntity[] = [
        makeStaticEntity({
          id: 'ent_a_always', comment: 'L0-【规则】王城禁令', category: 'rule',
          activationPolicy: 'always', card: '禁令', content: '详卡',
        }),
        makeStaticEntity({
          id: 'ent_a_p2', comment: 'L1-【角色】边关大将', category: 'character',
          activationPolicy: 'semantic', minPhase: 2, region: '边关',
          mvuNames: ['韩烈'], card: '边关大将', content: '详卡',
        }),
      ];
      const wpAStore = new WorldPackStore(path.join(t33WpDir, 'wp_t33_a.worldpack.sqlite'));
      wpAStore.writeBundle({
        meta: wpAMeta, scenarios: [{ id: 'scenario_default', title: '默认场景', description: '', initialState: wpAInit }],
        openings: [{ scenarioId: 'scenario_default', id: 'op_a', title: '开篇', description: 'd', content: '王城清晨。', initialLocation: '王城·书局' }],
        entities: wpAEntities, relations: [],
      });
      wpAStore.close();

      const wpBMeta: WorldPackMeta = { ...makeMinimalKernelMeta(), id: 'wp_t33_b', title: '试演作品 B' };
      const wpBStore = new WorldPackStore(path.join(t33WpDir, 'wp_t33_b.worldpack.sqlite'));
      wpBStore.writeBundle({
        meta: wpBMeta, scenarios: [{ id: 'scenario_default', title: '默认场景', description: '', initialState: makeMinimalKernelState('港口') }],
        openings: [{ scenarioId: 'scenario_default', id: 'op_b', title: 'B', description: 'd', content: '港口。' }],
        entities: [], relations: [],
      });
      wpBStore.close();

      const t33Ctx = createAppContext({
        savesDir: t33SaveDir, worldPacksDir: t33WpDir,
        aftermathQueue: new AftermathQueueManager(), coordinator: new SaveMutationCoordinator(),
        skipProcessHooks: true,
      });
      try {
        // 1. 初始态试演 + 旧 /directory-preview 路由已移除
        const oldRouteRes = await t33Ctx.app.request('/api/worldpacks/wp_t33_a/directory-preview');
        assert.equal(oldRouteRes.status, 404, 'T33: 旧 GET /directory-preview 必须彻底移除');

        const simInitRes = await t33Ctx.app.request('/api/worldpacks/wp_t33_a/simulate', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({}),
        });
        assert.equal(simInitRes.status, 200);
        const simInit = (await simInitRes.json()) as {
          currentRegion: string;
          customModules: Array<{ id: string; active: boolean }>;
          storyDirectives: Array<{ id: string; status: string }>;
          entities: { semantic: Array<{ id: string; status: string }> };
          directoryText: string;
        };
        assert.equal(simInit.currentRegion, '王城');
        assert.equal(simInit.customModules.find((m) => m.id === 'mod_p2')?.active, false, 'T33: 阶段 1 时 mod_p2 休眠');
        assert.equal(simInit.storyDirectives.find((d) => d.id === 'dir_fame50')?.status, 'unmet');
        assert.equal(simInit.entities.semantic.find((e) => e.id === 'ent_a_p2')?.status, 'blocked_by_gate');
        assert.ok(simInit.directoryText.includes('沈砚'));

        // 2. 覆写 phase=2 + currentRegion=边关 + fame=60 -> 模块激活、指令激活、语义词条放行
        const simOvRes = await t33Ctx.app.request('/api/worldpacks/wp_t33_a/simulate', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            overrides: { phase: 2, currentRegion: '边关', metrics: { fame: 60 } },
          }),
        });
        assert.equal(simOvRes.status, 200);
        const simOv = (await simOvRes.json()) as {
          customModules: Array<{ id: string; active: boolean }>;
          storyDirectives: Array<{ id: string; status: string }>;
          entities: { semantic: Array<{ id: string; status: string }> };
        };
        assert.equal(simOv.customModules.find((m) => m.id === 'mod_p2')?.active, true);
        assert.equal(simOv.storyDirectives.find((d) => d.id === 'dir_fame50')?.status, 'active');
        assert.equal(simOv.entities.semantic.find((e) => e.id === 'ent_a_p2')?.status, 'eligible');

        // 3. 创建作品 A 存档与作品 B 存档：跨作品 baseSaveId 拦 400；同作品 baseSaveId + draftMeta 用 effectiveMeta 重放联动
        const saveARes = await t33Ctx.app.request('/api/saves', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ worldPackId: 'wp_t33_a', openingId: 'op_a', title: 'A存档' }),
        });
        const saveA = (await saveARes.json()) as { meta: { id: string } };
        const saveBRes = await t33Ctx.app.request('/api/saves', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ worldPackId: 'wp_t33_b', openingId: 'op_b', title: 'B存档' }),
        });
        const saveB = (await saveBRes.json()) as { meta: { id: string } };

        const crossRes = await t33Ctx.app.request('/api/worldpacks/wp_t33_a/simulate', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ baseSaveId: saveB.meta.id }),
        });
        assert.equal(crossRes.status, 400, 'T33: baseSaveId 跨作品必须返 HTTP 400');

        // 先在存档 A 写入 fame=65，再用 draftMeta 新加一条要求 fame>=60 的未保存指令试演，验证 effectiveMeta 重放联动
        await t33Ctx.app.request(`/api/saves/${saveA.meta.id}/state-events`, {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            events: [{ type: 'METER_CHANGED', scope: 'protagonist', meterKey: 'fame', delta: 55, reason: '功绩' }],
          }),
        });
        const draftSimRes = await t33Ctx.app.request('/api/worldpacks/wp_t33_a/simulate', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            baseSaveId: saveA.meta.id,
            draftMeta: {
              storyDirectives: [
                ...wpAMeta.storyDirectives!,
                {
                  id: 'dir_draft_only',
                  title: '草稿试演指令',
                  kind: 'custom',
                  lifecycle: 'once',
                  condition: { metricChecks: [{ scope: 'protagonist', key: 'fame', op: 'gte', value: 60 }] },
                  instruction: '草稿指令生效。',
                },
              ],
            },
          }),
        });
        assert.equal(draftSimRes.status, 200);
        const draftSim = (await draftSimRes.json()) as {
          source: string;
          storyDirectives: Array<{ id: string; status: string }>;
        };
        assert.equal(draftSim.source, 'save_live');
        assert.equal(draftSim.storyDirectives.find((d) => d.id === 'dir_draft_only')?.status, 'active', 'T33: baseSaveId + draftMeta 必须联动生效');

        // 4. 畸形覆写返 400
        const badOv1 = await t33Ctx.app.request('/api/worldpacks/wp_t33_a/simulate', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ overrides: { phase: 99 } }),
        });
        const badOv2 = await t33Ctx.app.request('/api/worldpacks/wp_t33_a/simulate', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ overrides: { metrics: { fame: 'not_a_number' } } }),
        });
        const badOv3 = await t33Ctx.app.request('/api/worldpacks/wp_t33_a/simulate', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ overrides: { directiveStates: { dir_fame50: { status: 'invalid' } } } }),
        });
        assert.equal(badOv1.status, 400, 'T33: phase 越界必须返 400');
        assert.equal(badOv2.status, 400, 'T33: metrics 非数字必须返 400');
        assert.equal(badOv3.status, 400, 'T33: directiveStates 畸形必须返 400');
      } finally {
        t33Ctx.closeAll();
      }
      console.log('✅ T33 (v0.8 Batch 8C) /simulate 初始态 / 跨作品 400 / baseSaveId+draftMeta 联动 / 畸形覆写 400 PASSED');
    }

    // ==================== T34: v0.8 Batch 8B-lite（StateEffect 五原语裁剪 / 单点 layer=0 onFireEffects / preTurnResolved 防误跑 / 21 项 Linter） ====================
    {
      const t34Meta: WorldPackMeta = {
        ...makeMinimalKernelMeta(),
        id: 'wp_t34_8b',
        title: 'v0.8 8B-lite 测试卡',
        protagonistName: '顾宁',
        capabilities: {
          referenceTimeline: false, // 刻意关闭参考轨，测 phase 保留 + scriptState 剥离
          storyPhases: true,
          worldEntities: { enabled: true, kinds: ['item'] },
          entityMetrics: { protagonist: true, character: false, faction: false },
          directives: true,
        },
        meters: [{ key: 'merit', label: '功勋', min: 0, max: 100, defaultValue: 0 }],
        buckets: [{ key: 'chronicle', label: '纪事' }],
        customModules: [
          {
            id: 'awards',
            label: '勋章舱',
            schema: 'kv_map',
            fields: [{ key: 'badge', label: '勋章', chroniclerWrite: 'readonly' }],
            chroniclerRule: '只读',
          },
        ],
        phaseNames: { 1: '初卷', 2: '次卷' },
        storyDirectives: [
          {
            id: 'dir_promote_p2',
            title: '立功晋阶',
            kind: 'stage_shift',
            lifecycle: 'once',
            condition: { metricChecks: [{ scope: 'protagonist', key: 'merit', op: 'gte', value: 10 }] },
            instruction: '顾宁因功升入次卷。',
            onFireEffects: [
              { kind: 'meter', scope: 'protagonist', meterKey: 'merit', op: 'delta', value: 5 },
              { kind: 'meter', scope: 'character', target: '某人', meterKey: 'favor', op: 'delta', value: 5 }, // characterMetrics 关闭 -> 须裁剪
              { kind: 'module', moduleId: 'awards', op: 'set', key: 'badge', value: '青铜勋章' },
              { kind: 'phase', phase: 2, scriptState: '偏离原著' }, // referenceTimeline=false -> 保留 phase=2、剥离 scriptState
              { kind: 'world_entity', entityKind: 'item', name: '功勋令牌', countDelta: 1, owner: '顾宁' },
              { kind: 'world_entity', entityKind: 'place', name: '禁地', summary: 'place 未启用' }, // place 未开启 -> 须裁剪
              { kind: 'bucket', bucketKey: 'chronicle', entryKey: '初捷', value: '首功入册' },
            ],
          },
          {
            id: 'dir_pre_resolved',
            title: '回合前即完成任务',
            kind: 'scheduled_event',
            lifecycle: 'until_resolved',
            condition: { minPhase: 1 },
            resolvedCondition: { metricChecks: [{ scope: 'protagonist', key: 'merit', op: 'gte', value: 10 }] },
            instruction: '不应误发奖励。',
            onFireEffects: [
              { kind: 'meter', scope: 'protagonist', meterKey: 'merit', op: 'delta', value: 50 },
            ],
          },
        ],
      };

      // 1. compileStateEffectsToEvents 五原语与能力精确裁剪
      const compiledEffs = compileStateEffectsToEvents(t34Meta.storyDirectives![0].onFireEffects, {
        meta: t34Meta,
        defaultReason: '测试',
      });
      assert.equal(compiledEffs.length, 5, 'T34: 未开启的 character meter 与 place 实体必须被精准裁剪，保留其余 5 条');
      const phaseEv = compiledEffs.find((e) => e.type === 'CLOCK_ADVANCED');
      assert.ok(phaseEv && phaseEv.type === 'CLOCK_ADVANCED' && phaseEv.phase === 2 && phaseEv.scriptState === undefined, 'T34: phase 必须保留且 scriptState 按 referenceTimeline=false 单独剥离');
      const noPhaseMeta: WorldPackMeta = {
        ...t34Meta,
        capabilities: { ...t34Meta.capabilities, storyPhases: false },
      };
      assert.equal(
        compileStateEffectsToEvents([{ kind: 'phase', phase: 2 }], { meta: noPhaseMeta }).length,
        0,
        'T34: storyPhases=false 时 phase 副作用必须被裁剪',
      );

      // 2. evaluateStoryDirectives + 单点 layer=0 落盘 + preTurnResolved 不误跑 onFireEffects + Pass 2 摘要分流 + Copilot 隔离
      const st34: LiveWorldState = {
        ...makeMinimalKernelState('官署'),
        protagonist: { name: '顾宁', baseAge: 21, age: 21, meters: { merit: 10 }, currentFocus: '汇报' },
      };
      const eval34 = evaluateStoryDirectives({
        meta: t34Meta, state: st34, currentRegion: '', allEntities: [],
      });
      assert.deepEqual(eval34.triggeredOnceDirectiveIds, ['dir_promote_p2']);
      assert.deepEqual(eval34.preTurnResolvedDirectiveIds, ['dir_pre_resolved']);
      assert.ok(
        eval34.storyDirectivesText.includes('本回触发自动结算') && eval34.storyDirectivesText.includes('阶段跃迁→第2阶段'),
        'T34: Pass 2 <story_directives> 必须附 1 行 onFireEffects 只读摘要',
      );
      const eval34Copilot = evaluateStoryDirectives({
        meta: t34Meta, state: st34, currentRegion: '', allEntities: [],
        copilotMode: true, unlockHiddenLore: false,
      });
      assert.equal(eval34Copilot.storyDirectivesText.includes('本回触发自动结算'), false, 'T34: 未开天眼 Copilot 严禁泄露隐藏 onFireEffects');

      const birth34 = buildTurnBirthEventsSegmented({
        preTurnResolvedDirectiveIds: eval34.preTurnResolvedDirectiveIds,
        triggeredOnceDirectiveIds: eval34.triggeredOnceDirectiveIds,
        skillDecision: { allowed: false, skillId: null, cost: 0 },
        actionIntent: { text: '呈递捷报' },
        wpMeta: t34Meta,
        charCanonicalizer: new EntityCanonicalizer({ entities: [], state: st34 }),
        weCanonicalizer: new WorldEntityCanonicalizer({ entities: [], state: st34 }),
      });
      assert.ok(birth34.allEvents.every((e) => e.layer === 0 && e.source === 'system_rule'), 'T34: onFireEffects 全部落 (layer=0, source=system_rule)');
      const projected34 = projectWorldState(
        st34,
        birth34.allEvents.map((e, i) => ({
          id: `e34_${i}`, turnId: 't1', layer: 0, seq: i + 1,
          payload: e.payload, enabled: true, source: e.source, createdAt: 0,
        })),
        { meta: t34Meta, allEntities: [] },
      );
      assert.equal(projected34.protagonist.meters.merit, 15, 'T34: 仅执行 dir_promote_p2(+5)，preTurnResolved 的 +50 严禁误跑');
      assert.equal(projected34.world.phase, 2, 'T34: phase 跃迁至 2');
      assert.equal(projected34.worldEntities?.['item:功勋令牌']?.count, 1, 'T34: world_entity countDelta=+1 生效');
      assert.equal(
        projected34.modules?.awards?.kind === 'kv_map' && projected34.modules.awards.entries.badge,
        '青铜勋章',
        'T34: system_rule 写入只读自定义模块生效',
      );
      assert.equal(projected34.buckets.chronicle?.初捷, '首功入册', 'T34: bucket 写入生效');
      assert.equal(projected34.directiveStates?.dir_pre_resolved?.status, 'resolved');

      // 展示严格分流：无微件上下文/stagedStateEvents 时 <world_extension_context> 保持 0 字节，绝不重复塞入 onFireEffects
      const extText34 = buildWorldExtensionContextText({
        actionIntent: { text: '呈递捷报' },
        stateBeforeStage4: projected34,
        stagedEvents: [],
        wpMeta: t34Meta,
        allEntities: [],
        charCanonicalizer: new EntityCanonicalizer({ entities: [], state: st34 }),
        weCanonicalizer: new WorldEntityCanonicalizer({ entities: [], state: st34 }),
      });
      assert.equal(extText34, '', 'T34: onFireEffects 严禁重复注入 <world_extension_context>');

      // 3. WorldPackLinter 新增 3 项副作用体检（18 → 21 项）
      const badEffectsMeta: WorldPackMeta = {
        ...t34Meta,
        storyDirectives: [
          {
            id: 'dir_bad_persist',
            title: '非法常驻带副作用',
            kind: 'condition_rule',
            lifecycle: 'persistent',
            condition: {},
            instruction: '常驻',
            onFireEffects: [{ kind: 'meter', scope: 'protagonist', meterKey: 'merit', op: 'delta', value: 1 }],
          },
          {
            id: 'dir_bad_refs',
            title: '悬空引用测试',
            kind: 'custom',
            lifecycle: 'once',
            condition: {},
            instruction: '悬空',
            onFireEffects: [
              { kind: 'meter', scope: 'protagonist', meterKey: 'unknown_m', op: 'delta', value: 1 },
              { kind: 'module', moduleId: 'awards', op: 'set', key: 'bad_field', value: 'x', countDelta: 1 },
              { kind: 'phase', phase: 9, scriptState: 's' },
              { kind: 'bucket', bucketKey: 'no_bucket', entryKey: 'k', value: 'v' },
              { kind: 'world_entity', entityKind: 'place', name: '旧城', count: 2, countDelta: 1 },
            ],
          },
        ],
      };
      const lint34 = lintWorldPack({
        meta: badEffectsMeta, scenarios: [{ id: 'scenario_default', title: '默认场景', description: '', initialState: st34 }], entities: [], relations: [], openings: [],
      });
      assert.ok(lint34.errors.some((e) => e.code === 'EFFECT_FORBIDDEN_ON_PERSISTENT'), 'T34: 必须检出 EFFECT_FORBIDDEN_ON_PERSISTENT error');
      assert.ok(lint34.errors.some((e) => e.code === 'EFFECT_DANGLING_REF'), 'T34: 必须检出 EFFECT_DANGLING_REF error');
      assert.ok(lint34.warnings.some((w) => w.code === 'EFFECT_DANGLING_REF' && w.message.includes('countDelta')), 'T34: 同配 count+countDelta 必须告警');
      assert.ok(lint34.warnings.some((w) => w.code === 'EFFECT_CAPABILITY_DISABLED'), 'T34: 必须检出 EFFECT_CAPABILITY_DISABLED warn');
      assert.ok(summarizeStateEffects(t34Meta.storyDirectives![0].onFireEffects, t34Meta).length === 5);
      console.log('✅ T34 (v0.8 Batch 8B-lite) 五原语裁剪 / 单点 layer=0 / preTurnResolved 防误跑 / 21 项 Linter PASSED');
    }

    // ==================== T35 (v0.9 Batch 9A): 全 XML 上下文协议净化与透视镜所见即所发 ====================
    {
      const turn0: TurnRecord = {
        id: 't35_0',
        parentId: null,
        turnIndex: 0,
        userInput: '',
        actionIntent: null,
        proseText: '风雪拍打驿站门扉，炉火微微摇晃。',
        proseVersion: 1,
        directorSheet: null,
        activatedLoreIds: [],
        metrics: {},
        options: [],
        guardrailAlerts: [],
        aftermathStatus: 'complete',
        createdAt: 1,
      };
      const turn1: TurnRecord = {
        id: 't35_1',
        parentId: 't35_0',
        turnIndex: 1,
        userInput: '推门察看外头脚印。',
        actionIntent: { text: '推门察看外头脚印。', directorMode: 'turbo' },
        proseText: '门闩拉开半寸，寒风裹着碎雪灌进厅堂，台阶上留着两串尚新的马靴印。',
        proseVersion: 1,
        directorSheet: null,
        activatedLoreIds: [],
        metrics: {},
        options: [],
        guardrailAlerts: [],
        aftermathStatus: 'complete',
        createdAt: 2,
      };
      const p35 = assemblePass2WriterPrompt({
        meta,
        constantEntities: [],
        preset,
        presetEngine,
        state: initState,
        l2Volumes: [],
        windowTurns: [turn0, turn1],
        compiled: makeMinimalCompiled(),
        directorSheet: {
          generatedBy: 'turbo_deterministic',
          sceneSummary: '察看脚印',
          presentCharacters: ['沈砚'],
          beats: [{ act: 1, goal: '察看雪地痕迹', tensionOrTwist: '脚印尚未被雪填平', characterAgendas: [] }],
          skillDecision: { allowed: false, skillId: null, cost: 0 },
          antiComplianceNotes: [],
          safetyNails: [],
          handoffHook: '雪坡后传来一声轻响',
          targetMinChars: 1600,
        },
        actionIntent: { text: '顺着马靴印走到马厩外。', directorMode: 'turbo' },
      });
      // 1. 第 0 回 user 为静态 <session_start />，绝不含旧偏置占位
      assert.equal(p35.messages[0].role, 'user');
      assert.equal(p35.messages[0].content, '<session_start />', 'T35: 第 0 回虚拟占位必须为 <session_start />');
      assert.equal(p35.messages[1].role, 'assistant');
      assert.equal(p35.messages[1].content, turn0.proseText, 'T35: 历史 assistant 正文不得外包 XML 壳');
      assert.equal(p35.messages[2].role, 'user');
      assert.equal(
        p35.messages[2].content,
        '<player_action turn="1">\n推门察看外头脚印。\n</player_action>',
        'T35: 历史回合 user 必须为 <player_action turn="N"> 包装',
      );
      const allPass2Text = [
        ...p35.systemBlocks.map((b) => b.text),
        ...p35.messages.map((m) => (typeof m.content === 'string' ? m.content : m.content.map((x) => x.text).join(''))),
      ].join('\n');
      assert.ok(!allPass2Text.includes('【序幕：开启故事第一章】'), 'T35: 严禁残留旧序幕占位');
      assert.ok(!allPass2Text.includes('切勿输出思考标签'), 'T35: <drama_principles> 不得残留硬编码思考禁止冲突文案');
      assert.ok(allPass2Text.includes('<module name="') && allPass2Text.includes('单回篇幅要求'), 'T35: 预设编译必须使用 XML <module> 且包含可编辑篇幅条目');

      // 2. 透视镜 L1_window 按真实 user/assistant 拆分，l1WindowTurns 仍精确等于 windowTurns.length
      const l1Segs = p35.promptSegments.filter((seg) => seg.layer === 'L1_window');
      assert.equal(l1Segs.length, 4, 'T35: 2 回合滑窗在透视镜中必须拆分为 4 条真实 user/assistant 分段');
      assert.deepEqual(
        l1Segs.map((s) => s.role),
        ['user', 'assistant', 'user', 'assistant'],
        'T35: 透视镜 L1_window 必须交替标记真实 role',
      );
      assert.equal(l1Segs[0].content, '<session_start />');
      assert.equal(l1Segs[2].content, '<player_action turn="1">\n推门察看外头脚印。\n</player_action>');
      assert.ok(
        l1Segs.every((s) => !s.content.includes('【玩家输入】') && !s.content.includes('【正文】')),
        'T35: 透视镜不得将 user/assistant 拼合为伪格式',
      );
      assert.equal(p35.layerSummary.l1WindowTurns, 2, 'T35: l1WindowTurns 不得因拆分双段翻倍');

      // 3. Copilot <recent_story_window> 全 XML 无【第 N 回】
      const cop35 = assembleCopilotPrompt({
        meta,
        constantEntities: [],
        preset,
        state: initState,
        l2Volumes: [],
        windowTurns: [turn0, turn1],
        compiled: makeMinimalCompiled(),
        history: [],
        question: '刚才马靴印说明什么？',
      });
      const copText = cop35.systemBlocks.map((b) => b.text).join('\n');
      assert.ok(copText.includes('<turn index="0" type="opening">'), 'T35: Copilot 序幕应使用 <turn index="0" type="opening">');
      assert.ok(
        copText.includes('<turn index="1">\n<player_input>\n推门察看外头脚印。\n</player_input>\n<prose>'),
        'T35: Copilot 历史回合应使用 <turn>/<player_input>/<prose> XML 结构',
      );
      assert.ok(!copText.includes('【第 0 回') && !copText.includes('【第 1 回'), 'T35: Copilot 滑窗严禁残留【第 N 回】');
      console.log('✅ T35 (v0.9 Batch 9A) 全 XML 协议净化 / 透视镜真实 user-assistant 拆分 / Copilot 滑窗 XML PASSED');
    }

    // ==================== T36 (v0.10 Batch 3): PresetEngine v4 五槽编译、篇幅宏、自检聚合、单选全关与旧格式拒绝 ====================
    {
      const pe36 = new PresetEngine(path.join(tmpDir, 'presets_t36'));
      const base36 = pe36.ensureDefaultPreset();
      assert.equal(base36.id, DEFAULT_NATIVE_PRESET_ID);
      assert.equal(base36.schemaVersion, 5);
      assert.equal(SYSTEM_BUILTIN_CLEANUP_RULES.length, 12);
      assert.equal(DEFAULT_GLOBAL_TEXT_RULES.length, 0);
      assert.equal(TEXT_RULE_COMPONENT_TEMPLATES.length, 6);

      // 1. before_history 绝不展开随机宏；after_history 与 post_action 正常展开
      pe36.addModule(base36.id, {
        id: 't36_cold_macro',
        name: '冷区随机宏保留测试',
        group: '测试组',
        kind: 'toggle',
        enabled: true,
        slot: 'before_history',
        order: 901,
        content: '冷区不应展开：{{random::甲::乙}} 与 {{roll:1d6}}',
      });
      pe36.addModule(base36.id, {
        id: 't36_after_macro',
        name: '后置背景宏测试',
        group: '测试组',
        kind: 'toggle',
        enabled: true,
        slot: 'after_history',
        order: 902,
        content: '背景热区展开：{{random::子::丑}}',
      });
      pe36.addModule(base36.id, {
        id: 't36_post_macro',
        name: '后置临笔宏测试',
        group: '测试组',
        kind: 'toggle',
        enabled: true,
        slot: 'post_action',
        order: 903,
        content: '临笔热区展开：{{random::寅::卯}}',
      });
      pe36.addModule(base36.id, {
        id: 't36_options_slot',
        name: '选项后台槽测试',
        group: '测试组',
        kind: 'toggle',
        enabled: true,
        slot: 'options',
        order: 904,
        content: '选项槽正文：{{protagonist}}',
      });
      pe36.addModule(base36.id, {
        id: 't36_critic_slot',
        name: '审稿后台槽测试',
        group: '测试组',
        kind: 'toggle',
        enabled: true,
        slot: 'critic',
        order: 905,
        content: '审稿槽正文：{{protagonist}}',
      });
      const latest36 = pe36.get(base36.id)!;
      const compiledW = pe36.compileForAgent(latest36, 'writer', { protagonist: '沈砚' });
      assert.ok(
        compiledW.beforeHistoryText.includes('{{random::甲::乙}}') && compiledW.beforeHistoryText.includes('{{roll:1d6}}'),
        'T36: before_history 严禁展开随机宏以稳吃 L0 KV Cache',
      );
      assert.ok(
        compiledW.afterHistoryText.includes('背景热区展开：') && !compiledW.afterHistoryText.includes('{{random::'),
        'T36: after_history 必须正常展开随机宏',
      );
      assert.ok(
        compiledW.postActionText.includes('临笔热区展开：') && !compiledW.postActionText.includes('{{random::'),
        'T36: post_action 必须正常展开随机宏',
      );
      // 2. 写前自查方式采用所见即所得直改清单，不得残留未展开的 {{thinking_checklist}}
      assert.ok(!compiledW.postActionText.includes('{{thinking_checklist}}'), 'T36: postActionText 不得包含 {{thinking_checklist}}');
      // 篇幅宏由独立可编辑模块展开，并随 spec 更新
      assert.ok(compiledW.postActionText.includes('不少于 2200 汉字'), 'T36: 默认篇幅模块应展开 length_range_text');
      const resized = pe36.patchSpec(base36.id, { targetMinChars: 1800, targetMaxChars: 2400 });
      const compiledResized = pe36.compileForAgent(resized, 'writer', { protagonist: '沈砚' });
      assert.ok(compiledResized.postActionText.includes('约 1800–2400 汉字'), 'T36: 篇幅模块应跟随 preset.spec 动态展开');
      assert.ok(compiledW.slotTexts.options === '' && compiledW.slotTexts.critic === '', 'T36: writer 不得编译后台槽位');
      const compiledOptions36 = pe36.compileForAgent(latest36, 'options', { protagonist: '沈砚' });
      const compiledCritic36 = pe36.compileForAgent(latest36, 'critic', { protagonist: '沈砚' });
      assert.ok(compiledOptions36.beforeHistoryText.includes('选项槽正文：沈砚'), 'T36: options 槽必须独立编译');
      assert.ok(compiledCritic36.beforeHistoryText.includes('审稿槽正文：沈砚'), 'T36: critic 槽必须独立编译');
      assert.equal(compiledOptions36.slotTexts.critic, '', 'T36: options agent 不得串入 critic 槽');
      assert.equal(compiledCritic36.slotTexts.options, '', 'T36: critic agent 不得串入 options 槽');

      // 3. 单选组支持全关（点击已选中的 radio 置 enabled=false 后整组无激活项）
      pe36.patchModule(base36.id, 'native_style_crisp', { enabled: false });
      const afterOff = pe36.get(base36.id)!;
      assert.equal(
        afterOff.modules.filter((m) => m.radioGroup === '主文风' && m.enabled).length,
        0,
        'T36: 单选组必须支持全关（交由世界包决定）',
      );
      pe36.patchModule(base36.id, 'native_style_cinematic', { enabled: true });
      const afterPick = pe36.get(base36.id)!;
      assert.deepEqual(
        afterPick.modules.filter((m) => m.radioGroup === '主文风' && m.enabled).map((m) => m.id),
        ['native_style_cinematic'],
        'T36: 单选组点亮某项必须自动互斥',
      );

      // 4. 旧格式只在离线脚本中升级；运行时严格拒绝且系统正则不可被用户覆盖
      assert.equal(normalizePresetDocument({ schemaVersion: 3, id: 'legacy', name: '旧预设', modules: [] }), null);
      assert.throws(() => parseImportedNativePreset({ ...base36, schemaVersion: 3 }), PresetImportValidationError);
      const maliciousOverride = [{ ...SYSTEM_BUILTIN_CLEANUP_RULES[0], enabled: false, replacement: 'LEAK' }];
      const cleaned = applyTextRules('<think>秘密</think>正文', mergeTextRules(maliciousOverride), 'on_store');
      assert.equal(cleaned, '正文', 'T36: 用户不得禁用或覆盖系统内建清理规则');
      const builtinOnlyRules = mergeTextRules([]);
      for (const scope of ['on_store', 'for_prompt'] as const) {
        assert.equal(
          applyTextRules('<think>秘密</think><UpdateVariable>{"bad":true}</UpdateVariable><content>正文</content>', builtinOnlyRules, scope),
          '正文',
          `T36: globalTextRules=[] 时 ${scope} 仍必须清除思考与旧控制标签`,
        );
      }

      // 4. 默认原生预设的写前自查清单采用所见即所得直改文案（可编辑即时生效），且 resolveLengthVars / resolveTargetCharBounds 守住边界
      const nativeCompiled36 = pe36.compileForAgent(buildDefaultNativePreset(), 'writer', { protagonist: '沈砚' });
      assert.ok(
        nativeCompiled36.postActionText.includes('紧扣本轮玩家行动的戏眼') &&
          !nativeCompiled36.postActionText.includes('{{thinking_checklist}}'),
        'T36: 默认原生预设必须在 postActionText 中直接包含写前自查清单且无残留占位符',
      );
      pe36.patchModule(base36.id, 'native_cot_implicit', {
        content: '直改自查测试：\n1. 仅核查角色当下反应。',
      });
      const editedCot36 = pe36.compileForAgent(pe36.get(base36.id)!, 'writer', { protagonist: '沈砚' });
      assert.ok(
        editedCot36.postActionText.includes('仅核查角色当下反应'),
        'T36: 直改写前自查模块正文后必须立即体现到 postActionText',
      );
      const clampedSpecCompiled36 = pe36.compileForAgent(latest36, 'writer', {
        protagonist: '沈砚',
        targetMinCharsOverride: 2400,
        targetMaxCharsOverride: 1500,
      });
      assert.equal(clampedSpecCompiled36.lengthVars.targetMaxChars, 2400, 'T36: targetMaxChars 不得小于 targetMinChars');
      assert.equal(clampedSpecCompiled36.lengthVars.lengthRangeText, '约 2400–2400 汉字', 'T36: 钳位后的 length_range_text 必须一致');
      const negativeMinBounds36 = resolveTargetCharBounds({
        presetSpec: { targetMinChars: -50 },
        writerPresetMinChars: 1600,
      });
      assert.equal(negativeMinBounds36.minChars, 1600, 'T36: 负数 targetMinChars 必须回退到 preset 默认值');
      console.log('✅ T36 (v0.10 Batch 3) 五槽编译 / 篇幅宏 / 自检聚合 / 单选全关 / 旧格式拒绝 PASSED');
    }

    // ==================== T37 (v0.9 Batch 9C): 流式思考标签跨 chunk 精准分流与未闭合防脏库 ====================
    {
      const thinkingChunks: string[] = [];
      const filter = createStreamingControlTagFilter({
        onThinkingDelta: (d) => thinkingChunks.push(d),
      });
      const sampleStream =
        '<Thoughtchain>\n1. 核对人物知情差\n2. 避免油腻套话\n</Thoughtchain>\n\n窗外雪停了。<UpdateVariable>{"bad":true}</UpdateVariable>沈砚推开半扇木窗。<think>再补一句动作细节</think>\n院中青石泛着湿光。';
      let proseOut = '';
      // 按极小跨边界 3 字符切片推送，强制撕裂标签名与闭合标签
      for (let i = 0; i < sampleStream.length; i += 3) {
        proseOut += filter.push(sampleStream.slice(i, i + 3));
      }
      proseOut += filter.flush();

      const fullThinking = thinkingChunks.join('');
      assert.equal(
        proseOut,
        '窗外雪停了。沈砚推开半扇木窗。院中青石泛着湿光。',
        `T37: 正文流必须剥除思考/控制标签并洗净闭合后前导空行，实得：${JSON.stringify(proseOut)}`,
      );
      assert.ok(
        fullThinking.includes('1. 核对人物知情差') && fullThinking.includes('再补一句动作细节'),
        `T37: 思考流必须实时收到 <Thoughtchain> 与 <think> 全部内容，实得：${JSON.stringify(fullThinking)}`,
      );
      assert.ok(
        !fullThinking.includes('<Thoughtchain') && !fullThinking.includes('</Thoughtchain') && !fullThinking.includes('bad'),
        'T37: 思考流不得混入标签壳或静默控制标签 <UpdateVariable>',
      );
      assert.ok(!fullThinking.startsWith('\n'), 'T37: 思考流开头应剥除标签后紧跟的前导换行');

      // 未闭合思考标签绝不吐入正文，且落盘清洗后为空（触发不变量 4 拦截）
      const unclosedThinking: string[] = [];
      const unclosedFilter = createStreamingControlTagFilter({
        onThinkingDelta: (d) => unclosedThinking.push(d),
      });
      const unclosedRaw = '<Thoughtchain>\n只写了思考却被截断了';
      let unclosedProse = '';
      for (let i = 0; i < unclosedRaw.length; i += 2) {
        unclosedProse += unclosedFilter.push(unclosedRaw.slice(i, i + 2));
      }
      unclosedProse += unclosedFilter.flush();
      assert.equal(unclosedProse, '', 'T37: 未闭合思考标签严禁向正文吐出任何字符');
      assert.ok(unclosedThinking.join('').includes('只写了思考却被截断了'), 'T37: 未闭合思考仍可留在思考通道便于排错');
      assert.equal(
        applyTextRules(unclosedRaw, mergeTextRules(DEFAULT_GLOBAL_TEXT_RULES), 'on_store').trim(),
        '',
        'T37: 未闭合思考标签经 on_store 清洗后必须为空，触发不变量 4 拦截不落脏库',
      );
      // 无参兼容
      const plainFilter = createStreamingControlTagFilter();
      assert.equal(
        plainFilter.push('<think>忽略</think>\n正文') + plainFilter.flush(),
        '正文',
        'T37: createStreamingControlTagFilter 无参调用保持兼容',
      );
      console.log('✅ T37 (v0.9 Batch 9C) 跨 chunk 思考标签实时分流 / 静默吞控标 / 闭合洗换行 / 未闭合防脏库 PASSED');
    }

    // ==================== T38 (v0.9 Batch 9B+9C): 原生 JSON 导入校验 + 跨预设缝合 + hasPendingAncestors 精准不误报 ====================
    {
      const pe38 = new PresetEngine(path.join(tmpDir, 'presets_t38'));
      const nativeDoc = pe38.ensureDefaultPreset();

      // 1. 原生 JSON 严格 Zod 校验
      const imported = pe38.importNativePreset(nativeDoc, { id: 'imported_v4', name: '导入测试预设' });
      assert.equal(imported.id, 'imported_v4');
      assert.equal(imported.schemaVersion, 5);
      assert.equal(imported.modules.length, nativeDoc.modules.length);

      assert.throws(
        () => parseImportedNativePreset({ prompts: [{ identifier: 'a', content: 'x' }], prompt_order: [] }),
        PresetImportValidationError,
        'T38: 必须拒绝直接导入 ST 原生预设',
      );
      assert.throws(
        () => parseImportedNativePreset({ ...nativeDoc, schemaVersion: 3 }),
        PresetImportValidationError,
        'T38: 必须拒绝导入 schemaVersion < 4 的旧格式',
      );
      assert.throws(
        () =>
          parseImportedNativePreset({
            ...nativeDoc,
            spec: { targetMinChars: 2000, targetMaxChars: 1000 },
          }),
        PresetImportValidationError,
        'T38: targetMaxChars < targetMinChars 必须校验拒绝',
      );
      assert.throws(
        () =>
          parseImportedNativePreset({
            ...nativeDoc,
            modules: [nativeDoc.modules[0], nativeDoc.modules[0]],
          }),
        PresetImportValidationError,
        'T38: 重复模块 id 必须校验拒绝',
      );

      // 2. 跨预设单/多模块缝合（新唯一 id、递增 order、目标分组/位置覆写、单选冲突防双亮）
      const stitchRes = pe38.copyModulesFrom(
        imported.id,
        nativeDoc.id,
        ['native_style_crisp', 'native_core_prose'],
        { targetGroup: '缝合专区', targetSlot: 'post_action' },
      );
      assert.equal(stitchRes.copiedIds.length, 2, 'T38: 应复制 2 条模块');
      assert.ok(
        stitchRes.copiedIds.every((cid) => cid !== 'native_style_crisp' && cid !== 'native_core_prose'),
        'T38: 缝合模块必须生成全新唯一 id',
      );
      const copiedRadio = stitchRes.preset.modules.find((m) => m.id === stitchRes.copiedIds[0])!;
      assert.equal(copiedRadio.group, '缝合专区');
      assert.equal(copiedRadio.slot, 'post_action');
      assert.equal(
        copiedRadio.enabled,
        false,
        'T38: 目标预设同 radioGroup 已有激活项时，复制来的单选项应自动置 false 防双亮冲突',
      );
      const directorSyncedSrc = pe38.importNativePreset(nativeDoc, { id: 'director_synced_src', name: 'T38 导演同步源' });
      const syncedModId = directorSyncedSrc.modules[0].id;
      pe38.patchModule(directorSyncedSrc.id, syncedModId, { slot: 'before_history', syncToDirector: true });
      const syncCopyRes = pe38.copyModulesFrom(imported.id, directorSyncedSrc.id, [syncedModId], { targetSlot: 'options' });
      const copiedOptionMod = syncCopyRes.preset.modules.find((m) => m.id === syncCopyRes.copiedIds[0])!;
      assert.equal(copiedOptionMod.slot, 'options');
      assert.equal(copiedOptionMod.syncToDirector, undefined, 'T38: 复制到 options/critic 槽位时必须剥离 syncToDirector');

      // 3. AftermathQueueManager.hasPendingAncestors 重续精准不误报
      const q38 = new AftermathQueueManager();
      let releaseTurn3!: () => void;
      const turn3Gate = new Promise<void>((resolve) => {
        releaseTurn3 = resolve;
      });
      q38.enqueue({
        saveId: 'sv_38',
        turnId: 't_3',
        turnIndex: 3,
        proseVersion: 1,
        operation: 'initial',
        task: async () => {
          await turn3Gate;
        },
      });
      assert.equal(q38.getSaveStatus('sv_38').busy, true, 'T38: 第 3 回场记在跑时 getSaveStatus.busy 应为 true');
      assert.equal(
        q38.hasPendingAncestors('sv_38', 3),
        false,
        'T38: 仅第 3 回自身场记在跑时，重续第 3 回 hasPendingAncestors(sv_38, 3) 必须为 false（不误报等待步骤）',
      );
      assert.equal(
        q38.hasPendingAncestors('sv_38', 4),
        true,
        'T38: 第 3 回在跑时，对第 4 回而言 hasPendingAncestors(sv_38, 4) 必须为 true',
      );
      releaseTurn3();
      await q38.waitForSaveIdle('sv_38');
      assert.equal(q38.getSaveStatus('sv_38').busy, false);
      assert.equal(q38.hasPendingAncestors('sv_38', 4), false);
      console.log('✅ T38 (v0.9 Batch 9B+9C) 原生 JSON Zod 校验 / 跨预设缝合防冲突 / hasPendingAncestors 不误报 PASSED');
    }

    // ==================== T39 (FIX-1.1 / 1.3): auto_channel 统一门控与 /simulate 一致性 + worldEntityChecks 排覆灭 ====================
    {
      const t39WpDir = path.join(tmpDir, 't39_wps');
      const t39SaveDir = path.join(tmpDir, 't39_saves');
      fs.mkdirSync(t39WpDir, { recursive: true });
      fs.mkdirSync(t39SaveDir, { recursive: true });

      const t39Meta = makeGenericMeta(true);
      t39Meta.id = 'wp_t39';
      t39Meta.capabilities = {
        ...t39Meta.capabilities,
        worldEntities: { enabled: true, kinds: ['place', 'faction', 'item', 'rule'] },
      };
      const t39State = makeGenericState('北境·雪原驿');
      t39State.world.region = '北境';
      t39State.characters['未登场者'] = {
        tier: 'vip',
        role: '远方客',
        attitude: '未知',
        delta: '',
        status: '未登场',
        location: '北境·雪原驿',
        cse: { core: '神秘', adaptive: '', situational: '' },
        directedStances: {},
        cseHistory: [],
      };
      t39State.worldEntities = {
        'place:废墟广场': {
          key: 'place:废墟广场',
          name: '废墟广场',
          kind: 'place',
          status: 'destroyed',
          region: '北境',
          summary: '已毁广场',
          createdTurnId: 'turn_0',
          updatedTurnId: 'turn_0',
        },
        'item:圣剑': {
          key: 'item:圣剑',
          name: '圣剑',
          kind: 'item',
          status: 'destroyed',
          summary: '已毁圣剑',
          createdTurnId: 'turn_0',
          updatedTurnId: 'turn_0',
        },
      };
      t39State.buckets = { plot: { 北境密案: '已完结' } };

      const t39Entities: WorldPackEntity[] = [
        makeStaticEntity({
          id: 'ent_t39_other_reg',
          comment: '王都密令',
          category: 'rule',
          activationPolicy: 'auto',
          directoryVisibility: 'auto',
          region: '王都',
          attachedLocations: ['雪原驿'],
          triggers: { minPhase: 1 },
        }),
        makeStaticEntity({
          id: 'ent_t39_unappeared',
          comment: '未登场角色',
          category: 'character',
          activationPolicy: 'auto',
          directoryVisibility: 'auto',
          mvuNames: ['未登场者'],
          region: '北境',
          triggers: { minPhase: 1 },
        }),
        makeStaticEntity({
          id: 'ent_t39_destroyed',
          comment: '废墟广场',
          category: 'scene_geo',
          activationPolicy: 'auto',
          directoryVisibility: 'auto',
          region: '北境',
          attachedLocations: ['雪原驿'],
        }),
        makeStaticEntity({
          id: 'ent_t39_resolved_ev',
          comment: '北境密案事件',
          category: 'event',
          activationPolicy: 'auto',
          directoryVisibility: 'auto',
          region: '北境',
          triggers: { minPhase: 1 },
        }),
        makeStaticEntity({
          id: 'ent_t39_hidden_ok',
          comment: '雪原隐藏暗哨',
          category: 'secret',
          activationPolicy: 'auto',
          directoryVisibility: 'hidden',
          region: '北境',
          triggers: { minPhase: 1 },
        }),
        makeStaticEntity({
          id: 'ent_t39_unmet_secret',
          comment: '千日后秘辛',
          category: 'secret',
          activationPolicy: 'auto',
          directoryVisibility: 'hidden',
          region: '北境',
          triggers: { minElapsedDays: 999 },
        }),
      ];

      const wp39 = seedWorldPack(
        path.join(t39WpDir, `${t39Meta.id}.worldpack.sqlite`),
        t39Meta,
        t39State,
        t39Entities,
        [],
        [{ scenarioId: 'scenario_default', id: 'op_39', title: '序幕', description: 'd', content: '雪原驿风雪大作。', initialLocation: '北境·雪原驿' }],
      );
      openStores.push(wp39);
      const sv39 = new SaveStore(path.join(t39SaveDir, 'sv_39.sqlite'));
      openStores.push(sv39);
      const { rootTurn: root39 } = sv39.initNewSave({
        id: 'sv_39',
        title: 'sv_39',
        worldPackId: t39Meta.id,
        presetId: DEFAULT_NATIVE_PRESET_ID,
        openingId: 'op_39',
        openingProse: '雪原驿风雪大作。',
        initialState: t39State,
      });

      const compiledTurn39 = await runPass0Compiler({
        worldPack: wp39,
        meta: t39Meta,
        saveStore: sv39,
        state: t39State,
        lineageTurns: [root39],
        actionIntent: { text: '在雪原驿四周巡查', directorMode: 'turbo' },
        l1WindowTurnIds: new Set([root39.id]),
        mode: 'turn',
        routerProviderOverride: 'local_graph_fts',
      });
      const actIds39 = new Set(compiledTurn39.activatedEntities.map((e) => e.id));
      assert.equal(actIds39.has('ent_t39_other_reg'), false, 'T39: 跨大区 auto 不得被通道 2 误激活');
      assert.equal(actIds39.has('ent_t39_unappeared'), false, 'T39: 未登场角色 auto 不得被通道 2 误激活');
      assert.equal(actIds39.has('ent_t39_destroyed'), false, 'T39: 已毁灭地点 auto 不得被通道 2 误激活');
      assert.equal(actIds39.has('ent_t39_resolved_ev'), false, 'T39: 已结事件 auto 不得被通道 2 误激活');
      assert.equal(actIds39.has('ent_t39_hidden_ok'), true, 'T39: 隐藏 auto 秘密命中条件必须正常激活');
      assert.equal(actIds39.has('ent_t39_unmet_secret'), false, 'T39: 未满足条件的 auto 秘密不得激活');

      const compiledCopEye39 = await runPass0Compiler({
        worldPack: wp39,
        meta: t39Meta,
        saveStore: sv39,
        state: t39State,
        lineageTurns: [root39],
        actionIntent: { text: '提问秘密', directorMode: 'turbo' },
        l1WindowTurnIds: new Set([root39.id]),
        mode: 'copilot',
        unlockHiddenLore: true,
        routerProviderOverride: 'local_graph_fts',
      });
      const copEyeIds39 = new Set(compiledCopEye39.activatedEntities.map((e) => e.id));
      assert.equal(
        copEyeIds39.has('ent_t39_unmet_secret'),
        false,
        'T39: Copilot 天眼模式绝不把未解锁 auto 卡直接倾倒进上下文',
      );

      // anomaly_infinite 模板 + /simulate 一致性
      const anomalyBundle = buildWorldPackBundleFromTemplate({
        templateId: 'anomaly_infinite',
        id: 'wp_t39_anom',
        title: 'T39 无限流测试',
        protagonistName: '林夜',
      });
      const anomLint = lintWorldPack(anomalyBundle);
      assert.equal(anomLint.errors.length, 0, 'T39: anomaly_infinite 模板必须 0 error');
      assert.equal(anomLint.warnings.length, 0, 'T39: anomaly_infinite 模板必须 0 warn');
      const anomWp = seedWorldPack(
        path.join(t39WpDir, `${anomalyBundle.meta.id}.worldpack.sqlite`),
        anomalyBundle.meta,
        anomalyBundle.scenarios[0].initialState,
        anomalyBundle.entities,
        anomalyBundle.relations,
        anomalyBundle.openings,
      );
      openStores.push(anomWp);
      const anomSv = new SaveStore(path.join(t39SaveDir, 'sv_39_anom.sqlite'));
      openStores.push(anomSv);
      const { rootTurn: anomRoot } = anomSv.initNewSave({
        id: 'sv_39_anom',
        title: 'anom',
        worldPackId: anomalyBundle.meta.id,
        presetId: DEFAULT_NATIVE_PRESET_ID,
        openingId: anomalyBundle.openings[0].id,
        openingProse: anomalyBundle.openings[0].content,
        initialState: anomalyBundle.scenarios[0].initialState,
      });
      const anomPass0 = await runPass0Compiler({
        worldPack: anomWp,
        meta: anomalyBundle.meta,
        saveStore: anomSv,
        state: anomalyBundle.scenarios[0].initialState,
        lineageTurns: [anomRoot],
        actionIntent: { text: '查看前台守则', directorMode: 'turbo' },
        l1WindowTurnIds: new Set([anomRoot.id]),
        mode: 'turn',
        routerProviderOverride: 'local_graph_fts',
      });
      assert.ok(
        anomPass0.activatedEntities.some((e) => e.id === 'ent_rule_ward0'),
        'T39: anomaly_infinite ent_rule_ward0 在 Pass 0 必须正常激活',
      );

      const t39Ctx = createAppContext({
        savesDir: t39SaveDir,
        worldPacksDir: t39WpDir,
        presetsDir: path.join(tmpDir, 't39_presets'),
        assetsDir: path.join(tmpDir, 't39_assets'),
        tmpDir: path.join(tmpDir, 't39_tmp'),
        aftermathQueue: new AftermathQueueManager(),
        coordinator: new SaveMutationCoordinator(),
        skipProcessHooks: true,
      });
      const simAnomRes = await t39Ctx.app.request(`/api/worldpacks/${anomalyBundle.meta.id}/simulate`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({}),
      });
      assert.equal(simAnomRes.status, 200);
      const simAnomJson = (await simAnomRes.json()) as {
        entities: { alwaysAndAuto: Array<{ id: string; status: string }> };
      };
      assert.equal(
        simAnomJson.entities.alwaysAndAuto.find((e) => e.id === 'ent_rule_ward0')?.status,
        'auto_active',
        'T39: anomaly_infinite ent_rule_ward0 在 /simulate 必须亮绿 auto_active',
      );

      const sim39Res = await t39Ctx.app.request(`/api/worldpacks/${t39Meta.id}/simulate`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ baseSaveId: 'sv_39' }),
      });
      assert.equal(sim39Res.status, 200);
      const sim39Json = (await sim39Res.json()) as {
        entities: { alwaysAndAuto: Array<{ id: string; status: string }> };
      };
      assert.equal(sim39Json.entities.alwaysAndAuto.find((e) => e.id === 'ent_t39_hidden_ok')?.status, 'auto_active');
      assert.equal(sim39Json.entities.alwaysAndAuto.find((e) => e.id === 'ent_t39_other_reg')?.status, 'blocked_by_gate');

      // worldEntityChecks status === undefined 排除覆灭/消耗/遗失/归档
      for (const goneStatus of ['destroyed', 'consumed', 'lost', 'archived'] as const) {
        const stCheck = structuredClone(t39State);
        stCheck.worldEntities!['item:圣剑'].status = goneStatus;
        const evalGone = evaluateConditionSpec(
          { worldEntityChecks: [{ kind: 'item', name: '圣剑' }] },
          { state: stCheck, currentRegion: '北境', meta: t39Meta, allEntities: t39Entities },
        );
        assert.equal(evalGone.matched, false, `T39: worldEntityChecks status=undefined 必须排除 ${goneStatus}`);
      }
      const evalExplicitDestroyed = evaluateConditionSpec(
        { worldEntityChecks: [{ kind: 'item', name: '圣剑', status: 'destroyed' }] },
        { state: t39State, currentRegion: '北境', meta: t39Meta, allEntities: t39Entities },
      );
      assert.equal(evalExplicitDestroyed.matched, true, 'T39: 显式指定 status=destroyed 必须允许命中');
      console.log('✅ T39 (FIX-1.1/1.3) auto_channel 统一门控 / /simulate 对齐 / anomaly_infinite / worldEntityChecks 排覆灭 PASSED');
    }

    // ==================== T40 (FIX-1.2 / 1.5): allEntities 别名透传 + Copilot 同源与清洗竞态 ====================
    {
      const t40WpDir = path.join(tmpDir, 't40_wps');
      const t40SaveDir = path.join(tmpDir, 't40_saves');
      const t40PresetDir = path.join(tmpDir, 't40_presets');
      fs.mkdirSync(t40WpDir, { recursive: true });
      fs.mkdirSync(t40SaveDir, { recursive: true });
      fs.mkdirSync(t40PresetDir, { recursive: true });

      const pe40 = new PresetEngine(t40PresetDir);
      const preset40 = pe40.ensureDefaultPreset();

      const t40Meta = makeGenericMeta(false);
      t40Meta.id = 'wp_t40';
      const t40State = makeGenericState('雪原驿');
      t40State.characters['顾长风'] = {
        tier: 'vip',
        role: '老掌柜',
        attitude: '友善',
        delta: '在场',
        status: '活跃',
        location: '雪原驿',
        cse: { core: '老练', adaptive: '谨慎', situational: '擦拭柜台' },
        directedStances: {},
        cseHistory: [],
      };
      const semChar = makeStaticEntity({
        id: 'ent_t40_sem_char',
        comment: '顾长风',
        category: 'character',
        mvuNames: ['顾长风'],
        aliases: ['顾老'],
        activationPolicy: 'semantic',
      });
      const demotedAlways = makeStaticEntity({
        id: 'ent_t40_demoted',
        comment: '顾老暗语规则',
        category: 'rule',
        activationPolicy: 'always',
        triggers: { characterChecks: [{ name: '顾老', status: '活跃' }] },
        content: '只有顾老在场时才生效的暗语约定。',
      });
      const coreRule = makeStaticEntity({
        id: 'ent_t40_core_rule',
        comment: '最高世界公理',
        category: 'rule',
        activationPolicy: 'always',
        priority: 120,
        content: '不可虚构未发生时间线。\n\n\n必须守住已知事实边界。',
      });
      const secondaryCoreRule = makeStaticEntity({
        id: 'ent_t40_core_rule_secondary',
        comment: '次级世界公理',
        category: 'rule',
        activationPolicy: 'always',
        priority: 110,
        content: '角色只能依据已知信息行动。',
      });
      const allEnts40 = [semChar, demotedAlways, secondaryCoreRule, coreRule];
      const wp40 = seedWorldPack(
        path.join(t40WpDir, `${t40Meta.id}.worldpack.sqlite`),
        t40Meta,
        t40State,
        allEnts40,
        [],
        [{ scenarioId: 'scenario_default', id: 'op_40', title: '序幕', description: 'd', content: '开场正文。', initialLocation: '雪原驿' }],
      );
      openStores.push(wp40);

      const sv40 = new SaveStore(path.join(t40SaveDir, 'sv_40.sqlite'));
      openStores.push(sv40);
      const { rootTurn: r40 } = sv40.initNewSave({
        id: 'sv_40',
        title: 'sv_40',
        worldPackId: t40Meta.id,
        presetId: preset40.id,
        openingId: 'op_40',
        openingProse: '开场正文。',
        initialState: t40State,
      });

      const frame40 = buildSharedContextFrame({ saveStore: sv40, worldPack: wp40, targetTurnId: r40.id });
      const constantEntities40 = frame40.constantEntities;
      assert.deepEqual(
        constantEntities40.map((e) => e.id),
        ['ent_t40_core_rule', 'ent_t40_core_rule_secondary'],
        'T40: constantEntities 必须按 priority DESC, id ASC 稳定排序',
      );
      const compiled40 = makeMinimalCompiled();
      const p2Prompt40 = assemblePass2WriterPrompt({
        meta: t40Meta,
        constantEntities: constantEntities40,
        demotedAlwaysEntities: [demotedAlways],
        allEntities: allEnts40,
        preset: preset40,
        presetEngine: pe40,
        state: t40State,
        l2Volumes: [],
        windowTurns: [{ ...r40, turnIndex: 3 }],
        compiled: compiled40,
        directorSheet: {
          beats: [{ act: 1, goal: '推进对话', tensionOrTwist: '无', characterAgendas: [] }],
          sceneSummary: '雪原驿问候顾老',
          presentCharacters: ['陆青', '顾长风'],
          targetMinChars: 1200,
          antiComplianceNotes: [],
          safetyNails: [],
          handoffHook: '交权收束',
          skillDecision: { allowed: true, skillId: null, skillLabel: '', cost: 0 },
          generatedBy: 'turbo_deterministic',
        },
        actionIntent: { text: '问候顾老', directorMode: 'turbo' },
      });
      const p2Joined40 =
        p2Prompt40.systemBlocks.map((b) => b.text).join('\n') +
        '\n' +
        p2Prompt40.messages.map((m) => (typeof m.content === 'string' ? m.content : '')).join('\n');
      assert.ok(
        p2Joined40.includes('顾老暗语规则'),
        'T40: Pass 2 透传 allEntities 后，引用别名「顾老」的常驻降落卡不得静默丢失',
      );

      const copPrompt40 = assembleCopilotPrompt({
        meta: t40Meta,
        constantEntities: constantEntities40,
        demotedAlwaysEntities: [demotedAlways],
        allEntities: allEnts40,
        preset: preset40,
        state: t40State,
        l2Volumes: [
          {
            id: 'vol_40',
            volumeIndex: 1,
            fromTurnIndex: 1,
            toTurnIndex: 2,
            toTurnId: r40.id,
            title: '第一卷·雪原风云',
            summaryText: '这是一段超过二十个字的卷宗摘要内容用于测试标题属性。',
            createdAt: Date.now(),
          },
        ],
        windowTurns: [{ ...r40, turnIndex: 3 }],
        compiled: compiled40,
        history: [],
        question: '顾老暗语还在生效吗？',
      });
      const copJoined40 = copPrompt40.systemBlocks.map((b) => b.text).join('\n') +
        copPrompt40.messages.map((m) => (typeof m.content === 'string' ? m.content : '')).join('\n');
      assert.ok(copJoined40.includes('顾老暗语规则'), 'T40: Copilot 透传 allEntities 后常驻卡不丢失');
      assert.ok(copJoined40.includes('<constant_lore>'), 'T40: Copilot L0 必须包含 <constant_lore>');
      assert.ok(copJoined40.includes('最高世界公理') && copJoined40.includes('不可虚构未发生时间线。'), 'T40: Copilot 必须完整渲染常驻核心规则');
      assert.ok(copJoined40.includes('title="第一卷·雪原风云"'), 'T40: Copilot <volume> 必须含 title 属性');

      // Pass 1 / Pass 2 / Copilot 必须消费同一 constantEntities，并逐字节输出同一 <constant_lore>。
      const origFetchP1 = globalThis.fetch;
      let p1RequestBody = '';
      globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
        p1RequestBody = String(init?.body || '');
        return new Response(JSON.stringify({
          content: [{
            type: 'text',
            text: JSON.stringify({
              sceneSummary: '核对世界公理',
              presentCharacters: ['沈砚'],
              beats: [{ act: 1, goal: '维持信息差', tensionOrTwist: '线索不足', characterAgendas: [] }],
              antiComplianceNotes: [],
              safetyNails: [],
              handoffHook: '交权',
              targetMinChars: 1200,
            }),
          }],
          usage: { input_tokens: 1, output_tokens: 1 },
        }), { status: 200 });
      }) as typeof fetch;
      try {
        await runPass1Director({
          meta: t40Meta,
          preset: preset40,
          presetEngine: pe40,
          state: t40State,
          compiled: compiled40,
          recentTurns: [{ ...r40, turnIndex: 3 }],
          actionIntent: { text: '核对世界公理', directorMode: 'deep' },
          allEntities: allEnts40,
          constantEntities: constantEntities40,
          currentRegion: '北境',
        });
      } finally {
        globalThis.fetch = origFetchP1;
      }
      const p1Body = JSON.parse(p1RequestBody) as { system?: Array<{ text?: string }> };
      const p1Joined40 = (p1Body.system || []).map((block) => block.text || '').join('\n');
      const extractConstantLore = (text: string): string => text.match(/<constant_lore>[\s\S]*?<\/constant_lore>/)?.[0] || '';
      const constantLore40 = extractConstantLore(p2Joined40);
      assert.ok(constantLore40, 'T40: Pass 2 必须包含 <constant_lore>');
      assert.equal(extractConstantLore(p1Joined40), constantLore40, 'T40: Pass 1 与 Pass 2 常驻词条必须逐字节一致');
      assert.equal(extractConstantLore(copJoined40), constantLore40, 'T40: Copilot 与 Pass 2 常驻词条必须逐字节一致');
      assert.ok(
        constantLore40.indexOf('最高世界公理') < constantLore40.indexOf('次级世界公理'),
        'T40: 三入口常驻词条顺序必须一致且按优先级降序',
      );
      assert.ok(
        constantLore40.includes('不可虚构未发生时间线。\n\n\n必须守住已知事实边界。'),
        'T40: Copilot 与 Pass 1/2 必须同样保留常驻词条原始三连换行格式',
      );
      const futureConstant40 = makeStaticEntity({
        id: 'ent_t40_future_constant',
        comment: '未来阶段公理',
        category: 'rule',
        activationPolicy: 'always',
        minPhase: 99,
        content: '第九十九阶段才会揭晓的秘密。',
      });
      let p1FilteredBody = '';
      globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
        p1FilteredBody = String(init?.body || '');
        return new Response(JSON.stringify({
          content: [{
            type: 'text',
            text: JSON.stringify({
              sceneSummary: '核对阶段门禁',
              presentCharacters: ['沈砚'],
              beats: [{ act: 1, goal: '推进', tensionOrTwist: '无', characterAgendas: [] }],
              antiComplianceNotes: [],
              safetyNails: [],
              handoffHook: '交权',
              targetMinChars: 1200,
            }),
          }],
          usage: { input_tokens: 1, output_tokens: 1 },
        }), { status: 200 });
      }) as typeof fetch;
      try {
        await runPass1Director({
          meta: t40Meta,
          preset: preset40,
          presetEngine: pe40,
          state: t40State,
          compiled: compiled40,
          recentTurns: [{ ...r40, turnIndex: 3 }],
          actionIntent: { text: '核对阶段门禁', directorMode: 'deep' },
          allEntities: [...allEnts40, futureConstant40],
          constantEntities: [...constantEntities40, futureConstant40],
          currentRegion: '北境',
        });
      } finally {
        globalThis.fetch = origFetchP1;
      }
      assert.ok(!p1FilteredBody.includes('未来阶段公理'), 'T40: Pass 1 Director 也必须通过 evaluateEntityAccess 门禁过滤常驻词条');

      // Copilot 流式清洗、思考合并、空串拦截与 contentRevision / abort 并发守卫
      const topic40 = sv40.createCopilotTopic({ title: 'T40 研讨', anchorTurnId: r40.id });
      const origFetch40 = globalThis.fetch;
      const makeSseResponse = (chunks: string[], onYieldChunk?: () => void) => {
        const encoder = new TextEncoder();
        const stream = new ReadableStream({
          async start(controller) {
            for (const c of chunks) {
              if (onYieldChunk) onYieldChunk();
              const ev = `event: content_block_delta\ndata: ${JSON.stringify({
                type: 'content_block_delta',
                delta: { type: 'text_delta', text: c },
              })}\n\n`;
              controller.enqueue(encoder.encode(ev));
            }
            controller.enqueue(
              encoder.encode(
                `event: message_delta\ndata: ${JSON.stringify({ type: 'message_delta', delta: { stop_reason: 'end_turn' } })}\n\n` +
                  `event: message_stop\ndata: ${JSON.stringify({ type: 'message_stop' })}\n\n`,
              ),
            );
            controller.close();
          },
        });
        return new Response(stream, {
          status: 200,
          headers: { 'content-type': 'text/event-stream' },
        });
      };

      try {
        let nextMockBody: () => Response = () => makeSseResponse(['ok']);
        globalThis.fetch = (async () => nextMockBody()) as typeof fetch;

        // Case 1: <Thoughtchain> 分流合并 + <UpdateVariable> 静默剥除
        nextMockBody = () =>
          makeSseResponse([
            '<Thoughtchain>\n暗中推理A\n</Thoughtchain>\n\n',
            '正经分析。',
            '<UpdateVariable>{"bad":1}</UpdateVariable>',
          ]);
        const copDeltas: string[] = [];
        const copThinking: string[] = [];
        const resOk = await runCopilotTurn({
          saveStore: sv40,
          worldPack: wp40,
          presetEngine: pe40,
          topicId: topic40.id,
          question: '分析局势',
          history: [],
          persona: 'companion',
          unlockHiddenLore: false,
          deepPass0: false,
          signal: new AbortController().signal,
          onStatus: () => undefined,
          onThinkingDelta: (d) => copThinking.push(d),
          onDelta: (d) => copDeltas.push(d),
        });
        assert.equal(resOk.assistantMessage.content, '正经分析。', 'T40: Copilot 必须剥除控制/思考标签后再落库');
        assert.ok(resOk.assistantMessage.thinkingText?.includes('暗中推理A'), 'T40: 标签思考必须合并落盘至 thinkingText');
        assert.equal(copDeltas.join(''), '正经分析。', 'T40: 流式正文不得泄露思考/控制标签');
        assert.ok(copThinking.join('').includes('暗中推理A'));

        // Case 2: 仅输出思考标签 → 拒绝落库
        nextMockBody = () => makeSseResponse(['<think>只有思考没有正文</think>']);
        await assert.rejects(
          () =>
            runCopilotTurn({
              saveStore: sv40,
              worldPack: wp40,
              presetEngine: pe40,
              topicId: topic40.id,
              question: '空回复测试',
              history: [],
              persona: 'companion',
              unlockHiddenLore: false,
              deepPass0: false,
              signal: new AbortController().signal,
              onStatus: () => undefined,
              onDelta: () => undefined,
            }),
          /净化规则清洗后为空|空回复/,
          'T40: Copilot 清洗后为空必须抛错拦截落库',
        );

        // Case 3: 流式期间 contentRevision 变更 → 抛出 RevisionConflictError 拒绝写过期回答
        nextMockBody = () =>
          makeSseResponse(['延迟回复'], () => {
            sv40.updateTurnProse(r40.id, '开场正文（流式期间被玩家微调）。');
          });
        const countBeforeRev = sv40.listCopilotMessages(topic40.id).length;
        await assert.rejects(
          () =>
            runCopilotTurn({
              saveStore: sv40,
              worldPack: wp40,
              presetEngine: pe40,
              topicId: topic40.id,
              question: '竞态测试',
              history: [],
              persona: 'companion',
              unlockHiddenLore: false,
              deepPass0: false,
              signal: new AbortController().signal,
              onStatus: () => undefined,
              onDelta: () => undefined,
            }),
          RevisionConflictError,
          'T40: contentRevision 变更时必须拦截过期 Copilot 回复落库',
        );
        assert.equal(sv40.listCopilotMessages(topic40.id).length, countBeforeRev);

        // Case 4: signal.aborted 时拒写落库
        const abortCtrl40 = new AbortController();
        nextMockBody = () =>
          makeSseResponse(['半截回复'], () => {
            abortCtrl40.abort();
          });
        await assert.rejects(
          () =>
            runCopilotTurn({
              saveStore: sv40,
              worldPack: wp40,
              presetEngine: pe40,
              topicId: topic40.id,
              question: '中止测试',
              history: [],
              persona: 'companion',
              unlockHiddenLore: false,
              deepPass0: false,
              signal: abortCtrl40.signal,
              onStatus: () => undefined,
              onDelta: () => undefined,
            }),
          (err: unknown) => err instanceof Error && err.name === 'AbortError',
          'T40: signal.aborted 时必须抛出 AbortError 且不写库',
        );
      } finally {
        globalThis.fetch = origFetch40;
      }
      console.log('✅ T40 (FIX-1.2/1.5) allEntities 透传 / Copilot 同源 & 清洗 & contentRevision 竞态守卫 PASSED');
    }

    // ==================== T41 (FIX-1.4 / 1.6 / 1.7): 短回合 repair / resync 全层事件 / 小池上限 / 软删 FTS / 秘密降级 ====================
    {
      const t41WpDir = path.join(tmpDir, 't41_wps');
      const t41SaveDir = path.join(tmpDir, 't41_saves');
      const t41PresetDir = path.join(tmpDir, 't41_presets');
      fs.mkdirSync(t41WpDir, { recursive: true });
      fs.mkdirSync(t41SaveDir, { recursive: true });
      fs.mkdirSync(t41PresetDir, { recursive: true });

      const t41Meta = makeGenericMeta(false);
      t41Meta.id = 'wp_t41';
      const t41State = makeGenericState('雪原驿');
      const wp41 = seedWorldPack(
        path.join(t41WpDir, `${t41Meta.id}.worldpack.sqlite`),
        t41Meta,
        t41State,
        [],
        [],
        [{ scenarioId: 'scenario_default', id: 'op_41', title: '序幕', description: 'd', content: '序幕。', initialLocation: '雪原驿' }],
      );
      openStores.push(wp41);

      const t41Ctx = createAppContext({
        savesDir: t41SaveDir,
        worldPacksDir: t41WpDir,
        presetsDir: t41PresetDir,
        assetsDir: path.join(tmpDir, 't41_assets'),
        tmpDir: path.join(tmpDir, 't41_tmp'),
        aftermathQueue: new AftermathQueueManager(),
        coordinator: new SaveMutationCoordinator(),
        skipProcessHooks: true,
      });
      const sv41Create = await t41Ctx.app.request('/api/saves', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ worldPackId: t41Meta.id, openingId: 'op_41', title: 'T41' }),
      });
      const sv41Info = (await sv41Create.json()) as { meta: { id: string }; turns: TurnRecord[] };
      const sv41Store = new SaveStore(path.join(t41SaveDir, `${sv41Info.meta.id}.sqlite`));
      openStores.push(sv41Store);
      const shortProse41 = '短句正文：他抬眼看向门外，门栓发出轻响。';
      const shortTurn41 = sv41Store.appendTurn({
        parentId: sv41Info.turns[0].id,
        userInput: '查看门外',
        actionIntent: null,
        proseText: shortProse41,
        directorSheet: null,
        activatedLoreIds: [],
        metrics: {},
        initialSystemEvents: [
          {
            source: 'system_rule',
            layer: 0,
            payload: { type: 'METER_CHANGED', scope: 'protagonist', meterKey: 'focus', delta: -5, reason: '消耗' },
          },
        ],
      });
      sv41Store.updateTurnAftermath(shortTurn41.id, {
        guardrailAlerts: [{ key: 'g1', label: '示例告警', score: 1, severity: 'warn' }],
      });
      sv41Store.appendDomainEvents(shortTurn41.id, [
        { source: 'chronicler', layer: 1, payload: { type: 'CLOCK_ADVANCED', daysDelta: 1, newYearCrossed: false } },
        {
          source: 'user_edit',
          layer: 2,
          payload: {
            type: 'FACT_LEARNED',
            factId: 'fact_41',
            summary: '秘密暗号',
            visibility: 'local',
            knownBy: ['沈砚', '陆青'],
          },
        },
      ]);

      const origFetch41 = globalThis.fetch;
      const cfg41 = getEngineConfig();
      const oldRetrieval41 = { ...cfg41.retrieval };
      const oldJev41 = { ...cfg41.jev };
      try {
        let criticText = '';
        globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
          const url = String(input);
          if (url.includes('/embeddings')) {
            return new Response(JSON.stringify({ data: [] }), { status: 200 });
          }
          const bodyStr = String(init?.body || '');
          if (bodyStr.includes('外科手术级终审精修编辑')) {
            return new Response(
              JSON.stringify({
                content: [{ type: 'text', text: criticText }],
                usage: { input_tokens: 10, output_tokens: 5 },
              }),
              { status: 200, headers: { 'content-type': 'application/json' } },
            );
          }
          // Chronicler + L1 memory JSON response
          return new Response(
            JSON.stringify({
              content: [
                {
                  type: 'text',
                  text: JSON.stringify({
                    events: [{ type: 'CLOCK_ADVANCED', daysDelta: 2, newYearCrossed: false }],
                    floorMemory: {
                      summary: '沈砚在雪原驿察看门外异响并记下暗号线索，保持警惕。',
                      presentEntities: ['沈砚'],
                      mentionedEntities: [],
                      locations: ['雪原驿'],
                      keyActions: [],
                      exactQuotes: [],
                      commitments: [],
                      infoTransfers: [],
                    },
                  }),
                },
              ],
              usage: { input_tokens: 20, output_tokens: 20 },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }) as typeof fetch;

        // 1. 短回合 <300 字 repair：Critic 返回空串与纯 <think> 均返回 502 不覆写
        for (const badCritic of ['', '<think>只输出思考</think>']) {
          criticText = badCritic;
          const repRes = await t41Ctx.app.request(
            `/api/saves/${sv41Info.meta.id}/turns/${shortTurn41.id}/repair`,
            { method: 'POST' },
          );
          assert.equal(repRes.status, 502, `T41: Critic 输出 ${JSON.stringify(badCritic)} 必须拦截 502`);
          const afterRep = sv41Store.getTurn(shortTurn41.id)!;
          assert.equal(afterRep.proseText, shortProse41, 'T41: 拦截后原短正文必须完整保留');
          assert.equal(afterRep.guardrailAlerts.length, 1, 'T41: 拦截后原告警不得被误清');
        }

        // 2. /resync-aftermath 返回完整 layer=0/1/2 分层事件 + 最新 contentRevision
        const resyncRes = await t41Ctx.app.request(
          `/api/saves/${sv41Info.meta.id}/turns/${shortTurn41.id}/resync-aftermath`,
          {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({}),
          },
        );
        assert.equal(resyncRes.status, 200);
        const resyncJson = (await resyncRes.json()) as {
          events: StoredDomainEvent[];
          contentRevision: number;
        };
        const layers41 = new Set(resyncJson.events.map((e) => e.layer));
        assert.ok(layers41.has(0) && layers41.has(1) && layers41.has(2), 'T41: 重同步必须返回完整 layer=0/1/2 事件');
        assert.equal(resyncJson.contentRevision, sv41Store.getMeta().contentRevision);

        // 3. smallPoolDirectJevLimit = 45 不硬截 38，且保留最新
        const updatedRetCfg = updateRetrievalConfig({ smallPoolDirectJevLimit: 45 }, false);
        assert.equal(updatedRetCfg.smallPoolDirectJevLimit, 45);
        assert.throws(
          () => updateRetrievalConfig({ smallPoolDirectJevLimit: 99 }, false),
          /smallPoolDirectJevLimit/,
          'T41: 越界 smallPoolDirectJevLimit 必须被严格校验拒绝',
        );
        cfg41.jev.apiKey = 'test-jev-key-t41';
        cfg41.jev.baseUrl = 'https://jev.invalid/v1/systemone';
        cfg41.jev.model = 'jev-test';
        updateRetrievalConfig({ smallPoolDirectJevLimit: 45, memoryRerankMode: 'direct_jev_small_pool' }, false);

        const cands45: FloorMemoryRecord[] = Array.from({ length: 45 }, (_, i) => ({
          id: `mem45_${i + 1}`,
          turnId: `t45_${i + 1}`,
          turnIndex: i + 1,
          eraDate: '元年',
          elapsedDays: i,
          location: '雪原驿',
          summary: `第${i + 1}回记忆`,
          presentEntities: [],
          mentionedEntities: [],
          locations: [],
          keyActions: [],
          exactQuotes: [],
          commitments: [],
          infoTransfers: [],
          source: 'ai',
          createdAt: i + 1,
        }));
        const jevSeenTurnIndices = new Set<number>();
        globalThis.fetch = (async (_u: RequestInfo | URL, init?: RequestInit) => {
          const reqBody = String(init?.body || '');
          for (const m of reqBody.matchAll(/\[第(\d+)回/g)) {
            jevSeenTurnIndices.add(Number(m[1]));
          }
          return new Response(
            JSON.stringify({
              answers: {},
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }) as typeof fetch;
        await rerankMemories({
          mode: 'direct_jev_small_pool',
          queryContext: '查最新记忆',
          candidates: cands45,
          topK: 8,
        });
        assert.equal(jevSeenTurnIndices.size, 45, 'T41: smallPoolDirectJevLimit=45 时绝不能在 38 条硬截断');
        assert.ok(jevSeenTurnIndices.has(45), 'T41: 第 45 条最新记忆必须送入 Jev');
      } finally {
        globalThis.fetch = origFetch41;
        Object.assign(getEngineConfig().jev, oldJev41);
        updateRetrievalConfig(oldRetrieval41, false);
      }

      // 4. user_deleted 回合不占 turns_prose_fts 槽位
      const svFts = new SaveStore(path.join(t41SaveDir, 'sv_41_fts.sqlite'));
      openStores.push(svFts);
      const { rootTurn: ftsRoot } = svFts.initNewSave({
        id: 'sv_41_fts',
        title: 'fts',
        worldPackId: t41Meta.id,
        presetId: DEFAULT_NATIVE_PRESET_ID,
        openingId: 'op_41',
        openingProse: '序幕。',
        initialState: t41State,
      });
      let parentFts = ftsRoot.id;
      const ftsTurnIds: string[] = [];
      for (let i = 1; i <= 4; i += 1) {
        const tr = svFts.appendTurn({
          parentId: parentFts,
          userInput: `动作 ${i}`,
          actionIntent: null,
          proseText: `第${i}回提到了独一无二的暗号玄铁密令。`,
          directorSheet: null,
          activatedLoreIds: [],
          metrics: {},
        });
        ftsTurnIds.push(tr.id);
        parentFts = tr.id;
        svFts.upsertFloorMemory({
          turnId: tr.id,
          turnIndex: i,
          eraDate: '元年',
          elapsedDays: i,
          location: '雪原驿',
          summary: `常规摘要 ${i}`,
          presentEntities: ['沈砚'],
          mentionedEntities: [],
          locations: [],
          keyActions: [],
          exactQuotes: [],
          commitments: [],
          infoTransfers: [],
          source: 'ai',
        });
      }
      const mem1 = svFts.getFloorMemoryByTurnId(ftsTurnIds[0])!;
      svFts.deleteFloorMemory(mem1.id, 'suppress');
      const ftsHits = svFts.searchLineageMemoriesBatch({
        targetTurnId: parentFts,
        excludeRecentTurnIds: new Set(),
        queries: [{ queryText: '玄铁密令', limit: 2 }],
        finalLimit: 2,
      });
      assert.equal(
        ftsHits.some((h) => h.record.turnId === ftsTurnIds[0]),
        false,
        'T41: user_deleted 软删回合绝不能占据 turns_prose_fts 候选槽位',
      );

      // 5. FACT_LEARNED user_edit 降回 private
      const demotedFactState = projectWorldState(
        t41State,
        [
          {
            id: 'ev_f1',
            turnId: 't1',
            seq: 1,
            source: 'chronicler',
            layer: 1,
            enabled: true,
            createdAt: 1,
            payload: {
              type: 'FACT_LEARNED',
              factId: 'f_secret',
              summary: '密室钥匙藏处',
              visibility: 'local',
              knownBy: ['沈砚', '陆青'],
            },
          },
          {
            id: 'ev_f2',
            turnId: 't1',
            seq: 2,
            source: 'user_edit',
            layer: 2,
            enabled: true,
            createdAt: 2,
            payload: {
              type: 'FACT_LEARNED',
              factId: 'f_secret',
              summary: '密室钥匙藏处',
              visibility: 'private',
              knownBy: ['沈砚', '陆青'],
            },
          },
        ],
        { meta: t41Meta },
      );
      assert.equal(demotedFactState.epistemicFacts[0].visibility, 'private', 'T41: user_edit 必须能将 local 秘密降回 private');
      assert.deepEqual(demotedFactState.epistemicFacts[0].knownBy, ['沈砚'], 'T41: 降回 private 后 knownBy 必须收缩为仅主角');
      const nonUserReplaceState = projectWorldState(
        t41State,
        [
          {
            id: 'ev_f3', turnId: 't1', seq: 1, source: 'chronicler', layer: 1, enabled: true, createdAt: 1,
            payload: { type: 'FACT_LEARNED', factId: 'f_union', summary: '仅自动路径可合并知情人', visibility: 'local', knownBy: ['沈砚', '陆青'] },
          },
          {
            id: 'ev_f4', turnId: 't1', seq: 2, source: 'chronicler', layer: 1, enabled: true, createdAt: 2,
            payload: { type: 'FACT_LEARNED', factId: 'f_union', summary: '仅自动路径可合并知情人', visibility: 'local', knownBy: ['沈砚'], replaceKnowers: true },
          },
        ],
        { meta: t41Meta },
      );
      assert.deepEqual(nonUserReplaceState.epistemicFacts[0].knownBy, ['沈砚', '陆青'], 'T41: 非 user_edit 即使携带 replaceKnowers 也必须保持只增不减并集');
      console.log('✅ T41 (FIX-1.4/1.6/1.7) 短回合 repair 拦截 / 重同步全层事件 / 小池上限 / 软删 FTS / 秘密降级 PASSED');
    }

    // ==================== T42 (FIX-2.1 / 2.2): 正则微件自闭合、命名捕获组、未闭合控标与异名/孤立思考闭合边界 ====================
    {
      const phoneExt: WorldPackUiExtension = {
        id: 'ext_phone',
        title: '加密通讯',
        slot: 'inline_widget',
        matchTag: 'phone',
        htmlBundle: '<div>ok</div>',
        enabled: true,
      };
      const widgetProse =
        '<phone sender="甲" />这是绝不能被吞掉的两千字中间正文。<phone sender="乙">第二条来信</phone>';
      const blocks = parseDisplayBlocks(widgetProse, DEFAULT_GLOBAL_TEXT_RULES, [], false, [phoneExt]);
      assert.ok(
        blocks.some((b) => b.type === 'paragraph' && b.text.includes('这是绝不能被吞掉的两千字中间正文')),
        'T42: 自闭合 <phone /> 绝不得吞掉与下一个 <phone> 之间的正文',
      );
      const mdWidget = degradeProseToMarkdown(widgetProse, DEFAULT_GLOBAL_TEXT_RULES, [phoneExt]);
      assert.ok(mdWidget.includes('这是绝不能被吞掉的两千字中间正文'));

      const namedGroupRule = {
        id: 'r_named',
        name: '命名捕获组',
        enabled: true,
        scope: 'for_display' as const,
        pattern: '<note speaker="(?<speaker>[^"]+)">(?<body>[\\s\\S]*?)</note>',
        flags: 'gi',
        component: 'chat_bubble' as const,
        componentConfig: { speakerTemplate: '$1', bodyTemplate: '$2' },
        order: 10,
      };
      const mdNamed = degradeProseToMarkdown('<note speaker="陆青">小心雪崩。</note>', [
        ...DEFAULT_GLOBAL_TEXT_RULES,
        namedGroupRule,
      ]);
      assert.ok(mdNamed.includes('小心雪崩'), 'T42: 命名捕获组 Markdown 降级不得抛出 TypeError');

      const rulesAll = mergeTextRules(DEFAULT_GLOBAL_TEXT_RULES);
      assert.equal(
        applyTextRules('前文。<UpdateVariable>{"bad":true', rulesAll, 'on_store'),
        '前文。',
        'T42: on_store 必须清理尾部未闭合 <UpdateVariable>',
      );
      assert.equal(
        applyTextRules('前文。<UpdateVariable>{"bad":true', rulesAll, 'for_prompt'),
        '前文。',
        'T42: for_prompt 必须清理尾部未闭合 <UpdateVariable>',
      );

      for (const scope of ['on_store', 'for_prompt'] as const) {
        assert.equal(applyTextRules('<think>计划</think>\n两千字正文</think>', rulesAll, scope), '两千字正文');
        assert.equal(
          applyTextRules('<think>计划</think>\n两千字正文</think>\n尾句', rulesAll, scope),
          '两千字正文\n尾句',
        );
        assert.equal(applyTextRules('两千字正文</think>', rulesAll, scope), '两千字正文');
        assert.equal(applyTextRules('计划123</think>\n\n两千字正文', rulesAll, scope), '两千字正文');
      }
      assert.equal(sanitizeStreamingProse('<think>计划</think>\n两千字正文</think>'), '两千字正文');
      assert.equal(sanitizeStreamingProse('两千字正文</think>'), '两千字正文');
      const combinedThinkStray = '前导废话</think>\n<thinking>密谋</thinking>\n两千字正文</think>\n尾句';
      assert.equal(applyTextRules(combinedThinkStray, rulesAll, 'on_store'), '两千字正文\n尾句');
      assert.equal(sanitizeStreamingProse(combinedThinkStray), '两千字正文\n尾句');

      // createStreamingControlTagFilter: 属性跨块 / 同 chunk 先闭合后孤立 </think> / 跨块异名闭合
      const runStreamChunks = (chunks: string[]) => {
        const thoughts: string[] = [];
        const filter = createStreamingControlTagFilter({
          onThinkingDelta: (d) => thoughts.push(d),
        });
        let out = '';
        for (const ch of chunks) out += filter.push(ch);
        out += filter.flush();
        return { out, thought: thoughts.join('') };
      };

      const attrSplit = runStreamChunks(['<think ', 'type="a">密思</think>\n正文']);
      assert.equal(attrSplit.out, '正文', 'T42: 属性跨块思考标签不得泄露属性碎片到正文');
      assert.equal(attrSplit.thought, '密思');

      const trailingStray = runStreamChunks(['<think>计划</think>\n两千字正文</think>\n尾句']);
      assert.equal(trailingStray.out, '两千字正文\n尾句', 'T42: 同 chunk 闭合后再遇孤立 </think> 不得清空正文');

      const cross1 = runStreamChunks(['<Thoughtchain>跨块思考', '</', 'think>\n正文1']);
      assert.equal(cross1.out, '正文1', 'T42: <Thoughtchain>...</think> 跨块异名闭合必须正常结束');
      assert.equal(cross1.thought, '跨块思考');

      const cross2 = runStreamChunks(['<think>反向思考', '</Thou', 'ghtchain>\n正文2']);
      assert.equal(cross2.out, '正文2', 'T42: <think>...</Thoughtchain> 短开长闭跨块不得吐出 </Thou');
      assert.equal(cross2.thought, '反向思考');
      console.log('✅ T42 (FIX-2.1/2.2) 自闭合微件 / 命名捕获组 / 孤立 </think> / 属性跨块 & 异名闭合 PASSED');
    }

    // ==================== T43 (FIX-2.4): 预设 v4 导入 speakerTemplate / 篇幅覆盖 / 极短上限 / 改组单选互斥 ====================
    {
      const pe43 = new PresetEngine(path.join(tmpDir, 't43_presets'));
      const base43 = pe43.ensureDefaultPreset();
      const imported43 = parseImportedNativePreset({
        schemaVersion: 5,
        name: 'T43 导入测试',
        modules: base43.modules,
        textRules: [
          {
            id: 'r_bubble_43',
            name: '气泡规则',
            enabled: true,
            scope: 'for_display',
            pattern: '<chat speaker="([^"]*)">([\\s\\S]*?)</chat>',
            component: 'chat_bubble',
            componentConfig: { speakerTemplate: '$1', bodyTemplate: '$2' },
          },
        ],
      });
      assert.equal(imported43.textRules?.[0].componentConfig?.speakerTemplate, '$1', 'T43: 导入必须保留 speakerTemplate');
      assert.equal(imported43.textRules?.[0].order, 100, 'T43: 缺省 order 应自动补默认 100');

      const unboundedSpec43 = pe43.patchSpec(base43.id, {
        targetMinChars: 80,
        targetMaxChars: null,
        actionRepeatBlacklist: ['摸了摸义眼'],
      });
      assert.deepEqual(unboundedSpec43.spec?.actionRepeatBlacklist, ['摸了摸义眼'], 'T43: NarrativeSpec 必须唯一保留 actionRepeatBlacklist');
      const boundsUnbounded = resolveTargetCharBounds({
        presetSpec: unboundedSpec43.spec,
        writerPresetMinChars: 1800,
      });
      assert.equal(boundsUnbounded.minChars, 80);
      assert.equal(boundsUnbounded.maxChars, undefined, 'T43: 无上限短句预设不得擅自补回上限');
      const pass3Source43 = fs.readFileSync(path.join(import.meta.dirname, '..', '..', 'src', 'server', 'engine', 'pass3-aftermath.ts'), 'utf8');
      assert.ok(
        pass3Source43.includes('presetSpec: preset.spec') && !pass3Source43.includes('styleFingerprint'),
        'T43: Pass 3 精修字数口径必须统一读 PresetDocument.spec',
      );

      const compiledShort43 = pe43.compileForAgent(unboundedSpec43, 'writer', {
        targetMinCharsOverride: boundsUnbounded.minChars,
        targetMaxCharsOverride: boundsUnbounded.maxChars,
      });
      assert.ok(
        compiledShort43.postActionText.includes('不少于 80 汉字') &&
          !compiledShort43.postActionText.includes('2200'),
        'T43: 可编辑篇幅条目必须严格按 PresetDocument.spec 渲染且不被旧上限污染',
      );

      const boundsMax80 = resolveTargetCharBounds({
        presetSpec: { targetMinChars: 0, targetMaxChars: 80 },
        writerPresetMinChars: 1800,
      });
      assert.deepEqual(boundsMax80, { minChars: 80, maxChars: 80 }, 'T43: targetMaxChars=80 不得被抬高至 120');

      // 已开启模块改 kind/radioGroup 自动互斥
      pe43.addModule(base43.id, {
        id: 't43_toggle_to_radio',
        name: '切换单选组测试',
        group: '文风与排版',
        kind: 'toggle',
        enabled: true,
        slot: 'before_history',
        order: 999,
        content: '测试',
      });
      pe43.patchModule(base43.id, 't43_toggle_to_radio', {
        kind: 'radio',
        radioGroup: '主文风',
      });
      const afterSwitchRadio = pe43.get(base43.id)!;
      const enabledInStyleGroup = afterSwitchRadio.modules
        .filter((m) => m.radioGroup === '主文风' && m.enabled)
        .map((m) => m.id);
      assert.deepEqual(
        enabledInStyleGroup,
        ['t43_toggle_to_radio'],
        'T43: 已开启模块改 kind/radioGroup 必须自动互斥同组其它项',
      );
      console.log('✅ T43 (FIX-2.4) 导入 speakerTemplate / 篇幅覆盖不污染 / 极短上限 / 改组单选互斥 PASSED');
    }

    // ==================== T44 (FIX-3 + FIX-4.4): 可空清空 / 主角同步 / promote-entity / 导入安全 / Linter ====================
    {
      const t44WpDir = path.join(tmpDir, 't44_wps');
      const t44SaveDir = path.join(tmpDir, 't44_saves');
      const t44PresetDir = path.join(tmpDir, 't44_presets');
      const t44AssetsDir = path.join(tmpDir, 't44_assets');
      const t44TmpDir = path.join(tmpDir, 't44_tmp');
      fs.mkdirSync(t44WpDir, { recursive: true });
      fs.mkdirSync(t44SaveDir, { recursive: true });
      fs.mkdirSync(t44PresetDir, { recursive: true });
      fs.mkdirSync(t44AssetsDir, { recursive: true });
      fs.mkdirSync(t44TmpDir, { recursive: true });

      const t44Meta = makeGenericMeta(true);
      t44Meta.id = 'wp_t44';
      t44Meta.capabilities = {
        ...t44Meta.capabilities,
        worldEntities: { enabled: true, kinds: ['place', 'faction', 'item', 'rule'] },
      };
      const t44State = makeGenericState('北境·雪原驿');
      t44State.worldEntities = {
        'item:信标': {
          key: 'item:信标',
          name: '信标',
          kind: 'item',
          status: 'active',
          owner: '沈砚',
          tag: '信物',
          summary: '联络信标',
          createdTurnId: 'turn_0',
          updatedTurnId: 'turn_0',
        },
        'rule:野外铁律': {
          key: 'rule:野外铁律',
          name: '野外铁律',
          kind: 'rule',
          status: 'active',
          summary: '不可单独离营',
          createdTurnId: 'turn_0',
          updatedTurnId: 'turn_0',
        },
      };
      const t44Entities: WorldPackEntity[] = [
        makeStaticEntity({
          id: 'ent_t44_clearable',
          comment: '可清空词条',
          category: 'item',
          region: '北境',
            triggers: { minPhase: 1 },
        }),
        makeStaticEntity({
          id: 'ent_t44_group_char',
          comment: '黑甲卫队',
          category: 'character',
          entityScope: 'group',
          mvuNames: ['黑甲卫队'],
          region: '北境',
        }),
      ];
      const wp44 = seedWorldPack(
        path.join(t44WpDir, `${t44Meta.id}.worldpack.sqlite`),
        t44Meta,
        t44State,
        t44Entities,
        [],
        [{ scenarioId: 'scenario_default', id: 'op_44', title: '序幕', description: 'd', content: '开场。', initialLocation: '北境·雪原驿' }],
      );
      wp44.close();

      const t44Ctx = createAppContext({
        savesDir: t44SaveDir,
        worldPacksDir: t44WpDir,
        presetsDir: t44PresetDir,
        assetsDir: t44AssetsDir,
        tmpDir: t44TmpDir,
        aftermathQueue: new AftermathQueueManager(),
        coordinator: new SaveMutationCoordinator(),
        skipProcessHooks: true,
      });

      // v0.10：运行时严格拒绝旧 v3 与 ST 原生预设，HTTP 层统一返回 400。
      const presetList44Res = await t44Ctx.app.request('/api/presets');
      assert.equal(presetList44Res.status, 200);
      const presetList44 = (await presetList44Res.json()) as { presets: Array<{ id: string; schemaVersion: number; modules: unknown[] }> };
      const nativePreset44 = presetList44.presets[0];
      assert.ok(nativePreset44);
      const oldPresetImportRes = await t44Ctx.app.request('/api/presets/import', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ rawJson: { ...nativePreset44, schemaVersion: 3 } }),
      });
      assert.equal(oldPresetImportRes.status, 400, 'T44: 旧 v3 预设导入必须返回 HTTP 400');
      const stPresetImportRes = await t44Ctx.app.request('/api/presets/import', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ rawJson: { prompts: [{ identifier: 'a', content: 'x' }], prompt_order: [] } }),
      });
      assert.equal(stPresetImportRes.status, 400, 'T44: ST 原生预设导入必须返回 HTTP 400');

      // 1. 清空可空字段重读为 undefined + 改主角名/阶段名同步 initialState & /simulate & 新开档
      const clearMetaRes = await t44Ctx.app.request(`/api/worldpacks/${t44Meta.id}/meta`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          protagonistName: '顾白',
          phaseNames: { 1: '新启篇章', 2: '第二阶段' },
        }),
      });
      assert.equal(clearMetaRes.status, 200);
      const clearEntRes = await t44Ctx.app.request(
        `/api/worldpacks/${t44Meta.id}/entities/ent_t44_clearable`,
        {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ region: null, triggers: null }),
        },
      );
      assert.equal(clearEntRes.status, 200);

      const getWp44Res = await t44Ctx.app.request(`/api/worldpacks/${t44Meta.id}`);
      const getWp44 = (await getWp44Res.json()) as {
        meta: WorldPackMeta;
        entities: WorldPackEntity[];
        scenarios: WorldPackScenario[];
      };
      assert.equal(getWp44.scenarios[0].initialState.protagonist.name, '顾白', 'T44: 改 protagonistName 后 initial_state 必须联动更新');
      assert.equal(getWp44.scenarios[0].initialState.worldEntities?.['item:信标']?.owner, '顾白', 'T44: 主角持有道具 owner 必须同步改名');
      assert.equal(getWp44.scenarios[0].initialState.world.phaseName, '新启篇章', 'T44: 阶段名修改必须同步 initial_state');
      const clearedEnt = getWp44.entities.find((e) => e.id === 'ent_t44_clearable')!;
      assert.equal(clearedEnt.region, undefined);
      assert.equal(clearedEnt.triggers, undefined);

      // 1b. JSON 导出版本 2；同 ID 导入自动改 ID；非法资产引用静默剥离；lint error 返回 400
      const export44Res = await t44Ctx.app.request(`/api/worldpacks/${t44Meta.id}/export-json`);
      assert.equal(export44Res.status, 200);
      const export44 = (await export44Res.json()) as {
        format: string;
        version: number;
        meta: WorldPackMeta;
        scenarios: WorldPackScenario[];
        openings: WorldPackOpening[];
        entities: WorldPackEntity[];
        relations: WorldPackRelation[];
      };
      assert.equal(export44.format, 'dreamforge-worldpack-json');
      assert.equal(export44.version, 6);
      const jsonImportRes = await t44Ctx.app.request('/api/worldpacks/import-json', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(export44),
      });
      assert.equal(jsonImportRes.status, 201, 'T44: 合法 JSON 导入应返回 201');
      const jsonImported = (await jsonImportRes.json()) as { id: string; stats: { entities: number } };
      assert.notEqual(jsonImported.id, t44Meta.id, 'T44: 同 ID 导入不得覆盖原作品');
      assert.equal(jsonImported.stats.entities, export44.entities.length);

      const assetPayload = structuredClone(export44);
      assetPayload.meta.id = 'wp_json_asset';
      assetPayload.meta.uiConfig = {
        coverAsset: '../../.env',
        ambientAsset: 'missing_scope/pic.png',
        regionAssets: { 北境: '../secrets.png' },
      };
      const assetImportRes = await t44Ctx.app.request('/api/worldpacks/import-json', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(assetPayload),
      });
      assert.equal(assetImportRes.status, 201);
      const assetImported = (await assetImportRes.json()) as { meta: WorldPackMeta };
      assert.equal(assetImported.meta.uiConfig?.coverAsset, undefined, 'T44: JSON 导入必须剥除路径穿越封面');
      assert.equal(assetImported.meta.uiConfig?.ambientAsset, undefined, 'T44: JSON 导入必须剥除不存在资产');
      assert.equal(assetImported.meta.uiConfig?.regionAssets, undefined, 'T44: JSON 导入必须剥除非法大区资产');

      const lintPayload = structuredClone(export44);
      lintPayload.meta.id = 'wp_json_lint_error';
      lintPayload.entities.push(makeStaticEntity({
        id: 'ent_json_empty_always',
        comment: '空常驻词条',
        category: 'rule',
        card: '',
        content: '',
        activationPolicy: 'always',
      }));
      const lintImportRes = await t44Ctx.app.request('/api/worldpacks/import-json', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(lintPayload),
      });
      assert.equal(lintImportRes.status, 400, 'T44: 带 lint error 的 JSON 导入必须返回 400');
      const lintImportBody = (await lintImportRes.json()) as { report?: { errors: unknown[] } };
      assert.ok((lintImportBody.report?.errors.length || 0) > 0, 'T44: JSON 导入失败应返回结构化 report');

      const save44Res = await t44Ctx.app.request('/api/saves', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ worldPackId: t44Meta.id, openingId: 'op_44' }),
      });
      const save44 = (await save44Res.json()) as { meta: { id: string }; state: LiveWorldState };
      assert.equal(save44.state.protagonist.name, '顾白');
      assert.equal(save44.state.world.phaseName, '新启篇章');

      // 2. /simulate 在 capabilities.regions=false 时忽略 overrides.currentRegion
      const simNoRegRes = await t44Ctx.app.request(`/api/worldpacks/${t44Meta.id}/simulate`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          draftMeta: { capabilities: { ...t44Meta.capabilities, regions: false } },
          overrides: { currentRegion: '王都' },
        }),
      });
      const simNoReg = (await simNoRegRes.json()) as { currentRegion: string };
      assert.equal(simNoReg.currentRegion, '', 'T44: regions=false 时 /simulate 必须忽略 overrides.currentRegion');

      // 3. promote-entity 保留 region 与 group、可清空 owner/tag、不产孤儿 rule、非法实体 400
      const promGroupRes = await t44Ctx.app.request(`/api/saves/${save44.meta.id}/promote-entity`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          targetType: 'character',
          mode: 'worldpack',
          onConflict: 'merge',
          name: '黑甲卫队',
          region: '北境',
          card: '巡逻北境的甲士',
          content: '详细背景。',
        }),
      });
      assert.equal(promGroupRes.status, 200);
      const promGroupJson = (await promGroupRes.json()) as {
        persistedEntity: WorldPackEntity;
        state: LiveWorldState;
      };
      assert.equal(promGroupJson.persistedEntity.entityScope, 'group', 'T44: 合并群像卡不得被降级为 single');
      assert.equal(promGroupJson.state.characters['黑甲卫队']?.region, '北境', 'T44: 角色固化必须写入 region');

      const promClearItemRes = await t44Ctx.app.request(`/api/saves/${save44.meta.id}/promote-entity`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          targetType: 'world_entity',
          kind: 'item',
          mode: 'save_only',
          name: '信标',
          owner: '',
          tag: '',
        }),
      });
      assert.equal(promClearItemRes.status, 200);
      const promClearItem = (await promClearItemRes.json()) as { state: LiveWorldState };
      assert.equal(promClearItem.state.worldEntities?.['item:信标']?.owner, undefined, 'T44: promote-entity 必须可清空 owner');
      assert.equal(promClearItem.state.worldEntities?.['item:信标']?.tag, undefined, 'T44: promote-entity 必须可清空 tag');

      // 无大区信息固化 rule → 自动转 always，绝不产出孤儿 auto 死卡
      const promRuleRes = await t44Ctx.app.request(`/api/saves/${save44.meta.id}/promote-entity`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          targetType: 'world_entity',
          kind: 'rule',
          mode: 'worldpack',
          name: '野外铁律',
          card: '铁律摘要',
          content: '铁律正文',
          activationPolicy: 'auto',
        }),
      });
      assert.equal(promRuleRes.status, 200);
      const promRule = (await promRuleRes.json()) as { persistedEntity: WorldPackEntity };
      assert.equal(promRule.persistedEntity.activationPolicy, 'always', 'T44: 无地点/条件固化 rule 不得产出孤儿 auto');

      // 非法实体 region 拦截 400
      const promInvalidRes = await t44Ctx.app.request(`/api/saves/${save44.meta.id}/promote-entity`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          targetType: 'character',
          mode: 'worldpack',
          name: '不存在大区NPC',
          region: '未知荒域',
          card: '摘要',
          content: '详卡',
        }),
      });
      assert.equal(promInvalidRes.status, 200); // 未知大区在 safeRegion 会清空；验证空 card/content 拦截 400
      const promEmptyRes = await t44Ctx.app.request(`/api/saves/${save44.meta.id}/promote-entity`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          targetType: 'character',
          mode: 'worldpack',
          name: '缺字段NPC',
          card: '',
          content: '',
        }),
      });
      assert.equal(promEmptyRes.status, 400, 'T44: promote-entity 缺必填摘要/详卡必须拦截 400');

      // 4. 导入含 ../../.env 恶意资产路径被安全清除，缺 initial_state 损坏包返回 400
      const evilMeta = makeGenericMeta(false);
      evilMeta.id = 'wp_evil_import';
      evilMeta.uiConfig = {
        coverAsset: '../../.env',
        ambientAsset: 'other_wp/pic.png',
        regionAssets: { 北境: '../secrets.png' },
      };
      const evilSqlite = path.join(tmpDir, 'evil_import.worldpack.sqlite');
      const evilStore = seedWorldPack(evilSqlite, evilMeta, makeGenericState('雪原驿'), [], [], [
        { scenarioId: 'scenario_default', id: 'op_e', title: '序', description: 'd', content: 'c' },
      ]);
      evilStore.close();
      const evilForm = new FormData();
      evilForm.append('file', new File([fs.readFileSync(evilSqlite)], 'evil.worldpack.sqlite'));
      const evilRes = await t44Ctx.app.request('/api/worldpacks/import', { method: 'POST', body: evilForm });
      assert.equal(evilRes.status, 201);
      const evilJson = (await evilRes.json()) as { meta: WorldPackMeta };
      assert.equal(evilJson.meta.uiConfig?.coverAsset, undefined, 'T44: 导入必须剥除 ../../.env 恶意封面路径');
      assert.equal(evilJson.meta.uiConfig?.ambientAsset, undefined, 'T44: 导入必须剥除跨包路径');
      assert.equal(evilJson.meta.uiConfig?.regionAssets, undefined, 'T44: 导入必须剥除非法 regionAssets');

      const brokenSqlite = path.join(tmpDir, 'broken_import.worldpack.sqlite');
      fs.copyFileSync(evilSqlite, brokenSqlite);
      const brokenDb = new DatabaseSync(brokenSqlite);
      brokenDb.prepare('DELETE FROM scenarios').run();
      brokenDb.close();
      const brokenForm = new FormData();
      brokenForm.append('file', new File([fs.readFileSync(brokenSqlite)], 'broken.worldpack.sqlite'));
      const brokenRes = await t44Ctx.app.request('/api/worldpacks/import', { method: 'POST', body: brokenForm });
      assert.equal(brokenRes.status, 400, 'T44: 缺开局场景的损坏世界包必须拦截 400');

      // 5. worldpack-linter 4 处补漏 + UNREACHABLE_AUTO_ENTITY
      const lintMeta44 = makeGenericMeta(true);
      lintMeta44.capabilities = {
        ...lintMeta44.capabilities,
        directives: true,
        entityMetrics: { protagonist: true, character: true, faction: true },
      };
      lintMeta44.meters = [{ key: '', label: '空key指标', min: 0, max: 10 }];
      lintMeta44.characterMetrics = [{ key: 'trust', label: '信任', min: 0, max: 100 }];
      lintMeta44.customModules = [
        {
          id: 'mod_m',
          label: '数值模块',
          schema: 'metric_map',
          fields: [{ key: 'score', label: '分数', min: 0, max: 100, chroniclerWrite: 'full' }],
          writerRule: '',
          chroniclerRule: '',
        },
      ];
      lintMeta44.storyDirectives = [
        {
          id: 'dir_bad_set',
          title: '空设值指令',
          kind: 'condition_rule',
          lifecycle: 'once',
          condition: {
            metricChecks: [{ scope: 'character', target: '', key: 'trust', op: 'gte', value: 10 }],
          },
          instruction: '测试',
          onFireEffects: [{ kind: 'module', moduleId: 'mod_m', op: 'set', key: 'score', value: '' }],
        },
      ];
      const lintRep44 = lintWorldPack({
        meta: lintMeta44,
        scenarios: [{ id: 'scenario_default', title: '默认场景', description: '', initialState: makeGenericState('北境·雪原驿') }],
        entities: [
          makeStaticEntity({
            id: 'ent_orphan_auto',
            comment: '孤儿自动词条',
            category: 'rule',
            activationPolicy: 'auto',
            attachedLocations: [],
          }),
        ],
        relations: [],
        openings: [{ scenarioId: 'scenario_default', id: 'op1', title: '序', description: 'd', content: 'c', initialLocation: '北境·雪原驿' }],
      });
      const errCodes44 = new Set(lintRep44.errors.map((e) => e.code));
      const warnCodes44 = new Set(lintRep44.warnings.map((w) => w.code));
      assert.ok(errCodes44.has('DUPLICATE_ID'), 'T44: 必须检出空 key/id');
      assert.ok(errCodes44.has('DANGLING_METRIC_KEY'), 'T44: 必须检出 character 指标检查缺少 target');
      assert.ok(errCodes44.has('EFFECT_DANGLING_REF'), 'T44: 必须检出 metric_map set 空串 value');
      assert.ok(warnCodes44.has('UNREACHABLE_AUTO_ENTITY'), 'T44: 必须告警无地点无条件的 auto 孤儿词条');

      // v0.10 独立主审回归门禁：
      // (a) /api/settings 校验 + 剔除与内置清理规则同 id 的冗余条目
      const badSettingsRes44 = await t44Ctx.app.request('/api/settings', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ globalTextRules: [{ id: '', name: 'x', scope: 'invalid', pattern: '(' }] }),
      });
      assert.equal(badSettingsRes44.status, 400, 'T44: PATCH /api/settings 非法 globalTextRules 必须返回 400');
      const builtinShadowId = SYSTEM_BUILTIN_CLEANUP_RULES[0].id;
      const prevGlobalRules44 = getGlobalTextRules();
      try {
        const strippedSettings44 = updateEngineSettings(
          {
            globalTextRules: [
              { id: builtinShadowId, name: '覆盖内置', enabled: false, scope: 'on_store', pattern: 'x', flags: 'g', replacement: '', order: 1 },
              { id: 't44_custom_rule', name: '自定义规则', enabled: true, scope: 'for_display', pattern: 'foo', flags: 'g', replacement: 'bar', order: 2 },
            ],
          },
          false,
        );
        assert.ok(
          !strippedSettings44.globalTextRules.some((r) => r.id === builtinShadowId) &&
            strippedSettings44.globalTextRules.some((r) => r.id === 't44_custom_rule'),
          'T44: updateEngineSettings 必须剥除内置清理规则 ID 且保留自定义规则',
        );
        const strippedDirect44 = updateGlobalTextRules(
          [
            { id: builtinShadowId, name: '覆盖内置2', enabled: false, scope: 'on_store', pattern: 'x', flags: 'g', replacement: '', order: 1 },
          ],
          false,
        );
        assert.equal(strippedDirect44.length, 0, 'T44: updateGlobalTextRules 必须剥除内置清理规则 ID');
      } finally {
        updateGlobalTextRules(prevGlobalRules44, false);
      }

      // (b) PATCH /meta 清空 narrativeGuidance 可空字段 + PUT /entities 局部更新不丢未传字段 + PUT /openings 清空 initialLocation
      const guidanceClearRes44 = await t44Ctx.app.request(`/api/worldpacks/${t44Meta.id}/meta`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          narrativeGuidance: {
            chroniclerExtraRules: null,
            oocPlaceholder: '   ',
          },
          calendarConfig: { childTracker: '' },
        }),
      });
      assert.equal(guidanceClearRes44.status, 200);
      const exportAfterClear44Res = await t44Ctx.app.request(`/api/worldpacks/${t44Meta.id}/export-json`);
      const exportAfterClear44 = (await exportAfterClear44Res.json()) as typeof export44;
      assert.equal(exportAfterClear44.meta.narrativeGuidance.chroniclerExtraRules, undefined, 'T44: narrativeGuidance 置 null 必须删键而非留 null');
      assert.equal(Object.hasOwn(exportAfterClear44.meta.narrativeGuidance, 'oocPlaceholder'), false, 'T44: 空白 oocPlaceholder 必须归一删键');
      const roundtripAfterClear44Res = await t44Ctx.app.request('/api/worldpacks/import-json', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(exportAfterClear44),
      });
      assert.equal(roundtripAfterClear44Res.status, 201, 'T44: 清空 narrativeGuidance 后 JSON 导出再导入必须通过 Zod 校验');

      const seededPartialEntRes44 = await t44Ctx.app.request(`/api/worldpacks/${t44Meta.id}/entities`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          id: 'ent_t44_partial_keep',
          comment: '局部保真词条',
          category: 'item',
          maxPhase: 3,
          region: '北境',
          triggers: { minPhase: 1 },
          card: '简介',
          content: '详情',
        }),
      });
      assert.equal(seededPartialEntRes44.status, 201);
      const partialPatchEntRes44 = await t44Ctx.app.request(
        `/api/worldpacks/${t44Meta.id}/entities/ent_t44_partial_keep`,
        {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ comment: '局部保真词条（改名）' }),
        },
      );
      assert.equal(partialPatchEntRes44.status, 200);
      const partialPatched44 = (await partialPatchEntRes44.json()) as { entity: WorldPackEntity };
      assert.equal(partialPatched44.entity.maxPhase, 3, 'T44: PUT /entities 局部更新不得抹掉未传的 maxPhase');
      assert.equal(partialPatched44.entity.region, '北境', 'T44: PUT /entities 局部更新不得抹掉未传的 region');
      assert.deepEqual(partialPatched44.entity.triggers, { minPhase: 1 }, 'T44: PUT /entities 局部更新不得抹掉未传的 triggers');

      const clearOpeningLocRes44 = await t44Ctx.app.request(`/api/worldpacks/${t44Meta.id}/openings/op_44`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ scenarioId: 'scenario_default', title: '序幕', description: 'd', content: '开场。', initialLocation: null }),
      });
      assert.equal(clearOpeningLocRes44.status, 200);
      const clearOpeningLoc44 = (await clearOpeningLocRes44.json()) as { opening: WorldPackOpening };
      assert.equal(clearOpeningLoc44.opening.initialLocation, undefined, 'T44: PUT /openings 传 initialLocation: null 必须清空为 undefined');

      // (c) /api/presets/:id/modules/:moduleId 支持清空 radioGroup + /preview 返回全部 7 槽位
      const createdPreset44Res = await t44Ctx.app.request('/api/presets', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'T44 预设修补校验' }),
      });
      const createdPreset44 = ((await createdPreset44Res.json()) as { preset: { id: string; modules: Array<{ id: string }> } }).preset;
      const addMod44Res = await t44Ctx.app.request(`/api/presets/${createdPreset44.id}/modules`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name: '选项槽模块',
          kind: 'radio',
          radioGroup: 'g_clear',
          slot: 'options',
          content: '选项内容',
        }),
      });
      assert.equal(addMod44Res.status, 201);
      const addedPreset44 = ((await addMod44Res.json()) as { preset: { modules: Array<{ id: string; name: string }> } }).preset;
      const targetMod44 = addedPreset44.modules.find((m) => m.name === '选项槽模块')!;
      const clearRadioRes44 = await t44Ctx.app.request(`/api/presets/${createdPreset44.id}/modules/${targetMod44.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ kind: 'toggle', radioGroup: '' }),
      });
      assert.equal(clearRadioRes44.status, 200, 'T44: PATCH /modules 传入空串 radioGroup 不得误报 400');
      const preview44Res = await t44Ctx.app.request(`/api/presets/${createdPreset44.id}/preview`);
      const preview44 = (await preview44Res.json()) as { slots: Record<string, string> };
      assert.ok(preview44.slots.options.includes('选项内容'), 'T44: GET /preview slots.options 必须包含 options 槽位编译正文');

      // (d) import-json 同 ID 碰撞时必须克隆合法资产到新 scope 目录（删原包不破图）
      const origCoverPath44 = path.join(t44AssetsDir, t44Meta.id, 'cover_t44.png');
      fs.mkdirSync(path.dirname(origCoverPath44), { recursive: true });
      fs.writeFileSync(origCoverPath44, Buffer.from('fake-png'));
      const coverPayload44 = structuredClone(exportAfterClear44);
      coverPayload44.meta.uiConfig = { coverAsset: `${t44Meta.id}/cover_t44.png` };
      const clonedCoverImportRes44 = await t44Ctx.app.request('/api/worldpacks/import-json', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(coverPayload44),
      });
      assert.equal(clonedCoverImportRes44.status, 201);
      const clonedCoverImported44 = (await clonedCoverImportRes44.json()) as { id: string; meta: WorldPackMeta };
      assert.equal(
        clonedCoverImported44.meta.uiConfig?.coverAsset,
        `${clonedCoverImported44.id}/cover_t44.png`,
        'T44: JSON 碰撞导入必须将封面资产克隆到新 scope 目录',
      );
      assert.ok(fs.existsSync(path.join(t44AssetsDir, clonedCoverImported44.id, 'cover_t44.png')));
      console.log('✅ T44 (FIX-3 + FIX-4.4) 可空清空 / 主角同步 / promote-entity / 导入安全 / Linter 22 项 PASSED');
    }

    // ==================== T45: 7 槽位原生预设、L0 缓存红线、回归字段恢复与内置规则模板 ====================
    {
      const nativeDoc = buildDefaultNativePreset();
      assert.equal(nativeDoc.schemaVersion, 5, 'T45: 默认原生预设 schemaVersion 必须为 5');
      assert.ok(nativeDoc.modules.some((m) => m.slot === 'system_top' && m.enabled), 'T45: 默认预设必须包含启用的 system_top 模块');
      assert.ok(nativeDoc.modules.some((m) => m.slot === 'director' && m.enabled), 'T45: 默认预设必须包含启用的 director 专属模块');
      const craftIds = ['native_craft_scene_framing', 'native_craft_committed_action', 'native_craft_improv_gm'];
      assert.ok(craftIds.every((id) => nativeDoc.modules.some((m) => m.id === id && m.enabled && m.slot === 'before_history' && m.syncToDirector && !/\{\{(?:random|roll)/.test(m.content))), 'T45: 三条戏剧控场模块必须默认开启、同步导演且不含随机宏');
      const statusBarIds = ['native_status_top_scene', 'native_status_bottom_panel'];
      assert.ok(
        statusBarIds.every((id) =>
          nativeDoc.modules.some(
            (m) => m.id === id && m.slot === 'post_action' && m.enabled === false && m.group === '顶部 / 尾部状态栏',
          ),
        ),
        'T45: 默认预设必须包含默认关闭的顶/尾部状态栏示范模块',
      );

      const t45Dir = path.join(tmpDir, 't45_presets');
      fs.mkdirSync(t45Dir, { recursive: true });
      const pe45 = new PresetEngine(t45Dir);
      const compiledWriter = pe45.compileForAgent(nativeDoc, 'writer', { protagonist: '沈砚' });
      const writerEnabledTok =
        estimateTokens(compiledWriter.systemTopText) +
        estimateTokens(compiledWriter.beforeHistoryText) +
        estimateTokens(compiledWriter.afterHistoryText) +
        estimateTokens(compiledWriter.postActionText);
      assert.ok(writerEnabledTok >= 2000, `T45: 默认启用主笔提示词应达到完整标准 (>= 2000 tok)，当前仅 ${writerEnabledTok}`);
      const legacyPreset = pe45.save({ ...structuredClone(nativeDoc), id: 'preset_t45_legacy', modules: nativeDoc.modules.filter((m) => !craftIds.includes(m.id)).map((m) => m.id === 'native_pacing_slow' ? { ...m, enabled: true, content: '用户自定义慢写' } : m) });
      const synced = pe45.syncBuiltinModules(legacyPreset.id);
      assert.deepEqual(synced.addedModuleIds, craftIds, 'T45: 同步必须只补齐缺失的官方模块 ID');
      assert.equal(synced.preset.modules.find((m) => m.id === 'native_pacing_slow')?.content, '用户自定义慢写', 'T45: 同步不得覆盖用户编辑内容或开关');
      assert.deepEqual(pe45.syncBuiltinModules(legacyPreset.id).addedModuleIds, [], 'T45: 重复同步必须保持幂等');

      const kvPreset = pe45.save({
        ...structuredClone(nativeDoc),
        id: 'preset_t45_kv',
        name: 'L0/L2 宏边界测试',
      });
      const macroPreset = pe45.addModule(kvPreset.id, {
        id: 'mod_t45_l0_random',
        name: '冷区字面量宏校验',
        group: '测试',
        kind: 'toggle',
        enabled: true,
        slot: 'system_top',
        syncToDirector: true,
        order: 5,
        content: '冷区保留：{{random::甲::乙}} / {{roll:1d6}}',
      });
      const beforeRandomPreset = pe45.addModule(macroPreset.id, {
        id: 'mod_t45_before_random',
        name: '冷区前情前宏校验',
        group: '测试',
        kind: 'toggle',
        enabled: true,
        slot: 'before_history',
        order: 6,
        content: '冷区前保留：{{random::丙::丁}} / {{roll:1d8}}',
      });
      const afterHotMacroPreset = pe45.addModule(beforeRandomPreset.id, {
        id: 'mod_t45_l2_random',
        name: '热区随机宏校验',
        group: '测试',
        kind: 'toggle',
        enabled: true,
        slot: 'after_history',
        order: 999,
        content: '热区展开：{{random::甲::乙}} / {{roll:1d6}}',
      });
      const compiledMacro = pe45.compileForAgent(afterHotMacroPreset, 'writer', { protagonist: '沈砚' });
      assert.ok(
        compiledMacro.systemTopText.includes('{{random::甲::乙}}') && compiledMacro.systemTopText.includes('{{roll:1d6}}'),
        'T45: system_top (L0) 绝不能展开随机宏，必须原样保留以守护 KV Cache',
      );
      assert.ok(
        compiledMacro.beforeHistoryText.includes('{{random::丙::丁}}') && compiledMacro.beforeHistoryText.includes('{{roll:1d8}}'),
        'T45: before_history (L0) 绝不能展开随机宏，必须原样保留以守护 KV Cache',
      );
      assert.ok(
        !compiledMacro.afterHistoryText.includes('{{random::') && !compiledMacro.afterHistoryText.includes('{{roll:'),
        'T45: after_history (L2) 必须正常展开随机宏与掷骰宏',
      );
      const compiledDir = pe45.compileForAgent(afterHotMacroPreset, 'director', { protagonist: '沈砚' });
      assert.ok(
        compiledDir.systemTopText.includes('冷区保留') && compiledDir.slotTexts.director.length > 0,
        'T45: Pass 1 Director 必须接收同步的 system_top 与专属 director 槽位内容',
      );

      // assemblePass2WriterPrompt：<system_top_preset> 必须在 <writer_rules> 之后、<constant_lore> 之前，且已清理重复指导字段
      const noAntiMeta = makeGenericMeta(true);
      const init45 = makeGenericState('北境');
      const constEnt45 = makeStaticEntity({
        id: 'ent_t45_const',
        comment: '常驻世界法则',
        category: 'rule',
        card: '',
        content: '世界法则正文',
        activationPolicy: 'always',
        directoryVisibility: 'hidden',
      });
      const compiled45 = makeMinimalCompiled();
      const assembledNoAnti = assemblePass2WriterPrompt({
        meta: noAntiMeta,
        constantEntities: [constEnt45],
        demotedAlwaysEntities: [],
        allEntities: [constEnt45],
        preset: afterHotMacroPreset,
        presetEngine: pe45,
        state: init45,
        l2Volumes: [],
        windowTurns: [],
        gapBridgeTurns: [],
        compiled: compiled45,
        directorSheet: {
          generatedBy: 'turbo_deterministic',
          sceneSummary: 's',
          presentCharacters: ['沈砚'],
          beats: [{ act: 1, goal: 'g', tensionOrTwist: 't', characterAgendas: [] }],
          skillDecision: { allowed: false, skillId: null, cost: 0 },
          antiComplianceNotes: [],
          safetyNails: ['安全线'],
          handoffHook: 'h',
          targetMinChars: 1200,
        },
        actionIntent: { text: '试探提问' },
      });
      const l0Str45 = assembledNoAnti.systemBlocks[0]?.text || '';
      const idxRules = l0Str45.indexOf('<writer_rules>');
      const idxSysTop = l0Str45.indexOf('<system_top_preset>');
      const idxConstLore = l0Str45.indexOf('<constant_lore>');
      const idxSpecStyle = l0Str45.indexOf('<narrative_spec_and_style>');
      assert.ok(
        idxRules >= 0 && idxSysTop > idxRules && idxConstLore > idxSysTop && idxSpecStyle > idxConstLore,
        'T45: L0 极冷区标签顺序必须严格为 <writer_rules> -> <system_top_preset> -> <constant_lore> -> <narrative_spec_and_style>',
      );
      const lastUserMsg = String(assembledNoAnti.messages[assembledNoAnti.messages.length - 1]?.content || '');
      assert.equal(lastUserMsg.includes('- 反顺从独立意志提醒：'), false, 'T45: 已清理的重复指导字段不得再注入提醒行');
      const assembledWithAntiNotes = assemblePass2WriterPrompt({
        meta: noAntiMeta,
        constantEntities: [constEnt45],
        demotedAlwaysEntities: [],
        allEntities: [constEnt45],
        preset: afterHotMacroPreset,
        presetEngine: pe45,
        state: init45,
        l2Volumes: [],
        windowTurns: [],
        gapBridgeTurns: [],
        compiled: compiled45,
        directorSheet: {
          generatedBy: 'turbo_deterministic',
          sceneSummary: 's',
          presentCharacters: ['沈砚'],
          beats: [{ act: 1, goal: 'g', tensionOrTwist: 't', characterAgendas: [] }],
          skillDecision: { allowed: false, skillId: null, cost: 0 },
          antiComplianceNotes: ['配角按私心行事不迎合'],
          safetyNails: ['安全线'],
          handoffHook: 'h',
          targetMinChars: 1200,
        },
        actionIntent: { text: '试探提问' },
      });
      const lastUserMsgWithNotes = String(
        assembledWithAntiNotes.messages[assembledWithAntiNotes.messages.length - 1]?.content || '',
      );
      assert.ok(
        lastUserMsgWithNotes.includes('- 反顺从独立意志提醒：配角按私心行事不迎合'),
        'T45: directorSheet.antiComplianceNotes 必须持续注入 <director_beats> 动态提醒行',
      );
      assert.ok(l0Str45.includes('世界法则正文'), 'T45: 常驻世界法则必须通过 <constant_lore> 注入 L0 极冷前缀');
      assert.ok(lastUserMsg.includes('<director_beats'), 'T45: Pass 2 必须注入 <director_beats>');

      assert.ok(
        TEXT_RULE_COMPONENT_TEMPLATES.some((r) => r.id === 'global_prompt_hide_ornament' && r.scope === 'for_prompt'),
        'T45: TEXT_RULE_COMPONENT_TEMPLATES 必须包含 global_prompt_hide_ornament (for_prompt)',
      );

      // 恢复的 5 个可选字段全链路持久化与 null 清空验证（独立隔离目录）
      const t45WpDir = path.join(tmpDir, 't45_wps');
      const t45SaveDir = path.join(tmpDir, 't45_saves');
      const t45PresetDir = path.join(tmpDir, 't45_app_presets');
      const t45AssetsDir = path.join(tmpDir, 't45_assets');
      const t45TmpDir = path.join(tmpDir, 't45_tmp');
      for (const dir of [t45WpDir, t45SaveDir, t45PresetDir, t45AssetsDir, t45TmpDir]) {
        fs.mkdirSync(dir, { recursive: true });
      }
      const t45Meta = makeGenericMeta(true);
      t45Meta.id = 'wp_t45';
      const wp45Store = seedWorldPack(
        path.join(t45WpDir, `${t45Meta.id}.worldpack.sqlite`),
        t45Meta,
        makeGenericState('北境·雪原驿'),
        [],
        [],
        [{ scenarioId: 'scenario_default', id: 'op_45', title: '序幕', description: 'd', content: '开场。', initialLocation: '北境·雪原驿' }],
      );
      wp45Store.close();

      const t45AppCtx = createAppContext({
        savesDir: t45SaveDir,
        worldPacksDir: t45WpDir,
        presetsDir: t45PresetDir,
        assetsDir: t45AssetsDir,
        tmpDir: t45TmpDir,
        aftermathQueue: new AftermathQueueManager(),
        coordinator: new SaveMutationCoordinator(),
        skipProcessHooks: true,
      });

      new PresetEngine(t45PresetDir).save({
        ...structuredClone(nativeDoc),
        id: 'preset_t45_api_sync',
        modules: nativeDoc.modules.filter((m) => !craftIds.includes(m.id)),
      });
      const syncMissingRes = await t45AppCtx.app.request('/api/presets/preset_t45_missing/sync-builtin-modules', { method: 'POST' });
      assert.equal(syncMissingRes.status, 404, 'T45: 同步不存在的预设必须返回 HTTP 404');
      const syncApiRes = await t45AppCtx.app.request('/api/presets/preset_t45_api_sync/sync-builtin-modules', { method: 'POST' });
      assert.equal(syncApiRes.status, 200, 'T45: 同步官方模块 API 必须成功');
      assert.deepEqual(((await syncApiRes.json()) as { addedModuleIds: string[] }).addedModuleIds, craftIds, 'T45: 同步 API 必须返回新增模块 ID');

      const patchRestoredRes = await t45AppCtx.app.request(`/api/worldpacks/${t45Meta.id}/meta`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          narrativeGuidance: { oocPlaceholder: '独立意志测试' },
          calendarConfig: { protagonistAppearance: { minAge: 18, note: '外观定格十八岁' } },
        }),
      });
      assert.equal(patchRestoredRes.status, 200);
      const patched45 = (await patchRestoredRes.json()) as { meta: WorldPackMeta };
      assert.equal(patched45.meta.narrativeGuidance.oocPlaceholder, '独立意志测试');
      assert.deepEqual(patched45.meta.calendarConfig.protagonistAppearance, { minAge: 18, note: '外观定格十八岁' });

      const clearRestoredMetaRes = await t45AppCtx.app.request(`/api/worldpacks/${t45Meta.id}/meta`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          narrativeGuidance: { oocPlaceholder: null },
          calendarConfig: { protagonistAppearance: null },
        }),
      });
      assert.equal(clearRestoredMetaRes.status, 200);
      const cleared45 = (await clearRestoredMetaRes.json()) as { meta: WorldPackMeta };
      assert.equal(cleared45.meta.narrativeGuidance.oocPlaceholder, undefined);
      assert.equal(cleared45.meta.calendarConfig.protagonistAppearance, undefined);

      const entPhysRes = await t45AppCtx.app.request(`/api/worldpacks/${t45Meta.id}/entities`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          comment: 'L1-【角色】体征角色',
          category: 'character',
          entityScope: 'single',
          minPhase: 1,
          maxPhase: null,
          mvuNames: ['体征角色'],
          aliases: [],
          keywords: [],
          card: '简介',
          content: '正文详情',
          activationPolicy: 'semantic',
          directoryVisibility: 'auto',
          region: '北境',
          attachedLocations: [],
          priority: 50,
          physiologyAnchor: '黑发矮个',
        }),
      });
      assert.equal(entPhysRes.status, 201);
      const createdPhys = ((await entPhysRes.json()) as { entity: WorldPackEntity }).entity;
      assert.equal(createdPhys.physiologyAnchor, '黑发矮个');

      const clearPhysRes = await t45AppCtx.app.request(`/api/worldpacks/${t45Meta.id}/entities/${createdPhys.id}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ physiologyAnchor: null }),
      });
      assert.equal(clearPhysRes.status, 200);
      assert.equal(((await clearPhysRes.json()) as { entity: WorldPackEntity }).entity.physiologyAnchor, undefined);

      const opWeatherRes = await t45AppCtx.app.request(`/api/worldpacks/${t45Meta.id}/openings/op_45`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ scenarioId: 'scenario_default', title: '序幕', description: 'd', content: '开场。', initialWeather: '微雪转晴' }),
      });
      assert.equal(opWeatherRes.status, 200);
      assert.equal(((await opWeatherRes.json()) as { opening: WorldPackOpening }).opening.initialWeather, '微雪转晴');

      const clearOpWeatherRes = await t45AppCtx.app.request(`/api/worldpacks/${t45Meta.id}/openings/op_45`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ scenarioId: 'scenario_default', title: '序幕', description: 'd', content: '开场。', initialWeather: null }),
      });
      assert.equal(clearOpWeatherRes.status, 200);
      assert.equal(((await clearOpWeatherRes.json()) as { opening: WorldPackOpening }).opening.initialWeather, undefined);

      const previewRes45 = await t45AppCtx.app.request(`/api/presets/${DEFAULT_NATIVE_PRESET_ID}/preview?worldPackId=${t45Meta.id}`);
      assert.equal(previewRes45.status, 200);
      const preview45 = (await previewRes45.json()) as {
        slots: Record<string, string>;
        worldContextPreview?: { writerRulesText: string };
      };
      assert.ok(preview45.slots.system_top.length > 0 && preview45.slots.director.length > 0, 'T45: /preview slots 必须返回全 7 槽位');
      assert.ok((preview45.worldContextPreview?.writerRulesText || '').length > 0, 'T45: /preview 传 worldPackId 时应返回真实 <writer_rules>');

      console.log('✅ T45 (v0.10.1) 7槽位预设 / L0宏观缓存隔离 / 5项可选字段往返与清空 / 模板完备性 PASSED');
    }

    // ==================== T46–T49: 精确召回、统计图谱、强单路保底与逃生舱 ====================
    const recallEntity = (id: string, category: WorldPackEntity['category'], names: string[], aliases: string[]): WorldPackEntity => ({
      id, comment: names[0] || id, category, entityScope: 'single', minPhase: 1, maxPhase: null,
      mvuNames: names, aliases, keywords: [], card: '', content: '', activationPolicy: 'semantic', directoryVisibility: 'auto', priority: 50,
    });
    const recallEntities = [
      recallEntity('protagonist', 'character', ['主角甲'], ['甲大人', '甲']),
      recallEntity('supporting', 'character', ['配角乙'], ['阿乙', '青衣客', '共同称谓']),
      recallEntity('item', 'item', ['旧物'], ['共同称谓']),
    ];
    const recallMeta = { ...makeGenericMeta(false), protagonistName: '主角甲' };
    const recallState = makeGenericState('常驻地点');
    recallState.protagonist.name = '主角甲';
    const characterTemplate = Object.values(recallState.characters)[0];
    recallState.characters = { 配角乙: { ...characterTemplate }, 常客丙: { ...characterTemplate } };
    const recallWp = seedWorldPack(path.join(tmpDir, 'recall_wp.sqlite'), recallMeta, recallState, recallEntities, [], [
      { scenarioId: 'scenario_default', id: 'recall_op', title: '序幕', description: 'd', content: '序幕。', initialLocation: '常驻地点' },
    ]);
    openStores.push(recallWp);
    const recallStore = new SaveStore(path.join(tmpDir, 'recall.sqlite'));
    openStores.push(recallStore);
    const { rootTurn: recallRoot } = recallStore.initNewSave({
      id: 'recall', title: 'recall', worldPackId: recallMeta.id, presetId: DEFAULT_NATIVE_PRESET_ID,
      openingId: 'recall_op', openingProse: '序幕。', initialState: recallState,
    });
    const recallTurns: TurnRecord[] = [recallRoot];
    const recallMemories: FloorMemoryRecord[] = [];
    let recallParent = recallRoot.id;
    for (let index = 1; index <= 40; index += 1) {
      const temporal = [2, 6, 10].includes(index);
      const crossArc = [12, 20].includes(index);
      const target = index === 1;
      const cipher = index === 30;
      const cameo = index === 32;
      const prose = target ? '青衣客拿出赤铜令牌，完成了旧交接。'
        : cipher ? '例行记录里只写了紫晶密文。'
          : cameo ? '主角甲与常客丙处理日常，无名来客留在窗边。'
            : `主角甲与常客丙在常驻地点例行值守第${index}次。`;
      const turn = recallStore.appendTurn({
        parentId: recallParent, userInput: `行动${index}`, actionIntent: null, proseText: prose,
        directorSheet: null, activatedLoreIds: [], metrics: {},
      });
      recallParent = turn.id;
      recallTurns.push(turn);
      recallMemories.push(recallStore.upsertFloorMemory({
        turnId: turn.id, turnIndex: index, eraDate: '元年', elapsedDays: index, location: '常驻地点',
        summary: target ? '旧访客交接赤铜令牌。' : cipher ? '例行记录。' : temporal ? '约定推进阶段记录。' : `日常记录${index}。`,
        arcTag: temporal ? '时序弧' : crossArc ? (index === 12 ? '事件弧甲' : '事件弧乙') : undefined,
        presentEntities: target ? ['青衣客'] : crossArc ? ['稀客丁', '关联物戊'] : ['主角甲', '常客丙'],
        mentionedEntities: target ? ['配角乙'] : [], locations: target ? ['旧访地点'] : ['常驻地点'],
        keyActions: [], exactQuotes: [], commitments: temporal ? ['推进约定'] : [], infoTransfers: [],
        embedding: target || cipher ? new Float32Array([0, 1]) : new Float32Array([1, 0]),
      }));
    }
    const recallHead = recallTurns[40].id;
    const aliasGroups = buildAliasGroups(recallEntities, recallState);
    assert.equal(toFtsPhrase('甲'), null, 'T46: 单字别名必须跳过');
    assert.ok(!aliasGroups.termToGroup.get('配角乙')?.includes('旧物'), 'T46: 人物与非人物别名组禁止合并');
    assert.ok(!stripEntitySpans('主角甲与阿乙同行', aliasGroups.entitySurfaceSpans).includes('主角甲'), 'T46: 主角实体跨度必须剥离');
    const aliasHit = recallStore.searchLineageMemoriesBatch({
      targetTurnId: recallHead, excludeRecentTurnIds: new Set(), focusEntities: ['主角甲', '阿乙'], finalLimit: 12,
      queries: [{ queryText: '主角甲 阿乙 赤铜令牌', limit: 12 }], options: { aliasGroups, protagonistName: '主角甲' },
    }).find((item) => item.record.turnId === recallTurns[1].id);
    assert.ok(aliasHit?.conjunctiveRank !== undefined, 'T46: 别名与罕见信物必须经精确 AND 命中旧回');
    const orAliasHit = recallStore.searchLineageMemoriesBatch({
      targetTurnId: recallHead, excludeRecentTurnIds: new Set(), focusEntities: ['阿乙'], finalLimit: 12,
      queries: [{ queryText: '主角甲', limit: 12 }], options: { aliasGroups, protagonistName: '主角甲' },
    });
    assert.ok(orAliasHit.some((item) => item.record.turnId === recallTurns[1].id), 'T46: OR 通道必须自动扩充焦点人物别名');
    console.log('✅ T46 别名 AND→OR / 实体剥离 / 人物与非人物桶隔离 PASSED');

    const graphRows = recallStore.getArchivedMemoriesForProbe(recallHead, new Set())
      .map((memory) => ({ ...memory, arcTag: memory.arcTag || '' }));
    const graph = buildStatisticalPmiGraph(graphRows, { protagonistName: '主角甲' });
    assert.ok(graph, 'T47: 20+ 回合必须构建图谱');
    assert.ok(!graph.nodeToTurns.has('ent:主角甲') && !graph.nodeToTurns.has('ent:常客丙') && !graph.nodeToTurns.has('loc:常驻地点'), 'T47: 主角与高频 Hub 必须抑制');
    const ppr = runTwoStepHeteroPpr({
      graph, seedTurns: [{ turnId: recallTurns[2].id, score: 1 }, { turnId: recallTurns[3].id, score: 0.8 }],
      focusEntities: ['稀客丁'], topK: 24,
    });
    assert.ok(ppr.some((item) => [recallTurns[12].id, recallTurns[20].id].includes(item.turnId)), 'T47: 两步 PPR 必须跨事件弧发现稀有共现回');
    const graphSearch = recallStore.searchLineageMemoriesBatch({
      targetTurnId: recallHead, excludeRecentTurnIds: new Set(), focusEntities: ['稀客丁'], finalLimit: 20,
      queries: [{ queryText: '常客丙 常驻地点', limit: 20 }], options: { enableGraphPpr: true, protagonistName: '主角甲' },
    });
    assert.ok(graphSearch.some((item) => item.graphPprRank !== undefined), 'T47: PPR 候选必须进入召回池');
    for (const index of [12, 20]) {
      recallStore.patchFloorMemory(recallMemories[index - 1].id, { presentEntities: ['新稀客己', '关联物戊'] }, { markAsUser: false });
    }
    const refreshed = recallStore.searchLineageMemoriesBatch({
      targetTurnId: recallHead, excludeRecentTurnIds: new Set(), focusEntities: ['新稀客己'], finalLimit: 20,
      queries: [{ queryText: '常客丙 常驻地点', limit: 20 }], options: { enableGraphPpr: true, protagonistName: '主角甲' },
    });
    assert.ok(refreshed.some((item) => item.graphPprRank !== undefined), 'T47: contentRevision 变化后必须构建新图而非命中旧缓存');
    console.log('✅ T47 PMI 图谱 / Hub 抑制 / 跨弧 PPR / 缓存失效 PASSED');

    const evolution = recallMemories.filter((memory) => [2, 6, 10].includes(memory.turnIndex));
    const diversityItems: Array<{ summary: string; presentEntities: string[]; turnIndex: number; arcTag?: string; commitments?: string[] }> = [...evolution, ...Array.from({ length: 12 }, (_, index) => ({
      summary: '约定推进阶段记录。', presentEntities: ['主角甲', '常客丙'], turnIndex: 20 + index,
    }))];
    for (const mode of ['rerank_soft', 'fallback_filter'] as const) {
      const diversified = applySafeTailDiversity(diversityItems, (item) => ({
        summary: item.summary, presentEntities: item.presentEntities,
        arcTag: item.arcTag, commitments: item.commitments,
      }), { mode });
      assert.ok(diversified.slice(0, 3).every((item) => !item.demoted), `T48: ${mode} 不得降权时序演进回`);
    }
    const cipherHits = recallStore.searchLineageMemoriesBatch({
      targetTurnId: recallHead, excludeRecentTurnIds: new Set(), finalLimit: 8,
      queries: [{ queryText: '日常 紫晶密文', limit: 8 }],
    });
    const cipherHit = cipherHits.find((item) => item.record.turnId === recallTurns[30].id);
    assert.ok(cipherHit?.singleFloor === true, 'T48: 正文独有暗号必须凭 singleFloor 进入紧凑候选池');
    console.log('✅ T48 强单路保底 / 时序演进双模式不去重 PASSED');

    recallStore.deleteFloorMemory(recallMemories[34].id, 'suppress');
    const future = recallStore.appendTurn({
      parentId: recallParent, userInput: '未来', actionIntent: null, proseText: '未来回合。',
      directorSheet: null, activatedLoreIds: [], metrics: {},
    });
    const windowIds = new Set([recallTurns[39].id]);
    const isolated = recallStore.getArchivedMemoriesForProbe(recallHead, windowIds);
    assert.ok(!isolated.some((memory) => [future.id, recallTurns[39].id, recallTurns[35].id].includes(memory.turnId)), 'T49: 探测必须排除未来、滑窗与软删回');
    const isolatedProse = recallStore.getLineageProseForTurns(recallHead, [future.id, recallTurns[39].id, recallTurns[35].id, recallTurns[1].id], windowIds);
    assert.deepEqual([...isolatedProse.keys()], [recallTurns[1].id], 'T49: 正文探测必须执行同一血统隔离');
    const isolatedExec = executeEscapeHatchProbes({
      saveStore: recallStore, headTurnId: recallHead, l1WindowTurnIds: windowIds, aliasGroups,
      probes: [{ tool: 'inspect_turn_range', fromTurn: 1, toTurn: 41, limit: 8 }], sanitizeForPrompt: (text) => text,
    });
    assert.ok(!isolatedExec.candidates.some((memory) => [future.id, recallTurns[39].id, recallTurns[35].id].includes(memory.turnId)), 'T49: 执行器不得泄露隔离回合');

    const settingsExisted = fs.existsSync(ENGINE_SETTINGS_PATH);
    const previousSettings = settingsExisted ? fs.readFileSync(ENGINE_SETTINGS_PATH) : null;
    const previousFetch = globalThis.fetch;
    const previousRetrieval = { ...getEngineConfig().retrieval };
    let jevCalls = 0;
    let logicCalls = 0;
    let planMode: 'ok' | 'bad' | 'timeout' = 'ok';
    const appDirs = ['t49_wps', 't49_saves', 't49_presets', 't49_assets', 't49_tmp'].map((name) => path.join(tmpDir, name));
    for (const dir of appDirs) fs.mkdirSync(dir, { recursive: true });
    const recallApp = createAppContext({
      savesDir: appDirs[1], worldPacksDir: appDirs[0], presetsDir: appDirs[2], assetsDir: appDirs[3], tmpDir: appDirs[4],
      aftermathQueue: new AftermathQueueManager(), coordinator: new SaveMutationCoordinator(), skipProcessHooks: true,
    });
    const planParams = {
      userInput: '第5回的原话和暗号是什么？', focusEntities: ['配角乙'], aliasGroups, eraDate: '元年', location: '常驻地点',
      headTurnIndex: 40, l2Volumes: [], round1Top5Failed: [],
    };
    try {
      updateEngineSettings({
        retrieval: { enableGraphPpr: false, enableAgenticEscapeHatch: true, smallPoolDirectJevLimit: 36, memoryRerankMode: 'rrf_jev', queryRewriteMode: 'rule_0ms' },
        models: {
          fastRewrite: { apiKey: 'test-key', baseUrl: 'https://fast.invalid/v1/chat/completions', model: 'fast-model', protocol: 'openai_chat', disableThinking: true },
          jev: { apiKey: 'test-key', baseUrl: 'https://jev.invalid/v1/systemone', model: 'jev-test' },
          logic: { apiKey: 'test-key', baseUrl: 'https://logic.invalid/v1/messages', model: 'step-5' },
        },
      }, true);
      const gateBase = {
        enableAgenticEscapeHatch: true, eligibleMemoryCount: 40, smallPoolDirectJevLimit: 36, needsLongTermRecall: true,
        fastRewriteConfig: { apiKey: 'k', model: 'fast-model' }, jevFailed: false, baseSelectedCount: 1, maxJevScore: 0.8,
        mode: 'turn' as const, actionText: '日常闲聊',
      };
      assert.equal(shouldTriggerEscapeHatch(gateBase), false, 'T49: 闲聊不得触发逃生舱');
      assert.equal(shouldTriggerEscapeHatch({ ...gateBase, eligibleMemoryCount: 36, baseSelectedCount: 0, actionText: '第5回原话' }), false, 'T49: 小池不得触发逃生舱');
      assert.equal(shouldTriggerEscapeHatch({ ...gateBase, baseSelectedCount: 0, actionText: '第5回原话', fastRewriteConfig: { apiKey: '', model: 'fast-model' } }), false, 'T49: 缺少快模型 Key 不得触发逃生舱');
      const getSettings = await recallApp.app.request('/api/settings');
      const settingsBody = await getSettings.json() as { retrieval: { enableGraphPpr: boolean; enableAgenticEscapeHatch: boolean } };
      assert.equal(typeof settingsBody.retrieval.enableGraphPpr, 'boolean');
      assert.equal(typeof settingsBody.retrieval.enableAgenticEscapeHatch, 'boolean');
      assert.equal((await recallApp.app.request('/api/settings', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ retrieval: { enableGraphPpr: 'yes' } }) })).status, 400);
      assert.equal((await recallApp.app.request('/api/settings', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ retrieval: { enableAgenticEscapeHatch: 1 } }) })).status, 400);
      assert.equal((await recallApp.app.request('/api/settings', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: '{' })).status, 400);
      for (const badRetrieval of [
        { routerProvider: 'bad' },
        { memoryRerankMode: 'bad' },
        { queryRewriteMode: 'bad' },
        { proseDrillMode: 'bad' },
        { smallPoolDirectJevLimit: 7 },
      ]) {
        const badRetrievalRes = await recallApp.app.request('/api/settings', {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ retrieval: badRetrieval }),
        });
        assert.equal(badRetrievalRes.status, 400, `T49: 非法检索配置必须 400：${JSON.stringify(badRetrieval)}`);
        const badRetrievalBody = (await badRetrievalRes.json()) as { issues?: unknown[] };
        assert.ok(Array.isArray(badRetrievalBody.issues) && badRetrievalBody.issues.length > 0, 'T49: 非法检索配置 400 必须含 issues');
      }
      const badWriterModelRes = await recallApp.app.request('/api/settings', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ models: { writer: { unknownModelField: true } } }),
      });
      assert.equal(badWriterModelRes.status, 400, 'T49: 非法 models.writer 字段必须 400');

      const settingsBeforeDirtyProbe = fs.existsSync(ENGINE_SETTINGS_PATH)
        ? fs.readFileSync(ENGINE_SETTINGS_PATH, 'utf8')
        : null;
      try {
        const persistedBeforeDirty = settingsBeforeDirtyProbe
          ? (JSON.parse(settingsBeforeDirtyProbe) as Record<string, unknown>)
          : {};
        const rawRetrieval =
          typeof persistedBeforeDirty.retrieval === 'object' && persistedBeforeDirty.retrieval
            ? (persistedBeforeDirty.retrieval as Record<string, unknown>)
            : {};
        fs.writeFileSync(
          ENGINE_SETTINGS_PATH,
          JSON.stringify({
            ...persistedBeforeDirty,
            retrieval: {
              ...rawRetrieval,
              routerProvider: 'bad-provider',
              memoryRerankMode: 'bad-rerank',
              queryRewriteMode: 'bad-rewrite',
              proseDrillMode: 'bad-drill',
              smallPoolDirectJevLimit: 9999,
              fullProseTopK: -5,
              enableGraphPpr: 'yes',
            },
          }),
          'utf8',
        );
        invalidateEngineConfigCache();
        const normalized = getEngineConfig().retrieval;
        assert.ok(
          ['jev', 'llm_fast', 'local_graph_fts'].includes(normalized.routerProvider),
          'T49: 持久化非法 routerProvider 加载必须归一化回退',
        );
        assert.ok(
          ['tiered_auto', 'rrf_jev', 'direct_jev_small_pool', 'hybrid_rerank_jev'].includes(normalized.memoryRerankMode),
          'T49: 持久化非法 memoryRerankMode 加载必须归一化回退',
        );
        assert.ok(
          ['adaptive', 'off', 'rule_0ms', 'fast_llm'].includes(normalized.queryRewriteMode),
          'T49: 持久化非法 queryRewriteMode 加载必须归一化回退',
        );
        assert.ok(
          ['rich_900', 'compact_320'].includes(normalized.proseDrillMode),
          'T49: 持久化非法 proseDrillMode 加载必须归一化回退',
        );
        assert.ok(
          normalized.smallPoolDirectJevLimit >= 8 && normalized.smallPoolDirectJevLimit <= 60,
          'T49: 持久化越界 smallPoolDirectJevLimit 必须钳制到合法范围',
        );
        assert.ok(normalized.fullProseTopK >= 0 && normalized.fullProseTopK <= 12);
        assert.equal(typeof normalized.enableGraphPpr, 'boolean', 'T49: 持久化非法布尔必须回退为合法布尔');
      } finally {
        if (settingsBeforeDirtyProbe !== null) fs.writeFileSync(ENGINE_SETTINGS_PATH, settingsBeforeDirtyProbe, 'utf8');
        else fs.rmSync(ENGINE_SETTINGS_PATH, { force: true });
        invalidateEngineConfigCache();
      }
      for (const preset of [
        { enableGraphPpr: true, enableAgenticEscapeHatch: true },
        { enableGraphPpr: true, enableAgenticEscapeHatch: false },
        { enableGraphPpr: true, enableAgenticEscapeHatch: true },
      ]) {
        const response = await recallApp.app.request('/api/settings', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ retrieval: preset }) });
        assert.equal(response.status, 200, 'T49: 三档布尔开关必须可通过 API 持久化');
      }
      updateRetrievalConfig({ enableGraphPpr: false, enableAgenticEscapeHatch: true, smallPoolDirectJevLimit: 36, memoryRerankMode: 'rrf_jev', queryRewriteMode: 'rule_0ms' }, false);
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes('logic.invalid')) logicCalls += 1;
        if (url.includes('/embeddings')) return new Response(JSON.stringify({ data: [] }), { status: 200 });
        const body = JSON.parse(String(init?.body || '{}')) as {
          max_tokens?: number; messages?: unknown[]; questions?: Record<string, unknown>;
        };
        if (body.max_tokens === 420) {
          if (planMode === 'bad') return new Response(JSON.stringify({ choices: [{ message: { content: 'not-json' } }] }), { status: 200 });
          if (planMode === 'timeout') return new Promise((_resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('timeout')), 150);
            init?.signal?.addEventListener('abort', () => {
              clearTimeout(timer);
              reject(new Error('timeout'));
            }, { once: true });
          });
          return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ probes: [
            { tool: 'grep_prose', groups: [['无名来客']], sortBy: 'cameo', limit: 8 },
            { tool: 'list_character_timeline', character: '配角乙', limit: 8 },
            { tool: 'inspect_turn_range', fromTurn: 1, toTurn: 1, limit: 8 },
          ] }) } }] }), { status: 200 });
        }
        if (body.questions) {
          jevCalls += 1;
          const answers = Object.fromEntries(Object.keys(body.questions).map((key) => [key, { noul: jevCalls === 1 ? 0 : 0.9 }]));
          return new Response(JSON.stringify({ answers }), { status: 200 });
        }
        return new Response(JSON.stringify({}), { status: 200 });
      }) as typeof fetch;
      for (const mode of ['turn', 'copilot'] as const) {
        jevCalls = 0;
        const trace = new TurnTrace(() => undefined);
        const compiled = await runPass0Compiler({
          worldPack: recallWp, meta: recallMeta, saveStore: recallStore, state: recallState, lineageTurns: recallTurns,
          actionIntent: { text: '第5回的原话和暗号是什么？' }, l1WindowTurnIds: windowIds, mode, trace,
          queryRewriteModeOverride: 'rule_0ms', memoryRerankModeOverride: 'rrf_jev', routerProviderOverride: 'local_graph_fts',
        });
        assert.ok(trace.list().some((step) => step.id === 'p0.escape_hatch'), `T49: ${mode} 必须进入同一逃生舱链路`);
        assert.ok(compiled.memoryDiagnostics.some((diagnostic) => diagnostic.escapeHatchHit), `T49: ${mode} 必须恢复深埋目标回`);
      }
      const diversityExec = executeEscapeHatchProbes({
        saveStore: recallStore, headTurnId: recallHead, l1WindowTurnIds: windowIds, aliasGroups,
        probes: [{ tool: 'grep_prose', groups: [['日常']], sortBy: 'diversity', limit: 8 }], sanitizeForPrompt: (text) => text,
      });
      assert.ok(diversityExec.candidates.length > 0, 'T49: grep_prose diversity 必须可用');
      updateEngineSettings({ models: { fastRewrite: { apiKey: 'test-key', model: 'step-5', disableThinking: false } } }, true);
      assert.equal((await planEscapeHatchProbes(planParams)).degraded, true, 'T49: 思考模型不得用于逃生舱');
      updateEngineSettings({ models: { fastRewrite: { model: 'fast-model', disableThinking: true } } }, true);
      planMode = 'bad';
      assert.equal((await planEscapeHatchProbes(planParams)).degraded, true, 'T49: 非法 JSON 必须静默降级');
      planMode = 'timeout';
      assert.equal((await planEscapeHatchProbes({ ...planParams, signal: AbortSignal.timeout(5) })).degraded, true, 'T49: 超时必须静默降级');
      assert.equal(logicCalls, 0, 'T49: 逃生舱任何降级都不得调用 logic');
      console.log('✅ T49 逃生舱门控 / 血统隔离 / Copilot 同源 / 零 logic 回退 / 设置 API PASSED');
    } finally {
      globalThis.fetch = previousFetch;
      if (previousSettings) fs.writeFileSync(ENGINE_SETTINGS_PATH, previousSettings);
      else fs.rmSync(ENGINE_SETTINGS_PATH, { force: true });
      invalidateEngineConfigCache();
      updateRetrievalConfig(previousRetrieval, false);
    }

    // ==================== T50: 数值单轮限幅、双豁免与官方模块补齐 ====================
    {
      const craftIds = ['native_craft_scene_framing', 'native_craft_committed_action', 'native_craft_improv_gm'];
      const syncEngine = new PresetEngine(path.join(tmpDir, 't50_presets'));
      const native = buildDefaultNativePreset();
      const legacy = syncEngine.save({
        ...structuredClone(native),
        id: 't50_legacy',
        modules: native.modules.filter((item) => !craftIds.includes(item.id)).map((item) => item.id === 'native_pacing_slow'
          ? { ...item, enabled: true, content: '用户自定义慢写内容' }
          : item),
      });
      const synced = syncEngine.syncBuiltinModules(legacy.id);
      assert.deepEqual(synced.addedModuleIds, craftIds, 'T50: 旧预设必须只补齐三条缺失官方模块');
      assert.equal(synced.preset.modules.find((item) => item.id === 'native_pacing_slow')?.content, '用户自定义慢写内容', 'T50: 同步不得覆盖用户编辑内容');
      assert.equal(synced.preset.modules.find((item) => item.id === 'native_pacing_slow')?.enabled, true, 'T50: 同步不得覆盖用户开关');
      assert.deepEqual(syncEngine.syncBuiltinModules(legacy.id).addedModuleIds, [], 'T50: 二次同步必须幂等');

      const meterMeta = makeMinimalKernelMeta();
      meterMeta.capabilities = { entityMetrics: { protagonist: true } };
      meterMeta.meters = [{ key: 'drive', label: '动力', min: 0, max: 100, defaultValue: 50, maxIncreasePerTurn: 6, maxDecreasePerTurn: 4 }];
      const meterState = makeMinimalKernelState();
      meterState.protagonist.meters = { drive: 50 };
      const meterEvents = [
        makeStoredEvent('t50_m1', 't1', 'chronicler', { type: 'METER_CHANGED', meterKey: 'drive', delta: 5 }),
        makeStoredEvent('t50_m2', 't1', 'chronicler', { type: 'METER_CHANGED', meterKey: 'drive', setValue: 60 }),
        makeStoredEvent('t50_m3', 't1', 'chronicler', { type: 'METER_CHANGED', meterKey: 'drive', delta: 9 }),
        makeStoredEvent('t50_m4', 't2', 'chronicler', { type: 'METER_CHANGED', meterKey: 'drive', delta: -5 }),
        makeStoredEvent('t50_m5', 't2', 'chronicler', { type: 'METER_CHANGED', meterKey: 'drive', setValue: 40 }),
        makeStoredEvent('t50_m6', 't2', 'user_edit', { type: 'METER_CHANGED', meterKey: 'drive', delta: 20 }),
        makeStoredEvent('t50_m7', 't2', 'system_rule', { type: 'METER_CHANGED', meterKey: 'drive', delta: -25, skillId: 'skill_drain' }),
        makeStoredEvent('t50_m8', 't3', 'chronicler', { type: 'METER_CHANGED', meterKey: 'drive', delta: -50 }),
      ];
      const limited = projectWorldState(meterState, meterEvents, meterMeta);
      assert.equal(limited.protagonist.meters.drive, 43, 'T50: 同回合 delta/setValue 必须累计限幅，user_edit 与 skillId 必须豁免');
      const clearedPatch = WorldPackMetaPatchSchema.parse({ meters: [{ key: 'drive', label: '动力', maxIncreasePerTurn: null, maxDecreasePerTurn: '' }] });
      const clearedMeta = mergeWorldPackMetaPatch(meterMeta, clearedPatch as unknown as Partial<WorldPackMeta>);
      assert.equal(clearedMeta.meters[0].maxIncreasePerTurn, undefined, 'T50: null 必须删除增幅上限');
      assert.equal(clearedMeta.meters[0].maxDecreasePerTurn, undefined, 'T50: 空串必须删除降幅上限');
      assert.equal(projectWorldState(meterState, meterEvents, clearedMeta).protagonist.meters.drive, 0, 'T50: 清空限幅后不得继续钳制');
      for (const invalid of [-1, Number.POSITIVE_INFINITY]) {
        const report = lintWorldPack({
          meta: { ...meterMeta, meters: [{ key: 'bad', label: '非法指标', maxIncreasePerTurn: invalid }] },
          scenarios: [{ id: 'scenario_default', title: '默认场景', description: '', initialState: meterState }], entities: [], relations: [], openings: [],
        });
        assert.ok(report.errors.some((issue) => issue.code === 'INVALID_METER_TURN_LIMIT'), 'T50: 非法单轮限幅必须被 Linter 捕获');
      }
      console.log('✅ T50 数值单轮限幅 / 双豁免 / 可空清空 / 官方模块同步 PASSED');
    }

    // ==================== T51: 认知误解、物理痕迹与在场焦点 ====================
    {
      const meta51 = makeGenericMeta();
      const state51 = makeGenericState();
      const aliasEntity = makeStaticEntity({ id: 'ent_t51_lu', comment: '陆青', category: 'character', mvuNames: ['陆青'], aliases: ['阿青'], keywords: ['陆青'] });
      const cleaned = sanitizeRawDomainEvent({
        type: 'FACT_LEARNED', factId: 'fact_t51', summary: '旧物藏着暗号', visibility: 'local', knownBy: ['沈砚'],
        visibleClue: '痕'.repeat(130),
        misconceptions: [
          { holder: '阿青', belief: '信'.repeat(170), source: 'rumor' },
          { holder: '', belief: '无主误解' },
          { holder: '白羽', belief: '错误来源', source: 'invalid' },
        ],
      });
      assert.ok(cleaned, 'T51: 单条非法误解不得吞掉整条事实');
      const parsedCleaned = DomainEventSchema.parse(cleaned);
      assert.equal(parsedCleaned.type === 'FACT_LEARNED' && parsedCleaned.visibleClue?.length, 120, 'T51: visibleClue 必须截断到 120 字');
      assert.equal(parsedCleaned.type === 'FACT_LEARNED' && parsedCleaned.misconceptions?.length, 1, 'T51: 非法误解必须逐条剔除');
      assert.equal(parsedCleaned.type === 'FACT_LEARNED' && parsedCleaned.misconceptions?.[0]?.belief.length, 160, 'T51: belief 必须截断到 160 字');
      const canonicalizer = new EntityCanonicalizer({ entities: [aliasEntity], state: state51 });
      const canonicalEvent = canonicalizer.canonicalizeEvent(parsedCleaned);
      assert.equal(canonicalEvent.type === 'FACT_LEARNED' ? canonicalEvent.misconceptions?.[0]?.holder : undefined, '陆青', 'T51: 误解 holder 必须归一化规范名');

      const newFact = makeStoredEvent('t51_f1', 't1', 'chronicler', {
        type: 'FACT_LEARNED', factId: 'fact_t51', summary: '旧物藏着暗号', visibility: 'local', knownBy: ['沈砚'],
        misconceptions: [{ holder: '陆青', belief: '这是封邀请函' }],
      });
      const withMisconception = projectWorldState(state51, [newFact], { meta: meta51, allEntities: [aliasEntity] });
      assert.equal(withMisconception.epistemicFacts[0].misconceptions?.[0]?.holder, '陆青', 'T51: 新建事实必须保留有效误解');
      const knowerUpdate = makeStoredEvent('t51_f2', 't2', 'chronicler', {
        type: 'FACT_LEARNED', factId: 'fact_t51', summary: '旧物藏着暗号', visibility: 'local', knownBy: ['沈砚', '陆青'],
        misconceptions: [{ holder: '陆青', belief: '这是封邀请函' }],
      });
      const afterKnower = projectWorldState(withMisconception, [knowerUpdate], { meta: meta51, allEntities: [aliasEntity] });
      assert.equal(afterKnower.epistemicFacts[0].misconceptions, undefined, 'T51: holder 进入 knownBy 后必须剔除过时误解');
      const publicUpdate = makeStoredEvent('t51_f3', 't3', 'chronicler', {
        type: 'FACT_LEARNED', factId: 'fact_t51', summary: '旧物藏着暗号', visibility: 'public', knownBy: ['沈砚'],
        misconceptions: [{ holder: '陆青', belief: '这是封邀请函' }],
      });
      assert.equal(projectWorldState(withMisconception, [publicUpdate], { meta: meta51, allEntities: [aliasEntity] }).epistemicFacts[0].misconceptions, undefined, 'T51: 非人工升格 public 必须清空误解');
      const manualPublic = makeStoredEvent('t51_f4', 't3', 'user_edit', {
        type: 'FACT_LEARNED', factId: 'fact_t51', summary: '旧物藏着暗号', visibility: 'public', knownBy: ['沈砚'],
        misconceptions: [{ holder: '陆青', belief: '这是封邀请函' }],
      });
      assert.equal(projectWorldState(withMisconception, [manualPublic], { meta: meta51, allEntities: [aliasEntity] }).epistemicFacts[0].misconceptions?.length, 1, 'T51: user_edit 显式 public 误解必须保留');

      const matrixState = structuredClone(state51);
      matrixState.epistemicFacts = Array.from({ length: 7 }, (_, index) => ({
        factId: `fact_focus_${index}`, summary: `焦点事实${index}`, visibility: 'private', knownBy: ['沈砚'], turnId: 't1',
        misconceptions: [{ holder: '陆青', belief: `误解${index}` }],
      }));
      const matrix = buildEpistemicMatrix(matrixState, ['沈砚', '陆青', '白羽']);
      const focusBlock = matrix.split('0. 本场核心信息差焦点')[1]?.split('\n1.')[0] || '';
      const focusLines = focusBlock.split('\n').filter((line) => line.startsWith('   - '));
      assert.ok(focusLines.length > 0 && focusLines.length <= 5, 'T51: 在场焦点必须置顶且最多 5 条');
      assert.ok(matrix.includes('陆青误以为“误解0”') || matrix.includes('误解0'), 'T51: 焦点必须呈现有效误解');
      const compiled51 = { ...makeMinimalCompiled(), epistemicMatrixText: matrix, presentCharacterHints: ['沈砚', '陆青', '白羽'] };
      const p2 = assemblePass2WriterPrompt({ meta: meta51, constantEntities: [], preset, presetEngine, state: matrixState, l2Volumes: [], windowTurns: [], compiled: compiled51, directorSheet: makeTestDirectorSheet(), actionIntent: { text: '观察旧物' } });
      const copilot = assembleCopilotPrompt({ meta: meta51, constantEntities: [], preset, state: matrixState, l2Volumes: [], windowTurns: [], compiled: compiled51, history: [], question: '旧物是什么' });
      const p2Text = String(p2.messages[p2.messages.length - 1].content);
      const copilotText = String(copilot.messages[copilot.messages.length - 1].content);
      const p2Firewall = p2Text.match(/<epistemic_firewall>([\s\S]*?)<\/epistemic_firewall>/)?.[1];
      const copilotFirewall = copilotText.match(/<epistemic_firewall>([\s\S]*?)<\/epistemic_firewall>/)?.[1];
      assert.equal(p2Firewall, copilotFirewall, 'T51: Pass 2 与 Copilot 必须同源渲染信息差防火墙');
      assert.ok(p2Firewall?.includes('本场核心信息差焦点'), 'T51: Pass 2 必须包含置顶焦点');
      console.log('✅ T51 认知误解清洗 / 规范名 / 知情清理 / 同源在场焦点 PASSED');
    }

    // ==================== T52: memory_l1 惰性时间演化与 hint 边界 ====================
    {
      const meta52 = makeGenericMeta();
      const state52 = makeGenericState();
      state52.characters.从未登场 = { ...state52.characters.白羽, role: '首次登场角色', location: '北境·雪原驿' };
      const buildCatchupStore = (name: string, specs: Array<{ days: number; region?: string; present: string[] }>) => {
        const store = new SaveStore(path.join(tmpDir, `${name}.sqlite`));
        openStores.push(store);
        const { rootTurn } = store.initNewSave({ id: name, title: name, worldPackId: meta52.id, presetId: preset.id, openingId: 'op_1', openingProse: '序幕', initialState: state52 });
        const turns: TurnRecord[] = [rootTurn];
        let parent = rootTurn.id;
        for (const [index, spec] of specs.entries()) {
          const turn = store.appendTurn({ parentId: parent, userInput: `行动${index + 1}`, actionIntent: null, proseText: '推进', directorSheet: null, activatedLoreIds: [], metrics: {} });
          parent = turn.id;
          turns.push(turn);
          store.upsertFloorMemory({
            turnId: turn.id, turnIndex: index + 1, eraDate: '元年', elapsedDays: spec.days, location: spec.region || '北境·雪原驿',
            region: spec.region, summary: '时间演化记录', presentEntities: spec.present, mentionedEntities: [], locations: [],
            keyActions: [], exactQuotes: [], commitments: [], infoTransfers: [],
          });
        }
        return { store, turns, head: parent };
      };
      const near = buildCatchupStore('t52_near', [
        { days: 1, region: '北境', present: ['沈砚', '陆青'] },
        { days: 2, region: '北境', present: ['沈砚', '陆青'] },
        { days: 3, region: '北境', present: ['沈砚', '陆青'] },
      ]);
      const nearState = { ...structuredClone(state52), world: { ...state52.world, elapsedDays: 3, region: '北境' } };
      const nearSnapshots = near.store.getTurnL1SnapshotsForCatchup(near.head);
      const nearText = buildTimeLapseCatchupText({ state: nearState, initialWorld: state52.world, currentRegion: '北境', currentTurnIndex: 4, presentHints: ['陆青', '从未登场'], mentionedContextNames: [], l1Snapshots: nearSnapshots });
      assert.equal(nearText, '', 'T52: 近两回同伴与从未出场角色不得误触发');

      const absence = buildCatchupStore('t52_absence', Array.from({ length: 16 }, (_, index) => ({ days: index + 1, region: '北境', present: index === 0 ? ['沈砚', '陆青'] : ['沈砚'] })));
      const absenceState = { ...structuredClone(state52), world: { ...state52.world, elapsedDays: 16, region: '北境' } };
      const absenceText = buildTimeLapseCatchupText({ state: absenceState, initialWorld: state52.world, currentRegion: '北境', currentTurnIndex: 17, presentHints: ['陆青', '从未登场'], mentionedContextNames: [], l1Snapshots: absence.store.getTurnL1SnapshotsForCatchup(absence.head) });
      assert.ok(absenceText.includes('陆青') && !absenceText.includes('从未登场'), 'T52: 真实久别角色必须触发，从未出场角色必须跳过');
      assert.ok(absenceText.length <= 600, 'T52: 时间演化提醒不得超过 600 字');

      const jump = buildCatchupStore('t52_jump', [
        { days: 1, region: '北境', present: ['沈砚'] },
        { days: 7, region: '王都', present: ['沈砚'] },
      ]);
      const jumpState = { ...structuredClone(state52), world: { ...state52.world, elapsedDays: 7, region: '王都' } };
      const jumpText = buildTimeLapseCatchupText({ state: jumpState, initialWorld: state52.world, currentRegion: '王都', currentTurnIndex: 3, presentHints: [], mentionedContextNames: [], l1Snapshots: jump.store.getTurnL1SnapshotsForCatchup(jump.head) });
      assert.ok(jumpText.includes('6 日') && jumpText.includes('切换至「王都」'), 'T52: 跨日与大区切换必须真实触发');

      const future = absence.store.appendTurn({ parentId: absence.head, userInput: '未来', actionIntent: null, proseText: '未来', directorSheet: null, activatedLoreIds: [], metrics: {} });
      absence.store.upsertFloorMemory({ turnId: future.id, turnIndex: 17, eraDate: '元年', elapsedDays: 99, location: '未来', summary: '未来', presentEntities: ['陆青'], mentionedEntities: [], locations: [], keyActions: [], exactQuotes: [], commitments: [], infoTransfers: [] });
      absence.store.deleteFloorMemory(absence.store.getFloorMemoryByTurnId(absence.turns[2].id)!.id, 'suppress');
      const isolatedSnapshots = absence.store.getTurnL1SnapshotsForCatchup(absence.head);
      assert.ok(!isolatedSnapshots.snapshots.some((snapshot) => snapshot.turnId === future.id || snapshot.turnId === absence.turns[2].id), 'T52: 快照查询必须锁死父血统并排除软删/未来分支');

      const compiled52 = { ...makeMinimalCompiled(), timeLapseCatchupText: '' };
      const p2Empty = assemblePass2WriterPrompt({ meta: meta52, constantEntities: [], preset, presetEngine, state: state52, l2Volumes: [], windowTurns: [], compiled: compiled52, directorSheet: makeTestDirectorSheet(), actionIntent: { text: '继续' } });
      const copilotEmpty = assembleCopilotPrompt({ meta: meta52, constantEntities: [], preset, state: state52, l2Volumes: [], windowTurns: [], compiled: compiled52, history: [], question: '继续' });
      assert.equal(flattenPromptText([p2Empty, copilotEmpty]).includes('<time_lapse_catchup>'), false, 'T52: 无命中时 Pass 2 与 Copilot 均不得渲染时间演化标签');
      const hintStub = (async () => ({
        data: { floorMemory: { summary: '记录 hint 边界。' }, events: [], nextOptions: [{ dimension: '观察', label: '查看', actionText: '查看线索', hint: '甲乙丙丁戊己庚辛壬癸'.repeat(4) }] },
        rawText: '{}', usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheCreateTokens: 0 }, latencyMs: 1,
      })) as never;
      const hintResult = await runChroniclerAndOptions({ meta: meta52, preset, presetEngine, state: state52, actionIntent: { text: '查看' }, directorSheet: makeTestDirectorSheet(), proseText: '查看线索。', presentHints: ['沈砚'], recentArcTags: [], deps: { callAnthropicJson: hintStub } });
      assert.equal(hintResult.options[0]?.hint?.length, 30, 'T52: nextOptions hint 必须安全截断到 30 字并可挂载');
      console.log('✅ T52 惰性时间演化 / 血统隔离 / 0 字节渲染 / hint 边界 PASSED');
    }

    // ==================== T53: 独立常驻纸条、透视镜诊断、spoiler 与删档清理 ====================
    {
      const meta53 = makeGenericMeta();
      const state53 = makeGenericState();
      const longSingle = '甲'.repeat(900);
      const longPinned = '乙'.repeat(900);
      const normalized = validateAndNormalizeActionIntent({ text: '行动', directorNote: longSingle, pinnedDirectorNote: longPinned }, meta53);
      assert.equal(normalized.ok, true, 'T53: 独立导演纸条必须通过校验');
      if (normalized.ok) {
        assert.equal(normalized.intent.directorNote?.length, 800, 'T53: 单轮纸条必须独立截断到 800 字');
        assert.equal(normalized.intent.pinnedDirectorNote?.length, 800, 'T53: 常驻纸条必须独立截断到 800 字');
        assert.notEqual(normalized.intent.directorNote, normalized.intent.pinnedDirectorNote, 'T53: 两条纸条不得互相覆盖或截断');
      }
      const manualSpark: StorySpark = { id: 'spark_t53', source: 'manual_ai', title: '测试火花', setup: '让旧线索产生新阻力', occupyTurns: 2 };
      const inherited = sanitizeInheritedActionIntent({
        intent: { text: '行动', pinnedDirectorNote: longPinned, directorIntensity: 'dramatic', suppressSpark: true, manualSpark, endActiveSpark: true },
        wpMeta: meta53,
        charCanonicalizer: new EntityCanonicalizer({ state: state53 }),
        weCanonicalizer: new WorldEntityCanonicalizer({ state: state53 }),
      });
      assert.equal(inherited.pinnedDirectorNote?.length, 800, 'T53: regenerate 必须继承并清洗常驻纸条');
      assert.equal(inherited.directorIntensity, 'dramatic', 'T53: regenerate 必须继承强度');
      assert.equal(inherited.suppressSpark, true, 'T53: regenerate 必须继承暂缓');
      assert.deepEqual(inherited.manualSpark, manualSpark, 'T53: regenerate 必须继承手动火花');
      assert.equal(inherited.endActiveSpark, true, 'T53: regenerate 必须继承提前结束');
      const spoilerIntent = validateAndNormalizeActionIntent({ text: '行动', extensionBadges: [{ extensionId: 'ext_t53', text: '盲盒', spoiler: true }] }, meta53);
      assert.equal(spoilerIntent.ok && spoilerIntent.intent.extensionBadges?.[0]?.spoiler, true, 'T53: spoiler 必须完整通过 ActionIntent 校验与截断链路');

      const rollbackStore = new SaveStore(path.join(tmpDir, 't53_rollback.sqlite'));
      openStores.push(rollbackStore);
      const { rootTurn: rollbackRoot } = rollbackStore.initNewSave({ id: 't53_rollback', title: 'rollback', worldPackId: meta53.id, presetId: preset.id, openingId: 'op_1', openingProse: '序幕', initialState: state53 });
      const rollbackTurn = rollbackStore.appendTurn({ parentId: rollbackRoot.id, userInput: '回滚行动', actionIntent: { text: '回滚行动', directorNote: '单轮纸条', pinnedDirectorNote: '常驻纸条' }, proseText: '正文', directorSheet: null, activatedLoreIds: [], metrics: {} });
      const rollback = rollbackStore.deleteTurnAndDescendants({ turnId: rollbackTurn.id });
      assert.deepEqual(rollback.restoredDraft, { text: '回滚行动', directorNote: '单轮纸条' }, 'T53: 回滚只能还原单轮 directorNote');
      assert.equal('pinnedDirectorNote' in rollback.restoredDraft, false, 'T53: 常驻纸条不得混入一次性草稿');

      const entities53 = [
        makeStaticEntity({ id: 'ent_t53_hidden_active', comment: '隐藏客人', category: 'character', mvuNames: ['隐藏客人'], keywords: ['暗号词'], directoryVisibility: 'hidden' }),
        makeStaticEntity({ id: 'ent_t53_always', comment: '常驻法则', category: 'rule', activationPolicy: 'always' }),
        makeStaticEntity({ id: 'ent_t53_gate', comment: '阶段门控词条', category: 'item', minPhase: 2 }),
        makeStaticEntity({ id: 'ent_t53_auto', comment: '未命中自动词条', category: 'item', activationPolicy: 'auto' }),
        makeStaticEntity({ id: 'ent_t53_hidden_idle', comment: '隐藏未激活词条', category: 'item', directoryVisibility: 'hidden' }),
      ];
      const wp53 = seedWorldPack(path.join(tmpDir, 't53_wp.sqlite'), meta53, state53, entities53, [], [{ scenarioId: 'scenario_default', id: 'op_1', title: '序幕', description: 'd', content: '序幕', initialLocation: '北境·雪原驿' }]);
      openStores.push(wp53);
      const store53 = new SaveStore(path.join(tmpDir, 't53_compile.sqlite'));
      openStores.push(store53);
      const { rootTurn: root53 } = store53.initNewSave({ id: 't53_compile', title: 'compile', worldPackId: meta53.id, presetId: preset.id, openingId: 'op_1', openingProse: '序幕', initialState: state53 });
      const compiled53 = await runPass0Compiler({ worldPack: wp53, meta: meta53, saveStore: store53, state: state53, lineageTurns: [root53], actionIntent: { text: '调查暗号词' }, l1WindowTurnIds: new Set([root53.id]), routerProviderOverride: 'local_graph_fts', queryRewriteModeOverride: 'off' });
      assert.ok(compiled53.activatedEntityIds.includes('ent_t53_hidden_active'), 'T53: hidden 词条必须能经语义通道激活');
      assert.ok(!compiled53.excludedEntityDiagnostics?.some((item) => item.id === 'ent_t53_hidden_active'), 'T53: 已激活 hidden 词条不得误报排除');
      assert.ok(!compiled53.excludedEntityDiagnostics?.some((item) => item.id === 'ent_t53_always'), 'T53: 已激活 always 常驻词条不得误报排除');
      assert.equal(compiled53.excludedEntityDiagnostics?.find((item) => item.id === 'ent_t53_gate')?.channel, 'gate_blocked', 'T53: 阶段门控必须归入 gate_blocked');
      assert.equal(compiled53.excludedEntityDiagnostics?.find((item) => item.id === 'ent_t53_auto')?.channel, 'auto_unmatched', 'T53: 自动未命中必须归入 auto_unmatched');
      assert.equal(compiled53.excludedEntityDiagnostics?.find((item) => item.id === 'ent_t53_hidden_idle')?.channel, 'directory_hidden', 'T53: 隐藏未激活必须归入 directory_hidden');
      const prompt53 = assemblePass2WriterPrompt({ meta: meta53, constantEntities: [], preset, presetEngine, state: state53, l2Volumes: [], windowTurns: [root53], compiled: compiled53, directorSheet: makeTestDirectorSheet(), actionIntent: { text: '调查暗号词' } });
      assert.equal(flattenPromptText([prompt53]).includes('excludedEntityDiagnostics'), false, 'T53: 排除诊断不得进入 Pass 2 上下文');

      const lifecycleDir = path.join(tmpDir, 't53_delete');
      fs.mkdirSync(lifecycleDir, { recursive: true });
      const uiDoc = createDefaultUiState();
      uiDoc.saveDirectorPrefs = { save_t53: { pinnedNote: '待清理' }, save_keep: { pinnedNote: '保留' } };
      let cleanedDoc = uiDoc;
      let deletedId = '';
      const lifecycle = new SaveLifecycleService({
        openSave: () => { throw new Error('unused'); },
        closeAndEvictSave: () => undefined,
        getSavesDir: () => lifecycleDir,
        unlinkWithRetry: async () => undefined,
        coordinator: new SaveMutationCoordinator(),
        aftermathQueue: new AftermathQueueManager(),
        onSaveDeleted: (saveId) => {
          deletedId = saveId;
          cleanedDoc = mergeUiStatePatch(cleanedDoc, { saveDirectorPrefs: { [saveId]: null } });
        },
      });
      await lifecycle.deleteSaveCompletely('save_t53');
      assert.equal(deletedId, 'save_t53', 'T53: deleteSaveCompletely 必须触发 onSaveDeleted');
      assert.equal(cleanedDoc.saveDirectorPrefs?.save_t53, undefined, 'T53: 删档必须清理对应导演偏好');
      assert.equal(cleanedDoc.saveDirectorPrefs?.save_keep?.pinnedNote, '保留', 'T53: 删档不得清理其他存档偏好');
      console.log('✅ T53 独立常驻纸条 / 透视镜分通道 / spoiler / 删档清理 PASSED');
    }

    // ==================== T54: 双形态呼吸阀、让位裁判与来源守卫 ====================
    {
      const meta54 = makeGenericMeta();
      const preset54 = buildDefaultNativePreset();
      assert.equal(resolveEffectiveNarrativeCadence(meta54, preset54), 'novel', 'T54: auto 长篇必须推导为 novel');
      assert.equal(
        resolveEffectiveNarrativeCadence(meta54, {
          spec: { targetMinChars: 1200, narrativeCadence: 'dialogue' },
        }),
        'dialogue',
        'T54: Preset.spec.narrativeCadence=dialogue 必须优先',
      );
      assert.equal(
        resolveEffectiveNarrativeCadence(meta54, {
          spec: { targetMinChars: 120, targetMaxChars: 300 },
        }),
        'dialogue',
        'T54: Preset.spec 短句上限必须推导为 dialogue',
      );
      const dialoguePreset54: PresetDocument = {
        ...preset54,
        spec: { targetMinChars: 160, targetMaxChars: 320, narrativeCadence: 'dialogue', actionRepeatBlacklist: [] },
      };
      const state54 = makeGenericState();
      const compiled54 = { ...makeMinimalCompiled(), presentCharacterHints: ['沈砚', '陆青'], triggeredOnceDirectiveIds: [] };
      const runStep = (state: LiveWorldState, actionIntent: ActionIntent, parentTurnEvents: StoredDomainEvent[] = [], parentTurnId = 'parent') => stepDirectorOnTurn({
        stateBefore: state, parentTurnEvents, actionIntent, compiled: compiled54, meta: meta54, preset: preset54, recentTurns: [], parentTurnId,
      });
      const spark: StorySpark = { id: 'spark_t54', source: 'manual_ai', title: '旧信重见', setup: '旧信背面浮现出新的坐标', occupyTurns: 2, severity: 'ordinary' };
      const idle = runStep(state54, { text: '继续' });
      assert.deepEqual(idle.directorPacket.guardrails, [], 'T54: 无 activeSpark 时不得输出护栏');
      const novelText = renderDirectorBeatsSection(makeTestDirectorSheet(), idle.directorPacket, 'turbo');
      assert.ok(novelText.includes('当下戏剧聚焦') && novelText.includes('节拍推进'), 'T54: novel 必须输出动态聚焦与节拍');
      assert.equal(novelText.includes('即时承接玩家本轮行动'), false, 'T54: 不得恢复旧固定三句官话');
      const manual = runStep(state54, { text: '继续', manualSpark: spark });
      assert.equal(manual.directorPacket.pacing.activeSpark?.turnsLeft, 2, 'T54: 手动火花激活首回合不得提前扣拍');
      assert.ok(manual.directorPacket.guidance.includes(spark.setup), 'T54: guidance 必须包含 activeSpark.setup');
      assert.ok(renderDirectorBeatsSection(makeTestDirectorSheet(), manual.directorPacket, 'turbo').includes(spark.setup), 'T54: 主笔节拍必须看到火花设定');
      const single = runStep(state54, { text: '继续', manualSpark: { ...spark, occupyTurns: 1 } });
      assert.equal(single.directorPacket.pacing.activeSpark?.turnsLeft, 1, 'T54: 单拍火花首回合不得扣拍');
      assert.ok(single.directorPacket.guidance.includes('单拍推进'), 'T54: 单拍火花必须使用独立引导');
      const dialogueStep = stepDirectorOnTurn({ stateBefore: state54, parentTurnEvents: [], actionIntent: { text: '继续', manualSpark: { ...spark, setup: '门口传来轻响' } }, compiled: compiled54, meta: meta54, preset: dialoguePreset54, recentTurns: [], parentTurnId: 'p' });
      assert.ok(dialogueStep.directorPacket.guidance.length <= 80, 'T54: dialogue 核心指引不得超过 80 字');
      assert.ok(renderDirectorBeatsSection(makeTestDirectorSheet(), dialogueStep.directorPacket, 'turbo').includes('微节拍'), 'T54: dialogue 必须输出单句微节拍');

      const occupiedState: LiveWorldState = {
        ...structuredClone(state54),
        director: {
          pacing: { phase: 'occupied', remainingTurns: 2, turnsSinceLastSpark: 0, activeSpark: { ...spark, turnsLeft: 2, totalTurns: 2 }, recentHistory: [], recentFocusKeys: [] },
          pendingCue: { sourceTurnId: 'old', pace: 'spark', spark: { ...spark, id: 'spark_pending', title: '待采纳火花' }, ageTurns: 0 },
        },
      };
      const occupied = runStep(occupiedState, { text: '继续' });
      assert.equal(occupied.directorPacket.pacing.activeSpark?.id, spark.id, 'T54: occupied 期间必须延续当前火花');
      assert.equal(occupied.directorPacket.pacing.activeSpark?.turnsLeft, 1, 'T54: occupied 延续应正常扣拍');
      assert.equal(occupied.directorPacket.pendingCue?.ageTurns, 1, 'T54: occupied 必须顺延 pendingCue 年龄');
      assert.equal(runStep(occupiedState, { text: '继续', endActiveSpark: true }).directorPacket.pacing.phase, 'idle', 'T54: endActiveSpark 必须提前复位 idle');
      const majorState: LiveWorldState = { ...structuredClone(state54), director: { pacing: { phase: 'occupied', remainingTurns: 1, turnsSinceLastSpark: 0, activeSpark: { ...spark, severity: 'major', turnsLeft: 1, totalTurns: 2 }, recentHistory: [], recentFocusKeys: [] } } };
      const majorEnd = runStep(majorState, { text: '继续' });
      assert.equal(majorEnd.directorPacket.pacing.phase, 'breathe', 'T54: major 火花结束必须进入 breathe');
      assert.equal(majorEnd.directorPacket.pacing.remainingTurns, 1, 'T54: major 余韵必须为 1 轮');
      assert.equal(runStep({ ...state54, director: { pacing: majorEnd.directorPacket.pacing } }, { text: '继续' }).directorPacket.pacing.phase, 'idle', 'T54: breathe 不得锁死');
      const deathEvent = makeStoredEvent('t54_death', 'parent', 'chronicler', { type: 'ENTITY_DIED', name: '路人', tombstone: '路人（退场）' });
      assert.equal(runStep(state54, { text: '继续' }, [deathEvent]).directorPacket.pacing.phase, 'breathe', 'T54: 父回死亡必须触发 1 轮 breathe');

      const pendingState: LiveWorldState = {
        ...structuredClone(state54),
        director: {
          pacing: { phase: 'idle', remainingTurns: 0, turnsSinceLastSpark: 10, recentHistory: [], recentFocusKeys: [] },
          pendingCue: { sourceTurnId: 'source_old', pace: 'spark', spark, ageTurns: 0 },
        },
      };
      const strong = runStep(pendingState, { text: '继续', directorNote: '单轮强意图' });
      assert.equal(strong.directorPacket.pacing.activeSpark, undefined, 'T54: 单轮 directorNote 必须阻止新火花采纳');
      assert.equal(strong.directorPacket.pendingCue?.ageTurns, 1, 'T54: 强意图必须顺延 pendingCue');
      const adopted = runStep({ ...pendingState, director: { ...pendingState.director, pendingCue: strong.directorPacket.pendingCue } }, { text: '继续' }, [], 'different_parent');
      assert.equal(adopted.directorPacket.pacing.activeSpark?.id, spark.id, 'T54: 未过期 pendingCue 可跨不同 sourceTurnId 采纳');
      assert.equal(runStep(pendingState, { text: '继续', pinnedDirectorNote: '常驻基调' }).directorPacket.pacing.activeSpark?.id, spark.id, 'T54: pinnedDirectorNote 不得触发让位');
      const expired = runStep({ ...pendingState, director: { ...pendingState.director, pendingCue: { ...pendingState.director!.pendingCue!, ageTurns: 2 } } }, { text: '继续', directorNote: '强意图' });
      assert.equal(expired.directorPacket.pendingCue, undefined, 'T54: pendingCue 超过 2 轮必须作废');
      const deepText = renderDirectorBeatsSection(makeTestDirectorSheet({ beats: [{ act: 1, goal: '深谋分镜目标', tensionOrTwist: '深谋转折', characterAgendas: [] }] }), manual.directorPacket, 'deep');
      assert.ok(deepText.includes('深谋分镜目标'), 'T54: deep 模式必须保留 sheet.beats 分镜');

      const pacingPayload = manual.birthPacingEvent;
      const cuePayload = DomainEventSchema.parse({ type: 'DIRECTOR_CUE_RECORDED', sourceTurnId: 't', pace: 'zoom_in' });
      assert.equal(validateUserStateEventsAgainstMeta([pacingPayload], meta54).ok, false, 'T54: 用户不得提交 DIRECTOR_PACING_STEPPED');
      assert.equal(validateUserStateEventsAgainstMeta([cuePayload], meta54).ok, false, 'T54: 用户不得提交 DIRECTOR_CUE_RECORDED');
      assert.equal(formatLayer0SettledReceipt([makeStoredEvent('t54_pacing', 't', 'system_rule', pacingPayload)], meta54), '', 'T54: layer0 回执必须跳过导演节奏事件');
      const manualStub = (async () => ({ data: { events: [pacingPayload, cuePayload] }, rawText: '{}', usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheCreateTokens: 0 }, latencyMs: 1 })) as never;
      assert.deepEqual(await parseManualStateInstruction({ instruction: '修改导演状态', state: state54, meta: meta54, deps: { callAnthropicJson: manualStub } }), [], 'T54: 上帝指令必须拦截导演节奏与 cue 事件');
      console.log('✅ T54 双形态呼吸阀 / 让位与顺延 / 来源守卫 PASSED');
    }

    // ==================== T55: Pass 3 cue 容错、顺延保护与篇章指南针 ====================
    {
      const meta55 = makeGenericMeta();
      const state55 = makeGenericState();
      const preset55 = buildDefaultNativePreset();
      const spark: StorySpark = { id: 'spark_t55', source: 'context_director', title: '门后脚步声', setup: '门外脚步声在旧信落下时停住', occupyTurns: 1 };
      const parsedCue = pass3BundledCueProvider.parse({ pace: 'spark', spark, note: '保留旧信' }, 'turn_t55');
      assert.equal(parsedCue?.type, 'DIRECTOR_CUE_RECORDED', 'T55: 合法 cue 必须可解析');
      assert.equal(pass3BundledCueProvider.parse({ pace: 'spark', spark: { id: 'bad' } }, 'turn_t55'), null, 'T55: 畸形 cue 必须静默跳过');
      const pacingPayload = DomainEventSchema.parse({ type: 'DIRECTOR_PACING_STEPPED', pacing: { phase: 'idle', remainingTurns: 0, turnsSinceLastSpark: 0, recentHistory: [], recentFocusKeys: [] } });
      const cuePayload = DomainEventSchema.parse({ type: 'DIRECTOR_CUE_RECORDED', sourceTurnId: 'turn_t55', pace: 'zoom_in' });
      const makeStub = (data: unknown, sink?: { system: string; user: string }) => (async (req: { system: Array<{ text: string }>; messages: Array<{ content: string }> }) => {
        if (sink) {
          sink.system = req.system.map((block) => block.text).join('\n');
          sink.user = req.messages.map((message) => message.content).join('\n');
        }
        return { data, rawText: '{}', usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheCreateTokens: 0 }, latencyMs: 1 };
      }) as never;
      const runChronicler = (data: unknown, context?: { cadence: 'novel' | 'dialogue'; shouldPlanCue: boolean; recentHistory: Array<{ title: string; triggerSource?: string }> }, sink?: { system: string; user: string }) => runChroniclerAndOptions({
        meta: meta55, preset: preset55, presetEngine, state: state55, actionIntent: { text: '继续' }, directorSheet: makeTestDirectorSheet(),
        proseText: '门外脚步声停住。', presentHints: ['沈砚'], recentArcTags: [], directorCueContext: context, sourceTurnId: 'turn_t55', deps: { callAnthropicJson: makeStub(data, sink) },
      });
      const missingCue = await runChronicler({ floorMemory: { summary: '正常场记摘要' }, events: [{ type: 'CLOCK_ADVANCED', daysDelta: 1, newYearCrossed: false }] }, { cadence: 'novel', shouldPlanCue: true, recentHistory: [] });
      assert.equal(missingCue.droppedEvents.length, 0, 'T55: 缺失 cue 不得计入 droppedEvents');
      assert.equal(missingCue.events.length, 1, 'T55: 缺失 cue 不得影响正常场记事件');
      assert.ok(missingCue.floorMemory.summary.includes('正常场记摘要'), 'T55: 缺失 cue 不得影响 FloorMemory');
      const malformedCue = await runChronicler({ floorMemory: { summary: '正常场记摘要' }, events: [], nextDirectorCue: { pace: 'spark', spark: { id: 'bad' } } }, { cadence: 'novel', shouldPlanCue: true, recentHistory: [] });
      assert.equal(malformedCue.droppedEvents.length, 0, 'T55: 畸形 cue 不得计入 droppedEvents');
      const badEvents = await runChronicler({ floorMemory: { summary: '正常场记摘要' }, events: [pacingPayload, cuePayload] });
      assert.equal(badEvents.droppedEvents.length, 2, 'T55: events[] 中误吐导演事件必须明确丢弃');
      assert.ok(badEvents.droppedEvents.some((item) => item.reason === 'use_nextDirectorCue_field'), 'T55: cue 必须引导到 nextDirectorCue 字段');
      const sinkA = { system: '', user: '' };
      const sinkB = { system: '', user: '' };
      await runChronicler({ floorMemory: { summary: '摘要' }, events: [] }, undefined, sinkA);
      await runChronicler({ floorMemory: { summary: '摘要' }, events: [] }, { cadence: 'novel', shouldPlanCue: true, recentHistory: [{ title: '旧火花' }] }, sinkB);
      assert.equal(sinkA.system, sinkB.system, 'T55: cue 规划不得修改 Pass 3 system 缓存');
      assert.ok(sinkB.user.includes('旧火花') && sinkB.user.includes('nextDirectorCue'), 'T55: recentHistory 与 cue 规范只能进入 user 消息');

      const store55 = new SaveStore(path.join(tmpDir, 't55_pass3.sqlite'));
      openStores.push(store55);
      const { rootTurn: root55 } = store55.initNewSave({ id: 't55_pass3', title: 'pass3', worldPackId: meta55.id, presetId: preset55.id, openingId: 'op_1', openingProse: '序幕', initialState: state55 });
      const turn55 = store55.appendTurn({ parentId: root55.id, userInput: '继续', actionIntent: null, proseText: '门外脚步声停住。', directorSheet: null, activatedLoreIds: [], metrics: {} });
      const aftermath = await runPass3Aftermath({
        meta: meta55, preset: preset55, presetEngine, saveStore: store55, stateBeforeTurn: state55, compiled: makeMinimalCompiled(), turn: turn55,
        actionIntent: { text: '继续' }, directorSheet: makeTestDirectorSheet(),
        deps: { callAnthropicJson: makeStub({ floorMemory: { summary: 'Pass3 正常落盘摘要' }, events: [{ type: 'CLOCK_ADVANCED', daysDelta: 1, newYearCrossed: false }], nextDirectorCue: { pace: 'bad' } }), embedSingle: async () => null },
      });
      assert.equal(aftermath.droppedEvents.length, 0, 'T55: Pass3 畸形 cue 不得影响正常落盘');
      assert.ok(aftermath.events.some((event) => event.payload.type === 'CLOCK_ADVANCED'), 'T55: Pass3 正常事件必须落盘');
      assert.ok(store55.getFloorMemoryByTurnId(turn55.id)?.summary.includes('Pass3 正常落盘摘要'), 'T55: Pass3 FloorMemory 必须正常落盘');

      const pendingState: LiveWorldState = {
        ...structuredClone(state55),
        director: { pendingCue: { sourceTurnId: 'old_source', pace: 'spark', spark, ageTurns: 2 } },
      };
      const carried = projectWorldState(pendingState, [makeStoredEvent('t55_cue', 't', 'chronicler', { type: 'DIRECTOR_CUE_RECORDED', sourceTurnId: 'new_source', pace: 'zoom_in' })], meta55);
      assert.equal(carried.director?.pendingCue?.spark?.id, spark.id, 'T55: 无 spark 的后续 cue 必须保留顺延火花');
      assert.equal(carried.director?.pendingCue?.ageTurns, 2, 'T55: 无 spark 的后续 cue 不得重置 ageTurns');
      assert.equal(carried.director?.pendingCue?.sourceTurnId, 'old_source', 'T55: 无 spark 的后续 cue 不得重置 sourceTurnId');

      const arc: StoryArcCompass = { arcId: 'arc_t55', title: '旧信之路', goal: '查清旧信来源', bottleneck: '缺少可验证的物证', milestones: [{ id: 'm1', text: '找到旧信', done: true }, { id: 'm2', text: '验证笔迹', done: false }], costs: ['暴露隐藏身份'] };
      assert.equal(buildStoryArcCompassText(), '', 'T55: 未创建篇章指南针必须返回 0 字节');
      const arcText = buildStoryArcCompassText(arc);
      assert.ok(arcText.indexOf('【收束必兑现代价】') < arcText.indexOf('目标：'), 'T55: 仅剩最后里程碑时必须置顶收束代价');
      let arcState = projectWorldState(state55, [makeStoredEvent('t55_arc_create', 't', 'user_edit', { type: 'STORY_ARC_UPDATED', arcCompass: arc }, { layer: 2 })], meta55);
      assert.equal(arcState.director?.arcCompass?.title, arc.title, 'T55: user_edit 必须创建篇章指南针');
      const editedArc = { ...arc, title: '旧信之路·修订', goal: '查清来源并保护同伴' };
      arcState = projectWorldState(arcState, [makeStoredEvent('t55_arc_edit', 't', 'user_edit', { type: 'STORY_ARC_UPDATED', arcCompass: editedArc }, { layer: 2 })], meta55);
      assert.equal(arcState.director?.arcCompass?.goal, editedArc.goal, 'T55: user_edit 必须允许编辑篇章指南针');
      const arcLastOneState = arcState;
      arcState = projectWorldState(arcState, [makeStoredEvent('t55_arc_done', 't', 'chronicler', { type: 'STORY_ARC_UPDATED', arcCompass: { ...editedArc, title: '篡改标题', costs: ['篡改代价'] }, completedMilestoneIds: ['m2'] }, { layer: 1 })], meta55);
      assert.equal(arcState.director?.arcCompass?.title, editedArc.title, 'T55: chronicler 不得改写标题');
      assert.equal(arcState.director?.arcCompass?.goal, editedArc.goal, 'T55: chronicler 不得改写目标');
      assert.deepEqual(arcState.director?.arcCompass?.costs, editedArc.costs, 'T55: chronicler 不得改写代价');
      assert.equal(arcState.director?.arcCompass?.milestones.find((item) => item.id === 'm2')?.done, true, 'T55: chronicler 必须单向标记里程碑完成');
      arcState = projectWorldState(arcState, [makeStoredEvent('t55_arc_flip', 't', 'chronicler', { type: 'STORY_ARC_UPDATED', arcCompass: { ...editedArc, milestones: editedArc.milestones.map((item) => ({ ...item, done: false })) } }, { layer: 1 })], meta55);
      assert.equal(arcState.director?.arcCompass?.milestones.find((item) => item.id === 'm2')?.done, true, 'T55: chronicler 不得把已完成里程碑翻回 false');
      const compiled55 = { ...makeMinimalCompiled(), timeLapseCatchupText: '' };
      const p2Arc = assemblePass2WriterPrompt({ meta: meta55, constantEntities: [], preset: preset55, presetEngine, state: arcLastOneState, l2Volumes: [], windowTurns: [], compiled: compiled55, directorSheet: makeTestDirectorSheet(), actionIntent: { text: '继续' } });
      const copilotArc = assembleCopilotPrompt({ meta: meta55, constantEntities: [], preset: preset55, state: arcLastOneState, l2Volumes: [], windowTurns: [], compiled: compiled55, history: [], question: '主线怎么收束' });
      assert.ok(flattenPromptText([p2Arc, copilotArc]).includes('【收束必兑现代价】'), 'T55: Pass 2 与 Copilot 必须同源置顶收束代价');
      const p2NoArc = assemblePass2WriterPrompt({ meta: meta55, constantEntities: [], preset: preset55, presetEngine, state: state55, l2Volumes: [], windowTurns: [], compiled: compiled55, directorSheet: makeTestDirectorSheet(), actionIntent: { text: '继续' } });
      const copilotNoArc = assembleCopilotPrompt({ meta: meta55, constantEntities: [], preset: preset55, state: state55, l2Volumes: [], windowTurns: [], compiled: compiled55, history: [], question: '继续' });
      assert.equal(flattenPromptText([p2NoArc, copilotNoArc]).includes('<story_arc_compass>'), false, 'T55: 未创建指南针时 Pass 2 与 Copilot 均不得渲染标签');
      arcState = projectWorldState(arcState, [makeStoredEvent('t55_arc_clear', 't', 'user_edit', { type: 'STORY_ARC_UPDATED', arcCompass: null }, { layer: 2 })], meta55);
      assert.equal(arcState.director?.arcCompass, undefined, 'T55: user_edit 必须可归档清空篇章指南针');
      console.log('✅ T55 Pass3 cue 容错 / 顺延保护 / 篇章指南针单向契约 PASSED');
    }

    // ==================== T56: 场记严格结构门禁与可选 cue 容错 ====================
    {
      const meta56 = makeGenericMeta(false);
      const state56 = makeGenericState('雪原驿');
      const preset56 = buildDefaultNativePreset();
      const stub56 = (data: unknown) => (async () => ({
        data, rawText: '{}', usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheCreateTokens: 0 }, latencyMs: 1,
      })) as never;
      const run56 = (data: unknown) => runChroniclerAndOptions({
        meta: meta56, preset: preset56, presetEngine, state: state56, actionIntent: { text: '继续' },
        directorSheet: makeTestDirectorSheet(), proseText: '正文摘录内容。', presentHints: ['沈砚'], recentArcTags: [],
        directorCueContext: { cadence: 'novel', shouldPlanCue: true, recentHistory: [] },
        deps: { callAnthropicJson: stub56(data) },
      });
      const invalidOutputs: unknown[] = [
        null,
        [],
        {},
        { l1Summary: '不得拿旧摘要补救', events: [] },
        { floorMemory: [], events: [] },
        { floorMemory: { summary: '   ' }, events: [] },
        { floorMemory: { summary: '<think>净化后为空</think>' }, events: [] },
        { floorMemory: { summary: 42 }, events: [] },
        { floorMemory: { summary: '有效摘要' } },
        { floorMemory: { summary: '有效摘要' }, events: {} },
        { floorMemory: { summary: '有效摘要' }, events: null },
      ];
      for (const output of invalidOutputs) {
        const result = await run56(output);
        assert.equal(result.degraded, true, `T56: 残缺输出必须降级 ${JSON.stringify(output)}`);
        assert.equal(result.usedFallback, true, 'T56: 残缺输出必须走净正文摘录');
        assert.ok(result.floorMemory.summary.includes('正文摘录'), 'T56: 不得用 l1Summary 或导演场景合成成功摘要');
        assert.equal(result.events.length, 0, 'T56: 残缺输出不得保留事件');
      }
      const malformedCue = await run56({
        floorMemory: { summary: '真实有效摘要' }, events: [], nextDirectorCue: { pace: 'spark', spark: { id: 'bad' } },
      });
      assert.equal(malformedCue.degraded, false, 'T56: 仅可选 cue 无效不得降级');
      assert.equal(malformedCue.droppedEvents.length, 0, 'T56: 可选 cue 无效不得计入丢弃事件');
      const restricted = await run56({
        floorMemory: { summary: '真实有效摘要' },
        events: [{ type: 'DIRECTOR_PACING_STEPPED', pacing: { phase: 'idle', remainingTurns: 0, turnsSinceLastSpark: 0, recentHistory: [], recentFocusKeys: [] } }],
      });
      assert.equal(restricted.degraded, true, 'T56: events[] 中受限系统事件必须降级');
      assert.equal(restricted.droppedEvents.length, 1, 'T56: 受限系统事件必须计入 droppedEvents');
      console.log('✅ T56 场记严格结构门禁 / 摘要净化 / 可选 cue 与受限事件区分 PASSED');
    }

    // ==================== T57: 队列自身终态、真实错误与 latest 隔离 ====================
    {
      const queue57 = new AftermathQueueManager();
      const emptyStatus = queue57.getSaveStatus('t57_empty');
      assert.deepEqual(emptyStatus, { busy: false, pendingTurnIds: [], latest: null }, 'T57: 空队列必须返回全空状态');
      const degradedResult = await queue57.enqueue({
        saveId: 't57', turnId: 'turn57', turnIndex: 1, proseVersion: 2, operation: 'resync',
        task: async () => ({ degraded: true }),
      });
      assert.deepEqual(degradedResult, { state: 'degraded' }, 'T57: 等待方必须直接取得本次降级终态');
      const degradedLatest = queue57.getSaveStatus('t57').latest!;
      assert.equal(degradedLatest.operation, 'resync', 'T57: latest 必须记录 operation');
      assert.equal(degradedLatest.state, 'degraded', 'T57: latest 必须记录 degraded');
      assert.ok(degradedLatest.finishedAt !== undefined, 'T57: 终态必须填写 finishedAt');

      const realError = new Error('Turn not found: 真实异常不得被当作取消');
      const failedResult = await queue57.enqueue({
        saveId: 't57', turnId: 'turn57_failed', turnIndex: 2, proseVersion: 3, operation: 'resync',
        task: async () => { throw realError; },
      });
      assert.equal(failedResult.state, 'failed', 'T57: 队列捕获的真实异常必须是 failed');
      assert.equal(failedResult.error, realError, 'T57: 必须保留原始错误对象');
      assert.equal(queue57.getSaveStatus('t57').latest?.state, 'failed', 'T57: latest 必须记录真实失败');

      let releaseAbort!: () => void;
      const gate57 = new Promise<void>((resolve) => { releaseAbort = resolve; });
      const abortPromise = queue57.enqueue({
        saveId: 't57_abort', turnId: 'turn57_abort', turnIndex: 1, proseVersion: 1, operation: 'initial',
        task: async () => { await gate57; throw new DOMException('Aborted', 'AbortError'); },
      });
      await new Promise((resolve) => setTimeout(resolve, 5));
      queue57.cancelForTurn('t57_abort', 'turn57_abort');
      releaseAbort();
      assert.equal((await abortPromise).state, 'aborted', 'T57: 取消必须返回 aborted');

      let releaseFirst!: () => void;
      const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve; });
      const firstPromise = queue57.enqueue({
        saveId: 't57_serial', turnId: 'first', turnIndex: 1, proseVersion: 1, operation: 'initial',
        task: async () => { await firstGate; return { degraded: true }; },
      });
      const secondPromise = queue57.enqueue({
        saveId: 't57_serial', turnId: 'second', turnIndex: 2, proseVersion: 1, operation: 'initial',
        task: async () => ({}),
      });
      releaseFirst();
      assert.equal((await firstPromise).state, 'degraded', 'T57: 后一个 latest 不得覆盖前一个等待方结果');
      assert.equal((await secondPromise).state, 'done', 'T57: 串行后任务必须正常完成');
      console.log('✅ T57 队列 operation / degraded / aborted / failed / 自身终态传递 PASSED');
    }

    // ==================== T58: 重抽全矩阵、逐表不变性与 HTTP 状态码 ====================
    {
      const root58 = path.join(tmpDir, 't58_app');
      const dirs58 = ['worldpacks', 'saves', 'presets', 'assets', 'tmp'].map((name) => path.join(root58, name));
      for (const dir of dirs58) fs.mkdirSync(dir, { recursive: true });
      const meta58 = makeGenericMeta(false);
      meta58.id = 'wp_t58';
      meta58.guardrailEnabled = true;
      meta58.guardrailRules = [{ key: 'g58', label: '测试护栏', instructions: '检查越权', severity: 'warn' }];
      meta58.textRules = [
        ...(meta58.textRules ?? []),
        {
          id: 't58_non_idempotent',
          name: 'T58 非幂等规则',
          enabled: true,
          scope: 'for_prompt',
          pattern: '^甲',
          flags: '',
          replacement: '',
          order: 999,
          source: 'worldpack',
        },
      ];
      const state58 = makeGenericState('雪原驿');
      const wp58 = seedWorldPack(
        path.join(dirs58[0], `${meta58.id}.worldpack.sqlite`), meta58, state58, [], [],
        [{ scenarioId: 'scenario_default', id: 'op58', title: '序幕', description: 'd', content: '序幕正文。', initialLocation: '雪原驿' }],
      );
      wp58.close();
      const queue58 = new AftermathQueueManager();
      const coordinator58 = new SaveMutationCoordinator();
      const ctx58 = createAppContext({
        savesDir: dirs58[1], worldPacksDir: dirs58[0], presetsDir: dirs58[2], assetsDir: dirs58[3], tmpDir: dirs58[4],
        aftermathQueue: queue58, coordinator: coordinator58, skipProcessHooks: true,
      });
      const create58 = await ctx58.app.request('/api/saves', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ worldPackId: meta58.id, openingId: 'op58', title: 'T58' }),
      });
      assert.equal(create58.status, 200, 'T58: 测试存档必须创建成功');
      const created58 = (await create58.json()) as { meta: { id: string }; turns: TurnRecord[] };
      const savePath58 = path.join(dirs58[1], `${created58.meta.id}.sqlite`);
      const store58 = new SaveStore(savePath58);
      openStores.push(store58);
      const prose58 = '沈砚在雪原驿核对旧信，门外脚步声由远及近，最终停在门栓旁。他没有立刻开门。';
      const sheet58 = makeTestDirectorSheet({
        skillDecision: { allowed: true, skillId: 'skill58', cost: 7, costMeterKey: 'focus', skillLabel: '探查', proseMatchKeyword: '旧信' },
      });
      const turn58 = store58.appendTurn({
        parentId: created58.turns[0].id, userInput: '核对旧信', actionIntent: null, proseText: prose58,
        directorSheet: sheet58, activatedLoreIds: [], metrics: {},
        initialSystemEvents: [
          { source: 'system_rule', layer: 0, payload: { type: 'METER_CHANGED', scope: 'protagonist', meterKey: 'focus', delta: -5, reason: '旧消耗' } },
          { source: 'system_rule', layer: 0, payload: { type: 'CLOCK_ADVANCED', daysDelta: 1, newYearCrossed: false } },
        ],
      });
      const layer0Old = store58.getTurnEvents(turn58.id).filter((event) => event.layer === 0);
      store58.toggleEventEnabled(layer0Old[1].id, false);
      store58.appendDomainEvents(turn58.id, [
        { source: 'chronicler', layer: 1, payload: { type: 'CLOCK_ADVANCED', daysDelta: 2, newYearCrossed: false } },
        { source: 'chronicler', layer: 1, payload: { type: 'FACT_LEARNED', factId: 'fact58', summary: '旧场记事实', visibility: 'private', knownBy: ['沈砚'] } },
        { source: 'user_edit', layer: 2, payload: { type: 'FACT_LEARNED', factId: 'fact58_user', summary: '人工事实', visibility: 'private', knownBy: ['沈砚'] } },
      ]);
      store58.upsertFloorMemory({
        turnId: turn58.id, turnIndex: turn58.turnIndex, eraDate: '新历元年一月初一', elapsedDays: 0, location: '雪原驿',
        summary: '人工校订记忆，重抽不得覆盖。', presentEntities: ['沈砚'], mentionedEntities: [], locations: ['雪原驿'],
        keyActions: [], exactQuotes: [], commitments: [], infoTransfers: [], source: 'user', embedding: new Float32Array([1, 0, 0]),
      });
      store58.updateTurnAftermath(turn58.id, {
        options: [{ id: 'old58', dimension: '调查', label: '旧选项', actionText: '保持旧选项' }],
        guardrailAlerts: [{ key: 'old58', label: '旧护栏', score: 0.9, severity: 'warn' }],
        aftermathStatus: 'pending',
      });
      store58.appendL2Volume({
        toTurnId: turn58.id, volumeIndex: 1, fromTurnIndex: 0, toTurnIndex: 1,
        title: '旧卷宗', summaryText: '这是一份必须完整保留的旧阶段卷宗摘要内容。',
      });
      const snapshot58 = (): Record<string, unknown[]> => {
        const db = new DatabaseSync(savePath58, { readOnly: true });
        try {
          const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as Array<{ name: string }>)
            .map((row) => row.name);
          return Object.fromEntries(tables.map((table) => {
            const columns = (db.prepare(`PRAGMA table_info("${table}")`).all() as Array<{ name: string }>)
              .map((column) => `"${column.name.replace(/"/g, '""')}"`);
            const orderBy = columns.length > 0 ? columns.join(', ') : '1';
            return [table, db.prepare(`SELECT * FROM "${table}" ORDER BY ${orderBy}`).all()];
          }));
        } finally {
          db.close();
        }
      };
      const validEvent58 = { type: 'CLOCK_ADVANCED', daysDelta: 3, newYearCrossed: false };
      const pacing58 = { type: 'DIRECTOR_PACING_STEPPED', pacing: { phase: 'idle', remainingTurns: 0, turnsSinceLastSpark: 0, recentHistory: [], recentFocusKeys: [] } };
      let payload58: unknown = { floorMemory: { summary: '新摘要' }, events: [] };
      let rawText58: string | undefined;
      let fetchHook58: (() => void) | undefined;
      const originalFetch58 = globalThis.fetch;
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const body = String(init?.body || '');
        if (body.includes('护栏质检任务')) {
          return new Response(JSON.stringify({ error: 'guardrail offline' }), { status: 503 });
        }
        if (url.includes('/embeddings')) return new Response(JSON.stringify({ data: [] }), { status: 200 });
        fetchHook58?.();
        if (rawText58 === 'timeout') throw new Error('logic timeout');
        return new Response(JSON.stringify({
          content: [{ type: 'text', text: rawText58 ?? JSON.stringify(payload58) }],
          usage: { input_tokens: 1, output_tokens: 1 },
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }) as typeof fetch;
      const resync58 = (body = '{}') => ctx58.app.request(
        `/api/saves/${created58.meta.id}/turns/${turn58.id}/resync-aftermath`,
        { method: 'POST', headers: { 'content-type': 'application/json' }, body },
      );
      try {
        const missingStatus = await ctx58.app.request('/api/saves/missing_t58/aftermath-status');
        assert.equal(missingStatus.status, 404, 'T58: 缺档状态查询必须 404');
        const emptyStatus = await ctx58.app.request(`/api/saves/${created58.meta.id}/aftermath-status`);
        assert.deepEqual((await emptyStatus.json() as { aftermathStatus: unknown }).aftermathStatus,
          { busy: false, pendingTurnIds: [], latest: null }, 'T58: 从无任务必须返回空队列');

        for (const body of ['{', 'null', '""', '"false"', '{"forceOverwriteUserMemory":null}', '{"forceOverwriteUserMemory":"false"}', '{"extra":true}']) {
          assert.equal((await resync58(body)).status, 400, `T58: 非法请求体必须 400 ${body}`);
        }
        assert.equal((await ctx58.app.request(`/api/saves/${created58.meta.id}/turns/missing/resync-aftermath`, { method: 'POST' })).status, 404, 'T58: 缺回合必须 404');
        assert.equal((await ctx58.app.request(`/api/saves/${created58.meta.id}/turns/${created58.turns[0].id}/resync-aftermath`, { method: 'POST' })).status, 404, 'T58: 序幕必须 404');

        assert.throws(
          () => extractJsonFromText('[{"floorMemory":{"summary":"新摘要"},"events":[]}'),
          'T58: 截断数组不得被对象括号兜底误接收',
        );

        const degradedCases: Array<{ name: string; data?: unknown; raw?: string }> = [
          { name: '空对象', data: {} },
          { name: '顶层数组', data: [] },
          { name: '残缺JSON', raw: '{"floorMemory":' },
          { name: '残缺数组完整对象', raw: '[{"floorMemory":{"summary":"新摘要"},"events":[]}' },
          { name: '超时', raw: 'timeout' },
          { name: '摘要空白', data: { floorMemory: { summary: '   ' }, events: [] } },
          { name: '摘要错型', data: { floorMemory: { summary: 1 }, events: [] } },
          { name: '缺事件', data: { floorMemory: { summary: '新摘要' } } },
          { name: '事件错型', data: { floorMemory: { summary: '新摘要' }, events: {} } },
          { name: '全部非法', data: { floorMemory: { summary: '新摘要' }, events: [null, { type: 'NOPE' }] } },
          { name: '八合法二非法', data: { floorMemory: { summary: '新摘要' }, events: [...Array.from({ length: 8 }, () => validEvent58), null, { type: 'NOPE' }] } },
          { name: '越权来源', data: { floorMemory: { summary: '新摘要' }, events: [pacing58] } },
          { name: '歧义人物指标', data: { floorMemory: { summary: '新摘要' }, events: [{ type: 'METER_CHANGED', target: '未知人', meterKey: 'focus', delta: 1 }] } },
          { name: '超限截断', data: { floorMemory: { summary: '新摘要' }, events: Array.from({ length: 100 }, () => validEvent58) } },
        ];
        for (const testCase of degradedCases) {
          payload58 = testCase.data;
          rawText58 = testCase.raw;
          const before = snapshot58();
          const response = await resync58('{"forceOverwriteUserMemory":true}');
          assert.equal(response.status, 502, `T58: ${testCase.name} 必须拒绝重抽`);
          const json = await response.json() as { code?: string; error?: string };
          assert.equal(json.code, 'RESYNC_DEGRADED', `T58: ${testCase.name} 必须返回 RESYNC_DEGRADED`);
          assert.deepEqual(snapshot58(), before, `T58: ${testCase.name} 必须逐表完整保留旧结算`);
          const latest = queue58.getSaveStatus(created58.meta.id).latest!;
          assert.equal(latest.operation, 'resync', 'T58: latest.operation 必须为 resync');
          assert.equal(latest.state, 'degraded', 'T58: 拒绝重抽的队列终态必须为 degraded');
          assert.ok(latest.finishedAt !== undefined, 'T58: degraded 终态必须填写 finishedAt');
        }

        rawText58 = undefined;
        payload58 = { floorMemory: { summary: '合法空数组新摘要' }, events: [], nextDirectorCue: { pace: 'bad' } };
        const emptySuccess = await resync58('{"forceOverwriteUserMemory":true}');
        assert.equal(emptySuccess.status, 200, 'T58: 合法空数组与畸形可选 cue 必须允许重抽');
        const emptyJson = await emptySuccess.json() as { degraded: boolean; events: StoredDomainEvent[] };
        assert.equal(emptyJson.degraded, false, 'T58: 合法空数组重抽不得降级');
        assert.equal(emptyJson.events.some((event) => event.layer === 1), false, 'T58: 合法空数组必须替换旧自动事件');
        assert.equal(emptyJson.events.some((event) => event.layer === 0 && !event.enabled), true, 'T58: layer0 禁用位必须保留');
        assert.equal(emptyJson.events.some((event) => event.layer === 2), true, 'T58: layer2 人工事件必须保留');
        assert.equal(store58.getFloorMemoryByTurnId(turn58.id)?.summary, '合法空数组新摘要', 'T58: force 开关仅在完整成功后覆盖人工记忆');

        payload58 = {};
        const beforeSecondReject = snapshot58();
        assert.equal((await resync58()).status, 502, 'T58: 再次残缺输出必须拒绝');
        assert.deepEqual(snapshot58(), beforeSecondReject, 'T58: 再次拒绝必须保留第一次成功的新结算');
        payload58 = { floorMemory: { summary: '再次成功摘要' }, events: [validEvent58] };
        assert.equal((await resync58()).status, 200, 'T58: 拒绝后必须可再次成功');

        rawText58 = undefined;
        payload58 = { floorMemory: { summary: '甲甲' }, events: [] };
        const nonIdempotentResponse = await resync58('{"forceOverwriteUserMemory":true}');
        assert.equal(nonIdempotentResponse.status, 200, 'T58: 非幂等文本规则不得把正常 AI 摘要清空');
        assert.equal(store58.getFloorMemoryByTurnId(turn58.id)?.summary, '甲', 'T58: 正常 AI 摘要必须保留非幂等规则处理后的内容');

        let staleSnapshot: Record<string, unknown[]> | undefined;
        fetchHook58 = () => {
          store58.updateTurnProse(turn58.id, `${prose58}（版本已变）`);
          staleSnapshot = snapshot58();
        };
        payload58 = {};
        const staleResponse = await resync58();
        fetchHook58 = undefined;
        assert.equal(staleResponse.status, 409, 'T58: 版本过期即使同时残缺也必须优先 409');
        assert.deepEqual(snapshot58(), staleSnapshot, 'T58: 版本过期不得改写旧结算');
        assert.equal(queue58.getSaveStatus(created58.meta.id).latest?.state, 'aborted', 'T58: 版本过期队列必须为 aborted');

        const rawDb58 = new DatabaseSync(savePath58);
        rawDb58.exec(`CREATE TRIGGER t58_fail_commit BEFORE INSERT ON domain_events BEGIN SELECT RAISE(ABORT, 'forced commit failure'); END;`);
        rawDb58.close();
        payload58 = { floorMemory: { summary: '事务失败摘要' }, events: [validEvent58] };
        const beforeFailure = snapshot58();
        const failedResponse = await resync58();
        assert.equal(failedResponse.status, 500, 'T58: 真实事务异常必须 5xx');
        assert.deepEqual(snapshot58(), beforeFailure, 'T58: 真实事务异常必须回滚且不得标坏原回合');
        assert.equal(store58.getTurn(turn58.id)?.aftermathStatus, 'complete', 'T58: 重抽失败不得调用 markTurnAftermathFailed');
        assert.equal(queue58.getSaveStatus(created58.meta.id).latest?.state, 'failed', 'T58: 真实异常队列必须 failed');
        const dropTrigger58 = new DatabaseSync(savePath58);
        dropTrigger58.exec('DROP TRIGGER t58_fail_commit');
        dropTrigger58.close();

        let releaseBusy!: () => void;
        const busyGate = new Promise<void>((resolve) => { releaseBusy = resolve; });
        const busyPromise = coordinator58.runExclusive(created58.meta.id, 'T58 busy', undefined, async () => { await busyGate; });
        assert.equal((await resync58()).status, 409, 'T58: 存档忙必须 409');
        releaseBusy();
        await busyPromise;

        const metaPatch58 = (patch: Record<string, string>): void => {
          const db = new DatabaseSync(savePath58);
          const entries = Object.entries(patch);
          db.prepare(`UPDATE save_meta SET ${entries.map(([key]) => `${key} = ?`).join(', ')}`).run(...entries.map(([, value]) => value));
          db.close();
        };
        const originalMeta58 = store58.getMeta();
        const presetFiles58 = fs.readdirSync(dirs58[2]).filter((name) => name.endsWith('.preset.json'));
        const presetBackups58 = presetFiles58.map((name) => ({
          name,
          content: fs.readFileSync(path.join(dirs58[2], name)),
        }));
        try {
          for (const name of presetFiles58) fs.rmSync(path.join(dirs58[2], name), { force: true });
          assert.equal((await resync58()).status, 404, 'T58: 无可用预设必须 404');
        } finally {
          for (const backup of presetBackups58) {
            fs.writeFileSync(path.join(dirs58[2], backup.name), backup.content);
          }
        }
        metaPatch58({ world_pack_id: 'missing_t58' });
        assert.equal((await resync58()).status, 404, 'T58: 缺作品必须 404');
        metaPatch58({ preset_id: originalMeta58.presetId, world_pack_id: originalMeta58.worldPackId });
        console.log('✅ T58 重抽拒绝矩阵 / 逐表不变 / 合法空数组 / 400-404-409-500-502 PASSED');
      } finally {
        globalThis.fetch = originalFetch58;
        ctx58.closeAll();
      }
    }

    // ==================== T59: 首抽真实摘要与摘录兜底来源分离 ====================
    {
      const store59 = new SaveStore(path.join(tmpDir, 't59_pass3.sqlite'));
      openStores.push(store59);
      const meta59 = makeGenericMeta(false);
      const state59 = makeGenericState('雪原驿');
      const preset59 = buildDefaultNativePreset();
      const { rootTurn: root59 } = store59.initNewSave({
        id: 't59', title: 't59', worldPackId: meta59.id, presetId: preset59.id, openingId: 'op59', openingProse: '序幕', initialState: state59,
      });
      const makeTurn59 = (name: string) => store59.appendTurn({
        parentId: name === 'fallback' ? root59.id : store59.getMeta().headTurnId,
        userInput: name, actionIntent: null, proseText: '正文里有可追溯的净内容。', directorSheet: null, activatedLoreIds: [], metrics: {},
      });
      const fallbackTurn59 = makeTurn59('fallback');
      const fallback = await runPass3Aftermath({
        meta: meta59, preset: preset59, presetEngine, saveStore: store59, stateBeforeTurn: state59, turn: fallbackTurn59,
        actionIntent: { text: 'fallback' }, directorSheet: makeTestDirectorSheet(),
        deps: { callAnthropicJson: (async () => ({ data: {}, rawText: '{}', usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheCreateTokens: 0 }, latencyMs: 1 })) as never, embedSingle: async () => null },
      });
      assert.equal(fallback.degraded, true, 'T59: 首抽残缺结果必须降级');
      assert.equal(store59.getFloorMemoryByTurnId(fallbackTurn59.id)?.source, 'fallback_degraded', 'T59: 摘录兜底来源必须为 fallback_degraded');
      assert.ok(fallback.notices?.some((notice) => notice.title.includes('摘录兜底')), 'T59: 摘录兜底必须明确告警');

      const partialTurn59 = makeTurn59('partial');
      const partial = await runPass3Aftermath({
        meta: meta59, preset: preset59, presetEngine, saveStore: store59, stateBeforeTurn: state59, turn: partialTurn59,
        actionIntent: { text: 'partial' }, directorSheet: makeTestDirectorSheet(),
        deps: {
          callAnthropicJson: (async () => ({ data: { floorMemory: { summary: '模型真实摘要' }, events: [null, { type: 'CLOCK_ADVANCED', daysDelta: 1, newYearCrossed: false }] }, rawText: '{}', usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheCreateTokens: 0 }, latencyMs: 1 })) as never,
          embedSingle: async () => null,
        },
      });
      assert.equal(partial.degraded, true, 'T59: 首抽部分事件丢弃必须降级');
      assert.equal(partial.droppedEvents.length, 1, 'T59: 首抽必须保留丢弃计数');
      assert.equal(store59.getFloorMemoryByTurnId(partialTurn59.id)?.source, 'ai', 'T59: 真实摘要即使事件丢弃也必须保持 source=ai');
      assert.equal(store59.getFloorMemoryByTurnId(partialTurn59.id)?.summary, '模型真实摘要', 'T59: 不得把真实摘要替换成摘录');
      assert.equal(partial.events.length, 1, 'T59: 首抽允许保存有效事件');
      assert.equal(partial.notices?.some((notice) => notice.title.includes('摘录兜底')), false, 'T59: 部分保存不得声称写了摘录');
      assert.ok(partial.notices?.some((notice) => notice.title.includes('1 条领域事件')), 'T59: 部分保存必须注明丢弃数量');
      console.log('✅ T59 首抽 fallback_degraded 与真实摘要 source=ai 分离 PASSED');
    }

    // ==================== T60: 前端重抽单调合入与正文版本基准 ====================
    {
      const detail60: SaveDetailPayload = {
        meta: { scenarioId: 'scenario_default', id: 'save60', title: 't60', worldPackId: 'wp60', presetId: 'p60', headTurnId: 'turn60', timelineRevision: 1, contentRevision: 5, attachmentRevision: 0, openingId: 'op60', persona: { source: 'worldpack_default', name: '主角', profile: '' }, createdAt: 1, updatedAt: 1 },
        worldPackMeta: makeGenericMeta(false), hasReferenceCanon: false,
        turns: [{ id: 'turn60', parentId: 'root60', turnIndex: 1, proseVersion: 3, userInput: '继续', actionIntent: null, proseText: '正文', directorSheet: null, options: [], guardrailAlerts: [], activatedLoreIds: [], metrics: {}, aftermathStatus: 'complete', createdAt: 1 }],
        eventsByTurn: { turn60: [] }, totalTurns: 1, hasMoreBefore: false, hasMoreAfter: false,
        oldestLoadedTurnIndex: 1, newestLoadedTurnIndex: 1,
        currentRegion: '北境', uiState: createDefaultSaveUiState('turn60', 1), recentFloorMemories: [], state: makeGenericState(), l2Volumes: [],
      };
      const staleResync: ActiveSaveMergeAction = {
        type: 'APPLY_TURN_RESYNC', saveId: 'save60', turn: { ...detail60.turns[0], proseVersion: 4 },
        events: [], state: detail60.state, expectedProseVersion: 2, contentRevision: 6,
      };
      assert.equal(reduceActiveSave(detail60, staleResync), detail60, 'T60: 过期正文版本不得派发改写');
      const lowerRevision: ActiveSaveMergeAction = {
        type: 'APPLY_TURN_RESYNC', saveId: 'save60', turn: detail60.turns[0],
        events: [], state: detail60.state, expectedProseVersion: 3, contentRevision: 4,
      };
      assert.equal(reduceActiveSave(detail60, lowerRevision), detail60, 'T60: 较低 contentRevision 不得覆盖新状态');
      const validResync: ActiveSaveMergeAction = {
        type: 'APPLY_TURN_RESYNC', saveId: 'save60', turn: { ...detail60.turns[0], aftermathStatus: 'complete' },
        events: [], state: detail60.state, expectedProseVersion: 3, contentRevision: 6,
      };
      assert.equal(reduceActiveSave(detail60, validResync)?.meta.contentRevision, 6, 'T60: 同档同目标同版本成功结果必须合入');
      console.log('✅ T60 前端同档同目标同版本与单调 Revision 合入 PASSED');
    }

    // ==================== T61: 开场继承、动态持有条件与主角改名对齐 ====================
    {
      const blank61 = buildWorldPackBundleFromTemplate({ templateId: 'blank', id: 'wp_blank61', title: '空白模板' });
      assert.equal(blank61.openings[0].initialLocation, undefined, 'T61: 空白模板开场不得写死地点');
      assert.equal(blank61.openings[0].initialWeather, undefined, 'T61: 空白模板开场不得写死天气');

      const meta61 = { ...makeGenericMeta(true), id: 'wp_t61', protagonistName: '旧主角' };
      const state61 = makeGenericState('北境·雪原驿');
      state61.protagonist.name = '旧主角';
      state61.world.region = '北境';
      state61.worldEntities = {
        'item:星灯': { key: 'item:星灯', name: '星灯', kind: 'item', status: 'active', owner: '旧主角', summary: '星灯', createdTurnId: 'root', updatedTurnId: 'root' },
        'item:旧钥': { key: 'item:旧钥', name: '旧钥', kind: 'item', status: 'active', owner: '旧主角', summary: '旧钥', createdTurnId: 'root', updatedTurnId: 'root' },
      };
      const opening61: WorldPackOpening = { scenarioId: 'scenario_default', id: 'op61', title: '序幕', description: 'd', content: '开场', initialLocation: '   ', initialWeather: ' 雪 ' };
      const scenario61: WorldPackScenario = { id: 'scenario_default', title: '默认场景', description: '', initialState: state61 };
      const inherited61 = resolveScenarioOpeningState({ scenario: scenario61, meta: meta61, opening: { ...opening61, initialWeather: undefined }, allEntities: [] });
      assert.equal(inherited61.world.location, state61.world.location, 'T61: 空地点必须继承作品初始地点');
      assert.equal(inherited61.world.weather, state61.world.weather, 'T61: 空天气必须继承作品初始天气');
      assert.equal(inherited61.world.region, '北境', 'T61: 继承地点时保持作品初始大区');
      const weatherOnly61 = resolveScenarioOpeningState({ scenario: scenario61, meta: meta61, opening: opening61, allEntities: [] });
      assert.equal(weatherOnly61.world.location, state61.world.location, 'T61: 仅指定天气不得改动地点');
      assert.equal(weatherOnly61.world.weather, '雪', 'T61: 天气覆盖必须去首尾空白');
      const locationOnly61 = resolveScenarioOpeningState({ scenario: scenario61, meta: meta61, opening: { ...opening61, initialWeather: undefined, initialLocation: '北境·新驿站' }, allEntities: [] });
      assert.equal(locationOnly61.world.location, '北境·新驿站', 'T61: 仅指定地点必须覆盖地点');
      assert.equal(locationOnly61.world.weather, state61.world.weather, 'T61: 仅指定地点不得改动天气');
      assert.equal(locationOnly61.world.region, '北境', 'T61: 启用多区且匹配时更新大区');
      const noRegions61 = resolveScenarioOpeningState({
        scenario: scenario61,
        meta: { ...meta61, capabilities: { ...meta61.capabilities, regions: false } },
        opening: { ...opening61, initialLocation: '南境·新驿站' },
        allEntities: [],
      });
      assert.equal(noRegions61.world.region, '北境', 'T61: 关闭多区后不得按开场地点改写大区');
      assert.equal(state61.protagonist.name, '旧主角', 'T61: 开场解析不得原地修改输入状态');

      const renamedMeta61 = { ...meta61, protagonistName: '新主角' };
      const aligned61 = alignInitialStateWithMeta(state61, renamedMeta61);
      assert.equal(aligned61.protagonist.name, '新主角', 'T61: 开局解析必须对齐主角名');
      assert.equal(aligned61.worldEntities?.['item:星灯'].owner, '新主角', 'T61: 精确旧名物主必须随主角同步');
      assert.equal(state61.worldEntities?.['item:星灯'].owner, '旧主角', 'T61: 主角对齐必须克隆输入');

      const validChecks61 = [
        { name: '星灯', kind: 'item' },
        { name: '星灯', kind: 'item', ownerRole: 'protagonist' },
        { name: '星灯', kind: 'item', owner: '指定人物' },
      ];
      for (const check of validChecks61) assert.equal(ConditionSpecSchema.safeParse({ worldEntityChecks: [check] }).success, true, 'T61: 合法持有条件必须通过');
      const invalidChecks61 = [
        { name: '星灯', owner: '旧主角', ownerRole: 'protagonist' },
        { name: '星灯', owner: '' },
        { name: '星灯', owner: '   ' },
        { name: '星灯', owner: null },
        { name: '星灯', ownerRole: 'any' },
      ];
      for (const check of invalidChecks61) {
        assert.equal(ConditionSpecSchema.safeParse({ worldEntityChecks: [check] }).success, false, `T61: 非法持有条件必须拒绝 ${JSON.stringify(check)}`);
        assert.equal(ConditionSpecSchema.safeParse({ anyOf: [{ worldEntityChecks: [check] }] }).success, false, 'T61: anyOf 内同样必须拒绝非法持有条件');
      }
      const dynamicState61 = structuredClone(aligned61);
      assert.equal(evaluateConditionSpec({ worldEntityChecks: [{ name: '星灯', kind: 'item', ownerRole: 'protagonist' }] }, { state: dynamicState61, currentRegion: '北境', meta: renamedMeta61, allEntities: [] }).matched, true, 'T61: 当前主角持有条件必须命中');
      assert.equal(evaluateConditionSpec({ worldEntityChecks: [{ name: '星灯', kind: 'item', owner: '旧主角' }] }, { state: dynamicState61, currentRegion: '北境', meta: renamedMeta61, allEntities: [] }).matched, false, 'T61: 字面旧主角名不得被动态改写');
      assert.equal(evaluateConditionSpec({ worldEntityChecks: [{ name: '星灯', kind: 'item', ownerRole: 'protagonist', absent: true }] }, { state: dynamicState61, currentRegion: '北境', meta: renamedMeta61, allEntities: [] }).matched, false, 'T61: absent 语义必须保留');
      dynamicState61.worldEntities!['item:星灯'].status = 'consumed';
      assert.equal(evaluateConditionSpec({ worldEntityChecks: [{ name: '星灯', kind: 'item', ownerRole: 'protagonist' }] }, { state: dynamicState61, currentRegion: '北境', meta: renamedMeta61, allEntities: [] }).matched, false, 'T61: 默认终态排除必须保留');

      const explicitOwnerState61 = mergeInitialStatePatch(state61, {
        protagonist: { name: '新主角' },
        worldEntities: {
          ...state61.worldEntities,
          'item:星灯': { ...state61.worldEntities!['item:星灯'], owner: '明确另改' },
        },
      });
      const alignedExplicit61 = alignInitialStateRename({ previousInitialState: state61, previousMeta: meta61, initialState: explicitOwnerState61, meta: renamedMeta61 });
      assert.equal(alignedExplicit61.worldEntities?.['item:星灯'].owner, '明确另改', 'T61: 改名不得覆盖补丁显式另改物主');
      assert.equal(alignedExplicit61.worldEntities?.['item:旧钥'].owner, '新主角', 'T61: 改名仍须同步未显式改动的旧名物主');

      const impactEntity61: WorldPackEntity = {
        id: 'char61', comment: '旧主角', category: 'character', entityScope: 'single', minPhase: 1, maxPhase: null,
        mvuNames: ['旧主角'], aliases: ['旧主角别名'], keywords: [], card: '', content: '', activationPolicy: 'semantic', priority: 50,
      };
      const impactMeta61: WorldPackMeta = {
        ...renamedMeta61,
        customModules: [{
          id: 'mod61', label: '条件模块', schema: 'kv_map', chroniclerRule: '',
          activeWhen: { anyOf: [{ worldEntityChecks: [{ name: '模块灯', owner: '旧主角' }] }] },
        }],
        storyDirectives: [{
          id: 'dir61', title: '持有规则', kind: 'condition_rule', lifecycle: 'until_resolved',
          condition: { anyOf: [{ worldEntityChecks: [{ name: '星灯', owner: '旧主角' }] }] },
          resolvedCondition: { worldEntityChecks: [{ name: '旧钥', owner: '旧主角' }] },
          instruction: '规则', onFireEffects: [{ kind: 'world_entity', entityKind: 'item', name: '星灯', owner: '旧主角' }],
        }],
      };
      const nonCharacterEntity61: WorldPackEntity = {
        ...impactEntity61, id: 'geo61', comment: '地点词条', category: 'scene_geo', mvuNames: [], aliases: [],
        triggers: { worldEntityChecks: [{ name: '地理灯', owner: '旧主角' }] },
      };
      const impact61 = scanProtagonistRenameReferences({ meta: impactMeta61, scenarios: [{ id: 'scenario_default', title: '默认场景', description: '', initialState: state61 }], entities: [impactEntity61, nonCharacterEntity61], from: '旧主角', to: '新主角' });
      assert.ok(impact61.literal.some((item) => item.includes('anyOf')), 'T61: 影响扫描必须命中 anyOf 条件');
      assert.ok(impact61.literal.some((item) => item.includes('条件模块')), 'T61: 影响扫描必须命中自定义模块 activeWhen');
      assert.ok(impact61.literal.some((item) => item.includes('地点词条')), 'T61: 影响扫描必须命中非人物词条 triggers');
      assert.ok(impact61.literal.some((item) => item.includes('onFireEffects')), 'T61: 影响扫描必须命中字面效果物主');
      assert.ok(impact61.literal.some((item) => item.includes('人物档案')), 'T61: 影响扫描必须命中人物档案名称或别名');
      const mismatchedInitial61 = { ...state61, protagonist: { ...state61.protagonist, name: '其他主角' } };
      assert.deepEqual(
        scanProtagonistRenameReferences({ meta: impactMeta61, scenarios: [{ id: 'scenario_default', title: '默认场景', description: '', initialState: mismatchedInitial61 }], from: '旧主角', to: '新主角' }).structural,
        [],
        'T61: 初始主角与旧元数据名不一致时不得宣称会同步结构化姓名或物主',
      );

      const dirs61 = [
        path.join(tmpDir, 't61_saves'), path.join(tmpDir, 't61_worldpacks'),
        path.join(tmpDir, 't61_presets'), path.join(tmpDir, 't61_assets'), path.join(tmpDir, 't61_tmp'),
      ];
      for (const dir of dirs61) fs.mkdirSync(dir, { recursive: true });
      const ctx61 = createAppContext({
        savesDir: dirs61[0], worldPacksDir: dirs61[1], presetsDir: dirs61[2], assetsDir: dirs61[3], tmpDir: dirs61[4],
        aftermathQueue: new AftermathQueueManager(), coordinator: new SaveMutationCoordinator(), skipProcessHooks: true,
      });
      const request61 = async (url: string, method: string, body?: unknown) => ctx61.app.request(url, {
        method,
        ...(body !== undefined ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}),
      });
      try {
        const wpPath61 = path.join(dirs61[1], `${meta61.id}.worldpack.sqlite`);
        const wp61 = seedWorldPack(wpPath61, meta61, state61, [], [], [{ scenarioId: 'scenario_default', id: 'op61', title: '序幕', description: 'd', content: '开场' }]);
        wp61.close();
        const createdSave61 = await request61('/api/saves', 'POST', { worldPackId: meta61.id, openingId: 'op61' });
        assert.equal(createdSave61.status, 200, 'T61: 单开场建档必须成功');
        const createdSaveBody61 = await createdSave61.json() as { state: LiveWorldState };
        assert.equal(createdSaveBody61.state.world.location, state61.world.location, 'T61: 单开场建档必须继承作品地点');
        assert.equal(createdSaveBody61.state.world.weather, state61.world.weather, 'T61: 单开场建档必须继承作品天气');

        const weatherRes61 = await request61(`/api/worldpacks/${meta61.id}/openings/op61`, 'PUT', { scenarioId: 'scenario_default', title: '序幕', description: 'd', content: '开场', initialWeather: ' 大雪 ' });
        assert.equal(weatherRes61.status, 200);
        const clearLocationRes61 = await request61(`/api/worldpacks/${meta61.id}/openings/op61`, 'PUT', { scenarioId: 'scenario_default', title: '序幕', description: 'd', content: '开场', initialLocation: null, initialWeather: '大雪' });
        assert.equal(clearLocationRes61.status, 200);
        const openingAfterClear61 = (await clearLocationRes61.json()) as { opening: WorldPackOpening };
        assert.equal(openingAfterClear61.opening.initialLocation, undefined, 'T61: 地点逐项恢复继承必须落为 undefined');
        assert.equal(openingAfterClear61.opening.initialWeather, '大雪', 'T61: 恢复地点继承不得清掉天气');
        const openingDb61 = new DatabaseSync(wpPath61);
        const openingRow61 = openingDb61.prepare('SELECT initial_location, initial_weather FROM openings WHERE id = ?').get('op61') as { initial_location: string | null; initial_weather: string | null };
        assert.equal(openingRow61.initial_location, null, 'T61: 空地点必须存 SQL NULL');
        assert.equal(openingRow61.initial_weather, '大雪', 'T61: 天气覆盖必须去空白存盘');
        openingDb61.close();

        const renameMetaRes61 = await request61(`/api/worldpacks/${meta61.id}/meta`, 'PATCH', { protagonistName: '新主角' });
        assert.equal(renameMetaRes61.status, 200, 'T61: PATCH /meta 改名必须成功');
        const renamedWp61 = new WorldPackStore(wpPath61);
        const renamedByMeta61 = renamedWp61.getInitialState();
        assert.equal(renamedByMeta61.protagonist.name, '新主角', 'T61: 作品改名必须同步初始主角');
        assert.equal(renamedByMeta61.worldEntities?.['item:星灯'].owner, '新主角', 'T61: 作品改名必须同步精确旧名物主');
        renamedWp61.close();

        const statePathMeta61 = { ...meta61, id: 'wp_t61_state' };
        const statePath61 = path.join(dirs61[1], `${statePathMeta61.id}.worldpack.sqlite`);
        const stateWp61 = seedWorldPack(statePath61, statePathMeta61, state61, [], [], [{ scenarioId: 'scenario_default', id: 'op61', title: '序幕', description: 'd', content: '开场', initialLocation: '北境·雪原驿' }]);
        stateWp61.close();
        const statePatch61 = {
          protagonist: { name: '新主角' },
          worldEntities: {
            ...state61.worldEntities,
            'item:星灯': { ...state61.worldEntities!['item:星灯'], owner: '明确另改' },
          },
        };
        const stateRenameRes61 = await request61(`/api/worldpacks/${statePathMeta61.id}/scenarios/scenario_default`, 'PATCH', { initialStatePatch: statePatch61 });
        assert.equal(stateRenameRes61.status, 200, 'T61: PATCH scenario initial-state 改名必须成功');
        const stateRenameBody61 = await stateRenameRes61.json() as { scenario: { initialState: LiveWorldState }; meta: WorldPackMeta };
        assert.equal(stateRenameBody61.scenario.initialState.protagonist.name, '新主角');
        assert.equal(stateRenameBody61.scenario.initialState.worldEntities?.['item:星灯'].owner, '明确另改', 'T61: HTTP 改名路径不得覆盖显式物主');
        assert.equal(stateRenameBody61.scenario.initialState.worldEntities?.['item:旧钥'].owner, '新主角', 'T61: HTTP 改名路径须同步其余精确旧名物主');
        assert.equal(stateRenameBody61.meta.protagonistName, '新主角');

        const failMeta61 = { ...meta61, id: 'wp_t61_fail' };
        const failPath61 = path.join(dirs61[1], `${failMeta61.id}.worldpack.sqlite`);
        const failWp61 = seedWorldPack(failPath61, failMeta61, state61, [impactEntity61], [], [{ scenarioId: 'scenario_default', id: 'op61', title: '序幕', description: 'd', content: '开场' }]);
        failWp61.close();
        const failRes61 = await request61(`/api/worldpacks/${failMeta61.id}/scenarios/scenario_default`, 'PATCH', { initialStatePatch: { world: { phase: 99 } } });
        assert.equal(failRes61.status, 400, 'T61: 初始状态格式非法必须 400');
        const failWpAfter61 = new WorldPackStore(failPath61);
        assert.equal(failWpAfter61.getMeta().protagonistName, '旧主角', 'T61: 格式失败不得写 meta');
        assert.equal(failWpAfter61.getInitialState().protagonist.name, '旧主角', 'T61: 格式失败不得写 initial state');
        failWpAfter61.close();

        // v0.16 差量体检：已有无关基线 error 不得阻塞对初始状态的合法修改
        const deltaBaselineRes61 = await request61(`/api/worldpacks/${failMeta61.id}/scenarios/scenario_default`, 'PATCH', { initialStatePatch: { protagonist: { name: '新主角' } } });
        assert.equal(deltaBaselineRes61.status, 200, 'T61: 无关基线 error 不得阻塞 initial-state 合法修改');
        const failWpAfterDelta61 = new WorldPackStore(failPath61);
        assert.equal(failWpAfterDelta61.getMeta().protagonistName, '新主角', 'T61: 差量通过后必须写 meta');
        assert.equal(failWpAfterDelta61.getInitialState().protagonist.name, '新主角', 'T61: 差量通过后必须写 initial state');
        failWpAfterDelta61.close();

        assert.equal((await request61(`/api/worldpacks/${failMeta61.id}/lint`, 'POST', [])).status, 400, 'T61: POST /lint 非对象请求体必须 400');
        const lintRenameRes61 = await request61(`/api/worldpacks/${failMeta61.id}/lint`, 'POST', { meta: { protagonistName: '只读候选' } });
        assert.equal(lintRenameRes61.status, 200, 'T61: POST /lint 改名候选必须只读体检');
        const failWpAfterLint61 = new WorldPackStore(failPath61);
        assert.equal(failWpAfterLint61.getMeta().protagonistName, '新主角', 'T61: POST /lint 不得写 meta');
        assert.equal(failWpAfterLint61.getInitialState().protagonist.name, '新主角', 'T61: POST /lint 不得写 initial state');
        failWpAfterLint61.close();
        console.log('✅ T61 开场继承 / 动态持有条件 / 改名精确对齐与只读预检 PASSED');
      } finally {
        ctx61.closeAll();
      }
    }

    // ==================== T62: 新旧存档身份隔离与跨入口一致性 ====================
    {
      const dirs62 = [
        path.join(tmpDir, 't62_saves'), path.join(tmpDir, 't62_worldpacks'),
        path.join(tmpDir, 't62_presets'), path.join(tmpDir, 't62_assets'), path.join(tmpDir, 't62_tmp'),
      ];
      for (const dir of dirs62) fs.mkdirSync(dir, { recursive: true });
      const ctx62 = createAppContext({
        savesDir: dirs62[0], worldPacksDir: dirs62[1], presetsDir: dirs62[2], assetsDir: dirs62[3], tmpDir: dirs62[4],
        aftermathQueue: new AftermathQueueManager(), coordinator: new SaveMutationCoordinator(), skipProcessHooks: true,
      });
      const request62 = async (url: string, method: string, body?: unknown) => ctx62.app.request(url, {
        method,
        ...(body !== undefined ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}),
      });
      try {
        const presetDoc62 = buildDefaultNativePreset();
        presetDoc62.id = 'preset_t62';
        presetDoc62.name = 'T62 身份预设';
        presetDoc62.modules = presetDoc62.modules.map((module) => module.slot === 'critic'
          ? { ...module, content: `${module.content}\n主角：{{protagonist}}` }
          : module);
        new PresetEngine(dirs62[2]).save(presetDoc62);
        const meta62: WorldPackMeta = { ...makeGenericMeta(false), id: 'wp_t62', protagonistName: '沈砚' };
        const state62 = makeGenericState('北境·雪原驿');
        state62.protagonist.name = '沈砚';
        state62.worldEntities = {
          'item:身份灯': { key: 'item:身份灯', name: '身份灯', kind: 'item', status: 'active', owner: '沈砚', summary: '灯', createdTurnId: 'root', updatedTurnId: 'root' },
        };
        const wpPath62 = path.join(dirs62[1], `${meta62.id}.worldpack.sqlite`);
        const seeded62 = seedWorldPack(wpPath62, meta62, state62, [], [], [
          { scenarioId: 'scenario_default', id: 'op_default', title: '默认序幕', description: 'd', content: '默认开场' },
          { scenarioId: 'scenario_default', id: 'op_alt', title: '另一序幕', description: 'd', content: '另一开场', initialLocation: '王都·金钟巷', initialWeather: '雨' },
        ]);
        seeded62.close();

        const oldSaveRes62 = await request62('/api/saves', 'POST', {
          worldPackId: meta62.id, openingId: 'op_default', presetId: presetDoc62.id,
        });
        assert.equal(oldSaveRes62.status, 200);
        const oldSave62 = (await oldSaveRes62.json()) as { meta: SaveMeta };
        const renameRes62 = await request62(`/api/worldpacks/${meta62.id}/meta`, 'PATCH', { protagonistName: '新主角' });
        assert.equal(renameRes62.status, 200);
        const newSaveRes62 = await request62('/api/saves', 'POST', {
          worldPackId: meta62.id, openingId: 'op_default', presetId: presetDoc62.id,
        });
        assert.equal(newSaveRes62.status, 200);
        const newSave62 = (await newSaveRes62.json()) as { meta: SaveMeta };
        const stateRenameRes62 = await request62(`/api/worldpacks/${meta62.id}/scenarios/scenario_default`, 'PATCH', {
          initialStatePatch: { protagonist: { name: '第三主角' } },
        });
        assert.equal(stateRenameRes62.status, 200, 'T62: 第二条初始状态改名路径必须成功');
        const thirdSaveRes62 = await request62('/api/saves', 'POST', {
          worldPackId: meta62.id, openingId: 'op_default', presetId: presetDoc62.id,
        });
        assert.equal(thirdSaveRes62.status, 200);
        const thirdSave62 = (await thirdSaveRes62.json()) as { meta: SaveMeta };

        const oldDetailRes62 = await request62(`/api/saves/${oldSave62.meta.id}`, 'GET');
        const newDetailRes62 = await request62(`/api/saves/${newSave62.meta.id}`, 'GET');
        const thirdDetailRes62 = await request62(`/api/saves/${thirdSave62.meta.id}`, 'GET');
        const oldDetail62 = (await oldDetailRes62.json()) as { worldPackMeta: WorldPackMeta; state: LiveWorldState };
        const newDetail62 = (await newDetailRes62.json()) as { worldPackMeta: WorldPackMeta; state: LiveWorldState };
        const thirdDetail62 = (await thirdDetailRes62.json()) as { worldPackMeta: WorldPackMeta; state: LiveWorldState };
        assert.equal(oldDetail62.worldPackMeta.protagonistName, '沈砚', 'T62: 旧档详情必须保留建档身份');
        assert.equal(oldDetail62.state.protagonist.name, '沈砚');
        assert.equal(newDetail62.worldPackMeta.protagonistName, '新主角', 'T62: 新档详情必须采用作品当前身份');
        assert.equal(newDetail62.state.protagonist.name, '新主角');
        assert.equal(thirdDetail62.worldPackMeta.protagonistName, '第三主角', 'T62: 初始状态改名后的新档必须采用第三身份');
        assert.equal(thirdDetail62.state.protagonist.name, '第三主角');

        const wpCache62 = new WorldPackStore(wpPath62);
        assert.equal(wpCache62.getMeta().protagonistName, '第三主角', 'T62: 读取旧档不得污染共享作品缓存');
        const oldStore62 = new SaveStore(path.join(dirs62[0], `${oldSave62.meta.id}.sqlite`));
        const newStore62 = new SaveStore(path.join(dirs62[0], `${newSave62.meta.id}.sqlite`));
        const thirdStore62 = new SaveStore(path.join(dirs62[0], `${thirdSave62.meta.id}.sqlite`));
        const oldFrame62 = buildSharedContextFrame({ saveStore: oldStore62, worldPack: wpCache62, targetTurnId: oldSave62.meta.headTurnId });
        const newFrame62 = buildSharedContextFrame({ saveStore: newStore62, worldPack: wpCache62, targetTurnId: newSave62.meta.headTurnId });
        const thirdFrame62 = buildSharedContextFrame({ saveStore: thirdStore62, worldPack: wpCache62, targetTurnId: thirdSave62.meta.headTurnId });
        assert.equal(oldFrame62.wpMeta.protagonistName, '沈砚', 'T62: 旧档同源帧必须使用旧身份');
        assert.equal(newFrame62.wpMeta.protagonistName, '新主角', 'T62: 新档同源帧必须使用新身份');
        assert.equal(thirdFrame62.wpMeta.protagonistName, '第三主角', 'T62: 第三档同源帧必须使用第三身份');
        assert.equal(
          evaluateConditionSpec({ worldEntityChecks: [{ name: '身份灯', kind: 'item', ownerRole: 'protagonist' }] }, { state: oldFrame62.state, currentRegion: '', meta: oldFrame62.wpMeta }).matched,
          true,
          'T62: 旧档动态持有条件必须匹配旧主角',
        );
        assert.equal(
          evaluateConditionSpec({ worldEntityChecks: [{ name: '身份灯', kind: 'item', ownerRole: 'protagonist' }] }, { state: newFrame62.state, currentRegion: '', meta: newFrame62.wpMeta }).matched,
          true,
          'T62: 新档动态持有条件必须匹配新主角',
        );
        assert.equal(
          evaluateConditionSpec({ worldEntityChecks: [{ name: '身份灯', kind: 'item', ownerRole: 'protagonist' }] }, { state: thirdFrame62.state, currentRegion: '', meta: thirdFrame62.wpMeta }).matched,
          true,
          'T62: 第三档动态持有条件必须匹配第三主角',
        );

        const preset62 = buildDefaultNativePreset();
        for (const [name, frame, saveStore, saveMeta] of [
          ['沈砚', oldFrame62, oldStore62, oldSave62.meta],
          ['新主角', newFrame62, newStore62, newSave62.meta],
          ['第三主角', thirdFrame62, thirdStore62, thirdSave62.meta],
        ] as const) {
          const compiled62 = {
            ...makeMinimalCompiled(),
            presentCharacterHints: [name],
            liveRosterText: buildLiveScopedDirectory({
              state: frame.state,
              meta: frame.wpMeta,
              ageReport: computeAgeReport(frame.state, frame.wpMeta.calendarConfig),
              allEntities: frame.allWpEntities,
              currentRegion: '',
            }),
          };
          const pass0Identity62 = await runPass0Compiler({
            worldPack: wpCache62,
            meta: frame.wpMeta,
            saveStore,
            state: frame.state,
            lineageTurns: frame.lineageTurns,
            actionIntent: { text: '继续' },
            l1WindowTurnIds: frame.windowTurnIds,
            queryRewriteModeOverride: 'off',
            routerProviderOverride: 'local_graph_fts',
          });
          assert.equal(pass0Identity62.presentCharacterHints[0], name, `T62: Pass 0 在场提示必须使用 ${name}`);
          const p2Prompt62 = assemblePass2WriterPrompt({
            meta: frame.wpMeta, constantEntities: frame.constantEntities, preset: preset62, presetEngine,
            state: frame.state, l2Volumes: [], windowTurns: [], compiled: compiled62,
            directorSheet: makeTestDirectorSheet({ presentCharacters: [name] }), actionIntent: { text: '继续' },
          });
          assert.ok(extractMessageText(p2Prompt62.messages).includes(`actor="${name}"`), `T62: 主笔 player_action.actor 必须使用 ${name}`);
          const director62 = await runPass1Director({
            meta: frame.wpMeta, preset: preset62, presetEngine, state: frame.state, compiled: compiled62,
            recentTurns: [], actionIntent: { text: '继续', directorMode: 'turbo' },
          });
          assert.equal(director62.sheet.presentCharacters[0], name, `T62: 导演在场名单必须使用 ${name}`);
          let chroniclerRequest62 = '';
          await runChroniclerAndOptions({
            meta: frame.wpMeta, preset: preset62, presetEngine, state: frame.state,
            actionIntent: { text: '继续' }, directorSheet: makeTestDirectorSheet({ presentCharacters: [name] }),
            proseText: '主角继续前行。', presentHints: [name], recentArcTags: [], allEntities: frame.allWpEntities,
            deps: { callAnthropicJson: (async (request: unknown) => {
              chroniclerRequest62 = JSON.stringify(request);
              return {
                data: { floorMemory: { summary: '主角继续前行。' }, events: [], nextOptions: [] },
                rawText: '{}', usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheCreateTokens: 0 }, latencyMs: 1,
              };
            }) as never },
          });
          assert.ok(chroniclerRequest62.includes(name), `T62: Pass 3 预设与知情隔离必须使用 ${name}`);
          const copilot62 = assembleCopilotPrompt({
            meta: frame.wpMeta, constantEntities: frame.constantEntities, allEntities: frame.allWpEntities,
            preset: preset62, state: frame.state, l2Volumes: [], windowTurns: [], compiled: compiled62,
            history: [], question: '当前主角是谁？',
          });
          assert.ok(extractMessageText(copilot62.messages).includes(name), `T62: Copilot 实时证据必须使用 ${name}`);
          const manualEvents62 = await parseManualStateInstruction({
            instruction: '主角精力增加', state: frame.state, meta: frame.wpMeta, allEntities: frame.allWpEntities,
            deps: { callAnthropicJson: (async () => ({
              data: { events: [{ type: 'METER_CHANGED', target: name, meterKey: 'focus', delta: 1 }] },
              rawText: '{}', usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheCreateTokens: 0 }, latencyMs: 1,
            })) as never },
          });
          assert.equal(manualEvents62[0]?.type, 'METER_CHANGED');
          assert.equal((manualEvents62[0] as { scope?: string }).scope, 'protagonist', `T62: 上帝指令必须把 ${name} 识别为主角`);
          const widget62 = buildWidgetSnapshot({
            saveId: saveMeta.id,
            saveTitle: name, headTurnId: saveMeta.headTurnId,
            streaming: false, worldPackMeta: frame.wpMeta, state: frame.state,
            latestTurn: frame.lineageTurns[frame.lineageTurns.length - 1] || null, latestEvents: [],
            formatEventBadge: () => 'badge', theme: resolveUiTheme(),
          });
          assert.equal(widget62.worldPack.protagonistName, name, `T62: 微件快照必须使用 ${name}`);
        }

        const oldSimRes62 = await request62(`/api/worldpacks/${meta62.id}/simulate`, 'POST', { baseSaveId: oldSave62.meta.id });
        const newSimRes62 = await request62(`/api/worldpacks/${meta62.id}/simulate`, 'POST', { baseSaveId: newSave62.meta.id });
        const thirdSimRes62 = await request62(`/api/worldpacks/${meta62.id}/simulate`, 'POST', { baseSaveId: thirdSave62.meta.id });
        assert.equal(oldSimRes62.status, 200);
        assert.equal(newSimRes62.status, 200);
        assert.equal(thirdSimRes62.status, 200);
        const oldSim62 = (await oldSimRes62.json()) as { effectiveState: LiveWorldState };
        const newSim62 = (await newSimRes62.json()) as { effectiveState: LiveWorldState };
        const thirdSim62 = (await thirdSimRes62.json()) as { effectiveState: LiveWorldState };
        assert.equal(oldSim62.effectiveState.protagonist.name, '沈砚', 'T62: 旧档试演必须保留旧身份');
        assert.equal(newSim62.effectiveState.protagonist.name, '新主角', 'T62: 新档试演必须使用新身份');
        assert.equal(thirdSim62.effectiveState.protagonist.name, '第三主角', 'T62: 第三档试演必须使用第三身份');

        const openingRes62 = await request62(`/api/saves/${oldSave62.meta.id}/opening`, 'PATCH', {
          openingId: 'op_alt', updateTitle: false, expectedRevision: oldStore62.getMeta().timelineRevision,
        });
        assert.equal(openingRes62.status, 200, 'T62: 旧档第 0 回切开场必须成功');
        const opened62 = (await openingRes62.json()) as { state: LiveWorldState; worldPackMeta: WorldPackMeta };
        assert.equal(opened62.state.protagonist.name, '沈砚', 'T62: 旧档切开场不得被作品新名反冲');
        assert.equal(opened62.state.worldEntities?.['item:身份灯'].owner, '沈砚', 'T62: 旧档切开场必须保留旧物主');
        assert.equal(opened62.state.world.location, '王都·金钟巷');
        assert.equal(opened62.state.world.weather, '雨');
        assert.equal(opened62.worldPackMeta.protagonistName, '沈砚');
        assert.equal(wpCache62.getMeta().protagonistName, '第三主角', 'T62: 旧档切开场后作品缓存仍为当前作品名');

        const appended62 = oldStore62.appendTurn({
          parentId: oldStore62.getMeta().headTurnId,
          userInput: '继续调查', actionIntent: null, proseText: '旧主角继续调查。', directorSheet: null,
          activatedLoreIds: [], metrics: {},
        });
        const originalFetch62 = globalThis.fetch;
        let capturedRequest62 = '';
        try {
          globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
            if (String(input).includes('/embeddings')) {
              return new Response(JSON.stringify({ data: [] }), { status: 200 });
            }
            const body = String(init?.body || '');
            capturedRequest62 = body;
            if (body.includes('外科手术级终审精修编辑')) {
              return new Response(JSON.stringify({
                content: [{ type: 'text', text: '主角继续调查，保持警惕。' }],
                usage: { input_tokens: 10, output_tokens: 5 },
              }), { status: 200, headers: { 'content-type': 'application/json' } });
            }
            return new Response(JSON.stringify({
              content: [{ type: 'text', text: JSON.stringify({
                floorMemory: { summary: '主角继续调查并保持警惕。' }, events: [], nextOptions: [],
              }) }],
              usage: { input_tokens: 10, output_tokens: 5 },
            }), { status: 200, headers: { 'content-type': 'application/json' } });
          }) as typeof fetch;
          const repairRes62 = await request62(`/api/saves/${oldSave62.meta.id}/turns/${appended62.id}/repair`, 'POST');
          assert.equal(repairRes62.status, 200, 'T62: 旧档精修必须成功');
          assert.ok(
            capturedRequest62.includes('沈砚') && !capturedRequest62.includes('新主角') && !capturedRequest62.includes('第三主角'),
            'T62: 旧档精修预设必须使用旧身份',
          );
          capturedRequest62 = '';
          const resyncRes62 = await request62(`/api/saves/${oldSave62.meta.id}/turns/${appended62.id}/resync-aftermath`, 'POST', {});
          assert.equal(resyncRes62.status, 200, 'T62: 旧档重抽必须成功');
          assert.ok(
            capturedRequest62.includes('沈砚') && !capturedRequest62.includes('新主角') && !capturedRequest62.includes('第三主角'),
            'T62: 旧档重抽必须使用旧身份',
          );
          const appendedNew62 = newStore62.appendTurn({
            parentId: newStore62.getMeta().headTurnId,
            userInput: '继续调查', actionIntent: null, proseText: '新主角继续调查。', directorSheet: null,
            activatedLoreIds: [], metrics: {},
          });
          capturedRequest62 = '';
          const repairNewRes62 = await request62(`/api/saves/${newSave62.meta.id}/turns/${appendedNew62.id}/repair`, 'POST');
          assert.equal(repairNewRes62.status, 200, 'T62: 新档精修必须成功');
          assert.ok(
            capturedRequest62.includes('新主角') && !capturedRequest62.includes('沈砚') && !capturedRequest62.includes('第三主角'),
            'T62: 新档精修预设必须使用新身份',
          );
          capturedRequest62 = '';
          const resyncNewRes62 = await request62(`/api/saves/${newSave62.meta.id}/turns/${appendedNew62.id}/resync-aftermath`, 'POST', {});
          assert.equal(resyncNewRes62.status, 200, 'T62: 新档重抽必须成功');
          assert.ok(
            capturedRequest62.includes('新主角') && !capturedRequest62.includes('沈砚') && !capturedRequest62.includes('第三主角'),
            'T62: 新档重抽必须使用新身份',
          );
          const forkRes62 = await request62(`/api/saves/${oldSave62.meta.id}/fork`, 'POST', {
            turnId: appended62.id, title: '旧档分叉',
          });
          assert.equal(forkRes62.status, 200, 'T62: 旧档分叉必须成功');
          const forkBody62 = (await forkRes62.json()) as {
            newSaveId: string;
            detail: { state: LiveWorldState; worldPackMeta: WorldPackMeta };
          };
          assert.equal(forkBody62.detail.state.protagonist.name, '沈砚', 'T62: 旧档分叉必须保持建档身份');
          assert.equal(forkBody62.detail.worldPackMeta.protagonistName, '沈砚');
          assert.equal(wpCache62.getMeta().protagonistName, '第三主角', 'T62: 旧档分叉不得污染作品缓存');
          const rollbackRes62 = await request62(`/api/saves/${oldSave62.meta.id}/turns/${appended62.id}`, 'DELETE', {
            expectedRevision: oldStore62.getMeta().timelineRevision,
          });
          assert.equal(rollbackRes62.status, 200, 'T62: 旧档回滚必须成功');
          const rollbackBody62 = (await rollbackRes62.json()) as {
            detail: { state: LiveWorldState; worldPackMeta: WorldPackMeta };
          };
          assert.equal(rollbackBody62.detail.state.protagonist.name, '沈砚', 'T62: 旧档回滚必须保持建档身份');
          assert.equal(rollbackBody62.detail.worldPackMeta.protagonistName, '沈砚');
          assert.equal(wpCache62.getMeta().protagonistName, '第三主角', 'T62: 旧档回滚不得污染作品缓存');
        } finally {
          globalThis.fetch = originalFetch62;
        }
        oldStore62.close();
        newStore62.close();
        thirdStore62.close();
        console.log('✅ T62 两条改名路径 / 新旧第三档身份隔离 / 分叉回滚 / Pass0-3 与 Copilot 微件试演 PASSED');
      } finally {
        ctx62.closeAll();
      }
    }

    // ==================== T63: 45 回合长档默认窗口外重抽 ====================
    {
      const root63 = path.join(tmpDir, 't63_app');
      const dirs63 = ['worldpacks', 'saves', 'presets', 'assets', 'tmp'].map((name) => path.join(root63, name));
      for (const dir of dirs63) fs.mkdirSync(dir, { recursive: true });
      const meta63 = makeGenericMeta(false);
      meta63.id = 'wp_t63';
      const state63 = makeGenericState('雪原驿');
      const wp63 = seedWorldPack(
        path.join(dirs63[0], `${meta63.id}.worldpack.sqlite`),
        meta63,
        state63,
        [],
        [],
        [{ scenarioId: 'scenario_default', id: 'op63', title: '序幕', description: 'd', content: '序幕正文。', initialLocation: '雪原驿' }],
      );
      wp63.close();
      const ctx63 = createAppContext({
        savesDir: dirs63[1],
        worldPacksDir: dirs63[0],
        presetsDir: dirs63[2],
        assetsDir: dirs63[3],
        tmpDir: dirs63[4],
        aftermathQueue: new AftermathQueueManager(),
        coordinator: new SaveMutationCoordinator(),
        skipProcessHooks: true,
      });
      const originalFetch63 = globalThis.fetch;
      let store63: SaveStore | undefined;
      try {
        const create63 = await ctx63.app.request('/api/saves', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ worldPackId: meta63.id, openingId: 'op63', title: 'T63' }),
        });
        assert.equal(create63.status, 200, 'T63: 长档测试存档必须创建成功');
        const created63 = (await create63.json()) as { meta: { id: string }; turns: TurnRecord[] };
        store63 = new SaveStore(path.join(dirs63[1], `${created63.meta.id}.sqlite`));
        let parentId63 = created63.turns[0].id;
        let turn3Id63 = '';
        for (let turnIndex63 = 1; turnIndex63 <= 45; turnIndex63 += 1) {
          const appended63 = store63.appendTurn({
            parentId: parentId63,
            userInput: `推进第 ${turnIndex63} 回合`,
            actionIntent: null,
            proseText: `第 ${turnIndex63} 回合正文：远处传来脚步声，门外的风雪仍未停。`,
            directorSheet: null,
            activatedLoreIds: [],
            metrics: {},
          });
          parentId63 = appended63.id;
          if (turnIndex63 === 3) turn3Id63 = appended63.id;
        }
        assert.ok(turn3Id63, 'T63: 必须捕获窗口外第 3 回合');

        const detailResponse63 = await ctx63.app.request(`/api/saves/${created63.meta.id}`);
        assert.equal(detailResponse63.status, 200, 'T63: 默认存档窗口必须可读取');
        const detail63 = (await detailResponse63.json()) as SaveDetailPayload;
        assert.equal(detail63.totalTurns, 45, 'T63: 长档必须报告全部 45 个正篇回合');
        assert.deepEqual(
          detail63.turns.map((turn) => turn.turnIndex),
          Array.from({ length: 30 }, (_, index) => index + 16),
          'T63: 默认窗口必须只加载第 16–45 回合',
        );
        assert.equal(detail63.oldestLoadedTurnIndex, 16, 'T63: 默认窗口起点必须为第 16 回合');
        assert.equal(detail63.hasMoreBefore, true, 'T63: 默认窗口必须声明前面还有回合');
        assert.equal(detail63.turns.some((turn) => turn.id === turn3Id63), false, 'T63: 第 3 回合不得出现在默认窗口');

        const offWindowTurn63 = store63.getTurn(turn3Id63);
        assert.ok(offWindowTurn63 && offWindowTurn63.turnIndex === 3, 'T63: 服务端仍必须能读取窗口外第 3 回合');
        store63.upsertFloorMemory({
          turnId: turn3Id63,
          turnIndex: 3,
          eraDate: '新历元年一月初一',
          location: '雪原驿',
          summary: '窗口外旧记忆',
          presentEntities: ['沈砚'],
          mentionedEntities: [],
          locations: ['雪原驿'],
          keyActions: [],
          exactQuotes: [],
          commitments: [],
          infoTransfers: [],
          source: 'ai',
        });
        assert.equal(store63.getFloorMemoryByTurnId(turn3Id63)?.summary, '窗口外旧记忆', 'T63: 重抽前必须存在窗口外 L1 记忆');
        const revisionBefore63 = store63.getMeta().contentRevision;

        globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
          const url = String(input);
          if (url.includes('/embeddings')) {
            return new Response(JSON.stringify({ data: [] }), { status: 200 });
          }
          return new Response(JSON.stringify({
            content: [{
              type: 'text',
              text: JSON.stringify({ floorMemory: { summary: '窗口外重抽新记忆' }, events: [] }),
            }],
            usage: { input_tokens: 1, output_tokens: 1 },
          }), { status: 200, headers: { 'content-type': 'application/json' } });
        }) as typeof fetch;

        const resyncResponse63 = await ctx63.app.request(
          `/api/saves/${created63.meta.id}/turns/${turn3Id63}/resync-aftermath`,
          {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({}),
          },
        );
        assert.equal(resyncResponse63.status, 200, 'T63: 窗口外第 3 回合必须允许重抽');
        const resyncBody63 = (await resyncResponse63.json()) as {
          ok: boolean;
          degraded: boolean;
          contentRevision: number;
          floorMemorySummary: string;
        };
        assert.equal(resyncBody63.ok, true, 'T63: 窗口外重抽必须返回成功');
        assert.equal(resyncBody63.degraded, false, 'T63: 窗口外重抽不得降级');
        assert.equal(store63.getFloorMemoryByTurnId(turn3Id63)?.summary, '窗口外重抽新记忆', 'T63: 窗口外重抽必须更新 L1 记忆');
        assert.ok(store63.getMeta().contentRevision > revisionBefore63, 'T63: 窗口外重抽必须递增 contentRevision');
        assert.equal(resyncBody63.contentRevision, store63.getMeta().contentRevision, 'T63: 响应必须返回最新 contentRevision');
        assert.equal(resyncBody63.floorMemorySummary, '窗口外重抽新记忆', 'T63: 响应必须回传窗口外重抽摘要');
      } finally {
        globalThis.fetch = originalFetch63;
        store63?.close();
        ctx63.closeAll();
      }
      console.log('✅ T63 45 回合默认窗口 / 窗口外重抽 / L1 与 contentRevision 更新 PASSED');
    }

    // ==================== T64: 缓存前缀诊断精确分类 ====================
    {
      const longCold = '冷区规则'.repeat(500);
      const l1u1 = makeInspectSegment(
        'L1_window',
        'L1 第1回 · 玩家行动',
        '<player_action turn="1">调查旧港</player_action>',
        { role: 'user', turnIndex: 1 },
      );
      const l1a1 = makeInspectSegment(
        'L1_window',
        'L1 第1回 · 正文',
        '旧港账本正文。',
        { role: 'assistant', turnIndex: 1 },
      );
      const l1u2 = makeInspectSegment(
        'L1_window',
        'L1 第2回 · 玩家行动',
        '<player_action turn="2">追问旧约</player_action>',
        { role: 'user', turnIndex: 2 },
      );
      const l1a2 = makeInspectSegment(
        'L1_window',
        'L1 第2回 · 正文',
        '旧约条款被逐条核对。',
        { role: 'assistant', turnIndex: 2 },
      );
      const l2Old = makeInspectSegment(
        'L2_hot',
        'L2 第1回 · 本轮热区',
        '<turn_context>上一轮热区</turn_context>',
        { role: 'user', turnIndex: 1 },
      );
      const l2New = makeInspectSegment(
        'L2_hot',
        'L2 第2回 · 本轮热区',
        '<turn_context>新一轮热区</turn_context>',
        { role: 'user', turnIndex: 2 },
      );
      const buildAppendPair = (coldText: string, usage: {
        input?: number; read?: number; create?: number; output?: number;
      } = {}) => {
        const cold = makeInspectSegment('L0_cold', 'L0 极冷前缀', coldText, { cacheControl: true });
        const prev = makeInspectSnapshot({
          turnId: 't64_prev',
          turnIndex: 1,
          segments: [cold, l1u1, l1a1, l2Old],
          inputTokens: usage.input ?? 1200,
          cacheReadTokens: usage.read ?? 800,
          cacheCreateTokens: usage.create ?? 0,
          outputTokens: usage.output ?? 40,
        });
        const cur = makeInspectSnapshot({
          turnId: 't64_cur',
          turnIndex: 2,
          segments: [cold, l1u1, l1a1, l1u2, l1a2, l2New],
          inputTokens: usage.input ?? 1200,
          cacheReadTokens: usage.read ?? 800,
          cacheCreateTokens: usage.create ?? 0,
          outputTokens: usage.output ?? 40,
        });
        return { prev, cur, cold };
      };

      const first = computeTurnCacheDiff(buildAppendPair(longCold).cur, null);
      assert.equal(first.compareStatus, 'no_previous', 'T64: 无父快照必须标记 no_previous');
      assert.equal(first.category, 'first_turn', 'T64: 首回分类必须为 first_turn');
      assert.equal(first.zeroReadReason, 'first_turn', 'T64: 首回零读归因必须为 first_turn');
      assert.equal(first.breakPoint, null, 'T64: 首回不得伪造断层');
      assert.ok(first.segmentStatuses.every((status) => status === 'appended'), 'T64: 首回所有分段均为新增');

      const normalPair = buildAppendPair(longCold);
      const normal = computeTurnCacheDiff(normalPair.cur, normalPair.prev);
      assert.equal(normal.category, 'normal_append', 'T64: 旧 L2_hot 被新 L1 接替必须判 normal_append');
      assert.equal(normal.breakTokens, 0, 'T64: 正常续写不得产生断层 token');
      assert.equal(normal.cascadeTokens, 0, 'T64: 正常续写不得产生级联 token');
      assert.equal(normal.breakPoint, null, 'T64: 正常续写不得产出 breakPoint');
      const normalHit = normalPair.prev.promptSegments.slice(0, 3)
        .reduce((sum, segment) => sum + segment.estimatedTokens, 0);
      assert.equal(normal.hitTokens, normalHit, 'T64: 正常续写必须命中全部 L0+L1 前缀');
      assert.deepEqual(
        normal.segmentStatuses,
        ['hit', 'hit', 'hit', 'appended', 'appended', 'appended'],
        'T64: 正常续写分段徽章必须为 L0+L1 命中、新增尾部 appended',
      );
      assert.equal(normal.zeroReadReason, null, 'T64: 实报有缓存读取且无断层时零读归因必须显式返回 null');

      const hotOnly = computeTurnCacheDiff(
        makeInspectSnapshot({
          turnId: 't64_hot_only',
          turnIndex: 2,
          segments: [normalPair.cold, l1u1, l1a1, l2New],
          inputTokens: 1200,
          cacheReadTokens: 800,
          outputTokens: 40,
        }),
        normalPair.prev,
      );
      assert.equal(hotOnly.category, 'l2_hot_only', 'T64: 仅同位热区变化必须判 l2_hot_only');
      assert.equal(hotOnly.breakTokens, 0, 'T64: 仅热区刷新不得计为缓存断层');
      assert.equal(hotOnly.breakPoint, null, 'T64: 仅热区刷新不得产出 breakPoint');
      assert.equal(hotOnly.hitTokens, normalHit, 'T64: 仅热区刷新仍命中 L0+L1 全部前缀');

      const l0Before = '<writer_rules>保持冷峻。</writer_rules>\n<constant_lore>旧设定：北境无雪。</constant_lore>\n<narrative_spec_and_style>克制。</narrative_spec_and_style>';
      const l0After = '<writer_rules>保持冷峻。</writer_rules>\n<constant_lore>新设定：北境常年落雪。</constant_lore>\n<narrative_spec_and_style>克制。</narrative_spec_and_style>';
      assert.deepEqual(
        parseTopLevelXmlBlocks(l0Before).map((block) => block.tag),
        ['writer_rules', 'constant_lore', 'narrative_spec_and_style'],
        'T64: L0 顶层 XML 子段必须可拆分',
      );
      const l0Prev = makeInspectSnapshot({
        turnId: 't64_l0_prev',
        turnIndex: 1,
        segments: [
          makeInspectSegment('L0_cold', 'L0 极冷前缀', l0Before, { cacheControl: true }),
          l1u1,
          l1a1,
          l2Old,
        ],
        inputTokens: 500,
        cacheReadTokens: 200,
        outputTokens: 20,
      });
      const l0Cur = makeInspectSnapshot({
        turnId: 't64_l0_cur',
        turnIndex: 2,
        segments: [
          makeInspectSegment('L0_cold', 'L0 极冷前缀', l0After, { cacheControl: true }),
          l1u1,
          l1a1,
          l2Old,
        ],
        inputTokens: 500,
        cacheReadTokens: 200,
        outputTokens: 20,
      });
      const l0Mutation = computeTurnCacheDiff(l0Cur, l0Prev);
      assert.equal(l0Mutation.category, 'l0_cold_mutation', 'T64: L0 极冷前缀变动必须判 l0_cold_mutation');
      assert.equal(l0Mutation.breakPoint?.subSection, '<constant_lore>', 'T64: 必须精准定位 <constant_lore> 子段');
      assert.ok(l0Mutation.breakPoint && l0Mutation.breakPoint.breakTokens > 0, 'T64: L0 变动必须报告断层 token');
      assert.ok(l0Mutation.diffLines.some((line) => line.type === 'remove' && line.text.includes('旧设定')), 'T64: 紧凑 diff 必须含旧行');
      assert.ok(l0Mutation.diffLines.some((line) => line.type === 'add' && line.text.includes('新设定')), 'T64: 紧凑 diff 必须含新行');

      const oldVolumeEntry = '<volume index="1" turns="0-5" title="旧卷甲">[第2回] 甲旧约。</volume>';
      const newVolumeEntry = '<volume index="2" turns="6-11" title="新卷乙">[第8回] 乙新约。</volume>';
      const oldVolumes = `<story_volumes>\n${oldVolumeEntry}\n</story_volumes>`;
      const newVolumes = `<story_volumes>\n${oldVolumeEntry}\n${newVolumeEntry}\n</story_volumes>`;
      assert.equal(parseStoryVolumeEntries(oldVolumes).length, 1, 'T64: 旧卷宗块必须解析出 1 卷');
      const parsedNewVolumes = parseStoryVolumeEntries(newVolumes);
      assert.equal(parsedNewVolumes.length, 2, 'T64: 新卷宗块必须解析出 2 卷');
      assert.equal(parsedNewVolumes[1].index, 2, 'T64: 卷宗 index 属性必须解析正确');
      assert.equal(parsedNewVolumes[1].title, '新卷乙', 'T64: 卷宗 title 属性必须解析正确');
      const buildVolumePair = (protocol: TurnInspectSnapshot['writerProtocol']) => {
        const prevVolumeSeg = makeInspectSegment('L0_l2_volumes', 'L0 卷宗（1 卷）', oldVolumes, { cacheControl: true });
        const curVolumeSeg = makeInspectSegment('L0_l2_volumes', 'L0 卷宗（2 卷）', newVolumes, { cacheControl: true });
        const coldSeg = makeInspectSegment('L0_cold', 'L0 极冷前缀', longCold, { cacheControl: true });
        return {
          prev: makeInspectSnapshot({
            turnId: `t64_vol_prev_${protocol}`,
            turnIndex: 5,
            segments: [coldSeg, prevVolumeSeg, l1u1, l1a1, l2Old],
            writerProtocol: protocol,
            inputTokens: 1200,
            cacheReadTokens: 600,
            outputTokens: 40,
          }),
          cur: makeInspectSnapshot({
            turnId: `t64_vol_cur_${protocol}`,
            turnIndex: 6,
            segments: [coldSeg, curVolumeSeg, l1u1, l1a1, l2Old],
            writerProtocol: protocol,
            inputTokens: 1200,
            cacheReadTokens: 600,
            outputTokens: 40,
          }),
        };
      };
      const openaiPair = buildVolumePair('openai_chat');
      const openaiArchive = computeTurnCacheDiff(openaiPair.cur, openaiPair.prev);
      assert.equal(openaiArchive.category, 'normal_archive_roll', 'T64: 末尾追加卷宗必须判 normal_archive_roll');
      assert.equal(openaiArchive.breakPoint !== null, true, 'T64: 归档滚动仍需给出蓝色断层定位');
      assert.ok(!openaiArchive.protocolCacheNote, 'T64: OpenAI 前缀协议不得附带 Anthropic 断点说明');
      assert.equal(openaiArchive.segmentStatuses[1], 'appended', 'T64: OpenAI 卷宗块增量追加应标记 appended');
      const oldVolumeTokens = parseStoryVolumeEntries(oldVolumes).reduce((sum, entry) => sum + estimateTokens(entry.raw), 0);
      const currentVolumeTokens = estimateTokens(newVolumes);
      assert.equal(
        openaiArchive.hitTokens,
        estimateTokens(longCold) + Math.min(oldVolumeTokens, currentVolumeTokens),
        'T64: OpenAI 归档必须保留旧卷宗前缀命中',
      );
      const anthropicPair = buildVolumePair('anthropic_messages');
      const anthropicArchive = computeTurnCacheDiff(anthropicPair.cur, anthropicPair.prev);
      assert.equal(anthropicArchive.category, 'normal_archive_roll', 'T64: Anthropic 归档同样判 normal_archive_roll');
      assert.ok(
        anthropicArchive.protocolCacheNote?.includes('</story_volumes>'),
        'T64: Anthropic 归档必须附带显式断点说明',
      );
      assert.equal(anthropicArchive.segmentStatuses[1], 'break', 'T64: Anthropic 卷宗块应整体断块重算');
      assert.equal(anthropicArchive.hitTokens, estimateTokens(longCold), 'T64: Anthropic 归档仅冷区前缀命中');
      assert.equal(anthropicArchive.breakTokens, currentVolumeTokens, 'T64: Anthropic 卷宗块整块计入断层');

      const changedOldVolumes = `<story_volumes>\n<volume index="1" turns="0-5" title="旧卷甲">[第2回] 旧约被改写。</volume>\n</story_volumes>`;
      const volumeMutation = computeTurnCacheDiff(
        makeInspectSnapshot({
          turnId: 't64_vol_mut',
          turnIndex: 6,
          segments: [
            makeInspectSegment('L0_cold', 'L0 极冷前缀', longCold, { cacheControl: true }),
            makeInspectSegment('L0_l2_volumes', 'L0 卷宗（1 卷）', changedOldVolumes, { cacheControl: true }),
            l1u1,
            l1a1,
            l2Old,
          ],
          writerProtocol: 'openai_chat',
          inputTokens: 1200,
          cacheReadTokens: 600,
          outputTokens: 40,
        }),
        openaiPair.prev,
      );
      assert.equal(volumeMutation.category, 'l0_volume_mutation', 'T64: 旧卷被改写必须判 l0_volume_mutation');
      assert.ok(volumeMutation.breakPoint, 'T64: 旧卷改写必须产出断层定位');

      const modelSwitch = computeTurnCacheDiff(
        makeInspectSnapshot({
          turnId: 't64_model_switch',
          turnIndex: 2,
          segments: [normalPair.cold, l1u1, l1a1, l1u2, l1a2, l2New],
          writerModel: 'writer-other',
          inputTokens: 1200,
          cacheReadTokens: 0,
          outputTokens: 40,
        }),
        normalPair.prev,
      );
      assert.equal(modelSwitch.category, 'model_or_protocol_change', 'T64: 模型切换必须判 model_or_protocol_change');
      assert.equal(modelSwitch.zeroReadReason, 'model_changed', 'T64: 模型切换零读归因必须为 model_changed');
      assert.equal(modelSwitch.hitTokens, 0, 'T64: 模型切换不得计入旧缓存命中');

      const ttlPair = buildAppendPair(longCold, { input: 1000, read: 0, output: 20 });
      const ttlReport = computeTurnCacheDiff(ttlPair.cur, ttlPair.prev);
      assert.equal(ttlReport.category, 'normal_append', 'T64: TTL 归因测试仍应是健康续写');
      assert.equal(ttlReport.zeroReadReason, 'ttl_or_provider', 'T64: 长前缀一致但实报 0 缓存读必须归因 ttl_or_provider');
      const shortPair = buildAppendPair('短规则', { input: 1000, read: 0, output: 20 });
      const shortReport = computeTurnCacheDiff(shortPair.cur, shortPair.prev);
      assert.ok(shortReport.hitTokens < 1024, 'T64: 短前缀夹具必须低于 1024 tok');
      assert.equal(shortReport.zeroReadReason, 'prefix_too_short', 'T64: 短前缀必须归因 prefix_too_short');
      const noStatsPair = buildAppendPair(longCold, { input: 0, read: 0, create: 0, output: 0 });
      const noStatsReport = computeTurnCacheDiff(noStatsPair.cur, noStatsPair.prev);
      assert.equal(noStatsReport.zeroReadReason, 'provider_no_stats', 'T64: 全零 usage 必须归因 provider_no_stats');

      const bigBefore = Array.from({ length: 600 }, (_, index) => `旧行 ${index}`).join('\n');
      const bigAfter = Array.from({ length: 600 }, (_, index) => `新行 ${index}`).join('\n');
      const bigDiff = computeCompactLineDiff(bigBefore, bigAfter, 10);
      assert.ok(bigDiff.length <= 10, 'T64: 大改紧凑 diff 必须受 maxLines 限制');
      assert.ok(bigDiff.some((line) => line.text.includes('省略')), 'T64: 大改必须头尾预览并明确省略中段');
      const longLineDiff = computeCompactLineDiff('x'.repeat(300), 'y'.repeat(300), 10);
      assert.ok(longLineDiff.every((line) => line.text.length <= 240), 'T64: 单行 diff 必须封顶 240 字');

      // 04: 真实主笔规则文本（含反引号单边示例标签）与无反引号 <thinking> 干扰下的四段拆解
      const realWriterRules = buildPass2WriterRulesText();
      const realCold = [
        wrapXmlSection('writer_rules', realWriterRules),
        wrapXmlSection('system_top_preset', '顶槽规则保留原貌；提示词示例：未闭合 <thinking> 仅作说明。'),
        wrapXmlSection('constant_lore', '设定甲：北境无雪。'),
        wrapXmlSection('narrative_spec_and_style', '文风：冷峻克制。'),
      ].join('\n');
      const realBlocks = parseTopLevelXmlBlocks(realCold);
      assert.deepEqual(
        realBlocks.map((block) => block.tag),
        ['writer_rules', 'system_top_preset', 'constant_lore', 'narrative_spec_and_style'],
        'T64: 真实主笔规则必须解析出 4 个顶层子段，反引号标签与异名单边标签不得卡死',
      );
      const realL0Prev = makeInspectSnapshot({
        turnId: 't64_real_l0_prev',
        turnIndex: 1,
        segments: [
          makeInspectSegment('L0_cold', 'L0 极冷前缀', realCold, { cacheControl: true }),
          l1u1,
          l1a1,
          l2Old,
        ],
        inputTokens: 500,
        cacheReadTokens: 200,
        outputTokens: 20,
      });
      const realConstantChanged = realCold.replace('设定甲：北境无雪。', '设定甲：北境常年落雪。');
      const realConstantDiff = computeTurnCacheDiff(
        makeInspectSnapshot({
          turnId: 't64_real_l0_const',
          turnIndex: 2,
          segments: [
            makeInspectSegment('L0_cold', 'L0 极冷前缀', realConstantChanged, { cacheControl: true }),
            l1u1,
            l1a1,
            l2Old,
          ],
          inputTokens: 500,
          cacheReadTokens: 200,
          outputTokens: 20,
        }),
        realL0Prev,
      );
      assert.equal(
        realConstantDiff.breakPoint?.subSection,
        '<constant_lore>',
        'T64: 真实规则下修改常驻设定必须精准定位 <constant_lore>',
      );
      assert.ok(
        realConstantDiff.diffLines.some((line) => line.type === 'remove' && line.text.includes('北境无雪')) &&
          realConstantDiff.diffLines.some((line) => line.type === 'add' && line.text.includes('常年落雪')),
        'T64: 真实规则下 diffLines 只应展示变更子段行',
      );
      const realStyleChanged = realCold.replace('文风：冷峻克制。', '文风：热烈奔放。');
      const realStyleDiff = computeTurnCacheDiff(
        makeInspectSnapshot({
          turnId: 't64_real_l0_style',
          turnIndex: 2,
          segments: [
            makeInspectSegment('L0_cold', 'L0 极冷前缀', realStyleChanged, { cacheControl: true }),
            l1u1,
            l1a1,
            l2Old,
          ],
          inputTokens: 500,
          cacheReadTokens: 200,
          outputTokens: 20,
        }),
        realL0Prev,
      );
      assert.equal(
        realStyleDiff.breakPoint?.subSection,
        '<narrative_spec_and_style>',
        'T64: 真实规则下修改叙事风格必须精准定位 <narrative_spec_and_style>',
      );

      // 补-04: 顶层块增删错位时不得跨标签互比
      const realColdWithoutTopPreset = realCold.replace(/\n?<system_top_preset>[\s\S]*?<\/system_top_preset>/, '');
      const blockRemovalDiff = computeTurnCacheDiff(
        makeInspectSnapshot({
          turnId: 't64_block_removal',
          turnIndex: 3,
          segments: [
            makeInspectSegment('L0_cold', 'L0 极冷前缀', realColdWithoutTopPreset, { cacheControl: true }),
            l1u1,
            l1a1,
            l2Old,
          ],
          inputTokens: 500,
          cacheReadTokens: 200,
          outputTokens: 20,
        }),
        realL0Prev,
      );
      assert.equal(blockRemovalDiff.category, 'l0_cold_mutation');
      assert.equal(
        blockRemovalDiff.breakPoint?.subSection,
        '<system_top_preset>',
        'T64: 移除顶槽块必须定位 <system_top_preset>，不得错拿 <constant_lore> 对比',
      );
      assert.ok(
        blockRemovalDiff.diffLines.length > 0 &&
          blockRemovalDiff.diffLines.every((line) => line.type === 'remove') &&
          blockRemovalDiff.diffLines.some((line) => line.text.includes('顶槽规则')) &&
          blockRemovalDiff.diffLines.every((line) => !line.text.includes('设定甲')),
        'T64: 顶层块移除的 diffLines 必须全部为被删块删除行，不得错拿 <constant_lore> 正文对比',
      );

      // 06: 卷宗块整块消失时 L0_cold 命中、L1 级联，token 四项严格守恒
      const volumeRemovedPrev = makeInspectSnapshot({
        turnId: 't64_vol_removed_prev',
        turnIndex: 9,
        segments: [
          makeInspectSegment('L0_cold', 'L0 极冷前缀', longCold, { cacheControl: true }),
          makeInspectSegment('L0_l2_volumes', 'L0 卷宗（1 卷）', oldVolumes, { cacheControl: true }),
          l1u1,
          l1a1,
          l2Old,
        ],
        inputTokens: 1200,
        cacheReadTokens: 600,
        outputTokens: 20,
      });
      const volumeRemovedCur = makeInspectSnapshot({
        turnId: 't64_vol_removed_cur',
        turnIndex: 10,
        segments: [
          makeInspectSegment('L0_cold', 'L0 极冷前缀', longCold, { cacheControl: true }),
          l1u1,
          l1a1,
          l2New,
        ],
        inputTokens: 1200,
        cacheReadTokens: 600,
        outputTokens: 20,
      });
      const volumeRemovedDiff = computeTurnCacheDiff(volumeRemovedCur, volumeRemovedPrev);
      assert.equal(volumeRemovedDiff.category, 'l0_volume_mutation', 'T64: 卷宗整块消失必须判 l0_volume_mutation');
      assert.equal(volumeRemovedDiff.segmentStatuses[0], 'hit', 'T64: 卷宗整块消失时 L0_cold 仍为 hit');
      assert.equal(volumeRemovedDiff.segmentStatuses[1], 'cascade', 'T64: 卷宗整块消失后既有 L1 必须级联失效');
      assert.equal(volumeRemovedDiff.breakTokens, 0, 'T64: 卷宗整块消失时当前已无卷宗段，断层次数 токен 为 0');
      assert.ok(volumeRemovedDiff.breakPoint !== null, 'T64: 卷宗整块消失仍必须产出非空 breakPoint');
      assert.equal(
        volumeRemovedDiff.hitTokens + volumeRemovedDiff.breakTokens + volumeRemovedDiff.cascadeTokens + volumeRemovedDiff.appendedTokens,
        volumeRemovedDiff.totalEstimatedTokens,
        'T64: 卷宗整块消失时四项 token 必须严格等于 totalEstimatedTokens',
      );

      // 补-04: 预期归档滚动且冷区 >=1024 tok 实报零读必须归因 ttl_or_provider 而非 prefix_broken
      const archiveLongCold = '冷区归档规则'.repeat(900);
      const archiveColdSeg = makeInspectSegment('L0_cold', 'L0 极冷前缀', archiveLongCold, { cacheControl: true });
      const archiveTTLPrev = makeInspectSnapshot({
        turnId: 't64_archive_ttl_prev',
        turnIndex: 11,
        segments: [
          archiveColdSeg,
          makeInspectSegment('L0_l2_volumes', 'L0 卷宗（1 卷）', oldVolumes, { cacheControl: true }),
          l1u1,
          l1a1,
          l2Old,
        ],
        writerProtocol: 'anthropic_messages',
        inputTokens: 2000,
        cacheReadTokens: 0,
        outputTokens: 20,
      });
      const archiveTTLCur = makeInspectSnapshot({
        turnId: 't64_archive_ttl_cur',
        turnIndex: 12,
        segments: [
          archiveColdSeg,
          makeInspectSegment('L0_l2_volumes', 'L0 卷宗（2 卷）', newVolumes, { cacheControl: true }),
          l1u1,
          l1a1,
          l2New,
        ],
        writerProtocol: 'anthropic_messages',
        inputTokens: 2000,
        cacheReadTokens: 0,
        outputTokens: 20,
      });
      const archiveTTLDiff = computeTurnCacheDiff(archiveTTLCur, archiveTTLPrev);
      assert.equal(archiveTTLDiff.category, 'normal_archive_roll');
      assert.ok(archiveTTLDiff.hitTokens >= 1024, 'T64: 归档滚动零读夹具冷区必须 >=1024 tok');
      assert.equal(
        archiveTTLDiff.zeroReadReason,
        'ttl_or_provider',
        'T64: 归档滚动且稳定冷区 >=1024 tok 实报零读必须归因 ttl_or_provider',
      );
      console.log('✅ T64 缓存前缀分类 / 首处断层 / 真实规则四段 / 顶层块增删 / 卷宗整块移除 / 紧凑 diff / 零读归因 PASSED');
    }

    // ==================== T65: L2 卷宗编修提示词真源与 [第N回] 锚点 ====================
    {
      const pass3Source = fs.readFileSync(path.join(process.cwd(), 'src/server/engine/pass3-aftermath.ts'), 'utf8');
      const promptUses = pass3Source.match(/text: L2_VOLUME_COMPILER_SYSTEM_PROMPT/g)?.length ?? 0;
      assert.ok(promptUses >= 2, 'T65: maybeCompressL2Volume 与 rebuildL2VolumeById 必须共用同一提示词常量');
      for (const phrase of ['[第N回]', '演变轨迹', '【剧情与转折】', '450–700']) {
        assert.ok(L2_VOLUME_COMPILER_SYSTEM_PROMPT.includes(phrase), `T65: 卷宗编修提示词必须包含「${phrase}」`);
      }
      const makeTurn = (turnIndex: number, proseText: string): TurnRecord => ({
        id: `t65_${turnIndex}`,
        parentId: turnIndex > 1 ? `t65_${turnIndex - 1}` : null,
        turnIndex,
        proseVersion: 1,
        userInput: `第${turnIndex}回行动`,
        actionIntent: null,
        proseText,
        directorSheet: null,
        options: [],
        guardrailAlerts: [],
        activatedLoreIds: [],
        metrics: {},
        aftermathStatus: 'complete',
        createdAt: turnIndex,
      });
      const makeFloor = (
        turnIndex: number,
        source: FloorMemoryRecord['source'],
        extra: Partial<FloorMemoryRecord> = {},
      ): FloorMemoryRecord => ({
        id: `fm65_${turnIndex}`,
        turnId: `t65_${turnIndex}`,
        turnIndex,
        eraDate: '元年',
        elapsedDays: 0,
        location: '雪原驿',
        summary: `第${turnIndex}回状态摘要`,
        source,
        presentEntities: [],
        mentionedEntities: [],
        locations: [],
        keyActions: [],
        exactQuotes: [],
        commitments: [],
        infoTransfers: [],
        createdAt: turnIndex,
        ...extra,
      });
      const floor = new Map<string, FloorMemoryRecord>([
        [
          't65_1',
          makeFloor(1, 'ai', {
            infoTransfers: [{ from: '甲', to: '乙', content: '密约内容' }],
            keyActions: [{ actor: '甲', target: '乙', action: '立约', outcome: '成立' }],
          }),
        ],
        [
          't65_2',
          makeFloor(2, 'user_deleted', {
            infoTransfers: [{ from: '甲', to: '乙', content: '已抹除密约' }],
            keyActions: [{ actor: '甲', action: '抹除旧约', outcome: '成功' }],
          }),
        ],
      ]);
      const digest = buildL2SliceDigest(
        [makeTurn(1, '第一回正文：公开约定。'), makeTurn(2, '第二回正文：被抹除的墓碑正文不得回退。')],
        floor,
        [],
      );
      assert.ok(digest.includes('信息传递：甲→乙：密约内容'), 'T65: L2 摘要必须拼接 infoTransfers');
      assert.ok(digest.includes('关键行动：甲→乙·立约（成立）'), 'T65: L2 摘要必须拼接 keyActions');
      assert.ok(!digest.includes('被抹除的墓碑正文') && !digest.includes('已抹除密约'), 'T65: user_deleted 必须严格禁止回退正文或信息传递');
      const anchors = extractTurnAnchorsFromVolume(
        '[第0回] 序幕；第3回 旧约；T7 中途；第99回 越界；重复第3回。',
        0,
        10,
      );
      assert.deepEqual(anchors, [0, 3, 7], 'T65: 锚点必须解析 [第N回]/T{N} 并过滤越界与重复');
      console.log('✅ T65 卷宗提示词真源 / 信息传递与关键行动 / [第N回] 锚点 PASSED');
    }

    // ==================== T66 / T67: 逃生舱卷宗索引与 Copilot 多跳深度取证 ====================
    {
      const probeAliasGroups: AliasGroupIndex = {
        termToGroup: new Map<string, string[]>([
          ['沈砚', ['沈砚', '阿砚']],
          ['陆青', ['陆青', '陆协理']],
        ]),
        entitySurfaceSpans: ['沈砚', '阿砚', '陆青', '陆协理'],
        canonicalByTerm: new Map<string, string>([
          ['沈砚', '沈砚'],
          ['阿砚', '沈砚'],
          ['陆青', '陆青'],
          ['陆协理', '陆青'],
        ]),
      };

      // T66: 50+ 卷长档索引打分
      const probeVolumes: MemoryL2Volume[] = Array.from({ length: 52 }, (_, index) => {
        const fromTurnIndex = index * 5;
        const targetA = index === 45;
        const targetB = index === 50;
        const title = targetA
          ? '紫晶密约改约卷45'
          : targetB
            ? '紫晶密约改约卷50'
            : `沈砚旧事卷${index}`;
        const summaryText = targetA
          ? '[第227回] 沈砚当年签下紫晶密约，约定百年不改。'
          : targetB
            ? '[第252回] 沈砚确认紫晶密约已被改约，条款变更。'
            : `[第${fromTurnIndex + 2}回] 沈砚的一段寻常旧事。`;
        return {
          id: `t66_vol_${index}`,
          toTurnId: `t66_turn_${index}`,
          volumeIndex: index + 1,
          fromTurnIndex,
          toTurnIndex: fromTurnIndex + 4,
          title,
          summaryText,
          createdAt: index,
        };
      });
      const colloquialQuery = '沈砚当年签的紫晶密约后来到底怎么改了？';
      const volumeScores = scoreL2VolumesForQuery({
        volumes: probeVolumes,
        userInput: colloquialQuery,
        rewrittenQueries: [],
        focusEntities: [],
        aliasGroups: probeAliasGroups,
        protagonistName: '沈砚',
      });
      assert.ok(
        volumeScores.hits.slice(0, 6).some((hit) => hit.volume.volumeIndex === 46),
        'T66: 口语长句不逐字出现时仍须把目标卷排入 Top 6',
      );
      const topTarget = volumeScores.hits.find((hit) => hit.volume.volumeIndex === 46);
      assert.equal(topTarget?.strongHit, true, 'T66: 目标卷必须形成强命中');
      assert.ok(topTarget?.anchors.includes(227), 'T66: 目标卷必须带出 [第227回] 锚点');
      const protagonistScores = scoreL2VolumesForQuery({
        volumes: probeVolumes,
        userInput: '沈砚',
        focusEntities: [],
        aliasGroups: probeAliasGroups,
        protagonistName: '沈砚',
      });
      assert.equal(protagonistScores.hits.length, 0, 'T66: 主角名不得污染全部卷宗得分');
      const indexed = buildIndexedTimeline({
        volumes: probeVolumes,
        userInput: colloquialQuery,
        aliasGroups: probeAliasGroups,
        protagonistName: '沈砚',
      });
      const hitSection = indexed.text.split('【全局卷宗目录')[0];
      assert.ok(hitSection.includes('紫晶密约改约卷45'), 'T66: 命中索引必须保留完整卷宗标题');
      assert.ok(hitSection.includes('[第227回]'), 'T66: 命中索引摘要必须保留 [第N回] 正文');
      const directorySection = indexed.text.split('【全局卷宗目录（最多 32 卷）】')[1] || '';
      const directoryLines = directorySection.split('\n').filter((line) => line.startsWith('[T'));
      assert.ok(directoryLines.length > 0 && directoryLines.length <= 32, 'T66: 全局卷宗目录最多 32 卷');
      const gateBase66 = {
        enableAgenticEscapeHatch: true,
        eligibleMemoryCount: 40,
        smallPoolDirectJevLimit: 36,
        needsLongTermRecall: true,
        fastRewriteConfig: { apiKey: 'k', model: 'fast-model' },
        jevFailed: false,
        baseSelectedCount: 0,
        maxJevScore: 0.2,
        mode: 'turn' as const,
        actionText: '帮我看看紫晶密约',
      };
      assert.equal(
        shouldTriggerEscapeHatch(gateBase66),
        false,
        'T66: 无精确措辞且无卷宗命中信号时不得盲触发',
      );
      assert.equal(
        shouldTriggerEscapeHatch({ ...gateBase66, volumeIndexHitCount: indexed.strongHitCount }),
        true,
        'T66: 首轮 0 召回但卷宗索引强命中时必须触发补查',
      );
      assert.equal(
        shouldTriggerEscapeHatch({
          ...gateBase66,
          baseSelectedCount: 1,
          maxJevScore: 0.8,
          hasLaterMatchedVolume: true,
        }),
        true,
        'T66: 早期旧约已召回但更晚卷宗命中改约线索时必须触发补查',
      );
      assert.equal(
        shouldTriggerEscapeHatch({
          ...gateBase66,
          baseSelectedCount: 1,
          maxJevScore: 0.8,
          actionText: '日常闲聊',
        }),
        false,
        'T66: 日常闲聊必须严格返回 false',
      );

      // 共享血统探针夹具：14 回合、软删第 6 回、L1 滑窗为第 11–12 回、读取 HEAD 第 12 回
      const probeStore = new SaveStore(path.join(tmpDir, 't66_probe.sqlite'));
      openStores.push(probeStore);
      const { rootTurn: probeRoot } = probeStore.initNewSave({
        id: 't66_probe_save',
        title: 'T66/T67 探针血统',
        worldPackId: meta.id,
        presetId: DEFAULT_NATIVE_PRESET_ID,
        openingId: 'op_1',
        openingProse: '序幕正文。',
        initialState: initState,
      });
      const probeTurns: TurnRecord[] = [probeRoot];
      const probeMemories = new Map<number, FloorMemoryRecord>();
      const probeProseFor = (turnIndex: number): string => {
        if (turnIndex === 5) {
          return `紫晶密约第5回原话：此约永不更改。${'雪夜长谈。'.repeat(260)}`;
        }
        if (turnIndex === 6) return '紫晶密约墓碑正文不得读取。';
        if (turnIndex === 11) return '紫晶密约滑窗正文不得读取。';
        if (turnIndex === 13) return '紫晶密约未来正文不得读取。';
        if (turnIndex === 3) return '第3回立下霜月盟誓，不可违背。';
        if (turnIndex === 4) return '第4回霜月盟誓另有副本，藏于旧柜。';
        return `第${turnIndex}回普通旧事正文。`;
      };
      for (let turnIndex = 1; turnIndex <= 14; turnIndex += 1) {
        const proseText = probeProseFor(turnIndex);
        const appended = probeStore.appendTurn({
          parentId: probeTurns[probeTurns.length - 1].id,
          userInput: `第${turnIndex}回行动`,
          actionIntent: null,
          proseText,
          directorSheet: null,
          activatedLoreIds: [],
          metrics: { proseChars: proseText.length },
        });
        probeTurns.push(appended);
        const memory = probeStore.upsertFloorMemory({
          turnId: appended.id,
          turnIndex,
          eraDate: '新历元年',
          location: '雪原驿',
          summary: turnIndex === 5
            ? '第5回紫晶密约原话'
            : turnIndex === 3 || turnIndex === 4
              ? '霜月盟誓记录'
              : `第${turnIndex}回旧事`,
          source: 'ai',
          presentEntities: ['沈砚', '陆青'],
          mentionedEntities: [],
          locations: [],
          keyActions: [],
          exactQuotes: [],
          commitments: [],
          infoTransfers: [],
        });
        probeMemories.set(turnIndex, memory);
      }
      probeStore.deleteFloorMemory(probeMemories.get(6)!.id, 'suppress');
      probeStore.appendL2Volume({
        volumeIndex: 1,
        fromTurnIndex: 1,
        toTurnIndex: 5,
        toTurnId: probeTurns[5].id,
        title: '紫晶密约旧卷',
        summaryText: '[第3回] 霜月盟誓；[第5回] 紫晶密约原话。',
      });
      const probeHeadTurnId = probeTurns[12].id;
      const probeWindowIds = new Set([probeTurns[11].id, probeTurns[12].id]);
      const probeDeletion = probeTurns[6].id;
      const probeWindowReading = probeTurns[11].id;
      const probeFutureReading = probeTurns[13].id;

      const narrowDeleted = executeEscapeHatchProbes({
        saveStore: probeStore,
        headTurnId: probeHeadTurnId,
        l1WindowTurnIds: probeWindowIds,
        probes: [{ tool: 'inspect_turn_range', fromTurn: 5, toTurn: 6, limit: 8 }],
        aliasGroups: probeAliasGroups,
        sanitizeForPrompt: (text) => text,
      });
      assert.ok(
        narrowDeleted.exactInspectTurnIds.has(probeTurns[5].id),
        'T66: 窄范围 inspect_turn_range 必须返回 exactInspectTurnIds',
      );
      assert.equal(
        narrowDeleted.exactInspectTurnIds.has(probeDeletion),
        false,
        'T66: user_deleted 回合不得进入 exactInspectTurnIds',
      );
      const narrowSnippets = narrowDeleted.snippetsByTurnId.get(probeTurns[5].id) || [];
      const narrowText = narrowSnippets.join('');
      assert.ok(narrowText.length > 700 && narrowText.length <= 1200, 'T66: 窄范围摘录必须放宽至 1200 字且不超上限');
      const narrowWindow = executeEscapeHatchProbes({
        saveStore: probeStore,
        headTurnId: probeHeadTurnId,
        l1WindowTurnIds: probeWindowIds,
        probes: [{ tool: 'inspect_turn_range', fromTurn: 10, toTurn: 12, limit: 8 }],
        aliasGroups: probeAliasGroups,
        sanitizeForPrompt: (text) => text,
      });
      assert.equal(
        narrowWindow.exactInspectTurnIds.has(probeTurns[10].id),
        true,
        'T66: 滑窗前最近归档回必须可精确读取',
      );
      assert.equal(
        narrowWindow.exactInspectTurnIds.has(probeWindowReading),
        false,
        'T66: L1 滑窗回合不得进入 exactInspectTurnIds',
      );
      const narrowFuture = executeEscapeHatchProbes({
        saveStore: probeStore,
        headTurnId: probeHeadTurnId,
        l1WindowTurnIds: probeWindowIds,
        probes: [{ tool: 'inspect_turn_range', fromTurn: 13, toTurn: 13, limit: 8 }],
        aliasGroups: probeAliasGroups,
        sanitizeForPrompt: (text) => text,
      });
      assert.equal(
        narrowFuture.exactInspectTurnIds.has(probeFutureReading),
        false,
        'T66: 未来回合不得进入 exactInspectTurnIds',
      );

      // 01①: 调大滑窗后与 L1 重叠的旧卷宗不得再参与打分/目录/补查触发
      const overlappedVolumes: MemoryL2Volume[] = [{
        id: 't66_overlap_vol',
        toTurnId: 't66_overlap_head',
        volumeIndex: 1,
        fromTurnIndex: 17,
        toTurnIndex: 20,
        title: '被滑窗覆盖的旧卷',
        summaryText: '[第20回] 滑窗独有词银灯后来怎样了。',
        createdAt: 1,
      }];
      const filteredOverlap = filterQueryableL2Volumes({
        volumes: overlappedVolumes,
        windowStartTurnIndex: 19,
        deletedTurnIndexes: new Set(),
      });
      assert.equal(filteredOverlap.length, 0, 'T66: 滑窗重叠的旧卷必须被过滤为零');
      const overlapScoring = scoreL2VolumesForQuery({
        volumes: filteredOverlap,
        userInput: '银灯后来怎样了',
        aliasGroups: probeAliasGroups,
        protagonistName: '沈砚',
      });
      assert.equal(overlapScoring.hits.length, 0, 'T66: 滑窗重叠卷宗不得形成任何命中');
      const overlapIndexed = buildIndexedTimeline({
        volumes: filteredOverlap,
        userInput: '银灯后来怎样了',
        aliasGroups: probeAliasGroups,
        protagonistName: '沈砚',
      });
      assert.equal(overlapIndexed.text.includes('被滑窗覆盖的旧卷'), false, 'T66: 滑窗重叠卷宗不得进入卷宗索引');
      assert.equal(
        shouldTriggerEscapeHatch({
          enableAgenticEscapeHatch: true,
          eligibleMemoryCount: 40,
          smallPoolDirectJevLimit: 36,
          needsLongTermRecall: true,
          fastRewriteConfig: { apiKey: 'k', model: 'fast-model' },
          jevFailed: false,
          baseSelectedCount: 0,
          maxJevScore: 0.2,
          mode: 'turn',
          actionText: '银灯后来怎样了',
          volumeIndexHitCount: overlapScoring.hits.filter((hit) => hit.strongHit).length,
        }),
        false,
        'T66: 仅被滑窗覆盖的旧卷不得误触发补查',
      );

      // 07③: 无换行 650 字单行摘要必须保留命中词与 [第N回] 片段，不得整行丢弃
      const singleLinePrefix = '目标线索霜月盟誓。';
      const singleLineAnchor = '[第5回] 关键改约原话。';
      const singleLineSummary =
        singleLinePrefix +
        '填'.repeat(Math.max(0, 500 - singleLinePrefix.length)) +
        singleLineAnchor +
        '尾'.repeat(120);
      const singleLineVolumes: MemoryL2Volume[] = [{
        id: 't66_single_line_vol',
        toTurnId: 't66_single_head',
        volumeIndex: 1,
        fromTurnIndex: 1,
        toTurnIndex: 5,
        title: '单行长摘要卷',
        summaryText: singleLineSummary,
        createdAt: 1,
      }];
      const singleLineIndexed = buildIndexedTimeline({
        volumes: singleLineVolumes,
        userInput: '霜月盟誓',
        aliasGroups: probeAliasGroups,
        protagonistName: '沈砚',
      });
      const singleLineHitSection = singleLineIndexed.text.split('【全局卷宗目录')[0];
      const singleLineBody = singleLineHitSection.split('\n').slice(1).join('\n');
      assert.ok(singleLineBody.includes('霜月盟誓'), 'T66: 单行超长卷宗命中摘录必须保留目标命中词');
      assert.ok(singleLineBody.includes('[第5回]'), 'T66: 单行超长卷宗命中摘录必须保留 [第5回] 锚点');

      // 07④: 50 卷、前 40 卷全部命中时，32 卷全局目录仍固定保留头尾各 6 卷
      const fiftyVolumes: MemoryL2Volume[] = Array.from({ length: 50 }, (_, index) => {
        const fromTurnIndex = index * 5;
        return {
          id: `t66_fifty_${index}`,
          toTurnId: `t66_fifty_turn_${index}`,
          volumeIndex: index + 1,
          fromTurnIndex,
          toTurnIndex: fromTurnIndex + 4,
          title: `长档卷${index}`,
          summaryText: index < 40
            ? `[第${fromTurnIndex + 1}回] 霜月盟誓记录。`
            : `[第${fromTurnIndex + 1}回] 普通旧事。`,
          createdAt: index,
        };
      });
      const fiftyIndexed = buildIndexedTimeline({
        volumes: fiftyVolumes,
        userInput: '霜月盟誓',
        aliasGroups: probeAliasGroups,
        protagonistName: '沈砚',
      });
      const fiftyDirectoryLines = fiftyIndexed.text
        .split('【全局卷宗目录（最多 32 卷）】')[1]
        .split('\n')
        .filter((line) => line.startsWith('[T'));
      assert.equal(fiftyDirectoryLines.length, 32, 'T66: 50 卷高命中密度下全局目录仍须保持 32 卷');
      assert.ok(fiftyDirectoryLines.some((line) => line.includes('长档卷0')), 'T66: 全局目录必须保留前 6 卷');
      assert.ok(fiftyDirectoryLines.some((line) => line.includes('长档卷5')), 'T66: 全局目录必须保留前 6 卷（第 6 卷）');
      assert.ok(fiftyDirectoryLines.some((line) => line.includes('长档卷44')), 'T66: 全局目录必须保留尾 6 卷（第 45 卷）');
      assert.ok(fiftyDirectoryLines.some((line) => line.includes('长档卷49')), 'T66: 全局目录必须保留尾 6 卷（第 50 卷）');

      // 01②/③: 部分抹除仅剔除已抹行/已抹锚点，同卷未删线索仍可命中；整卷抹除彻底消失
      const gateStore = new SaveStore(path.join(tmpDir, 't66_gate.sqlite'));
      openStores.push(gateStore);
      const { rootTurn: gateRoot } = gateStore.initNewSave({
        id: 't66_gate_save',
        title: 'T66 抹除过滤档',
        worldPackId: meta.id,
        presetId: DEFAULT_NATIVE_PRESET_ID,
        openingId: 'op_1',
        openingProse: '序幕正文。',
        initialState: initState,
      });
      const gateTurns: TurnRecord[] = [gateRoot];
      const gateMemories: FloorMemoryRecord[] = [];
      for (let turnIndex = 1; turnIndex <= 7; turnIndex += 1) {
        const turn = gateStore.appendTurn({
          parentId: gateTurns[gateTurns.length - 1].id,
          userInput: `第${turnIndex}回行动`,
          actionIntent: null,
          proseText: `第${turnIndex}回正文。`,
          directorSheet: null,
          activatedLoreIds: [],
          metrics: {},
        });
        gateTurns.push(turn);
        gateMemories.push(gateStore.upsertFloorMemory({
          turnId: turn.id,
          turnIndex,
          eraDate: '新历元年',
          location: '雪原驿',
          summary: `第${turnIndex}回旧事`,
          source: 'ai',
          presentEntities: ['沈砚'],
          mentionedEntities: [],
          locations: [],
          keyActions: [],
          exactQuotes: [],
          commitments: [],
          infoTransfers: [],
        }));
      }
      gateStore.deleteFloorMemory(gateMemories[4].id, 'suppress');
      gateStore.deleteFloorMemory(gateMemories[5].id, 'suppress');
      gateStore.appendL2Volume({
        volumeIndex: 1,
        fromTurnIndex: 1,
        toTurnIndex: 5,
        toTurnId: gateTurns[5].id,
        title: '旧约合卷',
        summaryText: '[第2回] 同卷未删线索：霜月盟誓。\n[第5回] 已抹除独有词：黑曜密约。',
      });
      gateStore.appendL2Volume({
        volumeIndex: 2,
        fromTurnIndex: 6,
        toTurnIndex: 6,
        toTurnId: gateTurns[6].id,
        title: '黑曜密约墓碑卷',
        summaryText: '[第6回] 黑曜密约墓碑正文。',
      });
      const gateHeadId = gateTurns[7].id;
      const gateProbeParams = {
        saveStore: gateStore,
        headTurnId: gateHeadId,
        l1WindowTurnIds: new Set([gateTurns[7].id]),
        aliasGroups: probeAliasGroups,
        protagonistName: '沈砚',
        sanitizeForPrompt: (text: string) => text,
        windowStartTurnIndex: 7,
      };
      const gateFiltered = filterQueryableL2Volumes({
        volumes: gateStore.getLineageL2Volumes(gateHeadId),
        windowStartTurnIndex: 7,
        deletedTurnIndexes: gateStore.getDeletedTurnIndexes(gateHeadId),
      });
      assert.equal(gateFiltered.length, 1, 'T66: 整卷全抹除与部分抹除过滤后仅保留部分抹除的未删卷');
      assert.ok(
        gateFiltered[0].summaryText.includes('同卷未删线索') &&
          !gateFiltered[0].summaryText.includes('[第5回]') &&
          !gateFiltered[0].summaryText.includes('黑曜密约'),
        'T66: 部分抹除卷宗必须剔除已抹行与已抹锚点',
      );
      const deletedQueryTool = executeCopilotProbeTool({
        ...gateProbeParams,
        step: { tool: 'search_volumes', query: '黑曜密约', limit: 4 },
      });
      assert.equal(deletedQueryTool.anchors.length, 0, 'T66: 已抹除线索返回锚点不得包含已抹回合');
      assert.ok(
        !deletedQueryTool.observation.includes('黑曜密约') &&
          !deletedQueryTool.observation.includes('[第5回]') &&
          !deletedQueryTool.observation.includes('墓碑卷'),
        'T66: 已抹除线索不得在 search_volumes 中泄露已抹回合或整卷墓碑',
      );
      const deletedGate = shouldTriggerEscapeHatch({
        enableAgenticEscapeHatch: true,
        eligibleMemoryCount: 40,
        smallPoolDirectJevLimit: 36,
        needsLongTermRecall: true,
        fastRewriteConfig: { apiKey: 'k', model: 'fast-model' },
        jevFailed: false,
        baseSelectedCount: 0,
        maxJevScore: 0.2,
        mode: 'turn',
        actionText: '黑曜密约后来怎样了',
        volumeIndexHitCount: scoreL2VolumesForQuery({
          volumes: gateFiltered,
          userInput: '黑曜密约后来怎样了',
          aliasGroups: probeAliasGroups,
          protagonistName: '沈砚',
        }).hits.filter((hit) => hit.strongHit).length,
      });
      assert.equal(deletedGate, false, 'T66: 输入已抹除回合独有词不得触发补查');
      const undeletedQueryTool = executeCopilotProbeTool({
        ...gateProbeParams,
        step: { tool: 'search_volumes', query: '同卷未删线索', limit: 4 },
      });
      assert.ok(
        undeletedQueryTool.observation.includes('同卷未删线索') &&
          undeletedQueryTool.observation.includes('霜月盟誓'),
        'T66: 同卷未删回合线索仍必须可正常命中',
      );
      assert.equal(undeletedQueryTool.anchors.includes(5), false, 'T66: 同卷未删命中返回锚点不得包含已抹第 5 回');
      assert.equal(undeletedQueryTool.anchors.includes(2), true, 'T66: 同卷未删命中必须保留未抹第 2 回锚点');
      const gateIndexed = buildIndexedTimeline({
        volumes: gateFiltered,
        userInput: '黑曜密约',
        aliasGroups: probeAliasGroups,
        protagonistName: '沈砚',
      });
      assert.ok(
        !gateIndexed.text.includes('黑曜密约') && !gateIndexed.text.includes('墓碑卷'),
        'T66: 整卷全抹除与部分抹除已抹内容均不得出现在卷宗索引',
      );

      // 03: 首轮已选低分回合经 inspect_turn_range 精确点读提权为无损原稿；未过二轮 Jev 的候选不得提权
      const settingsExisted66 = fs.existsSync(ENGINE_SETTINGS_PATH);
      const previousSettings66 = settingsExisted66 ? fs.readFileSync(ENGINE_SETTINGS_PATH) : null;
      const previousFetch66 = globalThis.fetch;
      const previousRetrieval66 = getEngineConfig().retrieval;
      const compilerStore66 = new SaveStore(path.join(tmpDir, 't66_compiler.sqlite'));
      openStores.push(compilerStore66);
      try {
        updateEngineSettings({
          models: {
            fastRewrite: {
              apiKey: 'test-key',
              baseUrl: 'https://fast.invalid/v1/chat/completions',
              model: 'fast-model',
              protocol: 'openai_chat',
              disableThinking: true,
            },
            jev: {
              apiKey: 'test-key',
              baseUrl: 'https://jev.invalid/v1/systemone',
              model: 'jev-test',
            },
            embedding: { clearApiKey: true },
          },
        }, true);
        updateRetrievalConfig({
          ...previousRetrieval66,
          enableAgenticEscapeHatch: true,
          enableProseDrill: false,
          enableGraphPpr: false,
          fullProseTopK: 6,
          smallPoolDirectJevLimit: 8,
          memoryRerankMode: 'rrf_jev',
          queryRewriteMode: 'off',
        }, false);
        let plannerResponse66 = '';
        let jevCallCount66 = 0;
        globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
          const url = String(input);
          if (url.includes('fast.invalid')) {
            return new Response(JSON.stringify({
              choices: [{ message: { content: plannerResponse66 } }],
              usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
            }), { status: 200 });
          }
          if (url.includes('jev.invalid')) {
            jevCallCount66 += 1;
            const body = JSON.parse(String(init?.body || '{}')) as {
              questions?: Record<string, { instructions?: string }>;
            };
            const answers: Record<string, { noul: number }> = {};
            for (const [key, question] of Object.entries(body.questions || {})) {
              const instructions = question?.instructions || '';
              const score = instructions.includes('目标第五回')
                ? 0.60
                : instructions.includes('普通旧事')
                  ? 0.66
                  : 0.20;
              answers[key] = { noul: score };
            }
            return new Response(JSON.stringify({ answers }), { status: 200 });
          }
          return new Response(JSON.stringify({}), { status: 200 });
        }) as typeof fetch;

        const { rootTurn: c66Root } = compilerStore66.initNewSave({
          id: 't66_compiler_save',
          title: 'T66 编译器补查集成档',
          worldPackId: meta.id,
          presetId: DEFAULT_NATIVE_PRESET_ID,
          openingId: 'op_1',
          openingProse: '序幕正文。',
          initialState: initState,
        });
        const c66Turns: TurnRecord[] = [c66Root];
        const c66Memories: FloorMemoryRecord[] = [];
        for (let turnIndex = 1; turnIndex <= 10; turnIndex += 1) {
          const turn = compilerStore66.appendTurn({
            parentId: c66Turns[c66Turns.length - 1].id,
            userInput: `第${turnIndex}回行动`,
            actionIntent: null,
            proseText: `第${turnIndex}回正文：霜月密约记录。${turnIndex === 5 ? '此约永不更改。' : ''}`,
            directorSheet: null,
            activatedLoreIds: [],
            metrics: {},
          });
          c66Turns.push(turn);
          const summary = turnIndex === 5
            ? '目标第五回 霜月密约'
            : turnIndex >= 1 && turnIndex <= 3
              ? '普通旧事 霜月密约'
              : turnIndex === 8
                ? '普通低分第八回 霜月密约'
                : `无关旧事第${turnIndex}回 霜月密约`;
          c66Memories.push(compilerStore66.upsertFloorMemory({
            turnId: turn.id,
            turnIndex,
            eraDate: '新历元年',
            location: '雪原驿',
            summary,
            source: 'ai',
            presentEntities: ['沈砚'],
            mentionedEntities: [],
            locations: [],
            keyActions: [],
            exactQuotes: [],
            commitments: [],
            infoTransfers: [],
          }));
        }
        compilerStore66.appendL2Volume({
          volumeIndex: 1,
          fromTurnIndex: 6,
          toTurnIndex: 8,
          toTurnId: c66Turns[8].id,
          title: '霜月密约改约卷',
          summaryText: '[第8回] 霜月密约改约记录。',
        });
        const c66HeadId = c66Turns[10].id;
        const c66WindowIds = new Set([c66HeadId]);
        const c66L2 = filterQueryableL2Volumes({
          volumes: compilerStore66.getLineageL2Volumes(c66HeadId),
          windowStartTurnIndex: 10,
          deletedTurnIndexes: compilerStore66.getDeletedTurnIndexes(c66HeadId),
        });
        const c66BaseSelectedIds = new Set([
          c66Turns[1].id,
          c66Turns[2].id,
          c66Turns[3].id,
          c66Turns[5].id,
        ]);
        const c66JevScores = new Map<string, number>([
          [c66Turns[1].id, 0.66],
          [c66Turns[2].id, 0.66],
          [c66Turns[3].id, 0.66],
          [c66Turns[5].id, 0.60],
        ]);
        const runCompiler66 = async (planner: string) => {
          plannerResponse66 = planner;
          const compiled66 = await runPass0Compiler({
            worldPack: wp,
            meta,
            saveStore: compilerStore66,
            state: initState,
            lineageTurns: c66Turns,
            actionIntent: { text: '核对 霜月密约 改约进度' },
            l1WindowTurnIds: c66WindowIds,
            memoryRerankModeOverride: 'rrf_jev',
            queryRewriteModeOverride: 'off',
            routerProviderOverride: 'local_graph_fts',
          });
          return compiled66;
        };
        const runEscape66 = async (planner: string) => {
          plannerResponse66 = planner;
          return runAgenticEscapeHatch({
            saveStore: compilerStore66,
            headTurnId: c66HeadId,
            l1WindowTurnIds: c66WindowIds,
            userInput: '核对 霜月密约 改约进度',
            focusEntities: [],
            aliasGroups: probeAliasGroups,
            protagonistName: '沈砚',
            eraDate: '新历元年',
            location: '雪原驿',
            headTurnIndex: 10,
            l2Volumes: c66L2,
            round1Top5Failed: [],
            queryContext: '核对 霜月密约 改约进度',
            baseSelectedTurnIds: c66BaseSelectedIds,
            lowScoreTurnIds: new Set([c66Turns[4].id, c66Turns[6].id, c66Turns[7].id, c66Turns[8].id]),
            round1JevScores: c66JevScores,
            sanitizeForPrompt: (text) => text,
            signal: new AbortController().signal,
          });
        };
        const exactPlanner5 = JSON.stringify({
          probes: [{ tool: 'inspect_turn_range', fromTurn: 5, toTurn: 5, limit: 8 }],
        });
        const escaped5 = await runEscape66(exactPlanner5);
        assert.ok(
          escaped5.exactInspectTurnIds.has(c66Turns[5].id),
          'T66: 首轮已选低分回合经 inspect_turn_range 精确点读后 exactInspectTurnIds 必须保留第 5 回',
        );
        assert.equal(escaped5.recovered.length, 0, 'T66: 已选回合精确点读不得重复进入二轮 recovered');
        const compiled5 = await runCompiler66(exactPlanner5);
        assert.ok(
          compiled5.recalledMemories.some((memory) => memory.turnId === c66Turns[5].id),
          'T66: 首轮已选第 5 回必须保留在 recalledMemories',
        );
        assert.ok(
          compiled5.fullProseByTurnId.has(c66Turns[5].id),
          'T66: 首轮已选低分回合精确点读后必须提权进入 fullProseByTurnId',
        );
        assert.equal(
          compiled5.fullProseByTurnId.get(c66Turns[5].id)?.proseText.includes('此约永不更改'),
          true,
          'T66: 精确点读提权必须携带第 5 回无损原稿结尾',
        );

        const exactPlanner8 = JSON.stringify({
          probes: [{ tool: 'inspect_turn_range', fromTurn: 8, toTurn: 8, limit: 8 }],
        });
        const escaped8 = await runEscape66(exactPlanner8);
        assert.equal(escaped8.recovered.length, 0, 'T66: 二轮 Jev=0.20 的第 8 回必须被拒绝');
        assert.equal(
          escaped8.exactInspectTurnIds.has(c66Turns[8].id),
          false,
          'T66: 未通过二轮 Jev 门槛的第 8 回不得保留精确提权标记',
        );
        const compiled8 = await runCompiler66(exactPlanner8);
        assert.equal(
          compiled8.recalledMemories.some((memory) => memory.turnId === c66Turns[8].id),
          false,
          'T66: 二轮 Jev 拒绝的第 8 回绝不进入 recalledMemories',
        );
        assert.equal(
          compiled8.fullProseByTurnId.has(c66Turns[8].id),
          false,
          'T66: 二轮 Jev 拒绝的第 8 回绝不进入 fullProseByTurnId',
        );
        assert.ok(jevCallCount66 >= 2, 'T66: 首轮与逃生舱二轮均应执行 Jev 终审');
      } finally {
        globalThis.fetch = previousFetch66;
        if (previousSettings66) fs.writeFileSync(ENGINE_SETTINGS_PATH, previousSettings66);
        else fs.rmSync(ENGINE_SETTINGS_PATH, { force: true });
        updateRetrievalConfig(previousRetrieval66, false);
        invalidateEngineConfigCache();
      }
      console.log('✅ T66 卷宗索引 Top 6 / 主角隔离 / 触发盲区修复 / 窄范围原稿直取 / 滑窗与抹除过滤 / 单行摘录 / 头尾目录保底 / 精确点读提权与负例 PASSED');

      // T67: Copilot 有界多跳闭环与中断安全
      const settingsExisted67 = fs.existsSync(ENGINE_SETTINGS_PATH);
      const previousSettings67 = settingsExisted67 ? fs.readFileSync(ENGINE_SETTINGS_PATH) : null;
      const previousFetch67 = globalThis.fetch;
      const previousRetrieval67 = getEngineConfig().retrieval;
      const makeAnthropicSse67 = (text: string) => {
        const encoder = new TextEncoder();
        const stream = new ReadableStream({
          start(controller) {
            controller.enqueue(encoder.encode(
              `event: content_block_delta\ndata: ${JSON.stringify({
                type: 'content_block_delta',
                delta: { type: 'text_delta', text },
              })}\n\n`,
            ));
            controller.enqueue(encoder.encode(
              `event: message_delta\ndata: ${JSON.stringify({ type: 'message_delta', delta: { stop_reason: 'end_turn' } })}\n\n` +
                `event: message_stop\ndata: ${JSON.stringify({ type: 'message_stop' })}\n\n`,
            ));
            controller.close();
          },
        });
        return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
      };
      let plannerCalls67 = 0;
      let jevCalls67 = 0;
      let logicCalls67 = 0;
      let plannerQueue67: string[] = [];
      let jevScores67: number[] = [];
      let abortController67: AbortController | null = null;
      const stepSearch = JSON.stringify({ tool: 'search_volumes', query: '紫晶密约', limit: 4 });
      const stepRead5 = JSON.stringify({ tool: 'read_turn_prose', turnIndex: 5, radius: 0 });
      const stepDone = JSON.stringify({ done: true });
      try {
        updateEngineSettings({
          models: {
            fastRewrite: {
              apiKey: 'test-key',
              baseUrl: 'https://fast.invalid/v1/chat/completions',
              model: 'fast-model',
              protocol: 'openai_chat',
              disableThinking: true,
            },
            jev: {
              apiKey: 'test-key',
              baseUrl: 'https://jev.invalid/v1/systemone',
              model: 'jev-test',
            },
          },
        }, true);
        globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
          const url = String(input);
          if (url.includes('fast.invalid')) {
            plannerCalls67 += 1;
            const raw = plannerQueue67.shift();
            if (raw === '__ABORT__') {
              return await new Promise<Response>((_resolve, reject) => {
                const signal = init?.signal;
                if (signal?.aborted) {
                  reject(new Error('aborted'));
                  return;
                }
                signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
                setTimeout(() => abortController67?.abort(), 20);
              });
            }
            if (raw === undefined) throw new Error('unexpected planner call');
            return new Response(JSON.stringify({
              choices: [{ message: { content: raw } }],
              usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
            }), { status: 200 });
          }
          if (url.includes('jev.invalid')) {
            jevCalls67 += 1;
            const body = JSON.parse(String(init?.body || '{}')) as {
              questions?: Record<string, unknown>;
            };
            const keys = Object.keys(body.questions || {});
            const answers = Object.fromEntries(
              keys.map((key, index) => [key, { noul: jevScores67[index] ?? 0.2 }]),
            );
            return new Response(JSON.stringify({ answers }), { status: 200 });
          }
          if (url.includes('logic.invalid')) {
            logicCalls67 += 1;
            return makeAnthropicSse67('（测试回答：紫晶密约原话已核对。）');
          }
          return new Response(JSON.stringify({}), { status: 200 });
        }) as typeof fetch;

        const runProbeForTest = async (options: {
          planner: string[];
          jevScores?: number[];
          question?: string;
          headTurnId?: string;
          deepPass0?: boolean;
          signal?: AbortSignal;
        }) => {
          plannerQueue67 = [...options.planner];
          jevScores67 = options.jevScores || [0.9];
          const before = plannerCalls67;
          const result = await runCopilotMultiHopProbe({
            saveStore: probeStore,
            headTurnId: options.headTurnId ?? probeHeadTurnId,
            l1WindowTurnIds: probeWindowIds,
            aliasGroups: probeAliasGroups,
            protagonistName: '沈砚',
            sanitizeForPrompt: (text) => text,
            windowStartTurnIndex: 11,
            question: options.question ?? '第5回的紫晶密约原话是什么？',
            focusEntities: ['陆青'],
            signal: options.signal ?? new AbortController().signal,
            deepPass0: options.deepPass0,
          });
          return { result, plannerDelta: plannerCalls67 - before };
        };

        assert.equal(MAX_HOPS, 3, 'T67: MAX_HOPS 必须固定为 3');
        assert.equal(CopilotProbeStepSchema.safeParse({ tool: 'read_turn_prose', turnIndex: 1 }).success, true, 'T67: 合法工具步骤必须通过 Schema');
        assert.equal(CopilotProbeStepSchema.safeParse({ tool: 'read_turn_prose', turnIndex: 0 }).success, false, 'T67: 第 0 回读取步骤必须被 Schema 拒绝');

        const directFlow = await runProbeForTest({ planner: [stepSearch, stepRead5, stepDone] });
        assert.equal(directFlow.result.hops, 2, 'T67: search_volumes → read_turn_prose 应在 2 跳后 done 终止');
        assert.equal(directFlow.result.degraded, false, 'T67: 正常多跳不得降级');
        assert.equal(directFlow.plannerDelta, 3, 'T67: 2 跳 + 提前 done 共调用规划器 3 次');
        assert.ok(directFlow.result.recovered.some((memory) => memory.turnId === probeTurns[5].id), 'T67: read_turn_prose 必须直提目标记忆');
        assert.ok(
          directFlow.result.fullProseByTurnId.get(probeTurns[5].id)?.proseText.includes('紫晶密约第5回原话'),
          'T67: 必须携带无损原稿证据',
        );
        assert.ok(
          (directFlow.result.fullProseByTurnId.get(probeTurns[5].id)?.proseText.length ?? 0) <= 6000,
          'T67: 单回原稿不得超过 6000 字',
        );

        const baseCompiled67 = makeMinimalCompiled();
        const mergedCompiled67 = {
          ...baseCompiled67,
          recalledMemories: directFlow.result.recovered,
          fullProseByTurnId: directFlow.result.fullProseByTurnId,
          proseSnippetsByTurnId: directFlow.result.proseSnippetsByTurnId,
        };
        const basePrompt67 = assembleCopilotPrompt({
          meta,
          constantEntities: [],
          preset,
          state: initState,
          l2Volumes: probeStore.getLineageL2Volumes(probeHeadTurnId),
          windowTurns: [probeTurns[11], probeTurns[12]],
          compiled: baseCompiled67,
          history: [],
          question: '第5回的紫晶密约原话是什么？',
        });
        const mergedPrompt67 = assembleCopilotPrompt({
          meta,
          constantEntities: [],
          preset,
          state: initState,
          l2Volumes: probeStore.getLineageL2Volumes(probeHeadTurnId),
          windowTurns: [probeTurns[11], probeTurns[12]],
          compiled: mergedCompiled67,
          history: [],
          question: '第5回的紫晶密约原话是什么？',
        });
        assert.ok(mergedPrompt67.systemBlocks.length >= 3, 'T67: Copilot 必须保持前三个系统块');
        assert.deepEqual(
          mergedPrompt67.systemBlocks.slice(0, 3),
          basePrompt67.systemBlocks.slice(0, 3),
          'T67: 多跳取证不得污染 systemBlocks[0..2]',
        );
        const mergedMessageText = JSON.stringify(mergedPrompt67.messages);
        assert.ok(
          mergedMessageText.includes('<recalled_history>') && mergedMessageText.includes('紫晶密约第5回原话'),
          'T67: 原稿必须进入动态 <recalled_history>',
        );
        assert.equal(
          JSON.stringify(basePrompt67.messages).includes('紫晶密约第5回原话'),
          false,
          'T67: 未注入前不得凭空出现原稿',
        );

        const maxRun = await runProbeForTest({
          planner: [
            JSON.stringify({ tool: 'read_turn_prose', turnIndex: 1 }),
            JSON.stringify({ tool: 'read_turn_prose', turnIndex: 2 }),
            JSON.stringify({ tool: 'read_turn_prose', turnIndex: 3 }),
          ],
        });
        assert.equal(maxRun.result.hops, MAX_HOPS, 'T67: 必须达到 MAX_HOPS=3 后强制止步');
        assert.equal(maxRun.plannerDelta, 3, 'T67: 3 跳上限内不得发起第 4 次规划调用');
        assert.equal(maxRun.result.recovered.length, 3, 'T67: 3 跳直读必须聚合 3 个回合');

        const deduped = await runProbeForTest({ planner: [stepRead5, stepRead5, stepDone] });
        assert.equal(deduped.result.hops, 1, 'T67: 同轮重复探针必须自动去重');
        assert.equal(deduped.plannerDelta, 3, 'T67: 去重不得吞掉提前 done 的规划回合');
        assert.equal(deduped.result.recovered.length, 1, 'T67: 重复读取同一回合只能恢复一次');

        const cross1 = await runProbeForTest({ planner: [stepRead5, stepDone], question: '第一次提问' });
        const cross2 = await runProbeForTest({ planner: [stepRead5, stepDone], question: '第二次提问' });
        assert.equal(cross1.result.recovered.length, 1, 'T67: 第一次提问必须可读目标回合');
        assert.equal(cross2.result.recovered.length, 1, 'T67: 跨提问同一回合不得有冷却限制');

        const jevCandidate = await runProbeForTest({
          planner: [
            JSON.stringify({ tool: 'grep_prose', groups: [['霜月盟誓']], turnRange: [1, 5], limit: 6 }),
            stepDone,
          ],
          jevScores: [0.9, 0.2],
        });
        assert.equal(jevCalls67 >= 1, true, 'T67: 非直读候选必须走单批 Jev 终审');
        assert.deepEqual(
          jevCandidate.result.recovered.map((memory) => memory.turnId),
          [probeTurns[3].id],
          'T67: Jev 只允许 >=0.55 的候选进入上下文',
        );
        assert.equal(jevCandidate.result.fullProseByTurnId.size, 0, 'T67: Jev 恢复必须保留片段模式');
        assert.ok(
          (jevCandidate.result.proseSnippetsByTurnId.get(probeTurns[3].id) || []).length > 0,
          'T67: Jev 恢复必须携带聚焦片段',
        );

        for (const forbiddenTurn of [
          { label: 'user_deleted', turnIndex: 6 },
          { label: 'L1 滑窗', turnIndex: 11 },
          { label: '未来回合', turnIndex: 13 },
        ]) {
          const denied = await runProbeForTest({
            planner: [
              JSON.stringify({ tool: 'read_turn_prose', turnIndex: forbiddenTurn.turnIndex }),
              stepDone,
            ],
          });
          assert.equal(denied.result.recovered.length, 0, `T67: ${forbiddenTurn.label}必须零泄露`);
          assert.equal(denied.result.fullProseByTurnId.size, 0, `T67: ${forbiddenTurn.label}不得产生原稿`);
        }

        const skipped = await runProbeForTest({ planner: [stepRead5], deepPass0: false });
        assert.equal(skipped.plannerDelta, 0, 'T67: deepPass0=false 时不得发起任何规划调用');
        assert.equal(skipped.result.hops, 0, 'T67: deepPass0=false 时必须 0 跳');
        assert.equal(skipped.result.degraded, false, 'T67: deepPass0=false 是未触发而非降级');

        updateEngineSettings({
          models: { fastRewrite: { apiKey: 'test-key', model: 'step-5', disableThinking: false } },
        }, true);
        const heavy = await runProbeForTest({ planner: [stepRead5] });
        assert.equal(heavy.plannerDelta, 0, 'T67: 思考模型 fastRewrite 时不得发起规划调用');
        assert.equal(heavy.result.degraded, true, 'T67: 思考模型 fastRewrite 必须优雅降级');
        assert.equal(heavy.result.error, 'fast_rewrite_unavailable', 'T67: 思考模型不得回退 logic');
        updateEngineSettings({
          models: { fastRewrite: { apiKey: 'test-key', model: 'fast-model', disableThinking: true } },
        }, true);

        const badPlan = await runProbeForTest({ planner: ['not-json'] });
        assert.equal(badPlan.result.degraded, true, 'T67: 规划器解析异常必须优雅降级');
        assert.equal(badPlan.result.error, 'invalid_probe_plan', 'T67: 非法 JSON 必须挂上解析失败标记');
        assert.equal(badPlan.result.hops, 0, 'T67: 解析异常不得执行伪工具');

        const abortController = new AbortController();
        abortController67 = abortController;
        const aborted = await runProbeForTest({ planner: ['__ABORT__'], signal: abortController.signal });
        assert.equal(aborted.result.degraded, true, 'T67: 中途 AbortSignal 必须优雅降级');
        assert.equal(aborted.result.hops, 0, 'T67: 中止时不得记录伪完成跳数');
        abortController67 = null;
        assert.equal(logicCalls67, 0, 'T67: Copilot 深度考据全程不得回退 logic');

        // 补-01: 规划器宽容解析（done.reason / null 可选键 / limit 钳位），真正非法仍拒绝
        const tolerantDone = await runProbeForTest({
          planner: [JSON.stringify({ done: true, reason: '证据已齐' })],
        });
        assert.equal(tolerantDone.result.degraded, false, 'T67: done.reason 必须被宽容接受');
        assert.equal(tolerantDone.result.hops, 0);
        const tolerantGrep = await runProbeForTest({
          planner: [
            JSON.stringify({ tool: 'grep_prose', groups: [['霜月盟誓']], turnRange: null, limit: 12 }),
            stepDone,
          ],
          jevScores: [0.9],
        });
        assert.equal(tolerantGrep.result.degraded, false, 'T67: grep_prose 的 null turnRange 与超限 limit 必须归一化');
        assert.equal(tolerantGrep.result.hops, 1);
        const tolerantRadius = await runProbeForTest({
          planner: [JSON.stringify({ tool: 'read_turn_prose', turnIndex: 5, radius: null }), stepDone],
        });
        assert.equal(tolerantRadius.result.degraded, false, 'T67: read_turn_prose 的 null radius 必须被忽略');
        assert.ok(
          tolerantRadius.result.recovered.some((memory) => memory.turnId === probeTurns[5].id),
          'T67: radius=null 归一化后必须正常直读第 5 回',
        );
        const toolWithDone = await runProbeForTest({
          planner: [JSON.stringify({ tool: 'read_turn_prose', turnIndex: 5, done: true, reason: '读完这回即可结束' })],
        });
        assert.equal(toolWithDone.result.degraded, false, 'T67: 带 done=true 的末跳工具调用不得降级');
        assert.equal(toolWithDone.result.hops, 1, 'T67: 带 done=true 的工具调用必须先执行再终止');
        assert.equal(toolWithDone.plannerDelta, 1, 'T67: 带 done=true 执行后不得再发起下一跳规划');
        assert.ok(
          toolWithDone.result.recovered.some((memory) => memory.turnId === probeTurns[5].id),
          'T67: 带 done=true 的工具调用必须真正取回目标回合证据',
        );
        const invalidTurnZero = await runProbeForTest({
          planner: [JSON.stringify({ tool: 'read_turn_prose', turnIndex: 0 })],
        });
        assert.equal(invalidTurnZero.result.degraded, true, 'T67: turnIndex=0 必须仍被严格拒绝');
        assert.equal(invalidTurnZero.result.hops, 0);
        const unknownTool = await runProbeForTest({ planner: [JSON.stringify({ tool: 'bogus_tool' })] });
        assert.equal(unknownTool.result.degraded, true, 'T67: 未知工具名必须仍被严格拒绝');

        // 补-02: search_volumes 复用命中行摘要，700 字四节长卷宗第 550 字处线索不得被 420 字硬截丢失
        const searchStore67 = new SaveStore(path.join(tmpDir, 't67_search.sqlite'));
        openStores.push(searchStore67);
        const { rootTurn: searchRoot67 } = searchStore67.initNewSave({
          id: 't67_search_save', title: 'T67 长卷宗检索档', worldPackId: meta.id,
          presetId: DEFAULT_NATIVE_PRESET_ID, openingId: 'op_1', openingProse: '序幕正文。', initialState: initState,
        });
        let searchParent67 = searchRoot67;
        const searchTurns67: TurnRecord[] = [searchRoot67];
        for (let turnIndex = 1; turnIndex <= 5; turnIndex += 1) {
          const turn = searchStore67.appendTurn({
            parentId: searchParent67.id, userInput: `第${turnIndex}回行动`, actionIntent: null,
            proseText: `第${turnIndex}回正文。`, directorSheet: null, activatedLoreIds: [], metrics: {},
          });
          searchParent67 = turn;
          searchTurns67.push(turn);
        }
        const longVolumePrefix = '【剧情与转折】' + '甲'.repeat(528);
        const longVolumeSummary =
          longVolumePrefix + '[第5回] 紫晶密约改约线索：西桥旧约已改。' + '【未解伏笔与约定】' + '乙'.repeat(60);
        searchStore67.appendL2Volume({
          volumeIndex: 1, fromTurnIndex: 1, toTurnIndex: 5, toTurnId: searchTurns67[5].id,
          title: '四节长卷宗', summaryText: longVolumeSummary,
        });
        const searchToolResult67 = executeCopilotProbeTool({
          saveStore: searchStore67,
          headTurnId: searchTurns67[5].id,
          l1WindowTurnIds: new Set(),
          aliasGroups: probeAliasGroups,
          protagonistName: '沈砚',
          sanitizeForPrompt: (text) => text,
          step: { tool: 'search_volumes', query: '紫晶密约改约线索', limit: 4 },
        });
        assert.ok(
          searchToolResult67.observation.includes('紫晶密约改约线索') &&
            searchToolResult67.observation.includes('[第5回]'),
          'T67: search_volumes 必须保留长卷宗第 550 字处的命中线索与 [第5回] 锚点',
        );

        // 02/08 公共长档夹具：第 5 回 >6500 字（尾句含独有暗号），第 6 回为当前 HEAD
        const longStore67 = new SaveStore(path.join(tmpDir, 't67_long.sqlite'));
        openStores.push(longStore67);
        const { rootTurn: longRoot67 } = longStore67.initNewSave({
          id: 't67_long_save', title: 'T67 长回合合并档', worldPackId: meta.id,
          presetId: DEFAULT_NATIVE_PRESET_ID, openingId: 'op_1', openingProse: '序幕正文。', initialState: initState,
        });
        const longTurns67: TurnRecord[] = [longRoot67];
        const longMemories67 = new Map<number, FloorMemoryRecord>();
        const longProseTailSecret = '尾句独有暗号：琥珀灯塔永不熄。';
        const longProse67 =
          '长回合开篇：第5回完整无损原稿。' +
          '漫长正文推演。'.repeat(1000) +
          longProseTailSecret;
        assert.ok(longProse67.length > 6500, 'T67: 长回合夹具必须超过 6500 字');
        for (let turnIndex = 1; turnIndex <= 6; turnIndex += 1) {
          const proseText = turnIndex === 5 ? longProse67 : `第${turnIndex}回常规正文。`;
          const turn = longStore67.appendTurn({
            parentId: longTurns67[longTurns67.length - 1].id,
            userInput: `第${turnIndex}回行动`,
            actionIntent: null,
            proseText,
            directorSheet: null,
            activatedLoreIds: [],
            metrics: {},
          });
          longTurns67.push(turn);
          const memory = longStore67.upsertFloorMemory({
            turnId: turn.id, turnIndex, eraDate: '新历元年', location: '雪原驿',
            summary: turnIndex === 5 ? '长回合旧事摘要' : `第${turnIndex}回摘要`, source: 'ai',
            presentEntities: ['沈砚'], mentionedEntities: [], locations: [],
            keyActions: [], exactQuotes: [], commitments: [], infoTransfers: [],
          });
          longMemories67.set(turnIndex, memory);
        }
        const longHead67 = longTurns67[6];
        const longWindow67 = new Set([longHead67.id]);
        const runLongProbe = async (planner: string[]) => {
          plannerQueue67 = [...planner];
          jevScores67 = [0.9];
          return runCopilotMultiHopProbe({
            saveStore: longStore67,
            headTurnId: longHead67.id,
            l1WindowTurnIds: longWindow67,
            aliasGroups: probeAliasGroups,
            protagonistName: '沈砚',
            sanitizeForPrompt: (text) => text,
            windowStartTurnIndex: 6,
            question: '第5回的尾句暗号是什么？',
            signal: new AbortController().signal,
          });
        };

        const truncatedRead = await runLongProbe([
          JSON.stringify({ tool: 'read_turn_prose', turnIndex: 5 }),
          stepDone,
        ]);
        assert.equal(truncatedRead.degraded, false, 'T67: 超长回合直读不得降级');
        assert.equal(
          truncatedRead.fullProseByTurnId.has(longTurns67[5].id),
          false,
          'T67: 超 6000 字直读不得伪装为 full_prose 完整无损全文',
        );
        const truncatedSnippets = truncatedRead.proseSnippetsByTurnId.get(longTurns67[5].id) || [];
        assert.ok(
          truncatedSnippets.some((snippet) => snippet.includes('未含后半段') && snippet.includes('直读工具仅截取前')),
          'T67: 超 6000 字直读必须显式附带截断说明',
        );
        assert.ok(
          truncatedSnippets.every((snippet) => !snippet.includes(longProseTailSecret)),
          'T67: 截断摘录不得声称包含被截掉的尾句',
        );
        const truncatedCompiled = makeMinimalCompiled();
        const truncatedImproved = mergeCopilotDeepProbeEvidence(truncatedCompiled, truncatedRead);
        assert.equal(truncatedImproved, 1, 'T67: 新读超长回合必须计为 1 条新证据');
        const truncatedPrompt = assembleCopilotPrompt({
          meta, constantEntities: [], preset, state: initState,
          l2Volumes: longStore67.getLineageL2Volumes(longHead67.id),
          windowTurns: [longHead67], compiled: truncatedCompiled, history: [],
          question: '第5回的尾句暗号是什么？',
        });
        const truncatedPromptText = JSON.stringify(truncatedPrompt.messages);
        assert.ok(
          truncatedPromptText.includes('未含后半段') && truncatedPromptText.includes('直读工具仅截取前'),
          'T67: 新直读超 6000 字进入 <recalled_history> 时必须带显式截断说明',
        );

        // 02: Pass 0 已有完整无损长回合时，合并多跳较短正文不得覆盖丢失尾句
        const compiledWithFull67 = makeMinimalCompiled();
        compiledWithFull67.recalledMemories = [longMemories67.get(5)!];
        compiledWithFull67.fullProseByTurnId.set(longTurns67[5].id, {
          userInput: '第5回行动',
          proseText: longProse67,
        });
        const cappedProbe = {
          ...truncatedRead,
          recovered: [longMemories67.get(5)!],
          fullProseByTurnId: new Map([[longTurns67[5].id, {
            userInput: '第5回行动',
            proseText: longProse67.slice(0, 6000),
          }]]),
          proseSnippetsByTurnId: new Map<string, string[]>(),
        };
        const improvedAlreadyFull = mergeCopilotDeepProbeEvidence(compiledWithFull67, cappedProbe);
        assert.equal(improvedAlreadyFull, 0, 'T67: 仅命中 Pass 0 已含全文的回合不得虚记 deepProbeRecovered');
        assert.equal(
          compiledWithFull67.fullProseByTurnId.get(longTurns67[5].id)?.proseText.length,
          longProse67.length,
          'T67: 多跳较短正文不得覆盖 Pass 0 完整无损全文',
        );
        const mergedFullPrompt = assembleCopilotPrompt({
          meta, constantEntities: [], preset, state: initState,
          l2Volumes: longStore67.getLineageL2Volumes(longHead67.id),
          windowTurns: [longHead67], compiled: compiledWithFull67, history: [],
          question: '第5回的尾句暗号是什么？',
        });
        assert.ok(
          JSON.stringify(mergedFullPrompt.messages).includes(longProseTailSecret),
          'T67: 合并后最终 <recalled_history> 必须完整保留 Pass 0 无损长篇尾句',
        );

        // 08: 连续两跳 radius=1 时先去重已直读回合，不得提前耗尽 4 回配额漏读第 4 回
        const radiusFlow = await runLongProbe([
          JSON.stringify({ tool: 'read_turn_prose', turnIndex: 2, radius: 1 }),
          JSON.stringify({ tool: 'read_turn_prose', turnIndex: 3, radius: 1 }),
          stepDone,
        ]);
        assert.equal(radiusFlow.hops, 2, 'T67: 两跳 radius 读取应依次执行');
        const radiusTurnIndexes = [...radiusFlow.fullProseByTurnId.keys()]
          .map((turnId) => longTurns67.find((turn) => turn.id === turnId)?.turnIndex ?? -1)
          .sort((a, b) => a - b);
        assert.deepEqual(
          radiusTurnIndexes,
          [1, 2, 3, 4],
          'T67: 重叠 radius=1 连读必须先过滤已读回合，精准读满 4 个不重复回合（含第 4 回）',
        );

        // 补-03: fastRewrite 为思考模型/空 Key 时不得发 deep_probing，也不得落盘 deepProbe 元信息
        updateEngineSettings({
          models: {
            logic: {
              apiKey: 'test-key',
              baseUrl: 'https://logic.invalid/v1/messages',
              model: 'logic-test',
              protocol: 'anthropic_messages',
            },
            fastRewrite: {
              apiKey: 'test-key',
              baseUrl: 'https://fast.invalid/v1/chat/completions',
              model: 'step-5',
              protocol: 'openai_chat',
              disableThinking: false,
            },
            embedding: { clearApiKey: true },
          },
        }, true);
        updateRetrievalConfig({
          ...getEngineConfig().retrieval,
          enableAgenticEscapeHatch: true,
          smallPoolDirectJevLimit: 8,
          memoryRerankMode: 'rrf_jev',
          queryRewriteMode: 'off',
          enableGraphPpr: false,
        }, false);
        const topic67 = probeStore.createCopilotTopic({ title: 'T67 深度考据状态', anchorTurnId: probeHeadTurnId });
        const heavyStatuses67: string[] = [];
        const heavyTurn67 = await runCopilotTurn({
          saveStore: probeStore,
          worldPack: wp,
          presetEngine,
          topicId: topic67.id,
          question: '第5回的紫晶密约原话是什么？',
          history: [],
          persona: 'companion',
          unlockHiddenLore: false,
          deepPass0: true,
          signal: new AbortController().signal,
          onStatus: (stage) => heavyStatuses67.push(stage),
          onDelta: () => undefined,
        });
        assert.equal(
          heavyStatuses67.includes('deep_probing'),
          false,
          'T67: fastRewrite 复用思考模型时不得发送 deep_probing 状态',
        );
        assert.ok(heavyTurn67.assistantMessage.meta?.context, 'T67: Copilot 回复应记录正文 context 元信息');
        assert.equal(
          heavyTurn67.assistantMessage.meta?.context?.deepProbeHops,
          undefined,
          'T67: fastRewrite 不可用时 meta.context 必须省略 deepProbe* 字段',
        );
        updateEngineSettings({
          models: {
            fastRewrite: { clearApiKey: true, baseUrl: 'https://fast.invalid/v1/chat/completions', model: 'fast-model', protocol: 'openai_chat', disableThinking: true },
          },
        }, true);
        const emptyKeyStatuses67: string[] = [];
        const emptyKeyTurn67 = await runCopilotTurn({
          saveStore: probeStore,
          worldPack: wp,
          presetEngine,
          topicId: topic67.id,
          question: '再核对一次第5回原话。',
          history: [],
          persona: 'companion',
          unlockHiddenLore: false,
          deepPass0: true,
          signal: new AbortController().signal,
          onStatus: (stage) => emptyKeyStatuses67.push(stage),
          onDelta: () => undefined,
        });
        assert.equal(
          emptyKeyStatuses67.includes('deep_probing'),
          false,
          'T67: fastRewrite 空 Key 时不得发送 deep_probing 状态',
        );
        assert.ok(emptyKeyTurn67.assistantMessage.meta?.context, 'T67: Copilot 回复应记录正文 context 元信息');
        assert.equal(
          emptyKeyTurn67.assistantMessage.meta?.context?.deepProbeHops,
          undefined,
          'T67: fastRewrite 空 Key 时 meta.context 必须省略 deepProbe* 字段',
        );
        console.log('✅ T67 Copilot 多跳 / 原稿注入 / MAX_HOPS / 去重 / 冷却 / 中断降级 / 规划器宽容 / 长卷宗 / 长回合合并与截断 / radius 配额 / deep_probing 门控 PASSED');
      } finally {
        globalThis.fetch = previousFetch67;
        if (previousSettings67) fs.writeFileSync(ENGINE_SETTINGS_PATH, previousSettings67);
        else fs.rmSync(ENGINE_SETTINGS_PATH, { force: true });
        updateRetrievalConfig(previousRetrieval67, false);
        invalidateEngineConfigCache();
      }
    }

    // ==================== T68: 主笔窗口上限配置往返、清空与 /inspect 集成 ====================
    {
      const root68 = path.join(tmpDir, 't68_app');
      const dirs68 = ['worldpacks', 'saves', 'presets', 'assets', 'tmp'].map((name) => path.join(root68, name));
      for (const dir of dirs68) fs.mkdirSync(dir, { recursive: true });
      const meta68 = makeGenericMeta(false);
      meta68.id = 'wp_t68';
      const state68 = makeGenericState('雪原驿');
      const wp68 = seedWorldPack(
        path.join(dirs68[0], `${meta68.id}.worldpack.sqlite`),
        meta68,
        state68,
        [],
        [],
        [{ scenarioId: 'scenario_default', id: 'op68', title: '序幕', description: 'd', content: '序幕正文。', initialLocation: '雪原驿' }],
      );
      wp68.close();
      const ctx68 = createAppContext({
        savesDir: dirs68[1],
        worldPacksDir: dirs68[0],
        presetsDir: dirs68[2],
        assetsDir: dirs68[3],
        tmpDir: dirs68[4],
        aftermathQueue: new AftermathQueueManager(),
        coordinator: new SaveMutationCoordinator(),
        skipProcessHooks: true,
      });
      const settingsExisted68 = fs.existsSync(ENGINE_SETTINGS_PATH);
      const previousSettings68 = settingsExisted68 ? fs.readFileSync(ENGINE_SETTINGS_PATH) : null;
      const previousEnv68 = process.env.WRITER_CONTEXT_WINDOW_TOKENS;
      let store68: SaveStore | null = null;
      try {
        const create68 = await ctx68.app.request('/api/saves', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ worldPackId: meta68.id, openingId: 'op68', title: 'T68 缓存诊断' }),
        });
        assert.equal(create68.status, 200, 'T68: 测试存档必须创建成功');
        const created68 = await create68.json() as {
          meta: { id: string; headTurnId: string };
          turns: TurnRecord[];
        };
        store68 = new SaveStore(path.join(dirs68[1], `${created68.meta.id}.sqlite`));
        const t1 = store68.appendTurn({
          parentId: created68.turns[0].id,
          userInput: '调查旧港账本',
          actionIntent: null,
          proseText: '林栖翻开旧港账本。',
          directorSheet: null,
          activatedLoreIds: [],
          metrics: {},
        });
        const t2 = store68.appendTurn({
          parentId: t1.id,
          userInput: '核对第2回线索',
          actionIntent: null,
          proseText: '账本第二页出现改约线索。',
          directorSheet: null,
          activatedLoreIds: [],
          metrics: {},
        });
        const cold68 = makeInspectSegment('L0_cold', 'L0 极冷前缀', '冷区规则', { cacheControl: true });
        const l1u1 = makeInspectSegment('L1_window', 'L1 第1回 · 玩家行动', '<player_action turn="1">调查</player_action>', { role: 'user', turnIndex: 1 });
        const l1a1 = makeInspectSegment('L1_window', 'L1 第1回 · 正文', '林栖翻开旧港账本。', { role: 'assistant', turnIndex: 1 });
        const l1u2 = makeInspectSegment('L1_window', 'L1 第2回 · 玩家行动', '<player_action turn="2">核对</player_action>', { role: 'user', turnIndex: 2 });
        const l1a2 = makeInspectSegment('L1_window', 'L1 第2回 · 正文', '账本第二页出现改约线索。', { role: 'assistant', turnIndex: 2 });
        const l2Old = makeInspectSegment('L2_hot', 'L2 第1回 · 热区', '<turn_context>旧热区</turn_context>', { role: 'user', turnIndex: 1 });
        const l2New = makeInspectSegment('L2_hot', 'L2 第2回 · 热区', '<turn_context>新热区</turn_context>', { role: 'user', turnIndex: 2 });
        store68.saveTurnInspectSnapshot(t1.id, makeInspectSnapshot({
          turnId: t1.id,
          turnIndex: 1,
          segments: [cold68, l1u1, l1a1, l2Old],
          inputTokens: 500,
          cacheReadTokens: 300,
          outputTokens: 20,
        }));
        store68.saveTurnInspectSnapshot(t2.id, makeInspectSnapshot({
          turnId: t2.id,
          turnIndex: 2,
          segments: [cold68, l1u1, l1a1, l1u2, l1a2, l2New],
          inputTokens: 500,
          cacheReadTokens: 300,
          outputTokens: 20,
        }));

        const request68 = (urlPath: string, init?: RequestInit) => ctx68.app.request(urlPath, {
          headers: { 'content-type': 'application/json', ...(init?.headers || {}) },
          ...init,
        });
        for (const invalidValue of [100, -1, 1.5, '200k']) {
          const invalidRes = await request68('/api/settings', {
            method: 'PATCH',
            body: JSON.stringify({ models: { writer: { contextWindowTokens: invalidValue } } }),
          });
          assert.equal(invalidRes.status, 400, `T68: 非法窗口值 ${JSON.stringify(invalidValue)} 必须返回 400`);
        }
        const nonWriterRes = await request68('/api/settings', {
          method: 'PATCH',
          body: JSON.stringify({ models: { logic: { contextWindowTokens: 200000 } } }),
        });
        assert.equal(nonWriterRes.status, 400, 'T68: 非 writer 通道传窗口上限必须返回 400');

        const setRes68 = await request68('/api/settings', {
          method: 'PATCH',
          body: JSON.stringify({ models: { writer: { contextWindowTokens: 200000 } } }),
        });
        assert.equal(setRes68.status, 200, 'T68: 合法 writer 窗口上限必须可保存');
        const setBody68 = await setRes68.json() as { models: { writer: { contextWindowTokens?: number } } };
        assert.equal(setBody68.models.writer.contextWindowTokens, 200000, 'T68: PATCH 响应必须回传新窗口上限');
        const settings68 = await (await request68('/api/settings')).json() as {
          models: { writer: { contextWindowTokens?: number } };
        };
        assert.equal(settings68.models.writer.contextWindowTokens, 200000, 'T68: GET /api/settings 必须读回窗口上限');
        const health68 = await (await request68('/api/health')).json() as {
          engine: string;
          models: { writer: { contextWindowTokens?: number } };
        };
        assert.ok(health68.engine.includes('v0.17.0'), 'T68: 引擎版本必须收口到 v0.17.0');
        assert.equal(health68.models.writer.contextWindowTokens, 200000, 'T68: /api/health 必须暴露当前窗口上限');

        const inspect68 = await request68(`/api/saves/${created68.meta.id}/turns/${t2.id}/inspect`);
        assert.equal(inspect68.status, 200, 'T68: /inspect 必须可读取真实快照');
        const inspectBody68 = await inspect68.json() as {
          available: boolean;
          cacheDiff: { category: string; previousTurnId?: string; breakPoint: unknown } | null;
          writerContextWindowTokens: number | null;
        };
        assert.equal(inspectBody68.available, true, 'T68: /inspect 必须返回 available=true');
        assert.equal(inspectBody68.cacheDiff?.previousTurnId, t1.id, 'T68: cacheDiff 必须绑定真实父快照');
        assert.equal(inspectBody68.cacheDiff?.category, 'normal_append', 'T68: /inspect 必须返回真实缓存分类');
        assert.equal(inspectBody68.cacheDiff?.breakPoint, null, 'T68: 正常续写断层定位必须为 null');
        assert.equal(inspectBody68.writerContextWindowTokens, 200000, 'T68: /inspect 必须回传当前窗口上限');

        const fileBeforeTest68 = fs.readFileSync(ENGINE_SETTINGS_PATH);
        const validProbe68 = await request68('/api/settings/test-models', {
          method: 'POST',
          body: JSON.stringify({
            target: 'writer',
            draftModels: { writer: { contextWindowTokens: 300000, clearApiKey: true } },
          }),
        });
        assert.equal(validProbe68.status, 200, 'T68: draftModels 携带 contextWindowTokens 不得触发 strict 400');
        const fileAfterTest68 = fs.readFileSync(ENGINE_SETTINGS_PATH);
        assert.equal(fileAfterTest68.equals(fileBeforeTest68), true, 'T68: test-models 草稿探测必须零落盘');
        const invalidDraft68 = await request68('/api/settings/test-models', {
          method: 'POST',
          body: JSON.stringify({
            target: 'writer',
            draftModels: { writer: { contextWindowTokens: '200k', clearApiKey: true } },
          }),
        });
        assert.equal(invalidDraft68.status, 400, 'T68: test-models 非法草稿窗口值必须返回 400');
        const nonWriterDraft68 = await request68('/api/settings/test-models', {
          method: 'POST',
          body: JSON.stringify({
            target: 'logic',
            draftModels: { logic: { contextWindowTokens: 200000, clearApiKey: true } },
          }),
        });
        assert.equal(nonWriterDraft68.status, 400, 'T68: test-models 非 writer 通道携带窗口字段必须与 PATCH 一致返回 400');
        const nonWriterClearDraft68 = await request68('/api/settings/test-models', {
          method: 'POST',
          body: JSON.stringify({
            target: 'rerank',
            draftModels: { rerank: { clearContextWindowTokens: true, clearApiKey: true } },
          }),
        });
        assert.equal(nonWriterClearDraft68.status, 400, 'T68: test-models 非 writer 通道携带清空窗口标记必须返回 400');

        process.env.WRITER_CONTEXT_WINDOW_TOKENS = '123456';
        invalidateEngineConfigCache();
        const beforeClear68 = await (await request68('/api/settings')).json() as {
          models: { writer: { contextWindowTokens?: number } };
        };
        assert.equal(beforeClear68.models.writer.contextWindowTokens, 200000, 'T68: 持久化值应优先于环境变量');
        const clearRes68 = await request68('/api/settings', {
          method: 'PATCH',
          body: JSON.stringify({ models: { writer: { clearContextWindowTokens: true } } }),
        });
        assert.equal(clearRes68.status, 200, 'T68: clearContextWindowTokens 必须可清空');
        const clearBody68 = await clearRes68.json() as { models: { writer: Record<string, unknown> } };
        assert.equal('contextWindowTokens' in clearBody68.models.writer, false, 'T68: clear 后响应不得残留窗口字段');
        const settingsAfterClear68 = await (await request68('/api/settings')).json() as {
          models: { writer: Record<string, unknown> };
        };
        assert.equal('contextWindowTokens' in settingsAfterClear68.models.writer, false, 'T68: 清空后 GET /api/settings 不得回退环境变量');
        const healthAfterClear68 = await (await request68('/api/health')).json() as {
          models: { writer: Record<string, unknown> };
        };
        assert.equal('contextWindowTokens' in healthAfterClear68.models.writer, false, 'T68: 清空后 /api/health 不得回退环境变量');
        const persisted68 = JSON.parse(fs.readFileSync(ENGINE_SETTINGS_PATH, 'utf8')) as {
          models?: { writer?: Record<string, unknown> };
        };
        assert.equal(
          Object.prototype.hasOwnProperty.call(persisted68.models?.writer || {}, 'contextWindowTokens'),
          false,
          'T68: 清空必须彻底删除持久化的 contextWindowTokens',
        );

        // S2: 畸形 .env/环境变量 WRITER_CONTEXT_WINDOW_TOKENS 不得锁死 health/settings/PATCH
        const envTestSettings68 = JSON.parse(fs.readFileSync(ENGINE_SETTINGS_PATH, 'utf8')) as {
          models?: { writer?: Record<string, unknown> };
        };
        if (envTestSettings68.models?.writer) {
          delete envTestSettings68.models.writer.contextWindowTokens;
          delete envTestSettings68.models.writer.clearContextWindowTokens;
          delete envTestSettings68.models.writer.clearApiKey;
          fs.writeFileSync(ENGINE_SETTINGS_PATH, JSON.stringify(envTestSettings68, null, 2), 'utf8');
        }
        process.env.WRITER_CONTEXT_WINDOW_TOKENS = '200k';
        invalidateEngineConfigCache();
        const healthBadEnv68 = await request68('/api/health');
        assert.equal(healthBadEnv68.status, 200, 'T68: 畸形环境变量不得导致 /api/health 500');
        const settingsBadEnv68 = await request68('/api/settings');
        assert.equal(settingsBadEnv68.status, 200, 'T68: 畸形环境变量不得导致 /api/settings 500');
        const badEnvBody68 = await settingsBadEnv68.json() as {
          models: { writer: Record<string, unknown> };
        };
        assert.equal(
          Object.prototype.hasOwnProperty.call(badEnvBody68.models.writer, 'contextWindowTokens'),
          false,
          'T68: 非法环境变量必须被安全忽略而非回传畸形值',
        );
        console.log('✅ T68 窗口上限 PATCH / 校验 / test-models 零落盘 / 清空 / 畸形环境变量安全降级 / /inspect 集成 PASSED');
      } finally {
        store68?.close();
        ctx68.closeAll();
        if (previousEnv68 === undefined) delete process.env.WRITER_CONTEXT_WINDOW_TOKENS;
        else process.env.WRITER_CONTEXT_WINDOW_TOKENS = previousEnv68;
        if (previousSettings68) fs.writeFileSync(ENGINE_SETTINGS_PATH, previousSettings68);
        else fs.rmSync(ENGINE_SETTINGS_PATH, { force: true });
        invalidateEngineConfigCache();
      }
    }

    // ==================== T69: 全档目录线性血统隔离、软删脱敏检索与收藏过滤 ====================
    {
      const store69 = new SaveStore(path.join(tmpDir, 't69.sqlite'));
      openStores.push(store69);
      const { rootTurn } = store69.initNewSave({
        id: 't69',
        title: 'T69 目录检索',
        worldPackId: meta.id,
        presetId: preset.id,
        openingId: 'op_1',
        openingProse: '序幕文本。',
        initialState: initState,
      });
      const t69a = store69.appendTurn({
        parentId: rootTurn.id,
        userInput: '暗号甲只写在输入里',
        actionIntent: null,
        proseText: '普通正文一。',
        directorSheet: null,
        activatedLoreIds: [],
        metrics: {},
      });
      const t69b = store69.appendTurn({
        parentId: t69a.id,
        userInput: '普通行动二',
        actionIntent: null,
        proseText: '暗号甲在正文里，抹除秘密正文独有词。',
        directorSheet: null,
        activatedLoreIds: [],
        metrics: {},
      });
      store69.upsertFloorMemory({
        turnId: t69a.id,
        turnIndex: t69a.turnIndex,
        eraDate: '新历元年',
        elapsedDays: 1,
        location: '北境·雪原驿',
        summary: '第一条摘要。',
        presentEntities: ['沈砚'],
        mentionedEntities: [],
        locations: [],
        keyActions: [],
        exactQuotes: [],
        commitments: [],
        infoTransfers: [],
      });
      const mem69b = store69.upsertFloorMemory({
        turnId: t69b.id,
        turnIndex: t69b.turnIndex,
        eraDate: '新历元年',
        elapsedDays: 2,
        location: '北境·雪原驿',
        summary: '包含抹除秘密摘要。',
        presentEntities: ['沈砚'],
        mentionedEntities: [],
        locations: [],
        keyActions: [],
        exactQuotes: [],
        commitments: [],
        infoTransfers: [],
      });
      const tocBefore69 = store69.getLineageTocEntries(t69a.id);
      assert.equal(
        tocBefore69.some((entry) => entry.turnId === t69b.id),
        false,
        'T69: getLineageTocEntries 必须锁定目标回合血统，绝不泄露后续未来回合',
      );
      const userHit69 = store69.searchProse({
        q: '暗号甲',
        limit: 30,
        matchIn: 'user',
      });
      assert.deepEqual(
        userHit69.hits.map((hit) => hit.turnId),
        [t69a.id],
        'T69: searchProse matchIn=user 只匹配玩家输入',
      );
      assert.equal(userHit69.hits[0]?.matchSource, 'user', 'T69: matchIn=user 命中来源必须为 user');
      const proseHit69 = store69.searchProse({
        q: '暗号甲',
        limit: 30,
        matchIn: 'prose',
      });
      assert.deepEqual(
        proseHit69.hits.map((hit) => hit.turnId),
        [t69b.id],
        'T69: searchProse matchIn=prose 只匹配正文',
      );
      assert.equal(proseHit69.hits[0]?.matchSource, 'prose', 'T69: matchIn=prose 命中来源必须为 prose');
      store69.createBookmark(t69b.id, '收藏标记', ['T69']);
      const bookmarkHit69 = store69.searchProse({
        q: '暗号甲',
        limit: 30,
        bookmarkedOnly: true,
      });
      assert.deepEqual(
        bookmarkHit69.hits.map((hit) => hit.turnId),
        [t69b.id],
        'T69: searchProse bookmarkedOnly 必须只返回已收藏回合',
      );
      const tocWithBookmark69 = store69.getLineageTocEntries(t69b.id);
      assert.equal(
        tocWithBookmark69.find((entry) => entry.turnId === t69b.id)?.bookmarked,
        true,
        'T69: 目录摘要必须同步收藏态',
      );
      assert.equal(store69.deleteFloorMemory(mem69b.id, 'suppress'), true);
      const tocDeleted69 = store69.getLineageTocEntries(t69b.id);
      const deletedEntry69 = tocDeleted69.find((entry) => entry.turnId === t69b.id);
      assert.ok(deletedEntry69, 'T69: 软删记忆的回合仍应保留目录占位');
      assert.equal(deletedEntry69.prosePreview, '', 'T69: user_deleted 回合不得在目录泄露正文');
      assert.ok(deletedEntry69.summary?.includes('已抹除'), 'T69: user_deleted 回合目录摘要必须脱敏');
      assert.equal(
        store69.searchProse({
          q: '抹除秘密正文独有词',
          limit: 30,
          matchIn: 'prose',
        }).hits.length,
        0,
        'T69: user_deleted 回合不得被 searchProse 检索泄露',
      );
      assert.equal(
        store69.searchProse({ q: '抹除秘密摘要', limit: 30 }).hits.length,
        0,
        'T69: user_deleted 摘要不得进入检索结果',
      );

      // 260+ 行长档：matchIn='user' 与 bookmarkedOnly 不得先被 FTS candidateLimit 截断后漏检
      let longParentId = t69b.id;
      let longTargetId = '';
      for (let i = 0; i < 280; i += 1) {
        const isTarget = i === 0;
        const longTurn = store69.appendTurn({
          parentId: longParentId,
          userInput: isTarget ? '长档频词' : `普通长档行动 ${i}`,
          actionIntent: null,
          proseText: isTarget
            ? `长档频词${'无关内容'.repeat(1500)}`
            : `${'长档频词'.repeat(40)}正文${i}`,
          directorSheet: null,
          activatedLoreIds: [],
          metrics: {},
        });
        if (isTarget) longTargetId = longTurn.id;
        longParentId = longTurn.id;
      }
      assert.ok(longTargetId, 'T69: 长档夹具目标回合必须创建成功');
      store69.createBookmark(longTargetId, '长档收藏', ['T69-long']);
      const longBookmarkHit = store69.searchProse({
        q: '长档频词',
        limit: 10,
        bookmarkedOnly: true,
      });
      assert.deepEqual(
        longBookmarkHit.hits.map((hit) => hit.turnId),
        [longTargetId],
        'T69: 280+ 行长档 bookmarkedOnly 必须绕过 FTS candidateLimit 并返回收藏回合',
      );
      const longUserHit = store69.searchProse({
        q: '长档频词',
        limit: 10,
        matchIn: 'user',
      });
      assert.deepEqual(
        longUserHit.hits.map((hit) => hit.turnId),
        [longTargetId],
        'T69: 280+ 行长档 matchIn=user 必须绕过候选截断且只返回 user 命中回合',
      );
      assert.equal(longUserHit.hits[0]?.matchSource, 'user', 'T69: 长档 user 检索命中来源必须为 user');
      console.log('✅ T69 全档目录线性血统隔离 / user_deleted 零正文泄露 / matchIn 精确过滤 / bookmarkedOnly / 280+ 行长档候选保护 PASSED');
    }

    // ==================== T70: Copilot 三人格提示词护栏、自定义覆盖与 copilotPrefs 持久化 ====================
    {
      const prompts70 = COPILOT_PERSONA_IDS.map((persona) =>
        buildCopilotSystemRolePrompt(persona, false),
      );
      assert.equal(new Set(prompts70).size, COPILOT_PERSONA_IDS.length, 'T70: 三人格默认提示词必须互不相同');
      for (const persona of COPILOT_PERSONA_IDS) {
        const prompt = buildCopilotSystemRolePrompt(persona, false);
        assert.ok(prompt.includes(DEFAULT_COPILOT_PERSONAS[persona].defaultPrompt), `T70: ${persona} 必须包含默认人格提示词`);
        assert.ok(prompt.includes(COPILOT_CORE_GUARDRAILS), `T70: ${persona} 必须强制拼接核心护栏`);
      }
      const overwritten70 = buildCopilotSystemRolePrompt(
        'archivist',
        true,
        '自定义人格覆盖：只做简短回答',
      );
      assert.ok(overwritten70.includes('自定义人格覆盖：只做简短回答'), 'T70: 自定义人格提示词必须生效');
      assert.ok(overwritten70.includes(COPILOT_CORE_GUARDRAILS), 'T70: 自定义提示词绝不可覆盖核心护栏');
      assert.ok(!overwritten70.includes(DEFAULT_COPILOT_PERSONAS.archivist.defaultPrompt), 'T70: 自定义提示词应替换默认人格文案');
      assert.ok(overwritten70.includes('考据天眼已开启'), 'T70: 解锁剧透标记仍应生效');
      assert.ok(
        buildCopilotSystemRolePrompt('companion', false, '自定义').includes('陪聊搭子'),
        'T70: 必须保留兼容旧视图标签与核心护栏',
      );

      const state70Start = createDefaultUiState();
      const state70Prefs = mergeUiStatePatch(state70Start, {
        copilotPrefs: {
          persona: 'playful',
          customRolePrompts: { playful: '  自定义戏精人格  ', archivist: '自定义审校人格' },
        },
      });
      assert.equal(state70Prefs.copilotPrefs?.persona, 'playful', 'T70: ui-state 必须持久化 persona');
      assert.equal(state70Prefs.copilotPrefs?.customRolePrompts?.playful, '自定义戏精人格', 'T70: 自定义人格提示词必须 trim 后保存');
      const state70ClearedOne = mergeUiStatePatch(state70Prefs, {
        copilotPrefs: { customRolePrompts: { playful: '' } },
      });
      assert.equal(
        Object.prototype.hasOwnProperty.call(state70ClearedOne.copilotPrefs?.customRolePrompts || {}, 'playful'),
        false,
        'T70: 空字符串必须删除对应自定义人格子键',
      );
      assert.equal(state70ClearedOne.copilotPrefs?.customRolePrompts?.archivist, '自定义审校人格', 'T70: 其他自定义人格不得被连带删除');
      const state70ClearedAll = mergeUiStatePatch(state70ClearedOne, { copilotPrefs: null });
      assert.equal(state70ClearedAll.copilotPrefs, undefined, 'T70: copilotPrefs=null 必须整体重置');

      const root70 = path.join(tmpDir, 't70_app');
      const dirs70 = ['worldpacks', 'saves', 'presets', 'assets', 'tmp'].map((name) => path.join(root70, name));
      for (const dir of dirs70) fs.mkdirSync(dir, { recursive: true });
      const uiStateExisted70 = fs.existsSync(UI_STATE_PATH);
      const previousUiState70 = uiStateExisted70 ? fs.readFileSync(UI_STATE_PATH) : null;
      const ctx70 = createAppContext({
        savesDir: dirs70[1],
        worldPacksDir: dirs70[0],
        presetsDir: dirs70[2],
        assetsDir: dirs70[3],
        tmpDir: dirs70[4],
        aftermathQueue: new AftermathQueueManager(),
        coordinator: new SaveMutationCoordinator(),
        skipProcessHooks: true,
      });
      try {
        const putPrefs70 = await ctx70.app.request('/api/ui-state', {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            copilotPrefs: {
              persona: 'archivist',
              customRolePrompts: { archivist: '持久化自定义审校' },
            },
          }),
        });
        assert.equal(putPrefs70.status, 200, 'T70: PUT /api/ui-state 必须保存 copilotPrefs');
        const readPrefs70 = (await (await ctx70.app.request('/api/ui-state')).json()) as {
          copilotPrefs?: { persona?: string; customRolePrompts?: Record<string, string> };
        };
        assert.equal(readPrefs70.copilotPrefs?.persona, 'archivist', 'T70: copilotPrefs.persona 必须可回读');
        assert.equal(
          readPrefs70.copilotPrefs?.customRolePrompts?.archivist,
          '持久化自定义审校',
          'T70: copilotPrefs.customRolePrompts 必须可回读',
        );
        const clearPrefs70 = await ctx70.app.request('/api/ui-state', {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ copilotPrefs: null }),
        });
        assert.equal(clearPrefs70.status, 200, 'T70: PUT /api/ui-state 清空 copilotPrefs 必须成功');
        const cleared70 = (await clearPrefs70.json()) as { copilotPrefs?: unknown };
        assert.equal(cleared70.copilotPrefs, undefined, 'T70: copilotPrefs=null 必须删除持久化偏好');
      } finally {
        ctx70.closeAll();
        if (previousUiState70) fs.writeFileSync(UI_STATE_PATH, previousUiState70);
        else fs.rmSync(UI_STATE_PATH, { force: true });
      }
      console.log('✅ T70 Copilot 三人格提示词 / 核心护栏不可覆盖 / copilotPrefs 持久化与清空 PASSED');
    }

    // ==================== T71: 行动选项 5 风格单选、旧预设同步防双开与 pass3 约束放宽 ====================
    {
      const preset71 = buildDefaultNativePreset();
      const optionModules71 = preset71.modules.filter((m) => m.id.startsWith('native_options_'));
      assert.deepEqual(
        optionModules71.map((m) => m.id),
        [
          'native_options_balanced',
          'native_options_nuanced',
          'native_options_immersive',
          'native_options_wildcard',
          'native_options_intimate',
        ],
        'T71: 必须内置 5 个行动选项风格单选模块',
      );
      assert.ok(optionModules71.every((m) => m.kind === 'radio' && m.radioGroup === '行动选项风格'), 'T71: 5 风格必须同属行动选项风格单选组');
      assert.deepEqual(
        optionModules71.filter((m) => m.enabled).map((m) => m.id),
        ['native_options_balanced'],
        'T71: 默认仅均衡正剧流 enabled=true',
      );
      const intakeModules71 = preset71.modules.filter((m) => m.id.startsWith('native_intake_'));
      assert.equal(intakeModules71.length, 2, 'T71: 必须保留两个承接 User 输入单选模块');
      assert.ok(
        intakeModules71.every((m) => m.kind === 'radio' && m.radioGroup === '承接User输入'),
        'T71: 承接 User 输入单选组必须显示为新名称',
      );
      assert.equal(
        preset71.modules.some((m) => m.radioGroup === '如何承接你的输入'),
        false,
        'T71: 内置预设不得残留旧承接输入组名',
      );

      const pe71 = new PresetEngine(path.join(tmpDir, 't71_presets'));
      const legacy71 = structuredClone(preset71);
      legacy71.id = 't71_legacy';
      legacy71.name = 'T71 旧预设';
      legacy71.modules = legacy71.modules
        .filter((m) => !m.id.startsWith('native_options_'))
        .concat({
          id: 'native_backend_options',
          name: '旧版行动选项生成风格',
          group: '后台辅助指令',
          kind: 'toggle',
          enabled: true,
          slot: 'options',
          order: 910,
          content: '旧版提示词',
        });
      pe71.save(legacy71);
      const synced71 = pe71.syncBuiltinModules(legacy71.id);
      assert.ok(synced71.addedModuleIds.includes('native_options_balanced'), 'T71: 旧预设必须补齐 5 风格模块');
      const legacyAfter71 = synced71.preset;
      const oldToggle71 = legacyAfter71.modules.find((m) => m.id === 'native_backend_options');
      assert.equal(oldToggle71?.enabled, true, 'T71: 旧预设已启用旧选项开关时不得被静默关闭');
      assert.equal(
        legacyAfter71.modules.filter(
          (m) => m.radioGroup === '行动选项风格' && m.enabled,
        ).length,
        0,
        'T71: 旧选项开关启用时同步的新单选组不得双开',
      );

      const pass3Source71 = fs.readFileSync(
        path.join(process.cwd(), 'src/server/engine/pass3-aftermath.ts'),
        'utf8',
      );
      assert.ok(pass3Source71.includes('optionsGuidance.slice(0, 3000)'), 'T71: options_guidance 截断必须放宽到 3000 字');
      assert.ok(
        pass3Source71.includes('按<options_guidance>要求生成正文对应人称行动'),
        'T71: 行动选项 schema 必须去除 25-55 字写死限制',
      );
      assert.ok(!pass3Source71.includes('25-55字第一人称行动'), 'T71: pass3 不得残留 25-55 字硬编码');
      console.log('✅ T71 行动选项 5 风格单选组 / 旧预设同步防双开 / pass3 1200→3000 与去字数硬编码 PASSED');
    }

    // ==================== T72: 防复读宏插值、开关联动、cadencePrompts 归一化与 L0 稳定注入 ====================
    {
      assert.ok(
        interpolatePresetText('词表={{action_repeat_blacklist}}', {
          actionRepeatBlacklist: ['指尖微蜷', '轻笑一声'],
        }).includes('指尖微蜷、轻笑一声'),
        'T72: action_repeat_blacklist 宏必须展开为顿号词表',
      );
      assert.ok(
        interpolatePresetText('词表={{action_repeat_blacklist}}', { actionRepeatBlacklist: [] }).includes(
          '（未额外限定）',
        ),
        'T72: 空词表宏必须展开为（未额外限定）',
      );
      assert.ok(interpolatePresetText('词表={{action_repeat_blacklist}}').includes('（未额外限定）'));

      const pe72 = new PresetEngine(path.join(tmpDir, 't72_presets'));
      const doc72 = buildDefaultNativePreset();
      doc72.id = 't72_preset';
      doc72.name = 'T72 预设';
      doc72.spec = {
        targetMinChars: 1200,
        cadencePrompts: { novel: '  自定义小说形态  ', dialogue: '   ' },
      };
      assert.deepEqual(normalizeCadencePrompts(doc72.spec.cadencePrompts), { novel: '自定义小说形态' }, 'T72: 空字符串子键必须被删除');
      const normalized72 = normalizePresetDocument(doc72);
      assert.deepEqual(normalized72?.spec?.cadencePrompts, { novel: '自定义小说形态' }, 'T72: normalizePresetDocument 必须归一化 cadencePrompts');
      pe72.save(normalized72!);
      const cleared72 = pe72.patchSpec('t72_preset', { cadencePrompts: { novel: '' } });
      assert.equal(cleared72.spec?.cadencePrompts, undefined, 'T72: 清空最后一个 cadencePrompts 子键必须删除 spec.cadencePrompts');
      pe72.patchSpec('t72_preset', {
        narrativeCadence: 'dialogue',
        cadencePrompts: { dialogue: '自定义对话形态T72' },
      });
      const saved72 = pe72.get('t72_preset');
      assert.equal(saved72?.spec?.cadencePrompts?.dialogue, '自定义对话形态T72', 'T72: cadencePrompts 应可写入回读');
      assert.equal(
        resolveEffectiveCadencePrompt('dialogue', saved72?.spec),
        '自定义对话形态T72',
        'T72: 自定义形态提示词必须优先于默认文案',
      );
      assert.equal(
        resolveEffectiveCadencePrompt('novel', saved72?.spec),
        DEFAULT_CADENCE_PROMPTS.novel,
        'T72: 未自定义的形态必须回退默认文案',
      );

      const noMotif72 = structuredClone(preset);
      const motif72 = noMotif72.modules.find((m) => m.id === 'native_post_no_motif_loop');
      if (motif72) motif72.enabled = false;
      noMotif72.spec = {
        targetMinChars: noMotif72.spec?.targetMinChars ?? 2200,
        ...noMotif72.spec,
        actionRepeatBlacklist: ['旧动作'],
      };
      noMotif72.modules.push({
        id: 't72_macro_probe',
        name: 'T72 宏探针',
        group: 'T72 测试',
        kind: 'toggle',
        enabled: true,
        slot: 'post_action',
        order: 9999,
        content: '词表={{action_repeat_blacklist}}',
      });
      const compiledOff72 = presetEngine.compileForAgent(noMotif72, 'writer', { protagonist: '沈砚' });
      assert.ok(
        compiledOff72.postActionText.includes('词表=（未额外限定）'),
        'T72: 停用防复读条目后必须将 actionRepeatBlacklist 传递为空',
      );
      const motifOn72 = structuredClone(noMotif72);
      const onModule72 = motifOn72.modules.find((m) => m.id === 'native_post_no_motif_loop');
      if (onModule72) onModule72.enabled = true;
      const compiledOn72 = presetEngine.compileForAgent(motifOn72, 'writer', { protagonist: '沈砚' });
      assert.ok(compiledOn72.postActionText.includes('词表=旧动作'), 'T72: 启用防复读条目时词表宏必须正常展开');
      const orchestratorSource72 = fs.readFileSync(
        path.join(process.cwd(), 'src/server/engine/orchestrator.ts'),
        'utf8',
      );
      assert.ok(
        /motifLoopModule && motifLoopModule\.enabled === false\s*\?\s*\[\]/.test(orchestratorSource72) &&
          orchestratorSource72.includes('actionRepeatBlacklist: effectiveActionRepeatBlacklist'),
        'T72: orchestrator 必须在 native_post_no_motif_loop 停用时传递空防复读词表',
      );

      const s72 = new SaveStore(path.join(tmpDir, 't72.sqlite'));
      openStores.push(s72);
      const { rootTurn: root72 } = s72.initNewSave({
        id: 't72',
        title: 'T72 叙事形态',
        worldPackId: meta.id,
        presetId: preset.id,
        openingId: 'op_1',
        openingProse: '序幕文本。',
        initialState: initState,
      });
      const compiled72 = await runPass0Compiler({
        worldPack: wp,
        meta,
        saveStore: s72,
        state: initState,
        lineageTurns: [root72],
        actionIntent: { text: '继续' },
        l1WindowTurnIds: new Set([root72.id]),
        routerProviderOverride: 'local_graph_fts',
        queryRewriteModeOverride: 'off',
      });
      const cadencePreset72 = structuredClone(preset);
      cadencePreset72.spec = {
        targetMinChars: cadencePreset72.spec?.targetMinChars ?? 2200,
        ...cadencePreset72.spec,
        narrativeCadence: 'dialogue',
        cadencePrompts: { dialogue: 'T72 条件注入的叙事形态' },
      };
      const pass2Params72 = {
        meta,
        constantEntities: [],
        preset: cadencePreset72,
        presetEngine,
        state: initState,
        l2Volumes: [] as MemoryL2Volume[],
        windowTurns: [root72],
        compiled: compiled72,
        directorSheet: {
          generatedBy: 'turbo_deterministic' as const,
          sceneSummary: 's',
          presentCharacters: ['沈砚'],
          beats: [{ act: 1, goal: 'g', tensionOrTwist: 't', characterAgendas: [] }],
          skillDecision: { allowed: false, skillId: null, cost: 0 },
          antiComplianceNotes: [],
          safetyNails: [],
          handoffHook: 'h',
          targetMinChars: 1200,
        },
        actionIntent: { text: '继续' },
      };
      const assembled72a = assemblePass2WriterPrompt(pass2Params72);
      const assembled72b = assemblePass2WriterPrompt(pass2Params72);
      assert.ok(
        assembled72a.systemBlocks[0]?.text.includes(
          '<module name="叙事形态">\nT72 条件注入的叙事形态\n</module>',
        ),
        'T72: pass2 L0_cold 必须附加叙事形态模块',
      );
      assert.equal(
        assembled72a.systemBlocks[0]?.text,
        assembled72b.systemBlocks[0]?.text,
        'T72: 叙事形态模块必须归于 L0 极冷前缀并保持逐字节缓存稳定',
      );
      const withoutExplicit72 = structuredClone(preset);
      const assembledDefault72 = assemblePass2WriterPrompt({
        ...pass2Params72,
        preset: withoutExplicit72,
      });
      assert.ok(
        !assembledDefault72.systemBlocks[0]?.text.includes('<module name="叙事形态">'),
        'T72: 未显式指定形态且无自定义文案时不得注入叙事形态模块',
      );
      console.log('✅ T72 防复读宏 / 条目停用传递 / cadencePrompts 归一化清空 / L0 稳定注入 PASSED');
    }

    // ==================== T73: PATCH /api/presets/:id 批量原子草稿与负例 ====================
    {
      const root73 = path.join(tmpDir, 't73_app');
      const dirs73 = ['worldpacks', 'saves', 'presets', 'assets', 'tmp'].map((name) => path.join(root73, name));
      for (const dir of dirs73) fs.mkdirSync(dir, { recursive: true });
      const ctx73 = createAppContext({
        savesDir: dirs73[1],
        worldPacksDir: dirs73[0],
        presetsDir: dirs73[2],
        assetsDir: dirs73[3],
        tmpDir: dirs73[4],
        aftermathQueue: new AftermathQueueManager(),
        coordinator: new SaveMutationCoordinator(),
        skipProcessHooks: true,
      });
      try {
        const before73 = ctx73.presetEngine.get(DEFAULT_NATIVE_PRESET_ID);
        assert.ok(before73, 'T73: 默认预设必须存在');
        const ordered73 = [
          ...before73.modules.slice(-1).map((m) => m.id),
          ...before73.modules.slice(0, -1).map((m) => m.id),
        ];
        const patch73 = await ctx73.app.request(`/api/presets/${DEFAULT_NATIVE_PRESET_ID}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            name: 'T73 批量草稿预设',
            spec: {
              targetMinChars: 888,
              targetMaxChars: null,
              narrativeCadence: 'novel',
              cadencePrompts: { novel: 'T73 批量叙事形态' },
              actionRepeatBlacklist: ['转笔', '摸下巴'],
            },
            moduleStates: [
              { id: 'native_options_balanced', enabled: false },
              { id: 'native_options_nuanced', enabled: true },
              { id: 'native_post_no_motif_loop', syncToDirector: true },
            ],
            orderedModuleIds: ordered73,
          }),
        });
        assert.equal(patch73.status, 200, 'T73: PATCH /api/presets/:id 批量草稿必须返回 200');
        const patchBody73 = (await patch73.json()) as { preset: PresetDocument };
        assert.equal(patchBody73.preset.name, 'T73 批量草稿预设');
        assert.equal(patchBody73.preset.spec?.targetMinChars, 888);
        assert.equal('targetMaxChars' in (patchBody73.preset.spec || {}), false, 'T73: targetMaxChars=null 必须删键');
        assert.equal(patchBody73.preset.spec?.cadencePrompts?.novel, 'T73 批量叙事形态');
        assert.deepEqual(patchBody73.preset.spec?.actionRepeatBlacklist, ['转笔', '摸下巴']);
        assert.equal(patchBody73.preset.modules[0]?.id, ordered73[0], 'T73: orderedModuleIds 必须原子生效');
        const radioEnabled73 = patchBody73.preset.modules.filter(
          (m) => m.radioGroup === '行动选项风格' && m.enabled,
        );
        assert.deepEqual(
          radioEnabled73.map((m) => m.id),
          ['native_options_nuanced'],
          'T73: moduleStates 单选组必须保持互斥',
        );
        assert.equal(
          patchBody73.preset.modules.find((m) => m.id === 'native_post_no_motif_loop')?.syncToDirector,
          true,
          'T73: moduleStates syncToDirector 必须生效',
        );

        const beforeInvalid73 = JSON.stringify(ctx73.presetEngine.get(DEFAULT_NATIVE_PRESET_ID));
        const badSpec73 = await ctx73.app.request(`/api/presets/${DEFAULT_NATIVE_PRESET_ID}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ spec: { targetMinChars: 2000, targetMaxChars: 100 } }),
        });
        assert.equal(badSpec73.status, 400, 'T73: targetMaxChars<targetMinChars 必须返回 400');
        assert.equal(
          JSON.stringify(ctx73.presetEngine.get(DEFAULT_NATIVE_PRESET_ID)),
          beforeInvalid73,
          'T73: 非法 spec 必须整单回滚不留半写盘',
        );
        const badField73 = await ctx73.app.request(`/api/presets/${DEFAULT_NATIVE_PRESET_ID}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ bogusField: true }),
        });
        assert.equal(badField73.status, 400, 'T73: 非法字段必须返回 400');
        const badModule73 = await ctx73.app.request(`/api/presets/${DEFAULT_NATIVE_PRESET_ID}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ moduleStates: [{ id: 'missing_module_t73', enabled: true }] }),
        });
        assert.equal(badModule73.status, 400, 'T73: 非法模块 id 必须返回 400 且不写盘');
        assert.equal(
          JSON.stringify(ctx73.presetEngine.get(DEFAULT_NATIVE_PRESET_ID)),
          beforeInvalid73,
          'T73: 非法模块状态必须保持整单原子不变',
        );
        const missingPreset73 = await ctx73.app.request('/api/presets/no_such_preset_t73', {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ name: '不存在的预设' }),
        });
        assert.equal(missingPreset73.status, 404, 'T73: 不存在的预设必须返回 404');
        console.log('✅ T73 PATCH /api/presets/:id 批量原子更新 / 单选互斥 / 400 回滚 / 404 PASSED');
      } finally {
        ctx73.closeAll();
      }
    }

    // ==================== T74 (v0.17): 场景初始态同源解析、预览与第 0 回跨场景切换 ====================
    {
      const meta74 = makeGenericMeta(true);
      meta74.id = 'wp_t74';
      meta74.protagonistName = '沈砚';
      meta74.phaseNames = { 1: '第一阶段', 2: '第二阶段', 3: '第三阶段' };
      const early74 = makeGenericState('北境·雪原驿');
      early74.world.phase = 1;
      early74.world.region = '北境';
      early74.protagonist.baseAge = 18;
      early74.protagonist.age = 18;
      early74.protagonist.rankTitle = '学徒';
      early74.protagonist.health = '健康';
      early74.protagonist.currentFocus = '赶路';
      early74.protagonist.meters = { hp: 100, mp: 50, focus: 80 };
      early74.characters['陆青'] = {
        ...early74.characters['陆青'],
        metrics: { affection: 30, trust: 40 },
      };
      const earlySnapshot74 = structuredClone(early74);

      const late74 = structuredClone(early74);
      late74.world.eraDate = '新春·初三';
      late74.world.phase = 2;
      late74.world.phaseName = '第二阶段';
      late74.protagonist.baseAge = 22;
      late74.protagonist.age = 22;
      late74.protagonist.rankTitle = '行者';
      late74.protagonist.health = '轻伤';
      late74.protagonist.currentFocus = '探案';
      late74.protagonist.meters = { hp: 80, mp: 50, focus: 80 };
      late74.characters['陆青'] = {
        ...late74.characters['陆青'],
        status: '外放退场',
        attitude: '戒备',
        location: '北城门',
        metrics: { affection: 20, trust: 40 },
      };

      const scenarioEarly74: WorldPackScenario = { id: 'scenario_default', title: '早期场景', description: '', initialState: early74 };
      const scenarioLate74: WorldPackScenario = { id: 'scenario_late74', title: '晚期场景', description: '', initialState: late74 };
      const openingEarly74: WorldPackOpening = { scenarioId: 'scenario_default', id: 'op_inherit74', title: '继承开局', description: '', content: '继承正文。' };
      const openingLate74: WorldPackOpening = { scenarioId: 'scenario_late74', id: 'op_late74', title: '晚期开局', description: '', content: '晚期正文。', initialLocation: '北城门' };

      const inherited74 = resolveScenarioOpeningState({ scenario: scenarioEarly74, meta: meta74, opening: openingEarly74, allEntities: [] });
      assert.equal(inherited74.world.eraDate, early74.world.eraDate, 'T74: 场景初始态时间必须继承');
      assert.equal(inherited74.world.phase, early74.world.phase, 'T74: 场景初始态阶段必须继承');
      assert.equal(inherited74.protagonist.age, 18, 'T74: 场景初始态主角年龄必须继承');

      const resolved74 = resolveScenarioOpeningState({ scenario: scenarioLate74, meta: meta74, opening: openingLate74, allEntities: [] });
      assert.equal(resolved74.world.eraDate, '新春·初三', 'T74: 晚期场景初始态时间必须生效');
      assert.equal(resolved74.world.phase, 2, 'T74: 晚期场景初始态阶段必须生效');
      assert.equal(resolved74.world.phaseName, '第二阶段', 'T74: 场景初始态阶段名必须对齐 phaseNames');
      assert.equal(resolved74.world.location, '北城门', 'T74: 开场白 initialLocation 必须覆盖场景初始地点');
      assert.equal(resolved74.protagonist.baseAge, 22, 'T74: 晚期场景主角 baseAge 必须生效');
      assert.equal(resolved74.protagonist.rankTitle, '行者');
      assert.equal(resolved74.protagonist.health, '轻伤');
      assert.equal(resolved74.protagonist.meters.hp, 80, 'T74: 晚期场景主角数值必须生效');
      assert.equal(resolved74.protagonist.meters.mp, 50);
      const lu74 = resolved74.characters['陆青'];
      assert.equal(lu74.status, '外放退场');
      assert.equal(lu74.attitude, '戒备');
      assert.equal(lu74.location, '北城门');
      assert.equal(lu74.role, '同伴协理员', 'T74: 场景初始态已有角色必须保留既有字段');
      assert.equal(lu74.metrics?.affection, 20);
      assert.equal(lu74.metrics?.trust, 40);
      assert.deepEqual(early74, earlySnapshot74, 'T74: 解析不得修改原 Scenario initialState 对象');

      const preview74 = resolveEffectiveOpeningPreview({ meta: meta74, scenario: scenarioLate74, opening: openingLate74, allEntities: [] });
      assert.equal(preview74.scenarioId, 'scenario_late74');
      assert.equal(preview74.scenarioTitle, '晚期场景');
      assert.equal(preview74.effectivePhase, 2);
      assert.equal(preview74.effectiveEraDate, '新春·初三');
      assert.equal(preview74.effectiveLocation, '北城门');
      assert.equal(preview74.locationSource, 'override');
      assert.equal(preview74.weatherSource, 'inherited');
      assert.deepEqual(preview74.initialCharacterNames, Object.keys(late74.characters));
      const previewInherited74 = resolveEffectiveOpeningPreview({ meta: meta74, scenario: scenarioEarly74, opening: openingEarly74, allEntities: [] });
      assert.equal(previewInherited74.locationSource, 'inherited');
      assert.equal(previewInherited74.effectiveLocation, early74.world.location);

      // lintWorldPack 对场景初始阶段未声明与越界均给出 SCENARIO_STATE_INVALID
      const unmappedState74 = structuredClone(early74);
      unmappedState74.world.phase = 9;
      const oobState74 = structuredClone(early74);
      oobState74.world.phase = 99;
      const lintReport74 = lintWorldPack({
        meta: meta74,
        scenarios: [
          { id: 'scenario_default', title: '早期场景', description: '', initialState: early74 },
          { id: 'scenario_unmapped74', title: '未声明阶段', description: '', initialState: unmappedState74 },
          { id: 'scenario_oob74', title: '越界阶段', description: '', initialState: oobState74 },
        ],
        entities: [],
        relations: [],
        openings: [
          { scenarioId: 'scenario_default', id: 'op_inherit74', title: '继承开局', description: 'd', content: 'c', initialLocation: '北境·雪原驿' },
          { scenarioId: 'scenario_unmapped74', id: 'op_unmapped_phase74', title: '未声明阶段', description: 'd', content: 'c', initialLocation: '北境·雪原驿' },
          { scenarioId: 'scenario_oob74', id: 'op_oob_phase74', title: '越界阶段', description: 'd', content: 'c', initialLocation: '北境·雪原驿' },
        ],
      });
      assert.ok(
        lintReport74.errors.some((e) => e.code === 'SCENARIO_STATE_INVALID' && e.targetId === 'scenario_unmapped74'),
        'T74: lintWorldPack 必须对未在 phaseNames 声明的场景阶段给出 SCENARIO_STATE_INVALID',
      );
      assert.ok(
        lintReport74.errors.some((e) => e.code === 'SCENARIO_STATE_INVALID' && e.targetId === 'scenario_oob74'),
        'T74: lintWorldPack 必须对越界场景 phase=99 给出 SCENARIO_STATE_INVALID',
      );

      // 建档与第 0 回 switchOpening 均由后端 resolveScenarioOpeningState 应用场景初始态
      const t74Root = path.join(tmpDir, 't74_api');
      const t74Dirs = {
        savesDir: path.join(t74Root, 'saves'),
        worldPacksDir: path.join(t74Root, 'worldpacks'),
        presetsDir: path.join(t74Root, 'presets'),
        assetsDir: path.join(t74Root, 'assets'),
        tmpDir: path.join(t74Root, 'tmp'),
      };
      for (const dir of Object.values(t74Dirs)) fs.mkdirSync(dir, { recursive: true });
      const wp74 = new WorldPackStore(path.join(t74Dirs.worldPacksDir, 'wp_t74.worldpack.sqlite'));
      wp74.writeBundle({
        meta: meta74,
        scenarios: [scenarioEarly74, scenarioLate74],
        entities: [],
        relations: [],
        openings: [openingEarly74, openingLate74],
      });
      wp74.close();
      const ctx74 = createAppContext({
        ...t74Dirs,
        aftermathQueue: new AftermathQueueManager(),
        coordinator: new SaveMutationCoordinator(),
        skipProcessHooks: true,
      });
      try {
        const createRes74 = await ctx74.app.request('/api/saves', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ worldPackId: 'wp_t74', scenarioId: 'scenario_late74', openingId: 'op_late74' }),
        });
        assert.equal(createRes74.status, 200, 'T74: 指定晚期场景建档必须成功');
        const created74 = (await createRes74.json()) as {
          meta: { id: string; scenarioId: string };
          state: LiveWorldState;
        };
        assert.equal(created74.meta.scenarioId, 'scenario_late74', 'T74: 建档 meta.scenarioId 必须写入');
        assert.equal(created74.state.world.phase, 2, 'T74: 建档必须应用晚期场景 phase');
        assert.equal(created74.state.world.phaseName, '第二阶段', 'T74: 建档必须对齐 phaseName');
        assert.equal(created74.state.world.eraDate, '新春·初三', 'T74: 建档必须应用晚期场景 eraDate');
        assert.equal(created74.state.world.location, '北城门', 'T74: 建档必须应用开场白初始地点');
        assert.equal(created74.state.protagonist.age, 22, 'T74: 建档必须应用晚期场景主角状态');
        assert.equal(created74.state.protagonist.meters.hp, 80);
        assert.equal(created74.state.characters['陆青'].status, '外放退场');

        const switchRes74 = await ctx74.app.request(`/api/saves/${created74.meta.id}/opening`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ openingId: 'op_inherit74' }),
        });
        assert.equal(switchRes74.status, 200, 'T74: 第 0 回跨场景切换开场白必须成功');
        const switched74 = (await switchRes74.json()) as { meta?: { scenarioId?: string }; state: LiveWorldState };
        assert.equal(switched74.state.world.phase, early74.world.phase, 'T74: 切回早期场景必须恢复早期 phase');
        assert.equal(switched74.state.world.eraDate, early74.world.eraDate, 'T74: 切回早期场景必须恢复早期 eraDate');
        assert.equal(switched74.state.world.location, early74.world.location, 'T74: 切回早期场景必须恢复早期地点');
        assert.equal(switched74.state.protagonist.age, 18, 'T74: 切回早期场景必须恢复早期主角状态');
        assert.equal(switched74.state.characters['陆青'].attitude, '信任合作', 'T74: 切回早期场景必须恢复早期人物状态');
        const detail74Res = await ctx74.app.request(`/api/saves/${created74.meta.id}`);
        assert.equal(detail74Res.status, 200, 'T74: 切换后读取存档详情必须成功');
        const detail74 = (await detail74Res.json()) as { meta: { scenarioId: string } };
        assert.equal(detail74.meta.scenarioId, 'scenario_default', 'T74: 第 0 回跨场景切换必须同步更新 save_meta.scenarioId');
      } finally {
        ctx74.closeAll();
      }
      console.log('✅ T74 场景初始态同源解析 / 预览 / lint 场景阶段校验 / 建档与第 0 回跨场景切换 PASSED');
    }

    // ==================== T75 (v0.14): Critic 从 always 准入规则词条提取红线 ====================
    {
      const ruleHigh75 = makeStaticEntity({
        id: 'ent_rule_high75',
        comment: '高级红线',
        category: 'rule',
        content: '高级规则不可僭越。',
        activationPolicy: 'always',
        priority: 120,
      });
      const ruleA75 = makeStaticEntity({
        id: 'ent_rule_a75',
        comment: '规则甲',
        category: 'rule',
        content: '规则甲正文。',
        activationPolicy: 'always',
        priority: 100,
      });
      const ruleB75 = makeStaticEntity({
        id: 'ent_rule_b75',
        comment: '规则乙',
        category: 'rule',
        content: '规则乙正文。',
        activationPolicy: 'always',
        priority: 100,
      });
      const nonRule75 = makeStaticEntity({
        id: 'ent_culture75',
        comment: '文化词条',
        category: 'culture',
        content: '非规则文化词条。',
        activationPolicy: 'always',
        priority: 999,
      });
      const nonAlways75 = makeStaticEntity({
        id: 'ent_rule_auto75',
        comment: '非准入规则',
        category: 'rule',
        content: '非 always 规则不得进入 Critic 红线。',
        activationPolicy: 'auto',
        priority: 500,
      });
      const ref75 = extractCriticRuleReference([nonRule75, ruleB75, ruleHigh75, ruleA75, nonAlways75]);
      assert.ok(ref75.includes('高级规则不可僭越。') && ref75.includes('规则甲正文。') && ref75.includes('规则乙正文。'), 'T75: 必须采纳 always + rule 词条');
      assert.equal(ref75.includes('非规则文化词条'), false, 'T75: 非 rule 词条必须屏蔽');
      assert.equal(ref75.includes('非 always 规则'), false, 'T75: 非 always 词条必须屏蔽');
      assert.ok(
        ref75.indexOf('高级规则不可僭越。') < ref75.indexOf('规则甲正文。') && ref75.indexOf('规则甲正文。') < ref75.indexOf('规则乙正文。'),
        'T75: 红线提取必须按 priority DESC, id ASC 排序',
      );
      const longRule75 = makeStaticEntity({
        id: 'ent_rule_long75',
        comment: '超长规则',
        category: 'rule',
        content: '禁'.repeat(2000),
        activationPolicy: 'always',
        priority: 999,
      });
      const longRef75 = extractCriticRuleReference([longRule75, ruleA75]);
      assert.equal(longRef75.length, 1200, 'T75: 红线参考必须截断至 1200 字');
      assert.equal(extractCriticRuleReference([longRule75, ruleA75]), longRef75, 'T75: 红线提取必须确定性稳定');

      const meta75 = makeGenericMeta(true);
      const state75 = makeGenericState('北境·雪原驿');
      state75.world.phase = 1;
      state75.world.region = '北境';
      const activeRule75 = makeStaticEntity({
        id: 'ent_rule_active75',
        comment: '当前可用红线',
        category: 'rule',
        content: '当前可用规则正文。',
        activationPolicy: 'always',
        priority: 80,
        region: '北境',
      });
      const futureRule75 = makeStaticEntity({
        id: 'ent_rule_future75',
        comment: '未来阶段红线',
        category: 'rule',
        content: '未来阶段规则不得提前注入。',
        activationPolicy: 'always',
        priority: 90,
        minPhase: 2,
        region: '北境',
      });
      const crossRegionRule75 = makeStaticEntity({
        id: 'ent_rule_cross75',
        comment: '跨区红线',
        category: 'rule',
        content: '王都区域规则不得跨区注入。',
        activationPolicy: 'always',
        priority: 95,
        region: '王都',
      });
      const candidateRules75 = [activeRule75, futureRule75, crossRegionRule75];
      const admittedRules75 = collectAdmittedCriticConstantEntities({
        entities: candidateRules75,
        state: state75,
        currentRegion: '北境',
        meta: meta75,
      });
      const admittedRef75 = extractCriticRuleReference(admittedRules75);
      assert.ok(admittedRef75.includes('当前可用规则正文。'), 'T75: 当回准入规则必须进入红线参考');
      assert.equal(admittedRef75.includes('未来阶段规则'), false, 'T75: 不活跃阶段规则必须屏蔽');
      assert.equal(admittedRef75.includes('王都区域规则'), false, 'T75: 跨区规则必须屏蔽');

      // repairProseWithCritic 真实调用：只把准入规则红线写入 Critic system prompt
      const pe75 = new PresetEngine(path.join(tmpDir, 't75_presets'));
      const preset75 = pe75.ensureDefaultPreset();
      let capturedBody75 = '';
      const origFetch75 = globalThis.fetch;
      globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
        capturedBody75 += String(init?.body || '');
        return new Response(
          JSON.stringify({
            content: [{ type: 'text', text: '精修后的完整正文。' }],
            choices: [{ message: { content: '精修后的完整正文。' }, finish_reason: 'stop' }],
            stop_reason: 'end_turn',
            usage: { input_tokens: 10, output_tokens: 8 },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }) as typeof fetch;
      try {
        const repaired75 = await repairProseWithCritic({
          meta: meta75,
          preset: preset75,
          presetEngine: pe75,
          proseText: '待精修原文。',
          alerts: [],
          constantEntities: admittedRules75,
        });
        assert.equal(repaired75, '精修后的完整正文。');
      } finally {
        globalThis.fetch = origFetch75;
      }
      assert.ok(capturedBody75.includes('当前可用规则正文。'), 'T75: repairProseWithCritic 系统提示词必须包含准入规则红线');
      assert.equal(capturedBody75.includes('未来阶段规则'), false, 'T75: repairProseWithCritic 不得注入未入活跃阶段规则');
      assert.equal(capturedBody75.includes('王都区域规则'), false, 'T75: repairProseWithCritic 不得注入跨区规则');
      console.log('✅ T75 Critic 红线参考（always+rule 准入 / priority DESC id ASC / 1200 截断 / 屏蔽未准入）PASSED');
    }

    // ==================== T76 (v0.14): 叙事模式提示词注入真值表 ====================
    {
      const modes76: Array<{ narrativeCadence?: 'novel' | 'dialogue'; expected: 'novel' | 'dialogue' }> = [
        { narrativeCadence: undefined, expected: 'novel' },
        { narrativeCadence: 'novel', expected: 'novel' },
        { narrativeCadence: 'dialogue', expected: 'dialogue' },
      ];
      const injectStates76: Array<boolean | undefined> = [undefined, true, false];
      const customStates76 = [false, true];
      for (const mode of modes76) {
        for (const inject of injectStates76) {
          for (const hasCustom of customStates76) {
            const effective = mode.expected;
            const custom = hasCustom ? { [effective]: '自定义形态提示词' } : undefined;
            const spec = {
              targetMinChars: effective === 'dialogue' ? 300 : 2200,
              ...(effective === 'dialogue' ? { targetMaxChars: 500 } : {}),
              ...(mode.narrativeCadence ? { narrativeCadence: mode.narrativeCadence } : {}),
              ...(custom ? { cadencePrompts: custom } : {}),
              ...(inject !== undefined ? { injectCadencePrompt: inject } : {}),
            };
            const expectedInject =
              inject === true
                ? true
                : inject === false
                  ? false
                  : mode.narrativeCadence === 'novel' ||
                    mode.narrativeCadence === 'dialogue' ||
                    hasCustom;
            const decision = describeCadenceDecision(spec);
            assert.equal(decision.effectiveCadence, effective, `T76: effectiveCadence 真值表 ${JSON.stringify({ mode, inject, hasCustom })}`);
            assert.equal(shouldInjectCadencePrompt(spec, effective), expectedInject, `T76: shouldInjectCadencePrompt 真值表 ${JSON.stringify({ mode, inject, hasCustom })}`);
            assert.equal(decision.injectPrompt, expectedInject, `T76: describeCadenceDecision.injectPrompt 真值表 ${JSON.stringify({ mode, inject, hasCustom })}`);
            assert.equal(decision.source, mode.narrativeCadence ? 'manual' : 'auto', 'T76: 判定来源必须区分手动/自动');
            assert.ok(decision.reason.length > 0 && decision.directorSummary.includes('导演节奏'), 'T76: 判定依据与导演节奏摘要必须非空');
            if (mode.narrativeCadence) {
              assert.ok(decision.reason.includes('手动指定'), 'T76: 手动指定必须显示依据');
            } else {
              assert.ok(decision.reason.includes('自动判断'), 'T76: 自动判断必须显示依据');
            }
          }
        }
      }
      const autoDialogueDecision = describeCadenceDecision({ targetMinChars: 300, targetMaxChars: 500 });
      assert.equal(autoDialogueDecision.effectiveCadence, 'dialogue', 'T76: 短上限/最小<500 自动判为对话节奏');
      const autoNovelDecision = describeCadenceDecision({ targetMinChars: 2200 });
      assert.equal(autoNovelDecision.effectiveCadence, 'novel', 'T76: 长篇幅无上限自动判为小说叙事');
      assert.equal(shouldInjectCadencePrompt({ narrativeCadence: 'dialogue' }, 'novel'), true, 'T76: 显式选择形态在缺省开关下保持注入');
      assert.equal(shouldInjectCadencePrompt({ cadencePrompts: { dialogue: '自定义' } }, 'novel'), false, 'T76: 仅对对应生效形态的自定义文案触发缺省注入');
      console.log('✅ T76 shouldInjectCadencePrompt / describeCadenceDecision 全组合真值表 PASSED');
    }

    // ==================== T77 (v0.14): 大区删除/改名时 regionAssets 自动清理与迁移 ====================
    {
      const baseMeta77 = makeGenericMeta(true);
      baseMeta77.id = 'wp_t77';
      baseMeta77.regions = [
        { id: 'r_old', name: '旧城' },
        { id: 'r_snow', name: '雪原' },
      ];
      baseMeta77.uiConfig = {
        ...(baseMeta77.uiConfig || {}),
        regionAssets: {
          旧城: 'wp_77/old.png',
          雪原: 'wp_77/snow.png',
          孤儿旧区: 'wp_77/orphan.png',
        },
      };
      const renamed77 = mergeWorldPackMetaPatch(baseMeta77, {
        regions: [
          { id: 'r_old', name: '新城' },
          { id: 'r_snow', name: '雪原' },
        ],
        uiConfig: {
          regionAssets: { 新城: 'wp_77/old.png', 雪原: 'wp_77/snow.png' },
        },
      });
      assert.deepEqual(
        renamed77.uiConfig?.regionAssets,
        { 新城: 'wp_77/old.png', 雪原: 'wp_77/snow.png' },
        'T77: 大区改名显式迁移后旧键与孤儿键必须剔除',
      );
      const deleted77 = mergeWorldPackMetaPatch(baseMeta77, {
        regions: [{ id: 'r_snow', name: '雪原' }],
      });
      assert.deepEqual(
        deleted77.uiConfig?.regionAssets,
        { 雪原: 'wp_77/snow.png' },
        'T77: 删除大区后必须自动清理该大区及孤儿 regionAssets 键',
      );
      const clearedEmptyValues77 = mergeWorldPackMetaPatch(baseMeta77, {
        uiConfig: { regionAssets: { 雪原: '   ', 空城: '' } },
      });
      assert.equal(Object.hasOwn(clearedEmptyValues77.uiConfig || {}, 'regionAssets'), false, 'T77: regionAssets 空值过滤后空对象必须删键');
      const explicitlyCleared77 = mergeWorldPackMetaPatch(baseMeta77, {
        uiConfig: { regionAssets: {} },
      });
      assert.equal(Object.hasOwn(explicitlyCleared77.uiConfig || {}, 'regionAssets'), false, 'T77: 显式空 regionAssets 必须清空删键');
      assert.deepEqual(baseMeta77.regions.map((r) => r.name), ['旧城', '雪原'], 'T77: 合并补丁不得修改原 meta');
      console.log('✅ T77 大区改名迁移 / 删区清理 / 孤儿键剔除 / 空值删键 PASSED');
    }

    // ==================== T78: {{user}} / {{protagonist}} 七链路全贯通（预设 / 开场白 / 词条 / 关系 / Linter / ConditionSpec / StateEffect） ====================
    {
      assert.equal(isProtagonistPlaceholder('{{user}}'), true, 'T78: {{user}} 必须识别为主角占位符');
      assert.equal(isProtagonistPlaceholder(' {{PROTAGONIST}} '), true, 'T78: {{protagonist}}（大小写不敏感）必须识别为主角占位符');
      assert.equal(isProtagonistPlaceholder('{{user}}的师父'), false, 'T78: 非整段占位符不得误判');
      assert.equal(interpolateProtagonistPlaceholders('{{user}}与{{PROTAGONIST}}', '林砚'), '林砚与林砚', 'T78: 占位符纯函数必须全局展开');
      assert.equal(interpolateProtagonistWithAliases('旧名与{{user}}', '林砚', ['旧名']), '林砚与林砚', 'T78: 别名与占位符必须统一展开');
      assert.equal(
        interpolatePresetText('致 {{user}} 与 {{protagonist}}：启程。', { protagonist: '林砚' }),
        '致 林砚 与 林砚：启程。',
        'T78: 预设链路 {{user}} / {{protagonist}} 必须统一替换为当前主角名',
      );
      assert.equal(
        interpolatePresetText('致 {{ user }} 与 {{ PROTAGONIST }}', { protagonist: '林砚' }),
        '致 林砚 与 林砚',
        'T78: 预设链路花括号内含空白与大小写变体必须同样替换',
      );
      const personaSection78 = renderProtagonistPersonaSection({
        name: '林砚',
        profile: '{{user}}出身寒门，随身携带半枚玉钥。',
      });
      assert.ok(personaSection78.includes('主角姓名：林砚'), 'T78: 面具区块必须渲染真实主角姓名');
      assert.ok(personaSection78.includes('林砚出身寒门'), 'T78: 面具档案内 {{user}} 必须展开为主角姓名');
      assert.ok(!personaSection78.includes('{{user}}'), 'T78: 面具区块内不得残留占位符');

      const dirs78Root = path.join(tmpDir, 't78_root');
      const dirs78 = ['worldpacks', 'saves', 'presets', 'assets', 'tmp'].map((n) => path.join(dirs78Root, n));
      for (const d of dirs78) fs.mkdirSync(d, { recursive: true });
      const meta78 = makeGenericMeta(false);
      meta78.id = 'wp_t78';
      meta78.protagonistName = '默认名';
      meta78.defaultProtagonistProfile = '默认 {{user}} 档案';
      meta78.capabilities = {
        ...meta78.capabilities,
        worldEntities: { enabled: true, kinds: ['item', 'faction', 'place', 'rule'] },
        entityMetrics: { protagonist: true, character: true, faction: true },
      };
      meta78.characterMetrics = [{ key: 'trust', label: '信任', min: 0, max: 100, defaultValue: 50 }];
      meta78.factionMetrics = [{ key: 'power', label: '实力', min: 0, max: 100, defaultValue: 50 }];

      const state78 = makeGenericState('雪原驿');
      state78.protagonist.name = '林砚';
      state78.characters['林青'] = {
        tier: 'vip',
        role: '旧识',
        attitude: '友善',
        delta: '在场',
        status: '活跃',
        location: '雪原驿',
        cse: { core: '干练', adaptive: '护短', situational: '整理行囊' },
        directedStances: {},
        cseHistory: [],
        metrics: { trust: 60 },
      };
      state78.characters['林砚'] = {
        tier: 'core',
        role: '主角',
        attitude: '坚定',
        delta: '在场',
        status: '活跃',
        location: '雪原驿',
        cse: { core: '机敏', adaptive: '谨慎', situational: '查验密令' },
        directedStances: {},
        cseHistory: [],
        metrics: { trust: 60 },
      };
      state78.worldEntities = {
        'item:密令': {
          key: 'item:密令',
          name: '密令',
          kind: 'item',
          status: 'active',
          owner: '{{user}}',
          summary: '主角持有的密令',
          createdTurnId: 't0',
          updatedTurnId: 't0',
        },
        'faction:青盟': {
          key: 'faction:青盟',
          name: '青盟',
          kind: 'faction',
          status: 'active',
          owner: '林砚',
          summary: '主角一方势力',
          metrics: { power: 80 },
          createdTurnId: 't0',
          updatedTurnId: 't0',
        },
      };

      const constEntity78 = makeStaticEntity({
        id: 'ent_t78_const',
        comment: '常驻信物规则',
        category: 'rule',
        activationPolicy: 'always',
        priority: 110,
        directoryVisibility: 'hidden',
        content: '常驻规则：{{user}} 拥有旧王朝血脉，{{protagonist}} 是持钥人。',
      });
      const charEntity78 = makeStaticEntity({
        id: 'ent_t78_linqing',
        comment: '林青档案',
        category: 'character',
        mvuNames: ['林青'],
        aliases: ['阿青'],
        card: '{{user}}与林青的旧债',
        content: '动态词条：{{user}}曾救下林青，{{protagonist}}欠林青一命。',
      });
      const rel78User = {
        id: 'rel_t78_user_linqing',
        fromName: '{{user}}',
        toName: '林青',
        relationType: '旧识',
        description: '{{user}}是林青的旧识',
        minPhase: 1,
        autoPull: false,
      };
      const rel78PullTo = {
        id: 'rel_t78_pull_to',
        fromName: '{{user}}',
        toName: '影卫',
        relationType: '暗卫',
        description: '{{protagonist}}的影卫',
        minPhase: 1,
        autoPull: true,
      };
      const rel78PullFrom = {
        id: 'rel_t78_pull_from',
        fromName: '暗哨',
        toName: '{{protagonist}}',
        relationType: '眼线',
        description: '{{user}}的眼线',
        minPhase: 1,
        autoPull: true,
      };
      const rel78Both = {
        id: 'rel_t78_both',
        fromName: '{{user}}',
        toName: '{{protagonist}}',
        relationType: '自身',
        description: '{{user}}与{{protagonist}}同体',
        minPhase: 1,
        autoPull: false,
      };

      // 词条渲染链路（常驻 + 动态全卡/摘要卡）
      const constLore78 = renderConstantLore([constEntity78], '林砚');
      assert.ok(constLore78.includes('林砚 拥有旧王朝血脉，林砚 是持钥人。'), 'T78: 常驻词条渲染必须展开双占位符');
      const fullCard78 = renderFullEntityCard(charEntity78, state78, ['林砚'], [], false, meta78, '林砚');
      assert.ok(fullCard78.includes('动态词条：林砚曾救下林青，林砚欠林青一命。'), 'T78: 动态全卡渲染必须展开占位符');
      const summaryCard78 = renderSummaryEntityCard(charEntity78, state78, meta78, '林砚');
      assert.ok(summaryCard78.includes('林砚与林青的旧债'), 'T78: 动态摘要卡渲染必须展开占位符');

      // 1-hop 关系联查与 auto_pull（数据库原行不得被改写）
      const wp78 = seedWorldPack(
        path.join(tmpDir, 't78_direct.worldpack.sqlite'),
        meta78,
        state78,
        [constEntity78, charEntity78],
        [rel78User, rel78PullTo, rel78PullFrom, rel78Both],
        [],
      );
      openStores.push(wp78);
      const relHit78 = wp78.getRelationsForNames(['林青'], 1, 16, '林砚').find((r) => r.id === 'rel_t78_user_linqing');
      assert.ok(relHit78, 'T78: 关系端点 {{user}} 必须匹配当前主角并返回关系');
      assert.equal(relHit78!.fromName, '林砚', 'T78: 返回的关系副本必须展开占位符');
      assert.equal(relHit78!.description, '林砚是林青的旧识', 'T78: 关系描述内占位符必须展开');
      assert.equal(
        wp78.listRelations().find((r) => r.id === 'rel_t78_user_linqing')!.fromName,
        '{{user}}',
        'T78: 关系占位符展开不得污染数据库原始行',
      );
      const pulls78 = wp78.getAutoPullNeighbors(['无关路人'], 1, '林砚');
      const pullTo78 = pulls78.find((p) => p.targetName === '影卫');
      assert.ok(pullTo78, 'T78: auto_pull 关系以 {{user}} 为源端点时必须拉起源目标');
      assert.equal(pullTo78!.relation.fromName, '林砚');
      assert.equal(pullTo78!.relation.description, '林砚的影卫');
      const pullFrom78 = pulls78.find((p) => p.targetName === '暗哨');
      assert.ok(pullFrom78, 'T78: auto_pull 关系以 {{user}} 为对端时必须拉起源目标');
      assert.equal(pullFrom78!.relation.toName, '林砚');
      assert.equal(pullFrom78!.relation.description, '林砚的眼线');

      // Linter 放行占位符关系端点与 onFireEffects 占位符目标，规则总数保持不变
      const lintMeta78: WorldPackMeta = {
        ...meta78,
        capabilities: { ...meta78.capabilities, directives: true },
        customModules: [
          {
            id: 'mod_t78',
            label: '{{user}}的密录',
            schema: 'kv_map',
            writerRule: '记录{{protagonist}}的动向。',
            chroniclerRule: '记录{{user}}的动向变化。',
            fields: [{ key: 'note', label: '备注' }],
          },
        ],
        storyDirectives: [
          {
            id: 'dir_t78',
            title: '{{user}}启程指引',
            kind: 'scheduled_event',
            lifecycle: 'once',
            condition: { minElapsedDays: 0 },
            instruction: '{{user}}需与{{protagonist}}清点密令。',
            onFireEffects: [
              { kind: 'world_entity', entityKind: 'item', name: '密令', owner: '{{user}}', status: 'active', summary: '密令' },
              { kind: 'meter', scope: 'character', target: '{{protagonist}}', meterKey: 'trust', op: 'delta', value: 5 },
            ],
          },
        ],
      };
      const lintReport78 = lintWorldPack({
        meta: lintMeta78,
        scenarios: [{ id: 'scenario_default', title: '默认场景', description: '', initialState: state78 }],
        entities: [constEntity78, charEntity78],
        relations: [rel78User, rel78Both],
        openings: [{ scenarioId: 'scenario_default',
          id: 'op_t78',
          title: '序幕',
          description: '雪原启程',
          content: '{{user}}醒来。',
          initialLocation: '雪原驿',
        }],
      });
      assert.equal(
        [...lintReport78.errors, ...lintReport78.warnings].filter((x) => x.code === 'DANGLING_RELATION_NAME').length,
        0,
        'T78: Linter 必须放行 {{user}} / {{protagonist}} 关系端点',
      );
      assert.equal(
        [...lintReport78.errors, ...lintReport78.warnings].filter((x) => x.code === 'EFFECT_DANGLING_REF').length,
        0,
        'T78: Linter 必须放行 onFireEffects 中 {{user}} / {{protagonist}} 角色目标与物主',
      );

      // 指令与自定义模块运行时文案及 onFireEffects 摘要展开占位符
      const dirEval78 = evaluateStoryDirectives({
        meta: lintMeta78,
        state: alignInitialStateProtagonist(state78, '林砚'),
        currentRegion: '北境',
        allEntities: [constEntity78, charEntity78],
      });
      assert.ok(
        dirEval78.storyDirectivesText.includes('林砚启程指引') &&
          dirEval78.storyDirectivesText.includes('林砚需与林砚清点密令') &&
          dirEval78.storyDirectivesText.includes('林砚·信任 +5') &&
          !dirEval78.storyDirectivesText.includes('{{user}}') &&
          !dirEval78.storyDirectivesText.includes('{{protagonist}}'),
        'T78: evaluateStoryDirectives 必须展开指令标题、正文与 onFireEffects 摘要中的占位符',
      );
      const modEval78 = evaluateActiveCustomModules({
        meta: lintMeta78,
        state: alignInitialStateProtagonist(state78, '林砚'),
        currentRegion: '北境',
        allEntities: [constEntity78, charEntity78],
      });
      assert.ok(
        modEval78.customModulesText.includes('林砚的密录') &&
          modEval78.customModulesText.includes('记录林砚的动向') &&
          !modEval78.customModulesText.includes('{{user}}') &&
          !modEval78.customModulesText.includes('{{protagonist}}'),
        'T78: evaluateActiveCustomModules 必须展开模块标题与 writerRule 中的占位符',
      );

      // ConditionSpec 动态求值（主角占位符在人物状态 / 指标 / 世界实体物主三处解析）
      const cond78: ConditionSpec = {
        characterChecks: [{ name: '{{protagonist}}', status: '活跃' }],
        metricChecks: [{ scope: 'character', target: '{{user}}', key: 'trust', op: 'gte', value: 60 }],
        worldEntityChecks: [{ name: '密令', kind: 'item', status: 'active', owner: '{{user}}' }],
      };
      const condState78 = alignInitialStateProtagonist(state78, '林砚');
      const condResult78 = evaluateConditionSpec(cond78, {
        meta: meta78,
        state: condState78,
        currentRegion: '北境',
        allEntities: [constEntity78, charEntity78],
      });
      assert.equal(
        condResult78.matched,
        true,
        `T78: ConditionSpec 必须按当前主角名解析占位符（失败项：${condResult78.failedChecks.join(';')}）`,
      );

      // StateEffect 动态编译（world_entity owner 与 character meter target 展开）
      const effects78: StateEffect[] = [
        { kind: 'world_entity', entityKind: 'item', name: '密令', owner: '{{user}}', status: 'active', summary: '密令' },
        { kind: 'meter', scope: 'character', target: '{{protagonist}}', meterKey: 'trust', op: 'delta', value: 5 },
      ];
      const events78 = compileStateEffectsToEvents(effects78, { meta: meta78, protagonistName: '林砚' });
      const entityEv78 = events78.find((e) => e.type === 'WORLD_ENTITY_UPSERTED');
      assert.ok(
        entityEv78 && entityEv78.type === 'WORLD_ENTITY_UPSERTED' && entityEv78.owner === '林砚',
        'T78: StateEffect world_entity owner 占位符必须展开为当前主角名',
      );
      const meterEv78 = events78.find((e) => e.type === 'METER_CHANGED');
      assert.ok(
        meterEv78 && meterEv78.type === 'METER_CHANGED' && meterEv78.scope === 'character' && meterEv78.target === '林砚',
        'T78: StateEffect meter target 占位符必须展开为当前主角名',
      );

      // 第 0 回开场白落盘（POST /api/saves 展开 {{user}} / {{protagonist}}）
      const opening78: WorldPackOpening = { scenarioId: 'scenario_default',
        id: 'op_t78',
        title: '序幕',
        description: '{{user}}启程',
        content: '序章：{{user}}在雪原醒来，{{protagonist}}握紧密令。',
        initialLocation: '雪原驿',
      };
      const wp78App = seedWorldPack(
        path.join(dirs78[0], `${meta78.id}.worldpack.sqlite`),
        meta78,
        state78,
        [constEntity78, charEntity78],
        [rel78User],
        [opening78],
      );
      wp78App.close();
      const ctx78 = createAppContext({
        savesDir: dirs78[1],
        worldPacksDir: dirs78[0],
        presetsDir: dirs78[2],
        assetsDir: dirs78[3],
        tmpDir: dirs78[4],
        personasPath: path.join(dirs78Root, 'personas.json'),
        aftermathQueue: new AftermathQueueManager(),
        coordinator: new SaveMutationCoordinator(),
        skipProcessHooks: true,
      });
      const createRes78 = await ctx78.app.request('/api/saves', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          worldPackId: meta78.id,
          openingId: 'op_t78',
          title: 'T78 开场白',
          persona: { mode: 'custom', name: '林砚', profile: '{{user}}是游方剑客' },
        }),
      });
      assert.equal(createRes78.status, 200, 'T78: 第 0 回建档必须成功');
      const created78 = await createRes78.json() as {
        meta: SaveMeta;
        worldPackMeta?: WorldPackMeta;
        turns: TurnRecord[];
        state: LiveWorldState;
      };
      assert.equal(
        created78.turns[0].proseText,
        '序章：林砚在雪原醒来，林砚握紧密令。',
        'T78: 第 0 回开场白落盘必须展开双占位符',
      );
      assert.equal(
        created78.worldPackMeta?.protagonistName,
        '林砚',
        'T78: 建档响应 worldPackMeta 必须同步为存档冻结主角名',
      );
      assert.equal(created78.meta.persona.profile, '林砚是游方剑客', 'T78: 面具档案占位符必须展开');
      assert.equal(created78.state.protagonist.name, '林砚', 'T78: 初始状态主角必须对齐建档面具名');
      assert.equal(
        created78.state.worldEntities?.['item:密令']?.owner,
        '林砚',
        'T78: 初始世界实体 owner 占位符必须随建档面具对齐',
      );
      console.log('✅ T78 {{user}} / {{protagonist}} 七链路全贯通 PASSED');
    }

    // ==================== T79: alignInitialStateProtagonist 全量同步 ====================
    {
      const state79 = makeGenericState('雪原驿');
      state79.protagonist.name = '旧名';
      state79.worldEntities = {
        'item:密令': {
          key: 'item:密令',
          name: '密令',
          kind: 'item',
          status: 'active',
          owner: '{{user}}',
          summary: '密令',
          createdTurnId: 't0',
          updatedTurnId: 't0',
        },
        'item:旧物': {
          key: 'item:旧物',
          name: '旧物',
          kind: 'item',
          status: 'active',
          owner: '旧名',
          summary: '旧物',
          createdTurnId: 't0',
          updatedTurnId: 't0',
        },
        'place:旧宅': {
          key: 'place:旧宅',
          name: '旧宅',
          kind: 'place',
          status: 'active',
          owner: '过去名',
          summary: '旧宅',
          createdTurnId: 't0',
          updatedTurnId: 't0',
        },
        'faction:某派': {
          key: 'faction:某派',
          name: '某派',
          kind: 'faction',
          status: 'active',
          owner: '路人甲',
          summary: '某派',
          createdTurnId: 't0',
          updatedTurnId: 't0',
        },
      };
      state79.characters['陆青'].directedStances = {
        '{{user}}': {
          toward: '旧名',
          stance: '暗中提防',
          visibility: 'observable',
          updatedTurnId: 't0',
        },
        '白羽': {
          toward: '白羽',
          stance: '礼貌疏离',
          visibility: 'observable',
          updatedTurnId: 't0',
        },
      };
      state79.characters['白羽'].directedStances = {
        '旧名': {
          toward: '旧名',
          stance: '效忠',
          visibility: 'observable',
          updatedTurnId: 't0',
        },
        '陆青': {
          toward: '陆青',
          stance: '同僚',
          visibility: 'observable',
          updatedTurnId: 't0',
        },
      };
      state79.openLoops = [
        {
          loopId: 'loop_t79_1',
          kind: 'clue',
          title: '未解旧案',
          detail: '旧案线索',
          owner: '{{user}}',
          counterparty: '旧名',
          status: 'open',
          createdTurnId: 't0',
          updatedTurnId: 't0',
        },
        {
          loopId: 'loop_t79_2',
          kind: 'task',
          title: '无关支线',
          detail: '路人支线',
          owner: '路人甲',
          counterparty: '陆青',
          status: 'open',
          createdTurnId: 't0',
          updatedTurnId: 't0',
        },
      ];
      state79.epistemicFacts = [
        {
          factId: 'fact_t79_1',
          summary: '主角身世之谜',
          visibility: 'private',
          knownBy: ['{{user}}', '旧名', '陆青', '{{protagonist}}'],
          turnId: 't0',
          misconceptions: [
            { holder: '{{user}}', belief: '以为自己是孤儿' },
            { holder: '旧名', belief: '以为旧物无主' },
            { holder: '陆青', belief: '以为主角早已离世' },
          ],
        },
      ];
      const aligned79 = alignInitialStateProtagonist(state79, ' 林砚 ', ['过去名']);
      assert.equal(aligned79.protagonist.name, '林砚', 'T79: protagonist.name 必须对齐并 trim');
      assert.equal(aligned79.worldEntities!['item:密令'].owner, '林砚', 'T79: owner 占位符必须同步');
      assert.equal(aligned79.worldEntities!['item:旧物'].owner, '林砚', 'T79: owner 原主角名必须同步');
      assert.equal(aligned79.worldEntities!['place:旧宅'].owner, '林砚', 'T79: owner previousOwnerNames 必须同步');
      assert.equal(aligned79.worldEntities!['faction:某派'].owner, '路人甲', 'T79: 无关 owner 不得被改写');

      const luStances79 = aligned79.characters['陆青'].directedStances;
      assert.ok(luStances79['林砚'], 'T79: directedStances 占位符键必须同步为新主角名');
      assert.equal(luStances79['林砚'].toward, '林砚', 'T79: directedStances.toward 必须同步');
      assert.ok(!luStances79['{{user}}'], 'T79: 旧占位符键不得残留');
      assert.ok(luStances79['白羽'] && luStances79['白羽'].toward === '白羽', 'T79: 无关定向态度必须保留');
      const baiStances79 = aligned79.characters['白羽'].directedStances;
      assert.ok(baiStances79['林砚'], 'T79: directedStances 原主角名键必须同步');
      assert.equal(baiStances79['林砚'].toward, '林砚');
      assert.ok(baiStances79['陆青'] && baiStances79['陆青'].toward === '陆青');

      assert.equal(aligned79.openLoops[0].owner, '林砚', 'T79: openLoops.owner 必须同步');
      assert.equal(aligned79.openLoops[0].counterparty, '林砚', 'T79: openLoops.counterparty 必须同步');
      assert.equal(aligned79.openLoops[1].owner, '路人甲', 'T79: 无关悬念 owner 必须保留');
      assert.equal(aligned79.openLoops[1].counterparty, '陆青', 'T79: 无关悬念 counterparty 必须保留');

      assert.deepEqual(
        aligned79.epistemicFacts[0].knownBy,
        ['林砚', '陆青'],
        'T79: epistemicFacts.knownBy 必须同步并去重',
      );
      assert.equal(aligned79.epistemicFacts[0].misconceptions![0].holder, '林砚', 'T79: 误解占位符 holder 必须同步');
      assert.equal(aligned79.epistemicFacts[0].misconceptions![1].holder, '林砚', 'T79: 误解旧名 holder 必须同步');
      assert.equal(aligned79.epistemicFacts[0].misconceptions![2].holder, '陆青', 'T79: 无关误解 holder 必须保留');

      // 输入对象不得被原地修改
      assert.equal(state79.protagonist.name, '旧名', 'T79: 对齐必须返回克隆，不得原地修改输入状态');
      assert.equal(state79.worldEntities!['item:密令'].owner, '{{user}}', 'T79: 输入 worldEntities.owner 不得被修改');
      assert.ok(state79.characters['陆青'].directedStances['{{user}}'], 'T79: 输入 directedStances 不得被修改');
      assert.equal(state79.openLoops[0].owner, '{{user}}', 'T79: 输入 openLoops 不得被修改');
      assert.deepEqual(state79.epistemicFacts[0].knownBy, ['{{user}}', '旧名', '陆青', '{{protagonist}}']);
      console.log('✅ T79 alignInitialStateProtagonist 全量同步且不修改输入 PASSED');
    }

    // ==================== T80: L0 <protagonist_persona> Pass 1 Deep / Pass 2 / Copilot 三入口同源 ====================
    {
      const t80PresetDir = path.join(tmpDir, 't80_presets');
      fs.mkdirSync(t80PresetDir, { recursive: true });
      const pe80 = new PresetEngine(t80PresetDir);
      const preset80 = pe80.ensureDefaultPreset();
      const meta80 = makeGenericMeta(false);
      meta80.id = 'wp_t80';
      meta80.protagonistName = '默认主角';
      meta80.defaultProtagonistProfile = '默认主角档案（不得注入）';
      const state80 = makeGenericState('雪原驿');
      state80.protagonist.name = '林栖';
      const const80 = makeStaticEntity({
        id: 'ent_t80_rule',
        comment: '血脉公理',
        category: 'rule',
        activationPolicy: 'always',
        priority: 120,
        directoryVisibility: 'hidden',
        content: '{{user}}持有旧王朝血脉；{{protagonist}}是唯一继承人。',
      });
      const all80 = [const80];
      const persona80 = {
        source: 'global_persona' as const,
        name: '林栖',
        profile: '游医 {{user}}，擅长辨认毒草。',
        personaId: 'persona_t80',
      };

      const origFetch80 = globalThis.fetch;
      let p1ReqBody80 = '';
      globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
        p1ReqBody80 = String(init?.body || '');
        return new Response(JSON.stringify({
          content: [{
            type: 'text',
            text: JSON.stringify({
              sceneSummary: '探查血脉',
              presentCharacters: ['林栖'],
              beats: [{ act: 1, goal: '验证血脉', tensionOrTwist: '暗流涌动', characterAgendas: [] }],
              antiComplianceNotes: [],
              safetyNails: [],
              handoffHook: '交权',
              targetMinChars: 1200,
            }),
          }],
          usage: { input_tokens: 1, output_tokens: 1 },
        }), { status: 200 });
      }) as typeof fetch;
      try {
        await runPass1Director({
          meta: meta80,
          preset: preset80,
          presetEngine: pe80,
          state: state80,
          compiled: makeMinimalCompiled(),
          recentTurns: [],
          actionIntent: { text: '探查血脉', directorMode: 'deep' },
          allEntities: all80,
          constantEntities: all80,
          currentRegion: '北境',
          protagonistPersona: persona80,
        });
      } finally {
        globalThis.fetch = origFetch80;
      }
      const p1Body80 = JSON.parse(p1ReqBody80) as { system?: Array<{ text?: string }> };
      const p1Joined80 = (p1Body80.system || []).map((b) => b.text || '').join('\n');

      const p2Prompt80 = assemblePass2WriterPrompt({
        meta: meta80,
        constantEntities: all80,
        demotedAlwaysEntities: [],
        allEntities: all80,
        preset: preset80,
        presetEngine: pe80,
        state: state80,
        l2Volumes: [],
        windowTurns: [],
        compiled: makeMinimalCompiled(),
        directorSheet: makeTestDirectorSheet({
          sceneSummary: '探查血脉',
          presentCharacters: ['林栖'],
        }),
        actionIntent: { text: '探查血脉', directorMode: 'turbo' },
        protagonistPersona: persona80,
      });
      const p2Joined80 = p2Prompt80.systemBlocks.map((b) => b.text).join('\n');

      const copPrompt80 = assembleCopilotPrompt({
        meta: meta80,
        constantEntities: all80,
        demotedAlwaysEntities: [],
        allEntities: all80,
        preset: preset80,
        state: state80,
        l2Volumes: [],
        windowTurns: [],
        compiled: makeMinimalCompiled(),
        history: [],
        question: '请分析主角当前处境。',
        protagonistPersona: persona80,
      });
      const copJoined80 = copPrompt80.systemBlocks.map((b) => b.text).join('\n');

      const extractXml80 = (text: string, tag: string): string =>
        text.match(new RegExp(`<${tag}>[\\s\\S]*?<\\/${tag}>`))?.[0] || '';
      const personaBlock80 = extractXml80(p2Joined80, 'protagonist_persona');
      assert.ok(personaBlock80, 'T80: Pass 2 必须包含 <protagonist_persona>');
      assert.equal(
        extractXml80(p1Joined80, 'protagonist_persona'),
        personaBlock80,
        'T80: Pass 1 Deep 与 Pass 2 的 <protagonist_persona> 必须逐字节一致',
      );
      assert.equal(
        extractXml80(copJoined80, 'protagonist_persona'),
        personaBlock80,
        'T80: Copilot 与 Pass 2 的 <protagonist_persona> 必须逐字节一致',
      );
      assert.ok(personaBlock80.includes('主角姓名：林栖'), 'T80: <protagonist_persona> 必须注入全局面具姓名');
      assert.ok(personaBlock80.includes('游医 林栖，擅长辨认毒草。'), 'T80: 面具档案内占位符必须展开');
      assert.ok(!personaBlock80.includes('{{user}}'), 'T80: 面具区块不得残留占位符');

      const constantLore80 = extractXml80(p2Joined80, 'constant_lore');
      assert.ok(constantLore80, 'T80: Pass 2 必须包含 <constant_lore>');
      assert.equal(
        extractXml80(p1Joined80, 'constant_lore'),
        constantLore80,
        'T80: Pass 1 Deep 与 Pass 2 的 <constant_lore> 必须逐字节一致',
      );
      assert.equal(
        extractXml80(copJoined80, 'constant_lore'),
        constantLore80,
        'T80: Copilot 与 Pass 2 的 <constant_lore> 必须逐字节一致',
      );
      assert.ok(constantLore80.includes('林栖持有旧王朝血脉；林栖是唯一继承人。'), 'T80: 常驻词条占位符必须按全局面具名展开');
      assert.ok(!constantLore80.includes('默认主角'), 'T80: 选用全局面具后 <constant_lore> 不得残留作品默认主角名');
      assert.ok(!constantLore80.includes('{{user}}') && !constantLore80.includes('{{protagonist}}'), 'T80: <constant_lore> 不得残留占位符');

      for (const [label, text] of [
        ['Pass 1 Deep', p1Joined80],
        ['Pass 2', p2Joined80],
        ['Copilot', copJoined80],
      ] as const) {
        assert.ok(
          text.indexOf('<protagonist_persona>') >= 0 &&
            text.indexOf('<protagonist_persona>') < text.indexOf('<constant_lore>'),
          `T80: ${label} 必须将 <protagonist_persona> 置于 <constant_lore> 之前`,
        );
      }
      console.log('✅ T80 <protagonist_persona> 三入口 L0 逐字节同源且常驻词条无默认主角残留 PASSED');
    }

    // ==================== T81: 存档面具快照冻结隔离（改/删面具、forkSave、第 0 回 switchOpening） ====================
    {
      const root81 = path.join(tmpDir, 't81_root');
      const dirs81 = ['worldpacks', 'saves', 'presets', 'assets', 'tmp'].map((n) => path.join(root81, n));
      for (const d of dirs81) fs.mkdirSync(d, { recursive: true });
      const meta81 = makeGenericMeta(false);
      meta81.id = 'wp_t81';
      meta81.protagonistMode = 'customizable';
      meta81.protagonistName = '作品旧名';
      meta81.defaultProtagonistProfile = '默认 {{user}} 人设';
      const state81 = makeGenericState('雪原驿');
      state81.protagonist.name = '作品旧名';
      const wp81Seed = seedWorldPack(
        path.join(dirs81[0], `${meta81.id}.worldpack.sqlite`),
        meta81,
        state81,
        [],
        [],
        [
          { scenarioId: 'scenario_default', id: 'op81a', title: '初章', description: 'd1', content: '初章：{{user}}背着药箱走来。', initialLocation: '雪原驿' },
          { scenarioId: 'scenario_default', id: 'op81b', title: '新章', description: 'd2', content: '新序章：{{user}}与{{protagonist}}推开木门。', initialLocation: '雪原驿' },
        ],
      );
      wp81Seed.close();
      const ctx81 = createAppContext({
        savesDir: dirs81[1],
        worldPacksDir: dirs81[0],
        presetsDir: dirs81[2],
        assetsDir: dirs81[3],
        tmpDir: dirs81[4],
        personasPath: path.join(root81, 'personas.json'),
        aftermathQueue: new AftermathQueueManager(),
        coordinator: new SaveMutationCoordinator(),
        skipProcessHooks: true,
      });
      const req81 = (urlPath: string, init?: RequestInit) => ctx81.app.request(urlPath, {
        headers: { 'content-type': 'application/json', ...(init?.headers || {}) },
        ...init,
      });
      const personaRes81 = await req81('/api/personas', {
        method: 'POST',
        body: JSON.stringify({ name: '林栖', profile: '游医 {{user}}' }),
      });
      assert.equal(personaRes81.status, 201, 'T81: 全局面具必须创建成功');
      const persona81 = (await personaRes81.json() as { persona: { id: string } }).persona;
      const saveRes81 = await req81('/api/saves', {
        method: 'POST',
        body: JSON.stringify({
          worldPackId: meta81.id,
          openingId: 'op81a',
          title: 'T81 快照',
          persona: { mode: 'global_persona', personaId: persona81.id },
        }),
      });
      assert.equal(saveRes81.status, 200, 'T81: 引用全局面具建档必须成功');
      const save81 = await saveRes81.json() as {
        meta: SaveMeta;
        turns: TurnRecord[];
        state: LiveWorldState;
      };
      const expectedPersona81 = {
        source: 'global_persona' as const,
        name: '林栖',
        profile: '游医 林栖',
        personaId: persona81.id,
      };
      assert.deepEqual(save81.meta.persona, expectedPersona81, 'T81: 建档必须冻结全局面具快照');
      assert.equal(
        save81.turns[0].proseText,
        '初章：林栖背着药箱走来。',
        'T81: 第 0 回开场白必须按全局面具名展开',
      );

      const updateRes81 = await req81(`/api/personas/${persona81.id}`, {
        method: 'PUT',
        body: JSON.stringify({ name: '顾雪', profile: '换了一副人设' }),
      });
      assert.equal(updateRes81.status, 200, 'T81: 修改全局面具必须成功');
      const detailAfterUpdate81 = await (await req81(`/api/saves/${save81.meta.id}`)).json() as { meta: SaveMeta };
      assert.deepEqual(detailAfterUpdate81.meta.persona, expectedPersona81, 'T81: 修改全局面具不得影响已建档快照');

      const delRes81 = await req81(`/api/personas/${persona81.id}`, { method: 'DELETE' });
      assert.equal(delRes81.status, 200, 'T81: 删除全局面具必须成功');
      const detailAfterDelete81 = await (await req81(`/api/saves/${save81.meta.id}`)).json() as { meta: SaveMeta };
      assert.deepEqual(detailAfterDelete81.meta.persona, expectedPersona81, 'T81: 删除全局面具不得影响已建档快照');

      const forkRes81 = await req81(`/api/saves/${save81.meta.id}/fork`, {
        method: 'POST',
        body: JSON.stringify({ turnId: save81.meta.headTurnId, title: 'T81 分叉' }),
      });
      assert.equal(forkRes81.status, 200, 'T81: forkSave 必须成功');
      const forked81 = await forkRes81.json() as { newSaveId: string; detail: { meta: SaveMeta } };
      assert.deepEqual(forked81.detail.meta.persona, expectedPersona81, 'T81: forkSave 必须完整继承面具快照');
      const forkStore81 = new SaveStore(path.join(dirs81[1], `${forked81.newSaveId}.sqlite`));
      openStores.push(forkStore81);
      assert.deepEqual(forkStore81.getMeta().persona, expectedPersona81, 'T81: 分叉落盘存档必须持久化面具快照');
      forkStore81.close();

      const switchRes81 = await req81(`/api/saves/${save81.meta.id}/opening`, {
        method: 'PATCH',
        body: JSON.stringify({ openingId: 'op81b' }),
      });
      assert.equal(switchRes81.status, 200, 'T81: 第 0 回切换开场白必须成功');
      const switched81 = await switchRes81.json() as {
        meta: SaveMeta;
        turns: TurnRecord[];
        state: LiveWorldState;
      };
      assert.deepEqual(switched81.meta.persona, expectedPersona81, 'T81: switchOpening 必须保留已冻结面具快照');
      assert.equal(
        switched81.turns[0].proseText,
        '新序章：林栖与林栖推开木门。',
        'T81: switchOpening 新开场白 {{user}} / {{protagonist}} 必须展开为面具名',
      );
      assert.equal(switched81.state.protagonist.name, '林栖', 'T81: switchOpening 后状态主角必须保持面具名');
      console.log('✅ T81 存档面具快照冻结隔离（改/删面具、fork、switchOpening）PASSED');
    }

    // ==================== T82: scanProtagonistRenameReferences 覆盖 defaultProtagonistProfile 与全类别词条 ====================
    {
      const from82 = '沈砚';
      const meta82 = makeGenericMeta(false);
      meta82.defaultProtagonistProfile = '旧名沈砚出身寒门，后改名换姓。';
      const state82 = makeGenericState('雪原驿');
      state82.protagonist.name = from82;
      state82.worldEntities = {
        'item:旧物': {
          key: 'item:旧物',
          name: '旧物',
          kind: 'item',
          status: 'active',
          owner: from82,
          summary: '旧物',
          createdTurnId: 't0',
          updatedTurnId: 't0',
        },
      };
      state82.characters['陆青'].directedStances = {
        [from82]: {
          toward: from82,
          stance: '旧识',
          visibility: 'observable',
          updatedTurnId: 't0',
        },
      };
      state82.openLoops = [
        {
          loopId: 'loop_t82',
          kind: 'clue',
          title: '未解旧案',
          detail: '旧案线索',
          owner: from82,
          counterparty: from82,
          status: 'open',
          createdTurnId: 't0',
          updatedTurnId: 't0',
        },
      ];
      state82.epistemicFacts = [
        {
          factId: 'fact_t82',
          summary: '沈砚身世之谜',
          visibility: 'private',
          knownBy: [from82],
          turnId: 't0',
          misconceptions: [{ holder: from82, belief: '以为自己是孤儿' }],
        },
      ];
      const otherCategories82 = ['institution', 'event', 'secret', 'scene_geo', 'rule', 'culture', 'item'] as const;
      const entities82: WorldPackEntity[] = [
        makeStaticEntity({
          id: 'ent_t82_char',
          comment: '沈砚本体',
          category: 'character',
          mvuNames: ['沈砚'],
          aliases: ['阿砚'],
          card: '人物卡面',
          content: '人物正文',
        }),
        ...otherCategories82.map((category, idx) => makeStaticEntity({
          id: `ent_t82_${idx}_${category}`,
          comment: `全类词条-${category}`,
          category,
          card: `${from82}卡面-${category}`,
          content: `${from82}正文-${category}`,
        })),
      ];
      const relations82: WorldPackRelation[] = [
        {
          id: 'rel_t82',
          fromName: from82,
          toName: '陆青',
          relationType: '旧识',
          description: `${from82}与陆青是旧识`,
          minPhase: 1,
          autoPull: false,
        },
      ];
      const openings82: WorldPackOpening[] = [
        { scenarioId: 'scenario_default',
          id: 'op_t82',
          title: '沈砚序幕',
          description: `${from82}的开局描述`,
          content: `${from82}在雪原醒来。`,
          initialLocation: '雪原驿',
        },
      ];
      const impact82 = scanProtagonistRenameReferences({
        meta: meta82,
        scenarios: [{ id: 'scenario_default', title: '默认场景', description: '', initialState: state82 }],
        entities: entities82,
        relations: relations82,
        openings: openings82,
        from: from82,
        to: '林砚',
      });
      assert.ok(
        impact82.literal.includes('作品默认主角档案（defaultProtagonistProfile）'),
        'T82: 改名影响扫描必须覆盖 defaultProtagonistProfile',
      );
      assert.ok(
        impact82.literal.some((x) => x.includes('人物档案「沈砚本体」的名称 / 别名')),
        'T82: 人物类别词条名称 / 别名命中必须检出',
      );
      for (const category of otherCategories82) {
        assert.ok(
          impact82.literal.some((x) => x.includes(`全类词条-${category}`)),
          `T82: ${category} 分类词条卡面 / 正文命中不得漏检`,
        );
      }
      assert.ok(
        impact82.literal.some((x) => x.includes('人物关系「沈砚 → 陆青」')),
        'T82: 人物关系命中必须检出',
      );
      assert.ok(
        impact82.literal.some((x) => x.includes('开场白「沈砚序幕」正文')) &&
          impact82.literal.some((x) => x.includes('开场白「沈砚序幕」描述')) &&
          impact82.literal.some((x) => x.includes('开场白「沈砚序幕」标题')),
        'T82: 开场白标题 / 描述 / 正文命中必须全部检出',
      );
      assert.ok(
        impact82.structural.some((x) => x.includes('初始状态主角姓名')) &&
          impact82.structural.some((x) => x.includes('初始世界实体物主')) &&
          impact82.structural.some((x) => x.includes('定向态度')) &&
          impact82.structural.some((x) => x.includes('悬念')) &&
          impact82.structural.some((x) => x.includes('认知事实')),
        'T82: 初始状态结构性引用命中必须全部检出',
      );
      const shortState82 = makeGenericState('雪原驿');
      shortState82.protagonist.name = '林';
      shortState82.characters['陆青'].directedStances = {
        林青: { toward: '林青', stance: '盟友', visibility: 'observable', updatedTurnId: 't0' },
      };
      const shortImpact82 = scanProtagonistRenameReferences({
        meta: { ...meta82, protagonistName: '林' },
        scenarios: [{ id: 'scenario_default', title: '默认场景', description: '', initialState: shortState82 }],
        entities: [],
        relations: [],
        openings: [],
        from: '林',
        to: '陈',
      });
      assert.equal(
        shortImpact82.structural.some((x) => x.includes('定向态度')),
        false,
        'T82: 1 字旧主角名不得将他人 directedStances["林青"] 误报为结构性命中',
      );
      console.log('✅ T82 scanProtagonistRenameReferences 覆盖 defaultProtagonistProfile 与全类别词条 PASSED');
    }

    // ==================== T83: fixed 作品拒绝非默认面具；customizable + calendarAging 的 initialBaseAge 落盘与 switchOpening 保留 ====================
    {
      const root83 = path.join(tmpDir, 't83_root');
      const dirs83 = ['worldpacks', 'saves', 'presets', 'assets', 'tmp'].map((n) => path.join(root83, n));
      for (const d of dirs83) fs.mkdirSync(d, { recursive: true });

      const fixedMeta83 = makeGenericMeta(false);
      fixedMeta83.id = 'wp_t83_fixed';
      fixedMeta83.protagonistMode = 'fixed';
      fixedMeta83.protagonistName = '锁定主角';
      fixedMeta83.defaultProtagonistProfile = '锁定人设 {{user}}';
      const fixedState83 = makeGenericState('雪原驿');
      fixedState83.protagonist.name = '锁定主角';
      const fixedSeed83 = seedWorldPack(
        path.join(dirs83[0], `${fixedMeta83.id}.worldpack.sqlite`),
        fixedMeta83,
        fixedState83,
        [],
        [],
        [{ scenarioId: 'scenario_default', id: 'opf83', title: '固定序幕', description: 'd', content: '固定开场。', initialLocation: '雪原驿' }],
      );
      fixedSeed83.close();

      const ageMeta83 = makeGenericMeta(false);
      ageMeta83.id = 'wp_t83_age';
      ageMeta83.protagonistMode = 'customizable';
      ageMeta83.protagonistName = '默认主角';
      ageMeta83.defaultProtagonistProfile = '默认 {{user}} 人设';
      ageMeta83.capabilities = { ...ageMeta83.capabilities, calendarAging: true };
      const ageState83 = makeGenericState('雪原驿');
      ageState83.protagonist.name = '默认主角';
      ageState83.protagonist.baseAge = 22;
      ageState83.protagonist.age = 22;
      const ageSeed83 = seedWorldPack(
        path.join(dirs83[0], `${ageMeta83.id}.worldpack.sqlite`),
        ageMeta83,
        ageState83,
        [],
        [],
        [
          { scenarioId: 'scenario_default', id: 'opa83_1', title: '年龄篇', description: 'd1', content: '年龄篇：{{user}}。', initialLocation: '雪原驿' },
          { scenarioId: 'scenario_default', id: 'opa83_2', title: '重开篇', description: 'd2', content: '重开篇：{{protagonist}}年方二五。', initialLocation: '雪原驿' },
        ],
      );
      ageSeed83.close();

      const ctx83 = createAppContext({
        savesDir: dirs83[1],
        worldPacksDir: dirs83[0],
        presetsDir: dirs83[2],
        assetsDir: dirs83[3],
        tmpDir: dirs83[4],
        personasPath: path.join(root83, 'personas.json'),
        aftermathQueue: new AftermathQueueManager(),
        coordinator: new SaveMutationCoordinator(),
        skipProcessHooks: true,
      });
      const req83 = (urlPath: string, init?: RequestInit) => ctx83.app.request(urlPath, {
        headers: { 'content-type': 'application/json', ...(init?.headers || {}) },
        ...init,
      });

      for (const persona83 of [
        { mode: 'worldpack_renamed', name: '改名者' },
        { mode: 'global_persona', personaId: 'missing_persona' },
        { mode: 'custom', name: '自定义者', profile: '自定义设定' },
      ]) {
        const rejectRes83 = await req83('/api/saves', {
          method: 'POST',
          body: JSON.stringify({ worldPackId: fixedMeta83.id, openingId: 'opf83', persona: persona83 }),
        });
        assert.equal(
          rejectRes83.status,
          400,
          `T83: fixed 作品建档选择 ${persona83.mode} 必须返回 HTTP 400`,
        );
      }
      const fixedDefaultRes83 = await req83('/api/saves', {
        method: 'POST',
        body: JSON.stringify({ worldPackId: fixedMeta83.id, openingId: 'opf83', title: 'T83 固定默认' }),
      });
      assert.equal(fixedDefaultRes83.status, 200, 'T83: fixed 作品使用默认身份建档必须成功');
      const fixedDefault83 = await fixedDefaultRes83.json() as { meta: SaveMeta };
      assert.equal(fixedDefault83.meta.persona.source, 'worldpack_default');
      assert.equal(fixedDefault83.meta.persona.name, '锁定主角');
      assert.equal(fixedDefault83.meta.persona.profile, '锁定人设 锁定主角');

      const ageCreateRes83 = await req83('/api/saves', {
        method: 'POST',
        body: JSON.stringify({
          worldPackId: ageMeta83.id,
          openingId: 'opa83_1',
          title: 'T83 开局年龄',
          persona: { mode: 'custom', name: '林昭', profile: '自定义人设' },
          initialBaseAge: 25,
        }),
      });
      assert.equal(ageCreateRes83.status, 200, 'T83: calendarAging + 非默认面具建档必须成功');
      const ageCreated83 = await ageCreateRes83.json() as {
        meta: SaveMeta;
        state: LiveWorldState;
        turns: TurnRecord[];
      };
      assert.equal(ageCreated83.meta.persona.initialBaseAge, 25, 'T83: initialBaseAge 必须冻结进面具快照');
      assert.equal(ageCreated83.meta.persona.name, '林昭');
      assert.equal(ageCreated83.state.protagonist.baseAge, 25, 'T83: 初始状态 baseAge 必须落盘为开局年龄');
      assert.equal(ageCreated83.state.protagonist.age, 25, 'T83: 初始状态 age 必须落盘为开局年龄');
      assert.equal(ageCreated83.state.protagonist.name, '林昭');
      assert.equal(ageCreated83.turns[0].proseText, '年龄篇：林昭。');

      const ageSwitchRes83 = await req83(`/api/saves/${ageCreated83.meta.id}/opening`, {
        method: 'PATCH',
        body: JSON.stringify({ openingId: 'opa83_2' }),
      });
      assert.equal(ageSwitchRes83.status, 200, 'T83: 切换开场白必须成功');
      const ageSwitched83 = await ageSwitchRes83.json() as {
        meta: SaveMeta;
        state: LiveWorldState;
        turns: TurnRecord[];
      };
      assert.equal(ageSwitched83.meta.persona.initialBaseAge, 25, 'T83: switchOpening 必须保留面具快照中的 initialBaseAge');
      assert.equal(ageSwitched83.state.protagonist.baseAge, 25, 'T83: switchOpening 后 baseAge 必须保持开局年龄');
      assert.equal(ageSwitched83.state.protagonist.age, 25, 'T83: switchOpening 后 age 必须保持开局年龄');
      assert.equal(ageSwitched83.state.protagonist.name, '林昭');
      assert.equal(ageSwitched83.turns[0].proseText, '重开篇：林昭年方二五。');

      const ageNullRes83 = await req83('/api/saves', {
        method: 'POST',
        body: JSON.stringify({
          worldPackId: ageMeta83.id,
          openingId: 'opa83_1',
          persona: { mode: 'worldpack_renamed', name: '林昭二' },
          initialBaseAge: null,
        }),
      });
      assert.equal(ageNullRes83.status, 200, 'T83: initialBaseAge 为 null 时必须沿用作品默认年龄');
      const ageNull83 = await ageNullRes83.json() as { meta: SaveMeta; state: LiveWorldState };
      assert.equal(ageNull83.meta.persona.initialBaseAge, undefined, 'T83: initialBaseAge=null 不得写入面具快照');
      assert.equal(ageNull83.meta.persona.source, 'worldpack_renamed');
      assert.equal(ageNull83.state.protagonist.baseAge, 22, 'T83: 未填开局年龄必须沿用初始状态 baseAge');
      assert.equal(ageNull83.state.protagonist.age, 22);

      const badAgeRes83 = await req83('/api/saves', {
        method: 'POST',
        body: JSON.stringify({
          worldPackId: ageMeta83.id,
          openingId: 'opa83_1',
          persona: { mode: 'custom', name: '林昭三' },
          initialBaseAge: -1,
        }),
      });
      assert.equal(badAgeRes83.status, 400, 'T83: 非法开局年龄必须返回 HTTP 400');

      const fractionalAgeRes83 = await req83('/api/saves', {
        method: 'POST',
        body: JSON.stringify({
          worldPackId: ageMeta83.id,
          openingId: 'opa83_1',
          persona: { mode: 'custom', name: '林昭四' },
          initialBaseAge: 25.5,
        }),
      });
      assert.equal(fractionalAgeRes83.status, 400, 'T83: 小数开局年龄必须返回 HTTP 400');
      const renamedLiteralMeta83 = makeGenericMeta(false);
      renamedLiteralMeta83.id = 'wp_t83_renamed_literal';
      renamedLiteralMeta83.protagonistMode = 'customizable';
      renamedLiteralMeta83.protagonistName = '默认主角';
      renamedLiteralMeta83.defaultProtagonistProfile = '默认主角出身寒门，性格沉稳。';
      const renamedLiteralState83 = makeGenericState('雪原驿');
      renamedLiteralState83.protagonist.name = '默认主角';
      const renamedLiteralSeed83 = seedWorldPack(
        path.join(dirs83[0], `${renamedLiteralMeta83.id}.worldpack.sqlite`),
        renamedLiteralMeta83,
        renamedLiteralState83,
        [],
        [],
        [{ scenarioId: 'scenario_default', id: 'opr83', title: '序幕', description: 'd', content: '开场。', initialLocation: '雪原驿' }],
      );
      renamedLiteralSeed83.close();
      const renamedLiteralRes83 = await req83('/api/saves', {
        method: 'POST',
        body: JSON.stringify({
          worldPackId: renamedLiteralMeta83.id,
          openingId: 'opr83',
          persona: { mode: 'worldpack_renamed', name: '林昭' },
        }),
      });
      assert.equal(renamedLiteralRes83.status, 200, 'T83: worldpack_renamed 建档必须成功');
      const renamedLiteral83 = await renamedLiteralRes83.json() as { meta: SaveMeta };
      assert.equal(
        renamedLiteral83.meta.persona.profile,
        '林昭出身寒门，性格沉稳。',
        'T83: worldpack_renamed 必须同步将默认档案中字面默认主角名替换为新名',
      );

      console.log('✅ T83 fixed 作品拦截非默认面具 + initialBaseAge 落盘与 switchOpening 保留 PASSED');
    }

    await runT89HardeningRegressions();

    await runV016RegressionTests(meta, initState, baseEntities);

    await runV017ScenarioTests({ tmpDir, openStores, preset, presetEngine, makeScenarioSheet });
    console.log('\n🎉 DreamForge v0.17.0 Scenario 架构与全站契约对抗套件（T1–T105）全部通过！');
    } finally {
      for (const st of openStores) {
        try { st.close(); } catch { /* already closed */ }
      }
    }
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    } catch { /* ignore Windows handle release delay */ }
  }
}


async function runT89HardeningRegressions(): Promise<void> {
  // ==================== T89: 工程化加固回归（OPEN_LOOP_UPSERTED 局部更新 + 准入矩阵） ====================
  {
    const t89Meta = makeGenericMeta(true);
    const t89State = makeGenericState('北境·雪原驿');
    t89State.world.phase = 2;
    t89State.openLoops = [
      {
        loopId: 't89_existing',
        kind: 'threat',
        title: '旧威胁伏笔',
        detail: '旧详情',
        status: 'progressed',
        tensionStage: 'cracking',
        createdTurnId: 't89_t1',
        updatedTurnId: 't89_t1',
      },
    ];
    const parsedExisting = DomainEventSchema.safeParse({
      type: 'OPEN_LOOP_UPSERTED',
      loopId: 't89_existing',
      title: '旧威胁伏笔',
      detail: '局部更新后的详情',
    });
    assert.equal(parsedExisting.success, true, 'T89: OPEN_LOOP_UPSERTED 省略 kind/status 必须通过 DomainEventSchema');
    if (parsedExisting.success) {
      assert.equal('kind' in parsedExisting.data, false, 'T89: schema 不得为省略的 kind 注入默认值');
      assert.equal('status' in parsedExisting.data, false, 'T89: schema 不得为省略的 status 注入默认值');
    }
    const parsedNewLoop = DomainEventSchema.safeParse({
      type: 'OPEN_LOOP_UPSERTED',
      loopId: 't89_new',
      title: '新建伏笔',
      detail: '新建详情',
    });
    assert.equal(parsedNewLoop.success, true, 'T89: 新建伏笔省略 kind/status 必须通过 DomainEventSchema');
    const t89Events: StoredDomainEvent[] = [];
    if (parsedExisting.success) t89Events.push(makeStoredEvent('t89_e1', 't89_t2', 'chronicler', parsedExisting.data));
    if (parsedNewLoop.success) t89Events.push(makeStoredEvent('t89_e2', 't89_t2', 'chronicler', parsedNewLoop.data));
    assert.equal(t89Events.length, 2, 'T89: 两条 OPEN_LOOP_UPSERTED 事件解析必须成功');
    const t89Projected = projectWorldState(t89State, t89Events, t89Meta);
    const existingLoop = t89Projected.openLoops.find((loop) => loop.loopId === 't89_existing');
    assert.equal(existingLoop?.kind, 'threat', 'T89: 局部更新不得覆盖已有 kind');
    assert.equal(existingLoop?.status, 'progressed', 'T89: 局部更新不得覆盖已有 status');
    assert.equal(existingLoop?.detail, '局部更新后的详情');
    assert.equal(existingLoop?.tensionStage, 'cracking');
    const createdLoop = t89Projected.openLoops.find((loop) => loop.loopId === 't89_new');
    assert.equal(createdLoop?.kind, 'promise', 'T89: 新建伏笔省略 kind 必须回退 promise');
    assert.equal(createdLoop?.status, 'open', 'T89: 新建伏笔省略 status 必须回退 open');

    const t89State2 = makeGenericState('北境·雪原驿');
    t89State2.world.phase = 2;
    t89State2.characters['未登场乙'] = { ...t89State2.characters['陆青'], status: '未登场', location: '北境·雪原驿' };
    t89State2.characters['已故丙'] = { ...t89State2.characters['陆青'], status: '已故', location: '北境·雪原驿' };
    const aliveItem = makeStaticEntity({
      id: 't89_alive', comment: '活物', category: 'item', region: '北境', activationPolicy: 'semantic', priority: 50,
    });
    const phaseOut = makeStaticEntity({
      id: 't89_phase', comment: '跨阶段', category: 'item', minPhase: 3, region: '北境', activationPolicy: 'semantic', priority: 50,
    });
    const hiddenItem = makeStaticEntity({
      id: 't89_hidden', comment: '隐秘物', category: 'item', directoryVisibility: 'hidden', region: '北境', activationPolicy: 'semantic', priority: 50,
    });
    const triggerUnmatched = makeStaticEntity({
      id: 't89_trig_unmatched', comment: '触发未满足', category: 'item', region: '北境', triggers: { minElapsedDays: 99 }, activationPolicy: 'semantic', priority: 50,
    });
    const triggerMatched = makeStaticEntity({
      id: 't89_trig_matched', comment: '触发已满足', category: 'item', region: '北境', triggers: { minElapsedDays: 0 }, activationPolicy: 'semantic', priority: 50,
    });
    const regionMismatch = makeStaticEntity({
      id: 't89_region', comment: '跨区物', category: 'item', region: '王都', activationPolicy: 'semantic', priority: 50,
    });
    const deceasedChar = makeStaticEntity({
      id: 't89_dead', comment: '已故者', category: 'character', mvuNames: ['已故丙'], region: '北境', activationPolicy: 'semantic', priority: 50,
    });
    const inactiveChar = makeStaticEntity({
      id: 't89_inactive', comment: '未登场者', category: 'character', mvuNames: ['未登场乙'], region: '北境', activationPolicy: 'semantic', priority: 50,
    });
    const activeChar = makeStaticEntity({
      id: 't89_active', comment: '活跃者', category: 'character', mvuNames: ['陆青'], region: '北境', activationPolicy: 'semantic', priority: 50,
    });
    const t89All = [
      aliveItem, phaseOut, hiddenItem, triggerUnmatched, triggerMatched, regionMismatch,
      deceasedChar, inactiveChar, activeChar,
    ];
    const evalAccess = (
      entity: WorldPackEntity,
      purpose: 'directory' | 'semantic_pool' | 'auto_channel' | 'presence' | 'constant',
      extra: { unlockHiddenLore?: boolean } = {},
    ) => evaluateEntityAccess(entity, t89State2, '北境', {
      purpose,
      meta: t89Meta,
      allEntities: t89All,
      ...extra,
    });
    assert.equal(evalAccess(aliveItem, 'directory').allowed, true, 'T89: 活跃普通词条 directory 准入');
    const phaseDenied = evalAccess(phaseOut, 'directory');
    assert.equal(phaseDenied.allowed, false, 'T89: 阶段不符必须拒绝');
    assert.equal(phaseDenied.reason, 'phase_out_of_range');
    assert.equal(evalAccess(phaseOut, 'semantic_pool').allowed, false, 'T89: 阶段门槛先于 semantic_pool');
    assert.equal(evalAccess(phaseOut, 'semantic_pool', { unlockHiddenLore: true }).allowed, true, 'T89: 天眼模式豁免阶段门槛');
    const hiddenDenied = evalAccess(hiddenItem, 'directory');
    assert.equal(hiddenDenied.allowed, false, 'T89: hidden 词条未解锁目录不可见');
    assert.equal(hiddenDenied.reason, 'hidden_in_directory');
    assert.equal(evalAccess(hiddenItem, 'semantic_pool').allowed, true, 'T89: 语义池不因 hidden 拦截');
    assert.equal(evalAccess(hiddenItem, 'directory', { unlockHiddenLore: true }).allowed, true);
    const triggerDenied = evalAccess(triggerUnmatched, 'semantic_pool');
    assert.equal(triggerDenied.allowed, false, 'T89: 未满足 triggers 必须拒绝');
    assert.equal(triggerDenied.reason, 'triggers_not_matched');
    assert.equal(triggerDenied.triggersInfo?.hasTriggers, true);
    assert.equal(triggerDenied.triggersInfo?.matched, false);
    assert.equal(evalAccess(triggerUnmatched, 'semantic_pool', { unlockHiddenLore: true }).allowed, true);
    assert.equal(evalAccess(triggerMatched, 'directory').allowed, true, 'T89: 已满足 triggers 必须放行');
    const regionDenied = evalAccess(regionMismatch, 'directory');
    assert.equal(regionDenied.allowed, false, 'T89: 大区不兼容必须拒绝');
    assert.equal(regionDenied.reason, 'region_mismatch');
    const deadDirectory = evalAccess(deceasedChar, 'directory');
    assert.equal(deadDirectory.allowed, false, 'T89: 已故角色目录必须拒绝');
    assert.equal(deadDirectory.reason, 'deceased');
    const deadConstant = evalAccess(deceasedChar, 'constant');
    assert.equal(deadConstant.allowed, false, 'T89: constant 用途下已故角色必须拒绝');
    assert.equal(deadConstant.reason, 'deceased');
    assert.equal(evalAccess(deceasedChar, 'presence').allowed, false);
    const inactivePresence = evalAccess(inactiveChar, 'presence');
    assert.equal(inactivePresence.allowed, false, 'T89: 未登场角色 presence 必须拒绝');
    assert.equal(inactivePresence.reason, 'character_inactive');
    assert.equal(evalAccess(activeChar, 'presence').allowed, true, 'T89: 活跃角色 presence 必须放行');
    const charCanon89 = new EntityCanonicalizer({ entities: t89All, state: t89State2 });
    const weCanon89 = new WorldEntityCanonicalizer({ entities: t89All, state: t89State2 });
    for (const entity of t89All) {
      for (const purpose of ['directory', 'semantic_pool', 'auto_channel', 'presence', 'constant'] as const) {
        const direct = evaluateEntityAccess(entity, t89State2, '北境', {
          purpose,
          meta: t89Meta,
          allEntities: t89All,
        });
        const reused = evaluateEntityAccess(entity, t89State2, '北境', {
          purpose,
          meta: t89Meta,
          allEntities: t89All,
          charCanonicalizer: charCanon89,
          worldEntityCanonicalizer: weCanon89,
        });
        assert.deepEqual(reused, direct, `T89: canonicalizer 复用必须与默认构造等价 (${entity.id}/${purpose})`);
      }
    }
    assert.equal(evalAccess(deceasedChar, 'auto_channel').reason, 'deceased', 'T89: auto_channel 必须拦截已故角色');
    assert.equal(evalAccess(inactiveChar, 'auto_channel').reason, 'character_inactive', 'T89: auto_channel 必须拦截未登场角色');
    console.log('✅ T89 OPEN_LOOP_UPSERTED 局部更新保真 + evaluateEntityAccess 准入矩阵等价 PASSED');
  }

  // ==================== T90: 基线实测四项通用缺陷回归（pendingCue / currentFocus / 跨区对齐 / JSON 重试） ====================
  {
    const presetDir90 = createTempDir();
    try {
    const presetEngine90 = new PresetEngine(presetDir90);
    const preset90 = buildDefaultNativePreset();
    const metaRegions90: WorldPackMeta = {
      ...makeGenericMeta(true),
      regions: [
        { id: 'reg_north', name: '北境', aliases: ['雪原驿'], description: '北境' },
        { id: 'reg_capital', name: '王都', aliases: ['议事厅', '金钟巷'], description: '王都' },
      ],
    };
    const metaNoRegions90 = makeGenericMeta(false);
    const spark90: StorySpark = {
      id: 'spark_t90',
      source: 'context_director',
      title: '七点挪花架前的滴水',
      triggerSource: 'open_loop',
      setup: '陆青仍未回信，北境驿道积雪渐深。',
      occupyTurns: 2,
      severity: 'ordinary',
    };

    // T90a: Fix 1 — Stale pendingCue invalidation & breathe spark suppression
    const breatheCue = pass3BundledCueProvider.parse(
      { pace: 'breathe', spark: spark90, spotlightLoopIds: ['loop_90'], note: '留白' },
      't90_src',
    );
    assert.equal(breatheCue?.type, 'DIRECTOR_CUE_RECORDED', 'T90a: breathe 附带 spark 仍应合法解析 cue');
    if (breatheCue?.type === 'DIRECTOR_CUE_RECORDED') {
      assert.equal(breatheCue.spark, undefined, 'T90a: breathe cue 必须剥离 spark');
    }

    const base90 = makeGenericState('北境·雪原驿');
    base90.world.region = '北境';
    base90.characters['陆青'] = {
      status: '活跃',
      role: '同伴',
      attitude: '审慎',
      delta: '常态',
      location: '北境·雪原驿',
      region: '北境',
      tier: 'core',
      cse: { core: '稳重', adaptive: '谨慎', situational: '待命' },
      directedStances: {},
      cseHistory: [],
    };
    base90.characters['顾寒'] = {
      status: '活跃',
      role: '守驿',
      attitude: '平和',
      delta: '留守',
      location: '北境·雪原驿',
      region: '北境',
      tier: 'minor',
      cse: { core: '稳重', adaptive: '守成', situational: '待命' },
      directedStances: {},
      cseHistory: [],
    };
    base90.openLoops = [
      {
        loopId: 'loop_90',
        kind: 'appointment',
        title: '七点挪花架',
        detail: '晚七点前帮忙',
        status: 'open',
        createdTurnId: 't0',
        updatedTurnId: 't0',
      },
    ];

    const withPending90: LiveWorldState = {
      ...structuredClone(base90),
      director: {
        pacing: { phase: 'idle', remainingTurns: 0, turnsSinceLastSpark: 5, recentHistory: [], recentFocusKeys: [] },
        pendingCue: {
          sourceTurnId: 't90_old',
          pace: 'spark',
          spark: spark90,
          spotlightLoopIds: ['loop_90'],
          ageTurns: 1,
        },
      },
    };
    const clearedByBreathe = projectWorldState(
      withPending90,
      [makeStoredEvent('e90_breathe', 't90_1', 'chronicler', { type: 'DIRECTOR_CUE_RECORDED', sourceTurnId: 't90_1', pace: 'breathe', note: '余韵' })],
      metaRegions90,
    );
    assert.equal(clearedByBreathe.director?.pendingCue?.spark, undefined, 'T90a: breathe cue 必须清除既有顺延 spark');

    const carriedByZoomIn = projectWorldState(
      withPending90,
      [makeStoredEvent('e90_zoom', 't90_1', 'chronicler', { type: 'DIRECTOR_CUE_RECORDED', sourceTurnId: 't90_1', pace: 'zoom_in', spotlightLoopIds: ['loop_extra'] })],
      metaRegions90,
    );
    assert.equal(carriedByZoomIn.director?.pendingCue?.spark?.id, spark90.id, 'T90a: 非 breathe 无 spark cue 仍须顺延未过期火花');
    assert.equal(carriedByZoomIn.director?.pendingCue?.ageTurns, 1, 'T90a: 顺延火花不得重置 ageTurns');
    assert.equal(carriedByZoomIn.director?.pendingCue?.sourceTurnId, 't90_old', 'T90a: 顺延火花不得重置 sourceTurnId');
    assert.deepEqual(
      carriedByZoomIn.director?.pendingCue?.spotlightLoopIds,
      ['loop_90', 'loop_extra'],
      'T90a: 顺延火花必须合并 spotlightLoopIds 以保留闭环跟踪',
    );

    const clearedByLoopId = projectWorldState(
      withPending90,
      [makeStoredEvent('e90_loop_close', 't90_1', 'chronicler', { type: 'OPEN_LOOP_UPSERTED', loopId: 'loop_90', title: '七点挪花架', detail: '已完成', status: 'resolved' })],
      metaRegions90,
    );
    assert.equal(clearedByLoopId.director?.pendingCue, undefined, 'T90a: 关闭 spotlightLoopIds 引用事项必须清空 pendingCue');

    const withTitleOnlyPending: LiveWorldState = {
      ...structuredClone(withPending90),
      director: {
        ...structuredClone(withPending90.director!),
        pendingCue: {
          sourceTurnId: 't90_old',
          pace: 'spark',
          spark: spark90,
          ageTurns: 0,
        },
      },
    };
    const clearedByTitle = projectWorldState(
      withTitleOnlyPending,
      [makeStoredEvent('e90_loop_title', 't90_1', 'chronicler', { type: 'OPEN_LOOP_UPSERTED', loopId: 'loop_90', title: '七点挪花架', detail: '已完成', status: 'resolved' })],
      metaRegions90,
    );
    assert.equal(clearedByTitle.director?.pendingCue, undefined, 'T90a: 无 spotlightLoopIds 时标题命中的 open_loop 火花也应清空');

    const postJumpState = projectWorldState(
      withPending90,
      [
        makeStoredEvent('e90_jump', 't90_1', 'chronicler', { type: 'CLOCK_ADVANCED', daysDelta: 10, newYearCrossed: false }),
        makeStoredEvent('e90_post_cue', 't90_1', 'chronicler', {
          type: 'DIRECTOR_CUE_RECORDED',
          sourceTurnId: 't90_1',
          pace: 'advance',
          spark: { ...spark90, id: 'spark_post_jump', title: '十日后新风声' },
        }),
      ],
      metaRegions90,
    );
    assert.equal(postJumpState.director?.pendingCue?.spark?.id, 'spark_post_jump', 'T90a: 跨日跳变必须清理旧 cue 但保留同回新 cue');

    const jumpClearedOnly = projectWorldState(
      withPending90,
      [makeStoredEvent('e90_jump_only', 't90_1', 'chronicler', { type: 'CLOCK_ADVANCED', daysDelta: 10, newYearCrossed: false })],
      metaRegions90,
    );
    assert.equal(jumpClearedOnly.director?.pendingCue, undefined, 'T90a: daysDelta>=5 必须清除跳变前 pendingCue');

    const diedCleared = projectWorldState(
      withPending90,
      [makeStoredEvent('e90_die', 't90_1', 'chronicler', { type: 'ENTITY_DIED', name: '陆青', tombstone: '陆青（遇害）' })],
      metaRegions90,
    );
    assert.equal(diedCleared.director?.pendingCue, undefined, 'T90a: 引用角色死亡必须清除 pendingCue');

    const compiled90 = { ...makeMinimalCompiled(), presentCharacterHints: ['陆青'], triggeredOnceDirectiveIds: [] };
    const closedLoopState: LiveWorldState = {
      ...structuredClone(withPending90),
      openLoops: [{ ...withPending90.openLoops[0], status: 'resolved' }],
    };
    const stepClosed = stepDirectorOnTurn({
      stateBefore: closedLoopState,
      parentTurnEvents: [],
      actionIntent: { text: '继续' },
      compiled: compiled90,
      meta: metaRegions90,
      preset: preset90,
      recentTurns: [],
      parentTurnId: 't90_parent',
    });
    assert.equal(stepClosed.directorPacket.pendingCue, undefined, 'T90a: stepDirectorOnTurn 必须丢弃引用已完结 loop 的 pendingCue');
    assert.equal(stepClosed.directorPacket.pacing.activeSpark, undefined, 'T90a: 失效 pendingCue 不得被激活');

    const stepOldJump = stepDirectorOnTurn({
      stateBefore: withPending90,
      parentTurnEvents: [makeStoredEvent('e90_p_jump', 't90_parent', 'chronicler', { type: 'CLOCK_ADVANCED', daysDelta: 6, newYearCrossed: false })],
      actionIntent: { text: '继续' },
      compiled: compiled90,
      meta: metaRegions90,
      preset: preset90,
      recentTurns: [],
      parentTurnId: 't90_parent',
    });
    assert.equal(stepOldJump.directorPacket.pendingCue, undefined, 'T90a: 父回大跨日必须淘汰更早来源的 pendingCue');

    const stepFreshJump = stepDirectorOnTurn({
      stateBefore: {
        ...structuredClone(withPending90),
        director: {
          ...structuredClone(withPending90.director!),
          pendingCue: { ...withPending90.director!.pendingCue!, sourceTurnId: 't90_parent', ageTurns: 0 },
        },
      },
      parentTurnEvents: [makeStoredEvent('e90_p_jump2', 't90_parent', 'chronicler', { type: 'CLOCK_ADVANCED', daysDelta: 6, newYearCrossed: false })],
      actionIntent: { text: '继续' },
      compiled: compiled90,
      meta: metaRegions90,
      preset: preset90,
      recentTurns: [],
      parentTurnId: 't90_parent',
    });
    assert.equal(stepFreshJump.directorPacket.pendingCue?.spark?.id, spark90.id, 'T90a: 父回本回新产生的 pendingCue 不得误判过时，仅顺延');
    assert.equal(stepFreshJump.directorPacket.pendingCue?.ageTurns, 1, 'T90a: 新 cue 在 autoBreathe 期间应正常顺延');

    // T90b: Fix 2 — protagonist.currentFocus refresh & explicit clear
    const cleanedClearFocus = sanitizeRawDomainEvent({ type: 'PROTAGONIST_UPDATED', currentFocus: '' });
    assert.equal(cleanedClearFocus?.currentFocus, '', 'T90b: sanitizeRawDomainEvent 必须保留 PROTAGONIST_UPDATED.currentFocus 空串');

    const focusInit = makeGenericState('北境·雪原驿');
    focusInit.protagonist.currentFocus = '旧焦点待办';
    const focusCleared = projectWorldState(
      focusInit,
      [makeStoredEvent('e90_fc', 't90_1', 'chronicler', { type: 'PROTAGONIST_UPDATED', currentFocus: '' })],
      metaRegions90,
    );
    assert.equal(focusCleared.protagonist.currentFocus, '', 'T90b: PROTAGONIST_UPDATED 空串必须清空 currentFocus');
    const focusKept = projectWorldState(
      focusInit,
      [makeStoredEvent('e90_fh', 't90_1', 'chronicler', { type: 'PROTAGONIST_UPDATED', health: '轻伤' })],
      metaRegions90,
    );
    assert.equal(focusKept.protagonist.currentFocus, '旧焦点待办', 'T90b: 未传 currentFocus 不得误清空');
    const focusUpdated = projectWorldState(
      focusInit,
      [makeStoredEvent('e90_fu', 't90_1', 'chronicler', { type: 'PROTAGONIST_UPDATED', currentFocus: '新焦点' })],
      metaRegions90,
    );
    assert.equal(focusUpdated.protagonist.currentFocus, '新焦点', 'T90b: 传新值必须更新 currentFocus');

    // T90c: Fix 3 — Cross-region visibility & deterministic reconciliation
    const capturedPrompts90: Array<{ system: string; user: string }> = [];
    const run90 = (opts: {
      meta: WorldPackMeta;
      state: LiveWorldState;
      currentRegion: string;
      stub: (attempt: number, req: { system: Array<{ text: string }>; messages: Array<{ content: string }> }) => Promise<{ data: unknown; rawText: string; usage: { inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheCreateTokens: number }; latencyMs: number }>;
      shouldContinue?: () => boolean;
    }) => {
      let attempt = 0;
      return runChroniclerAndOptions({
        meta: opts.meta,
        preset: preset90,
        presetEngine: presetEngine90,
        state: opts.state,
        currentRegion: opts.currentRegion,
        actionIntent: { text: '前往王都' },
        directorSheet: makeTestDirectorSheet({ presentCharacters: ['陆青'] }),
        proseText: '二人抵达王都议事厅。',
        presentHints: ['陆青'],
        recentArcTags: [],
        shouldContinue: opts.shouldContinue,
        deps: {
          callAnthropicJson: (async (req: { system: Array<{ text: string }>; messages: Array<{ content: string }> }) => {
            const cur = attempt;
            attempt += 1;
            return opts.stub(cur, req);
          }) as never,
        },
      });
    };

    const okUsage90 = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheCreateTokens: 0 };
    const regionRes = await run90({
      meta: metaRegions90,
      state: { ...base90, protagonist: { ...base90.protagonist, currentFocus: '旧焦点待办' } },
      currentRegion: '北境',
      stub: async (_i, req) => {
        capturedPrompts90.push({
          system: req.system.map((s) => s.text).join('\n'),
          user: req.messages.map((m) => m.content).join('\n'),
        });
        return {
          data: {
            floorMemory: {
              summary: '抵达王都议事厅核验公文。',
              presentEntities: ['陆青'],
              locations: ['王都·议事厅'],
            },
            events: [{ type: 'ENTITY_UPDATED', name: '陆青', location: '王都·议事厅', region: '王都' }],
          },
          rawText: '{}',
          usage: okUsage90,
          latencyMs: 1,
        };
      },
    });
    assert.ok(capturedPrompts90[0].user.includes('旧焦点待办'), 'T90b: Pass 3 user 快照必须显示当前焦点');
    assert.ok(capturedPrompts90[0].user.includes('已注册大区') && capturedPrompts90[0].user.includes('北境') && capturedPrompts90[0].user.includes('王都'), 'T90c: 开启 regions 时必须展示已注册大区');
    assert.ok(capturedPrompts90[0].user.includes('(北境)'), 'T90c: 开启 regions 时人物快照必须携带大区');
    assert.equal(regionRes.events[0]?.type, 'CLOCK_ADVANCED', 'T90c: 一致跨区迁徙且漏发 CLOCK_ADVANCED 时必须前插补齐');
    if (regionRes.events[0]?.type === 'CLOCK_ADVANCED') {
      assert.equal(regionRes.events[0].location, '王都·议事厅');
      assert.equal(regionRes.events[0].region, '王都');
    }
    const projectedAfter90 = projectWorldState(
      base90,
      regionRes.events.map((payload, idx) => makeStoredEvent(`e90_reg_${idx}`, 't90_1', 'chronicler', payload)),
      metaRegions90,
    );
    assert.equal(projectedAfter90.world.region, '王都', 'T90c: 投影后 world.region 必须与跨区场景一致');

    let noRegUser = '';
    await run90({
      meta: metaNoRegions90,
      state: base90,
      currentRegion: '',
      stub: async (_i, req) => {
        noRegUser = req.messages.map((m) => m.content).join('\n');
        return { data: { floorMemory: { summary: '无大区测试摘要', locations: ['王都·议事厅'] }, events: [] }, rawText: '{}', usage: okUsage90, latencyMs: 1 };
      },
    });
    assert.equal(noRegUser.includes('已注册大区'), false, 'T90c: 关闭 regions 时不得注入已注册大区');

    // Negative reconciliation tests
    const negEmpty = await run90({
      meta: metaRegions90,
      state: base90,
      currentRegion: '北境',
      stub: async () => ({
        data: { floorMemory: { summary: '仅提及王都', presentEntities: ['陆青'], locations: ['王都·议事厅'] }, events: [] },
        rawText: '{}', usage: okUsage90, latencyMs: 1,
      }),
    });
    assert.equal(negEmpty.events.some((e) => e.type === 'CLOCK_ADVANCED'), false, 'T90c: events 为空时不得强行补 CLOCK_ADVANCED');

    const negSplit = await run90({
      meta: metaRegions90,
      state: base90,
      currentRegion: '北境',
      stub: async () => ({
        data: {
          floorMemory: { summary: '双地分歧', presentEntities: ['陆青', '顾寒'], locations: ['王都·议事厅'] },
          events: [
            { type: 'ENTITY_UPDATED', name: '陆青', location: '王都·议事厅', region: '王都' },
            { type: 'ENTITY_UPDATED', name: '顾寒', location: '北境·雪原驿', region: '北境' },
          ],
        },
        rawText: '{}', usage: okUsage90, latencyMs: 1,
      }),
    });
    assert.equal(negSplit.events.some((e) => e.type === 'CLOCK_ADVANCED'), false, 'T90c: 存在留守原大区的在场人物时不得误补跨区');

    const negSameRegion = await run90({
      meta: metaRegions90,
      state: base90,
      currentRegion: '北境',
      stub: async () => ({
        data: {
          floorMemory: { summary: '仍在北境', presentEntities: ['陆青'], locations: ['北境·雪原驿'] },
          events: [{ type: 'ENTITY_UPDATED', name: '陆青', location: '王都·议事厅', region: '王都' }],
        },
        rawText: '{}', usage: okUsage90, latencyMs: 1,
      }),
    });
    assert.equal(negSameRegion.events.some((e) => e.type === 'CLOCK_ADVANCED'), false, 'T90c: locations 末尾仍在当前大区时不得补跨区');

    // T90d: Fix 4 — Pass 3 1x cache-preserving JSON parse retry
    let retryAttempts = 0;
    const retrySystems: string[] = [];
    const retriedOk = await run90({
      meta: metaRegions90,
      state: base90,
      currentRegion: '北境',
      stub: async (attempt, req) => {
        retryAttempts = attempt + 1;
        retrySystems.push(req.system.map((s) => s.text).join('\n'));
        if (attempt === 0) {
          throw new Error('Failed to parse JSON from LLM output: {"floorMemory": [stopReason=max_tokens, chars=15]');
        }
        return {
          data: { floorMemory: { summary: '重试后完整闭合摘要' }, events: [{ type: 'CLOCK_ADVANCED', daysDelta: 1, newYearCrossed: false }] },
          rawText: '{}',
          usage: okUsage90,
          latencyMs: 1,
        };
      },
    });
    assert.equal(retryAttempts, 2, 'T90d: JSON 解析失败应重试一次并成功');
    assert.equal(retriedOk.usedFallback, false, 'T90d: 重试成功后不得走兜底');
    assert.equal(retrySystems[0], retrySystems[1], 'T90d: 重试必须保持 system 前缀逐字节一致');

    let nonRetryAttempts = 0;
    await run90({
      meta: metaRegions90,
      state: base90,
      currentRegion: '北境',
      stub: async (attempt) => {
        nonRetryAttempts = attempt + 1;
        throw new Error('anthropic_messages HTTP 400: bad request');
      },
    });
    assert.equal(nonRetryAttempts, 1, 'T90d: HTTP 400 不得触发 JSON 重试');

    let staleRetryAttempts = 0;
    await run90({
      meta: metaRegions90,
      state: base90,
      currentRegion: '北境',
      shouldContinue: () => false,
      stub: async (attempt) => {
        staleRetryAttempts = attempt + 1;
        throw new Error('Failed to parse JSON from LLM output: {');
      },
    });
    assert.equal(staleRetryAttempts, 1, 'T90d: shouldContinue=false 时不得触发重试');

    let bothFailAttempts = 0;
    const bothFailed = await run90({
      meta: metaRegions90,
      state: base90,
      currentRegion: '北境',
      stub: async (attempt) => {
        bothFailAttempts = attempt + 1;
        throw new Error('Failed to parse JSON from LLM output: {"floorMemory": [stopReason=max_tokens, chars=15]');
      },
    });
    assert.equal(bothFailAttempts, 2, 'T90d: 连续失败最多执行 2 次尝试');
    assert.equal(bothFailed.usedFallback, true, 'T90d: 两次失败后应回退兜底');
    assert.equal(bothFailed.degraded, true, 'T90d: 两次失败后应标为 degraded');
    assert.ok(bothFailed.degradedReason?.includes('stopReason=max_tokens'), 'T90d: degradedReason 必须保留 stopReason 诊断');
    console.log('✅ T90 pendingCue 失效清理 / currentFocus 清空 / 跨区对齐 / Pass 3 JSON 单次重试 PASSED');
    } finally {
      try {
        fs.rmSync(presetDir90, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
      } catch { /* ignore Windows handle release delay */ }
    }
  }
}


async function runV017ScenarioTests(params: {
  tmpDir: string;
  openStores: Array<{ close: () => void }>;
  preset: ReturnType<typeof buildDefaultNativePreset>;
  presetEngine: PresetEngine;
  makeScenarioSheet: (protagonistName: string, extra?: Partial<DirectorBeatSheet>) => DirectorBeatSheet;
}): Promise<void> {
  const { tmpDir, openStores, preset, presetEngine, makeScenarioSheet } = params;
  // ==================== T91–T105 (v0.17): 共享世界设定与独立开局场景 Scenario 架构 ====================
  {
    const scRoot = path.join(tmpDir, 't91_105');
    const scDirs = {
      savesDir: path.join(scRoot, 'saves'),
      worldPacksDir: path.join(scRoot, 'worldpacks'),
      presetsDir: path.join(scRoot, 'presets'),
      assetsDir: path.join(scRoot, 'assets'),
      tmpDir: path.join(scRoot, 'tmp'),
    };
    for (const d of Object.values(scDirs)) fs.mkdirSync(d, { recursive: true });
    const scCtx = createAppContext({
      ...scDirs,
      aftermathQueue: new AftermathQueueManager(),
      coordinator: new SaveMutationCoordinator(),
      skipProcessHooks: true,
    });
    const scReq = async (url: string, method: string, body?: unknown) => scCtx.app.request(url, {
      method,
      ...(body !== undefined ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}),
    });

    try {
      const meta91 = makeGenericMeta(true);
      meta91.id = 'wp_t91';
      meta91.title = 'Scenario 架构测试世界';
      meta91.phaseNames = { 1: '早期', 2: '晚期' };
      meta91.capabilities = {
        ...meta91.capabilities,
        directives: true,
        worldEntities: { enabled: true, kinds: ['item', 'place'] },
        entityMetrics: { protagonist: true, character: true },
      };
      meta91.customModules = [
        {
          id: 'mod_a', label: '甲模块', schema: 'kv_map',
          fields: [{ key: 'note', label: '备注', chroniclerWrite: 'full' }],
          writerRule: '', chroniclerRule: '', showInPrompt: true, showInSidebar: true, maxEntries: 8,
        },
        {
          id: 'mod_b', label: '乙模块', schema: 'kv_map',
          fields: [{ key: 'note', label: '备注', chroniclerWrite: 'full' }],
          writerRule: '', chroniclerRule: '', showInPrompt: true, showInSidebar: true, maxEntries: 8,
        },
      ];

      const stateA91 = makeGenericState('北境·雪原驿');
      stateA91.world.phase = 1;
      stateA91.world.phaseName = '早期';
      stateA91.characters['陆青'].cse.situational = 'A_SIT_CANARY';
      stateA91.openLoops = [{
        loopId: 'loop_a', kind: 'clue', title: 'A_LOOP_CANARY', detail: '甲场景线索',
        owner: '沈砚', counterparty: '陆青', status: 'open', createdTurnId: 't0', updatedTurnId: 't0',
      }];
      stateA91.epistemicFacts = [{
        factId: 'fact_a', summary: 'A_FACT_CANARY', visibility: 'private', knownBy: ['沈砚'], turnId: 't0',
      }];
      stateA91.worldEntities = {
        'item:A物': {
          key: 'item:A物', name: 'A物', kind: 'item', status: 'active', owner: '沈砚',
          summary: 'A_ITEM_CANARY', createdTurnId: 't0', updatedTurnId: 't0',
        },
      };
      stateA91.modules = { mod_a: { kind: 'kv_map', entries: { note: 'A_MOD_CANARY' } } };

      const stateB91 = structuredClone(stateA91);
      stateB91.world.phase = 2;
      stateB91.world.phaseName = '晚期';
      stateB91.world.location = '王都·金钟巷';
      stateB91.world.region = '王都';
      stateB91.characters['陆青'].cse.situational = 'B_SIT_CANARY';
      stateB91.openLoops = [{
        loopId: 'loop_b', kind: 'clue', title: 'B_LOOP_CANARY', detail: '乙场景线索',
        owner: '沈砚', counterparty: '陆青', status: 'open', createdTurnId: 't0', updatedTurnId: 't0',
      }];
      stateB91.epistemicFacts = [{
        factId: 'fact_b', summary: 'B_FACT_CANARY', visibility: 'private', knownBy: ['沈砚'], turnId: 't0',
      }];
      stateB91.worldEntities = {
        'item:B物': {
          key: 'item:B物', name: 'B物', kind: 'item', status: 'active', owner: '沈砚',
          summary: 'B_ITEM_CANARY', createdTurnId: 't0', updatedTurnId: 't0',
        },
      };
      stateB91.modules = { mod_b: { kind: 'kv_map', entries: { note: 'B_MOD_CANARY' } } };

      const ent91Shared = makeStaticEntity({
        id: 'ent91_shared', comment: '共享常驻规则', category: 'rule',
        activationPolicy: 'always', directoryVisibility: 'hidden',
        card: '', content: '共享规则正文_SHARED_RULE',
      });
      const ent91LateShared = makeStaticEntity({
        id: 'ent91_late_shared', comment: '共享后期词条', category: 'item',
        minPhase: 2, card: '共享后期卡面_SHARED_LATE_CANARY', content: '共享后期正文_SHARED_LATE_CANARY',
        shortHook: '共享后期词条',
      });
      const ent91A = makeStaticEntity({
        id: 'ent91_a', comment: '甲场景词条', category: 'item',
        scenarioIds: ['scenario_a'], card: '甲场景卡面_A_ENT_CANARY', content: '甲场景正文_A_ENT_CANARY',
        shortHook: '甲场景词条',
      });
      const ent91B = makeStaticEntity({
        id: 'ent91_b', comment: '乙场景词条', category: 'item',
        scenarioIds: ['scenario_b'], card: '乙场景卡面_B_ENT_CANARY', content: '乙场景正文_B_ENT_CANARY',
        shortHook: '乙场景词条',
      });
      const rel91Shared: WorldPackRelation = {
        id: 'rel91_shared', fromName: '陆青', toName: '白羽', relationType: '同僚', description: '共享关系',
        minPhase: 1, autoPull: false,
      };
      const rel91B: WorldPackRelation = {
        id: 'rel91_b', fromName: '陆青', toName: '白羽', relationType: '旧识',
        description: '乙场景独占关系_B_REL_CANARY', minPhase: 1, autoPull: false, scenarioIds: ['scenario_b'],
      };
      const opA91: WorldPackOpening = {
        scenarioId: 'scenario_a', id: 'op_a91', title: '甲场景开场', description: 'A 开场描述',
        content: 'A 开场正文_OPENING_A', initialLocation: '北境·雪原驿',
      };
      const opB91: WorldPackOpening = {
        scenarioId: 'scenario_b', id: 'op_b91', title: '乙场景开场', description: 'B 开场描述',
        content: 'B 开场正文_OPENING_B', initialLocation: '王都·金钟巷', initialWeather: '雨',
      };
      const scenarios91: WorldPackScenario[] = [
        { id: 'scenario_a', title: '早期甲场景', description: '', initialState: stateA91 },
        { id: 'scenario_b', title: '晚期乙场景', description: '', initialState: stateB91 },
      ];
      const entities91: WorldPackEntity[] = [ent91Shared, ent91LateShared, ent91A, ent91B];
      const relations91: WorldPackRelation[] = [rel91Shared, rel91B];
      const openings91: WorldPackOpening[] = [opA91, opB91];

      const scWpPath = path.join(scDirs.worldPacksDir, `${meta91.id}.worldpack.sqlite`);
      const wp91seed = new WorldPackStore(scWpPath);
      wp91seed.writeBundle({
        meta: meta91,
        scenarios: scenarios91,
        openings: openings91,
        entities: entities91,
        relations: relations91,
      });
      wp91seed.close();
      const wp91 = new WorldPackStore(scWpPath);
      openStores.push(wp91);

      const lint91 = lintWorldPack({
        meta: meta91, scenarios: scenarios91, entities: entities91, relations: relations91, openings: openings91,
      });
      assert.equal(
        lint91.errors.length,
        0,
        `T91: 双场景世界包必须 0 error（实际：${lint91.errors.map((e) => `${e.code}@${e.targetId}`).join(',')}）`,
      );

      // ---------- T91 双场景零串线污染 ----------
      const createA91Res = await scReq('/api/saves', 'POST', {
        worldPackId: meta91.id, scenarioId: 'scenario_a', openingId: 'op_a91',
      });
      assert.equal(createA91Res.status, 200, 'T91: 甲场景建档必须成功');
      const saveA91 = (await createA91Res.json()) as { meta: SaveMeta; state: LiveWorldState };
      const createB91Res = await scReq('/api/saves', 'POST', {
        worldPackId: meta91.id, scenarioId: 'scenario_b', openingId: 'op_b91',
      });
      assert.equal(createB91Res.status, 200, 'T91: 乙场景建档必须成功');
      const saveB91 = (await createB91Res.json()) as { meta: SaveMeta; state: LiveWorldState };
      assert.equal(saveA91.meta.scenarioId, 'scenario_a', 'T91: 甲档 scenarioId 必须写入');
      assert.equal(saveB91.meta.scenarioId, 'scenario_b', 'T91: 乙档 scenarioId 必须写入');

      assert.equal(saveA91.state.world.phase, 1);
      assert.equal(saveA91.state.world.location, '北境·雪原驿');
      assert.equal(saveA91.state.characters['陆青'].cse.situational, 'A_SIT_CANARY', 'T91: 甲档必须持有甲场景 situational');
      assert.ok(saveA91.state.openLoops.some((l) => l.title === 'A_LOOP_CANARY'), 'T91: 甲档必须持有甲场景悬念');
      assert.equal(saveA91.state.openLoops.some((l) => l.title === 'B_LOOP_CANARY'), false, 'T91: 甲档不得串入乙场景悬念');
      assert.ok(saveA91.state.epistemicFacts.some((f) => f.summary === 'A_FACT_CANARY'));
      assert.equal(saveA91.state.epistemicFacts.some((f) => f.summary === 'B_FACT_CANARY'), false);
      assert.equal(saveA91.state.worldEntities?.['item:A物']?.summary, 'A_ITEM_CANARY');
      assert.equal(saveA91.state.worldEntities?.['item:B物'], undefined, 'T91: 甲档不得串入乙场景世界实体');
      assert.equal(saveA91.state.modules?.mod_a?.kind, 'kv_map');
      assert.equal(saveA91.state.modules?.mod_b, undefined, 'T91: 甲档不得串入乙场景模块');

      assert.equal(saveB91.state.world.phase, 2);
      assert.equal(saveB91.state.world.location, '王都·金钟巷');
      assert.equal(saveB91.state.world.weather, '雨', 'T91: 乙开场白 initialWeather 必须生效');
      assert.equal(saveB91.state.characters['陆青'].cse.situational, 'B_SIT_CANARY');
      assert.ok(saveB91.state.openLoops.some((l) => l.title === 'B_LOOP_CANARY'));
      assert.equal(saveB91.state.openLoops.some((l) => l.title === 'A_LOOP_CANARY'), false, 'T91: 乙档不得串入甲场景悬念');
      assert.ok(saveB91.state.epistemicFacts.some((f) => f.summary === 'B_FACT_CANARY'));
      assert.equal(saveB91.state.epistemicFacts.some((f) => f.summary === 'A_FACT_CANARY'), false);
      assert.equal(saveB91.state.worldEntities?.['item:B物']?.summary, 'B_ITEM_CANARY');
      assert.equal(saveB91.state.worldEntities?.['item:A物'], undefined, 'T91: 乙档不得串入甲场景世界实体');
      assert.equal(saveB91.state.modules?.mod_b?.kind, 'kv_map');
      assert.equal(saveB91.state.modules?.mod_a, undefined, 'T91: 乙档不得串入甲场景模块');

      const saveStoreA91 = new SaveStore(path.join(scDirs.savesDir, `${saveA91.meta.id}.sqlite`));
      const saveStoreB91 = new SaveStore(path.join(scDirs.savesDir, `${saveB91.meta.id}.sqlite`));
      openStores.push(saveStoreA91, saveStoreB91);
      const turnsA91 = saveStoreA91.getLineageTurns(saveA91.meta.headTurnId);
      const turnsB91 = saveStoreB91.getLineageTurns(saveB91.meta.headTurnId);
      const compiledA91 = await runPass0Compiler({
        worldPack: wp91, meta: meta91, saveStore: saveStoreA91, state: saveA91.state,
        lineageTurns: turnsA91, actionIntent: { text: '查看甲场景词条与乙场景词条' },
        l1WindowTurnIds: new Set(), routerProviderOverride: 'local_graph_fts', queryRewriteModeOverride: 'off',
      });
      const compiledB91 = await runPass0Compiler({
        worldPack: wp91, meta: meta91, saveStore: saveStoreB91, state: saveB91.state,
        lineageTurns: turnsB91, actionIntent: { text: '查看乙场景词条与甲场景词条' },
        l1WindowTurnIds: new Set(), routerProviderOverride: 'local_graph_fts', queryRewriteModeOverride: 'off',
      });
      assert.equal(
        `${compiledA91.liveRosterText}\n${compiledA91.liveEntitiesText}\n${compiledA91.relationsText}`.includes('B_ENT_CANARY'),
        false,
        'T91: 甲档 Pass 0 上下文不得出现乙场景词条',
      );
      assert.equal(compiledA91.relationsText.includes('B_REL_CANARY'), false, 'T91: 甲档 Pass 0 上下文不得出现乙场景关系');
      assert.equal(
        `${compiledB91.liveRosterText}\n${compiledB91.liveEntitiesText}`.includes('A_ENT_CANARY'),
        false,
        'T91: 乙档 Pass 0 上下文不得出现甲场景词条',
      );
      console.log('✅ T91 双场景零串线污染（cse.situational / openLoops / epistemicFacts / worldEntities / modules）PASSED');

      // ---------- T92 scenarioIds 隔离、共享与不压缩 ----------
      assert.equal(isVisibleInScenario(undefined, 'any'), true, 'T92: scenarioIds 缺省必须全场景共享');
      assert.equal(isVisibleInScenario({ scenarioIds: [] }, 'scenario_new'), true, 'T92: [] 必须包含未来新建场景');
      assert.equal(isVisibleInScenario({ scenarioIds: ['scenario_a', 'scenario_b'] }, 'scenario_c'), false, 'T92: 显式列表不得包含未列出的新场景');
      assert.equal(isVisibleInScenario({ scenarioIds: ['scenario_a'] }, 'scenario_a'), true);

      const ent91AllBeforeCRes = await scReq(`/api/worldpacks/${meta91.id}/entities`, 'POST', {
        id: 'ent91_ab_explicit',
        comment: '甲乙显式全选词条',
        category: 'item',
        scenarioIds: ['scenario_a', 'scenario_b'],
        card: '甲乙显式卡面_AB_EXPLICIT_CANARY',
        content: '甲乙显式正文_AB_EXPLICIT_CANARY',
      });
      assert.equal(ent91AllBeforeCRes.status, 201, 'T92: 创建显式全选 ["A","B"] 词条必须成功');
      const ent91AbDb = new DatabaseSync(scWpPath, { readOnly: true });
      const ent91AbRow = ent91AbDb
        .prepare('SELECT scenario_ids_json FROM entities WHERE id = ?')
        .get('ent91_ab_explicit') as { scenario_ids_json?: string } | undefined;
      ent91AbDb.close();
      assert.deepEqual(
        JSON.parse(ent91AbRow?.scenario_ids_json || '[]'),
        ['scenario_a', 'scenario_b'],
        'T92: 手动全选当前全部已有场景 ["A","B"] 严禁被服务端压缩成 []',
      );

      const createdC91Res = await scReq(`/api/worldpacks/${meta91.id}/scenarios`, 'POST', {
        id: 'scenario_c',
        title: '新建丙场景',
        description: 'T92 新建场景',
        initialState: stateA91,
        firstOpening: { title: '丙场景开场', content: '丙场景开场正文_C_OPENING' },
      });
      assert.equal(createdC91Res.status, 201, 'T92: 新建场景必须原子创建成功');
      const detail91Res = await scReq(`/api/worldpacks/${meta91.id}`, 'GET');
      const detail91 = (await detail91Res.json()) as {
        meta: WorldPackMeta;
        scenarios: WorldPackScenario[];
        entities: WorldPackEntity[];
        relations: WorldPackRelation[];
        openings: WorldPackOpening[];
      };
      assert.equal(detail91.scenarios.length, 3, 'T92: 新建后应含 3 个场景');
      const filteredC91 = filterWorldPackForScenario(
        { meta: detail91.meta, entities: detail91.entities, relations: detail91.relations },
        'scenario_c',
      );
      const visibleIdsC91 = filteredC91.entities.map((e) => e.id);
      assert.ok(visibleIdsC91.includes('ent91_shared'), 'T92: 共享词条必须对新增场景 C 可见');
      assert.ok(visibleIdsC91.includes('ent91_late_shared'), 'T92: 无 scenarioIds 的后期词条必须对新增场景 C 可见');
      assert.equal(visibleIdsC91.includes('ent91_a'), false, 'T92: 限定 A 的词条不得对 C 可见');
      assert.equal(visibleIdsC91.includes('ent91_b'), false, 'T92: 限定 B 的词条不得对 C 可见');
      assert.equal(visibleIdsC91.includes('ent91_ab_explicit'), false, 'T92: 落库显式 ["A","B"] 词条不得对未来新建场景 C 可见');
      assert.deepEqual(filteredC91.relations?.map((r) => r.id), ['rel91_shared'], 'T92: 限定 B 的关系不得对 C 可见');

      const frameA91 = buildSharedContextFrame({
        saveStore: saveStoreA91, worldPack: wp91, targetTurnId: saveA91.meta.headTurnId,
      });
      const p2A91 = assemblePass2WriterPrompt({
        meta: frameA91.wpMeta,
        constantEntities: frameA91.constantEntities,
        demotedAlwaysEntities: frameA91.demotedAlwaysEntities,
        preset, presetEngine, state: saveA91.state, l2Volumes: [], windowTurns: turnsA91,
        compiled: compiledA91, directorSheet: makeScenarioSheet(meta91.protagonistName),
        actionIntent: { text: '查看乙场景词条' },
      });
      const p2AText91 = flattenPromptText([p2A91]);
      assert.equal(p2AText91.includes('B_ENT_CANARY'), false, 'T92: A 档 Pass 2 不得出现限定 B 的历史前提词条');
      assert.equal(p2AText91.includes('B_REL_CANARY'), false, 'T92: A 档 Pass 2 不得出现限定 B 的关系');

      const copA91 = assembleCopilotPrompt({
        meta: frameA91.wpMeta,
        constantEntities: frameA91.constantEntities,
        demotedAlwaysEntities: frameA91.demotedAlwaysEntities,
        preset, state: saveA91.state, l2Volumes: [], windowTurns: turnsA91,
        compiled: compiledA91, history: [], question: '乙场景词条里写了什么？',
      });
      const copAText91 = flattenPromptText([copA91]);
      assert.equal(copAText91.includes('B_ENT_CANARY'), false, 'T92: A 档 Copilot 上下文不得出现限定 B 的历史前提词条');

      const lateEntity91 = ent91LateShared;
      const earlyAccess91 = evaluateEntityAccess(lateEntity91, saveA91.state, '北境', {
        purpose: 'semantic_pool', meta: meta91, allEntities: filteredC91.entities.filter((e) => e.scenarioIds?.includes('scenario_a') || !e.scenarioIds?.length),
      });
      assert.equal(earlyAccess91.allowed, false, 'T92: 阶段 1 时共享后期词条必须被 minPhase 拦截');
      const lateState91 = { ...saveA91.state, world: { ...saveA91.state.world, phase: 2, phaseName: '晚期' } };
      const lateAccess91 = evaluateEntityAccess(lateEntity91, lateState91, '北境', {
        purpose: 'semantic_pool', meta: meta91, allEntities: filteredC91.entities.filter((e) => e.scenarioIds?.includes('scenario_a') || !e.scenarioIds?.length),
      });
      assert.equal(lateAccess91.allowed, true, 'T92: 推进至阶段 2 后 A 档必须按 minPhase 解锁共享后期词条');
      console.log('✅ T92 scenarioIds 隔离 / 共享 / 不压缩 / A 档 minPhase 解锁 PASSED');

      // ---------- T93 第 0 回跨场景切换 ----------
      const saveId93Res = await scReq('/api/saves', 'POST', {
        worldPackId: meta91.id,
        scenarioId: 'scenario_b',
        openingId: 'op_b91',
        title: 'T93 跨场景切换',
        persona: { mode: 'worldpack_renamed', name: '顾白', profile: 'T93 冻结面具' },
        initialBaseAge: 33,
      });
      assert.equal(saveId93Res.status, 200, 'T93: 带面具与初始年龄的乙场景建档必须成功');
      const save93 = (await saveId93Res.json()) as { meta: SaveMeta; state: LiveWorldState };
      assert.equal(save93.meta.scenarioId, 'scenario_b');
      assert.equal(save93.meta.persona.name, '顾白', 'T93: 建档必须冻结面具姓名');
      assert.equal(save93.state.protagonist.baseAge, 33, 'T93: 建档必须落盘 initialBaseAge');
      const store93Path = path.join(scDirs.savesDir, `${save93.meta.id}.sqlite`);
      const setup93 = new SaveStore(store93Path);
      setup93.appendDomainEvents(save93.meta.headTurnId, [
        { source: 'user_edit', payload: { type: 'METER_CHANGED', meterKey: 'focus', delta: 5, reason: '旧场景第0回事件' } },
      ]);
      setup93.createBookmark(save93.meta.headTurnId, '旧第0回书签');
      setup93.createCopilotTopic({ title: '旧第0回话题', anchorTurnId: save93.meta.headTurnId });
      setup93.close();
      const seedDb93 = new DatabaseSync(store93Path);
      seedDb93.prepare(
        `INSERT INTO plugin_turn_states (id, turn_id, plugin_id, state_key, op, value_json, prompt_text, seq, created_at)
         VALUES ('pts_t93', ?, 'demo_plugin', 'k1', 'set', '"v1"', '旧插件状态', 0, ?)`,
      ).run(save93.meta.headTurnId, Date.now());
      seedDb93.prepare(
        `INSERT INTO turn_attachments (id, turn_id, turn_prose_version, plugin_id, slot_key, kind, invalidation_policy, text_content, created_at)
         VALUES ('att_t93', ?, 1, 'demo_plugin', 'slot_1', 'markdown', 'turn_bound', '旧附件', ?)`,
      ).run(save93.meta.headTurnId, Date.now());
      seedDb93.prepare(
        `INSERT INTO memory_l1 (id, turn_id, turn_index, era_date, location, summary, source, created_at)
         VALUES ('mem_t93', ?, 0, '旧日', '旧地', '旧第0回记忆', 'ai', ?)`,
      ).run(save93.meta.headTurnId, Date.now());
      seedDb93.close();

      const switch93Res = await scReq(`/api/saves/${save93.meta.id}/opening`, 'PATCH', { openingId: 'op_a91' });
      assert.equal(switch93Res.status, 200, 'T93: 第 0 回跨场景切换必须成功');
      const switched93 = (await switch93Res.json()) as { meta: SaveMeta; state: LiveWorldState; eventsByTurn: Record<string, unknown[]> };
      assert.equal(switched93.meta.scenarioId, 'scenario_a', 'T93: 跨场景切换必须同步更新 save_meta.scenarioId');
      assert.equal(switched93.meta.persona.name, '顾白', 'T93: 跨场景切换必须保留冻结面具');
      assert.equal(switched93.meta.persona.profile, 'T93 冻结面具');
      assert.equal(switched93.meta.persona.source, 'worldpack_renamed');
      assert.equal(switched93.state.protagonist.name, '顾白', 'T93: 新场景主角名必须对齐冻结面具名');
      assert.equal(switched93.state.protagonist.baseAge, 33, 'T93: 跨场景切换必须保留冻结 initialBaseAge');
      assert.equal(switched93.state.world.phase, 1, 'T93: 切换后必须应用甲场景初始态');
      assert.equal(switched93.state.characters['陆青'].cse.situational, 'A_SIT_CANARY');
      assert.equal(switched93.state.characters['陆青'].cse.situational.includes('B_'), false);
      assert.equal((switched93.eventsByTurn[save93.meta.headTurnId] || []).length, 0, 'T93: 旧第 0 回事件必须全清');
      const verify93 = new SaveStore(store93Path);
      assert.equal(verify93.getTurnEvents(save93.meta.headTurnId).length, 0, 'T93: 第 0 回事件必须落盘清空');
      assert.equal(verify93.listBookmarksWithTurn().length, 0, 'T93: 第 0 回书签必须全清');
      assert.equal(verify93.listCopilotTopics().length, 0, 'T93: 第 0 回 Copilot 主题必须全清');
      assert.equal(verify93.getMeta().scenarioId, 'scenario_a');
      verify93.close();
      const verifyDb93 = new DatabaseSync(store93Path, { readOnly: true });
      assert.equal(
        Number((verifyDb93.prepare('SELECT COUNT(*) AS c FROM plugin_turn_states').get() as { c: number }).c),
        0,
        'T93: 第 0 回 plugin_turn_states 必须全清',
      );
      assert.equal(
        Number((verifyDb93.prepare('SELECT COUNT(*) AS c FROM turn_attachments').get() as { c: number }).c),
        0,
        'T93: 第 0 回 turn_attachments 必须全清',
      );
      assert.equal(
        Number((verifyDb93.prepare('SELECT COUNT(*) AS c FROM memory_l1').get() as { c: number }).c),
        0,
        'T93: 第 0 回 memory_l1 必须全清',
      );
      verifyDb93.close();
      console.log('✅ T93 第 0 回跨场景切换（scenario_id 更新 / 事件全清 / persona 与 initialBaseAge 保留）PASSED');

      // ---------- T94 /simulate 与建档语义等价及 baseSaveId 守卫 ----------
      const simA91Res = await scReq(`/api/worldpacks/${meta91.id}/simulate`, 'POST', {
        scenarioId: 'scenario_a', openingId: 'op_a91',
      });
      assert.equal(simA91Res.status, 200, 'T94: 指定场景与开场白试演必须成功');
      const simA91 = (await simA91Res.json()) as {
        scenarioId: string;
        openingId: string;
        effectiveState: LiveWorldState;
        entities: { alwaysAndAuto: Array<{ id: string }>; semantic: Array<{ id: string }> };
      };
      assert.equal(simA91.scenarioId, 'scenario_a');
      assert.equal(simA91.openingId, 'op_a91');
      assert.deepEqual(simA91.effectiveState, saveA91.state, 'T94: 相同场景/开场白下 simulate 与建档有效初始态必须语义等价');
      const simA91Ids = new Set([...simA91.entities.alwaysAndAuto, ...simA91.entities.semantic].map((e) => e.id));
      assert.equal(simA91Ids.has('ent91_a'), true, 'T94: A 场景试演可见资产必须含 A 专属词条');
      assert.equal(simA91Ids.has('ent91_b'), false, 'T94: A 场景试演可见资产不得含 B 专属词条');
      assert.equal(simA91Ids.has('ent91_shared'), true, 'T94: A 场景试演可见资产必须含共享词条');
      const simB91Res = await scReq(`/api/worldpacks/${meta91.id}/simulate`, 'POST', {
        scenarioId: 'scenario_b', openingId: 'op_b91',
      });
      assert.equal(simB91Res.status, 200);
      const simB91 = (await simB91Res.json()) as { effectiveState: LiveWorldState };
      assert.deepEqual(simB91.effectiveState, saveB91.state, 'T94: 含 initialWeather 的乙场景试演必须与建档完全一致');
      const simOnlyOpRes = await scReq(`/api/worldpacks/${meta91.id}/simulate`, 'POST', { openingId: 'op_b91' });
      assert.equal(simOnlyOpRes.status, 200, 'T94: 仅传 openingId 未传 scenarioId 时必须自动反查所属场景');
      assert.equal(((await simOnlyOpRes.json()) as { scenarioId: string }).scenarioId, 'scenario_b');

      const simMismatchRes = await scReq(`/api/worldpacks/${meta91.id}/simulate`, 'POST', {
        scenarioId: 'scenario_a', openingId: 'op_b91',
      });
      assert.equal(simMismatchRes.status, 400, 'T94: scenarioId 与 openingId 不匹配必须返回 400');
      const simBaseConflictRes = await scReq(`/api/worldpacks/${meta91.id}/simulate`, 'POST', {
        baseSaveId: saveA91.meta.id, scenarioId: 'scenario_b',
      });
      assert.equal(simBaseConflictRes.status, 400, 'T94: baseSaveId 携带冲突 scenarioId 必须返回 400');
      assert.equal(
        ((await simBaseConflictRes.json()) as { code?: string }).code,
        'SIMULATE_BASE_SAVE_SCENARIO_MISMATCH',
      );
      const simBaseOpeningRes = await scReq(`/api/worldpacks/${meta91.id}/simulate`, 'POST', {
        baseSaveId: saveA91.meta.id, openingId: 'op_b91',
      });
      assert.equal(simBaseOpeningRes.status, 400, 'T94: baseSaveId 携带跨场景 openingId 必须返回 400');
      assert.equal(
        ((await simBaseOpeningRes.json()) as { code?: string }).code,
        'SIMULATE_BASE_SAVE_SCENARIO_MISMATCH',
      );
      const simBaseOkRes = await scReq(`/api/worldpacks/${meta91.id}/simulate`, 'POST', {
        baseSaveId: saveA91.meta.id,
      });
      assert.equal(simBaseOkRes.status, 200, 'T94: baseSaveId 省略场景参数时必须强制继承原存档场景');
      const simBaseOk = (await simBaseOkRes.json()) as { scenarioId: string; openingId: string; source: string; baseSaveId: string };
      assert.equal(simBaseOk.scenarioId, 'scenario_a');
      assert.equal(simBaseOk.openingId, 'op_a91');
      assert.equal(simBaseOk.source, 'save_live');
      assert.equal(simBaseOk.baseSaveId, saveA91.meta.id);
      // 重排场景顺序后，省略 openingId/scenarioId 建档必须与 /simulate 一致落入新首场景，并验证自定义开场白 baseSaveId 回传 openingId='custom'
      const curScOrder94 = ((await (await scReq(`/api/worldpacks/${meta91.id}/scenarios`, 'GET')).json()) as {
        scenarios: Array<{ id: string }>;
      }).scenarios.map((s) => s.id);
      const reordered94 = ['scenario_b', ...curScOrder94.filter((id) => id !== 'scenario_b')];
      assert.equal(
        (await scReq(`/api/worldpacks/${meta91.id}/scenarios/reorder`, 'PUT', { orderedIds: reordered94 })).status,
        200,
      );
      const saveDefaultReordered94 = (await (await scReq('/api/saves', 'POST', {
        worldPackId: meta91.id, title: 'T94 重排默认场景档',
      })).json()) as { meta: SaveMeta };
      assert.equal(saveDefaultReordered94.meta.scenarioId, 'scenario_b', 'T94: 重排后省略参数建档必须默认落入 scenarios[0]');
      const simDefaultReordered94 = (await (await scReq(`/api/worldpacks/${meta91.id}/simulate`, 'POST', {})).json()) as {
        scenarioId: string;
      };
      assert.equal(simDefaultReordered94.scenarioId, 'scenario_b', 'T94: 重排后省略参数试演必须默认落入 scenarios[0]');
      const saveCustom94 = (await (await scReq('/api/saves', 'POST', {
        worldPackId: meta91.id,
        scenarioId: 'scenario_b',
        customOpening: { title: '自定义开局', content: '自定义开场正文' },
      })).json()) as { meta: SaveMeta };
      const simCustomBase94 = (await (await scReq(`/api/worldpacks/${meta91.id}/simulate`, 'POST', {
        baseSaveId: saveCustom94.meta.id,
      })).json()) as { openingId: string; scenarioId: string };
      assert.equal(simCustomBase94.scenarioId, 'scenario_b');
      assert.equal(simCustomBase94.openingId, 'custom', 'T94: baseSaveId 为自定义开场白时 simulate 必须回传原 openingId=custom');
      await scReq(`/api/saves/${saveDefaultReordered94.meta.id}`, 'DELETE');
      await scReq(`/api/saves/${saveCustom94.meta.id}`, 'DELETE');
      assert.equal(
        (await scReq(`/api/worldpacks/${meta91.id}/scenarios/reorder`, 'PUT', { orderedIds: curScOrder94 })).status,
        200,
      );
      console.log('✅ T94 /simulate 与建档语义等价 + baseSaveId 场景继承/openingId + 重排默认场景一致 PASSED');

      // ---------- T95 删除场景基础保护（最后 1 个场景保护 + 级联删开场白 + 多共享资产安全剥离） ----------
      const wp95Meta = makeGenericMeta(true);
      wp95Meta.id = 'wp_t95_single';
      wp95Meta.title = 'T95 单场景保护世界';
      wp95Meta.phaseNames = { 1: '早期', 2: '晚期' };
      wp95Meta.capabilities = { ...wp95Meta.capabilities, directives: true };
      const wp95SinglePath = path.join(scDirs.worldPacksDir, `${wp95Meta.id}.worldpack.sqlite`);
      const wp95SingleSeed = new WorldPackStore(wp95SinglePath);
      wp95SingleSeed.writeBundle({
        meta: wp95Meta,
        scenarios: [{ id: 'scenario_only', title: '唯一场景', description: '', initialState: stateA91 }],
        openings: [{ scenarioId: 'scenario_only', id: 'op_only', title: '唯一开场', description: '', content: '唯一开场正文' }],
        entities: [],
        relations: [],
      });
      wp95SingleSeed.close();
      const deleteLast95 = await scReq(`/api/worldpacks/${wp95Meta.id}/scenarios/scenario_only`, 'DELETE');
      assert.equal(deleteLast95.status, 400, 'T95: 删除最后 1 个场景必须返回 400');
      assert.equal(((await deleteLast95.json()) as { code?: string }).code, 'LAST_SCENARIO_PROTECTED');
      const wp95SingleProbe = new WorldPackStore(wp95SinglePath);
      assert.equal(wp95SingleProbe.listScenarios().length, 1, 'T95: 最后 1 个场景保护失败后必须保留场景');
      wp95SingleProbe.close();

      const wp95Meta2 = makeGenericMeta(true);
      wp95Meta2.id = 'wp_t95_multi';
      wp95Meta2.title = 'T95 多共享资产剥离世界';
      wp95Meta2.phaseNames = { 1: '早期', 2: '晚期' };
      wp95Meta2.capabilities = { ...wp95Meta2.capabilities, directives: true };
      wp95Meta2.storyDirectives = [
        {
          id: 'dir95_multi',
          title: 'T95 多场景共享指令',
          kind: 'condition_rule',
          lifecycle: 'once',
          priority: 10,
          condition: { requiredRegions: ['北境'] },
          instruction: 'T95 多场景共享指令正文',
          scenarioIds: ['scenario_a', 'scenario_b'],
        },
      ];
      const wp95MultiPath = path.join(scDirs.worldPacksDir, `${wp95Meta2.id}.worldpack.sqlite`);
      const wp95MultiSeed = new WorldPackStore(wp95MultiPath);
      wp95MultiSeed.writeBundle({
        meta: wp95Meta2,
        scenarios: [
          { id: 'scenario_a', title: '甲场景', description: '', initialState: stateA91 },
          { id: 'scenario_b', title: '乙场景', description: '', initialState: stateB91 },
        ],
        openings: [
          { scenarioId: 'scenario_a', id: 'op95_a', title: '甲开场', description: '', content: '甲开场正文' },
          { scenarioId: 'scenario_b', id: 'op95_b', title: '乙开场', description: '', content: '乙开场正文' },
        ],
        entities: [
          makeStaticEntity({
            id: 'ent95_multi',
            comment: 'T95 多场景共享词条',
            category: 'item',
            scenarioIds: ['scenario_a', 'scenario_b'],
            card: 'T95 多场景共享卡面',
            content: 'T95 多场景共享正文',
          }),
        ],
        relations: [
          {
            id: 'rel95_multi',
            fromName: '陆青',
            toName: '白羽',
            relationType: '多场景共享关系',
            description: 'T95 多场景共享关系描述',
            minPhase: 1,
            autoPull: false,
            scenarioIds: ['scenario_a', 'scenario_b'],
          },
        ],
      });
      wp95MultiSeed.close();
      const deleteLegal95 = await scReq(`/api/worldpacks/${wp95Meta2.id}/scenarios/scenario_b`, 'DELETE');
      assert.equal(deleteLegal95.status, 200, 'T95: 删除无依赖且无独占资产的场景必须成功');
      const deleteLegal95Body = (await deleteLegal95.json()) as {
        removedOpenings: number;
        updatedSharedRefs: number;
      };
      assert.equal(deleteLegal95Body.removedOpenings, 1, 'T95: 删除场景必须原子级联删除其开场白');
      const wp95MultiAfter = new WorldPackStore(wp95MultiPath);
      const wp95ScenariosAfter = wp95MultiAfter.listScenarios();
      const wp95OpeningsAfter = wp95MultiAfter.listOpenings();
      const wp95EntitiesAfter = wp95MultiAfter.listEntities();
      const wp95RelationsAfter = wp95MultiAfter.listRelations();
      const wp95MetaAfter = wp95MultiAfter.getMeta();
      wp95MultiAfter.close();
      assert.deepEqual(wp95ScenariosAfter.map((s) => s.id), ['scenario_a'], 'T95: 删除后必须只剩甲场景');
      assert.equal(wp95OpeningsAfter.some((o) => o.id === 'op95_b'), false, 'T95: 乙场景开场白必须级联删除');
      assert.deepEqual(
        wp95EntitiesAfter.find((e) => e.id === 'ent95_multi')?.scenarioIds,
        ['scenario_a'],
        'T95: 多场景共享词条 ["A","B"] 删除 B 后必须安全剥离为 ["A"]',
      );
      assert.deepEqual(
        wp95RelationsAfter.find((r) => r.id === 'rel95_multi')?.scenarioIds,
        ['scenario_a'],
        'T95: 多场景共享关系 ["A","B"] 删除 B 后必须安全剥离为 ["A"]',
      );
      assert.deepEqual(
        wp95MetaAfter.storyDirectives?.find((d) => d.id === 'dir95_multi')?.scenarioIds,
        ['scenario_a'],
        'T95: 多场景共享指令 ["A","B"] 删除 B 后必须安全剥离为 ["A"]',
      );
      console.log('✅ T95 删除场景基础保护（最后 1 个场景 400 / 级联删开场白 / 多共享资产 ["A","B"]→["A"]）PASSED');

      // ---------- T96 JSON v6 导出导入闭环与 v5 拒收 ----------
      const export91Res = await scReq(`/api/worldpacks/${meta91.id}/export-json`, 'GET');
      assert.equal(export91Res.status, 200);
      const export91 = (await export91Res.json()) as {
        format: string;
        version: number;
        meta: WorldPackMeta;
        scenarios: WorldPackScenario[];
        entities: WorldPackEntity[];
        relations: WorldPackRelation[];
        openings: WorldPackOpening[];
      };
      assert.equal(export91.version, 6, 'T96: JSON 导出必须为 version 6');
      assert.equal(export91.meta.schemaVersion, 7, 'T96: JSON 导出 meta.schemaVersion 必须为 7');
      assert.equal(export91.scenarios.length, 3, 'T96: 导出必须包含全部 3 个场景');
      assert.equal(Object.hasOwn(export91 as object, 'initialState'), false, 'T96: 导出不得保留顶层 initialState');
      assert.equal(
        export91.entities.find((e) => e.id === 'ent91_b')?.scenarioIds?.[0],
        'scenario_b',
        'T96: 导出必须保留实体 scenarioIds',
      );
      assert.equal(
        export91.openings.find((o) => o.id === 'op_b91')?.scenarioId,
        'scenario_b',
        'T96: 导出必须保留开场白 scenarioId',
      );

      const import96Res = await scReq('/api/worldpacks/import-json', 'POST', export91);
      assert.equal(import96Res.status, 201, 'T96: JSON v6 导入必须返回 201');
      const imported96 = (await import96Res.json()) as { id: string };
      const imported96Detail = (await (await scReq(`/api/worldpacks/${imported96.id}`, 'GET')).json()) as {
        scenarios: WorldPackScenario[];
        entities: WorldPackEntity[];
        relations: WorldPackRelation[];
        openings: WorldPackOpening[];
        meta: WorldPackMeta;
      };
      assert.deepEqual(
        imported96Detail.scenarios.map((s) => s.id).sort(),
        ['scenario_a', 'scenario_b', 'scenario_c'],
        'T96: 往返必须无损保留全部场景 ID',
      );
      assert.deepEqual(
        imported96Detail.scenarios.find((s) => s.id === 'scenario_b')?.initialState.characters['陆青'].cse.situational,
        'B_SIT_CANARY',
        'T96: 往返必须无损保留各场景独立初始态',
      );
      assert.deepEqual(
        imported96Detail.entities.find((e) => e.id === 'ent91_b')?.scenarioIds,
        ['scenario_b'],
        'T96: 往返必须无损保留实体 scenarioIds',
      );
      assert.deepEqual(
        imported96Detail.relations.find((r) => r.id === 'rel91_b')?.scenarioIds,
        ['scenario_b'],
        'T96: 往返必须无损保留关系 scenarioIds',
      );
      assert.equal(imported96Detail.openings.find((o) => o.id === 'op_b91')?.scenarioId, 'scenario_b');

      const import96V5Res = await scReq('/api/worldpacks/import-json', 'POST', { ...export91, version: 5 });
      assert.equal(import96V5Res.status, 400, 'T96: 旧 version=5 JSON 必须返回 HTTP 400');
      await scReq(`/api/worldpacks/${imported96.id}`, 'DELETE');
      console.log('✅ T96 JSON v6 导出导入闭环（多场景 + scenarioIds 无损）与 v5 拒收 PASSED');

      // ---------- T97 物理分叉继承 scenario_id ----------
      const forkB91Res = await scReq(`/api/saves/${saveB91.meta.id}/fork`, 'POST', {
        turnId: saveB91.meta.headTurnId, title: 'T97 乙场景分叉',
      });
      assert.equal(forkB91Res.status, 200, 'T97: 乙场景存档分叉必须成功');
      const forkB91 = (await forkB91Res.json()) as { newSaveId: string; detail: { meta: SaveMeta } };
      assert.equal(forkB91.detail.meta.scenarioId, 'scenario_b', 'T97: 分叉返回 detail 必须继承 scenarioId=B');
      const forkB91Store = new SaveStore(path.join(scDirs.savesDir, `${forkB91.newSaveId}.sqlite`));
      assert.equal(forkB91Store.getMeta().scenarioId, 'scenario_b', 'T97: 分叉落盘存档必须继承 scenario_id=B');
      forkB91Store.close();
      console.log('✅ T97 物理分叉继承 scenario_id PASSED');

      // ---------- T98 26 项 Linter 3 条新规则 ----------
      const lint98Unknown = lintWorldPack({
        meta: meta91,
        scenarios: [{ id: 'scenario_a', title: '甲场景', description: '', initialState: stateA91 }],
        entities: [],
        relations: [],
        openings: [{ scenarioId: 'scenario_missing', id: 'op_x', title: '坏开场', description: '', content: '正文' }],
      });
      assert.ok(
        lint98Unknown.errors.some((e) => e.code === 'UNKNOWN_SCENARIO_REF' && e.targetId === 'op_x'),
        'T98: 开场白引用不存在场景必须报 UNKNOWN_SCENARIO_REF',
      );
      const lint98UnknownAssets = lintWorldPack({
        meta: {
          ...meta91,
          storyDirectives: [
            {
              id: 'dir_bad_ref', title: '坏引用指令', kind: 'condition_rule', lifecycle: 'once',
              condition: {}, instruction: 'x', scenarioIds: ['scenario_missing'],
            },
          ],
        },
        scenarios: [{ id: 'scenario_a', title: '甲场景', description: '', initialState: stateA91 }],
        entities: [makeStaticEntity({ id: 'ent_bad_ref', comment: '坏引用词条', category: 'item', scenarioIds: ['scenario_missing'] })],
        relations: [{ id: 'rel_bad_ref', fromName: '陆青', toName: '白羽', relationType: 'x', description: '', minPhase: 1, scenarioIds: ['scenario_missing'] }],
        openings: [{ scenarioId: 'scenario_a', id: 'op_a', title: '甲开场', description: '', content: '正文' }],
      });
      for (const tid of ['ent_bad_ref', 'rel_bad_ref', 'dir_bad_ref']) {
        assert.ok(
          lint98UnknownAssets.errors.some((e) => e.code === 'UNKNOWN_SCENARIO_REF' && e.targetId === tid),
          `T98: ${tid} 引用不存在场景必须报 UNKNOWN_SCENARIO_REF`,
        );
      }
      const lint98DupIds = lintWorldPack({
        meta: meta91,
        scenarios: [
          { id: 'scenario_dup', title: '重复1', description: '', initialState: stateA91 },
          { id: 'scenario_dup', title: '重复2', description: '', initialState: stateA91 },
        ],
        entities: [],
        relations: [{ id: 'rel_dup', fromName: '陆青', toName: '白羽', relationType: 'a', description: '', minPhase: 1 }, { id: 'rel_dup', fromName: '陆青', toName: '白羽', relationType: 'b', description: '', minPhase: 1 }],
        openings: [
          { scenarioId: 'scenario_dup', id: 'op_dup', title: '开1', description: '', content: '正文' },
          { scenarioId: 'scenario_dup', id: 'op_dup', title: '开2', description: '', content: '正文' },
        ],
      });
      for (const tid of ['scenario_dup', 'op_dup', 'rel_dup']) {
        assert.ok(
          lint98DupIds.errors.some((e) => e.code === 'DUPLICATE_ID' && e.targetId === tid),
          `T98: 重复 ${tid} 必须报 DUPLICATE_ID`,
        );
      }
      const lint98PhasesOff = lintWorldPack({
        meta: { ...meta91, capabilities: { ...meta91.capabilities, storyPhases: false }, phaseNames: { 1: '早期' } },
        scenarios: [{ id: 'scenario_phase_draft', title: '阶段停用草稿', description: '', initialState: { ...stateA91, world: { ...stateA91.world, phase: 2 } } }],
        entities: [],
        relations: [],
        openings: [{ scenarioId: 'scenario_phase_draft', id: 'op_pd', title: '开场', description: '', content: '正文' }],
      });
      assert.equal(
        lint98PhasesOff.errors.some((e) => e.code === 'SCENARIO_STATE_INVALID'),
        false,
        'T98: storyPhases 关闭时不应因残留 phaseNames 误报 SCENARIO_STATE_INVALID',
      );
      const lint98PhasesOnEmpty = lintWorldPack({
        meta: { ...meta91, capabilities: { ...meta91.capabilities, storyPhases: true }, phaseNames: {} },
        scenarios: [{ id: 'scenario_phase_empty', title: '空阶段名表', description: '', initialState: { ...stateA91, world: { ...stateA91.world, phase: 2 } } }],
        entities: [],
        relations: [],
        openings: [{ scenarioId: 'scenario_phase_empty', id: 'op_pe', title: '开场', description: '', content: '正文' }],
      });
      assert.equal(
        lint98PhasesOnEmpty.errors.some((e) => e.code === 'SCENARIO_STATE_INVALID'),
        false,
        'T98: storyPhases 开启但 phaseNames 为空时允许 1..20 数值阶段',
      );
      const lint98PhasesOnUndeclared = lintWorldPack({
        meta: { ...meta91, capabilities: { ...meta91.capabilities, storyPhases: true }, phaseNames: { 1: '早期' } },
        scenarios: [{ id: 'scenario_phase_undeclared', title: '未声明阶段', description: '', initialState: { ...stateA91, world: { ...stateA91.world, phase: 2 } } }],
        entities: [],
        relations: [],
        openings: [{ scenarioId: 'scenario_phase_undeclared', id: 'op_pu', title: '开场', description: '', content: '正文' }],
      });
      assert.ok(
        lint98PhasesOnUndeclared.errors.some((e) => e.code === 'SCENARIO_STATE_INVALID' && e.targetId === 'scenario_phase_undeclared'),
        'T98: storyPhases 开启且 phaseNames 非空时未声明阶段必须报 SCENARIO_STATE_INVALID',
      );
      const lint98PhaseOutOfRangeOff = lintWorldPack({
        meta: { ...meta91, capabilities: { ...meta91.capabilities, storyPhases: false }, phaseNames: {} },
        scenarios: [{ id: 'scenario_phase_oor', title: '越界阶段', description: '', initialState: { ...stateA91, world: { ...stateA91.world, phase: 21 } } }],
        entities: [],
        relations: [],
        openings: [{ scenarioId: 'scenario_phase_oor', id: 'op_oor', title: '开场', description: '', content: '正文' }],
      });
      assert.ok(
        lint98PhaseOutOfRangeOff.errors.some((e) => e.code === 'SCENARIO_STATE_INVALID' && e.targetId === 'scenario_phase_oor'),
        'T98: storyPhases 关闭时 phase=21 仍必须报 SCENARIO_STATE_INVALID',
      );
      const lint98NoOpening = lintWorldPack({
        meta: meta91,
        scenarios: [
          { id: 'scenario_a', title: '甲场景', description: '', initialState: stateA91 },
          { id: 'scenario_empty', title: '无开场场景', description: '', initialState: stateA91 },
        ],
        entities: [],
        relations: [],
        openings: [{ scenarioId: 'scenario_a', id: 'op_a', title: '甲开场', description: '', content: '正文' }],
      });
      assert.ok(
        lint98NoOpening.errors.some((e) => e.code === 'SCENARIO_WITHOUT_OPENING' && e.targetId === 'scenario_empty'),
        'T98: 无开场白的场景必须报 SCENARIO_WITHOUT_OPENING',
      );
      const badPhaseState98 = structuredClone(stateA91);
      badPhaseState98.world.phase = 9;
      const lint98BadPhase = lintWorldPack({
        meta: meta91,
        scenarios: [{ id: 'scenario_bad', title: '坏阶段场景', description: '', initialState: badPhaseState98 }],
        entities: [],
        relations: [],
        openings: [{ scenarioId: 'scenario_bad', id: 'op_bad', title: '坏开场', description: '', content: '正文' }],
      });
      assert.ok(
        lint98BadPhase.errors.some((e) => e.code === 'SCENARIO_STATE_INVALID' && e.targetId === 'scenario_bad'),
        'T98: 场景 phase 未声明必须报 SCENARIO_STATE_INVALID',
      );
      const badRegionState98 = structuredClone(stateA91);
      badRegionState98.world.region = '未知荒域';
      const lint98BadRegion = lintWorldPack({
        meta: meta91,
        scenarios: [{ id: 'scenario_bad_region', title: '坏大区场景', description: '', initialState: badRegionState98 }],
        entities: [],
        relations: [],
        openings: [{ scenarioId: 'scenario_bad_region', id: 'op_badr', title: '坏大区开场', description: '', content: '正文' }],
      });
      assert.ok(
        lint98BadRegion.errors.some((e) => e.code === 'SCENARIO_STATE_INVALID' && e.targetId === 'scenario_bad_region'),
        'T98: 场景引用未注册大区必须报 SCENARIO_STATE_INVALID',
      );
      const placeInState98 = structuredClone(stateA91);
      placeInState98.worldEntities = {
        ...(placeInState98.worldEntities || {}),
        'place:黑石客栈': {
          key: 'place:黑石客栈',
          name: '黑石客栈',
          kind: 'place',
          status: 'active',
          region: '北境',
          summary: '北境驿道旁的客栈',
          createdTurnId: 'init',
          updatedTurnId: 'init',
        },
      };
      const lint98DynPlace = lintWorldPack({
        meta: meta91,
        scenarios: [{ id: 'scenario_dyn_place', title: '动态地点场景', description: '', initialState: placeInState98 }],
        entities: [],
        relations: [],
        openings: [{ scenarioId: 'scenario_dyn_place', id: 'op_dynp', title: '客栈开场', description: '', content: '正文', initialLocation: '黑石客栈' }],
      });
      assert.equal(
        lint98DynPlace.warnings.some((w) => w.code === 'OPENING_REGION_UNMATCHED' && w.targetId === 'op_dynp'),
        false,
        'T98: 场景 initialState.worldEntities 已声明带 region 的 place 时不得误报 OPENING_REGION_UNMATCHED',
      );
      assert.equal(WORLDPACK_LINT_RULE_COUNT, 26, 'T98: Linter 规则总数必须为 26');
      console.log('✅ T98 26 项 Linter 3 条新规则正负例 PASSED');
      // ---------- T99 原子创建 / 复制 / 保护每场景最后 1 条开场白 ----------
      const scenariosBefore99 = (await (await scReq(`/api/worldpacks/${meta91.id}/scenarios`, 'GET')).json()) as {
        scenarios: Array<{ id: string }>;
      };
      const badState99 = structuredClone(stateA91);
      badState99.world.phase = 9; // 合法 Zod 1..20，未在 phaseNames 声明，验证 Linter 阻断 + 整事务回滚
      const createBad99 = await scReq(`/api/worldpacks/${meta91.id}/scenarios`, 'POST', {
        id: 'scenario_bad99',
        title: '非法场景',
        initialState: badState99,
        firstOpening: { title: '非法开场', content: '非法正文' },
      });
      assert.equal(createBad99.status, 400, 'T99: 非法初始态新建场景必须 400');
      const scenariosAfterBad99 = (await (await scReq(`/api/worldpacks/${meta91.id}/scenarios`, 'GET')).json()) as {
        scenarios: Array<{ id: string }>;
      };
      assert.deepEqual(
        scenariosAfterBad99.scenarios.map((s) => s.id),
        scenariosBefore99.scenarios.map((s) => s.id),
        'T99: 新建场景失败必须整体回滚，不得残留半成品场景',
      );
      const openingsAfterBad99 = (await (await scReq(`/api/worldpacks/${meta91.id}/openings`, 'GET')).json()) as {
        openings: WorldPackOpening[];
      };
      assert.equal(
        openingsAfterBad99.openings.some((o) => o.title === '非法开场'),
        false,
        'T99: 新建场景失败不得残留首条开场白',
      );
      const dupScenario99 = await scReq(`/api/worldpacks/${meta91.id}/scenarios`, 'POST', {
        id: 'scenario_a',
        title: '重复场景',
        initialState: stateA91,
        firstOpening: { title: '重复开场', content: '重复正文' },
      });
      assert.equal(dupScenario99.status, 409, 'T99: 重复场景 ID 必须返回 409');

      const cloneMissingFirst99 = await scReq(`/api/worldpacks/${meta91.id}/scenarios/scenario_c/clone`, 'POST', {
        id: 'scenario_clone99',
        title: '复制缺开场',
        copyOpenings: false,
      });
      assert.equal(cloneMissingFirst99.status, 400, 'T99: clone copyOpenings=false 缺 firstOpening 必须 400');
      const cloneOk99 = await scReq(`/api/worldpacks/${meta91.id}/scenarios/scenario_c/clone`, 'POST', {
        id: 'scenario_clone99',
        title: '复制成功场景',
        copyOpenings: false,
        firstOpening: { title: '复制首开场', content: '复制首开场正文' },
      });
      assert.equal(cloneOk99.status, 201, 'T99: clone copyOpenings=false 带 firstOpening 必须成功');
      const cloneOkBody99 = (await cloneOk99.json()) as { scenario: { id: string }; openings: WorldPackOpening[] };
      assert.equal(cloneOkBody99.scenario.id, 'scenario_clone99');
      assert.equal(cloneOkBody99.openings[0]?.scenarioId, 'scenario_clone99');
      const cloneScenarioOpeningId99 = cloneOkBody99.openings[0].id;

      const openings99 = (await (await scReq(`/api/worldpacks/${meta91.id}/openings`, 'GET')).json()) as {
        openings: WorldPackOpening[];
      };
      const openingC99 = openings99.openings.find((o) => o.scenarioId === 'scenario_c')!;
      assert.ok(openingC99, 'T99: 丙场景必须有 1 条开场白');
      const deleteLastOpeningC99 = await scReq(`/api/worldpacks/${meta91.id}/openings/${openingC99.id}`, 'DELETE');
      assert.equal(deleteLastOpeningC99.status, 400, 'T99: 删除某场景最后 1 条开场白必须返回 400');
      assert.equal(
        ((await deleteLastOpeningC99.json()) as { code?: string }).code,
        'LAST_OPENING_IN_SCENARIO_PROTECTED',
      );
      const moveLastOpeningA99 = await scReq(`/api/worldpacks/${meta91.id}/openings/op_a91`, 'PUT', {
        scenarioId: 'scenario_b',
        title: opA91.title,
        description: opA91.description,
        content: opA91.content,
      });
      assert.equal(moveLastOpeningA99.status, 400, 'T99: PUT 移走某场景最后 1 条开场白必须返回 400');
      assert.equal(
        ((await moveLastOpeningA99.json()) as { code?: string }).code,
        'LAST_OPENING_IN_SCENARIO_PROTECTED',
      );
      const delClone99 = await scReq(`/api/worldpacks/${meta91.id}/scenarios/scenario_clone99`, 'DELETE');
      assert.equal(delClone99.status, 200, 'T99: 删除无依赖的复制场景必须成功');
      assert.equal(((await delClone99.json()) as { removedOpenings: number }).removedOpenings, 1);
      assert.ok(cloneScenarioOpeningId99);
      const cloneSteal99 = await scReq(`/api/worldpacks/${meta91.id}/scenarios/scenario_c/clone`, 'POST', {
        id: 'scenario_steal99',
        title: '劫持开场白测试',
        copyOpenings: false,
        firstOpening: { id: 'op_a91', title: '试图劫持', content: '劫持正文' },
      });
      assert.equal(cloneSteal99.status, 409, 'T99: clone(copyOpenings:false) 使用已有开场白 ID 必须返回 409');
      const postOpeningDup99 = await scReq(`/api/worldpacks/${meta91.id}/openings`, 'POST', {
        id: 'op_a91',
        scenarioId: 'scenario_c',
        title: '试图覆盖开场白',
        content: '覆盖正文',
      });
      assert.equal(postOpeningDup99.status, 409, 'T99: POST /openings 使用已有 ID 必须返回 409');
      const nullClearEnt99 = await scReq(`/api/worldpacks/${meta91.id}/entities/ent91_a`, 'PUT', {
        scenarioIds: null,
      });
      assert.equal(nullClearEnt99.status, 200, 'T99: PUT /entities 传 scenarioIds: null 必须放行并清空为全场景共享');
      assert.equal(((await nullClearEnt99.json()) as { entity: WorldPackEntity }).entity.scenarioIds, undefined);
      await scReq(`/api/worldpacks/${meta91.id}/entities/ent91_a`, 'PUT', { scenarioIds: ['scenario_a'] });
      console.log('✅ T99 原子创建回滚 / clone 缺首开场 400 / ID 冲突 409 / null 清空 / 最后 1 条开场白保护 PASSED');

      // ---------- T100 删除被存档/分叉引用的场景返回 409 SCENARIO_IN_USE ----------
      const deleteInUse99 = await scReq(`/api/worldpacks/${meta91.id}/scenarios/scenario_a`, 'DELETE');
      assert.equal(deleteInUse99.status, 409, 'T100: 删除被存档引用的场景必须返回 409');
      const deleteInUseBody99 = (await deleteInUse99.json()) as {
        code?: string;
        referencingSaves?: Array<{ saveId: string }>;
      };
      assert.equal(deleteInUseBody99.code, 'SCENARIO_IN_USE');
      assert.ok(
        (deleteInUseBody99.referencingSaves || []).some((s) => s.saveId === saveA91.meta.id),
        'T100: 409 必须附引用存档信息',
      );
      const saveAAfter100 = await scReq(`/api/saves/${saveA91.meta.id}`, 'GET');
      assert.equal(saveAAfter100.status, 200, 'T100: 被引用存档必须可继续正常读取');
      const simAAfter100 = await scReq(`/api/worldpacks/${meta91.id}/simulate`, 'POST', {
        baseSaveId: saveA91.meta.id,
      });
      assert.equal(simAAfter100.status, 200, 'T100: 被引用存档必须可继续正常推演/试演');
      const deleteInUseB100 = await scReq(`/api/worldpacks/${meta91.id}/scenarios/scenario_b`, 'DELETE');
      assert.equal(deleteInUseB100.status, 409, 'T100: 删除含分叉存档的场景必须返回 409');
      const deleteInUseBBody = (await deleteInUseB100.json()) as {
        code?: string;
        referencingSaves?: Array<{ saveId: string; forkedFromSaveId?: string | null }>;
      };
      assert.equal(deleteInUseBBody.code, 'SCENARIO_IN_USE');
      assert.ok(
        (deleteInUseBBody.referencingSaves || []).some((s) => s.saveId === forkB91.newSaveId),
        'T100: referencingSaves 必须包含分叉存档',
      );
      assert.equal((await scReq(`/api/saves/${forkB91.newSaveId}`, 'GET')).status, 200);
      assert.equal((await scReq(`/api/worldpacks/${meta91.id}/simulate`, 'POST', { baseSaveId: forkB91.newSaveId })).status, 200);
      console.log('✅ T100 删除被存档/分叉引用场景返回 409 SCENARIO_IN_USE 且原/分叉存档均可继续使用 PASSED');

      // ---------- T101 独占资产禁止自动变共享 ----------
      const createD101 = await scReq(`/api/worldpacks/${meta91.id}/scenarios`, 'POST', {
        id: 'scenario_d',
        title: '独占资产场景',
        initialState: stateA91,
        firstOpening: { title: '丁场景开场', content: '丁场景开场正文' },
      });
      assert.equal(createD101.status, 201);
      const entD101Res = await scReq(`/api/worldpacks/${meta91.id}/entities`, 'POST', {
        id: 'ent91_d_exclusive',
        comment: '丁场景独占词条',
        category: 'item',
        card: '丁场景独占卡面',
        content: '丁场景独占正文',
        scenarioIds: ['scenario_d'],
      });
      assert.equal(entD101Res.status, 201, 'T101: 带 scenarioIds 的新建词条必须成功');
      assert.deepEqual(((await entD101Res.json()) as { entity: WorldPackEntity }).entity.scenarioIds, ['scenario_d']);
      const relD101Res = await scReq(`/api/worldpacks/${meta91.id}/relations`, 'POST', {
        fromName: '陆青',
        toName: '白羽',
        relationType: '丁场景独占关系',
        description: '丁场景独占关系描述',
        minPhase: 1,
        autoPull: false,
        scenarioIds: ['scenario_d'],
      });
      assert.equal(relD101Res.status, 201, 'T101: 带 scenarioIds 的新建关系必须成功');
      const metaD101Res = await scReq(`/api/worldpacks/${meta91.id}/meta`, 'PATCH', {
        storyDirectives: [
          {
            id: 'dir91_d',
            title: '丁场景独占指令',
            kind: 'condition_rule',
            lifecycle: 'once',
            priority: 10,
            condition: { requiredRegions: ['北境'] },
            instruction: '丁场景独占指令正文',
            scenarioIds: ['scenario_d', 'scenario_d'],
          },
        ],
      });
      assert.equal(metaD101Res.status, 200, 'T101: 带重复 scenarioIds 的剧情指令 PATCH 必须自动去重');
      const delD101 = await scReq(`/api/worldpacks/${meta91.id}/scenarios/scenario_d`, 'DELETE');
      assert.equal(delD101.status, 409, 'T101: 存在独占资产时删除场景必须返回 409');
      const delD101Body = (await delD101.json()) as {
        code?: string;
        blockingAssets?: Array<{ kind: string; id: string }>;
      };
      assert.equal(delD101Body.code, 'SCENARIO_EXCLUSIVE_ASSETS_EXIST');
      const blockingKinds101 = new Set((delD101Body.blockingAssets || []).map((a) => a.kind));
      assert.ok(blockingKinds101.has('entity'), 'T101: 必须列出独占词条');
      assert.ok(blockingKinds101.has('relation'), 'T101: 必须列出独占关系');
      assert.ok(blockingKinds101.has('directive'), 'T101: 必须列出独占指令');
      const detailAfter101 = (await (await scReq(`/api/worldpacks/${meta91.id}`, 'GET')).json()) as {
        scenarios: Array<{ id: string }>;
        entities: WorldPackEntity[];
        relations: WorldPackRelation[];
        meta: WorldPackMeta;
      };
      assert.ok(detailAfter101.scenarios.some((s) => s.id === 'scenario_d'), 'T101: 删除失败后场景必须保留');
      assert.deepEqual(
        detailAfter101.entities.find((e) => e.id === 'ent91_d_exclusive')?.scenarioIds,
        ['scenario_d'],
        'T101: 独占词条 scenarioIds 绝不可被自动剥离成共享 []',
      );
      assert.deepEqual(
        detailAfter101.relations.find((r) => r.relationType === '丁场景独占关系')?.scenarioIds,
        ['scenario_d'],
      );
      assert.deepEqual(
        detailAfter101.meta.storyDirectives?.find((d) => d.id === 'dir91_d')?.scenarioIds,
        ['scenario_d'],
      );
      console.log('✅ T101 独占资产禁止自动变共享（409 SCENARIO_EXCLUSIVE_ASSETS_EXIST）PASSED');

      // ---------- T103 存档升格默认隔离当前场景 ----------
      const promoteB103Res = await scReq(`/api/saves/${saveB91.meta.id}/promote-entity`, 'POST', {
        targetType: 'character',
        mode: 'worldpack',
        name: '乙档专属NPC',
        card: '乙档升格摘要',
        content: '乙档升格详卡',
        region: '王都',
      });
      assert.equal(promoteB103Res.status, 200, 'T103: B 档升格 NPC 必须成功');
      const promoteB103 = (await promoteB103Res.json()) as { persistedEntity: WorldPackEntity };
      assert.deepEqual(
        promoteB103.persistedEntity.scenarioIds,
        ['scenario_b'],
        'T103: 升格默认必须隔离写入当前场景 scenarioIds=[B]',
      );
      const detailAfterPromote103 = (await (await scReq(`/api/worldpacks/${meta91.id}`, 'GET')).json()) as {
        entities: WorldPackEntity[];
      };
      const promotedNpc103 = detailAfterPromote103.entities.find((e) => e.id === promoteB103.persistedEntity.id);
      assert.deepEqual(promotedNpc103?.scenarioIds, ['scenario_b']);
      const frameA103 = buildSharedContextFrame({
        saveStore: saveStoreA91, worldPack: wp91, targetTurnId: saveA91.meta.headTurnId,
      });
      assert.equal(
        frameA103.allWpEntities.some((e) => e.id === promoteB103.persistedEntity.id),
        false,
        'T103: A 档上下文/目录中绝不得出现 B 场景专属升格 NPC',
      );

      const promoteAll103Res = await scReq(`/api/saves/${saveB91.meta.id}/promote-entity`, 'POST', {
        targetType: 'character',
        mode: 'worldpack',
        name: '全场景共享NPC',
        card: '全场景摘要',
        content: '全场景详卡',
        region: '王都',
        scenarioScope: 'all_scenarios',
      });
      assert.equal(promoteAll103Res.status, 200, 'T103: 显式 all_scenarios 升格必须成功');
      const promoteAll103 = (await promoteAll103Res.json()) as { persistedEntity: WorldPackEntity };
      assert.equal(
        (promoteAll103.persistedEntity.scenarioIds || []).length,
        0,
        'T103: 仅显式 all_scenarios 方写全场景共享（scenarioIds=[] 读回省略）',
      );
      const promoteAll103Db = new DatabaseSync(scWpPath, { readOnly: true });
      const promoteAll103Row = promoteAll103Db
        .prepare('SELECT scenario_ids_json FROM entities WHERE id = ?')
        .get(promoteAll103.persistedEntity.id) as { scenario_ids_json?: string } | undefined;
      promoteAll103Db.close();
      assert.equal(promoteAll103Row?.scenario_ids_json, '[]', 'T103: all_scenarios 必须落盘 scenario_ids_json=[]');

      const promoteMerge103Res = await scReq(`/api/saves/${saveB91.meta.id}/promote-entity`, 'POST', {
        targetType: 'character',
        mode: 'worldpack',
        name: '全场景共享NPC',
        card: '更新后的摘要',
        content: '更新后的详卡',
        onConflict: 'merge',
      });
      assert.equal(promoteMerge103Res.status, 200, 'T103: 并入既有共享词条必须成功');
      const promoteMerge103 = (await promoteMerge103Res.json()) as {
        persistedEntity: WorldPackEntity;
        scopeWarning?: string;
      };
      assert.ok(promoteMerge103.scopeWarning, 'T103: 并入共享词条时必须返回 scopeWarning 提示污染风险');
      assert.equal(
        (promoteMerge103.persistedEntity.scenarioIds || []).length,
        0,
        'T103: 合并共享词条严禁被当前默认 scenarioScope 劫持为单场景',
      );
      const mergeDb103 = new DatabaseSync(scWpPath, { readOnly: true });
      const mergeRow103 = mergeDb103
        .prepare('SELECT scenario_ids_json FROM entities WHERE id = ?')
        .get(promoteMerge103.persistedEntity.id) as { scenario_ids_json?: string } | undefined;
      mergeDb103.close();
      assert.equal(mergeRow103?.scenario_ids_json, '[]', 'T103: 合并共享词条后数据库 scenario_ids_json 必须仍为 []');

      // 跨场景同名互斥角色与动态实体独立升格及本场景 merge（不得误撞或污染 A 场景）
      assert.equal(
        (await scReq(`/api/worldpacks/${meta91.id}/entities`, 'POST', {
          id: 'ent103_dual_char_a',
          comment: '同名双态人',
          category: 'character',
          mvuNames: ['同名双态人'],
          priority: 200,
          card: '甲场景原始摘要',
          content: '甲场景原始详卡',
          scenarioIds: ['scenario_a'],
        })).status,
        201,
      );
      const promoteDualCharB = await scReq(`/api/saves/${saveB91.meta.id}/promote-entity`, 'POST', {
        targetType: 'character',
        mode: 'worldpack',
        name: '同名双态人',
        card: '乙场景独立摘要',
        content: '乙场景独立详卡',
        region: '王都',
      });
      assert.equal(promoteDualCharB.status, 200, 'T103: B 场景 default current_scenario 升格同名角色不得撞 A 场景独占词条');
      const dualCharBBody = (await promoteDualCharB.json()) as { persistedEntity: WorldPackEntity };
      assert.notEqual(dualCharBBody.persistedEntity.id, 'ent103_dual_char_a');
      assert.deepEqual(dualCharBBody.persistedEntity.scenarioIds, ['scenario_b']);

      const mergeDualCharB = await scReq(`/api/saves/${saveB91.meta.id}/promote-entity`, 'POST', {
        targetType: 'character',
        mode: 'worldpack',
        name: '同名双态人',
        card: '乙场景合并摘要',
        content: '乙场景合并详卡',
        region: '王都',
        onConflict: 'merge',
      });
      assert.equal(mergeDualCharB.status, 200, 'T103: B 场景 merge 同名角色必须精确合并 B 词条，不得误撞 A 报 DUPLICATE_CHAR_MVU_NAME');
      const mergeDualCharBBody = (await mergeDualCharB.json()) as { persistedEntity: WorldPackEntity };
      assert.equal(mergeDualCharBBody.persistedEntity.id, dualCharBBody.persistedEntity.id);
      assert.deepEqual(mergeDualCharBBody.persistedEntity.scenarioIds, ['scenario_b']);

      assert.equal(
        (await scReq(`/api/worldpacks/${meta91.id}/entities`, 'POST', {
          id: 'ent103_dual_item_a',
          comment: '同名双态物',
          category: 'item',
          priority: 200,
          card: '甲场景原始器物',
          content: '甲场景原始器物详卡',
          scenarioIds: ['scenario_a'],
        })).status,
        201,
      );
      const promoteDualItemB = await scReq(`/api/saves/${saveB91.meta.id}/promote-entity`, 'POST', {
        targetType: 'world_entity',
        kind: 'item',
        mode: 'worldpack',
        name: '同名双态物',
        card: '乙场景独立器物',
        content: '乙场景独立器物详卡',
        region: '王都',
      });
      assert.equal(promoteDualItemB.status, 200, 'T103: B 场景升格同名器物不得撞 A 场景独占器物');
      const dualItemBBody = (await promoteDualItemB.json()) as { persistedEntity: WorldPackEntity };
      assert.notEqual(dualItemBBody.persistedEntity.id, 'ent103_dual_item_a');
      assert.deepEqual(dualItemBBody.persistedEntity.scenarioIds, ['scenario_b']);
      const mergeDualItemB = await scReq(`/api/saves/${saveB91.meta.id}/promote-entity`, 'POST', {
        targetType: 'world_entity',
        kind: 'item',
        mode: 'worldpack',
        name: '同名双态物',
        card: '乙场景合并器物',
        content: '乙场景合并器物详卡',
        region: '王都',
        onConflict: 'merge',
      });
      assert.equal(mergeDualItemB.status, 200);
      assert.equal(((await mergeDualItemB.json()) as { persistedEntity: WorldPackEntity }).persistedEntity.id, dualItemBBody.persistedEntity.id);

      const verifyDual103 = (await (await scReq(`/api/worldpacks/${meta91.id}`, 'GET')).json()) as {
        entities: WorldPackEntity[];
      };
      const charA103After = verifyDual103.entities.find((e) => e.id === 'ent103_dual_char_a');
      const itemA103After = verifyDual103.entities.find((e) => e.id === 'ent103_dual_item_a');
      assert.equal(charA103After?.card, '甲场景原始摘要');
      assert.deepEqual(charA103After?.scenarioIds, ['scenario_a']);
      assert.equal(itemA103After?.card, '甲场景原始器物');
      assert.deepEqual(itemA103After?.scenarioIds, ['scenario_a']);
      console.log('✅ T103 升格默认隔离当前场景 / 显式全场景写 [] / 并入共享不劫持 / 跨场景同名独立升格与本场景 merge PASSED');

      // ---------- T104 同阶段不同历史金丝雀零泄露（Pass 0/1/2/3 + Copilot + state-events + repair） ----------
      await scReq(`/api/worldpacks/${meta91.id}/entities`, 'POST', {
        id: 'ent91_b_rule',
        comment: '乙场景常驻规则',
        category: 'rule',
        activationPolicy: 'always',
        directoryVisibility: 'hidden',
        card: '',
        content: '乙场景常驻红线_B_RULE_CANARY',
        scenarioIds: ['scenario_b'],
      });
      const existingDirectives104 = ((await (await scReq(`/api/worldpacks/${meta91.id}`, 'GET')).json()) as { meta: WorldPackMeta }).meta.storyDirectives || [];
      const dir104Res = await scReq(`/api/worldpacks/${meta91.id}/meta`, 'PATCH', {
        storyDirectives: [
          ...existingDirectives104,
          {
            id: 'dir91_b_canary',
            title: '乙场景独占指令_B_DIR_CANARY',
            kind: 'condition_rule',
            lifecycle: 'until_resolved',
            priority: 20,
            condition: { minPhase: 2 },
            resolvedCondition: { minPhase: 2 },
            instruction: '乙场景独占指令正文_B_DIR_CANARY',
            scenarioIds: ['scenario_b'],
          },
        ],
      });
      assert.equal(dir104Res.status, 200);
      const wp104Fresh = new WorldPackStore(scWpPath);
      openStores.push(wp104Fresh);

      const saveA104Res = await scReq('/api/saves', 'POST', {
        worldPackId: meta91.id, scenarioId: 'scenario_a', openingId: 'op_a91', title: 'T104 同阶段金丝雀',
      });
      assert.equal(saveA104Res.status, 200);
      const saveA104 = (await saveA104Res.json()) as { meta: SaveMeta; state: LiveWorldState };
      const saveStoreA104 = new SaveStore(path.join(scDirs.savesDir, `${saveA104.meta.id}.sqlite`));
      openStores.push(saveStoreA104);
      const advanced104: LiveWorldState = {
        ...saveA104.state,
        world: { ...saveA104.state.world, phase: 2, phaseName: '晚期' },
      };
      const turnsA104 = saveStoreA104.getLineageTurns(saveA104.meta.headTurnId);
      const frameA104 = buildSharedContextFrame({
        saveStore: saveStoreA104, worldPack: wp104Fresh, targetTurnId: saveA104.meta.headTurnId,
      });
      const compiledA104 = await runPass0Compiler({
        worldPack: wp104Fresh, meta: frameA104.wpMeta, saveStore: saveStoreA104, state: advanced104,
        lineageTurns: turnsA104, actionIntent: { text: '查找乙场景词条、乙场景关系与乙场景指令' },
        l1WindowTurnIds: new Set(), routerProviderOverride: 'local_graph_fts', queryRewriteModeOverride: 'off',
      });
      const deepReconciled104 = reconcileDeepDirectorCast({
        compiled: compiledA104,
        directorSheet: { ...makeScenarioSheet(frameA104.wpMeta.protagonistName), generatedBy: 'deep_director', presentCharacters: ['沈砚', '陆青', '白羽'] },
        worldPack: wp104Fresh,
        allEntities: frameA104.allWpEntities,
        state: advanced104,
        meta: frameA104.wpMeta,
        scenarioId: 'scenario_a',
      });
      const p2A104 = assemblePass2WriterPrompt({
        meta: frameA104.wpMeta,
        constantEntities: frameA104.constantEntities,
        demotedAlwaysEntities: frameA104.demotedAlwaysEntities,
        preset, presetEngine, state: advanced104, l2Volumes: [], windowTurns: turnsA104,
        compiled: deepReconciled104, directorSheet: makeScenarioSheet(frameA104.wpMeta.protagonistName),
        actionIntent: { text: '查找乙场景词条、乙场景关系与乙场景指令' },
      });
      const p3A104 = buildChroniclerPromptInputs({
        meta: frameA104.wpMeta, state: advanced104,
        actionIntent: { text: '查找乙场景词条、乙场景关系与乙场景指令' },
        directorSheet: makeScenarioSheet(frameA104.wpMeta.protagonistName),
        proseText: '沈砚在王都查阅旧档，未发现任何异常。',
        presentHints: [frameA104.wpMeta.protagonistName],
      });
      const copA104 = assembleCopilotPrompt({
        meta: frameA104.wpMeta,
        constantEntities: frameA104.constantEntities,
        demotedAlwaysEntities: frameA104.demotedAlwaysEntities,
        preset, state: advanced104, l2Volumes: [], windowTurns: turnsA104,
        compiled: deepReconciled104, history: [], question: '乙场景词条、乙场景关系与乙场景指令内容是什么？',
      });
      const criticRules104 = collectAdmittedCriticConstantEntities({
        entities: frameA104.allWpEntities, state: advanced104, currentRegion: '王都', meta: frameA104.wpMeta,
      });
      const pass0Text104 = `${compiledA104.liveRosterText}\n${compiledA104.liveEntitiesText}\n${compiledA104.relationsText}\n${compiledA104.storyDirectivesText}\n${compiledA104.openLoopsText}`;
      const pass1Text104 = `${deepReconciled104.relationsText}\n${deepReconciled104.liveEntitiesText}\n${deepReconciled104.storyDirectivesText}`;
      const pass2Text104 = flattenPromptText([p2A104]);
      const pass3Text104 = JSON.stringify(p3A104);
      const copText104 = flattenPromptText([copA104]);
      const criticText104 = JSON.stringify(criticRules104);
      for (const [label, text] of [
        ['Pass 0', pass0Text104],
        ['Pass 1 (Deep Cast)', pass1Text104],
        ['Pass 2', pass2Text104],
        ['Pass 3', pass3Text104],
        ['Copilot', copText104],
        ['Critic 准入', criticText104],
      ] as const) {
        assert.equal(text.includes('B_ENT_CANARY'), false, `T104: A 档推进至阶段 2 后 ${label} 不得泄露乙场景专属词条金丝雀`);
        assert.equal(text.includes('B_REL_CANARY'), false, `T104: A 档推进至阶段 2 后 ${label} 不得泄露乙场景专属关系金丝雀`);
        assert.equal(text.includes('B_DIR_CANARY'), false, `T104: A 档推进至阶段 2 后 ${label} 不得泄露乙场景独占指令金丝雀`);
        assert.equal(text.includes('B_RULE_CANARY'), false, `T104: A 档推进至阶段 2 后 ${label} 不得泄露乙场景常驻规则金丝雀`);
        assert.equal(text.includes('B_LOOP_CANARY'), false, `T104: A 档推进至阶段 2 后 ${label} 不得泄露乙场景悬念金丝雀`);
        assert.equal(text.includes('B_MOD_CANARY'), false, `T104: A 档推进至阶段 2 后 ${label} 不得泄露乙场景模块金丝雀`);
        assert.equal(text.includes('B_SIT_CANARY'), false, `T104: A 档推进至阶段 2 后 ${label} 不得泄露乙场景 situational 金丝雀`);
      }
      // 验证 POST /state-events 在 A 档推进到 phase 2 后不会自动核销并写入 B 场景独占指令事件，也不会泄露到 directiveEvaluations
      const stateEv104Res = await scReq(`/api/saves/${saveA104.meta.id}/state-events`, 'POST', {
        events: [{ type: 'CLOCK_ADVANCED', phase: 2, scriptState: '晚期' }],
      });
      assert.equal(stateEv104Res.status, 200);
      const stateEv104 = (await stateEv104Res.json()) as {
        events: Array<{ payload: Record<string, unknown> }>;
        directiveEvaluations: Array<{ id: string }>;
      };
      assert.equal(
        stateEv104.events.some((e) => e.payload.directiveId === 'dir91_b_canary'),
        false,
        'T104: /state-events 严禁将乙场景独占指令核销写入甲档 domain_events',
      );
      assert.equal(
        stateEv104.directiveEvaluations.some((d) => d.id === 'dir91_b_canary'),
        false,
        'T104: /state-events directiveEvaluations 严禁泄露乙场景独占指令',
      );
      assert.equal(pass0Text104.includes('SHARED_LATE_CANARY'), true, 'T104: 对照：同阶段共享后期词条必须正常可见');
      console.log('✅ T104 同阶段不同历史金丝雀零泄露（Pass 0/1/2/3 / Copilot / state-events / Critic）PASSED');

      // ---------- T105 极简最小能力世界包体检通过 ----------
      const bundle105 = buildWorldPackBundleFromTemplate({
        templateId: 'blank',
        id: 'wp_t105_minimal',
        title: '极简最小能力世界',
        protagonistName: '阿禾',
      });
      bundle105.meta.capabilities = {};
      const wp105Path = path.join(scDirs.worldPacksDir, `${bundle105.meta.id}.worldpack.sqlite`);
      const wp105seed = new WorldPackStore(wp105Path);
      wp105seed.writeBundle(bundle105);
      wp105seed.close();
      const lint105 = lintWorldPack(bundle105);
      assert.equal(lint105.errors.length, 0, `T105: 极简最小能力世界包必须 0 error（实际：${lint105.errors.map((e) => e.code).join(',')}）`);
      assert.equal(lint105.warnings.length, 0, `T105: 极简最小能力世界包必须 0 warn（实际：${lint105.warnings.map((w) => w.code).join(',')}）`);
      assert.equal(bundle105.scenarios.length, 1, 'T105: 极简包必须为单场景');
      assert.equal(bundle105.meta.capabilities && Object.values(bundle105.meta.capabilities).some((v) => (typeof v === 'object' ? v?.enabled : v)), false);
      const save105Res = await scReq('/api/saves', 'POST', {
        worldPackId: bundle105.meta.id,
        openingId: bundle105.openings[0].id,
      });
      assert.equal(save105Res.status, 200, 'T105: 极简最小能力世界包必须可正常建档');
      const save105 = (await save105Res.json()) as { meta: SaveMeta; state: LiveWorldState };
      assert.equal(save105.meta.scenarioId, 'scenario_default', 'T105: 未传 scenarioId 时必须默认首个场景');
      console.log('✅ T105 极简最小能力世界包 26 项体检 0 error / 0 warn 且可建档 PASSED');

      // ---------- T102 旧版多开局覆盖离线升级不丢差异 ----------
      const legacyRoot102 = path.join(scRoot, 'legacy102');
      fs.mkdirSync(legacyRoot102, { recursive: true });
      const buildLegacyV6 = (filePath: string, openings: Array<{ id: string; title: string; content: string; overrides?: unknown }>) => {
        fs.rmSync(filePath, { force: true });
        const db = new DatabaseSync(filePath);
        db.exec(`
          CREATE TABLE kv_store (key TEXT PRIMARY KEY, value_json TEXT NOT NULL);
          CREATE TABLE entities (
            id TEXT PRIMARY KEY, comment TEXT, category TEXT, entity_scope TEXT,
            min_phase INTEGER, max_phase INTEGER, mvu_names_json TEXT, aliases_json TEXT,
            keywords_json TEXT, card TEXT, content TEXT, canon_arc_hints_json TEXT,
            activation_policy TEXT, directory_visibility TEXT, short_hook TEXT, region TEXT,
            attached_locations_json TEXT, triggers_json TEXT, priority INTEGER,
            physiology_anchor TEXT, constant INTEGER DEFAULT 0
          );
          CREATE TABLE entity_relations (
            id TEXT PRIMARY KEY, from_name TEXT, to_name TEXT, relation_type TEXT,
            description TEXT, min_phase INTEGER, auto_pull INTEGER
          );
          CREATE TABLE openings (
            id TEXT PRIMARY KEY, seq INTEGER, title TEXT, description TEXT, content TEXT,
            initial_location TEXT, initial_weather TEXT, initial_state_overrides_json TEXT
          );
          PRAGMA user_version = 6;
        `);
        const legacyMeta = { ...makeGenericMeta(true), id: 'wp_legacy102', schemaVersion: 6 };
        const legacyState = makeGenericState('北境·雪原驿');
        legacyState.world.phase = 1;
        legacyState.world.phaseName = '早期';
        legacyState.protagonist.meters = { focus: 80 };
        legacyState.characters['陆青'].metrics = { trust: 40 };
        db.prepare('INSERT INTO kv_store (key, value_json) VALUES (?, ?)').run('meta', JSON.stringify(legacyMeta));
        db.prepare('INSERT INTO kv_store (key, value_json) VALUES (?, ?)').run('initial_state', JSON.stringify(legacyState));
        const insOpening = db.prepare(
          'INSERT INTO openings (id, seq, title, description, content, initial_location, initial_weather, initial_state_overrides_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        );
        openings.forEach((op, idx) => {
          insOpening.run(
            op.id, idx, op.title, '', op.content, '北境·雪原驿', null,
            op.overrides ? JSON.stringify(op.overrides) : null,
          );
        });
        db.close();
      };

      const legacyPlain102 = path.join(legacyRoot102, 'legacy_plain.worldpack.sqlite');
      buildLegacyV6(legacyPlain102, [
        { id: 'op_plain', title: '朴素开场', content: '朴素开场正文' },
      ]);
      const plainOut102 = path.join(legacyRoot102, 'legacy_plain.v7.worldpack.sqlite');
      const plainResult102 = upgradeWorldPackV6ToV7(legacyPlain102, { outputPath: plainOut102 });
      assert.equal(plainResult102.status, 'upgraded', 'T102: 无覆盖旧包必须转为单场景');
      assert.equal(plainResult102.outputPath, plainOut102);
      const plainProbe = new DatabaseSync(legacyPlain102, { readOnly: true });
      assert.equal(Number(plainProbe.prepare('PRAGMA user_version').get()?.user_version || 0), 6, 'T102: 升级不得修改原文件');
      plainProbe.close();
      const plainStore102 = new WorldPackStore(plainOut102);
      const plainScenarios102 = plainStore102.listScenarios();
      const plainOpenings102 = plainStore102.listOpenings();
      assert.equal(plainScenarios102.length, 1, 'T102: 无覆盖旧包必须生成 1 个默认场景');
      assert.equal(plainScenarios102[0].id, 'scenario_default');
      assert.equal(plainOpenings102[0].scenarioId, 'scenario_default');
      plainStore102.close();

      const legacyOverride102 = path.join(legacyRoot102, 'legacy_override.worldpack.sqlite');
      buildLegacyV6(legacyOverride102, [
        { id: 'op_base', title: '基础开场', content: '基础开场正文' },
        {
          id: 'op_late', title: '晚期开场', content: '晚期开场正文',
          overrides: {
            eraDate: '新春·初三',
            phase: 2,
            protagonist: { baseAge: 30, age: 30, rankTitle: '行者', meters: { focus: 55 } },
            characters: { 陆青: { status: '外放退场', attitude: '戒备', metrics: { trust: 90 } } },
          },
        },
      ]);
      const skipOut102 = path.join(legacyRoot102, 'legacy_override.v7.worldpack.sqlite');
      const skipResult102 = upgradeWorldPackV6ToV7(legacyOverride102, { outputPath: skipOut102 });
      assert.equal(skipResult102.status, 'skipped', 'T102: 含非空覆盖旧包默认必须跳过');
      assert.ok(skipResult102.report.some((line) => line.includes('initialStateOverrides')), 'T102: 跳过报告必须说明覆盖字段');
      assert.equal(fs.existsSync(skipOut102), false, 'T102: 默认跳过不得产出新文件');
      const splitOut102 = path.join(legacyRoot102, 'legacy_override_split.v7.worldpack.sqlite');
      const splitResult102 = upgradeWorldPackV6ToV7(legacyOverride102, {
        splitOverrides: true,
        outputPath: splitOut102,
      });
      assert.equal(splitResult102.status, 'split', 'T102: --split-overrides 必须拆分生成独立 Scenario');
      const splitProbe102 = new DatabaseSync(legacyOverride102, { readOnly: true });
      assert.equal(Number(splitProbe102.prepare('PRAGMA user_version').get()?.user_version || 0), 6, 'T102: 拆分升级不得修改原文件');
      splitProbe102.close();
      const splitStore102 = new WorldPackStore(splitOut102);
      const splitScenarios102 = splitStore102.listScenarios();
      const splitOpenings102 = splitStore102.listOpenings();
      assert.equal(splitScenarios102.length, 2, 'T102: 拆分必须保留基础与晚期 2 个独立场景');
      const lateScenario102 = splitScenarios102.find((sc) => sc.initialState.world.phase === 2);
      assert.ok(lateScenario102, 'T102: 必须保留 phase=2 的晚期场景');
      assert.equal(lateScenario102.initialState.world.eraDate, '新春·初三', 'T102: 必须保留 eraDate 覆盖差异');
      assert.equal(lateScenario102.initialState.protagonist.baseAge, 30, 'T102: 必须保留主角 baseAge 覆盖差异');
      assert.equal(lateScenario102.initialState.protagonist.meters.focus, 55, 'T102: 必须保留主角数值覆盖差异');
      assert.equal(lateScenario102.initialState.characters['陆青'].status, '外放退场', 'T102: 必须保留角色覆盖差异');
      assert.equal(lateScenario102.initialState.characters['陆青'].metrics?.trust, 90);
      const lateOpening102 = splitOpenings102.find((o) => o.id === 'op_late');
      assert.equal(lateOpening102?.scenarioId, lateScenario102.id, 'T102: 覆盖开场白必须绑定到拆分场景');
      const baseScenario102 = splitScenarios102.find((sc) => sc.initialState.world.phase === 1);
      assert.ok(baseScenario102, 'T102: 必须保留基础场景');
      assert.equal(splitOpenings102.find((o) => o.id === 'op_base')?.scenarioId, baseScenario102.id);
      splitStore102.close();
      const splitLint102 = lintWorldPack({
        meta: meta91,
        scenarios: splitScenarios102,
        entities: [],
        relations: [],
        openings: splitOpenings102,
      });
      assert.equal(splitLint102.errors.length, 0, 'T102: 拆分输出必须通过 26 项体检');
      // 子进程验证 CLI 入口（不传 --out 不得丢弃 args[0]，同路径 --out 必须拒绝覆盖）
      const tsxCli = path.join(process.cwd(), 'node_modules', 'tsx', 'dist', 'cli.mjs');
      const v7Script = path.join(process.cwd(), 'scripts', 'suites', 'upgrade-local-assets-v7.ts');
      const cliPlainSrc = path.join(legacyRoot102, 'cli_plain.worldpack.sqlite');
      buildLegacyV6(cliPlainSrc, [{ id: 'op_cli_p', title: 'CLI开场', content: '正文' }]);
      execFileSync(process.execPath, [tsxCli, v7Script, cliPlainSrc], { stdio: 'pipe' });
      assert.equal(fs.existsSync(cliPlainSrc.replace(/\.worldpack\.sqlite$/, '.v7.worldpack.sqlite')), true, 'T102: 不传 --out 的 CLI 必须正确输出 .v7 文件');
      let samePathBlocked = false;
      try {
        execFileSync(process.execPath, [tsxCli, v7Script, cliPlainSrc, '--out', cliPlainSrc], { stdio: 'pipe' });
      } catch {
        samePathBlocked = true;
      }
      assert.equal(samePathBlocked, true, 'T102: --out 与输入同路径时 CLI 必须拒绝覆盖并退出非 0');
      console.log('✅ T102 旧版多开局覆盖离线升级（含 CLI 默认输出与同路径拒覆）PASSED');
    } finally {
      scCtx.closeAll();
    }
  }
}

runTests().catch((err) => {
  console.error('❌ 不变量对抗测试失败：', err);
  process.exit(1);
});
