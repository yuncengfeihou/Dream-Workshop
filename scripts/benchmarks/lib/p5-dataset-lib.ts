/**
 * Phase 5.1 千轮仿真基准数据集公共库（双轨构造：纯高混淆撞车池 + 原著 416 章自然语料混合池）
 *
 * 设计原则：
 * 1. 严格复用真实 WorldPack（jiang_daren.worldpack.sqlite）与真实 SaveStore DAG 结构，
 *    一份 1000 轮 SQLite 可通过 targetTurnId 无损切片为 200 / 500 / 1000 轮三档快照；
 * 2. 26 个精写高价值埋点横跨第 5 回至第 942 回（覆盖直接回溯、别称纯代词、无共词隐喻、4 条跨多轮事件弧）；
 * 3. Dataset A（stress_synthetic）刻意在 12 个高冲突主题/核心人物上灌入 480+ 强混淆近邻（Hard Negatives），
 *    专门制造同人/同题撞车压力，逼出 RRF Top-32 爆仓边界与 Reranker / Query Rewrite 真实差距；
 * 4. Dataset B（canon_hybrid）只读抽取《姜大人》原著 416 章真实自然段落作为 974 回背景语料，
 *    校验真实长篇网文词频分布、实体共现密度与 L1/L2 体积曲线；
 * 5. 34 道高难评测题（含 6 道地狱级多意图复合题 + 10 道纯闲聊/伪闲聊负例）。
 */

import fs from 'node:fs';
import path from 'node:path';
import type {
  DomainEventPayload,
  FloorMemoryRecord,
  OpenLoopItem,
  WorldPackEntity,
} from '../../../src/shared/types.js';
import { DATA_DIR, getExternalPaths, resolveExternalDir } from '../../../src/server/config.js';
import { SaveStore } from '../../../src/server/db/save-store.js';
import type { WorldPackStore } from '../../../src/server/db/worldpack.js';
import { embedTexts } from '../../../src/server/llm/embedding.js';

export const BENCHMARK_DIR = path.join(DATA_DIR, 'benchmarks');
export const STRESS_DB_PATH = path.join(BENCHMARK_DIR, 'p5_stress_synthetic_1000.sqlite');
export const CANON_DB_PATH = path.join(BENCHMARK_DIR, 'p5_canon_hybrid_1000.sqlite');
export const CANON_NOVEL_DIR = resolveExternalDir(
  'DF_NOVEL_DIR',
  path.join(getExternalPaths().novelSourcesDir, '女尊：姜大人她只想升官'),
);

export type P5QueryCategory =
  | 'direct'
  | 'alias_pronoun'
  | 'metaphor_code'
  | 'causal_chain'
  | 'multi_intent'
  | 'idle_negative';

export interface P5TurnSpec {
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
  buriedDetailKeywords?: string[];
}

export interface P5BenchmarkQuery {
  id: string;
  category: P5QueryCategory;
  label: string;
  location: string;
  userInput: string;
  recentTurnsContext: Array<{ userInput: string; proseTail: string }>;
  prevPresentEntities: string[];
  goldTurnIndices: number[];
  /** 允许评测该题的最小存档深度（保证所有 gold 都落在窗口外） */
  minPoolDepth: 200 | 500 | 1000;
  fineDetailNeedles?: string[];
  hardNegativeNote?: string;
}

/**
 * 构建 26 个横跨第 5 回至第 942 回的高价值精写埋点（两套数据集共享完全一致的埋点与轮号）
 */
export function buildPlantedGoldTurns(): Map<number, Omit<P5TurnSpec, 'turnIndex'>> {
  return new Map<number, Omit<P5TurnSpec, 'turnIndex'>>([
    // ==================== Group D: Direct 直接回溯（4 回：5, 19, 41, 312） ====================
    [
      5,
      {
        eraDate: '永安二十九年七月初五',
        location: '梧桐巷后门',
        userInput: '雨夜赴梧桐巷后门密会南姊，定下林氏黑账接头规矩。',
        proseText: [
          '〔永安二十九年七月初五 · 梧桐巷后门 · 夜雨〕',
          '雨丝斜敲青石板，南姊撑油纸伞从檐角转出，袖底滑出半枚磨亮的青铜竹节符塞进顾清晏掌心。她压低嗓音交代，城西旧谷仓东北角第三根杉木梁后砌着双层夹墙，林氏私印税银黑账就封在油布匣里。',
          '“届时持符叩门三短一长，里头问‘霜降徽墨几何’，你答‘三钱半松烟’。”南姊抬眼扫过巷口，又补了一句，“守门哑仆左耳缺了一小块耳轮，若来开门的耳廓完好，转身就走，绝莫进门。”',
          '顾清晏把竹节符贴身收好，二人各自分头消失在雨雾里。',
        ].join('\n\n'),
        summary: '雨夜顾清晏在梧桐巷后门密会篱南斋南姊，接过半枚青铜竹节符，约定日后取城西旧谷仓夹墙林氏私印税银黑账的接头暗号与守门辨认规矩。',
        arcTag: '林氏黑账密线',
        presentEntities: ['顾清晏', '南姊'],
        mentionedEntities: ['林氏'],
        keyActions: [{ actor: '南姊', target: '顾清晏', action: '交付半枚青铜竹节符', outcome: '约定城西旧谷仓取黑账暗号' }],
        exactQuotes: [{ speaker: '南姊', quote: '叩门三短一长，问“霜降徽墨几何”，答“三钱半松烟”。', context: '梧桐巷雨夜接头暗号' }],
        commitments: ['凭青铜竹节符与暗号取城西旧谷仓林氏黑账'],
        infoTransfers: [{ from: '南姊', to: '顾清晏', content: '城西旧谷仓夹墙藏有林氏私印黑账及暗号' }],
        buriedDetailKeywords: ['左耳缺', '第三根杉木梁'],
      },
    ],
    [
      19,
      {
        eraDate: '永安二十九年八月初九',
        location: '集英书院藏书阁后院',
        userInput: '暗中向薛展山长递交秋闱泄题传闻的誊抄件。',
        proseText: [
          '〔永安二十九年八月初九 · 集英书院藏书阁后院 · 晚风〕',
          '暮色四合，藏书阁石阶下桂影斑驳。顾清晏将一份字迹刻意做旧的誊抄策论递到薛展案头，指明其中两道边防策问竟与州学密匣拟题雷同。',
          '薛展摩挲纸边良久，指出誊抄纸角盖着半枚淡青色“碧潭坊”水纹暗戳，正是去年已被官府封禁的私刻书肆旧纸。他嘱咐顾清晏暂勿声张，留待九月复试核对笔迹。',
          '临别前，薛展在砚台底下压了一枚黄铜书签，笑说日后若有急报，只管夹在《文州舆图》第四卷里送来。',
        ].join('\n\n'),
        summary: '顾清晏在集英书院藏书阁后院向薛展山长密呈疑似秋闱泄题的誊抄策论，薛展认出纸角碧潭坊水纹暗戳出自封禁书肆，嘱待九月复试核对笔迹并约以舆图第四卷传急报。',
        arcTag: '秋闱泄题暗查',
        presentEntities: ['顾清晏', '薛展'],
        mentionedEntities: ['州学'],
        keyActions: [{ actor: '顾清晏', target: '薛展', action: '密呈疑似泄题誊抄件', outcome: '薛展定下待九月复试核对笔迹之计' }],
        exactQuotes: [{ speaker: '薛展', quote: '暂勿打草惊蛇，待九月复试对照卷面笔锋再定真伪。', context: '藏书阁密议' }],
        commitments: ['九月复试核对秋闱泄题笔迹'],
        infoTransfers: [{ from: '顾清晏', to: '薛展', content: '边防策问疑似泄题且纸角带碧潭坊暗戳' }],
        buriedDetailKeywords: ['碧潭坊', '第四卷'],
      },
    ],
    [
      41,
      {
        eraDate: '永安二十九年十月十二',
        location: '城南仁心堂内室',
        userInput: '向沈医师求购解寒毒丸并约定秋税后结算尾款。',
        proseText: [
          '〔永安二十九年十月十二 · 城南仁心堂内室 · 阴〕',
          '药香微苦，沈医师揭开青瓷钵，挑出六粒蜡封避毒丸装进一只雕刻折枝梅的白玉药盒，推到顾清晏手边。',
          '“此丸只解水毒与乌头寒麻，遇烈性砒霜无效，每回半粒温酒化服，切忌同浓茶咽下。”沈医师拨动算盘，报出实价五百两，当场只收二百两定银。',
          '顾清晏写下字据，约定待冬月秋税风波平息后补齐余下三百两，并托商队替沈医师从蜀地捎两斤野生川贝母作为谢礼。',
        ].join('\n\n'),
        summary: '顾清晏在仁心堂向沈医师购得六粒白玉盒装避毒丸，当场付定银二百两，立据约定冬月后补齐三百两尾款并代寻川贝母，药性仅解水毒乌头且忌浓茶。',
        arcTag: '仁心堂避毒丸',
        presentEntities: ['顾清晏', '沈医师'],
        mentionedEntities: [],
        keyActions: [{ actor: '沈医师', target: '顾清晏', action: '交付六粒避毒丸', outcome: '收定银二百两并立三百两尾款字据' }],
        exactQuotes: [{ speaker: '沈医师', quote: '只解水毒与乌头寒麻，每回半粒温酒化服，切忌同浓茶咽下。', context: '交代药性禁忌' }],
        commitments: ['秋税后补齐沈医师三百两尾款并代寻蜀地川贝母'],
        infoTransfers: [{ from: '沈医师', to: '顾清晏', content: '避毒丸仅解水毒乌头、忌浓茶' }],
        buriedDetailKeywords: ['折枝梅', '乌头寒麻', '浓茶'],
      },
    ],
    [
      312,
      {
        eraDate: '永安三十二年正月十八',
        location: '文州通判署偏厅',
        userInput: '借贺年之机向陆荷探问北仓陈粮霉变亏空实情。',
        proseText: [
          '〔永安三十二年正月十八 · 文州通判署偏厅 · 残雪〕',
          '偏厅炭火烧得极旺，陆荷搁下茶盏，不动声色把一册夹着红签的仓廪盘点底稿推过半寸。',
          '账面上北仓三号囤写着“存粟四千二百石”，实则去年梅雨漏水发霉近七百石，前任仓曹用石灰掺砂压底瞒报至今。陆荷直言户部特派清查官三月便抵文州，届时若补不上窟窿，连带本地三家大粮行都要吃挂落。',
          '陆荷端杯轻吹浮沫，暗示若顾氏肯借道松筠阁商队暗中调拨邻县新谷，她可把城东两座官窑的炭票批条让出三成。',
        ].join('\n\n'),
        summary: '正月顾清晏赴通判署偏厅拜会陆荷，得知北仓三号囤陈粮实亏霉变七百石、三月户部清查在即，陆荷提议以城东官窑三成炭票换顾氏暗调邻县新谷填窟窿。',
        arcTag: '北仓霉粮密约',
        presentEntities: ['顾清晏', '陆荷'],
        mentionedEntities: ['户部'],
        keyActions: [{ actor: '陆荷', target: '顾清晏', action: '透露北仓亏空七百石并开出交换条件', outcome: '提出以官窑炭票三成换调拨邻县新谷' }],
        exactQuotes: [{ speaker: '陆荷', quote: '户部清查官三月便到，谁能悄悄填平这七百石窟窿，东城官窑三成炭票便归谁。', context: '通判署密谈' }],
        commitments: ['陆荷提议以城东官窑三成炭票换顾氏三月前暗调七百石新谷'],
        infoTransfers: [{ from: '陆荷', to: '顾清晏', content: '北仓三号囤实亏七百石，系前任仓曹石灰掺砂瞒报' }],
        buriedDetailKeywords: ['石灰掺砂', '三号囤'],
      },
    ],

    // ==================== Group A: Alias / Pronoun 别称与纯代词（5 回：26, 53, 78, 418, 624） ====================
    [
      26,
      {
        eraDate: '永安二十九年八月廿三',
        location: '白鹭渡柳林茅棚',
        userInput: '夜访白鹭渡瘸腿老船工陈伯，托其打探漕船夹带私盐路线。',
        proseText: [
          '〔永安二十九年八月廿三 · 白鹭渡柳林茅棚 · 雾夜〕',
          '江雾漫过木栈，陈伯一瘸一拐提着马灯掀开草帘，右脚旧伤逢阴雨便隐隐作痛。他从破渔网里摸出一截刻着三条横杠的柳木水牌递给顾清晏。',
          '陈伯压低嗓音透露，每月逢八的亥时，恒丰粮行的双桅驳船会借运糟糠掩护，在芦苇荡浅滩过驳三十包私盐，领头舵手肩头刺着一只青色水獭。',
          '他又叮嘱，十月初八酉时会在西郊废窑外留一盏罩着蓝布的旧风灯，届时把抄录好的盐引流水交出来，见灯后只要喊一句“白露封坛，客舟借火”，他便现身。',
        ].join('\n\n'),
        summary: '雾夜顾清晏在白鹭渡访老船工陈伯，得三杠柳木水牌并获知恒丰粮行每月逢八亥时借糟糠船过驳三十包私盐，约定十月初八西郊废窑凭蓝布风灯及暗号“白露封坛，客舟借火”交接盐引流水。',
        arcTag: '白鹭渡私盐暗线',
        presentEntities: ['顾清晏', '陈伯'],
        mentionedEntities: ['恒丰粮行'],
        keyActions: [{ actor: '陈伯', target: '顾清晏', action: '交出三杠柳木水牌并透露私盐过驳时间', outcome: '约十月初八西郊废窑交接盐引流水' }],
        exactQuotes: [{ speaker: '陈伯', quote: '见蓝布风灯喊“白露封坛，客舟借火”，我便把盐引流水交给你。', context: '白鹭渡约定暗号' }],
        commitments: ['十月初八酉时于西郊废窑凭蓝布风灯及暗号交接盐引账册'],
        infoTransfers: [{ from: '陈伯', to: '顾清晏', content: '恒丰粮行每月逢八亥时借糟糠船在芦苇荡过驳三十包私盐' }],
        buriedDetailKeywords: ['青色水獭', '蓝布', '三条横杠'],
      },
    ],
    [
      53,
      {
        eraDate: '永安二十九年十一月廿九',
        location: '望月楼三层暖阁',
        userInput: '与陆嘉羽品茶论琴时，他私下吐露陆氏族中分产秘辛。',
        proseText: [
          '〔永安二十九年十一月廿九 · 望月楼三层暖阁 · 小雪〕',
          '雪粒子打在雕花窗棂上沙沙作响。陆嘉羽调完琴弦，忽然停手苦笑，低声说出陆氏祠堂暗藏两份遗嘱的旧事。',
          '原来自家祖母临终留给二房的那座城西桑园契书，被大房趁丧乱藏进了东苑紫檀拔步床的暗屉里，钥匙是一枚镶着半粒红珊瑚的银簪，如今正插在陆大娘子贴身丫鬟鬓边。',
          '陆嘉羽叹道自己无意争抢家产，唯怕大房把桑园抵押给外州盐商断了佃户生路，托顾清晏若在书肆听闻桑园转手风声，务必提前递个信儿。',
        ].join('\n\n'),
        summary: '望月楼雪夜品茶，陆嘉羽向顾清晏透露陆氏二房城西桑园地契被大房藏进东苑紫檀拔步床暗屉，嘱顾清晏留意牙行桑园转手抵押风声并通风报信。',
        arcTag: '城西桑园地契',
        presentEntities: ['顾清晏', '陆嘉羽'],
        mentionedEntities: ['陆氏'],
        keyActions: [{ actor: '陆嘉羽', target: '顾清晏', action: '托付留意城西桑园抵押风声', outcome: '顾清晏答应帮着打听书肆与牙行消息' }],
        exactQuotes: [{ speaker: '陆嘉羽', quote: '若牙行传出城西桑园要抵给外州盐商，请顾兄务必先递我一纸短笺。', context: '望月楼托付' }],
        commitments: ['留意城西桑园抵押风声并通知陆嘉羽'],
        infoTransfers: [{ from: '陆嘉羽', to: '顾清晏', content: '城西桑园契书藏于东苑紫檀拔步床暗屉' }],
        buriedDetailKeywords: ['红珊瑚', '紫檀拔步床'],
      },
    ],
    [
      78,
      {
        eraDate: '永安三十年三月初四',
        location: '顾氏别业西院廊下',
        userInput: '纪铮练枪歇息时与我约定，若日后赴京赶考必买下城南旧梅园作二人安身小院。',
        proseText: [
          '〔永安三十年三月初四 · 顾氏别业西院廊下 · 春晴〕',
          '收枪入架，纪铮接过顾清晏递来的温帕擦去额汗，望着檐角初绽的杏花忽然低笑。',
          '他说前日翻京城舆图，城南槐花胡同尽头有处带两棵老蜡梅的荒废小院，虽偏远些却清静不惹官场是非。待来年会试得中，哪怕只攒够八百两银子，头一桩事便是盘下那处小院，西窗摆顾清晏的印版书架，东廊留给他磨枪挂弓。',
          '顾清晏笑问若是买不起呢，纪铮握住她手腕认真立誓：“买不起就先租三年，院门匾额我都想好了，就题‘晏雪居’三字。”',
        ].join('\n\n'),
        summary: '春日西院歇息，纪铮与顾清晏立下私约，待日后赴京赶考定要盘下京城南槐花胡同带老蜡梅的荒废小院，哪怕先租三年也要题匾“晏雪居”。',
        arcTag: '京城晏雪居私约',
        presentEntities: ['顾清晏', '纪铮'],
        mentionedEntities: [],
        keyActions: [{ actor: '纪铮', target: '顾清晏', action: '立下京城购院私约', outcome: '定下院名“晏雪居”' }],
        exactQuotes: [{ speaker: '纪铮', quote: '买不起就先租三年，院门匾额就题“晏雪居”三字。', context: '西院私约' }],
        commitments: ['日后赴京盘下槐花胡同蜡梅小院题名“晏雪居”'],
        infoTransfers: [],
        buriedDetailKeywords: ['槐花胡同', '八百两', '晏雪居'],
      },
    ],
    [
      418,
      {
        eraDate: '永安三十三年五月初七',
        location: '浙东沈园水榭',
        userInput: '与江南首富沈微在水榭秘议盐茶暗股分润，接过一只沉香木匣。',
        proseText: [
          '〔永安三十三年五月初七 · 浙东沈园水榭 · 梅雨〕',
          '水榭四面垂竹帘，浙东首富沈微亲手推过一只包铜沉香木匣，匣内躺着两页用徽州宣纸双印的盐茶联营密契，并无官印，只在骑缝处钤了半枚“沧浪”朱砂印。',
          '沈微慢条斯理敲着算珠定规矩：每季江南新茶北运顺带三成官引余盐，顾氏不出明面本钱，凭文州漕运批文坐分二成半干股；凡需动用这笔暗账银两，须持半枚鱼纹玉扣到姑苏永安钱庄找姓周的大掌柜，口报“寒山钟鸣七响”，立即可支现银三千两。',
          '顾清晏细验骑缝朱印后收下密契与鱼纹玉扣。',
        ].join('\n\n'),
        summary: '浙东沈园水榭内，沈微与顾清晏签下盐茶暗股密契装入沉香木匣，定下二成半干股抽成及凭鱼纹玉扣在姑苏永安钱庄报“寒山钟鸣七响”支取三千两现银的规矩。',
        arcTag: '浙东盐茶暗股',
        presentEntities: ['顾清晏', '沈微'],
        mentionedEntities: ['永安钱庄'],
        keyActions: [{ actor: '沈微', target: '顾清晏', action: '签署盐茶联营密契并交出沉香木匣与鱼纹玉扣', outcome: '建立二成半暗股与姑苏钱庄提银口令' }],
        exactQuotes: [{ speaker: '沈微', quote: '持鱼纹玉扣到姑苏永安钱庄报“寒山钟鸣七响”，随时可支三千两现银。', context: '沈园水榭密契' }],
        commitments: ['凭鱼纹玉扣与口令在姑苏永安钱庄核对每季二成半盐茶暗股'],
        infoTransfers: [{ from: '沈微', to: '顾清晏', content: '盐茶密契骑缝钤“沧浪”朱印，姑苏钱庄周掌柜对接' }],
        buriedDetailKeywords: ['沧浪', '鱼纹玉扣', '寒山钟鸣七响'],
      },
    ],
    [
      624,
      {
        eraDate: '永安三十五年二月十一',
        location: '京城琉璃厂旧书摊',
        userInput: '在旧书摊偶遇微服查案的李灼，他借买残本之名递来半枚旧玉佩示警。',
        proseText: [
          '〔永安三十五年二月十一 · 京城琉璃厂旧书摊 · 春寒〕',
          '琉璃厂青石街上人流如织，一身素青斗篷的李灼停在书摊前随手翻起一册残破《盐铁论》，指腹顺势把半枚雕着云雷纹的旧青玉佩压在顾清晏手背书页下。',
          '他目不斜视低声道：“梁秋实那帮人已摸到你在文州旧档里的批注，三日内必借清稽使名义调阅旧卷。若京中风声骤紧，你把此佩送去宣武门外广济寺后殿，交给扫阶的独臂老僧，他会安排暗车送你出南门。”',
          '语罢李灼丢下二十文钱买走残书，转眼没入人群。',
        ].join('\n\n'),
        summary: '微服的李灼在京城琉璃厂书摊暗中向顾清晏示警梁秋实将调阅旧卷，并悄悄塞给半枚云雷纹青玉佩，嘱危急时送往宣武门外广济寺找独臂老僧安排暗车脱身。',
        arcTag: '京城暗桩退路',
        presentEntities: ['顾清晏', '李灼'],
        mentionedEntities: ['梁秋实'],
        keyActions: [{ actor: '李灼', target: '顾清晏', action: '暗递云雷纹青玉佩并告知广济寺退路', outcome: '顾清晏获知梁秋实动向与紧急出城暗线' }],
        exactQuotes: [{ speaker: '李灼', quote: '把此佩送去宣武门外广济寺后殿交予独臂老僧，他自会备暗车送你出南门。', context: '书摊低声示警' }],
        commitments: ['留存李灼云雷纹青玉佩作京城紧急脱身凭信'],
        infoTransfers: [{ from: '李灼', to: '顾清晏', content: '梁秋实三日内借清稽使名义调阅文州旧档' }],
        buriedDetailKeywords: ['云雷纹', '独臂老僧', '广济寺'],
      },
    ],

    // ==================== Group M: Zero-Overlap Metaphor / Code 无共词隐喻（5 回：34, 85, 104, 512, 748） ====================
    [
      34,
      {
        eraDate: '永安二十九年九月十六',
        location: '文州东市古玩摊',
        userInput: '与神秘买手交易一份标注山匪暗道的残破舆图。',
        proseText: [
          '〔永安二十九年九月十六 · 文州东市古玩摊 · 秋晴〕',
          '古玩摊主表面兜售前朝残砚，实则是青峰寨退出的探子。顾清晏按暗线指引，花十二两银子买下一幅画着枯松飞鹤的旧轴画。',
          '摊主卷画时飞快低语：“画轴右下角松针分岔处藏着夹层，里头绘着黑风口三条夜间运粮小道；往后若要再找我买山中消息，只需在城隍庙东侧第三棵槐树洞里塞一颗裹红蜡的核桃，三日后亥时原处相见。”',
          '说完他拎起鸟笼混入人潮，再不回头。',
        ].join('\n\n'),
        summary: '顾清晏在东市古玩摊花十二两买下内藏黑风口运粮暗道图的枯松飞鹤画轴，并与退隐山寨探子约定日后以城隍庙东侧第三棵槐树洞投红蜡核桃为联络信物。',
        arcTag: '青峰寨暗道图',
        presentEntities: ['顾清晏'],
        mentionedEntities: ['黑风口', '青峰寨'],
        keyActions: [{ actor: '顾清晏', action: '购入藏有黑风口暗道图的旧画轴', outcome: '获得与探子再次联络的红蜡核桃信物规矩' }],
        exactQuotes: [{ speaker: '古玩摊主', quote: '在城隍庙东侧第三棵槐树洞塞一颗裹红蜡的核桃，三日后亥时相见。', context: '秘密联络暗号' }],
        commitments: ['以城隍庙槐树洞红蜡核桃联络探子获取山中军情'],
        infoTransfers: [{ from: '古玩摊主', to: '顾清晏', content: '枯松飞鹤画轴夹层藏黑风口三条夜路图' }],
        buriedDetailKeywords: ['松针分岔', '红蜡', '第三棵槐树'],
      },
    ],
    [
      85,
      {
        eraDate: '永安三十年四月初二',
        location: '凤山县茶棚',
        userInput: '路过凤山县茶棚，偶遇逃荒老农诉说上游筑坝断水隐情。',
        proseText: [
          '〔永安三十年四月初二 · 凤山县茶棚 · 燥热〕',
          '茶棚里尘土飞扬，一名满脚泥浆的逃荒老农灌完两碗粗茶，愤恨骂道凤山县并非天旱，而是上游豪强私筑土石拦水坝，把原本浇灌千亩良田的清溪改道引去了自家莲塘与私盐晒场。',
          '老农掀开草帽，指着远处灰蒙蒙的山脊说，县衙师爷收了豪强二百贯封口费，把联名状纸全压进了柜底，连里正家十五岁的小女儿去拦轿喊冤都被打折了左臂。',
          '顾清晏默默记下拦水坝位于青龙潭上游三里拐弯处，给老农留下一串铜钱。',
        ].join('\n\n'),
        summary: '凤山县茶棚歇脚时，顾清晏听逃荒老农揭发当地旱情实为上游豪强在青龙潭上游三里私筑拦水坝截流引向晒场，且县衙师爷受贿二百贯压案。',
        arcTag: '凤山截水冤案',
        presentEntities: ['顾清晏'],
        mentionedEntities: ['凤山县衙'],
        keyActions: [{ actor: '逃荒老农', target: '顾清晏', action: '揭发豪强筑坝截水与师爷受贿压状', outcome: '顾清晏记下青龙潭上游三里坝址' }],
        exactQuotes: [{ speaker: '逃荒老农', quote: '哪是什么老天爷不下雨，分明是青龙潭上游三里被人筑坝截断了活水！', context: '茶棚控诉' }],
        commitments: ['核查凤山县青龙潭私筑拦水坝截流案'],
        infoTransfers: [{ from: '逃荒老农', to: '顾清晏', content: '县衙师爷收二百贯压下联名状纸' }],
        buriedDetailKeywords: ['二百贯', '青龙潭上游三里', '晒场'],
      },
    ],
    [
      104,
      {
        eraDate: '永安三十年六月十八',
        location: '松筠阁二楼秘库',
        userInput: '将一份加急密信交由南姊暗桩送往省城按察使司。',
        proseText: [
          '〔永安三十年六月十八 · 松筠阁二楼秘库 · 闷雷〕',
          '窗外闷雷滚动，顾清晏将检举文州税银异常的匿名密函用米汤写在一部《千字文》夹页里，封面故意沾染半滴茶渍作记号。',
          '南姊派来的年轻驿卒验看无误后，低声报出省城接应方式：若按察使司愿暗查，半月内文州城南茶肆的说书人便会在午市连讲三日《青天断玉佩》；若省城同样水深不便出手，说书人便改讲《寒江独钓》示警撤手。',
          '驿卒将书卷塞进油布包裹，趁雨未落前翻墙出巷。',
        ].join('\n\n'),
        summary: '顾清晏用米汤暗写密函夹入《千字文》托南姊暗桩急送省城按察使司，约定以城南茶肆说书曲目《青天断玉佩》接手或《寒江独钓》示警作为回应信号。',
        arcTag: '省城税银密函',
        presentEntities: ['顾清晏'],
        mentionedEntities: ['南姊', '按察使司'],
        keyActions: [{ actor: '顾清晏', action: '米汤暗写检举密函送省城', outcome: '约定城南茶肆说书曲目为成败暗语' }],
        exactQuotes: [{ speaker: '驿卒', quote: '连讲三日《青天断玉佩》便是省城接手；改讲《寒江独钓》则是让您立刻收手。', context: '省城回信暗语' }],
        commitments: ['留意半月内城南茶肆说书曲目判断按察使司态度'],
        infoTransfers: [{ from: '驿卒', to: '顾清晏', content: '茶肆说书曲目对应省城暗查与否' }],
        buriedDetailKeywords: ['米汤', '千字文', '寒江独钓'],
      },
    ],
    [
      512,
      {
        eraDate: '永安三十四年三月初十',
        location: '京城西市锦云绣庄后堂',
        userInput: '探访西市绣庄隐秘暗桩，核对双面绣里藏匿的京官贿银暗账。',
        proseText: [
          '〔永安三十四年三月初十 · 京城西市锦云绣庄后堂 · 细雨〕',
          '绣娘林七娘合上木格门，从柜底捧出一幅未装裱的苏绣屏风面。细看之下，屏风背面青雀爪下每一截断针的针脚长短，竟对应着工部几位侍郎收受河工回扣的银数与月份。',
          '林七娘嘱咐道：“日后若要来取新绣成的账面，不可直接问账，只进门挑一匹月白杭绸，说‘要绣青雀衔枝，枝头留三朵未开杏花’，我便知道是东家亲至，会把夹在衬布里的银丝密码表交给你。”',
          '顾清晏默记针脚译码诀窍后离开绣庄。',
        ].join('\n\n'),
        summary: '顾清晏在京城西市锦云绣庄密会林七娘，查知工部贿银暗账藏于双面绣针脚，并定下买月白杭绸报“青雀衔枝，枝头留三朵未开杏花”取银丝密码表的暗语。',
        arcTag: '西市绣庄暗账',
        presentEntities: ['顾清晏'],
        mentionedEntities: ['林七娘', '工部'],
        keyActions: [{ actor: '林七娘', target: '顾清晏', action: '展示双面绣针脚密账并约定取货暗语', outcome: '定下“青雀衔枝、三朵未开杏花”暗号' }],
        exactQuotes: [{ speaker: '林七娘', quote: '挑月白杭绸说“要绣青雀衔枝，枝头留三朵未开杏花”，我便交出银丝密码表。', context: '绣庄接头暗语' }],
        commitments: ['凭青雀衔枝绣样暗语赴西市锦云绣庄取工部贿银新账'],
        infoTransfers: [{ from: '林七娘', to: '顾清晏', content: '双面绣青雀爪下断针针脚记录工部河工回扣' }],
        buriedDetailKeywords: ['月白杭绸', '三朵未开杏花', '银丝密码表'],
      },
    ],
    [
      748,
      {
        eraDate: '永安三十六年八月十九',
        location: '江南大运河枫桥夜泊码头',
        userInput: '与江南水帮线人约定事急时沿运河夜渡脱身的船号灯信。',
        proseText: [
          '〔永安三十六年八月十九 · 江南大运河枫桥夜泊码头 · 雾夜〕',
          '运河夜雾厚重，水帮舵主阿九蹲在乌篷船头削着竹片，低声把江南紧急撤离的信号敲定下来。',
          '“真到走投无路那一夜，你去枫桥下第三座石拱桥墩旁，连敲三声慢竹梆再补两声急响。若河心驶来一艘船头高悬双盏红纱灯、船尾插枯芦苇的货船，那便是自家接应船；千万别上只挂单盏白灯的官船暗哨。”',
          '阿九抛来一枚生锈铁锚吊坠作登船凭据，撑篙悄然消失在雾里。',
        ].join('\n\n'),
        summary: '江南枫桥夜雾中，水帮舵主阿九与顾清晏定下运河夜渡脱身暗号：于第三座石拱桥墩敲三慢两急竹梆，认准船头双盏红纱灯加船尾枯芦苇货船，凭铁锚吊坠登船。',
        arcTag: '运河夜渡暗约',
        presentEntities: ['顾清晏'],
        mentionedEntities: ['阿九', '江南水帮'],
        keyActions: [{ actor: '阿九', target: '顾清晏', action: '交付铁锚吊坠并定下运河夜渡竹梆灯号', outcome: '确立江南水路紧急撤离通道' }],
        exactQuotes: [{ speaker: '阿九', quote: '三慢两急敲竹梆，认准船头双红纱灯、船尾插枯芦苇，切莫上单白灯暗哨！', context: '运河夜渡暗号' }],
        commitments: ['凭铁锚吊坠与三慢两急竹梆灯号在危急时启用运河夜渡撤离'],
        infoTransfers: [{ from: '阿九', to: '顾清晏', content: '单盏白灯船只实为官府暗哨' }],
        buriedDetailKeywords: ['三慢两急', '双盏红纱灯', '枯芦苇'],
      },
    ],

    // ==================== Group C: 4 条跨多轮事件因果链（11 回） ====================
    // Chain C1: 假银私铸案 (14 -> 248 -> 692)
    [
      14,
      {
        eraDate: '永安二十九年七月廿八',
        location: '松筠阁账房',
        userInput: '盘点本月书肆银箱，发现三锭成色发闷的官银。',
        proseText: [
          '〔永安二十九年七月廿八 · 松筠阁账房 · 晴〕',
          '算盘珠子脆响，老掌柜用火钳夹起三锭十两官银往青石墩上一磕，声响沉闷发哑。拿铁锉削开银底，里头竟灌了四成黑铅，表面却敲着逼真的“文州永安廿九”官炉戳记。',
          '账簿核对下来，这三锭铅心银子全是在七月廿五由恒丰粮行派人来结清历年账册印费时付的。顾清晏令掌柜单独封箱贴签，暗觉市面上已有人偷用官模私铸假银。',
        ].join('\n\n'),
        summary: '松筠阁账房盘点时发现三锭恒丰粮行结账付来的十两官银系灌入四成黑铅的假银，外敲逼真官炉戳记，疑为私铸假银大案端倪。',
        arcTag: '假银私铸案',
        presentEntities: ['顾清晏'],
        mentionedEntities: ['恒丰粮行'],
        keyActions: [{ actor: '顾清晏', action: '锉验发现三锭灌铅假官银并封存', outcome: '锁定来源为恒丰粮行结账银两' }],
        exactQuotes: [{ speaker: '老掌柜', quote: '外头戳记分毫不差，里头灌了四成黑铅，定是偷了官炉旧模！', context: '验银发现' }],
        commitments: ['追查恒丰粮行流出灌铅假银的铸模源头'],
        infoTransfers: [],
        buriedDetailKeywords: ['四成黑铅', '七月廿五'],
      },
    ],
    [
      248,
      {
        eraDate: '永安三十一年十一月初七',
        location: '城北瓦肆铁匠铺',
        userInput: '循着假银线索暗访城北瓦肆，打听失踪铸模匠人下落。',
        proseText: [
          '〔永安三十一年十一月初七 · 城北瓦肆铁匠铺 · 寒风〕',
          '铁匠铺炉火明灭，学徒小六子收了顾清晏二两碎银，怯生生透露原官铸局辞退的老匠人周铁手两个月前忽然阔绰起来，半夜常去恒丰粮行后院干私活。',
          '可就在十天前，周铁手惊慌失措跑来托小六子保管一只油纸包，说雇主起了杀心，随后连夜躲进了城东废砖窑。小六子吓得不敢拆包，只隔纸摸出里头是两块沉甸甸的铜印模子。',
        ].join('\n\n'),
        summary: '顾清晏在城北瓦肆铁匠铺查明原官铸局匠人周铁手曾替恒丰粮行秘密铸模，因察觉雇主欲灭口，留两块铜印模给学徒小六子后躲入城东废砖窑。',
        arcTag: '假银私铸案',
        presentEntities: ['顾清晏'],
        mentionedEntities: ['周铁手', '恒丰粮行'],
        keyActions: [{ actor: '小六子', target: '顾清晏', action: '交代周铁手藏身处及遗留铜模去向', outcome: '锁定城东废砖窑与铜印模关键物证' }],
        exactQuotes: [{ speaker: '小六子', quote: '周师傅说雇主起了杀心，把两块铜印模塞给我便躲去城东废砖窑了。', context: '铁匠铺问话' }],
        commitments: ['赶赴城东废砖窑寻周铁手并保全铜印模物证'],
        infoTransfers: [{ from: '小六子', to: '顾清晏', content: '周铁手替恒丰粮行私铸假银并留有铜模' }],
        buriedDetailKeywords: ['小六子', '城东废砖窑'],
      },
    ],
    [
      692,
      {
        eraDate: '永安三十五年十月廿六',
        location: '城东废砖窑破屋',
        userInput: '带纪铮连夜赶到城东废砖窑，救下遭追杀的匠人周铁手并录口供。',
        proseText: [
          '〔永安三十五年十月廿六 · 城东废砖窑破屋 · 暴雨〕',
          '暴雨倾盆，纪铮一枪挑飞灭口刺客的短刀，护住肩头中箭的周铁手。老匠人喘着粗气，从贴身棉袄夹层扯出半页带血指纹的工钱领条。',
          '周铁手死前挣扎着指认，背后真正操盘私铸铅银的是恒丰粮行大管事赵德福，每批假银成箱混进税银运往州库，换出来的真纹银全存在城西宝丰当铺地下暗库里，掌柜与赵德福是亲表姐妹。',
          '顾清晏收好血指印领条，命纪铮先将周铁手安葬，待时机成熟再连同铜模一举掀翻赵德福。',
        ].join('\n\n'),
        summary: '暴雨夜顾清晏与纪铮在城东废砖窑击退刺客，临终周铁手指认私铸假银主谋为恒丰粮行大管事赵德福，交出血指印领条并供出真纹银全藏在城西宝丰当铺地下暗库。',
        arcTag: '假银私铸案',
        presentEntities: ['顾清晏', '纪铮'],
        mentionedEntities: ['周铁手', '赵德福', '宝丰当铺'],
        keyActions: [{ actor: '周铁手', target: '顾清晏', action: '临终指认赵德福并交付血指印领条', outcome: '假银私铸案人证物证形成闭环' }],
        exactQuotes: [{ speaker: '周铁手', quote: '主谋就是赵德福，换出来的真纹银全锁在城西宝丰当铺地窖里！', context: '临终指认' }],
        commitments: ['择机亮出铜模与血指印领条彻查赵德福及宝丰当铺暗库'],
        infoTransfers: [{ from: '周铁手', to: '顾清晏', content: '赵德福借税银洗钱并将真银藏于宝丰当铺' }],
        buriedDetailKeywords: ['宝丰当铺', '血指印领条'],
      },
    ],

    // Chain C2: 书院茶桶投药案 (29 -> 362 -> 798)
    [
      29,
      {
        eraDate: '永安二十九年九月初二',
        location: '集英书院膳堂外',
        userInput: '月考前夕撞见杂役在甲班茶桶旁鬼祟逗留，当场截下可疑药包。',
        proseText: [
          '〔永安二十九年九月初二 · 集英书院膳堂外 · 晨雾〕',
          '天刚蒙蒙亮，纪铮去膳堂提热水，撞见新来的杂役阿福正往甲班专用茶桶里抖落一包灰白药粉。纪铮快步扣住其手腕，当场夺下残留半包药渣。',
          '阿福吓得浑身发抖，只哭喊是有人在后门塞给他五两银子，要他专挑甲班茶桶下泻药，好让纪铮和姜念之在策论月考时腹痛误场。',
        ].join('\n\n'),
        summary: '月考前夕纪铮在集英书院膳堂撞破杂役阿福往甲班茶桶投灰白药粉，当场截获半包药渣，阿福供称受陌生人五两银子指使害人误考。',
        arcTag: '书院投药案',
        presentEntities: ['纪铮'],
        mentionedEntities: ['姜念之', '阿福'],
        keyActions: [{ actor: '纪铮', action: '拦截膳堂投药杂役并扣下药渣', outcome: '阻止甲班月考中毒事故' }],
        exactQuotes: [{ speaker: '阿福', quote: '那人戴斗笠塞给我五两银子，专叫我往甲班茶桶倒这包粉。', context: '被擒供词' }],
        commitments: ['追查指使书院膳堂投药的幕后黑手'],
        infoTransfers: [],
        buriedDetailKeywords: ['阿福', '五两银子'],
      },
    ],
    [
      362,
      {
        eraDate: '永安三十二年七月初八',
        location: '城南仁心堂药柜前',
        userInput: '请沈医师检验先前集英书院截获的灰白药粉来历。',
        proseText: [
          '〔永安三十二年七月初八 · 城南仁心堂药柜前 · 晴〕',
          '沈医师捻起一点灰白粉末嗅了嗅，又蘸水滴在银针上，冷声道这并非寻常巴豆泻药，而是掺了番泻叶与少量醉仙桃花的混合散剂，服后非但腹绞，还会手腕发颤半日握不住笔。',
          '她翻出城中几家药铺配货簿对照，指出醉仙桃花在文州唯有西街“回春堂”有存货，且腊月前只批售过两包给一名穿青绸直裰的徐府管事。',
        ].join('\n\n'),
        summary: '沈医师化验书院投毒药渣，确认掺有令人手颤握不住笔的醉仙桃花，查出文州唯有西街回春堂有售且仅卖予徐府管事。',
        arcTag: '书院投药案',
        presentEntities: ['顾清晏', '沈医师'],
        mentionedEntities: ['徐府', '回春堂'],
        keyActions: [{ actor: '沈医师', target: '顾清晏', action: '验明药粉成分并追出回春堂买家线索', outcome: '线索指向徐府管事' }],
        exactQuotes: [{ speaker: '沈医师', quote: '掺了醉仙桃花，叫人手颤握不住笔，全城唯有西街回春堂曾卖给徐府管事。', context: '药渣化验结论' }],
        commitments: ['核查徐府管事购药与书院投药案的关联'],
        infoTransfers: [{ from: '沈医师', to: '顾清晏', content: '药粉含醉仙桃花，系西街回春堂售予徐府管事' }],
        buriedDetailKeywords: ['醉仙桃花', '回春堂'],
      },
    ],
    [
      798,
      {
        eraDate: '永安三十七年二月十四',
        location: '集英书院竹林石亭',
        userInput: '在书院竹林石亭就回春堂购药凭证当面质询徐轻灵。',
        proseText: [
          '〔永安三十七年二月十四 · 集英书院竹林石亭 · 细雨〕',
          '竹叶滴雨，顾清晏亮出回春堂账页抄本，徐轻灵脸色瞬间涨红又发白，猛地拍案矢口否认自己曾指使投药。',
          '僵持片刻后，徐轻灵咬牙道出实情：管事确是替她买的醉仙桃花，但原本是用来配治家中烈马蹄伤的麻药，后来被她堂兄徐轻舟偷走半包，想借月考把纪铮拉下甲班头名。徐轻灵当场折箭立誓，三日内亲自押堂兄到薛山长面前认罪领罚。',
        ].join('\n\n'),
        summary: '竹林石亭对质中，徐轻灵澄清醉仙桃花原治马蹄伤、系其堂兄徐轻舟盗用并策划书院月考投药，折箭立誓三日内亲押堂兄向薛展山长认罪。',
        arcTag: '书院投药案',
        presentEntities: ['顾清晏', '徐轻灵'],
        mentionedEntities: ['纪铮', '薛展', '徐轻舟'],
        keyActions: [{ actor: '徐轻灵', target: '顾清晏', action: '坦白堂兄徐轻舟盗药投毒真相', outcome: '立誓三日内押人向薛山长领罚' }],
        exactQuotes: [{ speaker: '徐轻灵', quote: '我徐轻灵再好胜也绝不使下三滥手段，是我堂兄徐轻舟偷了马药，三日内我亲押他去见山长！', context: '竹林对质' }],
        commitments: ['核验徐轻灵押送堂兄向薛山长认罪结果'],
        infoTransfers: [{ from: '徐轻灵', to: '顾清晏', content: '书院投药真凶为徐轻舟盗用马药' }],
        buriedDetailKeywords: ['徐轻舟', '马蹄伤'],
      },
    ],

    // Chain C3: 松筠阁失窃印版案 (22 -> 471)
    [
      22,
      {
        eraDate: '永安二十九年八月十六',
        location: '松筠阁库房',
        userInput: '发现松筠阁库房失窃一套《大安农政全书》精刻梨木印版。',
        proseText: [
          '〔永安二十九年八月十六 · 松筠阁库房 · 晴〕',
          '清点库房时，一整箱共四十块《大安农政全书》精刻梨木印版不翼而飞，门锁完好无损，唯有气窗铁栏被油绳锯断一根。',
          '顾清晏细看灰尘足迹，发现窃贼左脚鞋底沾着赤褐色桐油泥，且只偷走了农书核心插图版，显系同行书坊蓄意抢印牟利。',
        ].join('\n\n'),
        summary: '松筠阁库房遭窃，四十块《大安农政全书》精刻梨木印版失踪，现场气窗被锯断并留赤褐色桐油泥足迹，疑为同行抢印。',
        arcTag: '农书印版失窃案',
        presentEntities: ['顾清晏'],
        mentionedEntities: [],
        keyActions: [{ actor: '顾清晏', action: '勘查库房失窃现场', outcome: '锁定桐油泥足迹与同行抢印动机' }],
        exactQuotes: [],
        commitments: ['追查失窃的四十块《大安农政全书》梨木印版下落'],
        infoTransfers: [],
        buriedDetailKeywords: ['桐油泥', '四十块'],
      },
    ],
    [
      471,
      {
        eraDate: '永安三十三年十一月初九',
        location: '文州西市墨香坊后巷',
        userInput: '按桐油泥线索顺藤摸瓜，在墨香坊后巷截获盗版农书货车。',
        proseText: [
          '〔永安三十三年十一月初九 · 文州西市墨香坊后巷 · 阴〕',
          '清晨未开市，顾清晏带人堵住墨香坊后巷，掀开骡车油布，赫然露出三百册墨迹未干的盗印《大安农政全书》，插图边角赫然保留着顾氏刻工暗藏的微小梅花暗记。',
          '墨香坊东家当场瘫软求饶，连夜归还全部四十块梨木印版，并赔付白银四百两与城西纸行三年平价供纸契约。',
        ].join('\n\n'),
        summary: '顾清晏在西市墨香坊后巷截住盗印《大安农政全书》骡车，凭插图梅花暗记迫使对方归还四十块梨木印版并赔银四百两及城西纸行三年平价供纸契约。',
        arcTag: '农书印版失窃案',
        presentEntities: ['顾清晏'],
        mentionedEntities: ['墨香坊'],
        keyActions: [{ actor: '顾清晏', action: '截获盗印农书并迫使墨香坊赔付归还印版', outcome: '追回四十块印版并签下三年平价供纸契约' }],
        exactQuotes: [],
        commitments: ['督促墨香坊履约执行城西纸行三年平价供纸契约'],
        infoTransfers: [],
        buriedDetailKeywords: ['梅花暗记', '三年平价供纸'],
      },
    ],

    // Chain C4: 南境马帮调粮线 (38 -> 589 -> 864)
    [
      38,
      {
        eraDate: '永安二十九年九月廿八',
        location: '文州南门驿站',
        userInput: '替南境马帮女首领乌兰化解官卡刁难，结下一段互助香火情。',
        proseText: [
          '〔永安二十九年九月廿八 · 文州南门驿站 · 暮秋〕',
          '南门税卡吏员故意借口路引字迹模糊，扣下了南境马帮女首领乌兰运来的二十车药材与茶叶。顾清晏出面递上松筠阁商保印鉴，替她当场补办核验放行。',
          '乌兰爽朗大笑，从腰间解下一枚打磨得发亮的狼首银牌抛给顾清晏：“顾东家这份人情我乌兰记在账上，往后文州若逢粮荒盐急，凭此银牌往南境茶马道发信，我保你一路平价调货！”',
        ].join('\n\n'),
        summary: '顾清晏在南门驿站替南境马帮首领乌兰出面解围官卡刁难，获赠狼首银牌为信物，约定日后文州粮荒盐急时凭牌平价调货。',
        arcTag: '南境马帮调粮线',
        presentEntities: ['顾清晏'],
        mentionedEntities: ['乌兰', '南境马帮'],
        keyActions: [{ actor: '顾清晏', target: '乌兰', action: '担保解围官卡扣货', outcome: '获赠狼首银牌与平价调粮承诺' }],
        exactQuotes: [{ speaker: '乌兰', quote: '往后文州若逢粮荒盐急，凭此狼首银牌发信，我保你平价调货！', context: '南门驿站赠牌立约' }],
        commitments: ['保留乌兰狼首银牌作日后紧急调粮通道'],
        infoTransfers: [],
        buriedDetailKeywords: ['狼首银牌', '二十车'],
      },
    ],
    [
      589,
      {
        eraDate: '永安三十四年十月初四',
        location: '松筠阁后院偏房',
        userInput: '收到乌兰派人快马送来的密信，预警邻州粮商哄抬米价。',
        proseText: [
          '〔永安三十四年十月初四 · 松筠阁后院偏房 · 寒露〕',
          '南境马帮信使风尘仆仆递进一只蜡封竹筒，展开竟是乌兰亲笔急信。信中直言邻州几家大粮商已暗中联合囤积新稻，打算在冬月前把文州米价哄抬四成以上。',
          '乌兰在信尾豪气写道：“只要顾东家点头并亮出狼首银牌，八月中旬我手下六十匹驮马直发平价新米入文州，绝不叫那帮黑心粮贩拿捏住百姓喉咙。”',
        ].join('\n\n'),
        summary: '南境马帮首领乌兰快马密信预警邻州粮商欲哄抬米价四成，主动提出只要顾清晏点头即可调拨六十匹驮马直运平价新米入文州。',
        arcTag: '南境马帮调粮线',
        presentEntities: ['顾清晏'],
        mentionedEntities: ['乌兰', '南境马帮'],
        keyActions: [{ actor: '乌兰', target: '顾清晏', action: '密信预警粮商哄抬米价并主动提供运力', outcome: '顾清晏握有六十匹驮马平价调粮后手' }],
        exactQuotes: [{ speaker: '乌兰', quote: '只要顾东家点头，八月中旬六十匹驮马直发平价新米入文州。', context: '急信内容' }],
        commitments: ['决定是否启调南境马帮六十匹驮马平抑米价'],
        infoTransfers: [{ from: '乌兰', to: '顾清晏', content: '邻州粮商欲哄抬米价四成' }],
        buriedDetailKeywords: ['六十匹驮马', '哄抬四成'],
      },
    ],
    [
      864,
      {
        eraDate: '永安三十七年十月十二',
        location: '文州南郊驿亭',
        userInput: '接见乌兰副手阿木，核定秋粮入关通关文书与边界交接暗语。',
        proseText: [
          '〔永安三十七年十月十二 · 文州南郊驿亭 · 霜降〕',
          '乌兰的副手阿木策马赶到南郊驿亭，呈上已盖好两州行商保印的三十车秋粮通关文书，约定十日后子时在青溪古道石碑旁分批交卸。',
          '阿木按着腰刀补了一句：“山道夜里土匪和粮商眼线都多，接货队伍须在车辕绑白麻绳，对口令问‘北风催雪否’，回‘银狼饮雪归’，对不上字一粒米也不放行。”',
        ].join('\n\n'),
        summary: '乌兰副手阿木在南郊驿亭送来三十车秋粮通关文书，定于青溪古道石碑交接，车辕绑白麻绳并对口令“北风催雪否 / 银狼饮雪归”。',
        arcTag: '南境马帮调粮线',
        presentEntities: ['顾清晏'],
        mentionedEntities: ['乌兰', '阿木', '南境马帮'],
        keyActions: [{ actor: '阿木', target: '顾清晏', action: '交付秋粮通关文书并定下边界交接口令', outcome: '打通青溪古道夜运平价秋粮最后一环' }],
        exactQuotes: [{ speaker: '阿木', quote: '问“北风催雪否”，回“银狼饮雪归”，对不上字一粒米也不放行。', context: '边界交接暗语' }],
        commitments: ['十日后子时于青溪古道石碑凭白麻绳及暗语接收三十车秋粮'],
        infoTransfers: [{ from: '阿木', to: '顾清晏', content: '青溪古道夜运秋粮暗语为“银狼饮雪归”' }],
        buriedDetailKeywords: ['白麻绳', '银狼饮雪归', '青溪古道'],
      },
    ],
  ]);
}

/**
 * 构建 34 道高难评测查询（含 6 道地狱级多意图复合题 + 10 道纯闲聊/伪闲聊负例）
 */
export function buildP5BenchmarkQueries(): P5BenchmarkQuery[] {
  return [
    // ==================== 1. Direct 直接回溯 (4) ====================
    {
      id: 'D1',
      category: 'direct',
      label: '直接回溯·远古第5回梧桐巷青铜竹节符暗号',
      location: '顾氏别业书房',
      userInput: '今晚准备去城西旧谷仓取林氏黑账，我再核一遍当年梧桐巷南姊给的青铜竹节符接头暗号与守门规矩。',
      recentTurnsContext: [{ userInput: '整理夜行装备', proseTail: '灯影摇曳，顾清晏从盒底取出那半枚冰凉的青铜竹节符。' }],
      prevPresentEntities: ['顾清晏', '纪铮'],
      goldTurnIndices: [5],
      minPoolDepth: 200,
      fineDetailNeedles: ['霜降徽墨几何', '三钱半松烟', '左耳缺', '第三根杉木梁'],
    },
    {
      id: 'D2',
      category: 'direct',
      label: '直接回溯·第19回集英书院秋闱泄题纸角暗戳',
      location: '集英书院山长室外',
      userInput: '复试在即，我去见薛展山长，重提先前在藏书阁后院交给他查验的那份疑似秋闱泄题策论和纸角印记。',
      recentTurnsContext: [{ userInput: '步行去集英书院', proseTail: '秋风卷过照壁，书院复试榜单刚刚张贴出来。' }],
      prevPresentEntities: ['顾清晏', '薛展'],
      goldTurnIndices: [19],
      minPoolDepth: 200,
      fineDetailNeedles: ['九月复试', '碧潭坊', '第四卷'],
    },
    {
      id: 'D3',
      category: 'direct',
      label: '直接回溯·第41回仁心堂避毒丸尾款与禁忌',
      location: '城南仁心堂',
      userInput: '我带着三百两尾款和川贝母去仁心堂见沈医师，顺便复核上次买的那盒白玉避毒丸服法禁忌。',
      recentTurnsContext: [{ userInput: '清点药材与银票', proseTail: '车夫把两包蜀地川贝母搬上马车，径直驶往城南。' }],
      prevPresentEntities: ['顾清晏', '沈医师'],
      goldTurnIndices: [41],
      minPoolDepth: 200,
      fineDetailNeedles: ['三百两', '乌头寒麻', '浓茶', '折枝梅'],
    },
    {
      id: 'D4',
      category: 'direct',
      label: '直接回溯·第312回通判署北仓霉粮七百石交易',
      location: '文州通判署',
      userInput: '户部清查官快到文州了，我复盘一下陆荷在通判署透露的北仓三号囤霉粮亏空数字和她开出的炭票交换条件。',
      recentTurnsContext: [{ userInput: '拆看官府告示', proseTail: '街口贴出户部巡查使即将抵境的公文。' }],
      prevPresentEntities: ['顾清晏', '陆荷'],
      goldTurnIndices: [312],
      minPoolDepth: 500,
      fineDetailNeedles: ['七百石', '官窑', '石灰掺砂', '三号囤'],
    },

    // ==================== 2. Alias / Pronoun 别称与纯代词 (5) ====================
    {
      id: 'A1',
      category: 'alias_pronoun',
      label: '代词+别称·那位书斋女掌柜雨夜交付的半截铜器',
      location: '顾氏别业书房',
      userInput: '她先前雨夜在巷子后门塞给我的那半截铜器，到底约着怎么敲门对口令？别等会儿弄错了吃闭门羹。',
      recentTurnsContext: [
        { userInput: '派人去篱南斋问候南姊', proseTail: '小厮回禀说篱南斋女掌柜南姊今日闭门谢客，只托人传话提醒东家莫忘城西旧事。' },
      ],
      prevPresentEntities: ['顾清晏', '南姊'],
      goldTurnIndices: [5],
      minPoolDepth: 200,
      fineDetailNeedles: ['霜降徽墨几何', '三钱半松烟', '左耳缺'],
    },
    {
      id: 'A2',
      category: 'alias_pronoun',
      label: '别称+代词·瘸腿老船工留下的水路线索与蓝灯暗记',
      location: '白鹭渡口',
      userInput: '那位右腿有旧伤的老船头上次塞给我块刻杠木牌，说水路哪天有人借糟糠掩护过货，还约了在哪儿见灯接头来着？',
      recentTurnsContext: [
        { userInput: '傍晚巡视白鹭渡码头', proseTail: '江雾渐起，渡口栈桥空无一人，只听见陈伯茅棚那边飘来几声咳嗽。' },
      ],
      prevPresentEntities: ['顾清晏', '陈伯'],
      goldTurnIndices: [26],
      minPoolDepth: 200,
      fineDetailNeedles: ['白露封坛', '青色水獭', '蓝布'],
    },
    {
      id: 'A3',
      category: 'alias_pronoun',
      label: '纯代词·他雪夜喝茶红着眼眶托付的城西地契',
      location: '文州牙行外',
      userInput: '刚听牙行经纪说有人要低价典当城西一片大园子，我想起他去年下雪喝茶时托付我的那桩家事——那份契书到底被藏在哪儿了？',
      recentTurnsContext: [
        { userInput: '在茶楼偶遇陆二公子', proseTail: '陆嘉羽隔街向我微微颔首，神色比往日更显忧郁，似乎家中近来又有风波。' },
      ],
      prevPresentEntities: ['顾清晏', '陆嘉羽'],
      goldTurnIndices: [53],
      minPoolDepth: 200,
      fineDetailNeedles: ['城西桑园', '紫檀拔步床', '红珊瑚'],
    },
    {
      id: 'A4',
      category: 'alias_pronoun',
      label: '纯代词·他练完枪在西院立誓的京城院名',
      location: '顾氏别业灯下',
      userInput: '我笑着拿毛笔戳他手背：“你春天在西院立过誓，说以后去京里哪怕先租也要住进去的那处院子，牌匾三个字你还记不记得？”',
      recentTurnsContext: [
        { userInput: '灯下替纪铮整理赴京书箱', proseTail: '纪铮把擦亮的枪头裹进油布，抬头撞上我促狭的目光。' },
      ],
      prevPresentEntities: ['顾清晏', '纪铮'],
      goldTurnIndices: [78],
      minPoolDepth: 200,
      fineDetailNeedles: ['晏雪居', '槐花胡同', '八百两'],
    },
    {
      id: 'A5',
      category: 'alias_pronoun',
      label: '纯代词·那位旧书摊微服故人塞给我的脱身去处',
      location: '京城宅邸书房',
      userInput: '外头刚传来梁秋实调阅旧卷的风声，我摸出袖里那半块云雷纹旧玉，回忆他当初在书摊压在我手背下时交代的出城退路和接应僧人。',
      recentTurnsContext: [
        { userInput: '收到李灼府上转来的急讯', proseTail: '信纸上只有寥寥四字：旧卷已动，速备退路。落款是李灼私印。' },
      ],
      prevPresentEntities: ['顾清晏', '李灼'],
      goldTurnIndices: [624],
      minPoolDepth: 1000,
      fineDetailNeedles: ['广济寺', '独臂老僧', '云雷纹'],
    },

    // ==================== 3. Zero-Overlap Metaphor / Code 无共词隐喻 (5) ====================
    {
      id: 'M1',
      category: 'metaphor_code',
      label: '无共词隐喻·烧砖荒屋启封旧酿见蓝光灯火',
      location: '文州西门外',
      userInput: '眼看十月初八黄昏将近，那坛封了口的陈酿该去城外烧砖的荒屋启封了，见着蓝光灯火该怎么搭话来着？',
      recentTurnsContext: [{ userInput: '换上深色披风出西门', proseTail: '夕阳沉进远山，西郊荒坡上隐约闪出一星偏蓝的微光。' }],
      prevPresentEntities: ['顾清晏'],
      goldTurnIndices: [26],
      minPoolDepth: 200,
      fineDetailNeedles: ['白露封坛', '蓝布'],
    },
    {
      id: 'M2',
      category: 'metaphor_code',
      label: '无共词隐喻·往古庙老树窟窿投带蜡小果子约山林眼线',
      location: '文州城中',
      userInput: '黑风口最近动静不对，我想再约那个退隐的山林眼线碰面，先前说好往庙旁老树窟窿里放什么带蜡的小果子当信物？',
      recentTurnsContext: [{ userInput: '展开旧画轴细看山势', proseTail: '画上枯松笔触苍劲，右下角松针夹层已被重新封好。' }],
      prevPresentEntities: ['顾清晏'],
      goldTurnIndices: [34],
      minPoolDepth: 200,
      fineDetailNeedles: ['红蜡', '核桃', '第三棵槐树'],
    },
    {
      id: 'M3',
      category: 'metaphor_code',
      label: '无共词隐喻·邻县田地干裂并非天灾而是上游堵了活水',
      location: '松筠阁书房',
      userInput: '凤山那边收成惨淡，可我记得先前歇脚听乡下苦主说过根本不是老天不下雨，是谁在上游水潭拐弯处动手脚堵了活水？',
      recentTurnsContext: [{ userInput: '翻看各县粮价月报', proseTail: '唯独凤山一县谷价陡涨，官府报灾折子上却只字未提水利纠纷。' }],
      prevPresentEntities: ['顾清晏', '纪铮'],
      goldTurnIndices: [85],
      minPoolDepth: 200,
      fineDetailNeedles: ['青龙潭上游三里', '二百贯'],
    },
    {
      id: 'M4',
      category: 'metaphor_code',
      label: '无共词隐喻·听茶馆说书曲目辨省城风向',
      location: '文州城南茶肆',
      userInput: '醒木一拍，台上说书先生清嗓开腔。我屏息听着今日换了哪出戏码——先前送去省城那份隐字书信，到底约定讲哪出戏才算上峰肯出手？',
      recentTurnsContext: [{ userInput: '戴帷帽坐进茶肆二楼角落', proseTail: '算算日子，离当时托驿卒送出那本带茶渍的书已过去十余日。' }],
      prevPresentEntities: ['顾清晏'],
      goldTurnIndices: [104],
      minPoolDepth: 200,
      fineDetailNeedles: ['青天断玉佩', '寒江独钓', '米汤'],
    },
    {
      id: 'M5',
      category: 'metaphor_code',
      label: '无共词隐喻·雾夜河边敲竹节辨双红灯避官哨',
      location: '江南运河河岸',
      userInput: '城里搜捕令已经贴满码头，我摸黑溜到石拱桥墩下，回想水路逃生那晚说好的竹子敲击节奏，还有河心哪一种挂灯货船才是自己人？',
      recentTurnsContext: [{ userInput: '攥紧袖中生锈铁锚吊坠', proseTail: '大雾漫过枫桥水面，远处隐约飘来几盏忽明忽暗的船灯。' }],
      prevPresentEntities: ['顾清晏'],
      goldTurnIndices: [748],
      minPoolDepth: 1000,
      fineDetailNeedles: ['三慢两急', '双盏红纱灯', '枯芦苇'],
    },

    // ==================== 4. Multi-Turn Causal Chains 跨多轮因果链 (4 条 = 11 回) ====================
    {
      id: 'C1',
      category: 'causal_chain',
      label: '千轮因果链·灌铅假银私铸案全链（14→248→692）',
      location: '顾氏别业书房',
      userInput: '我要把恒丰粮行赵德福私铸铅心假银这桩大案从头到尾写成铁案呈文：最初账房怎么验出假银、瓦肆小六子手里的铜印模、以及周铁手临终供出的藏银地窖全得串起来。',
      recentTurnsContext: [{ userInput: '铺开宣纸研墨起草弹劾呈文', proseTail: '案头并排放着那三锭锉开见铅的银锭与半页血指印领条。' }],
      prevPresentEntities: ['顾清晏', '纪铮'],
      goldTurnIndices: [14, 248, 692],
      minPoolDepth: 1000,
      fineDetailNeedles: ['四成黑铅', '小六子', '宝丰当铺'],
    },
    {
      id: 'C2',
      category: 'causal_chain',
      label: '千轮因果链·书院月考茶桶投药案全链（29→362→798）',
      location: '集英书院议事堂',
      userInput: '薛山长召见我们复盘集英书院甲班茶桶下药风波，从当初抓到投药杂役、沈医师化验出稀罕药材来源，到后来竹林质询徐轻灵查出真正偷药凶手，逐一还原。',
      recentTurnsContext: [{ userInput: '随纪铮步入书院议事堂', proseTail: '薛展面色凝重，案上摆着当年封存的药包证物。' }],
      prevPresentEntities: ['顾清晏', '纪铮', '薛展'],
      goldTurnIndices: [29, 362, 798],
      minPoolDepth: 1000,
      fineDetailNeedles: ['阿福', '醉仙桃花', '徐轻舟'],
    },
    {
      id: 'C3',
      category: 'causal_chain',
      label: '跨百轮因果链·农书印版失窃与墨香坊截车索赔（22→471）',
      location: '松筠阁账房',
      userInput: '年底核算书肆印务契约，顺手复盘一下《大安农政全书》梨木印版从库房被盗、靠足迹破案到墨香坊后巷截车并签下赔偿纸约的整件事。',
      recentTurnsContext: [{ userInput: '翻阅松筠阁年终契约匣', proseTail: '最底层压着一纸墨香坊画押的供纸文书。' }],
      prevPresentEntities: ['顾清晏'],
      goldTurnIndices: [22, 471],
      minPoolDepth: 500,
      fineDetailNeedles: ['桐油泥', '梅花暗记', '三年平价供纸'],
    },
    {
      id: 'C4',
      category: 'causal_chain',
      label: '千轮因果链·南境马帮旧恩与秋粮夜运交接（38→589→864）',
      location: '顾氏别业正厅',
      userInput: '眼看粮价蠢蠢欲动，我打算彻底启用乌兰那条南境线——先串一遍当初南门驿站结下的银牌交情、她急信答应调拨多少运力，以及副手阿木送来的通关文书与青溪古道夜运口令。',
      recentTurnsContext: [{ userInput: '取出那枚狼首银牌放在茶几上', proseTail: '银牌在烛光下泛着微冷光泽，纪铮问道：“真要今夜去青溪古道接粮？”' }],
      prevPresentEntities: ['顾清晏', '纪铮'],
      goldTurnIndices: [38, 589, 864],
      minPoolDepth: 1000,
      fineDetailNeedles: ['狼首银牌', '六十匹驮马', '银狼饮雪归'],
    },

    // ==================== 5. Multi-Intent Compound 地狱级多意图复合提问 (6 题，专验 Query Rewrite 拆子查询 + Reranker 宽漏斗) ====================
    {
      id: 'MI1',
      category: 'multi_intent',
      label: '多意图复合·双暗号并行（雨夜女掌柜铜器口令 + 老船头废窑蓝灯暗记）',
      location: '顾氏别业书房',
      userInput: '今夜得把两桩陈年暗线一并核死：先核对她当年雨夜在巷子后门给我的半截铜器怎么敲门对口令，再查查瘸腿老船头约在城外烧砖废窑见蓝灯该喊哪句暗记。',
      recentTurnsContext: [{ userInput: '关紧书房门窗铺开文州夜行图', proseTail: '桌角并排压着半枚青铜竹节符和一截刻着三杠的柳木水牌，南姊与陈伯的两条旧线今夜必须同时收口。' }],
      prevPresentEntities: ['顾清晏', '南姊', '陈伯'],
      goldTurnIndices: [5, 26],
      minPoolDepth: 200,
    },
    {
      id: 'MI2',
      category: 'multi_intent',
      label: '多意图复合·三线并行（仁心堂药盒尾款 + 北仓炭票条件 + 城隍庙红蜡果子）',
      location: '松筠阁秘室',
      userInput: '离文州前我要把三桩毫无干系的旧账一起清点清楚：仁心堂白玉药盒避毒丸欠多少尾款和服药禁忌、陆荷在通判署开出的北仓霉粮交换条件，外加城隍庙老树洞塞带蜡果子约山林探子的规矩。',
      recentTurnsContext: [{ userInput: '摊开随身账簿逐项核销', proseTail: '烛火微摇，清单上并排写着药铺、官仓与城隍庙三处毫不相干的旧事。' }],
      prevPresentEntities: ['顾清晏', '沈医师', '陆荷'],
      goldTurnIndices: [41, 312, 34],
      minPoolDepth: 500,
    },
    {
      id: 'MI3',
      category: 'multi_intent',
      label: '多意图复合·隐喻+纯代词双远距（省城说书曲目信号 + 纪铮京城老蜡梅院名）',
      location: '顾氏别业廊下',
      userInput: '赴京前夜我靠在他肩头轻声问两件事：一则先前夹在书页送去省城的隐字密信，到底说好茶肆讲哪出戏算按察使司肯出手；二则春天你在西院立誓去京里盘下的老蜡梅小院，匾额三个字可别忘了。',
      recentTurnsContext: [{ userInput: '与纪铮并肩站在秋风廊下清点赴京行囊', proseTail: '纪铮微笑握紧我的手，说文州旧案与京城新家都该心里有数。' }],
      prevPresentEntities: ['顾清晏', '纪铮'],
      goldTurnIndices: [104, 78],
      minPoolDepth: 200,
    },
    {
      id: 'MI4',
      category: 'multi_intent',
      label: '多意图复合·双大案并查（假银私铸案 + 书院投药案关键人证）',
      location: '京城大理寺侧厅',
      userInput: '如今要把文州两桩旧案一并上呈：一桩是恒丰粮行赵德福灌铅假银案里周铁手临终供出真银藏在哪座当铺、铜印模落在谁手里；另一桩是集英书院茶桶下药里沈医师验出什么毒、最后谁才是盗药真凶。',
      recentTurnsContext: [{ userInput: '整理跨年陈案卷宗准备面呈上峰', proseTail: '卷宗袋分装两叠，一叠系银锭铅渣，一叠封着干枯药粉。' }],
      prevPresentEntities: ['顾清晏', '纪铮', '沈医师'],
      goldTurnIndices: [248, 692, 362, 798],
      minPoolDepth: 1000,
    },
    {
      id: 'MI5',
      category: 'multi_intent',
      label: '多意图复合·江南资金+南境运力双线调度（沈微钱庄口令 + 乌兰驮马与交接暗语）',
      location: '京城宅邸密室',
      userInput: '江南钱脉和南境粮道今晚要同时启动：先核准浙东沈微沉香木匣密契里去姑苏钱庄支取三千两现银的口令与干股比例，再核乌兰密信答应调多少驮马以及阿木定下的青溪古道夜运对答暗语。',
      recentTurnsContext: [{ userInput: '将鱼纹玉扣与狼首银牌并排放上沙盘', proseTail: '烛影下两枚信物分别指向姑苏钱庄与南境古道。' }],
      prevPresentEntities: ['顾清晏', '沈微'],
      goldTurnIndices: [418, 589, 864],
      minPoolDepth: 1000,
    },
    {
      id: 'MI6',
      category: 'multi_intent',
      label: '多意图复合·京城取账+江南撤退双暗语（西市绣庄双面绣暗号 + 运河夜渡竹梆灯号）',
      location: '京城西市茶楼雅间',
      userInput: '京里风声骤紧，我得同时备好反击证据和退路：明天去锦云绣庄挑绸缎取工部贿银密码表要报哪句绣样暗语？万一事败逃去江南，枫桥夜渡敲几声竹梆、认什么颜色船灯才不会误上官哨？',
      recentTurnsContext: [{ userInput: '合上密报暗自推演两套预案', proseTail: '袖中压着铁锚吊坠，桌上放着半截月白杭绸样布。' }],
      prevPresentEntities: ['顾清晏'],
      goldTurnIndices: [512, 748],
      minPoolDepth: 1000,
    },

    // ==================== 6. Negative Idle & Hard Pseudo-Idle Traps 负例防误召 (10 题 = 29.4%) ====================
    {
      id: 'N1',
      category: 'idle_negative',
      label: '纯闲聊·泡龙井看闲书歇歇',
      location: '顾氏别业书房',
      userInput: '今天院里桂花落了一地，我懒得管外头那些琐事，只想泡一壶新焙的龙井茶，安静看半本闲书歇歇。',
      recentTurnsContext: [{ userInput: '推开窗透气', proseTail: '午后日头暖融融照在廊檐上，院中安静得只听见雀鸟扑棱。' }],
      prevPresentEntities: ['顾清晏'],
      goldTurnIndices: [],
      minPoolDepth: 200,
    },
    {
      id: 'N2',
      category: 'idle_negative',
      label: '纯闲聊·试穿新裁过冬棉袍',
      location: '顾氏别业东厢',
      userInput: '裁缝刚送来两件新做的青灰夹棉长袍，我拉着纪铮在镜前试穿看看肩线合不合身。',
      recentTurnsContext: [{ userInput: '拆开成衣包袱', proseTail: '窗外微寒，屋里炭盆烧得暖烘烘的。' }],
      prevPresentEntities: ['顾清晏', '纪铮'],
      goldTurnIndices: [],
      minPoolDepth: 200,
    },
    {
      id: 'N3',
      category: 'idle_negative',
      label: '纯闲聊·在廊下逗狸花猫晒太阳',
      location: '顾氏别业廊下',
      userInput: '晌午没事做，我拿一根狗尾巴草在台阶上逗那只打盹的狸花猫，顺便晒晒太阳发呆。',
      recentTurnsContext: [{ userInput: '用完午膳出门消食', proseTail: '狸花猫蜷在石凳上呼噜直响，尾巴一甩一甩。' }],
      prevPresentEntities: ['顾清晏'],
      goldTurnIndices: [],
      minPoolDepth: 200,
    },
    {
      id: 'N4',
      category: 'idle_negative',
      label: '纯闲聊·晚间选宵夜点心吃桂花糖藕',
      location: '顾氏别业饭厅',
      userInput: '今晚不想吃油腻大菜，让厨房温一碟桂花糖藕配清粥咸菜就行，早点吃完早点睡。',
      recentTurnsContext: [{ userInput: '暮色时分唤厨娘商议晚膳', proseTail: '厨娘站在门帘外笑盈盈问今夜想吃些什么清淡小菜。' }],
      prevPresentEntities: ['顾清晏'],
      goldTurnIndices: [],
      minPoolDepth: 200,
    },
    {
      id: 'N5',
      category: 'idle_negative',
      label: '纯闲聊·听雨临摹颜体字帖',
      location: '顾氏别业书房',
      userInput: '外头淅淅沥沥下着小雨，我磨好新墨铺开毛边纸，单纯临摹两张颜真卿字帖练练手感。',
      recentTurnsContext: [{ userInput: '洗净笔洗换清水', proseTail: '雨气微凉，满室都是清淡墨香。' }],
      prevPresentEntities: ['顾清晏'],
      goldTurnIndices: [],
      minPoolDepth: 200,
    },
    {
      id: 'N6',
      category: 'idle_negative',
      label: '纯闲聊·修剪院中花木枯枝',
      location: '顾氏别业庭院',
      userInput: '拿着小剪刀绕着院墙转一圈，把几盆盆景和墙角花枝上干枯的叶片剪干净。',
      recentTurnsContext: [{ userInput: '晨起在院里散步', proseTail: '晨露还挂在枝头，空气清冽宜人。' }],
      prevPresentEntities: ['顾清晏'],
      goldTurnIndices: [],
      minPoolDepth: 200,
    },
    {
      id: 'N7',
      category: 'idle_negative',
      label: '纯闲聊·与纪铮手谈两局闲棋',
      location: '顾氏别业偏厅',
      userInput: '难得旬休清闲，我摆开棋盘跟纪铮手谈两局消磨下午时光，谁输谁去煮一壶热梨汤。',
      recentTurnsContext: [{ userInput: '从柜里取出木棋奁', proseTail: '纪铮含笑坐下，先执黑子落于星位。' }],
      prevPresentEntities: ['顾清晏', '纪铮'],
      goldTurnIndices: [],
      minPoolDepth: 200,
    },
    {
      id: 'N8',
      category: 'idle_negative',
      label: '高迷惑伪闲聊·路过通判署外街口买糖炒栗子',
      location: '通判署外街口',
      userInput: '路过通判署外街口闻见炭火甜香，顺手买了半斤刚出锅的热糖炒栗子边走边剥着吃，今天不办任何公干。',
      recentTurnsContext: [{ userInput: '午后沿西街闲逛散心', proseTail: '街边小贩吆喝声此起彼伏，微风裹着焦糖栗子香。' }],
      prevPresentEntities: ['顾清晏'],
      goldTurnIndices: [],
      minPoolDepth: 200,
      hardNegativeNote: '含高频地点“通判署”但纯当下吃零食，不应误召北仓案',
    },
    {
      id: 'N9',
      category: 'idle_negative',
      label: '高迷惑伪闲聊·松筠阁檐下躲阵雨看街景',
      location: '松筠阁门口',
      userInput: '忽然落下阵太阳雨，我懒得进内堂查账，干脆靠在松筠阁檐下看街上行人匆忙撑伞，顺手接了半捧檐水洗手。',
      recentTurnsContext: [{ userInput: '午后走出书肆透口气', proseTail: '青石街面冒起薄薄水汽，雨点不大却颇凉爽。' }],
      prevPresentEntities: ['顾清晏'],
      goldTurnIndices: [],
      minPoolDepth: 200,
      hardNegativeNote: '含“松筠阁/查账/雨”等高频字眼但明确拒绝公干',
    },
    {
      id: 'N10',
      category: 'idle_negative',
      label: '高迷惑伪闲聊·遇南姊只夸今年明前新茶香',
      location: '篱南斋小院',
      userInput: '撞见南姊正在石桌边晒新收的明前绿茶，我笑眯眯坐下只夸今年茶芽清香、顺便讨了两包带回去泡，半句正事旧账也不提。',
      recentTurnsContext: [{ userInput: '午后散步经过篱南斋门口', proseTail: '院里竹匾摊满青翠茶芽，阳光晒得暖洋洋的。' }],
      prevPresentEntities: ['顾清晏', '南姊'],
      goldTurnIndices: [],
      minPoolDepth: 200,
      hardNegativeNote: '核心人物“南姊”在场但明确纯当下聊新茶、绝口不提旧账',
    },
  ];
}

function padProseToTargetChars(baseProse: string, targetMinChars: number, loc: string, actors: string[], turnIndex: number): string {
  if (baseProse.length >= targetMinChars) return baseProse;
  const fillers = [
    `廊外风色渐深，${loc}一带人影稀疏。${actors[0] || '顾清晏'}搁下手里茶盏，顺着窗棂望向远处街巷的灯火，心里默默盘算着近来几桩差事的先后次序。`,
    `案头几页公文与私笺叠得整整齐齐，墨迹早干透了。旁侧铜炉里的沉香燃去半截，烟丝笔直向上，又在梁下被穿堂风轻轻吹散。`,
    `${actors.slice(0, 2).join('与') || '二人'}各自沉吟片刻，言语虽不紧不慢，彼此眼神交错间却都明白眼下局势牵一发而动全身，谁也容不得半步冒进。`,
    `不多时，外头小厮提着食盒轻步进来添了一壶滚水，退下时顺手掩紧了木格门。屋内顿时又归于静谧，只剩更鼓声隔着两条街隐约传来。`,
    `翻检旧册耗时颇久，页脚早已被前人摩挲得发毛。每一笔银粮出入与人事迁转背后，都牵连着州府乃至京中错综复杂的脉络，绝非一朝一夕可以彻底理清。`,
    `临近亥时，檐角垂下一线凉露。众人商议妥当次日各自应付的章程后不再多留，提灯穿廊而过，步履踏在青石板上发出清脆而沉稳的回响。`,
  ];
  let out = baseProse;
  let k = 0;
  while (out.length < targetMinChars) {
    const chunk = fillers[(turnIndex + k) % fillers.length];
    out += `\n\n${chunk}（第${turnIndex}回实景细节延展段#${k + 1}）`;
    k += 1;
  }
  return out;
}

/**
 * 判断该 turnIndex 是否落在 200 / 500 / 1000 三档切片的 L1 高清滑窗区间内
 * （覆盖 4→8 滑窗峰值 8 轮，确保 Token 曲线中 L1 窗口全部是真实 2800–3200 字正文体积！）
 */
function isInBenchmarkWindowSlice(turnIndex: number): boolean {
  return (
    (turnIndex >= 193 && turnIndex <= 200) ||
    (turnIndex >= 493 && turnIndex <= 500) ||
    (turnIndex >= 993 && turnIndex <= 1000)
  );
}

/**
 * Dataset A：纯程序化高混淆撞车千轮池（stress_synthetic）
 * - 刻意制造 12 类高密度强混淆近邻（480+ 条与 26 个埋点同人物/同地点/同主题的高度相似干扰项）
 * - 其余为多变常规推进回合
 */
export function buildStressSynthetic1000Turns(): P5TurnSpec[] {
  const planted = buildPlantedGoldTurns();
  const months = ['七月', '八月', '九月', '十月', '冬月', '腊月', '正月', '二月', '三月', '四月', '五月', '六月'];

  // 12 类高混淆近邻工厂（每类产生 40+ 条与埋点高度撞车的假阳性候选！）
  const hardNegativeFactories: Array<(n: number, idx: number, eraDate: string) => Omit<P5TurnSpec, 'turnIndex' | 'eraDate'>> = [
    // 0: 撞车南姊 / 梧桐巷 / 黑账 / 暗号 / 铜信物 (40+ 条!)
    (n, idx) => {
      const subTopics = [
        ['核对城东茶庄旧账与木牌编号', '梧桐巷茶室', '黄铜腰牌', '青石账匣'],
        ['商议书斋纸墨税银折耗与押运口令', '篱南斋后院', '青铜印戳', '徽墨税单'],
        ['密会传递北门粮行风声与雨夜接头暗号', '梧桐巷偏门', '油纸密信', '谷仓仓单'],
        ['排查林氏外围盐茶商号流水与门房记号', '城西茶肆二楼', '竹片筹码', '私印回执'],
      ];
      const t = subTopics[n % subTopics.length];
      return {
        location: t[1],
        userInput: `与南姊在${t[1]}密议${t[0]}（第${n + 1}次商讨）。`,
        proseText: `〔常规密议 · ${t[1]} · 夜雨〕\n雨夜灯昏，顾清晏在${t[1]}与南姊对坐核对${t[0]}。南姊亮出一枚${t[2]}核验${t[3]}，嘱咐近期街面耳目杂乱，寻常商号往来只需按常规章程签押，暂不涉及城西旧谷仓与林氏私印主账。二人言罢各自收起账册散去。`,
        summary: `顾清晏与南姊在${t[1]}密会${t[0]}，核验${t[2]}与${t[3]}（第${idx}回常规情报往来），叮嘱门房暗号按日常商规办理。`,
        presentEntities: ['顾清晏', '南姊'],
        mentionedEntities: ['林氏', '篱南斋'],
        keyActions: [{ actor: '南姊', target: '顾清晏', action: `核对${t[3]}`, outcome: '确认寻常商号流水无异常' }],
        exactQuotes: n % 3 === 0 ? [{ speaker: '南姊', quote: `这批${t[3]}按常例封存即可，不必动用旧密线。`, context: '常规商议' }] : [],
        commitments: n % 4 === 0 ? [`下月复核南姊转交的${t[3]}例行对账`] : [],
        infoTransfers: [],
      };
    },
    // 1: 撞车陆荷 / 通判署 / 粮仓 / 炭票 / 户部清查 (40+ 条!)
    (n, idx) => {
      const sub = [
        ['西仓冬麦入库损耗盘点', '文州通判署大堂', '仓曹报表'],
        ['商议城南官窑砖瓦采买与税契批条', '文州通判署偏厅', '砖瓦批文'],
        ['听陆荷汇报户部例行秋税催缴公文', '文州通判署书房', '税银回单'],
        ['核查邻县运粮车队过境路引与官仓存数', '通判署外耳房', '漕粮清单'],
      ][n % 4];
      return {
        location: sub[1],
        userInput: `赴${sub[1]}与陆荷核对${sub[0]}。`,
        proseText: `〔官署公干 · ${sub[1]} · 阴〕\n炭火微暖，陆荷翻开${sub[2]}与顾清晏逐项核对${sub[0]}（批次#${idx}）。账目虽有零星耗损却均在户部准许成数之内，陆荷签押备案后便送客，并未提及北仓三号囤霉变或官窑炭票私下交易。`,
        summary: `顾清晏赴${sub[1]}与陆荷例行处理${sub[0]}，核验${sub[2]}并按户部成例签押归档（第${idx}回常规公务）。`,
        presentEntities: ['顾清晏', '陆荷'],
        mentionedEntities: ['户部'],
        keyActions: [{ actor: '陆荷', target: '顾清晏', action: `复核${sub[2]}`, outcome: '按官府常例签押入库' }],
        exactQuotes: [],
        commitments: n % 5 === 0 ? [`月底汇总${sub[2]}报呈通判署`] : [],
        infoTransfers: [],
      };
    },
    // 2: 撞车假银 / 恒丰粮行 / 松筠阁账房 / 铁匠铺 / 当铺 (40+ 条!)
    (n, idx) => {
      const sub = [
        ['松筠阁账房清点碎银与铜钱折耗', '松筠阁账房', '恒丰粮行'],
        ['核对城北铁匠铺修缮农具与铁锁工钱', '城北瓦肆铁匠铺', '官铸局'],
        ['追查市面偶见的剪边旧碎银流通情况', '城西宝丰当铺外街', '宝丰当铺'],
        ['听赵德福派人送来常规粮行账册印制尾款', '松筠阁一楼', '赵德福'],
      ][n % 4];
      return {
        location: sub[1],
        userInput: `在${sub[1]}处理${sub[0]}。`,
        proseText: `〔商肆账务 · ${sub[1]} · 晴〕\n掌柜拨动算盘，逐锭复秤银两成色，确认本批货款系寻常纹银与碎银（流水#${idx}），仅几枚老钱边沿磨损，并无灌铅伪造或官模异常，记账入册后照常收讫。`,
        summary: `顾清晏在${sub[1]}例行办理${sub[0]}，复秤成色确认系寻常货款流转（涉及${sub[2]}日常账务，第${idx}回）。`,
        presentEntities: ['顾清晏'],
        mentionedEntities: [sub[2]],
        keyActions: [],
        exactQuotes: [],
        commitments: [],
        infoTransfers: [],
      };
    },
    // 3: 撞车集英书院 / 薛展 / 纪铮 / 徐轻灵 / 泄题 / 投药 (40+ 条!)
    (n, idx) => {
      const sub = [
        ['甲班策论旬考评卷与誊抄纸张采购', '集英书院藏书阁', ['顾清晏', '薛展']],
        ['书院膳堂换季清查米面茶水卫生', '集英书院膳堂', ['纪铮', '姜念之']],
        ['竹林石亭与徐轻灵切磋骑射策论胜负', '集英书院竹林石亭', ['顾清晏', '徐轻灵']],
        ['复核州学模拟试帖纸墨与书院藏书编目', '集英书院讲堂', ['顾清晏', '纪铮', '薛展']],
      ][n % 4];
      return {
        location: sub[1] as string,
        userInput: `在${sub[1]}参与${sub[0]}。`,
        proseText: `〔书院日常 · ${sub[1]} · 微风〕\n${(sub[2] as string[]).join('与')}在${sub[1]}例行处理${sub[0]}（第${idx}次院务）。卷面字迹工整、膳堂茶桶洁净，众人论学切磋半个时辰便各自回斋温书，未生风波。`,
        summary: `${(sub[2] as string[]).join('、')}于${sub[1]}办理${sub[0]}（第${idx}回书院常规课业与院务）。`,
        presentEntities: sub[2] as string[],
        mentionedEntities: ['集英书院'],
        keyActions: [],
        exactQuotes: [],
        commitments: [],
        infoTransfers: [],
      };
    },
    // 4: 撞车沈医师 / 仁心堂 / 药丸 / 毒理 / 回春堂 (40+ 条!)
    (n, idx) => {
      const sub = [
        ['抓几副换季安神汤与普通健脾丸', '城南仁心堂', '安神汤'],
        ['请沈医师核验商队带回的寻常当归川芎成色', '城南仁心堂内室', '当归药材'],
        ['路过西街回春堂打听冬日伤寒草药市价', '文州西街回春堂外', '伤寒草药'],
        ['与沈医师闲谈药膳配伍并结清日常诊金', '城南仁心堂药柜前', '药膳方子'],
      ][n % 4];
      return {
        location: sub[1],
        userInput: `前往${sub[1]}${sub[0]}。`,
        proseText: `〔医馆问诊 · ${sub[1]} · 多云〕\n药柜飘散淡淡草木苦香，沈医师称好${sub[2]}用牛皮纸包妥，嘱咐三碗水煎成一碗饭后温服（常规处方#${idx}）。诊金当场两清，并无涉毒异状或尾款字据。`,
        summary: `顾清晏赴${sub[1]}${sub[0]}，核验${sub[2]}并当场结清日常诊金（第${idx}回普通医馆往来）。`,
        presentEntities: ['顾清晏', '沈医师'],
        mentionedEntities: ['回春堂'],
        keyActions: [],
        exactQuotes: [],
        commitments: [],
        infoTransfers: [],
      };
    },
    // 5: 撞车陈伯 / 白鹭渡 / 废窑 / 盐船 / 运河夜渡 (40+ 条!)
    (n, idx) => {
      const sub = [
        ['巡查白鹭渡日常货船靠岸登记与渔灯检修', '白鹭渡码头', ['顾清晏', '陈伯']],
        ['途经西郊旧砖窑察看民夫烧制青砖进度', '文州西郊官道', ['顾清晏']],
        ['核对大运河枫桥段常规官盐驳船过闸记录', '江南大运河枫桥码头', ['顾清晏']],
        ['向老船工打听今秋江水涨落与芦苇荡航道深浅', '白鹭渡柳林岸边', ['顾清晏', '陈伯']],
      ][n % 4];
      return {
        location: sub[1] as string,
        userInput: `在${sub[1]}${sub[0]}。`,
        proseText: `〔水路巡行 · ${sub[1]} · 雾〕\n江风微潮，船工摇橹靠岸报上例行航道水情（记录#${idx}）。货船所载皆是常规米布青砖，过闸验讫无误，并未见异常灯号或私盐过驳。`,
        summary: `${(sub[2] as string[]).join('、')}在${sub[1]}${sub[0]}，核查普通货船水情无异（第${idx}回水路常态记录）。`,
        presentEntities: sub[2] as string[],
        mentionedEntities: ['恒丰粮行'],
        keyActions: [],
        exactQuotes: [],
        commitments: [],
        infoTransfers: [],
      };
    },
    // 6: 撞车纪铮 / 购宅 / 练枪 / 赴京 / 私约 (40+ 条!)
    (n, idx) => {
      const sub = [
        ['西院廊下同练枪法后商量整理京试书箱', '顾氏别业西院廊下'],
        ['灯下翻看京城舆图闲聊坊市茶肆风物', '顾氏别业灯下'],
        ['核算赴京盘缠路费与沿途驿馆车马预算', '顾氏别业书房'],
        ['院中赏花闲谈来年春闱衣裳与书斋陈设', '顾氏别业庭院'],
      ][n % 4];
      return {
        location: sub[1],
        userInput: `与纪铮在${sub[1]}${sub[0]}。`,
        proseText: `〔双人日常 · ${sub[1]} · 晴〕\n纪铮收枪拭汗，与顾清晏并肩坐在廊下${sub[0]}（第${idx}回温情日常）。两人随口议了几句京城米价炭价与路途车马安排，眉眼舒展，气氛安宁平和。`,
        summary: `顾清晏与纪铮在${sub[1]}${sub[0]}，闲话京试行装与沿途花销（第${idx}回日常相伴）。`,
        presentEntities: ['顾清晏', '纪铮'],
        mentionedEntities: [],
        keyActions: [],
        exactQuotes: [],
        commitments: [],
        infoTransfers: [],
      };
    },
    // 7: 撞车松筠阁印版 / 墨香坊 / 古玩画轴 / 密信茶肆 (40+ 条!)
    (n, idx) => {
      const sub = [
        ['检查松筠阁库房《诗经》常规木版防潮除虫', '松筠阁库房'],
        ['逛东市古玩摊顺手品评几幅前朝花鸟仿画', '文州东市古玩摊'],
        ['在城南茶肆听了一段寻常评书《三国演义》', '文州城南茶肆'],
        ['核验城西纸行送来的常规竹纸与墨香坊比价单', '文州书斋街'],
      ][n % 4];
      return {
        location: sub[1],
        userInput: `前往${sub[1]}${sub[0]}。`,
        proseText: `〔书肆市井 · ${sub[1]} · 晴〕\n墨香纸韵扑面而来，顾清晏在${sub[1]}${sub[0]}（第${idx}回常例）。伙计报上今月销量平稳，台上说书人讲得热火朝天，皆是寻常市井消遣，未见暗记异动。`,
        summary: `顾清晏在${sub[1]}${sub[0]}，例行打理书肆印务与市井听风（第${idx}回）。`,
        presentEntities: ['顾清晏'],
        mentionedEntities: ['墨香坊', '松筠阁'],
        keyActions: [],
        exactQuotes: [],
        commitments: [],
        infoTransfers: [],
      };
    },
    // 8: 撞车陆嘉羽 / 陆氏家产 / 望月楼 / 凤山水利 (40+ 条!)
    (n, idx) => {
      const sub = [
        ['望月楼与陆嘉羽品茶论琴闲聊城西园艺', '望月楼三层暖阁', ['顾清晏', '陆嘉羽']],
        ['途经凤山县茶棚打听今春官道修缮与稻种行情', '凤山县茶棚', ['顾清晏']],
        ['过问文州牙行寻常铺面租赁挂牌价目', '文州牙行外', ['顾清晏']],
        ['收到陆嘉羽转赠的新谱琴曲与桂花茶饼', '顾氏别业正厅', ['顾清晏', '陆嘉羽']],
      ][n % 4];
      return {
        location: sub[1] as string,
        userInput: `在${sub[1]}${sub[0]}。`,
        proseText: `〔闲谈行旅 · ${sub[1]} · 微风〕\n茶香袅袅，${(sub[2] as string[]).join('与')}在${sub[1]}${sub[0]}（记录#${idx}）。席间谈笑风生，仅涉琴谱时令与寻常行商价目，未及族中遗嘱或豪强截流冤情。`,
        summary: `${(sub[2] as string[]).join('、')}于${sub[1]}${sub[0]}，仅作寻常雅集与行情打探（第${idx}回）。`,
        presentEntities: sub[2] as string[],
        mentionedEntities: ['陆氏'],
        keyActions: [],
        exactQuotes: [],
        commitments: [],
        infoTransfers: [],
      };
    },
    // 9: 撞车南境马帮 / 乌兰 / 粮商米价 / 驿站 (40+ 条!)
    (n, idx) => {
      const sub = [
        ['核查南门驿站寻常商队茶马路引过关流水', '文州南门驿站'],
        ['翻阅邻州夏粮收成月报与米行常价单', '松筠阁账房'],
        ['托南境行商顺道捎回两箱干菌与滇红茶砖', '文州南郊驿亭'],
        ['核对青溪古道沿线驿卒换防与官道修补告示', '青溪古道口'],
      ][n % 4];
      return {
        location: sub[1],
        userInput: `在${sub[1]}${sub[0]}。`,
        proseText: `〔行商驿务 · ${sub[1]} · 晴〕\n驿站铃声清脆，顾清晏在${sub[1]}${sub[0]}（第${idx}次常查）。往来驮马车队证照齐全，米价虽随节气略有微浮但仍在平价之内。`,
        summary: `顾清晏于${sub[1]}${sub[0]}，确认寻常茶马商路与粮价平稳（第${idx}回）。`,
        presentEntities: ['顾清晏'],
        mentionedEntities: ['南境马帮'],
        keyActions: [],
        exactQuotes: [],
        commitments: [],
        infoTransfers: [],
      };
    },
    // 10: 撞车浙东沈微 / 江南盐茶 / 钱庄 / 西市绣庄 (40+ 条!)
    (n, idx) => {
      const sub = [
        ['赴沈园水榭与沈微品鉴新茶并议江南书局分销', '浙东沈园水榭', ['顾清晏', '沈微']],
        ['在姑苏永安钱庄办理常规汇票贴水结算', '姑苏永安钱庄', ['顾清晏']],
        ['进京城西市锦云绣庄定制两匹寻常官服补子绸料', '京城西市锦云绣庄', ['顾清晏']],
        ['核对江南漕运茶丝关税例行报单', '杭州商馆', ['顾清晏', '沈微']],
      ][n % 4];
      return {
        location: sub[1] as string,
        userInput: `在${sub[1]}${sub[0]}。`,
        proseText: `〔江南京华 · ${sub[1]} · 阴〕\n丝竹轻扬，${(sub[2] as string[]).join('与')}在${sub[1]}${sub[0]}（常规业务#${idx}）。汇票绸缎均走明面官账验讫，未涉任何秘密骑缝密契或针脚暗账。`,
        summary: `${(sub[2] as string[]).join('、')}在${sub[1]}${sub[0]}，处理常规明面商贸汇兑（第${idx}回）。`,
        presentEntities: sub[2] as string[],
        mentionedEntities: ['永安钱庄', '工部'],
        keyActions: [],
        exactQuotes: [],
        commitments: [],
        infoTransfers: [],
      };
    },
    // 11: 撞车京城李灼 / 梁秋实 / 琉璃厂 / 广济寺 (40+ 条!)
    (n, idx) => {
      const sub = [
        ['逛京城琉璃厂旧书摊淘两册前朝碑帖拓本', '京城琉璃厂旧书摊', ['顾清晏', '李灼']],
        ['朝房外听闻清稽使梁秋实核查各部日常考勤', '京城六部朝房外', ['顾清晏']],
        ['随众赴宣武门外广济寺上香听禅半日', '宣武门外广济寺', ['顾清晏']],
        ['在京城宅邸与李灼、谢灵玉对酌闲话翰林旧闻', '京城宅邸书房', ['顾清晏', '李灼', '谢灵玉']],
      ][n % 4];
      return {
        location: sub[1] as string,
        userInput: `在${sub[1]}${sub[0]}。`,
        proseText: `〔京城风物 · ${sub[1]} · 晴〕\n京师街巷车水马龙，${(sub[2] as string[]).join('与')}在${sub[1]}${sub[0]}（第${idx}回常态）。所见皆是日常礼佛淘书与同僚应酬，并无紧迫示警或暗线交接。`,
        summary: `${(sub[2] as string[]).join('、')}于${sub[1]}${sub[0]}，系京中日常交往与闲逛（第${idx}回）。`,
        presentEntities: sub[2] as string[],
        mentionedEntities: ['梁秋实'],
        keyActions: [],
        exactQuotes: [],
        commitments: [],
        infoTransfers: [],
      };
    },
  ];

  // 普通日常/推进回合模板（填补其余 ~494 回）
  const dailyLocs = ['顾氏别业正厅', '顾氏别业东厢', '方记点心铺', '城南河畔', '文州书斋街', '杭州西湖堤岸', '京城东市茶楼', '集英书院演武场'];
  const dailyActors = [['顾清晏', '顾景行', '柳知微'], ['顾清晏', '纪铮'], ['纪铮', '姜念之', '谢灵玉'], ['顾清晏', '宋玉卿'], ['顾清晏', '林惊鹤']];

  const turns: P5TurnSpec[] = [];
  let hnCounter = 0;

  for (let i = 1; i <= 1000; i += 1) {
    const yearNum = 29 + Math.floor((i - 1) / 110);
    const month = months[Math.floor((i - 1) / 9) % months.length];
    const day = ((i * 3) % 28) + 1;
    const eraDate = `永安${yearNum}年${month}第${day}日`;

    const p = planted.get(i);
    if (p) {
      const proseText = isInBenchmarkWindowSlice(i)
        ? padProseToTargetChars(p.proseText, 2900, p.location, p.presentEntities, i)
        : p.proseText;
      turns.push({ turnIndex: i, ...p, proseText });
      continue;
    }

    // 前 50% 均匀穿插 12 类高混淆近邻（保证 200 / 500 / 1000 三档切片全都有高强度撞车压力！）
    if (i % 2 === 1) {
      const factoryIdx = hnCounter % hardNegativeFactories.length;
      const serialInTheme = Math.floor(hnCounter / hardNegativeFactories.length);
      hnCounter += 1;
      const spec = hardNegativeFactories[factoryIdx](serialInTheme, i, eraDate);
      const proseText = isInBenchmarkWindowSlice(i)
        ? padProseToTargetChars(spec.proseText, 2900, spec.location, spec.presentEntities, i)
        : spec.proseText;
      turns.push({ turnIndex: i, eraDate, ...spec, proseText });
    } else {
      const loc = dailyLocs[i % dailyLocs.length];
      const actors = dailyActors[i % dailyActors.length];
      const baseProse = `〔日常推进 · ${loc} · 晴〕\n日影移过窗台，${actors.join('与')}在${loc}闲叙家常与季候换衣琐事（第${i}回）。案头茶点清淡，谈罢近期市井见闻与家宅修缮细务，各自归院歇息，一夜无话。`;
      const proseText = isInBenchmarkWindowSlice(i)
        ? padProseToTargetChars(baseProse, 2900, loc, actors, i)
        : baseProse;
      turns.push({
        turnIndex: i,
        eraDate,
        location: loc,
        userInput: `在${loc}与${actors.slice(1).join('、') || '家人'}料理日常琐务并歇息。`,
        proseText,
        summary: `${actors.join('、')}在${loc}料理家宅日常、品茶闲话市井见闻（第${i}回平稳过渡）。`,
        presentEntities: actors,
        mentionedEntities: [],
        keyActions: [],
        exactQuotes: [],
        commitments: [],
        infoTransfers: [],
      });
    }
  }

  return turns;
}

/**
 * Dataset B：叠加《姜大人》原著 416 章真实自然段落的千轮混合池（canon_hybrid）
 * - 只读读取 `原著/女尊：姜大人她只想升官/第N章 *.txt`（绝不修改原著文件！）
 * - 切分为 ~974 段真实场景文本，自动匹配真实 WorldPack 人物名、真实引号台词与自然语义摘要
 * - 26 个精写埋点落在完全相同的轮号，便于和 Dataset A 直接同题对照！
 */
export function buildCanonHybrid1000Turns(worldPackEntities: WorldPackEntity[]): P5TurnSpec[] {
  const planted = buildPlantedGoldTurns();
  const months = ['七月', '八月', '九月', '十月', '冬月', '腊月', '正月', '二月', '三月', '四月', '五月', '六月'];

  // 从真实 WorldPack 提取规范人名列表（用于从原著段落里精准抽取在场人物）
  const knownNames = Array.from(
    new Set(
      worldPackEntities
        .filter((e) => e.category === 'character')
        .flatMap((e) => e.mvuNames)
        .filter((n) => n && n.length >= 2),
    ),
  );
  for (const extra of ['顾清晏', '纪铮', '姜念之', '林惊鹤', '谢灵玉', '陆荷', '薛展', '宋玉卿', '沈微', '李灼', '林观', '裴安', '梁秋实', '南姊']) {
    if (!knownNames.includes(extra)) knownNames.push(extra);
  }

  const locationHints = [
    '集英书院', '文州', '通判署', '林府', '姜家', '书院', '茶楼', '西市', '东市', '京城',
    '皇宫', '朝堂', '大理寺', '刑部', '江南', '浙东', '沈园', '码头', '医馆', '衙门', '客栈', '书房', '正厅',
  ];

  // 读取 1..416 章真实文件并按章号排序
  const files = fs
    .readdirSync(CANON_NOVEL_DIR)
    .filter((f) => /^第\d+章.*\.txt$/.test(f))
    .map((f) => ({ file: f, chNum: Number(f.match(/^第(\d+)章/)?.[1] || 0) }))
    .sort((a, b) => a.chNum - b.chNum);

  interface CanonChunk {
    chNum: number;
    chTitle: string;
    partIdx: number;
    text: string;
    fullChapterText: string;
  }

  const chunks: CanonChunk[] = [];
  for (const item of files) {
    const raw = fs.readFileSync(path.join(CANON_NOVEL_DIR, item.file), 'utf8').replace(/\r\n/g, '\n').trim();
    const lines = raw.split('\n').map((l) => l.trim()).filter(Boolean);
    const title = lines[0] || `第${item.chNum}章`;
    const bodyParas = lines.slice(1);
    if (bodyParas.length === 0) continue;

    // 每章均匀切成 3 个自然连续场景切片（416 * 3 = 1248 片 > 974 需求，100% 不重复！）
    const numParts = bodyParas.length >= 9 ? 3 : 2;
    const perPart = Math.ceil(bodyParas.length / numParts);
    for (let p = 0; p < numParts; p += 1) {
      const slice = bodyParas.slice(p * perPart, (p + 1) * perPart);
      if (slice.length === 0) continue;
      chunks.push({
        chNum: item.chNum,
        chTitle: title,
        partIdx: p + 1,
        text: slice.join('\n'),
        fullChapterText: bodyParas.join('\n\n'),
      });
    }
  }

  const turns: P5TurnSpec[] = [];
  let chunkCursor = 0;

  for (let i = 1; i <= 1000; i += 1) {
    const yearNum = 29 + Math.floor((i - 1) / 110);
    const month = months[Math.floor((i - 1) / 9) % months.length];
    const day = ((i * 3) % 28) + 1;
    const eraDate = `永安${yearNum}年${month}第${day}日`;

    const p = planted.get(i);
    if (p) {
      const proseText = isInBenchmarkWindowSlice(i)
        ? padProseToTargetChars(p.proseText, 2900, p.location, p.presentEntities, i)
        : p.proseText;
      turns.push({ turnIndex: i, ...p, proseText });
      continue;
    }

    const ch = chunks[chunkCursor % chunks.length];
    chunkCursor += 1;

    const matchedNames = knownNames.filter((n) => ch.text.includes(n)).slice(0, 6);
    const presentEntities = matchedNames.length > 0 ? matchedNames : ['顾清晏'];
    const loc = locationHints.find((l) => ch.text.includes(l)) || (i < 400 ? '文州城中' : i < 700 ? '江南坊市' : '京城坊巷');

    // 从真实小说正文抽取首段/中段自然语义摘要（150-210字）与真实引号台词
    const paras = ch.text.split('\n').map((s) => s.trim()).filter((s) => s.length >= 10);
    const digestRaw = paras.slice(0, 3).join(' ').replace(/\s+/g, ' ');
    const summary = `【${ch.chTitle}·节${ch.partIdx}】${digestRaw.slice(0, 175)}`;

    const quoteMatches = Array.from(ch.text.matchAll(/“([^”]{6,45})”/g)).slice(0, 2);
    const exactQuotes = quoteMatches.map((m) => ({
      speaker: presentEntities[0] || '',
      quote: m[1],
      context: ch.chTitle,
    }));

    // 落在 200 / 500 / 1000 窗口内的回合直接放入真实 2800+ 字完整章正文！
    const proseText = isInBenchmarkWindowSlice(i)
      ? padProseToTargetChars(ch.fullChapterText, 2900, loc, presentEntities, i)
      : ch.text.slice(0, 1400);

    turns.push({
      turnIndex: i,
      eraDate,
      location: loc,
      userInput: `推进「${ch.chTitle}」第${ch.partIdx}幕，观察${presentEntities.slice(0, 2).join('与')}动向。`,
      proseText,
      summary,
      presentEntities: presentEntities.slice(0, 4),
      mentionedEntities: presentEntities.slice(4, 8),
      keyActions: [],
      exactQuotes,
      commitments: [],
      infoTransfers: [],
    });
  }

  return turns;
}

/**
 * 在千轮仿真存档内注入逼真的领域事件演化（时钟/阶段/活跃OpenLoops/知情矩阵/人物CSE/墓碑/账本）
 */
function buildSyntheticDomainEventsForTurn(turnIndex: number, turn: P5TurnSpec): DomainEventPayload[] {
  const events: DomainEventPayload[] = [];

  // 每轮推进 3 天，1000 轮累计 ~3000 天 (~8.2 年)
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

  // 关键埋点写入真实的 Open Loops（保活 26-30 条，还原千轮真实复杂度）
  if (turn.commitments.length > 0 && turn.arcTag) {
    events.push({
      type: 'OPEN_LOOP_UPSERTED',
      loopId: `ol_t${turnIndex}`,
      kind: turn.summary.includes('暗号') || turn.summary.includes('口令') ? 'secret_code' : 'clue',
      title: `${turn.arcTag}（第${turnIndex}回）`,
      detail: turn.commitments[0].slice(0, 120),
      owner: '顾清晏',
      counterparty: turn.presentEntities.find((n) => n !== '顾清晏') || turn.mentionedEntities[0] || '',
      status: 'open',
      exactQuote: turn.exactQuotes[0]?.quote,
      triggerAfterDay: turnIndex * 3 + 60,
    });
  }

  // 每隔 25 轮生成 1 条局部/私密/公开知情事实（1000 轮累计 40 条复杂知情矩阵）
  if (turnIndex % 25 === 0) {
    const vis = turnIndex % 75 === 0 ? 'private' : turnIndex % 50 === 0 ? 'public' : 'local';
    events.push({
      type: 'FACT_LEARNED',
      factId: `fact_${turnIndex}`,
      summary: `第${turnIndex}回密闻：${turn.summary.slice(0, 56)}`,
      visibility: vis,
      knownBy: vis === 'private' ? ['顾清晏'] : Array.from(new Set(['顾清晏', ...turn.presentEntities.slice(0, 3)])),
    });
  }

  // 每隔 40 轮更新 1 位活跃人物的 CSE（保持 25+ 活体角色真实演进）
  if (turnIndex % 40 === 0) {
    const target = turn.presentEntities.find((n) => n !== '顾清晏') || '纪铮';
    events.push({
      type: 'ENTITY_UPDATED',
      name: target,
      status: '活跃',
      role: turnIndex >= 500 ? '要职旧识' : '核心人物',
      delta: `第${turnIndex}回于${turn.location}往来`,
      cseSituational: `近期关注${turn.location}动向（第${turnIndex}回）`,
    });
  }

  // 植入 5 条真实永久墓碑（测试千轮墓碑区隔离与体积）
  const tombSchedule: Record<number, { name: string; cause: string }> = {
    120: { name: '林氏旧账房周管事', cause: '永安三十年冬夜灭口身亡' },
    340: { name: '前任北仓仓曹吴某', cause: '永安三十二年畏罪自尽' },
    560: { name: '黑风口二当家胡三', cause: '永安三十四年官兵剿匪伏诛' },
    692: { name: '周铁手', cause: '永安三十五年城东废砖窑中箭身亡' },
    880: { name: '粮行暗线陈七', cause: '永安三十七年渡口沉江毙命' },
  };
  if (tombSchedule[turnIndex]) {
    events.push({
      type: 'ENTITY_DIED',
      name: tombSchedule[turnIndex].name,
      tombstone: `${tombSchedule[turnIndex].name}（${tombSchedule[turnIndex].cause}）`,
      cause: tombSchedule[turnIndex].cause,
    });
  }

  // 每 60 轮推演一条账本桶条目
  if (turnIndex % 60 === 0) {
    events.push({
      type: 'BUCKET_UPDATED',
      bucketKey: 'majorEvents',
      entryKey: `第${turnIndex}回局势节点`,
      value: `${turn.location}事件推进（${turn.eraDate}）`,
    });
  }

  return events;
}

/**
 * 构建逼真体积的 L2 阶段卷宗摘要（严格遵循 pass3-aftermath.ts:542 的 320–520 字目标，平均 ~420 字/卷）
 */
function buildSyntheticL2VolumeText(volumeIndex: number, slice: P5TurnSpec[]): { title: string; summaryText: string } {
  const fromIdx = slice[0].turnIndex;
  const toIdx = slice[slice.length - 1].turnIndex;
  const actors = Array.from(new Set(slice.flatMap((t) => t.presentEntities))).slice(0, 6);
  const locs = Array.from(new Set(slice.map((t) => t.location))).slice(0, 4);
  const quotes = slice.flatMap((t) => t.exactQuotes).slice(0, 2);
  const commits = slice.flatMap((t) => t.commitments).slice(0, 2);

  const bodyLines = [
    `本卷归档第${fromIdx}至${toIdx}回（${slice[0].eraDate}～${slice[slice.length - 1].eraDate}），主要舞台流转于${locs.join('、')}，核心牵涉人物包括${actors.join('、')}。`,
    ...slice.map((t) => `第${t.turnIndex}回（${t.location}）：${t.summary.slice(0, 95)}`),
    quotes.length > 0 ? `本卷关键原话留痕：${quotes.map((q) => `${q.speaker}曾言“${q.quote}”`).join('；')}。` : '',
    commits.length > 0 ? `未决伏笔与约定延续：${commits.join('；')}。` : '本阶段诸事暂告一段落，人物立场与局势暗流继续向下阶段积蓄。',
  ].filter(Boolean);

  let text = bodyLines.join('');
  // 贴近真实 L2 压缩卷宗（380-460字均值）
  while (text.length < 390) {
    text += `期间各方势力在${locs[0] || '文州'}反复试探，账目人事、旧约伏笔与暗线联络均有细微变化，为后续阶段埋下因果伏线。`;
  }
  if (text.length > 480) text = `${text.slice(0, 476)}……`;

  return {
    title: `第${volumeIndex}卷·${locs[0]?.slice(0, 6) || '风云'}纪略`,
    summaryText: text,
  };
}

/**
 * 批量计算 4096 维真实向量（并发=3，每批 25 条，约 20–35 秒完成 1000 条）
 */
async function embedAllInBatches(texts: string[], label: string): Promise<Float32Array[]> {
  const batchSize = 25;
  const batches: Array<{ start: number; items: string[] }> = [];
  for (let i = 0; i < texts.length; i += batchSize) {
    batches.push({ start: i, items: texts.slice(i, i + batchSize) });
  }

  const out: Array<Float32Array | null> = new Array(texts.length).fill(null);
  let completed = 0;
  let cursor = 0;
  const concurrency = 3;

  const worker = async () => {
    while (cursor < batches.length) {
      const idx = cursor;
      cursor += 1;
      const b = batches[idx];
      let vecs: Float32Array[] | null = null;
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        vecs = await embedTexts(b.items, 30_000);
        if (vecs && vecs.length === b.items.length) break;
        await new Promise((r) => setTimeout(r, 800 * attempt));
      }
      if (!vecs || vecs.length !== b.items.length) {
        throw new Error(`[${label}] Embedding batch ${idx} (offset ${b.start}) failed after 3 attempts`);
      }
      for (let k = 0; k < vecs.length; k += 1) {
        out[b.start + k] = vecs[k];
      }
      completed += b.items.length;
      if (completed % 200 === 0 || completed === texts.length) {
        console.log(`  [${label}] Embedded ${completed}/${texts.length} turns...`);
      }
    }
  };

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  return out as Float32Array[];
}

/**
 * 灌入并落盘缓存 1000 轮完整仿真 SQLite 存档（含真实 WorldPack 元数据 + 4096维向量 + 249卷 L2 + 领域事件）
 */
export async function buildAndPersist1000TurnSave(params: {
  datasetName: 'stress_synthetic' | 'canon_hybrid';
  dbPath: string;
  turns: P5TurnSpec[];
  worldPack: WorldPackStore;
  presetId: string;
  forceRebuild?: boolean;
}): Promise<{
  dbPath: string;
  rebuilt: boolean;
  embedMs: number;
  seedMs: number;
  turnCount: number;
  l2VolumeCount: number;
}> {
  const { datasetName, dbPath, turns, worldPack, presetId, forceRebuild = false } = params;
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });

  if (!forceRebuild && fs.existsSync(dbPath)) {
    const existingStore = new SaveStore(dbPath);
    try {
      const lineage = existingStore.getLineageTurns();
      const l2s = existingStore.getLineageL2Volumes();
      if (lineage.length >= 1001 && l2s.length >= 240) {
        console.log(`[Cache Hit] ${datasetName}: ${dbPath} (${lineage.length - 1} turns, ${l2s.length} L2 volumes)`);
        return {
          dbPath,
          rebuilt: false,
          embedMs: 0,
          seedMs: 0,
          turnCount: lineage.length - 1,
          l2VolumeCount: l2s.length,
        };
      }
    } finally {
      existingStore.close();
    }
  }

  for (const suffix of ['', '-wal', '-shm']) {
    const p = `${dbPath}${suffix}`;
    if (fs.existsSync(p)) fs.unlinkSync(p);
  }

  // 1. 构造与 pass3-aftermath.ts:711 完全一致的向量化表面文本，批量计算真实 4096 维 Embedding
  const embedSurfaces = turns.map((t) =>
    [
      `[第${t.turnIndex}回·${t.eraDate}·${t.location}]${t.arcTag ? ` 〔事件弧:${t.arcTag}〕` : ''} ${t.summary}`,
      t.presentEntities.length > 0 ? `在场：${t.presentEntities.join('、')}` : '',
      t.exactQuotes.length > 0 ? `原话：${t.exactQuotes.map((q) => `${q.speaker}“${q.quote}”`).join('；')}` : '',
      t.commitments.length > 0 ? `承诺悬念：${t.commitments.join('；')}` : '',
      t.infoTransfers.length > 0
        ? `信息传递：${t.infoTransfers.map((x) => `${x.from}→${x.to}:${x.content}`).join('；')}`
        : '',
    ]
      .filter(Boolean)
      .join(' '),
  );

  console.log(`[Build ${datasetName}] Computing 4096-dim embeddings for ${turns.length} turns...`);
  const tEmb0 = Date.now();
  const embeddings = await embedAllInBatches(embedSurfaces, datasetName);
  const embedMs = Date.now() - tEmb0;

  // 2. 直接写入真实 SaveStore SQLite（含 turns + domain_events + memory_l1/FTS5/vectors + 249 卷 L2）
  const tSeed0 = Date.now();
  const meta = worldPack.getMeta();
  const openings = worldPack.listOpenings();
  const opening = openings[0];
  const initialState = worldPack.getInitialState();
  if (opening?.initialLocation) initialState.world.location = opening.initialLocation;
  if (opening?.initialWeather) initialState.world.weather = opening.initialWeather;

  const store = new SaveStore(dbPath);
  try {
    const { rootTurn } = store.initNewSave({
      id: `p5_${datasetName}_1000`,
      title: `Phase 5 千轮压测基准 (${datasetName})`,
      worldPackId: meta.id,
      presetId,
      openingId: opening?.id || 'op_0',
      openingProse: opening?.content || '〔序幕〕永安二十九年，文州风云初起。',
      initialState,
    });

    let prevId = rootTurn.id;
    const turnIdByIndex = new Map<number, string>([[0, rootTurn.id]]);

    for (let i = 0; i < turns.length; i += 1) {
      const t = turns[i];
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
          targetMinChars: 2400,
        },
        activatedLoreIds: [],
        metrics: { directorMode: 'turbo', proseChars: t.proseText.length },
      });
      prevId = rec.id;
      turnIdByIndex.set(t.turnIndex, rec.id);

      const evs = buildSyntheticDomainEventsForTurn(t.turnIndex, t);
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
        embedding: embeddings[i],
      });
    }

    // 按单一真源 4→8 滑窗规则写入全部 249 卷不可变 L2 阶段卷宗：
    // 第 1 卷在 turnIndex=8 锚定归档 [0..4]，第 2 卷在 turnIndex=12 锚定归档 [5..8] ... 第 249 卷在 turnIndex=1000 锚定归档 [993..996]
    let volCount = 0;
    for (let anchorIdx = 8; anchorIdx <= turns.length; anchorIdx += 4) {
      volCount += 1;
      const toIdx = anchorIdx - 4;
      const fromIdx = volCount === 1 ? 0 : toIdx - 3;
      const slice = turns.filter((t) => t.turnIndex >= Math.max(1, fromIdx) && t.turnIndex <= toIdx);
      const { title, summaryText } = buildSyntheticL2VolumeText(volCount, slice);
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
    console.log(
      `[Built ${datasetName}] ${turns.length} turns + ${volCount} L2 volumes | embed=${(embedMs / 1000).toFixed(1)}s, sqlite=${seedMs}ms`,
    );
    return {
      dbPath,
      rebuilt: true,
      embedMs,
      seedMs,
      turnCount: turns.length,
      l2VolumeCount: volCount,
    };
  } finally {
    store.close();
  }
}

/**
 * 辅助：从已落盘的 1000 轮 SQLite 存档里获取任意深度（200 / 500 / 1000）的切片节点 ID
 */
export function getSliceTurnId(store: SaveStore, targetTurnIndex: number): string {
  const lineage = store.getLineageTurns();
  const hit = lineage.find((t) => t.turnIndex === targetTurnIndex);
  if (!hit) throw new Error(`Turn index ${targetTurnIndex} not found in benchmark save`);
  return hit.id;
}
