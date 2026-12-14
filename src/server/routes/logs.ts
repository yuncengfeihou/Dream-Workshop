import { buildDiagnosticReport } from '../diagnostics.js';
import {
  clearLogs,
  exportLogsJsonl,
  exportLogsText,
  formatEntryText,
  getLogSettings,
  LEVELS,
  listLogFiles,
  LOG_DIR,
  pruneOldLogs,
  queryLogs,
  resetLogSettings,
  statsLogs,
  updateLogSettings,
  writeClientLogs,
  type LogLevel,
  type LogSettings,
  type LogSource,
  type QueryOptions,
  type TextDetail,
} from '../logger.js';
import type { LogRouteDeps } from './route-deps.js';

function parseLogQuery(q: Record<string, string>): QueryOptions {
  const levels = (q.levels || '')
    .split(',')
    .map((s) => s.trim())
    .filter((s): s is LogLevel => (LEVELS as string[]).includes(s));
  let since: string | number | undefined = q.since || undefined;
  if (q.sinceMinutes && Number(q.sinceMinutes) > 0) since = Date.now() - Number(q.sinceMinutes) * 60_000;
  return {
    lines: q.lines ? Number(q.lines) : undefined,
    levels: levels.length ? levels : undefined,
    minLevel: (LEVELS as string[]).includes(q.level) ? (q.level as LogLevel) : undefined,
    src: q.src === 'server' || q.src === 'client' ? (q.src as LogSource) : undefined,
    category: q.category || undefined,
    event: q.event || undefined,
    q: q.q || undefined,
    since,
    until: q.until || undefined,
    file: q.file || undefined,
    maxFiles: q.maxFiles ? Number(q.maxFiles) : undefined,
  };
}

function exportStamp(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

export function registerLogRoutes(deps: LogRouteDeps): void {
  const { app } = deps;

  app.post('/api/logs/client', async (c) => {
    const body = await c.req.json().catch(() => null);
    const n = writeClientLogs((body as { entries?: unknown } | null)?.entries);
    return c.json({ ok: true, written: n });
  });

  app.get('/api/logs/settings', (c) => c.json({ settings: getLogSettings() }));

  app.patch('/api/logs/settings', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as Partial<LogSettings>;
    const next = updateLogSettings(body);
    pruneOldLogs();
    return c.json({ settings: next });
  });

  app.post('/api/logs/settings/reset', (c) => c.json({ settings: resetLogSettings() }));

  app.get('/api/logs/files', (c) => c.json({ dir: LOG_DIR, files: listLogFiles() }));

  app.get('/api/logs/stats', (c) => {
    const q = c.req.query();
    const since = q.sinceMinutes && Number(q.sinceMinutes) > 0 ? Date.now() - Number(q.sinceMinutes) * 60_000 : q.since;
    return c.json(statsLogs({ since, maxFiles: q.maxFiles ? Number(q.maxFiles) : undefined }));
  });

  app.get('/api/logs/tail', (c) => {
    const q = c.req.query();
    const opts = parseLogQuery(q);
    const { entries, truncated } = queryLogs({ lines: 200, ...opts });
    if (q.format === 'text') {
      const detail = (['none', 'brief', 'full'] as const).includes(q.detail as TextDetail) ? (q.detail as TextDetail) : 'brief';
      return c.text(entries.map((e) => formatEntryText(e, detail)).join('\n'));
    }
    return c.json({ dir: LOG_DIR, count: entries.length, truncated, entries });
  });

  app.get('/api/logs/export', (c) => {
    const q = c.req.query();
    const opts = parseLogQuery(q);
    const fmt = q.format === 'jsonl' ? 'jsonl' : 'txt';
    const detail = (['none', 'brief', 'full'] as const).includes(q.detail as TextDetail) ? (q.detail as TextDetail) : 'brief';
    const body =
      fmt === 'jsonl'
        ? exportLogsJsonl(opts)
        : exportLogsText(opts, detail, q.withDiagnostic === '1' ? buildDiagnosticReport() : undefined);
    return new Response(body, {
      headers: {
        'content-type': fmt === 'jsonl' ? 'application/x-ndjson; charset=utf-8' : 'text/plain; charset=utf-8',
        'content-disposition': `attachment; filename="dreamforge-logs-${exportStamp()}.${fmt === 'jsonl' ? 'jsonl' : 'txt'}"`,
        'cache-control': 'no-store',
      },
    });
  });

  app.get('/api/logs/diagnostic', (c) => {
    const text = buildDiagnosticReport();
    if (c.req.query('download') === '1') {
      return new Response(text, {
        headers: {
          'content-type': 'text/plain; charset=utf-8',
          'content-disposition': `attachment; filename="dreamforge-diagnostic-${exportStamp()}.txt"`,
        },
      });
    }
    return c.text(text);
  });

  app.delete('/api/logs', (c) => {
    const q = c.req.query();
    const res = clearLogs({
      file: q.file || undefined,
      olderThanDays: q.olderThanDays !== undefined && q.olderThanDays !== '' ? Number(q.olderThanDays) : undefined,
    });
    return c.json({ ok: true, ...res });
  });
}
