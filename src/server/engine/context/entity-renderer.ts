import type {
  DirectorBeatSheet,
  LiveWorldState,
  TurnInspectEntityDetail,
  WorldPackEntity,
  WorldPackMeta,
} from '../../../shared/types.js';
import type { WorldPackStore } from '../../db/worldpack.js';
import {
  buildEpistemicMatrix,
  type CompiledTurnContext,
} from '../pass0-compiler.js';
import {
  evaluateCharacterPresence,
  evaluateEntityAccess,
  matchesTombstone,
} from './entity-gate.js';

export function cleanEntityDisplayName(entity: WorldPackEntity): string {
  if (entity.mvuNames.length === 1) return entity.mvuNames[0];
  return entity.comment.replace(/^L\d+-【[^】]+】/, '').trim() || entity.comment;
}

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

export function renderFullEntityCard(
  entity: WorldPackEntity,
  state: LiveWorldState,
  presentHints: string[],
  mentionedContextNames: string[] = [],
  unlockHiddenLore = false,
): string {
  const overlays: string[] = [];
  let deceased = false;

  for (const name of entity.mvuNames) {
    const lines = renderCharacterLiveCseBlock(name, state, presentHints, mentionedContextNames);
    if (lines.some((l) => l.includes('严禁复活'))) deceased = true;
    overlays.push(...lines);
  }

  const phaseHints =
    !deceased && entity.canonArcHints && entity.canonArcHints.length > 0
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
      ? `${overlays.join('\n')}\n〔注：以下静态底卡仅作出身/性格基因参考，凡当前官职、身份与生死一律无条件以上方实时状态为准，严禁沿用旧职称〕\n`
      : '';
  return `${header}\n${overlayBlock}${entity.content}${hintBlock}`;
}

export function renderSummaryEntityCard(entity: WorldPackEntity, state: LiveWorldState): string {
  const liveParts: string[] = [];
  for (const name of entity.mvuNames) {
    const live = state.characters[name];
    if (live) {
      if (live.status === '已故') {
        liveParts.push(`[已故·严禁复活] ${name}（${live.delta}）`);
      } else {
        const sit = formatSituationalWithDecay(live.cse, state.world.elapsedDays, 'directory') || live.attitude;
        const locSeg = live.location ? `｜所在:${live.location}` : '';
        liveParts.push(`[${live.status}] ${name}：${live.role}${locSeg}｜当下：${sit}`);
      }
    }
  }
  const anchorNote = entity.physiologyAnchor ? `（${entity.physiologyAnchor}）` : '';
  const liveLine = liveParts.length > 0 ? `\n  · 实时态：${liveParts.join('；')}` : '';
  return `- **${cleanEntityDisplayName(entity)}**${anchorNote}：${entity.card}${liveLine}`;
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
  } = params;

  const fullEntities = activatedEntities.filter((e) => entityDetailLevels[e.id] === 'full');
  const summaryEntities = activatedEntities.filter((e) => entityDetailLevels[e.id] === 'summary');
  const activatedCharNames = new Set(activatedEntities.flatMap((e) => e.mvuNames));

  const entitySections: string[] = [];

  const alwaysLiveOverlayNames = new Set<string>();
  for (const name of new Set([...presentList, ...cseLinkedNames])) {
    if (name === meta.protagonistName) continue;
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
        .map((e) => renderFullEntityCard(e, state, presentList, mentionedContextNames, unlockHiddenLore))
        .join('\n\n'),
    );
  }
  if (summaryEntities.length > 0) {
    entitySections.push(
      `【本场关联实体速览摘要（中分关联 · 精简卡 + 实时态）】\n${summaryEntities
        .map((e) => renderSummaryEntityCard(e, state))
        .join('\n')}`,
    );
  }

  return entitySections.length > 0
    ? entitySections.join('\n\n')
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
  unlockHiddenLore?: boolean;
}): CompiledTurnContext {
  const { compiled, directorSheet, worldPack, allEntities, state, meta, unlockHiddenLore = false } = params;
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

  // 检查是否即使集合一致，也有在场角色在 P0 仍为 summary/未激活（如深谋保留但之前仅为 summary）
  const needsUpgradeCheck = p1List.some((name) => {
    if (name === meta.protagonistName) return false;
    const ent = allEntities.find(
      (e) =>
        e.category === 'character' &&
        !(e.constant || e.activationPolicy === 'always') &&
        (e.mvuNames.includes(name) || e.aliases.includes(name)),
    );
    return Boolean(ent && compiled.entityDetailLevels[ent.id] !== 'full');
  });

  if (sameSet && !needsUpgradeCheck) {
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

  // 1. 处理被深谋移出在场名单的 P0 角色
  for (const oldName of p0Set) {
    if (p1Set.has(oldName) || oldName === meta.protagonistName) continue;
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
    if (!name || name === meta.protagonistName) continue;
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

    if (!charEnt || charEnt.constant || charEnt.activationPolicy === 'always') continue;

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

  // 3. 重新按 full 优先 + 分数降序截断（上限 32）
  const activatedEntities = [...activatedMap.values()]
    .sort((a, b) => {
      const la = detailLevelMap.get(a.id) === 'full' ? 1 : 0;
      const lb = detailLevelMap.get(b.id) === 'full' ? 1 : 0;
      if (la !== lb) return lb - la;
      return (routingScores[b.id] || 0) - (routingScores[a.id] || 0);
    })
    .slice(0, 32);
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
  const syncedRelations = worldPack.getRelationsForNames(p1List, state.world.phase, 24);
  const syncedRelationsText =
    syncedRelations.length > 0
      ? `【本场在场人物结构化关系网（1-hop 联查）】\n${syncedRelations
          .map((r) => `- ${r.fromName} ↔ ${r.toName} [${r.relationType}]：${r.description}`)
          .join('\n')}`
      : '';
  const mentionedContextNames = compiled.mentionedContextNames || [];
  const syncedEpistemicText = buildEpistemicMatrix(state, p1List, mentionedContextNames);
  const liveEntitiesText = renderLiveEntitiesSection({
    activatedEntities,
    entityDetailLevels,
    presentList: p1List,
    cseLinkedNames: cseLinkedSet,
    mentionedContextNames,
    state,
    meta,
    unlockHiddenLore,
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
