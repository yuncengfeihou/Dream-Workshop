import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { computeTurnCacheDiff } from '../../shared/cache-diff.js';
import { DomainEventSchema, StorySparkSchema } from '../../shared/types.js';
import type { DomainEventPayload, LiveWorldState, StorySpark } from '../../shared/types.js';
import { selectActiveOpenLoops } from '../../shared/open-loops.js';
import { applyTextRules, mergeTextRules } from '../../shared/text-rules.js';
import { getEngineConfig, getGlobalTextRules } from '../config.js';
import type { SaveStore } from '../db/save-store.js';
import type { WorldPackStore } from '../db/worldpack.js';
import { buildSharedContextFrame } from '../engine/context/context-frame.js';
import { validateUserStateEventsAgainstMeta } from '../engine/context/user-state-validation.js';
import { computeSaveLiveDiagnostics } from '../engine/context/live-diagnostics.js';
import { resolveEffectiveNarrativeCadence } from '../engine/context/story-director.js';
import { EntityCanonicalizer, WorldEntityCanonicalizer } from '../engine/entity-canonicalizer.js';
import { filterWorldPackForScenario } from '../../shared/opening-state.js';
import { getSaveRuntimeWorldPackMeta, projectSaveStateWithIdentity } from '../engine/opening-state.js';
import { resolveStickyCurrentRegion } from '../engine/pass0-compiler.js';
import { parseManualStateInstruction, resyncTurnAftermath } from '../engine/pass3-aftermath.js';
import { SaveLifecycleHttpError } from '../engine/save-lifecycle.js';
import { callTextLlmJson } from '../llm/text-llm.js';
import { readJsonBody, readJsonObject } from './http-utils.js';
import type { SaveTurnRouteDeps } from './route-deps.js';

export function registerSaveTurnRoutes(deps: SaveTurnRouteDeps): void {
  const {
    app,
    worldPacksDir,
    openSave,
    openWorldPack,
    lifecycle,
    presetEngine,
    projectCanonicalState,
    buildSaveDetailResponse,
    appendAutoResolvedDirectivesAfterUserEdit,
    safeWorldPackKey,
    eventBus,
    taskEpoch,
  } = deps;

  app.get('/api/saves/:id/inspect/list', (c) => {
    const store = openSave(c.req.param('id'));
    const meta = store.getMeta();
    return c.json({ turns: store.listInspectableTurns(meta.headTurnId) });
  });

  app.delete('/api/saves/:id/turns/:turnId', async (c) => {
    const rawSaveId = c.req.param('id');
    const turnId = c.req.param('turnId');
    const rawQueryRev = c.req.query('expectedRevision');
    const body = (await c.req.json().catch(() => ({}))) as { expectedRevision?: number };
    const expectedRevision =
      typeof body.expectedRevision === 'number' && Number.isFinite(body.expectedRevision)
        ? Math.floor(body.expectedRevision)
        : rawQueryRev !== undefined && rawQueryRev !== '' && Number.isFinite(Number(rawQueryRev))
          ? Math.floor(Number(rawQueryRev))
          : undefined;

    const { store, result } = await lifecycle.deleteTurn({
      rawSaveId,
      turnId,
      expectedRevision,
    });
    return c.json({
      removedTurnIds: result.removedTurnIds,
      removedCount: result.removedCount,
      restoredDraft: result.restoredDraft,
      timelineRevision: result.meta.timelineRevision,
      detail: buildSaveDetailResponse(store),
    });
  });

  app.get('/api/saves/:id/turns/:turnId/inspect', (c) => {
    const store = openSave(c.req.param('id'));
    const turnId = c.req.param('turnId');
    const turn = store.getTurn(turnId);
    if (!turn) return c.json({ error: 'Turn not found' }, 404);

    const writerContextWindowTokens = getEngineConfig().writer.contextWindowTokens ?? null;
    const saved = store.getTurnInspectSnapshot(turnId);
    if (saved) {
      const parentSnapshot = turn.parentId ? store.getTurnInspectSnapshot(turn.parentId) : null;
      const cacheDiff = computeTurnCacheDiff(saved, parentSnapshot);
      return c.json({
        available: true,
        snapshot: saved,
        cacheDiff,
        writerContextWindowTokens,
      });
    }

    // 无完整快照（例如该回合在引擎出错时落库）则不伪造数据
    return c.json({
      available: false,
      snapshot: null,
      cacheDiff: null,
      writerContextWindowTokens,
    });
  });

  app.get('/api/saves/:id/aftermath-status', (c) => {
    const id = c.req.param('id').replace(/[^a-zA-Z0-9_\-]/g, '_');
    try {
      openSave(id);
    } catch (err) {
      if (err instanceof Error && err.message.includes('Save not found')) {
        return c.json({ error: `Save not found: ${id}` }, 404);
      }
      throw err;
    }
    return c.json({ aftermathStatus: lifecycle.getAftermathStatus(id) });
  });

  app.patch('/api/saves/:id/turns/:turnId', async (c) => {
    const rawSaveId = c.req.param('id');
    const turnId = c.req.param('turnId');
    const parsedBody = z.object({ proseText: z.string() }).safeParse(await readJsonObject(c));
    if (!parsedBody.success) {
      return c.json(
        {
          error: 'proseText 必须为字符串',
          issues: parsedBody.error.issues.map((issue) => ({
            path: issue.path.join('.'),
            message: issue.message,
          })),
        },
        400,
      );
    }
    const { proseText } = parsedBody.data;
    return lifecycle.mutateContentInPlace({
      rawSaveId,
      label: '编辑回合正文',
      drain: { kind: 'turn', turnId },
      abortCopilot: true,
      validate: (store, meta) => {
        if (!store.getTurn(turnId)) {
          throw new SaveLifecycleHttpError('Turn not found', 404);
        }
        const wpMeta = openWorldPack(meta.worldPackId).getMeta();
        const preset = presetEngine.resolveForSave(meta.presetId, {
          worldPackId: meta.worldPackId,
        })?.preset;
        const textRules = mergeTextRules(getGlobalTextRules(), preset?.textRules, wpMeta.textRules);
        const cleaned = applyTextRules(String(proseText || ''), textRules, 'on_store');
        if (!cleaned.trim()) {
          throw new SaveLifecycleHttpError('正文经清洗后为空（不能只包含空白或控制标签）', 400);
        }
        return cleaned;
      },
      run: (store, meta, cleaned) => {
        const updated = store.updateTurnProse(turnId, cleaned);
        if (!updated) return c.json({ error: 'Turn not found' }, 404);
        // 原地编辑正文：作废 prose_bound 在途 taskToken 并广播 turn.edited（turn_bound 保持有效）
        taskEpoch.invalidateTurn(meta.id, turnId, {
          proseBoundOnly: true,
          reason: 'turn_prose_edited',
        });
        eventBus.publish({
          type: 'turn.edited',
          saveId: meta.id,
          turnId,
          turnIndex: updated.turnIndex,
          payload: {
            source: 'patch_turn',
            proseVersion: updated.proseVersion,
            contentRevision: store.getMeta().contentRevision,
          },
        });
        return c.json({ turn: updated });
      },
    });
  });

  app.post('/api/saves/:id/turns/:turnId/resync-aftermath', async (c) => {
    const rawSaveId = c.req.param('id');
    const turnId = c.req.param('turnId');
    const rawBody = await c.req.text();
    let body: unknown = {};
    if (rawBody.trim()) {
      try {
        body = JSON.parse(rawBody) as unknown;
      } catch {
        return c.json({ error: '请求体不是合法 JSON' }, 400);
      }
    }
    const parsedBody = z.object({ forceOverwriteUserMemory: z.boolean().optional() }).strict().safeParse(body);
    if (!parsedBody.success) {
      return c.json({ error: parsedBody.error.issues[0]?.message || '重抽参数无效' }, 400);
    }
    try {
      openSave(rawSaveId);
    } catch (err) {
      if (err instanceof Error && err.message.includes('Save not found')) {
        return c.json({ error: `Save not found: ${rawSaveId}` }, 404);
      }
      throw err;
    }
    return lifecycle.mutateContentInPlace({
      rawSaveId,
      label: '重同步回合场记',
      drain: { kind: 'turn', turnId },
      abortCopilot: true,
      validate: (store, meta) => {
        if (!fs.existsSync(path.join(worldPacksDir, `${safeWorldPackKey(meta.worldPackId)}.worldpack.sqlite`))) {
          throw new SaveLifecycleHttpError(`WorldPack not found: ${meta.worldPackId}`, 404);
        }
        const wp = openWorldPack(meta.worldPackId);
        const preset = presetEngine.resolveForSave(meta.presetId, {
          worldPackId: meta.worldPackId,
        })?.preset;
        if (!preset) {
          throw new SaveLifecycleHttpError('Preset not found', 404);
        }
        const turn = store.getTurn(turnId);
        if (!turn || !turn.parentId) {
          throw new SaveLifecycleHttpError('Turn not found or cannot resync prologue', 404);
        }
        return { wp, preset, turn };
      },
      run: async (store, meta, validated) => {
        const saveId = meta.id;
        const { wp, preset, turn } = validated;
        const scopedWp = filterWorldPackForScenario(
          { meta: wp.getMeta(), entities: wp.listEntities() },
          meta.scenarioId,
        );
        const wpMeta = getSaveRuntimeWorldPackMeta(store, scopedWp.meta, scopedWp.entities, meta.headTurnId);
        const resyncHolder: { resynced: Awaited<ReturnType<typeof resyncTurnAftermath>> | null } = {
          resynced: null,
        };
        const jobResult = await lifecycle.enqueueAndWaitTurnResync({
          saveId,
          turnId,
          turnIndex: turn.turnIndex,
          proseVersion: turn.proseVersion,
          operation: 'resync',
          task: async (signal) => {
            resyncHolder.resynced = await resyncTurnAftermath({
              meta: wpMeta,
              worldPackEntities: scopedWp.entities,
              preset,
              presetEngine,
              saveStore: store,
              turnId,
              forceOverwriteUserMemory: parsedBody.data.forceOverwriteUserMemory === true,
              onNotice: (n) => lifecycle.addNoticeForTurn(saveId, turnId, n),
              signal,
              eventBus,
            });
            const resynced = resyncHolder.resynced;
            return { aborted: resynced.aborted, degraded: resynced.degraded || resynced.notApplied };
          },
          onAborted: (reason) => {
            eventBus?.publish({
              type: 'aftermath.aborted',
              saveId,
              turnId,
              turnIndex: turn.turnIndex,
              payload: { operation: 'resync', reason },
            });
          },
        });

        if (jobResult.state === 'failed') {
          throw jobResult.error;
        }
        const finalRes = resyncHolder.resynced;
        if (jobResult.state === 'aborted' || !finalRes || finalRes.aborted) {
          return c.json({ error: '重同步期间正文再次发生变动，已自动取消过期写入' }, 409);
        }
        if (jobResult.state === 'degraded' || finalRes.degraded || finalRes.notApplied) {
          throw new SaveLifecycleHttpError(
            '场记重抽结果不完整，未应用任何变更；原回合结算已完整保留',
            502,
            'RESYNC_DEGRADED',
          );
        }
        return c.json({
          ok: true,
          turn: finalRes.turn,
          events: store.getTurnEvents(turnId),
          state: projectCanonicalState(store, wp, meta.headTurnId),
          contentRevision: store.getMeta().contentRevision,
          floorMemorySummary: finalRes.floorMemorySummary,
          l2VolumeCreated: finalRes.l2VolumeCreated,
          preservedUserMemory: finalRes.preservedUserMemory,
          degraded: finalRes.degraded,
          notices: finalRes.notices,
        });
      },
    });
  });

  app.post('/api/saves/:id/manual-event', async (c) => {
    const parsedBody = z
      .object({ instruction: z.string().trim().min(1, '请输入修改指令') })
      .safeParse(await readJsonObject(c));
    if (!parsedBody.success) {
      return c.json(
        {
          error: parsedBody.error.issues[0]?.message || '请输入修改指令',
          issues: parsedBody.error.issues.map((issue) => ({
            path: issue.path.join('.'),
            message: issue.message,
          })),
        },
        400,
      );
    }
    const { instruction } = parsedBody.data;
    return lifecycle.mutateContentInPlace({
      rawSaveId: c.req.param('id'),
      label: '手工修正世界状态',
      drain: { kind: 'save_idle' },
      abortCopilot: true,
      run: async (store, meta) => {
        const wp = openWorldPack(meta.worldPackId);
        const scopedWp = filterWorldPackForScenario(
          { meta: wp.getMeta(), entities: wp.listEntities() },
          meta.scenarioId,
        );
        const allEntities = scopedWp.entities;
        const projected = projectSaveStateWithIdentity({
          saveStore: store,
          meta: scopedWp.meta,
          allEntities,
          targetTurnId: meta.headTurnId,
        });
        const { state: curState, wpMeta } = projected;
        const payloads = await parseManualStateInstruction({
          instruction: instruction.trim(),
          state: curState,
          meta: wpMeta,
          allEntities,
        });
        if (payloads.length === 0) {
          return c.json({ error: '未能从指令中解析出有效状态变动，请写得更具体些' }, 400);
        }
        const canon = new EntityCanonicalizer({
          entities: allEntities,
          state: curState,
        });
        const weCanon = new WorldEntityCanonicalizer({
          entities: allEntities,
          state: curState,
        });
        const inserted = store.appendDomainEvents(
          meta.headTurnId,
          payloads.map((p) => ({
            payload: weCanon.canonicalizeEvent(canon.canonicalizeEvent(p)),
            source: 'user_edit' as const,
          })),
        );
        let nextState = projectCanonicalState(store, wp, meta.headTurnId);
        const autoRes = appendAutoResolvedDirectivesAfterUserEdit({
          store,
          wp,
          headTurnId: meta.headTurnId,
          prevState: curState,
          state: nextState,
          wpMeta,
          allEntities,
          charCanonicalizer: canon,
          worldEntityCanonicalizer: weCanon,
          note: '手动指令变更触发确定性条件核销',
        });
        if (autoRes.extraEvents.length > 0) {
          inserted.push(...autoRes.extraEvents);
          nextState = autoRes.state;
        }

        return c.json({
          events: inserted,
          state: nextState,
        });
      },
    });
  });

  app.post('/api/saves/:id/director-sparks', async (c) => {
    const parsedBody = z.object({ focusHint: z.string().trim().max(200).optional() }).safeParse(await c.req.json().catch(() => ({})));
    if (!parsedBody.success) return c.json({ error: 'focusHint 必须是不超过 200 字的字符串' }, 400);
    let store: SaveStore;
    let worldPack: WorldPackStore;
    try {
      store = openSave(c.req.param('id'));
      const saveMeta = store.getMeta();
      worldPack = openWorldPack(saveMeta.worldPackId);
      const resolvedPreset = presetEngine.resolveForSave(saveMeta.presetId, {
        worldPackId: saveMeta.worldPackId,
      });
      if (!resolvedPreset) return c.json({ error: 'Preset not found' }, 404);
      const preset = resolvedPreset.preset;
      const presetFallback = resolvedPreset.fallbackFromPresetId
        ? {
            missingPresetId: resolvedPreset.fallbackFromPresetId,
            resolvedPresetId: preset.id,
            resolvedPresetName: preset.name,
          }
        : undefined;
      const frame = buildSharedContextFrame({ saveStore: store, worldPack, targetTurnId: saveMeta.headTurnId, presetTextRules: preset.textRules });
      const state = frame.state;
      const cadence = resolveEffectiveNarrativeCadence(frame.wpMeta, preset);
      const latestTurn = frame.lineageTurns[frame.lineageTurns.length - 1];
      const presentCharacters = latestTurn?.directorSheet?.presentCharacters?.length
        ? latestTurn.directorSheet.presentCharacters
        : Object.entries(state.characters).filter(([, char]) => char.status === '活跃').map(([name]) => name);
      const loops = selectActiveOpenLoops(state.openLoops, state.world.elapsedDays, 80);
      const arcCompass = (state.director as (NonNullable<LiveWorldState['director']> & {
        arcCompass?: { goal?: string; milestones?: Array<{ text: string; done: boolean }> };
      }) | undefined)?.arcCompass;
      const context = {
        cadence,
        focusHint: parsedBody.data.focusHint,
        world: state.world,
        presentCharacters,
        activeLoops: loops.active.slice(-12).map((loop) => ({ id: loop.loopId, title: loop.title, detail: loop.detail, due: loop.triggerAfterDay !== undefined && state.world.elapsedDays >= loop.triggerAfterDay })),
        misconceptions: state.epistemicFacts.flatMap((fact) => fact.misconceptions || []).slice(0, 12),
        arcCompass,
        recentHistory: state.director?.pacing?.recentHistory.slice(-12) || [],
      };
      const cfg = getEngineConfig();
      try {
        const res = await callTextLlmJson<{ sparks?: unknown[] }>({
          endpoint: cfg.logic,
          system: [{ text: `你是造梦工坊的即时局势策划师。只输出严格 JSON：{"sparks":[{"id":"spark_1","title":"4-12字标题","triggerSource":"open_loop|epistemic|npc_agenda|world","setup":"30-100字纯局势起因骨架（只写客观变故/异常，禁止代写后续对话或结局）","occupyTurns":1,"severity":"ordinary|major","reincorporates":["关联伏笔或线索"]}]}。生成 3 条差异化 StorySpark：一条牵动旧伏笔或认知误解，一条来自在场角色私心，一条来自当地合理变故。不得复述 recentHistory，不得代写正文。` }],
          messages: [{ role: 'user', content: `${cadence === 'dialogue' ? '短句对话态：只给短小锐利的轻量钩子，occupyTurns 必须为 1。' : '长篇小说态：可给多段因果延展，occupyTurns 为 1 或 2。'}\n${JSON.stringify(context)}` }],
          effort: cfg.logic.fastEffort || 'low',
          timeoutMs: Math.min(60_000, cfg.logic.timeoutMs || 60_000),
        });
        const seenIds = new Set<string>();
        const sparks: StorySpark[] = [];
        for (const [index, raw] of (Array.isArray(res.data.sparks) ? res.data.sparks : []).entries()) {
          if (sparks.length >= 3) break;
          if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
          const rec = raw as Record<string, unknown>;
          const fallbackId = `spark_manual_${index + 1}_${Date.now().toString(36)}`;
          const title = typeof rec.title === 'string' && rec.title.trim()
            ? rec.title.trim()
            : typeof rec.name === 'string' ? rec.name.trim() : '';
          const setup = [rec.setup, rec.summary, rec.description, rec.premise, rec.hook]
            .find((value): value is string => typeof value === 'string' && value.trim().length > 0)?.trim() || '';
          const triggerSource = rec.triggerSource === 'open_loop' || rec.triggerSource === 'epistemic' ||
            rec.triggerSource === 'npc_agenda' || rec.triggerSource === 'world' || rec.triggerSource === 'custom'
            ? rec.triggerSource : 'custom';
          const rawOccupyTurns = Number(rec.occupyTurns);
          const occupyTurns = Number.isFinite(rawOccupyTurns) && rawOccupyTurns > 0
            ? cadence === 'dialogue' ? 1 : Math.min(2, Math.max(1, Math.round(rawOccupyTurns)))
            : 1;
          const severity = rec.severity === 'major' || rec.severity === 'ordinary' ? rec.severity : undefined;
          const reincorporates = Array.isArray(rec.reincorporates)
            ? Array.from(new Set(rec.reincorporates
              .filter((value): value is string => typeof value === 'string')
              .map((value) => value.trim())
              .filter(Boolean))).slice(0, 6)
            : undefined;
          const candidate = {
            ...rec,
            id: typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim() : fallbackId,
            source: 'manual_ai',
            title,
            setup,
            triggerSource,
            occupyTurns,
            ...(severity ? { severity } : {}),
            ...(reincorporates ? { reincorporates } : {}),
          };
          let parsed = StorySparkSchema.safeParse(candidate);
          if (parsed.success && seenIds.has(parsed.data.id)) {
            parsed = StorySparkSchema.safeParse({ ...candidate, id: fallbackId });
          }
          if (!parsed.success || seenIds.has(parsed.data.id)) continue;
          seenIds.add(parsed.data.id);
          sparks.push({ ...parsed.data, occupyTurns: cadence === 'dialogue' ? 1 : Math.min(2, Math.max(1, parsed.data.occupyTurns)) });
        }
        if (sparks.length === 0) return c.json({ error: '模型未返回有效的局势火花' }, 502);
        return c.json({ sparks, cadence, ...(presetFallback ? { presetFallback } : {}) });
      } catch (err) {
        return c.json({ error: `局势火花生成失败：${err instanceof Error ? err.message : String(err)}` }, 502);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (message.startsWith('Save not found:') || message.startsWith('WorldPack not found:')) {
        return c.json({ error: message }, 404);
      }
      throw err;
    }
  });

  app.post('/api/saves/:id/state-events', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      events?: unknown[];
      rejectIfAftermathBusy?: boolean;
    };
    if (!Array.isArray(body.events) || body.events.length === 0) {
      return c.json({ error: '请提供至少一条待写入的状态事件' }, 400);
    }
    if (body.events.length > 20) {
      return c.json({ error: '单次最多提交 20 条状态微调事件' }, 400);
    }
    const parsedPayloads: DomainEventPayload[] = [];
    for (let i = 0; i < body.events.length; i += 1) {
      const res = DomainEventSchema.safeParse(body.events[i]);
      if (!res.success) {
        return c.json(
          { error: `第 ${i + 1} 条事件格式非法：${res.error.issues.map((x) => x.message).join('；')}` },
          400,
        );
      }
      parsedPayloads.push(res.data);
    }

    return lifecycle.mutateContentInPlace({
      rawSaveId: c.req.param('id'),
      label: '手动微调状态',
      drain: { kind: 'save_idle' },
      abortCopilot: true,
      validate: (store, meta) => {
        if (body.rejectIfAftermathBusy === true && lifecycle.getAftermathStatus(meta.id).busy) {
          throw new SaveLifecycleHttpError(
            '后台场记正在结算上一回合，请稍候片刻再写入状态',
            409,
            'AFTERMATH_BUSY',
          );
        }
        const wp = openWorldPack(meta.worldPackId);
        const scopedWp = filterWorldPackForScenario(
          { meta: wp.getMeta(), entities: wp.listEntities() },
          meta.scenarioId,
        );
        const wpMeta = getSaveRuntimeWorldPackMeta(store, scopedWp.meta, scopedWp.entities, meta.headTurnId);
        const refCheck = validateUserStateEventsAgainstMeta(parsedPayloads, wpMeta);
        if (!refCheck.ok) {
          throw new SaveLifecycleHttpError(refCheck.error, 400, 'INVALID_STATE_EVENT_REF');
        }
        return { wp, wpMeta, scopedEntities: scopedWp.entities };
      },
      run: (store, meta, { wp, wpMeta, scopedEntities }) => {
        const allEntities = scopedEntities;
        const curState = projectCanonicalState(store, wp, meta.headTurnId);
        const canon = new EntityCanonicalizer({ entities: allEntities, state: curState });
        const weCanon = new WorldEntityCanonicalizer({ entities: allEntities, state: curState });

        const inserted = store.appendDomainEvents(
          meta.headTurnId,
          parsedPayloads.map((p) => ({
            payload: weCanon.canonicalizeEvent(canon.canonicalizeEvent(p)),
            source: 'user_edit' as const,
          })),
        );
        let nextState = projectCanonicalState(store, wp, meta.headTurnId);
        const autoRes = appendAutoResolvedDirectivesAfterUserEdit({
          store,
          wp,
          headTurnId: meta.headTurnId,
          prevState: curState,
          state: nextState,
          wpMeta,
          allEntities,
          charCanonicalizer: canon,
          worldEntityCanonicalizer: weCanon,
          note: '状态微调后满足确定性核销条件',
        });
        if (autoRes.extraEvents.length > 0) {
          inserted.push(...autoRes.extraEvents);
          nextState = autoRes.state;
        }

        const initSt = store.getInitialState();
        const currentRegion = resolveStickyCurrentRegion({
          currentLocation: nextState.world.location,
          currentWorldRegion: nextState.world.region,
          worldEntities: nextState.worldEntities,
          meta: wpMeta,
          allEntities,
          locationHistory: store.getLineageLocationHistory(meta.headTurnId),
          initialLocation: initSt.world.location,
          initialRegion: initSt.world.region,
        }).region;
        const liveDiag = computeSaveLiveDiagnostics({
          state: nextState,
          wpMeta,
          allEntities,
          currentRegion,
        });

        return c.json({
          events: inserted,
          state: nextState,
          directiveEvaluations: liveDiag.directiveEvaluations,
          activeModuleIds: liveDiag.activeModuleIds,
        });
      },
    });
  });

  app.patch('/api/saves/:id/events/:eventId', async (c) => {
    const eventId = c.req.param('eventId');
    const parsedBody = z.object({ enabled: z.boolean() }).strict().safeParse(await readJsonBody(c));
    if (!parsedBody.success) {
      return c.json(
        {
          error: 'enabled 必须为布尔值',
          issues: parsedBody.error.issues.map((issue) => ({
            path: issue.path.join('.'),
            message: issue.message,
          })),
        },
        400,
      );
    }
    return lifecycle.mutateContentInPlace({
      rawSaveId: c.req.param('id'),
      label: '切换事件开关',
      drain: { kind: 'save_idle' },
      abortCopilot: true,
      run: (store, meta) => {
        const changed = store.toggleEventEnabled(eventId, parsedBody.data.enabled);
        if (!changed) {
          throw new SaveLifecycleHttpError('Event not found', 404);
        }
        const wp = openWorldPack(meta.worldPackId);
        return c.json({
          ok: true,
          state: projectCanonicalState(store, wp, meta.headTurnId),
        });
      },
    });
  });
}
