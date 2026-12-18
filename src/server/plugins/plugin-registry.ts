import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  normalizePluginRelativePath,
  PLUGIN_ID_RE,
  PluginManifestSchema,
  type PluginManifest,
  type PluginSettingField,
  type PluginSummary,
} from '../../shared/plugin-types.js';

export const PASSWORD_MASK = '********';

export class PluginSettingsValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PluginSettingsValidationError';
  }
}

export interface PluginRegistryEntry {
  id: string;
  dirPath: string;
  manifest: PluginManifest | null;
  validationError?: string;
  hasServerEntry: boolean;
  hasClientEntry: boolean;
  serverEntryPath?: string;
  clientEntryPath?: string;
  reloadNonce: number;
  enabled: boolean;
}

interface PersistedRegistryPlugin {
  enabled?: boolean;
  reloadNonce?: number;
}

interface PersistedRegistry {
  version: 1;
  plugins: Record<string, PersistedRegistryPlugin>;
}

export interface PluginRegistryOptions {
  /** null 或空串表示禁用真实 plugins/ 自动扫描（测试隔离默认） */
  pluginsDir: string | null;
  pluginDataDir: string;
  registryPath: string;
  onWarn?: (message: string) => void;
}

export interface PluginScanResult {
  plugins: PluginSummary[];
  addedIds: string[];
  removedIds: string[];
}

function writeFileAtomicSync(filePath: string, content: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.tmp_${process.pid}_${crypto.randomBytes(4).toString('hex')}`;
  fs.writeFileSync(tmpPath, content, 'utf8');
  try {
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    try {
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
      fs.renameSync(tmpPath, filePath);
    } catch (retryErr) {
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch {
        // ignore temp cleanup
      }
      throw retryErr;
    }
    void err;
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function safeRealpath(filePath: string): string | null {
  try {
    return fs.realpathSync(filePath);
  } catch {
    return null;
  }
}

function isPathInsideDir(base: string, target: string): boolean {
  const rel = path.relative(base, target);
  return Boolean(rel) && !rel.startsWith('..') && !path.isAbsolute(rel);
}

function isRealPathInsideDir(baseDir: string, targetPath: string): boolean {
  const baseReal = safeRealpath(baseDir);
  const targetReal = safeRealpath(targetPath);
  if (!baseReal || !targetReal) return false;
  return isPathInsideDir(baseReal, targetReal);
}

function sameRealPath(a: string, b: string): boolean {
  const ra = safeRealpath(a);
  const rb = safeRealpath(b);
  if (!ra || !rb) return false;
  return process.platform === 'win32' ? ra.toLowerCase() === rb.toLowerCase() : ra === rb;
}

function defaultFromField(field: PluginSettingField): string | number | boolean | undefined {
  if (field.defaultValue === undefined) return undefined;
  return field.defaultValue;
}

/**
 * 应用插件目录与配置注册表：
 * - 严格小写 PLUGIN_ID_RE 与区分大小写 manifest.id === basename 校验；
 * - _registry.json / settings.json 原子写盘；
 * - password 设置项掩码返回 hasSecret，绝不回显明文；
 * - 支持禁用真实 plugins/ 自动扫描的隔离模式。
 */
export class PluginRegistry {
  private readonly pluginsDir: string | null;
  private readonly pluginDataDir: string;
  private readonly registryPath: string;
  private readonly onWarn: (message: string) => void;
  private entries = new Map<string, PluginRegistryEntry>();
  private knownIds = new Set<string>();
  private registry: PersistedRegistry = { version: 1, plugins: {} };
  private scanDone = false;

  constructor(options: PluginRegistryOptions) {
    this.pluginsDir = options.pluginsDir && options.pluginsDir.trim() ? options.pluginsDir : null;
    this.pluginDataDir = options.pluginDataDir;
    this.registryPath = options.registryPath;
    this.onWarn = options.onWarn ?? ((message) => console.warn(message));
    this.loadRegistry();
  }

  private loadRegistry(): void {
    if (!fs.existsSync(this.registryPath)) {
      this.registry = { version: 1, plugins: {} };
      return;
    }
    try {
      const raw = JSON.parse(fs.readFileSync(this.registryPath, 'utf8')) as unknown;
      if (!isPlainObject(raw) || !isPlainObject(raw.plugins)) {
        this.registry = { version: 1, plugins: {} };
        return;
      }
      const plugins: Record<string, PersistedRegistryPlugin> = {};
      for (const [id, value] of Object.entries(raw.plugins)) {
        if (!PLUGIN_ID_RE.test(id) || !isPlainObject(value)) continue;
        plugins[id] = {
          ...(typeof value.enabled === 'boolean' ? { enabled: value.enabled } : {}),
          ...(typeof value.reloadNonce === 'number' && Number.isFinite(value.reloadNonce)
            ? { reloadNonce: Math.max(0, Math.floor(value.reloadNonce)) }
            : {}),
        };
      }
      this.registry = { version: 1, plugins };
    } catch (err) {
      this.onWarn(
        `[plugin-registry] _registry.json 解析失败，使用空注册表：${err instanceof Error ? err.message : String(err)}`,
      );
      this.registry = { version: 1, plugins: {} };
    }
  }

  private saveRegistry(): void {
    const validIds = new Set(this.entries.keys());
    const plugins: Record<string, PersistedRegistryPlugin> = {};
    for (const [id, cfg] of Object.entries(this.registry.plugins)) {
      if (!validIds.has(id)) continue;
      plugins[id] = cfg;
    }
    this.registry = { version: 1, plugins };
    writeFileAtomicSync(this.registryPath, JSON.stringify(this.registry, null, 2));
  }

  public isScanEnabled(): boolean {
    return this.pluginsDir !== null;
  }

  public getPluginsDir(): string | null {
    return this.pluginsDir;
  }

  public getPluginDataDirBase(): string {
    return this.pluginDataDir;
  }

  public getRegistryPath(): string {
    return this.registryPath;
  }

  public getPluginDataDir(pluginId: string): string {
    if (!PLUGIN_ID_RE.test(pluginId)) {
      throw new Error(`非法插件 id：${pluginId}`);
    }
    return path.join(this.pluginDataDir, pluginId);
  }

  public ensurePluginDataDir(pluginId: string): string {
    const dir = this.getPluginDataDir(pluginId);
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  private resolveEntryPath(
    pluginDir: string,
    rawRel: string,
    label: string,
  ): { ok: true; rel: string; abs: string } | { ok: false; error: string } {
    const normalized = normalizePluginRelativePath(rawRel);
    if (!normalized) {
      return { ok: false, error: `${label} 路径非法或越界：${rawRel}` };
    }
    const base = path.resolve(pluginDir);
    const abs = path.resolve(base, ...normalized.split('/'));
    if (abs !== path.join(base, ...normalized.split('/')) || !isPathInsideDir(base, abs)) {
      return { ok: false, error: `${label} 路径越出插件目录：${rawRel}` };
    }
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
      return { ok: false, error: `${label} 入口文件不存在：${normalized}` };
    }
    if (!isRealPathInsideDir(base, abs)) {
      return { ok: false, error: `${label} 路径通过符号链接越出插件目录：${rawRel}` };
    }
    const realAbs = safeRealpath(abs) || abs;
    return { ok: true, rel: normalized, abs: realAbs };
  }

  private readEntryFromDisk(dirPath: string, id: string): PluginRegistryEntry {
    const persisted = this.registry.plugins[id];
    const reloadNonce = persisted?.reloadNonce ?? 0;
    const fallback: PluginRegistryEntry = {
      id,
      dirPath,
      manifest: null,
      hasServerEntry: false,
      hasClientEntry: false,
      reloadNonce,
      enabled: false,
    };
    const manifestPath = path.join(dirPath, 'manifest.json');
    let hasExactManifest = false;
    try {
      hasExactManifest = fs.readdirSync(dirPath).includes('manifest.json');
    } catch {
      hasExactManifest = false;
    }
    if (!hasExactManifest || !fs.existsSync(manifestPath)) {
      return { ...fallback, validationError: '缺少 manifest.json' };
    }
    let rawManifest: unknown;
    try {
      rawManifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as unknown;
    } catch (err) {
      return {
        ...fallback,
        validationError: `manifest.json 不是合法 JSON：${err instanceof Error ? err.message : String(err)}`,
      };
    }
    const parsed = PluginManifestSchema.safeParse(rawManifest);
    if (!parsed.success) {
      return {
        ...fallback,
        validationError: `manifest.json 校验失败：${parsed.error.issues
          .map((issue) => `${issue.path.join('.') || 'manifest'}: ${issue.message}`)
          .join('；')}`,
      };
    }
    const manifest = parsed.data;
    // 严格区分大小写全等：manifest.id 必须与目录 basename 完全一致（PLUGIN_ID_RE 已强制小写）
    if (manifest.id !== id) {
      return {
        ...fallback,
        manifest,
        validationError: `manifest.id（${manifest.id}）必须与目录名（${id}）严格大小写一致`,
      };
    }
    let serverEntryPath: string | undefined;
    let clientEntryPath: string | undefined;
    if (manifest.serverEntry !== undefined) {
      const resolved = this.resolveEntryPath(dirPath, manifest.serverEntry, 'serverEntry');
      if (!resolved.ok) return { ...fallback, manifest, validationError: resolved.error };
      serverEntryPath = resolved.abs;
    }
    if (manifest.clientEntry !== undefined) {
      const resolved = this.resolveEntryPath(dirPath, manifest.clientEntry, 'clientEntry');
      if (!resolved.ok) {
        return {
          ...fallback,
          manifest,
          ...(serverEntryPath ? { serverEntryPath } : {}),
          validationError: resolved.error,
        };
      }
      clientEntryPath = resolved.abs;
    }
    if (serverEntryPath && clientEntryPath && sameRealPath(serverEntryPath, clientEntryPath)) {
      return {
        ...fallback,
        manifest,
        serverEntryPath,
        validationError: 'clientEntry 不能与 serverEntry 指向同一文件',
      };
    }
    const enabled = persisted?.enabled === false ? false : true;
    return {
      id,
      dirPath,
      manifest,
      hasServerEntry: Boolean(serverEntryPath),
      hasClientEntry: Boolean(clientEntryPath),
      ...(serverEntryPath ? { serverEntryPath } : {}),
      ...(clientEntryPath ? { clientEntryPath } : {}),
      reloadNonce,
      enabled,
    };
  }

  /**
   * 扫描 plugins/ 目录：计算 addedIds / removedIds，刷新条目并持久化裁剪后的注册表。
   */
  public scan(): PluginScanResult {
    const nextEntries = new Map<string, PluginRegistryEntry>();
    if (this.pluginsDir) {
      let dirents: fs.Dirent[] = [];
      try {
        dirents = fs.readdirSync(this.pluginsDir, { withFileTypes: true });
      } catch (err) {
        const code = (err as NodeJS.ErrnoException)?.code;
        if (code !== 'ENOENT') {
          // 瞬时权限/IO 错误：保留现有条目与 _registry.json，绝不把空结果当成真实目录状态写盘
          this.onWarn(
            `[plugin-registry] 读取插件目录失败，保留上次扫描结果：${err instanceof Error ? err.message : String(err)}`,
          );
          return { plugins: this.listSummaries(), addedIds: [], removedIds: [] };
        }
        dirents = [];
      }
      for (const dirent of dirents) {
        if (!dirent.isDirectory()) continue;
        const id = dirent.name;
        if (!PLUGIN_ID_RE.test(id)) continue;
        const dirPath = path.join(this.pluginsDir, id);
        try {
          nextEntries.set(id, this.readEntryFromDisk(dirPath, id));
        } catch (err) {
          this.onWarn(
            `[plugin-registry] 读取插件 ${id} 失败：${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }
    }
    const nextIds = new Set(nextEntries.keys());
    const addedIds = [...nextIds].filter((id) => !this.knownIds.has(id)).sort();
    const removedIds = [...this.knownIds].filter((id) => !nextIds.has(id)).sort();
    this.entries = nextEntries;
    this.knownIds = nextIds;
    this.scanDone = true;
    if (this.pluginsDir !== null) {
      this.saveRegistry();
    }
    return {
      plugins: this.listSummaries(),
      addedIds,
      removedIds,
    };
  }

  public ensureScanned(): void {
    if (!this.scanDone) this.scan();
  }

  public hasPlugin(pluginId: string): boolean {
    return typeof pluginId === 'string' && PLUGIN_ID_RE.test(pluginId) && this.entries.has(pluginId);
  }

  public getEntry(pluginId: string): PluginRegistryEntry | null {
    return this.entries.get(pluginId) || null;
  }

  public getManifest(pluginId: string): PluginManifest | null {
    return this.entries.get(pluginId)?.manifest ?? null;
  }

  public isEnabled(pluginId: string): boolean {
    const entry = this.entries.get(pluginId);
    return Boolean(entry && entry.enabled && !entry.validationError);
  }

  public isReloadNonceValid(pluginId: string): void {
    void pluginId;
  }

  public setEnabled(pluginId: string, enabled: boolean): PluginManifest | null {
    const entry = this.entries.get(pluginId);
    if (!entry || !entry.manifest || entry.validationError) return null;
    entry.enabled = enabled;
    this.registry.plugins[pluginId] = {
      ...this.registry.plugins[pluginId],
      enabled,
      reloadNonce: entry.reloadNonce,
    };
    this.saveRegistry();
    return entry.manifest;
  }

  public bumpReloadNonce(pluginId: string): number {
    const entry = this.entries.get(pluginId);
    if (!entry) throw new Error(`Plugin not found: ${pluginId}`);
    entry.reloadNonce += 1;
    this.registry.plugins[pluginId] = {
      ...this.registry.plugins[pluginId],
      enabled: entry.enabled,
      reloadNonce: entry.reloadNonce,
    };
    this.saveRegistry();
    return entry.reloadNonce;
  }

  public listEntries(): PluginRegistryEntry[] {
    return [...this.entries.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }

  public getEnabledPlugins(requireServerEntry = false): PluginRegistryEntry[] {
    return this.listEntries().filter(
      (entry) =>
        entry.manifest &&
        !entry.validationError &&
        entry.enabled &&
        (!requireServerEntry || entry.hasServerEntry),
    );
  }

  public getEnabledPluginIds(): Set<string> {
    return new Set(this.getEnabledPlugins(false).map((entry) => entry.id));
  }

  public getPluginDir(pluginId: string): string | null {
    const entry = this.entries.get(pluginId);
    return entry ? entry.dirPath : null;
  }

  /**
   * 校验并解析客户端入口文件（GET /api/plugins/:id/client）：
   * 基于 realpath 校验入口位于插件目录内且不指向服务端入口（防符号链接逃逸与大小写绕过）。
   */
  public resolveClientEntry(
    pluginId: string,
  ): { ok: true; filePath: string } | { ok: false; status: 400 | 403 | 404; error: string } {
    const entry = this.entries.get(pluginId);
    if (!entry) return { ok: false, status: 404, error: 'Plugin not found' };
    if (entry.validationError) return { ok: false, status: 403, error: '插件清单校验未通过' };
    if (!entry.hasClientEntry || !entry.clientEntryPath) {
      return { ok: false, status: 404, error: '插件未声明客户端入口' };
    }
    const base = path.resolve(entry.dirPath);
    const filePath = path.resolve(entry.clientEntryPath);
    if (!isPathInsideDir(base, filePath)) {
      return { ok: false, status: 403, error: '客户端入口路径越出插件目录' };
    }
    if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
      return { ok: false, status: 404, error: '客户端入口文件不存在' };
    }
    if (!isRealPathInsideDir(base, filePath)) {
      return { ok: false, status: 403, error: '客户端入口路径通过符号链接越出插件目录' };
    }
    if (entry.serverEntryPath && sameRealPath(entry.serverEntryPath, filePath)) {
      return { ok: false, status: 403, error: '客户端入口不得指向服务端入口文件' };
    }
    return { ok: true, filePath: safeRealpath(filePath) || filePath };
  }

  /**
   * 校验并解析客户端静态资源相对路径（GET /api/plugins/:id/client-asset）。
   */
  public resolveClientAsset(
    pluginId: string,
    rawRelativePath: string,
  ):
    | { ok: true; filePath: string }
    | { ok: false; status: 400 | 403 | 404; error: string } {
    const entry = this.entries.get(pluginId);
    if (!entry) return { ok: false, status: 404, error: 'Plugin not found' };
    if (entry.validationError) return { ok: false, status: 403, error: '插件清单校验未通过' };
    const normalized = normalizePluginRelativePath(rawRelativePath);
    if (!normalized) {
      return { ok: false, status: 403, error: '非法资源路径：仅允许插件目录内的相对路径' };
    }
    const base = path.resolve(entry.dirPath);
    const abs = path.resolve(base, ...normalized.split('/'));
    if (abs !== path.join(base, ...normalized.split('/')) || !isPathInsideDir(base, abs)) {
      return { ok: false, status: 403, error: '资源路径越出插件目录' };
    }
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
      return { ok: false, status: 404, error: `资源不存在：${normalized}` };
    }
    if (!isRealPathInsideDir(base, abs)) {
      return { ok: false, status: 403, error: '资源路径通过符号链接越出插件目录' };
    }
    if (entry.serverEntryPath && sameRealPath(entry.serverEntryPath, abs)) {
      return { ok: false, status: 403, error: '禁止通过客户端资源接口读取服务端入口文件' };
    }
    return { ok: true, filePath: safeRealpath(abs) || abs };
  }

  // ==================== 设置读写与掩码 ====================

  private getSettingsPath(pluginId: string): string {
    return path.join(this.getPluginDataDir(pluginId), 'settings.json');
  }

  private readStoredSettings(pluginId: string): Record<string, unknown> {
    const fp = this.getSettingsPath(pluginId);
    if (!fs.existsSync(fp)) return {};
    try {
      const raw = JSON.parse(fs.readFileSync(fp, 'utf8')) as unknown;
      return isPlainObject(raw) ? raw : {};
    } catch (err) {
      this.onWarn(
        `[plugin-registry] 插件 ${pluginId} settings.json 解析失败：${err instanceof Error ? err.message : String(err)}`,
      );
      return {};
    }
  }

  private getSchemaFields(pluginId: string): PluginSettingField[] {
    const manifest = this.entries.get(pluginId)?.manifest;
    return manifest?.settingsSchema ?? [];
  }

  public getSettingsRaw(pluginId: string): Record<string, unknown> {
    const fields = this.getSchemaFields(pluginId);
    const stored = this.readStoredSettings(pluginId);
    const out: Record<string, unknown> = {};
    if (fields.length === 0) return out;
    const fieldByKey = new Map(fields.map((field) => [field.key, field]));
    for (const field of fields) {
      const def = defaultFromField(field);
      if (def !== undefined) out[field.key] = def;
      if (Object.prototype.hasOwnProperty.call(stored, field.key)) {
        const val = stored[field.key];
        if (this.isStoredValueCompatible(field, val)) out[field.key] = val;
      }
    }
    for (const [key, value] of Object.entries(stored)) {
      if (!fieldByKey.has(key) && fields.length === 0) out[key] = value;
    }
    return out;
  }

  private isStoredValueCompatible(field: PluginSettingField, value: unknown): boolean {
    if (field.type === 'number') return typeof value === 'number' && Number.isFinite(value);
    if (field.type === 'boolean') return typeof value === 'boolean';
    if (field.type === 'select') {
      return typeof value === 'string' && (field.options || []).some((opt) => opt.value === value);
    }
    return typeof value === 'string';
  }

  public getSettingsMasked(pluginId: string): {
    settings: Record<string, unknown>;
    hasSecret: Record<string, boolean>;
  } {
    const fields = this.getSchemaFields(pluginId);
    const raw = this.getSettingsRaw(pluginId);
    const settings: Record<string, unknown> = {};
    const hasSecret: Record<string, boolean> = {};
    for (const field of fields) {
      if (field.type === 'password') {
        const stored = typeof raw[field.key] === 'string' ? String(raw[field.key]) : '';
        hasSecret[field.key] = stored.length > 0;
        settings[field.key] = stored.length > 0 ? PASSWORD_MASK : '';
      } else if (raw[field.key] !== undefined) {
        settings[field.key] = raw[field.key];
      }
    }
    return { settings, hasSecret };
  }

  /**
   * 严格按 settingsSchema 校验并原子写盘 settings.json：
   * string / textarea / password 传 "" 或 null 时删键并回落 defaultValue ?? undefined。
   */
  public updateSettings(pluginId: string, rawInput: unknown): Record<string, unknown> {
    if (!isPlainObject(rawInput)) {
      throw new PluginSettingsValidationError('settings 必须为对象');
    }
    const fields = this.getSchemaFields(pluginId);
    const fieldByKey = new Map(fields.map((field) => [field.key, field]));
    if (fields.length === 0) {
      if (Object.keys(rawInput).length > 0) {
        throw new PluginSettingsValidationError('该插件未声明 settingsSchema，不能保存设置项');
      }
      return {};
    }
    const stored = { ...this.readStoredSettings(pluginId) };
    for (const [key, rawValue] of Object.entries(rawInput)) {
      const field = fieldByKey.get(key);
      if (!field) {
        throw new PluginSettingsValidationError(`未知设置项：${key}`);
      }
      if (field.type === 'password') {
        if (rawValue === PASSWORD_MASK) continue;
        if (rawValue === null || rawValue === undefined) {
          delete stored[key];
          continue;
        }
        if (typeof rawValue !== 'string') {
          throw new PluginSettingsValidationError(`设置项 ${key} 必须为字符串或 null`);
        }
        if (!rawValue.trim()) {
          delete stored[key];
          continue;
        }
        if (rawValue.length > 4000) {
          throw new PluginSettingsValidationError(`设置项 ${key} 长度不得超过 4000 字符`);
        }
        stored[key] = rawValue;
        continue;
      }
      if (field.type === 'string' || field.type === 'textarea') {
        if (rawValue === null || rawValue === undefined) {
          delete stored[key];
          continue;
        }
        if (typeof rawValue !== 'string') {
          throw new PluginSettingsValidationError(`设置项 ${key} 必须为字符串或 null`);
        }
        const trimmed = rawValue.trim();
        if (!trimmed) {
          delete stored[key];
          continue;
        }
        const maxLen = field.type === 'textarea' ? 20_000 : 4_000;
        if (trimmed.length > maxLen) {
          throw new PluginSettingsValidationError(`设置项 ${key} 长度不得超过 ${maxLen} 字符`);
        }
        stored[key] = trimmed;
        continue;
      }
      if (field.type === 'number') {
        if (rawValue === null || rawValue === '') {
          delete stored[key];
          continue;
        }
        if (typeof rawValue !== 'number' || !Number.isFinite(rawValue)) {
          throw new PluginSettingsValidationError(`设置项 ${key} 必须为有限数字`);
        }
        if (field.min !== undefined && rawValue < field.min) {
          throw new PluginSettingsValidationError(`设置项 ${key} 不得小于 ${field.min}`);
        }
        if (field.max !== undefined && rawValue > field.max) {
          throw new PluginSettingsValidationError(`设置项 ${key} 不得大于 ${field.max}`);
        }
        stored[key] = rawValue;
        continue;
      }
      if (field.type === 'boolean') {
        if (rawValue === null || rawValue === undefined) {
          delete stored[key];
          continue;
        }
        if (typeof rawValue !== 'boolean') {
          throw new PluginSettingsValidationError(`设置项 ${key} 必须为布尔值`);
        }
        stored[key] = rawValue;
        continue;
      }
      if (field.type === 'select') {
        if (rawValue === null || rawValue === undefined || rawValue === '') {
          delete stored[key];
          continue;
        }
        if (typeof rawValue !== 'string' || !(field.options || []).some((opt) => opt.value === rawValue)) {
          throw new PluginSettingsValidationError(`设置项 ${key} 必须为 options 中声明的枚举值`);
        }
        stored[key] = rawValue;
        continue;
      }
      throw new PluginSettingsValidationError(`设置项 ${key} 控件类型不受支持`);
    }
    const settingsPath = this.getSettingsPath(pluginId);
    writeFileAtomicSync(settingsPath, JSON.stringify(stored, null, 2));
    return this.getSettingsRaw(pluginId);
  }

  public getSummary(pluginId: string): PluginSummary | null {
    const entry = this.entries.get(pluginId);
    if (!entry) return null;
    return this.toSummary(entry);
  }

  private toSummary(entry: PluginRegistryEntry): PluginSummary {
    const manifest = entry.manifest;
    const valid = Boolean(manifest) && !entry.validationError;
    const base: PluginSummary = {
      id: entry.id,
      name: manifest?.name || entry.id,
      version: manifest?.version || '0.0.0',
      enabled: valid && entry.enabled,
      valid,
      hasServerEntry: entry.hasServerEntry,
      hasClientEntry: entry.hasClientEntry,
      reloadNonce: entry.reloadNonce,
      loaded: false,
      circuitBroken: false,
    };
    if (manifest?.description) base.description = manifest.description;
    if (manifest?.author) base.author = manifest.author;
    if (manifest?.serverEntry) base.serverEntry = manifest.serverEntry;
    if (manifest?.clientEntry) base.clientEntry = manifest.clientEntry;
    if (manifest?.settingsSchema && manifest.settingsSchema.length > 0) {
      base.settingsSchema = manifest.settingsSchema;
      const masked = this.getSettingsMasked(entry.id);
      base.settingsMasked = masked.settings;
      base.hasSecret = masked.hasSecret;
    }
    if (manifest?.ui) base.ui = manifest.ui;
    if (entry.validationError) base.error = entry.validationError;
    return base;
  }

  public listSummaries(): PluginSummary[] {
    return this.listEntries().map((entry) => this.toSummary(entry));
  }
}
