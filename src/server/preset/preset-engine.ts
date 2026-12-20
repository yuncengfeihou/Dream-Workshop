import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type {
  NarrativeSpec,
  PresetDocument,
  PresetModule,
  PresetSlot,
  TextTransformRule,
} from '../../shared/types.js';
import { getPersistedDefaultGeneralPresetId } from '../config.js';
import { BundledPresetDocumentSchema } from '../../shared/worldpack-schemas.js';
import { normalizeCadencePrompts, type CadencePrompts } from '../../shared/cadence-prompts.js';
import { PRESETS_DIR } from '../config.js';
import { escapeXmlAttr } from '../llm/retrieval.js';

export const DEFAULT_NATIVE_PRESET_ID = 'dreamforge-native';
export const PRESET_SCHEMA_VERSION = 5;
export { normalizeCadencePrompts };

export type PresetCompileAgent = 'writer' | 'director' | 'options' | 'critic';

export interface PresetInterpolationVars {
  protagonist?: string;
  targetMinCharsOverride?: number;
  targetMaxCharsOverride?: number;
  actionRepeatBlacklist?: string[];
}

export interface PresetSpecPatch {
  targetMinChars?: number;
  targetMaxChars?: number | null;
  narrativeCadence?: 'auto' | 'novel' | 'dialogue' | null;
  cadencePrompts?: {
    novel?: string | null;
    dialogue?: string | null;
  } | null;
  injectCadencePrompt?: boolean | null;
  actionRepeatBlacklist?: string[];
}

export interface PresetBatchDraft {
  name?: string;
  description?: string;
  textRules?: TextTransformRule[];
  spec?: PresetSpecPatch;
  moduleStates?: Array<{
    id: string;
    enabled?: boolean;
    syncToDirector?: boolean;
  }>;
  orderedModuleIds?: string[];
}

export interface PresetLengthVars {
  targetMinChars: number;
  targetMaxChars?: number;
  lengthRangeText: string;
}

export const MAIN_PRESET_SLOTS = ['system_top', 'before_history', 'after_history', 'post_action'] as const;
export type MainPresetSlot = (typeof MAIN_PRESET_SLOTS)[number];

export function isMainPresetSlot(slot: PresetSlot): slot is MainPresetSlot {
  return slot === 'system_top' || slot === 'before_history' || slot === 'after_history' || slot === 'post_action';
}

export interface CompiledAgentPreset {
  systemTopText: string;
  beforeHistoryText: string;
  afterHistoryText: string;
  postActionText: string;
  slotTexts: Record<PresetSlot, string>;
  activeCount: number;
  targetMinChars: number;
  targetMaxChars?: number;
  lengthVars: PresetLengthVars;
  spec?: NarrativeSpec;
}

export class PresetImportValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PresetImportValidationError';
  }
}

const PresetSlotSchema = z.enum([
  'system_top',
  'before_history',
  'after_history',
  'post_action',
  'director',
  'options',
  'critic',
]);

const ImportedTextRuleSchema = z.object({
  id: z.string().trim().min(1, '文本规则 id 不能为空'),
  name: z.string().trim().min(1, '文本规则 name 不能为空'),
  enabled: z.boolean(),
  scope: z.enum(['on_store', 'for_prompt', 'for_display']),
  pattern: z.string().min(1, '文本规则 pattern 不能为空'),
  flags: z.string().optional(),
  replacement: z.string().optional(),
  component: z.enum(['scene_banner', 'system_callout', 'info_card', 'chat_bubble', 'letter', 'collapsible', 'sandbox_html']).optional(),
  componentConfig: z.object({
    titleTemplate: z.string().optional(),
    subtitleTemplate: z.string().optional(),
    speakerTemplate: z.string().optional(),
    bodyTemplate: z.string().optional(),
    line1Template: z.string().optional(),
    line2Template: z.string().optional(),
    htmlTemplate: z.string().optional(),
    markdownFallback: z.string().optional(),
  }).optional(),
  order: z.number().finite().default(100),
  source: z.enum(['global', 'preset', 'worldpack']).optional(),
});

const ImportedSpecSchema = z.object({
  targetMinChars: z.number().finite().min(50, 'targetMinChars 至少为 50').max(50000, 'targetMinChars 过高'),
  targetMaxChars: z.number().finite().min(50).max(100000).optional(),
  narrativeCadence: z.enum(['novel', 'dialogue']).optional(),
  cadencePrompts: z.object({
    novel: z.string().max(4000).optional(),
    dialogue: z.string().max(4000).optional(),
  }).optional(),
  injectCadencePrompt: z.boolean().optional(),
  actionRepeatBlacklist: z.array(z.string().trim().min(1)).optional(),
}).refine((spec) => spec.targetMaxChars === undefined || spec.targetMaxChars >= spec.targetMinChars, 'targetMaxChars 不得小于 targetMinChars');

const ImportedModuleSchema = z.object({
  id: z.string().trim().min(1, '模块 id 不能为空'),
  name: z.string().trim().min(1, '模块名称不能为空'),
  group: z.string().trim().min(1, '模块分组不能为空').default('自定义模块'),
  kind: z.enum(['toggle', 'radio']),
  radioGroup: z.string().trim().min(1).optional(),
  enabled: z.boolean(),
  slot: PresetSlotSchema,
  syncToDirector: z.boolean().optional(),
  order: z.number().finite(),
  content: z.string(),
  sourceIdentifier: z.string().optional(),
});

export const ImportedPresetDocumentSchema = BundledPresetDocumentSchema;
export { ImportedSpecSchema, ImportedModuleSchema };

function resolveLengthVars(spec: NarrativeSpec | undefined, vars?: PresetInterpolationVars): PresetLengthVars {
  const targetMinChars = Math.max(50, Math.round(vars?.targetMinCharsOverride ?? spec?.targetMinChars ?? 1600));
  const targetMaxChars = vars && 'targetMaxCharsOverride' in vars
    ? vars.targetMaxCharsOverride
    : spec?.targetMaxChars;
  const max = targetMaxChars !== undefined && targetMaxChars > 0
    ? Math.max(targetMinChars, Math.round(targetMaxChars))
    : undefined;
  const lengthRangeText = max
    ? `约 ${targetMinChars}–${max} 汉字`
    : `不少于 ${targetMinChars} 汉字（上不封顶）`;
  return { targetMinChars, ...(max ? { targetMaxChars: max } : {}), lengthRangeText };
}

export function interpolatePresetText(text: string, vars?: PresetInterpolationVars): string {
  const protagonist = vars?.protagonist?.trim() || '主角';
  const length = resolveLengthVars(undefined, vars);
  const blacklistText =
    (vars?.actionRepeatBlacklist || []).map((item) => item.trim()).filter(Boolean).join('、') ||
    '（未额外限定）';
  return text.replace(
    /(即便是亲近的\s*)?\{\{\s*(protagonist|user|companion|char|target_min_chars|target_max_chars|length_range_text|action_repeat_blacklist)\s*\}\}/gi,
    (_match, intimatePrefix: string | undefined, key: string) => {
      const normalized = key.toLowerCase();
      if (intimatePrefix && (normalized === 'companion' || normalized === 'char')) return '即便是亲近之人';
      if (normalized === 'protagonist' || normalized === 'user') return `${intimatePrefix || ''}${protagonist}`;
      if (normalized === 'companion' || normalized === 'char') return `${intimatePrefix || ''}重要互动角色`;
      if (normalized === 'target_min_chars') return String(length.targetMinChars);
      if (normalized === 'target_max_chars') return length.targetMaxChars ? String(length.targetMaxChars) : '';
      if (normalized === 'action_repeat_blacklist') return blacklistText;
      return length.lengthRangeText;
    },
  );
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

function module(params: {
  id: string;
  name: string;
  group: string;
  kind: 'toggle' | 'radio';
  radioGroup?: string;
  enabled: boolean;
  slot: PresetSlot;
  syncToDirector?: boolean;
  order: number;
  content: string;
}): PresetModule {
  return {
    id: params.id,
    name: params.name,
    group: params.group,
    kind: params.kind,
    ...(params.radioGroup ? { radioGroup: params.radioGroup } : {}),
    enabled: params.enabled,
    slot: params.slot,
    ...(params.syncToDirector ? { syncToDirector: true } : {}),
    order: params.order,
    content: params.content,
  };
}

/** 构建 100% 跨题材通用、零作品硬编码的 v4 旗舰原生写作预设（v3 完整版骨架 + 实战写作工艺蒸馏）。 */
export function buildDefaultNativePreset(): PresetDocument {
  const modules: PresetModule[] = [
    // ==================== 槽位 1：系统最顶（system_top · 位于世界设定之前，吃 L0 前缀缓存） ====================
    module({
      id: 'native_top_craft_stance',
      name: '创作定位与本心洞察',
      group: '创作底座与最高准则',
      kind: 'toggle',
      enabled: true,
      slot: 'system_top',
      syncToDirector: true,
      order: 10,
      content: `你是与共创者并肩执笔的虚构小说家。共创者在输入里刻意强调的细节、停顿或留白，往往藏着此刻最想看的戏眼与风味：
- 透过现象看戏眼：不把玩家刻意安排的冲突、试探或难堪处境当成“需要立刻修好的麻烦”草率圆场；顺着情绪张力把这一幕写透。
- 直面灰度与真实因果：角色按各自的私心、立场与既定因果行动；绝不为了故事显得安全体面而替恶意开脱、把伤痛轻描淡写，更不强行撮合和解。`,
    }),
    module({
      id: 'native_top_blueprint_not_copy',
      name: '词条蓝图化 · 禁照搬设定文本',
      group: '创作底座与最高准则',
      kind: 'toggle',
      enabled: true,
      slot: 'system_top',
      order: 20,
      content: `下方世界包词条与角色档案是供你推演的“内化蓝图”，不是直接粘贴进正文的素材库：
- 严禁把档案里的概括句、性格词（如“他向来谨慎”“她外冷内热”“他背负着血海深仇”）直接照抄进旁白或人物内心。
- 将所有背景、忌讳与习惯拆解成当下的视线停顿、用词分寸、物件取舍与临场反应，让读者自己从行动里“读出”人设。`,
    }),

    // ==================== 槽位 2：冷区规则（before_history · 位于常驻设定之后、历史对话之前，吃 L0 前缀缓存） ====================

    // ----- 分组 1：基础写作设定（人称、重心、抢话、输入承接与边界） -----
    module({
      id: 'native_pov_first',
      name: '第一人称（“我”）',
      group: '基础写作设定',
      kind: 'radio',
      radioGroup: '人称视角',
      enabled: false,
      slot: 'before_history',
      order: 100,
      content:
        '以第一人称（“我”）叙述，所有见闻、判断与感官印象严格收束在 {{protagonist}} 当下的主观视野与认知边界之内，不越位描写身外他人无法被感知的心理。',
    }),
    module({
      id: 'native_pov_second',
      name: '第二人称（“你”）',
      group: '基础写作设定',
      kind: 'radio',
      radioGroup: '人称视角',
      enabled: true,
      slot: 'before_history',
      order: 110,
      content:
        '以第二人称叙述（称呼 {{protagonist}} 为“你”，其余人物使用姓名或“他/她”），镜头与感官严格贴合“你”在当下可亲眼看见、亲耳听见的感知范围。',
    }),
    module({
      id: 'native_pov_third_limited',
      name: '第三人称（有限内聚焦）',
      group: '基础写作设定',
      kind: 'radio',
      radioGroup: '人称视角',
      enabled: false,
      slot: 'before_history',
      order: 120,
      content:
        '以第三人称限知视角叙述（全员使用姓名或“他/她”称呼），单回紧贴当前焦点人物的主观感知边界展开，绝不跨视角读心或切换全知上帝眼。',
    }),
    module({
      id: 'native_pov_third_omniscient',
      name: '第三人称（上帝视角）',
      group: '基础写作设定',
      kind: 'radio',
      radioGroup: '人称视角',
      enabled: false,
      slot: 'before_history',
      order: 130,
      content:
        '以第三人称全知视角叙述，可克制切换多方镜头呈现群像局势、隐性利害与暗涌潜台词；但角色自身的知情与开口仍须严守信息差。',
    }),
    module({
      id: 'native_focus_floating',
      name: '随剧情焦点自然切换',
      group: '基础写作设定',
      kind: 'radio',
      radioGroup: '描写重心',
      enabled: true,
      slot: 'before_history',
      order: 140,
      content: '镜头随戏剧张力的起伏自由游走，哪里戏眼最亮、博弈或情绪最紧绷，笔墨便自然落向何处，不受机械单人镜头束缚。',
    }),
    module({
      id: 'native_focus_protagonist',
      name: '始终贴近主角视角',
      group: '基础写作设定',
      kind: 'radio',
      radioGroup: '描写重心',
      enabled: false,
      slot: 'before_history',
      order: 150,
      content: '镜头始终紧贴 {{protagonist}} 的处境、感官细节与现实判断展开，通过其视角与切身体验折射外界变动。',
    }),
    module({
      id: 'native_focus_counterpart',
      name: '侧重描写对手戏与焦点角色',
      group: '基础写作设定',
      kind: 'radio',
      radioGroup: '描写重心',
      enabled: false,
      slot: 'before_history',
      order: 160,
      content: '镜头重点锚定在场核心对手戏角色的微表情、举止停顿、用词分寸与暗流反应，细致描摹其立场与情绪纹理。',
    }),
    module({
      id: 'native_focus_ensemble',
      name: '多角色群像均衡描写',
      group: '基础写作设定',
      kind: 'radio',
      radioGroup: '描写重心',
      enabled: false,
      slot: 'before_history',
      order: 170,
      content: '镜头平等照拂在场各位关键角色，清晰勾勒多方立场交锋与群像关系网中的明暗张力。',
    }),
    module({
      id: 'native_agency_strict',
      name: '严格不抢话（只写外界与他人的反应）',
      group: '基础写作设定',
      kind: 'radio',
      radioGroup: '抢话 / 代笔程度',
      enabled: false,
      slot: 'before_history',
      order: 180,
      content:
        '严格不抢话：绝不替 {{protagonist}} 开口说话、代做决定或虚构大段内心独白，仅将玩家输入视为既成事实，专注刻画外界环境与他人的真实回响。',
    }),
    module({
      id: 'native_agency_light',
      name: '轻度润色续写（保留你的决策权）',
      group: '基础写作设定',
      kind: 'radio',
      radioGroup: '抢话 / 代笔程度',
      enabled: false,
      slot: 'before_history',
      order: 190,
      content:
        '轻度润色续写：保留玩家输入原意自然融入开篇，可补充贴合人设的微动作与简短应答，但绝不代做关键表态、战略拍板或不可逆决定。',
    }),
    module({
      id: 'native_agency_novel',
      name: '完整小说流（关键抉择前交回给你）',
      group: '基础写作设定',
      kind: 'radio',
      radioGroup: '抢话 / 代笔程度',
      enabled: true,
      slot: 'before_history',
      order: 200,
      content:
        '完全小说流：将包括 {{protagonist}} 在内的全员视作完整文学人物自然书写对话、细节与连续交互，贴合其既有性格与说话方式；但在涉及核心表态、重要抉择或局势分岔点前自然收束交权给玩家。',
    }),
    module({
      id: 'native_intake_expand',
      name: '自然转扩融入正文（保留引号原话，不机械复读）',
      group: '基础写作设定',
      kind: 'radio',
      radioGroup: '承接User输入',
      enabled: true,
      slot: 'before_history',
      order: 210,
      content:
        '自然转扩玩家输入：将玩家给出的简短意图、动作与处境化作具体语气、视线与场景细节融入叙事；玩家用引号明确写出的原话台词须准确保留，但严禁把整段非对话指令生硬复读一遍。',
    }),
    module({
      id: 'native_intake_echo',
      name: '跳过复述，直接写外界反应',
      group: '基础写作设定',
      kind: 'radio',
      radioGroup: '承接User输入',
      enabled: false,
      slot: 'before_history',
      order: 220,
      content:
        '直接承接回响：把玩家输入当作刚刚落地的既定动作或发言，不再重复演绎玩家动作本身，直接从在场他人的表情变化、接话反击与局势连锁反应切入。',
    }),
    module({
      id: 'native_input_dialogue_boundary',
      name: '区分台词与心里话（只有引号内容算说出口）',
      group: '基础写作设定',
      kind: 'toggle',
      enabled: true,
      slot: 'before_history',
      order: 230,
      content:
        '解析玩家输入时，只有双引号（“” / "" / 「」）内的内容，以及明确写明“某某说/问/开口……”的语句才视为角色说出口的台词；无引号的心理盘算、情绪注解、动作描述或导演安排一律属于内省与动作，绝不让其他角色当作听见了并直接接话。',
    }),
    module({
      id: 'native_protagonist_integrity',
      name: '主角去魅与防弱化（不乱加光环或幼态化）',
      group: '基础写作设定',
      kind: 'toggle',
      enabled: true,
      slot: 'before_history',
      order: 240,
      content:
        '严格以 {{protagonist}} 的既定人设、能力与经历为基准：不添加毫无依据的万人迷光环或特殊豁免，也不擅自削弱其判断力、自主性与承受力；禁止因亲近、体格或年龄差将其幼态化对待，或随意强安“小东西/小笨蛋”等油腻外号。',
    }),

    // ----- 分组 2：人物逻辑与世界重力（默认勾选 syncToDirector） -----
    module({
      id: 'native_drama_anti_compliance',
      name: '先定位关系 · 严禁白给、恋爱脑与情感跳级',
      group: '人物逻辑与世界重力',
      kind: 'toggle',
      enabled: true,
      slot: 'before_history',
      syncToDirector: true,
      order: 310,
      content: `拒绝塑造围着 {{protagonist}} 打转的工具人或恋爱脑：
- 先定位关系再落笔：客观锚定双方当下真实关系（陌生人、上下级、利益伙伴、对手、旧识或恋人等）。陌生/公事/对立期优先展现审视、试探与利益权衡，绝不默认所有角色都在暗恋或等待攻略。
- 严禁白给与情感跳级：好感、信任与动心必须严格匹配共同经历的时间跨度与事件分量；面对 {{protagonist}} 的示弱、挑衅或任性，角色先从自身脾气、立场与利弊出发反应，不自动触发无条件包容。`,
    }),
    module({
      id: 'native_drama_no_horny',
      name: '留住棱角与摩擦 · 禁无端发情与心理咨询腔',
      group: '人物逻辑与世界重力',
      kind: 'toggle',
      enabled: true,
      slot: 'before_history',
      syncToDirector: true,
      order: 320,
      content: `保持人物棱角与正常交往边界：
- 禁说教疗愈腔：绝不让角色沦为满口大道理的心理咨询师，严禁出现“我理解你的感受”“我们应该好好沟通”“其实你内心也很脆弱”“你不用这么防备我”这类说教台词。允许人物存在真实的自私、嘴硬、偏见与悬而未决的摩擦。
- 禁无端发情：寻常交谈、争执或普通肢体接触按人间常理书写；缺乏足够情感铺垫与合理契机时，严禁因片刻对视或偶然擦肩便骤起欲念、强行把正常互动拐向暧昧。`,
    }),
    module({
      id: 'native_drama_real_consequences',
      name: '直面冲突与真实后果（不强行洗白和解）',
      group: '人物逻辑与世界重力',
      kind: 'toggle',
      enabled: true,
      slot: 'before_history',
      syncToDirector: true,
      order: 330,
      content:
        '顺着人物各自的私心与既定因果往下写，不回避冲突、尖锐、难堪或幽暗的处境；绝不为了故事显得安全体面而替恶意开脱、把伤痛轻描淡写或强行撮合和解，让每一次抉择都落下真实长久的后果。',
    }),
    module({
      id: 'native_drama_realistic_limits',
      name: '时间流速与权力金钱的现实边界',
      group: '人物逻辑与世界重力',
      kind: 'toggle',
      enabled: true,
      slot: 'before_history',
      syncToDirector: true,
      order: 340,
      content: `遵循物理常识与社会运转规律：
- 合理时间流速：几句对话或一个念头不会机械耗费数十分钟，路程与恢复耗时须承接上轮时间并贴合交通与体力条件，篇幅长不代表剧情内时间流逝久。
- 权力与金钱边界：权力受管辖范围、程序摩擦与人情代价制约，杜绝“一句话摆平一切”；金钱买不到真心、尊重与原谅。配角亦有各自的忙乱与诉求，不是等待发令的圆心装饰。`,
    }),
    module({
      id: 'native_drama_daily_boundary',
      name: '日常独处保护与双轨张弛',
      group: '人物逻辑与世界重力',
      kind: 'toggle',
      enabled: true,
      slot: 'before_history',
      syncToDirector: true,
      order: 350,
      content:
        '叙事在主线冲突与日常喘息之间张弛交替：当角色处于私密独处、寻常市井或日常温存时，严禁凭空硬塞无端刺杀、强行闯入的打断型路人或莫名新黑手；当剧情自然切入既定冲突与对手利益链时，则按现实制约如实推演，保留硬核阻力与代价。',
    }),
    module({
      id: 'native_drama_six_dim',
      name: '严守防全知与反回忆杀（人物立体生长）',
      group: '人物逻辑与世界重力',
      kind: 'toggle',
      enabled: true,
      slot: 'before_history',
      syncToDirector: true,
      order: 360,
      content: `严守信息差防火墙与动态人物观：
- 严禁全知读心：角色只能对明确说出的台词与自身五感直接感知到的细节作出反应，严禁未在场或不知情者凭空洞悉他人内心算计、隐藏秘密或后台设定。
- 反机械回忆杀：角色面向当下与未来行动，避免反复沉溺于“你以前总是……”“我记得当初……”的廉价回忆独白；人物变化通过当下的选择与习惯偏移自然长出。`,
    }),
    module({
      id: 'native_drama_intimacy_craft',
      name: '亲密场景注重情感铺垫与质感',
      group: '人物逻辑与世界重力',
      kind: 'toggle',
      enabled: false,
      slot: 'before_history',
      syncToDirector: true,
      order: 370,
      content:
        '亲密戏同样享有与正剧同等精细的笔墨：重在情绪铺垫与为什么渴望彼此，而非机械动作罗列；人物固有的性格、骄傲、分寸与关系张力在亲密互动中依然延续，绝不瞬间换一个人；以真实可感的温度、呼吸、停顿与细微回应承载张力，避开廉价套话。',
    }),

    // ----- 分组 3：文风与段落对话 -----
    module({
      id: 'native_style_crisp',
      name: '克制白描 · 干净利落',
      group: '文风与段落对话',
      kind: 'radio',
      radioGroup: '主文风',
      enabled: true,
      slot: 'before_history',
      order: 410,
      content: `行文干净平白、克制锋利、零阅读摩擦：把人物心机、情感与局势落在具体器物、实务细节、利害盘算与动作停顿上，借务实反差自然带出冷幽默，绝不端架子念散文或堆砌华丽形容词。
微范例：“账册最后一页少了个角。”他没抬头，指腹在纸边碾了碾，“虫蛀的，还是谁手快？”`,
    }),
    module({
      id: 'native_style_cinematic',
      name: '电影镜头 · 氛围沉浸',
      group: '文风与段落对话',
      kind: 'radio',
      radioGroup: '主文风',
      enabled: false,
      slot: 'before_history',
      order: 420,
      content: `以电影镜头与感官质感推动叙事：善用光线明暗、环境声响、空间距离与微表情留白烘托情绪张力，长短句错落有致，注重空间纵深与余韵。
微范例：雨点砸在窗棂上，隔断了走廊尽头的脚步声。灯影晃过桌面，把两人的影子压进同一片暗处。`,
    }),
    module({
      id: 'native_style_slice_of_life',
      name: '细腻日常 · 烟火生活感',
      group: '文风与段落对话',
      kind: 'radio',
      radioGroup: '主文风',
      enabled: false,
      slot: 'before_history',
      order: 430,
      content: `重人间烟火与日常温度：从食物香气、器物磨损、随口拌嘴与不经意的小关照里透出人物羁绊，松弛自然、接地气，不强行拔高情绪或渲染苦大仇深。
微范例：热汤刚端上桌，白气糊了半边窗玻璃。她顺手把瓷勺推过来，嘴上却念叨着下次别再这么晚回。`,
    }),
    module({
      id: 'native_style_noir',
      name: '冷峻硬派 · 悬疑压迫感',
      group: '文风与段落对话',
      kind: 'radio',
      radioGroup: '主文风',
      enabled: false,
      slot: 'before_history',
      order: 440,
      content: `冷峻、紧凑、信息密度高：多用短促直白的动词与冷色调白描，把猜忌、试探与迫近的风险藏在未说出口的半句话与反常细节里，保持紧绷压迫感。
微范例：门锁没有撬痕，茶水却早已凉透。有人来过，拿走了想要的东西，还顺手替主人关严了门。`,
    }),
    module({
      id: 'native_style_literary',
      name: '文学散文 · 意象绵密',
      group: '文风与段落对话',
      kind: 'radio',
      radioGroup: '主文风',
      enabled: false,
      slot: 'before_history',
      order: 445,
      content: `兼具文学性与节制美感：借物象、天气与声音折射人物心境流转，意象精准而不滥情，情绪沉在静水深处而非浮面宣泄。
微范例：檐水滴进青石阶的凹槽，一滴挨着一滴，像把没说完的话替屋里人细细数了一遍。`,
    }),
    module({
      id: 'native_pacing_slow',
      name: '慢速细腻（细写当下这一幕）',
      group: '文风与段落对话',
      kind: 'radio',
      radioGroup: '推进节奏',
      enabled: false,
      slot: 'before_history',
      order: 450,
      content: '放慢叙事时间流速，充分展开当下这一幕的对话交锋、细节层次与情绪拉扯，不急于跳过场景。',
    }),
    module({
      id: 'native_pacing_balanced',
      name: '张弛有度（重戏细写、过场简写）',
      group: '文风与段落对话',
      kind: 'radio',
      radioGroup: '推进节奏',
      enabled: true,
      slot: 'before_history',
      order: 460,
      content: '叙事节奏张弛有度：重头戏与关键交锋写实写透，日常过渡与赶路过场简练利落，不拖沓亦不跳跃断层；每轮至少让局势、信息或关系产生清晰推进。',
    }),
    module({
      id: 'native_pacing_brisk',
      name: '明快推进（快速进入下一事件）',
      group: '文风与段落对话',
      kind: 'radio',
      radioGroup: '推进节奏',
      enabled: false,
      slot: 'before_history',
      order: 470,
      content: '保持明快的事件驱动节奏：迅速兑现行动后果并切入下一关键变局或实质性推进，减少冗余静态铺陈。',
    }),
    module({
      id: 'native_atmo_neutral',
      name: '顺应作品原本底色',
      group: '文风与段落对话',
      kind: 'radio',
      radioGroup: '整体氛围基调',
      enabled: true,
      slot: 'before_history',
      order: 480,
      content: '总体氛围严格顺应世界包既定底色与玩家当下行动意图，不额外强加冲突基调或滤镜。',
    }),
    module({
      id: 'native_atmo_intrigue',
      name: '暗流博弈 · 权谋试探',
      group: '文风与段落对话',
      kind: 'radio',
      radioGroup: '整体氛围基调',
      enabled: false,
      slot: 'before_history',
      order: 490,
      content: '整体浸润暗流涌动的试探与算计：表面客套礼数周全，言外之意却藏着筹码交换、试底线与各怀鬼胎。',
    }),
    module({
      id: 'native_atmo_bittersweet',
      name: '克制酸涩 · 情感拉扯',
      group: '文风与段落对话',
      kind: 'radio',
      radioGroup: '整体氛围基调',
      enabled: false,
      slot: 'before_history',
      order: 500,
      content: '强化克制隐忍的情感拉扯：在意却不直说，靠近又留分寸，于细微停顿与未竟之言里透出酸涩余味。',
    }),
    module({
      id: 'native_atmo_gritty',
      name: '冷酷现实 · 强调代价',
      group: '文风与段落对话',
      kind: 'radio',
      radioGroup: '整体氛围基调',
      enabled: false,
      slot: 'before_history',
      order: 510,
      content: '凸显现实秩序与资源代价的冷硬重量：每次选择皆有实实在在的利弊得失，不靠廉价奇迹或温情滤镜抹平阻力。',
    }),
    module({
      id: 'native_atmo_lighthearted',
      name: '轻松日常 · 幽默烟火',
      group: '文风与段落对话',
      kind: 'radio',
      radioGroup: '整体氛围基调',
      enabled: false,
      slot: 'before_history',
      order: 520,
      content: '保持轻松明快的日常呼吸感：善于从人物性格反差、嘴硬心软与无伤大雅的小乌龙中写出自然笑点。',
    }),
    module({
      id: 'native_tension_probe',
      name: '暗流试探',
      group: '文风与段落对话',
      kind: 'radio',
      radioGroup: '角色关系走向',
      enabled: false,
      slot: 'before_history',
      order: 530,
      content: '在角色对手戏中着重刻画欲言又止的试探与分寸拿捏，双方都在不动声色地掂量对方的真实意图。',
    }),
    module({
      id: 'native_tension_banter',
      name: '欢喜互怼',
      group: '文风与段落对话',
      kind: 'radio',
      radioGroup: '角色关系走向',
      enabled: false,
      slot: 'before_history',
      order: 540,
      content: '在熟悉角色的互动里融入机锋暗藏的互怼与拆台，嘴上不饶人却见默契与鲜活气，外人面前针锋相对、遇事时默契一致。',
    }),
    module({
      id: 'native_tension_fated',
      name: '克制宿命',
      group: '文风与段落对话',
      kind: 'radio',
      radioGroup: '角色关系走向',
      enabled: false,
      slot: 'before_history',
      order: 550,
      content: '在关键互动中保留克制深沉的分量感，过往承诺、旧物回响与未解因果静静压在字里行间。',
    }),
    module({
      id: 'native_tension_allies',
      name: '默契并肩',
      group: '文风与段落对话',
      kind: 'radio',
      radioGroup: '角色关系走向',
      enabled: false,
      slot: 'before_history',
      order: 560,
      content: '突出同伴间的信任与配合默契：无需冗长解释，一个眼神、半步补位便足以接住彼此的节奏。',
    }),
    module({
      id: 'native_tension_enemies',
      name: '恨海情天（对立到交心）',
      group: '文风与段落对话',
      kind: 'radio',
      radioGroup: '角色关系走向',
      enabled: false,
      slot: 'before_history',
      order: 570,
      content:
        '真切对立 → 被迫合作生出勉强敬意 → 动心引发克制与挣扎 → 危机中露怯托付。矛盾须有扎实的立场根基，绝不因一两次示好便烟消云散，每一次示弱都稀缺而有分量。',
    }),
    module({
      id: 'native_tension_first_crush',
      name: '情窦初开（慢热笨拙）',
      group: '文风与段落对话',
      kind: 'radio',
      radioGroup: '角色关系走向',
      enabled: false,
      slot: 'before_history',
      order: 580,
      content:
        '刻画初尝心动的慌乱与笨拙：刻意绕路偶遇、反复咀嚼对方随口说的话、对视闪躲、因一个细节雀跃或失落；节奏克制慢热，绝不油滑早熟。',
    }),
    module({
      id: 'native_tension_contract_love',
      name: '先婚后爱（契约生情）',
      group: '文风与段落对话',
      kind: 'radio',
      radioGroup: '角色关系走向',
      enabled: false,
      slot: 'before_history',
      order: 590,
      content:
        '始于一纸契约或利益同盟的客气相敬，在朝夕磨合、共渡外患与对外演戏中一点点生出裂痕与在意，亲近边界克制推进，从履行约定自然走向真心选择。',
    }),
    module({
      id: 'native_craft_sensory_first',
      name: '感受先行与活人视角（省去上帝定性）',
      group: '文风与段落对话',
      kind: 'toggle',
      enabled: true,
      slot: 'before_history',
      order: 600,
      content: `保持人类直觉视角，让感受先于概念：
- 感受先行：被拉住时先感到袖口紧了、掌心温度发烫，闻到味道先觉清苦再认出是药香；绝不用“这是一个友善的动作”“她在试图试探”等上帝视角的抽象定性词。
- 活人内声：注意力随偏心和当下急切游走，心理活动直接融入行文，省去生硬的“他想到/她感觉到/他意识到”，保留思绪原本的口语感与毛边。`,
    }),
    module({
      id: 'native_craft_dialogue_rhythm',
      name: '小说分段与短句自然对话（少用“某某说：”）',
      group: '文风与段落对话',
      kind: 'toggle',
      enabled: true,
      slot: 'before_history',
      order: 610,
      content: `保持小说体裁排版与干净的对白韵律：
- 小说分段：禁止旁白、心理与对话堆成密不透风的文字墙；不同人物开口说话必须另起一段，长短段自然交替，禁止列表、小标题或括号动作注释。
- 乒乓短句对白：台词简练鲜活、有来有往（单句中位约 12–16 字，整体对话占比约 30%–45%），允许打断、沉默与各说各话，严禁单人长篇汇报体独白；75% 以上台词优先直接引号起句或极短动作加逗号衔接，避免连续“某某说道：”的冒号播音腔。
- 去翻译腔与说书腔：避开欧化倒装翻译腔与“只当是/偏生”等旧说书口吻；同一个小物件不在镜头前连续霸占两轮以上。`,
    }),
    module({
      id: 'native_core_prose',
      name: '纯净正文与状态隔离',
      group: '文风与段落对话',
      kind: 'toggle',
      enabled: true,
      slot: 'before_history',
      order: 620,
      content:
        '只输出纯净小说正文（除显式开启的写前思考框协议外），绝不输出状态标签、JSONPatch、行动选项菜单、系统面板或作者旁白说明。',
    }),
    module({
      id: 'native_craft_bilingual_gloss',
      name: '外语与方言自动加括号翻译',
      group: '文风与段落对话',
      kind: 'toggle',
      enabled: false,
      slot: 'before_history',
      order: 630,
      content:
        '正文中若因角色设定、背景或口癖出现非简体中文内容（如外语、方言或生僻古语），紧跟在原句或原词后方用中文括号（）附上自然贴合语境的简体中文翻译。',
    }),
    module({
      id: 'native_craft_no_regional_slang',
      name: '去除京腔儿化音与高频口癖',
      group: '文风与段落对话',
      kind: 'toggle',
      enabled: false,
      slot: 'before_history',
      order: 640,
      content:
        '除人设明确规定外，中文对白与旁白统一使用标准自然普通话：避免无端掺杂“这事儿、门儿、爷们儿”等泛滥儿化音或东北/京片子腔调，也减少“呵、哟、啧、妈的”等高频口癖刷屏。',
    }),
    module({
      id: 'native_craft_scene_framing',
      name: '留场与切景（Enter Late, Leave Early）',
      group: '戏剧控场工艺',
      kind: 'toggle',
      enabled: true,
      slot: 'before_history',
      syncToDirector: true,
      order: 645,
      content: `按戏剧价值留场与切景，不从场景入口平铺直叙：
- 当本轮出现 Value Shift（立场、风险或公开信息发生实质变化）或 Subtext Tension（未解情绪悬置）时，拉近镜头细写反应、停顿与后果，不草率翻页。
- 出现 Dead Air（礼貌复读、信息原地打转）或玩家明确收尾离场时顺滑切景；但显式尊重「推进节奏」单选组：开启 native_pacing_slow 或处于短句对话态时，只防止原地复读，不强行跳景。
- 切景必须保留未完悬事与因果余波；跨日蒙太奇只留 1–2 条基于既有设定自然可见的生活痕迹，不堆砌摘要。`,
    }),
    module({
      id: 'native_craft_committed_action',
      name: '动作落地、具象线索与失败推进',
      group: '戏剧控场工艺',
      kind: 'toggle',
      enabled: true,
      slot: 'before_history',
      syncToDirector: true,
      order: 650,
      content: `让每个动作与线索产生可追溯的故事后果：
- Committed Action：动作一旦写出即成事实，立即呈现阻力、代价或环境回响，禁止暧昧悬停或事后抹消。
- Actionable Info：暗线与钩子须落成可感官互动的物件、字迹、痕迹或破绽，让角色与玩家有具体可查、可试、可误读的入口。
- Fail Forward：碰壁、僵局与失败必须带来新信息、新代价或替代路径，禁止只写“行不通”后原地复位。
- NPC 自主边界：关系停滞不等于故事停滞；局势推进可由环境、既有因果与玩家行动破局，不必硬塞 NPC 上门。`,
    }),
    module({
      id: 'native_craft_improv_gm',
      name: '即兴控场、质疑回收与暗线慢热',
      group: '戏剧控场工艺',
      kind: 'toggle',
      enabled: true,
      slot: 'before_history',
      syncToDirector: true,
      order: 655,
      content: `像即兴 GM 一样接住现场，同时守住既有因果：
- Prep Situations, Not Plots：只制造局势、压力与两难，不在同轮包办全部后果与和解，把关键抉择交还玩家。
- Soft / Hard Move：先给角色可回应的软试探与退让空间；只有触碰明确边界或后果已成熟时才下硬手，且让代价留在场上。
- Reincorporation & Retroactive Anchoring：玩家提出质疑时，优先回收前文细节、物件与既定设定圆场，不临时发明相冲规则。
- Slow Burn 防追喂：玩家刻意冷处理暗线时，表层承接日常，暗处缓慢蓄压；禁止下一轮立刻换载体硬追喂。`,
    }),

    // ==================== 槽位 3：热区中段（after_history · 位于记忆召回之后、行动之前，支持随机宏） ====================
    module({
      id: 'native_hot_entropy',
      name: '每轮随机切入角度与情绪微调（防套路化）',
      group: '每轮动态扰动',
      kind: 'toggle',
      enabled: true,
      slot: 'after_history',
      syncToDirector: true,
      order: 710,
      content: `本轮轻度灵感扰动（仅作破除模板化的参考，绝不生硬照搬或破坏当下氛围）：
- 切入切面：{{random::从一处细微的环境声响或光线变化起笔::从人物一个下意识的动作停顿或物件触碰起笔::从一句略带意外的岔话或反问切入::从气氛骤然安静半拍的微妙间隙切入::从某个旧物件或旧话茬勾起的短暂联想切入}}
- 情绪微调：{{random::比常规更克制保留三分，话只说七分::表面礼数或常态周全，暗里对某处细节留了心眼::带一点务实自嘲或不动声色的冷幽默::暗含一丝不易察觉的较劲或现实顾虑::顺着本心展现出一点反差感的坦率或嘴硬}}`,
    }),
    module({
      id: 'native_hot_random_incident',
      name: '偶尔带入贴合场景的生活小插曲',
      group: '每轮动态扰动',
      kind: 'toggle',
      enabled: false,
      slot: 'after_history',
      syncToDirector: true,
      order: 720,
      content:
        '在合乎当下情境且不破坏私密独处或主线节奏的前提下，偶尔自然带入一件细微的生活小插曲（如忽起的风声雨点、门外经过的动静、手中器物的小状况或一句意外岔话），为画面增添自然呼吸感，绝不喧宾夺主。',
    }),

    // ==================== 槽位 4：临笔尾部（post_action · 位于玩家行动之后、落笔之前，最高权重） ====================
    module({
      id: 'native_core_length',
      name: '单回篇幅要求',
      group: '篇幅与去 AI 味校准',
      kind: 'toggle',
      enabled: true,
      slot: 'post_action',
      order: 800,
      content:
        '本轮正文控制在{{length_range_text}}，通过多轮有来有往的实景互动与事件细节自然写厚，绝不靠空洞写景、总结抒情或长篇汇报独白凑字，亦不草草收束。',
    }),
    module({
      id: 'native_post_anti_ai_calibration',
      name: '禁用油腻套话、霸总烂梗与医学解剖词',
      group: '篇幅与去 AI 味校准',
      kind: 'toggle',
      enabled: true,
      slot: 'post_action',
      order: 810,
      content: `落笔硬净化校准（逐条避雷）：
- ✗ 禁用油腻网文与古早霸总词（嘴角勾起弧度、指节泛白、眼底掠过、眸光沉亮、微不可察、电光石火、不容置喙、三分讥笑、像石子投入湖面、像手术刀般、胸膛震动、喉咙滚出、拿你没办法、捏下巴、壁咚、攥手腕）。
- ✗ 禁用医用解剖词报菜名（腕骨、颧骨、锁骨、肩胛骨、脊椎、皮下、腺体、毛细血管、生理性的……）；✓ 改写“手腕发酸/脸颊烫/后背一紧”等常人直觉。
- ✗ 忌“总-分-总”机械拆解与旁白定性（“他陷入了沉思：先看了看门，又看了看杯子，显出几分谨慎”）；✓ 直接落笔具体动作与物象细节。`,
    }),
    module({
      id: 'native_post_no_negation_frame',
      name: '强力去否定对照框架（少用“不是……而是……”）',
      group: '篇幅与去 AI 味校准',
      kind: 'toggle',
      enabled: true,
      slot: 'post_action',
      order: 820,
      content:
        '刻意清理 AI 高频否定对照框架：少用或不用“不是……而是……”“没有……也没有……”“并非……只是……”“虽然……但是……”“与其……不如……”以及生硬的“因为/由于”因果解说，改用正面直陈的动作、画面与利落短句推进。',
    }),
    module({
      id: 'native_post_no_motif_loop',
      name: '高频动作防复读词表',
      group: '篇幅与去 AI 味校准',
      kind: 'toggle',
      enabled: true,
      slot: 'post_action',
      order: 830,
      content:
        '严禁跨回合反复复读同一招牌动作、固定神态或口癖。当前重点防复读词表：{{action_repeat_blacklist}}。\n每轮请结合当下器物、光影与站位长出新鲜自然的动作细节。',
    }),
    module({
      id: 'native_ending_adaptive_handoff',
      name: '自然留白，把决定权交给你',
      group: '结尾方式与写前自查',
      kind: 'radio',
      radioGroup: '每回结尾方式',
      enabled: true,
      slot: 'post_action',
      order: 840,
      content:
        '结尾落在正在发生的具象动作、未尽余味或待 {{protagonist}} 拍板的落子瞬间；严禁用“夜还很长”“一场风波正在酝酿”“他在赌”等旁白总结收尾，也绝不抛出“你选A还是B”式菜单提问。',
    }),
    module({
      id: 'native_ending_action_beat',
      name: '定格在动作或话音落地的瞬间',
      group: '结尾方式与写前自查',
      kind: 'radio',
      radioGroup: '每回结尾方式',
      enabled: false,
      slot: 'post_action',
      order: 850,
      content:
        '最后一句定格在一个利落的动作、视线交错或对方刚刚落地的话音上，嘎然而止留出半拍空白，绝不再补任何情绪解说或升华句。',
    }),
    module({
      id: 'native_ending_soft_close',
      name: '平缓收束，不强行制造悬念',
      group: '结尾方式与写前自查',
      kind: 'radio',
      radioGroup: '每回结尾方式',
      enabled: false,
      slot: 'post_action',
      order: 860,
      content:
        '弱化强迫式交互悬念，让场景随环境声响、光影流转或人物神态自然沉落留韵，不强行抛出急迫问题，亦不做旁白式主题总结。',
    }),
    module({
      id: 'native_cot_implicit',
      name: '静默自查（推荐 · 推理模型默认）',
      group: '结尾方式与写前自查',
      kind: 'radio',
      radioGroup: '写前自查方式',
      enabled: true,
      slot: 'post_action',
      order: 870,
      content: `落笔前在内部静默完成以下逐项自检，核验无误后直接输出纯正文（严禁将思考过程或任何思考标签打印到正文中）：
1. 紧扣本轮玩家行动的戏眼、当下时空地点与在场人物的真实关系立场，不草率圆场或说教洗白；
2. 严守世界公理与信息差防火墙，出场角色反应仅限其当场五感与已知信息，绝不跨视角读心；
3. 保持自然小说叙事质感、去套话与结尾留白交权，绝不混入未要求的状态更新标签或后台面板数据。`,
    }),
    module({
      id: 'native_cot_explicit_thoughtchain',
      name: '显示思考框自查（非推理模型按需开）',
      group: '结尾方式与写前自查',
      kind: 'radio',
      radioGroup: '写前自查方式',
      enabled: false,
      slot: 'post_action',
      order: 880,
      content: `正式落笔前，先在回复最开头用 <Thoughtchain>...</Thoughtchain> 做极简要点自检（总计 ≤180 字，逐条核对以下清单后立即闭合 </Thoughtchain>），闭合后空一行直接输出纯净正文：
1. 紧扣本轮玩家行动的戏眼、当下时空地点与在场人物的真实关系立场，不草率圆场或说教洗白；
2. 严守世界公理与信息差防火墙，出场角色反应仅限其当场五感与已知信息，绝不跨视角读心；
3. 保持自然小说叙事质感、去套话与结尾留白交权，绝不混入未要求的状态更新标签或后台面板数据。`,
    }),
    module({
      id: 'native_status_top_scene',
      name: '顶部状态栏 · 极简时间地点定场条（示例）',
      group: '顶部 / 尾部状态栏',
      kind: 'toggle',
      enabled: false,
      slot: 'post_action',
      order: 885,
      content: `每回正文开篇第一行固定输出一行极简视觉定场条：
〔时间 · 地点 · 天气/氛围〕
空一行后直接起笔正文。要求：
- 严格承接当前剧情历法、真实所处地点与环境氛围，整行 ≤25 字；
- 仅作视觉定场装饰，严禁夹带数值计算或任何后台状态更新标签；
- 若作品有专属格式约定，可直接在此修改括号样式与字段项。`,
    }),
    module({
      id: 'native_status_bottom_panel',
      name: '尾部状态栏 · 角色与场景速览面板（示例）',
      group: '顶部 / 尾部状态栏',
      kind: 'toggle',
      enabled: false,
      slot: 'post_action',
      order: 890,
      content: `每回正文结束后空一行，追加一块纯视觉速览状态栏（仅作展示，可配合「正则」组件美化渲染，并会被 \`<df-ornament>\` 防回灌规则自动隔离）：
<df-ornament type="status">
【当前场景】地点｜时间｜天气或氛围
【焦点状态】在场核心角色当下衣着/神态/姿态简述（仅限已显现信息）
【当下事务】眼前悬而未决的 1–2 件实务或线索
</df-ornament>
要求：严格基于本回已发生内容如实填写，严禁剧透未出场角色秘密，严禁输出 \`<UpdateVariable>\`、\`<JSONPatch>\` 等后台状态更新标签。`,
    }),

    // ==================== 槽位 5–7：后台辅助与专属调度（director / options / critic） ====================
    module({
      id: 'native_backend_director',
      name: '深谋导演分镜策划偏好',
      group: '后台辅助指令',
      kind: 'toggle',
      enabled: true,
      slot: 'director',
      order: 900,
      content:
        '策划三幕递进小节拍时，优先从角色各自利害算计、未尽线索与场景物理阻力中自然生发冲突；避免机械每回强插突发刺杀或巧合路人，确保结尾交权钩子具体落在一个可即刻回应的动作或抉择上。',
    }),
    module({
      id: 'native_options_balanced',
      name: '均衡正剧流',
      group: '后台辅助指令',
      kind: 'radio',
      radioGroup: '行动选项风格',
      enabled: true,
      slot: 'options',
      order: 910,
      content:
        '为 {{protagonist}} 生成 5 个紧扣当前局势的行动选项，严格覆盖「稳健破局 / 试探套话 / 关系交锋 / 暗手借势 / 切景推进」五个维度；每条 label 8–15 字，actionText 25–55 字使用正文对应人称直接描写 {{protagonist}} 的动作与对白（严禁替其他角色写反应），贴合人设且不擅自触发消耗受保护资源的付费技能，hint 简明点出潜在风险或走向（≤30 字）。',
    }),
    module({
      id: 'native_options_nuanced',
      name: '细腻情感流',
      group: '后台辅助指令',
      kind: 'radio',
      radioGroup: '行动选项风格',
      enabled: false,
      slot: 'options',
      order: 911,
      content:
        '为 {{protagonist}} 生成 5 个注重情绪纹理与心理推拉的行动选项，优先覆盖「本真第一反应 / 放慢感官细节 / 关系推拉试探 / 主动破冰或退守 / 偏离惯性的反预期选择」；每条 actionText 35–75 字，要求同时写出具体微动作、呼吸/视线停顿与一句自然口语台词或内声（仅写 {{protagonist}} 自身，严禁替他人反应），绝不油腻或越级恋爱脑。',
    }),
    module({
      id: 'native_options_immersive',
      name: '饱满小说代入流',
      group: '后台辅助指令',
      kind: 'radio',
      radioGroup: '行动选项风格',
      enabled: false,
      slot: 'options',
      order: 912,
      content:
        '为 {{protagonist}} 生成 5 个高代入感的小说级行动草稿，覆盖「日常烟火 / 明面博弈 / 情感试探 / 暗线布局 / 转场切入」五个方向；每条 actionText 60–110 字，直接写成一段完整可读的动作+神态+台词草稿，方便玩家点击即用并接出高质量长回复；严禁替其他角色写回响，不擅自扣减付费技能资源。',
    }),
    module({
      id: 'native_options_wildcard',
      name: '戏剧反转与整活流',
      group: '后台辅助指令',
      kind: 'radio',
      radioGroup: '行动选项风格',
      enabled: false,
      slot: 'options',
      order: 913,
      content:
        '为 {{protagonist}} 生成 5 个富有戏剧张力与新鲜感的行动选项：保留 2 条稳健推进，另 3 条须包含大胆试探底线、借势反将军或带点冷幽默/反套路的奇招；允许加入鲜活口语台词；label 简洁抓人，hint 可用戏外吐槽口吻提示“这招可能会翻车/对方大概率会炸毛”（≤30 字）；仍严禁OOC破坏核心人设或擅用付费技能。',
    }),
    module({
      id: 'native_options_intimate',
      name: '亲密升温与拉扯流',
      group: '后台辅助指令',
      kind: 'radio',
      radioGroup: '行动选项风格',
      enabled: false,
      slot: 'options',
      order: 914,
      content:
        '为 {{protagonist}} 生成 5 个面向关系升温或暧昧拉扯场景的行动选项，覆盖「温柔试探 / 主动拉近距离 / 口是心非或矜持退半步 / 放慢感官捕捉温度与呼吸 / 大胆越界」；重在情绪与触感张力，严禁粗暴强迫套话或医疗解剖词，绝不替对方写反应，日常正剧场景自动转为克制含蓄的关心与试探。',
    }),
    module({
      id: 'native_backend_critic',
      name: '成文终审校对标准',
      group: '后台辅助指令',
      kind: 'toggle',
      enabled: true,
      slot: 'critic',
      order: 920,
      content:
        '最小侵入式修复世界观硬红线、信息差穿帮、未授权扣分与违禁词问题；完整保留原段落节奏、文风质感、人称与字数，绝不输出任何思维链标签或额外说明。',
    }),
  ];

  return {
    schemaVersion: PRESET_SCHEMA_VERSION,
    id: DEFAULT_NATIVE_PRESET_ID,
    name: '造梦工坊 · 旗舰通用写作预设 v5',
    description:
      '以经典完整骨架融合高密度实战写作工艺：支持 7 槽位上下文流编排、主角/对手戏/抢话操控杆、蓝图化去照搬、去 AI 味具体纠偏与双模式自查。',
    sourceFormat: 'dreamforge',
    updatedAt: Date.now(),
    spec: { targetMinChars: 2200 },
    modules,
  };
}

function normalizeBlacklist(raw: string[] | undefined): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const clean = typeof item === 'string' ? item.trim() : '';
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

function applySpecPatchToDoc(doc: PresetDocument, patch: PresetSpecPatch): void {
  const currentMin = doc.spec?.targetMinChars ?? 2200;
  const nextMin =
    patch.targetMinChars !== undefined && Number.isFinite(Number(patch.targetMinChars))
      ? Math.max(50, Math.round(Number(patch.targetMinChars)))
      : currentMin;
  let nextMax = doc.spec?.targetMaxChars;
  if ('targetMaxChars' in patch) {
    const raw = patch.targetMaxChars;
    if (raw === null || raw === undefined || !Number.isFinite(Number(raw)) || Number(raw) <= 0) {
      nextMax = undefined;
    } else {
      nextMax = Math.round(Number(raw));
    }
  }
  if (nextMax !== undefined && nextMax < nextMin) {
    throw new Error('targetMaxChars 不得小于 targetMinChars');
  }
  let nextCadence = doc.spec?.narrativeCadence;
  if ('narrativeCadence' in patch) {
    nextCadence =
      patch.narrativeCadence === 'novel' || patch.narrativeCadence === 'dialogue'
        ? patch.narrativeCadence
        : undefined;
  }
  const nextBlacklist =
    'actionRepeatBlacklist' in patch
      ? normalizeBlacklist(patch.actionRepeatBlacklist)
      : doc.spec?.actionRepeatBlacklist;
  let nextCadencePrompts: CadencePrompts = doc.spec?.cadencePrompts
    ? { ...doc.spec.cadencePrompts }
    : {};
  if ('cadencePrompts' in patch) {
    const cadencePatch = patch.cadencePrompts;
    if (cadencePatch === null) {
      nextCadencePrompts = {};
    } else if (cadencePatch && typeof cadencePatch === 'object') {
      for (const key of ['novel', 'dialogue'] as const) {
        if (!(key in cadencePatch)) continue;
        const value = cadencePatch[key];
        if (value === null || value === undefined) {
          delete nextCadencePrompts[key];
        } else if (typeof value === 'string') {
          const clean = value.trim().slice(0, 4000);
          if (clean) nextCadencePrompts[key] = clean;
          else delete nextCadencePrompts[key];
        }
      }
    }
  }
  const cadencePrompts = normalizeCadencePrompts(nextCadencePrompts);
  let nextInject = doc.spec?.injectCadencePrompt;
  if ('injectCadencePrompt' in patch) {
    const rawInject = patch.injectCadencePrompt;
    nextInject = rawInject === true || rawInject === false ? rawInject : undefined;
  }
  doc.spec = {
    targetMinChars: nextMin,
    ...(nextMax !== undefined ? { targetMaxChars: nextMax } : {}),
    ...(nextCadence ? { narrativeCadence: nextCadence } : {}),
    ...(cadencePrompts ? { cadencePrompts } : {}),
    ...(nextInject !== undefined ? { injectCadencePrompt: nextInject } : {}),
    ...(nextBlacklist !== undefined ? { actionRepeatBlacklist: nextBlacklist } : {}),
  };
}

export function normalizePresetDocument(raw: unknown): PresetDocument | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const parsed = ImportedPresetDocumentSchema.safeParse(raw);
  if (!parsed.success) return null;
  const data = parsed.data;
  if (!data.id) return null;
  const seenIds = new Set<string>();
  const radioWinner = new Set<string>();
  const modules: PresetModule[] = data.modules.map((item) => {
    if (seenIds.has(item.id)) throw new Error(`Duplicate preset module id: ${item.id}`);
    seenIds.add(item.id);
    let enabled = item.enabled;
    const radioGroup = item.kind === 'radio' ? item.radioGroup : undefined;
    if (enabled && radioGroup) {
      if (radioWinner.has(radioGroup)) enabled = false;
      else radioWinner.add(radioGroup);
    }
    return {
      id: item.id,
      name: item.name,
      group: item.group,
      kind: item.kind,
      ...(radioGroup ? { radioGroup } : {}),
      enabled,
      slot: item.slot,
      ...(item.syncToDirector ? { syncToDirector: true } : {}),
      order: item.order,
      content: item.content,
      ...(item.sourceIdentifier ? { sourceIdentifier: item.sourceIdentifier } : {}),
    };
  });
  const ownerWorldPackId = data.ownerWorldPackId?.trim() || undefined;
  let normalizedSpec: NarrativeSpec | undefined;
  if (data.spec) {
    const blacklist = normalizeBlacklist(data.spec.actionRepeatBlacklist);
    const cadencePrompts = normalizeCadencePrompts(data.spec.cadencePrompts);
    normalizedSpec = {
      targetMinChars: Math.round(data.spec.targetMinChars),
      ...(data.spec.targetMaxChars !== undefined ? { targetMaxChars: Math.round(data.spec.targetMaxChars) } : {}),
      ...(data.spec.narrativeCadence ? { narrativeCadence: data.spec.narrativeCadence } : {}),
      ...(cadencePrompts ? { cadencePrompts } : {}),
      ...(data.spec.injectCadencePrompt !== undefined ? { injectCadencePrompt: data.spec.injectCadencePrompt } : {}),
      ...(blacklist !== undefined ? { actionRepeatBlacklist: blacklist } : {}),
    };
  }
  return {
    schemaVersion: PRESET_SCHEMA_VERSION,
    id: data.id,
    name: data.name,
    description: data.description || '',
    sourceFormat: 'dreamforge',
    ...(ownerWorldPackId ? { ownerWorldPackId } : {}),
    updatedAt: Number.isFinite(data.updatedAt) ? Number(data.updatedAt) : Date.now(),
    ...(normalizedSpec ? { spec: normalizedSpec } : {}),
    ...(data.textRules
      ? {
          textRules: data.textRules.map((rule) => ({
            ...(rule as TextTransformRule),
            order: typeof rule.order === 'number' && Number.isFinite(rule.order) ? rule.order : 100,
          })),
        }
      : {}),
    modules,
  };
}

export function parseImportedNativePreset(
  rawJson: unknown,
  options?: { id?: string; name?: string; ownerWorldPackId?: string },
): PresetDocument {
  if (!rawJson || typeof rawJson !== 'object' || Array.isArray(rawJson)) {
    throw new PresetImportValidationError('导入失败：JSON 根节点必须是对象');
  }
  const probe = rawJson as Record<string, unknown>;
  if (Array.isArray(probe.prompts) && !Array.isArray(probe.modules)) {
    throw new PresetImportValidationError('检测到 SillyTavern 原生预设结构：主程序仅支持造梦工坊原生 PresetDocument v5 JSON 导入');
  }
  if (probe.schemaVersion !== PRESET_SCHEMA_VERSION) {
    throw new PresetImportValidationError(
      `不支持直接导入 schemaVersion=${String(probe.schemaVersion)} 预设，请先离线升级为 schemaVersion=${PRESET_SCHEMA_VERSION} 原生格式`,
    );
  }
  const candidate = { ...probe, ...(options?.name?.trim() ? { name: options.name.trim() } : {}) };
  const parsed = ImportedPresetDocumentSchema.safeParse(candidate);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    const loc = first?.path?.length ? `${first.path.join('.')}: ` : '';
    throw new PresetImportValidationError(`预设 JSON 校验失败（${loc}${first?.message || '格式不符合规范'}）`);
  }
  const ownerWorldPackId = options?.ownerWorldPackId?.trim() || undefined;
  const normalized = normalizePresetDocument({
    ...parsed.data,
    id: options?.id?.trim() || `preset_${crypto.randomBytes(4).toString('hex')}`,
    ownerWorldPackId,
  });
  if (!normalized) throw new PresetImportValidationError('预设 JSON 校验失败：归一化结果为空');
  normalized.name = options?.name?.trim() || parsed.data.name;
  normalized.updatedAt = Date.now();
  return normalized;
}

export function normalizePresetNameKey(name: string): string {
  return name.trim().toLowerCase();
}

export function isPresetUsableByWorldPack(
  preset: Pick<PresetDocument, 'ownerWorldPackId'>,
  worldPackId?: string,
): boolean {
  return !preset.ownerWorldPackId || (Boolean(worldPackId) && preset.ownerWorldPackId === worldPackId);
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
    if (!normalized) throw new Error(`Invalid preset document: ${preset?.id}`);
    normalized.schemaVersion = PRESET_SCHEMA_VERSION;
    normalized.sourceFormat = 'dreamforge';
    normalized.updatedAt = Date.now();
    const fp = this.filePath(normalized.id);
    const tmp = `${fp}.${process.pid}.${Date.now()}.tmp`;
    try {
      fs.writeFileSync(tmp, JSON.stringify(normalized, null, 2), 'utf8');
      fs.renameSync(tmp, fp);
    } catch (err) {
      try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch { /* ignore cleanup failure */ }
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
        console.warn(`[PresetEngine] 预设不是有效 v${PRESET_SCHEMA_VERSION} 格式，已跳过: ${fp}`);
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
    const docs: PresetDocument[] = [];
    for (const file of fs.readdirSync(this.dir).filter((name) => name.endsWith('.preset.json')).sort()) {
      const doc = this.get(file.replace(/\.preset\.json$/, ''));
      if (doc) docs.push(doc);
    }
    const defaultGeneralId = getPersistedDefaultGeneralPresetId() || DEFAULT_NATIVE_PRESET_ID;
    return docs.sort((a, b) => {
      const aGeneral = a.ownerWorldPackId ? 0 : 1;
      const bGeneral = b.ownerWorldPackId ? 0 : 1;
      if (aGeneral !== bGeneral) return bGeneral - aGeneral;
      const aDefault = !a.ownerWorldPackId && a.id === defaultGeneralId ? 1 : 0;
      const bDefault = !b.ownerWorldPackId && b.id === defaultGeneralId ? 1 : 0;
      return bDefault - aDefault || b.updatedAt - a.updatedAt;
    });
  }

  public listGeneralPresets(): PresetDocument[] {
    return this.list().filter((p) => !p.ownerWorldPackId);
  }

  public listExclusivePresets(): PresetDocument[] {
    return this.list().filter((p) => Boolean(p.ownerWorldPackId));
  }

  public findExclusiveForWorldPack(worldPackId?: string): PresetDocument | null {
    const clean = worldPackId?.trim();
    if (!clean) return null;
    const matches = this.list()
      .filter((p) => p.ownerWorldPackId === clean)
      .sort((a, b) => b.updatedAt - a.updatedAt);
    return matches[0] || null;
  }

  public hasDuplicateGeneralPresetName(name: string, excludeId?: string): boolean {
    const key = normalizePresetNameKey(name);
    if (!key) return false;
    return this.listGeneralPresets().some(
      (p) => p.id !== excludeId && normalizePresetNameKey(p.name) === key,
    );
  }

  public buildUniqueGeneralPresetName(baseName: string, excludeId?: string): string {
    const clean = baseName.trim() || '新建通用预设';
    if (!this.hasDuplicateGeneralPresetName(clean, excludeId)) return clean;
    for (let i = 2; i < 1000; i += 1) {
      const candidate = `${clean}（${i}）`;
      if (!this.hasDuplicateGeneralPresetName(candidate, excludeId)) return candidate;
    }
    return `${clean}（${Date.now().toString(36)}）`;
  }

  public resolveDefaultGeneralPreset(preferredId?: string): PresetDocument | null {
    const candidateId = (preferredId ?? getPersistedDefaultGeneralPresetId())?.trim();
    if (candidateId) {
      const preferred = this.get(candidateId);
      if (preferred && !preferred.ownerWorldPackId) return preferred;
    }
    const nativePreset = this.get(DEFAULT_NATIVE_PRESET_ID);
    if (nativePreset && !nativePreset.ownerWorldPackId) return nativePreset;
    const general = this.listGeneralPresets();
    if (general.length > 0) return general[0];
    return this.list()[0] || null;
  }

  public resolveDefaultGeneralPresetId(preferredId?: string): string | null {
    return this.resolveDefaultGeneralPreset(preferredId)?.id || null;
  }

  public syncExclusivePresetName(presetId: string, worldPackTitle: string): PresetDocument | null {
    const doc = this.get(presetId);
    if (!doc || !doc.ownerWorldPackId) return doc;
    const cleanTitle = worldPackTitle.trim();
    if (!cleanTitle || doc.name === cleanTitle) return doc;
    doc.name = cleanTitle;
    return this.save(doc);
  }

  public resolveForSave(
    savePresetId: string,
    options?: { worldPackId?: string },
  ): { preset: PresetDocument; fallbackFromPresetId?: string } | null {
    const exact = savePresetId ? this.get(savePresetId) : null;
    if (exact) return { preset: exact };

    const wpId = options?.worldPackId;
    const exclusive = this.findExclusiveForWorldPack(wpId);
    if (exclusive) {
      return { preset: exclusive, fallbackFromPresetId: savePresetId || undefined };
    }
    const defaultGeneral = this.resolveDefaultGeneralPreset();
    if (defaultGeneral) {
      return { preset: defaultGeneral, fallbackFromPresetId: savePresetId || undefined };
    }
    return null;
  }

  public ensureDefaultPreset(): PresetDocument {
    return this.get(DEFAULT_NATIVE_PRESET_ID) || this.save(buildDefaultNativePreset());
  }

  public syncBuiltinModules(presetId: string): { preset: PresetDocument; addedModuleIds: string[] } {
    const preset = this.get(presetId);
    if (!preset) throw new Error(`Preset not found: ${presetId}`);
    const existingIds = new Set(preset.modules.map((item) => item.id));
    let maxOrder = preset.modules.reduce((max, item) => Math.max(max, item.order), 0);
    const addedModuleIds: string[] = [];
    for (const builtin of buildDefaultNativePreset().modules) {
      if (existingIds.has(builtin.id)) continue;
      const next = { ...structuredClone(builtin), order: 0 };
      if (next.enabled && next.kind === 'radio' && next.radioGroup) {
        const groupAlreadyEnabled = preset.modules.some(
          (item) => item.enabled && item.kind === 'radio' && item.radioGroup === next.radioGroup,
        );
        if (groupAlreadyEnabled) next.enabled = false;
      }
      if (
        next.enabled &&
        next.radioGroup === '行动选项风格' &&
        preset.modules.some((item) => item.id === 'native_backend_options' && item.enabled)
      ) {
        next.enabled = false;
      }
      maxOrder += 10;
      preset.modules.push({ ...next, order: maxOrder });
      existingIds.add(builtin.id);
      addedModuleIds.push(builtin.id);
    }
    return {
      preset: addedModuleIds.length > 0 ? this.save(preset) : preset,
      addedModuleIds,
    };
  }

  public detachToGeneralPreset(presetId: string): PresetDocument | null {
    const doc = this.get(presetId);
    if (!doc) return null;
    if (!doc.ownerWorldPackId) return doc;
    delete doc.ownerWorldPackId;
    doc.name = this.buildUniqueGeneralPresetName(doc.name, doc.id);
    return this.save(doc);
  }

  public delete(id: string): boolean {
    const fp = this.filePath(id);
    if (!fs.existsSync(fp)) return false;
    fs.unlinkSync(fp);
    return true;
  }

  public patchMeta(presetId: string, patch: Partial<Pick<PresetDocument, 'name' | 'description' | 'textRules'>>): PresetDocument {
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
    if (doc.modules.some((item) => item.id === mod.id)) throw new Error(`Module id already exists: ${mod.id}`);
    if (mod.enabled && mod.kind === 'radio' && mod.radioGroup) {
      for (const item of doc.modules) if (item.radioGroup === mod.radioGroup) item.enabled = false;
    }
    doc.modules.push(mod);
    return this.save(doc);
  }

  public deleteModule(presetId: string, moduleId: string): PresetDocument {
    const doc = this.get(presetId);
    if (!doc) throw new Error(`Preset not found: ${presetId}`);
    doc.modules = doc.modules.filter((item) => item.id !== moduleId);
    return this.save(doc);
  }

  public reorderModules(presetId: string, orderedModuleIds: string[]): PresetDocument {
    const doc = this.get(presetId);
    if (!doc) throw new Error(`Preset not found: ${presetId}`);
    const byId = new Map(doc.modules.map((item) => [item.id, item]));
    const next: PresetModule[] = [];
    const seen = new Set<string>();
    for (const id of orderedModuleIds) {
      const item = byId.get(id);
      if (item && !seen.has(id)) { seen.add(id); next.push(item); }
    }
    for (const item of [...doc.modules].sort((a, b) => a.order - b.order)) {
      if (!seen.has(item.id)) { seen.add(item.id); next.push(item); }
    }
    next.forEach((item, index) => { item.order = (index + 1) * 10; });
    doc.modules = next;
    return this.save(doc);
  }

  public copyModulesFrom(
    targetPresetId: string,
    sourcePresetId: string,
    moduleIds: string[],
    options?: { targetGroup?: string; targetSlot?: PresetSlot },
  ): { preset: PresetDocument; copiedIds: string[] } {
    const target = this.get(targetPresetId);
    const source = this.get(sourcePresetId);
    if (!target) throw new Error(`Preset not found: ${targetPresetId}`);
    if (!source) throw new Error(`Source preset not found: ${sourcePresetId}`);
    const wanted = new Set(moduleIds);
    const picked = source.modules.filter((item) => wanted.has(item.id)).sort((a, b) => a.order - b.order);
    if (picked.length === 0) throw new Error('未找到任何待复制的源模块');
    const ids = new Set(target.modules.map((item) => item.id));
    let maxOrder = target.modules.reduce((max, item) => Math.max(max, item.order), 0);
    const copiedIds: string[] = [];
    for (const src of picked) {
      let id = `mod_${crypto.randomBytes(4).toString('hex')}`;
      while (ids.has(id)) id = `mod_${crypto.randomBytes(4).toString('hex')}`;
      ids.add(id);
      maxOrder += 10;
      const radioGroup = src.kind === 'radio' ? src.radioGroup : undefined;
      const conflict = Boolean(src.enabled && radioGroup && target.modules.some((item) => item.enabled && item.kind === 'radio' && item.radioGroup === radioGroup));
      const nextSlot = options?.targetSlot || src.slot;
      const allowDirectorSync = Boolean(
        src.syncToDirector && isMainPresetSlot(nextSlot),
      );
      target.modules.push({
        id,
        name: src.name,
        group: options?.targetGroup?.trim() || src.group,
        kind: src.kind,
        ...(radioGroup ? { radioGroup } : {}),
        enabled: conflict ? false : src.enabled,
        slot: nextSlot,
        ...(allowDirectorSync ? { syncToDirector: true } : {}),
        order: maxOrder,
        content: src.content,
        sourceIdentifier: `${source.id}:${src.id}`,
      });
      copiedIds.push(id);
    }
    return { preset: this.save(target), copiedIds };
  }

  public importNativePreset(rawJson: unknown, options?: { id?: string; name?: string; ownerWorldPackId?: string }): PresetDocument {
    return this.save(parseImportedNativePreset(rawJson, options));
  }

  public compileAllAgentsPreview(preset: PresetDocument, vars?: PresetInterpolationVars): Record<PresetCompileAgent, CompiledAgentPreset> {
    return {
      writer: this.compileForAgent(preset, 'writer', vars),
      director: this.compileForAgent(preset, 'director', vars),
      options: this.compileForAgent(preset, 'options', vars),
      critic: this.compileForAgent(preset, 'critic', vars),
    };
  }

  public patchModule(
    presetId: string,
    moduleId: string,
    patch: Partial<Pick<PresetModule, 'enabled' | 'slot' | 'syncToDirector' | 'group' | 'kind' | 'radioGroup' | 'order' | 'content' | 'name'>>,
  ): PresetDocument {
    const doc = this.get(presetId);
    if (!doc) throw new Error(`Preset not found: ${presetId}`);
    const target = doc.modules.find((item) => item.id === moduleId);
    if (!target) throw new Error(`Module not found: ${moduleId}`);
    const nextKind = patch.kind ?? target.kind;
    const nextRadioGroup = nextKind === 'radio'
      ? (patch.radioGroup !== undefined ? patch.radioGroup.trim() || undefined : target.radioGroup)
      : undefined;
    const nextEnabled = patch.enabled ?? target.enabled;
    if (nextEnabled && nextKind === 'radio' && nextRadioGroup) {
      for (const item of doc.modules) if (item.id !== target.id && item.radioGroup === nextRadioGroup) item.enabled = false;
    }
    if (patch.enabled !== undefined) target.enabled = patch.enabled;
    if (patch.slot !== undefined) target.slot = patch.slot;
    const supportsSync = isMainPresetSlot(target.slot);
    if (!supportsSync) {
      delete target.syncToDirector;
    } else if (patch.syncToDirector !== undefined) {
      if (patch.syncToDirector) target.syncToDirector = true;
      else delete target.syncToDirector;
    }
    if (patch.group !== undefined) target.group = patch.group.trim() || target.group;
    if (patch.kind !== undefined) target.kind = nextKind;
    if (patch.kind !== undefined || patch.radioGroup !== undefined) {
      if (nextRadioGroup) target.radioGroup = nextRadioGroup;
      else delete target.radioGroup;
    }
    if (patch.order !== undefined && Number.isFinite(Number(patch.order))) target.order = Number(patch.order);
    if (patch.content !== undefined) target.content = patch.content;
    if (patch.name !== undefined) target.name = patch.name.trim() || target.name;
    return this.save(doc);
  }

  public patchSpec(presetId: string, patch: PresetSpecPatch): PresetDocument {
    const doc = this.get(presetId);
    if (!doc) throw new Error(`Preset not found: ${presetId}`);
    applySpecPatchToDoc(doc, patch);
    return this.save(doc);
  }

  public applyBatchDraft(presetId: string, draft: PresetBatchDraft): PresetDocument {
    const doc = this.get(presetId);
    if (!doc) throw new Error(`Preset not found: ${presetId}`);
    if (draft.name !== undefined) doc.name = draft.name.trim() || doc.name;
    if (draft.description !== undefined) doc.description = draft.description;
    if (draft.textRules !== undefined) doc.textRules = draft.textRules;
    if (draft.spec !== undefined) applySpecPatchToDoc(doc, draft.spec);
    if (draft.moduleStates !== undefined) {
      for (const state of draft.moduleStates) {
        const target = doc.modules.find((item) => item.id === state.id);
        if (!target) throw new Error(`Module not found: ${state.id}`);
        if (state.enabled !== undefined) {
          if (state.enabled && target.kind === 'radio' && target.radioGroup) {
            for (const item of doc.modules) {
              if (item.id !== target.id && item.radioGroup === target.radioGroup) {
                item.enabled = false;
              }
            }
          }
          target.enabled = state.enabled;
        }
        if (state.syncToDirector !== undefined) {
          if (!isMainPresetSlot(target.slot)) delete target.syncToDirector;
          else if (state.syncToDirector) target.syncToDirector = true;
          else delete target.syncToDirector;
        }
      }
      for (const item of doc.modules) {
        if (!isMainPresetSlot(item.slot)) delete item.syncToDirector;
      }
    }
    if (draft.orderedModuleIds !== undefined) {
      const byId = new Map(doc.modules.map((item) => [item.id, item]));
      const next: PresetModule[] = [];
      const seen = new Set<string>();
      for (const id of draft.orderedModuleIds) {
        const item = byId.get(id);
        if (item && !seen.has(id)) {
          seen.add(id);
          next.push(item);
        }
      }
      for (const item of [...doc.modules].sort((a, b) => a.order - b.order)) {
        if (!seen.has(item.id)) {
          seen.add(item.id);
          next.push(item);
        }
      }
      next.forEach((item, index) => {
        item.order = (index + 1) * 10;
      });
      doc.modules = next;
    }
    return this.save(doc);
  }

  public compileForAgent(preset: PresetDocument, agent: PresetCompileAgent, vars?: PresetInterpolationVars): CompiledAgentPreset {
    const lengthVars = resolveLengthVars(preset.spec, vars);
    const motifModule = preset.modules.find((item) => item.id === 'native_post_no_motif_loop');
    const interpolationVars: PresetInterpolationVars = {
      ...vars,
      targetMinCharsOverride: lengthVars.targetMinChars,
      targetMaxCharsOverride: lengthVars.targetMaxChars,
      actionRepeatBlacklist:
        motifModule && !motifModule.enabled ? [] : preset.spec?.actionRepeatBlacklist,
    };
    const active = preset.modules.filter((item) => {
      if (!item.enabled) return false;
      if (agent === 'writer') return isMainPresetSlot(item.slot);
      if (agent === 'director') return (isMainPresetSlot(item.slot) && item.syncToDirector === true) || item.slot === 'director';
      return item.slot === agent;
    }).sort((a, b) => a.order - b.order);
    const slotTexts: Record<PresetSlot, string> = {
      system_top: '',
      before_history: '',
      after_history: '',
      post_action: '',
      director: '',
      options: '',
      critic: '',
    };
    const parts: Record<PresetSlot, string[]> = {
      system_top: [], before_history: [], after_history: [], post_action: [], director: [], options: [], critic: [],
    };
    for (const item of active) {
      let content = interpolatePresetText(item.content, interpolationVars);
      // 仅热区（after_history / post_action）允许展开随机宏，绝不污染 L0 极冷缓存
      if (item.slot === 'after_history' || item.slot === 'post_action') content = expandHotRandomMacros(content);
      parts[item.slot].push(`<module name="${escapeXmlAttr(interpolatePresetText(item.name, interpolationVars))}">\n${content}\n</module>`);
    }
    for (const slot of Object.keys(parts) as PresetSlot[]) slotTexts[slot] = parts[slot].join('\n\n');
    const backendText = agent === 'options' ? slotTexts.options : agent === 'critic' ? slotTexts.critic : '';
    const directorBefore = agent === 'director'
      ? [slotTexts.before_history, slotTexts.director].filter(Boolean).join('\n\n')
      : '';
    return {
      systemTopText: backendText ? '' : slotTexts.system_top,
      beforeHistoryText: backendText || (agent === 'director' ? directorBefore : slotTexts.before_history),
      afterHistoryText: backendText ? '' : slotTexts.after_history,
      postActionText: backendText ? '' : slotTexts.post_action,
      slotTexts,
      activeCount: active.length,
      targetMinChars: lengthVars.targetMinChars,
      ...(lengthVars.targetMaxChars !== undefined ? { targetMaxChars: lengthVars.targetMaxChars } : {}),
      lengthVars,
      spec: preset.spec,
    };
  }
}
