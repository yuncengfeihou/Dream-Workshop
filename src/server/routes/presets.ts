import crypto from 'node:crypto';
import { z } from 'zod';
import type { PresetModule, PresetSlot } from '../../shared/types.js';
import { hasVolatileCondition, resolveWorldCapabilities } from '../../shared/world-capabilities.js';
import { TextTransformRuleSchema } from '../../shared/worldpack-schemas.js';
import { renderConstantLore } from '../engine/context/entity-renderer.js';
import { buildPass2WriterRulesText } from '../engine/pass2-writer.js';
import { estimateTokens } from '../llm/retrieval.js';
import {
  buildDefaultNativePreset,
  isMainPresetSlot,
  PRESET_SCHEMA_VERSION,
  PresetImportValidationError,
} from '../preset/preset-engine.js';
import type { PresetRouteDeps } from './route-deps.js';

const PresetModuleInputSchema = z.object({
  id: z.string().min(1).optional(),
  name: z.string().trim().min(1, '模块名称不能为空'),
  group: z.string().trim().min(1).optional(),
  kind: z.enum(['toggle', 'radio']).optional(),
  radioGroup: z.string().trim().min(1).optional(),
  enabled: z.boolean().optional(),
  slot: z.enum(['system_top', 'before_history', 'after_history', 'post_action', 'director', 'options', 'critic']).optional(),
  syncToDirector: z.boolean().optional(),
  order: z.number().finite().optional(),
  content: z.string().optional(),
  sourceIdentifier: z.string().optional(),
});

const PresetModulePatchSchema = PresetModuleInputSchema.partial().extend({
  radioGroup: z.string().trim().nullable().optional(),
});
const PresetMetaPatchSchema = z.object({
  name: z.string().trim().min(1).optional(),
  description: z.string().optional(),
  textRules: z.array(TextTransformRuleSchema).optional(),
});
const PresetSpecPatchSchema = z.object({
  targetMinChars: z.number().finite().min(50).max(50000).optional(),
  targetMaxChars: z.number().finite().min(50).max(100000).nullable().optional(),
});
const PresetReorderSchema = z.object({ orderedModuleIds: z.array(z.string().min(1)) });
const PresetCopySchema = z.object({
  sourcePresetId: z.string().trim().min(1),
  moduleIds: z.array(z.string().min(1)).min(1),
  targetGroup: z.string().trim().min(1).optional(),
  targetSlot: z.enum(['system_top', 'before_history', 'after_history', 'post_action', 'director', 'options', 'critic']).optional(),
});

export function registerPresetRoutes(deps: PresetRouteDeps): void {
  const { app, presetEngine, openWorldPack, safeWorldPackKey, formatZodIssues } = deps;

  app.get('/api/presets', (c) => {
    return c.json({ presets: presetEngine.list() });
  });

  app.post('/api/presets', async (c) => {
    const parsed = z.object({
      name: z.string().trim().min(1).optional(),
      description: z.string().optional(),
      cloneFromId: z.string().trim().min(1).optional(),
    }).safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: '预设格式不正确', issues: formatZodIssues(parsed.error) }, 400);
    const body = parsed.data;
    const base =
      (body.cloneFromId ? presetEngine.get(body.cloneFromId) : null) || buildDefaultNativePreset();
    const cloned = structuredClone(base);
    cloned.id = `preset_${crypto.randomBytes(4).toString('hex')}`;
    cloned.name = body.name?.trim() || `${base.name}（副本）`;
    cloned.description = body.description !== undefined ? body.description : base.description;
    cloned.sourceFormat = 'dreamforge';
    cloned.schemaVersion = PRESET_SCHEMA_VERSION;
    const saved = presetEngine.save(cloned);
    return c.json({ preset: saved }, 201);
  });

  app.post('/api/presets/import', async (c) => {
    let body: { name?: string; rawJson?: unknown };
    try {
      body = (await c.req.json()) as { name?: string; rawJson?: unknown };
    } catch {
      return c.json({ error: '请求体 JSON 格式不合法' }, 400);
    }
    try {
      const raw = body && typeof body === 'object' && 'rawJson' in body ? body.rawJson : body;
      const saved = presetEngine.importNativePreset(raw, { name: body?.name });
      return c.json({ preset: saved }, 201);
    } catch (err) {
      if (err instanceof PresetImportValidationError) {
        return c.json({ error: err.message }, 400);
      }
      throw err;
    }
  });

  app.get('/api/presets/:id', (c) => {
    const doc = presetEngine.get(c.req.param('id'));
    if (!doc) return c.json({ error: 'Preset not found' }, 404);
    return c.json({ preset: doc });
  });

  app.post('/api/presets/:id/sync-builtin-modules', (c) => {
    try {
      return c.json(presetEngine.syncBuiltinModules(c.req.param('id')));
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('Preset not found:')) {
        return c.json({ error: 'Preset not found' }, 404);
      }
      throw err;
    }
  });

  app.get('/api/presets/:id/export', (c) => {
    const doc = presetEngine.get(c.req.param('id'));
    if (!doc) return c.json({ error: 'Preset not found' }, 404);
    const safeFileName = doc.id.replace(/[^a-zA-Z0-9_\-]/g, '_') || 'preset';
    c.header('Content-Disposition', `attachment; filename="${safeFileName}.preset.json"`);
    return c.json(doc);
  });

  app.patch('/api/presets/:id', async (c) => {
    const parsed = PresetMetaPatchSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: '预设格式不正确', issues: formatZodIssues(parsed.error) }, 400);
    const updated = presetEngine.patchMeta(c.req.param('id'), parsed.data);
    return c.json({ preset: updated });
  });

  app.delete('/api/presets/:id', (c) => {
    const list = presetEngine.list();
    if (list.length <= 1) return c.json({ error: '至少保留一套预设，不可删除最后一套' }, 400);
    const ok = presetEngine.delete(c.req.param('id'));
    if (!ok) return c.json({ error: 'Preset not found' }, 404);
    return c.json({ ok: true });
  });

  app.get('/api/presets/:id/preview', (c) => {
    const doc = presetEngine.get(c.req.param('id'));
    if (!doc) return c.json({ error: 'Preset not found' }, 404);
    const worldPackId = c.req.query('worldPackId')?.trim();
    let worldContextPreview: {
      worldPackId: string;
      worldPackTitle: string;
      protagonistName: string;
      writerRulesText: string;
      writerRulesEstTokens: number;
      constantLoreText: string;
      constantLoreCount: number;
      constantLoreEstTokens: number;
      antiComplianceDefault: string;
      storyPhasesEnabled: boolean;
      constantEntities: Array<{
        id: string;
        comment: string;
        category: string;
        priority: number;
        estTokens: number;
        preview: string;
      }>;
      safetyNailsDefault: string[];
    } | undefined;
    let protagonist = c.req.query('protagonist') || '主角';
    if (worldPackId) {
      try {
        const wp = openWorldPack(safeWorldPackKey(worldPackId));
        const meta = wp.getMeta();
        const entities = wp.listEntities();
        const constantList = entities
          .filter((e) => (e.constant || e.activationPolicy === 'always') && !hasVolatileCondition(e.triggers))
          .sort((a, b) => b.priority - a.priority || a.id.localeCompare(b.id));
        protagonist = c.req.query('protagonist') || meta.protagonistName || '主角';
        const writerRulesText = buildPass2WriterRulesText(meta);
        const constantLoreText = renderConstantLore(constantList);
        worldContextPreview = {
          worldPackId: meta.id,
          worldPackTitle: meta.title,
          protagonistName: meta.protagonistName,
          writerRulesText,
          writerRulesEstTokens: estimateTokens(writerRulesText),
          constantLoreText,
          constantLoreCount: constantList.length,
          constantLoreEstTokens: estimateTokens(constantLoreText),
          antiComplianceDefault: meta.narrativeGuidance?.antiComplianceDefault?.trim() || '',
          storyPhasesEnabled: resolveWorldCapabilities(meta).storyPhases,
          constantEntities: constantList.map((e) => ({
            id: e.id,
            comment: e.comment,
            category: e.category,
            priority: e.priority,
            estTokens: estimateTokens(`### ${e.comment}\n${e.content}`),
            preview: e.content.slice(0, 140),
          })),
          safetyNailsDefault: meta.narrativeGuidance?.safetyNailsDefault || [],
        };
      } catch {
        // optional preview enhancement; ignore missing worldpack
      }
    }
    const compiled = presetEngine.compileAllAgentsPreview(doc, { protagonist });
    const enrich = (item: (typeof compiled)['writer']) => ({
      ...item,
      systemTopEstTokens: estimateTokens(item.systemTopText),
      beforeHistoryEstTokens: estimateTokens(item.beforeHistoryText),
      afterHistoryEstTokens: estimateTokens(item.afterHistoryText),
      postActionEstTokens: estimateTokens(item.postActionText),
    });
    return c.json({
      presetId: doc.id,
      vars: { protagonist },
      lengthVars: compiled.writer.lengthVars,
      ...(worldContextPreview ? { worldContextPreview } : {}),
      slots: {
        system_top: compiled.writer.slotTexts.system_top,
        before_history: compiled.writer.slotTexts.before_history,
        after_history: compiled.writer.slotTexts.after_history,
        post_action: compiled.writer.slotTexts.post_action,
        director: compiled.director.slotTexts.director,
        options: compiled.options.slotTexts.options,
        critic: compiled.critic.slotTexts.critic,
      },
      agents: {
        writer: enrich(compiled.writer),
        director: enrich(compiled.director),
        options: enrich(compiled.options),
        critic: enrich(compiled.critic),
      },
    });
  });

  app.post('/api/presets/:id/modules', async (c) => {
    const parsed = PresetModuleInputSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: '预设模块格式不正确', issues: formatZodIssues(parsed.error) }, 400);
    const body = parsed.data;
    const slot: PresetSlot = body.slot || 'before_history';
    const kind = body.kind === 'radio' ? 'radio' : 'toggle';
    const mod: PresetModule = {
      id: body.id?.trim() || `mod_${crypto.randomBytes(4).toString('hex')}`,
      name: body.name.trim(),
      group: body.group?.trim() || '自定义模块',
      kind,
      ...(kind === 'radio' && body.radioGroup?.trim() ? { radioGroup: body.radioGroup.trim() } : {}),
      enabled: body.enabled ?? true,
      slot,
      ...(body.syncToDirector && isMainPresetSlot(slot) ? { syncToDirector: true } : {}),
      order: Number.isFinite(Number(body.order)) ? Number(body.order) : 900,
      content: body.content || '',
    };
    const updated = presetEngine.addModule(c.req.param('id'), mod);
    return c.json({ preset: updated }, 201);
  });

  app.post('/api/presets/:id/modules/reorder', async (c) => {
    const parsed = PresetReorderSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'orderedModuleIds 必须是非空字符串数组', issues: formatZodIssues(parsed.error) }, 400);
    const updated = presetEngine.reorderModules(c.req.param('id'), parsed.data.orderedModuleIds);
    return c.json({ preset: updated });
  });

  app.post('/api/presets/:id/modules/copy-from', async (c) => {
    const parsed = PresetCopySchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: '复制模块参数不正确', issues: formatZodIssues(parsed.error) }, 400);
    const body = parsed.data;
    try {
      const result = presetEngine.copyModulesFrom(c.req.param('id'), body.sourcePresetId.trim(), body.moduleIds, {
        targetGroup: body.targetGroup?.trim() || undefined,
        targetSlot: body.targetSlot,
      });
      return c.json(result);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.patch('/api/presets/:id/modules/:moduleId', async (c) => {
    const parsed = PresetModulePatchSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: '预设模块格式不正确', issues: formatZodIssues(parsed.error) }, 400);
    const { radioGroup, ...rest } = parsed.data;
    const patchPayload = {
      ...rest,
      ...(radioGroup !== undefined ? { radioGroup: radioGroup ?? '' } : {}),
    };
    const updated = presetEngine.patchModule(c.req.param('id'), c.req.param('moduleId'), patchPayload);
    return c.json({ preset: updated });
  });

  app.delete('/api/presets/:id/modules/:moduleId', (c) => {
    const updated = presetEngine.deleteModule(c.req.param('id'), c.req.param('moduleId'));
    return c.json({ preset: updated });
  });

  app.patch('/api/presets/:id/spec', async (c) => {
    const parsed = PresetSpecPatchSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: '篇幅规格格式不正确', issues: formatZodIssues(parsed.error) }, 400);
    const updated = presetEngine.patchSpec(c.req.param('id'), parsed.data);
    return c.json({ preset: updated });
  });
}
