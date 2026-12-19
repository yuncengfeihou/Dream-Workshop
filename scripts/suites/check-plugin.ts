/**
 * DreamForge v0.16 应用插件静态检查工具：pnpm run plugin:check <插件目录或插件 id>
 * 校验：目录与 manifest.json 大小写全等、Manifest Schema、入口存在且路径安全、
 *       node --check 语法检查与禁区模式扫描。
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  PLUGIN_ID_RE,
  PluginManifestSchema,
  normalizePluginRelativePath,
} from '../../src/shared/plugin-types.js';

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const DEFAULT_PLUGINS_DIR = path.join(PROJECT_ROOT, 'plugins');

interface ForbiddenRule {
  label: string;
  pattern: RegExp;
}

const FORBIDDEN_RULES: ForbiddenRule[] = [
  { label: '子进程调用 child_process', pattern: /\bchild_process\b/ },
  { label: '直接访问 SQLite（node:sqlite / better-sqlite3 / DatabaseSync）', pattern: /\b(node:sqlite|better-sqlite3|DatabaseSync)\b/ },
  { label: '使用浏览器业务存储（localStorage / sessionStorage / indexedDB）', pattern: /\b(localStorage|sessionStorage|indexedDB)\b/ },
  { label: '动态代码执行（eval / new Function）', pattern: /\beval\s*\(|\bnew\s+Function\s*\(/ },
  { label: '沙盒 iframe 违规开放 allow-same-origin', pattern: /allow-same-origin/ },
  { label: '读取宿主访问令牌或引擎密钥变量', pattern: /\b(DF_ACCESS_TOKEN|ENGINE_SETTINGS_PATH|engine-settings\.json)\b/ },
];

export interface PluginCheckResult {
  dir: string;
  id: string | null;
  ok: boolean;
  errors: string[];
}

function normalizeSlashes(p: string): string {
  return p.split(path.sep).join('/');
}

function isInsideDir(parentDir: string, targetPath: string): boolean {
  const parent = path.resolve(parentDir);
  const target = path.resolve(targetPath);
  const rel = path.relative(parent, target);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

function stripComments(source: string): string {
  // 去注释但保留字符串字面量的轻量处理，避免注释误报禁区词
  let out = '';
  let i = 0;
  let state: 'code' | 'single' | 'double' | 'template' | 'line' | 'block' = 'code';
  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];
    if (state === 'code') {
      if (ch === '/' && next === '/') {
        state = 'line';
        i += 2;
        continue;
      }
      if (ch === '/' && next === '*') {
        state = 'block';
        i += 2;
        continue;
      }
      if (ch === "'") state = 'single';
      else if (ch === '"') state = 'double';
      else if (ch === '`') state = 'template';
      out += ch;
      i += 1;
      continue;
    }
    if (state === 'line') {
      if (ch === '\n') {
        state = 'code';
        out += ch;
      }
      i += 1;
      continue;
    }
    if (state === 'block') {
      if (ch === '*' && next === '/') {
        state = 'code';
        i += 2;
      } else {
        if (ch === '\n') out += ch;
        i += 1;
      }
      continue;
    }
    // string states
    if (ch === '\\') {
      out += ch + (next ?? '');
      i += 2;
      continue;
    }
    if (
      (state === 'single' && ch === "'") ||
      (state === 'double' && ch === '"') ||
      (state === 'template' && ch === '`')
    ) {
      state = 'code';
    }
    out += ch;
    i += 1;
  }
  return out;
}

function collectJsEntries(dir: string, depth = 0): string[] {
  if (depth > 4) return [];
  const found: string[] = [];
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  for (const ent of entries) {
    if (ent.name === 'node_modules' || ent.name.startsWith('.')) continue;
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      found.push(...collectJsEntries(full, depth + 1));
    } else if (ent.isFile() && /\.(mjs|cjs|js)$/i.test(ent.name)) {
      found.push(full);
    }
  }
  return found;
}

export function checkPluginDir(pluginDir: string): PluginCheckResult {
  const dir = path.resolve(pluginDir);
  const errors: string[] = [];
  const dirName = path.basename(dir);
  let id: string | null = dirName;

  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
    return { dir, id: null, ok: false, errors: [`插件目录不存在或非目录：${dir}`] };
  }

  // 校验目录名严格小写匹配 PLUGIN_ID_RE（大小写敏感）
  if (!PLUGIN_ID_RE.test(dirName)) {
    errors.push(`插件目录名 ${dirName} 不符合小写规范 ${PLUGIN_ID_RE}`);
  }

  const manifestPath = path.join(dir, 'manifest.json');
  const dirEntries = fs.readdirSync(dir);
  // Windows 文件系统大小写不敏感，existsSync 会把 Manifest.json 当成存在，必须用目录项精确比对
  if (!dirEntries.includes('manifest.json') || !fs.existsSync(manifestPath)) {
    const similar = dirEntries.filter((name) => name.toLowerCase() === 'manifest.json');
    if (similar.length > 0) {
      errors.push(`manifest.json 文件名大小写不匹配：发现 ${similar.join(', ')}（必须为小写 manifest.json）`);
    } else {
      errors.push('缺少 manifest.json');
    }
    return { dir, id, ok: false, errors };
  }

  let rawManifest: unknown;
  try {
    rawManifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch (err) {
    errors.push(`manifest.json 不是合法 JSON：${err instanceof Error ? err.message : String(err)}`);
    return { dir, id, ok: false, errors };
  }

  const parsed = PluginManifestSchema.safeParse(rawManifest);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      errors.push(`manifest 校验失败 ${issue.path.join('.') || '(root)'}: ${issue.message}`);
    }
    return { dir, id, ok: false, errors };
  }
  const manifest = parsed.data;
  id = manifest.id;

  if (manifest.id !== dirName) {
    errors.push(`manifest.id（${manifest.id}）必须与目录名（${dirName}）严格区分大小写全等`);
  }

  const entryFiles: Array<{ field: string; abs: string }> = [];
  for (const field of ['serverEntry', 'clientEntry'] as const) {
    const rawEntry = manifest[field];
    if (!rawEntry) continue;
    const normalized = normalizePluginRelativePath(rawEntry);
    if (!normalized) {
      errors.push(`${field} 路径非法或存在越界风险：${rawEntry}`);
      continue;
    }
    const abs = path.resolve(dir, normalized);
    if (!isInsideDir(dir, abs)) {
      errors.push(`${field} 解析后越出插件目录：${rawEntry}`);
      continue;
    }
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
      errors.push(`${field} 入口文件不存在：${normalizeSlashes(normalized)}`);
      continue;
    }
    entryFiles.push({ field, abs });
  }

  if (manifest.serverEntry && manifest.clientEntry && manifest.serverEntry === manifest.clientEntry) {
    errors.push('serverEntry 与 clientEntry 不得指向同一文件（前后端物理分离）');
  }

  // node --check 语法校验（入口 + 目录内全部 js/mjs/cjs 子模块）
  const filesToScan = new Set<string>([...entryFiles.map((e) => e.abs), ...collectJsEntries(dir)]);
  for (const file of filesToScan) {
    if (!/\.(mjs|cjs|js)$/i.test(file)) continue;
    const rel = normalizeSlashes(path.relative(dir, file));
    const res = spawnSync(process.execPath, ['--check', file], {
      encoding: 'utf8',
      timeout: 15_000,
    });
    if (res.status !== 0) {
      const detail = (res.stderr || res.stdout || '').trim().split('\n').slice(0, 4).join(' | ');
      errors.push(`语法检查失败（node --check）${rel}：${detail || `exit ${res.status}`}`);
    }
  }

  // 禁区扫描（入口 + 目录内全部 js/mjs/cjs 文件）
  for (const file of filesToScan) {
    let source: string;
    try {
      source = fs.readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    const code = stripComments(source);
    const rel = normalizeSlashes(path.relative(dir, file));
    for (const rule of FORBIDDEN_RULES) {
      if (rule.pattern.test(code)) {
        errors.push(`禁区扫描命中 [${rule.label}]：${rel}`);
      }
    }
  }

  return { dir, id, ok: errors.length === 0, errors };
}

function collectTargetDirs(args: string[]): string[] {
  const out: string[] = [];
  const pushDirOrChildren = (dir: string) => {
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) return;
    if (fs.existsSync(path.join(dir, 'manifest.json'))) {
      out.push(dir);
      return;
    }
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!ent.isDirectory()) continue;
      if (ent.name.startsWith('.') || ent.name === 'node_modules') continue;
      const child = path.join(dir, ent.name);
      if (fs.existsSync(path.join(child, 'manifest.json'))) {
        out.push(child);
      }
    }
  };

  if (args.length === 0) {
    pushDirOrChildren(DEFAULT_PLUGINS_DIR);
    return out;
  }
  for (const arg of args) {
    const candidates = [
      path.resolve(process.cwd(), arg),
      path.join(DEFAULT_PLUGINS_DIR, arg),
      path.join(PROJECT_ROOT, 'plugins', arg),
    ];
    let found = false;
    for (const candidate of candidates) {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()) {
        const before = out.length;
        pushDirOrChildren(candidate);
        if (out.length > before) {
          found = true;
          break;
        }
      }
    }
    if (!found) {
      out.push(path.resolve(process.cwd(), arg));
    }
  }
  return out;
}

function main(): void {
  const args = process.argv.slice(2).filter((a) => !a.startsWith('-'));
  const dirs = collectTargetDirs(args);
  if (dirs.length === 0) {
    console.log('插件静态检查：未发现任何包含 manifest.json 的插件目录。');
    return;
  }
  let failed = 0;
  for (const dir of dirs) {
    const res = checkPluginDir(dir);
    const label = res.id || path.basename(res.dir);
    if (res.ok) {
      console.log(`✅ 插件静态检查通过：${label}（${res.dir}）`);
    } else {
      failed += 1;
      console.error(`❌ 插件静态检查失败：${label}（${res.dir}）`);
      for (const error of res.errors) {
        console.error(`   - ${error}`);
      }
    }
  }
  if (failed > 0) {
    process.exitCode = 1;
  } else {
    console.log(`🎉 插件静态检查全部通过（${dirs.length} 个插件）`);
  }
}

const isMainModule =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]).toLowerCase() === path.resolve(fileURLToPath(import.meta.url)).toLowerCase();
if (isMainModule) {
  main();
}
