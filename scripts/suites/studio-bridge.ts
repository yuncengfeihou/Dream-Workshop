/**
 * DreamForge 创作工坊薄适配核心（供 CLI / Stdio MCP / 自动化测试共用）。
 *
 * 边界铁律：
 * - 100% 走本地 HTTP API（`127.0.0.1:3789`）或只读共享纯函数，绝不直连 SQLite；
 * - 仅开放创作工坊安全面（世界包 / 预设 / 规则 / 插件脚手架与体检），绝不暴露删档或读写 API Key 接口。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PLUGIN_ID_RE,
  PluginManifestSchema,
} from '../../src/shared/plugin-types.js';
import type { WorldPackEntity, WorldPackOpening } from '../../src/shared/types.js';
import {
  lintWorldPack as runLintWorldPack,
  type WorldPackLintReport,
} from '../../src/shared/worldpack-linter.js';
import {
  BundledPresetDocumentSchema,
  WorldPackJsonImportSchema,
} from '../../src/shared/worldpack-schemas.js';
import { checkPluginDir, type PluginCheckResult } from './check-plugin.js';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
export const PROJECT_ROOT = path.resolve(SCRIPT_DIR, '..', '..');
export const DEFAULT_PLUGINS_ROOT = path.join(PROJECT_ROOT, 'plugins');
export const DEFAULT_DF_API_URL = 'http://127.0.0.1:3789';

export interface StudioClientOptions {
  baseUrl?: string;
  accessToken?: string;
  timeoutMs?: number;
}

export interface SchemaIssueItem {
  path: string;
  message: string;
}

export interface WorldPackValidationResult {
  valid: boolean;
  schemaIssues?: SchemaIssueItem[];
  lint?: WorldPackLintReport;
}

export interface PresetValidationResult {
  valid: boolean;
  issues?: SchemaIssueItem[];
  summary?: {
    name: string;
    moduleCount: number;
    slots: Record<string, number>;
  };
}

export type PluginScaffoldMode = 'fullstack' | 'server-only' | 'client-only';

export interface ScaffoldPluginOptions {
  pluginId: string;
  name?: string;
  description?: string;
  author?: string;
  mode?: PluginScaffoldMode;
  pluginsRoot?: string;
}

export interface ScaffoldPluginResult {
  ok: boolean;
  pluginId: string;
  dir: string;
  files: string[];
  check: PluginCheckResult;
}

export class StudioApiError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly issues?: unknown;
  readonly body?: unknown;

  constructor(
    message: string,
    status: number,
    options?: { code?: string; issues?: unknown; body?: unknown },
  ) {
    super(message);
    this.name = 'StudioApiError';
    this.status = status;
    this.code = options?.code;
    this.issues = options?.issues;
    this.body = options?.body;
  }
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function readJsonFile(filePath: string): unknown {
  const abs = path.resolve(filePath);
  const raw = fs.readFileSync(abs, 'utf8');
  try {
    return JSON.parse(raw);
  } catch (err) {
    throw new Error(`JSON 解析失败（${abs}）：${err instanceof Error ? err.message : String(err)}`);
  }
}

function formatZodIssues(issues: ReadonlyArray<{ path: (string | number)[]; message: string }>): SchemaIssueItem[] {
  return issues.map((issue) => ({
    path: issue.path.join('.'),
    message: issue.message,
  }));
}

// ==================== 离线纯函数校验与插件脚手架 ====================

export function validateWorldPackJson(payload: unknown): WorldPackValidationResult {
  const parsed = WorldPackJsonImportSchema.safeParse(payload);
  if (!parsed.success) {
    return {
      valid: false,
      schemaIssues: formatZodIssues(parsed.error.issues),
    };
  }
  const entities: WorldPackEntity[] = parsed.data.entities.map((entity) => ({
    ...entity,
    activationPolicy: entity.activationPolicy ?? 'semantic',
    region: entity.region?.trim() || undefined,
    triggers: entity.triggers ?? undefined,
    physiologyAnchor: entity.physiologyAnchor?.trim() || undefined,
  }));
  const openings: WorldPackOpening[] = parsed.data.openings.map((opening) => ({
    ...opening,
    initialLocation: opening.initialLocation?.trim() || undefined,
    initialWeather: opening.initialWeather?.trim() || undefined,
  }));
  const report = runLintWorldPack({
    meta: { ...parsed.data.meta, id: parsed.data.meta.id || 'wp_validation_preview' },
    scenarios: parsed.data.scenarios,
    entities,
    relations: parsed.data.relations,
    openings,
  });
  return {
    valid: report.ok,
    lint: report,
  };
}

export function validateWorldPackJsonFile(filePath: string): WorldPackValidationResult {
  return validateWorldPackJson(readJsonFile(filePath));
}

export function validatePresetJson(payload: unknown): PresetValidationResult {
  const parsed = BundledPresetDocumentSchema.safeParse(payload);
  if (!parsed.success) {
    return {
      valid: false,
      issues: formatZodIssues(parsed.error.issues),
    };
  }
  const slots: Record<string, number> = {};
  for (const mod of parsed.data.modules) {
    slots[mod.slot] = (slots[mod.slot] ?? 0) + 1;
  }
  return {
    valid: true,
    summary: {
      name: parsed.data.name,
      moduleCount: parsed.data.modules.length,
      slots,
    },
  };
}

export function validatePresetJsonFile(filePath: string): PresetValidationResult {
  return validatePresetJson(readJsonFile(filePath));
}

export function checkPlugin(target = 'plugins', pluginsRoot = DEFAULT_PLUGINS_ROOT): PluginCheckResult[] {
  const trimmed = target.trim();
  const rootAbs = path.resolve(pluginsRoot);
  const directAbs = path.resolve(trimmed);

  let targetDir: string;
  if (fs.existsSync(directAbs)) {
    targetDir = directAbs;
  } else if (trimmed === 'plugins' || trimmed === '') {
    targetDir = rootAbs;
  } else {
    targetDir = path.join(rootAbs, trimmed);
  }

  if (!fs.existsSync(targetDir)) {
    return [{ dir: targetDir, id: null, ok: false, errors: [`目录不存在：${targetDir}`] }];
  }

  const stat = fs.statSync(targetDir);
  if (!stat.isDirectory()) {
    return [{ dir: targetDir, id: null, ok: false, errors: [`不是目录：${targetDir}`] }];
  }

  if (fs.existsSync(path.join(targetDir, 'manifest.json'))) {
    return [checkPluginDir(targetDir)];
  }

  const subDirs = fs
    .readdirSync(targetDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(targetDir, entry.name))
    .filter((dir) => fs.existsSync(path.join(dir, 'manifest.json')));

  if (subDirs.length === 0) {
    return [{ dir: targetDir, id: null, ok: false, errors: [`目录下未找到任何包含 manifest.json 的插件：${targetDir}`] }];
  }

  return subDirs.map((dir) => checkPluginDir(dir));
}

function isInsideDir(parentDir: string, childPath: string): boolean {
  const parent = path.resolve(parentDir);
  const child = path.resolve(childPath);
  const rel = path.relative(parent, child);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

export function scaffoldPlugin(options: ScaffoldPluginOptions): ScaffoldPluginResult {
  const pluginId = options.pluginId.trim();
  if (!PLUGIN_ID_RE.test(pluginId)) {
    throw new Error(
      `非法 pluginId「${pluginId}」：必须匹配 ^[a-z0-9][a-z0-9_-]{1,47}$（严格小写）`,
    );
  }

  const mode: PluginScaffoldMode = options.mode ?? 'fullstack';
  const pluginsRoot = path.resolve(options.pluginsRoot ?? DEFAULT_PLUGINS_ROOT);
  const targetDir = path.resolve(pluginsRoot, pluginId);
  if (!isInsideDir(pluginsRoot, targetDir)) {
    throw new Error(`插件目录越界：${targetDir}`);
  }
  if (fs.existsSync(targetDir)) {
    throw new Error(`目标插件目录已存在，拒绝覆盖：${targetDir}`);
  }

  const includeServer = mode === 'fullstack' || mode === 'server-only';
  const includeClient = mode === 'fullstack' || mode === 'client-only';
  const displayName = options.name?.trim() || pluginId;
  const description = options.description?.trim() || `${displayName}（DreamForge 应用插件）`;
  const author = options.author?.trim() || 'DreamForge Creator';

  const manifestObj = {
    id: pluginId,
    name: displayName,
    version: '0.1.0',
    description,
    author,
    ...(includeServer ? { serverEntry: 'server.mjs' } : {}),
    ...(includeClient ? { clientEntry: 'client.mjs' } : {}),
    ...(includeServer
      ? {
          ui: {
            turnActions: [{ id: 'ping', label: '插件自检', actionName: 'ping' }],
          },
        }
      : {}),
  };

  const manifest = PluginManifestSchema.parse(manifestObj);
  fs.mkdirSync(targetDir, { recursive: true });
  const files: string[] = [];

  const manifestPath = path.join(targetDir, 'manifest.json');
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  files.push(manifestPath);

  if (includeServer) {
    const serverPath = path.join(targetDir, 'server.mjs');
    const serverCode = [
      "/** @typedef {import('../dreamforge-plugin.js').DreamForgeServerSdk} ServerSdk */",
      '',
      '/** @param {ServerSdk} df */',
      'export async function activate(df) {',
      "  df.actions.register('ping', async (args) => ({",
      '    ok: true,',
      `    pluginId: '${pluginId}',`,
      '    echo: args ?? null,',
      '  }));',
      "  df.events.on('turn.committed', (ev) => {",
      "    df.log.info('turn.committed', ev?.turnId ?? '');",
      '  });',
      '}',
      '',
      '/** @param {ServerSdk} df */',
      'export async function deactivate(df) {',
      "  df.log.info('deactivated');",
      '}',
      '',
    ].join('\n');
    fs.writeFileSync(serverPath, serverCode, 'utf8');
    files.push(serverPath);
  }

  if (includeClient) {
    const clientPath = path.join(targetDir, 'client.mjs');
    const clientCode = [
      "/** @typedef {import('../dreamforge-plugin.js').DreamForgeClientSdk} ClientSdk */",
      '',
      '/** @param {ClientSdk} df */',
      'export function activate(df) {',
      `  const offFooter = df.ui.registerTurnFooterRenderer('${pluginId.replace(/-/g, '_')}_footer', (shadowRoot) => {`,
      "    const btn = document.createElement('button');",
      "    btn.type = 'button';",
      `    btn.textContent = '${displayName.replace(/'/g, "\\'")}';`,
      "    btn.style.cssText = 'font-size:12px;padding:2px 8px;border-radius:6px;border:1px solid var(--border-subtle);background:var(--bg-elevated);color:var(--text-main);cursor:pointer;';",
      '    btn.onclick = () => {',
      includeServer
        ? "      df.invoke('ping', { from: 'footer' }).then(() => df.ui.notify('插件响应正常', 'info')).catch((err) => df.ui.notify(String(err), 'error'));"
        : "      df.ui.notify('客户端插件已挂载', 'info');",
      '    };',
      '    shadowRoot.appendChild(btn);',
      '    return () => btn.remove();',
      '  });',
      '  return () => {',
      '    offFooter();',
      '  };',
      '}',
      '',
    ].join('\n');
    fs.writeFileSync(clientPath, clientCode, 'utf8');
    files.push(clientPath);
  }

  const check = checkPluginDir(targetDir);
  return {
    ok: check.ok,
    pluginId,
    dir: targetDir,
    files,
    check,
  };
}

// ==================== HTTP 薄客户端 ====================

export class DreamForgeStudioClient {
  readonly baseUrl: string;
  private readonly accessToken: string;
  private readonly timeoutMs: number;

  constructor(options: StudioClientOptions = {}) {
    const rawUrl = options.baseUrl ?? process.env.DF_API_URL ?? DEFAULT_DF_API_URL;
    this.baseUrl = rawUrl.replace(/\/+$/, '');
    this.accessToken = (options.accessToken ?? process.env.DF_ACCESS_TOKEN ?? '').trim();
    this.timeoutMs = options.timeoutMs ?? 15_000;
  }

  private async request<T = unknown>(
    method: string,
    apiPath: string,
    options?: { query?: Record<string, string | undefined>; body?: unknown },
  ): Promise<T> {
    const url = new URL(apiPath.startsWith('/') ? apiPath : `/${apiPath}`, `${this.baseUrl}/`);
    if (options?.query) {
      for (const [k, v] of Object.entries(options.query)) {
        if (v !== undefined && v !== '') url.searchParams.set(k, v);
      }
    }

    const headers: Record<string, string> = {};
    if (this.accessToken) {
      headers.Authorization = `Bearer ${this.accessToken}`;
    }
    let bodyText: string | undefined;
    if (options?.body !== undefined) {
      headers['content-type'] = 'application/json';
      bodyText = JSON.stringify(options.body);
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    let res: Response;
    try {
      res = await fetch(url, {
        method,
        headers,
        body: bodyText,
        signal: controller.signal,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new StudioApiError(`无法连接造梦工坊服务（${this.baseUrl}）：${msg}`, 0);
    } finally {
      clearTimeout(timer);
    }

    const contentType = res.headers.get('content-type') || '';
    const isJson = contentType.includes('application/json');
    const data = isJson ? await res.json().catch(() => null) : await res.text().catch(() => '');

    if (!res.ok) {
      const rec = isPlainObject(data) ? data : null;
      const errMsg =
        (rec && typeof rec.error === 'string' && rec.error) ||
        `HTTP ${res.status} ${res.statusText}`;
      throw new StudioApiError(errMsg, res.status, {
        code: rec && typeof rec.code === 'string' ? rec.code : undefined,
        issues: rec?.issues,
        body: data,
      });
    }

    return data as T;
  }

  // ---- Health ----

  health(): Promise<Record<string, unknown>> {
    return this.request('GET', '/api/health');
  }

  // ---- WorldPack ----

  listWorldPacks(): Promise<{ worldpacks: Array<Record<string, unknown>> }> {
    return this.request('GET', '/api/worldpacks');
  }

  listTemplates(): Promise<{ templates: Array<Record<string, unknown>> }> {
    return this.request('GET', '/api/worldpacks/templates');
  }

  async getWorldPackSummary(
    id: string,
    opts?: { includeFullEntities?: boolean },
  ): Promise<Record<string, unknown>> {
    const enc = encodeURIComponent(id);
    const full = await this.request<Record<string, unknown>>('GET', `/api/worldpacks/${enc}`);
    if (opts?.includeFullEntities) return full;

    const entities = Array.isArray(full.entities) ? full.entities : [];
    const relations = Array.isArray(full.relations) ? full.relations : [];
    const openings = Array.isArray(full.openings) ? full.openings : [];
    const scenarios = Array.isArray(full.scenarios) ? full.scenarios : [];
    const meta = isPlainObject(full.meta) ? full.meta : {};

    return {
      meta,
      scenarios: scenarios.map((item) => {
        const sc = isPlainObject(item) ? item : {};
        const initialState = isPlainObject(sc.initialState) ? sc.initialState : {};
        return {
          id: sc.id,
          title: sc.title,
          description: sc.description,
          world: initialState.world ?? null,
          protagonist: initialState.protagonist ?? null,
          characterNames: isPlainObject(initialState.characters) ? Object.keys(initialState.characters) : [],
          worldEntityKeys: isPlainObject(initialState.worldEntities) ? Object.keys(initialState.worldEntities) : [],
          moduleIds: isPlainObject(initialState.modules) ? Object.keys(initialState.modules) : [],
        };
      }),
      counts: {
        scenarios: scenarios.length,
        entities: entities.length,
        relations: relations.length,
        openings: openings.length,
      },
      entities: entities.map((item) => {
        const e = isPlainObject(item) ? item : {};
        return {
          id: e.id,
          comment: e.comment,
          category: e.category,
          ...(Array.isArray(e.scenarioIds) && e.scenarioIds.length > 0 ? { scenarioIds: e.scenarioIds } : {}),
          activationPolicy: e.activationPolicy,
          directoryVisibility: e.directoryVisibility,
          region: e.region,
          priority: e.priority,
        };
      }),
      relations: relations.map((item) => {
        const r = isPlainObject(item) ? item : {};
        return {
          id: r.id,
          fromName: r.fromName,
          toName: r.toName,
          relationType: r.relationType,
          autoPull: Boolean(r.autoPull),
          ...(Array.isArray(r.scenarioIds) && r.scenarioIds.length > 0 ? { scenarioIds: r.scenarioIds } : {}),
        };
      }),
      openings: openings.map((item) => {
        const o = isPlainObject(item) ? item : {};
        return {
          id: o.id,
          scenarioId: o.scenarioId,
          title: o.title,
          initialLocation: o.initialLocation,
          initialWeather: o.initialWeather,
        };
      }),
    };
  }

  exportWorldPackJson(id: string): Promise<Record<string, unknown>> {
    return this.request('GET', `/api/worldpacks/${encodeURIComponent(id)}/export-json`);
  }

  async importWorldPackJson(payload: unknown): Promise<Record<string, unknown>> {
    const check = validateWorldPackJson(payload);
    if (!check.valid) {
      throw new StudioApiError('WorldPack JSON 离线预检未通过', 400, {
        code: 'LOCAL_VALIDATION_FAILED',
        issues: check.schemaIssues ?? check.lint?.errors,
        body: check,
      });
    }
    return this.request('POST', '/api/worldpacks/import-json', { body: payload });
  }

  patchWorldPackMeta(id: string, patch: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.request('PATCH', `/api/worldpacks/${encodeURIComponent(id)}/meta`, { body: patch });
  }

  listScenarios(id: string): Promise<{ scenarios: Array<Record<string, unknown>> }> {
    return this.request('GET', `/api/worldpacks/${encodeURIComponent(id)}/scenarios`);
  }

  createScenario(id: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.request('POST', `/api/worldpacks/${encodeURIComponent(id)}/scenarios`, { body });
  }

  updateScenario(
    id: string,
    scenarioId: string,
    patch: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    return this.request(
      'PATCH',
      `/api/worldpacks/${encodeURIComponent(id)}/scenarios/${encodeURIComponent(scenarioId)}`,
      { body: patch },
    );
  }

  cloneScenario(
    id: string,
    scenarioId: string,
    body: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    return this.request(
      'POST',
      `/api/worldpacks/${encodeURIComponent(id)}/scenarios/${encodeURIComponent(scenarioId)}/clone`,
      { body },
    );
  }

  deleteScenario(id: string, scenarioId: string): Promise<Record<string, unknown>> {
    return this.request(
      'DELETE',
      `/api/worldpacks/${encodeURIComponent(id)}/scenarios/${encodeURIComponent(scenarioId)}`,
    );
  }

  reorderScenarios(id: string, orderedIds: string[]): Promise<{ scenarios: Array<Record<string, unknown>> }> {
    return this.request('PUT', `/api/worldpacks/${encodeURIComponent(id)}/scenarios/reorder`, {
      body: { orderedIds },
    });
  }

  getScenarioInitialState(id: string, scenarioId: string): Promise<Record<string, unknown>> {
    return this.request(
      'GET',
      `/api/worldpacks/${encodeURIComponent(id)}/scenarios/${encodeURIComponent(scenarioId)}/initial-state`,
    );
  }

  listEntities(
    id: string,
    filter?: { category?: string; region?: string; q?: string },
  ): Promise<{ entities: Array<Record<string, unknown>>; total: number }> {
    return this.request('GET', `/api/worldpacks/${encodeURIComponent(id)}/entities`, {
      query: {
        category: filter?.category,
        region: filter?.region,
        q: filter?.q,
      },
    });
  }

  async upsertEntity(
    id: string,
    entity: Record<string, unknown>,
  ): Promise<{ action: 'created' | 'updated'; entity: Record<string, unknown> }> {
    const encWp = encodeURIComponent(id);
    const entityId = typeof entity.id === 'string' ? entity.id.trim() : '';
    if (entityId) {
      try {
        const res = await this.request<{ entity: Record<string, unknown> }>(
          'PUT',
          `/api/worldpacks/${encWp}/entities/${encodeURIComponent(entityId)}`,
          { body: entity },
        );
        return { action: 'updated', entity: res.entity };
      } catch (err) {
        if (!(err instanceof StudioApiError) || err.status !== 404) throw err;
      }
    }
    const res = await this.request<{ entity: Record<string, unknown> }>(
      'POST',
      `/api/worldpacks/${encWp}/entities`,
      { body: entity },
    );
    return { action: 'created', entity: res.entity };
  }

  async upsertEntities(
    id: string,
    input: Record<string, unknown> | Array<Record<string, unknown>>,
  ): Promise<{ count: number; results: Array<{ action: 'created' | 'updated'; entity: Record<string, unknown> }> }> {
    const items = Array.isArray(input) ? input : [input];
    const results: Array<{ action: 'created' | 'updated'; entity: Record<string, unknown> }> = [];
    for (const item of items) {
      results.push(await this.upsertEntity(id, item));
    }
    return { count: results.length, results };
  }

  deleteEntity(id: string, entityId: string): Promise<{ ok: boolean }> {
    return this.request(
      'DELETE',
      `/api/worldpacks/${encodeURIComponent(id)}/entities/${encodeURIComponent(entityId)}`,
    );
  }

  listRelations(id: string): Promise<{ relations: Array<Record<string, unknown>> }> {
    return this.request('GET', `/api/worldpacks/${encodeURIComponent(id)}/relations`);
  }

  async upsertRelation(
    id: string,
    relation: Record<string, unknown>,
  ): Promise<{ action: 'created' | 'updated'; relation: Record<string, unknown> }> {
    const encWp = encodeURIComponent(id);
    const relId = typeof relation.id === 'string' ? relation.id.trim() : '';
    if (relId) {
      try {
        const res = await this.request<{ relation: Record<string, unknown> }>(
          'PUT',
          `/api/worldpacks/${encWp}/relations/${encodeURIComponent(relId)}`,
          { body: relation },
        );
        return { action: 'updated', relation: res.relation };
      } catch (err) {
        if (!(err instanceof StudioApiError) || err.status !== 404) throw err;
      }
    }
    const res = await this.request<{ relation: Record<string, unknown> }>(
      'POST',
      `/api/worldpacks/${encWp}/relations`,
      { body: relation },
    );
    return { action: 'created', relation: res.relation };
  }

  async upsertRelations(
    id: string,
    input: Record<string, unknown> | Array<Record<string, unknown>>,
  ): Promise<{ count: number; results: Array<{ action: 'created' | 'updated'; relation: Record<string, unknown> }> }> {
    const items = Array.isArray(input) ? input : [input];
    const results: Array<{ action: 'created' | 'updated'; relation: Record<string, unknown> }> = [];
    for (const item of items) {
      results.push(await this.upsertRelation(id, item));
    }
    return { count: results.length, results };
  }

  deleteRelation(id: string, relationId: string): Promise<{ ok: boolean }> {
    return this.request(
      'DELETE',
      `/api/worldpacks/${encodeURIComponent(id)}/relations/${encodeURIComponent(relationId)}`,
    );
  }

  listOpenings(id: string): Promise<{ openings: Array<Record<string, unknown>> }> {
    return this.request('GET', `/api/worldpacks/${encodeURIComponent(id)}/openings`);
  }

  async upsertOpening(
    id: string,
    opening: Record<string, unknown>,
  ): Promise<{ action: 'created' | 'updated'; opening: Record<string, unknown> }> {
    const encWp = encodeURIComponent(id);
    const openingId = typeof opening.id === 'string' ? opening.id.trim() : '';
    if (openingId) {
      try {
        const res = await this.request<{ opening: Record<string, unknown> }>(
          'PUT',
          `/api/worldpacks/${encWp}/openings/${encodeURIComponent(openingId)}`,
          { body: opening },
        );
        return { action: 'updated', opening: res.opening };
      } catch (err) {
        if (!(err instanceof StudioApiError) || err.status !== 404) throw err;
      }
    }
    const res = await this.request<{ opening: Record<string, unknown> }>(
      'POST',
      `/api/worldpacks/${encWp}/openings`,
      { body: opening },
    );
    return { action: 'created', opening: res.opening };
  }

  async upsertOpenings(
    id: string,
    input: Record<string, unknown> | Array<Record<string, unknown>>,
  ): Promise<{ count: number; results: Array<{ action: 'created' | 'updated'; opening: Record<string, unknown> }> }> {
    const items = Array.isArray(input) ? input : [input];
    const results: Array<{ action: 'created' | 'updated'; opening: Record<string, unknown> }> = [];
    for (const item of items) {
      results.push(await this.upsertOpening(id, item));
    }
    return { count: results.length, results };
  }

  deleteOpening(id: string, openingId: string): Promise<{ ok: boolean }> {
    return this.request(
      'DELETE',
      `/api/worldpacks/${encodeURIComponent(id)}/openings/${encodeURIComponent(openingId)}`,
    );
  }

  lintWorldPack(id: string, draft?: Record<string, unknown>): Promise<Record<string, unknown>> {
    const enc = encodeURIComponent(id);
    if (draft) {
      return this.request('POST', `/api/worldpacks/${enc}/lint`, { body: draft });
    }
    return this.request('GET', `/api/worldpacks/${enc}/lint`);
  }

  simulateWorldPack(id: string, req?: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.request('POST', `/api/worldpacks/${encodeURIComponent(id)}/simulate`, {
      body: req ?? {},
    });
  }

  // ---- Presets ----

  listPresets(): Promise<Record<string, unknown>> {
    return this.request('GET', '/api/presets');
  }

  getPreset(id: string): Promise<{ preset: Record<string, unknown> }> {
    return this.request('GET', `/api/presets/${encodeURIComponent(id)}`);
  }

  exportPreset(id: string): Promise<Record<string, unknown>> {
    return this.request('GET', `/api/presets/${encodeURIComponent(id)}/export`);
  }

  async importPreset(payload: unknown): Promise<Record<string, unknown>> {
    const check = validatePresetJson(payload);
    if (!check.valid) {
      throw new StudioApiError('Preset JSON 离线预检未通过', 400, {
        code: 'LOCAL_VALIDATION_FAILED',
        issues: check.issues,
        body: check,
      });
    }
    return this.request('POST', '/api/presets/import', { body: payload });
  }

  patchPreset(id: string, patch: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.request('PATCH', `/api/presets/${encodeURIComponent(id)}`, { body: patch });
  }

  async upsertPresetModule(
    presetId: string,
    mod: Record<string, unknown>,
  ): Promise<{ action: 'created' | 'updated'; preset: Record<string, unknown> }> {
    const encPreset = encodeURIComponent(presetId);
    const modId = typeof mod.id === 'string' ? mod.id.trim() : '';
    if (modId) {
      const existing = await this.getPreset(presetId);
      const modules = Array.isArray(existing.preset?.modules) ? existing.preset.modules : [];
      const found = modules.some((item) => isPlainObject(item) && item.id === modId);
      if (found) {
        const { id: _ignored, ...patchFields } = mod;
        const res = await this.request<{ preset: Record<string, unknown> }>(
          'PATCH',
          `/api/presets/${encPreset}/modules/${encodeURIComponent(modId)}`,
          { body: patchFields },
        );
        return { action: 'updated', preset: res.preset };
      }
    }
    const res = await this.request<{ preset: Record<string, unknown> }>(
      'POST',
      `/api/presets/${encPreset}/modules`,
      { body: mod },
    );
    return { action: 'created', preset: res.preset };
  }

  previewPreset(id: string): Promise<Record<string, unknown>> {
    return this.request('GET', `/api/presets/${encodeURIComponent(id)}/preview`);
  }

  // ---- Plugins ----

  listPlugins(): Promise<Record<string, unknown>> {
    return this.request('GET', '/api/plugins');
  }

  rescanPlugins(): Promise<Record<string, unknown>> {
    return this.request('POST', '/api/plugins/rescan');
  }

  reloadPlugin(pluginId: string): Promise<Record<string, unknown>> {
    return this.request('POST', `/api/plugins/${encodeURIComponent(pluginId)}/reload`);
  }

  setPluginEnabled(pluginId: string, enabled: boolean): Promise<Record<string, unknown>> {
    return this.request(
      'POST',
      `/api/plugins/${encodeURIComponent(pluginId)}/${enabled ? 'enable' : 'disable'}`,
    );
  }
}
