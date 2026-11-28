/**
 * 前端日志采集器（上报到服务端 POST /api/logs/client，落盘到 造梦工坊/logs/*.jsonl）
 *
 * 采集内容：
 *  - window.onerror / unhandledrejection / 资源加载失败 / React 渲染崩溃
 *  - console.error / console.warn
 *  - window.alert 弹窗原文（用户看到的报错弹窗 100% 留痕）
 *  - 所有 fetch：失败（含 "Failed to fetch" 服务不可达）记 warn/error，并保留最近 30 条请求作为「面包屑」
 *  - 工作区切换、窗口尺寸、UA 等环境上下文
 * 服务不可达时日志先存 localStorage，服务恢复后自动补传。
 */

export type ClientLogLevel = 'debug' | 'info' | 'warn' | 'error';

interface ClientLogEntry {
  ts: string;
  level: ClientLogLevel;
  event: string;
  msg: string;
  data?: unknown;
}

const QUEUE_KEY = 'df_log_queue_v1';
const MAX_QUEUE = 300;
const SESSION_ID = `s_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

let queue: ClientLogEntry[] = [];
let flushTimer: number | null = null;
let flushing = false;
let installed = false;
let context: Record<string, unknown> = {};
const breadcrumbs: Array<Record<string, unknown>> = [];

const origFetch: typeof fetch = typeof window !== 'undefined' ? window.fetch.bind(window) : (undefined as never);
const origAlert = typeof window !== 'undefined' ? window.alert.bind(window) : undefined;
const origConsoleError = console.error.bind(console);
const origConsoleWarn = console.warn.bind(console);

export function getSessionId(): string {
  return SESSION_ID;
}

function persistQueue(): void {
  try {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(queue.slice(-MAX_QUEUE)));
  } catch {
    /* ignore */
  }
}

function stringifyArg(a: unknown): string {
  if (a instanceof Error) return `${a.name}: ${a.message}${a.stack ? `\n${a.stack}` : ''}`;
  if (typeof a === 'string') return a;
  try {
    return JSON.stringify(a);
  } catch {
    return String(a);
  }
}

const LEVEL_RANK: Record<ClientLogLevel, number> = { debug: 0, info: 1, warn: 2, error: 3 };
let minLevel: ClientLogLevel = 'info';
let captureConsole = true;

/** 应用服务端下发的日志设置（前端据此过滤，减少无谓上报） */
export function applyClientLogSettings(s: { clientLevel?: ClientLogLevel; captureConsole?: boolean }): void {
  if (s.clientLevel && s.clientLevel in LEVEL_RANK) minLevel = s.clientLevel;
  if (typeof s.captureConsole === 'boolean') captureConsole = s.captureConsole;
}

async function refreshSettings(): Promise<void> {
  try {
    const res = await origFetch('/api/logs/settings');
    if (res.ok) {
      const j = (await res.json()) as { settings?: { clientLevel?: ClientLogLevel; captureConsole?: boolean } };
      if (j.settings) applyClientLogSettings(j.settings);
    }
  } catch {
    /* 服务不可达时沿用当前设置 */
  }
}

export function getClientEnvSummary(): Record<string, unknown> {
  return {
    session: SESSION_ID,
    url: typeof location !== 'undefined' ? location.href : '',
    ua: typeof navigator !== 'undefined' ? navigator.userAgent : '',
    viewport: typeof window !== 'undefined' ? `${window.innerWidth}x${window.innerHeight}@${window.devicePixelRatio}` : '',
    touch: typeof window !== 'undefined' && 'ontouchstart' in window,
    online: typeof navigator !== 'undefined' ? navigator.onLine : undefined,
    ...context,
    recentRequests: recentCrumbs(10),
  };
}

export function clientLog(level: ClientLogLevel, event: string, msg: string, data?: unknown): void {
  if (LEVEL_RANK[level] < LEVEL_RANK[minLevel]) return;
  const entry: ClientLogEntry = {
    ts: new Date().toISOString(),
    level,
    event,
    msg: msg.length > 3000 ? `${msg.slice(0, 3000)}…` : msg,
    data: { session: SESSION_ID, ...context, ...(data && typeof data === 'object' ? (data as object) : data !== undefined ? { value: data } : {}) },
  };
  queue.push(entry);
  if (queue.length > MAX_QUEUE) queue = queue.slice(-MAX_QUEUE);
  persistQueue();
  scheduleFlush(level === 'error' ? 200 : 1500);
}

function scheduleFlush(delay: number): void {
  if (flushTimer != null) return;
  flushTimer = window.setTimeout(() => {
    flushTimer = null;
    void flush();
  }, delay);
}

async function flush(): Promise<void> {
  if (flushing || queue.length === 0) return;
  flushing = true;
  const batch = queue.slice(0, 100);
  try {
    const res = await origFetch('/api/logs/client', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ entries: batch }),
      keepalive: true,
    });
    if (res.ok) {
      queue = queue.slice(batch.length);
      persistQueue();
    } else {
      scheduleFlush(8000);
    }
  } catch {
    // 服务不可达：保留在队列里，稍后重试
    scheduleFlush(8000);
  } finally {
    flushing = false;
    if (queue.length > 0 && flushTimer == null) scheduleFlush(1500);
  }
}

/** 记录当前所处位置（工作区/存档/世界包等），后续所有日志自动附带 */
export function setLogContext(patch: Record<string, unknown>): void {
  const workspaceChanged = 'workspace' in patch && patch.workspace !== context.workspace;
  const changed = Object.keys(patch).some((k) => context[k] !== patch[k]);
  context = { ...context, ...patch };
  if (changed) {
    addBreadcrumb({ type: 'context', ...patch });
    if (workspaceChanged) clientLog('info', 'nav', `切换工作区 → ${String(patch.workspace)}`);
  }
}

function addBreadcrumb(b: Record<string, unknown>): void {
  breadcrumbs.push({ t: new Date().toISOString().slice(11, 23), ...b });
  if (breadcrumbs.length > 30) breadcrumbs.shift();
}

function recentCrumbs(n = 12): Array<Record<string, unknown>> {
  return breadcrumbs.slice(-n);
}

export function installClientLogger(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;

  try {
    const saved = JSON.parse(localStorage.getItem(QUEUE_KEY) || '[]') as ClientLogEntry[];
    if (Array.isArray(saved)) queue = saved.concat(queue).slice(-MAX_QUEUE);
  } catch {
    /* ignore */
  }

  clientLog('info', 'page.load', '前端页面加载', {
    url: location.href,
    ua: navigator.userAgent,
    viewport: `${window.innerWidth}x${window.innerHeight}`,
    dpr: window.devicePixelRatio,
    touch: 'ontouchstart' in window,
    online: navigator.onLine,
  });

  window.addEventListener('error', (ev) => {
    const target = ev.target as (HTMLElement & { src?: string; href?: string }) | null;
    if (target && target !== (window as unknown) && (target.src || target.href)) {
      clientLog('error', 'resource.error', `资源加载失败 <${target.tagName.toLowerCase()}> ${target.src || target.href}`, {
        crumbs: recentCrumbs(),
      });
      return;
    }
    clientLog('error', 'window.error', ev.message || 'Script error', {
      file: ev.filename,
      line: ev.lineno,
      col: ev.colno,
      stack: ev.error instanceof Error ? ev.error.stack : undefined,
      crumbs: recentCrumbs(),
    });
  }, true);

  window.addEventListener('unhandledrejection', (ev) => {
    clientLog('error', 'unhandledrejection', stringifyArg(ev.reason), { crumbs: recentCrumbs() });
  });

  console.error = (...args: unknown[]) => {
    origConsoleError(...args);
    if (captureConsole) clientLog('error', 'console.error', args.map(stringifyArg).join(' '));
  };
  console.warn = (...args: unknown[]) => {
    origConsoleWarn(...args);
    if (captureConsole) clientLog('warn', 'console.warn', args.map(stringifyArg).join(' '));
  };

  // 弹窗原文留痕 —— 用户看到的每一个 alert 都会和「当时最近的请求」一起落盘
  if (origAlert) {
    window.alert = (message?: unknown) => {
      clientLog('error', 'alert', String(message ?? ''), { crumbs: recentCrumbs(15) });
      void flush();
      origAlert(message as string);
    };
  }

  // 全局 fetch 包装：记录失败、保留面包屑、携带会话 ID 供服务端对账
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const method = (init?.method || (typeof input === 'object' && 'method' in input ? input.method : 'GET') || 'GET').toUpperCase();
    const isApi = url.startsWith('/api/') || url.includes('/api/');
    if (!isApi || url.includes('/api/logs/')) return origFetch(input, init);

    const headers = new Headers(init?.headers || (typeof input === 'object' && 'headers' in input ? input.headers : undefined));
    headers.set('x-df-session', SESSION_ID);
    const started = performance.now();
    const short = url.replace(/^https?:\/\/[^/]+/, '');
    try {
      const res = await origFetch(input, { ...init, headers });
      const ms = Math.round(performance.now() - started);
      addBreadcrumb({ type: 'fetch', method, url: short, status: res.status, ms });
      if (!res.ok) {
        let body = '';
        try {
          body = (await res.clone().text()).slice(0, 500);
        } catch {
          /* ignore */
        }
        clientLog(res.status >= 500 ? 'error' : 'warn', 'fetch.http_error', `${method} ${short} → HTTP ${res.status}`, {
          method,
          url: short,
          status: res.status,
          ms,
          body,
          crumbs: recentCrumbs(),
        });
      } else {
        clientLog('debug', 'fetch.ok', `${method} ${short} → ${res.status} (${ms}ms)`, { ms });
      }
      return res;
    } catch (err) {
      const ms = Math.round(performance.now() - started);
      addBreadcrumb({ type: 'fetch', method, url: short, status: 'NETWORK_ERROR', ms });
      if ((err as { name?: string })?.name === 'AbortError') {
        clientLog('info', 'fetch.aborted', `${method} ${short} 已取消`, { ms });
      } else {
        clientLog('error', 'fetch.network_error', `${method} ${short} 网络失败：${stringifyArg(err)}（服务可能未运行/已崩溃/被代理拦截）`, {
          method,
          url: short,
          ms,
          online: navigator.onLine,
          crumbs: recentCrumbs(),
        });
      }
      throw err;
    }
  };

  window.addEventListener('online', () => {
    clientLog('info', 'net.online', '浏览器恢复联网');
    void flush();
  });
  window.addEventListener('offline', () => clientLog('warn', 'net.offline', '浏览器离线'));
  window.addEventListener('resize', (() => {
    let t: number | undefined;
    return () => {
      window.clearTimeout(t);
      t = window.setTimeout(
        () => addBreadcrumb({ type: 'resize', viewport: `${window.innerWidth}x${window.innerHeight}` }),
        400,
      );
    };
  })());
  window.addEventListener('beforeunload', () => {
    try {
      if (queue.length) navigator.sendBeacon('/api/logs/client', new Blob([JSON.stringify({ entries: queue.slice(0, 100) })], { type: 'application/json' }));
    } catch {
      /* ignore */
    }
  });

  void refreshSettings();
  window.setInterval(() => void refreshSettings(), 60_000);
  void flush();
}
