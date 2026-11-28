import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * 造梦工坊统一日志系统 v2（服务端 + 前端上报共用同一份 JSONL）
 *
 * 目录：`造梦工坊/logs/dreamforge-YYYY-MM-DD.jsonl`（当天最新）与 `...YYYY-MM-DD.N.jsonl`（超过单文件上限后滚动出的旧段）
 * 行格式：{ ts, level, src: 'server'|'client', event, msg, data? }
 * 事件命名：`类别.动作`，类别（category）如 http / turn / aftermath / llm / server / process / nav / alert …
 *
 * 能力：
 *  - 4 级分级（debug < info < warn < error），服务端/前端可分别设阈值，运行时热切换，持久化在 data/log-settings.json
 *  - 3 档详细程度（compact 精简 / normal 标准 / verbose 详尽：全量堆栈 + 请求体 + 成功请求全记录）
 *  - 自动脱敏（sk-xxx / Bearer / apiKey / authorization / token / password / cookie）
 *  - 单文件体积滚动、按天数与总容量自动清理
 *  - 过滤查询（级别/来源/类别/关键词/时间范围）、统计、导出 TXT/JSONL/JSON、清理、一键诊断包
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const LOG_DIR = process.env.DF_LOG_DIR
  ? path.resolve(process.env.DF_LOG_DIR)
  : path.resolve(__dirname, '../../logs');
const SETTINGS_PATH = path.resolve(__dirname, '../../data/log-settings.json');

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
export type LogSource = 'server' | 'client';
export type LogVerbosity = 'compact' | 'normal' | 'verbose';

export interface LogEntry {
  ts: string;
  level: LogLevel;
  src: LogSource;
  event: string;
  msg: string;
  data?: unknown;
}

export interface LogSettings {
  /** 服务端最低记录级别 */
  level: LogLevel;
  /** 前端上报最低级别（前端自身也据此过滤，减少无谓请求） */
  clientLevel: LogLevel;
  /** 详细程度 */
  verbosity: LogVerbosity;
  /** 前端是否捕获 console.error / console.warn */
  captureConsole: boolean;
  /** 日志保留天数 */
  retentionDays: number;
  /** 单个日志文件上限（MB），超过后滚动 */
  maxFileMB: number;
  /** 日志目录总容量上限（MB），超过后删除最旧文件 */
  maxTotalMB: number;
  /** 慢请求阈值（毫秒） */
  slowMs: number;
}

export const LEVELS: LogLevel[] = ['debug', 'info', 'warn', 'error'];
export const LEVEL_RANK: Record<LogLevel, number> = { debug: 0, info: 1, warn: 2, error: 3 };

function envLevel(): LogLevel {
  const v = (process.env.DF_LOG_LEVEL || 'info').toLowerCase() as LogLevel;
  return v in LEVEL_RANK ? v : 'info';
}

const DEFAULT_SETTINGS: LogSettings = {
  level: envLevel(),
  clientLevel: 'info',
  verbosity: 'normal',
  captureConsole: true,
  retentionDays: Number(process.env.DF_LOG_KEEP_DAYS || 14) || 14,
  maxFileMB: 20,
  maxTotalMB: 200,
  slowMs: 3000,
};

let settings: LogSettings = { ...DEFAULT_SETTINGS };

function clampNum(v: unknown, min: number, max: number, fallback: number): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

function normalizeSettings(raw: Partial<LogSettings>, base: LogSettings): LogSettings {
  const pickLevel = (v: unknown, fb: LogLevel): LogLevel => (LEVELS.includes(v as LogLevel) ? (v as LogLevel) : fb);
  const verb = (['compact', 'normal', 'verbose'] as const).includes(raw.verbosity as LogVerbosity)
    ? (raw.verbosity as LogVerbosity)
    : base.verbosity;
  return {
    level: pickLevel(raw.level, base.level),
    clientLevel: pickLevel(raw.clientLevel, base.clientLevel),
    verbosity: verb,
    captureConsole: typeof raw.captureConsole === 'boolean' ? raw.captureConsole : base.captureConsole,
    retentionDays: clampNum(raw.retentionDays ?? base.retentionDays, 1, 365, base.retentionDays),
    maxFileMB: clampNum(raw.maxFileMB ?? base.maxFileMB, 1, 500, base.maxFileMB),
    maxTotalMB: clampNum(raw.maxTotalMB ?? base.maxTotalMB, 10, 5000, base.maxTotalMB),
    slowMs: clampNum(raw.slowMs ?? base.slowMs, 200, 120000, base.slowMs),
  };
}

export function loadLogSettings(): LogSettings {
  try {
    if (fs.existsSync(SETTINGS_PATH)) {
      const raw = JSON.parse(fs.readFileSync(SETTINGS_PATH, 'utf8')) as Partial<LogSettings>;
      settings = normalizeSettings(raw, DEFAULT_SETTINGS);
    }
  } catch {
    settings = { ...DEFAULT_SETTINGS };
  }
  return settings;
}

export function getLogSettings(): LogSettings {
  return { ...settings };
}

export function updateLogSettings(patch: Partial<LogSettings>): LogSettings {
  settings = normalizeSettings(patch, settings);
  try {
    fs.mkdirSync(path.dirname(SETTINGS_PATH), { recursive: true });
    fs.writeFileSync(SETTINGS_PATH, JSON.stringify(settings, null, 2), 'utf8');
  } catch {
    /* ignore */
  }
  writeLog('info', 'server', 'logging.settings', '日志设置已更新', settings);
  return { ...settings };
}

export function resetLogSettings(): LogSettings {
  return updateLogSettings({ ...DEFAULT_SETTINGS });
}

// ---------------------------------------------------------------- 脱敏 / 截断

const MAX_STR = 4000;
const MAX_DEPTH = 5;
const SENSITIVE_KEY = /(api[-_]?key|authorization|secret|password|passwd|token|cookie)/i;

function redactString(s: string, max = MAX_STR): string {
  let out = s
    .replace(/sk-[A-Za-z0-9_\-]{8,}/g, 'sk-***')
    .replace(/(Bearer\s+)[A-Za-z0-9_\-.=]{8,}/gi, '$1***')
    .replace(/((?:api[-_]?key|token|secret)["'\s:=]+)[A-Za-z0-9_\-.]{12,}/gi, '$1***');
  if (out.length > max) out = `${out.slice(0, max)}…[+${out.length - max} chars]`;
  return out;
}

function stackLines(): number {
  return settings.verbosity === 'verbose' ? 24 : settings.verbosity === 'compact' ? 3 : 8;
}

export function sanitizeForLog(value: unknown, depth = 0): unknown {
  if (value == null) return value;
  if (typeof value === 'string') return redactString(value, settings.verbosity === 'verbose' ? 12000 : MAX_STR);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (value instanceof Error) {
    const stack = (value.stack || '').split('\n').slice(0, stackLines()).join('\n');
    return { name: value.name, message: redactString(value.message), stack: redactString(stack) };
  }
  if (depth >= MAX_DEPTH) return '[depth-limit]';
  if (Array.isArray(value)) {
    const arr = value.slice(0, 60).map((v) => sanitizeForLog(v, depth + 1));
    if (value.length > 60) arr.push(`[+${value.length - 60} items]`);
    return arr;
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>).slice(0, 60)) {
      out[k] = SENSITIVE_KEY.test(k) ? '***' : sanitizeForLog(v, depth + 1);
    }
    return out;
  }
  return String(value);
}

// ---------------------------------------------------------------- 文件管理（按天 + 体积滚动）

function pad(n: number, w = 2): string {
  return String(n).padStart(w, '0');
}

function dayStamp(d = new Date()): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const FILE_RE = /^dreamforge-(\d{4}-\d{2}-\d{2})(?:\.(\d+))?\.jsonl$/;

let dirReady = false;
function ensureDir(): void {
  if (dirReady) return;
  try {
    fs.mkdirSync(LOG_DIR, { recursive: true });
    dirReady = true;
  } catch {
    /* 日志目录创建失败时静默降级为仅控制台 */
  }
}

let curFile = '';
let curSize = 0;

function currentLogFile(): string {
  const name = `dreamforge-${dayStamp()}.jsonl`;
  const full = path.join(LOG_DIR, name);
  if (curFile !== full) {
    curFile = full;
    try {
      curSize = fs.existsSync(full) ? fs.statSync(full).size : 0;
    } catch {
      curSize = 0;
    }
  }
  return full;
}

function rotateIfNeeded(): void {
  if (curSize < settings.maxFileMB * 1024 * 1024) return;
  try {
    const base = path.basename(curFile).replace(/\.jsonl$/, '');
    let idx = 1;
    while (fs.existsSync(path.join(LOG_DIR, `${base}.${idx}.jsonl`))) idx += 1;
    fs.renameSync(curFile, path.join(LOG_DIR, `${base}.${idx}.jsonl`));
    curSize = 0;
  } catch {
    /* ignore */
  }
}

export interface LogFileInfo {
  name: string;
  bytes: number;
  modified: string;
  date: string;
  part: number;
}

/** 按时间从旧到新排序（同一天：旧滚动段 .1 .2 … 在前，当天最新文件在后） */
export function listLogFiles(): LogFileInfo[] {
  ensureDir();
  try {
    const out: LogFileInfo[] = [];
    for (const name of fs.readdirSync(LOG_DIR)) {
      const m = FILE_RE.exec(name);
      if (!m) continue;
      const st = fs.statSync(path.join(LOG_DIR, name));
      out.push({
        name,
        bytes: st.size,
        modified: st.mtime.toISOString(),
        date: m[1],
        part: m[2] ? Number(m[2]) : Number.MAX_SAFE_INTEGER,
      });
    }
    return out.sort((a, b) => (a.date === b.date ? a.part - b.part : a.date < b.date ? -1 : 1));
  } catch {
    return [];
  }
}

export function pruneOldLogs(): { removed: number } {
  let removed = 0;
  const cutoff = Date.now() - settings.retentionDays * 86400_000;
  let files = listLogFiles();
  for (const f of files) {
    if (Date.parse(f.modified) < cutoff && f.name !== path.basename(curFile)) {
      try {
        fs.unlinkSync(path.join(LOG_DIR, f.name));
        removed += 1;
      } catch {
        /* ignore */
      }
    }
  }
  files = listLogFiles();
  let total = files.reduce((s, f) => s + f.bytes, 0);
  const cap = settings.maxTotalMB * 1024 * 1024;
  for (const f of files) {
    if (total <= cap) break;
    if (f.name === path.basename(curFile)) continue;
    try {
      fs.unlinkSync(path.join(LOG_DIR, f.name));
      total -= f.bytes;
      removed += 1;
    } catch {
      /* ignore */
    }
  }
  return { removed };
}

// ---------------------------------------------------------------- 写入

export function shouldLog(level: LogLevel, src: LogSource = 'server'): boolean {
  const min = src === 'server' ? settings.level : settings.clientLevel;
  return LEVEL_RANK[level] >= LEVEL_RANK[min];
}

export function writeLog(
  level: LogLevel,
  src: LogSource,
  event: string,
  msg: string,
  data?: unknown,
  tsOverride?: string,
): void {
  if (!shouldLog(level, src)) return;
  const entry: LogEntry = {
    ts: tsOverride || new Date().toISOString(),
    level,
    src,
    event,
    msg: redactString(String(msg)),
  };
  // 精简模式：info/debug 不带附加数据（warn/error 仍保留以便排查）
  const keepData = settings.verbosity !== 'compact' || LEVEL_RANK[level] >= LEVEL_RANK.warn;
  if (data !== undefined && keepData) entry.data = sanitizeForLog(data);
  ensureDir();
  try {
    const file = currentLogFile();
    const line = `${JSON.stringify(entry)}\n`;
    fs.appendFileSync(file, line, 'utf8');
    curSize += Buffer.byteLength(line);
    rotateIfNeeded();
  } catch {
    /* ignore */
  }
  if (src === 'server' && LEVEL_RANK[level] >= LEVEL_RANK.warn) {
    const tag = level === 'error' ? '❌' : '⚠️';
    console.error(`${tag} [${event}] ${entry.msg}`);
  }
}

export const log = {
  debug: (event: string, msg: string, data?: unknown) => writeLog('debug', 'server', event, msg, data),
  info: (event: string, msg: string, data?: unknown) => writeLog('info', 'server', event, msg, data),
  warn: (event: string, msg: string, data?: unknown) => writeLog('warn', 'server', event, msg, data),
  error: (event: string, msg: string, data?: unknown) => writeLog('error', 'server', event, msg, data),
};

/** 前端批量上报入口（时间戳沿用客户端，便于与服务端请求日志对齐） */
export function writeClientLogs(entries: unknown): number {
  if (!Array.isArray(entries)) return 0;
  let n = 0;
  for (const raw of entries.slice(0, 200)) {
    if (!raw || typeof raw !== 'object') continue;
    const e = raw as Record<string, unknown>;
    const level = LEVELS.includes(e.level as LogLevel) ? (e.level as LogLevel) : 'info';
    const ts = typeof e.ts === 'string' && !Number.isNaN(Date.parse(e.ts)) ? e.ts : undefined;
    writeLog(level, 'client', String(e.event || 'client'), String(e.msg ?? ''), e.data, ts);
    n += 1;
  }
  return n;
}

/**
 * 带日志的 fetch（用于所有外部 LLM / 向量 / 重排调用）：
 * 记录目标主机、模型、耗时、状态码；失败时记录响应片段与错误；verbose 档额外记录请求规模。
 */
export async function loggedFetch(label: string, url: string, init: RequestInit): Promise<Response> {
  const started = Date.now();
  let model: string | undefined;
  let reqChars = 0;
  let stream: boolean | undefined;
  if (typeof init.body === 'string') {
    reqChars = init.body.length;
    try {
      const parsed = JSON.parse(init.body) as { model?: string; stream?: boolean };
      model = parsed.model;
      stream = parsed.stream;
    } catch {
      /* ignore */
    }
  }
  let host = url;
  try {
    host = new URL(url).host;
  } catch {
    /* ignore */
  }
  try {
    const res = await fetch(url, init);
    const ms = Date.now() - started;
    if (!res.ok) {
      let body = '';
      try {
        body = (await res.clone().text()).slice(0, 600);
      } catch {
        /* ignore */
      }
      writeLog('warn', 'server', `llm.${label}`, `${label} ${model || ''} → HTTP ${res.status} (${ms}ms)`, {
        host,
        model,
        status: res.status,
        ms,
        body,
      });
    } else {
      const slow = ms > settings.slowMs * 3;
      writeLog(slow ? 'warn' : 'debug', 'server', `llm.${label}`, `${label} ${model || ''} → ${res.status} (${ms}ms${stream ? ' 首包' : ''})`, {
        host,
        model,
        status: res.status,
        ms,
        stream,
        reqChars,
      });
    }
    return res;
  } catch (err) {
    const ms = Date.now() - started;
    const timeout = err instanceof Error && /timeout|aborted/i.test(`${err.name} ${err.message}`);
    writeLog('error', 'server', `llm.${label}`, `${label} ${model || ''} ${timeout ? '超时/中止' : '网络失败'} (${ms}ms)：${err instanceof Error ? err.message : String(err)}`, {
      host,
      model,
      ms,
      reqChars,
      error: err,
    });
    throw err;
  }
}

// ---------------------------------------------------------------- 查询 / 统计 / 导出

export function categoryOf(event: string): string {
  const i = event.indexOf('.');
  return i > 0 ? event.slice(0, i) : event;
}

export interface QueryOptions {
  lines?: number;
  /** 精确级别集合（优先于 minLevel） */
  levels?: LogLevel[];
  minLevel?: LogLevel;
  src?: LogSource;
  /** 类别（event 首段）或事件子串 */
  category?: string;
  event?: string;
  /** 关键词（不区分大小写，匹配 event/msg/data） */
  q?: string;
  /** 起止时间（ISO 字符串或毫秒时间戳） */
  since?: string | number;
  until?: string | number;
  /** 指定单个文件；缺省则从最新往回扫描 */
  file?: string;
  /** 缺省最多扫描最近多少个文件 */
  maxFiles?: number;
}

function toMs(v: string | number | undefined): number | undefined {
  if (v === undefined || v === '') return undefined;
  if (typeof v === 'number') return v;
  if (/^\d+$/.test(v)) return Number(v);
  const t = Date.parse(v);
  return Number.isNaN(t) ? undefined : t;
}

function matchEntry(e: LogEntry, o: QueryOptions, sinceMs?: number, untilMs?: number, q?: string): boolean {
  if (o.levels && o.levels.length) {
    if (!o.levels.includes(e.level)) return false;
  } else if (o.minLevel && LEVEL_RANK[e.level] < LEVEL_RANK[o.minLevel]) return false;
  if (o.src && e.src !== o.src) return false;
  if (o.category && !(categoryOf(e.event) === o.category || e.event.includes(o.category))) return false;
  if (o.event && !e.event.includes(o.event)) return false;
  if (sinceMs !== undefined || untilMs !== undefined) {
    const t = Date.parse(e.ts);
    if (sinceMs !== undefined && t < sinceMs) return false;
    if (untilMs !== undefined && t > untilMs) return false;
  }
  if (q) {
    const hay = `${e.event} ${e.msg} ${e.data === undefined ? '' : JSON.stringify(e.data)}`.toLowerCase();
    if (!hay.includes(q)) return false;
  }
  return true;
}

/** 返回按时间升序的最近 N 条匹配日志 */
export function queryLogs(o: QueryOptions = {}): { entries: LogEntry[]; truncated: boolean } {
  const want = Math.min(Math.max(o.lines ?? 200, 1), 20000);
  const sinceMs = toMs(o.since);
  const untilMs = toMs(o.until);
  const infos = listLogFiles();
  let picked: LogFileInfo[];
  if (o.file) {
    picked = infos.filter((f) => f.name === path.basename(o.file!));
  } else {
    picked = infos.slice(-(o.maxFiles ?? 6)).reverse();
    // 文件最后修改时间早于 since 的整个文件都可跳过（留 60s 余量给客户端补传）
    if (sinceMs !== undefined) picked = picked.filter((f) => Date.parse(f.modified) >= sinceMs - 60_000);
  }
  const q = o.q?.trim().toLowerCase() || undefined;
  const out: LogEntry[] = [];
  let truncated = false;
  outer: for (const info of picked) {
    let text = '';
    try {
      text = fs.readFileSync(path.join(LOG_DIR, info.name), 'utf8');
    } catch {
      continue;
    }
    const lines = text.split('\n');
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      if (!lines[i]) continue;
      let e: LogEntry;
      try {
        e = JSON.parse(lines[i]) as LogEntry;
      } catch {
        continue;
      }
      if (!matchEntry(e, o, sinceMs, untilMs, q)) continue;
      out.push(e);
      if (out.length >= want) {
        truncated = true;
        break outer;
      }
    }
  }
  out.sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0));
  return { entries: out, truncated };
}

/** 兼容旧接口 */
export function tailLogs(opts: { lines?: number; level?: LogLevel; src?: LogSource; event?: string; file?: string } = {}): LogEntry[] {
  return queryLogs({ lines: opts.lines, minLevel: opts.level, src: opts.src, event: opts.event, file: opts.file }).entries;
}

export interface LogStats {
  total: number;
  byLevel: Record<LogLevel, number>;
  bySource: Record<LogSource, number>;
  byCategory: Record<string, number>;
  firstTs?: string;
  lastTs?: string;
  scannedFiles: number;
  files: LogFileInfo[];
  totalBytes: number;
  dir: string;
}

export function statsLogs(o: Pick<QueryOptions, 'since' | 'until' | 'maxFiles'> = {}): LogStats {
  const files = listLogFiles();
  const scan = files.slice(-(o.maxFiles ?? 8));
  const sinceMs = toMs(o.since);
  const untilMs = toMs(o.until);
  const byLevel: Record<LogLevel, number> = { debug: 0, info: 0, warn: 0, error: 0 };
  const bySource: Record<LogSource, number> = { server: 0, client: 0 };
  const byCategory: Record<string, number> = {};
  let total = 0;
  let firstTs: string | undefined;
  let lastTs: string | undefined;
  for (const f of scan) {
    let text = '';
    try {
      text = fs.readFileSync(path.join(LOG_DIR, f.name), 'utf8');
    } catch {
      continue;
    }
    for (const line of text.split('\n')) {
      if (!line) continue;
      try {
        const e = JSON.parse(line) as LogEntry;
        const t = Date.parse(e.ts);
        if (sinceMs !== undefined && t < sinceMs) continue;
        if (untilMs !== undefined && t > untilMs) continue;
        total += 1;
        byLevel[e.level] = (byLevel[e.level] || 0) + 1;
        bySource[e.src] = (bySource[e.src] || 0) + 1;
        const c = categoryOf(e.event);
        byCategory[c] = (byCategory[c] || 0) + 1;
        if (!firstTs || e.ts < firstTs) firstTs = e.ts;
        if (!lastTs || e.ts > lastTs) lastTs = e.ts;
      } catch {
        /* skip */
      }
    }
  }
  return {
    total,
    byLevel,
    bySource,
    byCategory,
    firstTs,
    lastTs,
    scannedFiles: scan.length,
    files,
    totalBytes: files.reduce((s, f) => s + f.bytes, 0),
    dir: LOG_DIR,
  };
}

export type TextDetail = 'none' | 'brief' | 'full';

function localStamp(ts: string): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return ts;
  return `${dayStamp(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
}

export function formatEntryText(e: LogEntry, detail: TextDetail = 'brief'): string {
  const lvl = e.level.toUpperCase().padEnd(5);
  const head = `${localStamp(e.ts)} ${lvl} [${e.src === 'server' ? 'SRV' : 'WEB'}] ${e.event.padEnd(18)} ${e.msg}`;
  if (detail === 'none' || e.data === undefined) return head;
  if (detail === 'brief') {
    let s = JSON.stringify(e.data);
    if (s.length > 700) s = `${s.slice(0, 700)}…`;
    return `${head}\n      ↳ ${s}`;
  }
  return `${head}\n${JSON.stringify(e.data, null, 2)
    .split('\n')
    .map((l) => `      ${l}`)
    .join('\n')}`;
}

export function exportLogsText(o: QueryOptions, detail: TextDetail, header?: string): string {
  const { entries, truncated } = queryLogs({ ...o, lines: o.lines ?? 20000 });
  const lines: string[] = [];
  lines.push('==================== 造梦工坊 DreamForge 运行日志导出 ====================');
  lines.push(`导出时间：${localStamp(new Date().toISOString())}`);
  lines.push(`条目数：${entries.length}${truncated ? '（已达上限，仅含最近部分）' : ''}`);
  const f: string[] = [];
  if (o.levels?.length) f.push(`级别=${o.levels.join('/')}`);
  else if (o.minLevel) f.push(`级别≥${o.minLevel}`);
  if (o.src) f.push(`来源=${o.src}`);
  if (o.category) f.push(`类别=${o.category}`);
  if (o.q) f.push(`关键词=${o.q}`);
  if (o.since) f.push(`起=${String(o.since)}`);
  if (f.length) lines.push(`过滤条件：${f.join(' · ')}`);
  lines.push('图例：SRV=服务端  WEB=浏览器端  ｜ 级别 DEBUG < INFO < WARN < ERROR');
  if (header) lines.push('', header);
  lines.push('==========================================================================', '');
  for (const e of entries) lines.push(formatEntryText(e, detail));
  return `${lines.join('\n')}\n`;
}

export function exportLogsJsonl(o: QueryOptions): string {
  const { entries } = queryLogs({ ...o, lines: o.lines ?? 20000 });
  return `${entries.map((e) => JSON.stringify(e)).join('\n')}\n`;
}

export function clearLogs(opts: { file?: string; olderThanDays?: number } = {}): { removed: number; truncatedCurrent: boolean } {
  let removed = 0;
  let truncatedCurrent = false;
  const cutoff = opts.olderThanDays !== undefined ? Date.now() - opts.olderThanDays * 86400_000 : undefined;
  for (const f of listLogFiles()) {
    if (opts.file && f.name !== path.basename(opts.file)) continue;
    if (cutoff !== undefined && Date.parse(f.modified) >= cutoff) continue;
    const full = path.join(LOG_DIR, f.name);
    try {
      if (full === curFile) {
        fs.writeFileSync(full, '', 'utf8');
        curSize = 0;
        truncatedCurrent = true;
      } else {
        fs.unlinkSync(full);
      }
      removed += 1;
    } catch {
      /* ignore */
    }
  }
  writeLog('info', 'server', 'logging.clear', `日志已清理（${removed} 个文件${opts.olderThanDays !== undefined ? `，早于 ${opts.olderThanDays} 天` : ''}）`);
  return { removed, truncatedCurrent };
}

// ---------------------------------------------------------------- 进程级兜底

let processHooksInstalled = false;
/** 进程级兜底：未捕获异常/未处理 Promise 拒绝只记录日志，不让服务静默崩溃 */
export function installProcessHooks(): void {
  if (processHooksInstalled) return;
  processHooksInstalled = true;
  process.on('uncaughtException', (err) => {
    log.error('process.uncaughtException', err instanceof Error ? err.message : String(err), err);
  });
  process.on('unhandledRejection', (reason) => {
    log.error(
      'process.unhandledRejection',
      reason instanceof Error ? reason.message : String(reason),
      reason,
    );
  });
  process.on('exit', (code) => {
    writeLog('info', 'server', 'process.exit', `进程退出 code=${code}`);
  });
  for (const sig of ['SIGINT', 'SIGTERM'] as const) {
    process.on(sig, () => {
      writeLog('info', 'server', 'process.signal', `收到 ${sig}，服务即将退出`);
      process.exit(0);
    });
  }
}

loadLogSettings();
