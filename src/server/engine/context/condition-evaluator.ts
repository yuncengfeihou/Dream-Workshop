import { summarizeStateEffects } from '../../../shared/state-effects.js';
import {
  interpolateProtagonistPlaceholders,
  isProtagonistPlaceholder,
} from '../../../shared/protagonist-placeholders.js';
import {
  hasAnyCondition,
  makeWorldEntityKey,
  resolveMeterDefault,
  resolveModuleFieldDefault,
  resolveWorldCapabilities,
} from '../../../shared/world-capabilities.js';
import type {
  ConditionSpec,
  CustomModuleDef,
  DirectiveEvaluationDetail,
  LiveWorldState,
  MetricCompareOp,
  StoryDirective,
  WorldPackEntity,
  WorldPackMeta,
} from '../../../shared/types.js';
import { EntityCanonicalizer, WorldEntityCanonicalizer } from '../entity-canonicalizer.js';

export interface ConditionEvalContext {
  state: LiveWorldState;
  currentRegion: string;
  meta?: Pick<
    WorldPackMeta,
    'capabilities' | 'meters' | 'characterMetrics' | 'factionMetrics' | 'customModules' | 'storyDirectives' | 'protagonistName'
  >;
  allEntities?: WorldPackEntity[];
  charCanonicalizer?: EntityCanonicalizer;
  worldEntityCanonicalizer?: WorldEntityCanonicalizer;
}

export interface ConditionEvalResult {
  hasConditions: boolean;
  matched: boolean;
  failedChecks: string[];
}

function compareMetricValue(actual: number, op: MetricCompareOp, expected: number): boolean {
  switch (op) {
    case 'gte':
      return actual >= expected;
    case 'gt':
      return actual > expected;
    case 'lte':
      return actual <= expected;
    case 'lt':
      return actual < expected;
    case 'eq':
      return actual === expected;
    case 'neq':
      return actual !== expected;
  }
}

function formatOpSymbol(op: MetricCompareOp): string {
  switch (op) {
    case 'gte':
      return '>=';
    case 'gt':
      return '>';
    case 'lte':
      return '<=';
    case 'lt':
      return '<';
    case 'eq':
      return '==';
    case 'neq':
      return '!=';
  }
}

function evaluateAtomicCondition(
  cond: Omit<ConditionSpec, 'anyOf'>,
  ctx: ConditionEvalContext,
): { matched: boolean; failedChecks: string[] } {
  const { state, currentRegion, meta, allEntities } = ctx;
  const charCanon =
    ctx.charCanonicalizer ?? new EntityCanonicalizer({ entities: allEntities, state });
  const weCanon =
    ctx.worldEntityCanonicalizer ?? new WorldEntityCanonicalizer({ entities: allEntities, state });
  const failed: string[] = [];
  const protagonistName = state.protagonist.name.trim() || meta?.protagonistName?.trim() || '';
  const resolvePlaceholderName = (raw: string | undefined): string =>
    isProtagonistPlaceholder(raw) ? protagonistName : raw || '';

  if (cond.minElapsedDays !== undefined && state.world.elapsedDays < cond.minElapsedDays) {
    failed.push(`elapsedDays=${state.world.elapsedDays} < minElapsedDays=${cond.minElapsedDays}`);
  }
  if (cond.maxElapsedDays !== undefined && state.world.elapsedDays > cond.maxElapsedDays) {
    failed.push(`elapsedDays=${state.world.elapsedDays} > maxElapsedDays=${cond.maxElapsedDays}`);
  }
  if (cond.minPhase !== undefined && state.world.phase < cond.minPhase) {
    failed.push(`phase=${state.world.phase} < minPhase=${cond.minPhase}`);
  }
  if (cond.maxPhase !== undefined && state.world.phase > cond.maxPhase) {
    failed.push(`phase=${state.world.phase} > maxPhase=${cond.maxPhase}`);
  }

  if (Array.isArray(cond.requiredRegions) && cond.requiredRegions.length > 0) {
    const ok = currentRegion
      ? cond.requiredRegions.includes(currentRegion)
      : cond.requiredRegions.some((r) => state.world.location.includes(r));
    if (!ok) {
      failed.push(`region=${currentRegion || state.world.location} not in [${cond.requiredRegions.join(',')}]`);
    }
  }
  if (Array.isArray(cond.excludedRegions) && cond.excludedRegions.length > 0) {
    const hit = currentRegion
      ? cond.excludedRegions.includes(currentRegion)
      : cond.excludedRegions.some((r) => state.world.location.includes(r));
    if (hit) {
      failed.push(`region=${currentRegion || state.world.location} excluded by [${cond.excludedRegions.join(',')}]`);
    }
  }

  if (Array.isArray(cond.requiredBucketMatches)) {
    for (const matcher of cond.requiredBucketMatches) {
      const bucket = state.buckets[matcher.bucketKey] || {};
      const ok = matcher.entryKey
        ? String(bucket[matcher.entryKey] || '').includes(matcher.includes)
        : Object.values(bucket).some((v) => String(v || '').includes(matcher.includes));
      if (!ok) {
        failed.push(`bucket ${matcher.bucketKey}${matcher.entryKey ? `.${matcher.entryKey}` : ''} missing "${matcher.includes}"`);
      }
    }
  }
  if (Array.isArray(cond.excludedBucketMatches)) {
    for (const matcher of cond.excludedBucketMatches) {
      const bucket = state.buckets[matcher.bucketKey] || {};
      const hit = matcher.entryKey
        ? String(bucket[matcher.entryKey] || '').includes(matcher.includes)
        : Object.values(bucket).some((v) => String(v || '').includes(matcher.includes));
      if (hit) {
        failed.push(`bucket ${matcher.bucketKey}${matcher.entryKey ? `.${matcher.entryKey}` : ''} matched excluded "${matcher.includes}"`);
      }
    }
  }

  if (Array.isArray(cond.metricChecks)) {
    for (const mc of cond.metricChecks) {
      let actual: number;
      if (mc.scope === 'protagonist') {
        const def = (meta?.meters || []).find((m) => m.key === mc.key);
        const raw = state.protagonist.meters?.[mc.key];
        actual = typeof raw === 'number' && Number.isFinite(raw) ? raw : resolveMeterDefault(def);
      } else if (mc.scope === 'character') {
        const targetName = charCanon.canonicalizeName(resolvePlaceholderName(mc.target));
        const def = (meta?.characterMetrics || []).find((m) => m.key === mc.key);
        const raw = targetName ? state.characters[targetName]?.metrics?.[mc.key] : undefined;
        actual = typeof raw === 'number' && Number.isFinite(raw) ? raw : resolveMeterDefault(def);
      } else if (mc.scope === 'faction') {
        const canonName = weCanon.canonicalizeName('faction', resolvePlaceholderName(mc.target));
        const key = canonName ? makeWorldEntityKey('faction', canonName) : '';
        const def = (meta?.factionMetrics || []).find((m) => m.key === mc.key);
        const raw = key ? state.worldEntities?.[key]?.metrics?.[mc.key] : undefined;
        actual = typeof raw === 'number' && Number.isFinite(raw) ? raw : resolveMeterDefault(def);
      } else {
        const modId = (mc.target || '').trim();
        const modDef = (meta?.customModules || []).find((m) => m.id === modId);
        const fieldDef = modDef?.fields?.find((f) => f.key === mc.key);
        const modState = state.modules?.[modId];
        const raw = modState?.kind === 'metric_map' ? modState.values?.[mc.key] : undefined;
        actual =
          typeof raw === 'number' && Number.isFinite(raw)
            ? raw
            : Number(resolveModuleFieldDefault(fieldDef, 'metric_map'));
      }
      if (!compareMetricValue(actual, mc.op, mc.value)) {
        failed.push(
          `metric ${mc.scope}${mc.target ? `(${mc.target})` : ''}.${mc.key}=${actual} not ${formatOpSymbol(mc.op)} ${mc.value}`,
        );
      }
    }
  }

  if (Array.isArray(cond.moduleKvChecks)) {
    for (const kv of cond.moduleKvChecks) {
      const modDef = (meta?.customModules || []).find((m) => m.id === kv.moduleId);
      const fieldDef = modDef?.fields?.find((f) => f.key === kv.key);
      const modState = state.modules?.[kv.moduleId];
      const rawVal =
        modState?.kind === 'kv_map' && modState.entries?.[kv.key] !== undefined
          ? modState.entries[kv.key]
          : String(resolveModuleFieldDefault(fieldDef, 'kv_map'));
      let hit = true;
      if (kv.equals !== undefined) hit = hit && rawVal === kv.equals;
      if (kv.includes !== undefined) hit = hit && rawVal.includes(kv.includes);
      const ok = kv.negate ? !hit : hit;
      if (!ok) {
        failed.push(`moduleKv ${kv.moduleId}.${kv.key}="${rawVal}" failed`);
      }
    }
  }

  if (Array.isArray(cond.moduleListChecks)) {
    for (const lc of cond.moduleListChecks) {
      const modState = state.modules?.[lc.moduleId];
      const items = modState?.kind === 'item_list' ? modState.items : [];
      const found = items.find((it) => it.name === lc.itemName);
      if (lc.absent) {
        if (found) failed.push(`moduleList ${lc.moduleId} unexpectedly contains "${lc.itemName}"`);
      } else if (!found) {
        failed.push(`moduleList ${lc.moduleId} missing "${lc.itemName}"`);
      } else if (lc.minCount !== undefined && (found.count ?? 1) < lc.minCount) {
        failed.push(`moduleList ${lc.moduleId}.${lc.itemName}.count=${found.count ?? 1} < ${lc.minCount}`);
      }
    }
  }

  if (Array.isArray(cond.characterChecks)) {
    for (const cc of cond.characterChecks) {
      const canonName = charCanon.canonicalizeName(resolvePlaceholderName(cc.name));
      const actualStatus = state.characters[canonName]?.status ?? '未登场';
      const hit = actualStatus === cc.status;
      const ok = cc.negate ? !hit : hit;
      if (!ok) {
        failed.push(`character ${canonName}.status=${actualStatus} (${cc.negate ? 'expected !=' : 'expected =='}${cc.status})`);
      }
    }
  }

  if (Array.isArray(cond.worldEntityChecks)) {
    for (const wc of cond.worldEntityChecks) {
      const worldEntities = state.worldEntities || {};
      let matchedEnt = undefined as LiveWorldState['worldEntities'] extends Record<string, infer V> | undefined
        ? V | undefined
        : never;
      if (wc.kind) {
        const canonName = weCanon.canonicalizeName(wc.kind, wc.name);
        matchedEnt = worldEntities[makeWorldEntityKey(wc.kind, canonName)];
      } else {
        const inferred = weCanon.findKindAndCanonical(wc.name);
        if (inferred) {
          matchedEnt = worldEntities[makeWorldEntityKey(inferred.kind, inferred.canonical)];
        }
        if (!matchedEnt) {
          matchedEnt = Object.values(worldEntities).find((e) => e.name === wc.name);
        }
      }

      if (wc.absent) {
        if (
          matchedEnt &&
          matchedEnt.status !== 'destroyed' &&
          matchedEnt.status !== 'consumed' &&
          matchedEnt.status !== 'lost' &&
          matchedEnt.status !== 'archived'
        ) {
          failed.push(`worldEntity "${wc.name}" unexpectedly present (${matchedEnt.status})`);
        }
        continue;
      }

      if (!matchedEnt) {
        failed.push(`worldEntity "${wc.name}" absent`);
        continue;
      }
      if (
        wc.status === undefined &&
        (matchedEnt.status === 'destroyed' ||
          matchedEnt.status === 'consumed' ||
          matchedEnt.status === 'lost' ||
          matchedEnt.status === 'archived')
      ) {
        failed.push(`worldEntity "${matchedEnt.name}".status=${matchedEnt.status} (gone)`);
      }
      if (wc.status !== undefined && matchedEnt.status !== wc.status) {
        failed.push(`worldEntity "${matchedEnt.name}".status=${matchedEnt.status} != ${wc.status}`);
      }
      if (wc.owner !== undefined || wc.ownerRole === 'protagonist') {
        const expectedOwner = charCanon.canonicalizeName(
          wc.ownerRole === 'protagonist' ? state.protagonist.name : resolvePlaceholderName(wc.owner),
        );
        if ((matchedEnt.owner || '') !== expectedOwner) {
          failed.push(`worldEntity "${matchedEnt.name}".owner=${matchedEnt.owner || '无'} != ${expectedOwner}`);
        }
      }
      if (wc.minCount !== undefined && (matchedEnt.count ?? 1) < wc.minCount) {
        failed.push(`worldEntity "${matchedEnt.name}".count=${matchedEnt.count ?? 1} < ${wc.minCount}`);
      }
    }
  }

  const dirStates = state.directiveStates || {};
  if (Array.isArray(cond.requiredDirectivesFired)) {
    for (const did of cond.requiredDirectivesFired) {
      const st = dirStates[did]?.status;
      if (st !== 'fired' && st !== 'resolved') {
        failed.push(`directive "${did}" not fired yet`);
      }
    }
  }
  if (Array.isArray(cond.excludedDirectivesFired)) {
    for (const did of cond.excludedDirectivesFired) {
      const st = dirStates[did]?.status;
      if (st === 'fired' || st === 'resolved') {
        failed.push(`directive "${did}" already ${st} (excluded)`);
      }
    }
  }

  return {
    matched: failed.length === 0,
    failedChecks: failed,
  };
}

/**
 * 纯函数 0ms 声明式条件核求值器（支持全部 ConditionSpec 字段与 1 层 anyOf）
 */
export function evaluateConditionSpec(
  cond: ConditionSpec | undefined,
  ctx: ConditionEvalContext,
): ConditionEvalResult {
  if (!hasAnyCondition(cond)) {
    return { hasConditions: false, matched: true, failedChecks: [] };
  }
  const spec = cond!;
  const root = evaluateAtomicCondition(spec, ctx);
  if (!root.matched) {
    return { hasConditions: true, matched: false, failedChecks: root.failedChecks };
  }

  if (Array.isArray(spec.anyOf) && spec.anyOf.length > 0) {
    const branchFailures: string[] = [];
    for (let i = 0; i < spec.anyOf.length; i += 1) {
      const branch = spec.anyOf[i];
      if (!branch || typeof branch !== 'object') continue;
      const bRes = evaluateAtomicCondition(branch, ctx);
      if (bRes.matched) {
        return { hasConditions: true, matched: true, failedChecks: [] };
      }
      branchFailures.push(`anyOf[${i}]: ${bRes.failedChecks.join('; ')}`);
    }
    return {
      hasConditions: true,
      matched: false,
      failedChecks: branchFailures.length > 0 ? branchFailures : ['anyOf unmet'],
    };
  }

  return { hasConditions: true, matched: true, failedChecks: [] };
}

export interface EvaluatedStoryDirectivesResult {
  activeDirectives: StoryDirective[];
  visibleDirectives: StoryDirective[];
  triggeredOnceDirectiveIds: string[];
  preTurnResolvedDirectiveIds: string[];
  evaluations: DirectiveEvaluationDetail[];
  storyDirectivesText: string;
}

const DIRECTIVE_KIND_LABELS: Record<StoryDirective['kind'], string> = {
  scheduled_event: '既定日程',
  stage_shift: '阶段跃迁',
  condition_rule: '世界/副本规则',
  ending: '结局分支',
  custom: '特殊指令',
};

export function formatStoryDirectivesXmlText(
  directives: StoryDirective[],
  options?: {
    triggeredOnceIdSet?: Set<string>;
    meta?: WorldPackMeta;
    suppressEffects?: boolean;
    protagonistName?: string;
  },
): string {
  if (directives.length === 0) return '';
  const activeProtagonist =
    options?.protagonistName?.trim() || options?.meta?.protagonistName?.trim() || '';
  const summaryMeta =
    options?.meta && activeProtagonist && options.meta.protagonistName !== activeProtagonist
      ? { ...options.meta, protagonistName: activeProtagonist }
      : options?.meta;
  return directives
    .map((d) => {
      const kindLabel = DIRECTIVE_KIND_LABELS[d.kind] || d.kind;
      const lifeLabel =
        d.lifecycle === 'once'
          ? '单次生效'
          : d.lifecycle === 'until_resolved'
            ? '持续至核销'
            : '条件常驻';
      const titleText = activeProtagonist
        ? interpolateProtagonistPlaceholders(d.title, activeProtagonist)
        : d.title;
      const instructionText = activeProtagonist
        ? interpolateProtagonistPlaceholders(d.instruction, activeProtagonist)
        : d.instruction;
      let line = `- [${kindLabel}·${lifeLabel}] ${titleText}：${instructionText}`;
      if (
        !options?.suppressEffects &&
        summaryMeta &&
        options?.triggeredOnceIdSet?.has(d.id) &&
        d.lifecycle !== 'persistent' &&
        Array.isArray(d.onFireEffects) &&
        d.onFireEffects.length > 0
      ) {
        const summaries = summarizeStateEffects(d.onFireEffects, summaryMeta);
        if (summaries.length > 0) {
          const hasPhase = d.onFireEffects.some((e) => e.kind === 'phase');
          const phaseNote = hasPhase ? '；含阶段跃迁，新阶段词条与目录自下一回展开' : '';
          line += `\n  ↳ 本回触发自动结算（随本回落笔后结算生效${phaseNote}）：${summaries.join('；')}`;
        }
      }
      return line;
    })
    .join('\n');
}

/**
 * 确定性裁决本轮 StoryDirectives：
 * - 回合前先裁决 resolvedCondition 已满足的 until_resolved 指令 -> preTurnResolvedDirectiveIds（写 layer=0）
 * - 按 priority 降序求值，支持 exclusiveGroup 互斥（仅限 once）
 * - Copilot 且未开考据天眼时仅透出 kind === 'condition_rule'
 */
export function evaluateStoryDirectives(params: {
  meta: WorldPackMeta;
  state: LiveWorldState;
  currentRegion: string;
  allEntities?: WorldPackEntity[];
  charCanonicalizer?: EntityCanonicalizer;
  worldEntityCanonicalizer?: WorldEntityCanonicalizer;
  copilotMode?: boolean;
  unlockHiddenLore?: boolean;
}): EvaluatedStoryDirectivesResult {
  const caps = resolveWorldCapabilities(params.meta);
  if (!caps.directives || !Array.isArray(params.meta.storyDirectives) || params.meta.storyDirectives.length === 0) {
    return {
      activeDirectives: [],
      visibleDirectives: [],
      triggeredOnceDirectiveIds: [],
      preTurnResolvedDirectiveIds: [],
      evaluations: [],
      storyDirectivesText: '',
    };
  }

  const evalCtx: ConditionEvalContext = {
    state: params.state,
    currentRegion: params.currentRegion,
    meta: params.meta,
    allEntities: params.allEntities,
    charCanonicalizer: params.charCanonicalizer,
    worldEntityCanonicalizer: params.worldEntityCanonicalizer,
  };
  const dirStates = params.state.directiveStates || {};
  const directives = [...params.meta.storyDirectives].sort(
    (a, b) => (b.priority ?? 0) - (a.priority ?? 0),
  );

  // 先识别历史已触发过 once 的互斥组
  const lockedExclusiveGroups = new Set<string>();
  for (const d of directives) {
    if (d.lifecycle === 'once' && d.exclusiveGroup) {
      const st = dirStates[d.id]?.status;
      if (st === 'fired' || st === 'resolved') {
        lockedExclusiveGroups.add(d.exclusiveGroup);
      }
    }
  }

  const activeDirectives: StoryDirective[] = [];
  const triggeredOnceDirectiveIds: string[] = [];
  const preTurnResolvedDirectiveIds: string[] = [];
  const evaluations: DirectiveEvaluationDetail[] = [];

  for (const d of directives) {
    const existing = dirStates[d.id];
    if (existing?.status === 'resolved') {
      evaluations.push({
        id: d.id,
        title: d.title,
        kind: d.kind,
        lifecycle: d.lifecycle,
        status: 'resolved',
      });
      continue;
    }

    if (d.lifecycle === 'once') {
      if (existing?.status === 'fired') {
        evaluations.push({
          id: d.id,
          title: d.title,
          kind: d.kind,
          lifecycle: d.lifecycle,
          status: 'fired_once',
        });
        continue;
      }
      if (d.exclusiveGroup && lockedExclusiveGroups.has(d.exclusiveGroup)) {
        evaluations.push({
          id: d.id,
          title: d.title,
          kind: d.kind,
          lifecycle: d.lifecycle,
          status: 'blocked_exclusive',
          failedChecks: [`exclusiveGroup "${d.exclusiveGroup}" locked`],
        });
        continue;
      }
      const res = evaluateConditionSpec(d.condition, evalCtx);
      if (res.matched) {
        activeDirectives.push(d);
        triggeredOnceDirectiveIds.push(d.id);
        if (d.exclusiveGroup) lockedExclusiveGroups.add(d.exclusiveGroup);
        evaluations.push({
          id: d.id,
          title: d.title,
          kind: d.kind,
          lifecycle: d.lifecycle,
          status: 'active',
        });
      } else {
        evaluations.push({
          id: d.id,
          title: d.title,
          kind: d.kind,
          lifecycle: d.lifecycle,
          status: 'unmet',
          failedChecks: res.failedChecks,
        });
      }
      continue;
    }

    if (d.lifecycle === 'until_resolved') {
      const condRes = evaluateConditionSpec(d.condition, evalCtx);
      const isPreviouslyFired = existing?.status === 'fired';
      if ((isPreviouslyFired || condRes.matched) && hasAnyCondition(d.resolvedCondition)) {
        const resolvedRes = evaluateConditionSpec(d.resolvedCondition, evalCtx);
        if (resolvedRes.matched) {
          preTurnResolvedDirectiveIds.push(d.id);
          evaluations.push({
            id: d.id,
            title: d.title,
            kind: d.kind,
            lifecycle: d.lifecycle,
            status: 'resolved',
          });
          continue;
        }
      }

      if (isPreviouslyFired) {
        activeDirectives.push(d);
        evaluations.push({
          id: d.id,
          title: d.title,
          kind: d.kind,
          lifecycle: d.lifecycle,
          status: 'active',
        });
      } else if (condRes.matched) {
        activeDirectives.push(d);
        triggeredOnceDirectiveIds.push(d.id);
        evaluations.push({
          id: d.id,
          title: d.title,
          kind: d.kind,
          lifecycle: d.lifecycle,
          status: 'active',
        });
      } else {
        evaluations.push({
          id: d.id,
          title: d.title,
          kind: d.kind,
          lifecycle: d.lifecycle,
          status: 'unmet',
          failedChecks: condRes.failedChecks,
        });
      }
      continue;
    }

    // persistent
    const pRes = evaluateConditionSpec(d.condition, evalCtx);
    if (pRes.matched) {
      activeDirectives.push(d);
      evaluations.push({
        id: d.id,
        title: d.title,
        kind: d.kind,
        lifecycle: d.lifecycle,
        status: 'active',
      });
    } else {
      evaluations.push({
        id: d.id,
        title: d.title,
        kind: d.kind,
        lifecycle: d.lifecycle,
        status: 'unmet',
        failedChecks: pRes.failedChecks,
      });
    }
  }

  const visibleDirectives =
    params.copilotMode && !params.unlockHiddenLore
      ? activeDirectives.filter((d) => d.kind === 'condition_rule')
      : activeDirectives;

  return {
    activeDirectives,
    visibleDirectives,
    triggeredOnceDirectiveIds,
    preTurnResolvedDirectiveIds,
    evaluations,
    storyDirectivesText: formatStoryDirectivesXmlText(visibleDirectives, {
      triggeredOnceIdSet: new Set(triggeredOnceDirectiveIds),
      meta: params.meta,
      suppressEffects: Boolean(params.copilotMode && !params.unlockHiddenLore),
      protagonistName: params.state.protagonist.name.trim() || params.meta.protagonistName,
    }),
  };
}

/**
 * 筛选当前 activeWhen 为真的 CustomModuleDef，并生成面向 Pass 2 L2 热区的实时模块块
 */
export function evaluateActiveCustomModules(params: {
  meta: WorldPackMeta;
  state: LiveWorldState;
  currentRegion: string;
  allEntities?: WorldPackEntity[];
  charCanonicalizer?: EntityCanonicalizer;
  worldEntityCanonicalizer?: WorldEntityCanonicalizer;
}): {
  activeModules: CustomModuleDef[];
  activeModuleIds: string[];
  customModulesText: string;
} {
  const defs = params.meta.customModules || [];
  if (defs.length === 0) {
    return { activeModules: [], activeModuleIds: [], customModulesText: '' };
  }
  const evalCtx: ConditionEvalContext = {
    state: params.state,
    currentRegion: params.currentRegion,
    meta: params.meta,
    allEntities: params.allEntities,
    charCanonicalizer: params.charCanonicalizer,
    worldEntityCanonicalizer: params.worldEntityCanonicalizer,
  };

  const activeModules: CustomModuleDef[] = [];
  for (const mod of defs) {
    if (mod.activeWhen && hasAnyCondition(mod.activeWhen)) {
      if (!evaluateConditionSpec(mod.activeWhen, evalCtx).matched) continue;
    }
    activeModules.push(mod);
  }

  const protagonistName = params.state.protagonist.name.trim() || params.meta.protagonistName;
  const promptSections: string[] = [];
  for (const mod of activeModules) {
    if (mod.showInPrompt === false) continue;
    const live = params.state.modules?.[mod.id];
    const labelText = protagonistName
      ? interpolateProtagonistPlaceholders(mod.label, protagonistName)
      : mod.label;
    const lines: string[] = [`▸ ${labelText}`];
    if (mod.writerRule?.trim()) {
      const ruleText = protagonistName
        ? interpolateProtagonistPlaceholders(mod.writerRule.trim(), protagonistName)
        : mod.writerRule.trim();
      lines.push(`  叙事指引：${ruleText}`);
    }
    if (mod.schema === 'kv_map') {
      const entries = live?.kind === 'kv_map' ? live.entries : {};
      const fieldPairs: string[] = [];
      const seenKeys = new Set<string>();
      for (const f of mod.fields || []) {
        seenKeys.add(f.key);
        const val = entries[f.key] ?? String(resolveModuleFieldDefault(f, 'kv_map'));
        if (val !== '') fieldPairs.push(`${f.label}：${val}`);
      }
      for (const [k, v] of Object.entries(entries)) {
        if (!seenKeys.has(k) && v !== '') fieldPairs.push(`${k}：${v}`);
      }
      lines.push(`  状态：${fieldPairs.join('｜') || '暂无记录'}`);
    } else if (mod.schema === 'metric_map') {
      const values = live?.kind === 'metric_map' ? live.values : {};
      const parts: string[] = [];
      const seenKeys = new Set<string>();
      for (const f of mod.fields || []) {
        seenKeys.add(f.key);
        const v = values[f.key] ?? Number(resolveModuleFieldDefault(f, 'metric_map'));
        parts.push(`${f.label}=${v}${f.max !== undefined ? `/${f.max}` : ''}`);
      }
      for (const [k, v] of Object.entries(values)) {
        if (!seenKeys.has(k)) parts.push(`${k}=${v}`);
      }
      lines.push(`  数值：${parts.join('｜') || '暂无记录'}`);
    } else {
      const items = live?.kind === 'item_list' ? live.items : [];
      if (items.length === 0) {
        lines.push('  条目：暂无');
      } else {
        lines.push(
          `  条目：${items
            .map((it) => `${it.name}${it.count !== undefined ? `×${it.count}` : ''}${it.tag ? `[${it.tag}]` : ''}${it.detail ? `(${it.detail})` : ''}`)
            .join('；')}`,
        );
      }
    }
    promptSections.push(lines.join('\n'));
  }

  return {
    activeModules,
    activeModuleIds: activeModules.map((m) => m.id),
    customModulesText: promptSections.join('\n\n'),
  };
}
