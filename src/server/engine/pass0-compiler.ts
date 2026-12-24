import {
  computeAgeReport,
  detectOverusedMotifs,
  extractContentBigrams,
  type AgeLineReport,
} from '../../shared/calendar.js';
import { OPEN_LOOP_TENSION_LABELS, selectActiveOpenLoops } from '../../shared/open-loops.js';
import type {
  ActionIntent,
  DirectiveEvaluationDetail,
  ExcludedEntityDiagnostic,
  FloorMemoryRecord,
  LiveWorldState,
  MemoryRerankMode,
  OpenLoopItem,
  QueryRewriteMode,
  RouterProviderKind,
  StateRelevanceDiagnostics,
  StoryDirective,
  TurnInspectEntityDetail,
  TurnInspectMemoryDetail,
  TurnRecord,
  WorldPackEntity,
  WorldPackMeta,
  WorldPackRelation,
  TextTransformRule,
} from '../../shared/types.js';
import {
  makeWorldEntityKey,
  resolveMeterDefault,
  resolveWorldCapabilities,
  STATIC_TO_WORLD_ENTITY_KIND,
} from '../../shared/world-capabilities.js';
import { mergeTextRules, sanitizeProseForPrompt } from '../../shared/text-rules.js';
import { filterWorldPackForScenario } from '../../shared/opening-state.js';
import { getEngineConfig, getGlobalTextRules } from '../config.js';
import type { SaveStore } from '../db/save-store.js';
import type { WorldPackStore } from '../db/worldpack.js';
import { embedSingle, embedTexts, getLastEmbeddingError } from '../llm/embedding.js';
import {
  buildRuleAugmentedQuery,
  extractFuzzyProseSnippets,
  rewriteMemoryQueryWithFastLlm,
  shouldTriggerAdaptiveRewrite,
} from '../llm/query-rewrite.js';
import { rerankMemories, type FullProseTurnPayload } from '../llm/retrieval.js';
import { createRouterProvider } from '../llm/router-provider.js';
import {
  evaluateActiveCustomModules,
  evaluateStoryDirectives,
} from './context/condition-evaluator.js';
import {
  evaluateAutoEntityActivation,
  evaluateCharacterPresence,
  evaluateEntityAccess,
  evaluateEntityTriggers,
  isEntityRegionCompatible,
  isEventResolved,
  isMultiRegionWorldPack,
  isSingleEntityDeceased,
  isSingleEntityInactive,
  matchesTombstone,
  normalizeRegionName,
  resolveCurrentRegion,
  resolveStickyCurrentRegion,
} from './context/entity-gate.js';
import {
  cleanEntityDisplayName,
  formatSituationalWithDecay,
  renderLiveEntitiesSection,
  selectTopActivatedEntities,
} from './context/entity-renderer.js';
import { interpolateProtagonistPlaceholders } from '../../shared/protagonist-placeholders.js';
import {
  EntityCanonicalizer,
  WorldEntityCanonicalizer,
} from './entity-canonicalizer.js';
import { buildTimeLapseCatchupText } from './context/time-lapse-catchup.js';
import { buildAliasGroups, type AliasGroupIndex } from './recall-primitives.js';
import {
  filterQueryableL2Volumes,
  runAgenticEscapeHatch,
  scoreL2VolumesForQuery,
  shouldTriggerEscapeHatch,
} from './recall-escape-hatch.js';
import { TurnTrace } from './turn-trace.js';

export {
  evaluateEntityTriggers,
  isMultiRegionWorldPack,
  resolveCurrentRegion,
  resolveStickyCurrentRegion,
};

const OPEN_LOOP_KIND_LABELS: Record<OpenLoopItem['kind'], string> = {
  promise: '承诺',
  appointment: '约定',
  clue: '伏笔线索',
  threat: '威胁危机',
  secret_code: '暗号密语',
  task: '待办事项',
};

export interface StateRelevanceTerms {
  strongTexts: string[];
  strongExactPhrases: string[];
  strongBigramSet: Set<string>;
  weakTexts: string[];
  weakBigramSet: Set<string>;
  recentArcTagsUsed: string[];
  recalledArcTagsUsed: string[];
  recalledLocationsUsed: string[];
  weakRegionTerms: string[];
}

export interface CompiledTurnContext {
  ageReport: AgeLineReport;
  overusedMotifs: string[];
  activatedEntities: WorldPackEntity[];
  activatedEntityIds: string[];
  entityDetailLevels: Record<string, 'full' | 'summary'>;
  presentCharacterHints: string[];
  activeRelations: WorldPackRelation[];
  activeOpenLoops: OpenLoopItem[];
  dueOpenLoops: OpenLoopItem[];
  querySurface: string;
  activeDirectives: StoryDirective[];
  triggeredOnceDirectiveIds: string[];
  preTurnResolvedDirectiveIds: string[];
  directiveEvaluations: DirectiveEvaluationDetail[];
  storyDirectivesText: string;
  customModulesText: string;
  activeCustomModuleIds: string[];
  recalledMemories: FloorMemoryRecord[];
  fullProseByTurnId: Map<string, FullProseTurnPayload>;
  proseSnippetsByTurnId: Map<string, string[]>;
  memoryMethod: string;
  memoryRerankMode: MemoryRerankMode;
  queryRewriteMode: QueryRewriteMode;
  routerProvider: RouterProviderKind;
  currentRegion: string;
  rewrittenQueries?: string[];
  needsLongTermRecall?: boolean;
  queryRewriteMs?: number;
  memorySearchMs?: number;
  epistemicMatrixText: string;
  timeLapseCatchupText?: string;
  mentionedContextNames?: string[];
  cseLinkedNames?: string[];
  stateRelevanceTerms?: StateRelevanceTerms;
  stateRelevanceDiagnostics?: StateRelevanceDiagnostics;
  /** Pass 0 同源别名索引（Copilot 深度取证复用，不参与对外持久化） */
  aliasGroups?: AliasGroupIndex;
  liveRosterText: string; // Layer 3：L2 单一真源分域活体目录
  liveEntitiesText: string; // Layer 4：三通道激活 + 高/中分二级展开档案
  relationsText: string;
  openLoopsText: string;
  routingScores: Record<string, number>;
  routingMode: 'jev' | 'llm_fast' | 'local_graph_fts' | 'fts_fallback';
  entityDiagnostics: TurnInspectEntityDetail[];
  excludedEntityDiagnostics?: ExcludedEntityDiagnostic[];
  memoryDiagnostics: TurnInspectMemoryDetail[];
  latencyMs: number;
}

export function buildStateRelevanceTerms(params: {
  actionText: string;
  rewrittenQueries?: string[];
  recalledMemories?: FloorMemoryRecord[];
  recentArcTags?: string[];
  currentRegion?: string;
  meta?: Pick<WorldPackMeta, 'regions'>;
}): StateRelevanceTerms {
  const weakSet = new Set<string>();
  const reg = (params.currentRegion || '').trim();
  if (reg && reg !== '通用' && reg.length >= 2) {
    weakSet.add(reg);
    const regionDef = (params.meta?.regions || []).find(
      (r) => r.name === reg || (r.aliases || []).includes(reg),
    );
    if (regionDef) {
      if (regionDef.name && regionDef.name.length >= 2) weakSet.add(regionDef.name.trim());
      for (const al of regionDef.aliases || []) {
        const clean = (al || '').trim();
        if (clean.length >= 2) weakSet.add(clean);
      }
    }
  }
  const weakTexts = [...weakSet];
  const weakBigramSet = new Set(extractContentBigrams(weakTexts.join(' '), 32));

  const recalledArcTagsUsed = Array.from(
    new Set(
      (params.recalledMemories || [])
        .map((m) => (m.arcTag || '').trim())
        .filter((t) => Boolean(t) && !weakSet.has(t)),
    ),
  );
  const recentArcTagsUsed = Array.from(
    new Set((params.recentArcTags || []).map((t) => t.trim()).filter((t) => Boolean(t) && !weakSet.has(t))),
  );

  const recalledLocSet = new Set<string>();
  for (const m of params.recalledMemories || []) {
    for (const rawLoc of m.locations || []) {
      const cleaned = (rawLoc || '').trim();
      if (!cleaned || weakSet.has(cleaned)) continue;
      // 剥离「大区·细地名」中的宏观大区前缀并再检一次
      const parts = cleaned.split(/[·/]/).map((s) => s.trim()).filter(Boolean);
      const subLoc = parts.length > 1 && weakSet.has(parts[0]) ? parts.slice(1).join('·') : cleaned;
      if (subLoc && subLoc.length >= 2 && !weakSet.has(subLoc)) {
        recalledLocSet.add(subLoc);
      }
    }
  }
  const recalledLocationsUsed = [...recalledLocSet];

  const actionSnippet = (params.actionText || '').trim().slice(0, 400);
  const querySnippets = (params.rewrittenQueries || [])
    .map((q) => (q || '').trim().slice(0, 80))
    .filter(Boolean)
    .slice(0, 5);

  const strongTexts = Array.from(
    new Set([
      ...(actionSnippet ? [actionSnippet] : []),
      ...querySnippets,
      ...recentArcTagsUsed,
      ...recalledArcTagsUsed,
      ...recalledLocationsUsed,
    ]),
  );
  const strongBigrams = extractContentBigrams(strongTexts.join(' '), 160).filter(
    (bg) => !weakBigramSet.has(bg),
  );
  const strongBigramSet = new Set(strongBigrams);

  const strongExactPhrases = Array.from(
    new Set(
      [...recentArcTagsUsed, ...recalledArcTagsUsed, ...recalledLocationsUsed].filter(
        (p) => p.length >= 3 && !weakSet.has(p),
      ),
    ),
  );

  return {
    strongTexts,
    strongExactPhrases,
    strongBigramSet,
    weakTexts,
    weakBigramSet,
    recentArcTagsUsed,
    recalledArcTagsUsed,
    recalledLocationsUsed,
    weakRegionTerms: weakTexts,
  };
}

export function matchesStrongRelevance(
  text: string,
  terms: StateRelevanceTerms | undefined,
): { matched: boolean; exactHits: number; bigramHits: number } {
  if (!text || !terms) return { matched: false, exactHits: 0, bigramHits: 0 };
  let exactHits = 0;
  for (const phrase of terms.strongExactPhrases) {
    if (text.includes(phrase)) exactHits += 1;
  }
  let bigramHits = 0;
  if (terms.strongBigramSet.size > 0) {
    const textBigrams = extractContentBigrams(text, 64);
    for (const bg of textBigrams) {
      if (terms.strongBigramSet.has(bg)) bigramHits += 1;
    }
  }
  return {
    matched: exactHits >= 1 || bigramHits >= 2,
    exactHits,
    bigramHits,
  };
}

export function scoreTextWithRelevance(
  text: string,
  terms: StateRelevanceTerms | undefined,
  hasNameHit: boolean,
): number {
  if (!text || !terms) return 0;
  const strong = matchesStrongRelevance(text, terms);
  const strongScore = strong.matched
    ? Math.max(1, Math.min(4, strong.exactHits * 2 + Math.floor(strong.bigramHits / 2)))
    : 0;
  // 弱词严禁单独产生 >0 得分（防止常驻主城高频词挤爆预算），仅在人名或强非停用词共现时微弱加权
  let weakBoost = 0;
  if (hasNameHit || strongScore > 0 || strong.bigramHits >= 1) {
    const hitsWeak = terms.weakTexts.some((w) => text.includes(w));
    if (hitsWeak) weakBoost = 0.5;
  }
  return strongScore + weakBoost;
}

// 实体门控与渲染函数已收口至 src/server/engine/context/{entity-gate,entity-renderer}.ts

export function buildEpistemicMatrix(
  state: LiveWorldState,
  presentHints: string[],
  mentionedContextNames: string[] = [],
  stateRelevanceTerms?: StateRelevanceTerms,
  diagOut?: {
    localBoostedByTerms: number;
    localProtectedTail24: number;
    publicBoostedByTerms: number;
  },
): string {
  const privateFacts = state.epistemicFacts.filter((f) => f.visibility === 'private');
  const localFacts = state.epistemicFacts.filter((f) => f.visibility === 'local');
  const publicFacts = state.epistemicFacts.filter((f) => f.visibility === 'public');

  const lines: string[] = ['【本场信息差防火墙（Epistemic Filter · 绝不可穿帮）】'];
  const formatFactDetails = (f: LiveWorldState['epistemicFacts'][number]): string =>
    `${f.visibleClue ? `｜物证:${f.visibleClue}` : ''}${f.misconceptions?.length ? `｜误解:${f.misconceptions.map((m) => `${m.holder}=${m.belief}`).join('；')}` : ''}`;
  const presentSet = new Set(presentHints);
  const focusFacts = state.epistemicFacts
    .map((fact, idx) => {
      const knowers = presentHints.filter((name) => fact.knownBy.includes(name));
      const blind = presentHints.filter((name) => !fact.knownBy.includes(name));
      const misconceptions = (fact.misconceptions || []).filter((item) => presentSet.has(item.holder));
      const split = fact.visibility !== 'public' && knowers.length > 0 && blind.length > 0;
      return { fact, idx, knowers, blind, misconceptions, split, score: misconceptions.length * 3 + (split ? 2 : 0) };
    })
    .filter((item) => item.split || item.misconceptions.length > 0)
    .sort((a, b) => b.score - a.score || b.idx - a.idx)
    .slice(0, 5);
  if (focusFacts.length > 0) {
    lines.push('0. 本场核心信息差焦点（优先围绕这些事实写反应，严禁让不知情者提前读心或说破）：');
    for (const item of focusFacts) {
      const splitText = item.split ? `知情:${item.knowers.join('、')}｜不知情:${item.blind.join('、')}` : '';
      const misconceptionText = item.misconceptions.map((m) => `${m.holder}误以为“${m.belief}”`).join('；');
      lines.push(`   - ${item.fact.summary}${splitText ? `（${splitText}）` : ''}${misconceptionText ? `｜${misconceptionText}` : ''}`);
    }
  }
  if (privateFacts.length > 0) {
    lines.push(
      `1. 绝对私密（仅主角${state.protagonist.name}本人知晓，任何外部在场角色 100% 不可知情、听见或察觉）：`,
    );
    for (const f of privateFacts) {
      lines.push(`   - ${f.summary}${formatFactDetails(f)}`);
    }
  }
  const relevanceNames = Array.from(
    new Set([...presentHints, ...mentionedContextNames].filter((n) => n && n !== state.protagonist.name)),
  );
  if (localFacts.length > 0) {
    lines.push(
      '2. 局部知情秘密（按在场/提及相关性全量放行注入，严格按知情名单隔离，不在名单内的在场角色一律蒙在鼓里）：',
    );
    const scoredLocal = localFacts.map((f, idx) => {
      let nameRel = 0;
      for (const n of relevanceNames) {
        if (f.knownBy.includes(n)) nameRel += 3;
        if (f.summary.includes(n)) nameRel += 2;
      }
      const termRel = scoreTextWithRelevance(f.summary, stateRelevanceTerms, nameRel > 0);
      return { fact: f, nameRel, termRel, rel: nameRel + termRel, idx };
    });
    const topRelevant = scoredLocal
      .filter((x) => x.rel > 0)
      .sort((a, b) => b.rel - a.rel || b.idx - a.idx)
      .slice(0, 100);
    const topRelevantIdSet = new Set(topRelevant.map((x) => x.fact.factId));
    // 尾 24 保护：从 !topRelevantIdSet 剩余集合取最近 24 条，杜绝刚产生但未入 top100 的新秘密隐身
    const general = scoredLocal.filter((x) => !topRelevantIdSet.has(x.fact.factId)).slice(-24);
    const ordered = [...topRelevant, ...general].sort((a, b) => a.idx - b.idx);

    if (diagOut) {
      diagOut.localProtectedTail24 = general.length;
      diagOut.localBoostedByTerms = topRelevant.filter(
        (x) => x.nameRel === 0 && x.termRel > 0 && x.idx < localFacts.length - 24,
      ).length;
    }

    for (const { fact: f } of ordered) {
      const presentKnowers = presentHints.filter((p) => f.knownBy.includes(p));
      const presentBlind = presentHints.filter((p) => !f.knownBy.includes(p) && p !== state.protagonist.name);
      const hint =
        presentHints.length > 0
          ? `（在场知情：${presentKnowers.join('、') || '无'}｜在场不知情：${presentBlind.join('、') || '无'}）`
          : '';
      lines.push(`   - ${f.summary}｜全知情名单：[${f.knownBy.join('、')}]${hint}${formatFactDetails(f)}`);
    }
  }
  if (publicFacts.length > 0) {
    lines.push('3. 公开既定事实：');
    let selectedPublic = publicFacts;
    if (publicFacts.length > 80) {
      const scoredPub = publicFacts.map((f, idx) => {
        let nameRel = 0;
        for (const n of relevanceNames) {
          if (f.knownBy.includes(n)) nameRel += 2;
          if (f.summary.includes(n)) nameRel += 2;
        }
        const termRel = scoreTextWithRelevance(f.summary, stateRelevanceTerms, nameRel > 0);
        return { fact: f, nameRel, termRel, rel: nameRel + termRel, idx };
      });
      const topPub = scoredPub
        .filter((x) => x.rel > 0)
        .sort((a, b) => b.rel - a.rel || b.idx - a.idx)
        .slice(0, 40);
      const topPubIdSet = new Set(topPub.map((x) => x.fact.factId));
      const tailRemain = Math.max(0, 80 - topPub.length);
      const tailPub = scoredPub
        .filter((x) => !topPubIdSet.has(x.fact.factId))
        .slice(-tailRemain);
      const mergedPub = [...topPub, ...tailPub].sort((a, b) => a.idx - b.idx);
      selectedPublic = mergedPub.map((x) => x.fact);
      if (diagOut) {
        diagOut.publicBoostedByTerms = topPub.filter(
          (x) => x.nameRel === 0 && x.termRel > 0 && x.idx < publicFacts.length - 80,
        ).length;
      }
    }
    for (const f of selectedPublic) {
      lines.push(`   - ${f.summary}${formatFactDetails(f)}`);
    }
  }
  return lines.join('\n');
}

export function buildOpenLoopsText(openLoops: OpenLoopItem[], currentElapsedDays = 0): string {
  const { active } = selectActiveOpenLoops(openLoops, currentElapsedDays, 80);
  if (active.length === 0) return '';
  const lines = ['【未决事项与承诺追踪（Open Loops · 未闭环全量保活）】'];
  for (const l of active) {
    const kindLabel = OPEN_LOOP_KIND_LABELS[l.kind] || l.kind;
    const actors = [l.owner, l.counterparty].filter(Boolean).join(' ↔ ');
    const isDue = l.triggerAfterDay !== undefined && currentElapsedDays >= l.triggerAfterDay;
    const dayTag =
      l.triggerAfterDay !== undefined
        ? isDue
          ? `｜【已到触发时限：第${l.triggerAfterDay}日】`
          : `｜预计触发：第${l.triggerAfterDay}日`
        : '';
    const due = l.dueHint ? `｜时限:${l.dueHint}` : '';
    const quote = l.exactQuote ? `（原话：“${l.exactQuote}”）` : '';
    const tension = l.tensionStage ? `[${OPEN_LOOP_TENSION_LABELS[l.tensionStage]}]` : '';
    lines.push(
      `- [${kindLabel}${l.status === 'progressed' ? '·推进中' : ''}${tension}] ${l.title}${actors ? `（${actors}）` : ''}${dayTag}${due}：${l.detail}${quote}`,
    );
  }
  return lines.join('\n');
}

/**
 * Layer 3 · P2.1 单一真源「分域实时活体目录（Live Scoped Directory）」生成器：
 * 取代旧的静态索引与散落的花名册，注于 L2 热区顶（0 损耗 L0/L1 缓存）：
 * 1. 实时时空 / 年龄标尺 / 主角指标（去古风硬编码，rankTitle/health 有则显、无则隐）；
 * 2. 永久墓碑与已故名录单列封锁（已故者彻底移出活体目录，根治诈尸）；
 * 3. 当前大区活体实体单行名录（融合 WorldPack shortHook + LiveWorldState 实时身份/状态 + 野生晋升 NPC，
 *    自动按 region 过滤并隐藏 hidden 秘密、未登场人物与未解锁事件，根治跨图串台与旧官职漂移）；
 * 4. 三原子世界账本（buckets + lists + historyDeviations）。
 */
export function buildLiveScopedDirectory(params: {
  state: LiveWorldState;
  meta: WorldPackMeta;
  ageReport: AgeLineReport;
  allEntities: WorldPackEntity[];
  currentRegion: string;
  /** 外置大脑考据天眼：放开 phase / triggers / hidden 门控（仅本回合只读上下文） */
  unlockHiddenLore?: boolean;
  charCanonicalizer?: EntityCanonicalizer;
  worldEntityCanonicalizer?: WorldEntityCanonicalizer;
}): string {
  const { state, meta, ageReport, allEntities, currentRegion } = params;
  const unlockHiddenLore = Boolean(params.unlockHiddenLore);
  const caps = resolveWorldCapabilities(meta);
  const normCurrRegion = normalizeRegionName(currentRegion, meta);
  const charCanonicalizer = params.charCanonicalizer ?? new EntityCanonicalizer({ entities: allEntities, state });
  const worldEntityCanonicalizer =
    params.worldEntityCanonicalizer ?? new WorldEntityCanonicalizer({ entities: allEntities, state });

  const timeSeg = caps.calendarAging
    ? `${state.world.eraDate}（距开局已历 ${ageReport.elapsedYears} 年 / ${state.world.elapsedDays} 天）`
    : state.world.eraDate;
  const phaseSeg = caps.storyPhases && state.world.phaseName ? `｜${state.world.phaseName}` : '';
  const scriptSeg = caps.referenceTimeline && state.world.scriptState ? `｜局势：${state.world.scriptState}` : '';
  const regionSeg = caps.regions && currentRegion ? `（当前大区：${currentRegion}）` : '';

  const lines: string[] = [
    '【最高事实裁决与实时世界账本】以下全部由引擎确定性计算，任何静态设定与此处冲突者无条件以此为准。',
    `当前时空：${timeSeg}${phaseSeg}${scriptSeg}｜地点：${state.world.location}${regionSeg}｜天气：${state.world.weather}`,
  ];
  if (caps.calendarAging) {
    lines.push(`年龄标尺：${ageReport.benchmarksText}`);
    if (ageReport.generationPrompt) lines.push(ageReport.generationPrompt);
  }

  const meterSegments = caps.protagonistMetrics
    ? meta.meters
        .filter((m) => m.showInPrompt !== false)
        .map((m) => {
          const val = state.protagonist.meters[m.key] ?? resolveMeterDefault(m);
          return `${m.label}：${val}${m.unit || ''}`;
        })
    : [];
  const protagonistParts: string[] = [
    caps.calendarAging
      ? `主角${state.protagonist.name}：实龄 ${ageReport.protagonistAge} 岁${ageReport.protagonistAppearanceNote}`
      : `主角${state.protagonist.name}`,
  ];
  if (state.protagonist.health) protagonistParts.push(`状态：${state.protagonist.health}`);
  if (state.protagonist.rankTitle) protagonistParts.push(`身份：${state.protagonist.rankTitle}`);
  if (meterSegments.length > 0) protagonistParts.push(meterSegments.join('｜'));
  if (state.protagonist.currentFocus) protagonistParts.push(`当前焦点：${state.protagonist.currentFocus}`);
  lines.push(protagonistParts.join('｜'));

  // 永久墓碑收集（含 tombstones、已故人物、以及已摧毁 worldEntities）
  const tombstoneLines: string[] = [...state.tombstones];
  for (const [name, c] of Object.entries(state.characters)) {
    if (c.status === '已故' && !tombstoneLines.some((t) => matchesTombstone(t, name))) {
      tombstoneLines.push(`${name}（${c.delta || '已故'}）`);
    }
  }
  const worldEntitiesMap = state.worldEntities || {};
  for (const we of Object.values(worldEntitiesMap)) {
    if (we.status === 'destroyed' && !tombstoneLines.some((t) => matchesTombstone(t, we.name))) {
      tombstoneLines.push(`[已摧毁·${we.kind}] ${we.name}${we.summary ? `（${we.summary}）` : ''}`);
    }
  }

  const formatCharMetricsInline = (ch: LiveWorldState['characters'][string]): string => {
    if (!caps.characterMetrics || !meta.characterMetrics?.length || !ch.metrics) return '';
    const mParts = meta.characterMetrics
      .filter((m) => m.showInPrompt !== false)
      .map((m) => `${m.label}:${ch.metrics?.[m.key] ?? resolveMeterDefault(m)}${m.unit || ''}`);
    return mParts.length > 0 ? `数值:${mParts.join('/')}` : '';
  };

  // ==================== Layer 3 核心：分域实时活体目录（经唯一准入裁判 evaluateEntityAccess 过滤） ====================
  const entityByPrimaryName = new Map<string, WorldPackEntity>();
  for (const e of allEntities) {
    if (e.category !== 'character') continue;
    for (const mn of e.mvuNames) {
      if (!entityByPrimaryName.has(mn)) entityByPrimaryName.set(mn, e);
    }
  }

  const livingCharLines: string[] = [];
  const listedCharNames = new Set<string>([state.protagonist.name]);
  const placeAndInstLines: string[] = [];
  const itemLines: string[] = [];
  const ruleLines: string[] = [];
  const activeEventLines: string[] = [];
  const coveredWorldKeys = new Set<string>();

  const findLiveWorldEntityForStatic = (e: WorldPackEntity) => {
    const kind = STATIC_TO_WORLD_ENTITY_KIND[e.category];
    if (!kind) return undefined;
    const displayName = cleanEntityDisplayName(e);
    const key = makeWorldEntityKey(kind, displayName);
    const direct = worldEntitiesMap[key];
    if (direct) return { key, we: direct };
    const candidates = new Set([displayName, ...e.mvuNames, ...e.aliases].filter(Boolean));
    for (const [k, we] of Object.entries(worldEntitiesMap)) {
      if (we.kind === kind && candidates.has(we.name)) return { key: k, we };
    }
    return undefined;
  };

  const formatLiveWorldLine = (
    name: string,
    summaryText: string,
    we?: NonNullable<LiveWorldState['worldEntities']>[string],
  ): string => {
    const tags: string[] = [];
    if (we?.owner) tags.push(`归属:${we.owner}`);
    if (we?.count !== undefined) tags.push(`×${we.count}`);
    if (caps.regions && we?.region) tags.push(`域:${we.region}`);
    if (we?.kind === 'faction' && caps.factionMetrics && meta.factionMetrics?.length) {
      const fParts = meta.factionMetrics
        .filter((m) => m.showInPrompt !== false)
        .map((m) => `${m.label}:${we.metrics?.[m.key] ?? resolveMeterDefault(m)}${m.unit || ''}`);
      if (fParts.length > 0) tags.push(fParts.join('/'));
    }
    const tagStr = tags.length > 0 ? `（${tags.join('｜')}）` : '';
    return `- ${name}${tagStr}：${summaryText}`;
  };

  // 1. 按 WorldPack 实体经唯一准入裁判过滤并融合 LiveWorldState 实时覆盖
  for (const e of allEntities) {
    if (e.category === 'culture') continue;
    if (e.category === 'rule' && !caps.worldEntityKinds.has('rule')) continue;
    const primaryName = e.mvuNames[0] || cleanEntityDisplayName(e);
    const access = evaluateEntityAccess(e, state, currentRegion, {
      purpose: 'directory',
      meta,
      allEntities,
      unlockHiddenLore,
      characterName: e.category === 'character' ? primaryName : undefined,
      charCanonicalizer,
      worldEntityCanonicalizer,
    });
    if (!access.allowed) {
      if (e.category === 'character' && access.reason === 'character_inactive') {
        listedCharNames.add(primaryName);
      }
      continue;
    }

    const liveChar = e.category === 'character' ? state.characters[primaryName] : undefined;

    if (e.category === 'character') {
      if (listedCharNames.has(primaryName)) continue;
      listedCharNames.add(primaryName);
      if (liveChar) {
        const extra = [
          liveChar.location ? `所在:${liveChar.location}` : '',
          caps.calendarAging && liveChar.title ? `名分:${liveChar.title}` : '',
          caps.calendarAging && liveChar.children && liveChar.children !== '未育'
            ? `子嗣:${liveChar.children}`
            : '',
          formatCharMetricsInline(liveChar),
        ]
          .filter(Boolean)
          .join('｜');
        const sitText = formatSituationalWithDecay(liveChar.cse, state.world.elapsedDays, 'directory');
        const sit = sitText ? `｜当下:${sitText}` : '';
        livingCharLines.push(
          `- ${primaryName}${liveChar.tier === 'promoted' ? '[晋升]' : ''}｜${liveChar.role}${extra ? `｜${extra}` : ''}${sit}`,
        );
      } else {
        const anchor = e.physiologyAnchor ? `（${e.physiologyAnchor.split('，')[0]}）` : '';
        livingCharLines.push(`- ${primaryName}${anchor}｜${e.shortHook || e.card.slice(0, 26)}`);
      }
    } else if (
      e.category === 'institution' ||
      e.category === 'scene_geo' ||
      e.category === 'item' ||
      e.category === 'rule'
    ) {
      const matched = findLiveWorldEntityForStatic(e);
      if (e.activationPolicy === 'always' && !matched) continue;
      if (matched) {
        coveredWorldKeys.add(matched.key);
        if (matched.we.status !== 'active') continue;
      }
      const line = formatLiveWorldLine(
        cleanEntityDisplayName(e),
        matched?.we?.summary || e.shortHook || e.card.slice(0, 32),
        matched?.we,
      );
      if (e.category === 'item') itemLines.push(line);
      else if (e.category === 'rule') ruleLines.push(line);
      else placeAndInstLines.push(line);
    } else if (e.category === 'event') {
      if (e.activationPolicy === 'always' && !findLiveWorldEntityForStatic(e)) continue;
      activeEventLines.push(`- ${cleanEntityDisplayName(e)}：${e.shortHook || e.card.slice(0, 28)}`);
    }
  }

  // 2. 补齐 LiveWorldState 中动态/涌现的 worldEntities（未与静态实体重叠者）
  for (const [key, we] of Object.entries(worldEntitiesMap)) {
    if (coveredWorldKeys.has(key) || we.status !== 'active') continue;
    if (!caps.worldEntityKinds.has(we.kind)) continue;
    if (caps.regions && normCurrRegion && we.region && we.region !== '通用') {
      const sameReg = normalizeRegionName(we.region, meta) === normCurrRegion;
      const isProtagonistItem = we.kind === 'item' && we.owner === state.protagonist.name;
      if (!sameReg && !isProtagonistItem) continue;
    }
    const line = formatLiveWorldLine(we.name, we.summary, we);
    if (we.kind === 'item') itemLines.push(line);
    else if (we.kind === 'rule') ruleLines.push(line);
    else placeAndInstLines.push(line);
  }

  // 3. 补齐 LiveWorldState 中在域/野生晋升/无独立 WorldPack 条目的活跃人物（确保核心同伴与野生 NPC 零漏网）
  for (const [name, c] of Object.entries(state.characters)) {
    if (listedCharNames.has(name)) continue;
    if (c.status !== '活跃') continue;
    if (
      !evaluateCharacterPresence(name, state, currentRegion, {
        meta,
        allEntities,
        charEntityByName: entityByPrimaryName,
        unlockHiddenLore,
        charCanonicalizer,
        worldEntityCanonicalizer,
      }).allowed
    ) {
      continue;
    }
    listedCharNames.add(name);
    const tag =
      c.tier === 'promoted' ? '[野生晋升]' : c.tier === 'minor' ? '[已建档龙套]' : '';
    const extra = [
      c.location ? `所在:${c.location}` : '',
      caps.calendarAging && c.title ? `名分:${c.title}` : '',
      caps.calendarAging && c.children && c.children !== '未育' ? `子嗣:${c.children}` : '',
      formatCharMetricsInline(c),
    ]
      .filter(Boolean)
      .join('｜');
    const sitText = formatSituationalWithDecay(c.cse, state.world.elapsedDays, 'directory');
    const sit = sitText
      ? `｜当下:${sitText}`
      : c.delta && c.delta !== '暂无偏离'
        ? `｜${c.delta}`
        : '';
    livingCharLines.push(`- ${name}${tag}｜${c.role}${extra ? `｜${extra}` : ''}${sit}`);
  }

  if (tombstoneLines.length > 0) {
    lines.push('\n【永久墓碑与覆灭/已摧毁名录（已彻底移出活体名录，严禁复活人物、复现已灭势力或再使用已毁物件）】');
    for (const t of tombstoneLines) lines.push(`- [永久退场] ${t}`);
  }

  lines.push(
    `\n【当前${caps.regions && currentRegion ? `「${currentRegion}」` : '舞台'}分域实时活体目录（单一真源 · 实时同步；已故/远域/未解锁已过滤，请优先复用名录中真实人物与地点，严禁凭空编造冲突身份或跨图瞬移）】`,
  );
  if (livingCharLines.length > 0) {
    lines.push(`▸ 在域活跃人物（${livingCharLines.length}）：\n${livingCharLines.slice(0, 80).join('\n')}`);
  }
  if (placeAndInstLines.length > 0) {
    lines.push(`▸ 在域据点与势力/机构（${placeAndInstLines.length}）：\n${placeAndInstLines.slice(0, 40).join('\n')}`);
  }
  if (itemLines.length > 0) {
    lines.push(`▸ 主角随身与关键物件/道具（${itemLines.length}）：\n${itemLines.slice(0, 30).join('\n')}`);
  }
  if (ruleLines.length > 0) {
    lines.push(`▸ 生效法则/契约/世界规则（${ruleLines.length}）：\n${ruleLines.slice(0, 24).join('\n')}`);
  }
  if (activeEventLines.length > 0) {
    lines.push(`▸ 在域未结线索（${activeEventLines.length}）：\n${activeEventLines.slice(0, 24).join('\n')}`);
  }

  // ==================== 世界通用键值账本（buckets）与（仅改编）historyDeviations ====================
  const declaredBucketKeys = new Set<string>();
  for (const bucketDef of meta.buckets) {
    declaredBucketKeys.add(bucketDef.key);
    const entries = Object.entries(state.buckets[bucketDef.key] || {});
    if (entries.length === 0) continue;
    lines.push(`\n【${bucketDef.label}】`);
    for (const [k, v] of entries) {
      lines.push(`- ${k}：${v}`);
    }
  }
  for (const [bucketKey, bucketObj] of Object.entries(state.buckets || {})) {
    if (declaredBucketKeys.has(bucketKey)) continue;
    const entries = Object.entries(bucketObj || {});
    if (entries.length === 0) continue;
    lines.push(`\n【${bucketKey}】`);
    for (const [k, v] of entries) {
      lines.push(`- ${k}：${v}`);
    }
  }

  if (caps.referenceTimeline && state.historyDeviations.length > 0) {
    lines.push('\n【重大历史偏离备忘】');
    for (const h of state.historyDeviations) lines.push(`- ${h}`);
  }

  return lines.join('\n');
}

/**
 * Pass 0：上下文编译器 v0.4 Phase 2
 * - Layer 3：L2 单一真源分域活体目录
 * - Layer 4：三通道激活（always L0 / auto 0ms 驻地+触发器+OpenLoops+记忆反哺+1-hop autoPull / semantic 可插拔 RouterProvider 高中分二级展开）
 * - Layer 5：全量活跃 Open Loops + 相关性 Epistemic Matrix + 精排 FloorMemory(arcTag串联 + 0ms段落级钻取)
 */
export async function runPass0Compiler(params: {
  worldPack: WorldPackStore;
  meta: WorldPackMeta;
  saveStore: SaveStore;
  state: LiveWorldState;
  lineageTurns: TurnRecord[];
  actionIntent: ActionIntent;
  l1WindowTurnIds: Set<string>;
  memoryRerankModeOverride?: MemoryRerankMode;
  queryRewriteModeOverride?: QueryRewriteMode;
  routerProviderOverride?: RouterProviderKind;
  /** turn = 主线写作（默认）；copilot = 外置大脑戏外考据（单向只读，取消降权/惯性/闸门） */
  mode?: 'turn' | 'copilot';
  /** copilot 天眼：放开 phase / triggers / hidden 门控并允许读取 canonArcHints */
  unlockHiddenLore?: boolean;
  /** copilot 深度考据（Pass 0）：默认 true 强制完整召回链路；false 时允许沿用检索闸门跳过 */
  deepPass0?: boolean;
  /** 生效文本净化规则 */
  textRules?: TextTransformRule[];
  /** 来自写作预设 NarrativeSpec 的高频动作防复读词表 */
  actionRepeatBlacklist?: string[];
  /** 可选外部中止信号 */
  signal?: AbortSignal;
  /** 当前存档所属开局场景 ID（省略时读取 save_meta.scenario_id） */
  scenarioId?: string;
  /** 步骤追踪器（实时进度 / 日志 / 透视镜流程页）；脚本调用可省略 */
  trace?: TurnTrace;
}): Promise<CompiledTurnContext> {
  const startedAt = Date.now();
  const trace = params.trace ?? TurnTrace.silent();
  const { worldPack, saveStore, state, lineageTurns, actionIntent, l1WindowTurnIds } = params;
  const scenarioId = params.scenarioId ?? saveStore.getMeta().scenarioId;
  const allEntities = worldPack.listEntitiesForScenario(scenarioId);
  const meta = filterWorldPackForScenario({ meta: params.meta, entities: allEntities }, scenarioId).meta;
  const copilotMode = params.mode === 'copilot';
  const unlockHiddenLore = copilotMode && Boolean(params.unlockHiddenLore);
  const copilotForceFullRecall = copilotMode && params.deepPass0 !== false;
  const effectiveRules = params.textRules ?? mergeTextRules(getGlobalTextRules(), undefined, meta.textRules);
  const sanitizeForPrompt = (text: string) => sanitizeProseForPrompt(text, effectiveRules);
  const retrievalCfg = getEngineConfig().retrieval;
  const memoryRerankMode = params.memoryRerankModeOverride ?? retrievalCfg.memoryRerankMode;
  const queryRewriteMode = params.queryRewriteModeOverride ?? retrievalCfg.queryRewriteMode;
  const routerProviderKind = params.routerProviderOverride ?? retrievalCfg.routerProvider;

  const ageReport = computeAgeReport(state, meta.calendarConfig);
  const recentTurns = lineageTurns.slice(-4);
  const recentProses = recentTurns.map((t) => sanitizeForPrompt(t.proseText));
  const overusedMotifs = detectOverusedMotifs(recentProses, params.actionRepeatBlacklist);

  const {
    active: activeOpenLoops,
    due: dueOpenLoops,
    rescuedDueCount,
  } = selectActiveOpenLoops(state.openLoops, state.world.elapsedDays, 80);

  const caps = resolveWorldCapabilities(meta);
  const protagonistName = state.protagonist.name.trim() || meta.protagonistName;
  const phase = state.world.phase;
  const prevTurnRecord = lineageTurns[lineageTurns.length - 1];
  const headTurnId = prevTurnRecord?.id || '';
  const locationHistory = headTurnId ? saveStore.getLineageLocationHistory(headTurnId) : [];
  let initLocation = '';
  let initRegion = '';
  let initialState: LiveWorldState | null = null;
  try {
    initialState = saveStore.getInitialState();
    initLocation = initialState?.world?.location || '';
    initRegion = initialState?.world?.region || '';
  } catch {
    initLocation = '';
    initRegion = '';
  }
  const regionResolved = resolveStickyCurrentRegion({
    currentLocation: state.world.location,
    currentWorldRegion: state.world.region,
    worldEntities: state.worldEntities,
    meta,
    allEntities,
    locationHistory,
    initialLocation: initLocation,
    initialRegion: initRegion,
  });
  const currentRegion = regionResolved.region;
  if (caps.regions && regionResolved.stickyFallback) {
    trace.addNotice({
      level: 'warn',
      stage: 'Pass 0 · 大区投影',
      title: `当前地点「${state.world.location}」未登记大区，已粘性沿用上一已知大区「${currentRegion}」`,
    });
  }

  const charCanonicalizer = new EntityCanonicalizer({ entities: allEntities, state });
  const worldEntityCanonicalizer = new WorldEntityCanonicalizer({ entities: allEntities, state });
  const evaluatedDirectives = evaluateStoryDirectives({
    meta,
    state,
    currentRegion,
    allEntities,
    charCanonicalizer,
    worldEntityCanonicalizer,
    copilotMode,
    unlockHiddenLore,
  });
  const evaluatedModules = evaluateActiveCustomModules({
    meta,
    state,
    currentRegion,
    allEntities,
    charCanonicalizer,
    worldEntityCanonicalizer,
  });

  const recentContextText = recentTurns
    .slice(-2)
    .map((t) => {
      const cleanProse = sanitizeForPrompt(t.proseText);
      const trimmedProse =
        cleanProse.length > 680 ? `${cleanProse.slice(0, 240)}\n…\n${cleanProse.slice(-420)}` : cleanProse;
      return `${t.userInput ? `玩家：${t.userInput}\n` : ''}剧情：${trimmedProse}`;
    })
    .join('\n\n');

  const querySurface = copilotMode
    ? `当前时空：${state.world.eraDate}｜地点：${state.world.location}${currentRegion ? `（${currentRegion}）` : ''}\n玩家戏外提问（检索最高重心）：${actionIntent.text}`
    : `当前时空：${state.world.eraDate}｜地点：${state.world.location}${currentRegion ? `（${currentRegion}）` : ''}\n${recentContextText}\n\n玩家本轮行动：${actionIntent.text}${
        actionIntent.explicitSkill?.targetName ? `（指定目标：${actionIntent.explicitSkill.targetName}）` : ''
      }`;

  // 全部本阶段非 always 实体，并经唯一准入裁判 evaluateEntityAccess(..., purpose='semantic_pool') 过滤
  const rawPhaseNonConstant = allEntities.filter(
    (e) => !(e.activationPolicy === 'always'),
  );
  const eligible: WorldPackEntity[] = [];

  for (const e of rawPhaseNonConstant) {
    const access = evaluateEntityAccess(e, state, currentRegion, {
      purpose: 'semantic_pool',
      meta,
      allEntities,
      unlockHiddenLore,
      charCanonicalizer,
      worldEntityCanonicalizer,
    });
    if (!access.allowed) continue;
    eligible.push(e);
  }
  const aliasSourceEntities = [...eligible];
  for (const entity of allEntities) {
    if (!(entity.activationPolicy === 'always')) continue;
    const access = evaluateEntityAccess(entity, state, currentRegion, {
      purpose: 'constant',
      meta,
      allEntities,
      unlockHiddenLore,
      charCanonicalizer,
      worldEntityCanonicalizer,
    });
    if (access.allowed && !aliasSourceEntities.includes(entity)) aliasSourceEntities.push(entity);
  }
  const aliasGroups = buildAliasGroups(aliasSourceEntities, state);

  const prevTurnId = prevTurnRecord?.id;
  // 外置大脑不沿用主笔上一回的实体路由惯性，避免旧正文尾压过戏外提问
  const prevScores = copilotMode || !prevTurnId ? {} : saveStore.getRoutingScores(prevTurnId);
  const sceneMap = caps.storyPhases ? meta.sceneChoicesByPhase[String(phase)] || {} : {};

  // 仅向语义路由器提交 semantic 实体（auto/always 不浪费路由题数）
  const semanticCandidates = eligible.filter((e) => (e.activationPolicy ?? 'semantic') !== 'auto');

  const quickFocusEntities = [
    ...Object.keys(state.characters).filter((name) => querySurface.includes(name)),
    ...Object.values(state.worldEntities || {})
      .filter((we) => we.status === 'active' && we.name && we.name.length >= 2 && querySurface.includes(we.name))
      .map((we) => we.name),
  ];
  if (actionIntent.explicitSkill?.targetName) {
    quickFocusEntities.push(actionIntent.explicitSkill.targetName);
  }
  const recentPlayedIds = lineageTurns.filter((t) => t.turnIndex > 0).slice(-2).map((t) => t.id);
  const recentFloorMemories =
    recentPlayedIds.length > 0
      ? saveStore.getFloorMemoriesByTurnIds(recentPlayedIds)
      : [];
  const prevFloorMemory =
    prevTurnRecord && prevTurnRecord.turnIndex > 0
      ? recentFloorMemories.find((m) => m.turnId === prevTurnRecord.id) || null
      : null;
  // copilotMode 隔离：外置大脑提问不注入主线近两回 arcTag，防止主线当前事件弧污染跨百回考据
  const recentArcTags = copilotMode
    ? []
    : Array.from(
        new Set(
          recentFloorMemories
            .map((m) => (m.arcTag || '').trim())
            .filter(Boolean),
        ),
      );
  const prevPresentEntities =
    prevFloorMemory &&
    prevFloorMemory.source !== 'fallback_degraded' &&
    prevFloorMemory.presentEntities.length > 0
      ? prevFloorMemory.presentEntities
      : prevTurnRecord?.directorSheet?.presentCharacters || [];

  // C4 性能优化：大池千轮存档先走轻量 COUNT(*)，仅小池直审模式才水合完整 FloorMemory 列表
  const eligibleMemoryCount = headTurnId
    ? saveStore.countEligibleLineageFloorMemories(headTurnId, l1WindowTurnIds)
    : 0;
  const hasHistoricalMemoryPool = eligibleMemoryCount > 0;
  const isSmallPoolDirectEligible =
    (memoryRerankMode === 'tiered_auto' || memoryRerankMode === 'direct_jev_small_pool') &&
    eligibleMemoryCount <= retrievalCfg.smallPoolDirectJevLimit;

  const memoryPipeline = (async () => {
    const memStartedAt = Date.now();
    if (!hasHistoricalMemoryPool) {
      trace.skipped('p0.recall', 'pass0', '历史记忆召回', '尚无可检索的历史记忆（前期回合仍在滑窗内，随上下文直接送达）');
      return {
        selected: [] as FloorMemoryRecord[],
        fullProseByTurnId: new Map<string, FullProseTurnPayload>(),
        proseSnippetsByTurnId: new Map<string, string[]>(),
        method: 'none_needed',
        diagnostics: [] as TurnInspectMemoryDetail[],
        rewrittenQueries: undefined as string[] | undefined,
        needsLongTermRecall: undefined as boolean | undefined,
        queryRewriteMs: 0,
        memorySearchMs: 0,
      };
    }

    const eligibleMemoriesAll = isSmallPoolDirectEligible
      ? saveStore.getEligibleLineageFloorMemories(headTurnId, l1WindowTurnIds)
      : [];

    let searchQuerySurface = querySurface;
    let ftsPrioritySurface = [
      actionIntent.text.trim(),
      actionIntent.explicitSkill?.targetName || '',
      ...quickFocusEntities,
    ]
      .filter(Boolean)
      .join(' ');
    let embedQueryText = actionIntent.text;
    let focusEntities = [...quickFocusEntities];
    let rewrittenQueries: string[] | undefined;
    let needsLongTermRecall: boolean | undefined;
    let softGateSkipRerank = false;
    let queryRewriteMs = 0;
    let rwErrorMessage: string | undefined;

    const shouldInvokeLlmRewrite =
      queryRewriteMode === 'fast_llm' ||
      (queryRewriteMode === 'adaptive' &&
        shouldTriggerAdaptiveRewrite(
          actionIntent.text,
          eligibleMemoryCount,
          retrievalCfg.smallPoolDirectJevLimit,
        ));

    const describeSelected = (diags: TurnInspectMemoryDetail[]): string[] =>
      diags
        .filter((d) => d.selected)
        .sort((a, b) => (b.jevScore ?? 0) - (a.jevScore ?? 0))
        .map(
          (d) =>
            `T${d.turnIndex} · ${d.summary.slice(0, 70)}${d.jevScore !== undefined ? ` · Jev ${d.jevScore.toFixed(2)}` : ''}`,
        );
    const rewriteLines = (): string[] => [
      `玩家原话：${actionIntent.text.trim()}`,
      ...(rewrittenQueries || []).map((q, i) => `改写 ${i + 1}：${q}`),
      ...(focusEntities.length > 0 ? [`焦点人物：${focusEntities.join('、')}`] : []),
    ];
    const rewriteStep =
      shouldInvokeLlmRewrite || queryRewriteMode === 'rule_0ms' || queryRewriteMode === 'adaptive'
        ? trace.begin(
            'p0.rewrite',
            'pass0',
            '输入改写',
            shouldInvokeLlmRewrite ? '快模型拆解检索线索…' : '规则增强检索线索…',
          )
        : undefined;
    if (!rewriteStep) trace.skipped('p0.rewrite', 'pass0', '输入改写', '改写已关闭，直接用玩家原话检索');

    if (shouldInvokeLlmRewrite) {
      const rw = await rewriteMemoryQueryWithFastLlm({
        userInput: actionIntent.text,
        location: state.world.location,
        recentTurns: recentTurns.map((t) => ({ ...t, proseText: sanitizeForPrompt(t.proseText) })),
        state,
        entities: eligible,
        activeOpenLoops,
        prevPresentEntities,
        modeLabel: queryRewriteMode,
        mode: params.mode,
        signal: params.signal,
      });
      if (copilotForceFullRecall) {
        rw.needsLongTermRecall = true;
        rw.softGateDowngrade = false;
      }
      queryRewriteMs = rw.latencyMs;
      rewrittenQueries = rw.rewrittenQueries;
      needsLongTermRecall = rw.needsLongTermRecall;
      softGateSkipRerank = copilotForceFullRecall ? false : Boolean(rw.softGateDowngrade);
      rwErrorMessage = rw.error;
      focusEntities = Array.from(new Set([...focusEntities, ...rw.focusEntities]));
      if (!rw.needsLongTermRecall) {
        rewriteStep?.done(`判定本轮无需回忆旧事（${queryRewriteMs}ms）`, rewriteLines());
        trace.skipped('p0.recall', 'pass0', '历史记忆召回', '改写闸门判定本轮无需长期召回');
        return {
          selected: [] as FloorMemoryRecord[],
          fullProseByTurnId: new Map<string, FullProseTurnPayload>(),
          proseSnippetsByTurnId: new Map<string, string[]>(),
          method: 'rewrite_gate_skip',
          diagnostics: [] as TurnInspectMemoryDetail[],
          rewrittenQueries,
          needsLongTermRecall,
          queryRewriteMs,
          memorySearchMs: Date.now() - memStartedAt,
        };
      }
      searchQuerySurface = `${querySurface}\n${rw.rewrittenQueries.join('\n')}`;
      ftsPrioritySurface = [actionIntent.text.trim(), ...rw.rewrittenQueries, ...focusEntities].filter(Boolean).join(' ');
      embedQueryText = rw.rewrittenQueries.join('\n');
    } else if (queryRewriteMode === 'rule_0ms' || queryRewriteMode === 'adaptive') {
      const rw = buildRuleAugmentedQuery({
        userInput: actionIntent.text,
        location: state.world.location,
        recentTurns,
        state,
        entities: eligible,
        activeOpenLoops,
        prevPresentEntities,
      });
      if (copilotForceFullRecall) rw.needsLongTermRecall = true;
      queryRewriteMs = rw.latencyMs;
      rewrittenQueries = rw.rewrittenQueries;
      needsLongTermRecall = rw.needsLongTermRecall;
      if (!rw.needsLongTermRecall) {
        rewriteStep?.done(`规则判定本轮无需回忆旧事（${queryRewriteMs}ms）`, rewriteLines());
        trace.skipped('p0.recall', 'pass0', '历史记忆召回', '规则闸门判定本轮无需长期召回');
        return {
          selected: [] as FloorMemoryRecord[],
          fullProseByTurnId: new Map<string, FullProseTurnPayload>(),
          proseSnippetsByTurnId: new Map<string, string[]>(),
          method: 'rule_idle_gate_skip',
          diagnostics: [] as TurnInspectMemoryDetail[],
          rewrittenQueries,
          needsLongTermRecall,
          queryRewriteMs,
          memorySearchMs: Date.now() - memStartedAt,
        };
      }
      searchQuerySurface = `${querySurface}\n${rw.augmentedSurface}`;
      focusEntities = Array.from(new Set([...focusEntities, ...rw.focusEntities]));
      ftsPrioritySurface = [actionIntent.text.trim(), rw.augmentedSurface, ...focusEntities].filter(Boolean).join(' ');
      embedQueryText = rw.augmentedSurface;
    }
    if (shouldInvokeLlmRewrite) {
      if (rwErrorMessage) {
        rewriteStep?.degraded('快模型改写异常，已降级为 0ms 规则改写', rwErrorMessage, rewriteLines());
      } else {
        rewriteStep?.done(
          rewrittenQueries && rewrittenQueries.length > 0
            ? `拆出 ${rewrittenQueries.length} 条检索线索（${queryRewriteMs}ms）`
            : `未产生额外线索（${queryRewriteMs}ms）`,
          rewriteLines(),
        );
      }
    } else {
      rewriteStep?.done(
        rewrittenQueries && rewrittenQueries.length > 0
          ? `拆出 ${rewrittenQueries.length} 条检索线索（${queryRewriteMs}ms）`
          : `未产生额外线索（${queryRewriteMs}ms）`,
        rewriteLines(),
      );
    }

    // 构造去噪版行动优先记忆终审上下文：仅附极紧凑的上一回尾声（≤260字）防前两回无关长文稀释 Jev/Reranker 相关性打分，
    // 彻底消除跨场景切换回溯旧案时被前一场长正文压低 Jev 分数的漏召暗雷。
    const lastRecentTurn = recentTurns[recentTurns.length - 1];
    // 外置大脑：不把主线正文尾声塞进 Jev 终审上下文，防止跨地区/跨百回旧案被上一回尾气压分
    const compactLastTail = copilotMode
      ? ''
      : lastRecentTurn
        ? `${lastRecentTurn.userInput ? `上回玩家：${lastRecentTurn.userInput.slice(0, 100)}｜` : ''}${sanitizeForPrompt(lastRecentTurn.proseText).slice(-260)}`
        : '';
    const cleanMemoryQueryContext = [
      `【${copilotMode ? '玩家戏外提问（最高权重）' : '玩家本轮核心行动（最高权重）'}】${actionIntent.text.trim()}${
        actionIntent.explicitSkill?.targetName ? `（指定目标：${actionIntent.explicitSkill.targetName}）` : ''
      }`,
      rewrittenQueries && rewrittenQueries.length > 0
        ? `【候选检索线索参考（仅辅助理解，若玩家本轮行动仅为当下闲聊、吃喝赏景或明确不提旧事，请直接给所有候选低分）】${rewrittenQueries.map((q, idx) => `(${idx + 1})${q}`).join('；')}`
        : '',
      `当前时空：${state.world.eraDate}｜地点：${state.world.location}${currentRegion ? `（${currentRegion}）` : ''}`,
      compactLastTail
        ? `【上回尾声参考（仅作代词/隐式呼应消解；若玩家本轮转向回顾其他旧事，一律以上方本轮核心行动与历史线索为准）】${compactLastTail}`
        : '',
    ]
      .filter(Boolean)
      .join('\n');

    let baseSelected: FloorMemoryRecord[] = [];
    let baseMethod = 'none_needed';
    let baseDiagnostics: TurnInspectMemoryDetail[] = [];
    const escapeHatchSnippetsByTurnId = new Map<string, string[]>();
    const escapeFullProseTurnIds = new Set<string>();

    const isSmallPoolDirect = isSmallPoolDirectEligible && eligibleMemoriesAll.length > 0;

    if (isSmallPoolDirect) {
      trace.skipped(
        'p0.recall',
        'pass0',
        '多路召回',
        `记忆池仅 ${eligibleMemoriesAll.length} 条（≤ ${retrievalCfg.smallPoolDirectJevLimit}），免召回直接终审`,
      );
      const directStep = trace.begin('p0.rerank', 'pass0', '精排与终审', `Jev 直接评估全部 ${eligibleMemoriesAll.length} 条记忆…`);
      const directRes = await rerankMemories({
        queryContext: cleanMemoryQueryContext,
        candidates: eligibleMemoriesAll,
        mode: 'direct_jev_small_pool',
        signal: params.signal,
      });
      baseSelected = directRes.selected;
      baseMethod = directRes.method;
      baseDiagnostics = directRes.diagnostics;
      directStep.done(
        `${directRes.method} → 选中 ${directRes.selected.length}/${eligibleMemoriesAll.length} 条`,
        describeSelected(directRes.diagnostics),
      );
    } else {
      const openLoopHint = activeOpenLoops
        .slice(-8)
        .map((l) => l.title)
        .join(' ');
      // Round 2 分层：tiered_auto 超长档启用宽漏斗四路 RRF80 → Rerank36 → Jev；软闸门降级走快速 RRF36 → Jev
      const useWideRerank =
        !softGateSkipRerank &&
        (memoryRerankMode === 'hybrid_rerank_jev' ||
          (memoryRerankMode === 'tiered_auto' &&
            eligibleMemoryCount > retrievalCfg.wideRerankPoolThreshold));
      const candidateLimit = useWideRerank ? retrievalCfg.wideRerankCandidates : Math.min(38, retrievalCfg.wideRerankTopN);

      const recallStep = trace.begin(
        'p0.recall',
        'pass0',
        '多路召回',
        useWideRerank ? '向量 + 摘要 FTS + 原文 FTS + 实体 → 宽漏斗 RRF…' : '向量 + FTS → 快漏斗 RRF…',
      );
      let detailedCandidates: Array<{
        record: FloorMemoryRecord;
        rrfScore: number;
        rrfRank: number;
        proseFtsRank?: number;
        conjunctiveRank?: number;
        graphPprRank?: number;
        singleFloor?: boolean;
      }>;
      if (shouldInvokeLlmRewrite && rewrittenQueries && rewrittenQueries.length > 1) {
        const subSurfaces = rewrittenQueries.map((q) => `${q}\n地点：${state.world.location}`);
        const subVecs = (await embedTexts(subSurfaces, { signal: params.signal })) || [];
        if (subVecs.length === 0 && getEngineConfig().embedding.apiKey) {
          trace.addNotice({
            level: 'warn',
            stage: 'Pass 0 · 多路召回',
            title: '向量嵌入服务异常，本轮记忆召回已降级为全文 FTS + 实体通道',
            detail: getLastEmbeddingError() || undefined,
          });
        }
        const perSubLimit = Math.max(28, Math.ceil((candidateLimit * 1.4) / Math.min(rewrittenQueries.length, 3)));
        // #7 单回合无状态批量扫库：只读一次血统/向量/实体行完成所有子查询 + 原文保底锚点 RRF 融合
        detailedCandidates = saveStore.searchLineageMemoriesBatch({
          targetTurnId: headTurnId,
          excludeRecentTurnIds: l1WindowTurnIds,
          queries: [
            ...rewrittenQueries.map((q, i) => ({
              queryText: `${q}\n${state.world.location}`,
              ftsPriorityText: `${q} ${focusEntities.join(' ')}`,
              queryEmbedding: subVecs[i] ?? null,
              limit: perSubLimit,
              rankOffset: 0,
              weightScale: 1,
            })),
            // 0ms 原文保底锚点
            {
              queryText: `${actionIntent.text.trim()}\n${state.world.location}`,
              ftsPriorityText: `${actionIntent.text.trim()} ${focusEntities.join(' ')}`,
              queryEmbedding: null,
              limit: 24,
              rankOffset: 2,
              weightScale: 0.9,
            },
          ],
          focusEntities,
          finalLimit: candidateLimit,
          options: {
            preferredRegion: caps.regions && currentRegion ? currentRegion : undefined,
            aliasGroups,
            entitySurfaceSpans: aliasGroups.entitySurfaceSpans,
            protagonistName: state.protagonist.name || meta.protagonistName,
            enableGraphPpr: retrievalCfg.enableGraphPpr,
          },
        });
      } else {
        const embedSurface = `${embedQueryText}\n地点：${state.world.location}${openLoopHint ? `\n未决：${openLoopHint}` : ''}`;
        const qVec = await embedSingle(embedSurface, { signal: params.signal });
        if (!qVec && getEngineConfig().embedding.apiKey) {
          trace.addNotice({
            level: 'warn',
            stage: 'Pass 0 · 多路召回',
            title: '向量嵌入服务异常，本轮记忆召回已降级为全文 FTS + 实体通道',
            detail: getLastEmbeddingError() || undefined,
          });
        }
        detailedCandidates = saveStore.searchLineageMemoriesDetailed(
          headTurnId,
          searchQuerySurface,
          l1WindowTurnIds,
          candidateLimit,
          qVec,
          focusEntities,
          {
            ftsPriorityText: ftsPrioritySurface,
            preferredRegion: caps.regions && currentRegion ? currentRegion : undefined,
            aliasGroups,
            entitySurfaceSpans: aliasGroups.entitySurfaceSpans,
            protagonistName: state.protagonist.name || meta.protagonistName,
            enableGraphPpr: retrievalCfg.enableGraphPpr,
          },
        );
      }

      recallStep.done(
        `粗排候选 ${detailedCandidates.length} 条（池 ${eligibleMemoryCount}，${useWideRerank ? '宽漏斗' : '快漏斗'}）`,
        detailedCandidates
          .slice(0, 12)
          .map(
            (c) =>
              `#${c.rrfRank} T${c.record.turnIndex} · ${c.record.summary.slice(0, 60)}${c.proseFtsRank !== undefined ? ` · 原文FTS#${c.proseFtsRank}` : ''}`,
          ),
      );

      const candidateMeta = new Map(
        detailedCandidates.map((c) => [
          c.record.turnId,
          {
            rrfRank: c.rrfRank,
            rrfScore: c.rrfScore,
            proseFtsRank: c.proseFtsRank,
            conjunctiveRank: c.conjunctiveRank,
            graphPprRank: c.graphPprRank,
            singleFloor: c.singleFloor,
          },
        ]),
      );

      // 0ms 原文 FTS 强命中片段透传：对第 4 路 turns_prose_fts 前 12 名命中，提前抠出匹配原段贴在候选卡上，
      // 让 Reranker 与 Jev 直接看见被场记摘要遗漏的深埋正文细节，彻底消除“捞进粗池却被重排误杀”！
      const turnByIdForPipeline = new Map(lineageTurns.map((t) => [t.id, t]));
      const sanitizedProseCache = new Map<string, string>();
      const getSanitizedProse = (turnId: string): string | undefined => {
        if (sanitizedProseCache.has(turnId)) return sanitizedProseCache.get(turnId);
        const t = turnByIdForPipeline.get(turnId);
        if (!t) return undefined;
        const clean = sanitizeForPrompt(t.proseText);
        sanitizedProseCache.set(turnId, clean);
        return clean;
      };
      const buildSanitizedProseMap = (turnIds: string[]): Map<string, string> => {
        const out = new Map<string, string>();
        for (const tid of turnIds) {
          const clean = getSanitizedProse(tid);
          if (clean !== undefined) out.set(tid, clean);
        }
        return out;
      };

      const proseHitSnippetByTurnId = new Map<string, string>();
      const topProseFtsMemories = detailedCandidates
        .filter((c) => c.proseFtsRank !== undefined && c.proseFtsRank <= 12)
        .sort((a, b) => (a.proseFtsRank ?? 99) - (b.proseFtsRank ?? 99) || a.rrfRank - b.rrfRank)
        .slice(0, 18)
        .map((c) => c.record);
      if (topProseFtsMemories.length > 0) {
        const proseLookup = buildSanitizedProseMap(topProseFtsMemories.map((m) => m.turnId));
        const preSnippets = extractFuzzyProseSnippets({
          queryText: ftsPrioritySurface,
          memories: topProseFtsMemories,
          proseByTurnId: proseLookup,
          maxPerMemory: 1,
          snippetMaxChars: 320,
        });
        for (const s of preSnippets) {
          if (!proseHitSnippetByTurnId.has(s.turnId)) {
            proseHitSnippetByTurnId.set(s.turnId, s.snippet);
          }
        }
      }

      const rerankQuery =
        shouldInvokeLlmRewrite && rewrittenQueries && rewrittenQueries.length > 1
          ? `玩家本轮原话：${actionIntent.text.trim().slice(0, 800)}\n当前需要同时检索以下历史记忆线索：${rewrittenQueries.map((s, idx) => `(${idx + 1})${s}`).join('；')}`
          : cleanMemoryQueryContext.slice(0, 1600);
      const rerankStep = trace.begin(
        'p0.rerank',
        'pass0',
        '精排与终审',
        useWideRerank ? `Reranker 重排 ${detailedCandidates.length} 条 → Jev 终审…` : `Jev 终审 ${detailedCandidates.length} 条…`,
      );
      const effectiveMode: MemoryRerankMode = useWideRerank
        ? memoryRerankMode === 'tiered_auto'
          ? 'tiered_auto'
          : 'hybrid_rerank_jev'
        : 'rrf_jev';
      const reranked = await rerankMemories({
        queryContext: cleanMemoryQueryContext,
        rerankQuery,
        candidates: detailedCandidates.map((c) => c.record),
        mode: effectiveMode,
        proseHitSnippetByTurnId,
        candidateMeta,
        signal: params.signal,
      });
      baseSelected = reranked.selected;
      baseMethod = reranked.method;
      baseDiagnostics = reranked.diagnostics;
      const hasRerankCfg = Boolean(getEngineConfig().rerank.apiKey);
      if (reranked.jevFailed || (reranked.rerankerFailed && hasRerankCfg)) {
        const degDetails = [
          reranked.rerankerFailed && hasRerankCfg ? `Reranker: ${reranked.rerankError || '失败'}` : '',
          reranked.jevFailed ? `Jev: ${reranked.jevError || '失败'}` : '',
        ]
          .filter(Boolean)
          .join('；');
        rerankStep.degraded(
          `${reranked.method}（已降级）→ 选中 ${reranked.selected.length}/${detailedCandidates.length} 条`,
          degDetails,
          describeSelected(reranked.diagnostics),
        );
      } else {
        rerankStep.done(
          `${reranked.method} → 选中 ${reranked.selected.length}/${detailedCandidates.length} 条`,
          describeSelected(reranked.diagnostics),
        );
      }
      const maxJevScore = Math.max(0, ...reranked.diagnostics.map((diagnostic) => diagnostic.jevScore ?? 0));
      const round1JevScores = new Map(reranked.diagnostics.map((diagnostic) => [diagnostic.turnId, diagnostic.jevScore ?? 0]));
      const l1WindowTurnsForEscape = lineageTurns.filter((turn) => l1WindowTurnIds.has(turn.id));
      const windowStartTurnIndexForEscape = l1WindowTurnsForEscape.length > 0
        ? Math.min(...l1WindowTurnsForEscape.map((turn) => turn.turnIndex))
        : undefined;
      const deletedTurnIndexesForEscape = headTurnId
        ? saveStore.getDeletedTurnIndexes(headTurnId)
        : new Set<number>();
      const l2VolumesForEscape = filterQueryableL2Volumes({
        volumes: saveStore.getLineageL2Volumes(headTurnId),
        windowStartTurnIndex: windowStartTurnIndexForEscape,
        deletedTurnIndexes: deletedTurnIndexesForEscape,
      });
      const volumeScoring = scoreL2VolumesForQuery({
        volumes: l2VolumesForEscape,
        userInput: actionIntent.text,
        rewrittenQueries,
        focusEntities,
        aliasGroups,
        protagonistName,
      });
      const strongVolumeHits = volumeScoring.hits.filter((hit) => hit.strongHit);
      const volumeIndexHitCount = strongVolumeHits.length;
      const maxBaseTurnIndex = baseSelected.reduce(
        (max, memory) => Math.max(max, memory.turnIndex),
        -1,
      );
      const hasLaterMatchedVolume = strongVolumeHits.some(
        (hit) => hit.volume.fromTurnIndex > maxBaseTurnIndex,
      );
      if (shouldTriggerEscapeHatch({
        enableAgenticEscapeHatch: retrievalCfg.enableAgenticEscapeHatch,
        eligibleMemoryCount,
        smallPoolDirectJevLimit: retrievalCfg.smallPoolDirectJevLimit,
        needsLongTermRecall: needsLongTermRecall !== false,
        fastRewriteConfig: getEngineConfig().fastRewrite,
        jevFailed: Boolean(reranked.jevFailed),
        baseSelectedCount: baseSelected.length,
        maxJevScore,
        mode: copilotMode ? 'copilot' : 'turn',
        actionText: actionIntent.text,
        volumeIndexHitCount,
        hasLaterMatchedVolume,
      })) {
        const ehStep = trace.begin('p0.escape_hatch', 'pass0', '逃生舱补查', '快模型规划补查探测…');
        const escaped = await runAgenticEscapeHatch({
          saveStore,
          headTurnId,
          l1WindowTurnIds,
          userInput: actionIntent.text,
          rewrittenQueries,
          focusEntities,
          aliasGroups,
          protagonistName,
          eraDate: state.world.eraDate,
          location: state.world.location,
          headTurnIndex: prevTurnRecord?.turnIndex ?? 0,
          l2Volumes: l2VolumesForEscape,
          round1Top5Failed: reranked.diagnostics.filter((diagnostic) => !diagnostic.selected).slice(0, 5),
          queryContext: cleanMemoryQueryContext,
          baseSelectedTurnIds: new Set(baseSelected.map((memory) => memory.turnId)),
          lowScoreTurnIds: new Set(reranked.diagnostics
            .filter((diagnostic) => (diagnostic.jevScore ?? 0) < 0.35)
            .map((diagnostic) => diagnostic.turnId)),
          round1JevScores,
          sanitizeForPrompt,
          jevCardMaxChars: retrievalCfg.jevCardMaxChars,
          signal: params.signal,
        });
        const selectedIds = new Set(baseSelected.map((memory) => memory.turnId));
        for (const memory of escaped.recovered) {
          if (selectedIds.has(memory.turnId)) continue;
          selectedIds.add(memory.turnId);
          baseSelected.push(memory);
          const snippets = escaped.snippetsByTurnId.get(memory.turnId);
          if (snippets?.length) escapeHatchSnippetsByTurnId.set(memory.turnId, snippets);
          const score = escaped.jevScores.get(memory.turnId) ?? 0;
          if (escaped.exactInspectTurnIds.has(memory.turnId) || score >= 0.65) {
            escapeFullProseTurnIds.add(memory.turnId);
          }
          const existing = baseDiagnostics.find((diagnostic) => diagnostic.turnId === memory.turnId);
          if (existing) {
            existing.selected = true;
            existing.escapeHatchHit = true;
            existing.jevScore = score;
            existing.reason = 'agentic_escape_hatch(recovered)';
          } else {
            baseDiagnostics.push({
              memoryId: memory.id,
              turnId: memory.turnId,
              turnIndex: memory.turnIndex,
              eraDate: memory.eraDate,
              location: memory.location,
              summary: memory.summary,
              selected: true,
              escapeHatchHit: true,
              jevScore: score,
              reason: 'agentic_escape_hatch(recovered)',
            });
          }
        }
        const effectiveExactInspectTurnIds = new Set(
          [...escaped.exactInspectTurnIds].filter((turnId) => selectedIds.has(turnId)),
        );
        for (const turnId of effectiveExactInspectTurnIds) {
          escapeFullProseTurnIds.add(turnId);
          const snippets = escaped.snippetsByTurnId.get(turnId);
          if (snippets?.length) {
            const previous = escapeHatchSnippetsByTurnId.get(turnId) || [];
            escapeHatchSnippetsByTurnId.set(turnId, [...new Set([...previous, ...snippets])]);
          }
        }
        const traceLines = [
          `探测 ${escaped.probeCount} 条 · 候选 ${escaped.candidateCount} 条 · 耗时 ${escaped.latencyMs}ms`,
          `卷宗索引强命中 ${volumeIndexHitCount} 卷（全部命中 ${volumeScoring.hits.length} 卷）· 精确范围 ${effectiveExactInspectTurnIds.size} 回`,
        ];
        if (escaped.degraded) {
          ehStep.degraded(`补查降级：${escaped.error || 'unknown_error'}`, escaped.error, traceLines);
        } else {
          ehStep.done(`补查复核恢复 ${escaped.recovered.length} 条记忆`, traceLines);
        }
      }
    }

    const deliverStep = trace.begin('p0.deliver', 'pass0', '记忆载荷组装', '串联事件弧、拉取无损原稿与原文片段…');
    // arcTag 确定性事件弧全链串联
    const finalSelected = [...baseSelected];
    const selectedTurnIds = new Set(finalSelected.map((m) => m.turnId));
    const hitArcTags = Array.from(
      new Set(finalSelected.map((m) => m.arcTag?.trim()).filter((t): t is string => Boolean(t))),
    );
    if (hitArcTags.length > 0) {
      const arcSiblings = saveStore.getFloorMemoriesByArcTags(headTurnId, hitArcTags, l1WindowTurnIds);
      const missingSiblings = arcSiblings.filter((s) => !selectedTurnIds.has(s.turnId));
      for (const sib of missingSiblings) {
        if (finalSelected.length >= 48) break;
        if (selectedTurnIds.has(sib.turnId)) continue;
        finalSelected.push(sib);
        selectedTurnIds.add(sib.turnId);
        const existingDiag = baseDiagnostics.find((d) => d.turnId === sib.turnId);
        if (existingDiag) {
          existingDiag.selected = true;
          existingDiag.reason = `arc_tag_chain:${sib.arcTag}`;
        } else {
          baseDiagnostics.push({
            memoryId: sib.id,
            turnId: sib.turnId,
            turnIndex: sib.turnIndex,
            eraDate: sib.eraDate,
            location: sib.location,
            summary: sib.summary,
            selected: true,
            reason: `arc_tag_chain:${sib.arcTag}`,
          });
        }
      }
    }

    // 强制按 turnIndex 由早到晚升序排列，彻底防止旧约压过新约
    finalSelected.sort((a, b) => a.turnIndex - b.turnIndex);

    // 索引与载荷解耦：核心高相关命中（Top-K）直接从 turns 表拉出 100% 完整无损原稿直出给主笔
    const turnById = new Map(lineageTurns.map((t) => [t.id, t]));
    const sanitizedDeliveryCache = new Map<string, string>();
    const getDeliveryCleanProse = (turnId: string): string | undefined => {
      if (sanitizedDeliveryCache.has(turnId)) return sanitizedDeliveryCache.get(turnId);
      const t = turnById.get(turnId);
      if (!t) return undefined;
      const clean = sanitizeForPrompt(t.proseText);
      sanitizedDeliveryCache.set(turnId, clean);
      return clean;
    };
    const diagByTurnId = new Map(baseDiagnostics.map((d) => [d.turnId, d]));
    const fullProseByTurnId = new Map<string, FullProseTurnPayload>();
    const fullCap = Math.max(0, retrievalCfg.fullProseTopK ?? 6);

    if (fullCap > 0 && finalSelected.length > 0) {
      const rankedForFull = [...baseSelected].sort((a, b) => {
        const ea = escapeFullProseTurnIds.has(a.turnId) ? 1 : 0;
        const eb = escapeFullProseTurnIds.has(b.turnId) ? 1 : 0;
        if (eb !== ea) return eb - ea;
        const sa = diagByTurnId.get(a.turnId)?.jevScore ?? 0;
        const sb = diagByTurnId.get(b.turnId)?.jevScore ?? 0;
        if (sb !== sa) return sb - sa;
        return b.turnIndex - a.turnIndex;
      });
      const highConfidence = rankedForFull.filter((m, idx) => {
        const sc = diagByTurnId.get(m.turnId)?.jevScore;
        return escapeFullProseTurnIds.has(m.turnId) ||
          (sc !== undefined ? sc >= 0.75 : true) ||
          idx < Math.min(3, fullCap);
      });
      const fullTargets: FloorMemoryRecord[] = [];
      const fullTargetIds = new Set<string>();
      for (const m of highConfidence) {
        if (fullTargets.length >= fullCap) break;
        if (!fullTargetIds.has(m.turnId)) {
          fullTargets.push(m);
          fullTargetIds.add(m.turnId);
        }
      }
      // 若命中了带事件弧的早期节点且同弧存在更晚的更新节点，在余量内把最新演进节点也升级为无损原稿，彻底防时序穿帮
      if (fullTargets.length < fullCap) {
        const latestByArc = new Map<string, FloorMemoryRecord>();
        for (const m of finalSelected) {
          const tag = m.arcTag?.trim();
          if (!tag) continue;
          const prev = latestByArc.get(tag);
          if (!prev || m.turnIndex > prev.turnIndex) latestByArc.set(tag, m);
        }
        for (const latest of latestByArc.values()) {
          if (fullTargets.length >= fullCap) break;
          if (!fullTargetIds.has(latest.turnId)) {
            fullTargets.push(latest);
            fullTargetIds.add(latest.turnId);
          }
        }
      }
      for (const m of fullTargets) {
        const turn = turnById.get(m.turnId);
        if (turn && turn.proseText.trim()) {
          fullProseByTurnId.set(m.turnId, {
            userInput: turn.userInput,
            proseText: getDeliveryCleanProse(m.turnId) ?? sanitizeForPrompt(turn.proseText),
          });
        }
      }
    }

    // 对未直出整篇原稿的其余召回记忆，执行 0ms 上下文扩展原文钻取（默认丰满 900 字 / 可切换紧凑 320 字）
    const proseSnippetsByTurnId = new Map<string, string[]>();
    if (retrievalCfg.enableProseDrill && finalSelected.length > 0) {
      const remainingForDrill = finalSelected.filter((m) => !fullProseByTurnId.has(m.turnId)).slice(0, 28);
      if (remainingForDrill.length > 0) {
        const proseByTurnId = new Map<string, string>();
        for (const m of remainingForDrill) {
          const clean = getDeliveryCleanProse(m.turnId);
          if (clean !== undefined) proseByTurnId.set(m.turnId, clean);
        }
        const snippetMaxChars = retrievalCfg.proseDrillMode === 'compact_320' ? 320 : 900;
        const drilled = extractFuzzyProseSnippets({
          queryText: `${ftsPrioritySurface}\n${searchQuerySurface}`,
          memories: remainingForDrill,
          proseByTurnId,
          maxPerMemory: 2,
          snippetMaxChars,
        });
        for (const item of drilled) {
          const list = proseSnippetsByTurnId.get(item.turnId) || [];
          list.push(item.snippet);
          proseSnippetsByTurnId.set(item.turnId, list);
        }
      }
    }

    for (const memory of finalSelected) {
      if (fullProseByTurnId.has(memory.turnId)) continue;
      const focused = escapeHatchSnippetsByTurnId.get(memory.turnId);
      if (!focused?.length) continue;
      const existing = proseSnippetsByTurnId.get(memory.turnId) || [];
      proseSnippetsByTurnId.set(memory.turnId, [...new Set([...focused, ...existing])]);
    }

    const sourceByTurnId = new Map(
      [...eligibleMemoriesAll, ...finalSelected].map((memory) => [memory.turnId, memory.source]),
    );
    for (const d of baseDiagnostics) {
      d.source = sourceByTurnId.get(d.turnId);
      if (!d.selected) continue;
      d.deliveryMode = fullProseByTurnId.has(d.turnId)
        ? 'full_prose'
        : proseSnippetsByTurnId.has(d.turnId)
          ? 'snippet_card'
          : 'rich_card';
    }

    const deliveryLabel: Record<string, string> = {
      full_prose: '无损原稿直出',
      snippet_card: '摘要卡+原文片段',
      rich_card: '摘要卡',
    };
    deliverStep.done(
      `${finalSelected.length} 条记忆入包 · 无损原稿 ${fullProseByTurnId.size} 篇 · 原文片段 ${proseSnippetsByTurnId.size} 条`,
      baseDiagnostics
        .filter((d) => d.selected)
        .sort((a, b) => a.turnIndex - b.turnIndex)
        .map((d) => `T${d.turnIndex} · ${deliveryLabel[d.deliveryMode || 'rich_card']} · ${d.summary.slice(0, 50)}`),
    );

    return {
      selected: finalSelected,
      fullProseByTurnId,
      proseSnippetsByTurnId,
      method: baseMethod,
      diagnostics: baseDiagnostics,
      rewrittenQueries,
      needsLongTermRecall,
      queryRewriteMs,
      memorySearchMs: Date.now() - memStartedAt,
    };
  })();

  const routerProvider = createRouterProvider(routerProviderKind);
  const routeStep = trace.begin(
    'p0.route',
    'pass0',
    '档案语义路由',
    `${routerProviderKind} · 候选 ${semanticCandidates.length} 份档案…`,
  );
  const routePromise = routerProvider
    .routeEntities({
      querySurface,
      userInputText: actionIntent.text,
      sceneMap,
      entities: semanticCandidates,
      state,
      worldPack,
      currentRegion: caps.regions ? currentRegion : undefined,
      scenarioId,
      signal: params.signal,
    })
    .then(
      (r) => {
        if (r.usedFallback) {
          routeStep.degraded(`档案语义路由异常，已降级为本地 FTS（${r.latencyMs}ms）`, r.error);
        } else {
          routeStep.done(`${r.provider} · ${r.latencyMs}ms`);
        }
        return r;
      },
      (e: unknown) => {
        routeStep.fail(e);
        throw e;
      },
    );
  const [routeResp, memReranked] = await Promise.all([routePromise, memoryPipeline]);
  const stateRelevanceTerms = buildStateRelevanceTerms({
    actionText: actionIntent.text,
    rewrittenQueries: memReranked.rewrittenQueries,
    recalledMemories: memReranked.selected,
    recentArcTags,
    currentRegion,
    meta,
  });
  const assembleStep = trace.begin(
    'p0.assemble',
    'pass0',
    '档案激活与目录编译',
    '合并语义命中、驻地、触发器、记忆反哺与关系拉起…',
  );

  const entityByComment = new Map(eligible.map((e) => [e.comment, e]));
  const entityByMvuName = new Map<string, WorldPackEntity>();
  for (const e of allEntities) {
    if (e.category !== 'character') continue;
    for (const mn of e.mvuNames) {
      if (mn && !entityByMvuName.has(mn)) entityByMvuName.set(mn, e);
    }
  }
  const activatedMap = new Map<string, WorldPackEntity>();
  const detailLevelMap = new Map<string, 'full' | 'summary'>();
  const entityReasonMap = new Map<string, string>();
  const entityThresholdMap = new Map<string, number>();
  const currentScores: Record<string, number> = {};
  const presentHints = new Set<string>([protagonistName]);
  const cseLinkedNames = new Set<string>();

  const isLivingChar = (name: string): boolean => {
    const st = state.characters[name]?.status;
    return st !== '已故' && st !== '未登场' && st !== '外放退场';
  };

  const isCharacterRegionCompatible = (name: string, wpEnt?: WorldPackEntity): boolean => {
    if (!currentRegion) return true;
    if (wpEnt) {
      return isEntityRegionCompatible(wpEnt, state, currentRegion, meta, allEntities, name);
    }
    const normCurr = normalizeRegionName(currentRegion, meta);
    const liveChar = state.characters[name];
    if (liveChar?.location) {
      const dynRegion = resolveCurrentRegion(liveChar.location, meta, allEntities, state.worldEntities);
      if (dynRegion) return normalizeRegionName(dynRegion, meta) === normCurr;
    }
    const ent = entityByMvuName.get(name);
    if (!ent) {
      if (liveChar?.region && liveChar.region !== '通用') {
        return normalizeRegionName(liveChar.region, meta) === normCurr;
      }
      return true;
    }
    return isEntityRegionCompatible(ent, state, currentRegion, meta, allEntities, name);
  };

  const activateEntity = (
    e: WorldPackEntity,
    level: 'full' | 'summary',
    reason: string,
    scoreFloor?: number,
  ) => {
    const prevLevel = detailLevelMap.get(e.id);
    activatedMap.set(e.id, e);
    if (!prevLevel || (prevLevel === 'summary' && level === 'full')) {
      detailLevelMap.set(e.id, level);
      entityReasonMap.set(e.id, reason);
    } else if (!entityReasonMap.has(e.id)) {
      entityReasonMap.set(e.id, reason);
    }
    if (scoreFloor !== undefined && (currentScores[e.id] ?? 0) < scoreFloor) {
      currentScores[e.id] = Number(scoreFloor.toFixed(3));
    }
  };

  const addLivingHints = (e: WorldPackEntity) => {
    for (const n of e.mvuNames) {
      if (!isLivingChar(n)) continue;
      if (isCharacterRegionCompatible(n, e)) {
        presentHints.add(n);
      } else {
        cseLinkedNames.add(n);
      }
    }
  };

  const routingMode: CompiledTurnContext['routingMode'] = routeResp.usedFallback
    ? 'fts_fallback'
    : routeResp.provider;

  // ==================== Channel 2: 0ms 确定性自动通道（驻地挂载 / 平铺 triggers / 显式技能 / Open Loops） ====================
  const locationSurface = `${state.world.location} ${actionIntent.text}`;
  for (const e of eligible) {
    if (e.activationPolicy === 'auto') {
      const autoEval = evaluateAutoEntityActivation(e, state, currentRegion, {
        meta,
        allEntities,
        unlockHiddenLore,
        actionText: actionIntent.text,
        charCanonicalizer,
        worldEntityCanonicalizer,
      });
      if (autoEval.active) {
        const floor =
          autoEval.matchedBy === 'attached_location'
            ? e.category === 'character'
              ? 2.4
              : 0.85
            : e.category === 'character'
              ? 2.3
              : 0.82;
        activateEntity(e, 'full', autoEval.reason || 'auto_trigger_matched', floor);
        if (e.category === 'character') addLivingHints(e);
      }
      continue;
    }

    if ((e.attachedLocations?.length ?? 0) > 0) {
      const channelAccess = evaluateEntityAccess(e, state, currentRegion, {
        purpose: 'auto_channel',
        meta,
        allEntities,
        unlockHiddenLore,
        charCanonicalizer,
        worldEntityCanonicalizer,
      });
      if (!channelAccess.allowed) continue;
      const matchedLoc = (e.attachedLocations || []).find((loc) => loc && locationSurface.includes(loc));
      if (matchedLoc) {
        activateEntity(e, 'full', `attached_location:${matchedLoc}`, e.category === 'character' ? 2.4 : 0.85);
        if (e.category === 'character') addLivingHints(e);
      }
    }
  }

  // 2c. 活跃 Open Loops 联动（到期未决或本轮强关联的未决事项关联主体；严禁宏观大区弱词触发）
  const relevantLoopNames = new Set<string>();
  let openLoopsMatchedByStrongTerms = 0;
  for (const l of activeOpenLoops) {
    const isDue = l.triggerAfterDay !== undefined && state.world.elapsedDays >= l.triggerAfterDay;
    const isDirectMention =
      (l.title.length >= 3 && actionIntent.text.includes(l.title)) ||
      Boolean(l.owner && l.owner !== protagonistName && actionIntent.text.includes(l.owner)) ||
      Boolean(l.counterparty && actionIntent.text.includes(l.counterparty));
    const isStrongTermHit =
      !isDue &&
      !isDirectMention &&
      matchesStrongRelevance(`${l.title} ${l.detail.slice(0, 80)}`, stateRelevanceTerms).matched;
    if (isStrongTermHit) openLoopsMatchedByStrongTerms += 1;
    if (isDue || isDirectMention || isStrongTermHit) {
      if (l.owner && l.owner !== protagonistName) relevantLoopNames.add(l.owner);
      if (l.counterparty && l.counterparty !== protagonistName) relevantLoopNames.add(l.counterparty);
    }
  }
  if (relevantLoopNames.size > 0) {
    for (const e of eligible) {
      if (isSingleEntityDeceased(e, state)) continue;
      const hitName = [...relevantLoopNames].find((n) => e.mvuNames.includes(n) || e.aliases.includes(n));
      if (hitName) {
        activateEntity(e, 'summary', `open_loop:${hitName}`, e.category === 'character' ? 1.8 : 0.65);
      }
    }
  }

  // ==================== Channel 3: 可插拔 RouterProvider 语义二级展开（高分详卡+CSE / 中分摘要+1行态） ====================
  if (routeResp.sceneChoice && sceneMap[routeResp.sceneChoice.key] && routeResp.sceneChoice.confidence >= 0.45) {
    const sc = routeResp.sceneChoice;
    for (const comment of sceneMap[sc.key].entries || []) {
      const hit = entityByComment.get(comment);
      if (hit && !isSingleEntityDeceased(hit, state)) {
        activateEntity(hit, 'full', `scene_choice:${sc.key}(${sc.confidence.toFixed(2)})`, hit.category === 'character' ? 2.25 : 0.78);
      }
    }
  }

  for (const e of semanticCandidates) {
    const rawScore = routeResp.entityScores[e.id];
    if (rawScore === undefined) continue;

    if (e.category === 'character') {
      let score = Number(rawScore);
      let penaltyNote = '';
      if (copilotMode) {
        // 戏外考据：亡者/外放退场不降权，仍以实时状态与墓碑标注为准
        if (isSingleEntityDeceased(e, state)) penaltyNote = '·deceased·戏外全量';
        else if (isSingleEntityInactive(e, state)) penaltyNote = '·inactive·戏外全量';
      } else if (isSingleEntityDeceased(e, state)) {
        score *= 0.56;
        penaltyNote = '·deceased*0.56';
      } else if (isSingleEntityInactive(e, state)) {
        score *= 0.65;
        penaltyNote = '·inactive*0.65';
      }
      currentScores[e.id] = Math.max(currentScores[e.id] ?? 0, Number(score.toFixed(3)));
      const prev = Number(prevScores[e.id] ?? 0);
      entityThresholdMap.set(e.id, 1.4);

      const isHigh = score >= 2.2 || (prev >= 2.2 && score >= 1.4);
      const isMid = !isHigh && (score >= 1.4 || (prev >= 2.0 && score >= 1.0));

      if (isHigh) {
        activateEntity(
          e,
          'full',
          score >= 2.2 ? `semantic_full(>=2.2)${penaltyNote}` : `hysteresis_full(prev=${prev.toFixed(2)})${penaltyNote}`,
        );
        addLivingHints(e);
      } else if (isMid) {
        activateEntity(
          e,
          'summary',
          score >= 1.4 ? `semantic_summary(1.4-2.19)${penaltyNote}` : `hysteresis_summary(prev=${prev.toFixed(2)})${penaltyNote}`,
        );
        if (score >= 1.8) addLivingHints(e);
      } else if (!activatedMap.has(e.id)) {
        entityReasonMap.set(e.id, `below_threshold${penaltyNote}`);
      }
    } else {
      const p = Number(rawScore);
      currentScores[e.id] = Math.max(currentScores[e.id] ?? 0, Number(p.toFixed(3)));
      const midThreshold = isEventResolved(e, state, meta) ? 0.85 : e.category === 'event' ? 0.58 : 0.55;
      const highThreshold = Math.max(midThreshold, 0.72);
      entityThresholdMap.set(e.id, midThreshold);

      if (p >= highThreshold) {
        activateEntity(e, 'full', `semantic_full(>=${highThreshold})`);
      } else if (p >= midThreshold) {
        activateEntity(e, 'summary', `semantic_summary(${midThreshold}-${highThreshold})`);
      } else if (!activatedMap.has(e.id)) {
        entityReasonMap.set(e.id, `below_threshold(${midThreshold})`);
      }
    }
  }

  // 2d. 玩家显式技能目标强制详卡入场（过唯一准入裁判）
  if (actionIntent.explicitSkill?.targetName) {
    const tgt = actionIntent.explicitSkill.targetName;
    if (
      evaluateCharacterPresence(tgt, state, currentRegion, {
        meta,
        allEntities,
        charEntityByName: entityByMvuName,
        unlockHiddenLore,
        charCanonicalizer,
        worldEntityCanonicalizer,
      }).allowed
    ) {
      presentHints.add(tgt);
    }
    for (const e of eligible) {
      if (e.mvuNames.includes(tgt) || e.aliases.includes(tgt)) {
        activateEntity(e, 'full', `explicit_skill_target:${tgt}`, 2.8);
      }
    }
  }

  // 2e. 记忆召回实体 0ms 反哺补亮 WorldPack 底卡（涵盖人物、提及、地点与事件弧）
  const memoryMentionedNames = new Set<string>();
  const memoryPlaceArcTerms = new Set<string>();
  for (const m of memReranked.selected) {
    for (const n of m.presentEntities) if (n) memoryMentionedNames.add(n);
    for (const n of m.mentionedEntities) if (n) memoryMentionedNames.add(n);
    for (const loc of m.locations || []) if (loc) memoryPlaceArcTerms.add(loc);
    if (m.arcTag?.trim()) memoryPlaceArcTerms.add(m.arcTag.trim());
  }
  if (memoryMentionedNames.size > 0 || memoryPlaceArcTerms.size > 0) {
    for (const e of eligible) {
      if (isSingleEntityDeceased(e, state)) continue;
      // 严格按契约限定：按记忆人名反哺 full 详卡仅作用于 character 实体，防止非角色 event/secret 误填 mvuNames 提前剧透
      const matchedName =
        e.category === 'character'
          ? [...memoryMentionedNames].find(
              (mn) =>
                mn !== protagonistName &&
                (e.mvuNames.includes(mn) || e.aliases.includes(mn) || e.comment === mn),
            )
          : undefined;
      if (matchedName && !activatedMap.has(e.id)) {
        activateEntity(e, 'full', `memory_backfeed:${matchedName}`, 2.2);
        continue;
      }
      if (!matchedName && memoryPlaceArcTerms.size > 0 && !activatedMap.has(e.id) && e.category !== 'character') {
        const matchedCtx = [...memoryPlaceArcTerms].find(
          (term) =>
            e.comment.includes(term) ||
            e.aliases.some((a) => term.includes(a) || a.includes(term)) ||
            (e.attachedLocations || []).some((loc) => term.includes(loc) || loc.includes(term)),
        );
        if (matchedCtx) {
          activateEntity(e, 'summary', `memory_backfeed_ctx:${matchedCtx}`, 0.65);
        }
      }
    }
  }

  // 仅由最近 1 回正文或本轮行动延续且通过唯一准入裁判的上一回在场人物，才延续进本轮真实在场名单
  const lastTurn = recentTurns[recentTurns.length - 1];
  const recentContinuationSurface = [
    lastTurn ? sanitizeForPrompt(lastTurn.proseText) : '',
    copilotMode ? '' : actionIntent.text,
  ]
    .filter(Boolean)
    .join('\n');
  for (const name of prevPresentEntities) {
    if (!name || name === protagonistName) continue;
    const access = evaluateCharacterPresence(name, state, currentRegion, {
      meta,
      allEntities,
      charEntityByName: entityByMvuName,
      unlockHiddenLore,
      charCanonicalizer,
      worldEntityCanonicalizer,
    });
    if (!access.allowed) continue;
    const ent = entityByMvuName.get(name);
    const terms = [name, ...(ent?.aliases || []).filter((al) => al && al.length >= 2)];
    if (terms.some((t) => recentContinuationSurface.includes(t))) {
      presentHints.add(name);
    }
  }

  // 关联 CSE / 同域直呼分流：全部经唯一准入裁判过滤；阶段/触发器/死亡/退场一概严拒；
  // 仅在场直呼且同域入 presentHints；仅由历史召回或合法但跨区提及的人物只入 cseLinkedNames
  const directActionSurface = copilotMode ? '' : actionIntent.text;
  const activeCueSurface = [
    querySurface,
    ...prevPresentEntities,
    ...memoryMentionedNames,
  ].join('\n');
  const addByCue = (name: string, aliases: string[], wpEnt?: WorldPackEntity) => {
    if (!name || name === protagonistName) return;
    const access = evaluateCharacterPresence(name, state, currentRegion, {
      meta,
      allEntities,
      charEntityByName: entityByMvuName,
      unlockHiddenLore,
      charCanonicalizer,
      worldEntityCanonicalizer,
    });
    if (!access.allowed && access.reason !== 'region_mismatch') return;
    const terms = [name, ...aliases.filter((al) => al && al.length >= 2)];
    const matchDirect = Boolean(directActionSurface) && terms.some((t) => directActionSurface.includes(t));
    const matchAnyCue = terms.some((t) => activeCueSurface.includes(t));
    if (!matchDirect && !matchAnyCue) return;
    if (matchDirect && access.allowed) {
      presentHints.add(name);
    } else {
      cseLinkedNames.add(name);
    }
  };

  for (const e of allEntities) {
    if (e.category !== 'character') continue;
    if (e.activationPolicy !== 'always') continue;
    if (
      !evaluateEntityAccess(e, state, currentRegion, {
        purpose: 'constant',
        meta,
        allEntities,
        unlockHiddenLore,
        charCanonicalizer,
        worldEntityCanonicalizer,
      }).allowed
    ) {
      continue;
    }
    for (const mn of e.mvuNames) {
      addByCue(mn, e.aliases, e);
    }
  }
  for (const [name, c] of Object.entries(state.characters)) {
    if (name === protagonistName || c.status !== '活跃') continue;
    if (c.tier === 'core' || c.tier === 'promoted') {
      const wpEnt = entityByMvuName.get(name);
      addByCue(name, wpEnt?.aliases || [], wpEnt);
    }
  }

  // 2f. 1-hop 强绑定关系 autoPull（0ms 自动拉起核心强绑定搭档/直系亲属，覆盖真实在场与关联展示人物）
  const fullSeedNames = new Set<string>([...presentHints, ...cseLinkedNames]);
  for (const [id, ent] of activatedMap.entries()) {
    if (detailLevelMap.get(id) === 'full') {
      for (const mn of ent.mvuNames) fullSeedNames.add(mn);
    }
  }
  const autoPulls = worldPack.getAutoPullNeighbors([...fullSeedNames], phase, protagonistName, scenarioId);
  for (const pull of autoPulls) {
    if (pull.targetName === protagonistName) continue;
    const isTargetMatch = (e: WorldPackEntity) =>
      !isSingleEntityDeceased(e, state) &&
      (e.mvuNames.includes(pull.targetName) || e.aliases.includes(pull.targetName));
    const targetEnt =
      eligible.find((e) => e.category === 'character' && isTargetMatch(e)) ||
      eligible.find((e) => isTargetMatch(e));
    if (targetEnt && !activatedMap.has(targetEnt.id)) {
      activateEntity(
        targetEnt,
        'full',
        `auto_pull:${pull.relation.fromName}↔${pull.relation.toName}`,
        targetEnt.category === 'character' ? 2.25 : 0.75,
      );
    }
  }

  // 优先保留 full 详卡，按归一化分数截断至最多 32 条（饱和时为 rule/item/event 保留至多 8 席）
  const activatedEntities = selectTopActivatedEntities(
    activatedMap.values(),
    detailLevelMap,
    currentScores,
    32,
  );
  const finalActivatedIds = new Set(activatedEntities.map((e) => e.id));
  const excludedEntityDiagnostics: ExcludedEntityDiagnostic[] = allEntities
    .filter((entity) => !finalActivatedIds.has(entity.id))
    .flatMap((entity) => {
      if (entity.activationPolicy === 'always') {
        const constantAccess = evaluateEntityAccess(entity, state, currentRegion, {
          purpose: 'constant',
          meta,
          allEntities,
          unlockHiddenLore,
          charCanonicalizer,
          worldEntityCanonicalizer,
        });
        if (constantAccess.allowed) return [];
        return [{
          id: entity.id,
          comment: entity.comment,
          category: entity.category,
          channel: 'gate_blocked' as const,
          reason: constantAccess.reason || 'not_activated',
        }];
      }
      const autoEval = evaluateAutoEntityActivation(entity, state, currentRegion, {
        meta,
        allEntities,
        unlockHiddenLore,
        actionText: actionIntent.text,
        charCanonicalizer,
        worldEntityCanonicalizer,
      });
      if (autoEval.access.allowed && entity.directoryVisibility !== 'hidden' && entity.activationPolicy !== 'auto' && !entity.attachedLocations?.length && !autoEval.access.triggersInfo?.hasTriggers) return [];
      const channel: ExcludedEntityDiagnostic['channel'] = !autoEval.access.allowed
        ? 'gate_blocked'
        : entity.directoryVisibility === 'hidden'
          ? 'directory_hidden'
          : 'auto_unmatched';
      const directoryAccess = channel === 'directory_hidden'
        ? evaluateEntityAccess(entity, state, currentRegion, {
            purpose: 'directory',
            meta,
            allEntities,
            unlockHiddenLore,
            charCanonicalizer,
            worldEntityCanonicalizer,
          })
        : undefined;
      return [{
        id: entity.id,
        comment: entity.comment,
        category: entity.category,
        channel,
        reason: directoryAccess && !directoryAccess.allowed ? directoryAccess.reason || 'not_activated' : autoEval.reason || autoEval.access.reason || 'not_activated',
      }];
    })
    .slice(0, 80);
  const entityDetailLevels: Record<string, 'full' | 'summary'> = {};
  for (const e of activatedEntities) {
    entityDetailLevels[e.id] = detailLevelMap.get(e.id) || 'full';
  }

  const entityDiagnostics: TurnInspectEntityDetail[] = eligible
    .filter((e) => finalActivatedIds.has(e.id) || (currentScores[e.id] ?? 0) > 0)
    .map((e) => ({
      id: e.id,
      comment: e.comment,
      category: e.category,
      activated: finalActivatedIds.has(e.id),
      detailLevel: finalActivatedIds.has(e.id) ? entityDetailLevels[e.id] : undefined,
      reason:
        activatedMap.has(e.id) && !finalActivatedIds.has(e.id)
          ? 'capped_over_32'
          : entityReasonMap.get(e.id) || (finalActivatedIds.has(e.id) ? 'activated' : 'below_threshold'),
      score: currentScores[e.id] ?? 0,
      prevScore: prevScores[e.id],
      threshold: entityThresholdMap.get(e.id),
      cardPreview: (e.shortHook || e.card).slice(0, 120),
    }))
    .sort((a, b) => Number(b.activated) - Number(a.activated) || b.score - a.score);

  const mentionedContextNames = Array.from(new Set([...quickFocusEntities, ...memoryMentionedNames]));
  const presentList = [...presentHints];
  const activeRelations = worldPack.getRelationsForNames(presentList, phase, 24, protagonistName, scenarioId);
  const relationsText =
    activeRelations.length > 0
      ? `【本场在场人物结构化关系网（1-hop 联查）】\n${activeRelations
          .map((r) => `- ${r.fromName} ↔ ${r.toName} [${r.relationType}]：${r.description}`)
          .join('\n')}`
      : '';

  const liveRosterText = interpolateProtagonistPlaceholders(
    buildLiveScopedDirectory({
      state,
      meta,
      ageReport,
      allEntities,
      currentRegion,
      unlockHiddenLore,
      charCanonicalizer,
      worldEntityCanonicalizer,
    }),
    protagonistName,
  );

  const epistemicDiag = {
    localBoostedByTerms: 0,
    localProtectedTail24: 0,
    publicBoostedByTerms: 0,
  };
  const epistemicMatrixText = buildEpistemicMatrix(
    state,
    presentList,
    mentionedContextNames,
    stateRelevanceTerms,
    epistemicDiag,
  );
  const stateRelevanceDiagnostics: StateRelevanceDiagnostics = {
    strongTermCount: stateRelevanceTerms.strongBigramSet.size + stateRelevanceTerms.strongExactPhrases.length,
    weakTermCount: stateRelevanceTerms.weakRegionTerms.length,
    recentArcTagsUsed: stateRelevanceTerms.recentArcTagsUsed,
    recalledArcTagsUsed: stateRelevanceTerms.recalledArcTagsUsed,
    recalledLocationsUsed: stateRelevanceTerms.recalledLocationsUsed,
    weakRegionTerms: stateRelevanceTerms.weakRegionTerms,
    localFactsBoostedByTerms: epistemicDiag.localBoostedByTerms,
    localFactsProtectedTail24: epistemicDiag.localProtectedTail24,
    publicFactsBoostedByTerms: epistemicDiag.publicBoostedByTerms,
    openLoopsMatchedByStrongTerms,
    dueOpenLoopsRescued: rescuedDueCount,
  };
  const openLoopsText = buildOpenLoopsText(activeOpenLoops, state.world.elapsedDays);
  const timeLapseCatchupText = buildTimeLapseCatchupText({
    state,
    initialWorld: initialState?.world || state.world,
    currentRegion,
    currentTurnIndex: (prevTurnRecord?.turnIndex ?? 0) + 1,
    presentHints: presentList,
    mentionedContextNames,
    l1Snapshots: headTurnId ? saveStore.getTurnL1SnapshotsForCatchup(headTurnId) : { snapshots: [], recentWindow: [] },
  });

  const liveEntitiesText = renderLiveEntitiesSection({
    activatedEntities,
    entityDetailLevels,
    presentList,
    cseLinkedNames,
    mentionedContextNames,
    state,
    meta,
    unlockHiddenLore,
    currentRegion,
    querySurface,
    protagonistName,
  });

  assembleStep.done(
    `激活 ${activatedEntities.length} 份档案 · 在场 ${presentList.length} 人 · 关系 ${activeRelations.length} 条`,
    entityDiagnostics.filter((e) => e.activated).map((e) => `${e.comment}（${e.reason}）`),
  );

  return {
    ageReport,
    overusedMotifs,
    activatedEntities,
    activatedEntityIds: activatedEntities.map((e) => e.id),
    entityDetailLevels,
    presentCharacterHints: presentList,
    activeRelations,
    activeOpenLoops,
    dueOpenLoops,
    querySurface,
    activeDirectives: evaluatedDirectives.visibleDirectives,
    triggeredOnceDirectiveIds: evaluatedDirectives.triggeredOnceDirectiveIds,
    preTurnResolvedDirectiveIds: evaluatedDirectives.preTurnResolvedDirectiveIds,
    directiveEvaluations: evaluatedDirectives.evaluations,
    storyDirectivesText: evaluatedDirectives.storyDirectivesText,
    customModulesText: evaluatedModules.customModulesText,
    activeCustomModuleIds: evaluatedModules.activeModuleIds,
    recalledMemories: memReranked.selected,
    fullProseByTurnId: memReranked.fullProseByTurnId,
    proseSnippetsByTurnId: memReranked.proseSnippetsByTurnId,
    memoryMethod: memReranked.method,
    memoryRerankMode,
    queryRewriteMode,
    routerProvider: routerProviderKind,
    currentRegion,
    rewrittenQueries: memReranked.rewrittenQueries,
    needsLongTermRecall: memReranked.needsLongTermRecall,
    queryRewriteMs: memReranked.queryRewriteMs,
    memorySearchMs: memReranked.memorySearchMs,
    epistemicMatrixText,
    timeLapseCatchupText,
    mentionedContextNames,
    cseLinkedNames: [...cseLinkedNames],
    stateRelevanceTerms,
    stateRelevanceDiagnostics,
    aliasGroups,
    liveRosterText,
    liveEntitiesText,
    relationsText,
    openLoopsText,
    routingScores: currentScores,
    routingMode,
    entityDiagnostics,
    excludedEntityDiagnostics,
    memoryDiagnostics: memReranked.diagnostics,
    latencyMs: Date.now() - startedAt,
  };
}
