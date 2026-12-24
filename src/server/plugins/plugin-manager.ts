import { fork, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ActionPluginStateOpCoreSchema,
  AttachmentInvalidationPolicySchema,
  AttachmentKindSchema,
  type ActionPluginStateOpCore,
  type AttachmentInvalidationPolicy,
  type AttachmentKind,
  type EngineLifecycleEvent,
  type PluginHostMode,
  type PluginHostStatus,
  type PluginSummary,
  type ProjectedPluginState,
} from '../../shared/plugin-types.js';
import { getEngineConfig } from '../config.js';
import { AttachmentWriteError, SaveStore } from '../db/save-store.js';
import {
  extensionFromMime,
  getSaveMediaDir,
  unlinkMediaFilesQuietly,
  writeMediaAtomically,
} from '../db/save-media.js';
import type { WorldPackStore } from '../db/worldpack.js';
import { filterWorldPackForScenario } from '../../shared/opening-state.js';
import { projectSaveStateWithIdentity } from '../engine/opening-state.js';
import { SaveLifecycleHttpError, type SaveLifecycleService } from '../engine/save-lifecycle.js';
import { SaveBusyError } from '../engine/orchestrator.js';
import { log } from '../logger.js';
import { callTextLlm, callTextLlmJson, streamTextLlm } from '../llm/text-llm.js';
import type { EngineEventBus } from './event-bus.js';
import type { PluginRegistry } from './plugin-registry.js';
import type { PluginTaskEpochManager } from './task-epoch.js';
import {
  PluginHostCore,
  type HostMessageFromParent,
  type HostMessageToParent,
} from './plugin-host-worker.js';

function parseFiniteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

export class PluginManagerError extends Error {
  public readonly status: 400 | 404 | 409 | 502 | 504;
  public readonly code: string;

  constructor(message: string, status: 400 | 404 | 409 | 502 | 504, code = 'PLUGIN_ERROR') {
    super(message);
    this.name = 'PluginManagerError';
    this.status = status;
    this.code = code;
  }
}

/** 子进程白名单环境变量：剔除 .env API Key / DF_ACCESS_TOKEN，保留 Termux/POSIX/Windows 必需变量 */
export const HOST_ENV_WHITELIST = [
  'PATH',
  'HOME',
  'PREFIX',
  'TMPDIR',
  'TERMUX_VERSION',
  'ANDROID_DATA',
  'ANDROID_ROOT',
  'LD_LIBRARY_PATH',
  'NODE_ENV',
  'USERPROFILE',
  'SystemRoot',
  'TEMP',
  'TMP',
  'LANG',
  'LC_ALL',
  'TZ',
] as const;

export function buildHostEnv(sourceEnv: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of HOST_ENV_WHITELIST) {
    const val = sourceEnv[key];
    if (typeof val === 'string') out[key] = val;
  }
  return out;
}

/** 从父进程 execArgv 过滤掉 --eval/-e，保留 tsx loader 等加载器参数以启动 TS worker */
export function buildWorkerExecArgv(execArgv: string[] = process.execArgv): string[] {
  const out: string[] = [];
  for (let i = 0; i < execArgv.length; i += 1) {
    const arg = execArgv[i];
    if (arg === '--eval' || arg === '-e' || arg === '--print' || arg === '-p') {
      i += 1;
      continue;
    }
    if (arg.startsWith('--eval=') || arg.startsWith('--print=')) continue;
    out.push(arg);
  }
  return out;
}

function parsePositiveInt(raw: string | undefined, fallback: number, min = 50): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.max(min, Math.round(n));
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isJsonSerializable(value: unknown): boolean {
  try {
    JSON.stringify(value);
    return true;
  } catch {
    return false;
  }
}

export interface PluginManagerOptions {
  registry: PluginRegistry;
  taskEpoch: PluginTaskEpochManager;
  eventBus: EngineEventBus;
  openSave: (rawId: string) => SaveStore;
  listSaveIds?: () => string[];
  openWorldPack?: (id: string) => WorldPackStore;
  listWorldPackIds?: () => string[];
  lifecycle: SaveLifecycleService;
  runtimeMode?: PluginHostMode;
  heartbeatTimeoutMs?: number;
  heartbeatIntervalMs?: number;
  heartbeatMaxMisses?: number;
  anomalyWindowMs?: number;
  actionTimeoutMs?: number;
  hostReadyTimeoutMs?: number;
  onLog?: (level: HostLogLevel, scope: string, message: string, meta?: unknown) => void;
}

type HostLogLevel = 'info' | 'warn' | 'error';

interface PendingAction {
  pluginId: string;
  resolve: (value: unknown) => void;
  reject: (err: PluginManagerError) => void;
  timer: NodeJS.Timeout;
}

interface PendingActivation {
  pluginId: string;
  resolve: (result: { ok: boolean; error?: string }) => void;
  timer: NodeJS.Timeout;
}

/**
 * 应用插件管理器（主进程侧）：
 * - 0 启用服务端插件不 fork 子进程（P10）；支持 DF_PLUGIN_RUNTIME_MODE=in_process；
 * - 白名单 env IPC；发包计时 5s × 3 次心跳 + 跨平台 SIGTERM/SIGKILL 强杀；
 * - 心跳/退出异常按 lastDispatchedPluginId 归因，30s 内 2 次异常触发单插件熔断或 hostSafeStopped；
 * - df.llm 代理隐藏密钥；df.turn.attach 强制 taskToken 四重校验；
 * - df.turn.applyHeadStateOps 强制快照 + AFTERMATH_BUSY 守卫。
 */
export class PluginManager {
  private readonly registry: PluginRegistry;
  private readonly taskEpoch: PluginTaskEpochManager;
  private readonly eventBus: EngineEventBus;
  private readonly openSave: (rawId: string) => SaveStore;
  private readonly listSaveIds?: () => string[];
  private readonly openWorldPack?: (id: string) => WorldPackStore;
  private readonly listWorldPackIds?: () => string[];
  private readonly lifecycle: SaveLifecycleService;
  private readonly runtimeMode: PluginHostMode;
  private readonly heartbeatTimeoutMs: number;
  private readonly heartbeatIntervalMs: number;
  private readonly heartbeatMaxMisses: number;
  private readonly anomalyWindowMs: number;
  private readonly actionTimeoutMs: number;
  private readonly hostReadyTimeoutMs: number;
  private readonly onLog: (level: HostLogLevel, scope: string, message: string, meta?: unknown) => void;

  private child: ChildProcess | null = null;
  private core: PluginHostCore | null = null;
  private hostReady = false;
  private hostGeneration = 0;
  private hostStartPromise: Promise<void> | null = null;
  private readyResolver: (() => void) | null = null;
  private readyRejecter: ((err: Error) => void) | null = null;
  private hostStatus: PluginHostStatus;
  private activePlugins = new Set<string>();
  private pluginErrors = new Map<string, string>();
  private circuitBroken = new Set<string>();
  private readonly anomalyTimestamps: number[] = [];
  private lastDispatchedPluginId: string | null = null;
  private inflightCalls = new Map<string, string>();
  private requestSeq = 0;
  private pendingActions = new Map<number, PendingAction>();
  private pendingActivations = new Map<number, PendingActivation>();
  private pingId = 0;
  private pendingPingId: number | null = null;
  private pingTimeoutTimer: NodeJS.Timeout | null = null;
  private nextPingTimer: NodeJS.Timeout | null = null;
  private consecutiveMisses = 0;
  private intentionalKill = false;
  private handlingAnomaly = false;
  private shuttingDown = false;
  private syncPromise: Promise<void> | null = null;
  private unsubscribeEventBus: () => void;
  private readonly workerEntryPath: string;

  constructor(options: PluginManagerOptions) {
    this.registry = options.registry;
    this.taskEpoch = options.taskEpoch;
    this.eventBus = options.eventBus;
    this.openSave = options.openSave;
    this.listSaveIds = options.listSaveIds;
    this.openWorldPack = options.openWorldPack;
    this.listWorldPackIds = options.listWorldPackIds;
    this.lifecycle = options.lifecycle;
    const envModeRaw = (process.env.DF_PLUGIN_RUNTIME_MODE || '').trim();
    this.runtimeMode =
      options.runtimeMode ?? (envModeRaw === 'in_process' ? 'in_process' : 'host_process');
    this.heartbeatTimeoutMs =
      options.heartbeatTimeoutMs ??
      parsePositiveInt(process.env.DF_PLUGIN_HEARTBEAT_TIMEOUT_MS, 5_000);
    this.heartbeatIntervalMs =
      options.heartbeatIntervalMs ??
      parsePositiveInt(process.env.DF_PLUGIN_HEARTBEAT_INTERVAL_MS, this.heartbeatTimeoutMs);
    this.heartbeatMaxMisses =
      options.heartbeatMaxMisses ??
      parsePositiveInt(process.env.DF_PLUGIN_HEARTBEAT_MAX_MISSES, 3, 1);
    this.anomalyWindowMs = options.anomalyWindowMs ?? 30_000;
    this.actionTimeoutMs =
      options.actionTimeoutMs ??
      parsePositiveInt(process.env.DF_PLUGIN_ACTION_TIMEOUT_MS, 30_000);
    this.hostReadyTimeoutMs = options.hostReadyTimeoutMs ?? 8_000;
    this.onLog =
      options.onLog ??
      ((level, scope, message, meta) => {
        try {
          if (level === 'error') log.error(scope, message, meta);
          else if (level === 'warn') log.warn(scope, message, meta);
          else log.info(scope, message, meta);
        } catch {
          // logger must never break plugin management
        }
      });
    this.hostStatus = {
      running: false,
      mode: this.runtimeMode,
      restartCount: 0,
      hostSafeStopped: false,
      lastDispatchedPluginId: null,
      circuitBrokenIds: [],
    };
    this.workerEntryPath = fileURLToPath(new URL('./plugin-host-worker.ts', import.meta.url));
    this.registry.ensureScanned();
    this.unsubscribeEventBus = this.eventBus.subscribe((event) => this.dispatchEventToPlugins(event));
    // 启动时若已有启用的服务端插件则按需激活（0 插件同步立即返回，不 fork 子进程）
    void this.ensureSynced().catch((err) => {
      this.onLog('warn', 'plugins.sync', `插件初始化同步失败：${err instanceof Error ? err.message : String(err)}`);
    });
  }

  public getRuntimeMode(): PluginHostMode {
    return this.runtimeMode;
  }

  public getHostStatus(): PluginHostStatus {
    return {
      running: this.hostStatus.running,
      mode: this.hostStatus.mode,
      ...(this.hostStatus.pid !== undefined ? { pid: this.hostStatus.pid } : {}),
      restartCount: this.hostStatus.restartCount,
      ...(this.hostStatus.hostSafeStopped ? { hostSafeStopped: true } : {}),
      lastDispatchedPluginId: this.lastDispatchedPluginId,
      circuitBrokenIds: [...this.circuitBroken].sort(),
    };
  }

  public getEnabledPluginIds(): Set<string> {
    const ids = this.registry.getEnabledPluginIds();
    for (const id of this.circuitBroken) ids.delete(id);
    return ids;
  }

  public getActivePluginIds(): string[] {
    return [...this.activePlugins].sort();
  }

  public isHostSafeStopped(): boolean {
    return Boolean(this.hostStatus.hostSafeStopped);
  }

  public listSummaries(): PluginSummary[] {
    this.registry.ensureScanned();
    return this.registry.listSummaries().map((summary) => {
      const error = this.pluginErrors.get(summary.id);
      return {
        ...summary,
        loaded: this.activePlugins.has(summary.id),
        circuitBroken: this.circuitBroken.has(summary.id),
        ...(error ? { error } : {}),
      };
    });
  }

  // ==================== 宿主启动 / 心跳 / 强杀 / 熔断 ====================

  private getEnabledServerPlugins(): string[] {
    return this.registry
      .getEnabledPlugins(true)
      .map((entry) => entry.id)
      .filter((id) => !this.circuitBroken.has(id));
  }

  private sendToHost(message: HostMessageFromParent): void {
    if (this.runtimeMode === 'in_process') {
      const core = this.core;
      if (!core) throw new Error('插件宿主（in_process）未启动');
      core.handleMessage(message);
      return;
    }
    const child = this.child;
    if (!child || !child.connected) throw new Error('插件宿主子进程未连接');
    child.send(message);
  }

  private async startHostProcess(): Promise<void> {
    if (this.runtimeMode === 'in_process') {
      if (!this.core) {
        this.hostGeneration += 1;
        const generation = this.hostGeneration;
        this.core = new PluginHostCore((message) => this.handleWorkerMessage(message, generation));
      }
      this.hostReady = true;
      this.hostStatus.running = true;
      return;
    }
    if (this.child && this.hostReady) return;
    // 并发启动合并：同一时刻只允许一个启动流程，避免重复 fork 孤儿进程或互相覆盖 resolver
    if (this.hostStartPromise) return this.hostStartPromise;
    const startPromise = this.doStartHostProcess();
    this.hostStartPromise = startPromise;
    try {
      await startPromise;
    } finally {
      if (this.hostStartPromise === startPromise) this.hostStartPromise = null;
    }
  }

  private async doStartHostProcess(): Promise<void> {
    this.hostReady = false;
    this.hostGeneration += 1;
    const generation = this.hostGeneration;
    const env = buildHostEnv(process.env);
    const execArgv = buildWorkerExecArgv(process.execArgv);
    const child = fork(this.workerEntryPath, [], {
      env,
      execArgv,
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
      serialization: 'json',
    });
    this.child = child;
    this.intentionalKill = false;
    child.stdout?.on('data', (chunk: Buffer) => {
      const text = String(chunk).trim();
      if (text) this.onLog('info', 'plugin.host.stdout', text.slice(0, 2000));
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      const text = String(chunk).trim();
      if (text) this.onLog('warn', 'plugin.host.stderr', text.slice(0, 2000));
    });
    child.on('message', (message) => {
      if (this.child !== child) return;
      this.handleWorkerMessage(message as HostMessageToParent, generation);
    });
    child.on('exit', (code, signal) => {
      if (this.child !== child) return;
      this.readyRejecter?.(
        new PluginManagerError(
          `插件宿主启动期间退出（code=${code}, signal=${signal}）`,
          502,
          'HOST_START_FAILED',
        ),
      );
      this.handleHostExit(code, signal);
    });
    child.on('error', (err) => {
      if (this.child !== child) return;
      this.onLog('error', 'plugin.host.error', `插件宿主子进程错误：${err.message}`);
      this.readyRejecter?.(
        new PluginManagerError(`插件宿主子进程错误：${err.message}`, 502, 'HOST_START_FAILED'),
      );
    });

    try {
      await new Promise<void>((resolve, reject) => {
        let settled = false;
        const timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          this.readyResolver = null;
          this.readyRejecter = null;
          if (this.child === child) this.child = null;
          this.hostReady = false;
          void this.terminateChild(child);
          reject(new PluginManagerError('插件宿主启动超时', 504, 'HOST_START_TIMEOUT'));
        }, this.hostReadyTimeoutMs);
        this.readyResolver = () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          this.readyResolver = null;
          this.readyRejecter = null;
          resolve();
        };
        this.readyRejecter = (err: Error) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          this.readyResolver = null;
          this.readyRejecter = null;
          reject(err);
        };
      });
    } catch (err) {
      if (this.child === child) {
        this.child = null;
        void this.terminateChild(child);
      }
      throw err;
    }
    if (this.child !== child) {
      void this.terminateChild(child);
      throw new PluginManagerError('插件宿主已停止', 502, 'HOST_STOPPED');
    }
    this.hostReady = true;
    this.hostStatus.running = true;
    if (child.pid !== undefined) this.hostStatus.pid = child.pid;
    this.consecutiveMisses = 0;
    this.startHeartbeat();
  }

  private startHeartbeat(): void {
    if (this.runtimeMode === 'in_process') return;
    this.clearHeartbeat();
    this.sendPing();
  }

  private clearHeartbeat(): void {
    if (this.pingTimeoutTimer) {
      clearTimeout(this.pingTimeoutTimer);
      this.pingTimeoutTimer = null;
    }
    if (this.nextPingTimer) {
      clearTimeout(this.nextPingTimer);
      this.nextPingTimer = null;
    }
    this.pendingPingId = null;
  }

  private sendPing(): void {
    if (!this.child || !this.hostReady) return;
    this.pingId += 1;
    const id = this.pingId;
    this.pendingPingId = id;
    try {
      this.sendToHost({ kind: 'ping', id });
    } catch (err) {
      this.onLog('warn', 'plugin.heartbeat', `发送心跳失败：${err instanceof Error ? err.message : String(err)}`);
      this.onPingTimeout();
      return;
    }
    if (this.pingTimeoutTimer) clearTimeout(this.pingTimeoutTimer);
    // 发包后等待回包计时（绝不使用墙钟差值，防止锁屏唤醒后时间跳变误杀健康进程）
    this.pingTimeoutTimer = setTimeout(() => {
      if (this.pendingPingId !== id) return;
      this.onPingTimeout();
    }, this.heartbeatTimeoutMs);
  }

  private onPingTimeout(): void {
    this.pendingPingId = null;
    if (this.pingTimeoutTimer) {
      clearTimeout(this.pingTimeoutTimer);
      this.pingTimeoutTimer = null;
    }
    this.consecutiveMisses += 1;
    if (this.consecutiveMisses >= this.heartbeatMaxMisses) {
      this.onLog(
        'error',
        'plugin.heartbeat',
        `插件宿主心跳连续 ${this.consecutiveMisses} 次真实等待超时，强制终止并重启`,
      );
      void this.handleHostAnomaly('heartbeat_timeout');
      return;
    }
    this.sendPing();
  }

  private handlePong(id: number): void {
    if (this.pendingPingId !== id) return;
    this.pendingPingId = null;
    if (this.pingTimeoutTimer) {
      clearTimeout(this.pingTimeoutTimer);
      this.pingTimeoutTimer = null;
    }
    this.consecutiveMisses = 0;
    if (this.nextPingTimer) clearTimeout(this.nextPingTimer);
    this.nextPingTimer = setTimeout(() => {
      if (this.child && this.hostReady && !this.hostStatus.hostSafeStopped) {
        this.sendPing();
      }
    }, this.heartbeatIntervalMs);
    if (typeof this.nextPingTimer.unref === 'function') this.nextPingTimer.unref();
  }

  private terminateChild(child: ChildProcess, graceMs = 2000): Promise<void> {
    if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
    return new Promise<void>((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        resolve();
      };
      const exitHandler = () => {
        clearTimeout(killTimer);
        clearTimeout(hardTimer);
        finish();
      };
      child.once('exit', exitHandler);
      try {
        child.kill('SIGTERM');
      } catch {
        exitHandler();
        return;
      }
      const killTimer = setTimeout(() => {
        if (done) return;
        try {
          child.kill('SIGKILL');
        } catch {
          // process already gone
        }
      }, graceMs);
      const hardTimer = setTimeout(() => {
        clearTimeout(killTimer);
        child.removeListener('exit', exitHandler);
        finish();
      }, graceMs + 1500);
      if (typeof killTimer.unref === 'function') killTimer.unref();
      if (typeof hardTimer.unref === 'function') hardTimer.unref();
    });
  }

  private rejectAllPending(reason: string): void {
    for (const [requestId, pending] of this.pendingActions) {
      clearTimeout(pending.timer);
      pending.reject(new PluginManagerError(reason, 502, 'HOST_RESTARTED'));
      this.pendingActions.delete(requestId);
    }
    for (const [requestId, pending] of this.pendingActivations) {
      clearTimeout(pending.timer);
      pending.resolve({ ok: false, error: reason });
      this.pendingActivations.delete(requestId);
    }
    this.inflightCalls.clear();
  }

  private rejectPendingActionsForPlugin(pluginId: string, reason: string): void {
    for (const [requestId, pending] of this.pendingActions) {
      if (pending.pluginId !== pluginId) continue;
      clearTimeout(pending.timer);
      this.inflightCalls.delete(`action:${requestId}`);
      this.pendingActions.delete(requestId);
      pending.reject(new PluginManagerError(reason, 409, 'PLUGIN_DISABLED'));
    }
  }

  private async stopHostProcess(): Promise<void> {
    this.clearHeartbeat();
    // 宿主停止/禁用/重启时立即拒绝全部在途动作，避免调用方一直挂到超时
    this.rejectAllPending('插件宿主已停止，在途请求已中止');
    this.hostReady = false;
    this.hostStatus.running = false;
    delete this.hostStatus.pid;
    this.readyRejecter?.(new PluginManagerError('插件宿主已停止', 502, 'HOST_STOPPED'));
    if (this.runtimeMode === 'in_process') {
      const core = this.core;
      if (core) {
        try {
          // 保留 this.core 引用直至 shutdown 完成，确保 deactivate 内的 SDK RPC 能收到回包而不死锁
          await core.shutdown();
        } catch {
          // ignore shutdown failure
        }
      }
      if (this.core === core) this.core = null;
      this.hostGeneration += 1;
      this.activePlugins.clear();
      return;
    }
    const child = this.child;
    this.child = null;
    if (child) {
      this.intentionalKill = true;
      await this.terminateChild(child);
      this.intentionalKill = false;
    }
    this.hostGeneration += 1;
    this.activePlugins.clear();
  }

  private handleHostExit(code: number | null, signal: NodeJS.Signals | null): void {
    if (this.intentionalKill || this.shuttingDown) return;
    this.onLog('error', 'plugin.host', `插件宿主子进程意外退出 code=${code} signal=${signal}`);
    void this.handleHostAnomaly('host_exit');
  }

  private resolveAttributablePlugin(): string | null {
    const inflight = [...new Set(this.inflightCalls.values())];
    if (inflight.length === 1) return inflight[0];
    if (inflight.length > 1) return null;
    const last = this.lastDispatchedPluginId;
    if (last && this.activePlugins.has(last)) {
      const lastEntry = this.registry.getEntry(last);
      if (lastEntry?.hasServerEntry) return last;
    }
    const activeServer = [...this.activePlugins].filter((id) => {
      const entry = this.registry.getEntry(id);
      return Boolean(entry?.hasServerEntry);
    });
    if (activeServer.length === 1) return activeServer[0];
    return null;
  }

  private async handleHostAnomaly(reason: string): Promise<void> {
    if (this.handlingAnomaly || this.shuttingDown) return;
    this.handlingAnomaly = true;
    try {
      const now = Date.now();
      this.anomalyTimestamps.push(now);
      while (
        this.anomalyTimestamps.length > 0 &&
        now - this.anomalyTimestamps[0] > this.anomalyWindowMs
      ) {
        this.anomalyTimestamps.shift();
      }
      const attributable = this.resolveAttributablePlugin();
      this.onLog(
        'error',
        'plugin.host.anomaly',
        `宿主异常（${reason}），归因=${attributable ?? '无法归因'}，窗口内异常次数=${this.anomalyTimestamps.length}`,
      );
      this.rejectAllPending('插件宿主异常重启，在途请求已中止');
      await this.stopHostProcess();
      if (this.anomalyTimestamps.length >= 2) {
        if (attributable) {
          this.circuitBroken.add(attributable);
          this.anomalyTimestamps.length = 0;
          this.pluginErrors.set(
            attributable,
            `插件在 ${Math.round(this.anomalyWindowMs / 1000)}s 内连续触发宿主异常，已熔断停用`,
          );
          this.eventBus.publish({
            type: 'plugin.status_changed',
            pluginId: attributable,
            payload: { enabled: true, circuitBroken: true, reason },
          });
          this.onLog('error', 'plugin.circuit', `插件 ${attributable} 已熔断（${reason}）`);
          const remaining = this.getEnabledServerPlugins();
          if (remaining.length > 0) {
            this.hostStatus.restartCount += 1;
            try {
              await this.activateAllEnabledServerPlugins();
            } catch (err) {
              this.onLog('error', 'plugin.host.restart', `熔断后重启剩余插件失败：${err instanceof Error ? err.message : String(err)}`);
            }
          }
        } else {
          this.hostStatus.hostSafeStopped = true;
          this.eventBus.publish({
            type: 'plugin.status_changed',
            payload: { hostSafeStopped: true, reason },
          });
          this.eventBus.publish({
            type: 'plugin.safe_stopped',
            payload: { reason },
          });
          this.onLog('error', 'plugin.safe_stop', '多插件并发无法归因，宿主进入安全停机态（hostSafeStopped）');
        }
        return;
      }
      // 首次异常：自动重启并恢复已启用插件
      const remaining = this.getEnabledServerPlugins();
      if (remaining.length === 0 || this.hostStatus.hostSafeStopped) return;
      this.hostStatus.restartCount += 1;
      try {
        await this.activateAllEnabledServerPlugins();
        this.onLog('info', 'plugin.host.restart', `插件宿主已自动重启（第 ${this.hostStatus.restartCount} 次）`);
      } catch (err) {
        this.onLog('error', 'plugin.host.restart', `插件宿主自动重启失败：${err instanceof Error ? err.message : String(err)}`);
      }
    } finally {
      this.handlingAnomaly = false;
    }
  }

  // ==================== 激活 / 停用 / 同步 ====================

  private sendActivate(
    pluginId: string,
    options?: { throwOnError?: boolean },
  ): Promise<{ ok: boolean; error?: string }> {
    const entry = this.registry.getEntry(pluginId);
    if (!entry || !entry.manifest || entry.validationError || !entry.serverEntryPath) {
      const error = entry?.validationError || `插件 ${pluginId} 无可用的服务端入口`;
      this.pluginErrors.set(pluginId, error);
      if (options?.throwOnError) throw new PluginManagerError(error, 502, 'PLUGIN_ACTIVATION_FAILED');
      return Promise.resolve({ ok: false, error });
    }
    if (this.activePlugins.has(pluginId)) return Promise.resolve({ ok: true });
    this.registry.ensurePluginDataDir(pluginId);
    const settings = this.registry.getSettingsRaw(pluginId);
    this.requestSeq += 1;
    const requestId = this.requestSeq;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pendingActivations.delete(requestId);
        this.pluginErrors.set(pluginId, '插件激活超时');
        // 超时后通知宿主取消/停用该插件，防止 worker 侧稍后激活成功形成幽灵插件
        try {
          if (this.hostReady || this.core) {
            this.sendToHost({ kind: 'deactivate', requestId: 0, pluginId });
          }
        } catch {
          // host gone
        }
        resolve({ ok: false, error: '插件激活超时' });
      }, 10_000);
      this.pendingActivations.set(requestId, {
        pluginId,
        timer,
        resolve: (res) => {
          clearTimeout(timer);
          if (res.ok) {
            this.activePlugins.add(pluginId);
            this.pluginErrors.delete(pluginId);
          } else {
            this.pluginErrors.set(pluginId, res.error || '插件激活失败');
          }
          resolve(res);
        },
      });
      try {
        this.sendToHost({
          kind: 'activate',
          requestId,
          pluginId,
          serverEntryPath: entry.serverEntryPath!,
          pluginDir: entry.dirPath,
          dataDir: this.registry.getPluginDataDir(pluginId),
          settings,
          reloadNonce: entry.reloadNonce,
        });
      } catch (err) {
        const pending = this.pendingActivations.get(requestId);
        this.pendingActivations.delete(requestId);
        if (pending) {
          clearTimeout(pending.timer);
          pending.resolve({ ok: false, error: err instanceof Error ? err.message : String(err) });
        }
      }
    });
  }

  private async sendDeactivate(pluginId: string): Promise<void> {
    if (!this.activePlugins.has(pluginId)) return;
    this.activePlugins.delete(pluginId);
    // 停用插件时立即拒绝其尚未完成的动作调用
    this.rejectPendingActionsForPlugin(pluginId, '插件已停用，在途动作已中止');
    this.requestSeq += 1;
    const requestId = this.requestSeq;
    await new Promise<void>((resolve) => {
      if (!this.hostReady && !this.core) {
        resolve();
        return;
      }
      const timer = setTimeout(() => {
        this.pendingActivations.delete(requestId);
        resolve();
      }, 3000);
      this.pendingActivations.set(requestId, {
        pluginId,
        timer,
        resolve: () => {
          clearTimeout(timer);
          resolve();
        },
      });
      try {
        this.sendToHost({ kind: 'deactivate', requestId, pluginId });
      } catch {
        this.pendingActivations.delete(requestId);
        clearTimeout(timer);
        resolve();
      }
    });
  }

  private async activateAllEnabledServerPlugins(): Promise<Map<string, { ok: boolean; error?: string }>> {
    const desired = this.getEnabledServerPlugins();
    const results = new Map<string, { ok: boolean; error?: string }>();
    if (desired.length === 0) return results;
    await this.startHostProcess();
    for (const pluginId of [...this.activePlugins]) {
      if (!desired.includes(pluginId)) await this.sendDeactivate(pluginId);
    }
    for (const pluginId of desired) {
      const res = await this.sendActivate(pluginId);
      results.set(pluginId, res);
      if (!res.ok) {
        this.onLog('error', 'plugin.activate', `插件 ${pluginId} 激活失败：${res.error || '未知错误'}`);
      }
    }
    return results;
  }

  /**
   * 同步宿主持有插件集合：0 启用服务端插件时不启动子进程并关闭已存在宿主。
   */
  public async ensureSynced(): Promise<void> {
    if (this.syncPromise) return this.syncPromise;
    this.syncPromise = (async () => {
      this.registry.ensureScanned();
      const desired = this.getEnabledServerPlugins();
      if (desired.length === 0) {
        if (this.child || this.core) {
          await this.stopHostProcess();
        }
        this.activePlugins.clear();
        this.hostStatus.running = false;
        delete this.hostStatus.pid;
        return;
      }
      if (this.hostStatus.hostSafeStopped) return;
      if (!this.hostReady) {
        await this.startHostProcess();
      }
      for (const activeId of [...this.activePlugins]) {
        if (!desired.includes(activeId)) await this.sendDeactivate(activeId);
      }
      for (const pluginId of desired) {
        if (!this.activePlugins.has(pluginId)) {
          await this.sendActivate(pluginId);
        }
      }
    })();
    try {
      await this.syncPromise;
    } finally {
      this.syncPromise = null;
    }
  }

  public async rescanPlugins(): Promise<{
    plugins: PluginSummary[];
    addedIds: string[];
    removedIds: string[];
    hostStatus: PluginHostStatus;
  }> {
    const scan = this.registry.scan();
    // 清除已移除插件的内存状态
    for (const id of [...this.pluginErrors.keys()]) {
      if (!this.registry.hasPlugin(id)) this.pluginErrors.delete(id);
    }
    for (const id of [...this.circuitBroken]) {
      if (!this.registry.hasPlugin(id)) this.circuitBroken.delete(id);
    }
    await this.ensureSynced();
    if (scan.addedIds.length > 0 || scan.removedIds.length > 0) {
      this.eventBus.publish({
        type: 'plugin.status_changed',
        payload: {
          rescanned: true,
          addedIds: scan.addedIds,
          removedIds: scan.removedIds,
        },
      });
    }
    return {
      plugins: this.listSummaries(),
      addedIds: scan.addedIds,
      removedIds: scan.removedIds,
      hostStatus: this.getHostStatus(),
    };
  }

  public async enablePlugin(pluginId: string): Promise<PluginSummary> {
    this.registry.ensureScanned();
    const entry = this.registry.getEntry(pluginId);
    if (!entry) throw new PluginManagerError(`Plugin not found: ${pluginId}`, 404, 'PLUGIN_NOT_FOUND');
    if (!entry.manifest || entry.validationError) {
      throw new PluginManagerError(entry.validationError || '插件清单非法', 400, 'INVALID_MANIFEST');
    }
    this.circuitBroken.delete(pluginId);
    this.pluginErrors.delete(pluginId);
    this.hostStatus.hostSafeStopped = false;
    this.registry.setEnabled(pluginId, true);
    if (entry.hasServerEntry) {
      let res: Map<string, { ok: boolean; error?: string }>;
      try {
        res = await this.activateAllEnabledServerPlugins();
      } catch (err) {
        // 宿主启动/同步抛错时同样回滚启用状态，避免注册表与运行态不一致
        this.registry.setEnabled(pluginId, false);
        await this.ensureSynced().catch(() => undefined);
        throw err;
      }
      const own = res.get(pluginId);
      if (own && !own.ok) {
        // 激活失败回滚为禁用，返回 502
        this.registry.setEnabled(pluginId, false);
        await this.ensureSynced();
        throw new PluginManagerError(`插件激活失败：${own.error || '未知错误'}`, 502, 'PLUGIN_ACTIVATION_FAILED');
      }
      if (!own) {
        const err = this.pluginErrors.get(pluginId) || '插件激活失败';
        this.registry.setEnabled(pluginId, false);
        await this.ensureSynced();
        throw new PluginManagerError(err, 502, 'PLUGIN_ACTIVATION_FAILED');
      }
    } else {
      await this.ensureSynced();
    }
    this.eventBus.publish({
      type: 'plugin.status_changed',
      pluginId,
      payload: { enabled: true, reloadNonce: entry.reloadNonce },
    });
    return this.listSummaries().find((p) => p.id === pluginId)!;
  }

  public async disablePlugin(pluginId: string): Promise<PluginSummary> {
    this.registry.ensureScanned();
    const entry = this.registry.getEntry(pluginId);
    if (!entry) throw new PluginManagerError(`Plugin not found: ${pluginId}`, 404, 'PLUGIN_NOT_FOUND');
    this.registry.setEnabled(pluginId, false);
    if (this.activePlugins.has(pluginId)) {
      await this.sendDeactivate(pluginId);
    }
    const remainingServer = this.getEnabledServerPlugins();
    if (remainingServer.length === 0) {
      await this.stopHostProcess();
      this.hostStatus.running = false;
      delete this.hostStatus.pid;
    }
    this.eventBus.publish({
      type: 'plugin.status_changed',
      pluginId,
      payload: { enabled: false },
    });
    return this.listSummaries().find((p) => p.id === pluginId)!;
  }

  public async reloadPlugin(pluginId: string): Promise<PluginSummary> {
    this.registry.ensureScanned();
    const entry = this.registry.getEntry(pluginId);
    if (!entry) throw new PluginManagerError(`Plugin not found: ${pluginId}`, 404, 'PLUGIN_NOT_FOUND');
    if (!entry.manifest || entry.validationError) {
      throw new PluginManagerError(entry.validationError || '插件清单非法', 400, 'INVALID_MANIFEST');
    }
    if (entry.enabled && entry.hasServerEntry && this.hostStatus.hostSafeStopped) {
      throw new PluginManagerError(
        '插件宿主处于安全停机状态，请先重启宿主或重新启用插件',
        409,
        'HOST_SAFE_STOPPED',
      );
    }
    const reloadNonce = this.registry.bumpReloadNonce(pluginId);
    if (entry.enabled && entry.hasServerEntry) {
      const wasCircuitBroken = this.circuitBroken.has(pluginId);
      // 手动重载视为对熔断插件的显式恢复，必须同步清除熔断标记，避免事件派发与熔断态不一致
      this.circuitBroken.delete(pluginId);
      this.pluginErrors.delete(pluginId);
      if (!this.hostReady) {
        await this.startHostProcess();
      }
      await this.sendDeactivate(pluginId);
      this.activePlugins.delete(pluginId);
      const res = await this.sendActivate(pluginId);
      if (!res.ok) {
        if (wasCircuitBroken) this.circuitBroken.add(pluginId);
        if (this.getEnabledServerPlugins().length === 0) {
          await this.stopHostProcess();
        }
        throw new PluginManagerError(`插件重载失败：${res.error || '未知错误'}`, 502, 'PLUGIN_RELOAD_FAILED');
      }
    }
    this.eventBus.publish({
      type: 'plugin.status_changed',
      pluginId,
      payload: { reloadNonce, reloaded: true, enabled: this.registry.isEnabled(pluginId) },
    });
    return this.listSummaries().find((p) => p.id === pluginId)!;
  }

  public updatePluginSettings(pluginId: string, rawSettings: Record<string, unknown>): Record<string, unknown> {
    this.registry.ensureScanned();
    const entry = this.registry.getEntry(pluginId);
    if (!entry) throw new PluginManagerError(`Plugin not found: ${pluginId}`, 404, 'PLUGIN_NOT_FOUND');
    const raw = this.registry.updateSettings(pluginId, rawSettings);
    if (this.activePlugins.has(pluginId)) {
      try {
        this.sendToHost({ kind: 'update_settings', pluginId, settings: raw });
      } catch {
        // 宿主未连接时配置已落盘，下次激活自动读取
      }
    }
    this.eventBus.publish({
      type: 'plugin.settings_changed',
      pluginId,
      payload: { updatedAt: Date.now() },
    });
    return raw;
  }

  public async restartHost(): Promise<PluginHostStatus> {
    this.circuitBroken.clear();
    this.hostStatus.hostSafeStopped = false;
    this.pluginErrors.clear();
    await this.stopHostProcess();
    this.anomalyTimestamps.length = 0;
    this.hostStatus.restartCount += 1;
    await this.activateAllEnabledServerPlugins();
    this.eventBus.publish({
      type: 'plugin.status_changed',
      payload: { hostRestarted: true, restartCount: this.hostStatus.restartCount },
    });
    return this.getHostStatus();
  }

  // ==================== 动作调用 ====================

  public async callAction(pluginId: string, actionName: string, args: unknown): Promise<unknown> {
    const entry = this.registry.getEntry(pluginId);
    if (!entry) throw new PluginManagerError(`Plugin not found: ${pluginId}`, 404, 'PLUGIN_NOT_FOUND');
    if (!this.registry.isEnabled(pluginId) || this.circuitBroken.has(pluginId)) {
      throw new PluginManagerError(`插件未启用：${pluginId}`, 409, 'PLUGIN_DISABLED');
    }
    if (!entry.hasServerEntry) {
      throw new PluginManagerError(`插件 ${pluginId} 未提供服务端入口`, 404, 'ACTION_NOT_FOUND');
    }
    if (this.hostStatus.hostSafeStopped) {
      throw new PluginManagerError(
        '插件宿主处于安全停机状态，请先重启宿主或重新启用插件',
        409,
        'HOST_SAFE_STOPPED',
      );
    }
    if (!this.activePlugins.has(pluginId)) {
      await this.ensureSynced();
    }
    if (!this.activePlugins.has(pluginId)) {
      throw new PluginManagerError(
        this.pluginErrors.get(pluginId) || `插件未激活：${pluginId}`,
        502,
        'PLUGIN_NOT_ACTIVE',
      );
    }
    this.requestSeq += 1;
    const requestId = this.requestSeq;
    const inflightKey = `action:${requestId}`;
    this.inflightCalls.set(inflightKey, pluginId);
    this.lastDispatchedPluginId = pluginId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingActions.delete(requestId);
        this.inflightCalls.delete(inflightKey);
        reject(new PluginManagerError(`插件动作超时：${actionName}`, 504, 'ACTION_TIMEOUT'));
      }, this.actionTimeoutMs);
      this.pendingActions.set(requestId, {
        pluginId,
        timer,
        resolve: (value) => {
          clearTimeout(timer);
          this.inflightCalls.delete(inflightKey);
          resolve(value);
        },
        reject: (err) => {
          clearTimeout(timer);
          this.inflightCalls.delete(inflightKey);
          reject(err);
        },
      });
      try {
        this.sendToHost({ kind: 'action', requestId, pluginId, actionName, args });
      } catch (err) {
        const pending = this.pendingActions.get(requestId);
        this.pendingActions.delete(requestId);
        this.inflightCalls.delete(inflightKey);
        if (pending) {
          clearTimeout(pending.timer);
          pending.reject(
            new PluginManagerError(err instanceof Error ? err.message : String(err), 502, 'HOST_UNAVAILABLE'),
          );
        }
      }
    });
  }

  // ==================== 事件派发 ====================

  private dispatchEventToPlugins(event: EngineLifecycleEvent): void {
    if (event.type === 'plugin.push') return;
    this.hostStatus.lastDispatchedPluginId = this.lastDispatchedPluginId;
    if (!this.hostReady || this.hostStatus.hostSafeStopped) return;
    const activeServer = [...this.activePlugins].filter((id) => {
      const entry = this.registry.getEntry(id);
      return Boolean(entry?.hasServerEntry) && this.registry.isEnabled(id) && !this.circuitBroken.has(id);
    });
    if (activeServer.length === 0) return;
    this.lastDispatchedPluginId = activeServer.length === 1 ? activeServer[0] : null;
    this.hostStatus.lastDispatchedPluginId = this.lastDispatchedPluginId;
    try {
      this.sendToHost({ kind: 'event', event });
    } catch (err) {
      this.onLog('warn', 'plugin.event', `事件派发失败：${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // ==================== 子进程消息处理 ====================

  private handleWorkerMessage(message: HostMessageToParent, generation = this.hostGeneration): void {
    if (!message || typeof message !== 'object') return;
    if (generation !== this.hostGeneration) return;
    switch (message.kind) {
      case 'ready':
        this.readyResolver?.();
        return;
      case 'pong':
        this.handlePong(message.id);
        return;
      case 'rpc_call':
        void this.handleRpcCall(message, generation);
        return;
      case 'action_result': {
        const pending = this.pendingActions.get(message.requestId);
        if (!pending) return;
        this.pendingActions.delete(message.requestId);
        this.inflightCalls.delete(`action:${message.requestId}`);
        clearTimeout(pending.timer);
        if (message.ok) {
          pending.resolve(message.result);
        } else {
          const status: 400 | 404 | 409 | 502 | 504 =
            message.errorCode === 'ACTION_NOT_FOUND' || message.errorStatus === 404
              ? 404
              : message.errorStatus === 409
                ? 409
                : message.errorStatus === 400
                  ? 400
                  : message.errorStatus === 504
                    ? 504
                    : 502;
          pending.reject(
            new PluginManagerError(
              message.error || '插件动作执行失败',
              status,
              message.errorCode || 'ACTION_FAILED',
            ),
          );
        }
        return;
      }
      case 'activation_result': {
        const pending = this.pendingActivations.get(message.requestId);
        if (!pending) return;
        this.pendingActivations.delete(message.requestId);
        pending.resolve({ ok: message.ok, ...(message.error ? { error: message.error } : {}) });
        return;
      }
      case 'log': {
        const msg = `[${message.pluginId}] ${message.message}`;
        this.onLog(message.level, 'plugin.log', msg, message.meta);
        return;
      }
      case 'plugin_error': {
        const pluginId = message.pluginId;
        if (pluginId) this.pluginErrors.set(pluginId, message.message);
        this.onLog('error', 'plugin.error', `插件异常${pluginId ? `（${pluginId}）` : ''}：${message.message}`);
        return;
      }
      default:
        return;
    }
  }

  /**
   * 仅允许“激活中或已激活”的插件调用宿主 RPC（两种运行模式统一守卫）：
   * - 激活流程中（pendingActivations 含该插件）允许 activate() 内 await SDK 调用；
   * - 停用/禁用完成后延迟到达的调用（含 host_process 模式残留定时器）一律拒绝。
   */
  private isPluginAllowedToRpc(pluginId: string): boolean {
    if (this.runtimeMode === 'in_process') {
      if (!this.hostReady && !this.core) return false;
    } else if (!this.hostReady) {
      return false;
    }
    if (this.activePlugins.has(pluginId)) return true;
    for (const pending of this.pendingActivations.values()) {
      if (pending.pluginId === pluginId) return true;
    }
    return false;
  }

  private async handleRpcCall(
    message: Extract<HostMessageToParent, { kind: 'rpc_call' }>,
    generation: number,
  ): Promise<void> {
    const { requestId, pluginId, method, params } = message;
    if (generation !== this.hostGeneration) return;
    if (!this.isPluginAllowedToRpc(pluginId)) {
      // 插件未激活或已停用后延迟到达的调用直接拒绝
      this.sendRpcResult(requestId, false, undefined, '插件未激活', 'PLUGIN_NOT_ACTIVE', 409, generation);
      return;
    }
    const inflightKey = `rpc:${generation}:${requestId}`;
    this.inflightCalls.set(inflightKey, pluginId);
    this.lastDispatchedPluginId = pluginId;
    try {
      const result = await this.dispatchRpc(pluginId, method, params, requestId, generation);
      this.sendRpcResult(requestId, true, result, undefined, undefined, undefined, generation);
    } catch (err) {
      const e = err as Error & { code?: string; status?: number };
      const isNotFound =
        (method.startsWith('saves.') || method.startsWith('worldpacks.')) &&
        err instanceof Error &&
        /^(?:Save|WorldPack)\s+not found/i.test(err.message);
      const status =
        typeof e?.status === 'number'
          ? e.status
          : e instanceof SaveBusyError
            ? 409
            : e instanceof SaveLifecycleHttpError
              ? e.status
              : isNotFound
                ? 404
                : 502;
      this.sendRpcResult(
        requestId,
        false,
        undefined,
        err instanceof Error ? err.message : String(err),
        e?.code || (isNotFound ? 'NOT_FOUND' : 'RPC_FAILED'),
        status,
        generation,
      );
    } finally {
      this.inflightCalls.delete(inflightKey);
    }
  }

  private sendRpcResult(
    requestId: number,
    ok: boolean,
    result?: unknown,
    error?: string,
    errorCode?: string,
    errorStatus?: number,
    generation: number = this.hostGeneration,
  ): void {
    // 宿主重启后丢弃旧代 worker 的回包，避免 requestId 归零后命中新代 pendingRpc
    if (generation !== this.hostGeneration) return;
    try {
      this.sendToHost({
        kind: 'rpc_result',
        requestId,
        ok,
        ...(ok ? { result: result === undefined ? null : result } : {}),
        ...(error ? { error } : {}),
        ...(errorCode ? { errorCode } : {}),
        ...(errorStatus !== undefined ? { errorStatus } : {}),
      });
    } catch {
      // host gone
    }
  }

  private async dispatchRpc(
    pluginId: string,
    method: string,
    rawParams: unknown,
    requestId: number,
    generation: number,
  ): Promise<unknown> {
    const params = isPlainObject(rawParams) ? rawParams : {};
    switch (method) {
      case 'saves.list':
        return this.rpcSavesList();
      case 'saves.getMeta':
        return this.rpcSavesGetMeta(params);
      case 'saves.getTurns':
        return this.rpcSavesGetTurns(params);
      case 'saves.getTurn':
        return this.rpcSavesGetTurn(params);
      case 'saves.getState':
        return this.rpcSavesGetState(params);
      case 'saves.getPluginStates':
        return this.rpcSavesGetPluginStates(pluginId, params);
      case 'saves.getAttachments':
        return this.rpcSavesGetAttachments(pluginId, params);
      case 'saves.kvGet':
        return this.rpcSavesKvGet(pluginId, params);
      case 'saves.kvGetAll':
        return this.rpcSavesKvGetAll(pluginId, params);
      case 'saves.kvSet':
        return this.rpcSavesKvSet(pluginId, params);
      case 'saves.kvDelete':
        return this.rpcSavesKvDelete(pluginId, params);
      case 'worldpacks.list':
        return this.rpcWorldPacksList();
      case 'worldpacks.getMeta':
        return this.rpcWorldPackGetMeta(params);
      case 'worldpacks.getEntities':
        return this.rpcWorldPackGetEntities(params);
      case 'worldpacks.getOpenings':
        return this.rpcWorldPackGetOpenings(params);
      case 'llm.generate':
        return this.rpcLlmGenerate(params, false);
      case 'llm.generateJSON':
        return this.rpcLlmGenerate(params, true);
      case 'llm.stream':
        return this.rpcLlmStream(pluginId, params, requestId, generation);
      case 'tasks.createToken':
        return this.rpcCreateTaskToken(pluginId, params);
      case 'tasks.isTokenValid':
        return this.rpcIsTaskTokenValid(pluginId, params);
      case 'turn.attach':
        return this.rpcTurnAttach(pluginId, params);
      case 'turn.deleteAttachment':
        return this.rpcTurnDeleteAttachment(pluginId, params);
      case 'turn.applyHeadStateOps':
        return this.rpcApplyHeadStateOps(pluginId, params);
      case 'pushToClient':
        return this.rpcPushToClient(pluginId, rawParams);
      default:
        throw Object.assign(new Error(`不支持的插件 RPC 方法：${method}`), {
          code: 'UNKNOWN_RPC_METHOD',
          status: 400,
        });
    }
  }

  private rpcSavesList(): unknown {
    let ids: string[] = [];
    if (this.listSaveIds) {
      ids = this.listSaveIds();
    } else {
      ids = [];
    }
    const saves: Array<Record<string, unknown>> = [];
    for (const id of ids) {
      try {
        const meta = this.openSave(id).getMeta();
        saves.push({
          id: meta.id,
          title: meta.title,
          worldPackId: meta.worldPackId,
          headTurnId: meta.headTurnId,
          timelineRevision: meta.timelineRevision,
          contentRevision: meta.contentRevision,
          attachmentRevision: meta.attachmentRevision,
          createdAt: meta.createdAt,
          updatedAt: meta.updatedAt,
        });
      } catch {
        // skip unreadable save
      }
    }
    return saves;
  }

  private rpcSavesGetMeta(params: Record<string, unknown>): unknown {
    const saveId = typeof params.saveId === 'string' ? params.saveId.trim() : '';
    if (!saveId) throw Object.assign(new Error('saveId 不能为空'), { code: 'BAD_REQUEST', status: 400 });
    return this.openSave(saveId).getMeta();
  }

  private rpcSavesGetTurns(params: Record<string, unknown>): unknown {
    const saveId = typeof params.saveId === 'string' ? params.saveId.trim() : '';
    if (!saveId) throw Object.assign(new Error('saveId 不能为空'), { code: 'BAD_REQUEST', status: 400 });
    const limitRaw = Number(params.limit);
    const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(200, Math.floor(limitRaw)) : 30;
    const store = this.openSave(saveId);
    const meta = store.getMeta();
    const turns = store.getLineageTurns(meta.headTurnId, limit);
    return { meta, turns };
  }

  private rpcSavesGetTurn(params: Record<string, unknown>): unknown {
    const saveId = typeof params.saveId === 'string' ? params.saveId.trim() : '';
    const turnId = typeof params.turnId === 'string' ? params.turnId.trim() : '';
    if (!saveId || !turnId) {
      throw Object.assign(new Error('saveId 与 turnId 不能为空'), { code: 'BAD_REQUEST', status: 400 });
    }
    return this.openSave(saveId).getTurn(turnId) ?? null;
  }

  private rpcSavesGetPluginStates(pluginId: string, params: Record<string, unknown>): unknown {
    const saveId = typeof params.saveId === 'string' ? params.saveId.trim() : '';
    if (!saveId) throw Object.assign(new Error('saveId 不能为空'), { code: 'BAD_REQUEST', status: 400 });
    const store = this.openSave(saveId);
    const meta = store.getMeta();
    const targetTurnId =
      typeof params.turnId === 'string' && params.turnId.trim() ? params.turnId.trim() : meta.headTurnId;
    const turn = store.getTurn(targetTurnId);
    if (!turn) return [];
    const states = store.projectPluginStatesAt(turn.id, turn.turnIndex, {
      enabledPluginIds: this.getEnabledPluginIds(),
    });
    return params.allPlugins === true ? states : states.filter((s) => s.pluginId === pluginId);
  }

  private rpcSavesGetAttachments(pluginId: string, params: Record<string, unknown>): unknown {
    const saveId = typeof params.saveId === 'string' ? params.saveId.trim() : '';
    if (!saveId) throw Object.assign(new Error('saveId 不能为空'), { code: 'BAD_REQUEST', status: 400 });
    const turnId =
      typeof params.turnId === 'string' && params.turnId.trim() ? params.turnId.trim() : undefined;
    return this.openSave(saveId).listTurnAttachments({
      ...(turnId ? { turnId } : {}),
      ...(params.allPlugins === true ? {} : { pluginId }),
    });
  }

  private validatePluginKvKey(rawKey: unknown): string {
    const key = typeof rawKey === 'string' ? rawKey : '';
    if (key.length < 1 || key.length > 80 || /[\u0000-\u001f]/.test(key)) {
      throw Object.assign(new Error('key 长度必须在 1–80 之间且不含控制字符'), {
        code: 'BAD_REQUEST',
        status: 400,
      });
    }
    return key;
  }

  private rpcSavesKvGet(pluginId: string, params: Record<string, unknown>): unknown {
    const saveId = typeof params.saveId === 'string' ? params.saveId.trim() : '';
    if (!saveId) throw Object.assign(new Error('saveId 不能为空'), { code: 'BAD_REQUEST', status: 400 });
    const key = this.validatePluginKvKey(params.key);
    const kv = this.openSave(saveId).getPluginKv(pluginId);
    return Object.prototype.hasOwnProperty.call(kv, key) ? kv[key] : null;
  }

  private rpcSavesKvGetAll(pluginId: string, params: Record<string, unknown>): unknown {
    const saveId = typeof params.saveId === 'string' ? params.saveId.trim() : '';
    if (!saveId) throw Object.assign(new Error('saveId 不能为空'), { code: 'BAD_REQUEST', status: 400 });
    return this.openSave(saveId).getPluginKv(pluginId);
  }

  private async rpcSavesKvSet(pluginId: string, params: Record<string, unknown>): Promise<unknown> {
    const saveId = typeof params.saveId === 'string' ? params.saveId.trim() : '';
    if (!saveId) throw Object.assign(new Error('saveId 不能为空'), { code: 'BAD_REQUEST', status: 400 });
    const key = this.validatePluginKvKey(params.key);
    if (!Object.prototype.hasOwnProperty.call(params, 'value')) {
      throw Object.assign(new Error('saves.kv.set 必须包含 value 字段'), {
        code: 'BAD_REQUEST',
        status: 400,
      });
    }
    const value = params.value;
    if (value !== null) {
      try {
        const serialized = JSON.stringify(value);
        if (serialized === undefined || serialized.length > 1024 * 1024) {
          throw Object.assign(new Error('value 必须可序列化且不超过 1MB'), {
            code: 'BAD_REQUEST',
            status: 400,
          });
        }
      } catch (err) {
        if ((err as { code?: string })?.code === 'BAD_REQUEST') throw err;
        throw Object.assign(new Error('value 必须可 JSON 序列化'), {
          code: 'BAD_REQUEST',
          status: 400,
        });
      }
    }
    return this.lifecycle.mutateContentInPlace({
      rawSaveId: saveId,
      label: '插件服务端存档配置写入',
      drain: { kind: 'none' },
      abortCopilot: false,
      run: (st) => {
        if (value === null) {
          const deleted = st.deletePluginKv(pluginId, key);
          return { ok: true as const, deleted };
        }
        st.setPluginKv(pluginId, key, value);
        return { ok: true as const };
      },
    });
  }

  private async rpcSavesKvDelete(pluginId: string, params: Record<string, unknown>): Promise<unknown> {
    const saveId = typeof params.saveId === 'string' ? params.saveId.trim() : '';
    if (!saveId) throw Object.assign(new Error('saveId 不能为空'), { code: 'BAD_REQUEST', status: 400 });
    const key = this.validatePluginKvKey(params.key);
    return this.lifecycle.mutateContentInPlace({
      rawSaveId: saveId,
      label: '插件服务端存档配置删除',
      drain: { kind: 'none' },
      abortCopilot: false,
      run: (st) => {
        const deleted = st.deletePluginKv(pluginId, key);
        return { ok: true as const, deleted };
      },
    });
  }

  private rpcSavesGetState(params: Record<string, unknown>): unknown {
    const saveId = typeof params.saveId === 'string' ? params.saveId.trim() : '';
    if (!saveId) throw Object.assign(new Error('saveId 不能为空'), { code: 'BAD_REQUEST', status: 400 });
    if (!this.openWorldPack) throw new Error('当前引擎未提供服务端世界包读取能力');
    const store = this.openSave(saveId);
    const meta = store.getMeta();
    const wp = this.openWorldPack(meta.worldPackId);
    const scoped = filterWorldPackForScenario(
      { meta: wp.getMeta(), entities: wp.listEntities() },
      meta.scenarioId,
    );
    const targetTurnId =
      typeof params.turnId === 'string' && params.turnId.trim() ? params.turnId.trim() : meta.headTurnId;
    const projected = projectSaveStateWithIdentity({
      saveStore: store,
      meta: scoped.meta,
      allEntities: scoped.entities,
      targetTurnId,
    });
    return projected.state;
  }

  private rpcWorldPacksList(): unknown {
    const ids = this.listWorldPackIds ? this.listWorldPackIds() : [];
    const list: Array<Record<string, unknown>> = [];
    if (!this.openWorldPack) return list;
    for (const id of ids) {
      try {
        const meta = this.openWorldPack(id).getMeta();
        list.push({
          id: meta.id,
          title: meta.title,
          ...(meta.description ? { description: meta.description } : {}),
          ...(meta.author ? { author: meta.author } : {}),
          protagonistName: meta.protagonistName,
        });
      } catch {
        // skip unreadable worldpack
      }
    }
    return list;
  }

  private requireWorldPack(params: Record<string, unknown>): WorldPackStore {
    if (!this.openWorldPack) throw new Error('当前引擎未提供服务端世界包读取能力');
    const id = typeof params.worldPackId === 'string' ? params.worldPackId.trim() : '';
    if (!id) throw Object.assign(new Error('worldPackId 不能为空'), { code: 'BAD_REQUEST', status: 400 });
    return this.openWorldPack(id);
  }

  private rpcWorldPackGetMeta(params: Record<string, unknown>): unknown {
    return this.requireWorldPack(params).getMeta();
  }

  private rpcWorldPackGetEntities(params: Record<string, unknown>): unknown {
    return this.requireWorldPack(params).listEntities();
  }

  private rpcWorldPackGetOpenings(params: Record<string, unknown>): unknown {
    return this.requireWorldPack(params).listOpenings();
  }

  private buildLlmArgs(params: Record<string, unknown>): {
    endpoint: ReturnType<typeof getEngineConfig>['writer'];
    system: Array<{ text: string }>;
    messages: Array<{ role: 'user' | 'assistant'; content: string }>;
    maxTokens?: number;
    temperature?: number;
    effort?: 'low' | 'medium' | 'high' | 'max';
    timeoutMs: number;
    thinkingDisabled?: boolean;
  } {
    const cfg = getEngineConfig();
    const endpointKey =
      params.endpoint === 'writer' || params.endpoint === 'logic' || params.endpoint === 'fastRewrite'
        ? params.endpoint
        : 'logic';
    const endpoint =
      endpointKey === 'writer' ? cfg.writer : endpointKey === 'fastRewrite' ? cfg.fastRewrite : cfg.logic;
    let system: Array<{ text: string }> = [];
    if (typeof params.system === 'string') {
      system = params.system.trim() ? [{ text: params.system }] : [];
    } else if (Array.isArray(params.system)) {
      system = params.system
        .map((item) => {
          if (typeof item === 'string') return { text: item };
          if (isPlainObject(item) && typeof item.text === 'string') return { text: item.text };
          return null;
        })
        .filter((x): x is { text: string } => Boolean(x));
    }
    if (!Array.isArray(params.messages) || params.messages.length === 0) {
      throw Object.assign(new Error('messages 必须为非空数组'), { code: 'BAD_REQUEST', status: 400 });
    }
    const messages: Array<{ role: 'user' | 'assistant'; content: string }> = [];
    for (const m of params.messages) {
      if (!isPlainObject(m) || (m.role !== 'user' && m.role !== 'assistant') || typeof m.content !== 'string') {
        throw Object.assign(new Error('messages 每项必须为 { role: user|assistant, content: string }'), {
          code: 'BAD_REQUEST',
          status: 400,
        });
      }
      messages.push({ role: m.role, content: m.content });
    }
    const maxTokensRaw = parseFiniteNumber(params.maxTokens);
    const temperatureRaw = parseFiniteNumber(params.temperature);
    const timeoutRaw = parseFiniteNumber(params.timeoutMs);
    const effort =
      params.effort === 'low' || params.effort === 'medium' || params.effort === 'high' || params.effort === 'max'
        ? params.effort
        : undefined;
    return {
      endpoint,
      system,
      messages,
      ...(maxTokensRaw !== undefined && maxTokensRaw > 0
        ? { maxTokens: Math.min(64_000, Math.floor(maxTokensRaw)) }
        : {}),
      ...(temperatureRaw !== undefined ? { temperature: temperatureRaw } : {}),
      ...(effort ? { effort } : {}),
      timeoutMs: timeoutRaw !== undefined && timeoutRaw > 0 ? Math.min(600_000, Math.floor(timeoutRaw)) : 60_000,
      ...(params.thinkingDisabled === true ? { thinkingDisabled: true } : {}),
    };
  }

  private async rpcLlmGenerate(params: Record<string, unknown>, json: boolean): Promise<unknown> {
    const args = this.buildLlmArgs(params);
    if (json) {
      const res = await callTextLlmJson({
        endpoint: args.endpoint,
        system: args.system,
        messages: args.messages,
        maxTokens: args.maxTokens,
        temperature: args.temperature,
        effort: args.effort,
        timeoutMs: args.timeoutMs,
        thinkingDisabled: args.thinkingDisabled,
        logScope: 'plugin.llm.generateJSON',
      });
      return {
        data: res.data,
        rawText: res.rawText,
        usage: res.usage,
        latencyMs: res.latencyMs,
      };
    }
    const res = await callTextLlm({
      endpoint: args.endpoint,
      system: args.system,
      messages: args.messages,
      maxTokens: args.maxTokens,
      temperature: args.temperature,
      effort: args.effort,
      timeoutMs: args.timeoutMs,
      thinkingDisabled: args.thinkingDisabled,
      logScope: 'plugin.llm.generate',
    });
    return {
      text: res.text,
      thinking: res.thinking,
      usage: res.usage,
      latencyMs: res.latencyMs,
      stopReason: res.stopReason ?? null,
    };
  }

  private async rpcLlmStream(
    pluginId: string,
    params: Record<string, unknown>,
    requestId: number,
    generation: number,
  ): Promise<unknown> {
    const args = this.buildLlmArgs(params);
    const sendChunk = (chunk: { type: 'text' | 'thinking'; text: string }): void => {
      if (generation !== this.hostGeneration) return;
      try {
        this.sendToHost({ kind: 'rpc_stream', requestId, chunk });
      } catch {
        // host gone
      }
    };
    const res = await streamTextLlm({
      endpoint: args.endpoint,
      system: args.system,
      messages: args.messages,
      maxTokens: args.maxTokens,
      temperature: args.temperature,
      effort: args.effort,
      timeoutMs: args.timeoutMs,
      thinkingDisabled: args.thinkingDisabled,
      logScope: 'plugin.llm.stream',
      onTextDelta: (delta) => sendChunk({ type: 'text', text: delta }),
      onThinkingDelta: (delta) => sendChunk({ type: 'thinking', text: delta }),
    });
    void pluginId;
    return {
      text: res.text,
      thinking: res.thinking,
      usage: res.usage,
      latencyMs: res.latencyMs,
      firstTextMs: res.firstTextMs,
    };
  }

  private rpcCreateTaskToken(pluginId: string, params: Record<string, unknown>): unknown {
    const saveId = typeof params.saveId === 'string' ? params.saveId.trim() : '';
    const turnId = typeof params.turnId === 'string' ? params.turnId.trim() : '';
    if (!saveId || !turnId) {
      throw Object.assign(new Error('tasks.createToken 需要 saveId 与 turnId'), {
        code: 'BAD_REQUEST',
        status: 400,
      });
    }
    const store = this.openSave(saveId);
    const meta = store.getMeta();
    const turn = store.getTurn(turnId);
    if (!turn) {
      throw Object.assign(new Error(`目标回合不存在：${turnId}`), {
        code: 'STALE_TARGET',
        status: 404,
      });
    }
    const invalidationPolicy: AttachmentInvalidationPolicy =
      params.invalidationPolicy === 'turn_bound' ? 'turn_bound' : 'prose_bound';
    const slotKey =
      typeof params.slotKey === 'string' && params.slotKey.trim() ? params.slotKey.trim().slice(0, 80) : null;
    const token = this.taskEpoch.createToken({
      saveId: meta.id,
      turnId: turn.id,
      pluginId,
      turnIndex: turn.turnIndex,
      proseVersion: turn.proseVersion,
      slotKey,
      invalidationPolicy,
    });
    return {
      token,
      saveId: meta.id,
      turnId: turn.id,
      turnIndex: turn.turnIndex,
      proseVersion: turn.proseVersion,
    };
  }

  private rpcIsTaskTokenValid(pluginId: string, params: Record<string, unknown>): unknown {
    const token = typeof params.token === 'string' ? params.token : '';
    const expectedProse = parseFiniteNumber(params.expectedProseVersion);
    const result = this.taskEpoch.validate({
      token,
      pluginId,
      ...(typeof params.saveId === 'string' ? { saveId: params.saveId } : {}),
      ...(typeof params.turnId === 'string' ? { turnId: params.turnId } : {}),
      ...(expectedProse !== undefined ? { expectedProseVersion: expectedProse } : {}),
      ...(typeof params.proseBound === 'boolean' ? { proseBound: params.proseBound } : {}),
    });
    return result.ok
      ? { valid: true, turnIndex: result.record.turnIndex, proseVersion: result.record.proseVersion }
      : { valid: false, code: result.code, error: result.message };
  }

  private rpcTurnAttach(pluginId: string, params: Record<string, unknown>): unknown {
    const fail = (code: string, error: string): { ok: false; code: string; error: string } => ({
      ok: false,
      code,
      error,
    });
    const saveId = typeof params.saveId === 'string' ? params.saveId.trim() : '';
    const turnId = typeof params.turnId === 'string' ? params.turnId.trim() : '';
    const taskToken = typeof params.taskToken === 'string' ? params.taskToken.trim() : '';
    if (!saveId || !turnId) return fail('STALE_TARGET', 'saveId 与 turnId 必填');
    if (!taskToken) return fail('STALE_TASK_TOKEN', 'df.turn.attach 必须提供 taskToken');

    const kindParsed = AttachmentKindSchema.safeParse(params.kind);
    if (!kindParsed.success) return fail('INVALID_ATTACHMENT', '附件 kind 非法');
    const kind: AttachmentKind = kindParsed.data;
    const rawPolicy = params.invalidationPolicy;
    let requestedPolicy: AttachmentInvalidationPolicy | null = null;
    if (rawPolicy !== undefined && rawPolicy !== null) {
      const policyParsed = AttachmentInvalidationPolicySchema.safeParse(rawPolicy);
      if (!policyParsed.success) return fail('INVALID_ATTACHMENT', 'invalidationPolicy 非法');
      requestedPolicy = policyParsed.data;
    }
    const slotKey =
      typeof params.slotKey === 'string' && params.slotKey.trim()
        ? params.slotKey.trim().slice(0, 80)
        : null;
    const title =
      typeof params.title === 'string' && params.title.trim() ? params.title.trim().slice(0, 120) : null;
    const mimeType =
      typeof params.mimeType === 'string' && params.mimeType.trim()
        ? params.mimeType.trim().slice(0, 120)
        : null;
    let textContent: string | null = null;
    if (typeof params.textContent === 'string') {
      if (params.textContent.length > 200_000) {
        return fail('INVALID_ATTACHMENT', 'textContent 超过 200000 字符上限');
      }
      textContent = params.textContent;
    }
    if (params.jsonData !== undefined && !isJsonSerializable(params.jsonData)) {
      return fail('INVALID_ATTACHMENT', 'jsonData 必须可 JSON 序列化');
    }
    const meta =
      isPlainObject(params.meta) && isJsonSerializable(params.meta) ? params.meta : null;
    const expectedProseVersionRaw = parseFiniteNumber(params.expectedProseVersion);
    const expectedProseVersion =
      expectedProseVersionRaw !== undefined ? Math.floor(expectedProseVersionRaw) : undefined;

    // 内存态前置校验：过期/无效令牌、槽位不匹配与策略降级绝不 openSave 或写盘媒体
    const tokenIdentity = this.taskEpoch.validate({
      token: taskToken,
      turnId,
      pluginId,
      proseBound: false,
    });
    if (!tokenIdentity.ok) {
      return fail(tokenIdentity.code, tokenIdentity.message);
    }
    const record = tokenIdentity.record;
    // 以 taskToken 签发时绑定的失效策略为准，请求参数不得降级绕过 proseVersion 校验
    const invalidationPolicy: AttachmentInvalidationPolicy = record.invalidationPolicy;
    if (requestedPolicy !== null && requestedPolicy !== invalidationPolicy) {
      return fail('INVALID_ATTACHMENT', 'invalidationPolicy 与 taskToken 签发策略不一致');
    }
    // token 认领的 slotKey 必须与本次写回目标槽位严格一致，防止跨槽覆写其它任务的附件
    if ((record.slotKey ?? null) !== slotKey) {
      return fail('STALE_TASK_TOKEN', 'taskToken 绑定的 slotKey 与本次写回目标不一致');
    }
    let effectiveExpectedProse: number | undefined;
    if (invalidationPolicy === 'prose_bound') {
      effectiveExpectedProse = expectedProseVersion ?? record.proseVersion;
      if (record.proseVersion !== effectiveExpectedProse) {
        return fail(
          'STALE_PROSE_VERSION',
          `taskToken 绑定的 proseVersion=${record.proseVersion} 与期望 ${effectiveExpectedProse} 不一致`,
        );
      }
    }

    let mediaBuf: Buffer | null = null;
    let mediaExt = '';
    if (typeof params.mediaBase64 === 'string' && params.mediaBase64.trim()) {
      try {
        mediaBuf = Buffer.from(params.mediaBase64, 'base64');
      } catch {
        return fail('INVALID_ATTACHMENT', 'mediaBase64 解码失败');
      }
      if (mediaBuf.byteLength > 64 * 1024 * 1024) {
        return fail('INVALID_ATTACHMENT', '媒体文件超过 64MB 上限');
      }
      if (mediaBuf.byteLength === 0) {
        return fail('INVALID_ATTACHMENT', '媒体文件内容为空');
      }
      mediaExt =
        typeof params.mediaExt === 'string' && params.mediaExt.trim()
          ? params.mediaExt.trim()
          : extensionFromMime(mimeType);
    }

    let store: SaveStore;
    try {
      store = this.openSave(saveId);
    } catch {
      return fail('STALE_TARGET', `存档不存在：${saveId}`);
    }
    const metaInfo = store.getMeta();
    if (record.saveId !== metaInfo.id) {
      return fail('STALE_TARGET', 'taskToken 与目标存档不匹配');
    }
    const turn = store.getTurn(turnId);
    if (!turn) {
      return fail('STALE_TARGET', `目标回合不存在：${turnId}`);
    }
    if (invalidationPolicy === 'prose_bound' && turn.proseVersion !== effectiveExpectedProse) {
      return fail(
        'STALE_PROSE_VERSION',
        `回合正文已变更（当前 proseVersion=${turn.proseVersion}，期望 ${effectiveExpectedProse}）`,
      );
    }

    const mediaDir = getSaveMediaDir(path.dirname(store.filePath), metaInfo.id);
    const attachmentId = `att_${crypto.randomBytes(8).toString('hex')}`;
    let mediaFile: string | null = null;
    let mediaBytes: number | null = null;
    let writtenFilePath: string | null = null;

    if (mediaBuf) {
      try {
        const written = writeMediaAtomically({
          mediaDir,
          attachmentId,
          ext: mediaExt,
          mimeType,
          data: mediaBuf,
        });
        mediaFile = written.mediaFile;
        mediaBytes = written.mediaBytes;
        writtenFilePath = written.filePath;
      } catch (err) {
        return fail('INVALID_ATTACHMENT', `媒体写盘失败：${err instanceof Error ? err.message : String(err)}`);
      }
    }

    const cleanupWrittenMedia = (): void => {
      if (mediaFile) unlinkMediaFilesQuietly(mediaDir, [mediaFile]);
      void writtenFilePath;
    };

    try {
      const result = store.upsertTurnAttachment({
        id: attachmentId,
        turnId,
        pluginId,
        slotKey,
        kind,
        invalidationPolicy,
        title,
        mimeType,
        textContent,
        jsonData: params.jsonData !== undefined ? params.jsonData : undefined,
        mediaFile,
        mediaBytes,
        meta,
        ...(invalidationPolicy === 'prose_bound' && effectiveExpectedProse !== undefined
          ? { expectedProseVersion: effectiveExpectedProse }
          : {}),
      });
      if (result.replacedMediaFile) {
        unlinkMediaFilesQuietly(mediaDir, [result.replacedMediaFile]);
      }
      this.eventBus.publish({
        type: 'attachment.updated',
        saveId: metaInfo.id,
        turnId,
        pluginId,
        attachmentId: result.attachment.id,
        payload: {
          operation: 'upsert',
          attachmentRevision: result.attachmentRevision,
          replaced: result.replaced,
          slotKey,
        },
      });
      return {
        ok: true,
        attachment: result.attachment,
        attachmentRevision: result.attachmentRevision,
        replaced: result.replaced,
      };
    } catch (err) {
      cleanupWrittenMedia();
      if (err instanceof AttachmentWriteError) {
        return fail(err.code, err.message);
      }
      return fail('ATTACH_FAILED', err instanceof Error ? err.message : String(err));
    }
  }

  private async rpcTurnDeleteAttachment(pluginId: string, params: Record<string, unknown>): Promise<unknown> {
    const fail = (code: string, error: string): { ok: false; code: string; error: string } => ({
      ok: false,
      code,
      error,
    });
    const saveId = typeof params.saveId === 'string' ? params.saveId.trim() : '';
    const attachmentId = typeof params.attachmentId === 'string' ? params.attachmentId.trim() : '';
    if (!saveId || !attachmentId) {
      return fail('BAD_REQUEST', 'saveId 与 attachmentId 必填');
    }
    try {
      this.openSave(saveId);
    } catch {
      return fail('NOT_FOUND', `存档不存在：${saveId}`);
    }
    let outcome:
      | { ok: false; code: string; error: string }
      | {
          ok: true;
          mediaDir: string;
          mediaFile: string | null;
          saveId: string;
          turnId: string;
          attachmentRevision: number;
        };
    try {
      outcome = await this.lifecycle.mutateContentInPlace({
        rawSaveId: saveId,
        label: '插件删除附件',
        drain: { kind: 'none' },
        abortCopilot: false,
        run: (st, meta) => {
          const existing = st.getTurnAttachment(attachmentId);
          if (!existing) {
            return { ok: false as const, code: 'NOT_FOUND', error: `附件不存在：${attachmentId}` };
          }
          if (existing.pluginId !== pluginId) {
            return { ok: false as const, code: 'FORBIDDEN', error: '只能删除本插件创建的附件' };
          }
          const res = st.deleteTurnAttachment(attachmentId);
          if (!res.deleted) {
            return { ok: false as const, code: 'NOT_FOUND', error: `附件不存在：${attachmentId}` };
          }
          return {
            ok: true as const,
            mediaDir: getSaveMediaDir(path.dirname(st.filePath), meta.id),
            mediaFile: res.mediaFile,
            saveId: meta.id,
            turnId: existing.turnId,
            attachmentRevision: res.attachmentRevision,
          };
        },
      });
    } catch (err) {
      return fail(
        (err as { code?: string })?.code || 'DELETE_FAILED',
        err instanceof Error ? err.message : String(err),
      );
    }
    if (!outcome.ok) return outcome;
    if (outcome.mediaFile) {
      unlinkMediaFilesQuietly(outcome.mediaDir, [outcome.mediaFile]);
    }
    this.eventBus.publish({
      type: 'attachment.updated',
      saveId: outcome.saveId,
      turnId: outcome.turnId,
      pluginId,
      attachmentId,
      payload: {
        operation: 'delete',
        attachmentRevision: outcome.attachmentRevision,
      },
    });
    return { ok: true, attachmentRevision: outcome.attachmentRevision };
  }

  private async rpcApplyHeadStateOps(pluginId: string, params: Record<string, unknown>): Promise<unknown> {
    const saveId = typeof params.saveId === 'string' ? params.saveId.trim() : '';
    const expectedHeadTurnId =
      typeof params.expectedHeadTurnId === 'string' ? params.expectedHeadTurnId.trim() : '';
    const expectedTimelineRevision = Number(params.expectedTimelineRevision);
    const expectedContentRevision = Number(params.expectedContentRevision);
    if (
      !saveId ||
      !expectedHeadTurnId ||
      !Number.isInteger(expectedTimelineRevision) ||
      !Number.isInteger(expectedContentRevision)
    ) {
      throw Object.assign(
        new Error('applyHeadStateOps 必须提供 saveId / expectedHeadTurnId / expectedTimelineRevision / expectedContentRevision'),
        { code: 'BAD_REQUEST', status: 400 },
      );
    }
    if (!Array.isArray(params.ops) || params.ops.length < 1 || params.ops.length > 20) {
      throw Object.assign(new Error('ops 必须为 1–20 条数组'), { code: 'BAD_REQUEST', status: 400 });
    }
    const ops: ActionPluginStateOpCore[] = [];
    for (let i = 0; i < params.ops.length; i += 1) {
      const parsed = ActionPluginStateOpCoreSchema.safeParse(params.ops[i]);
      if (!parsed.success) {
        throw Object.assign(
          new Error(`ops[${i}] 非法：${parsed.error.issues[0]?.message || '无效'}`),
          { code: 'BAD_REQUEST', status: 400 },
        );
      }
      ops.push(parsed.data);
    }
    const result = await this.applyHeadStateOps({
      pluginId,
      rawSaveId: saveId,
      expectedHeadTurnId,
      expectedTimelineRevision,
      expectedContentRevision,
      ops,
    });
    return { ok: true, ...result };
  }

  /** 回合间强制快照 + AFTERMATH_BUSY 守卫的插件状态写入（REST 与 SDK 共用） */
  public async applyHeadStateOps(params: {
    pluginId: string;
    rawSaveId: string;
    expectedHeadTurnId: string;
    expectedTimelineRevision: number;
    expectedContentRevision: number;
    ops: ActionPluginStateOpCore[];
  }): Promise<{ states: ProjectedPluginState[]; contentRevision: number }> {
    const res = await this.lifecycle.mutateContentInPlace({
      rawSaveId: params.rawSaveId,
      label: '插件状态写入',
      drain: { kind: 'save_idle' },
      abortCopilot: true,
      validate: (store, meta) => {
        if (this.lifecycle.getAftermathStatus(meta.id).busy) {
          throw new SaveLifecycleHttpError(
            '后台场记正在结算上一回合，暂不能写入插件状态',
            409,
            'AFTERMATH_BUSY',
          );
        }
        if (
          meta.headTurnId !== params.expectedHeadTurnId ||
          meta.timelineRevision !== params.expectedTimelineRevision ||
          meta.contentRevision !== params.expectedContentRevision
        ) {
          throw new SaveLifecycleHttpError(
            '存档时间线或内容版本已变化，请刷新后重试',
            409,
            'REVISION_CONFLICT',
            meta.timelineRevision,
          );
        }
        const turn = store.getTurn(meta.headTurnId);
        if (!turn) {
          throw new SaveLifecycleHttpError('HEAD 回合不存在', 404);
        }
        return turn;
      },
      run: (store, meta, turn) => {
        store.appendPluginStateOpsAtTurn({
          turnId: turn.id,
          pluginId: params.pluginId,
          ops: params.ops,
          bumpContentRevision: true,
        });
        const states = store.projectPluginStatesAt(turn.id, turn.turnIndex, {
          enabledPluginIds: this.getEnabledPluginIds(),
        });
        return {
          states,
          contentRevision: store.getMeta().contentRevision,
          saveId: meta.id,
          turnId: turn.id,
          turnIndex: turn.turnIndex,
        };
      },
    });
    this.eventBus.publish({
      type: 'plugin.state_updated',
      saveId: res.saveId,
      turnId: res.turnId,
      turnIndex: res.turnIndex,
      pluginId: params.pluginId,
      payload: {
        contentRevision: res.contentRevision,
        stateCount: res.states.length,
      },
    });
    return {
      states: res.states,
      contentRevision: res.contentRevision,
    };
  }

  private rpcPushToClient(pluginId: string, payload: unknown): unknown {
    const safePayload = isPlainObject(payload) ? payload : { value: payload };
    this.eventBus.publish({
      type: 'plugin.push',
      pluginId,
      payload: safePayload,
    });
    return { ok: true };
  }

  // ==================== 关闭 ====================

  public async shutdown(): Promise<void> {
    this.shuttingDown = true;
    this.unsubscribeEventBus();
    this.rejectAllPending('插件宿主正在关闭');
    await this.stopHostProcess();
  }
}
