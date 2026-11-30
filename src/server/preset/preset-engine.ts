import fs from 'node:fs';
import path from 'node:path';
import type {
  NarrativeSpec,
  PresetDocument,
  PresetModule,
  PresetTargetAgent,
} from '../../shared/types.js';
import { PRESETS_DIR } from '../config.js';

export interface PresetInterpolationVars {
  protagonist?: string;
  companion?: string;
  targetMinCharsOverride?: number;
  targetMaxCharsOverride?: number;
}

export interface CompiledAgentPreset {
  coldText: string;
  hotText: string;
  activeCount: number;
  targetMinChars: number;
  targetMaxChars?: number;
  spec?: NarrativeSpec;
}

const POV_TEXT: Record<NarrativeSpec['pov'], string> = {
  first: '第一人称（“我”）叙述，严格受限当前焦点人物的所见所闻与认知边界',
  second: '第二人称（称呼 {{protagonist}} 为“你”，其余人物用姓名或“他/她”），严格贴合当下可感范围',
  third_limited: '第三人称限知视角（全员以姓名或“他/她”称呼），贴合当前焦点人物感知边界，不跨视角读心',
  third_omniscient: '第三人称全知视角，可克制切换多方镜头呈现群像局势与潜台词',
};

const FOCUS_TEXT: Record<NarrativeSpec['focus'], string> = {
  protagonist: '镜头紧贴 {{protagonist}} 的感知、处境与判断展开',
  companion: '镜头主要锚定 {{companion}} 的微表情、动作节奏与暗流反应',
  ensemble: '镜头平等照顾在场各位重要角色，呈现多方立场与群像张力',
  floating: '镜头随戏剧张力自由游走，哪里戏眼最亮笔墨便自然落向何处',
};

const AGENCY_TEXT: Record<NarrativeSpec['agencyMode'], string> = {
  strict_no_godmoding:
    '严格不抢话：绝不替 {{protagonist}} 开口说话、代做决定或虚构内心独白，仅将玩家输入视为既成事实并刻画外界与他人的真实回响',
  light_polish:
    '轻度润色续写：保留玩家输入原意自然融入开篇，可补充贴合人设的微动作与简短应答，但关键表态与重大决定留给玩家',
  full_novel_flow:
    '完全小说流：将包括 {{protagonist}} 在内的全员视作完整文学人物自然书写对话与细节，但在关键战略定策或核心表态前收束留钩交权给玩家',
};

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

function compileSpecBlock(
  spec: NarrativeSpec,
  targetAgent: PresetTargetAgent,
  vars?: PresetInterpolationVars,
): string {
  if (targetAgent === 'writer') {
    const lines: string[] = ['【结构化叙事规格（Narrative Spec）】'];
    lines.push(`- 人称视角：${POV_TEXT[spec.pov]}`);
    lines.push(`- 叙事重心：${FOCUS_TEXT[spec.focus]}`);
    lines.push(`- 玩家主体边界：${AGENCY_TEXT[spec.agencyMode]}`);
    const effectiveMin = vars?.targetMinCharsOverride ?? spec.targetMinChars;
    const effectiveMax = vars?.targetMaxCharsOverride ?? spec.targetMaxChars;
    if (effectiveMax && effectiveMax > effectiveMin) {
      lines.push(`- 目标篇幅：约 ${effectiveMin}–${effectiveMax} 汉字，不注水亦不草草收束`);
    } else if (effectiveMax && effectiveMax <= effectiveMin) {
      lines.push(`- 目标篇幅：约 ${effectiveMin}–${effectiveMax} 汉字`);
    } else {
      lines.push(`- 目标篇幅：不少于 ${effectiveMin} 汉字（上不封顶），靠扎实场景推进与多轮实景互动自然写厚`);
    }
    if (spec.dialogueMedianChars || spec.noColonRatioTarget || spec.dialogueRatioHint) {
      const parts: string[] = [];
      if (spec.dialogueMedianChars) parts.push(`单句台词力求简练有锋芒（中位约 ${spec.dialogueMedianChars} 字）`);
      if (spec.noColonRatioTarget) {
        parts.push(`${Math.round(spec.noColonRatioTarget * 100)}% 以上台词直接引号起句或极短动作加逗号衔接，避免连续冒号播音腔`);
      }
      if (spec.dialogueRatioHint) parts.push(`对话篇幅占比约 ${spec.dialogueRatioHint}，留足动作、沉默与环境质感`);
      lines.push(`- 对白与节奏：${parts.join('；')}`);
    }
    if (spec.proseFormatHint) {
      lines.push(`- 体裁规范：${spec.proseFormatHint}`);
    }
    return interpolatePresetText(lines.join('\n'), vars);
  }

  if (targetAgent === 'director') {
    const lines: string[] = ['【导演规格锚点】'];
    if (spec.pacingHint) lines.push(`- 叙事节奏：${spec.pacingHint}`);
    if (spec.atmosphereHint) lines.push(`- 总体氛围：${spec.atmosphereHint}`);
    lines.push(`- 交权边界：${AGENCY_TEXT[spec.agencyMode]}`);
    return interpolatePresetText(lines.join('\n'), vars);
  }

  return '';
}

/**
 * 构建 100% 跨题材通用、零具体作品名、四层正交解耦的「造梦工坊原生叙事预设 v2」
 */
export function buildDefaultNativePreset(): PresetDocument {
  const modules: PresetModule[] = [
    // ==================== Layer 2: writerCraft (L0 极冷 · 文风与笔法) ====================
    {
      id: 'native_style_crisp',
      name: '主文风（单选）：克制白描 · 凌厉畅读',
      group: '一、文风与笔法（L0 极冷）',
      kind: 'radio',
      radioGroup: '主文风',
      enabled: true,
      targetAgent: 'writer',
      cacheTier: 'cold',
      layer: 'writerCraft',
      order: 10,
      content:
        '- 行文干净平白、克制锋利、零阅读摩擦：把人物心机、情感与局势落在具体器物、实务细节、利害盘算与动作停顿上，借务实反差自然带出冷幽默，绝不端架子念散文或靠形容词堆砌。\n- 对话有来有往、短促鲜活，严禁单人连说百字汇报体独白；优先直接引号起句或极短动作＋逗号衔接，杜绝连续冒号播音腔。',
    },
    {
      id: 'native_style_cinematic',
      name: '主文风（单选）：电影光影 · 氛围沉浸',
      group: '一、文风与笔法（L0 极冷）',
      kind: 'radio',
      radioGroup: '主文风',
      enabled: false,
      targetAgent: 'writer',
      cacheTier: 'cold',
      layer: 'writerCraft',
      order: 20,
      content:
        '- 以镜头语言与感官质感推动叙事：善用光线明暗、环境声响、空间距离与微表情留白烘托情绪张力，长短句错落有致，注重沉浸氛围与余韵。',
    },
    {
      id: 'native_craft_show_dont_tell',
      name: '平铺直叙与感受先行',
      group: '一、文风与笔法（L0 极冷）',
      kind: 'toggle',
      enabled: true,
      targetAgent: 'writer',
      cacheTier: 'cold',
      layer: 'writerCraft',
      order: 30,
      content:
        '- 只写人物确实做了什么、怎么做的，绝不用旁白替人物贴上“她很谨慎”“他很温柔”这类标签；第一感官永远先于抽象定性，省去生硬的“因为/由于”与“不是……而是……”否定对照水字数。',
    },
    {
      id: 'native_craft_anti_cliche',
      name: '去八股、去油腻与去人机腔',
      group: '一、文风与笔法（L0 极冷）',
      kind: 'toggle',
      enabled: true,
      targetAgent: 'writer',
      cacheTier: 'cold',
      layer: 'writerCraft',
      order: 40,
      content:
        '- 禁用油腻套话与工业糖精（嘴角勾起弧度、指节泛白、眼底掠过、眸光沉亮、微不可察、电光石火、不容置喙、像石子投入湖面泛起涟漪、像手术刀般解剖、胸膛震动、喉咙滚出、生理性的……）；禁用医用解剖词替代日常身体部位；每轮长出贴合当下场景的新鲜动作，绝不跨轮机械复读同一招牌动作；禁用括号包裹动作。',
    },
    {
      id: 'native_craft_dialogue_balance',
      name: '对话留白与收束落点',
      group: '一、文风与笔法（L0 极冷）',
      kind: 'toggle',
      enabled: true,
      targetAgent: 'writer',
      cacheTier: 'cold',
      layer: 'writerCraft',
      order: 50,
      content:
        '- 严禁写成纯剧本式无穿插对话流：以动作、停顿、器物触碰与环境光影撑起潜台词；每轮收笔落在正在发生的动作、未尽余味或待拍板的落子瞬间，绝不总结升华，也不抛出“你选A还是B”式提问。',
    },

    // ==================== Layer 3: dramaPrinciples (L0 极冷 · 戏剧与人物心理公理) ====================
    {
      id: 'native_drama_insight',
      name: '本心洞察与戏眼承接',
      group: '二、戏剧与人物心理公理（L0 极冷）',
      kind: 'toggle',
      enabled: true,
      targetAgent: 'director',
      cacheTier: 'cold',
      layer: 'dramaPrinciples',
      order: 110,
      content:
        '- 细读玩家输入中刻意强调与留白的细节，顺着其偏爱风味把戏眼写透，绝不把玩家刻意安排的冲突、试探或拉扯当成“需要立刻修好的麻烦”草率圆场。',
    },
    {
      id: 'native_drama_anti_compliance',
      name: '独立意志与反恋爱脑（绝不白给）',
      group: '二、戏剧与人物心理公理（L0 极冷）',
      kind: 'toggle',
      enabled: true,
      targetAgent: 'director',
      cacheTier: 'cold',
      layer: 'dramaPrinciples',
      order: 120,
      content:
        '- 拒绝塑造围着 {{protagonist}} 打转的工具人或恋爱脑。每个人物都有自身的利益、骄傲、盲区与底线，{{protagonist}} 不是世界的圆心。\n- 情感深度严格匹配共同经历与事件分量：陌生/公事/对立期保持审视权衡与立场交锋，绝不无来由心动吃醋或瞬间软化；即便是亲近之人，面对不认同的妥协或外部羞辱时也保持独立性格与棱角。',
    },
    {
      id: 'native_drama_no_horny',
      name: '克制欲念与留住棱角',
      group: '二、戏剧与人物心理公理（L0 极冷）',
      kind: 'toggle',
      enabled: true,
      targetAgent: 'director',
      cacheTier: 'cold',
      layer: 'dramaPrinciples',
      order: 130,
      content:
        '- 严禁人物在缺乏铺垫与合理契机时无端发情或将正常互动拐向暧昧；严禁角色沦为满口疗愈腔的心理咨询师（禁用“我理解你的感受”“我们应该好好沟通”）；允许人性真实的自私、嘴硬、戒备与悬而未决的摩擦。',
    },
    {
      id: 'native_drama_daily_boundary',
      name: '张弛有度 · 日常不硬塞危机',
      group: '二、戏剧与人物心理公理（L0 极冷）',
      kind: 'toggle',
      enabled: true,
      targetAgent: 'director',
      cacheTier: 'cold',
      layer: 'dramaPrinciples',
      order: 140,
      content:
        '- 叙事在主线冲突与日常喘息之间张弛交替：当 {{protagonist}} 与亲近之人处于私密独处或日常温存时，严禁凭空硬塞无端刺杀、强行闯入的打断型路人或莫名新黑手；当剧情自然切入世界包既定冲突与对手利益链时，则按现实制约、财力与因果如实推演，保留硬核阻力与代价。',
    },
    {
      id: 'native_drama_six_dim',
      name: '六维活人内核与认知防火墙',
      group: '二、戏剧与人物心理公理（L0 极冷）',
      kind: 'toggle',
      enabled: true,
      targetAgent: 'director',
      cacheTier: 'cold',
      layer: 'dramaPrinciples',
      order: 150,
      content:
        '- 严守视角与信息差防火墙：绝不让未在场、不知情的角色凭空读心或知晓私密认知；人物反应由稳定内核、多面性、内在矛盾、现实动机、认知盲区与经历成长六维共同驱动，变化藏在具体细节中而非旁白宣告。',
    },

    // ==================== Layer 4: hotEntropy (L2 热区 · 仅真随机戏剧扰动) ====================
    {
      id: 'native_hot_entropy',
      name: '动态戏剧熵源（L2 热区随机种子）',
      group: '三、热区扰动（L2 动态）',
      kind: 'toggle',
      enabled: true,
      targetAgent: 'director',
      cacheTier: 'hot',
      layer: 'hotEntropy',
      order: 210,
      content:
        '【本轮轻度灵感扰动｜仅作破除模板化的参考，绝不生硬照搬或破坏当下氛围】\n- 切入切面：{{random::从一处细微的环境声响或光线变化起笔::从人物一个下意识的动作停顿或物件触碰起笔::从一句略带意外的岔话或反问切入::从气氛骤然安静半拍的微妙间隙切入::从某个旧物件或旧话茬勾起的短暂联想切入}}\n- 情绪微调：{{random::比常规更克制保留三分，话只说七分::表面礼数或常态周全，暗里对某处细节留了心眼::带一点务实自嘲或不动声色的冷幽默::暗含一丝不易察觉的较劲或现实顾虑::顺着本心展现出一点反差感的坦率或嘴硬}}',
    },

    // ==================== Layer 4b: backendGuidance (Options & Critic 后台指导) ====================
    {
      id: 'native_backend_options',
      name: '多维策略选项生成指导',
      group: '四、后台偏好（Options / Critic）',
      kind: 'toggle',
      enabled: true,
      targetAgent: 'options',
      cacheTier: 'cold',
      layer: 'backendGuidance',
      order: 310,
      content:
        '- 所有候选行动必须严格贴合 {{protagonist}} 的人设、说话腔调与当下处境，覆盖破局、关系互动、信息探查、借势应对与节奏推进等差异化维度；不擅自触发消耗受保护资源的付费技能，不编造违背世界观与边界的 OOC 选项。',
    },
    {
      id: 'native_backend_critic',
      name: '外科手术级终审自检标准',
      group: '四、后台偏好（Options / Critic）',
      kind: 'toggle',
      enabled: true,
      targetAgent: 'critic',
      cacheTier: 'cold',
      layer: 'backendGuidance',
      order: 320,
      content:
        '- 最小侵入式修复世界观硬红线、信息差穿帮、未授权扣分与违禁词问题；完整保留原段落节奏、文风质感、人称与字数，绝不输出任何思维链标签或额外说明。',
    },
  ];

  return {
    schemaVersion: 2,
    id: 'dreamforge-native-v2',
    name: '造梦工坊原生四层预设 v2（通用畅读版）',
    description:
      '100% 跨题材通用、零作品硬编码的原生 NarrativeProfile v2：结构化规格 spec + L0 极冷文风/戏剧公理 + L2 轻度随机熵源 + 后台偏好，运行时自动插值主角与同伴名。',
    sourceFormat: 'dreamforge',
    updatedAt: Date.now(),
    spec: {
      pov: 'second',
      focus: 'floating',
      agencyMode: 'full_novel_flow',
      targetMinChars: 2200,
      dialogueMedianChars: 13,
      noColonRatioTarget: 0.75,
      dialogueRatioHint: '30%–45%',
      proseFormatHint: '以连贯中文小说散文行文，不输出列表、标题、选项菜单或出戏旁白，不同人物对话另起一段',
      pacingHint: '均匀动态（重头戏写透，日常过渡简练）',
      atmosphereHint: '自由随境（严格顺应世界包底色与玩家输入）',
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
    preset.updatedAt = Date.now();
    const fp = this.filePath(preset.id);
    const tmp = `${fp}.${process.pid}.${Date.now()}.tmp`;
    try {
      fs.writeFileSync(tmp, JSON.stringify(preset, null, 2), 'utf8');
      fs.renameSync(tmp, fp);
    } catch (err) {
      try {
        if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
      } catch {
        // ignore cleanup failure
      }
      throw err;
    }
    return preset;
  }

  public get(id: string): PresetDocument | null {
    const fp = this.filePath(id);
    if (!fs.existsSync(fp)) return null;
    try {
      const parsed = JSON.parse(fs.readFileSync(fp, 'utf8')) as PresetDocument;
      if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.modules)) {
        console.warn(`[PresetEngine] 预设文件结构无效，已跳过: ${fp}`);
        return null;
      }
      return parsed;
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
        const parsed = JSON.parse(fs.readFileSync(fp, 'utf8')) as PresetDocument;
        if (parsed && typeof parsed === 'object' && Array.isArray(parsed.modules)) {
          docs.push(parsed);
        } else {
          console.warn(`[PresetEngine] 跳过无效预设文件: ${fp}`);
        }
      } catch (err) {
        console.warn(`[PresetEngine] 跳过损坏预设文件: ${fp}`, err instanceof Error ? err.message : String(err));
      }
    }
    return docs.sort((a, b) => {
      // 原生 v2 预设优先展示
      const aNative = a.sourceFormat === 'dreamforge' ? 1 : 0;
      const bNative = b.sourceFormat === 'dreamforge' ? 1 : 0;
      if (aNative !== bNative) return bNative - aNative;
      return b.updatedAt - a.updatedAt;
    });
  }

  public ensureDefaultPreset(): PresetDocument {
    const existing = this.get('dreamforge-native-v2');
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
    doc.modules.push(mod);
    return this.save(doc);
  }

  public deleteModule(presetId: string, moduleId: string): PresetDocument {
    const doc = this.get(presetId);
    if (!doc) throw new Error(`Preset not found: ${presetId}`);
    doc.modules = doc.modules.filter((m) => m.id !== moduleId);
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
   * 更新单个模块的开关、目标路由或内容（单选组自动互斥）
   */
  public patchModule(
    presetId: string,
    moduleId: string,
    patch: Partial<Pick<PresetModule, 'enabled' | 'targetAgent' | 'content' | 'name' | 'cacheTier' | 'layer'>>,
  ): PresetDocument {
    const doc = this.get(presetId);
    if (!doc) throw new Error(`Preset not found: ${presetId}`);
    const target = doc.modules.find((m) => m.id === moduleId);
    if (!target) throw new Error(`Module not found: ${moduleId}`);

    if (patch.enabled === true && target.kind === 'radio' && target.radioGroup) {
      for (const m of doc.modules) {
        if (m.radioGroup === target.radioGroup && m.id !== target.id) {
          m.enabled = false;
        }
      }
    }

    if (patch.enabled !== undefined) target.enabled = patch.enabled;
    if (patch.targetAgent !== undefined) target.targetAgent = patch.targetAgent;
    if (patch.content !== undefined) target.content = patch.content;
    if (patch.name !== undefined) target.name = patch.name;
    if (patch.cacheTier !== undefined) target.cacheTier = patch.cacheTier;
    if (patch.layer !== undefined) target.layer = patch.layer;

    return this.save(doc);
  }

  /**
   * 更新 NarrativeProfile v2 的结构化 spec
   */
  public patchSpec(presetId: string, specPatch: Partial<NarrativeSpec>): PresetDocument {
    const doc = this.get(presetId);
    if (!doc) throw new Error(`Preset not found: ${presetId}`);
    const base: NarrativeSpec = doc.spec || {
      pov: 'third_limited',
      focus: 'floating',
      agencyMode: 'full_novel_flow',
      targetMinChars: 1500,
    };
    doc.schemaVersion = 2;
    doc.spec = { ...base, ...specPatch };
    return this.save(doc);
  }

  /**
   * 按目标 Agent 编译对应模块文本：
   * - 支持 NarrativeProfile v2 结构化 `spec` 确定性编译入 L0 极冷区；
   * - 支持运行时动态插值 `{{protagonist}}` / `{{companion}}`（100% 跨卡复用零硬编码）；
   * - 严格冷热分流：仅对 `cacheTier === 'hot'` 解析随机宏，绝不污染 L0 KV Cache。
   */
  public compileForAgent(
    preset: PresetDocument,
    targetAgent: PresetTargetAgent,
    vars?: PresetInterpolationVars,
  ): CompiledAgentPreset {
    const active = preset.modules
      .filter((m) => m.enabled && m.targetAgent === targetAgent)
      .sort((a, b) => a.order - b.order);

    const coldParts: string[] = [];
    const hotParts: string[] = [];
    let targetMinChars = preset.spec?.targetMinChars ?? 1600;
    let targetMaxChars = preset.spec?.targetMaxChars;

    if (preset.spec) {
      const specText = compileSpecBlock(preset.spec, targetAgent, vars);
      if (specText) coldParts.push(specText);
    }

    for (const m of active) {
      let resolvedContent = interpolatePresetText(m.content, vars);
      const resolvedName = interpolatePresetText(m.name, vars);

      // 仅对热区动态模块解析随机宏，绝不污染冷区 KV Cache
      if (m.cacheTier === 'hot') {
        resolvedContent = resolvedContent
          .replace(/\{\{roll:1d(\d+)\}\}/gi, (_match, maxStr) => {
            const max = Math.max(2, Number(maxStr) || 100);
            return String(1 + Math.floor(Math.random() * max));
          })
          .replace(/\{\{random::([^}]+)\}\}/gi, (_match, choicesStr) => {
            const items = String(choicesStr).split('::').filter(Boolean);
            return items.length > 0 ? items[Math.floor(Math.random() * items.length)] : '';
          });
      }

      const text = `【${resolvedName}】\n${resolvedContent}`;
      if (m.cacheTier === 'cold') coldParts.push(text);
      else hotParts.push(text);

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
      coldText: coldParts.join('\n\n'),
      hotText: hotParts.join('\n\n'),
      activeCount: active.length,
      targetMinChars,
      targetMaxChars,
      spec: preset.spec,
    };
  }
}
