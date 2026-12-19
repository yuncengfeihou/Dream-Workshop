import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { EngineLifecycleEvent } from '../../shared/plugin-types.js';

/**
 * 唯一共享 Plugin Host 子进程（host_process 模式）与 in_process 模式共用的核心协议实现。
 * 子进程只通过白名单环境变量启动，.env 密钥与 DF_ACCESS_TOKEN 永不出主进程；
 * 插件 server.mjs 仅能通过 DreamForgeServerSdk 访问主进程代理的受限能力。
 */

export type HostLogLevel = 'info' | 'warn' | 'error';

export type HostMessageToParent =
  | { kind: 'ready' }
  | { kind: 'pong'; id: number }
  | { kind: 'rpc_call'; requestId: number; pluginId: string; method: string; params: unknown }
  | { kind: 'rpc_stream'; requestId: number; pluginId: string; chunk: { type: 'text' | 'thinking'; text: string } }
  | {
      kind: 'action_result';
      requestId: number;
      pluginId: string;
      ok: boolean;
      result?: unknown;
      error?: string;
      errorCode?: string;
      errorStatus?: number;
    }
  | {
      kind: 'activation_result';
      requestId: number;
      pluginId: string;
      ok: boolean;
      error?: string;
    }
  | { kind: 'log'; pluginId: string; level: HostLogLevel; message: string; meta?: unknown }
  | { kind: 'plugin_error'; pluginId?: string; message: string };

export type HostMessageFromParent =
  | {
      kind: 'activate';
      requestId: number;
      pluginId: string;
      serverEntryPath: string;
      pluginDir: string;
      dataDir: string;
      settings: Record<string, unknown>;
      reloadNonce: number;
    }
  | { kind: 'deactivate'; requestId: number; pluginId: string }
  | { kind: 'update_settings'; pluginId: string; settings: Record<string, unknown> }
  | { kind: 'ping'; id: number }
  | { kind: 'action'; requestId: number; pluginId: string; actionName: string; args: unknown }
  | {
      kind: 'rpc_result';
      requestId: number;
      ok: boolean;
      result?: unknown;
      error?: string;
      errorCode?: string;
      errorStatus?: number;
    }
  | {
      kind: 'rpc_stream';
      requestId: number;
      chunk: { type: 'text' | 'thinking'; text: string };
    }
  | { kind: 'event'; event: EngineLifecycleEvent }
  | { kind: 'shutdown' };

export type HostPostFn = (message: HostMessageToParent) => void;

interface LoadedPlugin {
  pluginId: string;
  pluginDir: string;
  dataDir: string;
  settings: Record<string, unknown>;
  sdk: DreamForgeServerSdkLike;
  actions: Map<string, (args: unknown, sdk: DreamForgeServerSdkLike) => unknown>;
  listeners: Map<string, Array<(event: EngineLifecycleEvent) => unknown>>;
  deactivate?: (sdk: DreamForgeServerSdkLike) => unknown;
  cleanup?: () => void;
}

export interface DreamForgeServerSdkLike {
  pluginId: string;
  pluginDir: string;
  dataDir: string;
  log: {
    info: (message: string, meta?: unknown) => void;
    warn: (message: string, meta?: unknown) => void;
    error: (message: string, meta?: unknown) => void;
  };
  settings: Record<string, unknown>;
  actions: {
    register: (name: string, handler: (args: unknown, sdk: DreamForgeServerSdkLike) => unknown) => void;
  };
  events: {
    on: (
      type: string,
      handler: (event: EngineLifecycleEvent) => unknown,
    ) => () => void;
  };
  saves: {
    list: () => Promise<unknown>;
    getMeta: (saveId: string) => Promise<unknown>;
    getTurns: (saveId: string, options?: { limit?: number }) => Promise<unknown>;
    getTurn: (saveId: string, turnId: string) => Promise<unknown>;
    getState: (saveId: string, turnId?: string) => Promise<unknown>;
    getPluginStates: (
      saveId: string,
      options?: { turnId?: string; allPlugins?: boolean },
    ) => Promise<unknown>;
    getAttachments: (
      saveId: string,
      options?: { turnId?: string; allPlugins?: boolean },
    ) => Promise<unknown>;
    kv: {
      get: (saveId: string, key: string) => Promise<unknown>;
      getAll: (saveId: string) => Promise<unknown>;
      set: (saveId: string, key: string, value: unknown) => Promise<unknown>;
      delete: (saveId: string, key: string) => Promise<unknown>;
    };
  };
  worldpacks: {
    list: () => Promise<unknown>;
    getMeta: (worldPackId: string) => Promise<unknown>;
    getEntities: (worldPackId: string) => Promise<unknown>;
    getOpenings: (worldPackId: string) => Promise<unknown>;
  };
  llm: {
    generate: (params: Record<string, unknown>) => Promise<unknown>;
    generateJSON: (params: Record<string, unknown>) => Promise<unknown>;
    stream: (
      params: Record<string, unknown>,
      handlers?: {
        onText?: (delta: string) => void;
        onThinking?: (delta: string) => void;
      },
    ) => Promise<unknown>;
  };
  tasks: {
    createToken: (params: Record<string, unknown>) => Promise<string>;
    isTokenValid: (token: string, expected?: Record<string, unknown>) => Promise<boolean>;
  };
  turn: {
    attach: (params: Record<string, unknown>) => Promise<unknown>;
    deleteAttachment: (params: Record<string, unknown>) => Promise<unknown>;
    applyHeadStateOps: (params: Record<string, unknown>) => Promise<unknown>;
  };
  pushToClient: (payload: unknown) => Promise<unknown>;
}

interface PendingRpc {
  resolve: (value: unknown) => void;
  reject: (err: Error & { code?: string; status?: number }) => void;
}

function createSdkError(message: string, code?: string, status?: number): Error & { code?: string; status?: number } {
  const err = new Error(message) as Error & { code?: string; status?: number };
  if (code) err.code = code;
  if (status !== undefined) err.status = status;
  return err;
}

export class PluginHostCore {
  private readonly plugins = new Map<string, LoadedPlugin>();
  private readonly pendingRpc = new Map<number, PendingRpc>();
  private readonly pendingStreams = new Map<
    number,
    { onText?: (delta: string) => void; onThinking?: (delta: string) => void }
  >();
  private rpcSeq = 0;
  private activationSeq = 0;
  private readonly activationTokens = new Map<string, number>();

  constructor(private readonly post: HostPostFn) {}

  public getLoadedIds(): string[] {
    return [...this.plugins.keys()];
  }

  private callParent(method: string, pluginId: string, params: unknown): Promise<unknown> {
    this.rpcSeq += 1;
    const requestId = this.rpcSeq;
    return new Promise((resolve, reject) => {
      this.pendingRpc.set(requestId, { resolve, reject });
      try {
        this.post({ kind: 'rpc_call', requestId, pluginId, method, params });
      } catch (err) {
        this.pendingRpc.delete(requestId);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  private buildSdk(
    pluginId: string,
    pluginDir: string,
    dataDir: string,
    settings: Record<string, unknown>,
    actions: Map<string, (args: unknown, sdk: DreamForgeServerSdkLike) => unknown>,
    listeners: Map<string, Array<(event: EngineLifecycleEvent) => unknown>>,
  ): DreamForgeServerSdkLike {
    const sdk: DreamForgeServerSdkLike = {
      pluginId,
      pluginDir,
      dataDir,
      log: {
        info: (message, meta) => {
          this.post({ kind: 'log', pluginId, level: 'info', message: String(message), meta });
        },
        warn: (message, meta) => {
          this.post({ kind: 'log', pluginId, level: 'warn', message: String(message), meta });
        },
        error: (message, meta) => {
          this.post({ kind: 'log', pluginId, level: 'error', message: String(message), meta });
        },
      },
      settings,
      actions: {
        register: (name, handler) => {
          if (typeof name !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/.test(name)) {
            throw new Error(`非法 action 名称：${String(name)}`);
          }
          if (typeof handler !== 'function') {
            throw new Error(`action ${name} 的 handler 必须为函数`);
          }
          actions.set(name, handler);
        },
      },
      events: {
        on: (type, handler) => {
          if (typeof type !== 'string' || !type.trim()) {
            throw new Error('events.on 的 type 必须为非空字符串');
          }
          if (typeof handler !== 'function') {
            throw new Error('events.on 的 handler 必须为函数');
          }
          const list = listeners.get(type) || [];
          list.push(handler);
          listeners.set(type, list);
          return () => {
            const cur = listeners.get(type);
            if (!cur) return;
            const idx = cur.indexOf(handler);
            if (idx >= 0) cur.splice(idx, 1);
          };
        },
      },
      saves: {
        list: () => this.callParent('saves.list', pluginId, {}),
        getMeta: (saveId) => this.callParent('saves.getMeta', pluginId, { saveId }),
        getTurns: (saveId, options) =>
          this.callParent('saves.getTurns', pluginId, { saveId, ...(options || {}) }),
        getTurn: (saveId, turnId) =>
          this.callParent('saves.getTurn', pluginId, { saveId, turnId }),
        getState: (saveId, turnId) =>
          this.callParent('saves.getState', pluginId, { saveId, ...(turnId ? { turnId } : {}) }),
        getPluginStates: (saveId, options) =>
          this.callParent('saves.getPluginStates', pluginId, { saveId, ...(options || {}) }),
        getAttachments: (saveId, options) =>
          this.callParent('saves.getAttachments', pluginId, { saveId, ...(options || {}) }),
        kv: {
          get: (saveId, key) => this.callParent('saves.kvGet', pluginId, { saveId, key }),
          getAll: (saveId) => this.callParent('saves.kvGetAll', pluginId, { saveId }),
          set: (saveId, key, value) =>
            this.callParent('saves.kvSet', pluginId, { saveId, key, value }),
          delete: (saveId, key) => this.callParent('saves.kvDelete', pluginId, { saveId, key }),
        },
      },
      worldpacks: {
        list: () => this.callParent('worldpacks.list', pluginId, {}),
        getMeta: (worldPackId) =>
          this.callParent('worldpacks.getMeta', pluginId, { worldPackId }),
        getEntities: (worldPackId) =>
          this.callParent('worldpacks.getEntities', pluginId, { worldPackId }),
        getOpenings: (worldPackId) =>
          this.callParent('worldpacks.getOpenings', pluginId, { worldPackId }),
      },
      llm: {
        generate: (params) => this.callParent('llm.generate', pluginId, params),
        generateJSON: (params) => this.callParent('llm.generateJSON', pluginId, params),
        stream: (params, handlers) => {
          this.rpcSeq += 1;
          const requestId = this.rpcSeq;
          if (handlers) this.pendingStreams.set(requestId, handlers);
          return new Promise((resolve, reject) => {
            this.pendingRpc.set(requestId, {
              resolve: (value) => {
                this.pendingStreams.delete(requestId);
                resolve(value);
              },
              reject: (err) => {
                this.pendingStreams.delete(requestId);
                reject(err);
              },
            });
            try {
              this.post({
                kind: 'rpc_call',
                requestId,
                pluginId,
                method: 'llm.stream',
                params: params || {},
              });
            } catch (err) {
              this.pendingRpc.delete(requestId);
              this.pendingStreams.delete(requestId);
              reject(err instanceof Error ? err : new Error(String(err)));
            }
          });
        },
      },
      tasks: {
        createToken: async (params) => {
          const res = await this.callParent('tasks.createToken', pluginId, params || {});
          return String((res as { token?: string })?.token || '');
        },
        isTokenValid: async (token, expected) => {
          const res = await this.callParent('tasks.isTokenValid', pluginId, {
            token,
            ...(expected || {}),
          });
          return Boolean((res as { valid?: boolean })?.valid);
        },
      },
      turn: {
        attach: (params) =>
          this.callParent('turn.attach', pluginId, params).catch((err) => ({
            ok: false,
            code: (err as { code?: string })?.code || 'ATTACH_FAILED',
            error: err instanceof Error ? err.message : String(err),
          })),
        deleteAttachment: (params) =>
          this.callParent('turn.deleteAttachment', pluginId, params).catch((err) => ({
            ok: false,
            code: (err as { code?: string })?.code || 'DELETE_FAILED',
            error: err instanceof Error ? err.message : String(err),
          })),
        applyHeadStateOps: (params) =>
          this.callParent('turn.applyHeadStateOps', pluginId, params),
      },
      pushToClient: (payload) => this.callParent('pushToClient', pluginId, payload),
    };
    return sdk;
  }

  public handleMessage(message: HostMessageFromParent): void {
    if (!message || typeof message !== 'object') return;
    switch (message.kind) {
      case 'ping':
        this.post({ kind: 'pong', id: message.id });
        return;
      case 'rpc_result': {
        const pending = this.pendingRpc.get(message.requestId);
        if (!pending) return;
        this.pendingRpc.delete(message.requestId);
        if (message.ok) {
          pending.resolve(message.result);
        } else {
          pending.reject(createSdkError(message.error || 'RPC failed', message.errorCode, message.errorStatus));
        }
        return;
      }
      case 'rpc_stream': {
        const handlers = this.pendingStreams.get(message.requestId);
        if (!handlers) return;
        if (message.chunk?.type === 'thinking') handlers.onThinking?.(String(message.chunk.text || ''));
        else handlers.onText?.(String(message.chunk?.text || ''));
        return;
      }
      case 'activate':
        void this.activatePlugin(message);
        return;
      case 'deactivate':
        void this.deactivatePlugin(message.pluginId, message.requestId);
        return;
      case 'update_settings': {
        const loaded = this.plugins.get(message.pluginId);
        if (!loaded) return;
        for (const key of Object.keys(loaded.settings)) delete loaded.settings[key];
        Object.assign(loaded.settings, message.settings || {});
        return;
      }
      case 'action':
        void this.runAction(message);
        return;
      case 'event':
        this.dispatchEvent(message.event);
        return;
      case 'shutdown':
        void this.shutdown();
        return;
      default:
        return;
    }
  }

  private async activatePlugin(message: Extract<HostMessageFromParent, { kind: 'activate' }>): Promise<void> {
    const { pluginId, serverEntryPath, pluginDir, dataDir, settings, reloadNonce, requestId } = message;
    const activationToken = ++this.activationSeq;
    this.activationTokens.set(pluginId, activationToken);
    try {
      if (this.plugins.has(pluginId)) {
        await this.deactivatePluginInternal(pluginId);
      }
      const moduleUrl = `${pathToFileURL(serverEntryPath).href}?v=${reloadNonce}_${Date.now()}`;
      const imported = (await import(/* @vite-ignore */ moduleUrl)) as Record<string, unknown>;
      if (this.activationTokens.get(pluginId) !== activationToken) {
        this.post({ kind: 'activation_result', requestId, pluginId, ok: false, error: '插件激活已取消' });
        return;
      }
      const actions = new Map<string, (args: unknown, sdk: DreamForgeServerSdkLike) => unknown>();
      const listeners = new Map<string, Array<(event: EngineLifecycleEvent) => unknown>>();
      const settingsObj: Record<string, unknown> = { ...(settings || {}) };
      const sdk = this.buildSdk(pluginId, pluginDir, dataDir, settingsObj, actions, listeners);
      const activateFn = imported.activate ?? imported.default;
      let deactivateFn: ((sdk: DreamForgeServerSdkLike) => unknown) | undefined;
      let cleanupFn: (() => void) | undefined;
      if (typeof activateFn === 'function') {
        const result = await (activateFn as (sdk: DreamForgeServerSdkLike) => unknown)(sdk);
        if (typeof result === 'function') cleanupFn = result as () => void;
      }
      if (typeof imported.deactivate === 'function') {
        deactivateFn = imported.deactivate as (sdk: DreamForgeServerSdkLike) => unknown;
      }
      if (this.activationTokens.get(pluginId) !== activationToken) {
        try {
          cleanupFn?.();
        } catch {
          // 激活已取消，清理失败不影响宿主
        }
        if (deactivateFn) {
          try {
            await deactivateFn(sdk);
          } catch {
            // 激活已取消，清理失败不影响宿主
          }
        }
        this.post({ kind: 'activation_result', requestId, pluginId, ok: false, error: '插件激活已取消' });
        return;
      }
      this.plugins.set(pluginId, {
        pluginId,
        pluginDir,
        dataDir,
        settings: settingsObj,
        sdk,
        actions,
        listeners,
        deactivate: deactivateFn,
        ...(cleanupFn ? { cleanup: cleanupFn } : {}),
      });
      this.post({ kind: 'activation_result', requestId, pluginId, ok: true });
    } catch (err) {
      this.post({
        kind: 'activation_result',
        requestId,
        pluginId,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  private async deactivatePluginInternal(pluginId: string): Promise<void> {
    const loaded = this.plugins.get(pluginId);
    if (!loaded) return;
    this.plugins.delete(pluginId);
    try {
      if (loaded.deactivate) {
        await loaded.deactivate(loaded.sdk);
      }
    } catch (err) {
      this.post({
        kind: 'plugin_error',
        pluginId,
        message: `deactivate 失败：${err instanceof Error ? err.message : String(err)}`,
      });
    }
    try {
      loaded.cleanup?.();
    } catch (err) {
      this.post({
        kind: 'plugin_error',
        pluginId,
        message: `activate 返回的清理函数执行失败：${err instanceof Error ? err.message : String(err)}`,
      });
    }
  }

  private async deactivatePlugin(pluginId: string, requestId?: number): Promise<void> {
    // 取消同插件仍在途的激活流程（如父进程激活超时后发来的 deactivate）
    this.activationTokens.delete(pluginId);
    await this.deactivatePluginInternal(pluginId);
    if (requestId !== undefined) {
      this.post({ kind: 'activation_result', requestId, pluginId, ok: true });
    }
  }

  private async runAction(message: Extract<HostMessageFromParent, { kind: 'action' }>): Promise<void> {
    const { requestId, pluginId, actionName, args } = message;
    const loaded = this.plugins.get(pluginId);
    if (!loaded) {
      this.post({
        kind: 'action_result',
        requestId,
        pluginId,
        ok: false,
        error: `插件未激活：${pluginId}`,
        errorCode: 'PLUGIN_NOT_ACTIVE',
      });
      return;
    }
    const handler = loaded.actions.get(actionName);
    if (!handler) {
      this.post({
        kind: 'action_result',
        requestId,
        pluginId,
        ok: false,
        error: `未注册 action：${actionName}`,
        errorCode: 'ACTION_NOT_FOUND',
      });
      return;
    }
    try {
      const result = await handler(args, loaded.sdk);
      this.post({ kind: 'action_result', requestId, pluginId, ok: true, result });
    } catch (err) {
      const e = err as Error & { code?: string; status?: number };
      this.post({
        kind: 'action_result',
        requestId,
        pluginId,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
        ...(e?.code ? { errorCode: String(e.code) } : {}),
        ...(typeof e?.status === 'number' ? { errorStatus: e.status } : {}),
      });
    }
  }

  private dispatchEvent(event: EngineLifecycleEvent): void {
    for (const loaded of this.plugins.values()) {
      const handlers = [
        ...(loaded.listeners.get(event.type) || []),
        ...(loaded.listeners.get('*') || []),
      ];
      for (const handler of handlers) {
        try {
          const result = handler(event);
          if (result && typeof (result as Promise<unknown>).then === 'function') {
            void (result as Promise<unknown>).catch((err) => {
              this.post({
                kind: 'plugin_error',
                pluginId: loaded.pluginId,
                message: `事件监听器异常：${err instanceof Error ? err.message : String(err)}`,
              });
            });
          }
        } catch (err) {
          this.post({
            kind: 'plugin_error',
            pluginId: loaded.pluginId,
            message: `事件监听器异常：${err instanceof Error ? err.message : String(err)}`,
          });
        }
      }
    }
  }

  public async shutdown(): Promise<void> {
    // 取消所有仍在途的激活，防止 shutdown 完成后插件才被写入 this.plugins
    this.activationTokens.clear();
    const ids = [...this.plugins.keys()];
    for (const id of ids) {
      await this.deactivatePluginInternal(id);
    }
  }
}

function startWorkerChild(): void {
  const post: HostPostFn = (message) => {
    // 通道已关闭时必须抛出，让 callParent 能拒绝 pendingRpc，而不是永久挂起
    if (!process.send) throw new Error('parent channel closed');
    process.send(message);
  };
  const core = new PluginHostCore(post);
  process.on('message', (message) => {
    core.handleMessage(message as HostMessageFromParent);
  });
  process.on('disconnect', () => {
    void core.shutdown().finally(() => process.exit(0));
  });
  process.on('uncaughtException', (err) => {
    try {
      process.stderr.write(`[plugin-host] uncaughtException: ${err?.stack || err}\n`);
    } catch {
      // ignore stderr failure
    }
    process.exit(1);
  });
  process.on('unhandledRejection', (reason) => {
    try {
      process.stderr.write(`[plugin-host] unhandledRejection: ${String(reason)}\n`);
    } catch {
      // ignore
    }
    process.exit(1);
  });
  post({ kind: 'ready' });
}

const thisFile = fileURLToPath(import.meta.url);
const invoked = process.argv[1] ? path.resolve(process.argv[1]) : '';
if (invoked && invoked.toLowerCase() === path.resolve(thisFile).toLowerCase()) {
  startWorkerChild();
}
