import { computeAgeReport, detectOverusedMotifs, type AgeLineReport } from '../../shared/calendar.js';
import type {
  ActionIntent,
  FloorMemoryRecord,
  LiveWorldState,
  MemoryRerankMode,
  OpenLoopItem,
  QueryRewriteMode,
  RouterProviderKind,
  ScheduledWorldEvent,
  TurnInspectEntityDetail,
  TurnInspectMemoryDetail,
  TurnRecord,
  WorldPackEntity,
  WorldPackMeta,
  WorldPackRelation,
  TextTransformRule,
} from '../../shared/types.js';
import { mergeTextRules, sanitizeProseForPrompt } from '../../shared/text-rules.js';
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
  evaluateCharacterPresence,
  evaluateEntityAccess,
  evaluateEntityTriggers,
  isEntityRegionCompatible,
  isEventResolved,
  isMultiRegionWorldPack,
  isSingleEntityDeceased,
  isSingleEntityInactive,
  matchesTombstone,
  resolveCurrentRegion,
  resolveStickyCurrentRegion,
} from './context/entity-gate.js';
import {
  cleanEntityDisplayName,
  formatSituationalWithDecay,
  renderLiveEntitiesSection,
} from './context/entity-renderer.js';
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
  dueScheduledEvents: ScheduledWorldEvent[];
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
  mentionedContextNames?: string[];
  cseLinkedNames?: string[];
  liveRosterText: string; // Layer 3：L2 单一真源分域活体目录
  liveEntitiesText: string; // Layer 4：三通道激活 + 高/中分二级展开档案
  relationsText: string;
  openLoopsText: string;
  routingScores: Record<string, number>;
  routingMode: 'jev' | 'llm_fast' | 'local_graph_fts' | 'fts_fallback';
  entityDiagnostics: TurnInspectEntityDetail[];
  memoryDiagnostics: TurnInspectMemoryDetail[];
  latencyMs: number;
}

// 实体门控与渲染函数已收口至 src/server/engine/context/{entity-gate,entity-renderer}.ts

export function buildEpistemicMatrix(
  state: LiveWorldState,
  presentHints: string[],
  mentionedContextNames: string[] = [],
): string {
  const privateFacts = state.epistemicFacts.filter((f) => f.visibility === 'private');
  const localFacts = state.epistemicFacts.filter((f) => f.visibility === 'local');
  const publicFacts = state.epistemicFacts.filter((f) => f.visibility === 'public');

  const lines: string[] = ['【本场信息差防火墙（Epistemic Filter · 绝不可穿帮）】'];
  if (privateFacts.length > 0) {
    lines.push(
      `1. 绝对私密（仅主角${state.protagonist.name}本人知晓，任何外部在场角色 100% 不可知情、听见或察觉）：`,
    );
    for (const f of privateFacts) {
      lines.push(`   - ${f.summary}`);
    }
  }
  if (localFacts.length > 0) {
    lines.push(
      '2. 局部知情秘密（按在场/提及相关性全量放行注入，严格按知情名单隔离，不在名单内的在场角色一律蒙在鼓里）：',
    );
    const relevanceNames = Array.from(
      new Set([...presentHints, ...mentionedContextNames].filter((n) => n && n !== state.protagonist.name)),
    );
    const scoredLocal = localFacts.map((f, idx) => {
      let rel = 0;
      for (const n of relevanceNames) {
        if (f.knownBy.includes(n)) rel += 3;
        if (f.summary.includes(n)) rel += 2;
      }
      return { fact: f, rel, idx };
    });
    const relevant = scoredLocal.filter((x) => x.rel > 0).sort((a, b) => b.rel - a.rel || b.idx - a.idx);
    const general = scoredLocal.filter((x) => x.rel === 0).slice(-24);
    const ordered = [...relevant.slice(0, 100), ...general].sort((a, b) => a.idx - b.idx);

    for (const { fact: f } of ordered) {
      const presentKnowers = presentHints.filter((p) => f.knownBy.includes(p));
      const presentBlind = presentHints.filter((p) => !f.knownBy.includes(p) && p !== state.protagonist.name);
      const hint =
        presentHints.length > 0
          ? `（在场知情：${presentKnowers.join('、') || '无'}｜在场不知情：${presentBlind.join('、') || '无'}）`
          : '';
      lines.push(`   - ${f.summary}｜全知情名单：[${f.knownBy.join('、')}]${hint}`);
    }
  }
  if (publicFacts.length > 0) {
    lines.push('3. 公开既定事实：');
    for (const f of publicFacts.slice(-80)) {
      lines.push(`   - ${f.summary}`);
    }
  }
  return lines.join('\n');
}

export function buildOpenLoopsText(openLoops: OpenLoopItem[], currentElapsedDays = 0): string {
  const active = openLoops
    .filter((l) => l.status === 'open' || l.status === 'progressed')
    .slice(-80);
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
    lines.push(
      `- [${kindLabel}${l.status === 'progressed' ? '·推进中' : ''}] ${l.title}${actors ? `（${actors}）` : ''}${dayTag}${due}：${l.detail}${quote}`,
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
}): string {
  const { state, meta, ageReport, allEntities, currentRegion } = params;
  const unlockHiddenLore = Boolean(params.unlockHiddenLore);
  const phase = state.world.phase;

  const lines: string[] = [
    '【最高事实裁决与实时世界账本】以下全部由引擎确定性计算，任何静态设定与此处冲突者无条件以此为准。',
    `当前时空：${state.world.eraDate}（距开局已历 ${ageReport.elapsedYears} 年 / ${state.world.elapsedDays} 天）${state.world.phaseName ? `｜${state.world.phaseName}` : ''}${state.world.scriptState ? `｜局势：${state.world.scriptState}` : ''}｜地点：${state.world.location}${currentRegion ? `（当前大区：${currentRegion}）` : ''}｜天气：${state.world.weather}`,
    `年龄标尺：${ageReport.benchmarksText}`,
  ];
  if (ageReport.generationPrompt) lines.push(ageReport.generationPrompt);

  const meterSegments = meta.meters.map((m) => {
    const val = state.protagonist.meters[m.key] ?? 0;
    return `${m.label}：${val}${m.unit || ''}`;
  });
  const protagonistParts: string[] = [
    `主角${state.protagonist.name}：实龄 ${ageReport.protagonistAge} 岁${ageReport.protagonistAppearanceNote}`,
  ];
  if (state.protagonist.health) protagonistParts.push(`状态：${state.protagonist.health}`);
  if (state.protagonist.rankTitle) protagonistParts.push(`身份：${state.protagonist.rankTitle}`);
  if (meterSegments.length > 0) protagonistParts.push(meterSegments.join('｜'));
  if (state.protagonist.currentFocus) protagonistParts.push(`当前焦点：${state.protagonist.currentFocus}`);
  lines.push(protagonistParts.join('｜'));

  // 永久墓碑集中封锁（整合 tombstones + state.characters 中 status='已故'）
  const tombstoneLines: string[] = [...state.tombstones];
  for (const [name, c] of Object.entries(state.characters)) {
    if (c.status === '已故' && !tombstoneLines.some((t) => matchesTombstone(t, name))) {
      tombstoneLines.push(`${name}（${c.delta || '已故'}）`);
    }
  }
  if (tombstoneLines.length > 0) {
    lines.push('\n【永久墓碑与覆灭名录（已彻底移出活体名录，严禁复活人物或复现已灭势力）】');
    for (const t of tombstoneLines) lines.push(`- [永久退场] ${t}`);
  }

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
  const activeEventLines: string[] = [];

  // 1. 按 WorldPack 实体经唯一准入裁判过滤并融合 LiveWorldState 实时覆盖
  for (const e of allEntities) {
    if (e.category === 'rule' || e.category === 'culture') continue;
    const primaryName = e.mvuNames[0] || cleanEntityDisplayName(e);
    const access = evaluateEntityAccess(e, state, currentRegion, {
      purpose: 'directory',
      meta,
      allEntities,
      unlockHiddenLore,
      characterName: e.category === 'character' ? primaryName : undefined,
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
          liveChar.title ? `名分:${liveChar.title}` : '',
          liveChar.children && liveChar.children !== '未育' ? `子嗣:${liveChar.children}` : '',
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
    } else if (e.category === 'institution' || e.category === 'scene_geo') {
      placeAndInstLines.push(`- ${cleanEntityDisplayName(e)}：${e.shortHook || e.card.slice(0, 28)}`);
    } else if (e.category === 'event') {
      activeEventLines.push(`- ${cleanEntityDisplayName(e)}：${e.shortHook || e.card.slice(0, 28)}`);
    }
  }

  // 2. 补齐 LiveWorldState 中在域/野生晋升/无独立 WorldPack 条目的活跃人物（确保核心同伴与野生 NPC 零漏网）
  for (const [name, c] of Object.entries(state.characters)) {
    if (listedCharNames.has(name)) continue;
    if (c.status !== '活跃') continue;
    if (
      !evaluateCharacterPresence(name, state, currentRegion, {
        meta,
        allEntities,
        charEntityByName: entityByPrimaryName,
        unlockHiddenLore,
      }).allowed
    ) {
      continue;
    }
    listedCharNames.add(name);
    const tag =
      c.tier === 'promoted' ? '[野生晋升]' : c.tier === 'minor' ? '[已建档龙套]' : '';
    const extra = [
      c.location ? `所在:${c.location}` : '',
      c.title ? `名分:${c.title}` : '',
      c.children && c.children !== '未育' ? `子嗣:${c.children}` : '',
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

  lines.push(
    `\n【当前${currentRegion ? `「${currentRegion}」` : '舞台'}分域实时活体目录（单一真源 · 实时同步；已故/远域/未解锁已过滤，请优先复用名录中真实人物与地点，严禁凭空编造冲突身份或跨图瞬移）】`,
  );
  if (livingCharLines.length > 0) {
    lines.push(`▸ 在域活跃人物（${livingCharLines.length}）：\n${livingCharLines.slice(0, 80).join('\n')}`);
  }
  if (placeAndInstLines.length > 0) {
    lines.push(`▸ 在域据点与机构（${placeAndInstLines.length}）：\n${placeAndInstLines.slice(0, 40).join('\n')}`);
  }
  if (activeEventLines.length > 0) {
    lines.push(`▸ 在域未结线索（${activeEventLines.length}）：\n${activeEventLines.slice(0, 24).join('\n')}`);
  }

  // ==================== 三原子世界状态：buckets + lists + historyDeviations ====================
  for (const bucketDef of meta.buckets) {
    const entries = Object.entries(state.buckets[bucketDef.key] || {});
    if (entries.length === 0) continue;
    lines.push(`\n【${bucketDef.label}】`);
    for (const [k, v] of entries) {
      lines.push(`- ${k}：${v}`);
    }
  }

  const stateLists = state.lists || {};
  const listLabelMap = new Map((meta.lists || []).map((l) => [l.key, l.label]));
  const allListKeys = Array.from(new Set([...(meta.lists || []).map((l) => l.key), ...Object.keys(stateLists)]));
  for (const lKey of allListKeys) {
    const items = stateLists[lKey] || [];
    if (items.length === 0) continue;
    const label = listLabelMap.get(lKey) || lKey;
    lines.push(`\n【${label}】`);
    for (const item of items) {
      const countStr = item.count !== undefined ? ` ×${item.count}` : '';
      const tagStr = item.tag ? ` [${item.tag}]` : '';
      lines.push(`- ${item.name}${countStr}${tagStr}${item.detail ? `：${item.detail}` : ''}`);
    }
  }

  if (state.historyDeviations.length > 0) {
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
  /** 可选外部中止信号 */
  signal?: AbortSignal;
  /** 步骤追踪器（实时进度 / 日志 / 透视镜流程页）；脚本调用可省略 */
  trace?: TurnTrace;
}): Promise<CompiledTurnContext> {
  const startedAt = Date.now();
  const trace = params.trace ?? TurnTrace.silent();
  const { worldPack, meta, saveStore, state, lineageTurns, actionIntent, l1WindowTurnIds } = params;
  const copilotMode = params.mode === 'copilot';
  const unlockHiddenLore = copilotMode && Boolean(params.unlockHiddenLore);
  const copilotForceFullRecall = copilotMode && params.deepPass0 !== false;
  const effectiveRules = params.textRules ?? mergeTextRules(getGlobalTextRules(), meta.textRules);
  const sanitizeForPrompt = (text: string) => sanitizeProseForPrompt(text, effectiveRules);
  const retrievalCfg = getEngineConfig().retrieval;
  const memoryRerankMode = params.memoryRerankModeOverride ?? retrievalCfg.memoryRerankMode;
  const queryRewriteMode = params.queryRewriteModeOverride ?? retrievalCfg.queryRewriteMode;
  const routerProviderKind = params.routerProviderOverride ?? retrievalCfg.routerProvider;

  const ageReport = computeAgeReport(state, meta.calendarConfig);
  const recentTurns = lineageTurns.slice(-4);
  const recentProses = recentTurns.map((t) => sanitizeForPrompt(t.proseText));
  const overusedMotifs = detectOverusedMotifs(recentProses, meta.styleFingerprint.actionRepeatBlacklist);

  const activeOpenLoops = state.openLoops
    .filter((l) => l.status === 'open' || l.status === 'progressed')
    .slice(-80);

  const dueOpenLoops = activeOpenLoops.filter(
    (l) => l.triggerAfterDay !== undefined && state.world.elapsedDays >= l.triggerAfterDay,
  );

  const phase = state.world.phase;
  const allEntities = worldPack.listEntities();
  const prevTurnRecord = lineageTurns[lineageTurns.length - 1];
  const headTurnId = prevTurnRecord?.id || '';
  const locationHistory = headTurnId ? saveStore.getLineageLocationHistory(headTurnId) : [];
  let initLocation = '';
  try {
    initLocation = saveStore.getInitialState()?.world?.location || '';
  } catch {
    initLocation = '';
  }
  const regionResolved = resolveStickyCurrentRegion({
    currentLocation: state.world.location,
    meta,
    allEntities,
    locationHistory,
    initialLocation: initLocation,
  });
  const currentRegion = regionResolved.region;
  if (regionResolved.stickyFallback) {
    trace.addNotice({
      level: 'warn',
      stage: 'Pass 0 · 大区投影',
      title: `当前地点「${state.world.location}」未登记大区，已粘性沿用上一已知大区「${currentRegion}」`,
    });
  }

  const dueScheduledEvents = (meta.scheduledEvents || []).filter(
    (ev) =>
      state.world.elapsedDays >= ev.triggerAfterDay &&
      (!ev.minPhase || phase >= ev.minPhase) &&
      (!ev.region || !currentRegion || ev.region === '通用' || ev.region === currentRegion),
  );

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
    (e) => !(e.constant || e.activationPolicy === 'always'),
  );
  const eligible: WorldPackEntity[] = [];
  const autoTriggeredIds = new Set<string>();

  for (const e of rawPhaseNonConstant) {
    const access = evaluateEntityAccess(e, state, currentRegion, {
      purpose: 'semantic_pool',
      meta,
      allEntities,
      unlockHiddenLore,
    });
    if (!access.allowed) continue;
    eligible.push(e);
    if (
      !unlockHiddenLore &&
      e.activationPolicy === 'auto' &&
      access.triggersInfo?.hasTriggers &&
      access.triggersInfo.matched
    ) {
      autoTriggeredIds.add(e.id);
    }
  }

  const prevTurnId = prevTurnRecord?.id;
  // 外置大脑不沿用主笔上一回的实体路由惯性，避免旧正文尾压过戏外提问
  const prevScores = copilotMode || !prevTurnId ? {} : saveStore.getRoutingScores(prevTurnId);
  const sceneMap = meta.sceneChoicesByPhase[String(phase)] || {};

  // 仅向语义路由器提交 semantic 实体（auto/always 不浪费路由题数）
  const semanticCandidates = eligible.filter((e) => (e.activationPolicy ?? 'semantic') !== 'auto');

  const quickFocusEntities = Object.keys(state.characters).filter((name) => querySurface.includes(name));
  if (actionIntent.explicitSkill?.targetName) {
    quickFocusEntities.push(actionIntent.explicitSkill.targetName);
  }
  const prevFloorMemory =
    prevTurnRecord && prevTurnRecord.turnIndex > 0
      ? saveStore.getFloorMemoryByTurnId(prevTurnRecord.id)
      : null;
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
        .slice(0, 8)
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
          { ftsPriorityText: ftsPrioritySurface },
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
          { rrfRank: c.rrfRank, rrfScore: c.rrfScore, proseFtsRank: c.proseFtsRank },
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
        const sa = diagByTurnId.get(a.turnId)?.jevScore ?? 0;
        const sb = diagByTurnId.get(b.turnId)?.jevScore ?? 0;
        if (sb !== sa) return sb - sa;
        return b.turnIndex - a.turnIndex;
      });
      const highConfidence = rankedForFull.filter((m, idx) => {
        const sc = diagByTurnId.get(m.turnId)?.jevScore;
        return (sc !== undefined ? sc >= 0.75 : true) || idx < Math.min(3, fullCap);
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

    for (const d of baseDiagnostics) {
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
  const presentHints = new Set<string>([meta.protagonistName]);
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
    const liveChar = state.characters[name];
    if (liveChar?.location) {
      const dynRegion = resolveCurrentRegion(liveChar.location, meta, allEntities);
      if (dynRegion) return dynRegion === currentRegion;
    }
    const ent = entityByMvuName.get(name);
    if (!ent) return true;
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
    if (isSingleEntityDeceased(e, state)) continue;
    // 2a. 驻地挂载 attachedLocations
    const matchedLoc = (e.attachedLocations || []).find((loc) => loc && locationSurface.includes(loc));
    if (matchedLoc) {
      activateEntity(e, 'full', `attached_location:${matchedLoc}`, e.category === 'character' ? 2.4 : 0.85);
      if (e.category === 'character') addLivingHints(e);
    }
    // 2b. activationPolicy='auto' 且满足 4 项平铺 triggers
    if (autoTriggeredIds.has(e.id)) {
      activateEntity(e, 'full', 'auto_trigger_matched', e.category === 'character' ? 2.3 : 0.82);
      if (e.category === 'character') addLivingHints(e);
    }
  }

  // 2c. 活跃 Open Loops 联动（到期未决或本轮提及的未决事项关联主体）
  const relevantLoopNames = new Set<string>();
  for (const l of activeOpenLoops) {
    const isDue = l.triggerAfterDay !== undefined && state.world.elapsedDays >= l.triggerAfterDay;
    const isMentioned = actionIntent.text.includes(l.title.slice(0, 4)) || (l.counterparty && actionIntent.text.includes(l.counterparty));
    if (isDue || isMentioned) {
      if (l.owner && l.owner !== meta.protagonistName) relevantLoopNames.add(l.owner);
      if (l.counterparty && l.counterparty !== meta.protagonistName) relevantLoopNames.add(l.counterparty);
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
    } else if (e.category !== 'scene_geo') {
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
                mn !== meta.protagonistName &&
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
    if (!name || name === meta.protagonistName) continue;
    const access = evaluateCharacterPresence(name, state, currentRegion, {
      meta,
      allEntities,
      charEntityByName: entityByMvuName,
      unlockHiddenLore,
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
    if (!name || name === meta.protagonistName) return;
    const access = evaluateCharacterPresence(name, state, currentRegion, {
      meta,
      allEntities,
      charEntityByName: entityByMvuName,
      unlockHiddenLore,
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

  if (meta.companionName && state.characters[meta.companionName]?.status === '活跃') {
    const compEnt = entityByMvuName.get(meta.companionName);
    addByCue(meta.companionName, compEnt?.aliases || [], compEnt);
  }
  for (const e of allEntities) {
    if (e.category !== 'character') continue;
    if (e.activationPolicy !== 'always' && !e.constant) continue;
    if (
      !evaluateEntityAccess(e, state, currentRegion, {
        purpose: 'constant',
        meta,
        allEntities,
        unlockHiddenLore,
      }).allowed
    ) {
      continue;
    }
    for (const mn of e.mvuNames) {
      addByCue(mn, e.aliases, e);
    }
  }
  for (const [name, c] of Object.entries(state.characters)) {
    if (name === meta.protagonistName || c.status !== '活跃') continue;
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
  const autoPulls = worldPack.getAutoPullNeighbors([...fullSeedNames], phase);
  for (const pull of autoPulls) {
    if (pull.targetName === meta.protagonistName) continue;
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

  // 优先保留 full 详卡，放宽至最多激活 32 条，支撑群像与多线大场面
  const activatedEntities = [...activatedMap.values()]
    .sort((a, b) => {
      const la = detailLevelMap.get(a.id) === 'full' ? 1 : 0;
      const lb = detailLevelMap.get(b.id) === 'full' ? 1 : 0;
      if (la !== lb) return lb - la;
      return (currentScores[b.id] || 0) - (currentScores[a.id] || 0);
    })
    .slice(0, 32);
  const finalActivatedIds = new Set(activatedEntities.map((e) => e.id));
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
  const activeRelations = worldPack.getRelationsForNames(presentList, phase, 24);
  const relationsText =
    activeRelations.length > 0
      ? `【本场在场人物结构化关系网（1-hop 联查）】\n${activeRelations
          .map((r) => `- ${r.fromName} ↔ ${r.toName} [${r.relationType}]：${r.description}`)
          .join('\n')}`
      : '';

  const liveRosterText = buildLiveScopedDirectory({
    state,
    meta,
    ageReport,
    allEntities,
    currentRegion,
    unlockHiddenLore,
  });

  const epistemicMatrixText = buildEpistemicMatrix(state, presentList, mentionedContextNames);
  const openLoopsText = buildOpenLoopsText(activeOpenLoops, state.world.elapsedDays);

  const liveEntitiesText = renderLiveEntitiesSection({
    activatedEntities,
    entityDetailLevels,
    presentList,
    cseLinkedNames,
    mentionedContextNames,
    state,
    meta,
    unlockHiddenLore,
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
    dueScheduledEvents,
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
    mentionedContextNames,
    cseLinkedNames: [...cseLinkedNames],
    liveRosterText,
    liveEntitiesText,
    relationsText,
    openLoopsText,
    routingScores: currentScores,
    routingMode,
    entityDiagnostics,
    memoryDiagnostics: memReranked.diagnostics,
    latencyMs: Date.now() - startedAt,
  };
}
