// HYPNO·LINK 纯数据目录：零 Node/DOM 依赖、零运行期副作用、零具体作品专名。

export const SPELLS = [
  { id: 'obey', name: '服从', short: '绝对服从', icon: '♛', cls: '', description: '令目标顺从明确指令', ruleText: '【服从】目标在催眠生效期间倾向于顺从施术者的直接指令，违背本心的命令会引发内在挣扎。' },
  { id: 'rewrite', name: '改写', short: '常识改写', icon: '✦', cls: 'purp', description: '改写一段认知或习惯', ruleText: '【改写】目标的某段认知或习惯被改写为施术者暗示的内容，并在剧情中自然体现改写后的逻辑。' },
  { id: 'ignore', name: '无视', short: '认知蒙蔽', icon: '◌', cls: '', description: '遮蔽感知或定向暴露', ruleText: '【无视】目标会自然忽略特定对象或感知，并为其找出合理借口。' },
  { id: 'trigger', name: '触发', short: '后催眠', icon: '⚡', cls: '', description: '植入触发词响应', ruleText: '【触发】命中触发词时目标会立刻进入暗示响应，倾向执行附带命令或在言行中体现恍惚。' },
  { id: 'freeze', name: '时停', short: '时间停止', icon: '❄', cls: 'ice', description: '冻结行动，再次发动解除', ruleText: '【时停】目标被冻结，无法行动或回应；再次成功发动则解除时停。' },
  { id: 'sensitize', name: '敏感化', short: '敏感放大', icon: '♥', cls: 'purp', description: '放大感知与情绪反应', ruleText: '【敏感化】目标对特定刺激的感知与身体或情绪反应被显著放大。' },
  { id: 'amnesia', name: '记忆消除', short: '记忆消除', icon: '☾', cls: '', description: '令目标遗忘片段（不删回合）', ruleText: '【记忆消除】目标会遗忘指定记忆片段，叙事上以空白、错位或合理化替代呈现；不得删除已发生回合。' },
  { id: 'wake', name: '唤醒', short: '唤醒解除', icon: '☀', cls: 'wake', description: '解除全部效果并唤醒', ruleText: '【唤醒】目标从催眠中清醒，全部生效术式解除，并按醒后规则处理记忆残留。' },
];
export const SPELL_MAP = Object.fromEntries(SPELLS.map((s) => [s.id, s]));

export const MIND_LAYERS = [
  { id: 'auto', name: '自动', description: '随剧情自然把握', guide: '【意识层：自动】按剧情节奏自然把握目标的意识清晰度与恍惚程度。' },
  { id: 'body', name: '躯体', description: '意识清醒但身体受制', guide: '【意识层：躯体】目标意识清醒但身体受暗示影响，能察觉异常却难以自控。' },
  { id: 'cognition', name: '认知', description: '改写判断与认知', guide: '【意识层：认知】目标认知被影响，会把暗示内容当作理所当然的事实。' },
  { id: 'blind', name: '深层蒙蔽', description: '深层接受并合理化', guide: '【意识层：深层蒙蔽】目标接受暗示，并在事后自动合理化相关经历。' },
];
export const MIND_LAYER_MAP = Object.fromEntries(MIND_LAYERS.map((m) => [m.id, m]));

export const FAIL_MODES = [
  { id: 'auto', name: '自动分级', guide: '按骰点偏离有效率的比例自动判定失败分支。', tone: 'warn' },
  { id: 'weird', name: '诡异偏转', guide: '术式效果诡异偏转：出现意料之外的怪异现象或反效果，但未暴露施术者。', tone: 'warn' },
  { id: 'unknown', name: '原因不明', guide: '术式未生效且原因不明：目标只觉片刻恍惚或莫名违和，无法确定发生了什么。', tone: 'warn' },
  { id: 'caught', name: '被察觉', guide: '施术痕迹被目标或旁人察觉：目标产生警惕、抗拒或当场质问。', tone: 'warn' },
  { id: 'backfire', name: '反噬', guide: '术式反噬施术者：自身短暂陷入暗示、眩晕或尴尬处境。', tone: 'danger' },
];
export const FAIL_MODE_MAP = Object.fromEntries(FAIL_MODES.map((f) => [f.id, f]));

export const WORLDS = [
  { id: 'modern', name: '现代', short: '现代都市', ico: '◎', recSkin: 'modern', defaultMedium: '眼神凝视、节拍器、低频铃声与心理暗示', guide: '以现代都市日常物件与心理机制作为催眠媒介。' },
  { id: 'ancient', name: '古代', short: '古代古镜', ico: '❖', recSkin: 'ancient', defaultMedium: '檀香、烛火、古琴节拍与祝由默念', guide: '以古典器物、香道与祝由仪式作为催眠媒介。' },
  { id: 'fantasy', name: '奇幻', short: '西幻怀表', ico: '◷', recSkin: 'fantasy', defaultMedium: '魔力纹章、水晶折光、幻香与咏唱音节', guide: '以魔法、炼金或神力意象作为催眠媒介。' },
  { id: 'cyber', name: '赛博', short: '未来终端', ico: '◈', recSkin: 'cyber', defaultMedium: '神经接口、频闪灯阵、合成音波与数据注入', guide: '以义体接口、全息投影与电子信号作为催眠媒介。' },
  { id: 'custom', name: '自定义', short: '自定义', ico: '✦', recSkin: 'modern', defaultMedium: '奇异催眠媒介', guide: '使用玩家自定义的世界观与催眠媒介描述。' },
];
export const WORLD_MAP = Object.fromEntries(WORLDS.map((w) => [w.id, w]));

export const BODIES = [
  { id: 'any', name: '通用', guide: '【生理适配】按角色自然设定描写，不强行指定性别特征。' },
  { id: 'female', name: '女性', guide: '【生理适配】以女性角色生理特征为准进行自然描写。' },
  { id: 'male', name: '男性', guide: '【生理适配】以男性角色生理特征为准进行自然描写。' },
  { id: 'futa', name: '双性', guide: '【生理适配】角色具有双性特征，描写须保持前后一致。' },
];
export const BODY_MAP = Object.fromEntries(BODIES.map((b) => [b.id, b]));

export const POST_RULES = [
  { id: 'none', name: '无残留', guide: '【醒后规则】醒来后清晰记得催眠期间发生的一切。' },
  { id: 'blur', name: '记忆模糊', guide: '【醒后规则】醒来后记忆模糊，只余零碎片段与情绪余温。' },
  { id: 'amnesia', name: '完全遗忘', guide: '【醒后规则】醒来后完全不记得催眠期间发生的事。' },
  { id: 'latent', name: '潜意识残留', guide: '【醒后规则】醒来后表面如常，但潜意识仍残留暗示影响，特定情境下会再度浮现。' },
];
export const POST_RULE_MAP = Object.fromEntries(POST_RULES.map((p) => [p.id, p]));

export const INTRO_PRESETS = [
  { id: 'drop', name: '初遇触发', text: '剧情中意外获得催眠能力的线索或道具，尚未真正发动。' },
  { id: 'obtain', name: '主动获取', text: '角色主动取得催眠媒介或道具，准备尝试第一次发动。' },
  { id: 'appear', name: '神秘出现', text: '催眠媒介在梦境或异象中显现，并向你发出邀请。' },
  { id: 'hesitate', name: '犹豫试探', text: '角色察觉催眠可能生效，但尚未决定是否发动。' },
];

export const SCENE_TEMPLATES = [
  { id: 'sc_ring', name: '铃声引导', command: '摇晃铃铛或怀表，观察目标是否进入恍惚' },
  { id: 'sc_gaze', name: '凝视对视', command: '与目标对视，轻声引导对方放松并放空思绪' },
  { id: 'sc_trigger', name: '植入触发词', command: '在目标放松时轻声植入一个触发词' },
  { id: 'sc_freeze', name: '时停试探', command: '尝试冻结目标片刻，确认时停是否生效' },
  { id: 'sc_wake', name: '唤醒收尾', command: '解除目标催眠状态并唤醒对方' },
  { id: 'sc_test', name: '反抗试探', command: '面对目标的抵触情绪，尝试压制或共情安抚' },
];

export const EXTREME_MODULES = [
  { id: 'pain', name: '疼痛试炼', guide: '允许疼痛向的强烈描写，仍须遵守分级开关与角色底线。' },
  { id: 'vessel', name: '身体容器', guide: '允许更深入的身体与容器意象描写，仍须保持设定一致。' },
  { id: 'deep', name: '深层催眠', guide: '允许更深层意识暗示与长期影响描写。' },
  { id: 'peak', name: '极限峰值', guide: '允许情绪与感官的极限峰值描写，仍须遵守分级开关。' },
];
export const EXTREME_MODULE_MAP = Object.fromEntries(EXTREME_MODULES.map((m) => [m.id, m]));

export const SKIN_CATALOG = [
  { id: 'modern', name: '现代 · 糖果粉白', badge: 'HYPNO·LINK', canvasPreset: 'rings', swatches: ['#fff7fb', '#ff83bc', '#e5488f'], description: '淡樱奶白护眼底 × 粉白同心环波纹 × 漫画描边视窗。' },
  { id: 'ancient', name: '古代 · 宣纸青玉镜', badge: 'HYPNO·LINK · 古韵', canvasPreset: 'mirror', swatches: ['#f7f1e3', '#2e7d6b', '#b83b32'], description: '宣纸暖底 × 青玉朱砂印章 × 旋转八卦古镜动效。' },
  { id: 'fantasy', name: '西幻 · 鎏金羊皮怀表', badge: 'HYPNO·LINK · 幻境', canvasPreset: 'pendulum', swatches: ['#fcf8ef', '#ba8650', '#5e819f'], description: '暖金羊皮纸 × 雾蓝撞色 × 摆动鎏金怀表表盘。' },
  { id: 'cyber', name: '未来 · 深海松石终端', badge: 'HYPNO·LINK · 赛博', canvasPreset: 'matrix', swatches: ['#071A33', '#0ABAB5', '#4CE2DA'], description: '午夜深蓝玻璃 HUD × 镜面松石光环 × 全息扫描仪。' },
];
export const SKIN_MAP = Object.fromEntries(SKIN_CATALOG.map((s) => [s.id, s]));

export const DEFAULT_TRIGGERS = [
  { id: 'tr_default_1', text: '听到清脆铃声时放松下来', enabled: true },
  { id: 'tr_default_2', text: '听到“睡吧”时身体自然放松', enabled: true },
  { id: 'tr_default_3', text: '闻到淡淡香气时注意力涣散', enabled: true },
  { id: 'tr_default_4', text: '被轻拍肩膀时下意识顺从', enabled: true },
];
export const DEFAULT_REWRITES = [
  { id: 'rw_default_1', text: '把对方的轻声请求当作理所当然', enabled: true },
  { id: 'rw_default_2', text: '将对方的异常举动解读为善意', enabled: true },
  { id: 'rw_default_3', text: '醒来后只记得模糊的暖意', enabled: true },
  { id: 'rw_default_4', text: '对特定气味产生安心与依赖感', enabled: true },
];

export const DEFAULT_HEAVY_OPTS = { pain: false, vessel: false, deep: false, peak: false };

export const CONFIG_DEFAULTS = {
  customWorld: '',
  customMedium: '',
  triggers: DEFAULT_TRIGGERS,
  rewrites: DEFAULT_REWRITES,
  nsfw: false,
  explicit: false,
  heavy: false,
  heavyNoticeAck: false,
  heavyOpts: DEFAULT_HEAVY_OPTS,
};

export const SETTING_DEFAULTS = {
  defaultSuccessRate: 75,
  defaultFailMode: 'auto',
  wakeSure: true,
  postRule: 'latent',
  worldId: 'modern',
  skin: 'modern',
  skinFollowWorld: true,
  body: 'any',
  antiOocGuard: false,
  extractHeart: true,
  heartEndpoint: 'fastRewrite',
  chatBanner: true,
  audioEnabled: true,
  audioVolume: 45,
  hapticEnabled: true,
};
