import type { EngineLifecycleEvent } from '../../shared/plugin-types.js';

export type EngineEventListener = (event: EngineLifecycleEvent) => void;

/**
 * 服务端真实生命周期事件总线：
 * - 仅承担只读通知与扩展业务触发，绝不承担数据一致性职责（P7）；
 * - 所有监听者异常均在总线内部隔离，绝不阻塞或拖垮主引擎；
 * - 单调递增 sequence 供 SSE 客户端与插件做事件顺序对账。
 */
export class EngineEventBus {
  private readonly listeners = new Set<EngineEventListener>();
  private sequence = 0;

  public subscribe(listener: EngineEventListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public publish(
    input: Omit<EngineLifecycleEvent, 'timestamp' | 'sequence'> & {
      timestamp?: number;
      sequence?: number;
    },
  ): EngineLifecycleEvent {
    this.sequence += 1;
    const event: EngineLifecycleEvent = {
      ...input,
      timestamp: input.timestamp ?? Date.now(),
      sequence: input.sequence ?? this.sequence,
    };
    if (event.sequence > this.sequence) {
      this.sequence = event.sequence;
    }
    for (const listener of [...this.listeners]) {
      try {
        listener(event);
      } catch (err) {
        try {
          console.warn(
            `[event-bus] listener failed for ${event.type}: ${err instanceof Error ? err.message : String(err)}`,
          );
        } catch {
          // never let logging break event publish
        }
      }
    }
    return event;
  }

  public getSequence(): number {
    return this.sequence;
  }

  public listenerCount(): number {
    return this.listeners.size;
  }

  public clear(): void {
    this.listeners.clear();
  }
}
