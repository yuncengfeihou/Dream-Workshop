import type { Context } from 'hono';
import { streamSSE } from 'hono/streaming';
import type { CopilotMessageRecord, CopilotPersona, SaveMeta } from '../../shared/types.js';
import { isCopilotPersona } from '../../shared/copilot-personas.js';
import { RevisionConflictError, type SaveStore } from '../db/save-store.js';
import { runCopilotTurn } from '../engine/copilot-chat.js';
import { log } from '../logger.js';
import type { CopilotRouteDeps } from './route-deps.js';

interface CopilotSseParams {
  saveId: string;
  topicId: string;
  question: string;
  history: CopilotMessageRecord[];
  persona: CopilotPersona;
  unlockHiddenLore: boolean;
  customRolePrompt?: string;
  deepPass0: boolean;
  expectedRevision?: number;
  userMessage?: CopilotMessageRecord | null;
  beforeStream?: (ctx: {
    store: SaveStore;
    meta: SaveMeta;
  }) => {
    question?: string;
    history?: CopilotMessageRecord[];
    expectedRevision?: number;
    userMessage?: CopilotMessageRecord | null;
  } | void;
}

function readCopilotPersona(raw: unknown): CopilotPersona {
  return isCopilotPersona(raw) ? raw : 'companion';
}

function readCustomPersonaPrompt(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const clean = raw.trim().slice(0, 2000);
  return clean || undefined;
}

function readCopilotQuestion(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim().slice(0, 4000) : '';
}

export function registerCopilotRoutes(deps: CopilotRouteDeps): void {
  const {
    app,
    openSave,
    openWorldPack,
    presetEngine,
    lifecycle,
    aftermathQueue,
    coordinator,
    copilotInFlight,
  } = deps;

  function registerCopilotStreamDone(
    saveId: string,
    controller: AbortController,
  ): { finish: () => void; unregister: () => void } {
    let resolveDone!: () => void;
    const done = new Promise<void>((resolve) => {
      resolveDone = resolve;
    });
    const unregister = coordinator.registerCopilotAbort(saveId, controller, done);
    return {
      finish: () => {
        resolveDone();
        unregister();
      },
      unregister,
    };
  }

  function rejectIfSaveBusy(c: Context, saveId: string): Response | null {
    if (!lifecycle.isBusy(saveId)) return null;
    return c.json(
      {
        error: `存档正在执行「${lifecycle.getActiveOperation(saveId) || '操作'}」，请稍候再操作外置大脑`,
        code: 'SAVE_BUSY',
      },
      409,
    );
  }

  async function respondCopilotSse(c: Context, params: CopilotSseParams): Promise<Response> {
    const inFlightKey = `${params.saveId}::${params.topicId}`;
    if (copilotInFlight.has(inFlightKey)) {
      return c.json({ error: '该话题正在生成回复，请稍候或先中止上一条' }, 409);
    }
    copilotInFlight.add(inFlightKey);
    const abortController = new AbortController();
    const streamEntry = registerCopilotStreamDone(params.saveId, abortController);
    let streamStarted = false;
    try {
      const store = openSave(params.saveId);
      const meta = store.getMeta();
      const wp = openWorldPack(meta.worldPackId);
      const prepared = params.beforeStream?.({ store, meta }) || {};
      const effectiveQuestion = prepared.question ?? params.question;
      const effectiveHistory = prepared.history ?? params.history;
      const effectiveExpectedRevision = prepared.expectedRevision ?? params.expectedRevision;
      const effectiveUserMessage =
        prepared.userMessage !== undefined ? prepared.userMessage : params.userMessage;

      return await streamSSE(c, async (stream) => {
        streamStarted = true;
        try {
          const abortRun = () => abortController.abort();
          if (c.req.raw.signal.aborted) abortRun();
          else c.req.raw.signal.addEventListener('abort', abortRun, { once: true });
          stream.onAbort(abortRun);

          let lastWrite: Promise<unknown> = Promise.resolve();
          const emit = (event: string, data: unknown): void => {
            if (abortController.signal.aborted) return;
            lastWrite = stream.writeSSE({ event, data: JSON.stringify(data) }).catch(() => undefined);
          };

          if (effectiveUserMessage) emit('user', { message: effectiveUserMessage });
          try {
            const result = await runCopilotTurn({
              saveStore: store,
              worldPack: wp,
              presetEngine,
              topicId: params.topicId,
              question: effectiveQuestion,
              history: effectiveHistory,
              persona: params.persona,
              unlockHiddenLore: params.unlockHiddenLore,
              customRolePrompt: params.customRolePrompt,
              deepPass0: params.deepPass0,
              expectedRevision: effectiveExpectedRevision,
              signal: abortController.signal,
              coordinator,
              aftermathQueue,
              onStatus: (stage) => emit('status', { stage }),
              onThinkingDelta: (text) => emit('thinking_delta', { text }),
              onDelta: (text) => emit('delta', { text }),
              onUsage: (usage, phase) => emit('usage', { ...usage, phase }),
            });
            emit('done', { message: result.assistantMessage, topic: result.topic });
            await lastWrite;
          } catch (err) {
            if (abortController.signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
              log.info('copilot.aborted', `外置大脑已中止 save=${params.saveId} topic=${params.topicId}`);
              return;
            }
            const message = err instanceof Error ? err.message : String(err);
            const errorMessage =
              (err as { copilotMessage?: CopilotMessageRecord | null }).copilotMessage || null;
            const isRevisionConflict = err instanceof RevisionConflictError;
            log.error('copilot.failed', `外置大脑回复失败 save=${params.saveId} topic=${params.topicId}：${message}`, err);
            emit('error', {
              message,
              errorMessage,
              ...(isRevisionConflict
                ? { code: 'REVISION_CONFLICT', currentRevision: err.currentRevision }
                : {}),
            });
            await lastWrite;
          }
        } finally {
          streamEntry.finish();
          copilotInFlight.delete(inFlightKey);
        }
      });
    } catch (err) {
      if (!streamStarted) {
        streamEntry.finish();
        copilotInFlight.delete(inFlightKey);
      }
      throw err;
    }
  }

  app.get('/api/saves/:id/copilot/topics', (c) => {
    const store = openSave(c.req.param('id'));
    return c.json({ topics: store.listCopilotTopics() });
  });

  app.post('/api/saves/:id/copilot/topics', async (c) => {
    const store = openSave(c.req.param('id'));
    const body = (await c.req.json().catch(() => ({}))) as { title?: unknown };
    const meta = store.getMeta();
    const busy = rejectIfSaveBusy(c, meta.id);
    if (busy) return busy;
    const topic = store.createCopilotTopic({
      title: body.title,
      anchorTurnId: meta.headTurnId,
    });
    return c.json({ topic }, 201);
  });

  app.patch('/api/saves/:id/copilot/topics/:topicId', async (c) => {
    const store = openSave(c.req.param('id'));
    const body = (await c.req.json().catch(() => ({}))) as { title?: unknown };
    const busy = rejectIfSaveBusy(c, store.getMeta().id);
    if (busy) return busy;
    const topic = store.renameCopilotTopic(c.req.param('topicId'), body.title);
    if (!topic) return c.json({ error: 'Topic not found' }, 404);
    return c.json({ topic });
  });

  app.delete('/api/saves/:id/copilot/topics/:topicId', (c) => {
    const store = openSave(c.req.param('id'));
    const meta = store.getMeta();
    const busy = rejectIfSaveBusy(c, meta.id);
    if (busy) return busy;
    const topicId = c.req.param('topicId');
    if (copilotInFlight.has(`${meta.id}::${topicId}`)) {
      return c.json({ error: '该话题正在生成回复，请先中止或等待完成' }, 409);
    }
    const deleted = store.deleteCopilotTopic(topicId);
    if (!deleted) return c.json({ error: 'Topic not found' }, 404);
    return c.json({ ok: true });
  });

  app.delete('/api/saves/:id/copilot/topics/:topicId/messages', (c) => {
    const store = openSave(c.req.param('id'));
    const meta = store.getMeta();
    const busy = rejectIfSaveBusy(c, meta.id);
    if (busy) return busy;
    const topicId = c.req.param('topicId');
    if (copilotInFlight.has(`${meta.id}::${topicId}`)) {
      return c.json({ error: '该话题正在生成回复，请先中止或等待完成' }, 409);
    }
    const deleted = store.clearCopilotMessages(topicId);
    return c.json({ ok: true, deleted });
  });

  app.get('/api/saves/:id/copilot/topics/:topicId/messages', (c) => {
    const store = openSave(c.req.param('id'));
    const topic = store.getCopilotTopic(c.req.param('topicId'));
    if (!topic) return c.json({ error: 'Topic not found' }, 404);
    return c.json({ topic, messages: store.listCopilotMessages(topic.id) });
  });

  app.delete('/api/saves/:id/copilot/messages/:messageId', (c) => {
    const store = openSave(c.req.param('id'));
    const meta = store.getMeta();
    const busy = rejectIfSaveBusy(c, meta.id);
    if (busy) return busy;
    const msg = store.getCopilotMessage(c.req.param('messageId'));
    if (!msg) return c.json({ error: 'Message not found' }, 404);
    if (copilotInFlight.has(`${meta.id}::${msg.topicId}`)) {
      return c.json({ error: '该话题正在生成回复，请先中止或等待完成' }, 409);
    }
    const deleted = store.deleteCopilotMessage(msg.id);
    if (!deleted) return c.json({ error: 'Message not found' }, 404);
    return c.json({ ok: true, message: deleted });
  });

  app.post('/api/saves/:id/copilot/chat', async (c) => {
    const store = openSave(c.req.param('id'));
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const topicId = String(body.topicId || '').trim();
    const topic = store.getCopilotTopic(topicId);
    if (!topic) return c.json({ error: 'Topic not found' }, 404);
    const question = readCopilotQuestion(body.question);
    if (!question) return c.json({ error: '请输入你的问题' }, 400);
    const meta = store.getMeta();
    const busy = rejectIfSaveBusy(c, meta.id);
    if (busy) return busy;
    const expectedRevision =
      typeof body.expectedRevision === 'number' && Number.isFinite(body.expectedRevision)
        ? Math.floor(body.expectedRevision)
        : undefined;
    if (expectedRevision !== undefined && meta.timelineRevision !== expectedRevision) {
      return c.json(
        {
          error: '时间线已变更，请先同步最新进度再提问',
          code: 'REVISION_CONFLICT',
          currentRevision: meta.timelineRevision,
        },
        409,
      );
    }
    if (copilotInFlight.has(`${meta.id}::${topicId}`)) {
      return c.json({ error: '该话题正在生成回复，请稍候或先中止上一条' }, 409);
    }
    return respondCopilotSse(c, {
      saveId: meta.id,
      topicId,
      question,
      history: [],
      persona: readCopilotPersona(body.persona),
      unlockHiddenLore: body.unlockHiddenLore === true,
      customRolePrompt: readCustomPersonaPrompt(body.customPersonaPrompt),
      deepPass0: body.deepPass0 !== false,
      expectedRevision: meta.timelineRevision,
      beforeStream: ({ store: s, meta: latestMeta }) => {
        const all = s.listCopilotMessages(topicId);
        const history = all.filter((m) => m.role !== 'error');
        const userMessage = s.appendCopilotMessage({
          topicId,
          anchorTurnId: latestMeta.headTurnId,
          role: 'user',
          content: question,
        });
        if (topic.title === '新话题' && !all.some((m) => m.role === 'user')) {
          s.renameCopilotTopic(topicId, question.slice(0, 24), latestMeta.headTurnId);
        }
        return {
          history,
          expectedRevision: latestMeta.timelineRevision,
          userMessage,
        };
      },
    });
  });

  app.post('/api/saves/:id/copilot/messages/:messageId/retry', async (c) => {
    const store = openSave(c.req.param('id'));
    const message = store.getCopilotMessage(c.req.param('messageId'));
    if (!message) return c.json({ error: 'Message not found' }, 404);
    if (message.role !== 'error') return c.json({ error: '仅失败消息支持重试' }, 400);
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const topic = store.getCopilotTopic(message.topicId);
    if (!topic) return c.json({ error: 'Topic not found' }, 404);
    const meta = store.getMeta();
    const saveId = meta.id;
    const busy = rejectIfSaveBusy(c, saveId);
    if (busy) return busy;
    const expectedRevision =
      typeof body.expectedRevision === 'number' && Number.isFinite(body.expectedRevision)
        ? Math.floor(body.expectedRevision)
        : undefined;
    if (expectedRevision !== undefined && meta.timelineRevision !== expectedRevision) {
      return c.json(
        {
          error: '时间线已变更，请先同步最新进度再重试',
          code: 'REVISION_CONFLICT',
          currentRevision: meta.timelineRevision,
        },
        409,
      );
    }
    if (copilotInFlight.has(`${saveId}::${message.topicId}`)) {
      return c.json({ error: '该话题正在生成回复，请稍候或先中止上一条' }, 409);
    }
    const preCheckList = store.listCopilotMessages(message.topicId).filter((m) => m.id !== message.id);
    let preLastUserIdx = -1;
    for (let i = preCheckList.length - 1; i >= 0; i -= 1) {
      if (preCheckList[i].role === 'user') {
        preLastUserIdx = i;
        break;
      }
    }
    if (preLastUserIdx < 0) return c.json({ error: '没有可重试的问题' }, 400);

    return respondCopilotSse(c, {
      saveId,
      topicId: message.topicId,
      question: preCheckList[preLastUserIdx].content,
      history: preCheckList.slice(0, preLastUserIdx).filter((m) => m.role !== 'error'),
      persona: readCopilotPersona(body.persona),
      unlockHiddenLore: body.unlockHiddenLore === true,
      customRolePrompt: readCustomPersonaPrompt(body.customPersonaPrompt),
      deepPass0: body.deepPass0 !== false,
      expectedRevision: meta.timelineRevision,
      beforeStream: ({ store: s, meta: latestMeta }) => {
        s.deleteCopilotMessage(message.id);
        const all = s.listCopilotMessages(message.topicId);
        let lastUserIdx = -1;
        for (let i = all.length - 1; i >= 0; i -= 1) {
          if (all[i].role === 'user') {
            lastUserIdx = i;
            break;
          }
        }
        if (lastUserIdx < 0) {
          throw new Error('没有可重试的问题');
        }
        const lastUser =
          s.updateCopilotMessage(all[lastUserIdx].id, {
            anchorTurnId: latestMeta.headTurnId,
          }) || all[lastUserIdx];
        return {
          question: lastUser.content,
          history: all.slice(0, lastUserIdx).filter((m) => m.role !== 'error'),
          expectedRevision: latestMeta.timelineRevision,
        };
      },
    });
  });

  app.post('/api/saves/:id/copilot/messages/:messageId/edit-resend', async (c) => {
    const store = openSave(c.req.param('id'));
    const message = store.getCopilotMessage(c.req.param('messageId'));
    if (!message) return c.json({ error: 'Message not found' }, 404);
    if (message.role !== 'user') return c.json({ error: '仅玩家提问支持编辑重发' }, 400);
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const question = readCopilotQuestion(body.question);
    if (!question) return c.json({ error: '请输入你的问题' }, 400);
    const meta = store.getMeta();
    const saveId = meta.id;
    const busy = rejectIfSaveBusy(c, saveId);
    if (busy) return busy;
    const expectedRevision =
      typeof body.expectedRevision === 'number' && Number.isFinite(body.expectedRevision)
        ? Math.floor(body.expectedRevision)
        : undefined;
    if (expectedRevision !== undefined && meta.timelineRevision !== expectedRevision) {
      return c.json(
        {
          error: '时间线已变更，请先同步最新进度再编辑重发',
          code: 'REVISION_CONFLICT',
          currentRevision: meta.timelineRevision,
        },
        409,
      );
    }
    if (copilotInFlight.has(`${saveId}::${message.topicId}`)) {
      return c.json({ error: '该话题正在生成回复，请稍候或先中止上一条' }, 409);
    }
    return respondCopilotSse(c, {
      saveId,
      topicId: message.topicId,
      question,
      history: [],
      persona: readCopilotPersona(body.persona),
      unlockHiddenLore: body.unlockHiddenLore === true,
      customRolePrompt: readCustomPersonaPrompt(body.customPersonaPrompt),
      deepPass0: body.deepPass0 !== false,
      expectedRevision: meta.timelineRevision,
      beforeStream: ({ store: s, meta: latestMeta }) => {
        const all = s.listCopilotMessages(message.topicId);
        const idx = all.findIndex((m) => m.id === message.id);
        const history = idx >= 0 ? all.slice(0, idx).filter((m) => m.role !== 'error') : [];
        const updated = s.updateCopilotMessage(message.id, {
          content: question,
          meta: null,
          anchorTurnId: latestMeta.headTurnId,
        })!;
        s.truncateCopilotMessagesAfter(message.topicId, message.id);
        return {
          history,
          expectedRevision: latestMeta.timelineRevision,
          userMessage: updated,
        };
      },
    });
  });
}
