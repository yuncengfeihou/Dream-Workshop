/**
 * DreamForge 创作工坊零依赖 Stdio MCP Server（JSON-RPC 2.0，NDJSON on stdin/stdout）。
 *
 * 边界铁律：
 * - 严格暴露 17 个高内聚创作工坊工具，100% 复用 studio-bridge.ts；
 * - 绝不直连 SQLite，不暴露删存档、推演写存档或读写 API Key 接口；
 * - stdout 仅输出合法 JSON-RPC 消息，一切错误/诊断日志只写 stderr。
 */
import path from 'node:path';
import { RELEASE_VERSION } from '../../src/shared/version.js';
import readline from 'node:readline';
import { pathToFileURL } from 'node:url';
import {
  DreamForgeStudioClient,
  StudioApiError,
  checkPlugin,
  isPlainObject,
  readJsonFile,
  scaffoldPlugin,
  validatePresetJson,
  validatePresetJsonFile,
  validateWorldPackJson,
  validateWorldPackJsonFile,
  type PluginScaffoldMode,
} from './studio-bridge.js';

export interface McpToolDef {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: unknown;
}

export interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

const SUPPORTED_PROTOCOL_VERSIONS = new Set(['2025-06-18', '2025-03-26', '2024-11-05']);
const DEFAULT_PROTOCOL_VERSION = '2025-03-26';

export const MCP_TOOLS: ReadonlyArray<McpToolDef> = [
  {
    name: 'df_health',
    description: '检查本地造梦工坊（DreamForge）服务端健康状态与版本信息。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'df_worldpack_list',
    description: '列出造梦工坊中的全部作品世界包，可选附带 5 套开局模板列表。',
    inputSchema: {
      type: 'object',
      properties: {
        includeTemplates: { type: 'boolean', description: '是否同时返回开局脚手架模板列表' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'df_worldpack_get',
    description: '读取指定世界包的元信息、能力开关、开局场景与词条/关系/开场白摘要（可选返回完整实体数组）。',
    inputSchema: {
      type: 'object',
      properties: {
        worldPackId: { type: 'string', description: '世界包 ID' },
        includeFullEntities: { type: 'boolean', description: '是否返回完整 entities/relations/openings 原文' },
      },
      required: ['worldPackId'],
      additionalProperties: false,
    },
  },
  {
    name: 'df_worldpack_validate_json',
    description: '离线校验 WorldPack JSON v1（严格 Zod + 26 项 WorldPackLinter），无需启动服务端。',
    inputSchema: {
      type: 'object',
      properties: {
        payload: { type: 'object', description: 'WorldPack JSON v1 对象（与 filePath 二选一）' },
        filePath: { type: 'string', description: '本地 JSON 文件路径（与 payload 二选一）' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'df_worldpack_import_json',
    description: '先离线校验再导入 WorldPack JSON v1（始终分配新作品 ID，不覆盖源作品）。',
    inputSchema: {
      type: 'object',
      properties: {
        payload: { type: 'object', description: 'WorldPack JSON v1 对象（与 filePath 二选一）' },
        filePath: { type: 'string', description: '本地 JSON 文件路径（与 payload 二选一）' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'df_worldpack_patch',
    description: '增量更新世界包的 meta 和/或指定场景 initialState（清空可空字段请显式传 null 或 ""）。',
    inputSchema: {
      type: 'object',
      properties: {
        worldPackId: { type: 'string', description: '世界包 ID' },
        metaPatch: { type: 'object', description: 'PATCH /api/worldpacks/:id/meta 补丁对象' },
        scenarioId: { type: 'string', description: '目标场景 ID（配合 scenarioPatch 使用）' },
        scenarioPatch: { type: 'object', description: 'PATCH /api/worldpacks/:id/scenarios/:scenarioId 补丁对象' },
      },
      required: ['worldPackId'],
      additionalProperties: false,
    },
  },
  {
    name: 'df_worldpack_scenarios',
    description: '管理世界包开局场景：list / create / update / clone / delete / reorder。',
    inputSchema: {
      type: 'object',
      properties: {
        worldPackId: { type: 'string' },
        action: { type: 'string', enum: ['list', 'create', 'update', 'clone', 'delete', 'reorder'] },
        scenarioId: { type: 'string' },
        scenario: { type: 'object', description: 'create 场景对象（含 firstOpening）或 update 补丁' },
        cloneOptions: { type: 'object', description: 'clone 参数（title / copyOpenings / firstOpening）' },
        orderedIds: { type: 'array', items: { type: 'string' }, description: 'reorder 完整场景 ID 顺序' },
      },
      required: ['worldPackId', 'action'],
      additionalProperties: false,
    },
  },
  {
    name: 'df_worldpack_entities',
    description: '管理世界包设定词条：支持 list（筛选查询）、upsert（单条或数组批量）、delete。',
    inputSchema: {
      type: 'object',
      properties: {
        worldPackId: { type: 'string' },
        action: { type: 'string', enum: ['list', 'upsert', 'delete'] },
        category: { type: 'string', description: 'list 时按分类筛选' },
        region: { type: 'string', description: 'list 时按大区筛选' },
        q: { type: 'string', description: 'list 时关键词检索' },
        entity: { type: 'object', description: 'upsert 单条词条对象' },
        entities: { type: 'array', items: { type: 'object' }, description: 'upsert 批量词条数组' },
        entityId: { type: 'string', description: 'delete 必填词条 ID' },
      },
      required: ['worldPackId', 'action'],
      additionalProperties: false,
    },
  },
  {
    name: 'df_worldpack_relations',
    description: '管理世界包人物关系边：支持 list、upsert（单条或数组批量）、delete。',
    inputSchema: {
      type: 'object',
      properties: {
        worldPackId: { type: 'string' },
        action: { type: 'string', enum: ['list', 'upsert', 'delete'] },
        relation: { type: 'object' },
        relations: { type: 'array', items: { type: 'object' } },
        relationId: { type: 'string' },
      },
      required: ['worldPackId', 'action'],
      additionalProperties: false,
    },
  },
  {
    name: 'df_worldpack_openings',
    description: '管理世界包开场白：支持 list、upsert（单条或数组批量）、delete。',
    inputSchema: {
      type: 'object',
      properties: {
        worldPackId: { type: 'string' },
        action: { type: 'string', enum: ['list', 'upsert', 'delete'] },
        opening: { type: 'object' },
        openings: { type: 'array', items: { type: 'object' } },
        openingId: { type: 'string' },
        scenarioId: { type: 'string', description: 'list 时按所属场景筛选' },
      },
      required: ['worldPackId', 'action'],
      additionalProperties: false,
    },
  },
  {
    name: 'df_worldpack_lint',
    description: '对世界包运行 26 项静态契约体检（可传 draft 做无副作用差量预检并获取 blockingErrors）。',
    inputSchema: {
      type: 'object',
      properties: {
        worldPackId: { type: 'string' },
        draft: { type: 'object', description: '可选 { meta?, entity?, opening?, relation? }' },
      },
      required: ['worldPackId'],
      additionalProperties: false,
    },
  },
  {
    name: 'df_worldpack_simulate',
    description: '0 模型费规则试演台：模拟指定阶段、大区、天数或存档底板下的激活词条、模块、指令与活体目录。',
    inputSchema: {
      type: 'object',
      properties: {
        worldPackId: { type: 'string' },
        draftMeta: { type: 'object' },
        baseSaveId: { type: 'string' },
        scenarioId: { type: 'string' },
        openingId: { type: 'string' },
        overrides: {
          type: 'object',
          description: '可选状态覆写：{ phase?, elapsedDays?, currentRegion?, metrics?, modules?, worldEntities?, characters?, directiveStates? }',
        },
      },
      required: ['worldPackId'],
      additionalProperties: false,
    },
  },
  {
    name: 'df_preset_list',
    description: '列出通用预设与作品专属预设及默认通用预设 ID（纯只读）。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'df_preset_get_or_preview',
    description: '读取指定写作预设详情（mode="get"）或编译后各槽位预览（mode="preview"）。',
    inputSchema: {
      type: 'object',
      properties: {
        presetId: { type: 'string' },
        mode: { type: 'string', enum: ['get', 'preview'] },
      },
      required: ['presetId'],
      additionalProperties: false,
    },
  },
  {
    name: 'df_preset_mutate',
    description: '写作预设校验与变更：支持 validate（离线）、import、patch、upsert_module。',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['validate', 'import', 'patch', 'upsert_module'] },
        presetId: { type: 'string', description: 'patch / upsert_module 时必填' },
        payload: { type: 'object', description: 'JSON 对象载荷' },
        filePath: { type: 'string', description: 'validate / import 时可改传本地 JSON 路径' },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
  {
    name: 'df_plugin_manage',
    description: '查询或管理应用插件运行状态：list / rescan / enable / disable / reload。',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'rescan', 'enable', 'disable', 'reload'] },
        pluginId: { type: 'string', description: 'enable / disable / reload 时必填' },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
  {
    name: 'df_plugin_dev',
    description: '离线应用插件开发工具：check（静态检查）或 scaffold（生成最小合规插件脚手架）。',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['check', 'scaffold'] },
        target: { type: 'string', description: 'check 时传插件 ID 或目录路径（默认 plugins）' },
        pluginId: { type: 'string', description: 'scaffold 时必填，严格小写' },
        name: { type: 'string' },
        description: { type: 'string' },
        author: { type: 'string' },
        mode: { type: 'string', enum: ['fullstack', 'server-only', 'client-only'] },
        pluginsRoot: { type: 'string', description: '可选自定义插件根目录（默认仓库 plugins/）' },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
];

function reqString(args: Record<string, unknown>, key: string): string {
  const val = args[key];
  if (typeof val !== 'string' || !val.trim()) {
    throw new Error(`参数「${key}」必须为非空字符串`);
  }
  return val.trim();
}

function optString(args: Record<string, unknown>, key: string): string | undefined {
  const val = args[key];
  return typeof val === 'string' && val.trim() ? val.trim() : undefined;
}

function optObject(args: Record<string, unknown>, key: string): Record<string, unknown> | undefined {
  const val = args[key];
  if (val === undefined) return undefined;
  if (!isPlainObject(val)) throw new Error(`参数「${key}」必须为 JSON 对象`);
  return val;
}

function resolvePayloadOrFile(args: Record<string, unknown>): unknown {
  if (args.payload !== undefined) return args.payload;
  const filePath = optString(args, 'filePath');
  if (filePath) return readJsonFile(filePath);
  throw new Error('必须提供 payload 或 filePath');
}

async function dispatchToolCall(
  name: string,
  rawArgs: unknown,
  client: DreamForgeStudioClient,
): Promise<{ content: Array<{ type: 'text'; text: string }>; isError?: boolean }> {
  const args = rawArgs === undefined ? {} : isPlainObject(rawArgs) ? rawArgs : null;
  if (!args) {
    return {
      isError: true,
      content: [{ type: 'text', text: JSON.stringify({ error: 'arguments 必须为 JSON 对象' }) }],
    };
  }

  let result: unknown;
  switch (name) {
    case 'df_health':
      result = await client.health();
      break;

    case 'df_worldpack_list': {
      const worldPacks = await client.listWorldPacks();
      if (args.includeTemplates) {
        const templates = await client.listTemplates();
        result = { ...worldPacks, templates: templates.templates };
      } else {
        result = worldPacks;
      }
      break;
    }

    case 'df_worldpack_get':
      result = await client.getWorldPackSummary(reqString(args, 'worldPackId'), {
        includeFullEntities: Boolean(args.includeFullEntities),
      });
      break;

    case 'df_worldpack_validate_json': {
      const filePath = optString(args, 'filePath');
      result = args.payload !== undefined
        ? validateWorldPackJson(args.payload)
        : filePath
          ? validateWorldPackJsonFile(filePath)
          : (() => {
              throw new Error('必须提供 payload 或 filePath');
            })();
      break;
    }

    case 'df_worldpack_import_json':
      result = await client.importWorldPackJson(resolvePayloadOrFile(args));
      break;

    case 'df_worldpack_patch': {
      const wpId = reqString(args, 'worldPackId');
      const metaPatch = optObject(args, 'metaPatch');
      const scenarioId = optString(args, 'scenarioId');
      const scenarioPatch = optObject(args, 'scenarioPatch');
      if (!metaPatch && !scenarioPatch) {
        throw new Error('metaPatch 与 scenarioPatch 至少需提供一项');
      }
      const out: Record<string, unknown> = {};
      if (metaPatch) out.meta = await client.patchWorldPackMeta(wpId, metaPatch);
      if (scenarioPatch) {
        if (!scenarioId) throw new Error('scenarioPatch 必须同时提供 scenarioId');
        out.scenario = await client.updateScenario(wpId, scenarioId, scenarioPatch);
      }
      result = out;
      break;
    }

    case 'df_worldpack_scenarios': {
      const wpId = reqString(args, 'worldPackId');
      const action = reqString(args, 'action');
      if (action === 'list') {
        result = await client.listScenarios(wpId);
      } else if (action === 'create') {
        const scenario = optObject(args, 'scenario');
        if (!scenario) throw new Error('create 需提供 scenario（含 title / initialState / firstOpening）');
        result = await client.createScenario(wpId, scenario);
      } else if (action === 'update') {
        const scenarioId = reqString(args, 'scenarioId');
        const scenario = optObject(args, 'scenario');
        if (!scenario) throw new Error('update 需提供 scenario 补丁');
        result = await client.updateScenario(wpId, scenarioId, scenario);
      } else if (action === 'clone') {
        const scenarioId = reqString(args, 'scenarioId');
        const cloneOptions = optObject(args, 'cloneOptions') ?? {};
        result = await client.cloneScenario(wpId, scenarioId, cloneOptions);
      } else if (action === 'delete') {
        result = await client.deleteScenario(wpId, reqString(args, 'scenarioId'));
      } else if (action === 'reorder') {
        if (!Array.isArray(args.orderedIds)) throw new Error('reorder 需提供 orderedIds 数组');
        result = await client.reorderScenarios(wpId, args.orderedIds.map((x) => String(x)));
      } else {
        throw new Error(`非法 action：${action}`);
      }
      break;
    }

    case 'df_worldpack_entities': {
      const wpId = reqString(args, 'worldPackId');
      const action = reqString(args, 'action');
      if (action === 'list') {
        result = await client.listEntities(wpId, {
          category: optString(args, 'category'),
          region: optString(args, 'region'),
          q: optString(args, 'q'),
        });
      } else if (action === 'upsert') {
        if (Array.isArray(args.entities)) {
          const list = args.entities.filter(isPlainObject);
          result = await client.upsertEntities(wpId, list);
        } else {
          const entity = optObject(args, 'entity');
          if (!entity) throw new Error('upsert 需提供 entity 或 entities');
          result = await client.upsertEntities(wpId, entity);
        }
      } else if (action === 'delete') {
        result = await client.deleteEntity(wpId, reqString(args, 'entityId'));
      } else {
        throw new Error(`非法 action：${action}`);
      }
      break;
    }

    case 'df_worldpack_relations': {
      const wpId = reqString(args, 'worldPackId');
      const action = reqString(args, 'action');
      if (action === 'list') {
        result = await client.listRelations(wpId);
      } else if (action === 'upsert') {
        if (Array.isArray(args.relations)) {
          result = await client.upsertRelations(wpId, args.relations.filter(isPlainObject));
        } else {
          const relation = optObject(args, 'relation');
          if (!relation) throw new Error('upsert 需提供 relation 或 relations');
          result = await client.upsertRelations(wpId, relation);
        }
      } else if (action === 'delete') {
        result = await client.deleteRelation(wpId, reqString(args, 'relationId'));
      } else {
        throw new Error(`非法 action：${action}`);
      }
      break;
    }

    case 'df_worldpack_openings': {
      const wpId = reqString(args, 'worldPackId');
      const action = reqString(args, 'action');
      if (action === 'list') {
        const listed = await client.listOpenings(wpId);
        const scenarioFilter = optString(args, 'scenarioId');
        result = scenarioFilter
          ? { openings: listed.openings.filter((o) => isPlainObject(o) && o.scenarioId === scenarioFilter) }
          : listed;
      } else if (action === 'upsert') {
        if (Array.isArray(args.openings)) {
          result = await client.upsertOpenings(wpId, args.openings.filter(isPlainObject));
        } else {
          const opening = optObject(args, 'opening');
          if (!opening) throw new Error('upsert 需提供 opening 或 openings');
          result = await client.upsertOpenings(wpId, opening);
        }
      } else if (action === 'delete') {
        result = await client.deleteOpening(wpId, reqString(args, 'openingId'));
      } else {
        throw new Error(`非法 action：${action}`);
      }
      break;
    }

    case 'df_worldpack_lint':
      result = await client.lintWorldPack(reqString(args, 'worldPackId'), optObject(args, 'draft'));
      break;

    case 'df_worldpack_simulate': {
      const wpId = reqString(args, 'worldPackId');
      const body: Record<string, unknown> = {};
      const draftMeta = optObject(args, 'draftMeta');
      const baseSaveId = optString(args, 'baseSaveId');
      const scenarioId = optString(args, 'scenarioId');
      const openingId = optString(args, 'openingId');
      const overrides = optObject(args, 'overrides');
      if (draftMeta) body.draftMeta = draftMeta;
      if (baseSaveId) body.baseSaveId = baseSaveId;
      if (scenarioId) body.scenarioId = scenarioId;
      if (openingId) body.openingId = openingId;
      if (overrides) body.overrides = overrides;
      result = await client.simulateWorldPack(wpId, body);
      break;
    }

    case 'df_preset_list':
      result = await client.listPresets();
      break;

    case 'df_preset_get_or_preview': {
      const presetId = reqString(args, 'presetId');
      const mode = optString(args, 'mode') ?? 'get';
      result = mode === 'preview' ? await client.previewPreset(presetId) : await client.getPreset(presetId);
      break;
    }

    case 'df_preset_mutate': {
      const action = reqString(args, 'action');
      if (action === 'validate') {
        const filePath = optString(args, 'filePath');
        result = args.payload !== undefined
          ? validatePresetJson(args.payload)
          : filePath
            ? validatePresetJsonFile(filePath)
            : (() => {
                throw new Error('validate 需提供 payload 或 filePath');
              })();
      } else if (action === 'import') {
        result = await client.importPreset(resolvePayloadOrFile(args));
      } else if (action === 'patch') {
        const payload = optObject(args, 'payload');
        if (!payload) throw new Error('patch 需提供 payload 对象');
        result = await client.patchPreset(reqString(args, 'presetId'), payload);
      } else if (action === 'upsert_module') {
        const payload = optObject(args, 'payload');
        if (!payload) throw new Error('upsert_module 需提供 payload 模块对象');
        result = await client.upsertPresetModule(reqString(args, 'presetId'), payload);
      } else {
        throw new Error(`非法 action：${action}`);
      }
      break;
    }

    case 'df_plugin_manage': {
      const action = reqString(args, 'action');
      if (action === 'list') result = await client.listPlugins();
      else if (action === 'rescan') result = await client.rescanPlugins();
      else if (action === 'enable') result = await client.setPluginEnabled(reqString(args, 'pluginId'), true);
      else if (action === 'disable') result = await client.setPluginEnabled(reqString(args, 'pluginId'), false);
      else if (action === 'reload') result = await client.reloadPlugin(reqString(args, 'pluginId'));
      else throw new Error(`非法 action：${action}`);
      break;
    }

    case 'df_plugin_dev': {
      const action = reqString(args, 'action');
      const pluginsRoot = optString(args, 'pluginsRoot');
      if (action === 'check') {
        const results = checkPlugin(optString(args, 'target') ?? 'plugins', pluginsRoot);
        result = { ok: results.every((item) => item.ok), results };
      } else if (action === 'scaffold') {
        const modeRaw = optString(args, 'mode') ?? 'fullstack';
        if (modeRaw !== 'fullstack' && modeRaw !== 'server-only' && modeRaw !== 'client-only') {
          throw new Error(`非法 mode：${modeRaw}`);
        }
        result = scaffoldPlugin({
          pluginId: reqString(args, 'pluginId'),
          name: optString(args, 'name'),
          description: optString(args, 'description'),
          author: optString(args, 'author'),
          mode: modeRaw as PluginScaffoldMode,
          pluginsRoot,
        });
      } else {
        throw new Error(`非法 action：${action}`);
      }
      break;
    }

    default:
      return {
        isError: true,
        content: [{ type: 'text', text: JSON.stringify({ error: `未知工具：${name}` }) }],
      };
  }

  return {
    content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
  };
}

export async function handleJsonRpcMessage(
  msg: JsonRpcRequest,
  client: DreamForgeStudioClient,
): Promise<JsonRpcResponse | null> {
  const hasId = msg.id !== undefined;
  const id = hasId ? (msg.id ?? null) : null;
  const method = typeof msg.method === 'string' ? msg.method : '';

  // 通知消息（无 id）不回包
  if (!hasId) {
    return null;
  }

  if (method === 'initialize') {
    const params = isPlainObject(msg.params) ? msg.params : {};
    const requested = typeof params.protocolVersion === 'string' ? params.protocolVersion : '';
    const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.has(requested)
      ? requested
      : DEFAULT_PROTOCOL_VERSION;
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion,
        capabilities: { tools: {} },
        serverInfo: {
          name: 'dreamforge-studio-mcp',
          version: RELEASE_VERSION,
        },
      },
    };
  }

  if (method === 'ping') {
    return { jsonrpc: '2.0', id, result: {} };
  }

  if (method === 'tools/list') {
    return { jsonrpc: '2.0', id, result: { tools: MCP_TOOLS } };
  }

  if (method === 'tools/call') {
    const params = isPlainObject(msg.params) ? msg.params : null;
    if (!params || typeof params.name !== 'string' || !params.name.trim()) {
      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32602, message: 'Invalid params: missing tool name' },
      };
    }
    try {
      const outcome = await dispatchToolCall(params.name.trim(), params.arguments, client);
      return { jsonrpc: '2.0', id, result: outcome };
    } catch (err) {
      const detail =
        err instanceof StudioApiError
          ? { error: err.message, status: err.status, code: err.code, issues: err.issues }
          : { error: err instanceof Error ? err.message : String(err) };
      return {
        jsonrpc: '2.0',
        id,
        result: {
          isError: true,
          content: [{ type: 'text', text: JSON.stringify(detail, null, 2) }],
        },
      };
    }
  }

  return {
    jsonrpc: '2.0',
    id,
    error: { code: -32601, message: `Method not found: ${method}` },
  };
}

function startStdioServer(): void {
  const client = new DreamForgeStudioClient();
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });

  const writeResponse = (resp: JsonRpcResponse) => {
    process.stdout.write(`${JSON.stringify(resp)}\n`);
  };

  let chain: Promise<void> = Promise.resolve();
  rl.on('line', (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    chain = chain
      .then(async () => {
        let parsed: unknown;
        try {
          parsed = JSON.parse(trimmed);
        } catch (err) {
          writeResponse({
            jsonrpc: '2.0',
            id: null,
            error: {
              code: -32700,
              message: `Parse error: ${err instanceof Error ? err.message : String(err)}`,
            },
          });
          return;
        }
        if (!isPlainObject(parsed)) {
          writeResponse({
            jsonrpc: '2.0',
            id: null,
            error: { code: -32600, message: 'Invalid Request' },
          });
          return;
        }
        const resp = await handleJsonRpcMessage(parsed as JsonRpcRequest, client);
        if (resp) writeResponse(resp);
      })
      .catch((err) => {
        process.stderr.write(`[DF MCP] Unexpected error: ${err instanceof Error ? err.message : String(err)}\n`);
      });
  });

  rl.on('close', () => {
    void chain.finally(() => process.exit(0));
  });
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isEntrypoint) {
  startStdioServer();
}
