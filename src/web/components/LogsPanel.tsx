import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownToLine,
  ClipboardCopy,
  Radio,
  RefreshCw,
  Save,
  Search,
  Settings2,
  Stethoscope,
  Trash2,
  X,
} from 'lucide-react';
import { notifyAuthRequired } from '../api.js';
import { applyClientLogSettings, getClientEnvSummary } from '../logger.js';
import { DfSelect } from './DfSelect.js';
import { useConfirmDialog } from './DialogModal.js';

type Level = 'debug' | 'info' | 'warn' | 'error';
type Verbosity = 'compact' | 'normal' | 'verbose';

interface LogEntry {
  ts: string;
  level: Level;
  src: 'server' | 'client';
  event: string;
  msg: string;
  data?: unknown;
}

interface LogSettings {
  level: Level;
  clientLevel: Level;
  verbosity: Verbosity;
  captureConsole: boolean;
  retentionDays: number;
  maxFileMB: number;
  maxTotalMB: number;
  slowMs: number;
}

interface LogStats {
  total: number;
  byLevel: Record<Level, number>;
  bySource: Record<'server' | 'client', number>;
  byCategory: Record<string, number>;
  files: Array<{ name: string; bytes: number }>;
  totalBytes: number;
  dir: string;
}

const LEVELS: Level[] = ['debug', 'info', 'warn', 'error'];
const LEVEL_META: Record<Level, { label: string; color: string; desc: string }> = {
  debug: { label: 'DEBUG', color: 'var(--log-debug)', desc: '调试细节（请求成功、LLM 调用等）' },
  info: { label: 'INFO', color: 'var(--log-info)', desc: '常规事件（请求、启动、导航）' },
  warn: { label: 'WARN', color: 'var(--log-warn)', desc: '警告（4xx、慢请求、LLM 非 200）' },
  error: { label: 'ERROR', color: 'var(--log-error)', desc: '错误（5xx、异常、弹窗、崩溃）' },
};

const RANGES: Array<{ value: string; label: string; minutes?: number }> = [
  { value: '5m', label: '5 分钟', minutes: 5 },
  { value: '30m', label: '30 分钟', minutes: 30 },
  { value: '1h', label: '1 小时', minutes: 60 },
  { value: '6h', label: '6 小时', minutes: 360 },
  { value: '24h', label: '24 小时', minutes: 1440 },
  { value: 'all', label: '全部' },
];

const DETAIL_MODES: Array<{ value: 'compact' | 'normal' | 'expanded'; label: string }> = [
  { value: 'compact', label: '简洁' },
  { value: 'normal', label: '标准' },
  { value: 'expanded', label: '展开' },
];

const RENDER_BATCH = 200;

interface LogRowProps {
  entry: LogEntry;
  rowKey: string;
  open: boolean;
  multiDay: boolean;
  detailMode: 'compact' | 'normal' | 'expanded';
  onToggleExpand: (k: string) => void;
  onCopy: (entry: LogEntry) => void;
}

const LogRow = React.memo<LogRowProps>(
  ({ entry: e, rowKey: k, open, multiDay, detailMode, onToggleExpand, onCopy }) => {
    const meta = LEVEL_META[e.level];
    const hasData = e.data !== undefined;
    const wrap = detailMode !== 'compact' || open;
    const formattedData = useMemo(() => {
      if (!open || !hasData) return null;
      return JSON.stringify(e.data, null, 2);
    }, [open, hasData, e.data]);

    return (
      <div
        className="df-log-row group border-l-[3px] px-3 py-1.5 sm:px-4"
        style={{
          borderLeftColor: meta.color,
          background:
            e.level === 'error'
              ? 'color-mix(in srgb, var(--log-error) 7%, transparent)'
              : e.level === 'warn'
                ? 'color-mix(in srgb, var(--log-warn) 5%, transparent)'
                : undefined,
        }}
      >
        <div
          className="flex cursor-pointer flex-wrap items-baseline gap-x-2 gap-y-0.5 sm:flex-nowrap"
          onClick={() => hasData && onToggleExpand(k)}
        >
          <span className="df-tabular shrink-0 font-mono text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
            {fmtTime(e.ts, multiDay)}
          </span>
          <span
            className="shrink-0 rounded px-1.5 py-px font-mono text-[10px] font-bold"
            style={{ background: `color-mix(in srgb, ${meta.color} 16%, transparent)`, color: meta.color }}
          >
            {meta.label}
          </span>
          <span
            className="shrink-0 rounded px-1.5 py-px text-[10px] font-medium"
            style={{
              background: e.src === 'server' ? 'var(--accent-secondary-soft)' : 'var(--accent-primary-soft)',
              color: e.src === 'server' ? 'var(--accent-secondary)' : 'var(--accent-primary)',
            }}
          >
            {e.src === 'server' ? '服务端' : '前端'}
          </span>
          {detailMode !== 'compact' && (
            <span className="shrink-0 font-mono text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
              {e.event}
            </span>
          )}
          <span
            className={`min-w-0 flex-1 font-mono text-[11.5px] leading-relaxed ${wrap ? 'break-all whitespace-pre-wrap' : 'truncate'}`}
            style={{ color: e.level === 'debug' ? 'var(--text-muted)' : 'var(--text-main)' }}
          >
            {e.msg}
          </span>
          {hasData && detailMode !== 'compact' && (
            <span className="shrink-0 text-[10px]" style={{ color: 'var(--text-muted)' }}>
              {open ? '▾' : '▸'}
            </span>
          )}
        </div>
        {formattedData !== null && (
          <div className="mt-1.5 flex items-start gap-2">
            <pre
              className="df-surface min-w-0 flex-1 overflow-x-auto whitespace-pre-wrap break-all rounded-lg p-2.5 font-mono text-[11px] leading-relaxed"
              style={{ color: 'var(--text-secondary)' }}
            >
              {formattedData}
            </pre>
            <button
              type="button"
              className="df-btn-ghost h-7 w-7 shrink-0 p-0"
              title="复制此条"
              onClick={(ev) => {
                ev.stopPropagation();
                onCopy(e);
              }}
            >
              <ClipboardCopy className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>
    );
  },
);

const LIMITS = [200, 500, 1000, 2000, 5000];

function fmtTime(ts: string, withDate: boolean): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return ts;
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  const t = `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;
  return withDate ? `${p(d.getMonth() + 1)}-${p(d.getDate())} ${t}` : t;
}

function fmtBytes(n: number): string {
  if (n < 1024) return `${n}B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)}KB`;
  return `${(n / 1024 / 1024).toFixed(2)}MB`;
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through */
  }
  try {
    // 非 HTTPS（如手机通过局域网 IP 访问）时的降级复制
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

function entryToText(e: LogEntry, full = false): string {
  const head = `${new Date(e.ts).toLocaleString('zh-CN', { hour12: false })}.${String(new Date(e.ts).getMilliseconds()).padStart(3, '0')} ${e.level.toUpperCase().padEnd(5)} [${e.src === 'server' ? 'SRV' : 'WEB'}] ${e.event} ${e.msg}`;
  if (e.data === undefined) return head;
  return `${head}\n    ↳ ${full ? JSON.stringify(e.data, null, 2) : JSON.stringify(e.data)}`;
}

interface LogsPanelProps {
  onToast?: (msg: string) => void;
}

export const LogsPanel: React.FC<LogsPanelProps> = ({ onToast }) => {
  const { confirm, confirmDialog } = useConfirmDialog();
  const [levels, setLevels] = useState<Set<Level>>(new Set(['info', 'warn', 'error']));
  const [srcFilter, setSrcFilter] = useState<'all' | 'server' | 'client'>('all');
  const [category, setCategory] = useState('');
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [range, setRange] = useState('1h');
  const [limit, setLimit] = useState(500);
  const [live, setLive] = useState(true);
  const [reverse, setReverse] = useState(false);
  const [detailMode, setDetailMode] = useState<'compact' | 'normal' | 'expanded'>('normal');
  const [entries, setEntries] = useState<LogEntry[]>([]);
  const [truncated, setTruncated] = useState(false);
  const [stats, setStats] = useState<LogStats | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const [settings, setSettings] = useState<LogSettings | null>(null);
  const [settingsDraft, setSettingsDraft] = useState<LogSettings | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);

  const listRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);

  const showToast = useCallback(
    (msg: string) => {
      onToast?.(msg);
    },
    [onToast],
  );

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedQuery(query.trim()), 300);
    return () => window.clearTimeout(t);
  }, [query]);

  const rangeMinutes = RANGES.find((r) => r.value === range)?.minutes;

  const filterParams = useMemo(() => {
    const p = new URLSearchParams();
    if (levels.size > 0 && levels.size < 4) p.set('levels', [...levels].join(','));
    if (srcFilter !== 'all') p.set('src', srcFilter);
    if (category) p.set('category', category);
    if (debouncedQuery) p.set('q', debouncedQuery);
    if (rangeMinutes) p.set('sinceMinutes', String(rangeMinutes));
    return p;
  }, [levels, srcFilter, category, debouncedQuery, rangeMinutes]);

  const load = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const p = new URLSearchParams(filterParams);
        p.set('lines', String(limit));
        p.set('maxFiles', '10');
        const sp = new URLSearchParams();
        if (rangeMinutes) sp.set('sinceMinutes', String(rangeMinutes));
        const [tailRes, statRes] = await Promise.all([
          fetch(`/api/logs/tail?${p.toString()}`),
          fetch(`/api/logs/stats?${sp.toString()}`),
        ]);
        if (tailRes.status === 401 || statRes.status === 401) notifyAuthRequired();
        if (!tailRes.ok) throw new Error(`HTTP ${tailRes.status}`);
        const tail = (await tailRes.json()) as { entries: LogEntry[]; truncated: boolean };
        setEntries(tail.entries);
        setTruncated(tail.truncated);
        if (statRes.ok) setStats((await statRes.json()) as LogStats);
        setLoadError(null);
      } catch (err) {
        setLoadError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoading(false);
      }
    },
    [filterParams, limit, rangeMinutes],
  );

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!live) return;
    const id = window.setInterval(() => void load(true), 2500);
    return () => window.clearInterval(id);
  }, [live, load]);

  const loadSettings = useCallback(async () => {
    try {
      const res = await fetch('/api/logs/settings');
      if (res.status === 401) {
        notifyAuthRequired();
        return;
      }
      if (res.ok) {
        const j = (await res.json()) as { settings: LogSettings };
        setSettings(j.settings);
        setSettingsDraft(j.settings);
      }
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  // 保持"粘底"：在底部时新日志自动滚动
  useEffect(() => {
    const el = listRef.current;
    if (!el || reverse) return;
    if (stickRef.current) el.scrollTop = el.scrollHeight;
  }, [entries, reverse]);

  const onListScroll = () => {
    const el = listRef.current;
    if (!el) return;
    stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
  };

  const toggleLevel = (lv: Level) => {
    setLevels((prev) => {
      const next = new Set(prev);
      if (next.has(lv)) next.delete(lv);
      else next.add(lv);
      return next.size === 0 ? new Set(LEVELS) : next;
    });
  };

  const categories = useMemo(() => {
    const entriesCat = Object.entries(stats?.byCategory || {}).sort((a, b) => b[1] - a[1]);
    return entriesCat;
  }, [stats]);

  const keyedRows = useMemo(() => {
    const seen = new Map<string, number>();
    const keyed = entries.map((e) => {
      const sig = `${e.ts}|${e.src}|${e.event}|${e.msg.slice(0, 48)}`;
      const occ = (seen.get(sig) || 0) + 1;
      seen.set(sig, occ);
      return { entry: e, rowKey: `${sig}#${occ}` };
    });
    return reverse ? keyed.reverse() : keyed;
  }, [entries, reverse]);

  const [visibleCount, setVisibleCount] = useState(RENDER_BATCH);
  const loadMoreSentinelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setVisibleCount(RENDER_BATCH);
  }, [filterParams, limit, reverse]);

  const visibleRows = useMemo(
    () => keyedRows.slice(0, visibleCount),
    [keyedRows, visibleCount],
  );

  useEffect(() => {
    const sentinel = loadMoreSentinelRef.current;
    const root = listRef.current;
    if (!sentinel || !root || visibleCount >= keyedRows.length) return;
    if (typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (obsEntries) => {
        if (obsEntries.some((entry) => entry.isIntersecting)) {
          setVisibleCount((cur) => Math.min(keyedRows.length, cur + RENDER_BATCH));
        }
      },
      { root, rootMargin: '200px' },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [keyedRows.length, visibleCount]);

  const multiDay = useMemo(() => {
    if (entries.length < 2) return false;
    return new Date(entries[0].ts).toDateString() !== new Date(entries[entries.length - 1].ts).toDateString();
  }, [entries]);

  const toggleExpand = useCallback(
    (k: string) =>
      setExpanded((prev) => {
        const next = new Set(prev);
        if (next.has(k)) next.delete(k);
        else next.add(k);
        return next;
      }),
    [],
  );

  const handleCopyRow = useCallback(
    (e: LogEntry) => {
      void copyText(entryToText(e, true)).then((ok) => {
        showToast(ok ? '已复制此条' : '复制失败');
      });
    },
    [showToast],
  );

  const exportUrl = (format: 'txt' | 'jsonl', opts?: { diagnostic?: boolean; detail?: 'none' | 'brief' | 'full' }) => {
    const p = new URLSearchParams(filterParams);
    p.set('format', format);
    p.set('lines', '20000');
    p.set('detail', opts?.detail || (detailMode === 'compact' ? 'none' : detailMode === 'expanded' ? 'full' : 'brief'));
    if (opts?.diagnostic) p.set('withDiagnostic', '1');
    return `/api/logs/export?${p.toString()}`;
  };

  const triggerDownload = (url: string) => {
    const a = document.createElement('a');
    a.href = url;
    a.download = '';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const handleCopyDiagnostic = async () => {
    try {
      const res = await fetch('/api/logs/diagnostic');
      if (res.status === 401) {
        notifyAuthRequired();
        return;
      }
      const text = await res.text();
      const env = `## 当前浏览器环境\n${JSON.stringify(getClientEnvSummary(), null, 2)}\n\n`;
      const ok = await copyText(env + text);
      showToast(ok ? '诊断包已复制，可直接粘贴给 AI' : '复制失败，请改用「导出 TXT（含诊断）」');
    } catch (err) {
      showToast(`生成失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleCopyView = async () => {
    const text = keyedRows.map(({ entry }) => entryToText(entry, detailMode === 'expanded')).join('\n');
    const ok = await copyText(text);
    showToast(ok ? `已复制当前视图 ${keyedRows.length} 条` : '复制失败');
  };

  const handleSaveSettings = async () => {
    if (!settingsDraft) return;
    setSavingSettings(true);
    try {
      const res = await fetch('/api/logs/settings', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(settingsDraft),
      });
      if (res.status === 401) notifyAuthRequired();
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const j = (await res.json()) as { settings: LogSettings };
      setSettings(j.settings);
      setSettingsDraft(j.settings);
      applyClientLogSettings(j.settings);
      showToast('日志设置已生效（服务端与前端即时热切换）');
    } catch (err) {
      showToast(`保存失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setSavingSettings(false);
    }
  };

  const handleResetSettings = async () => {
    try {
      const res = await fetch('/api/logs/settings/reset', { method: 'POST' });
      if (res.status === 401) {
        notifyAuthRequired();
        return;
      }
      const j = (await res.json()) as { settings: LogSettings };
      setSettings(j.settings);
      setSettingsDraft(j.settings);
      applyClientLogSettings(j.settings);
      showToast('已恢复默认日志设置');
    } catch {
      showToast('恢复失败');
    }
  };

  const handleClear = async (olderThanDays?: number, skipConfirm = false) => {
    if (!skipConfirm) {
      const confirmed = await confirm({
        title: olderThanDays === undefined ? '清空全部运行日志？' : '清理历史日志？',
        description:
          olderThanDays === undefined
            ? '此操作不可恢复，确认清空全部运行日志？'
            : `确认清理 ${olderThanDays} 天前的日志文件？`,
        confirmText: '确认清理',
        tone: 'danger',
      });
      if (!confirmed) return;
    }
    try {
      const qs = olderThanDays !== undefined ? `?olderThanDays=${olderThanDays}` : '';
      const res = await fetch(`/api/logs${qs}`, { method: 'DELETE' });
      if (res.status === 401) notifyAuthRequired();
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      showToast('日志已清理');
      await load();
    } catch (err) {
      showToast(`清理失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const patchDraft = (patch: Partial<LogSettings>) =>
    setSettingsDraft((prev) => (prev ? { ...prev, ...patch } : prev));
  const settingsDirty = settings && settingsDraft && JSON.stringify(settings) !== JSON.stringify(settingsDraft);

  const levelOptions = LEVELS.map((lv) => ({ value: lv, label: LEVEL_META[lv].label, description: LEVEL_META[lv].desc }));

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto md:overflow-hidden">
      {/* ========== 工具栏 ========== */}
      <div
        className="shrink-0 space-y-2 border-b px-3 py-2.5 sm:space-y-2.5 sm:px-5 sm:py-3"
        style={{ background: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
      >
        {/* 级别筛选 chips（带颜色与计数） */}
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:gap-1.5">
          <div className="df-hscroll flex items-center gap-1.5 sm:flex-wrap">
            {LEVELS.map((lv) => {
              const on = levels.has(lv);
              const meta = LEVEL_META[lv];
              return (
                <button
                  key={lv}
                  type="button"
                  title={meta.desc}
                  onClick={() => toggleLevel(lv)}
                  className="df-pill h-7 shrink-0 gap-1.5 px-2.5 text-[11px] font-semibold transition-opacity"
                  style={{
                    background: on ? `color-mix(in srgb, ${meta.color} 18%, transparent)` : 'var(--bg-elevated)',
                    color: on ? meta.color : 'var(--text-muted)',
                    opacity: on ? 1 : 0.65,
                    boxShadow: on ? `inset 0 0 0 1px color-mix(in srgb, ${meta.color} 45%, transparent)` : 'none',
                  }}
                >
                  <span className="inline-block h-1.5 w-1.5 rounded-full" style={{ background: meta.color }} />
                  <span>{meta.label}</span>
                  <span className="df-tabular font-mono text-[10.5px] opacity-80">{stats?.byLevel[lv] ?? 0}</span>
                </button>
              );
            })}
          </div>

          <span className="mx-1 hidden h-4 w-px sm:inline-block" style={{ background: 'var(--border-subtle)' }} />

          <div className="df-segmented grid w-full grid-cols-3 text-[11px] sm:inline-flex sm:w-auto">
            {(
              [
                ['all', '全部来源'],
                ['server', `服务端 ${stats?.bySource.server ?? 0}`],
                ['client', `前端 ${stats?.bySource.client ?? 0}`],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                data-active={srcFilter === id ? 'true' : 'false'}
                onClick={() => setSrcFilter(id)}
                className="df-segmented-item h-6 px-2.5"
                style={{ color: srcFilter === id ? 'var(--text-main)' : 'var(--text-muted)' }}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* 搜索 + 类别 + 时间范围 + 条数 */}
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <div className="relative min-w-0 w-full sm:min-w-[180px] sm:flex-1">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2"
              style={{ color: 'var(--text-muted)' }}
            />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索 事件 / 消息 / 附加数据（如 memories、404、alert）"
              className="df-input h-8 w-full pl-8 pr-8 text-xs"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                className="absolute right-2 top-1/2 -translate-y-1/2"
                style={{ color: 'var(--text-muted)' }}
                aria-label="清除搜索"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          <div className="grid w-full grid-cols-3 gap-1.5 sm:flex sm:w-auto sm:gap-2">
            <DfSelect
              value={category}
              onChange={setCategory}
              size="sm"
              variant="subtle"
              title="按类别筛选"
              className="w-full sm:w-36"
              options={[
                { value: '', label: '全部类别' },
                ...categories.map(([c, n]) => ({ value: c, label: c, badge: String(n) })),
              ]}
            />
            <DfSelect
              value={range}
              onChange={setRange}
              size="sm"
              variant="subtle"
              title="时间范围"
              className="w-full sm:w-28"
              options={RANGES.map((r) => ({ value: r.value, label: `近 ${r.label}`.replace('近 全部', '全部时间') }))}
            />
            <DfSelect
              value={String(limit)}
              onChange={(v) => setLimit(Number(v))}
              size="sm"
              variant="subtle"
              title="最多显示条数"
              className="w-full sm:w-28"
              options={LIMITS.map((n) => ({ value: String(n), label: `${n} 条` }))}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-1.5 sm:ml-auto sm:justify-end">
            <button
              type="button"
              onClick={() => setLive((v) => !v)}
              className="df-btn h-8 gap-1.5 px-2.5 text-xs"
              style={{
                background: live ? 'var(--accent-secondary-soft)' : 'var(--bg-elevated)',
                color: live ? 'var(--accent-secondary)' : 'var(--text-muted)',
              }}
              title="每 2.5 秒自动刷新"
            >
              <Radio className={`h-3.5 w-3.5 ${live ? 'animate-pulse' : ''}`} />
              <span>{live ? '实时' : '已暂停'}</span>
            </button>
            <button type="button" onClick={() => void load()} className="df-btn h-8 px-2.5 text-xs" title="立即刷新">
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">刷新</span>
            </button>
            <button
              type="button"
              onClick={() => void handleClear(undefined, true)}
              className="df-btn-ghost h-8 w-8 shrink-0 p-0"
              title="清空全部日志"
              aria-label="清空全部日志"
              style={{ color: 'var(--accent-danger)' }}
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
            <div className="df-segmented text-[11px]" title="日志行的显示详细度">
              {DETAIL_MODES.map((m) => (
                <button
                  key={m.value}
                  type="button"
                  data-active={detailMode === m.value ? 'true' : 'false'}
                  onClick={() => setDetailMode(m.value)}
                  className="df-segmented-item h-6 px-2.5"
                  style={{ color: detailMode === m.value ? 'var(--text-main)' : 'var(--text-muted)' }}
                >
                  {m.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setReverse((v) => !v)}
              className="df-btn-ghost h-8 px-2.5 text-xs"
              style={{ color: reverse ? 'var(--accent-primary)' : undefined }}
            >
              <ArrowDownToLine className="h-3.5 w-3.5" />
              <span>{reverse ? '最新在上' : '最新在下'}</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button type="button" onClick={() => void handleCopyDiagnostic()} className="df-btn h-8 flex-1 px-2.5 text-xs sm:flex-none" title="环境 + 配置摘要 + 近期异常 + 浏览器弹窗，一键复制给 AI">
              <Stethoscope className="h-3.5 w-3.5" style={{ color: 'var(--accent-primary)' }} />
              <span>复制诊断包</span>
            </button>
            <DfSelect
              value=""
              onChange={(value) => {
                if (value === 'copy') void handleCopyView();
                if (value === 'txt') triggerDownload(exportUrl('txt'));
                if (value === 'txt-diagnostic') triggerDownload(exportUrl('txt', { diagnostic: true, detail: 'full' }));
                if (value === 'jsonl') triggerDownload(exportUrl('jsonl'));
              }}
              size="sm"
              variant="subtle"
              className="w-36"
              title="导出或复制当前日志视图"
              placeholder="导出 / 复制 ▾"
              options={[
                { value: 'copy', label: '复制当前视图', description: '复制当前筛选后的日志' },
                { value: 'txt', label: '导出 TXT', description: '按当前过滤条件导出文本' },
                { value: 'txt-diagnostic', label: '导出 TXT + 诊断包', description: '包含完整诊断与附加数据' },
                { value: 'jsonl', label: '导出 JSONL', description: '原始逐行 JSON，便于脚本分析' },
              ]}
            />
            <button
              type="button"
              onClick={() => setShowSettings((v) => !v)}
              className="df-btn h-8 px-2.5 text-xs"
              style={{
                background: showSettings ? 'var(--accent-primary-soft)' : undefined,
                color: showSettings ? 'var(--accent-primary)' : undefined,
              }}
            >
              <Settings2 className="h-3.5 w-3.5" />
              <span>日志设置</span>
            </button>
          </div>
        </div>

        {/* ========== 日志设置抽屉 ========== */}
        {showSettings && settingsDraft && (
          <div className="df-card df-fade-in space-y-3.5 p-4 text-xs">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <label className="flex flex-col gap-1.5">
                <span style={{ color: 'var(--text-secondary)' }}>服务端记录级别</span>
                <DfSelect value={settingsDraft.level} onChange={(v) => patchDraft({ level: v as Level })} options={levelOptions} size="sm" />
              </label>
              <label className="flex flex-col gap-1.5">
                <span style={{ color: 'var(--text-secondary)' }}>浏览器上报级别</span>
                <DfSelect value={settingsDraft.clientLevel} onChange={(v) => patchDraft({ clientLevel: v as Level })} options={levelOptions} size="sm" />
              </label>
              <label className="flex flex-col gap-1.5">
                <span style={{ color: 'var(--text-secondary)' }}>详细程度</span>
                <DfSelect
                  value={settingsDraft.verbosity}
                  onChange={(v) => patchDraft({ verbosity: v as Verbosity })}
                  size="sm"
                  options={[
                    { value: 'compact', label: '精简', description: '仅 WARN/ERROR 带附加数据，堆栈 3 行' },
                    { value: 'normal', label: '标准', description: '堆栈 8 行，请求/LLM 摘要' },
                    { value: 'verbose', label: '详尽', description: '堆栈 24 行 + 请求体 + 响应大小（排障用）' },
                  ]}
                />
              </label>
              <label className="flex items-end gap-2 pb-1.5">
                <input
                  type="checkbox"
                  checked={settingsDraft.captureConsole}
                  onChange={(e) => patchDraft({ captureConsole: e.target.checked })}
                />
                <span style={{ color: 'var(--text-secondary)' }}>捕获浏览器 console 报错/警告</span>
              </label>
              {(
                [
                  ['retentionDays', '保留天数', 1, 365],
                  ['maxFileMB', '单文件上限 (MB)', 1, 500],
                  ['maxTotalMB', '总容量上限 (MB)', 10, 5000],
                  ['slowMs', '慢请求阈值 (ms)', 200, 120000],
                ] as const
              ).map(([key, label, min, max]) => (
                <label key={key} className="flex flex-col gap-1.5">
                  <span style={{ color: 'var(--text-secondary)' }}>{label}</span>
                  <input
                    type="number"
                    min={min}
                    max={max}
                    value={settingsDraft[key]}
                    onChange={(e) => patchDraft({ [key]: Number(e.target.value) } as Partial<LogSettings>)}
                    className="df-input h-8 px-2.5 text-xs"
                  />
                </label>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  disabled={!settingsDirty || savingSettings}
                  onClick={() => void handleSaveSettings()}
                  className="df-btn-primary h-8 px-3.5 text-xs"
                >
                  <Save className="h-3.5 w-3.5" />
                  <span>{savingSettings ? '保存中…' : '保存并立即生效'}</span>
                </button>
                <button type="button" onClick={() => void handleResetSettings()} className="df-btn h-8 px-3 text-xs">
                  恢复默认
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button type="button" onClick={() => void handleClear(7)} className="df-btn h-8 px-2.5 text-xs">
                  清理 7 天前
                </button>
                <button
                  type="button"
                  onClick={() => void handleClear()}
                  className="df-btn h-8 px-2.5 text-xs"
                  style={{ color: 'var(--accent-danger)' }}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>清空全部日志</span>
                </button>
              </div>
            </div>

            <div className="text-[11px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
              日志目录：<span className="font-mono break-all">{stats?.dir || '…'}</span>
              {stats && (
                <>
                  {' '}
                  · {stats.files.length} 个文件 / {fmtBytes(stats.totalBytes)}
                </>
              )}
              。每行一个 JSON，AI 可直接读取该目录；敏感字段（API Key/Token）自动打码。
            </div>
          </div>
        )}
      </div>

      {/* ========== 日志列表 ========== */}
      <div
        ref={listRef}
        onScroll={onListScroll}
        className="min-h-[55dvh] flex-none px-0 py-1 md:min-h-0 md:flex-1 md:overflow-y-auto"
        style={{ background: 'var(--bg-app)' }}
      >
        {loadError && (
          <div
            className="m-3 rounded-lg p-3 text-xs"
            style={{ background: 'var(--accent-danger-soft)', color: 'var(--accent-danger)' }}
          >
            读取日志失败：{loadError}（服务可能未运行——这本身就是重要线索）
          </div>
        )}
        {!loadError && keyedRows.length === 0 && (
          <div className="py-16 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
            {loading ? '读取中…' : '当前筛选条件下没有日志。可放宽级别（打开 DEBUG）、时间范围或关键词。'}
          </div>
        )}
        {truncated && !reverse && (
          <div className="px-4 py-1.5 text-center text-[11px]" style={{ color: 'var(--text-muted)' }}>
            ↑ 仅拉取最近 {limit} 条，更早的日志请调大条数或导出
          </div>
        )}
        {visibleRows.map(({ entry, rowKey }) => {
          const hasData = entry.data !== undefined;
          const open = detailMode === 'expanded' ? hasData : expanded.has(rowKey);
          return (
            <LogRow
              key={rowKey}
              entry={entry}
              rowKey={rowKey}
              open={open}
              multiDay={multiDay}
              detailMode={detailMode}
              onToggleExpand={toggleExpand}
              onCopy={handleCopyRow}
            />
          );
        })}
        {visibleCount < keyedRows.length && (
          <div ref={loadMoreSentinelRef} className="py-3 text-center">
            <button
              type="button"
              onClick={() => setVisibleCount((cur) => Math.min(keyedRows.length, cur + RENDER_BATCH))}
              className="df-btn-ghost h-7 px-3 text-[11px]"
            >
              继续加载更多（剩余 {keyedRows.length - visibleCount} 条）
            </button>
          </div>
        )}
      </div>

      {/* ========== 底部状态条 ========== */}
      <div
        className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t px-3 py-1.5 text-[11px] sm:px-5"
        style={{ background: 'var(--bg-panel)', borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
      >
        <span>
          显示 {visibleRows.length} / {keyedRows.length} 条{stats ? `（范围内共 ${stats.total} 条）` : ''}
          {settings && (
            <>
              {' · '}服务端 ≥{settings.level.toUpperCase()} · 前端 ≥{settings.clientLevel.toUpperCase()} · {settings.verbosity === 'compact' ? '精简' : settings.verbosity === 'verbose' ? '详尽' : '标准'}
            </>
          )}
        </span>
        <span className="font-mono">{stats ? `${stats.files.length} 文件 · ${fmtBytes(stats.totalBytes)}` : ''}</span>
      </div>
      {confirmDialog}
    </div>
  );
};
