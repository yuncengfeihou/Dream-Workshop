import {
  DomainEventSchema,
  type DomainEventPayload,
  type StateEffect,
  type WorldEntityKind,
  type WorldPackMeta,
} from './types.js';
import { isProtagonistPlaceholder } from './protagonist-placeholders.js';
import { resolveWorldCapabilities } from './world-capabilities.js';

export interface CompileStateEffectsContext {
  meta: WorldPackMeta;
  canonicalizeCharacter?: (name: string) => string;
  canonicalizeWorldEntity?: (kind: WorldEntityKind, name: string) => string;
  defaultReason?: string;
  /** 当前存档真实主角名：用于展开 owner / target 中的 {{user}} / {{protagonist}} 占位符 */
  protagonistName?: string;
}

function resolveProtagonistTarget(raw: string, protagonistName?: string): string {
  if (!isProtagonistPlaceholder(raw)) return raw;
  const name = typeof protagonistName === 'string' ? protagonistName.trim() : '';
  return name || raw;
}

const WORLD_ENTITY_KIND_LABEL: Record<WorldEntityKind, string> = {
  place: '据点',
  faction: '势力',
  item: '道具',
  rule: '规则',
};

/**
 * 纯函数编译器：将 StoryDirective.onFireEffects 编译为经能力精确裁剪与双归并器归一化的 DomainEventPayload[]。
 * - 按 resolveWorldCapabilities 精确裁剪：meter 按三作用域开关，world_entity 按 worldEntitiesEnabled + kinds，
 *   phase 按 storyPhases（scriptState 单独按 referenceTimeline 剥离而不误拦 phase），module 与 bucket 按声明直通；
 * - 绝不抛未捕获异常。
 */
export function compileStateEffectsToEvents(
  effects: StateEffect[] | undefined,
  ctx: CompileStateEffectsContext,
): DomainEventPayload[] {
  if (!Array.isArray(effects) || effects.length === 0) return [];
  const caps = resolveWorldCapabilities(ctx.meta);
  const out: DomainEventPayload[] = [];

  for (const eff of effects) {
    if (!eff || typeof eff !== 'object') continue;
    try {
      let raw: Record<string, unknown> | null = null;

      switch (eff.kind) {
        case 'meter': {
          const scope = eff.scope || 'protagonist';
          if (scope === 'protagonist' && !caps.protagonistMetrics) break;
          if (scope === 'character' && !caps.characterMetrics) break;
          if (scope === 'faction' && !caps.factionMetrics) break;
          const meterKey = String(eff.meterKey || '').trim();
          const val = Number(eff.value);
          if (!meterKey || !Number.isFinite(val)) break;
          let target: string | undefined;
          if (scope === 'character') {
            const rawTarget = resolveProtagonistTarget(String(eff.target || '').trim(), ctx.protagonistName);
            if (!rawTarget) break;
            target = ctx.canonicalizeCharacter ? ctx.canonicalizeCharacter(rawTarget) : rawTarget;
            if (!target) break;
          } else if (scope === 'faction') {
            const rawTarget = resolveProtagonistTarget(String(eff.target || '').trim(), ctx.protagonistName);
            if (!rawTarget) break;
            target = ctx.canonicalizeWorldEntity
              ? ctx.canonicalizeWorldEntity('faction', rawTarget)
              : rawTarget;
            if (!target) break;
          }
          const reason = (eff.reason || ctx.defaultReason || '').trim();
          if (eff.op === 'set') {
            raw = {
              type: 'METER_CHANGED',
              scope,
              ...(target ? { target } : {}),
              meterKey,
              delta: 0,
              setValue: val,
              reason,
            };
          } else {
            raw = {
              type: 'METER_CHANGED',
              scope,
              ...(target ? { target } : {}),
              meterKey,
              delta: Math.max(-10000, Math.min(10000, val)),
              reason,
            };
          }
          break;
        }

        case 'module': {
          const moduleId = String(eff.moduleId || '').trim();
          const key = String(eff.key || '').trim();
          if (!moduleId || !key) break;
          raw = {
            type: 'MODULE_UPDATED',
            moduleId,
            op: eff.op,
            key,
            ...(eff.value !== undefined ? { value: eff.value } : {}),
            ...(eff.delta !== undefined && Number.isFinite(Number(eff.delta))
              ? { delta: Number(eff.delta) }
              : {}),
            ...(eff.detail !== undefined ? { detail: eff.detail } : {}),
            ...(eff.tag !== undefined ? { tag: eff.tag } : {}),
            ...(eff.count !== undefined && Number.isInteger(Number(eff.count))
              ? { count: Number(eff.count) }
              : {}),
            ...(eff.countDelta !== undefined && Number.isInteger(Number(eff.countDelta))
              ? { countDelta: Math.max(-10000, Math.min(10000, Number(eff.countDelta))) }
              : {}),
            ...(ctx.defaultReason ? { reason: ctx.defaultReason } : {}),
          };
          break;
        }

        case 'phase': {
          if (!caps.storyPhases) break;
          const phase = Number(eff.phase);
          if (!Number.isInteger(phase) || phase < 1 || phase > 20) break;
          const scriptState =
            caps.referenceTimeline && typeof eff.scriptState === 'string' && eff.scriptState.trim()
              ? eff.scriptState.trim()
              : undefined;
          raw = {
            type: 'CLOCK_ADVANCED',
            daysDelta: 0,
            phase,
            ...(scriptState ? { scriptState } : {}),
          };
          break;
        }

        case 'world_entity': {
          if (!caps.worldEntitiesEnabled || !caps.worldEntityKinds.has(eff.entityKind)) break;
          const rawName = String(eff.name || '').trim();
          if (!rawName) break;
          const canonicalName = ctx.canonicalizeWorldEntity
            ? ctx.canonicalizeWorldEntity(eff.entityKind, rawName)
            : rawName;
          if (!canonicalName) break;
          const rawOwner =
            typeof eff.owner === 'string'
              ? resolveProtagonistTarget(eff.owner.trim(), ctx.protagonistName)
              : '';
          const canonicalOwner = rawOwner
            ? ctx.canonicalizeCharacter
              ? ctx.canonicalizeCharacter(rawOwner)
              : rawOwner
            : undefined;
          raw = {
            type: 'WORLD_ENTITY_UPSERTED',
            kind: eff.entityKind,
            name: canonicalName,
            ...(eff.status ? { status: eff.status } : {}),
            ...(eff.region?.trim() ? { region: eff.region.trim() } : {}),
            ...(canonicalOwner ? { owner: canonicalOwner } : {}),
            ...(eff.count !== undefined && Number.isInteger(Number(eff.count))
              ? { count: Number(eff.count) }
              : {}),
            ...(eff.countDelta !== undefined && Number.isInteger(Number(eff.countDelta))
              ? { countDelta: Math.max(-10000, Math.min(10000, Number(eff.countDelta))) }
              : {}),
            ...(typeof eff.consumeOnZero === 'boolean' ? { consumeOnZero: eff.consumeOnZero } : {}),
            ...(eff.tag?.trim() ? { tag: eff.tag.trim() } : {}),
            ...(eff.summary !== undefined ? { summary: eff.summary } : {}),
            ...(eff.detail !== undefined ? { detail: eff.detail } : {}),
          };
          break;
        }

        case 'bucket': {
          const bucketKey = String(eff.bucketKey || '').trim();
          const entryKey = String(eff.entryKey || '').trim();
          const value = String(eff.value || '').trim();
          if (!bucketKey || !entryKey || !value) break;
          raw = {
            type: 'BUCKET_UPDATED',
            bucketKey,
            entryKey,
            value,
          };
          break;
        }
      }

      if (raw) {
        const parsed = DomainEventSchema.safeParse(raw);
        if (parsed.success) {
          out.push(parsed.data);
        }
      }
    } catch {
      // 绝不抛未捕获异常阻断回合管线
    }
  }

  return out;
}

/**
 * 将 StateEffect[] 渲染为面向 Pass 2 `<story_directives>` 与 8C 规则试演台的简明只读摘要。
 */
export function summarizeStateEffects(
  effects: StateEffect[] | undefined,
  meta: WorldPackMeta,
): string[] {
  if (!Array.isArray(effects) || effects.length === 0) return [];
  const caps = resolveWorldCapabilities(meta);
  const lines: string[] = [];

  for (const eff of effects) {
    if (!eff || typeof eff !== 'object') continue;
    switch (eff.kind) {
      case 'meter': {
        const scope = eff.scope || 'protagonist';
        if (scope === 'protagonist' && !caps.protagonistMetrics) break;
        if (scope === 'character' && !caps.characterMetrics) break;
        if (scope === 'faction' && !caps.factionMetrics) break;
        const defs =
          scope === 'character'
            ? meta.characterMetrics
            : scope === 'faction'
              ? meta.factionMetrics
              : meta.meters;
        const def = defs?.find((m) => m.key === eff.meterKey);
        const label = def?.label || eff.meterKey;
        const unit = def?.unit || '';
        const targetName =
          scope === 'character' && eff.target
            ? resolveProtagonistTarget(eff.target.trim(), meta.protagonistName)
            : eff.target;
        const prefix = scope !== 'protagonist' && targetName ? `${targetName}·` : '';
        const valText =
          eff.op === 'set'
            ? `=${eff.value}${unit}`
            : `${eff.value >= 0 ? '+' : ''}${eff.value}${unit}`;
        lines.push(`${prefix}${label} ${valText}`);
        break;
      }

      case 'module': {
        const mod = (meta.customModules || []).find((m) => m.id === eff.moduleId);
        const modLabel = mod?.label || eff.moduleId;
        let detailPart = eff.key;
        if (eff.op === 'remove') {
          detailPart = `移除 ${eff.key}`;
        } else if (eff.op === 'delta') {
          const d = Number(eff.delta ?? 0);
          detailPart = `${eff.key} ${d >= 0 ? '+' : ''}${d}`;
        } else if (eff.op === 'set') {
          detailPart = `${eff.key}=${String(eff.value ?? '')}`;
        } else if (eff.op === 'upsert') {
          detailPart =
            eff.count !== undefined
              ? `${eff.key} ×${eff.count}`
              : eff.countDelta !== undefined
                ? `${eff.key} ${eff.countDelta >= 0 ? '+' : ''}${eff.countDelta}`
                : eff.key;
        }
        lines.push(`模块「${modLabel}」${detailPart}`);
        break;
      }

      case 'phase': {
        if (!caps.storyPhases) break;
        const phaseName = meta.phaseNames?.[eff.phase];
        const scriptPart =
          caps.referenceTimeline && eff.scriptState?.trim() ? `（${eff.scriptState.trim()}）` : '';
        lines.push(
          `阶段跃迁→第${eff.phase}阶段${phaseName ? `·${phaseName}` : ''}${scriptPart}`,
        );
        break;
      }

      case 'world_entity': {
        if (!caps.worldEntitiesEnabled || !caps.worldEntityKinds.has(eff.entityKind)) break;
        const kindLabel = WORLD_ENTITY_KIND_LABEL[eff.entityKind] || eff.entityKind;
        const qtyPart =
          eff.count !== undefined
            ? ` ×${eff.count}`
            : eff.countDelta !== undefined
              ? ` ${eff.countDelta >= 0 ? '+' : ''}${eff.countDelta}`
              : '';
        const stPart = eff.status && eff.status !== 'active' ? ` [${eff.status}]` : '';
        lines.push(`${kindLabel}「${eff.name}」${qtyPart}${stPart}`);
        break;
      }

      case 'bucket': {
        const bLabel = (meta.buckets || []).find((b) => b.key === eff.bucketKey)?.label || eff.bucketKey;
        lines.push(`账本「${bLabel}」${eff.entryKey}=${eff.value}`);
        break;
      }
    }
  }

  return lines;
}
