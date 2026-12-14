import type {
  ConditionSpec,
  LiveWorldState,
  StateEffect,
  WorldPackEntity,
  WorldPackMeta,
  WorldPackOpening,
  WorldPackRelation,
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

export function scanProtagonistRenameReferences(params: {
  meta: WorldPackMeta;
  initialState: LiveWorldState;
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
  if (params.initialState.protagonist.name === from) {
    structural.push('初始状态主角姓名');
    const exactOwners = Object.values(params.initialState.worldEntities || {}).filter((entity) => entity.owner === from);
    if (exactOwners.length > 0) {
      structural.push(`初始世界实体物主（${exactOwners.map((entity) => entity.name).join('、')}）`);
    }
  }
  for (const module of params.meta.customModules || []) {
    collectConditionReferences(module.activeWhen, `模块「${module.label}」.activeWhen`, from, literal);
  }
  for (const directive of params.meta.storyDirectives || []) {
    collectConditionReferences(directive.condition, `指令「${directive.title}」.condition`, from, literal);
    collectConditionReferences(directive.resolvedCondition, `指令「${directive.title}」.resolvedCondition`, from, literal);
    collectEffectReferences(directive.onFireEffects, `指令「${directive.title}」`, from, literal);
  }
  for (const entity of params.entities || []) {
    collectConditionReferences(entity.triggers ?? undefined, `词条「${entity.comment}」.triggers`, from, literal);
    if (entity.category === 'character' && [entity.comment, ...entity.mvuNames, ...entity.aliases].some((name) => name.trim() === from)) {
      literal.push(`人物档案「${entity.comment}」的名称 / 别名`);
    }
  }
  for (const relation of params.relations || []) {
    if (relation.fromName === from || relation.toName === from) {
      literal.push(`人物关系「${relation.fromName} → ${relation.toName}」`);
    }
  }
  for (const opening of params.openings || []) {
    if (opening.content.includes(from)) literal.push(`开场白「${opening.title}」正文`);
  }
  return { structural, literal: [...new Set(literal)] };
}
