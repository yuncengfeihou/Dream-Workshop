import type { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import type { EngineEventBus } from '../plugins/event-bus.js';

export interface EventsRouteDeps {
  app: Hono;
  eventBus: EngineEventBus;
  /** 心跳间隔（默认 15s；测试可注入较小值） */
  heartbeatMs?: number;
}

/**
 * 全局只读生命周期 SSE 订阅（GET /api/events/stream）：
 * - 使用 fetch + ReadableStream 可携带 Bearer Auth（前端 SDK 兼容）；
 * - 推送 turn.* / aftermath.* / attachment.* / timeline.* / plugin.* / save.* 事件与 ping 心跳；
 * - 仅承担只读通知，绝不承担数据一致性职责（P7）。
 */
export function registerEventRoutes(deps: EventsRouteDeps): void {
  const { app, eventBus } = deps;
  const heartbeatMs = Math.max(50, deps.heartbeatMs ?? 15_000);

  app.get('/api/events/stream', (c) => {
    return streamSSE(c, async (stream) => {
      if (c.req.raw.signal.aborted) return;
      let closed = false;
      let resolveDone: () => void = () => undefined;
      const done = new Promise<void>((resolve) => {
        resolveDone = resolve;
      });
      const close = () => {
        if (closed) return;
        closed = true;
        resolveDone();
      };
      const unsubscribe = eventBus.subscribe((event) => {
        if (closed) return;
        void stream
          .writeSSE({ event: event.type, data: JSON.stringify(event) })
          .catch(() => close());
      });
      const heartbeat = setInterval(() => {
        if (closed) return;
        void stream
          .writeSSE({
            event: 'ping',
            data: JSON.stringify({ timestamp: Date.now(), sequence: eventBus.getSequence() }),
          })
          .catch(() => close());
      }, heartbeatMs);
      const onAbort = () => close();
      stream.onAbort(onAbort);
      c.req.raw.signal.addEventListener('abort', onAbort, { once: true });
      try {
        await stream.writeSSE({
          event: 'connected',
          data: JSON.stringify({ ok: true, timestamp: Date.now(), sequence: eventBus.getSequence() }),
        });
        await done;
      } finally {
        clearInterval(heartbeat);
        unsubscribe();
        c.req.raw.signal.removeEventListener('abort', onAbort);
      }
    });
  });
}
