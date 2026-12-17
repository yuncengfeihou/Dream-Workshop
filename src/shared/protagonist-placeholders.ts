import type { SavePersonaSnapshot } from './types.js';

/**
 * 主角占位符单一真源（纯 TS、零 Node 依赖，可供前后端与服务端共用）。
 * 全链路仅识别 `{{user}}` 与 `{{protagonist}}` 两种写法（大小写不敏感、花括号内允许空白）。
 */
export const PROTAGONIST_PLACEHOLDER_TOKEN = '{{user}}';

const PLACEHOLDER_BODY = '(?:user|protagonist)';
const PLACEHOLDER_EXACT_RE = new RegExp(`^\\{\\{\\s*${PLACEHOLDER_BODY}\\s*\\}\\}$`, 'i');
const PLACEHOLDER_GLOBAL_RE = new RegExp(`\\{\\{\\s*${PLACEHOLDER_BODY}\\s*\\}\\}`, 'gi');

function normalizeName(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim() : '';
}

/**
 * 判断单个短字段（人名 / 关系端点 / 归属 / 条件目标等）是否为完整的当前主角占位符。
 */
export function isProtagonistPlaceholder(raw: unknown): boolean {
  return typeof raw === 'string' && PLACEHOLDER_EXACT_RE.test(raw.trim());
}

/**
 * 将自由文本中的 `{{user}}` / `{{protagonist}}` 全部展开为当前主角真实姓名。
 */
export function interpolateProtagonistPlaceholders(text: string, protagonistName: string): string {
  if (typeof text !== 'string' || text.length === 0) return typeof text === 'string' ? text : '';
  const name = normalizeName(protagonistName);
  if (!name) return text;
  return text.replace(PLACEHOLDER_GLOBAL_RE, () => name);
}

/**
 * 同时展开占位符与旧主角名 / 别名（如作品默认主角名被玩家改名后，旧文案中残留的默认名一并映射为当前姓名）。
 * 别名按长度降序替换，避免短名截断长名。
 */
export function interpolateProtagonistWithAliases(
  text: string,
  protagonistName: string,
  oldNames: readonly string[] = [],
): string {
  if (typeof text !== 'string' || text.length === 0) return typeof text === 'string' ? text : '';
  const name = normalizeName(protagonistName);
  let out = interpolateProtagonistPlaceholders(text, name);
  if (!name) return out;
  const aliases = [...new Set(oldNames.map((n) => normalizeName(n)).filter((n) => n && n !== name))].sort(
    (a, b) => b.length - a.length,
  );
  for (const alias of aliases) {
    out = out.split(alias).join(name);
  }
  return out;
}

/**
 * 渲染 L0 `<protagonist_persona>` 段落正文（外层由各入口统一经 wrapXmlSection 包裹）。
 * 空 profile 时仍输出规范且简洁的单行提示，不产生冗余空行。
 */
export function renderProtagonistPersonaSection(
  persona: Pick<SavePersonaSnapshot, 'name' | 'profile'> | null | undefined,
): string {
  const name = normalizeName(persona?.name) || '主角';
  const rawProfile = typeof persona?.profile === 'string' ? persona.profile.trim() : '';
  const profile = rawProfile ? interpolateProtagonistPlaceholders(rawProfile, name).trim() : '';
  const lines = [`主角姓名：${name}`];
  if (profile) {
    lines.push(`主角设定：\n${profile}`);
  } else {
    lines.push('主角设定：（未填写额外设定，请依据姓名与当前剧情自然演绎，不得擅自改写既定事实。）');
  }
  return lines.join('\n');
}
