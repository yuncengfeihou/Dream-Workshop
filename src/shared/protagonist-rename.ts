import type {
  ConditionSpec,
  StateEffect,
  WorldPackEntity,
  WorldPackMeta,
  WorldPackOpening,
  WorldPackRelation,
  WorldPackScenario,
} from './types.js';

export interface ProtagonistRenameImpact {
  structural: string[];
  literal: string[];
}

function collectConditionReferences(condition: ConditionSpec | undefined, path: string, from: string, out: string[]): void {
  if (!condition) return;
  for (const check of condition.worldEntityChecks || []) {
    if (check.owner === from) out.push(`${path}.worldEntityChecks（${check.name}的持有者）`);
  }
  for (const check of condition.characterChecks || []) {
    if (check.name === from) out.push(`${path}.characterChecks（${check.name}）`);
  }
  for (const check of condition.metricChecks || []) {
    if (check.target === from) out.push(`${path}.metricChecks（${check.key}的目标）`);
  }
  condition.anyOf?.forEach((branch, index) => {
    collectConditionReferences(branch, `${path}.anyOf[${index}]`, from, out);
  });
}

function collectEffectReferences(effects: StateEffect[] | undefined, path: string, from: string, out: string[]): void {
  effects?.forEach((effect, index) => {
    if (effect.kind === 'world_entity' && effect.owner === from) {
      out.push(`${path}.onFireEffects[${index}]（${effect.name}的持有者）`);
    }
    if (effect.kind === 'meter' && effect.target === from) {
      out.push(`${path}.onFireEffects[${index}]（${effect.meterKey}的目标）`);
    }
  });
}

function includesName(value: unknown, from: string): boolean {
  return typeof value === 'string' && value.includes(from);
}

export function scanProtagonistRenameReferences(params: {
  meta: WorldPackMeta;
  scenarios: WorldPackScenario[];
  entities?: WorldPackEntity[];
  relations?: WorldPackRelation[];
  openings?: WorldPackOpening[];
  from: string;
  to: string;
}): ProtagonistRenameImpact {
  const from = params.from.trim();
  const to = params.to.trim();
  if (!from || !to || from === to) return { structural: [], literal: [] };
  const structural: string[] = [];
  const literal: string[] = [];

  // 作品默认主角档案（原主档案词条解耦后的单一真源）
  if (includesName(params.meta.defaultProtagonistProfile, from)) {
    literal.push('作品默认主角档案（defaultProtagonistProfile）');
  }

  for (const scenario of params.scenarios || []) {
    const initialState = scenario.initialState;
    if (initialState.protagonist.name === from) {
      structural.push(`场景「${scenario.title}」初始状态主角姓名`);
      const exactOwners = Object.values(initialState.worldEntities || {}).filter((entity) => entity.owner === from);
      if (exactOwners.length > 0) {
        structural.push(`场景「${scenario.title}」初始世界实体物主（${exactOwners.map((entity) => entity.name).join('、')}）`);
      }
      for (const [charName, character] of Object.entries(initialState.characters || {})) {
        const stances = character.directedStances || {};
        const hitsStance = Object.entries(stances).some(
          ([key, stance]) => key === from || stance.toward === from,
        );
        if (hitsStance) structural.push(`场景「${scenario.title}」初始人物「${charName}」的定向态度（directedStances）`);
      }
      for (const loop of initialState.openLoops || []) {
        if (loop.owner === from || loop.counterparty === from) {
          structural.push(`场景「${scenario.title}」初始悬念「${loop.title}」的关联人物`);
        }
      }
      for (const fact of initialState.epistemicFacts || []) {
        const knownHit = (fact.knownBy || []).some((name) => name === from);
        const misconceptionHit = (fact.misconceptions || []).some((item) => item.holder === from);
        if (knownHit || misconceptionHit) {
          structural.push(`场景「${scenario.title}」初始认知事实「${fact.summary.slice(0, 18)}${fact.summary.length > 18 ? '…' : ''}」`);
        }
      }
    }
  }

  for (const module of params.meta.customModules || []) {
    collectConditionReferences(module.activeWhen, `模块「${module.label}」.activeWhen`, from, literal);
    if (
      includesName(module.label, from) ||
      includesName(module.chroniclerRule, from) ||
      includesName(module.writerRule, from)
    ) {
      literal.push(`模块「${module.label}」名称 / 规则文案`);
    }
  }
  for (const directive of params.meta.storyDirectives || []) {
    collectConditionReferences(directive.condition, `指令「${directive.title}」.condition`, from, literal);
    collectConditionReferences(directive.resolvedCondition, `指令「${directive.title}」.resolvedCondition`, from, literal);
    collectEffectReferences(directive.onFireEffects, `指令「${directive.title}」`, from, literal);
    if (includesName(directive.title, from) || includesName(directive.instruction, from)) {
      literal.push(`指令「${directive.title}」标题 / 指引正文`);
    }
  }
  for (const entity of params.entities || []) {
    collectConditionReferences(entity.triggers ?? undefined, `词条「${entity.comment}」.triggers`, from, literal);
    const nameFields = [entity.comment, ...(entity.mvuNames || []), ...(entity.aliases || [])];
    if (nameFields.some((value) => includesName(value, from))) {
      const label = entity.category === 'character' ? '人物档案' : '词条';
      literal.push(`${label}「${entity.comment}」的名称 / 别名`);
    }
    if (includesName(entity.card, from) || includesName(entity.content, from)) {
      literal.push(`词条「${entity.comment}」正文 / 卡面`);
    }
  }
  for (const relation of params.relations || []) {
    if (
      includesName(relation.fromName, from) ||
      includesName(relation.toName, from) ||
      includesName(relation.description, from)
    ) {
      literal.push(`人物关系「${relation.fromName} → ${relation.toName}」`);
    }
  }
  for (const opening of params.openings || []) {
    if (includesName(opening.content, from)) literal.push(`开场白「${opening.title}」正文`);
    if (includesName(opening.description, from)) literal.push(`开场白「${opening.title}」描述`);
    if (includesName(opening.title, from)) literal.push(`开场白「${opening.title}」标题`);
  }
  return { structural: [...new Set(structural)], literal: [...new Set(literal)] };
}
