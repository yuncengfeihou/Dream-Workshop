import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { extractFtsBigrams, toChineseBigrams } from '../../shared/calendar.js';
import { DEFAULT_GLOBAL_TEXT_RULES, degradeProseToMarkdown } from '../../shared/text-rules.js';
import type {
  ActionIntent,
  BookmarkListEntry,
  BookmarkRecord,
  BranchSummary,
  CopilotMessageMeta,
  CopilotMessageRecord,
  CopilotMessageRole,
  CopilotTopicRecord,
  DirectorBeatSheet,
  DomainEventPayload,
  FloorMemoryAction,
  FloorMemoryInfoTransfer,
  FloorMemoryQuote,
  FloorMemoryRecord,
  FloorMemorySource,
  GuardrailAlert,
  LiveWorldState,
  ProseSearchHit,
  ProseSearchResult,
  SaveMeta,
  StoredDomainEvent,
  TextTransformRule,
  TokenUsageSummary,
  TurnInspectSnapshot,
  TurnOptionsItem,
  TurnRecord,
  WorldPackMeta,
} from '../../shared/types.js';
import { projectWorldState } from '../engine/state-projector.js';
import { runSchemaInitWithVersionGuard, SAVE_SCHEMA_VERSION } from './schema-version.js';
import { bufferToFloat32, cosineSimilarity, float32ToBuffer } from '../llm/embedding.js';

export type MemoryL1Record = FloorMemoryRecord;

export interface MemoryL2Volume {
  id: string;
  branchRootTurnId: string;
  anchorTurnId: string;
  volumeIndex: number;
  fromTurnIndex: number;
  toTurnIndex: number;
  title: string;
  summaryText: string;
  createdAt: number;
}

export class SaveStore {
  private static readonly IN_CHUNK_SIZE = 900;
  private db: DatabaseSync;
  public readonly filePath: string;

  private queryInChunks<T>(
    ids: string[],
    runChunk: (chunk: string[], placeholders: string) => T[],
  ): T[] {
    if (ids.length === 0) return [];
    const out: T[] = [];
    for (let i = 0; i < ids.length; i += SaveStore.IN_CHUNK_SIZE) {
      const chunk = ids.slice(i, i + SaveStore.IN_CHUNK_SIZE);
      const placeholders = chunk.map(() => '?').join(', ');
      out.push(...runChunk(chunk, placeholders));
    }
    return out;
  }

  constructor(filePath: string) {
    this.filePath = filePath;
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    this.db = new DatabaseSync(filePath);
    try {
      this.db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON;');
      runSchemaInitWithVersionGuard(
        this.db,
        {
          label: '存档',
          filePath,
          expected: SAVE_SCHEMA_VERSION,
        },
        () => this.initSchema(),
      );
    } catch (err) {
      try {
        this.db.close();
      } catch {
        // ignore close failure while rejecting a bad file
      }
      throw err;
    }
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS save_meta (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        world_pack_id TEXT NOT NULL,
        preset_id TEXT NOT NULL,
        active_branch_id TEXT NOT NULL,
        head_turn_id TEXT NOT NULL,
        opening_id TEXT NOT NULL,
        initial_state_json TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS branches (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        head_turn_id TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS turns (
        id TEXT PRIMARY KEY,
        parent_id TEXT,
        branch_id TEXT NOT NULL,
        turn_index INTEGER NOT NULL,
        prose_version INTEGER NOT NULL DEFAULT 1,
        user_input TEXT NOT NULL,
        action_intent_json TEXT,
        prose_text TEXT NOT NULL,
        thinking_text TEXT,
        thinking_ms INTEGER,
        director_json TEXT,
        options_json TEXT NOT NULL DEFAULT '[]',
        guardrail_json TEXT NOT NULL DEFAULT '[]',
        activated_lore_json TEXT NOT NULL DEFAULT '[]',
        metrics_json TEXT NOT NULL DEFAULT '{}',
        created_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_turns_parent ON turns(parent_id);

      CREATE TABLE IF NOT EXISTS domain_events (
        id TEXT PRIMARY KEY,
        turn_id TEXT NOT NULL,
        seq INTEGER NOT NULL,
        payload_json TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        source TEXT NOT NULL DEFAULT 'chronicler',
        created_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_events_turn ON domain_events(turn_id, seq);

      CREATE TABLE IF NOT EXISTS memory_l1 (
        id TEXT PRIMARY KEY,
        turn_id TEXT NOT NULL UNIQUE,
        turn_index INTEGER NOT NULL,
        era_date TEXT NOT NULL,
        elapsed_days INTEGER NOT NULL DEFAULT 0,
        location TEXT NOT NULL,
        summary TEXT NOT NULL,
        arc_tag TEXT,
        source TEXT NOT NULL DEFAULT 'ai',
        entities_json TEXT NOT NULL DEFAULT '[]',
        mentioned_entities_json TEXT NOT NULL DEFAULT '[]',
        locations_json TEXT NOT NULL DEFAULT '[]',
        key_actions_json TEXT NOT NULL DEFAULT '[]',
        exact_quotes_json TEXT NOT NULL DEFAULT '[]',
        commitments_json TEXT NOT NULL DEFAULT '[]',
        info_transfers_json TEXT NOT NULL DEFAULT '[]',
        notable_details_json TEXT NOT NULL DEFAULT '[]',
        private_notes TEXT,
        embedding BLOB,
        created_at INTEGER NOT NULL
      );

      CREATE VIRTUAL TABLE IF NOT EXISTS memory_l1_fts USING fts5(
        memory_id UNINDEXED,
        turn_id UNINDEXED,
        bigrams
      );

      CREATE VIRTUAL TABLE IF NOT EXISTS turns_prose_fts USING fts5(
        turn_id UNINDEXED,
        bigrams
      );

      CREATE TABLE IF NOT EXISTS memory_l2_volumes (
        id TEXT PRIMARY KEY,
        anchor_turn_id TEXT NOT NULL,
        volume_index INTEGER NOT NULL,
        from_turn_index INTEGER NOT NULL,
        to_turn_index INTEGER NOT NULL,
        title TEXT NOT NULL,
        summary_text TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS turn_routing_cache (
        turn_id TEXT PRIMARY KEY,
        scores_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS turn_inspect_snapshots (
        turn_id TEXT PRIMARY KEY,
        snapshot_json TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS bookmarks (
        id TEXT PRIMARY KEY,
        turn_id TEXT NOT NULL UNIQUE,
        note TEXT,
        tags_json TEXT NOT NULL DEFAULT '[]',
        created_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_bookmarks_created ON bookmarks(created_at DESC);

      CREATE TABLE IF NOT EXISTS copilot_topics (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        anchor_turn_id TEXT,
        branch_id TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_copilot_topics_updated ON copilot_topics(updated_at DESC);

      CREATE TABLE IF NOT EXISTS copilot_messages (
        id TEXT PRIMARY KEY,
        topic_id TEXT NOT NULL,
        anchor_turn_id TEXT,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        thinking_text TEXT,
        thinking_ms INTEGER,
        meta_json TEXT,
        created_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_copilot_topic ON copilot_messages(topic_id, created_at ASC);
    `);

  }


  private syncTurnProseFts(turnId: string, userInput: string, proseText: string): void {
    this.db.prepare('DELETE FROM turns_prose_fts WHERE turn_id = ?').run(turnId);
    this.db
      .prepare('INSERT INTO turns_prose_fts (turn_id, bigrams) VALUES (?, ?)')
      .run(turnId, toChineseBigrams(`${userInput || ''}\n${proseText || ''}`));
  }

  public initNewSave(params: {
    id: string;
    title: string;
    worldPackId: string;
    presetId: string;
    openingId: string;
    openingProse: string;
    initialState: LiveWorldState;
  }): { meta: SaveMeta; rootTurn: TurnRecord } {
    const now = Date.now();
    const branchId = 'main';
    const rootTurnId = `turn_${crypto.randomBytes(6).toString('hex')}`;

    this.db.exec('BEGIN');
    try {
      this.db
        .prepare(
          `INSERT INTO save_meta (
            id, title, world_pack_id, preset_id, active_branch_id, head_turn_id,
            opening_id, initial_state_json, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          params.id,
          params.title,
          params.worldPackId,
          params.presetId,
          branchId,
          rootTurnId,
          params.openingId,
          JSON.stringify(params.initialState),
          now,
          now,
        );

      this.db
        .prepare('INSERT INTO branches (id, name, head_turn_id, created_at) VALUES (?, ?, ?, ?)')
        .run(branchId, '主时间线', rootTurnId, now);

      this.db
        .prepare(
          `INSERT INTO turns (
            id, parent_id, branch_id, turn_index, user_input, action_intent_json,
            prose_text, director_json, options_json, guardrail_json,
            activated_lore_json, metrics_json, created_at
          ) VALUES (?, NULL, ?, 0, '', NULL, ?, NULL, '[]', '[]', '[]', '{}', ?)`,
        )
        .run(rootTurnId, branchId, params.openingProse, now);

      this.syncTurnProseFts(rootTurnId, '', params.openingProse);

      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    return {
      meta: this.getMeta(),
      rootTurn: this.getTurn(rootTurnId)!,
    };
  }

  public getMeta(): SaveMeta {
    const r = this.db.prepare('SELECT * FROM save_meta LIMIT 1').get() as Record<string, unknown> | undefined;
    if (!r) throw new Error(`Save not initialized: ${this.filePath}`);
    return {
      id: String(r.id),
      title: String(r.title),
      worldPackId: String(r.world_pack_id),
      presetId: String(r.preset_id),
      activeBranchId: String(r.active_branch_id),
      headTurnId: String(r.head_turn_id),
      openingId: String(r.opening_id),
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at),
    };
  }

  /** 仅用于存档备份导入：改写存档 id 与标题，避免与本地既有档冲突 */
  public replaceMetaForImport(params: { id: string; title: string }): SaveMeta {
    this.db
      .prepare('UPDATE save_meta SET id = ?, title = ?, updated_at = ?')
      .run(params.id, params.title, Date.now());
    return this.getMeta();
  }

  public getInitialState(): LiveWorldState {
    const r = this.db.prepare('SELECT initial_state_json FROM save_meta LIMIT 1').get() as {
      initial_state_json: string;
    };
    return JSON.parse(r.initial_state_json) as LiveWorldState;
  }

  public updatePresetId(presetId: string): void {
    this.db.prepare('UPDATE save_meta SET preset_id = ?, updated_at = ?').run(presetId, Date.now());
  }

  public renameSave(title: string): SaveMeta {
    const clean = title.trim();
    if (!clean) throw new Error('存档名称不能为空');
    this.db.prepare('UPDATE save_meta SET title = ?, updated_at = ?').run(clean, Date.now());
    return this.getMeta();
  }

  /**
   * 仅在第 0 回（尚未开始第 1 回合）原地切换开场白与初始时空状态，无损重设序幕。
   */
  public switchOpening(params: {
    openingId: string;
    openingProse: string;
    initialState: LiveWorldState;
    title?: string;
  }): { meta: SaveMeta; rootTurn: TurnRecord } {
    this.db.exec('BEGIN');
    try {
      const countRow = this.db.prepare('SELECT COUNT(*) AS c FROM turns').get() as { c: number };
      if (Number(countRow?.c || 0) !== 1) {
        throw new Error('仅在序幕阶段（尚未开始第 1 回合）支持切换开场白');
      }
      const root = this.db
        .prepare('SELECT id, turn_index, parent_id FROM turns LIMIT 1')
        .get() as { id: string; turn_index: number; parent_id: string | null } | undefined;
      if (!root || Number(root.turn_index) !== 0 || root.parent_id !== null) {
        throw new Error('仅在序幕阶段（尚未开始第 1 回合）支持切换开场白');
      }
      const now = Date.now();
      if (params.title?.trim()) {
        this.db
          .prepare(
            'UPDATE save_meta SET opening_id = ?, initial_state_json = ?, title = ?, updated_at = ?',
          )
          .run(params.openingId, JSON.stringify(params.initialState), params.title.trim(), now);
      } else {
        this.db
          .prepare('UPDATE save_meta SET opening_id = ?, initial_state_json = ?, updated_at = ?')
          .run(params.openingId, JSON.stringify(params.initialState), now);
      }
      this.db
        .prepare('UPDATE turns SET prose_text = ?, prose_version = prose_version + 1 WHERE id = ?')
        .run(params.openingProse, root.id);
      this.syncTurnProseFts(root.id, '', params.openingProse);
      this.db.exec('COMMIT');
      return { meta: this.getMeta(), rootTurn: this.getTurn(root.id)! };
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  public getTurn(turnId: string): TurnRecord | null {
    const r = this.db.prepare('SELECT * FROM turns WHERE id = ?').get(turnId) as
      | Record<string, unknown>
      | undefined;
    if (!r) return null;
    return this.mapTurnRow(r);
  }

  private mapTurnRow(r: Record<string, unknown>): TurnRecord {
    return {
      id: String(r.id),
      parentId: r.parent_id ? String(r.parent_id) : null,
      branchId: String(r.branch_id),
      turnIndex: Number(r.turn_index),
      proseVersion: Number(r.prose_version || 1),
      userInput: String(r.user_input || ''),
      actionIntent: r.action_intent_json ? (JSON.parse(String(r.action_intent_json)) as ActionIntent) : null,
      proseText: String(r.prose_text || ''),
      ...(r.thinking_text ? { thinkingText: String(r.thinking_text) } : {}),
      ...(r.thinking_ms !== null && r.thinking_ms !== undefined
        ? { thinkingMs: Number(r.thinking_ms) }
        : {}),
      directorSheet: r.director_json ? (JSON.parse(String(r.director_json)) as DirectorBeatSheet) : null,
      options: JSON.parse(String(r.options_json || '[]')) as TurnOptionsItem[],
      guardrailAlerts: JSON.parse(String(r.guardrail_json || '[]')) as GuardrailAlert[],
      activatedLoreIds: JSON.parse(String(r.activated_lore_json || '[]')) as string[],
      metrics: JSON.parse(String(r.metrics_json || '{}')) as TokenUsageSummary,
      createdAt: Number(r.created_at),
    };
  }

  private mapFloorMemoryRow(r: Record<string, unknown>): FloorMemoryRecord {
    const parsedQuotes = JSON.parse(String(r.exact_quotes_json || '[]')) as FloorMemoryQuote[];
    const rawSource = String(r.source || 'ai');
    const source: FloorMemorySource =
      rawSource === 'user' || rawSource === 'fallback_degraded' || rawSource === 'user_deleted'
        ? rawSource
        : 'ai';
    return {
      id: String(r.id),
      turnId: String(r.turn_id),
      turnIndex: Number(r.turn_index),
      eraDate: String(r.era_date),
      elapsedDays: Number(r.elapsed_days ?? 0),
      location: String(r.location),
      summary: String(r.summary),
      arcTag: r.arc_tag ? String(r.arc_tag) : undefined,
      source,
      presentEntities: JSON.parse(String(r.entities_json || '[]')) as string[],
      mentionedEntities: JSON.parse(String(r.mentioned_entities_json || '[]')) as string[],
      locations: JSON.parse(String(r.locations_json || '[]')) as string[],
      keyActions: JSON.parse(String(r.key_actions_json || '[]')) as FloorMemoryAction[],
      exactQuotes: parsedQuotes,
      commitments: JSON.parse(String(r.commitments_json || '[]')) as string[],
      infoTransfers: JSON.parse(String(r.info_transfers_json || '[]')) as FloorMemoryInfoTransfer[],
      notableDetails: JSON.parse(String(r.notable_details_json || '[]')) as string[],
      privateNotes: r.private_notes ? String(r.private_notes) : undefined,
      createdAt: Number(r.created_at),
    };
  }

  /**
   * 轻量血统链路查询：基于主键递归 CTE 沿 parent_id 向上追溯，彻底消除全表 SCAN turns；
   * 传 limit 时 O(limit) 截断最近 N 条，并按 ORDER BY d DESC 保持从早到晚正序。
   */
  public getLineageTurnIds(
    targetTurnId?: string,
    limit?: number,
  ): Array<{ id: string; parentId: string | null; turnIndex: number }> {
    const headId = targetTurnId || this.getMeta().headTurnId;
    const rows =
      limit !== undefined && limit > 0
        ? (this.db
            .prepare(
              `WITH RECURSIVE chain(id, parent_id, turn_index, d) AS (
                 SELECT id, parent_id, turn_index, 0 FROM turns WHERE id = ?
                 UNION ALL
                 SELECT t.id, t.parent_id, t.turn_index, chain.d + 1
                 FROM turns t JOIN chain ON t.id = chain.parent_id
                 WHERE chain.parent_id IS NOT NULL AND chain.d + 1 < ?
               )
               SELECT id, parent_id, turn_index FROM chain ORDER BY d DESC`,
            )
            .all(headId, Math.floor(limit)) as Array<{
            id: string;
            parent_id: string | null;
            turn_index: number;
          }>)
        : (this.db
            .prepare(
              `WITH RECURSIVE chain(id, parent_id, turn_index, d) AS (
                 SELECT id, parent_id, turn_index, 0 FROM turns WHERE id = ?
                 UNION ALL
                 SELECT t.id, t.parent_id, t.turn_index, chain.d + 1
                 FROM turns t JOIN chain ON t.id = chain.parent_id
                 WHERE chain.parent_id IS NOT NULL AND chain.d < 100000
               )
               SELECT id, parent_id, turn_index FROM chain ORDER BY d DESC`,
            )
            .all(headId) as Array<{
            id: string;
            parent_id: string | null;
            turn_index: number;
          }>);

    return rows.map((r) => ({
      id: String(r.id),
      parentId: r.parent_id ? String(r.parent_id) : null,
      turnIndex: Number(r.turn_index),
    }));
  }

  public getTurnsByIds(turnIds: string[]): TurnRecord[] {
    if (turnIds.length === 0) return [];
    const uniqueIds = Array.from(new Set(turnIds));
    const rows = this.queryInChunks(uniqueIds, (chunk, ph) =>
      this.db.prepare(`SELECT * FROM turns WHERE id IN (${ph})`).all(...chunk) as Array<
        Record<string, unknown>
      >,
    );
    const byId = new Map<string, TurnRecord>();
    for (const r of rows) {
      const t = this.mapTurnRow(r);
      byId.set(t.id, t);
    }
    const out: TurnRecord[] = [];
    for (const id of turnIds) {
      const hit = byId.get(id);
      if (hit) out.push(hit);
    }
    return out;
  }

  public getLineageLocationHistory(targetTurnId?: string): string[] {
    const lineage = this.getLineageTurnIds(targetTurnId);
    if (lineage.length === 0) return [];
    const orderByTurnId = new Map<string, number>();
    lineage.forEach((n, idx) => orderByTurnId.set(n.id, idx));
    const rows = this.queryInChunks(
      lineage.map((n) => n.id),
      (chunk, ph) =>
        this.db
          .prepare(
            `SELECT turn_id, seq, json_extract(payload_json, '$.location') AS loc
             FROM domain_events
             WHERE turn_id IN (${ph})
               AND enabled = 1
               AND json_extract(payload_json, '$.type') = 'CLOCK_ADVANCED'`,
          )
          .all(...chunk) as Array<{ turn_id: string; seq: number; loc: unknown }>,
    );
    rows.sort(
      (a, b) =>
        (orderByTurnId.get(String(a.turn_id)) ?? 0) - (orderByTurnId.get(String(b.turn_id)) ?? 0) ||
        Number(a.seq || 0) - Number(b.seq || 0),
    );
    return rows
      .map((r) => (typeof r.loc === 'string' ? r.loc.trim() : ''))
      .filter(Boolean);
  }

  public getLineageTurns(targetTurnId?: string, limit?: number): TurnRecord[] {
    const ids = this.getLineageTurnIds(targetTurnId, limit).map((n) => n.id);
    return this.getTurnsByIds(ids);
  }

  public getAllTurnsTree(): Array<{
    id: string;
    parentId: string | null;
    branchId: string;
    turnIndex: number;
    userInputPreview: string;
    prosePreview: string;
    createdAt: number;
  }> {
    const rows = this.db
      .prepare(
        `SELECT id, parent_id, branch_id, turn_index,
                substr(user_input, 1, 60) AS user_input_preview,
                substr(prose_text, 1, 120) AS prose_preview,
                created_at
         FROM turns
         ORDER BY turn_index ASC, created_at ASC`,
      )
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      parentId: r.parent_id ? String(r.parent_id) : null,
      branchId: String(r.branch_id),
      turnIndex: Number(r.turn_index),
      userInputPreview: String(r.user_input_preview || ''),
      prosePreview: String(r.prose_preview || '').replace(/\s+/g, ' ').slice(0, 80),
      createdAt: Number(r.created_at),
    }));
  }

  public listBranches(): BranchSummary[] {
    const branchRows = this.db
      .prepare('SELECT id, name, head_turn_id, created_at FROM branches ORDER BY created_at ASC')
      .all() as Array<Record<string, unknown>>;
    if (branchRows.length === 0) return [];

    const turnParentRows = this.db
      .prepare('SELECT id, parent_id FROM turns')
      .all() as Array<{ id: string; parent_id: string | null }>;
    const parentById = new Map<string, string | null>();
    for (const r of turnParentRows) {
      parentById.set(String(r.id), r.parent_id ? String(r.parent_id) : null);
    }

    return branchRows.map((r) => {
      const headTurnId = String(r.head_turn_id);
      let depth = 0;
      let cur: string | null = headTurnId;
      const guard = new Set<string>();
      while (cur && parentById.has(cur) && !guard.has(cur)) {
        guard.add(cur);
        depth += 1;
        cur = parentById.get(cur) ?? null;
      }
      return {
        id: String(r.id),
        name: String(r.name),
        headTurnId,
        turnCount: Math.max(0, depth - 1),
        createdAt: Number(r.created_at),
      };
    });
  }

  public appendTurn(params: {
    parentId: string;
    branchId: string;
    userInput: string;
    actionIntent: ActionIntent | null;
    proseText: string;
    thinkingText?: string;
    thinkingMs?: number;
    directorSheet: DirectorBeatSheet | null;
    activatedLoreIds: string[];
    metrics: TokenUsageSummary;
  }): TurnRecord {
    const parent = this.getTurn(params.parentId);
    if (!parent) throw new Error(`Parent turn not found: ${params.parentId}`);
    const id = `turn_${crypto.randomBytes(6).toString('hex')}`;
    const now = Date.now();
    const turnIndex = parent.turnIndex + 1;
    const thinkingText = params.thinkingText?.trim()
      ? params.thinkingText.slice(0, 200_000)
      : null;
    const thinkingMs =
      thinkingText && typeof params.thinkingMs === 'number' && Number.isFinite(params.thinkingMs)
        ? Math.max(0, Math.round(params.thinkingMs))
        : null;

    this.db.exec('BEGIN');
    try {
      this.db
        .prepare(
          `INSERT INTO turns (
            id, parent_id, branch_id, turn_index, user_input, action_intent_json,
            prose_text, thinking_text, thinking_ms, director_json, options_json, guardrail_json,
            activated_lore_json, metrics_json, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', '[]', ?, ?, ?)`,
        )
        .run(
          id,
          params.parentId,
          params.branchId,
          turnIndex,
          params.userInput,
          params.actionIntent ? JSON.stringify(params.actionIntent) : null,
          params.proseText,
          thinkingText,
          thinkingMs,
          params.directorSheet ? JSON.stringify(params.directorSheet) : null,
          JSON.stringify(params.activatedLoreIds),
          JSON.stringify(params.metrics),
          now,
        );

      this.syncTurnProseFts(id, params.userInput, params.proseText);

      this.db.prepare('UPDATE branches SET head_turn_id = ? WHERE id = ?').run(id, params.branchId);
      this.db
        .prepare('UPDATE save_meta SET active_branch_id = ?, head_turn_id = ?, updated_at = ?')
        .run(params.branchId, id, now);

      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    return this.getTurn(id)!;
  }

  private updateTurnAftermathNoTx(
    turnId: string,
    patch: {
      options?: TurnOptionsItem[];
      guardrailAlerts?: GuardrailAlert[];
      proseText?: string;
    },
  ): void {
    const cur = this.getTurn(turnId);
    if (!cur) return;
    const nextProse = patch.proseText ?? cur.proseText;
    this.db
      .prepare('UPDATE turns SET options_json = ?, guardrail_json = ?, prose_text = ? WHERE id = ?')
      .run(
        JSON.stringify(patch.options ?? cur.options),
        JSON.stringify(patch.guardrailAlerts ?? cur.guardrailAlerts),
        nextProse,
        turnId,
      );
    if (patch.proseText !== undefined) {
      this.syncTurnProseFts(turnId, cur.userInput, nextProse);
    }
  }

  public updateTurnAftermath(
    turnId: string,
    patch: {
      options?: TurnOptionsItem[];
      guardrailAlerts?: GuardrailAlert[];
      proseText?: string;
    },
  ): void {
    this.db.exec('BEGIN');
    try {
      this.updateTurnAftermathNoTx(turnId, patch);
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  public forkFromTurn(turnId: string, branchName: string): BranchSummary {
    const target = this.getTurn(turnId);
    if (!target) throw new Error(`Turn not found: ${turnId}`);
    const branchId = `br_${crypto.randomBytes(4).toString('hex')}`;
    const now = Date.now();
    this.db.exec('BEGIN');
    try {
      this.db
        .prepare('INSERT INTO branches (id, name, head_turn_id, created_at) VALUES (?, ?, ?, ?)')
        .run(branchId, branchName || `分支@${target.turnIndex}回`, turnId, now);
      this.db
        .prepare('UPDATE save_meta SET active_branch_id = ?, head_turn_id = ?, updated_at = ?')
        .run(branchId, turnId, now);
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    return this.listBranches().find((b) => b.id === branchId)!;
  }

  public checkoutTurn(turnId: string, branchId?: string): SaveMeta {
    const target = this.getTurn(turnId);
    if (!target) throw new Error(`Turn not found: ${turnId}`);
    const meta = this.getMeta();
    const targetBranch = branchId || target.branchId || meta.activeBranchId;
    const now = Date.now();
    this.db.exec('BEGIN');
    try {
      this.db.prepare('UPDATE branches SET head_turn_id = ? WHERE id = ?').run(turnId, targetBranch);
      this.db
        .prepare('UPDATE save_meta SET active_branch_id = ?, head_turn_id = ?, updated_at = ?')
        .run(targetBranch, turnId, now);
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    return this.getMeta();
  }

  private appendDomainEventsNoTx(
    turnId: string,
    events: Array<{ payload: DomainEventPayload; source: StoredDomainEvent['source'] }>,
  ): StoredDomainEvent[] {
    if (events.length === 0) return [];
    const maxRow = this.db
      .prepare('SELECT COALESCE(MAX(seq), 0) as m FROM domain_events WHERE turn_id = ?')
      .get(turnId) as { m: number };
    let seq = Number(maxRow?.m || 0);
    const now = Date.now();
    const inserted: StoredDomainEvent[] = [];
    const stmt = this.db.prepare(
      'INSERT INTO domain_events (id, turn_id, seq, payload_json, enabled, source, created_at) VALUES (?, ?, ?, ?, 1, ?, ?)',
    );
    for (const ev of events) {
      seq += 1;
      const id = `ev_${crypto.randomBytes(5).toString('hex')}`;
      stmt.run(id, turnId, seq, JSON.stringify(ev.payload), ev.source, now);
      inserted.push({
        id,
        turnId,
        seq,
        payload: ev.payload,
        enabled: true,
        source: ev.source,
        createdAt: now,
      });
    }
    return inserted;
  }

  public appendDomainEvents(
    turnId: string,
    events: Array<{ payload: DomainEventPayload; source: StoredDomainEvent['source'] }>,
  ): StoredDomainEvent[] {
    if (events.length === 0) return [];
    this.db.exec('BEGIN');
    try {
      const inserted = this.appendDomainEventsNoTx(turnId, events);
      this.db.exec('COMMIT');
      return inserted;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  private mapDomainEventRow(r: Record<string, unknown>): StoredDomainEvent {
    return {
      id: String(r.id),
      turnId: String(r.turn_id),
      seq: Number(r.seq),
      payload: JSON.parse(String(r.payload_json)) as DomainEventPayload,
      enabled: Number(r.enabled) === 1,
      source: String(r.source) as StoredDomainEvent['source'],
      createdAt: Number(r.created_at),
    };
  }

  public getTurnEvents(turnId: string): StoredDomainEvent[] {
    const rows = this.db
      .prepare('SELECT * FROM domain_events WHERE turn_id = ? ORDER BY seq ASC')
      .all(turnId) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapDomainEventRow(r));
  }

  public getTurnEventsBatch(
    turnIds: string[],
    options?: { enabledOnly?: boolean },
  ): Record<string, StoredDomainEvent[]> {
    const out: Record<string, StoredDomainEvent[]> = {};
    for (const tid of turnIds) out[tid] = [];
    const uniqueIds = Array.from(new Set(turnIds));
    if (uniqueIds.length === 0) return out;
    const enabledFilter = options?.enabledOnly ? ' AND enabled = 1' : '';
    const rows = this.queryInChunks(uniqueIds, (chunk, ph) =>
      this.db
        .prepare(`SELECT * FROM domain_events WHERE turn_id IN (${ph})${enabledFilter} ORDER BY seq ASC`)
        .all(...chunk) as Array<Record<string, unknown>>,
    );
    for (const r of rows) {
      const ev = this.mapDomainEventRow(r);
      if (out[ev.turnId]) out[ev.turnId].push(ev);
    }
    return out;
  }

  public listLineageEvents(
    targetTurnId?: string,
    options?: { limit?: number; offset?: number; order?: 'asc' | 'desc' },
  ): {
    events: Array<{ turnIndex: number; turnId: string; ev: StoredDomainEvent }>;
    total: number;
    hasMore: boolean;
  } {
    const lineage = this.getLineageTurnIds(targetTurnId);
    const eventsByTurn = this.getTurnEventsBatch(lineage.map((n) => n.id));
    const all: Array<{ turnIndex: number; turnId: string; ev: StoredDomainEvent }> = [];
    for (const node of lineage) {
      const evs = eventsByTurn[node.id] || [];
      for (const ev of evs) {
        all.push({ turnIndex: node.turnIndex, turnId: node.id, ev });
      }
    }
    if (options?.order !== 'asc') {
      all.reverse();
    }
    const offset = Math.max(0, Math.floor(options?.offset ?? 0));
    const limit = Math.max(1, Math.floor(options?.limit ?? 100));
    const sliced = all.slice(offset, offset + limit);
    return {
      events: sliced,
      total: all.length,
      hasMore: offset + sliced.length < all.length,
    };
  }

  public toggleEventEnabled(eventId: string, enabled: boolean): void {
    this.db.prepare('UPDATE domain_events SET enabled = ? WHERE id = ?').run(enabled ? 1 : 0, eventId);
  }

  private replaceTurnAftermathEventsNoTx(
    turnId: string,
    events: Array<{ payload: DomainEventPayload; source: StoredDomainEvent['source'] }>,
  ): StoredDomainEvent[] {
    const now = Date.now();
    const inserted: StoredDomainEvent[] = [];
    // 保留玩家手写 user_edit，仅原子替换 chronicler / system_rule / world_tick 产出
    this.db
      .prepare("DELETE FROM domain_events WHERE turn_id = ? AND source != 'user_edit'")
      .run(turnId);
    const maxRow = this.db
      .prepare('SELECT COALESCE(MAX(seq), 0) as m FROM domain_events WHERE turn_id = ?')
      .get(turnId) as { m: number };
    let seq = Number(maxRow?.m || 0);
    const stmt = this.db.prepare(
      'INSERT INTO domain_events (id, turn_id, seq, payload_json, enabled, source, created_at) VALUES (?, ?, ?, ?, 1, ?, ?)',
    );
    for (const ev of events) {
      seq += 1;
      const id = `ev_${crypto.randomBytes(5).toString('hex')}`;
      stmt.run(id, turnId, seq, JSON.stringify(ev.payload), ev.source, now);
      inserted.push({
        id,
        turnId,
        seq,
        payload: ev.payload,
        enabled: true,
        source: ev.source,
        createdAt: now,
      });
    }
    return inserted;
  }

  public replaceTurnAftermathEvents(
    turnId: string,
    events: Array<{ payload: DomainEventPayload; source: StoredDomainEvent['source'] }>,
  ): StoredDomainEvent[] {
    this.db.exec('BEGIN');
    try {
      const inserted = this.replaceTurnAftermathEventsNoTx(turnId, events);
      this.db.exec('COMMIT');
      return inserted;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  public projectStateAt(
    targetTurnId?: string,
    meta?: Pick<WorldPackMeta, 'phaseNames' | 'meters' | 'calendarConfig'>,
    canonicalizeName?: (name: string) => string,
  ): LiveWorldState {
    const initial = this.getInitialState();
    const lineage = this.getLineageTurnIds(targetTurnId);
    const eventsByTurn = this.getTurnEventsBatch(
      lineage.map((t) => t.id),
      { enabledOnly: true },
    );
    const events: StoredDomainEvent[] = [];
    for (const node of lineage) {
      const evs = eventsByTurn[node.id];
      if (evs && evs.length > 0) events.push(...evs);
    }
    return projectWorldState(initial, events, meta, canonicalizeName);
  }

  public updateTurnProse(
    turnId: string,
    proseText: string,
    options?: { clearGuardrailAlerts?: boolean },
  ): TurnRecord | null {
    const cur = this.getTurn(turnId);
    if (!cur) return null;
    this.db.exec('BEGIN');
    try {
      if (options?.clearGuardrailAlerts) {
        this.db
          .prepare(
            "UPDATE turns SET prose_text = ?, prose_version = prose_version + 1, guardrail_json = '[]' WHERE id = ?",
          )
          .run(proseText, turnId);
      } else {
        this.db
          .prepare('UPDATE turns SET prose_text = ?, prose_version = prose_version + 1 WHERE id = ?')
          .run(proseText, turnId);
      }
      this.syncTurnProseFts(turnId, cur.userInput, proseText);
      this.db.prepare('UPDATE save_meta SET updated_at = ?').run(Date.now());
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    return this.getTurn(turnId);
  }

  public getSiblingsMapBatch(parentIds: string[]): Record<string, string[]> {
    const out: Record<string, string[]> = {};
    const uniqueParents = Array.from(new Set(parentIds.filter(Boolean)));
    if (uniqueParents.length === 0) return out;
    const rows = this.queryInChunks(uniqueParents, (chunk, ph) =>
      this.db
        .prepare(
          `SELECT id, parent_id FROM turns WHERE parent_id IN (${ph}) ORDER BY created_at ASC, rowid ASC`,
        )
        .all(...chunk) as Array<{ id: string; parent_id: string }>,
    );
    for (const r of rows) {
      const pid = String(r.parent_id);
      if (!out[pid]) out[pid] = [];
      out[pid].push(String(r.id));
    }
    return out;
  }

  public getSiblingsMap(
    lineageTurns: Array<{ id: string; parentId: string | null }>,
  ): Record<string, string[]> {
    const parentIds = lineageTurns.map((t) => t.parentId).filter((pid): pid is string => Boolean(pid));
    const byParent = this.getSiblingsMapBatch(parentIds);
    const map: Record<string, string[]> = {};
    for (const t of lineageTurns) {
      map[t.id] = t.parentId ? byParent[t.parentId] || [t.id] : [t.id];
    }
    return map;
  }

  /**
   * Batch 6A：档内全文检索。
   * 单走 turns_prose_fts（bigram AND 粗筛 → 零命中回退 OR；单字查询回表 instr 兜底），
   * 命中后回表原文用 indexOf 计算高亮区间，绝不直接输出 FTS5 snippet()。
   */
  public searchProse(params: {
    q: string;
    scope: 'lineage' | 'all';
    limit: number;
    targetTurnId?: string;
  }): ProseSearchResult {
    const rawQuery = params.q.trim().slice(0, 120);
    const tokens = Array.from(
      new Set(rawQuery.split(/\s+/).map((t) => t.trim()).filter(Boolean)),
    ).slice(0, 6);
    const scope: ProseSearchResult['scope'] = params.scope === 'all' ? 'all' : 'lineage';
    const limit = Math.max(1, Math.min(100, Math.floor(params.limit || 30)));
    if (tokens.length === 0) {
      return { query: rawQuery, scope, total: 0, hasMore: false, hits: [] };
    }

    const meta = this.getMeta();
    const headId = params.targetTurnId || meta.headTurnId;
    const lineageNodes = this.getLineageTurnIds(headId);
    const lineageSet = new Set(lineageNodes.map((n) => n.id));

    let candidateIds: string[] = [];
    const hasMultiCharToken = tokens.some((t) => Array.from(t).length >= 2);
    if (!hasMultiCharToken) {
      const anchorToken = tokens[0];
      if (scope === 'lineage') {
        const rows = this.db
          .prepare(
            `WITH RECURSIVE lineage(id, parent_id) AS (
               SELECT id, parent_id FROM turns WHERE id = ?
               UNION ALL
               SELECT t.id, t.parent_id FROM turns t JOIN lineage l ON t.id = l.parent_id
             )
             SELECT turns.id
             FROM turns
             INNER JOIN lineage l ON l.id = turns.id
             WHERE instr(turns.user_input, ?) > 0 OR instr(turns.prose_text, ?) > 0`,
          )
          .all(headId, anchorToken, anchorToken) as Array<{ id: string }>;
        candidateIds = rows.map((r) => String(r.id));
      } else {
        const rows = this.db
          .prepare(
            `SELECT id FROM turns
             WHERE instr(user_input, ?) > 0 OR instr(prose_text, ?) > 0
             LIMIT 1200`,
          )
          .all(anchorToken, anchorToken) as Array<{ id: string }>;
        candidateIds = rows.map((r) => String(r.id));
      }
    } else {
      const bigrams = Array.from(
        new Set(tokens.flatMap((t) => toChineseBigrams(t).split(/\s+/).filter(Boolean))),
      ).slice(0, 64);
      if (bigrams.length > 0) {
        const candidateLimit = Math.min(600, Math.max(limit * 8, 80));
        const matchStmt =
          scope === 'lineage'
            ? this.db.prepare(
                `WITH RECURSIVE lineage(id, parent_id) AS (
                   SELECT id, parent_id FROM turns WHERE id = ?
                   UNION ALL
                   SELECT t.id, t.parent_id FROM turns t JOIN lineage l ON t.id = l.parent_id
                 )
                 SELECT turns_prose_fts.turn_id
                 FROM turns_prose_fts
                 INNER JOIN lineage l ON l.id = turns_prose_fts.turn_id
                 WHERE turns_prose_fts MATCH ?
                 ORDER BY bm25(turns_prose_fts)
                 LIMIT ?`,
              )
            : this.db.prepare(
                'SELECT turn_id FROM turns_prose_fts WHERE turns_prose_fts MATCH ? ORDER BY bm25(turns_prose_fts) LIMIT ?',
              );
        const runMatch = (op: 'AND' | 'OR'): Array<{ turn_id: string }> => {
          const query = bigrams.map((t) => `"${t.replace(/"/g, '')}"`).join(` ${op} `);
          try {
            return (
              scope === 'lineage'
                ? matchStmt.all(headId, query, candidateLimit)
                : matchStmt.all(query, candidateLimit)
            ) as Array<{ turn_id: string }>;
          } catch {
            return [];
          }
        };
        let rows = runMatch('AND');
        if (rows.length === 0) rows = runMatch('OR');
        candidateIds = rows.map((r) => String(r.turn_id));
      }
    }

    const branchNameById = new Map(this.listBranches().map((b) => [b.id, b.name]));
    const scored: Array<{ exact: number; hit: ProseSearchHit }> = [];
    for (const turn of this.getTurnsByIds(candidateIds)) {
      if (scope === 'lineage' && !lineageSet.has(turn.id)) continue;
      const userHay = turn.userInput || '';
      const proseHay = turn.proseText || '';
      const userAll = tokens.every((t) => this.indexOfForSearch(userHay, t) >= 0);
      const proseAll = tokens.every((t) => this.indexOfForSearch(proseHay, t) >= 0);
      const userAny = tokens.some((t) => this.indexOfForSearch(userHay, t) >= 0);
      const proseAny = tokens.some((t) => this.indexOfForSearch(proseHay, t) >= 0);
      if (!userAll && !proseAll && !userAny && !proseAny) continue;
      const useProse = proseAll || (!userAll && proseAny);
      const fieldText = useProse ? proseHay : userHay;
      const focusToken =
        tokens
          .filter((t) => this.indexOfForSearch(fieldText, t) >= 0)
          .sort((a, b) => b.length - a.length)[0] || '';
      if (!focusToken) continue;
      const { snippet, highlightRanges } = this.buildProseSearchSnippet(fieldText, tokens, focusToken);
      const matchSource: ProseSearchHit['matchSource'] =
        userAny && proseAny ? 'both' : useProse ? 'prose' : 'user';
      scored.push({
        exact: (useProse ? proseAll : userAll) ? 0 : 1,
        hit: {
          turnId: turn.id,
          turnIndex: turn.turnIndex,
          branchId: turn.branchId,
          branchName: branchNameById.get(turn.branchId) || turn.branchId,
          isCurrentLineage: lineageSet.has(turn.id),
          matchSource,
          snippet,
          highlightRanges,
          userInputPreview: (turn.userInput || '').replace(/\s+/g, ' ').slice(0, 80),
        },
      });
    }
    scored.sort(
      (a, b) =>
        a.exact - b.exact ||
        b.hit.turnIndex - a.hit.turnIndex ||
        a.hit.turnId.localeCompare(b.hit.turnId),
    );
    const total = scored.length;
    const hits = scored.slice(0, limit).map((s) => s.hit);
    return { query: rawQuery, scope, total, hasMore: total > hits.length, hits };
  }

  private indexOfForSearch(hay: string, needle: string): number {
    if (!needle) return -1;
    const direct = hay.indexOf(needle);
    if (direct >= 0) return direct;
    return hay.toLowerCase().indexOf(needle.toLowerCase());
  }

  private buildProseSearchSnippet(
    text: string,
    tokens: string[],
    focusToken: string,
  ): { snippet: string; highlightRanges: Array<{ start: number; end: number }> } {
    const hitIdx = this.indexOfForSearch(text, focusToken);
    const start = Math.max(0, hitIdx - 42);
    const end = Math.min(text.length, hitIdx + focusToken.length + 150);
    const prefix = start > 0 ? '…' : '';
    const suffix = end < text.length ? '…' : '';
    const snippet = (prefix + text.slice(start, end) + suffix).replace(/\s+/g, ' ').trim();
    const hay = snippet.toLowerCase();
    const ranges: Array<{ start: number; end: number }> = [];
    for (const token of tokens) {
      const needle = token.toLowerCase();
      if (!needle) continue;
      let from = 0;
      while (ranges.length < 40) {
        const idx = hay.indexOf(needle, from);
        if (idx < 0) break;
        ranges.push({ start: idx, end: idx + needle.length });
        from = idx + Math.max(1, needle.length);
      }
    }
    ranges.sort((a, b) => a.start - b.start);
    const merged: Array<{ start: number; end: number }> = [];
    for (const r of ranges) {
      const last = merged[merged.length - 1];
      if (last && r.start <= last.end) last.end = Math.max(last.end, r.end);
      else merged.push({ ...r });
    }
    return { snippet, highlightRanges: merged.slice(0, 40) };
  }

  // ==================== Batch 6B：档内收藏（Schema v3） ====================

  private mapBookmarkRow(r: Record<string, unknown>): BookmarkRecord {
    return {
      id: String(r.id),
      turnId: String(r.turn_id),
      ...(r.note ? { note: String(r.note) } : {}),
      tags: JSON.parse(String(r.tags_json || '[]')) as string[],
      createdAt: Number(r.created_at),
    };
  }

  private sanitizeBookmarkNote(raw: unknown): string | null {
    if (typeof raw !== 'string') return null;
    const clean = raw.trim().slice(0, 500);
    return clean || null;
  }

  private sanitizeBookmarkTags(raw: unknown): string[] {
    if (!Array.isArray(raw)) return [];
    const out: string[] = [];
    for (const value of raw) {
      if (typeof value !== 'string') continue;
      const tag = value.trim().replace(/\s+/g, ' ').slice(0, 24);
      if (!tag || out.includes(tag)) continue;
      out.push(tag);
      if (out.length >= 10) break;
    }
    return out;
  }

  public getBookmarkById(bookmarkId: string): BookmarkRecord | null {
    const r = this.db.prepare('SELECT * FROM bookmarks WHERE id = ?').get(bookmarkId) as
      | Record<string, unknown>
      | undefined;
    return r ? this.mapBookmarkRow(r) : null;
  }

  public getBookmarkByTurnId(turnId: string): BookmarkRecord | null {
    const r = this.db.prepare('SELECT * FROM bookmarks WHERE turn_id = ?').get(turnId) as
      | Record<string, unknown>
      | undefined;
    return r ? this.mapBookmarkRow(r) : null;
  }

  public listBookmarksWithTurn(targetTurnId?: string): BookmarkListEntry[] {
    const headId = targetTurnId || this.getMeta().headTurnId;
    const lineageSet = new Set(this.getLineageTurnIds(headId).map((n) => n.id));
    const branchNameById = new Map(this.listBranches().map((b) => [b.id, b.name]));
    const rows = this.db
      .prepare(
        `SELECT b.id, b.turn_id, b.note, b.tags_json, b.created_at,
                t.turn_index, t.branch_id,
                substr(t.user_input, 1, 80) AS user_input_preview,
                substr(t.prose_text, 1, 120) AS prose_preview
         FROM bookmarks b JOIN turns t ON t.id = b.turn_id
         ORDER BY b.created_at DESC`,
      )
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      ...this.mapBookmarkRow(r),
      turnIndex: Number(r.turn_index),
      branchId: String(r.branch_id),
      branchName: branchNameById.get(String(r.branch_id)) || String(r.branch_id),
      isCurrentLineage: lineageSet.has(String(r.turn_id)),
      userInputPreview: String(r.user_input_preview || ''),
      prosePreview: String(r.prose_preview || '').replace(/\s+/g, ' ').slice(0, 100),
    }));
  }

  public createBookmark(turnId: string, note?: unknown, tags?: unknown): BookmarkRecord {
    const turnRow = this.db.prepare('SELECT id FROM turns WHERE id = ?').get(turnId);
    if (!turnRow) throw new Error(`Turn not found: ${turnId}`);
    if (this.getBookmarkByTurnId(turnId)) throw new Error('该回已收藏');
    const id = `bm_${crypto.randomBytes(6).toString('hex')}`;
    const now = Date.now();
    const cleanNote = this.sanitizeBookmarkNote(note);
    const cleanTags = this.sanitizeBookmarkTags(tags);
    this.db
      .prepare('INSERT INTO bookmarks (id, turn_id, note, tags_json, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(id, turnId, cleanNote, JSON.stringify(cleanTags), now);
    return {
      id,
      turnId,
      ...(cleanNote ? { note: cleanNote } : {}),
      tags: cleanTags,
      createdAt: now,
    };
  }

  public updateBookmark(
    bookmarkId: string,
    patch: { note?: unknown; tags?: unknown },
  ): BookmarkRecord | null {
    const cur = this.getBookmarkById(bookmarkId);
    if (!cur) return null;
    const note = patch.note !== undefined ? this.sanitizeBookmarkNote(patch.note) : cur.note ?? null;
    const tags = patch.tags !== undefined ? this.sanitizeBookmarkTags(patch.tags) : cur.tags;
    this.db
      .prepare('UPDATE bookmarks SET note = ?, tags_json = ? WHERE id = ?')
      .run(note, JSON.stringify(tags), bookmarkId);
    return this.getBookmarkById(bookmarkId);
  }

  public deleteBookmark(bookmarkId: string): boolean {
    const res = this.db.prepare('DELETE FROM bookmarks WHERE id = ?').run(bookmarkId);
    return Number(res.changes || 0) > 0;
  }

  public deleteBookmarkByTurnId(turnId: string): boolean {
    const res = this.db.prepare('DELETE FROM bookmarks WHERE turn_id = ?').run(turnId);
    return Number(res.changes || 0) > 0;
  }

  public exportBookmarksMarkdown(
    bookTitle: string,
    targetTurnId?: string,
    meta?: Pick<WorldPackMeta, 'uiExtensions'>,
    textRules: TextTransformRule[] = DEFAULT_GLOBAL_TEXT_RULES,
  ): string {
    const saveMeta = this.getMeta();
    const entries = this.listBookmarksWithTurn(targetTurnId);
    const turns = this.getTurnsByIds(entries.map((e) => e.turnId));
    const byId = new Map(turns.map((t) => [t.id, t]));
    const lines: string[] = [
      `# ${bookTitle} · 收藏摘录`,
      '',
      `> 书卷：${saveMeta.title} ｜ 共 ${entries.length} 条收藏`,
      '',
      '---',
      '',
    ];
    for (const entry of entries) {
      const turn = byId.get(entry.turnId);
      if (!turn) continue;
      const branchNote = entry.isCurrentLineage ? '' : `（非当前时间线 · ${entry.branchName}）`;
      lines.push(
        turn.turnIndex === 0 ? `## 序幕${branchNote}` : `## 第 ${turn.turnIndex} 回${branchNote}`,
      );
      lines.push('');
      if (turn.userInput.trim()) {
        lines.push(`> ${turn.userInput.replace(/\s+/g, ' ').trim()}`, '');
      }
      lines.push(degradeProseToMarkdown(turn.proseText, textRules, meta?.uiExtensions));
      if (entry.note) {
        lines.push('', `**备注**：${entry.note}`);
      }
      if (entry.tags.length > 0) {
        lines.push(`**标签**：${entry.tags.map((t) => `#${t}`).join(' ')}`);
      }
      lines.push('', '---', '');
    }
    if (entries.length === 0) lines.push('（暂无收藏）', '');
    return lines.join('\n');
  }

  public exportLineageMarkdown(
    bookTitle: string,
    targetTurnId?: string,
    meta?: Pick<WorldPackMeta, 'phaseNames' | 'meters' | 'calendarConfig' | 'uiExtensions'>,
    textRules: TextTransformRule[] = DEFAULT_GLOBAL_TEXT_RULES,
  ): string {
    const lineage = this.getLineageTurns(targetTurnId);
    const saveMeta = this.getMeta();
    const state = this.projectStateAt(targetTurnId, meta);
    const lines: string[] = [
      `# ${bookTitle}`,
      '',
      `> 书卷：${saveMeta.title} ｜ 当前进度：${state.world.phaseName} · ${state.world.eraDate} ｜ 共 ${Math.max(0, lineage.length - 1)} 回`,
      '',
      '---',
      '',
    ];
    for (const t of lineage) {
      lines.push(t.turnIndex === 0 ? '## 序幕' : `## 第 ${t.turnIndex} 回`);
      lines.push('');
      lines.push(degradeProseToMarkdown(t.proseText, textRules, meta?.uiExtensions));
      lines.push('');
      lines.push('---');
      lines.push('');
    }
    return lines.join('\n');
  }

  // ==================== Batch 6C：外置大脑（Schema v4） ====================

  private mapCopilotTopicRow(r: Record<string, unknown>): CopilotTopicRecord {
    return {
      id: String(r.id),
      title: String(r.title),
      anchorTurnId: r.anchor_turn_id ? String(r.anchor_turn_id) : null,
      anchorTurnIndex:
        r.anchor_turn_index !== null && r.anchor_turn_index !== undefined
          ? Number(r.anchor_turn_index)
          : null,
      branchId: r.branch_id ? String(r.branch_id) : null,
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at),
    };
  }

  private mapCopilotMessageRow(r: Record<string, unknown>): CopilotMessageRecord {
    let meta: CopilotMessageMeta | undefined;
    if (r.meta_json) {
      try {
        meta = JSON.parse(String(r.meta_json)) as CopilotMessageMeta;
      } catch {
        meta = undefined;
      }
    }
    return {
      id: String(r.id),
      topicId: String(r.topic_id),
      anchorTurnId: r.anchor_turn_id ? String(r.anchor_turn_id) : null,
      role: String(r.role) as CopilotMessageRole,
      content: String(r.content || ''),
      ...(r.thinking_text ? { thinkingText: String(r.thinking_text) } : {}),
      ...(r.thinking_ms !== null && r.thinking_ms !== undefined
        ? { thinkingMs: Number(r.thinking_ms) }
        : {}),
      ...(meta ? { meta } : {}),
      createdAt: Number(r.created_at),
    };
  }

  private sanitizeCopilotTitle(raw: unknown): string {
    const clean =
      typeof raw === 'string' ? raw.trim().replace(/\s+/g, ' ').slice(0, 60) : '';
    return clean || '新话题';
  }

  public listCopilotTopics(): CopilotTopicRecord[] {
    const rows = this.db
      .prepare(
        `SELECT cp.id, cp.title, cp.anchor_turn_id, cp.branch_id, cp.created_at, cp.updated_at,
                t.turn_index AS anchor_turn_index
         FROM copilot_topics cp
         LEFT JOIN turns t ON t.id = cp.anchor_turn_id
         ORDER BY cp.updated_at DESC, cp.rowid DESC`,
      )
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapCopilotTopicRow(r));
  }

  public getCopilotTopic(topicId: string): CopilotTopicRecord | null {
    const r = this.db
      .prepare(
        `SELECT cp.id, cp.title, cp.anchor_turn_id, cp.branch_id, cp.created_at, cp.updated_at,
                t.turn_index AS anchor_turn_index
         FROM copilot_topics cp
         LEFT JOIN turns t ON t.id = cp.anchor_turn_id
         WHERE cp.id = ?`,
      )
      .get(topicId) as Record<string, unknown> | undefined;
    return r ? this.mapCopilotTopicRow(r) : null;
  }

  public createCopilotTopic(params?: {
    title?: unknown;
    anchorTurnId?: string | null;
    branchId?: string | null;
  }): CopilotTopicRecord {
    const id = `cp_${crypto.randomBytes(6).toString('hex')}`;
    const now = Date.now();
    const title = this.sanitizeCopilotTitle(params?.title);
    const anchorTurnId = params?.anchorTurnId?.trim() || null;
    const branchId = params?.branchId?.trim() || null;
    this.db
      .prepare(
        'INSERT INTO copilot_topics (id, title, anchor_turn_id, branch_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(id, title, anchorTurnId, branchId, now, now);
    return this.getCopilotTopic(id)!;
  }

  public renameCopilotTopic(topicId: string, title: unknown): CopilotTopicRecord | null {
    const cur = this.getCopilotTopic(topicId);
    if (!cur) return null;
    this.db
      .prepare('UPDATE copilot_topics SET title = ?, updated_at = ? WHERE id = ?')
      .run(this.sanitizeCopilotTitle(title), Date.now(), topicId);
    return this.getCopilotTopic(topicId);
  }

  public deleteCopilotTopic(topicId: string): boolean {
    this.db.exec('BEGIN');
    try {
      this.db.prepare('DELETE FROM copilot_messages WHERE topic_id = ?').run(topicId);
      const res = this.db.prepare('DELETE FROM copilot_topics WHERE id = ?').run(topicId);
      this.db.exec('COMMIT');
      return Number(res.changes || 0) > 0;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  public clearCopilotMessages(topicId: string): number {
    const res = this.db.prepare('DELETE FROM copilot_messages WHERE topic_id = ?').run(topicId);
    const deleted = Number(res.changes || 0);
    if (deleted > 0) this.touchCopilotTopic(topicId);
    return deleted;
  }

  private touchCopilotTopic(topicId: string): void {
    this.db
      .prepare('UPDATE copilot_topics SET updated_at = ? WHERE id = ?')
      .run(Date.now(), topicId);
  }

  public listCopilotMessages(topicId: string): CopilotMessageRecord[] {
    const rows = this.db
      .prepare(
        'SELECT * FROM copilot_messages WHERE topic_id = ? ORDER BY created_at ASC, rowid ASC',
      )
      .all(topicId) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapCopilotMessageRow(r));
  }

  public getCopilotMessage(messageId: string): CopilotMessageRecord | null {
    const r = this.db.prepare('SELECT * FROM copilot_messages WHERE id = ?').get(messageId) as
      | Record<string, unknown>
      | undefined;
    return r ? this.mapCopilotMessageRow(r) : null;
  }

  public appendCopilotMessage(params: {
    topicId: string;
    anchorTurnId?: string | null;
    role: CopilotMessageRole;
    content: string;
    thinkingText?: string;
    thinkingMs?: number;
    meta?: CopilotMessageMeta;
  }): CopilotMessageRecord {
    if (!this.getCopilotTopic(params.topicId)) throw new Error(`Copilot topic not found: ${params.topicId}`);
    const id = `cm_${crypto.randomBytes(6).toString('hex')}`;
    const now = Date.now();
    const content = String(params.content || '').slice(0, 200_000);
    const thinkingText = params.thinkingText?.trim()
      ? params.thinkingText.slice(0, 200_000)
      : null;
    const thinkingMs =
      thinkingText && typeof params.thinkingMs === 'number' && Number.isFinite(params.thinkingMs)
        ? Math.max(0, Math.round(params.thinkingMs))
        : null;
    const metaJson = params.meta ? JSON.stringify(params.meta).slice(0, 200_000) : null;
    this.db
      .prepare(
        'INSERT INTO copilot_messages (id, topic_id, anchor_turn_id, role, content, thinking_text, thinking_ms, meta_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        id,
        params.topicId,
        params.anchorTurnId?.trim() || null,
        params.role,
        content,
        thinkingText,
        thinkingMs,
        metaJson,
        now,
      );
    this.touchCopilotTopic(params.topicId);
    return this.getCopilotMessage(id)!;
  }

  public updateCopilotMessage(
    messageId: string,
    patch: { content?: string; meta?: CopilotMessageMeta | null },
  ): CopilotMessageRecord | null {
    const cur = this.getCopilotMessage(messageId);
    if (!cur) return null;
    const content =
      patch.content !== undefined ? String(patch.content).slice(0, 200_000) : cur.content;
    const metaJson =
      patch.meta === undefined
        ? cur.meta
          ? JSON.stringify(cur.meta)
          : null
        : patch.meta === null
          ? null
          : JSON.stringify(patch.meta).slice(0, 200_000);
    this.db
      .prepare('UPDATE copilot_messages SET content = ?, thinking_text = NULL, thinking_ms = NULL, meta_json = ? WHERE id = ?')
      .run(content, metaJson, messageId);
    this.touchCopilotTopic(cur.topicId);
    return this.getCopilotMessage(messageId);
  }

  public deleteCopilotMessage(messageId: string): CopilotMessageRecord | null {
    const cur = this.getCopilotMessage(messageId);
    if (!cur) return null;
    this.db.prepare('DELETE FROM copilot_messages WHERE id = ?').run(messageId);
    this.touchCopilotTopic(cur.topicId);
    return cur;
  }

  /** 编辑重发：截断该条用户消息之后的全部问答（含错误记录） */
  public truncateCopilotMessagesAfter(topicId: string, messageId: string): number {
    const anchor = this.db
      .prepare('SELECT rowid AS rid FROM copilot_messages WHERE id = ? AND topic_id = ?')
      .get(messageId, topicId) as { rid: number } | undefined;
    if (!anchor) return 0;
    const res = this.db
      .prepare('DELETE FROM copilot_messages WHERE topic_id = ? AND rowid > ?')
      .run(topicId, anchor.rid);
    return Number(res.changes || 0);
  }

  // ==================== FloorMemory (L1 Evidence Cards) & L2 Volumes ====================

  private upsertFloorMemoryNoTx(
    rec: Omit<FloorMemoryRecord, 'id' | 'createdAt' | 'elapsedDays' | 'source'> & {
      elapsedDays?: number;
      source?: FloorMemorySource;
      embedding?: Float32Array | null;
    },
  ): FloorMemoryRecord {
    const id = `fm_${crypto.randomBytes(5).toString('hex')}`;
    const now = Date.now();
    const elapsedDays = Number(rec.elapsedDays ?? 0);
    const source: FloorMemorySource = rec.source ?? 'ai';
    const embBuf = rec.embedding ? float32ToBuffer(rec.embedding) : null;

    this.db.prepare('DELETE FROM memory_l1 WHERE turn_id = ?').run(rec.turnId);
    this.db.prepare('DELETE FROM memory_l1_fts WHERE turn_id = ?').run(rec.turnId);
    this.db
      .prepare(
        `INSERT INTO memory_l1 (
          id, turn_id, turn_index, era_date, elapsed_days, location, summary, arc_tag, source,
          entities_json, mentioned_entities_json, locations_json,
          key_actions_json, exact_quotes_json, commitments_json,
          info_transfers_json, notable_details_json, private_notes, embedding, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        rec.turnId,
        rec.turnIndex,
        rec.eraDate,
        elapsedDays,
        rec.location,
        rec.summary,
        rec.arcTag?.trim() || null,
        source,
        JSON.stringify(rec.presentEntities),
        JSON.stringify(rec.mentionedEntities),
        JSON.stringify(rec.locations),
        JSON.stringify(rec.keyActions),
        JSON.stringify(rec.exactQuotes),
        JSON.stringify(rec.commitments),
        JSON.stringify(rec.infoTransfers),
        JSON.stringify(rec.notableDetails || []),
        rec.privateNotes ?? null,
        embBuf,
        now,
      );

    const searchText = [
      rec.eraDate,
      rec.location,
      rec.arcTag || '',
      rec.summary,
      ...rec.presentEntities,
      ...rec.mentionedEntities,
      ...rec.locations,
      ...rec.keyActions.map((a) => `${a.actor} ${a.target || ''} ${a.action} ${a.outcome}`),
      ...rec.exactQuotes.map((q) => `${q.speaker} ${q.quote} ${q.context}`),
      ...rec.commitments,
      ...rec.infoTransfers.map((t) => `${t.from} ${t.to} ${t.content}`),
      ...(rec.notableDetails || []),
      rec.privateNotes || '',
    ].join(' ');

    this.db
      .prepare('INSERT INTO memory_l1_fts (memory_id, turn_id, bigrams) VALUES (?, ?, ?)')
      .run(id, rec.turnId, toChineseBigrams(searchText));

    return {
      id,
      turnId: rec.turnId,
      turnIndex: rec.turnIndex,
      eraDate: rec.eraDate,
      elapsedDays,
      location: rec.location,
      summary: rec.summary,
      arcTag: rec.arcTag?.trim() || undefined,
      source,
      presentEntities: rec.presentEntities,
      mentionedEntities: rec.mentionedEntities,
      locations: rec.locations,
      keyActions: rec.keyActions,
      exactQuotes: rec.exactQuotes,
      commitments: rec.commitments,
      infoTransfers: rec.infoTransfers,
      notableDetails: rec.notableDetails || [],
      privateNotes: rec.privateNotes,
      createdAt: now,
    };
  }

  public upsertFloorMemory(
    rec: Omit<FloorMemoryRecord, 'id' | 'createdAt' | 'elapsedDays' | 'source'> & {
      elapsedDays?: number;
      source?: FloorMemorySource;
      embedding?: Float32Array | null;
    },
  ): FloorMemoryRecord {
    this.db.exec('BEGIN');
    try {
      const out = this.upsertFloorMemoryNoTx(rec);
      this.db.exec('COMMIT');
      return out;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  /**
   * Pass 3 原子落盘：在单一事务内复查 turns.prose_version 乐观锁并一次性写入
   * domain_events + options/guardrailAlerts + FloorMemory，杜绝窗口期润色导致旧事件残留。
   */
  public commitTurnAftermathAtomic(params: {
    turnId: string;
    expectedProseVersion: number;
    replaceExisting: boolean;
    events: Array<{ payload: DomainEventPayload; source: StoredDomainEvent['source'] }>;
    options: TurnOptionsItem[];
    guardrailAlerts: GuardrailAlert[];
    floorMemory?: Omit<FloorMemoryRecord, 'id' | 'createdAt' | 'elapsedDays' | 'source'> & {
      elapsedDays?: number;
      source?: FloorMemorySource;
      embedding?: Float32Array | null;
    };
  }): { committed: boolean; events: StoredDomainEvent[] } {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const row = this.db
        .prepare('SELECT prose_version FROM turns WHERE id = ?')
        .get(params.turnId) as { prose_version: number } | undefined;
      if (!row || Number(row.prose_version || 1) !== params.expectedProseVersion) {
        this.db.exec('ROLLBACK');
        return { committed: false, events: [] };
      }

      const storedEvents = params.replaceExisting
        ? this.replaceTurnAftermathEventsNoTx(params.turnId, params.events)
        : this.appendDomainEventsNoTx(params.turnId, params.events);
      this.updateTurnAftermathNoTx(params.turnId, {
        options: params.options,
        guardrailAlerts: params.guardrailAlerts,
      });
      if (params.floorMemory) {
        this.upsertFloorMemoryNoTx(params.floorMemory);
      }
      this.db.exec('COMMIT');
      return { committed: true, events: storedEvents };
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // ignore
      }
      throw err;
    }
  }

  private static readonly MEMORY_L1_METADATA_COLS =
    'id, turn_id, turn_index, era_date, elapsed_days, location, summary, arc_tag, source, ' +
    'entities_json, mentioned_entities_json, locations_json, key_actions_json, exact_quotes_json, ' +
    'commitments_json, info_transfers_json, notable_details_json, private_notes, created_at';

  public getFloorMemoryByTurnId(
    turnId: string,
    options?: { includeDeleted?: boolean },
  ): FloorMemoryRecord | null {
    const r = this.db
      .prepare(`SELECT ${SaveStore.MEMORY_L1_METADATA_COLS} FROM memory_l1 WHERE turn_id = ?`)
      .get(turnId) as Record<string, unknown> | undefined;
    if (!r) return null;
    const mapped = this.mapFloorMemoryRow(r);
    if (!options?.includeDeleted && mapped.source === 'user_deleted') return null;
    return mapped;
  }

  public getDegradedOrMissingMemoryTurnIds(
    targetTurnId?: string,
    excludePendingTurnIds: Set<string> = new Set(),
  ): string[] {
    const lineage = this.getLineageTurnIds(targetTurnId).filter((t) => t.turnIndex > 0);
    if (lineage.length === 0) return [];
    const rows = this.db.prepare('SELECT turn_id, source FROM memory_l1').all() as Array<{
      turn_id: string;
      source: string;
    }>;
    const sourceByTurn = new Map<string, string>(rows.map((r) => [String(r.turn_id), String(r.source || 'ai')]));
    const out: string[] = [];
    for (const t of lineage) {
      if (excludePendingTurnIds.has(t.id)) continue;
      const src = sourceByTurn.get(t.id);
      if (src === 'user_deleted') continue;
      if (!src || src === 'fallback_degraded') {
        out.push(t.id);
      }
    }
    return out;
  }

  public getFloorMemoriesByArcTags(
    targetTurnId: string,
    arcTags: string[],
    excludeTurnIds: Set<string>,
  ): FloorMemoryRecord[] {
    const cleanTags = Array.from(new Set(arcTags.map((t) => t.trim()).filter(Boolean)));
    if (cleanTags.length === 0) return [];
    const lineage = this.getLineageTurnIds(targetTurnId);
    const allowedTurnIds = new Set(
      lineage.filter((t) => t.turnIndex > 0 && !excludeTurnIds.has(t.id)).map((t) => t.id),
    );
    if (allowedTurnIds.size === 0) return [];
    const placeholders = cleanTags.map(() => '?').join(', ');
    const rows = this.db
      .prepare(
        `SELECT ${SaveStore.MEMORY_L1_METADATA_COLS} FROM memory_l1
         WHERE arc_tag IN (${placeholders}) AND source != 'user_deleted'
         ORDER BY turn_index ASC`,
      )
      .all(...cleanTags) as Array<Record<string, unknown>>;
    return rows
      .filter((r) => allowedTurnIds.has(String(r.turn_id)))
      .map((r) => this.mapFloorMemoryRow(r));
  }

  public getRecentArcTags(targetTurnId: string, limit = 12): string[] {
    const recent = this.getLineageFloorMemories(targetTurnId, 40);
    const seen = new Set<string>();
    const out: string[] = [];
    for (let i = recent.length - 1; i >= 0; i -= 1) {
      const tag = recent[i].arcTag?.trim();
      if (tag && !seen.has(tag)) {
        seen.add(tag);
        out.push(tag);
        if (out.length >= limit) break;
      }
    }
    return out;
  }

  public getFloorMemoriesByTurnIds(
    turnIds: string[],
    options?: { includeDeleted?: boolean },
  ): FloorMemoryRecord[] {
    if (turnIds.length === 0) return [];
    const uniqueIds = Array.from(new Set(turnIds));
    const whereExtra = options?.includeDeleted ? '' : " AND source != 'user_deleted'";
    const rows = this.queryInChunks(uniqueIds, (chunk, ph) =>
      this.db
        .prepare(
          `SELECT ${SaveStore.MEMORY_L1_METADATA_COLS} FROM memory_l1 WHERE turn_id IN (${ph})${whereExtra}`,
        )
        .all(...chunk) as Array<Record<string, unknown>>,
    );
    return rows.map((r) => this.mapFloorMemoryRow(r)).sort((a, b) => a.turnIndex - b.turnIndex);
  }

  public getLineageFloorMemories(targetTurnId?: string, limit = 50): FloorMemoryRecord[] {
    const safeLimit = Math.max(1, Math.floor(limit));
    const recentNodes = this.getLineageTurnIds(targetTurnId, safeLimit + 10);
    const ids = recentNodes.filter((t) => t.turnIndex > 0).map((t) => t.id);
    let found = this.getFloorMemoriesByTurnIds(ids);
    if (found.length < safeLimit && recentNodes.length >= safeLimit + 10) {
      const fullNodes = this.getLineageTurnIds(targetTurnId);
      found = this.getFloorMemoriesByTurnIds(
        fullNodes.filter((t) => t.turnIndex > 0).map((t) => t.id),
      );
    }
    return found.slice(-safeLimit);
  }

  public listAllLineageFloorMemories(
    targetTurnId?: string,
    filter?: { q?: string; arcTag?: string; entity?: string },
  ): { memories: FloorMemoryRecord[]; arcTags: string[]; totalInLineage: number } {
    const lineage = this.getLineageTurnIds(targetTurnId);
    const ids = lineage.filter((t) => t.turnIndex > 0).map((t) => t.id);
    const all = this.getFloorMemoriesByTurnIds(ids);
    const arcTagSet = new Set<string>();
    for (const m of all) {
      if (m.arcTag?.trim()) arcTagSet.add(m.arcTag.trim());
    }
    const q = filter?.q?.trim().toLowerCase() || '';
    const arcTag = filter?.arcTag?.trim() || '';
    const entity = filter?.entity?.trim().toLowerCase() || '';

    const filtered = all.filter((m) => {
      if (arcTag && (m.arcTag || '').trim() !== arcTag) return false;
      if (entity) {
        const hasEnt =
          m.presentEntities.some((e) => e.toLowerCase().includes(entity)) ||
          m.mentionedEntities.some((e) => e.toLowerCase().includes(entity));
        if (!hasEnt) return false;
      }
      if (q) {
        const hay = [
          m.eraDate,
          m.location,
          m.arcTag || '',
          m.summary,
          m.privateNotes || '',
          ...m.presentEntities,
          ...m.mentionedEntities,
          ...m.locations,
          ...m.commitments,
          ...(m.notableDetails || []),
          ...m.exactQuotes.map((x) => `${x.speaker} ${x.quote} ${x.context}`),
          ...m.keyActions.map((x) => `${x.actor} ${x.target || ''} ${x.action} ${x.outcome}`),
          ...m.infoTransfers.map((x) => `${x.from} ${x.to} ${x.content}`),
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    return {
      memories: filtered,
      arcTags: [...arcTagSet],
      totalInLineage: all.length,
    };
  }

  public getFloorMemoryById(memoryId: string): FloorMemoryRecord | null {
    const r = this.db
      .prepare(`SELECT ${SaveStore.MEMORY_L1_METADATA_COLS} FROM memory_l1 WHERE id = ?`)
      .get(memoryId) as Record<string, unknown> | undefined;
    return r ? this.mapFloorMemoryRow(r) : null;
  }

  public patchFloorMemory(
    memoryId: string,
    patch: Partial<
      Pick<
        FloorMemoryRecord,
        | 'eraDate'
        | 'location'
        | 'summary'
        | 'arcTag'
        | 'presentEntities'
        | 'mentionedEntities'
        | 'locations'
        | 'keyActions'
        | 'exactQuotes'
        | 'commitments'
        | 'infoTransfers'
        | 'notableDetails'
        | 'privateNotes'
      >
    >,
    options?: { embedding?: Float32Array | null; markAsUser?: boolean },
  ): FloorMemoryRecord | null {
    const cur = this.getFloorMemoryById(memoryId);
    if (!cur) return null;

    const nextSource: FloorMemorySource = options?.markAsUser === false ? cur.source : 'user';
    const next: FloorMemoryRecord = {
      ...cur,
      eraDate: patch.eraDate !== undefined ? patch.eraDate : cur.eraDate,
      location: patch.location !== undefined ? patch.location : cur.location,
      summary: patch.summary !== undefined ? patch.summary : cur.summary,
      arcTag: patch.arcTag !== undefined ? patch.arcTag?.trim() || undefined : cur.arcTag,
      source: nextSource,
      presentEntities: patch.presentEntities !== undefined ? patch.presentEntities : cur.presentEntities,
      mentionedEntities: patch.mentionedEntities !== undefined ? patch.mentionedEntities : cur.mentionedEntities,
      locations: patch.locations !== undefined ? patch.locations : cur.locations,
      keyActions: patch.keyActions !== undefined ? patch.keyActions : cur.keyActions,
      exactQuotes: patch.exactQuotes !== undefined ? patch.exactQuotes : cur.exactQuotes,
      commitments: patch.commitments !== undefined ? patch.commitments : cur.commitments,
      infoTransfers: patch.infoTransfers !== undefined ? patch.infoTransfers : cur.infoTransfers,
      notableDetails: patch.notableDetails !== undefined ? patch.notableDetails : cur.notableDetails || [],
      privateNotes: patch.privateNotes !== undefined ? patch.privateNotes?.trim() || undefined : cur.privateNotes,
    };

    const hasNewEmbedding = options?.embedding !== undefined && options.embedding !== null;
    const embBuf = hasNewEmbedding ? float32ToBuffer(options!.embedding!) : null;

    this.db.exec('BEGIN');
    try {
      if (hasNewEmbedding) {
        this.db
          .prepare(
            `UPDATE memory_l1 SET
              era_date = ?,
              location = ?,
              summary = ?,
              arc_tag = ?,
              source = ?,
              entities_json = ?,
              mentioned_entities_json = ?,
              locations_json = ?,
              key_actions_json = ?,
              exact_quotes_json = ?,
              commitments_json = ?,
              info_transfers_json = ?,
              notable_details_json = ?,
              private_notes = ?,
              embedding = ?
            WHERE id = ?`,
          )
          .run(
            next.eraDate,
            next.location,
            next.summary,
            next.arcTag || null,
            next.source,
            JSON.stringify(next.presentEntities),
            JSON.stringify(next.mentionedEntities),
            JSON.stringify(next.locations),
            JSON.stringify(next.keyActions),
            JSON.stringify(next.exactQuotes),
            JSON.stringify(next.commitments),
            JSON.stringify(next.infoTransfers),
            JSON.stringify(next.notableDetails || []),
            next.privateNotes ?? null,
            embBuf,
            memoryId,
          );
      } else {
        this.db
          .prepare(
            `UPDATE memory_l1 SET
              era_date = ?,
              location = ?,
              summary = ?,
              arc_tag = ?,
              source = ?,
              entities_json = ?,
              mentioned_entities_json = ?,
              locations_json = ?,
              key_actions_json = ?,
              exact_quotes_json = ?,
              commitments_json = ?,
              info_transfers_json = ?,
              notable_details_json = ?,
              private_notes = ?
            WHERE id = ?`,
          )
          .run(
            next.eraDate,
            next.location,
            next.summary,
            next.arcTag || null,
            next.source,
            JSON.stringify(next.presentEntities),
            JSON.stringify(next.mentionedEntities),
            JSON.stringify(next.locations),
            JSON.stringify(next.keyActions),
            JSON.stringify(next.exactQuotes),
            JSON.stringify(next.commitments),
            JSON.stringify(next.infoTransfers),
            JSON.stringify(next.notableDetails || []),
            next.privateNotes ?? null,
            memoryId,
          );
      }

      const searchText = [
        next.eraDate,
        next.location,
        next.arcTag || '',
        next.summary,
        ...next.presentEntities,
        ...next.mentionedEntities,
        ...next.locations,
        ...next.keyActions.map((a) => `${a.actor} ${a.target || ''} ${a.action} ${a.outcome}`),
        ...next.exactQuotes.map((q) => `${q.speaker} ${q.quote} ${q.context}`),
        ...next.commitments,
        ...next.infoTransfers.map((t) => `${t.from} ${t.to} ${t.content}`),
        ...(next.notableDetails || []),
        next.privateNotes || '',
      ].join(' ');

      this.db.prepare('DELETE FROM memory_l1_fts WHERE memory_id = ?').run(memoryId);
      this.db
        .prepare('INSERT INTO memory_l1_fts (memory_id, turn_id, bigrams) VALUES (?, ?, ?)')
        .run(memoryId, next.turnId, toChineseBigrams(searchText));
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    return this.getFloorMemoryById(memoryId);
  }

  public deleteFloorMemory(memoryId: string, mode: 'suppress' | 'purge' = 'suppress'): boolean {
    this.db.exec('BEGIN');
    try {
      this.db.prepare('DELETE FROM memory_l1_fts WHERE memory_id = ?').run(memoryId);
      if (mode === 'purge') {
        const res = this.db.prepare('DELETE FROM memory_l1 WHERE id = ?').run(memoryId);
        this.db.exec('COMMIT');
        return Number(res.changes || 0) > 0;
      }
      // 默认 suppress 语义：写入轻墓碑（source='user_deleted'），检索不可见且手动重建 L2 时绝不从 proseText 复活旧剧情
      const res = this.db
        .prepare(
          `UPDATE memory_l1 SET
            source = 'user_deleted',
            summary = '',
            arc_tag = NULL,
            entities_json = '[]',
            mentioned_entities_json = '[]',
            locations_json = '[]',
            key_actions_json = '[]',
            exact_quotes_json = '[]',
            commitments_json = '[]',
            info_transfers_json = '[]',
            notable_details_json = '[]',
            private_notes = NULL,
            embedding = NULL
          WHERE id = ?`,
        )
        .run(memoryId);
      this.db.exec('COMMIT');
      return Number(res.changes || 0) > 0;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  public listInspectableTurns(targetTurnId?: string): Array<{
    turnId: string;
    turnIndex: number;
    userInputPreview: string;
    createdAt: number;
    hasFullSnapshot: boolean;
    directorMode: string;
    proseChars: number;
    activatedLoreCount: number;
    recalledMemoryCount: number;
  }> {
    const lineageIds = this.getLineageTurnIds(targetTurnId)
      .filter((t) => t.turnIndex > 0)
      .map((t) => t.id);
    if (lineageIds.length === 0) return [];

    const rows = this.queryInChunks(lineageIds, (chunk, ph) =>
      this.db
        .prepare(
          `SELECT id, turn_index, substr(user_input, 1, 60) AS user_input_preview, created_at,
                  length(prose_text) AS prose_len, activated_lore_json, metrics_json
           FROM turns WHERE id IN (${ph})`,
        )
        .all(...chunk) as Array<Record<string, unknown>>,
    );
    const rowById = new Map(rows.map((r) => [String(r.id), r]));
    const snapRows = this.db
      .prepare('SELECT turn_id FROM turn_inspect_snapshots')
      .all() as Array<{ turn_id: string }>;
    const snapSet = new Set(snapRows.map((r) => String(r.turn_id)));

    const out: Array<{
      turnId: string;
      turnIndex: number;
      userInputPreview: string;
      createdAt: number;
      hasFullSnapshot: boolean;
      directorMode: string;
      proseChars: number;
      activatedLoreCount: number;
      recalledMemoryCount: number;
    }> = [];
    for (const tid of lineageIds) {
      const r = rowById.get(tid);
      if (!r) continue;
      const metrics = JSON.parse(String(r.metrics_json || '{}')) as TokenUsageSummary;
      const activatedLore = JSON.parse(String(r.activated_lore_json || '[]')) as string[];
      out.push({
        turnId: tid,
        turnIndex: Number(r.turn_index),
        userInputPreview: String(r.user_input_preview || ''),
        createdAt: Number(r.created_at),
        hasFullSnapshot: snapSet.has(tid),
        directorMode: metrics.directorMode || 'turbo',
        proseChars: metrics.proseChars || Number(r.prose_len || 0),
        activatedLoreCount: metrics.activatedLoreCount ?? activatedLore.length,
        recalledMemoryCount: metrics.recalledMemoryCount ?? 0,
      });
    }
    return out;
  }

  public countEligibleLineageFloorMemories(
    targetTurnId: string,
    excludeRecentTurnIds: Set<string>,
  ): number {
    const lineage = this.getLineageTurnIds(targetTurnId);
    const ids = lineage
      .filter((t) => t.turnIndex > 0 && !excludeRecentTurnIds.has(t.id))
      .map((t) => t.id);
    if (ids.length === 0) return 0;
    const rows = this.queryInChunks(ids, (chunk, ph) =>
      this.db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM memory_l1 WHERE turn_id IN (${ph}) AND source != 'user_deleted'`,
        )
        .all(...chunk) as Array<{ cnt: number }>,
    );
    return rows.reduce((sum, r) => sum + Number(r.cnt || 0), 0);
  }

  public getEligibleLineageFloorMemories(
    targetTurnId: string,
    excludeRecentTurnIds: Set<string>,
  ): FloorMemoryRecord[] {
    const lineage = this.getLineageTurnIds(targetTurnId);
    const ids = lineage
      .filter((t) => t.turnIndex > 0 && !excludeRecentTurnIds.has(t.id))
      .map((t) => t.id);
    return this.getFloorMemoriesByTurnIds(ids);
  }

  /**
   * #7 无状态单回合多子查询批量检索：
   * 单回合内只读取一次血统节点 ID、4096 维向量 BLOB 与精简实体行，循环完成所有子查询 4 路 RRF 融合后即刻释放，
   * 杜绝跨请求脏缓存同时彻底消除单回合 5–6 次重复全表扫库与 JSON 反序列化。
   */
  public searchLineageMemoriesBatch(params: {
    targetTurnId: string;
    excludeRecentTurnIds: Set<string>;
    queries: Array<{
      queryText: string;
      ftsPriorityText?: string;
      queryEmbedding?: Float32Array | null;
      limit: number;
      rankOffset?: number;
      weightScale?: number;
    }>;
    focusEntities?: string[];
    finalLimit: number;
    options?: {
      disableProseFts?: boolean;
      maxFtsBigrams?: number;
    };
  }): Array<{ record: FloorMemoryRecord; rrfScore: number; rrfRank: number; proseFtsRank?: number }> {
    const {
      targetTurnId,
      excludeRecentTurnIds,
      queries,
      focusEntities = [],
      finalLimit,
      options,
    } = params;
    if (queries.length === 0) return [];

    const lineage = this.getLineageTurnIds(targetTurnId);
    const allowedTurnIds = new Set(
      lineage.filter((t) => t.turnIndex > 0 && !excludeRecentTurnIds.has(t.id)).map((t) => t.id),
    );
    if (allowedTurnIds.size === 0) return [];

    const maxBigrams = options?.maxFtsBigrams ?? 112;
    const anyEmbedding = queries.some((q) => q.queryEmbedding && q.queryEmbedding.length > 0);
    const cachedVectors = new Map<string, Float32Array>();
    if (anyEmbedding) {
      const embRows = this.db
        .prepare('SELECT turn_id, embedding FROM memory_l1 WHERE embedding IS NOT NULL')
        .all() as Array<{ turn_id: string; embedding: Uint8Array }>;
      for (const r of embRows) {
        if (allowedTurnIds.has(r.turn_id) && r.embedding) {
          cachedVectors.set(r.turn_id, bufferToFloat32(r.embedding));
        }
      }
    }

    const focusSet = new Set(focusEntities);
    const cachedEntityRows: Array<{
      turnId: string;
      turnIndex: number;
      hit: number;
      hasCommitments: boolean;
    }> = [];
    if (focusSet.size > 0) {
      const entRows = this.db
        .prepare(
          "SELECT turn_id, turn_index, entities_json, mentioned_entities_json, commitments_json FROM memory_l1 WHERE source != 'user_deleted'",
        )
        .all() as Array<{
        turn_id: string;
        turn_index: number;
        entities_json: string;
        mentioned_entities_json: string;
        commitments_json: string;
      }>;
      for (const r of entRows) {
        if (!allowedTurnIds.has(r.turn_id)) continue;
        const present = JSON.parse(r.entities_json || '[]') as string[];
        const mentioned = JSON.parse(r.mentioned_entities_json || '[]') as string[];
        const commits = JSON.parse(r.commitments_json || '[]') as string[];
        let hit = 0;
        for (const p of present) if (focusSet.has(p)) hit += 2;
        for (const m of mentioned) if (focusSet.has(m)) hit += 1;
        if (hit > 0) {
          cachedEntityRows.push({
            turnId: r.turn_id,
            turnIndex: Number(r.turn_index || 0),
            hit,
            hasCommitments: commits.length > 0,
          });
        }
      }
    }

    const excludeIds = Array.from(excludeRecentTurnIds);
    const excludeClause =
      excludeIds.length > 0 ? ` AND l.id NOT IN (${excludeIds.map(() => '?').join(', ')})` : '';
    const l1FtsStmt = this.db.prepare(
      `WITH RECURSIVE lineage(id, parent_id, turn_index) AS (
         SELECT id, parent_id, turn_index FROM turns WHERE id = ?
         UNION ALL
         SELECT t.id, t.parent_id, t.turn_index FROM turns t JOIN lineage l ON t.id = l.parent_id
       )
       SELECT memory_l1_fts.turn_id
       FROM memory_l1_fts
       INNER JOIN lineage l ON l.id = memory_l1_fts.turn_id
       WHERE memory_l1_fts MATCH ? AND l.turn_index > 0${excludeClause}
       ORDER BY bm25(memory_l1_fts)
       LIMIT ?`,
    );
    const proseFtsStmt = this.db.prepare(
      `WITH RECURSIVE lineage(id, parent_id, turn_index) AS (
         SELECT id, parent_id, turn_index FROM turns WHERE id = ?
         UNION ALL
         SELECT t.id, t.parent_id, t.turn_index FROM turns t JOIN lineage l ON t.id = l.parent_id
       )
       SELECT turns_prose_fts.turn_id
       FROM turns_prose_fts
       INNER JOIN lineage l ON l.id = turns_prose_fts.turn_id
       WHERE turns_prose_fts MATCH ? AND l.turn_index > 0${excludeClause}
       ORDER BY bm25(turns_prose_fts)
       LIMIT ?`,
    );

    const mergedMap = new Map<
      string,
      { bestRank: number; sumRrf: number; bestProseFtsRank?: number }
    >();

    for (const q of queries) {
      const rrfScores = new Map<string, number>();
      const proseFtsRanks = new Map<string, number>();
      const addRrf = (tid: string, rank: number, weight = 1) => {
        rrfScores.set(tid, (rrfScores.get(tid) || 0) + weight / (60 + rank));
      };

      const ftsLimit = Math.max(80, q.limit * 2);
      const vecLimit = Math.max(64, q.limit * 2);
      const entLimit = Math.max(32, q.limit);

      // 路 1：FloorMemory FTS5（SQL CTE 血统前置过滤，杜绝旁支挤出当前分支命中）
      const l1Bigrams = extractFtsBigrams(
        q.ftsPriorityText || q.queryText,
        q.ftsPriorityText ? q.queryText : '',
        maxBigrams,
      );
      if (l1Bigrams.length > 0) {
        const ftsQuery = l1Bigrams.map((t) => `"${t.replace(/"/g, '')}"`).join(' OR ');
        try {
          const rows = l1FtsStmt.all(
            targetTurnId,
            ftsQuery,
            ...excludeIds,
            ftsLimit,
          ) as Array<{ turn_id: string }>;
          let rank = 1;
          for (const r of rows) {
            if (!allowedTurnIds.has(r.turn_id)) continue;
            addRrf(r.turn_id, rank, 1.0);
            rank += 1;
          }
        } catch {
          // ignore FTS syntax edge
        }
      }

      // 路 4：turns_prose_fts 原始正文全文索引（SQL CTE 血统前置过滤）
      if (!options?.disableProseFts) {
        const proseBigrams = extractFtsBigrams(q.ftsPriorityText || q.queryText, '', maxBigrams);
        if (proseBigrams.length > 0) {
          const proseFtsQuery = proseBigrams.map((t) => `"${t.replace(/"/g, '')}"`).join(' OR ');
          try {
            const rows = proseFtsStmt.all(
              targetTurnId,
              proseFtsQuery,
              ...excludeIds,
              ftsLimit,
            ) as Array<{ turn_id: string }>;
            let rank = 1;
            for (const r of rows) {
              if (!allowedTurnIds.has(r.turn_id)) continue;
              proseFtsRanks.set(r.turn_id, rank);
              addRrf(r.turn_id, rank, 0.95);
              rank += 1;
            }
          } catch {
            // ignore FTS syntax edge
          }
        }
      }

      // 路 2：4096 维语义向量余弦检索（复用本回合已加载向量；跳过异维旧向量并记录告警）
      const vecSimMap = new Map<string, number>();
      if (q.queryEmbedding && q.queryEmbedding.length > 0) {
        const simList: Array<{ turnId: string; sim: number }> = [];
        let dimMismatchCount = 0;
        let mismatchSampleDim = 0;
        for (const [tid, vec] of cachedVectors.entries()) {
          if (vec.length !== q.queryEmbedding.length) {
            dimMismatchCount += 1;
            if (mismatchSampleDim === 0) mismatchSampleDim = vec.length;
            continue;
          }
          const sim = cosineSimilarity(q.queryEmbedding, vec);
          vecSimMap.set(tid, sim);
          if (sim > 0.22) simList.push({ turnId: tid, sim });
        }
        if (dimMismatchCount > 0) {
          console.warn(
            `[Embedding] 记忆检索跳过 ${dimMismatchCount} 条异维旧向量（库内 ${mismatchSampleDim}d vs 当前 ${q.queryEmbedding.length}d），已交由全文 FTS5 与实体通道接管`,
          );
        }
        simList.sort((a, b) => b.sim - a.sim);
        simList.slice(0, vecLimit).forEach((item, idx) => addRrf(item.turnId, idx + 1, 1.2));
      }

      // 路 3：在场人物共现与承诺加权（复用本回合已解析实体行）
      if (cachedEntityRows.length > 0) {
        const overlapList: Array<{ turnId: string; score: number; turnIndex: number }> = [];
        for (const row of cachedEntityRows) {
          const vecTie = (vecSimMap.get(row.turnId) ?? 0) * 1.5;
          overlapList.push({
            turnId: row.turnId,
            score: row.hit + (row.hasCommitments ? 0.5 : 0) + vecTie,
            turnIndex: row.turnIndex,
          });
        }
        overlapList.sort((a, b) => b.score - a.score || b.turnIndex - a.turnIndex);
        overlapList.slice(0, entLimit).forEach((item, idx) => addRrf(item.turnId, idx + 1, 0.75));
      }

      const sortedEntries = [...rrfScores.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, q.limit);

      // 兜底补充紧邻滑窗外的最近记忆条
      if (sortedEntries.length < Math.min(8, allowedTurnIds.size)) {
        const existingIds = new Set(sortedEntries.map(([tid]) => tid));
        const recentFallback = [...allowedTurnIds].slice(-8).reverse();
        for (const tid of recentFallback) {
          if (!existingIds.has(tid)) {
            sortedEntries.push([tid, 0]);
            existingIds.add(tid);
            if (sortedEntries.length >= q.limit) break;
          }
        }
      }

      const rankOffset = q.rankOffset ?? 0;
      const weightScale = q.weightScale ?? 1;
      const blendFactor = rankOffset > 0 ? 0.1 : 0.15;

      sortedEntries.forEach(([tid, rawScore], idx) => {
        const rrfRank = idx + 1 + rankOffset;
        const scaledScore = rawScore * weightScale;
        const proseRank = proseFtsRanks.get(tid);
        const prev = mergedMap.get(tid);
        if (!prev) {
          mergedMap.set(tid, {
            bestRank: rrfRank,
            sumRrf: scaledScore,
            bestProseFtsRank: proseRank,
          });
        } else {
          prev.bestRank = Math.min(prev.bestRank, rrfRank);
          prev.sumRrf = Math.max(prev.sumRrf, scaledScore) + blendFactor * Math.min(prev.sumRrf, rawScore);
          if (proseRank !== undefined) {
            prev.bestProseFtsRank =
              prev.bestProseFtsRank !== undefined ? Math.min(prev.bestProseFtsRank, proseRank) : proseRank;
          }
        }
      });
    }

    const finalEntries = [...mergedMap.entries()]
      .sort((a, b) => a[1].bestRank - b[1].bestRank || b[1].sumRrf - a[1].sumRrf)
      .slice(0, finalLimit);

    const memByTurnId = new Map(
      this.getFloorMemoriesByTurnIds(finalEntries.map(([tid]) => tid)).map((m) => [m.turnId, m]),
    );
    const results: Array<{ record: FloorMemoryRecord; rrfScore: number; rrfRank: number; proseFtsRank?: number }> = [];
    for (const [tid, meta] of finalEntries) {
      const record = memByTurnId.get(tid);
      if (record) {
        results.push({
          record,
          rrfScore: Number(meta.sumRrf.toFixed(5)),
          rrfRank: results.length + 1,
          proseFtsRank: meta.bestProseFtsRank,
        });
      }
    }
    return results;
  }

  public searchLineageMemoriesDetailed(
    targetTurnId: string,
    queryText: string,
    excludeRecentTurnIds: Set<string>,
    limit = 24,
    queryEmbedding?: Float32Array | null,
    focusEntities: string[] = [],
    options?: {
      /** 优先置顶喂给 FTS5 的高信号文本（玩家本轮输入 + 改写子查询 + 焦点人名），彻底避免被日期/近两回剧情挤出截断窗 */
      ftsPriorityText?: string;
      /** 可选停用第 4 路 turns_prose_fts（仅用于 A/B 评测对照） */
      disableProseFts?: boolean;
      maxFtsBigrams?: number;
    },
  ): Array<{ record: FloorMemoryRecord; rrfScore: number; rrfRank: number; proseFtsRank?: number }> {
    return this.searchLineageMemoriesBatch({
      targetTurnId,
      excludeRecentTurnIds,
      queries: [
        {
          queryText,
          ftsPriorityText: options?.ftsPriorityText,
          queryEmbedding,
          limit,
        },
      ],
      focusEntities,
      finalLimit: limit,
      options: {
        disableProseFts: options?.disableProseFts,
        maxFtsBigrams: options?.maxFtsBigrams,
      },
    });
  }

  /**
   * 千轮记忆三路粗召回（FTS5 Bigram BM25 + 4096维语义向量余弦 + 在场人物共现加权 → RRF 融合 Top-N）
   */
  public searchLineageMemories(
    targetTurnId: string,
    queryText: string,
    excludeRecentTurnIds: Set<string>,
    limit = 24,
    queryEmbedding?: Float32Array | null,
    focusEntities: string[] = [],
  ): FloorMemoryRecord[] {
    return this.searchLineageMemoriesDetailed(
      targetTurnId,
      queryText,
      excludeRecentTurnIds,
      limit,
      queryEmbedding,
      focusEntities,
    ).map((x) => x.record);
  }

  public getLineageL2Volumes(targetTurnId?: string): MemoryL2Volume[] {
    const lineage = this.getLineageTurnIds(targetTurnId);
    const lineageIds = new Set(lineage.map((t) => t.id));
    const rows = this.db
      .prepare('SELECT * FROM memory_l2_volumes ORDER BY volume_index ASC, created_at ASC')
      .all() as Array<Record<string, unknown>>;
    return rows
      .filter((r) => lineageIds.has(String(r.anchor_turn_id)))
      .map((r) => ({
        id: String(r.id),
        branchRootTurnId: lineage[0]?.id || '',
        anchorTurnId: String(r.anchor_turn_id),
        volumeIndex: Number(r.volume_index),
        fromTurnIndex: Number(r.from_turn_index),
        toTurnIndex: Number(r.to_turn_index),
        title: String(r.title),
        summaryText: String(r.summary_text),
        createdAt: Number(r.created_at),
      }));
  }

  public getL2VolumeById(volumeId: string): MemoryL2Volume | null {
    const r = this.db.prepare('SELECT * FROM memory_l2_volumes WHERE id = ?').get(volumeId) as
      | Record<string, unknown>
      | undefined;
    if (!r) return null;
    return {
      id: String(r.id),
      branchRootTurnId: '',
      anchorTurnId: String(r.anchor_turn_id),
      volumeIndex: Number(r.volume_index),
      fromTurnIndex: Number(r.from_turn_index),
      toTurnIndex: Number(r.to_turn_index),
      title: String(r.title),
      summaryText: String(r.summary_text),
      createdAt: Number(r.created_at),
    };
  }

  public updateL2Volume(
    volumeId: string,
    patch: { title: string; summaryText: string },
  ): MemoryL2Volume | null {
    const res = this.db
      .prepare('UPDATE memory_l2_volumes SET title = ?, summary_text = ? WHERE id = ?')
      .run(patch.title, patch.summaryText, volumeId);
    if (Number(res.changes || 0) === 0) return null;
    return this.getL2VolumeById(volumeId);
  }

  public appendL2Volume(vol: Omit<MemoryL2Volume, 'id' | 'branchRootTurnId' | 'createdAt'>): MemoryL2Volume {
    const id = `vol_${crypto.randomBytes(5).toString('hex')}`;
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO memory_l2_volumes (id, anchor_turn_id, volume_index, from_turn_index, to_turn_index, title, summary_text, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        vol.anchorTurnId,
        vol.volumeIndex,
        vol.fromTurnIndex,
        vol.toTurnIndex,
        vol.title,
        vol.summaryText,
        now,
      );
    return { ...vol, id, branchRootTurnId: '', createdAt: now };
  }

  public saveRoutingScores(turnId: string, scores: Record<string, number>): void {
    this.db
      .prepare(
        'INSERT INTO turn_routing_cache (turn_id, scores_json) VALUES (?, ?) ON CONFLICT(turn_id) DO UPDATE SET scores_json = excluded.scores_json',
      )
      .run(turnId, JSON.stringify(scores));
  }

  public getRoutingScores(turnId: string): Record<string, number> {
    const row = this.db
      .prepare('SELECT scores_json FROM turn_routing_cache WHERE turn_id = ?')
      .get(turnId) as { scores_json: string } | undefined;
    return row ? (JSON.parse(row.scores_json) as Record<string, number>) : {};
  }

  public saveTurnInspectSnapshot(turnId: string, snapshot: TurnInspectSnapshot): void {
    this.db
      .prepare(
        `INSERT INTO turn_inspect_snapshots (turn_id, snapshot_json, created_at)
         VALUES (?, ?, ?)
         ON CONFLICT(turn_id) DO UPDATE SET snapshot_json = excluded.snapshot_json, created_at = excluded.created_at`,
      )
      .run(turnId, JSON.stringify(snapshot), snapshot.createdAt || Date.now());
  }

  public getTurnInspectSnapshot(turnId: string): TurnInspectSnapshot | null {
    const row = this.db
      .prepare('SELECT snapshot_json FROM turn_inspect_snapshots WHERE turn_id = ?')
      .get(turnId) as { snapshot_json: string } | undefined;
    return row ? (JSON.parse(row.snapshot_json) as TurnInspectSnapshot) : null;
  }

  public close(): void {
    this.db.close();
  }
}
