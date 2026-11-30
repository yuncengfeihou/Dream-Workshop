import type {
  ConditionSpec,
  LiveWorldState,
  WorldPackEntity,
  WorldPackMeta,
  WorldPackOpening,
  WorldPackRelation,
} from './types.js';
import {
  hasAnyCondition,
  hasVolatileCondition,
  resolveWorldCapabilities,
} from './world-capabilities.js';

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
    | 'HIDDEN_SHORT_NAME_RISK'
    | 'ALWAYS_VOLATILE_CONDITION'
    | 'DANGLING_METRIC_KEY'
    | 'DANGLING_MODULE_ID'
    | 'DANGLING_DIRECTIVE_ID'
    | 'INVALID_DIRECTIVE_LIFECYCLE_REF'
    | 'DIRECTIVE_CYCLE'
    | 'DUPLICATE_ID'
    | 'INVALID_MODULE_WRITE_POLICY'
    | 'CAPABILITY_CONFIG_MISMATCH'
    | 'TOO_MANY_ALWAYS_ON_MODULES';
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
    storyDirectives: number;
    customModules: number;
    hiddenEntities: number;
  };
}

function collectAtomicConditions(cond?: ConditionSpec): Array<Omit<ConditionSpec, 'anyOf'>> {
  if (!cond || typeof cond !== 'object') return [];
  const out: Array<Omit<ConditionSpec, 'anyOf'>> = [cond];
  if (Array.isArray(cond.anyOf)) {
    for (const branch of cond.anyOf) {
      if (branch && typeof branch === 'object') out.push(branch);
    }
  }
  return out;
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

  const caps = resolveWorldCapabilities(meta);
  const declaredRegions = new Set((meta.regions || []).map((r) => r.name).filter(Boolean));
  const entityRegions = new Set(
    entities.map((e) => e.region?.trim()).filter((r): r is string => Boolean(r && r !== '通用')),
  );
  const isMultiRegion = caps.regions || declaredRegions.size > 0 || entityRegions.size > 0;

  const charMvuOwners = new Map<string, WorldPackEntity[]>();
  const allCharPrimaryNames = new Set<string>();
  const commentSet = new Set<string>();
  const entityIdSet = new Set<string>();

  const protMeterSet = new Set((meta.meters || []).map((m) => m.key));
  const charMeterSet = new Set((meta.characterMetrics || []).map((m) => m.key));
  const factionMeterSet = new Set((meta.factionMetrics || []).map((m) => m.key));
  const moduleById = new Map((meta.customModules || []).map((m) => [m.id, m]));
  const directiveById = new Map((meta.storyDirectives || []).map((d) => [d.id, d]));

  // Check duplicate keys/ids in meta definitions
  const checkDuplicateKeys = (kindLabel: string, ids: Array<{ id: string; label: string }>) => {
    const seen = new Set<string>();
    for (const item of ids) {
      if (!item.id) continue;
      if (seen.has(item.id)) {
        pushIssue({
          code: 'DUPLICATE_ID',
          severity: 'error',
          targetId: item.id,
          targetLabel: item.label || item.id,
          message: `${kindLabel}存在重复标识「${item.id}」`,
        });
      }
      seen.add(item.id);
    }
  };
  checkDuplicateKeys('主角指标(meters)', (meta.meters || []).map((m) => ({ id: m.key, label: m.label })));
  checkDuplicateKeys(
    '角色指标(characterMetrics)',
    (meta.characterMetrics || []).map((m) => ({ id: m.key, label: m.label })),
  );
  checkDuplicateKeys(
    '势力指标(factionMetrics)',
    (meta.factionMetrics || []).map((m) => ({ id: m.key, label: m.label })),
  );
  checkDuplicateKeys('账本桶(buckets)', (meta.buckets || []).map((b) => ({ id: b.key, label: b.label })));
  checkDuplicateKeys(
    '自定义模块(customModules)',
    (meta.customModules || []).map((m) => ({ id: m.id, label: m.label })),
  );
  checkDuplicateKeys(
    '剧情指令(storyDirectives)',
    (meta.storyDirectives || []).map((d) => ({ id: d.id, label: d.title })),
  );

  let usesConditionRegions = false;

  const validateConditionRefs = (
    targetId: string,
    targetLabel: string,
    cond?: ConditionSpec,
  ) => {
    for (const atom of collectAtomicConditions(cond)) {
      for (const reg of [...(atom.requiredRegions || []), ...(atom.excludedRegions || [])]) {
        const cleanReg = reg.trim();
        if (cleanReg && cleanReg !== '通用') {
          usesConditionRegions = true;
          if (declaredRegions.size > 0 && !declaredRegions.has(cleanReg)) {
            pushIssue({
              code: 'UNKNOWN_REGION',
              severity: 'error',
              targetId,
              targetLabel,
              message: `「${targetLabel}」条件中的 region「${cleanReg}」未在 meta.regions 中注册`,
            });
          }
        }
      }

      for (const mc of atom.metricChecks || []) {
        if (mc.scope === 'protagonist' && !protMeterSet.has(mc.key)) {
          pushIssue({
            code: 'DANGLING_METRIC_KEY',
            severity: 'error',
            targetId,
            targetLabel,
            message: `「${targetLabel}」引用了未定义的主角指标 key「${mc.key}」`,
          });
        } else if (mc.scope === 'character' && !charMeterSet.has(mc.key)) {
          pushIssue({
            code: 'DANGLING_METRIC_KEY',
            severity: 'error',
            targetId,
            targetLabel,
            message: `「${targetLabel}」引用了未定义的角色指标 key「${mc.key}」`,
          });
        } else if (mc.scope === 'faction' && !factionMeterSet.has(mc.key)) {
          pushIssue({
            code: 'DANGLING_METRIC_KEY',
            severity: 'error',
            targetId,
            targetLabel,
            message: `「${targetLabel}」引用了未定义的势力指标 key「${mc.key}」`,
          });
        } else if (mc.scope === 'module') {
          const mod = mc.target ? moduleById.get(mc.target) : undefined;
          if (!mod) {
            pushIssue({
              code: 'DANGLING_MODULE_ID',
              severity: 'error',
              targetId,
              targetLabel,
              message: `「${targetLabel}」的模块指标检查引用了不存在的 moduleId「${mc.target || ''}」`,
            });
          } else if (mod.schema !== 'metric_map') {
            pushIssue({
              code: 'DANGLING_METRIC_KEY',
              severity: 'error',
              targetId,
              targetLabel,
              message: `「${targetLabel}」对非 metric_map 模块「${mod.id}」发起了数值检查`,
            });
          } else if (mod.fields?.length && !mod.fields.some((f) => f.key === mc.key)) {
            pushIssue({
              code: 'DANGLING_METRIC_KEY',
              severity: 'error',
              targetId,
              targetLabel,
              message: `「${targetLabel}」引用了模块「${mod.id}」白名单外的字段 key「${mc.key}」`,
            });
          }
        }
      }

      for (const kv of atom.moduleKvChecks || []) {
        const mod = moduleById.get(kv.moduleId);
        if (!mod || mod.schema !== 'kv_map') {
          pushIssue({
            code: 'DANGLING_MODULE_ID',
            severity: 'error',
            targetId,
            targetLabel,
            message: `「${targetLabel}」引用了不存在或非 kv_map 类型的 moduleId「${kv.moduleId}」`,
          });
        } else if (mod.fields?.length && !mod.fields.some((f) => f.key === kv.key)) {
          pushIssue({
            code: 'DANGLING_METRIC_KEY',
            severity: 'error',
            targetId,
            targetLabel,
            message: `「${targetLabel}」引用了 kv_map 模块「${mod.id}」白名单外的字段 key「${kv.key}」`,
          });
        }
      }

      for (const lc of atom.moduleListChecks || []) {
        const mod = moduleById.get(lc.moduleId);
        if (!mod || mod.schema !== 'item_list') {
          pushIssue({
            code: 'DANGLING_MODULE_ID',
            severity: 'error',
            targetId,
            targetLabel,
            message: `「${targetLabel}」引用了不存在或非 item_list 类型的 moduleId「${lc.moduleId}」`,
          });
        }
      }

      for (const depId of [
        ...(atom.requiredDirectivesFired || []),
        ...(atom.excludedDirectivesFired || []),
      ]) {
        const dep = directiveById.get(depId);
        if (!dep) {
          pushIssue({
            code: 'DANGLING_DIRECTIVE_ID',
            severity: 'error',
            targetId,
            targetLabel,
            message: `「${targetLabel}」引用了不存在的前置指令 ID「${depId}」`,
          });
        } else if (dep.lifecycle === 'persistent') {
          pushIssue({
            code: 'INVALID_DIRECTIVE_LIFECYCLE_REF',
            severity: 'error',
            targetId,
            targetLabel,
            message: `「${targetLabel}」引用了常驻指令「${depId}」(persistent 不写入 directiveStates，仅允许引用 once 或 until_resolved)`,
          });
        }
      }
    }
  };

  for (const e of entities) {
    commentSet.add(e.comment);
    if (entityIdSet.has(e.id)) {
      pushIssue({
        code: 'DUPLICATE_ID',
        severity: 'error',
        targetId: e.id,
        targetLabel: e.comment,
        message: `实体存在重复 ID「${e.id}」`,
      });
    }
    entityIdSet.add(e.id);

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

    // ALWAYS_VOLATILE_CONDITION (error)
    if ((e.constant || e.activationPolicy === 'always') && hasVolatileCondition(e.triggers)) {
      pushIssue({
        code: 'ALWAYS_VOLATILE_CONDITION',
        severity: 'error',
        targetId: e.id,
        targetLabel: e.comment,
        message: `常驻 L0 实体（always）「${e.comment}」严禁挂载每回合易变 triggers（会击穿 L0 前缀缓存），请改用 auto 或移除易变条件`,
      });
    }

    validateConditionRefs(e.id, e.comment, e.triggers);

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
    const hasTriggers = hasAnyCondition(e.triggers);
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

  // CustomModules 检查
  let alwaysOnModulesCount = 0;
  for (const mod of meta.customModules || []) {
    if (!hasAnyCondition(mod.activeWhen) && mod.showInPrompt !== false) {
      alwaysOnModulesCount += 1;
    }
    validateConditionRefs(mod.id, mod.label, mod.activeWhen);
    for (const f of mod.fields || []) {
      if (mod.schema === 'kv_map' && f.chroniclerWrite === 'increase_only') {
        pushIssue({
          code: 'INVALID_MODULE_WRITE_POLICY',
          severity: 'error',
          targetId: mod.id,
          targetLabel: `${mod.label}.${f.key}`,
          message: `kv_map 模块字段「${mod.id}.${f.key}」不可配置 increase_only 写入策略`,
        });
      }
      if (f.min !== undefined && f.max !== undefined && f.min > f.max) {
        pushIssue({
          code: 'INVALID_MODULE_WRITE_POLICY',
          severity: 'error',
          targetId: mod.id,
          targetLabel: `${mod.label}.${f.key}`,
          message: `自定义模块字段「${mod.id}.${f.key}」上下界非法（min=${f.min} > max=${f.max}）`,
        });
      }
    }
  }
  if (alwaysOnModulesCount > 4) {
    pushIssue({
      code: 'TOO_MANY_ALWAYS_ON_MODULES',
      severity: 'warn',
      targetId: 'customModules',
      targetLabel: '自定义状态模块',
      message: `当前有 ${alwaysOnModulesCount} 个无 activeWhen 条件的常驻自定义模块（建议 ≤ 4 个，超标将拉高 L2 热区并加重场记单次 JSON 负担）`,
    });
  }

  // StoryDirectives 检查（引用校验 + exclusiveGroup + DFS 循环依赖检测）
  for (const d of meta.storyDirectives || []) {
    if (d.exclusiveGroup && d.lifecycle !== 'once') {
      pushIssue({
        code: 'INVALID_DIRECTIVE_LIFECYCLE_REF',
        severity: 'error',
        targetId: d.id,
        targetLabel: d.title,
        message: `指令「${d.title}」设置了 exclusiveGroup="${d.exclusiveGroup}"，但仅 lifecycle === 'once' 支持互斥组`,
      });
    }
    validateConditionRefs(d.id, d.title, d.condition);
    if (d.resolvedCondition) {
      validateConditionRefs(d.id, `${d.title}.resolvedCondition`, d.resolvedCondition);
    }
  }

  // DFS 循环依赖检测（requiredDirectivesFired / excludedDirectivesFired）
  const adj = new Map<string, string[]>();
  for (const d of meta.storyDirectives || []) {
    const deps = new Set<string>();
    for (const atom of [...collectAtomicConditions(d.condition), ...collectAtomicConditions(d.resolvedCondition)]) {
      for (const dep of [...(atom.requiredDirectivesFired || []), ...(atom.excludedDirectivesFired || [])]) {
        if (directiveById.has(dep)) deps.add(dep);
      }
    }
    adj.set(d.id, [...deps]);
  }
  const visitState = new Map<string, 0 | 1 | 2>();
  const reportedCycle = new Set<string>();
  const dfsCycle = (nodeId: string, stack: string[]) => {
    visitState.set(nodeId, 1);
    for (const nextId of adj.get(nodeId) || []) {
      const st = visitState.get(nextId) ?? 0;
      if (st === 1) {
        const cycleKey = [...stack, nextId].slice(stack.indexOf(nextId)).sort().join('->');
        if (!reportedCycle.has(cycleKey)) {
          reportedCycle.add(cycleKey);
          const d = directiveById.get(nodeId);
          pushIssue({
            code: 'DIRECTIVE_CYCLE',
            severity: 'error',
            targetId: nodeId,
            targetLabel: d?.title || nodeId,
            message: `剧情指令存在前置条件循环依赖：${[...stack, nextId].join(' → ')}`,
          });
        }
      } else if (st === 0) {
        dfsCycle(nextId, [...stack, nextId]);
      }
    }
    visitState.set(nodeId, 2);
  };
  for (const d of meta.storyDirectives || []) {
    if ((visitState.get(d.id) ?? 0) === 0) dfsCycle(d.id, [d.id]);
  }

  // 能力开关与配置一致性检查
  if (!caps.regions && (declaredRegions.size > 0 || entityRegions.size > 0 || usesConditionRegions)) {
    pushIssue({
      code: 'CAPABILITY_CONFIG_MISMATCH',
      severity: 'warn',
      targetId: 'capabilities.regions',
      targetLabel: '大区/副本隔离能力',
      message: '已配置 regions 或实体/条件 region，但 capabilities.regions 未开启，运行时将强制单区全域可见',
    });
  }
  if (!caps.protagonistMetrics && (meta.meters?.length ?? 0) > 0) {
    pushIssue({
      code: 'CAPABILITY_CONFIG_MISMATCH',
      severity: 'warn',
      targetId: 'capabilities.entityMetrics.protagonist',
      targetLabel: '主角数值槽能力',
      message: '已声明 meters，但 capabilities.entityMetrics.protagonist 未开启，运行时将隐藏主角指标',
    });
  }
  if (!caps.characterMetrics && (meta.characterMetrics?.length ?? 0) > 0) {
    pushIssue({
      code: 'CAPABILITY_CONFIG_MISMATCH',
      severity: 'warn',
      targetId: 'capabilities.entityMetrics.character',
      targetLabel: '角色数值槽能力',
      message: '已声明 characterMetrics，但 capabilities.entityMetrics.character 未开启',
    });
  }
  if (!caps.factionMetrics && (meta.factionMetrics?.length ?? 0) > 0) {
    pushIssue({
      code: 'CAPABILITY_CONFIG_MISMATCH',
      severity: 'warn',
      targetId: 'capabilities.entityMetrics.faction',
      targetLabel: '势力数值槽能力',
      message: '已声明 factionMetrics，但 capabilities.entityMetrics.faction 未开启',
    });
  }
  if (!caps.directives && (meta.storyDirectives?.length ?? 0) > 0) {
    pushIssue({
      code: 'CAPABILITY_CONFIG_MISMATCH',
      severity: 'warn',
      targetId: 'capabilities.directives',
      targetLabel: '剧情指令能力',
      message: '已声明 storyDirectives，但 capabilities.directives 未开启，指令将全部不求值',
    });
  }
  if (
    caps.worldEntityKinds.has('item') &&
    (meta.customModules || []).some((m) => m.schema === 'item_list')
  ) {
    pushIssue({
      code: 'CAPABILITY_CONFIG_MISMATCH',
      severity: 'warn',
      targetId: 'worldEntities.item',
      targetLabel: '道具存储重叠提示',
      message: '同时开启了 worldEntities(kind="item") 与 item_list 自定义模块，请明确道具仅落入其中一处以免重复或分裂',
    });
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
      storyDirectives: meta.storyDirectives?.length ?? 0,
      customModules: meta.customModules?.length ?? 0,
      hiddenEntities: entities.filter((e) => e.directoryVisibility === 'hidden').length,
    },
  };
}
