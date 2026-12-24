import type {
  ConditionSpec,
  WorldPackEntity,
  WorldPackMeta,
  WorldPackOpening,
  WorldPackRelation,
  WorldPackScenario,
} from './types.js';
import {
  cleanEntityDisplayName,
  hasAnyCondition,
  hasVolatileCondition,
  resolveCurrentRegion,
  resolveWorldCapabilities,
} from './world-capabilities.js';
import { isVisibleInScenario, resolveScenarioOpeningState } from './opening-state.js';
import { isProtagonistPlaceholder } from './protagonist-placeholders.js';

export type WorldPackLintSeverity = 'error' | 'warn' | 'info';

export const WORLDPACK_LINT_RULE_CODES = [
  'EMPTY_ENTITY_TEXT',
  'DUPLICATE_CHAR_MVU_NAME',
  'UNKNOWN_REGION',
  'DANGLING_SCENE_ENTRY',
  'NON_CHAR_MVU_NAMES',
  'DANGLING_RELATION_NAME',
  'OPENING_REGION_UNMATCHED',
  'HIDDEN_SHORT_NAME_RISK',
  'ALWAYS_VOLATILE_CONDITION',
  'DANGLING_METRIC_KEY',
  'DANGLING_MODULE_ID',
  'DANGLING_DIRECTIVE_ID',
  'INVALID_DIRECTIVE_LIFECYCLE_REF',
  'DIRECTIVE_CYCLE',
  'DUPLICATE_ID',
  'INVALID_MODULE_WRITE_POLICY',
  'INVALID_METER_TURN_LIMIT',
  'CAPABILITY_CONFIG_MISMATCH',
  'TOO_MANY_ALWAYS_ON_MODULES',
  'EFFECT_FORBIDDEN_ON_PERSISTENT',
  'EFFECT_DANGLING_REF',
  'EFFECT_CAPABILITY_DISABLED',
  'UNREACHABLE_AUTO_ENTITY',
  'UNKNOWN_SCENARIO_REF',
  'SCENARIO_WITHOUT_OPENING',
  'SCENARIO_STATE_INVALID',
] as const;
export const WORLDPACK_LINT_RULE_COUNT = WORLDPACK_LINT_RULE_CODES.length;

export interface WorldPackLintIssue {
  code: (typeof WORLDPACK_LINT_RULE_CODES)[number];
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
    scenarios: number;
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

/**
 * WorldPack 静态契约体检器（100% 通用，零作品硬编码）：
 * 在导入、编辑保存或离线门禁阶段提前捕获资产配置与引擎契约冲突。
 */
export function lintWorldPack(input: {
  meta: WorldPackMeta;
  scenarios: WorldPackScenario[];
  entities: WorldPackEntity[];
  relations: WorldPackRelation[];
  openings: WorldPackOpening[];
}): WorldPackLintReport {
  const { meta, scenarios, entities, relations, openings } = input;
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
      const cleanId = (item.id || '').trim();
      if (!cleanId) {
        pushIssue({
          code: 'DUPLICATE_ID',
          severity: 'error',
          targetId: item.label || kindLabel,
          targetLabel: item.label || kindLabel,
          message: `${kindLabel}存在空的标识（key/id 不能为空）`,
        });
        continue;
      }
      if (seen.has(cleanId)) {
        pushIssue({
          code: 'DUPLICATE_ID',
          severity: 'error',
          targetId: cleanId,
          targetLabel: item.label || cleanId,
          message: `${kindLabel}存在重复标识「${cleanId}」`,
        });
      }
      seen.add(cleanId);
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
  const checkMeterTurnLimits = (
    meters: Array<Pick<WorldPackMeta['meters'][number], 'key' | 'label' | 'maxIncreasePerTurn' | 'maxDecreasePerTurn'>>,
  ) => {
    for (const meter of meters) {
      for (const key of ['maxIncreasePerTurn', 'maxDecreasePerTurn'] as const) {
        const value = meter[key];
        if (value !== undefined && (typeof value !== 'number' || !Number.isFinite(value) || value < 0)) {
          pushIssue({
            code: 'INVALID_METER_TURN_LIMIT',
            severity: 'error',
            targetId: meter.key,
            targetLabel: meter.label,
            message: `指标「${meter.key}」的 ${key} 必须为有限且不小于 0 的数字`,
          });
        }
      }
    }
  };
  checkMeterTurnLimits(meta.meters || []);
  checkMeterTurnLimits(meta.characterMetrics || []);
  checkMeterTurnLimits(meta.factionMetrics || []);
  checkDuplicateKeys(
    '自定义模块(customModules)',
    (meta.customModules || []).map((m) => ({ id: m.id, label: m.label })),
  );
  checkDuplicateKeys(
    '剧情指令(storyDirectives)',
    (meta.storyDirectives || []).map((d) => ({ id: d.id, label: d.title })),
  );
  checkDuplicateKeys(
    '开局场景(scenarios)',
    (scenarios || []).map((sc) => ({ id: sc.id, label: sc.title })),
  );
  checkDuplicateKeys(
    '开场白(openings)',
    (openings || []).map((op) => ({ id: op.id, label: op.title })),
  );
  checkDuplicateKeys(
    '人物关系(relations)',
    (relations || []).map((rel) => ({ id: rel.id, label: `${rel.fromName} ↔ ${rel.toName}` })),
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
        } else if (mc.scope === 'character') {
          if (!mc.target?.trim()) {
            pushIssue({
              code: 'DANGLING_METRIC_KEY',
              severity: 'error',
              targetId,
              targetLabel,
              message: `「${targetLabel}」的角色指标检查必须指定目标角色 target`,
            });
          }
          if (!charMeterSet.has(mc.key)) {
            pushIssue({
              code: 'DANGLING_METRIC_KEY',
              severity: 'error',
              targetId,
              targetLabel,
              message: `「${targetLabel}」引用了未定义的角色指标 key「${mc.key}」`,
            });
          }
        } else if (mc.scope === 'faction') {
          if (!mc.target?.trim()) {
            pushIssue({
              code: 'DANGLING_METRIC_KEY',
              severity: 'error',
              targetId,
              targetLabel,
              message: `「${targetLabel}」的势力指标检查必须指定目标势力 target`,
            });
          }
          if (!factionMeterSet.has(mc.key)) {
            pushIssue({
              code: 'DANGLING_METRIC_KEY',
              severity: 'error',
              targetId,
              targetLabel,
              message: `「${targetLabel}」引用了未定义的势力指标 key「${mc.key}」`,
            });
          }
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
    const isAlways = e.activationPolicy === 'always';
    if (!e.content?.trim() || (!isAlways && !e.card?.trim())) {
      pushIssue({
        code: 'EMPTY_ENTITY_TEXT',
        severity: 'error',
        targetId: e.id,
        targetLabel: e.comment,
        message: isAlways
          ? `常驻词条「${e.comment}」缺少 content 正文`
          : `实体「${e.comment}」缺少 card 摘要或 content 详卡正文`,
      });
    }

    // ALWAYS_VOLATILE_CONDITION (error)
    if (e.activationPolicy === 'always' && hasVolatileCondition(e.triggers)) {
      pushIssue({
        code: 'ALWAYS_VOLATILE_CONDITION',
        severity: 'error',
        targetId: e.id,
        targetLabel: e.comment,
        message: `常驻 L0 实体（always）「${e.comment}」严禁挂载每回合易变 triggers（会击穿 L0 前缀缓存），请改用 auto 或移除易变条件`,
      });
    }

    validateConditionRefs(e.id, e.comment, e.triggers);

    if (
      e.activationPolicy === 'auto' &&
      (e.attachedLocations?.filter(Boolean).length ?? 0) === 0 &&
      !hasAnyCondition(e.triggers)
    ) {
      pushIssue({
        code: 'UNREACHABLE_AUTO_ENTITY',
        severity: 'warn',
        targetId: e.id,
        targetLabel: e.comment,
        message: '该词条设为自动触发，但既未配置关联地点也未配置解锁条件，运行时永远不会被召回',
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

  // StoryDirectives 检查（引用校验 + exclusiveGroup + onFireEffects 三项副作用体检 + DFS 循环依赖检测）
  const bucketKeySet = new Set((meta.buckets || []).map((b) => b.key));
  const staticCharNames = new Set<string>([meta.protagonistName]);
  for (const scenario of scenarios) {
    for (const name of Object.keys(scenario.initialState.characters || {})) staticCharNames.add(name);
  }
  const staticFactionNames = new Set<string>();
  for (const e of entities) {
    if (e.category === 'character') {
      for (const mn of e.mvuNames || []) if (mn.trim()) staticCharNames.add(mn.trim());
      for (const al of e.aliases || []) if (al.trim()) staticCharNames.add(al.trim());
    } else if (e.category === 'institution') {
      if (e.comment?.trim()) staticFactionNames.add(e.comment.trim());
      const cleanFacName = cleanEntityDisplayName(e).trim();
      if (cleanFacName) staticFactionNames.add(cleanFacName);
      for (const al of e.aliases || []) if (al.trim()) staticFactionNames.add(al.trim());
    }
  }
  for (const scenario of scenarios) {
    for (const we of Object.values(scenario.initialState.worldEntities || {})) {
      if (we.kind === 'faction' && we.name?.trim()) staticFactionNames.add(we.name.trim());
    }
  }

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

    // Batch 8B-2: onFireEffects 三项副作用体检（18 → 21 项）
    const effects = d.onFireEffects || [];
    if (effects.length > 0 && d.lifecycle === 'persistent') {
      pushIssue({
        code: 'EFFECT_FORBIDDEN_ON_PERSISTENT',
        severity: 'error',
        targetId: d.id,
        targetLabel: d.title,
        message: `常驻指令（persistent）「${d.title}」严禁挂载 onFireEffects（仅 once / until_resolved 支持单点首次触发结算）`,
      });
    }

    for (let ei = 0; ei < effects.length; ei += 1) {
      const eff = effects[ei];
      const effTarget = `${d.title} · onFireEffects[${ei}]`;
      if (!eff || typeof eff !== 'object') continue;

      if (eff.kind === 'meter') {
        const scope = eff.scope || 'protagonist';
        const meterSet =
          scope === 'character'
            ? charMeterSet
            : scope === 'faction'
              ? factionMeterSet
              : protMeterSet;
        if (!eff.meterKey?.trim() || !meterSet.has(eff.meterKey)) {
          pushIssue({
            code: 'EFFECT_DANGLING_REF',
            severity: 'error',
            targetId: d.id,
            targetLabel: effTarget,
            message: `「${effTarget}」引用了未在 ${scope} 作用域声明的指标 key「${eff.meterKey || ''}」`,
          });
        }
        if ((scope === 'character' || scope === 'faction') && !eff.target?.trim()) {
          pushIssue({
            code: 'EFFECT_DANGLING_REF',
            severity: 'error',
            targetId: d.id,
            targetLabel: effTarget,
            message: `「${effTarget}」的 ${scope} 作用域指标必须填写目标 target`,
          });
        } else if (scope === 'character' && eff.target?.trim() && !isProtagonistPlaceholder(eff.target) && !staticCharNames.has(eff.target.trim())) {
          pushIssue({
            code: 'EFFECT_DANGLING_REF',
            severity: 'warn',
            targetId: d.id,
            targetLabel: effTarget,
            message: `「${effTarget}」指定的角色目标「${eff.target.trim()}」未在静态角色词条或初始人物表中找到（若为动态 NPC 请确认名称拼写）`,
          });
        } else if (scope === 'faction' && eff.target?.trim() && !staticFactionNames.has(eff.target.trim())) {
          pushIssue({
            code: 'EFFECT_DANGLING_REF',
            severity: 'warn',
            targetId: d.id,
            targetLabel: effTarget,
            message: `「${effTarget}」指定的势力目标「${eff.target.trim()}」未在静态机构词条或初始实体中找到`,
          });
        }
        if (!Number.isFinite(Number(eff.value))) {
          pushIssue({
            code: 'EFFECT_DANGLING_REF',
            severity: 'error',
            targetId: d.id,
            targetLabel: effTarget,
            message: `「${effTarget}」的指标变动值 value 必须为有限数字`,
          });
        }
        if (
          (scope === 'protagonist' && !caps.protagonistMetrics) ||
          (scope === 'character' && !caps.characterMetrics) ||
          (scope === 'faction' && !caps.factionMetrics)
        ) {
          pushIssue({
            code: 'EFFECT_CAPABILITY_DISABLED',
            severity: 'warn',
            targetId: d.id,
            targetLabel: effTarget,
            message: `「${effTarget}」修改 ${scope} 指标，但对应的 capabilities.entityMetrics.${scope} 未开启，运行时将被裁剪跳过`,
          });
        }
      } else if (eff.kind === 'module') {
        const mod = moduleById.get(eff.moduleId);
        if (!mod) {
          pushIssue({
            code: 'EFFECT_DANGLING_REF',
            severity: 'error',
            targetId: d.id,
            targetLabel: effTarget,
            message: `「${effTarget}」引用了不存在的自定义模块 moduleId「${eff.moduleId || ''}」`,
          });
        } else {
          const validOp =
            (mod.schema === 'kv_map' && (eff.op === 'set' || eff.op === 'remove')) ||
            (mod.schema === 'metric_map' && (eff.op === 'set' || eff.op === 'delta' || eff.op === 'remove')) ||
            (mod.schema === 'item_list' && (eff.op === 'upsert' || eff.op === 'remove'));
          if (!validOp) {
            pushIssue({
              code: 'EFFECT_DANGLING_REF',
              severity: 'error',
              targetId: d.id,
              targetLabel: effTarget,
              message: `「${effTarget}」对 ${mod.schema} 模块「${mod.id}」使用了不兼容操作 op="${eff.op}"`,
            });
          }
          if (!eff.key?.trim()) {
            pushIssue({
              code: 'EFFECT_DANGLING_REF',
              severity: 'error',
              targetId: d.id,
              targetLabel: effTarget,
              message: `「${effTarget}」缺少模块字段或条目标题 key`,
            });
          } else if (mod.schema !== 'item_list' && mod.fields?.length && !mod.fields.some((f) => f.key === eff.key)) {
            pushIssue({
              code: 'EFFECT_DANGLING_REF',
              severity: 'error',
              targetId: d.id,
              targetLabel: effTarget,
              message: `「${effTarget}」引用了模块「${mod.id}」白名单外的字段 key「${eff.key}」`,
            });
          }
          if (mod.schema !== 'item_list' && eff.countDelta !== undefined) {
            pushIssue({
              code: 'EFFECT_DANGLING_REF',
              severity: 'error',
              targetId: d.id,
              targetLabel: effTarget,
              message: `「${effTarget}」仅 item_list 模块支持 countDelta，${mod.schema} 模块「${mod.id}」不可使用 countDelta`,
            });
          }
          if (mod.schema === 'metric_map' && eff.op !== 'remove') {
            const rawVal = eff.op === 'set' ? (eff.value ?? eff.delta) : (eff.delta ?? eff.value);
            const hasNum = rawVal !== undefined && String(rawVal).trim() !== '';
            const num = Number(rawVal);
            if (!hasNum || !Number.isFinite(num)) {
              pushIssue({
                code: 'EFFECT_DANGLING_REF',
                severity: 'error',
                targetId: d.id,
                targetLabel: effTarget,
                message: `「${effTarget}」对 metric_map 模块「${mod.id}」执行 ${eff.op} 时缺少有限数值`,
              });
            }
          }
          if (eff.count !== undefined && eff.countDelta !== undefined) {
            pushIssue({
              code: 'EFFECT_DANGLING_REF',
              severity: 'warn',
              targetId: d.id,
              targetLabel: effTarget,
              message: `「${effTarget}」同时配置了绝对 count 与相对 countDelta（运行时将以绝对 count 优先）`,
            });
          }
        }
      } else if (eff.kind === 'phase') {
        const phaseKeys = Object.keys(meta.phaseNames || {});
        if (
          !Number.isInteger(eff.phase) ||
          eff.phase < 1 ||
          eff.phase > 20 ||
          (phaseKeys.length > 0 && !(eff.phase in meta.phaseNames))
        ) {
          pushIssue({
            code: 'EFFECT_DANGLING_REF',
            severity: 'error',
            targetId: d.id,
            targetLabel: effTarget,
            message: `「${effTarget}」的目标阶段 phase=${eff.phase} 未在 meta.phaseNames 中声明`,
          });
        }
        if (!caps.storyPhases) {
          pushIssue({
            code: 'EFFECT_CAPABILITY_DISABLED',
            severity: 'warn',
            targetId: d.id,
            targetLabel: effTarget,
            message: `「${effTarget}」执行阶段跃迁，但 capabilities.storyPhases 未开启，运行时将被裁剪跳过`,
          });
        } else if (eff.scriptState?.trim() && !caps.referenceTimeline) {
          pushIssue({
            code: 'EFFECT_CAPABILITY_DISABLED',
            severity: 'warn',
            targetId: d.id,
            targetLabel: effTarget,
            message: `「${effTarget}」配置了 scriptState="${eff.scriptState}"，但 capabilities.referenceTimeline 未开启，运行时仅推进 phase 并剥离 scriptState`,
          });
        }
      } else if (eff.kind === 'world_entity') {
        if (!eff.name?.trim()) {
          pushIssue({
            code: 'EFFECT_DANGLING_REF',
            severity: 'error',
            targetId: d.id,
            targetLabel: effTarget,
            message: `「${effTarget}」的 world_entity 缺少实体名称 name`,
          });
        }
        if (eff.count !== undefined && eff.countDelta !== undefined) {
          pushIssue({
            code: 'EFFECT_DANGLING_REF',
            severity: 'warn',
            targetId: d.id,
            targetLabel: effTarget,
            message: `「${effTarget}」同时配置了绝对 count 与相对 countDelta（运行时将以绝对 count 优先）`,
          });
        }
        if (eff.owner?.trim() && !isProtagonistPlaceholder(eff.owner) && !staticCharNames.has(eff.owner.trim())) {
          pushIssue({
            code: 'EFFECT_DANGLING_REF',
            severity: 'warn',
            targetId: d.id,
            targetLabel: effTarget,
            message: `「${effTarget}」的归属人 owner「${eff.owner.trim()}」未在静态角色词条或初始人物表中找到`,
          });
        }
        if (!caps.worldEntitiesEnabled || !caps.worldEntityKinds.has(eff.entityKind)) {
          pushIssue({
            code: 'EFFECT_CAPABILITY_DISABLED',
            severity: 'warn',
            targetId: d.id,
            targetLabel: effTarget,
            message: `「${effTarget}」操作世界实体类型「${eff.entityKind}」，但 capabilities.worldEntities 未启用该类型，运行时将被裁剪跳过`,
          });
        }
      } else if (eff.kind === 'bucket') {
        if (!eff.bucketKey?.trim() || !bucketKeySet.has(eff.bucketKey)) {
          pushIssue({
            code: 'EFFECT_DANGLING_REF',
            severity: 'error',
            targetId: d.id,
            targetLabel: effTarget,
            message: `「${effTarget}」引用了未声明的账本桶 bucketKey「${eff.bucketKey || ''}」`,
          });
        }
        if (!eff.entryKey?.trim() || !eff.value?.trim()) {
          pushIssue({
            code: 'EFFECT_DANGLING_REF',
            severity: 'error',
            targetId: d.id,
            targetLabel: effTarget,
            message: `「${effTarget}」的账本条目缺少非空 entryKey 或 value`,
          });
        }
      }
    }
  }

  // DFS 循环依赖检测（requiredDirectivesFired / excludedDirectivesFired）：按场景逐场景校验
  const reportedCycle = new Set<string>();
  for (const scenario of scenarios) {
    const scopedDirectives = (meta.storyDirectives || []).filter((d) => isVisibleInScenario(d, scenario.id));
    const scopedIds = new Set(scopedDirectives.map((d) => d.id));
    const adj = new Map<string, string[]>();
    for (const d of scopedDirectives) {
      const deps = new Set<string>();
      for (const atom of [...collectAtomicConditions(d.condition), ...collectAtomicConditions(d.resolvedCondition)]) {
        for (const dep of [...(atom.requiredDirectivesFired || []), ...(atom.excludedDirectivesFired || [])]) {
          if (scopedIds.has(dep)) deps.add(dep);
        }
      }
      adj.set(d.id, [...deps]);
    }
    const visitState = new Map<string, 0 | 1 | 2>();
    const dfsCycle = (nodeId: string, stack: string[]) => {
      visitState.set(nodeId, 1);
      for (const nextId of adj.get(nodeId) || []) {
        const st = visitState.get(nextId) ?? 0;
        if (st === 1) {
          const cycleKey = `${scenario.id}:${[...stack, nextId].slice(stack.indexOf(nextId)).sort().join('->')}`;
          if (!reportedCycle.has(cycleKey)) {
            reportedCycle.add(cycleKey);
            const d = directiveById.get(nodeId);
            pushIssue({
              code: 'DIRECTIVE_CYCLE',
              severity: 'error',
              targetId: nodeId,
              targetLabel: d?.title || nodeId,
              message: `剧情指令存在前置条件循环依赖（场景「${scenario.title}」）：${[...stack, nextId].join(' → ')}`,
            });
          }
        } else if (st === 0) {
          dfsCycle(nextId, [...stack, nextId]);
        }
      }
      visitState.set(nodeId, 2);
    };
    for (const d of scopedDirectives) {
      if ((visitState.get(d.id) ?? 0) === 0) dfsCycle(d.id, [d.id]);
    }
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

  // ===== 场景引用与场景状态校验（v0.17 Scenario 契约） =====
  const scenarioIdSet = new Set(scenarios.map((sc) => sc.id));
  const scenarioById = new Map(scenarios.map((sc) => [sc.id, sc]));
  const checkScenarioRefs = (ids: string[] | undefined, targetId: string, targetLabel: string) => {
    if (!Array.isArray(ids) || ids.length === 0) return;
    for (const rawId of ids) {
      const cleanId = typeof rawId === 'string' ? rawId.trim() : '';
      if (!cleanId || !scenarioIdSet.has(cleanId)) {
        pushIssue({
          code: 'UNKNOWN_SCENARIO_REF',
          severity: 'error',
          targetId,
          targetLabel,
          message: `「${targetLabel}」引用了未注册的场景 scenarioId「${String(rawId)}」`,
        });
      }
    }
  };
  for (const e of entities) checkScenarioRefs(e.scenarioIds, e.id, e.comment);
  for (const r of relations) checkScenarioRefs(r.scenarioIds, r.id, `${r.fromName} ↔ ${r.toName}`);
  for (const d of meta.storyDirectives || []) checkScenarioRefs(d.scenarioIds, d.id, d.title);

  // 2. DUPLICATE_CHAR_MVU_NAME (error)：按场景逐场景校验（跨场景互斥角色不误报）
  for (const scenario of scenarios) {
    const ownersByMvu = new Map<string, WorldPackEntity[]>();
    for (const e of entities) {
      if (e.category !== 'character' || !isVisibleInScenario(e, scenario.id)) continue;
      for (const mn of e.mvuNames || []) {
        const clean = mn.trim();
        if (!clean) continue;
        const owners = ownersByMvu.get(clean) || [];
        owners.push(e);
        ownersByMvu.set(clean, owners);
      }
    }
    for (const [name, owners] of ownersByMvu.entries()) {
      if (owners.length > 1) {
        pushIssue({
          code: 'DUPLICATE_CHAR_MVU_NAME',
          severity: 'error',
          targetId: owners.map((o) => o.id).join(','),
          targetLabel: name,
          message: `场景「${scenario.title}」中存在 ${owners.length} 个角色实体声明了相同的状态树主键「${name}」：${owners.map((o) => o.id).join('、')}`,
        });
      }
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

  // 6. DANGLING_RELATION_NAME (warn)：按场景逐场景校验，避免跨时期角色误报或漏检
  const reportedDangling = new Set<string>();
  for (const scenario of scenarios) {
    const knownRelNames = new Set<string>([
      meta.protagonistName,
      ...Object.keys(scenario.initialState.characters || {}),
    ]);
    for (const e of entities) {
      if (!isVisibleInScenario(e, scenario.id)) continue;
      for (const mn of e.mvuNames || []) if (mn.trim()) knownRelNames.add(mn.trim());
      for (const al of e.aliases || []) if (al.trim()) knownRelNames.add(al.trim());
    }
    for (const r of relations) {
      if (!isVisibleInScenario(r, scenario.id)) continue;
      if (!isProtagonistPlaceholder(r.fromName) && !knownRelNames.has(r.fromName)) {
        const key = `${scenario.id}:${r.id}:from`;
        if (!reportedDangling.has(key)) {
          reportedDangling.add(key);
          pushIssue({
            code: 'DANGLING_RELATION_NAME',
            severity: 'warn',
            targetId: r.id,
            targetLabel: `${r.fromName} ↔ ${r.toName}`,
            message: `场景「${scenario.title}」的关系边起端「${r.fromName}」未出现在实体 mvuNames/aliases 或初始人物表中`,
          });
        }
      }
      if (!isProtagonistPlaceholder(r.toName) && !knownRelNames.has(r.toName)) {
        const key = `${scenario.id}:${r.id}:to`;
        if (!reportedDangling.has(key)) {
          reportedDangling.add(key);
          pushIssue({
            code: 'DANGLING_RELATION_NAME',
            severity: 'warn',
            targetId: r.id,
            targetLabel: `${r.fromName} ↔ ${r.toName}`,
            message: `场景「${scenario.title}」的关系边终端「${r.toName}」未出现在实体 mvuNames/aliases 或初始人物表中`,
          });
        }
      }
    }
  }

  // 24. UNKNOWN_SCENARIO_REF / 25. SCENARIO_WITHOUT_OPENING / 26. SCENARIO_STATE_INVALID
  for (const scenario of scenarios) {
    if (!openings.some((op) => op.scenarioId === scenario.id)) {
      pushIssue({
        code: 'SCENARIO_WITHOUT_OPENING',
        severity: 'error',
        targetId: scenario.id,
        targetLabel: scenario.title,
        message: `开局场景「${scenario.title}」名下没有任何开场白（每个场景至少需保留 1 条开场白）`,
      });
    }
    const st = scenario.initialState;
    const phase = st?.world?.phase;
    const invalidPhaseRange = !Number.isInteger(phase) || phase < 1 || phase > 20;
    const phaseKeys = Object.keys(meta.phaseNames || {});
    const undeclaredPhase =
      caps.storyPhases &&
      phaseKeys.length > 0 &&
      !Object.prototype.hasOwnProperty.call(meta.phaseNames || {}, String(phase));
    if (invalidPhaseRange || undeclaredPhase) {
      pushIssue({
        code: 'SCENARIO_STATE_INVALID',
        severity: 'error',
        targetId: scenario.id,
        targetLabel: scenario.title,
        message: `开局场景「${scenario.title}」的初始阶段 phase=${String(phase)} 超出 1..20 或未在 meta.phaseNames 中声明`,
      });
    }
    if (declaredRegions.size > 0) {
      const badRegions: string[] = [];
      const worldRegion = st?.world?.region?.trim();
      if (worldRegion && worldRegion !== '通用' && !declaredRegions.has(worldRegion)) badRegions.push(worldRegion);
      for (const ch of Object.values(st?.characters || {})) {
        const r = ch.region?.trim();
        if (r && r !== '通用' && !declaredRegions.has(r) && !badRegions.includes(r)) badRegions.push(r);
      }
      for (const we of Object.values(st?.worldEntities || {})) {
        const r = we.region?.trim();
        if (r && r !== '通用' && !declaredRegions.has(r) && !badRegions.includes(r)) badRegions.push(r);
      }
      if (badRegions.length > 0) {
        pushIssue({
          code: 'SCENARIO_STATE_INVALID',
          severity: 'error',
          targetId: scenario.id,
          targetLabel: scenario.title,
          message: `开局场景「${scenario.title}」引用了未在 meta.regions 注册的大区：${badRegions.join('、')}`,
        });
      }
    }
  }

  // 7. OPENING_REGION_UNMATCHED (warn)：基于所属场景的 initialState.world.location 与该场景可见实体做多区匹配
  for (const op of openings) {
    const ownerScenario = scenarioById.get(op.scenarioId);
    if (!ownerScenario) {
      pushIssue({
        code: 'UNKNOWN_SCENARIO_REF',
        severity: 'error',
        targetId: op.id,
        targetLabel: op.title,
        message: `开场白「${op.title}」引用的所属场景 scenarioId「${op.scenarioId}」不存在`,
      });
      continue;
    }
    if (isMultiRegion) {
      const scopedEntities = entities.filter((e) => isVisibleInScenario(e, ownerScenario.id));
      const resolvedState = resolveScenarioOpeningState({
        scenario: ownerScenario,
        opening: op,
        meta,
        allEntities: scopedEntities,
      });
      const loc = resolvedState.world.location.trim();
      const matched = resolveCurrentRegion(
        loc,
        { ...meta, capabilities: { ...meta.capabilities, regions: true } },
        scopedEntities,
        resolvedState.worldEntities,
      );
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
      scenarios: scenarios.length,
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
