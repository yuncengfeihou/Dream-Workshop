import type {
  CharacterLiveState,
  LiveWorldState,
  StateListItem,
  StoredDomainEvent,
  WorldPackMeta,
} from '../../shared/types.js';

function ensureCharacterDefaults(c: Partial<CharacterLiveState>): CharacterLiveState {
  return {
    status: c.status || '活跃',
    role: c.role || '待定',
    attitude: c.attitude || '审慎观望',
    delta: c.delta || '暂无偏离',
    title: c.title,
    children: c.children,
    location: c.location,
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

/** 墓碑行形如「姓名（死因）」或「姓名(死因)」，亦兼容仅存姓名的旧墓碑 */
function matchesTombstone(t: string, name: string): boolean {
  return t === name || t.startsWith(`${name}（`) || t.startsWith(`${name}(`);
}

/**
 * 纯函数事件溯源投影器（100% 通用声明式，零具体作品硬编码）：
 * 将初始世界状态 + 分支血统上的全部生效 DomainEvents 确定性折叠为当下 LiveWorldState。
 * 任何分支切换、时间旅行、事件微调/软撤销，均可毫秒级重算且 100% 零脏数据。
 */
export function projectWorldState(
  initialState: LiveWorldState,
  events: StoredDomainEvent[],
  meta?: Pick<WorldPackMeta, 'phaseNames' | 'meters' | 'calendarConfig'>,
  canonicalizeName?: (name: string) => string,
): LiveWorldState {
  const state: LiveWorldState = structuredClone(initialState);
  const daysPerYear = Math.max(1, meta?.calendarConfig?.daysPerYear || 365);
  const phaseNames = meta?.phaseNames || {};
  const meterDefs = new Map((meta?.meters || []).map((m) => [m.key, m]));
  const canon = (raw: string): string => (canonicalizeName ? canonicalizeName(raw) : raw.trim());

  // 确保旧档或简写初始化中的人物均带完整 CSE 三层字段
  for (const [name, c] of Object.entries(state.characters)) {
    state.characters[name] = ensureCharacterDefaults(c);
  }
  if (!state.buckets) state.buckets = {};
  if (!state.lists) state.lists = {};
  if (!Array.isArray(state.openLoops)) state.openLoops = [];
  if (!state.protagonist.meters) state.protagonist.meters = {};

  for (const ev of events) {
    if (!ev.enabled) continue;
    const p = ev.payload;

    switch (p.type) {
      case 'CLOCK_ADVANCED': {
        state.world.elapsedDays = Math.max(0, state.world.elapsedDays + (p.daysDelta || 0));
        const byDays = Math.floor(state.world.elapsedDays / daysPerYear);
        const byNewYear = state.world.elapsedYears + (p.newYearCrossed ? 1 : 0);
        state.world.elapsedYears = Math.max(state.world.elapsedYears, byDays, byNewYear);
        state.protagonist.age = state.protagonist.baseAge + state.world.elapsedYears;
        if (p.eraDate) state.world.eraDate = p.eraDate;
        if (p.location) state.world.location = p.location;
        if (p.weather) state.world.weather = p.weather;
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
        break;
      }

      case 'METER_CHANGED': {
        const def = meterDefs.get(p.meterKey);
        const rawCur = Number(state.protagonist.meters[p.meterKey] ?? 0);
        const cur = Number.isFinite(rawCur) ? rawCur : 0;
        let next: number;
        if (p.setValue !== undefined) {
          if (!Number.isFinite(Number(p.setValue))) break;
          next = Number(p.setValue);
        } else {
          const deltaVal = p.delta === undefined ? 0 : Number(p.delta);
          if (!Number.isFinite(deltaVal)) break;
          next = cur + deltaVal;
        }
        if (ev.source === 'chronicler' && def?.allowChroniclerDecrease === false && next < cur) {
          next = cur;
        }
        if (def?.min !== undefined) next = Math.max(def.min, next);
        else next = Math.max(0, next);
        if (def?.max !== undefined) next = Math.min(def.max, next);
        state.protagonist.meters[p.meterKey] = next;
        if (p.health) state.protagonist.health = p.health;
        if (p.rankTitle) state.protagonist.rankTitle = p.rankTitle;
        if (p.currentFocus) state.protagonist.currentFocus = p.currentFocus;
        break;
      }

      case 'PROTAGONIST_UPDATED': {
        if (p.health) state.protagonist.health = p.health;
        if (p.rankTitle) state.protagonist.rankTitle = p.rankTitle;
        if (p.currentFocus) state.protagonist.currentFocus = p.currentFocus;
        break;
      }

      case 'ENTITY_UPDATED': {
        const entityName = canon(p.name);
        if (!entityName) break;
        const existingChar = state.characters[entityName];
        const isTombstoned = state.tombstones.some((t) => matchesTombstone(t, entityName));
        const wasDeceased = existingChar?.status === '已故' || isTombstoned;
        // 硬不变量：非玩家手动编辑绝不允许把已故/墓碑人物通过 ENTITY_UPDATED 复活
        if (wasDeceased && ev.source !== 'user_edit') {
          break;
        }
        const isManualRevival =
          ev.source === 'user_edit' && Boolean(p.status && p.status !== '已故') && wasDeceased;
        if (isManualRevival) {
          state.tombstones = state.tombstones.filter((t) => !matchesTombstone(t, entityName));
        }
        const prev = existingChar
          ? ensureCharacterDefaults(existingChar)
          : ensureCharacterDefaults({
              status: '活跃',
              role: p.role || '待定',
              attitude: p.attitude || '审慎观望',
              delta: p.delta || '暂无偏离',
              location: p.location?.trim() || undefined,
              tier: p.tier || 'promoted',
            });

        const vis = p.cseVisibility || 'observable';

        if (isManualRevival) {
          // 复活必须同步清理死亡遗留的 CSE 情境与偏离，避免活体目录仍显示「已故（…）」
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
        if (p.location && p.location.trim()) prev.location = p.location.trim();

        // CSE 三层单向演变重放（记录 before -> after 证据链）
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
          // 无论文本是否变动，只要场记确认当下情境均刷新时间戳
          prev.cse.situationalUpdatedDay = state.world.elapsedDays;
        }

        // 多对象单向态度 stances[]（绝不反向推导）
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
          state.characters[entityName] = ensureCharacterDefaults({
            status: '活跃',
            role: p.role,
            attitude: p.attitude,
            delta: p.delta,
            location: p.location?.trim() || undefined,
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

      case 'LIST_UPDATED': {
        if (!state.lists) state.lists = {};
        if (!state.lists[p.listKey]) state.lists[p.listKey] = [];
        const arr: StateListItem[] = state.lists[p.listKey];
        const idx = arr.findIndex((item) => item.name === p.name);
        if (p.op === 'remove') {
          if (idx >= 0) arr.splice(idx, 1);
        } else {
          const existing = idx >= 0 ? arr[idx] : undefined;
          const nextItem: StateListItem = {
            name: p.name,
            detail: p.detail || existing?.detail || '',
            tag: p.tag !== undefined ? p.tag : existing?.tag,
            count: p.count !== undefined ? p.count : existing?.count,
          };
          if (idx >= 0) arr[idx] = nextItem;
          else arr.push(nextItem);
          if (arr.length > 60) {
            state.lists[p.listKey] = arr.slice(-60);
          }
        }
        break;
      }

      case 'OPEN_LOOP_UPSERTED': {
        const ownerCanon = p.owner ? canon(p.owner) : undefined;
        const counterpartyCanon = p.counterparty ? canon(p.counterparty) : undefined;
        const idx = state.openLoops.findIndex(
          (l) => l.loopId === p.loopId || (l.title === p.title && (l.status === 'open' || l.status === 'progressed')),
        );
        if (idx >= 0) {
          const [cur] = state.openLoops.splice(idx, 1);
          // C1 (P3-1): LRU 尾移保活，确保刚被推进/更新的老伏笔排在最近 80 条活跃窗口内不被误裁
          state.openLoops.push({
            ...cur,
            kind: p.kind || cur.kind,
            title: p.title || cur.title,
            detail: p.detail || cur.detail,
            owner: ownerCanon || cur.owner,
            counterparty: counterpartyCanon || cur.counterparty,
            dueHint: p.dueHint || cur.dueHint,
            triggerAfterDay: p.triggerAfterDay !== undefined ? p.triggerAfterDay : cur.triggerAfterDay,
            exactQuote: p.exactQuote || cur.exactQuote,
            status: p.status,
            resolutionNote: p.resolutionNote || cur.resolutionNote,
            updatedTurnId: ev.turnId,
          });
        } else {
          state.openLoops.push({
            loopId: p.loopId,
            kind: p.kind,
            title: p.title,
            detail: p.detail,
            owner: ownerCanon,
            counterparty: counterpartyCanon,
            dueHint: p.dueHint,
            triggerAfterDay: p.triggerAfterDay,
            exactQuote: p.exactQuote,
            status: p.status,
            resolutionNote: p.resolutionNote,
            createdTurnId: ev.turnId,
            updatedTurnId: ev.turnId,
          });
          if (state.openLoops.length > 150) {
            // 优先保留未闭环，淘汰最旧的已闭环记录
            const active = state.openLoops.filter((l) => l.status === 'open' || l.status === 'progressed');
            const closed = state.openLoops.filter((l) => l.status !== 'open' && l.status !== 'progressed').slice(-60);
            state.openLoops = [...closed, ...active];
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

        const existingIdx = state.epistemicFacts.findIndex((f) => f.factId === p.factId);
        if (existingIdx >= 0) {
          const cur = state.epistemicFacts[existingIdx];
          const mergedKnowers = Array.from(new Set([...(cur.knownBy || []).map((k) => canon(k)), ...normalizedKnowers]));
          const nextRawVis =
            ev.source === 'user_edit'
              ? rawVis
              : visRank[rawVis] >= visRank[cur.visibility]
                ? rawVis
                : cur.visibility;
          state.epistemicFacts[existingIdx] = {
            ...cur,
            summary: p.summary || cur.summary,
            visibility: normalizeVisibility(nextRawVis, mergedKnowers),
            knownBy: mergedKnowers,
            quote: p.quote || cur.quote,
          };
        } else {
          state.epistemicFacts.push({
            factId: p.factId,
            summary: p.summary,
            visibility: normalizeVisibility(rawVis, normalizedKnowers),
            knownBy: normalizedKnowers,
            turnId: ev.turnId,
            quote: p.quote,
          });

          // 分类保活：private 秘密全量保活永不 FIFO 淘汰；local 保留最新 250 条；public 保留最新 120 条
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
        }
        break;
      }
    }
  }

  return state;
}
