import { z } from 'zod';
import {
  makeWorldEntityKey,
  resolveMeterDefault,
  resolveModuleFieldDefault,
} from '../../../shared/world-capabilities.js';
import {
  DomainEventSchema,
  type ActionExtensionBadge,
  type ActionExtensionContextItem,
  type ActionIntent,
  type DomainEventPayload,
  type LiveWorldState,
  type StoredDomainEvent,
  type WorldPackEntity,
  type WorldPackMeta,
} from '../../../shared/types.js';
import {
  EntityCanonicalizer,
  WorldEntityCanonicalizer,
} from '../entity-canonicalizer.js';
import { projectWorldState } from '../state-projector.js';

export const MAX_USER_STATE_EVENTS = 20;
export const MAX_EXTENSION_CONTEXT_ITEM_CHARS = 2000;
export const MAX_EXTENSION_CONTEXT_TOTAL_CHARS = 6000;
export const MAX_EXTENSION_BADGES = 6;
export const MAX_EXTENSION_BADGE_CHARS = 120;

const ActionExtensionContextItemSchema = z.object({
  extensionId: z.string().trim().min(1, 'extensionId 不能为空').max(80),
  title: z.string().trim().max(80).optional(),
  content: z.string().trim().min(1, 'extensionContexts.content 不能为空'),
});

const ActionExtensionBadgeSchema = z.object({
  extensionId: z.string().trim().min(1, 'extensionId 不能为空').max(80),
  text: z.string().trim().min(1, 'extensionBadges.text 不能为空'),
  tone: z.enum(['neutral', 'success', 'warn', 'danger']).optional(),
  spoiler: z.boolean().optional(),
});

const StorySparkSchema = z.object({
  id: z.string().trim().min(1).max(80),
  source: z.enum(['context_director', 'manual_ai', 'widget', 'worldpack_pool']),
  title: z.string().trim().min(1).max(80),
  triggerSource: z.enum(['open_loop', 'npc_agenda', 'epistemic', 'world', 'custom']).optional(),
  setup: z.string().trim().min(1).max(2000),
  occupyTurns: z.number().int().min(1).max(20),
  severity: z.enum(['ordinary', 'major']).optional(),
  reincorporates: z.array(z.string().trim().min(1).max(80)).max(8).optional(),
  blind: z.boolean().optional(),
});

const ActionIntentRawSchema = z.object({
  text: z.string().trim().min(1, '请输入行动内容'),
  directorMode: z.enum(['turbo', 'deep']).optional(),
  directorNote: z.string().optional(),
  pinnedDirectorNote: z.string().optional(),
  directorIntensity: z.enum(['off', 'balanced', 'dramatic']).optional(),
  suppressSpark: z.boolean().optional(),
  manualSpark: StorySparkSchema.optional(),
  endActiveSpark: z.boolean().optional(),
  explicitSkill: z
    .object({
      skillId: z.string().trim().min(1),
      targetName: z.string().optional(),
    })
    .optional(),
  extensionContexts: z.array(ActionExtensionContextItemSchema).max(20).optional(),
  extensionBadges: z.array(ActionExtensionBadgeSchema).max(20).optional(),
  stagedStateEvents: z.array(DomainEventSchema).max(MAX_USER_STATE_EVENTS).optional(),
});

/**
 * 统一服务端用户态事件引用校验器（供 POST /api/saves/:id/state-events 与 POST /api/saves/:id/turns/stream 共用）：
 * - 校验 MODULE_UPDATED 的 moduleId、op/schema 兼容性、白名单 fields、metric_map 有限数值参数；
 * - 校验 METER_CHANGED 的 meterKey 声明归属与 character/faction 非空 target；
 * - 可选禁止 DIRECTIVE_STATE_CHANGED（stagedStateEvents 场景）。
 */
export function validateUserStateEventsAgainstMeta(
  events: DomainEventPayload[],
  wpMeta: WorldPackMeta,
  options?: { forbidDirectiveStateChanged?: boolean },
): { ok: true } | { ok: false; error: string } {
  const customModules = new Map((wpMeta.customModules || []).map((m) => [m.id, m]));
  const protagonistMeters = new Set((wpMeta.meters || []).map((m) => m.key));
  const characterMeters = new Set((wpMeta.characterMetrics || []).map((m) => m.key));
  const factionMeters = new Set((wpMeta.factionMetrics || []).map((m) => m.key));

  for (let i = 0; i < events.length; i += 1) {
    const ev = events[i];
    const idxLabel = `第 ${i + 1} 条事件`;

    if (ev.type === 'DIRECTOR_PACING_STEPPED' || ev.type === 'DIRECTOR_CUE_RECORDED') {
      return { ok: false, error: `${idxLabel}禁止用户提交导演节奏或 cue 事件（仅允许系统层与场记层写入）` };
    }

    if (options?.forbidDirectiveStateChanged && ev.type === 'DIRECTIVE_STATE_CHANGED') {
      return {
        ok: false,
        error: `${idxLabel}禁止在 stagedStateEvents 中包含 DIRECTIVE_STATE_CHANGED（指令状态仅允许系统判定或回合间人工核销）`,
      };
    }

    if (ev.type === 'MODULE_UPDATED') {
      const modDef = customModules.get(ev.moduleId);
      if (!modDef) {
        return {
          ok: false,
          error: `${idxLabel}引用了未声明的自定义模块 "${ev.moduleId}"`,
        };
      }
      if (modDef.schema === 'kv_map' && ev.op !== 'set' && ev.op !== 'remove') {
        return {
          ok: false,
          error: `${idxLabel}对 kv_map 模块 "${modDef.id}" 使用了不兼容操作 op="${ev.op}"（仅支持 set / remove）`,
        };
      }
      if (modDef.schema === 'metric_map' && ev.op !== 'set' && ev.op !== 'delta' && ev.op !== 'remove') {
        return {
          ok: false,
          error: `${idxLabel}对 metric_map 模块 "${modDef.id}" 使用了不兼容操作 op="${ev.op}"（仅支持 set / delta / remove）`,
        };
      }
      if (modDef.schema === 'item_list' && ev.op !== 'upsert' && ev.op !== 'remove') {
        return {
          ok: false,
          error: `${idxLabel}对 item_list 模块 "${modDef.id}" 使用了不兼容操作 op="${ev.op}"（仅支持 upsert / remove）`,
        };
      }

      const hasWhitelist = Array.isArray(modDef.fields) && modDef.fields.length > 0;
      if (hasWhitelist && modDef.schema !== 'item_list') {
        const declared = modDef.fields!.some((f) => f.key === ev.key);
        if (!declared) {
          return {
            ok: false,
            error: `${idxLabel}的字段 "${ev.key}" 不在模块 "${modDef.id}" 声明的白名单 fields 中`,
          };
        }
      }

      if (modDef.schema === 'metric_map' && ev.op !== 'remove') {
        if (ev.op === 'set') {
          const hasRaw = ev.value !== undefined || ev.delta !== undefined;
          const num = ev.value !== undefined ? Number(ev.value) : Number(ev.delta);
          if (!hasRaw || !Number.isFinite(num)) {
            return {
              ok: false,
              error: `${idxLabel}对 metric_map 模块 "${modDef.id}" 执行 set 时缺少有限数值 value`,
            };
          }
        } else if (ev.op === 'delta') {
          const hasRaw = ev.delta !== undefined || ev.value !== undefined;
          const num = ev.delta !== undefined ? Number(ev.delta) : Number(ev.value);
          if (!hasRaw || !Number.isFinite(num)) {
            return {
              ok: false,
              error: `${idxLabel}对 metric_map 模块 "${modDef.id}" 执行 delta 时缺少有限数值 delta`,
            };
          }
        }
      }
    }

    if (ev.type === 'METER_CHANGED') {
      const scope = ev.scope ?? 'protagonist';
      const declaredSet =
        scope === 'character'
          ? characterMeters
          : scope === 'faction'
            ? factionMeters
            : protagonistMeters;
      if (!declaredSet.has(ev.meterKey)) {
        return {
          ok: false,
          error: `${idxLabel}引用了未在 ${scope} 作用域声明的指标 "${ev.meterKey}"`,
        };
      }
      if ((scope === 'character' || scope === 'faction') && !(ev.target && ev.target.trim())) {
        return {
          ok: false,
          error: `${idxLabel}的 ${scope} 作用域指标 "${ev.meterKey}" 必须提供非空 target`,
        };
      }
    }
  }

  return { ok: true };
}

function truncateExtensionContexts(
  items: ActionExtensionContextItem[] | undefined,
): ActionExtensionContextItem[] | undefined {
  if (!items || items.length === 0) return undefined;
  const out: ActionExtensionContextItem[] = [];
  let remaining = MAX_EXTENSION_CONTEXT_TOTAL_CHARS;
  for (const raw of items) {
    if (remaining <= 0) break;
    const extId = raw.extensionId.trim().slice(0, 80);
    const clean = raw.content.trim().slice(0, Math.min(MAX_EXTENSION_CONTEXT_ITEM_CHARS, remaining));
    if (!extId || !clean) continue;
    remaining -= clean.length;
    out.push({
      extensionId: extId,
      ...(raw.title && raw.title.trim() ? { title: raw.title.trim().slice(0, 80) } : {}),
      content: clean,
    });
  }
  return out.length > 0 ? out : undefined;
}

function truncateExtensionBadges(
  items: ActionExtensionBadge[] | undefined,
): ActionExtensionBadge[] | undefined {
  if (!items || items.length === 0) return undefined;
  const out: ActionExtensionBadge[] = [];
  for (const raw of items) {
    if (out.length >= MAX_EXTENSION_BADGES) break;
    const extId = raw.extensionId.trim().slice(0, 80);
    const text = raw.text.trim().slice(0, MAX_EXTENSION_BADGE_CHARS);
    if (!extId || !text) continue;
    out.push({
      extensionId: extId,
      text,
      ...(raw.tone ? { tone: raw.tone } : {}),
      ...(raw.spoiler ? { spoiler: true } : {}),
    });
  }
  return out.length > 0 ? out : undefined;
}

/**
 * 供 POST /api/saves/:id/turns/stream 在进入 streamSSE 之前完成 ActionIntent 的 Zod + 引用强校验与安全截断。
 */
export function validateAndNormalizeActionIntent(
  raw: unknown,
  wpMeta: WorldPackMeta,
): { ok: true; intent: ActionIntent } | { ok: false; error: string } {
  const parsed = ActionIntentRawSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      error: `行动载荷校验失败：${parsed.error.issues.map((x) => `${x.path.join('.') || 'body'}: ${x.message}`).join('；')}`,
    };
  }
  const data = parsed.data;
  if (data.stagedStateEvents && data.stagedStateEvents.length > 0) {
    const refCheck = validateUserStateEventsAgainstMeta(data.stagedStateEvents, wpMeta, {
      forbidDirectiveStateChanged: true,
    });
    if (!refCheck.ok) {
      return refCheck;
    }
  }

  const extensionContexts = truncateExtensionContexts(data.extensionContexts);
  const extensionBadges = truncateExtensionBadges(data.extensionBadges);
  const stagedStateEvents =
    data.stagedStateEvents && data.stagedStateEvents.length > 0 ? data.stagedStateEvents : undefined;

  const intent: ActionIntent = {
    text: data.text.trim().slice(0, 4000),
    ...(data.directorMode ? { directorMode: data.directorMode } : {}),
    ...(data.directorNote && data.directorNote.trim()
      ? { directorNote: data.directorNote.trim().slice(0, 800) }
      : {}),
    ...(data.pinnedDirectorNote?.trim() ? { pinnedDirectorNote: data.pinnedDirectorNote.trim().slice(0, 800) } : {}),
    ...(data.directorIntensity ? { directorIntensity: data.directorIntensity } : {}),
    ...(data.suppressSpark !== undefined ? { suppressSpark: data.suppressSpark } : {}),
    ...(data.manualSpark ? { manualSpark: data.manualSpark } : {}),
    ...(data.endActiveSpark !== undefined ? { endActiveSpark: data.endActiveSpark } : {}),
    ...(data.explicitSkill
      ? {
          explicitSkill: {
            skillId: data.explicitSkill.skillId,
            ...(data.explicitSkill.targetName && data.explicitSkill.targetName.trim()
              ? { targetName: data.explicitSkill.targetName.trim().slice(0, 80) }
              : {}),
          },
        }
      : {}),
    ...(extensionContexts ? { extensionContexts } : {}),
    ...(extensionBadges ? { extensionBadges } : {}),
    ...(stagedStateEvents ? { stagedStateEvents } : {}),
  };

  return { ok: true, intent };
}

/**
 * 供 POST /api/saves/:id/regenerate/stream 在进入 generateTurnFromParent 之前清洗继承的扩展上下文、徽章与 stagedStateEvents：
 * 兼容在线编辑已删改的自定义模块或指标（单条跳过失效引用而不令重生成整体失败），并经双归并器完成规范名归一化。
 */
export function sanitizeInheritedActionIntent(params: {
  intent: ActionIntent;
  wpMeta: WorldPackMeta;
  charCanonicalizer: EntityCanonicalizer;
  weCanonicalizer: WorldEntityCanonicalizer;
}): ActionIntent {
  const { intent, wpMeta, charCanonicalizer, weCanonicalizer } = params;
  const extensionContexts = truncateExtensionContexts(
    Array.isArray(intent.extensionContexts)
      ? intent.extensionContexts.filter(
          (x) =>
            x &&
            typeof x.extensionId === 'string' &&
            x.extensionId.trim() &&
            typeof x.content === 'string' &&
            x.content.trim(),
        )
      : undefined,
  );
  const extensionBadges = truncateExtensionBadges(
    Array.isArray(intent.extensionBadges)
      ? intent.extensionBadges.filter(
          (x) =>
            x &&
            typeof x.extensionId === 'string' &&
            x.extensionId.trim() &&
            typeof x.text === 'string' &&
            x.text.trim(),
        )
      : undefined,
  );

  const cleanedStaged: DomainEventPayload[] = [];
  if (Array.isArray(intent.stagedStateEvents)) {
    for (const rawEv of intent.stagedStateEvents.slice(0, MAX_USER_STATE_EVENTS)) {
      const parsed = DomainEventSchema.safeParse(rawEv);
      if (!parsed.success) continue;
      const check = validateUserStateEventsAgainstMeta([parsed.data], wpMeta, {
        forbidDirectiveStateChanged: true,
      });
      if (!check.ok) continue;
      cleanedStaged.push(
        weCanonicalizer.canonicalizeEvent(charCanonicalizer.canonicalizeEvent(parsed.data)),
      );
    }
  }

  return {
    text: intent.text,
    ...(intent.directorMode ? { directorMode: intent.directorMode } : {}),
    ...(intent.directorNote?.trim() ? { directorNote: intent.directorNote.trim().slice(0, 800) } : {}),
    ...(intent.pinnedDirectorNote?.trim() ? { pinnedDirectorNote: intent.pinnedDirectorNote.trim().slice(0, 800) } : {}),
    ...(intent.directorIntensity === 'off' || intent.directorIntensity === 'balanced' || intent.directorIntensity === 'dramatic' ? { directorIntensity: intent.directorIntensity } : {}),
    ...(typeof intent.suppressSpark === 'boolean' ? { suppressSpark: intent.suppressSpark } : {}),
    ...(intent.manualSpark && StorySparkSchema.safeParse(intent.manualSpark).success ? { manualSpark: intent.manualSpark } : {}),
    ...(typeof intent.endActiveSpark === 'boolean' ? { endActiveSpark: intent.endActiveSpark } : {}),
    ...(intent.explicitSkill ? { explicitSkill: intent.explicitSkill } : {}),
    ...(extensionContexts ? { extensionContexts } : {}),
    ...(extensionBadges ? { extensionBadges } : {}),
    ...(cleanedStaged.length > 0 ? { stagedStateEvents: cleanedStaged } : {}),
  };
}

const WORLD_ENTITY_KIND_LABEL: Record<string, string> = {
  place: '据点',
  faction: '势力',
  item: '道具',
  rule: '规则',
};

function describeSingleEventDiff(params: {
  prev: LiveWorldState;
  next: LiveWorldState;
  payload: DomainEventPayload;
  wpMeta: WorldPackMeta;
  charCanonicalizer: EntityCanonicalizer;
  weCanonicalizer: WorldEntityCanonicalizer;
}): string | null {
  const { prev, next, payload: p, wpMeta, charCanonicalizer, weCanonicalizer } = params;

  switch (p.type) {
    case 'DIRECTOR_PACING_STEPPED':
    case 'DIRECTOR_CUE_RECORDED':
      return null;
    case 'STORY_ARC_UPDATED':
      return p.arcCompass === null ? '篇章指南针已清空' : p.arcCompass?.title || `里程碑完成：${p.completedMilestoneIds?.join('、') || ''}`;
    case 'METER_CHANGED': {
      const scope = p.scope ?? 'protagonist';
      const parts: string[] = [];
      if (scope === 'protagonist') {
        const def = (wpMeta.meters || []).find((m) => m.key === p.meterKey);
        const defVal = resolveMeterDefault(def);
        const beforeVal = prev.protagonist.meters[p.meterKey] ?? defVal;
        const afterVal = next.protagonist.meters[p.meterKey] ?? defVal;
        if (beforeVal !== afterVal) {
          const unit = def?.unit || '';
          const diff = afterVal - beforeVal;
          const label = def?.label || p.meterKey;
          parts.push(
            `指标「${label}」：${beforeVal}${unit} → ${afterVal}${unit}（${diff >= 0 ? '+' : ''}${diff}${p.reason ? `；${p.reason}` : ''}）`,
          );
        }
        if (prev.protagonist.health !== next.protagonist.health && next.protagonist.health) {
          parts.push(`身体状态：${prev.protagonist.health || '常规'} → ${next.protagonist.health}`);
        }
        if (prev.protagonist.rankTitle !== next.protagonist.rankTitle && next.protagonist.rankTitle) {
          parts.push(`身份头衔：${prev.protagonist.rankTitle || '无'} → ${next.protagonist.rankTitle}`);
        }
        if (prev.protagonist.currentFocus !== next.protagonist.currentFocus && next.protagonist.currentFocus) {
          parts.push(`当前重心 → ${next.protagonist.currentFocus}`);
        }
      } else if (scope === 'character' && p.target) {
        const cname = charCanonicalizer.canonicalizeName(p.target);
        const def = (wpMeta.characterMetrics || []).find((m) => m.key === p.meterKey);
        const defVal = resolveMeterDefault(def);
        const beforeVal = prev.characters[cname]?.metrics?.[p.meterKey] ?? defVal;
        const afterVal = next.characters[cname]?.metrics?.[p.meterKey] ?? defVal;
        if (beforeVal !== afterVal) {
          const unit = def?.unit || '';
          const diff = afterVal - beforeVal;
          const label = def?.label || p.meterKey;
          parts.push(
            `[角色·${cname}] 指标「${label}」：${beforeVal}${unit} → ${afterVal}${unit}（${diff >= 0 ? '+' : ''}${diff}${p.reason ? `；${p.reason}` : ''}）`,
          );
        }
      } else if (scope === 'faction' && p.target) {
        const fname = weCanonicalizer.canonicalizeName('faction', p.target);
        const key = makeWorldEntityKey('faction', fname);
        const def = (wpMeta.factionMetrics || []).find((m) => m.key === p.meterKey);
        const defVal = resolveMeterDefault(def);
        const beforeVal = prev.worldEntities?.[key]?.metrics?.[p.meterKey] ?? defVal;
        const afterVal = next.worldEntities?.[key]?.metrics?.[p.meterKey] ?? defVal;
        if (beforeVal !== afterVal) {
          const unit = def?.unit || '';
          const diff = afterVal - beforeVal;
          const label = def?.label || p.meterKey;
          parts.push(
            `[势力·${fname}] 指标「${label}」：${beforeVal}${unit} → ${afterVal}${unit}（${diff >= 0 ? '+' : ''}${diff}${p.reason ? `；${p.reason}` : ''}）`,
          );
        }
      }
      return parts.length > 0 ? parts.join('；') : null;
    }

    case 'WORLD_ENTITY_UPSERTED': {
      const cname = weCanonicalizer.canonicalizeName(p.kind, p.name);
      if (!cname) return null;
      const key = makeWorldEntityKey(p.kind, cname);
      const before = prev.worldEntities?.[key];
      const after = next.worldEntities?.[key];
      if (!after) return null;
      const kindLabel = WORLD_ENTITY_KIND_LABEL[p.kind] || p.kind;
      if (!before) {
        return `新增${kindLabel}「${after.name}」${after.count !== undefined ? ` ×${after.count}` : ''}${after.status !== 'active' ? ` [${after.status}]` : ''}${after.owner ? `（归属：${after.owner}）` : ''}`;
      }
      const changes: string[] = [];
      if (before.count !== after.count) {
        changes.push(`数量 ${before.count ?? 1} → ${after.count ?? 0}`);
      }
      if (before.status !== after.status) {
        changes.push(`状态 ${before.status} → ${after.status}`);
      }
      if (before.owner !== after.owner) {
        changes.push(`归属 ${before.owner || '无'} → ${after.owner || '无'}`);
      }
      if (before.region !== after.region) {
        changes.push(`大区 ${before.region || '通用'} → ${after.region || '通用'}`);
      }
      if (before.tag !== after.tag) {
        changes.push(`标签 → ${after.tag || '无'}`);
      }
      if (before.summary !== after.summary) {
        changes.push(`摘要 → ${after.summary.slice(0, 48)}`);
      }
      if (before.detail !== after.detail) {
        changes.push('细则已更新');
      }
      if (changes.length === 0) return null;
      return `${kindLabel}「${after.name}」：${changes.join('，')}`;
    }

    case 'MODULE_UPDATED': {
      const modDef = (wpMeta.customModules || []).find((m) => m.id === p.moduleId);
      if (!modDef) return null;
      const before = prev.modules?.[modDef.id];
      const after = next.modules?.[modDef.id];
      if (JSON.stringify(before ?? null) === JSON.stringify(after ?? null)) return null;
      const modLabel = modDef.label || modDef.id;

      if (modDef.schema === 'kv_map') {
        const bVal = before?.kind === 'kv_map' ? before.entries[p.key] : undefined;
        const aVal = after?.kind === 'kv_map' ? after.entries[p.key] : undefined;
        if (bVal === aVal) return null;
        return aVal === undefined
          ? `模块「${modLabel}」移除字段 ${p.key}`
          : `模块「${modLabel}」.${p.key}：${bVal ?? '空'} → ${aVal}`;
      }
      if (modDef.schema === 'metric_map') {
        const fieldDef = modDef.fields?.find((f) => f.key === p.key);
        const defVal = Number(resolveModuleFieldDefault(fieldDef, 'metric_map'));
        const bVal = before?.kind === 'metric_map' ? before.values[p.key] : undefined;
        const aVal = after?.kind === 'metric_map' ? after.values[p.key] : undefined;
        if (bVal === aVal) return null;
        if (aVal === undefined) {
          return `模块「${modLabel}」移除数值 ${p.key}`;
        }
        const fromVal = bVal ?? defVal;
        const diff = aVal - fromVal;
        return `模块「${modLabel}」.${fieldDef?.label || p.key}：${fromVal} → ${aVal}（${diff >= 0 ? '+' : ''}${diff}）`;
      }
      // item_list
      const bItem = before?.kind === 'item_list' ? before.items.find((it) => it.name === p.key) : undefined;
      const aItem = after?.kind === 'item_list' ? after.items.find((it) => it.name === p.key) : undefined;
      if (!bItem && !aItem) return null;
      if (bItem && !aItem) {
        return `模块「${modLabel}」消耗/移除「${p.key}」${bItem.count !== undefined ? `（原 ×${bItem.count}）` : ''}`;
      }
      if (!bItem && aItem) {
        return `模块「${modLabel}」新增「${aItem.name}」${aItem.count !== undefined ? ` ×${aItem.count}` : ''}`;
      }
      const itemChanges: string[] = [];
      if (bItem!.count !== aItem!.count) {
        itemChanges.push(`数量 ${bItem!.count ?? 1} → ${aItem!.count ?? 1}`);
      }
      if (bItem!.detail !== aItem!.detail) {
        itemChanges.push(`说明 → ${aItem!.detail.slice(0, 40)}`);
      }
      if (bItem!.tag !== aItem!.tag) {
        itemChanges.push(`标签 → ${aItem!.tag || '无'}`);
      }
      if (itemChanges.length === 0) return null;
      return `模块「${modLabel}」·「${aItem!.name}」：${itemChanges.join('，')}`;
    }

    case 'CLOCK_ADVANCED': {
      const changes: string[] = [];
      if (prev.world.eraDate !== next.world.eraDate) changes.push(`时间 ${prev.world.eraDate} → ${next.world.eraDate}`);
      if (prev.world.elapsedDays !== next.world.elapsedDays) {
        changes.push(`天数 ${prev.world.elapsedDays} → ${next.world.elapsedDays}`);
      }
      if (prev.world.location !== next.world.location) changes.push(`地点 ${prev.world.location} → ${next.world.location}`);
      if (prev.world.region !== next.world.region) changes.push(`大区 ${prev.world.region || '默认'} → ${next.world.region || '默认'}`);
      if (prev.world.weather !== next.world.weather) changes.push(`天气 ${prev.world.weather} → ${next.world.weather}`);
      if (prev.world.phase !== next.world.phase) changes.push(`阶段 ${prev.world.phase} → ${next.world.phase}`);
      if (prev.world.scriptState !== next.world.scriptState) {
        changes.push(`剧情态 ${prev.world.scriptState} → ${next.world.scriptState}`);
      }
      return changes.length > 0 ? `时空推进：${changes.join('，')}` : null;
    }

    case 'PROTAGONIST_UPDATED': {
      const changes: string[] = [];
      if (prev.protagonist.health !== next.protagonist.health) changes.push(`身体 → ${next.protagonist.health || '常规'}`);
      if (prev.protagonist.rankTitle !== next.protagonist.rankTitle) changes.push(`头衔 → ${next.protagonist.rankTitle || '无'}`);
      if (prev.protagonist.currentFocus !== next.protagonist.currentFocus) {
        changes.push(`重心 → ${next.protagonist.currentFocus || '无'}`);
      }
      return changes.length > 0 ? `主角状态：${changes.join('，')}` : null;
    }

    case 'BUCKET_UPDATED': {
      const bVal = prev.buckets[p.bucketKey]?.[p.entryKey];
      const aVal = next.buckets[p.bucketKey]?.[p.entryKey];
      if (bVal === aVal) return null;
      const bLabel = (wpMeta.buckets || []).find((b) => b.key === p.bucketKey)?.label || p.bucketKey;
      return `账本「${bLabel}」.${p.entryKey}：${bVal ?? '空'} → ${aVal}`;
    }

    case 'ENTITY_UPDATED':
    case 'NPC_CREATED': {
      const cname = charCanonicalizer.canonicalizeName(p.name);
      if (JSON.stringify(prev.characters[cname] ?? null) === JSON.stringify(next.characters[cname] ?? null)) {
        return null;
      }
      return p.type === 'NPC_CREATED'
        ? `新增人物「${cname}」（${p.role}）`
        : `人物「${cname}」状态已更新`;
    }

    case 'ENTITY_DIED': {
      const cname = charCanonicalizer.canonicalizeName(p.name);
      if (
        prev.characters[cname]?.status === next.characters[cname]?.status &&
        prev.tombstones.length === next.tombstones.length
      ) {
        return null;
      }
      return `人物「${cname}」已故（${p.tombstone}）`;
    }

    case 'OPEN_LOOP_UPSERTED': {
      const bLoop = prev.openLoops.find((l) => l.loopId === p.loopId);
      const aLoop = next.openLoops.find((l) => l.loopId === p.loopId);
      const stripTurn = (l: typeof bLoop) => (l ? { ...l, updatedTurnId: '' } : null);
      if (JSON.stringify(stripTurn(bLoop)) === JSON.stringify(stripTurn(aLoop))) return null;
      return `未决事项「${p.title}」[${p.status}]`;
    }

    case 'FACT_LEARNED': {
      const bFact = prev.epistemicFacts.find((f) => f.factId === p.factId);
      const aFact = next.epistemicFacts.find((f) => f.factId === p.factId);
      const stripTurn = (f: typeof bFact) => (f ? { ...f, updatedTurnId: '' } : null);
      if (JSON.stringify(stripTurn(bFact)) === JSON.stringify(stripTurn(aFact))) return null;
      return `知情事实「${p.summary.slice(0, 48)}」[${p.visibility}]`;
    }

    case 'DIRECTIVE_STATE_CHANGED':
      return null;
  }
}

/**
 * 基于“第 ④ 段之前”的精确状态基线，对本回 stagedStateEvents 顺次投影并生成“段前 → 段后”有效变动摘要（自动跳过 no-op）。
 */
export function summarizeStagedStateEventsDiff(params: {
  stateBeforeStage4: LiveWorldState;
  stagedEvents: DomainEventPayload[];
  wpMeta: WorldPackMeta;
  allEntities: WorldPackEntity[];
  charCanonicalizer: EntityCanonicalizer;
  weCanonicalizer: WorldEntityCanonicalizer;
}): string[] {
  const { stateBeforeStage4, stagedEvents, wpMeta, allEntities, charCanonicalizer, weCanonicalizer } = params;
  if (stagedEvents.length === 0) return [];
  const lines: string[] = [];
  let cur = stateBeforeStage4;
  for (let i = 0; i < stagedEvents.length; i += 1) {
    const payload = stagedEvents[i];
    const synthetic: StoredDomainEvent = {
      id: `preview_stage4_${i}`,
      turnId: 'pending',
      layer: 0,
      seq: i + 1,
      payload,
      enabled: true,
      source: 'user_edit',
      createdAt: 0,
    };
    const next = projectWorldState(cur, [synthetic], {
      meta: wpMeta,
      allEntities,
      canonicalizeName: (n) => charCanonicalizer.canonicalizeName(n),
    });
    const line = describeSingleEventDiff({
      prev: cur,
      next,
      payload,
      wpMeta,
      charCanonicalizer,
      weCanonicalizer,
    });
    if (line) lines.push(line);
    cur = next;
  }
  return lines;
}

/**
 * 组装 <world_extension_context> 文本（展示严格分流：仅含微件 extensionContexts 与第 ④ 段 stagedStateEvents 有效变动摘要；无内容时严格 0 字节）。
 */
export function buildWorldExtensionContextText(params: {
  actionIntent: ActionIntent;
  stateBeforeStage4: LiveWorldState;
  stagedEvents: DomainEventPayload[];
  wpMeta: WorldPackMeta;
  allEntities: WorldPackEntity[];
  charCanonicalizer: EntityCanonicalizer;
  weCanonicalizer: WorldEntityCanonicalizer;
}): string {
  const { actionIntent, stateBeforeStage4, stagedEvents, wpMeta, allEntities, charCanonicalizer, weCanonicalizer } =
    params;
  const parts: string[] = [];

  for (const item of actionIntent.extensionContexts || []) {
    const content = item.content.trim();
    if (!content) continue;
    const heading = item.title?.trim() || item.extensionId;
    parts.push(`【扩展面板·${heading}】\n${content}`);
  }

  const diffLines = summarizeStagedStateEventsDiff({
    stateBeforeStage4,
    stagedEvents,
    wpMeta,
    allEntities,
    charCanonicalizer,
    weCanonicalizer,
  });
  if (diffLines.length > 0) {
    parts.push(
      `【本回合已确定性结算的状态变更（落笔即以此为实况，切勿反向改写）】\n${diffLines.map((l) => `- ${l}`).join('\n')}`,
    );
  }

  return parts.join('\n\n');
}

/**
 * 供 Pass 3 场记 user 消息使用的 <turn_layer0_settled> 回执摘要（零系统前缀污染，避免重复扣发或回退阶段）。
 */
export function formatLayer0SettledReceipt(
  layer0Events: StoredDomainEvent[],
  wpMeta: WorldPackMeta,
): string {
  if (layer0Events.length === 0) return '';
  const lines: string[] = [];
  for (const ev of layer0Events) {
    const p = ev.payload;
    switch (p.type) {
      case 'DIRECTOR_PACING_STEPPED':
        break;
      case 'METER_CHANGED': {
        const scope = p.scope ?? 'protagonist';
        const defs =
          scope === 'character'
            ? wpMeta.characterMetrics
            : scope === 'faction'
              ? wpMeta.factionMetrics
              : wpMeta.meters;
        const label = defs?.find((m) => m.key === p.meterKey)?.label || p.meterKey;
        const targetPart = scope !== 'protagonist' && p.target ? `${p.target}·` : '';
        const valPart =
          p.setValue !== undefined ? `设为 ${p.setValue}` : `${p.delta >= 0 ? '+' : ''}${p.delta}`;
        lines.push(`- [指标] ${targetPart}${label} ${valPart}${p.reason ? `（${p.reason}）` : ''}`);
        break;
      }
      case 'WORLD_ENTITY_UPSERTED': {
        const kindLabel = WORLD_ENTITY_KIND_LABEL[p.kind] || p.kind;
        const qtyPart =
          p.count !== undefined
            ? ` ×${p.count}`
            : p.countDelta !== undefined
              ? ` ${p.countDelta >= 0 ? '+' : ''}${p.countDelta}`
              : '';
        lines.push(
          `- [${kindLabel}] ${p.name}${qtyPart}${p.status && p.status !== 'active' ? ` [${p.status}]` : ''}`,
        );
        break;
      }
      case 'MODULE_UPDATED': {
        const modLabel = (wpMeta.customModules || []).find((m) => m.id === p.moduleId)?.label || p.moduleId;
        const qtyPart =
          p.op === 'remove'
            ? `移除 ${p.key}`
            : p.delta !== undefined
              ? `${p.key} ${p.delta >= 0 ? '+' : ''}${p.delta}`
              : p.count !== undefined
                ? `${p.key} ×${p.count}`
                : p.countDelta !== undefined
                  ? `${p.key} ${p.countDelta >= 0 ? '+' : ''}${p.countDelta}`
                  : p.value !== undefined
                    ? `${p.key} = ${String(p.value)}`
                    : p.key;
        lines.push(`- [模块] ${modLabel} · ${qtyPart}`);
        break;
      }
      case 'CLOCK_ADVANCED': {
        const segs: string[] = [];
        if (p.phase !== undefined) segs.push(`阶段→${p.phase}`);
        if (p.scriptState) segs.push(`剧情态→${p.scriptState}`);
        if (p.region) segs.push(`大区→${p.region}`);
        if (p.location) segs.push(`地点→${p.location}`);
        if (p.daysDelta) segs.push(`+${p.daysDelta}日`);
        if (segs.length > 0) lines.push(`- [时空/阶段] ${segs.join('，')}`);
        break;
      }
      case 'BUCKET_UPDATED': {
        const bLabel = (wpMeta.buckets || []).find((b) => b.key === p.bucketKey)?.label || p.bucketKey;
        lines.push(`- [账本] ${bLabel}.${p.entryKey} = ${p.value}`);
        break;
      }
      case 'DIRECTIVE_STATE_CHANGED': {
        const title = (wpMeta.storyDirectives || []).find((d) => d.id === p.directiveId)?.title || p.directiveId;
        lines.push(`- [剧情指令] ${title} → ${p.status}${p.note ? `（${p.note}）` : ''}`);
        break;
      }
      default:
        lines.push(`- [${p.type}] 已于回合诞生期确定性写入`);
        break;
    }
  }
  return lines.join('\n');
}
