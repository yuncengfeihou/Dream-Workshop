import type { LiveWorldState, RouterProviderKind, WorldPackEntity, WorldPackMeta } from '../../shared/types.js';
import { getEngineConfig } from '../config.js';
import type { WorldPackStore } from '../db/worldpack.js';
import { callTextLlmJson } from './text-llm.js';
import { callJevBatch, type JevQuestion } from './jev.js';

const CHARACTER_SCORE_CRITERIA = [
  '0 = 无关或已退场',
  '1 = 仅远景顺口提及无需加载',
  '2 = 在场/暗指/被针对建议激活',
  '3 = 核心互动必须激活',
];

/**
 * 为语义路由器（Jev / llm_fast）补充已故退场名单、已收束旧事件与防字面误触标尺，
 * 减少路由器因字面共词给死人或已结旧线打高分。
 */
function buildRouterStateSuffix(state: LiveWorldState, meta?: WorldPackMeta): string {
  const deceased = new Set<string>();
  for (const t of state.tombstones || []) {
    const clean = t.split(/[（(]/)[0]?.trim();
    if (clean) deceased.add(clean);
  }
  for (const [name, c] of Object.entries(state.characters || {})) {
    if (c.status === '已故') deceased.add(name);
  }

  const resolvedEvents: string[] = [];
  if (meta?.buckets) {
    const plotKeys = meta.buckets.filter((b) => b.isPlotLedger).map((b) => b.key);
    for (const bk of plotKeys) {
      const ledger = state.buckets?.[bk] || {};
      for (const [evName, statusText] of Object.entries(ledger)) {
        if (/已改写|已按原著收束|已完结|已结束|已解决/.test(statusText)) {
          resolvedEvents.push(evName);
        }
      }
    }
  }

  const lines: string[] = [
    '〔防字面误触标尺：若人物仅在回忆、旧账或口头顺带提及而未实际在场，最高给 1 分；已故退场者与已收束旧事件除非本轮明确复盘追查，一律给低分〕',
  ];
  if (deceased.size > 0) {
    lines.push(`【已故永久退场名单（勿因字面提及高分激活）】${[...deceased].slice(0, 25).join('、')}`);
  }
  if (resolvedEvents.length > 0) {
    lines.push(`【已收束/已完结旧事件（勿因远景提及误触）】${resolvedEvents.slice(0, 20).join('、')}`);
  }
  return lines.join('\n');
}

export interface RouterRequest {
  querySurface: string;
  userInputText: string;
  sceneMap: Record<string, { desc: string; entries: string[] }>;
  entities: WorldPackEntity[];
  state: LiveWorldState;
  worldPack: WorldPackStore;
  currentRegion?: string;
  scenarioId?: string;
  signal?: AbortSignal;
}

export interface RouterResult {
  ok: boolean;
  provider: RouterProviderKind;
  usedFallback: boolean;
  latencyMs: number;
  sceneChoice?: { key: string; confidence: number };
  /** character: 0..3；非 character: 0..1 */
  entityScores: Record<string, number>;
  error?: string;
}

export interface RouterProvider {
  readonly kind: RouterProviderKind;
  routeEntities(req: RouterRequest): Promise<RouterResult>;
}

/**
 * 纯本地零外网图谱 + FTS5 路由（0ms 零延迟，可独立作为 `local_graph_fts` 模式或 Jev/LLM 故障无缝降级兜底）
 */
export class LocalGraphFtsRouterProvider implements RouterProvider {
  public readonly kind: RouterProviderKind = 'local_graph_fts';

  public async routeEntities(req: RouterRequest): Promise<RouterResult> {
    const startedAt = Date.now();
    const { querySurface, userInputText, sceneMap, entities, state, worldPack } = req;
    const entityScores: Record<string, number> = {};

    const ftsIds = worldPack.searchEntitiesByText(`${userInputText}\n${querySurface}`, 24, req.scenarioId);
    const ftsRankMap = new Map<string, number>();
    ftsIds.forEach((id, idx) => ftsRankMap.set(id, idx + 1));

    const locationText = state.world.location || '';

    for (const e of entities) {
      const names = [...(e.category === 'character' ? e.mvuNames : []), ...e.aliases].filter((n) => n && n.length >= 2);
      const keywords = e.keywords.filter((k) => k && k.length >= 2);
      const ftsRank = ftsRankMap.get(e.id);

      const nameInUser = names.some((n) => userInputText.includes(n));
      const nameInSurface = !nameInUser && names.some((n) => querySurface.includes(n));
      const kwInUser = keywords.some((k) => userInputText.includes(k));
      const kwInSurface = !kwInUser && keywords.some((k) => querySurface.includes(k));
      const locMatch = (e.attachedLocations || []).some(
        (loc) => loc && (locationText.includes(loc) || userInputText.includes(loc)),
      );

      if (e.category === 'character') {
        let score = 0;
        if (nameInUser) score = Math.max(score, 2.6);
        else if (nameInSurface) score = Math.max(score, 1.85);
        if (kwInUser) score = Math.max(score, 2.25);
        else if (kwInSurface) score = Math.max(score, 1.55);
        if (locMatch) score = Math.max(score, 2.4);
        if (ftsRank !== undefined) {
          const ftsBoost = Math.max(0.4, 1.8 - (ftsRank - 1) * 0.1);
          score = Math.max(score, ftsBoost);
        }

        // D1 (P3-9): 仅在本地 FTS 降级路由中，对尚未活跃登场的 hidden 短名角色防成语字面误触：
        // 若仅有 length<=2 短名/别名子串命中，且无驻地、无独立专属关键词、无 >=3 字长别名佐证，分数封顶 0.9
        const primaryName = e.mvuNames[0];
        const isLiveActive = Boolean(primaryName && state.characters[primaryName]?.status === '活跃');
        if (e.directoryVisibility === 'hidden' && !isLiveActive && !locMatch) {
          const shortNameSet = new Set(names.filter((n) => n.length <= 2));
          const hasLongNameHit = names.some(
            (n) => n.length >= 3 && (userInputText.includes(n) || querySurface.includes(n)),
          );
          const independentKws = keywords.filter((k) => !shortNameSet.has(k));
          const hasIndependentKwHit = independentKws.some(
            (k) => userInputText.includes(k) || querySurface.includes(k),
          );
          if (!hasLongNameHit && !hasIndependentKwHit && shortNameSet.size > 0) {
            score = Math.min(score, 0.9);
          }
        }

        if (score > 0) entityScores[e.id] = Number(Math.min(3, score).toFixed(3));
      } else {
        let p = 0;
        if (nameInUser || kwInUser) p = Math.max(p, 0.82);
        else if (nameInSurface || kwInSurface) p = Math.max(p, 0.62);
        if (locMatch) p = Math.max(p, 0.85);
        if (ftsRank !== undefined) {
          const ftsProb = Math.max(0.25, 0.72 - (ftsRank - 1) * 0.04);
          p = Math.max(p, ftsProb);
        }
        if (p > 0) entityScores[e.id] = Number(Math.min(1, p).toFixed(3));
      }
    }

    // 本地主场景分类匹配
    let sceneChoice: RouterResult['sceneChoice'];
    const sceneEntries = Object.entries(sceneMap);
    if (sceneEntries.length > 0) {
      let bestKey = '';
      let bestHits = 0;
      for (const [k, cfg] of sceneEntries) {
        const tokens = `${k} ${cfg.desc || ''}`
          .split(/[\s、，。·/()（）【】]+/)
          .filter((t) => t.length >= 2);
        let hits = 0;
        for (const t of tokens) {
          if (locationText.includes(t)) hits += 3;
          else if (userInputText.includes(t)) hits += 2;
          else if (querySurface.includes(t)) hits += 1;
        }
        if (hits > bestHits) {
          bestHits = hits;
          bestKey = k;
        }
      }
      if (bestKey && bestHits >= 2) {
        sceneChoice = {
          key: bestKey,
          confidence: Number(Math.min(0.95, 0.45 + bestHits * 0.1).toFixed(2)),
        };
      }
    }

    return {
      ok: true,
      provider: 'local_graph_fts',
      usedFallback: false,
      latencyMs: Date.now() - startedAt,
      sceneChoice,
      entityScores,
    };
  }
}

/**
 * Jev / 本地 Kev 并行语义路由（默认主力 Provider，故障自动降级至 local_graph_fts）
 */
export class JevRouterProvider implements RouterProvider {
  public readonly kind: RouterProviderKind = 'jev';
  private readonly fallback = new LocalGraphFtsRouterProvider();

  public async routeEntities(req: RouterRequest): Promise<RouterResult> {
    const { querySurface, sceneMap, entities } = req;
    const questions: Record<string, JevQuestion> = {};

    if (Object.keys(sceneMap).length > 0) {
      const criteria: Record<string, string> = {};
      for (const [k, v] of Object.entries(sceneMap)) criteria[k] = v.desc || k;
      questions['__scene__'] = {
        type: 'choice',
        instructions: '判定当前主角或主镜头所处的主场景分类：',
        criteria,
      };
    }

    for (const e of entities) {
      if (e.category === 'character') {
        questions[e.id] = {
          type: 'score',
          instructions: `人物在场度：${e.card}`,
          criteria: CHARACTER_SCORE_CRITERIA,
        };
      } else {
        questions[e.id] = {
          type: 'noul',
          instructions: `当前剧情是否实质涉及：${e.card}`,
        };
      }
    }

    if (Object.keys(questions).length === 0) {
      return { ok: true, provider: 'jev', usedFallback: false, latencyMs: 0, entityScores: {} };
    }

    const wpMeta = typeof req.worldPack?.getMeta === 'function' ? req.worldPack.getMeta() : undefined;
    const stateSuffix = buildRouterStateSuffix(req.state, wpMeta);

    const resp = await callJevBatch(
      `【实体图谱路由任务】根据当前时空、近期剧情与玩家本轮行动，精准判断主场景、人物在场度（0-3）与相关设定：\n${querySurface}\n\n${stateSuffix}`,
      questions,
      { signal: req.signal },
    );

    if (!resp.ok) {
      const fb = await this.fallback.routeEntities(req);
      return {
        ...fb,
        usedFallback: true,
        error: resp.error,
      };
    }

    const entityScores: Record<string, number> = {};
    let sceneChoice: RouterResult['sceneChoice'];

    const sceneAns = resp.answers['__scene__'];
    if (sceneAns?.choice && sceneMap[sceneAns.choice]) {
      sceneChoice = {
        key: sceneAns.choice,
        confidence: Number(sceneAns.probabilities?.[sceneAns.choice] ?? 1),
      };
    }

    for (const e of entities) {
      const ans = resp.answers[e.id];
      if (!ans) continue;
      if (e.category === 'character') {
        entityScores[e.id] = Number(ans.score ?? 0);
      } else {
        entityScores[e.id] = Number(ans.noul ?? 0);
      }
    }

    return {
      ok: true,
      provider: 'jev',
      usedFallback: false,
      latencyMs: resp.latencyMs,
      sceneChoice,
      entityScores,
    };
  }
}

/**
 * 通用快模型 JSON 分类路由（无 Jev Key 时可无缝替代，故障自动降级至 local_graph_fts）
 */
export class LlmFastRouterProvider implements RouterProvider {
  public readonly kind: RouterProviderKind = 'llm_fast';
  private readonly fallback = new LocalGraphFtsRouterProvider();

  public async routeEntities(req: RouterRequest): Promise<RouterResult> {
    const cfg = getEngineConfig();
    if (!cfg.logic.apiKey) {
      const fb = await this.fallback.routeEntities(req);
      return { ...fb, usedFallback: true, error: 'missing_logic_api_key' };
    }

    const startedAt = Date.now();
    const curReg = req.currentRegion?.trim() || '';
    const surface = `${req.userInputText}\n${req.querySurface}`;
    // 解除 scene_geo 跳过并按「同区/通用 + 文本命中 + 非 hidden + priority」分层排序后再截 60 候选窗
    const rankedCandidates = [...req.entities].sort((a, b) => {
      const scoreRank = (e: WorldPackEntity): number => {
        let s = 0;
        if (!curReg || !e.region || e.region === '通用' || e.region === curReg) s += 100;
        const terms = [...e.mvuNames, ...e.aliases, ...e.keywords].filter((t) => t && t.length >= 2);
        if (terms.some((t) => surface.includes(t))) s += 50;
        if (e.directoryVisibility !== 'hidden') s += 20;
        s += Math.min(10, Math.max(0, Math.floor((e.priority ?? 100) / 20)));
        return s;
      };
      return scoreRank(b) - scoreRank(a) || (b.priority ?? 100) - (a.priority ?? 100);
    });
    const candidates = rankedCandidates.slice(0, 60);
    if (candidates.length === 0) {
      return { ok: true, provider: 'llm_fast', usedFallback: false, latencyMs: 0, entityScores: {} };
    }

    const sceneChoicesText = Object.entries(req.sceneMap)
      .map(([k, v]) => `- ${k}: ${v.desc}`)
      .join('\n');
    const entityListText = candidates
      .map((e) => `- ${e.id} [${e.category}]: ${e.shortHook || e.card.slice(0, 70)}`)
      .join('\n');

    const wpMeta = typeof req.worldPack?.getMeta === 'function' ? req.worldPack.getMeta() : undefined;
    const stateSuffix = buildRouterStateSuffix(req.state, wpMeta);

    try {
      const res = await callTextLlmJson<{
        scene?: string;
        scores?: Record<string, number>;
      }>({
        endpoint: cfg.logic,
        effort: cfg.logic.fastEffort,
        timeoutMs: Math.max(25_000, Math.round((cfg.logic.timeoutMs || 180_000) * 0.25)),
        signal: req.signal,
        system: [
          {
            text: `你是极速实体图谱路由器。根据当前剧情与玩家行动，从候选清单中挑出相关条目打分：
- character 类别打 0–3 分（3=核心在场互动，2.2+=明确在场/关键对象，1.4–2.1=被提及或关联，0=无关不输出）
- 其余类别（institution/scene_geo/item/event/secret/culture/rule）打 0–1 概率（0.72+=核心涉及，0.55–0.71=轻度关联，0=无关不输出）
只输出需要激活或有明显关联的条目，严格返回纯 JSON：{ "scene": "主场景键(可选)", "scores": { "entity_id": 数值 } }`,
          },
        ],
        messages: [
          {
            role: 'user',
            content: `${req.querySurface}\n\n${stateSuffix}\n\n${sceneChoicesText ? `【可选主场景】\n${sceneChoicesText}\n\n` : ''}【候选实体清单】\n${entityListText}`,
          },
        ],
      });

      const entityScores: Record<string, number> = {};
      const byId = new Map(candidates.map((c) => [c.id, c]));
      for (const [id, rawScore] of Object.entries(res.data.scores || {})) {
        const ent = byId.get(id);
        const num = Number(rawScore);
        if (!ent || !Number.isFinite(num) || num <= 0) continue;
        entityScores[id] = ent.category === 'character' ? Math.min(3, num) : Math.min(1, num);
      }

      const sceneKey = res.data.scene && req.sceneMap[res.data.scene] ? res.data.scene : undefined;
      return {
        ok: true,
        provider: 'llm_fast',
        usedFallback: false,
        latencyMs: Date.now() - startedAt,
        sceneChoice: sceneKey ? { key: sceneKey, confidence: 0.85 } : undefined,
        entityScores,
      };
    } catch (err) {
      const fb = await this.fallback.routeEntities(req);
      return {
        ...fb,
        usedFallback: true,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
}

export function createRouterProvider(kind: RouterProviderKind): RouterProvider {
  switch (kind) {
    case 'llm_fast':
      return new LlmFastRouterProvider();
    case 'local_graph_fts':
      return new LocalGraphFtsRouterProvider();
    case 'jev':
    default:
      return new JevRouterProvider();
  }
}
