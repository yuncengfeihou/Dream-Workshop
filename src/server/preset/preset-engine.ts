import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type {
  NarrativeSpec,
  PresetDocument,
  PresetModule,
  PresetPlacement,
  PresetTargetAgent,
  TextTransformRule,
} from '../../shared/types.js';
import { PRESETS_DIR } from '../config.js';
import { escapeXmlAttr, wrapXmlSection } from '../llm/retrieval.js';

export const DEFAULT_NATIVE_PRESET_ID = 'dreamforge-native';
export const PRESET_SCHEMA_VERSION = 3;

export interface PresetInterpolationVars {
  protagonist?: string;
  companion?: string;
  targetMinCharsOverride?: number;
  targetMaxCharsOverride?: number;
}

export interface CompiledAgentPreset {
  beforeHistoryText: string;
  afterHistoryText: string;
  postActionText: string;
  thinkingChecks: string[];
  activeCount: number;
  targetMinChars: number;
  targetMaxChars?: number;
  spec?: NarrativeSpec;
}

export class PresetImportValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PresetImportValidationError';
  }
}

const PresetTargetAgentSchema = z.enum(['director', 'writer', 'options', 'critic']);
const PresetPlacementSchema = z.enum(['before_history', 'after_history', 'post_action']);

const ImportedTextRuleSchema = z.object({
  id: z.string().trim().min(1, '文本规则 id 不能为空'),
  name: z.string().trim().min(1, '文本规则 name 不能为空'),
  enabled: z.boolean(),
  scope: z.enum(['on_store', 'for_prompt', 'for_display']),
  pattern: z.string().min(1, '文本规则 pattern 不能为空'),
  flags: z.string().optional(),
  replacement: z.string().optional(),
  component: z
    .enum(['scene_banner', 'system_callout', 'info_card', 'chat_bubble', 'letter', 'collapsible', 'sandbox_html'])
    .optional(),
  componentConfig: z
    .object({
      titleTemplate: z.string().optional(),
      subtitleTemplate: z.string().optional(),
      speakerTemplate: z.string().optional(),
      bodyTemplate: z.string().optional(),
      line1Template: z.string().optional(),
      line2Template: z.string().optional(),
      htmlTemplate: z.string().optional(),
      markdownFallback: z.string().optional(),
    })
    .optional(),
  order: z.number().finite().default(100),
  source: z.enum(['global', 'preset', 'worldpack']).optional(),
});

const ImportedSpecSchema = z
  .object({
    targetMinChars: z.number().finite().min(50, 'targetMinChars 至少为 50').max(50000, 'targetMinChars 过高'),
    targetMaxChars: z.number().finite().min(50).max(100000).optional(),
  })
  .refine(
    (s) => s.targetMaxChars === undefined || s.targetMaxChars >= s.targetMinChars,
    'targetMaxChars 不得小于 targetMinChars',
  );

const ImportedModuleSchema = z.object({
  id: z.string().trim().min(1, '模块 id 不能为空'),
  name: z.string().trim().min(1, '模块名称不能为空'),
  group: z.string().trim().min(1, '模块分组不能为空').default('自定义模块'),
  kind: z.enum(['toggle', 'radio']),
  radioGroup: z.string().trim().min(1).optional(),
  enabled: z.boolean(),
  targetAgent: PresetTargetAgentSchema,
  placement: PresetPlacementSchema,
  thinkingCheck: z.string().trim().max(240, 'thinkingCheck 最长 240 字').optional(),
  order: z.number().finite(),
  content: z.string(),
  sourceIdentifier: z.string().optional(),
});

export const ImportedPresetDocumentSchema = z.object({
  schemaVersion: z.number().int().min(3, '仅支持 schemaVersion >= 3 的造梦工坊原生预设 JSON').optional(),
  id: z.string().trim().min(1).optional(),
  name: z.string().trim().min(1, '预设名称不能为空'),
  description: z.string().default(''),
  sourceFormat: z.literal('dreamforge').optional(),
  updatedAt: z.number().finite().optional(),
  spec: ImportedSpecSchema.optional(),
  textRules: z.array(ImportedTextRuleSchema).optional(),
  modules: z.array(ImportedModuleSchema).min(1, '预设至少需包含 1 条模块'),
});

const DEFAULT_FALLBACK_THINKING_CHECKS = [
  '紧扣本轮玩家行动、当下时空地点与在场人物立场',
  '严守世界公理与信息差防火墙，绝不跨视角读心或提前泄露未揭示信息',
  '保持自然叙事质感与结尾留白交权，不输出任何状态标签或面板数据',
];

export function interpolatePresetText(text: string, vars?: PresetInterpolationVars): string {
  const protagonist = vars?.protagonist?.trim() || '主角';
  const hasCompanion = Boolean(vars?.companion?.trim());
  const companion = vars?.companion?.trim() || '重要互动角色';
  let result = text;
  if (!hasCompanion) {
    result = result.replace(/即便是亲近的\s*\{\{(?:companion|char)\}\}/gi, '即便是亲近之人');
  }
  return result.replace(/\{\{(protagonist|user|companion|char)\}\}/gi, (_match, key: string) => {
    const lower = key.toLowerCase();
    return lower === 'protagonist' || lower === 'user' ? protagonist : companion;
  });
}

function normalizeSpec(rawSpec: unknown): NarrativeSpec | undefined {
  if (!rawSpec || typeof rawSpec !== 'object') return undefined;
  const obj = rawSpec as Record<string, unknown>;
  const rawMin = Number(obj.targetMinChars);
  const targetMinChars = Number.isFinite(rawMin) && rawMin > 0 ? Math.max(50, Math.round(rawMin)) : 2200;
  const rawMax = obj.targetMaxChars;
  const parsedMax =
    rawMax !== undefined && rawMax !== null && rawMax !== '' && Number.isFinite(Number(rawMax)) && Number(rawMax) > 0
      ? Math.max(targetMinChars, Math.round(Number(rawMax)))
      : undefined;
  return parsedMax !== undefined ? { targetMinChars, targetMaxChars: parsedMax } : { targetMinChars };
}

function normalizeTargetAgent(raw: unknown): PresetTargetAgent {
  if (raw === 'director' || raw === 'writer' || raw === 'options' || raw === 'critic') return raw;
  return 'writer';
}

function normalizePlacement(rawMod: Record<string, unknown>): PresetPlacement {
  if (rawMod.placement === 'before_history' || rawMod.placement === 'after_history' || rawMod.placement === 'post_action') {
    return rawMod.placement;
  }
  // 内存平滑兼容历史 v2 JSON 文件：旧 cacheTier='hot' 归入 after_history，其余归入 before_history
  return rawMod.cacheTier === 'hot' ? 'after_history' : 'before_history';
}

/**
 * 内存归一化读取磁盘预设（平滑兼容历史 v2 JSON 文件：自动归一化 placement、剥除废弃 layer/cacheTier 与旧 spec 死字段）
 */
export function normalizePresetDocument(raw: unknown): PresetDocument | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.id !== 'string' || !obj.id.trim() || !Array.isArray(obj.modules)) return null;

  const seenIds = new Set<string>();
  const modules: PresetModule[] = [];
  for (let i = 0; i < obj.modules.length; i += 1) {
    const item = obj.modules[i];
    if (!item || typeof item !== 'object') continue;
    const m = item as Record<string, unknown>;
    let modId = typeof m.id === 'string' && m.id.trim() ? m.id.trim() : `mod_${i + 1}`;
    while (seenIds.has(modId)) {
      modId = `${modId}_${i + 1}`;
    }
    seenIds.add(modId);

    const kind: 'toggle' | 'radio' = m.kind === 'radio' ? 'radio' : 'toggle';
    const radioGroup =
      kind === 'radio' && typeof m.radioGroup === 'string' && m.radioGroup.trim()
        ? m.radioGroup.trim()
        : undefined;
    const thinkingCheck =
      typeof m.thinkingCheck === 'string' && m.thinkingCheck.trim() ? m.thinkingCheck.trim() : undefined;
    const sourceIdentifier =
      typeof m.sourceIdentifier === 'string' && m.sourceIdentifier.trim() ? m.sourceIdentifier.trim() : undefined;

    modules.push({
      id: modId,
      name: typeof m.name === 'string' && m.name.trim() ? m.name.trim() : `未命名模块 ${i + 1}`,
      group: typeof m.group === 'string' && m.group.trim() ? m.group.trim() : '自定义模块',
      kind,
      ...(radioGroup ? { radioGroup } : {}),
      enabled: Boolean(m.enabled),
      targetAgent: normalizeTargetAgent(m.targetAgent),
      placement: normalizePlacement(m),
      ...(thinkingCheck ? { thinkingCheck } : {}),
      order: Number.isFinite(Number(m.order)) ? Number(m.order) : (i + 1) * 10,
      content: typeof m.content === 'string' ? m.content : '',
      ...(sourceIdentifier ? { sourceIdentifier } : {}),
    });
  }

  const spec = normalizeSpec(obj.spec);
  const textRules = Array.isArray(obj.textRules) ? (obj.textRules as TextTransformRule[]) : undefined;

  return {
    schemaVersion: PRESET_SCHEMA_VERSION,
    id: obj.id.trim(),
    name: typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : obj.id.trim(),
    description: typeof obj.description === 'string' ? obj.description : '',
    sourceFormat: 'dreamforge',
    updatedAt: Number.isFinite(Number(obj.updatedAt)) ? Number(obj.updatedAt) : Date.now(),
    ...(spec ? { spec } : {}),
    ...(textRules ? { textRules } : {}),
    modules,
  };
}

/**
 * 严格 Zod 校验并构造可落盘的造梦工坊原生 v3 PresetDocument（用于 POST /api/presets/import）
 */
export function parseImportedNativePreset(
  rawJson: unknown,
  options?: { id?: string; name?: string },
): PresetDocument {
  if (!rawJson || typeof rawJson !== 'object' || Array.isArray(rawJson)) {
    throw new PresetImportValidationError('导入失败：JSON 根节点必须是对象');
  }
  const probe = rawJson as Record<string, unknown>;
  if (Array.isArray(probe.prompts) && !Array.isArray(probe.modules)) {
    throw new PresetImportValidationError(
      '检测到 SillyTavern 原生预设结构：主程序仅支持造梦工坊原生 PresetDocument v3 JSON 导入，请先将其语义转换为原生预设 JSON 后再导入',
    );
  }
  if ('schemaVersion' in probe && typeof probe.schemaVersion === 'number' && probe.schemaVersion < 3) {
    throw new PresetImportValidationError(
      `不支持直接导入旧版 schemaVersion=${probe.schemaVersion} 预设，请升级为 schemaVersion=3 原生格式后导入`,
    );
  }

  const candidate = {
    ...probe,
    ...(options?.name?.trim() ? { name: options.name.trim() } : {}),
  };
  const parsed = ImportedPresetDocumentSchema.safeParse(candidate);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    const loc = first?.path?.length ? `${first.path.join('.')}: ` : '';
    throw new PresetImportValidationError(`预设 JSON 校验失败（${loc}${first?.message || '格式不符合规范'}）`);
  }

  const data = parsed.data;
  const idSet = new Set<string>();
  const radioWinner = new Set<string>();
  const modules: PresetModule[] = [];

  for (const m of data.modules) {
    if (idSet.has(m.id)) {
      throw new PresetImportValidationError(`预设 JSON 校验失败：存在重复模块 id「${m.id}」`);
    }
    idSet.add(m.id);
    let enabled = m.enabled;
    const radioGroup = m.kind === 'radio' ? m.radioGroup?.trim() || undefined : undefined;
    if (m.kind === 'radio' && radioGroup && enabled) {
      if (radioWinner.has(radioGroup)) {
        enabled = false;
      } else {
        radioWinner.add(radioGroup);
      }
    }
    modules.push({
      id: m.id,
      name: m.name,
      group: m.group,
      kind: m.kind,
      ...(radioGroup ? { radioGroup } : {}),
      enabled,
      targetAgent: m.targetAgent,
      placement: m.placement,
      ...(m.thinkingCheck ? { thinkingCheck: m.thinkingCheck } : {}),
      order: m.order,
      content: m.content,
      ...(m.sourceIdentifier ? { sourceIdentifier: m.sourceIdentifier } : {}),
    });
  }

  return {
    schemaVersion: PRESET_SCHEMA_VERSION,
    id: options?.id?.trim() || `preset_${crypto.randomBytes(4).toString('hex')}`,
    name: options?.name?.trim() || data.name,
    description: data.description || '',
    sourceFormat: 'dreamforge',
    updatedAt: Date.now(),
    ...(data.spec
      ? {
          spec: {
            targetMinChars: Math.round(data.spec.targetMinChars),
            ...(data.spec.targetMaxChars !== undefined
              ? { targetMaxChars: Math.round(data.spec.targetMaxChars) }
              : {}),
          },
        }
      : {}),
    ...(data.textRules ? { textRules: data.textRules as TextTransformRule[] } : {}),
    modules,
  };
}

function compileLengthSpecBlock(spec: NarrativeSpec, vars?: PresetInterpolationVars): string {
  const effectiveMin = vars?.targetMinCharsOverride ?? spec.targetMinChars;
  const effectiveMax =
    vars && 'targetMaxCharsOverride' in vars ? vars.targetMaxCharsOverride : spec.targetMaxChars;
  const line =
    effectiveMax && effectiveMax > effectiveMin
      ? `- 目标篇幅：约 ${effectiveMin}–${effectiveMax} 汉字，以实景细节与人物互动自然成篇，不注水亦不草草收束。`
      : effectiveMax && effectiveMax <= effectiveMin
        ? `- 目标篇幅：约 ${effectiveMin}–${effectiveMax} 汉字。`
        : `- 目标篇幅：不少于 ${effectiveMin} 汉字（上不封顶），靠扎实场景推进与多轮实景互动自然写厚，绝不靠空洞写景或长篇独白凑字。`;
  return wrapXmlSection('narrative_spec', interpolatePresetText(line, vars));
}

function expandHotRandomMacros(text: string): string {
  return text
    .replace(/\{\{roll:1d(\d+)\}\}/gi, (_match, maxStr) => {
      const max = Math.max(2, Number(maxStr) || 100);
      return String(1 + Math.floor(Math.random() * max));
    })
    .replace(/\{\{random::([^}]+)\}\}/gi, (_match, choicesStr) => {
      const items = String(choicesStr).split('::').filter(Boolean);
      return items.length > 0 ? items[Math.floor(Math.random() * items.length)] : '';
    });
}

/**
 * 构建 100% 跨题材通用、零作品硬编码、三段去固化模块化的「造梦工坊原生写作预设 v3」
 */
export function buildDefaultNativePreset(): PresetDocument {
  const modules: PresetModule[] = [
    // ==================== 一、基础写作规则（before_history · 每轮固定生效，稳吃前缀缓存） ====================

    // ----- 分组 1：基础写作设定（人称、描写重心、抢话程度与输入理解） -----
    {
      id: 'native_pov_first',
      name: '第一人称（“我”）',
      group: '基础写作设定',
      kind: 'radio',
      radioGroup: '人称视角',
      enabled: false,
      targetAgent: 'writer',
      placement: 'before_history',
      order: 10,
      content:
        '以第一人称（“我”）叙述，所有见闻、判断与感官印象严格收束在 {{protagonist}} 当下的主观视野与认知边界之内。',
    },
    {
      id: 'native_pov_second',
      name: '第二人称（“你”）',
      group: '基础写作设定',
      kind: 'radio',
      radioGroup: '人称视角',
      enabled: true,
      targetAgent: 'writer',
      placement: 'before_history',
      order: 20,
      content:
        '以第二人称叙述（称呼 {{protagonist}} 为“你”，其余人物使用姓名或“他/她”），镜头与感官严格贴合当下可感范围。',
    },
    {
      id: 'native_pov_third_limited',
      name: '第三人称（有限视角）',
      group: '基础写作设定',
      kind: 'radio',
      radioGroup: '人称视角',
      enabled: false,
      targetAgent: 'writer',
      placement: 'before_history',
      order: 30,
      content:
        '以第三人称限知视角叙述（全员使用姓名或“他/她”称呼），紧贴当前焦点人物的感知边界，绝不跨视角读心。',
    },
    {
      id: 'native_pov_third_omniscient',
      name: '第三人称（上帝视角）',
      group: '基础写作设定',
      kind: 'radio',
      radioGroup: '人称视角',
      enabled: false,
      targetAgent: 'writer',
      placement: 'before_history',
      order: 40,
      content:
        '以第三人称全知视角叙述，可克制切换多方镜头呈现群像局势、隐性利害与暗涌潜台词，但角色在场知情仍须严守信息差。',
    },
    {
      id: 'native_focus_floating',
      name: '随剧情焦点自然切换',
      group: '基础写作设定',
      kind: 'radio',
      radioGroup: '描写重心',
      enabled: true,
      targetAgent: 'writer',
      placement: 'before_history',
      order: 50,
      content: '镜头随戏剧张力自由游走，哪里戏眼最亮、博弈或情绪最紧绷，笔墨便自然落向何处。',
    },
    {
      id: 'native_focus_protagonist',
      name: '始终贴近主角视角',
      group: '基础写作设定',
      kind: 'radio',
      radioGroup: '描写重心',
      enabled: false,
      targetAgent: 'writer',
      placement: 'before_history',
      order: 60,
      content: '镜头始终紧贴 {{protagonist}} 的处境、感官细节与现实判断展开，通过其视角折射外界变动。',
    },
    {
      id: 'native_focus_companion',
      name: '侧重描写搭档与对手戏',
      group: '基础写作设定',
      kind: 'radio',
      radioGroup: '描写重心',
      enabled: false,
      targetAgent: 'writer',
      placement: 'before_history',
      order: 70,
      content: '镜头重点锚定 {{companion}} 及对手戏角色的微表情、举止停顿与暗流反应，细致描摹其立场与情绪纹理。',
    },
    {
      id: 'native_focus_ensemble',
      name: '多角色群像均衡描写',
      group: '基础写作设定',
      kind: 'radio',
      radioGroup: '描写重心',
      enabled: false,
      targetAgent: 'writer',
      placement: 'before_history',
      order: 80,
      content: '镜头平等照拂在场各位关键角色，清晰勾勒多方立场交锋与群像关系网中的张力起伏。',
    },
    {
      id: 'native_agency_strict',
      name: '严格不抢话（只写外界与他人的反应）',
      group: '基础写作设定',
      kind: 'radio',
      radioGroup: '抢话 / 代笔程度',
      enabled: false,
      targetAgent: 'writer',
      placement: 'before_history',
      order: 90,
      content:
        '严格不抢话：绝不替 {{protagonist}} 开口说话、代做决定或虚构大段内心独白，仅将玩家输入视为既成事实，专注刻画外界环境与他人的真实回响。',
    },
    {
      id: 'native_agency_light',
      name: '轻度润色续写（保留你的决策权）',
      group: '基础写作设定',
      kind: 'radio',
      radioGroup: '抢话 / 代笔程度',
      enabled: false,
      targetAgent: 'writer',
      placement: 'before_history',
      order: 100,
      content:
        '轻度润色续写：保留玩家输入原意自然融入开篇，可补充贴合人设的微动作与简短应答，但绝不代做关键表态、战略拍板或不可逆决定。',
    },
    {
      id: 'native_agency_novel',
      name: '完整小说流（关键抉择前交回给你）',
      group: '基础写作设定',
      kind: 'radio',
      radioGroup: '抢话 / 代笔程度',
      enabled: true,
      targetAgent: 'writer',
      placement: 'before_history',
      order: 110,
      content:
        '完全小说流：将包括 {{protagonist}} 在内的全员视作完整文学人物自然书写对话、细节与连续交互，但在涉及核心表态、重要抉择或局势分岔点前自然收束交权给玩家。',
    },
    {
      id: 'native_intake_expand',
      name: '润色扩写融入正文（不原句复读）',
      group: '基础写作设定',
      kind: 'radio',
      radioGroup: '如何承接你的输入',
      enabled: true,
      targetAgent: 'writer',
      placement: 'before_history',
      order: 120,
      content:
        '自然转扩玩家输入：将玩家给出的简短意图或台词化作具体动作、语气与场景细节融入叙事，严禁机械照抄或把玩家原话原封不动复读一遍。',
    },
    {
      id: 'native_intake_echo',
      name: '跳过复述，直接写外界反应',
      group: '基础写作设定',
      kind: 'radio',
      radioGroup: '如何承接你的输入',
      enabled: false,
      targetAgent: 'writer',
      placement: 'before_history',
      order: 130,
      content:
        '直接承接回响：把玩家输入当作刚刚落地的既定动作或发言，不重复演绎玩家动作本身，直接从在场他人的表情变化、接话反击与局势连锁反应切入。',
    },
    {
      id: 'native_input_dialogue_boundary',
      name: '区分台词与心里话（只有引号内容算说出口）',
      group: '基础写作设定',
      kind: 'toggle',
      enabled: true,
      targetAgent: 'writer',
      placement: 'before_history',
      order: 135,
      content:
        '解析玩家输入时，只有双引号（“” / ""）内的内容，以及明确写明“某某说/问/开口……”的语句才视为角色说出口的台词；无引号的心理盘算、动作描述或剧情安排一律属于内省与动作，绝不让其他角色当作听见了并直接接话。',
    },

    // ----- 分组 2：文风与排版 -----
    {
      id: 'native_style_crisp',
      name: '克制白描 · 干净利落',
      group: '文风与排版',
      kind: 'radio',
      radioGroup: '主文风',
      enabled: true,
      targetAgent: 'writer',
      placement: 'before_history',
      order: 150,
      content: `行文干净平白、克制锋利、零阅读摩擦：把人物心机、情感与局势落在具体器物、实务细节、利害盘算与动作停顿上，借务实反差自然带出冷幽默，绝不端架子念散文或堆砌华丽形容词。
微范例：“账册最后一页少了个角。”他没抬头，指腹在纸边碾了碾，“虫蛀的，还是谁手快？”`,
    },
    {
      id: 'native_style_cinematic',
      name: '电影镜头 · 氛围沉浸',
      group: '文风与排版',
      kind: 'radio',
      radioGroup: '主文风',
      enabled: false,
      targetAgent: 'writer',
      placement: 'before_history',
      order: 160,
      content: `以电影镜头与感官质感推动叙事：善用光线明暗、环境声响、空间距离与微表情留白烘托情绪张力，长短句错落有致，注重空间纵深与余韵。
微范例：雨点砸在窗棂上，隔断了走廊尽头的脚步声。灯影晃过桌面，把两人的影子压进同一片暗处。`,
    },
    {
      id: 'native_style_slice_of_life',
      name: '细腻日常 · 烟火生活感',
      group: '文风与排版',
      kind: 'radio',
      radioGroup: '主文风',
      enabled: false,
      targetAgent: 'writer',
      placement: 'before_history',
      order: 170,
      content: `重人间烟火与日常温度：从食物香气、器物磨损、随口拌嘴与不经意的小关照里透出人物羁绊，松弛自然、接地气，不强行拔高情绪或渲染苦大仇深。
微范例：热汤刚端上桌，白气糊了半边窗玻璃。她顺手把瓷勺推过来，嘴上却念叨着下次别再这么晚回。`,
    },
    {
      id: 'native_style_noir',
      name: '冷峻硬派 · 悬疑压迫感',
      group: '文风与排版',
      kind: 'radio',
      radioGroup: '主文风',
      enabled: false,
      targetAgent: 'writer',
      placement: 'before_history',
      order: 180,
      content: `冷峻、紧凑、信息密度高：多用短促直白的动词与冷色调白描，把猜忌、试探与迫近的风险藏在未说出口的半句话与反常细节里，保持紧绷压迫感。
微范例：门锁没有撬痕，茶水却早已凉透。有人来过，拿走了想要的东西，还顺手替主人关严了门。`,
    },
    {
      id: 'native_craft_dialogue_rhythm',
      name: '简短自然对话（少用“某某说：”）',
      group: '文风与排版',
      kind: 'toggle',
      enabled: true,
      targetAgent: 'writer',
      placement: 'before_history',
      thinkingCheck: '核查台词是否简短有来有往，大部分对话直接引号起句或短动作加逗号衔接，避免连续冒号播音腔',
      order: 190,
      content:
        '人物台词简练鲜活、有来有往（单句中位约 13 字左右，整体对话占比约 30%–45%），严禁单人连说百字汇报体独白；75% 以上台词优先直接引号起句或用极短动作加逗号衔接，避免连续“某某说道：”的冒号播音腔，并用动作、沉默与环境质感撑起潜台词。',
    },
    {
      id: 'native_craft_prose_format',
      name: '纯小说正文排版（禁列表、标题与旁白）',
      group: '文风与排版',
      kind: 'toggle',
      enabled: true,
      targetAgent: 'writer',
      placement: 'before_history',
      order: 200,
      content:
        '以连贯自然的小说散文行文，不同人物开口对话另起一段；不输出项目列表、章节大标题、选项菜单、括号动作标注或出戏旁白。',
    },
    {
      id: 'native_craft_show_dont_tell',
      name: '用细节表现情绪（不直接贴性格标签）',
      group: '文风与排版',
      kind: 'toggle',
      enabled: true,
      targetAgent: 'writer',
      placement: 'before_history',
      order: 210,
      content:
        '只写人物具体做了什么、说了什么、环境如何响应，绝不用旁白替人物贴上“她很谨慎”“他很温柔”这类结论标签；第一感官永远先于抽象定性。',
    },
    {
      id: 'native_craft_natural_voice',
      name: '自然白话与活人感（去翻译腔、说书腔）',
      group: '文风与排版',
      kind: 'toggle',
      enabled: true,
      targetAgent: 'writer',
      placement: 'before_history',
      order: 215,
      content:
        '以干净利落的自然中文行文：观察保持直觉与生活感（写具体痛感与反应而非解剖式报菜名），心理活动直接融入行文、省去生硬的“他想到/感觉到”；避开欧化翻译腔、旧章回说书口吻（如“只当是”“偏生”）以及非人设自带的地域儿化音；同一个小物件不在镜头前连续霸占两轮以上。',
    },
    {
      id: 'native_craft_bilingual_gloss',
      name: '外语与方言自动加括号翻译',
      group: '文风与排版',
      kind: 'toggle',
      enabled: false,
      targetAgent: 'writer',
      placement: 'before_history',
      order: 220,
      content:
        '正文中若因角色设定、背景或口癖出现非简体中文内容（如外语、粤语、方言或生僻古语），紧跟在原句或原词后方用中文括号（）附上自然贴合语境的简体中文翻译。',
    },

    // ----- 分组 3：节奏、氛围与关系 -----
    {
      id: 'native_pacing_slow',
      name: '慢速细腻（细写当下这一幕）',
      group: '节奏、氛围与关系',
      kind: 'radio',
      radioGroup: '剧情推进节奏',
      enabled: false,
      targetAgent: 'writer',
      placement: 'before_history',
      order: 230,
      content: '放慢叙事时间流速，充分展开当下这一幕的对话交锋、细节层次与情绪拉扯，不急于跳过场景。',
    },
    {
      id: 'native_pacing_balanced',
      name: '张弛有度（重戏细写、过场简写）',
      group: '节奏、氛围与关系',
      kind: 'radio',
      radioGroup: '剧情推进节奏',
      enabled: true,
      targetAgent: 'writer',
      placement: 'before_history',
      order: 240,
      content: '叙事节奏张弛有度：重头戏与关键交锋写实写透，日常过渡与赶路过场简练利落，不拖沓亦不跳跃断层。',
    },
    {
      id: 'native_pacing_brisk',
      name: '明快推进（快速进入下一事件）',
      group: '节奏、氛围与关系',
      kind: 'radio',
      radioGroup: '剧情推进节奏',
      enabled: false,
      targetAgent: 'writer',
      placement: 'before_history',
      order: 250,
      content: '保持明快的事件驱动节奏：迅速兑现行动后果并切入下一关键变局或实质性推进，减少冗余铺陈。',
    },
    {
      id: 'native_atmo_neutral',
      name: '顺应作品原本底色',
      group: '节奏、氛围与关系',
      kind: 'radio',
      radioGroup: '整体氛围基调',
      enabled: true,
      targetAgent: 'writer',
      placement: 'before_history',
      order: 260,
      content: '总体氛围严格顺应世界包既定底色与玩家当下行动意图，不额外强加冲突基调或滤镜。',
    },
    {
      id: 'native_atmo_intrigue',
      name: '暗流博弈 · 权谋试探',
      group: '节奏、氛围与关系',
      kind: 'radio',
      radioGroup: '整体氛围基调',
      enabled: false,
      targetAgent: 'writer',
      placement: 'before_history',
      order: 270,
      content: '整体浸润暗流涌动的试探与算计：表面客套礼数周全，言外之意却藏着筹码交换、试底线与各怀鬼胎。',
    },
    {
      id: 'native_atmo_bittersweet',
      name: '克制酸涩 · 情感拉扯',
      group: '节奏、氛围与关系',
      kind: 'radio',
      radioGroup: '整体氛围基调',
      enabled: false,
      targetAgent: 'writer',
      placement: 'before_history',
      order: 280,
      content: '强化克制隐忍的情感拉扯：在意却不直说，靠近又留分寸，于细微停顿与未竟之言里透出酸涩余味。',
    },
    {
      id: 'native_atmo_gritty',
      name: '冷酷现实 · 强调代价',
      group: '节奏、氛围与关系',
      kind: 'radio',
      radioGroup: '整体氛围基调',
      enabled: false,
      targetAgent: 'writer',
      placement: 'before_history',
      order: 290,
      content: '凸显现实秩序与资源代价的冷硬重量：每次选择皆有实实在在的利弊得失，不靠廉价奇迹或温情滤镜抹平阻力。',
    },
    {
      id: 'native_atmo_lighthearted',
      name: '轻松日常 · 幽默烟火',
      group: '节奏、氛围与关系',
      kind: 'radio',
      radioGroup: '整体氛围基调',
      enabled: false,
      targetAgent: 'writer',
      placement: 'before_history',
      order: 300,
      content: '保持轻松明快的日常呼吸感：善于从人物性格反差、嘴硬心软与无伤大雅的小乌龙中写出自然笑点。',
    },
    {
      id: 'native_tension_probe',
      name: '暗流试探',
      group: '节奏、氛围与关系',
      kind: 'radio',
      radioGroup: '角色关系走向',
      enabled: false,
      targetAgent: 'writer',
      placement: 'before_history',
      order: 310,
      content: '在角色对手戏中着重刻画欲言又止的试探与分寸拿捏，双方都在不动声色地掂量对方的真实意图。',
    },
    {
      id: 'native_tension_banter',
      name: '欢喜互怼',
      group: '节奏、氛围与关系',
      kind: 'radio',
      radioGroup: '角色关系走向',
      enabled: false,
      targetAgent: 'writer',
      placement: 'before_history',
      order: 320,
      content: '在熟悉角色的互动里融入机锋暗藏的互怼与拆台，嘴上不饶人却见默契与鲜活气，外人面前针锋相对、遇事时默契一致。',
    },
    {
      id: 'native_tension_fated',
      name: '克制宿命',
      group: '节奏、氛围与关系',
      kind: 'radio',
      radioGroup: '角色关系走向',
      enabled: false,
      targetAgent: 'writer',
      placement: 'before_history',
      order: 330,
      content: '在关键互动中保留克制深沉的分量感，过往承诺、旧物回响与未解因果静静压在字里行间。',
    },
    {
      id: 'native_tension_allies',
      name: '默契并肩',
      group: '节奏、氛围与关系',
      kind: 'radio',
      radioGroup: '角色关系走向',
      enabled: false,
      targetAgent: 'writer',
      placement: 'before_history',
      order: 340,
      content: '突出同伴间的信任与配合默契：无需冗长解释，一个眼神、半步补位便足以接住彼此的节奏。',
    },
    {
      id: 'native_tension_enemies',
      name: '恨海情天（对立到交心）',
      group: '节奏、氛围与关系',
      kind: 'radio',
      radioGroup: '角色关系走向',
      enabled: false,
      targetAgent: 'writer',
      placement: 'before_history',
      order: 350,
      content:
        '真切对立 → 被迫合作生出勉强敬意 → 动心引发克制与挣扎 → 危机中露怯托付。矛盾须有扎实的立场根基，绝不因一两次示好便烟消云散，每一次示弱都稀缺而有分量。',
    },
    {
      id: 'native_tension_first_crush',
      name: '情窦初开（慢热笨拙）',
      group: '节奏、氛围与关系',
      kind: 'radio',
      radioGroup: '角色关系走向',
      enabled: false,
      targetAgent: 'writer',
      placement: 'before_history',
      order: 360,
      content:
        '刻画初尝心动的慌乱与笨拙：刻意绕路偶遇、反复咀嚼对方随口说的话、对视闪躲、因一个细节雀跃或失落；节奏克制慢热，绝不油滑早熟。',
    },
    {
      id: 'native_tension_contract_love',
      name: '先婚后爱（契约生情）',
      group: '节奏、氛围与关系',
      kind: 'radio',
      radioGroup: '角色关系走向',
      enabled: false,
      targetAgent: 'writer',
      placement: 'before_history',
      order: 370,
      content:
        '始于一纸契约或利益同盟的客气相敬，在朝夕磨合、共渡外患与对外演戏中一点点生出裂痕与在意，亲近边界克制推进，从履行约定自然走向真心选择。',
    },

    // ----- 分组 4：人物性格与剧情逻辑（写作与剧情规划共享） -----
    {
      id: 'native_drama_insight',
      name: '接住你的剧情意图（不强行圆场）',
      group: '人物性格与剧情逻辑',
      kind: 'toggle',
      enabled: true,
      targetAgent: 'director',
      placement: 'before_history',
      thinkingCheck: '确认抓住了玩家输入的戏眼与刻意安排的张力，没有草率圆场或敷衍跳过',
      order: 410,
      content:
        '细读玩家输入中刻意强调与留白的细节，顺着其偏爱风味把戏眼写透，绝不把玩家刻意安排的冲突、试探或拉扯当成“需要立刻修好的麻烦”草率圆场。',
    },
    {
      id: 'native_drama_anti_compliance',
      name: '角色有独立立场（不盲从、不倒贴）',
      group: '人物性格与剧情逻辑',
      kind: 'toggle',
      enabled: true,
      targetAgent: 'director',
      placement: 'before_history',
      order: 420,
      content:
        '拒绝塑造围着 {{protagonist}} 打转的工具人或恋爱脑。每个人物都有自身的利益、骄傲、盲区与底线，{{protagonist}} 不是世界的圆心；情感深度严格匹配共同经历与事件分量，陌生/公事/对立期保持审视权衡，即便是亲近的 {{companion}}，面对不认同的妥协或外部羞辱时也保持独立性格与棱角。',
    },
    {
      id: 'native_drama_no_horny',
      name: '避免无端暧昧与说教腔',
      group: '人物性格与剧情逻辑',
      kind: 'toggle',
      enabled: true,
      targetAgent: 'director',
      placement: 'before_history',
      order: 430,
      content:
        '严禁人物在缺乏铺垫与合理契机时无端暧昧或强行发情；严禁角色沦为满口疗愈腔的心理咨询师（禁用“我理解你的感受”“我们应该好好沟通”）；允许人性真实的自私、嘴硬、戒备与悬而未决的摩擦。',
    },
    {
      id: 'native_drama_daily_boundary',
      name: '日常独处不强行刷危机和打断路人',
      group: '人物性格与剧情逻辑',
      kind: 'toggle',
      enabled: true,
      targetAgent: 'director',
      placement: 'before_history',
      order: 440,
      content:
        '叙事在主线冲突与日常喘息之间张弛交替：当 {{protagonist}} 与亲近之人处于私密独处或日常温存时，严禁凭空硬塞无端刺杀、强行闯入的打断型路人或莫名新黑手；当剧情自然切入既定冲突与对手利益链时，则按现实制约与因果如实推演，保留硬核阻力与代价。',
    },
    {
      id: 'native_drama_six_dim',
      name: '人物立体真实与防读心穿帮',
      group: '人物性格与剧情逻辑',
      kind: 'toggle',
      enabled: true,
      targetAgent: 'director',
      placement: 'before_history',
      thinkingCheck: '核查所有出场角色反应是否严格受限于其已知信息（不跨视角读心），且性格与动机连贯',
      order: 450,
      content:
        '严守视角与信息差防火墙：绝不让未在场、不知情的角色凭空读心或知晓私密认知；人物反应由稳定内核、多面性、内在矛盾、现实动机、认知盲区与经历成长共同驱动，变化藏在具体细节中而非旁白宣告。',
    },
    {
      id: 'native_drama_real_consequences',
      name: '直面冲突与真实后果（不强行洗白和解）',
      group: '人物性格与剧情逻辑',
      kind: 'toggle',
      enabled: true,
      targetAgent: 'director',
      placement: 'before_history',
      order: 460,
      content:
        '顺着人物各自的私心与既定因果往下写，不回避冲突、尖锐、难堪或幽暗的处境；绝不为了故事显得安全体面而替恶意开脱、把伤痛轻描淡写或强行撮合和解，让每一次抉择都落下真实长久的后果。',
    },
    {
      id: 'native_drama_realistic_limits',
      name: '尊重权力与金钱的现实边界',
      group: '人物性格与剧情逻辑',
      kind: 'toggle',
      enabled: true,
      targetAgent: 'director',
      placement: 'before_history',
      order: 470,
      content:
        '权力受管辖范围、程序摩擦与人情代价制约，杜绝“一句话摆平一切”的悬浮操作；金钱买不到真心、尊重与原谅，消费与行事手段严格贴合角色真实身份与经济阶层，配角亦有各自的日常事务与诉求。',
    },
    {
      id: 'native_drama_intimacy_craft',
      name: '亲密场景注重情感铺垫与质感',
      group: '人物性格与剧情逻辑',
      kind: 'toggle',
      enabled: false,
      targetAgent: 'director',
      placement: 'before_history',
      order: 480,
      content:
        '亲密戏同样享有与正剧同等精细的笔墨：重在情绪铺垫与为什么渴望彼此，而非机械动作罗列；人物固有的性格、骄傲、分寸与关系张力在亲密互动中依然延续，绝不瞬间换一个人；以真实可感的温度、呼吸、停顿与细微回应承载张力，避开廉价套话。',
    },

    // ==================== 二、每轮灵感微调（after_history · 每次生成前随机微调） ====================
    {
      id: 'native_hot_entropy',
      name: '每轮随机切入角度与情绪微调（防套路化）',
      group: '每轮随机灵感',
      kind: 'toggle',
      enabled: true,
      targetAgent: 'director',
      placement: 'after_history',
      order: 510,
      content: `本轮轻度灵感扰动（仅作破除模板化的参考，绝不生硬照搬或破坏当下氛围）：
- 切入切面：{{random::从一处细微的环境声响或光线变化起笔::从人物一个下意识的动作停顿或物件触碰起笔::从一句略带意外的岔话或反问切入::从气氛骤然安静半拍的微妙间隙切入::从某个旧物件或旧话茬勾起的短暂联想切入}}
- 情绪微调：{{random::比常规更克制保留三分，话只说七分::表面礼数或常态周全，暗里对某处细节留了心眼::带一点务实自嘲或不动声色的冷幽默::暗含一丝不易察觉的较劲或现实顾虑::顺着本心展现出一点反差感的坦率或嘴硬}}`,
    },
    {
      id: 'native_hot_random_incident',
      name: '偶尔加入贴合场景的生活小插曲',
      group: '每轮随机灵感',
      kind: 'toggle',
      enabled: false,
      targetAgent: 'director',
      placement: 'after_history',
      order: 520,
      content:
        '在合乎当下情境且不破坏私密独处或主线节奏的前提下，偶尔自然带入一件细微的生活小插曲（如忽起的风声雨点、门外经过的动静、手中器物的小状况或一句意外岔话），为画面增添自然呼吸感，绝不喧宾夺主。',
    },

    // ==================== 三、写前重点强调（post_action · 紧贴落笔前高权重纠偏） ====================
    {
      id: 'native_post_anti_ai_calibration',
      name: '禁用油腻套话与高频网文烂梗',
      group: '去 AI 味与表达纠偏',
      kind: 'toggle',
      enabled: true,
      targetAgent: 'writer',
      placement: 'post_action',
      thinkingCheck: '杜绝油腻套话、医用解剖词、总-分-总机械动作拆解与旁白越权定性',
      order: 610,
      content: `落笔硬净化校准：
- ✗ 禁用油腻套话与解剖词（嘴角勾起弧度、指节泛白、眼底掠过、眸光沉亮、微不可察、电光石火、不容置喙、像石子投入湖面、像手术刀般、胸膛震动、喉咙滚出、生理性的……）；✓ 改用朴素精准的日常动词与物件细节。
- ✗ 忌“总-分-总”机械动作拆解与旁白定性（“他陷入了沉思：先看了看门，又看了看杯子，显出几分谨慎”）；✓ 直接落笔具体动作与反应，把判断留给读者。`,
    },
    {
      id: 'native_post_no_negation_frame',
      name: '少用“不是……而是……”等 AI 句式',
      group: '去 AI 味与表达纠偏',
      kind: 'toggle',
      enabled: true,
      targetAgent: 'writer',
      placement: 'post_action',
      order: 620,
      content:
        '刻意清理 AI 高频否定对照框架：少用“不是……而是……”“没有……也没有……”“并非……只是……”以及生硬的“因为/由于”因果解说，改用正面直陈的画面、动作与利落短句推进。',
    },
    {
      id: 'native_post_no_motif_loop',
      name: '禁止反复重复同一动作或口癖',
      group: '去 AI 味与表达纠偏',
      kind: 'toggle',
      enabled: true,
      targetAgent: 'writer',
      placement: 'post_action',
      order: 630,
      content:
        '严禁跨回合反复复读同一招牌动作、固定神态或口癖（参照上方重复动作黑名单）；每轮结合当前器物、光影与站位长出新鲜自然的动作细节。',
    },
    {
      id: 'native_ending_adaptive_handoff',
      name: '自然留白，把决定权交给你',
      group: '结尾方式与写前自查',
      kind: 'radio',
      radioGroup: '每回结尾方式',
      enabled: true,
      targetAgent: 'writer',
      placement: 'post_action',
      thinkingCheck: '结尾落在具象动作、未尽对白或待拍板落子瞬间，严禁旁白总结升华或替玩家提问',
      order: 650,
      content:
        '结尾落在正在发生的具象动作、未尽余味或待 {{protagonist}} 拍板的落子瞬间；严禁用“夜还很长”“一场风波正在酝酿”“他在赌”等旁白总结收尾，也绝不抛出“你选A还是B”式菜单提问。',
    },
    {
      id: 'native_ending_action_beat',
      name: '定格在动作或话音落地的瞬间',
      group: '结尾方式与写前自查',
      kind: 'radio',
      radioGroup: '每回结尾方式',
      enabled: false,
      targetAgent: 'writer',
      placement: 'post_action',
      thinkingCheck: '结尾定格在一个干净的动作、眼神或半句落定话音上，绝不画蛇添足做总结',
      order: 660,
      content:
        '最后一句定格在一个利落的动作、视线交错或对方刚刚落地的话音上，嘎然而止留出半拍空白，绝不再补任何情绪解说或升华句。',
    },
    {
      id: 'native_ending_soft_close',
      name: '平缓收束，不强行制造悬念',
      group: '结尾方式与写前自查',
      kind: 'radio',
      radioGroup: '每回结尾方式',
      enabled: false,
      targetAgent: 'writer',
      placement: 'post_action',
      thinkingCheck: '结尾随场景气氛自然沉落留白，不刻意制造悬崖钩子也不喊口号总结',
      order: 670,
      content:
        '弱化强迫式交互悬念，让场景随环境声响、光影流转或人物神态自然沉落留韵，不强行抛出急迫问题，亦不做旁白式主题总结。',
    },
    {
      id: 'native_cot_implicit',
      name: '静默自查（推荐 · 推理模型默认）',
      group: '结尾方式与写前自查',
      kind: 'radio',
      radioGroup: '写前自查方式',
      enabled: true,
      targetAgent: 'writer',
      placement: 'post_action',
      order: 680,
      content: `落笔前在内部静默完成以下逐项自检，核验无误后直接输出纯正文（严禁将思考过程或任何思考标签打印到正文中）：
{{thinking_checklist}}`,
    },
    {
      id: 'native_cot_explicit_thoughtchain',
      name: '显示思考框自查（非推理模型按需开）',
      group: '结尾方式与写前自查',
      kind: 'radio',
      radioGroup: '写前自查方式',
      enabled: false,
      targetAgent: 'writer',
      placement: 'post_action',
      order: 690,
      content: `正式落笔前，先在回复最开头用 <Thoughtchain>...</Thoughtchain> 做极简要点自检（总计 ≤180 字，逐条核对以下清单后立即闭合 </Thoughtchain>），闭合后空一行直接输出纯净正文：
{{thinking_checklist}}`,
    },

    // ==================== 四、选项与校对（options / critic · 后台辅助） ====================
    {
      id: 'native_backend_options',
      name: '底部行动建议选项风格',
      group: '行动选项与内容校对',
      kind: 'toggle',
      enabled: true,
      targetAgent: 'options',
      placement: 'before_history',
      order: 810,
      content:
        '所有候选行动必须严格贴合 {{protagonist}} 的人设、说话腔调与当下处境，覆盖破局、关系互动、信息探查、借势应对与节奏推进等差异化维度；不擅自触发消耗受保护资源的付费技能，不编造违背世界观与边界的 OOC 选项。',
    },
    {
      id: 'native_backend_critic',
      name: '成文终审校对标准（最小改动修穿帮）',
      group: '行动选项与内容校对',
      kind: 'toggle',
      enabled: true,
      targetAgent: 'critic',
      placement: 'before_history',
      order: 820,
      content:
        '最小侵入式修复世界观硬红线、信息差穿帮、未授权扣分与违禁词问题；完整保留原段落节奏、文风质感、人称与字数，绝不输出任何思维链标签或额外说明。',
    },
  ];

  return {
    schemaVersion: PRESET_SCHEMA_VERSION,
    id: DEFAULT_NATIVE_PRESET_ID,
    name: '造梦工坊 · 通用写作预设 v3',
    description:
      '跨题材通用写作预设：包含人称视角、抢话程度、文风排版、人物逻辑、每轮随机灵感、写前去 AI 味纠偏与结尾控制，支持单选全关交由作品设定决定。',
    sourceFormat: 'dreamforge',
    updatedAt: Date.now(),
    spec: {
      targetMinChars: 2200,
    },
    modules,
  };
}

export class PresetEngine {
  constructor(private readonly dir = PRESETS_DIR) {
    fs.mkdirSync(this.dir, { recursive: true });
  }

  private filePath(id: string): string {
    const safe = id.replace(/[^a-zA-Z0-9_\-\u4e00-\u9fa5]/g, '_');
    return path.join(this.dir, `${safe}.preset.json`);
  }

  public save(preset: PresetDocument): PresetDocument {
    const normalized = normalizePresetDocument(preset);
    if (!normalized) {
      throw new Error(`Invalid preset document: ${preset?.id}`);
    }
    normalized.schemaVersion = PRESET_SCHEMA_VERSION;
    normalized.sourceFormat = 'dreamforge';
    normalized.updatedAt = Date.now();
    const fp = this.filePath(normalized.id);
    const tmp = `${fp}.${process.pid}.${Date.now()}.tmp`;
    try {
      fs.writeFileSync(tmp, JSON.stringify(normalized, null, 2), 'utf8');
      fs.renameSync(tmp, fp);
    } catch (err) {
      try {
        if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
      } catch {
        // ignore cleanup failure
      }
      throw err;
    }
    return normalized;
  }

  public get(id: string): PresetDocument | null {
    const fp = this.filePath(id);
    if (!fs.existsSync(fp)) return null;
    try {
      const parsed = JSON.parse(fs.readFileSync(fp, 'utf8'));
      const normalized = normalizePresetDocument(parsed);
      if (!normalized) {
        console.warn(`[PresetEngine] 预设文件结构无效，已跳过: ${fp}`);
        return null;
      }
      return normalized;
    } catch (err) {
      console.warn(`[PresetEngine] 预设文件解析失败: ${fp}`, err instanceof Error ? err.message : String(err));
      return null;
    }
  }

  public list(): PresetDocument[] {
    if (!fs.existsSync(this.dir)) return [];
    const files = fs.readdirSync(this.dir).filter((f) => f.endsWith('.preset.json'));
    const docs: PresetDocument[] = [];
    for (const f of files) {
      const fp = path.join(this.dir, f);
      try {
        const parsed = JSON.parse(fs.readFileSync(fp, 'utf8'));
        const normalized = normalizePresetDocument(parsed);
        if (normalized) {
          docs.push(normalized);
        } else {
          console.warn(`[PresetEngine] 跳过无效预设文件: ${fp}`);
        }
      } catch (err) {
        console.warn(`[PresetEngine] 跳过损坏预设文件: ${fp}`, err instanceof Error ? err.message : String(err));
      }
    }
    return docs.sort((a, b) => {
      const aDefault = a.id === DEFAULT_NATIVE_PRESET_ID ? 1 : 0;
      const bDefault = b.id === DEFAULT_NATIVE_PRESET_ID ? 1 : 0;
      if (aDefault !== bDefault) return bDefault - aDefault;
      return b.updatedAt - a.updatedAt;
    });
  }

  public ensureDefaultPreset(): PresetDocument {
    const existing = this.get(DEFAULT_NATIVE_PRESET_ID);
    if (existing) return existing;
    return this.save(buildDefaultNativePreset());
  }

  public delete(id: string): boolean {
    const fp = this.filePath(id);
    if (!fs.existsSync(fp)) return false;
    fs.unlinkSync(fp);
    return true;
  }

  public patchMeta(
    presetId: string,
    patch: Partial<Pick<PresetDocument, 'name' | 'description' | 'textRules'>>,
  ): PresetDocument {
    const doc = this.get(presetId);
    if (!doc) throw new Error(`Preset not found: ${presetId}`);
    if (patch.name !== undefined) doc.name = patch.name.trim() || doc.name;
    if (patch.description !== undefined) doc.description = patch.description;
    if (patch.textRules !== undefined) doc.textRules = patch.textRules;
    return this.save(doc);
  }

  public addModule(presetId: string, mod: PresetModule): PresetDocument {
    const doc = this.get(presetId);
    if (!doc) throw new Error(`Preset not found: ${presetId}`);
    if (doc.modules.some((m) => m.id === mod.id)) {
      throw new Error(`Module id already exists: ${mod.id}`);
    }
    if (mod.enabled && mod.kind === 'radio' && mod.radioGroup) {
      for (const m of doc.modules) {
        if (m.radioGroup === mod.radioGroup) m.enabled = false;
      }
    }
    doc.modules.push(mod);
    return this.save(doc);
  }

  public deleteModule(presetId: string, moduleId: string): PresetDocument {
    const doc = this.get(presetId);
    if (!doc) throw new Error(`Preset not found: ${presetId}`);
    doc.modules = doc.modules.filter((m) => m.id !== moduleId);
    return this.save(doc);
  }

  public reorderModules(presetId: string, orderedModuleIds: string[]): PresetDocument {
    const doc = this.get(presetId);
    if (!doc) throw new Error(`Preset not found: ${presetId}`);
    const byId = new Map(doc.modules.map((m) => [m.id, m]));
    const nextOrdered: PresetModule[] = [];
    const seen = new Set<string>();
    for (const id of orderedModuleIds) {
      const m = byId.get(id);
      if (m && !seen.has(id)) {
        seen.add(id);
        nextOrdered.push(m);
      }
    }
    for (const m of [...doc.modules].sort((a, b) => a.order - b.order)) {
      if (!seen.has(m.id)) {
        seen.add(m.id);
        nextOrdered.push(m);
      }
    }
    nextOrdered.forEach((m, idx) => {
      m.order = (idx + 1) * 10;
    });
    doc.modules = nextOrdered;
    return this.save(doc);
  }

  /**
   * 跨预设单模块/多模块缝合：从源预设复制选中模块至当前预设，自动生成唯一 ID 与递增 order
   */
  public copyModulesFrom(
    targetPresetId: string,
    sourcePresetId: string,
    moduleIds: string[],
    options?: { targetGroup?: string; targetPlacement?: PresetPlacement },
  ): { preset: PresetDocument; copiedIds: string[] } {
    const targetDoc = this.get(targetPresetId);
    if (!targetDoc) throw new Error(`Preset not found: ${targetPresetId}`);
    const sourceDoc = this.get(sourcePresetId);
    if (!sourceDoc) throw new Error(`Source preset not found: ${sourcePresetId}`);

    const wanted = new Set(moduleIds);
    const picked = sourceDoc.modules
      .filter((m) => wanted.has(m.id))
      .sort((a, b) => a.order - b.order);
    if (picked.length === 0) {
      throw new Error('未找到任何待复制的源模块');
    }

    const existingIds = new Set(targetDoc.modules.map((m) => m.id));
    let maxOrder = targetDoc.modules.reduce((acc, m) => Math.max(acc, m.order), 0);
    const copiedIds: string[] = [];

    for (const src of picked) {
      let newId = `mod_${crypto.randomBytes(4).toString('hex')}`;
      while (existingIds.has(newId)) {
        newId = `mod_${crypto.randomBytes(4).toString('hex')}`;
      }
      existingIds.add(newId);
      maxOrder += 10;

      const radioGroup = src.kind === 'radio' ? src.radioGroup : undefined;
      const conflictActiveRadio =
        src.enabled &&
        src.kind === 'radio' &&
        Boolean(radioGroup) &&
        targetDoc.modules.some((m) => m.enabled && m.kind === 'radio' && m.radioGroup === radioGroup);

      targetDoc.modules.push({
        id: newId,
        name: src.name,
        group: options?.targetGroup?.trim() || src.group,
        kind: src.kind,
        ...(radioGroup ? { radioGroup } : {}),
        enabled: conflictActiveRadio ? false : src.enabled,
        targetAgent: src.targetAgent,
        placement: options?.targetPlacement || src.placement,
        ...(src.thinkingCheck ? { thinkingCheck: src.thinkingCheck } : {}),
        order: maxOrder,
        content: src.content,
        sourceIdentifier: `${sourceDoc.id}:${src.id}`,
      });
      copiedIds.push(newId);
    }

    const saved = this.save(targetDoc);
    return { preset: saved, copiedIds };
  }

  public importNativePreset(rawJson: unknown, options?: { id?: string; name?: string }): PresetDocument {
    const doc = parseImportedNativePreset(rawJson, options);
    return this.save(doc);
  }

  public compileAllAgentsPreview(
    preset: PresetDocument,
    vars?: PresetInterpolationVars,
  ): Record<PresetTargetAgent, CompiledAgentPreset> {
    return {
      writer: this.compileForAgent(preset, 'writer', vars),
      director: this.compileForAgent(preset, 'director', vars),
      options: this.compileForAgent(preset, 'options', vars),
      critic: this.compileForAgent(preset, 'critic', vars),
    };
  }

  /**
   * 更新单个模块的开关、目标路由、注入位、分组、排序、检查点或内容（单选组自动互斥，且允许全关）
   */
  public patchModule(
    presetId: string,
    moduleId: string,
    patch: Partial<
      Pick<
        PresetModule,
        | 'enabled'
        | 'targetAgent'
        | 'placement'
        | 'group'
        | 'kind'
        | 'radioGroup'
        | 'thinkingCheck'
        | 'order'
        | 'content'
        | 'name'
      >
    >,
  ): PresetDocument {
    const doc = this.get(presetId);
    if (!doc) throw new Error(`Preset not found: ${presetId}`);
    const target = doc.modules.find((m) => m.id === moduleId);
    if (!target) throw new Error(`Module not found: ${moduleId}`);

    const nextKind = patch.kind ?? target.kind;
    const nextRadioGroup =
      nextKind === 'radio'
        ? (patch.radioGroup !== undefined ? patch.radioGroup.trim() || undefined : target.radioGroup)
        : undefined;

    const nextEnabled = patch.enabled ?? target.enabled;
    if (nextEnabled && nextKind === 'radio' && nextRadioGroup) {
      for (const m of doc.modules) {
        if (m.radioGroup === nextRadioGroup && m.id !== target.id) {
          m.enabled = false;
        }
      }
    }

    if (patch.enabled !== undefined) target.enabled = patch.enabled;
    if (patch.targetAgent !== undefined) target.targetAgent = patch.targetAgent;
    if (patch.placement !== undefined) target.placement = patch.placement;
    if (patch.group !== undefined) target.group = patch.group.trim() || target.group;
    if (patch.kind !== undefined) target.kind = nextKind;
    if (patch.kind !== undefined || patch.radioGroup !== undefined) {
      if (nextRadioGroup) target.radioGroup = nextRadioGroup;
      else delete target.radioGroup;
    }
    if (patch.thinkingCheck !== undefined) {
      const cleaned = patch.thinkingCheck.trim();
      if (cleaned) target.thinkingCheck = cleaned;
      else delete target.thinkingCheck;
    }
    if (patch.order !== undefined && Number.isFinite(Number(patch.order))) {
      target.order = Number(patch.order);
    }
    if (patch.content !== undefined) target.content = patch.content;
    if (patch.name !== undefined) target.name = patch.name.trim() || target.name;

    return this.save(doc);
  }

  /**
   * 更新极简 NarrativeSpec（仅 targetMinChars 与可选 targetMaxChars）
   */
  public patchSpec(
    presetId: string,
    specPatch: { targetMinChars?: number; targetMaxChars?: number | null },
  ): PresetDocument {
    const doc = this.get(presetId);
    if (!doc) throw new Error(`Preset not found: ${presetId}`);
    const currentMin = doc.spec?.targetMinChars ?? 2200;
    const nextMin =
      specPatch.targetMinChars !== undefined && Number.isFinite(Number(specPatch.targetMinChars))
        ? Math.max(50, Math.round(Number(specPatch.targetMinChars)))
        : currentMin;
    let nextMax = doc.spec?.targetMaxChars;
    if ('targetMaxChars' in specPatch) {
      const rawMax = specPatch.targetMaxChars;
      if (rawMax === null || rawMax === undefined || Number(rawMax) <= 0 || !Number.isFinite(Number(rawMax))) {
        nextMax = undefined;
      } else {
        nextMax = Math.max(nextMin, Math.round(Number(rawMax)));
      }
    } else if (nextMax !== undefined && nextMax < nextMin) {
      nextMax = nextMin;
    }
    doc.schemaVersion = PRESET_SCHEMA_VERSION;
    doc.spec = nextMax !== undefined ? { targetMinChars: nextMin, targetMaxChars: nextMax } : { targetMinChars: nextMin };
    return this.save(doc);
  }

  /**
   * 收集全部已启用 writer + director 模块的 thinkingCheck（按 order 排序去重）
   */
  public collectThinkingChecks(preset: PresetDocument, vars?: PresetInterpolationVars): string[] {
    const seen = new Set<string>();
    const out: string[] = [];
    const sorted = preset.modules
      .filter((m) => m.enabled && (m.targetAgent === 'writer' || m.targetAgent === 'director'))
      .sort((a, b) => a.order - b.order);
    for (const m of sorted) {
      const raw = m.thinkingCheck?.trim();
      if (!raw) continue;
      const resolved = interpolatePresetText(raw, vars).trim();
      if (!resolved || seen.has(resolved)) continue;
      seen.add(resolved);
      out.push(resolved);
    }
    return out;
  }

  /**
   * 按目标 Agent 编译三段注入文本：
   * - before_history（L0 极冷，稳吃 KV Cache，绝不展开随机宏）；
   * - after_history（L2 热区背景，位于 <turn_context> 内、<player_action> 之前，支持随机宏）；
   * - post_action（L2 临笔锚定，位于 <player_action> 之后，支持随机宏与 {{thinking_checklist}} 跨 Agent 聚合替换）。
   */
  public compileForAgent(
    preset: PresetDocument,
    targetAgent: PresetTargetAgent,
    vars?: PresetInterpolationVars,
  ): CompiledAgentPreset {
    const active = preset.modules
      .filter((m) => m.enabled && m.targetAgent === targetAgent)
      .sort((a, b) => a.order - b.order);

    const thinkingChecks = this.collectThinkingChecks(preset, vars);
    const effectiveChecklistItems =
      thinkingChecks.length > 0 ? thinkingChecks : DEFAULT_FALLBACK_THINKING_CHECKS;
    const formattedChecklist = effectiveChecklistItems.map((item, idx) => `${idx + 1}. ${item}`).join('\n');

    const beforeParts: string[] = [];
    const afterParts: string[] = [];
    const postActionParts: string[] = [];
    let targetMinChars = preset.spec?.targetMinChars ?? 1600;
    let targetMaxChars = preset.spec?.targetMaxChars;

    // 仅在 writer 前置冷区编译一次 <narrative_spec> 目标篇幅边界，杜绝多处重复注入
    if (targetAgent === 'writer' && preset.spec) {
      beforeParts.push(compileLengthSpecBlock(preset.spec, vars));
    }

    for (const m of active) {
      let resolvedContent = interpolatePresetText(m.content, vars);
      const resolvedName = interpolatePresetText(m.name, vars);

      // 任何包含 {{thinking_checklist}} 插槽的模块自动替换为跨 writer+director 聚合后的编号自检清单
      if (/\{\{thinking_checklist\}\}/i.test(resolvedContent)) {
        resolvedContent = resolvedContent.replace(/\{\{thinking_checklist\}\}/gi, formattedChecklist);
      }

      // 仅对后置热区（after_history / post_action）解析随机宏，绝不污染 L0 极冷缓存
      if (m.placement !== 'before_history') {
        resolvedContent = expandHotRandomMacros(resolvedContent);
      }

      const wrapped = `<module name="${escapeXmlAttr(resolvedName)}">\n${resolvedContent}\n</module>`;
      if (m.placement === 'before_history') {
        beforeParts.push(wrapped);
      } else if (m.placement === 'after_history') {
        afterParts.push(wrapped);
      } else {
        postActionParts.push(wrapped);
      }

      // 若未定义 spec，则兼容从字数模块内容中提取下限
      if (!preset.spec) {
        const rangeMatch = resolvedContent.match(/(\d{3,4})\s*(?:至|-|～|~)\s*(\d{3,4})\s*(?:汉字|字)/);
        if (rangeMatch) {
          targetMinChars = Math.max(400, Number(rangeMatch[1]));
          targetMaxChars = Number(rangeMatch[2]);
        } else {
          const charMatch = resolvedContent.match(/(?:不少于|至少|≥|>=)\s*(\d{3,4})\s*(?:汉字|字)/);
          if (charMatch) {
            targetMinChars = Math.max(600, Number(charMatch[1]));
            targetMaxChars = undefined;
          }
        }
      }
    }

    return {
      beforeHistoryText: beforeParts.join('\n\n'),
      afterHistoryText: afterParts.join('\n\n'),
      postActionText: postActionParts.join('\n\n'),
      thinkingChecks,
      activeCount: active.length,
      targetMinChars,
      targetMaxChars,
      spec: preset.spec,
    };
  }
}
