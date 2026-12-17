import type { NarrativeSpec } from './types.js';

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
