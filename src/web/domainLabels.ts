import type {
  ActivationPolicy,
  CseHistoryEntry,
  CseVisibility,
  DirectiveEvaluationDetail,
  DomainEventPayload,
  EpistemicFact,
  OpenLoopItem,
  PresetSlot,
  StoredDomainEvent,
  StoryDirectiveKind,
  StoryDirectiveLifecycle,
  WorldEntityKind,
  WorldEntityStatus,
  WorldPackMeta,
} from '../shared/types.js';
import type { WorldPackLintIssue } from '../shared/worldpack-linter.js';

export const UI_DOMAIN_TERMS = {
  work: '作品',
  turn: '回合',
  entity: '设定词条',
  chronicler: '场记',
  characterMetrics: '人物数值',
  openLoops: '伏笔待办',
  triggerCondition: '触发条件',
  retrievalMode: '读取方式',
  memory: '记忆',
  overview: '概览',
  characters: '人物',
  canon: '考据',
  age: '年龄标尺',
  interfaceDisplay: '界面与显示',
  textRules: '正则',
  guardrail: '成文质检',
} as const;

/** 诊断界面保留协议标识，并提供稳定中文释义。 */
export const UI_TECHNICAL_TERM_LABELS: Record<string, string> = {
  L0_cold: 'L0_cold（极冷固定上下文）',
  L0_l2_volumes: 'L0_l2_volumes（已归档卷宗）',
  L1_window: 'L1_window（近期原文滑窗）',
  L2_hot: 'L2_hot（动态热区）',
  RRF: 'RRF（多路排名融合）',
  FTS: 'FTS（全文检索）',
  PPR: 'PPR（人物/事件关联联想）',
  CSE: 'CSE（人物心理状态）',
};

export const MEMORY_SOURCE_LABELS: Record<'ai' | 'user' | 'fallback_degraded' | 'user_deleted', string> = {
  ai: '自动记忆',
  user: '人工校订',
  fallback_degraded: '降级记忆',
  user_deleted: '已抹除',
};

export const MEMORY_DELIVERY_LABELS: Record<'full_prose' | 'snippet_card' | 'rich_card', string> = {
  full_prose: '无损原稿',
  snippet_card: '富卡+净化原段',
  rich_card: '富卡',
};

export const CSE_LAYER_LABELS: Record<CseHistoryEntry['layer'], string> = {
  core: '性格底色',
  adaptive: '长期倾向',
  situational: '当下心态',
  stance: '对他人态度',
};

export const CSE_VISIBILITY_LABELS: Record<CseVisibility, string> = {
  private: '暗自',
  observable: '可察觉',
  expressed: '已明言',
};

export const CHARACTER_TIER_LABELS: Record<'core' | 'vip' | 'promoted' | 'minor', string> = {
  core: '核心',
  vip: '重要',
  promoted: '帮手',
  minor: '龙套',
};

export const OPEN_LOOP_KIND_LABELS: Record<OpenLoopItem['kind'], string> = {
  promise: '承诺',
  appointment: '约定',
  clue: '伏笔',
  threat: '威胁',
  secret_code: '暗号',
  task: '待办',
};

export const OPEN_LOOP_STATUS_META: Record<
  OpenLoopItem['status'],
  { label: string; color: string; background: string }
> = {
  open: { label: '未完成', color: 'var(--accent-primary)', background: 'var(--accent-primary-soft)' },
  progressed: { label: '推进中', color: 'var(--accent-secondary)', background: 'var(--accent-secondary-soft)' },
  resolved: { label: '已完成', color: 'var(--accent-secondary)', background: 'var(--accent-secondary-soft)' },
  broken: { label: '已违约', color: 'var(--accent-danger)', background: 'var(--accent-danger-soft)' },
  abandoned: { label: '已放弃', color: 'var(--text-muted)', background: 'var(--bg-elevated)' },
};

export const EPISTEMIC_VISIBILITY_META: Record<
  EpistemicFact['visibility'],
  { label: string; shortLabel: string; color: string; background: string }
> = {
  private: { label: '仅主角私密', shortLabel: '私密', color: 'var(--accent-danger)', background: 'var(--accent-danger-soft)' },
  local: { label: '局部知情', shortLabel: '局部知情', color: 'var(--accent-primary)', background: 'var(--accent-primary-soft)' },
  public: { label: '公开事实', shortLabel: '公开', color: 'var(--accent-secondary)', background: 'var(--accent-secondary-soft)' },
};

export const WORLD_ENTITY_KIND_LABELS: Record<WorldEntityKind, string> = {
  place: '地点',
  faction: '势力',
  item: '道具',
  rule: '规则',
};

export const WORLD_ENTITY_STATUS_LABELS: Record<WorldEntityStatus, string> = {
  active: '生效中',
  destroyed: '已毁灭',
  consumed: '已消耗',
  lost: '已遗失',
  sealed: '已封存',
  archived: '已归档',
};

export const MODULE_OP_LABELS: Record<'set' | 'delta' | 'upsert' | 'remove', string> = {
  set: '设置',
  delta: '增减',
  upsert: '新增或更新',
  remove: '移除',
};

export const ACTIVATION_POLICY_LABELS: Record<ActivationPolicy, string> = {
  always: '常驻',
  auto: '自动',
  semantic: '按需',
};

export const DIRECTIVE_LIFECYCLE_LABELS: Record<StoryDirectiveLifecycle, string> = {
  once: '只触发一次',
  until_resolved: '触发后直到完成',
  persistent: '条件满足期间持续生效',
};

export const DIRECTIVE_KIND_LABELS: Record<StoryDirectiveKind, string> = {
  scheduled_event: '日程 / 委托',
  stage_shift: '阶段跃迁',
  condition_rule: '规则 / 阈值演出',
  ending: '结局',
  custom: '自定义',
};

export const MODULE_SCHEMA_LABELS: Record<'kv_map' | 'metric_map' | 'item_list', string> = {
  kv_map: '文字记录表',
  metric_map: '多项数值组',
  item_list: '自由条目清单',
};

const LINT_CODE_LABELS: Record<WorldPackLintIssue['code'], string> = {
  EMPTY_ENTITY_TEXT: '词条正文为空',
  DUPLICATE_CHAR_MVU_NAME: '角色主名重复',
  UNKNOWN_REGION: '大区不存在',
  DANGLING_SCENE_ENTRY: '事件账本引用缺失',
  NON_CHAR_MVU_NAMES: '非角色词条误填人物主名',
  DANGLING_RELATION_NAME: '人物关系端点不存在',
  OPENING_REGION_UNMATCHED: '开场白大区不匹配',
  HIDDEN_SHORT_NAME_RISK: '隐藏词条简称泄露风险',
  ALWAYS_VOLATILE_CONDITION: '常驻词条误用易变条件',
  DANGLING_METRIC_KEY: '数值引用不存在',
  DANGLING_MODULE_ID: '数据面板引用不存在',
  DANGLING_DIRECTIVE_ID: '剧情触发器引用不存在',
  INVALID_DIRECTIVE_LIFECYCLE_REF: '触发器生命周期引用不合法',
  DIRECTIVE_CYCLE: '触发器循环依赖',
  DUPLICATE_ID: '标识重复',
  INVALID_MODULE_WRITE_POLICY: '数据面板写入策略不合法',
  INVALID_METER_TURN_LIMIT: '数值回合上限不合法',
  CAPABILITY_CONFIG_MISMATCH: '能力开关与配置不一致',
  TOO_MANY_ALWAYS_ON_MODULES: '常驻数据面板过多',
  EFFECT_FORBIDDEN_ON_PERSISTENT: '持续触发器禁止配置结算效果',
  EFFECT_DANGLING_REF: '结算效果引用不存在',
  EFFECT_CAPABILITY_DISABLED: '结算效果依赖的能力未开启',
  UNREACHABLE_AUTO_ENTITY: '自动触发词条无法命中',
  UNKNOWN_SCENARIO_REF: '引用了不存在的开局场景',
  SCENARIO_WITHOUT_OPENING: '开局场景缺少开场白',
  SCENARIO_STATE_INVALID: '开局场景初始状态非法',
};

const LINT_MESSAGE_TERM_REPLACEMENTS: Array<[RegExp, string]> = [
  // 1. 先剥离重复括号英文键说明，避免产生「角色数值条(角色数值条)」叠词
  [/\(\s*(?:meters|characterMetrics|factionMetrics|buckets|customModules|storyDirectives)\s*\)/gi, ''],
  // 2. 组合配置路径优先完整翻译，避免产生「meta.大区」半英半中
  [/\bmeta\.regions\b/g, '作品大区列表'],
  [/\bmeta\.phaseNames\b/g, '剧情阶段配置'],
  [/\bcapabilities\.entityMetrics\.protagonist\b/g, '主角数值开关'],
  [/\bcapabilities\.entityMetrics\.character\b/g, '角色数值开关'],
  [/\bcapabilities\.entityMetrics\.faction\b/g, '势力数值开关'],
  [/\bcapabilities\.regions\b/g, '多区开关'],
  [/\bcapabilities\.directives\b/g, '剧情触发器开关'],
  [/\bcapabilities\.storyPhases\b/g, '剧情阶段开关'],
  [/\bcapabilities\.referenceTimeline\b/g, '原著参考轨开关'],
  [/\bcapabilities\.worldEntities\b/g, '动态世界词条开关'],
  [/worldEntities\(kind="item"\)/g, '动态道具词条'],
  // 3. 中文旧术语归一
  [/主角指标/g, '主角数值条'],
  [/角色指标/g, '角色数值条'],
  [/势力指标/g, '势力数值条'],
  [/数值槽能力/g, '数值能力'],
  [/指标/g, '数值条'],
  [/账本桶/g, '数据账本'],
  [/自定义状态模块/g, '自定义数据面板'],
  [/自定义模块/g, '自定义数据面板'],
  [/剧情指令能力/g, '剧情触发器能力'],
  [/剧情指令/g, '剧情触发器'],
  // 4. 常见英文字段 / 枚举翻译
  [/\bmaxIncreasePerTurn\b/g, '单回合增长上限'],
  [/\bmaxDecreasePerTurn\b/g, '单回合减少上限'],
  [/\bonFireEffects\b/g, '触发结算效果'],
  [/\bresolvedCondition\b/g, '完成条件'],
  [/\bexclusiveGroup\b/g, '互斥组'],
  [/\bdirectiveStates\b/g, '触发器状态'],
  [/\bmvuNames\b/g, '人物主名'],
  [/\bcustomModules\b/g, '自定义数据面板'],
  [/\bstoryDirectives\b/g, '剧情触发器'],
  [/\bcharacterMetrics\b/g, '角色数值条'],
  [/\bfactionMetrics\b/g, '势力数值条'],
  [/\bscenarioIds\b/g, '适用场景'],
  [/\bscenarioId\b/g, '开局场景'],
  [/\bregionAssets\b/g, '大区背景'],
  [/\buiExtensions\b/g, '作品微件'],
  [/\bguardrailRules\b/g, '成文质检规则'],
  [/\bmoduleId\b/g, '数据面板标识'],
  [/\bkv_map\b/g, '文字记录表'],
  [/\bmetric_map\b/g, '多项数值组'],
  [/\bitem_list\b/g, '自由条目清单'],
  [/\bactiveWhen\b/g, '启用条件'],
  [/\battachedLocations\b/g, '关联地点'],
  [/\bcountDelta\b/g, '数量变化'],
  [/\bbucketKey\b/g, '账本标识'],
  [/\bentryKey\b/g, '条目标识'],
  [/\bscriptState\b/g, '剧情线状态'],
  [/\buntil_resolved\b/g, '触发至完成'],
  [/\bpersistent\b/g, '持续触发'],
  [/\btriggers\b/g, '解锁条件'],
  [/\bopenings\b/g, '开场白'],
  [/\bopening\b/g, '开场白'],
  [/\brelations\b/g, '人物关系'],
  [/\bbuckets\b/g, '数据账本'],
  [/\bmeters\b/g, '数值条'],
  [/\balways\b/g, '常驻'],
  [/\bonce\b/g, '单次触发'],
  [/\bauto\b/g, '自动触发'],
  [/\bcontent\b/g, '详卡正文'],
  [/\bcard\b/g, '简介摘要'],
  [/\bkeywords\b/g, '关键词'],
  [/\baliases\b/g, '别名'],
  [/\bregions\b/g, '大区'],
  [/\bregion\b/g, '大区'],
  [/\bcharacter\b/g, '角色'],
];

export function formatLintIssueCode(code: WorldPackLintIssue['code']): string {
  return LINT_CODE_LABELS[code] || '设定检查提示';
}

export function formatLintIssueMessage(message: string): string {
  let out = message;
  for (const [pattern, replacement] of LINT_MESSAGE_TERM_REPLACEMENTS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

export function formatLintIssueForUi(
  issue: Pick<WorldPackLintIssue, 'code' | 'message'>,
): string {
  return `【${formatLintIssueCode(issue.code)}】${formatLintIssueMessage(issue.message)}`;
}

export const PRESET_SLOT_LABELS: Record<PresetSlot, string> = {
  system_top: '系统最顶',
  before_history: '历史前导',
  after_history: '后置设定',
  post_action: '临笔尾部',
  director: '剧情导演专属',
  options: '行动选项',
  critic: '成文质检',
};

export const DIRECTIVE_STATUS_LABELS: Record<DirectiveEvaluationDetail['status'], string> = {
  active: '本回激活',
  fired_once: '已触发',
  resolved: '已完成',
  blocked_exclusive: '互斥锁定',
  unmet: '条件未满足',
};

export const DIRECTOR_PACING_LABELS: Record<'idle' | 'occupied' | 'breathe', string> = {
  idle: '空闲待机',
  occupied: '推进中',
  breathe: '余波缓冲',
};

export const DIRECTOR_PACE_LABELS: Record<'zoom_in' | 'advance' | 'breathe' | 'spark', string> = {
  zoom_in: '拉近细写',
  advance: '推进主线',
  breathe: '余波缓冲',
  spark: '插入火花',
};

export const DIRECTOR_CUE_LABELS: Record<'zoom_in' | 'advance' | 'breathe' | 'spark', string> = {
  zoom_in: '聚焦细写',
  advance: '顺势推进',
  breathe: '余波留白',
  spark: '火花悬念',
};

export interface EventLedgerItem {
  tag: string;
  group: '人物' | '认知' | '待办' | '时空' | '状态';
  detail: string;
}

export const EVENT_LABELS: Partial<Record<DomainEventPayload['type'], string>> = {
  DIRECTOR_PACING_STEPPED: '导演节奏',
  DIRECTOR_CUE_RECORDED: '导演火花',
  STORY_ARC_UPDATED: '篇章指南针',
};

function formatWorldEntityStatus(status: WorldEntityStatus | undefined): string {
  if (!status || status === 'active') return '';
  return ` [${WORLD_ENTITY_STATUS_LABELS[status]}]`;
}

export function formatEventLedgerItem(ev: StoredDomainEvent, meta?: WorldPackMeta): EventLedgerItem {
  const p = ev.payload;
  switch (p.type) {
    case 'CLOCK_ADVANCED':
      return {
        tag: '时空',
        group: '时空',
        detail: `${p.eraDate || ''}${p.location ? ` · ${p.location}` : ''}${p.daysDelta ? ` (+${p.daysDelta}日)` : ''}`.trim() || '时空推进',
      };
    case 'METER_CHANGED': {
      const scope = p.scope || 'protagonist';
      const defs = scope === 'character' ? meta?.characterMetrics : scope === 'faction' ? meta?.factionMetrics : meta?.meters;
      const label = defs?.find((meter) => meter.key === p.meterKey)?.label || p.meterKey;
      const targetPrefix = scope !== 'protagonist' && p.target ? `${p.target}·` : '';
      const value = p.setValue !== undefined ? `=${p.setValue}` : p.delta !== 0 ? ` ${p.delta > 0 ? '+' : ''}${p.delta}` : '';
      return { tag: '数值', group: '状态', detail: `${targetPrefix}${label}${value} ${p.reason || p.currentFocus || ''}`.trim() };
    }
    case 'PROTAGONIST_UPDATED':
      return { tag: '主角', group: '状态', detail: p.rankTitle || p.health || p.currentFocus || '更新' };
    case 'ENTITY_UPDATED': {
      const stances = p.stances?.length ? p.stances.map((stance) => `对${stance.toward}：${stance.stance}`).join('；') : '';
      return {
        tag: '人物',
        group: '人物',
        detail: `${p.name}（${stances || p.cseSituational || p.location || p.status || p.role || p.attitude || p.delta || '状态变更'}）`,
      };
    }
    case 'ENTITY_DIED':
      return { tag: '墓碑', group: '人物', detail: p.tombstone };
    case 'NPC_CREATED':
      return { tag: '新增', group: '人物', detail: `${p.name}（${p.role}${p.tier === 'promoted' ? ' · 帮手' : ''}）` };
    case 'BUCKET_UPDATED': {
      const label = meta?.buckets.find((bucket) => bucket.key === p.bucketKey)?.label || p.bucketKey;
      return { tag: '账目', group: '状态', detail: `${label} · ${p.entryKey} → ${p.value.slice(0, 28)}` };
    }
    case 'WORLD_ENTITY_UPSERTED': {
      const count =
        p.count !== undefined && p.count !== null
          ? ` ×${p.count}`
          : p.countDelta !== undefined
            ? ` ${p.countDelta >= 0 ? '+' : ''}${p.countDelta}`
            : '';
      return {
        tag: WORLD_ENTITY_KIND_LABELS[p.kind],
        group: '状态',
        detail: `${p.name}${count}${formatWorldEntityStatus(p.status)}${p.summary ? ` · ${p.summary.slice(0, 28)}` : ''}`,
      };
    }
    case 'MODULE_UPDATED': {
      const label = meta?.customModules?.find((module) => module.id === p.moduleId)?.label || p.moduleId;
      const value = p.op === 'remove'
        ? `移除 ${p.key}`
        : p.delta !== undefined
          ? `${p.key} ${p.delta >= 0 ? '+' : ''}${p.delta}`
          : p.count !== undefined
            ? `${p.key} ×${p.count}`
            : p.countDelta !== undefined
              ? `${p.key} ${p.countDelta >= 0 ? '+' : ''}${p.countDelta}`
              : p.value !== undefined
                ? `${p.key} → ${String(p.value).slice(0, 24)}`
                : p.key;
      return { tag: '模块', group: '状态', detail: `${label} · ${value}` };
    }
    case 'DIRECTIVE_STATE_CHANGED': {
      const title = meta?.storyDirectives?.find((directive) => directive.id === p.directiveId)?.title || p.directiveId;
      return { tag: '触发器', group: '状态', detail: `${title} [${p.status === 'fired' ? '已触发' : '已完成'}]${p.note ? ` · ${p.note.slice(0, 24)}` : ''}` };
    }
    case 'OPEN_LOOP_UPSERTED': {
      const status = p.status;
      return {
        tag: '待办',
        group: '待办',
        detail: `${p.title}${status && status !== 'open' ? ` [${OPEN_LOOP_STATUS_META[status].label}]` : ''}`,
      };
    }
    case 'FACT_LEARNED':
      return {
        tag: '认知',
        group: '认知',
        detail: `${p.summary.slice(0, 48)}${p.visibility !== 'public' ? ` [${EPISTEMIC_VISIBILITY_META[p.visibility].shortLabel}]` : ''}`,
      };
    case 'DIRECTOR_PACING_STEPPED':
      return { tag: '导演', group: '状态', detail: `节奏 ${DIRECTOR_PACING_LABELS[p.pacing.phase]}` };
    case 'DIRECTOR_CUE_RECORDED':
      return { tag: '导演', group: '状态', detail: p.spark?.title || p.note || DIRECTOR_CUE_LABELS[p.pace] };
    case 'STORY_ARC_UPDATED':
      return { tag: EVENT_LABELS.STORY_ARC_UPDATED || '篇章', group: '状态', detail: p.arcCompass === null ? '已归档清空' : p.arcCompass?.title || `完成里程碑 ${p.completedMilestoneIds?.join('、') || ''}` };
  }
}

export function formatEventBadge(ev: StoredDomainEvent, meta?: WorldPackMeta): string {
  const item = formatEventLedgerItem(ev, meta);
  const p: DomainEventPayload = ev.payload;
  switch (p.type) {
    case 'CLOCK_ADVANCED':
      return `时空推进：${item.detail}`;
    case 'METER_CHANGED':
      return item.detail;
    case 'PROTAGONIST_UPDATED':
      return `主角状态：${item.detail}`;
    case 'ENTITY_UPDATED':
      return `人物更新：${item.detail}`;
    case 'ENTITY_DIED':
      return `永久墓碑：${item.detail}`;
    case 'NPC_CREATED':
      return `新增${p.tier === 'promoted' ? '帮手' : '龙套'}：${item.detail}`;
    case 'BUCKET_UPDATED':
      return item.detail;
    case 'WORLD_ENTITY_UPSERTED':
      return `${WORLD_ENTITY_KIND_LABELS[p.kind]}：${item.detail}`;
    case 'MODULE_UPDATED':
      return item.detail;
    case 'DIRECTIVE_STATE_CHANGED':
      return `剧情触发器：${item.detail}`;
    case 'OPEN_LOOP_UPSERTED':
      return `伏笔待办：${item.detail}`;
    case 'FACT_LEARNED':
      return `新认知：${item.detail}`;
    case 'DIRECTOR_PACING_STEPPED':
      return `导演节奏：${item.detail}`;
    case 'DIRECTOR_CUE_RECORDED':
      return `导演提示：${item.detail}`;
    case 'STORY_ARC_UPDATED':
      return `${EVENT_LABELS.STORY_ARC_UPDATED}：${item.detail}`;
  }
}
