/**
 * DreamForge 创作工坊工具链隔离回归测试：pnpm run test:studio-tools
 * 覆盖：
 * - T-Bridge：离线 JSON v5 / Preset v5 校验、插件脚手架与静态检查、越界与重名拦截、鉴权失败 401
 * - T-CLI：真实子进程跑通 health / wp validate / import / list / show / upsert-entity / lint / simulate / preset / plugin
 * - T-MCP：真实 stdin/stdout NDJSON 子进程交互（initialize → ping → tools/list 16 工具 → tools/call → 错误分支）
 * 全程使用 os.tmpdir() 隔离目录与临时端口，零真实 data/ 写入。
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import { createAppContext } from '../../src/server/index.js';
import {
  DreamForgeStudioClient,
  StudioApiError,
  checkPlugin,
  isPlainObject,
  scaffoldPlugin,
  validatePresetJson,
  validateWorldPackJson,
} from './studio-bridge.js';
import { MCP_TOOLS, type JsonRpcResponse } from './studio-mcp.js';

const SUITE_DIR = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(SUITE_DIR, '..', '..');
const CLI_PATH = path.join(SUITE_DIR, 'studio-cli.ts');
const MCP_PATH = path.join(SUITE_DIR, 'studio-mcp.ts');
const TEST_TOKEN = 'df-studio-tools-test-token-2026';

function extractSampleWorldPackFromSpec(): Record<string, unknown> {
  const specPath = path.join(PROJECT_ROOT, 'docs/guides/创作工坊资产Schema与开发规范.md');
  const text = fs.readFileSync(specPath, 'utf8');
  const blocks = [...text.matchAll(/```json\r?\n([\s\S]*?)\r?\n```/g)].map((m) => m[1]);
  const parsed = blocks.map((b) => JSON.parse(b) as unknown);
  const wp = parsed.find((item) => isPlainObject(item) && item.format === 'dreamforge-worldpack-json');
  assert.ok(isPlainObject(wp), '规范文档中必须包含最小 WorldPack JSON v5 模板');
  return wp;
}

function extractSamplePresetFromSpec(): Record<string, unknown> {
  const specPath = path.join(PROJECT_ROOT, 'docs/guides/创作工坊资产Schema与开发规范.md');
  const text = fs.readFileSync(specPath, 'utf8');
  const blocks = [...text.matchAll(/```json\r?\n([\s\S]*?)\r?\n```/g)].map((m) => m[1]);
  const parsed = blocks.map((b) => JSON.parse(b) as unknown);
  const preset = parsed.find((item) => isPlainObject(item) && item.schemaVersion === 5);
  assert.ok(isPlainObject(preset), '规范文档中必须包含最小 PresetDocument v5 模板');
  return preset;
}

function runSubprocess(
  scriptPath: string,
  args: string[],
  envExtra?: Record<string, string>,
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [...process.execArgv, scriptPath, ...args], {
      cwd: PROJECT_ROOT,
      env: { ...process.env, ...(envExtra ?? {}) },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk;
    });
    child.on('error', reject);
    child.on('close', (code) => resolve({ code: code ?? -1, stdout, stderr }));
  });
}

async function runMcpSession(
  envExtra: Record<string, string>,
  run: (send: (msg: Record<string, unknown>, expectReply?: boolean) => Promise<JsonRpcResponse | null>) => Promise<void>,
): Promise<string[]> {
  const child = spawn(process.execPath, [...process.execArgv, MCP_PATH], {
    cwd: PROJECT_ROOT,
    env: { ...process.env, ...envExtra },
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  const stderrLines: string[] = [];
  const rawStdoutNonJson: string[] = [];
  const pending = new Map<string | number, (resp: JsonRpcResponse) => void>();

  const rlOut = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
  rlOut.on('line', (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let parsed: JsonRpcResponse;
    try {
      parsed = JSON.parse(trimmed) as JsonRpcResponse;
    } catch {
      rawStdoutNonJson.push(trimmed);
      return;
    }
    if (parsed.id !== undefined && parsed.id !== null && pending.has(parsed.id)) {
      const resolver = pending.get(parsed.id)!;
      pending.delete(parsed.id);
      resolver(parsed);
    }
  });

  const rlErr = readline.createInterface({ input: child.stderr, crlfDelay: Infinity });
  rlErr.on('line', (line) => {
    if (line.trim()) stderrLines.push(line);
  });

  const send = (msg: Record<string, unknown>, expectReply = true): Promise<JsonRpcResponse | null> =>
    new Promise((resolve, reject) => {
      const line = `${JSON.stringify(msg)}\n`;
      if (!expectReply || msg.id === undefined) {
        child.stdin.write(line, 'utf8', (err) => (err ? reject(err) : resolve(null)));
        return;
      }
      const id = msg.id as string | number;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`MCP response timeout for id=${String(id)}`));
      }, 15_000);
      pending.set(id, (resp) => {
        clearTimeout(timer);
        resolve(resp);
      });
      child.stdin.write(line, 'utf8', (err) => {
        if (err) {
          clearTimeout(timer);
          pending.delete(id);
          reject(err);
        }
      });
    });

  try {
    await run(send);
  } finally {
    child.stdin.end();
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        child.kill();
        resolve();
      }, 3000);
      child.on('close', () => {
        clearTimeout(timer);
        resolve();
      });
    });
    rlOut.close();
    rlErr.close();
  }

  assert.equal(
    rawStdoutNonJson.length,
    0,
    `MCP stdout 严禁输出非 JSON 内容，实际发现：${rawStdoutNonJson.join(' | ')}`,
  );
  return stderrLines;
}

async function main(): Promise<void> {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'df-studio-tools-'));
  const savesDir = path.join(tempRoot, 'saves');
  const worldPacksDir = path.join(tempRoot, 'worldpacks');
  const presetsDir = path.join(tempRoot, 'presets');
  const assetsDir = path.join(tempRoot, 'assets');
  const tmpDir = path.join(tempRoot, 'tmp');
  const personasPath = path.join(tempRoot, 'personas.json');
  const pluginsDir = path.join(tempRoot, 'plugins');
  const pluginDataDir = path.join(tempRoot, 'plugin-data');
  const fixturesDir = path.join(tempRoot, 'fixtures');

  for (const dir of [savesDir, worldPacksDir, presetsDir, assetsDir, tmpDir, pluginsDir, pluginDataDir, fixturesDir]) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const sampleWp = extractSampleWorldPackFromSpec();
  const samplePreset = extractSamplePresetFromSpec();
  const wpFile = path.join(fixturesDir, 'sample-wp.json');
  const presetFile = path.join(fixturesDir, 'sample-preset.json');
  const batchEntitiesFile = path.join(fixturesDir, 'entities.json');
  fs.writeFileSync(wpFile, JSON.stringify(sampleWp, null, 2), 'utf8');
  fs.writeFileSync(presetFile, JSON.stringify(samplePreset, null, 2), 'utf8');
  fs.writeFileSync(
    batchEntitiesFile,
    JSON.stringify(
      [
        {
          id: 'ent_cli_extra_1',
          comment: 'CLI 新增测试线索',
          category: 'item',
          entityScope: 'single',
          minPhase: 1,
          maxPhase: null,
          mvuNames: [],
          aliases: ['铜哨'],
          keywords: ['哨子'],
          card: '一枚旧港口巡防丢下的氧化铜哨。',
          content: '哨身上刻着旧港区三号码头的编号。',
          activationPolicy: 'semantic',
          directoryVisibility: 'auto',
          shortHook: '旧港区巡防遗落的铜哨',
          region: '旧港区',
          attachedLocations: [],
          triggers: null,
          priority: 50,
        },
      ],
      null,
      2,
    ),
    'utf8',
  );

  // ==================== T-Bridge: 离线校验与插件脚手架 ====================
  console.log('▶ [T-Bridge] 离线校验与插件脚手架...');
  const wpValid = validateWorldPackJson(sampleWp);
  assert.equal(wpValid.valid, true, '最小 WorldPack JSON v5 应通过离线校验');
  assert.equal(wpValid.lint?.errors.length, 0);
  assert.equal(wpValid.lint?.warnings.length, 0);

  const wpInvalid = validateWorldPackJson({ format: 'bad', version: 1 });
  assert.equal(wpInvalid.valid, false, '非法 WorldPack JSON 应失败');
  assert.ok((wpInvalid.schemaIssues?.length ?? 0) > 0);

  const presetValid = validatePresetJson(samplePreset);
  assert.equal(presetValid.valid, true, '最小 PresetDocument v5 应通过离线校验');
  assert.equal(presetValid.summary?.moduleCount, 1);

  const presetInvalid = validatePresetJson({ schemaVersion: 5, name: '', modules: [] });
  assert.equal(presetInvalid.valid, false, '非法 Preset JSON 应失败');

  for (const mode of ['fullstack', 'server-only', 'client-only'] as const) {
    const pid = `demo-${mode}`;
    const res = scaffoldPlugin({
      pluginId: pid,
      name: `测试 ${mode}`,
      mode,
      pluginsRoot: pluginsDir,
    });
    assert.equal(res.ok, true, `scaffold(${mode}) 静态检查应通过: ${res.check.errors.join('; ')}`);
    const checked = checkPlugin(pid, pluginsDir);
    assert.equal(checked.length, 1);
    assert.equal(checked[0].ok, true);
  }
  assert.throws(
    () => scaffoldPlugin({ pluginId: 'demo-fullstack', pluginsRoot: pluginsDir }),
    /已存在/,
    '重名插件脚手架必须拒绝覆盖',
  );
  assert.throws(
    () => scaffoldPlugin({ pluginId: '../escape', pluginsRoot: pluginsDir }),
    /非法 pluginId/,
    '非法 pluginId 必须拦截',
  );
  console.log('  ✅ T-Bridge 离线段通过');

  // ==================== 启动隔离 HTTP 服务（带 accessToken） ====================
  const ctx = createAppContext({
    savesDir,
    worldPacksDir,
    presetsDir,
    assetsDir,
    tmpDir,
    personasPath,
    pluginsDir,
    pluginDataDir,
    pluginRuntimeMode: 'in_process',
    skipProcessHooks: true,
    accessToken: TEST_TOKEN,
  });

  const server = serve({ fetch: ctx.app.fetch, port: 0, hostname: '127.0.0.1' });
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const address = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const env = { DF_API_URL: baseUrl, DF_ACCESS_TOKEN: TEST_TOKEN };

  try {
    // 鉴权 401 检查
    const badClient = new DreamForgeStudioClient({ baseUrl, accessToken: 'wrong-token' });
    await assert.rejects(
      () => badClient.listWorldPacks(),
      (err: unknown) => err instanceof StudioApiError && err.status === 401,
      '错误口令必须返回 HTTP 401',
    );
    console.log('  ✅ T-Bridge 鉴权 401 断言通过');

    // ==================== T-CLI ====================
    console.log('▶ [T-CLI] 子进程端到端 CLI...');
    const cliRun = async (args: string[], expectCode = 0) => {
      const r = await runSubprocess(CLI_PATH, [...args, '--json'], env);
      assert.equal(r.code, expectCode, `CLI (${args.join(' ')}) exit=${r.code} stderr=${r.stderr} stdout=${r.stdout}`);
      return JSON.parse(r.stdout) as Record<string, unknown>;
    };

    const cliHealth = await cliRun(['health']);
    assert.ok(String(cliHealth.engine ?? '').includes('DreamForge'));

    const cliWpVal = await cliRun(['wp', 'validate', wpFile]);
    assert.equal(cliWpVal.valid, true);

    const cliWpImp = await cliRun(['wp', 'import', wpFile]);
    const wpObj = isPlainObject(cliWpImp.worldPack) ? cliWpImp.worldPack : cliWpImp;
    const wpId = String(wpObj.id ?? '');
    assert.ok(wpId.length > 0, 'import 必须返回新世界包 ID');

    const cliWpList = await cliRun(['wp', 'list']);
    assert.ok(Array.isArray(cliWpList.worldpacks) && cliWpList.worldpacks.length >= 1);

    const cliWpShow = await cliRun(['wp', 'show', wpId]);
    assert.ok(isPlainObject(cliWpShow.meta) && isPlainObject(cliWpShow.counts));

    const cliUpsert = await cliRun(['wp', 'upsert-entity', wpId, batchEntitiesFile]);
    assert.equal(cliUpsert.count, 1);

    const cliLint = await cliRun(['wp', 'lint', wpId]);
    assert.equal((cliLint.report as Record<string, unknown>)?.ok, true);

    const cliSim = await cliRun(['wp', 'simulate', wpId, '--phase', '2', '--region', '上城区']);
    assert.equal(cliSim.phase, 2);
    assert.equal(cliSim.currentRegion, '上城区');

    const cliPresetVal = await cliRun(['preset', 'validate', presetFile]);
    assert.equal(cliPresetVal.valid, true);

    const cliPresetList = await cliRun(['preset', 'list']);
    assert.ok(Array.isArray(cliPresetList.presets));

    const cliPluginList = await cliRun(['plugin', 'list']);
    assert.ok(Array.isArray(cliPluginList.plugins));

    // pnpm run df -- style separator sanity
    const cliSep = await runSubprocess(CLI_PATH, ['--', 'health', '--json'], env);
    assert.equal(cliSep.code, 0);
    assert.ok(String((JSON.parse(cliSep.stdout) as Record<string, unknown>).engine ?? '').includes('DreamForge'));

    console.log('  ✅ T-CLI 全部通过');

    // ==================== T-MCP ====================
    console.log('▶ [T-MCP] 真实 stdin/stdout NDJSON 协议交互...');
    assert.equal(MCP_TOOLS.length, 16, 'MCP 工具总数必须精确为 16 个');

    await runMcpSession(env, async (send) => {
      const init = await send({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-03-26',
          capabilities: {},
          clientInfo: { name: 'verify-studio-tools', version: '1.0.0' },
        },
      });
      assert.ok(init && isPlainObject(init.result));
      assert.equal(init.result.protocolVersion, '2025-03-26');

      await send({ jsonrpc: '2.0', method: 'notifications/initialized' }, false);

      const ping = await send({ jsonrpc: '2.0', id: 2, method: 'ping' });
      assert.ok(ping && isPlainObject(ping.result));

      const toolsList = await send({ jsonrpc: '2.0', id: 3, method: 'tools/list' });
      assert.ok(toolsList && isPlainObject(toolsList.result));
      const tools = toolsList.result.tools as Array<Record<string, unknown>>;
      assert.equal(tools.length, 16);
      for (const tool of tools) {
        assert.ok(typeof tool.name === 'string' && tool.name.length > 0);
        assert.ok(isPlainObject(tool.inputSchema), `工具 ${String(tool.name)} 缺少 inputSchema`);
      }

      const callTool = async (id: number, name: string, args: Record<string, unknown>) => {
        const resp = await send({
          jsonrpc: '2.0',
          id,
          method: 'tools/call',
          params: { name, arguments: args },
        });
        assert.ok(resp && isPlainObject(resp.result));
        const resObj = resp.result as { isError?: boolean; content: Array<{ type: string; text: string }> };
        assert.ok(Array.isArray(resObj.content) && resObj.content.length === 1);
        return { isError: Boolean(resObj.isError), data: JSON.parse(resObj.content[0].text) as Record<string, unknown> };
      };

      const h = await callTool(10, 'df_health', {});
      assert.equal(h.isError, false);
      assert.ok(String(h.data.engine ?? '').includes('DreamForge'));

      const v = await callTool(11, 'df_worldpack_validate_json', { payload: sampleWp });
      assert.equal(v.isError, false);
      assert.equal(v.data.valid, true);

      const imp = await callTool(12, 'df_worldpack_import_json', { payload: sampleWp });
      assert.equal(imp.isError, false);
      const mcpWpObj = isPlainObject(imp.data.worldPack) ? imp.data.worldPack : imp.data;
      const mcpWpId = String(mcpWpObj.id ?? '');
      assert.ok(mcpWpId.length > 0);

      const got = await callTool(13, 'df_worldpack_get', { worldPackId: mcpWpId });
      assert.equal(got.isError, false);
      assert.ok(isPlainObject(got.data.meta));

      const entList = await callTool(14, 'df_worldpack_entities', { worldPackId: mcpWpId, action: 'list' });
      assert.equal(entList.isError, false);
      assert.ok(Array.isArray(entList.data.entities));

      const entUp = await callTool(15, 'df_worldpack_entities', {
        worldPackId: mcpWpId,
        action: 'upsert',
        entity: {
          id: 'ent_mcp_temp',
          comment: 'MCP 临时词条',
          category: 'item',
          entityScope: 'single',
          minPhase: 1,
          maxPhase: null,
          mvuNames: [],
          aliases: [],
          keywords: ['灯芯'],
          card: '备用石蜡灯芯。',
          content: '放在铁皮盒里的备用灯芯。',
          activationPolicy: 'semantic',
          directoryVisibility: 'auto',
          shortHook: '备用石蜡灯芯',
          region: '旧港区',
          attachedLocations: [],
          triggers: null,
          priority: 10,
        },
      });
      assert.equal(entUp.isError, false);
      assert.equal(entUp.data.count, 1);

      const entDel = await callTool(16, 'df_worldpack_entities', {
        worldPackId: mcpWpId,
        action: 'delete',
        entityId: 'ent_mcp_temp',
      });
      assert.equal(entDel.isError, false);
      assert.equal(entDel.data.ok, true);

      const lint = await callTool(17, 'df_worldpack_lint', { worldPackId: mcpWpId });
      assert.equal(lint.isError, false);
      assert.equal((lint.data.report as Record<string, unknown>)?.ok, true);

      const sim = await callTool(18, 'df_worldpack_simulate', {
        worldPackId: mcpWpId,
        overrides: { phase: 1, currentRegion: '旧港区' },
      });
      assert.equal(sim.isError, false);
      assert.equal(sim.data.currentRegion, '旧港区');

      const plist = await callTool(19, 'df_preset_list', {});
      assert.equal(plist.isError, false);
      const firstPresetId = String(((plist.data.presets as Array<Record<string, unknown>>)[0] ?? {}).id ?? '');
      assert.ok(firstPresetId.length > 0);

      const pprev = await callTool(20, 'df_preset_get_or_preview', { presetId: firstPresetId, mode: 'preview' });
      assert.equal(pprev.isError, false);

      const plugins = await callTool(21, 'df_plugin_manage', { action: 'list' });
      assert.equal(plugins.isError, false);

      const badTool = await callTool(22, 'df_nonexistent_tool', {});
      assert.equal(badTool.isError, true);

      const badMethod = await send({ jsonrpc: '2.0', id: 23, method: 'unknown/method' });
      assert.ok(badMethod && badMethod.error?.code === -32601);
    });
    console.log('  ✅ T-MCP 全部通过');

    console.log('\n🎉 verify-studio-tools 全部通过（T-Bridge / T-CLI / T-MCP）。');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await ctx.pluginManager?.shutdown?.().catch(() => undefined);
    try {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    } catch {
      // Windows 下进程内 SQLite 缓存句柄可能仍打开，忽略清理期 EPERM 避免掩盖真实断言错误
    }
  }
}

main().catch((err) => {
  console.error('❌ verify-studio-tools 失败：', err);
  process.exit(1);
});
