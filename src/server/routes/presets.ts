import crypto from 'node:crypto';
import fs from 'node:fs';
import { z } from 'zod';
import type { PresetModule, PresetSlot } from '../../shared/types.js';
import { hasVolatileCondition, resolveWorldCapabilities } from '../../shared/world-capabilities.js';
import { TextTransformRuleSchema } from '../../shared/worldpack-schemas.js';
import { renderConstantLore } from '../engine/context/entity-renderer.js';
import { interpolateProtagonistPlaceholders, renderProtagonistPersonaSection } from '../../shared/protagonist-placeholders.js';
import {
  describeCadenceDecision,
  resolveEffectiveCadencePrompt,
  shouldInjectCadencePrompt,
} from '../../shared/cadence-prompts.js';
import { buildPass2WriterRulesText } from '../engine/pass2-writer.js';
import { estimateTokens, wrapXmlSection } from '../llm/retrieval.js';
import { updateDefaultGeneralPresetId } from '../config.js';
import {
  buildDefaultNativePreset,
  interpolatePresetText,
  isMainPresetSlot,
  parseImportedNativePreset,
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
  narrativeCadence: z.enum(['auto', 'novel', 'dialogue']).nullable().optional(),
  cadencePrompts: z
    .object({
      novel: z.string().max(4000).nullable().optional(),
      dialogue: z.string().max(4000).nullable().optional(),
    })
    .strict()
    .nullable()
    .optional(),
  injectCadencePrompt: z.boolean().nullable().optional(),
  actionRepeatBlacklist: z.array(z.string()).optional(),
}).strict();
const PresetBatchPatchSchema = PresetMetaPatchSchema.extend({
  spec: PresetSpecPatchSchema.optional(),
  moduleStates: z
    .array(
      z.object({
        id: z.string().min(1),
        enabled: z.boolean().optional(),
        syncToDirector: z.boolean().optional(),
      }).strict(),
    )
    .optional(),
  orderedModuleIds: z.array(z.string().min(1)).optional(),
}).strict();
const PresetReorderSchema = z.object({ orderedModuleIds: z.array(z.string().min(1)).min(1) });
const PresetCopySchema = z.object({
  sourcePresetId: z.string().trim().min(1),
  moduleIds: z.array(z.string().min(1)).min(1),
  targetGroup: z.string().trim().min(1).optional(),
  targetSlot: z.enum(['system_top', 'before_history', 'after_history', 'post_action', 'director', 'options', 'critic']).optional(),
});

export function registerPresetRoutes(deps: PresetRouteDeps): void {
  const {
    app,
    presetEngine,
    savesDir,
    openSave,
    openWorldPack,
    listAvailableWorldPackIds,
    safeWorldPackKey,
    formatZodIssues,
  } = deps;

  const syncAllExclusivePresetNames = () => {
    for (const wpId of listAvailableWorldPackIds()) {
      try {
        const meta = openWorldPack(wpId).getMeta();
        const exclusive = presetEngine.findExclusiveForWorldPack(meta.id);
        if (exclusive && exclusive.name !== meta.title.trim()) {
          presetEngine.syncExclusivePresetName(exclusive.id, meta.title.trim());
        }
      } catch {
        // ignore unreadable worldpack
      }
    }
  };
  // 启动（路由注册）阶段一次性同步专属预设标题；GET /api/presets 保持纯只读
  syncAllExclusivePresetNames();

  const computePresetUsage = (defaultGeneralPresetId: string | null) => {
    const usage: Record<string, { worldPackIds: string[]; worldPackTitles: string[]; saveCount: number }> = {};
    const ensure = (id: string) => {
      if (!usage[id]) usage[id] = { worldPackIds: [], worldPackTitles: [], saveCount: 0 };
      return usage[id];
    };
    for (const preset of presetEngine.list()) ensure(preset.id);
    for (const wpId of listAvailableWorldPackIds()) {
      try {
        const meta = openWorldPack(wpId).getMeta();
        const exclusive = presetEngine.findExclusiveForWorldPack(meta.id);
        const effectiveId = exclusive?.id || defaultGeneralPresetId;
        if (effectiveId) {
          const entry = ensure(effectiveId);
          entry.worldPackIds.push(meta.id);
          entry.worldPackTitles.push(meta.title);
        }
      } catch {
        // ignore unreadable worldpack
      }
    }
    if (fs.existsSync(savesDir)) {
      for (const file of fs.readdirSync(savesDir)) {
        if (!file.endsWith('.sqlite')) continue;
        const saveId = file.replace(/\.sqlite$/, '');
        try {
          const meta = openSave(saveId).getMeta();
          if (meta.presetId) {
            ensure(meta.presetId).saveCount += 1;
          }
        } catch {
          // ignore unreadable or temp save
        }
      }
    }
    return usage;
  };

  app.get('/api/presets', (c) => {
    const defaultGeneralPresetId = presetEngine.resolveDefaultGeneralPresetId();
    return c.json({
      presets: presetEngine.list(),
      usage: computePresetUsage(defaultGeneralPresetId),
      defaultGeneralPresetId,
    });
  });

  app.put('/api/presets/:id/default', (c) => {
    const id = c.req.param('id');
    const doc = presetEngine.get(id);
    if (!doc) return c.json({ error: 'Preset not found' }, 404);
    if (doc.ownerWorldPackId) {
      return c.json({ error: '作品专属预设不可设为默认通用预设' }, 400);
    }
    const saved = updateDefaultGeneralPresetId(doc.id, true);
    return c.json({ ok: true, defaultGeneralPresetId: saved });
  });

  app.post('/api/presets', async (c) => {
    const parsed = z.object({
      name: z.string().trim().min(1).optional(),
      description: z.string().optional(),
      cloneFromId: z.string().trim().min(1).optional(),
      ownerWorldPackId: z.string().trim().min(1).optional(),
    }).safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: '预设格式不正确', issues: formatZodIssues(parsed.error) }, 400);
    const body = parsed.data;
    const base =
      (body.cloneFromId ? presetEngine.get(body.cloneFromId) : null) ||
      presetEngine.resolveDefaultGeneralPreset() ||
      buildDefaultNativePreset();
    const cloned = structuredClone(base);
    cloned.id = `preset_${crypto.randomBytes(4).toString('hex')}`;
    cloned.description = body.description !== undefined ? body.description : base.description;
    cloned.sourceFormat = 'dreamforge';
    cloned.schemaVersion = PRESET_SCHEMA_VERSION;

    if (body.ownerWorldPackId) {
      const safeWpId = safeWorldPackKey(body.ownerWorldPackId);
      const available = listAvailableWorldPackIds();
      if (!available.includes(safeWpId)) {
        return c.json({ error: `关联作品不存在: ${body.ownerWorldPackId}` }, 404);
      }
      if (presetEngine.findExclusiveForWorldPack(safeWpId)) {
        return c.json(
          {
            code: 'EXCLUSIVE_PRESET_EXISTS',
            error: '该作品已拥有专属预设，每部作品最多只能保留 1 套专属预设',
          },
          409,
        );
      }
      const wpTitle = openWorldPack(safeWpId).getMeta().title.trim();
      cloned.name = wpTitle || body.name?.trim() || cloned.name;
      cloned.ownerWorldPackId = safeWpId;
      const saved = presetEngine.save(cloned);
      return c.json({ preset: saved }, 201);
    }

    const requestedName = body.name?.trim();
    if (requestedName) {
      if (presetEngine.hasDuplicateGeneralPresetName(requestedName)) {
        return c.json(
          {
            code: 'PRESET_NAME_DUPLICATE',
            error: `已存在同名通用预设「${requestedName}」，请更换名称`,
          },
          400,
        );
      }
      cloned.name = requestedName;
    } else {
      cloned.name = presetEngine.buildUniqueGeneralPresetName(`${base.name}（副本）`);
    }
    delete cloned.ownerWorldPackId;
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
      const parsedPreset = parseImportedNativePreset(raw, { name: body?.name });
      delete parsedPreset.ownerWorldPackId;
      if (presetEngine.hasDuplicateGeneralPresetName(parsedPreset.name)) {
        return c.json(
          {
            code: 'PRESET_NAME_DUPLICATE',
            error: `导入失败：已存在同名通用预设「${parsedPreset.name}」，请改名后重试`,
          },
          400,
        );
      }
      const saved = presetEngine.save(parsedPreset);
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
    const id = c.req.param('id');
    const existing = presetEngine.get(id);
    if (!existing) return c.json({ error: 'Preset not found' }, 404);
    const parsed = PresetBatchPatchSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: '预设格式不正确', issues: formatZodIssues(parsed.error) }, 400);
    if (parsed.data.name !== undefined) {
      const trimmed = parsed.data.name.trim();
      if (existing.ownerWorldPackId) {
        if (trimmed !== existing.name) {
          return c.json(
            {
              code: 'EXCLUSIVE_PRESET_RENAME_FORBIDDEN',
              error: '作品专属预设不可改名，名称固定跟随所属作品标题',
            },
            400,
          );
        }
      } else if (presetEngine.hasDuplicateGeneralPresetName(trimmed, existing.id)) {
        return c.json(
          {
            code: 'PRESET_NAME_DUPLICATE',
            error: `已存在同名通用预设「${trimmed}」，请更换名称`,
          },
          400,
        );
      }
    }
    try {
      const updated = presetEngine.applyBatchDraft(id, parsed.data);
      return c.json({ preset: updated });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.startsWith('Preset not found:')) return c.json({ error: 'Preset not found' }, 404);
      return c.json({ error: msg }, 400);
    }
  });

  app.delete('/api/presets/:id', (c) => {
    const id = c.req.param('id');
    const existing = presetEngine.get(id);
    if (!existing) return c.json({ error: 'Preset not found' }, 404);
    const defaultGeneralPresetId = presetEngine.resolveDefaultGeneralPresetId();
    if (!existing.ownerWorldPackId) {
      if (id === defaultGeneralPresetId) {
        return c.json(
          {
            code: 'DEFAULT_PRESET_PROTECTED',
            error: '不能删除当前默认通用预设，请先将其他通用预设设为默认',
          },
          400,
        );
      }
      if (presetEngine.listGeneralPresets().length <= 1) {
        return c.json({ error: '至少保留一套通用预设，不可删除最后一套' }, 400);
      }
    }
    const usage = computePresetUsage(defaultGeneralPresetId)[id] ?? {
      worldPackIds: [],
      worldPackTitles: [],
      saveCount: 0,
    };
    const force = c.req.query('force') === 'true';
    if (usage.saveCount > 0 && !force) {
      return c.json(
        {
          code: 'PRESET_IN_USE',
          error: '该预设正在被存档使用，确认强制删除？',
          usage,
        },
        409,
      );
    }
    const ok = presetEngine.delete(id);
    if (!ok) return c.json({ error: 'Preset not found' }, 404);
    return c.json({ ok: true, clearedWorldPackIds: [] as string[] });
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
      protagonistPersonaText: string;
      protagonistPersonaEstTokens: number;
      constantLoreText: string;
      constantLoreCount: number;
      constantLoreEstTokens: number;
      storyPhasesEnabled: boolean;
      constantEntities: Array<{
        id: string;
        comment: string;
        category: string;
        priority: number;
        estTokens: number;
        preview: string;
      }>;
      backgroundRules: {
        chroniclerExtraRules: string;
        guardrailEnabled: boolean;
        guardrailRulesCount: number;
      };
    } | undefined;
    let protagonist = c.req.query('protagonist') || '主角';
    if (worldPackId) {
      try {
        const wp = openWorldPack(safeWorldPackKey(worldPackId));
        const meta = wp.getMeta();
        const entities = wp.listEntities();
        const constantList = entities
          .filter((e) => e.activationPolicy === 'always' && !hasVolatileCondition(e.triggers))
          .sort((a, b) => b.priority - a.priority || a.id.localeCompare(b.id));
        protagonist = c.req.query('protagonist') || meta.protagonistName || '主角';
        const writerRulesText = buildPass2WriterRulesText();
        const protagonistPersonaText = wrapXmlSection(
          'protagonist_persona',
          renderProtagonistPersonaSection({
            name: protagonist,
            profile: interpolateProtagonistPlaceholders(meta.defaultProtagonistProfile || '', protagonist),
          }),
        );
        const constantLoreText = renderConstantLore(constantList, protagonist);
        const chroniclerExtraRules = meta.narrativeGuidance?.chroniclerExtraRules?.trim() || '';
        worldContextPreview = {
          worldPackId: meta.id,
          worldPackTitle: meta.title,
          protagonistName: meta.protagonistName,
          writerRulesText,
          writerRulesEstTokens: estimateTokens(writerRulesText),
          protagonistPersonaText,
          protagonistPersonaEstTokens: estimateTokens(protagonistPersonaText),
          constantLoreText,
          constantLoreCount: constantList.length,
          constantLoreEstTokens: estimateTokens(constantLoreText),
          storyPhasesEnabled: resolveWorldCapabilities(meta).storyPhases,
          constantEntities: constantList.map((e) => ({
            id: e.id,
            comment: e.comment,
            category: e.category,
            priority: e.priority,
            estTokens: estimateTokens(`### ${e.comment}\n${e.content}`),
            preview: e.content.slice(0, 140),
          })),
          backgroundRules: {
            chroniclerExtraRules,
            guardrailEnabled: meta.guardrailEnabled !== false,
            guardrailRulesCount: (meta.guardrailRules || []).length,
          },
        };
      } catch {
        // optional preview enhancement; ignore missing worldpack
      }
    }
    const compiled = presetEngine.compileAllAgentsPreview(doc, { protagonist });
    const modulesBySlot: Record<
      PresetSlot,
      Array<{
        id: string;
        name: string;
        group: string;
        slot: PresetSlot;
        enabled: boolean;
        syncToDirector?: boolean;
        estTokens: number;
        content: string;
      }>
    > = {
      system_top: [],
      before_history: [],
      after_history: [],
      post_action: [],
      director: [],
      options: [],
      critic: [],
    };
    const moduleInterpVars = {
      protagonist,
      targetMinCharsOverride: compiled.writer.lengthVars.targetMinChars,
      targetMaxCharsOverride: compiled.writer.lengthVars.targetMaxChars,
      actionRepeatBlacklist:
        doc.modules.find((item) => item.id === 'native_post_no_motif_loop')?.enabled === false
          ? []
          : doc.spec?.actionRepeatBlacklist,
    };
    for (const item of [...doc.modules].sort((a, b) => a.order - b.order)) {
      const rendered = interpolatePresetText(item.content, moduleInterpVars);
      modulesBySlot[item.slot].push({
        id: item.id,
        name: item.name,
        group: item.group,
        slot: item.slot,
        enabled: item.enabled,
        ...(item.syncToDirector ? { syncToDirector: true } : {}),
        estTokens: estimateTokens(rendered),
        content: rendered,
      });
    }
    const enrich = (item: (typeof compiled)['writer']) => ({
      ...item,
      systemTopEstTokens: estimateTokens(item.systemTopText),
      beforeHistoryEstTokens: estimateTokens(item.beforeHistoryText),
      afterHistoryEstTokens: estimateTokens(item.afterHistoryText),
      postActionEstTokens: estimateTokens(item.postActionText),
    });
    const cadenceDecision = describeCadenceDecision(doc.spec);
    const effectiveCadence = cadenceDecision.effectiveCadence;
    const injectCadencePrompt = shouldInjectCadencePrompt(doc.spec, effectiveCadence);
    const cadencePromptInjected = injectCadencePrompt;
    const cadencePromptText = resolveEffectiveCadencePrompt(effectiveCadence, doc.spec);
    return c.json({
      presetId: doc.id,
      vars: { protagonist },
      lengthVars: compiled.writer.lengthVars,
      effectiveCadence,
      cadencePromptInjected,
      injectCadencePrompt,
      cadenceReason: cadenceDecision.reason,
      directorSummary: cadenceDecision.directorSummary,
      cadencePromptText,
      cadencePrompts: doc.spec?.cadencePrompts ?? {},
      ...(worldContextPreview ? { worldContextPreview } : {}),
      modulesBySlot,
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
    const presetId = c.req.param('id');
    const existingPreset = presetEngine.get(presetId);
    if (!existingPreset) return c.json({ error: 'Preset not found' }, 404);
    const slot: PresetSlot = body.slot || 'before_history';
    const kind = body.kind === 'radio' ? 'radio' : 'toggle';
    const moduleId = body.id?.trim() || `mod_${crypto.randomBytes(4).toString('hex')}`;
    if (existingPreset.modules.some((item) => item.id === moduleId)) {
      return c.json({ error: `模块 ID 已存在：${moduleId}`, code: 'MODULE_ID_DUPLICATE' }, 400);
    }
    const mod: PresetModule = {
      id: moduleId,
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
    const updated = presetEngine.addModule(presetId, mod);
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
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.startsWith('Preset not found') || msg.startsWith('Source preset not found')) {
        return c.json({ error: msg }, 404);
      }
      return c.json({ error: msg }, 400);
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
    const moduleId = c.req.param('moduleId');
    const preset = presetEngine.get(c.req.param('id'));
    if (!preset) return c.json({ error: 'Preset not found' }, 404);
    if (!preset.modules.some((m) => m.id === moduleId)) {
      return c.json({ error: 'Module not found' }, 404);
    }
    if (preset.modules.length <= 1) {
      return c.json(
        { code: 'LAST_MODULE_PROTECTED', error: '至少保留 1 条预设模块，不可删除最后一条' },
        400,
      );
    }
    try {
      const updated = presetEngine.deleteModule(c.req.param('id'), moduleId);
      return c.json({ preset: updated });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.startsWith('Module not found')) return c.json({ error: 'Module not found' }, 404);
      if (msg.startsWith('Preset not found')) return c.json({ error: 'Preset not found' }, 404);
      throw err;
    }
  });

  app.patch('/api/presets/:id/spec', async (c) => {
    const id = c.req.param('id');
    const parsed = PresetSpecPatchSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: '篇幅规格格式不正确', issues: formatZodIssues(parsed.error) }, 400);
    try {
      const updated = presetEngine.patchSpec(id, parsed.data);
      return c.json({ preset: updated });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.startsWith('Preset not found:')) return c.json({ error: 'Preset not found' }, 404);
      return c.json({ error: msg }, 400);
    }
  });
}
