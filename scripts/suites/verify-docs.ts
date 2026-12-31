import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = (file: string) => fs.readFileSync(path.resolve(root, file), 'utf8');
const list = (dir: string) => fs.readdirSync(path.resolve(root, dir), { recursive: true, encoding: 'utf8' })
  .filter(name => name.endsWith('.md')).map(name => path.join(dir, name).replaceAll('\\', '/'));
const guides = list('docs/guides');
const skills = list('.agents/skills').filter(f => f.endsWith('/SKILL.md'));
const files = [...list('docs'), ...list('.agents/skills'), 'plugins/README.md',
  'README.md', 'AGENTS.md', 'HANDOFF.md', 'ARCHITECTURE.md', '造梦工坊及小说改编角色卡开发经验文档.md'];
const errors: string[] = [];
const catalog = read('docs/guides/creation/造梦工坊设定集创作总纲与标准流程.md');
const index = read('docs/README.md');
let links = 0;
for (const file of files) {
  let fence = '';
  for (const [i, line] of read(file).split(/\r?\n/).entries()) {
    const marker = line.match(/^\s*(`{3,}|~{3,})/)?.[1];
    if (marker) {
      if (!fence) fence = marker;
      else if (marker.startsWith(fence)) fence = '';
      continue;
    }
    if (fence) continue;
    if (/\]\((?:file:|[A-Za-z]:[\\/])/.test(line)) errors.push(`${file}:${i + 1} 使用了本机绝对路径`);
    // Repository convention: inline Markdown links. Local-only notes stay outside the public index.
    for (const match of line.matchAll(/\]\((\.{1,2}\/[^)\s#?]+)/g)) {
      const href = decodeURIComponent(match[1]);
      const dest = path.resolve(root, path.dirname(file), href);
      if (!fs.existsSync(dest)) errors.push(`${file}:${i + 1} 找不到 ${href}`);
      links++;
    }
  }
}
for (const file of skills) {
  const name = path.basename(path.dirname(file));
  const meta = read(file).split(/^---\s*$/m)[1] ?? '';
  const description = meta.match(/^description:[ \t]*(.*(?:\r?\n[ \t]+.*)*)/m)?.[1].replace(/^[>|][-+]?/, '').trim();
  if (meta.match(/^name:[ \t]*(\S+)/m)?.[1] !== name || !description || /[<>]/.test(description)) {
    errors.push(`${file} 技能名称、说明或字符不符合要求`);
  }
  for (const doc of [index, catalog]) {
    if (!doc.includes(`/${name}/SKILL.md)`)) errors.push(`${name} 未同时收录在文档入口和总纲`);
  }
}
for (const file of guides) {
  if (!catalog.includes('/' + path.basename(file) + ')')) errors.push(`总纲缺少 ${file}`);
}
for (const file of list('docs/design')) {
  if (file.endsWith('/CONTEXT_AND_WORLDPACK_CONTRACT.md')) continue;
  const archived = file.includes('/archive/');
  const prefix = archived ? /^\[已完成\]/ : /^\[(未开工|正在进行)\]/;
  if (!prefix.test(path.basename(file))) errors.push(`${file} 前缀与目录不符`);
  if (archived && /^\s*(?:[-*]|\|)\s*\[ \]/m.test(read(file))) errors.push(`${file} 仍有未完成条目`);
  if (!archived && !decodeURIComponent(index).includes(path.basename(file))) errors.push(`${file} 未列入活跃方案`);
}
if (read('HANDOFF.md').trimEnd().split(/\r?\n/).length > 150) errors.push('HANDOFF.md 超过 150 行');
const { version, scripts } = JSON.parse(read('package.json'));
const releaseDocs = ['README.md', 'HANDOFF.md', 'ARCHITECTURE.md', 'docs/README.md',
  'docs/design/CONTEXT_AND_WORLDPACK_CONTRACT.md', ...guides];
for (const file of releaseDocs) {
  // Ignore historical version references and archived case studies further down the page.
  const header = read(file).split(/\r?\n/).slice(0, 12).join('\n');
  if (!header.includes(`DreamForge v${version}`)) errors.push(`${file} 页首缺少当前发布基线 DreamForge v${version}`);
}
for (const [name, command] of Object.entries<string>(scripts)) {
  for (const m of command.matchAll(/tsx (scripts\/\S+\.ts)\b/g)) {
    if (!fs.existsSync(path.resolve(root, m[1]))) errors.push(`${name} 的脚本不存在 ${m[1]}`);
  }
}
console.log(`${files.length} 份文档 · ${links} 处相对链接 · ${guides.length} 份指南 · ${skills.length} 个技能`);
if (errors.length) {
  console.error(errors.join('\n'));
  process.exitCode = 1;
}
