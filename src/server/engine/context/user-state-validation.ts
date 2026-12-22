import { z } from 'zod';
import {
  makeWorldEntityKey,
  resolveMeterDefault,
  resolveModuleFieldDefault,
} from '../../../shared/world-capabilities.js';
import {
  ActionPluginStateOpCoreSchema,
  ActionPluginStateOpSchema,
  PLUGIN_ID_RE,
  type ActionPluginStateOp,
  type ProjectedPluginState,
} from '../../../shared/plugin-types.js';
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
  MAX_DIRECTOR_NOTE_CHARS,
  MAX_TURN_ACTION_TEXT_CHARS,
} from '../../../shared/ui-state.js';
import {
  EntityCanonicalizer,
  WorldEntityCanonicalizer,
} from '../entity-canonicalizer.js';
import { projectWorldState } from '../state-projector.js';

export const MAX_USER_STATE_EVENTS = 20;
export { MAX_TURN_ACTION_TEXT_CHARS, MAX_DIRECTOR_NOTE_CHARS };
export const MAX_EXTENSION_CONTEXT_ITEM_CHARS = 2000;
export const MAX_EXTENSION_CONTEXT_TOTAL_CHARS = 6000;
export const MAX_EXTENSION_BADGES = 6;
export const MAX_EXTENSION_BADGE_CHARS = 120;
/** 单次 L2 注入的插件状态块数量上限（与总字符预算共同防止上下文膨胀） */
export const MAX_PLUGIN_STATE_INJECTION_ITEMS = 32;

const ExtensionSourceSchema = z.enum(['worldpack_widget', 'application_plugin']);

const ActionExtensionContextItemSchema = z.object({
  extensionId: z.string().trim().min(1, 'extensionId 不能为空').max(80),
  title: z.string().trim().max(80).optional(),
  content: z.string().trim().min(1, 'extensionContexts.content 不能为空'),
  source: ExtensionSourceSchema.optional(),
});

const ActionExtensionBadgeSchema = z.object({
  extensionId: z.string().trim().min(1, 'extensionId 不能为空').max(80),
  text: z.string().trim().min(1, 'extensionBadges.text 不能为空'),
  tone: z.enum(['neutral', 'success', 'warn', 'danger']).optional(),
  spoiler: z.boolean().optional(),
  source: ExtensionSourceSchema.optional(),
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
  pluginStateOps: z.array(ActionPluginStateOpSchema).max(20).optional(),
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
      ...(raw.source === 'application_plugin' || raw.source === 'worldpack_widget'
        ? { source: raw.source }
        : {}),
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
      ...(raw.source === 'application_plugin' || raw.source === 'worldpack_widget'
        ? { source: raw.source }
        : {}),
    });
  }
  return out.length > 0 ? out : undefined;
}

/** 校验并规范化插件状态操作列表（≤20 条；校验 promptText 长度与 remove 到期语义）。 */
export function normalizePluginStateOps(
  rawOps: unknown,
  options?: { enabledPluginIds?: Set<string> },
): { ok: true; ops: ActionPluginStateOp[] } | { ok: false; error: string } {
  if (rawOps === undefined || rawOps === null) return { ok: true, ops: [] };
  if (!Array.isArray(rawOps)) return { ok: false, error: 'pluginStateOps 必须为数组' };
  if (rawOps.length > 20) return { ok: false, error: 'pluginStateOps 最多允许 20 条' };
  const out: ActionPluginStateOp[] = [];
  for (let i = 0; i < rawOps.length; i += 1) {
    const parsed = ActionPluginStateOpSchema.safeParse(rawOps[i]);
    if (!parsed.success) {
      return { ok: false, error: `pluginStateOps[${i}] 格式非法：${parsed.error.issues[0]?.message || '无效'}` };
    }
    const core = ActionPluginStateOpCoreSchema.safeParse({
      stateKey: parsed.data.stateKey,
      op: parsed.data.op,
      value: parsed.data.value,
      promptText: parsed.data.promptText,
      expiresAfterTurnIndex: parsed.data.expiresAfterTurnIndex,
    });
    if (!core.success) {
      return { ok: false, error: `pluginStateOps[${i}] 校验失败：${core.error.issues[0]?.message || '无效'}` };
    }
    if (!PLUGIN_ID_RE.test(parsed.data.pluginId)) {
      return { ok: false, error: `pluginStateOps[${i}].pluginId 非法` };
    }
    if (options?.enabledPluginIds && !options.enabledPluginIds.has(parsed.data.pluginId)) {
      continue;
    }
    const op: ActionPluginStateOp = {
      pluginId: parsed.data.pluginId,
      stateKey: parsed.data.stateKey.trim(),
      op: parsed.data.op,
      ...(parsed.data.op === 'set' && parsed.data.value !== undefined
        ? { value: parsed.data.value }
        : {}),
      ...(parsed.data.op === 'set' &&
      typeof parsed.data.promptText === 'string' &&
      parsed.data.promptText.trim()
        ? { promptText: parsed.data.promptText.trim().slice(0, 2000) }
        : {}),
      expiresAfterTurnIndex:
        parsed.data.op === 'set' &&
        typeof parsed.data.expiresAfterTurnIndex === 'number' &&
        Number.isInteger(parsed.data.expiresAfterTurnIndex)
          ? parsed.data.expiresAfterTurnIndex
          : null,
    };
    out.push(op);
  }
  return { ok: true, ops: out };
}

/**
 * 将本回冻结提交的 pluginStateOps 叠加到父血统投影结果之上（新回合 Pass 0 与覆盖重续第 N 回共用）：
 * - 与 SQL 重放语义一致：按操作顺序 set 覆盖同名状态、remove 删除；
 * - 全部叠加完毕后统一按 evalTurnIndex 筛除过期项（expiresAfterTurnIndex < evalTurnIndex），过期不复活旧值；
 * - 仅保留 enabledPluginIds 允许的插件状态。
 */
export function applyPluginStateOpsToProjection(
  projected: ProjectedPluginState[],
  ops: ActionPluginStateOp[] | undefined,
  evalTurnIndex: number,
  options?: { enabledPluginIds?: Set<string> | null },
): ProjectedPluginState[] {
  const enabled = options?.enabledPluginIds ?? null;
  const map = new Map<string, ProjectedPluginState>();
  for (const state of projected) {
    if (enabled && !enabled.has(state.pluginId)) continue;
    map.set(`${state.pluginId}\u0000${state.stateKey}`, state);
  }
  if (ops && ops.length > 0) {
    let seq = 0;
    for (const raw of ops) {
      const pluginId = String(raw.pluginId || '').trim();
      const stateKey = String(raw.stateKey || '').trim();
      if (!PLUGIN_ID_RE.test(pluginId) || !stateKey) continue;
      if (enabled && !enabled.has(pluginId)) continue;
      const key = `${pluginId}\u0000${stateKey}`;
      if (raw.op === 'remove') {
        map.delete(key);
        continue;
      }
      seq += 1;
      const promptText =
        typeof raw.promptText === 'string' && raw.promptText.trim()
          ? raw.promptText.trim().slice(0, MAX_EXTENSION_CONTEXT_ITEM_CHARS)
          : undefined;
      const expiresAfterTurnIndex =
        typeof raw.expiresAfterTurnIndex === 'number' && Number.isInteger(raw.expiresAfterTurnIndex)
          ? raw.expiresAfterTurnIndex
          : null;
      map.set(key, {
        pluginId,
        stateKey,
        ...(raw.value !== undefined ? { value: raw.value } : {}),
        ...(promptText !== undefined ? { promptText } : {}),
        expiresAfterTurnIndex,
        sourceTurnId: 'pending',
        seq,
      });
    }
  }
  const out: ProjectedPluginState[] = [];
  for (const state of map.values()) {
    if (state.expiresAfterTurnIndex !== null && state.expiresAfterTurnIndex < evalTurnIndex) {
      continue;
    }
    out.push(state);
  }
  out.sort((a, b) => {
    if (a.pluginId !== b.pluginId) return a.pluginId < b.pluginId ? -1 : 1;
    if (a.stateKey !== b.stateKey) return a.stateKey < b.stateKey ? -1 : 1;
    return a.seq - b.seq;
  });
  return out;
}

/**
 * 插件状态进入 L2 <world_extension_context> 前的统一预算裁剪：
 * - 与 extensionContexts 共享 MAX_EXTENSION_CONTEXT_TOTAL_CHARS 总预算（扩展上下文优先占用）；
 * - 单条 promptText ≤ MAX_EXTENSION_CONTEXT_ITEM_CHARS，最多注入 MAX_PLUGIN_STATE_INJECTION_ITEMS 条；
 * - 按投影结果的确定性顺序截断，保证多入口（Pass 1/Pass 2 与 TurnInspectSnapshot）内容一致。
 */
export function budgetPluginStatesForInjection(
  states: ProjectedPluginState[] | undefined,
  extensionContexts?: ActionExtensionContextItem[],
): ProjectedPluginState[] {
  if (!states || states.length === 0) return [];
  let used = 0;
  for (const item of extensionContexts || []) {
    const content = typeof item.content === 'string' ? item.content.trim() : '';
    if (content) used += content.length;
  }
  let remaining = Math.max(0, MAX_EXTENSION_CONTEXT_TOTAL_CHARS - used);
  const out: ProjectedPluginState[] = [];
  for (const state of states) {
    if (out.length >= MAX_PLUGIN_STATE_INJECTION_ITEMS) break;
    if (remaining <= 0) break;
    const prompt = state.promptText?.trim();
    if (!prompt) continue;
    const header = `【插件状态·${state.pluginId}·${state.stateKey}】\n`;
    const budget = remaining - header.length;
    if (budget <= 0) break;
    const sliced = prompt.slice(0, Math.min(MAX_EXTENSION_CONTEXT_ITEM_CHARS, budget));
    if (!sliced) continue;
    remaining -= header.length + sliced.length;
    out.push({ ...state, promptText: sliced });
  }
  return out;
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
  let pluginStateOps: ActionPluginStateOp[] | undefined;
  if (data.pluginStateOps !== undefined) {
    const normalized = normalizePluginStateOps(data.pluginStateOps);
    if (!normalized.ok) return { ok: false, error: normalized.error };
    pluginStateOps = normalized.ops.length > 0 ? normalized.ops : undefined;
  }

  const intent: ActionIntent = {
    text: data.text.trim().slice(0, MAX_TURN_ACTION_TEXT_CHARS),
    ...(data.directorMode ? { directorMode: data.directorMode } : {}),
    ...(data.directorNote && data.directorNote.trim()
      ? { directorNote: data.directorNote.trim().slice(0, MAX_DIRECTOR_NOTE_CHARS) }
      : {}),
    ...(data.pinnedDirectorNote?.trim() ? { pinnedDirectorNote: data.pinnedDirectorNote.trim().slice(0, MAX_DIRECTOR_NOTE_CHARS) } : {}),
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
    ...(pluginStateOps ? { pluginStateOps } : {}),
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
  /** 当前启用插件集合：过滤禁用/已删插件的 application_plugin 上下文（保留已发生判定记录与徽章） */
  enabledPluginIds?: Set<string>;
}): ActionIntent {
  const { intent, wpMeta, charCanonicalizer, weCanonicalizer, enabledPluginIds } = params;
  const extensionContexts = truncateExtensionContexts(
    Array.isArray(intent.extensionContexts)
      ? intent.extensionContexts.filter(
          (x) =>
            x &&
            typeof x.extensionId === 'string' &&
            x.extensionId.trim() &&
            typeof x.content === 'string' &&
            x.content.trim() &&
            !(
              enabledPluginIds &&
              x.source === 'application_plugin' &&
              !enabledPluginIds.has(x.extensionId)
            ),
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
  const normalizedOps = normalizePluginStateOps(intent.pluginStateOps, { enabledPluginIds });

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
    ...(intent.directorNote?.trim() ? { directorNote: intent.directorNote.trim().slice(0, MAX_DIRECTOR_NOTE_CHARS) } : {}),
    ...(intent.pinnedDirectorNote?.trim() ? { pinnedDirectorNote: intent.pinnedDirectorNote.trim().slice(0, MAX_DIRECTOR_NOTE_CHARS) } : {}),
    ...(intent.directorIntensity === 'off' || intent.directorIntensity === 'balanced' || intent.directorIntensity === 'dramatic' ? { directorIntensity: intent.directorIntensity } : {}),
    ...(typeof intent.suppressSpark === 'boolean' ? { suppressSpark: intent.suppressSpark } : {}),
    ...(intent.manualSpark && StorySparkSchema.safeParse(intent.manualSpark).success ? { manualSpark: intent.manualSpark } : {}),
    ...(typeof intent.endActiveSpark === 'boolean' ? { endActiveSpark: intent.endActiveSpark } : {}),
    ...(intent.explicitSkill ? { explicitSkill: intent.explicitSkill } : {}),
    ...(extensionContexts ? { extensionContexts } : {}),
    ...(extensionBadges ? { extensionBadges } : {}),
    ...(cleanedStaged.length > 0 ? { stagedStateEvents: cleanedStaged } : {}),
    ...(normalizedOps.ok && normalizedOps.ops.length > 0 ? { pluginStateOps: normalizedOps.ops } : {}),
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
        changes.push(`数量 ${before.count ?? '不限'} → ${after.count ?? '不限'}`);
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
      return `未决事项「${p.title}」[${p.status ?? aLoop?.status ?? bLoop?.status ?? 'open'}]`;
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
 * 组装 <world_extension_context> 文本（展示严格分流：仅含微件 extensionContexts、插件投影状态与第 ④ 段 stagedStateEvents 有效变动摘要；无内容时严格 0 字节）。
 */
export function buildWorldExtensionContextText(params: {
  actionIntent: ActionIntent;
  stateBeforeStage4: LiveWorldState;
  stagedEvents: DomainEventPayload[];
  wpMeta: WorldPackMeta;
  allEntities: WorldPackEntity[];
  charCanonicalizer: EntityCanonicalizer;
  weCanonicalizer: WorldEntityCanonicalizer;
  /** 应用插件经确定性投影后的状态文本块（仅 promptText 非空项进入 L2 热区） */
  pluginStates?: ProjectedPluginState[];
}): string {
  const {
    actionIntent,
    stateBeforeStage4,
    stagedEvents,
    wpMeta,
    allEntities,
    charCanonicalizer,
    weCanonicalizer,
    pluginStates,
  } = params;
  const parts: string[] = [];

  for (const item of actionIntent.extensionContexts || []) {
    const content = item.content.trim();
    if (!content) continue;
    const heading = item.title?.trim() || item.extensionId;
    const prefix = item.source === 'application_plugin' ? '插件上下文' : '扩展面板';
    parts.push(`【${prefix}·${heading}】\n${content}`);
  }

  for (const state of budgetPluginStatesForInjection(pluginStates, actionIntent.extensionContexts)) {
    const prompt = state.promptText?.trim();
    if (!prompt) continue;
    parts.push(`【插件状态·${state.pluginId}·${state.stateKey}】\n${prompt}`);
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
          p.count === null
            ? '（清除数量）'
            : p.count !== undefined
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
