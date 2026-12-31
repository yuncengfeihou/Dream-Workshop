/**
 * DreamForge 创作工坊本地 CLI（pnpm run df -- <command> ...）。
 * 100% 复用 studio-bridge.ts，走本地 HTTP API 或离线纯函数校验，不直连 SQLite。
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  DreamForgeStudioClient,
  StudioApiError,
  checkPlugin,
  isPlainObject,
  readJsonFile,
  scaffoldPlugin,
  validatePresetJsonFile,
  validateWorldPackJsonFile,
  type PluginScaffoldMode,
} from './studio-bridge.js';

interface ParsedArgs {
  url?: string;
  token?: string;
  json: boolean;
  help: boolean;
  flags: Record<string, string | boolean>;
  positionals: string[];
}

function parseArgs(rawArgv: string[]): ParsedArgs {
  const args = rawArgv.filter((item, idx) => !(idx === 0 && item === '--'));
  const flags: Record<string, string | boolean> = {};
  const positionals: string[] = [];
  let url: string | undefined;
  let token: string | undefined;
  let json = false;
  let help = false;

  const VALUE_FLAGS = new Set([
    'url',
    'token',
    'out',
    'draft',
    'input',
    'phase',
    'region',
    'days',
    'scenario',
    'opening',
    'category',
    'q',
    'name',
    'description',
    'author',
    'mode',
    'plugins-root',
  ]);

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--') continue;
    if (arg === '-h' || arg === '--help') {
      help = true;
      continue;
    }
    if (arg === '--json') {
      json = true;
      continue;
    }
    if (arg.startsWith('--')) {
      const eqIdx = arg.indexOf('=');
      if (eqIdx > 2) {
        const key = arg.slice(2, eqIdx);
        const val = arg.slice(eqIdx + 1);
        if (key === 'url') url = val;
        else if (key === 'token') token = val;
        else flags[key] = val;
        continue;
      }
      const key = arg.slice(2);
      if (VALUE_FLAGS.has(key) && i + 1 < args.length) {
        const val = args[i + 1];
        i += 1;
        if (key === 'url') url = val;
        else if (key === 'token') token = val;
        else flags[key] = val;
        continue;
      }
      flags[key] = true;
      continue;
    }
    positionals.push(arg);
  }

  return { url, token, json, help, flags, positionals };
}

function getStringFlag(flags: Record<string, string | boolean>, key: string): string | undefined {
  const val = flags[key];
  return typeof val === 'string' ? val : undefined;
}

function requireArg(value: string | undefined, label: string): string {
  if (!value || !value.trim()) {
    throw new Error(`缺少必填参数：${label}`);
  }
  return value.trim();
}

function requireObjectJson(filePath: string, label: string): Record<string, unknown> {
  const data = readJsonFile(filePath);
  if (!isPlainObject(data)) {
    throw new Error(`${label}必须是 JSON 对象（${path.resolve(filePath)}）`);
  }
  return data;
}

function writeOut(data: unknown, asJson: boolean, humanSummary?: () => string): void {
  if (asJson || !humanSummary) {
    process.stdout.write(`${JSON.stringify(data, null, 2)}\n`);
    return;
  }
  process.stdout.write(`${humanSummary()}\n`);
}

function saveOptionalOut(data: unknown, outPath?: string): void {
  if (!outPath) return;
  const abs = path.resolve(outPath);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
}

function printHelp(): void {
  process.stdout.write(
    [
      '浮生绘 · DreamForge 创作工坊 CLI（pnpm run df -- <命令>）',
      '',
      '全局选项：',
      '  --url <url>        指定服务地址（默认 DF_API_URL 或 http://127.0.0.1:3789）',
      '  --token <token>    指定访问口令（默认 DF_ACCESS_TOKEN）',
      '  --json             严格输出结构化 JSON（便于脚本/Agent 解析）',
      '  -h, --help         显示帮助',
      '',
      '命令：',
      '  health',
      '  wp list | templates | show <id> [--full] | export <id> [--out <file>]',
      '  wp validate <file> | import <file> | lint <id> [--draft <file>]',
      '  wp simulate <id> [--input <file>] [--scenario <id>] [--opening <id>] [--phase <n>] [--region <r>] [--days <n>]',
      '  wp patch-meta <id> <file>',
      '  wp scenarios <id> | upsert-scenario <id> [scenarioId] <file> | clone-scenario <id> <scenarioId> <file> | delete-scenario <id> <scenarioId>',
      '  wp entities <id> [--category <c>] [--region <r>] [--q <q>]',
      '  wp upsert-entity <id> <file> | delete-entity <id> <entityId>',
      '  wp relations <id> | upsert-relation <id> <file> | delete-relation <id> <relId>',
      '  wp openings <id> | upsert-opening <id> <file> | delete-opening <id> <opId>',
      '  preset list | show <id> | validate <file> | import <file> | export <id> [--out <file>]',
      '  preset patch <id> <file> | upsert-module <id> <file> | preview <id>',
      '  plugin list | check [target] | rescan | enable <id> | disable <id> | reload <id>',
      '  plugin scaffold <pluginId> [--name <n>] [--description <d>] [--author <a>] [--mode fullstack|server-only|client-only]',
      '',
    ].join('\n'),
  );
}

async function runCli(argv: string[]): Promise<number> {
  const parsed = parseArgs(argv);
  if (parsed.help || parsed.positionals.length === 0) {
    printHelp();
    return 0;
  }

  const [group, sub, arg1, arg2, arg3] = parsed.positionals;
  const client = new DreamForgeStudioClient({
    baseUrl: parsed.url,
    accessToken: parsed.token,
  });

  if (group === 'health') {
    const res = await client.health();
    writeOut(res, parsed.json, () => `服务正常：${String(res.engine ?? res.status ?? 'ok')} (${client.baseUrl})`);
    return 0;
  }

  if (group === 'wp') {
    switch (sub) {
      case 'list': {
        const res = await client.listWorldPacks();
        writeOut(res, parsed.json, () => {
          const list = res.worldpacks ?? [];
          if (list.length === 0) return '暂无作品世界包。';
          return list
            .map((w) => `- [${String(w.id)}] ${String(w.title)}（词条 ${String(w.entityCount ?? '?')} / 场景 ${String(w.scenarioCount ?? '?')} / 开场 ${Array.isArray(w.openings) ? w.openings.length : '?'}）`)
            .join('\n');
        });
        return 0;
      }
      case 'templates': {
        const res = await client.listTemplates();
        writeOut(res, parsed.json, () =>
          (res.templates ?? []).map((t) => `- [${String(t.id)}] ${String(t.name)}：${String(t.description ?? '')}`).join('\n'),
        );
        return 0;
      }
      case 'show': {
        const id = requireArg(arg1, 'worldPackId');
        const full = Boolean(parsed.flags.full);
        const res = await client.getWorldPackSummary(id, { includeFullEntities: full });
        writeOut(res, parsed.json);
        return 0;
      }
      case 'export': {
        const id = requireArg(arg1, 'worldPackId');
        const res = await client.exportWorldPackJson(id);
        const outFile = getStringFlag(parsed.flags, 'out');
        if (outFile) {
          saveOptionalOut(res, outFile);
          writeOut({ ok: true, id, out: path.resolve(outFile) }, parsed.json, () => `已导出世界包 [${id}] 至 ${path.resolve(outFile)}`);
        } else {
          writeOut(res, true);
        }
        return 0;
      }
      case 'validate': {
        const file = requireArg(arg1, 'worldpack.json 路径');
        const res = validateWorldPackJsonFile(file);
        writeOut(res, parsed.json, () => {
          if (res.valid) {
            return `校验通过（0 error, ${res.lint?.warnings.length ?? 0} warn, ${res.lint?.infos.length ?? 0} info）`;
          }
          const lines = ['校验未通过：'];
          for (const issue of res.schemaIssues ?? []) {
            lines.push(`  [SCHEMA] ${issue.path || '(root)'}: ${issue.message}`);
          }
          for (const issue of res.lint?.errors ?? []) {
            lines.push(`  [ERROR] ${issue.code} (${issue.targetId}): ${issue.message}`);
          }
          return lines.join('\n');
        });
        return res.valid ? 0 : 1;
      }
      case 'import': {
        const file = requireArg(arg1, 'worldpack.json 路径');
        const payload = readJsonFile(file);
        const res = await client.importWorldPackJson(payload);
        writeOut(res, parsed.json, () => {
          const wp = isPlainObject(res.worldPack) ? res.worldPack : res;
          return `导入成功：id=${String(wp.id ?? '')} title=${String(wp.title ?? '')}`;
        });
        return 0;
      }
      case 'lint': {
        const id = requireArg(arg1, 'worldPackId');
        const draftFile = getStringFlag(parsed.flags, 'draft');
        const draft = draftFile ? requireObjectJson(draftFile, 'draft 文件') : undefined;
        const res = await client.lintWorldPack(id, draft);
        const report = isPlainObject(res.report) ? res.report : null;
        const ok = Boolean(report?.ok);
        writeOut(res, parsed.json, () => {
          const errors = Array.isArray(report?.errors) ? report.errors : [];
          const warnings = Array.isArray(report?.warnings) ? report.warnings : [];
          const infos = Array.isArray(report?.infos) ? report.infos : [];
          return `${ok ? 'PASS' : 'FAIL'} [${id}] errors=${errors.length}, warnings=${warnings.length}, infos=${infos.length}`;
        });
        return ok ? 0 : 1;
      }
      case 'simulate': {
        const id = requireArg(arg1, 'worldPackId');
        const inputFile = getStringFlag(parsed.flags, 'input');
        const baseReq = inputFile ? requireObjectJson(inputFile, 'simulate 输入文件') : {};
        const overrides: Record<string, unknown> = isPlainObject(baseReq.overrides)
          ? { ...baseReq.overrides }
          : {};
        const phaseStr = getStringFlag(parsed.flags, 'phase');
        const regionStr = getStringFlag(parsed.flags, 'region');
        const daysStr = getStringFlag(parsed.flags, 'days');
        if (phaseStr !== undefined) overrides.phase = Number(phaseStr);
        if (regionStr !== undefined) overrides.currentRegion = regionStr;
        if (daysStr !== undefined) overrides.elapsedDays = Number(daysStr);
        const req: Record<string, unknown> = { ...baseReq };
        if (Object.keys(overrides).length > 0) req.overrides = overrides;
        const scenarioId = getStringFlag(parsed.flags, 'scenario');
        const openingId = getStringFlag(parsed.flags, 'opening');
        if (scenarioId !== undefined) req.scenarioId = scenarioId;
        if (openingId !== undefined) req.openingId = openingId;
        const res = await client.simulateWorldPack(id, req);
        writeOut(res, parsed.json);
        return 0;
      }
      case 'patch-meta': {
        const id = requireArg(arg1, 'worldPackId');
        const file = requireArg(arg2, 'meta patch JSON 路径');
        const res = await client.patchWorldPackMeta(id, requireObjectJson(file, 'meta patch'));
        writeOut(res, parsed.json, () => `已更新世界包 [${id}] meta。`);
        return 0;
      }
      case 'scenarios': {
        const id = requireArg(arg1, 'worldPackId');
        const res = await client.listScenarios(id);
        writeOut(res, parsed.json, () =>
          res.scenarios.map((s) => `- [${String(s.id)}] ${String(s.title)}`).join('\n') || '暂无开局场景。',
        );
        return 0;
      }
      case 'upsert-scenario': {
        const id = requireArg(arg1, 'worldPackId');
        if (arg3 !== undefined) {
          const scenarioId = requireArg(arg2, 'scenarioId');
          const file = requireArg(arg3, '场景更新 JSON 路径');
          const res = await client.updateScenario(id, scenarioId, requireObjectJson(file, '场景更新'));
          writeOut(res, parsed.json, () => `已更新场景 [${scenarioId}]。`);
        } else {
          const file = requireArg(arg2, '场景创建 JSON 路径');
          const res = await client.createScenario(id, requireObjectJson(file, '场景创建'));
          writeOut(res, parsed.json, () => `已创建场景 [${String((res.scenario as Record<string, unknown> | undefined)?.id ?? '')}]。`);
        }
        return 0;
      }
      case 'clone-scenario': {
        const id = requireArg(arg1, 'worldPackId');
        const scenarioId = requireArg(arg2, 'scenarioId');
        const file = requireArg(arg3, '场景复制 JSON 路径');
        const res = await client.cloneScenario(id, scenarioId, requireObjectJson(file, '场景复制'));
        writeOut(res, parsed.json, () => `已复制场景 [${scenarioId}]。`);
        return 0;
      }
      case 'delete-scenario': {
        const id = requireArg(arg1, 'worldPackId');
        const scenarioId = requireArg(arg2, 'scenarioId');
        const res = await client.deleteScenario(id, scenarioId);
        writeOut(res, parsed.json, () => `已删除场景 ${scenarioId}。`);
        return 0;
      }
      case 'entities': {
        const id = requireArg(arg1, 'worldPackId');
        const res = await client.listEntities(id, {
          category: getStringFlag(parsed.flags, 'category'),
          region: getStringFlag(parsed.flags, 'region'),
          q: getStringFlag(parsed.flags, 'q'),
        });
        writeOut(res, parsed.json, () =>
          `共 ${res.entities.length}/${res.total} 条词条：\n` +
          res.entities.map((e) => `- [${String(e.id)}] ${String(e.comment)} (${String(e.category)} / ${String(e.activationPolicy ?? 'semantic')})`).join('\n'),
        );
        return 0;
      }
      case 'upsert-entity': {
        const id = requireArg(arg1, 'worldPackId');
        const file = requireArg(arg2, '词条 JSON 路径（对象或数组）');
        const raw = readJsonFile(file);
        if (!Array.isArray(raw) && !isPlainObject(raw)) {
          throw new Error('词条文件必须是 JSON 对象或对象数组');
        }
        const res = await client.upsertEntities(
          id,
          raw as Record<string, unknown> | Array<Record<string, unknown>>,
        );
        writeOut(res, parsed.json, () =>
          `已写入 ${res.count} 条词条：` + res.results.map((r) => `${r.action}:${String(r.entity.id)}`).join(', '),
        );
        return 0;
      }
      case 'delete-entity': {
        const id = requireArg(arg1, 'worldPackId');
        const entityId = requireArg(arg2, 'entityId');
        const res = await client.deleteEntity(id, entityId);
        writeOut(res, parsed.json, () => `已删除词条 ${entityId}。`);
        return 0;
      }
      case 'relations': {
        const id = requireArg(arg1, 'worldPackId');
        const res = await client.listRelations(id);
        writeOut(res, parsed.json, () =>
          res.relations.map((r) => `- [${String(r.id)}] ${String(r.fromName)} ↔ ${String(r.toName)} (${String(r.relationType)})`).join('\n') || '暂无关系边。',
        );
        return 0;
      }
      case 'upsert-relation': {
        const id = requireArg(arg1, 'worldPackId');
        const file = requireArg(arg2, '关系 JSON 路径（对象或数组）');
        const raw = readJsonFile(file);
        if (!Array.isArray(raw) && !isPlainObject(raw)) {
          throw new Error('关系文件必须是 JSON 对象或对象数组');
        }
        const res = await client.upsertRelations(
          id,
          raw as Record<string, unknown> | Array<Record<string, unknown>>,
        );
        writeOut(res, parsed.json, () => `已写入 ${res.count} 条关系。`);
        return 0;
      }
      case 'delete-relation': {
        const id = requireArg(arg1, 'worldPackId');
        const relId = requireArg(arg2, 'relationId');
        const res = await client.deleteRelation(id, relId);
        writeOut(res, parsed.json, () => `已删除关系 ${relId}。`);
        return 0;
      }
      case 'openings': {
        const id = requireArg(arg1, 'worldPackId');
        const res = await client.listOpenings(id);
        writeOut(res, parsed.json, () =>
          res.openings.map((o) => `- [${String(o.id)}] ${String(o.title)}`).join('\n') || '暂无开场白。',
        );
        return 0;
      }
      case 'upsert-opening': {
        const id = requireArg(arg1, 'worldPackId');
        const file = requireArg(arg2, '开场白 JSON 路径（对象或数组）');
        const raw = readJsonFile(file);
        if (!Array.isArray(raw) && !isPlainObject(raw)) {
          throw new Error('开场白文件必须是 JSON 对象或对象数组');
        }
        const res = await client.upsertOpenings(
          id,
          raw as Record<string, unknown> | Array<Record<string, unknown>>,
        );
        writeOut(res, parsed.json, () => `已写入 ${res.count} 条开场白。`);
        return 0;
      }
      case 'delete-opening': {
        const id = requireArg(arg1, 'worldPackId');
        const opId = requireArg(arg2, 'openingId');
        const res = await client.deleteOpening(id, opId);
        writeOut(res, parsed.json, () => `已删除开场白 ${opId}。`);
        return 0;
      }
      default:
        throw new Error(`未知 wp 子命令：${String(sub ?? '')}（使用 --help 查看用法）`);
    }
  }

  if (group === 'preset') {
    switch (sub) {
      case 'list': {
        const res = await client.listPresets();
        writeOut(res, parsed.json, () => {
          const list = Array.isArray(res.presets) ? res.presets : [];
          return list
            .map((p) => {
              const rec = isPlainObject(p) ? p : {};
              const owner = rec.ownerWorldPackId ? `专属:${String(rec.ownerWorldPackId)}` : '通用';
              return `- [${String(rec.id)}] ${String(rec.name)} (${owner})`;
            })
            .join('\n') || '暂无预设。';
        });
        return 0;
      }
      case 'show': {
        const id = requireArg(arg1, 'presetId');
        const res = await client.getPreset(id);
        writeOut(res, parsed.json);
        return 0;
      }
      case 'validate': {
        const file = requireArg(arg1, 'preset.json 路径');
        const res = validatePresetJsonFile(file);
        writeOut(res, parsed.json, () => {
          if (res.valid) {
            return `校验通过：${res.summary?.name}（${res.summary?.moduleCount} 条模块）`;
          }
          return (
            '校验未通过：\n' +
            (res.issues ?? []).map((issue) => `  - ${issue.path || '(root)'}: ${issue.message}`).join('\n')
          );
        });
        return res.valid ? 0 : 1;
      }
      case 'import': {
        const file = requireArg(arg1, 'preset.json 路径');
        const res = await client.importPreset(readJsonFile(file));
        writeOut(res, parsed.json, () => {
          const p = isPlainObject(res.preset) ? res.preset : res;
          return `已导入预设：id=${String(p.id ?? '')} name=${String(p.name ?? '')}`;
        });
        return 0;
      }
      case 'export': {
        const id = requireArg(arg1, 'presetId');
        const res = await client.exportPreset(id);
        const outFile = getStringFlag(parsed.flags, 'out');
        if (outFile) {
          saveOptionalOut(res, outFile);
          writeOut({ ok: true, id, out: path.resolve(outFile) }, parsed.json, () => `已导出预设 [${id}] 至 ${path.resolve(outFile)}`);
        } else {
          writeOut(res, true);
        }
        return 0;
      }
      case 'patch': {
        const id = requireArg(arg1, 'presetId');
        const file = requireArg(arg2, 'preset patch JSON 路径');
        const res = await client.patchPreset(id, requireObjectJson(file, 'preset patch'));
        writeOut(res, parsed.json, () => `已更新预设 [${id}]。`);
        return 0;
      }
      case 'upsert-module': {
        const id = requireArg(arg1, 'presetId');
        const file = requireArg(arg2, 'module JSON 路径');
        const res = await client.upsertPresetModule(id, requireObjectJson(file, 'module'));
        writeOut(res, parsed.json, () => `预设模块操作成功：${res.action}`);
        return 0;
      }
      case 'preview': {
        const id = requireArg(arg1, 'presetId');
        const res = await client.previewPreset(id);
        writeOut(res, parsed.json);
        return 0;
      }
      default:
        throw new Error(`未知 preset 子命令：${String(sub ?? '')}（使用 --help 查看用法）`);
    }
  }

  if (group === 'plugin') {
    switch (sub) {
      case 'list': {
        const res = await client.listPlugins();
        writeOut(res, parsed.json, () => {
          const list = Array.isArray(res.plugins) ? res.plugins : [];
          return list
            .map((p) => {
              const rec = isPlainObject(p) ? p : {};
              return `- [${String(rec.id)}] ${String(rec.name)} (${rec.enabled ? '启用' : '停用'})`;
            })
            .join('\n') || '暂无应用插件。';
        });
        return 0;
      }
      case 'check': {
        const pluginsRoot = getStringFlag(parsed.flags, 'plugins-root');
        const results = checkPlugin(arg1 || 'plugins', pluginsRoot);
        const ok = results.every((item) => item.ok);
        writeOut({ ok, results }, parsed.json, () =>
          results
            .map((item) => {
              if (item.ok) return `PASS [${item.id ?? path.basename(item.dir)}] ${item.dir}`;
              return `FAIL [${item.id ?? path.basename(item.dir)}] ${item.errors.join('；')}`;
            })
            .join('\n'),
        );
        return ok ? 0 : 1;
      }
      case 'scaffold': {
        const pluginId = requireArg(arg1, 'pluginId');
        const modeRaw = getStringFlag(parsed.flags, 'mode') || 'fullstack';
        if (modeRaw !== 'fullstack' && modeRaw !== 'server-only' && modeRaw !== 'client-only') {
          throw new Error(`非法 --mode：${modeRaw}（仅支持 fullstack / server-only / client-only）`);
        }
        const res = scaffoldPlugin({
          pluginId,
          name: getStringFlag(parsed.flags, 'name'),
          description: getStringFlag(parsed.flags, 'description'),
          author: getStringFlag(parsed.flags, 'author'),
          mode: modeRaw as PluginScaffoldMode,
          pluginsRoot: getStringFlag(parsed.flags, 'plugins-root'),
        });
        writeOut(res, parsed.json, () =>
          `已创建插件脚手架 [${res.pluginId}]：${res.dir}\n静态检查：${res.ok ? 'PASS' : `FAIL (${res.check.errors.join('；')})`}`,
        );
        return res.ok ? 0 : 1;
      }
      case 'rescan': {
        const res = await client.rescanPlugins();
        writeOut(res, parsed.json, () => '已完成插件目录重新扫描。');
        return 0;
      }
      case 'enable': {
        const pluginId = requireArg(arg1, 'pluginId');
        const res = await client.setPluginEnabled(pluginId, true);
        writeOut(res, parsed.json, () => `已启用插件 [${pluginId}]。`);
        return 0;
      }
      case 'disable': {
        const pluginId = requireArg(arg1, 'pluginId');
        const res = await client.setPluginEnabled(pluginId, false);
        writeOut(res, parsed.json, () => `已禁用插件 [${pluginId}]。`);
        return 0;
      }
      case 'reload': {
        const pluginId = requireArg(arg1, 'pluginId');
        const res = await client.reloadPlugin(pluginId);
        writeOut(res, parsed.json, () => `已重载插件 [${pluginId}]。`);
        return 0;
      }
      default:
        throw new Error(`未知 plugin 子命令：${String(sub ?? '')}（使用 --help 查看用法）`);
    }
  }

  throw new Error(`未知命令组：${String(group)}（使用 --help 查看用法）`);
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isEntrypoint) {
  runCli(process.argv.slice(2))
    .then((code) => {
      if (code !== 0) process.exitCode = code;
    })
    .catch((err) => {
      if (err instanceof StudioApiError) {
        process.stderr.write(`[DF CLI] ${err.message}${err.code ? ` (${err.code})` : ''}\n`);
        if (err.issues !== undefined) {
          process.stderr.write(`${JSON.stringify(err.issues, null, 2)}\n`);
        }
      } else {
        process.stderr.write(`[DF CLI] ${err instanceof Error ? err.message : String(err)}\n`);
      }
      process.exitCode = 1;
    });
}
