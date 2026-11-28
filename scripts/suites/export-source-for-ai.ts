import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const args = process.argv.slice(2);

function optionValue(name: string): string | undefined {
  const index = args.indexOf(name);
  if (index === -1) return undefined;
  const value = args[index + 1];
  if (!value || value.startsWith('--')) throw new Error(`${name} 需要一个路径参数`);
  return value;
}

for (let index = 0; index < args.length; index += 1) {
  const arg = args[index];
  if (arg === '--output') {
    if (!args[index + 1] || args[index + 1].startsWith('--')) throw new Error('--output 需要一个路径参数');
    index += 1;
  } else if (!['--with-tests', '--with-importers', '--all-docs', '--help'].includes(arg)) {
    throw new Error(`未知参数：${arg}；使用 --help 查看用法`);
  }
}

if (args.includes('--help')) {
  console.log(`用法：pnpm run export:ai [选项]

默认导出运行时源码、工程配置、核心契约文档和本脚本。
  --with-tests     附加 scripts/suites/ 下的回归测试（不含压测脚本）
  --with-importers 附加 src/server/importers/ 作品专用导入器
  --all-docs       附加 docs/ 下全部文档（含历史方案与验收报告）
  --output <路径>  输出路径，默认 data/ai-context/dreamforge-source.txt
  --help           显示帮助

永不读取 .env、存档、数据库、日志、依赖和构建产物。`);
  process.exit(0);
}

const sourceExtensions = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.css', '.html']);
const outputRelative = optionValue('--output') ?? 'data/ai-context/dreamforge-source.txt';
const outputPath = path.resolve(projectRoot, outputRelative);
const excludedDirs = new Set(['node_modules', 'dist', 'logs', 'data']);
const exportScript = 'scripts/suites/export-source-for-ai.ts';

async function collect(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    const absolute = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (excludedDirs.has(entry.name)) continue;
      files.push(...await collect(absolute));
    } else if (entry.isFile()) {
      files.push(absolute);
    }
  }
  return files;
}

const sourceFiles = (await collect(path.join(projectRoot, 'src')))
  .filter((file) => sourceExtensions.has(path.extname(file)))
  .filter((file) => args.includes('--with-importers') || !path.relative(projectRoot, file).replaceAll('\\', '/').startsWith('src/server/importers/'))
  .map((file) => path.relative(projectRoot, file).replaceAll('\\', '/'));

const configFiles = [
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'tsconfig.json',
  'vite.config.ts',
  '.env.example',
  '.gitignore',
  'AGENTS.md',
  'README.md',
  'HANDOFF.md',
  'ARCHITECTURE.md',
  'docs/README.md',
  'docs/design/CONTEXT_AND_WORLDPACK_CONTRACT.md',
];

if (args.includes('--with-tests')) {
  for (const file of await collect(path.join(projectRoot, 'scripts/suites'))) {
    if (sourceExtensions.has(path.extname(file))) {
      sourceFiles.push(path.relative(projectRoot, file).replaceAll('\\', '/'));
    }
  }
}

const documentFiles = [...configFiles.filter((file) => file.endsWith('.md'))];
if (args.includes('--all-docs')) {
  for (const file of await collect(path.join(projectRoot, 'docs'))) {
    const relative = path.relative(projectRoot, file).replaceAll('\\', '/');
    if (file.endsWith('.md') && !documentFiles.includes(relative)) documentFiles.push(relative);
  }
}

const files = [...new Set([...sourceFiles, exportScript, ...configFiles, ...documentFiles])].sort();
const entries: { file: string; content: string }[] = [];

for (const file of files) {
  const absolute = path.join(projectRoot, file);
  const content = (await readFile(absolute, 'utf8')).replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  if (content.includes('\0')) throw new Error(`疑似二进制文件，已中止：${file}`);
  entries.push({ file, content });
}

const totalBytes = entries.reduce((sum, entry) => sum + Buffer.byteLength(entry.content, 'utf8'), 0);
const totalLines = entries.reduce((sum, entry) => sum + entry.content.split('\n').length, 0);
const options = [
  `运行时源码（不含作品专用导入器）`,
  args.includes('--with-importers') ? '包含作品专用导入器' : null,
  args.includes('--with-tests') ? '包含 scripts/suites 回归测试' : null,
  args.includes('--all-docs') ? '包含全部 docs 文档' : null,
].filter(Boolean).join('；');

const header = [
  '# DreamForge 造梦工坊 — AI 源码上下文',
  '',
  `导出时间：${new Date().toISOString()}`,
  `文件数量：${entries.length}`,
  `原始体积：${totalBytes.toLocaleString('en-US')} bytes`,
  `文本行数：${totalLines.toLocaleString('en-US')}`,
  `范围：${options}`,
  '排序：路径字典序；每个文件以 === FILE: 路径 BEGIN === 开始、=== FILE: 路径 END === 结束。',
  '说明：源码是当前实现真源；历史设计/验收文档可能描述旧状态，冲突时以源码为准。',
  '安全：未包含 .env、运行设置、存档、数据库、日志、依赖、构建产物或基准数据。',
  '',
  '## 文件目录',
  ...entries.map((entry, index) => `${index + 1}. ${entry.file} (${entry.content.split('\n').length} lines)`),
  '',
].join('\n');

const body = entries.map(({ file, content }) =>
  `\n\n===== FILE: ${file} BEGIN =====\n${content.replace(/\n$/, '')}\n===== FILE: ${file} END =====\n`,
).join('');

await mkdir(path.dirname(outputPath), { recursive: true });
await writeFile(outputPath, `${header}${body}`, 'utf8');
console.log(`已生成：${path.relative(projectRoot, outputPath)}`);
console.log(`文件：${entries.length}；行数：${totalLines.toLocaleString('en-US')}；大小：${(totalBytes / 1024 / 1024).toFixed(2)} MiB（不含文件头）`);
console.log(`绝对路径：${outputPath}`);
