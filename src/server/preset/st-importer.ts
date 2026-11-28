import type {
  AgencyMode,
  NarrativeFocus,
  NarrativePov,
  NarrativeSpec,
  PresetDocument,
  PresetLayerKey,
  PresetModule,
  PresetTargetAgent,
} from '../../shared/types.js';

interface StPromptItem {
  identifier: string;
  name?: string;
  content?: string;
  role?: string;
  marker?: boolean;
}

interface StPresetRaw {
  prompts?: StPromptItem[];
  prompt_order?: Array<{
    character_id?: number;
    order?: Array<{ identifier: string; enabled: boolean }>;
  }>;
}

const SKIP_NAME_PATTERNS = [
  /^[╭╰]──/,
  /变量初始化/,
  /注入点（勿关）/,
  /汇总注入（勿关）/,
  /思维链起笔/,
  /防截断/,
  /卡原生思维链/,
  /历史对话开始/,
  /历史对话结束/,
  /镜中应答/,
  /^Mirror$/,
  /模型校准/,
  /落笔成真/,
  /本轮输入锚定/,
];

function classifyTargetAgent(name: string, group: string, content: string): PresetTargetAgent {
  if (/选项|镜中歧路/.test(name) || /选项/.test(group)) return 'options';
  if (/终审|持镜自审|扫雷/.test(name)) return 'critic';
  if (
    /思维链|推演|本心洞察|不轻易动心|禁止随便发情|留住棱角|权谋因果|叙事节奏|总体氛围|随机熵源|直面暗面/.test(name) ||
    /本心洞察|流光节奏|镜像思维链/.test(group)
  ) {
    return 'director';
  }
  if (/Thoughtchain|推演步骤/.test(content) && !/文风/.test(name)) {
    return 'director';
  }
  return 'writer';
}

function isTrueHotEntropy(name: string, content: string): boolean {
  return /\{\{(?:roll:|random::)/i.test(content) || /随机熵源|随机种子/.test(name);
}

function classifyPresetLayer(targetAgent: PresetTargetAgent, isHot: boolean): PresetLayerKey {
  if (isHot) return 'hotEntropy';
  if (targetAgent === 'director') return 'dramaPrinciples';
  if (targetAgent === 'options' || targetAgent === 'critic') return 'backendGuidance';
  return 'writerCraft';
}

/**
 * 栈平衡大括号扫描器：精确配对任意嵌套层级的 `{{...}}`，彻底根治正则非贪婪匹配
 * 在 `{{setvar::xxx::...{{user}}...}}` 处提前截断产生 `{{user` / 孤立 `}}` 脏宏的顽疾。
 */
function findTopLevelDelimiter(inner: string, delimiter: string, startFrom = 0): number {
  let depth = 0;
  for (let i = startFrom; i <= inner.length - delimiter.length; i += 1) {
    if (inner[i] === '{' && inner[i + 1] === '{') {
      depth += 1;
      i += 1;
      continue;
    }
    if (inner[i] === '}' && inner[i + 1] === '}') {
      depth = Math.max(0, depth - 1);
      i += 1;
      continue;
    }
    if (depth === 0 && inner.slice(i, i + delimiter.length) === delimiter) {
      return i;
    }
  }
  return -1;
}

function evaluateMacroInner(inner: string): string {
  const trimmed = inner.trim();
  const lower = trimmed.toLowerCase();

  // 1. ST 注释宏 {{//...}}：整块清除（支持内部嵌套大括号）
  if (trimmed.startsWith('//')) return '';

  // 2. 运行时动态主角 / 同伴占位符（绝不静态硬编码具体作品人名！）
  if (lower === 'user') return '{{protagonist}}';
  if (lower === 'char') return '{{companion}}';
  if (lower === 'trim') return '';
  if (lower === 'newline') return '\n';

  // 3. 变量读取宏 {{getvar::...}} / {{getglobalvar::...}}：造梦工坊无宏依赖，直接剥除
  if (lower.startsWith('getvar::') || lower.startsWith('getglobalvar::')) return '';

  // 4. 变量写入宏 {{setvar::name::body}} / {{addvar::name::body}}：剥离外壳，递归净化 body
  if (
    lower.startsWith('setvar::') ||
    lower.startsWith('addvar::') ||
    lower.startsWith('setglobalvar::') ||
    lower.startsWith('addglobalvar::')
  ) {
    const firstSep = findTopLevelDelimiter(inner, '::', 0);
    const secondSep = firstSep >= 0 ? findTopLevelDelimiter(inner, '::', firstSep + 2) : -1;
    if (secondSep >= 0) {
      const body = inner.slice(secondSep + 2);
      return parseBalancedStMacros(body);
    }
    return '';
  }

  // 5. 保留真随机热区宏（{{roll:1d100}} / {{random::A::B}}），并递归净化内部可能嵌套的占位符
  if (lower.startsWith('roll:') || lower.startsWith('random::')) {
    const sep = lower.startsWith('roll:') ? inner.indexOf(':') : inner.indexOf('::');
    const prefix = inner.slice(0, sep + (lower.startsWith('roll:') ? 1 : 2));
    const rest = inner.slice(prefix.length);
    return `{{${prefix}${parseBalancedStMacros(rest)}}}`;
  }

  // 6. 其它未知 ST 辅助宏（如 {{idle_duration}} 等）安全清理，避免泄漏脏括号
  return '';
}

export function parseBalancedStMacros(raw: string): string {
  let out = '';
  let i = 0;
  const n = raw.length;

  while (i < n) {
    if (raw[i] === '{' && raw[i + 1] === '{') {
      let depth = 1;
      let j = i + 2;
      while (j < n && depth > 0) {
        if (raw[j] === '{' && raw[j + 1] === '{') {
          depth += 1;
          j += 2;
        } else if (raw[j] === '}' && raw[j + 1] === '}') {
          depth -= 1;
          if (depth === 0) break;
          j += 2;
        } else {
          j += 1;
        }
      }

      if (depth === 0) {
        const inner = raw.slice(i + 2, j);
        out += evaluateMacroInner(inner);
        i = j + 2;
        continue;
      }
      // 未闭合孤立双大括号：按字面跳过防死循环
      out += '{{';
      i += 2;
      continue;
    }

    out += raw[i];
    i += 1;
  }

  return out;
}

export function cleanStMacros(raw: string): string {
  let out = raw.replace(/\r\n/g, '\n');
  out = parseBalancedStMacros(out);
  // 清除要求主笔输出 <Thoughtchain> 的旧单 Pass 格式指令（造梦工坊独立分层）
  out = out.replace(/<Thoughtchain>[\s\S]*?<\/Thoughtchain>/gi, '');
  out = out.replace(/\n{3,}/g, '\n\n').trim();
  return out;
}

function cleanModuleName(rawName: string): string {
  return rawName
    .replace(/\{\{user\}\}/gi, '{{protagonist}}')
    .replace(/\{\{char\}\}/gi, '{{companion}}')
    .trim();
}

function extractSpecFromModules(modules: PresetModule[]): NarrativeSpec {
  let pov: NarrativePov = 'third_limited';
  let focus: NarrativeFocus = 'floating';
  let agencyMode: AgencyMode = 'full_novel_flow';
  let targetMinChars = 1500;
  let targetMaxChars: number | undefined;
  let pacingHint: string | undefined;
  let atmosphereHint: string | undefined;

  for (const m of modules) {
    if (!m.enabled) continue;
    const label = `${m.name} ${m.content.slice(0, 80)}`;
    if (m.radioGroup === '人称视角' || /人称/.test(m.name)) {
      if (/第二人称/.test(label)) pov = 'second';
      else if (/第一人称/.test(label)) pov = 'first';
      else if (/全知/.test(label)) pov = 'third_omniscient';
      else pov = 'third_limited';
    }
    if (m.radioGroup === '叙事重心' || /叙事重心/.test(m.name)) {
      if (/群像/.test(label)) focus = 'ensemble';
      else if (/漂浮/.test(label)) focus = 'floating';
      else if (/\{\{protagonist\}\}|主角/.test(m.name)) focus = 'protagonist';
      else if (/\{\{companion\}\}|为镜/.test(m.name)) focus = 'companion';
    }
    if (m.radioGroup === '抢话模式' || /抢话/.test(m.name)) {
      if (/不抢话/.test(label)) agencyMode = 'strict_no_godmoding';
      else if (/轻度抢话/.test(label)) agencyMode = 'light_polish';
      else if (/完全扮演|小说流/.test(label)) agencyMode = 'full_novel_flow';
    }
    if (m.radioGroup === '字数尺幅' || /字数/.test(m.name)) {
      const range = m.content.match(/(\d{3,4})\s*(?:至|-|～|~)\s*(\d{3,4})\s*(?:汉字|字)/);
      if (range) {
        targetMinChars = Number(range[1]);
        targetMaxChars = Number(range[2]);
      } else {
        const minM = m.content.match(/(?:不少于|至少|≥|>=)\s*(\d{3,4})\s*(?:汉字|字)/);
        if (minM) {
          targetMinChars = Number(minM[1]);
          targetMaxChars = undefined;
        }
      }
    }
    if (m.radioGroup === '叙事节奏') {
      const r = m.name.match(/[：:](.+)$/);
      if (r) pacingHint = r[1].replace(/（默认开）/, '').trim();
    }
    if (m.radioGroup === '总体氛围') {
      const r = m.name.match(/[：:](.+)$/);
      if (r) atmosphereHint = r[1].replace(/（默认开）/, '').trim();
    }
  }

  return {
    pov,
    focus,
    agencyMode,
    targetMinChars,
    targetMaxChars,
    proseFormatHint: '以连贯中文小说散文行文，不输出列表、菜单、XML 控制标签或出戏旁白',
    pacingHint,
    atmosphereHint,
  };
}

export class StPresetValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StPresetValidationError';
  }
}

export function validateStPresetRaw(rawJson: unknown): StPresetRaw {
  if (!rawJson || typeof rawJson !== 'object' || Array.isArray(rawJson)) {
    throw new StPresetValidationError('ST 预设文件必须是 JSON 对象');
  }
  const st = rawJson as StPresetRaw;
  if (!Array.isArray(st.prompts) || st.prompts.length === 0) {
    throw new StPresetValidationError('ST 预设缺少有效的 prompts 数组（不能为空）');
  }
  if (!Array.isArray(st.prompt_order) || st.prompt_order.length === 0) {
    throw new StPresetValidationError('ST 预设缺少有效的 prompt_order 排序清单');
  }
  const orderList =
    st.prompt_order.find((o) => o?.character_id === 100001)?.order ||
    st.prompt_order.find((o) => Array.isArray(o?.order) && o.order.length > 0)?.order ||
    [];
  if (!Array.isArray(orderList) || orderList.length === 0) {
    throw new StPresetValidationError('ST 预设的 prompt_order 中未包含任何有效条目');
  }
  return st;
}

/**
 * SillyTavern 预设 JSON 栈平衡无损导入器（P2.3 重写版）：
 * 1. 使用栈平衡大括号解析器彻底根治 `{{setvar::...{{user}}...}}` 截断脏宏；
 * 2. 统一保留动态 `{{protagonist}}` / `{{companion}}` 占位符，绝不静态硬编码具体作品人名；
 * 3. 所有静态导演/心理洞察模块正确归位 `cacheTier: 'cold'`（`layer: 'dramaPrinciples'`），仅真随机熵源入热区；
 * 4. 自动提炼结构化 `spec: NarrativeSpec`，输出标准 NarrativeProfile v2 文档。
 */
export function importSillyTavernPreset(params: {
  rawJson: unknown;
  id: string;
  name: string;
  /** 仅留向后兼容签名，v2 改用运行时动态 {{protagonist}} 插值不再硬编码 */
  protagonistName?: string;
  excludeIdentifiers?: string[];
  excludeNamePatterns?: RegExp[];
}): PresetDocument {
  const st = validateStPresetRaw(params.rawJson);
  const excludeIdSet = new Set(params.excludeIdentifiers || []);
  const excludeNames = params.excludeNamePatterns || [];
  const promptMap = new Map<string, StPromptItem>();
  for (const p of st.prompts || []) {
    if (p?.identifier) promptMap.set(p.identifier, p);
  }

  const orderList =
    (st.prompt_order || []).find((o) => o.character_id === 100001)?.order ||
    (st.prompt_order || []).find((o) => Array.isArray(o?.order) && o.order.length > 0)?.order ||
    [];

  let currentGroup = '通用核心';
  const modules: PresetModule[] = [];
  let seq = 0;

  for (const item of orderList) {
    if (excludeIdSet.has(item.identifier)) continue;
    const p = promptMap.get(item.identifier);
    if (!p || p.marker) continue;
    const rawName = (p.name || '').trim();
    if (!rawName) continue;

    // 捕捉装饰性分组头
    const groupHeader = rawName.match(/^╭──\s*✧\s*(.+?)\s*✧\s*──╮$/);
    if (groupHeader) {
      currentGroup = groupHeader[1].trim();
      continue;
    }
    if (SKIP_NAME_PATTERNS.some((re) => re.test(rawName))) continue;
    if (excludeNames.some((re) => re.test(rawName))) continue;

    const cleanedContent = cleanStMacros(p.content || '');
    if (cleanedContent.length < 8) continue;

    const displayName = cleanModuleName(rawName);

    // 识别单选组（如「文风（单选）：权谋白描」）
    const radioMatch = displayName.match(/^(.+?)（单选）[：:](.+)$/);
    const kind: 'toggle' | 'radio' = radioMatch ? 'radio' : 'toggle';
    const radioGroup = radioMatch ? radioMatch[1].trim() : undefined;

    const targetAgent = classifyTargetAgent(displayName, currentGroup, cleanedContent);
    const isHot = isTrueHotEntropy(displayName, cleanedContent);
    const cacheTier: 'cold' | 'hot' = isHot ? 'hot' : 'cold';
    const layer = classifyPresetLayer(targetAgent, isHot);

    seq += 1;
    modules.push({
      id: `mod_${seq}_${item.identifier.slice(0, 8)}`,
      name: displayName,
      group: currentGroup,
      kind,
      radioGroup,
      enabled: Boolean(item.enabled),
      targetAgent,
      cacheTier,
      layer,
      order: seq * 10,
      content: cleanedContent,
      sourceIdentifier: item.identifier,
    });
  }

  if (modules.length === 0) {
    throw new StPresetValidationError('未能从 ST 预设中解析出任何有效模块（请确认包含非空 prompts 与 prompt_order）');
  }

  const spec = extractSpecFromModules(modules);

  return {
    schemaVersion: 2,
    id: params.id,
    name: params.name,
    description: `栈平衡解析导入并归位 NarrativeProfile v2 四层架构（共 ${modules.length} 模块：全部静态导演/笔法模块归位 L0 极冷，动态占位符跨卡通用）`,
    sourceFormat: 'sillytavern_import',
    updatedAt: Date.now(),
    spec,
    modules,
  };
}
