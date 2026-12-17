import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { PresetDocument, WorldPackEntity, WorldPackMeta, WorldPackOpening } from '../../shared/types.js';
import { ASSET_EXT_MIME, ASSET_FILE_RE } from '../../shared/ui-state.js';
import { lintWorldPack } from '../../shared/worldpack-linter.js';
import { WorldPackJsonImportSchema } from '../../shared/worldpack-schemas.js';
import {
  buildWorldPackBundleFromTemplate,
  isWorldPackTemplateId,
  WORLDPACK_TEMPLATES,
  type WorldPackTemplateId,
} from '../../shared/worldpack-templates.js';
import { SchemaVersionError, WORLDPACK_SCHEMA_VERSION } from '../db/schema-version.js';
import { WorldPackStore } from '../db/worldpack.js';
import { alignInitialStateWithMeta } from '../engine/opening-state.js';
import { normalizeOpeningInitialStateOverrides } from '../../shared/opening-state.js';
import { isPresetUsableByWorldPack } from '../preset/preset-engine.js';
import { dropUiStateForWorldPack } from '../ui-state.js';
import type { WorldPackCrudRouteDeps } from './route-deps.js';

function sanitizeWorkTags(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const clean = item.trim().slice(0, 20);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= 20) break;
  }
  return out;
}

function sanitizeJsonAssetRefInScope(
  raw: unknown,
  expectedScope: string,
  resolveAssetPath: WorldPackCrudRouteDeps['resolveAssetPath'],
  assetExt: WorldPackCrudRouteDeps['assetExt'],
): string | undefined {
  if (!expectedScope || typeof raw !== 'string') return undefined;
  const value = raw.trim();
  if (!value || value.includes('\\')) return undefined;
  const parts = value.split('/');
  if (parts.length !== 2) return undefined;
  const [scope, file] = parts;
  if (scope !== expectedScope || !ASSET_FILE_RE.test(file) || !ASSET_EXT_MIME[assetExt(file)]) {
    return undefined;
  }
  const fp = resolveAssetPath(scope, file);
  if (!fp || !fs.existsSync(fp)) return undefined;
  return `${scope}/${file}`;
}

function cloneJsonAssetRefToScope(
  raw: string,
  targetScope: string,
  resolveAssetPath: WorldPackCrudRouteDeps['resolveAssetPath'],
): string | undefined {
  const parts = raw.split('/');
  if (parts.length !== 2) return undefined;
  const [oldScope, file] = parts;
  const srcFp = resolveAssetPath(oldScope, file);
  if (!srcFp || !fs.existsSync(srcFp)) return undefined;
  if (oldScope === targetScope) return raw;
  const dstFp = resolveAssetPath(targetScope, file);
  if (!dstFp) return undefined;
  fs.mkdirSync(path.dirname(dstFp), { recursive: true });
  fs.copyFileSync(srcFp, dstFp);
  return `${targetScope}/${file}`;
}

export function registerWorldPackRoutes(deps: WorldPackCrudRouteDeps): void {
  const {
    app,
    savesDir,
    worldPacksDir,
    assetsDir,
    tmpDir,
    openSave,
    openWorldPack,
    openOptionalReferenceCanon,
    closeWorldPackCaches,
    listAvailableWorldPackIds,
    lifecycle,
    presetEngine,
    safeWorldPackKey,
    makeLocalId,
    sanitizeAssetScope,
    resolveAssetPath,
    assetExt,
    vacuumInto,
    unlinkWithRetry,
    formatZodIssues,
  } = deps;

  app.get('/api/worldpacks/templates', (c) => {
    return c.json({ templates: WORLDPACK_TEMPLATES });
  });

  app.post('/api/worldpacks', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      templateId?: WorldPackTemplateId;
      title?: string;
      description?: string;
      tags?: string[];
      protagonistName?: string;
    };
    const id = makeLocalId('wp');
    const templateId: WorldPackTemplateId = isWorldPackTemplateId(body.templateId)
      ? body.templateId
      : 'blank';
    const description = String(body.description || '').trim().slice(0, 2000);
    const bundle = buildWorldPackBundleFromTemplate({
      templateId,
      id,
      title: String(body.title || ''),
      description,
      tags: Array.isArray(body.tags) ? sanitizeWorkTags(body.tags) : undefined,
      protagonistName: String(body.protagonistName || ''),
    });
    const fp = path.join(worldPacksDir, `${id}.worldpack.sqlite`);
    const store = new WorldPackStore(fp);
    try {
      store.writeBundle({
        meta: bundle.meta,
        initialState: bundle.initialState,
        openings: bundle.openings,
        entities: bundle.entities,
        relations: bundle.relations,
      });
    } finally {
      store.close();
    }
    return c.json({ id, meta: bundle.meta, templateId }, 201);
  });

  app.delete('/api/worldpacks/:id', async (c) => {
    const id = safeWorldPackKey(c.req.param('id'));
    const deletedSaveIds: string[] = [];
    if (fs.existsSync(savesDir)) {
      for (const f of fs.readdirSync(savesDir).filter((x) => x.endsWith('.sqlite'))) {
        const saveId = f.replace(/\.sqlite$/, '');
        try {
          const meta = openSave(saveId).getMeta();
          if (meta.worldPackId === id || safeWorldPackKey(meta.worldPackId) === id) {
            deletedSaveIds.push(saveId);
          }
        } catch {
          // ignore unreadable save during cascade lookup
        }
      }
    }
    for (const saveId of deletedSaveIds) {
      await lifecycle.deleteSaveCompletely(saveId);
    }
    closeWorldPackCaches(id);
    for (const ext of [
      '.worldpack.sqlite',
      '.worldpack.sqlite-wal',
      '.worldpack.sqlite-shm',
      '.canon.sqlite',
      '.canon.sqlite-wal',
      '.canon.sqlite-shm',
    ]) {
      await unlinkWithRetry(path.join(worldPacksDir, `${id}${ext}`));
    }
    const assetDir = path.join(assetsDir, sanitizeAssetScope(id));
    if (fs.existsSync(assetDir)) {
      try {
        fs.rmSync(assetDir, { recursive: true, force: true });
      } catch {
        // ignore non-fatal asset dir cleanup failure
      }
    }
    dropUiStateForWorldPack(id);
    const ownedPresets = presetEngine.list().filter((p) => p.ownerWorldPackId === id);
    const deletedPresetIds: string[] = [];
    const detachedPresetIds: string[] = [];
    if (ownedPresets.length > 0) {
      const referencedPresetIds = new Set<string>();
      for (const otherWpId of listAvailableWorldPackIds()) {
        if (otherWpId === id) continue;
        try {
          const refId = openWorldPack(otherWpId).getMeta().defaultPresetId;
          if (refId) referencedPresetIds.add(refId);
        } catch {
          // ignore
        }
      }
      if (fs.existsSync(savesDir)) {
        for (const f of fs.readdirSync(savesDir).filter((x) => x.endsWith('.sqlite'))) {
          try {
            const refId = openSave(f.replace(/\.sqlite$/, '')).getMeta().presetId;
            if (refId) referencedPresetIds.add(refId);
          } catch {
            // ignore
          }
        }
      }
      for (const preset of ownedPresets) {
        if (!referencedPresetIds.has(preset.id) && presetEngine.list().length > 1) {
          if (presetEngine.delete(preset.id)) deletedPresetIds.push(preset.id);
        } else {
          presetEngine.clearOwnerWorldPackId(preset.id);
          detachedPresetIds.push(preset.id);
        }
      }
    }
    return c.json({ ok: true, deletedSaveIds, deletedPresetIds, detachedPresetIds });
  });

  app.get('/api/worldpacks/:id/export-json', (c) => {
    const id = safeWorldPackKey(c.req.param('id'));
    const wp = openWorldPack(id);
    const meta = wp.getMeta();
    let bundledPreset: PresetDocument | undefined;
    if (meta.defaultPresetId) {
      const candidate = presetEngine.get(meta.defaultPresetId);
      if (candidate && candidate.ownerWorldPackId === id) {
        bundledPreset = candidate;
      }
    }
    const payload = {
      format: 'dreamforge-worldpack-json',
      version: 5,
      exportedAt: Date.now(),
      meta,
      initialState: wp.getInitialState(),
      openings: wp.listOpenings(),
      entities: wp.listEntities(),
      relations: wp.listRelations(),
      ...(bundledPreset ? { bundledPreset } : {}),
    };
    const safeAscii = id.replace(/[^a-zA-Z0-9_-]/g, '_') || 'worldpack';
    const utf8Name = encodeURIComponent(payload.meta.title || safeAscii);
    return c.body(JSON.stringify(payload, null, 2), 200, {
      'content-type': 'application/json; charset=utf-8',
      'content-disposition': `attachment; filename="${safeAscii}.worldpack.json"; filename*=UTF-8''${utf8Name}.worldpack.json"`,
      'cache-control': 'no-store',
    });
  });

  app.post('/api/worldpacks/import-json', async (c) => {
    const rawBody = await c.req.json().catch(() => null);
    const parsed = WorldPackJsonImportSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json(
        {
          error: 'WorldPack JSON 格式不正确',
          issues: formatZodIssues(parsed.error),
        },
        400,
      );
    }

    const data = parsed.data;
    const requestedId = data.meta.id?.trim() || '';
    const sourceScope = requestedId ? sanitizeAssetScope(requestedId) : '';
    const baseId = safeWorldPackKey(requestedId) || makeLocalId('wp');
    let id = baseId;
    while (fs.existsSync(path.join(worldPacksDir, `${id}.worldpack.sqlite`))) {
      id = `${baseId}_import_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`;
    }

    const uiConfig = data.meta.uiConfig ? structuredClone(data.meta.uiConfig) : undefined;
    if (uiConfig) {
      const cover = sanitizeJsonAssetRefInScope(uiConfig.coverAsset, sourceScope, resolveAssetPath, assetExt);
      if (cover) uiConfig.coverAsset = cover;
      else delete uiConfig.coverAsset;
      const ambient = sanitizeJsonAssetRefInScope(uiConfig.ambientAsset, sourceScope, resolveAssetPath, assetExt);
      if (ambient) uiConfig.ambientAsset = ambient;
      else delete uiConfig.ambientAsset;
      if (uiConfig.regionAssets) {
        const regionAssets: Record<string, string> = {};
        for (const [region, asset] of Object.entries(uiConfig.regionAssets)) {
          const valid = sanitizeJsonAssetRefInScope(asset, sourceScope, resolveAssetPath, assetExt);
          if (valid) regionAssets[region] = valid;
        }
        if (Object.keys(regionAssets).length > 0) uiConfig.regionAssets = regionAssets;
        else delete uiConfig.regionAssets;
      }
    }

    const meta: WorldPackMeta = {
      ...data.meta,
      id,
      schemaVersion: WORLDPACK_SCHEMA_VERSION,
      createdAt: Date.now(),
      ...(uiConfig ? { uiConfig } : {}),
    };
    if (!data.bundledPreset && meta.defaultPresetId) {
      const existingPreset = presetEngine.get(meta.defaultPresetId);
      if (!existingPreset || !isPresetUsableByWorldPack(existingPreset, id)) {
        delete meta.defaultPresetId;
      }
    }
    const initialState = alignInitialStateWithMeta(data.initialState, meta);
    const entities: WorldPackEntity[] = data.entities.map((entity) => ({
      ...entity,
      constant: entity.constant ?? entity.activationPolicy === 'always',
      region: entity.region?.trim() || undefined,
      triggers: entity.triggers ?? undefined,
      physiologyAnchor: entity.physiologyAnchor?.trim() || undefined,
    }));
    const openings: WorldPackOpening[] = data.openings.map((opening) => {
      const { initialStateOverrides: rawOverrides, ...restOpening } = opening;
      const initialStateOverrides = normalizeOpeningInitialStateOverrides(rawOverrides);
      return {
        ...restOpening,
        initialLocation: opening.initialLocation?.trim() || undefined,
        initialWeather: opening.initialWeather?.trim() || undefined,
        ...(initialStateOverrides ? { initialStateOverrides } : {}),
      };
    });
    const report = lintWorldPack({
      meta,
      initialState,
      entities,
      relations: data.relations,
      openings,
    });
    if (!report.ok) {
      return c.json(
        {
          error: `WorldPack 未通过契约体检：${report.errors.map((issue) => issue.message).join('；')}`,
          issues: report.errors.map((issue) => ({ path: issue.targetId, message: issue.message })),
          report,
        },
        400,
      );
    }

    const targetScope = sanitizeAssetScope(id);
    if (meta.uiConfig && sourceScope && targetScope !== sourceScope) {
      if (meta.uiConfig.coverAsset) {
        const cloned = cloneJsonAssetRefToScope(meta.uiConfig.coverAsset, targetScope, resolveAssetPath);
        if (cloned) meta.uiConfig.coverAsset = cloned;
        else delete meta.uiConfig.coverAsset;
      }
      if (meta.uiConfig.ambientAsset) {
        const cloned = cloneJsonAssetRefToScope(meta.uiConfig.ambientAsset, targetScope, resolveAssetPath);
        if (cloned) meta.uiConfig.ambientAsset = cloned;
        else delete meta.uiConfig.ambientAsset;
      }
      if (meta.uiConfig.regionAssets) {
        const clonedRegions: Record<string, string> = {};
        for (const [region, asset] of Object.entries(meta.uiConfig.regionAssets)) {
          const cloned = cloneJsonAssetRefToScope(asset, targetScope, resolveAssetPath);
          if (cloned) clonedRegions[region] = cloned;
        }
        if (Object.keys(clonedRegions).length > 0) meta.uiConfig.regionAssets = clonedRegions;
        else delete meta.uiConfig.regionAssets;
      }
    }

    let createdBundledPresetId: string | null = null;
    if (data.bundledPreset) {
      const createdPreset = presetEngine.importNativePreset(data.bundledPreset, {
        name: data.bundledPreset.name,
        ownerWorldPackId: id,
      });
      createdBundledPresetId = createdPreset.id;
      meta.defaultPresetId = createdPreset.id;
    }

    const temp = path.join(tmpDir, `import-json-${Date.now()}-${crypto.randomBytes(3).toString('hex')}.worldpack.sqlite`);
    try {
      const store = new WorldPackStore(temp);
      try {
        store.writeBundle({
          meta,
          initialState,
          openings,
          entities,
          relations: data.relations,
        });
      } finally {
        store.close();
      }
      const finalPath = path.join(worldPacksDir, `${id}.worldpack.sqlite`);
      try {
        fs.copyFileSync(temp, finalPath, fs.constants.COPYFILE_EXCL);
      } catch (err) {
        if ((err as NodeJS.ErrnoException)?.code === 'EEXIST') {
          if (createdBundledPresetId) presetEngine.delete(createdBundledPresetId);
          return c.json({ error: '目标作品 ID 已存在，请修改 meta.id 后重试' }, 409);
        }
        throw err;
      }
      return c.json(
        {
          id,
          meta,
          ...(createdBundledPresetId ? { bundledPresetId: createdBundledPresetId } : {}),
          stats: {
            entities: entities.length,
            openings: openings.length,
            relations: data.relations.length,
          },
        },
        201,
      );
    } catch (err) {
      if (createdBundledPresetId) presetEngine.delete(createdBundledPresetId);
      return c.json({ error: `导入失败：${err instanceof Error ? err.message : String(err)}` }, 400);
    } finally {
      for (const suffix of ['', '-wal', '-shm']) {
        const fp = `${temp}${suffix}`;
        if (fs.existsSync(fp)) {
          try {
            fs.unlinkSync(fp);
          } catch {
            // ignore temp cleanup failure
          }
        }
      }
    }
  });

  app.get('/api/worldpacks/:id/export', (c) => {
    const id = safeWorldPackKey(c.req.param('id'));
    const src = path.join(worldPacksDir, `${id}.worldpack.sqlite`);
    if (!fs.existsSync(src)) return c.json({ error: 'WorldPack not found' }, 404);
    const meta = openWorldPack(id).getMeta();
    const tmp = path.join(tmpDir, `${id}-${Date.now()}.worldpack.sqlite`);
    try {
      vacuumInto(src, tmp);
      const buf = fs.readFileSync(tmp);
      const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
      const safeAscii = id.replace(/[^a-zA-Z0-9_-]/g, '_') || 'worldpack';
      const utf8Name = encodeURIComponent(meta.title || safeAscii);
      return c.body(ab, 200, {
        'content-type': 'application/x-sqlite3',
        'content-disposition': `attachment; filename="${safeAscii}.worldpack.sqlite"; filename*=UTF-8''${utf8Name}.worldpack.sqlite"`,
        'content-length': String(buf.byteLength),
        'cache-control': 'no-store',
      });
    } finally {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    }
  });

  app.post('/api/worldpacks/import', async (c) => {
    const form = await c.req.formData().catch(() => null);
    const file = form?.get('file');
    if (!file || typeof file === 'string' || typeof (file as File).arrayBuffer !== 'function') {
      return c.json({ error: '请上传原生 .worldpack.sqlite 文件' }, 400);
    }
    const blob = file as File;
    if (!blob.name.toLowerCase().endsWith('.sqlite')) {
      return c.json({ error: '仅支持导入原生 .worldpack.sqlite 文件' }, 400);
    }
    if (blob.size > 512 * 1024 * 1024) return c.json({ error: '文件过大' }, 413);
    const tmp = path.join(tmpDir, `import-wp-${Date.now()}-${crypto.randomBytes(3).toString('hex')}.sqlite`);
    fs.writeFileSync(tmp, Buffer.from(await blob.arrayBuffer()));
    let probe: WorldPackStore | null = null;
    try {
      probe = new WorldPackStore(tmp);
      const meta = probe.getMeta();
      probe.getInitialState();
      probe.close();
      probe = null;
      const base = safeWorldPackKey(meta.id) || makeLocalId('wp');
      let id = base;
      while (fs.existsSync(path.join(worldPacksDir, `${id}.worldpack.sqlite`))) {
        id = `${base}_import_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`;
      }
      const final = path.join(worldPacksDir, `${id}.worldpack.sqlite`);
      vacuumInto(tmp, final);

      const sanitizeOrCloneImportedAsset = (rawAsset: unknown): string | undefined => {
        if (typeof rawAsset !== 'string') return undefined;
        const trimmed = rawAsset.trim();
        if (!trimmed || trimmed.includes('\\')) return undefined;
        const parts = trimmed.split('/');
        if (parts.length !== 2) return undefined;
        const [oldScope, file] = parts;
        if (oldScope !== sanitizeAssetScope(meta.id)) return undefined;
        if (!ASSET_EXT_MIME[assetExt(file)]) return undefined;
        const srcFp = resolveAssetPath(oldScope, file);
        if (!srcFp || !fs.existsSync(srcFp)) return undefined;
        const newScope = sanitizeAssetScope(id);
        if (newScope !== oldScope) {
          const dstFp = resolveAssetPath(newScope, file);
          if (!dstFp) return undefined;
          fs.mkdirSync(path.dirname(dstFp), { recursive: true });
          fs.copyFileSync(srcFp, dstFp);
          return `${newScope}/${file}`;
        }
        return `${oldScope}/${file}`;
      };

      let nextUiConfig = meta.uiConfig ? structuredClone(meta.uiConfig) : undefined;
      if (nextUiConfig) {
        const nextCover = sanitizeOrCloneImportedAsset(nextUiConfig.coverAsset);
        if (nextCover) nextUiConfig.coverAsset = nextCover;
        else delete nextUiConfig.coverAsset;

        const nextAmbient = sanitizeOrCloneImportedAsset(nextUiConfig.ambientAsset);
        if (nextAmbient) nextUiConfig.ambientAsset = nextAmbient;
        else delete nextUiConfig.ambientAsset;

        if (nextUiConfig.regionAssets && typeof nextUiConfig.regionAssets === 'object') {
          const cleanedRegions: Record<string, string> = {};
          for (const [reg, assetPath] of Object.entries(nextUiConfig.regionAssets)) {
            const valid = sanitizeOrCloneImportedAsset(assetPath);
            if (valid) cleanedRegions[reg] = valid;
          }
          if (Object.keys(cleanedRegions).length > 0) {
            nextUiConfig.regionAssets = cleanedRegions;
          } else {
            delete nextUiConfig.regionAssets;
          }
        }
      }

      let finalMeta: WorldPackMeta = {
        ...meta,
        id,
        ...(id !== meta.id ? { title: `${meta.title}（导入）`.slice(0, 120) } : {}),
        ...(nextUiConfig ? { uiConfig: nextUiConfig } : {}),
        createdAt: Date.now(),
      };
      if (finalMeta.defaultPresetId) {
        const boundPreset = presetEngine.get(finalMeta.defaultPresetId);
        if (!boundPreset || !isPresetUsableByWorldPack(boundPreset, id)) {
          delete finalMeta.defaultPresetId;
        }
      }
      const wp = new WorldPackStore(final);
      try {
        wp.replaceMeta(finalMeta);
      } finally {
        wp.close();
      }
      return c.json({ id, meta: finalMeta }, 201);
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

  app.get('/api/worldpacks', (c) => {
    const ids = listAvailableWorldPackIds();
    const items = ids.flatMap((id) => {
      try {
        const wp = openWorldPack(id);
        const meta = wp.getMeta();
        const openings = wp.listOpenings();
        const entities = wp.listEntities();
        const relations = wp.listRelations();
        let createdAt =
          typeof meta.createdAt === 'number' && Number.isFinite(meta.createdAt) && meta.createdAt > 0
            ? meta.createdAt
            : 0;
        if (!createdAt) {
          try {
            const st = fs.statSync(path.join(worldPacksDir, `${id}.worldpack.sqlite`));
            createdAt = Math.round(st.birthtimeMs || st.ctimeMs || st.mtimeMs || 0);
          } catch {
            createdAt = 0;
          }
        }
        return [
          {
            id: meta.id,
            title: meta.title,
            ...(meta.description ? { description: meta.description } : {}),
            author: meta.author,
            tags: Array.isArray(meta.tags) ? meta.tags : [],
            tagsExplicit: Array.isArray(meta.tags),
            createdAt,
            workKind: meta.workKind,
            protagonistName: meta.protagonistName,
            protagonistMode: meta.protagonistMode,
            defaultProtagonistProfile: meta.defaultProtagonistProfile ?? '',
            calendarAgingEnabled: Boolean(meta.capabilities?.calendarAging),
            defaultPresetId: meta.defaultPresetId,
            entityCount: entities.length,
            relationCount: relations.length,
            hasReferenceCanon: openOptionalReferenceCanon(id) !== null,
            uiConfig: meta.uiConfig,
            openings: openings.map((o) => ({
              id: o.id,
              title: o.title,
              description: o.description,
              content: o.content,
              initialLocation: o.initialLocation,
              initialWeather: o.initialWeather,
              ...(o.initialStateOverrides ? { initialStateOverrides: o.initialStateOverrides } : {}),
            })),
          },
        ];
      } catch (err) {
        console.warn(
          `[WorldPack] 跳过无法读取的作品 ${id}: ${err instanceof Error ? err.message : String(err)}`,
        );
        return [];
      }
    });
    return c.json({ worldpacks: items });
  });

  app.get('/api/worldpacks/:id', (c) => {
    const wp = openWorldPack(c.req.param('id'));
    return c.json({
      meta: wp.getMeta(),
      openings: wp.listOpenings(),
      entities: wp.listEntities(),
      relations: wp.listRelations(),
      initialState: wp.getInitialState(),
    });
  });
}
