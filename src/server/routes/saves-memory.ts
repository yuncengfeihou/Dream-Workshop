import crypto from 'node:crypto';
import { z } from 'zod';
import type { FloorMemoryRecord, OpenLoopItem, PipelineNotice } from '../../shared/types.js';
import { mergeTextRules } from '../../shared/text-rules.js';
import { getEngineConfig, getGlobalTextRules } from '../config.js';
import { rebuildL2VolumeById } from '../engine/pass3-aftermath.js';
import { SaveLifecycleHttpError } from '../engine/save-lifecycle.js';
import { embedSingle, getLastEmbeddingError } from '../llm/embedding.js';
import type { SaveMemoryRouteDeps } from './route-deps.js';

const MAX_TRIGGER_AFTER_DAY = 36500;

function parseTriggerAfterDay(
  raw: unknown,
  allowNull: boolean,
): { ok: true; value: number | null | undefined } | { ok: false; error: string } {
  if (raw === undefined) return { ok: true, value: undefined };
  if (raw === null) return { ok: true, value: allowNull ? null : undefined };
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return { ok: false, error: 'triggerAfterDay 必须为 0–36500 之间的有限数字' };
  }
  const rounded = Math.round(raw);
  if (rounded < 0 || rounded > MAX_TRIGGER_AFTER_DAY) {
    return { ok: false, error: 'triggerAfterDay 必须在 0–36500 之间' };
  }
  return { ok: true, value: rounded };
}

export function registerSaveMemoryRoutes(deps: SaveMemoryRouteDeps): void {
  const { app, openSave, openWorldPack, lifecycle, presetEngine, projectCanonicalState } = deps;

  app.get('/api/saves/:id/memories', (c) => {
    const store = openSave(c.req.param('id'));
    const meta = store.getMeta();
    const q = c.req.query('q') || '';
    const arcTag = c.req.query('arcTag') || '';
    const entity = c.req.query('entity') || '';
    const res = store.listAllLineageFloorMemories(meta.headTurnId, { q, arcTag, entity });
    return c.json(res);
  });

  app.patch('/api/saves/:id/memories/:memoryId', async (c) => {
    const memoryId = c.req.param('memoryId');
    const body = (await c.req.json()) as Partial<FloorMemoryRecord>;
    return lifecycle.mutateContentInPlace({
      rawSaveId: c.req.param('id'),
      label: '修改记忆卡片',
      drain: { kind: 'save_idle' },
      abortCopilot: true,
      validate: (store) => {
        if (!store.getFloorMemoryById(memoryId)) {
          throw new SaveLifecycleHttpError('Memory not found', 404);
        }
      },
      run: async (store) => {
        const updated = store.patchFloorMemory(memoryId, body, { markAsUser: true });
        if (!updated) return c.json({ error: 'Memory not found' }, 404);

        const memSurface = [
          `[第${updated.turnIndex}回·${updated.eraDate}·${updated.location}]${updated.arcTag ? ` 〔事件弧:${updated.arcTag}〕` : ''} ${updated.summary}`,
          updated.presentEntities.length > 0 ? `在场：${updated.presentEntities.join('、')}` : '',
          updated.keyActions.length > 0
            ? `动作：${updated.keyActions.map((a) => `${a.actor}${a.target ? `→${a.target}` : ''}:${a.action}(${a.outcome})`).join('；')}`
            : '',
          updated.exactQuotes.length > 0
            ? `原话：${updated.exactQuotes.map((q) => `${q.speaker}“${q.quote}”`).join('；')}`
            : '',
          updated.commitments.length > 0 ? `承诺悬念：${updated.commitments.join('；')}` : '',
          updated.infoTransfers.length > 0
            ? `信息传递：${updated.infoTransfers.map((t) => `${t.from}→${t.to}:${t.content}`).join('；')}`
            : '',
          updated.notableDetails && updated.notableDetails.length > 0
            ? `微细节：${updated.notableDetails.join('；')}`
            : '',
          updated.privateNotes ? `私密算计：${updated.privateNotes}` : '',
        ]
          .filter(Boolean)
          .join(' ');

        const emb = await embedSingle(memSurface);
        if (emb) {
          if (!store.getFloorMemoryById(memoryId)) {
            return c.json({ error: 'Memory not found' }, 404);
          }
          const finalMem = store.patchFloorMemory(memoryId, {}, { embedding: emb, markAsUser: true }) || updated;
          return c.json({ memory: finalMem });
        }
        if (getEngineConfig().embedding.apiKey) {
          const notice: PipelineNotice = {
            id: `ntc_mem_${Date.now().toString(36)}`,
            level: 'warn',
            stage: '记忆纠错 · 向量更新',
            title: `第 ${updated.turnIndex} 回人工记忆已保存并锁定，但向量重算失败（暂保留旧向量）`,
            detail: getLastEmbeddingError() || undefined,
            turnId: updated.turnId,
            turnIndex: updated.turnIndex,
            createdAt: Date.now(),
          };
          return c.json({ memory: updated, notice });
        }
        return c.json({ memory: updated });
      },
    });
  });

  app.delete('/api/saves/:id/memories/:memoryId', (c) => {
    const memoryId = c.req.param('memoryId');
    const rawMode = c.req.query('mode');
    const mode: 'suppress' | 'purge' = rawMode === 'purge' ? 'purge' : 'suppress';
    return lifecycle.mutateContentInPlace({
      rawSaveId: c.req.param('id'),
      label: '删除记忆卡片',
      drain: { kind: 'save_idle' },
      abortCopilot: true,
      validate: (store) => {
        if (!store.getFloorMemoryById(memoryId)) {
          throw new SaveLifecycleHttpError('Memory not found', 404);
        }
      },
      run: (store) => {
        const ok = store.deleteFloorMemory(memoryId, mode);
        if (!ok) return c.json({ error: 'Memory not found' }, 404);
        return c.json({ ok: true, mode });
      },
    });
  });

  app.post('/api/saves/:id/open-loops', async (c) => {
    const body = (await c.req.json()) as Partial<OpenLoopItem>;
    if (!body.title?.trim()) return c.json({ error: '事项标题不能为空' }, 400);
    const triggerParsed = parseTriggerAfterDay(body.triggerAfterDay, false);
    if (!triggerParsed.ok) return c.json({ error: triggerParsed.error }, 400);
    const triggerAfterDay = triggerParsed.value === null ? undefined : triggerParsed.value;
    return lifecycle.mutateContentInPlace({
      rawSaveId: c.req.param('id'),
      label: '新增伏笔事项',
      drain: { kind: 'save_idle' },
      abortCopilot: true,
      run: (store, meta) => {
        const wp = openWorldPack(meta.worldPackId);
        const loopId = body.loopId?.trim() || `loop_${crypto.randomBytes(4).toString('hex')}`;
        const inserted = store.appendDomainEvents(meta.headTurnId, [
          {
            source: 'user_edit',
            payload: {
              type: 'OPEN_LOOP_UPSERTED',
              loopId,
              kind: body.kind || 'task',
              title: body.title!.trim(),
              detail: body.detail?.trim() || body.title!.trim(),
              owner: body.owner?.trim() || undefined,
              counterparty: body.counterparty?.trim() || undefined,
              dueHint: body.dueHint?.trim() || undefined,
              triggerAfterDay,
              exactQuote: body.exactQuote?.trim() || undefined,
              status: body.status || 'open',
              tensionStage: body.tensionStage,
              resolutionNote: body.resolutionNote?.trim() || undefined,
            },
          },
        ]);
        const state = projectCanonicalState(store, wp, meta.headTurnId);
        return c.json({ event: inserted[0], openLoops: state.openLoops, state }, 201);
      },
    });
  });

  app.patch('/api/saves/:id/open-loops/:loopId', async (c) => {
    const loopId = c.req.param('loopId');
    const body = (await c.req.json()) as Partial<Omit<OpenLoopItem, 'owner' | 'counterparty' | 'dueHint' | 'resolutionNote' | 'triggerAfterDay' | 'tensionStage' | 'exactQuote'>> & {
      owner?: string | null;
      counterparty?: string | null;
      dueHint?: string | null;
      resolutionNote?: string | null;
      triggerAfterDay?: number | null;
      tensionStage?: OpenLoopItem['tensionStage'] | null;
      exactQuote?: string | null;
    };
    const triggerParsed = parseTriggerAfterDay(body.triggerAfterDay, true);
    if (!triggerParsed.ok) return c.json({ error: triggerParsed.error }, 400);
    return lifecycle.mutateContentInPlace({
      rawSaveId: c.req.param('id'),
      label: '更新伏笔事项',
      drain: { kind: 'save_idle' },
      abortCopilot: true,
      run: (store, meta) => {
        const wp = openWorldPack(meta.worldPackId);
        const curState = projectCanonicalState(store, wp, meta.headTurnId);
        const existing = curState.openLoops.find((l) => l.loopId === loopId);
        if (!existing) return c.json({ error: `OpenLoop not found: ${loopId}` }, 404);

        const clearFields: Array<'owner' | 'counterparty' | 'dueHint' | 'resolutionNote' | 'triggerAfterDay' | 'tensionStage' | 'exactQuote'> = [];
        if (body.owner === null || body.owner?.trim() === '') clearFields.push('owner');
        if (body.counterparty === null || body.counterparty?.trim() === '') clearFields.push('counterparty');
        if (body.dueHint === null || body.dueHint?.trim() === '') clearFields.push('dueHint');
        if (body.resolutionNote === null || body.resolutionNote?.trim() === '') clearFields.push('resolutionNote');
        if (body.triggerAfterDay === null) clearFields.push('triggerAfterDay');
        if (body.tensionStage === null) clearFields.push('tensionStage');
        if (body.exactQuote === null || (typeof body.exactQuote === 'string' && body.exactQuote.trim() === '')) {
          clearFields.push('exactQuote');
        }

        const inserted = store.appendDomainEvents(meta.headTurnId, [
          {
            source: 'user_edit',
            payload: {
              type: 'OPEN_LOOP_UPSERTED',
              loopId,
              kind: body.kind ?? existing.kind,
              title: body.title !== undefined ? body.title.trim() || existing.title : existing.title,
              detail: body.detail !== undefined ? body.detail.trim() || existing.detail : existing.detail,
              owner: body.owner !== undefined ? body.owner?.trim() || undefined : existing.owner,
              counterparty:
                body.counterparty !== undefined ? body.counterparty?.trim() || undefined : existing.counterparty,
              dueHint: body.dueHint !== undefined ? body.dueHint?.trim() || undefined : existing.dueHint,
              triggerAfterDay:
                triggerParsed.value === null
                  ? undefined
                  : triggerParsed.value !== undefined
                    ? triggerParsed.value
                    : existing.triggerAfterDay,
              exactQuote:
                body.exactQuote === null
                  ? undefined
                  : body.exactQuote !== undefined
                    ? body.exactQuote.trim() || undefined
                    : existing.exactQuote,
              status: body.status ?? existing.status,
              tensionStage: body.tensionStage === null ? undefined : body.tensionStage ?? existing.tensionStage,
              resolutionNote:
                body.resolutionNote !== undefined ? body.resolutionNote?.trim() || undefined : existing.resolutionNote,
              ...(clearFields.length > 0 ? { clearFields } : {}),
            },
          },
        ]);
        const state = projectCanonicalState(store, wp, meta.headTurnId);
        return c.json({ event: inserted[0], openLoops: state.openLoops, state });
      },
    });
  });

  app.patch('/api/saves/:id/volumes/:volumeId', async (c) => {
    const volumeId = c.req.param('volumeId');
    const parsed = z.object({
      title: z.string().trim().min(1, '卷宗标题不能为空').max(120),
      summaryText: z.string().trim().min(20, '卷宗摘要至少 20 字').max(20000),
    }).safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message || '卷宗参数无效' }, 400);
    }
    return lifecycle.mutateContentInPlace({
      rawSaveId: c.req.param('id'),
      label: '编辑阶段卷宗',
      drain: { kind: 'save_idle' },
      abortCopilot: true,
      validate: (store) => {
        if (!store.getL2VolumeById(volumeId)) {
          throw new SaveLifecycleHttpError(`L2 Volume not found: ${volumeId}`, 404);
        }
      },
      run: (store) => {
        const volume = store.updateL2Volume(volumeId, parsed.data);
        return c.json({ ok: true, volume });
      },
    });
  });

  app.post('/api/saves/:id/volumes/:volumeId/rebuild', async (c) => {
    const volumeId = c.req.param('volumeId');
    return lifecycle.mutateContentInPlace({
      rawSaveId: c.req.param('id'),
      label: '重建阶段卷宗',
      drain: { kind: 'save_idle' },
      abortCopilot: true,
      validate: (store) => {
        if (!store.getL2VolumeById(volumeId)) {
          throw new SaveLifecycleHttpError(`L2 Volume not found: ${volumeId}`, 404);
        }
      },
      run: async (store, meta) => {
        const wpMeta = openWorldPack(meta.worldPackId).getMeta();
        const preset = presetEngine.resolveForSave(meta.presetId, {
          worldPackId: meta.worldPackId,
        })?.preset;
        const textRules = mergeTextRules(getGlobalTextRules(), preset?.textRules, wpMeta.textRules);
        const volume = await rebuildL2VolumeById({
          saveStore: store,
          volumeId,
          textRules,
          signal: c.req.raw.signal,
        });
        return c.json({ ok: true, volume });
      },
    });
  });
}
