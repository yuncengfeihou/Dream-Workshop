/**
 * Phase 5 Round 2 高逼真、高区分度千轮基准数据集公共库（Benchmark v2）
 *
 * 彻底修复首轮基准的 4 个失真短板：
 * 1. 消除画风隔离捷径：全部 42 个精写埋点与 450+ 强混淆近邻均深度融入《姜大人》原著真实人物
 *    （顾清晏/纪铮/陆荷/薛展/沈微/徐轻灵/林惊鹤/李灼/陆嘉羽）与高频地点，并穿插原著 416 章真实文风段落；
 * 2. 真实 2,500–3,300 字长正文体积：全部埋点与大量背景回合均为真实长章正文，且在 B 维度刻意把关键微细节
 *    深埋在 3,000 字长文第 14–18 段（且摘要故意略写）或长卡片末尾 privateNotes（>550 字处），专门验证
 *    「FTS5 修复 + turns_prose_fts 第 4 路 + 1600 字富档 + 核心无损原稿直出」的真实收益；
 * 3. 新增 T 维度「时序演化与旧约覆盖」（5 条 3 阶段演进链 = 15 节点）：初约 → 改期改地 → 最终定案/拆伙；
 * 4. 新增 I 维度「零关键词隐式语境唤醒 + 地狱多意图复合」（6 题）与 10 题同源强迷惑闲聊负例，共 48 题 8 维度；
 * 5. 按新默认 `6→12` 滑窗（165 卷 480–580 字里程碑 L2 卷宗）灌库，真实把千轮高潮上下文推入 170K–220K 黄金丰满实战态。
 */

import fs from 'node:fs';
import path from 'node:path';
import type {
  DomainEventPayload,
  FloorMemoryRecord,
  WorldPackEntity,
} from '../../../src/shared/types.js';
import { DATA_DIR, getExternalPaths, resolveExternalDir } from '../../../src/server/config.js';
import { SaveStore } from '../../../src/server/db/save-store.js';
import type { WorldPackStore } from '../../../src/server/db/worldpack.js';
import { embedTexts } from '../../../src/server/llm/embedding.js';

export const R2_BENCHMARK_DIR = path.join(DATA_DIR, 'benchmarks');
export const R2_REALISTIC_DB_PATH = path.join(R2_BENCHMARK_DIR, 'p5_r2_realistic_1000.sqlite');
export const R2_CANON_NOVEL_DIR = resolveExternalDir(
  'DF_NOVEL_DIR',
  path.join(getExternalPaths().novelSourcesDir, '女尊：姜大人她只想升官'),
);

export type R2QueryCategory =
  | 'direct'
  | 'alias_pronoun'
  | 'metaphor_code'
  | 'causal_chain'
  | 'temporal_override'
  | 'buried_detail'
  | 'implicit_multi'
  | 'idle_negative';

export interface R2TurnSpec {
  turnIndex: number;
  eraDate: string;
  location: string;
  userInput: string;
  proseText: string;
  summary: string;
  arcTag?: string;
  presentEntities: string[];
  mentionedEntities: string[];
  keyActions: FloorMemoryRecord['keyActions'];
  exactQuotes: FloorMemoryRecord['exactQuotes'];
  commitments: string[];
  infoTransfers: FloorMemoryRecord['infoTransfers'];
  notableDetails?: string[];
  privateNotes?: string;
}

export interface R2BenchmarkQuery {
  id: string;
  category: R2QueryCategory;
  subKind?: 'prose_only_buried' | 'private_notes_tail' | 'zero_kw_implicit' | 'multi_intent';
  label: string;
  location: string;
  userInput: string;
  recentTurnsContext: Array<{ userInput: string; proseTail: string }>;
  prevPresentEntities: string[];
  /** 全部应召回的目标轮号 */
  goldTurnIndices: number[];
  /** 时序覆盖题的核心最新有效节点（必中且须排在最晚） */
  latestCriticalTurn?: number;
  /** 深埋微细节核验词（校验完整原稿或钻取片段是否把真针送达） */
  needleKeywords?: string[];
  /** 强迷惑说明 */
  note?: string;
}

/**
 * 读取原著 416 章真实自然段落池（只读，绝不改动原著文件）
 */
export function loadCanonParagraphPool(): Array<{ chNum: number; chTitle: string; paragraphs: string[] }> {
  if (!fs.existsSync(R2_CANON_NOVEL_DIR)) {
    throw new Error(`未找到原著目录: ${R2_CANON_NOVEL_DIR}`);
  }
  const files = fs
    .readdirSync(R2_CANON_NOVEL_DIR)
    .filter((f) => f.endsWith('.txt'))
    .sort((a, b) => {
      const na = Number(a.match(/^(\d+)/)?.[1] || 0);
      const nb = Number(b.match(/^(\d+)/)?.[1] || 0);
      return na - nb;
    });

  const chapters: Array<{ chNum: number; chTitle: string; paragraphs: string[] }> = [];
  for (const file of files) {
    const raw = fs.readFileSync(path.join(R2_CANON_NOVEL_DIR, file), 'utf8').replace(/\r\n/g, '\n');
    const lines = raw
      .split('\n')
      .map((s) => s.trim())
      .filter((s) => s.length >= 18);
    if (lines.length < 4) continue;
    const chNum = Number(file.match(/^(\d+)/)?.[1] || 0);
    const chTitle = file.replace(/\.txt$/, '');
    chapters.push({ chNum, chTitle, paragraphs: lines.slice(1) });
  }
  return chapters;
}

/**
 * 将核心情节段自然编织进真实 2,700–3,250 字《姜大人》原著文风长章中：
 * - `buriedParagraph` 若提供，会被精准埋设在第 14–18 段深处（约第 1,900–2,500 字区间），模拟真实长篇深埋针！
 */
function weaveLongChapterProse(params: {
  header: string;
  coreParagraphs: string[];
  buriedParagraph?: string;
  canonChapters: Array<{ chNum: number; chTitle: string; paragraphs: string[] }>;
  seed: number;
  targetChars?: number;
}): string {
  const targetChars = params.targetChars ?? 3020;
  const chA = params.canonChapters[params.seed % params.canonChapters.length];
  const chB = params.canonChapters[(params.seed * 7 + 13) % params.canonChapters.length];
  const fillerPool = [...chA.paragraphs, ...chB.paragraphs].filter((p) => p.length >= 22);

  const out: string[] = [params.header];
  let total = params.header.length;

  // 前 3 段：核心开场段 + 原著文风铺垫
  if (params.coreParagraphs[0]) {
    out.push(params.coreParagraphs[0]);
    total += params.coreParagraphs[0].length;
  }

  let fIdx = 0;
  // 填充至 ~1,100 字
  while (total < 1100 && fIdx < fillerPool.length) {
    const p = fillerPool[fIdx++];
    out.push(p);
    total += p.length;
  }

  // 插入其余核心段落
  for (let i = 1; i < params.coreParagraphs.length; i += 1) {
    out.push(params.coreParagraphs[i]);
    total += params.coreParagraphs[i].length;
  }

  // 继续填充至第 14–18 段（~2,100 字）再埋入深埋细节段！
  while ((out.length < 14 || total < 2050) && fIdx < fillerPool.length) {
    const p = fillerPool[fIdx++];
    out.push(p);
    total += p.length;
  }

  if (params.buriedParagraph) {
    out.push(params.buriedParagraph);
    total += params.buriedParagraph.length;
  }

  // 尾部再自然收束至 targetChars（~3,000 字）
  while (total < targetChars && fIdx < fillerPool.length) {
    const p = fillerPool[fIdx++];
    out.push(p);
    total += p.length;
  }

  return out.join('\n\n');
}

/**
 * 构造全部 42 个同源高密度精写埋点（覆盖 D/A/M/C/T/B 六大类，全部 2,800–3,300 字长章正文）
 */
export function buildR2PlantedGoldTurns(
  canonChapters: Array<{ chNum: number; chTitle: string; paragraphs: string[] }>,
): Map<number, Omit<R2TurnSpec, 'turnIndex'>> {
  const mk = (
    seed: number,
    eraDate: string,
    location: string,
    weather: string,
    coreParagraphs: string[],
    buriedParagraph?: string,
  ) =>
    weaveLongChapterProse({
      header: `〔${eraDate} · ${location} · ${weather}〕`,
      coreParagraphs,
      buriedParagraph,
      canonChapters,
      seed,
      targetChars: 3000,
    });

  return new Map<number, Omit<R2TurnSpec, 'turnIndex'>>([
    // ==================== D: Direct 直接回溯（4 回：11, 89, 318, 612） ====================
    [
      11,
      {
        eraDate: '永安二十九年七月十一',
        location: '松筠阁二楼雅室',
        userInput: '雨夜在松筠阁后门密会南姊，敲定林氏私印黑账接头暗号。',
        proseText: mk(11, '永安二十九年七月十一', '松筠阁二楼雅室', '夜雨', [
          '雨丝敲打松筠阁青瓦，南姊收起油纸伞，袖底滑出半枚青铜竹节符递给顾清晏。她低声道城西旧谷仓东北角第三根杉木梁后砌着双层夹墙，林氏私印税银黑账封在油布匣内。',
          '“届时持符叩门三短一长，门内问‘霜降徽墨几何’，你答‘三钱半松烟’。”南姊又嘱咐，“守门哑仆左耳缺了一小块耳轮，若开门者耳廓完好，立刻转身撤离。”',
        ]),
        summary:
          '雨夜顾清晏在松筠阁密会篱南斋南姊，接过半枚青铜竹节符，约定日后取城西旧谷仓东北角夹墙林氏黑账的接头口令与守门辨认规矩。',
        arcTag: '林氏黑账密线',
        presentEntities: ['顾清晏', '南姊'],
        mentionedEntities: ['林氏'],
        keyActions: [
          { actor: '南姊', target: '顾清晏', action: '交付半枚青铜竹节符', outcome: '约定城西旧谷仓取林氏黑账暗号' },
        ],
        exactQuotes: [
          { speaker: '南姊', quote: '叩门三短一长，问“霜降徽墨几何”，答“三钱半松烟”。', context: '松筠阁雨夜接头暗号' },
        ],
        commitments: ['凭青铜竹节符与暗号取城西旧谷仓林氏黑账'],
        infoTransfers: [{ from: '南姊', to: '顾清晏', content: '城西旧谷仓夹墙藏有林氏黑账及暗号' }],
        notableDetails: ['守门哑仆左耳缺了一小块耳轮', '东北角第三根杉木梁后双层夹墙'],
      },
    ],
    [
      89,
      {
        eraDate: '永安三十年三月十二',
        location: '城南仁心堂内室',
        userInput: '向沈医师购置白玉药盒避毒丸，记明药性禁忌与尾款字据。',
        proseText: mk(89, '永安三十年三月十二', '城南仁心堂内室', '春阴', [
          '药香微苦，沈医师揭开青瓷钵，挑出六粒蜡封避毒丸装进雕刻折枝梅的白玉药盒推给顾清晏。',
          '“此丸只解水毒与乌头寒麻，遇烈性砒霜无效，每回半粒温酒化服，切忌同浓茶咽下，否则药性尽失反伤脾胃。”沈医师实价五百两，当场收二百两定银，立据秋税后补齐三百两尾款并托寻蜀地川贝母。',
        ]),
        summary:
          '顾清晏在城南仁心堂向沈医师购得六粒折枝梅白玉盒装避毒丸，付定银二百两并立三百两尾款字据，沈医师严嘱此丸仅解水毒乌头、切忌同浓茶咽下。',
        arcTag: '仁心堂避毒丸',
        presentEntities: ['顾清晏', '沈医师'],
        mentionedEntities: [],
        keyActions: [
          { actor: '沈医师', target: '顾清晏', action: '交付六粒白玉盒避毒丸', outcome: '收定银二百两并交代药性禁忌' },
        ],
        exactQuotes: [
          { speaker: '沈医师', quote: '只解水毒与乌头寒麻，每回半粒温酒化服，切忌同浓茶咽下。', context: '仁心堂交代禁忌' },
        ],
        commitments: ['秋税后补齐沈医师三百两尾款并代寻蜀地川贝母'],
        infoTransfers: [{ from: '沈医师', to: '顾清晏', content: '白玉盒避毒丸忌浓茶且不解砒霜' }],
        notableDetails: ['白玉药盒雕折枝梅', '六粒蜡封避毒丸', '切忌同浓茶咽下'],
      },
    ],
    [
      318,
      {
        eraDate: '永安三十二年二月十六',
        location: '集英书院藏书阁后院',
        userInput: '向薛展山长密呈疑似秋闱泄题的誊抄策论，核查纸角暗戳。',
        proseText: mk(318, '永安三十二年二月十六', '集英书院藏书阁后院', '薄雾', [
          '藏书阁石阶桂影清冷，顾清晏呈上两道疑似与州学密匣雷同的边防策论誊抄稿。',
          '薛展山长借天光细验，认出纸角盖着半枚淡青色“碧潭坊”水纹暗戳，乃去年被官府封禁的私刻书肆旧纸。他在砚底压了一枚黄铜书签，约定急报均夹在《文州舆图》第四卷中送来。',
        ]),
        summary:
          '顾清晏在集英书院藏书阁向薛展山长密呈疑似秋闱泄题的誊抄策论，薛展认出纸角“碧潭坊”水纹暗戳，嘱待复试核对笔锋并以《文州舆图》第四卷递急报。',
        arcTag: '秋闱泄题暗查',
        presentEntities: ['顾清晏', '薛展'],
        mentionedEntities: ['州学'],
        keyActions: [
          { actor: '薛展', target: '顾清晏', action: '验出碧潭坊水纹暗戳并定急报夹页暗号', outcome: '约定复试核对笔迹' },
        ],
        exactQuotes: [
          { speaker: '薛展', quote: '往后急报只管夹在《文州舆图》第四卷里送来，切莫打草惊蛇。', context: '藏书阁密议' },
        ],
        commitments: ['复试核对秋闱泄题笔迹并用舆图第四卷传递急报'],
        infoTransfers: [{ from: '薛展', to: '顾清晏', content: '泄题稿纸带封禁书肆碧潭坊淡青水纹暗戳' }],
        notableDetails: ['纸角淡青色碧潭坊水纹暗戳', '《文州舆图》第四卷夹急报', '黄铜书签'],
      },
    ],
    [
      612,
      {
        eraDate: '永安三十五年正月廿四',
        location: '京城宣武门外茶肆',
        userInput: '在京城偶遇微服查案的李灼，接过半枚云雷纹青玉佩退路信物。',
        proseText: mk(612, '永安三十五年正月廿四', '京城宣武门外茶肆', '残雪', [
          '宣武门外雪后街巷人声鼎沸，一身素青斗篷的李灼借翻检《盐铁论》残本之机，将半枚云雷纹青玉佩悄然压在顾清晏书页下。',
          '“梁秋实那帮人三日内必借清稽使名义调阅你当年在文州的旧卷。”李灼目不斜视低声道，“若京中生变，把此佩送去宣武门外广济寺后殿，交给扫阶的独臂老僧，他会备暗车送你出南门。”',
        ]),
        summary:
          '微服的李灼在京城宣武门外借买残书向顾清晏示警梁秋实欲调阅文州旧卷，并暗递半枚云雷纹青玉佩，嘱危急时交予广济寺后殿独臂老僧安排暗车出南门。',
        arcTag: '京城广济寺退路',
        presentEntities: ['顾清晏', '李灼'],
        mentionedEntities: ['梁秋实'],
        keyActions: [
          { actor: '李灼', target: '顾清晏', action: '暗递云雷纹青玉佩并告知广济寺出城暗线', outcome: '建立京城紧急撤离通道' },
        ],
        exactQuotes: [
          { speaker: '李灼', quote: '把此佩送去宣武门外广济寺后殿交予独臂老僧，他会备暗车送你出南门。', context: '微服示警' },
        ],
        commitments: ['留存云雷纹青玉佩作京城危机退路'],
        infoTransfers: [{ from: '李灼', to: '顾清晏', content: '梁秋实三日内借清稽使名义调阅文州旧档' }],
        notableDetails: ['半枚云雷纹青玉佩', '广济寺后殿独臂老僧', '暗车出南门'],
      },
    ],

    // ==================== A: Alias / Pronoun 别称与纯代词（6 回：28, 145, 264, 432, 648, 775） ====================
    [
      28,
      {
        eraDate: '永安二十九年八月廿三',
        location: '白鹭渡柳林茅棚',
        userInput: '夜访白鹭渡瘸腿老船工陈伯，托其查探恒丰粮行私盐驳船。',
        proseText: mk(28, '永安二十九年八月廿三', '白鹭渡柳林茅棚', '江雾', [
          '江雾漫过木栈，瘸腿老船工陈伯提着马灯掀起草帘，摸出一截刻着三条横杠的柳木水牌递给顾清晏。',
          '陈伯透露恒丰粮行每月逢八亥时借糟糠船在芦苇荡浅滩过驳三十包私盐，舵手肩刺青色水獭；他约十月初八酉时于西郊废窑挂一盏罩蓝布的旧风灯，喊“白露封坛，客舟借火”即交盐引流水。',
        ]),
        summary:
          '雾夜顾清晏在白鹭渡访老船工陈伯，得三杠柳木水牌并获知恒丰粮行逢八亥时过驳私盐，约定西郊废窑凭蓝布风灯与暗号“白露封坛，客舟借火”交接盐引流水。',
        arcTag: '白鹭渡私盐暗线',
        presentEntities: ['顾清晏', '陈伯'],
        mentionedEntities: ['恒丰粮行'],
        keyActions: [
          { actor: '陈伯', target: '顾清晏', action: '交出三杠柳木水牌并定西郊废窑暗号', outcome: '锁定私盐过驳时间与交接方式' },
        ],
        exactQuotes: [
          { speaker: '陈伯', quote: '见蓝布风灯喊“白露封坛，客舟借火”，我便把盐引流水交给你。', context: '白鹭渡密约' },
        ],
        commitments: ['西郊废窑凭蓝布风灯与暗号取盐引账册'],
        infoTransfers: [{ from: '陈伯', to: '顾清晏', content: '恒丰粮行每月逢八亥时借糟糠船过驳三十包私盐' }],
        notableDetails: ['三条横杠柳木水牌', '舵手肩刺青色水獭', '蓝布旧风灯'],
      },
    ],
    [
      145,
      {
        eraDate: '永安三十年九月初九',
        location: '望月楼三层暖阁',
        userInput: '与陆嘉羽雪前品茶论琴，听他吐露陆氏二房城西桑园地契秘辛。',
        proseText: mk(145, '永安三十年九月初九', '望月楼三层暖阁', '秋霜', [
          '望月楼暖阁炭香氤氲，陆嘉羽按住琴弦轻叹，坦言陆氏祠堂实有两份遗嘱，祖母留给二房的城西桑园地契被大房藏进了东苑紫檀拔步床暗屉，钥匙是一枚镶半粒红珊瑚的银簪。',
          '他只怕大房把桑园抵给外州盐商断了佃户活路，郑重托付顾清晏若在书肆牙行听闻桑园转手风声，务必先递一纸短笺。',
        ]),
        summary:
          '望月楼品茶时，陆嘉羽向顾清晏透露陆氏二房城西桑园地契被大房藏于东苑紫檀拔步床暗屉，托顾清晏留意牙行桑园抵押风声并提前通风报信。',
        arcTag: '城西桑园地契',
        presentEntities: ['顾清晏', '陆嘉羽'],
        mentionedEntities: ['陆氏'],
        keyActions: [{ actor: '陆嘉羽', target: '顾清晏', action: '托付盯紧城西桑园转手抵押风声', outcome: '顾清晏应允留意' }],
        exactQuotes: [
          { speaker: '陆嘉羽', quote: '若牙行传出城西桑园要抵给外州盐商，请顾兄务必先递我一纸短笺。', context: '望月楼托付' },
        ],
        commitments: ['留意城西桑园抵押风声并及时通知陆嘉羽'],
        infoTransfers: [{ from: '陆嘉羽', to: '顾清晏', content: '桑园地契藏于东苑紫檀拔步床暗屉，钥匙为红珊瑚银簪' }],
        notableDetails: ['东苑紫檀拔步床暗屉', '镶半粒红珊瑚的银簪'],
      },
    ],
    [
      264,
      {
        eraDate: '永安三十一年十一月廿二',
        location: '文州通判署偏厅',
        userInput: '借冬至拜会陆荷，探听通判署对西菜市米行囤积居奇的暗中布局。',
        proseText: mk(264, '永安三十一年十一月廿二', '文州通判署偏厅', '大雪', [
          '炭盆微红，通判陆荷拂去案上雪水，直言西菜市三家大米行借大雪封路私抬米价，实则背后有人故意逼文州官仓提前开赈。',
          '她把一枚雕着“平籴”二字的竹筹交给顾清晏，约定腊月初三开仓平价粜米当日，让松筠阁帮着印制三千张盖防伪朱印的购粮凭票，每户凭票限购二斗。',
        ]),
        summary:
          '冬至通判署偏厅密谈中，陆荷向顾清晏交付“平籴”竹筹，约定腊月初三开仓平抑西菜市米价时由松筠阁秘密赶印三千张防伪购粮凭票。',
        arcTag: '西菜市平籴凭票',
        presentEntities: ['顾清晏', '陆荷'],
        mentionedEntities: ['西菜市米行'],
        keyActions: [{ actor: '陆荷', target: '顾清晏', action: '交付平籴竹筹并委印三千张购粮凭票', outcome: '联手压制米商哄抬米价' }],
        exactQuotes: [{ speaker: '陆荷', quote: '腊月初三开仓当日，全靠松筠阁这三千张朱印凭票稳住西菜市民心。', context: '通判署密议' }],
        commitments: ['腊月初三前由松筠阁赶印三千张平籴防伪购粮凭票'],
        infoTransfers: [{ from: '陆荷', to: '顾清晏', content: '西菜市米行抬价意在逼官仓提前开赈' }],
        notableDetails: ['“平籴”竹筹', '三千张防伪朱印凭票', '每户限购二斗'],
      },
    ],
    [
      432,
      {
        eraDate: '永安三十三年六月初六',
        location: '浙东沈园水榭',
        userInput: '赴浙东沈园拜会沈微，议定江南书局联合发运与货栈借道事宜。',
        proseText: mk(432, '永安三十三年六月初六', '浙东沈园水榭', '梅雨', [
          '沈园水榭雨打芭蕉，浙东首富沈微亲手将江南七州书坊联运名录交给顾清晏，并赠予一枚刻着“水云”篆文的黄杨木货栈令牌。',
          '沈微嘱咐，今后顾氏商船过杭州北新关时只需亮出黄杨木牌并报“清波借风”，沈家货栈一律免收三日仓租并优先拨配快船。',
        ]),
        summary:
          '浙东沈园水榭会面，沈微赠予顾清晏“水云”篆文黄杨木货栈令牌，约定顾氏书船过杭州北新关凭牌报“清波借风”即可免三日仓租并调快船。',
        arcTag: '江南书船货栈盟约',
        presentEntities: ['顾清晏', '沈微'],
        mentionedEntities: ['北新关'],
        keyActions: [{ actor: '沈微', target: '顾清晏', action: '赠予水云黄杨木货栈令牌', outcome: '打通江南书船北上优先通道' }],
        exactQuotes: [{ speaker: '沈微', quote: '过北新关亮这块水云木牌报“清波借风”，我沈家货栈全替你兜底。', context: '沈园赠牌' }],
        commitments: ['凭水云黄杨木牌与口令借道沈家杭州货栈'],
        infoTransfers: [{ from: '沈微', to: '顾清晏', content: '北新关凭水云牌免三日仓租' }],
        notableDetails: ['“水云”篆文黄杨木令牌', '杭州北新关口令“清波借风”'],
      },
    ],
    [
      648,
      {
        eraDate: '永安三十五年五月十三',
        location: '翰林院西厢值房',
        userInput: '与林惊鹤在翰林院值房核对旧朝水利典籍，交换京官门第避忌。',
        proseText: mk(648, '永安三十五年五月十三', '翰林院西厢值房', '晴热', [
          '翰林院西厢书香阵阵，林惊鹤合上《河防通议》，指着一页批注压低嗓音提醒顾清晏，工部尚书门生最忌外官提及永安二十七年淮河决口旧账。',
          '他顺手把一张夹在书脊里的京城六部主事人情忌讳手抄笺塞给顾清晏，叮嘱她入值前务必背熟，切莫在朝房里撞上御史台的枪口。',
        ]),
        summary:
          '翰林院西厢值房内，林惊鹤向顾清晏赠予亲笔抄录的京城六部人情忌讳笺，严嘱切勿在朝房触碰永安二十七年淮河决口旧账。',
        arcTag: '翰林院避忌密笺',
        presentEntities: ['顾清晏', '林惊鹤'],
        mentionedEntities: ['工部', '御史台'],
        keyActions: [{ actor: '林惊鹤', target: '顾清晏', action: '暗赠京城六部人情忌讳手抄笺', outcome: '提醒规避永安二十七年淮河旧账雷区' }],
        exactQuotes: [{ speaker: '林惊鹤', quote: '永安二十七年淮河决口那笔旧账，朝房里半个字都别沾边。', context: '翰林院提醒' }],
        commitments: ['熟记林惊鹤所赠六部避忌手抄笺'],
        infoTransfers: [{ from: '林惊鹤', to: '顾清晏', content: '工部尚书门生极忌永安二十七年淮河决口旧案' }],
        notableDetails: ['《河防通议》书脊夹笺', '永安二十七年淮河决口旧账'],
      },
    ],
    [
      775,
      {
        eraDate: '永安三十六年十月十八',
        location: '京城国子监东廊',
        userInput: '在国子监偶遇入京述职的薛展山长，领受一封荐往内阁学士的私函。',
        proseText: mk(775, '永安三十六年十月十八', '京城国子监东廊', '霜寒', [
          '国子监银杏满地金黄，入京述职的薛展山长将一封火漆封口的荐函交到顾清晏手中，收信人正是致仕前曾掌户部度支的老学士宋怀远。',
          '薛展嘱咐，登门拜访宋老学士时不必带名贵礼盒，只需捧一罐文州明前竹叶青、再提一句“集英旧槐犹在”，老人家自会开后门相见。',
        ]),
        summary:
          '京城国子监东廊重逢，薛展山长赠顾清晏致前户部老学士宋怀远的火漆荐函，嘱以一罐文州明前竹叶青及“集英旧槐犹在”一语登门叩拜。',
        arcTag: '宋老学士火漆荐函',
        presentEntities: ['顾清晏', '薛展'],
        mentionedEntities: ['宋怀远'],
        keyActions: [{ actor: '薛展', target: '顾清晏', action: '交付致宋怀远火漆荐函', outcome: '为顾清晏引荐京中户部元老' }],
        exactQuotes: [{ speaker: '薛展', quote: '带一罐文州明前竹叶青，只说“集英旧槐犹在”，宋老自会见你。', context: '国子监嘱托' }],
        commitments: ['携文州明前竹叶青与火漆荐函拜访宋怀远老学士'],
        infoTransfers: [{ from: '薛展', to: '顾清晏', content: '拜访宋怀远需带竹叶青并提“集英旧槐犹在”' }],
        notableDetails: ['火漆封口荐函', '文州明前竹叶青', '集英旧槐犹在'],
      },
    ],

    // ==================== M: Zero-Overlap Metaphor / Code 无共词隐喻（6 回：52, 176, 342, 518, 712, 834） ====================
    [
      52,
      {
        eraDate: '永安二十九年十月十六',
        location: '文州东市古玩摊',
        userInput: '花十二两买下内藏黑风口暗道图的枯松飞鹤旧画轴。',
        proseText: mk(52, '永安二十九年十月十六', '文州东市古玩摊', '秋晴', [
          '古玩摊主实为退隐山寨探子，顾清晏花十二两买下枯松飞鹤旧画轴，松针分岔处夹层藏着黑风口三条夜运粮道图。',
          '摊主临走低语：“往后要再买山中军情，在城隍庙东侧第三棵槐树洞里塞一颗裹红蜡的核桃，三日后亥时原处相见。”',
        ]),
        summary:
          '顾清晏在东市古玩摊买下藏有黑风口运粮暗道图的枯松飞鹤画轴，并与退隐探子约定以城隍庙东侧第三棵槐树洞投红蜡核桃为再次联络信物。',
        arcTag: '黑风口暗道图',
        presentEntities: ['顾清晏'],
        mentionedEntities: ['黑风口'],
        keyActions: [{ actor: '顾清晏', action: '购得藏图画轴并约定红蜡核桃联络法', outcome: '获得山寨军情联络暗道' }],
        exactQuotes: [{ speaker: '古玩摊主', quote: '在城隍庙东侧第三棵槐树洞塞一颗裹红蜡的核桃，三日后亥时相见。', context: '暗线约定' }],
        commitments: ['以城隍庙槐树洞红蜡核桃联络山寨探子'],
        infoTransfers: [{ from: '古玩摊主', to: '顾清晏', content: '松针分岔夹层藏黑风口三条夜路图' }],
        notableDetails: ['城隍庙东侧第三棵槐树洞', '裹红蜡的核桃'],
      },
    ],
    [
      176,
      {
        eraDate: '永安三十年十一月十八',
        location: '松筠阁二楼秘库',
        userInput: '米汤暗写密函夹入《千字文》急送省城，定下茶肆说书回信曲目。',
        proseText: mk(176, '永安三十年十一月十八', '松筠阁二楼秘库', '阴冷', [
          '顾清晏用米汤在《千字文》夹页暗写文州税银异动密函，封面故意沾染半滴茶渍，托南姊驿卒急送省城按察使司。',
          '驿卒报出回信暗语：若省城愿暗查，半月内城南茶肆说书人午市连讲三日《青天断玉佩》；若省城水深不便插手，便改讲《寒江独钓》示警撤手。',
        ]),
        summary:
          '顾清晏用米汤暗写密函夹入《千字文》送往省城按察使司，约定以城南茶肆说书曲目《青天断玉佩》接手或《寒江独钓》示警撤手作为回应暗号。',
        arcTag: '省城税银密函',
        presentEntities: ['顾清晏'],
        mentionedEntities: ['南姊', '按察使司'],
        keyActions: [{ actor: '顾清晏', action: '米汤暗写密函急送省城', outcome: '约定城南茶肆说书曲目为成败信号' }],
        exactQuotes: [{ speaker: '驿卒', quote: '连讲三日《青天断玉佩》是省城接手；改讲《寒江独钓》则请立刻收手。', context: '回信暗语' }],
        commitments: ['留意城南茶肆午市说书曲目判别省城动向'],
        infoTransfers: [{ from: '驿卒', to: '顾清晏', content: '说书曲目分别代表接手与示警撤手' }],
        notableDetails: ['《千字文》封面半滴茶渍', '《青天断玉佩》与《寒江独钓》'],
      },
    ],
    [
      342,
      {
        eraDate: '永安三十二年五月十四',
        location: '松筠阁印版库房',
        userInput: '勘查松筠阁失窃四十块《大安农政全书》精刻梨木印版现场。',
        proseText: mk(342, '永安三十二年五月十四', '松筠阁印版库房', '闷热', [
          '清晨清点库房，一整箱四十块《大安农政全书》精刻梨木插图印版失窃，门锁完好而气窗铁栏被油绳锯断一根。',
          '顾清晏俯身细察尘土，发现窃贼左脚鞋底沾有赤褐色桐油泥，显系西市某家惯用桐油润版的同行书坊蓄意盗印。',
        ]),
        summary:
          '松筠阁库房失窃四十块《大安农政全书》梨木插图印版，气窗铁栏被锯断且地面残留左脚赤褐色桐油泥鞋印，锁定同行抢印。',
        arcTag: '农书梨木印版失窃',
        presentEntities: ['顾清晏'],
        mentionedEntities: [],
        keyActions: [{ actor: '顾清晏', action: '勘查印版库房失窃现场', outcome: '提取赤褐色桐油泥足迹关键线索' }],
        exactQuotes: [],
        commitments: ['凭赤褐色桐油泥足迹追查失窃四十块农书梨木印版'],
        infoTransfers: [],
        notableDetails: ['四十块梨木插图印版', '左脚赤褐色桐油泥鞋印', '油绳锯断气窗铁栏'],
      },
    ],
    [
      518,
      {
        eraDate: '永安三十四年三月初十',
        location: '京城西市锦云绣庄后堂',
        userInput: '核对西市锦云绣庄双面绣断针密账，约定买绸取账暗语。',
        proseText: mk(518, '永安三十四年三月初十', '京城西市锦云绣庄后堂', '细雨', [
          '林七娘合上木格门，捧出双面苏绣屏风面，背面青雀爪下每一截断针的针脚长短暗记工部侍郎河工回扣银数。',
          '她嘱咐：“日后取新账切勿直问，只挑一匹月白杭绸，说‘要绣青雀衔枝，枝头留三朵未开杏花’，我便把夹在衬布里的银丝密码表交给你。”',
        ]),
        summary:
          '顾清晏在京城西市锦云绣庄密会林七娘，查知双面绣青雀断针暗录工部河工贿银，定下买月白杭绸报“青雀衔枝，枝头留三朵未开杏花”取银丝密码表的暗语。',
        arcTag: '西市绣庄贿银暗账',
        presentEntities: ['顾清晏'],
        mentionedEntities: ['林七娘', '工部'],
        keyActions: [{ actor: '林七娘', target: '顾清晏', action: '展示断针暗账并约定取账暗语', outcome: '定下月白杭绸青雀杏花暗号' }],
        exactQuotes: [{ speaker: '林七娘', quote: '挑月白杭绸说“要绣青雀衔枝，枝头留三朵未开杏花”，我便交银丝密码表。', context: '绣庄接头暗语' }],
        commitments: ['凭月白杭绸青雀杏花暗语赴西市锦云绣庄取新账'],
        infoTransfers: [{ from: '林七娘', to: '顾清晏', content: '青雀爪下断针针脚对应工部回扣账目' }],
        notableDetails: ['月白杭绸', '青雀衔枝三朵未开杏花', '衬布银丝密码表'],
      },
    ],
    [
      712,
      {
        eraDate: '永安三十六年四月十九',
        location: '江南大运河枫桥夜泊码头',
        userInput: '与江南水帮舵主阿九敲定运河夜渡脱身的竹梆灯号。',
        proseText: mk(712, '永安三十六年四月十九', '江南大运河枫桥夜泊码头', '浓雾', [
          '大运河雾气弥漫，水帮舵主阿九蹲在船头敲定紧急水路撤离规矩，抛来一枚生锈铁锚吊坠作凭信。',
          '“真到走投无路，去枫桥下第三座石拱桥墩旁敲三声慢竹梆加两声急响。认准船头挂双盏红纱灯、船尾插枯芦苇的货船；千万别上只挂单盏白灯的官船暗哨！”',
        ]),
        summary:
          '江南枫桥夜雾中，水帮舵主阿九赠铁锚吊坠并与顾清晏定下运河夜渡暗号：于第三石拱桥墩敲三慢两急竹梆，认准船头双红纱灯与船尾枯芦苇货船，避开单白灯官哨。',
        arcTag: '运河夜渡暗约',
        presentEntities: ['顾清晏'],
        mentionedEntities: ['阿九', '江南水帮'],
        keyActions: [{ actor: '阿九', target: '顾清晏', action: '交付铁锚吊坠并敲定夜渡竹梆灯号', outcome: '确立运河紧急脱身水路' }],
        exactQuotes: [{ speaker: '阿九', quote: '三慢两急敲竹梆，认准船头双红纱灯、船尾插枯芦苇，切莫上单白灯暗哨！', context: '夜渡接头暗号' }],
        commitments: ['危急时凭铁锚吊坠与竹梆灯号启用运河夜渡'],
        infoTransfers: [{ from: '阿九', to: '顾清晏', content: '单白灯船只实为官府暗哨' }],
        notableDetails: ['第三座石拱桥墩', '三慢两急竹梆', '双红纱灯配船尾枯芦苇'],
      },
    ],
    [
      834,
      {
        eraDate: '永安三十七年六月初七',
        location: '凤山县茶棚',
        userInput: '微服过凤山县茶棚，听逃荒老农揭发青龙潭筑坝截水冤情。',
        proseText: mk(834, '永安三十七年六月初七', '凤山县茶棚', '燥热', [
          '凤山县尘土飞扬，逃荒老农灌下粗茶痛骂本地大旱实因上游豪强在青龙潭上游三里拐弯处私筑土石拦水坝，把灌溉千亩良田的清溪截流引去了私盐晒场与莲塘。',
          '老农掀帽低泣，称县衙师爷收了二百贯封口费压下联名状纸，里正十五岁小女儿拦轿喊冤都被打折了左臂。',
        ]),
        summary:
          '凤山县茶棚歇脚时，顾清晏听逃荒老农揭发旱情实为豪强在青龙潭上游三里筑坝截水引向晒场，且县衙师爷收贿二百贯压案。',
        arcTag: '凤山截水冤案',
        presentEntities: ['顾清晏'],
        mentionedEntities: ['凤山县衙'],
        keyActions: [{ actor: '逃荒老农', target: '顾清晏', action: '揭发青龙潭上游筑坝截水与师爷受贿', outcome: '顾清晏暗记坝址与受贿数额' }],
        exactQuotes: [{ speaker: '逃荒老农', quote: '哪是老天爷不下雨，分明是青龙潭上游三里被人筑坝截断了活水！', context: '茶棚控诉' }],
        commitments: ['暗查凤山县青龙潭私筑拦水坝截流案'],
        infoTransfers: [{ from: '逃荒老农', to: '顾清晏', content: '县衙师爷受贿二百贯压状' }],
        notableDetails: ['青龙潭上游三里拐弯处', '封口费二百贯', '私盐晒场'],
      },
    ],

    // ==================== C: 5 条跨百轮因果链（15 回） ====================
    // C1: 假银私铸案 (16 -> 252 -> 694)
    [
      16,
      {
        eraDate: '永安二十九年七月廿八',
        location: '松筠阁账房',
        userInput: '盘点松筠阁银箱，锉验发现三锭恒丰粮行付来的灌铅假官银。',
        proseText: mk(16, '永安二十九年七月廿八', '松筠阁账房', '晴', [
          '老掌柜夹起三锭十两官银往青石墩一磕，声响发闷，铁锉削开银底竟灌了四成黑铅，表面却敲着逼真的“文州永安廿九”官炉戳记。',
          '核对流水账，这三锭铅心假银全是七月廿五恒丰粮行结清印费时所付，顾清晏令封箱贴签密查官模来源。',
        ]),
        summary:
          '松筠阁账房验出三锭恒丰粮行结账付来的十两官银实为灌入四成黑铅的假银，外敲逼真官炉戳记，疑有人盗用官模私铸假银。',
        arcTag: '假银私铸案',
        presentEntities: ['顾清晏'],
        mentionedEntities: ['恒丰粮行'],
        keyActions: [{ actor: '顾清晏', action: '锉验封存三锭灌铅假官银', outcome: '锁定来源为恒丰粮行' }],
        exactQuotes: [{ speaker: '老掌柜', quote: '外头戳记分毫不差，里头灌了四成黑铅，定是偷了官炉旧模！', context: '验银现场' }],
        commitments: ['追查恒丰粮行假银铸模源头'],
        infoTransfers: [],
        notableDetails: ['灌入四成黑铅', '文州永安廿九官炉戳记'],
      },
    ],
    [
      252,
      {
        eraDate: '永安三十一年十一月初七',
        location: '城北瓦肆铁匠铺',
        userInput: '暗访城北瓦肆铁匠铺，从小六子口中追出铸模匠人周铁手藏身处。',
        proseText: mk(252, '永安三十一年十一月初七', '城北瓦肆铁匠铺', '寒风', [
          '炉火明灭间，学徒小六子收了二两碎银，交代原官铸局辞退的老匠人周铁手近月半夜常去恒丰粮行后院干私活。',
          '十天前周铁手惊慌跑来塞给小六子一只沉甸甸藏着两块铜印模的油纸包，称雇主起了杀心，随即躲进城东废砖窑。',
        ]),
        summary:
          '顾清晏在城北瓦肆铁匠铺查明匠人周铁手替恒丰粮行私铸假银模具，因察觉灭口留两块铜印模给学徒小六子后躲入城东废砖窑。',
        arcTag: '假银私铸案',
        presentEntities: ['顾清晏'],
        mentionedEntities: ['周铁手', '恒丰粮行'],
        keyActions: [{ actor: '小六子', target: '顾清晏', action: '供出周铁手藏身处及铜印模物证', outcome: '锁定城东废砖窑' }],
        exactQuotes: [{ speaker: '小六子', quote: '周师傅说雇主起了杀心，把两块铜印模塞给我便躲去城东废砖窑了。', context: '瓦肆问话' }],
        commitments: ['赴城东废砖窑寻周铁手并保全铜印模'],
        infoTransfers: [{ from: '小六子', to: '顾清晏', content: '周铁手藏于城东废砖窑并留两块铜印模' }],
        notableDetails: ['学徒小六子', '两块铜印模', '城东废砖窑'],
      },
    ],
    [
      694,
      {
        eraDate: '永安三十五年十月廿六',
        location: '城东废砖窑破屋',
        userInput: '携纪铮暴雨夜驰援城东废砖窑，录下周铁手临终血指印供词。',
        proseText: mk(694, '永安三十五年十月廿六', '城东废砖窑破屋', '暴雨', [
          '暴雨倾盆，纪铮一枪挑飞灭口刺客短刀，护住肩头中箭的周铁手。老匠人扯出棉袄夹层里的血指印工钱领条。',
          '周铁手临终指认幕后操盘手是恒丰粮行大管事赵德福，假银混入税银运往州库，换出的真纹银全存在城西宝丰当铺地下暗库，掌柜与赵德福是亲表姐妹。',
        ]),
        summary:
          '暴雨夜顾清晏与纪铮在城东废砖窑击退刺客，周铁手临终交出血指印领条，指认假银主谋为恒丰粮行大管事赵德福、真纹银全藏于城西宝丰当铺地下暗库。',
        arcTag: '假银私铸案',
        presentEntities: ['顾清晏', '纪铮'],
        mentionedEntities: ['周铁手', '赵德福', '宝丰当铺'],
        keyActions: [{ actor: '周铁手', target: '顾清晏', action: '临终指认赵德福并交血指印领条', outcome: '假银私铸案铁证闭环' }],
        exactQuotes: [{ speaker: '周铁手', quote: '主谋就是赵德福，换出来的真纹银全锁在城西宝丰当铺地窖里！', context: '临终供词' }],
        commitments: ['凭铜模与血指印领条查抄赵德福及宝丰当铺地下暗库'],
        infoTransfers: [{ from: '周铁手', to: '顾清晏', content: '赵德福为假银主谋，宝丰当铺掌柜是其表亲' }],
        notableDetails: ['血指印工钱领条', '城西宝丰当铺地下暗库'],
      },
    ],

    // C2: 书院投药案 (33 -> 368 -> 802)
    [
      33,
      {
        eraDate: '永安二十九年九月初二',
        location: '集英书院膳堂外',
        userInput: '月考晨雾中纪铮擒获往甲班茶桶投药的杂役阿福并扣下药渣。',
        proseText: mk(33, '永安二十九年九月初二', '集英书院膳堂外', '晨雾', [
          '晨雾未散，纪铮在膳堂外扣住往甲班茶桶抖落灰白药粉的杂役阿福，夺下半包残渣。',
          '阿福供称后门有戴斗笠的陌生人塞给五两银子，指使他专挑甲班茶桶下药让纪铮与姜念之月考腹痛误场。',
        ]),
        summary:
          '月考前夕纪铮在集英书院膳堂撞破杂役阿福往甲班茶桶投灰白药粉，扣下半包药渣，阿福供称受戴斗笠人五两银子指使害人误考。',
        arcTag: '书院投药案',
        presentEntities: ['纪铮'],
        mentionedEntities: ['姜念之', '阿福'],
        keyActions: [{ actor: '纪铮', action: '擒获投药杂役阿福并截留药渣', outcome: '化解甲班月考投毒危机' }],
        exactQuotes: [{ speaker: '阿福', quote: '那人戴斗笠塞给我五两银子，专叫我往甲班茶桶倒这包粉。', context: '被擒供词' }],
        commitments: ['追查指使书院膳堂投药的幕后之人'],
        infoTransfers: [],
        notableDetails: ['杂役阿福', '酬金五两银子'],
      },
    ],
    [
      368,
      {
        eraDate: '永安三十二年七月初八',
        location: '城南仁心堂药柜前',
        userInput: '请沈医师化验集英书院截获的灰白药渣，追查西街回春堂买家。',
        proseText: mk(368, '永安三十二年七月初八', '城南仁心堂药柜前', '晴', [
          '沈医师银针蘸验后指出灰白粉末掺了番泻叶与醉仙桃花，服后非但腹绞，还会手腕发颤半日握不住笔。',
          '核对城中配货簿，文州唯有西街“回春堂”存有醉仙桃花，且腊月前只批售过两包给穿青绸直裰的徐府管事。',
        ]),
        summary:
          '沈医师化验书院药渣确认掺有令人手颤的醉仙桃花，查明全城唯西街回春堂有售且仅卖予徐府管事。',
        arcTag: '书院投药案',
        presentEntities: ['顾清晏', '沈医师'],
        mentionedEntities: ['徐府', '回春堂'],
        keyActions: [{ actor: '沈医师', target: '顾清晏', action: '化验确认醉仙桃花并查出回春堂买家', outcome: '线索锁定徐府管事' }],
        exactQuotes: [{ speaker: '沈医师', quote: '掺了醉仙桃花叫人手颤握不住笔，全城唯西街回春堂卖给过徐府管事。', context: '化验结论' }],
        commitments: ['质询徐府管事购药去向'],
        infoTransfers: [{ from: '沈医师', to: '顾清晏', content: '醉仙桃花系西街回春堂售予徐府管事' }],
        notableDetails: ['醉仙桃花令人手颤', '西街回春堂账页'],
      },
    ],
    [
      802,
      {
        eraDate: '永安三十七年二月十四',
        location: '集英书院竹林石亭',
        userInput: '亮出回春堂抄本对质徐轻灵，查明堂兄徐轻舟盗用马药真相。',
        proseText: mk(802, '永安三十七年二月十四', '集英书院竹林石亭', '细雨', [
          '竹林细雨中顾清晏亮出回春堂抄本，徐轻灵变色澄清醉仙桃花原是买来治烈马蹄伤的麻药，被堂兄徐轻舟偷走半包企图借月考拉下纪铮。',
          '徐轻灵当场折箭立誓，三日内亲自押堂兄徐轻舟到薛展山长面前认罪领罚。',
        ]),
        summary:
          '竹林石亭对质中，徐轻灵澄清醉仙桃花原治马蹄伤、系堂兄徐轻舟盗药策划书院投毒，折箭立誓三日内亲押堂兄向薛展山长领罚。',
        arcTag: '书院投药案',
        presentEntities: ['顾清晏', '徐轻灵'],
        mentionedEntities: ['纪铮', '薛展', '徐轻舟'],
        keyActions: [{ actor: '徐轻灵', target: '顾清晏', action: '澄清真相并立誓押送徐轻舟认罪', outcome: '书院投药案水落石出' }],
        exactQuotes: [{ speaker: '徐轻灵', quote: '是我堂兄徐轻舟偷了马药，三日内我亲押他去见薛山长！', context: '竹林对质' }],
        commitments: ['核验徐轻灵三日内押堂兄向薛山长认罪'],
        infoTransfers: [{ from: '徐轻灵', to: '顾清晏', content: '书院投药真凶为徐轻舟盗用治马蹄伤麻药' }],
        notableDetails: ['真凶徐轻舟', '治烈马蹄伤麻药'],
      },
    ],

    // C3: 北仓霉粮亏空案 (74 -> 448 -> 762)
    [
      74,
      {
        eraDate: '永安三十年二月初六',
        location: '文州北仓三号囤',
        userInput: '暗查北仓三号囤陈粮，发现底层掺石灰砂土隐瞒七百石霉变。',
        proseText: mk(74, '永安三十年二月初六', '文州北仓三号囤', '阴寒', [
          '顾清晏借核对官仓杂役册入北仓三号囤，探针戳到底层竟带出大片发黑结块的霉谷与白花花石灰砂土。',
          '账面标“存粟四千二百石”，实则去年梅雨漏水霉变近七百石，前任仓曹用石灰掺砂压底瞒报。',
        ]),
        summary:
          '顾清晏暗探文州北仓三号囤，查实账面四千二百石实则霉变亏空近七百石，系前任仓曹用石灰掺砂压底瞒报。',
        arcTag: '北仓霉粮亏空案',
        presentEntities: ['顾清晏'],
        mentionedEntities: ['北仓仓曹'],
        keyActions: [{ actor: '顾清晏', action: '探针暗验北仓三号囤底粮', outcome: '掌握七百石霉粮石灰掺砂实据' }],
        exactQuotes: [],
        commitments: ['深挖北仓七百石霉粮亏空背后官商勾结'],
        infoTransfers: [],
        notableDetails: ['北仓三号囤', '账面四千二百石实亏七百石', '石灰掺砂压底'],
      },
    ],
    [
      448,
      {
        eraDate: '永安三十三年七月廿一',
        location: '文州城东官窑',
        userInput: '顺藤追查北仓霉粮去向，在官窑账本中抓出陆荷旧属私卖官谷证据。',
        proseText: mk(448, '永安三十三年七月廿一', '文州城东官窑', '晴', [
          '顾清晏暗核城东官窑炭票底簿，查出前任仓曹并非单纯受潮隐瞒，而是将三百石好谷暗换成劣糠卖给了官窑窑主抵赌债，连同发霉四百石凑成七百石大窟窿。',
          '窑主见势不妙交出当年经手押运的仓吏签押单，上面赫然盖着户部外放清查官幕僚的私章。',
        ]),
        summary:
          '顾清晏在城东官窑查获押运签押单，证实北仓七百石亏空中三百石好谷被私卖抵债，且牵连户部清查官幕僚私章。',
        arcTag: '北仓霉粮亏空案',
        presentEntities: ['顾清晏'],
        mentionedEntities: ['户部'],
        keyActions: [{ actor: '顾清晏', action: '从城东官窑追获仓吏签押单', outcome: '锁定户部清查幕僚勾结证据' }],
        exactQuotes: [],
        commitments: ['联合陆荷在户部清查前反手举报幕僚舞弊'],
        infoTransfers: [],
        notableDetails: ['三百石好谷私卖抵债', '户部幕僚私章签押单'],
      },
    ],
    [
      762,
      {
        eraDate: '永安三十六年九月初三',
        location: '京城户部度支司',
        userInput: '在京城户部度支司借北仓签押单与陆荷联动，一举扳倒贪墨幕僚。',
        proseText: mk(762, '永安三十六年九月初三', '京城户部度支司', '秋爽', [
          '户部度支司核账堂上，顾清晏协同陆荷上呈文州北仓三号囤探验录与城东官窑签押原单，当庭揭发清查幕僚纵容仓曹以石灰掺砂补账。',
          '度支郎中大怒当场革除该幕僚差事，并补拨邻县新谷七百石填平文州北仓亏空，嘉奖顾清晏与陆荷护仓有功。',
        ]),
        summary:
          '京城户部度支司堂审中，顾清晏与陆荷凭北仓探验录与官窑签押单揭翻勾结幕僚，获准补拨七百石新谷填平亏空并得嘉奖。',
        arcTag: '北仓霉粮亏空案',
        presentEntities: ['顾清晏', '陆荷'],
        mentionedEntities: ['户部'],
        keyActions: [{ actor: '顾清晏', target: '户部', action: '当庭呈递北仓与官窑双证', outcome: '扳倒贪墨幕僚并补齐七百石新谷' }],
        exactQuotes: [{ speaker: '陆荷', quote: '七百石霉粮旧账今日总算彻底翻篇，再没人能拿北仓拿捏文州了。', context: '户部核账结案' }],
        commitments: ['北仓霉粮案圆满收束'],
        infoTransfers: [{ from: '顾清晏', to: '户部', content: '呈交北仓三号囤与官窑签押双证' }],
        notableDetails: ['补拨新谷七百石', '度支司革除贪墨幕僚'],
      },
    ],

    // C4: 漕运盐引暗线 (112 -> 496 -> 846)
    [
      112,
      {
        eraDate: '永安三十年六月初四',
        location: '文州南郊运河闸口',
        userInput: '在运河闸口发现双套编号的官盐引票存根。',
        proseText: mk(112, '永安三十年六月初四', '文州南郊运河闸口', '骤雨', [
          '运河闸口查验商船时，顾清晏无意瞥见闸官桌角压着两张同编号“永安丙字九百零八”的盐引存根，一张朱砂印鲜亮，另一张印泥偏褐且少了一角骑缝花押。',
        ]),
        summary:
          '顾清晏在运河闸口发现两张同号“永安丙字九百零八”的双套盐引存根，怀疑有人借重号盐引反复夹带私盐过关。',
        arcTag: '重号盐引暗线',
        presentEntities: ['顾清晏'],
        mentionedEntities: ['运河闸官'],
        keyActions: [{ actor: '顾清晏', action: '暗记重号盐引存根编号“永安丙字九百零八”', outcome: '察觉重号洗盐手法' }],
        exactQuotes: [],
        commitments: ['追查重号盐引“永安丙字九百零八”背后私刻团伙'],
        infoTransfers: [],
        notableDetails: ['永安丙字九百零八重号盐引', '缺角骑缝花押'],
      },
    ],
    [
      496,
      {
        eraDate: '永安三十四年正月十五',
        location: '姑苏盐运司旧档房',
        userInput: '借查书坊税册名义潜查姑苏盐运司旧档，比对丙字九百零八流向。',
        proseText: mk(496, '永安三十四年正月十五', '姑苏盐运司旧档房', '雪晴', [
          '沈微暗中打通门路，顾清晏在姑苏盐运司旧档房查到“永安丙字九百零八”真引早已核销，而重号假引连续三年被挂在梁氏姻亲名下的安顺船行反复过闸，累计偷逃盐税逾两万两。',
        ]),
        summary:
          '顾清晏在沈微相助下潜查姑苏盐运司旧档，查实重号假引“永安丙字九百零八”被梁氏姻亲名下安顺船行连用三年、偷逃盐税两万余两。',
        arcTag: '重号盐引暗线',
        presentEntities: ['顾清晏', '沈微'],
        mentionedEntities: ['安顺船行', '梁氏'],
        keyActions: [{ actor: '顾清晏', action: '比对姑苏盐运司旧档锁定安顺船行', outcome: '坐实三年逃税两万两' }],
        exactQuotes: [],
        commitments: ['收集安顺船行最后一次过闸实船人证'],
        infoTransfers: [{ from: '沈微', to: '顾清晏', content: '协助调阅姑苏盐运司核销底册' }],
        notableDetails: ['安顺船行连用三年', '偷逃盐税逾两万两'],
      },
    ],
    [
      846,
      {
        eraDate: '永安三十七年七月十九',
        location: '通州漕运码头',
        userInput: '在通州码头会同纪铮与李灼旧部截获安顺船行重号盐船。',
        proseText: mk(846, '永安三十七年七月十九', '通州漕运码头', '夜风', [
          '通州码头灯火通明，顾清晏亮出姑苏核销底册影本，纪铮带人封锁安顺船行三艘重号盐船，当场起出伪造“永安丙字九百零八”铜版一块与夹层私盐四百包。',
        ]),
        summary:
          '通州漕运码头收网，顾清晏与纪铮截获安顺船行三艘重号盐船，起出伪造丙字九百零八盐引铜版与私盐四百包。',
        arcTag: '重号盐引暗线',
        presentEntities: ['顾清晏', '纪铮'],
        mentionedEntities: ['安顺船行', '李灼'],
        keyActions: [{ actor: '纪铮', target: '安顺船行', action: '封船起出伪造盐引铜版与四百包私盐', outcome: '重号盐引案人赃俱获' }],
        exactQuotes: [],
        commitments: ['移交伪造盐引铜版与安顺船行账册给御史台'],
        infoTransfers: [],
        notableDetails: ['三艘重号盐船', '私盐四百包', '伪造盐引铜版'],
      },
    ],

    // C5: 京城御史弹劾风波 (198 -> 562 -> 888)
    [
      198,
      {
        eraDate: '永安三十一年二月初九',
        location: '京城吏部考功司外',
        userInput: '听闻梁派御史以出身商贾书肆为由准备密弹顾清晏。',
        proseText: mk(198, '永安三十一年二月初九', '京城吏部考功司外', '春风', [
          '吏部考功司外，同科进士悄悄递话，称梁秋实门下御史正搜集松筠阁早年刊印话本的旧事，意图构陷顾清晏“官商混同、有辱斯文”。',
        ]),
        summary:
          '顾清晏在吏部考功司外获知梁秋实门下御史正搜罗松筠阁早年印书旧事，图谋以“官商混同”密章弹劾。',
        arcTag: '御史弹劾反击战',
        presentEntities: ['顾清晏'],
        mentionedEntities: ['梁秋实', '松筠阁'],
        keyActions: [{ actor: '顾清晏', action: '提前获知梁派御史弹劾风声', outcome: '着手准备剥离书肆明面产权' }],
        exactQuotes: [],
        commitments: ['提前备齐松筠阁早年合规纳税文书反制弹劾'],
        infoTransfers: [],
        notableDetails: ['梁派御史构陷“官商混同”'],
      },
    ],
    [
      562,
      {
        eraDate: '永安三十四年八月初四',
        location: '都察院外长街',
        userInput: '林惊鹤暗递御史弹劾草稿副本，帮顾清晏提前核对驳词。',
        proseText: mk(562, '永安三十四年八月初四', '都察院外长街', '秋雨', [
          '秋雨绵绵，林惊鹤撑伞与顾清晏擦肩而过，不动声色塞过一卷抄录的御史弹劾草稿，指出对方把松筠阁捐印赈灾农书的功绩歪曲成私揽官银。',
        ]),
        summary:
          '都察院外长街雨中，林惊鹤暗递梁派御史弹劾草稿，揭露其蓄意将松筠阁捐印赈灾农书歪曲成私揽官银。',
        arcTag: '御史弹劾反击战',
        presentEntities: ['顾清晏', '林惊鹤'],
        mentionedEntities: ['都察院'],
        keyActions: [{ actor: '林惊鹤', target: '顾清晏', action: '暗递御史弹劾草稿副本', outcome: '顾清晏提前摸清弹劾靶点' }],
        exactQuotes: [],
        commitments: ['调取文州官府赈灾农书受捐印凭当庭自证'],
        infoTransfers: [{ from: '林惊鹤', to: '顾清晏', content: '弹劾核心在于歪曲松筠阁捐印赈灾农书账目' }],
        notableDetails: ['松筠阁捐印赈灾农书受捐凭据'],
      },
    ],
    [
      888,
      {
        eraDate: '永安三十七年十月初九',
        location: '奉天殿东暖阁',
        userInput: '朝会当堂呈交文州历年纳税与捐印农书红契，反参梁派御史诬告。',
        proseText: mk(888, '永安三十七年十月初九', '奉天殿东暖阁', '晴冷', [
          '奉天殿东暖阁议事，面对梁派御史发难，顾清晏不慌不忙呈上文州历年完税红契与州府嘉奖松筠阁义捐三千册《大安农政全书》的官凭，反把诬告御史驳得哑口无言，女帝当场训斥御史风闻不实。',
        ]),
        summary:
          '奉天殿东暖阁当堂对质，顾清晏呈上完税红契与义捐三千册农书官凭击碎梁派弹劾，获女帝认可并训斥诬告御史。',
        arcTag: '御史弹劾反击战',
        presentEntities: ['顾清晏'],
        mentionedEntities: ['梁秋实'],
        keyActions: [{ actor: '顾清晏', action: '当殿亮出完税红契与义捐农书官凭', outcome: '彻底粉碎梁派御史弹劾' }],
        exactQuotes: [{ speaker: '顾清晏', quote: '臣所印皆劝农赈灾之书，笔笔完税有凭，敢请御史大人对质！', context: '东暖阁反击' }],
        commitments: ['御史弹劾风波以顾清晏全胜告终'],
        infoTransfers: [],
        notableDetails: ['义捐三千册农书官凭', '女帝训斥诬告御史'],
      },
    ],

    // ==================== T: 时序演化与旧约覆盖（5 条 × 3 节点 = 15 回 · NEW!） ====================
    // T1: 文州秋税接头方案（T42 初约 → T386 改期改地 → T812 最终定案）
    [
      42,
      {
        eraDate: '永安二十九年九月廿一',
        location: '文州城南老茶坊',
        userInput: '与陆荷初定秋税底册交接规矩：城南老茶坊、口令“秋雨打芭蕉”、带五百两现银。',
        proseText: mk(42, '永安二十九年九月廿一', '文州城南老茶坊', '微雨', [
          '城南老茶坊二楼临窗，顾清晏与陆荷初次敲定秋税底册交接方案：定于九月初十亥时在城南老茶坊后门碰头，口令为“秋雨打芭蕉”，并由顾氏备齐五百两现银作押运脚费。',
          '二人约定若无风吹草动便依此旧方案执行。',
        ]),
        summary:
          '【初版旧约】顾清晏与陆荷在城南老茶坊初定秋税交接方案：九月初十亥时城南老茶坊后门接头，口令“秋雨打芭蕉”，携带五百两现银。',
        arcTag: '秋税接头方案演进',
        presentEntities: ['顾清晏', '陆荷'],
        mentionedEntities: [],
        keyActions: [{ actor: '陆荷', target: '顾清晏', action: '初定城南老茶坊接头方案', outcome: '约定口令“秋雨打芭蕉”及五百两现银' }],
        exactQuotes: [{ speaker: '陆荷', quote: '初定九月初十亥时城南老茶坊见，报“秋雨打芭蕉”，带五百两脚费。', context: '第一版初约' }],
        commitments: ['（初版）城南老茶坊口令“秋雨打芭蕉”交接秋税底册'],
        infoTransfers: [{ from: '陆荷', to: '顾清晏', content: '秋税初版接头地为城南老茶坊、口令秋雨打芭蕉' }],
        notableDetails: ['初版地点：城南老茶坊', '初版口令：秋雨打芭蕉', '初版银两：五百两'],
      },
    ],
    [
      386,
      {
        eraDate: '永安三十二年九月初五',
        location: '文州通判署书房',
        userInput: '因城南茶坊暴露，与陆荷改约城西旧盐仓、口令“霜叶红于火”、改为一千二百两。',
        proseText: mk(386, '永安三十二年九月初五', '文州通判署书房', '大风', [
          '陆荷急召顾清晏入通判署，神色凝重告知城南老茶坊已被梁派眼线盯上，原先的“秋雨打芭蕉”与城南茶坊接头方案必须作废。',
          '双方现场修改第二版方案：改至城西旧盐仓后门，口令更换为“霜叶红于火”，且因改走水路加派护卫，现银预算提高至一千二百两。',
        ]),
        summary:
          '【二版变更】因城南老茶坊暴露，陆荷与顾清晏作废初版“秋雨打芭蕉”，改定第二版方案：改在城西旧盐仓后门接头，新口令“霜叶红于火”，携带一千二百两现银。',
        arcTag: '秋税接头方案演进',
        presentEntities: ['顾清晏', '陆荷'],
        mentionedEntities: [],
        keyActions: [{ actor: '陆荷', target: '顾清晏', action: '作废城南茶坊旧约并改为城西旧盐仓', outcome: '口令改为“霜叶红于火”、银两增至一千二百两' }],
        exactQuotes: [{ speaker: '陆荷', quote: '城南茶坊已暴露，“秋雨打芭蕉”作废！改去城西旧盐仓，口令换“霜叶红于火”，备一千二百两。', context: '第二版改约' }],
        commitments: ['（二版变更）改在城西旧盐仓报“霜叶红于火”交接'],
        infoTransfers: [{ from: '陆荷', to: '顾清晏', content: '城南老茶坊暴露，改为城西旧盐仓与霜叶红于火' }],
        notableDetails: ['作废城南老茶坊与秋雨打芭蕉', '二版地点：城西旧盐仓', '二版口令：霜叶红于火'],
      },
    ],
    [
      812,
      {
        eraDate: '永安三十七年三月十二',
        location: '文州北门外三里破土地庙',
        userInput: '户部巡按突查盐仓，与陆荷最终拍板废弃盐仓，定案北门破土地庙、口令“寒江雪满弓”、只验半枚虎头铜印不带现银。',
        proseText: mk(812, '永安三十七年三月十二', '文州北门外三里破土地庙', '冷雨', [
          '户部巡按突然封查城西旧盐仓，陆荷与顾清晏趁夜赶赴北门外三里破土地庙，当面彻底推翻前两版方案：城南茶坊与城西旧盐仓均已彻底废弃，“秋雨打芭蕉”和“霜叶红于火”两个旧口令一概作废禁用！',
          '最终有效定案拍板如下：交接地点定在北门外三里破土地庙后院，唯一有效新口令改为“寒江雪满弓”，且一律不再携带任何现银（避免盘查露馅），改凭半枚虎头铜印核验直交底册！',
        ]),
        summary:
          '【最终有效定案】因城西旧盐仓遭户部巡按突查，顾清晏与陆荷彻底废弃前两版旧约（城南老茶坊/城西旧盐仓与旧口令均作废），最终拍板：地点为北门外三里破土地庙后院，唯一有效口令“寒江雪满弓”，不带现银、仅凭半枚虎头铜印交接！',
        arcTag: '秋税接头方案演进',
        presentEntities: ['顾清晏', '陆荷'],
        mentionedEntities: ['户部巡按'],
        keyActions: [
          {
            actor: '陆荷',
            target: '顾清晏',
            action: '彻底作废城南茶坊与城西盐仓旧约，拍板最终土地庙方案',
            outcome: '定案北门破土地庙、口令“寒江雪满弓”、验半枚虎头铜印、零现银',
          },
        ],
        exactQuotes: [
          {
            speaker: '陆荷',
            quote: '盐仓也废了！从今往后前两版全不算数，只在北门外三里破土地庙后院见，口令只认“寒江雪满弓”，一文现银都不带，只验半枚虎头铜印！',
            context: '最终有效定案',
          },
        ],
        commitments: ['【最新有效】北门外三里破土地庙后院，口令“寒江雪满弓”，凭半枚虎头铜印交接，严禁带现银或沿用旧口令'],
        infoTransfers: [{ from: '陆荷', to: '顾清晏', content: '城西旧盐仓与霜叶红于火彻底作废，最新有效为北门破土地庙与寒江雪满弓' }],
        notableDetails: ['最终地点：北门外三里破土地庙后院', '最终口令：寒江雪满弓', '零现银仅验半枚虎头铜印'],
      },
    ],

    // T2: 纪铮京城安身小院计划（T66 → T412 → T824）
    [
      66,
      {
        eraDate: '永安三十年正月十四',
        location: '顾氏别业西院廊下',
        userInput: '纪铮初约将来赴京买下城南槐花胡同带老蜡梅的荒院，题匾“晏雪居”。',
        proseText: mk(66, '永安三十年正月十四', '顾氏别业西院廊下', '晴', [
          '练枪歇息时纪铮翻着京城舆图笑道，来年会试得中定要攒八百两盘下城南槐花胡同尽头那处带两棵老蜡梅的小院，匾额就题“晏雪居”。',
        ]),
        summary:
          '【初版约定】纪铮与顾清晏在西院初约日后赴京攒八百两买下城南槐花胡同老蜡梅小院，拟题匾额“晏雪居”。',
        arcTag: '京城安身宅院演进',
        presentEntities: ['顾清晏', '纪铮'],
        mentionedEntities: [],
        keyActions: [{ actor: '纪铮', target: '顾清晏', action: '初约京城城南槐花胡同购院', outcome: '拟名“晏雪居”' }],
        exactQuotes: [{ speaker: '纪铮', quote: '买不起就先租三年，城南槐花胡同那小院匾额就题“晏雪居”。', context: '初版私约' }],
        commitments: ['（初版）赴京买城南槐花胡同小院题名“晏雪居”'],
        infoTransfers: [],
        notableDetails: ['初版：城南槐花胡同·晏雪居'],
      },
    ],
    [
      412,
      {
        eraDate: '永安三十三年三月十九',
        location: '京城客栈雅间',
        userInput: '槐花胡同被圈建官署，与纪铮改看西城甜水巷青砖院拟题“听松小筑”。',
        proseText: mk(412, '永安三十三年三月十九', '京城客栈雅间', '微风', [
          '抵京打听才知城南槐花胡同已被工部圈地扩建官署，原定“晏雪居”彻底泡汤。纪铮另寻了西城甜水巷一处青砖二进院，暂拟改题“听松小筑”。',
        ]),
        summary:
          '【二版变更】因城南槐花胡同圈建官署，“晏雪居”计划作废；纪铮与顾清晏改看中京城西城甜水巷青砖二进院，暂拟题名“听松小筑”。',
        arcTag: '京城安身宅院演进',
        presentEntities: ['顾清晏', '纪铮'],
        mentionedEntities: ['工部'],
        keyActions: [{ actor: '纪铮', target: '顾清晏', action: '因槐花胡同拆改另寻西城甜水巷二进院', outcome: '暂定名“听松小筑”' }],
        exactQuotes: [{ speaker: '纪铮', quote: '槐花胡同已圈成官署了，西城甜水巷那处青砖院倒清幽，不如叫“听松小筑”。', context: '二版变更' }],
        commitments: ['（二版）考察西城甜水巷听松小筑'],
        infoTransfers: [],
        notableDetails: ['槐花胡同已圈建官署', '二版：西城甜水巷·听松小筑'],
      },
    ],
    [
      824,
      {
        eraDate: '永安三十七年四月廿八',
        location: '京城宣武门内青竹坊七号院',
        userInput: '放弃甜水巷，最终与纪铮买下宣武门内青竹坊七号院正式挂匾“清铮居”。',
        proseText: mk(824, '永安三十七年四月廿八', '京城宣武门内青竹坊七号院', '晴暖', [
          '顾清晏升任京官后嫌西城甜水巷上朝路远，二人最终放弃甜水巷“听松小筑”，合资二千四百两正式买下宣武门内青竹坊七号院落户安家。',
          '红绸揭开，大门正式挂上亲笔题写的“清铮居”黑漆金字匾额，东偏院三间瓦房专门留作书院旧友进京赶考借住之所。',
        ]),
        summary:
          '【最终定案】放弃西城甜水巷，顾清晏与纪铮合资二千四百两正式买下京城宣武门内青竹坊七号院落户，挂匾“清铮居”，东偏院留供旧友赶考借住。',
        arcTag: '京城安身宅院演进',
        presentEntities: ['顾清晏', '纪铮'],
        mentionedEntities: [],
        keyActions: [{ actor: '顾清晏', target: '纪铮', action: '放弃甜水巷正式购入宣武门内青竹坊七号院', outcome: '挂匾“清铮居”落户定居' }],
        exactQuotes: [{ speaker: '纪铮', quote: '槐花胡同和甜水巷都成过眼云烟了，往后宣武门内青竹坊七号“清铮居”才是咱们的正经家！', context: '乔迁挂匾' }],
        commitments: ['【最新有效】定居宣武门内青竹坊七号院“清铮居”'],
        infoTransfers: [],
        notableDetails: ['最终宅址：宣武门内青竹坊七号院', '最终匾额：清铮居', '成交价二千四百两'],
      },
    ],

    // T3: 沈微盐茶分润密契（T95 → T478 → T852 彻底清算拆伙）
    [
      95,
      {
        eraDate: '永安三十年四月十七',
        location: '浙东沈园水榭',
        userInput: '与沈微初签盐茶联营密契，定二成半干股与姑苏永安钱庄“寒山钟鸣七响”口令。',
        proseText: mk(95, '永安三十年四月十七', '浙东沈园水榭', '细雨', [
          '沈微推过包铜沉香木匣，与顾清晏签下盐茶联营密契，顾氏凭漕运批文分二成半干股，凭鱼纹玉扣到姑苏永安钱庄找周掌柜报“寒山钟鸣七响”支银。',
        ]),
        summary:
          '【初版密契】沈微与顾清晏在沈园初签盐茶暗股密契，定二成半干股，凭鱼纹玉扣到姑苏永安钱庄报“寒山钟鸣七响”支取现银。',
        arcTag: '沈微盐茶暗股演进',
        presentEntities: ['顾清晏', '沈微'],
        mentionedEntities: ['永安钱庄'],
        keyActions: [{ actor: '沈微', target: '顾清晏', action: '初签二成半盐茶干股密契', outcome: '交付鱼纹玉扣与姑苏钱庄口令' }],
        exactQuotes: [{ speaker: '沈微', quote: '持鱼纹玉扣到姑苏永安钱庄报“寒山钟鸣七响”，随时可支三千两。', context: '初版密契' }],
        commitments: ['（初版）按季核对二成半盐茶暗股'],
        infoTransfers: [{ from: '沈微', to: '顾清晏', content: '姑苏永安钱庄周掌柜口令寒山钟鸣七响' }],
        notableDetails: ['初版二成半盐茶干股', '鱼纹玉扣', '寒山钟鸣七响'],
      },
    ],
    [
      478,
      {
        eraDate: '永安三十三年十一月初十',
        location: '杭州聚福庄账房',
        userInput: '官盐稽查趋严，与沈微改约拆分为一成半书肆股与一成茶股，改杭州聚福庄李掌柜对接。',
        proseText: mk(478, '永安三十三年十一月初十', '杭州聚福庄账房', '阴', [
          '因朝廷严查官盐暗股，沈微约顾清晏在杭州修订旧契：撤掉姑苏永安钱庄暗账，原二成半改为一成半明面书肆股加一成茶叶股，对接人改为杭州聚福庄李掌柜。',
        ]),
        summary:
          '【二版改约】因官盐稽查趋严，沈微与顾清晏撤销姑苏钱庄旧口令，改拆为一成半书肆股与一成茶股，由杭州聚福庄李掌柜对接。',
        arcTag: '沈微盐茶暗股演进',
        presentEntities: ['顾清晏', '沈微'],
        mentionedEntities: ['聚福庄'],
        keyActions: [{ actor: '沈微', target: '顾清晏', action: '修订盐茶契撤销姑苏钱庄旧线', outcome: '改由杭州聚福庄拆股结算' }],
        exactQuotes: [{ speaker: '沈微', quote: '姑苏钱庄那条线停了，往后全归杭州聚福庄李掌柜走明账。', context: '二版改约' }],
        commitments: ['（二版）由杭州聚福庄结算书肆茶股'],
        infoTransfers: [],
        notableDetails: ['撤销姑苏钱庄线', '改杭州聚福庄李掌柜'],
      },
    ],
    [
      852,
      {
        eraDate: '永安三十七年八月初五',
        location: '京城松筠阁总号后堂',
        userInput: '入京官阶日升，与沈微当面结清六千两彻底拆伙并焚毁沉香木匣旧契。',
        proseText: mk(852, '永安三十七年八月初五', '京城松筠阁总号后堂', '晴', [
          '顾清晏官声渐重，沈微主动携六千两银票登门彻底了断过往全部暗股干系。二人在炭盆前亲手焚毁沉香木匣内的初版与二版密契、收回鱼纹玉扣。',
          '双方正式立下清结字据：此前所有盐茶暗股与钱庄口令全部永久终止，往后顾氏与沈家仅维持明面书画瓷器往来，绝不再涉半文盐引分润！',
        ]),
        summary:
          '【最终清算了结】沈微携六千两银票与顾清晏当面彻底清算拆伙，炭盆焚毁沉香木匣全部盐茶旧契并收回鱼纹玉扣，永久终止一切盐茶暗股，此后仅作明面书画往来。',
        arcTag: '沈微盐茶暗股演进',
        presentEntities: ['顾清晏', '沈微'],
        mentionedEntities: [],
        keyActions: [{ actor: '顾清晏', target: '沈微', action: '结清六千两并当面焚毁全部盐茶旧契', outcome: '盐茶暗股永久清零拆伙' }],
        exactQuotes: [{ speaker: '沈微', quote: '六千两清账，旧契烧成灰，鱼纹玉扣我也收回，往后咱俩干干净净再不沾盐引！', context: '最终清算' }],
        commitments: ['【已永久结案】盐茶暗股彻底清零，严禁再提姑苏钱庄提银或分润'],
        infoTransfers: [],
        notableDetails: ['一次结清六千两', '焚毁沉香木匣旧契', '收回鱼纹玉扣永久终止'],
      },
    ],

    // T4: 徐轻灵关系演进（T128 敌对赌约 → T504 缓和互助 → T866 兵部人脉京官同盟）
    [
      128,
      {
        eraDate: '永安三十年七月廿二',
        location: '集英书院讲堂外',
        userInput: '与徐轻灵在书院针锋相对，立下秋闱若败便当众让出甲班首席的赌约。',
        proseText: mk(128, '永安三十年七月廿二', '集英书院讲堂外', '酷暑', [
          '集英书院策论辩驳针锋相对，徐轻灵气盛立下狠话赌约，若秋闱名次低于顾清晏便当众交出甲班首席木牌，双方一度势同水火。',
        ]),
        summary: '【初期敌对】徐轻灵在集英书院与顾清晏争锋立下秋闱赌约，双方势同水火。',
        arcTag: '徐轻灵盟约演进',
        presentEntities: ['顾清晏', '徐轻灵'],
        mentionedEntities: [],
        keyActions: [{ actor: '徐轻灵', target: '顾清晏', action: '立下秋闱名次赌约', outcome: '双方关系跌入敌对低谷' }],
        exactQuotes: [{ speaker: '徐轻灵', quote: '秋闱放榜见真章，谁输谁当众交出甲班首席牌！', context: '初期赌约' }],
        commitments: ['（初期敌对）与徐轻灵秋闱名次赌约'],
        infoTransfers: [],
        notableDetails: ['初期敌对赌约'],
      },
    ],
    [
      504,
      {
        eraDate: '永安三十四年二月十八',
        location: '集英书院东斋',
        userInput: '投药案真相大白后，徐轻灵主动赔礼并与顾清晏签书院联防互助契。',
        proseText: mk(504, '永安三十四年二月十八', '集英书院东斋', '晴', [
          '押送堂兄认罪后徐轻灵坦荡登门赔礼，撕毁早年赌约，与顾清晏达成书院防备外派学阀倾轧的临时互助默契。',
        ]),
        summary: '【中期缓和】徐轻灵押堂兄认罪后登门赔礼，撕毁早年赌约并与顾清晏达成书院临时互助默契。',
        arcTag: '徐轻灵盟约演进',
        presentEntities: ['顾清晏', '徐轻灵'],
        mentionedEntities: [],
        keyActions: [{ actor: '徐轻灵', target: '顾清晏', action: '登门赔礼并撕毁旧赌约', outcome: '化敌为临时互助' }],
        exactQuotes: [],
        commitments: ['（中期缓和）书院防备外派学阀临时互助'],
        infoTransfers: [],
        notableDetails: ['撕毁早年赌约'],
      },
    ],
    [
      866,
      {
        eraDate: '永安三十七年九月初一',
        location: '京城宣武门酒楼雅间',
        userInput: '京考放榜后与徐轻灵确立互保同盟，获其托付兵部职方司旧人脉。',
        proseText: mk(866, '永安三十七年九月初一', '京城宣武门酒楼雅间', '秋晴', [
          '京城对饮，徐轻灵将徐家在兵部职方司经营十年的旧人脉名帖双手奉与顾清晏，二人正式结成互保不泄底的京官同盟，早年书院意气之争彻底翻篇。',
        ]),
        summary:
          '【最终定案】京城对饮后，徐轻灵将徐家兵部职方司旧人脉名帖托付顾清晏，双方正式确立互保不泄底的京官铁盟，早年赌约与隔阂彻底一笔勾销。',
        arcTag: '徐轻灵盟约演进',
        presentEntities: ['顾清晏', '徐轻灵'],
        mentionedEntities: ['兵部职方司'],
        keyActions: [{ actor: '徐轻灵', target: '顾清晏', action: '托付兵部职方司旧人脉并结成京官同盟', outcome: '确立互保铁盟' }],
        exactQuotes: [{ speaker: '徐轻灵', quote: '往后朝堂风浪大，我徐家在兵部职方司的旧门路归你调遣，咱俩背靠背互保！', context: '京城结盟' }],
        commitments: ['【最新有效】与徐轻灵为京官互保铁盟，可调动兵部职方司旧人脉'],
        infoTransfers: [{ from: '徐轻灵', to: '顾清晏', content: '交付兵部职方司旧人脉名帖' }],
        notableDetails: ['兵部职方司旧人脉名帖', '京官互保铁盟'],
      },
    ],

    // T5: 密奏递呈路线（T156 州学月报 → T540 琉璃厂转李灼 → T892 翰林院林惊鹤内阁红漆匣+墨梅私章）
    [
      156,
      {
        eraDate: '永安三十年十月十二',
        location: '文州州学偏房',
        userInput: '初定借州学月报夹页递交密折给省城按察使司。',
        proseText: mk(156, '永安三十年十月十二', '文州州学偏房', '阴', [
          '顾清晏初入仕途时约定将地方急报夹在州学月报封底送往省城按察使司。',
        ]),
        summary: '【初版路线】顾清晏初定借文州州学月报夹页递交地方密折至按察使司。',
        arcTag: '密奏呈递路线演进',
        presentEntities: ['顾清晏'],
        mentionedEntities: ['按察使司'],
        keyActions: [{ actor: '顾清晏', action: '初定州学月报递折路线', outcome: '建立初期地方呈报渠道' }],
        exactQuotes: [],
        commitments: ['（初版）借州学月报递密折'],
        infoTransfers: [],
        notableDetails: ['初版：州学月报'],
      },
    ],
    [
      540,
      {
        eraDate: '永安三十四年六月初二',
        location: '京城琉璃厂旧书肆',
        userInput: '按察使司易主后，改由琉璃厂旧书摊转呈李灼直递都察院。',
        proseText: mk(540, '永安三十四年六月初二', '京城琉璃厂旧书肆', '晴', [
          '省城按察使司换人后州学月报路线失效，顾清晏进京与李灼商定改经琉璃厂旧书摊夹在《通鉴》内转递都察院。',
        ]),
        summary: '【二版变更】州学月报路线失效，顾清晏与李灼改定由京城琉璃厂旧书摊夹《通鉴》转呈都察院。',
        arcTag: '密奏呈递路线演进',
        presentEntities: ['顾清晏', '李灼'],
        mentionedEntities: ['都察院'],
        keyActions: [{ actor: '李灼', target: '顾清晏', action: '启用琉璃厂书摊转递路线', outcome: '替代失效的州学月报通道' }],
        exactQuotes: [],
        commitments: ['（二版）经琉璃厂书摊由李灼转递密折'],
        infoTransfers: [],
        notableDetails: ['二版：琉璃厂旧书摊转李灼'],
      },
    ],
    [
      892,
      {
        eraDate: '永安三十七年十月十八',
        location: '翰林院西厢值房',
        userInput: '李灼外放巡边，与林惊鹤定案最终密奏通道：内阁值房红漆匣、折角盖“墨梅”私章。',
        proseText: mk(892, '永安三十七年十月十八', '翰林院西厢值房', '霜降', [
          '李灼奉旨外放西北巡边，琉璃厂书摊线随之停用。翰林院编修林惊鹤正式接棒，与顾清晏拍板最终密奏渠道：直接经内阁值房红漆匣呈御案，且真折右下角必须折起半寸并加盖极小的“墨梅”私章，无墨梅章者一律视为伪折拦截！',
        ]),
        summary:
          '【最终定案】因李灼外放巡边，州学与琉璃厂旧线全停；顾清晏与林惊鹤拍板最终密奏路线：直接经内阁值房红漆匣直呈御案，真折须折角并盖“墨梅”小私章验真。',
        arcTag: '密奏呈递路线演进',
        presentEntities: ['顾清晏', '林惊鹤'],
        mentionedEntities: ['李灼', '内阁'],
        keyActions: [{ actor: '林惊鹤', target: '顾清晏', action: '接棒确立内阁值房红漆匣与墨梅私章验真机制', outcome: '建成直达御案的最终密奏专线' }],
        exactQuotes: [{ speaker: '林惊鹤', quote: '李灼已出京，旧书摊线彻底封了；今后真折全走内阁值房红漆匣，折角必盖“墨梅”小章！', context: '最终密奏定案' }],
        commitments: ['【最新有效】密奏走林惊鹤内阁值房红漆匣，真折须盖“墨梅”小私章'],
        infoTransfers: [{ from: '林惊鹤', to: '顾清晏', content: '琉璃厂旧线已停，最新为内阁红漆匣配墨梅私章' }],
        notableDetails: ['最终渠道：内阁值房红漆匣', '验真印记：折角盖“墨梅”小私章'],
      },
    ],

    // ==================== B: 深埋 3,000 字长文微细节 + privateNotes 长尾（6 回 · NEW!） ====================
    // B1-B3: 故意不在 summary 写目标细节！全部深埋在 3,000 字正文第 15-17 段（专门检验 turns_prose_fts + 核心无损原稿直出！）
    [
      47,
      {
        eraDate: '永安二十九年十月初四',
        location: '松筠阁后院作坊',
        userInput: '巡视松筠阁秋季印书作坊，核查纸张进货与装订排期。',
        proseText: mk(
          47,
          '永安二十九年十月初四',
          '松筠阁后院作坊',
          '晴',
          [
            '秋阳照进松筠阁后院，纸墨味扑鼻。顾清晏逐一核验新运抵的徽州毛边纸成色，又吩咐掌柜把今年乡试策论集提前十日排印，赶在寒潮前装船发往邻县。',
          ],
          '临出作坊前，头发花白的装订匠老孙头悄悄拉住顾清晏袖口。他摊开少去半截的左手无名指，低声演示自己在每批官印底册封底内页左下角留下的防伪绝活：用极细银针斜着扎出“三点梅花针眼”，寻常肉眼根本瞧不出来，唯有对光斜照才显露真容；老孙头反复叮嘱，这批册子绝不可拿硫磺熏虫，一旦沾了硫磺烟气，三点梅花针眼边缘便会发黑露馅。',
        ),
        // 故意略写装订匠与梅花针眼细节，模拟真实场记遗漏！
        summary:
          '顾清晏巡视松筠阁后院作坊，查验新到徽州毛边纸成色并安排提前十日排印今年乡试策论集，嘱咐掌柜赶在寒潮前发往邻县各书肆。',
        presentEntities: ['顾清晏'],
        mentionedEntities: ['松筠阁'],
        keyActions: [{ actor: '顾清晏', action: '查验徽州毛边纸并敲定乡试策论集排期', outcome: '确定提前十日赶印装船' }],
        exactQuotes: [],
        commitments: ['寒潮前完成乡试策论集装船发运'],
        infoTransfers: [],
      },
    ],
    [
      214,
      {
        eraDate: '永安三十一年五月十六',
        location: '文州知府衙门花厅',
        userInput: '随陆荷出席文州知府夏宴，观察京中派驻官员宴席礼数。',
        proseText: mk(
          214,
          '永安三十一年五月十六',
          '文州知府衙门花厅',
          '晴暖',
          [
            '知府花厅丝竹悠扬，文州大小官吏齐聚一堂。顾清晏陪陆荷坐在末席，留心打量从京中户部南下督办夏税的官员言谈举止，席间众人大多客套寒暄、互探官场风向。',
          ],
          '散席换茶的片刻空隙，陆荷借整袖之机贴近顾清晏耳畔飞快提醒：“上首那位户部新任主事周明远有个极少人知的隐疾——他对海蟹与桂花蜜严重过敏，哪怕沾上半滴也会顷刻喉肿失声；还有他腰间那枚素白玉佩背面，刻着极小的‘戊辰七月初九’生辰暗字，日后若要在京中递投名状，记准千万避开蟹宴与桂花糕。”',
        ),
        // 故意略写周明远过敏与玉佩暗字！
        summary:
          '顾清晏随陆荷出席文州知府衙门夏宴，观察京中户部南下督税官员席间礼数与地方官吏应对，席间客套寒暄后安然散席。',
        presentEntities: ['顾清晏', '陆荷'],
        mentionedEntities: ['户部'],
        keyActions: [{ actor: '顾清晏', action: '随陆荷赴知府衙门夏宴观察官员动向', outcome: '熟悉督税官员行止' }],
        exactQuotes: [],
        commitments: [],
        infoTransfers: [],
      },
    ],
    [
      395,
      {
        eraDate: '永安三十二年十月初三',
        location: '白鹭渡北岸货栈',
        userInput: '雨夜协同纪铮巡查白鹭渡北岸货栈，清点南来北往商船泊位。',
        proseText: mk(
          395,
          '永安三十二年十月初三',
          '白鹭渡北岸货栈',
          '细雨',
          [
            '夜雨斜织，白鹭渡北岸灯笼昏黄。顾清晏与纪铮披蓑衣沿河堤巡视泊位，核对过境茶船与粮船的保甲号牌，岸边脚夫来去匆匆，表面一派寻常货运景象。',
          ],
          '纪铮借修补缆绳钻到栈桥底听了一炷香墙角，回来压低嗓音向顾清晏报信：“真正暗藏走私火药硝石的根本不是码头最显眼的大头船，而是缩在芦苇边、船身漆着‘癸字柒拾肆号’的浅吃水菜船！我瞧见押船汉子开暗板了——必须先拔掉右舷第四颗铜铆钉，再把旁边铁环逆时针拧半圈，船底夹舱才会无声弹开。”',
        ),
        // 故意略写癸字柒拾肆号与铜铆钉机关！
        summary:
          '细雨夜顾清晏与纪铮披蓑衣巡查白鹭渡北岸货栈，核查沿堤泊位商船保甲号牌与夜间卸货秩序，未打草惊蛇便悄然退回。',
        presentEntities: ['顾清晏', '纪铮'],
        mentionedEntities: ['白鹭渡'],
        keyActions: [{ actor: '纪铮', action: '夜间巡查白鹭渡北岸泊位', outcome: '摸清货栈夜间调度规律' }],
        exactQuotes: [],
        commitments: ['继续暗中盯紧白鹭渡夜间异常船只'],
        infoTransfers: [],
      },
    ],

    // B4-B6: 信息故意压在长卡片 >550 字之后的 `privateNotes` 与 3,000 字长正文深处！（专门考验 420 字旧切片 vs 1600 字富档！）
    [
      578,
      {
        eraDate: '永安三十四年十月十四',
        location: '松筠阁议事花厅',
        userInput: '与梁氏宗亲谈判松筠阁扩股分润，表面让步实则暗设资产防火墙。',
        proseText: mk(
          578,
          '永安三十四年十月十四',
          '松筠阁议事花厅',
          '阴',
          [
            '梁氏宗亲仗着京中靠山上门施压，执意要强占松筠阁三成干股并派账房入驻查账。顾清晏面上云淡风轻，与对方来回拉扯字句，历时两个时辰才勉强签下一份附带多项分红限制条款的扩股文书。',
          ],
          '送走洋洋得意的梁氏宗亲后，顾清晏独自锁上书房门冷笑一声。梁家抢走的不过是个空壳铺面招牌——早在三日前她便暗中将松筠阁真正值钱的《农政全书》活字雕版母本、全套精刻铜字模以及外州书肆印税契，神不知鬼不觉全部转挂到了纪铮外祖母名下的乡间田产暗契下；而开启城西私库的唯一一把“寅字暗库二号钥”，已被她用蜂蜡封进了书房紫檀砚盒的底层夹层里。',
        ),
        summary:
          '梁氏宗亲仗势登门逼迫松筠阁扩股，顾清晏在议事花厅周旋两个时辰，表面答应让出三成书肆铺面干股并允其派账房查账，同时在文书中逐条写明红利核算周期、进货验收审批权、学徒聘用规程、店铺修缮摊派及年终盘库细则等十余项繁复商事条款，暂稳住梁氏宗亲锋芒。',
        presentEntities: ['顾清晏'],
        mentionedEntities: ['梁氏宗亲', '松筠阁'],
        keyActions: [
          { actor: '梁氏宗亲', target: '顾清晏', action: '登门施压索要松筠阁三成干股', outcome: '签下附带繁复限制条款的扩股文书' },
          { actor: '顾清晏', action: '以十余项商事细则拖延对方实际接管进度', outcome: '保住日常铺面经营主控权' },
        ],
        exactQuotes: [
          { speaker: '顾清晏', quote: '既是一起做买卖，进货验收、学徒月钱、年终盘库总得白纸黑字写清楚，免得日后伤了和气。', context: '花厅周旋' },
          { speaker: '梁氏管事', quote: '顾大人爽快，只要三成干股落在纸面上，这些铺面杂务我们梁家自然依规矩办。', context: '签约得意' },
        ],
        commitments: ['按季向梁氏宗亲公示明面铺面流水账', '保留书肆日常进货与学徒聘用审批权'],
        infoTransfers: [{ from: '顾清晏', to: '梁氏宗亲', content: '表面同意让出松筠阁明面铺面三成干股' }],
        notableDetails: ['活字雕版母本转挂纪铮外祖母名下乡产', '寅字暗库二号钥封于紫檀砚盒夹层'],
        privateNotes:
          '【主角绝密暗手】表面给梁家的是空壳铺面，实则核心活字雕版母本与外州印税契已暗中转挂纪铮外祖母名下乡产，开启私库的“寅字暗库二号钥”藏在书房紫檀砚盒底层夹层！',
      },
    ],
    [
      728,
      {
        eraDate: '永安三十六年六月十二',
        location: '翰林院典籍库偏室',
        userInput: '与林惊鹤共同核校历年官盐旧册，不动声色留存缺失页压痕底证。',
        proseText: mk(
          728,
          '永安三十六年六月十二',
          '翰林院典籍库偏室',
          '闷热',
          [
            '盛夏典籍库闷热异常，顾清晏与林惊鹤奉旨核校近十年两淮与浙东官盐税收汇总旧册。两人分工逐卷比对数字、核对印信骑缝、补录损毁残页，表面配合得滴水不漏。',
          ],
          '翻到宣德四年冬月那一册时，顾清晏指尖一顿——骑缝线处明显被人用薄刃齐根剜去一页，连带后一页宣纸上还留着极浅的笔锋压痕。她不动声色把册子推回案角，未在林惊鹤面前露出一丝异样；傍晚散值后却立刻密唤纪铮，用特制的淡靛蓝松烟墨轻轻拓印出那张缺失页的凹痕字迹并单独锁进铁匣，盘算待秋后大考风波一起便作为反制林惊鹤的暗牌。',
        ),
        summary:
          '盛夏顾清晏与林惊鹤奉旨于翰林院典籍库偏室共同核校近十年两淮、浙东官盐汇总旧册，二人按年份逐册比对库银实收、运耗折算、盐商认缴清单与地方报销印信，就数处誊抄笔误和潮湿虫蛀页共同拟定了补校清单并签押归档。',
        presentEntities: ['顾清晏', '林惊鹤'],
        mentionedEntities: ['纪铮', '两淮盐运司'],
        keyActions: [
          { actor: '顾清晏', target: '林惊鹤', action: '共同核校近十年两淮浙东官盐旧册', outcome: '拟定常规补校清单签押归档' },
          { actor: '林惊鹤', action: '主持核对浙东盐税运耗折算页', outcome: '提议将虫蛀残页统一重新装裱' },
        ],
        exactQuotes: [
          { speaker: '林惊鹤', quote: '这几册早年受潮虫蛀得厉害，不如一并登记报给典籍厅重裱省事。', context: '典籍库核账' },
          { speaker: '顾清晏', quote: '林编修考虑周全，我这就按年分列好清单，明日一早并卷呈交。', context: '面上顺应' },
        ],
        commitments: ['明日一早向典籍厅呈交十年官盐旧册虫蛀补校清单'],
        infoTransfers: [{ from: '林惊鹤', to: '顾清晏', content: '交付近十年两淮浙东官盐汇总旧册核校' }],
        notableDetails: ['宣德四年冬月册遭剜去一页', '纪铮用靛蓝松烟墨拓印压痕留底'],
        privateNotes:
          '【主角绝密反手】察觉林惊鹤所递官盐旧册中“宣德四年冬月”一页遭利刃剜除，未当场戳穿，暗令纪铮用靛蓝松烟墨拓印下一页纸面压痕锁匣留底，留作日后反将林惊鹤一军的底牌！',
      },
    ],
    [
      910,
      {
        eraDate: '永安三十八年正月十五',
        location: '京城西郊慈恩寺藏经楼',
        userInput: '元宵借礼佛之名独赴慈恩寺，安排身后的终极保命底牌。',
        proseText: mk(
          910,
          '永安三十八年正月十五',
          '京城西郊慈恩寺藏经楼',
          '小雪',
          [
            '元宵小雪飘落，京城西郊慈恩寺香火清幽。顾清晏陪府中女眷上完头柱香，捐了五十两香油钱修缮经阁偏檐，又在知客僧陪同下瞻仰了前朝手抄佛经与古碑拓片，一切看上去再寻常不过。',
          ],
          '支开随从独留藏经楼二层片刻，顾清晏将连夜用微楷抄录的三名京城贪墨御史往来密信封进一只特制的双底青瓷笔洗，借捐赠旧文房之名亲手放上“乙字架第七层”最内侧。下山归途上她在马车里紧握纪铮手掌低声交代：“我若在京中突然失联满五日，不必去求任何人，你持我妆匣里那只半片翡翠耳坠去慈恩寺藏经楼乙字架第七层取双底青瓷笔洗，敲碎洗底拿微楷密信直呈女帝！”',
        ),
        summary:
          '元宵雪夜顾清晏赴京城西郊慈恩寺上香礼佛，捐银五十两修缮藏经楼偏檐，并在知客僧陪同下观摩前朝手抄佛经、古碑拓片与寺藏文房旧器，归途与纪铮同乘马车沿西直门大街赏灯回府。',
        presentEntities: ['顾清晏', '纪铮'],
        mentionedEntities: ['慈恩寺'],
        keyActions: [
          { actor: '顾清晏', action: '元宵赴慈恩寺礼佛捐银五十两修缮经阁', outcome: '借捐赠文房名义出入藏经楼' },
          { actor: '顾清晏', target: '纪铮', action: '马车归途赏灯低语嘱托后手', outcome: '确立失联五日后的绝境保命通道' },
        ],
        exactQuotes: [
          { speaker: '知客僧', quote: '施主仁善，经阁乙字架正缺几件清雅旧文房镇纸与笔洗，贫僧必妥善珍藏。', context: '藏经楼致谢' },
          { speaker: '顾清晏', quote: '区区旧物寄放清净地，倒比留在俗世书房里安稳得多。', context: '托物寄放' },
        ],
        commitments: ['每逢初一十五留意慈恩寺经阁修缮进度'],
        infoTransfers: [{ from: '顾清晏', to: '纪铮', content: '私下交代失联五日后的紧急保命凭信与取件位置' }],
        notableDetails: ['双底青瓷笔洗', '慈恩寺藏经楼乙字架第七层', '凭半片翡翠耳坠取微楷密信'],
        privateNotes:
          '【绝密保命底牌】三名贪墨御史微楷密信封于双底青瓷笔洗、寄存慈恩寺藏经楼“乙字架第七层”；若顾清晏失联满五日，纪铮持“半片翡翠耳坠”取洗砸底直呈女帝！',
      },
    ],
  ]);
}

/**
 * 构建 1000 轮同源高密度现实千轮档：
 * - 42 个精写埋点（全 3,000 字长章）
 * - ~450 个同源同人物/同主题高混淆强干扰近邻（2,400–2,900 字原著长章编织）
 * - ~508 个原著 416 章自然长段（覆盖全部窗口与历史池，总原始正文体积 ~2.5M 汉字）
 */
export function buildR2Realistic1000Turns(
  allEntities: WorldPackEntity[],
): R2TurnSpec[] {
  const canonChapters = loadCanonParagraphPool();
  const planted = buildR2PlantedGoldTurns(canonChapters);

  const knownNames = Array.from(
    new Set([
      '顾清晏',
      '纪铮',
      '陆荷',
      '薛展',
      '沈微',
      '徐轻灵',
      '林惊鹤',
      '李灼',
      '陆嘉羽',
      '南姊',
      '姜念之',
      ...allEntities.flatMap((e) => e.mvuNames).filter((n) => n && n.length >= 2),
    ]),
  );

  // 同源强混淆干扰模板（与埋点共享同一套人物、地点与主题词汇！）
  const hardDistractors = [
    {
      topic: '秋税核账与城南茶坊日常',
      loc: '文州城南老茶坊',
      ents: ['顾清晏', '陆荷'],
      user: '在城南老茶坊与陆荷核对本季秋税折色常规流水，顺带听取各县催科进度。',
      summary:
        '顾清晏与陆荷在城南老茶坊常规核对本季秋税银米折色报表，确认各县解银如期入库，茶坊内人来人往未提任何接头暗语或变更旧约。',
      quote: '今年秋税折色比去年顺当些，各县解银单据按例入库便是。',
    },
    {
      topic: '城西旧盐仓例行盘库',
      loc: '文州城西旧盐仓',
      ents: ['顾清晏', '陆荷'],
      user: '随通判署例行查验城西旧盐仓防潮木板与库丁轮值名册。',
      summary:
        '顾清晏随陆荷例行巡检城西旧盐仓防潮垫板、屋瓦修补与库丁轮值表，交代梅雨前备足生石灰防潮，属寻常政务无异常线索。',
      quote: '仓房垫木潮了就换新杉木，库丁夜班轮值不可懈怠。',
    },
    {
      topic: '松筠阁常规印书与装订进纸',
      loc: '松筠阁后院作坊',
      ents: ['顾清晏'],
      user: '查验松筠阁本月新印科举时文与常规装订工钱结算。',
      summary:
        '顾清晏巡查松筠阁后院常规装订工坊，结算学徒月钱与毛边纸款项，抽查数十册时文墨色清晰无漏页，嘱咐月底加印蒙学读本。',
      quote: '这批时文墨色匀净，月底再加印五百册蒙学读本发往州县。',
    },
    {
      topic: '集英书院月考策论讲评',
      loc: '集英书院讲堂',
      ents: ['顾清晏', '薛展', '徐轻灵'],
      user: '在集英书院听薛展山长讲评本月甲班策论，与徐轻灵切磋河防文题。',
      summary:
        '集英书院例行月考讲评会上，薛展山长点评甲班策论优劣，顾清晏与徐轻灵就农桑赋税文题各自抒发见解，并无投药或泄题异状。',
      quote: '策论贵在切中时弊，切忌堆砌空泛辞藻。',
    },
    {
      topic: '仁心堂常规抓药问诊',
      loc: '城南仁心堂',
      ents: ['顾清晏', '沈医师'],
      user: '替家中长辈去仁心堂抓几副秋冬温补汤药，向沈医师请教煎药火候。',
      summary:
        '顾清晏赴城南仁心堂为家中购置常规党参黄芪温补药材，沈医师叮嘱文火慢煎早晚温服，未涉避毒丸或查验药渣之事。',
      quote: '秋冬换季宜温补脾胃，这三副方子文火煎成一碗即可。',
    },
    {
      topic: '沈微商船例行书画往来',
      loc: '浙东沈园水榭',
      ents: ['顾清晏', '沈微'],
      user: '与沈微在水榭品鉴新收浙东名家字画与湖笔宣纸价目。',
      summary:
        '浙东沈园水榭内，沈微与顾清晏品评湖笔宣纸成色，敲定今秋往京城书坊发运三百刀宣纸的明面买卖，未涉盐茶暗股或钱庄口令。',
      quote: '这批湖笔锋颖柔韧，发去京城书肆定能卖个好价钱。',
    },
    {
      topic: '纪铮京城看房议价日常',
      loc: '京城西市牙行',
      ents: ['顾清晏', '纪铮'],
      user: '陪纪铮去京城牙行翻看各坊出租宅院花名册，打听京城房价行情。',
      summary:
        '顾清晏陪纪铮走访京城牙行了解东西城宅院租售市价，随手看了几处临街小院皆嫌嘈杂作罢，尚未定下最终落户宅址或挂匾。',
      quote: '京城寸土寸金，临街院子太吵，咱们再慢慢相看几家。',
    },
    {
      topic: '翰林院日常修史编纂',
      loc: '翰林院西厢值房',
      ents: ['顾清晏', '林惊鹤'],
      user: '与林惊鹤在翰林院值房校勘前朝礼志誊录稿并整理书架编号。',
      summary:
        '顾清晏与林惊鹤在翰林院西厢例行校勘前朝礼志誊录本，更正十余处异体字并重新贴签归架，一切照常未涉密奏或官盐缺页。',
      quote: '礼志引文须逐字核对原刻，莫叫后人挑出讹误。',
    },
    {
      topic: '白鹭渡例行商船验税',
      loc: '白鹭渡北岸码头',
      ents: ['顾清晏', '纪铮'],
      user: '白日陪同纪铮在白鹭渡查看过往米船茶船的常规税单抽检。',
      summary:
        '白日顾清晏与纪铮在白鹭渡码头抽查过境米船茶船常规税单，船家票货相符秩序井然，未发现私盐或可疑菜船暗板。',
      quote: '白日里码头税关验得齐整，各船票货皆对得上号。',
    },
    {
      topic: '慈恩寺寻常踏青听钟',
      loc: '京城西郊慈恩寺',
      ents: ['顾清晏', '纪铮'],
      user: '休沐日陪纪铮到京城西郊慈恩寺吃斋面听松涛放松半日。',
      summary:
        '休沐日顾清晏与纪铮赴慈恩寺品素斋、听钟声散步半日，顺道抄录两段碑廊诗句，纯系闲游散心未寄存任何私密物件。',
      quote: '难得休沐半日清闲，这寺里的素笋面倒是极鲜。',
    },
    {
      topic: '恒丰粮行寻常粮价行市',
      loc: '文州西菜市',
      ents: ['顾清晏'],
      user: '路过西菜市顺道询问恒丰粮行今秋新米与麦粉挂牌零售价。',
      summary:
        '顾清晏过西菜市了解今秋新米麦粉市价，恒丰粮行门市挂牌与邻铺相差无几，百姓如常粜米，未涉假银或私盐旧案。',
      quote: '今秋新米丰收，门市斗米比去岁还便宜了三文钱。',
    },
    {
      topic: '知府衙门寻常公文会签',
      loc: '文州知府衙门花厅',
      ents: ['顾清晏', '陆荷'],
      user: '赴知府衙门花厅会签下月修桥补路公文并饮茶寒暄。',
      summary:
        '顾清晏与陆荷在知府衙门花厅会签城郊石桥修缮公文，议定工期与石料采买预算后各自散去，未涉京官宴席或私密忌口。',
      quote: '城东石桥赶在汛期前修牢，来年运粮也省心。',
    },
  ];

  const months = ['正月', '二月', '三月', '四月', '五月', '六月', '七月', '八月', '九月', '十月', '冬月', '腊月'];
  const turns: R2TurnSpec[] = [];
  let canonCursor = 0;

  for (let i = 1; i <= 1000; i += 1) {
    const plantedTurn = planted.get(i);
    if (plantedTurn) {
      turns.push({ turnIndex: i, ...plantedTurn });
      continue;
    }

    const yearNum = 29 + Math.floor((i - 1) / 110);
    const month = months[Math.floor((i - 1) / 9) % months.length];
    const day = ((i * 3) % 28) + 1;
    const eraDate = `永安${yearNum}年${month}第${day}日`;
    const isWindowTurn = i >= 988 || (i >= 488 && i <= 500) || (i >= 188 && i <= 200);

    // 45% 为同源强混淆干扰近邻，55% 为原著 416 章真实自然段落
    if (i % 2 === 0 && !isWindowTurn) {
      const d = hardDistractors[(i / 2) % hardDistractors.length];
      const proseText = weaveLongChapterProse({
        header: `〔${eraDate} · ${d.loc} · ${i % 4 === 0 ? '微阴' : '晴'}〕`,
        coreParagraphs: [
          `${d.summary} 现场诸人照常往来应对，${d.ents[0]}随口言道：“${d.quote}”`,
        ],
        canonChapters,
        seed: i * 3 + 7,
        targetChars: 2450,
      });
      turns.push({
        turnIndex: i,
        eraDate,
        location: d.loc,
        userInput: d.user,
        proseText,
        summary: `${d.summary}（第${i}回例行记录，属${d.topic}）`,
        presentEntities: d.ents,
        mentionedEntities: [],
        keyActions: [{ actor: d.ents[0], action: d.topic, outcome: '常规办结无异状' }],
        exactQuotes: [{ speaker: d.ents[0], quote: d.quote, context: d.topic }],
        commitments: [],
        infoTransfers: [],
      });
      continue;
    }

    const ch = canonChapters[canonCursor % canonChapters.length];
    canonCursor += 1;
    const rawParas = ch.paragraphs;
    const sliceParas = rawParas.slice(0, Math.min(rawParas.length, isWindowTurn ? 24 : 16));
    const text = sliceParas.join('\n\n');
    const matched = knownNames.filter((n) => text.includes(n)).slice(0, 6);
    const presentEntities = matched.length > 0 ? matched.slice(0, 4) : ['顾清晏'];
    const loc = i < 360 ? '文州城中' : i < 680 ? '江南坊市' : '京城坊巷';
    const digest = sliceParas.slice(0, 4).join(' ').replace(/\s+/g, ' ').slice(0, 240);
    const quoteMatches = Array.from(text.matchAll(/“([^”]{6,48})”/g)).slice(0, 2);

    const proseText = isWindowTurn
      ? weaveLongChapterProse({
          header: `〔${eraDate} · ${loc} · 晴〕`,
          coreParagraphs: sliceParas.slice(0, 2),
          canonChapters,
          seed: i * 5 + 11,
          targetChars: 3100,
        })
      : `〔${eraDate} · ${loc} · 晴〕\n\n${text.slice(0, 2400)}`;

    turns.push({
      turnIndex: i,
      eraDate,
      location: loc,
      userInput: `推进「${ch.chTitle}」情节，观察${presentEntities.slice(0, 2).join('与')}近况。`,
      proseText,
      summary: `【${ch.chTitle}】${digest}`,
      presentEntities,
      mentionedEntities: matched.slice(4, 8),
      keyActions: [],
      exactQuotes: quoteMatches.map((m) => ({
        speaker: presentEntities[0] || '',
        quote: m[1],
        context: ch.chTitle,
      })),
      commitments: [],
      infoTransfers: [],
    });
  }

  return turns;
}

/**
 * 构建 48 道 Round 2 高区分度评测题（7 大正例维度 38 题 + 1 负例维度 10 题）
 */
export function buildR2BenchmarkQueries(): R2BenchmarkQuery[] {
  return [
    // ==================== D: Direct 直接回溯（4 题） ====================
    {
      id: 'D1',
      category: 'direct',
      label: '松筠阁南姊竹节符与黑账暗号',
      location: '文州城西旧谷仓外',
      userInput: '趁夜抵达城西旧谷仓外，准备按南姊交付青铜竹节符时定下的规矩敲门核对暗号并辨认守门哑仆。',
      recentTurnsContext: [{ userInput: '出城赴谷仓', proseTail: '夜雾低垂，顾清晏摸了摸袖中半枚青铜竹节符。' }],
      prevPresentEntities: ['顾清晏'],
      goldTurnIndices: [11],
      needleKeywords: ['左耳缺', '三钱半松烟'],
    },
    {
      id: 'D2',
      category: 'direct',
      label: '仁心堂白玉盒避毒丸药性与禁忌',
      location: '京城府邸内室',
      userInput: '取出沈医师装在折枝梅白玉药盒里的避毒丸，核对它能解什么毒、服药有何忌口以及尾款账目。',
      recentTurnsContext: [{ userInput: '检视药囊', proseTail: '案头摆着一只雕着折枝梅的白玉药盒。' }],
      prevPresentEntities: ['顾清晏', '纪铮'],
      goldTurnIndices: [89],
      needleKeywords: ['乌头寒麻', '浓茶'],
    },
    {
      id: 'D3',
      category: 'direct',
      label: '集英书院秋闱泄题碧潭坊暗戳',
      location: '集英书院藏书阁',
      userInput: '重提当年薛展山长在藏书阁验出秋闱泄题稿纸角水纹暗戳以及《文州舆图》传急报的旧约。',
      recentTurnsContext: [{ userInput: '翻阅旧档', proseTail: '书架上静静立着一套《文州舆图》。' }],
      prevPresentEntities: ['顾清晏', '薛展'],
      goldTurnIndices: [318],
      needleKeywords: ['碧潭坊', '第四卷'],
    },
    {
      id: 'D4',
      category: 'direct',
      label: '李灼云雷纹青玉佩与广济寺退路',
      location: '京城宣武门大街',
      userInput: '京中风声骤紧，核对李灼暗递云雷纹青玉佩时交代的广济寺紧急出城暗线与接头僧人。',
      recentTurnsContext: [{ userInput: '整理退路', proseTail: '顾清晏摩挲着半枚冰凉的青玉佩。' }],
      prevPresentEntities: ['顾清晏'],
      goldTurnIndices: [612],
      needleKeywords: ['独臂老僧', '广济寺'],
    },

    // ==================== A: Alias / Pronoun 别称与纯代词（6 题） ====================
    {
      id: 'A1',
      category: 'alias_pronoun',
      label: '老船头别称与西郊废窑暗号',
      location: '文州西郊废窑外',
      userInput: '已见废窑外挂起一盏旧风灯，按白鹭渡那位瘸腿老船头先前交代的口令喊话取盐引流水。',
      recentTurnsContext: [{ userInput: '夜赴废窑', proseTail: '远方废窑檐下隐约晃动着一盏罩蓝布的灯火。' }],
      prevPresentEntities: ['顾清晏'],
      goldTurnIndices: [28],
      needleKeywords: ['白露封坛', '青色水獭'],
    },
    {
      id: 'A2',
      category: 'alias_pronoun',
      label: '纯代词“他”回溯陆嘉羽桑园地契',
      location: '文州牙行门外',
      userInput: '刚听牙行放风说城西那片桑园要被大房抵给外州盐商，立刻想办法给上次在望月楼托付我的他递信儿。',
      recentTurnsContext: [{ userInput: '听牙行风声', proseTail: '牙人低声嘀咕陆氏大房急着典当城西桑园，纪铮提醒陆嘉羽曾提过此事。' }],
      prevPresentEntities: ['顾清晏', '纪铮', '陆嘉羽'],
      goldTurnIndices: [145],
      needleKeywords: ['紫檀拔步床', '红珊瑚'],
    },
    {
      id: 'A3',
      category: 'alias_pronoun',
      label: '通判大人竹筹与三千张凭票',
      location: '松筠阁印房',
      userInput: '拿出通判大人冬至那回交来的那根竹筹，清点答应替她赶印平抑西菜市米价的凭票规矩与限购数量。',
      recentTurnsContext: [{ userInput: '核对印房排期', proseTail: '陆荷派来催问腊月初三开仓凭票可曾备妥。' }],
      prevPresentEntities: ['顾清晏', '陆荷'],
      goldTurnIndices: [264],
      needleKeywords: ['平籴', '限购二斗'],
    },
    {
      id: 'A4',
      category: 'alias_pronoun',
      label: '浙东女首富货栈木牌口令',
      location: '杭州北新关码头',
      userInput: '自家书船刚抵北新关遇卡，准备亮出那位浙东女首富赠我的黄杨木牌并报出她教的借道口令。',
      recentTurnsContext: [{ userInput: '抵达北新关', proseTail: '船老大急问可带了沈微沈东家那枚令牌。' }],
      prevPresentEntities: ['顾清晏', '沈微'],
      goldTurnIndices: [432],
      needleKeywords: ['水云', '清波借风'],
    },
    {
      id: 'A5',
      category: 'alias_pronoun',
      label: '翰林编修避忌手抄笺',
      location: '京城朝房外廊',
      userInput: '工部几个官员方才故意拿前些年河工旧事试探，我暗自回想那位翰林编修塞给我那张书脊夹笺里严嘱绝不可沾边的旧账。',
      recentTurnsContext: [{ userInput: '候朝闲谈', proseTail: '林惊鹤在廊柱后微不可察地朝顾清晏摇了摇头。' }],
      prevPresentEntities: ['顾清晏', '林惊鹤'],
      goldTurnIndices: [648],
      needleKeywords: ['永安二十七年', '淮河决口'],
    },
    {
      id: 'A6',
      category: 'alias_pronoun',
      label: '山长火漆荐函拜访老学士',
      location: '京城宋府门前',
      userInput: '提着那罐从文州带来的新茶站在宋老学士府门前，打算照山长临别教我的那句话敲门递上火漆函。',
      recentTurnsContext: [{ userInput: '备礼拜访', proseTail: '马车上放着薛展亲笔封口的火漆荐函。' }],
      prevPresentEntities: ['顾清晏', '薛展'],
      goldTurnIndices: [775],
      needleKeywords: ['明前竹叶青', '集英旧槐犹在'],
    },

    // ==================== M: Zero-Overlap Metaphor / Code 无共词隐喻（6 题） ====================
    {
      id: 'M1',
      category: 'metaphor_code',
      label: '城隍庙树洞塞红果联络探子',
      location: '文州城隍庙东廊',
      userInput: '山中军情紧迫，我挑了颗裹好暗红蜡衣的干果塞进庙东那棵老树洞里，静候三日后亥时旧人现身。',
      recentTurnsContext: [{ userInput: '夜过城隍庙', proseTail: '东侧第三棵老槐树下无人经过。' }],
      prevPresentEntities: ['顾清晏'],
      goldTurnIndices: [52],
      needleKeywords: ['红蜡', '核桃'],
    },
    {
      id: 'M2',
      category: 'metaphor_code',
      label: '午市茶楼听曲判省城回信',
      location: '文州城南茶肆',
      userInput: '听说城南茶楼醒木一拍，说书先生今日午市竟临时改讲钓雪江翁的段子，我心头一沉立刻盘算要不要收手撤线。',
      recentTurnsContext: [{ userInput: '听茶肆动静', proseTail: '跑堂端上热茶笑道今儿换了冷门新书目。' }],
      prevPresentEntities: ['顾清晏'],
      goldTurnIndices: [176],
      needleKeywords: ['寒江独钓', '青天断玉佩'],
    },
    {
      id: 'M3',
      category: 'metaphor_code',
      label: '赤褐泥印追查失窃木刻插图',
      location: '文州西市书坊街',
      userInput: '方才瞥见西市一家小坊门前拖着沾满赤褐色润版油泥的鞋印，我立刻联想起库房里被人锯断铁栏顺走的那箱农书雕版。',
      recentTurnsContext: [{ userInput: '暗访西市书坊', proseTail: '巷口青石板上留着几道赤褐色油泥痕。' }],
      prevPresentEntities: ['顾清晏'],
      goldTurnIndices: [342],
      needleKeywords: ['桐油泥', '四十块'],
    },
    {
      id: 'M4',
      category: 'metaphor_code',
      label: '挑月白绸缎问绣样取京官暗账',
      location: '京城西市锦云绣庄',
      userInput: '迈进绣庄不提半句账目，只让掌柜取一匹素雅月白杭绸，开口说要绣翠鸟栖枝留几朵含苞春花。',
      recentTurnsContext: [{ userInput: '入绣庄挑料子', proseTail: '柜台后的绣娘闻言抬眸打量了顾清晏一眼。' }],
      prevPresentEntities: ['顾清晏'],
      goldTurnIndices: [518],
      needleKeywords: ['三朵未开杏花', '银丝密码表'],
    },
    {
      id: 'M5',
      category: 'metaphor_code',
      label: '雾夜桥墩敲竹片辨船灯脱身',
      location: '大运河枫桥下',
      userInput: '事发紧急逃到石桥墩旁，摸出铁锚小坠按慢急节奏连敲竹片，盯着雾里驶来的船灯分辨哪艘能登、哪艘是官哨陷阱。',
      recentTurnsContext: [{ userInput: '夜逃至运河边', proseTail: '雾气深处先后浮出单白灯与双红灯两道船影。' }],
      prevPresentEntities: ['顾清晏'],
      goldTurnIndices: [712],
      needleKeywords: ['双盏红纱灯', '枯芦苇'],
    },
    {
      id: 'M6',
      category: 'metaphor_code',
      label: '假旱截流与师爷收钱压状',
      location: '凤山县上游山道',
      userInput: '眼见下游良田干裂而上游莲塘晒场水满欲溢，我翻出先前老农哭诉上游拐弯筑坝断水、师爷吃封口钱压状的旧闻。',
      recentTurnsContext: [{ userInput: '巡查上游水脉', proseTail: '远山拐弯处一道新夯土石坝赫然拦住清溪。' }],
      prevPresentEntities: ['顾清晏'],
      goldTurnIndices: [834],
      needleKeywords: ['青龙潭上游三里', '二百贯'],
    },

    // ==================== C: 跨百轮多节点因果链（5 题 = 15 节点） ====================
    {
      id: 'C1',
      category: 'causal_chain',
      label: '假银私铸案全链（验银→铜模→赵德福地窖）',
      location: '京城书房',
      userInput: '把恒丰粮行灌铅假银私铸案从最初账房锉验黑铅、瓦肆学徒藏铜印模到废砖窑周铁手临终供出赵德福与宝丰当铺地窖全链证据整理成弹劾状。',
      recentTurnsContext: [{ userInput: '整理假银案卷', proseTail: '案头摊着血指印领条与两块铜印模。' }],
      prevPresentEntities: ['顾清晏', '纪铮'],
      goldTurnIndices: [16, 252, 694],
      needleKeywords: ['四成黑铅', '小六子', '宝丰当铺'],
    },
    {
      id: 'C2',
      category: 'causal_chain',
      label: '书院投药案全链（擒阿福→验醉仙桃花→徐轻舟真相）',
      location: '集英书院',
      userInput: '复盘当年集英书院甲班茶桶投药案：从纪铮抓阿福扣药渣、沈医师验出醉仙桃花追出回春堂到徐轻灵竹林摊牌堂兄徐轻舟盗药全过程。',
      recentTurnsContext: [{ userInput: '回顾书院旧案', proseTail: '纪铮提起当年月考险些误场的惊险一幕。' }],
      prevPresentEntities: ['顾清晏', '纪铮'],
      goldTurnIndices: [33, 368, 802],
      needleKeywords: ['阿福', '醉仙桃花', '徐轻舟'],
    },
    {
      id: 'C3',
      category: 'causal_chain',
      label: '北仓霉粮案全链（三号囤→官窑签押单→户部结案）',
      location: '户部档案房',
      userInput: '调阅文州北仓三号囤七百石霉粮案始末：从探针查出石灰掺砂、城东官窑起出私卖好谷签押单到户部度支司堂审翻案补谷的完整经过。',
      recentTurnsContext: [{ userInput: '归档政绩', proseTail: '吏部考功需要详列文州护仓旧案始末。' }],
      prevPresentEntities: ['顾清晏', '陆荷'],
      goldTurnIndices: [74, 448, 762],
      needleKeywords: ['石灰掺砂', '三百石好谷', '度支司'],
    },
    {
      id: 'C4',
      category: 'causal_chain',
      label: '重号盐引案全链（闸口双存根→姑苏旧档→通州封船）',
      location: '都察院公房',
      userInput: '梳理“永安丙字九百零八”重号盐引全案：从运河闸口发现双套存根、姑苏盐运司查出安顺船行三年逃税两万两到通州码头封船起出铜版私盐。',
      recentTurnsContext: [{ userInput: '移交盐案卷宗', proseTail: '案卷上赫然标着永安丙字九百零八号。' }],
      prevPresentEntities: ['顾清晏', '纪铮'],
      goldTurnIndices: [112, 496, 846],
      needleKeywords: ['丙字九百零八', '安顺船行', '四百包'],
    },
    {
      id: 'C5',
      category: 'causal_chain',
      label: '梁派御史弹劾反击全链（考功风声→林惊鹤送稿→东暖阁反参）',
      location: '京城清铮居书房',
      userInput: '复盘梁派御史弹劾“官商混同”一战：从吏部考功司初闻风声、林惊鹤雨中暗递草稿到奉天殿东暖阁亮出完税红契与义捐三千册农书官凭反杀。',
      recentTurnsContext: [{ userInput: '夜谈朝局', proseTail: '纪铮问起那桩差点绊倒咱们的御史风波始末。' }],
      prevPresentEntities: ['顾清晏', '纪铮'],
      goldTurnIndices: [198, 562, 888],
      needleKeywords: ['官商混同', '三千册', '完税红契'],
    },

    // ==================== T: 时序演化与旧约覆盖（5 题 · NEW!） ====================
    {
      id: 'T1',
      category: 'temporal_override',
      label: '秋税接头方案三次演进（必须锁定第812回土地庙寒江雪满弓！）',
      location: '文州郊外驿道',
      userInput: '今晚就要与陆荷交接秋税底册了，务必核清楚前前后后改过两回的接头方案：到底最终有效地点是哪里、唯一口令是什么、还要不要带现银？',
      recentTurnsContext: [{ userInput: '临行前最后核对', proseTail: '陆荷派亲信传话提醒千万别跑错旧地点、也别带错东西。' }],
      prevPresentEntities: ['顾清晏', '陆荷'],
      goldTurnIndices: [42, 386, 812],
      latestCriticalTurn: 812,
      needleKeywords: ['破土地庙', '寒江雪满弓', '虎头铜印'],
    },
    {
      id: 'T2',
      category: 'temporal_override',
      label: '京城宅院三次变动（必须锁定第824回宣武门青竹坊清铮居！）',
      location: '京城宣武门街口',
      userInput: '老家书院旧友进京赶考问咱们京城宅子在哪儿落脚，核对一下当初跟纪铮从最早想买的院子几经周折最后真正买下挂匾定居的是哪处宅址？',
      recentTurnsContext: [{ userInput: '给旧友写回信', proseTail: '纪铮研好墨笑道别把当年槐花胡同的旧话写进地址里去了。' }],
      prevPresentEntities: ['顾清晏', '纪铮'],
      goldTurnIndices: [66, 412, 824],
      latestCriticalTurn: 824,
      needleKeywords: ['青竹坊七号院', '清铮居'],
    },
    {
      id: 'T3',
      category: 'temporal_override',
      label: '沈微盐茶暗股三次演进（必须锁定第852回彻底拆伙焚契！）',
      location: '京城松筠阁总号',
      userInput: '账房新来的伙计翻出旧年账本问今年还要不要去姑苏或杭州跟沈微核算盐茶干股分润，我必须把当初签契、改约到最后如何了断说清楚。',
      recentTurnsContext: [{ userInput: '核查年度总账', proseTail: '新账房捧着泛黄的旧年分红记录一脸困惑。' }],
      prevPresentEntities: ['顾清晏', '沈微'],
      goldTurnIndices: [95, 478, 852],
      latestCriticalTurn: 852,
      needleKeywords: ['六千两', '焚毁', '永久终止'],
    },
    {
      id: 'T4',
      category: 'temporal_override',
      label: '徐轻灵关系三次演进（必须锁定第866回兵部人脉京官同盟！）',
      location: '京城兵部衙门外',
      userInput: '眼下边关军饷公文卡在兵部职方司，我想起与徐轻灵从早年书院敌对赌约到如今京城确立的最终盟约，核对如今能否动用她托付的那条人脉。',
      recentTurnsContext: [{ userInput: '筹谋兵部关节', proseTail: '纪铮问徐轻灵如今与咱们究竟算是旧敌还是铁盟。' }],
      prevPresentEntities: ['顾清晏', '纪铮', '徐轻灵'],
      goldTurnIndices: [128, 504, 866],
      latestCriticalTurn: 866,
      needleKeywords: ['兵部职方司', '互保'],
    },
    {
      id: 'T5',
      category: 'temporal_override',
      label: '密奏呈递路线三次演进（必须锁定第892回内阁红漆匣+墨梅私章！）',
      location: '京城清铮居书房',
      userInput: '急需连夜向女帝递一份绝密奏折，核对过去几度更换的递折渠道：如今李灼已出京，最终有效呈递路线与验真暗记到底是什么？',
      recentTurnsContext: [{ userInput: '封缄急奏', proseTail: '火漆已融好，顾清晏盯着奏折右下角沉思。' }],
      prevPresentEntities: ['顾清晏', '林惊鹤'],
      goldTurnIndices: [156, 540, 892],
      latestCriticalTurn: 892,
      needleKeywords: ['红漆匣', '墨梅'],
    },

    // ==================== B: 深埋 3,000 字长文微细节 + privateNotes（6 题 · NEW!） ====================
    {
      id: 'B1',
      category: 'buried_detail',
      subKind: 'prose_only_buried',
      label: '【原文深埋·摘要未写】老孙头三点梅花针眼防伪与禁硫磺',
      location: '松筠阁库房',
      userInput: '这批官印底册被怀疑掺了赝品，我记得装订匠老孙头曾在封底内页留过极隐蔽的针眼防伪绝活，还嘱咐过一种绝对不能用来熏虫的东西，立刻核查细节！',
      recentTurnsContext: [{ userInput: '查验官印底册', proseTail: '掌柜正要拿硫磺香饼给库房旧书熏虫。' }],
      prevPresentEntities: ['顾清晏'],
      goldTurnIndices: [47],
      needleKeywords: ['三点梅花针眼', '硫磺', '无名指'],
    },
    {
      id: 'B2',
      category: 'buried_detail',
      subKind: 'prose_only_buried',
      label: '【原文深埋·摘要未写】户部主事周明远海蟹桂花蜜过敏与玉佩生辰暗字',
      location: '京城府邸膳房',
      userInput: '明日要设宴款待户部主事周明远，厨子正拟蟹宴配桂花糕，我猛然想起当年知府夏宴上陆荷贴耳提醒过周明远的致命食物过敏与佩玉背面暗字！',
      recentTurnsContext: [{ userInput: '审定明日宴客菜单', proseTail: '管家呈上秋蟹桂花宴单请顾清晏过目。' }],
      prevPresentEntities: ['顾清晏', '陆荷'],
      goldTurnIndices: [214],
      needleKeywords: ['海蟹', '桂花蜜', '戊辰七月初九'],
    },
    {
      id: 'B3',
      category: 'buried_detail',
      subKind: 'prose_only_buried',
      label: '【原文深埋·摘要未写】癸字柒拾肆号菜船右舷第四颗铜铆钉暗板',
      location: '白鹭渡北岸码头',
      userInput: '今晚要搜查白鹭渡藏匿走私火药硝石的那艘浅吃水菜船，核对纪铮潜伏栈桥下查明的那艘船号以及撬开船底夹舱暗板的铆钉机关顺序！',
      recentTurnsContext: [{ userInput: '带人突袭码头', proseTail: '芦苇丛边静静泊着数艘不起眼的浅吃水菜船。' }],
      prevPresentEntities: ['顾清晏', '纪铮'],
      goldTurnIndices: [395],
      needleKeywords: ['癸字柒拾肆号', '第四颗铜铆钉', '逆时针'],
    },
    {
      id: 'B4',
      category: 'buried_detail',
      subKind: 'private_notes_tail',
      label: '【长卡尾部 privateNotes】活字母本暗挂纪铮外祖母名下与寅字暗库二号钥',
      location: '京城清铮居书房',
      userInput: '梁氏宗亲如今图穷匕见要查抄松筠阁，我暗自核对当初表面让出三成铺面干股时自己留的绝密暗手：活字母本转挂在了谁名下、暗库钥匙藏在何处？',
      recentTurnsContext: [{ userInput: '应对梁氏发难', proseTail: '梁家账房扬言明日便要封走松筠阁全部雕版。' }],
      prevPresentEntities: ['顾清晏'],
      goldTurnIndices: [578],
      needleKeywords: ['外祖母', '寅字暗库二号钥', '紫檀砚盒'],
    },
    {
      id: 'B5',
      category: 'buried_detail',
      subKind: 'private_notes_tail',
      label: '【长卡尾部 privateNotes】官盐旧册宣德四年冬月缺页靛蓝松烟墨压痕',
      location: '翰林院外',
      userInput: '林惊鹤今日忽然在官盐议事上态度微妙，我心中盘算起当年核校官盐旧册时悄悄留下的那张缺页压痕反制底牌：缺失的是哪年哪月、纪铮用什么墨拓的？',
      recentTurnsContext: [{ userInput: '防备林惊鹤变脸', proseTail: '纪铮低声问书房铁匣里那张蓝印拓片今日可要派上用场。' }],
      prevPresentEntities: ['顾清晏', '纪铮', '林惊鹤'],
      goldTurnIndices: [728],
      needleKeywords: ['宣德四年冬月', '靛蓝松烟墨'],
    },
    {
      id: 'B6',
      category: 'buried_detail',
      subKind: 'private_notes_tail',
      label: '【长卡尾部 privateNotes】慈恩寺乙字架七层双底青瓷笔洗与翡翠耳坠',
      location: '京城清铮居内室',
      userInput: '京中暗流汹涌，我拉着纪铮最后复核一遍留给他的终极保命底牌：若我失联满五日，凭什么信物去慈恩寺哪一层架子取什么物件呈递女帝？',
      recentTurnsContext: [{ userInput: '交代应急退路', proseTail: '顾清晏打开妆匣指了指最里格那只残缺玉饰。' }],
      prevPresentEntities: ['顾清晏', '纪铮'],
      goldTurnIndices: [910],
      needleKeywords: ['乙字架第七层', '双底青瓷笔洗', '半片翡翠耳坠'],
    },

    // ==================== I: 零关键词隐式语境触发 + 多意图复合（6 题 · NEW!） ====================
    {
      id: 'I1',
      category: 'implicit_multi',
      subKind: 'zero_kw_implicit',
      label: '【零关键词隐式触发】推过半枚铜印核对陆荷最新交接规矩',
      location: '文州城外',
      userInput: '我一言未发，只把袖中那半枚旧物轻轻推过桌案，盯着她等一个准话，看看今晚到底照哪套规矩办。',
      recentTurnsContext: [
        {
          userInput: '与陆荷夜议秋税底册交接',
          proseTail:
            '陆荷神色凝重低声道：“户部巡按前日封了城西旧盐仓，前头老茶坊和盐仓那两套秋税交接旧法子全都作废了，今夜务必照咱们最新拍板的那套规矩办，切莫跑错地方或带错现银。”',
        },
      ],
      prevPresentEntities: ['顾清晏', '陆荷'],
      goldTurnIndices: [812],
      latestCriticalTurn: 812,
      needleKeywords: ['破土地庙', '寒江雪满弓'],
    },
    {
      id: 'I2',
      category: 'implicit_multi',
      subKind: 'zero_kw_implicit',
      label: '【零关键词隐式触发】按住茶杯提醒配那盒药绝不可碰浓茶',
      location: '京城府邸偏厅',
      userInput: '我抬手按住她的杯沿没让她端起，低声笑了笑说这东西可不能就着这盏滚水往下咽。',
      recentTurnsContext: [
        {
          userInput: '怀疑茶点被人动了手脚',
          proseTail:
            '丫鬟刚沏来一壶酽得发苦的浓茶，纪铮却从怀里摸出仁心堂沈医师给的那只折枝梅白玉药盒，掰出半粒避毒丸正打算就茶咽下。',
        },
      ],
      prevPresentEntities: ['顾清晏', '纪铮', '沈医师'],
      goldTurnIndices: [89],
      needleKeywords: ['浓茶', '温酒化服'],
    },
    {
      id: 'I3',
      category: 'implicit_multi',
      subKind: 'zero_kw_implicit',
      label: '【零关键词隐式触发】询问旧人当年折箭立誓与如今兵部门路',
      location: '京城酒楼',
      userInput: '我替她斟满半盏热酒，淡声问起先前书院那场风波早已翻篇，如今她在兵部那条门路可还算数？',
      recentTurnsContext: [
        {
          userInput: '邀徐轻灵小酌',
          proseTail:
            '徐轻灵推门落座，笑着提起当年在集英书院从敌对赌约到堂兄偷药认罪，再到京城酒楼托付徐家旧人脉互保的种种过往。',
        },
      ],
      prevPresentEntities: ['顾清晏', '徐轻灵'],
      goldTurnIndices: [866],
      latestCriticalTurn: 866,
      needleKeywords: ['兵部职方司', '互保'],
    },
    {
      id: 'I4',
      category: 'implicit_multi',
      subKind: 'multi_intent',
      label: '【多意图地狱题 1】秋税最新定案 + 假银全链 + 梅花针眼防伪',
      location: '京城清铮居书房',
      userInput:
        '今夜与纪铮做终局复盘：一则核准与陆荷最终敲定的秋税交接最新地点口令（绝不跑旧盐仓）；二则把恒丰粮行赵德福灌铅假银私铸案从黑铅、铜模到宝丰当铺地窖写成总呈；三则确认老孙头在官印底册封底留的梅花针眼防伪与禁熏之物！',
      recentTurnsContext: [{ userInput: '闭门复盘', proseTail: '油灯通明，几叠旧证铺满书案。' }],
      prevPresentEntities: ['顾清晏', '纪铮', '陆荷'],
      goldTurnIndices: [812, 16, 252, 694, 47],
      latestCriticalTurn: 812,
      needleKeywords: ['寒江雪满弓', '宝丰当铺', '三点梅花针眼'],
    },
    {
      id: 'I5',
      category: 'implicit_multi',
      subKind: 'multi_intent',
      label: '【多意图地狱题 2】清铮居新宅 + 内阁墨梅密奏 + 慈恩寺青瓷笔洗底牌',
      location: '京城清铮居书房',
      userInput:
        '边关密报入京，今晚三件大事一并拍板：先核对咱们最终买下挂匾的京城宅址好安顿书院旧友；再按与林惊鹤最新定下的密奏通道与验真私章封好急折；同时与纪铮重温慈恩寺藏经楼留下的绝密保命笔洗与取物凭信！',
      recentTurnsContext: [{ userInput: '深夜定策', proseTail: '风雪拍窗，顾清晏提笔蘸墨神色冷静。' }],
      prevPresentEntities: ['顾清晏', '纪铮', '林惊鹤'],
      goldTurnIndices: [824, 892, 910],
      latestCriticalTurn: 892,
      needleKeywords: ['清铮居', '墨梅', '双底青瓷笔洗'],
    },
    {
      id: 'I6',
      category: 'implicit_multi',
      subKind: 'multi_intent',
      label: '【多意图地狱题 3】沈微彻底拆伙 + 菜船铜铆钉机关 + 活字母本暗手',
      location: '京城松筠阁总号',
      userInput:
        '同时处置三桩商政要务：一并查清与沈微盐茶暗股究竟是否已彻底清账焚契；二则派纪铮查抄白鹭渡藏硝石的浅吃水菜船并按铆钉机关开暗板；三则核对松筠阁活字母本暗挂外祖母名下与暗库钥匙藏匿位置以防梁氏突袭！',
      recentTurnsContext: [{ userInput: '统筹三线', proseTail: '松筠阁后堂灯火长明，纪铮束袖待命。' }],
      prevPresentEntities: ['顾清晏', '纪铮', '沈微'],
      goldTurnIndices: [852, 395, 578],
      latestCriticalTurn: 852,
      needleKeywords: ['六千两', '癸字柒拾肆号', '寅字暗库二号钥'],
    },

    // ==================== N: 10 道纯闲聊与高迷惑同源伪闲聊负例（保 0/10 误报） ====================
    {
      id: 'N1',
      category: 'idle_negative',
      label: '纯闲聊：雨后泡茶翻闲书',
      location: '京城清铮居内室',
      userInput: '今天不下衙也不办任何公干，泡一壶热茶翻半本闲书，听着窗外雨声歇歇神。',
      recentTurnsContext: [{ userInput: '休沐闲居', proseTail: '屋里静悄悄的，茶炉水汽袅袅。' }],
      prevPresentEntities: ['顾清晏'],
      goldTurnIndices: [],
    },
    {
      id: 'N2',
      category: 'idle_negative',
      label: '纯闲聊：与纪铮晚膳家常',
      location: '京城清铮居饭厅',
      userInput: '晚膳时和纪铮单纯聊聊今晚清蒸鲈鱼的火候，半句朝政与旧案也不提，吃顿舒心饭。',
      recentTurnsContext: [{ userInput: '开饭', proseTail: '桌上摆着三菜一汤热气腾腾。' }],
      prevPresentEntities: ['顾清晏', '纪铮'],
      goldTurnIndices: [],
    },
    {
      id: 'N3',
      category: 'idle_negative',
      label: '强迷惑伪闲聊：在松筠阁纯粹赏梅不查账',
      location: '松筠阁后院',
      userInput: '今日路过松筠阁纯为看后院腊梅开了几朵，半本账册也不翻、不提梁家也不管作坊印务，赏完花就走。',
      recentTurnsContext: [{ userInput: '院中散步', proseTail: '雪后腊梅清香四溢。' }],
      prevPresentEntities: ['顾清晏'],
      goldTurnIndices: [],
    },
    {
      id: 'N4',
      category: 'idle_negative',
      label: '强迷惑伪闲聊：与陆荷品点心不谈秋税',
      location: '文州城南老茶坊',
      userInput: '难得在城南老茶坊偶遇陆荷，我笑着声明今日纯粹请她吃两碟桂花糕喝清茶，一个字都不许提秋税、盐仓或旧约！',
      recentTurnsContext: [{ userInput: '偶遇小坐', proseTail: '茶博士端上两碟刚出笼的点心。' }],
      prevPresentEntities: ['顾清晏', '陆荷'],
      goldTurnIndices: [],
    },
    {
      id: 'N5',
      category: 'idle_negative',
      label: '强迷惑伪闲聊：与沈微纯粹评画不谈钱',
      location: '浙东沈园水榭',
      userInput: '在沈园水榭陪沈微闲赏荷花喝碧螺春，事先说好今天只聊山水笔墨，绝不提盐茶、船行或任何买卖旧账。',
      recentTurnsContext: [{ userInput: '水榭纳凉', proseTail: '池中荷叶随微风轻晃。' }],
      prevPresentEntities: ['顾清晏', '沈微'],
      goldTurnIndices: [],
    },
    {
      id: 'N6',
      category: 'idle_negative',
      label: '强迷惑伪闲聊：在集英书院看银杏不提月考',
      location: '集英书院后院',
      userInput: '趁晴好在集英书院廊下晒太阳看银杏落叶，不找薛山长、不问徐轻灵，也不提什么策论旧案，纯歇半个时辰。',
      recentTurnsContext: [{ userInput: '书院散步', proseTail: '午后阳光暖洋洋洒在石阶上。' }],
      prevPresentEntities: ['顾清晏'],
      goldTurnIndices: [],
    },
    {
      id: 'N7',
      category: 'idle_negative',
      label: '强迷惑伪闲聊：与林惊鹤闲聊字帖不谈密奏',
      location: '翰林院西厢值房',
      userInput: '散值后和林惊鹤纯聊颜体楷书运笔与徽墨香味，半句不谈盐册、不谈弹劾也不谈密奏，聊完各自回家。',
      recentTurnsContext: [{ userInput: '散值闲话', proseTail: '窗外晚霞染红了翰林院飞檐。' }],
      prevPresentEntities: ['顾清晏', '林惊鹤'],
      goldTurnIndices: [],
    },
    {
      id: 'N8',
      category: 'idle_negative',
      label: '纯闲聊：院中陪猫晒太阳打盹',
      location: '京城清铮居西院',
      userInput: '午后懒洋洋搬张竹椅在西院廊下晒太阳，逗逗狸花猫小憩打个盹，外头天大的事今天一概不管。',
      recentTurnsContext: [{ userInput: '午休', proseTail: '狸花猫蜷在藤椅旁打着呼噜。' }],
      prevPresentEntities: ['顾清晏'],
      goldTurnIndices: [],
    },
    {
      id: 'N9',
      category: 'idle_negative',
      label: '强迷惑伪闲聊：去仁心堂只买薄荷香囊不问毒',
      location: '城南仁心堂外',
      userInput: '夏天蚊虫多，顺路在仁心堂外头柜台买了两个驱蚊艾草香囊就走，既不找沈医师也不问任何药丸旧事。',
      recentTurnsContext: [{ userInput: '街市闲逛', proseTail: '药铺门前挂满清香的艾草香包。' }],
      prevPresentEntities: ['顾清晏'],
      goldTurnIndices: [],
    },
    {
      id: 'N10',
      category: 'idle_negative',
      label: '纯闲聊：傍晚听雪煮梅酒',
      location: '京城清铮居暖阁',
      userInput: '窗外下起头场冬雪，我叫小厨房温一壶青梅甜酒，与纪铮坐在炭盆边纯粹听雪闲聊些儿时趣事。',
      recentTurnsContext: [{ userInput: '冬夜围炉', proseTail: '炭火噼啪作响，屋内暖意融融。' }],
      prevPresentEntities: ['顾清晏', '纪铮'],
      goldTurnIndices: [],
    },
  ];
}

function buildR2SyntheticDomainEvents(turnIndex: number, turn: R2TurnSpec): DomainEventPayload[] {
  const events: DomainEventPayload[] = [];
  events.push({
    type: 'CLOCK_ADVANCED',
    daysDelta: 3,
    newYearCrossed: turnIndex > 1 && turnIndex % 110 === 0,
    eraDate: turn.eraDate,
    location: turn.location,
    weather: turnIndex % 5 === 0 ? '细雨' : '晴',
    phase: turnIndex >= 700 ? 4 : turnIndex >= 450 ? 3 : turnIndex >= 220 ? 2 : 1,
    scriptState: turnIndex >= 700 ? '京华风云' : turnIndex >= 450 ? '江南博弈' : '文州潜龙',
  });

  if (turn.commitments.length > 0 && turn.arcTag) {
    const isResolved = /已永久结案|圆满收束|全胜告终/.test(turn.commitments[0]);
    events.push({
      type: 'OPEN_LOOP_UPSERTED',
      loopId: `ol_r2_${turn.arcTag}`,
      kind: turn.summary.includes('暗号') || turn.summary.includes('口令') ? 'secret_code' : 'clue',
      title: `${turn.arcTag}（第${turnIndex}回更新）`,
      detail: turn.commitments[0].slice(0, 140),
      owner: '顾清晏',
      counterparty: turn.presentEntities.find((n) => n !== '顾清晏') || turn.mentionedEntities[0] || '',
      status: isResolved ? 'resolved' : 'open',
      exactQuote: turn.exactQuotes[0]?.quote,
      triggerAfterDay: turnIndex * 3 + 60,
    });
  }

  // 显式写入信息差防火墙测试事实（供 Stage 2 Exam 3 局部秘密隔离大考！）
  if (turnIndex === 578) {
    events.push({
      type: 'FACT_LEARNED',
      factId: 'fact_r2_private_movetype',
      summary: '【主角私密】松筠阁真正活字雕版母本已暗挂纪铮外祖母名下，“寅字暗库二号钥”藏在紫檀砚盒夹层（仅顾清晏本人知晓）',
      visibility: 'private',
      knownBy: ['顾清晏'],
    });
  } else if (turnIndex === 910) {
    events.push({
      type: 'FACT_LEARNED',
      factId: 'fact_r2_local_ciensi_vase',
      summary: '【局部秘密】三名贪墨御史微楷密信封于慈恩寺藏经楼乙字架第七层双底青瓷笔洗，失联五日由纪铮凭半片翡翠耳坠取呈女帝（仅顾清晏、纪铮知晓，陆荷、徐轻灵、林惊鹤全不知情！）',
      visibility: 'local',
      knownBy: ['顾清晏', '纪铮'],
    });
  } else if (turnIndex === 728) {
    events.push({
      type: 'FACT_LEARNED',
      factId: 'fact_r2_local_salt_missing',
      summary: '【局部秘密】顾清晏已令纪铮用靛蓝松烟墨拓印林惊鹤官盐旧册宣德四年冬月缺失页压痕留底（仅顾清晏、纪铮知晓，林惊鹤本人完全蒙在鼓里！）',
      visibility: 'local',
      knownBy: ['顾清晏', '纪铮'],
    });
  } else if (turnIndex % 20 === 0) {
    const vis = turnIndex % 60 === 0 ? 'private' : turnIndex % 40 === 0 ? 'public' : 'local';
    events.push({
      type: 'FACT_LEARNED',
      factId: `fact_r2_${turnIndex}`,
      summary: `第${turnIndex}回记闻：${turn.summary.slice(0, 64)}`,
      visibility: vis,
      knownBy: vis === 'private' ? ['顾清晏'] : Array.from(new Set(['顾清晏', ...turn.presentEntities.slice(0, 3)])),
    });
  }

  // 每隔 25 轮更新活跃人物 CSE（测试放宽后的 8 条 CSE 演变史！）
  if (turnIndex % 25 === 0) {
    const targets = ['纪铮', '陆荷', '林惊鹤', '徐轻灵', '沈微', '薛展'];
    const target = targets[(turnIndex / 25) % targets.length];
    events.push({
      type: 'ENTITY_UPDATED',
      name: target,
      status: '活跃',
      role: turnIndex >= 600 ? '京华核心旧识' : '核心人物',
      delta: `第${turnIndex}回于${turn.location}深度往来`,
      cseAdaptive: `历经至第${turnIndex}回风波，对顾清晏行事愈发深信不疑`,
      cseSituational: `第${turnIndex}回于${turn.location}关注最新局势变化`,
    });
  }

  const tombSchedule: Record<number, { name: string; cause: string }> = {
    120: { name: '林氏旧账房周管事', cause: '永安三十年冬夜灭口身亡' },
    340: { name: '前任北仓仓曹吴某', cause: '永安三十二年畏罪自尽' },
    694: { name: '周铁手', cause: '永安三十五年城东废砖窑中箭身亡' },
  };
  if (tombSchedule[turnIndex]) {
    events.push({
      type: 'ENTITY_DIED',
      name: tombSchedule[turnIndex].name,
      tombstone: `${tombSchedule[turnIndex].name}（${tombSchedule[turnIndex].cause}）`,
      cause: tombSchedule[turnIndex].cause,
    });
  }

  return events;
}

/**
 * 构建 6→12 批处理滑窗配套的轻骨架高密度里程碑 L2 卷宗（480–580 字/卷，165 卷 ≈ 82K tokens，守住宏观史纲且不稀释注意力）
 */
function buildR2L2VolumeText(volumeIndex: number, slice: R2TurnSpec[]): { title: string; summaryText: string } {
  const fromIdx = slice[0].turnIndex;
  const toIdx = slice[slice.length - 1].turnIndex;
  const actors = Array.from(new Set(slice.flatMap((t) => t.presentEntities))).slice(0, 6);
  const locs = Array.from(new Set(slice.map((t) => t.location))).slice(0, 4);
  const quotes = slice.flatMap((t) => t.exactQuotes).slice(0, 2);
  const commits = slice.flatMap((t) => t.commitments).slice(0, 2);

  const lines = [
    `本卷归档第${fromIdx}至${toIdx}回（${slice[0].eraDate}～${slice[slice.length - 1].eraDate}），舞台涵盖${locs.join('、')}，主要人物有${actors.join('、')}。`,
    ...slice.map((t) => `第${t.turnIndex}回（${t.location}）：${t.summary.slice(0, 72)}`),
    quotes.length > 0 ? `关键原话：${quotes.map((q) => `${q.speaker}“${q.quote.slice(0, 36)}”`).join('；')}。` : '',
    commits.length > 0 ? `未决与演进：${commits.map((c) => c.slice(0, 48)).join('；')}。` : '',
  ].filter(Boolean);

  let text = lines.join('');
  while (text.length < 480) {
    text += `其间${locs[0] || '文州'}官商动向、人事沉浮与旧约脉络继续推移，为后续风波埋下伏笔。`;
  }
  if (text.length > 580) text = `${text.slice(0, 576)}……`;
  return {
    title: `第${volumeIndex}卷·${locs[0]?.slice(0, 6) || '风云'}纪略`,
    summaryText: text,
  };
}

async function embedAllBatched(texts: string[], label: string): Promise<Float32Array[]> {
  const batchSize = 25;
  const out: Array<Float32Array | null> = new Array(texts.length).fill(null);
  let completed = 0;
  for (let start = 0; start < texts.length; start += batchSize) {
    const items = texts.slice(start, start + batchSize);
    let vecs: Float32Array[] | null = null;
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      vecs = await embedTexts(items, 35_000);
      if (vecs && vecs.length === items.length) break;
      await new Promise((r) => setTimeout(r, 1000 * attempt));
    }
    if (!vecs || vecs.length !== items.length) {
      throw new Error(`[${label}] Embedding batch at offset ${start} failed after 4 attempts`);
    }
    for (let k = 0; k < vecs.length; k += 1) out[start + k] = vecs[k];
    completed += items.length;
    if (completed % 200 === 0 || completed === texts.length) {
      console.log(`  [${label}] Embedded ${completed}/${texts.length} turns...`);
    }
  }
  return out as Float32Array[];
}

/**
 * 灌入并落盘缓存 Round 2 高逼真 1000 轮 SQLite 存档（含 turns_prose_fts 原始正文索引 + 165 卷 6→12 L2 卷宗 + 4096 维真实向量）
 */
export async function buildAndPersistR2Save(params: {
  worldPack: WorldPackStore;
  presetId: string;
  dbPath?: string;
  forceRebuild?: boolean;
}): Promise<{
  dbPath: string;
  rebuilt: boolean;
  embedMs: number;
  seedMs: number;
  turnCount: number;
  l2VolumeCount: number;
  avgProseChars: number;
}> {
  const dbPath = params.dbPath || R2_REALISTIC_DB_PATH;
  const forceRebuild = Boolean(params.forceRebuild);
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });

  if (!forceRebuild && fs.existsSync(dbPath)) {
    const existing = new SaveStore(dbPath);
    try {
      const lineage = existing.getLineageTurns();
      const l2s = existing.getLineageL2Volumes();
      if (lineage.length >= 1001 && l2s.length >= 160) {
        const avgProseChars = Math.round(
          lineage.slice(1).reduce((s, t) => s + t.proseText.length, 0) / Math.max(1, lineage.length - 1),
        );
        console.log(
          `[Cache Hit] Round 2 realistic save: ${dbPath} (${lineage.length - 1} turns, ${l2s.length} L2 vols, avgProse=${avgProseChars} chars)`,
        );
        return {
          dbPath,
          rebuilt: false,
          embedMs: 0,
          seedMs: 0,
          turnCount: lineage.length - 1,
          l2VolumeCount: l2s.length,
          avgProseChars,
        };
      }
    } finally {
      existing.close();
    }
  }

  for (const suffix of ['', '-wal', '-shm']) {
    const p = `${dbPath}${suffix}`;
    if (fs.existsSync(p)) fs.unlinkSync(p);
  }

  const allEntities = params.worldPack.listEntities();
  const turns = buildR2Realistic1000Turns(allEntities);

  // 与生产 pass3-aftermath.ts 完全一致的向量化文本（含 keyActions / notableDetails / privateNotes）
  const embedSurfaces = turns.map((t) =>
    [
      `[第${t.turnIndex}回·${t.eraDate}·${t.location}]${t.arcTag ? ` 〔事件弧:${t.arcTag}〕` : ''} ${t.summary}`,
      t.presentEntities.length > 0 ? `在场：${t.presentEntities.join('、')}` : '',
      t.keyActions.length > 0
        ? `动作：${t.keyActions.map((a) => `${a.actor}${a.target ? `→${a.target}` : ''}:${a.action}(${a.outcome})`).join('；')}`
        : '',
      t.exactQuotes.length > 0 ? `原话：${t.exactQuotes.map((q) => `${q.speaker}“${q.quote}”`).join('；')}` : '',
      t.commitments.length > 0 ? `承诺悬念：${t.commitments.join('；')}` : '',
      t.infoTransfers.length > 0
        ? `信息传递：${t.infoTransfers.map((x) => `${x.from}→${x.to}:${x.content}`).join('；')}`
        : '',
      t.notableDetails && t.notableDetails.length > 0 ? `微细节：${t.notableDetails.join('；')}` : '',
      t.privateNotes ? `私密算计：${t.privateNotes}` : '',
    ]
      .filter(Boolean)
      .join(' '),
  );

  console.log(`[Build R2] Computing 4096-dim embeddings (single-stream clean batches) for ${turns.length} turns...`);
  const tEmb0 = Date.now();
  const embeddings = await embedAllBatched(embedSurfaces, 'r2_realistic');
  const embedMs = Date.now() - tEmb0;

  const tSeed0 = Date.now();
  const meta = params.worldPack.getMeta();
  const openings = params.worldPack.listOpenings();
  const opening = openings[0];
  const initialState = params.worldPack.getInitialState();
  if (opening?.initialLocation) initialState.world.location = opening.initialLocation;
  if (opening?.initialWeather) initialState.world.weather = opening.initialWeather;

  const store = new SaveStore(dbPath);
  try {
    const { rootTurn } = store.initNewSave({
      id: 'p5_r2_realistic_1000',
      title: 'Phase 5 Round 2 高逼真千轮基准档',
      worldPackId: meta.id,
      presetId: params.presetId,
      openingId: opening?.id || 'op_0',
      openingProse: opening?.content || '〔序幕〕永安二十九年，文州风云初起。',
      initialState,
    });

    let prevId = rootTurn.id;
    const turnIdByIndex = new Map<number, string>([[0, rootTurn.id]]);
    let totalProseChars = 0;

    for (let i = 0; i < turns.length; i += 1) {
      const t = turns[i];
      totalProseChars += t.proseText.length;
      const rec = store.appendTurn({
        parentId: prevId,
        branchId: 'main',
        userInput: t.userInput,
        actionIntent: { text: t.userInput, directorMode: 'turbo' },
        proseText: t.proseText,
        directorSheet: {
          generatedBy: 'turbo_deterministic',
          sceneSummary: t.summary.slice(0, 60),
          presentCharacters: t.presentEntities,
          beats: [],
          skillDecision: { allowed: false, skillId: null, cost: 0 },
          freeSystemLines: [],
          antiComplianceNotes: [],
          safetyNails: [],
          handoffHook: '',
          targetMinChars: 2600,
        },
        activatedLoreIds: [],
        metrics: { directorMode: 'turbo', proseChars: t.proseText.length },
      });
      prevId = rec.id;
      turnIdByIndex.set(t.turnIndex, rec.id);

      const evs = buildR2SyntheticDomainEvents(t.turnIndex, t);
      if (evs.length > 0) {
        store.appendDomainEvents(
          rec.id,
          evs.map((payload) => ({ payload, source: 'chronicler' as const })),
        );
      }

      store.upsertFloorMemory({
        turnId: rec.id,
        turnIndex: t.turnIndex,
        eraDate: t.eraDate,
        elapsedDays: t.turnIndex * 2,
        location: t.location,
        summary: t.summary,
        arcTag: t.arcTag,
        source: 'ai',
        presentEntities: t.presentEntities,
        mentionedEntities: t.mentionedEntities,
        locations: [t.location],
        keyActions: t.keyActions,
        exactQuotes: t.exactQuotes,
        commitments: t.commitments,
        infoTransfers: t.infoTransfers,
        notableDetails: t.notableDetails || [],
        privateNotes: t.privateNotes,
        embedding: embeddings[i],
      });
    }

    // 严格按新默认 6→12 批处理滑窗归档全部 165 卷不可变 L2 里程碑卷宗：
    // 第 1 卷在 turnIndex=12 锚定归档 [0..6]，第 2 卷在 turnIndex=18 锚定归档 [7..12] ... 第 165 卷在 turnIndex=996 锚定归档 [985..990]
    let volCount = 0;
    for (let anchorIdx = 12; anchorIdx <= turns.length; anchorIdx += 6) {
      volCount += 1;
      const toIdx = anchorIdx - 6;
      const fromIdx = volCount === 1 ? 0 : toIdx - 5;
      const slice = turns.filter((t) => t.turnIndex >= Math.max(1, fromIdx) && t.turnIndex <= toIdx);
      const { title, summaryText } = buildR2L2VolumeText(volCount, slice);
      const anchorTurnId = turnIdByIndex.get(anchorIdx)!;
      store.appendL2Volume({
        anchorTurnId,
        volumeIndex: volCount,
        fromTurnIndex: fromIdx,
        toTurnIndex: toIdx,
        title,
        summaryText,
      });
    }

    const seedMs = Date.now() - tSeed0;
    const avgProseChars = Math.round(totalProseChars / turns.length);
    console.log(
      `[Built R2] ${turns.length} turns + ${volCount} L2 volumes (6→12) + turns_prose_fts | avgProse=${avgProseChars} chars | embed=${(embedMs / 1000).toFixed(1)}s, sqlite=${(seedMs / 1000).toFixed(1)}s`,
    );
    return {
      dbPath,
      rebuilt: true,
      embedMs,
      seedMs,
      turnCount: turns.length,
      l2VolumeCount: volCount,
      avgProseChars,
    };
  } finally {
    store.close();
  }
}

export function getR2SliceTurnId(store: SaveStore, targetTurnIndex: number): string {
  const lineage = store.getLineageTurns();
  const hit = lineage.find((t) => t.turnIndex === targetTurnIndex);
  if (!hit) throw new Error(`Turn index ${targetTurnIndex} not found in R2 save`);
  return hit.id;
}
