import type {
  LiveWorldState,
  WorldPackEntity,
  WorldPackMeta,
  WorldPackOpening,
  WorldPackRelation,
} from './types.js';

export type WorldPackLintSeverity = 'error' | 'warn' | 'info';

export interface WorldPackLintIssue {
  code:
    | 'EMPTY_ENTITY_TEXT'
    | 'DUPLICATE_CHAR_MVU_NAME'
    | 'UNKNOWN_REGION'
    | 'DANGLING_SCENE_ENTRY'
    | 'NON_CHAR_MVU_NAMES'
    | 'DANGLING_RELATION_NAME'
    | 'OPENING_REGION_UNMATCHED'
    | 'HIDDEN_SHORT_NAME_RISK';
  severity: WorldPackLintSeverity;
  targetId: string;
  targetLabel: string;
  message: string;
}

export interface WorldPackLintReport {
  worldPackId: string;
  title: string;
  ok: boolean;
  errors: WorldPackLintIssue[];
  warnings: WorldPackLintIssue[];
  infos: WorldPackLintIssue[];
  stats: {
    entities: number;
    characters: number;
    relations: number;
    openings: number;
    regions: number;
    scheduledEvents: number;
    hiddenEntities: number;
  };
}

function matchRegionByMetaAndEntities(
  location: string,
  meta: WorldPackMeta,
  knownEntityRegions: Set<string>,
): string {
  const loc = (location || '').trim();
  if (!loc) return '';
  for (const r of meta.regions || []) {
    if (r.name && loc.includes(r.name)) return r.name;
    if (r.aliases?.some((al) => al && loc.includes(al))) return r.name;
  }
  for (const kr of knownEntityRegions) {
    if (loc.includes(kr)) return kr;
  }
  const prefix = loc.split(/[·/\-—\s]/)[0]?.trim();
  if (prefix && knownEntityRegions.has(prefix)) return prefix;
  return '';
}

/**
 * WorldPack 静态契约体检器（100% 通用，零作品硬编码）：
 * 在导入、编辑保存或离线门禁阶段提前捕获资产配置与引擎契约冲突。
 */
export function lintWorldPack(input: {
  meta: WorldPackMeta;
  initialState: LiveWorldState;
  entities: WorldPackEntity[];
  relations: WorldPackRelation[];
  openings: WorldPackOpening[];
}): WorldPackLintReport {
  const { meta, initialState, entities, relations, openings } = input;
  const errors: WorldPackLintIssue[] = [];
  const warnings: WorldPackLintIssue[] = [];
  const infos: WorldPackLintIssue[] = [];

  const pushIssue = (issue: WorldPackLintIssue) => {
    if (issue.severity === 'error') errors.push(issue);
    else if (issue.severity === 'warn') warnings.push(issue);
    else infos.push(issue);
  };

  const declaredRegions = new Set((meta.regions || []).map((r) => r.name).filter(Boolean));
  const entityRegions = new Set(
    entities.map((e) => e.region?.trim()).filter((r): r is string => Boolean(r && r !== '通用')),
  );
  const isMultiRegion = declaredRegions.size > 0 || entityRegions.size > 0;

  const charMvuOwners = new Map<string, WorldPackEntity[]>();
  const allCharPrimaryNames = new Set<string>();
  const commentSet = new Set<string>();

  for (const e of entities) {
    commentSet.add(e.comment);

    // 1. EMPTY_ENTITY_TEXT (error)
    if (!e.card?.trim() || !e.content?.trim()) {
      pushIssue({
        code: 'EMPTY_ENTITY_TEXT',
        severity: 'error',
        targetId: e.id,
        targetLabel: e.comment,
        message: `实体「${e.comment}」缺少 card 摘要或 content 详卡正文`,
      });
    }

    // 2. UNKNOWN_REGION on entity (error when meta.regions is explicitly declared)
    const reg = e.region?.trim();
    if (declaredRegions.size > 0 && reg && reg !== '通用' && !declaredRegions.has(reg)) {
      pushIssue({
        code: 'UNKNOWN_REGION',
        severity: 'error',
        targetId: e.id,
        targetLabel: e.comment,
        message: `实体大区「${reg}」未在 meta.regions 中注册`,
      });
    }

    if (e.category === 'character') {
      for (const mn of e.mvuNames || []) {
        const clean = mn.trim();
        if (!clean) continue;
        allCharPrimaryNames.add(clean);
        const owners = charMvuOwners.get(clean) || [];
        owners.push(e);
        charMvuOwners.set(clean, owners);
      }
    }

    // 8. HIDDEN_SHORT_NAME_RISK (info)
    const hasTriggers = Boolean(
      e.triggers &&
        (e.triggers.minElapsedDays !== undefined ||
          e.triggers.minPhase !== undefined ||
          (e.triggers.requiredRegions?.length ?? 0) > 0 ||
          (e.triggers.requiredBucketMatches?.length ?? 0) > 0),
    );
    if (
      e.directoryVisibility === 'hidden' &&
      e.category === 'character' &&
      !hasTriggers &&
      (e.attachedLocations?.length ?? 0) === 0
    ) {
      const shortNames = [...(e.mvuNames || []), ...(e.aliases || [])]
        .map((x) => x.trim())
        .filter((x) => x.length > 0 && x.length <= 2);
      if (shortNames.length > 0) {
        pushIssue({
          code: 'HIDDEN_SHORT_NAME_RISK',
          severity: 'info',
          targetId: e.id,
          targetLabel: e.comment,
          message: `隐藏角色含 2 字以内短名（${Array.from(new Set(shortNames)).join('、')}）且无 triggers/attachedLocations；无 Jev 降级到本地 FTS 时易与常用词撞车，建议补充 triggers 或 3 字以上专属称号`,
        });
      }
    }
  }

  // 2. DUPLICATE_CHAR_MVU_NAME (error)
  for (const [name, owners] of charMvuOwners.entries()) {
    if (owners.length > 1) {
      pushIssue({
        code: 'DUPLICATE_CHAR_MVU_NAME',
        severity: 'error',
        targetId: owners.map((o) => o.id).join(','),
        targetLabel: name,
        message: `存在 ${owners.length} 个角色实体声明了相同的状态树主键「${name}」：${owners.map((o) => o.id).join('、')}`,
      });
    }
  }

  // 3. UNKNOWN_REGION on scheduledEvents (error)
  for (const ev of meta.scheduledEvents || []) {
    const reg = ev.region?.trim();
    if (declaredRegions.size > 0 && reg && reg !== '通用' && !declaredRegions.has(reg)) {
      pushIssue({
        code: 'UNKNOWN_REGION',
        severity: 'error',
        targetId: ev.id,
        targetLabel: ev.title,
        message: `既定日程「${ev.title}」的 region「${reg}」未在 meta.regions 中注册`,
      });
    }
  }

  // 4. DANGLING_SCENE_ENTRY (error)
  for (const [phase, sceneMap] of Object.entries(meta.sceneChoicesByPhase || {})) {
    for (const [sceneKey, cfg] of Object.entries(sceneMap || {})) {
      for (const entryComment of cfg.entries || []) {
        if (!commentSet.has(entryComment)) {
          pushIssue({
            code: 'DANGLING_SCENE_ENTRY',
            severity: 'error',
            targetId: `scene:${phase}:${sceneKey}`,
            targetLabel: `${phase}/${sceneKey}`,
            message: `场景分类「Phase ${phase} · ${sceneKey}」引用了不存在的实体 comment：「${entryComment}」`,
          });
        }
      }
    }
  }

  // 5. NON_CHAR_MVU_NAMES (warn): 非 character 实体不应把已知人物主键放进 mvuNames
  for (const e of entities) {
    if (e.category === 'character') continue;
    const overlappingNames = (e.mvuNames || []).filter((mn) => allCharPrimaryNames.has(mn.trim()));
    if (overlappingNames.length > 0) {
      pushIssue({
        code: 'NON_CHAR_MVU_NAMES',
        severity: 'warn',
        targetId: e.id,
        targetLabel: e.comment,
        message: `非角色实体（${e.category}）在 mvuNames 中填入角色主键（${overlappingNames.join('、')}）；依据契约 mvuNames 仅用于 character 主键，相关人物建议改写进 keywords 或 relations`,
      });
    }
  }

  // 6. DANGLING_RELATION_NAME (warn)
  const knownRelNames = new Set<string>([
    meta.protagonistName,
    ...(meta.companionName ? [meta.companionName] : []),
    ...Object.keys(initialState.characters || {}),
  ]);
  for (const e of entities) {
    for (const mn of e.mvuNames || []) if (mn.trim()) knownRelNames.add(mn.trim());
    for (const al of e.aliases || []) if (al.trim()) knownRelNames.add(al.trim());
  }
  for (const r of relations) {
    if (!knownRelNames.has(r.fromName)) {
      pushIssue({
        code: 'DANGLING_RELATION_NAME',
        severity: 'warn',
        targetId: r.id,
        targetLabel: `${r.fromName} ↔ ${r.toName}`,
        message: `关系边起端「${r.fromName}」未出现在实体 mvuNames/aliases 或初始人物表中`,
      });
    }
    if (!knownRelNames.has(r.toName)) {
      pushIssue({
        code: 'DANGLING_RELATION_NAME',
        severity: 'warn',
        targetId: r.id,
        targetLabel: `${r.fromName} ↔ ${r.toName}`,
        message: `关系边终端「${r.toName}」未出现在实体 mvuNames/aliases 或初始人物表中`,
      });
    }
  }

  // 7. OPENING_REGION_UNMATCHED (warn)
  if (isMultiRegion) {
    const fallbackLoc = initialState.world.location || '';
    for (const op of openings) {
      const loc = (op.initialLocation || fallbackLoc).trim();
      const matched = matchRegionByMetaAndEntities(loc, meta, entityRegions);
      if (!matched) {
        pushIssue({
          code: 'OPENING_REGION_UNMATCHED',
          severity: 'warn',
          targetId: op.id,
          targetLabel: op.title,
          message: `多区世界开场白「${op.title}」的初始地点「${loc}」无法匹配任何已定义大区或 aliases`,
        });
      }
    }
  }

  return {
    worldPackId: meta.id,
    title: meta.title,
    ok: errors.length === 0,
    errors,
    warnings,
    infos,
    stats: {
      entities: entities.length,
      characters: entities.filter((e) => e.category === 'character').length,
      relations: relations.length,
      openings: openings.length,
      regions: meta.regions?.length ?? 0,
      scheduledEvents: meta.scheduledEvents?.length ?? 0,
      hiddenEntities: entities.filter((e) => e.directoryVisibility === 'hidden').length,
    },
  };
}
