import crypto from 'node:crypto';
import fs from 'node:fs';
import type {
  ActivationPolicy,
  WorldPackEntity,
  WorldPackMeta,
  WorldPackOpening,
  WorldPackRelation,
  WorldPackScenario,
} from '../../shared/types.js';
import { mergeInitialStatePatch } from '../../shared/worldpack-initial-state.js';
import { lintWorldPack, type WorldPackLintReport } from '../../shared/worldpack-linter.js';
import {
  WorldPackEntityInputSchema,
  WorldPackEntityPatchSchema,
  WorldPackMetaPatchSchema,
  WorldPackOpeningInputSchema,
  WorldPackRelationInputSchema,
  WorldPackScenarioCloneSchema,
  WorldPackScenarioCreateSchema,
  WorldPackScenarioPatchSchema,
  WorldPackScenarioReorderSchema,
} from '../../shared/worldpack-schemas.js';
import { mergeWorldPackMetaPatch } from '../db/worldpack.js';
import { alignInitialStateRename, alignInitialStateWithMeta } from '../engine/opening-state.js';
import type { WorldPackEditorRouteDeps } from './route-deps.js';

export function registerWorldPackEditorRoutes(deps: WorldPackEditorRouteDeps): void {
  const { app, openWorldPack, savesDir, openSave, presetEngine, normalizeWorldPackEntityInput, formatZodIssues } = deps;

  const lintSig = (issue: { code: string; targetId: string; message: string }) =>
    `${issue.code}::${issue.targetId}::${issue.message}`;

  const blockingErrorsOf = (
    baseline: WorldPackLintReport,
    report: WorldPackLintReport,
  ): WorldPackLintReport['errors'] => {
    const baseSigs = new Set(baseline.errors.map(lintSig));
    return report.errors.filter((issue) => !baseSigs.has(lintSig(issue)));
  };

  app.get('/api/worldpacks/:id/meta', (c) => {
    const wp = openWorldPack(c.req.param('id'));
    return c.json({ meta: wp.getMeta() });
  });

  app.patch('/api/worldpacks/:id/meta', async (c) => {
    const wpId = c.req.param('id');
    const wp = openWorldPack(wpId);
    const parsed = WorldPackMetaPatchSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: '作品配置格式不正确', issues: formatZodIssues(parsed.error) }, 400);
    }
    if (Array.isArray(parsed.data.storyDirectives)) {
      for (const directive of parsed.data.storyDirectives) {
        const scenarioIdsError = validateScenarioIds(wp, directive.scenarioIds);
        if (scenarioIdsError) {
          return c.json({ error: `剧情指令「${directive.title}」${scenarioIdsError}` }, 400);
        }
      }
    }
    const meta = wp.updateMeta(parsed.data as unknown as Partial<WorldPackMeta>);
    const exclusive = presetEngine.findExclusiveForWorldPack(wpId);
    if (exclusive && exclusive.name !== meta.title.trim()) {
      presetEngine.syncExclusivePresetName(exclusive.id, meta.title.trim());
    }
    return c.json({ meta });
  });

  // ==================== Scenario 管理路由（/reorder 必须先于 /:scenarioId 注册） ====================

  app.get('/api/worldpacks/:id/scenarios', (c) => {
    const wp = openWorldPack(c.req.param('id'));
    return c.json({ scenarios: wp.listScenarios() });
  });

  app.put('/api/worldpacks/:id/scenarios/reorder', async (c) => {
    const parsed = WorldPackScenarioReorderSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: 'orderedIds 必须是非空的场景 ID 数组', issues: formatZodIssues(parsed.error) }, 400);
    }
    const wp = openWorldPack(c.req.param('id'));
    try {
      const scenarios = wp.reorderScenarios(parsed.data.orderedIds.map((id) => id.trim()));
      return c.json({ scenarios });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.post('/api/worldpacks/:id/scenarios', async (c) => {
    const wp = openWorldPack(c.req.param('id'));
    const parsed = WorldPackScenarioCreateSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: '开局场景格式不正确', issues: formatZodIssues(parsed.error) }, 400);
    }
    const body = parsed.data;
    const scenarioId = body.id?.trim() || `scenario_${crypto.randomBytes(4).toString('hex')}`;
    if (wp.getScenario(scenarioId)) {
      return c.json({ error: `场景 ID 已存在：${scenarioId}` }, 409);
    }
    const openingId = body.firstOpening.id?.trim() || `opening_${crypto.randomBytes(4).toString('hex')}`;
    if (wp.listOpenings().some((o) => o.id === openingId)) {
      return c.json({ error: `开场白 ID 已存在：${openingId}` }, 409);
    }
    const description = body.description?.trim() || undefined;
    const meta = wp.getMeta();
    const scenario: WorldPackScenario = {
      id: scenarioId,
      title: body.title.trim(),
      ...(description ? { description } : {}),
      initialState: alignInitialStateWithMeta(body.initialState, meta),
    };
    const opening: WorldPackOpening = {
      id: openingId,
      scenarioId,
      title: body.firstOpening.title.trim(),
      description: body.firstOpening.description?.trim() || '',
      content: body.firstOpening.content,
      initialLocation: body.firstOpening.initialLocation?.trim() || undefined,
      initialWeather: body.firstOpening.initialWeather?.trim() || undefined,
    };
    const scenarios = wp.listScenarios();
    const openings = wp.listOpenings();
    const entities = wp.listEntities();
    const relations = wp.listRelations();
    const baseline = lintWorldPack({ meta, scenarios, entities, relations, openings });
    const report = lintWorldPack({
      meta,
      scenarios: [...scenarios, scenario],
      entities,
      relations,
      openings: [...openings, opening],
    });
    const blockingErrors = blockingErrorsOf(baseline, report);
    if (blockingErrors.length > 0) {
      return c.json(
        {
          error: `新增场景未通过契约体检：${blockingErrors.map((issue) => issue.message).join('；')}`,
          report,
          blockingErrors,
        },
        400,
      );
    }
    const created = wp.createScenarioWithOpening(scenario, opening);
    return c.json({ scenario: created.scenario, opening: created.opening, report }, 201);
  });

  app.post('/api/worldpacks/:id/scenarios/:scenarioId/clone', async (c) => {
    const wp = openWorldPack(c.req.param('id'));
    const sourceId = c.req.param('scenarioId');
    const source = wp.getScenario(sourceId);
    if (!source) return c.json({ error: 'Scenario not found' }, 404);
    const parsed = WorldPackScenarioCloneSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: '复制场景参数格式不正确', issues: formatZodIssues(parsed.error) }, 400);
    }
    const body = parsed.data;
    const copyOpenings = body.copyOpenings !== false;
    if (!copyOpenings && !body.firstOpening) {
      return c.json({ error: 'copyOpenings=false 时必须提供 firstOpening' }, 400);
    }
    const newId = body.id?.trim() || `scenario_${crypto.randomBytes(4).toString('hex')}`;
    if (wp.getScenario(newId)) {
      return c.json({ error: `场景 ID 已存在：${newId}` }, 409);
    }
    if (!copyOpenings && body.firstOpening?.id?.trim()) {
      const requestedOpeningId = body.firstOpening.id.trim();
      if (wp.listOpenings().some((o) => o.id === requestedOpeningId)) {
        return c.json({ error: `开场白 ID 已存在：${requestedOpeningId}` }, 409);
      }
    }
    const description = body.description?.trim() || undefined;
    const scenario: WorldPackScenario = {
      id: newId,
      title: body.title.trim(),
      ...(description ? { description } : {}),
      initialState: structuredClone(source.initialState),
    };
    const meta = wp.getMeta();
    const scenarios = wp.listScenarios();
    const openings = wp.listOpenings();
    const entities = wp.listEntities();
    const relations = wp.listRelations();
    const sourceOpenings = openings.filter((o) => o.scenarioId === sourceId);
    let candidateNewOpenings: WorldPackOpening[] = [];
    if (copyOpenings) {
      candidateNewOpenings = sourceOpenings.map((o) => ({
        ...structuredClone(o),
        id: `opening_${crypto.randomBytes(4).toString('hex')}`,
        scenarioId: newId,
      }));
    } else if (body.firstOpening) {
      candidateNewOpenings = [
        {
          id: body.firstOpening.id?.trim() || `opening_${crypto.randomBytes(4).toString('hex')}`,
          scenarioId: newId,
          title: body.firstOpening.title.trim(),
          description: body.firstOpening.description?.trim() || '',
          content: body.firstOpening.content,
          initialLocation: body.firstOpening.initialLocation?.trim() || undefined,
          initialWeather: body.firstOpening.initialWeather?.trim() || undefined,
        },
      ];
    }
    const baseline = lintWorldPack({ meta, scenarios, entities, relations, openings });
    const report = lintWorldPack({
      meta,
      scenarios: [...scenarios, scenario],
      entities,
      relations,
      openings: [...openings, ...candidateNewOpenings],
    });
    const blockingErrors = blockingErrorsOf(baseline, report);
    if (blockingErrors.length > 0) {
      return c.json(
        {
          error: `复制场景未通过契约体检：${blockingErrors.map((issue) => issue.message).join('；')}`,
          report,
          blockingErrors,
        },
        400,
      );
    }
    const firstOpening = !copyOpenings && body.firstOpening
      ? {
          ...candidateNewOpenings[0],
        }
      : undefined;
    const cloned = wp.cloneScenario({
      sourceId,
      scenario,
      copyOpenings,
      ...(firstOpening ? { firstOpening } : {}),
    });
    return c.json({ scenario: cloned.scenario, openings: cloned.openings }, 201);
  });

  app.patch('/api/worldpacks/:id/scenarios/:scenarioId', async (c) => {
    const wp = openWorldPack(c.req.param('id'));
    const scenarioId = c.req.param('scenarioId');
    const cur = wp.getScenario(scenarioId);
    if (!cur) return c.json({ error: 'Scenario not found' }, 404);
    const parsed = WorldPackScenarioPatchSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: '场景更新参数格式不正确', issues: formatZodIssues(parsed.error) }, 400);
    }
    const body = parsed.data;
    const curMeta = wp.getMeta();
    const scenarios = wp.listScenarios();
    const entities = wp.listEntities();
    const relations = wp.listRelations();
    const openings = wp.listOpenings();
    const baseline = lintWorldPack({ meta: curMeta, scenarios, entities, relations, openings });

    let rawNextState = structuredClone(cur.initialState);
    if (body.initialState) {
      rawNextState = structuredClone(body.initialState);
    } else if (body.initialStatePatch) {
      rawNextState = mergeInitialStatePatch(cur.initialState, body.initialStatePatch);
    }
    const nextName = rawNextState.protagonist.name.trim();
    const renamed =
      Boolean(nextName) &&
      nextName !== cur.initialState.protagonist.name.trim() &&
      nextName !== curMeta.protagonistName;
    const nextMeta = renamed
      ? mergeWorldPackMetaPatch(curMeta, { protagonistName: nextName })
      : curMeta;
    const alignedState = alignInitialStateRename({
      previousInitialState: cur.initialState,
      previousMeta: curMeta,
      initialState: rawNextState,
      meta: nextMeta,
    });
    const nextTitle = body.title !== undefined ? body.title : cur.title;
    const nextDescription =
      body.description !== undefined
        ? body.description === null
          ? ''
          : body.description.trim()
        : cur.description;
    const nextScenario: WorldPackScenario = {
      id: cur.id,
      title: nextTitle,
      ...(nextDescription ? { description: nextDescription } : {}),
      initialState: alignedState,
    };
    const previewScenarios = scenarios.map((sc) => {
      if (sc.id === cur.id) return nextScenario;
      if (!renamed) return sc;
      return {
        ...sc,
        initialState: alignInitialStateRename({
          previousInitialState: sc.initialState,
          previousMeta: curMeta,
          initialState: sc.initialState,
          meta: nextMeta,
        }),
      };
    });
    const report = lintWorldPack({
      meta: nextMeta,
      scenarios: previewScenarios,
      entities,
      relations,
      openings,
    });
    const blockingErrors = blockingErrorsOf(baseline, report);
    if (blockingErrors.length > 0) {
      return c.json(
        {
          error: `场景更新未通过契约体检：${blockingErrors.map((issue) => issue.message).join('；')}`,
          report,
          blockingErrors,
        },
        400,
      );
    }
    const updated = wp.updateScenarioWithMeta({
      scenario: nextScenario,
      ...(renamed ? { metaPatch: { protagonistName: nextName } } : {}),
    });
    return c.json({ scenario: updated.scenario, meta: updated.meta, report });
  });

  app.delete('/api/worldpacks/:id/scenarios/:scenarioId', (c) => {
    const wpId = c.req.param('id');
    const wp = openWorldPack(wpId);
    const scenarioId = c.req.param('scenarioId');
    const scenario = wp.getScenario(scenarioId);
    if (!scenario) return c.json({ error: 'Scenario not found' }, 404);

    const scenarios = wp.listScenarios();
    if (scenarios.length <= 1) {
      return c.json({ error: '至少保留一个开局场景，不可删除最后一个', code: 'LAST_SCENARIO_PROTECTED' }, 400);
    }

    const meta = wp.getMeta();
    const referencingSaves: Array<{ saveId: string; title: string; forkedFromSaveId?: string | null }> = [];
    if (fs.existsSync(savesDir)) {
      for (const file of fs.readdirSync(savesDir).filter((f) => f.endsWith('.sqlite'))) {
        const saveId = file.replace(/\.sqlite$/, '');
        try {
          const sm = openSave(saveId).getMeta();
          if ((sm.worldPackId === wpId || sm.worldPackId === meta.id) && sm.scenarioId === scenarioId) {
            referencingSaves.push({
              saveId: sm.id,
              title: sm.title,
              ...(sm.forkedFromSaveId ? { forkedFromSaveId: sm.forkedFromSaveId } : {}),
            });
          }
        } catch {
          // ignore unreadable save files
        }
      }
    }
    if (referencingSaves.length > 0) {
      return c.json(
        {
          error: `该场景仍被 ${referencingSaves.length} 个存档（含分叉存档）引用，无法删除`,
          code: 'SCENARIO_IN_USE',
          referencingSaves,
        },
        409,
      );
    }

    const blockingAssets: Array<{
      kind: 'entity' | 'relation' | 'directive';
      id: string;
      label: string;
      scenarioIds: string[];
    }> = [];
    const dedupeScenarioIds = (raw: string[] | undefined): string[] =>
      Array.from(new Set((raw || []).map((id) => id.trim()).filter(Boolean)));
    for (const e of wp.listEntities()) {
      const ids = dedupeScenarioIds(e.scenarioIds);
      if (ids.length === 1 && ids[0] === scenarioId) {
        blockingAssets.push({ kind: 'entity', id: e.id, label: e.comment, scenarioIds: ids });
      }
    }
    for (const r of wp.listRelations()) {
      const ids = dedupeScenarioIds(r.scenarioIds);
      if (ids.length === 1 && ids[0] === scenarioId) {
        blockingAssets.push({ kind: 'relation', id: r.id, label: `${r.fromName} ↔ ${r.toName}`, scenarioIds: ids });
      }
    }
    for (const d of meta.storyDirectives || []) {
      const ids = dedupeScenarioIds(d.scenarioIds);
      if (ids.length === 1 && ids[0] === scenarioId) {
        blockingAssets.push({ kind: 'directive', id: d.id, label: d.title, scenarioIds: ids });
      }
    }
    if (blockingAssets.length > 0) {
      return c.json(
        {
          error: `该场景存在 ${blockingAssets.length} 个独占资产（仅限本场景），请先改为共享或调整适用范围后再删除`,
          code: 'SCENARIO_EXCLUSIVE_ASSETS_EXIST',
          blockingAssets,
        },
        409,
      );
    }

    const result = wp.deleteScenario(scenarioId);
    return c.json({ ok: true, ...result });
  });

  app.get('/api/worldpacks/:id/scenarios/:scenarioId/initial-state', (c) => {
    const wp = openWorldPack(c.req.param('id'));
    const scenarioId = c.req.param('scenarioId');
    const scenario = wp.getScenario(scenarioId);
    if (!scenario) return c.json({ error: 'Scenario not found' }, 404);
    return c.json({ scenarioId: scenario.id, initialState: scenario.initialState });
  });

  // ==================== 实体 / 关系 / 开场白编辑路由 ====================

  const validateScenarioIds = (wp: ReturnType<WorldPackEditorRouteDeps['openWorldPack']>, raw: unknown): string | null => {
    if (raw === undefined || raw === null) return null;
    if (!Array.isArray(raw)) return 'scenarioIds 必须为字符串数组';
    const validIds = new Set(wp.listScenarios().map((sc) => sc.id));
    const bad: string[] = [];
    for (const item of raw) {
      const clean = typeof item === 'string' ? item.trim() : '';
      if (!clean || !validIds.has(clean)) bad.push(String(item));
    }
    return bad.length > 0 ? `scenarioIds 引用了不存在的场景：${bad.join('、')}` : null;
  };

  app.get('/api/worldpacks/:id/entities', (c) => {
    const wp = openWorldPack(c.req.param('id'));
    const category = c.req.query('category') || '';
    const q = (c.req.query('q') || '').trim().toLowerCase();
    const region = c.req.query('region') || '';
    let list = wp.listEntities();
    if (category && category !== 'all') list = list.filter((e) => e.category === category);
    if (region && region !== 'all') list = list.filter((e) => (e.region || '通用') === region);
    if (q) {
      list = list.filter((e) => {
        const hay = [
          e.id,
          e.comment,
          e.card,
          e.shortHook || '',
          e.region || '',
          ...e.mvuNames,
          ...e.aliases,
          ...(e.keywords || []),
          ...e.attachedLocations || [],
        ]
          .join(' ')
          .toLowerCase();
        return hay.includes(q);
      });
    }
    return c.json({ entities: list, total: wp.listEntities().length });
  });

  app.put('/api/worldpacks/:id/entities/reorder', async (c) => {
    const body = (await c.req.json().catch(() => null)) as { orderedIds?: unknown } | null;
    const orderedIds = body?.orderedIds;
    if (
      !Array.isArray(orderedIds) ||
      orderedIds.length === 0 ||
      orderedIds.some((id) => typeof id !== 'string' || !id.trim()) ||
      new Set(orderedIds.map((id) => (id as string).trim())).size !== orderedIds.length
    ) {
      return c.json({ error: 'orderedIds 必须是不重复的非空词条 ID 数组' }, 400);
    }
    const wp = openWorldPack(c.req.param('id'));
    try {
      const entities = wp.reorderEntityPriorities(orderedIds.map((id) => (id as string).trim()));
      return c.json({ entities });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.post('/api/worldpacks/:id/entities', async (c) => {
    const wp = openWorldPack(c.req.param('id'));
    const parsed = WorldPackEntityInputSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: '词条格式不正确', issues: formatZodIssues(parsed.error) }, 400);
    }
    const body = normalizeWorldPackEntityInput({
      ...parsed.data,
      scenarioIds: parsed.data.scenarioIds === null ? [] : parsed.data.scenarioIds,
    });
    const scenarioIdsError = validateScenarioIds(wp, (body as { scenarioIds?: unknown }).scenarioIds);
    if (scenarioIdsError) return c.json({ error: scenarioIdsError }, 400);
    const id = body.id?.trim() || `ent_${crypto.randomBytes(4).toString('hex')}`;
    const activationPolicy: ActivationPolicy = body.activationPolicy || 'semantic';
    const content = body.content || '';
    if (activationPolicy === 'always' && !content.trim()) {
      return c.json({ error: '常驻词条 content 不能为空' }, 400);
    }
    const scenarioIds =
      body.scenarioIds === null
        ? []
        : Array.isArray(body.scenarioIds)
          ? Array.from(new Set(body.scenarioIds.map((id) => id.trim()).filter(Boolean)))
          : undefined;
    const entity: WorldPackEntity = {
      id,
      comment: (body.comment || '').trim(),
      category: body.category || 'character',
      ...(scenarioIds !== undefined ? { scenarioIds } : {}),
      entityScope: body.entityScope || 'single',
      minPhase: Number(body.minPhase || 1),
      maxPhase: body.maxPhase !== null && body.maxPhase !== undefined ? Number(body.maxPhase) : null,
      mvuNames: Array.isArray(body.mvuNames) ? body.mvuNames : [],
      aliases: Array.isArray(body.aliases) ? body.aliases : [],
      keywords: Array.isArray(body.keywords) ? body.keywords : [],
      card: body.card || '',
      content,
      canonArcHints: Array.isArray(body.canonArcHints) ? body.canonArcHints : [],
      activationPolicy,
      ...(body.directoryVisibility ? { directoryVisibility: body.directoryVisibility } : {}),
      shortHook: body.shortHook || '',
      region: body.region || undefined,
      attachedLocations: Array.isArray(body.attachedLocations) ? body.attachedLocations : [],
      triggers: body.triggers ?? undefined,
      priority: Number(body.priority ?? 100),
      physiologyAnchor: body.physiologyAnchor || undefined,
    };
    const saved = wp.upsertEntity(entity);
    return c.json({ entity: saved }, 201);
  });

  app.put('/api/worldpacks/:id/entities/:entityId', async (c) => {
    const wp = openWorldPack(c.req.param('id'));
    const entityId = c.req.param('entityId');
    const existing = wp.getEntity(entityId);
    if (!existing) return c.json({ error: 'Entity not found' }, 404);
    const parsed = WorldPackEntityPatchSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: '词条格式不正确', issues: formatZodIssues(parsed.error) }, 400);
    }
    const body = normalizeWorldPackEntityInput({
      ...parsed.data,
      scenarioIds: parsed.data.scenarioIds === null ? [] : parsed.data.scenarioIds,
    });
    const scenarioIdsError = validateScenarioIds(wp, (body as { scenarioIds?: unknown }).scenarioIds);
    if (scenarioIdsError) return c.json({ error: scenarioIdsError }, 400);
    const activationPolicy: ActivationPolicy = body.activationPolicy || existing.activationPolicy || 'semantic';
    const content = body.content ?? existing.content;
    if (activationPolicy === 'always' && !content.trim()) {
      return c.json({ error: '常驻词条 content 不能为空' }, 400);
    }
    const scenarioIds =
      'scenarioIds' in body
        ? body.scenarioIds === null
          ? []
          : Array.isArray(body.scenarioIds)
            ? Array.from(new Set(body.scenarioIds.map((id) => id.trim()).filter(Boolean)))
            : existing.scenarioIds
        : existing.scenarioIds;
    const merged: WorldPackEntity = {
      ...existing,
      ...body,
      id: entityId,
      comment: body.comment?.trim() || existing.comment,
      content,
      activationPolicy,
      ...(scenarioIds !== undefined ? { scenarioIds } : {}),
      maxPhase:
        'maxPhase' in body
          ? body.maxPhase !== null && body.maxPhase !== undefined
            ? Number(body.maxPhase)
            : null
          : existing.maxPhase,
      region: 'region' in body ? (body.region?.trim() ? body.region.trim() : undefined) : existing.region,
      physiologyAnchor: 'physiologyAnchor' in body
        ? (body.physiologyAnchor?.trim() ? body.physiologyAnchor.trim() : undefined)
        : existing.physiologyAnchor,
      triggers: 'triggers' in body ? (body.triggers ?? undefined) : existing.triggers,
    };
    const saved = wp.upsertEntity(merged);
    return c.json({ entity: saved });
  });

  app.delete('/api/worldpacks/:id/entities/:entityId', (c) => {
    const wp = openWorldPack(c.req.param('id'));
    const ok = wp.deleteEntity(c.req.param('entityId'));
    if (!ok) return c.json({ error: 'Entity not found' }, 404);
    return c.json({ ok: true });
  });

  app.get('/api/worldpacks/:id/relations', (c) => {
    const wp = openWorldPack(c.req.param('id'));
    return c.json({ relations: wp.listRelations() });
  });

  app.post('/api/worldpacks/:id/relations', async (c) => {
    const wp = openWorldPack(c.req.param('id'));
    const parsed = WorldPackRelationInputSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: '关系格式不正确', issues: formatZodIssues(parsed.error) }, 400);
    }
    const body = parsed.data;
    const scenarioIdsError = validateScenarioIds(wp, body.scenarioIds);
    if (scenarioIdsError) return c.json({ error: scenarioIdsError }, 400);
    const scenarioIds =
      body.scenarioIds === null
        ? []
        : Array.isArray(body.scenarioIds)
          ? Array.from(new Set(body.scenarioIds.map((id) => id.trim()).filter(Boolean)))
          : undefined;
    const rel: WorldPackRelation = {
      id: body.id?.trim() || `rel_${crypto.randomBytes(4).toString('hex')}`,
      fromName: body.fromName.trim(),
      toName: body.toName.trim(),
      relationType: body.relationType?.trim() || '关联',
      description: body.description?.trim() || '',
      minPhase: Number(body.minPhase || 1),
      autoPull: Boolean(body.autoPull),
      ...(scenarioIds !== undefined ? { scenarioIds } : {}),
    };
    return c.json({ relation: wp.upsertRelation(rel) }, 201);
  });

  app.put('/api/worldpacks/:id/relations/:relationId', async (c) => {
    const wp = openWorldPack(c.req.param('id'));
    const relationId = c.req.param('relationId');
    const existing = wp.listRelations().find((relation) => relation.id === relationId);
    if (!existing) {
      return c.json({ error: 'Relation not found' }, 404);
    }
    const parsed = WorldPackRelationInputSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: '关系格式不正确', issues: formatZodIssues(parsed.error) }, 400);
    }
    const body = parsed.data;
    const scenarioIdsError = validateScenarioIds(wp, body.scenarioIds);
    if (scenarioIdsError) return c.json({ error: scenarioIdsError }, 400);
    const scenarioIds =
      'scenarioIds' in body
        ? body.scenarioIds === null
          ? []
          : Array.isArray(body.scenarioIds)
            ? Array.from(new Set(body.scenarioIds.map((id) => id.trim()).filter(Boolean)))
            : existing.scenarioIds
        : existing.scenarioIds;
    const rel: WorldPackRelation = {
      id: relationId,
      fromName: body.fromName.trim(),
      toName: body.toName.trim(),
      relationType: body.relationType?.trim() || '关联',
      description: body.description?.trim() || '',
      minPhase: Number(body.minPhase || 1),
      autoPull: Boolean(body.autoPull),
      ...(scenarioIds !== undefined ? { scenarioIds } : {}),
    };
    return c.json({ relation: wp.upsertRelation(rel) });
  });

  app.delete('/api/worldpacks/:id/relations/:relationId', (c) => {
    const wp = openWorldPack(c.req.param('id'));
    const ok = wp.deleteRelation(c.req.param('relationId'));
    if (!ok) return c.json({ error: 'Relation not found' }, 404);
    return c.json({ ok: true });
  });

  app.get('/api/worldpacks/:id/openings', (c) => {
    const wp = openWorldPack(c.req.param('id'));
    return c.json({ openings: wp.listOpenings() });
  });

  app.put('/api/worldpacks/:id/openings/reorder', async (c) => {
    const body = (await c.req.json().catch(() => null)) as { orderedIds?: unknown } | null;
    const orderedIds = body?.orderedIds;
    if (
      !Array.isArray(orderedIds) ||
      orderedIds.some((id) => typeof id !== 'string' || !id.trim()) ||
      new Set(orderedIds).size !== orderedIds.length
    ) {
      return c.json({ error: 'orderedIds 必须是不重复的开场白 ID 数组' }, 400);
    }

    const wp = openWorldPack(c.req.param('id'));
    try {
      const openings = wp.reorderOpenings(orderedIds.map((id) => id.trim()));
      return c.json({ openings });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.post('/api/worldpacks/:id/openings', async (c) => {
    const wp = openWorldPack(c.req.param('id'));
    const parsed = WorldPackOpeningInputSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: '开场白格式不正确', issues: formatZodIssues(parsed.error) }, 400);
    }
    const body = parsed.data;
    if (!wp.getScenario(body.scenarioId.trim())) {
      return c.json({ error: `所属场景不存在：${body.scenarioId}` }, 400);
    }
    const requestedId = body.id?.trim();
    if (requestedId && wp.listOpenings().some((o) => o.id === requestedId)) {
      return c.json({ error: `开场白 ID 已存在：${requestedId}` }, 409);
    }
    const opening: WorldPackOpening = {
      id: requestedId || `opening_${crypto.randomBytes(4).toString('hex')}`,
      scenarioId: body.scenarioId.trim(),
      title: body.title.trim(),
      description: body.description?.trim() || '',
      content: body.content,
      initialLocation: body.initialLocation?.trim() || undefined,
      initialWeather: body.initialWeather?.trim() || undefined,
    };
    return c.json({ opening: wp.upsertOpening(opening) }, 201);
  });

  app.put('/api/worldpacks/:id/openings/:openingId', async (c) => {
    const wp = openWorldPack(c.req.param('id'));
    const openingId = c.req.param('openingId');
    const existing = wp.listOpenings().find((opening) => opening.id === openingId);
    if (!existing) {
      return c.json({ error: 'Opening not found' }, 404);
    }
    const parsed = WorldPackOpeningInputSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: '开场白格式不正确', issues: formatZodIssues(parsed.error) }, 400);
    }
    const body = parsed.data;
    const nextScenarioId = body.scenarioId.trim();
    if (!wp.getScenario(nextScenarioId)) {
      return c.json({ error: `所属场景不存在：${nextScenarioId}` }, 400);
    }
    if (nextScenarioId !== existing.scenarioId) {
      const sourceCount = wp.listOpenings().filter((o) => o.scenarioId === existing.scenarioId).length;
      if (sourceCount <= 1) {
        return c.json(
          {
            error: '不可将某场景最后一条开场白移走（每个场景至少保留 1 条开场白）',
            code: 'LAST_OPENING_IN_SCENARIO_PROTECTED',
          },
          400,
        );
      }
    }
    const opening: WorldPackOpening = {
      id: openingId,
      scenarioId: nextScenarioId,
      title: body.title.trim(),
      description: body.description?.trim() || '',
      content: body.content,
      initialLocation: body.initialLocation?.trim() || undefined,
      initialWeather: body.initialWeather?.trim() || undefined,
    };
    return c.json({ opening: wp.upsertOpening(opening) });
  });

  app.delete('/api/worldpacks/:id/openings/:openingId', (c) => {
    const wp = openWorldPack(c.req.param('id'));
    const openingId = c.req.param('openingId');
    const list = wp.listOpenings();
    const target = list.find((opening) => opening.id === openingId);
    if (!target) {
      return c.json({ error: 'Opening not found' }, 404);
    }
    const sameScenarioCount = list.filter((opening) => opening.scenarioId === target.scenarioId).length;
    if (sameScenarioCount <= 1) {
      return c.json(
        {
          error: '每个场景至少保留一条开场白，不可删除该场景最后一条',
          code: 'LAST_OPENING_IN_SCENARIO_PROTECTED',
        },
        400,
      );
    }
    const ok = wp.deleteOpening(openingId);
    if (!ok) return c.json({ error: 'Opening not found' }, 404);
    return c.json({ ok: true });
  });
}
