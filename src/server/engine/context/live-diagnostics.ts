import {
  cleanEntityDisplayName,
  makeWorldEntityKey,
  resolveWorldCapabilities,
  STATIC_TO_WORLD_ENTITY_KIND,
} from '../../../shared/world-capabilities.js';
import type {
  DirectiveEvaluationDetail,
  LiveWorldState,
  WorldPackEntity,
  WorldPackMeta,
} from '../../../shared/types.js';
import {
  EntityCanonicalizer,
  WorldEntityCanonicalizer,
} from '../entity-canonicalizer.js';
import {
  evaluateActiveCustomModules,
  evaluateStoryDirectives,
} from './condition-evaluator.js';

export interface SaveLiveDiagnostics {
  directiveEvaluations: DirectiveEvaluationDetail[];
  activeModuleIds: string[];
  staticEntityKeys: {
    characters: string[];
    worldEntities: string[];
  };
}

/**
 * 实时计算当前存档状态的剧情指令评估结果、激活自定义模块 ID 与静态词条主键集合。
 * 供 GET/POST 存档详情、state-events 与 orchestrator `prose_done` 共用，避免循环依赖。
 */
export function computeSaveLiveDiagnostics(params: {
  state: LiveWorldState;
  wpMeta: WorldPackMeta;
  allEntities: WorldPackEntity[];
  currentRegion: string;
}): SaveLiveDiagnostics {
  const { state, wpMeta, allEntities, currentRegion } = params;
  const charCanonicalizer = new EntityCanonicalizer({ entities: allEntities, state });
  const worldEntityCanonicalizer = new WorldEntityCanonicalizer({ entities: allEntities, state });
  const caps = resolveWorldCapabilities(wpMeta);
  const directiveEval = caps.directives
    ? evaluateStoryDirectives({
        meta: wpMeta,
        state,
        currentRegion,
        allEntities,
        charCanonicalizer,
        worldEntityCanonicalizer,
      })
    : null;
  const activeMods = evaluateActiveCustomModules({
    meta: wpMeta,
    state,
    currentRegion,
    allEntities,
    charCanonicalizer,
    worldEntityCanonicalizer,
  });

  const staticCharNames = new Set<string>();
  const staticWorldEntityKeys = new Set<string>();
  for (const e of allEntities) {
    if (e.category === 'character') {
      for (const mn of e.mvuNames || []) {
        const clean = mn.trim();
        if (clean) staticCharNames.add(clean);
      }
      const fallback = cleanEntityDisplayName(e).trim();
      if (fallback && (e.mvuNames?.length ?? 0) === 0) staticCharNames.add(fallback);
    } else {
      const kind = STATIC_TO_WORLD_ENTITY_KIND[e.category];
      if (kind) {
        const canonical = cleanEntityDisplayName(e).trim();
        if (canonical) staticWorldEntityKeys.add(makeWorldEntityKey(kind, canonical));
      }
    }
  }

  return {
    directiveEvaluations: directiveEval?.evaluations || [],
    activeModuleIds: activeMods.activeModuleIds,
    staticEntityKeys: {
      characters: [...staticCharNames],
      worldEntities: [...staticWorldEntityKeys],
    },
  };
}
