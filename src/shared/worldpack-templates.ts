import type {
  LiveWorldState,
  WorldPackCapabilities,
  WorldPackEntity,
  WorldPackMeta,
  WorldPackOpening,
  WorldPackRelation,
} from './types.js';

export type WorldPackTemplateId =
  | 'blank'
  | 'romance_multi_ending'
  | 'ensemble_intrigue'
  | 'rpg_tabletop'
  | 'anomaly_infinite';

export interface WorldPackTemplateDescriptor {
  id: WorldPackTemplateId;
  name: string;
  tagline: string;
  description: string;
  defaultGenre: string;
  defaultTags: string[];
  capabilityBadges: string[];
}

export const WORLDPACK_TEMPLATES: WorldPackTemplateDescriptor[] = [
  {
    id: 'blank',
    name: '极简空白自由',
    tagline: '从空白开始，自由搭建故事',
    description: '保留基础叙事、记忆与人物关系，不预置数值、大区或复杂规则，适合纯文学与自由创作。',
    defaultGenre: '原创自由',
    defaultTags: ['原创', '自由'],
    capabilityBadges: ['基础叙事'],
  },
  {
    id: 'romance_multi_ending',
    name: '恋爱养成多结局',
    tagline: '好感变化、多阶段情感线与多种结局',
    description: '预置角色好感与信任、纪念模块、阶段变化和可选结局，适合围绕关系推进的故事。',
    defaultGenre: '恋爱养成',
    defaultTags: ['恋爱', '多结局', '原创'],
    capabilityBadges: ['多阶段', '角色数值', '纪念模块', '条件与结局'],
  },
  {
    id: 'ensemble_intrigue',
    name: '自由群像权谋',
    tagline: '多地区势力争斗、据点变化与长时间跨度',
    description: '预置多个地区、动态据点与势力、实力和声望、议事局势以及纪年变化，适合群像与权谋故事。',
    defaultGenre: '群像权谋',
    defaultTags: ['群像', '权谋', '沙盒'],
    capabilityBadges: ['多阶段', '纪年变化', '多地区', '据点与势力', '势力数值', '条件规则'],
  },
  {
    id: 'rpg_tabletop',
    name: 'RPG 跑团冒险',
    tagline: '角色属性、道具背包、技能与委托任务',
    description: '预置生命、体力、金币、队友默契、据点、道具、技能和委托，适合冒险与跑团式推进。',
    defaultGenre: '奇幻跑团',
    defaultTags: ['RPG', '冒险', '跑团'],
    capabilityBadges: ['多阶段', '多地区', '据点与道具', '角色数值', '技能模块', '任务规则'],
  },
  {
    id: 'anomaly_infinite',
    name: '规则怪谈与无限流副本',
    tagline: '独立副本空间、明确守则与理智值变化',
    description: '预置中转大厅与多个副本地区、守则、道具、规则、理智与污染值，以及离开副本后自动停用的专属模块。',
    defaultGenre: '规则怪谈',
    defaultTags: ['规则怪谈', '无限流', '悬疑'],
    capabilityBadges: ['副本地区', '道具与规则', '理智与污染', '副本模块', '通关条件'],
  },
];

export function isWorldPackTemplateId(raw: unknown): raw is WorldPackTemplateId {
  return (
    raw === 'blank' ||
    raw === 'romance_multi_ending' ||
    raw === 'ensemble_intrigue' ||
    raw === 'rpg_tabletop' ||
    raw === 'anomaly_infinite'
  );
}

export interface BuiltWorldPackTemplateBundle {
  meta: WorldPackMeta;
  initialState: LiveWorldState;
  openings: WorldPackOpening[];
  entities: WorldPackEntity[];
  relations: WorldPackRelation[];
}

function sanitizeTags(raw?: string[], fallback: string[] = []): string[] {
  const src = Array.isArray(raw) && raw.length > 0 ? raw : fallback;
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of src) {
    if (typeof item !== 'string') continue;
    const clean = item.trim().slice(0, 20);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= 20) break;
  }
  return out;
}

function baseMeta(params: {
  id: string;
  title: string;
  subtitle: string;
  genre: string;
  tags: string[];
  protagonistName: string;
  capabilities: WorldPackCapabilities;
}): WorldPackMeta {
  return {
    schemaVersion: 3,
    id: params.id,
    title: params.title,
    subtitle: params.subtitle,
    author: '',
    genre: params.genre,
    ...(params.tags.length > 0 ? { tags: params.tags } : {}),
    createdAt: Date.now(),
    workKind: 'original',
    protagonistName: params.protagonistName,
    capabilities: params.capabilities,
    headerFormatHint: '',
    calendarConfig: {
      daysPerYear: 365,
      benchmarks: [],
      generationMilestones: [],
    },
    meters: [],
    buckets: [],
    explicitSkills: [],
    narrativeGuidance: {
      safetyNailsDefault: [],
      optionDimensions: ['试探', '交涉', '行动', '旁观'],
    },
    phaseNames: { 1: '初始阶段' },
    sceneChoicesByPhase: {},
    guardrailRules: [],
    styleFingerprint: {
      actionRepeatBlacklist: [],
    },
    uiConfig: {
      themePreset: 'modern_neutral',
      defaultColorMode: 'dark',
    },
  };
}

function alwaysCoreEntity(params: {
  id: string;
  comment: string;
  content: string;
  category?: 'culture' | 'rule';
  priority?: number;
}): WorldPackEntity {
  return {
    id: params.id,
    comment: params.comment,
    category: params.category || 'rule',
    entityScope: 'single',
    minPhase: 1,
    maxPhase: null,
    mvuNames: [],
    aliases: [],
    keywords: [params.comment],
    card: '',
    content: params.content,
    constant: true,
    activationPolicy: 'always',
    directoryVisibility: 'hidden',
    priority: params.priority ?? 100,
  };
}

function buildCoreEntities(params: {
  protagonistName: string;
  storyFramework?: string;
  protagonistProfile?: string;
  sandboxRules?: string;
}): WorldPackEntity[] {
  return [
    alwaysCoreEntity({
      id: 'ent_core_protagonist',
      comment: '主角档案',
      category: 'culture',
      content: params.protagonistProfile || `${params.protagonistName}，可由玩家在首回自由补全身份、性格与过往。`,
      priority: 90,
    }),
    alwaysCoreEntity({
      id: 'ent_core_world',
      comment: '世界观总纲',
      content: params.storyFramework || '保持人物动机、事件因果与世界规则自洽，允许玩家通过行动改变故事走向。',
      priority: 80,
    }),
    alwaysCoreEntity({
      id: 'ent_core_rules',
      comment: '核心规则',
      content: params.sandboxRules || '尊重既定事实与信息差；不得代替玩家决定主角行动，不得无铺垫地改写已发生事件。',
      priority: 70,
    }),
  ];
}

function baseState(protagonistName: string): LiveWorldState {
  return {
    world: {
      phase: 1,
      phaseName: '初始阶段',
      scriptState: '',
      eraDate: '未定纪元',
      elapsedDays: 0,
      elapsedYears: 0,
      location: '未命名地点',
      weather: '晴',
    },
    protagonist: {
      name: protagonistName,
      baseAge: 18,
      age: 18,
      health: '',
      rankTitle: '',
      meters: {},
      currentFocus: '',
    },
    characters: {},
    buckets: {},
    worldEntities: {},
    modules: {},
    directiveStates: {},
    openLoops: [],
    tombstones: [],
    historyDeviations: [],
    epistemicFacts: [],
  };
}

/**
 * 按声明式开局模板构建完整的 WorldPack 初始资产（100% 通用，零作品硬编码，零 lint error/warn）
 */
export function buildWorldPackBundleFromTemplate(params: {
  templateId?: WorldPackTemplateId;
  id: string;
  title: string;
  subtitle?: string;
  genre?: string;
  tags?: string[];
  protagonistName?: string;
}): BuiltWorldPackTemplateBundle {
  const templateId: WorldPackTemplateId = isWorldPackTemplateId(params.templateId)
    ? params.templateId
    : 'blank';
  const desc = WORLDPACK_TEMPLATES.find((t) => t.id === templateId) || WORLDPACK_TEMPLATES[0];
  const nowTitle = params.title.trim() || '未命名作品';
  const protagonistName = params.protagonistName?.trim() || '主角';
  const genre = params.genre?.trim() || (templateId === 'blank' ? '未分类' : desc.defaultGenre);
  const tags = sanitizeTags(params.tags, templateId === 'blank' ? [] : desc.defaultTags);

  if (templateId === 'blank') {
    const meta = baseMeta({
      id: params.id,
      title: nowTitle,
      subtitle: params.subtitle?.trim() || '造梦工坊原生原创世界包',
      genre,
      tags,
      protagonistName,
      capabilities: {},
    });
    const initialState = baseState(protagonistName);
    const openings: WorldPackOpening[] = [
      {
        id: 'opening_1',
        title: '序章',
        description: '从空白世界启幕，随后在游玩台落笔第一回合',
        content: '（从空白世界启幕，在此撰写开场白，或直接在游玩台落笔第一回合。）',
        initialLocation: '未命名地点',
        initialWeather: '晴',
      },
    ];
    return { meta, initialState, openings, entities: buildCoreEntities({ protagonistName }), relations: [] };
  }

  if (templateId === 'romance_multi_ending') {
    const partnerName = '林知夏';
    const meta = baseMeta({
      id: params.id,
      title: nowTitle,
      subtitle: params.subtitle?.trim() || '情感推进、角色羁绊与多结局分支脚手架',
      genre,
      tags,
      protagonistName,
      capabilities: {
        storyPhases: true,
        entityMetrics: { protagonist: false, character: true, faction: false },
        directives: true,
      },
    });
    const storyFramework =
      '围绕日常相处、心防试探与关键抉择展开的双向关系叙事。感情升温须由具体互动累积，忌无铺垫强行倾心。';
    const protagonistProfile = `${protagonistName}，可由玩家在首回自由补全职业、性格与过往。`;
    const companionProfile = `${partnerName}，外表克制温和、实则极看重边界与真诚的核心互动对象。`;
    const sandboxRules =
      '保持克制细腻的人物反应与日常烟火气；角色好感与信任的升降须紧扣对话与行动细节，不跳戏、不代演主角决定。';
    meta.phaseNames = {
      1: '初识试探',
      2: '渐生默契',
      3: '心意抉择',
    };
    meta.characterMetrics = [
      {
        key: 'affection',
        label: '好感度',
        min: 0,
        max: 100,
        defaultValue: 20,
        color: 'crimson',
        allowChroniclerDecrease: true,
        showInPrompt: true,
        description: '角色对主角的情感倾心程度',
      },
      {
        key: 'trust',
        label: '信任度',
        min: 0,
        max: 100,
        defaultValue: 30,
        color: 'jade',
        allowChroniclerDecrease: true,
        showInPrompt: true,
        description: '角色愿意卸下防备、托付秘密的程度',
      },
    ];
    meta.customModules = [
      {
        id: 'bond_journal',
        label: '共同纪念与日程',
        schema: 'item_list',
        chroniclerRule:
          '当主角与重要角色完成有纪念意义的约会、互赠信物或立下私密约定时，通过 MODULE_UPDATED(op="upsert") 记录条目；日常琐事不记。',
        writerRule: '在亲密或怀旧场景中，可自然呼应已记录的共同纪念物或过往约会细节。',
        showInPrompt: true,
        showInSidebar: true,
        maxEntries: 24,
      },
    ];
    meta.storyDirectives = [
      {
        id: 'romance_stage_2',
        title: '关系升温·进入默契阶段',
        kind: 'stage_shift',
        lifecycle: 'once',
        priority: 20,
        condition: {
          maxPhase: 1,
          metricChecks: [{ scope: 'character', target: partnerName, key: 'affection', op: 'gte', value: 55 }],
        },
        instruction: `${partnerName}对${protagonistName}已显著卸下客套防备，本回可顺势安排一次独处契机，自然转入第二阶段「渐生默契」。`,
      },
      {
        id: 'ending_true_bond',
        title: '真结局·双向奔赴',
        kind: 'ending',
        lifecycle: 'once',
        priority: 100,
        exclusiveGroup: 'romance_ending',
        condition: {
          minPhase: 3,
          metricChecks: [
            { scope: 'character', target: partnerName, key: 'affection', op: 'gte', value: 85 },
            { scope: 'character', target: partnerName, key: 'trust', op: 'gte', value: 75 },
          ],
        },
        instruction: `情感与信任皆已圆满成熟：在不剥夺主角主动权的前提下，由${partnerName}坦诚心迹并开启双向奔赴的终章余韵。`,
      },
      {
        id: 'ending_bittersweet',
        title: '普通结局·留白遗憾',
        kind: 'ending',
        lifecycle: 'once',
        priority: 50,
        exclusiveGroup: 'romance_ending',
        condition: {
          minPhase: 3,
          metricChecks: [
            { scope: 'character', target: partnerName, key: 'affection', op: 'gte', value: 60 },
            { scope: 'character', target: partnerName, key: 'trust', op: 'lt', value: 75 },
          ],
        },
        instruction: `两人虽有心动却仍存未解芥蒂：推进一段温柔而克制的留白收束，由玩家决定是否尝试弥补或体面告别。`,
      },
    ];
    meta.narrativeGuidance.optionDimensions = ['坦诚倾诉', '试探心意', '细致照料', '保持距离'];
    meta.uiConfig = {
      themePreset: 'modern_neutral',
      defaultColorMode: 'light',
      sidebarLayout: { showAgeClock: false },
    };

    const initialState = baseState(protagonistName);
    initialState.world = {
      phase: 1,
      phaseName: '初识试探',
      scriptState: '',
      eraDate: '初秋 · 周五傍晚',
      elapsedDays: 0,
      elapsedYears: 0,
      location: '临街书咖靠窗位',
      weather: '微雨',
    };
    initialState.protagonist.currentFocus = `与${partnerName}在雨夜书咖初遇交谈`;
    initialState.characters = {
      [partnerName]: {
        status: '活跃',
        role: '核心互动对象',
        attitude: '礼貌克制，略带好奇',
        delta: '同在临街书咖避雨',
        location: '临街书咖靠窗位',
        metrics: { affection: 20, trust: 30 },
        tier: 'core',
        cse: {
          core: '外表温和守礼，骨子里重诺而慢热，不轻信流于表面的殷勤',
          adaptive: '近期工作与生活节奏紧绷，渴望安稳而平等的对话空间',
          situational: '雨势渐大，对邻座顺手递来的纸巾与温和态度颇有几分好感',
        },
        directedStances: {},
        cseHistory: [],
      },
    };
    const entities: WorldPackEntity[] = [
      {
        id: 'ent_partner_core',
        comment: partnerName,
        category: 'character',
        entityScope: 'single',
        minPhase: 1,
        maxPhase: null,
        mvuNames: [partnerName],
        aliases: [],
        keywords: [partnerName, '书咖'],
        card: `${partnerName}，慢热克制的核心角色，重视真诚与分寸感。`,
        content: `${companionProfile}${partnerName}习惯用从容的礼节与人保持半步距离，只有在反复确认对方的诚意与可靠后，才会流露柔软与依赖。日常偏好安静的街角书店与手冲咖啡，反感敷衍与强行试探。`,
        constant: false,
        activationPolicy: 'auto',
        directoryVisibility: 'always',
        shortHook: '慢热克制的核心互动对象，重视边界与真诚',
        attachedLocations: ['临街书咖靠窗位'],
        priority: 10,
      },
    ];
    const openings: WorldPackOpening[] = [
      {
        id: 'opening_1',
        title: '微雨书咖',
        description: '雨幕微凉的周五傍晚，一段缓慢升温的邂逅',
        content: `〔初秋 · 周五傍晚 · 临街书咖靠窗位 · 微雨〕\n窗外雨丝斜斜划过玻璃，室内烘豆与旧纸的气息交织。邻桌的${partnerName}合上手中折了角的书页，望向屋檐下积起的水洼，指尖轻敲着温热的瓷杯边缘，似在等雨小些再走。`,
        initialLocation: '临街书咖靠窗位',
        initialWeather: '微雨',
      },
    ];
    return { meta, initialState, openings, entities: [...buildCoreEntities({ protagonistName, storyFramework, protagonistProfile, sandboxRules }), ...entities], relations: [] };
  }

  if (templateId === 'ensemble_intrigue') {
    const meta = baseMeta({
      id: params.id,
      title: nowTitle,
      subtitle: params.subtitle?.trim() || '多大区权谋、动态势力博弈与长周期演进脚手架',
      genre,
      tags,
      protagonistName,
      capabilities: {
        storyPhases: true,
        calendarAging: true,
        regions: true,
        worldEntities: { enabled: true, kinds: ['place', 'faction'] },
        entityMetrics: { protagonist: false, character: false, faction: true },
        directives: true,
      },
    });
    const storyFramework =
      '多方势力角力、情报博弈与据点经营并行的群像权谋沙盒。任何人物与势力皆有自身算盘与资源边界，世界随时间自然推进。';
    const protagonistProfile = `${protagonistName}，初入局中的执棋者，需在各方夹缝中积累班底与声望。`;
    const sandboxRules =
      '权谋推进须讲求因果链、利害交换与信息差隔离；已覆灭势力与已故人物严禁无故复生。';
    meta.phaseNames = {
      1: '潜龙蓄势',
      2: '风起云涌',
      3: '定鼎中原',
    };
    meta.regions = [
      { id: 'reg_capital', name: '都城', aliases: ['京师', '内城', '朱雀街'], description: '权力中枢与商贾云集之地' },
      { id: 'reg_frontier', name: '边镇', aliases: ['北境', '关城', '军镇'], description: '边防要塞与外贸隘口' },
    ];
    meta.factionMetrics = [
      {
        key: 'power',
        label: '实力',
        min: 0,
        max: 100,
        defaultValue: 50,
        color: 'gold',
        allowChroniclerDecrease: true,
        showInPrompt: true,
        description: '势力掌握的人手、财源与实权规模',
      },
      {
        key: 'reputation',
        label: '声望',
        min: 0,
        max: 100,
        defaultValue: 50,
        color: 'jade',
        allowChroniclerDecrease: true,
        showInPrompt: true,
        description: '势力在朝野与民间的公信与威慑',
      },
    ];
    meta.customModules = [
      {
        id: 'court_ledger',
        label: '政局与盟约态势',
        schema: 'kv_map',
        fields: [
          { key: 'alliance', label: '当前盟友态势', defaultValue: '尚未定盟', chroniclerWrite: 'full' },
          { key: 'crisis', label: '迫近风波', defaultValue: '粮道税契暗流涌动', chroniclerWrite: 'full' },
        ],
        chroniclerRule: '当各方结盟关系或核心政局风波发生实质转折时，通过 MODULE_UPDATED(op="set") 更新对应字段。',
        writerRule: '在议事、密谈或探听风声时，自然体现当前盟约态势与迫近风波带来的压力。',
        showInPrompt: true,
        showInSidebar: true,
      },
    ];
    meta.storyDirectives = [
      {
        id: 'intrigue_crisis_audit',
        title: '税契风波稽核',
        kind: 'scheduled_event',
        lifecycle: 'until_resolved',
        priority: 60,
        condition: { minElapsedDays: 10, requiredRegions: ['都城'] },
        resolvedCondition: {
          moduleKvChecks: [{ moduleId: 'court_ledger', key: 'crisis', includes: '平息' }],
        },
        instruction: '都城各部正暗中核查旧年税契账目，相关势力试探趋紧；在风波平息前，每回须保留明暗两线的盘查余波。',
      },
    ];
    meta.calendarConfig = {
      daysPerYear: 365,
      benchmarks: [],
      generationMilestones: [
        { minElapsedYears: 1, prompt: '距开局已满 {elapsed} 年，请自然体现岁时更替与局势沉淀。' },
      ],
    };
    meta.narrativeGuidance.optionDimensions = ['合纵连横', '暗查情报', '布局据点', '静观其变'];
    meta.uiConfig = {
      themePreset: 'classic_ink',
      defaultColorMode: 'dark',
    };

    const initialState = baseState(protagonistName);
    initialState.world = {
      phase: 1,
      phaseName: '潜龙蓄势',
      scriptState: '',
      eraDate: '新历元年 · 三月初六',
      elapsedDays: 0,
      elapsedYears: 0,
      location: '都城·朱雀街茶肆',
      region: '都城',
      weather: '春阴',
    };
    initialState.protagonist.baseAge = 22;
    initialState.protagonist.age = 22;
    initialState.protagonist.currentFocus = '在都城摸清各方势力动向并落稳第一处立足点';
    initialState.modules = {
      court_ledger: {
        kind: 'kv_map',
        entries: {
          alliance: '尚未定盟',
          crisis: '粮道税契暗流涌动',
        },
      },
    };
    initialState.worldEntities = {
      'faction:都察司': {
        key: 'faction:都察司',
        name: '都察司',
        kind: 'faction',
        status: 'active',
        region: '都城',
        summary: '执掌监察弹劾的要害衙门，内部派系林立',
        metrics: { power: 68, reputation: 55 },
        createdTurnId: 'turn_0',
        updatedTurnId: 'turn_0',
      },
    };
    const entities: WorldPackEntity[] = [
      {
        id: 'ent_faction_censorate',
        comment: '都察司',
        category: 'institution',
        entityScope: 'group',
        minPhase: 1,
        maxPhase: null,
        mvuNames: [],
        aliases: ['御史台'],
        keywords: ['都察司', '监察', '税契'],
        card: '执掌朝野监察与风闻奏事的要害机构。',
        content: '都察司位于都城内城西侧，既能借清流舆论向权贵施压，也常沦为各方党争互咬的利刃。掌握其案卷线索者往往能先声夺人。',
        constant: false,
        activationPolicy: 'semantic',
        directoryVisibility: 'auto',
        shortHook: '执掌监察弹劾的要害机构，派系博弈激烈',
        region: '都城',
        priority: 30,
      },
      {
        id: 'ent_place_teahouse',
        comment: '朱雀街茶肆',
        category: 'scene_geo',
        entityScope: 'single',
        minPhase: 1,
        maxPhase: null,
        mvuNames: [],
        aliases: ['南街茶楼'],
        keywords: ['茶肆', '朱雀街', '消息'],
        card: '都城三教九流交汇的情报市井茶肆。',
        content: '二楼雅间凭栏可望主街车马，跑堂耳目灵通，常有书吏、商贾与闲散幕僚在此交换半真半假的风声。',
        constant: false,
        activationPolicy: 'auto',
        directoryVisibility: 'auto',
        shortHook: '都城消息最杂也最快的市井茶肆',
        region: '都城',
        attachedLocations: ['都城·朱雀街茶肆'],
        priority: 40,
      },
    ];
    const openings: WorldPackOpening[] = [
      {
        id: 'opening_1',
        title: '朱雀风声',
        description: '春阴微寒，都城茶肆里流传着税契异动的低语',
        content: `〔新历元年 · 三月初六 · 都城·朱雀街茶肆 · 春阴〕\n楼下车马辘辘，二楼靠窗的茶雾氤氲未散。隔着一扇雕花木屏风，两名青袍书吏正压低声音议论近来都察司调阅粮道旧账的动静，语焉不详间透出山雨欲来的寒意。`,
        initialLocation: '都城·朱雀街茶肆',
        initialWeather: '春阴',
      },
    ];
    return { meta, initialState, openings, entities: [...buildCoreEntities({ protagonistName, storyFramework, protagonistProfile, sandboxRules }), ...entities], relations: [] };
  }

  if (templateId === 'rpg_tabletop') {
    const mateName = '艾琳';
    const meta = baseMeta({
      id: params.id,
      title: nowTitle,
      subtitle: params.subtitle?.trim() || '跑团属性、队友默契、道具与委托核销脚手架',
      genre,
      tags,
      protagonistName,
      capabilities: {
        storyPhases: true,
        regions: true,
        worldEntities: { enabled: true, kinds: ['place', 'faction', 'item'] },
        entityMetrics: { protagonist: true, character: true, faction: false },
        directives: true,
      },
    });
    const storyFramework =
      '以探索、委托、资源管理与队伍协作为核心的桌游跑团式冒险。风险行动须有代价与收益权衡，严禁无条件秒杀。';
    const protagonistProfile = `${protagonistName}，初出茅庐的冒险者，凭观察力与行动力在边境闯荡。`;
    const companionProfile = `${mateName}，可靠干练的同行游侠，擅长追踪与野外应变。`;
    const sandboxRules =
      '尊重装备与补给限制；战斗、潜行与交涉的结果应结合主角与队友当前生命、体力与技能熟练度合情推演。';
    meta.phaseNames = {
      1: '第一章 · 边境启程',
      2: '第二章 · 荒野深处',
      3: '第三章 · 遗迹真相',
    };
    meta.regions = [
      { id: 'reg_town', name: '灰石镇', aliases: ['酒馆', '工会', '集市'], description: '冒险者补给与接取委托的边境小镇' },
      { id: 'reg_woods', name: '沉雾林地', aliases: ['古林', '石碑营地', '废墟'], description: '常年雾气弥漫的魔物与遗迹地带' },
    ];
    meta.meters = [
      { key: 'hp', label: '生命', unit: 'HP', min: 0, max: 100, defaultValue: 100, color: 'crimson', allowChroniclerDecrease: true, showInPrompt: true },
      { key: 'stamina', label: '精力', unit: 'SP', min: 0, max: 100, defaultValue: 100, color: 'jade', allowChroniclerDecrease: true, showInPrompt: true },
      { key: 'gold', label: '金币', unit: 'G', min: 0, max: 99999, defaultValue: 50, color: 'gold', allowChroniclerDecrease: true, showInPrompt: true },
    ];
    meta.characterMetrics = [
      { key: 'bond', label: '默契', min: 0, max: 100, defaultValue: 35, color: 'jade', allowChroniclerDecrease: true, showInPrompt: true },
      { key: 'morale', label: '士气', min: 0, max: 100, defaultValue: 70, color: 'gold', allowChroniclerDecrease: true, showInPrompt: true },
    ];
    meta.customModules = [
      {
        id: 'skill_proficiency',
        label: '职业技能熟练度',
        schema: 'metric_map',
        fields: [
          { key: 'perception', label: '侦察感知', min: 0, max: 100, defaultValue: 25, chroniclerWrite: 'increase_only' },
          { key: 'combat', label: '实战格斗', min: 0, max: 100, defaultValue: 20, chroniclerWrite: 'increase_only' },
          { key: 'persuasion', label: '交涉说服', min: 0, max: 100, defaultValue: 20, chroniclerWrite: 'increase_only' },
        ],
        chroniclerRule:
          '当主角在侦察、战斗或交涉中克服真实险境并获得历练时，通过 MODULE_UPDATED(op="delta") 小幅提升对应技能熟练度（+1 至 +5）。',
        writerRule: '在判定高难度动作成败与细节质感时，参考主角各项技能熟练度高低。',
        showInPrompt: true,
        showInSidebar: true,
      },
    ];
    meta.storyDirectives = [
      {
        id: 'rpg_low_hp_warning',
        title: '重伤濒危状态',
        kind: 'condition_rule',
        lifecycle: 'persistent',
        priority: 90,
        condition: {
          metricChecks: [{ scope: 'protagonist', key: 'hp', op: 'lte', value: 25 }],
        },
        instruction: '主角当前已陷入重伤濒危：正文必须真实体现失血、动作迟缓与呼吸急促，高强度格斗风险大增，需寻找治疗或撤退机会。',
      },
      {
        id: 'rpg_quest_lantern',
        title: '委托·寻回林地星灯',
        kind: 'scheduled_event',
        lifecycle: 'until_resolved',
        priority: 50,
        condition: { minPhase: 1 },
        resolvedCondition: {
          worldEntityChecks: [{ name: '旧铜星灯', kind: 'item', owner: protagonistName }],
        },
        instruction: '灰石镇工会的悬赏仍在进行中：商队失落于沉雾林地的「旧铜星灯」尚未寻回，沿途可投放蛛丝马迹与线索。',
      },
    ];
    meta.narrativeGuidance.optionDimensions = ['探索搜查', '交涉打探', '整备行动', '谨慎戒备'];
    meta.uiConfig = {
      themePreset: 'parchment_fantasy',
      defaultColorMode: 'dark',
      terminology: { turnUnit: '幕', submitAction: '掷行', saveUnit: '冒险志', sandboxTitle: '冒险面板' },
      sidebarLayout: { showAgeClock: false },
    };

    const initialState = baseState(protagonistName);
    initialState.world = {
      phase: 1,
      phaseName: '第一章 · 边境启程',
      scriptState: '',
      eraDate: '霜降月 · 第1日晨',
      elapsedDays: 0,
      elapsedYears: 0,
      location: '灰石镇·橡木酒馆',
      region: '灰石镇',
      weather: '晨雾',
    };
    initialState.protagonist = {
      name: protagonistName,
      baseAge: 20,
      age: 20,
      health: '状态充沛',
      rankTitle: '铜牌冒险者',
      meters: { hp: 100, stamina: 100, gold: 50 },
      currentFocus: '在灰石镇酒馆查阅沉雾林地委托并清点补给',
    };
    initialState.characters = {
      [mateName]: {
        status: '活跃',
        role: '同行游侠',
        attitude: '干练友善，讲求配合',
        delta: '正在酒馆核对林地地图',
        location: '灰石镇·橡木酒馆',
        region: '灰石镇',
        metrics: { bond: 35, morale: 70 },
        tier: 'core',
        cse: {
          core: '冷静务实，注重队伍存活与退路规划',
          adaptive: '习惯在进林前查清补给与异象传闻',
          situational: '刚抄下沉雾林地星灯委托的赏金条款，正等同伴拿主意',
        },
        directedStances: {},
        cseHistory: [],
      },
    };
    initialState.modules = {
      skill_proficiency: {
        kind: 'metric_map',
        values: { perception: 25, combat: 20, persuasion: 20 },
      },
    };
    initialState.worldEntities = {
      'item:火石短匕': {
        key: 'item:火石短匕',
        name: '火石短匕',
        kind: 'item',
        status: 'active',
        owner: protagonistName,
        count: 1,
        tag: '装备',
        summary: '防身兼可击打引火的实用短匕',
        createdTurnId: 'turn_0',
        updatedTurnId: 'turn_0',
      },
    };
    const entities: WorldPackEntity[] = [
      {
        id: 'ent_mate_ranger',
        comment: mateName,
        category: 'character',
        entityScope: 'single',
        minPhase: 1,
        maxPhase: null,
        mvuNames: [mateName],
        aliases: [],
        keywords: [mateName, '游侠', '同伴'],
        card: `${mateName}，经验丰富的边境游侠，擅长追踪、弓术与野外求生。`,
        content: `${companionProfile}${mateName}在灰石镇周边跑了三年护送任务，对沉雾林地的雾潮规律颇有心得。性格直爽少废话，尊重同伴判断，但会在明显鲁莽时直言劝阻。`,
        constant: false,
        activationPolicy: 'auto',
        directoryVisibility: 'always',
        shortHook: '干练务实的同行游侠，精于追踪与野外应变',
        region: '灰石镇',
        attachedLocations: ['灰石镇·橡木酒馆'],
        priority: 15,
      },
      {
        id: 'ent_item_star_lantern',
        comment: '旧铜星灯',
        category: 'item',
        entityScope: 'single',
        minPhase: 1,
        maxPhase: null,
        mvuNames: [],
        aliases: ['星灯'],
        keywords: ['旧铜星灯', '星灯', '遗失委托'],
        card: '商队在沉雾林地遗失的驱雾引路古灯。',
        content: '灯罩刻有细密星轨纹路，燃起微蓝火苗时可在浓雾中照出十步内的隐藏岔路，是灰石镇工会高价悬赏寻找的关键器物。',
        constant: false,
        activationPolicy: 'semantic',
        directoryVisibility: 'auto',
        shortHook: '可驱散林地浓雾的古铜提灯，当前委托目标',
        region: '沉雾林地',
        priority: 30,
      },
    ];
    const openings: WorldPackOpening[] = [
      {
        id: 'opening_1',
        title: '橡木酒馆清晨',
        description: '壁炉余温未散，沉雾林地的悬赏令钉在木柱上',
        content: `〔霜降月 · 第1日晨 · 灰石镇·橡木酒馆 · 晨雾〕\n松木壁炉里炭火噼啪作响。${mateName}把一张卷边的羊皮悬赏令摊在橡木桌上，指尖点着「旧铜星灯」四个字：“商队前天夜里在沉雾林地外围失了货，赏金够我们撑过整个冬天。出发前，你是先去集市采买，还是直接找酒馆老板打听幸存伙计的下落？”`,
        initialLocation: '灰石镇·橡木酒馆',
        initialWeather: '晨雾',
      },
    ];
    return { meta, initialState, openings, entities: [...buildCoreEntities({ protagonistName, storyFramework, protagonistProfile, sandboxRules }), ...entities], relations: [] };
  }

  // anomaly_infinite: 规则怪谈与无限流副本
  const meta = baseMeta({
    id: params.id,
    title: nowTitle,
    subtitle: params.subtitle?.trim() || '中转基地 + 独立副本大区隔离 + 明文守则与理智阈值脚手架',
    genre,
    tags,
    protagonistName,
    capabilities: {
      regions: true,
      worldEntities: { enabled: true, kinds: ['item', 'rule'] },
      entityMetrics: { protagonist: true, character: false, faction: false },
      directives: true,
    },
  });
  const storyFramework =
    '在中转空间与多扇诡谲规则副本之间穿梭求生。每座副本独立成区，拥有严格明文守则与隐藏破绽，唯有靠逻辑推理、关键道具与克制理智消耗方能通关。';
  const protagonistProfile = `${protagonistName}，被卷入异常空间的受试者，必须以冷静观察拆解规则陷阱。`;
  const sandboxRules =
    '严格遵守当前生效副本的每一条明文守则原文，不得擅自改写字面条款；违背规则必须立即产生清晰诡异的因果代价。';
  meta.regions = [
    { id: 'reg_hub', name: '中转大厅', aliases: ['安全区', '站台', '大厅'], description: '副本间隙的休整与交换区域' },
    { id: 'reg_ward0', name: '零号病房', aliases: ['病房', '住院部', '值班室'], description: '首个夜间规则怪谈副本' },
  ];
  meta.meters = [
    {
      key: 'sanity',
      label: '理智',
      unit: 'SAN',
      min: 0,
      max: 100,
      defaultValue: 100,
      color: 'jade',
      allowChroniclerDecrease: true,
      showInPrompt: true,
      description: '低于 40 将引发感官幻觉与认知畸变',
    },
    {
      key: 'contamination',
      label: '污染',
      unit: '%',
      min: 0,
      max: 100,
      defaultValue: 0,
      color: 'crimson',
      allowChroniclerDecrease: true,
      showInPrompt: true,
      description: '触犯禁忌或直视异象累积的异常侵蚀度',
    },
  ];
  meta.customModules = [
    {
      id: 'ward0_checklist',
      label: '零号病房 · 夜间巡查表',
      schema: 'kv_map',
      fields: [
        { key: 'curfew_status', label: '熄灯阶段', defaultValue: '23:00 巡房前', chroniclerWrite: 'full' },
        { key: 'verified_clues', label: '已核实破绽', defaultValue: '尚未确认', chroniclerWrite: 'full' },
      ],
      activeWhen: { requiredRegions: ['零号病房'] },
      chroniclerRule:
        '仅在零号病房副本内，当夜班时间阶段推进或主角核实某条守则真伪漏洞时，通过 MODULE_UPDATED(op="set") 更新巡查表。',
      writerRule: '将当前熄灯阶段与已确认破绽融入紧迫氛围，切忌直接替玩家道破尚未发现的隐藏真相。',
      showInPrompt: true,
      showInSidebar: true,
    },
  ];
  meta.storyDirectives = [
    {
      id: 'anomaly_low_sanity',
      title: '低理智感官畸变',
      kind: 'condition_rule',
      lifecycle: 'persistent',
      priority: 95,
      condition: {
        metricChecks: [{ scope: 'protagonist', key: 'sanity', op: 'lte', value: 40 }],
      },
      instruction: '主角理智已跌至 40 以下：行文须穿插细微的听觉错乱、视野边缘余光异动与不可靠的细枝末节，但不得捏造虚假的系统守则条款。',
    },
    {
      id: 'ward0_clear_goal',
      title: '零号病房通关条件',
      kind: 'condition_rule',
      lifecycle: 'until_resolved',
      priority: 80,
      condition: { requiredRegions: ['零号病房'] },
      resolvedCondition: {
        worldEntityChecks: [{ name: '黎明通行卡', kind: 'item', owner: protagonistName }],
      },
      instruction: '在零号病房副本中，须严格遵循值班守则撑过凌晨巡房，并取得「黎明通行卡」方可返回中转大厅。',
    },
  ];
  meta.narrativeGuidance.optionDimensions = ['查验守则', '排查线索', '谨慎试探', '固守自保'];
  meta.uiConfig = {
    themePreset: 'cyber_terminal',
    defaultColorMode: 'dark',
    terminology: { turnUnit: '节', submitAction: '执行', saveUnit: '档案', sandboxTitle: '异常监测' },
    sidebarLayout: { showAgeClock: false },
  };

  const initialState = baseState(protagonistName);
  initialState.world = {
    phase: 1,
    phaseName: '初始阶段',
    scriptState: '',
    eraDate: '副本倒计时 06:00:00',
    elapsedDays: 0,
    elapsedYears: 0,
    location: '零号病房·值班护士台',
    region: '零号病房',
    weather: '停电阴冷',
  };
  initialState.protagonist = {
    name: protagonistName,
    baseAge: 22,
    age: 22,
    health: '清醒',
    rankTitle: '夜班观察员',
    meters: { sanity: 100, contamination: 0 },
    currentFocus: '通读零号病房夜班守则并查验异常细节',
  };
  initialState.modules = {
    ward0_checklist: {
      kind: 'kv_map',
      entries: {
        curfew_status: '23:00 巡房前',
        verified_clues: '尚未确认',
      },
    },
  };
  initialState.worldEntities = {
    'rule:零号病房夜班守则': {
      key: 'rule:零号病房夜班守则',
      name: '零号病房夜班守则',
      kind: 'rule',
      status: 'active',
      region: '零号病房',
      summary: '贴在护士台玻璃下的三则夜间明文规定',
      detail:
        '1. 23:30 熄灯后严禁回头回应走廊里的呼名。\n2. 穿白大褂的值班医生不佩戴工牌；若见到胸前挂着红色工牌者，请立刻反锁值班室。\n3. 唯有在 05:00 前核对完 404 室病历，方可在药柜暗格取得「黎明通行卡」。',
      createdTurnId: 'turn_0',
      updatedTurnId: 'turn_0',
    },
    'item:手摇应急灯': {
      key: 'item:手摇应急灯',
      name: '手摇应急灯',
      kind: 'item',
      status: 'active',
      owner: protagonistName,
      count: 1,
      tag: '随身工具',
      summary: '光束昏黄但无需电池，转动时会发出轻微齿轮声',
      createdTurnId: 'turn_0',
      updatedTurnId: 'turn_0',
    },
  };
  const entities: WorldPackEntity[] = [
    {
      id: 'ent_rule_ward0',
      comment: '零号病房夜班守则',
      category: 'rule',
      entityScope: 'single',
      minPhase: 1,
      maxPhase: null,
      mvuNames: [],
      aliases: ['夜班守则', '病房守则'],
      keywords: ['守则', '零号病房', '红工牌', '404'],
      card: '贴在护士台下的三则夜班明文规定。',
      content:
        '【明文条款】\n1. 23:30 熄灯后严禁回头回应走廊里的呼名。\n2. 穿白大褂的值班医生不佩戴工牌；若见到胸前挂着红色工牌者，请立刻反锁值班室。\n3. 唯有在 05:00 前核对完 404 室病历，方可在药柜暗格取得「黎明通行卡」。',
      constant: false,
      activationPolicy: 'auto',
      directoryVisibility: 'auto',
      shortHook: '零号病房三条夜班明文规定，触犯将引发异常',
      region: '零号病房',
      attachedLocations: ['零号病房', '护士台', '值班室'],
      triggers: { requiredRegions: ['零号病房'] },
      priority: 10,
    },
    {
      id: 'ent_item_dawn_card',
      comment: '黎明通行卡',
      category: 'item',
      entityScope: 'single',
      minPhase: 1,
      maxPhase: null,
      mvuNames: [],
      aliases: ['通行卡'],
      keywords: ['黎明通行卡', '通关道具', '药柜'],
      card: '用于开启零号病房撤离电梯、返回中转大厅的关键门禁卡。',
      content: '一张边缘发黄的磁条卡，印着褪色的「05:00 离院核准」字样，藏于值班室药柜暗格内，需先核对 404 室病历编号方可开启暗格。',
      constant: false,
      activationPolicy: 'semantic',
      directoryVisibility: 'hidden',
      shortHook: '零号病房通关关键门禁卡',
      region: '零号病房',
      priority: 25,
    },
  ];
  const openings: WorldPackOpening[] = [
    {
      id: 'opening_1',
      title: '23:00 · 值班护士台',
      description: '日光灯滋滋闪烁，玻璃板下压着泛黄的夜班守则',
      content: `〔副本倒计时 06:00:00 · 零号病房·值班护士台 · 停电阴冷〕\n头顶惨白的日光灯骤然闪了两下，消毒水混合着铁锈的气味扑面而来。护士台玻璃板下压着一张打印字迹略显晕染的《零号病房夜班守则》，墙上的石英钟指针正缓缓逼近十一点半，走廊深处传来极轻的拖鞋擦地声。`,
      initialLocation: '零号病房·值班护士台',
      initialWeather: '停电阴冷',
    },
  ];
  return { meta, initialState, openings, entities: [...buildCoreEntities({ protagonistName, storyFramework, protagonistProfile, sandboxRules }), ...entities], relations: [] };
}
