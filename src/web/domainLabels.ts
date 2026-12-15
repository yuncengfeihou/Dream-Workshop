import type {
  CseHistoryEntry,
  CseVisibility,
  DomainEventPayload,
  EpistemicFact,
  OpenLoopItem,
  StoredDomainEvent,
  WorldEntityKind,
  WorldEntityStatus,
  WorldPackMeta,
} from '../shared/types.js';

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
  textRules: '文本规则',
  guardrail: '成文复核与修正',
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

export interface EventLedgerItem {
  tag: string;
  group: '人物' | '认知' | '未决' | '时空' | '状态';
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
      const count = p.count !== undefined ? ` ×${p.count}` : p.countDelta !== undefined ? ` ${p.countDelta >= 0 ? '+' : ''}${p.countDelta}` : '';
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
      return { tag: '指令', group: '状态', detail: `${title} [${p.status === 'fired' ? '已触发' : '已完成'}]${p.note ? ` · ${p.note.slice(0, 24)}` : ''}` };
    }
    case 'OPEN_LOOP_UPSERTED':
      return { tag: '未决', group: '未决', detail: `${p.title}${p.status !== 'open' ? ` [${OPEN_LOOP_STATUS_META[p.status].label}]` : ''}` };
    case 'FACT_LEARNED':
      return {
        tag: '认知',
        group: '认知',
        detail: `${p.summary.slice(0, 48)}${p.visibility !== 'public' ? ` [${EPISTEMIC_VISIBILITY_META[p.visibility].shortLabel}]` : ''}`,
      };
    case 'DIRECTOR_PACING_STEPPED':
      return { tag: '导演', group: '状态', detail: `节奏 ${p.pacing.phase}` };
    case 'DIRECTOR_CUE_RECORDED':
      return { tag: '导演', group: '状态', detail: p.spark?.title || p.note || p.pace };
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
      return `剧情指令：${item.detail}`;
    case 'OPEN_LOOP_UPSERTED':
      return `未决事项：${item.detail}`;
    case 'FACT_LEARNED':
      return `新认知：${item.detail}`;
    case 'DIRECTOR_PACING_STEPPED':
      return `导演节奏：${item.detail}`;
    case 'DIRECTOR_CUE_RECORDED':
      return `导演 cue：${item.detail}`;
    case 'STORY_ARC_UPDATED':
      return `${EVENT_LABELS.STORY_ARC_UPDATED}：${item.detail}`;
  }
}
