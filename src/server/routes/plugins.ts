import fs from 'node:fs';
import path from 'node:path';
import type { Context, Hono } from 'hono';
import {
  normalizePluginRelativePath,
  PLUGIN_ID_RE,
  type PluginSummary,
} from '../../shared/plugin-types.js';
import { PluginManagerError, type PluginManager } from '../plugins/plugin-manager.js';
import {
  PluginSettingsValidationError,
  type PluginRegistry,
} from '../plugins/plugin-registry.js';

export interface PluginRouteDeps {
  app: Hono;
  pluginManager: PluginManager;
  pluginRegistry: PluginRegistry;
}

const CLIENT_ASSET_MIME: Record<string, string> = {
  js: 'application/javascript; charset=utf-8',
  mjs: 'application/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  json: 'application/json; charset=utf-8',
  html: 'text/html; charset=utf-8',
  htm: 'text/html; charset=utf-8',
  txt: 'text/plain; charset=utf-8',
  md: 'text/markdown; charset=utf-8',
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  woff: 'font/woff',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  otf: 'font/otf',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  m4a: 'audio/mp4',
  mp4: 'video/mp4',
  webm: 'video/webm',
  wasm: 'application/wasm',
  map: 'application/json; charset=utf-8',
};

function clientAssetMime(filePath: string): string {
  const ext = path.extname(filePath).slice(1).toLowerCase();
  return CLIENT_ASSET_MIME[ext] || 'application/octet-stream';
}

function sendManagerError(c: Context, err: unknown): Response {
  if (err instanceof PluginManagerError) {
    return c.json({ error: err.message, code: err.code }, err.status);
  }
  if (err instanceof PluginSettingsValidationError) {
    return c.json({ error: err.message }, 400);
  }
  throw err;
}

function pluginSummaryForManager(pluginManager: PluginManager, pluginId: string): PluginSummary | null {
  return pluginManager.listSummaries().find((item) => item.id === pluginId) || null;
}

/**
 * 应用插件 REST 路由（10 条，全部挂载于 /api/plugins）：
 * 1) GET /api/plugins
 * 2) POST /api/plugins/rescan（必须注册在 /:pluginId/* 之前）
 * 3) POST /api/plugins/host/restart（必须注册在 /:pluginId/* 之前）
 * 4) POST /api/plugins/:pluginId/enable
 * 5) POST /api/plugins/:pluginId/disable
 * 6) POST /api/plugins/:pluginId/reload
 * 7) PUT /api/plugins/:pluginId/settings
 * 8) POST /api/plugins/:pluginId/actions/:actionName
 * 9) GET /api/plugins/:pluginId/client
 * 10) GET /api/plugins/:pluginId/client-asset
 */
export function registerPluginRoutes(deps: PluginRouteDeps): void {
  const { app, pluginManager, pluginRegistry } = deps;

  app.get('/api/plugins', async (c) => {
    try {
      await pluginManager.ensureSynced();
    } catch {
      // 插件初始化失败仍应返回管理面，错误在 summary/hostStatus 中体现
    }
    return c.json({
      plugins: pluginManager.listSummaries(),
      hostStatus: pluginManager.getHostStatus(),
    });
  });

  app.post('/api/plugins/rescan', async (c) => {
    try {
      const result = await pluginManager.rescanPlugins();
      return c.json({
        plugins: result.plugins,
        addedIds: result.addedIds,
        removedIds: result.removedIds,
      });
    } catch (err) {
      return sendManagerError(c, err);
    }
  });

  app.post('/api/plugins/host/restart', async (c) => {
    try {
      const hostStatus = await pluginManager.restartHost();
      return c.json({ ok: true, hostStatus });
    } catch (err) {
      if (err instanceof PluginManagerError) {
        return c.json({ error: err.message, code: err.code }, err.status);
      }
      return c.json(
        { error: err instanceof Error ? err.message : '插件宿主重启失败', code: 'HOST_RESTART_FAILED' },
        504,
      );
    }
  });

  app.post('/api/plugins/:pluginId/enable', async (c) => {
    const pluginId = c.req.param('pluginId');
    if (!PLUGIN_ID_RE.test(pluginId)) {
      return c.json({ error: '插件 id 格式非法' }, 400);
    }
    try {
      const plugin = await pluginManager.enablePlugin(pluginId);
      return c.json({ plugin });
    } catch (err) {
      return sendManagerError(c, err);
    }
  });

  app.post('/api/plugins/:pluginId/disable', async (c) => {
    const pluginId = c.req.param('pluginId');
    if (!PLUGIN_ID_RE.test(pluginId)) {
      return c.json({ error: '插件 id 格式非法' }, 400);
    }
    try {
      const plugin = await pluginManager.disablePlugin(pluginId);
      return c.json({ plugin });
    } catch (err) {
      return sendManagerError(c, err);
    }
  });

  app.post('/api/plugins/:pluginId/reload', async (c) => {
    const pluginId = c.req.param('pluginId');
    if (!PLUGIN_ID_RE.test(pluginId)) {
      return c.json({ error: '插件 id 格式非法' }, 400);
    }
    try {
      const plugin = await pluginManager.reloadPlugin(pluginId);
      return c.json({ plugin });
    } catch (err) {
      return sendManagerError(c, err);
    }
  });

  app.put('/api/plugins/:pluginId/settings', async (c) => {
    const pluginId = c.req.param('pluginId');
    if (!PLUGIN_ID_RE.test(pluginId)) {
      return c.json({ error: '插件 id 格式非法' }, 400);
    }
    const body = await c.req.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return c.json({ error: '请求体必须为合法 JSON 对象' }, 400);
    }
    const record = body as Record<string, unknown>;
    const settingsInput =
      record.settings &&
      typeof record.settings === 'object' &&
      !Array.isArray(record.settings)
        ? (record.settings as Record<string, unknown>)
        : record;
    try {
      pluginManager.updatePluginSettings(pluginId, settingsInput);
      const masked = pluginRegistry.getSettingsMasked(pluginId);
      const plugin = pluginSummaryForManager(pluginManager, pluginId);
      if (!plugin) return c.json({ error: 'Plugin not found' }, 404);
      return c.json({ settings: masked.settings, hasSecret: masked.hasSecret, plugin });
    } catch (err) {
      return sendManagerError(c, err);
    }
  });

  app.post('/api/plugins/:pluginId/actions/:actionName', async (c) => {
    const pluginId = c.req.param('pluginId');
    const actionName = c.req.param('actionName');
    if (!PLUGIN_ID_RE.test(pluginId)) {
      return c.json({ error: '插件 id 格式非法' }, 400);
    }
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/.test(actionName)) {
      return c.json({ error: 'actionName 格式非法' }, 400);
    }
    const rawText = await c.req.text().catch(() => '');
    if (rawText.length > 5 * 1024 * 1024) {
      return c.json({ error: '请求体超过 5MB 上限' }, 413);
    }
    let args: unknown = {};
    if (rawText.trim()) {
      try {
        args = JSON.parse(rawText) as unknown;
      } catch {
        return c.json({ error: '请求体不是合法 JSON' }, 400);
      }
      if (!args || typeof args !== 'object' || Array.isArray(args)) {
        return c.json({ error: '插件动作请求体必须为 JSON 对象' }, 400);
      }
    }
    const entry = pluginRegistry.getEntry(pluginId);
    if (!entry) return c.json({ error: 'Plugin not found' }, 404);
    if (!pluginRegistry.isEnabled(pluginId)) {
      return c.json({ error: '插件未启用', code: 'PLUGIN_DISABLED' }, 409);
    }
    try {
      const result = await pluginManager.callAction(pluginId, actionName, args);
      return c.json({ ok: true, result: result === undefined ? null : result });
    } catch (err) {
      return sendManagerError(c, err);
    }
  });

  app.get('/api/plugins/:pluginId/client', (c) => {
    const pluginId = c.req.param('pluginId');
    if (!PLUGIN_ID_RE.test(pluginId)) {
      return c.json({ error: '插件 id 格式非法' }, 400);
    }
    const entry = pluginRegistry.getEntry(pluginId);
    if (!entry) return c.json({ error: 'Plugin not found' }, 404);
    const rawClientEntry = entry.manifest?.clientEntry;
    if (typeof rawClientEntry === 'string' && normalizePluginRelativePath(rawClientEntry) === null) {
      return c.json({ error: 'clientEntry 路径越出插件目录' }, 403);
    }
    if (!pluginRegistry.isEnabled(pluginId)) {
      return c.json({ error: '插件未启用', code: 'PLUGIN_DISABLED' }, 409);
    }
    const resolved = pluginRegistry.resolveClientEntry(pluginId);
    if (!resolved.ok) {
      return c.json({ error: resolved.error }, resolved.status);
    }
    let source: string;
    try {
      source = fs.readFileSync(resolved.filePath, 'utf8');
    } catch {
      return c.json({ error: '读取客户端入口失败' }, 500);
    }
    return c.body(source, 200, {
      'content-type': 'application/javascript; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    });
  });

  app.get('/api/plugins/:pluginId/client-asset', (c) => {
    const pluginId = c.req.param('pluginId');
    if (!PLUGIN_ID_RE.test(pluginId)) {
      return c.json({ error: '插件 id 格式非法' }, 400);
    }
    const entry = pluginRegistry.getEntry(pluginId);
    if (!entry) return c.json({ error: 'Plugin not found' }, 404);
    if (!pluginRegistry.isEnabled(pluginId)) {
      return c.json({ error: '插件未启用', code: 'PLUGIN_DISABLED' }, 409);
    }
    const relPath = c.req.query('path');
    if (typeof relPath !== 'string' || !relPath.trim()) {
      return c.json({ error: '缺少 path 查询参数' }, 400);
    }
    const resolved = pluginRegistry.resolveClientAsset(pluginId, relPath);
    if (!resolved.ok) {
      return c.json({ error: resolved.error }, resolved.status);
    }
    let buf: Buffer;
    try {
      buf = fs.readFileSync(resolved.filePath);
    } catch {
      return c.json({ error: '资源不存在' }, 404);
    }
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
    const ext = path.extname(resolved.filePath).toLowerCase();
    const headers: Record<string, string> = {
      'content-type': clientAssetMime(resolved.filePath),
      'cache-control': 'no-store',
      'content-length': String(buf.byteLength),
      'x-content-type-options': 'nosniff',
    };
    if (ext === '.html' || ext === '.htm' || ext === '.svg') {
      headers['content-security-policy'] = 'sandbox';
    }
    return c.body(ab, 200, headers);
  });
}
