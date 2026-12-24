import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type {
  CreateSavePersonaInput,
  SavePersonaSnapshot,
  SavePersonaSource,
  WorldPackOpening,
} from '../../shared/types.js';
import type { SaveUiStatePatch } from '../../shared/ui-state.js';
import { mergeTextRules } from '../../shared/text-rules.js';
import {
  interpolateProtagonistPlaceholders,
  interpolateProtagonistWithAliases,
} from '../../shared/protagonist-placeholders.js';
import { resolveWorldCapabilities } from '../../shared/world-capabilities.js';
import { filterWorldPackForScenario } from '../../shared/opening-state.js';
import { CreateSavePersonaSchema } from '../../shared/worldpack-schemas.js';
import { getGlobalTextRules } from '../config.js';
import { SaveStore } from '../db/save-store.js';
import { SchemaVersionError } from '../db/schema-version.js';
import {
  alignInitialStateProtagonist,
  getSaveRuntimeWorldPackMeta,
  resolveScenarioOpeningState,
  withProtagonistName,
} from '../engine/opening-state.js';
import { SaveLifecycleHttpError } from '../engine/save-lifecycle.js';
import { log } from '../logger.js';
import { PersonaValidationError } from '../personas.js';
import { isPresetUsableByWorldPack } from '../preset/preset-engine.js';
import { readJsonBody, readJsonObject } from './http-utils.js';
import type { SaveCoreRouteDeps } from './route-deps.js';

const SavePatchBodySchema = z
  .object({
    title: z.string().trim().min(1, '存档标题不能为空').max(120),
    presetId: z.string().trim().min(1),
  })
  .partial()
  .strict();

const SavePresetSwitchBodySchema = z
  .object({
    presetId: z.string().trim().min(1),
  })
  .strict();

export function registerSaveRoutes(deps: SaveCoreRouteDeps): void {
  const {
    app,
    savesDir,
    worldPacksDir,
    tmpDir,
    saveStoreCache,
    openSave,
    openWorldPack,
    listAvailableWorldPackIds,
    presetEngine,
    lifecycle,
    projectCanonicalState,
    buildSaveDetailResponse,
    safeSaveKey,
    safeWorldPackKey,
    makeLocalId,
    personaStore,
  } = deps;

  app.get('/api/saves', (c) => {
    const files = fs.existsSync(savesDir)
      ? fs.readdirSync(savesDir).filter((f) => f.endsWith('.sqlite'))
      : [];
    const unreadableSaves: Array<{ id: string; reason: string }> = [];
    const list = files
      .map((f) => {
        const id = f.replace(/\.sqlite$/, '');
        try {
          const store = openSave(id);
          const meta = store.getMeta();
          const wp = openWorldPack(meta.worldPackId);
          const state = projectCanonicalState(store, wp, meta.headTurnId);
          const lineage = store.getLineageTurnIds(meta.headTurnId);
          return {
            ...meta,
            turnCount: Math.max(0, lineage.length - 1),
            eraDate: state.world.eraDate,
            location: state.world.location,
            phaseName: state.world.phaseName,
          };
        } catch (err) {
          const reason = err instanceof Error ? err.message : String(err);
          log.warn('saves.list_unreadable', `无法读取存档 ${id}：${reason}`);
          unreadableSaves.push({ id, reason });
          return null;
        }
      })
      .filter(Boolean)
      .sort((a, b) => (b?.updatedAt || 0) - (a?.updatedAt || 0));
    return c.json({ saves: list, unreadableSaves });
  });

  app.post('/api/saves', async (c) => {
    const rawBody = await readJsonObject(c);
    const isOptString = (v: unknown): v is string | undefined => v === undefined || typeof v === 'string';
    const rawCustomOpening = rawBody.customOpening;
    if (
      !isOptString(rawBody.worldPackId) ||
      !isOptString(rawBody.openingId) ||
      !isOptString(rawBody.scenarioId) ||
      !isOptString(rawBody.presetId) ||
      !isOptString(rawBody.title) ||
      (rawCustomOpening !== undefined &&
        rawCustomOpening !== null &&
        (typeof rawCustomOpening !== 'object' || Array.isArray(rawCustomOpening)))
    ) {
      return c.json({ error: '建档参数格式不正确' }, 400);
    }
    if (rawCustomOpening && typeof rawCustomOpening === 'object') {
      const co = rawCustomOpening as Record<string, unknown>;
      if (
        !isOptString(co.title) ||
        !isOptString(co.content) ||
        !isOptString(co.initialLocation) ||
        !isOptString(co.initialWeather)
      ) {
        return c.json({ error: '建档参数格式不正确' }, 400);
      }
    }
    const body = rawBody as {
      worldPackId?: string;
      openingId?: string;
      scenarioId?: string;
      presetId?: string;
      title?: string;
      persona?: unknown;
      initialBaseAge?: unknown;
      customOpening?: {
        title?: string;
        content?: string;
        initialLocation?: string;
        initialWeather?: string;
      } | null;
    };
    const availableIds = listAvailableWorldPackIds();
    const wpId = body.worldPackId || availableIds[0];
    if (!wpId) return c.json({ error: 'No WorldPack available in data/worldpacks' }, 400);

    const wp = openWorldPack(wpId);
    const wpMeta = wp.getMeta();
    const scenarios = wp.listScenarios();
    const openings = wp.listOpenings();
    const customContent = body.customOpening?.content?.trim();
    if (scenarios.length === 0) return c.json({ error: 'WorldPack has no scenarios' }, 400);
    const requestedScenarioId = body.scenarioId?.trim() || '';
    const chosenOpening: WorldPackOpening = customContent
      ? {
          id: 'custom',
          scenarioId: requestedScenarioId || scenarios[0].id,
          title: body.customOpening?.title?.trim() || '自定义开局',
          description: '玩家自定义开场白',
          content: customContent,
          initialLocation: body.customOpening?.initialLocation?.trim() || undefined,
          initialWeather: body.customOpening?.initialWeather?.trim() || undefined,
        }
      : body.openingId
        ? openings.find((o) => o.id === body.openingId) || openings[0]
        : requestedScenarioId
          ? openings.find((o) => o.scenarioId === requestedScenarioId) || openings[0]
          : openings.find((o) => o.scenarioId === scenarios[0].id) || openings[0];
    if (!chosenOpening) return c.json({ error: 'WorldPack has no openings' }, 400);
    if (body.scenarioId?.trim() && chosenOpening.scenarioId !== body.scenarioId.trim()) {
      return c.json({ error: 'scenarioId 与开场白所属场景不一致' }, 400);
    }
    const chosenScenario = scenarios.find((sc) => sc.id === chosenOpening.scenarioId);
    if (!chosenScenario) return c.json({ error: '开场白所属开局场景不存在' }, 400);

    let personaInput: CreateSavePersonaInput | null = null;
    if (body.persona !== undefined && body.persona !== null) {
      const parsedPersona = CreateSavePersonaSchema.safeParse(body.persona);
      if (!parsedPersona.success) {
        return c.json(
          {
            error: '扮演身份参数不正确',
            issues: parsedPersona.error.issues.map((issue) => ({
              path: issue.path.join('.'),
              message: issue.message,
            })),
          },
          400,
        );
      }
      personaInput = parsedPersona.data;
    }
    let requestedBaseAge: number | undefined;
    if (body.initialBaseAge !== undefined && body.initialBaseAge !== null) {
      if (
        typeof body.initialBaseAge !== 'number' ||
        !Number.isFinite(body.initialBaseAge) ||
        !Number.isInteger(body.initialBaseAge) ||
        body.initialBaseAge < 0 ||
        body.initialBaseAge > 10000
      ) {
        return c.json({ error: '开局年龄必须是 0–10000 之间的整数' }, 400);
      }
      requestedBaseAge = body.initialBaseAge;
    }

    const mode: SavePersonaSource = personaInput?.mode ?? 'worldpack_default';
    if ((wpMeta.protagonistMode ?? 'customizable') === 'fixed' && mode !== 'worldpack_default') {
      return c.json({ error: '本作品为固定主角故事，不能选择或自定义其他扮演身份' }, 400);
    }

    const defaultProfileRaw =
      typeof wpMeta.defaultProtagonistProfile === 'string' ? wpMeta.defaultProtagonistProfile : '';
    let snapshot: SavePersonaSnapshot;
    if (mode === 'worldpack_default') {
      const name = wpMeta.protagonistName;
      snapshot = {
        source: 'worldpack_default',
        name,
        profile: interpolateProtagonistPlaceholders(defaultProfileRaw, name).trim(),
      };
    } else if (mode === 'worldpack_renamed') {
      const name = (personaInput?.name || '').trim();
      const rawProfile = personaInput?.profile !== undefined ? personaInput.profile : defaultProfileRaw;
      const defaultName = wpMeta.protagonistName.trim();
      const profile =
        defaultName.length >= 2 && defaultName !== name
          ? interpolateProtagonistWithAliases(rawProfile, name, [defaultName]).trim()
          : interpolateProtagonistPlaceholders(rawProfile, name).trim();
      snapshot = {
        source: 'worldpack_renamed',
        name,
        profile,
      };
      try {
        const avatarAsset = personaStore.validatePersonaAvatarAsset(personaInput?.avatarAsset ?? null);
        if (avatarAsset) snapshot.avatarAsset = avatarAsset;
      } catch (err) {
        if (err instanceof PersonaValidationError) return c.json({ error: err.message }, 400);
        throw err;
      }
    } else if (mode === 'global_persona') {
      const globalPersona = personaStore.get(personaInput?.personaId || '');
      if (!globalPersona) return c.json({ error: '指定的全局面具不存在' }, 404);
      snapshot = {
        source: 'global_persona',
        name: globalPersona.name,
        profile: interpolateProtagonistPlaceholders(globalPersona.profile || '', globalPersona.name).trim(),
        ...(globalPersona.avatarAsset ? { avatarAsset: globalPersona.avatarAsset } : {}),
        personaId: globalPersona.id,
      };
    } else {
      const name = (personaInput?.name || '').trim();
      snapshot = {
        source: 'custom',
        name,
        profile: interpolateProtagonistPlaceholders(personaInput?.profile || '', name).trim(),
      };
      try {
        const avatarAsset = personaStore.validatePersonaAvatarAsset(personaInput?.avatarAsset ?? null);
        if (avatarAsset) snapshot.avatarAsset = avatarAsset;
      } catch (err) {
        if (err instanceof PersonaValidationError) return c.json({ error: err.message }, 400);
        throw err;
      }
    }

    const wpCapabilities = resolveWorldCapabilities(wpMeta);
    const adoptBaseAge =
      Boolean(wpCapabilities.calendarAging) && mode !== 'worldpack_default' && requestedBaseAge !== undefined;
    if (adoptBaseAge && requestedBaseAge !== undefined) {
      snapshot.initialBaseAge = requestedBaseAge;
    }

    const wpEntities = wp.listEntitiesForScenario(chosenScenario.id);
    const workInitialState = chosenScenario.initialState;
    const resolvedState = resolveScenarioOpeningState({
      scenario: chosenScenario,
      meta: wpMeta,
      opening: chosenOpening,
      allEntities: wpEntities,
    });
    const initialState = alignInitialStateProtagonist(resolvedState, snapshot.name, [
      wpMeta.protagonistName,
      workInitialState.protagonist.name,
      resolvedState.protagonist.name,
    ]);
    if (adoptBaseAge && requestedBaseAge !== undefined) {
      initialState.protagonist.baseAge = requestedBaseAge;
      initialState.protagonist.age = requestedBaseAge;
    }

    const explicitPresetId = body.presetId?.trim();
    let explicitPreset: ReturnType<typeof presetEngine.get> = null;
    if (explicitPresetId) {
      explicitPreset = presetEngine.get(explicitPresetId);
      if (!explicitPreset) {
        return c.json({ error: 'Preset not found' }, 404);
      }
      if (!isPresetUsableByWorldPack(explicitPreset, wpId)) {
        return c.json({ error: '不可为当前作品绑定其他作品的专属预设' }, 400);
      }
    }
    const presetId =
      explicitPreset?.id ||
      presetEngine.findExclusiveForWorldPack(wpId)?.id ||
      presetEngine.resolveDefaultGeneralPreset()?.id ||
      'default';
    const saveId = `save_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
    const fp = path.join(savesDir, `${saveId}.sqlite`);
    const store = new SaveStore(fp);
    saveStoreCache.set(saveId, store);

    const cleanTitlePrefix = wpMeta.title.split(/[（(]/)[0].trim().slice(0, 14) || wpMeta.title.slice(0, 14);
    const cleanOpeningPrefix = chosenOpening.title.split(/[（(]/)[0].trim().slice(0, 12) || chosenOpening.title.slice(0, 12);
    const { meta, rootTurn } = store.initNewSave({
      id: saveId,
      title: body.title?.trim() || `${cleanTitlePrefix} · ${cleanOpeningPrefix}`,
      worldPackId: wpId,
      presetId,
      openingId: chosenOpening.id,
      scenarioId: chosenScenario.id,
      openingProse: interpolateProtagonistPlaceholders(chosenOpening.content, snapshot.name),
      initialState,
      persona: snapshot,
    });

    const scopedWpMeta = filterWorldPackForScenario(
      { meta: wpMeta, entities: wpEntities },
      chosenScenario.id,
    ).meta;
    return c.json({
      meta,
      worldPackMeta: withProtagonistName(scopedWpMeta, snapshot.name),
      turns: [rootTurn],
      state: store.projectStateAt(rootTurn.id, { meta: withProtagonistName(scopedWpMeta, snapshot.name), allEntities: wpEntities }),
      uiState: store.getSaveUiState(),
    });
  });

  app.get('/api/saves/:id', (c) => {
    const store = openSave(c.req.param('id'));
    const all = c.req.query('all') === '1';
    const rawLimit = c.req.query('limit');
    let limit = 30;
    if (all || rawLimit === '0') {
      limit = 0;
    } else if (rawLimit !== undefined) {
      const parsed = Number(rawLimit);
      if (Number.isFinite(parsed) && parsed > 0) {
        limit = Math.min(5000, Math.floor(parsed));
      }
    }
    const includeTree = c.req.query('includeTree') === '1';
    return c.json(buildSaveDetailResponse(store, { limit, includeTree }));
  });

  app.get('/api/saves/:id/turns', (c) => {
    const store = openSave(c.req.param('id'));
    const meta = store.getMeta();
    const lineageIds = store.getLineageTurnIds(meta.headTurnId);
    const totalTurns = Math.max(0, lineageIds.length - 1);

    const rawLimit = Number(c.req.query('limit') ?? 30);
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(200, Math.floor(rawLimit)) : 30;
    const rawBefore = c.req.query('beforeTurnIndex');
    const rawAfter = c.req.query('afterTurnIndex');
    const rawAround = c.req.query('aroundTurnIndex');

    let sliceStart = 0;
    let sliceEnd = lineageIds.length;

    if (rawAround !== undefined && rawAround !== '' && Number.isFinite(Number(rawAround))) {
      const targetIdx = Math.floor(Number(rawAround));
      const rawRadius = Number(c.req.query('radius') ?? 15);
      const radius = Number.isFinite(rawRadius) && rawRadius >= 0 ? Math.min(100, Math.floor(rawRadius)) : 15;
      let centerPos = lineageIds.findIndex((n) => n.turnIndex === targetIdx);
      if (centerPos < 0) {
        centerPos = lineageIds.reduce(
          (best, n, i) =>
            Math.abs(n.turnIndex - targetIdx) < Math.abs(lineageIds[best].turnIndex - targetIdx) ? i : best,
          0,
        );
      }
      sliceStart = Math.max(0, centerPos - radius);
      sliceEnd = Math.min(lineageIds.length, centerPos + radius + 1);
    } else if (rawBefore !== undefined && rawBefore !== '' && Number.isFinite(Number(rawBefore))) {
      const beforeIdx = Math.floor(Number(rawBefore));
      const endPos = lineageIds.findIndex((n) => n.turnIndex >= beforeIdx);
      sliceEnd = endPos < 0 ? lineageIds.length : endPos;
      sliceStart = Math.max(0, sliceEnd - limit);
    } else if (rawAfter !== undefined && rawAfter !== '' && Number.isFinite(Number(rawAfter))) {
      const afterIdx = Math.floor(Number(rawAfter));
      const startPos = lineageIds.findIndex((n) => n.turnIndex > afterIdx);
      sliceStart = startPos < 0 ? lineageIds.length : startPos;
      sliceEnd = Math.min(lineageIds.length, sliceStart + limit);
    } else {
      sliceEnd = lineageIds.length;
      sliceStart = Math.max(0, sliceEnd - limit);
    }

    const targetSlice = lineageIds.slice(sliceStart, sliceEnd);
    const turns = store.getTurnsByIds(targetSlice.map((n) => n.id));
    const eventsByTurn = store.getTurnEventsBatch(turns.map((t) => t.id));
    const oldestLoadedTurnIndex = turns.length > 0 ? turns[0].turnIndex : 0;
    const newestLoadedTurnIndex = turns.length > 0 ? turns[turns.length - 1].turnIndex : 0;

    return c.json({
      turns,
      eventsByTurn,
      totalTurns,
      hasMoreBefore: sliceStart > 0,
      hasMoreAfter: sliceEnd < lineageIds.length,
      oldestLoadedTurnIndex,
      newestLoadedTurnIndex,
      timelineRevision: meta.timelineRevision,
      contentRevision: meta.contentRevision,
    });
  });

  app.get('/api/saves/:id/tree', (c) => {
    const store = openSave(c.req.param('id'));
    const tree = store.getAllTurnsTree();
    if (c.req.query('toc') === '1') {
      return c.json({ tree, totalNodes: tree.length, tocItems: store.getLineageTocEntries() });
    }
    return c.json({ tree, totalNodes: tree.length });
  });

  app.get('/api/saves/:id/events', (c) => {
    const store = openSave(c.req.param('id'));
    const meta = store.getMeta();
    const rawLimit = Number(c.req.query('limit') ?? 100);
    const rawOffset = Number(c.req.query('offset') ?? 0);
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(500, Math.floor(rawLimit)) : 100;
    const offset = Number.isFinite(rawOffset) && rawOffset >= 0 ? Math.floor(rawOffset) : 0;
    const order = c.req.query('order') === 'asc' ? 'asc' : 'desc';
    return c.json(store.listLineageEvents(meta.headTurnId, { limit, offset, order }));
  });

  app.get('/api/saves/:id/search', (c) => {
    const store = openSave(c.req.param('id'));
    const q = (c.req.query('q') || '').trim();
    if (!q) return c.json({ error: '请输入检索关键词' }, 400);
    const rawMatchIn = c.req.query('matchIn');
    if (rawMatchIn !== undefined && rawMatchIn !== 'all' && rawMatchIn !== 'prose' && rawMatchIn !== 'user') {
      return c.json({ error: 'matchIn 仅支持 all、prose 或 user' }, 400);
    }
    const matchIn: 'all' | 'prose' | 'user' = rawMatchIn === 'prose' || rawMatchIn === 'user' ? rawMatchIn : 'all';
    const rawBookmarkedOnly = c.req.query('bookmarkedOnly');
    const bookmarkedOnly = rawBookmarkedOnly === '1' || rawBookmarkedOnly === 'true';
    const rawLimit = Number(c.req.query('limit') ?? 30);
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(100, Math.floor(rawLimit)) : 30;
    return c.json(store.searchProse({ q, limit, matchIn, bookmarkedOnly }));
  });

  app.get('/api/saves/:id/bookmarks', (c) => {
    const store = openSave(c.req.param('id'));
    return c.json({ bookmarks: store.listBookmarksWithTurn(store.getMeta().headTurnId) });
  });

  app.get('/api/saves/:id/bookmarks/export', (c) => {
    const store = openSave(c.req.param('id'));
    const meta = store.getMeta();
    const wp = openWorldPack(meta.worldPackId);
    const scopedWp = filterWorldPackForScenario(
      { meta: wp.getMeta(), entities: wp.listEntities() },
      meta.scenarioId,
    );
    const wpMeta = getSaveRuntimeWorldPackMeta(store, scopedWp.meta, scopedWp.entities, meta.headTurnId);
    const preset = presetEngine.resolveForSave(meta.presetId, {
      worldPackId: meta.worldPackId,
    })?.preset;
    const mergedRules = mergeTextRules(getGlobalTextRules(), preset?.textRules, wpMeta.textRules);
    const md = store.exportBookmarksMarkdown(wpMeta.title, meta.headTurnId, wpMeta, mergedRules);
    return c.text(md, 200, {
      'content-type': 'text/markdown; charset=utf-8',
      'content-disposition': `attachment; filename="${encodeURIComponent(`${meta.title}-收藏`)}.md"`,
    });
  });

  app.post('/api/saves/:id/bookmarks', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      turnId?: string;
      note?: string;
      tags?: string[];
    };
    const turnId = String(body.turnId || '').trim();
    if (!turnId) return c.json({ error: '缺少 turnId' }, 400);
    return lifecycle.mutateContentInPlace({
      rawSaveId: c.req.param('id'),
      label: '创建收藏',
      drain: { kind: 'none' },
      abortCopilot: false,
      run: (store) => {
        if (!store.getTurn(turnId)) return c.json({ error: 'Turn not found' }, 404);
        if (store.getBookmarkByTurnId(turnId)) return c.json({ error: '该回已收藏' }, 409);
        const bookmark = store.createBookmark(turnId, body.note, body.tags);
        return c.json({ bookmark }, 201);
      },
    });
  });

  app.patch('/api/saves/:id/bookmarks/:bookmarkId', async (c) => {
    const bookmarkId = c.req.param('bookmarkId');
    const body = (await c.req.json().catch(() => ({}))) as { note?: string | null; tags?: string[] };
    return lifecycle.mutateContentInPlace({
      rawSaveId: c.req.param('id'),
      label: '修改收藏',
      drain: { kind: 'none' },
      abortCopilot: false,
      run: (store) => {
        const bookmark = store.updateBookmark(bookmarkId, {
          note: body.note,
          tags: body.tags,
        });
        if (!bookmark) return c.json({ error: 'Bookmark not found' }, 404);
        return c.json({ bookmark });
      },
    });
  });

  app.delete('/api/saves/:id/bookmarks/by-turn/:turnId', (c) => {
    const turnId = c.req.param('turnId');
    return lifecycle.mutateContentInPlace({
      rawSaveId: c.req.param('id'),
      label: '移除收藏',
      drain: { kind: 'none' },
      abortCopilot: false,
      run: (store) => {
        const deleted = store.deleteBookmarkByTurnId(turnId);
        return c.json({ ok: true, deleted });
      },
    });
  });

  app.delete('/api/saves/:id/bookmarks/:bookmarkId', (c) => {
    const bookmarkId = c.req.param('bookmarkId');
    return lifecycle.mutateContentInPlace({
      rawSaveId: c.req.param('id'),
      label: '删除收藏',
      drain: { kind: 'none' },
      abortCopilot: false,
      run: (store) => {
        const deleted = store.deleteBookmark(bookmarkId);
        if (!deleted) return c.json({ error: 'Bookmark not found' }, 404);
        return c.json({ ok: true });
      },
    });
  });

  app.get('/api/saves/:id/ui-state', (c) => {
    const store = openSave(c.req.param('id'));
    return c.json({ uiState: store.getSaveUiState() });
  });

  app.patch('/api/saves/:id/ui-state', async (c) => {
    const store = openSave(c.req.param('id'));
    const patch = (await c.req.json().catch(() => ({}))) as SaveUiStatePatch;
    const uiState = store.patchSaveUiState(patch);
    return c.json({ uiState });
  });

  app.patch('/api/saves/:id', async (c) => {
    const parsedBody = SavePatchBodySchema.safeParse(await readJsonBody(c));
    if (!parsedBody.success) {
      return c.json(
        {
          error: parsedBody.error.issues[0]?.message || '存档参数不正确',
          issues: parsedBody.error.issues.map((issue) => ({
            path: issue.path.join('.'),
            message: issue.message,
          })),
        },
        400,
      );
    }
    const body = parsedBody.data;
    const targetPreset =
      body.presetId === undefined ? null : presetEngine.get(body.presetId) ?? null;
    if (body.presetId !== undefined && !targetPreset) {
      return c.json({ error: 'Preset not found' }, 404);
    }
    return lifecycle.mutateContentInPlace({
      rawSaveId: c.req.param('id'),
      label: '修改存档信息',
      drain: { kind: 'none' },
      abortCopilot: false,
      validate: (_store, meta) => {
        if (targetPreset && !isPresetUsableByWorldPack(targetPreset, meta.worldPackId)) {
          throw new SaveLifecycleHttpError('不可为当前存档应用其他作品的专属预设', 400);
        }
      },
      run: (store) => {
        if (body.title !== undefined) {
          store.renameSave(body.title);
        }
        if (targetPreset) {
          store.updatePresetId(targetPreset.id);
        }
        return c.json({ meta: store.getMeta() });
      },
    });
  });

  app.patch('/api/saves/:id/opening', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      openingId?: string;
      updateTitle?: boolean;
      expectedRevision?: number;
    };
    const openingId = String(body.openingId || '').trim();
    if (!openingId) return c.json({ error: '请指定开场白 openingId' }, 400);
    const expectedRevision =
      typeof body.expectedRevision === 'number' && Number.isFinite(body.expectedRevision)
        ? Math.floor(body.expectedRevision)
        : undefined;

    const { store } = await lifecycle.switchOpening({
      rawSaveId: c.req.param('id'),
      expectedRevision,
      prepare: (store, meta) => {
        const wp = openWorldPack(meta.worldPackId);
        const wpMeta = wp.getMeta();
        const chosenOpening = wp.listOpenings().find((o) => o.id === openingId);
        if (!chosenOpening) {
          throw new SaveLifecycleHttpError('未找到指定开场白', 404);
        }
        const chosenScenario = wp.getScenario(chosenOpening.scenarioId);
        if (!chosenScenario) {
          throw new SaveLifecycleHttpError('开场白所属开局场景不存在', 404);
        }

        // 第 0 回原地切换开场白严格保留已冻结身份快照（姓名 / 人设 / 头像 / 开局年龄）
        const persona = store.getPersonaSnapshot();
        const identityMeta = withProtagonistName(wpMeta, persona.name);
        const workInitialState = chosenScenario.initialState;
        const alignedInitialState = alignInitialStateProtagonist(
          workInitialState,
          persona.name,
          [wpMeta.protagonistName, workInitialState.protagonist.name],
        );
        const initialState = resolveScenarioOpeningState({
          scenario: { ...chosenScenario, initialState: alignedInitialState },
          meta: identityMeta,
          opening: chosenOpening,
          allEntities: wp.listEntitiesForScenario(chosenScenario.id),
        });
        if (persona.initialBaseAge !== undefined) {
          initialState.protagonist.baseAge = persona.initialBaseAge;
          initialState.protagonist.age = persona.initialBaseAge;
        }

        const cleanTitlePrefix = wpMeta.title.split(/[（(]/)[0].trim().slice(0, 14) || wpMeta.title.slice(0, 14);
        const cleanOpeningPrefix =
          chosenOpening.title.split(/[（(]/)[0].trim().slice(0, 12) || chosenOpening.title.slice(0, 12);
        const shouldUpdateTitle =
          body.updateTitle !== false && meta.title.startsWith(`${cleanTitlePrefix} · `);

        return {
          openingId: chosenOpening.id,
          scenarioId: chosenScenario.id,
          openingProse: interpolateProtagonistPlaceholders(chosenOpening.content, persona.name),
          initialState,
          ...(shouldUpdateTitle ? { title: `${cleanTitlePrefix} · ${cleanOpeningPrefix}` } : {}),
        };
      },
    });
    return c.json(buildSaveDetailResponse(store));
  });

  app.delete('/api/saves/:id', async (c) => {
    const id = c.req.param('id').replace(/[^a-zA-Z0-9_\-]/g, '_');
    const existed = fs.existsSync(path.join(savesDir, `${id}.sqlite`));
    await lifecycle.deleteSaveCompletely(id);
    return c.json({ ok: true, deleted: existed });
  });

  app.post('/api/saves/:id/preset', async (c) => {
    const parsedBody = SavePresetSwitchBodySchema.safeParse(await readJsonBody(c));
    if (!parsedBody.success) {
      return c.json(
        {
          error: parsedBody.error.issues[0]?.message || '预设参数不正确',
          issues: parsedBody.error.issues.map((issue) => ({
            path: issue.path.join('.'),
            message: issue.message,
          })),
        },
        400,
      );
    }
    const targetPreset = presetEngine.get(parsedBody.data.presetId);
    if (!targetPreset) return c.json({ error: 'Preset not found' }, 404);
    return lifecycle.mutateContentInPlace({
      rawSaveId: c.req.param('id'),
      label: '切换叙事预设',
      drain: { kind: 'none' },
      abortCopilot: false,
      validate: (_store, meta) => {
        if (!isPresetUsableByWorldPack(targetPreset, meta.worldPackId)) {
          throw new SaveLifecycleHttpError('不可为当前会话应用其他作品的专属预设', 400);
        }
      },
      run: (store) => {
        store.updatePresetId(targetPreset.id);
        return c.json({ meta: store.getMeta() });
      },
    });
  });

  app.post('/api/saves/:id/fork', async (c) => {
    const rawSaveId = c.req.param('id');
    const body = (await c.req.json().catch(() => ({}))) as { turnId?: string; title?: string };
    const turnId = String(body.turnId || '').trim();
    if (!turnId) return c.json({ error: '请指定分叉目标 turnId' }, 400);

    const forked = await lifecycle.forkSave({
      rawSaveId,
      turnId,
      title: body.title,
    });
    return c.json({
      newSaveId: forked.newSaveId,
      title: forked.title,
      targetTurnId: forked.targetTurnId,
      detail: buildSaveDetailResponse(forked.newStore),
    });
  });

  app.get('/api/saves/:id/export', (c) => {
    const store = openSave(c.req.param('id'));
    const meta = store.getMeta();
    const wp = openWorldPack(meta.worldPackId);
    const scopedWp = filterWorldPackForScenario(
      { meta: wp.getMeta(), entities: wp.listEntities() },
      meta.scenarioId,
    );
    const wpMeta = getSaveRuntimeWorldPackMeta(store, scopedWp.meta, scopedWp.entities, meta.headTurnId);
    const preset = presetEngine.resolveForSave(meta.presetId, {
      worldPackId: meta.worldPackId,
    })?.preset;
    const mergedRules = mergeTextRules(getGlobalTextRules(), preset?.textRules, wpMeta.textRules);
    const md = store.exportLineageMarkdown(
      wpMeta.title,
      meta.headTurnId,
      { meta: wpMeta, allEntities: scopedWp.entities },
      mergedRules,
    );
    return c.text(md, 200, {
      'content-type': 'text/markdown; charset=utf-8',
      'content-disposition': `attachment; filename="${encodeURIComponent(meta.title)}.md"`,
    });
  });

  app.get('/api/saves/:id/backup', async (c) => {
    const id = safeSaveKey(c.req.param('id'));
    const tmp = path.join(tmpDir, `${id}-${Date.now()}.sqlite`);
    const { title, buffer: buf } = await lifecycle.backupSave({ rawSaveId: id, tmpPath: tmp });
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
    return c.body(ab, 200, {
      'content-type': 'application/x-sqlite3',
      'content-disposition': `attachment; filename="${encodeURIComponent(title)}.sqlite"`,
      'content-length': String(buf.byteLength),
      'cache-control': 'no-store',
    });
  });

  app.post('/api/saves/import', async (c) => {
    const form = await c.req.formData().catch(() => null);
    const file = form?.get('file');
    if (!file || typeof file === 'string' || typeof (file as File).arrayBuffer !== 'function') {
      return c.json({ error: '请上传 .sqlite 存档备份文件' }, 400);
    }
    const blob = file as File;
    if (!blob.name.toLowerCase().endsWith('.sqlite')) {
      return c.json({ error: '仅支持导入 .sqlite 存档备份' }, 400);
    }
    if (blob.size > 1024 * 1024 * 1024) return c.json({ error: '文件过大' }, 413);
    const tmp = path.join(tmpDir, `import-save-${Date.now()}-${crypto.randomBytes(3).toString('hex')}.sqlite`);
    fs.writeFileSync(tmp, Buffer.from(await blob.arrayBuffer()));
    let probe: SaveStore | null = null;
    try {
      probe = new SaveStore(tmp);
      const meta = probe.getMeta();
      if (!fs.existsSync(path.join(worldPacksDir, `${safeWorldPackKey(meta.worldPackId)}.worldpack.sqlite`))) {
        return c.json({ error: `该存档依赖的作品「${meta.worldPackId}」不存在，请先导入作品` }, 400);
      }
      const newId = makeLocalId('save');
      const nextMeta = probe.replaceMetaForImport({
        id: newId,
        title: `${meta.title}（导入）`.slice(0, 120),
      });
      probe.checkpointAndPrepareForMove();
      probe = null;
      const final = path.join(savesDir, `${newId}.sqlite`);
      fs.renameSync(tmp, final);
      for (const ext of ['-wal', '-shm']) {
        const fp = `${tmp}${ext}`;
        if (fs.existsSync(fp)) fs.unlinkSync(fp);
      }
      return c.json({ meta: nextMeta }, 201);
    } catch (err) {
      if (err instanceof SchemaVersionError) {
        return c.json({ error: err.message }, 409);
      }
      return c.json({ error: `导入失败：${err instanceof Error ? err.message : String(err)}` }, 400);
    } finally {
      try {
        probe?.close();
      } catch {
        // ignore
      }
      for (const ext of ['', '-wal', '-shm']) {
        const fp = `${tmp}${ext}`;
        if (fs.existsSync(fp)) {
          try {
            fs.unlinkSync(fp);
          } catch {
            // ignore cleanup failure
          }
        }
      }
    }
  });
}
