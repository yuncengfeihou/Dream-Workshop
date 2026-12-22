import fs from 'node:fs';
import type { Context, Hono } from 'hono';
import { z } from 'zod';
import {
  ActionPluginStateOpCoreSchema,
  PLUGIN_ID_RE,
  type ActionPluginStateOpCore,
} from '../../shared/plugin-types.js';
import type { SaveStore } from '../db/save-store.js';
import {
  getSaveMediaDir,
  isValidMediaFileName,
  mimeFromMediaFile,
  resolveSafeMediaFilePath,
  unlinkMediaFilesQuietly,
} from '../db/save-media.js';
import { SaveLifecycleHttpError, type SaveLifecycleService } from '../engine/save-lifecycle.js';
import type { EngineEventBus } from '../plugins/event-bus.js';
import type { PluginManager } from '../plugins/plugin-manager.js';

export interface SavePluginRouteDeps {
  app: Hono;
  savesDir: string;
  openSave: (rawId: string) => SaveStore;
  lifecycle: SaveLifecycleService;
  pluginManager: PluginManager;
  eventBus: EngineEventBus;
}

const StateOpsBodySchema = z
  .object({
    expectedHeadTurnId: z.string().trim().min(1),
    expectedTimelineRevision: z.number().int().min(0),
    expectedContentRevision: z.number().int().min(0),
    ops: z.array(ActionPluginStateOpCoreSchema).min(1).max(20),
  })
  .strict();

function openSaveOrNull(openSave: (rawId: string) => SaveStore, rawId: string): SaveStore | null {
  try {
    return openSave(rawId);
  } catch (err) {
    if (err instanceof Error && /not found/i.test(err.message)) return null;
    throw err;
  }
}

function jsonError(c: Context, status: 400 | 403 | 404 | 409 | 413 | 416, error: string, code?: string): Response {
  return c.json({ error, ...(code ? { code } : {}) }, status);
}

function parseRangeHeader(
  header: string,
  size: number,
): { ok: true; start: number; end: number } | { ok: false } {
  const raw = header.trim();
  if (!raw.toLowerCase().startsWith('bytes=')) return { ok: false };
  const spec = raw.slice(6).trim();
  if (!spec || spec.includes(',')) return { ok: false };
  const match = /^(\d*)-(\d*)$/.exec(spec);
  if (!match) return { ok: false };
  const [, startStr, endStr] = match;
  if (startStr === '' && endStr === '') return { ok: false };
  if (startStr === '') {
    const suffix = Number(endStr);
    if (!Number.isFinite(suffix) || suffix <= 0) return { ok: false };
    const start = Math.max(0, size - Math.floor(suffix));
    const end = size - 1;
    if (size === 0 || start > end) return { ok: false };
    return { ok: true, start, end };
  }
  const start = Number(startStr);
  if (!Number.isFinite(start) || start < 0 || start >= size) return { ok: false };
  let end: number;
  if (endStr === '') {
    end = size - 1;
  } else {
    const parsedEnd = Number(endStr);
    if (!Number.isFinite(parsedEnd) || parsedEnd < start) return { ok: false };
    end = Math.min(Math.floor(parsedEnd), size - 1);
  }
  if (end < start) return { ok: false };
  return { ok: true, start: Math.floor(start), end: Math.floor(end) };
}

function readFileSlice(filePath: string, start: number, end: number): Buffer {
  const length = end - start + 1;
  const out = Buffer.alloc(length);
  const fd = fs.openSync(filePath, 'r');
  try {
    let offset = 0;
    while (offset < length) {
      const read = fs.readSync(fd, out, offset, length - offset, start + offset);
      if (read <= 0) break;
      offset += read;
    }
    return offset === length ? out : out.subarray(0, offset);
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * 存档级插件路由（7 条）：
 * 12) GET    /api/saves/:id/attachments
 * 13) DELETE /api/saves/:id/attachments/:attachmentId（仅增 attachment_revision，不中止 Copilot）
 * 14) GET    /api/saves/:id/media/:file（登记校验 + Range 206）
 * 15) GET    /api/saves/:id/plugin-states
 * 16) POST   /api/saves/:id/plugins/:pluginId/state-ops（强快照 + AFTERMATH_BUSY）
 * 17) GET    /api/saves/:id/plugins/:pluginId/kv
 * 18) PUT    /api/saves/:id/plugins/:pluginId/kv/:key
 */
export function registerSavePluginRoutes(deps: SavePluginRouteDeps): void {
  const { app, savesDir, openSave, lifecycle, pluginManager, eventBus } = deps;

  app.get('/api/saves/:id/attachments', (c) => {
    const store = openSaveOrNull(openSave, c.req.param('id'));
    if (!store) return jsonError(c, 404, 'Save not found');
    const turnId = c.req.query('turnId')?.trim() || undefined;
    const pluginId = c.req.query('pluginId')?.trim() || undefined;
    return c.json({ attachments: store.listTurnAttachments({ turnId, pluginId }) });
  });

  app.delete('/api/saves/:id/attachments/:attachmentId', async (c) => {
    const rawSaveId = c.req.param('id');
    const attachmentId = c.req.param('attachmentId');
    const store = openSaveOrNull(openSave, rawSaveId);
    if (!store) return jsonError(c, 404, 'Save not found');
    const result = await lifecycle.mutateContentInPlace({
      rawSaveId,
      label: '删除插件附件',
      drain: { kind: 'none' },
      abortCopilot: false,
      validate: (st) => {
        const existing = st.getTurnAttachment(attachmentId);
        if (!existing) {
          throw new SaveLifecycleHttpError(`Attachment not found: ${attachmentId}`, 404);
        }
        return existing;
      },
      run: (st, meta, existing) => {
        const res = st.deleteTurnAttachment(attachmentId);
        if (!res.deleted) {
          throw new SaveLifecycleHttpError(`Attachment not found: ${attachmentId}`, 404);
        }
        return { deleted: res, existing, saveId: meta.id };
      },
    });
    if (result.deleted.mediaFile) {
      const mediaDir = getSaveMediaDir(savesDir, result.saveId);
      unlinkMediaFilesQuietly(mediaDir, [result.deleted.mediaFile]);
    }
    eventBus.publish({
      type: 'attachment.updated',
      saveId: result.saveId,
      turnId: result.existing.turnId,
      pluginId: result.existing.pluginId,
      attachmentId,
      payload: {
        operation: 'delete',
        attachmentRevision: result.deleted.attachmentRevision,
      },
    });
    return c.json({ ok: true, attachmentRevision: result.deleted.attachmentRevision });
  });

  app.get('/api/saves/:id/media/:file', (c) => {
    const rawSaveId = c.req.param('id');
    const file = c.req.param('file');
    const store = openSaveOrNull(openSave, rawSaveId);
    if (!store) return jsonError(c, 404, 'Save not found');
    if (!isValidMediaFileName(file)) {
      return jsonError(c, 400, '非法媒体文件名');
    }
    const meta = store.getMeta();
    const mediaDir = getSaveMediaDir(savesDir, meta.id);
    const filePath = resolveSafeMediaFilePath(mediaDir, file);
    if (!filePath) return jsonError(c, 400, '非法媒体文件路径');
    const registered = store.findAttachmentByMediaFile(file);
    if (!registered) {
      return jsonError(c, 404, '媒体文件未随存档登记或已缺失', 'MEDIA_MISSING');
    }
    if (!fs.existsSync(filePath)) {
      return jsonError(c, 404, '媒体文件未随备份导入或已缺失', 'MEDIA_MISSING');
    }
    let stat: fs.Stats;
    try {
      stat = fs.statSync(filePath);
    } catch {
      return jsonError(c, 404, '媒体文件未随备份导入或已缺失', 'MEDIA_MISSING');
    }
    if (!stat.isFile()) {
      return jsonError(c, 404, '媒体文件未随备份导入或已缺失', 'MEDIA_MISSING');
    }
    const size = stat.size;
    const mime = mimeFromMediaFile(file);
    const lowerFile = file.toLowerCase();
    const isForeignActiveDoc = lowerFile.endsWith('.html') || lowerFile.endsWith('.htm') || lowerFile.endsWith('.svg');
    const mediaSecurityHeaders: Record<string, string> = {
      'x-content-type-options': 'nosniff',
    };
    if (isForeignActiveDoc) {
      mediaSecurityHeaders['content-disposition'] = `attachment; filename="${file}"`;
      mediaSecurityHeaders['content-security-policy'] = 'sandbox';
    }
    const rangeHeader = c.req.header('range');
    if (rangeHeader) {
      const parsed = parseRangeHeader(rangeHeader, size);
      if (!parsed.ok) {
        return c.body(null, 416, {
          'content-range': `bytes */${size}`,
          'accept-ranges': 'bytes',
        });
      }
      let slice: Buffer;
      try {
        slice = readFileSlice(filePath, parsed.start, parsed.end);
      } catch {
        return jsonError(c, 404, '媒体文件未随备份导入或已缺失', 'MEDIA_MISSING');
      }
      const ab = slice.buffer.slice(slice.byteOffset, slice.byteOffset + slice.byteLength) as ArrayBuffer;
      return c.body(ab, 206, {
        'content-type': mime,
        'content-length': String(slice.byteLength),
        'content-range': `bytes ${parsed.start}-${parsed.end}/${size}`,
        'accept-ranges': 'bytes',
        'cache-control': 'no-store',
        ...mediaSecurityHeaders,
      });
    }
    let buf: Buffer;
    try {
      buf = fs.readFileSync(filePath);
    } catch {
      return jsonError(c, 404, '媒体文件未随备份导入或已缺失', 'MEDIA_MISSING');
    }
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
    return c.body(ab, 200, {
      'content-type': mime,
      'content-length': String(buf.byteLength),
      'accept-ranges': 'bytes',
      'cache-control': 'no-store',
      ...mediaSecurityHeaders,
    });
  });

  app.get('/api/saves/:id/plugin-states', (c) => {
    const pluginId = c.req.query('pluginId')?.trim() || undefined;
    if (pluginId && !PLUGIN_ID_RE.test(pluginId)) {
      return jsonError(c, 400, '插件 id 格式非法');
    }
    const store = openSaveOrNull(openSave, c.req.param('id'));
    if (!store) return jsonError(c, 404, 'Save not found');
    const meta = store.getMeta();
    const turnId = c.req.query('turnId')?.trim() || meta.headTurnId;
    const turn = store.getTurn(turnId);
    if (!turn) return jsonError(c, 404, 'Turn not found');
    const includeDisabledRaw = c.req.query('includeDisabled')?.trim() || '';
    const includeDisabled = includeDisabledRaw === '1' || includeDisabledRaw === 'true';
    const allStates = store.projectPluginStatesAt(
      turn.id,
      turn.turnIndex,
      includeDisabled ? undefined : { enabledPluginIds: pluginManager.getEnabledPluginIds() },
    );
    const states = pluginId ? allStates.filter((s) => s.pluginId === pluginId) : allStates;
    return c.json({ states });
  });

  app.post('/api/saves/:id/plugins/:pluginId/state-ops', async (c) => {
    const rawSaveId = c.req.param('id');
    const pluginId = c.req.param('pluginId');
    if (!PLUGIN_ID_RE.test(pluginId)) {
      return jsonError(c, 400, '插件 id 格式非法');
    }
    const store = openSaveOrNull(openSave, rawSaveId);
    if (!store) return jsonError(c, 404, 'Save not found');
    const rawText = await c.req.text().catch(() => '');
    let parsedJson: unknown;
    try {
      parsedJson = rawText.trim() ? (JSON.parse(rawText) as unknown) : null;
    } catch {
      return jsonError(c, 400, '请求体不是合法 JSON');
    }
    const parsed = StateOpsBodySchema.safeParse(parsedJson);
    if (!parsed.success) {
      return c.json(
        {
          error: `状态写入参数非法：${parsed.error.issues
            .map((issue) => `${issue.path.join('.') || 'body'}: ${issue.message}`)
            .join('；')}`,
        },
        400,
      );
    }
    const ops: ActionPluginStateOpCore[] = parsed.data.ops;
    const result = await pluginManager.applyHeadStateOps({
      pluginId,
      rawSaveId,
      expectedHeadTurnId: parsed.data.expectedHeadTurnId,
      expectedTimelineRevision: parsed.data.expectedTimelineRevision,
      expectedContentRevision: parsed.data.expectedContentRevision,
      ops,
    });
    return c.json(result);
  });

  app.get('/api/saves/:id/plugins/:pluginId/kv', (c) => {
    const pluginId = c.req.param('pluginId');
    if (!PLUGIN_ID_RE.test(pluginId)) {
      return jsonError(c, 400, '插件 id 格式非法');
    }
    const store = openSaveOrNull(openSave, c.req.param('id'));
    if (!store) return jsonError(c, 404, 'Save not found');
    return c.json({ kv: store.getPluginKv(pluginId) });
  });

  app.put('/api/saves/:id/plugins/:pluginId/kv/:key', async (c) => {
    const pluginId = c.req.param('pluginId');
    if (!PLUGIN_ID_RE.test(pluginId)) {
      return jsonError(c, 400, '插件 id 格式非法');
    }
    let key: string;
    try {
      // Hono 的路径参数已完成一次 URL 解码，禁止二次 decode（否则字面量 % 会被误判为非法编码）
      key = String(c.req.param('key') ?? '');
    } catch {
      return jsonError(c, 400, 'key 编码非法');
    }
    if (key.length < 1 || key.length > 80 || /[\u0000-\u001f]/.test(key)) {
      return jsonError(c, 400, 'key 长度必须在 1–80 之间且不含控制字符');
    }
    const rawSaveId = c.req.param('id');
    const store = openSaveOrNull(openSave, rawSaveId);
    if (!store) return jsonError(c, 404, 'Save not found');
    const body = await c.req.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return jsonError(c, 400, '请求体必须为合法 JSON 对象');
    }
    const record = body as Record<string, unknown>;
    if (!Object.prototype.hasOwnProperty.call(record, 'value')) {
      return jsonError(c, 400, '请求体必须包含 value 字段');
    }
    const value = record.value;
    if (value !== null) {
      try {
        const serialized = JSON.stringify(value);
        if (serialized === undefined || serialized.length > 1024 * 1024) {
          return jsonError(c, 400, 'value 必须可序列化且不超过 1MB');
        }
      } catch {
        return jsonError(c, 400, 'value 必须可 JSON 序列化');
      }
    }
    const result = await lifecycle.mutateContentInPlace({
      rawSaveId,
      label: '插件存档配置写入',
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
    return c.json(result);
  });
}
