import type {
  DomainEventPayload,
  FloorMemoryAction,
  FloorMemoryInfoTransfer,
  FloorMemoryQuote,
  LiveWorldState,
  WorldPackEntity,
} from '../../shared/types.js';

/**
 * P1.4 实体规范名归一化器（EntityCanonicalizer）：
 * 基于 WorldPack 的 mvuNames / aliases 与本档既有 LiveWorldState 人物表，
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

    // 2. 注册 WorldPack 角色实体（严禁 event/place/secret 等非角色实体别名污染人名归一化；仅单人/明确实体建立规范映射，群像不覆盖具体人名）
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
    // 已有更高优先级规范名自身不覆盖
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

    // 去除括号补充说明后再查一次（例如 “林某（副手）” -> “林某”）
    const stripped = trimmed.replace(/[（(][^）)]*[）)]/g, '').trim();
    if (stripped && this.canonicalSet.has(stripped)) return stripped;
    if (stripped) {
      const strippedHit = this.aliasToCanonical.get(this.normalizeKey(stripped));
      if (strippedHit) return strippedHit;
    }

    return stripped || trimmed;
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
