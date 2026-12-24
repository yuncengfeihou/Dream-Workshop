import { computeAgeReport } from '../../shared/calendar.js';
import { interpolateProtagonistPlaceholders } from '../../shared/protagonist-placeholders.js';
import { summarizeStateEffects } from '../../shared/state-effects.js';
import type {
  ActivationPolicy,
  CharacterLiveState,
  DirectiveStateEntry,
  LifeStatus,
  LiveWorldState,
  SaveMeta,
  WorldEntityKind,
  WorldEntityLiveState,
  WorldEntityStatus,
  WorldPackEntity,
  WorldPackMeta,
  WorldPackOpening,
  WorldPackRelation,
  WorldPackSimulateEntityResult,
  WorldPackSimulateRequest,
  WorldPackSimulateResponse,
} from '../../shared/types.js';
import { hasVolatileCondition, makeWorldEntityKey, resolveWorldCapabilities } from '../../shared/world-capabilities.js';
import { lintWorldPack } from '../../shared/worldpack-linter.js';
import { evaluateActiveCustomModules, evaluateStoryDirectives } from '../engine/context/condition-evaluator.js';
import { evaluateAutoEntityActivation, evaluateEntityAccess } from '../engine/context/entity-gate.js';
import { EntityCanonicalizer, WorldEntityCanonicalizer } from '../engine/entity-canonicalizer.js';
import { alignInitialStateRename, projectSaveStateWithIdentity } from '../engine/opening-state.js';
import {
  filterWorldPackForScenario,
  resolveScenarioOpeningState,
} from '../../shared/opening-state.js';
import { buildLiveScopedDirectory, resolveStickyCurrentRegion } from '../engine/pass0-compiler.js';
import { estimateTokens } from '../llm/retrieval.js';
import type { WorldPackLintRouteDeps, WorldPackSimulateRouteDeps } from './route-deps.js';

export function registerWorldPackLintRoutes(deps: WorldPackLintRouteDeps): void {
  const { app, openWorldPack, mergeDraftWorldPackMeta, normalizeWorldPackEntityInput, isPlainObject } = deps;

  app.get('/api/worldpacks/:id/lint', (c) => {
    const wp = openWorldPack(c.req.param('id'));
    const report = lintWorldPack({
      meta: wp.getMeta(),
      scenarios: wp.listScenarios(),
      entities: wp.listEntities(),
      relations: wp.listRelations(),
      openings: wp.listOpenings(),
    });
    return c.json({ report });
  });

  app.post('/api/worldpacks/:id/lint', async (c) => {
    const wp = openWorldPack(c.req.param('id'));
    const rawBody = await c.req.json().catch(() => null);
    if (!isPlainObject(rawBody)) {
      return c.json({ error: '请求体必须为 JSON 对象' }, 400);
    }
    const body = rawBody as {
      meta?: Partial<WorldPackMeta>;
      entity?: WorldPackEntity;
      opening?: WorldPackOpening;
      relation?: WorldPackRelation;
    };
    const curMeta = wp.getMeta();
    const curScenarios = wp.listScenarios();
    const persistedEntities = wp.listEntities();
    const persistedOpenings = wp.listOpenings();
    const persistedRelations = wp.listRelations();
    const baselineReport = lintWorldPack({
      meta: curMeta,
      scenarios: curScenarios,
      entities: persistedEntities,
      relations: persistedRelations,
      openings: persistedOpenings,
    });
    const draftMeta = mergeDraftWorldPackMeta(curMeta, body.meta);
    const draftScenarios = curScenarios.map((scenario) => ({
      ...scenario,
      initialState: alignInitialStateRename({
        previousInitialState: scenario.initialState,
        previousMeta: curMeta,
        initialState: scenario.initialState,
        meta: draftMeta,
      }),
    }));

    let draftEntities = persistedEntities;
    if (body.entity && typeof body.entity === 'object' && body.entity.id) {
      const normEnt = normalizeWorldPackEntityInput(body.entity);
      const idx = draftEntities.findIndex((e) => e.id === normEnt.id);
      if (idx >= 0) {
        draftEntities = draftEntities.map((e, i) => (i === idx ? normEnt : e));
      } else {
        draftEntities = [...draftEntities, normEnt];
      }
    }
    let draftOpenings = persistedOpenings;
    if (body.opening && typeof body.opening === 'object' && body.opening.id) {
      const idx = draftOpenings.findIndex((o) => o.id === body.opening!.id);
      if (idx >= 0) {
        draftOpenings = draftOpenings.map((o, i) => (i === idx ? body.opening! : o));
      } else {
        draftOpenings = [...draftOpenings, body.opening];
      }
    }
    let draftRelations = persistedRelations;
    if (body.relation && typeof body.relation === 'object' && body.relation.id) {
      const idx = draftRelations.findIndex((r) => r.id === body.relation!.id);
      if (idx >= 0) {
        draftRelations = draftRelations.map((r, i) => (i === idx ? body.relation! : r));
      } else {
        draftRelations = [...draftRelations, body.relation];
      }
    }

    const report = lintWorldPack({
      meta: draftMeta,
      scenarios: draftScenarios,
      entities: draftEntities,
      relations: draftRelations,
      openings: draftOpenings,
    });
    const issueKey = (issue: { code: string; targetId: string; message: string }) =>
      `${issue.code}::${issue.targetId}::${issue.message}`;
    const baselineKeys = new Set(baselineReport.errors.map(issueKey));
    const submittedTargetIds = new Set<string>();
    if (body.entity && typeof body.entity === 'object' && body.entity.id) {
      submittedTargetIds.add(String(body.entity.id));
    }
    if (body.opening && typeof body.opening === 'object' && body.opening.id) {
      submittedTargetIds.add(String(body.opening.id));
    }
    if (body.relation && typeof body.relation === 'object' && body.relation.id) {
      submittedTargetIds.add(String(body.relation.id));
    }
    const submittedMeta = body.meta !== undefined;
    const resourceTargetIds = new Set<string>([
      ...draftScenarios.map((s) => s.id),
      ...draftEntities.map((e) => e.id),
      ...draftOpenings.map((o) => o.id),
      ...draftRelations.map((r) => r.id),
    ]);
    const isMetaTarget = (targetId: string) => {
      const parts = targetId.split(',');
      return !parts.some((part) => resourceTargetIds.has(part));
    };
    const blockingErrors = report.errors.filter((issue) => {
      if (!baselineKeys.has(issueKey(issue))) return true;
      const targetParts = issue.targetId.split(',');
      if ([...submittedTargetIds].some((id) => targetParts.includes(id))) return true;
      if (submittedMeta && isMetaTarget(issue.targetId)) return true;
      return false;
    });
    return c.json({ report, blockingErrors });
  });
}

export function registerWorldPackSimulateRoutes(deps: WorldPackSimulateRouteDeps): void {
  const { app, openWorldPack, openSave, mergeDraftWorldPackMeta, isPlainObject } = deps;

  app.post('/api/worldpacks/:id/simulate', async (c) => {
    const wp = openWorldPack(c.req.param('id'));
    const curMeta = wp.getMeta();
    const rawEntities = wp.listEntities();
    const scenarios = wp.listScenarios();
    const openings = wp.listOpenings();

    const rawBody = await c.req.json().catch(() => null);
    if (rawBody !== null && !isPlainObject(rawBody)) {
      return c.json({ error: '请求体必须为 JSON 对象' }, 400);
    }
    const body = (rawBody || {}) as WorldPackSimulateRequest;

    if (body.draftMeta !== undefined && !isPlainObject(body.draftMeta)) {
      return c.json({ error: 'draftMeta 必须为合法对象' }, 400);
    }
    if (body.overrides !== undefined && !isPlainObject(body.overrides)) {
      return c.json({ error: 'overrides 必须为合法对象' }, 400);
    }
    if (body.scenarioId !== undefined && typeof body.scenarioId !== 'string') {
      return c.json({ error: 'scenarioId 必须为字符串' }, 400);
    }
    if (body.openingId !== undefined && typeof body.openingId !== 'string') {
      return c.json({ error: 'openingId 必须为字符串' }, 400);
    }

    let effectiveMeta: WorldPackMeta;
    try {
      effectiveMeta = mergeDraftWorldPackMeta(curMeta, body.draftMeta);
    } catch (err) {
      return c.json(
        { error: `草稿配置合并失败：${err instanceof Error ? err.message : String(err)}` },
        400,
      );
    }

    const requestedScenarioId = body.scenarioId?.trim() || '';
    const requestedOpeningId = body.openingId?.trim() || '';
    const hasBaseSave = typeof body.baseSaveId === 'string' && body.baseSaveId.trim().length > 0;
    let baseSaveStore: ReturnType<WorldPackSimulateRouteDeps['openSave']> | null = null;
    let baseSaveMeta: SaveMeta | null = null;
    let scenarioId = requestedScenarioId;

    if (hasBaseSave) {
      const baseSaveId = body.baseSaveId!.trim();
      const store = openSave(baseSaveId);
      const saveMeta = store.getMeta();
      if (saveMeta.worldPackId !== curMeta.id) {
        return c.json({ error: '所选存档不属于当前世界包，拒绝跨作品试演' }, 400);
      }
      if (requestedScenarioId && requestedScenarioId !== saveMeta.scenarioId) {
        return c.json(
          {
            error: '传入 baseSaveId 时试演强制继承原存档场景，不可传入冲突的 scenarioId',
            code: 'SIMULATE_BASE_SAVE_SCENARIO_MISMATCH',
          },
          400,
        );
      }
      if (requestedOpeningId) {
        const op = openings.find((o) => o.id === requestedOpeningId);
        if (!op || op.scenarioId !== saveMeta.scenarioId) {
          return c.json(
            {
              error: '传入 baseSaveId 时试演强制继承原存档场景，不可传入跨场景 openingId',
              code: 'SIMULATE_BASE_SAVE_SCENARIO_MISMATCH',
            },
            400,
          );
        }
      }
      baseSaveStore = store;
      baseSaveMeta = saveMeta;
      scenarioId = saveMeta.scenarioId;
    }

    if (!scenarioId && requestedOpeningId && !hasBaseSave) {
      const targetOp = openings.find((o) => o.id === requestedOpeningId);
      if (targetOp) scenarioId = targetOp.scenarioId;
    }
    if (!scenarioId) {
      scenarioId = scenarios[0]?.id || '';
    }
    const chosenScenario = scenarios.find((sc) => sc.id === scenarioId);
    if (!chosenScenario) {
      return c.json({ error: `开局场景不存在：${scenarioId}` }, 400);
    }
    let chosenOpening: WorldPackOpening | undefined;
    let resolvedOpeningId = '';
    if (requestedOpeningId) {
      chosenOpening = openings.find((o) => o.id === requestedOpeningId);
      if (!chosenOpening) {
        return c.json({ error: `开场白不存在：${requestedOpeningId}` }, 400);
      }
      if (chosenOpening.scenarioId !== chosenScenario.id) {
        return c.json({ error: 'openingId 不属于所选 scenarioId' }, 400);
      }
      resolvedOpeningId = chosenOpening.id;
    } else if (baseSaveMeta) {
      chosenOpening =
        openings.find((o) => o.id === baseSaveMeta.openingId && o.scenarioId === chosenScenario.id) ||
        openings.find((o) => o.scenarioId === chosenScenario.id);
      if (!chosenOpening) {
        return c.json({ error: `所选场景「${chosenScenario.title}」没有任何开场白` }, 400);
      }
      resolvedOpeningId = baseSaveMeta.openingId;
    } else {
      chosenOpening = openings.find((o) => o.scenarioId === chosenScenario.id);
      if (!chosenOpening) {
        return c.json({ error: `所选场景「${chosenScenario.title}」没有任何开场白` }, 400);
      }
      resolvedOpeningId = chosenOpening.id;
    }

    const allEntities = rawEntities.filter((e) => {
      const ids = e.scenarioIds;
      return !ids || ids.length === 0 || ids.includes(chosenScenario.id);
    });
    effectiveMeta = filterWorldPackForScenario(
      { meta: effectiveMeta, entities: allEntities },
      chosenScenario.id,
    ).meta;

    let state: LiveWorldState;
    let source: 'save_live' | 'initial_state' = 'initial_state';
    let resolvedBaseSaveId: string | null = null;
    let locationHistory: Array<{ location?: string; region?: string }> = [];
    let initialLocation: string;
    let initialRegion: string;

    if (baseSaveStore && baseSaveMeta) {
      const store = baseSaveStore;
      const saveMeta = baseSaveMeta;
      const projected = projectSaveStateWithIdentity({
        saveStore: store,
        meta: effectiveMeta,
        allEntities,
        targetTurnId: saveMeta.headTurnId,
      });
      state = projected.state;
      effectiveMeta = projected.wpMeta;
      locationHistory = store.getLineageLocationHistory(saveMeta.headTurnId);
      const initSt = store.getInitialState();
      initialLocation = initSt.world.location;
      initialRegion = initSt.world.region || '';
      source = 'save_live';
      resolvedBaseSaveId = saveMeta.id;
    } else {
      state = resolveScenarioOpeningState({
        scenario: chosenScenario,
        opening: chosenOpening,
        meta: effectiveMeta,
        allEntities,
      });
      initialLocation = state.world.location;
      initialRegion = state.world.region || '';
    }

    const overrides = body.overrides || {};
    let currentRegionOverride: string | undefined;

    try {
      if (overrides.phase !== undefined) {
        const p = Number(overrides.phase);
        if (!Number.isInteger(p) || p < 1 || p > 20) {
          return c.json({ error: 'overrides.phase 必须为 1–20 的整数' }, 400);
        }
        state.world = {
          ...state.world,
          phase: p,
          phaseName: effectiveMeta.phaseNames?.[p] || state.world.phaseName,
        };
      }

      if (overrides.elapsedDays !== undefined) {
        const d = Number(overrides.elapsedDays);
        if (!Number.isFinite(d) || d < 0 || d > 365000) {
          return c.json({ error: 'overrides.elapsedDays 必须为 0–365000 之间的有限数值' }, 400);
        }
        const daysPerYear = Math.max(1, effectiveMeta.calendarConfig?.daysPerYear || 365);
        const elapsedYears = Math.floor(d / daysPerYear);
        state.world = { ...state.world, elapsedDays: d, elapsedYears };
        state.protagonist = {
          ...state.protagonist,
          age: (state.protagonist.baseAge ?? 20) + elapsedYears,
        };
      }

      if (overrides.currentRegion !== undefined) {
        if (typeof overrides.currentRegion !== 'string') {
          return c.json({ error: 'overrides.currentRegion 必须为字符串' }, 400);
        }
        currentRegionOverride = overrides.currentRegion;
      }

      if (overrides.metrics !== undefined) {
        if (!isPlainObject(overrides.metrics)) {
          return c.json({ error: 'overrides.metrics 必须为键值数字映射' }, 400);
        }
        const nextMeters = { ...state.protagonist.meters };
        for (const [k, v] of Object.entries(overrides.metrics)) {
          if (typeof v !== 'number' || !Number.isFinite(v)) {
            return c.json({ error: `overrides.metrics.${k} 必须为有限数字` }, 400);
          }
          nextMeters[k] = v;
        }
        state.protagonist = { ...state.protagonist, meters: nextMeters };
      }

      if (overrides.modules !== undefined) {
        if (!isPlainObject(overrides.modules)) {
          return c.json({ error: 'overrides.modules 必须为对象' }, 400);
        }
        const nextMods = { ...(state.modules || {}) };
        for (const [modId, rawMod] of Object.entries(overrides.modules)) {
          if (!isPlainObject(rawMod)) {
            return c.json({ error: `overrides.modules.${modId} 格式非法` }, 400);
          }
          const kind = rawMod.kind;
          if (kind === 'kv_map' && isPlainObject(rawMod.entries)) {
            const entries: Record<string, string> = {};
            for (const [ek, ev] of Object.entries(rawMod.entries)) {
              entries[ek] = String(ev ?? '');
            }
            nextMods[modId] = { kind: 'kv_map', entries };
          } else if (kind === 'metric_map' && isPlainObject(rawMod.values)) {
            const values: Record<string, number> = {};
            for (const [mk, mv] of Object.entries(rawMod.values)) {
              if (typeof mv !== 'number' || !Number.isFinite(mv)) {
                return c.json({ error: `overrides.modules.${modId}.values.${mk} 必须为有限数字` }, 400);
              }
              values[mk] = mv;
            }
            nextMods[modId] = { kind: 'metric_map', values };
          } else if (kind === 'item_list' && Array.isArray(rawMod.items)) {
            const items: Array<{ name: string; detail: string; tag?: string; count?: number }> = [];
            for (const it of rawMod.items) {
              if (!isPlainObject(it) || typeof it.name !== 'string' || !it.name.trim()) {
                return c.json({ error: `overrides.modules.${modId}.items 元素缺少有效 name` }, 400);
              }
              items.push({
                name: it.name.trim(),
                detail: typeof it.detail === 'string' ? it.detail : '',
                ...(typeof it.tag === 'string' && it.tag ? { tag: it.tag } : {}),
                ...(typeof it.count === 'number' && Number.isFinite(it.count) ? { count: Math.round(it.count) } : {}),
              });
            }
            nextMods[modId] = { kind: 'item_list', items };
          } else {
            return c.json(
              { error: `overrides.modules.${modId} 必须符合 kv_map / metric_map / item_list 结构` },
              400,
            );
          }
        }
        state.modules = nextMods;
      }

      if (overrides.worldEntities !== undefined) {
        if (!isPlainObject(overrides.worldEntities)) {
          return c.json({ error: 'overrides.worldEntities 必须为对象' }, 400);
        }
        const validKinds = new Set<WorldEntityKind>(['place', 'faction', 'item', 'rule']);
        const validStatuses = new Set<WorldEntityStatus>([
          'active',
          'destroyed',
          'consumed',
          'lost',
          'sealed',
          'archived',
        ]);
        const nextWe: Record<string, WorldEntityLiveState> = { ...(state.worldEntities || {}) };
        for (const [k, rawEnt] of Object.entries(overrides.worldEntities)) {
          if (rawEnt === null) {
            delete nextWe[k];
            continue;
          }
          if (
            !isPlainObject(rawEnt) ||
            typeof rawEnt.name !== 'string' ||
            !rawEnt.name.trim() ||
            !validKinds.has(rawEnt.kind as WorldEntityKind) ||
            !validStatuses.has((rawEnt.status ?? 'active') as WorldEntityStatus)
          ) {
            return c.json(
              { error: `overrides.worldEntities.${k} 必须包含合法 name / kind / status` },
              400,
            );
          }
          const kind = rawEnt.kind as WorldEntityKind;
          const status = (rawEnt.status ?? 'active') as WorldEntityStatus;
          const key = makeWorldEntityKey(kind, rawEnt.name.trim());
          nextWe[key] = {
            ...(nextWe[key] || {}),
            key,
            name: rawEnt.name.trim(),
            kind,
            status,
            summary: typeof rawEnt.summary === 'string' ? rawEnt.summary : nextWe[key]?.summary || rawEnt.name.trim(),
            ...(typeof rawEnt.region === 'string' && rawEnt.region ? { region: rawEnt.region } : {}),
            ...(typeof rawEnt.owner === 'string' && rawEnt.owner ? { owner: rawEnt.owner } : {}),
            ...(typeof rawEnt.count === 'number' && Number.isFinite(rawEnt.count) ? { count: Math.round(rawEnt.count) } : {}),
            ...(typeof rawEnt.tag === 'string' && rawEnt.tag ? { tag: rawEnt.tag } : {}),
            ...(typeof rawEnt.detail === 'string' && rawEnt.detail ? { detail: rawEnt.detail } : {}),
            ...(isPlainObject(rawEnt.metrics)
              ? {
                  metrics: Object.fromEntries(
                    Object.entries(rawEnt.metrics).filter(([, mv]) => typeof mv === 'number' && Number.isFinite(mv)) as Array<[string, number]>,
                  ),
                }
              : {}),
            createdTurnId: nextWe[key]?.createdTurnId || 'sim',
            updatedTurnId: 'sim',
          };
        }
        state.worldEntities = nextWe;
      }

      if (overrides.characters !== undefined) {
        if (!isPlainObject(overrides.characters)) {
          return c.json({ error: 'overrides.characters 必须为对象' }, 400);
        }
        const nextChars: Record<string, CharacterLiveState> = { ...state.characters };
        for (const [cname, rawCh] of Object.entries(overrides.characters)) {
          if (!isPlainObject(rawCh)) {
            return c.json({ error: `overrides.characters.${cname} 必须为对象` }, 400);
          }
          const prevCh = nextChars[cname];
          const mergedMetrics = isPlainObject(rawCh.metrics)
            ? {
                ...(prevCh?.metrics || {}),
                ...(Object.fromEntries(
                  Object.entries(rawCh.metrics).filter(([, mv]) => typeof mv === 'number' && Number.isFinite(mv)),
                ) as Record<string, number>),
              }
            : prevCh?.metrics;
          nextChars[cname] = {
            status: (rawCh.status as LifeStatus) || prevCh?.status || '活跃',
            role: typeof rawCh.role === 'string' ? rawCh.role : prevCh?.role || '角色',
            attitude: typeof rawCh.attitude === 'string' ? rawCh.attitude : prevCh?.attitude || '',
            delta: typeof rawCh.delta === 'string' ? rawCh.delta : prevCh?.delta || '',
            ...(typeof rawCh.location === 'string'
              ? { location: rawCh.location }
              : prevCh?.location
                ? { location: prevCh.location }
                : {}),
            ...(typeof rawCh.region === 'string'
              ? { region: rawCh.region }
              : prevCh?.region
                ? { region: prevCh.region }
                : {}),
            tier:
              rawCh.tier === 'core' || rawCh.tier === 'vip' || rawCh.tier === 'promoted' || rawCh.tier === 'minor'
                ? rawCh.tier
                : prevCh?.tier || 'vip',
            ...(mergedMetrics ? { metrics: mergedMetrics } : {}),
            cse: prevCh?.cse || { core: '', adaptive: '', situational: '' },
            directedStances: prevCh?.directedStances || {},
            cseHistory: prevCh?.cseHistory || [],
          };
        }
        state.characters = nextChars;
      }

      if (overrides.directiveStates !== undefined) {
        if (!isPlainObject(overrides.directiveStates)) {
          return c.json({ error: 'overrides.directiveStates 必须为对象' }, 400);
        }
        const nextDs: Record<string, DirectiveStateEntry> = { ...(state.directiveStates || {}) };
        for (const [did, rawDs] of Object.entries(overrides.directiveStates)) {
          if (rawDs === null) {
            delete nextDs[did];
            continue;
          }
          if (
            !isPlainObject(rawDs) ||
            (rawDs.status !== 'fired' && rawDs.status !== 'resolved')
          ) {
            return c.json(
              { error: `overrides.directiveStates.${did} 必须为 null 或 status='fired'|'resolved'` },
              400,
            );
          }
          nextDs[did] = {
            status: rawDs.status,
            turnId: typeof rawDs.turnId === 'string' && rawDs.turnId ? rawDs.turnId : 'sim',
            ...(typeof rawDs.note === 'string' && rawDs.note ? { note: rawDs.note } : {}),
          };
        }
        state.directiveStates = nextDs;
      }
    } catch (err) {
      return c.json(
        { error: `状态覆盖参数解析异常：${err instanceof Error ? err.message : String(err)}` },
        400,
      );
    }

    const caps = resolveWorldCapabilities(effectiveMeta);
    const currentRegion = !caps.regions
      ? ''
      : currentRegionOverride !== undefined && currentRegionOverride !== ''
        ? currentRegionOverride === '__ALL__'
          ? ''
          : currentRegionOverride
        : resolveStickyCurrentRegion({
            currentLocation: state.world.location,
            currentWorldRegion: state.world.region,
            worldEntities: state.worldEntities,
            meta: effectiveMeta,
            allEntities,
            locationHistory,
            initialLocation,
            initialRegion,
          }).region;
    if (caps.regions && currentRegionOverride !== undefined && currentRegionOverride !== '' && currentRegionOverride !== '__ALL__') {
      state.world = { ...state.world, region: currentRegion };
    }

    const charCanon = new EntityCanonicalizer({ entities: allEntities, state });
    const weCanon = new WorldEntityCanonicalizer({ entities: allEntities, state });

    const alwaysAndAuto: WorldPackSimulateEntityResult[] = [];
    const semantic: WorldPackSimulateEntityResult[] = [];
    for (const ent of allEntities) {
      const pol: ActivationPolicy = ent.activationPolicy || 'semantic';
      if (pol === 'always') {
        const access = evaluateEntityAccess(ent, state, currentRegion, {
          purpose: 'constant',
          meta: effectiveMeta,
          allEntities,
          charCanonicalizer: charCanon,
          worldEntityCanonicalizer: weCanon,
        });
        alwaysAndAuto.push({
          id: ent.id,
          comment: ent.comment,
          category: ent.category,
          policy: 'always',
          status: !access.allowed
            ? 'blocked_by_gate'
            : hasVolatileCondition(ent.triggers)
              ? 'demoted_always'
              : 'always',
          reason: !access.allowed
            ? access.reason
            : hasVolatileCondition(ent.triggers)
              ? '含易变条件：运行时降落至 L2 热区'
              : undefined,
          region: ent.region,
        });
      } else if (pol === 'auto') {
        const autoEval = evaluateAutoEntityActivation(ent, state, currentRegion, {
          meta: effectiveMeta,
          allEntities,
          charCanonicalizer: charCanon,
          worldEntityCanonicalizer: weCanon,
        });
        alwaysAndAuto.push({
          id: ent.id,
          comment: ent.comment,
          category: ent.category,
          policy: 'auto',
          status: autoEval.active ? 'auto_active' : 'blocked_by_gate',
          reason: autoEval.active ? undefined : autoEval.reason,
          region: ent.region,
        });
      } else {
        const access = evaluateEntityAccess(ent, state, currentRegion, {
          purpose: 'semantic_pool',
          meta: effectiveMeta,
          allEntities,
          charCanonicalizer: charCanon,
          worldEntityCanonicalizer: weCanon,
        });
        semantic.push({
          id: ent.id,
          comment: ent.comment,
          category: ent.category,
          policy: 'semantic',
          status: access.allowed ? 'eligible' : 'blocked_by_gate',
          reason: access.allowed ? undefined : access.reason,
          region: ent.region,
        });
      }
    }

    const activeModsRes = evaluateActiveCustomModules({
      meta: effectiveMeta,
      state,
      currentRegion,
      allEntities,
      charCanonicalizer: charCanon,
      worldEntityCanonicalizer: weCanon,
    });
    const activeModIdSet = new Set(activeModsRes.activeModuleIds);
    const customModules = (effectiveMeta.customModules || []).map((m) => ({
      id: m.id,
      label: m.label,
      schema: m.schema,
      active: activeModIdSet.has(m.id),
      showInPrompt: m.showInPrompt !== false,
    }));

    const directiveEval = caps.directives
      ? evaluateStoryDirectives({
          meta: effectiveMeta,
          state,
          currentRegion,
          allEntities,
          charCanonicalizer: charCanon,
          worldEntityCanonicalizer: weCanon,
        })
      : null;

    const directiveById = new Map((effectiveMeta.storyDirectives || []).map((d) => [d.id, d]));
    const storyDirectives = (directiveEval?.evaluations || []).map((ev) => {
      const def = directiveById.get(ev.id);
      if (def && def.lifecycle !== 'persistent' && def.onFireEffects?.length) {
        const summary = summarizeStateEffects(def.onFireEffects, effectiveMeta);
        if (summary.length > 0) {
          return { ...ev, onFireEffectsSummary: summary };
        }
      }
      return ev;
    });

    const ageReport = computeAgeReport(state, effectiveMeta.calendarConfig);
    const directoryText = interpolateProtagonistPlaceholders(
      buildLiveScopedDirectory({
        state,
        meta: effectiveMeta,
        ageReport,
        allEntities,
        currentRegion,
        charCanonicalizer: charCanon,
        worldEntityCanonicalizer: weCanon,
      }),
      state.protagonist.name.trim() || effectiveMeta.protagonistName,
    );

    const response: WorldPackSimulateResponse = {
      source,
      baseSaveId: resolvedBaseSaveId,
      scenarioId: chosenScenario.id,
      openingId: resolvedOpeningId,
      currentRegion,
      phase: state.world.phase,
      phaseName: effectiveMeta.phaseNames?.[state.world.phase] || state.world.phaseName,
      elapsedDays: state.world.elapsedDays,
      location: state.world.location,
      effectiveState: state,
      entities: { alwaysAndAuto, semantic },
      customModules,
      storyDirectives,
      directoryText,
      chars: directoryText.length,
      estTokens: estimateTokens(directoryText),
    };

    return c.json(response);
  });
}
