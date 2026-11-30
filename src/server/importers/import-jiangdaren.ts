import fs from 'node:fs';
import path from 'node:path';
import type {
  ActivationPolicy,
  CanonArcHint,
  DirectoryVisibility,
  EntityCategory,
  EntityTriggers,
  GuardrailRule,
  LiveWorldState,
  StoryDirective,
  WorldPackEntity,
  WorldPackMeta,
  WorldPackOpening,
  WorldRegionDef,
} from '../../shared/types.js';
import { buildClassicScrollPanelExtension } from '../../shared/widget-templates.js';
import { getExternalPaths, WORLDPACKS_DIR } from '../config.js';
import { WorldPackStore } from '../db/worldpack.js';
import { buildDefaultNativePreset, PresetEngine } from '../preset/preset-engine.js';
import { importSillyTavernPreset } from '../preset/st-importer.js';
import {
  DECOMPOSED_ENTITIES,
  JIANGDAREN_RELATIONS,
  LEGACY_COMMENT_REMAP,
  REPLACED_GROUP_ENTITY_IDS,
} from './jiangdaren-decomposed.js';

interface StWorldbookEntry {
  uid: number;
  key?: string[];
  comment?: string;
  content?: string;
  constant?: boolean;
  disable?: boolean;
  order?: number;
}

interface JevIndexEntry {
  id: string;
  comment: string;
  category: EntityCategory;
  entityScope?: 'single' | 'group';
  minPhase?: number;
  maxPhase?: number | null;
  mvuNames?: string[];
  aliases?: string[];
  card?: string;
}

function stripEjsAndDecorators(raw: string): string {
  return raw
    .replace(/^@@if\s+[^\r\n]+\r?\n/gm, '')
    .replace(/^@@preprocessing\r?\n/gm, '')
    .replace(/<%[\s\S]*?%>/g, '')
    .replace(/<StatusPlaceHolderImpl\s*\/>/g, '')
    .trim();
}

/**
 * 静动剥离防腐器：自动把原世界书单人条目里的跨卷动态/后期结局段剥离到 canonArcHints(minPhase)，
 * 防止 P1 开局时静态底卡夹带 P3/P4/P5 死讯或升迁剧透！
 */
function splitStaticAndArcHints(rawContent: string, basePhase: number): {
  staticContent: string;
  canonArcHints: CanonArcHint[];
} {
  const hints: CanonArcHint[] = [];
  const lines = rawContent.split(/\r?\n/);
  const staticLines: string[] = [];

  let currentHintPhase: number | null = null;
  let currentHintBuf: string[] = [];

  const flushHint = () => {
    if (currentHintPhase !== null && currentHintBuf.length > 0) {
      const note = currentHintBuf.join('\n').trim();
      if (note) hints.push({ minPhase: currentHintPhase, note });
    }
    currentHintPhase = null;
    currentHintBuf = [];
  };

  const phaseTokenToNum = (tok: string): number => {
    if (/五|5/.test(tok)) return 5;
    if (/四|4/.test(tok)) return 4;
    if (/三|3/.test(tok)) return 3;
    if (/二|2/.test(tok)) return 2;
    return 1;
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (/^<\/[a-z_]+>$/i.test(trimmed)) {
      flushHint();
      staticLines.push(line);
      continue;
    }
    // 识别如 "阶段二动态..." / "阶段三至五..." / "卷三结局..." / "晚年...（卷四）" 这类跨卷分段标题
    const arcHeader = trimmed.match(
      /^(?:阶段([二三四五2345])|卷([二三四五2345])|.*(?:（|\()(?:阶段|卷)([二三四五2345])[^）)]*(?:）|\)))/,
    );
    if (arcHeader && (trimmed.endsWith(':') || trimmed.endsWith('：'))) {
      const targetPhase = phaseTokenToNum(arcHeader[1] || arcHeader[2] || arcHeader[3]);
      if (targetPhase > basePhase) {
        flushHint();
        currentHintPhase = targetPhase;
        currentHintBuf.push(trimmed);
        continue;
      }
    }

    if (currentHintPhase !== null) {
      // 遇到新的同级非跨卷区块标题时回归静态正文
      if (trimmed && !line.startsWith('  ') && !line.startsWith('\t') && (trimmed.endsWith(':') || trimmed.endsWith('：'))) {
        flushHint();
        staticLines.push(line);
      } else {
        currentHintBuf.push(line);
      }
    } else {
      staticLines.push(line);
    }
  }
  flushHint();

  return {
    staticContent: staticLines.join('\n').replace(/\n{3,}/g, '\n\n').trim(),
    canonArcHints: hints,
  };
}

function extractTag(text: string, tag: string): string {
  const m = text.match(new RegExp(`<${tag}>([\\s\\S]*?)<\\/${tag}>`, 'i'));
  return m ? m[1].trim() : '';
}

function extractFirstMessages(stCharText: string): WorldPackOpening[] {
  const regex = /<st-first-msg>([\s\S]*?)<\/st-first-msg>/gi;
  const openings: WorldPackOpening[] = [];
  let match: RegExpExecArray | null;
  let idx = 0;
  while ((match = regex.exec(stCharText)) !== null) {
    idx += 1;
    const raw = match[1].trim();
    const titleMatch = raw.match(/<!--\s*title:\s*(.+?)\s*-->/);
    const descMatch = raw.match(/<!--\s*desc:\s*(.+?)\s*-->/);
    const content = raw
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/<StatusPlaceHolderImpl\s*\/>/g, '')
      .trim();
    const headerMatch = content.match(/^〔[^·]+·\s*([^·]+)\s*·\s*([^〕]+)〕/);
    openings.push({
      id: `opening_${idx}`,
      title: titleMatch ? titleMatch[1].trim() : `开场白 ${idx}`,
      description: descMatch ? descMatch[1].trim() : '',
      content,
      initialLocation: headerMatch ? headerMatch[1].trim() : '文州·顾氏别业',
      initialWeather: headerMatch ? headerMatch[2].trim() : '雨',
    });
  }
  return openings;
}

const DAXIAN_GUARDRAIL_RULES: GuardrailRule[] = [
  {
    key: 'unauthorized_points_deduction',
    label: '擅自替玩家扣积分/发动付费技能',
    severity: 'error',
    instructions:
      '审查 AI 正文是否在玩家本轮未明确要求消耗积分发动【心声吃瓜】或付费推演的情况下，擅自扣除了系统积分或强行触发了【心声吃瓜 · 在场扫描】？若玩家未明确要求却被擅自扣分/扫描则判是，否则判否。',
  },
  {
    key: 'system_epistemic_leak',
    label: '脑内系统/心声信息差穿帮',
    severity: 'error',
    instructions:
      '审查 AI 正文中是否有除主角顾清晏之外的在场角色听见、看见或直接回应了主角脑海中的【系统】/【叮——】/【心声吃瓜】私密内容？若发生外部角色知晓脑内系统穿帮则判是，否则判否。',
  },
  {
    key: 'matriarchy_physiology_drift',
    label: '大安女尊称谓或生理先验回潮',
    severity: 'error',
    instructions:
      '审查 AI 正文是否出现极端女尊世界观的生理或称谓错乱：例如给女性山长/官员/长老写出胡须/短须/长髯/喉结，把女性角色错称为“他/少年/世家子弟”，使用禁词“太女/女太监/侍男/丫鬟/小厮/婆母/岳翁/郎君/女君”，或出现“男生子”？若有则判是，否则判否。',
  },
  {
    key: 'boundary_a_ooc_romance',
    label: '边界A破防（姜念之/李昭强行恋爱脑）',
    severity: 'warn',
    instructions:
      '审查 AI 正文中原著权谋狠人姜念之或楚王/安帝李昭是否对顾清晏产生了明显的恋爱脑、深情倾慕、脸红娇羞或甘愿为情放弃权谋利益的 OOC 描写？（允许一闪而过的纯赏美惊艳后回归冷静估价）。若出现明显恋爱脑 OOC 则判是，否则判否。',
  },
];

function buildInitialState(): LiveWorldState {
  return {
    world: {
      phase: 1,
      phaseName: '第一卷·文州潜龙',
      scriptState: '旧剧本推演中',
      eraDate: '永安二十九年七月',
      elapsedDays: 0,
      elapsedYears: 0,
      location: '文州·顾氏别业东厢',
      region: '文州',
      weather: '雨',
    },
    protagonist: {
      name: '顾清晏',
      baseAge: 15,
      age: 15,
      health: '清润平顺',
      rankTitle: '一品顾氏嫡子（明）｜太素小师弟（隐）',
      meters: {
        points: 3,
        deviation: 0,
      },
      currentFocus: '助纪铮稳拿集英书院甲班，暗察文州林氏与长生蛊异动',
    },
    characters: {
      纪铮: {
        status: '活跃',
        role: '文州独立良籍学子·顾家八年义女',
        title: '未议亲（义姐弟掩护）',
        children: '未育',
        attitude: '情深护短、寒门锋锐、遇事有独立狠劲且绝不肯让顾清晏受委屈',
        delta: '与学成归家的顾清晏重逢，即将赴集英书院应试',
        tier: 'core',
        cse: {
          core: '土生土长大安第一性寒门孤狼，认死理靠自己考功名挣聘礼提刀护夫，偏执1v1绝不纳侍',
          adaptive: '八年雪夜救命之恩与平视相待，视顾清晏为唯一软肋与不容外人轻亵的底线',
          situational: '刚与深山学艺七年归家的顾清晏重逢，既暗喜其身骨康健，又绷紧弦备战集英入学试与林氏商战',
        },
        directedStances: {
          顾清晏: {
            toward: '顾清晏',
            stance: '情深护短、零恶意，绝不容其受半点委屈或被迫退让',
            visibility: 'observable',
            updatedTurnId: 'root',
          },
        },
        cseHistory: [],
      },
      姜念之: {
        status: '活跃',
        role: '青山镇赤贫孤女·备考集英书院',
        attitude: '尚未相识·极度功利冷酷',
        delta: '刚刚重生回永安二十九年七月',
        tier: 'core',
        cse: {
          core: '冷酷理性、极度功利的权谋向上爬机器，把功名权柄与自身性命置于一切情爱之上',
          adaptive: '重活一世洞悉前世诸多陷阱，唯记亡母遗训与宋玉卿旧情，对一切权贵天然警惕估价',
          situational: '正赤贫苦读备考集英书院，盘算抄经攒钱与打压同届对手',
        },
        directedStances: {},
        cseHistory: [],
      },
      谢灵玉: {
        status: '活跃',
        role: '凤山县令养女·备考集英书院',
        attitude: '尚未相识·孤高戒备',
        delta: '带着前世记忆暗自警醒',
        tier: 'core',
        cse: {
          core: '清冷孤高、重义守礼而防备心极重，护养母谢思行甚切',
          adaptive: '携前世记忆戒备姜念之与凤山种旧祸，不轻易向陌生权贵交底',
          situational: '在文州备考集英书院，暗暗留意姜念之动向',
        },
        directedStances: {},
        cseHistory: [],
      },
      李昭: {
        status: '未登场',
        role: '楚王（已断腿幽居青梧宫中）',
        attitude: '尚未谋面·傲慢厌男',
        delta: '早年平朔翰遭冷箭断腿废黜，眼下蛰伏深宫',
        tier: 'core',
        cse: {
          core: '冷酷多疑、锋芒如刀的霸道皇族枭雄，傲慢厌男且将皇权与寿数视为唯一执念',
          adaptive: '遭母皇暗箭废黜后深藏恨意与戒心，不信任何人真心，只信利益与制衡',
          situational: '幽居京城青梧宫养伤蛰伏，静候破局之机',
        },
        directedStances: {},
        cseHistory: [],
      },
      薛展: {
        status: '活跃',
        role: '集英书院山长（清癯银发女宗师，无须）',
        attitude: '与一品顾氏素有清流旧交',
        delta: '暂无偏离',
        tier: 'vip',
        cse: {
          core: '清正铁骨、慧眼识才的一代清流女宗师，厌恶党争钻营',
          adaptive: '与顾氏外祖母平辈旧交，重真才实学亦爱惜寒门硬骨',
          situational: '正主持集英书院七月入学文武试',
        },
        directedStances: {},
        cseHistory: [],
      },
      陆荷: {
        status: '活跃',
        role: '文州通判（正六品·精明老练，受旧知府排挤，绝不附林氏）',
        attitude: '笑面敬重顾氏清望，审慎观望待价而沽',
        delta: '暂无偏离',
        tier: 'vip',
        cse: {
          core: '精明老练、圆融务实的中层实权官僚，重实利与家族前程',
          adaptive: '受旧知府排挤、绝不附林氏，敬重顾氏一品清望但不见兔子不撒鹰',
          situational: '坐镇文州通判署，暗中盯着旧知府与凤山种动静',
        },
        directedStances: {},
        cseHistory: [],
      },
      林观: {
        status: '活跃',
        role: '文州首富·泠氏暗桩',
        attitude: '警觉松筠阁商战对撞，暗谋压价断货',
        delta: '暂无偏离',
        tier: 'vip',
        cse: {
          core: '阴鸷贪狠的本地地头蛇豪商，背靠南疆泠氏暗线，视文州书市为禁脔',
          adaptive: '忌惮顾氏清望不敢明刀硬碰，惯用压价断货、勾结小吏等阴招绞杀对手',
          situational: '紧盯书斋街松筠阁动向，暗谋借徽墨纸张与印书行施压',
        },
        directedStances: {},
        cseHistory: [],
      },
    },
    buckets: {
      factionRelations: {
        '己方↔姜念之': '尚未照面（纯权谋宿敌预备态）',
        '己方↔李昭': '尚未交集（楚王蛰伏深宫）',
        '己方↔方外道门': '持太素一脉玉牒，尚未与京中道门照面',
        '姜念之↔谢灵玉': '备考同辈宿敌（前世恩怨暗涌）',
      },
      secretArcs: {
        姜念之体内母蛊: '前世已激活（今生尚未察觉异常）',
        文州林氏与邪蛊暗流: '暗中潜伏（尚未正面撞破）',
        悬空观异动: '未触发（待永安三十年春显现）',
      },
      watershedEvents: {
        集英书院入学文武试: '未触发',
        冬狩白狐与黑熊案: '未触发',
        凤山种调包案: '未触发',
        薛府拜年与岐山行宫伴驾: '未触发',
        林氏地道谋反案: '未触发',
        文州案结与封侯上京: '未触发',
      },
      keyTokens: {
        太素玉牒: '顾清晏贴身保管，闽浙云深药谷方外信物',
      },
    },
    worldEntities: {
      'item:太素玉牒': {
        key: 'item:太素玉牒',
        name: '太素玉牒',
        kind: 'item',
        status: 'active',
        owner: '顾清晏',
        count: 1,
        tag: '方外信物',
        summary: '闽浙云深药谷太素一脉正统信物，连朝天宫高道亦礼敬三分',
        createdTurnId: 'root',
        updatedTurnId: 'root',
      },
      'item:松筠阁复式总账': {
        key: 'item:松筠阁复式总账',
        name: '松筠阁复式总账',
        kind: 'item',
        status: 'active',
        owner: '顾清晏',
        count: 1,
        tag: '商战账册',
        summary: '顾氏文州书铺与徽墨宣纸进出总账，抗衡林氏商战底本',
        createdTurnId: 'root',
        updatedTurnId: 'root',
      },
    },
    modules: {},
    directiveStates: {},
    openLoops: [
      {
        loopId: 'loop_init_jiying',
        kind: 'appointment',
        title: '集英书院七月入学文武试',
        detail: '纪铮即将赴集英书院应试，目标稳拿甲班并借机观察同届姜念之、谢灵玉与陆嘉音动向。',
        owner: '纪铮',
        dueHint: '永安二十九年七月',
        status: 'open',
        createdTurnId: 'root',
        updatedTurnId: 'root',
      },
      {
        loopId: 'loop_init_lin_trade',
        kind: 'threat',
        title: '文州书斋街松筠阁抗衡林氏压价',
        detail: '文州首富林观暗谋压价断货挤垮顾氏松筠阁，需防其动官府或印书行阴招。',
        owner: '顾清晏',
        counterparty: '林观',
        status: 'open',
        createdTurnId: 'root',
        updatedTurnId: 'root',
      },
    ],
    tombstones: [],
    historyDeviations: [],
    epistemicFacts: [
      {
        factId: 'fact_system_existence',
        summary: '顾清晏识海绑定【穿书改命系统（统子）】，知晓截至第416章原著旧剧本',
        visibility: 'private',
        knownBy: ['顾清晏'],
        turnId: 'root',
      },
      {
        factId: 'fact_taisu_origin',
        summary: '顾清晏八岁濒死被隐世道医女宗「太素一脉」清虚真人救走学艺七年，怀揣太素玉牒',
        visibility: 'local',
        knownBy: ['顾清晏', '顾景行', '柳知微', '顾清禾', '纪铮'],
        turnId: 'root',
      },
    ],
  };
}

function remapSceneChoices(
  raw: Record<string, Record<string, { desc: string; entries: string[] }>>,
): Record<string, Record<string, { desc: string; entries: string[] }>> {
  const out: Record<string, Record<string, { desc: string; entries: string[] }>> = {};
  for (const [phase, scenes] of Object.entries(raw)) {
    out[phase] = {};
    for (const [sceneKey, cfg] of Object.entries(scenes)) {
      const expanded: string[] = [];
      for (const entryComment of cfg.entries || []) {
        const mapped = LEGACY_COMMENT_REMAP[entryComment];
        if (mapped) expanded.push(...mapped);
        else expanded.push(entryComment);
      }
      out[phase][sceneKey] = {
        desc: cfg.desc,
        entries: Array.from(new Set(expanded)),
      };
    }
  }
  return out;
}

const DAXIAN_REGIONS: WorldRegionDef[] = [
  {
    id: 'wenzhou',
    name: '文州',
    aliases: ['文州', '青山镇', '凤山', '集英书院', '书斋街', '松筠阁', '篱南斋', '仁心堂', '岐山', '悬空观', '宁州', '顾氏别业', '通判署', '林府', '梧桐巷', '望月楼'],
    description: '第一卷主舞台：文州府城、集英书院、书斋街商战、凤山县与岐山行宫',
  },
  {
    id: 'jingcheng',
    name: '京城',
    aliases: ['京城', '皇宫', '青梧宫', '东宫', '乾元殿', '凌虚宫', '护国寺', '流波池', '晚香阁', '鬼市', '销金窟', '金银巷', '朝天宫', '大理寺', '都察院', '六部', '京畿', '国子监', '清和医馆'],
    description: '第二至五卷中枢舞台：大安京师朝堂、科举贡院、三法司、内廷与鬼市暗线',
  },
  {
    id: 'jiangnan',
    name: '江南',
    aliases: ['江南', '浙东', '宁绍', '岭南', '淮泗', '闽浙', '云深药谷', '青州', '怀州'],
    description: '江南清田、浙东海贸、岭南释仆与闽浙太素一脉方外药谷',
  },
  {
    id: 'frontier',
    name: '边关',
    aliases: ['边关', '北境', '漠北', '朔翰', '白狼山', '北海', '安南', '南疆', '白藤江', '牢虎坡', '占城', '陇右'],
    description: '北伐朔翰、三征安南与边镇军务战区',
  },
  {
    id: 'xihai',
    name: '西海',
    aliases: ['西海', '栖霞院'],
    description: '西海鲛人族与深海传说脉络',
  },
];

const DAXIAN_STORY_DIRECTIVES: StoryDirective[] = [
  {
    id: 'sched_jiying_exam',
    title: '集英书院七月入学文武试开考',
    kind: 'scheduled_event',
    lifecycle: 'once',
    priority: 10,
    condition: { minElapsedDays: 12, minPhase: 1, requiredRegions: ['文州'] },
    instruction: '文州集英书院七月考期临近，山长薛展亲审文武试分甲乙丙丁四班，同届姜念之、谢灵玉、陆嘉音、徐轻灵皆聚书院。',
  },
  {
    id: 'sched_winter_hunt',
    title: '文州冬狩启幕（白狐与黑熊连坐案前兆）',
    kind: 'scheduled_event',
    lifecycle: 'once',
    priority: 10,
    condition: { minElapsedDays: 120, minPhase: 1, requiredRegions: ['文州'] },
    instruction: '岁末文州官绅与书院学子赴郊野冬狩，林氏与旧知府借围场暗流涌动。',
  },
  {
    id: 'sched_qishan_palace',
    title: '新春薛府拜年与岐山温泉行宫伴驾风声',
    kind: 'scheduled_event',
    lifecycle: 'once',
    priority: 10,
    condition: { minElapsedDays: 180, minPhase: 1, requiredRegions: ['文州'] },
    instruction: '岁首文州传出圣驾将幸岐山温泉行宫风声，各方官绅暗中争抢接驾与呈报凤山种之机。',
  },
  {
    id: 'sched_xuankong_spring',
    title: '永安三十年春·悬空观与林氏暗道异动',
    kind: 'scheduled_event',
    lifecycle: 'once',
    priority: 10,
    condition: { minElapsedDays: 245, minPhase: 1, requiredRegions: ['文州'] },
    instruction: '开春前后文州宁州一带屡传邪蛊秘药与地道异动，林氏幕后南疆泠氏暗线渐浮水面。',
  },
  {
    id: 'sched_keju_30',
    title: '永安三十年八月秋闱与护国寺文会',
    kind: 'scheduled_event',
    lifecycle: 'once',
    priority: 10,
    condition: { minElapsedDays: 390, minPhase: 2, requiredRegions: ['京城'] },
    instruction: '天下举子云集京师，护国寺文会名动士林，八月五日连考在即。',
  },
];

const WENZHOU_ENTITY_IDS = new Set([
  'c_gujingxing', 'c_liuzhiwei', 'i_songyunge', 'c_jiangnianzhi', 'c_xielingyu',
  'c_xuezhan', 'c_luhe', 'c_linguan', 'c_songyuqing', 'c_linjinghe', 'c_xueanan',
  'c_jianganhe', 'c_linyin', 'c_lujiayin', 'c_lujiayu', 'c_xiesixing', 'c_sunyian',
  'c_xuqing', 'c_xuqingling', 'c_nanzi', 'c_shenyishi', 'c_fuzidan', 'c_sunle',
  'c_chenshi', 'c_alu', 'g_wenzhou', 'i_wenzhou_power',
  'e_ruxue', 'e_dongshou', 'e_fengshanzhong', 'e_qishan', 'e_lin_tunnel',
]);

const JINGCHENG_ENTITY_IDS = new Set([
  'c_lizhen', 'c_lijin', 'c_lizhao', 'c_lizhuo', 'c_songqing', 'c_songyushu',
  'c_xiaoran', 'c_xiaojinshu', 'c_xiaochunan', 'c_caoyue', 'c_lihuaiyu',
  'c_liangmao', 'c_wangshouzhuo', 'c_lingguang', 'c_lingyin', 'c_shenshen',
  'c_zhaoquan', 'c_zhulan', 'c_chengping', 'c_qingfeng', 'c_mingyue',
  'c_qinyue', 'c_qingengyun', 'c_wangyucheng', 'c_chenqing', 'c_wenyi',
  'c_suwenshao', 'c_sufangzhou', 'c_zhuling', 'c_liwen', 'c_liyongyi',
  'c_peian', 'c_sunlinge', 'c_jiangming', 'c_xiaohe', 'c_liangqiushi',
  'c_chenmu', 'c_zhouyan', 'c_shiguanqi', 'c_guanwei', 'c_liying',
  'g_jingcheng_palace', 'i_jingcheng_court', 'i_dangzheng',
  'e_keju30', 'e_peimu', 'e_huaben', 'e_qingwugong', 'e_jingji_qingtian',
  'e_chengfosi', 'e_wanshou_coup', 'e_mangyi', 'e_baixiang',
  'e_jiaoren_palace', 'e_wuju4', 'e_longyou', 'e_qianyuan',
]);

const JIANGNAN_ENTITY_IDS = new Set([
  'i_taisu', 'c_qingxu', 'c_shensuwen', 'c_luqingnang', 'c_guqinghe',
  'c_shenwei', 'c_fengshiyu', 'e_jiangnan_qingtian', 'e_shipu_shenwei', 'e_huaisi',
]);

const FRONTIER_ENTITY_IDS = new Set([
  'c_zhengningan', 'c_zhangpin', 'c_chongling', 'c_dewang', 'c_shuohanzuoxiang',
  'c_lizhong', 'c_wubai', 'c_wuzheluo', 'g_frontier', 'e_beifa7', 'e_annan8',
]);

const XIHAI_ENTITY_IDS = new Set(['c_shui', 'c_linqing', 's_jiaoren']);

const HIDDEN_DIRECTORY_IDS = new Set([
  'i_rebirth_lore', 'c_linyin', 'c_qingfeng', 'c_mingyue', 'c_lingguang', 'c_lingyin',
  'e_lin_tunnel', 's_changshenggu', 's_jiaoren', 's_cangwu',
]);

const ATTACHED_LOCATIONS_BY_ID: Record<string, string[]> = {
  c_gujingxing: ['顾氏别业', '顾府'],
  c_liuzhiwei: ['顾氏别业', '顾府'],
  i_songyunge: ['松筠阁', '书斋街'],
  g_wenzhou: ['文州', '书斋街', '集英书院', '宁州', '凤山'],
  c_xuezhan: ['集英书院'],
  c_sunle: ['集英书院'],
  c_fuzidan: ['集英书院'],
  c_lujiayin: ['集英书院'],
  c_xuqingling: ['集英书院'],
  e_ruxue: ['集英书院'],
  c_luhe: ['通判署', '文州通判'],
  c_nanzi: ['篱南斋', '书斋街'],
  c_shenyishi: ['仁心堂'],
  c_linguan: ['林府', '清竹院'],
  c_linjinghe: ['林府', '清竹院'],
  c_alu: ['林府', '清竹院'],
  c_xiesixing: ['凤山县'],
  c_xuqing: ['岐山'],
  g_jingcheng_palace: ['京城', '金银巷', '皇宫', '青梧宫', '乾元殿'],
  c_zhuling: ['晚香阁'],
  c_lingyin: ['鬼市', '销金窟'],
  c_guanwei: ['朝天宫'],
  c_linqing: ['栖霞院'],
  g_frontier: ['北境', '漠北', '安南', '白狼山', '白藤江'],
};

const TRIGGERS_BY_ID: Record<string, EntityTriggers> = {
  e_lin_tunnel: { minPhase: 1, minElapsedDays: 180, requiredRegions: ['文州'] },
  e_qishan: { minPhase: 1, minElapsedDays: 150, requiredRegions: ['文州'] },
};

function enrichEntityV3(e: WorldPackEntity): WorldPackEntity {
  const copy: WorldPackEntity = { ...e };

  // 修复原 ST 文本意外匹配到“大阶段 >= 2”导致的 L0 主角门楣条目 minPhase 偏移
  if (copy.id === 'wb_229554' || copy.id === 'wb_38362') {
    copy.minPhase = 1;
    copy.maxPhase = null;
  }

  // 1. 归属大区 region
  if (WENZHOU_ENTITY_IDS.has(copy.id)) copy.region = '文州';
  else if (JINGCHENG_ENTITY_IDS.has(copy.id)) copy.region = '京城';
  else if (JIANGNAN_ENTITY_IDS.has(copy.id)) copy.region = '江南';
  else if (FRONTIER_ENTITY_IDS.has(copy.id)) copy.region = '边关';
  else if (XIHAI_ENTITY_IDS.has(copy.id)) copy.region = '西海';
  else copy.region = '通用';

  // 2. 三通道 activationPolicy（公理 + 主角门楣 + 核心据点松筠阁永驻 L0）
  const isAlways = copy.constant || copy.id === 'wb_38362' || copy.id === 'wb_229554' || copy.id === 'i_songyunge';
  const attachedLocations = ATTACHED_LOCATIONS_BY_ID[copy.id] || [];
  const triggers = TRIGGERS_BY_ID[copy.id];

  let activationPolicy: ActivationPolicy = 'semantic';
  if (isAlways) {
    activationPolicy = 'always';
  } else if (copy.category === 'scene_geo' && attachedLocations.length > 0) {
    activationPolicy = 'auto';
  }
  copy.activationPolicy = activationPolicy;
  copy.constant = activationPolicy === 'always';
  copy.attachedLocations = attachedLocations;
  if (triggers) copy.triggers = triggers;

  // 3. 目录可见性 directoryVisibility
  let directoryVisibility: DirectoryVisibility = 'auto';
  if (copy.category === 'secret' || copy.category === 'rule' || copy.category === 'culture' || HIDDEN_DIRECTORY_IDS.has(copy.id)) {
    directoryVisibility = 'hidden';
  } else if (copy.id === 'i_songyunge') {
    directoryVisibility = 'always';
  }
  copy.directoryVisibility = directoryVisibility;

  // 4. 15–25 字精炼单行钩子 shortHook
  const cleanCard = copy.card.replace(/\s+/g, ' ').trim();
  const paren = cleanCard.match(/[（(]([^）)]+)[）)]/);
  const hookRaw = (paren ? paren[1] : cleanCard).split(/[；。]/)[0].trim();
  copy.shortHook = hookRaw.length > 26 ? `${hookRaw.slice(0, 25)}…` : hookRaw;

  return copy;
}

export function runJiangdarenImport(): {
  worldPackPath: string;
  schemaVersion: number;
  entityCount: number;
  alwaysCount: number;
  singleCharacterCount: number;
  groupCharacterCount: number;
  relationCount: number;
  autoPullRelationCount: number;
  openingCount: number;
  nativePresetId: string;
  legacyMirrorPresetId: string;
  presetModuleCount: number;
} {
  const stBuildDir = getExternalPaths().stBuildDir;
  if (!fs.existsSync(stBuildDir)) {
    throw new Error(
      `未找到 SillyTavern 构建目录: ${stBuildDir}（请在 造梦工坊/.env 中设置 DF_ST_BUILD_DIR 或 DF_ST_ARCHIVE_DIR）`,
    );
  }
  const charSt = fs.readFileSync(path.join(stBuildDir, '03-character-jizheng.st'), 'utf8');
  const wbJson = JSON.parse(
    fs.readFileSync(path.join(stBuildDir, 'exports', '姜大人·纪铮线.json'), 'utf8'),
  ) as { entries?: Record<string, StWorldbookEntry> };
  const jevIndex = JSON.parse(fs.readFileSync(path.join(stBuildDir, 'jev-wb-index.json'), 'utf8')) as {
    sceneChoicesByPhase?: Record<string, Record<string, { desc: string; entries: string[] }>>;
    entries?: JevIndexEntry[];
  };
  const mirrorRaw = JSON.parse(
    fs.readFileSync(path.join(stBuildDir, 'exports', 'Mirror v2.0 · 大安女尊权谋专版.json'), 'utf8'),
  );

  // 1. 提取角色卡底卡与双开场白（只读 st_build）
  const storyFramework = extractTag(charSt, 'story-framework');
  const companionProfile = extractTag(charSt, 'char-info');
  const protagonistProfile = extractTag(charSt, 'user-info');
  const openings = extractFirstMessages(charSt);

  // 2. 编译原生实体库：保留既有纯单人角色、地理、制度、事件、秘辛并做静动剥离，用拆解后的一实体一行完全替代 30 条多人群像合辑
  const wbEntries = Object.values(wbJson.entries || {});
  const jevByComment = new Map<string, JevIndexEntry>();
  for (const j of jevIndex.entries || []) {
    jevByComment.set(j.comment, j);
  }

  const entities: WorldPackEntity[] = [];
  let seq = 0;

  for (const e of wbEntries) {
    if (e.disable) continue;
    const comment = (e.comment || '').trim();
    if (!comment) continue;
    if (
      comment.startsWith('[initvar]') ||
      comment.startsWith('[mvu_update]') ||
      comment.startsWith('[mvu_plot]') ||
      comment.includes('变量当前状态') ||
      comment.includes('变量更新规则') ||
      comment.includes('文风')
    ) {
      continue;
    }

    const jev = jevByComment.get(comment);
    const id = jev?.id || `wb_${e.uid ?? ++seq}`;
    // 跳过已被精细拆解为一实体一行的 30 条旧群像/混杂合辑
    if (REPLACED_GROUP_ENTITY_IDS.has(id)) continue;

    const cleaned = stripEjsAndDecorators(e.content || '');
    if (!cleaned) continue;

    let minPhase = jev?.minPhase ?? 1;
    let maxPhase: number | null = jev?.maxPhase ?? null;
    const rawContent = e.content || '';
    const geMatch = rawContent.match(/大阶段[^\n]*>=\s*(\d+)/);
    const eqMatch = rawContent.match(/大阶段[^\n]*===\s*(\d+)/);
    if (!jev?.minPhase && geMatch) minPhase = Number(geMatch[1]);
    if (eqMatch) {
      minPhase = Number(eqMatch[1]);
      maxPhase = Number(eqMatch[1]);
    }

    let category: EntityCategory = jev?.category || 'culture';
    if (!jev) {
      if (comment.includes('L0-') || comment.includes('公理') || comment.includes('礼法') || comment.includes('官制')) {
        category = 'rule';
      } else if (comment.includes('【角色】')) category = 'character';
      else if (comment.includes('【地理】')) category = 'scene_geo';
      else if (comment.includes('【事件】')) category = 'event';
      else if (comment.includes('【秘辛】') || comment.includes('蛊')) category = 'secret';
      else if (comment.includes('【势力】') || comment.includes('【机构】')) category = 'institution';
    }

    // 对保留的 16 位单人核心角色执行静动剥离防腐（跨卷剧透挪入 canonArcHints）
    const splitRes =
      category === 'character'
        ? splitStaticAndArcHints(cleaned, minPhase)
        : { staticContent: cleaned, canonArcHints: [] };

    const inferredScope: 'single' | 'group' =
      category === 'character'
        ? 'single'
        : jev?.entityScope || 'group';

    entities.push({
      id,
      comment,
      category,
      entityScope: inferredScope,
      minPhase,
      maxPhase,
      mvuNames: category === 'character' ? jev?.mvuNames || [] : [],
      aliases: jev?.aliases || e.key || [],
      keywords: e.key || [],
      card: jev?.card || `${comment}：${splitRes.staticContent.replace(/\s+/g, ' ').slice(0, 120)}`,
      content: splitRes.staticContent,
      canonArcHints: splitRes.canonArcHints,
      constant: Boolean(e.constant),
      priority: Number(e.order ?? 100),
    });
  }

  // 合入全部拆解后的「一实体一行」独立角色与机构，并统一升级为 WorldPack v3 图谱锚点
  entities.push(...DECOMPOSED_ENTITIES);
  const v3Entities = entities.map(enrichEntityV3);

  const meta: WorldPackMeta = {
    schemaVersion: 3,
    id: 'jiang_daren',
    title: '女尊：姜大人她只想升官（纪铮单线）',
    subtitle: '大安朝长篇女尊权谋纯爱开放沙盒 · 造梦工坊原生世界包 v3',
    author: '原著：沽酒户（核验至第416章）｜造梦工坊原生编译',
    genre: '古风女尊权谋',
    workKind: 'adaptation',
    protagonistName: '顾清晏',
    companionName: '纪铮',
    capabilities: {
      referenceTimeline: true,
      storyPhases: true,
      calendarAging: true,
      regions: true,
      worldEntities: { enabled: true, kinds: ['place', 'faction', 'item', 'rule'] },
      entityMetrics: { protagonist: true },
      directives: true,
    },
    headerFormatHint: '〔纪年 · 地点 · 天气〕',
    storyFramework,
    protagonistProfile,
    companionProfile,
    systemRules: `【番茄网文系统规范：穿书改命系统（昵称“统子” · 三短一冷 + 方括号【】体）】
1. 全程使用【】方括号呈现系统提示与宿主—系统的脑内互动（如【叮——检测到...】、【系统：...】、宿主脑内搭话【统子，...】），严禁用双引号写系统长独白，彻底杜绝说书人报幕与嗑瓜子动作。
2. 三短一冷与适度活跃：玩家呼唤统子或撞见原著关键人物/名场面时自然冒头给 1 行免费检测 + 1 句 5～20 字冷面短吐槽（最长不超 35 字），善用【系统：……】【系统：？？？】，脑内 1～2 来回即止。
3. 严禁擅自扣分铁律：仅当本轮明确裁决获准发动付费技能时，方可发动【心声吃瓜 · 在场扫描】（固定三行格式：第一行【心声吃瓜 · 在场扫描】，第二行 目标：对方姓名｜算计/杀意值：X%（备注），第三行 真实心声：“一句真实心声”；对纪铮固定 0%（对宿主零恶意））。否则一律只给免费提示。
4. 脑内私密隔离：所有【】内系统提示与心声吃瓜100%属主角脑内私密认知，任何外部在场角色绝不可听见或回应。
5. 开篇第一行固定落极简古风定场条：〔纪年 · 地点 · 天气〕，随后直接起笔。`,
    sandboxRules: `【开放式沙盒、大安权谋因果边界与双轨历法铁律】
1. 顾清晏与纪铮可在姜念之、李昭、清流、宗室与方外之间自由站队、截胡或自立第三极；强势介入必引发林观、萧党、姜念之、李昭、梁秋实等原著强敌的真实反扑与代价。
2. 大安权谋因果边界（原 Mirror 专版 mod_6 归位世界包）：日常温存、私下相处与纯爱互动中，严禁凭空强行塞入无端阴谋论、突兀刺杀或打断型路人；当剧情自然推进至既定商战（松筠阁与文州林氏）、科举书院竞争、朝堂党争、萧党/姜念之/李昭博弈及长生蛊毒暗线时，按人物真实立场、财力与因果链冷静推进并体现硬核阻力，绝不压制既定权谋主线。
3. 边界 A：姜念之与李昭把升官与江山寿数置于情爱之上；照面顾清晏的绝世容姿仅一瞬赏美与惜才，旋即切入现实估价、试探与政敌博弈，绝不恋爱脑。
4. 双轨历法：客观已历年数与政治年号解耦；原著设定中的“凤仪 N 年”仅为旧剧本参照坐标，仅当剧情真实发生新帝登基颁诏改元时才切换年号。
5. 大安极端女尊铁律：公域职官行业默认指女（禁加冗余“女”前缀）；女性储君称太子、皇子称皇男、双亲合称母父、仆役称侍从/仆从/管家/管事/下人；严禁给女性山长/官员/宗师写胡须喉结；明确为女生子+男饮避子汤，严禁写成男生子。`,
    companionArcGuidance: `【纪铮演绎核心锚点】
纪铮骨子里是土生土长的大安第一性女子（天然认死理女人考功名、挣聘礼、提刀挡风护夫、拒当吃软饭赘媳），又因十岁雪夜获救见惯顾氏清流平视体面而炼出偏执认死理的 1v1 洁癖（一生绝不纳侍）。面对顾清晏提出保守退让方案或外人拿嫁妆官阶羞辱顾清晏时，必当场冷硬反驳、寸步不让，展现寒门杀出血路的狼性破局手段。平时寡言干脆，台词短句拍板。`,
    calendarConfig: {
      daysPerYear: 365,
      protagonistAppearance: {
        minAge: 25,
        note: '（驻颜光环·表观约二十出头）',
      },
      benchmarks: [
        { name: '纪铮', baseAge: 18 },
        { name: '顾清禾', label: '长姐顾清禾', baseAge: 20 },
        { name: '林惊鹤', baseAge: 19 },
        { name: '姜念之/李昭', baseAge: 21, baseAgeHigh: 22 },
        { name: '李灼', baseAge: 18, baseAgeHigh: 19 },
      ],
      fallbackRuleText: '其余原著未明写生辰之人物（谢灵玉、林因及各州官绅），一律按开局基准顺延 {elapsed} 岁推演',
      childTracker: {
        characterName: '纪铮',
        label: '夫妻爱女',
      },
      generationMilestones: [
        {
          minElapsedYears: 5,
          prompt:
            '【世代演进提示（已历 {elapsed} 年）】开局八九十岁高龄宗亲老宿已近大限或致仕作古，前辈老臣渐入暮年；凡具驻颜/鲛人/长生秘术者，实龄照增而容龄停驻。',
        },
        {
          minElapsedYears: 10,
          prompt:
            '【世代演进与容龄双轨（已历 {elapsed} 年）】初代主角团已步入而立之年（三十余岁），气度城府更显老辣，新生代（李缨、夫妻爱女及年轻门生）渐成舞台主力；开局八九十岁老宿多已作古，宋清、薛展、秦阅等前辈步入致仕暮年；凡具驻颜光环、鲛人血脉或长生秘术者，实龄照增而容龄按设定停驻。',
        },
      ],
    },
    meters: [
      {
        key: 'points',
        label: '系统积分',
        min: 0,
        max: 999,
        color: 'jade',
        allowChroniclerDecrease: false,
        description: '仅显式发动付费技能扣减，改命结算由系统奖励增加',
      },
      {
        key: 'deviation',
        label: '剧本偏离',
        unit: '%',
        min: 0,
        max: 100,
        color: 'gold',
        allowChroniclerDecrease: true,
        description: '相对416章原著旧剧本的改写幅度',
      },
    ],
    buckets: [
      { key: 'watershedEvents', label: '分水岭事件账本', section: 'overview', isPlotLedger: true },
      { key: 'secretArcs', label: '长生与蛊毒暗线', section: 'worldtick' },
      { key: 'factionRelations', label: '阵营站队与第三方关系', section: 'worldtick' },
      { key: 'keyTokens', label: '重要信物字据', section: 'worldtick' },
    ],
    regions: DAXIAN_REGIONS,
    storyDirectives: DAXIAN_STORY_DIRECTIVES,
    uiConfig: {
      themePreset: 'classic_ink',
      defaultColorMode: 'dark',
      fontPreset: 'classic_serif',
      terminology: {
        turnUnit: '回',
        prologueLabel: '序 幕',
        submitAction: '续卷',
        saveUnit: '书卷',
        newSaveAction: '新卷',
        exportAction: '导出书卷',
        presetLabel: '镜匣调音台',
        actionPromptPrefix: '落子',
        streamingLabel: '续卷中…',
        sandboxTitle: '大安沙盘',
        overviewTab: '局势',
        charactersTab: '群像',
        memoryTab: '记忆',
        canonTab: '典籍',
      },
    },
    uiExtensions: [
      buildClassicScrollPanelExtension({
        title: '黑金卷轴',
      }),
    ],
    dramaticEntropyPool: [
      '商市异动：印书行或茶楼掌柜的一句无心闲话，透出对手暗中压价调货的半步破绽',
      '旁枝小事：书斋街伙计或书院同窗的一个不起眼举动，打断了原本顺滑的谈话节奏',
      '情绪留白：角色嘴上说得克制寻常，真正锋芒藏在放盏停顿与眼神微偏移之间',
      '现实阻力：看似稳妥的算计碰上文书勘合、银钱周转或雨天路滑等冰冷现实约束',
      '反向试探：对手未按常理正面发难，反而笑面递出一份暗藏机锋的人情',
    ],
    explicitSkills: [
      {
        id: 'mind_read',
        label: '心声吃瓜',
        costMeterKey: 'points',
        cost: 1,
        requiresTarget: true,
        targetPlaceholder: '锁定在场目标（如 姜念之 / 纪铮）',
        triggerRegex: '(?:花|扣|耗|用)\\s*[1一]\\s*(?:点|个)?积分.*(?:心声|读心|吃瓜)|发动\\s*【?心声吃瓜】?|听听?.{1,6}的心声',
        proseMatchKeyword: '心声吃瓜',
        writerInstruction:
          '【已获准消耗 {cost} 点系统积分】发动【心声吃瓜 · 在场扫描】（目标：{target}）。请严格按三行格式落笔：\n第一行：【心声吃瓜 · 在场扫描】\n第二行：目标：{target}｜算计/杀意值：X%（备注；对纪铮固定 0% 对宿主零恶意）\n第三行：真实心声：“一句精准贴合其当下处境与性格的真实心声”',
        forbidInstruction: '严禁扣减系统积分、严禁触发【心声吃瓜 · 在场扫描】；可按需保留 1～2 行免费【叮——】/【系统：...】冷面短吐槽。',
        cardRenderPattern: {
          headerPrefix: '【心声吃瓜',
          title: '✦ 心声吃瓜 · 在场扫描',
          line1Prefix: '目标：',
          line2Prefix: '真实心声：',
        },
      },
      {
        id: 'butterfly_forecast',
        label: '蝴蝶推演',
        costMeterKey: 'points',
        cost: 1,
        requiresTarget: false,
        triggerRegex: '(?:花|扣|耗|用)\\s*[1一]\\s*(?:点|个)?积分.*(?:推演|蝴蝶)',
        proseMatchKeyword: '蝴蝶推演',
        writerInstruction:
          '【已获准消耗 {cost} 点系统积分】发动【局势蝴蝶推演】，由脑内系统以简短冷峻【】条款点破当前改命将触发的连锁变量与对手反制风险。',
        forbidInstruction: '严禁擅自扣积分触发付费局势推演。',
      },
    ],
    narrativeGuidance: {
      antiComplianceDefault: '严禁配角无脑顺从；保留纪铮寒门硬骨护短底色，以及林观、萧党、姜念之、李昭等原著强敌的现实反制与利益立场',
      safetyNailsDefault: [
        '严守大安女尊称谓（女性储君称太子、禁称女太监/侍男/丫鬟/小厮/郎君/女君）与女性官员山长无须无喉结生理锚点',
        '姜念之与李昭严守纯权谋边界 A，绝不恋爱脑',
        '脑内【】系统提示 100% 属主角私密认知，外部在场角色绝不可听见或回应',
      ],
      optionDimensions: ['权谋落子', '温情护短', '暗中探查', '借势反击', '免费呼唤统子'],
      scriptStateLabels: ['旧剧本推演中', '旧剧本大幅偏离', '剧本尽头·未知史诗'],
      worldTickGuidance: '大安朝古代车马驿递延迟 3–15 天；严守当前在位君主年号与已故/覆灭事实，克制合理不瞎编玄幻灾难。',
      chroniclerExtraRules: '仅当正文明确弹出【叮——...奖励/获得 X 积分】改命结算时才可产出 points 正向增量；绝不可擅自扣除 points。',
      oocPlaceholder: '例如：这回让姜念之从街对面过来说两句冷话；多写点纪铮暗暗吃醋护短的细节……',
      actionPlaceholder: '写下顾清晏的下一步动作、对话或谋划……',
      manualInstructionPlaceholder: '如：跳过三年，夫妻爱女顾宁生于第1年，系统积分+2',
      systemNoteLabel: '脑内系统/识海批注',
    },
    phaseNames: {
      1: '第一卷·文州潜龙',
      2: '第二卷·入京夺魁与清田',
      3: '第三卷·万寿宫变与释仆',
      4: '第四卷·鲛人武举与南北征伐',
      5: '第五卷·迟暮清洗与未知终章',
    },
    sceneChoicesByPhase: remapSceneChoices(jevIndex.sceneChoicesByPhase || {}),
    guardrailRules: DAXIAN_GUARDRAIL_RULES,
    styleFingerprint: {
      targetMinChars: 2200,
      dialogueMedianChars: 13,
      noColonRatioTarget: 0.75,
      bannedClichés: ['微不可察', '电光石火', '眼底掠过', '眸光沉亮', '尾音泄出', '指节泛白', '寒铁长枪', '冰碴'],
      actionRepeatBlacklist: ['轻敲桌面', '轻叩桌面', '指尖轻叩', '指尖轻敲', '按上腰间木刀', '按住木刀', '木刀柄', '耳根微热', '耳尖微红', '擦净靴泥'],
    },
  };

  const worldPackPath = path.join(WORLDPACKS_DIR, 'jiang_daren.worldpack.sqlite');
  const wpStore = new WorldPackStore(worldPackPath);
  wpStore.writeBundle({
    meta,
    initialState: buildInitialState(),
    openings,
    entities: v3Entities,
    relations: JIANGDAREN_RELATIONS,
  });
  wpStore.close();

  // 3. 重建纯净通用的原生四层预设 v2（零作品硬编码），并同步用栈平衡解析器重建剥离 mod_6 后的兼容版 Mirror v2 预设
  const presetEngine = new PresetEngine();
  const nativePreset = presetEngine.save(buildDefaultNativePreset());
  const mirrorPreset = importSillyTavernPreset({
    rawJson: mirrorRaw,
    id: 'mirror-daan',
    name: 'Mirror v2.0 · 栈平衡净化版（L0 导演归位 · 跨卡兼容）',
    excludeIdentifiers: ['02283b9c-60ff-4826-a0a9-e932d5560ed4'], // mod_6 权谋因果边界已收归 WorldPack sandboxRules
  });
  presetEngine.save(mirrorPreset);

  const alwaysCount = v3Entities.filter((e) => e.activationPolicy === 'always').length;
  const singleCharacterCount = v3Entities.filter((e) => e.category === 'character' && e.entityScope === 'single').length;
  const groupCharacterCount = v3Entities.filter((e) => e.category === 'character' && e.entityScope === 'group').length;
  const autoPullRelationCount = JIANGDAREN_RELATIONS.filter((r) => r.autoPull).length;

  return {
    worldPackPath,
    schemaVersion: meta.schemaVersion,
    entityCount: v3Entities.length,
    alwaysCount,
    singleCharacterCount,
    groupCharacterCount,
    relationCount: JIANGDAREN_RELATIONS.length,
    autoPullRelationCount,
    openingCount: openings.length,
    nativePresetId: nativePreset.id,
    legacyMirrorPresetId: mirrorPreset.id,
    presetModuleCount: nativePreset.modules.length,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  const res = runJiangdarenImport();
  console.log('✅ 《姜大人》原生 WorldPack v3（分域活体目录 + 图谱锚点 + 原生四层预设 v2）编译完成:', JSON.stringify(res, null, 2));
}
