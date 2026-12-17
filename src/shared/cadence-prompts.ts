import type { NarrativeSpec } from './types.js';
import { resolveTargetCharBounds } from './world-capabilities.js';

export type NarrativeCadence = 'novel' | 'dialogue';

export interface CadencePrompts {
  novel?: string;
  dialogue?: string;
}

export const DEFAULT_CADENCE_PROMPTS: Record<NarrativeCadence, string> = {
  novel:
    '当前为长篇小说叙事形态：保持场景纵深、感官质感与多轮因果推进；重点场次细写神态停顿与局势张力，合理铺垫环境氛围与人物心理潜台词，确保单回有完整起伏与留白余韵。',
  dialogue:
    '当前为紧凑对话推进形态：以有来有往的鲜活对白、即时微动作与轻快交互为主导，旁白克制精炼、不铺陈冗长景物或总结，加快来回过招节奏。',
};

/**
 * 归一化叙事形态自定义提示词：仅保留 novel/dialogue 两个键；
 * .trim() 为空即删除对应子键，两键全空则返回 undefined（不保留空对象）。
 */
export function normalizeCadencePrompts(raw: unknown): CadencePrompts | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const src = raw as Record<string, unknown>;
  const out: CadencePrompts = {};
  for (const key of ['novel', 'dialogue'] as const) {
    const value = src[key];
    if (typeof value !== 'string') continue;
    const clean = value.trim().slice(0, 4000);
    if (clean) out[key] = clean;
  }
  return out.novel || out.dialogue ? out : undefined;
}

export function resolveEffectiveCadencePrompt(
  cadence: NarrativeCadence | undefined,
  source?:
    | Pick<NarrativeSpec, 'cadencePrompts'>
    | Pick<{ spec?: NarrativeSpec }, 'spec'>
    | null,
): string {
  const effective: NarrativeCadence = cadence === 'dialogue' ? 'dialogue' : 'novel';
  const spec =
    source && typeof source === 'object' && 'spec' in source
      ? (source as { spec?: NarrativeSpec }).spec
      : (source as Pick<NarrativeSpec, 'cadencePrompts'> | null | undefined);
  const custom = spec?.cadencePrompts?.[effective]?.trim();
  return custom || DEFAULT_CADENCE_PROMPTS[effective];
}

export type CadenceSpecLike = Pick<
  NarrativeSpec,
  'targetMinChars' | 'targetMaxChars' | 'narrativeCadence' | 'cadencePrompts' | 'injectCadencePrompt'
>;

/**
 * 叙事形态提示词注入唯一裁决：
 * - 显式 injectCadencePrompt === false：始终不注入；
 * - 显式 injectCadencePrompt === true：始终注入有效形态提示词；
 * - 缺省（undefined）：保持既有条件，仅当手动指定 novel/dialogue 或存在对应自定义文案时注入。
 */
export function shouldInjectCadencePrompt(
  spec: Pick<NarrativeSpec, 'narrativeCadence' | 'cadencePrompts' | 'injectCadencePrompt'> | null | undefined,
  effectiveCadence: NarrativeCadence,
): boolean {
  if (spec?.injectCadencePrompt === false) return false;
  if (spec?.injectCadencePrompt === true) return true;
  const explicit = spec?.narrativeCadence === 'novel' || spec?.narrativeCadence === 'dialogue';
  const custom = Boolean(spec?.cadencePrompts?.[effectiveCadence]?.trim());
  return explicit || custom;
}

export interface CadenceDecision {
  effectiveCadence: NarrativeCadence;
  source: 'manual' | 'auto';
  reason: string;
  directorSummary: string;
  injectPrompt: boolean;
}

const CADENCE_LABELS: Record<NarrativeCadence, string> = {
  novel: '小说叙事',
  dialogue: '对话节奏',
};

/**
 * 白盒化叙事模式判定与导演节奏影响摘要（与 story-director.resolveEffectiveNarrativeCadence 同源规则）：
 * 手动指定优先；否则按单回篇幅上下限自动判断（上限 ≤600 或最小 <500 判为对话节奏）。
 */
export function describeCadenceDecision(spec: CadenceSpecLike | null | undefined): CadenceDecision {
  const manual = spec?.narrativeCadence;
  let effectiveCadence: NarrativeCadence;
  let source: 'manual' | 'auto';
  let reason: string;

  if (manual === 'novel' || manual === 'dialogue') {
    effectiveCadence = manual;
    source = 'manual';
    reason = `已手动指定：${CADENCE_LABELS[manual]}`;
  } else {
    source = 'auto';
    const bounds = resolveTargetCharBounds({
      presetSpec: spec
        ? { targetMinChars: spec.targetMinChars, targetMaxChars: spec.targetMaxChars }
        : undefined,
      writerPresetMinChars: spec?.targetMinChars ?? 1200,
      writerPresetMaxChars: spec?.targetMaxChars,
    });
    effectiveCadence =
      (bounds.maxChars !== undefined && bounds.maxChars <= 600) || bounds.minChars < 500
        ? 'dialogue'
        : 'novel';
    const rangeText = bounds.maxChars !== undefined
      ? `单回最小 ≥ ${bounds.minChars} 字、上限 ≤ ${bounds.maxChars} 字`
      : `单回最小 ≥ ${bounds.minChars} 字（上限不封顶）`;
    reason = `自动判断：${rangeText} → ${CADENCE_LABELS[effectiveCadence]}`;
  }

  const directorSummary =
    effectiveCadence === 'dialogue'
      ? '导演节奏：按对话节奏推进，压缩景物铺陈与旁白总结，加快人物一来一回过招与即时微动作。'
      : '导演节奏：按小说叙事推进，保留场景纵深、感官铺垫与多轮因果张力，重点场次允许展开细写与留白。';

  return {
    effectiveCadence,
    source,
    reason,
    directorSummary,
    injectPrompt: shouldInjectCadencePrompt(spec, effectiveCadence),
  };
}
