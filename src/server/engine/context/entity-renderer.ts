import type {
  DirectorBeatSheet,
  LiveWorldState,
  TurnInspectEntityDetail,
  WorldEntityLiveState,
  WorldPackEntity,
  WorldPackMeta,
} from '../../../shared/types.js';
import {
  cleanEntityDisplayName,
  makeWorldEntityKey,
  matchesTombstone,
  resolveMeterDefault,
  resolveWorldCapabilities,
  STATIC_TO_WORLD_ENTITY_KIND,
} from '../../../shared/world-capabilities.js';
import { interpolateProtagonistPlaceholders } from '../../../shared/protagonist-placeholders.js';
import type { WorldPackStore } from '../../db/worldpack.js';
import {
  buildEpistemicMatrix,
  type CompiledTurnContext,
} from '../pass0-compiler.js';
import {
  evaluateCharacterPresence,
  evaluateEntityAccess,
  normalizeRegionName,
} from './entity-gate.js';

export { cleanEntityDisplayName };

export function formatSituationalWithDecay(
  cse: { situational?: string; situationalUpdatedDay?: number } | undefined,
  currentElapsedDays: number,
  mode: 'directory' | 'full',
): string {
  const raw = (cse?.situational || '').trim();
  if (!raw || raw === '常态' || raw === '暂无偏离') {
    return mode === 'directory' ? '' : raw || '常态';
  }
  const updatedDay = cse?.situationalUpdatedDay;
  if (updatedDay !== undefined && currentElapsedDays >= updatedDay) {
    const diff = currentElapsedDays - updatedDay;
    if (diff >= 30) {
      return mode === 'directory' ? '' : `(${diff}日前旧况，请按当下情境自然衔接) ${raw}`;
    }
    if (diff >= 7) {
      return `[${diff}日前旧况] ${raw}`;
    }
  }
  return raw;
}

export function renderCharacterLiveCseBlock(
  name: string,
  state: LiveWorldState,
  presentHints: string[],
  mentionedContextNames: string[] = [],
): string[] {
  const overlays: string[] = [];
  const live = state.characters[name];
  if (live) {
    if (live.status === '已故') {
      overlays.push(`【实时生死覆盖·严禁复活】${name}：已故（${live.delta}）`);
    } else {
      const locSeg = live.location ? `｜所在：${live.location}` : '';
      overlays.push(`【本档实时状态】${name}｜状态：${live.status}｜身份：${live.role}${locSeg}｜异变：${live.delta}`);
      if (live.cse) {
        const sitText = formatSituationalWithDecay(live.cse, state.world.elapsedDays, 'full');
        overlays.push(
          `  · CSE核心人格：${live.cse.core}\n  · CSE长期倾向：${live.cse.adaptive}\n  · CSE当下情境：${sitText}`,
        );
      }
      const stances = Object.values(live.directedStances || {}).filter(
        (s) =>
          s.toward === state.protagonist.name ||
          presentHints.includes(s.toward) ||
          mentionedContextNames.includes(s.toward),
      );
      if (stances.length > 0) {
        overlays.push(
          `  · 单向态度：${stances
            .map((s) => `对${s.toward}[${s.visibility}]：${s.stance}${s.quote ? `（原话：“${s.quote}”）` : ''}`)
            .join('；')}`,
        );
      }
      if (live.cseHistory.length > 0) {
        const recentHist = live.cseHistory.slice(-8);
        overlays.push(
          `  · 近期心态演变：${recentHist
            .map(
              (h) =>
                `${h.toward ? `[对${h.toward}]` : `[${h.layer}]`}${h.before ? `${h.before}→` : ''}${h.after}${h.quote ? `（“${h.quote}”）` : ''}`,
            )
            .join('；')}`,
        );
      }
    }
  } else {
    const tomb = state.tombstones.find((t) => matchesTombstone(t, name));
    if (tomb) {
      overlays.push(`【永久墓碑·严禁复活】${tomb}`);
    }
  }
  return overlays;
}

function findMatchingWorldEntity(
  entity: WorldPackEntity,
  state: LiveWorldState,
): WorldEntityLiveState | undefined {
  const kind = STATIC_TO_WORLD_ENTITY_KIND[entity.category];
  if (!kind) return undefined;
  const worldEntities = state.worldEntities || {};
  const displayName = cleanEntityDisplayName(entity);
  const direct = worldEntities[makeWorldEntityKey(kind, displayName)];
  if (direct) return direct;
  const candidates = new Set([
    displayName,
    ...entity.mvuNames,
    ...entity.aliases,
  ].filter(Boolean));
  for (const we of Object.values(worldEntities)) {
    if (we.kind === kind && candidates.has(we.name)) {
      return we;
    }
  }
  return undefined;
}

function renderWorldEntityLiveOverlay(
  entity: WorldPackEntity,
  state: LiveWorldState,
  meta?: WorldPackMeta,
): string[] {
  const we = findMatchingWorldEntity(entity, state);
  if (!we) return [];
  const caps = resolveWorldCapabilities(meta);
  const lines: string[] = [];
  const statusTag =
    we.status === 'active'
      ? we.kind === 'rule'
        ? '生效中'
        : '活跃'
      : we.status === 'destroyed'
        ? '已摧毁·严禁当成仍完好使用'
        : we.status === 'consumed'
          ? '已消耗'
          : we.status === 'lost'
            ? '已失踪'
            : we.status === 'sealed'
              ? '已封印'
              : '已归档';
  const extras: string[] = [];
  if (caps.regions && we.region) extras.push(`域:${we.region}`);
  if (we.owner) extras.push(`归属:${we.owner}`);
  if (we.count !== undefined) extras.push(`数量:${we.count}`);
  const extraStr = extras.length > 0 ? `（${extras.join('，')}）` : '';
  lines.push(`[本档动态状态:${statusTag}] ${we.name}${extraStr}：${we.summary}`);
  if (we.detail?.trim() && we.detail.trim() !== we.summary.trim()) {
    lines.push(`  · 实时细则：${we.detail.trim()}`);
  }
  if (we.kind === 'faction' && caps.factionMetrics && meta?.factionMetrics?.length) {
    const metricParts = meta.factionMetrics
      .filter((m) => m.showInPrompt !== false)
      .map((m) => {
        const val = we.metrics?.[m.key] ?? resolveMeterDefault(m);
        return `${m.label}:${val}${m.unit || ''}`;
      });
    if (metricParts.length > 0) {
      lines.push(`  · 势力数值：${metricParts.join('｜')}`);
    }
  }
  return lines;
}

function renderCharacterMetricsInline(
  charName: string,
  state: LiveWorldState,
  meta?: WorldPackMeta,
): string {
  const caps = resolveWorldCapabilities(meta);
  if (!caps.characterMetrics || !meta?.characterMetrics?.length) return '';
  const ch = state.characters[charName];
  if (!ch || !ch.metrics) return '';
  const parts = meta.characterMetrics
    .filter((m) => m.showInPrompt !== false)
    .map((m) => {
      const val = ch.metrics?.[m.key] ?? resolveMeterDefault(m);
      return `${m.label}:${val}${m.unit || ''}`;
    });
  return parts.length > 0 ? `｜数值:[${parts.join(',')}]` : '';
}

export function renderFullEntityCard(
  entity: WorldPackEntity,
  state: LiveWorldState,
  presentHints: string[],
  mentionedContextNames: string[] = [],
  unlockHiddenLore = false,
  meta?: WorldPackMeta,
  protagonistName?: string,
): string {
  const resolvedProtagonistName =
    protagonistName?.trim() || state.protagonist.name?.trim() || meta?.protagonistName?.trim() || '';
  const overlays: string[] = [];
  let deceased = false;

  if (entity.category === 'character') {
    for (const name of entity.mvuNames) {
      const lines = renderCharacterLiveCseBlock(name, state, presentHints, mentionedContextNames);
      if (lines.some((l) => l.includes('严禁复活'))) deceased = true;
      const metricStr = renderCharacterMetricsInline(name, state, meta);
      if (metricStr && lines.length > 0) {
        lines[0] = `${lines[0]}${metricStr}`;
      }
      overlays.push(...lines);
    }
  } else {
    overlays.push(...renderWorldEntityLiveOverlay(entity, state, meta));
  }

  const caps = resolveWorldCapabilities(meta);
  const phaseHints =
    caps.referenceTimeline && !deceased && entity.canonArcHints && entity.canonArcHints.length > 0
      ? entity.canonArcHints.filter((h) => unlockHiddenLore || h.minPhase <= state.world.phase)
      : [];
  const hintBlock =
    phaseHints.length > 0
      ? `\n〔${
          unlockHiddenLore
            ? '考据天眼·未解锁设定/原著旧轨参考（必须显式标注，严禁与已发生事实混淆）'
            : '当前阶段旧剧本参考轨·非既定结局，以本档实时状态与玩家改写为准'
        }〕\n${phaseHints.map((h) => `- ${h.note}`).join('\n')}`
      : '';

  const anchorNote = entity.physiologyAnchor ? `｜生理锚点：${entity.physiologyAnchor}` : '';
  const header = `### ${entity.comment}${anchorNote}`;
  const overlayBlock =
    overlays.length > 0
      ? `${overlays.join('\n')}\n〔注：以下静态底卡仅作出身/背景基线参考，凡当前身份、状态与生死一律无条件以上方实时状态为准，严禁沿用旧阶段头衔或关系描述〕\n`
      : '';
  return interpolateProtagonistPlaceholders(`${header}\n${overlayBlock}${entity.content}${hintBlock}`, resolvedProtagonistName);
}

export function renderConstantLore(entities: WorldPackEntity[], protagonistName?: string): string {
  const name = typeof protagonistName === 'string' ? protagonistName.trim() : '';
  const rendered = [...entities]
    .sort((a, b) => b.priority - a.priority || a.id.localeCompare(b.id))
    .map((e) => `### ${e.comment}\n${e.content}`)
    .join('\n\n');
  return name ? interpolateProtagonistPlaceholders(rendered, name) : rendered;
}

export function renderSummaryEntityCard(
  entity: WorldPackEntity,
  state: LiveWorldState,
  meta?: WorldPackMeta,
  protagonistName?: string,
): string {
  const resolvedProtagonistName =
    protagonistName?.trim() || state.protagonist.name?.trim() || meta?.protagonistName?.trim() || '';
  const liveParts: string[] = [];
  if (entity.category === 'character') {
    for (const name of entity.mvuNames) {
      const live = state.characters[name];
      if (live) {
        if (live.status === '已故') {
          liveParts.push(`[已故·严禁复活] ${name}（${live.delta}）`);
        } else {
          const sit = formatSituationalWithDecay(live.cse, state.world.elapsedDays, 'directory') || live.attitude;
          const locSeg = live.location ? `｜所在:${live.location}` : '';
          const metricStr = renderCharacterMetricsInline(name, state, meta);
          liveParts.push(`[${live.status}] ${name}：${live.role}${locSeg}${metricStr}｜当下：${sit}`);
        }
      }
    }
  } else {
    liveParts.push(...renderWorldEntityLiveOverlay(entity, state, meta));
  }
  const anchorNote = entity.physiologyAnchor ? `（${entity.physiologyAnchor}）` : '';
  const liveLine = liveParts.length > 0 ? `\n  · 实时态：${liveParts.join('；')}` : '';
  return interpolateProtagonistPlaceholders(
    `- **${cleanEntityDisplayName(entity)}**${anchorNote}：${entity.card}${liveLine}`,
    resolvedProtagonistName,
  );
}

const RESERVED_WORLD_ENTITY_CATEGORIES = new Set<WorldPackEntity['category']>([
  'rule',
  'item',
  'event',
]);

/**
 * 归一化人物（满分~3.0）与非人物（满分~1.0）评分后按 Top-N 截断，
 * 并在饱和时为 rule/item/event 等高优先级设定预留至多 8 席配额。
 */
export function selectTopActivatedEntities(
  candidates: Iterable<WorldPackEntity>,
  detailLevels: Map<string, 'full' | 'summary'> | Record<string, 'full' | 'summary'>,
  routingScores: Record<string, number>,
  maxCount = 32,
): WorldPackEntity[] {
  const getLevel = (id: string): 'full' | 'summary' =>
    detailLevels instanceof Map
      ? detailLevels.get(id) || 'summary'
      : detailLevels[id] || 'summary';
  const normalizedScore = (e: WorldPackEntity): number => {
    const raw = routingScores[e.id] || 0;
    if (e.category === 'character') {
      return Math.min(1, Math.max(0, raw / 3));
    }
    return Math.min(1, Math.max(0, raw));
  };
  const cmp = (a: WorldPackEntity, b: WorldPackEntity): number => {
    const la = getLevel(a.id) === 'full' ? 1 : 0;
    const lb = getLevel(b.id) === 'full' ? 1 : 0;
    if (la !== lb) return lb - la;
    const diff = normalizedScore(b) - normalizedScore(a);
    if (Math.abs(diff) > 1e-6) return diff;
    return (routingScores[b.id] || 0) - (routingScores[a.id] || 0);
  };

  const list = [...candidates];
  if (list.length <= maxCount) {
    return list.sort(cmp);
  }

  const sortedAll = [...list].sort(cmp);
  const reservedPool = sortedAll
    .filter((e) => RESERVED_WORLD_ENTITY_CATEGORIES.has(e.category))
    .slice(0, Math.min(8, maxCount));
  const selectedIds = new Set(reservedPool.map((e) => e.id));
  const selected: WorldPackEntity[] = [...reservedPool];

  for (const e of sortedAll) {
    if (selected.length >= maxCount) break;
    if (selectedIds.has(e.id)) continue;
    selectedIds.add(e.id);
    selected.push(e);
  }

  return selected.sort(cmp);
}

/**
 * 唯一实体档案正文渲染函数（P0 与 Deep Cast Sync 共同消费，彻底消除字符串补丁拼接与 directedStances 遗漏）。
 */
export function renderLiveEntitiesSection(params: {
  activatedEntities: WorldPackEntity[];
  entityDetailLevels: Record<string, 'full' | 'summary'>;
  presentList: string[];
  cseLinkedNames: Iterable<string>;
  mentionedContextNames: string[];
  state: LiveWorldState;
  meta: WorldPackMeta;
  unlockHiddenLore?: boolean;
  currentRegion?: string;
  querySurface?: string;
  protagonistName?: string;
}): string {
  const {
    activatedEntities,
    entityDetailLevels,
    presentList,
    cseLinkedNames,
    mentionedContextNames,
    state,
    meta,
    unlockHiddenLore = false,
    currentRegion,
    querySurface = '',
    protagonistName,
  } = params;
  const resolvedProtagonistName =
    protagonistName?.trim() || state.protagonist.name?.trim() || meta.protagonistName?.trim() || '';

  const caps = resolveWorldCapabilities(meta);
  const fullEntities = activatedEntities.filter((e) => entityDetailLevels[e.id] === 'full');
  const summaryEntities = activatedEntities.filter((e) => entityDetailLevels[e.id] === 'summary');
  const activatedCharNames = new Set(activatedEntities.flatMap((e) => e.mvuNames));
  const coveredFullWorldKeys = new Set<string>();
  for (const e of fullEntities) {
    const kind = STATIC_TO_WORLD_ENTITY_KIND[e.category];
    if (kind) {
      coveredFullWorldKeys.add(makeWorldEntityKey(kind, cleanEntityDisplayName(e)));
    }
  }

  const entitySections: string[] = [];

  const alwaysLiveOverlayNames = new Set<string>();
  for (const name of new Set([...presentList, ...cseLinkedNames])) {
    if (name === (state.protagonist.name.trim() || meta.protagonistName)) continue;
    const ch = state.characters[name];
    if (!ch || ch.status === '未登场') continue;
    if (!activatedCharNames.has(name)) {
      alwaysLiveOverlayNames.add(name);
    }
  }
  if (alwaysLiveOverlayNames.size > 0) {
    const blocks = [...alwaysLiveOverlayNames]
      .map((name) => renderCharacterLiveCseBlock(name, state, presentList, mentionedContextNames).join('\n'))
      .filter(Boolean);
    if (blocks.length > 0) {
      entitySections.push(`【常驻核心与活跃晋升人物本档实时 CSE 覆盖】\n${blocks.join('\n\n')}`);
    }
  }

  if (fullEntities.length > 0) {
    entitySections.push(
      fullEntities
        .map((e) =>
          renderFullEntityCard(
            e,
            state,
            presentList,
            mentionedContextNames,
            unlockHiddenLore,
            meta,
            resolvedProtagonistName,
          ),
        )
        .join('\n\n'),
    );
  }
  if (summaryEntities.length > 0) {
    entitySections.push(
      `【本场关联实体速览摘要（中分关联 · 精简卡 + 实时态）】\n${summaryEntities
        .map((e) => renderSummaryEntityCard(e, state, meta, resolvedProtagonistName))
        .join('\n')}`,
    );
  }

  // 动态/当前地域生效规则（rule）与被提及的涌现世界实体全貌补充展开
  const normCurrRegion = normalizeRegionName(currentRegion, meta);
  const dynamicExpandLines: string[] = [];
  const presentOrMentioned = new Set([...presentList, ...mentionedContextNames]);
  if (caps.worldEntitiesEnabled) {
    for (const [key, we] of Object.entries(state.worldEntities || {})) {
      if (we.status !== 'active' || coveredFullWorldKeys.has(key)) continue;
      if (!caps.worldEntityKinds.has(we.kind)) continue;
      const normWeReg = we.region && we.region !== '通用' ? normalizeRegionName(we.region, meta) : '';
      const isCurrentRegionRule =
        we.kind === 'rule' &&
        caps.worldEntityKinds.has('rule') &&
        Boolean(we.detail?.trim()) &&
        (!normWeReg || !normCurrRegion || normWeReg === normCurrRegion);
      const isRelevantEmergent =
        Boolean(we.detail?.trim()) &&
        (we.owner === (state.protagonist.name.trim() || meta.protagonistName) ||
          presentOrMentioned.has(we.name) ||
          (querySurface && we.name.length >= 2 && querySurface.includes(we.name)));
      if (!isCurrentRegionRule && !isRelevantEmergent) continue;
      const scopeNotes: string[] = [];
      if (caps.regions && we.region) scopeNotes.push(`域:${we.region}`);
      if (we.owner) scopeNotes.push(`归属:${we.owner}`);
      if (we.count !== undefined) scopeNotes.push(`数量:${we.count}`);
      const scopeStr = scopeNotes.length > 0 ? `（${scopeNotes.join('，')}）` : '';
      dynamicExpandLines.push(
        `- [${we.kind}] **${we.name}**${scopeStr}：${we.summary}\n  详情：${we.detail!.trim()}`,
      );
    }
  }
  if (dynamicExpandLines.length > 0) {
    entitySections.push(`【当前生效动态规则与涌现设定全貌】\n${dynamicExpandLines.join('\n')}`);
  }

  return entitySections.length > 0
    ? interpolateProtagonistPlaceholders(entitySections.join('\n\n'), resolvedProtagonistName)
    : '（本轮无额外动态档案展开，沿用常驻核心设定与上方当前分域活体目录即可）';
}

const DETERMINISTIC_KEEP_PREFIXES = [
  'attached_location:',
  'auto_trigger_matched',
  'explicit_skill_target:',
  'memory_backfeed:',
  'open_loop:',
  'auto_pull:',
];

function isDeterministicKeepReason(reason: string | undefined): boolean {
  if (!reason) return false;
  return DETERMINISTIC_KEEP_PREFIXES.some((prefix) => reason.startsWith(prefix));
}

/**
 * 深谋导演 Cast 全集同步核（彻底替代散落手写 sync 与 supplementLiveEntitiesForPresentNames）：
 * 1. 对深谋 presentCharacters 二次过唯一准入裁判（防任何旁路漏网）；
 * 2. 新增/升级在场角色为 full（含路由分下限 2.2 与 deep_director_cast 诊断）；
 * 3. 被移出的非刚需 P0 角色同步移除并清零 routingScores（杜绝下一回滞后回拉）；
 * 4. 重算 activeRelations / epistemicMatrixText，并用最新集合重跑 renderLiveEntitiesSection（同步更新 directedStances），
 *    保证主笔 Prompt、Inspector 快照与 turn_routing_cache 100% 一致。
 */
export function reconcileDeepDirectorCast(params: {
  compiled: CompiledTurnContext;
  directorSheet: DirectorBeatSheet;
  worldPack: Pick<WorldPackStore, 'getRelationsForNames'>;
  allEntities: WorldPackEntity[];
  state: LiveWorldState;
  meta: WorldPackMeta;
  scenarioId?: string;
  unlockHiddenLore?: boolean;
}): CompiledTurnContext {
  const { compiled, directorSheet, worldPack, allEntities, state, meta, scenarioId, unlockHiddenLore = false } = params;
  if (directorSheet.generatedBy !== 'deep_director') {
    return compiled;
  }

  const charEntByName = new Map<string, WorldPackEntity>();
  for (const e of allEntities) {
    if (e.category !== 'character') continue;
    for (const mn of e.mvuNames) {
      if (mn && !charEntByName.has(mn)) charEntByName.set(mn, e);
    }
  }

  const rawP1 = Array.isArray(directorSheet.presentCharacters) ? directorSheet.presentCharacters : [];
  const validP1: string[] = [];
  const seenP1 = new Set<string>();
  for (const rawName of rawP1) {
    const clean = (rawName || '').trim();
    if (!clean || seenP1.has(clean)) continue;
    const access = evaluateCharacterPresence(clean, state, compiled.currentRegion, {
      meta,
      allEntities,
      charEntityByName: charEntByName,
      unlockHiddenLore,
    });
    if (!access.allowed) continue;
    seenP1.add(clean);
    validP1.push(clean);
  }
  const p1List = validP1.length > 0 ? validP1 : [...compiled.presentCharacterHints];
  const p1Set = new Set(p1List);
  const p0Set = new Set(compiled.presentCharacterHints);
  const sameSet =
    p1List.length === compiled.presentCharacterHints.length && p1List.every((n) => p0Set.has(n));
  const hasInvalidActivatedCharacter = compiled.activatedEntities.some((ent) => {
    if (ent.category !== 'character') return false;
    const names = ent.entityScope === 'group'
      ? [...ent.mvuNames, ...ent.aliases]
      : ent.mvuNames.length > 0
        ? ent.mvuNames
        : ent.aliases.slice(0, 1);
    return !names.some((name) => evaluateCharacterPresence(name, state, compiled.currentRegion, {
      meta,
      allEntities,
      charEntityByName: charEntByName,
      unlockHiddenLore,
    }).allowed);
  });

  // 检查是否即使集合一致，也有在场角色在 P0 仍为 summary/未激活（如深谋保留但之前仅为 summary）
  const needsUpgradeCheck = p1List.some((name) => {
    if (name === (state.protagonist.name.trim() || meta.protagonistName)) return false;
    const ent = allEntities.find(
      (e) =>
        e.category === 'character' &&
        !(e.activationPolicy === 'always') &&
        (e.mvuNames.includes(name) || e.aliases.includes(name)),
    );
    return Boolean(ent && compiled.entityDetailLevels[ent.id] !== 'full');
  });

  if (sameSet && !needsUpgradeCheck && !hasInvalidActivatedCharacter) {
    return compiled;
  }

  const activatedMap = new Map<string, WorldPackEntity>(
    compiled.activatedEntities.map((e) => [e.id, e]),
  );
  const detailLevelMap = new Map<string, 'full' | 'summary'>(
    Object.entries(compiled.entityDetailLevels),
  );
  const routingScores: Record<string, number> = { ...compiled.routingScores };
  const diagById = new Map<string, TurnInspectEntityDetail>(
    compiled.entityDiagnostics.map((d) => [d.id, { ...d }]),
  );
  const cseLinkedSet = new Set<string>(compiled.cseLinkedNames || []);

  // 深谋同步是实体准入的最后一道闸：语义路由可能把已故、跨区或门槛未满足的角色纳入候选，
  // 即使它们从未进入 P0 在场名单，也必须在这里统一剔除，避免旁路复活。
  for (const [id, ent] of Array.from(activatedMap.entries())) {
    if (ent.category !== 'character') continue;
    const names = ent.entityScope === 'group'
      ? [...ent.mvuNames, ...ent.aliases]
      : ent.mvuNames.length > 0
        ? ent.mvuNames
        : ent.aliases.slice(0, 1);
    const allowed = names.some((name) => evaluateCharacterPresence(name, state, compiled.currentRegion, {
      meta,
      allEntities,
      charEntityByName: charEntByName,
      unlockHiddenLore,
    }).allowed);
    if (allowed) continue;
    activatedMap.delete(id);
    detailLevelMap.delete(id);
    routingScores[id] = 0;
    const diag = diagById.get(id);
    if (diag) {
      diag.activated = false;
      diag.detailLevel = undefined;
      diag.score = 0;
      diag.reason = 'rejected_by_deep_director_access';
    }
  }

  // 1. 处理被深谋移出在场名单的 P0 角色
  for (const oldName of p0Set) {
    if (p1Set.has(oldName) || oldName === (state.protagonist.name.trim() || meta.protagonistName)) continue;
    cseLinkedSet.delete(oldName);
    for (const [id, ent] of Array.from(activatedMap.entries())) {
      if (ent.category !== 'character') continue;
      if (!ent.mvuNames.includes(oldName) && !ent.aliases.includes(oldName)) continue;
      // 若群像实体仍有其他成员在场，则保留该群像实体
      if (ent.mvuNames.some((mn) => p1Set.has(mn))) continue;
      const diag = diagById.get(id);
      if (isDeterministicKeepReason(diag?.reason)) continue;
      activatedMap.delete(id);
      detailLevelMap.delete(id);
      routingScores[id] = 0;
      if (diag) {
        diag.activated = false;
        diag.detailLevel = undefined;
        diag.score = 0;
        diag.reason = 'removed_by_deep_director';
      }
    }
  }

  // 2. 激活或升级深谋确认在场的合法角色（含合阶段 hidden 角色）
  for (const name of p1List) {
    if (!name || name === (state.protagonist.name.trim() || meta.protagonistName)) continue;
    const charEnt =
      allEntities.find(
        (e) =>
          e.category === 'character' &&
          (e.mvuNames.includes(name) || e.aliases.includes(name)) &&
          evaluateEntityAccess(e, state, compiled.currentRegion, {
            purpose: 'presence',
            meta,
            allEntities,
            unlockHiddenLore,
            characterName: name,
          }).allowed,
      ) ?? undefined;

    if (!charEnt || charEnt.activationPolicy === 'always') continue;

    const prevLevel = detailLevelMap.get(charEnt.id);
    const nextScore = Number(Math.max(routingScores[charEnt.id] ?? 0, 2.2).toFixed(3));
    if (!activatedMap.has(charEnt.id)) {
      activatedMap.set(charEnt.id, charEnt);
      detailLevelMap.set(charEnt.id, 'full');
      routingScores[charEnt.id] = nextScore;
      const existingDiag = diagById.get(charEnt.id);
      if (existingDiag) {
        existingDiag.activated = true;
        existingDiag.detailLevel = 'full';
        existingDiag.score = nextScore;
        existingDiag.reason = 'deep_director_cast';
      } else {
        diagById.set(charEnt.id, {
          id: charEnt.id,
          comment: charEnt.comment,
          category: charEnt.category,
          activated: true,
          detailLevel: 'full',
          reason: 'deep_director_cast',
          score: nextScore,
          cardPreview: (charEnt.shortHook || charEnt.card).slice(0, 120),
        });
      }
    } else if (prevLevel !== 'full') {
      detailLevelMap.set(charEnt.id, 'full');
      routingScores[charEnt.id] = nextScore;
      const existingDiag = diagById.get(charEnt.id);
      if (existingDiag) {
        existingDiag.activated = true;
        existingDiag.detailLevel = 'full';
        existingDiag.score = nextScore;
        existingDiag.reason = existingDiag.reason
          ? `${existingDiag.reason}->deep_director_cast`
          : 'deep_director_cast';
      }
    }
  }

  // 3. 重新按 full 优先 + 归一化分数降序截断（上限 32，为 rule/item/event 保留至多 8 席）
  const activatedEntities = selectTopActivatedEntities(
    activatedMap.values(),
    detailLevelMap,
    routingScores,
    32,
  );
  const finalActivatedIds = new Set(activatedEntities.map((e) => e.id));
  const entityDetailLevels: Record<string, 'full' | 'summary'> = {};
  for (const e of activatedEntities) {
    entityDetailLevels[e.id] = detailLevelMap.get(e.id) || 'full';
  }
  for (const [id, diag] of diagById.entries()) {
    if (finalActivatedIds.has(id)) {
      diag.activated = true;
      diag.detailLevel = entityDetailLevels[id];
    } else if (diag.activated) {
      diag.activated = false;
      diag.detailLevel = undefined;
      if (diag.reason !== 'removed_by_deep_director') {
        diag.reason = 'capped_over_32';
      }
    }
  }
  const entityDiagnostics = [...diagById.values()].sort(
    (a, b) => Number(b.activated) - Number(a.activated) || b.score - a.score,
  );

  // 4. 同步重算关系网、信息差矩阵与全量档案块（确保 directedStances 对新入场角色同步生效）
  const protagonistName = state.protagonist.name.trim() || meta.protagonistName;
  const syncedRelations = worldPack.getRelationsForNames(p1List, state.world.phase, 24, protagonistName, scenarioId);
  const syncedRelationsText =
    syncedRelations.length > 0
      ? `【本场在场人物结构化关系网（1-hop 联查）】\n${syncedRelations
          .map((r) => `- ${r.fromName} ↔ ${r.toName} [${r.relationType}]：${r.description}`)
          .join('\n')}`
      : '';
  const mentionedContextNames = compiled.mentionedContextNames || [];
  const syncedEpistemicText = buildEpistemicMatrix(
    state,
    p1List,
    mentionedContextNames,
    compiled.stateRelevanceTerms,
  );
  const liveEntitiesText = renderLiveEntitiesSection({
    activatedEntities,
    entityDetailLevels,
    presentList: p1List,
    cseLinkedNames: cseLinkedSet,
    mentionedContextNames,
    state,
    meta,
    unlockHiddenLore,
    currentRegion: compiled.currentRegion,
    querySurface: compiled.querySurface,
    protagonistName,
  });

  return {
    ...compiled,
    presentCharacterHints: p1List,
    cseLinkedNames: [...cseLinkedSet],
    activeRelations: syncedRelations,
    relationsText: syncedRelationsText,
    epistemicMatrixText: syncedEpistemicText,
    liveEntitiesText,
    activatedEntities,
    activatedEntityIds: activatedEntities.map((e) => e.id),
    entityDetailLevels,
    routingScores,
    entityDiagnostics,
  };
}
