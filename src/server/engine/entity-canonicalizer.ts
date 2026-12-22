import {
  cleanEntityDisplayName,
  makeWorldEntityKey,
  STATIC_TO_WORLD_ENTITY_KIND,
} from '../../shared/world-capabilities.js';
import type {
  DomainEventPayload,
  FloorMemoryAction,
  FloorMemoryInfoTransfer,
  FloorMemoryQuote,
  LiveWorldState,
  WorldEntityKind,
  WorldPackEntity,
} from '../../shared/types.js';

/**
 * 人物规范名归一化器（EntityCanonicalizer）：
 * 严格仅索引 category === 'character' 实体与 LiveWorldState.characters，
 * 将所有别称、敬称、简称统一归并至唯一规范主键，彻底根治同一人物在状态树与记忆库中的分裂问题。
 */
export class EntityCanonicalizer {
  private readonly aliasToCanonical = new Map<string, string>();
  private readonly canonicalSet = new Set<string>();

  constructor(params: {
    entities?: WorldPackEntity[];
    state?: Pick<LiveWorldState, 'characters' | 'protagonist'>;
  }) {
    const { entities = [], state } = params;

    // 1. 先注册主角规范名
    if (state?.protagonist?.name) {
      const pName = state.protagonist.name.trim();
      if (pName) {
        this.canonicalSet.add(pName);
        this.registerAlias(pName, pName);
      }
    }

    // 2. 注册 WorldPack 角色实体（严禁非角色实体别名污染人名归一化；群像不覆盖具体人名）
    for (const e of entities) {
      if (e.category !== 'character') continue;
      if (e.entityScope === 'group' && e.mvuNames.length > 1) {
        for (const mn of e.mvuNames) {
          const clean = mn.trim();
          if (clean) {
            this.canonicalSet.add(clean);
            this.registerAlias(clean, clean);
          }
        }
        continue;
      }

      const canonical = (e.mvuNames[0] || e.comment || '').trim();
      if (!canonical) continue;
      this.canonicalSet.add(canonical);
      this.registerAlias(canonical, canonical);

      for (const mn of e.mvuNames) {
        this.registerAlias(mn, canonical);
      }
      for (const al of e.aliases || []) {
        this.registerAlias(al, canonical);
      }
    }

    // 3. 补充既有 LiveWorldState 中已建档的人物名（保留已存在野生/晋升 NPC 主键）
    if (state?.characters) {
      for (const name of Object.keys(state.characters)) {
        const clean = name.trim();
        if (!clean) continue;
        const mapped = this.aliasToCanonical.get(this.normalizeKey(clean));
        if (!mapped) {
          this.canonicalSet.add(clean);
          this.registerAlias(clean, clean);
        }
      }
    }
  }

  private normalizeKey(raw: string): string {
    return raw
      .trim()
      .replace(/[（(][^）)]*[）)]/g, '')
      .replace(/\s+/g, '')
      .toLowerCase();
  }

  private registerAlias(alias: string, canonical: string): void {
    const trimmed = alias.trim();
    if (!trimmed || trimmed.length < 2) return;
    const key = this.normalizeKey(trimmed);
    if (!key || key.length < 2) return;
    if (this.canonicalSet.has(trimmed) && trimmed !== canonical) return;
    if (!this.aliasToCanonical.has(key)) {
      this.aliasToCanonical.set(key, canonical);
    }
  }

  public canonicalizeName(raw: string): string {
    const trimmed = (raw || '').trim();
    if (!trimmed) return '';
    if (this.canonicalSet.has(trimmed)) return trimmed;

    const key = this.normalizeKey(trimmed);
    const exact = this.aliasToCanonical.get(key);
    if (exact) return exact;

    const stripped = trimmed.replace(/[（(][^）)]*[）)]/g, '').trim();
    if (stripped && this.canonicalSet.has(stripped)) return stripped;
    if (stripped) {
      const strippedHit = this.aliasToCanonical.get(this.normalizeKey(stripped));
      if (strippedHit) return strippedHit;
    }

    return stripped || trimmed;
  }

  public hasKnownCharacter(raw: string): boolean {
    const trimmed = (raw || '').trim();
    if (!trimmed) return false;
    if (this.canonicalSet.has(trimmed)) return true;
    const key = this.normalizeKey(trimmed);
    if (this.aliasToCanonical.has(key)) return true;
    const stripped = trimmed.replace(/[（(][^）)]*[）)]/g, '').trim();
    return Boolean(
      stripped && (this.canonicalSet.has(stripped) || this.aliasToCanonical.has(this.normalizeKey(stripped))),
    );
  }

  public canonicalizeList(names: string[]): string[] {
    const out: string[] = [];
    const seen = new Set<string>();
    for (const raw of names) {
      const c = this.canonicalizeName(raw);
      if (c && !seen.has(c)) {
        seen.add(c);
        out.push(c);
      }
    }
    return out;
  }

  public canonicalizeEvent(ev: DomainEventPayload): DomainEventPayload {
    switch (ev.type) {
      case 'ENTITY_UPDATED':
        return {
          ...ev,
          name: this.canonicalizeName(ev.name),
          stances: ev.stances
            ? ev.stances
                .map((s) => ({
                  ...s,
                  toward: this.canonicalizeName(s.toward),
                }))
                .filter((s) => s.toward && s.stance)
            : undefined,
        };
      case 'ENTITY_DIED': {
        const canonical = this.canonicalizeName(ev.name);
        const tombstone =
          ev.name !== canonical && ev.tombstone.startsWith(ev.name)
            ? `${canonical}${ev.tombstone.slice(ev.name.length)}`
            : ev.tombstone;
        return { ...ev, name: canonical, tombstone };
      }
      case 'NPC_CREATED':
        return { ...ev, name: this.canonicalizeName(ev.name) };
      case 'METER_CHANGED':
        if (ev.scope === 'character' && ev.target) {
          return { ...ev, target: this.canonicalizeName(ev.target) };
        }
        return ev;
      case 'WORLD_ENTITY_UPSERTED':
        return {
          ...ev,
          owner:
            ev.owner === undefined
              ? undefined
              : ev.owner.trim()
                ? this.canonicalizeName(ev.owner)
                : '',
        };
      case 'OPEN_LOOP_UPSERTED':
        return {
          ...ev,
          owner: ev.owner ? this.canonicalizeName(ev.owner) : undefined,
          counterparty: ev.counterparty ? this.canonicalizeName(ev.counterparty) : undefined,
        };
      case 'FACT_LEARNED':
        return {
          ...ev,
          knownBy: this.canonicalizeList(ev.knownBy),
          ...(ev.misconceptions !== undefined ? {
            misconceptions: Array.from(ev.misconceptions.reduce((map, item) => {
              const holder = this.canonicalizeName(item.holder);
              const belief = item.belief.trim();
              if (holder && belief) {
                map.delete(holder);
                map.set(holder, { ...item, holder, belief });
              }
              return map;
            }, new Map<string, NonNullable<typeof ev.misconceptions>[number]>()).values()).slice(-8),
          } : {}),
        };
      default:
        return ev;
    }
  }

  public canonicalizeFloorMemoryInput<
    T extends {
      presentEntities: string[];
      mentionedEntities: string[];
      keyActions: FloorMemoryAction[];
      exactQuotes: FloorMemoryQuote[];
      infoTransfers: FloorMemoryInfoTransfer[];
    },
  >(fm: T): T {
    return {
      ...fm,
      presentEntities: this.canonicalizeList(fm.presentEntities),
      mentionedEntities: this.canonicalizeList(fm.mentionedEntities),
      keyActions: fm.keyActions.map((a) => ({
        ...a,
        actor: this.canonicalizeName(a.actor),
        target: a.target ? this.canonicalizeName(a.target) : undefined,
      })),
      exactQuotes: fm.exactQuotes.map((q) => ({
        ...q,
        speaker: q.speaker ? this.canonicalizeName(q.speaker) : '',
      })),
      infoTransfers: fm.infoTransfers.map((t) => ({
        ...t,
        from: this.canonicalizeName(t.from),
        to: this.canonicalizeName(t.to),
      })),
    };
  }
}

const ALL_WORLD_ENTITY_KINDS: WorldEntityKind[] = ['place', 'faction', 'item', 'rule'];

/**
 * 统一非人物动态世界实体归一化器（按 kind 分命名空间建索引）：
 * 彻底隔离 character 的 EntityCanonicalizer，防止同名据点与势力互串。
 */
export class WorldEntityCanonicalizer {
  private readonly aliasByKind = new Map<WorldEntityKind, Map<string, string>>();
  private readonly canonicalSetByKind = new Map<WorldEntityKind, Set<string>>();
  private readonly staticByKey = new Map<string, WorldPackEntity>();

  constructor(params: {
    entities?: WorldPackEntity[];
    state?: Pick<LiveWorldState, 'worldEntities'>;
  }) {
    for (const kind of ALL_WORLD_ENTITY_KINDS) {
      this.aliasByKind.set(kind, new Map());
      this.canonicalSetByKind.set(kind, new Set());
    }

    const { entities = [], state } = params;
    for (const e of entities) {
      const kind = STATIC_TO_WORLD_ENTITY_KIND[e.category];
      if (!kind) continue;
      const canonical = cleanEntityDisplayName(e).trim();
      if (!canonical) continue;
      const key = makeWorldEntityKey(kind, canonical);
      if (!this.staticByKey.has(key)) {
        this.staticByKey.set(key, e);
      }
      this.registerEntry(kind, canonical, [canonical, e.comment, ...e.mvuNames, ...(e.aliases || [])]);
    }

    if (state?.worldEntities) {
      for (const ent of Object.values(state.worldEntities)) {
        if (!ent || !ent.kind || !ent.name) continue;
        this.registerDynamic(ent.kind, ent.name);
      }
    }
  }

  private normalizeKey(raw: string): string {
    return raw
      .trim()
      .replace(/[（(][^）)]*[）)]/g, '')
      .replace(/\s+/g, '')
      .toLowerCase();
  }

  private registerEntry(kind: WorldEntityKind, canonical: string, aliases: string[]): void {
    const cleanCanon = canonical.trim();
    if (!cleanCanon) return;
    const cSet = this.canonicalSetByKind.get(kind)!;
    const aMap = this.aliasByKind.get(kind)!;
    cSet.add(cleanCanon);

    for (const al of aliases) {
      const trimmed = (al || '').trim();
      if (!trimmed || trimmed.length < 2) continue;
      const norm = this.normalizeKey(trimmed);
      if (!norm || norm.length < 2) continue;
      if (cSet.has(trimmed) && trimmed !== cleanCanon) continue;
      if (!aMap.has(norm)) {
        aMap.set(norm, cleanCanon);
      }
    }
  }

  public registerDynamic(kind: WorldEntityKind, canonicalName: string): string {
    const clean = (canonicalName || '').trim();
    if (!clean) return '';
    const resolved = this.canonicalizeName(kind, clean);
    this.registerEntry(kind, resolved, [resolved, clean]);
    return resolved;
  }

  public canonicalizeName(kind: WorldEntityKind, raw: string): string {
    const trimmed = (raw || '').trim();
    if (!trimmed) return '';
    const cSet = this.canonicalSetByKind.get(kind)!;
    const aMap = this.aliasByKind.get(kind)!;
    if (cSet.has(trimmed)) return trimmed;

    const exact = aMap.get(this.normalizeKey(trimmed));
    if (exact) return exact;

    const stripped = trimmed.replace(/[（(][^）)]*[）)]/g, '').trim();
    if (stripped && cSet.has(stripped)) return stripped;
    if (stripped) {
      const strippedHit = aMap.get(this.normalizeKey(stripped));
      if (strippedHit) return strippedHit;
    }

    return stripped || trimmed;
  }

  public canonicalizeKey(kind: WorldEntityKind, raw: string): string {
    return makeWorldEntityKey(kind, this.canonicalizeName(kind, raw));
  }

  public hasKnownEntity(kind: WorldEntityKind, raw: string): boolean {
    const trimmed = (raw || '').trim();
    if (!trimmed) return false;
    const cSet = this.canonicalSetByKind.get(kind)!;
    const aMap = this.aliasByKind.get(kind)!;
    if (cSet.has(trimmed) || aMap.has(this.normalizeKey(trimmed))) return true;
    const stripped = trimmed.replace(/[（(][^）)]*[）)]/g, '').trim();
    return Boolean(stripped && (cSet.has(stripped) || aMap.has(this.normalizeKey(stripped))));
  }

  public findStaticEntity(kind: WorldEntityKind, raw: string): WorldPackEntity | undefined {
    const canonical = this.canonicalizeName(kind, raw);
    return this.staticByKey.get(makeWorldEntityKey(kind, canonical));
  }

  public findKindAndCanonical(
    raw: string,
    preferredKinds: WorldEntityKind[] = ALL_WORLD_ENTITY_KINDS,
  ): { kind: WorldEntityKind; canonical: string } | null {
    for (const kind of preferredKinds) {
      if (this.hasKnownEntity(kind, raw)) {
        return { kind, canonical: this.canonicalizeName(kind, raw) };
      }
    }
    return null;
  }

  public canonicalizeEvent(ev: DomainEventPayload): DomainEventPayload {
    if (ev.type === 'WORLD_ENTITY_UPSERTED') {
      return {
        ...ev,
        name: this.canonicalizeName(ev.kind, ev.name),
      };
    }
    if (ev.type === 'METER_CHANGED' && ev.scope === 'faction' && ev.target) {
      return {
        ...ev,
        target: this.canonicalizeName('faction', ev.target),
      };
    }
    return ev;
  }

  /**
   * 仅对 FloorMemory 中的非角色条目（未命中已知人物的 mentionedEntities 与 locations）做世界实体规范名归并
   */
  public canonicalizeFloorMemoryNonChar<
    T extends {
      mentionedEntities: string[];
      locations: string[];
    },
  >(fm: T, isKnownCharacter?: (name: string) => boolean): T {
    const normMentioned: string[] = [];
    const seenMentioned = new Set<string>();
    for (const raw of fm.mentionedEntities) {
      const trimmed = (raw || '').trim();
      if (!trimmed) continue;
      let resolved = trimmed;
      if (!isKnownCharacter?.(trimmed)) {
        const hit = this.findKindAndCanonical(trimmed, ['faction', 'place', 'item', 'rule']);
        if (hit) resolved = hit.canonical;
      }
      if (!seenMentioned.has(resolved)) {
        seenMentioned.add(resolved);
        normMentioned.push(resolved);
      }
    }

    const normLocs: string[] = [];
    const seenLocs = new Set<string>();
    for (const raw of fm.locations) {
      const trimmed = (raw || '').trim();
      if (!trimmed) continue;
      const resolved = this.hasKnownEntity('place', trimmed)
        ? this.canonicalizeName('place', trimmed)
        : trimmed;
      if (!seenLocs.has(resolved)) {
        seenLocs.add(resolved);
        normLocs.push(resolved);
      }
    }

    return {
      ...fm,
      mentionedEntities: normMentioned,
      locations: normLocs,
    };
  }
}
