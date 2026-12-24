import {
  cleanEntityDisplayName,
  makeWorldEntityKey,
  matchesTombstone,
  resolveMeterDefault,
  resolveModuleFieldDefault,
  resolveWorldCapabilities,
} from '../../shared/world-capabilities.js';
import type {
  CharacterLiveState,
  CustomMeterDef,
  DirectorPendingCue,
  EpistemicFact,
  LiveWorldState,
  PipelineNotice,
  StoredDomainEvent,
  WorldEntityLiveState,
  WorldPackEntity,
  WorldPackMeta,
} from '../../shared/types.js';
import { evaluateConditionSpec } from './context/condition-evaluator.js';
import { normalizeRegionName, resolveCurrentRegion } from './context/entity-gate.js';
import { EntityCanonicalizer, WorldEntityCanonicalizer } from './entity-canonicalizer.js';

export type ProjectStateMetaInput = Pick<
  WorldPackMeta,
  | 'phaseNames'
  | 'meters'
  | 'characterMetrics'
  | 'factionMetrics'
  | 'calendarConfig'
  | 'capabilities'
  | 'regions'
  | 'customModules'
  | 'storyDirectives'
  | 'protagonistName'
>;

export interface ProjectStateContext {
  meta?: ProjectStateMetaInput;
  allEntities?: WorldPackEntity[];
  canonicalizeName?: (name: string) => string;
  worldEntityCanonicalizer?: WorldEntityCanonicalizer;
  onNotice?: (notice: Omit<PipelineNotice, 'id' | 'createdAt'>) => void;
}

function ensureCharacterDefaults(c: Partial<CharacterLiveState>): CharacterLiveState {
  return {
    status: c.status || '活跃',
    role: c.role || '待定',
    attitude: c.attitude || '审慎观望',
    delta: c.delta || '暂无偏离',
    title: c.title,
    children: c.children,
    location: c.location,
    region: c.region,
    metrics: c.metrics ? { ...c.metrics } : undefined,
    tier: c.tier || 'promoted',
    cse: {
      core: c.cse?.core || c.role || '待补充核心性格',
      adaptive: c.cse?.adaptive || c.attitude || '审慎观望',
      situational: c.cse?.situational || c.delta || '常态',
      situationalUpdatedDay: c.cse?.situationalUpdatedDay,
    },
    directedStances: c.directedStances ? { ...c.directedStances } : {},
    cseHistory: Array.isArray(c.cseHistory) ? [...c.cseHistory] : [],
  };
}

function normalizeFactSummaryKey(raw: string): string {
  return (raw || '').trim().replace(/\s+/g, '');
}

const CLOSED_OPEN_LOOP_STATUSES = new Set<string>(['resolved', 'broken', 'abandoned']);

function isPendingCueBlockedByClosedLoops(
  pendingCue: DirectorPendingCue | undefined,
  openLoops: LiveWorldState['openLoops'],
): boolean {
  if (!pendingCue?.spotlightLoopIds?.length) return false;
  const closedIds = new Set(
    openLoops.filter((loop) => CLOSED_OPEN_LOOP_STATUSES.has(loop.status)).map((loop) => loop.loopId),
  );
  return pendingCue.spotlightLoopIds.some((id) => closedIds.has(id));
}

interface MeterTurnUsage {
  increase: number;
  decrease: number;
}

function applyMeterDelta(params: {
  currentMap: Record<string, number>;
  meterKey: string;
  def?: CustomMeterDef;
  delta?: number;
  setValue?: number;
  source: StoredDomainEvent['source'];
  turnId: string;
  scope: 'protagonist' | 'character' | 'faction';
  targetKey: string;
  skillId?: string;
  turnUsage: Map<string, MeterTurnUsage>;
}): boolean {
  const { currentMap, meterKey, def, delta, setValue, source, turnId, scope, targetKey, skillId, turnUsage } = params;
  const fallbackDefault = resolveMeterDefault(def);
  const rawCur = currentMap[meterKey] ?? fallbackDefault;
  const cur = Number.isFinite(Number(rawCur)) ? Number(rawCur) : fallbackDefault;
  let next: number;
  if (setValue !== undefined) {
    if (!Number.isFinite(Number(setValue))) return false;
    next = Number(setValue);
  } else {
    const deltaVal = delta === undefined ? 0 : Number(delta);
    if (!Number.isFinite(deltaVal)) return false;
    next = cur + deltaVal;
  }
  const limited = source === 'chronicler' && !skillId;
  const hasTurnLimit = def?.maxIncreasePerTurn !== undefined || def?.maxDecreasePerTurn !== undefined;
  const usageKey = JSON.stringify([turnId, scope, targetKey, meterKey]);
  const usage = limited && hasTurnLimit ? turnUsage.get(usageKey) || { increase: 0, decrease: 0 } : undefined;
  if (limited && usage) {
    const rawDiff = next - cur;
    if (rawDiff > 0 && def?.maxIncreasePerTurn !== undefined) {
      next = cur + Math.min(rawDiff, Math.max(0, def.maxIncreasePerTurn - usage.increase));
    } else if (rawDiff < 0 && def?.maxDecreasePerTurn !== undefined) {
      next = cur - Math.min(-rawDiff, Math.max(0, def.maxDecreasePerTurn - usage.decrease));
    }
  }
  if (source === 'chronicler' && def?.allowChroniclerDecrease === false && next < cur) {
    next = cur;
  }
  if (def?.min !== undefined) next = Math.max(def.min, next);
  else next = Math.max(0, next);
  if (def?.max !== undefined) next = Math.min(def.max, next);
  currentMap[meterKey] = next;
  if (usage) {
    const appliedDiff = next - cur;
    if (appliedDiff > 0) usage.increase += appliedDiff;
    else if (appliedDiff < 0) usage.decrease -= appliedDiff;
    turnUsage.set(usageKey, usage);
  }
  return true;
}

function getEffectiveCurrentRegionForProjection(
  state: LiveWorldState,
  meta?: ProjectStateMetaInput,
  allEntities?: WorldPackEntity[],
): string {
  if (!meta) return '';
  const caps = resolveWorldCapabilities(meta);
  if (!caps.regions) return '';
  const fullMeta = meta as WorldPackMeta;
  const direct = resolveCurrentRegion(state.world.location, fullMeta, allEntities, state.worldEntities);
  if (direct) return direct;
  return normalizeRegionName(state.world.region, meta);
}

/**
 * 纯函数事件溯源投影器（100% 通用声明式，零具体作品硬编码）：
 * 将初始世界状态 + 分支血统上的全部生效 DomainEvents 确定性折叠为当下 LiveWorldState。
 * 任何分支切换、时间旅行、事件微调/软撤销，均可毫秒级重算且 100% 零脏数据。
 */
export function projectWorldState(
  initialState: LiveWorldState,
  events: StoredDomainEvent[],
  metaOrCtx?: ProjectStateMetaInput | ProjectStateContext,
  legacyCanonicalizeName?: (name: string) => string,
): LiveWorldState {
  const ctx: ProjectStateContext =
    metaOrCtx &&
    ('meta' in metaOrCtx ||
      'allEntities' in metaOrCtx ||
      'canonicalizeName' in metaOrCtx ||
      'worldEntityCanonicalizer' in metaOrCtx ||
      'onNotice' in metaOrCtx)
      ? (metaOrCtx as ProjectStateContext)
      : {
          meta: metaOrCtx as ProjectStateMetaInput | undefined,
          canonicalizeName: legacyCanonicalizeName,
        };

  const meta = ctx.meta;
  const allEntities = ctx.allEntities || [];
  const state: LiveWorldState = structuredClone(initialState);
  const daysPerYear = Math.max(1, meta?.calendarConfig?.daysPerYear || 365);
  const phaseNames = meta?.phaseNames || {};
  const caps = resolveWorldCapabilities(meta);

  const protMeterDefs = new Map((meta?.meters || []).map((m) => [m.key, m]));
  const charMeterDefs = new Map((meta?.characterMetrics || []).map((m) => [m.key, m]));
  const factionMeterDefs = new Map((meta?.factionMetrics || []).map((m) => [m.key, m]));
  const meterTurnUsage = new Map<string, MeterTurnUsage>();
  const customModuleDefs = new Map((meta?.customModules || []).map((m) => [m.id, m]));

  const charCanonicalizer = ctx.canonicalizeName
    ? null
    : new EntityCanonicalizer({ entities: allEntities, state });
  const canon = (raw: string): string =>
    ctx.canonicalizeName
      ? ctx.canonicalizeName(raw)
      : charCanonicalizer!.canonicalizeName(raw);

  // 为每次重放构造独立的 WorldEntityCanonicalizer（防污染共享实例）
  const weCanon = new WorldEntityCanonicalizer({
    entities: allEntities,
    state,
  });

  // 确保旧档或简写初始化中的人物均带完整 CSE 三层字段
  for (const [name, c] of Object.entries(state.characters)) {
    state.characters[name] = ensureCharacterDefaults(c);
  }
  if (!state.buckets) state.buckets = {};
  if (!state.worldEntities) state.worldEntities = {};
  if (!state.modules) state.modules = {};
  if (!state.directiveStates) state.directiveStates = {};
  if (!state.openLoops) state.openLoops = [];
  if (!state.protagonist.meters) state.protagonist.meters = {};

  // 当开启 regions 且初始态未显式写 world.region 时，从初始 location 推导一次粘性基准大区，
  // 防止后续移步未知子地名时 getEffectiveCurrentRegionForProjection / MODULE_UPDATED 丢失所在大区
  if (caps.regions && meta && !state.world.region?.trim() && state.world.location) {
    const initReg = resolveCurrentRegion(
      state.world.location,
      meta as WorldPackMeta,
      allEntities,
      state.worldEntities,
    );
    if (initReg) state.world.region = initReg;
  }

  const charStaticByName = new Map<string, WorldPackEntity>();
  for (const e of allEntities) {
    if (e.category !== 'character') continue;
    for (const mn of e.mvuNames) {
      if (mn && !charStaticByName.has(mn)) charStaticByName.set(mn, e);
    }
  }

  for (const ev of events) {
    if (!ev.enabled) continue;
    const p = ev.payload;

    switch (p.type) {
      case 'DIRECTOR_PACING_STEPPED': {
        if (ev.source !== 'system_rule') break;
        state.director = { ...(state.director || {}), pacing: structuredClone(p.pacing) };
        if (p.pendingCue === null) delete state.director.pendingCue;
        else if (p.pendingCue) state.director.pendingCue = structuredClone(p.pendingCue);
        break;
      }
      case 'DIRECTOR_CUE_RECORDED': {
        if (ev.source !== 'chronicler') break;
        const current = state.director?.pendingCue;
        if (p.pace === 'breathe') {
          state.director = {
            ...(state.director || {}),
            pendingCue: {
              sourceTurnId: p.sourceTurnId,
              pace: p.pace,
              ...(p.spotlightLoopIds ? { spotlightLoopIds: [...p.spotlightLoopIds] } : {}),
              ...(p.note ? { note: p.note } : {}),
              ageTurns: 0,
            },
          };
          break;
        }
        const canCarryCurrentSpark =
          Boolean(current?.spark) &&
          (current!.ageTurns ?? 0) <= 2 &&
          !isPendingCueBlockedByClosedLoops(current, state.openLoops);
        const effectiveSpark = p.spark || (canCarryCurrentSpark ? current!.spark : undefined);
        const carriedFromCurrent = !p.spark && Boolean(effectiveSpark);
        const mergedSpotlightLoopIds = carriedFromCurrent
          ? Array.from(new Set([...(current?.spotlightLoopIds || []), ...(p.spotlightLoopIds || [])]))
          : p.spotlightLoopIds;
        state.director = {
          ...(state.director || {}),
          pendingCue: {
            sourceTurnId: carriedFromCurrent ? (current?.sourceTurnId || p.sourceTurnId) : p.sourceTurnId,
            pace: p.pace,
            ...(effectiveSpark ? { spark: structuredClone(effectiveSpark) } : {}),
            ...(mergedSpotlightLoopIds && mergedSpotlightLoopIds.length > 0
              ? { spotlightLoopIds: [...mergedSpotlightLoopIds] }
              : {}),
            ...(p.note ? { note: p.note } : {}),
            ageTurns: carriedFromCurrent ? (current?.ageTurns ?? 0) : 0,
          },
        };
        break;
      }
      case 'STORY_ARC_UPDATED': {
        if (ev.source === 'user_edit') {
          if (p.arcCompass === null) {
            if (state.director) delete state.director.arcCompass;
          } else if (p.arcCompass) {
            state.director = { ...(state.director || {}), arcCompass: structuredClone(p.arcCompass) };
          }
          if (p.completedMilestoneIds?.length && state.director?.arcCompass) {
            const completed = new Set(p.completedMilestoneIds);
            state.director.arcCompass.milestones = state.director.arcCompass.milestones.map((milestone) => (
              completed.has(milestone.id) ? { ...milestone, done: true } : milestone
            ));
          }
        } else if (ev.source === 'chronicler' && state.director?.arcCompass && p.completedMilestoneIds?.length) {
          const completed = new Set(p.completedMilestoneIds);
          state.director.arcCompass.milestones = state.director.arcCompass.milestones.map((milestone) => (
            milestone.done || completed.has(milestone.id) ? { ...milestone, done: true } : milestone
          ));
        }
        break;
      }
      case 'CLOCK_ADVANCED': {
        state.world.elapsedDays = Math.max(0, state.world.elapsedDays + (p.daysDelta || 0));
        const byDays = Math.floor(state.world.elapsedDays / daysPerYear);
        const byNewYear = state.world.elapsedYears + (p.newYearCrossed ? 1 : 0);
        state.world.elapsedYears = Math.max(state.world.elapsedYears, byDays, byNewYear);
        state.protagonist.age = state.protagonist.baseAge + state.world.elapsedYears;
        if (p.eraDate) state.world.eraDate = p.eraDate;
        if (p.location) state.world.location = p.location;
        if (p.weather) state.world.weather = p.weather;
        if (caps.regions) {
          if (p.region && p.region.trim()) {
            const normReg = normalizeRegionName(p.region, meta);
            if (normReg && normReg !== '通用') state.world.region = normReg;
          } else if (p.location && meta) {
            const parsedReg = resolveCurrentRegion(
              p.location,
              meta as WorldPackMeta,
              allEntities,
              state.worldEntities,
            );
            if (parsedReg) state.world.region = parsedReg;
          }
        }
        if (p.phase !== undefined && Number.isFinite(Number(p.phase))) {
          const reqPhase = Math.max(1, Math.floor(Number(p.phase)));
          const definedPhases = Object.keys(phaseNames).map(Number).filter(Number.isFinite);
          if (definedPhases.length > 0) {
            const maxPhase = Math.max(...definedPhases, 1);
            state.world.phase = Math.min(maxPhase, reqPhase);
          } else {
            state.world.phase = reqPhase;
          }
          if (phaseNames[state.world.phase]) {
            state.world.phaseName = phaseNames[state.world.phase];
          }
        }
        if (p.scriptState) state.world.scriptState = p.scriptState;
        if ((p.daysDelta || 0) >= 5 || p.phase !== undefined) {
          if (state.director?.pendingCue) delete state.director.pendingCue;
        }
        break;
      }

      case 'METER_CHANGED': {
        const rawTarget = (p.target || '').trim();
        const explicitScope = p.scope;

        // 铁律：若缺少 scope 但提供了非主角 target，严禁静默落入 protagonist.meters
        if (!explicitScope && rawTarget && canon(rawTarget) !== state.protagonist.name) {
          ctx.onNotice?.({
            level: 'warn',
            stage: 'State Projector · METER_CHANGED',
            title: `忽略未声明 scope 的目标指标事件（target=${rawTarget}）`,
            turnId: ev.turnId,
          });
          break;
        }

        const scope = explicitScope || 'protagonist';
        if (scope === 'protagonist') {
          const def = protMeterDefs.get(p.meterKey);
          applyMeterDelta({
            currentMap: state.protagonist.meters,
            meterKey: p.meterKey,
            def,
            delta: p.delta,
            setValue: p.setValue,
            source: ev.source,
            turnId: ev.turnId,
            scope: 'protagonist',
            targetKey: state.protagonist.name,
            skillId: p.skillId,
            turnUsage: meterTurnUsage,
          });
          if (p.health) state.protagonist.health = p.health;
          if (p.rankTitle) state.protagonist.rankTitle = p.rankTitle;
          if (p.currentFocus) state.protagonist.currentFocus = p.currentFocus;
          break;
        }

        if (scope === 'character') {
          const targetName = canon(rawTarget);
          if (!targetName) break;
          if (targetName === state.protagonist.name) {
            const def = protMeterDefs.get(p.meterKey);
            applyMeterDelta({
              currentMap: state.protagonist.meters,
              meterKey: p.meterKey,
              def,
              delta: p.delta,
              setValue: p.setValue,
              source: ev.source,
              turnId: ev.turnId,
              scope: 'protagonist',
              targetKey: state.protagonist.name,
              skillId: p.skillId,
              turnUsage: meterTurnUsage,
            });
            break;
          }
          let targetChar = state.characters[targetName];
          if (!targetChar) {
            const staticEnt = charStaticByName.get(targetName);
            if (!staticEnt) {
              ctx.onNotice?.({
                level: 'warn',
                stage: 'State Projector · METER_CHANGED',
                title: `拦截针对不存在角色「${targetName}」的指标变更`,
                turnId: ev.turnId,
              });
              break;
            }
            targetChar = ensureCharacterDefaults({
              status: '活跃',
              role: staticEnt.shortHook || staticEnt.card.slice(0, 40) || '在场人物',
              tier: 'vip',
              region: staticEnt.region && staticEnt.region !== '通用' ? staticEnt.region : undefined,
            });
            state.characters[targetName] = targetChar;
          }
          if (!targetChar.metrics) targetChar.metrics = {};
          applyMeterDelta({
            currentMap: targetChar.metrics,
            meterKey: p.meterKey,
            def: charMeterDefs.get(p.meterKey),
            delta: p.delta,
            setValue: p.setValue,
            source: ev.source,
            turnId: ev.turnId,
            scope: 'character',
            targetKey: targetName,
            skillId: p.skillId,
            turnUsage: meterTurnUsage,
          });
          break;
        }

        // scope === 'faction'
        const canonFaction = weCanon.canonicalizeName('faction', rawTarget);
        if (!canonFaction) break;
        const fKey = makeWorldEntityKey('faction', canonFaction);
        let targetFaction = state.worldEntities[fKey];
        if (!targetFaction) {
          const staticFaction = weCanon.findStaticEntity('faction', canonFaction);
          if (!staticFaction) {
            ctx.onNotice?.({
              level: 'warn',
              stage: 'State Projector · METER_CHANGED',
              title: `拦截针对不存在势力「${canonFaction}」的指标变更`,
              turnId: ev.turnId,
            });
            break;
          }
          targetFaction = {
            key: fKey,
            name: cleanEntityDisplayName(staticFaction),
            kind: 'faction',
            status: 'active',
            region: staticFaction.region && staticFaction.region !== '通用' ? staticFaction.region : undefined,
            summary: staticFaction.shortHook || staticFaction.card.slice(0, 80) || canonFaction,
            metrics: {},
            createdTurnId: ev.turnId,
            updatedTurnId: ev.turnId,
          };
          state.worldEntities[fKey] = targetFaction;
          weCanon.registerDynamic('faction', targetFaction.name);
        }
        if (!targetFaction.metrics) targetFaction.metrics = {};
        applyMeterDelta({
          currentMap: targetFaction.metrics,
          meterKey: p.meterKey,
          def: factionMeterDefs.get(p.meterKey),
          delta: p.delta,
          setValue: p.setValue,
          source: ev.source,
          turnId: ev.turnId,
          scope: 'faction',
          targetKey: canonFaction,
          skillId: p.skillId,
          turnUsage: meterTurnUsage,
        });
        targetFaction.updatedTurnId = ev.turnId;
        break;
      }

      case 'PROTAGONIST_UPDATED': {
        if (p.health) state.protagonist.health = p.health;
        if (p.rankTitle) state.protagonist.rankTitle = p.rankTitle;
        if (p.currentFocus !== undefined) state.protagonist.currentFocus = p.currentFocus.trim();
        break;
      }

      case 'ENTITY_UPDATED': {
        const entityName = canon(p.name);
        if (!entityName) break;
        const existingChar = state.characters[entityName];
        const isTombstoned = state.tombstones.some((t) => matchesTombstone(t, entityName));
        const wasDeceased = existingChar?.status === '已故' || isTombstoned;
        if (wasDeceased && ev.source !== 'user_edit') {
          break;
        }
        const isManualRevival =
          ev.source === 'user_edit' && Boolean(p.status && p.status !== '已故') && wasDeceased;
        if (isManualRevival) {
          state.tombstones = state.tombstones.filter((t) => !matchesTombstone(t, entityName));
        }
        const clearRegion = ev.source === 'user_edit' && caps.regions && p.region === '';
        const explicitRegionRaw =
          caps.regions && p.region && p.region.trim() ? normalizeRegionName(p.region, meta) : '';
        const explicitRegion = explicitRegionRaw && explicitRegionRaw !== '通用' ? explicitRegionRaw : '';
        const prev = existingChar
          ? ensureCharacterDefaults(existingChar)
          : ensureCharacterDefaults({
              status: '活跃',
              role: p.role || '待定',
              attitude: p.attitude || '审慎观望',
              delta: p.delta || '暂无偏离',
              location: p.location?.trim() || undefined,
              region: caps.regions
                ? explicitRegion ||
                  (p.location?.trim() && meta
                    ? resolveCurrentRegion(
                        p.location.trim(),
                        meta as WorldPackMeta,
                        allEntities,
                        state.worldEntities,
                      )
                    : '') ||
                  state.world.region ||
                  undefined
                : undefined,
              tier: p.tier || 'promoted',
            });

        const vis = p.cseVisibility || 'observable';

        if (isManualRevival) {
          if (!p.cseSituational && prev.cse.situational.startsWith('已故')) {
            const before = prev.cse.situational;
            prev.cse.situational = '常态';
            prev.cse.situationalUpdatedDay = state.world.elapsedDays;
            prev.cseHistory.push({
              turnId: ev.turnId,
              layer: 'situational',
              visibility: vis,
              before,
              after: '常态',
              quote: p.cseQuote,
            });
          }
          if (!p.delta && existingChar?.status === '已故') {
            prev.delta = '暂无偏离';
          }
        }

        if (p.tier) prev.tier = p.tier;
        if (p.status) prev.status = p.status;
        if (p.role) prev.role = p.role;
        if (p.attitude) prev.attitude = p.attitude;
        if (p.delta) prev.delta = p.delta;
        if (p.title) prev.title = p.title;
        if (p.children) prev.children = p.children;
        if (p.location && p.location.trim()) {
          prev.location = p.location.trim();
          if (caps.regions && !explicitRegion && !clearRegion && meta) {
            const locReg = resolveCurrentRegion(
              prev.location,
              meta as WorldPackMeta,
              allEntities,
              state.worldEntities,
            );
            if (locReg) prev.region = locReg;
            else if (state.world.region) prev.region = state.world.region;
          }
        }
        if (clearRegion) {
          delete prev.region;
        } else if (explicitRegion) {
          prev.region = explicitRegion;
        }

        if (p.cseCore && p.cseCore !== prev.cse.core) {
          prev.cseHistory.push({
            turnId: ev.turnId,
            layer: 'core',
            visibility: vis,
            before: prev.cse.core,
            after: p.cseCore,
            quote: p.cseQuote,
          });
          prev.cse.core = p.cseCore;
        }
        if (p.cseAdaptive && p.cseAdaptive !== prev.cse.adaptive) {
          prev.cseHistory.push({
            turnId: ev.turnId,
            layer: 'adaptive',
            visibility: vis,
            before: prev.cse.adaptive,
            after: p.cseAdaptive,
            quote: p.cseQuote,
          });
          prev.cse.adaptive = p.cseAdaptive;
        }
        if (p.cseSituational) {
          if (p.cseSituational !== prev.cse.situational) {
            prev.cseHistory.push({
              turnId: ev.turnId,
              layer: 'situational',
              visibility: vis,
              before: prev.cse.situational,
              after: p.cseSituational,
              quote: p.cseQuote,
            });
            prev.cse.situational = p.cseSituational;
          }
          prev.cse.situationalUpdatedDay = state.world.elapsedDays;
        }

        if (Array.isArray(p.stances) && p.stances.length > 0) {
          for (const st of p.stances) {
            const towardCanon = canon(st.toward);
            if (!towardCanon || !st.stance) continue;
            const prevStance = prev.directedStances[towardCanon]?.stance;
            const stVis = st.visibility || vis;
            const stQuote = st.quote || p.cseQuote;
            prev.directedStances[towardCanon] = {
              toward: towardCanon,
              stance: st.stance,
              visibility: stVis,
              updatedTurnId: ev.turnId,
              quote: stQuote,
            };
            prev.cseHistory.push({
              turnId: ev.turnId,
              layer: 'stance',
              toward: towardCanon,
              visibility: stVis,
              before: prevStance,
              after: st.stance,
              quote: stQuote,
            });
          }
        } else if (p.cseSummary) {
          prev.cseHistory.push({
            turnId: ev.turnId,
            layer: 'situational',
            visibility: vis,
            after: p.cseSummary,
            quote: p.cseQuote,
          });
        }

        if (prev.cseHistory.length > 50) {
          prev.cseHistory = prev.cseHistory.slice(-50);
        }

        state.characters[entityName] = prev;
        break;
      }

      case 'ENTITY_DIED': {
        const entityName = canon(p.name);
        if (!entityName) break;
        const prev = state.characters[entityName]
          ? ensureCharacterDefaults(state.characters[entityName])
          : ensureCharacterDefaults({
              status: '已故',
              role: '已故',
              attitude: '已退场',
              delta: p.cause || p.tombstone,
              tier: 'vip',
            });
        prev.status = '已故';
        prev.delta = p.cause || p.tombstone;
        prev.cse.situational = `已故（${p.cause || p.tombstone}）`;
        prev.cse.situationalUpdatedDay = state.world.elapsedDays;
        state.characters[entityName] = prev;
        if (!state.tombstones.some((t) => matchesTombstone(t, entityName))) {
          const rawTomb = (p.tombstone || '').trim();
          const detailMatch = rawTomb.match(/[（(]([\s\S]*)[）)]$/);
          const normalizedTomb = matchesTombstone(rawTomb, entityName)
            ? rawTomb
            : `${entityName}（${p.cause || detailMatch?.[1] || rawTomb || '已故'}）`;
          state.tombstones.push(normalizedTomb);
        }
        if (entityName.length >= 2 && state.director?.pendingCue?.spark) {
          const spark = state.director.pendingCue.spark;
          if (
            spark.title.includes(entityName) ||
            spark.setup.includes(entityName) ||
            (Array.isArray(spark.reincorporates) && spark.reincorporates.some((item) => item.includes(entityName)))
          ) {
            delete state.director.pendingCue;
          }
        }
        break;
      }

      case 'NPC_CREATED': {
        const entityName = canon(p.name);
        if (!entityName) break;
        const isTombstoned = state.tombstones.some((t) => matchesTombstone(t, entityName));
        if (isTombstoned) {
          if (ev.source !== 'user_edit') break;
          state.tombstones = state.tombstones.filter((t) => !matchesTombstone(t, entityName));
        }
        if (!state.characters[entityName]) {
          const loc = p.location?.trim() || undefined;
          let npcRegion: string | undefined;
          if (caps.regions) {
            const rawReg = p.region && p.region.trim() ? normalizeRegionName(p.region, meta) : '';
            if (rawReg && rawReg !== '通用') {
              npcRegion = rawReg;
            } else if (loc && meta) {
              npcRegion =
                resolveCurrentRegion(loc, meta as WorldPackMeta, allEntities, state.worldEntities) ||
                state.world.region ||
                undefined;
            } else {
              npcRegion = state.world.region || undefined;
            }
          }
          state.characters[entityName] = ensureCharacterDefaults({
            status: '活跃',
            role: p.role,
            attitude: p.attitude,
            delta: p.delta,
            location: loc,
            region: npcRegion,
            tier: p.tier,
            cse: {
              core: p.cseCore || p.role,
              adaptive: p.cseAdaptive || p.attitude,
              situational: p.cseSituational || p.delta,
              situationalUpdatedDay: p.cseSituational ? state.world.elapsedDays : undefined,
            },
          });
        }
        break;
      }

      case 'BUCKET_UPDATED': {
        if (!state.buckets[p.bucketKey]) state.buckets[p.bucketKey] = {};
        state.buckets[p.bucketKey][p.entryKey] = p.value;
        if (p.deviationNote && !state.historyDeviations.includes(p.deviationNote)) {
          state.historyDeviations.push(p.deviationNote);
          if (state.historyDeviations.length > 60) {
            state.historyDeviations = state.historyDeviations.slice(-60);
          }
        }
        break;
      }

      case 'WORLD_ENTITY_UPSERTED': {
        const canonicalName = weCanon.canonicalizeName(p.kind, p.name);
        if (!canonicalName) break;
        const key = makeWorldEntityKey(p.kind, canonicalName);
        const existing = state.worldEntities[key];
        // 永不复活已覆灭世界实体（仅 user_edit 可手动复原）
        if (existing?.status === 'destroyed' && ev.source !== 'user_edit') {
          break;
        }

        const hasCountDelta = p.count === undefined && p.countDelta !== undefined;
        let nextStatus: WorldEntityLiveState['status'] = p.status ?? existing?.status ?? 'active';
        let nextCount: number | undefined;
        if (p.count === null) nextCount = undefined;
        else if (p.count !== undefined) nextCount = p.count;
        else nextCount = existing?.count;
        if (hasCountDelta) {
          const delta = p.countDelta!;
          if (existing?.status === 'destroyed' && p.status === undefined) {
            break;
          }
          if (!existing && delta <= 0) {
            break;
          }
          if (
            existing &&
            (existing.status === 'consumed' || existing.status === 'lost' || existing.status === 'archived') &&
            p.status === undefined
          ) {
            if (delta <= 0) break;
            nextCount = Math.max(0, delta);
            nextStatus = 'active';
          } else {
            const baseCount = !existing ? 0 : (existing.count ?? 1);
            nextCount = Math.max(0, baseCount + delta);
            if (delta < 0 && nextCount === 0 && p.consumeOnZero !== false && p.status === undefined) {
              nextStatus = 'consumed';
            }
          }
        }

        weCanon.registerDynamic(p.kind, canonicalName);

        const nextOwner = p.owner !== undefined ? canon(p.owner) || undefined : existing?.owner;
        let nextRegion: string | undefined = existing?.region;
        if (p.region !== undefined) {
          const cleanReg = p.region.trim();
          nextRegion = cleanReg ? (cleanReg === '通用' ? '通用' : normalizeRegionName(cleanReg, meta)) : undefined;
        } else if (nextRegion === undefined && p.kind === 'place' && caps.regions && state.world.region) {
          // 仅 place 缺失 region 时继承当前大区；rule 缺省保持 undefined（跨区通用）
          nextRegion = state.world.region;
        }

        const nextTag = p.tag !== undefined ? p.tag.trim() || undefined : existing?.tag;
        const nextEnt: WorldEntityLiveState = {
          key,
          name: canonicalName,
          kind: p.kind,
          status: nextStatus,
          ...(nextRegion ? { region: nextRegion } : {}),
          ...(nextOwner ? { owner: nextOwner } : {}),
          ...(nextCount !== undefined ? { count: nextCount } : {}),
          ...(nextTag !== undefined ? { tag: nextTag } : {}),
          summary: p.summary !== undefined ? p.summary : existing?.summary || canonicalName,
          ...(p.detail !== undefined ? { detail: p.detail } : existing?.detail !== undefined ? { detail: existing.detail } : {}),
          ...(existing?.metrics ? { metrics: existing.metrics } : {}),
          createdTurnId: existing?.createdTurnId || ev.turnId,
          updatedTurnId: ev.turnId,
        };
        // LRU 尾移：先删后插以保留最近更新顺序
        if (existing) delete state.worldEntities[key];
        state.worldEntities[key] = nextEnt;

        // 仅对 consumed / lost / archived 历史条数做 120 上限裁切；永不淘汰 destroyed、生效 rule 与主角持有 item
        const archivableKeys: string[] = [];
        for (const [wk, wv] of Object.entries(state.worldEntities)) {
          const isProtected =
            wv.status === 'destroyed' ||
            (wv.kind === 'rule' && wv.status === 'active') ||
            (wv.kind === 'item' && wv.owner === state.protagonist.name && wv.status === 'active');
          if (!isProtected && (wv.status === 'consumed' || wv.status === 'lost' || wv.status === 'archived')) {
            archivableKeys.push(wk);
          }
        }
        if (archivableKeys.length > 120) {
          for (const dropKey of archivableKeys.slice(0, archivableKeys.length - 120)) {
            delete state.worldEntities[dropKey];
          }
        }
        break;
      }

      case 'MODULE_UPDATED': {
        const modDef = customModuleDefs.get(p.moduleId);
        // 在线编辑已删除该自定义模块时：静默忽略不崩溃（降级契约）
        if (!modDef) break;

        if (ev.source === 'chronicler' && modDef.activeWhen) {
          const curReg = getEffectiveCurrentRegionForProjection(state, meta, allEntities);
          if (
            !evaluateConditionSpec(modDef.activeWhen, {
              state,
              currentRegion: curReg,
              meta,
              allEntities,
            }).matched
          ) {
            ctx.onNotice?.({
              level: 'warn',
              stage: 'State Projector · MODULE_UPDATED',
              title: `拦截针对休眠模块「${modDef.label}」的场记写入`,
              turnId: ev.turnId,
            });
            break;
          }
        }

        // op 与 schema 合法性校验
        if (modDef.schema === 'kv_map' && p.op !== 'set' && p.op !== 'remove') {
          if (ev.source === 'chronicler') {
            ctx.onNotice?.({
              level: 'warn',
              stage: 'State Projector · MODULE_UPDATED',
              title: `拦截 kv_map 模块「${modDef.label}」不兼容操作 op=${p.op}`,
              turnId: ev.turnId,
            });
          }
          break;
        }
        if (modDef.schema === 'metric_map' && p.op !== 'set' && p.op !== 'delta' && p.op !== 'remove') {
          if (ev.source === 'chronicler') {
            ctx.onNotice?.({
              level: 'warn',
              stage: 'State Projector · MODULE_UPDATED',
              title: `拦截 metric_map 模块「${modDef.label}」不兼容操作 op=${p.op}`,
              turnId: ev.turnId,
            });
          }
          break;
        }
        if (modDef.schema === 'item_list' && p.op !== 'upsert' && p.op !== 'remove') {
          if (ev.source === 'chronicler') {
            ctx.onNotice?.({
              level: 'warn',
              stage: 'State Projector · MODULE_UPDATED',
              title: `拦截 item_list 模块「${modDef.label}」不兼容操作 op=${p.op}`,
              turnId: ev.turnId,
            });
          }
          break;
        }

        const hasWhitelist = Array.isArray(modDef.fields) && modDef.fields.length > 0;
        const fieldDef = hasWhitelist ? modDef.fields!.find((f) => f.key === p.key) : undefined;
        if (hasWhitelist && modDef.schema !== 'item_list' && !fieldDef) {
          if (ev.source === 'chronicler') {
            ctx.onNotice?.({
              level: 'warn',
              stage: 'State Projector · MODULE_UPDATED',
              title: `拦截模块「${modDef.label}」未在白名单声明的字段 key=${p.key}`,
              turnId: ev.turnId,
            });
          }
          break;
        }

        if (ev.source === 'chronicler' && fieldDef?.chroniclerWrite === 'readonly') {
          ctx.onNotice?.({
            level: 'warn',
            stage: 'State Projector · MODULE_UPDATED',
            title: `拦截场记写入只读模块字段 ${modDef.id}.${p.key}`,
            turnId: ev.turnId,
          });
          break;
        }

        const maxEntries = Math.max(1, modDef.maxEntries ?? 40);

        if (modDef.schema === 'kv_map') {
          const existing = state.modules[modDef.id];
          const entries =
            existing?.kind === 'kv_map' ? { ...existing.entries } : ({} as Record<string, string>);
          if (p.op === 'remove') {
            delete entries[p.key];
          } else {
            entries[p.key] = p.value !== undefined ? String(p.value) : String(p.detail ?? '');
            const keys = Object.keys(entries);
            if (keys.length > maxEntries) {
              for (const k of keys.slice(0, keys.length - maxEntries)) delete entries[k];
            }
          }
          state.modules[modDef.id] = { kind: 'kv_map', entries };
        } else if (modDef.schema === 'metric_map') {
          const existing = state.modules[modDef.id];
          const values =
            existing?.kind === 'metric_map' ? { ...existing.values } : ({} as Record<string, number>);
          if (p.op === 'remove') {
            if (ev.source === 'chronicler' && fieldDef?.chroniclerWrite === 'increase_only') break;
            delete values[p.key];
          } else {
            const defaultVal = Number(resolveModuleFieldDefault(fieldDef, 'metric_map'));
            const cur = Number.isFinite(Number(values[p.key])) ? Number(values[p.key]) : defaultVal;
            let next: number;
            if (p.op === 'set') {
              const rawSet = p.value !== undefined ? Number(p.value) : Number(p.delta);
              if (!Number.isFinite(rawSet)) break;
              next = rawSet;
            } else {
              const deltaVal = p.delta !== undefined ? Number(p.delta) : Number(p.value ?? 0);
              if (!Number.isFinite(deltaVal)) break;
              next = cur + deltaVal;
            }
            if (ev.source === 'chronicler' && fieldDef?.chroniclerWrite === 'increase_only' && next < cur) {
              next = cur;
            }
            if (fieldDef?.min !== undefined) next = Math.max(fieldDef.min, next);
            if (fieldDef?.max !== undefined) next = Math.min(fieldDef.max, next);
            values[p.key] = next;
          }
          state.modules[modDef.id] = { kind: 'metric_map', values };
        } else {
          // item_list
          const existing = state.modules[modDef.id];
          const items =
            existing?.kind === 'item_list'
              ? existing.items.map((it) => ({ ...it }))
              : ([] as Array<{ name: string; detail: string; tag?: string; count?: number }>);
          const idx = items.findIndex((it) => it.name === p.key);
          if (p.op === 'remove') {
            if (idx >= 0) items.splice(idx, 1);
          } else {
            const prevItem = idx >= 0 ? items[idx] : undefined;
            const hasCountDelta = p.count === undefined && p.countDelta !== undefined;
            let resolvedCount: number | undefined = p.count !== undefined ? p.count : prevItem?.count;
            if (hasCountDelta) {
              const delta = p.countDelta!;
              if (!prevItem && delta <= 0) {
                break;
              }
              const baseCount = !prevItem ? 0 : (prevItem.count ?? 1);
              const nextCount = baseCount + delta;
              if (delta < 0 && nextCount <= 0) {
                if (idx >= 0) items.splice(idx, 1);
                state.modules[modDef.id] = { kind: 'item_list', items };
                break;
              }
              resolvedCount = Math.max(0, nextCount);
            }
            const nextItem = {
              name: p.key,
              detail: p.detail ?? (p.value !== undefined ? String(p.value) : prevItem?.detail || ''),
              ...(p.tag !== undefined ? { tag: p.tag } : prevItem?.tag !== undefined ? { tag: prevItem.tag } : {}),
              ...(resolvedCount !== undefined ? { count: resolvedCount } : {}),
            };
            if (idx >= 0) {
              items.splice(idx, 1);
            }
            items.push(nextItem);
            if (items.length > maxEntries) {
              items.splice(0, items.length - maxEntries);
            }
          }
          state.modules[modDef.id] = { kind: 'item_list', items };
        }
        break;
      }

      case 'DIRECTIVE_STATE_CHANGED': {
        state.directiveStates[p.directiveId] = {
          status: p.status,
          turnId: ev.turnId,
          ...(p.note ? { note: p.note } : {}),
        };
        break;
      }

      case 'OPEN_LOOP_UPSERTED': {
        const ownerCanon = p.owner ? canon(p.owner) : undefined;
        const counterpartyCanon = p.counterparty ? canon(p.counterparty) : undefined;
        const idx = state.openLoops.findIndex(
          (l) => l.loopId === p.loopId || (l.title === p.title && (l.status === 'open' || l.status === 'progressed')),
        );
        let hadOpenBefore = false;
        let resolvedLoopId = p.loopId;
        let resolvedTitle = p.title || '';
        let nextStatus: LiveWorldState['openLoops'][number]['status'];
        if (idx >= 0) {
          const [cur] = state.openLoops.splice(idx, 1);
          hadOpenBefore = cur.status === 'open' || cur.status === 'progressed';
          resolvedLoopId = cur.loopId;
          resolvedTitle = p.title || cur.title;
          nextStatus = p.status ?? cur.status;
          const shouldClear = (field: 'owner' | 'counterparty' | 'dueHint' | 'resolutionNote' | 'triggerAfterDay' | 'tensionStage' | 'exactQuote') =>
            ev.source === 'user_edit' && Boolean(p.clearFields?.includes(field));
          state.openLoops.push({
            ...cur,
            kind: p.kind ?? cur.kind,
            title: p.title || cur.title,
            detail: p.detail || cur.detail,
            owner: shouldClear('owner') ? undefined : ownerCanon || cur.owner,
            counterparty: shouldClear('counterparty') ? undefined : counterpartyCanon || cur.counterparty,
            dueHint: shouldClear('dueHint') ? undefined : p.dueHint || cur.dueHint,
            triggerAfterDay: shouldClear('triggerAfterDay')
              ? undefined
              : p.triggerAfterDay !== undefined ? p.triggerAfterDay : cur.triggerAfterDay,
            exactQuote: shouldClear('exactQuote') ? undefined : p.exactQuote || cur.exactQuote,
            status: nextStatus,
            tensionStage: shouldClear('tensionStage') ? undefined : p.tensionStage || cur.tensionStage,
            resolutionNote: shouldClear('resolutionNote') ? undefined : p.resolutionNote || cur.resolutionNote,
            updatedTurnId: ev.turnId,
          });
        } else {
          nextStatus = p.status ?? 'open';
          state.openLoops.push({
            loopId: p.loopId,
            kind: p.kind ?? 'promise',
            title: p.title,
            detail: p.detail,
            owner: ownerCanon,
            counterparty: counterpartyCanon,
            dueHint: p.dueHint,
            triggerAfterDay: p.triggerAfterDay,
            exactQuote: p.exactQuote,
            status: nextStatus,
            tensionStage: p.tensionStage,
            resolutionNote: p.resolutionNote,
            createdTurnId: ev.turnId,
            updatedTurnId: ev.turnId,
          });
          if (state.openLoops.length > 150) {
            const active = state.openLoops.filter((l) => l.status === 'open' || l.status === 'progressed');
            const closed = state.openLoops.filter((l) => l.status !== 'open' && l.status !== 'progressed').slice(-60);
            state.openLoops = [...closed, ...active];
          }
        }
        if (CLOSED_OPEN_LOOP_STATUSES.has(nextStatus) && state.director?.pendingCue) {
          const pc = state.director.pendingCue;
          const matchedSpotlight = Boolean(pc.spotlightLoopIds?.includes(resolvedLoopId));
          const matchedOpenLoopTitle = Boolean(
            hadOpenBefore &&
            pc.spark?.triggerSource === 'open_loop' &&
            (!pc.spotlightLoopIds || pc.spotlightLoopIds.length === 0) &&
            resolvedTitle.length >= 2 &&
            (pc.spark.title.includes(resolvedTitle) || pc.spark.setup.includes(resolvedTitle)),
          );
          if (matchedSpotlight || matchedOpenLoopTitle) {
            delete state.director.pendingCue;
          }
        }
        break;
      }

      case 'FACT_LEARNED': {
        const normalizedKnowers = Array.from(new Set((p.knownBy || []).map((k) => canon(k)).filter(Boolean)));
        const rawVis: 'private' | 'local' | 'public' =
          p.visibility === 'private' || p.visibility === 'local' || p.visibility === 'public'
            ? p.visibility
            : 'local';
        const visRank: Record<'private' | 'local' | 'public', number> = {
          private: 0,
          local: 1,
          public: 2,
        };
        const hasExternalKnower = (knowers: string[]): boolean =>
          knowers.some((k) => k !== state.protagonist.name);
        const normalizeVisibility = (
          vis: 'private' | 'local' | 'public',
          knowers: string[],
        ): 'private' | 'local' | 'public' => (vis === 'private' && hasExternalKnower(knowers) ? 'local' : vis);

        const normSummary = normalizeFactSummaryKey(p.summary);
        let existingIdx = state.epistemicFacts.findIndex((f) => f.factId === p.factId);
        if (existingIdx < 0 && normSummary) {
          existingIdx = state.epistemicFacts.findIndex(
            (f) => normalizeFactSummaryKey(f.summary) === normSummary,
          );
        }
        const cur = existingIdx >= 0 ? state.epistemicFacts[existingIdx] : undefined;
        const isManualDemoteToPrivate = ev.source === 'user_edit' && rawVis === 'private';
        const shouldReplaceKnowers = ev.source === 'user_edit' && p.replaceKnowers === true;
        const mergedKnowers = isManualDemoteToPrivate
          ? [state.protagonist.name]
          : shouldReplaceKnowers
            ? (normalizedKnowers.length > 0 ? normalizedKnowers : [state.protagonist.name])
            : Array.from(new Set([...(cur?.knownBy || []).map((k) => canon(k)), ...normalizedKnowers]));
        const nextRawVis =
          ev.source === 'user_edit' || !cur
            ? rawVis
            : visRank[rawVis] >= visRank[cur.visibility]
              ? rawVis
              : cur.visibility;
        const finalVisibility = isManualDemoteToPrivate ? 'private' : normalizeVisibility(nextRawVis, mergedKnowers);
        const misconceptionMap = new Map<string, NonNullable<EpistemicFact['misconceptions']>[number]>();
        for (const item of [...(cur?.misconceptions || []), ...(p.misconceptions || [])]) {
          const holder = canon(item.holder);
          const belief = item.belief.trim();
          if (!holder || !belief) continue;
          misconceptionMap.delete(holder);
          misconceptionMap.set(holder, { ...item, holder, belief });
        }
        const keepManualPublicMisconceptions = ev.source === 'user_edit' && finalVisibility === 'public' && p.misconceptions !== undefined;
        const misconceptions = finalVisibility === 'public' && !keepManualPublicMisconceptions
          ? []
          : Array.from(misconceptionMap.values())
              .filter((item) => !mergedKnowers.includes(item.holder))
              .slice(-8);
        const nextFact: EpistemicFact = {
          ...(cur || {}),
          factId: cur?.factId || p.factId,
          summary: p.summary || cur?.summary || '',
          visibility: finalVisibility,
          knownBy: mergedKnowers,
          turnId: cur?.turnId || ev.turnId,
          updatedTurnId: ev.turnId,
          quote: p.quote || cur?.quote,
          visibleClue: p.visibleClue?.trim() || cur?.visibleClue,
        };
        if (!nextFact.visibleClue) delete nextFact.visibleClue;
        if (misconceptions.length > 0) nextFact.misconceptions = misconceptions;
        else delete nextFact.misconceptions;
        if (existingIdx >= 0) state.epistemicFacts.splice(existingIdx, 1);
        state.epistemicFacts.push(nextFact);

        const localIndices: number[] = [];
        const publicIndices: number[] = [];
        state.epistemicFacts.forEach((f, idx) => {
          if (f.visibility === 'local') localIndices.push(idx);
          else if (f.visibility === 'public') publicIndices.push(idx);
        });
        if (localIndices.length > 250 || publicIndices.length > 120) {
          const dropSet = new Set<number>();
          if (localIndices.length > 250) {
            for (const idx of localIndices.slice(0, localIndices.length - 250)) dropSet.add(idx);
          }
          if (publicIndices.length > 120) {
            for (const idx of publicIndices.slice(0, publicIndices.length - 120)) dropSet.add(idx);
          }
          state.epistemicFacts = state.epistemicFacts.filter((_, idx) => !dropSet.has(idx));
        }
        break;
      }
    }
  }

  return state;
}
