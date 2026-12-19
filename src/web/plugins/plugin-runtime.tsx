import React, {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  api,
  subscribeGlobalEvents,
} from '../api.js';
import {
  buildPluginIntentFromSdkInput,
  type PluginDirectIntentInput,
} from '../draft-submit.js';
import type {
  ActionPluginStateOpCore,
  EngineLifecycleEvent,
  PluginHostStatus,
  PluginSlotMountHandle,
  PluginStagedPayloadSnapshot,
  PluginStageTurnPayloadPatch,
  PluginSummary,
  ProjectedPluginState,
  TurnAttachmentRecord,
} from '../../shared/plugin-types.js';
import type { LiveWorldState } from '../../shared/types.js';

export type PluginSlotType = 'turn_footer' | 'floating_panel' | 'sidebar_tab' | 'action_popover';

export type PluginSlotRenderer = (
  container: ShadowRoot,
  ctx: unknown,
) => void | (() => void) | PluginSlotMountHandle;

export interface PluginRuntimeSnapshot {
  saveId: string | null;
  saveTitle: string;
  headTurnId: string | null;
  headTurnIndex: number | null;
  timelineRevision: number | null;
  contentRevision: number | null;
  attachmentRevision: number | null;
  streaming: boolean;
  aftermathPending: boolean;
  state?: LiveWorldState | null;
  worldPackMetaId?: string | null;
  worldPackTitle?: string;
  totalTurns?: number;
  pluginStates: ProjectedPluginState[];
  attachments: TurnAttachmentRecord[];
}

export interface PluginFloatingPanelController {
  open: (key: string) => boolean;
  close: (key: string) => boolean;
  toggle: (key: string) => boolean;
}

export interface PluginRuntimeHostBridge {
  stageTurnPayload: (
    pluginId: string,
    pluginTitle: string,
    patch: PluginStageTurnPayloadPatch,
  ) => Promise<{ ok: boolean; error?: string }>;
  submitAction: (
    pluginId: string,
    intent: PluginDirectIntentInput,
  ) => Promise<{ ok: boolean; error?: string }>;
  fillInput: (text: string) => { ok: boolean; error?: string };
}

interface ExternalHooks {
  snapshot: PluginRuntimeSnapshot;
  onNotify?: (message: string, tone?: string) => void;
  onRefreshActiveSave?: () => void;
}

interface LoadedClientEntry {
  plugin: PluginSummary;
  dispose?: () => void;
}

interface PluginClientListener {
  id: number;
  handler: (event: EngineLifecycleEvent) => unknown;
}

const EMPTY_SNAPSHOT: PluginRuntimeSnapshot = {
  saveId: null,
  saveTitle: '',
  headTurnId: null,
  headTurnIndex: null,
  timelineRevision: null,
  contentRevision: null,
  attachmentRevision: null,
  streaming: false,
  aftermathPending: false,
  worldPackTitle: '',
  pluginStates: [],
  attachments: [],
};

export function isSafeModeEnabled(search?: string): boolean {
  try {
    const raw = search ?? (typeof window !== 'undefined' ? window.location.search : '');
    const params = new URLSearchParams(raw || '');
    const val = params.get('safeMode');
    return val === '1' || val === 'true';
  } catch {
    return false;
  }
}

export function buildSafeModeExitUrl(search?: string): string {
  try {
    const raw = search ?? (typeof window !== 'undefined' ? window.location.search : '');
    const params = new URLSearchParams(raw || '');
    params.delete('safeMode');
    const qs = params.toString();
    return `${typeof window !== 'undefined' ? window.location.pathname : '/'}${qs ? `?${qs}` : ''}`;
  } catch {
    return '/';
  }
}

/**
 * 前端应用插件运行时（无任何浏览器业务存储，切档仅靠快照刷新与运行时内存）：
 * - ?safeMode=1 时紧急跳过全部应用插件 client.mjs 加载；
 * - 订阅 /api/events/stream（fetch + ReadableStream，断线指数退避重连）；
 * - 动态 import('/api/plugins/:id/client?v=' + reloadNonce) 并隔离卸载旧版本。
 */
export class PluginClientRuntime {
  public readonly safeMode: boolean;
  private plugins: PluginSummary[] = [];
  private hostStatus: PluginHostStatus | null = null;
  private loaded = new Map<string, LoadedClientEntry>();
  private slots = new Map<string, Map<PluginSlotType, Map<string, PluginSlotRenderer>>>();
  private listeners = new Map<string, Map<string, PluginClientListener[]>>();
  private snapshotListeners = new Map<string, Set<(snapshot: PluginRuntimeSnapshot) => void>>();
  private stagedPayloads: Record<string, PluginStagedPayloadSnapshot> = {};
  private lastStagedSerialized = '{}';
  private floatingController: PluginFloatingPanelController | null = null;
  private listenerSeq = 0;
  private hooks: ExternalHooks = { snapshot: EMPTY_SNAPSHOT };
  private hostBridge: PluginRuntimeHostBridge | null = null;
  private changeListeners = new Set<() => void>();
  private sseClose: (() => void) | null = null;
  private refreshPluginsTimer: number | null = null;
  private refreshSaveTimer: number | null = null;
  private disposed = false;
  private lifecycleGen = 0;
  private syncSeq = 0;
  private refreshSeq = 0;
  private loadingClients = new Map<string, Promise<void>>();
  private loadErrors = new Map<string, string>();

  constructor(options?: { safeMode?: boolean; search?: string }) {
    this.safeMode = options?.safeMode ?? isSafeModeEnabled(options?.search);
  }

  public onChange(listener: () => void): () => void {
    this.changeListeners.add(listener);
    return () => this.changeListeners.delete(listener);
  }

  private emitChange(): void {
    for (const listener of [...this.changeListeners]) {
      try {
        listener();
      } catch {
        // ignore subscriber error
      }
    }
  }

  public setHooks(hooks: ExternalHooks): void {
    this.hooks = hooks;
  }

  public getSnapshot(): PluginRuntimeSnapshot {
    return { ...this.hooks.snapshot };
  }

  public notifySnapshotChanged(): void {
    const snap = this.getSnapshot();
    for (const [pluginId, set] of [...this.snapshotListeners.entries()]) {
      for (const listener of [...set]) {
        try {
          listener(snap);
        } catch (err) {
          console.warn(`[plugin-runtime] ${pluginId} 快照订阅异常：${String(err)}`);
        }
      }
    }
  }

  public setStagedPayloads(map: Record<string, PluginStagedPayloadSnapshot>): void {
    const next = map && typeof map === 'object' ? map : {};
    let serialized = '{}';
    try {
      serialized = JSON.stringify(next);
    } catch {
      serialized = '{}';
    }
    if (serialized === this.lastStagedSerialized) return;
    this.lastStagedSerialized = serialized;
    this.stagedPayloads = { ...next };
    this.notifySnapshotChanged();
  }

  public getStagedPayloadForPlugin(pluginId: string): PluginStagedPayloadSnapshot | null {
    return this.stagedPayloads[pluginId] ?? null;
  }

  public registerFloatingPanelController(ctrl: PluginFloatingPanelController): () => void {
    this.floatingController = ctrl;
    return () => {
      if (this.floatingController === ctrl) this.floatingController = null;
    };
  }

  public getPlugins(): PluginSummary[] {
    return this.plugins;
  }

  public getHostStatus(): PluginHostStatus | null {
    return this.hostStatus;
  }

  public getLoadError(pluginId: string): string | undefined {
    return this.loadErrors.get(pluginId);
  }

  public getLoadedPluginIds(): string[] {
    return [...this.loaded.keys()].sort();
  }

  public registerHostBridge(bridge: PluginRuntimeHostBridge): () => void {
    this.hostBridge = bridge;
    return () => {
      if (this.hostBridge === bridge) this.hostBridge = null;
    };
  }

  public async start(): Promise<void> {
    this.disposed = false;
    this.lifecycleGen += 1;
    // 非安全模式始终订阅全局 SSE（纯服务端插件没有 client.mjs 也需要接收附件/回合等刷新事件）
    if (!this.safeMode) this.ensureSse();
    await this.refreshPlugins();
  }

  public dispose(): void {
    this.disposed = true;
    this.lifecycleGen += 1;
    this.refreshSeq += 1;
    if (this.refreshPluginsTimer !== null) window.clearTimeout(this.refreshPluginsTimer);
    if (this.refreshSaveTimer !== null) window.clearTimeout(this.refreshSaveTimer);
    this.refreshPluginsTimer = null;
    this.refreshSaveTimer = null;
    this.loadingClients.clear();
    this.stopSse();
    for (const id of [...this.loaded.keys()]) this.disposeLoaded(id);
    this.snapshotListeners.clear();
    this.stagedPayloads = {};
    this.lastStagedSerialized = '{}';
    this.floatingController = null;
    this.hostBridge = null;
  }

  private scheduleRefreshPlugins(): void {
    if (this.disposed || this.refreshPluginsTimer !== null) return;
    this.refreshPluginsTimer = window.setTimeout(() => {
      this.refreshPluginsTimer = null;
      void this.refreshPlugins();
    }, 150);
  }

  private scheduleRefreshActiveSave(): void {
    if (this.refreshSaveTimer !== null) return;
    this.refreshSaveTimer = window.setTimeout(() => {
      this.refreshSaveTimer = null;
      try {
        this.hooks.onRefreshActiveSave?.();
      } catch {
        // ignore refresh error
      }
    }, 120);
  }

  public refreshActiveSave(): void {
    this.scheduleRefreshActiveSave();
  }

  public async refreshPlugins(): Promise<void> {
    this.refreshSeq += 1;
    const seq = this.refreshSeq;
    const gen = this.lifecycleGen;
    try {
      const res = await api.listPlugins();
      if (this.disposed || gen !== this.lifecycleGen || seq !== this.refreshSeq) return;
      this.plugins = res.plugins;
      this.hostStatus = res.hostStatus;
      this.emitChange();
      // 安全模式仅跳过前端 client.mjs 动态加载与 SSE，仍读取管理面列表以便禁用/重载故障插件
      if (!this.safeMode) {
        this.ensureSse();
        await this.syncClients(gen);
      }
      if (this.disposed || gen !== this.lifecycleGen || seq !== this.refreshSeq) return;
      this.emitChange();
    } catch {
      // 服务端不可达时保持现状，等待下次事件/轮询刷新
    }
  }

  private async syncClients(gen: number): Promise<void> {
    if (this.safeMode || this.disposed) return;
    if (gen !== this.lifecycleGen) return;
    this.syncSeq += 1;
    const seq = this.syncSeq;
    const desired = this.plugins.filter(
      (p) => p.valid && p.enabled && p.hasClientEntry && !p.circuitBroken,
    );
    for (const [id, entry] of [...this.loaded.entries()]) {
      const target = desired.find((p) => p.id === id);
      if (!target || target.reloadNonce !== entry.plugin.reloadNonce) {
        this.disposeLoaded(id);
      }
    }
    for (const plugin of desired) {
      if (this.disposed || gen !== this.lifecycleGen || seq !== this.syncSeq) return;
      if (!this.loaded.has(plugin.id)) {
        await this.loadClient(plugin, gen);
      }
    }
  }

  private isClientPluginStillDesired(plugin: PluginSummary): boolean {
    return this.plugins.some(
      (p) =>
        p.id === plugin.id &&
        p.valid &&
        p.enabled &&
        p.hasClientEntry &&
        !p.circuitBroken &&
        p.reloadNonce === plugin.reloadNonce,
    );
  }

  private loadClient(plugin: PluginSummary, gen: number): Promise<void> {
    const key = `${plugin.id}@${plugin.reloadNonce}`;
    const inflight = this.loadingClients.get(key);
    if (inflight) return inflight;
    const promise = this.doLoadClient(plugin, gen).finally(() => {
      if (this.loadingClients.get(key) === promise) this.loadingClients.delete(key);
    });
    this.loadingClients.set(key, promise);
    return promise;
  }

  private async doLoadClient(plugin: PluginSummary, gen: number): Promise<void> {
    const url = `${api.pluginClientUrl(plugin.id)}?v=${plugin.reloadNonce}`;
    try {
      const mod = (await import(/* @vite-ignore */ url)) as Record<string, unknown>;
      if (this.disposed || gen !== this.lifecycleGen || !this.isClientPluginStillDesired(plugin)) {
        return;
      }
      const sdk = this.createClientSdk(plugin.id, plugin.name);
      const activateFn = (mod.activate ?? mod.default) as
        | ((sdk: unknown) => unknown)
        | undefined;
      let cleanup: (() => void) | undefined;
      if (typeof activateFn === 'function') {
        const res = await activateFn(sdk);
        if (typeof res === 'function') cleanup = res as () => void;
      }
      const deactivateFn = mod.deactivate as ((sdk: unknown) => unknown) | undefined;
      const dispose = () => {
        if (cleanup) {
          try {
            cleanup();
          } catch {
            // ignore plugin cleanup error
          }
        }
        if (typeof deactivateFn === 'function') {
          try {
            void Promise.resolve(deactivateFn(sdk)).catch(() => undefined);
          } catch {
            // ignore plugin deactivate error
          }
        }
      };
      if (
        this.disposed ||
        gen !== this.lifecycleGen ||
        !this.isClientPluginStillDesired(plugin) ||
        this.loaded.has(plugin.id)
      ) {
        // 加载期间插件被禁用/重载/销毁：清理刚激活的实例与未收口槽位/监听，绝不写入 loaded
        try {
          dispose();
        } catch {
          // ignore dispose error
        }
        if (!this.loaded.has(plugin.id)) {
          this.slots.delete(plugin.id);
          this.listeners.delete(plugin.id);
          this.snapshotListeners.delete(plugin.id);
        }
        return;
      }
      this.loaded.set(plugin.id, { plugin, dispose });
      this.loadErrors.delete(plugin.id);
    } catch (err) {
      // activate 抛错时可能已通过 sdk 注册过槽位/事件监听，清理残留避免孤儿 UI
      if (!this.loaded.has(plugin.id)) {
        this.slots.delete(plugin.id);
        this.listeners.delete(plugin.id);
        this.snapshotListeners.delete(plugin.id);
      }
      const message = err instanceof Error ? err.message : String(err);
      this.loadErrors.set(plugin.id, message);
      console.warn(`[plugin-runtime] 加载 ${plugin.id} client.mjs 失败：${message}`);
    }
    this.emitChange();
  }

  private disposeLoaded(pluginId: string): void {
    const entry = this.loaded.get(pluginId);
    if (entry) {
      try {
        entry.dispose?.();
      } catch {
        // ignore dispose error
      }
      this.loaded.delete(pluginId);
    }
    this.slots.delete(pluginId);
    this.listeners.delete(pluginId);
    this.snapshotListeners.delete(pluginId);
  }

  // ==================== 全局 SSE 与事件 ====================

  private ensureSse(): void {
    if (this.safeMode || this.sseClose || this.disposed) return;
    this.sseClose = subscribeGlobalEvents(
      (event, data) => this.onGlobalEvent(event, data),
      {
        onStatus: (status) => {
          if (status === 'connected') {
            this.scheduleRefreshPlugins();
          }
        },
      },
    );
  }

  private stopSse(): void {
    if (this.sseClose) {
      try {
        this.sseClose();
      } catch {
        // ignore
      }
      this.sseClose = null;
    }
  }

  private onGlobalEvent(event: string, data: EngineLifecycleEvent): void {
    if (event === 'plugin.status_changed' || event === 'plugin.settings_changed') {
      this.scheduleRefreshPlugins();
    }
    if (
      event === 'attachment.updated' ||
      event === 'plugin.state_updated' ||
      event === 'turn.edited' ||
      event === 'turn.replaced' ||
      event === 'timeline.truncated'
    ) {
      const currentSaveId = this.hooks.snapshot.saveId;
      if (!data?.saveId || !currentSaveId || data.saveId === currentSaveId) {
        this.scheduleRefreshActiveSave();
      }
    }
    for (const [pluginId, byType] of [...this.listeners.entries()]) {
      if (event === 'plugin.push' && data?.pluginId && data.pluginId !== pluginId) continue;
      const handlers = [
        ...(byType.get(event) || []),
        ...(byType.get('*') || []),
      ];
      for (const entry of handlers) {
        try {
          const result = entry.handler(data);
          if (result && typeof (result as Promise<unknown>).then === 'function') {
            void (result as Promise<unknown>).catch((err) => {
              console.warn(`[plugin-runtime] ${pluginId} 事件监听异常：${String(err)}`);
            });
          }
        } catch (err) {
          console.warn(`[plugin-runtime] ${pluginId} 事件监听异常：${String(err)}`);
        }
      }
    }
  }

  // ==================== 客户端 SDK ====================

  private findPluginTitle(pluginId: string): string {
    return this.plugins.find((p) => p.id === pluginId)?.name || pluginId;
  }

  public createClientSdk(pluginId: string, pluginTitle: string): Record<string, unknown> {
    const requireSaveId = (): string => {
      const saveId = this.hooks.snapshot.saveId;
      if (!saveId) throw new Error('当前没有加载中的存档（saveId 为空）');
      return saveId;
    };
    const registerSlot = (
      slotType: PluginSlotType,
      slotId: string,
      renderer: PluginSlotRenderer,
    ): (() => void) => {
      if (typeof slotId !== 'string' || !slotId.trim()) throw new Error('slotId 不能为空');
      if (typeof renderer !== 'function') throw new Error('renderer 必须为函数');
      let byType = this.slots.get(pluginId);
      if (!byType) {
        byType = new Map();
        this.slots.set(pluginId, byType);
      }
      let byId = byType.get(slotType);
      if (!byId) {
        byId = new Map();
        byType.set(slotType, byId);
      }
      const id = slotId.trim();
      byId.set(id, renderer);
      this.emitChange();
      return () => {
        const curType = this.slots.get(pluginId)?.get(slotType);
        if (curType && curType.get(id) === renderer) {
          curType.delete(id);
          this.emitChange();
        }
      };
    };
    return {
      pluginId,
      invoke: async (actionName: string, args: unknown = {}) => {
        const res = await api.invokePluginAction(pluginId, actionName, args);
        return res.result;
      },
      getSnapshot: () => ({ ...this.hooks.snapshot }),
      subscribeSnapshot: (listener: (snapshot: PluginRuntimeSnapshot) => void) => {
        if (typeof listener !== 'function') {
          throw new Error('subscribeSnapshot listener 必须为函数');
        }
        let set = this.snapshotListeners.get(pluginId);
        if (!set) {
          set = new Set();
          this.snapshotListeners.set(pluginId, set);
        }
        set.add(listener);
        return () => {
          const cur = this.snapshotListeners.get(pluginId);
          if (!cur) return;
          cur.delete(listener);
          if (cur.size === 0) this.snapshotListeners.delete(pluginId);
        };
      },
      state: {
        getAll: () =>
          (this.hooks.snapshot.pluginStates || []).filter((s) => s.pluginId === pluginId),
        get: (stateKey: string) =>
          (this.hooks.snapshot.pluginStates || []).find(
            (s) => s.pluginId === pluginId && s.stateKey === stateKey,
          ) ?? null,
        fetch: async (turnId?: string) => {
          const saveId = requireSaveId();
          const res = await api.listPluginStates(saveId, { turnId, pluginId });
          return res.states;
        },
        applyHeadOps: async (ops: ActionPluginStateOpCore[]) => {
          const snap = this.hooks.snapshot;
          if (
            !snap.saveId ||
            !snap.headTurnId ||
            typeof snap.timelineRevision !== 'number' ||
            typeof snap.contentRevision !== 'number'
          ) {
            throw new Error('当前存档快照不完整，无法提交回合间状态操作');
          }
          const res = await api.applyPluginStateOps(snap.saveId, pluginId, {
            expectedHeadTurnId: snap.headTurnId,
            expectedTimelineRevision: snap.timelineRevision,
            expectedContentRevision: snap.contentRevision,
            ops,
          });
          this.scheduleRefreshActiveSave();
          return {
            ok: true as const,
            states: res.states,
            contentRevision: res.contentRevision,
          };
        },
      },
      settings: {
        get: () => {
          const p = this.plugins.find((item) => item.id === pluginId);
          return {
            settings: { ...(p?.settingsMasked || {}) },
            hasSecret: { ...(p?.hasSecret || {}) },
          };
        },
        update: async (patch: Record<string, unknown>) => {
          const res = await this.updatePluginSettings(pluginId, patch);
          return {
            settings: res.settings,
            hasSecret: res.hasSecret,
          };
        },
      },
      attachments: {
        list: (turnId?: string) =>
          (this.hooks.snapshot.attachments || []).filter(
            (a) => a.pluginId === pluginId && (!turnId || a.turnId === turnId),
          ),
        delete: async (attachmentId: string) => {
          const saveId = requireSaveId();
          const target = (this.hooks.snapshot.attachments || []).find(
            (a) => a.id === attachmentId,
          );
          if (target && target.pluginId !== pluginId) {
            throw new Error('只能删除本插件创建的附件');
          }
          const res = await api.deleteAttachment(saveId, attachmentId);
          this.scheduleRefreshActiveSave();
          return res;
        },
      },
      getStagedPayload: () => this.getStagedPayloadForPlugin(pluginId),
      clearStagedPayload: async () => {
        if (!this.hostBridge) return { ok: false, error: '当前不在游玩工作台' };
        return this.hostBridge.stageTurnPayload(pluginId, pluginTitle, {
          extensionContext: null,
          extensionBadge: null,
          pluginStateOps: null,
        });
      },
      assetUrl: (relPath: string) => {
        const nonce = this.plugins.find((item) => item.id === pluginId)?.reloadNonce ?? 0;
        return `${api.pluginClientAssetUrl(pluginId, relPath)}&v=${nonce}`;
      },
      mediaUrl: (mediaFile: string) => api.mediaUrl(requireSaveId(), mediaFile),
      events: {
        on: (type: string, handler: (event: EngineLifecycleEvent) => unknown) => {
          if (typeof type !== 'string' || !type.trim()) throw new Error('events.on type 不能为空');
          if (typeof handler !== 'function') throw new Error('events.on handler 必须为函数');
          let byType = this.listeners.get(pluginId);
          if (!byType) {
            byType = new Map();
            this.listeners.set(pluginId, byType);
          }
          const list = byType.get(type) || [];
          this.listenerSeq += 1;
          const entry: PluginClientListener = { id: this.listenerSeq, handler };
          list.push(entry);
          byType.set(type, list);
          return () => {
            const cur = this.listeners.get(pluginId)?.get(type);
            if (!cur) return;
            const idx = cur.findIndex((item) => item.id === entry.id);
            if (idx >= 0) cur.splice(idx, 1);
          };
        },
      },
      stageTurnPayload: async (patch: PluginStageTurnPayloadPatch) => {
        if (!this.hostBridge) return { ok: false, error: '当前不在游玩工作台' };
        return this.hostBridge.stageTurnPayload(pluginId, pluginTitle, patch || {});
      },
      submitAction: async (input: PluginDirectIntentInput) => {
        if (!this.hostBridge) return { ok: false, error: '当前不在游玩工作台' };
        if (!input || typeof input.text !== 'string' || !input.text.trim()) {
          return { ok: false, error: '行动内容不能为空' };
        }
        return this.hostBridge.submitAction(pluginId, input);
      },
      fillInput: (text: string) => {
        if (!this.hostBridge) return { ok: false, error: '当前不在游玩工作台' };
        return this.hostBridge.fillInput(String(text ?? ''));
      },
      ui: {
        registerTurnFooterRenderer: (id: string, renderer: PluginSlotRenderer) =>
          registerSlot('turn_footer', id, renderer),
        mountFloatingPanel: (panelId: string, renderer: PluginSlotRenderer) =>
          registerSlot('floating_panel', panelId, renderer),
        openFloatingPanel: (panelId: string) =>
          this.floatingController ? this.floatingController.open(`${pluginId}:${panelId}`) : false,
        closeFloatingPanel: (panelId: string) =>
          this.floatingController ? this.floatingController.close(`${pluginId}:${panelId}`) : false,
        toggleFloatingPanel: (panelId: string) =>
          this.floatingController ? this.floatingController.toggle(`${pluginId}:${panelId}`) : false,
        mountSidebarTab: (tabId: string, renderer: PluginSlotRenderer) =>
          registerSlot('sidebar_tab', tabId, renderer),
        mountActionPopover: (popoverId: string, renderer: PluginSlotRenderer) =>
          registerSlot('action_popover', popoverId, renderer),
        renderSandboxedHtml: (html: string, container?: HTMLElement) => {
          // 严格只读沙盒：sandbox="allow-scripts"（绝无 allow-same-origin），不挂载任何 postMessage 写入桥
          const iframe = document.createElement('iframe');
          iframe.setAttribute('sandbox', 'allow-scripts');
          iframe.setAttribute('referrerpolicy', 'no-referrer');
          iframe.setAttribute('title', '只读插件沙盒 HTML');
          iframe.setAttribute('loading', 'lazy');
          iframe.style.width = '100%';
          iframe.style.border = '0';
          iframe.srcdoc = String(html ?? '');
          if (container) container.appendChild(iframe);
          return iframe;
        },
        notify: (message: string, tone?: string) => {
          this.notify(String(message ?? ''), tone);
        },
      },
      kv: {
        get: async (key: string) => {
          const saveId = requireSaveId();
          const res = await api.getPluginKv(saveId, pluginId);
          return res.kv[key];
        },
        getAll: async () => {
          const saveId = requireSaveId();
          const res = await api.getPluginKv(saveId, pluginId);
          return res.kv;
        },
        set: async (key: string, value: unknown) => {
          const saveId = requireSaveId();
          return api.setPluginKv(saveId, pluginId, key, value);
        },
        delete: async (key: string) => {
          const saveId = requireSaveId();
          return api.setPluginKv(saveId, pluginId, key, null);
        },
      },
    };
  }

  public notify(message: string, tone?: string): void {
    if (!message) return;
    try {
      this.hooks.onNotify?.(message, tone);
    } catch {
      // ignore notify failure
    }
  }

  // ==================== UI 槽位 ====================

  public hasSlotRenderer(pluginId: string, slotType: PluginSlotType, slotId: string): boolean {
    return Boolean(this.slots.get(pluginId)?.get(slotType)?.has(slotId));
  }

  public getSlotRenderer(
    pluginId: string,
    slotType: PluginSlotType,
    slotId: string,
  ): PluginSlotRenderer | undefined {
    return this.slots.get(pluginId)?.get(slotType)?.get(slotId);
  }

  public getSlotIds(pluginId: string, slotType: PluginSlotType): string[] {
    const map = this.slots.get(pluginId)?.get(slotType);
    return map ? [...map.keys()] : [];
  }

  public mountSlotInto(
    pluginId: string,
    slotType: PluginSlotType,
    slotId: string,
    container: ShadowRoot,
    ctx: unknown,
  ): (() => void) | PluginSlotMountHandle | void {
    const renderer = this.slots.get(pluginId)?.get(slotType)?.get(slotId);
    if (!renderer) return;
    try {
      const cleanup = renderer(container, ctx);
      if (typeof cleanup === 'function') return cleanup;
      if (
        cleanup &&
        typeof cleanup === 'object' &&
        (typeof (cleanup as PluginSlotMountHandle).update === 'function' ||
          typeof (cleanup as PluginSlotMountHandle).unmount === 'function')
      ) {
        return cleanup as PluginSlotMountHandle;
      }
      return undefined;
    } catch (err) {
      console.warn(`[plugin-runtime] 槽位 ${pluginId}:${slotType}:${slotId} 渲染失败：${String(err)}`);
      const div = document.createElement('div');
      div.textContent = `插件界面渲染失败：${err instanceof Error ? err.message : String(err)}`;
      div.style.cssText = 'padding:8px;font-size:12px;opacity:0.8;';
      container.appendChild(div);
      return undefined;
    }
  }

  // ==================== 管理面操作 ====================

  public async rescanPlugins() {
    const res = await api.rescanPlugins();
    await this.refreshPlugins();
    return res;
  }

  public async enablePlugin(pluginId: string) {
    const res = await api.enablePlugin(pluginId);
    await this.refreshPlugins();
    return res.plugin;
  }

  public async disablePlugin(pluginId: string) {
    const res = await api.disablePlugin(pluginId);
    await this.refreshPlugins();
    return res.plugin;
  }

  public async reloadPlugin(pluginId: string) {
    const res = await api.reloadPlugin(pluginId);
    await this.refreshPlugins();
    return res.plugin;
  }

  public async updatePluginSettings(pluginId: string, settings: Record<string, unknown>) {
    const res = await api.updatePluginSettings(pluginId, settings);
    await this.refreshPlugins();
    return res;
  }

  public async restartHost() {
    const res = await api.restartPluginHost();
    await this.refreshPlugins();
    return res.hostStatus;
  }
}

// ==================== React Context ====================

interface PluginRuntimeContextValue {
  runtime: PluginClientRuntime;
  version: number;
}

const PluginRuntimeContext = createContext<PluginRuntimeContextValue | null>(null);

export interface PluginRuntimeProviderProps {
  snapshot: PluginRuntimeSnapshot;
  onNotify?: (message: string, tone?: string) => void;
  onRefreshActiveSave?: () => void;
  children: ReactNode;
}

export const PluginRuntimeProvider: React.FC<PluginRuntimeProviderProps> = ({
  snapshot,
  onNotify,
  onRefreshActiveSave,
  children,
}) => {
  const runtimeRef = useRef<PluginClientRuntime | null>(null);
  if (!runtimeRef.current) {
    runtimeRef.current = new PluginClientRuntime();
  }
  const runtime = runtimeRef.current;
  runtime.setHooks({ snapshot, onNotify, onRefreshActiveSave });
  const [version, setVersion] = useState(0);

  useEffect(() => {
    runtime.notifySnapshotChanged();
  }, [runtime, snapshot]);

  useEffect(() => {
    const off = runtime.onChange(() => setVersion((v) => v + 1));
    void runtime.start();
    return () => {
      off();
      runtime.dispose();
    };
  }, [runtime]);

  const value = useMemo<PluginRuntimeContextValue>(
    () => ({ runtime, version }),
    [runtime, version],
  );

  const safeBanner = runtime.safeMode ? (
    <div
      data-df-safe-mode-banner="true"
      role="status"
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        zIndex: 9999,
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 10,
        padding: '6px 12px',
        fontSize: 12,
        fontWeight: 600,
        background: '#b45309',
        color: '#fffaf0',
        boxShadow: '0 2px 10px rgba(0,0,0,0.25)',
      }}
    >
      <span>安全模式已启用 · 已紧急跳过全部应用插件前端脚本</span>
      <a
        href={buildSafeModeExitUrl()}
        data-df-safe-mode-exit="true"
        style={{
          color: '#fffaf0',
          textDecoration: 'underline',
          fontWeight: 700,
        }}
      >
        退出安全模式
      </a>
    </div>
  ) : null;

  return (
    <PluginRuntimeContext.Provider value={value}>
      {safeBanner}
      {children}
    </PluginRuntimeContext.Provider>
  );
};

export function usePluginRuntime(): PluginRuntimeContextValue {
  const ctx = useContext(PluginRuntimeContext);
  if (!ctx) {
    throw new Error('usePluginRuntime 必须在 PluginRuntimeProvider 内使用');
  }
  return ctx;
}

export function useOptionalPluginRuntime(): PluginRuntimeContextValue | null {
  return useContext(PluginRuntimeContext);
}

// ==================== Shadow DOM 槽位挂载组件 ====================

export interface PluginMountSlotProps {
  pluginId: string;
  slotType: PluginSlotType;
  slotId: string;
  context: unknown;
  contextKey?: string;
  /** 指定 mountKey 时，仅 mountKey 变化才销毁重挂载；contextKey 变化优先调用句柄 update(ctx) 原地刷新 */
  mountKey?: string;
  className?: string;
  style?: React.CSSProperties;
}

export const PluginMountSlot: React.FC<PluginMountSlotProps> = ({
  pluginId,
  slotType,
  slotId,
  context,
  contextKey = '',
  mountKey,
  className,
  style,
}) => {
  const { runtime } = usePluginRuntime();
  const hostRef = useRef<HTMLDivElement | null>(null);
  const contextRef = useRef(context);
  contextRef.current = context;
  const effectiveMountKey = mountKey ?? contextKey;
  const supportsInPlace = mountKey !== undefined;
  const mountedRef = useRef<{
    handle?: (() => void) | PluginSlotMountHandle;
    shadow?: ShadowRoot;
    mountedContextKey: string;
  } | null>(null);
  // 仅跟踪本槽位渲染器引用：其它插件注册/刷新导致 onChange 时不重挂载，避免丢失 Shadow DOM 内状态
  const [renderer, setRenderer] = useState<PluginSlotRenderer | undefined>(() =>
    runtime.getSlotRenderer(pluginId, slotType, slotId),
  );
  useEffect(() => {
    setRenderer(() => runtime.getSlotRenderer(pluginId, slotType, slotId));
    return runtime.onChange(() => {
      setRenderer(() => runtime.getSlotRenderer(pluginId, slotType, slotId));
    });
  }, [runtime, pluginId, slotType, slotId]);

  const disposeMounted = (entry: { handle?: (() => void) | PluginSlotMountHandle; shadow?: ShadowRoot }) => {
    try {
      if (typeof entry.handle === 'function') {
        entry.handle();
      } else if (entry.handle && typeof entry.handle.unmount === 'function') {
        entry.handle.unmount();
      }
    } catch {
      // ignore cleanup error
    }
    try {
      entry.shadow?.replaceChildren();
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    const host = hostRef.current;
    if (!host || !renderer) return;
    if (!host.shadowRoot) {
      host.attachShadow({ mode: 'open' });
    }
    const shadow = host.shadowRoot;
    if (!shadow) return;
    shadow.replaceChildren();
    const handle = runtime.mountSlotInto(pluginId, slotType, slotId, shadow, contextRef.current) || undefined;
    mountedRef.current = { handle, shadow, mountedContextKey: contextKey };
    return () => {
      const cur = mountedRef.current;
      mountedRef.current = null;
      disposeMounted(cur || { handle, shadow });
    };
    // effectiveMountKey 变化时才重建 Shadow DOM；contextKey 变化走下方原地 update Effect
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runtime, renderer, pluginId, slotType, slotId, effectiveMountKey]);

  useEffect(() => {
    const cur = mountedRef.current;
    if (!cur || !cur.shadow) return;
    if (cur.mountedContextKey === contextKey) return;
    cur.mountedContextKey = contextKey;
    if (supportsInPlace && cur.handle && typeof cur.handle === 'object' && typeof cur.handle.update === 'function') {
      try {
        cur.handle.update(contextRef.current);
      } catch (err) {
        console.warn(`[plugin-runtime] 槽位 ${pluginId}:${slotType}:${slotId} 原地更新失败：${String(err)}`);
      }
      return;
    }
    if (supportsInPlace) {
      disposeMounted(cur);
      const nextHandle = runtime.mountSlotInto(pluginId, slotType, slotId, cur.shadow, contextRef.current) || undefined;
      cur.handle = nextHandle;
    }
  }, [runtime, renderer, pluginId, slotType, slotId, contextKey, supportsInPlace]);

  return <div ref={hostRef} className={className} style={style} data-plugin-mount={`${pluginId}:${slotType}:${slotId}`} />;
};

/** 供测试或工具判断插件是否已注册某槽位渲染器 */
export function pluginHasSlot(
  runtime: PluginClientRuntime,
  pluginId: string,
  slotType: PluginSlotType,
  slotId: string,
): boolean {
  return runtime.hasSlotRenderer(pluginId, slotType, slotId);
}

export { buildPluginIntentFromSdkInput };
