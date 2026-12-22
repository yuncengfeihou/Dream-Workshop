import crypto from 'node:crypto';
import type { ActivationPolicy, WorldPackEntity, WorldPackMeta, WorldPackOpening, WorldPackRelation } from '../../shared/types.js';
import { InitialStatePatchSchema, mergeInitialStatePatch } from '../../shared/worldpack-initial-state.js';
import { lintWorldPack } from '../../shared/worldpack-linter.js';
import {
  WorldPackEntityInputSchema,
  WorldPackEntityPatchSchema,
  WorldPackMetaPatchSchema,
  WorldPackOpeningInputSchema,
  WorldPackRelationInputSchema,
} from '../../shared/worldpack-schemas.js';
import { mergeWorldPackMetaPatch } from '../db/worldpack.js';
import { alignInitialStateRename } from '../engine/opening-state.js';
import { normalizeOpeningInitialStateOverrides } from '../../shared/opening-state.js';
import type { WorldPackEditorRouteDeps } from './route-deps.js';

export function registerWorldPackEditorRoutes(deps: WorldPackEditorRouteDeps): void {
  const { app, openWorldPack, presetEngine, normalizeWorldPackEntityInput, formatZodIssues } = deps;

  app.get('/api/worldpacks/:id/meta', (c) => {
    const wp = openWorldPack(c.req.param('id'));
    return c.json({ meta: wp.getMeta() });
  });

  app.put('/api/worldpacks/:id/meta', async (c) => {
    const wpId = c.req.param('id');
    const wp = openWorldPack(wpId);
    const parsed = WorldPackMetaPatchSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: '作品配置格式不正确', issues: formatZodIssues(parsed.error) }, 400);
    }
    const meta = wp.updateMeta(parsed.data as unknown as Partial<WorldPackMeta>);
    const exclusive = presetEngine.findExclusiveForWorldPack(wpId);
    if (exclusive && exclusive.name !== meta.title.trim()) {
      presetEngine.syncExclusivePresetName(exclusive.id, meta.title.trim());
    }
    return c.json({ meta });
  });

  app.patch('/api/worldpacks/:id/meta', async (c) => {
    const wpId = c.req.param('id');
    const wp = openWorldPack(wpId);
    const parsed = WorldPackMetaPatchSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: '作品配置格式不正确', issues: formatZodIssues(parsed.error) }, 400);
    }
    const meta = wp.updateMeta(parsed.data as unknown as Partial<WorldPackMeta>);
    const exclusive = presetEngine.findExclusiveForWorldPack(wpId);
    if (exclusive && exclusive.name !== meta.title.trim()) {
      presetEngine.syncExclusivePresetName(exclusive.id, meta.title.trim());
    }
    return c.json({ meta });
  });

  app.patch('/api/worldpacks/:id/initial-state', async (c) => {
    const rawBody = await c.req.json().catch(() => null);
    const parsed = InitialStatePatchSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json(
        {
          error: '开局初始状态格式不正确',
          issues: parsed.error.issues.map((issue) => ({
            path: issue.path.join('.'),
            message: issue.message,
          })),
        },
        400,
      );
    }

    const wp = openWorldPack(c.req.param('id'));
    const curMeta = wp.getMeta();
    const curInitialState = wp.getInitialState();
    const allEntities = wp.listEntities();
    const allRelations = wp.listRelations();
    const allOpenings = wp.listOpenings();
    const baselineReport = lintWorldPack({
      meta: curMeta,
      initialState: curInitialState,
      entities: allEntities,
      relations: allRelations,
      openings: allOpenings,
    });
    const nextState = mergeInitialStatePatch(curInitialState, parsed.data);
    const nextProtagonistName = nextState.protagonist.name.trim();
    const nextMeta =
      nextProtagonistName !== curInitialState.protagonist.name.trim() && nextProtagonistName !== curMeta.protagonistName
        ? mergeWorldPackMetaPatch(curMeta, { protagonistName: nextProtagonistName })
        : curMeta;
    const alignedState = alignInitialStateRename({
      previousInitialState: curInitialState,
      previousMeta: curMeta,
      initialState: nextState,
      meta: nextMeta,
    });
    const report = lintWorldPack({
      meta: nextMeta,
      initialState: alignedState,
      entities: allEntities,
      relations: allRelations,
      openings: allOpenings,
    });
    const issueSignature = (issue: { code: string; targetId: string; message: string }) =>
      `${issue.code}::${issue.targetId}::${issue.message}`;
    const baselineSignatures = new Set(baselineReport.errors.map(issueSignature));
    const blockingErrors = report.errors.filter((issue) => !baselineSignatures.has(issueSignature(issue)));
    if (blockingErrors.length > 0) {
      return c.json(
        {
          error: `开局初始状态未通过契约体检：${blockingErrors.map((issue) => issue.message).join('；')}`,
          report,
          blockingErrors,
        },
        400,
      );
    }

    const initialState = wp.updateInitialState(alignedState, true);
    return c.json({ initialState, meta: wp.getMeta(), report });
  });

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
    const body = normalizeWorldPackEntityInput(parsed.data);
    const id = body.id?.trim() || `ent_${crypto.randomBytes(4).toString('hex')}`;
    const activationPolicy: ActivationPolicy = body.activationPolicy || (body.constant ? 'always' : 'semantic');
    const content = body.content || '';
    if (activationPolicy === 'always' && !content.trim()) {
      return c.json({ error: '常驻词条 content 不能为空' }, 400);
    }
    const entity: WorldPackEntity = {
      id,
      comment: body.comment.trim(),
      category: body.category || 'character',
      entityScope: body.entityScope || 'single',
      minPhase: Number(body.minPhase || 1),
      maxPhase: body.maxPhase ?? null,
      mvuNames: Array.isArray(body.mvuNames) ? body.mvuNames : [],
      aliases: Array.isArray(body.aliases) ? body.aliases : [],
      keywords: Array.isArray(body.keywords) ? body.keywords : [],
      card: body.card || '',
      content,
      canonArcHints: Array.isArray(body.canonArcHints) ? body.canonArcHints : [],
      constant: activationPolicy === 'always',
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
    const body = normalizeWorldPackEntityInput(parsed.data);
    const activationPolicy: ActivationPolicy = body.activationPolicy || existing.activationPolicy || (existing.constant ? 'always' : 'semantic');
    const content = body.content ?? existing.content;
    if (activationPolicy === 'always' && !content.trim()) {
      return c.json({ error: '常驻词条 content 不能为空' }, 400);
    }
    const merged: WorldPackEntity = {
      ...existing,
      ...body,
      id: entityId,
      comment: body.comment?.trim() || existing.comment,
      content,
      constant: activationPolicy === 'always',
      activationPolicy,
      maxPhase: 'maxPhase' in body ? (body.maxPhase ?? null) : existing.maxPhase,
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
    const rel: WorldPackRelation = {
      id: body.id?.trim() || `rel_${crypto.randomBytes(4).toString('hex')}`,
      fromName: body.fromName.trim(),
      toName: body.toName.trim(),
      relationType: body.relationType?.trim() || '关联',
      description: body.description?.trim() || '',
      minPhase: Number(body.minPhase || 1),
      autoPull: Boolean(body.autoPull),
    };
    return c.json({ relation: wp.upsertRelation(rel) }, 201);
  });

  app.put('/api/worldpacks/:id/relations/:relationId', async (c) => {
    const wp = openWorldPack(c.req.param('id'));
    const relationId = c.req.param('relationId');
    if (!wp.listRelations().some((relation) => relation.id === relationId)) {
      return c.json({ error: 'Relation not found' }, 404);
    }
    const parsed = WorldPackRelationInputSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: '关系格式不正确', issues: formatZodIssues(parsed.error) }, 400);
    }
    const body = parsed.data;
    const rel: WorldPackRelation = {
      id: relationId,
      fromName: body.fromName.trim(),
      toName: body.toName.trim(),
      relationType: body.relationType?.trim() || '关联',
      description: body.description?.trim() || '',
      minPhase: Number(body.minPhase || 1),
      autoPull: Boolean(body.autoPull),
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
    const initialStateOverrides = normalizeOpeningInitialStateOverrides(body.initialStateOverrides);
    const opening: WorldPackOpening = {
      id: body.id?.trim() || `opening_${crypto.randomBytes(4).toString('hex')}`,
      title: body.title.trim(),
      description: body.description?.trim() || '',
      content: body.content,
      initialLocation: body.initialLocation?.trim() || undefined,
      initialWeather: body.initialWeather?.trim() || undefined,
      ...(initialStateOverrides ? { initialStateOverrides } : {}),
    };
    return c.json({ opening: wp.upsertOpening(opening) }, 201);
  });

  app.put('/api/worldpacks/:id/openings/:openingId', async (c) => {
    const wp = openWorldPack(c.req.param('id'));
    const openingId = c.req.param('openingId');
    if (!wp.listOpenings().some((opening) => opening.id === openingId)) {
      return c.json({ error: 'Opening not found' }, 404);
    }
    const parsed = WorldPackOpeningInputSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: '开场白格式不正确', issues: formatZodIssues(parsed.error) }, 400);
    }
    const body = parsed.data;
    const initialStateOverrides = normalizeOpeningInitialStateOverrides(body.initialStateOverrides);
    const opening: WorldPackOpening = {
      id: openingId,
      title: body.title.trim(),
      description: body.description?.trim() || '',
      content: body.content,
      initialLocation: body.initialLocation?.trim() || undefined,
      initialWeather: body.initialWeather?.trim() || undefined,
      ...(initialStateOverrides ? { initialStateOverrides } : {}),
    };
    return c.json({ opening: wp.upsertOpening(opening) });
  });

  app.delete('/api/worldpacks/:id/openings/:openingId', (c) => {
    const wp = openWorldPack(c.req.param('id'));
    const list = wp.listOpenings();
    if (list.length <= 1) {
      return c.json({ error: '至少保留一条开场白，不可删除最后一条' }, 400);
    }
    const ok = wp.deleteOpening(c.req.param('openingId'));
    if (!ok) return c.json({ error: 'Opening not found' }, 404);
    return c.json({ ok: true });
  });
}
