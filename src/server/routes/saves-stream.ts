import { streamSSE } from 'hono/streaming';
import type { DirectorMode, LiveWorldState, WorldPackEntity, WorldPackMeta } from '../../shared/types.js';
import { applyTextRules, mergeTextRules } from '../../shared/text-rules.js';
import { getGlobalTextRules } from '../config.js';
import { RevisionConflictError } from '../db/save-store.js';
import { validateAndNormalizeActionIntent } from '../engine/context/user-state-validation.js';
import {
  evaluateEntityAccess,
  isEntityRegionCompatible,
  resolveStickyCurrentRegion,
} from '../engine/context/entity-gate.js';
import { filterWorldPackForScenario } from '../../shared/opening-state.js';
import { getSaveRuntimeWorldPackMeta } from '../engine/opening-state.js';
import { SaveBusyError, TurnAbortedError } from '../engine/orchestrator.js';
import { repairProseWithCritic } from '../engine/pass3-aftermath.js';
import { SaveLifecycleHttpError } from '../engine/save-lifecycle.js';
import { log } from '../logger.js';
import type { SaveStreamRouteDeps } from './route-deps.js';

/**
 * 护栏精修专属准入：从全量词条中筛出当回可用（阶段/触发/生死/大区兼容）的常驻词条，
 * 供 repairProseWithCritic 提取 always + category === 'rule' 红线参考。
 * 仅作用于 /repair 路由，不改变 Pass 0–2 / Copilot 既有的 constant 准入语义。
 */
export function collectAdmittedCriticConstantEntities(params: {
  entities: WorldPackEntity[];
  state: LiveWorldState;
  currentRegion: string;
  meta: WorldPackMeta;
}): WorldPackEntity[] {
  const { entities, state, currentRegion, meta } = params;
  return entities.filter((entity) => {
    const access = evaluateEntityAccess(entity, state, currentRegion, {
      purpose: 'constant',
      meta,
      allEntities: entities,
    });
    if (!access.allowed) return false;
    if (!isEntityRegionCompatible(entity, state, currentRegion, meta, entities)) return false;
    return true;
  });
}

export function registerSaveStreamRoutes(deps: SaveStreamRouteDeps): void {
  const { app, lifecycle, presetEngine, openWorldPack, pluginManager, taskEpoch, eventBus } = deps;

  app.post('/api/saves/:id/turns/stream', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as unknown;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return c.json({ error: '行动请求体必须为对象' }, 400);
    }
    const { expectedRevision: rawExpectedRevision, clearDraft, ...rawActionIntent } = body as Record<string, unknown>;
    const expectedRevision =
      typeof rawExpectedRevision === 'number' && Number.isFinite(rawExpectedRevision)
        ? Math.floor(rawExpectedRevision)
        : undefined;
    if (clearDraft !== undefined && typeof clearDraft !== 'boolean') {
      return c.json({ error: 'clearDraft 仅允许布尔值' }, 400);
    }

    if (typeof rawActionIntent.text !== 'string' || !rawActionIntent.text.trim()) {
      return c.json({ error: '请输入行动内容' }, 400);
    }
    const { store, meta } = lifecycle.prepareAppendStream({
      rawSaveId: c.req.param('id'),
      expectedRevision,
    });
    const wp = openWorldPack(meta.worldPackId);
    const validatedIntent = validateAndNormalizeActionIntent(rawActionIntent, wp.getMeta());
    if (!validatedIntent.ok) {
      return c.json({ error: validatedIntent.error }, 400);
    }
    const actionIntent = validatedIntent.intent;

    return streamSSE(c, async (stream) => {
      const abortController = new AbortController();
      const abortPipeline = () => abortController.abort();
      if (c.req.raw.signal.aborted) {
        abortPipeline();
      } else {
        c.req.raw.signal.addEventListener('abort', abortPipeline, { once: true });
      }
      stream.onAbort(abortPipeline);

      let lastWrite: Promise<unknown> = Promise.resolve();
      const emitToStream = (event: string, data: unknown): void => {
        if (abortController.signal.aborted) return;
        lastWrite = stream.writeSSE({ event, data: JSON.stringify(data) }).catch(() => undefined);
      };

      try {
        await lifecycle.runAppendStream({
          worldPack: wp,
          store,
          presetEngine,
          actionIntent,
          expectedRevision,
          clearDraft: clearDraft !== false,
          signal: abortController.signal,
          emit: (ev) => emitToStream(ev.event, ev.data),
          enabledPluginIds: pluginManager.getEnabledPluginIds(),
        });
        await lastWrite;
      } catch (err) {
        if (err instanceof TurnAbortedError || abortController.signal.aborted) {
          log.info('turn.stream_aborted', `客户端已断开，中止本轮推演 save=${meta.id}`);
          return;
        }
        log.error('turn.stream_error', `回合推演失败 save=${meta.id}：${err instanceof Error ? err.message : String(err)}`, err);
        await lastWrite;
        await stream
          .writeSSE({
            event: 'error',
            data: JSON.stringify({
              message: err instanceof Error ? err.message : String(err),
              ...(err instanceof SaveBusyError
                ? { code: 'SAVE_BUSY' }
                : err instanceof RevisionConflictError
                  ? { code: 'REVISION_CONFLICT', currentRevision: err.currentRevision }
                  : {}),
              timelineRevision: store.getMeta().timelineRevision,
            }),
          })
          .catch(() => undefined);
      }
    });
  });

  app.post('/api/saves/:id/regenerate/stream', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      targetTurnId?: string;
      directorMode?: DirectorMode;
      directorNote?: string;
      expectedRevision?: number;
    };
    const targetTurnId = String(body.targetTurnId || '').trim();
    if (!targetTurnId) {
      return c.json({ error: '缺少重续目标 targetTurnId' }, 400);
    }
    const { store, meta } = lifecycle.prepareReplaceStream({
      rawSaveId: c.req.param('id'),
      targetTurnId,
      expectedRevision: body.expectedRevision,
    });
    const wp = openWorldPack(meta.worldPackId);

    return streamSSE(c, async (stream) => {
      const abortController = new AbortController();
      const abortPipeline = () => abortController.abort();
      if (c.req.raw.signal.aborted) {
        abortPipeline();
      } else {
        c.req.raw.signal.addEventListener('abort', abortPipeline, { once: true });
      }
      stream.onAbort(abortPipeline);

      let lastWrite: Promise<unknown> = Promise.resolve();
      const emitToStream = (event: string, data: unknown): void => {
        if (abortController.signal.aborted) return;
        lastWrite = stream.writeSSE({ event, data: JSON.stringify(data) }).catch(() => undefined);
      };

      try {
        await lifecycle.runReplaceStream({
          worldPack: wp,
          store,
          presetEngine,
          targetTurnId,
          directorMode: body.directorMode,
          directorNote: body.directorNote,
          expectedRevision: body.expectedRevision ?? meta.timelineRevision,
          signal: abortController.signal,
          emit: (ev) => emitToStream(ev.event, ev.data),
          enabledPluginIds: pluginManager.getEnabledPluginIds(),
        });
        await lastWrite;
      } catch (err) {
        if (err instanceof TurnAbortedError || abortController.signal.aborted) {
          log.info('turn.regenerate_aborted', `客户端已断开，保留旧时间线 save=${meta.id} target=${targetTurnId}`);
          return;
        }
        log.error('turn.regenerate_error', `重续失败已保留旧时间线 save=${meta.id}：${err instanceof Error ? err.message : String(err)}`, err);
        await lastWrite;
        await stream
          .writeSSE({
            event: 'error',
            data: JSON.stringify({
              message: err instanceof Error ? err.message : String(err),
              preservedOldTimeline: true,
              ...(err instanceof SaveBusyError
                ? { code: 'SAVE_BUSY' }
                : err instanceof RevisionConflictError
                  ? { code: 'REVISION_CONFLICT', currentRevision: err.currentRevision }
                  : {}),
              timelineRevision: store.getMeta().timelineRevision,
            }),
          })
          .catch(() => undefined);
      }
    });
  });

  app.post('/api/saves/:id/turns/:turnId/repair', async (c) => {
    const turnId = c.req.param('turnId');
    return lifecycle.mutateContentInPlace({
      rawSaveId: c.req.param('id'),
      label: '护栏精修正文',
      drain: { kind: 'none' },
      abortCopilot: false,
      validate: (store, meta) => {
        const turn = store.getTurn(turnId);
        if (!turn) throw new SaveLifecycleHttpError('Turn not found', 404);
        const wp = openWorldPack(meta.worldPackId);
        const preset = presetEngine.resolveForSave(meta.presetId, {
          worldPackId: meta.worldPackId,
        })?.preset;
        if (!preset) throw new SaveLifecycleHttpError('Preset not found', 404);
        const scopedWp = filterWorldPackForScenario(
          { meta: wp.getMeta(), entities: wp.listEntities() },
          meta.scenarioId,
        );
        const allEntities = scopedWp.entities;
        const wpMeta = getSaveRuntimeWorldPackMeta(store, scopedWp.meta, allEntities, turn.id);
        const stateAtTurn = store.projectStateAt(turn.id, {
          meta: wpMeta,
          allEntities,
        });
        const currentRegion = resolveStickyCurrentRegion({
          currentLocation: stateAtTurn.world.location,
          currentWorldRegion: stateAtTurn.world.region,
          meta: wpMeta,
          allEntities,
          worldEntities: stateAtTurn.worldEntities,
        }).region;
        const constantEntities = collectAdmittedCriticConstantEntities({
          entities: allEntities,
          state: stateAtTurn,
          currentRegion,
          meta: wpMeta,
        });
        return { turn, preset, wpMeta, constantEntities };
      },
      run: async (store, meta, validated) => {
        const { turn, preset, wpMeta, constantEntities } = validated;
        const repaired = await repairProseWithCritic({
          meta: wpMeta,
          preset,
          presetEngine,
          proseText: turn.proseText,
          alerts: turn.guardrailAlerts,
          constantEntities,
        });
        const textRules = mergeTextRules(getGlobalTextRules(), preset.textRules, wpMeta.textRules);
        const cleanRepaired = applyTextRules(repaired, textRules, 'on_store');
        const origLen = turn.proseText.trim().length;
        const newLen = cleanRepaired.trim().length;
        if (newLen === 0) {
          return c.json({ error: '精修结果经净化后为空，已中止覆盖并完整保留原正文' }, 502);
        }
        if (origLen >= 300 && newLen < Math.max(80, Math.floor(origLen * 0.4))) {
          return c.json({ error: '精修返回正文疑似异常截断，已保留原正文与护栏告警' }, 502);
        }
        await lifecycle.drainTurnBeforeCommit(meta.id, turn.id);
        const updated = store.updateTurnProse(turn.id, cleanRepaired, { clearGuardrailAlerts: true });
        if (!updated) return c.json({ error: 'Turn not found' }, 404);
        taskEpoch.invalidateTurn(meta.id, turn.id, {
          proseBoundOnly: true,
          reason: 'turn_prose_repaired',
        });
        eventBus.publish({
          type: 'turn.edited',
          saveId: meta.id,
          turnId: turn.id,
          turnIndex: updated.turnIndex,
          payload: {
            source: 'repair',
            proseVersion: updated.proseVersion,
            contentRevision: store.getMeta().contentRevision,
          },
        });
        return c.json({ turn: updated, contentRevision: store.getMeta().contentRevision });
      },
    });
  });
}
